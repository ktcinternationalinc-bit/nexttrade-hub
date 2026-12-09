// Audit coverage (Max 9 Dec 2026: "does it keep track of anything that's entered ... What doesn't it keep track of, the audit?").
// PROVES (pure functions + the REAL /api/audit/event route + the REAL browser audit helpers on an in-memory stand-in; no network,
// no live data, no SQL run; all names made up):
//   1. browser audit helpers: audit lines name the HUB PERSON — the main screen passes the sign-in id, which the database refused
//      (audit_log.changed_by references users.id) for everyone whose sign-in id is not their Hub id; now mapped once, everywhere;
//      auditWrite / auditWriteMany write the same line dbInsert / dbUpdate / dbDelete write (non-uuid ids kept in _record_ref);
//      a refused audit line never undoes or blocks the work; dbUpdate / dbDelete now report a refused line instead of hiding it;
//   2. downloads / exports / prints: ONE recorder for the whole Hub (link with a download name clicked from code or by hand,
//      SheetJS writeFile, window.print / Ctrl+P) — the download / print still happens, a failed record never breaks it, the same
//      file twice in 3 s is recorded once, a plain link is not a download;
//   3. /api/audit/event: no sign-in → refused; WHO comes from the verified sign-in (never the body); one hub_audit_log line;
//      unknown kinds refused; Team activity shows "Downloaded <file> (<screen>)" / "Printed (<screen>)";
//   4. every screen / route that wrote with no audit line now writes one (static checks on the real files);
//   5. the SQL trigger file is add-only, NOT run, keeps HR complaints / payroll / sign-in logs out, masks money, hides secrets.
var fs = require('fs');
var path = require('path');
var Module = require('module');
var ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'node_modules/sucrase/register'));

var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

var HUB_ID = '50000000-0000-4000-8000-000000000001';
var SIGN_IN_ID = '60000000-0000-4000-8000-000000000001';
var ROW_ID = '70000000-0000-4000-8000-000000000001';

// ---------- in-memory stand-in for the Supabase client ----------
var ops; var refuseAudit = false; var oldRow = { id: ROW_ID, category: 'old', created_at: '2026-01-01T00:00:00Z' };
function builder(table) {
  var st = { table: table, op: 'select', payload: null };
  var b = {
    select: function () { return b; }, eq: function () { return b; }, in: function () { return b; }, is: function () { return b; },
    order: function () { return b; }, limit: function () { return b; }, maybeSingle: function () { return b; }, single: function () { return b; },
    insert: function (p) { st.op = 'insert'; st.payload = p; return b; },
    update: function (p) { st.op = 'update'; st.payload = p; return b; },
    upsert: function (p) { st.op = 'upsert'; st.payload = p; return b; },
    delete: function () { st.op = 'delete'; return b; },
    then: function (ok, ko) {
      ops.push(st);
      var res;
      if (table === 'audit_log' && st.op === 'insert' && refuseAudit) { res = { data: null, error: { message: 'insert or update on table "audit_log" violates foreign key constraint "audit_log_changed_by_fkey"' } }; }
      else if (st.op === 'select') { res = { data: oldRow, error: null }; }
      else if (st.op === 'update') { res = { data: Object.assign({}, oldRow, st.payload), error: null }; }
      else if (st.op === 'insert') { res = { data: Object.assign({ id: ROW_ID }, Array.isArray(st.payload) ? {} : st.payload), error: null }; }
      else { res = { data: null, error: null }; }
      return Promise.resolve(res).then(ok, ko);
    },
  };
  return b;
}
var fakeClient = { from: builder, auth: { getSession: function () { return Promise.resolve({ data: { session: null } }); } } };

