// The signed-in person's sign-in token, read at once (no waiting) from where the Hub's sign-in keeps it (storageKey 'sb-ktc-auth').
// For calls that must leave while the page is closing (log-out / heartbeat events): hubFetch has to wait for the session first, and
// navigator.sendBeacon cannot carry a sign-in header at all, so those use fetch(..., { keepalive: true, headers: authHeaderNow() }).
// Client-side only. 5 Dec 2026 (Max: "Yes, close them now").
export var SESSION_STORAGE_KEY = 'sb-ktc-auth';

export function currentAccessToken() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) { return ''; }
    var raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) { return ''; }
    var j = JSON.parse(raw);
    var t = (j && (j.access_token || (j.currentSession && j.currentSession.access_token))) || '';
    return typeof t === 'string' ? t : '';
  } catch (e) { return ''; }
}

// → { Authorization: 'Bearer …' } or {} when nobody is signed in
export function authHeaderNow() {
  var t = currentAccessToken();
  return t ? { Authorization: 'Bearer ' + t } : {};
}
