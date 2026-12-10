/**
 * Local-first IndexedDB Append-Only Audit Ledger + Non-Extractable WebCrypto ECDSA P-256.
 *
 * Design invariants:
 * - Preference and legacy reads use a guarded storage adapter with a default
 *   value for Safari private mode and locked WebViews.
 * - Zero `await` inside an IndexedDB `readwrite` transaction: canonical SHA-256
 *   hashing and `crypto.subtle.sign` ALWAYS execute before opening the IDB
 *   transaction (prevents `TransactionInactiveError`).
 * - Writes are serialized across tabs via `navigator.locks.request('lab-calc-ledger-write')`
 *   with an in-memory promise mutex fallback when Web Locks is unavailable.
 * - Migration commits the initial records and audit event together while retaining the legacy keys.
 * - Honest cryptographic downgrade: when `crypto.subtle` is absent (e.g. plaintext
 *   LAN `http://`), events record `scheme: 'sha256-chain-insecure-context'` with
 *   pure-JS SHA-256 hash chaining rather than faking signatures.
 */

export const LEDGER_DB_NAME = 'lab-calc-ledger';
export const LEDGER_DB_VERSION = 2;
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
  workflows: 'lab-calc.workflows.v1',
} as const;

export type LedgerScheme = 'ecdsa-p256-sha256' | 'sha256-chain-insecure-context';

const SNAPSHOT_IDS = ['history', 'groups', 'fieldTemplate', 'customRecipes', 'activePipettes', 'inventory', 'timers', 'workflows'] as const;
export type SnapshotId = typeof SNAPSHOT_IDS[number];
export type DomainSnapshotId = Exclude<SnapshotId, 'history' | 'groups'>;
const DOMAIN_IDS = ['fieldTemplate', 'customRecipes', 'activePipettes', 'inventory', 'timers', 'workflows'] as const;
type DomainSnapshots = Partial<Record<DomainSnapshotId, unknown[]>>;

function hasDomainId(row: unknown): row is { id: string } {
  return Boolean(row && typeof row === 'object' && 'id' in row && typeof row.id === 'string');
}

export function mergeDomainRows(existing: unknown[] = [], incoming: unknown[] = []): unknown[] {
  const merged = new Map<string, unknown>();
  for (const row of [...existing, ...incoming]) {
    if (hasDomainId(row)) merged.set(row.id, row);
  }
  return [...merged.values()];
}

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
  recordsPrimary?: true;
  domainsPrimary?: true;
  reason?: string;
}

export interface RecordBook {
  entries: unknown[];
  groups: unknown[];
  revision: number;
}

export interface LegacySnapshotBundle {
  history: unknown[];
  groups: unknown[];
  fieldTemplate: unknown[];
  customRecipes: unknown[];
  activePipettes: unknown[];
  inventory: unknown[];
  timers: unknown[];
  workflows: unknown[];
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

function getSafeLocalStorage(candidate?: StorageLike | null): StorageLike | null {
  try {
    const s = candidate ?? (typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined);
    if (!s || typeof s.getItem !== 'function') return null;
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
    // Storage may be unavailable when browser policy blocks access.
  }
  return fallback;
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

function txDone(tx: IDBTransaction, getWriteError?: () => unknown): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let requestError: DOMException | null = null;
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(getWriteError?.() ?? tx.error ?? requestError ?? new DOMException('IndexedDB transaction aborted', 'AbortError'));
    tx.onerror = (event) => { requestError = (event.target as IDBRequest | null)?.error ?? null; };
  });
}

export function ledgerWriteFailure(error: unknown) {
  const name = error instanceof Error || error instanceof DOMException
    ? error.name === 'Error' ? error.message : error.name
    : String(error);
  if (name === 'QuotaExceededError') return 'quota';
  if (name === 'AbortError') return 'aborted';
  if (name === 'SecurityError' || name === 'InvalidStateError' || /blocked/i.test(name)) return 'blocked';
  return 'other';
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
    let blocked = false;
    req.onsuccess = () => {
      const db = req.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    req.onblocked = () => {
      blocked = true;
      reject(new Error('IndexedDB open blocked by another tab'));
    };
  });
}

function readTail(store: IDBObjectStore): Promise<{ seq: number; hash: string }> {
  return reqToPromise(store.openCursor(null, 'prev')).then((cursor) => {
    const event = cursor?.value as LedgerEvent | undefined;
    return event ? { seq: event.seq, hash: event.hash } : { seq: 0, hash: GENESIS_HASH };
  });
}

