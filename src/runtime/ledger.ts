/**
 * Local-first IndexedDB Append-Only Audit Ledger + Non-Extractable WebCrypto ECDSA P-256.
 *
 * Design invariants:
 * - Zero bare `localStorage` access: all preference and legacy reads are wrapped
 *   in `try/catch` with an in-memory fallback so Safari private mode and locked
 *   WebViews never throw `SecurityError`.
 * - Zero `await` inside an IndexedDB `readwrite` transaction: canonical SHA-256
 *   hashing and `crypto.subtle.sign` ALWAYS execute before opening the IDB
 *   transaction (prevents `TransactionInactiveError`).
 * - Writes are serialized across tabs via `navigator.locks.request('lab-calc-ledger-write')`
 *   with an in-memory promise mutex fallback when Web Locks is unavailable.
 * - 4-stage lossless migration from legacy `localStorage` keys NEVER deletes the
 *   original keys (frozen rollback safety net) and honours `?storage=legacy`.
 * - Honest cryptographic downgrade: when `crypto.subtle` is absent (e.g. plaintext
 *   LAN `http://`), events record `scheme: 'sha256-chain-insecure-context'` with
 *   pure-JS SHA-256 hash chaining rather than faking signatures.
 */

export const LEDGER_DB_NAME = 'lab-calc-ledger';
export const LEDGER_DB_VERSION = 1;
export const LEDGER_WRITE_LOCK = 'lab-calc-ledger-write';
export const GENESIS_HASH = '0'.repeat(64);

export const LEGACY_KEYS = {
  history: 'lab-calc.history.v1',
  historyAlt: 'lab-calc-history',
  groups: 'lab-calc.groups.v1',
  fieldTemplate: 'lab-calc.field-template.v1',
  customRecipes: 'labcalc.customRecipes.v1',
  activePipettes: 'lab-calc:pipettes',
  inventory: 'lab-calc.inventory.v1',
  timers: 'lab-calc.timers.v1',
} as const;

export type LedgerScheme = 'ecdsa-p256-sha256' | 'sha256-chain-insecure-context';

export type SnapshotId =
  | 'history'
  | 'groups'
  | 'fieldTemplate'
  | 'customRecipes'
  | 'activePipettes';

export type LedgerEventType =
  | 'MIGRATION_IMPORT_V1'
  | 'HISTORY_ADD'
  | 'HISTORY_REMOVE'
  | 'HISTORY_RESTORE'
  | 'HISTORY_UPDATE'
  | 'HISTORY_CLEAR'
  | 'HISTORY_REPLACE'
  | 'GROUPS_SET'
  | 'FIELD_TEMPLATE_SET'
  | 'CUSTOM_RECIPES_SET'
  | 'ACTIVE_PIPETTES_SET'
  | 'BUNDLE_IMPORT'
  | (string & {});

export interface LedgerEvent {
  seq: number;
  ts: string;
  actor: string;
  type: LedgerEventType;
  payload: unknown;
  prevHash: string;
  hash: string;
  sig: string | null;
  kid: string | null;
  scheme: LedgerScheme;
}

export interface SnapshotRecord<T = unknown> {
  id: SnapshotId;
  seq: number;
  updatedAt: string;
  data: T;
}

export interface KeystoreRecord {
  kid: string;
  algorithm: 'ECDSA-P256-SHA256';
  createdAt: string;
  keyPair: CryptoKeyPair;
  publicKeyJwk: JsonWebKey | null;
}

export interface MigrationMetaRecord {
  key: 'status';
  status: 'idb_primary' | 'legacy_fallback';
  migratedAt: string;
  v1Count: number;
  chainHead: string;
  lastSeq: number;
  reason?: string;
}

export interface LegacySnapshotBundle {
  history: unknown[];
  groups: unknown[];
  fieldTemplate: unknown[];
  customRecipes: unknown[];
  activePipettes: unknown[];
  inventory: unknown[];
  timers: unknown[];
}

export interface ChainVerificationResult {
  valid: boolean;
  count: number;
  chainHead: string;
  brokenAtSeq: number | null;
  reason: string | null;
  signedCount: number;
  insecureCount: number;
}

export interface LedgerSigningContext {
  chainHead: string;
  lastSeq: number;
  kid: string | null;
  publicKeyJwk: JsonWebKey | null;
  scheme: LedgerScheme;
  sign: ((data: Uint8Array) => Promise<string | null>) | null;
}

