/**
 * Hardened ALCOA+ Export Bundle v2 + Markdown Notebook Exporter.
 *
 * Security & durability guarantees:
 * - `sealBundle` v2 binds `chainHead`, `kid`, `publicKeyJwk`, and an ECDSA P-256
 *   signature over RFC 8785 JCS canonicalized content (with honest downgrade when
 *   signing is unavailable in insecure contexts).
 * - `verifyRawBundle` enforces a strict 4-state tamper status:
 *   `'verified' | 'legacy-verified' | 'tampered' | 'unsigned'`, maintaining full
 *   backwards verification compatibility with v1 SHA-256-only bundles.
 * - Full lossless backup coverage: `entries`, `groups`, `fieldTemplate`,
 *   `customRecipes`, `activePipettes`, plus optional `inventory` & `timers`.
 * - Markdown exporter (`toMarkdown`) includes provenance header, calculation
 *   table, procedural recipe cards, and disclaimer notes.
 */

declare const __APP_VERSION__: string | undefined;

import { getTemplate, fieldOf as templateField, labelOf } from '../ui/field-template.mjs';
import { proceduresFor } from '../ui/procedure.mjs';
import { DISCLAIMER_POINTS } from '../ui/disclaimer.mjs';
import {
  GENESIS_HASH,
  base64ToBytes,
  bytesToBase64,
  canonicalizeJcs,
  sha256Hex,
  shortDigest,
  type LedgerSigningContext,
} from '../runtime/ledger';
import {
  CSV_COLUMNS_EN,
  CSV_COLUMNS_ZH,
  flattenRecordFields,
  formatKindName,
  formatLocalStamp,
  type ExportLocale,
  type HistoryEntryLike,
} from './csv';

export const BUNDLE_FORMAT = 'lab-calc.history';
export const BUNDLE_VERSION = 2;

export const SEAL_VERSION_V1 = 1;
export const SEAL_VERSION_V2 = 2;
export const SEAL_ALGORITHM_V1 = 'RFC8785-JCS+SHA-256';
export const SEAL_ALGORITHM_V2 = 'RFC8785-JCS+SHA-256+ECDSA-P256';
export const SEAL_ALGORITHM_V2_CHAIN_ONLY = 'RFC8785-JCS+SHA-256+CHAIN-NO-SIG';

export type BundleVerifyStatus = 'verified' | 'legacy-verified' | 'tampered' | 'unsigned';

export interface BundleExtras {
  groups?: unknown[];
  fieldTemplate?: unknown[];
  customRecipes?: unknown[];
  activePipettes?: unknown[];
  inventory?: unknown[];
  timers?: unknown[];
  workflows?: unknown[];
}

export interface BundlePayload {
  format: typeof BUNDLE_FORMAT;
  version: number;
  exportedAt: string;
  entries: HistoryEntryLike[];
  groups: unknown[];
  fieldTemplate: unknown[];
  customRecipes: unknown[];
  activePipettes: unknown[];
  inventory?: unknown[];
  timers?: unknown[];
  workflows?: unknown[];
}

export interface BundleIntegrityV1 {
  version: 1;
  algorithm: typeof SEAL_ALGORITHM_V1;
  appVersion: string;
  sealedAt: string;
  sha256: string;
  shortCode: string;
}

export interface BundleIntegrityV2 {
  version: 2;
  algorithm: typeof SEAL_ALGORITHM_V2 | typeof SEAL_ALGORITHM_V2_CHAIN_ONLY;
  appVersion: string;
  sealedAt: string;
  sha256: string;
  shortCode: string;
  chainHead: string;
  kid: string | null;
  publicKeyJwk: JsonWebKey | null;
  signature: string | null;
}

export type BundleIntegrity = BundleIntegrityV1 | BundleIntegrityV2;

export interface SealedBundleV2 extends Record<string, unknown> {
  integrity: BundleIntegrityV2;
}

export interface SealBundleOptions {
  appVersion?: string;
  sealedAt?: string;
  chainHead?: string;
  kid?: string | null;
  publicKeyJwk?: JsonWebKey | null;
  sign?: ((bytes: Uint8Array) => Promise<string | null>) | null;
  privateKey?: CryptoKey | null;
  signingContext?: LedgerSigningContext | null;
}

export interface VerifyBundleResult {
  status: BundleVerifyStatus;
  valid: boolean | null;
  version?: number;
  algorithm?: string;
  expected?: string;
  actual?: string;
  shortCode?: string;
  sealedAt?: string | null;
  appVersion?: string | null;
  chainHead?: string | null;
  kid?: string | null;
  signatureVerified?: boolean;
  reason?: string;
}

