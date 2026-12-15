const CACHE_NAME = 'mandi-webforms-v2';
const CACHE_PREFIX = 'mandi-webforms-';
const MAX_CACHE_ENTRIES = 420;
const QUEUE_DB = 'mandi-webforms-queue';
const QUEUE_STORE = 'submissions';
const SYNC_TAG = 'mandi-submit-queue';
const DRAFT_SYNC_TAG = 'mandi-draft-send';
const SUBMISSION_PATH = /^\/v1\/projects\/\d+\/forms\/[^/]+\/(?:draft\/)?submissions(?:\/[^/]+\/attachments\/[^/]+)?\/?$/;

try {
  importScripts('/wf-drafts.js');
} catch (error) {
  self.MandiDrafts = null;
}

const UNVERSIONED_PATHS = new Set([
  '/wf-init-check.js',
  '/wf-drafts.js',
  '/wf-form-actions.js',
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
    url.pathname.startsWith('/api/v1/web-form-portal/') ||
    UNVERSIONED_PATHS.has(url.pathname)
  );
}

function isImmutableAsset(url) {
  return (
    url.pathname.startsWith('/assets/') || url.pathname.startsWith('/f/icon-')
  );
}

function isSubmissionRequest(request) {
  if (request.method !== 'POST') return false;
  try {
    const url = new URL(request.url);
    return url.origin === self.location.origin && SUBMISSION_PATH.test(url.pathname);
  } catch (error) {
    return false;
  }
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

async function cachedPortalFallback(cache, request) {
  try {
    const url = new URL(request.url);
    if (url.pathname !== '/f' && url.pathname !== '/f/' && !url.pathname.startsWith('/f/collect/')) {
      return null;
    }
    const keys = await cache.keys();
    for (const key of keys) {
      let keyUrl;
      try {
        keyUrl = new URL(key.url);
      } catch (error) {
        continue;
      }
      if (!keyUrl.pathname.startsWith('/f/collect/')) continue;
      const cached = await cache.match(key);
      if (cached) return cached;
    }
  } catch (error) {
    // Best-effort fallback.
  }
  return null;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  if (self.navigator.onLine === false) {
    const cachedOffline = await cache.match(request);
    if (cachedOffline) return cachedOffline;
    if (request.mode === 'navigate') {
      const portalFallback = await cachedPortalFallback(cache, request);
      if (portalFallback) return portalFallback;
      return offlineNavigationResponse();
    }
    throw new Error('offline');
  }
  try {
    const response = await fetch(request);
    if (response && response.status === 200) await putInCache(request, response);
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const portalFallback = await cachedPortalFallback(cache, request);
      if (portalFallback) return portalFallback;
      return offlineNavigationResponse();
    }
    throw error;
  }
}

function openQueueDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(QUEUE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        db.createObjectStore(QUEUE_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function queueList() {
  const db = await openQueueDb();
  try {
    const tx = db.transaction(QUEUE_STORE, 'readonly');
    const request = tx.objectStore(QUEUE_STORE).getAll();
    const items = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return items.sort((a, b) => (a.id || 0) - (b.id || 0));
  } finally {
    db.close();
  }
}

async function queueAdd(item) {
  const db = await openQueueDb();
  try {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).add(item);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

async function queueUpdate(item) {
  const db = await openQueueDb();
  try {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).put(item);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

async function queueDelete(id) {
  const db = await openQueueDb();
  try {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).delete(id);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

function decodePathValue(value) {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

function submissionInfo(request, body) {
  try {
    const url = new URL(request.url);
    const attachment = url.pathname.match(
      /^\/v1\/projects\/(\d+)\/forms\/([^/]+)\/(?:draft\/)?submissions\/([^/]+)\/attachments\/[^/]+\/?$/,
    );
    if (attachment) {
      return {
        kind: 'attachment',
        instanceId: decodePathValue(attachment[3]),
        submissionKey: `p${attachment[1]}:f${decodePathValue(attachment[2])}:s${decodePathValue(attachment[3])}`,
      };
    }
    const primary = url.pathname.match(
      /^\/v1\/projects\/(\d+)\/forms\/([^/]+)\/(?:draft\/)?submissions\/?$/,
    );
    if (primary) {
      let text = '';
      try {
        text = new TextDecoder().decode(body);
      } catch (error) {
        // Non-XML body; fall back to per-request key.
      }
      let instanceId = '';
      const xmlMatch = text.match(
        /<(?:[A-Za-z0-9_.-]+:)?instanceID[^>]*>([^<]+)<\/(?:[A-Za-z0-9_.-]+:)?instanceID>/i,
      );
      if (xmlMatch) instanceId = xmlMatch[1].trim();
      if (!instanceId) {
        const attrMatch = text.match(/\binstanceID\s*=\s*["']([^"']+)["']/i);
        if (attrMatch) instanceId = attrMatch[1].trim();
      }
      return {
        kind: 'primary',
        instanceId,
        submissionKey: instanceId
          ? `p${primary[1]}:f${decodePathValue(primary[2])}:s${instanceId}`
          : `${request.url}#${Date.now()}`,
      };
    }
  } catch (error) {
    // Fall through to unique key.
  }
  return { kind: 'unknown', submissionKey: `${request.url}#${Date.now()}` };
}

async function queueRequest(request) {
  const body = await request.arrayBuffer();
  const headers = {};
  request.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (
      lower === 'cookie' ||
      lower === 'content-length' ||
      lower === 'host' ||
      lower === 'connection'
    ) {
      return;
    }
    headers[key] = value;
  });
  const info = submissionInfo(request, body);
  await queueAdd({
    url: request.url,
    method: request.method || 'POST',
    headers,
    body,
    instanceId: info.instanceId || '',
    submissionKey: info.submissionKey,
    createdAt: Date.now(),
    attempts: 0,
    lastError: '',
  });
  return info;
}

function syntheticQueuedResponse(info) {
  const payload =
    info && info.kind === 'primary' && info.instanceId
      ? { instanceId: info.instanceId }
      : {};
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'X-Mandi-Offline-Queued': 'true',
    },
  });
}

async function requestBackgroundSync() {
  try {
    if (self.registration && self.registration.sync) {
      await self.registration.sync.register(SYNC_TAG);
    }
  } catch (error) {
    // Background Sync is optional; page triggers flush on reconnect.
  }
}

async function notifyClients(type) {
  try {
    const clients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true,
    });
    for (const client of clients) client.postMessage({ type });
  } catch (error) {
    // No controlled clients.
  }
}

