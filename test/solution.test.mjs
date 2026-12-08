import { describe, it, expect } from 'vitest';
import { expandShorthand, molarMass, parseFormula, parseFormulaWithCharge, ATOMIC_WEIGHTS } from '../src/core/formula';
import { massForMolarity, dilution, stockFromSolid, hydrateConvert, serializeRecord, summarizeRecord } from '../src/core/aqueous';
import { ELEMENTS } from '../src/core/elements';

/**
 * Reference values below were computed by hand from IUPAC 2021 atomic weights
 * and cross-checked against the textbook formula, not copied from a library.
 * If a number here is wrong the test is wrong — that is the point of writing
 * them out.
 */

describe('parseFormula', () => {
  it('should reject excessive nesting with a formula diagnostic', () => {
    const nested = (depth) => '('.repeat(depth) + 'NaCl' + ')'.repeat(depth);
    expect(molarMass(nested(256))).toBe(molarMass('NaCl'));
    expect(() => parseFormula(nested(8000))).toThrow(expect.objectContaining({ code: 'formulaTooDeep' }));
  });

  it('should count a single element', () => {
    expect(parseFormula('Na')).toEqual([{ element: 'Na', count: 1 }]);
  });

  it('should read a subscript', () => {
    expect(parseFormula('H2O')).toEqual([
      { element: 'H', count: 2 },
      { element: 'O', count: 1 },
    ]);
  });

  it('should handle a parenthesised group with a multiplier', () => {
    // Ca(OH)2 — the 2 multiplies everything inside the parens
    expect(parseFormula('Ca(OH)2')).toEqual([
      { element: 'Ca', count: 1 },
      { element: 'O', count: 2 },
      { element: 'H', count: 2 },
    ]);
  });

  it('should handle nested groups', () => {
    // Al2(SO4)3
    expect(parseFormula('Al2(SO4)3')).toEqual([
      { element: 'Al', count: 2 },
      { element: 'S', count: 3 },
      { element: 'O', count: 12 },
    ]);
  });

  it('should handle a hydrate dot', () => {
    // CuSO4·5H2O — the leading 5 multiplies the water
    expect(parseFormula('CuSO4·5H2O')).toEqual([
      { element: 'Cu', count: 1 },
      { element: 'S', count: 1 },
      { element: 'O', count: 9 },
      { element: 'H', count: 10 },
    ]);
  });

  it('should reject an empty formula rather than returning zero', () => {
    expect(() => parseFormula('')).toThrow();
    expect(() => parseFormula('   ')).toThrow();
  });

  it('should reject an unknown element instead of silently ignoring it', () => {
    // A silent skip would produce a plausible-but-wrong molar mass — the worst
    // possible failure for a tool a chemist relies on.
    expect(() => parseFormula('Xx2O')).toThrow(
      expect.objectContaining({ code: 'unknownElement' }),
    );
  });

  it('should reject unbalanced parentheses rather than guessing', () => {
    expect(() => parseFormula('Ca(OH2')).toThrow();
  });

  it('should reject a zero subscript rather than dropping the atom', () => {
    // Na0Cl would contribute no sodium and return the mass of chlorine; H0
    // would return zero. Both look like answers.
    expect(() => parseFormula('Na0Cl')).toThrow(expect.objectContaining({ code: 'zeroSubscript' }));
    expect(() => parseFormula('H0')).toThrow(expect.objectContaining({ code: 'zeroSubscript' }));
    expect(() => parseFormula('(H2O)0')).toThrow(expect.objectContaining({ code: 'zeroSubscript' }));
  });

  it('should reject an empty group rather than ignoring it', () => {
    expect(() => parseFormula('()')).toThrow(expect.objectContaining({ code: 'emptyGroup' }));
    expect(() => parseFormula('Ca()2')).toThrow(expect.objectContaining({ code: 'emptyGroup' }));
    expect(() => parseFormula('Na()Cl')).toThrow(expect.objectContaining({ code: 'emptyGroup' }));
  });

  it('should reject a stray hydrate dot rather than dropping the empty side', () => {
    // Dropping empty segments silently accepted `NaCl.` as NaCl and `H2O·` as
    // water — a typo reading as a result.
    for (const bad of ['NaCl.', '.NaCl', 'NaCl..H2O', 'H2O·5', 'CuSO4·']) {
      expect(() => parseFormula(bad), bad).toThrow(
        expect.objectContaining({ code: 'malformedFormula' }),
      );
    }
  });

  it('should reject a formula starting with a digit', () => {
    expect(() => parseFormula('2H2O')).toThrow();
  });
});

describe('molarMass', () => {
  it('should compute water', () => {
    // H 1.008×2 + O 15.999 = 18.015
    expect(molarMass('H2O')).toBeCloseTo(18.015, 2);
  });

  it('should compute sodium chloride', () => {
    // Na 22.990 + Cl 35.45 = 58.44
    expect(molarMass('NaCl')).toBeCloseTo(58.44, 1);
  });

  it('should compute calcium hydroxide', () => {
    // Ca 40.078 + O 15.999×2 + H 1.008×2 = 74.092
    expect(molarMass('Ca(OH)2')).toBeCloseTo(74.09, 1);
  });

  it('should compute aluminium sulfate', () => {
    // Al 26.982×2 + S 32.06×3 + O 15.999×12 = 342.15
    expect(molarMass('Al2(SO4)3')).toBeCloseTo(342.15, 1);
  });

  it('should compute copper sulfate pentahydrate', () => {
    // CuSO4 = 63.546 + 32.06 + 15.999×4 = 159.60
    // 5H2O  = 5 × 18.015           =  90.08
    // total                          = 249.68
    expect(molarMass('CuSO4·5H2O')).toBeCloseTo(249.68, 1);
  });

  it('should compute glucose', () => {
    // C6H12O6 = 180.156
    expect(molarMass('C6H12O6')).toBeCloseTo(180.16, 1);
  });
});

describe('atomic weight coverage', () => {
  it('should know every element the periodic table shows', () => {
    // The two tables drifted once: the arithmetic knew 83 elements while the
    // periodic table displayed 118, so UF6 and PuO2 were rejected as unknown
    // elements. The weight table is now derived from the element table, and
    // this asserts the derivation still holds.
    for (const el of ELEMENTS) {
      expect(ATOMIC_WEIGHTS[el.symbol], `${el.symbol} missing`).toBeDefined();
      expect(ATOMIC_WEIGHTS[el.symbol], `${el.symbol} mass`).toBeCloseTo(el.mass, 10);
    }
    expect(Object.keys(ATOMIC_WEIGHTS)).toHaveLength(118);
  });

  it('should compute the molar mass of a heavy-element compound', () => {
    // UF6 = 238.03 + 6 x 18.998 = 352.018
    expect(molarMass('UF6')).toBeCloseTo(352.018, 2);
    expect(molarMass('PuO2')).toBeCloseTo(275.998, 2);
  });
});

describe('isotopes', () => {
  it('should treat D as deuterium, not as hydrogen', () => {
    // D2O is 20.027, not 18.015 — the difference is two neutrons, and a
    // calculator that reads D as H reports heavy water as ordinary water.
    expect(molarMass('D2O')).toBeCloseTo(20.027, 2);
    expect(molarMass('H2O')).toBeCloseTo(18.015, 2);
  });

  it('should treat T as tritium', () => {
    expect(molarMass('T2O')).toBeCloseTo(22.031, 2);
  });

  it('should expand a deuterium label into the right number of D atoms', () => {
    // CD3OD is methanol-d4: one H remains on the oxygen.
    expect(molarMass('CD3OD')).toBeCloseTo(36.066, 2);
    expect(molarMass('CH3OH')).toBeCloseTo(32.042, 2);
  });

  it('should apply a -dN label to the finished molecule', () => {
    // DMSO is C2H6OS = 78.13; DMSO-d6 is C2D6OS = 84.17.
    expect(molarMass('DMSO-d6')).toBeCloseTo(84.166, 1);
    expect(molarMass('DMSO')).toBeCloseTo(78.135, 1);
  });

  it('should refuse a deuterium label larger than the hydrogen count', () => {
    // Water has two hydrogens, so H2O-d6 is not a heavier water, it is a typo.
    expect(() => parseFormula('H2O-d6')).toThrow(
      expect.objectContaining({ code: 'tooManyDeuteriums' }),
    );
  });

  it('should preserve existing deuterium when applying an isotope suffix', () => {
    expect(molarMass('CH2D2-d1')).toBeCloseTo(molarMass('CHD3'), 12);
    expect(molarMass('CH2D2-d2')).toBeCloseTo(molarMass('CD4'), 12);
    const counts = Object.fromEntries(
      parseFormula('NaCl·2D2O·H2O-d').map(({ element, count }) => [element, count]),
    );
    expect(counts).toEqual({ Na: 1, Cl: 1, O: 3, H: 1, D: 5 });
  });

  it('should reject zero labels and merged counts over the parser limit', () => {
    expect(expandShorthand('DMSO-d0')).toMatchObject({ formula: 'C2H6OS', deuterated: 0 });
    expect(() => parseFormula('DMSO-d0')).toThrow(expect.objectContaining({ code: 'zeroSubscript' }));
    expect(() => parseFormula('DMSO-d000')).toThrow(expect.objectContaining({ code: 'zeroSubscript' }));
    expect(() => parseFormula('D1000000000H-d1')).toThrow(expect.objectContaining({ code: 'malformedFormula' }));
    expect(parseFormula('D999999999H-d1')).toEqual([{ element: 'D', count: 1e9 }]);
  });

  it('should not put isotopes in the element table', () => {
    // D and T are formula notation, not elements. Adding them to the element
    // list would make elementBySymbol('D') return something and change what
    // "the elements" means everywhere else in the app.
    expect(ELEMENTS.some((e) => e.symbol === 'D')).toBe(false);
    expect(ELEMENTS.some((e) => e.symbol === 'T')).toBe(false);
  });
});

describe('organic shorthand', () => {
  it('should keep cached atoms and shorthand annotations independent of returned values', () => {
    const formula = 'MeOH';
    const expected = structuredClone(parseFormulaWithCharge(formula));
    const result = parseFormulaWithCharge(formula);
    result.elements[0].count = 99;
    result.expandedFrom[0].count = '99';
    expect(parseFormulaWithCharge(formula)).toEqual(expected);
    expect(molarMass(formula)).toBeCloseTo(molarMass('CH4O'), 12);
  });

  it('should expand alkyl groups', () => {
    expect(molarMass('MeOH')).toBeCloseTo(molarMass('CH3OH'), 6);
    expect(molarMass('Me2CO')).toBeCloseTo(molarMass('CH3COCH3'), 6);
    expect(molarMass('EtOH')).toBeCloseTo(molarMass('C2H5OH'), 6);
  });

  it('should expand aryl groups', () => {
    expect(molarMass('PhOH')).toBeCloseTo(molarMass('C6H5OH'), 6);
    expect(molarMass('PhMe')).toBeCloseTo(molarMass('C6H5CH3'), 6);
  });

  it('should expand common solvents and reagents', () => {
    // Hand-computed from this project's IUPAC 2021 weights, then checked
    // against the literature value: DMSO 78.13, THF 72.11, EtOAc 88.11.
    expect(molarMass('DMSO')).toBeCloseTo(2 * 12.011 + 6 * 1.008 + 15.999 + 32.06, 6);
    expect(molarMass('DMSO')).toBeCloseTo(78.13, 1);
    expect(molarMass('THF')).toBeCloseTo(72.11, 1);
    expect(molarMass('EtOAc')).toBeCloseTo(88.11, 1);
  });

  it('should bracket a subscripted abbreviation so the number binds to the group', () => {
    // Without brackets Me2CO would parse as CH32CO — the 2 attaching to the
    // hydrogen instead of the methyl.
    expect(molarMass('Me2CO')).toBeCloseTo(58.080, 2);
  });

  it('should NOT expand abbreviations that are also element symbols', () => {
    // Pr, Ac, Ar, Ts and Am are praseodymium, actinium, argon, tennessine and
    // americium. Expanding them as propyl/acetyl/aryl/tosyl/amyl would silently
    // change the meaning of formulas that are already correct, so the element
    // reading wins and the abbreviation is simply not offered.
    expect(molarMass('Pr2O3')).toBeCloseTo(2 * 140.91 + 3 * 15.999, 1);
    expect(molarMass('Ar')).toBeCloseTo(39.948, 2);
    expect(molarMass('Ac2O3')).toBeCloseTo(2 * 227 + 3 * 15.999, 0);
  });

  it('should report which abbreviations it expanded', () => {
    // A caller should be able to show its work rather than presenting a
    // rewritten formula as if the user had typed it.
    const parsed = parseFormula('MeOH');
    expect(parsed.expandedFrom).toEqual([
      expect.objectContaining({ abbr: 'Me', expansion: 'CH3' }),
    ]);
  });

  it('should leave a formula with no shorthand untouched', () => {
    expect(parseFormula('NaCl').expandedFrom).toBeUndefined();
  });
});

describe('massForMolarity', () => {
  it('should compute the mass to weigh out for a 1 M, 1 L solution of NaOH', () => {
    // 1 mol/L × 1 L × 39.997 g/mol = 39.997 g
    const r = massForMolarity({ formula: 'NaOH', molarity: 1, volumeMl: 1000 });
    expect(r.massG).toBeCloseTo(39.997, 2);
    expect(r.molarMass).toBeCloseTo(39.997, 2);
  });

  it('should scale with volume', () => {
    // 250 mL is a quarter of the mass of 1 L
    const full = massForMolarity({ formula: 'NaOH', molarity: 1, volumeMl: 1000 });
    const quarter = massForMolarity({ formula: 'NaOH', molarity: 1, volumeMl: 250 });
    expect(quarter.massG).toBeCloseTo(full.massG / 4, 3);
  });

  it('should scale with molarity', () => {
    const one = massForMolarity({ formula: 'NaCl', molarity: 1, volumeMl: 500 });
    const half = massForMolarity({ formula: 'NaCl', molarity: 0.5, volumeMl: 500 });
    expect(half.massG).toBeCloseTo(one.massG / 2, 3);
  });

  it('should reject a negative or zero volume', () => {
    expect(() => massForMolarity({ formula: 'NaCl', molarity: 1, volumeMl: 0 })).toThrow();
    expect(() => massForMolarity({ formula: 'NaCl', molarity: 1, volumeMl: -5 })).toThrow();
  });

  it('should reject a negative molarity', () => {
    expect(() => massForMolarity({ formula: 'NaCl', molarity: -1, volumeMl: 100 })).toThrow();
  });

  it('should accept zero molarity as a valid (if pointless) input', () => {
    // 0 M means 0 g. That is correct arithmetic, not an error.
    expect(massForMolarity({ formula: 'NaCl', molarity: 0, volumeMl: 100 }).massG).toBe(0);
  });
});

describe('dilution', () => {
  it('should solve for the volume of stock needed (C1V1 = C2V2)', () => {
    // Want 100 mL of 0.1 M from a 1 M stock → 10 mL
    const r = dilution({ stockConc: 1, targetConc: 0.1, targetVolumeMl: 100 });
    expect(r.stockVolumeMl).toBeCloseTo(10, 6);
    expect(r.diluentVolumeMl).toBeCloseTo(90, 6);
  });

  it('should report the diluent to add, not just the stock', () => {
    const r = dilution({ stockConc: 2, targetConc: 0.5, targetVolumeMl: 200 });
    expect(r.stockVolumeMl).toBeCloseTo(50, 6);
    expect(r.diluentVolumeMl).toBeCloseTo(150, 6);
  });

  it('should reject a target more concentrated than the stock', () => {
    // You cannot dilute up. Silently returning a number here would have the
    // user pipette something impossible.
    expect(() => dilution({ stockConc: 0.1, targetConc: 1, targetVolumeMl: 100 }))
      .toThrow(expect.objectContaining({ code: 'diluteUp' }));
  });

  it('should reject a zero or negative stock concentration', () => {
    expect(() => dilution({ stockConc: 0, targetConc: 0.1, targetVolumeMl: 100 })).toThrow();
    expect(() => dilution({ stockConc: -1, targetConc: 0.1, targetVolumeMl: 100 })).toThrow();
  });

  it('should allow diluting to the same concentration, yielding zero diluent', () => {
    const r = dilution({ stockConc: 1, targetConc: 1, targetVolumeMl: 100 });
    expect(r.stockVolumeMl).toBeCloseTo(100, 6);
    expect(r.diluentVolumeMl).toBeCloseTo(0, 6);
  });
});

describe('stockFromSolid', () => {
  it('should give both the mass and the final volume for a stock solution', () => {
    // 500 mL of 0.5 M NaCl: 0.25 mol × 58.44 = 14.61 g
    const r = stockFromSolid({ formula: 'NaCl', molarity: 0.5, volumeMl: 500 });
    expect(r.massG).toBeCloseTo(14.61, 1);
    expect(r.finalVolumeMl).toBe(500);
  });

  it('should carry the molar mass through for display', () => {
    expect(stockFromSolid({ formula: 'NaOH', molarity: 1, volumeMl: 1000 }).molarMass).toBeCloseTo(39.997, 2);
  });
});

describe('serializeRecord', () => {
  const rec = {
    kind: 'massForMolarity',
    inputs: { formula: 'NaCl', molarity: 0.5, volumeMl: 500 },
    outputs: { massG: 14.61, molarMass: 58.44 },
  };

  it('should round-trip through JSON', () => {
    const parsed = JSON.parse(serializeRecord(rec));
    expect(parsed).toMatchObject(rec);
  });

  it('should attach a timestamp so a history list can be ordered', () => {
    const parsed = JSON.parse(serializeRecord(rec, new Date('2026-09-24T10:00:00Z')));
    expect(parsed.at).toBe('2026-09-24T10:00:00.000Z');
  });

  it('should keep every field of the original record', () => {
    const parsed = JSON.parse(serializeRecord(rec, new Date('2026-09-24T10:00:00Z')));
    expect(parsed.kind).toBe(rec.kind);
    expect(parsed.inputs).toEqual(rec.inputs);
    expect(parsed.outputs).toEqual(rec.outputs);
  });

  it('should not mutate the record it is given', () => {
    const original = { ...rec };
    serializeRecord(rec, new Date('2026-09-24T10:00:00Z'));
    expect(rec).toEqual(original);
  });
});

describe('summarizeRecord', () => {
  it('should render a one-line human summary for the history list', () => {
    const s = summarizeRecord({
      kind: 'massForMolarity',
      inputs: { formula: 'NaCl', molarity: 0.5, volumeMl: 500 },
      outputs: { massG: 14.61, molarMass: 58.44 },
    });
    expect(s).toContain('NaCl');
    expect(s).toContain('14.6');
  });

  it('should label a dilution with both volumes', () => {
    const s = summarizeRecord({
      kind: 'dilution',
      inputs: { stockConc: 1, targetConc: 0.1, targetVolumeMl: 100 },
      outputs: { stockVolumeMl: 10, diluentVolumeMl: 90 },
    });
    expect(s).toContain('10');
    expect(s).toContain('90');
  });

  it('should not throw on an unknown record kind', () => {
    expect(() => summarizeRecord({ kind: 'mystery', inputs: {}, outputs: {} })).not.toThrow();
  });
});

describe('hydrateConvert', () => {
  it('should convert CuSO4·5H2O using hydrateFormula auto-parsing', () => {
    // CuSO4 = 159.602 g/mol, 5 H2O = 5 × 18.015 = 90.075 g/mol, hydrate = 249.677 g/mol
    const r = hydrateConvert({ hydrateFormula: 'CuSO4·5H2O', massG: 1.5961 });
    expect(r.anhydrousFormula).toBe('CuSO4');
    expect(r.hydrateFormula).toBe('CuSO4·5H2O');
    expect(r.waters).toBe(5);
    expect(r.anhydrousMw).toBeCloseTo(159.602, 2);
    expect(r.hydrateMw).toBeCloseTo(249.677, 2);
    expect(r.factor).toBeCloseTo(249.677 / 159.602, 4);
    expect(r.inputMassG).toBe(1.5961);
    expect(r.hydrateMassG).toBeCloseTo(1.5961 * (r.hydrateMw / r.anhydrousMw), 6);
    expect(r.anhydrousMassG).toBeCloseTo(1.5961 / (r.hydrateMw / r.anhydrousMw), 6);
    expect(r.waterMassPct).toBeCloseTo(((r.hydrateMw - r.anhydrousMw) / r.hydrateMw) * 100, 4);
    expect(r.waterMassG).toBeCloseTo(r.hydrateMassG - 1.5961, 6);
  });

  it('should support ASCII dot notation in hydrateFormula', () => {
    const r = hydrateConvert({ hydrateFormula: 'CuSO4.5H2O', massG: 1.5961 });
    expect(r.anhydrousFormula).toBe('CuSO4');
    expect(r.hydrateFormula).toBe('CuSO4.5H2O');
    expect(r.waters).toBe(5);
    expect(r.hydrateMw).toBeCloseTo(molarMass('CuSO4·5H2O'), 6);
  });

  it('should convert MgCl2·6H2O using anhydrousFormula and waters', () => {
    // MgCl2 = 24.305 + 2 × 35.45 = 95.205 g/mol; 6 H2O = 108.09 g/mol; total = 203.295 g/mol
    const r = hydrateConvert({ anhydrousFormula: 'MgCl2', waters: 6, massG: 0.9521 });
    expect(r.anhydrousFormula).toBe('MgCl2');
    expect(r.hydrateFormula).toBe('MgCl2·6H2O');
    expect(r.waters).toBe(6);
    expect(r.anhydrousMw).toBeCloseTo(95.205, 2);
    expect(r.hydrateMw).toBeCloseTo(203.295, 2);
    expect(r.hydrateMassG).toBeCloseTo(2.03306, 3);
    expect(r.waterMassG).toBeCloseTo(r.hydrateMassG - 0.9521, 6);
  });

  it('should convert CaCl2·2H2O when both formulas are provided', () => {
    const r = hydrateConvert({
      anhydrousFormula: 'CaCl2',
      hydrateFormula: 'CaCl2·2H2O',
      massG: 1.1098,
    });
    expect(r.anhydrousFormula).toBe('CaCl2');
    expect(r.hydrateFormula).toBe('CaCl2·2H2O');
    expect(r.waters).toBeCloseTo(2, 6);
    expect(r.anhydrousMw).toBeCloseTo(molarMass('CaCl2'), 6);
    expect(r.hydrateMw).toBeCloseTo(molarMass('CaCl2·2H2O'), 6);
    expect(r.hydrateMassG).toBeCloseTo(1.4701, 3);
  });

  it('should support fractional hydrates such as hemihydrate CaSO4·0.5H2O', () => {
    const byWaters = hydrateConvert({ anhydrousFormula: 'CaSO4', waters: 0.5, massG: 10 });
    expect(byWaters.hydrateFormula).toBe('CaSO4·0.5H2O');
    expect(byWaters.waters).toBe(0.5);
    expect(byWaters.hydrateMw).toBeCloseTo(molarMass('CaSO4') + 0.5 * molarMass('H2O'), 6);

    const byFormula = hydrateConvert({ hydrateFormula: 'CaSO4·0.5H2O', massG: 10 });
    expect(byFormula.anhydrousFormula).toBe('CaSO4');
    expect(byFormula.waters).toBe(0.5);
    expect(byFormula.hydrateMw).toBeCloseTo(byWaters.hydrateMw, 6);
  });

  it('should format monohydrate without coefficient 1 and parse it back', () => {
    const byWaters = hydrateConvert({ anhydrousFormula: 'MgSO4', waters: 1, massG: 1 });
    expect(byWaters.hydrateFormula).toBe('MgSO4·H2O');
    expect(byWaters.waters).toBe(1);

    const byFormula = hydrateConvert({ hydrateFormula: 'MgSO4·H2O', massG: 1 });
    expect(byFormula.anhydrousFormula).toBe('MgSO4');
    expect(byFormula.waters).toBe(1);
    expect(byFormula.hydrateMw).toBeCloseTo(byWaters.hydrateMw, 6);
  });

  it('should treat waters=0 and anhydrous hydrateFormula as a no-op with factor 1', () => {
    const r = hydrateConvert({ anhydrousFormula: 'NaCl', waters: 0, massG: 5 });
    expect(r.anhydrousFormula).toBe('NaCl');
    expect(r.hydrateFormula).toBe('NaCl');
    expect(r.waters).toBe(0);
    expect(r.factor).toBe(1);
    expect(r.hydrateMassG).toBe(5);
    expect(r.anhydrousMassG).toBe(5);
    expect(r.waterMassPct).toBe(0);
    expect(r.waterMassG).toBe(0);

    const noWater = hydrateConvert({ hydrateFormula: 'NaCl', massG: 5 });
    expect(noWater.anhydrousFormula).toBe('NaCl');
    expect(noWater.waters).toBe(0);
    expect(noWater.factor).toBe(1);
  });

  it('should reject invalid formulas, waters, and massG', () => {
    expect(() => hydrateConvert()).toThrow(expect.objectContaining({ code: 'formulaEmpty' }));
    expect(() => hydrateConvert({ massG: 1 })).toThrow(expect.objectContaining({ code: 'formulaEmpty' }));
    expect(() => hydrateConvert({ anhydrousFormula: 'Xx2O', waters: 2, massG: 1 })).toThrow(
      expect.objectContaining({ code: 'unknownElement' }),
    );
    expect(() => hydrateConvert({ hydrateFormula: '·5H2O', massG: 1 })).toThrow(
      expect.objectContaining({ code: 'formulaEmpty' }),
    );
    expect(() => hydrateConvert({ anhydrousFormula: 'MgCl2', waters: -1, massG: 1 })).toThrow(
      expect.objectContaining({ code: 'mustNotBeNegative' }),
    );
    expect(() => hydrateConvert({ anhydrousFormula: 'MgCl2', waters: Number.NaN, massG: 1 })).toThrow(
      expect.objectContaining({ code: 'mustBeFinite' }),
    );
    expect(() => hydrateConvert({ anhydrousFormula: 'MgCl2', waters: 6, massG: 0 })).toThrow(
      expect.objectContaining({ code: 'mustBePositive' }),
    );
    expect(() => hydrateConvert({ anhydrousFormula: 'MgCl2', waters: 6, massG: -2 })).toThrow(
      expect.objectContaining({ code: 'mustBePositive' }),
    );
    expect(() => hydrateConvert({ hydrateFormula: 'CuSO4·5H2O', massG: Number.POSITIVE_INFINITY })).toThrow(
      expect.objectContaining({ code: 'mustBeFinite' }),
    );
  });
});