export interface ParseBundleResult {
  ok: boolean;
  code: null | 'notJson' | 'notBundle' | 'wrongFormat' | 'badVersion' | 'newerVersion';
  version: number;
  entries: HistoryEntryLike[];
  dropped: number;
  groups: unknown[];
  fieldTemplate: unknown[];
  customRecipes: unknown[];
  activePipettes: unknown[];
  inventory: unknown[];
  timers: unknown[];
  workflows?: unknown[];
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function buildV1SealInput(
  payload: Record<string, unknown>,
  meta: { version: number; algorithm: string; appVersion: string; sealedAt: string },
): string {
  return canonicalizeJcs({
    payload,
    version: meta.version,
    algorithm: meta.algorithm,
    appVersion: meta.appVersion,
    sealedAt: meta.sealedAt,
  });
}

function buildV2SealInput(
  payload: Record<string, unknown>,
  meta: {
    version: number;
    algorithm: string;
    appVersion: string;
    sealedAt: string;
    chainHead: string;
    kid: string | null;
    publicKeyJwk: JsonWebKey | null;
  },
): string {
  return canonicalizeJcs({
    payload,
    version: meta.version,
    algorithm: meta.algorithm,
    appVersion: meta.appVersion,
    sealedAt: meta.sealedAt,
    chainHead: meta.chainHead,
    kid: meta.kid,
    publicKeyJwk: meta.publicKeyJwk,
  });
}

/**
 * Construct a full-coverage v2 backup bundle object (entries, groups,
 * fieldTemplate, customRecipes, activePipettes, plus optional inventory/timers).
 */
export function buildBundlePayload(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  now = new Date(),
  extras: BundleExtras | null = null,
): BundlePayload {
  const payload: BundlePayload = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: now.toISOString(),
    entries: [...(entries ?? [])],
    groups: Array.isArray(extras?.groups) ? extras.groups : [],
    fieldTemplate: Array.isArray(extras?.fieldTemplate) ? extras.fieldTemplate : [],
    customRecipes: Array.isArray(extras?.customRecipes) ? extras.customRecipes : [],
    activePipettes: Array.isArray(extras?.activePipettes) ? extras.activePipettes : [],
  };
  if (extras && Array.isArray(extras.inventory)) {
    payload.inventory = extras.inventory;
  }
  if (extras && Array.isArray(extras.timers)) {
    payload.timers = extras.timers;
  }
  if (extras && Array.isArray(extras.workflows)) {
    payload.workflows = extras.workflows;
  }
  return payload;
}

export function toBundle(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  now = new Date(),
  extras: BundleExtras | null = null,
): string {
  return JSON.stringify(buildBundlePayload(entries, now, extras), null, 2);
}

/**
 * Seal a bundle with ALCOA+ v2 integrity metadata:
 * `chainHead` + `kid` + `publicKeyJwk` + ECDSA P-256 signature over RFC 8785 JCS.
 * Never mutates the input object.
 */
