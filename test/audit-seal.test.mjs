import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  canonicalizeJcs,
  sha256Hex,
  shortDigest,
  sealBundle,
  sealReportSnapshot,
} from '../src/ui/audit-seal.mjs';
import { verifyRawBundle } from '../src/export/bundle';

const SEAL_VERSION = 1;
const SEAL_ALGORITHM = 'RFC8785-JCS+SHA-256';

const NIST_EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const NIST_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const NIST_448 = '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sha256Hex', () => {
  it('matches NIST FIPS 180-4 test vectors with Web Crypto', async () => {
    expect(await sha256Hex('')).toBe(NIST_EMPTY);
    expect(await sha256Hex('abc')).toBe(NIST_ABC);
    expect(await sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(NIST_448);
  });

  it('matches NIST FIPS 180-4 test vectors and UTF-8 via pure-JS fallback when crypto.subtle is unavailable', async () => {
    const utf8Digest = await sha256Hex('浓度 0.500 mol/L — NaCl');

    vi.stubGlobal('crypto', undefined);
    expect(await sha256Hex('')).toBe(NIST_EMPTY);
    expect(await sha256Hex('abc')).toBe(NIST_ABC);
    expect(await sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(NIST_448);
    expect(await sha256Hex('浓度 0.500 mol/L — NaCl')).toBe(utf8Digest);
  });
});

describe('canonicalizeJcs', () => {
  it('sorts object keys deterministically regardless of insertion order', () => {
    const a = { z: 1, a: 2, nested: { b: true, A: false } };
    const b = { nested: { A: false, b: true }, a: 2, z: 1 };
    expect(canonicalizeJcs(a)).toBe('{"a":2,"nested":{"A":false,"b":true},"z":1}');
    expect(canonicalizeJcs(a)).toBe(canonicalizeJcs(b));
  });

  it('normalizes -0 to 0 and rejects NaN and Infinity', () => {
    expect(canonicalizeJcs(-0)).toBe('0');
    expect(canonicalizeJcs({ val: -0 })).toBe('{"val":0}');
    expect(() => canonicalizeJcs(Number.NaN)).toThrow();
    expect(() => canonicalizeJcs(Number.POSITIVE_INFINITY)).toThrow();
    expect(() => canonicalizeJcs({ x: Number.NEGATIVE_INFINITY })).toThrow();
  });

  it('matches JSON semantics for undefined, functions, and symbols in arrays and objects', () => {
    const obj = {
      keep: 'ok',
      omitUndef: undefined,
      omitFn: () => 1,
      omitSym: Symbol('s'),
      arr: [1, undefined, () => 2, Symbol('x'), 'end'],
    };
    expect(canonicalizeJcs(obj)).toBe('{"arr":[1,null,null,null,"end"],"keep":"ok"}');
  });
});

describe('shortDigest', () => {
  it('formats the first 12 hex characters into uppercase 4-char groups', () => {
    expect(shortDigest('a1b2c3d4e5f67890')).toBe('A1B2-C3D4-E5F6');
    expect(shortDigest('')).toBe('');
  });
});

describe('legacy sealing and verification', () => {
  const sampleBundle = () => ({
    version: 2,
    entries: [
      { id: 'e1', summary: 'NaCl 0.5 mol/L', inputs: { c: 0.5, v: 250 }, outputs: { massG: 7.305 } },
    ],
    groups: [{ id: 'g1', name: 'Buffer Prep' }],
  });

  it('seals without mutating input and verifies as valid', async () => {
    const original = sampleBundle();
    const sealed = await sealBundle(original, {
      appVersion: '2.0.0',
      sealedAt: '2026-12-05T10:00:00.000Z',
    });

    expect(original.integrity).toBeUndefined();
    expect(sealed.entries).toEqual(original.entries);
    expect(sealed.groups).toEqual(original.groups);
    expect(sealed.integrity).toMatchObject({
      version: SEAL_VERSION,
      algorithm: SEAL_ALGORITHM,
      appVersion: '2.0.0',
      sealedAt: '2026-12-05T10:00:00.000Z',
    });
    expect(sealed.integrity.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sealed.integrity.shortCode).toBe(shortDigest(sealed.integrity.sha256));

    const result = await verifyRawBundle(sealed);
    expect(result).toMatchObject({
      status: 'legacy-verified',
      valid: true,
      expected: sealed.integrity.sha256,
      actual: sealed.integrity.sha256,
      shortCode: sealed.integrity.shortCode,
      sealedAt: '2026-12-05T10:00:00.000Z',
      appVersion: '2.0.0',
      algorithm: SEAL_ALGORITHM,
    });
  });

  it('verifies valid even if object key order changes after JSON round-trip', async () => {
    const sealed = await sealBundle(sampleBundle(), {
      appVersion: '2.0.0',
      sealedAt: '2026-12-05T10:00:00.000Z',
    });
    const reordered = {
      integrity: sealed.integrity,
      groups: sealed.groups,
      entries: [{ outputs: { massG: 7.305 }, inputs: { v: 250, c: 0.5 }, summary: 'NaCl 0.5 mol/L', id: 'e1' }],
      version: 2,
    };
    const result = await verifyRawBundle(reordered);
    expect(result.status).toBe('legacy-verified');
    expect(result.valid).toBe(true);
  });

  it('strips pre-existing integrity before sealing', async () => {
    const withOldSeal = {
      ...sampleBundle(),
      integrity: { sha256: 'deadbeef', shortCode: 'DEAD-BEEF' },
    };
    const sealed = await sealBundle(withOldSeal, {
      appVersion: '2.0.0',
      sealedAt: '2026-12-05T10:00:00.000Z',
    });
    expect(sealed.integrity.sha256).not.toBe('deadbeef');
    expect((await verifyRawBundle(sealed)).status).toBe('legacy-verified');
  });

  it('detects single-character tampering in an entry', async () => {
    const sealed = await sealBundle(sampleBundle(), {
      appVersion: '2.0.0',
      sealedAt: '2026-12-05T10:00:00.000Z',
    });
    const tampered = {
      ...sealed,
      entries: [
        { ...sealed.entries[0], summary: 'NaCl 0.6 mol/L' },
      ],
    };

    const result = await verifyRawBundle(tampered);
    expect(result.status).toBe('tampered');
    expect(result.valid).toBe(false);
    expect(result.expected).toBe(sealed.integrity.sha256);
    expect(result.actual).not.toBe(result.expected);
  });

  it('returns unsigned for legacy bundles without integrity', async () => {
    const result = await verifyRawBundle(sampleBundle());
    expect(result).toEqual({
      status: 'unsigned',
      valid: null,
      reason: 'noIntegrity',
    });
  });

  it('returns invalid for non-object inputs', async () => {
    expect(await verifyRawBundle(null)).toEqual({ status: 'tampered', valid: false, reason: 'notObject' });
    expect(await verifyRawBundle('str')).toEqual({ status: 'tampered', valid: false, reason: 'invalidJson' });
    expect(await verifyRawBundle([])).toEqual({ status: 'tampered', valid: false, reason: 'notObject' });
  });
});

describe('sealReportSnapshot', () => {
  it('computes deterministic report snapshot digests', async () => {
    const a = await sealReportSnapshot({
      entries: [{ id: '1', b: 2, a: 1 }],
      groups: [{ id: 'g1', name: 'G' }],
      appVersion: '2.0.0',
      generatedAt: '2026-12-05T10:30:00.000Z',
    });
    const b = await sealReportSnapshot({
      entries: [{ a: 1, b: 2, id: '1' }],
      groups: [{ name: 'G', id: 'g1' }],
      appVersion: '2.0.0',
      generatedAt: '2026-12-05T10:30:00.000Z',
    });

    expect(a).toEqual(b);
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.shortCode).toBe(shortDigest(a.sha256));
    expect(a.recordCount).toBe(1);
    expect(a.algorithm).toBe(SEAL_ALGORITHM);
    expect(a.generatedAt).toBe('2026-12-05T10:30:00.000Z');
  });
});
