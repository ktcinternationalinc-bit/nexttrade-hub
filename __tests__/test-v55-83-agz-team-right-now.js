// v55.83-AGZ — Team right now: people showed as off while working (Max 11 Dec 2026: "im in sytem and so is yasmeen yet shows us as
// off"; 12 Dec: "Team right now: shows people as off when they are in  BUILD THIS ... or deply it").
//   1. the rules (src/lib/presence-day.js): a ping writes today's line if there is none, else only the newest line
//   2. Team right now (src/lib/team-now.js) with those lines: left the main page for the Tax portal → IN NOW again; signed in yesterday → IN
//   3. the route (/api/presence): signed-in person only, own line only, never a logout
//   4. every page pings (root layout), the badge and What's New
//   node __tests__/test-v55-83-agz-team-right-now.js
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
var P = require('../src/lib/presence-day.js');
var T = require('../src/lib/team-now.js');
console.log('Team right now: who is in');

console.log('1. the rules');
var now = '2026-03-10T16:00:00.000Z'; // 11:00 New York
check('the New York day of a moment', P.nyDayOf('2026-03-10T03:30:00.000Z') === '2026-03-09' && P.nyDayOf(now) === '2026-03-10');
var w1 = P.presenceWrite([], 'u1', now, 'active');
check('no line today (stayed signed in from yesterday) → a new line for today, starting now', w1.insert && w1.insert.user_id === 'u1' && w1.insert.date === '2026-03-10' && w1.insert.login_at === now && w1.insert.last_seen === now && w1.insert.last_active === now, w1);
var w1b = P.presenceWrite([{ id: 'old', date: '2026-03-09', login_at: '2026-03-09T13:00:00Z' }], 'u1', now, 'seen');
check('yesterday’s line does not count as today', !!w1b.insert && w1b.insert.last_active === undefined, w1b);
var rows = [{ id: 'a', date: '2026-03-10', login_at: '2026-03-10T12:00:00Z' }, { id: 'b', date: '2026-03-10', login_at: '2026-03-10T14:00:00Z' }];
var w2 = P.presenceWrite(rows, 'u1', now, 'seen');
check('a line today → only the NEWEST line is updated (last seen)', w2.id === 'b' && w2.update.last_seen === now && w2.update.last_active === undefined && !w2.insert, w2);
var w3 = P.presenceWrite(rows, 'u1', now, 'active');
check('real use → last active too; a ping never writes a logout', w3.update.last_active === now && !('logout_at' in w3.update) && !('logout_at' in w1.insert));
check('only seen / active are kinds', P.PRESENCE_KINDS.seen && P.PRESENCE_KINDS.active && !P.PRESENCE_KINDS.logout);

console.log('2. Team right now with those lines');
var people = [{ id: 'u1', name: 'Person One' }, { id: 'u2', name: 'Person Two' }];
// Person One left the main Hub page for the Tax portal at 15:45 (closing / leaving a page writes logout_at on the day's lines)
var left = [{ user_id: 'u1', login_at: '2026-03-10T13:00:00Z', logout_at: '2026-03-10T15:45:00Z', last_seen: '2026-03-10T15:45:00Z', last_active: '2026-03-10T15:44:59.500Z' }];
var before = T.teamNow(people, left, now);
check('before: no ping from the Tax portal → “LEFT”, the reported problem', before[0].status === 'left' || before[1].status === 'left', before);
var after = left.map(function (s) { return Object.assign({}, s, { last_seen: '2026-03-10T15:58:00Z', last_active: '2026-03-10T15:57:30Z' }); });
var a = T.teamNow(people, after, now).filter(function (r) { return r.id === 'u1'; })[0];
check('after: the Tax portal’s pings → IN NOW', a.status === 'in' && a.label === 'IN NOW', a);
var y = T.teamNow(people, [], now).filter(function (r) { return r.id === 'u2'; })[0];
check('before: signed in since yesterday, no line today → NOT TODAY (the reported problem)', y.status === 'not_today');
var y2 = T.teamNow(people, [Object.assign({ user_id: 'u2' }, P.presenceWrite([], 'u2', '2026-03-10T15:59:00Z', 'active').insert)], now).filter(function (r) { return r.id === 'u2'; })[0];
check('after: the first ping of the day writes today’s line → IN NOW', y2.status === 'in', y2);
var gone = T.teamNow(people, left, '2026-03-10T18:00:00Z').filter(function (r) { return r.id === 'u1'; })[0];
check('someone who really closed the Hub and sent nothing since still shows LEFT', gone.status === 'left', gone);

console.log('3. the route');
var rt = rd('src/app/api/presence/route.js');
check('signed-in person only (verified token); a user_id in the body must be that person', /var who = await requireSignedIn\(req\);\n  if \(who\.error\) \{ return guardFail\(who\); \}/.test(rt) && /if \(!sameCaller\(who, body\.user_id\)\) \{ return answer\(/.test(rt));
check('reads and writes ONLY that person’s own lines for today', /\.from\('user_sessions'\)\.select\(COLS\)\.eq\('user_id', who\.userId\)\.eq\('date', today\)/.test(rt) && /\.update\(w\.update\)\.eq\('id', w\.id\)\.eq\('user_id', who\.userId\)/.test(rt));
check('never a delete; the only logout written is closing a twin first line (AHA)', !/\.delete\(/.test(rt) && (rt.match(/logout_at:/g) || []).length === 1 && /logout_at: w\.insert\.login_at, logout_reason: DUPLICATE_REASON/.test(rt));
check('a read or save problem says so (503), nothing half-written', (rt.match(/, 503\);/g) || []).length === 2);
check('SWC-safe: no template literals in the route', rt.indexOf('`') < 0);

console.log('4. every page pings');
var lay = rd('src/app/layout.jsx');
check('the root layout has PresencePing (main Hub, Tax portal, /watch)', /import PresencePing from '\.\.\/components\/PresencePing';/.test(lay) && /<PresencePing \/>/.test(lay));
var pp = rd('src/components/PresencePing.jsx');
check('PresencePing: on open, every 2 minutes, and on real use at most once a minute; nothing when signed out', /ping\('active'\); \/\/ opening a Hub page/.test(pp) && /SEEN_EVERY_MS = 2 \* 60 \* 1000/.test(pp) && /ACTIVE_GAP_MS = 60 \* 1000/.test(pp) && /if \(!token \|\| stopped\) \{ return; \}/.test(pp) && /'use client';/.test(pp));
check('the badge is AGZ or later and What’s New has AGZ with Max’s words', /v55\.83-A(GZ|[H-Z][A-Z])/.test(rd('src/app/page.jsx')) && /version: 'v55\.83-AGZ'/.test(rd('src/components/WhatsNewWidget.jsx')) && /shows people as off when they are in/.test(rd('src/components/WhatsNewWidget.jsx')));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