export interface AppendEventInput {
  type: LedgerEventType;
  payload: unknown;
  actor?: string;
  ts?: string;
  snapshots?: Partial<Record<SnapshotId, unknown>>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/* ============================================================================
 * Safe localStorage Preferences Wrapper (zero bare localStorage throws)
 * ========================================================================== */

const memoryPrefs = new Map<string, string>();

function getSafeLocalStorage(candidate?: StorageLike | null): StorageLike | null {
  try {
    const s = candidate ?? (typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined);
    if (!s || typeof s.getItem !== 'function' || typeof s.setItem !== 'function') return null;
    return s;
  } catch {
    return null;
  }
}

export function safePrefGet(key: string, fallback: string, storage?: StorageLike | null): string;
export function safePrefGet(key: string, fallback?: null, storage?: StorageLike | null): string | null;
export function safePrefGet(
  key: string,
  fallback: string | null = null,
  storage?: StorageLike | null,
): string | null {
  try {
    const s = getSafeLocalStorage(storage);
    if (s) {
      const val = s.getItem(key);
      if (val !== null) return val;
    }
  } catch {
    // Fall through to in-memory map on SecurityError / QuotaExceededError.
  }
  return memoryPrefs.has(key) ? (memoryPrefs.get(key) ?? fallback) : fallback;
}

export function safePrefSet(
  key: string,
  value: string,
  storage?: StorageLike | null,
): boolean {
  const str = String(value);
  memoryPrefs.set(key, str);
  try {
    const s = getSafeLocalStorage(storage);
    if (!s) return false;
    s.setItem(key, str);
    return true;
  } catch {
    return false;
  }
}

export function safePrefRemove(
  key: string,
  storage?: StorageLike | null,
): boolean {
  memoryPrefs.delete(key);
  try {
    const s = getSafeLocalStorage(storage);
    if (!s) return false;
    s.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function safePrefGetJson<T>(
  key: string,
  fallback: T,
  storage?: StorageLike | null,
): T {
  const raw = safePrefGet(key, null, storage);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function safePrefSetJson(
  key: string,
  value: unknown,
  storage?: StorageLike | null,
): boolean {
  try {
    return safePrefSet(key, JSON.stringify(value), storage);
  } catch {
    return false;
  }
}

/* ============================================================================
 * RFC 8785 JCS Canonicalization + SHA-256 (WebCrypto + Pure-JS Fallback)
 * ========================================================================== */

function isOmittable(value: unknown): boolean {
  const t = typeof value;
  return value === undefined || t === 'function' || t === 'symbol';
}

function serializeJcsValue(raw: unknown): string | undefined {
  let value = raw;
  if (
    value !== null
    && typeof value === 'object'
    && 'toJSON' in value
    && typeof (value as { toJSON?: unknown }).toJSON === 'function'
  ) {
    value = (value as { toJSON: () => unknown }).toJSON();
  }

  if (value === null) return 'null';
  if (isOmittable(value)) return undefined;

  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    const num = value as number;
    if (!Number.isFinite(num)) {
      throw new Error(`RFC 8785 JCS cannot serialize non-finite number: ${num}`);
    }
    return Object.is(num, -0) ? '0' : JSON.stringify(num);
  }
  if (t === 'bigint') {
    throw new TypeError('RFC 8785 JCS cannot serialize BigInt');
  }

  if (Array.isArray(value)) {
    const parts = new Array<string>(value.length);
    for (let i = 0; i < value.length; i += 1) {
      const serialized = serializeJcsValue(value[i]);
      parts[i] = serialized === undefined ? 'null' : serialized;
    }
    return `[${parts.join(',')}]`;
  }

  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries: string[] = [];
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    const serialized = serializeJcsValue(record[key]);
    if (serialized !== undefined) {
      entries.push(`${JSON.stringify(key)}:${serialized}`);
    }
  }
  return `{${entries.join(',')}}`;
}

export function canonicalizeJcs(value: unknown): string {
  const out = serializeJcsValue(value);
  return out === undefined ? 'null' : out;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256BytesFallback(bytes: Uint8Array): string {
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export function bytesToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const subtle = getSubtleCrypto();
  if (subtle && typeof subtle.digest === 'function') {
    const digest = await subtle.digest('SHA-256', toArrayBuffer(bytes));
    return bytesToHex(digest);
  }
  return sha256BytesFallback(bytes);
}

export function shortDigest(hex: string): string {
  const clean = String(hex ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 12);
  if (!clean) return '';
  const groups = clean.match(/.{1,4}/g);
  return groups ? groups.join('-') : clean;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let part = '';
    for (let j = 0; j < slice.length; j += 1) {
      part += String.fromCharCode(slice[j]!);
    }
    binary += part;
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getSubtleCrypto(): SubtleCrypto | null {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    return subtle;
  } catch {
    return null;
  }
}

function hasEcdsaSupport(): boolean {
  const subtle = getSubtleCrypto();
  return Boolean(
    subtle
    && typeof subtle.generateKey === 'function'
    && typeof subtle.sign === 'function'
    && typeof subtle.verify === 'function',
  );
}

/* ============================================================================
 * Write Lock (navigator.locks with in-memory mutex fallback)
 * ========================================================================== */

let inMemoryMutexTail: Promise<void> = Promise.resolve();

async function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const navLocks = (globalThis.navigator as Navigator & {
    locks?: {
      request: <R>(name: string, callback: () => Promise<R>) => Promise<R>;
    };
  } | undefined)?.locks;

  if (navLocks && typeof navLocks.request === 'function') {
    return navLocks.request(LEDGER_WRITE_LOCK, fn);
  }

  let release!: () => void;
  const prev = inMemoryMutexTail;
  inMemoryMutexTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

/* ============================================================================
 * IndexedDB Helpers
 * ========================================================================== */

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'));
  });
}

