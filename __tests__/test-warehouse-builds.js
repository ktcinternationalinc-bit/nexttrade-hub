// Change Schedule reads the warehouse builds from each copy (Max 13 Dec 2026: "the change management on the hub for the NT
// warehouse system ... is just stale" — "Yes, build it"). Checks: build names, the five "on live" rules (and that a note saying
// "without the bonded-obsoletes blocks" never counts as carried), grouping of what waits on staging, live-only builds, the copy
// identity check, the feed reader (key header, no redirects, 404 / 401 / wrong copy), the snapshot fallback, the route (sign-in,
// reads only) and the screen wiring. Also the real 13 Dec snapshot: bonded-obsoletes (17) and order-stages (10) wait on staging.
var path = require('path');
var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var W = require(path.join(root, 'src/lib/warehouse-builds.js'));
var S = require(path.join(root, 'src/lib/warehouse-builds-server.js'));

var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
function v(build, date, commit, title) { return { build: build, date: date, commit: commit || '', title: title || build, adds: [] }; }

// --- names ---
var p = W.parseBuild('2026.12.13-cbp-as-of-b');
check('name: family + letter', p.short === 'cbp-as-of-b' && p.family === 'cbp-as-of' && p.letter === 'b' && !p.generic, p);
check('name: no letter', W.parseBuild('2026.12.10-receipt-recon').family === 'receipt-recon' && W.parseBuild('2026.12.10-receipt-recon').letter === '');
check('name: two-letter last word is not a letter (pallet-id)', W.parseBuild('2026.12.03-pallet-id').family === 'pallet-id');
check('name: bare letter is generic', W.parseBuild('2026.12.03-e').generic && W.parseBuild('2026.12.03-e2').generic);
check('letters: e < e2 < e10 < e11 < f', W.letterRank('e') < W.letterRank('e2') && W.letterRank('e2') < W.letterRank('e10') && W.letterRank('e10') < W.letterRank('e11') && W.letterRank('e11') < W.letterRank('f'));
check('letters: none < a', W.letterRank('') < W.letterRank('a'));

// --- copy answers ---
check('answer without a copy name refused', !W.normaliseVersions({ ok: true, versions: [v('x', '2026-12-01')] }, 'nextrade-live').ok);
check('answer from the other copy refused', /expected nextrade-live/.test(W.normaliseVersions({ ok: true, source: 'nextrade-staging', versions: [v('x', '2026-12-01')] }, 'nextrade-live').error || ''));
check('answer not ok refused', !W.normaliseVersions({ ok: false, source: 'nextrade-live', versions: [] }, 'nextrade-live').ok);
var nz = W.normaliseVersions({ ok: true, source: 'nextrade-live', versions: [null, 5, { build: '' }, { build: '2026.12.01-a', date: 'yesterday', title: 'x'.repeat(900), commit: 'c\u0000d', adds: ['one', { bad: 1 }, 'three'] }] }, 'nextrade-live');
check('junk rows dropped, bad date blanked, long title cut, control characters gone', nz.ok && nz.versions.length === 1 && nz.versions[0].date === '' && nz.versions[0].title.length === 300 && nz.versions[0].commit === 'c d', nz);
check('empty list refused', !W.normaliseVersions({ ok: true, source: 'nextrade-live', versions: [] }, 'nextrade-live').ok);

// --- the five rules ---
var live = [
  v('2026.12.13-cbp-finalize-a', '2026-12-13', 'cbp-grand-total + cbp-grand-total-b + cbp-finalize-a (Claude, on live bytes of 2026.12.13-debug-off; InventoryController without the bonded-obsoletes blocks)'),
  v('2026.12.11-receipt-recon-f', '2026-12-11', 'receipt-recon-f (Claude, routes = live routes + the receipt lines only)'),
  v('2026.12.09-grade-trends-c', '2026-12-09', 'grade-trends-c (Claude)'),
  v('2026.12.03-scan-in-pagination', '2026-12-03', 'scan-in-logs-database-pagination'),
  v('2026.12.03-c', '2026-12-03', 'd8f86ee'),
  v('2026.12.03-a', '2026-12-03', '1449c49e'),
  v('2026.11.30-a', '2026-11-30', 'local-production-patch')
];
var staging = [
  v('2026.12.13-cbp-as-of-c', '2026-12-13', 'cbp-as-of-c (Claude, on staging bytes of 2026.12.13-cbp-finalize-a)'),
  v('2026.12.13-cbp-finalize-a', '2026-12-13', 'cbp-finalize-a (Claude)'),
  v('2026.12.12-bonded-obsoletes-e11', '2026-12-12', 'bonded-obsoletes-e11 (Claude, on staging bytes of 2026.12.12-cbp-grand-total-b)'),
  v('2026.12.12-cbp-grand-total-b', '2026-12-12', 'cbp-grand-total-b (Claude)'),
  v('2026.12.12-cbp-grand-total', '2026-12-12', 'cbp-grand-total (Claude)'),
  v('2026.12.10-order-stages-b', '2026-12-10', 'order-stages-b (Claude)'),
  v('2026.12.10-order-stages-a', '2026-12-10', 'order-stages-a (Claude)'),
  v('2026.12.10-receipt-recon-b', '2026-12-10', 'receipt-recon-b (Claude)'),
  v('2026.12.09-grade-trends', '2026-12-09', 'grade-trends (Claude)'),
  v('2026.12.07-bonded-obsoletes', '2026-12-07', 'bonded-obsoletes (Claude)'),
  v('2026.12.03-e', '2026-12-03', 'scan-in-logs-database-pagination'),
  v('2026.12.03-a', '2026-12-03', '1449c49e'),
  v('2026.12.03-b', '2026-12-03', 'audit-trends'),
  v('2026.11.30-a', '2026-11-30', 'local-view-patch')
];
var r = W.compareCopies(live, staging, { compareFrom: '2026-12-01', foldedInto: { '2026.12.13-cbp-as-of-c': '2026.12.13-cbp-finalize-a', '2026.12.12-bonded-obsoletes-e11': 'no-such-live-build' } });
function movedOf(b) { return r.moved.find(function (m) { return m.build === b; }); }
function waitingBuilds() { var out = []; r.waiting.forEach(function (g) { g.builds.forEach(function (b) { out.push(b.build); }); }); return out; }
check('rule 1: same build name on live', movedOf('2026.12.13-cbp-finalize-a') && movedOf('2026.12.13-cbp-finalize-a').how === 'same build');
check('rule 1: a bare-letter name needs the same commit too (2026.12.03-a)', movedOf('2026.12.03-a') && movedOf('2026.12.03-a').how === 'same build');
check('rule 2: bare-letter staging build found on live under another name', movedOf('2026.12.03-e') && /scan-in-pagination/.test(movedOf('2026.12.03-e').how), movedOf('2026.12.03-e'));
check('rule 3: named before the bracket in a live note (cbp-grand-total, -b)', movedOf('2026.12.12-cbp-grand-total') && movedOf('2026.12.12-cbp-grand-total-b') && /named in live build 2026.12.13-cbp-finalize-a/.test(movedOf('2026.12.12-cbp-grand-total').how));
check('rule 3 never reads the bracket: "without the bonded-obsoletes blocks" leaves bonded-obsoletes waiting', waitingBuilds().indexOf('2026.12.07-bonded-obsoletes') >= 0, waitingBuilds());
check('rule 4: earlier letters inside a later live build (grade-trends, receipt-recon-b)', movedOf('2026.12.09-grade-trends') && /inside later live build 2026.12.09-grade-trends-c/.test(movedOf('2026.12.09-grade-trends').how) && movedOf('2026.12.10-receipt-recon-b'));
check('rule 5: hand list, only to a live build that exists', movedOf('2026.12.13-cbp-as-of-c') && /marked by hand/.test(movedOf('2026.12.13-cbp-as-of-c').how) && waitingBuilds().indexOf('2026.12.12-bonded-obsoletes-e11') >= 0);
check('a bare-letter build with a different commit is NOT on live (2026.12.03-b)', waitingBuilds().indexOf('2026.12.03-b') >= 0);
check('moved in part: live note says only / without', /moved in part/.test(movedOf('2026.12.10-receipt-recon-b').note) && /moved in part/.test(movedOf('2026.12.12-cbp-grand-total').note) && movedOf('2026.12.09-grade-trends').note === '');
check('waiting grouped by name, newest group first', r.waiting[0].name === 'bonded-obsoletes' && r.waiting[0].count === 2 && r.waiting.some(function (g) { return g.name === 'order-stages' && g.count === 2 && g.newest.build === '2026.12.10-order-stages-b' && g.oldest.build === '2026.12.10-order-stages-a'; }), r.waiting);
check('older than compareFrom: not compared, counted', r.skipped === 1 && waitingBuilds().indexOf('2026.11.30-a') < 0 && !movedOf('2026.11.30-a'));
check('live only: 2026.12.03-c (staging has no such change); used live builds are not listed', r.liveOnly.length === 1 && r.liveOnly[0].build === '2026.12.03-c', r.liveOnly);
check('moved, newest live date first', r.moved[0].liveDate === '2026-12-13' && r.moved[r.moved.length - 1].liveDate === '2026-12-03');
check('hand list can not be a prototype trick', W.findOnLive(v('constructor', '2026-12-10'), live.slice().reverse(), {}) === null);

