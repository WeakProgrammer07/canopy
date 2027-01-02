/* Canopy Service Worker — Offline-first App Shell & Asset Cache */
const SHELL_CACHE = 'canopy-shell-v1';
const ASSET_CACHE = 'canopy-assets-v1';

const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys
        .filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE)
        .map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache live SSE stream or mutable API JSON (handled by app snapshot cache)
  if (url.pathname.startsWith('/api/')) {
    // Vault & daily note image attachments are safe to cache-first for offline reading
    if (url.pathname.startsWith('/api/vault/asset') || url.pathname.startsWith('/api/notes/attachments/')) {
      event.respondWith(
        caches.open(ASSET_CACHE).then(async (cache) => {
          const cached = await cache.match(req);
          if (cached) return cached;
          const res = await fetch(req);
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
      );
    }
    return;
  }

  // Navigation / index.html: network-first so updates land immediately, fall back to cached shell offline
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy));
          }
          return res;
        })
        .catch(async () => (await caches.match('/')) || new Response('Canopy is offline.', { status: 503 }))
    );
    return;
  }

  // Static JS/CSS/fonts/SVG: stale-while-revalidate for instant launch + offline support
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const networkPromise = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);
      return cached || (await networkPromise) || new Response('', { status: 504 });
    })
  );
});