export async function sealBundle(
  bundleObj: Record<string, unknown>,
  options: SealBundleOptions = {},
): Promise<SealedBundleV2> {
  if (!bundleObj || typeof bundleObj !== 'object' || Array.isArray(bundleObj)) {
    throw new TypeError('sealBundle requires a plain bundle object');
  }

  const ctx = options.signingContext ?? null;
  const appVersion = options.appVersion
    ?? (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '');
  const sealedAt = options.sealedAt ?? new Date().toISOString();
  const chainHead = options.chainHead ?? ctx?.chainHead ?? GENESIS_HASH;
  const kid = options.kid !== undefined ? options.kid : (ctx?.kid ?? null);
  const publicKeyJwk = options.publicKeyJwk !== undefined
    ? options.publicKeyJwk
    : (ctx?.publicKeyJwk ?? null);

  const signFn = options.sign
    ?? (options.privateKey && globalThis.crypto?.subtle
      ? async (bytes: Uint8Array) => {
        const raw = await globalThis.crypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          options.privateKey!,
          toArrayBuffer(bytes),
        );
        return bytesToBase64(new Uint8Array(raw));
      }
      : ctx?.sign ?? null);

  const canSign = Boolean(signFn && publicKeyJwk && kid);
  const algorithm = canSign ? SEAL_ALGORITHM_V2 : SEAL_ALGORITHM_V2_CHAIN_ONLY;

  const { integrity: _ignored, ...cleanBundle } = bundleObj;
  const canonical = buildV2SealInput(cleanBundle, {
    version: SEAL_VERSION_V2,
    algorithm,
    appVersion,
    sealedAt,
    chainHead,
    kid,
    publicKeyJwk,
  });
  const sha256 = await sha256Hex(canonical);

  let signature: string | null = null;
  if (canSign && signFn) {
    signature = await signFn(new TextEncoder().encode(canonical));
  }

  const effectiveAlgorithm = signature ? SEAL_ALGORITHM_V2 : SEAL_ALGORITHM_V2_CHAIN_ONLY;
  // If signing unexpectedly returned null, recompute canonical hash with the honest algorithm.
  const finalSha = effectiveAlgorithm === algorithm
    ? sha256
    : await sha256Hex(
      buildV2SealInput(cleanBundle, {
        version: SEAL_VERSION_V2,
        algorithm: effectiveAlgorithm,
        appVersion,
        sealedAt,
        chainHead,
        kid,
        publicKeyJwk,
      }),
    );

  return {
    ...cleanBundle,
    integrity: {
      version: SEAL_VERSION_V2,
      algorithm: effectiveAlgorithm,
      appVersion,
      sealedAt,
      sha256: finalSha,
      shortCode: shortDigest(finalSha),
      chainHead,
      kid,
      publicKeyJwk,
      signature,
    },
  };
}

export async function toSealedBundle(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  options: SealBundleOptions & { now?: Date; extras?: BundleExtras | null } = {},
): Promise<string> {
  const payload = buildBundlePayload(entries, options.now ?? new Date(), options.extras ?? null);
  const sealed = await sealBundle(payload as unknown as Record<string, unknown>, options);
  return JSON.stringify(sealed, null, 2);
}

/**
 * Verify a raw JSON string or parsed bundle object.
 * Returns strict status: `'verified' | 'legacy-verified' | 'tampered' | 'unsigned'`.
 *
 * - v2 ECDSA-signed bundles whose hash + ECDSA P-256 signature verify -> `'verified'`
 * - v1 SHA-256-only bundles (or v2 chain-only insecure-context bundles) whose hash matches -> `'legacy-verified'`
 * - Bundles without an `integrity` block -> `'unsigned'`
 * - Any JSON corruption, hash mismatch, bad signature, or unsupported seal -> `'tampered'`
 */
