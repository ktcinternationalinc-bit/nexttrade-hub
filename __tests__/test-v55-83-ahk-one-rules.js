// v55.83-AHK — ONE rules system for KTC, Nextrade and RTM (Max 13 Dec 2026, plan B approved: "The rules should be in place where I'm
// creating rules, and they're creating rules for it by themselves … It should create the rules automatically, looking for keywords. I should
// be able to edit the rules"; "I should be able to see the rules").
// Runs the pure rules, KTC's rule engine and the Nextrade / RTM automatic fill on an in-memory database, the REAL categories route (rules,
// rule_save, rule_switch, rule_past, rule_apply_past, rules_run), the SQL file's text, and the three screens' source.
// Every name and amount here is made up ("Fixture …").
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};');
var orig = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return mockPath; } if (/lib[\/]verified-caller(.js)?$/.test(req)) { return path.join(__dirname, 'helpers', 'stub-verified-caller.js'); } return orig.apply(this, arguments); };
function rd(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var R = require(path.join(root, 'src/lib/category-rules.js'));
var L = require(path.join(root, 'src/lib/company-rule-learn.js'));
var ERS = require(path.join(root, 'src/lib/expense-rules-server.js'));
var AUTO = require(path.join(root, 'src/lib/company-rules-auto.js'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var NT = 'NEXTRADE_BOOKS'; var RTM = 'RTM_BOOKS';
function id(n) { return '22222222-2222-4222-8222-' + String(1000000000000 + n).substring(1); }
function tx(n, name, o) { return Object.assign({ id: id(n), name: name, merchant_name: null, direction: 'out', classification: null, category_source: null, category_verified: false, review_status: 'unreviewed',
  amount_abs: 50, date: '2026-11-20', posted_date: '2026-11-20', pending: false, account_id: 'acct-fixture-1', wave_business_id: US, transfer_group_id: null, company_category: null, company_category_source: null }, o || {}); }
var tick = 0;
function freshDb() {
  var db = new MemDB({
    users: [{ id: 'u1', role: 'super_admin', name: 'Fixture Owner' }, { id: 'u3', role: 'employee', name: 'Fixture Nobody' }], module_permissions: [],
    expense_categories: [{ key: 'utilities', label: 'Fixture Utilities', kind: 'expense', sort: 1 }, { key: 'rent', label: 'Fixture Rent', kind: 'expense', sort: 2 },
      { key: 'sales', label: 'Fixture Sales', kind: 'income', sort: 3 }, { key: 'transfer', label: 'Transfer', kind: 'transfer', sort: 9 }],
    company_categories: [{ company_id: RTM, key: 'fees', label: 'Fixture Fees', kind: 'expense', active: true, sort: 1, direction: 'out', is_payroll: false },
      { company_id: RTM, key: 'own_transfer', label: 'Own transfer', kind: 'transfer', active: true, sort: 2, direction: 'any', is_payroll: false },
      { company_id: RTM, key: 'staff', label: 'Fixture Staff', kind: 'expense', active: true, sort: 3, direction: 'out', is_payroll: true },
      { company_id: NT, key: 'supplies', label: 'Fixture Supplies', kind: 'expense', active: true, sort: 1, direction: 'out', is_payroll: false, makes_ktc_bill: true },
      { company_id: NT, key: 'bankfee', label: 'Fixture Bank fee', kind: 'expense', active: true, sort: 2, direction: 'out', is_payroll: false, makes_ktc_bill: false }],
    company_rules: [], company_category_map: [], company_ktc_bill_cutoff: [], us_expense_rules: [], hub_audit_log: [], app_settings: [],
    plaid_accounts: [{ plaid_account_id: 'acct-fixture-1', name: 'Fixture Checking', mask: '0001', wave_business_id: US, is_private: false },
      { plaid_account_id: 'acct-fixture-2', name: 'Fixture Card', mask: '0002', wave_business_id: US, is_private: false },
      { plaid_account_id: 'acct-rtm-1', name: 'Fixture RTM Bank', mask: '0003', wave_business_id: RTM, is_private: false }],
    bank_transactions: [
      tx(1, 'FIXTURE POWER CO 0001'), tx(2, 'FIXTURE POWER CO 0002', { direction: 'in' }), tx(3, 'FIXTURE POWER CO 0003', { classification: 'rent', category_source: 'classification' }),
      tx(4, 'FIXTURE POWER CO 0004', { classification: 'sales', category_source: 'rule' }), tx(5, 'FIXTURE POWER CO BIG', { amount_abs: 900 }),
      tx(6, 'FIXTURE POWER CO TAKEN OFF', { category_source: 'cleared' }), tx(7, 'FIXTURE POWER CO 0007', { classification: 'sales', category_source: 'classification' }),
      tx(20, 'FIXTURE RTM BANK FEE 77', { wave_business_id: RTM, account_id: 'acct-rtm-1' }),
      tx(21, 'FIXTURE RTM BANK FEE 78', { wave_business_id: RTM, account_id: 'acct-rtm-1', company_category_source: 'manual' }),
      tx(22, 'FIXTURE RTM STAFF PAY', { wave_business_id: RTM, account_id: 'acct-rtm-1' }),
      tx(30, 'FIXTURE NT SUPPLIER INC', { wave_business_id: NT }), tx(31, 'FIXTURE NT BANK CHARGE', { wave_business_id: NT })]
  });
  db.hooks = { hub_audit_log: { insert: function (r) { if (!r.at) { tick++; r.at = new Date(Date.now() - 60000 + tick * 10).toISOString(); } } } };
  // the guarded database step, as sql/v55-83-VK-rule-apply-guard.sql + hub_company_categorize do it (a person is required: HUB_GUARD)
  db.rpc = function (name, args) {
    if (name === 'hub_company_books_installed' || name === 'hub_company_rule_guard_installed') { return Promise.resolve({ data: true, error: null }); }
    if (name === 'hub_company_categorize_with_mapping') { return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }); }
    if (name === 'hub_company_categorize_if_open' || name === 'hub_company_categorize') {
      var p = args.p; var ln = db.t.bank_transactions.filter(function (t) { return t.id === p.line_id; })[0];
      if (!p.actor) { return Promise.resolve({ data: null, error: { message: 'HUB_GUARD: no signed-in person.' } }); }
      if (name === 'hub_company_categorize_if_open' && ln.company_category) { return Promise.resolve({ data: { ok: true, skipped: true, why: 'already_categorized' }, error: null }); }
      ln.company_category = p.category_key; ln.company_category_source = p.category_key ? (name === 'hub_company_categorize_if_open' ? 'rule' : (p.source || 'manual')) : null; ln.company_category_by = p.actor;
      return Promise.resolve({ data: { action: 'none' }, error: null });
    }
    if (name === 'hub_bank_ledger_posted') { return Promise.resolve({ data: [], error: null }); }
    return Promise.resolve({ data: null, error: { message: 'Could not find the function ' + name } });
  };
  global.__db = db; return db;
}
function row(n) { return global.__db.t.bank_transactions.filter(function (t) { return t.id === id(n); })[0]; }
function audits(action) { return global.__db.t.hub_audit_log.filter(function (a) { return a.action === action; }); }

(async function () {
  console.log('1. the pure rules');
  check('money in / out: an "out" rule never fits money in; "any" fits both', R.ruleFits({ direction: 'out' }, { direction: 'out' }) && !R.ruleFits({ direction: 'out' }, { direction: 'in' }) && R.ruleFits({ direction: 'any' }, { direction: 'in' }));
  check('the bank account and the amount range must fit; a rule saved before the AHK update (no fields) fits every line, as before',
    !R.ruleFits({ account_id: 'a1' }, { account_id: 'a2' }) && R.ruleFits({ amount_min: 10, amount_max: 60 }, { amount_abs: 50 }) && !R.ruleFits({ amount_max: 49.99 }, { amount_abs: 50 }) && R.ruleFits({}, { direction: 'in', amount_abs: 1 }));
  check('a rule never gives a transfer: KTC "transfer", Nextrade / RTM own_transfer / card_payment, any kind "transfer"',
    R.isTransferCategory('ktc', 'transfer') && R.isTransferCategory('rtm', 'card_payment') && R.isTransferCategory('nextrade', 'own_transfer') && R.isTransferCategory('ktc', { key: 'x', kind: 'transfer' }) && !R.isTransferCategory('ktc', 'rent'));
  var cats = [{ key: 'rent', label: 'Rent', active: true }, { key: 'transfer', label: 'Transfer', kind: 'transfer', active: true }];
  check('Save is refused for a transfer, a min above max, no words, no category',
    /never marks a line as a transfer/.test(R.ruleProblem('ktc', { keyword: 'x y', category_key: 'transfer' }, cats)) && /bigger/.test(R.ruleProblem('ktc', { keyword: 'xyz', category_key: 'rent', amount_min: 9, amount_max: 3 }, cats)) &&
    /words/.test(R.ruleProblem('ktc', { keyword: ' ', category_key: 'rent' }, cats)) && /category/.test(R.ruleProblem('ktc', { keyword: 'xyz' }, cats)) && R.ruleProblem('ktc', { keyword: 'xyz', category_key: 'rent' }, cats) === null);
  check('the words a pick teaches: digits, dates and month names left out (KTC)', R.ruleKeywordOf({ name: 'FIXTURE PSEG NOV 12/01 #44521 PAYMENT' }) === 'fixture pseg payment', R.ruleKeywordOf({ name: 'FIXTURE PSEG NOV 12/01 #44521 PAYMENT' }));
  check('… and the same for Nextrade / RTM (a month name ends the words, like a number)', L.learnMatchText({ name: 'FIXTURE PSEG NOV 1234' }) === 'fixture pseg', L.learnMatchText({ name: 'FIXTURE PSEG NOV 1234' }));
  check('"Apply to past lines": no category / another rule → ticked; a person’s pick → NOT ticked',
    R.pastKind({ classification: null }, 'ktc') === 'blank' && R.pastKind({ classification: 'x', category_source: 'rule' }, 'ktc') === 'rule' && R.pastKind({ company_category: 'x', company_category_source: 'manual' }, 'rtm') === 'person' &&
    R.pastTicked('blank') && R.pastTicked('rule') && !R.pastTicked('person'));
  var v = R.ruleView('rtm', { id: 'r1', match_text: 'fixture fee', category_key: 'fees', direction: 'out', hit_count: 4, source: 'learned', created_by: 'u1' }, { u1: 'Fixture Owner' });
  check('one shape for every company: words, in / out, category, learned, who, lines filled', v.keyword === 'fixture fee' && v.direction === 'out' && v.category_key === 'fees' && v.source === 'learned' && v.who === 'Fixture Owner' && v.filled === 4, v);

  console.log('2. KTC: the rule engine');
  freshDb();
  var lt = await ERS.learnRule(global.__db, 'FIXTURE OWN MOVE', 'transfer', 'u1', row(1));
  check('a transfer pick teaches no rule (a transfer has two sides)', lt.skipped === 'transfer' && global.__db.t.us_expense_rules.length === 0, lt);
  var ld = await ERS.learnRule(global.__db, 'FIXTURE POWER CO 0001', 'utilities', 'u1', row(1));
  var learnedRule = global.__db.t.us_expense_rules[0];
  check('a pick on a money-out line teaches a rule for money out (the line’s in / out is kept)', !!ld.learned && learnedRule && learnedRule.direction === 'out' && learnedRule.source === 'learned', [ld, learnedRule]);
  var ap = await ERS.applyExpenseRules(global.__db, 500);
  check('the automatic run fills only blank money-out lines the rule fits: not the money-in line, not a person’s pick, not a line a person took the category off',
    row(1).classification === 'utilities' && row(5).classification === 'utilities' && row(2).classification === null && row(3).classification === 'rent' && row(6).classification === null && row(1).category_source === 'rule', [ap, row(2), row(6)]);
  freshDb();
  global.__db.t.us_expense_rules.push({ id: id(900), match_text: 'fixture power co', match_mode: 'phrase', classification: 'transfer', auto_apply: true, active: true, source: 'manual', hit_count: 0, direction: 'any' });
  global.__db.t.us_expense_rules.push({ id: id(901), match_text: 'fixture power', match_mode: 'phrase', classification: 'utilities', auto_apply: true, active: true, source: 'manual', hit_count: 0, direction: 'any', amount_max: 100 });
  await ERS.applyExpenseRules(global.__db, 500);
  check('an old rule that names "transfer" never writes, and an amount range keeps the $900 line out', row(1).classification === 'utilities' && row(5).classification === null, [row(1).classification, row(5).classification]);

  console.log('3. Nextrade / RTM fill blank lines by themselves');
  freshDb();
  global.__db.t.company_rules.push({ id: id(500), company_id: RTM, match_text: 'fixture rtm bank fee', match_mode: 'phrase', category_key: 'fees', direction: 'out', active: true, hit_count: 0, created_by: 'u1', updated_by: 'u1' });
  global.__db.t.company_rules.push({ id: id(501), company_id: RTM, match_text: 'fixture rtm staff', match_mode: 'phrase', category_key: 'staff', direction: 'out', active: true, hit_count: 0, created_by: 'u1', updated_by: 'u1' });
  global.__db.t.company_rules.push({ id: id(502), company_id: RTM, match_text: 'fixture rtm', match_mode: 'phrase', category_key: 'own_transfer', direction: 'any', active: true, hit_count: 0, created_by: 'u1', updated_by: 'u1' });
  var af = await AUTO.autoFillCompany(global.__db, 'rtm', { source: 'timer' });
  check('RTM: the blank line gets the rule’s category through the guarded step, acting for the rule’s owner', row(20).company_category === 'fees' && row(20).company_category_source === 'rule' && row(20).company_category_by === 'u1' && af.filled === 1, [af, row(20)]);
  check('… never a line a person touched (category taken off), never a payroll category, never a transfer rule', row(21).company_category === null && row(22).company_category === null && af.waiting_payroll === 1, [row(21), row(22), af]);
  var hist = audits('category_change').filter(function (a) { return a.entity_id === id(20); });
  check('the line’s history says the Hub did it (automatic), from the rules', hist.length === 1 && hist[0].actor_id === null && hist[0].details.screen === 'rules' && hist[0].details.after === 'fees', hist);
  check('the rule counts the line it filled', global.__db.t.company_rules[0].hit_count === 1, global.__db.t.company_rules[0]);
  global.__db.t.company_rules.push({ id: id(510), company_id: NT, match_text: 'fixture nt supplier', match_mode: 'phrase', category_key: 'supplies', direction: 'out', active: true, hit_count: 0, created_by: 'u1', updated_by: 'u1' });
  global.__db.t.company_rules.push({ id: id(511), company_id: NT, match_text: 'fixture nt bank charge', match_mode: 'phrase', category_key: 'bankfee', direction: 'out', active: true, hit_count: 0, created_by: 'u1', updated_by: 'u1' });
  var an = await AUTO.autoFillCompany(global.__db, 'nextrade', { source: 'timer' });
  check('Nextrade: a line whose category makes a KTC bill waits for a person (counted); the bank fee is filled', row(30).company_category === null && an.waiting_bill === 1 && row(31).company_category === 'bankfee', [an, row(30), row(31)]);
  freshDb();
  var rr = await ERS.runRulesAndRecord(global.__db, 'timer');
  check('the 15-minute run and the bank-sync run now cover Nextrade and RTM too (recorded with the run)', rr.recorded && rr.recorded.companies && typeof rr.recorded.companies.rtm === 'number', rr.recorded);

  console.log('4. the real route: one Rules page');
  freshDb();
  var cr = require(path.join(root, 'src/app/api/accounting/categories/route.js'));
  var signIn = require('./helpers/test-sign-in');
  async function callCat(body, user) { var res = await cr.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user || 'u1' }, body)); }, headers: signIn.signedHeaders(user || 'u1') }); var j = await res.json(); j._status = res.status; return j; }
  var t1 = await callCat({ action: 'rule_save', company: 'ktc', rule: { keyword: 'fixture power co', category_key: 'transfer' } });
  check('a rule for "transfer" is refused, nothing saved', t1._status === 400 && /transfer/.test(t1.error) && global.__db.t.us_expense_rules.length === 0, t1);
  var s1 = await callCat({ action: 'rule_save', company: 'ktc', rule: { keyword: 'fixture power co', category_key: 'utilities', direction: 'out', amount_max: '100' } });
  var saved = global.__db.t.us_expense_rules[0];
  check('a new KTC rule: written by a person, money out, up to $100 — and it fills the blank lines it fits right away ("on save")',
    s1.ok && s1.created && saved && saved.source === 'manual' && saved.direction === 'out' && saved.amount_max === 100 && row(1).classification === 'utilities' && row(5).classification === null && row(2).classification === null && s1.filled >= 1, [s1, saved]);
  check('the save is in the history (who, before, after)', audits('category_rule_saved').length === 1 && audits('category_rule_saved')[0].details.after.category_key === 'utilities', audits('category_rule_saved'));
  var ls = await callCat({ action: 'rules', company: 'ktc' });
  check('the Rules page lists it: words, in / out, amount, category, written by a person, who, lines filled, on', ls.ok && ls.rules.length === 1 && ls.rules[0].direction === 'out' && ls.rules[0].who === 'Fixture Owner' && ls.rules[0].active === true && ls.sql_ready === true && ls.accounts.length === 2, ls);
  var ps = await callCat({ action: 'rule_past', company: 'ktc', id: saved.id });
  var kinds = {}; (ps.lines || []).forEach(function (l) { kinds[l.text.split(' ').pop()] = l.kind; });
  check('on save the line another rule had filled follows the new rule (as KTC’s rules always did); a person’s pick does not', row(4).classification === 'utilities' && row(3).classification === 'rent', [row(4), row(3)]);
  check('"Apply to past lines" lists first: the people’s picks (not ticked); never the money-in line or the $900 line', ps.ok && kinds['0003'] === 'person' && kinds['0007'] === 'person' && !kinds['0002'] && !kinds.BIG && !kinds['0004'], ps);
  var a1 = await callCat({ action: 'rule_apply_past', company: 'ktc', id: saved.id, picks: [{ id: id(3), expected: 'rent' }, { id: id(7), expected: 'rent' }] });
  check('only the ticked lines change, each only if it still has the category the list showed (the stale one is left)', a1.ok && a1.changed === 1 && row(3).classification === 'utilities' && row(3).category_source === 'classification' && row(7).classification === 'sales' && a1.skipped.length === 1 && a1.skipped[0].why === 'changed' && !!a1.change_id, a1);
  var e1 = await callCat({ action: 'rule_save', company: 'ktc', rule: { id: saved.id, keyword: 'fixture power', category_key: 'utilities', direction: 'any' } });
  check('every rule can be changed (the words and in / out here)', e1.ok && !e1.created && global.__db.t.us_expense_rules[0].match_text === 'fixture power' && global.__db.t.us_expense_rules[0].direction === 'any', [e1, global.__db.t.us_expense_rules[0]]);
  var d1 = await callCat({ action: 'rule_switch', company: 'ktc', id: saved.id, on: false, deleted: true });
  check('"Delete" switches the rule off and keeps it (row still there, history says deleted)', d1.ok && global.__db.t.us_expense_rules.length === 1 && global.__db.t.us_expense_rules[0].active === false && audits('category_rule_deleted').length === 1, d1);
  var o1 = await callCat({ action: 'rule_switch', company: 'ktc', id: saved.id, on: true });
  check('… and it can be switched on again', o1.ok && global.__db.t.us_expense_rules[0].active === true, o1);
  var n3 = await callCat({ action: 'rules', company: 'ktc' }, 'u3');
  check('someone without the right sees no rules (403)', n3._status === 403, n3);
  var c1 = await callCat({ action: 'rule_save', company: 'rtm', rule: { keyword: 'fixture rtm bank fee', category_key: 'fees', direction: 'out', account_id: 'acct-rtm-1' } });
  check('an RTM rule with its bank account: saved, and the blank line filled right away by the guarded step', c1.ok && row(20).company_category === 'fees' && global.__db.t.company_rules[0].account_id === 'acct-rtm-1' && global.__db.t.company_rules[0].source === 'manual', [c1, row(20)]);
  var c2 = await callCat({ action: 'rule_save', company: 'rtm', rule: { keyword: 'fixture rtm', category_key: 'own_transfer' } });
  var c3 = await callCat({ action: 'rule_save', company: 'rtm', rule: { keyword: 'fixture rtm bank fee two', category_key: 'fees', account_id: 'acct-fixture-1' } });
  check('RTM: a transfer rule is refused; another company’s bank account is refused', c2._status === 400 && c3._status === 400, [c2, c3]);
  var rn = await callCat({ action: 'rules_run', company: 'rtm' });
  check('"Run the rules now" runs the same blank-only fill', rn.ok && typeof rn.filled === 'number', rn);

  console.log('5. the screens, the SQL and the rules of the code');
  var panel = rd('src/components/CategoryRulesPanel.jsx');
  check('the Rules page shows every field Max asked for and calls the one route', /Words on the line/.test(panel) && /In \/ out/.test(panel) && /Bank account/.test(panel) && /Amount/.test(panel) && /Lines filled/.test(panel) && /On \/ off/.test(panel) &&
    /RULE_SOURCE_WORDS/.test(panel) && /Apply to past lines/.test(panel) && /'rule_past'/.test(panel) && /'rule_apply_past'/.test(panel) && /'rule_switch'/.test(panel) && /Delete/.test(panel));
  check('Hub → Accounting → Categories & rules shows it for KTC, Nextrade and RTM (KTC’s own tools kept, folded)', /<CategoryRulesPanel companies=\{\['ktc', 'nextrade', 'rtm'\]\} company="ktc" \/>/.test(rd('src/components/ExpenseRulesTab.jsx')) && /<details><summary[^>]*>KTC’s rule tools/.test(rd('src/components/ExpenseRulesTab.jsx')));
  check('Hub → Nextrade / RTM → Rules shows it (the books’ own list kept, folded)', /<CategoryRulesPanel key=\{companyKey\} companies=\{\[companyKey\]\}/.test(rd('src/components/CompanyBooksTab.jsx')));
  var pie = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx');
  check('Tax portal → Income & expenses → Rules shows the same page (dark), with the person’s change right', (pie.match(/<CategoryRulesPanel key=\{company\} dark=\{true\}/g) || []).length === 2 && /canChange=\{mayRuleEdit\}/.test(pie) && !/<RulesBox /.test(pie));
  check('a pick in the Tax portal teaches a rule too', (rd('src/app/api/accounting/accountant/route.js').match(/await learnFromPick\(/g) || []).length === 3);
  var sql = rd('sql/v55-83-AHK-one-rules-system.sql'); var rb = rd('sql/v55-83-AHK-one-rules-system-ROLLBACK.sql');
  check('the SQL only adds (no drop of a table or column, no delete); its undo only takes off the checks', !/drop\s+(table|column)/i.test(sql) && !/\bdelete\s+from\b/i.test(sql) && /add column if not exists direction/.test(sql) &&
    !/drop\s+(table|column)/i.test(rb) && !/\bdelete\s+from\b/i.test(rb) && /drop constraint if exists us_expense_rules_direction_chk/.test(rb));
  ['src/lib/category-rules.js', 'src/lib/category-rules-server.js', 'src/lib/company-rules-auto.js', 'src/app/api/accounting/categories/route.js'].forEach(function (f) {
    var s = rd(f);
    check(f + ': no template literals, CRLF, nothing deleted', s.indexOf('`') < 0 && /\r\n/.test(s) && !/\n(?!\r)/.test(s.split('\r\n').join('')) && !/\.delete\(/.test(s));
  });
  console.log(pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });
