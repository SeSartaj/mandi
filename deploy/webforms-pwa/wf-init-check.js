// NB use legacy JavaScript to support older browsers
var __handle = function(e) {
  var spinner = document.getElementById('loading-spinner');
  if (!spinner) return;
  var error = document.getElementById('loading-error');
  var message = document.getElementById('error-message');
  var msg = e.message || (e.reason && e.reason.message) || 'An unknown error occurred.';
  console.error('FATAL ERROR while loading forms app:', msg);
  spinner.style.display = 'none';
  if (error) error.style.display = 'block';
  if (message) message.innerText = msg;
};
if (globalThis) {
  globalThis.__deregisterInitializationErrorHandling = function() {
    window.removeEventListener('error', __handle, { capture: true });
    window.removeEventListener('unhandledrejection', __handle);
  };
}
window.addEventListener('error', __handle, { capture: true, once: true });
window.addEventListener('unhandledrejection', __handle, { once: true });

(function () {
  function registerOfflineSupport() {
    if (!('serviceWorker' in navigator)) return;
    var secure =
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';
    if (!secure || location.pathname.indexOf('/f/') !== 0) return;

    try {
      var manifestLink = document.querySelector('link[rel="manifest"]');
      if (manifestLink) {
        manifestLink.href =
          '/api/v1/web-form-manifest/?start=' +
          encodeURIComponent(location.pathname + location.search) +
          '&name=' + encodeURIComponent(document.title || 'ODK Web Forms');
      }
    } catch (error) {
      console.warn('Could not update the web form manifest link:', error);
    }

    var QUEUE_DB = 'mandi-webforms-queue';
    var QUEUE_STORE = 'submissions';

    function openQueueDb() {
      return new Promise(function (resolve, reject) {
        var request = indexedDB.open(QUEUE_DB, 1);
        request.onupgradeneeded = function () {
          var db = request.result;
          if (!db.objectStoreNames.contains(QUEUE_STORE)) {
            db.createObjectStore(QUEUE_STORE, { keyPath: 'id', autoIncrement: true });
          }
        };
        request.onsuccess = function () {
          resolve(request.result);
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    }

    function queueSummary() {
      return openQueueDb()
        .then(function (db) {
          return new Promise(function (resolve) {
            try {
              var tx = db.transaction(QUEUE_STORE, 'readonly');
              var listRequest = tx.objectStore(QUEUE_STORE).getAll();
              listRequest.onsuccess = function () {
                var items = listRequest.result || [];
                var keys = {};
                var error = '';
                var permanent = false;
                var lastAttemptAt = 0;
                for (var i = 0; i < items.length; i++) {
                  var item = items[i];
                  keys[item.submissionKey || 'id:' + item.id] = true;
                  if (item.permanent) permanent = true;
                  if (item.lastError && (item.lastAttemptAt || 0) >= lastAttemptAt) {
                    error = item.lastError;
                    lastAttemptAt = item.lastAttemptAt || 0;
                  }
                }
                resolve({ count: Object.keys(keys).length, error: error, permanent: permanent });
              };
              listRequest.onerror = function () {
                resolve({ count: 0, error: '', permanent: false });
              };
              tx.oncomplete = function () {
                db.close();
              };
              tx.onerror = function () {
                db.close();
                resolve({ count: 0, error: '', permanent: false });
              };
            } catch (error) {
              db.close();
              resolve({ count: 0, error: '', permanent: false });
            }
          });
        })
        .catch(function () {
          return { count: 0, error: '', permanent: false };
        });
    }

    var queueBanner = null;
    var queueTitle = null;
    var queueDetail = null;
    var queueAction = null;
    var flushRequested = false;

    function ensureQueueStyles() {
      if (document.getElementById('mandi-queue-styles')) return;
      var style = document.createElement('style');
      style.id = 'mandi-queue-styles';
      style.textContent =
        '#mandi-offline-queue{position:fixed;left:12px;right:12px;bottom:calc(72px + env(safe-area-inset-bottom));margin:0 auto;max-width:520px;box-sizing:border-box;display:flex;align-items:flex-start;gap:10px;padding:11px 12px 11px 13px;border-radius:14px;border:1px solid #d7e3df;border-inline-start:4px solid #0f5b4c;background:#fff;color:#14201d;box-shadow:0 8px 24px rgba(15,45,38,.2);font:600 13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;text-align:start;}' +
        '#mandi-offline-queue[data-kind="uploading"]{border-color:#c7d7f7;border-inline-start-color:#2563eb;background:#f6f9ff;}' +
        '#mandi-offline-queue[data-kind="waiting"]{border-color:#ead7ac;border-inline-start-color:#b7791f;background:#fffaf0;}' +
        '#mandi-offline-queue[data-kind="error"]{border-color:#f0c9c2;border-inline-start-color:#c0392b;background:#fff7f5;}' +
        '.mandi-queue-dot{flex:0 0 auto;width:8px;height:8px;border-radius:50%;margin-top:6px;background:#0f5b4c;}' +
        '#mandi-offline-queue[data-kind="uploading"] .mandi-queue-dot{background:#2563eb;animation:mandi-queue-pulse 1.2s ease-in-out infinite;}' +
        '#mandi-offline-queue[data-kind="waiting"] .mandi-queue-dot{background:#b7791f;}' +
        '#mandi-offline-queue[data-kind="error"] .mandi-queue-dot{background:#c0392b;}' +
        '@keyframes mandi-queue-pulse{0%,100%{opacity:1}50%{opacity:.35}}' +
        '.mandi-queue-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:2px;}' +
        '.mandi-queue-title{font-size:13px;font-weight:800;line-height:1.35;}' +
        '.mandi-queue-detail{font-size:12.5px;font-weight:500;line-height:1.4;color:#40514c;overflow-wrap:anywhere;unicode-bidi:plaintext;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}' +
        '.mandi-queue-action{flex:0 0 auto;align-self:center;border:0;border-radius:10px;padding:7px 10px;min-height:32px;background:#0f5b4c;color:#fff;font:700 12px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;white-space:nowrap;}' +
        '.mandi-queue-action[hidden]{display:none!important;}' +
        '#mandi-offline-queue[data-kind="waiting"] .mandi-queue-action{background:#9a6700;}' +
        '#mandi-offline-queue[data-kind="error"] .mandi-queue-action{background:#b42318;}';
      (document.head || document.documentElement).appendChild(style);
    }

    function queuePresentation(summary, online) {
      var count = summary.count;
      var error = summary.error || '';
      var locale = 'en';
      try {
        var saved = localStorage.getItem('odk-web-forms-locale');
        locale = (saved || navigator.language || 'en').toLowerCase();
      } catch (error) {
        // Use English fallback.
      }
      var fa =
        locale.indexOf('fa') === 0 ||
        locale.indexOf('prs') === 0 ||
        locale.indexOf('dar') === 0;
      var ps = locale.indexOf('ps') === 0 || locale.indexOf('pu') === 0;
      var portalUrl = '';
      try {
        portalUrl = sessionStorage.getItem('mandi-portal-url') || '';
      } catch (error) {
        portalUrl = '';
      }
      var canOpenPortal = portalUrl.indexOf('/f/collect/') === 0;
      if (!online) {
        if (fa) {
          return {
            kind: 'offline',
            title: 'آفلاین ذخیره شد',
            detail: count === 1
              ? '۱ فورم با برگشت اتصال به صورت خودکار ارسال می‌شود.'
              : count + ' فورم با برگشت اتصال به صورت خودکار ارسال می‌شود.',
            action: ''
          };
        }
        if (ps) {
          return {
            kind: 'offline',
            title: 'آفلاین خوندي شوه',
            detail: count === 1
              ? '۱ فورمه د اتصال په راتلو سره به اتومات ولېږل شي.'
              : count + ' فورمې د اتصال په راتلو سره به اتومات ولېږل شي.',
            action: ''
          };
        }
        return {
          kind: 'offline',
          title: 'Saved offline',
          detail: count === 1
            ? '1 form will upload automatically when connected.'
            : count + ' forms will upload automatically when connected.',
          action: ''
        };
      }
      if (summary.permanent) {
        var failedBody = '';
        if (fa) {
          failedBody = (count === 1 ? '۱ فورم ذخیره‌شده ارسال نشد.' : count + ' فورم ذخیره‌شده ارسال نشد.') +
            (error ? ' ' + error : '');
          return {
            kind: 'error',
            title: 'ارسال نشد',
            detail: failedBody,
            action: canOpenPortal ? 'فورم‌های من' : 'تلاش دوباره',
            openPortal: canOpenPortal,
            canRetry: !canOpenPortal
          };
        }
        if (ps) {
          failedBody = (count === 1 ? '۱ خوندي شوې فورمه ولېږل نشوه.' : count + ' خوندي شوې فورمې ولېږل نشوې.') +
            (error ? ' ' + error : '');
          return {
            kind: 'error',
            title: 'ولېږل نشوه',
            detail: failedBody,
            action: canOpenPortal ? 'زما فورمې' : 'بیا هڅه',
            openPortal: canOpenPortal,
            canRetry: !canOpenPortal
          };
        }
        failedBody = (count === 1 ? '1 saved form could not be uploaded.' : count + ' saved forms could not be uploaded.') +
          (error ? ' ' + error : '');
        return {
          kind: 'error',
          title: 'Upload failed',
          detail: failedBody,
          action: canOpenPortal ? 'Open My Forms' : 'Retry',
          openPortal: canOpenPortal,
          canRetry: !canOpenPortal
        };
      }
      if (error) {
        var detailError = error === 'Waiting for connection' ? '' : error;
        if (fa) {
          return {
            kind: 'waiting',
            title: 'در انتظار ارسال',
            detail: 'به صورت خودکار دوباره تلاش می‌شود.' + (detailError ? ' ' + detailError : ''),
            action: 'تلاش دوباره',
            canRetry: true
          };
        }
        if (ps) {
          return {
            kind: 'waiting',
            title: 'د لېږلو په تمه',
            detail: 'به اتومات بیا هڅه کېږي.' + (detailError ? ' ' + detailError : ''),
            action: 'بیا هڅه',
            canRetry: true
          };
        }
        return {
          kind: 'waiting',
          title: 'Waiting to upload',
          detail: 'Will retry automatically.' + (detailError ? ' ' + detailError : ''),
          action: 'Retry',
          canRetry: true
        };
      }
      if (fa) {
        return {
          kind: 'uploading',
          title: 'در حال ارسال',
          detail: count === 1
            ? '۱ فورم ذخیره‌شده در حال ارسال است…'
            : count + ' فورم ذخیره‌شده در حال ارسال است…',
          action: ''
        };
      }
      if (ps) {
        return {
          kind: 'uploading',
          title: 'لېږل کېږي',
          detail: count === 1
            ? '۱ خوندي شوې فورمه لېږل کېږي…'
            : count + ' خوندي شوې فورمې لېږل کېږي…',
          action: ''
        };
      }
      return {
        kind: 'uploading',
        title: 'Uploading',
        detail: count === 1
          ? 'Sending 1 saved form…'
          : 'Sending ' + count + ' saved forms…',
        action: ''
      };
    }

    function ensureQueueBanner() {
      if (queueBanner) return;
      ensureQueueStyles();
      queueBanner = document.createElement('div');
      queueBanner.id = 'mandi-offline-queue';
      queueBanner.setAttribute('role', 'status');
      queueBanner.setAttribute('aria-live', 'polite');
      var dot = document.createElement('span');
      dot.className = 'mandi-queue-dot';
      queueBanner.appendChild(dot);
      var body = document.createElement('div');
      body.className = 'mandi-queue-body';
      queueTitle = document.createElement('div');
      queueTitle.className = 'mandi-queue-title';
      body.appendChild(queueTitle);
      queueDetail = document.createElement('div');
      queueDetail.className = 'mandi-queue-detail';
      queueDetail.dir = 'auto';
      body.appendChild(queueDetail);
      queueBanner.appendChild(body);
      queueAction = document.createElement('button');
      queueAction.type = 'button';
      queueAction.className = 'mandi-queue-action';
      queueBanner.appendChild(queueAction);
      queueBanner.addEventListener('click', function () {
        if (queueBanner._openPortal) {
          location.href = queueBanner._portalUrl;
          return;
        }
        if (queueBanner._canRetry) {
          postToWorker({ type: 'FLUSH_QUEUE', force: true });
          setTimeout(refreshQueueBanner, 800);
        }
      });
      document.body.appendChild(queueBanner);
    }

    function refreshQueueBanner() {
      queueSummary().then(function (summary) {
        var online = navigator.onLine !== false;
        if (summary.count > 0 && online && !summary.permanent && !flushRequested) {
          flushRequested = true;
          postToWorker({ type: 'FLUSH_QUEUE' });
          setTimeout(function () {
            flushRequested = false;
          }, 10000);
        }
        var onPortal = location.pathname.indexOf('/f/collect/') === 0;
        if (summary.count > 0 && !onPortal) {
          ensureQueueBanner();
          var presentation = queuePresentation(summary, online);
          queueBanner.setAttribute('data-kind', presentation.kind);
          queueBanner.dir = presentation.title &&
            /[\u0600-\u06FF]/.test(presentation.title) ? 'rtl' : 'ltr';
          queueTitle.textContent = presentation.title || '';
          queueDetail.textContent = presentation.detail || '';
          queueDetail.title = presentation.detail || '';
          queueAction.textContent = presentation.action || '';
          queueAction.hidden = !presentation.action;
          queueBanner._openPortal = !!presentation.openPortal;
          queueBanner._canRetry = !!presentation.canRetry;
          queueBanner._portalUrl = '';
          if (presentation.openPortal) {
            try { queueBanner._portalUrl = sessionStorage.getItem('mandi-portal-url') || ''; } catch (error) {}
          }
          queueBanner.style.cursor = presentation.action ? 'pointer' : 'default';
          queueBanner.style.display = 'flex';
        } else if (queueBanner) {
          queueBanner.style.display = 'none';
        }
      });
    }

    function postToWorker(message) {
      navigator.serviceWorker.ready
        .then(function (registration) {
          var worker = registration.active || registration.waiting;
          if (worker) worker.postMessage(message);
        })
        .catch(function () {});
    }

    function addPortalBackLink() {
      if (location.pathname.indexOf('/f/') !== 0) return;
      if (location.pathname.indexOf('/f/collect/') === 0) return;
      var portalUrl = '';
      try {
        portalUrl = sessionStorage.getItem('mandi-portal-url') || '';
      } catch (error) {
        portalUrl = '';
      }
      if (portalUrl.indexOf('/f/collect/') !== 0) return;
      if (document.getElementById('mandi-portal-back')) return;
      var locale = 'en';
      try {
        var saved = localStorage.getItem('odk-web-forms-locale');
        var language = (saved || navigator.language || 'en').toLowerCase();
        if (language.indexOf('fa') === 0 || language.indexOf('prs') === 0 || language.indexOf('dar') === 0) {
          locale = 'fa';
        } else if (language.indexOf('ps') === 0 || language.indexOf('pu') === 0) {
          locale = 'ps';
        }
      } catch (error) {
        // Use English fallback.
      }
      var label =
        locale === 'fa'
          ? '\u0647\u0645\u0647 \u0641\u0648\u0631\u0645\u200c\u0647\u0627'
          : locale === 'ps'
            ? '\u067c\u0648\u0644\u06d0 \u0641\u0648\u0631\u0645\u06d0'
            : 'All forms';
      var link = document.createElement('a');
      link.id = 'mandi-portal-back';
      link.href = portalUrl;
      link.textContent = '\u2630 ' + label;
      link.style.cssText =
        'position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:99998;background:rgba(15,91,76,.94);color:#fff;padding:9px 13px;border-radius:999px;font:600 13px/1.4 system-ui,sans-serif;text-decoration:none;box-shadow:0 3px 12px rgba(0,0,0,.22);';
      document.body.appendChild(link);
    }

    window.addEventListener('online', function () {
      postToWorker({ type: 'FLUSH_QUEUE' });
      refreshQueueBanner();
    });
    window.addEventListener('offline', refreshQueueBanner);
    addPortalBackLink();
    try {
      navigator.serviceWorker.addEventListener('message', function (event) {
        if (event.data && event.data.type === 'QUEUE_UPDATED') refreshQueueBanner();
      });
    } catch (error) {
      // Message events are best-effort.
    }
    refreshQueueBanner();
    setInterval(refreshQueueBanner, 3000);
    setInterval(function () {
      if (navigator.onLine !== false) postToWorker({ type: 'FLUSH_QUEUE' });
    }, 30000);

    navigator.serviceWorker
      .register('/f/sw.js', { scope: '/f/' })
      .then(function (registration) {
        try {
          if (registration.periodicSync && registration.periodicSync.register) {
            Promise.resolve(
              registration.periodicSync.register('mandi-submit-queue', { minInterval: 15 * 60 * 1000 })
            ).catch(function () {});
          }
        } catch (error) {
          // Periodic Background Sync is optional.
        }
        function cacheLoadedResources() {
          var worker =
            registration.active || registration.waiting || registration.installing;
          if (!worker) return;
          var urls = [location.href];
          try {
            var resources = performance.getEntriesByType('resource') || [];
            for (var i = 0; i < resources.length; i++) {
              try {
                var resourceUrl = new URL(resources[i].name, location.href);
                if (resourceUrl.origin !== location.origin) continue;
                var path = resourceUrl.pathname;
                if (path === '/f/sw.js') continue;
                if (
                  path.indexOf('/assets/') === 0 ||
                  path.indexOf('/v1/') === 0 ||
                  path.indexOf('/api/v1/web-form-portal/') === 0 ||
                  path.indexOf('/f/') === 0 ||
                  path === '/wf-init-check.js' ||
                  path === '/wf-drafts.js' ||
                  path === '/wf-form-actions.js' ||
                  path === '/client-config.json' ||
                  path === '/site.webmanifest' ||
                  path === '/apple-touch-icon.png' ||
                  path === '/favicon.ico' ||
                  path === '/favicon-16x16.png' ||
                  path === '/favicon-32x32.png'
                ) {
                  urls.push(resourceUrl.href);
                }
              } catch (error) {
                // Ignore malformed resource timing entries.
              }
            }
          } catch (error) {
            // Resource timing is best-effort.
          }
          worker.postMessage({ type: 'CACHE_URLS', urls: urls });
        }

        function scheduleCaching() {
          postToWorker({ type: 'FLUSH_QUEUE' });
          refreshQueueBanner();
          cacheLoadedResources();
          setTimeout(cacheLoadedResources, 2000);
          setTimeout(cacheLoadedResources, 6000);
          setTimeout(cacheLoadedResources, 12000);
        }

        if (registration.active) {
          scheduleCaching();
        } else {
          navigator.serviceWorker.ready.then(scheduleCaching);
        }
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      })
      .catch(function (error) {
        console.warn('Web form offline support could not start:', error);
      });
  }

  function loadFormEnhancements() {
    if (location.pathname.indexOf('/f/') !== 0) return;
    if (location.pathname.indexOf('/f/collect/') === 0) return;
    function loadScript(src, next) {
      if (document.querySelector('script[data-mandi-src="' + src + '"]')) {
        if (next) next();
        return;
      }
      var script = document.createElement('script');
      script.src = src;
      script.setAttribute('data-mandi-src', src);
      script.async = false;
      if (next) script.onload = next;
      (document.head || document.documentElement).appendChild(script);
    }
    loadScript('/wf-drafts.js', function () {
      loadScript('/wf-form-actions.js');
    });
  }

  function start() {
    loadFormEnhancements();
    registerOfflineSupport();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
