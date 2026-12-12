// Accountant access (Max, 5 Dec 2026: "I should be able to let the accountant look at the bank transactions as well as reports and
// all that stuff. And categorizations. And it should be some sort of settings that I can set for each user who's an accountant.")
// The switches the super admin sets per person and per company (KTC, Nextrade, RTM — US companies only; Egypt is never here):
//   Reports            tax_pack.company.<co>           (the Tax pack: P&L, balance sheet, trial balance, GL, aging, 1099, readiness)
//   Bank transactions  accountant.bank.<co>            (view the company's bank lines)
//   Categories         accountant.categories.<co>      (view the company's category list)
//   Change categories  accountant.categories_edit.<co> (change the category of ONE bank line at a time; needs Bank transactions too)
// All of them are sensitive: only the super admin switches them on, no role ever grants them. Server-safe, no imports.
// SWC-safe: var + string concatenation.

export var ACCOUNTANT_COMPANIES = ['ktc', 'nextrade', 'rtm'];
export var ACCOUNTANT_COMPANY_SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
// the same names the Tax pack uses (tax-pack-reports.js TP_COMPANY_PERMS) — Reports per company
export var REPORTS_PERMS = { ktc: 'tax_pack.company.ktc', nextrade: 'tax_pack.company.nextrade', rtm: 'tax_pack.company.rtm' };
export var ACCOUNTANT_AREAS = ['bank', 'categories', 'categories_edit', 'statements'];
export var ACCOUNTANT_AREA_LABELS = { reports: 'Reports (P&L, balance sheet, Tax pack)', bank: 'Bank transactions', categories: 'Categories', categories_edit: 'Change categories', statements: 'Bank statements & reconciliation' };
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

// isSuperAdmin: the verified super admin (everything). has(perm) → boolean. → { ktc: { reports, bank, categories, categories_edit, statements }, ... }
// statements = "Bank statements & reconciliation" (the Accounting portal; who may do what there: statement-portal-rules.js)
// Change categories counts only together with Bank transactions (nobody changes a line they cannot see); Categories (the list) is
// open to a person who may change categories.
export function accountantScope(isSuperAdmin, has, reportsOpen) {
  var out = {};
  ACCOUNTANT_COMPANIES.forEach(function (c) {
    function on(area) { return isSuperAdmin === true || (typeof has === 'function' && has(accountantPerm(area, c)) === true); }
    var bank = on('bank');
    var edit = bank && on('categories_edit');
    out[c] = { reports: on('reports') && reportsOpen !== false, bank: bank, categories: on('categories') || edit, categories_edit: edit, statements: on('statements') };
  });
  return out;
}
export function companiesWith(scope, area) { return ACCOUNTANT_COMPANIES.filter(function (c) { return !!(scope && scope[c] && scope[c][area] === true); }); }

// The visibility window (employees see only the permitted history; Max's rule). The accountant's bank lines always use it (GM 5 Dec,
// until Max says otherwise). ONE switch point for the Tax pack reports: false = the reports stay as they were (no window); set it to
// true to clamp an accountant's report periods to the window as well (the super admin is never limited).
export var REPORTS_USE_VISIBILITY_WINDOW = false;
