import { describe, it, expect } from 'vitest';
import { AVOGADRO, NUCLEOTIDE_MASS, COUNTABLE_MIN, COUNTABLE_MAX, moleConvert, cfuPerMl, nucleicAcid, masterMix, inVivoFormulation, SDS_PAGE_RANGES, sdsPageGel } from '../src/core/molbio';

/**
 * Reference values are hand-computed and cross-checked against the published
 * rules of thumb (1 pmol of 1000 bp dsDNA ≈ 0.66 µg; a plate carrying 150
 * colonies at a 10⁻⁴ dilution is 1.5 × 10⁷ CFU/mL).
 */

describe('moleConvert', () => {
  it('should convert mass to moles using the formula molar mass', () => {
    // 5.844 g NaCl ÷ 58.44 g/mol = 0.1 mol
    const r = moleConvert({ formula: 'NaCl', massG: 5.844 });
    expect(r.molarMass).toBeCloseTo(58.44, 2);
    expect(r.moles).toBeCloseTo(0.1, 6);
  });

  it('should count the particles those moles represent', () => {
    const r = moleConvert({ formula: 'NaCl', massG: 5.844 });
    expect(r.particles).toBeCloseTo(0.1 * AVOGADRO, -18);
  });

  it('should convert moles back to mass', () => {
    expect(moleConvert({ formula: 'NaCl', moles: 0.1 }).massG).toBeCloseTo(5.844, 3);
  });

  it('should give the molarity when a volume is supplied', () => {
    // 0.1 mol in 500 mL = 0.2 mol/L
    expect(moleConvert({ formula: 'NaCl', massG: 5.844, volumeMl: 500 }).molarity)
      .toBeCloseTo(0.2, 6);
  });

  it('should omit the molarity when no volume is supplied', () => {
    expect(moleConvert({ formula: 'NaCl', massG: 5.844 }).molarity).toBeUndefined();
  });

  it('should accept an explicit molar mass for things with no formula', () => {
    // A 66 kDa protein: 6.6 mg is 0.1 µmol.
    const r = moleConvert({ molarMassGmol: 66000, massG: 0.0066 });
    expect(r.moles).toBeCloseTo(1e-7, 12);
  });

  it('should reject a call that gives both mass and moles', () => {
    expect(() => moleConvert({ formula: 'NaCl', massG: 1, moles: 1 })).toThrow();
  });

  it('should reject a call that gives neither mass nor moles', () => {
    expect(() => moleConvert({ formula: 'NaCl' })).toThrow();
  });

  it('should reject a call with neither a formula nor a molar mass', () => {
    expect(() => moleConvert({ massG: 1 })).toThrow();
  });

  it('should reject a non-positive molar mass rather than dividing by zero', () => {
    expect(() => moleConvert({ molarMassGmol: 0, massG: 1 })).toThrow();
  });
});

describe('cfuPerMl', () => {
  it('should count colonies back to the undiluted sample', () => {
    // 150 colonies on 0.1 mL of a 10⁻⁴ dilution → 1.5 × 10⁷ CFU/mL
    const r = cfuPerMl({ colonies: 150, dilutionFactor: 1e4, platedVolumeMl: 0.1 });
    expect(r.cfuPerMl).toBeCloseTo(1.5e7, -5);
  });

  it('should treat the dilution factor as the reciprocal people say out loud', () => {
    // "diluted a hundred times" → factor 100, not 0.01. Getting this backwards
    // is an 8-order-of-magnitude error, so it is pinned down by a test.
    const hundred = cfuPerMl({ colonies: 100, dilutionFactor: 100, platedVolumeMl: 1 });
    const hundredth = cfuPerMl({ colonies: 100, dilutionFactor: 0.01, platedVolumeMl: 1 });
    expect(hundred.cfuPerMl).toBeCloseTo(1e4, 6);
    expect(hundredth.cfuPerMl).toBeCloseTo(1, 6);
  });

  it('should accept a plate in the countable range', () => {
    expect(cfuPerMl({ colonies: 150, dilutionFactor: 1e4, platedVolumeMl: 0.1 }).countable).toBe(true);
  });

  it('should flag a plate below the countable range', () => {
    const r = cfuPerMl({ colonies: COUNTABLE_MIN - 1, dilutionFactor: 1e4, platedVolumeMl: 0.1 });
    expect(r.countable).toBe(false);
    expect(r.countWarning?.code).toBe('plateTooFew');
  });

  it('should flag a plate above the countable range', () => {
    const r = cfuPerMl({ colonies: COUNTABLE_MAX + 1, dilutionFactor: 1e4, platedVolumeMl: 0.1 });
    expect(r.countable).toBe(false);
    expect(r.countWarning?.code).toBe('plateTooMany');
  });

  it('should report no warning for a plate inside the range', () => {
    expect(cfuPerMl({ colonies: 150, dilutionFactor: 1e4, platedVolumeMl: 0.1 }).countWarning).toBe(null);
  });

  it('should reject a zero plated volume rather than dividing by zero', () => {
    expect(() => cfuPerMl({ colonies: 150, dilutionFactor: 1e4, platedVolumeMl: 0 })).toThrow();
  });

  it('should reject a zero dilution factor', () => {
    expect(() => cfuPerMl({ colonies: 150, dilutionFactor: 0, platedVolumeMl: 0.1 })).toThrow();
  });
});

