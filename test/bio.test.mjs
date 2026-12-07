import { describe, it, expect } from 'vitest';
import { EXTINCTION, nucleicAcidConc, purityRatios, dilutionToTarget, oligoConc, seedingVolume, doublingTime, centrifuge, kFactor, michaelisMenten, catalyticEfficiency, ligationRatio, hemocytometer, reverseComplement, oligoTm, primerPairTm, proteinParams, qpcrEfficiency, qpcrRelative, gibsonAssembly } from '../src/core/molbio';
import { CalcError } from '../src/core/errors';

/**
 * Every expected value here is worked out by hand in the test, from the
 * formula, rather than copied from a run of the code. A test that asserts what
 * the function already returns proves nothing — and these are exactly the
 * calculations where a factor of ten hides for months.
 */

describe('nucleicAcidConc', () => {
  it('should apply the standard dsDNA coefficient', () => {
    // A260 of 1.0 in a 1 cm cuvette is 50 µg/mL of dsDNA by definition.
    expect(nucleicAcidConc(1, 'dsDNA').concNgPerUl).toBe(50);
  });

  it('should apply each coefficient, and they differ by the documented factors', () => {
    // The whole reason the type is a parameter: using 50 on an oligo overstates
    // the yield by 50%.
    expect(nucleicAcidConc(1, 'ssDNA').concNgPerUl).toBe(33);
    expect(nucleicAcidConc(1, 'rna').concNgPerUl).toBe(40);
    expect(nucleicAcidConc(1, 'oligo').concNgPerUl).toBe(33);
    expect(EXTINCTION.dsDNA / EXTINCTION.oligo).toBeCloseTo(1.515, 2);
  });

  it('should scale linearly with absorbance', () => {
    expect(nucleicAcidConc(0.5, 'dsDNA').concNgPerUl).toBe(25);
    expect(nucleicAcidConc(2, 'dsDNA').concNgPerUl).toBe(100);
  });

  it('should correct for a diluted sample', () => {
    // Read at a 1:10 dilution, the neat concentration is ten times the reading.
    expect(nucleicAcidConc(0.5, 'dsDNA', 1, 10).concNgPerUl).toBe(250);
  });

  it('should correct for a path length other than 1 cm', () => {
    // Beer–Lambert: a 0.1 cm path absorbs a tenth as much, so the concentration
    // is ten times the naive reading. This is what a NanoDrop's short path is.
    expect(nucleicAcidConc(0.5, 'dsDNA', 0.1).concNgPerUl).toBe(250);
  });

  it('should report the same number in ng/µL and µg/mL', () => {
    // 1 µg/mL and 1 ng/µL are the same concentration; returning both stops
    // every caller from having to remember that.
    const r = nucleicAcidConc(1.5, 'dsDNA');
    expect(r.concNgPerUl).toBe(r.concUgPerMl);
  });

  it('should accept a zero absorbance as a blank, not an error', () => {
    expect(nucleicAcidConc(0, 'dsDNA').concNgPerUl).toBe(0);
  });

  it('should reject an unknown nucleic acid type', () => {
    expect(() => nucleicAcidConc(1, 'protein')).toThrow();
  });

  it('should reject a negative absorbance', () => {
    expect(() => nucleicAcidConc(-0.1, 'dsDNA')).toThrow();
  });

  it('should reject a zero path length rather than dividing by it', () => {
    expect(() => nucleicAcidConc(1, 'dsDNA', 0)).toThrow();
  });
});

describe('purityRatios', () => {
  it('should compute both ratios', () => {
    const r = purityRatios(1.8, 1.0, 0.9);
    expect(r.ratio260280).toBeCloseTo(1.8, 6);
    expect(r.ratio260230).toBeCloseTo(2.0, 6);
  });

  it('should call a clean DNA prep clean', () => {
    expect(purityRatios(1.8, 1.0, 0.85).verdict).toBe('clean');
  });

  it('should flag protein contamination from a low 260/280', () => {
    expect(purityRatios(1.5, 1.2, 0.8).verdict).toBe('protein');
  });

  it('should flag reagent contamination from a low 260/230', () => {
    // The 260/280 is fine here; only the 230 ratio is wrong, which is the case
    // a single-ratio check would miss entirely.
    expect(purityRatios(1.8, 1.0, 1.5).verdict).toBe('reagent');
  });

  it('should flag a suspiciously high 260/280 as possible RNA carryover', () => {
    expect(purityRatios(2.3, 1.0, 1.0).verdict).toBe('rnaOrLow');
  });

  it('should return null rather than Infinity for a zero denominator', () => {
    // A blank or a failed prep has no ratio. Infinity is a number a table would
    // print; null is the truth.
    const r = purityRatios(0.5, 0, 0);
    expect(r.ratio260280).toBeNull();
    expect(r.ratio260230).toBeNull();
    expect(r.verdict).toBe('unknown');
  });

  it('should accept a missing 230 reading', () => {
    const r = purityRatios(1.8, 1.0, null);
    expect(r.ratio260230).toBeNull();
    expect(r.ratio260280).toBeCloseTo(1.8, 6);
  });
});

describe('dilutionToTarget', () => {
  it('should compute the sample and diluent volumes', () => {
    // 100 µL at 1 mg/mL, wanting 0.1 mg/mL: take 10 µL into 90 µL.
    const r = dilutionToTarget(1, 100, 0.1);
    expect(r.sampleUl).toBeCloseTo(10, 9);
    expect(r.diluentUl).toBeCloseTo(90, 9);
    expect(r.fold).toBeCloseTo(10, 9);
  });

  it('should always split the total between sample and diluent', () => {
    const r = dilutionToTarget(5, 250, 2);
    expect(r.sampleUl + r.diluentUl).toBeCloseTo(r.totalUl, 9);
  });

  it('should reject a target above the stock', () => {
    // Dilution cannot concentrate. Silently returning a volume above the total
    // would be a negative diluent.
    expect(() => dilutionToTarget(1, 100, 2)).toThrow();
  });
});

