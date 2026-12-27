/* Sổ Chi Tiêu Gia Đình — service worker cho PWA */
var CACHE = 'sochitieu-v20261227083355';
var SHELL = [
  './index.html',
  './assets/app.min.css?v=20261227083355',
  './assets/app.min.js?v=20261227083355',
  './assets/favicon.svg',
  './assets/icon-192.png',
  './assets/badge-96.png',
  './manifest.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // cache: 'reload' để không lấy index/CSS/JS cũ từ HTTP cache khi deploy bản mới.
      var requests = SHELL.map(function (url) {
        return new Request(new URL(url, self.location.href).href, { cache: 'reload' });
      });
      return cache.addAll(requests);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    // Trang chủ dùng cache để giảm tải GitHub; SW mới sẽ thay cache khi deploy.
    // Trang đặt lại mật khẩu cần token mới nên luôn đi mạng.
    if (url.pathname.indexOf('/reset-password.html') !== -1) {
      event.respondWith(fetch(req));
      return;
    }
    event.respondWith(
      caches.match(req).then(function (cached) {
        if (cached) return cached;
        return caches.match('./index.html').then(function (fallback) {
          return fallback || fetch(req);
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req).then(function (res) {
        if (res && res.status === 200) {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(req, copy);
          });
        }
        return res;
      });
    })
  );
});

// Trả lời trang phiên bản cache hiện tại để trang biết SW mới đã kích hoạt chưa.
self.addEventListener('message', function (event) {
  var data = event.data || {};
  if (data.type === 'sw-version' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: CACHE });
  }
});

// Web Push: nhận thông báo kể cả khi app đã đóng (Android Chrome / iPhone PWA).
self.addEventListener('push', function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (err) {
    try { data = { body: event.data ? event.data.text() : '' }; } catch (e2) { data = {}; }
  }
  var title = data.title || 'Sổ Chi Tiêu Gia Đình';
  var options = {
    body: data.body || '',
    lang: 'vi',
    dir: 'ltr',
    tag: data.tag || 'sochitieu',
    renotify: !!data.tag,
    icon: new URL('./assets/icon-192.png', self.location.href).href,
    badge: new URL('./assets/badge-96.png', self.location.href).href,
    vibrate: [80, 40, 80],
    silent: false,
    requireInteraction: false,
    data: { url: data.url || './#overview' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var rel = (event.notification.data && event.notification.data.url) || './#overview';
  var target = new URL(rel, self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var client = list[i];
        if (new URL(client.url).origin !== self.location.origin) continue;
        if ('focus' in client) { try { client.focus(); } catch (err) {} }
        if ('navigate' in client) {
          return client.navigate(target).catch(function () { return client; });
        }
        return client;
      }
      return self.clients.openWindow(target);
    })
  );
});
