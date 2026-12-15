const CACHE_NAME = 'mandi-webforms-v1';
const CACHE_PREFIX = 'mandi-webforms-';
const MAX_CACHE_ENTRIES = 180;

const UNVERSIONED_PATHS = new Set([
  '/wf-init-check.js',
  '/client-config.json',
  '/site.webmanifest',
  '/apple-touch-icon.png',
  '/favicon.ico',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
]);

function isCacheableUrl(url) {
  if (url.origin !== self.location.origin) return false;
  if (url.pathname === '/f/sw.js') return false;
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/v1/') ||
    url.pathname.startsWith('/f/') ||
    UNVERSIONED_PATHS.has(url.pathname)
  );
}

function isImmutableAsset(url) {
  return (
    url.pathname.startsWith('/assets/') || url.pathname.startsWith('/f/icon-')
  );
}

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHE_ENTRIES) return;
  for (const key of keys.slice(0, keys.length - MAX_CACHE_ENTRIES)) {
    await cache.delete(key);
  }
}

async function putInCache(request, response) {
  if (!response || response.status !== 200) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const clone = response.clone();
    const headers = new Headers(clone.headers);
    // Central marks responses single-use with `Vary: *`, which Cache API
    // treats as unmatchable. We key entries by the full request URL already.
    headers.delete('Vary');
    headers.delete('Set-Cookie');
    const cacheable = new Response(clone.body, {
      status: clone.status,
      statusText: clone.statusText,
      headers,
    });
    await cache.put(request, cacheable);
  } catch (error) {
    // Cache storage can be unavailable or full; network still works.
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  await putInCache(request, response);
  return response;
}

function offlineNavigationResponse() {
  return new Response(
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offline</title></head><body><h1>You are offline</h1><p>Open this form once while online to cache it for offline use.</p></body></html>',
    {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    },
  );
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response && response.status === 200) await putInCache(request, response);
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') return offlineNavigationResponse();
    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type !== 'CACHE_URLS' || !Array.isArray(data.urls)) return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      for (const rawUrl of data.urls.slice(0, 220)) {
        try {
          const url = new URL(rawUrl, self.location.origin);
          if (!isCacheableUrl(url)) continue;
          const request = new Request(url.href, {
            credentials: 'same-origin',
            cache: 'no-store',
          });
          const response = await fetch(request);
          if (response && response.status === 200) await putInCache(request, response);
        } catch (error) {
          // One failed resource must not stop the rest of the cache fill.
        }
      }
      await trimCache(cache);
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }
  if (!isCacheableUrl(url)) return;

  if (isImmutableAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(networkFirst(request));
});
