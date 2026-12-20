// KTC Hub — phone alerts (v55.83-AHZ). This small program lets a phone show a Hub alert while the Hub is closed.
// It does ONLY that: it does not store, change or stand in front of any Hub page or request (there is no "fetch" handler here).
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

function safePath(u) {
  var s = String(u || '/');
  return s.charAt(0) === '/' && s.charAt(1) !== '/' && s.charAt(1) !== '\\' ? s : '/';
}

self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  if (!d || typeof d !== 'object') { d = {}; }
  var title = String(d.title || 'KTC Hub').substring(0, 120);
  var options = {
    body: String(d.body || 'Open the Hub.').substring(0, 200),
    tag: String(d.tag || 'ktc-hub').substring(0, 60),
    renotify: true,
    requireInteraction: !!d.urgent,
    icon: '/icon-192.png',
    badge: '/icon-badge.png',
    data: { url: safePath(d.url) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = safePath(event.notification && event.notification.data && event.notification.data.url);
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i] && 'focus' in list[i]) {
        // the Hub is already open: tell it which record this alert is about (v55.83-AIA), then bring it to the front
        try { if (url !== '/') { list[i].postMessage({ type: 'hub-open', url: url }); } } catch (e) { /* it still comes to the front */ }
        return list[i].focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});
