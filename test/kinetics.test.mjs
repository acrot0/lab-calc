import { describe, it, expect } from 'vitest';
import {
  fitMichaelisMenten,
  batchInitialRates,
  INHIBITION_MODELS,
  evalInhibitionRate,
  fitEnzymeInhibition,
  chengPrusoff,
} from '../src/calc/kinetics.mjs';
import { CalcError } from '../src/calc/errors.mjs';

function makeInhibitionDataset(model, params, substrates, inhibitors, noiseFn = null) {
  const pts = [];
  let idx = 0;
  for (const inh of inhibitors) {
    for (const s of substrates) {
      const exact = evalInhibitionRate(model, s, inh, params);
      const v = noiseFn ? Math.max(0, exact + noiseFn(idx, exact, s, inh)) : exact;
      pts.push({ s, i: inh, v });
      idx += 1;
    }
  }
  return pts;
}

describe('kinetics.mjs', () => {
  it('fits noiseless Michaelis-Menten parameters accurately', () => {
    const trueVmax = 0.15;
    const trueKm = 0.25;
    const sVals = [0.05, 0.1, 0.2, 0.4, 0.8, 1.6, 3.2];
    const pts = sVals.map((s) => ({ s, v: (trueVmax * s) / (trueKm + s) }));
    const res = fitMichaelisMenten(pts, { enzymeConcM: 1e-6 });
    expect(res.vmax).toBeCloseTo(trueVmax, 5);
    expect(res.km).toBeCloseTo(trueKm, 5);
    expect(res.r2).toBeCloseTo(1, 6);
    expect(res.kcat).toBeCloseTo(150, 2);
  });

  it('extracts net initial rates with blank subtraction', () => {
    const times = [0, 1, 2, 3, 4];
    const out = batchInitialRates({
      times,
      series: [
        { name: 'blank', role: 'blank', values: [0.01, 0.012, 0.014, 0.016, 0.018] },
        { name: 'sample', role: 'sample', values: [0.02, 0.052, 0.084, 0.116, 0.148] },
      ],
      pathLengthCm: 1,
      extinctionCoeff: 18500,
    });
    expect(out.blankSlope).toBeCloseTo(0.002, 6);
    expect(out.samples[0].netSlope).toBeCloseTo(0.03, 6);
    expect(out.samples[0].r2).toBeCloseTo(1, 6);
    expect(out.samples[0].rateMicromolarPerUnit).toBeCloseTo((0.03 / 18500) * 1e6, 4);
  });

  describe('enzyme inhibition global fitting & AICc selection', () => {
    const substrates = [2, 5, 10, 25, 50, 100];
    const inhibitors = [0, 5, 15, 40];

    it.each([
      ['competitive', { vmax: 120, km: 15, ki: 10 }],
      ['noncompetitive', { vmax: 120, km: 15, ki: 12 }],
      ['uncompetitive', { vmax: 120, km: 15, ki: 14 }],
      ['mixed', { vmax: 120, km: 15, ki: 10, alpha: 3 }],
      ['mixed', { vmax: 120, km: 15, ki: 10, alpha: 0.25 }],
    ])('recovers %s mechanism and parameters on noiseless data (%j)', (model, trueParams) => {
      const pts = makeInhibitionDataset(model, trueParams, substrates, inhibitors);
      const res = fitEnzymeInhibition(pts);

      expect(res.n).toBe(substrates.length * inhibitors.length);
      expect(res.inhibitorLevels).toEqual(inhibitors);
      expect(res.bestModel).toBe(model);
      expect(res.ranking[0].model).toBe(model);
      expect(res.ranking[0].deltaAicc).toBe(0);

      const best = res.models[model];
      expect(best.converged).toBe(true);
      expect(best.r2).toBeCloseTo(1, 6);
      expect(best.params.vmax).toBeCloseTo(trueParams.vmax, 4);
      expect(best.params.km).toBeCloseTo(trueParams.km, 4);
      expect(best.params.ki).toBeCloseTo(trueParams.ki, 4);
      if (model === 'mixed') {
        expect(best.params.alpha).toBeCloseTo(trueParams.alpha, 3);
      }

      const weightSum = INHIBITION_MODELS
        .filter((m) => res.models[m].converged)
        .reduce((acc, m) => acc + res.models[m].akaikeWeight, 0);
      expect(weightSum).toBeCloseTo(1, 8);

      // Smooth MM curves (40 points from 0 to maxS * 1.1) and Lineweaver-Burk invariants
      expect(best.curves).toHaveLength(inhibitors.length);
      expect(best.lineweaverBurk).toHaveLength(inhibitors.length);
      for (let k = 0; k < inhibitors.length; k += 1) {
        const curve = best.curves[k];
        expect(curve.points).toHaveLength(40);
        expect(curve.points[0].s).toBe(0);
        expect(curve.points[0].v).toBe(0);
        expect(curve.points[39].s).toBeCloseTo(res.maxS * 1.1, 8);
        expect(curve.intercept).toBeCloseTo(1 / curve.apparentVmax, 8);
        expect(curve.slope).toBeCloseTo(curve.apparentKm / curve.apparentVmax, 8);
      }

      if (model === 'competitive') {
        expect(best.lineweaverBurk[0].intercept).toBeCloseTo(best.lineweaverBurk[3].intercept, 6);
      } else if (model === 'noncompetitive') {
        expect(best.lineweaverBurk[0].apparentKm).toBeCloseTo(best.lineweaverBurk[3].apparentKm, 6);
      } else if (model === 'uncompetitive') {
        expect(best.lineweaverBurk[0].slope).toBeCloseTo(best.lineweaverBurk[3].slope, 6);
      }
    });

    it.each([
      ['competitive', { vmax: 100, km: 18, ki: 8 }],
      ['noncompetitive', { vmax: 100, km: 18, ki: 10 }],
      ['uncompetitive', { vmax: 100, km: 18, ki: 12 }],
      ['mixed', { vmax: 100, km: 18, ki: 9, alpha: 3 }],
      ['mixed', { vmax: 100, km: 18, ki: 9, alpha: 0.25 }],
    ])('recovers %s mechanism with 95% CIs bracketing truth on noisy data (%j)', (model, trueParams) => {
      // Deterministic zero-mean pseudo-noise (~1.2% of rate)
      const noise = (idx, exact) => exact * 0.012 * Math.sin(idx * 2.37 + 0.5);
      const pts = makeInhibitionDataset(model, trueParams, substrates, inhibitors, noise);
      const res = fitEnzymeInhibition(pts);

      expect(res.bestModel).toBe(model);
      const best = res.models[model];
      expect(best.dof).toBe(pts.length - (model === 'mixed' ? 4 : 3));
      expect(best.se).not.toBeNull();
      expect(best.ci95).not.toBeNull();

      for (const key of Object.keys(trueParams)) {
        expect(best.params[key]).toBeCloseTo(trueParams[key], 0);
        const relErr = Math.abs(best.params[key] - trueParams[key]) / trueParams[key];
        expect(relErr).toBeLessThan(0.08);
        const [lo, hi] = best.ci95[key];
        expect(lo).toBeLessThanOrEqual(trueParams[key]);
        expect(hi).toBeGreaterThanOrEqual(trueParams[key]);
      }

      const weightSum = Object.values(res.models)
        .filter((m) => m.converged)
        .reduce((acc, m) => acc + m.akaikeWeight, 0);
      expect(weightSum).toBeCloseTo(1, 8);
    });

    it('fits accurately when the lowest inhibitor concentration is non-zero and s=0 is present', () => {
      const trueParams = { vmax: 80, km: 12, ki: 6 };
      const pts = makeInhibitionDataset('competitive', trueParams, [0, 3, 6, 12, 30, 60], [2, 6, 18]);
      const res = fitEnzymeInhibition(pts);
      expect(res.bestModel).toBe('competitive');
      expect(res.models.competitive.params.vmax).toBeCloseTo(trueParams.vmax, 3);
      expect(res.models.competitive.params.km).toBeCloseTo(trueParams.km, 3);
      expect(res.models.competitive.params.ki).toBeCloseTo(trueParams.ki, 3);
    });
  });

  describe('chengPrusoff IC50 -> Ki conversion', () => {
    it.each([
      ['competitive', 100, 20, 10, undefined, 100 / 3, null],
      ['noncompetitive', 45, 20, 10, undefined, 45, 45],
      ['uncompetitive', 60, 20, 10, undefined, 60 / 1.5, 60 / 1.5],
      ['mixed', 90, 20, 10, 3, (90 * (1 + 2 / 3)) / 3, ((90 * (1 + 2 / 3)) / 3) * 3],
      ['mixed', 90, 20, 10, 0.25, (90 * (1 + 2 / 0.25)) / 3, ((90 * (1 + 2 / 0.25)) / 3) * 0.25],
    ])('computes exact Ki and satisfies 50% inhibition identity for %s', (mode, ic50, substrate, km, alpha, expectedKi, expectedKiPrime) => {
      const out = chengPrusoff({ ic50, substrate, km, mode, alpha });
      expect(out.ki).toBeCloseTo(expectedKi, 10);
      expect(out.sOverKm).toBeCloseTo(substrate / km, 10);
      if (expectedKiPrime === null) {
        expect(out.kiPrime).toBeNull();
      } else {
        expect(out.kiPrime).toBeCloseTo(expectedKiPrime, 10);
      }

      const rateParams = {
        vmax: 100,
        km,
        ki: out.ki,
        ...(mode === 'mixed' ? { alpha } : {}),
      };
      const v0 = evalInhibitionRate(mode, substrate, 0, rateParams);
      const vIc50 = evalInhibitionRate(mode, substrate, ic50, rateParams);
      expect(vIc50).toBeCloseTo(0.5 * v0, 10);
    });
  });

  describe('validation and error codes', () => {
    const catchCode = (fn) => {
      try {
        fn();
        throw new Error('Expected CalcError');
      } catch (err) {
        expect(err).toBeInstanceOf(CalcError);
        return err.code;
      }
    };

    it('validates fitEnzymeInhibition inputs', () => {
      expect(catchCode(() => fitEnzymeInhibition([
        { s: 1, i: 0, v: 1 },
        { s: 2, i: 0, v: 2 },
        { s: 3, i: 1, v: 1.5 },
      ]))).toBe('inhibitionTooFewPoints');

      expect(catchCode(() => fitEnzymeInhibition([
        { s: 1, i: 0, v: 1 },
        { s: 2, i: 0, v: 2 },
        { s: 4, i: 0, v: 3 },
        { s: 8, i: 0, v: 4 },
        { s: 16, i: 0, v: 4.5 },
        { s: 32, i: 0, v: 4.8 },
      ]))).toBe('inhibitionNeedTwoInhibitors');

      expect(catchCode(() => fitEnzymeInhibition([
        { s: 1, i: 0, v: 1 },
        { s: 2, i: 0, v: 2 },
        { s: 1, i: 5, v: 0.5 },
        { s: 2, i: 5, v: 1 },
        { s: 0, i: 0, v: 0 },
        { s: 0, i: 5, v: 0 },
      ]))).toBe('inhibitionNeedThreeSubstrates');

      expect(catchCode(() => fitEnzymeInhibition([
        { s: -1, i: 0, v: 1 },
        { s: 2, i: 0, v: 2 },
        { s: 4, i: 0, v: 3 },
        { s: 1, i: 5, v: 0.5 },
        { s: 2, i: 5, v: 1 },
        { s: 4, i: 5, v: 1.5 },
      ]))).toBe('mustNotBeNegative');

      expect(catchCode(() => fitEnzymeInhibition([
        { s: Number.NaN, i: 0, v: 1 },
        { s: 2, i: 0, v: 2 },
        { s: 4, i: 0, v: 3 },
        { s: 1, i: 5, v: 0.5 },
        { s: 2, i: 5, v: 1 },
        { s: 4, i: 5, v: 1.5 },
      ]))).toBe('mustBeFinite');
    });

    it('validates evalInhibitionRate and chengPrusoff inputs', () => {
      expect(catchCode(() => evalInhibitionRate('irreversible', 10, 5, { vmax: 10, km: 5, ki: 2 })))
        .toBe('inhibitionInvalidModel');
      expect(catchCode(() => evalInhibitionRate('competitive', 10, 5, { vmax: 0, km: 5, ki: 2 })))
        .toBe('mustBePositive');
      expect(catchCode(() => evalInhibitionRate('mixed', 10, 5, { vmax: 10, km: 5, ki: 2 })))
        .toBe('mustBeFinite');

      expect(catchCode(() => chengPrusoff({ ic50: 10, substrate: 5, km: 5, mode: 'bad' })))
        .toBe('inhibitionInvalidModel');
      expect(catchCode(() => chengPrusoff({ ic50: 10, substrate: 0, km: 5, mode: 'uncompetitive' })))
        .toBe('mustBePositive');
      expect(catchCode(() => chengPrusoff({ ic50: -1, substrate: 5, km: 5, mode: 'competitive' })))
        .toBe('mustBePositive');
    });
  });
});
