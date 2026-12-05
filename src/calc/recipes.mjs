import { fail, requirePositive } from './errors.mjs';

/**
 * Standard Buffer & Media Recipe Library and scaling helpers.
 *
 * Pure calculation and recipe definitions with safe storage persistence for
 * user-defined custom recipes. Base amounts in every recipe are defined per
 * 1000 mL (1 L) of final solution.
 */

export const CUSTOM_RECIPES_KEY = 'labcalc.customRecipes.v1';

/**
 * Ten verified standard molecular biology / biochemistry recipes (per 1 L).
 * Sources: Cold Spring Harbor Protocols, Sambrook & Russell (Molecular Cloning),
 * Bertani (1951), and Laemmli (1970).
 */
export const STANDARD_RECIPES = [
  {
    id: 'pbs_1x',
    nameKey: 'recipes.pbs_1x.name',
    category: 'buffer',
    ph: 7.4,
    citation: 'Cold Spring Harbor Protocols, 2006',
    notesKey: 'recipes.pbs_1x.notes',
    ingredients: [
      { name: 'NaCl', formula: 'NaCl', amountPerL: 8.0, unit: 'g' },
      { name: 'KCl', formula: 'KCl', amountPerL: 0.2, unit: 'g' },
      { name: 'Na2HPO4', formula: 'Na2HPO4', amountPerL: 1.44, unit: 'g' },
      { name: 'KH2PO4', formula: 'KH2PO4', amountPerL: 0.24, unit: 'g' },
    ],
  },
  {
    id: 'pbs_10x',
    nameKey: 'recipes.pbs_10x.name',
    category: 'buffer',
    ph: 7.4,
    citation: 'Cold Spring Harbor Protocols, 2006',
    notesKey: 'recipes.pbs_10x.notes',
    ingredients: [
      { name: 'NaCl', formula: 'NaCl', amountPerL: 80.0, unit: 'g' },
      { name: 'KCl', formula: 'KCl', amountPerL: 2.0, unit: 'g' },
      { name: 'Na2HPO4', formula: 'Na2HPO4', amountPerL: 14.4, unit: 'g' },
      { name: 'KH2PO4', formula: 'KH2PO4', amountPerL: 2.4, unit: 'g' },
    ],
  },
  {
    id: 'tae_50x',
    nameKey: 'recipes.tae_50x.name',
    category: 'electrophoresis',
    ph: 8.3,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.tae_50x.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 242.0, unit: 'g' },
      { name: 'Glacial acetic acid', formula: 'CH3COOH', amountPerL: 57.1, unit: 'mL' },
      { name: '0.5 M EDTA (pH 8.0)', formula: 'C10H16N2O8', amountPerL: 100.0, unit: 'mL' },
    ],
  },
  {
    id: 'tbe_5x',
    nameKey: 'recipes.tbe_5x.name',
    category: 'electrophoresis',
    ph: 8.3,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.tbe_5x.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 54.0, unit: 'g' },
      { name: 'Boric acid', formula: 'H3BO3', amountPerL: 27.5, unit: 'g' },
      { name: '0.5 M EDTA (pH 8.0)', formula: 'C10H16N2O8', amountPerL: 20.0, unit: 'mL' },
    ],
  },
  {
    id: 'lb_miller',
    nameKey: 'recipes.lb_miller.name',
    category: 'media',
    ph: 7.0,
    citation: 'Bertani, J. Bacteriol. 1951; Cold Spring Harbor Protocols',
    notesKey: 'recipes.lb_miller.notes',
    ingredients: [
      { name: 'Tryptone', amountPerL: 10.0, unit: 'g' },
      { name: 'Yeast extract', amountPerL: 5.0, unit: 'g' },
      { name: 'NaCl', formula: 'NaCl', amountPerL: 10.0, unit: 'g' },
    ],
  },
  {
    id: 'lb_agar',
    nameKey: 'recipes.lb_agar.name',
    category: 'media',
    ph: 7.0,
    citation: 'Cold Spring Harbor Protocols',
    notesKey: 'recipes.lb_agar.notes',
    ingredients: [
      { name: 'Tryptone', amountPerL: 10.0, unit: 'g' },
      { name: 'Yeast extract', amountPerL: 5.0, unit: 'g' },
      { name: 'NaCl', formula: 'NaCl', amountPerL: 10.0, unit: 'g' },
      { name: 'Agar', amountPerL: 15.0, unit: 'g' },
    ],
  },
  {
    id: 'ripa_1x',
    nameKey: 'recipes.ripa_1x.name',
    category: 'lysis',
    ph: 7.4,
    citation: 'Cold Spring Harbor Protocols',
    notesKey: 'recipes.ripa_1x.notes',
    ingredients: [
      { name: '1 M Tris-HCl (pH 7.4)', formula: 'C4H11NO3·HCl', amountPerL: 50.0, unit: 'mL' },
      { name: 'NaCl', formula: 'NaCl', amountPerL: 8.766, unit: 'g' },
      { name: 'NP-40 / IGEPAL CA-630', amountPerL: 10.0, unit: 'mL' },
      { name: 'Sodium deoxycholate', formula: 'C24H39NaO4', amountPerL: 5.0, unit: 'g' },
      { name: 'SDS', formula: 'NaC12H25SO4', amountPerL: 1.0, unit: 'g' },
    ],
  },
  {
    id: 'tris_1m',
    nameKey: 'recipes.tris_1m.name',
    category: 'buffer',
    ph: 8.0,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.tris_1m.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 121.14, unit: 'g' },
      {
        name: 'Concentrated HCl',
        formula: 'HCl',
        amountPerL: 42.0,
        unit: 'mL',
        note: '~42 mL to adjust pH 8.0',
      },
    ],
  },
  {
    id: 'sds_page_10x',
    nameKey: 'recipes.sds_page_10x.name',
    category: 'electrophoresis',
    ph: 8.3,
    citation: 'Laemmli, Nature 1970',
    notesKey: 'recipes.sds_page_10x.notes',
    ingredients: [
      { name: 'Tris base', formula: 'C4H11NO3', amountPerL: 30.2, unit: 'g' },
      { name: 'Glycine', formula: 'C2H5NO2', amountPerL: 144.0, unit: 'g' },
      { name: 'SDS', formula: 'NaC12H25SO4', amountPerL: 10.0, unit: 'g' },
    ],
  },
  {
    id: 'te_1x',
    nameKey: 'recipes.te_1x.name',
    category: 'buffer',
    ph: 8.0,
    citation: 'Sambrook & Russell, Molecular Cloning',
    notesKey: 'recipes.te_1x.notes',
    ingredients: [
      { name: '1 M Tris-HCl (pH 8.0)', formula: 'C4H11NO3·HCl', amountPerL: 10.0, unit: 'mL' },
      { name: '0.5 M EDTA (pH 8.0)', formula: 'C10H16N2O8', amountPerL: 2.0, unit: 'mL' },
    ],
  },
];

