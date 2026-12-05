// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// One link per bank — Max, 5 Dec 2026: he sees ONE link per bank (behind the scenes any number); a new link takes over from the old one
// and continues from the last date the Hub has; never duplicate lines (the matched / categorised copy wins, the plain copy is hidden,
// never deleted); nothing categorised or matched is ever lost. Later the same day: "This is such a spaghetti mess ... make it user
// friendly and clean and sharp" — one card per bank sign-in, one status word, short tags, long text behind a collapsed ▸.
// The live case: ONE Chase sign-in holds KTC (…3774 …3932 …6337 …6338 …6353) and RTM (…9909). The KTC link of 17 Nov went silent on
// 1 Dec when the same sign-in was linked again under RTM on 2 Dec (that link carries all 6 accounts).
//   1. the Duplicate-bank-links panel: one collapsed line per bank (summary helper + the real component's code);
//   2. the kept link is the one that RECEIVES lines (not the most lines, not the latest "last synced"), across two companies;
//   3. the Bank tab: one card per bank sign-in, each account once from its live link (helper + the real BankTab rendered);
//   4. a NEW link's accounts already on the Hub keep their company and are not excluded (helper + the real exchange route);
//   5. plain words for a quiet older link, and Reconnect repairs the SAME link (the real link route, update mode).
// Pure helpers on plain rows, the real engine / routes on the in-memory database, the real screen rendered once. No live data.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
var MemDB = require('./helpers/memdb-wires.js');
var OL = require(path.join(root, 'src/lib/bank-one-link.js'));
var BC = require(path.join(root, 'src/lib/bank-link-cleanup.js'));
var HS = require(path.join(root, 'src/lib/bank-sync-health.js'));
var OLS = require(path.join(root, 'src/lib/bank-one-link-server.js'));
function R(f) { return fs.readFileSync(path.join(root, f), 'utf8').split('\r\n').join('\n'); }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }

var KTC = 'KTC_BOOKS'; var RTM = 'RTM_BOOKS';
var OLDK = 'f53499fd-0000-4000-8000-000000000001'; var NEWR = 'b5629957-0000-4000-8000-000000000002'; var MT = 'c0000000-0000-4000-8000-000000000003';
var NOW = Date.parse('2026-12-05T12:00:00Z');
var KMASKS = ['3774', '3932', '6337', '6338', '6353'];
var seq = 0;
function tx(conn, acct, co, day, extra) { seq++; return Object.assign({ id: 't0000000-0000-4000-8000-' + String(seq).padStart(12, '0'), connection_id: conn, account_id: acct, wave_business_id: co, date: day, posted_date: day, amount_abs: 10 + seq, direction: 'out', review_status: 'unreviewed', classification: null, company_category: null, wave_account_id: null, category_verified: false, matched_at: null, matched_invoice_id: null, transfer_group_id: null, linked_id: null }, extra || {}); }
function liveCase(o) {
  o = o || {}; seq = 0;
  var conns = [
    // the silent KTC link: more lines, and its empty pulls still say ok with the LATEST "last synced" stamp
    { id: OLDK, institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: KTC, created_at: '2026-11-17T10:00:00Z', last_synced: '2026-12-05T11:00:00Z', last_sync_status: 'ok', last_successful_posted_date: '2026-11-30',
      last_sync_error: 'The bank has not sent anything new to this link since Tue Dec 1. Making yet another link will not fix it. Ask the super admin to keep ONE link to this bank for all its accounts.' },
    // the RTM link of 2 Dec that carries all 6 accounts (5 of them KTC's)
    { id: NEWR, institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: RTM, created_at: '2026-12-02T15:00:00Z', last_synced: '2026-12-05T09:00:00Z', last_sync_status: o.newFailed ? 'error' : 'ok', last_successful_posted_date: '2026-12-04', last_sync_error: o.newFailed ? 'ITEM_LOGIN_REQUIRED' : null },
    { id: MT, institution_id: 'ins_27', institution_name: 'M&T Bank', status: 'active', wave_business_id: KTC, created_at: '2026-11-07T10:00:00Z', last_synced: '2026-12-05T08:00:00Z', last_sync_status: 'ok', last_successful_posted_date: '2026-12-03' }];
  var accounts = [];
  KMASKS.forEach(function (m) { accounts.push({ connection_id: OLDK, plaid_account_id: 'o' + m, mask: m, name: 'CHASE ' + m, wave_business_id: KTC, excluded_wave_business_id: null }); });
  KMASKS.forEach(function (m) { if (o.newMissing === m) { return; } accounts.push({ connection_id: NEWR, plaid_account_id: 'n' + m, mask: m, name: 'CHASE ' + m, wave_business_id: KTC, excluded_wave_business_id: null }); });
  accounts.push({ connection_id: NEWR, plaid_account_id: 'n9909', mask: '9909', name: 'RTM CHK', wave_business_id: RTM, excluded_wave_business_id: null });
  accounts.push({ connection_id: MT, plaid_account_id: 'm8303', mask: '8303', name: 'M&T', wave_business_id: KTC, excluded_wave_business_id: null });
  var t = [];
  for (var i = 0; i < 12; i++) { t.push(tx(OLDK, i < 6 ? 'o6338' : 'o3774', KTC, '2026-11-' + String(19 + i).padStart(2, '0'), i < 3 ? { matched_invoice_id: 'inv' + i } : i < 6 ? { classification: 'fees' } : {})); }
  t.push(tx(NEWR, 'n6338', KTC, '2026-11-30', { review_status: 'duplicate' }));   // a copy the database trigger marked (the matched original stays)
  t.push(tx(NEWR, 'n6338', KTC, '2026-12-02'), tx(NEWR, 'n6338', KTC, '2026-12-03'), tx(NEWR, 'n3774', KTC, '2026-12-04'));
  t.push(tx(NEWR, 'n9909', RTM, '2026-12-03'), tx(NEWR, 'n9909', RTM, '2026-12-04'));
  t.push(tx(MT, 'm8303', KTC, '2026-12-03'));
  return { conns: conns, accounts: accounts, txns: t };
}
function db(o) { var L = liveCase(o); return new MemDB({ bank_connections: L.conns, plaid_accounts: L.accounts, bank_transactions: L.txns, hub_audit_log: [] }); }
function linkOf(pic, id) { var hit = null; pic.groups.forEach(function (g) { g.links.forEach(function (l) { if (l.id === id) { hit = l; } }); }); return hit; }

