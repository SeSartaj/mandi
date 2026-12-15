(function (global) {
  'use strict';

  var DB_NAME = 'mandi-webforms-drafts';
  var DB_VERSION = 1;
  var STORE = 'drafts';
  var QUEUE_DB = 'mandi-webforms-queue';
  var QUEUE_STORE = 'submissions';
  var CHANNEL_NAME = 'mandi-drafts';
  var CHANGED_KEY = 'mandi-drafts-changed';

  var channel = null;
  try {
    if (global.BroadcastChannel) channel = new global.BroadcastChannel(CHANNEL_NAME);
  } catch (error) {
    channel = null;
  }

  function openDb() {
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function openQueueDb() {
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(QUEUE_DB, 1);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(QUEUE_STORE)) {
          db.createObjectStore(QUEUE_STORE, { keyPath: 'id', autoIncrement: true });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error); };
    });
  }

  function requestResult(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  async function withStore(mode, callback) {
    var db = await openDb();
    try {
      var tx = db.transaction(STORE, mode);
      var done = txDone(tx);
      var result = await callback(tx.objectStore(STORE));
      await done;
      return result;
    } finally {
      db.close();
    }
  }

  function createId() {
    try {
      if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    } catch (error) {
      // Fall through to timestamp id.
    }
    return 'draft-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  async function getDraft(id) {
    if (!id) return null;
    try {
      return await withStore('readonly', function (store) {
        return requestResult(store.get(id));
      });
    } catch (error) {
      return null;
    }
  }

  async function listDrafts(portalToken) {
    var rows = [];
    try {
      rows = await withStore('readonly', function (store) {
        return requestResult(store.getAll());
      });
    } catch (error) {
      return [];
    }
    rows = Array.isArray(rows) ? rows : [];
    if (portalToken) {
      rows = rows.filter(function (row) {
        return !row.portalToken || row.portalToken === portalToken;
      });
    }
    return rows.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
  }

  async function putDraft(record) {
    if (!record || !record.id) throw new Error('Draft id is required.');
    return withStore('readwrite', function (store) {
      return requestResult(store.put(record));
    });
  }

  async function deleteDraft(id) {
    if (!id) return;
    try {
      await withStore('readwrite', function (store) {
        return requestResult(store.delete(id));
      });
    } catch (error) {
      // Deleting a missing draft is harmless.
    }
  }

  function notifyChanged() {
    try {
      global.dispatchEvent(new CustomEvent('mandi-drafts-changed'));
    } catch (error) {
      // CustomEvent can be unavailable in very old browsers.
    }
    try {
      if (channel) channel.postMessage({ type: 'changed', at: Date.now() });
    } catch (error) {
      // BroadcastChannel is best-effort.
    }
    try {
      global.localStorage.setItem(CHANGED_KEY, String(Date.now()));
    } catch (error) {
      // Storage can be unavailable in private mode.
    }
  }

  function subscribe(callback) {
    var handler = function () {
      try { callback(); } catch (error) { /* listener error */ }
    };
    var storageHandler = function (event) {
      if (event.key === CHANGED_KEY) handler();
    };
    var channelHandler = function () { handler(); };
    global.addEventListener('mandi-drafts-changed', handler);
    global.addEventListener('storage', storageHandler);
    if (channel) {
      try { channel.addEventListener('message', channelHandler); } catch (error) {
        channel.onmessage = channelHandler;
      }
    }
    return function unsubscribe() {
      global.removeEventListener('mandi-drafts-changed', handler);
      global.removeEventListener('storage', storageHandler);
      if (channel) {
        try { channel.removeEventListener('message', channelHandler); } catch (error) {
          if (channel.onmessage === channelHandler) channel.onmessage = null;
        }
      }
    };
  }

  function deviceId() {
    var key = 'odk-deviceid';
    try {
      var existing = global.localStorage.getItem(key);
      if (existing) return existing;
      var alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
      var bytes = new Uint8Array(16);
      if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
      else for (var i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
      var code = '';
      for (var j = 0; j < bytes.length; j += 1) code += alphabet[bytes[j] % alphabet.length];
      var value = 'wf:' + code;
      global.localStorage.setItem(key, value);
      return value;
    } catch (error) {
      return 'wf:unknown';
    }
  }

  function parseInstanceId(xml) {
    if (!xml) return '';
    var match = String(xml).match(/<(?:[A-Za-z0-9_.-]+:)?instanceID[^>]*>\s*([^<]+?)\s*<\/(?:[A-Za-z0-9_.-]+:)?instanceID>/i);
    if (match) return match[1].trim();
    var attr = String(xml).match(/\binstanceID\s*=\s*["']([^"']+)["']/i);
    return attr ? attr[1].trim() : '';
  }

  async function responseError(response) {
    var detail = '';
    try {
      var text = await response.text();
      if (text) {
        try {
          var payload = JSON.parse(text);
          detail = payload.message || payload.error || '';
        } catch (error) {
          detail = text.slice(0, 180);
        }
      }
    } catch (error) {
      // Response body is optional.
    }
    return 'HTTP ' + response.status + (detail ? ': ' + detail : '');
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
    var opts = Object.assign({}, options || {}, { signal: controller.signal });
    return fetch(url, opts).finally(function () { clearTimeout(timer); });
  }

  function isQueued(response) {
    try {
      return !!response.headers && response.headers.get('X-Mandi-Offline-Queued') === 'true';
    } catch (error) {
      return false;
    }
  }

  async function sendDraft(draft) {
    if (!draft || !draft.xml) throw new Error('This draft has no form data.');
    var projectId = draft.projectId;
    var xmlFormId = draft.xmlFormId;
    var st = draft.st || '';
    if (!projectId || !xmlFormId) throw new Error('This draft is missing its form details.');

    var queued = false;
    var instanceId = draft.instanceId || parseInstanceId(draft.xml) || '';
    try {
      if (!draft.sentPrimary) {
        var params = new URLSearchParams();
        if (st) params.set('st', st);
        params.set('deviceID', deviceId());
        var primaryUrl = '/v1/projects/' + encodeURIComponent(projectId) +
          '/forms/' + encodeURIComponent(xmlFormId) +
          '/submissions?' + params.toString();
        var primary = await fetchWithTimeout(primaryUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/xml',
            'odk-client': 'odk-web-forms/1.1.1',
            'Accept': 'application/json, text/plain, */*',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: draft.xml,
          credentials: 'same-origin'
        }, 60000);
        var primaryQueued = isQueued(primary);
        if (!primary.ok) throw new Error(await responseError(primary));
        var payload = {};
        try { payload = await primary.json(); } catch (error) { payload = {}; }
        instanceId = (payload && payload.instanceId) || instanceId;
        if (!instanceId) throw new Error('Central did not return an instance ID.');
        draft.instanceId = instanceId;
        draft.sentPrimary = true;
        if (primaryQueued) queued = true;
        draft.updatedAt = Date.now();
        draft.lastError = '';
        try { await putDraft(draft); } catch (error) { /* keep going */ }
      }

      var attachments = Array.isArray(draft.attachments) ? draft.attachments : [];
      for (var i = 0; i < attachments.length; i += 1) {
        var attachment = attachments[i];
        if (!attachment || !attachment.name || !instanceId) continue;
        var blob = new Blob([attachment.data], {
          type: attachment.type || 'application/octet-stream'
        });
        var attachmentUrl = '/v1/projects/' + encodeURIComponent(projectId) +
          '/forms/' + encodeURIComponent(xmlFormId) +
          '/submissions/' + encodeURIComponent(instanceId) +
          '/attachments/' + encodeURIComponent(attachment.name) +
          (st ? '?st=' + encodeURIComponent(st) : '');
        var uploaded = await fetchWithTimeout(attachmentUrl, {
          method: 'POST',
          headers: {
            'Content-Type': attachment.type || 'application/octet-stream',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: blob,
          credentials: 'same-origin'
        }, 120000);
        if (isQueued(uploaded)) {
          queued = true;
          continue;
        }
        if (!uploaded.ok && uploaded.status !== 409) {
          throw new Error(await responseError(uploaded));
        }
      }

      await deleteDraft(draft.id);
      notifyChanged();
      return { queued: queued, instanceId: instanceId };
    } catch (error) {
      draft.lastError = error && error.message ? error.message : String(error);
      draft.updatedAt = Date.now();
      try { await putDraft(draft); } catch (persistError) { /* best-effort */ }
      notifyChanged();
      throw error;
    }
  }

  async function listQueued() {
    var rows = [];
    var db;
    try {
      db = await openQueueDb();
      var tx = db.transaction(QUEUE_STORE, 'readonly');
      var done = txDone(tx);
      rows = await requestResult(tx.objectStore(QUEUE_STORE).getAll());
      await done;
    } catch (error) {
      return [];
    } finally {
      if (db) db.close();
    }
    var queued = [];
    for (var i = 0; i < rows.length; i += 1) {
      var item = rows[i];
      var pathname = '';
      try { pathname = new URL(item.url, global.location.origin).pathname; } catch (error) { continue; }
      var match = pathname.match(/^\/v1\/projects\/(\d+)\/forms\/([^/]+)\/(?:draft\/)?submissions\/?$/);
      if (!match) continue;
      queued.push({
        id: item.id,
        submissionKey: item.submissionKey || '',
        projectId: match[1],
        xmlFormId: decodeURIComponent(match[2]),
        instanceId: item.instanceId || '',
        createdAt: item.createdAt || 0,
        attempts: item.attempts || 0,
        lastError: item.lastError || ''
      });
    }
    return queued.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
  }

  function requestFlush() {
    try {
      if (!global.navigator.serviceWorker) return;
      global.navigator.serviceWorker.ready.then(function (registration) {
        var worker = registration.active || registration.waiting || registration.installing;
        if (worker) worker.postMessage({ type: 'FLUSH_QUEUE' });
      }).catch(function () { /* no worker */ });
    } catch (error) {
      // Best-effort.
    }
  }

  global.MandiDrafts = {
    createId: createId,
    getDraft: getDraft,
    listDrafts: listDrafts,
    putDraft: putDraft,
    deleteDraft: deleteDraft,
    notifyChanged: notifyChanged,
    subscribe: subscribe,
    sendDraft: sendDraft,
    listQueued: listQueued,
    requestFlush: requestFlush,
    parseInstanceId: parseInstanceId
  };
})(window);
