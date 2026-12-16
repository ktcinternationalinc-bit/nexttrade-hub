// v55.83-ABL — Max, 3 Dec 2026: "why isn't the sync new transactions working anymore" / "fix what needs to get fixed to get this working".
// Runs the REAL /api/plaid/transactions route. The bank, the sign-in check, the database and the downstream matchers are stand-ins;
// every figure here is made up.
//   1. The sync says how many lines are NEW (it used to say "34 processed" when the bank had sent nothing new).
//   2. The sync asks the bank-link provider when the BANK last delivered, and says so: fresh / gone quiet / wants a new sign-in.
//      A problem with that question never touches the sync.
//   3. One line the database refuses no longer throws away the whole pull (seen live: one refused line froze a link for weeks).
var assert = require('assert/strict');
var path = require('path');
var fs = require('fs');
require('sucrase/register');
var FakeDb = require('./fake-supabase').FakeDb;
var root = path.resolve(__dirname, '..');
var state = { db: null, raw: [], item: null, itemThrows: false, itemCalls: 0, refuse: {} };
function stub(file, exports) { var id = require.resolve(path.join(root, file)); require.cache[id] = { id: id, filename: id, loaded: true, exports: exports }; }
stub('src/app/api/plaid/_auth.js', {
  authorizePlaidOperation: async function () { return { db: state.db, via: 'cron' }; },
  plaidJson: function (body, options) { return Response.json(body, options); },
  plaidError: function (e) { console.error(e.stack); return Response.json({ error: e.message }, { status: 500 }); },
  configuredPlaidCron: function () { return true; }, isPlaidCron: function () { return true; }
});
stub('src/lib/bank-visibility.js', { readBankJson: function (r) { return r.json(); }, projectPlaidAccountMetadata: function (x) { return x; } });
stub('src/lib/account-twins-server.js', { accountTwins: async function () {
  if (state.failedLookup) throw new Error('Incomplete bank data');
  return { acct: ['acct'] };
} });
stub('src/lib/bank-continue.js', { hubNewestForConnection: async function () { return { others: [] }; } });
stub('src/lib/wire-auto-match.js', { autoMatchSentWires: async function () { return { matched: [] }; } });
stub('src/lib/wire-vendor-auto-close.js', { autoCloseVendorWires: async function () { return { closed: [], needs_person: [] }; } });
stub('src/lib/duplicates-server.js', { autoTwinCheck: async function () { return {}; } });
stub('src/lib/private-accounts-server.js', { privateScope: async function () { return {}; }, dropPrivate: function (x) { return x; } });
stub('src/lib/expense-rules-server.js', { runRulesAndRecord: async function () { return { applied: 0 }; } });
stub('src/lib/pending-settle-server.js', { oldestPendingDate: async function () { return null; }, settlePendingLines: async function () { return {}; } });
var client = require.resolve('@supabase/supabase-js');
require.cache[client] = { id: client, filename: client, loaded: true, exports: { createClient: function () { return state.db; } } };
var route = require('../src/app/api/plaid/transactions/route');
var health = require('../src/lib/bank-sync-health');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://fixture.invalid'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
process.env.PLAID_CLIENT_ID = 'fixture'; process.env.PLAID_SECRET = 'fixture';
var REFUSAL = 'new row for relation "bank_transaction_duplicate_aliases" violates check constraint "bank_transaction_duplicate_aliases_check"';
global.fetch = async function (url) {
  if (String(url).endsWith('/item/get')) { state.itemCalls++; if (state.itemThrows) { throw new Error('the status call is down'); } return Response.json(state.item || {}); }
  if (!String(url).endsWith('/transactions/get')) { throw new Error('Unexpected external request: ' + url); }
  return Response.json({ transactions: state.raw, accounts: [{ account_id: 'acct', type: 'depository' }], total_transactions: state.raw.length });
};
function hoursAgo(h) { return new Date(Date.now() - h * 3600000).toISOString(); }
function fresh() {
  var db = new FakeDb();
  db.t.bank_connections = [{ id: 'conn', wave_business_id: 'biz', access_token: 'fixture', last_successful_posted_date: '2026-11-17' }];
  db.t.plaid_accounts = [{ connection_id: 'conn', plaid_account_id: 'acct', wave_business_id: 'biz' }];
  db.t.bank_transactions = [];
  var from = db.from;
  db.from = function (table) {
    var q = from(table);
    q.like = function (key, pattern) { q.filters.push(function (r) { return String(r[key] || '').startsWith(pattern.replace(/%$/, '')); }); return q; };
    var upsert = q.upsert;
    q.upsert = function (rows, options) {
      if (!Array.isArray(rows)) { return upsert.call(q, rows, options); }
      return { then: function (resolve, reject) { return (async function () {
        // like the real database: one refused line fails the WHOLE statement, and nothing of it is saved
        if (table === 'bank_transactions' && rows.some(function (r) { return state.refuse[r.plaid_transaction_id]; })) { return { error: { message: REFUSAL } }; }
        for (var i = 0; i < rows.length; i++) { var r = await from(table).upsert(rows[i], options); if (r.error) { return r; } }
        return { error: null };
      })().then(resolve, reject); } };
    };
    return q;
  };
  state.db = db; state.refuse = {}; state.itemThrows = false; state.itemCalls = 0;
  state.item = { item: { error: null }, status: { transactions: { last_successful_update: hoursAgo(2), last_failed_update: null } } };
  state.raw = [{ transaction_id: 't1', account_id: 'acct', date: '2026-11-18', amount: -100, pending: false, name: 'SAMPLE ONE' },
    { transaction_id: 't2', account_id: 'acct', date: '2026-11-19', amount: 55.5, pending: false, name: 'SAMPLE TWO' },
    { transaction_id: 't3', account_id: 'acct', date: '2026-11-20', amount: -20, pending: false, name: 'SAMPLE THREE' }];
  return db;
}
function call() { return route.POST(new Request('http://fixture/api', { method: 'POST', body: JSON.stringify({ connection_id: 'conn' }) })).then(function (r) { return r.json().then(function (j) { j.__status = r.status; return j; }); }); }
var pass = 0; var failN = 0;
function check(name, ok, extra) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ FAIL: ' + name + '  ' + JSON.stringify(extra === undefined ? '' : extra)); } }
function conn() { return state.db.t.bank_connections[0]; }

