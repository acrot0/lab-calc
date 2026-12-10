#!/usr/bin/env node
/**
 * Release preflight & authorship/security/version-sync gate for Lab Calc.
 *
 * Replaces: scripts/check-authorship.mjs and scripts/check-release-assets.mjs.
 *
 * Usage:
 *   node scripts/release-preflight.mjs                        # local preflight
 *   node scripts/release-preflight.mjs --strict-v3            # enforce v3 Tauri CSP/capability gates
 *   node scripts/release-preflight.mjs --commit-msg <file>    # git commit-msg hook check
 *   node scripts/release-preflight.mjs --ci-release --strict [tag]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkTauriParity } from './tauri-parity.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_MS = performance.now();
const args = process.argv.slice(2);

const STRICT_V3 = args.includes('--strict-v3');
const CI_RELEASE = args.includes('--ci-release');
const STRICT = args.includes('--strict');
const REQUIRE_APK = args.includes('--require-apk');

const FORBIDDEN_AUTHORSHIP = [
  /^\s*Co-Authored-By:\s*Claude/im,
  /Generated with \[?Claude Code\]?/i,
  /🤖\s*Generated with/i,
  /^\s*Co-Authored-By:.*\b(anthropic|openai|gemini|copilot)\b/im,
];

const SECRET_FILE_RE = /(?:^|\/)(?:\.env(?:\.[^/]+)?|keystore\.properties|[^/]+\.(?:jks|keystore|p12|pfx|pem|key))$/i;
const PRIVATE_KEY_RE = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/;
const NOISE_COMMENT_RE = /Generated with \[?Claude Code\]?|🤖\s*Generated with|\bCCR gateway\b/i;

function findAuthorshipOffences(text) {
  const found = [];
  for (const pattern of FORBIDDEN_AUTHORSHIP) {
    const m = pattern.exec(text);
    if (m) found.push(m[0].trim());
  }
  return found;
}

// ---------------------------------------------------------------------------
// Mode 1: git commit-msg hook (`--commit-msg <file>`)
// ---------------------------------------------------------------------------

const commitMsgIdx = args.indexOf('--commit-msg');
if (commitMsgIdx !== -1) {
  const msgFile = args[commitMsgIdx + 1];
  if (!msgFile) {
    console.error('usage: node scripts/release-preflight.mjs --commit-msg <file>');
    process.exit(2);
  }
  let raw;
  try {
    raw = fs.readFileSync(msgFile, 'utf8');
  } catch {
    process.exit(0);
  }
  const effective = raw
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n');
  const offences = findAuthorshipOffences(effective);
  if (offences.length > 0) {
    console.error(
      '\nCommit rejected: AI authorship attribution detected.\n'
      + `  matched: ${offences.join('; ')}\n`
      + '  Remove Co-Authored-By / Generated-with trailers and retry.\n',
    );
    process.exit(1);
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Mode 2: CI GitHub Release asset check (`--ci-release [--strict] [tag]`)
// ---------------------------------------------------------------------------

if (CI_RELEASE) {
  const positional = args.filter((a) => !a.startsWith('--'));
  const tag = positional[0] ?? null;

  const ghArgs = ['release', 'view'];
  if (tag) ghArgs.push(tag);
  ghArgs.push('--json', 'assets,tagName');

  let release;
  try {
    const out = execFileSync('gh', ghArgs, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    release = JSON.parse(out);
  } catch (err) {
    // Always exit 1 on gh error (fixes legacy silent exit-0 bug).
    console.error(`  FAIL  ci-release: failed to fetch GitHub release (${tag ?? 'latest'})`);
    console.error(`        ${String(err.stderr ?? err.message).split('\n')[0]}`);
    process.exit(1);
  }

  const assets = (release.assets ?? []).map((a) => a.name);
  const tagName = release.tagName ?? tag ?? 'latest';

  const requiredContracts = [
    { label: 'Windows Tauri NSIS installer (*-setup.exe)', match: (a) => /-setup\.exe$/i.test(a) },
    { label: 'Tauri updater signature (*.sig)', match: (a) => /\.sig$/i.test(a) },
    { label: 'Tauri updater manifest (latest.json)', match: (a) => a === 'latest.json' },
  ];
  if (REQUIRE_APK) {
    requiredContracts.push({ label: 'Android APK (lab-calc-*.apk)', match: (a) => /^lab-calc-.*\.apk$/i.test(a) });
  }

  const missing = requiredContracts.filter((c) => !assets.some(c.match));
  const apkAssets = assets.filter((a) => /^lab-calc-.*\.apk$/i.test(a));

  // Verify no stale Electron .zip is expected; warn if unexpected legacy zip is attached
  const legacyElectron = assets.filter((a) => /win-x64\.zip$/i.test(a));

  if (missing.length > 0) {
    console.error(`  FAIL  ci-release (${tagName}): missing required release asset(s):`);
    for (const m of missing) console.error(`      ✗ ${m.label}`);
    console.error(`      attached (${assets.length}): ${assets.join(', ') || '(none)'}`);
    process.exit(1);
  }

  console.log(`  ok    ci-release (${tagName}): Tauri NSIS .exe + .sig + latest.json verified (${assets.length} asset(s))`);
  if (apkAssets.length > 0) {
    console.log(`  ok    ci-release (${tagName}): Android APK attached (${apkAssets.join(', ')})`);
  } else {
    console.log(`  !     ci-release (${tagName}): no Android .apk attached${STRICT ? ' (optional unless --require-apk)' : ''}`);
  }
  if (legacyElectron.length > 0) {
    console.log(`  !     ci-release (${tagName}): legacy Electron artifact still attached (${legacyElectron.join(', ')})`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Mode 3: Local Preflight (Authorship, Secrets, 3-Source Version Sync, Tauri)
// ---------------------------------------------------------------------------

const errors = [];
const warnings = [];

// 1. Git commit history authorship audit
try {
  const log = execFileSync('git', ['--no-pager', 'log', '--format=%H%x00%B%x00'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const parts = log.split('\0');
  let badCommits = 0;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const sha = parts[i].trim();
    const msg = parts[i + 1] ?? '';
    if (!/^[0-9a-f]{7,40}$/.test(sha)) continue;
    const found = findAuthorshipOffences(msg);
    if (found.length > 0) {
      badCommits++;
      errors.push(`authorship: commit ${sha.slice(0, 8)} contains forbidden attribution (${found.join('; ')})`);
    }
  }
  if (badCommits === 0) {
    console.log('  ok    authorship: no AI attribution in git history');
  }
} catch (err) {
  warnings.push(`authorship: git log skipped (${String(err.message).split('\n')[0]})`);
}

// 2. Tracked files scan for secrets/keystores & AI noise comments
try {
  const trackedRaw = execFileSync('git', ['ls-files', '-z'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tracked = trackedRaw.split('\0').filter(Boolean);
  let secretHits = 0;
  for (const rel of tracked) {
    if (SECRET_FILE_RE.test(rel)) {
      secretHits++;
      errors.push(`secrets: sensitive keystore/env/key file tracked in git: ${rel}`);
      continue;
    }
    if (!/\.(?:js|jsx|mjs|ts|tsx|json|toml|rs|css|html|yml|yaml|sh|cmd|ps1)$/.test(rel)) continue;
    if (rel === 'scripts/release-preflight.mjs') continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    if (PRIVATE_KEY_RE.test(content)) {
      secretHits++;
      errors.push(`secrets: private key material detected in tracked file ${rel}`);
    }
    if (rel.startsWith('src/') && NOISE_COMMENT_RE.test(content)) {
      errors.push(`authorship: third-party AI/CCR noise comment detected in ${rel}`);
    }
  }
  if (secretHits === 0) {
    console.log(`  ok    secrets: ${tracked.length} tracked files clean (no keystores or private keys)`);
  }
} catch (err) {
  warnings.push(`secrets: git ls-files skipped (${String(err.message).split('\n')[0]})`);
}

// 3. 3-Source Version Sync: package.json === src-tauri/tauri.conf.json === src-tauri/Cargo.toml
function readPackageVersion() {
  const p = path.join(ROOT, 'package.json');
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  return data.version ?? null;
}

function readTauriConfVersion() {
  const p = path.join(ROOT, 'src-tauri/tauri.conf.json');
  if (!fs.existsSync(p)) return null;
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  return { version: data.version ?? null, csp: data.app?.security?.csp ?? null };
}

function readCargoVersion() {
  const p = path.join(ROOT, 'src-tauri/Cargo.toml');
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, 'utf8');
  const pkgSection = text.slice(text.indexOf('[package]'));
  const m = /^version\s*=\s*"([^"]+)"/m.exec(pkgSection);
  return m ? m[1] : null;
}

const pkgVer = readPackageVersion();
const tauriConf = readTauriConfVersion();
const cargoVer = readCargoVersion();

if (!pkgVer || !tauriConf?.version || !cargoVer) {
  errors.push(`version-sync: missing version in one of the 3 manifests (package.json=${pkgVer}, tauri.conf.json=${tauriConf?.version}, Cargo.toml=${cargoVer})`);
} else if (pkgVer !== tauriConf.version || pkgVer !== cargoVer) {
  errors.push(
    `version-sync: version mismatch across manifests — package.json=${pkgVer}, src-tauri/tauri.conf.json=${tauriConf.version}, src-tauri/Cargo.toml=${cargoVer}`,
  );
} else {
  console.log(`  ok    version-sync: ${pkgVer} matched across package.json, tauri.conf.json, Cargo.toml`);
}

// 4. Tauri Security Hygiene (CSP non-null + no process:default capability)
if (tauriConf) {
  if (!tauriConf.csp) {
    const msg = 'tauri-security: src-tauri/tauri.conf.json has app.security.csp = null (set an explicit CSP before v3 release)';
    if (STRICT_V3) errors.push(msg);
    else warnings.push(`[v3-warn] ${msg}`);
  }
}

const capPath = path.join(ROOT, 'src-tauri/capabilities/default.json');
if (fs.existsSync(capPath)) {
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
  const perms = Array.isArray(cap.permissions) ? cap.permissions : [];
  if (perms.includes('process:default')) {
    const msg = 'tauri-security: src-tauri/capabilities/default.json grants overly broad "process:default" (scope down to "process:allow-restart")';
    if (STRICT_V3) errors.push(msg);
    else warnings.push(`[v3-warn] ${msg}`);
  }
  if (tauriConf?.csp && !perms.includes('process:default')) {
    console.log('  ok    tauri-security: explicit CSP configured and process:default absent');
  }
}

// 5. Tauri JS API/plugin versions must match their locked Rust counterparts.
try {
  const parity = checkTauriParity(
    JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')),
    fs.readFileSync(path.join(ROOT, 'src-tauri/Cargo.lock'), 'utf8'),
  );
  errors.push(...parity);
  if (parity.length === 0) console.log('  ok    tauri-parity: locked npm and Cargo major.minor versions match');
} catch (err) {
  errors.push(`tauri-parity: cannot read lockfiles (${err.message})`);
}

const elapsedMs = Math.round(performance.now() - START_MS);

for (const w of warnings) console.log(`  !     ${w}`);
for (const e of errors) console.error(`  ✗     ${e}`);

console.log(`\n  release-preflight completed in ${elapsedMs} ms (${errors.length} error(s), ${warnings.length} warning(s))`);
process.exit(errors.length > 0 ? 1 : 0);