describe('oligoConc', () => {
  it('should compute the molar mass of a known oligo (with 5\'-OH terminal correction)', () => {
    // A 20-mer of all A (unphosphorylated 5'-OH): 20 × 313.21 − 61.96 = 6202.24 g/mol.
    expect(oligoConc(1, 'A'.repeat(20)).molarMass).toBeCloseTo(6202.24, 1);
    // Optional 5'-phosphorylated form restores the full residue sum: 6264.2 g/mol.
    expect(oligoConc(1, 'A'.repeat(20), { phosphorylated5Prime: true }).molarMass).toBeCloseTo(6264.2, 1);
  });

  it('should compute concentration in nmol/µL', () => {
    /*
     * Hand-worked for A20:
     *   ε = 20 × 15400 × 0.9 = 277200 L/(mol·cm)
     *   c = 1 / 277200 = 3.6075e-6 mol/L
     *   3.6075e-6 mol/L × 1e3 = 3.6075e-3 nmol/µL
     */
    const r = oligoConc(1, 'A'.repeat(20));
    expect(r.nmolPerUl).toBeCloseTo(3.6075e-3, 6);
  });

  it('should compute mass concentration in µg/mL', () => {
    // 5'-OH A20: c × M = 3.6075e-6 mol/L × 6202.24 g/mol = 22.375 µg/mL
    const r = oligoConc(1, 'A'.repeat(20));
    expect(r.ugPerMl).toBeCloseTo(22.375, 2);
    // 5'-PO4 A20: c × M = 3.6075e-6 mol/L × 6264.2 g/mol = 22.60 µg/mL
    const phos = oligoConc(1, 'A'.repeat(20), { phosphorylated5Prime: true });
    expect(phos.ugPerMl).toBeCloseTo(22.6, 2);
  });

  it('should be consistent between the molar and mass results', () => {
    /*
     * The cross-check that catches a wrong power of ten in either conversion.
     *
     * µg/mL ÷ (g/mol) = mmol/L, because µg/mL is g/m³ and g/m³ ÷ g/mol is
     * mol/m³, which is mmol/L. And 1 mmol/L is exactly 1 nmol/µL. So the factor
     * between the two results is 1 — if it were 1e3 or 1e-3, one of the two
     * conversions in the module is wrong.
     */
    const r = oligoConc(0.8, 'ACGTACGTACGT');
    expect(r.ugPerMl / r.molarMass).toBeCloseTo(r.nmolPerUl, 9);
  });

  it('should report GC content', () => {
    expect(oligoConc(1, 'GGCC').gc).toBe(1);
    expect(oligoConc(1, 'ATAT').gc).toBe(0);
    expect(oligoConc(1, 'ACGT').gc).toBe(0.5);
  });

  it('should ignore case and whitespace', () => {
    const a = oligoConc(1, 'acgt acgt');
    const b = oligoConc(1, 'ACGTACGT');
    expect(a.molarMass).toBeCloseTo(b.molarMass, 9);
  });

  it('should treat U as a valid base', () => {
    expect(oligoConc(1, 'AUGC').molarMass).toBeGreaterThan(0);
  });

  it('should reject an empty sequence rather than guessing', () => {
    // The whole point of the sequence-based method is that A260 alone cannot
    // give a molarity. With no sequence there is nothing to compute.
    expect(() => oligoConc(1, '')).toThrow();
    expect(() => oligoConc(1, '!!!')).toThrow();
  });
});

describe('seedingVolume', () => {
  it('should compute the volume to take from the stock', () => {
    // 10 mL at 1e5 cells/mL from a 1e6 stock: 1 mL = 1000 µL.
    const r = seedingVolume(1e6, 1e5, 10);
    expect(r.volumeUl).toBeCloseTo(1000, 6);
    expect(r.dilution).toBeCloseTo(10, 9);
  });

  it('should compute the absolute cell number needed', () => {
    expect(seedingVolume(1e6, 1e5, 10).cellsNeeded).toBeCloseTo(1e6, 3);
  });

  it('should reject seeding denser than the stock', () => {
    expect(() => seedingVolume(1e5, 1e6, 10)).toThrow();
  });
});

describe('doublingTime', () => {
  it('should compute doublings and the doubling time', () => {
    // 1e5 → 4e5 is two doublings; over 48 h that is 24 h per doubling.
    const r = doublingTime(1e5, 4e5, 48);
    expect(r.doublings).toBeCloseTo(2, 9);
    expect(r.doublingTimeH).toBeCloseTo(24, 9);
  });

  it('should give a zero doubling time for no growth', () => {
    // No change is zero doublings, so the division gives Infinity. That is
    // arithmetically honest for "never doubled" — the caller displays it as
    // such, and clamping it to 0 would claim the culture doubled instantly.
    const r = doublingTime(1e5, 1e5, 24);
    expect(r.doublings).toBe(0);
    expect(r.doublingTimeH).toBe(Infinity);
  });

  it('should reject a culture that lost cells', () => {
    // A decline is not a negative doubling time; it is a different phenomenon
    // (death, not division) and a log2 of it would be a negative number that
    // looks like plausible arithmetic.
    expect(() => doublingTime(4e5, 1e5, 24)).toThrow();
  });

  it('should compute the growth rate per hour', () => {
    expect(doublingTime(1e5, 4e5, 48).ratePerH).toBeCloseTo(2 / 48, 9);
  });
});

describe('centrifuge', () => {
  it('should convert RPM to RCF for a known rotor', () => {
    /*
     * RCF = 1.118e-5 × r × rpm².
     * At r = 10 cm and 10000 rpm: 1.118e-5 × 10 × 1e8 = 11180 × g.
     */
    expect(centrifuge(10000, 10, 'rpm').rcf).toBeCloseTo(11180, 0);
  });

  it('should round-trip RCF back to RPM', () => {
    const fwd = centrifuge(10000, 10, 'rpm');
    const back = centrifuge(fwd.rcf, 10, 'rcf');
    expect(back.rpm).toBeCloseTo(10000, 6);
  });

  it('should scale with the square of the speed', () => {
    // Doubling the RPM quadruples the force — the relation is the reason a
    // small speed change is a large force change.
    const a = centrifuge(5000, 10, 'rpm').rcf;
    const b = centrifuge(10000, 10, 'rpm').rcf;
    expect(b / a).toBeCloseTo(4, 6);
  });

  it('should scale linearly with the radius', () => {
    // Which is why RPM alone is not a reproducible protocol.
    const near = centrifuge(10000, 5, 'rpm').rcf;
    const far = centrifuge(10000, 10, 'rpm').rcf;
    expect(far / near).toBeCloseTo(2, 6);
  });

  it('should reject an unknown mode', () => {
    expect(() => centrifuge(1, 10, 'gforce')).toThrow();
  });
});

describe('kFactor', () => {
  it('should compute the authentic Beckman ultracentrifuge clearing factor from radii and speed', () => {
    // k = [ln(r_max / r_min) / ω²] × (10¹³ / 3600), ω = 2π·rpm / 60
    const rpm = 50000;
    const omega = (2 * Math.PI * rpm) / 60;
    const expectedK = (Math.log(10 / 5) / (omega * omega)) * (1e13 / 3600);
    const res = kFactor({ rMaxCm: 10, rMinCm: 5, rpm });
    expect(res.k).toBeCloseTo(expectedK, 6);
    expect(res.omegaRadPerSec).toBeCloseTo(omega, 6);
  });

  it('should require a speed (rpm or rcf) rather than inventing a radius-only constant', () => {
    expect(() => kFactor(10)).toThrow(/kFactorNeedsSpeed/);
  });

  it('should compute the time to pellet from a Svedberg coefficient', () => {
    // t(h) = k / S; t(min) = t(h) × 60.
    const res = kFactor({ rMaxCm: 10, rMinCm: 5, rpm: 50000, svedberg: 100 });
    expect(res.timeHours).toBeCloseTo(res.k / 100, 9);
    expect(res.timeMin).toBeCloseTo((res.k / 100) * 60, 9);
  });

  it('should return a null time when no Svedberg target is given', () => {
    const res = kFactor({ rMaxCm: 10, rMinCm: 5, rpm: 50000 });
    expect(res.timeHours).toBeNull();
    expect(res.timeMin).toBeNull();
  });
});