(async function () {
  console.log('ABL — bank sync: says what is new, says when the bank last delivered, one refused line no longer blocks a link');
  console.log(' 1 — how many lines are NEW');
  var db = fresh();
  state.failedLookup = true;
  var paused = await call();
  check('Failed duplicate lookup leaves transactions and sync date untouched', paused.__status === 503 && /import paused/.test(paused.error) && !db.t.bank_transactions.length && conn().last_successful_posted_date === '2026-11-17', paused);
  state.failedLookup = false;
  var r1 = await call();
  check('1a: a first sync of three lines: 3 processed, 3 new', r1.synced === 3 && r1.new_lines === 3 && db.t.bank_transactions.length === 3, r1);
  var r2 = await call();
  check('1b: the same three again: 3 processed, 0 new, nothing doubled', r2.synced === 3 && r2.new_lines === 0 && db.t.bank_transactions.length === 3, r2);
  state.raw.push({ transaction_id: 't4', account_id: 'acct', date: '2026-11-21', amount: -7, pending: false, name: 'SAMPLE FOUR' });
  var r3 = await call();
  check('1c: one more line from the bank: 4 processed, 1 new', r3.synced === 4 && r3.new_lines === 1 && db.t.bank_transactions.length === 4, r3);

  console.log(' 2 — when the bank last delivered');
  db = fresh();
  var f1 = await call();
  check('2a: the bank delivered two hours ago: said, not flagged, the link shows nothing', f1.bank_freshness && f1.bank_freshness.quiet === false && !!f1.bank_freshness.last_update_text && f1.bank_freshness.note === null && conn().last_sync_status === 'ok' && !conn().last_sync_error && state.itemCalls === 1, [f1.bank_freshness, conn()]);
  db = fresh(); state.item.status.transactions.last_successful_update = hoursAgo(40);
  var f2 = await call();
  check('2b: the bank has been quiet for 40 hours: the sync still succeeds and saves, and says the bank has gone quiet', f2.synced === 3 && f2.bank_freshness.quiet === true && /has not sent anything new since/.test(f2.bank_freshness.note) && /40 hours/.test(f2.bank_freshness.note), f2.bank_freshness);
  check('2c: the link keeps that sentence (status stays ok — the Hub did its part)', conn().last_sync_status === 'ok' && /has not sent anything new since/.test(conn().last_sync_error || ''), conn());
  state.item.status.transactions.last_successful_update = hoursAgo(1);
  await call();
  check('2d: once the bank delivers again the sentence is gone', conn().last_sync_status === 'ok' && !conn().last_sync_error, conn());
  db = fresh(); state.item.item.error = { error_code: 'ITEM_LOGIN_REQUIRED', error_message: 'sign in again' };
  var f3 = await call();
  check('2e: the bank wants a new sign-in: said plainly, with what to do', f3.bank_freshness.needs_login === true && /wants a new sign-in/.test(f3.bank_freshness.note) && /Re-connect this bank/.test(conn().last_sync_error || ''), [f3.bank_freshness, conn()]);
  db = fresh(); state.itemThrows = true;
  var f4 = await call();
  check('2f: the status question failing never touches the sync', f4.synced === 3 && f4.bank_freshness === null && db.t.bank_transactions.length === 3 && conn().last_sync_status === 'ok', f4);
  db = fresh(); state.item = { error_code: 'INVALID_ACCESS_TOKEN', error_message: 'x' };
  var f5 = await call();
  check('2g: an error answer to the status question is treated as no answer', f5.synced === 3 && f5.bank_freshness === null, f5.bank_freshness);

  console.log(' 3 — one refused line');
  db = fresh(); state.refuse = { t2: true };
  var d1 = await call();
  check('3a: one of three lines is refused by the database: the other two ARE saved', d1.__status === 200 && d1.synced === 2 && d1.refused === 1 && db.t.bank_transactions.length === 2 && !db.t.bank_transactions.some(function (t) { return t.plaid_transaction_id === 't2'; }), d1);
  check('3b: the refused line is named (date, amount, the database’s reason)', d1.refused_lines.length === 1 && d1.refused_lines[0].date === '2026-11-19' && Number(d1.refused_lines[0].amount) === 55.5 && /duplicate_aliases/.test(d1.refused_lines[0].reason), d1.refused_lines);
  check('3c: the continue-date is NOT moved forward, so the refused line is asked for again', conn().last_successful_posted_date === '2026-11-17', conn());
  check('3d: the link says a line was refused; the status stays ok', conn().last_sync_status === 'ok' && /1 bank line\(s\) were refused by the database/.test(conn().last_sync_error || ''), conn());
  state.refuse = {};
  var d2 = await call();
  check('3e: when the database takes it later, it comes in, the date moves on and the note clears', d2.synced === 3 && d2.refused === 0 && d2.new_lines === 1 && db.t.bank_transactions.length === 3 && conn().last_successful_posted_date === '2026-11-20' && !conn().last_sync_error, [d2.new_lines, conn()]);
  db = fresh(); state.refuse = { t1: true, t2: true, t3: true };
  var d3 = await call();
  check('3f: every line refused: the sync fails with the database’s reason, as before; nothing saved, date not moved', d3.__status === 500 && /duplicate_aliases/.test(d3.error) && db.t.bank_transactions.length === 0 && conn().last_successful_posted_date === '2026-11-17', d3);
  db = fresh();
  var d4 = await call();
  check('3g: nothing refused: exactly as before (one statement, all saved, date moved)', d4.synced === 3 && d4.refused === 0 && conn().last_successful_posted_date === '2026-11-20', d4);

  console.log(' 4 — the pure helper');
  var now = new Date('2026-12-03T11:00:00Z');
  var h1 = health.bankFreshness({ last_update: '2026-12-02T00:01:00Z' }, now);
  check('4a: 35 hours is not yet "quiet"; 36.1 is', h1.quiet === false && h1.hours_since === 35 && health.bankFreshness({ last_update: '2026-12-01T22:50:00Z' }, now).quiet === true, h1);
  check('4b: the time is told in Eastern time', /Tue, Dec 1, 7:01 PM ET/.test(h1.last_update_text.replace(/ /g, ' ')), h1.last_update_text);
  var h2 = health.bankFreshness({}, now);
  check('4c: no delivery time known: nothing claimed', h2.last_update === null && h2.quiet === false && h2.note === null, h2);
  var h3 = health.bankFreshness({ last_update: '2026-12-03T10:00:00Z', item_error: 'SOMETHING_ELSE', item_error_message: 'm' }, now);
  check('4d: another link problem is reported as it is, without telling anyone to sign in', h3.needs_login === false && /reports a problem \(SOMETHING_ELSE: m\)/.test(h3.note), h3);

  console.log(' 5 — the screen and the code');
  var BT = fs.readFileSync(path.join(root, 'src/components/BankTab.jsx'), 'utf8');
  var RT = fs.readFileSync(path.join(root, 'src/app/api/plaid/transactions/route.js'), 'utf8');
  check('5a: the sync message says what is new and when the bank last delivered', BT.indexOf("' Nothing new from the bank — every line it sent was already on the Hub.'") > 0 && BT.indexOf("' The bank last delivered: ' + bfresh.last_update_text") > 0 && BT.indexOf("data.refused + ' line(s) were refused by the database and left out ('") > 0);
  check('5b: the bank’s card shows the note after a sync that worked', BT.indexOf("c.last_sync_status === 'ok' && c.last_sync_error && !(syncConn === c.id && (error || syncing))") > 0);
  check('5c: the status question sits inside its own try (fail-soft) and sends only the link’s own token to the provider', /try \{\s*var igRes = await fetch\(base \+ '\/item\/get'/.test(RT) && RT.indexOf('} catch (eIG) { bankFresh = null; }') > 0);
  var added = RT.split('\n').filter(function (l) { return /ABL/.test(l) || /bankFresh|refused|newLines|haveIds|savedOne|igRes|igT|igE|linkNote|refusedNote|freshNote/.test(l); }).join('\n');
  check('5d: the added route code is var + concat (no let / const / arrow / template / ?.)', !/\blet\b|\bconst\b|=>|`|\?\./.test(added), added.match(/\blet\b|\bconst\b|=>|`|\?\./));
  var WN = fs.readFileSync(path.join(root, 'src/components/WhatsNewWidget.jsx'), 'utf8'); var PG = fs.readFileSync(path.join(root, 'src/app/page.jsx'), 'utf8');
  var badge = PG.includes('{BUILD_HISTORY[0].version}') ? WN.split('export const BUILD_HISTORY = [')[1].match(/version: 'v55\.83-([A-Z]+)/)[1] : null;
  check('5e: badge (this build or a later one) and What’s New carry this build', (badge ? badge.length > 3 || (badge.length === 3 && badge >= 'ABL') : badgeAtOrAfter(PG, 'ABL')) && WN.indexOf("version: 'v55.83-ABL'") > 0 && WN.indexOf("version: 'v55.83-ABL'") < WN.indexOf("version: 'v55.83-ABK'"));

  console.log('\nABL bank sync fixes: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack || e); process.exit(1); });

// runner-clean realign: build letters run past Z (AA … ACM) — compare letters by length first, then alphabet, so a later build always counts as "or later"
function badgeAtOrAfter(pageSrc, min) { var re = />v55\.83-([A-Z]+)<\/span>/g, m; while ((m = re.exec(pageSrc))) { var l = m[1]; if (l.length > min.length || (l.length === min.length && l >= min)) return true; } return false; }
