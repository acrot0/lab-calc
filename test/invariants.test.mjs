import { describe, it, expect } from 'vitest';
import { fitFourPL, interpolateFourPL } from '../src/calc/reagent.mjs';
import {
  INHIBITION_MODELS,
  evalInhibitionRate,
  fitEnzymeInhibition,
  chengPrusoff,
} from '../src/calc/kinetics.mjs';
import { hplcMethodTransfer } from '../src/calc/instrumental.mjs';
import { hydrateConvert } from '../src/calc/solution.mjs';
import { oligoTm } from '../src/calc/bio.mjs';
import {
  WORKFLOW_PRESETS,
  evaluateWorkflow,
  scaleWorkflowSteps,
} from '../src/calc/workflow.mjs';

/**
 * Deterministic Mulberry32 PRNG so property-based scientific invariant checks
 * stay 100% reproducible across CI runs.
 */
function createRng(seed = 0x20261205) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + next() * (max - min),
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
  };
}

function evalFourPlExact(x, { bottom, top, ec50, hillSlope }) {
  return bottom + (top - bottom) / (1 + Math.pow(10, (Math.log10(ec50) - Math.log10(x)) * hillSlope));
}

describe('scientific invariants — 4PL dose-response', () => {
  it('preserves concentration scale invariance, exact inversion, and CI band ordering across 25 trials', () => {
    const rng = createRng(0x20261205);
    const decades = [-2.5, -1.8, -1.1, -0.5, 0, 0.5, 1.1, 1.8, 2.5];

    for (let trial = 0; trial < 25; trial += 1) {
      const bottom = rng.range(0.02, 0.25);
      const top = bottom + rng.range(1.2, 4.0);
      const ec50 = Math.pow(10, rng.range(-2, 2));
      const sign = trial % 2 === 0 ? 1 : -1;
      const hillSlope = sign * rng.range(0.7, 2.2);
      const kScale = rng.range(0.05, 50);

      const trueParams = { bottom, top, ec50, hillSlope };
      const points = decades.map((d) => {
        const x = ec50 * Math.pow(10, d);
        const yIdeal = evalFourPlExact(x, trueParams);
        const noise = (rng.next() - 0.5) * 0.008 * (top - bottom);
        return { x, y: yIdeal + noise };
      });
      const scaledPoints = points.map((p) => ({ x: p.x * kScale, y: p.y }));

      const fit = fitFourPL(points);
      const scaledFit = fitFourPL(scaledPoints);

      // 1. Concentration scale invariance: EC50 and its 95% CI scale by kScale; shape params are invariant.
      expect(scaledFit.ec50 / fit.ec50).toBeCloseTo(kScale, 3);
      expect(Math.abs(scaledFit.ec50 - fit.ec50 * kScale) / (fit.ec50 * kScale)).toBeLessThan(1e-4);
      expect(Math.abs(scaledFit.bottom - fit.bottom)).toBeLessThan(1e-4);
      expect(Math.abs(scaledFit.top - fit.top)).toBeLessThan(1e-4);
      expect(Math.abs(scaledFit.hillSlope - fit.hillSlope)).toBeLessThan(1e-4);
      expect(Math.abs(scaledFit.r2 - fit.r2)).toBeLessThan(1e-6);

      if (fit.ci95?.ec50 && scaledFit.ci95?.ec50) {
        expect(Math.abs(scaledFit.ci95.ec50[0] - fit.ci95.ec50[0] * kScale) / (fit.ci95.ec50[0] * kScale))
          .toBeLessThan(1e-4);
        expect(Math.abs(scaledFit.ci95.ec50[1] - fit.ci95.ec50[1] * kScale) / (fit.ci95.ec50[1] * kScale))
          .toBeLessThan(1e-4);
      }

      // 2. Exact inverse round-trip across the dynamic range.
      for (const frac of [0.15, 0.35, 0.5, 0.7, 0.85]) {
        const xProbe = fit.ec50 * Math.pow(10, (frac - 0.5) * 1.4);
        const yProbe = evalFourPlExact(xProbe, fit);
        const inv = interpolateFourPL(fit, yProbe);
        expect(inv.outOfAsymptote).toBe(false);
        expect(Math.abs(inv.value - xProbe) / xProbe).toBeLessThan(1e-9);
      }

      // 3. Confidence band ordering: yLo <= y <= yHi everywhere when n > 4.
      expect(fit.n).toBeGreaterThan(4);
      expect(fit.ci95).not.toBeNull();
      for (const cp of fit.curvePoints) {
        expect(cp.yLo).not.toBeNull();
        expect(cp.yHi).not.toBeNull();
        expect(cp.yLo).toBeLessThanOrEqual(cp.y + 1e-12);
        expect(cp.y).toBeLessThanOrEqual(cp.yHi + 1e-12);
      }
    }
  });
});