// --- addresses ---
check('versions address beside the shipping feed', W.versionsUrl('https://nextradeindustries.com/api/hub-feed/shipping?x=1') === 'https://nextradeindustries.com/api/hub-feed/versions');
check('versions address from the feed folder', W.versionsUrl('https://fix.nextrade-staging.com/api/hub-feed/') === 'https://fix.nextrade-staging.com/api/hub-feed/versions');
check('live settings: needs NEXTRADE_FEED_ALLOW_LIVE=yes', !!S.liveVersionsConfig({ NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 't'.repeat(40) }).error);
check('live settings ok', S.liveVersionsConfig({ NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 't'.repeat(40), NEXTRADE_FEED_ALLOW_LIVE: 'yes' }).source === 'nextrade-live');
check('staging settings: off when not set', S.stagingVersionsConfig({}).off === true);
check('staging settings: half set refused', !!S.stagingVersionsConfig({ NEXTRADE_STAGING_VERSIONS_URL: 'https://fix.nextrade-staging.com/api/hub-feed/versions' }).error);
check('staging settings: a live address is refused', !!(S.stagingVersionsConfig({ NEXTRADE_STAGING_VERSIONS_URL: 'https://nextradeindustries.com/api/hub-feed/versions', NEXTRADE_STAGING_VERSIONS_TOKEN: 'k'.repeat(40) }).error));
check('staging settings: another site is refused', !!S.stagingVersionsConfig({ NEXTRADE_STAGING_VERSIONS_URL: 'https://evilnextrade-staging.com/x', NEXTRADE_STAGING_VERSIONS_TOKEN: 'k'.repeat(40) }).error);
check('staging settings ok', S.stagingVersionsConfig({ NEXTRADE_STAGING_VERSIONS_URL: 'https://fix.nextrade-staging.com/api/hub-feed/versions', NEXTRADE_STAGING_VERSIONS_TOKEN: 'k'.repeat(40) }).source === 'nextrade-staging');

