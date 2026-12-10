import { canonicalizeJcs, sha256Hex } from './canonical-json';
import { WORKFLOW_STEP_TYPES, type WorkflowStepInput } from './bench';
import { isBenchRecipe, type SavedBenchRecipe } from './recipes';

export interface WorkflowDraft {
  readonly id: string;
  readonly name: string;
  readonly steps: readonly WorkflowStepInput[];
  readonly scaleFactor: number;
}

export interface PlateTemplate {
  readonly id: string;
  readonly name: string;
  readonly type: 'plate-template';
  readonly format: 96 | 384;
  readonly direction: 'across' | 'down';
  readonly stockConc: number;
  readonly wellVolumeUl: number;
  readonly factor: number;
  readonly steps: number;
  readonly replicates: number;
  readonly blankWells: number;
  readonly overagePct: number;
}

export interface LabPackPayload {
  readonly schema: 'lab-calc-pack/v1';
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly author?: string;
  readonly createdAt: string;
  readonly recipes?: readonly SavedBenchRecipe[];
  readonly workflows?: readonly WorkflowDraft[];
  readonly plateTemplates?: readonly PlateTemplate[];
  readonly references?: readonly string[];
}

export interface SignedLabPack {
  readonly payload: LabPackPayload;
  readonly integrity: { readonly algorithm: 'SHA-256'; readonly digest: string };
}

const DOMAINS = ['recipes', 'workflows', 'plateTemplates'] as const;
export type PackDomain = typeof DOMAINS[number];
export type PackRow = SavedBenchRecipe | WorkflowDraft | PlateTemplate;
export type ExistingPackData = Readonly<Partial<Record<PackDomain, readonly unknown[]>>>;
type Choice = 'keep' | 'replace';
type Row = Record<string, unknown>;

export interface ImportRow {
  readonly key: string;
  readonly domain: PackDomain;
  readonly status: 'added' | 'unchanged' | 'conflict';
  readonly incoming: PackRow;
  readonly localMatches: readonly number[];
  readonly replaceable: boolean;
}

const plain = (value: unknown): value is Row => value !== null && typeof value === 'object'
  && Object.getPrototypeOf(value) === Object.prototype;
const text = (value: unknown, limit: number): value is string => typeof value === 'string'
  && value.trim().length > 0 && value.length <= limit && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
const id = (value: unknown): value is string => typeof value === 'string'
  && /^[\w-][\w.:-]{0,99}$/.test(value) && value !== 'current' && !value.startsWith('labpack-plate:');
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const integer = (value: unknown, min: number, max: number) => finite(value) && Number.isInteger(value) && value >= min && value <= max;
const folded = (value: string) => value.normalize('NFKC').trim().toLowerCase();
const matchesShape = (record: Row, keys: readonly string[]) => Object.keys(record).every((key) => keys.includes(key));

function boundedJson(value: unknown): boolean {
  const stack = [{ value, depth: 0 }];
  let count = 0;
  let characters = 0;
  while (stack.length) {
    const item = stack.pop()!;
    if (++count > 20000 || item.depth > 12) return false;
    const next = item.value;
    if (typeof next === 'string') {
      characters += next.length;
      if (next.length > 2048 || characters > 240000) return false;
    } else if (next === null || typeof next === 'boolean' || finite(next)) {
      continue;
    } else if (Array.isArray(next)) {
      if (next.length > 256) return false;
      for (const child of next) stack.push({ value: child, depth: item.depth + 1 });
    } else if (plain(next)) {
      const keys = Object.keys(next);
      if (keys.length > 80 || keys.some((key) => key.length > 100 || ['__proto__', 'constructor', 'prototype'].includes(key))) return false;
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(next, key);
        if (!descriptor || !('value' in descriptor)) return false;
        stack.push({ value: descriptor.value, depth: item.depth + 1 });
      }
    } else return false;
  }
  return true;
}

