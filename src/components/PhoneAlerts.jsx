'use client';
// v55.83-AHZ — Phone alerts (Max 19 Dec 2026: "these notifications come on your phone if you're out"; 20 Dec: "It should work
// on Google phones as well"). One box, opened from the new Home → Also here → "Phone alerts · this device":
//   - turn alerts on or off for THIS device (a phone, a tablet or a computer), and send yourself a test alert;
//   - on an iPhone it first shows how to add the Hub to the Home Screen (Apple only allows alerts from there);
//   - on an Android phone it offers "Install the Hub app" when Chrome allows it.
// It also, quietly, on every Hub page load: tells the Hub that this device still rings for the person who is signed in now.
// It never talks to the database itself: everything goes through /api/phone-alerts with the sign-in (the `call` the page gives it).
// Look: the approved sharp black — true black, square corners, one gold accent, solid status blocks. Every colour is set inline.
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { alertState } from '../lib/phone-alerts';

var C = { bg: '#000000', line: '#303a46', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', mute: '#8b97a6',
  gold: '#f5b800', amber: '#ffb020', green: '#3ddc97', red: '#ff5d5d', idle: '#8b97a6' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };

export var ALERT_STATES = {
  on: { label: 'On for this device', bg: C.green },
  off: { label: 'Off on this device', bg: C.idle },
  blocked: { label: 'Blocked on this device', bg: C.red },
  ios_install: { label: 'Add to Home Screen first', bg: C.amber },
  unsupported: { label: 'Not possible in this browser', bg: C.idle },
  not_ready: { label: 'Not switched on in the Hub yet', bg: C.amber },
  checking: { label: 'Checking', bg: C.idle },
};

export function readDevice() {
  var none = { hasSW: false, hasPush: false, hasNotification: false, isIos: false, isAndroid: false, standalone: false, permission: 'default' };
  if (typeof window === 'undefined' || typeof navigator === 'undefined') { return none; }
  var ua = navigator.userAgent || '';
  var isIos = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  var standalone = false;
  try { standalone = navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (e) { standalone = false; }
  var permission = 'default';
  try { permission = typeof Notification !== 'undefined' ? Notification.permission : 'default'; } catch (e2) { permission = 'default'; }
  return { hasSW: 'serviceWorker' in navigator, hasPush: 'PushManager' in window, hasNotification: typeof Notification !== 'undefined',
    isIos: isIos, isAndroid: /Android/i.test(ua), standalone: standalone, permission: permission };
}

export function keyBytes(b64u) {
  var s = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) { s += '='; }
  var raw = atob(s); var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
  return out;
}
function sameKey(buf, b64u) {
  try {
    var a = new Uint8Array(buf); var b = keyBytes(b64u);
    if (a.length !== b.length) { return false; }
    for (var i = 0; i < a.length; i++) { if (a[i] !== b[i]) { return false; } }
    return true;
  } catch (e) { return false; }
}
function currentSub() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) { return Promise.resolve(null); }
  return navigator.serviceWorker.getRegistration('/').then(function (reg) {
    return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
  }).catch(function () { return null; });
}

function Step({ n, children }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 8 }}>
      <span style={{ background: C.gold, color: '#000000', font: '700 12px ' + SANS, minWidth: 22, height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 2 }}>{n}</span>
      <span style={{ font: '500 14px/1.45 ' + SANS, color: C.body }}>{children}</span>
    </div>
  );
}
function Btn({ mark, onClick, disabled, gold, children, sub }) {
  return (
    <button type="button" data-phone-alerts={mark} onClick={onClick} disabled={!!disabled}
      style={{ background: gold ? C.gold : '#000000', color: gold ? '#000000' : C.text, border: '1px solid ' + (gold ? C.gold : C.sub), borderRadius: 2, padding: '12px 16px',
        font: '700 14px ' + SANS, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1, minHeight: 46, textAlign: 'center' }}>
      {children}{sub ? <span dir="rtl" style={{ display: 'block', font: '600 12px ' + SANS, marginTop: 2 }}>{sub}</span> : null}
    </button>
  );
}

