// Accountant access (Max, 5 Dec 2026: "I should be able to let the accountant look at the bank transactions as well as reports and
// all that stuff. And categorizations. And it should be some sort of settings that I can set for each user who's an accountant.")
// The switches the super admin sets per person and per company (KTC, Nextrade, RTM — US companies only; Egypt is never here):
//   Reports            tax_pack.company.<co>           (the Tax pack: P&L, balance sheet, trial balance, GL, aging, 1099, readiness)
//   Bank transactions  accountant.bank.<co>            (view the company's bank lines)
//   Categories         accountant.categories.<co>      (view the company's category list)
//   Change categories  accountant.categories_edit.<co> (change the category of ONE bank line at a time; needs Bank transactions too)
// The Accounting portal (Max, 11-12 Dec 2026: "put it into one big portal ... comparable or better than QuickBooks and Wave"; "Journal
// entries need to be in the accounting area"). Read-only unless said otherwise:
//   Sales              accountant.sales.<co>           (invoices, customers and balances, customer statements, open balances, write-offs)
//   Purchases          accountant.purchases.<co>       (bills, vendors and balances, vendor statements, vendor credits, payments and wires)
//   Journal entries    accountant.journal.<co>         (WRITE a journal entry; it waits for a DIFFERENT person's approval. The list opens
//                                                       with Reports or with this switch)
//   Month-end & audit  accountant.close.<co>           (which months are closed, by whom and when; the company's audit trail)
//   Documents          accountant.documents.<co>       (bill attachments, saved files of the archived books, shared vault folders — open
//                                                       and download only; every file is checked again on the server)
// All of them are sensitive: only the super admin switches them on, no role ever grants them. Server-safe, no imports.
// SWC-safe: var + string concatenation.

export var ACCOUNTANT_COMPANIES = ['ktc', 'nextrade', 'rtm'];
export var ACCOUNTANT_COMPANY_SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
// the same names the Tax pack uses (tax-pack-reports.js TP_COMPANY_PERMS) — Reports per company
export var REPORTS_PERMS = { ktc: 'tax_pack.company.ktc', nextrade: 'tax_pack.company.nextrade', rtm: 'tax_pack.company.rtm' };
export var ACCOUNTANT_AREAS = ['bank', 'categories', 'categories_edit', 'statements', 'sales', 'purchases', 'journal', 'close', 'documents'];
// the Accounting portal's areas (per company, default off, switched on by the super admin only)
export var PORTAL_AREAS = ['sales', 'purchases', 'journal', 'close', 'documents'];
export var ACCOUNTANT_AREA_LABELS = { reports: 'Reports (P&L, balance sheet, Tax pack)', bank: 'Bank transactions', categories: 'Categories', categories_edit: 'Change categories', statements: 'Bank statements & reconciliation',
  sales: 'Sales', purchases: 'Purchases', journal: 'Write journal entries', journal_view: 'Journal entries', close: 'Month-end and audit trail', documents: 'Documents' };
export var ACCOUNTANT_PERM_PREFIX = 'accountant.';

export function accountantPerm(area, company) {
  if (area === 'reports') { return REPORTS_PERMS[company] || null; }
  if (ACCOUNTANT_AREAS.indexOf(area) < 0 || ACCOUNTANT_COMPANIES.indexOf(company) < 0) { return null; }
  return ACCOUNTANT_PERM_PREFIX + area + '.' + company;
}
// Sensitive, per-company switches, with no role defaults.
export var ACCOUNTANT_PERMS = (function () {
  var out = [];
  ACCOUNTANT_AREAS.forEach(function (a) { ACCOUNTANT_COMPANIES.forEach(function (c) { out.push(accountantPerm(a, c)); }); });
  return out;
})();
// Payroll (Max, 11 Dec 2026: "Payroll for accountant's always and super admin."): a person whose Hub role is 'accountant' always
// sees payroll amounts in the companies switched on for them; anyone else needs the super admin or the "Tax pack: payroll" switch.
export function seesPayroll(role, hasPayrollSwitch) { return hasPayrollSwitch === true || String(role || '') === 'accountant'; }
export function isAccountantPerm(perm) { return ACCOUNTANT_PERMS.indexOf(String(perm || '')) >= 0; }

// isSuperAdmin: the verified super admin (everything). has(perm) → boolean.
// → { ktc: { reports, bank, categories, categories_edit, statements, sales, purchases, journal, journal_view, close, documents }, ... }
// statements = "Bank statements & reconciliation" (the Accounting portal's statements build decides what it opens)
// Change categories counts only together with Bank transactions (nobody changes a line they cannot see); Categories (the list) is
// open to a person who may change categories. Journal entries (the list) open with Reports or with "Write journal entries".
export function accountantScope(isSuperAdmin, has, reportsOpen) {
  var out = {};
  ACCOUNTANT_COMPANIES.forEach(function (c) {
    function on(area) { return isSuperAdmin === true || (typeof has === 'function' && has(accountantPerm(area, c)) === true); }
    var bank = on('bank');
    var edit = bank && on('categories_edit');
    var reports = on('reports') && reportsOpen !== false;
    out[c] = { reports: reports, bank: bank, categories: on('categories') || edit, categories_edit: edit, statements: on('statements'),
      sales: on('sales'), purchases: on('purchases'), journal: on('journal'), journal_view: reports || on('journal'), close: on('close'), documents: on('documents') };
  });
  return out;
}
export function companiesWith(scope, area) { return ACCOUNTANT_COMPANIES.filter(function (c) { return !!(scope && scope[c] && scope[c][area] === true); }); }

// The visibility window (employees see only the permitted history; Max's rule). The accountant's bank lines always use it (GM 5 Dec,
// until Max says otherwise). ONE switch point for the Tax pack reports: false = the reports stay as they were (no window); set it to
// true to clamp an accountant's report periods to the window as well (the super admin is never limited).
export var REPORTS_USE_VISIBILITY_WINDOW = false;
