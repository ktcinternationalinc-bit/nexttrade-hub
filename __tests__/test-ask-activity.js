// The assistant knows what a team member did (Max 9 Dec 2026: "if I ask a question on what this person did yesterday ... did it validate
// any bills? Did it enter any invoices? It should know details about what this person does") + speech keeps the speaker's language
// (Max 9 Dec: "if I'm speaking in English, why is it translating everything in Arabic?").
// PROVES (pure functions + activityContext on an in-memory database; no network, no live data, no SQL; all names made up):
//   1. who a question names: full name, first name (whole word, any language around it), shared first names flagged, AI users
//      skipped, the question first, at most 3 people;
//   2. the block the assistant gets: per New York day — sign-in / last out / hours, then each recorded action with its time;
//      an empty day says nothing was recorded; bills are named by vendor + bill number;
//   3. the Admin → Team activity rule decides: super admin → anyone; a manager → only people under them; anyone else → NOT OPEN,
//      and nothing about the person is read or given;
//   4. a question naming nobody adds nothing; both assistant paths in /api/ask add the block; the speech route no longer forces
//      a language.
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'node_modules/sucrase/register'));

var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }

var AA = require('../src/lib/ask-activity');
var TA = require('../src/lib/team-activity-server');

var id = function (n) { return '40000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var BOSS = id(1), MGR = id(2), SARAH = id(3), OMAR1 = id(4), OMAR2 = id(5), STAFF = id(6), BOT = id(7), OTHER = id(8);
var USERS = [
  { id: BOSS, name: 'Owner Person', email: 'boss@hub.test', role: 'super_admin', active: true },
  { id: MGR, name: 'Mona Manager', email: 'mona@hub.test', role: 'admin', active: true },
  { id: SARAH, name: 'Salma Sample ', email: 'salma@hub.test', role: 'accountant', active: true, reports_to: MGR },
  { id: OMAR1, name: 'Omar First', email: 'o1@hub.test', role: 'team', active: true },
  { id: OMAR2, name: 'Omar Second', email: 'o2@hub.test', role: 'team', active: true },
  { id: STAFF, name: 'Staff Person', email: 'staff@hub.test', role: 'team', active: true },
  { id: BOT, name: 'Nadia', email: 'nadia@hub.test', role: 'team', active: true, is_ai: true },
  { id: OTHER, name: 'Karim Other', email: 'karim@hub.test', role: 'team', active: true },
];

// ---------- in-memory database ----------
var store; var reads;
function seed() {
  var now = Date.now();
  var today = TA.nyDay(new Date(now).toISOString());
  var ydayIso = new Date(now - 26 * 3600000).toISOString();
  var yday = TA.nyDay(ydayIso);
  store = {
    users: USERS,
    session_supervisor_summary_30: [{id:SARAH,days:[{date:yday,logged:21600,active:19080,idle:2520,timeouts:0}]}],
    session_activity_log: [{ user_id: SARAH, source:'hub', date: yday, login_at: yday+'T13:00:00Z', logout_at: yday+'T19:00:00Z', logout_reason:'manual' }],
    audit_log: [{ id: 'a1', table_name: 'accounting_invoices', action: 'create', changed_by: SARAH, created_at: ydayIso, new_values: { invoice_number: 'INV-9001', total: 123456 } },
      { id: 'a2', table_name: 'accounting_customers', action: 'update', changed_by: SARAH, created_at: ydayIso, new_values: { customer_name: 'Made Up Paper Co' } }],
    hub_audit_log: [{ id: 'h1', at: ydayIso, created_at: ydayIso, actor_id: SARAH, action: 'wire_package_signoff_1', entity: 'wire_package', entity_id: 'w-1' }],
    vendor_bill_events: [{ id: 'b1', bill_id: 'bill-1', kind: 'validated', actor_id: SARAH, created_at: ydayIso }],
    vendor_bills: [{ id: 'bill-1', vendor_name: 'Sample Trucking', bill_number: 'ST-555' }],
    customer_history: [], nextrade_sales_invoice_events: [], nextrade_cost_mapping_events: [],
    daily_log: [{ id: 'd1', user_id: SARAH, log_category: 'note', entry_text: 'Checked the November statement', created_at: ydayIso }],
  };
  reads = [];
  return { today: today, yday: yday };
}
function q(table) {
  var filters = []; var lim = null;
  var b = {
    select: function () { return b; },
    eq: function (c, v) { filters.push(function (r) { return String(r[c]) === String(v); }); return b; },
    gte: function (c, v) { filters.push(function (r) { return String(r[c]) >= String(v); }); return b; },
    lte: function (c, v) { filters.push(function (r) { return String(r[c]) <= String(v); }); return b; },
    lt: function (c, v) { filters.push(function (r) { return String(r[c]) < String(v); }); return b; },
    in: function (c, vs) { filters.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return b; },
    order: function () { return b; },
    range: function () { return b; },
    limit: function (n) { lim = n; return b; },
    then: function (ok, ko) {
      reads.push(table);
      var rows = (store[table] || []).filter(function (r) { return filters.every(function (f) { return f(r); }); });
      if (lim) { rows = rows.slice(0, lim); }
      return Promise.resolve({ data: rows, error: null }).then(ok, ko);
    },
  };
  return b;
}
var db = { from: q, rpc: q };

async function main() {
  console.log('1. who the question names');
  var n1 = AA.namedPeople(['What did Salma do yesterday?'], USERS);
  check('first name → that person', n1.length === 1 && n1[0].user.id === SARAH && n1[0].by === 'first', n1);
  check('full name → that person (trailing space in the stored name is fine)', AA.namedPeople(['salma sample entered invoices?'], USERS)[0].user.id === SARAH);
  check('a name inside an Arabic question still counts', AA.namedPeople(['ماذا فعلت Salma أمس؟'], USERS).length === 1);
  check('whole words only ("Omari" is not Omar, "Salmaan" is not Salma)', AA.namedPeople(['Omari and Salmaan'], USERS).length === 0);
  var om = AA.namedPeople(['What did Omar do?'], USERS);
  check('a shared first name → both people, flagged', om.length === 2 && om.every(function (x) { return x.shared; }), om);
  check('a full name picks the one person', AA.namedPeople(['What did Omar Second do?'], USERS).map(function (x) { return x.user.id; }).join() === OMAR2);
  check('AI assistants are not team members here', AA.namedPeople(['Nadia, what did Salma do?'], USERS).map(function (x) { return x.user.id; }).join() === SARAH);
  check('the question comes first, then earlier turns; at most ' + AA.MAX_PEOPLE, (function () { var r = AA.namedPeople(['and Karim?', 'what did Salma and Omar do'], USERS); return r[0].user.id === OTHER && r.length === AA.MAX_PEOPLE; })());
  check('no name → nobody', AA.namedPeople(['How much cash do we have?'], USERS).length === 0);
  check('last 7 New York days, newest first', AA.lastDays('2026-12-09', 7).join() === '2026-12-09,2026-12-08,2026-12-07,2026-12-06,2026-12-05,2026-12-04,2026-12-03');

  console.log('2. the block the assistant gets (super admin asking)');
  var d = seed();
  var ctx = await AA.activityContext(db, BOSS, ['What did Salma do yesterday? Did she validate any bills?']);
  check('the block is there with the person and the 7-day range', /TEAM ACTIVITY/.test(ctx) && /-- Salma Sample \(accountant\)/.test(ctx), ctx.slice(0, 400));
  check('yesterday: first sign-in, last signed out and combined hours', new RegExp(d.yday + ' \\([A-Za-z]+\\): first sign-in \\d{1,2}:\\d{2}\\s?[AP]M, last signed out \\d{1,2}:\\d{2}\\s?[AP]M, 6 h 0 min signed in across Hub and Warehouse, active 5 h 18 min, idle 0 h 42 min, idle logouts 0').test(ctx), ctx);
  check('no old log read for measured days', !reads.includes('user_sessions'));
  check('the invoice she added is named', /Added invoice — INV-9001/.test(ctx));
  check('the customer she changed is named', /Changed customer — Made Up Paper Co/.test(ctx));
  check('the bill she validated is named by vendor + bill number', /Bill — validated — Sample Trucking ST-555/.test(ctx));
  check('wire signature and daily-log note are there', /wire package signoff 1/.test(ctx) && /Checked the November statement/.test(ctx));
  check('no money figures from the records', !/123456/.test(ctx));
  check('a day with nothing says so (never a guess)', new RegExp(d.today + ' \\([A-Za-z]+\\): no sign-in recorded; no recorded actions\\.').test(ctx) || d.today === d.yday);
  check('the assistant is told to answer in the user\'s language and not to guess', /Answer in the language the user wrote in/.test(ctx) && /never guess/.test(ctx));

  console.log('3. the Team activity rule decides');
  seed();
  var mg = await AA.activityContext(db, MGR, ['What did Salma do?']);
  check('her manager sees her activity', /-- Salma Sample/.test(mg) && /INV-9001/.test(mg));
  seed();
  var mgOther = await AA.activityContext(db, MGR, ['What did Karim do?']);
  check('a manager asking about someone not under them → NOT OPEN, nothing read about that person', /Karim Other: NOT OPEN/.test(mgOther) && reads.indexOf('audit_log') < 0 && reads.indexOf('user_sessions') < 0, reads);
  seed();
  var st = await AA.activityContext(db, STAFF, ['What did Salma do yesterday?']);
  check('a staff member (nobody under them) → NOT OPEN, nothing read', /Salma Sample: NOT OPEN/.test(st) && !/INV-9001/.test(st) && reads.indexOf('audit_log') < 0);
  check('denied viewer never reads combined time', !reads.includes('session_supervisor_summary_30') && !reads.includes('session_activity_log'));
  seed();
  check('no name in the question → nothing added', (await AA.activityContext(db, BOSS, ['How is cash today?'])) === '');
  check('no signed-in person → nothing', (await AA.activityContext(db, null, ['What did Salma do?'])) === '');
  check('a shared first name → the assistant is told to say which one', /more than one team member is called "Omar"/.test(await AA.activityContext(db, BOSS, ['What did Omar do?'])));

  console.log('4. wiring');
  check('Team activity: a bill event without the bill found reads as before', TA.hubEvent('vendor_bill_events', { kind: 'validated', created_at: 'x' }).text === 'Bill — validated');
  var ask = fs.readFileSync(path.join(ROOT, 'src/app/api/ask/route.js'), 'utf8');
  check('/api/ask imports it (runtime import present)', /^import \{ activityContext \} from '\.\.\/\.\.\/\.\.\/lib\/ask-activity';/m.test(ask));
  check('the chat path (Nadia / Jenna / Sara) adds it with the verified user', /fullSystem \+= await activityContext\(supabase, userId, gActTexts\);/.test(ask));
  check('the Ask the Hub path adds it with the verified user', /context \+= await activityContext\(supabase, userId, actTexts\);/.test(ask));
  check('both wait until after the sign-in check', ask.indexOf('activityContext(supabase') > ask.indexOf('var askCtx = await loadUserPermissions(supabase, userId);'));
  var lib = fs.readFileSync(path.join(ROOT, 'src/lib/ask-activity.js'), 'utf8');
  check('server-only helper (no \'use client\')', !/['"]use client['"]/.test(lib));
  var tr = fs.readFileSync(path.join(ROOT, 'src/app/api/transcribe/route.js'), 'utf8');
  check('speech: the screen\'s language is no longer forced on the speaker (Whisper hears it)', !/fd\.append\('language'/.test(tr) && /Whisper now hears which language was spoken/.test(tr));
  var runner = fs.readFileSync(path.join(ROOT, 'scripts/run-accounting-bank-regression.js'), 'utf8');
  check('this test is in the regression runner', /test-ask-activity\.js/.test(runner));

  // audit coverage (Max 9 Dec: "When they are taken care of, you need to link to that so she knows what's going on as well"):
  // the newly recorded actions reach the assistant through the same two sources (audit_log, hub_audit_log) — named, no money, private stays private
  console.log('5. the newly recorded actions reach the assistant');
  var d5 = seed();
  var y5 = new Date(Date.parse(d5.yday + 'T16:00:00Z')).toISOString();
  store.audit_log = store.audit_log.concat([
    { id: 'a3', table_name: 'egypt_bank_transactions', action: 'update', changed_by: SARAH, created_at: y5, old_values: { category: null }, new_values: { category: 'fees', amount: '***', description: 'Bank fee November', via: 'bulk category' } },
    { id: 'a4', table_name: 'open_account_invoices', action: 'delete', changed_by: SARAH, created_at: y5, old_values: { invoice_number: 'OA-77', total_amount: 98765 }, new_values: { linked_ledger_entry_removed: true } },
    { id: 'a5', table_name: 'treasury', action: 'update', changed_by: SARAH, created_at: y5, old_values: { category: 'x' }, new_values: { category: 'sales', cash_in: '***', order_number: 'ORD-4455', _source: 'trigger' } },
    { id: 'a6', table_name: 'warehouse_advances', action: 'create', changed_by: SARAH, created_at: y5, new_values: { recipient_name: 'Made Up Driver', amount: 4321 } },
    { id: 'a7', table_name: 'egypt_bank_accounts', action: 'create', changed_by: SARAH, created_at: y5, new_values: { account_number: '[hidden]', bank_name: 'Sample Bank' } },
  ]);
  store.hub_audit_log = store.hub_audit_log.concat([
    { id: 'h2', at: y5, created_at: y5, actor_id: SARAH, action: 'downloaded', entity: 'bills', entity_id: 'bills-2026-12.csv' },
    { id: 'h3', at: y5, created_at: y5, actor_id: SARAH, action: 'printed', entity: 'invoices', entity_id: null },
    { id: 'h4', at: y5, created_at: y5, actor_id: SARAH, action: 'visibility_window_changed', entity: 'setting', entity_id: 'accounting_visibility_window' },
  ]);
  var c5 = await AA.activityContext(db, BOSS, ['What did Salma do yesterday?']);
  check('Egypt bank bulk change is named ("Changed Egypt bank line — Bank fee November")', /Changed Egypt bank line — Bank fee November/.test(c5), c5.slice(0, 900));
  check('an open-account invoice delete is named ("Removed open-account invoice — OA-77")', /Removed open-account invoice — OA-77/.test(c5));
  check('a trigger line is named by its order, never by the masked amount', /Changed treasury entry — ORD-4455/.test(c5) && !/\*\*\*/.test(c5));
  check('a bank account is named by the bank, the hidden account number never shows', /Added Egypt bank account — Sample Bank/.test(c5) && !/hidden/.test(c5));
  check('downloads and prints reach the assistant ("Downloaded bills-2026-12.csv (bills)", "Printed (invoices)")', /Downloaded bills-2026-12\.csv \(bills\)/.test(c5) && /Printed \(invoices\)/.test(c5));
  check('a setting change from a server route is there (visibility window)', /visibility window changed/.test(c5));
  check('the super admin sees the warehouse advance (by recipient), never its amount', /Added warehouse advance — Made Up Driver/.test(c5) && !/4321|98765/.test(c5));
  seed();
  store.audit_log = store.audit_log.concat([{ id: 'a6', table_name: 'warehouse_advances', action: 'create', changed_by: SARAH, created_at: y5, new_values: { recipient_name: 'Made Up Driver', amount: 4321 } }]);
  var m5 = await AA.activityContext(db, MGR, ['What did Salma do yesterday?']);
  check('her manager (not super admin) does NOT see the advance (payroll-type stays private)', /-- Salma Sample/.test(m5) && !/warehouse advance|Made Up Driver/.test(m5));
}

main().catch(function (e) { fail++; console.log('  ✗ crashed: ' + (e && e.stack)); }).finally(function () {
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
});
