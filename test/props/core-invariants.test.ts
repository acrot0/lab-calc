/**
 * Property-based mathematical & physical invariant tests (fast-check).
 *
 * Exercises scientific invariants independently of the UI.
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';

import { formatFormulaNotation, parseFormula, molarMass, limitingReagent, balanceEquation, expandShorthand } from '../../src/core/formula';
import { crossoverTemperature, eutectic, liquidusAt } from '../../src/core/physical-electro';
import { pKaAt, weakAcidPhActivity } from '../../src/core/aqueous';
import { speciate, titrationCurve } from '../../src/core/equilibrium';
import { convert } from '../../src/core/units';
import { evaluate } from '../../src/core/expression';
import { grubbs, dixon } from '../../src/core/stats-dist';
import { evaluateWorkflow } from '../../src/core/bench';

const FC_OPTS = { numRuns: 40, seed: 42 } as const;

describe('Core Mathematical & Physical Invariants (P1–P13)', () => {
  // -------------------------------------------------------------------------
  // P1: Formula parsing & molar mass linearity / coordination / fractions / ions
  // -------------------------------------------------------------------------
  describe('P1: Formula parsing & molar mass conservation', () => {
    const simpleFormulas = fc.constantFrom(
      'NaCl', 'CuSO4', 'H2O', 'CaCO3', 'KMnO4', 'C6H12O6', 'NH4NO3', 'MgSO4', 'FeCl3',
    );

    it('satisfies hydrate molar-mass linearity M(A·nB) = M(A) + n·M(B)', () => {
      fc.assert(
        fc.property(
          simpleFormulas,
          simpleFormulas,
          fc.integer({ min: 1, max: 12 }),
          (a, b, n) => {
            const combined = molarMass(`${a}·${n}${b}`);
            const expected = molarMass(a) + n * molarMass(b);
            expect(combined).toBeCloseTo(expected, 6);
          },
        ),
        FC_OPTS,
      );
    });

    it('parses coordination brackets, fractional subscripts, and ionic charges', () => {
      // Coordination brackets: K4[Fe(CN)6] === K4FeC6N6
      expect(molarMass('K4[Fe(CN)6]')).toBeCloseTo(molarMass('K4FeC6N6'), 6);
      // Fractional subscripts: Fe0.95O === 0.95 * M(Fe) + M(O)
      const fe095o = molarMass('Fe0.95O');
      expect(fe095o).toBeCloseTo(0.95 * molarMass('Fe') + molarMass('O'), 4);
      // Ionic charge notation should preserve atomic composition
      const so4 = parseFormula('SO4^2-');
      const sEntry = so4.find((e: { element: string; count: number }) => e.element === 'S');
      const oEntry = so4.find((e: { element: string; count: number }) => e.element === 'O');
      expect(sEntry?.count).toBe(1);
      expect(oEntry?.count).toBe(4);
    });

    it('round-trips keyboard hydrates, fractional coefficients, and deuterated water', () => {
      fc.assert(fc.property(
        fc.constantFrom('CuSO4', 'CaSO4', 'Na2CO3', 'Fe0.5'),
        fc.constantFrom('H2O', 'D2O'),
        fc.integer({ min: 1, max: 80 }),
        fc.boolean(),
        (salt, water, numerator, fractional) => {
          const amount = fractional ? numerator / 10 : numerator;
          const number = String(amount);
          const centered = `${salt}·${number}${water}`;
          const keyboard = `${salt}.${number}${water}`;
          const displayed = formatFormulaNotation(keyboard);
          expect(displayed).toBe(centered);
          expect(formatFormulaNotation(displayed)).toBe(displayed);
          expect(parseFormula(displayed)).toEqual(parseFormula(keyboard));
          expect(molarMass(displayed)).toBeCloseTo(molarMass(salt) + amount * molarMass(water), 9);
        },
      ), FC_OPTS);
      expect(formatFormulaNotation('Fe0.95O')).toBe('Fe0.95O');
      expect(formatFormulaNotation('CaSO4•2.5D2O')).toBe('CaSO4·2.5D2O');
      expect(formatFormulaNotation('CuSO4..5H2O')).toBe('CuSO4..5H2O');
      expect(() => molarMass('CuSO4..5H2O')).toThrow();
    });
  });

  describe('Fixed-pH equilibrium conservation', () => {
    it('conserves both masters and reports the physical net charge near complete association', () => {
      fc.assert(fc.property(
        fc.integer({ min: -12, max: -1 }),
        fc.integer({ min: -2, max: 16 }),
        fc.integer({ min: 1, max: 50 }),
        (exponent, ph, imbalance) => {
          const metal = 10 ** exponent;
          const ligand = metal * (1 + imbalance * 1e-8);
          const out = speciate({
            ph,
            components: [{ id: 'M', charge: 1, total: metal }, { id: 'A', charge: -1, total: ligand }],
            complexes: [{ id: 'MA', metal: 'M', ligands: { A: 1 }, charge: 0, logK: 12 }],
          });
          expect(out.converged).toBe(true);
          expect(Number.isFinite(out.residual)).toBe(true);
          const bound = out.species.find((species) => species.id === 'MA')?.conc ?? 0;
          expect(Math.abs(out.free.M! + bound - metal) / metal).toBeLessThan(1e-7);
          expect(Math.abs(out.free.A! + bound - ligand) / ligand).toBeLessThan(1e-7);
          const hydrogen = 10 ** -ph;
          const hydroxide = 10 ** (ph - 14);
          const charge = hydrogen - hydroxide + metal - ligand;
          expect(Math.abs(out.chargeBalance - charge)).toBeLessThan(1e-7 * metal + 1e-12);
          const expectedI = (hydrogen + hydroxide + out.free.M! + out.free.A!) / 2;
          expect(Math.abs(out.ionicStrength - expectedI)).toBeLessThan(1e-12);
          expect(out.species.every((species) => Number.isFinite(species.conc) && species.conc > 0)).toBe(true);
        },
      ), FC_OPTS);
    });

    it('counts a dimer master as both the center and the ligand', () => {
      fc.assert(fc.property(fc.integer({ min: -6, max: -1 }), (exponent) => {
        const total = 10 ** exponent;
        const out = speciate({
          ph: 7,
          components: [{ id: 'M', charge: 1, total }],
          complexes: [{ id: 'M2', metal: 'M', ligands: { M: 1 }, charge: 2, logK: 6 }],
        });
        const dimer = out.species.find((species) => species.id === 'M2')!.conc;
        expect(out.converged).toBe(true);
        expect(Math.abs(out.free.M! + 2 * dimer - total) / total).toBeLessThan(1e-7);
        expect(Math.abs(out.chargeBalance - total) / total).toBeLessThan(1e-7);
      }), FC_OPTS);
    });
  });

  // -------------------------------------------------------------------------
  // P2: limitingReagent unit invariance (10 mg === 0.01 g === 1e-5 kg)
  // -------------------------------------------------------------------------
  describe('P2: limitingReagent mass-unit invariance', () => {
    it('gives identical extent, limiting species, and product mass for mg / g / kg', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 0.01, max: 50, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 0.01, max: 50, noNaN: true, noDefaultInfinity: true }),
          (mH2, mO2) => {
            const equation = 'H2 + O2 -> H2O';
            const inG = limitingReagent({
              equation,
              amounts: [
                { formula: 'H2', amount: mH2, unit: 'g' },
                { formula: 'O2', amount: mO2, unit: 'g' },
              ],
            });
            const inMg = limitingReagent({
              equation,
              amounts: [
                { formula: 'H2', amount: mH2 * 1000, unit: 'mg' },
                { formula: 'O2', amount: mO2 * 1000, unit: 'mg' },
              ],
            });
            const inKg = limitingReagent({
              equation,
              amounts: [
                { formula: 'H2', amount: mH2 / 1000, unit: 'kg' },
                { formula: 'O2', amount: mO2 / 1000, unit: 'kg' },
              ],
            });

            expect(inMg.limiting).toBe(inG.limiting);
            expect(inKg.limiting).toBe(inG.limiting);
            expect(inMg.extent).toBeCloseTo(inG.extent, 8);
            expect(inKg.extent).toBeCloseTo(inG.extent, 8);
            expect(inMg.products[0]!.massG).toBeCloseTo(inG.products[0]!.massG, 6);
            expect(inKg.products[0]!.massG).toBeCloseTo(inG.products[0]!.massG, 6);
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P3: crossoverTemperature(dH_kJ, dS_J) === (dH_kJ * 1000) / dS_J
  // -------------------------------------------------------------------------
  describe('P3: crossoverTemperature unit scaling (kJ/mol vs J/(mol·K))', () => {
    it('computes T_cross(K) = (deltaH_kJ * 1000) / deltaS_J', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 5, max: 300, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 10, max: 500, noNaN: true, noDefaultInfinity: true }),
          fc.boolean(),
          (absH, absS, negative) => {
            const deltaH = negative ? -absH : absH;
            const deltaS = negative ? -absS : absS;
            const res = crossoverTemperature({ deltaH, deltaS });
            const expectedK = (deltaH * 1000) / deltaS;
            expect(res.exists).toBe(true);
            expect(res.tempK).toBeCloseTo(expectedK, 6);
            expect(res.tempC).toBeCloseTo(expectedK - 273.15, 6);
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P4: pKaAt van 't Hoff sign monotonicity
  // -------------------------------------------------------------------------
  describe('P4: pKaAt van ’t Hoff temperature monotonicity', () => {
    it('decreases pKa with increasing T when deltaH > 0, and increases when deltaH < 0', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 1, max: 12, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 2, max: 80, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 0, max: 40, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 45, max: 90, noNaN: true, noDefaultInfinity: true }),
          (pKa25, posDeltaH, tLow, tHigh) => {
            // Endothermic ionization (deltaH > 0): higher T shifts equilibrium to ionized form -> lower pKa
            const pkaLow = pKaAt({ pKa25, deltaH: posDeltaH, tempC: tLow });
            const pkaHigh = pKaAt({ pKa25, deltaH: posDeltaH, tempC: tHigh });
            expect(pkaHigh).toBeLessThan(pkaLow);

            // Exothermic ionization (deltaH < 0): higher T increases pKa
            const exoLow = pKaAt({ pKa25, deltaH: -posDeltaH, tempC: tLow });
            const exoHigh = pKaAt({ pKa25, deltaH: -posDeltaH, tempC: tHigh });
            expect(exoHigh).toBeGreaterThan(exoLow);
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P5: weakAcidPhActivity ionic strength & Kw boundary
  // -------------------------------------------------------------------------
  describe('P5: weakAcidPhActivity charged-species ionic strength & Kw boundary', () => {
    it('includes charged acid species & counter-ion in auto-solved ionic strength', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 5, max: 10, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 0.01, max: 0.2, noNaN: true, noDefaultInfinity: true }),
          (pKa, conc) => {
            // e.g. NaH2PO4: HA^- (z = -1) with Na^+ counter-ion has I >= conc even before dissociation
            const res = weakAcidPhActivity({ pKa, conc, charge: -1 });
            expect(res.ionicStrength).toBeGreaterThanOrEqual(conc * 0.99);
          },
        ),
        FC_OPTS,
      );
    });

    it('respects Kw boundary: pH of ultra-dilute acid in water never exceeds 7', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 2, max: 10, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 1e-10, max: 1e-7, noNaN: true, noDefaultInfinity: true }),
          (pKa, conc) => {
            const res = weakAcidPhActivity({ pKa, conc, charge: 0 });
            expect(res.ph).toBeLessThanOrEqual(7.001);
            expect(res.ph).toBeGreaterThanOrEqual(0);
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P6: titrationCurve strict monotonicity & charge balance residual < 1e-9
  // -------------------------------------------------------------------------
  describe('P6: titrationCurve strict monotonicity & exact charge balance', () => {
    it('produces strictly increasing pH and satisfies charge balance < 1e-9 at every point', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 2, max: 9.5, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 0.01, max: 0.5, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 10, max: 100, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 0.02, max: 0.5, noNaN: true, noDefaultInfinity: true }),
          (pKa, conc, volumeMl, titrantConc) => {
            const rows = titrationCurve({ pKa, conc, volumeMl, titrantConc, points: 40 });
            expect(rows.length).toBe(40);

            const ka = 10 ** -pKa;
            const kw = 1e-14;

            for (let i = 0; i < rows.length; i++) {
              const row = rows[i]!;
              if (i > 0) {
                expect(row.ph).toBeGreaterThan(rows[i - 1]!.ph);
              }
              const vTot = volumeMl + row.volumeMl;
              const cAcid = (conc * volumeMl) / vTot;
              const cBase = (titrantConc * row.volumeMl) / vTot;
              const h = 10 ** -row.ph;
              const oh = kw / h;
              const alpha1 = ka / (h + ka);
              const residual = Math.abs(h + cBase - oh - cAcid * alpha1);
              expect(residual).toBeLessThan(1e-9);
            }
          },
        ),
        { numRuns: 30, seed: 42 },
      );
    });
  });

  // -------------------------------------------------------------------------
  // P7: units.convert round-trip including temperature aliases
  // -------------------------------------------------------------------------
  describe('P7: units.convert round-trip & temperature aliases', () => {
    const unitPairs = fc.constantFrom(
      ['g', 'mg'],
      ['g', 'kg'],
      ['L', 'mL'],
      ['mL', 'uL'],
      ['M', 'mM'],
      ['atm', 'kPa'],
      ['kJ', 'cal'],
      ['s', 'min'],
      ['C', 'K'],
      ['C', 'F'],
    );

    it('round-trips convert(convert(x, a, b), b, a) ≈ x across physical dimensions', () => {
      fc.assert(
        fc.property(
          unitPairs,
          fc.double({ min: 0.01, max: 1e4, noNaN: true, noDefaultInfinity: true }),
          ([a, b], x) => {
            const back = convert(convert(x, a, b), b, a);
            expect(back).toBeCloseTo(x, 6);
          },
        ),
        FC_OPTS,
      );
    });

    it('accepts temperature aliases °C, degC, °F, K cleanly', () => {
      fc.assert(
        fc.property(
          fc.double({ min: -50, max: 200, noNaN: true, noDefaultInfinity: true }),
          (tempC) => {
            const kFromSymbol = convert(tempC, '°C', 'K');
            const kFromDegC = convert(tempC, 'degC', 'K');
            const fFromSymbol = convert(tempC, '°C', '°F');
            const backToC = convert(fFromSymbol, '°F', '°C');
            expect(kFromSymbol).toBeCloseTo(tempC + 273.15, 6);
            expect(kFromDegC).toBeCloseTo(tempC + 273.15, 6);
            expect(backToC).toBeCloseTo(tempC, 6);
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P8: expression.evaluate dimensionless ratio scale & ans unit preservation
  // -------------------------------------------------------------------------
  describe('P8: expression.evaluate ratio scale & ans unit-scale preservation', () => {
    it('evaluates dimensionless ratios in SI before log10: log10(1 km / 1 m) === 3', () => {
      expect(evaluate('log10(1 km / 1 m)').value).toBeCloseTo(3, 8);
      fc.assert(
        fc.property(
          fc.double({ min: 0.1, max: 100, noNaN: true, noDefaultInfinity: true }),
          (k) => {
            const res = evaluate(`log10(${k} km / 1 m)`);
            expect(res.value).toBeCloseTo(Math.log10(k * 1000), 6);
          },
        ),
        FC_OPTS,
      );
    });

    it('preserves ans unit scale across chained expressions: (5 g + 5 g) then ans + 1 kg === 1010 g', () => {
      const first = evaluate('5 g + 5 g');
      expect(first.value).toBeCloseTo(10, 8);
      expect(first.unit).toBe('g');

      const second = evaluate('ans + 1 kg', { ans: first });
      expect(second.unit).toBe('g');
      expect(second.value).toBeCloseTo(1010, 6);
    });
  });

  // -------------------------------------------------------------------------
  // P9: balanceEquation exact atom & charge conservation
  // -------------------------------------------------------------------------
  describe('P9: balanceEquation atom & charge conservation', () => {
    const molecularReactions = fc.constantFrom(
      'H2 + O2 -> H2O',
      'Fe + O2 -> Fe2O3',
      'C3H8 + O2 -> CO2 + H2O',
      'KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2',
      'Al + H2SO4 -> Al2(SO4)3 + H2',
      'NH3 + O2 -> NO + H2O',
      'Cu + HNO3 -> Cu(NO3)2 + NO + H2O',
    );

    it('conserves every element with positive integer coefficients', () => {
      fc.assert(
        fc.property(molecularReactions, (equation) => {
          const res = balanceEquation({ equation });
          for (const s of [...res.reactants, ...res.products]) {
            expect(Number.isInteger(s.coefficient)).toBe(true);
            expect(s.coefficient).toBeGreaterThan(0);
          }
          for (const row of res.balanced) {
            expect(row.left).toBe(row.right);
            expect(row.left).toBeGreaterThan(0);
          }
        }),
        { numRuns: 30, seed: 42 },
      );
    });

    it('balances ionic redox equations conserving both atoms and net charge', () => {
      const res = balanceEquation({
        equation: 'Fe^2+ + MnO4^- + H^+ -> Fe^3+ + Mn^2+ + H2O',
      });
      const coeff = (f: string) =>
        [...res.reactants, ...res.products].find((s: { formula: string }) => s.formula === f)?.coefficient ?? 0;

      // Exact stoichiometry: 5 Fe^2+ + 1 MnO4^- + 8 H^+ -> 5 Fe^3+ + 1 Mn^2+ + 4 H2O
      const leftCharge = 2 * coeff('Fe^2+') - 1 * coeff('MnO4^-') + 1 * coeff('H^+');
      const rightCharge = 3 * coeff('Fe^3+') + 2 * coeff('Mn^2+');
      expect(leftCharge).toBe(rightCharge);
      for (const row of res.balanced) {
        expect(row.left).toBe(row.right);
      }
    });
  });

  // -------------------------------------------------------------------------
  // P10: stats.grubbs & stats.dixon one-tailed polarity
  // -------------------------------------------------------------------------
  describe('P10: stats.grubbs & stats.dixon one-tailed polarity', () => {
    it('tail="high" never flags a low extreme, and tail="low" never flags a high extreme', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 10, max: 50, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 50, max: 500, noNaN: true, noDefaultInfinity: true }),
          (center, shift) => {
            const cluster = [center - 0.2, center - 0.1, center, center + 0.1, center + 0.2];
            const lowOutlierSet = [center - shift, ...cluster];
            const highOutlierSet = [...cluster, center + shift];

            // Grubbs one-tailed polarity
            const gHighOnLow = grubbs(lowOutlierSet, { alpha: 0.05, tail: 'high' });
            expect(gHighOnLow.isOutlier).toBe(false);

            const gLowOnHigh = grubbs(highOutlierSet, { alpha: 0.05, tail: 'low' });
            expect(gLowOnHigh.isOutlier).toBe(false);

            // Dixon one-tailed polarity
            const dHighOnLow = dixon(lowOutlierSet, { alpha: 0.05, tail: 'high' });
            expect(dHighOnLow.isOutlier).toBe(false);

            const dLowOnHigh = dixon(highOutlierSet, { alpha: 0.05, tail: 'low' });
            expect(dLowOnHigh.isOutlier).toBe(false);
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P11: physical.eutectic & liquidusAt endpoint conservation
  // -------------------------------------------------------------------------
  describe('P11: physical.eutectic liquidus endpoints', () => {
    it('satisfies liquidus(xA=0) === Tm_B and liquidus(xA=1) === Tm_A in both liquidusAt and eutectic.curve', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 20, max: 250, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 20, max: 250, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 5, max: 40, noNaN: true, noDefaultInfinity: true }),
          fc.double({ min: 5, max: 40, noNaN: true, noDefaultInfinity: true }),
          (meltA, meltB, fusA, fusB) => {
            fc.pre(Math.abs(meltA - meltB) >= 5);
            const a = { label: 'A', meltingC: meltA, fusionKJ: fusA };
            const b = { label: 'B', meltingC: meltB, fusionKJ: fusB };
            const tmA = meltA + 273.15;
            const tmB = meltB + 273.15;

            expect(liquidusAt({ a, b, xA: 0 }).tempK).toBeCloseTo(tmB, 6);
            expect(liquidusAt({ a, b, xA: 1 }).tempK).toBeCloseTo(tmA, 6);

            const eut = eutectic({ a, b });
            if (eut.exists && Array.isArray(eut.curve) && eut.curve.length >= 2) {
              expect(eut.curve[0]!.liquidus).toBeCloseTo(tmB, 6);
              expect(eut.curve[eut.curve.length - 1]!.liquidus).toBeCloseTo(tmA, 6);
            }
          },
        ),
        FC_OPTS,
      );
    });
  });

  // -------------------------------------------------------------------------
  // P12: workflow.evaluateWorkflow cycle detection & duplicate step id rejection
  // -------------------------------------------------------------------------
  describe('P12: workflow.evaluateWorkflow DAG cycle & duplicate-ID rejection', () => {
    it('rejects cyclic workflows (a <-> b) and never reports ok: true', () => {
      const cyclicSteps = [
        {
          id: 'step-a',
          type: 'dilute',
          inputs: { stockConc: 1, targetConc: 0.1, targetVolumeMl: 10 },
          links: [{ targetField: 'stockConc', sourceStepId: 'step-b', sourceField: 'targetConc' }],
        },
        {
          id: 'step-b',
          type: 'dilute',
          inputs: { stockConc: 0.1, targetConc: 0.01, targetVolumeMl: 10 },
          links: [{ targetField: 'stockConc', sourceStepId: 'step-a', sourceField: 'targetConc' }],
        },
      ];

      let threw = false;
      let res: { ok?: boolean } | null = null;
      try {
        res = evaluateWorkflow(cyclicSteps);
      } catch {
        threw = true;
      }
      expect(threw || res?.ok === false).toBe(true);
    });

    it('rejects duplicate step IDs and never reports ok: true', () => {
      fc.assert(
        fc.property(
          fc.stringMatching(/^[a-z][a-z0-9-]{1,10}$/),
          (dupId) => {
            const dupSteps = [
              { id: dupId, type: 'weigh', inputs: { formula: 'NaCl', molarity: 0.1, volumeMl: 100 }, links: [] },
              { id: dupId, type: 'weigh', inputs: { formula: 'KCl', molarity: 0.2, volumeMl: 50 }, links: [] },
            ];
            let threw = false;
            let res: { ok?: boolean } | null = null;
            try {
              res = evaluateWorkflow(dupSteps);
            } catch {
              threw = true;
            }
            expect(threw || res?.ok === false).toBe(true);
          },
        ),
        { numRuns: 30, seed: 42 },
      );
    });
  });

  // -------------------------------------------------------------------------
  // P13: shorthand.expandShorthand element-boundary safety
  // -------------------------------------------------------------------------
  describe('P13: shorthand.expandShorthand element-boundary safety', () => {
    it('preserves multi-letter metal symbols in SnBu4, TiPr4, PtBu3', () => {
      expect(expandShorthand('SnBu4').formula.startsWith('Sn')).toBe(true);
      expect(expandShorthand('TiPr4').formula.startsWith('Ti')).toBe(true);
      expect(expandShorthand('PtBu3').formula.startsWith('Pt')).toBe(true);

      fc.assert(
        fc.property(
          fc.constantFrom(
            { metal: 'Sn', ligand: 'Bu' },
            { metal: 'Ti', ligand: 'Pr' },
            { metal: 'Pt', ligand: 'Bu' },
          ),
          fc.integer({ min: 1, max: 6 }),
          ({ metal, ligand }, n) => {
            const expanded = expandShorthand(`${metal}${ligand}${n}`).formula;
            expect(expanded.startsWith(metal)).toBe(true);
          },
        ),
        { numRuns: 30, seed: 42 },
      );
    });
  });
});
