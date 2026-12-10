import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const SW = 'public/sw.js';

describe('service worker', () => {
  const src = readFileSync(SW, 'utf8');

  it('should derive its cache name from a build-time id, not a constant', () => {
    // A fixed cache name means `activate` never purges anything: the worker
    // only deletes caches whose name differs from CACHE. A browser holding a
    // stale shell then falls back to an index.html referencing hashed assets
    // from a previous build, and the app fails to boot offline.
    expect(src, 'CACHE must embed __BUILD_ID__').toMatch(/const CACHE = ['`]lab-calc-.*__BUILD_ID__/);
    expect(src).toContain('__PRECACHE_MANIFEST__');
  });

  it('should use controlled SKIP_WAITING instead of unconditional skipWaiting in install', () => {
    const installBlock = /addEventListener\('install'[\s\S]*?\}\);/.exec(src)?.[0] ?? '';
    expect(installBlock).toBeTruthy();
    expect(installBlock).not.toContain('skipWaiting(');
    expect(src).toMatch(/addEventListener\('message'[\s\S]*?SKIP_WAITING[\s\S]*?skipWaiting\(\)/);
  });

  it('should purge caches that are not the current build', () => {
    expect(src).toContain('caches.delete');
    expect(src).toContain('k !== CACHE');
  });

  it('should only intercept same-origin GETs', () => {
    // Intercepting a POST or a cross-origin request would be a correctness bug,
    // not a performance one — the app must never see a cached mutation.
    expect(src).toContain("request.method !== 'GET'");
    expect(src).toContain('url.origin !== self.location.origin');
  });

  it('should never cache a non-ok or opaque response', () => {
    // Caching an error page poisons the cache with something unusable, and an
    // opaque response has no status to check later.
    expect(src).toContain("res.ok && res.type === 'basic'");
  });

  it('should not have been stamped in the source tree', () => {
    // The build writes to dist/ only. A stamped source file would mean the dev
    // server serves a frozen cache name.
    expect(src).not.toMatch(/lab-calc-\d{10,}/);
  });

  it('should ship a manifest alongside it', () => {
    expect(existsSync('public/manifest.webmanifest')).toBe(true);
  });

  it('precaches the shell and serves a visited lazy chunk with the network down', async () => {
    const origin = 'https://lab-calc.test';
    const scope = origin + '/lab-calc/';
    const handlers = new Map();
    const stored = new Map();
    const requested = [];
    let offline = false;
    const cache = {
      addAll: async (urls) => { urls.forEach((url) => stored.set(url, 'shell')); },
      put: async (request, response) => { stored.set(request.url, response); },
      match: async (request) => stored.get(request.url ?? request),
    };
    runInNewContext(src, {
      self: { location: { origin }, registration: { scope }, addEventListener: (event, listener) => handlers.set(event, listener) },
      caches: { open: async () => cache },
      fetch: async (request) => {
        requested.push(request.url);
        if (offline) throw Error('Offline');
        const response = { ok: true, type: 'basic', clone: () => response };
        return response;
      },
      URL,
      Response,
    });
    let result;
    handlers.get('install')({ waitUntil: (promise) => { result = promise; } });
    await result;
    expect([...stored.keys()]).toEqual(['./', './index.html']);
    const request = { method: 'GET', mode: 'cors', url: scope + 'assets/bench-pdf-demo123.js' };
    const fetchAsset = () => {
      handlers.get('fetch')({ request, respondWith: (promise) => { result = promise; } });
      return result;
    };
    const first = await fetchAsset();
    offline = true;
    expect(await fetchAsset()).toBe(first);
    expect(requested).toEqual([request.url]);
  });
});
