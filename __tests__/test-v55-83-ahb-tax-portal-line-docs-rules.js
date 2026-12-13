// v55.83-AGZ — the Tax portal's Income & expenses: each line's documents and category rules from the Tax portal (Max 12 Dec 2026):
//   "it should be facilitated where they integrated with the documents"   "how we can create the rules in the tax portal"
// Checks (every name, number and amount here is made up):
//   1. the lines carry what the server needs to find their documents (Hub bank line / KTC Wave numbers / nothing for Nextrade's Wave history)
//      and what "Make a rule" starts from (Hub bank lines only, never a private account's line); questions of at most 300 lines
//   2. the rules: the SAME requests the Hub's own rules screens send (KTC expense rules / Nextrade & RTM company rules), the plain sentence
//   3. the accountant route: line_documents — Reports opens the list, each file keeps its own switch; another company, a duplicate, a
//      private account, a deleted bill, an Egypt invoice and anything before the window stay out; no storage path ever leaves the server;
//      line_file_open — checked again, a history line first, a 60-second link; the rules flags in scope (an accountant never gets rules)
//   4. the statements route: line_statements — the saved statement PDFs whose dates hold the line's date, with that route's own rights
//   5. the screen: the Documents cell and row, Make a rule, Rules (rendered with made-up lines), and the source rules
//   node __tests__/test-v55-83-ahb-tax-portal-line-docs-rules.js
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'anon-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
console.log('Tax portal: documents on each line, rules from the Tax portal');

// the sign-in stub BEFORE anything imports it (the accountant route uses authorizeBankVisibility)
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var stubPath = path.join(__dirname, '.agz-bv-stub.js');
fs.writeFileSync(stubPath, 'function E(m,s){var e=new Error(m);e.status=s;return e;}\nmodule.exports = { BankVisibilityError: function(){}, identityFromBearerToken: function () { return Promise.reject(E("no",401)); }, rememberedRequestIdentity: function () { return null; },\n' +
  ' authorizeBankVisibility: function () { var w = global.__AGZ_WHO; return Promise.resolve(Object.assign({ db: global.__AGZ_DB, authUserId: "a", profileId: w.profileId || "p1" }, w)); } };\n');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function () { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r; };

