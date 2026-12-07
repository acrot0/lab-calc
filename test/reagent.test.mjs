import { describe, it, expect } from 'vitest';
import { molarityFromPercent, volumeForMolarity, normality, equivalentWeight, molality, moleFraction, activityCoefficient, withinDaviesRange, ionicStrength } from '../src/core/aqueous';
import { beerLambert, standardCurve, predictFromCurve, fitFourPL, interpolateFourPL } from '../src/core/spectro-calib';
import { tQuantile } from '../src/core/stats-dist';

/**
 * Reference values are hand-computed from the chemistry, using published
 * reagent data (concentrated HCl is 37% w/w, ρ 1.19 g/mL; concentrated H2SO4 is
 * 98%, ρ 1.84; ammonia is 28%, ρ 0.90).
 */

describe('molarityFromPercent', () => {
  it('should give the molarity of concentrated hydrochloric acid', () => {
    // 37% w/w, ρ 1.19 g/mL, M 36.46
    // 1000 mL × 1.19 g/mL × 0.37 = 440.3 g/L ÷ 36.46 = 12.08 M
    const r = molarityFromPercent({ percent: 37, density: 1.19, formula: 'HCl' });
    expect(r.molarity).toBeCloseTo(12.08, 1);
  });

  it('should give the molarity of concentrated sulfuric acid', () => {
    // 98% w/w, ρ 1.84, M 98.08 → 1000×1.84×0.98/98.08 = 18.4 M
    expect(molarityFromPercent({ percent: 98, density: 1.84, formula: 'H2SO4' }).molarity)
      .toBeCloseTo(18.4, 1);
  });

  it('should give the molarity of concentrated ammonia', () => {
    // 28% w/w, ρ 0.90, M 17.03 → 1000×0.90×0.28/17.03 = 14.8 M
    expect(molarityFromPercent({ percent: 28, density: 0.90, formula: 'NH3' }).molarity)
      .toBeCloseTo(14.8, 1);
  });

  it('should report the grams per litre it derived', () => {
    expect(molarityFromPercent({ percent: 37, density: 1.19, formula: 'HCl' }).gramsPerL)
      .toBeCloseTo(440.3, 1);
  });

  it('should reject a percentage above 100', () => {
    expect(() => molarityFromPercent({ percent: 120, density: 1.19, formula: 'HCl' })).toThrow();
  });

  it('should reject a non-positive density rather than dividing by zero', () => {
    expect(() => molarityFromPercent({ percent: 37, density: 0, formula: 'HCl' })).toThrow();
  });
});

describe('volumeForMolarity', () => {
  it('should compute how much concentrated HCl makes 1 L of 1 M', () => {
    // 1 mol ÷ 12.08 M = 82.8 mL
    const r = volumeForMolarity({ percent: 37, density: 1.19, formula: 'HCl', targetMolarity: 1, targetVolumeMl: 1000 });
    expect(r.volumeMl).toBeCloseTo(82.8, 1);
    expect(r.stockMolarity).toBeCloseTo(12.08, 1);
  });

  it('should scale with the target volume', () => {
    const a = volumeForMolarity({ percent: 37, density: 1.19, formula: 'HCl', targetMolarity: 1, targetVolumeMl: 500 });
    const b = volumeForMolarity({ percent: 37, density: 1.19, formula: 'HCl', targetMolarity: 1, targetVolumeMl: 1000 });
    expect(b.volumeMl).toBeCloseTo(a.volumeMl * 2, 3);
  });

  it('should warn when the stock is weaker than the target', () => {
    // Cannot reach 15 M from a 12 M stock.
    expect(() => volumeForMolarity({ percent: 37, density: 1.19, formula: 'HCl', targetMolarity: 15, targetVolumeMl: 100 }))
      .toThrow(expect.objectContaining({ code: 'diluteUp' }));
  });
});

describe('equivalentWeight', () => {
  it('should equal the molar mass for a monoprotic acid', () => {
    expect(equivalentWeight({ formula: 'HCl', n: 1 })).toBeCloseTo(36.46, 1);
  });

  it('should halve the molar mass for a diprotic acid', () => {
    // H2SO4: 98.08 / 2 = 49.04
    expect(equivalentWeight({ formula: 'H2SO4', n: 2 })).toBeCloseTo(49.04, 1);
  });

  it('should third the molar mass for a triprotic acid', () => {
    // H3PO4: 97.99 / 3 = 32.66
    expect(equivalentWeight({ formula: 'H3PO4', n: 3 })).toBeCloseTo(32.66, 1);
  });

  it('should reject a non-positive equivalent count', () => {
    expect(() => equivalentWeight({ formula: 'HCl', n: 0 })).toThrow();
  });
});

