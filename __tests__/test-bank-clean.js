// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// Bank screen clean-up — Max, 5 Dec 2026: "fix this spaghetti mess in the banking section ... sharp and professional looking ... I don't
// know how to sync anything ... those messages that are on top ... remove, duplicate, keep, remove ... Put it under one heading and
// consolidate it where I can drill down". GM the same day: "Behind 26 days" reads as out of sync — the account warning must be about the
// LINK, not about how old the account's last line is.
// The REAL BankTab is rendered (react-dom/server) with FAKE seeded data (no live data, no network): header with "Sync all banks", one
// grey sync line, the bank cards, ONE closed Housekeeping heading holding every duplicate / removed / old-link topic with its count, four
// black totals tiles, a black filter row and a ledger table. Also: the RTM_BOOKS view, the account link tag helper, the default (light)
// duplicate panel other screens use, and the gates / request bodies that must not change.
// Optional: BANK_CLEAN_PREVIEW=<file.html> writes a static preview of the screen (collapsed + expanded) for Max.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder';
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
function R(f) { return fs.readFileSync(path.join(root, f), 'utf8').split('\r\n').join('\n'); }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }

var KTC = 'KTC_BOOKS'; var RTM = 'RTM_BOOKS';
var NOW = Date.now();
var dayAgo = function (n) { return new Date(NOW - n * 86400000).toISOString().substring(0, 10); };
var CHASE = 'c1000000-0000-4000-8000-000000000001'; var MT = 'c2000000-0000-4000-8000-000000000002'; var RTMC = 'c3000000-0000-4000-8000-000000000003';
var lastPull = new Date(NOW - 60000).toISOString();