/**
 * Scale a recipe (defined per 1000 mL) to an arbitrary target volume in mL.
 *
 * @param {object} recipe
 * @param {number} targetVolumeMl
 */
export function scaleRecipe(recipe, targetVolumeMl) {
  if (!recipe || typeof recipe !== 'object' || !Array.isArray(recipe.ingredients)) {
    fail('invalidRecipe', { field: 'recipe' });
  }
  requirePositive(targetVolumeMl, 'targetVolumeMl');

  const factor = targetVolumeMl / 1000;
  return {
    id: recipe.id,
    name: recipe.name || null,
    nameKey: recipe.nameKey || null,
    targetVolumeMl,
    factor,
    ph: recipe.ph ?? null,
    citation: recipe.citation ?? null,
    notesKey: recipe.notesKey || null,
    notes: recipe.notes || null,
    ingredients: recipe.ingredients.map((ing) => ({
      ...ing,
      scaledAmount: ing.amountPerL * factor,
    })),
  };
}

function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const fallbackStore = memoryStore();

function resolveStore(candidate) {
  try {
    const s = candidate ?? globalThis.localStorage;
    if (!s) return fallbackStore;
    const probe = '__labcalc_recipes_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return fallbackStore;
  }
}

let customSeq = 0;
function newCustomId() {
  customSeq = (customSeq + 1) % 10000;
  return `custom-${Date.now().toString(36)}-${customSeq.toString(36)}`;
}

