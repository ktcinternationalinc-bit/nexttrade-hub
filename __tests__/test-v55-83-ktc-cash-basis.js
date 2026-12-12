// Tax pack — KTC Cash / Accrual switch (Max 9 Dec 2026: "we are on a cash basis … That's how we do our taxes" and "I should have a
// button that shows us based on accrual and based on cash"). RUNS the real helpers and the real /api/accounting/tax-pack route (sign-in
// stubbed, fake database) on SYNTHETIC numbers only (the repo is public — no real ledger, name or amount comes here).
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
console.log('Tax pack — KTC cash / accrual switch');

var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var stubPath = path.join(__dirname, '.ktc-cash-bv-stub.js');
fs.writeFileSync(stubPath, 'function E(m,s){var e=new Error(m);e.status=s;return e;}\nmodule.exports = { BankVisibilityError: function(){}, identityFromBearerToken: function () { return Promise.reject(E("no",401)); }, rememberedRequestIdentity: function () { return null; },\n' +
  ' authorizeBankVisibility: function () { var w = global.__TP_WHO; if (w.throw401) { return Promise.reject(E("x", 401)); } return Promise.resolve(Object.assign({ db: global.__TP_DB, authUserId: "a", profileId: w.profileId || "p1" }, w)); } };\n');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req, parent) { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r; };

var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));

// ---------- helpers ----------
check('basis: KTC opens on cash; accrual only when asked; anything else is cash', L.basisFor('ktc') === 'cash' && L.basisFor('ktc', 'accrual') === 'accrual' && L.basisFor('ktc', 'weird') === 'cash');
check('basis: Nextrade and RTM are cash only (accrual is ignored)', L.basisFor('nextrade', 'accrual') === 'cash' && L.basisFor('rtm', 'accrual') === 'cash');
check('basis: only KTC has the switch', L.TP_COMPANIES.ktc.both_bases === true && !L.TP_COMPANIES.nextrade.both_bases && !L.TP_COMPANIES.rtm.both_bases);
check('basis words: KTC says it files on the cash basis', /^Cash/.test(L.basisWords('ktc', 'cash')) && /^Accrual/.test(L.basisWords('ktc', 'accrual')) && /cash basis/.test(L.basisWords('ktc', 'accrual')) && L.basisWords('rtm', 'accrual') === L.TP_COMPANIES.rtm.basis);

// synthetic period: invoiced 1,000.00; customers paid 700.00 of it (receivables up 300.00); 50.00 prepaid by a customer; a 20.00 bill not paid yet
var wave = [
  { account_name: 'Sales', account_group: 'Income', account_type: 'Income', debit_minor: 0, credit_minor: 100000 },
  { account_name: 'Rent', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 30000, credit_minor: 0 },
  { account_name: 'Accounts Receivable', account_group: 'Asset', account_type: 'System Receivable Invoice', debit_minor: 100000, credit_minor: 70000 },
  { account_name: 'Customer Prepayments', account_group: 'Liability', account_type: 'Customer Prepayments and Customer Credits', debit_minor: 0, credit_minor: 5000 },
  { account_name: 'Accounts Payable', account_group: 'Liability', account_type: 'System Payable Bill', debit_minor: 0, credit_minor: 2000 },
  { account_name: 'Bank', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 75000, credit_minor: 28000 }];
var adj = L.cashAdjustFromWave(wave);
function adjOf(k) { var a = adj.filter(function (r) { return r.account === L.CASH_ADJ[k]; })[0]; return a ? a.group + ':' + a.amount_minor : 'none'; }
check('cash adjustment: receivables up 300 → income −300', adjOf('ar') === 'income:-30000', adj);
check('cash adjustment: prepayments up 50 → income +50', adjOf('prepay') === 'income:5000', adj);
check('cash adjustment: unpaid bill 20 → expenses −20', adjOf('ap') === 'expense:-2000', adj);
check('cash adjustment: every line is marked as a cash adjustment', adj.length === 3 && adj.every(function (r) { return r.cash_adjustment === true; }));
check('cash adjustment: nothing to adjust → no lines', L.cashAdjustFromWave([wave[0], wave[1]]).length === 0 && L.cashAdjustFromWave(null).length === 0);
var accrual = L.mergePnl([{ source: 'wave_ktc', rows: L.pnlRowsFromWave(wave) }]);
var cash = L.mergePnl([{ source: 'wave_ktc', rows: L.pnlRowsFromWave(wave).concat(adj) }]);
check('P&L: accrual profit 700 (1,000 sales − 300 rent)', accrual.net_minor === 70000, accrual.net_minor);
check('P&L: cash profit 470 = 700 − 300 not collected + 50 prepaid + 20 not paid', cash.net_minor === 47000, cash.net_minor);
// cash profit = the cash that came in and went out on P&L lines: bank moved +750 − 280 = 470 here
check('P&L: cash profit equals the money in minus money out of the bank in this example', cash.net_minor === 75000 - 28000);
check('P&L: the adjustment shows as its own line, flagged', cash.sections[0].rows.some(function (r) { return r.cash_adjustment === true && r.account === L.CASH_ADJ.ar; }));

