#!/usr/bin/env node
/**
 * Install the repository's git hooks.
 *
 * Hooks live in `.git/hooks/` (not tracked by git), so `npm install` runs this
 * via the `prepare` script to wire two fast, zero-dependency local gates:
 *
 *   - `commit-msg` -> `scripts/release-preflight.mjs --commit-msg "$1"`
 *                     (rejects AI authorship attribution trailers)
 *   - `pre-commit` -> `scripts/arch-guard.mjs`
 *                     (enforces single-pass imports, exports, purity, icons,
 *                      licences, and CSS/design invariants)
 *
 * Existing hooks not installed by this script are left untouched.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function resolveHooksDir() {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (out) return path.resolve(ROOT, out);
  } catch {
    // Fallback to standard `.git/hooks` if git is unavailable
  }
  return path.join(ROOT, '.git', 'hooks');
}

const HOOKS_DIR = resolveHooksDir();

if (!fs.existsSync(HOOKS_DIR)) {
  // Not a git checkout or hooks directory absent; skip silently.
  process.exit(0);
}

const HOOKS = [
  {
    name: 'commit-msg',
    markers: ['lab-calc: release-preflight commit-msg', 'lab-calc: check-authorship'],
    body: `#!/bin/sh
# lab-calc: release-preflight commit-msg
# Installed by scripts/install-hooks.mjs. Rejects AI authorship trailers.
exec node "$(git rev-parse --show-toplevel)/scripts/release-preflight.mjs" --commit-msg "$1"
`,
    label: 'commit-msg -> scripts/release-preflight.mjs --commit-msg',
  },
  {
    name: 'pre-commit',
    markers: ['lab-calc: arch-guard pre-commit'],
    body: `#!/bin/sh
# lab-calc: arch-guard pre-commit
# Installed by scripts/install-hooks.mjs. Runs unified architecture & quality guard.
exec node "$(git rev-parse --show-toplevel)/scripts/arch-guard.mjs"
`,
    label: 'pre-commit -> scripts/arch-guard.mjs',
  },
];

for (const hook of HOOKS) {
  const target = path.join(HOOKS_DIR, hook.name);
  if (fs.existsSync(target)) {
    const existing = fs.readFileSync(target, 'utf8');
    if (!hook.markers.some((m) => existing.includes(m))) {
      console.warn(`  ! ${hook.name} hook already exists and is not managed by lab-calc, skipping`);
      continue;
    }
  }
  fs.writeFileSync(target, hook.body, { mode: 0o755 });
  console.log(`  ok    installed ${hook.label}`);
}
