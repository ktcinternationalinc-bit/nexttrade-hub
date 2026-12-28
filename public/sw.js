// KTC Hub — phone alerts (v55.83-AHZ). This small program lets a phone show a Hub alert while the Hub is closed.
// It does ONLY that: it does not store, change or stand in front of any Hub page or request (there is no "fetch" handler here).
// The one thing it writes down is the link of an alert that was tapped (v55.83-AIC.1, see keepTap below).
// The one thing it sends is a tick: this alert arrived, or was tapped (v55.83-AJA, see tellHub below).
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

// v55.83-AIC.1 — Max 20 Dec 2026, after tapping a real alert on his iPhone: "it took me just to the hub ... it should take me exactly
// to the information that I need". An iPhone often restarts the Hub when an alert is tapped, and the link was lost on the way. So
// the link of the tapped alert is written down on this device first; the Hub page reads it every time it opens or comes back to the
// front, and clears it. One small note, replaced by the next tap. Names must stay the same as in src/lib/phone-alerts.js.
var TAP_STORE = 'ktc-hub-alert-tap-v1';
var TAP_KEY = '/__ktc-hub-alert-tap';
function keepTap(url) {
  if (url === '/' || !self.caches) { return Promise.resolve(); }
  var saved = Promise.resolve().then(function () { return self.caches.open(TAP_STORE); }).then(function (c) {
    return c.put(TAP_KEY, new Response(JSON.stringify({ url: url, at: Date.now() }), { headers: { 'Content-Type': 'application/json' } }));
  }).catch(function () { return null; });
  // the tap is never held up: after 400 ms the Hub is opened anyway
  return Promise.race([saved, new Promise(function (resolve) { setTimeout(resolve, 400); })]);
}

// v55.83-AJA — Max 20 Dec 2026: "The sender cannot see whether a message reached the phone or was open. That's important."
// An alert may carry its own one-time token (r). The phone hands it back when the alert arrives and when it is tapped: one small message
// to the Hub with the token and one word, no sign-in, no cookies, nothing about the person. It never holds up or changes an alert.
function tokenOf(r) { return typeof r === 'string' && /^[A-Za-z0-9_-]{40}$/.test(r) ? r : ''; }
function tellHub(r, what) {
  var t = tokenOf(r);
  if (!t || typeof fetch !== 'function') { return Promise.resolve(null); }
  try {
    return fetch('/api/phone-receipt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: t, k: what }), keepalive: true, credentials: 'omit' })
      .then(function () { return null; }, function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}

self.addEventListener('push', function (event) {
  // v55.83-AIC.1: an alert the phone already holds ready-made (it says by itself what to show and open) is left to the phone
  if (!event.data && event.notification) { return; }
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  if (!d || typeof d !== 'object') { d = {}; }
  var title = String(d.title || 'KTC Hub').substring(0, 120);
  var options = {
    body: String(d.body || 'Open the Hub.').substring(0, 300), // v55.83-ALH: the same number as ALERT_BODY_MAX in src/lib/phone-alerts.js
    tag: String(d.tag || 'ktc-hub').substring(0, 60),
    renotify: true,
    requireInteraction: !!d.urgent,
    icon: '/icon-192.png',
    badge: '/icon-badge.png',
    data: { url: safePath(d.url), r: tokenOf(d.r) },
  };
  // v55.83-AIC.1: an alert sent with the part "the phone opens this page by itself" keeps that when this program shows it
  if (d.notification && typeof d.notification === 'object' && typeof d.notification.navigate === 'string' && options.data.url !== '/') {
    options.navigate = self.location.origin + options.data.url;
  }
  event.waitUntil(self.registration.showNotification(title, options));
  if (options.data.r) { event.waitUntil(tellHub(options.data.r, 'reached')); } // apart from the alert itself, which is already on its way up
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = safePath(event.notification && event.notification.data && event.notification.data.url);
  // v55.83-AIC.1: the link is written down first, so it survives when the phone restarts the Hub on the tap
  event.waitUntil(keepTap(url).then(function () { return self.clients.matchAll({ type: 'window', includeUncontrolled: true }); }).then(function (list) {
    // v55.83-AIC: when several Hub windows are open, the one in front gets the tap (then one that is showing, then any)
    var pick = null;
    var rank = function (c) { return c.focused ? 3 : (c.visibilityState === 'visible' ? 2 : 1); };
    for (var i = 0; i < list.length; i++) {
      if (list[i] && 'focus' in list[i] && (!pick || rank(list[i]) > rank(pick))) { pick = list[i]; }
    }
    if (pick) {
      // the Hub is already open: tell it which record this alert is about (v55.83-AIA), then bring it to the front
      try { if (url !== '/') { pick.postMessage({ type: 'hub-open', url: url }); } } catch (e) { /* it still comes to the front */ }
      // v55.83-AIC.1: a window the phone has already put away cannot be brought forward: open the Hub at the link instead
      return Promise.resolve().then(function () { return pick.focus(); }).catch(function () { return self.clients.openWindow(url); });
    }
    return self.clients.openWindow(url);
  }));
  var r = tokenOf(event.notification && event.notification.data && event.notification.data.r);
  if (r) { event.waitUntil(tellHub(r, 'tapped')); } // apart from the way to the Hub, which started first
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
