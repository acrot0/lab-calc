/**
 * Zero-dependency ALCOA+ tamper-evident audit seal using RFC 8785 JCS + SHA-256.
 *
 * Designed for offline GLP/GMP lab records: works on `https://`, `http://` LAN,
 * `file://`, Electron/Tauri, and Capacitor without external dependencies.
 */

export const SEAL_ALGORITHM = 'RFC8785-JCS+SHA-256';
export const SEAL_VERSION = 1;

/**
 * Deterministic RFC 8785 JSON Canonicalization Scheme (JCS) serializer.
 *
 * - Finite numbers use `JSON.stringify`, normalizing `-0` to `'0'`; non-finite
 *   numbers (`NaN`, `±Infinity`) throw an Error.
 * - Arrays preserve order; `undefined`, functions, and symbols serialize as `'null'`.
 * - Objects sort own enumerable keys in strict UTF-16 code-unit order and omit
 *   keys whose serialized value is `undefined`, a function, or a symbol.
 */
export function canonicalizeJcs(value) {
  const out = serializeValue(value);
  return out === undefined ? 'null' : out;
}

function isOmittable(value) {
  const t = typeof value;
  return value === undefined || t === 'function' || t === 'symbol';
}

function serializeValue(raw) {
  let value = raw;
  if (value !== null && typeof value === 'object' && typeof value.toJSON === 'function') {
    value = value.toJSON();
  }

  if (value === null) return 'null';
  if (isOmittable(value)) return undefined;

  const t = typeof value;
  if (t === 'boolean') return value ? 'true' : 'false';
  if (t === 'string') return JSON.stringify(value);
  if (t === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`RFC 8785 JCS cannot serialize non-finite number: ${value}`);
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (t === 'bigint') {
    throw new TypeError('RFC 8785 JCS cannot serialize BigInt');
  }

  if (Array.isArray(value)) {
    const parts = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const serialized = serializeValue(value[i]);
      parts[i] = serialized === undefined ? 'null' : serialized;
    }
    return `[${parts.join(',')}]`;
  }

  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const serialized = serializeValue(value[key]);
    if (serialized !== undefined) {
      entries.push(`${JSON.stringify(key)}:${serialized}`);
    }
  }
  return `{${entries.join(',')}}`;
}

// First 32 bits of the fractional parts of the cube roots of the first 64 primes.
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

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function sha256BytesFallback(bytes) {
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
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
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

function bytesToHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Compute lowercase 64-character SHA-256 hex digest of UTF-8 encoded `text`.
 * Uses Web Crypto when available, falling back to pure-JS SHA-256 on
 * insecure contexts (e.g. `file://` or LAN `http://`).
 */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(typeof text === 'string' ? text : String(text ?? ''));
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    const digest = await subtle.digest('SHA-256', bytes);
    return bytesToHex(digest);
  }
  return sha256BytesFallback(bytes);
}

/**
 * Format the first 12 hex characters into uppercase 4-char groups (e.g. `A1B2-C3D4-E5F6`).
 */
export function shortDigest(hex) {
  const clean = String(hex ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 12);
  if (!clean) return '';
  return clean.match(/.{1,4}/g).join('-');
}

function buildBundleSealInput(payload, { version, algorithm, appVersion, sealedAt }) {
  return canonicalizeJcs({
    payload,
    version,
    algorithm,
    appVersion,
    sealedAt,
  });
}

/**
 * Attach a tamper-evident ALCOA+ `integrity` block to an export bundle without mutating the input.
 */
export async function sealBundle(bundleObj, { appVersion = '', sealedAt = new Date().toISOString() } = {}) {
  if (!bundleObj || typeof bundleObj !== 'object' || Array.isArray(bundleObj)) {
    throw new TypeError('sealBundle requires a plain bundle object');
  }
  const { integrity: _ignored, ...cleanBundle } = bundleObj;
  const canonical = buildBundleSealInput(cleanBundle, {
    version: SEAL_VERSION,
    algorithm: SEAL_ALGORITHM,
    appVersion,
    sealedAt,
  });
  const sha256 = await sha256Hex(canonical);
  return {
    ...cleanBundle,
    integrity: {
      version: SEAL_VERSION,
      algorithm: SEAL_ALGORITHM,
      appVersion,
      sealedAt,
      sha256,
      shortCode: shortDigest(sha256),
    },
  };
}

/**
 * Verify a bundle's `integrity` seal. Legacy bundles without `integrity` return `'unsigned'`.
 */
export async function verifyBundle(bundleObj) {
  if (!bundleObj || typeof bundleObj !== 'object' || Array.isArray(bundleObj)) {
    return { status: 'invalid', valid: false, reason: 'notObject' };
  }

  const { integrity, ...cleanBundle } = bundleObj;
  if (!integrity || typeof integrity !== 'object' || typeof integrity.sha256 !== 'string') {
    return { status: 'unsigned', valid: null, reason: 'legacyUnsigned' };
  }

  const version = integrity.version ?? SEAL_VERSION;
  const algorithm = integrity.algorithm ?? SEAL_ALGORITHM;
  const appVersion = integrity.appVersion ?? '';
  const sealedAt = integrity.sealedAt ?? '';

  let computed;
  try {
    const canonical = buildBundleSealInput(cleanBundle, {
      version,
      algorithm,
      appVersion,
      sealedAt,
    });
    computed = await sha256Hex(canonical);
  } catch {
    return { status: 'invalid', valid: false, reason: 'unserializable' };
  }

  const match =
    integrity.version === SEAL_VERSION
    && integrity.algorithm === SEAL_ALGORITHM
    && computed === integrity.sha256.toLowerCase();

  return {
    status: match ? 'valid' : 'tampered',
    valid: match,
    expected: integrity.sha256,
    actual: computed,
    shortCode: shortDigest(computed),
    sealedAt: integrity.sealedAt ?? null,
    appVersion: integrity.appVersion ?? null,
    algorithm: integrity.algorithm ?? SEAL_ALGORITHM,
  };
}

/**
 * Compute a deterministic integrity digest snapshot for a printed GLP audit report.
 */
export async function sealReportSnapshot({
  entries = [],
  groups = [],
  appVersion = '',
  generatedAt = new Date().toISOString(),
} = {}) {
  const safeEntries = Array.isArray(entries) ? entries : [];
  const safeGroups = Array.isArray(groups) ? groups : [];
  const canonical = canonicalizeJcs({
    version: SEAL_VERSION,
    algorithm: SEAL_ALGORITHM,
    appVersion,
    generatedAt,
    entries: safeEntries,
    groups: safeGroups,
  });
  const sha256 = await sha256Hex(canonical);
  return {
    sha256,
    shortCode: shortDigest(sha256),
    recordCount: safeEntries.length,
    algorithm: SEAL_ALGORITHM,
    generatedAt,
  };
}