describe('normality', () => {
  it('should equal molarity for a monoprotic acid', () => {
    expect(normality({ molarity: 1, n: 1 })).toBeCloseTo(1, 6);
  });

  it('should double molarity for a diprotic acid', () => {
    expect(normality({ molarity: 0.5, n: 2 })).toBeCloseTo(1, 6);
  });

  it('should reject a non-positive equivalent count', () => {
    expect(() => normality({ molarity: 1, n: 0 })).toThrow();
  });
});

describe('molality and mole fraction', () => {
  it('should compute molality from moles of solute and kg of solvent', () => {
    // 0.5 mol in 0.5 kg water = 1 mol/kg
    expect(molality({ molesSolute: 0.5, solventKg: 0.5 })).toBeCloseTo(1, 6);
  });

  it('should reject a zero solvent mass rather than dividing by zero', () => {
    expect(() => molality({ molesSolute: 0.5, solventKg: 0 })).toThrow();
  });

  it('should compute a mole fraction', () => {
    // 1 mol solute in 9 mol solvent → 0.1
    expect(moleFraction({ molesSolute: 1, molesSolvent: 9 })).toBeCloseTo(0.1, 6);
  });

  it('should give a mole fraction of 1 for a pure solute', () => {
    expect(moleFraction({ molesSolute: 1, molesSolvent: 0 })).toBeCloseTo(1, 6);
  });

  it('should reject a zero total rather than returning NaN', () => {
    expect(() => moleFraction({ molesSolute: 0, molesSolvent: 0 })).toThrow();
  });
});

describe('ionicStrength', () => {
  it('should compute the ionic strength of a 1:1 salt', () => {
    // 0.1 M NaCl: ½(0.1×1² + 0.1×1²) = 0.1
    expect(ionicStrength([{ conc: 0.1, charge: 1 }, { conc: 0.1, charge: -1 }])).toBeCloseTo(0.1, 6);
  });

  it('should weight by charge squared, so a 2:1 salt gives more', () => {
    // 0.1 M CaCl2: ½(0.1×4 + 0.2×1) = 0.3
    expect(ionicStrength([{ conc: 0.1, charge: 2 }, { conc: 0.2, charge: -1 }])).toBeCloseTo(0.3, 6);
  });

  it('should be zero for a non-electrolyte', () => {
    expect(ionicStrength([])).toBe(0);
  });

  it('should reject a malformed ion entry', () => {
    expect(() => ionicStrength([{ conc: -1, charge: 1 }])).toThrow();
  });
});

describe('activityCoefficient', () => {
  it('should be 1 in an infinitely dilute solution', () => {
    // Debye–Hückel reduces to γ = 1 as I → 0
    expect(activityCoefficient({ ionicStrength: 0, charge: 1 })).toBeCloseTo(1, 3);
  });

  it('should be below 1 at finite ionic strength', () => {
    // The whole point: real solutions are less ideal than the model assumes.
    const g = activityCoefficient({ ionicStrength: 0.1, charge: 1 });
    expect(g).toBeLessThan(1);
    expect(g).toBeGreaterThan(0.7);
  });

  it('should give a smaller coefficient for a divalent ion at the same strength', () => {
    const mono = activityCoefficient({ ionicStrength: 0.05, charge: 1 });
    const di = activityCoefficient({ ionicStrength: 0.05, charge: 2 });
    expect(di).toBeLessThan(mono);
  });

  it('should match the textbook value for a 1:1 electrolyte at I = 0.1', () => {
    // Davies: −0.51·1·(√0.1/(1+√0.1) − 0.3·0.1) = −0.1072 → γ = 0.781
    expect(activityCoefficient({ ionicStrength: 0.1, charge: 1 })).toBeCloseTo(0.78, 1);
  });

  it('should stay valid at physiological ionic strength', () => {
    // I ≈ 0.15 M is ordinary cell medium — below the extended Debye–Hückel
    // range, which is why Davies was chosen. γ should be a believable ~0.75.
    const g = activityCoefficient({ ionicStrength: 0.15, charge: 1 });
    expect(g).toBeGreaterThan(0.7);
    expect(g).toBeLessThan(0.8);
  });

  it('should approach 1 as the solution becomes infinitely dilute', () => {
    // Davies keeps a √I term, so convergence to 1 is asymptotic rather than
    // exact — 1e-8 M still sits 1.2e-4 below unity, which is the correct
    // behaviour, not an error.
    const g = activityCoefficient({ ionicStrength: 1e-8, charge: 1 });
    expect(g).toBeGreaterThan(0.999);
    expect(g).toBeLessThanOrEqual(1);
  });

  it('should be exactly 1 at zero ionic strength', () => {
    // The one point where the model must not introduce a residual.
    expect(activityCoefficient({ ionicStrength: 0, charge: 1 })).toBe(1);
  });

  it('should reject a negative ionic strength', () => {
    expect(() => activityCoefficient({ ionicStrength: -1, charge: 1 })).toThrow();
  });

  it('should reject a non-integer charge', () => {
    expect(() => activityCoefficient({ ionicStrength: 0.1, charge: 1.5 })).toThrow();
  });
});

