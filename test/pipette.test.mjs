import { describe, it, expect } from 'vitest';
import {
  PIPETTES,
  ALL_PIPETTE_IDS,
  PIPETTE_STORAGE_KEY,
  DEFAULT_ACTIVE_PIPETTES,
  loadActivePipettes,
  saveActivePipettes,
  planPipetteTransfer,
  planAutoSerialDilution,
} from '../src/calc/pipette.mjs';

describe('PIPETTES and DEFAULT_ACTIVE_PIPETTES', () => {
  it('should freeze the catalog and each pipette specification', () => {
    expect(Object.isFrozen(PIPETTES)).toBe(true);
    expect(PIPETTES).toHaveLength(7);
    for (const p of PIPETTES) {
      expect(Object.isFrozen(p)).toBe(true);
    }
    expect(PIPETTES.map((p) => p.id)).toEqual(['P2', 'P10', 'P20', 'P100', 'P200', 'P1000', 'P5000']);
    expect(ALL_PIPETTE_IDS).toEqual(['P2', 'P10', 'P20', 'P100', 'P200', 'P1000', 'P5000']);
    expect(Object.isFrozen(ALL_PIPETTE_IDS)).toBe(true);
    expect(PIPETTE_STORAGE_KEY).toBe('lab-calc:pipettes');
  });

  it('should match ISO 8655-2:2022 & Gilson PIPETMAN specifications', () => {
    const byId = Object.fromEntries(PIPETTES.map((p) => [p.id, p]));
    expect(byId.P2).toEqual({ id: 'P2', label: 'P2', minUl: 0.2, maxUl: 2, stepUl: 0.002, sysErrUl: 0.030, rndErrUl: 0.014 });
    expect(byId.P10).toEqual({ id: 'P10', label: 'P10', minUl: 1, maxUl: 10, stepUl: 0.02, sysErrUl: 0.12, rndErrUl: 0.08 });
    expect(byId.P20).toEqual({ id: 'P20', label: 'P20', minUl: 2, maxUl: 20, stepUl: 0.02, sysErrUl: 0.20, rndErrUl: 0.10 });
    expect(byId.P100).toEqual({ id: 'P100', label: 'P100', minUl: 10, maxUl: 100, stepUl: 0.1, sysErrUl: 0.80, rndErrUl: 0.15 });
    expect(byId.P200).toEqual({ id: 'P200', label: 'P200', minUl: 20, maxUl: 200, stepUl: 0.2, sysErrUl: 1.60, rndErrUl: 0.60 });
    expect(byId.P1000).toEqual({ id: 'P1000', label: 'P1000', minUl: 100, maxUl: 1000, stepUl: 2, sysErrUl: 8.00, rndErrUl: 3.00 });
    expect(byId.P5000).toEqual({ id: 'P5000', label: 'P5000', minUl: 500, maxUl: 5000, stepUl: 5, sysErrUl: 30.0, rndErrUl: 7.5 });
  });

  it('should expose the default active pipette IDs without P2', () => {
    expect(DEFAULT_ACTIVE_PIPETTES).toEqual(['P10', 'P20', 'P200', 'P1000']);
  });
});

describe('planPipetteTransfer', () => {
  it('should return null for invalid, non-finite, or non-positive volumes', () => {
    expect(planPipetteTransfer(0)).toBeNull();
    expect(planPipetteTransfer(-5)).toBeNull();
    expect(planPipetteTransfer(Number.NaN)).toBeNull();
    expect(planPipetteTransfer(Number.POSITIVE_INFINITY)).toBeNull();
    expect(planPipetteTransfer(null)).toBeNull();
    expect(planPipetteTransfer(undefined)).toBeNull();
    expect(planPipetteTransfer('10')).toBeNull();
  });

  it('should pick the tightest-range pipette when ranges overlap', () => {
    // 2 µL fits both P10 (1–10) and P20 (2–20); smallest maxUl wins -> P10.
    expect(planPipetteTransfer(2).pipette.id).toBe('P10');
    // 10 µL fits P10 and P20 -> P10.
    expect(planPipetteTransfer(10).pipette.id).toBe('P10');
    // 20 µL fits P20 and P200 -> P20.
    expect(planPipetteTransfer(20).pipette.id).toBe('P20');
    // 150 µL fits P200 and P1000 -> P200.
    expect(planPipetteTransfer(150).pipette.id).toBe('P200');
    // 500 µL fits only P1000.
    expect(planPipetteTransfer(500).pipette.id).toBe('P1000');
  });

  it('should dial to the nearest step increment without floating-point drift and compute uncertainty', () => {
    // P200 has stepUl = 0.2; 35.33 rounds to 35.4.
    const plan = planPipetteTransfer(35.33);
    expect(plan.pipette.id).toBe('P200');
    expect(plan.rawUl).toBe(35.33);
    expect(plan.dialedUl).toBe(35.4);
    expect(plan.stepUl).toBe(0.2);
    expect(plan.splits).toBe(1);
    expect(plan.status).toBe('ok');
    expect(plan.roundingErrPct).toBeCloseTo(((35.4 - 35.33) / 35.33) * 100, 9);

    const expectedUnc = Math.hypot(1.60 / Math.sqrt(3), 0.60, Math.abs(35.4 - 35.33) / Math.sqrt(3));
    expect(plan.combinedUncUl).toBeCloseTo(expectedUnc, 9);
  });

  it('should flag low_range below 15% of nominal maxUl and ok at or above 15%', () => {
    // P10 maxUl = 10 -> 15% = 1.5 µL
    expect(planPipetteTransfer(1.2).status).toBe('low_range');
    expect(planPipetteTransfer(1.5).status).toBe('ok');
    // P200 maxUl = 200 -> 15% = 30 µL
    expect(planPipetteTransfer(25).status).toBe('low_range');
    expect(planPipetteTransfer(30).status).toBe('ok');
  });

  it('should flag below_min when volume is below the smallest active minUl', () => {
    const plan = planPipetteTransfer(0.5);
    expect(plan.pipette.id).toBe('P10');
    expect(plan.status).toBe('below_min');
    expect(plan.splits).toBe(1);
    expect(plan.dialedUl).toBe(0.5);
  });

  it('should include P2 when explicitly activated or when activeIds falls back on empty', () => {
    const withP2 = planPipetteTransfer(0.5, ['P2', 'P10', 'P20', 'P200', 'P1000']);
    expect(withP2.pipette.id).toBe('P2');
    expect(withP2.status).toBe('ok');
    expect(withP2.stepUl).toBe(0.002);

    // Empty activeIds falls back to all PIPETTES (which includes P2).
    const fallback = planPipetteTransfer(0.25, []);
    expect(fallback.pipette.id).toBe('P2');
    expect(fallback.status).toBe('low_range');
  });

  it('should split volumes exceeding the largest active maxUl into multi_dispense', () => {
    const plan = planPipetteTransfer(2500);
    expect(plan.pipette.id).toBe('P1000');
    expect(plan.status).toBe('multi_dispense');
    expect(plan.splits).toBe(3);
    // 2500 / 3 = 833.333... -> stepUl=2 -> perSplitUl = 834 -> dialedUl = 2502
    expect(plan.perSplitUl).toBe(834);
    expect(plan.dialedUl).toBe(2502);
    expect(plan.roundingErrPct).toBeCloseTo(((2502 - 2500) / 2500) * 100, 9);
    const expectedUnc = Math.hypot((3 * 8.00) / Math.sqrt(3), Math.sqrt(3) * 3.00, 2 / Math.sqrt(3));
    expect(plan.combinedUncUl).toBeCloseTo(expectedUnc, 9);
  });

  it('should handle exact integer multiples in multi_dispense cleanly', () => {
    const plan = planPipetteTransfer(2000);
    expect(plan.status).toBe('multi_dispense');
    expect(plan.splits).toBe(2);
    expect(plan.dialedUl).toBe(2000);
    expect(plan.roundingErrPct).toBe(0);
  });
});

