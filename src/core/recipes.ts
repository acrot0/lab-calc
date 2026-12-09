import { molarMass } from './formula';

export type ComponentBasis = 'molar' | 'mass' | 'wv' | 'stock' | 'vv';
export type RecipeComponent = { name: string; basis: ComponentBasis; value: number; formula?: string; stock?: number };
export type BenchRecipe = { name: string; components: RecipeComponent[] };
export type SavedBenchRecipe = BenchRecipe & { type: 'mixture'; id: string; favorite?: boolean };

const bases: readonly ComponentBasis[] = ['molar', 'mass', 'wv', 'stock', 'vv'];
const componentKeys = ['name', 'basis', 'value', 'formula', 'stock'];
const isText = (value: unknown, max: number): value is string => typeof value === 'string'
  && value.length <= max && Boolean(value.trim()) && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function isRecipeComponent(value: unknown): value is RecipeComponent {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const row = value as Partial<RecipeComponent>;
  if (!Object.keys(row).every((key) => componentKeys.includes(key)) || !isText(row.name, 48)
      || !bases.some((basis) => basis === row.basis) || !isAmount(row.value)) return false;
  if (row.basis === 'stock') return row.formula === undefined && isAmount(row.stock) && row.stock > 0 && row.value <= row.stock;
  if (row.stock !== undefined) return false;
  if (row.basis !== 'molar') return row.formula === undefined && (row.basis !== 'vv' || row.value <= 100);
  if (!isText(row.formula, 48)) return false;
  try { const mass = molarMass(row.formula); return Number.isFinite(mass) && mass > 0; } catch { return false; }
}

export function isBenchRecipe(value: unknown): value is BenchRecipe {
  if (!value || typeof value !== 'object') return false;
  const recipe = value as Partial<BenchRecipe>;
  return isText(recipe.name, 60) && Array.isArray(recipe.components)
    && recipe.components.length >= 1 && recipe.components.length <= 12 && recipe.components.every(isRecipeComponent);
}

export function savedBenchRecipes(rows: unknown[]): SavedBenchRecipe[] {
  return rows.filter((value): value is SavedBenchRecipe => {
    const row = value as Partial<SavedBenchRecipe> | null;
    return row?.type === 'mixture' && isText(row.id, 100) && isBenchRecipe(row);
  });
}

export function scaleBenchRecipe(recipe: BenchRecipe, targetMl: number) {
  if (!isBenchRecipe(recipe) || !Number.isFinite(targetMl) || targetMl <= 0) throw new RangeError('Invalid recipe or target volume');
  const liters = targetMl / 1000;
  const components = recipe.components.map(({ name, basis, value, formula, stock }) => {
    const liquid = basis === 'stock' || basis === 'vv';
    const amount = basis === 'stock' ? value / stock! * targetMl
      : basis === 'vv' ? value / 100 * targetMl
      : basis === 'molar' ? value * liters * molarMass(formula!)
      : basis === 'wv' ? value * 10 * liters : value * liters;
    if (!Number.isFinite(amount)) throw new RangeError('The scaled amount is outside finite range');
    return { name, amount, unit: liquid ? 'mL' as const : 'g' as const };
  });
  const liquidMl = components.reduce((total, row) => total + (row.unit === 'mL' ? row.amount : 0), 0);
  if (!Number.isFinite(liquidMl)) throw new RangeError('The combined liquid volume is outside finite range');
  const exceedsVolume = liquidMl - targetMl > targetMl * Number.EPSILON * components.length;
  return { components, targetMl, liquidMl, exceedsVolume, solventMl: exceedsVolume ? null : Math.max(0, targetMl - liquidMl) };
}
