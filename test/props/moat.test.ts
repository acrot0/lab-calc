import fc from 'fast-check';
import { expect, it } from 'vitest';
import { molarityFromNormality, normality } from '../../src/core/aqueous';
import { centrifuge } from '../../src/core/molbio';
import { scaleBenchRecipe, type BenchRecipe } from '../../src/core/recipes';

const mixture: BenchRecipe = { name: 'Reference', components: [
  { name: 'sodium chloride', basis: 'molar', formula: 'NaCl', value: 0.1 },
  { name: 'solid', basis: 'mass', value: 2 },
  { name: 'second solid', basis: 'wv', value: 0.5 },
  { name: 'diluted stock', basis: 'stock', stock: 2, value: 0.2 },
  { name: 'other liquid', basis: 'vv', value: 3 },
] };

it('keeps every recipe component homogeneous and non-negative when the final volume changes', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 5000 }), fc.integer({ min: 1, max: 30 }), (volume, factor) => {
    const original = scaleBenchRecipe(mixture, volume);
    const scaled = scaleBenchRecipe(mixture, volume * factor);
    expect(scaled.exceedsVolume).toBe(false);
    expect(scaled.solventMl).toBeCloseTo((original.solventMl ?? 0) * factor, 7);
    scaled.components.forEach(({ amount }, index) => {
      expect(Number.isFinite(amount) && amount >= 0).toBe(true);
      expect(amount).toBeCloseTo(original.components[index]!.amount * factor, 7);
    });
  }));
  const [salt, ...other] = scaleBenchRecipe(mixture, 2500).components;
  expect(salt!.amount).toBeCloseTo(14.61, 2);
  expect(other.map(({ amount }) => amount)).toEqual([5, 12.5, 250, 75]);
});

it('flags combined liquids over the final volume and protects against invalid or overflowing inputs', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 10000 }), fc.integer({ min: 1, max: 95 }), (target, percent) => {
    const derived: BenchRecipe = { name: 'Over volume', components: [
      { name: 'A', basis: 'vv', value: 100 - percent }, { name: 'B', basis: 'vv', value: percent + 1 },
    ] };
    expect(scaleBenchRecipe(derived, target)).toMatchObject({ exceedsVolume: true, solventMl: null });
    derived.components[1]!.value = percent;
    expect(scaleBenchRecipe(derived, target).exceedsVolume).toBe(false);
  }));
  expect(() => scaleBenchRecipe(mixture, 0)).toThrow();
  expect(() => scaleBenchRecipe({ name: 'Overflow', components: [{ name: 'Solid', basis: 'mass', value: 1e300 }] }, 1e300)).toThrow();
});

it('round-trips RPM and RCF across rotor radii and normality and molarity across equivalence factors', () => {
  fc.assert(fc.property(fc.integer({ min: 1, max: 150000 }), fc.integer({ min: 1, max: 50 }), (rpm, radius) => {
    expect(centrifuge(centrifuge(rpm, radius).rcf, radius, 'rcf').rpm).toBeCloseTo(rpm, 8);
  }));
  fc.assert(fc.property(fc.nat(100000), fc.integer({ min: 1, max: 20 }), (amount, n) => {
    const concentration = amount / 100;
    expect(molarityFromNormality({ normality: normality({ molarity: concentration, n }), n })).toBeCloseTo(concentration, 10);
  }));
  expect(() => centrifuge(1e300, 30)).toThrow();
  expect(() => molarityFromNormality({ normality: 1, n: 0 })).toThrow();
});