describe('michaelisMenten', () => {
  it('should recover exact parameters from noiseless data', () => {
    /*
     * Generate points from v = Vmax·s/(Km+s) with Vmax = 10, Km = 2, then check
     * the fit returns them. Data generated from the model is the only way to
     * know the right answer.
     */
    const Vmax = 10;
    const Km = 2;
    const points = [0.5, 1, 2, 5, 10, 20].map((s) => ({ s, v: (Vmax * s) / (Km + s) }));
    const fit = michaelisMenten(points);
    expect(fit.vmax).toBeCloseTo(Vmax, 6);
    expect(fit.km).toBeCloseTo(Km, 6);
    expect(fit.r2).toBeCloseTo(1, 9);
  });

  it('should recover a different pair of parameters', () => {
    // A second parameter set, so the test is not passing by coincidence of one.
    const Vmax = 0.5;
    const Km = 0.05;
    const points = [0.01, 0.05, 0.1, 0.5, 1].map((s) => ({ s, v: (Vmax * s) / (Km + s) }));
    const fit = michaelisMenten(points);
    expect(fit.vmax).toBeCloseTo(Vmax, 6);
    expect(fit.km).toBeCloseTo(Km, 6);
  });

  it('should report a poor fit as a low r2 rather than failing', () => {
    // Scattered data still produces a line; the r2 is what says not to trust it.
    const points = [
      { s: 1, v: 5 }, { s: 2, v: 1 }, { s: 3, v: 9 }, { s: 4, v: 2 }, { s: 5, v: 8 },
    ];
    const fit = michaelisMenten(points);
    expect(fit.r2).toBeLessThan(0.9);
  });

  it('should ignore non-finite and non-positive points', () => {
    // A blank row or a zero-rate measurement carries no information about the
    // fit and would otherwise dominate it.
    const Vmax = 10;
    const Km = 2;
    const good = [0.5, 1, 2, 5, 10, 20].map((s) => ({ s, v: (Vmax * s) / (Km + s) }));
    const fit = michaelisMenten([...good, { s: 0, v: 0 }, { s: 5, v: NaN }]);
    expect(fit.vmax).toBeCloseTo(Vmax, 6);
    expect(fit.points).toBe(6);
  });

  it('should reject too few points', () => {
    expect(() => michaelisMenten([{ s: 1, v: 1 }])).toThrow();
    expect(() => michaelisMenten([])).toThrow();
    expect(() => michaelisMenten(null)).toThrow();
  });

  it('should reject a set with no usable points', () => {
    expect(() => michaelisMenten([{ s: 0, v: 0 }, { s: -1, v: -1 }])).toThrow();
  });

  it('should reject data at a single substrate concentration', () => {
    // Every x is identical, so the slope is undefined — the fit would divide by
    // zero and return Infinity as a Vmax.
    expect(() => michaelisMenten([{ s: 1, v: 1 }, { s: 1, v: 2 }])).toThrow();
  });
});

describe('catalyticEfficiency', () => {
  it('should compute kcat over Km', () => {
    expect(catalyticEfficiency(100, 0.01).efficiency).toBeCloseTo(10000, 6);
  });

  it('should flag an efficiency near the diffusion limit', () => {
    // 10⁹ M⁻¹s⁻¹ is the rate at which two molecules can find each other in
    // water; an enzyme near it is catalytically perfect.
    expect(catalyticEfficiency(1e5, 1e-4).diffusionLimited).toBe(true);
    expect(catalyticEfficiency(10, 1).diffusionLimited).toBe(false);
  });

  it('should reject a non-positive kcat or Km', () => {
    expect(() => catalyticEfficiency(0, 1)).toThrow();
    expect(() => catalyticEfficiency(1, 0)).toThrow();
  });
});

describe('ligationRatio', () => {
  it('should compute insert mass and pmol across default ratios', () => {
    // 100 ng of 4000 bp vector = 100 / (4000 * 0.65) = 1/26 pmol.
    // 1000 bp insert at 1:1 = 25 ng = 1/26 pmol; at 3:1 = 75 ng; at 5:1 = 125 ng.
    const r = ligationRatio({ vectorBp: 4000, insertBp: 1000, vectorNg: 100 });
    expect(r.vectorPmol).toBeCloseTo(100 / (4000 * 0.65), 9);
    expect(r.rows.map((row) => row.ratio)).toEqual([1, 2, 3, 5]);
    expect(r.rows[0].insertNg).toBeCloseTo(25, 9);
    expect(r.rows[0].insertPmol).toBeCloseTo(r.vectorPmol, 9);
    expect(r.rows[2].insertNg).toBeCloseTo(75, 9);
    expect(r.rows[2].insertPmol).toBeCloseTo(r.vectorPmol * 3, 9);
    expect(r.rows[3].insertNg).toBeCloseTo(125, 9);
    expect(r.rows[0].vectorUl).toBeNull();
    expect(r.rows[0].insertUl).toBeNull();
  });

  it('should compute pipetting volumes when stock concentrations are given', () => {
    const r = ligationRatio({
      vectorBp: 4000,
      insertBp: 1000,
      vectorNg: 100,
      ratios: [1, 3],
      vectorConcNgUl: 50,
      insertConcNgUl: 25,
    });
    expect(r.rows[0].vectorUl).toBeCloseTo(2, 9);
    expect(r.rows[0].insertUl).toBeCloseTo(1, 9);
    expect(r.rows[1].vectorUl).toBeCloseTo(2, 9);
    expect(r.rows[1].insertUl).toBeCloseTo(3, 9);
  });

  it('should reject non-positive vector/insert sizes or vector mass', () => {
    expect(() => ligationRatio({ vectorBp: 0, insertBp: 1000, vectorNg: 100 })).toThrow();
    expect(() => ligationRatio({ vectorBp: 4000, insertBp: -1, vectorNg: 100 })).toThrow();
    expect(() => ligationRatio({ vectorBp: 4000, insertBp: 1000, vectorNg: NaN })).toThrow();
  });
});

