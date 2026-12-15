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
