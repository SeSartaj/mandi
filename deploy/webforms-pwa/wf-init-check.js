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
          encodeURIComponent(location.pathname + location.search);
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

    function queuedCount() {
      return openQueueDb()
        .then(function (db) {
          return new Promise(function (resolve) {
            try {
              var tx = db.transaction(QUEUE_STORE, 'readonly');
              var listRequest = tx.objectStore(QUEUE_STORE).getAll();
              listRequest.onsuccess = function () {
                var items = listRequest.result || [];
                var keys = {};
                for (var i = 0; i < items.length; i++) {
                  var item = items[i];
                  keys[item.submissionKey || 'id:' + item.id] = true;
                }
                resolve(Object.keys(keys).length);
              };
              listRequest.onerror = function () {
                resolve(0);
              };
              tx.oncomplete = function () {
                db.close();
              };
              tx.onerror = function () {
                db.close();
                resolve(0);
              };
            } catch (error) {
              db.close();
              resolve(0);
            }
          });
        })
        .catch(function () {
          return 0;
        });
    }

    var queueBanner = null;
    var flushRequested = false;

    function queueText(count) {
      var locale = 'en';
      try {
        var saved = localStorage.getItem('odk-web-forms-locale');
        locale = (saved || navigator.language || 'en').toLowerCase();
      } catch (error) {
        // Use English fallback.
      }
      if (locale.indexOf('fa') === 0 || locale.indexOf('prs') === 0) {
        return count === 1
          ? '۱ فورم آفلاین ذخیره شد — با برگشت اتصال به صورت خودکار ارسال می‌شود.'
          : count +
              ' فورم آفلاین ذخیره شد — با برگشت اتصال به صورت خودکار ارسال می‌شود.';
      }
      if (locale.indexOf('ps') === 0) {
        return count === 1
          ? '۱ فورمه آفلاین خوندي شوه — د اتصال په راتلو سره به اتومات لېږدل شي.'
          : count +
              ' فورمې آفلاین خوندي شوې — د اتصال په راتلو سره به اتومات لېږدل شي.';
      }
      return count === 1
        ? '1 form saved offline — it will upload automatically when connected.'
        : count + ' forms saved offline — they will upload automatically when connected.';
    }

    function refreshQueueBanner() {
      queuedCount().then(function (count) {
        if (count > 0 && navigator.onLine !== false && !flushRequested) {
          flushRequested = true;
          postToWorker({ type: 'FLUSH_QUEUE' });
          setTimeout(function () {
            flushRequested = false;
          }, 10000);
        }
        if (count > 0) {
          if (!queueBanner) {
            queueBanner = document.createElement('div');
            queueBanner.id = 'mandi-offline-queue';
            queueBanner.setAttribute('role', 'status');
            queueBanner.style.cssText =
              'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99999;background:#143c35;color:#fff;padding:10px 16px;border-radius:999px;font:600 13px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);max-width:calc(100vw - 32px);text-align:center;';
            document.body.appendChild(queueBanner);
          }
          queueBanner.textContent = queueText(count);
          queueBanner.style.display = 'block';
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

    window.addEventListener('online', function () {
      postToWorker({ type: 'FLUSH_QUEUE' });
      refreshQueueBanner();
    });
    window.addEventListener('offline', refreshQueueBanner);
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
                  path.indexOf('/f/icon-') === 0 ||
                  path === '/wf-init-check.js' ||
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', registerOfflineSupport);
  } else {
    registerOfflineSupport();
  }
})();