// The box itself (no portal, no browser calls): exported so the tests can render every state.
export function PhoneAlertsPanel({ state, device, mine, busy, error, note, canInstall, onTurnOn, onTurnOff, onTest, onInstall, onClose }) {
  var st = ALERT_STATES[state] || ALERT_STATES.checking;
  var d = device || {};
  return (
    <div data-phone-alerts="veil" onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 900, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflow: 'auto' }}>
      <div data-phone-alerts="box" role="dialog" aria-modal="true" aria-labelledby="phone-alerts-title" onClick={function (e) { e.stopPropagation(); }}
        style={{ background: C.bg, color: C.text, border: '1px solid ' + C.gold, borderRadius: 2, width: '100%', maxWidth: 520, margin: '24px 0', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', fontFamily: SANS }}>
        <div style={{ background: C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span id="phone-alerts-title" style={Object.assign({}, LBL, { color: '#000000' })}>Phone alerts · this device</span>
          <button type="button" data-phone-alerts="close" onClick={onClose}
            style={{ background: '#000000', color: C.gold, border: 0, borderRadius: 2, padding: '6px 12px', font: '700 11px ' + SANS, letterSpacing: '.08em', textTransform: 'uppercase', cursor: 'pointer' }}>Close</button>
        </div>
        <div style={{ padding: '14px 16px' }}>
          <span data-phone-alerts="state" data-state={state} style={Object.assign({}, LBL, { background: st.bg, color: '#000000', padding: '5px 9px', borderRadius: 2, display: 'inline-block' })}>{st.label}</span>
          <div style={{ font: '400 14px/1.5 ' + SANS, color: C.sub, marginTop: 10 }}>
            When someone sends you a team message, this device rings and shows who sent it, even when the Hub is closed. You read the message and acknowledge it in the Hub.
          </div>

          {state === 'on' && (
            <div data-phone-alerts="on-text" style={{ font: '600 14px/1.5 ' + SANS, color: C.green, marginTop: 12 }}>
              Alerts are on here.{typeof mine === 'number' && mine > 0 ? ' They are on for ' + mine + (mine === 1 ? ' device' : ' devices') + ' of yours.' : ''}
            </div>
          )}
          {state === 'off' && (
            <div style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 12 }}>
              Press the button, then choose Allow when the device asks.
            </div>
          )}
          {state === 'ios_install' && (
            <div data-phone-alerts="ios-steps" style={{ marginTop: 12 }}>
              <div style={{ font: '600 14px/1.5 ' + SANS, color: C.amber }}>On an iPhone or iPad, alerts only work from the Hub on your Home Screen. Do this once:</div>
              <Step n="1">Open the Hub in Safari.</Step>
              <Step n="2">Tap the Share button (the square with the arrow pointing up).</Step>
              <Step n="3">Tap Add to Home Screen, then Add.</Step>
              <Step n="4">Open KTC Hub from your Home Screen and sign in.</Step>
              <Step n="5">Come back to Home → Also here → Phone alerts and turn them on.</Step>
              <div style={{ font: '400 12.5px/1.5 ' + SANS, color: C.mute, marginTop: 10 }}>Needs iOS 16.4 or newer (Settings → General → About → iOS Version).</div>
            </div>
          )}
          {state === 'blocked' && (
            <div data-phone-alerts="blocked-text" style={{ marginTop: 12 }}>
              <div style={{ font: '600 14px/1.5 ' + SANS, color: C.red }}>Alerts from the Hub are blocked on this device, so the Hub cannot ask again. Allow them in the settings:</div>
              <Step n="A">Android: Settings → Apps → Chrome (or KTC Hub) → Notifications → allow.</Step>
              <Step n="B">iPhone: Settings → Notifications → KTC Hub → Allow Notifications.</Step>
              <Step n="C">Computer: click the lock at the left of the address bar → Notifications → Allow.</Step>
              <div style={{ font: '400 12.5px/1.5 ' + SANS, color: C.mute, marginTop: 10 }}>Then close this box and open it again.</div>
            </div>
          )}
          {state === 'unsupported' && (
            <div data-phone-alerts="unsupported-text" style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 12 }}>
              This browser cannot show alerts. On an Android phone use Chrome. On an iPhone use Safari, add the Hub to the Home Screen and open it from there.
            </div>
          )}
          {state === 'not_ready' && (
            <div data-phone-alerts="not-ready-text" style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 12 }}>
              Phone alerts are not switched on in the Hub yet. Nothing is wrong with your device.
            </div>
          )}

          {error ? <div data-phone-alerts="error" role="alert" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.red, marginTop: 12 }}>{error}</div> : null}
          {note ? <div data-phone-alerts="note" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.green, marginTop: 12 }}>{note}</div> : null}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 14 }}>
            {state === 'off' && <Btn mark="turn-on" gold onClick={onTurnOn} disabled={!!busy} sub="تشغيل التنبيهات">{busy === 'on' ? 'Turning on…' : 'Turn on alerts on this device'}</Btn>}
            {state === 'on' && <Btn mark="test" gold onClick={onTest} disabled={!!busy} sub="تجربة">{busy === 'test' ? 'Sending…' : 'Send me a test alert'}</Btn>}
            {state === 'on' && <Btn mark="turn-off" onClick={onTurnOff} disabled={!!busy} sub="إيقاف التنبيهات">{busy === 'off' ? 'Turning off…' : 'Turn off on this device'}</Btn>}
            {canInstall && !d.standalone && <Btn mark="install" onClick={onInstall} disabled={!!busy}>Install the Hub app on this device</Btn>}
          </div>

          {d.isAndroid && !d.standalone && !canInstall && state !== 'not_ready' && (
            <div data-phone-alerts="android-tip" style={{ font: '400 12.5px/1.5 ' + SANS, color: C.mute, marginTop: 12 }}>
              To have the Hub as an app on this phone: in Chrome tap the three dots at the top right → Add to Home screen → Install.
            </div>
          )}
        </div>
        <div style={{ padding: '10px 16px', borderTop: '1px solid ' + C.line, font: '400 11.5px/1.4 ' + SANS, color: C.mute }}>
          This is for this device only. Turn it on once on every phone or computer where you want alerts. The alert never shows the message itself.
        </div>
      </div>
    </div>
  );
}