console.log('One link per bank (Max 5 Dec): the kept link receives the lines, one card per sign-in, a new link keeps the account’s company');
(async function () {
  // ── 2. which link is kept: the one that RECEIVES lines, across two companies ──────────────────────────────────────────────────────
  var picK = await BC.loadPicture(db(), KTC, { now: NOW });
  var gK = picK.groups[0];
  check('2a: KTC’s view finds the RTM-labelled link through its KTC accounts — one Chase group with both links (bank + account last 4, not the link’s company)',
    picK.groups.length === 1 && gK.company === KTC && gK.links.length === 2 && !!linkOf(picK, OLDK) && !!linkOf(picK, NEWR), picK.groups.map(function (g) { return [g.key, g.links.map(function (l) { return l.id; })]; }));
  check('2b: the kept link is the one the bank sends the newest lines to (2 Dec link) — not the one with more lines, not the one with the latest “last synced”',
    gK.keeper_id === NEWR && gK.keeper_syncing === true && gK.keeper_newest === '2026-12-04' && linkOf(picK, OLDK).lines > linkOf(picK, NEWR).lines && linkOf(picK, OLDK).last_synced > linkOf(picK, NEWR).last_synced, gK);
  var lOld = linkOf(picK, OLDK); var lNew = linkOf(picK, NEWR);
  check('2c: the silent link is NOT “updating” even though its empty pulls say ok; its newest line is 30 Nov', lOld.syncing === false && lOld.newest === '2026-11-30' && lNew.syncing === true, [lOld.syncing, lOld.newest]);
  check('2d: the kept link holds two companies’ accounts → marked shared (never removed from one company’s view), but still the kept link; it shows KTC’s 5 accounts only',
    lNew.keeper === true && lNew.shared === true && lNew.verdict === 'keep' && lNew.masks.join(',') === KMASKS.slice().sort().join(','), lNew);
  check('2e: the silent link’s 12 KTC lines (3 matched, 3 categorised) can all move onto the same accounts of the kept link → “move, then remove” (a human click)',
    lOld.verdict === 'move_then_remove' && lOld.movable === 12 && lOld.movable_matched === 3 && lOld.movable_categorised === 3 && lOld.stuck === 0, lOld);
  check('2f: copies count as proof the bank sent the line; the copy on the kept link is counted as a copy, never as kept', lNew.copies === 1 && lNew.kept === 3, lNew);
  var picR = await BC.loadPicture(db(), RTM, { now: NOW });
  check('2g: RTM’s view: its one Chase account sits on one link → nothing to clean (KTC’s accounts never show in RTM’s picture)', picR.groups.length === 0, picR.groups);
  var picAll = await BC.loadPicture(db(), null, { now: NOW });
  check('2h: the all-company picture has the same single Chase/KTC group and the same kept link', picAll.groups.length === 1 && picAll.groups[0].keeper_id === NEWR && picAll.groups[0].key === 'ins_56|' + KTC, picAll.groups.map(function (g) { return g.key; }));
  var picF = await BC.loadPicture(db({ newFailed: true }), KTC, { now: NOW });
  check('2i: a link whose last pull FAILED is not receiving: then the other link is kept', picF.groups[0].keeper_id === OLDK, picF.groups[0]);
  var L0 = liveCase();
  var pure = BC.buildPicture(L0.conns, L0.accounts.concat([{ connection_id: NEWR, plaid_account_id: 'nx', mask: '6338', wave_business_id: RTM, excluded_wave_business_id: RTM }]), L0.txns, {}, { now: NOW, company: KTC });
  check('2j: an account taken out of its company (excluded) does not make a group or a destination', pure.groups.length === 1 && pure.groups[0].links.length === 2 && linkOf(pure, OLDK).movable === 12, pure.groups.map(function (g) { return g.key; }));
  check('2k: helper: newest = latest line or last good posted date; a failed pull has no “receiving” date; ties fall back to a working pull, then kept lines',
    OL.linkNewestDate({ last_successful_posted_date: '2026-12-01' }, [{ posted_date: '2026-11-30' }]) === '2026-12-01' && OL.linkNewestDate({}, [{ date: '2026-11-02' }, { posted_date: '2026-11-05' }]) === '2026-11-05' && OL.linkNewestDate({}, []) === null
    && OL.freshKey({ last_sync_status: 'error' }, '2026-12-04') === '' && OL.freshKey({ last_sync_status: 'ok' }, '2026-12-04') === '2026-12-04'
    && OL.compareLive({ conn: { id: 'a' }, newest: null, syncing: true, kept: 1 }, { conn: { id: 'b' }, newest: null, syncing: false, kept: 9 }) < 0
    && OL.compareLive({ conn: { id: 'a' }, newest: '2026-12-01', kept: 1 }, { conn: { id: 'b' }, newest: '2026-11-01', syncing: true, kept: 9 }) < 0);
  var libCode = R('src/lib/bank-link-cleanup.js').replace(/\/\/[^\n]*/g, '');
  check('2l: the engine never ranks by last_synced or line count first; it ranks with compareLive (newest received line first)', /\.sort\(compareLive\)\[0\]/.test(libCode) && !/sync\[b\.id\] \? 1 : 0\) - \(sync\[a\.id\]/.test(libCode));

  // ── 1. the panel: one collapsed line per bank ────────────────────────────────────────────────────────────────────────────────────
  var pubK = BC.publicPicture(picK);
  var sum = OL.cleanupGroupSummary(pubK.groups[0]);
  check('1a: one line per bank says: the live link’s date (and newest line), how many older links, how many lines still to move',
    sum.live_created_at === '2026-12-02T15:00:00Z' && sum.live_newest === '2026-12-04' && sum.older_links === 1 && sum.lines_to_move === 12 && sum.needs_work === true, sum);
  var done = OL.cleanupGroupSummary({ live_duplicates: 0, links: [{ keeper: true, created_at: 'x', newest: null }, { keeper: false, verdict: 'removed', movable: 0 }] });
  check('1b: a bank with only an already-cleaned older link: nothing to move, nothing to do', done.lines_to_move === 0 && done.needs_work === false && done.older_links === 1, done);
  var box = R('src/components/BankLinkCleanup.jsx');
  check('1c: the panel shows ONE button line per bank, closed by default (openBank starts empty), with ▸ / ▾', /const \[openBank, setOpenBank\] = useState\(\{\}\)/.test(box) && /var isOpen = openBank\[g\.key\] === true;/.test(box) && /\{isOpen \? '▾' : '▸'\}/.test(box) && /\{ordered\.map\(bankLine\)\}/.test(box));
  check('1d: opening a bank shows today’s detail cards and buttons unchanged (groupBox → linkRow, Finish moving, the two-step confirm)', /\{isOpen && <div[^]*?\{groupBox\(g\)\}/.test(box) && /Finish moving: /.test(box) && /window\.confirm\(text\)/.test(box) && /confirmation: first\.confirmation/.test(box));
  check('1e: the line uses the summary helper (live link date, older links, lines still to move)', /cleanupGroupSummary\(g\)/.test(box) && /' still to move'/.test(box) && /'Live link: connected '/.test(box) && /'older link', 'older links'/.test(box));

  // ── 3. Bank tab: one card per bank sign-in ───────────────────────────────────────────────────────────────────────────────────────
  var L = liveCase();
  var cards = OL.signInCards(L.conns, L.accounts, L.txns);
  var chase = cards.cards.filter(function (c) { return c.institution_name === 'Chase'; });
  check('3a: the two Chase links (same sign-in, accounts overlap) are ONE card; M&T is its own card', cards.cards.length === 2 && chase.length === 1 && chase[0].links.length === 2, cards.cards.map(function (c) { return [c.institution_name, c.links.map(function (l) { return l.id; })]; }));
  check('3b: the card’s live link is the 2 Dec link; the silent 17 Nov link is its one “older link”', chase[0].primary.id === NEWR && chase[0].older.length === 1 && chase[0].older[0].id === OLDK);
  var canon = Object.keys(cards.canonical);
  check('3c: each real account shows ONCE, from the link that receives its lines (KTC’s 5 + RTM’s 9909 on the 2 Dec link, M&T on its own)',
    canon.sort().join(',') === ['m8303', 'n3774', 'n3932', 'n6337', 'n6338', 'n6353', 'n9909'].sort().join(',') && cards.superseded.o6338 === 'n6338' && cards.superseded.o3774 === 'n3774', [canon, cards.superseded]);
  check('3d: an account’s newest date is taken across every copy of that real account', cards.newest.n6338 === '2026-12-03' && cards.newest.o6338 === '2026-12-03' && cards.newest.n3932 === null, cards.newest);
  var L2 = liveCase(); L2.accounts.push({ connection_id: OLDK, plaid_account_id: 'o7777', mask: '7777', wave_business_id: KTC });
  var c2 = OL.signInCards(L2.conns, L2.accounts, L2.txns);
  check('3e: an account only the older link has is still shown (from the older link), never hidden', c2.canonical.o7777 === true, c2.canonical);
  var L3 = liveCase(); L3.conns.push({ id: 'arch', institution_id: 'ins_56', institution_name: 'Chase', status: 'archived', created_at: '2026-06-01' }); L3.accounts.push({ connection_id: 'arch', plaid_account_id: 'a6338', mask: '6338', wave_business_id: KTC });
  check('3f: a removed (archived) link is never a card and never the live copy', OL.signInCards(L3.conns, L3.accounts, L3.txns).cards.every(function (c) { return c.links.every(function (l) { return l.id !== 'arch'; }); }));
  var TB = R('src/components/BankTab.jsx');
  check('3g: the Bank tab picks the live copy of each account with signInCards (never by the last_synced stamp)', /const oneLink = signInCards\(connections, linkedAccounts, transactions\);/.test(TB) && !/\.last_synced \|\| ''\) < \(\(connById/.test(TB));
  check('3h: card header = bank, one status word, “Newest line”, one Sync button; older links under ▸ Older links (n); long text under ▸ Details',
    /<span style=\{BK_STATUS\[st\.tone\] \|\| BK_STATUS\.muted\}>\{st\.word\}<\/span>/.test(TB) && /Newest line: <b/.test(TB) && /'Older links \(' \+ older\.length \+ '\)'/.test(TB) && /<summary style=\{BK_SUMMARY\}>Details<\/summary>/.test(TB) && !/0 silos|' silos'/.test(TB));
  check('3i: every existing button is still there (Sync, Re-pull history, Delete bank link, Remove from company, Move account, Make private, On an old link)',
    /🔄 Sync new transactions/.test(TB) && /⏬ Re-pull history/.test(TB) && /!isSharedLink\(c\) && deleteLinkButton\(c\)/.test(TB) && /!isSharedLink\(o\) && deleteLinkButton\(o\)/.test(TB) && /unlinkAccountButton\(a, c\)/.test(TB) && /Move account to this company/.test(TB) && /togglePrivate\(a\)/.test(TB) && /on an old link/.test(TB));
  check('3j: a sync answer is one short line on the bank; the long text sits behind Details', /setSyncShort\(syncShortLine\(data\)\);/.test(TB) && /\{syncShort \|\| '✓ Done'\}/.test(TB) && OL.syncShortLine({ new_lines: 12 }) === '12 new lines added' && OL.syncShortLine({ new_lines: 1 }) === '1 new line added' && OL.syncShortLine({ new_lines: 0, synced: 34 }) === 'Up to date — nothing new from the bank');

  // the REAL BankTab, rendered once with the live case (seeded state), so a missing name or a crash shows here and not on the live site
  var React = require(path.join(root, 'node_modules/react')); var RS = require(path.join(root, 'node_modules/react-dom/server'));
  global.React = React; // the screens rely on Next's automatic JSX runtime; this test's JSX transform is the classic one
  stub('@supabase/supabase-js', { createClient: function () { return { from: function () { return { select: function () { return this; }, range: function () { return Promise.resolve({ data: [] }); } }; }, auth: {} }; } });
  global.window = global.window || { localStorage: { getItem: function () { return KTC; }, setItem: function () {} }, addEventListener: function () {}, removeEventListener: function () {}, fetch: function () { return Promise.resolve({ json: function () { return {}; } }); }, dispatchEvent: function () {} };
  var BTmod = require(path.join(root, 'src/components/BankTab.jsx'));
  var realUseState = React.useState; var arrSeen = 0;
  var seeds = { 1: L.conns, 3: L.accounts, 4: L.txns }; // the 1st, 3rd and 4th list states of BankTab: connections, plaidAccts, transactions
  React.useState = function (init) { if (Array.isArray(init) && init.length === 0) { arrSeen++; if (seeds[arrSeen]) { return realUseState(seeds[arrSeen]); } } return realUseState(init); };
  var html = '';
  try { html = RS.renderToString(React.createElement(BTmod.default, { user: { id: 'u' }, supabase: { from: function () { return {}; } }, modulePerms: { 'bank.connections': true, 'bank.view_all_accounts': true }, userProfile: { id: 'u', role: 'super_admin' } })); }
  catch (e) { html = 'CRASH ' + (e && e.stack || e); }
  React.useState = realUseState;
  var plain = html.replace(/<!-- -->/g, '');
  if (process.env.BANK_ONE_LINK_HTML) { fs.writeFileSync(process.env.BANK_ONE_LINK_HTML, plain); } // optional: look at the rendered screen
  check('3k: the real Bank tab renders the live case without crashing', html.indexOf('CRASH') !== 0 && /data-testid="bank-sign-ins"/.test(html), html.substring(0, 600));
  var chaseCards = (plain.match(/>Chase<\/span>/g) || []).length;
  check('3l: ONE Chase card (not one per link), the M&T card, and no “silos” words', chaseCards === 1 && /M&amp;T Bank<\/span>/.test(plain) && !/silos/.test(plain), chaseCards);
  check('3m: each KTC account shows once (··6338 one row), with its company; the older link sits under “Older links (1)”', (plain.match(/··6338<\/span>/g) || []).length === 1 && /Older links \(1\)/.test(plain), (plain.match(/··6338/g) || []).length);
  check('3n: the older link carries the plain words (linked again, nothing to do) instead of “Ask the super admin”', /stopped sending to this older link\. Nothing to do: the newer link brings in these accounts\./.test(plain) && !/Ask the super admin/.test(plain));

  // ── 4. a NEW link: accounts already on the Hub keep their company ────────────────────────────────────────────────────────────────
  var picks = OL.inheritedCompanies([{ plaid_account_id: 'x3774', mask: '3774' }, { plaid_account_id: 'x9909', mask: '9909' }, { plaid_account_id: 'x1111', mask: '1111' }, { plaid_account_id: 'x5555', mask: '5555' }, { plaid_account_id: 'x2222', mask: '2222' }],
    [{ connection_id: 'k', mask: '3774', wave_business_id: KTC }, { connection_id: 'k', mask: '5555', wave_business_id: KTC }, { connection_id: 'r', mask: '5555', wave_business_id: RTM }, { connection_id: 'old', mask: '1111', wave_business_id: KTC }, { connection_id: 'k', mask: '2222', wave_business_id: KTC, excluded_wave_business_id: KTC }],
    [{ id: 'k', status: 'active', wave_business_id: KTC }, { id: 'r', status: 'active', wave_business_id: RTM }, { id: 'old', status: 'archived', wave_business_id: KTC }]);
  check('4a: helper: a matching last 4 on a live link gives that company; no match, two companies, a removed link, or an excluded account → no pick (never a guess)',
    picks.x3774 === KTC && picks.x9909 === undefined && picks.x5555 === undefined && picks.x1111 === undefined && picks.x2222 === undefined && Object.keys(picks).length === 1, picks);

  // the REAL exchange route: Chase linked again under RTM (the 2 Dec case) — KTC's accounts must stay KTC's
  var NEWX = 'd0000000-0000-4000-8000-000000000009';
  var ex = new MemDB({ bank_connections: [liveCase().conns[0]], plaid_accounts: liveCase().accounts.filter(function (a) { return a.connection_id === OLDK; }), bank_transactions: liveCase().txns.filter(function (t) { return t.connection_id === OLDK; }), hub_audit_log: [] });
  var lines0 = JSON.stringify(ex.t.bank_transactions); var oldConn0 = JSON.stringify(ex.t.bank_connections[0]);
  var origFrom = ex.from.bind(ex);
  ex.from = function (name) { // PostgREST answers an upsert(...).select().single() with the row; the in-memory db does not, so do it here
    var q = origFrom(name);
    if (name === 'bank_connections') { var up = q.upsert.bind(q); q.upsert = function (row, o) { up(row, o); q.select = function () { return { single: async function () { await q.run(); var r = ex.t.bank_connections.filter(function (x) { return x.plaid_item_id === row.plaid_item_id; })[0]; if (r && !r.id) { r.id = NEWX; } return { data: r || null, error: r ? null : { message: 'no row' } }; } }; }; return q; }; }
    return q;
  };
  var authStub = { authorizePlaidOperation: async function () { return { db: ex, authUserId: 'auth-user', profileId: 'p1' }; }, plaidJson: function (b, o) { return Response.json(b, o); }, plaidError: function (e) { return Response.json({ error: String(e && e.message || e) }, { status: 500 }); } };
  stub(path.join(root, 'src/app/api/plaid/_auth.js'), authStub);
  var plaidCalls = [];
  global.fetch = async function (url, init) {
    var body = JSON.parse(init.body); plaidCalls.push({ url: String(url), body: body });
    if (/public_token\/exchange/.test(url)) { return { json: async function () { return { access_token: 'access-new', item_id: 'item-new' }; } }; }
    if (/accounts\/get/.test(url)) { return { json: async function () { return { accounts: KMASKS.map(function (m) { return { account_id: 'x' + m, mask: m, name: 'CHASE ' + m, balances: {} }; }).concat([{ account_id: 'x9909', mask: '9909', name: 'RTM CHK', balances: {} }]) }; } }; }
    if (/link\/token\/create/.test(url)) { return { json: async function () { return { link_token: 'link-token-1' }; } }; }
    return { json: async function () { return {}; } };
  };
  var EX = require(path.join(root, 'src/app/api/plaid/exchange/route.js'));
  var exRes = await EX.POST(new Request('http://x/api/plaid/exchange', { method: 'POST', body: JSON.stringify({ public_token: 'pub', metadata: { institution: { institution_id: 'ins_56', name: 'Chase' } }, wave_business_id: RTM }) }));
  var exBody = await exRes.json();
  var acc = function (id) { return ex.t.plaid_accounts.filter(function (a) { return a.plaid_account_id === id; })[0]; };
  check('4b: the real route: the new link is saved, its 5 KTC accounts keep KTC (not the new link’s RTM), not excluded', exBody.success === true && exBody.accounts_inherited === 5 && KMASKS.every(function (m) { return acc('x' + m).wave_business_id === KTC && !acc('x' + m).excluded_wave_business_id; }), [exBody, KMASKS.map(function (m) { return acc('x' + m); })]);
  check('4c: an account the Hub has never seen (…9909) takes the new link’s company as before (RTM)', acc('x9909').wave_business_id === RTM, acc('x9909'));
  check('4d: no line moved or re-stamped; the older link is NOT archived (that stays a human click in the clean-up)', JSON.stringify(ex.t.bank_transactions) === lines0 && JSON.stringify(ex.t.bank_connections.filter(function (c) { return c.id === OLDK; })[0]) === oldConn0 && ex.t.bank_connections.length === 2);
  var exSrc = R('src/app/api/plaid/exchange/route.js');
  check('4e: the route asks before stamping the chosen company (only accounts with no company are touched by either)', exSrc.indexOf('inheritCompaniesForNewLink(supabase, conn, accRows)') > 0 && exSrc.indexOf('inheritCompaniesForNewLink(supabase, conn, accRows)') < exSrc.indexOf(".update({ wave_business_id }).eq('connection_id', conn.id).is('wave_business_id', null)"));
  var sv = new MemDB({ bank_connections: [{ id: 'k', status: 'active', institution_id: 'ins_56', wave_business_id: KTC }, { id: 'n', status: 'active', institution_id: 'ins_56', wave_business_id: RTM }],
    plaid_accounts: [{ connection_id: 'k', plaid_account_id: 'k1', mask: '3774', wave_business_id: KTC }, { connection_id: 'n', plaid_account_id: 'n1', mask: '3774', wave_business_id: 'KANDIL' }, { connection_id: 'n', plaid_account_id: 'n2', mask: '3774', wave_business_id: null, excluded_wave_business_id: RTM }] });
  var svr = await OLS.inheritCompaniesForNewLink(sv, { id: 'n', institution_id: 'ins_56' }, [{ plaid_account_id: 'n1', mask: '3774' }, { plaid_account_id: 'n2', mask: '3774' }]);
  check('4f: a deliberate company already on the new link’s account stays; an account with none takes the existing company and its exclusion is cleared', svr.count === 1 && sv.t.plaid_accounts[1].wave_business_id === 'KANDIL' && sv.t.plaid_accounts[2].wave_business_id === KTC && sv.t.plaid_accounts[2].excluded_wave_business_id === null, [svr, sv.t.plaid_accounts]);
  var srvCode = R('src/lib/bank-one-link-server.js').replace(/\/\/[^\n]*/g, '') + R('src/lib/bank-one-link.js').replace(/\/\/[^\n]*/g, '');
  check('4g: house style (var + string joins) and never a delete, an archive or a line write', !/\b(let|const)\s/.test(srvCode) && !/=>/.test(srvCode) && srvCode.indexOf('`') < 0 && !/\.delete\(/.test(srvCode) && !/archived' \}/.test(srvCode) && !/from\('bank_transactions'\)/.test(srvCode));

  // ── 5. plain words for a quiet older link; Reconnect repairs the SAME link ──────────────────────────────────────────────────────
  check('5a: a newer live link holds every account of the quiet one → it is named; if one account is missing → no', OL.newerLinkHolding(L.conns[0], L.conns, L.accounts).id === NEWR && OL.newerLinkHolding(liveCase({ newMissing: '6353' }).conns[0], liveCase({ newMissing: '6353' }).conns, liveCase({ newMissing: '6353' }).accounts) === null && OL.newerLinkHolding(L.conns[1], L.conns, L.accounts) === null);
  var txt = OL.quietOlderLinkText({ created_at: '2026-12-02T15:00:00Z' });
  check('5b: the plain message: what happened and what to do (nothing) — or “Reconnect this bank” when no newer link carries the accounts', /sign-in was linked again on 2026-12-02, so the bank stopped sending to this older link\. Nothing to do: the newer link brings in these accounts\./.test(txt) && OL.quietOlderLinkText(null) === 'The bank stopped sending to this link. Reconnect this bank.' && !/super admin|Plaid/.test(txt + OL.quietOlderLinkText(null)), txt);
  check('5c: one status word: Up to date / Waiting for the bank / Needs reconnect (plus Sync failed, Replaced)',
    OL.linkStatus({ last_sync_status: 'ok' }, '2026-12-04', { now: NOW }).word === 'Up to date' && OL.linkStatus({ last_sync_status: 'ok' }, '2026-11-20', { now: NOW }).word === 'Waiting for the bank'
    && OL.linkStatus({ last_sync_status: 'error', last_sync_error: 'ITEM_LOGIN_REQUIRED' }, '2026-12-04', { now: NOW }).word === 'Needs reconnect' && OL.linkStatus({ last_sync_status: 'error', last_sync_error: 'Backfill window too large' }, null, { now: NOW }).word === 'Sync failed'
    && OL.linkStatus({ last_sync_status: 'ok' }, null, { now: NOW, replacedBy: { id: 'n' } }).word === 'Replaced by the newer link');
  var fresh = { quiet: true, last_update: '2026-12-01T23:19:00Z', last_update_text: 'Tue Dec 1, 6:19 PM', hours_since: 70, note: 'plain' };
  var marked = HS.markNewerHolders(OLDK, [{ id: NEWR, created_at: '2026-12-02T15:00:00Z' }], L.accounts);
  var ex1 = HS.explainQuiet(fresh, marked);
  var ex2 = HS.explainQuiet(fresh, HS.markNewerHolders(OLDK, [{ id: NEWR, created_at: '2026-12-02T15:00:00Z' }], liveCase({ newMissing: '3932' }).accounts));
  check('5d: the sync’s own note: newer link holds the accounts → nothing to do (and the wire screen is not told the feed is quiet); otherwise → Reconnect this bank',
    marked[0].holds_same_accounts === true && ex1.replaced === true && /Nothing to do/.test(ex1.note) && !/has not sent anything new/.test(ex1.note) && ex2.replaced === false && /Reconnect this bank/.test(ex2.note) && !/super admin/.test(ex1.note + ex2.note), [ex1.note, ex2.note]);
  var PT = R('src/app/api/plaid/transactions/route.js');
  check('5e: the sync marks which newer links hold the same accounts before it explains (fail-soft)', /nr\.data = markNewerHolders\(conn\.id, nr\.data, nAcc\.data \|\| \[\]\);/.test(PT) && PT.indexOf('markNewerHolders(conn.id') < PT.indexOf('bankFresh = explainQuiet(bankFresh, nr.data || [])') && PT.indexOf('} catch (eNA) {') > 0);

  // the REAL link route in update mode: a token made from THIS link's own access key, which never leaves the server
  var lk = new MemDB({ bank_connections: [{ id: OLDK, status: 'active', access_token: 'secret-access-old' }, { id: 'e0000000-0000-4000-8000-00000000000a', status: 'archived', access_token: 'secret-x' }] });
  authStub.authorizePlaidOperation = async function () { return { db: lk, authUserId: 'auth-user' }; };
  var LK = require(path.join(root, 'src/app/api/plaid/link/route.js'));
  plaidCalls = [];
  var r1 = await LK.POST(new Request('http://x/api/plaid/link', { method: 'POST', body: JSON.stringify({ user_id: 'u', connection_id: OLDK }) })); var b1 = await r1.json();
  var call1 = plaidCalls.filter(function (c) { return /link\/token\/create/.test(c.url); })[0];
  check('5f: Reconnect (update mode): the link token is made with the SAME link’s access key, no new products; the key is never sent back', b1.link_token === 'link-token-1' && b1.reconnect === true && call1 && call1.body.access_token === 'secret-access-old' && !call1.body.products && JSON.stringify(b1).indexOf('secret') < 0, [b1, call1 && call1.body]);
  plaidCalls = [];
  var r2 = await LK.POST(new Request('http://x/api/plaid/link', { method: 'POST', body: JSON.stringify({ user_id: 'u' }) })); var b2 = await r2.json();
  var call2 = plaidCalls.filter(function (c) { return /link\/token\/create/.test(c.url); })[0];
  check('5g: “+ Connect Bank” is unchanged: a NEW link token with transactions and 2 years of history', b2.link_token === 'link-token-1' && b2.reconnect === false && call2 && !call2.body.access_token && call2.body.products[0] === 'transactions' && call2.body.transactions.days_requested === 730, call2 && call2.body);
  var r3 = await LK.POST(new Request('http://x/api/plaid/link', { method: 'POST', body: JSON.stringify({ connection_id: 'e0000000-0000-4000-8000-00000000000a' }) }));
  var r4 = await LK.POST(new Request('http://x/api/plaid/link', { method: 'POST', body: JSON.stringify({ connection_id: 'not-a-link' }) }));
  check('5h: a removed link or a bad id is refused (404 / 400); nothing is sent to the bank', r3.status === 404 && r4.status === 400);
  check('5i: the Bank tab’s Reconnect button calls the same-link repair and syncs afterwards; it never calls the new-link exchange', /const reconnectBank = async \(conn\) =>/.test(TB) && /body: JSON\.stringify\(\{ user_id: user\?\.id \|\| 'default', connection_id: conn\.id \}\)/.test(TB) && /onSuccess: async \(\) => \{ await syncTransactions\(conn\.id\); \}/.test(TB) && /onClick=\{\(\) => reconnectBank\(c\)\}/.test(TB) && /Press “Reconnect” on this bank/.test(TB));

  console.log('\nOne link per bank: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack || e); process.exit(1); });
