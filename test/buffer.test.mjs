import { describe, it, expect } from 'vitest';
import { hendersonHasselbalch, bufferRecipe, dilutionSeries, plateDilutionMap, plateMapToCsv } from '../src/core/aqueous';

/**
 * Buffer chemistry rests on one equation, so the tests are written against
 * textbook cases with known answers rather than against the implementation.
 *
 *   pH = pKa + log10([A-] / [HA])
 */

describe('hendersonHasselbalch', () => {
  it('should return pKa when acid and base are equal', () => {
    // log10(1) = 0, so pH == pKa. This is the definition of the buffer midpoint.
    expect(hendersonHasselbalch({ pKa: 4.76, acidConc: 0.1, baseConc: 0.1 })).toBeCloseTo(4.76, 6);
  });

  it('should compute the acetate buffer at a 10:1 ratio', () => {
    // Acetic acid pKa 4.76; 0.1 M base / 0.01 M acid → pH = 4.76 + 1 = 5.76
    expect(hendersonHasselbalch({ pKa: 4.76, acidConc: 0.01, baseConc: 0.1 })).toBeCloseTo(5.76, 6);
  });

  it('should compute the 1:10 ratio, giving one pH unit below pKa', () => {
    expect(hendersonHasselbalch({ pKa: 4.76, acidConc: 0.1, baseConc: 0.01 })).toBeCloseTo(3.76, 6);
  });

  it('should reject a zero concentration rather than returning -Infinity', () => {
    // log10(0) is -Infinity. Returning that as a "pH" would be nonsense.
    expect(() => hendersonHasselbalch({ pKa: 4.76, acidConc: 0, baseConc: 0.1 })).toThrow();
    expect(() => hendersonHasselbalch({ pKa: 4.76, acidConc: 0.1, baseConc: 0 })).toThrow();
  });

  it('should reject a negative concentration', () => {
    expect(() => hendersonHasselbalch({ pKa: 4.76, acidConc: -1, baseConc: 0.1 })).toThrow();
  });

  it('should reject a missing pKa', () => {
    expect(() => hendersonHasselbalch({ acidConc: 0.1, baseConc: 0.1 })).toThrow();
  });
});

describe('bufferRecipe', () => {
  it('should solve the acid:base ratio needed for a target pH', () => {
    // target 5.76 from pKa 4.76 → ratio 10
    const r = bufferRecipe({ pKa: 4.76, targetPh: 5.76 });
    expect(r.ratio).toBeCloseTo(10, 4);
  });

  it('should return a ratio of 1 at the midpoint', () => {
    expect(bufferRecipe({ pKa: 4.76, targetPh: 4.76 }).ratio).toBeCloseTo(1, 6);
  });

  it('should split a total concentration between the two forms', () => {
    const r = bufferRecipe({ pKa: 4.76, targetPh: 4.76, totalConc: 0.2 });
    expect(r.acidConc).toBeCloseTo(0.1, 6);
    expect(r.baseConc).toBeCloseTo(0.1, 6);
  });

  it('should give more base than acid when the target is above pKa', () => {
    const r = bufferRecipe({ pKa: 4.76, targetPh: 5.76, totalConc: 0.2 });
    expect(r.baseConc).toBeGreaterThan(r.acidConc);
    expect(r.acidConc + r.baseConc).toBeCloseTo(0.2, 6);
  });

  it('should warn when the target is outside the useful buffering range', () => {
    // A buffer is only useful within roughly pKa ± 1. Outside that the ratio
    // is so lopsided it has almost no capacity — worth saying out loud.
    const far = bufferRecipe({ pKa: 4.76, targetPh: 7.5 });
    expect(far.inRange).toBe(false);
    const near = bufferRecipe({ pKa: 4.76, targetPh: 5.2 });
    expect(near.inRange).toBe(true);
  });
});

describe('dilutionSeries', () => {
  it('should produce a doubling series', () => {
    const s = dilutionSeries({ stockConc: 100, factor: 2, steps: 4 });
    expect(s.map((x) => x.conc)).toEqual([50, 25, 12.5, 6.25]);
  });

  it('should report the volume of stock and diluent for each step', () => {
    // Each step: take 1 part previous, add 1 part diluent → 50 mL stock + 50 mL
    const s = dilutionSeries({ stockConc: 100, factor: 2, steps: 1, stepVolumeMl: 100 });
    expect(s[0].stockVolumeMl).toBeCloseTo(50, 6);
    expect(s[0].diluentVolumeMl).toBeCloseTo(50, 6);
  });

  it('should produce a 10-fold series', () => {
    const s = dilutionSeries({ stockConc: 1000, factor: 10, steps: 3 });
    expect(s.map((x) => x.conc)).toEqual([100, 10, 1]);
  });

  it('should reject a factor of 1 or less, which would not dilute', () => {
    expect(() => dilutionSeries({ stockConc: 100, factor: 1, steps: 3 })).toThrow();
    expect(() => dilutionSeries({ stockConc: 100, factor: 0.5, steps: 3 })).toThrow();
  });

  it('should reject a non-positive step count', () => {
    expect(() => dilutionSeries({ stockConc: 100, factor: 2, steps: 0 })).toThrow();
    expect(() => dilutionSeries({ stockConc: 100, factor: 2, steps: -1 })).toThrow();
  });
});

describe('plateDilutionMap', () => {
  it('plans a standard 2-fold across layout on a 96-well plate', () => {
    const r = plateDilutionMap({
      stockConc: 100,
      factor: 2,
      steps: 8,
      wellVolumeUl: 100,
      replicates: 3,
      blankWells: 1,
      direction: 'across',
      overagePct: 10,
    });

    expect(r.rows).toBe(8);
    expect(r.cols).toBe(12);
    expect(r.fitsPlate).toBe(true);
    expect(r.wells).toHaveLength(96);
    expect(r.wells[0].id).toBe('A1');
    expect(r.wells[11].id).toBe('A12');
    expect(r.wells[12].id).toBe('B1');
    expect(r.wells[95].id).toBe('H12');

    // Volume balance: 100 uL transfer into 100 uL diluent = 2x dilution
    expect(r.transferUl).toBeCloseTo(100, 6);
    expect(r.firstWellStockUl).toBeCloseTo(200, 6);
    expect(r.diluentPerWellUl).toBeCloseTo(100, 6);

    // Well counts & budgets
    expect(r.usedSampleWells).toBe(24);
    expect(r.usedBlankWells).toBe(3);
    expect(r.totalUsedWells).toBe(27);
    expect(r.netStockUl).toBeCloseTo(600, 6);
    expect(r.totalStockUl).toBeCloseTo(660, 6);
    expect(r.netDiluentUl).toBeCloseTo(2400, 6);
    expect(r.totalDiluentUl).toBeCloseTo(2640, 6);

    // Row A steps A1..A8, blank A9, empty A10
    const byId = Object.fromEntries(r.wells.map((w) => [w.id, w]));
    expect(byId.A1).toMatchObject({
      id: 'A1',
      row: 'A',
      col: 1,
      role: 'sample',
      stepIndex: 0,
      replicateIndex: 0,
      conc: 100,
      initialStockUl: 200,
      diluentUl: 0,
      transferOutUl: 100,
    });
    expect(byId.A2).toMatchObject({
      role: 'sample',
      stepIndex: 1,
      replicateIndex: 0,
      conc: 50,
      initialStockUl: 0,
      diluentUl: 100,
      transferOutUl: 100,
    });
    expect(byId.A8.conc).toBeCloseTo(100 / 128, 6);
    expect(byId.A9).toMatchObject({
      role: 'blank',
      stepIndex: null,
      replicateIndex: 0,
      conc: 0,
      initialStockUl: 0,
      diluentUl: 100,
      transferOutUl: 0,
    });
    expect(byId.A10).toMatchObject({
      role: 'empty',
      stepIndex: null,
      replicateIndex: null,
      conc: null,
      initialStockUl: 0,
      diluentUl: 0,
      transferOutUl: 0,
    });
    expect(byId.D1.role).toBe('empty');

    // Pipette selection uses uL directly
    expect(r.transferPipette.pipette.id).toBe('P200');
    expect(r.transferPipette.status).toBe('ok');
    expect(r.diluentPipette.pipette.id).toBe('P200');
    expect(r.diluentPipette.status).toBe('ok');
  });

  it('plans a down layout (steps A..H, replicates across columns)', () => {
    const r = plateDilutionMap({
      stockConc: 1000,
      factor: 4,
      steps: 6,
      wellVolumeUl: 150,
      replicates: 4,
      blankWells: 2,
      direction: 'down',
      overagePct: 0,
    });

    expect(r.fitsPlate).toBe(true);
    expect(r.transferUl).toBeCloseTo(50, 6);
    expect(r.firstWellStockUl).toBeCloseTo(200, 6);
    expect(r.usedSampleWells).toBe(24);
    expect(r.usedBlankWells).toBe(8);
    expect(r.totalUsedWells).toBe(32);
    expect(r.netStockUl).toBeCloseTo(800, 6);
    expect(r.totalStockUl).toBeCloseTo(800, 6);
    expect(r.netDiluentUl).toBeCloseTo(4 * (5 + 2) * 150, 6);

    const byId = Object.fromEntries(r.wells.map((w) => [w.id, w]));
    expect(byId.A1.conc).toBeCloseTo(1000, 6);
    expect(byId.B1.conc).toBeCloseTo(250, 6);
    expect(byId.F4).toMatchObject({
      role: 'sample',
      stepIndex: 5,
      replicateIndex: 3,
    });
    expect(byId.G4.role).toBe('blank');
    expect(byId.H4.role).toBe('blank');
    expect(byId.A5.role).toBe('empty');
  });

  it('detects plate overflow and caps placed wells to plate capacity', () => {
    const acrossOverflow = plateDilutionMap({
      stockConc: 100,
      factor: 2,
      steps: 10,
      wellVolumeUl: 100,
      replicates: 3,
      blankWells: 4,
      direction: 'across',
    });
    expect(acrossOverflow.fitsPlate).toBe(false);
    expect(acrossOverflow.usedSampleWells).toBe(30);
    expect(acrossOverflow.usedBlankWells).toBe(6);

    const repOverflow = plateDilutionMap({
      stockConc: 100,
      factor: 2,
      steps: 4,
      replicates: 9,
      blankWells: 0,
      direction: 'across',
    });
    expect(repOverflow.fitsPlate).toBe(false);
    expect(repOverflow.usedSampleWells).toBe(32);

    const downOverflow = plateDilutionMap({
      stockConc: 100,
      factor: 2,
      steps: 8,
      replicates: 2,
      blankWells: 1,
      direction: 'down',
    });
    expect(downOverflow.fitsPlate).toBe(false);
    expect(downOverflow.usedSampleWells).toBe(16);
    expect(downOverflow.usedBlankWells).toBe(0);
  });

  it('handles 1-step dilution and custom activePipettes', () => {
    const r = plateDilutionMap({
      stockConc: 50,
      factor: 5,
      steps: 1,
      wellVolumeUl: 40,
      replicates: 2,
      blankWells: 0,
      activePipettes: ['P10', 'P100'],
    });
    expect(r.fitsPlate).toBe(true);
    expect(r.transferUl).toBeCloseTo(10, 6);
    expect(r.netDiluentUl).toBe(0);
    expect(r.transferPipette.pipette.id).toBe('P10');
    expect(r.diluentPipette.pipette.id).toBe('P100');
  });

  it('rejects invalid parameters', () => {
    expect(() => plateDilutionMap({ stockConc: 0 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: -10 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, factor: 1 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, factor: 0.5 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, steps: 0 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, steps: 2.5 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, wellVolumeUl: 0 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, replicates: 0 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, replicates: 1.5 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, blankWells: -1 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, blankWells: 1.2 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, overagePct: -5 })).toThrow();
    expect(() => plateDilutionMap({ stockConc: 100, direction: 'diagonal' })).toThrow();
  });
});

describe('plateMapToCsv', () => {
  it('exports an 8x12 grid followed by a blank line and tidy non-empty well table', () => {
    const plate = plateDilutionMap({
      stockConc: 100,
      factor: 2,
      steps: 3,
      wellVolumeUl: 100,
      replicates: 2,
      blankWells: 1,
      direction: 'across',
    });

    const csv = plateMapToCsv(plate);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\n');

    // Header + 8 plate rows + 1 blank line + 1 table header + 8 non-empty wells = 19 lines
    expect(lines).toHaveLength(19);
    expect(lines[0]).toBe('Row,1,2,3,4,5,6,7,8,9,10,11,12');
    expect(lines[1]).toBe('A,100,50,25,BLANK,,,,,,,,');
    expect(lines[2]).toBe('B,100,50,25,BLANK,,,,,,,,');
    expect(lines[3]).toBe('C,,,,,,,,,,,,');
    expect(lines[8]).toBe('H,,,,,,,,,,,,');
    expect(lines[9]).toBe('');
    expect(lines[10]).toBe('Well,Role,Step,Replicate,Conc,InitialStock_uL,Diluent_uL,TransferOut_uL');
    expect(lines[11]).toBe('A1,sample,1,1,100,200,0,100');
    expect(lines[12]).toBe('A2,sample,2,1,50,0,100,100');
    expect(lines[13]).toBe('A3,sample,3,1,25,0,100,100');
    expect(lines[14]).toBe('A4,blank,,1,0,0,100,0');
    expect(lines[18]).toBe('B4,blank,,2,0,0,100,0');
  });

  it('rejects invalid input', () => {
    expect(() => plateMapToCsv(null)).toThrow();
    expect(() => plateMapToCsv({})).toThrow();
  });
});