// ── FAKE seeded data (invented names and numbers) ──────────────────────────────────────────────────────────────────────────────────
function seedData() {
  var conns = [
    { id: CHASE, institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: KTC, created_at: '2026-12-02T15:00:00Z', last_synced: lastPull, last_sync_status: 'ok', last_sync_error: null, last_successful_posted_date: dayAgo(1), last_successful_plaid_sync_at: lastPull },
    { id: MT, institution_id: 'ins_27', institution_name: 'M&T Bank', status: 'active', wave_business_id: KTC, created_at: '2026-11-07T10:00:00Z', last_synced: lastPull, last_sync_status: 'ok', last_sync_error: 'The bank has not sent anything new to this link since Tue Dec 1.', last_successful_posted_date: '2026-12-01', last_successful_plaid_sync_at: lastPull },
    { id: RTMC, institution_id: 'ins_9', institution_name: 'Sample Bank', status: 'active', wave_business_id: RTM, created_at: '2026-10-01T10:00:00Z', last_synced: lastPull, last_sync_status: 'ok', last_sync_error: null, last_successful_posted_date: dayAgo(2), last_successful_plaid_sync_at: lastPull }];
  var accts = ['3774', '3932', '6337', '6338', '6353'].map(function (m) { return { connection_id: CHASE, plaid_account_id: 'ch' + m, mask: m, name: m === '6353' ? 'CHASE SAVINGS' : 'CHASE CHECKING', type: 'depository', wave_business_id: KTC, excluded_wave_business_id: null }; });
  accts.push({ connection_id: MT, plaid_account_id: 'mt8303', mask: '8303', name: 'M&T BUSINESS CHECKING', wave_business_id: KTC, excluded_wave_business_id: null });
  accts.push({ connection_id: RTMC, plaid_account_id: 'rt9909', mask: '9909', name: 'RTM OPERATING', wave_business_id: RTM, excluded_wave_business_id: null });
  var n = 0;
  function tx(conn, acct, co, d, amt, name, extra) { n++; return Object.assign({ id: 't' + String(n).padStart(4, '0'), connection_id: conn, account_id: acct, wave_business_id: co, date: d, posted_date: d, amount: amt, name: name, category: null, pending: false, review_status: 'unreviewed', matched_invoice_id: null }, extra || {}); }
  var t = [
    tx(CHASE, 'ch3774', KTC, dayAgo(1), -18450.00, 'DEPOSIT SAMPLE PAPER CO INV 1001', { matched_invoice_id: 'inv1', category: 'Customer payment' }),
    tx(CHASE, 'ch3774', KTC, dayAgo(1), 2350.00, 'WIRE OUT EXAMPLE FREIGHT LLC', { category: 'Freight' }),
    tx(CHASE, 'ch3932', KTC, dayAgo(2), 129.99, 'CARD PURCHASE OFFICE SUPPLY STORE', { category: 'Office' }),
    tx(CHASE, 'ch3932', KTC, dayAgo(2), -7200.00, 'ACH CREDIT DEMO TRADING INC', {}),
    tx(CHASE, 'ch6338', KTC, dayAgo(3), 45.00, 'MONTHLY SERVICE FEE', { category: 'Bank fees' }),
    tx(CHASE, 'ch6338', KTC, dayAgo(3), 15000.00, 'TRANSFER TO SAVINGS ··6353', { category: 'Transfer' }),
    tx(CHASE, 'ch6353', KTC, dayAgo(3), -15000.00, 'TRANSFER FROM CHECKING ··6338', { category: 'Transfer' }),
    tx(CHASE, 'ch6337', KTC, '2026-11-09', 310.40, 'UTILITY COMPANY AUTOPAY', { category: 'Utilities' }),
    tx(CHASE, 'ch3774', KTC, dayAgo(0), 980.00, 'CARD PURCHASE TRUCK PARTS', { pending: true }),
    tx(CHASE, 'ch3774', KTC, dayAgo(4), -5400.00, 'DEPOSIT EXAMPLE CUSTOMER LTD', { matched_invoice_id: 'inv2', category: 'Customer payment' }),
    tx(CHASE, 'ch3774', KTC, dayAgo(5), 1200.00, 'WAREHOUSE RENT SAMPLE PROPERTIES', { category: 'Rent' }),
    tx(MT, 'mt8303', KTC, '2026-12-01', -2500.00, 'MOBILE DEPOSIT', {}),
    tx(MT, 'mt8303', KTC, '2026-11-28', 75.25, 'CHECK 1042', { category: 'Supplies' }),
    tx(CHASE, 'ch3932', KTC, dayAgo(6), 640.00, 'INSURANCE PREMIUM SAMPLE MUTUAL', { category: 'Insurance' }),
    tx(CHASE, 'ch6338', KTC, dayAgo(7), -12500.00, 'WIRE IN SAMPLE IMPORTS SA', { matched_invoice_id: 'inv3', category: 'Customer payment' }),
    tx(RTMC, 'rt9909', RTM, dayAgo(2), -3000.00, 'RTM FUNDING DEPOSIT', {}),
    tx(RTMC, 'rt9909', RTM, dayAgo(3), 410.00, 'RTM VENDOR PAYMENT', { category: 'Vendor' })];
  var invoices = [{ id: 'inv1', customer: 'Sample Paper Co', invoice_number: 'S-1001' }, { id: 'inv2', customer: 'Example Customer Ltd', invoice_number: 'S-1002' }, { id: 'inv3', customer: 'Sample Imports SA', invoice_number: 'S-1003' }];
  var registry = [{ wave_business_id: KTC, label: 'KTC', is_production: true, writes_enabled: true }, { wave_business_id: RTM, label: 'RTM', is_production: true, writes_enabled: true }];
  return { conns: conns, accts: accts, txns: t, invoices: invoices, registry: registry };
}
function dupData() {
  var groups = [];
  for (var i = 0; i < 10; i++) {
    var d = dayAgo(10 + i); var amt = 100 + i * 37.5;
    groups.push({ kind: 'same_line', label: 'Same bank line', amount: amt, direction: i % 2 ? 'in' : 'out', currency: 'USD', suggest_keep_id: 'k' + i,
      why: ['Same account, same day and same amount, brought in through two connections.'],
      rows: [{ id: 'k' + i, date: d, description: 'SAMPLE VENDOR ' + (i + 1), account: 'CHASE ··3774', bank: 'Chase', source: 'Plaid', review_status: 'categorized', category: 'Supplies' },
        { id: 'd' + i, date: d, description: 'SAMPLE VENDOR ' + (i + 1), account: 'CHASE ··3774', bank: 'Chase', source: 'Plaid', review_status: 'unreviewed', link_archived: true }] });
  }
  return {
    scan: { ok: true, stats: { scanned: 4210, recurring: 37, transfer_sides: 12 }, group_count: 10, groups: groups, parked_count: 0, installed: true },
    removed: { ok: true, removed: [
      { seq: 1, id: 'r1', date: dayAgo(20), amount: 220, direction: 'out', account: 'CHASE ··3932', description: 'SAMPLE SUPPLIER', removed_at: dayAgo(3), removed_by: 'Office', reason: 'Same bank line, brought in twice' },
      { seq: 2, id: 'r2', date: dayAgo(21), amount: 1450, direction: 'in', account: 'CHASE ··3774', description: 'DEMO CUSTOMER PAYMENT', removed_at: dayAgo(3), removed_by: 'Office', reason: 'Same bank line, brought in twice' },
      { seq: 3, id: 'r3', date: dayAgo(22), amount: 35, direction: 'out', account: 'M&T ··8303', description: 'SERVICE CHARGE', removed_at: dayAgo(2), removed_by: 'Office', reason: 'Marked duplicate earlier in Bank Review' }], restored: [] },
    pic: { groups: [{ key: 'chase|KTC', institution_name: 'Chase', company: KTC, live_duplicates: 1, pending_moves: 0, keeper_id: CHASE, keeper_syncing: true, keeper_last_synced: lastPull,
      links: [{ id: CHASE, keeper: true, live: true, created_at: '2026-12-02T15:00:00Z', masks: ['3774', '3932', '6337', '6338', '6353'], lines: 15, copies: 0, kept: 15, matched: 3, categorised: 10, plain: 2, newest: dayAgo(0), verdict: 'keep', movable: 0, twins: 0 },
        { id: 'c9', keeper: false, live: true, created_at: '2026-11-17T10:00:00Z', masks: ['3774', '3932', '6337', '6338', '6353'], lines: 12, copies: 12, kept: 0, matched: 0, categorised: 0, plain: 0, newest: '2026-11-30', verdict: 'remove', movable: 0, twins: 0 }] }] },
  };
}