describe('scientific invariants — enzyme inhibition & Cheng-Prusoff', () => {
  it('enforces velocity monotonicity and exact 50% inhibition identity across all 4 models', () => {
    const rng = createRng(0x20261205 ^ 0x1111);

    for (let trial = 0; trial < 25; trial += 1) {
      const vmax = rng.range(10, 500);
      const km = rng.range(0.5, 100);
      const ki = rng.range(0.2, 80);
      const alpha = rng.range(0.25, 6.0);
      const substrate = rng.range(0.5, 150);
      const ic50 = rng.range(0.5, 200);

      for (const mode of INHIBITION_MODELS) {
        const params = { vmax, km, ki, alpha };

        // Monotonicity in [I] (decreasing) at fixed [S] > 0.
        const i1 = rng.range(0, 20);
        const i2 = i1 + rng.range(0.5, 30);
        const vAtI1 = evalInhibitionRate(mode, substrate, i1, params);
        const vAtI2 = evalInhibitionRate(mode, substrate, i2, params);
        expect(vAtI2).toBeLessThan(vAtI1);

        // Monotonicity in [S] (increasing) at fixed [I] >= 0.
        const s1 = rng.range(0.2, 25);
        const s2 = s1 + rng.range(1, 50);
        const vAtS1 = evalInhibitionRate(mode, s1, i1, params);
        const vAtS2 = evalInhibitionRate(mode, s2, i1, params);
        expect(vAtS2).toBeGreaterThan(vAtS1);

        // Exact 50% inhibition identity via Cheng-Prusoff.
        const cp = chengPrusoff({ ic50, substrate, km, mode, alpha });
        const cpParams = { vmax, km, ki: cp.ki, alpha };
        const vUninhibited = evalInhibitionRate(mode, substrate, 0, cpParams);
        const vAtIc50 = evalInhibitionRate(mode, substrate, ic50, cpParams);
        expect(Math.abs(vAtIc50 - 0.5 * vUninhibited) / vUninhibited).toBeLessThan(1e-10);
      }
    }
  });

  it('preserves velocity scale invariance in fitEnzymeInhibition across 20 trials', () => {
    const rng = createRng(0x20261205 ^ 0x2222);
    const sMults = [0.2, 0.5, 1, 2, 4, 8];
    const iMults = [0, 0.5, 1.5, 4];

    for (let trial = 0; trial < 20; trial += 1) {
      const mode = rng.pick(INHIBITION_MODELS);
      const vmax = rng.range(20, 300);
      const km = rng.range(2, 40);
      const ki = rng.range(1, 25);
      const alpha = mode === 'mixed' ? rng.range(1.8, 5.0) : 1;
      const cScale = rng.range(0.1, 25);

      const points = [];
      for (const sm of sMults) {
        const s = km * sm;
        for (const im of iMults) {
          const i = ki * im;
          const vIdeal = evalInhibitionRate(mode, s, i, { vmax, km, ki, alpha });
          const noise = 1 + (rng.next() - 0.5) * 0.01;
          points.push({ s, i, v: vIdeal * noise });
        }
      }
      const scaledPoints = points.map((p) => ({ s: p.s, i: p.i, v: p.v * cScale }));

      const fit = fitEnzymeInhibition(points);
      const scaledFit = fitEnzymeInhibition(scaledPoints);

      expect(scaledFit.bestModel).toBe(fit.bestModel);
      for (const m of INHIBITION_MODELS) {
        const a = fit.models[m];
        const b = scaledFit.models[m];
        expect(Math.abs(b.params.vmax - a.params.vmax * cScale) / (a.params.vmax * cScale)).toBeLessThan(1e-4);
        expect(Math.abs(b.params.km - a.params.km) / a.params.km).toBeLessThan(1e-4);
        expect(Math.abs(b.params.ki - a.params.ki) / a.params.ki).toBeLessThan(1e-4);
        if (m === 'mixed') {
          expect(Math.abs(b.params.alpha - a.params.alpha) / a.params.alpha).toBeLessThan(1e-4);
        }
        expect(Math.abs(b.r2 - a.r2)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('scientific invariants — USP <621> HPLC method transfer', () => {
  it('conserves gradient column-volume counts and is strictly reversible A -> B -> A across 25 trials', () => {
    const rng = createRng(0x20261205 ^ 0x3333);

    for (let trial = 0; trial < 25; trial += 1) {
      const L1 = rng.range(100, 250);
      const dc1 = rng.range(3.0, 4.6);
      const dp1 = rng.range(3.0, 5.0);
      const F1 = rng.range(0.6, 2.0);
      const vinj1 = rng.range(5, 25);
      const porosity = rng.range(0.62, 0.72);

      const L2 = rng.range(50, 150);
      const dc2 = rng.range(2.1, 3.0);
      const dp2 = rng.range(1.7, 3.5);

      const t1 = rng.range(1, 4);
      const t2 = t1 + rng.range(5, 15);
      const t3 = t2 + rng.range(2, 6);
      const gradientSteps = [
        { timeMin: 0, pctB: 5 },
        { timeMin: t1, pctB: 5 },
        { timeMin: t2, pctB: 85 },
        { timeMin: t3, pctB: 95 },
      ];

      const fwd = hplcMethodTransfer({
        mode: 'gradient',
        L1, dc1, dp1,
        L2, dc2, dp2,
        F1,
        vinj1,
        gradientSteps,
        porosity,
      });

      // Column-volume invariance: t_G2 / t_02 === t_G1 / t_01 for every gradient step.
      const t01 = fwd.vm1 / F1;
      const t02 = fwd.vm2 / fwd.F2;
      for (let idx = 0; idx < gradientSteps.length; idx += 1) {
        const tg1 = gradientSteps[idx].timeMin;
        const tg2 = fwd.scaledGradient[idx].timeMin;
        expect(Math.abs(tg2 / t02 - tg1 / t01)).toBeLessThan(1e-10);
      }

      // Round-trip reversibility: B -> A recovers original F1, vinj1, and gradient times.
      const back = hplcMethodTransfer({
        mode: 'gradient',
        L1: L2, dc1: dc2, dp1: dp2,
        L2: L1, dc2: dc1, dp2: dp1,
        F1: fwd.F2,
        vinj1: fwd.vinj2,
        gradientSteps: fwd.scaledGradient,
        porosity,
      });

      expect(Math.abs(back.F2 - F1) / F1).toBeLessThan(1e-9);
      expect(Math.abs(back.vinj2 - vinj1) / vinj1).toBeLessThan(1e-9);
      expect(Math.abs(back.effectiveRunTime2 - fwd.effectiveRunTime1) / fwd.effectiveRunTime1).toBeLessThan(1e-9);
      for (let idx = 0; idx < gradientSteps.length; idx += 1) {
        expect(Math.abs(back.scaledGradient[idx].timeMin - gradientSteps[idx].timeMin)).toBeLessThan(1e-9);
      }
    }
  });
});

describe('scientific invariants — hydrate mass conservation', () => {
  it('conserves molar amount and round-trip mass across random waters n in [1, 12] for 25 trials', () => {
    const rng = createRng(0x20261205 ^ 0x4444);
    const salts = ['CuSO4', 'MgCl2', 'CaCl2', 'Na2SO4', 'FeSO4', 'CoCl2', 'ZnSO4'];

    for (let trial = 0; trial < 25; trial += 1) {
      const salt = rng.pick(salts);
      const waters = rng.int(1, 12);
      const massG = rng.range(0.05, 50);

      const toHydrate = hydrateConvert({
        anhydrousFormula: salt,
        waters,
        massG,
      });
      const backToAnhydrous = hydrateConvert({
        hydrateFormula: toHydrate.hydrateFormula,
        massG: toHydrate.hydrateMassG,
      });

      // Molar conservation & round-trip mass identity (< 1e-12 relative).
      const molesOriginal = massG / toHydrate.anhydrousMw;
      const molesHydrate = toHydrate.hydrateMassG / toHydrate.hydrateMw;
      expect(Math.abs(molesHydrate - molesOriginal) / molesOriginal).toBeLessThan(1e-12);
      expect(Math.abs(backToAnhydrous.anhydrousMassG - massG) / massG).toBeLessThan(1e-12);
    }
  });
});

describe('scientific invariants — primer nearest-neighbor Tm', () => {
  it('increases monotonically with Na+ concentration and oligo concentration across 25 random primers', () => {
    const rng = createRng(0x20261205 ^ 0x5555);
    const bases = ['A', 'T', 'G', 'C'];

    for (let trial = 0; trial < 25; trial += 1) {
      const len = rng.int(16, 28);
      let seq = '';
      for (let k = 0; k < len; k += 1) {
        seq += rng.pick(bases);
      }
      // Guarantee non-trivial GC so salt correction is strictly positive.
      seq = `GC${seq.slice(2, -2)}CG`;

      const naLow = rng.range(10, 40);
      const naMid = rng.range(50, 100);
      const naHigh = rng.range(120, 200);
      const concLow = rng.range(50, 150);
      const concHigh = rng.range(300, 1000);

      const tmNaLow = oligoTm({ sequence: seq, oligoConcNm: concLow, naMm: naLow }).tmC;
      const tmNaMid = oligoTm({ sequence: seq, oligoConcNm: concLow, naMm: naMid }).tmC;
      const tmNaHigh = oligoTm({ sequence: seq, oligoConcNm: concLow, naMm: naHigh }).tmC;
      const tmConcHigh = oligoTm({ sequence: seq, oligoConcNm: concHigh, naMm: naMid }).tmC;

      expect(tmNaMid).toBeGreaterThan(tmNaLow);
      expect(tmNaHigh).toBeGreaterThan(tmNaMid);
      expect(tmConcHigh).toBeGreaterThan(tmNaMid);
    }
  });
});

describe('scientific invariants — workflow reactive DAG scaling conservation', () => {
  it('scales extensive masses/volumes linearly while keeping intensive molarities invariant across all 4 presets', () => {
    const factors = [0.25, 0.5, 2, 5];

    for (const preset of WORKFLOW_PRESETS) {
      const baseEval = evaluateWorkflow(preset.steps, { scaleFactor: 1 });
      expect(baseEval.ok).toBe(true);

      for (const factor of factors) {
        const scaledSteps = scaleWorkflowSteps(preset.steps, factor);
        const scaledEval = evaluateWorkflow(preset.steps, { scaleFactor: factor });

        expect(scaledEval.ok).toBe(true);
        expect(scaledEval.scaleFactor).toBe(factor);
        expect(scaledSteps.length).toBe(preset.steps.length);

        const baseStep1 = baseEval.steps[0];
        const scaledStep1 = scaledEval.steps[0];

        if (baseStep1.type === 'weigh') {
          expect(scaledStep1.output.massG / baseStep1.output.massG).toBeCloseTo(factor, 5);
          expect(scaledStep1.output.finalVolumeMl / baseStep1.output.finalVolumeMl).toBeCloseTo(factor, 5);
          expect(scaledStep1.effectiveInputs.molarity).toBeCloseTo(baseStep1.effectiveInputs.molarity, 9);
        } else if (baseStep1.type === 'dilute') {
          expect(scaledStep1.output.stockVolumeMl / baseStep1.output.stockVolumeMl).toBeCloseTo(factor, 5);
          expect(scaledStep1.output.diluentVolumeMl / baseStep1.output.diluentVolumeMl).toBeCloseTo(factor, 5);
          expect(scaledStep1.output.foldDilution).toBeCloseTo(baseStep1.output.foldDilution, 9);
          expect(scaledStep1.effectiveInputs.stockConc).toBeCloseTo(baseStep1.effectiveInputs.stockConc, 9);
          expect(scaledStep1.effectiveInputs.targetConc).toBeCloseTo(baseStep1.effectiveInputs.targetConc, 9);
        }

        // Downstream concentration / intensive parameters remain invariant.
        for (let idx = 0; idx < baseEval.steps.length; idx += 1) {
          const b = baseEval.steps[idx];
          const s = scaledEval.steps[idx];
          if (b.type === 'plate') {
            expect(s.output.stockConc).toBeCloseTo(b.output.stockConc, 9);
            expect(s.output.totalStockUl / b.output.totalStockUl).toBeCloseTo(factor, 5);
          }
          if (b.type === 'buffer') {
            expect(s.output.targetPh).toBeCloseTo(b.output.targetPh, 9);
            expect(s.output.acidConc).toBeCloseTo(b.output.acidConc, 9);
            expect(s.output.baseConc).toBeCloseTo(b.output.baseConc, 9);
          }
          if (b.type === 'series') {
            expect(s.output.stockConc).toBeCloseTo(b.output.stockConc, 9);
            expect(s.output.finalConc).toBeCloseTo(b.output.finalConc, 9);
          }
        }
      }
    }
  });
});
