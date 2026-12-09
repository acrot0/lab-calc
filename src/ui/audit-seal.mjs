/**
 * Thin forwarding facade delegating canonicalization, hashing, sealing, and
 * verification to `src/runtime/ledger.ts` and `src/export/bundle.ts`.
 */
import { canonicalizeJcs, sha256Hex, shortDigest } from '../runtime/ledger';
import {
  SEAL_ALGORITHM_V1,
  SEAL_VERSION_V1,
  sealBundle as sealBundleV2,
} from '../export/bundle';

export { canonicalizeJcs, sha256Hex, shortDigest };
const SEAL_ALGORITHM = SEAL_ALGORITHM_V1;
const SEAL_VERSION = SEAL_VERSION_V1;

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