describe('nucleicAcid', () => {
  it('should give pmol/µL for a dsDNA sample', () => {
    // Unified NEB/IUPAC dsDNA residue mass = 650 Da/bp:
    // 100 ng/µL of 1000 bp dsDNA: 100×1000 / (1000×650) = 0.153846 pmol/µL
    const r = nucleicAcid({ concNgPerUl: 100, lengthBp: 1000 });
    expect(r.pmolPerUl).toBeCloseTo(100 / 650, 6);
  });

  it('should give the copy number per µL', () => {
    // (100/650) pmol/µL × 6.02214076e23 / 1e12 = 9.2648e10 copies/µL
    const r = nucleicAcid({ concNgPerUl: 100, lengthBp: 1000 });
    expect(r.copiesPerUl).toBeCloseTo(9.2648e10, -8);
  });

  it('should use the single-strand residue mass for ssDNA', () => {
    // 100 ng/µL of 1000 nt ssDNA: 100×1000/(1000×330) = 0.3030 pmol/µL
    const r = nucleicAcid({ concNgPerUl: 100, lengthBp: 1000, kind: 'ssDNA' });
    expect(r.pmolPerUl).toBeCloseTo(0.303, 3);
    expect(r.residueMass).toBe(NUCLEOTIDE_MASS.ssDNA);
  });

  it('should use the RNA residue mass for RNA', () => {
    expect(nucleicAcid({ concNgPerUl: 100, lengthBp: 1000, kind: 'RNA' }).residueMass)
      .toBe(NUCLEOTIDE_MASS.RNA);
  });

  it('should scale the total mass by the sample volume', () => {
    // 100 ng/µL in 50 µL = 5000 ng; 50 × (100/650) = 7.6923 pmol
    const r = nucleicAcid({ concNgPerUl: 100, lengthBp: 1000, volumeUl: 50 });
    expect(r.totalNg).toBeCloseTo(5000, 6);
    expect(r.totalPmol).toBeCloseTo(5000 / 650, 4);
  });

  it('should solve for the concentration needed to hit a copy number', () => {
    // 1e10 copies/µL of 1000 bp dsDNA → 1e10×1000×650/6.02214076e14 = 10.7935 ng/µL
    const r = nucleicAcid({ copiesPerUl: 1e10, lengthBp: 1000 });
    expect(r.concNgPerUl).toBeCloseTo(10.7935, 2);
  });

  it('should round-trip concentration through copy number', () => {
    const forward = nucleicAcid({ concNgPerUl: 100, lengthBp: 1000 });
    const back = nucleicAcid({ copiesPerUl: forward.copiesPerUl, lengthBp: 1000 });
    expect(back.concNgPerUl).toBeCloseTo(100, 6);
  });

  it('should reject a call that gives both concentration and copy number', () => {
    expect(() => nucleicAcid({ concNgPerUl: 100, copiesPerUl: 1e10, lengthBp: 1000 })).toThrow();
  });

  it('should reject a call that gives neither', () => {
    expect(() => nucleicAcid({ lengthBp: 1000 })).toThrow();
  });

  it('should reject an unknown nucleic acid kind', () => {
    expect(() => nucleicAcid({ concNgPerUl: 100, lengthBp: 1000, kind: 'protein' })).toThrow();
  });

  it('should reject a non-positive length', () => {
    expect(() => nucleicAcid({ concNgPerUl: 100, lengthBp: 0 })).toThrow();
  });
});

describe('masterMix', () => {
  const components = [
    { name: 'Buffer', perReaction: 10 },
    { name: 'Primer', perReaction: 1 },
  ];

  it('should scale every component by the reaction count', () => {
    const r = masterMix({ components, reactions: 24 });
    expect(r.totalReactions).toBeCloseTo(24, 6);
    expect(r.rows[0].total).toBeCloseTo(240, 6);
    expect(r.rows[1].total).toBeCloseTo(24, 6);
  });

  it('should add the overage so the last tube is not short', () => {
    // 24 reactions + 10% = 26.4 reactions' worth
    const r = masterMix({ components, reactions: 24, excessPercent: 10 });
    expect(r.totalReactions).toBeCloseTo(26.4, 6);
    expect(r.rows[0].total).toBeCloseTo(264, 6);
  });

  it('should sum the grand total volume', () => {
    expect(masterMix({ components, reactions: 24 }).totalVolume).toBeCloseTo(264, 6);
  });

  it('should default to no overage', () => {
    expect(masterMix({ components, reactions: 10 }).totalReactions).toBeCloseTo(10, 6);
  });

  it('should keep the per-reaction volume on each row', () => {
    expect(masterMix({ components, reactions: 24 }).rows[0].perReaction).toBe(10);
  });

  it('should reject an empty component list', () => {
    expect(() => masterMix({ components: [], reactions: 24 })).toThrow();
  });

  it('should reject a non-positive reaction count', () => {
    expect(() => masterMix({ components, reactions: 0 })).toThrow();
  });

  it('should reject a negative overage', () => {
    expect(() => masterMix({ components, reactions: 24, excessPercent: -5 })).toThrow();
  });
});

describe('inVivoFormulation', () => {
  it('should compute dosing, total volume with overage, and co-solvent volumes', () => {
    // 10 mg/kg, 25 g mouse = 0.25 mg/animal; in 200 uL = 1.25 mg/mL.
    // 10 mice + 10% overage = 2.2 mL total -> 2.75 mg compound.
    // 10% DMSO (0.22 mL), 40% PEG300 (0.88 mL), 5% Tween80 (0.11 mL), 45% saline (0.99 mL).
    const r = inVivoFormulation({
      doseMgKg: 10,
      weightG: 25,
      doseVolumeUl: 200,
      animalCount: 10,
    });
    expect(r.dosePerAnimalMg).toBeCloseTo(0.25, 9);
    expect(r.workingConcMgMl).toBeCloseTo(1.25, 9);
    expect(r.totalVolumeMl).toBeCloseTo(2.2, 9);
    expect(r.totalCompoundMg).toBeCloseTo(2.75, 9);
    expect(r.salinePct).toBeCloseTo(45, 9);
    expect(r.dmsoMl).toBeCloseTo(0.22, 9);
    expect(r.peg300Ml).toBeCloseTo(0.88, 9);
    expect(r.tween80Ml).toBeCloseTo(0.11, 9);
    expect(r.salineMl).toBeCloseTo(0.99, 9);
    expect(r.dmsoStockConcMgMl).toBeCloseTo(12.5, 9);
    expect(r.orderOfAddition).toEqual(['dmso', 'peg300', 'tween80', 'saline']);
    expect(r.warnings).toEqual([]);
  });

  it('should omit zero-volume co-solvents from orderOfAddition and handle zero DMSO', () => {
    const r = inVivoFormulation({
      doseMgKg: 5,
      weightG: 20,
      doseVolumeUl: 100,
      animalCount: 5,
      overagePct: 0,
      dmsoPct: 0,
      peg300Pct: 0,
      tween80Pct: 0,
    });
    expect(r.salinePct).toBe(100);
    expect(r.dmsoMl).toBe(0);
    expect(r.dmsoStockConcMgMl).toBeNull();
    expect(r.orderOfAddition).toEqual(['saline']);
    expect(r.warnings).toEqual([]);
  });

  it('should warn when DMSO exceeds 10%', () => {
    const r = inVivoFormulation({
      doseMgKg: 10,
      weightG: 25,
      doseVolumeUl: 200,
      animalCount: 5,
      dmsoPct: 15,
      peg300Pct: 40,
      tween80Pct: 5,
    });
    expect(r.warnings).toContain('high_dmso');
    expect(r.salinePct).toBe(40);
  });

  it('should reject invalid inputs or co-solvent sums over 100%', () => {
    expect(() => inVivoFormulation({
      doseMgKg: 10,
      weightG: 25,
      doseVolumeUl: 200,
      animalCount: 5,
      dmsoPct: 60,
      peg300Pct: 45,
      tween80Pct: 0,
    })).toThrow();
    expect(() => inVivoFormulation({
      doseMgKg: 0,
      weightG: 25,
      doseVolumeUl: 200,
      animalCount: 5,
    })).toThrow();
    expect(() => inVivoFormulation({
      doseMgKg: 10,
      weightG: 25,
      doseVolumeUl: 200,
      animalCount: 5,
      overagePct: -1,
    })).toThrow();
  });
});