async function readBook(db: IDBDatabase) {
  const tx = db.transaction(['events', 'snapshots', 'migration_meta']);
  const snaps = tx.objectStore('snapshots');
  const [tail, meta, rows] = await Promise.all([
    readTail(tx.objectStore('events')),
    reqToPromise(tx.objectStore('migration_meta').get('status')) as Promise<MigrationMetaRecord | undefined>,
    reqToPromise(snaps.getAll()) as Promise<SnapshotRecord<unknown[]>[]>,
  ]);
  const snapshots = Object.fromEntries(rows.map((row) => [row.id, row])) as Partial<Record<SnapshotId, SnapshotRecord<unknown[]>>>;
  return { tail, meta, history: snapshots.history, groups: snapshots.groups, snapshots };
}

async function commitAtHead(
  db: IDBDatabase,
  event: LedgerEvent,
  meta: MigrationMetaRecord,
  snapshots?: AppendEventInput['snapshots'],
): Promise<boolean> {
  const tx = db.transaction(['events', 'snapshots', 'migration_meta'], 'readwrite', { durability: 'strict' });
  let writeError: unknown;
  const done = txDone(tx, () => writeError);
  const events = tx.objectStore('events');
  const request = events.openCursor(null, 'prev');
  let matched = false;
  request.onsuccess = () => {
    const head = request.result?.value as LedgerEvent | undefined;
    if ((head?.hash ?? GENESIS_HASH) !== event.prevHash || (head?.seq ?? 0) + 1 !== event.seq) return;

    try {
      events.add(event);
      const store = tx.objectStore('snapshots');
      for (const [id, data] of Object.entries(snapshots ?? {})) {
        store.put({ id, seq: event.seq, updatedAt: event.ts, data });
      }
      tx.objectStore('migration_meta').put(meta);
      matched = true;
    } catch (error) {
      writeError = error;
      tx.abort();
    }
  };
  await done;
  return matched;
}

const MAX_WRITE_ATTEMPTS = 12;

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

function readStoredArray(key: string, storage?: StorageLike | null): unknown[] | null {
  const parsed = safePrefGetJson<unknown>(key, null, storage);
  return Array.isArray(parsed) ? parsed : null;
}

function readLegacyArray(key: string, storage?: StorageLike | null): unknown[] {
  return readStoredArray(key, storage) ?? [];
}