export async function verifyRawBundle(rawOrObj: string | Record<string, unknown>): Promise<VerifyBundleResult> {
  let bundleObj: unknown = rawOrObj;
  if (typeof rawOrObj === 'string') {
    try {
      bundleObj = JSON.parse(rawOrObj);
    } catch {
      return { status: 'tampered', valid: false, reason: 'invalidJson' };
    }
  }

  if (!bundleObj || typeof bundleObj !== 'object' || Array.isArray(bundleObj)) {
    return { status: 'tampered', valid: false, reason: 'notObject' };
  }

  const record = bundleObj as Record<string, unknown>;
  const { integrity, ...cleanBundle } = record;
  if (integrity === undefined || integrity === null) {
    return { status: 'unsigned', valid: null, reason: 'noIntegrity' };
  }
  if (typeof integrity !== 'object' || Array.isArray(integrity)) {
    return { status: 'tampered', valid: false, reason: 'malformedIntegrity' };
  }

  const seal = integrity as Record<string, unknown>;
  if (typeof seal.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(seal.sha256)) {
    return { status: 'tampered', valid: false, reason: 'invalidSha256' };
  }

  const version = typeof seal.version === 'number' ? seal.version : SEAL_VERSION_V1;
  const appVersion = typeof seal.appVersion === 'string' ? seal.appVersion : '';
  const sealedAt = typeof seal.sealedAt === 'string' ? seal.sealedAt : '';
  const expected = seal.sha256.toLowerCase();

  // Legacy v1 verification path
  if (version === SEAL_VERSION_V1) {
    const algorithm = typeof seal.algorithm === 'string' ? seal.algorithm : SEAL_ALGORITHM_V1;
    let computed: string;
    try {
      const canonical = buildV1SealInput(cleanBundle, {
        version: SEAL_VERSION_V1,
        algorithm,
        appVersion,
        sealedAt,
      });
      computed = await sha256Hex(canonical);
    } catch {
      return { status: 'tampered', valid: false, version: 1, reason: 'unserializable' };
    }

    const ok = algorithm === SEAL_ALGORITHM_V1 && computed === expected;
    return {
      status: ok ? 'legacy-verified' : 'tampered',
      valid: ok,
      version: 1,
      algorithm,
      expected,
      actual: computed,
      shortCode: shortDigest(computed),
      sealedAt: sealedAt || null,
      appVersion: appVersion || null,
      signatureVerified: false,
      reason: ok ? 'legacyV1Sha256' : 'hashMismatch',
    };
  }

  // Hardened v2 verification path
  if (version === SEAL_VERSION_V2) {
    const algorithm = typeof seal.algorithm === 'string' ? seal.algorithm : '';
    const chainHead = typeof seal.chainHead === 'string' ? seal.chainHead : '';
    const kid = typeof seal.kid === 'string' ? seal.kid : null;
    const publicKeyJwk = (
      seal.publicKeyJwk && typeof seal.publicKeyJwk === 'object' && !Array.isArray(seal.publicKeyJwk)
    )
      ? (seal.publicKeyJwk as JsonWebKey)
      : null;
    const signature = typeof seal.signature === 'string' ? seal.signature : null;

    if (algorithm !== SEAL_ALGORITHM_V2 && algorithm !== SEAL_ALGORITHM_V2_CHAIN_ONLY) {
      return { status: 'tampered', valid: false, version: 2, algorithm, reason: 'unsupportedAlgorithm' };
    }

    let canonical: string;
    let computed: string;
    try {
      canonical = buildV2SealInput(cleanBundle, {
        version: SEAL_VERSION_V2,
        algorithm,
        appVersion,
        sealedAt,
        chainHead,
        kid,
        publicKeyJwk,
      });
      computed = await sha256Hex(canonical);
    } catch {
      return { status: 'tampered', valid: false, version: 2, reason: 'unserializable' };
    }

    if (computed !== expected) {
      return {
        status: 'tampered',
        valid: false,
        version: 2,
        algorithm,
        expected,
        actual: computed,
        shortCode: shortDigest(computed),
        sealedAt: sealedAt || null,
        appVersion: appVersion || null,
        chainHead: chainHead || null,
        kid,
        signatureVerified: false,
        reason: 'hashMismatch',
      };
    }

    if (algorithm === SEAL_ALGORITHM_V2_CHAIN_ONLY) {
      return {
        status: 'legacy-verified',
        valid: true,
        version: 2,
        algorithm,
        expected,
        actual: computed,
        shortCode: shortDigest(computed),
        sealedAt: sealedAt || null,
        appVersion: appVersion || null,
        chainHead: chainHead || null,
        kid,
        signatureVerified: false,
        reason: 'chainOnlyNoSignature',
      };
    }

    if (!signature || !publicKeyJwk || !kid) {
      return {
        status: 'tampered',
        valid: false,
        version: 2,
        algorithm,
        expected,
        actual: computed,
        shortCode: shortDigest(computed),
        sealedAt: sealedAt || null,
        appVersion: appVersion || null,
        chainHead: chainHead || null,
        kid,
        signatureVerified: false,
        reason: 'missingSignatureMaterial',
      };
    }

    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof subtle.importKey !== 'function' || typeof subtle.verify !== 'function') {
      return {
        status: 'legacy-verified',
        valid: true,
        version: 2,
        algorithm,
        expected,
        actual: computed,
        shortCode: shortDigest(computed),
        sealedAt: sealedAt || null,
        appVersion: appVersion || null,
        chainHead: chainHead || null,
        kid,
        signatureVerified: false,
        reason: 'subtleUnavailable',
      };
    }

    try {
      const pubKey = await subtle.importKey(
        'jwk',
        publicKeyJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      const sigOk = await subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        pubKey,
        toArrayBuffer(base64ToBytes(signature)),
        toArrayBuffer(new TextEncoder().encode(canonical)),
      );
      return {
        status: sigOk ? 'verified' : 'tampered',
        valid: sigOk,
        version: 2,
        algorithm,
        expected,
        actual: computed,
        shortCode: shortDigest(computed),
        sealedAt: sealedAt || null,
        appVersion: appVersion || null,
        chainHead: chainHead || null,
        kid,
        signatureVerified: sigOk,
        reason: sigOk ? 'ecdsaP256Verified' : 'invalidSignature',
      };
    } catch {
      return {
        status: 'tampered',
        valid: false,
        version: 2,
        algorithm,
        expected,
        actual: computed,
        shortCode: shortDigest(computed),
        sealedAt: sealedAt || null,
        appVersion: appVersion || null,
        chainHead: chainHead || null,
        kid,
        signatureVerified: false,
        reason: 'signatureVerificationError',
      };
    }
  }

  return {
    status: 'tampered',
    valid: false,
    version,
    reason: 'unsupportedSealVersion',
  };
}

