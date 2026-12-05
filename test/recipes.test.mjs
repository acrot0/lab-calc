import { describe, it, expect } from 'vitest';
import {
  STANDARD_RECIPES,
  CUSTOM_RECIPES_KEY,
  scaleRecipe,
  loadCustomRecipes,
  addCustomRecipe,
  removeCustomRecipe,
} from '../src/calc/recipes.mjs';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe('STANDARD_RECIPES', () => {
  it('should expose all 10 verified standard recipes with required metadata', () => {
    expect(STANDARD_RECIPES).toHaveLength(10);
    const ids = STANDARD_RECIPES.map((r) => r.id);
    expect(ids).toEqual([
      'pbs_1x',
      'pbs_10x',
      'tae_50x',
      'tbe_5x',
      'lb_miller',
      'lb_agar',
      'ripa_1x',
      'tris_1m',
      'sds_page_10x',
      'te_1x',
    ]);

    for (const recipe of STANDARD_RECIPES) {
      expect(typeof recipe.nameKey).toBe('string');
      expect(typeof recipe.category).toBe('string');
      expect(typeof recipe.ph).toBe('number');
      expect(typeof recipe.citation).toBe('string');
      expect(typeof recipe.notesKey).toBe('string');
      expect(Array.isArray(recipe.ingredients)).toBe(true);
      expect(recipe.ingredients.length).toBeGreaterThan(0);
      for (const ing of recipe.ingredients) {
        expect(typeof ing.name).toBe('string');
        expect(ing.amountPerL).toBeGreaterThan(0);
        expect(['g', 'mL']).toContain(ing.unit);
      }
    }
  });

  it('should match CSH / Sambrook & Russell amounts for every standard recipe', () => {
    const byId = Object.fromEntries(STANDARD_RECIPES.map((r) => [r.id, r]));

    expect(byId.pbs_1x.ph).toBe(7.4);
    expect(byId.pbs_1x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['NaCl', 8.0, 'g'],
      ['KCl', 0.2, 'g'],
      ['Na2HPO4', 1.44, 'g'],
      ['KH2PO4', 0.24, 'g'],
    ]);

    expect(byId.pbs_10x.ph).toBe(7.4);
    expect(byId.pbs_10x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['NaCl', 80.0, 'g'],
      ['KCl', 2.0, 'g'],
      ['Na2HPO4', 14.4, 'g'],
      ['KH2PO4', 2.4, 'g'],
    ]);

    expect(byId.tae_50x.ph).toBe(8.3);
    expect(byId.tae_50x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['Tris base', 242.0, 'g'],
      ['Glacial acetic acid', 57.1, 'mL'],
      ['0.5 M EDTA (pH 8.0)', 100.0, 'mL'],
    ]);

    expect(byId.tbe_5x.ph).toBe(8.3);
    expect(byId.tbe_5x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['Tris base', 54.0, 'g'],
      ['Boric acid', 27.5, 'g'],
      ['0.5 M EDTA (pH 8.0)', 20.0, 'mL'],
    ]);

    expect(byId.lb_miller.ph).toBe(7.0);
    expect(byId.lb_miller.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['Tryptone', 10.0, 'g'],
      ['Yeast extract', 5.0, 'g'],
      ['NaCl', 10.0, 'g'],
    ]);

    expect(byId.lb_agar.ph).toBe(7.0);
    expect(byId.lb_agar.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['Tryptone', 10.0, 'g'],
      ['Yeast extract', 5.0, 'g'],
      ['NaCl', 10.0, 'g'],
      ['Agar', 15.0, 'g'],
    ]);

    expect(byId.ripa_1x.ph).toBe(7.4);
    expect(byId.ripa_1x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['1 M Tris-HCl (pH 7.4)', 50.0, 'mL'],
      ['NaCl', 8.766, 'g'],
      ['NP-40 / IGEPAL CA-630', 10.0, 'mL'],
      ['Sodium deoxycholate', 5.0, 'g'],
      ['SDS', 1.0, 'g'],
    ]);

    expect(byId.tris_1m.ph).toBe(8.0);
    expect(byId.tris_1m.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['Tris base', 121.14, 'g'],
      ['Concentrated HCl', 42.0, 'mL'],
    ]);
    expect(byId.tris_1m.ingredients[1].note).toContain('42 mL');

    expect(byId.sds_page_10x.ph).toBe(8.3);
    expect(byId.sds_page_10x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['Tris base', 30.2, 'g'],
      ['Glycine', 144.0, 'g'],
      ['SDS', 10.0, 'g'],
    ]);

    expect(byId.te_1x.ph).toBe(8.0);
    expect(byId.te_1x.ingredients.map((i) => [i.name, i.amountPerL, i.unit])).toEqual([
      ['1 M Tris-HCl (pH 8.0)', 10.0, 'mL'],
      ['0.5 M EDTA (pH 8.0)', 2.0, 'mL'],
    ]);
  });
});