export function readLegacySnapshotBundle(storage?: StorageLike | null): LegacySnapshotBundle {
  return {
    history: readStoredArray(LEGACY_KEYS.history, storage) ?? readLegacyArray(LEGACY_KEYS.historyAlt, storage),
    groups: readLegacyArray(LEGACY_KEYS.groups, storage),
    fieldTemplate: readLegacyArray(LEGACY_KEYS.fieldTemplate, storage),
    customRecipes: readLegacyArray(LEGACY_KEYS.customRecipes, storage),
    activePipettes: readLegacyArray(LEGACY_KEYS.activePipettes, storage),
    inventory: readLegacyArray(LEGACY_KEYS.inventory, storage),
    timers: readLegacyArray(LEGACY_KEYS.timers, storage),
    workflows: readLegacyArray(LEGACY_KEYS.workflows, storage),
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
  private initialization: Promise<MigrationMetaRecord> | null = null;

  // Fallback in-memory ledger state when IDB is unavailable or `?storage=legacy`.
  private fallbackEvents: LedgerEvent[] = [];
  private fallbackSnapshots = new Map<SnapshotId, SnapshotRecord>();
  private fallbackWrites: Promise<unknown> = Promise.resolve();
  private changeChannel: BroadcastChannel | null = null;
  private readonly listeners = new Set<() => void>();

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
   * Open the ledger and activate the authoritative record snapshots once.
   * Never throws on blocked IndexedDB or Safari private mode.
   */
  init(): Promise<MigrationMetaRecord> {
    return this.initialization ??= this.initialize();
  }

  private async initialize(): Promise<MigrationMetaRecord> {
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
    this.changeChannel?.close();
    this.changeChannel = null;
    this.closeDbQuietly();
    this.initialization = null;
    this.cachedKey = null;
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
      inventory: legacy.inventory,
      timers: legacy.timers,
      workflows: legacy.workflows,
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

  private async runFourStageBootstrap(): Promise<MigrationMetaRecord> {
    const db = this.db!;
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      const prior = await readBook(db);
      if (prior.meta?.recordsPrimary && prior.meta.domainsPrimary) return this.usePrimary(prior.meta);

      const legacy = readLegacySnapshotBundle(this.legacyStorage);
      const recover = prior.tail.seq > 0 && !prior.meta;
      let interrupted: LegacySnapshotBundle | undefined;
      if (recover) {
        const first = (await this.readAllEventsFromDb(db))[0];
        const verified = await this.verifyChainFromDb(db);
        if (!verified.valid || first?.type !== 'MIGRATION_IMPORT_V1') {
          throw new Error('Incomplete ledger migration could not be verified');
        }
        interrupted = (first.payload as { data?: LegacySnapshotBundle }).data;
        if (!interrupted) throw new Error('Incomplete ledger migration lacks its source snapshot');
      }

      // Before promotion, the legacy UI owns its records. Keep the old audit
      // snapshot in the promotion event so data from a failed legacy write can be recovered.
      const rawHistory = readStoredArray(LEGACY_KEYS.history, this.legacyStorage)
        ?? readStoredArray(LEGACY_KEYS.historyAlt, this.legacyStorage);
      const rawGroups = readStoredArray(LEGACY_KEYS.groups, this.legacyStorage);
      const entries = (prior.meta?.recordsPrimary ? prior.history?.data : rawHistory) ?? prior.history?.data ?? interrupted?.history ?? rawHistory ?? [];
      const groups = (prior.meta?.recordsPrimary ? prior.groups?.data : rawGroups) ?? prior.groups?.data ?? interrupted?.groups ?? rawGroups ?? [];
      const extra = Object.fromEntries(DOMAIN_IDS.filter((id) => !prior.snapshots[id]).map((id) =>
        [id, interrupted?.[id] ?? legacy[id]])) as DomainSnapshots;
      const snapshots = {
        history: entries,
        groups,
        ...extra,
      };
      const event = await this.prepareEvent({
        seq: prior.tail.seq + 1,
        ts: new Date().toISOString(),
        actor: 'system:migration',
        type: prior.meta?.recordsPrimary ? 'DOMAIN_MIGRATION' : prior.tail.seq ? 'HISTORY_REPLACE' : 'MIGRATION_IMPORT_V1',
        payload: prior.meta?.recordsPrimary ? { schema: 'domain-authority-v3', data: extra } : prior.tail.seq ? {
          schema: 'record-authority-v2',
          previous: { history: prior.history?.data ?? [], groups: prior.groups?.data ?? [] },
          data: snapshots,
        } : { schema: 'v1-localStorage-snapshot', data: legacy, v1Count: countLegacyRecords(legacy) },
        prevHash: prior.tail.hash,
        keyRecord: await this.ensureSigningKey(db),
      });
      const meta: MigrationMetaRecord = {
        key: 'status', status: 'idb_primary', recordsPrimary: true, domainsPrimary: true,
        migratedAt: prior.meta?.migratedAt ?? event.ts,
        v1Count: prior.meta?.v1Count ?? countLegacyRecords(legacy),
        chainHead: event.hash, lastSeq: event.seq,
      };
      if (await commitAtHead(db, event, meta, snapshots)) return this.usePrimary(meta);
    }
    throw new Error('Concurrent ledger migration did not settle');
  }

  private usePrimary(meta: MigrationMetaRecord): MigrationMetaRecord {
    this.mode = 'idb_primary';
    this.meta = meta;
    return meta;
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

    const writeTx = db.transaction(['keystore'], 'readwrite', { durability: 'strict' });
    let writeError: unknown;
    const done = txDone(writeTx, () => writeError);
    const store = writeTx.objectStore('keystore');
    const req = store.getAll();
    let selected = record;
    req.onsuccess = () => {
      const existing = (req.result as KeystoreRecord[]).find((k) => k.keyPair?.privateKey);
      if (existing) selected = existing;
      else {
        try { store.add(record); }
        catch (error) { writeError = error; writeTx.abort(); }
      }
    };
    await done;
    this.cachedKey = selected;
    return selected;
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
          // The UI owns legacy persistence, including its quota and retention policy.
          for (const [id, data] of Object.entries(input.snapshots) as Array<[SnapshotId, unknown]>) {
            this.fallbackSnapshots.set(id, { id, seq, updatedAt: ts, data });
          }
        }
        if (this.meta) {
          this.meta = { ...this.meta, chainHead: event.hash, lastSeq: seq };
        }
        this.announceChange();
        return event;
      }

      return this.writePrimary(() => ({ ...input, actor, ts }));
    });
  }

  async readRecords(): Promise<RecordBook> {
    const book = await readBook(this.primaryDatabase());
    return this.toRecordBook(book);
  }

  async updateRecords(
    type: LedgerEventType,
    payload: unknown,
    update: (current: RecordBook) => Pick<RecordBook, 'entries' | 'groups'>,
    updateDomains?: (current: DomainSnapshots) => DomainSnapshots,
  ): Promise<RecordBook> {
    return withWriteLock(async () => {
      let next!: Pick<RecordBook, 'entries' | 'groups'>;
      const event = await this.writePrimary((current, domains) => {
        next = update(current);
        const changed = updateDomains?.(domains);
        return {
          type, payload: changed ? { records: payload, domains: changed } : payload,
          snapshots: { history: next.entries, groups: next.groups, ...changed },
        };
      });
      return { ...next, revision: event.seq };
    });
  }

  private primaryDatabase(): IDBDatabase {
    if (!this.db || this.mode !== 'idb_primary') throw new Error('IndexedDB record book is unavailable');
    return this.db;
  }

  private toRecordBook(book: Awaited<ReturnType<typeof readBook>>): RecordBook {
    return { entries: book.history?.data ?? [], groups: book.groups?.data ?? [], revision: book.tail.seq };
  }

  private async writePrimary(makeInput: (current: RecordBook, domains: DomainSnapshots) => AppendEventInput): Promise<LedgerEvent> {
    const db = this.primaryDatabase();
    const keyRecord = await this.ensureSigningKey(db);
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      const current = await readBook(db);
      if (!current.meta?.recordsPrimary) throw new Error('Record authority has not been initialized');
      const domains = Object.fromEntries(DOMAIN_IDS.map((id) => [id, current.snapshots[id]?.data ?? []])) as DomainSnapshots;
      const input = makeInput(this.toRecordBook(current), domains);
      const event = await this.prepareEvent({
        seq: current.tail.seq + 1, prevHash: current.tail.hash, keyRecord,
        ts: input.ts ?? new Date().toISOString(), actor: input.actor ?? this.defaultActor,
        type: input.type, payload: input.payload,
      });
      const meta = { ...current.meta, chainHead: event.hash, lastSeq: event.seq };
      if (await commitAtHead(db, event, meta, input.snapshots)) {
        this.meta = meta;
        this.announceChange();
        return event;
      }
    }
    throw new Error('Concurrent ledger write did not settle');
  }

  subscribeChanges(listener: () => void): () => void {
    this.listeners.add(listener);
    if (!this.changeChannel && typeof globalThis.BroadcastChannel === 'function') {
      try {
        this.changeChannel = new globalThis.BroadcastChannel(`${this.dbName}:changes`);
        this.changeChannel.onmessage = () => this.notifyListeners();
      } catch {
        // In-process listeners and window focus still work.
      }
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.changeChannel?.close();
        this.changeChannel = null;
      }
    };
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* A view failure must not roll back a committed edit. */ }
    }
  }

  private announceChange(): void {
    this.notifyListeners();
    try { this.changeChannel?.postMessage('changed'); } catch { /* Focus also refreshes. */ }
  }

  async updateDomain(id: DomainSnapshotId, update: (current: unknown[]) => unknown[]): Promise<unknown[]> {
    await this.init();
    if (this.mode !== 'idb_primary') {
      const job = this.fallbackWrites.then(async () => {
        const data = update(await this.getSnapshot<unknown[]>(id, []));
        await this.appendEvent({ type: 'DOMAIN_SET', payload: { id, data }, snapshots: { [id]: data } });
        return data;
      });
      this.fallbackWrites = job.catch(() => {});
      return job;
    }
    let data: unknown[] = [];
    await withWriteLock(() => this.writePrimary((_book, domains) => {
      data = update(domains[id] ?? []);
      return { type: 'DOMAIN_SET', payload: { id, data }, snapshots: { [id]: data } };
    }));
    return data;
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
    if (this.mode !== 'idb_primary' || !this.db) {
      return Object.fromEntries(SNAPSHOT_IDS.map((id) => [id, this.fallbackSnapshots.get(id)?.data ?? []])) as Record<SnapshotId, unknown>;
    }
    const { snapshots } = await readBook(this.db);
    return Object.fromEntries(SNAPSHOT_IDS.map((id) => [id, snapshots[id]?.data ?? []])) as Record<SnapshotId, unknown>;
  }

  async captureBackup(): Promise<{ snapshots: Record<SnapshotId, unknown>; signingContext: LedgerSigningContext }> {
    await this.init();
    for (let attempt = 0; attempt < 3; attempt++) {
      const signingContext = await this.getSigningContext();
      const snapshots = await this.getAllSnapshots();
      const tail = this.db && this.mode === 'idb_primary'
        ? await this.readTailFromDb(this.db)
        : this.fallbackEvents.at(-1);
      if ((tail?.hash ?? GENESIS_HASH) === signingContext.chainHead) return { snapshots, signingContext };
    }
    throw new Error('The ledger changed during backup capture');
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

  private async readAllEventsFromDb(db: IDBDatabase): Promise<LedgerEvent[]> {
    const tx = db.transaction(['events'], 'readonly');
    const rows = await reqToPromise(tx.objectStore('events').getAll()) as LedgerEvent[];
    rows.sort((a, b) => a.seq - b.seq);
    return rows;
  }

  private readTailFromDb(db: IDBDatabase): Promise<{ seq: number; hash: string }> {
    return readTail(db.transaction(['events']).objectStore('events'));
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