var IE = require(path.join(root, 'src/lib/portal-income-expenses.js'));
var RL = require(path.join(root, 'src/lib/portal-line-rules.js'));
var LD = require(path.join(root, 'src/lib/portal-line-docs-server.js'));
var BO = require(path.join(root, 'src/lib/business-of.js'));
var FENCE = require(path.join(root, 'src/lib/accountant-fence.js'));
var PH = require('./helpers/accounting-portal-source');
var React = require('react'); var RDS = require('react-dom/server');
var US = BO.US_WAVE_BUSINESS_ID; var NT = 'NEXTRADE_BOOKS'; var RTM = 'RTM_BOOKS';
function U(n) { return '7a000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); }

// ---------- 1. the lines ----------
console.log('1. what each line carries for its documents and for a rule');
var cats = [{ key: 'freight', label: 'Freight', kind: 'expense' }];
var bl = IE.ieLinesFromBank([
  { id: U(1), posted_date: '2026-07-02', direction: 'out', amount_abs: 15, company_category: null, account_id: 'acc1', name: 'SAMPLE FREIGHT CO 4411', merchant_name: 'Sample Freight' },
  { id: U(2), posted_date: '2026-07-03', direction: 'out', amount_abs: 20, company_category: 'freight', account_id: 'accP', name: 'PRIVATE CARD SHOP' },
  { id: U(3) + ':freight', source_transaction_id: U(3), split_category: true, posted_date: '2026-07-04', direction: 'out', amount_abs: 5, company_category: 'freight', account_id: 'acc1', name: 'SPLIT LINE' },
  { id: 'ktcwave-9', posted_date: '2026-07-05', direction: 'in', amount_abs: 9, company_category: 'freight', account_id: 'ktcwave:0001', name: 'SEND' }], cats, { acc1: '••0001' }, { accP: true });
check('a Hub bank line: its documents are asked by its id; a rule starts from it (no category yet → the server checks the line)', bl[0].doc.kind === 'bank' && bl[0].doc.id === U(1) && bl[0].rule && bl[0].rule.line_id === U(1) && bl[0].rule.blank === true && bl[0].rule.direction === 'out', bl[0]);
check('a line of a private account: documents yes, a rule never (rules are shared across the company)', bl[1].doc.id === U(2) && bl[1].rule === null);
check('a split part asks for its bank line’s documents; a rule from it never claims the line is waiting', bl[2].doc.id === U(3) && bl[2].rule.line_id === U(3) && bl[2].rule.blank === false);
check('KTC’s Wave send to RTM is not a Hub bank line: no documents, said why, no rule', bl[3].doc === null && /not a Hub bank line/.test(bl[3].no_doc) && bl[3].rule === null);
var wl = IE.ieLinesFromWave([{ posted_date: '2025-03-10', month_start: '2025-03-01', source_row: 4, account_name: 'Freight', description: 'Truck', vendor: 'Sample Trucking', bill_number: 'B-100', debit_minor: 1000, credit_minor: 0, wave_transaction_id: 'T1' },
  { posted_date: '2025-03-11', month_start: '2025-03-01', source_row: 5, account_name: 'Sales', customer: 'Sample Buyer', invoice_number: '9001', debit_minor: 0, credit_minor: 500, wave_transaction_id: 'T2' },
  { posted_date: '2025-03-12', month_start: '2025-03-01', source_row: 6, account_name: 'Meals', description: 'Lunch', debit_minor: 5, credit_minor: 0, wave_transaction_id: 'T3' }]);
check('a KTC Wave line with a bill / invoice number asks the Hub for it (with the vendor / customer on the line)', wl[0].doc.kind === 'wave' && wl[0].doc.bill === 'B-100' && wl[0].doc.party === 'Sample Trucking' && wl[1].doc.invoice === '9001' && wl[1].doc.party === 'Sample Buyer');
check('a KTC Wave line with no number: nothing to look up, said plainly; Wave lines never get a rule', wl[2].doc === null && /no bill or invoice number/.test(wl[2].no_doc) && wl.every(function (l) { return l.rule === null; }));
var cl = IE.ieLinesFromCash([{ import_id: 7, source_row: 3, posted_date: '2025-05-02', account_name: 'Supplies', description: 'pens', debit_minor: 500, credit_minor: 0 }]);
check('a Nextrade Wave history line: no number, so no document — said plainly; no rule', cl[0].doc === null && /Nextrade’s Wave history lines carry no bill or invoice number/.test(cl[0].no_doc) && cl[0].rule === null);
check('the words for "none" are plain', IE.IE_NO_DOC === 'No document in the Hub');
var many = []; for (var mi = 0; mi < 650; mi++) { many.push({ doc: { kind: 'bank', id: U(1000 + mi) } }); }
many.push({ doc: { kind: 'bank', id: U(1000) } }); many.push(wl[0]); many.push(cl[0]);
var qs = IE.ieDocRefs(many, {});
check('questions of at most 300 lines; the same line is asked once; a line with nothing to look up is never asked', qs.length === 3 && qs[0].keys.length === 300 && qs[2].keys.length === 51 && qs[2].wave.length === 1 && qs[2].waveKeys[0] === IE.ieDocKey(wl[0]), qs.map(function (q) { return q.keys.length; }));
var asked = {}; qs[0].keys.forEach(function (k) { asked[k] = true; });
check('lines already asked are not asked again', IE.ieDocRefs(many, asked).reduce(function (s, q) { return s + q.keys.length; }, 0) === 351);
var q1 = IE.ieDocRefs([bl[0], wl[0], wl[1]], {})[0];
var mg = IE.ieDocsMerge(q1, { bank_docs: {}, wave_docs: [[{ kind: 'bill', id: 'b' }], []] }, (function () { var s = {}; s[U(1)] = [{ kind: 'statement', file_id: 'f' }]; return s; })());
check('answers merge per line: the bank line gets its statement PDF, each Wave line its own answer (in order)', mg[IE.ieDocKey(bl[0])].length === 1 && mg[IE.ieDocKey(bl[0])][0].kind === 'statement' && mg[IE.ieDocKey(wl[0])][0].kind === 'bill' && mg[IE.ieDocKey(wl[1])].length === 0, mg);

// ---------- 2. the rules ----------
console.log('2. rules: the Hub’s own requests');
var dN = RL.ieRuleDraft(bl[0].rule, 'nextrade');
check('Make a rule (Nextrade): the words that name who was paid, all keywords, the line’s direction; lineId because it has no category yet', dN.match_text === 'sample freight' && dN.match_mode === 'all_keywords' && dN.direction === 'out' && dN.lineId === U(1), dN);
var dR = RL.ieRuleDraft(bl[2].rule, 'rtm');
check('Make a rule (RTM): a phrase (RTM rules match phrases only), its category, no lineId for a line that already has one', dR.match_mode === 'phrase' && dR.category_key === 'freight' && dR.lineId === null, dR);
var sN = RL.ieRuleSaveRequest('nextrade', dN);
check('Nextrade saves through the company books route, exactly as its Rules screen: save_rule { company, rule { lineId, match_text, match_mode, category_key, direction } }', sN.url === '/api/accounting/company-books' && sN.body.action === 'save_rule' && sN.body.company === 'nextrade' && sN.body.rule.lineId === U(1) && sN.body.rule.direction === 'out' && !('user_id' in sN.body), sN);
var sR = RL.ieRuleSaveRequest('rtm', { match_text: 'abc', match_mode: 'any_keyword', category_key: 'freight', direction: 'any' });
check('RTM never sends keywords (phrase only, as the Hub)', sR.body.rule.match_mode === 'phrase');
var sK = RL.ieRuleSaveRequest('ktc', RL.ieRuleEdit({ id: 'r1', match_text: 'acme', match_mode: 'phrase', category_key: 'office', auto_apply: true, third_party_payer: 'Sample Co' }));
check('KTC saves through the expense rules route as the Hub: save_rule { payload { id, classification, auto_apply, active, third_party_payer kept } }', sK.url === '/api/accounting/expense-rules' && sK.body.action === 'save_rule' && sK.body.payload.id === 'r1' && sK.body.payload.classification === 'office' && sK.body.payload.active === true && sK.body.payload.third_party_payer === 'Sample Co', sK);
check('KTC without a paid-through company leaves that field out (never cleared from here)', !('third_party_payer' in RL.ieRuleSaveRequest('ktc', { match_text: 'acme', match_mode: 'phrase', category_key: 'office' }).body.payload));
var offK = RL.ieRuleOnOffRequest('ktc', { id: 'r1' }, false); var onK = RL.ieRuleOnOffRequest('ktc', { id: 'r1', match_text: 'acme', match_mode: 'phrase', category_key: 'office' }, true);
var offN = RL.ieRuleOnOffRequest('nextrade', { id: 'r2' }, false);
check('remove / restore: KTC deactivate_rule / save_rule again; Nextrade & RTM rule_active — rules are switched off, never erased', offK.body.action === 'deactivate_rule' && offK.body.payload.id === 'r1' && onK.body.action === 'save_rule' && onK.body.payload.active === true &&
  offN.body.action === 'rule_active' && offN.body.active === false && offN.body.id === 'r2' && offN.body.company === 'nextrade');
check('lists: KTC "list" (rules + categories), Nextrade "rules" + "categories"', RL.ieRulesListRequest('ktc').body.action === 'list' && RL.ieRulesListRequest('rtm').body.action === 'rules' && RL.ieRuleCatsRequest('nextrade').body.action === 'categories');
check('Save waits for a real match and a category', /at least 3/.test(RL.ieRuleProblem('rtm', { match_text: 'ab', match_mode: 'phrase', category_key: 'x' })) && RL.ieRuleProblem('rtm', { match_text: 'abc', match_mode: 'phrase', category_key: '' }) === 'Pick the category.' && RL.ieRuleProblem('nextrade', { match_text: 'abc def', match_mode: 'all_keywords', category_key: 'x' }) === null);
var ch = RL.ieRuleCatChoices([{ key: 'a', label: 'Out cat', direction: 'out' }, { key: 'b', label: 'In cat', direction: 'in' }, { key: 'c', label: 'Any cat', direction: 'any' }, { key: 'd', label: 'Off', direction: 'out', active: false }], 'out');
check('a rule offers only switched-on categories whose direction fits', ch.map(function (c) { return c.key; }).join(',') === 'c,a');
var kr = RL.ieRulesOf('ktc', { rules: [{ id: 'r1', match_text: 'acme', classification: 'office', active: true, hit_count: 3 }] });
check('KTC rules read in one shape (category = classification)', kr[0].category_key === 'office' && kr[0].hits === 3 && kr[0].direction === 'any');
check('the plain sentence: rules apply to Hub bank lines only, never the Wave history; and when each company’s rules apply', RL.IE_RULES_SENTENCE === 'Rules apply to Hub bank lines only — never to the Wave history.' &&
  /as soon as it is saved/.test(RL.IE_RULE_WHEN.ktc) && /Apply rules to uncategorized/.test(RL.IE_RULE_WHEN.nextrade) && /Apply rules to uncategorized/.test(RL.IE_RULE_WHEN.rtm));
check('neither rules route lets an accountant in (the fence is unchanged)', FENCE.ACCOUNTANT_ALLOWED_API.indexOf('/api/accounting/expense-rules') < 0 && FENCE.ACCOUNTANT_ALLOWED_API.indexOf('/api/accounting/company-books') < 0);

// ---------- 3 + 4. the routes ----------
var T = {}; var SIGNED = []; var RPCS = [];
function qb(table) {
  var f = []; var single = false; var row = null; var api = {};
  api.select = function () { return api; };
  api.eq = function (c, v) { f.push(function (r) { return r[c] === v; }); return api; };
  api.neq = function (c, v) { f.push(function (r) { return r[c] !== v; }); return api; };
  api.in = function (c, a) { f.push(function (r) { return (a || []).indexOf(r[c]) >= 0; }); return api; };
  api.is = function (c, v) { f.push(function (r) { return v === null ? (r[c] === null || r[c] === undefined) : r[c] === v; }); return api; };
  api.gte = function (c, v) { f.push(function (r) { return r[c] >= v; }); return api; };
  api.lte = function (c, v) { f.push(function (r) { return r[c] <= v; }); return api; };
  ['order', 'limit', 'range', 'or', 'not'].forEach(function (m) { api[m] = function () { return api; }; });
  api.insert = function (r) { row = r; return api; };
  api.maybeSingle = function () { single = true; return api; };
  api.then = function (res, rej) {
    var out;
    if (row && table === 'hub_audit_log' && global.__AUDIT_FAIL) { out = { data: null, error: { message: 'audit store down' } }; }
    else if (row) { (T[table] = T[table] || []).push(row); out = { data: null, error: null }; }
    else { var rows = (T[table] || []).filter(function (r) { return f.every(function (fn) { return fn(r); }); }); out = single ? { data: rows[0] || null, error: null } : { data: rows, error: null }; }
    return Promise.resolve(out).then(res, rej);
  };
  return api;
}
var ACCTS = [
  { company_id: NT, account_key: 'bank:0001:samplebank', kind: 'bank', last_four: '0001', bank_name: 'Sample Bank', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['acc1'] },
  { company_id: NT, account_key: 'card:0002:samplebank', kind: 'card', last_four: '0002', bank_name: 'Sample Bank', is_private: true, payroll_account: false, source: 'feed', feed_ids: ['accP'] },
];
var DB = { from: qb, rpc: function (name, a) {
  RPCS.push(name);
  if (name === 'acct_stmt_account_list') { return Promise.resolve({ data: ACCTS.filter(function (x) { return a.p_companies.indexOf(x.company_id) >= 0 && (a.p_private || !x.is_private); }), error: null }); }
  return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no function' } });
}, storage: { from: function (bucket) { return { createSignedUrl: function (p, secs) { SIGNED.push({ bucket: bucket, path: p, secs: secs }); return Promise.resolve({ data: { signedUrl: 'https://files.test/signed?token=t' + SIGNED.length }, error: null }); } }; } } };
global.__AGZ_DB = DB;
function fixture() {
  T = {
    users: [{ id: 'p-super', role: 'owner', name: 'Owner' }],
    company_categories: [{ key: 'freight', is_payroll: false, company_id: NT }],
    plaid_accounts: [{ plaid_account_id: 'acc1', name: 'Sample Checking', mask: '0001', is_private: false, wave_business_id: NT }, { plaid_account_id: 'accP', name: 'Sample Card', mask: '0002', is_private: true, wave_business_id: NT },
      { plaid_account_id: 'accR', name: 'Sample RTM', mask: '0003', is_private: false, wave_business_id: RTM }],
    bank_transactions: [
      { id: U(1), date: '2026-07-02', account_id: 'acc1', name: 'SAMPLE FREIGHT CO', merchant_name: 'Sample Freight', company_category: null, wave_business_id: NT, review_status: null, matched_invoice_id: U(301), linked_type: null, linked_id: null },
      { id: U(2), date: '2026-07-03', account_id: 'accP', name: 'PRIVATE CARD SHOP', company_category: 'freight', wave_business_id: NT, review_status: null },
      { id: U(4), date: '2026-07-04', account_id: 'acc1', name: 'DUPLICATE', company_category: null, wave_business_id: NT, review_status: 'duplicate' },
      { id: U(5), date: '2026-07-05', account_id: 'accR', name: 'RTM LINE', company_category: null, wave_business_id: RTM, review_status: null },
      { id: U(6), date: '2025-12-20', account_id: 'acc1', name: 'OLD LINE', company_category: null, wave_business_id: NT, review_status: null }],
    company_bill_links: [{ source_bank_transaction_id: U(1), bill_id: U(201), company_id: NT, status: 'active' }, { source_bank_transaction_id: U(1), bill_id: U(209), company_id: NT, status: 'void' }],
    vendor_bill_payments: [{ bank_transaction_id: U(1), bill_id: U(202), voided: false }, { bank_transaction_id: U(1), bill_id: U(203), voided: true }, { bank_transaction_id: U(6), bill_id: U(204), voided: false }],
    accounting_invoice_payments: [],
    vendor_bills: [
      { id: U(201), bill_number: 'NT-1', vendor_name: 'Sample Freight', bill_date: '2026-07-01', total_amount: 15, attachment_path: 'pv/1700000000000-freight.pdf', validation_attachment_path: 'pv/1700000000001-proof.png', wave_business_id: US, deleted_at: null },
      { id: U(202), bill_number: 'NT-2', vendor_name: 'Sample Freight', bill_date: '2026-07-01', total_amount: 5, attachment_path: null, validation_attachment_path: null, wave_business_id: US, deleted_at: null },
      { id: U(203), bill_number: 'NT-3', vendor_name: 'Voided Pay', bill_date: '2026-07-01', total_amount: 5, attachment_path: 'pv/1700000000002-x.pdf', wave_business_id: US, deleted_at: null },
      { id: U(204), bill_number: 'OLD-1', vendor_name: 'Old Vendor', bill_date: '2025-12-01', total_amount: 5, attachment_path: 'pv/1700000000003-old.pdf', wave_business_id: US, deleted_at: null },
      { id: U(211), bill_number: 'B-100', vendor_name: 'Sample Trucking', bill_date: '2025-03-01', total_amount: 10, attachment_path: 'pv/1700000000004-truck.pdf', wave_business_id: US, deleted_at: null },
      { id: U(212), bill_number: 'B-100', vendor_name: 'Other Trucking', bill_date: '2025-03-01', total_amount: 11, attachment_path: 'pv/1700000000005-other.pdf', wave_business_id: US, deleted_at: null },
      { id: U(213), bill_number: 'B-200', vendor_name: 'Gone Vendor', bill_date: '2025-03-01', total_amount: 12, attachment_path: 'pv/1700000000006-gone.pdf', wave_business_id: US, deleted_at: '2025-04-01' }],
    accounting_invoices: [
      { id: U(301), invoice_number: '8001', invoice_date: '2026-07-01', total_amount: 99, currency: 'USD', wave_business_id: US, accounting_customer_id: U(401) },
      { id: U(302), invoice_number: '9001', invoice_date: '2025-03-01', total_amount: 50, currency: 'USD', wave_business_id: US, accounting_customer_id: U(401) },
      { id: U(303), invoice_number: '9002', invoice_date: '2025-03-01', total_amount: 50, currency: 'EGP', wave_business_id: US, accounting_customer_id: U(401) },
      { id: U(304), invoice_number: '9003', invoice_date: '2025-03-01', total_amount: 50, currency: 'USD', wave_business_id: 'OTHER_BUSINESS', accounting_customer_id: U(401) }],
    accounting_customers: [{ id: U(401), company_name: 'Sample Buyer' }],
    attachments: [{ id: U(501), parent_type: 'bank_transaction', parent_id: U(1), file_name: 'receipt.pdf', storage_path: 'bank_transaction/' + U(1) + '/1700000000-receipt.pdf', uploaded_at: '2026-07-03T10:00:00Z' },
      { id: U(502), parent_type: 'bank_transaction', parent_id: U(5), file_name: 'rtm.pdf', storage_path: 'bank_transaction/' + U(5) + '/1700000000-rtm.pdf' },
      { id: U(503), parent_type: 'bank_transaction', parent_id: U(1), file_name: 'odd.pdf', storage_path: 'open_account/' + U(9) + '/odd.pdf' },
      { id: U(504), parent_type: 'bank_transaction', parent_id: U(1), file_name: 'private.pdf', storage_path: 'bank_transaction/' + U(1) + '/1700000001-private.pdf', is_private: true }],
    hub_audit_log: [], app_settings: [],
    acct_stmt_statements: [
      { id: U(601), company_id: NT, account_key: 'bank:0001:samplebank', period_from: '2026-07-01', period_to: '2026-07-31', status: 'open' },
      { id: U(602), company_id: NT, account_key: 'bank:0001:samplebank', period_from: '2026-06-15', period_to: '2026-07-14', status: 'void' },
      { id: U(603), company_id: NT, account_key: 'card:0002:samplebank', period_from: '2026-07-01', period_to: '2026-07-31', status: 'open' },
      { id: U(604), company_id: NT, account_key: 'bank:0001:samplebank', period_from: '2026-08-01', period_to: '2026-08-31', status: 'open' }],
    acct_stmt_files: [{ id: U(701), statement_id: U(601), company_id: NT, account_key: 'bank:0001:samplebank', storage_path: 'nextrade/' + U(801) + '.pdf' }, { id: U(702), statement_id: U(602), company_id: NT, account_key: 'bank:0001:samplebank' },
      { id: U(703), statement_id: U(603), company_id: NT, account_key: 'card:0002:samplebank' }, { id: U(704), statement_id: U(604), company_id: NT, account_key: 'bank:0001:samplebank' }],
  };
  SIGNED = []; RPCS = [];
}
var acctRoute = require(path.join(root, 'src/app/api/accounting/accountant/route.js'));
var SRV = require(path.join(root, 'src/lib/statement-portal-server.js'));
function req(url, body) { return new Request('https://hub.test' + url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) }); }
function post(body, who) { global.__AGZ_WHO = who; return acctRoute.POST(req('/api/accounting/accountant', body)).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
function stmts(body, who) { return SRV.statementsRequest(req('/api/accounting/statements', body), Object.assign({ db: DB, profileId: who.profileId }, who)).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
var SUPER = { isVerifiedSuperAdmin: true, profileId: 'p-super' };
function person(role, grants) { var id = 'p-' + role; T.users = [{ id: id, role: role, name: 'Someone' }]; T.module_permissions = grants.map(function (g) { return { user_id: id, module_name: g, has_access: true }; }); return { isVerifiedSuperAdmin: false, profileId: id }; }
function kinds(list) { return (list || []).map(function (d) { return d.kind + ':' + (d.which || d.id || d.file_id); }).sort().join(','); }

(async function () {
  try {
    console.log('2b. a save whose answer was lost (AHB fix 4)');
    var draftK = { id: null, match_text: 'Acme  Freight', match_mode: 'phrase', category_key: 'office' };
    var listed = { ok: true, rules: [{ id: 'r9', match_text: 'acme freight', match_mode: 'phrase', classification: 'office', active: true }] };
    var calls = [];
    function fakeCall(ans) { return function (req) { calls.push(req); return Promise.resolve(ans); }; }
    var rb = await RL.ieRuleLostReadback('ktc', draftK, fakeCall(listed));
    check('saved on the server, answer lost → read the rules once, it is there → “saved”, and KTC reports refresh (it may have filled lines)', rb.state === 'saved' && rb.answer.possibly_applied === true && rb.answer.rule.id === 'r9' && calls.length === 1 && calls[0].body.action === 'list', rb);
    calls = []; rb = await RL.ieRuleLostReadback('ktc', draftK, fakeCall({ ok: true, rules: [{ id: 'r8', match_text: 'acme freight', match_mode: 'phrase', classification: 'travel', active: true }] }));
    check('answer lost and the rule is not in the list → still UNKNOWN (the save may still finish): Save stays locked; nothing is saved again by itself', rb.state === 'unknown' && rb.absent === true && calls.length === 1 && calls.every(function (c) { return c.body.action === 'list'; }), rb);
    rb = await RL.ieRuleLostReadback('nextrade', { id: null, match_text: 'acme', match_mode: 'all_keywords', category_key: 'freight', direction: 'out' }, fakeCall({ ok: false, lost: true }));
    check('the re-read fails too → “still not confirmed” (Save stays locked)', rb.state === 'unknown', rb);
    rb = await RL.ieRuleLostReadback('nextrade', { id: 'r5', match_text: 'acme', match_mode: 'all_keywords', category_key: 'freight', direction: 'out' }, fakeCall({ ok: true, rules: [{ id: 'r5', match_text: 'acme', match_mode: 'all_keywords', category_key: 'fuel', direction: 'out' }] }));
    check('a change to a rule: that rule still has its old category → still unknown (locked), never “not saved”', rb.state === 'unknown' && rb.absent === true, rb);
    check('no “not saved” answer exists after a lost save (only saved / unknown)', !/not_saved/.test(rd('src/lib/portal-line-rules.js')) && !/not_saved/.test(PR0()));
    function PR0() { return rd('src/components/accounting-portal/PortalRules.jsx'); }
    var PR = PR0(); var PIE = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx');
    check('the form (inline on a line and in Rules) locks Save while the outcome is unknown and only reads back — no second save', /disabled=\{!!problem \|\| saving \|\| unsure\}/.test(PR) && /if \(problem \|\| saving \|\| unsure\) \{ return; \}/.test(PR) && /ieRuleLostReadback\(company, f, rulesCall\)/.test(PR) && (PR.match(/ieRuleSaveRequest\(company, f\)/g) || []).length === 1);
    check('while unknown, the rule’s fields are locked too (no stale draft confirmed); only a read-back “saved” unlocks; Cancel stays open', (PR.match(/disabled=\{saving \|\| unsure\}/g) || []).length === 3 && /onClick=\{props\.onCancel\} disabled=\{saving\}/.test(PR) && /disabled=\{saving \|\| unsure \|\| cats === null\}/.test(PR) && (PR.match(/setUnsure\(false\)/g) || []).length === 1);
    check('a read-back “saved” for KTC refreshes the reports (inline form and Rules list)', /j\.possibly_applied\)\) \{ rulesChanged\(\); \}/.test(PIE) && /j\.possibly_applied\) && props\.onChanged/.test(PR));
    console.log('3. the accountant route: line_documents and line_file_open');
    fixture();
    var ask = { action: 'line_documents', company: 'nextrade', bank: [U(1), U(2), U(4), U(5), U(6), 'not-a-line'], wave: [] };
    var r = await post(ask, SUPER);
    var d1 = r.j.bank_docs && r.j.bank_docs[U(1)];
    check('super admin, a Nextrade line: the KTC bill made from it (both files), the bill it paid (no file, said so), its matched invoice and the file attached to it', r.status === 200 && kinds(d1) === ['bill:main', 'bill:validation', 'bill_nofile:' + U(202), 'invoice:' + U(301), 'line_file:' + U(501), 'line_file:' + U(503)].sort().join(','), d1);
    check('… a voided payment’s bill and a voided bill link are not documents of the line', !JSON.stringify(d1).match(/NT-3|Voided Pay/) && !(d1 || []).some(function (x) { return x.id === U(209); }));
    check('… the bill’s file opens (KTC Purchases / Documents — the super admin has every switch), the invoice opens in the Hub’s view', d1.filter(function (x) { return x.kind === 'bill'; }).every(function (x) { return x.open === true && x.name; }) && d1.filter(function (x) { return x.kind === 'invoice'; })[0].open === true && /Sample Buyer/.test(d1.filter(function (x) { return x.kind === 'invoice'; })[0].label));
    check('… another company’s line, a duplicate and an id that is not a line get nothing; the private account’s line is there for the super admin', !(U(5) in r.j.bank_docs) && !(U(4) in r.j.bank_docs) && Array.isArray(r.j.bank_docs[U(2)]));
    var lf = (d1 || []).filter(function (x) { return x.kind === 'line_file'; });
    check('… a file attached to the line but kept outside the line’s own folder is listed without Open, said why; a private file is never listed', lf.length === 2 && lf.filter(function (x) { return x.id === U(501); })[0].open === true && lf.filter(function (x) { return x.id === U(503); })[0].open === false && lf.filter(function (x) { return x.id === U(503); })[0].why === LD.WORDS.lineFileElsewhere && !lf.some(function (x) { return x.id === U(504); }), lf);
    var text = JSON.stringify(r.j);
    check('no storage path, bucket or link leaves the server (only file names)', !/pv\/|bank_transaction\/|bills-private|storage_path|signedUrl|https:/.test(text), text.substring(0, 300));
    check('nothing is opened or written by listing (no link signed, no history line)', SIGNED.length === 0 && T.hub_audit_log.length === 0);
    r = await post(Object.assign({}, ask, { bank: [] , wave: [] }), SUPER);
    check('an empty question answers empty', r.status === 200 && Object.keys(r.j.bank_docs).length === 0);
    var big = []; for (var bi = 0; bi < 301; bi++) { big.push(U(5000 + bi)); }
    r = await post({ action: 'line_documents', company: 'nextrade', bank: big }, SUPER);
    check('more than 300 lines in one question → refused (413)', r.status === 413, r.j);

    // an accountant with Nextrade's reports only
    fixture(); var acc = person('accountant', ['tax_pack.view', 'tax_pack.company.nextrade']);
    r = await post(ask, acc);
    var d2 = r.j.bank_docs && r.j.bank_docs[U(1)];
    check('an accountant with Nextrade’s Reports: the list answers; the KTC bill file does not open for them (KTC Purchases / Documents) and says so', r.status === 200 && d2.filter(function (x) { return x.kind === 'bill'; }).every(function (x) { return x.open === false && x.why === LD.WORDS.billNoRight; }), d2);
    check('… the KTC invoice does not open without KTC Sales (said so); files attached to the line are not read without Documents', d2.filter(function (x) { return x.kind === 'invoice'; })[0].open === false && d2.filter(function (x) { return x.kind === 'invoice'; })[0].why === LD.WORDS.invoiceNoRight && !d2.some(function (x) { return x.kind === 'line_file'; }));
    check('… the private account’s line is left out for a person without “view private accounts”', !(U(2) in r.j.bank_docs));
    fixture(); acc = person('accountant', ['tax_pack.view', 'tax_pack.company.nextrade', 'accountant.purchases.ktc', 'accountant.sales.ktc', 'accountant.documents.nextrade']);
    r = await post(ask, acc); var d3 = r.j.bank_docs[U(1)];
    check('… with KTC Purchases + Sales and Nextrade Documents: the bill files and the invoice open, the attached file is listed', d3.filter(function (x) { return x.kind === 'bill'; }).every(function (x) { return x.open === true; }) && d3.filter(function (x) { return x.kind === 'invoice'; })[0].open === true && d3.some(function (x) { return x.kind === 'line_file'; }), d3);
    fixture(); acc = person('accountant', ['accountant.bank.nextrade', 'accountant.documents.nextrade', 'accountant.purchases.ktc']);
    r = await post(ask, acc);
    check('without Nextrade’s Reports (the lines of this screen) → refused (403)', r.status === 403, r.j);
    // the history window (everyone but the super admin)
    fixture(); acc = person('accountant', ['tax_pack.view', 'tax_pack.company.nextrade', 'accountant.purchases.ktc']);
    T.app_settings = [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2026-01-01' } }];
    r = await post({ action: 'line_documents', company: 'nextrade', bank: [U(6)] }, acc);
    check('a bill dated before the person’s history window is not listed, and the screen says why', r.status === 200 && !(U(6) in r.j.bank_docs) && r.j.notes.some(function (n) { return /before 2026-01-01/.test(n); }), r.j);
    // Codex 12 Dec: an OLD line with a NEW bill must not be enumerated either (the window is on the line itself)
    T.vendor_bill_payments.push({ bank_transaction_id: U(6), bill_id: U(201), voided: false }); T.bank_transactions.push({ id: U(66), account_id: 'acc1', name: 'NO DATE', wave_business_id: NT, review_status: null });
    r = await post({ action: 'line_documents', company: 'nextrade', bank: [U(6), U(66)] }, acc);
    check('AHB fix 1: a line dated before the window gets NO documents even when its bill is newer; a line with no date fails closed', r.status === 200 && !(U(6) in r.j.bank_docs) && !(U(66) in r.j.bank_docs) && !/NT-1/.test(JSON.stringify(r.j)), r.j);

    // KTC Wave lines
    fixture();
    var wave = [{ bill: 'B-100', party: 'Sample Trucking' }, { bill: 'B-100' }, { invoice: '9001', party: 'Sample Buyer' }, { invoice: '9002' }, { invoice: '9003' }, { bill: 'B-200' }, { bill: 'NONE' }, { bill: 'B-100', party: 'Expected Vendor' }, { invoice: '9001', party: 'Someone Else' }];
    r = await post({ action: 'line_documents', company: 'ktc', bank: [], wave: wave }, SUPER);
    var wd = r.j.wave_docs || [];
    check('KTC Wave: the Hub bill with the same number and the vendor on the line', r.status === 200 && wd[0].length === 1 && wd[0][0].id === U(211) && wd[0][0].kind === 'bill', wd[0]);
    check('AHB fix 2: no vendor on the line → every KTC bill with that number, but only as a POSSIBLE match that does not open', wd[1].length === 2 && wd[1].every(function (x) { return x.possible === true && x.open === false && x.why === LD.WORDS.possibleNoName && /^Possible match — /.test(x.label); }), wd[1]);
    check('AHB fix 2: a vendor on the line that is on NO bill with that number → never another vendor’s bill as this line’s document (possible match only, does not open)', wd[7].length === 2 && wd[7].every(function (x) { return x.possible === true && x.open === false && x.why === LD.WORDS.possibleOther; }), wd[7]);
    check('… the same for an invoice of another customer', wd[8].length === 1 && wd[8][0].possible === true && wd[8][0].open === false && wd[8][0].kind === 'invoice', wd[8]);
    check('… the confirmed match (same number AND the name on the line) opens as before', wd[0][0].possible !== true && wd[0][0].open === true && wd[2][0].possible !== true);
    check('… the Hub invoice with the same number (US, dollars)', wd[2].length === 1 && wd[2][0].kind === 'invoice' && wd[2][0].id === U(302));
    check('… an invoice in Egyptian pounds or of another business is never shown (Egypt never)', wd[3].length === 0 && wd[4].length === 0);
    check('… a deleted bill and an unknown number → nothing', wd[5].length === 0 && wd[6].length === 0);
    r = await post({ action: 'line_documents', company: 'nextrade', bank: [], wave: wave }, SUPER);
    check('Wave numbers are looked up for KTC only (Nextrade’s answer is empty: companies never mixed)', r.status === 200 && r.j.wave_docs.every(function (x) { return x.length === 0; }));

    // opening a file attached to a bank line
    fixture();
    r = await post({ action: 'line_file_open', company: 'nextrade', id: U(501) }, SUPER);
    check('line_file_open: a 60-second link from the attachments store, for the path under THIS line only', r.status === 200 && /^https:\/\/files\.test\/signed/.test(r.j.url) && SIGNED.length === 1 && SIGNED[0].bucket === 'attachments' && SIGNED[0].path === 'bank_transaction/' + U(1) + '/1700000000-receipt.pdf' && SIGNED[0].secs === 60 && r.j.expires_in === 60, [r.j, SIGNED]);
    check('… the history line is written first (document_opened, the file, the line)', T.hub_audit_log.length === 1 && T.hub_audit_log[0].action === 'document_opened' && T.hub_audit_log[0].entity === 'bank_transaction_file' && T.hub_audit_log[0].details.line === U(1), T.hub_audit_log);
    check('… the answer carries no storage path', !/bank_transaction\//.test(JSON.stringify(r.j)));
    fixture(); global.__AUDIT_FAIL = true;
    r = await post({ action: 'line_file_open', company: 'nextrade', id: U(501) }, SUPER);
    global.__AUDIT_FAIL = false;
    check('AHB fix 3: the history line cannot be written → refused (503), NO link signed', r.status === 503 && SIGNED.length === 0 && T.hub_audit_log.length === 0 && r.j.error === LD.WORDS.auditFailed, r.j);
    fixture();
    r = await post({ action: 'line_file_open', company: 'nextrade', id: U(503) }, SUPER);
    check('… a file whose path is not under its own line’s folder is refused (409) and nothing is signed', r.status === 409 && SIGNED.length === 0, r.j);
    r = await post({ action: 'line_file_open', company: 'nextrade', id: U(504) }, SUPER);
    check('… a private file → "not a file you can see" (404), nothing signed', r.status === 404 && SIGNED.length === 0, r.j);
    r = await post({ action: 'line_file_open', company: 'nextrade', id: U(502) }, SUPER);
    check('… another company’s line’s file is "not a file you can see" (404)', r.status === 404 && SIGNED.length === 0, r.j);
    fixture(); acc = person('accountant', ['tax_pack.view', 'tax_pack.company.nextrade']);
    r = await post({ action: 'line_file_open', company: 'nextrade', id: U(501) }, acc);
    check('… without Nextrade Documents → refused (403), nothing signed', r.status === 403 && SIGNED.length === 0, r.j);

    // the rules flags in the scope answer (display only — the rules routes decide)
    fixture();
    r = await post({ action: 'scope' }, SUPER);
    check('scope: the super admin may see and change every company’s rules', ['ktc', 'nextrade', 'rtm'].every(function (c) { return r.j.rules[c].view === true && r.j.rules[c].edit === true; }), r.j.rules);
    acc = person('accountant', ['tax_pack.view', 'tax_pack.company.nextrade', 'accounting.view', 'bank.classify', 'company.nextrade.manage', 'company.rtm.view']);
    r = await post({ action: 'scope' }, acc);
    check('scope: an accountant never gets rules, whatever else is switched on (the Hub’s rules routes refuse them)', ['ktc', 'nextrade', 'rtm'].every(function (c) { return r.j.rules[c].view === false && r.j.rules[c].edit === false; }), r.j.rules);
    var st = person('staff', ['company.nextrade.manage', 'company.rtm.view']);
    r = await post({ action: 'scope' }, st);
    check('scope: staff with Nextrade Manage may change Nextrade rules; RTM View only sees RTM’s; KTC needs Accounting Access + Categorize', r.j.rules.nextrade.edit === true && r.j.rules.rtm.view === true && r.j.rules.rtm.edit === false && r.j.rules.ktc.view === false, r.j.rules);
    st = person('staff', ['accounting.view', 'bank.classify']);
    r = await post({ action: 'scope' }, st);
    check('scope: staff with Accounting Access + Categorize may see and change KTC rules', r.j.rules.ktc.view === true && r.j.rules.ktc.edit === true && r.j.rules.nextrade.view === false, r.j.rules);

    console.log('4. the statements route: line_statements');
    fixture();
    r = await stmts({ action: 'line_statements', company: 'nextrade', line_ids: [U(1), U(2), U(5), U(4)] }, SUPER);
    var s1 = r.j.statements && r.j.statements[U(1)];
    check('the saved statement whose dates hold the line’s date (its account; void and other months left out)', r.status === 200 && s1.length === 1 && s1[0].file_id === U(701) && s1[0].kind === 'statement' && s1[0].last_four === '0001' && s1[0].open === true, r.j);
    check('… the private card’s statement is there for the super admin; another company’s line gets nothing', r.j.statements[U(2)].length === 1 && r.j.statements[U(5)].length === 0);
    check('… no storage path leaves the route', !/nextrade\/|storage_path/.test(JSON.stringify(r.j)));
    fixture(); var viewer = person('staff', ['tax_pack.view', 'tax_pack.company.nextrade']);
    r = await stmts({ action: 'line_statements', company: 'nextrade', line_ids: [U(1), U(2)] }, viewer);
    check('a Tax pack Reports person: the statement is listed, its PDF does not open for them (payroll), said in plain words', r.status === 200 && r.j.statements[U(1)].length === 1 && r.j.statements[U(1)][0].open === false && /payroll/.test(r.j.statements[U(1)][0].why) && r.j.can_open_pdf === false, r.j);
    check('… and a private account’s statement is left out without the private switch', r.j.statements[U(2)].length === 0);
    r = await stmts({ action: 'line_statements', company: 'ktc', line_ids: [U(1)] }, viewer);
    check('a company not open to the person → refused (403)', r.status === 403, r.j);
    r = await stmts({ action: 'line_statements', company: 'nextrade', line_ids: big }, SUPER);
    check('more than 300 lines → refused (413)', r.status === 413);
    check('nothing is opened by the lookup (no open logged, no file read)', RPCS.indexOf('acct_stmt_log_open') < 0 && RPCS.indexOf('acct_stmt_file_for_open') < 0);
  } catch (e) { check('the route checks ran', false, String(e && e.stack || e)); }

  // ---------- 5. the screen ----------
  console.log('5. the screen');
  var ie = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx'); var pr = rd('src/components/accounting-portal/PortalRules.jsx');
  check('screen: the documents are asked through the accountant route (line_documents) and the statements route (line_statements)', /action: 'line_documents', company: company, bank: q\.bank, wave: q\.wave/.test(ie) && /action: 'line_statements', company: company, line_ids: q\.bank/.test(ie));
  check('screen: a bill opens through document_open (KTC), an invoice through sales_invoice (KTC), a line’s own file through line_file_open, a statement through the statements route', /action: 'document_open', company: 'ktc', kind: 'bill', id: d\.id, which: d\.which/.test(ie) && /action: 'sales_invoice', company: 'ktc', id: d\.id/.test(ie) && /action: 'line_file_open', company: company, id: d\.id/.test(ie) && /fetchPdf\(d\.file_id\)/.test(ie));
  check('screen: an answer for an old category or period never lands (the lines number is checked)', /if \(n !== linesNo\.current\) \{ return; \}/.test(ie) && /function still\(\) \{ return n === linesNo\.current; \}/.test(ie));
  check('screen: "Make a rule" only for a person the Hub lets change rules, only on a line that carries a rule seed; "Rules" only for one who may see them', /\{mayRuleEdit && l\.rule && ruleRow !== i && <button/.test(ie) && /\{mayRules && <button[^\n]*>Rules<\/button>\}/.test(ie) && /var mayRules = rf\.view === true; var mayRuleEdit = rf\.edit === true;/.test(ie));
  check('screen: the extra rows span every column (10 since v55.83-AHO added Bank / card account)', (ie.match(/colSpan=\{10\}/g) || []).length === 3 && !/colSpan=\{(8|9)\}/.test(ie));
  check('rules: every call goes to the Hub’s own rules routes through the request helpers (no rules code of its own)', /rulesCall\(ieRuleSaveRequest\(company, f\)\)/.test(pr) && /rulesCall\(ieRuleOnOffRequest\(company, r, turnOn\)\)/.test(pr) && !/company_rules|us_expense_rules/.test(pr + ie));
  check('rules: no alert / confirm / prompt (KTC "Remove" asks right in the row)', !/(window\.)?\b(alert|confirm|prompt)\s*\(/.test(pr.replace(/\/\/[^\n]*/g, '')) && /Yes, remove/.test(pr));
  var acctSrc = rd('src/app/api/accounting/accountant/route.js');
  // CHANGED ON PURPOSE (v55.83-AHK): rule learning only for rules people (mayTeach); still no rule tables in the accountant route
  check('route: no rule tables in the accountant route, learning only behind mayTeach; SWC-safe', !/learnRule|applyLookAlikes|waveAccountForCategory|us_expense_rules|company_rules|wave_account_id/.test(acctSrc) && (acctSrc.match(/mayTeach\(who, [a-z']+\) \? await learnFromPick\(/g) || []).length === 3 && !/=>|`|\bconst\b|\blet\b/.test(acctSrc.replace(/\/\/[^\n]*/g, '').replace(/export const (dynamic|maxDuration)/g, '')));
  var swc = ['src/lib/portal-line-docs-server.js', 'src/lib/portal-line-rules.js', 'src/lib/statement-portal-server.js', 'src/lib/portal-income-expenses.js', 'src/components/accounting-portal/PortalRules.jsx', 'src/components/accounting-portal/PortalIncomeExpenses.jsx'].filter(function (p) { return /=>|`|\bconst\b|\blet\b/.test(rd(p).replace(/\/\/[^\n]*/g, '')); });
  check('the new and changed files are SWC-safe (var + concatenation, no arrow functions or template strings)', swc.length === 0, swc);
  check('the Tax pack route hands the private accounts to the lines (no rule from a private account’s line)', /ieLinesFromBank\(bk\.rows, bk\.cats, bk\.accounts\.labels, bk\.accounts\.private\)/.test(rd('src/app/api/accounting/tax-pack/route.js')));
  check('the browser screens import no server-only module', !/server|supabase-js|service/i.test((ie + pr).split('\n').filter(function (l) { return /^import /.test(l); }).join('\n')));
  // renders with made-up lines (the screen's own state preset by name; no network in tests)
  var names = []; var re = /var \[(\w+), set\w+\] = useState\(/g; var mm; while ((mm = re.exec(ie))) { names.push(mm[1]); }
  var preset = {}; var at = 0;
  var fakeReact = Object.assign({}, React, { useState: function (init) { var nm = names[at++]; return React.useState(Object.prototype.hasOwnProperty.call(preset, nm) ? preset[nm] : init); } });
  var IEC = PH.loadPortal(root, 'PortalIncomeExpenses.jsx', PH.browserStubs({ react: fakeReact }));
  function paint(props) { at = 0; return RDS.renderToStaticMarkup(React.createElement(function () { at = 0; return React.createElement(IEC.default, props); })); }
  var rows = bl.slice(0, 1).concat(wl.slice(0, 1)).concat(cl);
  var docMap = {}; docMap[IE.ieDocKey(bl[0])] = [{ kind: 'bill', id: 'b1', which: 'main', label: 'Bill NT-1 — Sample Freight', name: 'freight.pdf', date: '2026-07-01', open: true }, { kind: 'statement', file_id: 'f1', label: 'Bank statement ••0001 · 2026-07-01 to 2026-07-31', open: false, why: 'opens with the payroll right' }];
  docMap[IE.ieDocKey(wl[0])] = [];
  preset = { open: { account: 'Freight' }, lines: { ok: true, data: { rows: rows, count: 3, complete: true, debit_minor: 3000, credit_minor: 0 } }, docs: docMap, docRow: 0, ruleRow: 0 };
  var props = { company: 'nextrade', period: { from: '2025-01-01', to: '2026-12-31' }, basis: 'cash', ask: function () { return new Promise(function () {}); }, acct: { companies: { nextrade: { categories_edit: true } }, rules: { nextrade: { view: true, edit: true } } } };
  var html = paint(props);
  check('renders: a Documents column; the bank line shows "Documents (2)", its row lists the bill file (Open) and the statement (why it does not open)', />Documents</.test(html) && /Documents \(2\)/.test(html) && /Bill NT-1 — Sample Freight/.test(html) && /freight\.pdf/.test(html) && />Open</.test(html) && /Statement PDF/.test(html) && /opens with the payroll right/.test(html), html.substring(html.indexOf('<aside'), html.indexOf('<aside') + 400));
  check('renders: the rule form under the line, prefilled with its words, with the plain sentence', /Make a rule from this line/.test(html) && /value="sample freight"/.test(html) && /Rules apply to Hub bank lines only — never to the Wave history\./.test(html) && />Rules</.test(html));
  preset.docRow = 1; preset.ruleRow = null; props.acct = { companies: { nextrade: {} } };
  html = paint(props);
  check('renders: a line with nothing in the Hub says “No document in the Hub” and why; no rule buttons without the rules switch', /No document in the Hub/.test(html) && !/Make a rule/.test(html) && !/>Rules</.test(html) && (html.match(/>None</g) || []).length === 2);
  var RB = PH.loadPortal(root, 'PortalRules.jsx', PH.browserStubs());
  var h2 = RDS.renderToStaticMarkup(React.createElement(RB.default, { company: 'rtm', mayEdit: false, onClose: function () {} }));
  check('renders: the rules box (RTM) names the company, the sentence, and who may change rules', /Category rules — RTM/.test(h2) && /Rules apply to Hub bank lines only/.test(h2) && /RTM books: Manage/.test(h2) && !/\+ New rule/.test(h2));
  var h3 = RDS.renderToStaticMarkup(React.createElement(RB.RuleForm, { company: 'rtm', form: { match_text: 'ab', match_mode: 'phrase', direction: 'out', category_key: '' }, cats: [{ key: 'a', label: 'Freight', direction: 'out', active: true }] }));
  check('renders: an RTM rule form has no keyword choice and Save waits (too short)', !/All these words/.test(h3) && /Description contains/.test(h3) && /disabled="" style="[^"]*"[^>]*>Save rule/.test(h3) && /at least 3/.test(h3), h3.substring(0, 300));

  try { fs.unlinkSync(stubPath); } catch (e) { /* the stub this test wrote */ }
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();