describe('hemocytometer', () => {
  it('should compute live, dead, total concentrations, viability, and total cells', () => {
    // 120 live + 30 dead in 4 squares at 2x dilution -> 6e5 live/mL, 1.5e5 dead/mL, 80% viable.
    const r = hemocytometer({
      liveCount: 120,
      deadCount: 30,
      squares: 4,
      dilutionFactor: 2,
      totalVolumeMl: 5,
    });
    expect(r.livePerMl).toBeCloseTo(6e5, 6);
    expect(r.deadPerMl).toBeCloseTo(1.5e5, 6);
    expect(r.totalPerMl).toBeCloseTo(7.5e5, 6);
    expect(r.totalCounted).toBe(150);
    expect(r.viabilityPct).toBeCloseTo(80, 9);
    expect(r.totalLiveCells).toBeCloseTo(3e6, 6);
  });

  it('should apply defaults and return null totalLiveCells without volume', () => {
    const r = hemocytometer({ liveCount: 80 });
    expect(r.livePerMl).toBeCloseTo(2e5, 6);
    expect(r.deadPerMl).toBe(0);
    expect(r.totalPerMl).toBeCloseTo(2e5, 6);
    expect(r.viabilityPct).toBe(100);
    expect(r.totalLiveCells).toBeNull();
  });

  it('should report 0% viability when zero cells are counted', () => {
    const r = hemocytometer({ liveCount: 0, deadCount: 0 });
    expect(r.totalCounted).toBe(0);
    expect(r.viabilityPct).toBe(0);
  });

  it('should reject negative counts or non-positive squares/dilution', () => {
    expect(() => hemocytometer({ liveCount: -1 })).toThrow();
    expect(() => hemocytometer({ liveCount: 10, deadCount: -1 })).toThrow();
    expect(() => hemocytometer({ liveCount: 10, squares: 0 })).toThrow();
    expect(() => hemocytometer({ liveCount: 10, dilutionFactor: 0 })).toThrow();
  });
});

describe('reverseComplement', () => {
  it('should strip whitespace, uppercase, and return 5-to-3 reverse complement', () => {
    expect(reverseComplement('atgc')).toBe('GCAT');
    expect(reverseComplement('  a t g c \n g g t a  ')).toBe('TACCGCAT');
    expect(reverseComplement('AACCGGTT')).toBe('AACCGGTT');
  });

  it('should reject empty or non-ATGC sequences with CalcError', () => {
    expect(() => reverseComplement('')).toThrow(CalcError);
    expect(() => reverseComplement('   \t\n ')).toThrow(CalcError);
    expect(() => reverseComplement('AUGC')).toThrow(CalcError);
    expect(() => reverseComplement('ATGCN')).toThrow(CalcError);
    expect(() => reverseComplement('ATG1')).toThrow(CalcError);
  });
});

describe('oligoTm', () => {
  it('should match hand-calculated SantaLucia 1998 and Owczarzy 2004 values for M13-20 primer', () => {
    // M13-20: 5'-GTAAAACGACGGCCAGT-3' (17 nt: 6 A, 2 T, 5 G, 4 C)
    const r = oligoTm({ sequence: ' gtaaaacgacggccagt ', oligoConcNm: 250, naMm: 50 });
    expect(r.sequence).toBe('GTAAAACGACGGCCAGT');
    expect(r.length).toBe(17);
    expect(r.gcCount).toBe(9);
    expect(r.fGc).toBeCloseTo(9 / 17, 9);
    expect(r.gcPct).toBeCloseTo((9 / 17) * 100, 9);
    expect(r.revComp).toBe('ACTGGCCGTCGTTTTAC');
    expect(r.isSelfComp).toBe(false);
    expect(r.gcClamp3Prime).toBe(false);

    // MW = 6*313.21 + 2*304.2 + 5*329.21 + 4*289.18 - 61.96 = 5228.47
    expect(r.mw).toBeCloseTo(5228.47, 6);
    // eps260 = 6*15400 + 2*8700 + 5*11500 + 4*7400 = 196900
    expect(r.epsilon260).toBe(196900);

    // NN dH = -136.0 + init(G:0.1, T:2.3) = -133.6 kcal/mol
    // NN dS = -362.0 + init(G:-2.8, T:4.1) = -360.7 cal/(mol*K)
    expect(r.dH).toBeCloseTo(-133.6, 6);
    expect(r.dS).toBeCloseTo(-360.7, 6);
    expect(r.dG37).toBeCloseTo(-133.6 - (310.15 * -360.7) / 1000, 6);

    const expectedTm1MK = (-133.6 * 1000) / (-360.7 + 1.987 * Math.log(250e-9 / 4));
    expect(r.tm1MK).toBeCloseTo(expectedTm1MK, 6);
    expect(r.tm1MC).toBeCloseTo(expectedTm1MK - 273.15, 6);

    const lnNa = Math.log(0.05);
    const invTmK =
      1 / expectedTm1MK +
      (4.29 * (9 / 17) - 3.95) * 1e-5 * lnNa +
      9.40e-6 * lnNa * lnNa;
    expect(r.tmC).toBeCloseTo(1 / invTmK - 273.15, 6);
    expect(r.tmWallaceC).toBeCloseTo(64.9 + (41 * (9 - 16.4)) / 17, 6);
    expect(r.worked.length).toBeGreaterThanOrEqual(4);
    for (const step of r.worked) {
      expect(typeof step.term).toBe('string');
      expect(typeof step.value).toBe('string');
    }
  });

  it('should apply self-complementarity symmetry correction and Ct concentration term', () => {
    // 8-mer palindrome: 5'-CGCGCGCG-3'
    const r = oligoTm({ sequence: 'CGCGCGCG', oligoConcNm: 250, naMm: 1000 });
    expect(r.isSelfComp).toBe(true);
    expect(r.gcClamp3Prime).toBe(true);
    // 4*CG + 3*GC + 2*termGC: dH = -71.6, dS = -182.0 - 5.6 - 1.4 = -189.0
    expect(r.dH).toBeCloseTo(-71.6, 6);
    expect(r.dS).toBeCloseTo(-189.0, 6);
    const expectedTm1MK = -71600 / (-189.0 + 1.987 * Math.log(250e-9));
    expect(r.tm1MK).toBeCloseTo(expectedTm1MK, 6);
    // At 1 M Na+ (1000 mM), ln(1) = 0, so Owczarzy Eq. 22 equals 1 M reference Tm.
    expect(r.tmC).toBeCloseTo(r.tm1MC, 9);
    // Short oligo (< 14 nt) Wallace rule: 4 * 8 = 32 °C
    expect(r.tmWallaceC).toBe(32);
  });

  it('should increase Tm with higher monovalent salt concentration and higher oligo concentration', () => {
    const seq = 'GACTCGATCGATGCTAGCTA';
    const tmLowSalt = oligoTm({ sequence: seq, naMm: 10 }).tmC;
    const tmMidSalt = oligoTm({ sequence: seq, naMm: 50 }).tmC;
    const tmHighSalt = oligoTm({ sequence: seq, naMm: 500 }).tmC;
    expect(tmMidSalt).toBeGreaterThan(tmLowSalt);
    expect(tmHighSalt).toBeGreaterThan(tmMidSalt);

    const tmLowConc = oligoTm({ sequence: seq, oligoConcNm: 50 }).tmC;
    const tmHighConc = oligoTm({ sequence: seq, oligoConcNm: 1000 }).tmC;
    expect(tmHighConc).toBeGreaterThan(tmLowConc);
  });

  it('should reject invalid sequences, single-base oligos, and non-positive concentrations', () => {
    expect(() => oligoTm({ sequence: '' })).toThrow(CalcError);
    expect(() => oligoTm({ sequence: 'A' })).toThrow(CalcError);
    expect(() => oligoTm({ sequence: 'AUGC' })).toThrow(CalcError);
    expect(() => oligoTm({ sequence: 'ATGC', oligoConcNm: 0 })).toThrow(CalcError);
    expect(() => oligoTm({ sequence: 'ATGC', naMm: -5 })).toThrow(CalcError);
  });
});

