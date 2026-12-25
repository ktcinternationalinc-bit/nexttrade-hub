// v55.83-AHI — ONE category, everywhere, both ways (Max 13 Dec 2026, plan A approved: "There's just crazy inconsistencies on how we are
// categorizing, in different areas … They should be consistent"; "whatever I put the categories in the KTC transactions, it should show up
// wherever in the taxes as well … Whatever the latest change was, it should update together. They should refresh any time there's a change").
// Runs the pure rules, the server steps on an in-memory database, the REAL categories route and the REAL KTC save (expense-rules
// bulk_classify), and reads the five screens' source. Every name and amount here is made up ("Fixture …").
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};');
var orig = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return mockPath; } if (/lib[\/]verified-caller(.js)?$/.test(req)) { return path.join(__dirname, 'helpers', 'stub-verified-caller.js'); } return orig.apply(this, arguments); };
function rd(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var H = require(path.join(root, 'src/lib/category-hub.js'));
var HS = require(path.join(root, 'src/lib/category-hub-server.js'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var ID = { a: '11111111-1111-4111-8111-000000000001', b: '11111111-1111-4111-8111-000000000002', c: '11111111-1111-4111-8111-000000000003', d: '11111111-1111-4111-8111-000000000004', n: '11111111-1111-4111-8111-000000000005' };
function tx(id, name, o) { return Object.assign({ id: id, name: name, merchant_name: null, direction: 'out', classification: null, category_source: null, category_verified: false, review_status: 'unreviewed', reviewed_by: null,
  amount: 50, amount_abs: 50, date: '2026-11-20', posted_date: '2026-11-20', pending: false, account_id: 'acct-fixture-1', wave_business_id: US, transfer_group_id: null, wave_account_id: null, category_status: null }, o || {}); }
var tick = 0;
function freshDb() {
  var db = new MemDB({
    users: [{ id: 'u1', role: 'super_admin', name: 'Fixture Owner' }, { id: 'u3', role: 'employee', name: 'Fixture Nobody' }], module_permissions: [],
    expense_categories: [{ key: 'utilities', label: 'Fixture Utilities', kind: 'expense', sort: 1 }, { key: 'rent', label: 'Fixture Rent', kind: 'expense', sort: 2 }, { key: 'sales', label: 'Fixture Sales', kind: 'income', sort: 3 },
      { key: 'transfer', label: 'Transfer', kind: 'transfer', sort: 9 }],
    us_expense_rules: [], hub_audit_log: [], plaid_accounts: [], app_settings: [], accounting_invoice_payments: [], bank_transaction_splits: [], bank_unapplied: [], customer_credits: [], wave_categories: [],
    bank_transactions: [tx(ID.a, 'FIXTURE POWER CO 0001'), tx(ID.b, 'FIXTURE POWER CO 0002'), tx(ID.c, 'FIXTURE LANDLORD', { classification: 'rent', category_source: 'classification' }),
      tx(ID.d, 'FIXTURE OTHER BOOKS', { wave_business_id: 'fixture-other-company' }), tx(ID.n, 'FIXTURE PENDING', { pending: true })]
  });
  db.hooks = { hub_audit_log: { insert: function (r) { if (!r.at) { tick++; r.at = new Date(Date.now() - 60000 + tick * 10).toISOString(); } } } };
  db.rpc = function (name) { if (name === 'hub_bank_ledger_posted') { return Promise.resolve({ data: [], error: null }); } return Promise.resolve({ data: null, error: { message: 'Could not find the function public.' + name } }); };
  global.__db = db; return db;
}
function row(id) { return global.__db.t.bank_transactions.filter(function (t) { return t.id === id; })[0]; }
function audits(action) { return global.__db.t.hub_audit_log.filter(function (a) { return a.action === action; }); }

(async function () {
  console.log('1. the pure rules');
  var p = H.pairOneToOne([{ id: 'h1', date: '2026-03-01', cents: -5000 }, { id: 'h2', date: '2026-03-02', cents: -5000 }, { id: 'h3', date: '2026-03-01', cents: -7000 }],
    [{ id: 'w1', date: '2026-03-02', cents: -5000 }, { id: 'w2', date: '2026-03-09', cents: -7000 }]);
  check('one to one: the nearest date wins (h2 ↔ w1), the other same-amount line stays alone, and 8 days apart never pairs', p.byHub.h2 === 'w1' && !p.byHub.h1 && !p.byHub.h3 && !p.byWave.w2, p);
  var one = H.waveSideOf([{ account_name: 'Fixture Bank', account_type: H.isBankSide({ account_type: 'X' }) ? 'X' : require(path.join(root, 'src/lib/statement-compare.js')).WAVE_BANK_TYPE }, { account_name: 'Fixture Power', account_group: 'Expense' }]);
  var split = H.waveSideOf([{ account_name: 'A', account_group: 'Expense' }, { account_name: 'B', account_group: 'Expense' }]);
  var none = H.waveSideOf([{ account_name: 'Owner', account_group: 'Equity' }]);
  check('the tax side of a line: one account / split over several / not income or expense', one.kind === 'one' && one.account === 'Fixture Power' && split.kind === 'split' && none.kind === 'none', [one.kind, split.kind, none.kind]);
  var ties = { utilities: { account_key: 'k1', account_name: 'Fixture Power' }, rent: { account_key: 'k2', account_name: 'Fixture Rent Acct' } };
  var cats = [{ key: 'utilities', label: 'Fixture Utilities', kind: 'expense' }, { key: 'rent', label: 'Fixture Rent', kind: 'expense' }, { key: 'transfer', label: 'Transfer', kind: 'transfer' }];
  var rows = H.decisionRows([
    { hub: { id: 'x1', classification: 'utilities', date: '2026-01-02' }, wave: {}, side: { kind: 'one', account: 'Fixture Rent Acct' } },
    { hub: { id: 'x2', classification: null, date: '2026-01-03' }, wave: {}, side: { kind: 'one', account: 'Fixture Power' } },
    { hub: { id: 'x3', classification: 'rent', date: '2026-01-04' }, wave: {}, side: { kind: 'one', account: 'Uncategorized Expense' } },
    { hub: { id: 'x4', classification: 'utilities', date: '2026-01-05' }, wave: {}, side: { kind: 'one', account: 'Fixture Power' } },
    { hub: { id: 'x5', classification: 'transfer', date: '2026-01-06' }, wave: {}, side: { kind: 'one', account: 'Fixture Power' } }], cats, ties);
  var byId = {}; rows.forEach(function (r) { byId[r.hub.id] = r.type; });
  check('the list to decide: different accounts / Hub blank / tax record Uncategorized / Hub says not income or expense; agreeing lines are left out', byId.x1 === 'disagree' && byId.x2 === 'hub_blank' && byId.x3 === 'wave_blank' && byId.x5 === 'hub_not_pnl' && !byId.x4, byId);
  check('"tax record stands" knows the one category tied to the account', H.categoriesForAccount(ties, 'Fixture Power').join() === 'utilities');
  var sug = H.tieSuggestions([{ key: 'rent', label: 'Fixture Rent', kind: 'expense' }], [{ key: 'k9', label: 'Fixture Rent', group: 'Expense' }, { key: 'k8', label: 'Fixture Sales', group: 'Income' }]);
  check('a tie is SUGGESTED where the names agree (never saved by itself)', sug.rent && sug.rent.key === 'k9', sug);
  check('a lone transfer: marked Transfer, no other side, not pending; a paired one is not lone', H.isLoneTransfer({ classification: 'transfer' }, 'ktc') && !H.isLoneTransfer({ classification: 'transfer', transfer_group_id: 'g' }, 'ktc') && !H.isLoneTransfer({ classification: 'transfer', pending: true }, 'ktc'));
  check('the answer in plain words', H.changeWords({ updated: 2, unchanged: 1, wave: { moved: 1 } }) === '2 lines changed · 1 already had it · 1 tax-record line moved with it.', H.changeWords({ updated: 2, unchanged: 1, wave: { moved: 1 } }));
  check('every screen has a name in the history; an unknown one is never trusted', H.screenOf('bank_review') === 'bank_review' && H.screenOf('<script>') === 'unknown' && H.screenWords('portal_transactions').length > 3);
  check('the tax record is KTC’s book up to 31 Oct 2026', H.CATEGORY_SYNC_LAST_DAY === '2026-10-31');

  console.log('2. the server steps on an in-memory database');
  freshDb();
  var rc = await HS.recordCategoryChange(global.__db, 'u1', { company: 'ktc', screen: 'bank_review', after: 'utilities', lines: [{ id: ID.a, before: null }, { id: ID.b, before: 'utilities' }] });
  var ch = audits('category_change'); var set = audits('category_change_set');
  check('a change writes one history row per line that changed (who, before, after, screen) and one row for the whole change; a line that already had it is not written',
    rc.change_id && ch.length === 1 && ch[0].entity_id === ID.a && ch[0].actor_id === 'u1' && ch[0].details.before === null && ch[0].details.after === 'utilities' && ch[0].details.screen === 'bank_review' && set.length === 1 && set[0].entity_id === rc.change_id, global.__db.t.hub_audit_log);
  var since = new Date(Date.now() - 3600000).toISOString();
  var pl = await HS.categoryPulse(global.__db);
  check('the pulse says when the newest change was made', pl.at && pl.at === set[0].at, pl);
  var cl = await HS.changedLines(global.__db, { since: since, companyId: US });
  check('"which lines changed since": only the changed KTC line, with its category now', cl.lines && cl.lines.length === 1 && cl.lines[0].id === ID.a, cl);
  global.__db.t.app_settings.push({ key: 'expense_rules_last_run', value: { at: new Date().toISOString(), source: 'timer', filled: 3, flagged: 0 } }); // the shape runRulesAndRecord writes
  var cl2 = await HS.changedLines(global.__db, { since: since, companyId: US });
  check('after the rules filled lines, the screen reads everything again (too many to list)', cl2.too_many === true, cl2);
  global.__db.t.app_settings[0].value = { at: new Date().toISOString(), source: 'timer', filled: 0, flagged: 0 };
  var cl2b = await HS.changedLines(global.__db, { since: since, companyId: US });
  check('a rules run that filled nothing is not a change (the 15-minute timer alone never reloads the screens)', cl2b.lines && cl2b.lines.length === 1, cl2b);
  var cl3 = await HS.changedLines(global.__db, { since: '', companyId: US });
  check('no starting point → read everything again', cl3.too_many === true);
  var fo = await HS.followKtcToWave(global.__db, { by: 'u1', lines: [row(ID.a)], key: 'utilities', screen: 'all_transactions' });
  check('the two-way link ships OFF: a Hub pick moves nothing in the tax record', fo.on === false && !audits('archive_line_move').length, fo);
  var hs = await HS.readHubSettings(global.__db);
  check('the settings start empty: link off, no category tied', hs.sync.on === false && Object.keys(hs.ties).length === 0, hs);
  var k1 = await HS.setKtcLine(global.__db, 'u1', row(ID.c), 'utilities', { expected: 'office' });
  check('a guarded change: the line changed since the screen read it → refused, untouched', k1.ok === false && k1.code === 'changed' && row(ID.c).classification === 'rent', k1);
  var k2 = await HS.setKtcLine(global.__db, 'u1', row(ID.n), 'utilities', {});
  check('a pending line is never categorized', k2.ok === false && k2.code === 'pending' && row(ID.n).classification === null, k2);
  var k3 = await HS.setKtcLine(global.__db, 'u1', row(ID.d), 'utilities', {});
  check('another company’s line is never touched (US and Egypt / other books never mix)', k3.ok === false && k3.code === 'not_found' && row(ID.d).classification === null, k3);

  console.log('3. the real routes');
  freshDb();
  var er = require(path.join(root, 'src/app/api/accounting/expense-rules/route.js'));
  var cr = require(path.join(root, 'src/app/api/accounting/categories/route.js'));
  var signIn = require('./helpers/test-sign-in');
  async function callEr(body, user) { var res = await er.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user || 'u1' }, body)); }, headers: signIn.signedHeaders(user || 'u1') }); var j = await res.json(); j._status = res.status; return j; }
  async function callCat(body, user) { var res = await cr.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user || 'u1' }, body)); }, headers: signIn.signedHeaders(user || 'u1') }); var j = await res.json(); j._status = res.status; return j; }
  var pl0 = await callCat({ action: 'pulse' });
  var b1 = await callEr({ action: 'bulk_classify', payload: { ids: [ID.a, ID.b], classification: 'utilities', screen: 'all_transactions' } });
  check('KTC transactions → Apply to selected: both lines saved and the answer carries the change’s id (for Undo)', b1.ok === true && b1.change_id && row(ID.a).classification === 'utilities' && row(ID.b).classification === 'utilities', b1);
  var hist = audits('category_change').filter(function (a) { return a.details.change_id === b1.change_id; });
  check('…one history row per line, screen "KTC transactions", before = blank', hist.length === 2 && hist.every(function (h) { return h.details.screen === 'all_transactions' && h.details.before === null && h.details.after === 'utilities' && h.actor_id === 'u1'; }), hist);
  var pl1 = await callCat({ action: 'pulse' });
  check('the pulse moved (every open screen reloads within 30 seconds)', pl1.ok && pl1.at && pl1.at !== pl0.at, [pl0, pl1]);
  var ls = await callCat({ action: 'list', company: 'ktc' });
  check('the ONE KTC list (the same everywhere): every category with its kind', ls.ok && ls.categories.length === 4 && ls.categories.some(function (c) { return c.key === 'utilities' && c.kind === 'expense' && c.label === 'Fixture Utilities'; }) && ls.categories.some(function (c) { return c.key === 'sales' && c.kind === 'income'; }) && ls.sync && ls.sync.on === false, ls);
  var cg = await callCat({ action: 'changed', company: 'ktc', since: pl0.at || new Date(Date.now() - 3600000).toISOString() });
  check('"which lines changed": the two lines, with their category now', cg.ok && cg.lines && cg.lines.length === 2 && cg.lines.every(function (l) { return l.classification === 'utilities'; }), cg);
  var hy = await callCat({ action: 'history', company: 'ktc', id: ID.a });
  check('the line’s history: who, before → after, which screen', hy.ok && hy.history.some(function (h) { return h.category === 'utilities' && h.screen === 'all_transactions' && h.who === 'Fixture Owner'; }), hy);
  var hx = await callCat({ action: 'history', company: 'ktc', id: ID.d });
  check('another company’s line is "not found" in the KTC history', hx._status === 404, hx);
  var un = await callCat({ action: 'undo', company: 'ktc', change_id: b1.change_id });
  check('Undo puts the whole change back (both lines blank again) and writes the undo into the history', un.ok && row(ID.a).classification === null && row(ID.b).classification === null &&
    audits('category_change_set').some(function (s) { return s.details.undo_of === b1.change_id; }), un);
  var un2 = await callCat({ action: 'undo', company: 'ktc', change_id: b1.change_id });
  check('a second Undo of the same change is refused', un2.ok === false && un2._status === 409 && /already undone/.test(un2.error), un2);
  var no1 = await callCat({ action: 'list', company: 'ktc' }, 'u3');
  var no2 = await callCat({ action: 'set_sync', on: true }, 'u3');
  check('without the permission to categorize KTC lines: refused; the two-way switch is the super admin’s only', no1._status === 403 && no2._status === 403 && (await HS.readHubSettings(global.__db)).sync.on === false, [no1, no2]);
  var nt = await callCat({ action: 'pulse', _no_token: true });
  check('no sign-in → 401 (even the pulse)', nt._status === 401, nt);
  var ss = await callCat({ action: 'set_sync', on: true });
  check('the super admin switches the link on; it is written in the history', ss.ok && ss.sync.on === true && audits('category_sync_switch').length === 1, ss);
  var dz = await callCat({ action: 'decisions', from: '2026-01-01', to: '2026-10-31' });
  check('the list to decide: when the tax record cannot be read in full it says so and shows nothing (never a false \'all agree\')', dz.ok === false && dz._status === 503 && /could not be read in full/.test(dz.error), dz);

  console.log('4. the five screens use the one picker');
  var at = rd('src/components/AllTransactionsTab.jsx'); var br = rd('src/components/BankReviewTab.jsx'); var cb = rd('src/components/CompanyBooksTab.jsx');
  var pt = rd('src/components/accounting-portal/PortalTransactions.jsx'); var pie = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx'); var pk = rd('src/components/CategoryPicker.jsx');
  [['KTC transactions', at], ['Bank review', br], ['Transactions (Nextrade / RTM)', cb], ['Tax portal → Transactions', pt], ['Tax portal → Income & expenses', pie]].forEach(function (s) {
    check(s[0] + ': uses the shared picker and refreshes by itself', /from '\.\.?\/(\.\.\/)?CategoryPicker'|from '\.\/CategoryPicker'|from '\.\.\/CategoryPicker'/.test(s[1]) && /CategorySelect/.test(s[1]) && /useCategoryPulse\(/.test(s[1]));
  });
  // The company screen also supplies an explanatory note. Verify the count and save action independently of prop order.
  [[at,'onApply={applyBulk}'],[cb,'setCategory(selIds, k)'],[pt,'onApply={applyBulk}']].forEach(function (pair, index) {
    var bar = (pair[0].match(/<CategoryBulkBar\b[^>]*\/>/) || [''])[0];
    check('Apply to selected uses the selection count and save handler in ' + ['KTC','Nextrade / RTM','Tax portal'][index], bar.includes('count={selIds.length}') && bar.includes(pair[1]));
  });
  check('Undo bar on KTC transactions, Nextrade / RTM and the Tax portal', /<CategoryChangeBar change=\{lastChange\}/.test(at) && /<CategoryChangeBar change=\{lastChange\}/.test(cb) && /<CategoryChangeBar change=\{lastChange\}/.test(pt));
  check('the picker always shows the line’s current category, offers "new category", and the pulse asks every 30 seconds only while the page is visible',
    /value && !known && <option value=\{value\}>/.test(pk) && /➕ new category…/.test(pk) && /document\.visibilityState === 'hidden'/.test(pk) && H.CATEGORY_PULSE_MS === 30000);
  check('Bank review: a KTC line uses KTC’s one list; another company’s line keeps its own (never mixed)', /sel\.wave_business_id === US_WAVE_BUSINESS_ID \? <div/.test(br) && /CLASSIFICATIONS\.map/.test(br) && /screen: 'bank_review'/.test(br) && /category_source: 'classification' \}/.test(br));
  check('Bank review re-reads only the lines that changed (it holds up to 6,000)', /catHubB\.changed\(since\)/.test(br) && /if \(j\.too_many\) \{ load\(\); return; \}/.test(br));
  check('Nextrade / RTM: the hooks come before the "Unknown company" return (React order)', cb.indexOf('useCategoryPulse(catHubA.pulse') > 0 && cb.indexOf('useCategoryPulse(catHubA.pulse') < cb.indexOf("if (!comp) { return <div"));
  check('KTC transactions: the hooks come before the no-access return', at.indexOf('useCategoryPulse(') > 0 && at.indexOf('useCategoryPulse(') < at.indexOf('if (!canUse) {'));
  check('Tax portal → Transactions: KTC up to 31 Oct 2026 shows the book (tax record) lines, each says where it comes from; a tax-record line changes through set_wave_category',
    /view: viewAsk\(\)/.test(pt) && /wave: 'KTC Wave record', feed: 'Hub bank feed'/.test(pt) && /action: 'set_wave_category'/.test(pt) && /Not in the tax record/.test(pt));
  check('Tax portal → Transactions: Apply to selected sends what the screen showed for each line (nothing changes if it changed since)', /ids: ids, expected: expected, category_key: key, screen: 'portal_transactions'/.test(pt));
  check('Income & expenses names its screen in the history', /screen: 'portal_income_expenses'/.test(pie));
  check('the Hub ↔ tax record panel: super admin in the Hub, KTC in the Tax portal', /isSuperAdmin && decideOpen && <CategoryDecisions/.test(at) && /company === 'ktc' && mayReadCats && decideOpen && <CategoryDecisions dark=\{true\}/.test(pt));

  console.log('5. the server saves write the history; the rules of the code');
  var bw = rd('src/app/api/accounting/bank-write/route.js'); var cbr = rd('src/app/api/accounting/company-books/route.js'); var acc = rd('src/app/api/accounting/accountant/route.js');
  var ers = rd('src/app/api/accounting/expense-rules/route.js');
  check('Bank review’s save writes the history row (screen Bank review) and follows the tax record only when the link is on', /recordCategoryChange\(db, by, \{ company: 'ktc', screen: scrAHI/.test(bw) && /String\(body\.screen \|\| 'bank_review'\)/.test(bw) && /hubAHI\.sync\.on === true/.test(bw));
  check('Nextrade / RTM save writes the history rows and answers the change id', /recordCategoryChange\(/.test(cbr) && /change_id/.test(cbr));
  check('KTC save (bulk_classify) writes the history rows and follows the tax record only when the link is on', /recordCategoryChange\(db, by, \{ company: 'ktc', screen: scrAHI/.test(ers) && /hubAHI\.sync\.on === true/.test(ers));
  check('Tax portal: Apply to selected (at most 500 lines, each checked against what the screen showed); the book view only when asked', /if \(Array\.isArray\(body\.ids\)\)/.test(acc) && /idsM\.length > CATEGORY_MAX_LINES/.test(acc) && /body\.view === 'book'/.test(acc));
  var srv = [rd('src/lib/category-hub-server.js'), rd('src/lib/category-hub.js'), rd('src/app/api/accounting/categories/route.js')];
  check('server code: no template literals (SWC-safe), CRLF line ends', srv.every(function (s) { return s.indexOf('`') < 0 && s.indexOf('\r\n') >= 0; }));
  check('new screens keep CRLF', [pk, rd('src/components/CategoryDecisions.jsx')].every(function (s) { return s.indexOf('\r\n') >= 0; }));
  check('nothing is ever deleted: no delete() in the new server code', srv.every(function (s) { return !/\.delete\(\)/.test(s); }));
  check('a rule never marks a line Transfer, the panel never pairs by itself (lone transfers are listed only)', /lone: lone\.map/.test(srv[0]) && !/transfer_group_id: /.test(srv[0].substring(srv[0].indexOf('export async function categoryDecisions'), srv[0].indexOf('export async function decideCategory'))));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exitCode = 1; }
})().catch(function (e) { console.log('  ✗ test crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
