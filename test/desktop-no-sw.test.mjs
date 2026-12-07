import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';

/*
 * The desktop build must not register a service worker.
 *
 * ## The bug this pins
 *
 * Tauri serves the app from `http://tauri.localhost`, which is a **real HTTP
 * origin** — unlike Electron's `file://`, where `navigator.serviceWorker` is
 * genuinely absent. So the guard in `main.jsx` passed, the worker registered,
 * and its offline fallback (`caches.match('./index.html')`) began serving a
 * shell from an earlier build. That shell references hashed asset filenames
 * that no longer exist, so the window came up blank — and stayed blank, because
 * the cache outlives the process.
 *
 * Reproduced with a planted stale shell: `.tmp/diag/sw-stale-probe.mjs` showed
 * `rootChildren: 0` on relaunch, which is the white screen.
 *
 * ## Why the guard is a build constant and not a runtime check
 *
 * The old guard asked "does the browser have the API". The right question is
 * "does this build need an offline cache" — and for a packaged desktop app the
 * answer is no, because the assets are already on disk. A runtime check cannot
 * tell the two builds apart; they differ only in how they are served.
 */

const viteConfig = readFileSync('vite.config.js', 'utf8');
const mainJsx = readFileSync('src/ui/main.jsx', 'utf8');
const tauriConf = readFileSync('src-tauri/tauri.conf.json', 'utf8');

describe('desktop build and the service worker', () => {
  it('should define a build constant the app can branch on', () => {
    expect(viteConfig).toContain('__NO_SW__');
  });

  it('should set that constant for packaged native modes (tauri & android) only', () => {
    // The web PWA build keeps the worker: that is where offline caching has real value.
    // Packaged native builds (Tauri & Android) serve assets from local disk and set __NO_SW__ = true.
    expect(viteConfig).toMatch(/const isAndroid = mode === 'android'/);
    expect(viteConfig).toMatch(/const isTauri = mode === 'tauri'/);
    const expr = /__NO_SW__:\s*([^,\n]+),/.exec(viteConfig)?.[1];
    expect(expr, '__NO_SW__ must be defined as an expression').toBeTruthy();
    // eslint-disable-next-line no-new-func
    const resolve = new Function('mode', 'isAndroid', 'isTauri', `return (${expr});`);
    expect(resolve('tauri', false, true)).toBe(true);
    expect(resolve('android', true, false)).toBe(true);
    expect(resolve('web', false, false)).toBe(false);
    expect(resolve(undefined, false, false)).toBe(false);
  });

  it('should not register when the constant is set (and actively cleans up stale SW)', () => {
    // v3 branches with `if (__NO_SW__) { unregister + purge } else if ('serviceWorker' in navigator) { register }`.
    expect(mainJsx).toMatch(/if\s*\(\s*__NO_SW__\s*\)/);
    expect(mainJsx).toMatch(/unregister\(\)/);
    expect(mainJsx).toMatch(/else\s+if\s*\([^)]*'serviceWorker' in navigator/);
  });

  it('should still guard on the API existing, for the web build', () => {
    // `serviceWorker in navigator` is absent in older browsers and in any
    // non-secure context; registration must not break the app there.
    expect(mainJsx).toContain("'serviceWorker' in navigator");
  });

  it('should route the Tauri build through the tauri mode (ESM split, no SW)', () => {
    // Tauri serves from `http://tauri.localhost` (native ESM support) and sets
    // `__NO_SW__ = true` via `--mode tauri`, avoiding any single-file IIFE while
    // still disabling the Service Worker.
    expect(tauriConf).toContain('--mode tauri');
  });

  it('should no longer ship the legacy Electron packaging script', () => {
    expect(existsSync('scripts/package-desktop.mjs')).toBe(false);
    expect(existsSync('scripts/package-tauri.mjs')).toBe(true);
  });
});
