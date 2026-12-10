#!/usr/bin/env node
/**
 * Real built-artifact smoke test for `dist/`.
 *
 * Replaces `scripts/smoke.mjs` (which imported `src/` directly and never
 * verified the emitted Vite bundle).
 *
 * What this verifies:
 *   1. `dist/index.html` exists and every emitted hashed JS/CSS asset it
 *      references exists on disk and is non-empty.
 *   2. `dist/sw.js` (when emitted) has no unreplaced `__BUILD_ID__` placeholder.
 *   3. Classic/IIFE desktop builds contain zero raw `import.meta` tokens.
 *   4. Boots the actual built app inside `jsdom` with browser API shims,
 *      verifies zero uncaught errors, non-empty `#root`, and interactive
 *      calculator UI elements rendered.
 *
 * Usage:
 *   node scripts/smoke-dist.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = process.env.LAB_CALC_WEB_ROOT ? path.resolve(process.env.LAB_CALC_WEB_ROOT) : path.join(ROOT, 'dist');
const INDEX_HTML = path.join(DIST, 'index.html');

const errors = [];
const INITIAL_JS_GZIP_BUDGET = 355_000;

if (!fs.existsSync(INDEX_HTML)) {
  console.error('  FAIL  smoke-dist: dist/index.html not found (run `npm run build` first)');
  process.exit(1);
}

const html = fs.readFileSync(INDEX_HTML, 'utf8');

// 1. Parse and verify all referenced JS & CSS assets in dist/index.html
const scriptRe = /<script\b([^>]*)>/gi;
const linkRe = /<link\b([^>]*)>/gi;

const scripts = [];
for (const m of html.matchAll(scriptRe)) {
  const attrs = m[1];
  const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
  if (!srcMatch) continue;
  const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
  scripts.push({ src: srcMatch[1], isModule });
}

const stylesheets = [];
const preloads = [];
for (const m of html.matchAll(linkRe)) {
  const attrs = m[1];
  const relMatch = /\brel\s*=\s*["']([^"']+)["']/i.exec(attrs);
  const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs);
  if (!relMatch || !hrefMatch) continue;
  const rel = relMatch[1].toLowerCase();
  if (rel === 'stylesheet') stylesheets.push(hrefMatch[1]);
  else if (rel === 'modulepreload') preloads.push(hrefMatch[1]);
}

function resolveDistAsset(ref) {
  if (/^(?:https?:)?\/\/|^data:/i.test(ref)) return null;
  const clean = ref.split(/[?#]/)[0].replace(/^\.\//, '').replace(/^\//, '');
  return path.join(DIST, clean);
}

if (scripts.length === 0) {
  errors.push('dist/index.html references no <script src="..."> entry');
}
if (stylesheets.length === 0) {
  errors.push('dist/index.html references no <link rel="stylesheet"> asset');
}

for (const ref of [...scripts.map((s) => s.src), ...stylesheets, ...preloads]) {
  const abs = resolveDistAsset(ref);
  if (!abs) continue;
  if (!fs.existsSync(abs)) {
    errors.push(`missing emitted asset referenced by dist/index.html: ${ref}`);
  } else if (fs.statSync(abs).size === 0) {
    errors.push(`empty emitted asset referenced by dist/index.html: ${ref}`);
  }
}

// 2. Service worker build-id stamp check
const swPath = path.join(DIST, 'sw.js');
const workerAssets = fs.existsSync(path.join(DIST, 'assets'))
  ? fs.readdirSync(path.join(DIST, 'assets')).filter((name) => /^calc\.worker-[\w-]+\.js$/.test(name))
  : [];
if (!workerAssets.length) errors.push('Missing built calculation Worker in dist/assets');
for (const worker of workerAssets) {
  if (!fs.statSync(path.join(DIST, 'assets', worker)).size) errors.push(`Empty calculation Worker: ${worker}`);
}
if (fs.existsSync(swPath)) {
  const swText = fs.readFileSync(swPath, 'utf8');
  if (swText.includes('__BUILD_ID__')) {
    errors.push('dist/sw.js still contains unreplaced __BUILD_ID__ placeholder');
  }
  for (const worker of workerAssets) {
    if (!swText.includes(JSON.stringify(`./assets/${worker}`))) {
      errors.push(`Calculation Worker missing from offline precache: ${worker}`);
    }
  }
  const manifestText = /^const PRECACHE_RAW = (\[.*\]);$/m.exec(swText)?.[1];
  if (!manifestText) {
    errors.push('Missing app-shell precache manifest');
  } else {
    const manifest = JSON.parse(manifestText);
    for (const ref of [...scripts.map((entry) => entry.src), ...stylesheets, ...preloads]) {
      if (!manifest.includes('./' + ref.replace(/^\.\//, ''))) errors.push(`Shell asset missing from precache: ${ref}`);
    }
    for (const name of ['pdf', 'qr', 'smiles', 'search', 'publication', 'plate-studio', 'serial', 'barcode', 'labpack', 'official-packs']) {
      const matcher = new RegExp(`^bench-${name}-`);
      if (!fs.readdirSync(path.join(DIST, 'assets')).some((file) => matcher.test(file))) {
        errors.push(`Missing on-demand chunk: ${name}`);
      }
      if (manifest.some((ref) => matcher.test(path.posix.basename(ref)))) {
        errors.push(`On-demand chunk in initial precache: ${name}`);
      }
    }
  }
}

// Measure each statically reachable JavaScript asset exactly once, excluding import().
const initialScripts = new Map();
const pending = [...scripts.map(({ src }) => resolveDistAsset(src)), ...preloads.map(resolveDistAsset)];
while (pending.length) {
  const file = pending.pop();
  if (!file || initialScripts.has(file) || !fs.existsSync(file)) continue;
  const bytes = fs.readFileSync(file);
  initialScripts.set(file, gzipSync(bytes).length);
  const parsed = ts.createSourceFile(file, bytes.toString('utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  for (const statement of parsed.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith('.')) {
      pending.push(path.resolve(path.dirname(file), specifier.text));
    }
  }
}
const initialJsGzip = Array.from(initialScripts.values()).reduce((total, size) => total + size, 0);
if (initialJsGzip > INITIAL_JS_GZIP_BUDGET) {
  errors.push(`Initial static JS exceeds budget: ${initialJsGzip} > ${INITIAL_JS_GZIP_BUDGET} B gzip`);
}
if (Array.from(initialScripts.keys()).some((file) => /^bench-(?:publication|plate-studio|serial|barcode|labpack|official-packs)-/.test(path.basename(file)))) {
  errors.push('An on-demand module is reachable from the initial static JS');
}

// 3. IIFE bundle safety check (no raw import.meta outside module)
for (const s of scripts) {
  if (s.isModule) continue;
  const abs = resolveDistAsset(s.src);
  if (!abs || !fs.existsSync(abs)) continue;
  const code = fs.readFileSync(abs, 'utf8');
  if (/\bimport\.meta\b/.test(code)) {
    errors.push(`non-module bundle ${s.src} contains raw import.meta (breaks file:// desktop load)`);
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`  ✗  ${e}`);
  process.exit(1);
}

console.log(
  `  ok    dist manifest: ${scripts.length} script(s), ${stylesheets.length} stylesheet(s), ${preloads.length} preload(s) verified on disk`,
);
console.log(`  ok    initial static JS: ${initialJsGzip} / ${INITIAL_JS_GZIP_BUDGET} B gzip`);

// 4. Boot the built bundle inside jsdom and assert #root renders interactive UI
const dom = new JSDOM(html, {
  url: 'https://lab-calc.local/',
  pretendToBeVisual: true,
});

const { window } = dom;
const bootErrors = [];

const onWindowError = (ev) => {
  bootErrors.push(`window.error: ${ev.error?.stack ?? ev.message ?? String(ev)}`);
};
const onUnhandledRejection = (reason) => {
  bootErrors.push(`unhandledrejection: ${reason?.stack ?? String(reason)}`);
};

window.addEventListener('error', onWindowError);
process.on('unhandledRejection', onUnhandledRejection);

// Graceful browser API shims for jsdom
if (!window.matchMedia) {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return false; },
  });
}

if (!window.ResizeObserver) {
  window.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (!window.IntersectionObserver) {
  window.IntersectionObserver = class IntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

window.scrollTo = () => {};
if (window.HTMLElement) {
  window.HTMLElement.prototype.scrollIntoView = () => {};
}
if (window.SVGElement && !window.SVGElement.prototype.getBBox) {
  window.SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 100, height: 100 });
}
if (!window.URL.createObjectURL) {
  window.URL.createObjectURL = () => 'blob:smoke-dist';
  window.URL.revokeObjectURL = () => {};
}
if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
}

// Local dist/ fetch resolver so smoke-dist never hits real network
const origFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const urlStr = typeof input === 'string' ? input : (input?.url ?? '');
  const clean = urlStr.replace(/^https?:\/\/lab-calc\.local\/?/, '').replace(/^\.\//, '').replace(/^\//, '').split(/[?#]/)[0];
  const localPath = path.join(DIST, clean);
  if (clean && fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    const body = fs.readFileSync(localPath);
    return new Response(body, { status: 200 });
  }
  return new Response('', { status: 404 });
};

// Install jsdom globals on globalThis for ESM execution
const SHIM_KEYS = [
  'window', 'document', 'navigator', 'location', 'history', 'localStorage',
  'sessionStorage', 'HTMLElement', 'SVGElement', 'Element', 'Node', 'Document',
  'DocumentFragment', 'Event', 'CustomEvent', 'MouseEvent', 'KeyboardEvent',
  'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'DOMParser',
  'XMLSerializer', 'getComputedStyle', 'matchMedia', 'requestAnimationFrame',
  'cancelAnimationFrame', 'CSS', 'URL', 'Blob', 'File', 'FormData',
];

const prevGlobals = new Map();
for (const key of SHIM_KEYS) {
  if (!(key in window)) continue;
  const desc = Object.getOwnPropertyDescriptor(globalThis, key);
  prevGlobals.set(key, desc);
  try {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: window[key],
    });
  } catch {
    // Some Node globals may be non-configurable; ignore safely.
  }
}

try {
  for (const s of scripts) {
    const abs = resolveDistAsset(s.src);
    if (!abs) continue;
    if (s.isModule) {
      await import(pathToFileURL(abs).href);
    } else {
      const code = fs.readFileSync(abs, 'utf8');
      vm.runInThisContext(code, { filename: abs });
    }
  }

  // Allow React 19 concurrent root commit & initial effects to flush
  await new Promise((r) => setTimeout(r, 150));

  const rootEl = window.document.getElementById('root');
  if (!rootEl) {
    bootErrors.push('missing #root element in dist/index.html');
  } else {
    const htmlLen = rootEl.innerHTML.trim().length;
    const interactiveCount = rootEl.querySelectorAll('button, input, select, textarea, [role="tab"], [role="button"]').length;
    const textLen = (rootEl.textContent ?? '').trim().length;

    if (htmlLen === 0 || textLen === 0) {
      bootErrors.push('#root remained empty after booting built bundle');
    } else if (interactiveCount === 0) {
      bootErrors.push(`#root rendered ${htmlLen} chars but 0 interactive UI controls`);
    } else {
      console.log(
        `  ok    dist runtime boot: #root rendered (${htmlLen} HTML chars, ${interactiveCount} interactive controls, 0 uncaught errors)`,
      );
    }
  }
} catch (err) {
  bootErrors.push(`bundle execution threw: ${err?.stack ?? String(err)}`);
} finally {
  process.off('unhandledRejection', onUnhandledRejection);
  window.removeEventListener('error', onWindowError);
  for (const [key, desc] of prevGlobals) {
    try {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    } catch {
      // ignore
    }
  }
  globalThis.fetch = origFetch;
  dom.window.close();
}

if (bootErrors.length > 0) {
  console.error(`\n  FAIL  smoke-dist: ${bootErrors.length} runtime boot error(s):`);
  for (const e of bootErrors) console.error(`      ✗ ${e}`);
  process.exit(1);
}
process.exit(0);
