import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/*
 * The release workflow verifies v3 tri-platform deliverables (Web PWA, Tauri
 * Windows NSIS + updater signature/manifest, and Android APK — no legacy
 * Electron `.zip`) via `scripts/release-preflight.mjs --ci-release`.
 */

const WORKFLOW = readFileSync('.github/workflows/release.yml', 'utf8');
const SCRIPT = readFileSync('scripts/release-preflight.mjs', 'utf8');
const README = readFileSync('README.md', 'utf8');

describe('the release asset check is wired up', () => {
  it('should run release-preflight --ci-release as a step of the release workflow', () => {
    expect(WORKFLOW, 'the release workflow never runs release-preflight --ci-release')
      .toContain('scripts/release-preflight.mjs --ci-release');
  });

  it('should run against the tag being released, not the latest', () => {
    expect(WORKFLOW).toMatch(/release-preflight\.mjs --ci-release --strict "\$\{GITHUB_REF_NAME\}"/);
  });

  it('should give the step a token, or gh has no credentials on the runner', () => {
    const idx = WORKFLOW.indexOf('release-preflight.mjs --ci-release');
    const step = WORKFLOW.slice(Math.max(0, idx - 700), idx + 200);
    expect(step, 'the check step has no GITHUB_TOKEN').toContain('GITHUB_TOKEN');
  });

  it('should run after assets are uploaded and before the release is published', () => {
    const uploadAt = WORKFLOW.indexOf('includeUpdaterJson: true');
    const checkAt = WORKFLOW.indexOf('release-preflight.mjs --ci-release');
    const publishAt = WORKFLOW.indexOf('--draft=false');
    expect(uploadAt, 'the upload step moved — this ordering test needs rewriting').toBeGreaterThan(-1);
    expect(checkAt, 'the check runs before the assets are uploaded').toBeGreaterThan(uploadAt);
    expect(publishAt, 'the publish step moved').toBeGreaterThan(checkAt);
  });
});

describe('v3 tri-platform deliverable contracts (no Electron)', () => {
  it('should offer PWA, Android APK, and Windows Tauri installer in README (without Electron)', () => {
    for (const row of ['网页 / PWA', 'Android APK', 'Windows 安装包（Tauri）']) {
      expect(README, `README no longer offers ${row}`).toContain(row);
    }
    expect(README).not.toContain('Windows 免安装（Electron）');
  });

  it('should verify Tauri NSIS installer, updater signature, latest.json, and Android APK', () => {
    expect(SCRIPT).toMatch(/-setup\\\.exe\$\/i\.test/);
    expect(SCRIPT).toMatch(/\\\.sig\$\/i\.test/);
    expect(SCRIPT).toContain("a === 'latest.json'");
    expect(SCRIPT).toMatch(/lab-calc-\.\*\\\.apk\$\/i\.test/);
  });

  it('should fail loudly (exit 1) when gh cannot inspect the release', () => {
    // v3 fixes the legacy silent exit-0 bug so CI never publishes an unverified release.
    expect(SCRIPT).toMatch(/failed to fetch GitHub release[\s\S]{0,200}process\.exit\(1\)/);
  });
});