function isUsableEntry(e: unknown): e is HistoryEntryLike {
  return Boolean(e) && typeof e === 'object' && typeof (e as HistoryEntryLike).kind === 'string';
}

/**
 * Parse a v1 or v2 JSON backup bundle into full structured sections.
 */
export function parseBundle(text: string): ParseBundleResult {
  const empty = (code: ParseBundleResult['code']): ParseBundleResult => ({
    ok: false,
    code,
    version: 0,
    entries: [],
    dropped: 0,
    groups: [],
    fieldTemplate: [],
    customRecipes: [],
    activePipettes: [],
    inventory: [],
    timers: [],
  });

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return empty('notJson');
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return empty('notBundle');
  }
  const obj = data as Record<string, unknown>;
  if (obj.format !== BUNDLE_FORMAT) {
    return empty('wrongFormat');
  }
  if (!Number.isInteger(obj.version) || (obj.version as number) < 1) {
    return empty('badVersion');
  }
  if ((obj.version as number) > BUNDLE_VERSION) {
    return empty('newerVersion');
  }
  if (!Array.isArray(obj.entries)) {
    return empty('notBundle');
  }

  const entries = obj.entries.filter(isUsableEntry);
  return {
    ok: true,
    code: null,
    version: obj.version as number,
    entries,
    dropped: obj.entries.length - entries.length,
    groups: Array.isArray(obj.groups) ? obj.groups : [],
    fieldTemplate: Array.isArray(obj.fieldTemplate) ? obj.fieldTemplate : [],
    customRecipes: Array.isArray(obj.customRecipes) ? obj.customRecipes : [],
    activePipettes: Array.isArray(obj.activePipettes) ? obj.activePipettes : [],
    inventory: Array.isArray(obj.inventory)
      ? obj.inventory.filter((x) => x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string')
      : [],
    timers: Array.isArray(obj.timers)
      ? obj.timers.filter((x) => x && typeof x === 'object' && Number.isFinite(Number((x as { endAt?: unknown }).endAt)))
      : [],
    ...(Array.isArray(obj.workflows) ? {
      workflows: obj.workflows.filter((item) => item && typeof item === 'object' &&
        typeof (item as { id?: unknown }).id === 'string' && Array.isArray((item as { steps?: unknown }).steps)),
    } : {}),
  };
}

/* ============================================================================
 * Markdown Export (`toMarkdown`)
 * ========================================================================== */

interface MetaFieldDef {
  key: string;
  label: { zh?: string; en?: string };
}

interface DisclaimerPoint {
  titleZh?: string;
  titleEn: string;
  zh: string;
  en: string;
}

interface ProcedureCard {
  title: string;
  summary?: string;
  steps: string[];
}

const escapeMd = (s: unknown): string => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

function usedMetaFields(entries: ReadonlyArray<HistoryEntryLike>): MetaFieldDef[] {
  const seen = new Set<string>();
  for (const e of entries) {
    if (e?.meta && typeof e.meta === 'object') {
      for (const k of Object.keys(e.meta)) seen.add(k);
    }
  }
  const template = (getTemplate() as MetaFieldDef[]) ?? [];
  const ordered = template.filter((f) => seen.has(f.key));
  const orphans = [...seen]
    .filter((k) => !templateField(template, k))
    .map((k): MetaFieldDef => ({ key: k, label: { zh: k, en: k } }));
  return [...ordered, ...orphans];
}

function markdownHeader(
  entries: ReadonlyArray<HistoryEntryLike>,
  locale: ExportLocale,
  now: Date,
): string[] {
  const zh = locale !== 'en';
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
  const when = now instanceof Date ? now : new Date();
  const stamp = Number.isNaN(when.getTime()) ? '' : formatLocalStamp(when.toISOString(), locale);
  const rows: Array<[string, string]> = [
    [zh ? '软件' : 'Software', `Lab Calc${version ? ` ${version}` : ''}`],
    [zh ? '导出时间' : 'Exported', stamp],
    [zh ? '记录条数' : 'Records', String(entries.length)],
    [zh ? '数据格式版本' : 'Data format version', String(BUNDLE_VERSION)],
  ];
  const label = zh ? '项目' : 'Item';
  const value = zh ? '内容' : 'Value';
  return [
    `| ${label} | ${value} |`,
    '|---|---|',
    ...rows.filter(([, v]) => v !== '').map(([k, v]) => `| ${escapeMd(k)} | ${escapeMd(v)} |`),
    '',
  ];
}

