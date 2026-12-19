// This source is never registered directly. Vite inserts the release's static inventory.
const { version, files } = /* @build:precache */ { version: "", files: [] };
const scope = self.registration.scope;
const prefix = 'difflens-shell:' + encodeURIComponent(scope) + ':';
const name = prefix + version;
const shell = new URL('index.html', scope).href;
const assets = new Map(files.map(([path, integrity]) => [new URL(path, scope).href, integrity]));

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const existed = await caches.has(name);
    const cache = await caches.open(name);
    try {
      // addAll commits as one batch. Integrity also rejects mixed-release bytes
      // if a deployment races installation of a file with a stable name.
      await cache.addAll(Array.from(assets, ([url, integrity]) => new Request(url, {
        cache: 'reload', credentials: 'omit', redirect: 'error', mode: 'same-origin',
        referrerPolicy: 'no-referrer', integrity,
      })));
    } catch (error) {
      if (!existed) await caches.delete(name);
      throw error;
    }
    // Do not skipWaiting. Existing controlled tabs finish with their original release.
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== name && key.startsWith(prefix) && /^[0-9a-f]{64}$/.test(key.slice(prefix.length))) {
        await caches.delete(key);
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range') || request.headers.has('authorization')) return;
  let key = request.url;
  if (request.mode === 'navigate') {
    // Hash-only share links use the same public shell. Never look up or write
    // user data as a cache key. Queries and unrelated paths pass through.
    key = key.split('#', 1)[0];
    if (key !== scope && key !== shell) return;
    key = shell;
  } else if (!assets.has(key)) return;
  // Only exact precached keys can be read. No runtime puts, including on miss.
  event.respondWith(caches.match(key, { cacheName: name }).then((response) => response || fetch(request)));
});