// ── stubs + the real screen ───────────────────────────────────────────────────────────────────────────────────────────────────────
var React = require(path.join(root, 'node_modules/react')); var RS = require(path.join(root, 'node_modules/react-dom/server'));
global.React = React;
stub('@supabase/supabase-js', { createClient: function () { return { from: function () { return { select: function () { return this; }, range: function () { return Promise.resolve({ data: [] }); } }; }, auth: {} }; } });
stub(path.join(root, 'src/lib/use-bank-visibility.js'), { useBankVisibility: function () { return { canViewBankBalances: true }; }, refreshBankVisibility: function () {} });
var activeCompany = KTC;
global.window = global.window || { localStorage: { getItem: function () { return activeCompany; }, setItem: function () {} }, addEventListener: function () {}, removeEventListener: function () {}, fetch: function () { return Promise.resolve({ json: function () { return {}; } }); }, dispatchEvent: function () {} };
var BT = require(path.join(root, 'src/components/BankTab.jsx')).default;
var DP = require(path.join(root, 'src/components/DuplicateCheckPanel.jsx')).default;
var OL = require(path.join(root, 'src/lib/bank-one-link.js'));

// BankTab's own states, in source order (names read from the source, so the seeds follow the code)
var TB = R('src/components/BankTab.jsx');
var stateNames = []; var reS = /const \[(\w+),\s*set\w+\]\s*=\s*useState\(/g; var mS;
var body0 = TB.indexOf('export default function BankTab'); var reBody = TB.substring(body0);
while ((mS = reS.exec(reBody))) { stateNames.push(mS[1]); }

function render(opts) {
  var D = seedData(); var X = dupData(); opts = opts || {};
  activeCompany = opts.company || KTC;
  // the screen's query already asks for this company's lines only (eq wave_business_id), so the seed does the same
  var seeds = { importOpen: !!opts.importOpen, allConnections: D.conns, allAccounts: D.accts, transactions: D.txns.filter(function (t) { return t.wave_business_id === activeCompany; }), invoices: D.invoices, bizRegistry: D.registry, siloSel: activeCompany,
    plaidEnv: opts.plaidEnv || 'production', plaidStatus: { env: opts.plaidEnv || 'production', hasKeys: true },
    dupInfo: { loaded: true, groups: 10, pairsOnly: true, parked: 0, removed: 3 }, linkDupInfo: { banks: 1, needs: 1, error: null },
    hkOpen: !!opts.open, hkTopic: opts.open ? { dup_lines: true, removed_lines: true, dup_links: true, old_lines: true, import: false, backfill: true } : {} };
  var real = React.useState; var bankIdx = 0; var dpNull = 0; var lcNull = 0;
  React.useState = function (init) {
    var caller = String(new Error().stack.split('\n')[2] || '');
    if (/BankTab/.test(caller)) {
      var nm = stateNames[bankIdx++];
      if (nm && Object.prototype.hasOwnProperty.call(seeds, nm)) { return real(seeds[nm]); }
    } else if (/DuplicateCheckPanel/.test(caller) && init === null) {
      dpNull++; if (dpNull === 1) { return real(X.scan); } if (dpNull === 2) { return real(X.removed); }
    } else if (/BankLinkCleanup/.test(caller) && init === null) {
      lcNull++; if (lcNull === 1) { return real(X.pic); }
    } else if (/BankLinkCleanup/.test(caller) && opts.open && init && typeof init === 'object' && Object.keys(init).length === 0 && !Array.isArray(init)) {
      return real({ 'chase|KTC': true }); // open the bank line inside "Duplicate bank links" for the expanded preview
    }
    return real(init);
  };
  var html = '';
  try { html = RS.renderToStaticMarkup(React.createElement(BT, { user: { id: 'u' }, supabase: { from: function () { return {}; } }, modulePerms: opts.perms || { 'bank.connections': true, 'bank.view_all_accounts': true }, userProfile: { id: 'u', role: opts.role || 'super_admin' }, onGoToBankReview: function () {} })); }
  catch (e) { html = 'CRASH ' + (e && e.stack || e); }
  React.useState = real;
  return html;
}
// the element that starts at `at` (an index of '<div ...'), with its closing tag
function elementAt(html, at) {
  var tag = /^<(\w+)/.exec(html.substring(at))[1]; var re = new RegExp('<' + tag + '\\b|</' + tag + '>', 'g'); re.lastIndex = at; var depth = 0; var m;
  while ((m = re.exec(html))) { if (m[0].charAt(1) === '/') { depth--; if (depth === 0) { return html.substring(at, m.index + m[0].length); } } else { depth++; } }
  return html.substring(at);
}
function withoutBlock(html, marker) { var i = html.indexOf(marker); if (i < 0) { return html; } var at = html.lastIndexOf('<', i); var el = elementAt(html, at); return html.replace(el, ''); }
function block(html, marker) { var i = html.indexOf(marker); if (i < 0) { return ''; } return elementAt(html, html.lastIndexOf('<', i)); }
// what a person sees: closed <details> show only their summary; display:none parts show nothing; tags and attributes are not text
function visibleText(html) {
  var out = html; var guard = 0;
  while (/<details(?![^>]*\bopen\b)[^>]*>/.test(out) && guard++ < 500) {
    var i = out.search(/<details(?![^>]*\bopen\b)[^>]*>/); var el = elementAt(out, i);
    var sm = /<summary[^>]*>[^]*?<\/summary>/.exec(el); out = out.replace(el, sm ? sm[0] : '');
  }
  guard = 0;
  while (/<div[^>]*style="[^"]*display:none[^"]*"[^>]*>/.test(out) && guard++ < 500) { var j = out.search(/<div[^>]*style="[^"]*display:none[^"]*"[^>]*>/); out = out.replace(elementAt(out, j), ''); }
  return out.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
}

console.log('Bank screen clean-up (Max 5 Dec): one look, Sync all banks, everything else under Housekeeping');
var html = render({});
check('1: the real Bank screen renders with fake seeded data', html.indexOf('CRASH') !== 0 && /data-testid="bank-screen"/.test(html), html.substring(0, 900));
// header
var head = html.substring(0, html.indexOf('data-testid="bank-sign-ins"'));
check('2: header — "Bank" title, the Company picker, a gold "Sync all banks" and "+ Connect bank"', />Bank<\/h2>/.test(head) && />Company<\/label>/.test(head) && /Sync all banks<\/button>/.test(head) && /\+ Connect bank\s*<\/button>/.test(head) && /background:#f5b800[^"]*"[^>]*>Sync all banks/.test(head), head.substring(0, 1200));
check('2b: the header offers Import transactions next to Connect bank', /\+ Connect bank[\s\S]*?>Import transactions<\/button>/.test(head));
check('2c: one multi-file transaction picker opens from the header', (render({ importOpen: true }).match(/type="file" multiple=""/g) || []).length === 1);
check('3: one grey line says how syncing works, with the newest pull of this company\'s live links ("today …")', /The Hub pulls new bank lines by itself every 2 hours\. Last pull: <b[^>]*>today \d{1,2}:\d{2}\s?[AP]M ET<\/b>\. Press Sync all banks to pull now\./.test(html), (/The Hub pulls[^]{0,200}/.exec(html) || [''])[0]);
// nothing about duplicates outside Housekeeping
var outside = visibleText(withoutBlock(html, 'data-testid="bank-housekeeping"'));
var badWords = outside.match(/[^.]{0,60}\b(duplicate|duplicates|remove|removed|keep)\b[^.]{0,40}/ig) || [];
check('4: with Housekeeping closed, nothing on the screen outside it says duplicate / remove / removed / keep', badWords.length === 0, badWords);
check('4b: and none of the old top messages: no "Check for duplicates" box, no "Duplicate bank links" box, no "Unassigned Bank Data" box outside Housekeeping',
  !/Check for duplicates|🧹 Duplicate bank links|Unassigned Bank Data|Details: lines from older links/.test(withoutBlock(html, 'data-testid="bank-housekeeping"')));
// Housekeeping
var hk = block(html, 'data-testid="bank-housekeeping"');
check('5: ONE Housekeeping heading, closed, with the count of what needs a person (10 duplicate pairs + 1 duplicate link = 11)', />Housekeeping<\/span>/.test(hk) && /11 need a look/.test(hk) && /aria-expanded="false"/.test(hk.substring(0, 400)), hk.substring(0, 600));
var topics = visibleText(render({ open: true }).match(/data-testid="bank-housekeeping"[^]*/)[0]);
check('6: open, it lists one line per topic with its count', /Duplicate bank lines \(10 pairs\)/.test(topics) && /Removed lines — can be restored \(3\)/.test(topics) && /Duplicate bank links \(1\)/.test(topics) && /Import a bank statement \(PDF or CSV\)/.test(topics) && /Re-pull older history/.test(topics), topics.substring(0, 900));
var hkOpen = block(render({ open: true }), 'data-testid="bank-housekeeping"');
check('6b: inside, the duplicate pairs keep their Keep / Remove buttons, the batch and the removed list keeps Restore (the black look)', /Keep this one instead/.test(hkOpen) && /and keep the one marked KEEP/.test(hkOpen) && /Remove the extra copy in all 10…/.test(hkOpen) && (hkOpen.match(/↩ Restore/g) || []).length === 3 && /Not duplicates — leave both/.test(hkOpen) && !/background:#ffffff/.test(hkOpen));
check('6c: inside, the duplicate bank links panel keeps its Remove button for the live duplicate', /🗑 Remove this duplicate link/.test(hkOpen) && /data-testid="bank-link-cleanup"/.test(hkOpen));
check('7: the green "Production mode" banner is gone in production (normal needs no message)', !/Production mode/.test(html) && !/Sandbox mode/.test(html));
var sand = render({ plaidEnv: 'sandbox' });
check('7b: a real Plaid problem (sandbox) still shows — as a Housekeeping topic that needs a look', /Bank connection service is in test mode/.test(block(sand, 'data-testid="bank-housekeeping"')) && /12 need a look/.test(sand));
check('8: SiloBanner hidden for a normal production company with writes on', !/Current Accounting Silo/.test(html));
// totals, filters, table
var tiles = block(html, 'data-testid="bank-totals"');
check('9: totals — Money in · Money out · Matched · Unmatched as four black tiles in one row', /Money in[^]*Money out[^]*Matched[^]*Unmatched/.test(tiles) && (tiles.match(/background:#0b0d10/g) || []).length === 4 && /display:flex|class="flex/.test(tiles));
var filt = block(html, 'id="bank-transaction-filters"');
check('10: black filter row — account, dates, visibility, tabs All / Unmatched / Matched', /background:#0b0d10/.test(filt) && /All accounts/.test(filt) && /All dates/.test(filt) && /Visibility:/.test(filt) && /All \(\d+\)/.test(filt) && /Unmatched \(\d+\)/.test(filt) && /Matched \(\d+\)/.test(filt));
var table = block(html, 'data-testid="bank-ledger"');
var rows = (table.match(/<tr>/g) || []).length - 1;
check('11: the lines are a ledger table — Date | Description | Category | Account | Amount | Status, one row per line', /<table/.test(table) && />Date<\/th>[^]*>Description<\/th>[^]*>Category<\/th>[^]*>Account<\/th>[^]*>Amount<\/th>[^]*>Status<\/th>/.test(table) && rows === 15, rows);
check('11b: amounts right aligned, green in / red out; matched → customer; Match in Bank Review; PENDING tag', /color:#3ddc97;[^"]*text-align:right[^>]*>\+\$18,450\.00/.test(table) && /color:#ff5d5d;[^"]*text-align:right[^>]*>-\$2,350\.00/.test(table) && /Matched → Sample Paper Co/.test(table) && /unmatch in Bank Review →/.test(table) && /Match in Bank Review →/.test(table) && />PENDING</.test(table) && /Chase ··3774/.test(table));
check('12: none of the old light classes (bg-white rounded-xl, bg-*-50, bg-*-100) in the Bank screen', !/bg-white|bg-(amber|green|red|blue|slate|emerald)-(50|100)\b|rounded-xl|rounded-2xl/.test(html), (html.match(/bg-white|bg-(amber|green|red|blue|slate|emerald)-(50|100)\b|rounded-xl|rounded-2xl/g) || []).slice(0, 8));
// account rows: the warning is about the LINK
// CHANGED ON PURPOSE 23 Dec (AIV): the account is one row with its own columns; the last line stands under "Last line"
var q = [block(html, 'data-account-row="6337"')];
check('13: a quiet account (··6337, last line 9 Nov, link pulled today) shows its last line in plain grey and NO warning tag', /CHASE CHECKING/.test(q[0]) && />··6337</.test(q[0]) && />2026-11-09</.test(q[0]) && !/data-link-tag/.test(q[0]) && !/Behind \d+ days/.test(html), q && q[0].substring(0, 600));
var mt = [block(html, 'data-account-row="8303"')];
check('13b: an account whose LINK the bank stopped sending to shows an amber tag that says so', !!mt && /data-link-tag="amber"[^>]*>Bank not sending since /.test(mt[0]), mt && mt[0].substring(0, 600));
var tg = OL.accountLinkTag;
check('13c: helper — fine link: none; pull 3 days old: amber; failed pull: red; sign-in needed: red; quiet bank: amber; manual / archived: none',
  tg({ status: 'active', last_sync_status: 'ok', last_successful_plaid_sync_at: new Date(NOW - 3600000).toISOString() }, { now: NOW }) === null
  && tg({ status: 'active', last_sync_status: 'ok', last_successful_plaid_sync_at: new Date(NOW - 3 * 86400000).toISOString() }, { now: NOW }).tone === 'amber'
  && tg({ status: 'active', last_sync_status: 'error', last_sync_error: 'Backfill window too large' }, { now: NOW }).tone === 'red'
  && tg({ status: 'active', last_sync_status: 'error', last_sync_error: 'ITEM_LOGIN_REQUIRED' }, { now: NOW }).text === 'Bank needs a new sign-in'
  && tg({ status: 'active', last_sync_status: 'ok', last_sync_error: 'The bank has not sent anything new to this link since Tue Dec 1.', last_successful_plaid_sync_at: new Date(NOW).toISOString() }, { now: NOW, linkNewest: '2026-12-01' }).text === 'Bank not sending since 2026-12-01'
  && tg({ status: 'manual' }, { now: NOW }) === null && tg({ status: 'archived', last_sync_status: 'error' }, { now: NOW }) === null);
check('13d: the account row no longer computes "Behind N days" from the line date; the card keeps its newest-line date', !/'Behind ' \+/.test(TB) && /accountLinkTag\(c, /.test(TB) && /\{newestD \|\| 'no lines yet'\}/.test(TB) && /Newest line: <b/.test(TB));
// RTM view
var rtm = render({ company: RTM });
check('14: the RTM_BOOKS view still renders: RTM accounts, no duplicate-lines check (hidden for RTM as before), no SiloBanner', rtm.indexOf('CRASH') !== 0 && /RTM bank accounts/.test(rtm) && /RTM OPERATING/.test(rtm) && !/Duplicate bank lines/.test(rtm) && !/Current Accounting Silo/.test(rtm) && /1 needs a look/.test(rtm) && /RTM FUNDING DEPOSIT/.test(rtm), rtm.substring(0, 400));
// gates and requests that must not change
check('15: Sync all = the same sync request for each live card of this company, one after another; the request body is unchanged',
  /const syncTargets = bankOnly \? extraLinks\.filter\(isLive\) : activeCards\.map\(function \(card\) \{ return card\.primary; \}\)\.filter\(function \(c\) \{ return c && isLive\(c\) && !supersededConnIds\[c\.id\]/.test(TB) && /const r = await syncTransactions\(c\.id, 0, false, true\);/.test(TB) && /const body = \{ connection_id: connId \};/.test(TB) && /for \(let i = 0; i < targets\.length; i\+\+\)/.test(TB));
check('16: permission gates kept — links (canManageLinks), statement import (super admin or bank.connections), re-pull (canViewAllAccounts), other companies (canViewAllAccounts), private (super admin)',
  /\{canManageLinks && renderTopic\('dup_links'/.test(TB) && /const canImportStatement = isSuperAdmin \|\| !!\(modulePerms && modulePerms\['bank\.connections'\] === true\)/.test(TB) && /canUse=\{canImportStatement\}/.test(TB) && /\{canViewAllAccounts && \(\s*<button onClick=\{\(\) => \{ var s = backfillStartDate\(\)/.test(TB) && /activeBiz !== 'RTM_BOOKS' && canViewAllAccounts && otherSilo\.length > 0/.test(TB) && /\{isSuperAdmin && <button type="button" onClick=\{function \(\) \{ togglePrivate\(a\); \}\}/.test(TB) && /\{siloSel !== 'RTM_BOOKS' && <DuplicateCheckPanel /.test(TB));
var staff = render({ role: 'staff', perms: {} });
check('16b: someone without bank.connections sees no Duplicate bank links topic, no statement import, no Manage', staff.indexOf('CRASH') !== 0 && !/Duplicate bank links/.test(staff) && !/Import a bank statement|Import transactions/.test(staff) && !/>Manage</.test(staff));
// other screens keep the light duplicate panel
var light = RS.renderToStaticMarkup(React.createElement(DP, { userProfile: { id: 'u' } }));
check('17: the duplicate panel on All Transactions / Expense rules is unchanged (light, its own "Check for duplicates" button)', /🔍 Check for duplicates/.test(light) && /background:#ffffff;color:#0f172a/.test(light) && !/Housekeeping/.test(light));

// ── the static preview for Max (fake data) ───────────────────────────────────────────────────────────────────────────────────────
if (process.env.BANK_CLEAN_PREVIEW) {
  var css = 'body{margin:0;background:#000;color:#fff;font-family:Inter,system-ui,sans-serif}.wrap{max-width:1180px;margin:0 auto;padding:24px}h1.pv{font:800 13px Inter,system-ui,sans-serif;color:#8b97a6;text-transform:uppercase;letter-spacing:.08em;margin:28px 0 10px}'
    + 'button{font-family:inherit}select,input{font-family:inherit}.flex{display:flex}.block{display:block}.grid{display:grid}.grid-cols-1{grid-template-columns:1fr}@media(min-width:768px){.md\\:grid-cols-2{grid-template-columns:1fr 1fr}}'
    + '.items-center{align-items:center}.items-start{align-items:flex-start}.justify-between{justify-content:space-between}.justify-center{justify-content:center}.justify-end{justify-content:flex-end}.flex-wrap{flex-wrap:wrap}.flex-1{flex:1}'
    + '.gap-1{gap:4px}.gap-2{gap:8px}.gap-3{gap:12px}.gap-4{gap:16px}.space-y-2>*+*{margin-top:8px}.space-y-3>*+*{margin-top:12px}'
    + '.mt-0\\.5{margin-top:2px}.mt-1{margin-top:4px}.mt-2{margin-top:8px}.mt-3{margin-top:12px}.mb-1{margin-bottom:4px}.mb-2{margin-bottom:8px}.mb-3{margin-bottom:12px}.ml-2{margin-left:8px}'
    + '.p-2{padding:8px}.p-3{padding:12px}.p-4{padding:16px}.px-2{padding-left:8px;padding-right:8px}.px-3{padding-left:12px;padding-right:12px}.px-4{padding-left:16px;padding-right:16px}.py-0\\.5{padding-top:2px;padding-bottom:2px}.py-1{padding-top:4px;padding-bottom:4px}.py-1\\.5{padding-top:6px;padding-bottom:6px}.py-2{padding-top:8px;padding-bottom:8px}.pt-3{padding-top:12px}'
    + '.text-xs{font-size:12px}.text-sm{font-size:14px}.text-base{font-size:16px}.text-xl{font-size:20px}.text-\\[10px\\]{font-size:10px}.text-\\[11px\\]{font-size:11px}.text-\\[12px\\]{font-size:12px}.text-\\[13px\\]{font-size:13px}'
    + '.font-bold{font-weight:700}.font-extrabold{font-weight:800}.font-semibold{font-weight:600}.tabular-nums{font-variant-numeric:tabular-nums}.w-full{width:100%}.text-center{text-align:center}.text-left{text-align:left}.cursor-pointer{cursor:pointer}';
  var page = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bank screen — preview (fake data)</title><style>' + css + '</style></head><body><div class="wrap">'
    + '<div style="font:700 12px Inter,system-ui,sans-serif;color:#8b97a6;border:1px solid #303a46;padding:8px 10px;border-radius:2px">PREVIEW for Max, 5 Dec — the new Bank screen, drawn by the real screen code with MADE-UP data (no real customers or amounts). Buttons do nothing here.</div>'
    + '<h1 class="pv">1 · As it opens (Housekeeping closed)</h1>' + render({}) + '<h1 class="pv">2 · Housekeeping opened (each topic opened)</h1>' + render({ open: true }) + '</div></body></html>';
  fs.writeFileSync(process.env.BANK_CLEAN_PREVIEW, page);
  console.log('  preview written: ' + process.env.BANK_CLEAN_PREVIEW);
}

console.log('\nBank clean: ' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