export default function PhoneAlerts({ open, onClose, signedIn, call, onOpenLink }) {
  var [mounted, setMounted] = useState(false);
  var [device, setDevice] = useState(null);
  var [serverReady, setServerReady] = useState(null); // null = not asked yet
  var [publicKey, setPublicKey] = useState('');
  var [subscribed, setSubscribed] = useState(false);
  var [mine, setMine] = useState(null);
  var [busy, setBusy] = useState('');
  var [error, setError] = useState('');
  var [note, setNote] = useState('');
  var [canInstall, setCanInstall] = useState(false);
  var installEvent = useRef(null);
  var refreshed = useRef(false);
  // the page hands over new functions on every redraw: keep the newest in a ref so the effects below run once, not on every redraw
  var callRef = useRef(call); callRef.current = call;
  var closeRef = useRef(onClose); closeRef.current = onClose;
  var openLinkRef = useRef(onOpenLink); openLinkRef.current = onOpenLink;

  // v55.83-AIA — an alert was tapped while the Hub is already open: the small alerts program (sw.js) passes the link of the record
  // the alert is about, and the page opens it. Only a link that starts with "/" on this same site is ever passed on.
  useEffect(function () {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !navigator.serviceWorker.addEventListener) { return undefined; }
    function onAlertTap(event) {
      var d = event && event.data;
      if (!d || d.type !== 'hub-open' || typeof d.url !== 'string' || d.url.charAt(0) !== '/' || d.url.charAt(1) === '/') { return; }
      if (openLinkRef.current) { openLinkRef.current(d.url); }
    }
    navigator.serviceWorker.addEventListener('message', onAlertTap);
    return function () { navigator.serviceWorker.removeEventListener('message', onAlertTap); };
  }, []);

  useEffect(function () { setMounted(true); }, []);

  // Android / computer: Chrome says when the Hub can be installed as an app
  useEffect(function () {
    if (typeof window === 'undefined') { return undefined; }
    var onPrompt = function (e) { try { e.preventDefault(); } catch (eP) { /* older browser */ } installEvent.current = e; setCanInstall(true); };
    var onInstalled = function () { installEvent.current = null; setCanInstall(false); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return function () { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled); };
  }, []);

  // quietly, once per page load: this device still rings for the person signed in now (also moves a shared phone to its new person)
  useEffect(function () {
    if (!signedIn || refreshed.current) { return undefined; }
    var timer = setTimeout(function () {
      if (refreshed.current) { return; }
      refreshed.current = true;
      var d = readDevice();
      if (!d.hasSW || !d.hasPush || d.permission !== 'granted') { return; }
      currentSub().then(function (sub) {
        if (!sub) { return null; }
        return callRef.current ? callRef.current({ action: 'subscribe', subscription: sub.toJSON() }) : null;
      }).catch(function () { /* quiet: the box shows the real state when opened */ });
    }, 6000);
    return function () { clearTimeout(timer); };
  }, [signedIn]);

  // when the box opens: read this device and ask the Hub side whether alerts are switched on
  useEffect(function () {
    if (!open) { return undefined; }
    var live = true;
    setError(''); setNote(''); setDevice(readDevice());
    currentSub().then(function (sub) { if (live) { setSubscribed(!!sub); } });
    if (callRef.current) {
      callRef.current({ action: 'config' }).then(function (j) {
        if (!live) { return; }
        setServerReady(!!(j && j.ok && j.ready));
        setPublicKey(j && j.publicKey ? j.publicKey : '');
        setMine(j && typeof j.mine === 'number' ? j.mine : null);
      }, function () { if (live) { setServerReady(false); } });
    }
    var onKey = function (e) { if (e.key === 'Escape' && closeRef.current) { closeRef.current(); } };
    window.addEventListener('keydown', onKey);
    return function () { live = false; window.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!open) { return null; }

  var fail = function (e) {
    var m = e && e.message ? String(e.message) : '';
    setError(m && m.length < 200 ? m : 'That did not work. Nothing was changed. Try again.');
  };
  var finish = function () { setDevice(readDevice()); setBusy(''); };

  var turnOn = function () {
    if (busy) { return; }
    setBusy('on'); setError(''); setNote('');
    var ask;
    try { ask = Notification.requestPermission(); } catch (e) { ask = Promise.reject(e); } // first thing inside the tap: Apple requires it
    Promise.resolve(ask).then(function (perm) {
      var p = perm || Notification.permission;
      if (p !== 'granted') { throw new Error(p === 'denied' ? 'Alerts were not allowed on this device.' : 'The question was closed without allowing alerts.'); }
      return navigator.serviceWorker.register('/sw.js', { scope: '/' });
    }).then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (old) {
        var make = function () { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }); };
        if (!old) { return make(); }
        if (old.options && old.options.applicationServerKey && !sameKey(old.options.applicationServerKey, publicKey)) { return old.unsubscribe().then(make); }
        return old;
      });
    }).then(function (sub) {
      return callRef.current({ action: 'subscribe', subscription: sub.toJSON() });
    }).then(function (j) {
      if (!j || !j.ok) { throw new Error((j && j.error) || 'This device could not be saved.'); }
      setSubscribed(true); setMine(typeof j.mine === 'number' ? j.mine : null); setNote('Alerts are on for this device. Send yourself a test alert to see it.');
    }).catch(fail).then(finish);
  };

  var turnOff = function () {
    if (busy) { return; }
    setBusy('off'); setError(''); setNote('');
    currentSub().then(function (sub) {
      if (!sub) { return null; }
      var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return callRef.current({ action: 'unsubscribe', endpoint: ep }); });
    }).then(function () { setSubscribed(false); setNote('Alerts are off for this device.'); }).catch(fail).then(finish);
  };

  var test = function () {
    if (busy) { return; }
    setBusy('test'); setError(''); setNote('');
    callRef.current({ action: 'test' }).then(function (j) {
      if (!j || !j.ok) { throw new Error((j && j.error) || 'The test alert could not be sent.'); }
      if (!j.delivered) { throw new Error('The test alert was not accepted for any of your devices. Turn alerts off and on again here.'); }
      setNote('Test alert sent to ' + j.delivered + ' of ' + j.devices + (j.devices === 1 ? ' device' : ' devices') + '. It should ring within a few seconds.');
    }).catch(fail).then(finish);
  };

  var install = function () {
    var ev = installEvent.current;
    if (!ev || !ev.prompt) { return; }
    try { ev.prompt(); } catch (e) { /* the browser decides */ }
    installEvent.current = null; setCanInstall(false);
  };

  var state = device === null || serverReady === null ? 'checking'
    : alertState(Object.assign({}, device, { subscribed: subscribed, serverReady: serverReady }));
  var panel = <PhoneAlertsPanel state={state} device={device} mine={mine} busy={busy} error={error} note={note} canInstall={canInstall}
    onTurnOn={turnOn} onTurnOff={turnOff} onTest={test} onInstall={install} onClose={onClose} />;
  if (mounted && typeof document !== 'undefined' && document.body) { return createPortal(panel, document.body); }
  return panel;
}
