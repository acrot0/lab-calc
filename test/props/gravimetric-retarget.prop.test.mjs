import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { retargetFromActualMass } from '../../src/core/aqueous';
import { molarMass } from '../../src/core/formula';

const runs = { numRuns: 500 };
const modes = ['lock-concentration', 'lock-volume'];
const preparation = fc.record({
  formula: fc.constantFrom('NaCl', 'KCl', 'CuSO4·5H2O', 'MgCl2·6H2O'),
  plannedMolarity: fc.integer({ min: 1, max: 4000 }).map((n) => n / 1000),
  plannedVolumeMl: fc.integer({ min: 5, max: 2000 }),
  purityPct: fc.integer({ min: 500, max: 1000 }).map((n) => n / 10),
  actualMassG: fc.integer({ min: 1, max: 400000 }).map((n) => n / 1000),
});

describe('gravimetric retargeting', () => {
  it('conserves the effective solute and preserves the chosen constraint in both directions', () => {
    fc.assert(fc.property(preparation, (input) => {
      const moles = input.actualMassG * (input.purityPct / 100) / molarMass(input.formula);
      for (const mode of modes) {
        const result = retargetFromActualMass({ ...input, mode });
        expect(result.actualMoles).toBe(moles);
        expect(Math.abs(result.actualMolarity * (result.actualVolumeMl / 1000) - moles)).toBeLessThan(1e-12);
        expect(result.massDeltaG).toBe(input.actualMassG - result.plannedMassG);
        if (mode === 'lock-volume') expect(result.actualVolumeMl).toBe(input.plannedVolumeMl);
        else expect(result.actualMolarity).toBe(input.plannedMolarity);
      }
    }), runs);
  });

  it('returns the exact original concentration and volume when the planned gross mass is weighed', () => {
    fc.assert(fc.property(preparation, (input) => {
      const actualMassG = input.plannedMolarity * (input.plannedVolumeMl / 1000) * molarMass(input.formula) / (input.purityPct / 100);
      for (const mode of modes) {
        expect(retargetFromActualMass({ ...input, actualMassG, mode })).toMatchObject({
          plannedMassG: actualMassG, actualVolumeMl: input.plannedVolumeMl, actualMolarity: input.plannedMolarity,
          massDeltaG: 0, massDeltaPct: 0, volumeDeltaMl: 0, exceedsStandardFlask: false, deviationSeverity: 'ok',
        });
      }
    }), runs);
  });

  it('increases available moles with mass and purity, and increases the unanchored result', () => {
    fc.assert(fc.property(preparation, (input) => {
      for (const mode of modes) {
        const base = retargetFromActualMass({ ...input, mode });
        const heavier = retargetFromActualMass({ ...input, mode, actualMassG: input.actualMassG * 1.05 });
        const lessPure = retargetFromActualMass({ ...input, mode, purityPct: input.purityPct / 2 });
        const field = mode === 'lock-volume' ? 'actualMolarity' : 'actualVolumeMl';
        expect(heavier[field]).toBeGreaterThan(base[field]);
        expect(lessPure[field] * 2).toBeCloseTo(base[field], 6);
        expect(lessPure.plannedMassG).toBe(base.plannedMassG * 2);
        expect(lessPure.actualMoles * 2).toBe(base.actualMoles);
      }
    }), runs);
  });

  it('rejects nonphysical mass, concentration, volume and purity and warns for overfilled glassware', () => {
    const input = { formula: 'NaCl', plannedMolarity: 0.1, plannedVolumeMl: 100, actualMassG: 0.7, mode: 'lock-concentration' };
    fc.assert(fc.property(
      fc.constantFrom('actualMassG', 'plannedMolarity', 'plannedVolumeMl', 'purityPct'),
      fc.oneof(fc.double({ max: 0, noNaN: true }), fc.constantFrom(NaN, Infinity, -Infinity)),
      (key, invalid) => { expect(() => retargetFromActualMass({ ...input, [key]: invalid })).toThrow(); },
    ), runs);
    expect(() => retargetFromActualMass({ ...input, purityPct: 100.01 })).toThrow();
    expect(() => retargetFromActualMass({ ...input, mode: 'free' })).toThrow();
    expect(() => retargetFromActualMass({ ...input, formula: 'not a formula' })).toThrow();
    expect(retargetFromActualMass(input)).toMatchObject({ nearestFlaskMl: 100, exceedsStandardFlask: true, deviationSeverity: 'high' });
    expect(retargetFromActualMass({ ...input, mode: 'lock-volume' })).toMatchObject({ actualVolumeMl: 100, exceedsStandardFlask: false });
  });
});