describe('planAutoSerialDilution', () => {
  it('should reject invalid, non-positive, or non-diluting inputs', () => {
    expect(() => planAutoSerialDilution()).toThrow();
    expect(() => planAutoSerialDilution({ stockConc: 0, targetConc: 1, finalVolumeMl: 1 })).toThrow();
    expect(() => planAutoSerialDilution({ stockConc: 10, targetConc: Number.NaN, finalVolumeMl: 1 })).toThrow();
    expect(() => planAutoSerialDilution({ stockConc: 10, targetConc: 10, finalVolumeMl: 1 })).toThrow();
    expect(() => planAutoSerialDilution({ stockConc: 10, targetConc: 20, finalVolumeMl: 1 })).toThrow();
    expect(() => planAutoSerialDilution({ stockConc: 10, targetConc: 1, finalVolumeMl: -1 })).toThrow();
  });

  it('should return a single direct stage (needed: false) when transfer >= minActiveUl', () => {
    // 100 mM -> 1 mM in 1 mL = 10 µL transfer (>= 1 µL for default active set)
    const plan = planAutoSerialDilution({ stockConc: 100, targetConc: 1, finalVolumeMl: 1 });
    expect(plan.needed).toBe(false);
    expect(plan.stages).toHaveLength(1);
    const [stage] = plan.stages;
    expect(stage.label).toBe('Final');
    expect(stage.stockConc).toBe(100);
    expect(stage.targetConc).toBe(1);
    expect(stage.transferUl).toBeCloseTo(10, 9);
    expect(stage.diluentUl).toBeCloseTo(990, 9);
    expect(stage.finalUl).toBe(1000);
    expect(stage.pipette.pipette.id).toBe('P10');
  });

  it('should plan a 2-stage serial dilution when single-step transfer < minActiveUl', () => {
    // 10,000 -> 1 in 1 mL => singleUl = 0.1 µL (< 1 µL).
    // 2 stages: stageDf = 100 -> each stage takes 10 µL into 1000 µL.
    const plan = planAutoSerialDilution({ stockConc: 10000, targetConc: 1, finalVolumeMl: 1 });
    expect(plan.needed).toBe(true);
    expect(plan.stageCount).toBe(2);
    expect(plan.totalDf).toBe(10000);
    expect(plan.stages).toHaveLength(2);
    expect(plan.stages[0].transferUl).toBe(10);
    expect(plan.stages[0].diluentUl).toBe(990);
    expect(plan.stages[0].finalUl).toBe(1000);
    expect(plan.stages[1].label).toBe('Final');
    expect(plan.stages[1].transferUl).toBe(10);
    expect(plan.actualTargetConc).toBeCloseTo(1, 9);
    expect(plan.totalErrPct).toBeCloseTo(0, 9);
  });

  it('should escalate to 3 stages when 2 stages are insufficient and propagate rounding errors', () => {
    // df = 5,000,000 in 1 mL => singleUl = 0.0002 µL.
    // 2 stages: sqrt(5e6) ≈ 2236.07 -> 1000 / 2236.07 ≈ 0.447 µL (< 1 µL).
    // 3 stages: cbrt(5e6) ≈ 170.9976 -> 1000 / 170.9976 ≈ 5.848 µL (>= 1 µL).
    const plan = planAutoSerialDilution({ stockConc: 5e6, targetConc: 1, finalVolumeMl: 1 });
    expect(plan.needed).toBe(true);
    expect(plan.stageCount).toBe(3);
    expect(plan.stages).toHaveLength(3);
    for (const s of plan.stages) {
      expect(s.transferUl).toBeGreaterThanOrEqual(1);
    }
    // P10 stepUl = 0.02 -> 5.848 rounds to 5.84 µL per stage.
    expect(plan.stages[0].transferUl).toBe(5.84);
    const expectedActual = 5e6 * Math.pow(5.84 / 1000, 3);
    expect(plan.actualTargetConc).toBeCloseTo(expectedActual, 9);
    expect(plan.totalErrPct).toBeCloseTo(((expectedActual - 1) / 1) * 100, 9);
  });

  it('should respect P2 activation and avoid serial dilution when P2 covers the single transfer', () => {
    // 2000 -> 1 in 1 mL => singleUl = 0.5 µL: needs serial without P2, direct with P2.
    const withoutP2 = planAutoSerialDilution({ stockConc: 2000, targetConc: 1, finalVolumeMl: 1 });
    const withP2 = planAutoSerialDilution({
      stockConc: 2000,
      targetConc: 1,
      finalVolumeMl: 1,
      activeIds: ['P2', 'P10', 'P20', 'P200', 'P1000'],
    });
    expect(withoutP2.needed).toBe(true);
    expect(withP2.needed).toBe(false);
    expect(withP2.stages[0].pipette.pipette.id).toBe('P2');
  });
});

