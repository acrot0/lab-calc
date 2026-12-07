/**
 * Thin forwarding facade delegating canonicalization, hashing, sealing, and
 * verification to `src/runtime/ledger.ts` and `src/export/bundle.ts`.
 */
import { canonicalizeJcs, sha256Hex, shortDigest } from '../runtime/ledger';
import {
  SEAL_ALGORITHM_V1,
  SEAL_VERSION_V1,
  sealBundle as sealBundleV2,
  verifyRawBundle,
} from '../export/bundle';

export { canonicalizeJcs, sha256Hex, shortDigest };
export const SEAL_ALGORITHM = SEAL_ALGORITHM_V1;
export const SEAL_VERSION = SEAL_VERSION_V1;

export async function sealBundle(bundleObj, opts = {}) {
  if (!bundleObj || typeof bundleObj !== 'object' || Array.isArray(bundleObj)) {
    throw new TypeError('sealBundle requires a plain bundle object');
  }
  if (opts?.signingContext || opts?.chainHead || opts?.sign || opts?.privateKey) {
    return sealBundleV2(bundleObj, opts);
  }
  const { appVersion = '', sealedAt = new Date().toISOString() } = opts ?? {};
  const { integrity: _ignored, ...cleanBundle } = bundleObj;
  const canonical = canonicalizeJcs({
    payload: cleanBundle,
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

export async function verifyBundle(bundleObj) {
  if (!bundleObj || typeof bundleObj !== 'object' || Array.isArray(bundleObj)) {
    return { status: 'invalid', valid: false, reason: 'notObject' };
  }
  const res = await verifyRawBundle(bundleObj);
  if (res.status === 'unsigned') {
    return { status: 'unsigned', valid: null, reason: 'legacyUnsigned' };
  }
  const valid = res.status === 'verified' || res.status === 'legacy-verified';
  return {
    status: valid ? 'valid' : 'tampered',
    valid,
    expected: res.expected,
    actual: res.actual,
    shortCode: res.shortCode,
    sealedAt: res.sealedAt ?? null,
    appVersion: res.appVersion ?? null,
    algorithm: res.algorithm ?? SEAL_ALGORITHM,
  };
}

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