// the route's sign-in check, stood in: header "Bearer ok:<hub id>" = that verified person; anything else refused
var routeDb = { rows: [], from: function (t) { return { insert: function (r) { routeDb.rows.push({ table: t, row: r }); return Promise.resolve({ error: null }); } }; } };
var realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@supabase/supabase-js') { return { createClient: function () { return fakeClient; } }; }
  if (/lib\/route-guards$/.test(request)) {
    return {
      requireSignedIn: async function (req) {
        var h = (req && req.headers && req.headers.get && req.headers.get('authorization')) || '';
        var m = /^Bearer ok:(.+)$/.exec(h);
        if (!m) { return { error: 'Sign in to the Hub first.', status: 401 }; }
        return { userId: m[1], authUserId: 'auth-' + m[1], role: 'team', db: routeDb };
      },
      guardFail: function (r) { return Response.json({ ok: false, error: r.error }, { status: r.status || 401 }); },
    };
  }
  return realLoad.apply(this, arguments);
};

function req(body, auth) {
  var h = new Map(); if (auth) { h.set('authorization', auth); }
  return { headers: { get: function (k) { return h.get(String(k).toLowerCase()) || null; } }, json: function () { return Promise.resolve(body); } };
}

async function main() {
  var S = require('../src/lib/supabase');
  var warns = []; var realWarn = console.warn; console.warn = function () { warns.push(Array.prototype.join.call(arguments, ' ')); };

  console.log('1. browser audit helpers');
  var r1 = S.auditRow('treasury', ROW_ID, 'update', HUB_ID, { a: 1 }, { a: 2 });
  check('auditRow: uuid id → record_id', r1.record_id === ROW_ID && r1.table_name === 'treasury' && r1.action === 'update' && r1.changed_by === HUB_ID, r1);
  var r2 = S.auditRow('customs_settings', 7, 'update', HUB_ID, null, { rate: 1 });
  check('auditRow: number id → record_id empty, kept as _record_ref (record_id is a uuid column)', r2.record_id === null && r2.new_values._record_ref === '7' && r2.new_values.rate === 1, r2);
  check('auditPersonId: before the screen registers → id unchanged', S.auditPersonId(SIGN_IN_ID) === SIGN_IN_ID);
  S.setAuditPerson(SIGN_IN_ID.toUpperCase(), HUB_ID);
  check('auditPersonId: the registered sign-in id (any case) → the Hub person', S.auditPersonId(SIGN_IN_ID) === HUB_ID);
  check('auditPersonId: any other id unchanged, empty → null', S.auditPersonId(ROW_ID) === ROW_ID && S.auditPersonId('') === null);

  ops = [];
  await S.dbUpdate('treasury', ROW_ID, { category: 'new' }, SIGN_IN_ID);
  var au = ops.filter(function (o) { return o.table === 'audit_log'; });
  check('dbUpdate called with the SIGN-IN id writes the HUB id (was refused by the database before)', au.length === 1 && au[0].payload.changed_by === HUB_ID, au);
  ops = [];
  await S.dbInsert('treasury', { description: 'x' }, SIGN_IN_ID);
  check('dbInsert: same mapping', ops.filter(function (o) { return o.table === 'audit_log'; })[0].payload.changed_by === HUB_ID);
  ops = [];
  await S.dbDelete('treasury', ROW_ID, SIGN_IN_ID);
  check('dbDelete: same mapping', ops.filter(function (o) { return o.table === 'audit_log'; })[0].payload.changed_by === HUB_ID);
  ops = [];
  await S.logActivity(SIGN_IN_ID, 'did a thing', 'test');
  check('logActivity (daily log): same mapping', ops.filter(function (o) { return o.table === 'daily_log'; })[0].payload.user_id === HUB_ID);

  ops = [];
  var okW = await S.auditWrite('treasury', [ROW_ID, '70000000-0000-4000-8000-000000000002'], 'update', SIGN_IN_ID, { category: 'a' }, { category: 'b' });
  var w = ops.filter(function (o) { return o.table === 'audit_log'; });
  check('auditWrite: one request, one line per row, Hub person, old / new kept', okW === true && w.length === 1 && w[0].payload.length === 2 && w[0].payload[1].changed_by === HUB_ID && w[0].payload[0].old_values.category === 'a', w);
  ops = [];
  check('auditWrite: no person → no line (same rule as the helpers)', (await S.auditWrite('treasury', ROW_ID, 'update', null, null, {})) === false && ops.length === 0);
  ops = [];
  await S.auditWriteMany('egypt_bank_transactions', 'delete', HUB_ID, [{ id: ROW_ID, old: { amount: 5 } }, { id: 'abc', old: { amount: 6 } }]);
  var wm = ops.filter(function (o) { return o.table === 'audit_log'; })[0];
  check('auditWriteMany: each row keeps its own old values', wm && wm.payload.length === 2 && wm.payload[0].old_values.amount === 5 && wm.payload[1].old_values.amount === 6 && wm.payload[1].new_values._record_ref === 'abc', wm);

  refuseAudit = true; warns = [];
  var upd = await S.dbUpdate('treasury', ROW_ID, { category: 'z' }, HUB_ID).then(function (d) { return d; }, function (e) { return 'THREW ' + e.message; });
  check('a refused audit line never undoes the change (dbUpdate still returns the row)', upd && upd.category === 'z', upd);
  check('…and it is now shown in the console (it used to vanish)', warns.some(function (x) { return /\[dbUpdate\] audit_log insert failed/.test(x); }), warns);
  warns = [];
  await S.dbDelete('treasury', ROW_ID, HUB_ID);
  check('dbDelete: a refused audit line is shown too', warns.some(function (x) { return /\[dbDelete\] audit_log insert failed/.test(x); }), warns);
  var aw = await S.auditWrite('treasury', ROW_ID, 'update', HUB_ID, null, {});
  check('auditWrite: a refused line returns false, never throws', aw === false);
  refuseAudit = false; console.warn = realWarn;

  console.log('2. downloads / exports / prints recorder');
  var AR = require('../src/lib/action-recorder');
  check('file from a download name', AR.fileFromLink('bills-2026-12.csv', 'blob:https://x/1') === 'bills-2026-12.csv');
  check('file from the address when there is no name; blob / data addresses have none', AR.fileFromLink('', 'https://hub.test/files/statement%20A.pdf') === 'statement A.pdf' && AR.fileFromLink('', 'blob:https://x/1') === '');
  check('format from the file name', AR.formatOf('a.XLSX') === 'xlsx' && AR.formatOf('noext') === '');
  // a stand-in browser window
  var clicks = 0; var listeners = {}; var docListeners = {}; var sent = [];
  function Anchor(attrs) { this.tagName = 'A'; this.attrs = attrs || {}; this.href = this.attrs.href || ''; this.parentNode = null; }
  Anchor.prototype.hasAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); };
  Anchor.prototype.getAttribute = function (k) { return this.attrs[k]; };
  Anchor.prototype.click = function () { clicks++; };
  var doc = { title: 'KTC NextTrade Hub', addEventListener: function (ev, fn) { docListeners[ev] = fn; } };
  var win = { document: doc, location: { pathname: '/' }, HTMLAnchorElement: Anchor, __hubScreen: 'bills',
    addEventListener: function (ev, fn) { listeners[ev] = fn; } };
  var installed = AR.installActionRecorder(win, function (b) { sent.push(b); return Promise.resolve(); });
  check('installs once', installed === true && AR.installActionRecorder(win, function () {}) === false);
  var tick = function () { return new Promise(function (r) { setTimeout(r, 5); }); };
  new Anchor({ download: 'bills-2026-12.csv', href: 'blob:https://hub/1' }).click(); await tick();
  check('a download clicked from code (CSV / SheetJS) is recorded: file, format, screen', sent.length === 1 && sent[0].kind === 'download' && sent[0].file === 'bills-2026-12.csv' && sent[0].format === 'csv' && sent[0].screen === 'bills', sent);
  check('…and the download itself still happens', clicks === 1);
  new Anchor({ download: 'bills-2026-12.csv', href: 'blob:https://hub/2' }).click(); await tick();
  check('the same file again within 3 s is recorded once (the click and the page click event of one download)', sent.length === 1 && clicks === 2);
  new Anchor({ href: 'https://hub.test/page' }).click(); await tick();
  check('a plain link (no download name) is not recorded', sent.length === 1 && clicks === 3);
  var span = { tagName: 'SPAN', parentNode: new Anchor({ download: 'Statement.pdf', href: 'blob:x' }) };
  docListeners.click({ target: span }); await tick();
  check('a download link the person clicks (icon inside the link) is recorded', sent.length === 2 && sent[1].file === 'Statement.pdf' && sent[1].format === 'pdf', sent[1]);
  listeners.beforeprint(); await tick();
  check('a print (window.print / Ctrl+P) is recorded with the screen', sent.length === 3 && sent[2].kind === 'print' && sent[2].screen === 'bills', sent[2]);
  var sent2 = []; var clicks2 = 0;
  function A2(a) { Anchor.call(this, a); } A2.prototype = Object.create(Anchor.prototype); A2.prototype.click = function () { clicks2++; };
  var win2 = { document: { addEventListener: function () {} }, location: { pathname: '/tax-pack' }, HTMLAnchorElement: A2, addEventListener: function () {} };
  AR.installActionRecorder(win2, function () { throw new Error('offline'); });
  var realWarn2 = console.warn; console.warn = function () {};
  var threw = null; try { new A2({ download: 'tax.xlsx', href: 'blob:y' }).click(); } catch (e) { threw = e; }
  await tick(); console.warn = realWarn2;
  check('a failed record never breaks the download', threw === null && clicks2 === 1);
  var d = AR.describeAction('download', { download: 'a.csv', screen: '', page: '/tax-pack' });
  check('another page (no Hub tab) is named by its address', d.page === '/tax-pack' && d.screen === '');

  console.log('3. /api/audit/event');
  var route = require('../src/app/api/audit/event/route.js');
  var res = await route.POST(req({ kind: 'download', file: 'x.csv' }, null));
  check('no sign-in → refused 401, nothing written', res.status === 401 && routeDb.rows.length === 0);
  res = await route.POST(req({ kind: 'download', file: 'bills-2026-12.csv', format: 'csv', screen: 'bills', page: '/', user_id: 'someone-else' }, 'Bearer ok:' + HUB_ID));
  var j = await res.json();
  var line = routeDb.rows[0];
  check('download → one hub_audit_log line', res.status === 200 && j.ok === true && routeDb.rows.length === 1 && line.table === 'hub_audit_log', routeDb.rows);
  check('WHO = the verified sign-in (a user_id in the body is ignored)', line && line.row.actor_id === HUB_ID, line);
  check('WHAT = downloaded · screen · file', line && line.row.action === 'downloaded' && line.row.entity === 'bills' && line.row.entity_id === 'bills-2026-12.csv' && line.row.details.format === 'csv', line);
  res = await route.POST(req({ kind: 'print', page: '/tax-pack' }, 'Bearer ok:' + HUB_ID));
  var line2 = routeDb.rows[1];
  check('print on another page → "printed", screen named from the address', res.status === 200 && line2 && line2.row.action === 'printed' && line2.row.entity === 'tax-pack' && line2.row.entity_id === null, line2);
  res = await route.POST(req({ kind: 'delete_everything' }, 'Bearer ok:' + HUB_ID));
  check('an unknown kind is refused 400 and writes nothing', res.status === 400 && routeDb.rows.length === 2);
  var E = require('../src/lib/audit-event');
  var long = E.eventRow({ kind: 'download', file: new Array(300).join('a') + '\n', screen: 'x' });
  check('long / odd input is cut to the column sizes (file 80)', long.entityId.length === 80 && !/\n/.test(long.entityId));

  var TA = require('../src/lib/team-activity-server');
  var ev = TA.hubEvent('hub_audit_log', { at: '2026-12-09T15:00:00Z', action: 'downloaded', entity: 'bills', entity_id: 'bills-2026-12.csv' }, {});
  check('Team activity: "Downloaded bills-2026-12.csv (bills)"', ev && ev.text === 'Downloaded bills-2026-12.csv (bills)', ev);
  var ev2 = TA.hubEvent('hub_audit_log', { at: '2026-12-09T15:00:00Z', action: 'printed', entity: 'invoices', entity_id: null }, {});
  check('Team activity: "Printed (invoices)"', ev2 && ev2.text === 'Printed (invoices)', ev2);
  var ev3 = TA.hubEvent('hub_audit_log', { at: '2026-12-09T15:00:00Z', action: 'downloaded', entity: 'payroll', entity_id: 'payroll.xlsx' }, {});
  check('Team activity: a payroll download stays hidden from non-super-admins', ev3 === null);

  console.log('4. every gap found now writes a line (the real files)');
  var layout = read('src/app/layout.jsx');
  check('the recorder is mounted once for every page (root layout)', /import ActionRecorder from '\.\.\/components\/ActionRecorder'/.test(layout) && /<ActionRecorder \/>/.test(layout));
  var page = read('src/app/page.jsx');
  check('main screen registers sign-in id → Hub person right after the profile loads', /setUserProfile\(profile\);\s*\n\s*profileIdRef\.current = profile\.id;\s*\n\s*setAuditPerson\(authUser\.id, profile\.id\)/.test(page));
  check('main screen tells the recorder which tab is open', /window\.__hubScreen = tab/.test(page));
  [['invoices', 'create', /auditWrite\('invoices', inserted\.id, 'create'/], ['invoices', 'create (with lines)', /auditWrite\('invoices', newInv\.id, 'create'/],
   ['invoices', 'delete', /auditWrite\('invoices', selectedInvoice\.id, 'delete'/], ['treasury', 'check auto-match', /auditWrite\('treasury', newTxnId, 'create'/],
   ['treasury', 'check reconciled', /auditWrite\('treasury', newTxn\.id, 'create'/], ['treasury', 'check un-collected', /auditWrite\('treasury', treasuryRow\.id, 'delete'/],
   ['treasury', 'bank line matched', /auditWrite\('treasury', newTreasuryId, 'create'/], ['treasury', 'same-description category', /bulkRes\.data\.map/],
   ['treasury', 'same-description sub-category', /descRes\.data\.map/], ['invoices + checks', 'customer merge', /via: 'customer merge'/]].forEach(function (x) {
    check('page.jsx: ' + x[0] + ' — ' + x[1], x[2].test(page));
  });
  var files = {
    'src/components/SettingsTab.jsx': [/auditWrite\('users', userId, 'update', myId/, /greeter_enabled: e\.target\.checked \}\);/, /auditWrite\('treasury', mergedT\.data/, /auditWrite\('expense_rules', goneR\.data/, /auditWrite\('treasury', catT\.data/, /auditWrite\('treasury', subT\.data/],
    'src/components/WarehouseAdvancesTab.jsx': [/auditWrite\('treasury', createdTreasuryId, 'create'/, /auditWrite\('warehouse_advances', advRes\.data/, /'closed', close_reason/, /auditWrite\('warehouse_advances', adv\.id, 'delete'/],
    'src/components/OpenAccountsTab.jsx': [/auditWrite\('open_accounts', a\.id, 'delete'/, /auditWrite\('open_account_entries', \(delPair\.data/, /auditWrite\('open_account_entries', entry\.id, 'delete'/, /auditWrite\('open_account_invoices', invoiceId/, /auditWrite\('open_account_invoices', invoice\.id, 'delete'/],
    'src/components/EgyptBankTab.jsx': [/via: 'account deleted'/, /via: 'auto-categorize'/, /via: 'bulk category'/, /via: 'bulk clear category'/, /auditWriteMany\('egypt_bank_transactions', 'delete'/, /via: 'bulk hide'/, /via: 'bank line unmatched'/],
    'src/app/api/admin/visibility/route.js': [/audit\(db, by, 'visibility_window_changed'/],
    'src/app/api/categorize/route.js': [/audit\(supabase, who\.userId, 'category_rules_applied'/],
    'src/app/api/categorize-sales/route.js': [/audit\(supabase, who\.userId, 'sales_categories_backfilled'/],
    'src/app/api/accounting/pnl/route.js': [/'product_cost_deleted'/, /'product_cost_set'/],
    'src/app/api/phone/numbers/route.js': [/'phone_number_saved'/, /'phone_number_changed'/, /'phone_number_removed'/],
    'src/app/api/wave/default-bank-account/route.js': [/'wave_default_bank_account_set'/],
    'src/app/api/wave/payment-account-setup/route.js': [/'wave_default_payment_account_set'/],
    'src/app/api/wave/product-setup/route.js': [/'wave_default_product_set'[\s\S]*'manual_selected'/, /'found_exact_name' \}\);/, /source: 'created' \}\);/],
    'src/app/api/wave/account-feed-owner/route.js': [/'wave_feed_owner_set'/],
    'src/app/api/wave/registry-flags/route.js': [/'wave_registry_flag_set'/],
  };
  Object.keys(files).forEach(function (f) {
    var s = read(f);
    var missing = files[f].filter(function (re) { return !re.test(s); }).map(String);
    var imp = /api\//.test(f) ? /import \{ audit \} from '[./]+lib\/audit-server'/.test(s) : /auditWrite/.test(s.split('\n').slice(0, 40).join('\n'));
    check(f.replace('src/', '') + ': audit imported + every write it changes leaves a line', imp && missing.length === 0, missing);
  });
  check('assertPermission names the person it checked (routes use it as the audit actor)', /ctx: ctx, userId: userId \}/.test(read('src/lib/server-permissions.js')));
  var hr = read('src/components/MyHRDesk.jsx');
  check('HR requests / complaints are NOT copied to the shared audit log (complaints can be anonymous; audit_log is readable by everyone signed in)', !/auditWrite/.test(hr));
  ['src/app/api/audit/event/route.js', 'src/lib/audit-event.js'].forEach(function (f) {
    var s = read(f).replace(/\/\/[^\n]*/g, '');
    check(f + ': server code is var + string concatenation (no arrows, template literals, const / let)', !/=>|`|\bconst\b|\blet\b/.test(s));
  });
  var newCode = ['src/app/api/admin/visibility/route.js', 'src/app/api/categorize-sales/route.js', 'src/app/api/phone/numbers/route.js', 'src/app/api/accounting/pnl/route.js', 'src/app/api/wave/product-setup/route.js'].map(read).join('\n')
    .split('\n').filter(function (l) { return /audit\(|wasR|var before|bRes/.test(l); }).join('\n');
  check('the added route lines are var + concatenation too', newCode.length > 0 && !/=>|`|\bconst\b|\blet\b/.test(newCode.replace(/\/\/[^\n]*/g, '')));

  console.log('5. the SQL (for Max\'s yes — NOT run)');
  var sql = read('sql/v55-83-audit-coverage-trigger.sql');
  var body = sql.substring(0, sql.indexOf('-- UNDO'));
  check('says NOT RUN and needs Max\'s own yes', /STATUS: NOT RUN\. Needs Max's own yes/.test(sql));
  check('add-only: no drop table / truncate / delete from / update / rename / drop column before the undo block', !/drop table|truncate|delete from|\bupdate public\.|rename |drop column|alter table public\.audit_log (drop|alter)/i.test(body.replace(/--[^\n]*/g, '')));
  check('one generic AFTER INSERT / UPDATE / DELETE trigger', /after insert or update or delete on public\.%I for each row execute function public\.hub_audit_row/.test(sql));
  check('who = Hub person by sign-in e-mail; x-hub-actor trusted only for the service role', /lower\(a\.email\) = lower\(u\.email\)/.test(sql) && /'service_role'/.test(sql) && /x-hub-actor/.test(sql));
  check('money masked in audit_log, full values in a super-admin-only table, secrets never stored', /audit_log_private/.test(sql) && /revoke all on public\.audit_log_private from anon, authenticated/.test(sql) && /'\*\*\*'/.test(sql) && /\[hidden\]/.test(sql));
  check('HR complaints / payroll / sign-in logs are not in the table list', !/\('hr_|\('payroll|\('user_sessions|\('login_events/.test(body));
  check('an audit failure never blocks the change', /exception when others then\s*\n\s*raise warning/.test(sql));
  check('has an undo block', /-- UNDO/.test(sql) && /drop function if exists public\.hub_audit_row/.test(sql));

  Module._load = realLoad;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });
