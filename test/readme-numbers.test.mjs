import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

/*
 * Documentation drift guard (v3).
 *
 * Instead of maintaining brittle hardcoded test counts in READMEs (which drift
 * on every commit and required a dedicated regex scanner in v2), v3 removes
 * hardcoded suite counts from README.md / README.en.md altogether and enforces
 * architecture, version sync, and release gates via `scripts/arch-guard.mjs`
 * and `scripts/release-preflight.mjs`.
 */

const HARDCODED_TEST_COUNT_PATTERNS = [
  /\b\d{3,5}\s*个(?:自动化)?测试\b/,
  /\b\d{1,2},?\d{3}\s+(?:automated\s+)?tests\b/i,
  /测试\s*\d{3,5}\s*通过/,
  /\b\d{2,4}\s*(?:个测试文件|test files)\b/i,
];

describe('README has no hardcoded stale test counts', () => {
  for (const file of ['README.md', 'README.en.md']) {
    it(`${file} should not hardcode volatile test or test-file counts`, () => {
      const content = readFileSync(file, 'utf8');
      for (const re of HARDCODED_TEST_COUNT_PATTERNS) {
        expect(content, `${file} matched hardcoded count ${re}`).not.toMatch(re);
      }
    });
  }
});

describe('v3 verification gates are wired up', () => {
  it('should run typecheck, arch-guard, and release-preflight in npm run verify', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.scripts.verify).toContain('typecheck');
    expect(pkg.scripts.verify).toContain('npm run check');
    expect(pkg.scripts.check).toBe('node scripts/arch-guard.mjs --strict-v3');
    expect(pkg.scripts.verify).toContain('scripts/release-preflight.mjs');
  });

  it('should ship the v3 guard scripts on disk', () => {
    expect(existsSync('scripts/arch-guard.mjs')).toBe(true);
    expect(existsSync('scripts/release-preflight.mjs')).toBe(true);
  });
});