function isWorkflowStep(value: unknown): value is WorkflowStepInput & { id: string } {
  return plain(value) && id(value.id) && WORKFLOW_STEP_TYPES.some((type) => type === value.type)
    && matchesShape(value, ['id', 'type', 'titleKey', 'inputs', 'links', 'refs'])
    && plain(value.inputs)
    && (value.titleKey == null || text(value.titleKey, 128))
    && (value.links === undefined || (Array.isArray(value.links) && value.links.length <= 30 && value.links.every((link) =>
      plain(link) && ['targetField', 'sourceStepId', 'sourceField'].every((key) => id(link[key]))
      && (link.scale === undefined || (finite(link.scale) && link.scale > 0))
      && (link.autoUnits === undefined || typeof link.autoUnits === 'boolean'))))
    && (value.refs === undefined || plain(value.refs) || Array.isArray(value.refs));
}

export function isPackWorkflow(value: unknown): value is WorkflowDraft {
  return plain(value) && id(value.id) && text(value.name, 100) && finite(value.scaleFactor) && value.scaleFactor > 0
    && matchesShape(value, ['id', 'name', 'steps', 'scaleFactor'])
    && Array.isArray(value.steps) && value.steps.length >= 1 && value.steps.length <= 32 && value.steps.every(isWorkflowStep)
    && new Set(value.steps.map((step) => step.id)).size === value.steps.length;
}

export function isPlateTemplate(value: unknown): value is PlateTemplate {
  if (!plain(value) || value.type !== 'plate-template' || !id(value.id) || !text(value.name, 100)
      || (value.format !== 96 && value.format !== 384) || (value.direction !== 'across' && value.direction !== 'down')
      || !finite(value.wellVolumeUl) || value.wellVolumeUl <= 0 || value.wellVolumeUl > (value.format === 96 ? 300 : 80)
      || !finite(value.stockConc) || value.stockConc <= 0 || !finite(value.factor) || value.factor <= 1
      || !integer(value.steps, 1, 24) || !integer(value.replicates, 1, 6) || !integer(value.blankWells, 0, 23)
      || !finite(value.overagePct) || value.overagePct < 0 || !Number.isFinite(value.overagePct * value.wellVolumeUl)
      || !matchesShape(value, ['type', 'id', 'name', 'format', 'direction', 'stockConc', 'wellVolumeUl', 'factor', 'steps', 'replicates', 'blankWells', 'overagePct'])) return false;
  const line = value.direction === 'across' ? (value.format === 96 ? 12 : 24) : (value.format === 96 ? 8 : 16);
  return Number(value.steps) + Number(value.blankWells) <= line && value.stockConc / value.factor ** (Number(value.steps) - 1) > 0;
}

function isPackRecipe(value: unknown): value is SavedBenchRecipe {
  return plain(value) && id(value.id) && value.type === 'mixture'
    && matchesShape(value, ['id', 'type', 'name', 'components', 'favorite'])
    && (value.favorite === undefined || typeof value.favorite === 'boolean') && isBenchRecipe(value);
}

function isPayload(value: unknown): value is LabPackPayload {
  if (!plain(value) || value.schema !== 'lab-calc-pack/v1' || !id(value.id) || !text(value.name, 100)
      || !text(value.description, 900) || !text(value.createdAt, 35) || !Number.isFinite(Date.parse(value.createdAt))
      || (value.author !== undefined && !text(value.author, 120))
      || !matchesShape(value, ['schema', 'id', 'name', 'description', 'author', 'createdAt', ...DOMAINS, 'references'])) return false;
  const validators = { recipes: isPackRecipe, workflows: isPackWorkflow, plateTemplates: isPlateTemplate };
  let total = 0;
  for (const domain of DOMAINS) {
    const rows = value[domain];
    if (rows === undefined) continue;
    if (!Array.isArray(rows) || rows.length > 64 || !rows.every(validators[domain])) return false;
    if (new Set(rows.map((row) => row.id)).size !== rows.length || new Set(rows.map((row) => folded(row.name))).size !== rows.length) return false;
    total += rows.length;
  }
  return total > 0 && (value.references === undefined || (Array.isArray(value.references) && value.references.length <= 32
    && value.references.every((reference) => text(reference, 320))));
}

export async function sealLabPack(payload: LabPackPayload): Promise<SignedLabPack> {
  if (!boundedJson(payload) || !isPayload(payload)) throw new TypeError('Invalid LabPack payload');
  const canonical = canonicalizeJcs(payload);
  const snapshot = JSON.parse(canonical) as LabPackPayload;
  return { payload: snapshot, integrity: { algorithm: 'SHA-256', digest: await sha256Hex(canonical) } };
}