(async function () {
  // --- feed reader ---
  var calls = [];
  function fakeFetch(answers) {
    return function (url, opts) {
      calls.push({ url: url, opts: opts });
      var a = answers[url.indexOf('staging') >= 0 ? 'staging' : 'live'];
      if (a === 'throw') { return Promise.reject(new Error('down')); }
      return Promise.resolve({ status: a.status, json: function () { return a.body === 'bad' ? Promise.reject(new Error('x')) : Promise.resolve(a.body); } });
    };
  }
  var liveCfg = { url: 'https://nextradeindustries.com/api/hub-feed/shipping', token: 'L'.repeat(40), source: 'nextrade-live' };
  var ok = await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: { status: 200, body: { ok: true, source: 'nextrade-live', versions: live } } }));
  check('reader: reads the versions address with the key header, never follows a redirect', ok.ok && calls[0].url === 'https://nextradeindustries.com/api/hub-feed/versions' && calls[0].opts.headers['X-Hub-Feed-Token'] === 'L'.repeat(40) && calls[0].opts.redirect === 'manual' && calls[0].opts.method === 'GET', calls[0]);
  check('reader: 404 = not installed yet', /not installed/.test((await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: { status: 404 } }))).error));
  check('reader: 401 = key refused', /refused/.test((await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: { status: 401 } }))).error));
  check('reader: a redirect (302) is not followed', /answered 302/.test((await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: { status: 302 } }))).error));
  check('reader: not JSON', /JSON/.test((await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: { status: 200, body: 'bad' } }))).error));
  check('reader: wrong copy refused', /expected nextrade-live/.test((await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: { status: 200, body: { ok: true, source: 'nextrade-staging', versions: live } } }))).error));
  check('reader: unreachable', /could not be reached/.test((await S.readCopy(liveCfg, 'nextrade-live', fakeFetch({ live: 'throw' }))).error));

  // --- whole read: live from the copy, staging from the snapshot (not connected) ---
  var env = { NEXTRADE_FEED_URL: 'https://nextradeindustries.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'L'.repeat(40), NEXTRADE_FEED_ALLOW_LIVE: 'yes' };
  calls = [];
  var all = await S.readWarehouseBuilds(env, fakeFetch({ live: { status: 200, body: { ok: true, source: 'nextrade-live', versions: live } } }));
  check('whole read: live from the copy, staging from the snapshot with the reason', all.ok && all.live.from === 'feed' && all.live.current === '2026.12.13-cbp-finalize-a' && all.staging.from === 'snapshot' && /not connected/.test(all.staging.why) && all.staging.count > 50, { live: all.live, staging: all.staging });
  check('whole read: only one address was called (staging not set = nothing sent)', calls.length === 1);
  check('whole read: no key anywhere in the answer', JSON.stringify(all).indexOf('L'.repeat(40)) < 0);
  var both = await S.readWarehouseBuilds(Object.assign({ NEXTRADE_STAGING_VERSIONS_URL: 'https://fix.nextrade-staging.com/api/hub-feed/versions', NEXTRADE_STAGING_VERSIONS_TOKEN: 'K'.repeat(40) }, env), fakeFetch({ live: { status: 404 }, staging: { status: 200, body: { ok: true, source: 'nextrade-staging', versions: staging } } }));
  check('whole read: live not installed -> live snapshot; staging from its copy', both.live.from === 'snapshot' && /not installed/.test(both.live.why) && both.staging.from === 'feed' && both.staging.current === '2026.12.13-cbp-as-of-c');
  var preview = await S.readWarehouseBuilds({ NEXTRADE_FEED_URL: 'https://fix.nextrade-staging.com/api/hub-feed/shipping', NEXTRADE_FEED_TOKEN: 'P'.repeat(40) }, fakeFetch({ staging: { status: 200, body: { ok: true, source: 'nextrade-staging', versions: staging } } }));
  check('whole read: a Hub pointed at staging shows that copy as staging, live from the snapshot', preview.staging.from === 'feed' && preview.live.from === 'snapshot');

  // --- the real 13 Dec snapshot ---
  var snap = require(path.join(root, 'release-management/warehouse-builds-snapshot.json'));
  var real = W.compareCopies(snap.live.versions, snap.staging.versions, { compareFrom: snap.compareFrom, foldedInto: snap.foldedInto });
  var g = {}; real.waiting.forEach(function (x) { g[x.name] = x.count; });
  check('snapshot: bonded-obsoletes 17 builds wait on staging (bonded-obsoletes … -e11)', g['bonded-obsoletes'] === 17, g);
  check('snapshot: order-stages 10 builds wait on staging (-a … -g)', g['order-stages'] === 10, g);
  var rm = {}; real.moved.forEach(function (m) { rm[m.build] = m; });
  check('snapshot: cbp-grand-total and -b moved inside live cbp-finalize-a', rm['2026.12.12-cbp-grand-total'] && rm['2026.12.12-cbp-grand-total-b'] && rm['2026.12.12-cbp-grand-total'].liveBuild === '2026.12.13-cbp-finalize-a');
  check('snapshot: hub-order-lookup and weight-history are on live; hub-order-lookup moved in part', rm['2026.12.03-hub-order-lookup'] && /moved in part/.test(rm['2026.12.03-hub-order-lookup'].note) && rm['2026.12.07-weight-history']);
  check('snapshot: cbp-as-of-c and -d moved inside live cbp-as-of-b (hand list)', rm['2026.12.13-cbp-as-of-c'] && rm['2026.12.13-cbp-as-of-d'] && rm['2026.12.13-cbp-as-of-d'].liveBuild === '2026.12.13-cbp-as-of-b');
  check('snapshot: holds no secrets', !/token|password|secret|@/i.test(JSON.stringify(snap)));

  // --- route + screen wiring (source) ---
  var route = fs.readFileSync(path.join(root, 'src/app/api/releases/builds/route.js'), 'utf8');
  check('route: GET only, sign-in checked, team profile checked', /export async function GET/.test(route) && !/export async function (POST|PUT|PATCH|DELETE)/.test(route) && /verifiedCaller\(request/.test(route) && /loadUserPermissions/.test(route));
  check('route: reads only (no insert / update / delete / upsert / rpc)', !/\.(insert|update|delete|upsert|rpc)\(/.test(route));
  check('route: never cached', /force-no-store/.test(route) && /no-store/.test(route));
  var server = fs.readFileSync(path.join(root, 'src/lib/warehouse-builds-server.js'), 'utf8');
  var USE_CLIENT = /^\s*['"]use client['"]/m;
  check('server half imports only server-safe files (no use client directive)', !USE_CLIENT.test(server) && !USE_CLIENT.test(fs.readFileSync(path.join(root, 'src/lib/warehouse-feed-config.js'), 'utf8')) && !USE_CLIENT.test(fs.readFileSync(path.join(root, 'src/lib/warehouse-builds.js'), 'utf8')) && USE_CLIENT.test(fs.readFileSync(path.join(root, 'src/components/WarehouseBuildsPanel.jsx'), 'utf8')));
  check('server half imports the address checker and the snapshot', /from '.\/warehouse-feed-config'/.test(server) && /warehouse-builds-snapshot\.json'/.test(server));
  var tab = fs.readFileSync(path.join(root, 'src/components/ChangeScheduleTab.jsx'), 'utf8');
  check('Change Schedule shows the builds box', /import WarehouseBuildsPanel from '.\/WarehouseBuildsPanel'/.test(tab) && /<WarehouseBuildsPanel \/>/.test(tab));
  check('Change Schedule shows each register item\'s live check', /it\.liveCheck/.test(tab) && /Found on live \(/.test(tab));
  var panel = fs.readFileSync(path.join(root, 'src/components/WarehouseBuildsPanel.jsx'), 'utf8');
  check('builds box reads /api/releases/builds with the sign-in', /fetch\('\/api\/releases\/builds'/.test(panel) && /Authorization/.test(panel));
  check('builds box shows the three lists + live only', /On live now/.test(panel) && /Waiting on staging/.test(panel) && /Moved to live/.test(panel) && /Changed on live only/.test(panel));
  check('builds box says when a list is a snapshot', /snapshot of/.test(panel));
  // the box rendered from a real answer (sign-in client stubbed: the view itself never calls it)
  var Module = require('module'); var origResolve = Module._resolveFilename;
  var stub = path.join(root, '__tests__', '.supabase-stub-warehouse-builds.js');
  fs.writeFileSync(stub, 'module.exports = { supabase: { auth: { getSession: function () { return Promise.resolve({ data: { session: null } }); } } } };');
  Module._resolveFilename = function (req) { if (req === '../lib/supabase') { return stub; } return origResolve.apply(this, arguments); };
  try {
    var React = require(path.join(root, 'node_modules/react'));
    var RDS = require(path.join(root, 'node_modules/react-dom/server'));
    var P = require(path.join(root, 'src/components/WarehouseBuildsPanel.jsx'));
    var snapLive = function () { return Promise.resolve({ status: 200, json: function () { return Promise.resolve({ ok: true, source: 'nextrade-live', versions: snap.live.versions }); } }); };
    var ans = await S.readWarehouseBuilds(env, snapLive);
    var html = RDS.renderToStaticMarkup(React.createElement(P.BuildsView, { data: ans, err: '', loading: false, onReload: function () {} }));
    check('render: three lists + live only, with counts', /On live now/.test(html) && /Waiting on staging — not on live/.test(html) && /Moved to live/.test(html) && /Changed on live only/.test(html) && /30 builds/.test(html), html.substring(0, 300));
    check('render: live current build and the staging snapshot warning', html.indexOf('2026.12.13-cbp-as-of-b') >= 0 && /Fix staging: snapshot of/.test(html) && !/\.\.</.test(html));
    check('render: groups lead with what the feature is, then the latest build', /bonded-obsoletes <span[^>]*>×17/.test(html) && /Bonded obsoletes: Bonded \/ Non-bonded US obsolete loads/.test(html) && /latest bonded-obsoletes-e11/.test(html));
    check('render: bare-letter builds keep their date (2026.12.03-c), named builds lose it', html.indexOf('>2026.12.03-c<') >= 0 && html.indexOf('>bonded-obsoletes <') >= 0);
    check('render: a moved-in-part note shows once per live build', (html.match(/InventoryController without the bonded-obsoletes blocks/g) || []).length === 1 && /see the live note on cbp-finalize-a/.test(html));
    check('render: no key in the page', html.indexOf('L'.repeat(40)) < 0);
    check('render: an error shows, never an empty box', /could not be read/.test(RDS.renderToStaticMarkup(React.createElement(P.BuildsView, { data: null, err: 'The warehouse build lists could not be read.', loading: false, onReload: function () {} }))));
  } finally { Module._resolveFilename = origResolve; try { fs.unlinkSync(stub); } catch (eU) { /* gone */ } }
  var reg = require(path.join(root, 'release-management/release-register.json'));
  var checked = reg.items.filter(function (it) { return it.liveCheck; });
  check('register: every waiting item has a dated live check; statuses unchanged', checked.length === 9 && reg.items.filter(function (it) { return it.status === 'queued'; }).length === 9 && checked.every(function (it) { return it.liveCheck.date === '2026-12-13' && it.liveCheck.detail; }));

  console.log('\nwarehouse-builds: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });
