// KTC Hub — phone alerts (v55.83-AHZ). This small program lets a phone show a Hub alert while the Hub is closed.
// It does ONLY that: it does not store, change or stand in front of any Hub page or request (there is no "fetch" handler here).
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

// Only a page of the Hub itself is ever opened. v55.83-AIC: the address is worked out the way the browser will read it, so nothing
// that merely looks like a Hub path (a tab or a line break hidden inside it) can lead anywhere else.
function safePath(u) {
  var s = String(u || '/');
  if (s.charAt(0) !== '/') { return '/'; }
  try {
    var here = self.location.origin;
    var x = new URL(s, here);
    return x.origin === here ? x.pathname + x.search : '/';
  } catch (e) { return '/'; }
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
    // v55.83-AIC: when several Hub windows are open, the one in front gets the tap (then one that is showing, then any)
    var pick = null;
    var rank = function (c) { return c.focused ? 3 : (c.visibilityState === 'visible' ? 2 : 1); };
    for (var i = 0; i < list.length; i++) {
      if (list[i] && 'focus' in list[i] && (!pick || rank(list[i]) > rank(pick))) { pick = list[i]; }
    }
    if (pick) {
      // the Hub is already open: tell it which record this alert is about (v55.83-AIA), then bring it to the front
      try { if (url !== '/') { pick.postMessage({ type: 'hub-open', url: url }); } } catch (e) { /* it still comes to the front */ }
      return pick.focus();
    }
    return self.clients.openWindow(url);
  }));
});

// v55.83-AIC — the phone changed this device's alert address by itself (it happens rarely). Take the new address at once and tell any
// open Hub page to save it; with no page open, the Hub saves it the next time it is opened on this device.
self.addEventListener('pushsubscriptionchange', function (event) {
  var old = event && event.oldSubscription;
  var key = old && old.options && old.options.applicationServerKey;
  var again = key ? self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : Promise.resolve(null);
  event.waitUntil(Promise.resolve(again).catch(function () { return null; }).then(function () {
    return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  }).then(function (list) {
    for (var i = 0; i < (list || []).length; i++) { try { list[i].postMessage({ type: 'hub-resubscribe' }); } catch (e) { /* the next page load saves it */ } }
  }).catch(function () { return null; }));
});