describe('primerPairTm', () => {
  it('should compute matched pair annealing temperatures without warning', () => {
    const r = primerPairTm({
      forward: 'GACTCGATCGATGCTAGCTA',
      reverse: 'TAGCTAGCATCGATCGAGTC',
      oligoConcNm: 250,
      naMm: 50,
    });
    expect(r.deltaTmC).toBeCloseTo(0, 9);
    expect(r.mismatchWarning).toBe(false);
    expect(r.taTaqC).toBeCloseTo(r.forward.tmC - 3, 9);
    expect(r.taHighFidelityC).toBeCloseTo(r.forward.tmC + 1, 9);
    expect(r.worked.length).toBeGreaterThanOrEqual(4);
  });

  it('should flag mismatchWarning when deltaTmC exceeds 5 C', () => {
    const r = primerPairTm({
      forward: 'ATATATATATAT',
      reverse: 'GCGCGCGCGCGCGCGCGCGCGCGC',
    });
    const minTm = Math.min(r.forward.tmC, r.reverse.tmC);
    expect(r.deltaTmC).toBeGreaterThan(5);
    expect(r.mismatchWarning).toBe(true);
    expect(r.taTaqC).toBeCloseTo(minTm - 3, 9);
    expect(r.taHighFidelityC).toBeCloseTo(minTm + 1, 9);
  });

  it('should support single forward primer when reverse is omitted or empty', () => {
    const r = primerPairTm({ forward: 'GTAAAACGACGGCCAGT', reverse: '' });
    expect(r.reverse).toBeNull();
    expect(r.deltaTmC).toBe(0);
    expect(r.mismatchWarning).toBe(false);
    expect(r.taTaqC).toBeCloseTo(r.forward.tmC - 3, 9);
    expect(r.taHighFidelityC).toBeCloseTo(r.forward.tmC + 1, 9);
  });
});

