// Is the Hub on this screen the one that is live now? (v55.83-ALQ.2)
// Max 28 Dec 2026, an hour after the repair of "KTC Hub encountered an error": "You just fixed it and it happened again." The live Hub was
// repaired; his iPhone brought the old program back from its own memory, and Retry only started that same old program again.
//   • The front page names the file of the Hub it opens. This screen knows the file it runs. Another name on the live page = a newer Hub.
//   • At most two tries for one newer version, then it stops: a screen can never go round in circles.
var PAGE = /\/_next\/static\/chunks\/app\/page-[A-Za-z0-9_-]+\.js/;
var KEY = 'ktc-hub-newer:';

export function pageFile(text) { var m = PAGE.exec(String(text || '')); return m ? m[0] : ''; }

export function runningFile() {
  if (typeof document === 'undefined' || !document.querySelectorAll) { return ''; }
  var list = document.querySelectorAll('script[src*="/chunks/app/page-"]');
  for (var i = 0; i < list.length; i++) { var f = pageFile(list[i].getAttribute('src')); if (f) { return f; } }
  return '';
}

// → the file of the newer Hub; '' = this one is the newest, or it cannot be known now (no connection, a test)
export function newerHub() {
  var mine = runningFile();
  if (!mine || typeof fetch !== 'function') { return Promise.resolve(''); }
  return Promise.resolve().then(function () { return fetch('/', { cache: 'no-store', credentials: 'omit' }); })
    .then(function (r) { return r && r.ok ? r.text() : ''; })
    .then(function (t) { var live = pageFile(t); return live && live !== mine ? live : ''; })
    .catch(function () { return ''; });
}

// Opens the newer Hub at the same place. The first time a normal reload, the second time past every saved copy. false = both were used.
export function openNewer(live) {
  var n = 0;
  try { n = Number(window.sessionStorage.getItem(KEY + live)) || 0; if (n > 1) { return false; } window.sessionStorage.setItem(KEY + live, String(n + 1)); } catch (e) { return false; }
  if (n === 0) { window.location.reload(); return true; }
  var u = new URL(window.location.href); u.searchParams.set('_v', String(Date.now())); window.location.replace(u.toString());
  return true;
}

// Once, when the Hub opens: a phone may bring back yesterday's copy. Only while the loading screen is still up, so nothing that somebody
// opened or typed is ever lost.
export function freshAtStart() {
  return newerHub().then(function (live) { return !!live && !!document.querySelector('[data-hub-loading="on"]') && openNewer(live); });
}
