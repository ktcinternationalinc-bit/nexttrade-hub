// perm-identity step 3 (GM GO, 4 Dec 2026): assertPermission now REFUSES a call that carries no sign-in token (the screens send one
// through hubFetch / bankSessionHeaders as "Authorization: Bearer <token>"). A test that calls a REAL route therefore signs in the same
// way. This helper installs a stand-in for the token check on the REAL server-permissions module (no network): the token
// 'test.<hex of the user id>.sig' stands for that person and nothing else; any other token is refused 401 like a bad sign-in.
// Every permission and business check inside the routes still runs exactly as before — only "who is calling" now comes from the token.
var sp = require('../../src/lib/server-permissions');

// Load it lazily (at the first call, after the test's own module stubs), e.g.
//   headers: require('./helpers/test-sign-in').signedHeaders(user)
// A test that replaced server-permissions with its own stub keeps that stub (nothing to install on it).
var TEST_TOKEN = /^test\.([0-9a-f]+)\.sig$/;
if (sp && typeof sp.setPermissionIdentityVerifierForTests === 'function') {
  sp.setPermissionIdentityVerifierForTests(function (token) {
    var m = TEST_TOKEN.exec(String(token || ''));
    if (!m) { var e = new Error('not a test sign-in token'); e.status = 401; throw e; }
    return { profileId: Buffer.from(m[1], 'hex').toString('utf8') };
  });
}

function tokenFor(user) { return 'test.' + Buffer.from(String(user)).toString('hex') + '.sig'; }

// Headers for a call made by `user` (a Map, which is what most route tests pass as headers; get('authorization') works on it).
// No user → no sign-in, so the call stays refused, exactly as a signed-out screen would be. `extra` (object) adds other headers.
function signedHeaders(user, extra) {
  var h = new Map();
  if (extra) { Object.keys(extra).forEach(function (k) { h.set(String(k).toLowerCase(), extra[k]); }); }
  if (user) { h.set('authorization', 'Bearer ' + tokenFor(user)); }
  return h;
}

module.exports = { tokenFor: tokenFor, signedHeaders: signedHeaders };