describe('proteinParams', () => {
  it('should compute exact MW, extinction coefficients, Abs 0.1%, counts, and GRAVY', () => {
    // Sequence: MAWCYKRDE (9 aa: M, A, W, C, Y, K, R, D, E)
    // Residue masses sum:
    // 131.1926 + 71.0788 + 186.2132 + 103.1388 + 163.1760 + 128.1741 + 156.1875 + 115.0886 + 129.1155
    // = 1183.3651; + H2O (18.01528) = 1201.38038 Da
    const r = proteinParams({ sequence: 'MAWCYKRDE' });
    expect(r.sequence).toBe('MAWCYKRDE');
    expect(r.length).toBe(9);
    expect(r.mwDa).toBeCloseTo(1201.38038, 5);
    expect(r.mwKda).toBeCloseTo(1.20138038, 6);

    // 1 W, 1 Y, 1 C -> Math.floor(1/2) = 0 disulfides -> extReduced = extOxidized = 5500 + 1490 = 6990
    expect(r.extReduced).toBe(6990);
    expect(r.extOxidized).toBe(6990);
    expect(r.abs01Reduced).toBeCloseTo(6990 / 1201.38038, 6);
    expect(r.abs01Oxidized).toBeCloseTo(6990 / 1201.38038, 6);

    expect(r.counts).toEqual({
      W: 1,
      Y: 1,
      C: 1,
      positive: 2, // K + R
      negative: 2, // D + E
      aromatic: 2, // W + Y + F
    });

    // KD sum = 1.9 + 1.8 - 0.9 + 2.5 - 1.3 - 3.9 - 4.5 - 3.5 - 3.5 = -11.4; / 9 = -1.266666...
    expect(r.gravy).toBeCloseTo(-11.4 / 9, 6);
    expect(r.a280).toBeNull();
    expect(r.concMgMl).toBeNull();
    expect(r.concUm).toBeNull();
    expect(r.zeroExtinction).toBe(false);
    expect(r.reduced).toBe(false);
  });

  it('should strip FASTA headers, whitespace, digits, dashes, and uppercase', () => {
    const r = proteinParams({
      sequence: '>sp|P00000|TEST Example protein\n  1 m a w - c c\n>ignored second header\n  10 y 2 ',
    });
    expect(r.sequence).toBe('MAWCCY');
    expect(r.length).toBe(6);
    // 1 W (5500) + 1 Y (1490) = 6990; + 1 disulfide (2 C -> 125) = 7115
    expect(r.extReduced).toBe(6990);
    expect(r.extOxidized).toBe(7115);
  });

  it('should compute Bjellqvist pI with N-term and C-term overrides and net charge at pH 7.4', () => {
    // AAA: N-term A (7.59), C-term default (3.55) -> exact midpoint pI = (7.59 + 3.55) / 2 = 5.57
    const rAla = proteinParams({ sequence: 'AAA' });
    expect(rAla.pI).toBeCloseTo(5.57, 4);
    const expectedQ74 = 1 / (1 + 10 ** (7.4 - 7.59)) - 1 / (1 + 10 ** (3.55 - 7.4));
    expect(rAla.netCharge74).toBeCloseTo(expectedQ74, 6);

    // PGGD: N-term P (8.36) + C-term D (4.55) + D side chain (4.05)
    // Acidic peptide has lower pI and negative net charge at pH 7.4; basic peptide KKK has high pI and positive charge
    const rAcid = proteinParams({ sequence: 'PGGD' });
    const rBasic = proteinParams({ sequence: 'KKKK' });
    expect(rAcid.pI).toBeLessThan(5);
    expect(rAcid.netCharge74).toBeLessThan(-0.8);
    expect(rBasic.pI).toBeGreaterThan(10);
    expect(rBasic.netCharge74).toBeGreaterThan(3.5);

    // C-term E override (4.75) gives higher pI than G (3.55) when comparing G vs E? No, E adds a negative side chain;
    // compare N-term T (6.82) vs P (8.36) on identical residue composition except first residue (no charged side chains):
    // TGGG vs PGGG: pI = (nTerm + 3.55) / 2
    expect(proteinParams({ sequence: 'TGGG' }).pI).toBeCloseTo((6.82 + 3.55) / 2, 4);
    expect(proteinParams({ sequence: 'PGGG' }).pI).toBeCloseTo((8.36 + 3.55) / 2, 4);
    expect(proteinParams({ sequence: 'MGGG' }).pI).toBeCloseTo((7.00 + 3.55) / 2, 4);
    expect(proteinParams({ sequence: 'SGGG' }).pI).toBeCloseTo((6.93 + 3.55) / 2, 4);
    expect(proteinParams({ sequence: 'VGGG' }).pI).toBeCloseTo((7.44 + 3.55) / 2, 4);
  });

  it('should compute centered odd-window Kyte-Doolittle hydropathy profiles', () => {
    // 11 aa -> window = 9, half = 4, positions i = 4..6 (pos 5..7)
    const seq11 = 'IIIIIAAAAAV';
    const r11 = proteinParams({ sequence: seq11 });
    expect(r11.hydropathyProfile).toHaveLength(3);
    expect(r11.hydropathyProfile[0].pos).toBe(5);
    expect(r11.hydropathyProfile[0].residue).toBe('I');
    // Window [0..8]: 5 I (4.5) + 4 A (1.8) = (22.5 + 7.2) / 9 = 3.3
    expect(r11.hydropathyProfile[0].score).toBeCloseTo(3.3, 6);

    // 4 aa (even < 9) -> window = 3, half = 1, positions i = 1..2 (pos 2..3)
    const r4 = proteinParams({ sequence: 'IARG' });
    expect(r4.hydropathyProfile).toHaveLength(2);
    expect(r4.hydropathyProfile[0]).toEqual({
      pos: 2,
      residue: 'A',
      score: (4.5 + 1.8 - 4.5) / 3,
    });

    // 2 aa -> window = 1 -> 2 entries
    const r2 = proteinParams({ sequence: 'IV' });
    expect(r2.hydropathyProfile).toEqual([
      { pos: 1, residue: 'I', score: 4.5 },
      { pos: 2, residue: 'V', score: 4.2 },
    ]);
  });

  it('should compute Beer-Lambert A280 concentrations for oxidized, reduced, and zero-extinction proteins', () => {
    // Sequence with 2 C and 1 W -> extReduced = 5500, extOxidized = 5625
    const seq = 'WCC';
    const ox = proteinParams({ sequence: seq, a280: 1.125, pathCm: 0.5, dilution: 2, reduced: false });
    // concM = (1.125 * 2) / (5625 * 0.5) = 2.25 / 2812.5 = 0.0008 M = 800 uM
    expect(ox.a280).toBe(1.125);
    expect(ox.zeroExtinction).toBe(false);
    expect(ox.concUm).toBeCloseTo(800, 6);
    expect(ox.concMgMl).toBeCloseTo(0.0008 * ox.mwDa, 6);

    const red = proteinParams({ sequence: seq, a280: 1.1, pathCm: 1, dilution: 1, reduced: true });
    // concM = 1.1 / 5500 = 0.0002 M = 200 uM
    expect(red.reduced).toBe(true);
    expect(red.concUm).toBeCloseTo(200, 6);
    expect(red.concMgMl).toBeCloseTo(0.0002 * red.mwDa, 6);

    // Zero extinction (no W, no Y, <2 C)
    const zero = proteinParams({ sequence: 'ACDE', a280: 0.5 });
    expect(zero.extOxidized).toBe(0);
    expect(zero.concUm).toBeNull();
    expect(zero.concMgMl).toBeNull();
    expect(zero.zeroExtinction).toBe(true);
  });

  it('should reject empty sequences, invalid amino acids, and invalid A280 parameters with CalcError', () => {
    expect(() => proteinParams({ sequence: '' })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: '>only_header\n  123 --- ' })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: 'ACDX' })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: 'ACD*' })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: 'MAW', a280: -0.1 })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: 'MAW', a280: 'bad' })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: 'MAW', a280: 0.5, pathCm: 0 })).toThrow(CalcError);
    expect(() => proteinParams({ sequence: 'MAW', a280: 0.5, dilution: -1 })).toThrow(CalcError);
  });
});

describe('qpcrEfficiency', () => {
  it('should calculate 100% efficiency and MIQE pass at ideal -3.3219 slope', () => {
    const idealSlope = -1 / Math.log10(2);
    const r = qpcrEfficiency(idealSlope);
    expect(r.slope).toBeCloseTo(idealSlope, 9);
    expect(r.efficiency).toBeCloseTo(2.0, 9);
    expect(r.efficiencyPct).toBeCloseTo(100, 7);
    expect(r.miqeOk).toBe(true);
  });

  it('should flag MIQE bounds (90% to 110%) accurately', () => {
    const lowOk = qpcrEfficiency(-3.58);
    expect(lowOk.efficiencyPct).toBeGreaterThanOrEqual(90);
    expect(lowOk.miqeOk).toBe(true);

    const highOk = qpcrEfficiency(-3.15);
    expect(highOk.efficiencyPct).toBeLessThanOrEqual(110);
    expect(highOk.miqeOk).toBe(true);

    const tooLow = qpcrEfficiency(-3.7);
    expect(tooLow.efficiencyPct).toBeLessThan(90);
    expect(tooLow.miqeOk).toBe(false);

    const tooHigh = qpcrEfficiency(-3.1);
    expect(tooHigh.efficiencyPct).toBeGreaterThan(110);
    expect(tooHigh.miqeOk).toBe(false);
  });

  it('should reject non-negative or non-finite slopes with CalcError', () => {
    expect(() => qpcrEfficiency(0)).toThrow(CalcError);
    expect(() => qpcrEfficiency(3.32)).toThrow(CalcError);
    expect(() => qpcrEfficiency(NaN)).toThrow(CalcError);
    expect(() => qpcrEfficiency(-Infinity)).toThrow(CalcError);
    expect(() => qpcrEfficiency('-3.32')).toThrow(CalcError);
  });
});

describe('qpcrRelative', () => {
  it('should match Livak 2^-ddCt and Pfaffl when both efficiencies are 2.0', () => {
    const r = qpcrRelative({
      targetEff: 2.0,
      refEff: 2.0,
      controlTargetCt: 20,
      controlRefCt: 18,
      samples: [
        { name: 'Up4x', targetCt: 18, refCt: 18 },
        { name: 'Down2x', targetCt: 21, refCt: 18 },
      ],
    });

    expect(r.controlDeltaCt).toBe(2);
    expect(r.targetEffPct).toBeCloseTo(100, 9);
    expect(r.refEffPct).toBeCloseTo(100, 9);
    expect(r.targetMiqeOk).toBe(true);
    expect(r.refMiqeOk).toBe(true);
    expect(r.controlTarget).toEqual({ mean: 20, sd: 0, n: 1 });
    expect(r.controlRef).toEqual({ mean: 18, sd: 0, n: 1 });

    expect(r.results[0].name).toBe('Up4x');
    expect(r.results[0].dCtTarget).toBe(2);
    expect(r.results[0].dCtRef).toBe(0);
    expect(r.results[0].ddCt).toBe(-2);
    expect(r.results[0].livakFoldChange).toBeCloseTo(4, 9);
    expect(r.results[0].pfafflFoldChange).toBeCloseTo(4, 9);
    expect(r.results[0].log2FoldChange).toBeCloseTo(2, 9);

    expect(r.results[1].ddCt).toBe(1);
    expect(r.results[1].livakFoldChange).toBeCloseTo(0.5, 9);
    expect(r.results[1].pfafflFoldChange).toBeCloseTo(0.5, 9);
    expect(r.results[1].log2FoldChange).toBeCloseTo(-1, 9);
  });

  it('should compute Pfaffl efficiency-corrected fold change and replicate statistics', () => {
    const r = qpcrRelative({
      targetEff: 1.85, // 85% -> outside MIQE
      refEff: 2.05,   // 105% -> inside MIQE
      controlTargetCt: [20.0, 20.4, 20.2], // mean = 20.2, sd = 0.2
      controlRefCt: [18.0, 18.2],          // mean = 18.1, sd = sqrt(0.02)
      samples: [
        { name: 'Treated', targetCt: [18.0, 18.4], refCt: [18.5, 18.7] }, // targetMean = 18.2, refMean = 18.6
      ],
    });

    expect(r.targetMiqeOk).toBe(false);
    expect(r.refMiqeOk).toBe(true);
    expect(r.controlTarget.n).toBe(3);
    expect(r.controlTarget.mean).toBeCloseTo(20.2, 9);
    expect(r.controlTarget.sd).toBeCloseTo(0.2, 9);
    expect(r.controlRef.mean).toBeCloseTo(18.1, 9);
    expect(r.controlRef.sd).toBeCloseTo(Math.SQRT2 * 0.1, 9);

    const s = r.results[0];
    expect(s.targetMean).toBeCloseTo(18.2, 9);
    expect(s.targetSd).toBeCloseTo(Math.SQRT2 * 0.2, 9);
    expect(s.refMean).toBeCloseTo(18.6, 9);
    expect(s.dCtTarget).toBeCloseTo(2.0, 9);
    expect(s.dCtRef).toBeCloseTo(-0.5, 9);

    const expectedPfaffl = (1.85 ** 2.0) / (2.05 ** -0.5);
    expect(s.pfafflFoldChange).toBeCloseTo(expectedPfaffl, 9);
    expect(s.log2FoldChange).toBeCloseTo(Math.log2(expectedPfaffl), 9);
  });

  it('should reject invalid efficiencies, empty samples, and invalid Ct values with CalcError', () => {
    expect(() => qpcrRelative({
      targetEff: 1,
      controlTargetCt: 20,
      controlRefCt: 18,
      samples: [{ name: 'A', targetCt: 19, refCt: 18 }],
    })).toThrow(CalcError);

    expect(() => qpcrRelative({
      refEff: 0.9,
      controlTargetCt: 20,
      controlRefCt: 18,
      samples: [{ name: 'A', targetCt: 19, refCt: 18 }],
    })).toThrow(CalcError);

    expect(() => qpcrRelative({
      controlTargetCt: 20,
      controlRefCt: 18,
      samples: [],
    })).toThrow(CalcError);

    expect(() => qpcrRelative({
      controlTargetCt: [],
      controlRefCt: 18,
      samples: [{ name: 'A', targetCt: 19, refCt: 18 }],
    })).toThrow(CalcError);

    expect(() => qpcrRelative({
      controlTargetCt: 20,
      controlRefCt: 18,
      samples: [{ name: 'A', targetCt: [19, -1], refCt: 18 }],
    })).toThrow(CalcError);
  });
});

