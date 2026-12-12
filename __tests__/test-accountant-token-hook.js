// Accountant database lock (Max 6 Dec 2026: "make it available!") — the Hub side of the Supabase access-token hook.
// With the hook on, an accountant's sign-in token carries role hub_accountant (reads no table) + hub_role accountant. PROVES:
//   1. src/lib/token-claims.js reads those claims from a real-shaped token (base64url, padding, UTF-8) and never throws;
//   2. the main page sends such a token to /tax-pack BEFORE it loads any data, also when the token is refreshed;
//   3. the login page sends it to /tax-pack BEFORE its profile look-up (that read would be refused);
//   4. /tax-pack and the accountant screens use only the sign-in session and the Hub server (no direct table read);
//   5. the old profile-based redirect is kept as the fallback.
var fs = require('fs');
var path = require('path');
require('sucrase/register');
var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 400) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function b64url(obj) { return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function jwt(claims) { return b64url({ alg: 'HS256', typ: 'JWT' }) + '.' + b64url(claims) + '.sig'; }

var TC = require('../src/lib/token-claims.js');

console.log('1. reading the token');
var acct = jwt({ sub: 'a', role: 'hub_accountant', hub_role: 'accountant', email: 'ñandú@firm.com', aud: 'authenticated' });
check('an accountant token (both claims) → accountant', TC.isAccountantToken(acct) === true);
check('only role hub_accountant → accountant', TC.isAccountantToken(jwt({ sub: 'a', role: 'hub_accountant' })) === true);
check('only hub_role accountant → accountant', TC.isAccountantToken(jwt({ sub: 'a', role: 'authenticated', hub_role: 'accountant' })) === true);
check('a team member / super admin token → not an accountant', TC.isAccountantToken(jwt({ sub: 'b', role: 'authenticated', aud: 'authenticated' })) === false);
check('UTF-8 in the token is read correctly', (TC.tokenClaims(acct) || {}).email === 'ñandú@firm.com', TC.tokenClaims(acct));
check('padding lengths 0-3 all decode', [1, 2, 3, 4, 5, 6].every(function (k) { var t = jwt({ sub: 'x'.repeat(k), role: 'hub_accountant' }); return TC.isAccountantToken(t) === true; }));
check('rubbish / empty / null never throws and is not an accountant', [null, undefined, '', 'abc', 'a.b', 'a.!!!.c', 'a.' + Buffer.from('not json').toString('base64') + '.c', 12345].every(function (t) { return TC.isAccountantToken(t) === false; }));

console.log('2. the main page');
var page = read('src/app/page.jsx');
var authStart = page.indexOf('// AUTH CHECK');
var authBlock = page.slice(authStart, authStart + 1500);
var redirect = authBlock.indexOf("isAccountantToken(session.access_token)");
check('the auth check reads the token claim first', authStart > 0 && redirect > 0 && /import \{ isAccountantToken \} from '\.\.\/lib\/token-claims'/.test(page));
check('… sends the accountant to /tax-pack and returns BEFORE setUser / loadAllData', redirect > 0 && redirect < authBlock.indexOf('loadAllData()') && redirect < authBlock.indexOf('setUser(session.user)') && /isAccountantToken\(session\.access_token\)\) \{\s*\/\/[^\n]*\s*window\.location\.replace\('\/tax-pack'\);\s*return;/.test(authBlock), authBlock.slice(0, 600));
check('… and again when the token is refreshed (onAuthStateChange)', /onAuthStateChange\(\(event, session\) => \{\s*if \(!session\) window\.location\.href = '\/login';\s*else if \(isAccountantToken\(session\.access_token\)\) window\.location\.replace\('\/tax-pack'\);/.test(page));
check('the profile-based redirect is kept as the fallback', /profile\.role === 'accountant'[^\n]*window\.location\.replace\('\/tax-pack'\)/.test(page));

console.log('3. the login page');
var login = read('src/app/login/page.jsx');
var li = login.indexOf("isAccountantToken(data.session.access_token)");
check('after sign-in the token is checked BEFORE the profile look-up and the session row', li > 0 && li < login.indexOf(".from('users')") && li < login.indexOf(".from('user_sessions')") && /window\.location\.replace\('\/tax-pack'\); return; \}/.test(login.slice(li, li + 120)));

console.log('4. the accountant pages never read a table from the browser');
// CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
// src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
['src/app/tax-pack/page.jsx', 'src/components/AccountantPanels.jsx'].concat(fs.readdirSync(path.join(ROOT, 'src/components/accounting-portal')).map(function (f) { return 'src/components/accounting-portal/' + f; })).forEach(function (f) {
  var s = read(f); check(f + ': no supabase.from / .rpc (only the sign-in session and the Hub server)', !/supabase\s*\.\s*(from|rpc|storage|channel)\s*\(/.test(s));
});
check('hub-fetch only adds the sign-in token (no table read)', !/\.from\(|\.rpc\(/.test(read('src/lib/hub-fetch.js')));
check('token-claims has no imports (safe in the browser and on the server)', !/^import /m.test(read('src/lib/token-claims.js')));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