describe('beerLambert', () => {
  it('should compute absorbance from concentration and path length', () => {
    // A = ε·c·l = 15000 × 5e-5 × 1 = 0.75
    expect(beerLambert({ epsilon: 15000, conc: 5e-5, pathCm: 1 }).absorbance).toBeCloseTo(0.75, 6);
  });

  it('should solve for concentration when given absorbance', () => {
    const r = beerLambert({ epsilon: 15000, absorbance: 0.75, pathCm: 1 });
    expect(r.conc).toBeCloseTo(5e-5, 10);
  });

  it('should scale linearly with path length', () => {
    const a = beerLambert({ epsilon: 15000, conc: 5e-5, pathCm: 1 }).absorbance;
    const b = beerLambert({ epsilon: 15000, conc: 5e-5, pathCm: 2 }).absorbance;
    expect(b).toBeCloseTo(a * 2, 6);
  });

  it('should flag absorbance outside the linear range', () => {
    // Above ~1.5 the relationship stops being linear in practice, and a
    // concentration read from it is unreliable — worth saying.
    const r = beerLambert({ epsilon: 50000, conc: 1e-4, pathCm: 1 });
    expect(r.absorbance).toBeGreaterThan(1.5);
    expect(r.linearityWarning).toBeTruthy();
  });

  it('should not warn inside the linear range', () => {
    expect(beerLambert({ epsilon: 15000, conc: 5e-5, pathCm: 1 }).linearityWarning).toBeFalsy();
  });

  it('should reject a non-positive extinction coefficient', () => {
    expect(() => beerLambert({ epsilon: 0, conc: 1e-4, pathCm: 1 })).toThrow();
  });
});

