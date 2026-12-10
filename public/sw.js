/**
 * Service worker — deterministic offline PWA support.
 *
 * Strategy:
 *   - Install: precache the build-stamped app shell and its offline essentials.
 *     Optional chunks are cached when requested. Does NOT call `self.skipWaiting()`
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
// array of the shell's URLs and their static dependencies.
const PRECACHE_RAW = '__PRECACHE_MANIFEST__';
const PRECACHE_MANIFEST = Array.isArray(PRECACHE_RAW)
  ? PRECACHE_RAW
  : ['./', './index.html'];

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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('lab-calc-')).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function fetchAndCache(request, cache) {
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    await cache?.put(request, res.clone()).catch(() => {});
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.href.startsWith(self.registration.scope)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE).catch(() => null);
    if (request.mode === 'navigate') {
      try {
        return await fetchAndCache(request, cache);
      } catch {
        return await cache?.match(request) ?? await cache?.match('./index.html') ?? Response.error();
      }
    }

    // Hashed chunks and other same-origin static assets are cached on first use.
    return await cache?.match(request) ?? fetchAndCache(request, cache);
  })());
});
