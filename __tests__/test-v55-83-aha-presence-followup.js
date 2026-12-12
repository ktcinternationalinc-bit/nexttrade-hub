// v55.83-AHA — Team right now follow-up to Codex's AGZ review (12 Dec 2026). Max 12 Dec: "Team right now: shows people as off when they
// are in  BUILD THIS ... or deply it" / "get this shit on production ASAP."
//   1. IN NOW = real use; a page left open in the background is not work (IDLE), and only keeps the person from showing LEFT
//   2. a page-close logout is undone by a later ping (moved to another Hub page); Log out / idle sign-out lines are never reopened
//   3. two tabs at once: the twin first line is closed as presence_duplicate (never deleted) and skipped afterwards
//   4. the main page no longer writes user_sessions itself; PresencePing pings "seen" only while in front, and never on /login
//   node __tests__/test-v55-83-aha-presence-followup.js
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
var P = require('../src/lib/presence-day.js');
var T = require('../src/lib/team-now.js');
var now = '2026-03-10T17:00:00.000Z';
var me = [{ id: 'u1', name: 'Person One' }];
function one(ses, at) { return T.teamNow(me, ses, at || now)[0]; }
console.log('Team right now follow-up (Codex AGZ review)');

console.log('1. IN NOW = real use');
var bg = one([{ user_id: 'u1', login_at: '2026-03-10T13:00:00Z', last_active: '2026-03-10T14:00:00Z', last_seen: '2026-03-10T16:58:00Z' }]);
check('Codex’s case: last input 14:00, only a background “seen” at 16:58 → IDLE 3 H, not IN NOW', bg.status === 'idle' && bg.label === 'IDLE 3 H', bg);
var used = one([{ user_id: 'u1', login_at: '2026-03-10T13:00:00Z', last_active: '2026-03-10T16:55:00Z', last_seen: '2026-03-10T16:58:00Z' }]);
check('used 5 minutes ago → IN NOW', used.status === 'in', used);
var justIn = one([{ user_id: 'u1', login_at: '2026-03-10T16:59:00Z', last_seen: '2026-03-10T16:59:00Z' }]);
check('just signed in (no input yet) → IN NOW', justIn.status === 'in', justIn);
var back = one([{ user_id: 'u1', login_at: '2026-03-10T13:00:00Z', last_active: '2026-03-10T15:00:00Z', logout_at: '2026-03-10T15:00:01Z', last_seen: '2026-03-10T16:58:00Z' }]);
check('a page still open after a page-close logout → not LEFT (IDLE)', back.status === 'idle', back);
var gone = one([{ user_id: 'u1', login_at: '2026-03-10T13:00:00Z', last_active: '2026-03-10T15:00:00Z', logout_at: '2026-03-10T15:00:01Z', last_seen: '2026-03-10T15:00:01Z' }]);
check('really closed → LEFT with the time', gone.status === 'left', gone);
var two = one([{ user_id: 'u1', login_at: '2026-03-10T13:00:00Z', last_active: '2026-03-10T16:56:00Z', last_seen: '2026-03-10T16:56:00Z' }, { user_id: 'u1', login_at: '2026-03-10T16:00:00Z', last_seen: '2026-03-10T16:59:00Z' }]);
check('real use on any of the day’s lines counts', two.status === 'in', two);

console.log('2. reopen a page-close logout; never reopen Log out / idle sign-out');
var rows = [{ id: 'a', date: '2026-03-10', login_at: '2026-03-10T12:00:00Z', logout_at: '2026-03-10T16:30:00Z', logout_reason: null }];
var w = P.presenceWrite(rows, 'u1', now, 'active');
check('page-close logout (no reason) + a later ping → the same line, logout cleared, last active set', w.id === 'a' && w.update.logout_at === null && w.reopened === true && w.update.last_active === now, w);
var wm = P.presenceWrite([Object.assign({}, rows[0], { logout_reason: 'manual' })], 'u1', now, 'seen');
check('Log out (manual) → never reopened; a new line starts', !!wm.insert && wm.insert.login_at === now && !wm.id, wm);
var wa = P.presenceWrite([Object.assign({}, rows[0], { logout_reason: 'auto_timeout' })], 'u1', now, 'seen');
check('idle sign-out (auto_timeout) → never reopened; a new line starts', !!wa.insert, wa);
var wf = P.presenceWrite([Object.assign({}, rows[0], { logout_at: '2026-03-10T18:00:00Z' })], 'u1', now, 'seen');
check('a logout time after now is left alone', wf.id === 'a' && !('logout_at' in wf.update), wf);
var wo = P.presenceWrite([{ id: 'b', date: '2026-03-10', login_at: '2026-03-10T12:00:00Z' }], 'u1', now, 'seen');
check('an open line → only last seen (no logout field at all)', wo.id === 'b' && !('logout_at' in wo.update) && wo.reopened === false, wo);

console.log('3. two tabs at once');
var twins = [{ id: 'x1', login_at: '2026-03-10T16:59:50Z' }, { id: 'x2', login_at: '2026-03-10T16:59:55Z' }];
check('the later twin first line is a duplicate', P.isDuplicateFirstLine(twins, 'x2') === true);
check('the earlier one is kept', P.isDuplicateFirstLine(twins, 'x1') === false);
check('same moment → only one of the two is the duplicate', P.isDuplicateFirstLine([{ id: 'p', login_at: now }, { id: 'q', login_at: now }], 'q') !== P.isDuplicateFirstLine([{ id: 'p', login_at: now }, { id: 'q', login_at: now }], 'p'));
check('3 minutes apart → not twins', P.isDuplicateFirstLine([{ id: 'x1', login_at: '2026-03-10T16:56:00Z' }, { id: 'x2', login_at: '2026-03-10T16:59:30Z' }], 'x2') === false);
check('an earlier line that was closed does not make a twin', P.isDuplicateFirstLine([{ id: 'x1', login_at: '2026-03-10T16:59:50Z', logout_at: '2026-03-10T16:59:52Z' }, { id: 'x2', login_at: '2026-03-10T16:59:55Z' }], 'x2') === false);
var afterTwin = P.presenceWrite([{ id: 'x1', date: '2026-03-10', login_at: '2026-03-10T16:59:50Z' }, { id: 'x2', date: '2026-03-10', login_at: '2026-03-10T16:59:55Z', logout_at: '2026-03-10T16:59:55Z', logout_reason: P.DUPLICATE_REASON }], 'u1', now, 'active');
check('later pings skip the closed twin and update the kept line', afterTwin.id === 'x1' && !afterTwin.insert, afterTwin);
var rt = rd('src/app/api/presence/route.js');
check('route: the twin is closed (logout = its own start, reason presence_duplicate) — never deleted, own line only', /update\(\{ logout_at: w\.insert\.login_at, logout_reason: DUPLICATE_REASON \}\)\.eq\('id', res\.data\.id\)\.eq\('user_id', who\.userId\)/.test(rt) && !/\.delete\(/.test(rt));
check('route: reads ONLY the signed-in person’s lines for today; updates only by id + that person', /\.select\(COLS\)\.eq\('user_id', who\.userId\)\.eq\('date', today\)/.test(rt) && /\.update\(w\.update\)\.eq\('id', w\.id\)\.eq\('user_id', who\.userId\)/.test(rt) && /var who = await requireSignedIn\(req\);/.test(rt) && /sameCaller\(who, body\.user_id\)/.test(rt));
check('SWC-safe: no template literals in the route or the rules', rt.indexOf('`') < 0 && rd('src/lib/presence-day.js').indexOf('`') < 0);

console.log('4. pages');
var pg = rd('src/app/page.jsx');
check('the main page no longer writes user_sessions in its heartbeat or activity ping (that changed every line of the day)', pg.indexOf(".update({ last_seen: new Date().toISOString() })") < 0 && pg.indexOf(".update({ last_active: new Date().toISOString(), last_seen: new Date().toISOString() })") < 0);
check('the main page still writes Log out and the idle sign-out', /logout_reason: 'manual'/.test(pg) && /logout_reason: 'auto_timeout'/.test(pg));
var pp = rd('src/components/PresencePing.jsx');
check('PresencePing: “seen” every 2 minutes only while the page is in front', /setInterval\(function \(\) \{ if \(document\.visibilityState === 'visible'\) \{ ping\('seen'\); \} \}, SEEN_EVERY_MS\)/.test(pp));
check('PresencePing: nothing on the sign-in page', /var onLogin = pathname\.indexOf\('\/login'\) === 0;/.test(pp) && /if \(onLogin\) \{ return undefined; \}/.test(pp) && /\}, \[onLogin\]\);/.test(pp));
check('badge AHA (or later) and What’s New AHA', /v55\.83-A(H[A-Z]|[I-Z][A-Z])/.test(pg) && /version: 'v55\.83-AHA'/.test(rd('src/components/WhatsNewWidget.jsx')));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
