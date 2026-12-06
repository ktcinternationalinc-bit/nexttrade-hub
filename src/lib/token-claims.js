// Sign-in token claims (6 Dec 2026, accountant database lock — ACCOUNTANT-TOKEN-HOOK plan). When the Supabase access-token hook
// (public.hub_access_token_hook) is on, an accountant's sign-in token carries role 'hub_accountant' (a database role that can read
// nothing) and the claim hub_role 'accountant'. The browser of such a person cannot read the users table, so the pages decide from
// the token itself where to send them. The claim is used ONLY to send someone AWAY to /tax-pack — a forged claim gains nothing
// (every server route checks the person again). Browser- and server-safe, no imports. SWC-safe: var + string concatenation.

export var ACCOUNTANT_DB_ROLE = 'hub_accountant';

// → the decoded payload of a JWT, or null (never throws)
export function tokenClaims(accessToken) {
  try {
    var parts = String(accessToken || '').split('.');
    if (parts.length !== 3) { return null; }
    var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) { b64 += '='; }
    var text = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    var json = decodeURIComponent(text.split('').map(function (c) { return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2); }).join(''));
    var obj = JSON.parse(json);
    return obj && typeof obj === 'object' ? obj : null;
  } catch (e) { return null; }
}

// true when this sign-in token is an accountant's (the hook marked it)
export function isAccountantToken(accessToken) {
  var c = tokenClaims(accessToken);
  return !!(c && (c.hub_role === 'accountant' || c.role === ACCOUNTANT_DB_ROLE));
}
