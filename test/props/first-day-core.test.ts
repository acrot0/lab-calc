import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dilution } from '../../src/core/aqueous';
import { ALL_PIPETTE_IDS, normalizeActivePipettes } from '../../src/core/bench';
import { arrayMinMax } from '../../src/core/branded';
import { ELEMENTS, elementBySymbol, gridPosition } from '../../src/core/elements';
import { speciationCurve } from '../../src/core/equilibrium';
import { requireFinite } from '../../src/core/errors';
import { evaluate } from '../../src/core/expression';
import { molarMass } from '../../src/core/formula';
import * as core from '../../src/core/index';
import { fitMichaelisMenten } from '../../src/core/kinetics';
import { brentRoot } from '../../src/core/linalg-opt';
import { centrifuge } from '../../src/core/molbio';
import { nernst } from '../../src/core/physical-electro';
import { fitFourPL } from '../../src/core/spectro-calib';
import { describe as summarize } from '../../src/core/stats-dist';
import { productUncertainty } from '../../src/core/uncertainty';
import { convert } from '../../src/core/units';

const runs = { numRuns: 32 };
const positive = fc.integer({ min: 1, max: 1000 });
const signed = fc.integer({ min: -1000, max: 1000 });

describe('First-day scientific core properties', () => {
  it('aqueous: dilution conserves solute and volume, including zero and stock concentration', () => {
    fc.assert(fc.property(positive, positive, fc.integer({ min: 0, max: 100 }), (stockConc, targetVolumeMl, percent) => {
      const targetConc = stockConc * percent / 100;
      const { stockVolumeMl, diluentVolumeMl } = dilution({ stockConc, targetConc, targetVolumeMl });
      expect(stockVolumeMl + diluentVolumeMl).toBeCloseTo(targetVolumeMl, 10);
      expect(stockConc * stockVolumeMl).toBeCloseTo(targetConc * targetVolumeMl, 8);
      expect(diluentVolumeMl).toBeGreaterThanOrEqual(0);
    }), { ...runs, examples: [[1000, 1000, 0], [1000, 1000, 100]] });
  });

  it('bench: old pipette preferences normalize to a stable nonempty set of valid IDs', () => {
    const ids = fc.array(fc.oneof(fc.constantFrom('P10', 'P20', 'P200', 'P1000'), fc.string()));
    fc.assert(fc.property(ids, (input) => {
      const active = normalizeActivePipettes(input);
      expect(active.length).toBeGreaterThan(0);
      expect(active.every((id) => ALL_PIPETTE_IDS.includes(id))).toBe(true);
      expect(new Set(active).size).toBe(active.length);
      expect(normalizeActivePipettes(active)).toEqual(active);
    }), { ...runs, examples: [[[]], [['P20', 'P20', 'unknown']]] });
  });

  it('branded: typed-array extrema agree with numerical sorting', () => {
    fc.assert(fc.property(fc.array(signed, { minLength: 1, maxLength: 128 }), (input) => {
      const sorted = input.slice().sort((a, b) => a - b);
      expect(arrayMinMax(Float64Array.from(input))).toEqual({ min: sorted[0], max: sorted.at(-1) });
    }), runs);
  });

  it('elements: every atomic number round-trips to its symbol and a distinct grid position', () => {
    const positions = new Set(ELEMENTS.map(({ symbol }) => JSON.stringify(gridPosition(symbol))));
    expect(positions.size).toBe(118);
    fc.assert(fc.property(fc.integer({ min: 1, max: 118 }), (z) => {
      const element = ELEMENTS[z - 1]!;
      expect(elementBySymbol(element.symbol)).toBe(element);
      const position = gridPosition(element.symbol);
      expect(position?.col).toBeGreaterThanOrEqual(1);
      expect(position?.col).toBeLessThanOrEqual(18);
      expect(position?.row).toBeGreaterThanOrEqual(1);
      expect(position?.row).toBeLessThanOrEqual(10);
    }), { ...runs, examples: [[1], [57], [89], [118]] });
  });

  it('equilibrium: monoprotic distributions sum to one and intersect at pKa', () => {
    fc.assert(fc.property(fc.integer({ min: 20, max: 120 }), (tenths) => {
      const pKa = tenths / 10;
      const { points } = speciationCurve({ pKa, phMin: pKa - 2, phMax: pKa + 2, points: 5 });
      for (const { fractions } of points) {
        expect(fractions[0]! + fractions[1]!).toBeCloseTo(1, 12);
      }
      expect(points[0]!.fractions[0]).toBeGreaterThan(0.98);
      expect(points[2]!.fractions[0]).toBeCloseTo(0.5, 12);
      expect(points[4]!.fractions[1]).toBeGreaterThan(0.98);
    }), runs);
  });

  it('errors: finite-number validation rejects numeric text and non-finite values', () => {
    fc.assert(fc.property(signed, (value) => {
      expect(() => requireFinite(value, 'measurement')).not.toThrow();
      expect(() => requireFinite(String(value), 'measurement')).toThrow();
    }), runs);
    for (const value of [Infinity, -Infinity, NaN]) {
      expect(() => requireFinite(value, 'measurement')).toThrow();
    }
  });

  it('expression: signed integer expressions obey distributivity', () => {
    fc.assert(fc.property(signed, signed, signed, (a, b, c) => {
      expect(evaluate(`(${a}) * ((${b}) + (${c}))`).value).toBeCloseTo(a * b + a * c, 12);
    }), runs);
  });

  it('formula: middle-dot hydrates conserve each water contribution', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 20 }), (waters) => {
      expect(molarMass(`CuSO4·${waters}H2O`)).toBeCloseTo(molarMass('CuSO4') + waters * molarMass('H2O'), 10);
    }), runs);
  });

  it('index: the public core barrel preserves implementation and unit semantics', () => {
    expect(core.molarMass).toBe(molarMass);
    expect(core.convert).toBe(convert);
    fc.assert(fc.property(positive, (massG) => {
      expect(core.convert(massG, 'g', 'kg', 'mass')).toBeCloseTo(massG / 1000, 13);
    }), runs);
  });

  it('kinetics: exact Michaelis–Menten datasets recover both positive parameters', () => {
    fc.assert(fc.property(positive, positive, (a, b) => {
      const vmax = a / 10;
      const km = b / 10;
      const fit = fitMichaelisMenten([0.08, 0.2, 0.4, 0.7, 1, 2, 4, 8, 15].map((factor) => {
        const s = km * factor;
        return { s, v: vmax * s / (km + s) };
      }));
      expect(fit.vmax / vmax).toBeCloseTo(1, 6);
      expect(fit.km / km).toBeCloseTo(1, 6);
    }), runs);
  });

  it('linalg-opt: Brent finds a known nonlinear root with either bracket ordering', () => {
    fc.assert(fc.property(positive, (value) => {
      const root = value / 10;
      const residual = (x: number) => x * x - root * root;
      expect(brentRoot(residual, 0, root + 1)).toBeCloseTo(root, 9);
      expect(brentRoot(residual, root + 1, 0)).toBeCloseTo(root, 9);
    }), runs);
  });

  it('molbio: the RCF conversion is reversible and quadratic in rotor speed', () => {
    fc.assert(fc.property(positive, positive, (radius, rpm) => {
      const rcf = centrifuge(rpm, radius / 10).rcf;
      expect(centrifuge(rcf, radius / 10, 'rcf').rpm).toBeCloseTo(rpm, 9);
      expect(centrifuge(2 * rpm, radius / 10).rcf / rcf).toBeCloseTo(4, 12);
    }), runs);
  });

  it('physical-electro: the Nernst potential crosses E0 at unit reaction quotient', () => {
    fc.assert(fc.property(signed, positive, positive, (bias, electrons, exponent) => {
      const e0 = bias / 1000;
      const n = (electrons % 12) + 1;
      const q = 10 ** (exponent / 100);
      const below = nernst({ e0, n, q: 1 / q }).e;
      const above = nernst({ e0, n, q }).e;
      expect(nernst({ e0, n, q: 1 }).e).toBe(e0);
      expect(below).toBeGreaterThan(e0);
      expect(above).toBeLessThan(e0);
      expect((below + above) / 2).toBeCloseTo(e0, 12);
    }), runs);
  });

  it('spectro-calib: exact 4PL curves recover the midpoint for both response polarities', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 80 }), fc.boolean(), (center, descending) => {
      const ec50 = center / 4;
      const hill = descending ? -1.3 : 1.1;
      const points = [0.04, 0.12, 0.3, 0.7, 1, 2, 4, 10, 25].map((factor) => {
        const x = ec50 * factor;
        return { x, y: 0.12 + 2.4 / (1 + (ec50 / x) ** hill) };
      });
      const fit = fitFourPL(points);
      expect(fit.ec50 / ec50).toBeCloseTo(1, 4);
      expect(fit.hillSlope).toBeCloseTo(hill, 4);
    }), runs);
  });

  it('stats-dist: translating a sample shifts mean and median but preserves spread', () => {
    fc.assert(fc.property(fc.array(signed, { minLength: 2 }), signed, (sample, shift) => {
      const a = summarize(sample);
      const b = summarize(sample.map((x) => x + shift));
      expect(b.mean).toBeCloseTo(a.mean + shift, 10);
      expect(b.median).toBe(a.median + shift);
      expect(b.sd).toBeCloseTo(a.sd!, 10);
      expect(b.range).toBe(a.range);
    }), runs);
  });

  it('uncertainty: independent product terms agree with analytic and finite-difference derivatives', () => {
    fc.assert(fc.property(positive, positive, positive, positive, (a, b, c, d) => {
      const uncA = c / 1000;
      const uncB = d / 1000;
      const result = productUncertainty([{ value: a, unc: uncA }, { value: b, unc: uncB }]);
      expect(result.value).toBe(a * b);
      expect(result.unc).toBeCloseTo(Math.hypot(b * uncA, a * uncB), 9);
      // The power-of-two increment is exactly representable for the sampled integers.
      const step = 1 / 1024;
      const dx = ((a + step) * b - (a - step) * b) / (2 * step);
      const dy = (a * (b + step) - a * (b - step)) / (2 * step);
      expect(result.unc).toBeCloseTo(Math.hypot(dx * uncA, dy * uncB), 9);
    }), runs);
  });

  it('units: volume conversions compose through an intermediate unit', () => {
    fc.assert(fc.property(signed, (value) => {
      const intermediate = convert(value, 'L', 'mL', 'volume');
      expect(convert(intermediate, 'mL', 'µL', 'volume')).toBeCloseTo(convert(value, 'L', 'µL', 'volume'), 5);
    }), runs);
  });
});
