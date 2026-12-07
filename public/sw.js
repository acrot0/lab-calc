/**
 * Service worker — deterministic offline PWA support.
 *
 * Strategy:
 *   - Install: precache the build-stamped `__PRECACHE_MANIFEST__` (app shell +
 *     every emitted `dist/assets/*` chunk). Does NOT call `self.skipWaiting()`
 *     unconditionally, preventing live tabs from hitting `ChunkLoadError` when
 *     old hashed chunks disappear mid-session.
 *   - Controlled activation: listens for `postMessage({ type: 'SKIP_WAITING' })`
 *     so the app can prompt the user to reload cleanly into the new version.
 *   - Immutable hashed assets (`/assets/*-[hash].*`): strictly Cache-First
 *     with zero redundant background network fetches.
 *   - Navigation requests: Network-First with cache fallback to `./index.html`.
 */

const CACHE = 'lab-calc-__BUILD_ID__';

// Replaced at build time by Vite's `stampServiceWorker` plugin with the JSON
// array of all emitted `dist/assets/*` files plus `./` and `./index.html`.
const PRECACHE_RAW = '__PRECACHE_MANIFEST__';
const PRECACHE_MANIFEST = Array.isArray(PRECACHE_RAW)
  ? PRECACHE_RAW
  : ['./', './index.html'];

const HASHED_ASSET_RE = /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.[^/]+$/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE_MANIFEST)),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => caches.match(request).then((hit) => hit ?? caches.match('./index.html'))),
    );
    return;
  }

  // Immutable content-hashed chunks: strictly Cache-First, no background refetch.
  if (HASHED_ASSET_RE.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((hit) => {
        if (hit) return hit;
        return fetch(request).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy));
          }
          return res;
        });
      }),
    );
    return;
  }

  // Other same-origin static assets: Cache-First with network fallback.
  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(request, copy));
        }
        return res;
      });
    }),
  );
});
