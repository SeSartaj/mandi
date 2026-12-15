(function (global) {
  'use strict';

  var DB_NAME = 'mandi-webforms-drafts';
  var DB_VERSION = 1;
  var STORE = 'drafts';
  var QUEUE_DB = 'mandi-webforms-queue';
  var QUEUE_STORE = 'submissions';
  var CHANNEL_NAME = 'mandi-drafts';
  var CHANGED_KEY = 'mandi-drafts-changed';
  var DRAFT_SYNC_TAG = 'mandi-draft-send';
  var PERIODIC_SYNC_INTERVAL = 15 * 60 * 1000;
  var SEND_LOCK_MS = 5 * 60 * 1000;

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
      // BroadcastChannel can be unavailable in workers.
    }
    try {
      if (global.localStorage) global.localStorage.setItem(CHANGED_KEY, String(Date.now()));
    } catch (error) {
      // Storage can be unavailable in private mode or service workers.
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
    try { global.addEventListener('mandi-drafts-changed', handler); } catch (error) { /* worker */ }
    try { global.addEventListener('storage', storageHandler); } catch (error) { /* worker */ }
    if (channel) {
      try { channel.addEventListener('message', channelHandler); } catch (error) {
        channel.onmessage = channelHandler;
      }
    }
    return function unsubscribe() {
      try { global.removeEventListener('mandi-drafts-changed', handler); } catch (error) { /* ignore */ }
      try { global.removeEventListener('storage', storageHandler); } catch (error) { /* ignore */ }
      if (channel) {
        try { channel.removeEventListener('message', channelHandler); } catch (error) {
          if (channel.onmessage === channelHandler) channel.onmessage = null;
        }
      }
    };
  }

  function deviceId(record) {
    if (record && record.deviceId) return record.deviceId;
    var key = 'odk-deviceid';
    try {
      if (global.localStorage) {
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
      }
    } catch (error) {
      // Fall back below.
    }
    return 'wf:background';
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
    return fetch(url, opts).catch(function (error) {
      var networkError = new Error(
        error && error.name === 'AbortError'
          ? 'Request timed out. Will retry when connected.'
          : 'Waiting for connection.'
      );
      networkError.network = true;
      networkError.cause = error;
      throw networkError;
    }).finally(function () { clearTimeout(timer); });
  }

  function isQueued(response) {
    try {
      return !!response.headers && response.headers.get('X-Mandi-Offline-Queued') === 'true';
    } catch (error) {
      return false;
    }
  }

  function attachmentsSignature(record) {
    var items = (record && Array.isArray(record.attachments) ? record.attachments : [])
      .filter(function (item) { return item && item.name; })
      .map(function (item) {
        var size = 0;
        if (item.data) {
          if (typeof item.data.byteLength === 'number') size = item.data.byteLength;
          else if (typeof item.data.length === 'number') size = item.data.length;
        }
        return item.name + '|' + (item.type || '') + '|' + size;
      })
      .sort();
    return items.join(';');
  }

  function deleteDraftIfUnlocked(id) {
    if (!id) return Promise.resolve({ deleted: false, locked: false });
    return new Promise(function (resolve, reject) {
      openDb().then(function (db) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var result = { deleted: false, locked: false };
        var request = store.get(id);
        request.onsuccess = function () {
          var current = request.result;
          if (!current) return;
          if (current.sendLockUntil && current.sendLockUntil > Date.now() && current.sendLockOwner) {
            result.locked = true;
            return;
          }
          store.delete(id);
          result.deleted = true;
        };
        tx.oncomplete = function () {
          db.close();
          if (result.deleted || result.locked) notifyChanged();
          resolve(result);
        };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      }).catch(reject);
    });
  }

  function saveDraftRecord(record, options) {
    options = options || {};
    if (!record || !record.id) return Promise.reject(new Error('Draft id is required.'));
    return new Promise(function (resolve, reject) {
      openDb().then(function (db) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var stored = null;
        var request = store.get(record.id);
        request.onsuccess = function () {
          var current = request.result;
          if (!current) {
            if (options.isNew) {
              store.put(record);
              stored = record;
            }
            return;
          }
          var now = Date.now();
          var lockActive = !!(current.sendLockUntil && current.sendLockUntil > now && current.sendLockOwner);
          if (lockActive) {
            var sameXml = current.xml === record.xml;
            var sameContent = sameXml && attachmentsSignature(current) === attachmentsSignature(record);
            if (sameContent && options.skipIfUnchanged) {
              stored = current;
              return;
            }
            record.sentPrimary = sameXml ? !!current.sentPrimary : false;
            record.instanceId = sameXml
              ? (current.instanceId || record.instanceId || '')
              : (record.instanceId || '');
            record.uploadedAttachments = sameContent ? (current.uploadedAttachments || []) : [];
            record.queued = sameContent ? !!current.queued : false;
            record.waitingForConnection = sameContent ? !!current.waitingForConnection : false;
            record.attempts = sameXml ? (current.attempts || 0) : 0;
            record.lastAttemptAt = sameXml ? (current.lastAttemptAt || 0) : 0;
            record.nextAttemptAt = sameXml ? (current.nextAttemptAt || 0) : 0;
            record.deviceId = record.deviceId || current.deviceId || '';
            record.sendLockOwner = current.sendLockOwner;
            record.sendLockUntil = current.sendLockUntil;
          }
          store.put(record);
          stored = record;
        };
        tx.oncomplete = function () { db.close(); resolve(stored); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      }).catch(reject);
    });
  }

  function claimDraft(id, owner, leaseMs) {
    return new Promise(function (resolve, reject) {
      openDb().then(function (db) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var claimed = null;
        var request = store.get(id);
        request.onsuccess = function () {
          var record = request.result;
          if (!record || record.status !== 'ready') return;
          var now = Date.now();
          if (record.sendLockUntil && record.sendLockUntil > now &&
              record.sendLockOwner && record.sendLockOwner !== owner) {
            return;
          }
          record.sendLockOwner = owner;
          record.sendLockUntil = now + (leaseMs || SEND_LOCK_MS);
          record.attempts = (record.attempts || 0) + 1;
          record.lastAttemptAt = now;
          record.nextAttemptAt = 0;
          record.updatedAt = now;
          store.put(record);
          claimed = record;
        };
        tx.oncomplete = function () {
          db.close();
          if (claimed) notifyChanged();
          resolve(claimed);
        };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      }).catch(reject);
    });
  }

  function updateClaimedDraft(id, owner, patch) {
    return new Promise(function (resolve, reject) {
      openDb().then(function (db) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var updated = null;
        var request = store.get(id);
        request.onsuccess = function () {
          var record = request.result;
          if (!record) return;
          if (record.sendLockOwner && record.sendLockOwner !== owner) return;
          Object.assign(record, patch || {});
          record.sendLockOwner = owner;
          record.sendLockUntil = Date.now() + SEND_LOCK_MS;
          record.updatedAt = Date.now();
          store.put(record);
          updated = record;
        };
        tx.oncomplete = function () { db.close(); notifyChanged(); resolve(updated); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      }).catch(reject);
    });
  }

  function releaseDraft(id, owner, error, fields) {
    return new Promise(function (resolve, reject) {
      openDb().then(function (db) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var request = store.get(id);
        request.onsuccess = function () {
          var record = request.result;
          if (!record) return;
          if (record.sendLockOwner && record.sendLockOwner !== owner) return;
          Object.assign(record, fields || {});
          var attempts = Math.max(1, record.attempts || 1);
          record.sendLockOwner = null;
          record.sendLockUntil = 0;
          record.updatedAt = Date.now();
          if (error && error.network) {
            record.waitingForConnection = true;
            record.lastError = '';
          } else {
            record.waitingForConnection = false;
            record.lastError = error && error.message ? error.message : String(error || 'Send failed');
          }
          record.nextAttemptAt = Date.now() +
            Math.min(15 * 60 * 1000, 5000 * Math.pow(2, Math.min(attempts, 8)));
          store.put(record);
        };
        tx.oncomplete = function () { db.close(); notifyChanged(); resolve(); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      }).catch(reject);
    });
  }

  function regenerateInstanceId(xml) {
    var value = 'uuid:' + createId();
    return String(xml).replace(
      /(<(?:[A-Za-z0-9_.-]+:)?instanceID[^>]*>)([^<]*)(<\/(?:[A-Za-z0-9_.-]+:)?instanceID>)/i,
      '$1' + value + '$3'
    );
  }

  function completeDraft(record, owner) {
    return new Promise(function (resolve, reject) {
      openDb().then(function (db) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var deleted = false;
        var kept = false;
        var request = store.get(record.id);
        request.onsuccess = function () {
          var current = request.result;
          if (!current) return;
          if (current.sendLockOwner && current.sendLockOwner !== owner) return;
          if (current.xml === record.xml &&
              attachmentsSignature(current) === attachmentsSignature(record)) {
            store.delete(record.id);
            deleted = true;
            return;
          }
          var newXml = regenerateInstanceId(current.xml);
          current.xml = newXml;
          current.instanceId = parseInstanceId(newXml) || createId();
          current.status = 'draft';
          current.sentPrimary = false;
          current.uploadedAttachments = [];
          current.queued = false;
          current.waitingForConnection = false;
          current.sendLockOwner = null;
          current.sendLockUntil = 0;
          current.attempts = 0;
          current.lastError = 'Form changed while sending; saved as a new draft.';
          current.updatedAt = Date.now();
          store.put(current);
          kept = true;
        };
        tx.oncomplete = function () { db.close(); resolve({ deleted: deleted, kept: kept }); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      }).catch(reject);
    });
  }

  async function sendClaimedDraft(record, owner) {
    if (!record || !record.xml) throw new Error('This draft has no form data.');
    var projectId = record.projectId;
    var xmlFormId = record.xmlFormId;
    var st = record.st || '';
    if (!projectId || !xmlFormId) {
      var invalid = new Error('This draft is missing its form details.');
      await releaseDraft(record.id, owner, invalid, {});
      throw invalid;
    }

    var queued = !!record.queued;
    var device = deviceId(record);
    var instanceId = record.instanceId || parseInstanceId(record.xml) || '';
    try {
      if (!record.sentPrimary) {
        var params = new URLSearchParams();
        if (st) params.set('st', st);
        params.set('deviceID', device);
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
          body: record.xml,
          credentials: 'same-origin'
        }, 60000);
        var primaryQueued = isQueued(primary);
        if (primaryQueued) queued = true;
        if (primary.status === 409) {
          // A retried submission can conflict with the already-accepted copy.
          instanceId = instanceId || parseInstanceId(record.xml) || '';
          if (!instanceId) {
            try {
              var conflict = await primary.json();
              instanceId = conflict.instanceId || conflict.instance_id || '';
            } catch (error) {
              instanceId = '';
            }
          }
          if (!instanceId) throw new Error('Form already submitted but the instance ID is missing.');
        } else if (!primary.ok) {
          throw new Error(await responseError(primary));
        } else {
          var payload = {};
          try { payload = await primary.json(); } catch (error) { payload = {}; }
          instanceId = (payload && payload.instanceId) || instanceId || parseInstanceId(record.xml) || '';
          if (!instanceId) throw new Error('Central did not return an instance ID.');
        }
        record.instanceId = instanceId;
        record.sentPrimary = true;
        record.queued = queued;
        record.deviceId = device;
        var savedPrimary = await updateClaimedDraft(record.id, owner, {
          instanceId: instanceId,
          sentPrimary: true,
          queued: queued,
          deviceId: device,
          lastError: '',
          waitingForConnection: false
        });
        if (!savedPrimary) throw new Error('Another send attempt took over this draft.');
      }

      var attachments = Array.isArray(record.attachments) ? record.attachments : [];
      var uploadedMap = {};
      (record.uploadedAttachments || []).forEach(function (name) { uploadedMap[name] = true; });
      for (var i = 0; i < attachments.length; i += 1) {
        var attachment = attachments[i];
        if (!attachment || !attachment.name || !instanceId) continue;
        if (uploadedMap[attachment.name]) continue;
        var blob = new Blob([attachment.data], {
          type: attachment.type || 'application/octet-stream'
        });
        var attachmentUrl = '/v1/projects/' + encodeURIComponent(projectId) +
          '/forms/' + encodeURIComponent(xmlFormId) +
          '/submissions/' + encodeURIComponent(instanceId) +
          '/attachments/' + encodeURIComponent(attachment.name) +
          (st ? '?st=' + encodeURIComponent(st) : '');
        var attachmentResponse = await fetchWithTimeout(attachmentUrl, {
          method: 'POST',
          headers: {
            'Content-Type': attachment.type || 'application/octet-stream',
            'X-Requested-With': 'XMLHttpRequest'
          },
          body: blob,
          credentials: 'same-origin'
        }, 120000);
        if (isQueued(attachmentResponse)) queued = true;
        if (!isQueued(attachmentResponse) && !attachmentResponse.ok && attachmentResponse.status !== 409) {
          throw new Error(await responseError(attachmentResponse));
        }
        uploadedMap[attachment.name] = true;
        record.uploadedAttachments = Object.keys(uploadedMap);
        record.queued = queued;
        var savedAttachment = await updateClaimedDraft(record.id, owner, {
          uploadedAttachments: record.uploadedAttachments,
          queued: queued,
          lastError: '',
          waitingForConnection: false
        });
        if (!savedAttachment) throw new Error('Another send attempt took over this draft.');
      }

      var completed = await completeDraft(record, owner);
      notifyChanged();
      return {
        queued: queued,
        instanceId: instanceId,
        alreadyGone: false,
        keptEditedDraft: !!(completed && completed.kept)
      };
    } catch (error) {
      await releaseDraft(record.id, owner, error, {
        instanceId: record.instanceId || instanceId,
        sentPrimary: !!record.sentPrimary,
        uploadedAttachments: record.uploadedAttachments || [],
        queued: !!record.queued,
        deviceId: device
      }).catch(function () {});
      throw error;
    }
  }

  async function sendDraft(draft) {
    if (!draft || !draft.id) throw new Error('This draft has no form data.');
    var owner = 'page-' + createId();
    var claimed = await claimDraft(draft.id, owner, SEND_LOCK_MS);
    if (!claimed) {
      var latest = await getDraft(draft.id);
      if (!latest) return { queued: false, sent: true, alreadyGone: true };
      if (latest.sendLockUntil && latest.sendLockUntil > Date.now()) {
        return { queued: true, busy: true, alreadyGone: false };
      }
      throw new Error('This draft is not ready to send.');
    }
    return sendClaimedDraft(claimed, owner);
  }

  async function flushPendingDrafts(options) {
    options = options || {};
    var owner = options.owner || ('flush-' + createId());
    var summary = { attempted: 0, sent: 0, queued: 0, failed: 0, errors: [] };
    var rows = await listDrafts();
    var ready = rows.filter(function (row) { return row && row.status === 'ready'; });
    for (var i = 0; i < ready.length; i += 1) {
      var row = ready[i];
      var now = Date.now();
      if (row.sendLockUntil && row.sendLockUntil > now && row.sendLockOwner) continue;
      if (!row.waitingForConnection && row.nextAttemptAt && row.nextAttemptAt > now) continue;
      var claimed = await claimDraft(row.id, owner, SEND_LOCK_MS);
      if (!claimed) continue;
      summary.attempted += 1;
      try {
        var result = await sendClaimedDraft(claimed, owner);
        if (result.queued) summary.queued += 1;
        else summary.sent += 1;
      } catch (error) {
        summary.failed += 1;
        summary.errors.push({
          id: row.id,
          error: error && error.message ? error.message : String(error)
        });
      }
    }
    return summary;
  }

  async function registerBackgroundSend(options) {
    options = options || {};
    var flushNow = options.flush !== false;
    var requested = false;
    try {
      if (global.navigator && global.navigator.serviceWorker) {
        var registration = await global.navigator.serviceWorker.ready;
        if (registration.sync && registration.sync.register) {
          try {
            await registration.sync.register(DRAFT_SYNC_TAG);
            requested = true;
          } catch (error) {
            // Background Sync can be unavailable; the message below still runs.
          }
        }
        if (registration.periodicSync && registration.periodicSync.register) {
          try {
            await registration.periodicSync.register(DRAFT_SYNC_TAG, {
              minInterval: PERIODIC_SYNC_INTERVAL
            });
          } catch (error) {
            // Periodic Background Sync requires install/engagement permission.
          }
        }
        var worker = registration.active || registration.waiting || registration.installing;
        if (worker && flushNow) {
          worker.postMessage({ type: 'FLUSH_DRAFTS' });
          requested = true;
        }
      }
    } catch (error) {
      requested = false;
    }
    if (!requested && flushNow && global.window) {
      try {
        await flushPendingDrafts({});
        requested = true;
      } catch (error) {
        requested = false;
      }
    }
    return requested;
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
    var groups = {};
    for (var i = 0; i < rows.length; i += 1) {
      var item = rows[i];
      var pathname = '';
      try { pathname = new URL(item.url, global.location.origin).pathname; } catch (error) { continue; }
      var primary = pathname.match(/^\/v1\/projects\/(\d+)\/forms\/([^/]+)\/(?:draft\/)?submissions\/?$/);
      var attachment = pathname.match(
        /^\/v1\/projects\/(\d+)\/forms\/([^/]+)\/(?:draft\/)?submissions\/([^/]+)\/attachments\/([^/]+)\/?$/
      );
      var match = primary || attachment;
      if (!match) continue;
      var key = item.submissionKey || ('id:' + item.id);
      var entry = groups[key];
      if (!entry) {
        entry = {
          id: item.id,
          ids: [],
          kind: attachment ? 'attachment' : 'primary',
          attachmentNames: [],
          submissionKey: item.submissionKey || '',
          projectId: match[1],
          xmlFormId: decodeURIComponent(match[2]),
          instanceId: item.instanceId || '',
          createdAt: item.createdAt || 0,
          attempts: 0,
          lastAttemptAt: 0,
          lastError: '',
          permanent: false
        };
        groups[key] = entry;
      }
      entry.ids.push(item.id);
      if (!primary) entry.id = entry.id;
      if (primary) {
        entry.id = item.id;
        entry.kind = 'primary';
      }
      if (attachment) {
        var attachmentName = decodeURIComponent(attachment[4]);
        if (entry.attachmentNames.indexOf(attachmentName) < 0) {
          entry.attachmentNames.push(attachmentName);
        }
      }
      if (!entry.instanceId) {
        entry.instanceId = item.instanceId || (attachment ? decodeURIComponent(attachment[3]) : '');
      }
      if (item.createdAt && (!entry.createdAt || item.createdAt < entry.createdAt)) {
        entry.createdAt = item.createdAt;
      }
      entry.attempts = Math.max(entry.attempts, item.attempts || 0);
      entry.lastAttemptAt = Math.max(entry.lastAttemptAt, item.lastAttemptAt || 0);
      if (item.lastError) entry.lastError = item.lastError;
      if (item.permanent) entry.permanent = true;
    }
    var queued = Object.keys(groups).map(function (key) { return groups[key]; });
    return queued.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
  }

  async function deleteQueued(ids) {
    var list = Array.isArray(ids) ? ids : [ids];
    list = list.filter(function (id) { return id != null; });
    if (!list.length) return false;
    var db;
    try {
      db = await openQueueDb();
      var tx = db.transaction(QUEUE_STORE, 'readwrite');
      var done = txDone(tx);
      var store = tx.objectStore(QUEUE_STORE);
      for (var i = 0; i < list.length; i += 1) store.delete(list[i]);
      await done;
      notifyChanged();
      return true;
    } catch (error) {
      return false;
    } finally {
      if (db) db.close();
    }
  }

  function requestFlush(force) {
    try {
      if (!global.navigator.serviceWorker) return;
      global.navigator.serviceWorker.ready.then(function (registration) {
        var worker = registration.active || registration.waiting || registration.installing;
        if (worker) worker.postMessage({ type: 'FLUSH_QUEUE', force: !!force });
      }).catch(function () { /* no worker */ });
    } catch (error) {
      // Best-effort.
    }
  }

  global.MandiDrafts = {
    DRAFT_SYNC_TAG: DRAFT_SYNC_TAG,
    createId: createId,
    getDraft: getDraft,
    listDrafts: listDrafts,
    putDraft: putDraft,
    saveDraftRecord: saveDraftRecord,
    deleteDraft: deleteDraft,
    deleteDraftIfUnlocked: deleteDraftIfUnlocked,
    notifyChanged: notifyChanged,
    subscribe: subscribe,
    sendDraft: sendDraft,
    flushPendingDrafts: flushPendingDrafts,
    registerBackgroundSend: registerBackgroundSend,
    getDeviceId: deviceId,
    listQueued: listQueued,
    deleteQueued: deleteQueued,
    requestFlush: requestFlush,
    parseInstanceId: parseInstanceId
  };
})(typeof self !== 'undefined' ? self : this);