function markdownRecipes(
  entries: ReadonlyArray<HistoryEntryLike>,
  locale: ExportLocale,
): string[] {
  const cards = (proceduresFor(entries, locale) as ProcedureCard[]) ?? [];
  if (cards.length === 0) return [];
  const zh = locale !== 'en';
  const heading = zh ? '配制步骤' : 'Preparation steps';
  const from = zh ? '对应记录' : 'Record';
  const out = [`## ${heading}`, ''];

  for (const card of cards) {
    out.push(`### ${card.title}`, '');
    if (card.summary) out.push(`> ${from}: ${escapeMd(card.summary)}`, '');
    card.steps.forEach((step, i) => out.push(`${i + 1}. ${step}`));
    out.push('');
  }
  return out;
}

function markdownNotes(
  entries: ReadonlyArray<HistoryEntryLike>,
  locale: ExportLocale,
  fields: ReadonlyArray<MetaFieldDef>,
): string[] {
  const zh = locale !== 'en';
  const points = DISCLAIMER_POINTS as DisclaimerPoint[];
  const findPoint = (titleEn: string): DisclaimerPoint | undefined =>
    points.find((p) => p.titleEn === titleEn);
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

  const L = zh
    ? {
      use: '用途限制',
      limits: '已校正的与未建模的',
      unc: '不确定度',
      verify: '核对结果',
      storage: '记录存放',
      software: '软件',
      records: '记录条数',
      fields: '记录字段',
    }
    : {
      use: 'Intended use',
      limits: 'Corrected and not modelled',
      unc: 'Uncertainty',
      verify: 'Verify results',
      storage: 'Where the records live',
      software: 'Software',
      records: 'Records',
      fields: 'Record fields',
    };

  const section = (heading: string, p: DisclaimerPoint | undefined): string[] => {
    if (!p) return [];
    return [`### ${heading}`, '', `**${zh ? (p.titleZh ?? p.titleEn) : p.titleEn}**`, '', zh ? p.zh : p.en, ''];
  };

  return [
    '---',
    '',
    ...section(L.use, findPoint('Educational use only')),
    ...section(L.use, findPoint('Not for clinical, diagnostic, or production use')),
    ...section(L.limits, findPoint('The model is simplified')),
    ...section(L.unc, findPoint('Results carry an uncertainty')),
    ...section(L.verify, findPoint('Verify results yourself')),
    ...section(L.storage, findPoint('Records are stored locally — back them up')),
    `- ${L.software}: Lab Calc${version ? ` ${version}` : ''}`,
    `- ${L.records}: ${entries.length}`,
    ...(fields.length > 0
      ? [`- ${L.fields}: ${fields.map((f) => `${labelOf(f, locale)} (${f.key})`).join(', ')}`]
      : []),
  ];
}

export function toMarkdown(
  entries: ReadonlyArray<HistoryEntryLike> | null | undefined,
  locale: ExportLocale = 'zh',
  now = new Date(),
): string {
  const list = entries ?? [];
  const fields = usedMetaFields(list);
  const noteLabel = locale === 'en' ? 'Note' : '备注';
  const baseCols = locale === 'en' ? CSV_COLUMNS_EN : CSV_COLUMNS_ZH;
  const columns = [...baseCols, noteLabel, ...fields.map((f) => labelOf(f, locale) as string)];
  const header = `| ${columns.map(escapeMd).join(' | ')} |`;
  const sep = `|${columns.map(() => '---').join('|')}|`;
  const rows = list.map((e) => {
    const cells = [
      formatLocalStamp(e?.at, locale),
      formatKindName(e?.kind, locale),
      e?.summary ?? '',
      flattenRecordFields(e?.inputs, locale),
      flattenRecordFields(e?.outputs, locale),
      e?.note ?? '',
      ...fields.map((f) => e?.meta?.[f.key] ?? ''),
    ];
    return `| ${cells.map(escapeMd).join(' | ')} |`;
  });

  return [
    ...markdownHeader(list, locale, now),
    header,
    sep,
    ...rows,
    '',
    ...markdownRecipes(list, locale),
    ...markdownNotes(list, locale, fields),
  ].join('\n');
}