function isLegacyForcedByUrl(): boolean {
  try {
    const search = globalThis.location?.search;
    if (!search) return false;
    return new URLSearchParams(search).get('storage') === 'legacy';
  } catch {
    return false;
  }
}

function openLedgerDb(dbName = LEDGER_DB_NAME): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof globalThis.indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = globalThis.indexedDB.open(dbName, LEDGER_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('events')) {
        db.createObjectStore('events', { keyPath: 'seq', autoIncrement: false });
      }
      if (!db.objectStoreNames.contains('snapshots')) {
        db.createObjectStore('snapshots', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('keystore')) {
        db.createObjectStore('keystore', { keyPath: 'kid' });
      }
      if (!db.objectStoreNames.contains('migration_meta')) {
        db.createObjectStore('migration_meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB open blocked by another tab'));
  });
}

function buildEventCanonical(fields: {
  seq: number;
  ts: string;
  actor: string;
  type: LedgerEventType;
  payload: unknown;
  prevHash: string;
  kid: string | null;
  scheme: LedgerScheme;
}): string {
  return canonicalizeJcs({
    seq: fields.seq,
    ts: fields.ts,
    actor: fields.actor,
    type: fields.type,
    payload: fields.payload,
    prevHash: fields.prevHash,
    kid: fields.kid,
    scheme: fields.scheme,
  });
}

function readLegacyArray(key: string, storage?: StorageLike | null): unknown[] {
  const parsed = safePrefGetJson<unknown>(key, [], storage);
  return Array.isArray(parsed) ? parsed : [];
}

export function readLegacySnapshotBundle(storage?: StorageLike | null): LegacySnapshotBundle {
  const primaryHistory = readLegacyArray(LEGACY_KEYS.history, storage);
  const altHistory = primaryHistory.length > 0
    ? []
    : readLegacyArray(LEGACY_KEYS.historyAlt, storage);
  const history = primaryHistory.length > 0 ? primaryHistory : altHistory;

  return {
    history,
    groups: readLegacyArray(LEGACY_KEYS.groups, storage),
    fieldTemplate: readLegacyArray(LEGACY_KEYS.fieldTemplate, storage),
    customRecipes: readLegacyArray(LEGACY_KEYS.customRecipes, storage),
    activePipettes: readLegacyArray(LEGACY_KEYS.activePipettes, storage),
    inventory: readLegacyArray(LEGACY_KEYS.inventory, storage),
    timers: readLegacyArray(LEGACY_KEYS.timers, storage),
  };
}

function countLegacyRecords(bundle: LegacySnapshotBundle): number {
  return (
    bundle.history.length
    + bundle.groups.length
    + bundle.fieldTemplate.length
    + bundle.customRecipes.length
    + bundle.activePipettes.length
  );
}

/* ============================================================================
 * Ledger Client
 * ========================================================================== */