describe('gibsonAssembly', () => {
  it('should compute exact stoichiometry and volumes for a 2-fragment NEBuilder reaction', () => {
    /*
     * Hand-worked:
     *   Vector: 5000 bp, 0.05 pmol => 0.05 * 5000 * 650 / 1000 = 162.5 ng
     *           at 50 ng/µL => 162.5 / 50 = 3.25 µL
     *   Insert: 1000 bp, 2:1 default => 0.10 pmol => 0.10 * 1000 * 650 / 1000 = 65 ng
     *           at 30 ng/µL => 65 / 30 = 2.166666... µL
     *   Total pmol = 0.15 (within [0.03, 0.2] optimal for nebuilder 2-3 fragments)
     *   Master mix = 10 µL, DNA = 3.25 + 65/30 = 5.416666... µL
     *   Water = 20 - 10 - 5.416666... = 4.583333... µL
     */
    const r = gibsonAssembly({
      vectorLengthBp: 5000,
      vectorConcNgUl: 50,
      vectorPmol: 0.05,
      inserts: [{ name: 'GFP', lengthBp: 1000, concNgUl: 30 }],
    });

    expect(r.kit).toBe('nebuilder');
    expect(r.totalFragments).toBe(2);
    expect(r.assembledLengthBp).toBe(6000);
    expect(r.totalVolumeUl).toBe(20);
    expect(r.masterMixUl).toBe(10);

    expect(r.vector.pmol).toBeCloseTo(0.05, 9);
    expect(r.vector.massNg).toBeCloseTo(162.5, 9);
    expect(r.vector.volumeUl).toBeCloseTo(3.25, 9);
    expect(r.vector.pipette.pipette.id).toBe('P10');

    expect(r.inserts).toHaveLength(1);
    expect(r.inserts[0].name).toBe('GFP');
    expect(r.inserts[0].recommendedRatio).toBe(2);
    expect(r.inserts[0].usedRatio).toBe(2);
    expect(r.inserts[0].pmol).toBeCloseTo(0.1, 9);
    expect(r.inserts[0].massNg).toBeCloseTo(65, 9);
    expect(r.inserts[0].volumeUl).toBeCloseTo(65 / 30, 9);

    expect(r.totalPmol).toBeCloseTo(0.15, 9);
    expect(r.pmolRange).toEqual([0.03, 0.2]);
    expect(r.pmolStatus).toBe('optimal');
    expect(r.incubationMin).toBe(15);
    expect(r.incubationTempC).toBe(50);

    expect(r.dnaVolumeUl).toBeCloseTo(3.25 + 65 / 30, 9);
    expect(r.waterUl).toBeCloseTo(10 - (3.25 + 65 / 30), 9);
    expect(r.rawWaterUl).toBeCloseTo(r.waterUl, 9);
    expect(r.volumeOverflow).toBe(false);
    expect(r.lowVolumeWarning).toBe(false);
    expect(r.masterMixPipette.dialedUl).toBe(10);
    expect(r.waterPipette).not.toBeNull();
  });

  it('should automatically assign 5:1 ratio for short (<200 bp) inserts in 2-3 fragment assemblies', () => {
    const r = gibsonAssembly({
      vectorLengthBp: 4000,
      vectorConcNgUl: 100,
      vectorPmol: 0.03,
      inserts: [
        { name: 'Linker', lengthBp: 120, concNgUl: 20 },
        { name: 'Custom', lengthBp: 150, concNgUl: 20, ratio: 3 },
      ],
    });

    expect(r.totalFragments).toBe(3);
    expect(r.inserts[0].recommendedRatio).toBe(5);
    expect(r.inserts[0].usedRatio).toBe(5);
    expect(r.inserts[0].pmol).toBeCloseTo(0.15, 9);
    expect(r.inserts[1].recommendedRatio).toBe(5);
    expect(r.inserts[1].usedRatio).toBe(3);
    expect(r.inserts[1].pmol).toBeCloseTo(0.09, 9);
  });

  it('should use 1:1 equimolar ratio, 60 min @ 50 C, and kit-specific pmol bounds for 5-fragment assembly', () => {
    const inserts = [
      { name: 'Frag1', lengthBp: 150, concNgUl: 50 }, // <200 bp still gets 1:1 when >=4 fragments
      { name: 'Frag2', lengthBp: 800, concNgUl: 50 },
      { name: 'Frag3', lengthBp: 1200, concNgUl: 50 },
      { name: 'Frag4', lengthBp: 600, concNgUl: 50 },
    ];

    const neb = gibsonAssembly({
      vectorLengthBp: 3000,
      vectorConcNgUl: 100,
      vectorPmol: 0.05,
      inserts,
      kit: 'nebuilder',
    });

    expect(neb.totalFragments).toBe(5);
    expect(neb.assembledLengthBp).toBe(5750);
    for (const row of neb.inserts) {
      expect(row.recommendedRatio).toBe(1);
      expect(row.usedRatio).toBe(1);
      expect(row.pmol).toBeCloseTo(0.05, 9);
    }
    expect(neb.totalPmol).toBeCloseTo(0.25, 9);
    expect(neb.pmolRange).toEqual([0.2, 0.5]);
    expect(neb.pmolStatus).toBe('optimal');
    expect(neb.incubationMin).toBe(60);
    expect(neb.incubationTempC).toBe(50);

    const gibson = gibsonAssembly({
      vectorLengthBp: 3000,
      vectorConcNgUl: 100,
      vectorPmol: 0.15, // total = 0.75 pmol -> high for nebuilder, optimal for gibson [0.2, 1.0]
      inserts,
      kit: 'gibson',
    });
    expect(gibson.pmolRange).toEqual([0.2, 1.0]);
    expect(gibson.pmolStatus).toBe('optimal');
    expect(gibson.incubationMin).toBe(60);
    expect(gibson.incubationTempC).toBe(50);

    const lowNeb = gibsonAssembly({
      vectorLengthBp: 3000,
      vectorConcNgUl: 100,
      vectorPmol: 0.02, // total = 0.10 < 0.2
      inserts,
      kit: 'nebuilder',
    });
    expect(lowNeb.pmolStatus).toBe('low');

    const highNeb = gibsonAssembly({
      vectorLengthBp: 3000,
      vectorConcNgUl: 100,
      vectorPmol: 0.15, // total = 0.75 > 0.5
      inserts,
      kit: 'nebuilder',
    });
    expect(highNeb.pmolStatus).toBe('high');
  });

  it('should detect volume overflow when diluted DNA exceeds half the total reaction volume', () => {
    const r = gibsonAssembly({
      vectorLengthBp: 5000,
      vectorConcNgUl: 10, // 162.5 ng / 10 = 16.25 µL > 10 µL DNA budget in 20 µL rxn
      vectorPmol: 0.05,
      inserts: [{ name: 'Insert', lengthBp: 1000, concNgUl: 20 }],
      totalVolumeUl: 20,
    });

    expect(r.dnaVolumeUl).toBeGreaterThan(10);
    expect(r.rawWaterUl).toBeLessThan(0);
    expect(r.waterUl).toBe(0);
    expect(r.volumeOverflow).toBe(true);
    expect(r.waterPipette).toBeNull();
  });

  it('should flag lowVolumeWarning when any DNA component requires < 0.5 uL', () => {
    const r = gibsonAssembly({
      vectorLengthBp: 5000,
      vectorConcNgUl: 1000, // 162.5 / 1000 = 0.1625 µL < 0.5 µL
      vectorPmol: 0.05,
      inserts: [{ name: 'Insert', lengthBp: 1000, concNgUl: 50 }],
      pipetteRack: ['P2', 'P10', 'P20'],
    });

    expect(r.vector.volumeUl).toBeCloseTo(0.1625, 9);
    expect(r.lowVolumeWarning).toBe(true);
    expect(r.vector.pipette.pipette.id).toBe('P2');
    expect(r.vector.pipette.status).toBe('below_min');
  });

  it('should reject invalid kit, insert counts, and non-positive parameters with CalcError', () => {
    expect(() => gibsonAssembly({
      vectorLengthBp: 5000,
      vectorConcNgUl: 50,
      inserts: [{ lengthBp: 1000, concNgUl: 30 }],
      kit: 'in-fusion',
    })).toThrow(CalcError);

    try {
      gibsonAssembly({
        vectorLengthBp: 5000,
        vectorConcNgUl: 50,
        inserts: [{ lengthBp: 1000, concNgUl: 30 }],
        kit: 'invalid',
      });
    } catch (err) {
      expect(err).toBeInstanceOf(CalcError);
      expect(err.code).toBe('gibsonInvalidKit');
    }

    for (const badInserts of [[], null, Array.from({ length: 6 }, () => ({ lengthBp: 500, concNgUl: 30 }))]) {
      try {
        gibsonAssembly({
          vectorLengthBp: 5000,
          vectorConcNgUl: 50,
          inserts: badInserts,
        });
        expect.unreachable('should have thrown gibsonInvalidInsertCount');
      } catch (err) {
        expect(err).toBeInstanceOf(CalcError);
        expect(err.code).toBe('gibsonInvalidInsertCount');
      }
    }

    expect(() => gibsonAssembly({
      vectorLengthBp: 0,
      vectorConcNgUl: 50,
      inserts: [{ lengthBp: 500, concNgUl: 30 }],
    })).toThrow(CalcError);

    expect(() => gibsonAssembly({
      vectorLengthBp: 5000,
      vectorConcNgUl: 50,
      inserts: [{ lengthBp: 500, concNgUl: 30, ratio: 0 }],
    })).toThrow(CalcError);
  });
});