export async function verifyLabPack(input: unknown): Promise<
  { valid: true; pack: SignedLabPack } | { valid: false; reason: 'invalid-format' | 'digest-mismatch' }
> {
  const invalid = { valid: false, reason: 'invalid-format' } as const;
  if (!boundedJson(input) || !plain(input) || !matchesShape(input, ['payload', 'integrity'])
      || !plain(input.integrity) || !matchesShape(input.integrity, ['algorithm', 'digest'])
      || input.integrity.algorithm !== 'SHA-256' || typeof input.integrity.digest !== 'string'
      || !/^[0-9a-f]{64}$/.test(input.integrity.digest)) return invalid;
  const canonical = canonicalizeJcs(input.payload);
  const expected = input.integrity.digest;
  const payload: unknown = JSON.parse(canonical);
  if (await sha256Hex(canonical) !== expected) return { valid: false, reason: 'digest-mismatch' };
  return isPayload(payload) ? { valid: true, pack: { payload, integrity: { algorithm: 'SHA-256', digest: expected } } } : invalid;
}

function comparable(content: Row | PackRow) {
  const { id: _id, favorite: _favorite, ...value } = content as Row;
  return canonicalizeJcs(value);
}

export function planLabPackImport(pack: SignedLabPack, existing: ExistingPackData) {
  if (!boundedJson(pack.payload) || !isPayload(pack.payload)) throw new TypeError('Invalid LabPack payload');
  const rows: ImportRow[] = [];
  for (const domain of DOMAINS) {
    const items = existing[domain] ?? [];
    const ids = new Map<string, number[]>();
    const names = new Map<string, number[]>();
    const add = (map: Map<string, number[]>, key: string, index: number) => {
      const found = map.get(key);
      if (found) found.push(index);
      else map.set(key, [index]);
    };
    items.forEach((item, index) => {
      if (!plain(item)) return;
      if (typeof item.id === 'string') add(ids, item.id, index);
      if (typeof item.name === 'string') add(names, folded(item.name), index);
    });
    const considered = new Map<number, number>();
    const entries = (pack.payload[domain] ?? []).map((incoming) => {
      const localMatches = [...new Set([...(ids.get(incoming.id) ?? []), ...(names.get(folded(incoming.name)) ?? [])])];
      for (const index of localMatches) considered.set(index, (considered.get(index) ?? 0) + 1);
      const local = items[localMatches[0] ?? -1];
      const identical = localMatches.length === 1 && plain(local) && comparable(local) === comparable(incoming);
      return { key: domain + ':' + incoming.id, domain, incoming, localMatches,
        status: localMatches.length === 0 ? 'added' as const : identical ? 'unchanged' as const : 'conflict' as const };
    });
    rows.push(...entries.map((entry) => ({ ...entry, replaceable: entry.localMatches.length === 1 && considered.get(entry.localMatches[0]!) === 1 })));
  }
  return {
    rows,
    added: rows.filter(({ status }) => status === 'added').length,
    unchanged: rows.filter(({ status }) => status === 'unchanged').length,
    conflict: rows.filter(({ status }) => status === 'conflict').length,
  };
}

/** Applies an already-reviewed import. The caller compares the preview with the live snapshot inside the ledger write. */
export function applyLabPackImport(pack: SignedLabPack, existing: ExistingPackData, choices: Readonly<Record<string, Choice>> = {}) {
  const plan = planLabPackImport(pack, existing);
  const data = { recipes: [...(existing.recipes ?? [])], workflows: [...(existing.workflows ?? [])], plateTemplates: [...(existing.plateTemplates ?? [])] };
  for (const { key, domain, status, incoming, replaceable, localMatches } of plan.rows) {
    if (status === 'added') data[domain].push(incoming);
    if (status === 'conflict' && Object.hasOwn(choices, key) && choices[key] === 'replace' && replaceable) {
      const index = localMatches[0]!;
      const local = data[domain][index];
      if (plain(local) && typeof local.id === 'string') {
        data[domain][index] = { ...incoming, id: local.id, ...(typeof local.favorite === 'boolean' ? { favorite: local.favorite } : {}) };
      }
    }
  }
  return data;
}