function isValidIngredient(ing) {
  return (
    ing &&
    typeof ing === 'object' &&
    typeof ing.name === 'string' &&
    ing.name.trim() !== '' &&
    typeof ing.amountPerL === 'number' &&
    Number.isFinite(ing.amountPerL) &&
    ing.amountPerL > 0 &&
    (ing.unit === 'g' || ing.unit === 'mL')
  );
}

/**
 * Load persisted custom recipes from storage (returns [] on empty/corrupt data).
 *
 * @param {Storage} [storage]
 */
export function loadCustomRecipes(storage) {
  const store = resolveStore(storage);
  let raw = null;
  try {
    raw = store.getItem(CUSTOM_RECIPES_KEY);
  } catch {
    raw = null;
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        item.id.trim() !== '' &&
        typeof item.name === 'string' &&
        item.name.trim() !== '' &&
        Array.isArray(item.ingredients) &&
        item.ingredients.length > 0 &&
        item.ingredients.every(isValidIngredient),
    );
  } catch {
    return [];
  }
}

function saveCustomRecipes(store, recipes) {
  try {
    store.setItem(CUSTOM_RECIPES_KEY, JSON.stringify(recipes));
  } catch {
    // Ignore storage quota / write refusal after fallback probe
  }
}

/**
 * Validate and persist a new custom recipe. Generates a unique `custom-*` id.
 *
 * @param {object} recipe
 * @param {Storage} [storage]
 */
export function addCustomRecipe(recipe, storage) {
  if (!recipe || typeof recipe !== 'object') {
    fail('invalidRecipe', { field: 'recipe' });
  }
  const name = typeof recipe.name === 'string' ? recipe.name.trim() : '';
  if (!name) {
    fail('invalidRecipeName', { field: 'name' });
  }
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) {
    fail('invalidIngredients', { field: 'ingredients' });
  }

  const ingredients = recipe.ingredients.map((ing) => {
    if (!ing || typeof ing !== 'object') {
      fail('invalidIngredient', { field: 'ingredient' });
    }
    const ingName = typeof ing.name === 'string' ? ing.name.trim() : '';
    if (!ingName) {
      fail('invalidIngredientName', { field: 'ingredient.name' });
    }
    requirePositive(ing.amountPerL, 'amountPerL');
    const unit = ing.unit ?? 'g';
    if (unit !== 'g' && unit !== 'mL') {
      fail('invalidIngredientUnit', { field: 'ingredient.unit', unit });
    }
    const normalized = {
      name: ingName,
      amountPerL: ing.amountPerL,
      unit,
    };
    if (typeof ing.formula === 'string' && ing.formula.trim()) {
      normalized.formula = ing.formula.trim();
    }
    if (typeof ing.note === 'string' && ing.note.trim()) {
      normalized.note = ing.note.trim();
    }
    return normalized;
  });

  const created = {
    id: newCustomId(),
    name,
    category:
      typeof recipe.category === 'string' && recipe.category.trim()
        ? recipe.category.trim()
        : 'custom',
    ph: typeof recipe.ph === 'number' && Number.isFinite(recipe.ph) ? recipe.ph : null,
    citation:
      typeof recipe.citation === 'string' && recipe.citation.trim()
        ? recipe.citation.trim()
        : 'Custom',
    notes: typeof recipe.notes === 'string' && recipe.notes.trim() ? recipe.notes.trim() : null,
    ingredients,
  };

  const store = resolveStore(storage);
  const existing = loadCustomRecipes(store);
  saveCustomRecipes(store, [...existing, created]);
  return created;
}

/**
 * Remove a custom recipe by id and return the updated custom recipe list.
 *
 * @param {string} id
 * @param {Storage} [storage]
 */
export function removeCustomRecipe(id, storage) {
  const store = resolveStore(storage);
  const existing = loadCustomRecipes(store);
  const next = existing.filter((r) => r.id !== id);
  saveCustomRecipes(store, next);
  return next;
}