describe('sdsPageGel', () => {
  it('should calculate standard 10% resolving (10 mL) and 4% stacking (4 mL) recipe with 30% stock', () => {
    const r = sdsPageGel({
      resolvingPct: 10,
      resolvingVolumeMl: 10,
      stackingPct: 4,
      stackingVolumeMl: 4,
      gelCount: 1,
      acrylamideStockPct: 30,
    });

    expect(r.totalResolvingMl).toBe(10);
    expect(r.totalStackingMl).toBe(4);

    // Resolving: 3.333 mL acrylamide, 2.5 mL Tris, 100 uL SDS, 100 uL APS, 4 uL TEMED, remainder water
    expect(r.resolving.acrylamideMl).toBeCloseTo(10 / 3, 6);
    expect(r.resolving.trisMl).toBeCloseTo(2.5, 6);
    expect(r.resolving.sdsMl).toBeCloseTo(0.1, 6);
    expect(r.resolving.apsMl).toBeCloseTo(0.1, 6);
    expect(r.resolving.temedMl).toBeCloseTo(0.004, 6);
    const resolvingSum = r.resolving.waterMl
      + r.resolving.acrylamideMl
      + r.resolving.trisMl
      + r.resolving.sdsMl
      + r.resolving.apsMl
      + r.resolving.temedMl;
    expect(resolvingSum).toBeCloseTo(10, 9);

    // Stacking: 4/30 * 4 = 0.5333 mL acrylamide, 1.0 mL Tris, 40 uL SDS, 40 uL APS, 4 uL TEMED
    expect(r.stacking.acrylamideMl).toBeCloseTo(4 * (4 / 30), 6);
    expect(r.stacking.trisMl).toBeCloseTo(1.0, 6);
    expect(r.stacking.sdsMl).toBeCloseTo(0.04, 6);
    expect(r.stacking.apsMl).toBeCloseTo(0.04, 6);
    expect(r.stacking.temedMl).toBeCloseTo(0.004, 6);
    const stackingSum = r.stacking.waterMl
      + r.stacking.acrylamideMl
      + r.stacking.trisMl
      + r.stacking.sdsMl
      + r.stacking.apsMl
      + r.stacking.temedMl;
    expect(stackingSum).toBeCloseTo(4, 9);

    // Addition order and addLast flags
    expect(r.resolving.reagents.map((item) => item.key)).toEqual([
      'water',
      'acrylamide',
      'tris',
      'sds',
      'aps',
      'temed',
    ]);
    expect(r.resolving.reagents.filter((item) => item.addLast).map((item) => item.key)).toEqual(['aps', 'temed']);
    expect(r.resolving.reagents[5].volumeUl).toBeCloseTo(4, 6);
    expect(r.resolving.reagents[5].pipette?.pipette?.id).toBe('P10');
  });

  it('should scale acrylamide down and water up when using 40% acrylamide stock', () => {
    const r30 = sdsPageGel({ resolvingPct: 12, acrylamideStockPct: 30 });
    const r40 = sdsPageGel({ resolvingPct: 12, acrylamideStockPct: 40 });

    expect(r40.resolving.acrylamideMl).toBeCloseTo(3.0, 6);
    expect(r30.resolving.acrylamideMl).toBeCloseTo(4.0, 6);
    expect(r40.resolving.waterMl - r30.resolving.waterMl).toBeCloseTo(1.0, 6);
    expect(r40.stacking.acrylamideMl).toBeCloseTo(0.4, 6);
  });

  it('should scale all reagent volumes linearly with gelCount', () => {
    const single = sdsPageGel({ gelCount: 1 });
    const quad = sdsPageGel({ gelCount: 4 });

    expect(quad.totalResolvingMl).toBe(40);
    expect(quad.totalStackingMl).toBe(16);
    expect(quad.resolving.waterMl).toBeCloseTo(single.resolving.waterMl * 4, 6);
    expect(quad.resolving.acrylamideMl).toBeCloseTo(single.resolving.acrylamideMl * 4, 6);
    expect(quad.resolving.temedMl).toBeCloseTo(single.resolving.temedMl * 4, 6);
    expect(quad.stacking.trisMl).toBeCloseTo(single.stacking.trisMl * 4, 6);
    expect(quad.stacking.temedMl).toBeCloseTo(single.stacking.temedMl * 4, 6);
  });

  it('should match Bio-Rad separation ranges and interpolate intermediate percentages', () => {
    expect(SDS_PAGE_RANGES).toHaveLength(6);
    expect(sdsPageGel({ resolvingPct: 10 }).separationRange).toEqual({ pct: 10, minKda: 15, maxKda: 70 });
    expect(sdsPageGel({ resolvingPct: 12 }).separationRange).toEqual({ pct: 12, minKda: 12, maxKda: 43 });
    // 9% interpolates halfway between 8% (25-150 kDa) and 10% (15-70 kDa) -> 20-110 kDa
    expect(sdsPageGel({ resolvingPct: 9 }).separationRange).toEqual({ pct: 9, minKda: 20, maxKda: 110 });
    // 14% interpolates 2/3 from 12% (12-43 kDa) to 15% (4-45 kDa) -> round(6.67)=7, round(44.33)=44
    expect(sdsPageGel({ resolvingPct: 14 }).separationRange).toEqual({ pct: 14, minKda: 7, maxKda: 44 });
    // Out-of-table boundary (5% -> nearest 6% entry; 20% -> nearest 15% entry)
    expect(sdsPageGel({ resolvingPct: 5 }).separationRange).toEqual({ pct: 6, minKda: 50, maxKda: 200 });
    expect(sdsPageGel({ resolvingPct: 20 }).separationRange).toEqual({ pct: 15, minKda: 4, maxKda: 45 });
  });

  it('should respect custom pipetteRack when planning reagent transfers', () => {
    const r = sdsPageGel({ pipetteRack: ['P2', 'P20', 'P100', 'P5000'] });
    const temed = r.resolving.reagents.find((item) => item.key === 'temed');
    const water = r.resolving.reagents.find((item) => item.key === 'water');
    expect(temed.pipette?.pipette?.id).toBe('P20');
    expect(water.pipette?.pipette?.id).toBe('P5000');
  });

  it('should reject invalid stock percentages, %T bounds, gel counts, and non-positive volumes', () => {
    expect(() => sdsPageGel({ acrylamideStockPct: 25 })).toThrowError(/gelInvalidStockPct/);
    expect(() => sdsPageGel({ resolvingPct: 4 })).toThrowError(/gelPctOutOfRange/);
    expect(() => sdsPageGel({ resolvingPct: 21 })).toThrowError(/gelPctOutOfRange/);
    expect(() => sdsPageGel({ stackingPct: 2.5 })).toThrowError(/gelPctOutOfRange/);
    expect(() => sdsPageGel({ stackingPct: 7 })).toThrowError(/gelPctOutOfRange/);
    expect(() => sdsPageGel({ gelCount: 0.5 })).toThrowError(/gelCountOutOfRange/);
    expect(() => sdsPageGel({ gelCount: 21 })).toThrowError(/gelCountOutOfRange/);
    expect(() => sdsPageGel({ gelCount: 0 })).toThrow();
    expect(() => sdsPageGel({ resolvingVolumeMl: 0 })).toThrow();
    expect(() => sdsPageGel({ stackingVolumeMl: -1 })).toThrow();
  });
});