export interface LedgerOptions {
  dbName?: string;
  legacyStorage?: StorageLike | null;
  forceLegacy?: boolean;
  actor?: string;
}

export class AuditLedger {
  private readonly dbName: string;
  private readonly legacyStorage: StorageLike | null | undefined;
  private readonly forceLegacy: boolean;
  private readonly defaultActor: string;

  private db: IDBDatabase | null = null;
  private mode: 'idb_primary' | 'legacy_fallback' = 'legacy_fallback';
  private meta: MigrationMetaRecord | null = null;
  private cachedKey: KeystoreRecord | null = null;

  // Fallback in-memory ledger state when IDB is unavailable or `?storage=legacy`.
  private fallbackEvents: LedgerEvent[] = [];
  private fallbackSnapshots = new Map<SnapshotId, SnapshotRecord>();

  constructor(options: LedgerOptions = {}) {
    this.dbName = options.dbName ?? LEDGER_DB_NAME;
    this.legacyStorage = options.legacyStorage;
    this.forceLegacy = Boolean(options.forceLegacy);
    this.defaultActor = options.actor ?? 'local-user';
  }

  get status(): 'idb_primary' | 'legacy_fallback' {
    return this.mode;
  }

  get migrationMeta(): MigrationMetaRecord | null {
    return this.meta;
  }

  /**
   * Initialize the ledger, running the 4-stage lossless migration on first boot.
   * Never throws on blocked IndexedDB or Safari private mode.
   */
  async init(): Promise<MigrationMetaRecord> {
    if (this.forceLegacy || isLegacyForcedByUrl()) {
      return this.activateLegacyFallback('forced_legacy_flag');
    }

    try {
      this.db = await openLedgerDb(this.dbName);
    } catch (err) {
      return this.activateLegacyFallback(
        err instanceof Error ? err.message : 'indexeddb_open_failed',
      );
    }

    try {
      return await withWriteLock(() => this.runFourStageBootstrap());
    } catch (err) {
      this.closeDbQuietly();
      return this.activateLegacyFallback(
        err instanceof Error ? err.message : 'migration_failed',
      );
    }
  }

  close(): void {
    this.closeDbQuietly();
  }

  private closeDbQuietly(): void {
    try {
      this.db?.close();
    } catch {
      // ignore close errors
    }
    this.db = null;
  }

  private activateLegacyFallback(reason: string): MigrationMetaRecord {
    this.mode = 'legacy_fallback';
    const legacy = readLegacySnapshotBundle(this.legacyStorage);
    const now = new Date().toISOString();

    const snapshotMap: Record<SnapshotId, unknown> = {
      history: legacy.history,
      groups: legacy.groups,
      fieldTemplate: legacy.fieldTemplate,
      customRecipes: legacy.customRecipes,
      activePipettes: legacy.activePipettes,
    };

    for (const [id, data] of Object.entries(snapshotMap) as Array<[SnapshotId, unknown]>) {
      this.fallbackSnapshots.set(id, { id, seq: 0, updatedAt: now, data });
    }

    this.meta = {
      key: 'status',
      status: 'legacy_fallback',
      migratedAt: now,
      v1Count: countLegacyRecords(legacy),
      chainHead: GENESIS_HASH,
      lastSeq: 0,
      reason,
    };
    return this.meta;
  }

  /**
   * 4-stage lossless migration from legacy localStorage into IndexedDB.
   * Original localStorage keys are NEVER deleted (frozen rollback safety net).
   */
  private async runFourStageBootstrap(): Promise<MigrationMetaRecord> {
    const db = this.db!;
    const existingMeta = await this.readMetaFromDb(db);
    if (existingMeta && existingMeta.status === 'idb_primary') {
      this.mode = 'idb_primary';
      this.meta = existingMeta;
      await this.ensureSigningKey(db);
      return existingMeta;
    }

    // Stage 1: Read legacy localStorage snapshot (without mutating or deleting).
    const legacyBundle = readLegacySnapshotBundle(this.legacyStorage);
    const v1Count = countLegacyRecords(legacyBundle);
    const now = new Date().toISOString();

    // Ensure signing key exists BEFORE opening any event write transaction.
    const keyRecord = await this.ensureSigningKey(db);

    // Check if an interrupted migration already wrote seq = 1.
    const existingEvents = await this.readAllEventsFromDb(db);
    let headEvent = existingEvents[existingEvents.length - 1];

    // Stage 2: Emit seq = 1 MIGRATION_IMPORT_V1 (compute hash & sig outside IDB tx!).
    if (!headEvent) {
      const prepared = await this.prepareEvent({
        seq: 1,
        ts: now,
        actor: 'system:migration',
        type: 'MIGRATION_IMPORT_V1',
        payload: {
          schema: 'v1-localStorage-snapshot',
          v1Count,
          counts: {
            history: legacyBundle.history.length,
            groups: legacyBundle.groups.length,
            fieldTemplate: legacyBundle.fieldTemplate.length,
            customRecipes: legacyBundle.customRecipes.length,
            activePipettes: legacyBundle.activePipettes.length,
          },
          data: legacyBundle,
        },
        prevHash: GENESIS_HASH,
        keyRecord,
      });

      const tx = db.transaction(['events'], 'readwrite');
      tx.objectStore('events').put(prepared);
      await txDone(tx);
      headEvent = prepared;
    }

    // Stage 3: Verify count + 100% hash/signature chain integrity from persisted IDB.
    const verification = await this.verifyChainFromDb(db);
    const firstEvent = (await this.readAllEventsFromDb(db))[0];
    const importedData = (firstEvent?.payload as { data?: LegacySnapshotBundle } | undefined)?.data;
    const importedCount = importedData ? countLegacyRecords(importedData) : -1;

    if (!verification.valid || importedCount !== v1Count) {
      throw new Error(
        `Stage 3 verification failed (valid=${verification.valid}, imported=${importedCount}, expected=${v1Count})`,
      );
    }

    // Stage 4: Materialize instant cold-boot snapshots and promote to idb_primary.
    const finalMeta: MigrationMetaRecord = {
      key: 'status',
      status: 'idb_primary',
      migratedAt: now,
      v1Count,
      chainHead: headEvent.hash,
      lastSeq: headEvent.seq,
    };

    const snapTx = db.transaction(['snapshots', 'migration_meta'], 'readwrite');
    const snapStore = snapTx.objectStore('snapshots');
    const snapEntries: Array<[SnapshotId, unknown]> = [
      ['history', legacyBundle.history],
      ['groups', legacyBundle.groups],
      ['fieldTemplate', legacyBundle.fieldTemplate],
      ['customRecipes', legacyBundle.customRecipes],
      ['activePipettes', legacyBundle.activePipettes],
    ];
    for (const [id, data] of snapEntries) {
      const rec: SnapshotRecord = { id, seq: headEvent.seq, updatedAt: now, data };
      snapStore.put(rec);
    }
    snapTx.objectStore('migration_meta').put(finalMeta);
    await txDone(snapTx);

    // Note: legacy localStorage keys are intentionally preserved untouched.
    this.mode = 'idb_primary';
    this.meta = finalMeta;
    return finalMeta;
  }

  /**
   * Ensure an ECDSA P-256 non-extractable keypair exists in `keystore`.
   * Key generation runs outside any IDB transaction.
   */
  private async ensureSigningKey(db: IDBDatabase): Promise<KeystoreRecord | null> {
    if (this.cachedKey) return this.cachedKey;

    const readTx = db.transaction(['keystore'], 'readonly');
    const allKeys = await reqToPromise(readTx.objectStore('keystore').getAll()) as KeystoreRecord[];
    if (allKeys.length > 0 && allKeys[0]?.keyPair?.privateKey) {
      this.cachedKey = allKeys[0]!;
      return this.cachedKey;
    }

    if (!hasEcdsaSupport()) {
      return null;
    }

    const subtle = getSubtleCrypto()!;
    const keyPair = await subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, // Non-extractable private key stored directly via structured clone!
      ['sign', 'verify'],
    );

    let publicKeyJwk: JsonWebKey | null = null;
    try {
      publicKeyJwk = await subtle.exportKey('jwk', keyPair.publicKey);
    } catch {
      publicKeyJwk = null;
    }