describe('P100, P5000, and pipette rack persistence', () => {
  function makeMockStorage(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => void store.set(k, String(v)),
      removeItem: (k) => void store.delete(k),
    };
  }

  it('should select P100 and P5000 when enabled in activeIds', () => {
    const rack = ['P10', 'P20', 'P100', 'P200', 'P1000', 'P5000'];
    const p100 = planPipetteTransfer(50, rack);
    expect(p100.pipette.id).toBe('P100');
    expect(p100.dialedUl).toBe(50);
    expect(p100.stepUl).toBe(0.1);
    expect(p100.status).toBe('ok');

    const p5000 = planPipetteTransfer(2500, rack);
    expect(p5000.pipette.id).toBe('P5000');
    expect(p5000.dialedUl).toBe(2500);
    expect(p5000.stepUl).toBe(5);
    expect(p5000.splits).toBe(1);
    expect(p5000.status).toBe('ok');
  });

  it('should fall back to DEFAULT_ACTIVE_PIPETTES when storage is missing, corrupt, or empty', () => {
    expect(loadActivePipettes(null)).toEqual(DEFAULT_ACTIVE_PIPETTES);
    expect(loadActivePipettes(makeMockStorage())).toEqual(DEFAULT_ACTIVE_PIPETTES);
    expect(loadActivePipettes(makeMockStorage({ [PIPETTE_STORAGE_KEY]: '{bad json' }))).toEqual(DEFAULT_ACTIVE_PIPETTES);
    expect(loadActivePipettes(makeMockStorage({ [PIPETTE_STORAGE_KEY]: '[]' }))).toEqual(DEFAULT_ACTIVE_PIPETTES);
    expect(loadActivePipettes(makeMockStorage({ [PIPETTE_STORAGE_KEY]: JSON.stringify(['P999', 42]) }))).toEqual(DEFAULT_ACTIVE_PIPETTES);
  });

  it('should save valid unique pipette IDs and load them back', () => {
    const storage = makeMockStorage();
    const saved = saveActivePipettes(['P100', 'P5000', 'BOGUS', 'P100'], storage);
    expect(saved).toEqual(['P100', 'P5000']);
    expect(JSON.parse(storage.getItem(PIPETTE_STORAGE_KEY))).toEqual(['P100', 'P5000']);
    expect(loadActivePipettes(storage)).toEqual(['P100', 'P5000']);
  });

  it('should save DEFAULT_ACTIVE_PIPETTES when saveActivePipettes receives empty or invalid input', () => {
    const storage = makeMockStorage();
    const saved = saveActivePipettes(['NOPE'], storage);
    expect(saved).toEqual(DEFAULT_ACTIVE_PIPETTES);
    expect(JSON.parse(storage.getItem(PIPETTE_STORAGE_KEY))).toEqual(DEFAULT_ACTIVE_PIPETTES);
  });
});
