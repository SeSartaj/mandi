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
    var flushRequested = false;

    function queueText(summary, online) {
      var count = summary.count;
      var error = summary.error || '';
      var locale = 'en';
      try {
        var saved = localStorage.getItem('odk-web-forms-locale');
        locale = (saved || navigator.language || 'en').toLowerCase();
      } catch (error) {
        // Use English fallback.
      }
      if (!online) {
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
      if (summary.permanent) {
        if (locale.indexOf('fa') === 0 || locale.indexOf('prs') === 0) {
          return (count === 1 ? '۱ فورم' : count + ' فورم') + ' ارسال نشد: ' + error +
            '. برای تلاش دوباره ضربه بزنید یا «فورم‌های من» را باز کنید.';
        }
        if (locale.indexOf('ps') === 0) {
          return (count === 1 ? '۱ فورمه' : count + ' فورمې') + ' ولېږل نشوه: ' + error +
            '. د بیا هڅې لپاره یې کېکاږه او یا «زما فورمې» خلاصه کړه.';
        }
        return (count === 1 ? '1 form' : count + ' forms') +
          ' could not be uploaded: ' + error + '. Tap to retry or open My Forms.';
      }
      if (error) {
        if (locale.indexOf('fa') === 0 || locale.indexOf('prs') === 0) {
          return (count === 1 ? '۱ فورم' : count + ' فورم') + ' در انتظار ارسال است (' + error +
            '). برای تلاش دوباره ضربه بزنید.';
        }
        if (locale.indexOf('ps') === 0) {
          return (count === 1 ? '۱ فورمه' : count + ' فورمې') + ' د لېږلو په تمه ده (' + error +
            '). د بیا هڅې لپاره یې کېکاږه.';
        }
        return (count === 1 ? '1 saved form is' : count + ' saved forms are') +
          ' waiting to upload (' + error + '). Tap to retry.';
      }
      if (locale.indexOf('fa') === 0 || locale.indexOf('prs') === 0) {
        return (count === 1 ? '۱ فورم ذخیره‌شده' : count + ' فورم ذخیره‌شده') + ' در حال ارسال است…';
      }
      if (locale.indexOf('ps') === 0) {
        return (count === 1 ? '۱ خوندي شوې فورمه' : count + ' خوندي شوې فورمې') + ' لېږل کېږي…';
      }
      return (count === 1 ? 'Uploading 1 saved form…' : 'Uploading ' + count + ' saved forms…');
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
        if (summary.count > 0) {
          if (!queueBanner) {
            queueBanner = document.createElement('div');
            queueBanner.id = 'mandi-offline-queue';
            queueBanner.setAttribute('role', 'status');
            queueBanner.style.cssText =
              'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99999;background:#143c35;color:#fff;padding:10px 16px;border-radius:999px;font:600 13px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.25);max-width:calc(100vw - 32px);text-align:center;cursor:pointer;';
            queueBanner.addEventListener('click', function () {
              postToWorker({ type: 'FLUSH_QUEUE', force: true });
              setTimeout(refreshQueueBanner, 800);
            });
            document.body.appendChild(queueBanner);
          }
          queueBanner.textContent = queueText(summary, online);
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