async function handleSubmissionRequest(request) {
  const queuedCopy = request.clone();
  if (self.navigator.onLine === false) {
    try {
      const info = await queueRequest(queuedCopy);
      await requestBackgroundSync();
      await notifyClients('QUEUE_UPDATED');
      return syntheticQueuedResponse(info);
    } catch (error) {
      return new Response(
        JSON.stringify({ code: 503, message: 'Could not save this form offline.' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }
  try {
    return await fetch(request);
  } catch (error) {
    try {
      const info = await queueRequest(queuedCopy);
      await requestBackgroundSync();
      await notifyClients('QUEUE_UPDATED');
      return syntheticQueuedResponse(info);
    } catch (queueError) {
      return new Response(
        JSON.stringify({ code: 503, message: 'Could not save this form offline.' }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }
}

let flushing = false;

function isPermanentQueueStatus(status) {
  return status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429;
}

async function responseDetail(response) {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const payload = JSON.parse(text);
      return String(payload.message || payload.error || '').slice(0, 180);
    } catch (error) {
      return text.slice(0, 180);
    }
  } catch (error) {
    return '';
  }
}

async function flushQueue(force) {
  if (flushing || self.navigator.onLine === false) return false;
  flushing = true;
  let retry = false;
  try {
    const items = await queueList();
    const blocked = new Set();
    for (const item of items) {
      const key = item.submissionKey || ('id:' + item.id);
      if (blocked.has(key)) continue;
      if (item.permanent && !force) {
        blocked.add(key);
        continue;
      }
      let response;
      try {
        response = await fetch(item.url, {
          method: item.method || 'POST',
          headers: item.headers || {},
          body: item.body,
          credentials: 'same-origin',
          cache: 'no-store',
        });
      } catch (error) {
        item.attempts = (item.attempts || 0) + 1;
        item.lastAttemptAt = Date.now();
        item.lastError = 'Waiting for connection';
        item.permanent = false;
        await queueUpdate(item);
        retry = true;
        break;
      }
      if (response.ok || response.status === 409) {
        await queueDelete(item.id);
        continue;
      }
      const detail = await responseDetail(response);
      const status = response.status;
      item.attempts = (item.attempts || 0) + 1;
      item.lastAttemptAt = Date.now();
      item.lastError = 'HTTP ' + status + (detail ? ': ' + detail : '');
      item.permanent = isPermanentQueueStatus(status);
      await queueUpdate(item);
      if (item.permanent) {
        blocked.add(key);
        continue;
      }
      retry = true;
      break;
    }
  } catch (error) {
    retry = true;
  } finally {
    flushing = false;
    await notifyClients('QUEUE_UPDATED');
  }
  return retry;
}

let flushingDrafts = false;

async function flushDrafts() {
  if (flushingDrafts) return;
  if (!self.MandiDrafts || typeof self.MandiDrafts.flushPendingDrafts !== 'function') return;
  if (self.navigator.onLine === false) return;
  flushingDrafts = true;
  try {
    await self.MandiDrafts.flushPendingDrafts({
      owner: 'sw-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    });
  } catch (error) {
    // Draft storage or network failure; retry on the next trigger.
  } finally {
    flushingDrafts = false;
    await notifyClients('DRAFTS_UPDATED');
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
      await flushQueue();
      await flushDrafts();
    })(),
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(
      flushQueue(false).then((retry) => {
        if (retry) throw new Error('Offline queue upload failed');
      }),
    );
  }
  if (event.tag === DRAFT_SYNC_TAG) event.waitUntil(flushDrafts());
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === DRAFT_SYNC_TAG) event.waitUntil(flushDrafts());
  if (event.tag === SYNC_TAG) event.waitUntil(flushQueue(false));
});

self.addEventListener('online', () => {
  flushQueue();
  flushDrafts();
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'FLUSH_QUEUE') {
    event.waitUntil(flushQueue(!!data.force));
    return;
  }
  if (data.type === 'FLUSH_DRAFTS') {
    event.waitUntil(flushDrafts());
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
      await flushQueue();
      await flushDrafts();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (isSubmissionRequest(request)) {
    event.respondWith(handleSubmissionRequest(request));
    return;
  }
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch (error) {
    return;
  }
  if (!isCacheableUrl(url)) return;

  if (request.mode === 'navigate' && self.navigator.onLine !== false) {
    event.waitUntil(flushQueue());
    event.waitUntil(flushDrafts());
  }
  if (isImmutableAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(networkFirst(request));
});