describe('standardCurve', () => {
  // A clean line: y = 0.5x + 0.02
  const pts = [
    { x: 0, y: 0.02 }, { x: 1, y: 0.52 }, { x: 2, y: 1.02 }, { x: 3, y: 1.52 }, { x: 4, y: 2.02 },
  ];

  it('should recover the slope and intercept of a clean line', () => {
    const f = standardCurve(pts);
    expect(f.slope).toBeCloseTo(0.5, 6);
    expect(f.intercept).toBeCloseTo(0.02, 6);
  });

  it('should report an R² of 1 for a perfect line', () => {
    expect(standardCurve(pts).r2).toBeCloseTo(1, 6);
  });

  it('should report a lower R² for scattered points', () => {
    const noisy = [...pts.slice(0, 4), { x: 4, y: 1.4 }];
    expect(standardCurve(noisy).r2).toBeLessThan(0.99);
  });

  it('should require at least three points to be meaningful', () => {
    expect(() => standardCurve([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toThrow();
  });

  it('should reject points that do not vary in x', () => {
    expect(() => standardCurve([{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }])).toThrow();
  });

  it('should default to weight "none" and provide backCalc rows', () => {
    const f = standardCurve(pts);
    expect(f.weight).toBe('none');
    expect(f.backCalc).toHaveLength(5);
    expect(f.backCalc[0].x).toBe(0);
    expect(f.backCalc[0].y).toBe(0.02);
    expect(f.backCalc[0].yHat).toBeCloseTo(0.02, 9);
    expect(f.backCalc[0].xCalc).toBeCloseTo(0, 9);
    expect(f.backCalc[0].rePct).toBeNull();
    expect(f.backCalc[2].xCalc).toBeCloseTo(2, 6);
    expect(f.backCalc[2].rePct).toBeCloseTo(0, 6);
  });

  it('should match hand-computed 1/x weighted regression', () => {
    const weightedPts = [{ x: 1, y: 2 }, { x: 2, y: 4 }, { x: 10, y: 15 }];
    const f = standardCurve(weightedPts, { weight: '1/x' });
    expect(f.weight).toBe('1/x');
    expect(f.slope).toBeCloseTo(171 / 118, 9);
    expect(f.intercept).toBeCloseTo(3.4375 - (171 / 118) * 1.875, 9);
    expect(f.backCalc[0].xCalc).toBeCloseTo((2 - f.intercept) / f.slope, 9);
    expect(f.backCalc[0].rePct).toBeCloseTo(((f.backCalc[0].xCalc - 1) / 1) * 100, 9);
  });

  it('should match hand-computed 1/x2 weighted regression', () => {
    const weightedPts = [{ x: 1, y: 2 }, { x: 2, y: 4 }, { x: 10, y: 15 }];
    const f = standardCurve(weightedPts, { weight: '1/x2' });
    expect(f.weight).toBe('1/x2');
    expect(f.slope).toBeCloseTo(189 / 122, 9);
    expect(f.intercept).toBeCloseTo(65 / 122, 9);
    expect(f.r2).toBeGreaterThan(0.9);
  });

  it('should reject non-positive x values for weighted regressions', () => {
    expect(() => standardCurve(pts, { weight: '1/x' })).toThrow();
    expect(() => standardCurve(pts, { weight: '1/x2' })).toThrow();
    expect(() => standardCurve([{ x: -1, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 3 }], { weight: '1/x' })).toThrow();
  });

  it('should reject an unknown weighting mode', () => {
    expect(() => standardCurve(pts, { weight: '1/y' })).toThrow();
  });
});

describe('predictFromCurve', () => {
  it('should invert the fit to give a concentration', () => {
    const f = standardCurve([
      { x: 0, y: 0.02 }, { x: 1, y: 0.52 }, { x: 2, y: 1.02 }, { x: 3, y: 1.52 },
    ]);
    expect(predictFromCurve(f, 1.02).value).toBeCloseTo(2, 4);
  });

  it('should warn when the reading sits outside the calibrated range', () => {
    // Extrapolating past the standards is a common and quiet source of error.
    const f = standardCurve([
      { x: 0, y: 0.02 }, { x: 1, y: 0.52 }, { x: 2, y: 1.02 }, { x: 3, y: 1.52 },
    ]);
    const r = predictFromCurve(f, 5.0);
    expect(r.value).toBeGreaterThan(3);
    expect(r.outOfRange).toBe(true);
  });

  it('should not flag a reading inside the range', () => {
    const f = standardCurve([
      { x: 0, y: 0.02 }, { x: 1, y: 0.52 }, { x: 2, y: 1.02 }, { x: 3, y: 1.52 },
    ]);
    expect(predictFromCurve(f, 1.02).outOfRange).toBe(false);
  });
});

describe('withinDaviesRange', () => {
  /*
   * The Davies equation has a minimum near I = 0.5 and then rises without
   * bound: at I = 1.95 a singly-charged ion reaches γ = 1, and at I = 5 it
   * reaches 2.59. An activity coefficient above 1 says the ion behaves as if
   * it were more concentrated than it is, which the model cannot support — it
   * is the fitted term extrapolating.
   *
   * The function still returns the number, because a caller may be plotting
   * the curve. What these tests pin is that the range check exists and agrees
   * with where the physics stops making sense.
   */
  it('should accept ionic strengths inside the fitted range', () => {
    for (const I of [0, 0.001, 0.1, 0.3, 0.5]) {
      expect(withinDaviesRange(I), `I=${I}`).toBe(true);
    }
  });

  it('should reject ionic strengths past it', () => {
    for (const I of [0.6, 1, 2, 5]) {
      expect(withinDaviesRange(I), `I=${I}`).toBe(false);
    }
  });

  it('should reject a non-finite value rather than defaulting to in-range', () => {
    // A NaN reaching the range check means an upstream calculation failed;
    // answering "in range" would suppress the warning exactly when it matters.
    expect(withinDaviesRange(NaN)).toBe(false);
    expect(withinDaviesRange(Infinity)).toBe(false);
    expect(withinDaviesRange(undefined)).toBe(false);
  });

  it('should agree with where the returned gamma becomes unphysical', () => {
    // The boundary is not arbitrary: it is where the equation stops producing
    // a value a correction factor could be. At the limit gamma is still below
    // 1; a little past it, it is not.
    const atLimit = activityCoefficient({ ionicStrength: 0.5, charge: 1 });
    expect(atLimit).toBeLessThan(1);
    const past = activityCoefficient({ ionicStrength: 2, charge: 1 });
    expect(past).toBeGreaterThan(1);
    expect(withinDaviesRange(2)).toBe(false);
  });
});

describe('fitFourPL', () => {
  const fourPlY = (x, bottom, top, ec50, hillSlope) => (
    bottom + (top - bottom) / (1 + 10 ** ((Math.log10(ec50) - Math.log10(x)) * hillSlope))
  );

  it('should recover an exact increasing ELISA 4PL curve within 0.5%', () => {
    const truth = { bottom: 0.05, top: 2.45, ec50: 12.5, hillSlope: 1.2 };
    const xs = [0.1, 0.3, 1, 3, 10, 30, 100, 300];
    const pts = xs.map((x) => ({ x, y: fourPlY(x, truth.bottom, truth.top, truth.ec50, truth.hillSlope) }));

    const fit = fitFourPL(pts);
    expect(fit.converged).toBe(true);
    expect(fit.direction).toBe('increasing');
    expect(fit.weight).toBe('none');
    expect(fit.n).toBe(8);
    expect(Math.abs(fit.bottom - truth.bottom) / truth.bottom).toBeLessThan(0.005);
    expect(Math.abs(fit.top - truth.top) / truth.top).toBeLessThan(0.005);
    expect(Math.abs(fit.ec50 - truth.ec50) / truth.ec50).toBeLessThan(0.005);
    expect(Math.abs(fit.hillSlope - truth.hillSlope) / truth.hillSlope).toBeLessThan(0.005);
    expect(fit.logEc50).toBeCloseTo(Math.log10(fit.ec50), 9);
    expect(fit.r2).toBeCloseTo(1, 6);
    expect(fit.rmse).toBeLessThan(1e-6);
    expect(fit.curvePoints).toHaveLength(80);
    expect(fit.curvePoints[0].x).toBeCloseTo(0.1 / 2, 9);
    expect(fit.curvePoints[79].x).toBeCloseTo(300 * 2, 9);
  });

  it('should recover an exact decreasing IC50 inhibition curve within 0.5%', () => {
    const truth = { bottom: 5, top: 100, ic50: 0.45, hillSlope: -1.35 };
    const xs = [0.005, 0.02, 0.08, 0.3, 1, 4, 15, 60];
    const pts = xs.map((x) => ({ x, y: fourPlY(x, truth.bottom, truth.top, truth.ic50, truth.hillSlope) }));

    const fit = fitFourPL(pts);
    expect(fit.converged).toBe(true);
    expect(fit.direction).toBe('decreasing');
    expect(fit.top).toBeGreaterThan(fit.bottom);
    expect(Math.abs(fit.bottom - truth.bottom) / truth.bottom).toBeLessThan(0.005);
    expect(Math.abs(fit.top - truth.top) / truth.top).toBeLessThan(0.005);
    expect(Math.abs(fit.ec50 - truth.ic50) / truth.ic50).toBeLessThan(0.005);
    expect(Math.abs(fit.hillSlope - truth.hillSlope) / Math.abs(truth.hillSlope)).toBeLessThan(0.005);
    expect(fit.r2).toBeCloseTo(1, 6);
  });

  it('should fit noisy realistic ELISA data across none, 1/y, and 1/y2 weights', () => {
    const elisaPts = [
      { x: 0.5, y: 0.098 },
      { x: 1.5, y: 0.165 },
      { x: 5, y: 0.445 },
      { x: 15, y: 1.08 },
      { x: 45, y: 1.84 },
      { x: 135, y: 2.26 },
      { x: 405, y: 2.41 },
      { x: 1215, y: 2.46 },
    ];

    for (const weight of ['none', '1/y', '1/y2']) {
      const fit = fitFourPL(elisaPts, { weight });
      expect(fit.converged).toBe(true);
      expect(fit.weight).toBe(weight);
      expect(fit.r2).toBeGreaterThan(0.99);
      expect(fit.residuals).toHaveLength(elisaPts.length);
      expect(fit.backCalc).toHaveLength(elisaPts.length);
      for (const row of fit.backCalc) {
        if (row.xCalc !== null) {
          expect(row.xCalc).toBeGreaterThan(0);
          expect(Number.isFinite(row.rePct)).toBe(true);
          expect(row.pass15).toBe(Math.abs(row.rePct) <= 15);
        } else {
          expect(row.rePct).toBeNull();
          expect(row.pass15).toBe(false);
        }
      }
      for (const midRow of fit.backCalc.slice(1, -1)) {
        expect(midRow.xCalc).toBeGreaterThan(0);
        expect(midRow.pass15).toBe(true);
      }
      expect(fit.se.bottom).toBeGreaterThan(0);
      expect(fit.se.top).toBeGreaterThan(0);
      expect(fit.se.logEc50).toBeGreaterThan(0);
      expect(fit.se.hillSlope).toBeGreaterThan(0);
    }

    const fitNone = fitFourPL(elisaPts, { weight: 'none' });
    const fitWeighted = fitFourPL(elisaPts, { weight: '1/y2' });
    expect(Math.abs(fitWeighted.backCalc[1].rePct)).toBeLessThan(Math.abs(fitNone.backCalc[1].rePct) + 5);
  });

  it('should set parameter SEs, ci95, and curve bands to null when n === 4', () => {
    const xs = [1, 5, 25, 125];
    const pts = xs.map((x) => ({ x, y: fourPlY(x, 0.1, 2.0, 10, 1.1) }));
    const fit = fitFourPL(pts);
    expect(fit.converged).toBe(true);
    expect(fit.se).toEqual({ bottom: null, top: null, logEc50: null, hillSlope: null });
    expect(fit.ci95).toBeNull();
    expect(fit.curvePoints).toHaveLength(80);
    for (const pt of fit.curvePoints) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
      expect(pt.yLo).toBeNull();
      expect(pt.yHi).toBeNull();
    }
  });

  it('should compute exact 95% parameter CIs and delta-method confidence bands for noisy ELISA & IC50 curves', () => {
    const elisaXs = [0.5, 1.5, 5, 15, 45, 135, 405, 1215];
    const elisaNoise = [0.008, -0.012, 0.018, -0.025, 0.021, -0.015, 0.011, -0.009];
    const elisaPts = elisaXs.map((x, i) => ({
      x,
      y: fourPlY(x, 0.08, 2.48, 22.5, 1.15) + elisaNoise[i],
    }));

    const ic50Xs = [0.005, 0.02, 0.08, 0.3, 1, 4, 15, 60];
    const ic50Noise = [0.8, -1.1, 1.5, -1.8, 1.3, -1.0, 0.7, -0.6];
    const ic50Pts = ic50Xs.map((x, i) => ({
      x,
      y: fourPlY(x, 5, 100, 0.45, -1.35) + ic50Noise[i],
    }));

    for (const pts of [elisaPts, ic50Pts]) {
      const fit = fitFourPL(pts);
      const expectedTCrit = tQuantile(0.975, pts.length - 4);
      expect(fit.ci95).not.toBeNull();
      expect(fit.ci95.df).toBe(pts.length - 4);
      expect(fit.ci95.tCrit).toBeCloseTo(expectedTCrit, 12);

      expect(fit.ci95.bottom[0]).toBeLessThan(fit.bottom);
      expect(fit.bottom).toBeLessThan(fit.ci95.bottom[1]);
      expect(fit.ci95.top[0]).toBeLessThan(fit.top);
      expect(fit.top).toBeLessThan(fit.ci95.top[1]);
      expect(fit.ci95.hillSlope[0]).toBeLessThan(fit.hillSlope);
      expect(fit.hillSlope).toBeLessThan(fit.ci95.hillSlope[1]);

      const halfLog = expectedTCrit * fit.se.logEc50;
      expect(fit.ci95.logEc50[0]).toBeCloseTo(fit.logEc50 - halfLog, 12);
      expect(fit.ci95.logEc50[1]).toBeCloseTo(fit.logEc50 + halfLog, 12);
      expect(fit.ci95.logEc50[1] - fit.logEc50).toBeCloseTo(fit.logEc50 - fit.ci95.logEc50[0], 12);

      expect(fit.ci95.ec50[0]).toBeLessThan(fit.ec50);
      expect(fit.ec50).toBeLessThan(fit.ci95.ec50[1]);
      expect(fit.ci95.ec50[0]).toBeCloseTo(10 ** fit.ci95.logEc50[0], 12);
      expect(fit.ci95.ec50[1]).toBeCloseTo(10 ** fit.ci95.logEc50[1], 12);
      expect(fit.ci95.ec50[1] - fit.ec50).toBeGreaterThan(fit.ec50 - fit.ci95.ec50[0]);

      expect(fit.curvePoints).toHaveLength(80);
      for (const pt of fit.curvePoints) {
        expect(Number.isFinite(pt.yLo)).toBe(true);
        expect(Number.isFinite(pt.yHi)).toBe(true);
        expect(pt.yLo).toBeLessThanOrEqual(pt.y);
        expect(pt.y).toBeLessThanOrEqual(pt.yHi);
        expect(pt.yHi - pt.yLo).toBeGreaterThan(0);
      }
    }

    const lowNoisePts = elisaXs.map((x, i) => ({
      x,
      y: fourPlY(x, 0.08, 2.48, 22.5, 1.15) + 0.2 * elisaNoise[i],
    }));
    const highNoiseFit = fitFourPL(elisaPts);
    const lowNoiseFit = fitFourPL(lowNoisePts);
    for (let i = 0; i < 80; i += 1) {
      const highWidth = highNoiseFit.curvePoints[i].yHi - highNoiseFit.curvePoints[i].yLo;
      const lowWidth = lowNoiseFit.curvePoints[i].yHi - lowNoiseFit.curvePoints[i].yLo;
      expect(lowWidth).toBeLessThan(highWidth);
    }

    const scaledPts = elisaPts.map(({ x, y }) => ({ x: x * 10, y }));
    const scaledFit = fitFourPL(scaledPts);
    expect(scaledFit.ec50).toBeCloseTo(highNoiseFit.ec50 * 10, 6);
    expect(scaledFit.ci95.ec50[0]).toBeCloseTo(highNoiseFit.ci95.ec50[0] * 10, 6);
    expect(scaledFit.ci95.ec50[1]).toBeCloseTo(highNoiseFit.ci95.ec50[1] * 10, 6);
    expect(scaledFit.ci95.bottom[0]).toBeCloseTo(highNoiseFit.ci95.bottom[0], 8);
    expect(scaledFit.ci95.bottom[1]).toBeCloseTo(highNoiseFit.ci95.bottom[1], 8);
    expect(scaledFit.ci95.top[0]).toBeCloseTo(highNoiseFit.ci95.top[0], 8);
    expect(scaledFit.ci95.top[1]).toBeCloseTo(highNoiseFit.ci95.top[1], 8);
    expect(scaledFit.ci95.hillSlope[0]).toBeCloseTo(highNoiseFit.ci95.hillSlope[0], 8);
    expect(scaledFit.ci95.hillSlope[1]).toBeCloseTo(highNoiseFit.ci95.hillSlope[1], 8);
  });

  it('should reject invalid inputs with the proper CalcError codes', () => {
    const valid = [
      { x: 1, y: 0.1 },
      { x: 5, y: 0.5 },
      { x: 25, y: 1.5 },
      { x: 125, y: 2.3 },
    ];
    expect(() => fitFourPL(valid.slice(0, 3)))
      .toThrow(expect.objectContaining({ code: 'fourPlTooFewPoints' }));
    expect(() => fitFourPL([{ x: 0, y: 0.1 }, ...valid.slice(1)]))
      .toThrow(expect.objectContaining({ code: 'fourPlNonPositiveX' }));
    expect(() => fitFourPL([{ x: -2, y: 0.1 }, ...valid.slice(1)]))
      .toThrow(expect.objectContaining({ code: 'fourPlNonPositiveX' }));
    expect(() => fitFourPL([{ x: 1, y: 0 }, ...valid.slice(1)], { weight: '1/y' }))
      .toThrow(expect.objectContaining({ code: 'fourPlWeightedNonPositiveY' }));
    expect(() => fitFourPL([{ x: 1, y: -0.05 }, ...valid.slice(1)], { weight: '1/y2' }))
      .toThrow(expect.objectContaining({ code: 'fourPlWeightedNonPositiveY' }));
    expect(() => fitFourPL(valid, { weight: '1/x' }))
      .toThrow(expect.objectContaining({ code: 'fourPlInvalidWeight' }));
    expect(() => fitFourPL([
      { x: 1, y: 0.5 }, { x: 1, y: 0.6 }, { x: 1, y: 0.7 }, { x: 1, y: 0.8 },
    ])).toThrow(expect.objectContaining({ code: 'fourPlDegenerate' }));
    expect(() => fitFourPL([
      { x: 1, y: 0.5 }, { x: 2, y: 0.5 }, { x: 4, y: 0.5 }, { x: 8, y: 0.5 },
    ])).toThrow(expect.objectContaining({ code: 'fourPlDegenerate' }));
  });
});

describe('interpolateFourPL', () => {
  const fourPlY = (x, bottom, top, ec50, hillSlope) => (
    bottom + (top - bottom) / (1 + 10 ** ((Math.log10(ec50) - Math.log10(x)) * hillSlope))
  );

  it('should round-trip concentrations accurately for increasing and decreasing fits', () => {
    const incXs = [0.1, 1, 10, 100, 1000];
    const incFit = fitFourPL(incXs.map((x) => ({ x, y: fourPlY(x, 0.05, 2.45, 12.5, 1.2) })));
    const yTest = fourPlY(18.7, 0.05, 2.45, 12.5, 1.2);
    const res = interpolateFourPL(incFit, yTest);
    expect(res.outOfAsymptote).toBe(false);
    expect(res.outOfRange).toBe(false);
    expect(res.value).toBeCloseTo(18.7, 4);
    expect(res.logValue).toBeCloseTo(Math.log10(18.7), 6);
    expect(res.range).toEqual([0.1, 1000]);

    const decXs = [0.01, 0.1, 1, 10, 100];
    const decFit = fitFourPL(decXs.map((x) => ({ x, y: fourPlY(x, 5, 100, 0.45, -1.35) })));
    const yDec = fourPlY(1.25, 5, 100, 0.45, -1.35);
    const decRes = interpolateFourPL(decFit, yDec);
    expect(decRes.outOfAsymptote).toBe(false);
    expect(decRes.outOfRange).toBe(false);
    expect(decRes.value).toBeCloseTo(1.25, 4);
  });

  it('should flag outOfRange when value sits outside [xMin, xMax]', () => {
    const xs = [1, 5, 25, 125, 625];
    const fit = fitFourPL(xs.map((x) => ({ x, y: fourPlY(x, 0.05, 2.45, 20, 1.1) })));
    const yHigh = fourPlY(2000, 0.05, 2.45, 20, 1.1);
    const res = interpolateFourPL(fit, yHigh);
    expect(res.outOfAsymptote).toBe(false);
    expect(res.outOfRange).toBe(true);
    expect(res.value).toBeCloseTo(2000, 1);
  });

  it('should handle readings at or beyond asymptotes without crashing', () => {
    const xs = [0.1, 1, 10, 100, 1000];
    const fit = fitFourPL(xs.map((x) => ({ x, y: fourPlY(x, 0.05, 2.45, 12.5, 1.2) })));

    for (const yOut of [fit.bottom, fit.bottom - 0.1, fit.top, fit.top + 0.5]) {
      const res = interpolateFourPL(fit, yOut);
      expect(res.value).toBeNull();
      expect(res.outOfAsymptote).toBe(true);
      expect(res.outOfRange).toBe(true);
      expect(res.range).toEqual([0.1, 1000]);
    }
  });

  it('should reject invalid fit objects or non-finite measurements', () => {
    expect(() => interpolateFourPL(null, 1.0))
      .toThrow(expect.objectContaining({ code: 'curveInvalid' }));
    expect(() => interpolateFourPL({ bottom: 0, top: 2, ec50: 10, hillSlope: 1, xMin: 1, xMax: 100 }, NaN))
      .toThrow(expect.objectContaining({ code: 'mustBeFinite' }));
  });
});