describe('scaleRecipe', () => {
  const pbs1x = STANDARD_RECIPES.find((r) => r.id === 'pbs_1x');

  it('should scale ingredients accurately for 500 mL, 250 mL, and 2000 mL', () => {
    const half = scaleRecipe(pbs1x, 500);
    expect(half.id).toBe('pbs_1x');
    expect(half.name).toBeNull();
    expect(half.nameKey).toBe(pbs1x.nameKey);
    expect(half.targetVolumeMl).toBe(500);
    expect(half.factor).toBeCloseTo(0.5, 8);
    expect(half.ph).toBe(7.4);
    expect(half.citation).toBe(pbs1x.citation);
    expect(half.notesKey).toBe(pbs1x.notesKey);
    expect(half.notes).toBeNull();
    expect(half.ingredients[0].scaledAmount).toBeCloseTo(4.0, 8);
    expect(half.ingredients[1].scaledAmount).toBeCloseTo(0.1, 8);
    expect(half.ingredients[2].scaledAmount).toBeCloseTo(0.72, 8);
    expect(half.ingredients[3].scaledAmount).toBeCloseTo(0.12, 8);

    const quarter = scaleRecipe(pbs1x, 250);
    expect(quarter.factor).toBeCloseTo(0.25, 8);
    expect(quarter.ingredients[0].scaledAmount).toBeCloseTo(2.0, 8);
    expect(quarter.ingredients[2].scaledAmount).toBeCloseTo(0.36, 8);

    const double = scaleRecipe(pbs1x, 2000);
    expect(double.factor).toBeCloseTo(2.0, 8);
    expect(double.ingredients[0].scaledAmount).toBeCloseTo(16.0, 8);
    expect(double.ingredients[3].scaledAmount).toBeCloseTo(0.48, 8);
  });

  it('should reject invalid or non-positive target volumes and invalid recipes', () => {
    expect(() => scaleRecipe(pbs1x, 0)).toThrow();
    expect(() => scaleRecipe(pbs1x, -100)).toThrow();
    expect(() => scaleRecipe(pbs1x, Number.NaN)).toThrow();
    expect(() => scaleRecipe(pbs1x, Number.POSITIVE_INFINITY)).toThrow();
    expect(() => scaleRecipe(pbs1x, '500')).toThrow();
    expect(() => scaleRecipe(null, 500)).toThrow();
    expect(() => scaleRecipe({}, 500)).toThrow();
  });
});

describe('custom recipe persistence', () => {
  it('should use the versioned storage key and handle empty or corrupt storage safely', () => {
    expect(CUSTOM_RECIPES_KEY).toBe('labcalc.customRecipes.v1');
    expect(loadCustomRecipes(createMemoryStorage())).toEqual([]);
    expect(loadCustomRecipes(createMemoryStorage({ [CUSTOM_RECIPES_KEY]: '{broken' }))).toEqual([]);
    expect(loadCustomRecipes(createMemoryStorage({ [CUSTOM_RECIPES_KEY]: '{"not":"array"}' }))).toEqual([]);
    expect(
      loadCustomRecipes(
        createMemoryStorage({
          [CUSTOM_RECIPES_KEY]: JSON.stringify([{ id: 'x', name: '', ingredients: [] }]),
        }),
      ),
    ).toEqual([]);
  });

  it('should fall back gracefully in Node without DOM localStorage', () => {
    const created = addCustomRecipe({
      name: 'Node Fallback Buffer',
      ingredients: [{ name: 'HEPES', amountPerL: 23.83, unit: 'g' }],
    });
    expect(created.id).toMatch(/^custom-/);
    expect(loadCustomRecipes().some((r) => r.id === created.id)).toBe(true);
    const after = removeCustomRecipe(created.id);
    expect(after.some((r) => r.id === created.id)).toBe(false);
  });

  it('should create, load, scale, and remove custom recipes', () => {
    const store = createMemoryStorage();
    const added = addCustomRecipe(
      {
        name: '  HEPES Wash  ',
        ph: 7.5,
        notes: 'Filter sterilize',
        ingredients: [
          { name: 'HEPES', formula: 'C8H18N2O4S', amountPerL: 5.96, unit: 'g' },
          { name: 'NaCl', amountPerL: 8.77, unit: 'g', note: '150 mM' },
        ],
      },
      store,
    );

    expect(added.id).toMatch(/^custom-/);
    expect(added.name).toBe('HEPES Wash');
    expect(added.ph).toBe(7.5);
    expect(added.notes).toBe('Filter sterilize');

    const loaded = loadCustomRecipes(store);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toEqual(added);

    const scaled = scaleRecipe(loaded[0], 250);
    expect(scaled.name).toBe('HEPES Wash');
    expect(scaled.nameKey).toBeNull();
    expect(scaled.notes).toBe('Filter sterilize');
    expect(scaled.ingredients[0].scaledAmount).toBeCloseTo(1.49, 8);

    const second = addCustomRecipe(
      {
        name: '1 M MgCl2',
        ingredients: [{ name: 'MgCl2·6H2O', amountPerL: 203.3, unit: 'g' }],
      },
      store,
    );
    expect(second.id).not.toBe(added.id);
    expect(loadCustomRecipes(store)).toHaveLength(2);

    const remaining = removeCustomRecipe(added.id, store);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(second.id);
    expect(loadCustomRecipes(store)).toEqual(remaining);
  });

  it('should reject invalid custom recipes', () => {
    const store = createMemoryStorage();
    expect(() => addCustomRecipe(null, store)).toThrow();
    expect(() => addCustomRecipe({ name: '   ', ingredients: [{ name: 'NaCl', amountPerL: 1, unit: 'g' }] }, store)).toThrow();
    expect(() => addCustomRecipe({ name: 'Empty', ingredients: [] }, store)).toThrow();
    expect(() => addCustomRecipe({ name: 'Bad ing', ingredients: [{ name: 'NaCl', amountPerL: 0, unit: 'g' }] }, store)).toThrow();
    expect(() => addCustomRecipe({ name: 'Neg ing', ingredients: [{ name: 'NaCl', amountPerL: -5, unit: 'g' }] }, store)).toThrow();
    expect(() => addCustomRecipe({ name: 'Bad unit', ingredients: [{ name: 'NaCl', amountPerL: 5, unit: 'kg' }] }, store)).toThrow();
    expect(() => addCustomRecipe({ name: 'No ing name', ingredients: [{ name: ' ', amountPerL: 5, unit: 'g' }] }, store)).toThrow();
  });
});