// ---------- the real route ----------
var calls = [];
var cbAccrual = { rows: [{ name: 'Hub sales', type: 'income', amountCents: 10000 }] };
var cbCash = { rows: [{ name: 'Hub sales', type: 'income', amountCents: 60000 }] };
function rpcData(name, a) {
  if (name === 'wave_history_ledger_totals') { return { data: a.p_business === 'nextrade_qbo' ? [] : wave, error: null }; }
  if (name === 'clickbooks_us_report_read') { return { data: a.p_report === 'profit_loss' ? cbAccrual : a.p_report === 'profit_loss_cash' ? cbCash : { rows: [], totals: {} }, error: null }; }
  if (name === 'tax_pack_cash_totals') { return { data: [], error: null }; }
  return { data: [], error: null };
}
function qb(table) { var api = {}; ['select', 'eq', 'neq', 'in', 'is', 'not', 'or', 'gte', 'lte', 'order', 'limit', 'range'].forEach(function (m) { api[m] = function () { return api; }; });
  api.then = function (res, rej) { return Promise.resolve({ data: [], error: null }).then(res, rej); }; return api; }
global.__TP_DB = { rpc: function (name, args) { calls.push([name, args]); return Promise.resolve(rpcData(name, args)); }, from: qb };
var route = require(path.join(root, 'src/app/api/accounting/tax-pack/route.js'));
function call(body) { global.__TP_WHO = { isVerifiedSuperAdmin: true }; return route.POST(new Request('https://hub.test/api/accounting/tax-pack', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
function cbReports() { return calls.filter(function (c) { return c[0] === 'clickbooks_us_report_read'; }).map(function (c) { return c[1].p_report; }); }

(async function () {
  try {
    var r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31' });
    check('route: KTC with no basis given → cash', r.status === 200 && r.j.basis_key === 'cash' && /^Cash/.test(r.j.basis), r.j);
    check('route: cash P&L carries the adjustment line and the cash profit', r.j.data.net_minor === 47000 && r.j.data.sections[0].rows.some(function (x) { return x.cash_adjustment; }), r.j.data);
    check('route: cash P&L says how cash basis is worked out', /Cash basis: a sale counts when the customer pays/.test(r.j.notes.join(' ')), r.j.notes);
    r = await call({ company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31', basis: 'accrual' });
    check('route: accrual switch → the ledger as Wave kept it, no adjustment', r.j.basis_key === 'accrual' && r.j.data.net_minor === 70000 && !r.j.data.sections[0].rows.some(function (x) { return x.cash_adjustment; }), r.j.data);
    check('route: accrual P&L reminds that KTC files on cash', /switch to Cash for the tax numbers/.test(r.j.notes.join(' ')), r.j.notes);
    calls = []; r = await call({ company: 'ktc', report: 'profit_loss', from: '2026-01-01', to: '2026-12-31' });
    check('route: cash, Hub books from 1 Nov use the Hub cash P&L', cbReports().join() === 'profit_loss_cash' && r.j.data.net_minor === 47000 + 60000, [cbReports(), r.j.data && r.j.data.net_minor]);
    calls = []; r = await call({ company: 'ktc', report: 'profit_loss', from: '2026-01-01', to: '2026-12-31', basis: 'accrual' });
    check('route: accrual, Hub books from 1 Nov use the Hub accrual P&L', cbReports().join() === 'profit_loss' && r.j.data.net_minor === 70000 + 10000, [cbReports(), r.j.data && r.j.data.net_minor]);
    r = await call({ company: 'rtm', report: 'profit_loss', from: '2025-01-01', to: '2025-10-31', basis: 'accrual' });
    check('route: RTM asked for accrual still answers cash', r.status === 200 && r.j.basis_key === 'cash' && r.j.basis === L.TP_COMPANIES.rtm.basis, r.j);
    r = await call({ company: 'ktc', report: 'balance_sheet', from: '2025-01-01', to: '2025-12-31' });
    check('route: balance sheet says the switch changes the P&L only', /switch changes the Profit & Loss/.test(r.j.notes.join(' ')), r.j.notes);
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }

  // ---------- the page ----------
  // CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
  // src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
  var page = require('./helpers/accounting-portal-source').portalSource(root);
  check('page: the switch starts on Cash', /useState\('cash'\)/.test(page));
  check('page: the switch is shown only for a company with both bases (KTC)', /both_bases === true/.test(page) && /\{bothBases && <span role="group" aria-label="Basis"/.test(page));
  check('page: single-report and whole-year requests send the selected basis alongside their report dates', /basis: basis === 'accrual' \? 'accrual' : 'cash'/.test(page) && /fetchReport\(company, r, dates, useBasis\)/.test(page) && /fetchReport\(company, k, dates, basis\)/.test(page));
  check('page: switching re-reads the open report on the other basis', /function pickBasis\(b\) \{ setBasis\(b\); if \(res && res\.company === company\) \{ show\(res\.report, b\); \} \}/.test(page));
  check('page: downloads are named cash / accrual', /basisTag\(res\)/.test(page) && /\(bothBases \? '-' \+ basis : ''\)/.test(page));
  check('page: the cash adjustment line is labelled', /r\.cash_adjustment && <span/.test(page));
  var routeSrc = fs.readFileSync(path.join(root, 'src/app/api/accounting/tax-pack/route.js'), 'utf8');
  check('route: still read-only (no insert / update / delete)', !/\.(insert|update|upsert|delete)\(/.test(routeSrc));
  check('route + helpers: SWC-safe (no template literals, no let / const apart from the two Next route settings)', !/`/.test(routeSrc) && !/\b(let|const) /.test(routeSrc.replace(/export const (dynamic|maxDuration) = /g, '')) && !/`/.test(fs.readFileSync(path.join(root, 'src/lib/tax-pack-reports.js'), 'utf8')));
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();
