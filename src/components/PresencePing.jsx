'use client';
// v55.83-AGZ — Team right now (Max 12 Dec 2026: "shows people as off when they are in  BUILD THIS"). In the root layout, so EVERY Hub
// page (the main Hub, the Tax portal, /watch) tells the Hub the signed-in person is here: once when the page opens, every 2 minutes,
// and on real use (mouse / keys / touch / scroll, at most once a minute). Signed out → nothing is sent. Never shows anything.
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { supabase } from '../lib/supabase';

var SEEN_EVERY_MS = 2 * 60 * 1000;
var ACTIVE_GAP_MS = 60 * 1000;
var INPUTS = ['mousedown', 'keydown', 'touchstart', 'scroll'];

export default function PresencePing() {
  var pathname = usePathname() || '';
  var onLogin = pathname.indexOf('/login') === 0; // v55.83-AHA: the sign-in page writes the day's line itself — no ping there
  useEffect(function () {
    if (onLogin) { return undefined; }
    var stopped = false; var lastActive = 0;
    function ping(kind) {
      if (stopped) { return; }
      supabase.auth.getSession().then(function (s) {
        var token = s && s.data && s.data.session ? s.data.session.access_token : '';
        if (!token || stopped) { return; }
        fetch('/api/presence', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ kind: kind }), keepalive: true }).catch(function () {});
      }, function () { /* no sign-in: nothing to say */ });
    }
    function onInput() { var now = Date.now(); if (now - lastActive < ACTIVE_GAP_MS) { return; } lastActive = now; ping('active'); }
    function onVisible() { if (document.visibilityState === 'visible') { ping('seen'); } }
    lastActive = Date.now(); ping('active'); // opening a Hub page counts as being here
    // v55.83-AHA (Codex AGZ review): only while the page is in front — a background tab is not someone working
    var timer = setInterval(function () { if (document.visibilityState === 'visible') { ping('seen'); } }, SEEN_EVERY_MS);
    INPUTS.forEach(function (e) { window.addEventListener(e, onInput, { passive: true }); });
    document.addEventListener('visibilitychange', onVisible);
    return function () {
      stopped = true; clearInterval(timer);
      INPUTS.forEach(function (e) { window.removeEventListener(e, onInput); });
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onLogin]);
  return null;
}
