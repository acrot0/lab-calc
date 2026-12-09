import { molarMass } from '../core/formula';
import { STANDARD_RECIPES } from '../core/aqueous';
import { isRecipeComponent, scaleBenchRecipe } from '../core/recipes';

const APP_URL = 'https://acrot0.github.io/lab-calc/';
const PREFIX = '#share=v1.';
const MAX_PAYLOAD = 2300;
type FieldRule = (value: unknown) => boolean;
type RecipeSpec = { tab: string; accepts: Record<string, FieldRule>; optional?: readonly string[] };
const number = (min: number, max: number, whole = false): FieldRule => (value) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max && (!whole || Number.isInteger(value));
const volume = number(1e-9, 1e7);
const concentration = number(0, 1e6);
const positiveConcentration = number(1e-12, 1e6);
const text = (max: number): FieldRule => (value) => typeof value === 'string' && value.trim().length > 0
  && value.length <= max && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
const formula: FieldRule = (value) => {
  if (typeof value !== 'string' || !text(80)(value)) return false;
  try { return molarMass(value) > 0; } catch { return false; }
};
const choice = (...choices: string[]): FieldRule => (value) => typeof value === 'string' && choices.includes(value);

const SPECS: Record<string, RecipeSpec> = {
  stockFromSolid: { tab: 'weigh', accepts: { formula, molarity: concentration, volumeMl: volume } },
  dilution: { tab: 'dilute', accepts: { stockConc: positiveConcentration, targetConc: concentration, targetVolumeMl: volume } },
  bufferRecipe: { tab: 'buffer', accepts: {
    pKa: number(-14, 30), targetPh: number(0, 14), totalConc: positiveConcentration,
    tempC: number(-100, 200), backgroundSalt: concentration,
  }, optional: ['tempC', 'backgroundSalt'] },
  dilutionSeries: { tab: 'series', accepts: { stockConc: positiveConcentration, factor: number(1.00000001, 1e6), steps: number(1, 100, true), stepVolumeMl: volume } },
  standardBuffer: { tab: 'buffer', accepts: {
    recipeId: (value) => STANDARD_RECIPES.some(({ id }) => id === value), targetVolumeMl: volume,
  } },
  benchMix: { tab: 'lab', accepts: {
    reactions: number(1, 1e5), excessPercent: number(0, 100), reactionVolumeUl: volume,
    components: (value) => Array.isArray(value) && value.length >= 1 && value.length <= 12
      && value.every((row) => validate(row, { name: text(40), perReaction: concentration })),
  }, optional: ['reactionVolumeUl'] },
  customBuffer: { tab: 'buffer', accepts: {
    name: text(60), targetVolumeMl: volume,
    ph: (value) => value === null || number(0, 14)(value),
    ingredients: (value) => Array.isArray(value) && value.length >= 1 && value.length <= 10
      && value.every((row) => validate(row, { name: text(48), formula, amountPerL: concentration, unit: choice('g', 'mL') })),
  } },
  benchRecipe: { tab: 'buffer', accepts: {
    name: text(60), targetVolumeMl: volume,
    components: (value) => Array.isArray(value) && value.length >= 1 && value.length <= 12 && value.every(isRecipeComponent),
  } },
};

export interface RecipeDraft {
  readonly kind: string;
  readonly inputs: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

function validate(value: unknown, accepts: Record<string, FieldRule>, optional: readonly string[] = []): value is Record<string, unknown> {
  if (!isRecord(value) || Object.keys(value).some((key) => !Object.hasOwn(accepts, key))) return false;
  return Object.entries(accepts).every(([key, rule]) => Object.hasOwn(value, key) ? rule(value[key]) : optional.includes(key));
}

function getSpec(kind: unknown): RecipeSpec | null {
  return typeof kind === 'string' && Object.hasOwn(SPECS, kind) ? SPECS[kind]! : null;
}

function validateRecipe(kind: string, inputs: Record<string, unknown>): boolean {
  if (kind === 'dilution') return Number(inputs.targetConc) <= Number(inputs.stockConc);
  if (kind === 'benchRecipe') {
    try {
      if (typeof inputs.name !== 'string' || !Array.isArray(inputs.components) || typeof inputs.targetVolumeMl !== 'number') return false;
      return !scaleBenchRecipe({ name: inputs.name, components: inputs.components }, inputs.targetVolumeMl).exceedsVolume;
    } catch { return false; }
  }
  return true;
}

export function recipeShareLink(draft: RecipeDraft): string | null {
  const kind = draft.kind === 'lab' && draft.inputs?.mode === 'mix' ? 'benchMix' : draft.kind;
  const spec = getSpec(kind);
  if (!spec || !isRecord(draft.inputs)) return null;
  const inputs = Object.fromEntries(Object.keys(spec.accepts)
    .filter((key) => Object.hasOwn(draft.inputs, key))
    .map((key) => [key, draft.inputs[key]]));
  if (!validate(inputs, spec.accepts, spec.optional) || !validateRecipe(kind, inputs)) return null;
  const bytes = new TextEncoder().encode(JSON.stringify({ kind, inputs }));
  let data = '';
  for (const byte of bytes) data += String.fromCharCode(byte);
  const payload = btoa(data).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  return payload.length <= MAX_PAYLOAD ? APP_URL + PREFIX + payload : null;
}

export function readRecipeShare(hash: string): { tab: string; kind: string; inputs: Record<string, unknown> } | null {
  if (!hash.startsWith(PREFIX)) return null;
  const payload = hash.slice(PREFIX.length);
  if (!payload || payload.length > MAX_PAYLOAD || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
    const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!isRecord(raw) || Object.keys(raw).length !== 2 || !Object.hasOwn(raw, 'kind') || !Object.hasOwn(raw, 'inputs')) return null;
    const spec = getSpec(raw.kind);
    if (!spec || typeof raw.kind !== 'string' || !validate(raw.inputs, spec.accepts, spec.optional)
      || !validateRecipe(raw.kind, raw.inputs)) return null;
    const kind = raw.kind;
    const inputs = kind === 'standardBuffer' ? { ...raw.inputs, tabMode: 'recipes' }
      : kind === 'customBuffer' ? {
        tabMode: 'recipes', recipeId: 'shared-buffer', targetVolumeMl: raw.inputs.targetVolumeMl,
        sharedRecipe: {
          id: 'shared-buffer', name: raw.inputs.name, ph: raw.inputs.ph,
          ingredients: raw.inputs.ingredients, notes: '',
        },
      }
      : kind === 'benchMix' ? { ...raw.inputs, mode: 'mix' }
      : kind === 'benchRecipe' ? { ...raw.inputs, tabMode: 'mixtures' } : raw.inputs;
    return { tab: spec.tab, kind, inputs };
  } catch {
    return null;
  }
}