    const thumbprintSource = publicKeyJwk
      ? canonicalizeJcs({ crv: publicKeyJwk.crv, kty: publicKeyJwk.kty, x: publicKeyJwk.x, y: publicKeyJwk.y })
      : `p256-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const kid = `lc-p256-${(await sha256Hex(thumbprintSource)).slice(0, 16)}`;

    const record: KeystoreRecord = {
      kid,
      algorithm: 'ECDSA-P256-SHA256',
      createdAt: new Date().toISOString(),
      keyPair,
      publicKeyJwk,
    };

    const writeTx = db.transaction(['keystore'], 'readwrite');
    writeTx.objectStore('keystore').put(record);
    await txDone(writeTx);

    this.cachedKey = record;
    return record;
  }

  /**
   * Compute canonical hash and ECDSA signature strictly OUTSIDE any IDB transaction.
   */
  private async prepareEvent(args: {
    seq: number;
    ts: string;
    actor: string;
    type: LedgerEventType;
    payload: unknown;
    prevHash: string;
    keyRecord: KeystoreRecord | null;
  }): Promise<LedgerEvent> {
    const subtle = getSubtleCrypto();
    const canSign = Boolean(subtle && args.keyRecord?.keyPair?.privateKey);
    const scheme: LedgerScheme = canSign ? 'ecdsa-p256-sha256' : 'sha256-chain-insecure-context';
    const kid = canSign ? args.keyRecord!.kid : null;

    const canonical = buildEventCanonical({
      seq: args.seq,
      ts: args.ts,
      actor: args.actor,
      type: args.type,
      payload: args.payload,
      prevHash: args.prevHash,
      kid,
      scheme,
    });
    const hash = await sha256Hex(canonical);

    let sig: string | null = null;
    if (canSign && subtle && args.keyRecord) {
      const msgBytes = new TextEncoder().encode(canonical);
      const rawSig = await subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        args.keyRecord.keyPair.privateKey,
        toArrayBuffer(msgBytes),
      );
      sig = bytesToBase64(new Uint8Array(rawSig));
    }

    return {
      seq: args.seq,
      ts: args.ts,
      actor: args.actor,
      type: args.type,
      payload: args.payload,
      prevHash: args.prevHash,
      hash,
      sig,
      kid,
      scheme,
    };
  }

  /**
   * Append an immutable event (and optional materialized snapshot updates).
   * Serialized by `navigator.locks` (or in-memory mutex). Hash + WebCrypto sign
   * always finish before opening the `readwrite` transaction.
   */
  async appendEvent(input: AppendEventInput): Promise<LedgerEvent> {
    return withWriteLock(async () => {
      const ts = input.ts ?? new Date().toISOString();
      const actor = input.actor ?? this.defaultActor;

      if (this.mode !== 'idb_primary' || !this.db) {
        const last = this.fallbackEvents[this.fallbackEvents.length - 1];
        const seq = (last?.seq ?? 0) + 1;
        const prevHash = last?.hash ?? GENESIS_HASH;
        const event = await this.prepareEvent({
          seq,
          ts,
          actor,
          type: input.type,
          payload: input.payload,
          prevHash,
          keyRecord: null,
        });
        this.fallbackEvents.push(event);
        if (input.snapshots) {
          for (const [id, data] of Object.entries(input.snapshots) as Array<[SnapshotId, unknown]>) {
            this.fallbackSnapshots.set(id, { id, seq, updatedAt: ts, data });
            this.mirrorLegacySnapshot(id, data);
          }
        }
        if (this.meta) {
          this.meta = { ...this.meta, chainHead: event.hash, lastSeq: seq };
        }
        return event;
      }

      const db = this.db;
      const keyRecord = await this.ensureSigningKey(db);

      // Step 1: Read tail in a short readonly tx.
      const tail = await this.readTailFromDb(db);
      const nextSeq = tail.seq + 1;

      // Step 2: Compute SHA-256 + ECDSA signature OUTSIDE any IDB transaction.
      const event = await this.prepareEvent({
        seq: nextSeq,
        ts,
        actor,
        type: input.type,
        payload: input.payload,
        prevHash: tail.hash,
        keyRecord,
      });

      const updatedMeta: MigrationMetaRecord = {
        key: 'status',
        status: 'idb_primary',
        migratedAt: this.meta?.migratedAt ?? ts,
        v1Count: this.meta?.v1Count ?? 0,
        chainHead: event.hash,
        lastSeq: nextSeq,
      };

      // Step 3: Commit synchronously inside a single readwrite IDB transaction.
      const tx = db.transaction(['events', 'snapshots', 'migration_meta'], 'readwrite');
      tx.objectStore('events').add(event);
      if (input.snapshots) {
        const snapStore = tx.objectStore('snapshots');
        for (const [id, data] of Object.entries(input.snapshots) as Array<[SnapshotId, unknown]>) {
          const rec: SnapshotRecord = { id, seq: nextSeq, updatedAt: ts, data };
          snapStore.put(rec);
        }
      }
      tx.objectStore('migration_meta').put(updatedMeta);
      await txDone(tx);

      this.meta = updatedMeta;
      return event;
    });
  }

  private mirrorLegacySnapshot(id: SnapshotId, data: unknown): void {
    const keyMap: Record<SnapshotId, string> = {
      history: LEGACY_KEYS.history,
      groups: LEGACY_KEYS.groups,
      fieldTemplate: LEGACY_KEYS.fieldTemplate,
      customRecipes: LEGACY_KEYS.customRecipes,
      activePipettes: LEGACY_KEYS.activePipettes,
    };
    safePrefSetJson(keyMap[id], data, this.legacyStorage);
  }

  async getSnapshot<T = unknown>(id: SnapshotId, fallback: T): Promise<T> {
    if (this.mode !== 'idb_primary' || !this.db) {
      const rec = this.fallbackSnapshots.get(id);
      return rec ? (rec.data as T) : fallback;
    }
    const tx = this.db.transaction(['snapshots'], 'readonly');
    const rec = await reqToPromise(tx.objectStore('snapshots').get(id)) as SnapshotRecord<T> | undefined;
    return rec ? rec.data : fallback;
  }

  async getAllSnapshots(): Promise<Record<SnapshotId, unknown>> {
    const [history, groups, fieldTemplate, customRecipes, activePipettes] = await Promise.all([
      this.getSnapshot<unknown[]>('history', []),
      this.getSnapshot<unknown[]>('groups', []),
      this.getSnapshot<unknown[]>('fieldTemplate', []),
      this.getSnapshot<unknown[]>('customRecipes', []),
      this.getSnapshot<unknown[]>('activePipettes', []),
    ]);
    return { history, groups, fieldTemplate, customRecipes, activePipettes };
  }

  async getEvents(): Promise<LedgerEvent[]> {
    if (this.mode !== 'idb_primary' || !this.db) {
      return [...this.fallbackEvents];
    }
    return this.readAllEventsFromDb(this.db);
  }

  async verifyChain(): Promise<ChainVerificationResult> {
    if (this.mode !== 'idb_primary' || !this.db) {
      return this.verifyEventList(this.fallbackEvents, new Map());
    }
    return this.verifyChainFromDb(this.db);
  }

  /**
   * Expose the active chain head + non-extractable signing function for v2 export bundles.
   */
  async getSigningContext(): Promise<LedgerSigningContext> {
    if (this.mode !== 'idb_primary' || !this.db) {
      const tail = this.fallbackEvents[this.fallbackEvents.length - 1];
      return {
        chainHead: tail?.hash ?? GENESIS_HASH,
        lastSeq: tail?.seq ?? 0,
        kid: null,
        publicKeyJwk: null,
        scheme: 'sha256-chain-insecure-context',
        sign: null,
      };
    }

    const tail = await this.readTailFromDb(this.db);
    const keyRecord = await this.ensureSigningKey(this.db);
    const subtle = getSubtleCrypto();

    if (!keyRecord || !subtle) {
      return {
        chainHead: tail.hash,
        lastSeq: tail.seq,
        kid: null,
        publicKeyJwk: null,
        scheme: 'sha256-chain-insecure-context',
        sign: null,
      };
    }

    return {
      chainHead: tail.hash,
      lastSeq: tail.seq,
      kid: keyRecord.kid,
      publicKeyJwk: keyRecord.publicKeyJwk,
      scheme: 'ecdsa-p256-sha256',
      sign: async (bytes: Uint8Array) => {
        const raw = await subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          keyRecord.keyPair.privateKey,
          toArrayBuffer(bytes),
        );
        return bytesToBase64(new Uint8Array(raw));
      },
    };
  }

  private async readMetaFromDb(db: IDBDatabase): Promise<MigrationMetaRecord | null> {
    const tx = db.transaction(['migration_meta'], 'readonly');
    const rec = await reqToPromise(tx.objectStore('migration_meta').get('status')) as MigrationMetaRecord | undefined;
    return rec ?? null;
  }

  private async readAllEventsFromDb(db: IDBDatabase): Promise<LedgerEvent[]> {
    const tx = db.transaction(['events'], 'readonly');
    const rows = await reqToPromise(tx.objectStore('events').getAll()) as LedgerEvent[];
    rows.sort((a, b) => a.seq - b.seq);
    return rows;
  }

  private async readTailFromDb(db: IDBDatabase): Promise<{ seq: number; hash: string }> {
    const tx = db.transaction(['events'], 'readonly');
    const store = tx.objectStore('events');
    return new Promise<{ seq: number; hash: string }>((resolve, reject) => {
      const req = store.openCursor(null, 'prev');
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve({ seq: 0, hash: GENESIS_HASH });
          return;
        }
        const ev = cursor.value as LedgerEvent;
        resolve({ seq: ev.seq, hash: ev.hash });
      };
      req.onerror = () => reject(req.error ?? new Error('Cursor read failed'));
    });
  }

  private async verifyChainFromDb(db: IDBDatabase): Promise<ChainVerificationResult> {
    const events = await this.readAllEventsFromDb(db);
    const keyTx = db.transaction(['keystore'], 'readonly');
    const keyRecords = await reqToPromise(keyTx.objectStore('keystore').getAll()) as KeystoreRecord[];
    const keysByKid = new Map<string, KeystoreRecord>();
    for (const k of keyRecords) {
      keysByKid.set(k.kid, k);
    }
    return this.verifyEventList(events, keysByKid);
  }

  private async verifyEventList(
    events: LedgerEvent[],
    keysByKid: Map<string, KeystoreRecord>,
  ): Promise<ChainVerificationResult> {
    let expectedSeq = 1;
    let expectedPrevHash = GENESIS_HASH;
    let signedCount = 0;
    let insecureCount = 0;
    const subtle = getSubtleCrypto();

    for (const ev of events) {
      if (ev.seq !== expectedSeq) {
        return {
          valid: false,
          count: events.length,
          chainHead: expectedPrevHash,
          brokenAtSeq: ev.seq,
          reason: `seq_gap_expected_${expectedSeq}_got_${ev.seq}`,
          signedCount,
          insecureCount,
        };
      }

      if (ev.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          count: events.length,
          chainHead: expectedPrevHash,
          brokenAtSeq: ev.seq,
          reason: 'prev_hash_mismatch',
          signedCount,
          insecureCount,
        };
      }

      const canonical = buildEventCanonical({
        seq: ev.seq,
        ts: ev.ts,
        actor: ev.actor,
        type: ev.type,
        payload: ev.payload,
        prevHash: ev.prevHash,
        kid: ev.kid,
        scheme: ev.scheme,
      });
      const recomputed = await sha256Hex(canonical);
      if (recomputed !== ev.hash) {
        return {
          valid: false,
          count: events.length,
          chainHead: expectedPrevHash,
          brokenAtSeq: ev.seq,
          reason: 'hash_mismatch',
          signedCount,
          insecureCount,
        };
      }

      if (ev.scheme === 'ecdsa-p256-sha256') {
        signedCount += 1;
        if (!ev.sig || !ev.kid) {
          return {
            valid: false,
            count: events.length,
            chainHead: expectedPrevHash,
            brokenAtSeq: ev.seq,
            reason: 'missing_signature',
            signedCount,
            insecureCount,
          };
        }
        const keyRec = keysByKid.get(ev.kid);
        if (subtle && keyRec?.keyPair?.publicKey) {
          const ok = await subtle.verify(
            { name: 'ECDSA', hash: 'SHA-256' },
            keyRec.keyPair.publicKey,
            toArrayBuffer(base64ToBytes(ev.sig)),
            toArrayBuffer(new TextEncoder().encode(canonical)),
          );
          if (!ok) {
            return {
              valid: false,
              count: events.length,
              chainHead: expectedPrevHash,
              brokenAtSeq: ev.seq,
              reason: 'invalid_signature',
              signedCount,
              insecureCount,
            };
          }
        }
      } else {
        insecureCount += 1;
      }

      expectedPrevHash = ev.hash;
      expectedSeq += 1;
    }

    return {
      valid: true,
      count: events.length,
      chainHead: expectedPrevHash,
      brokenAtSeq: null,
      reason: null,
      signedCount,
      insecureCount,
    };
  }
}

export function createAuditLedger(options?: LedgerOptions): AuditLedger {
  return new AuditLedger(options);
}
