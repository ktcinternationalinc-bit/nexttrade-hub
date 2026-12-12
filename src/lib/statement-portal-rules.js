// Accounting portal — bank statements & reconciliation: WHO may do WHAT, in one place (Build 1, Dec 2026).
// Pure rules (no imports, no database): used by the server for every check and by the screen only to grey out buttons.
// Companies: KTC, Nextrade and RTM only (the US books). Egypt is never here.
// SWC-safe: var + string concatenation.

export var STATEMENT_COMPANIES = ['ktc', 'nextrade', 'rtm'];
export var STATEMENT_COMPANY_NAMES = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };
// the per-company accountant switch (Settings → Accountant access → "Bank statements & reconciliation"); super admin grants it only
export var STATEMENTS_PERM_PREFIX = 'accountant.statements.';
export var TAX_PACK_VIEW = 'tax_pack.view';
export var TAX_PACK_COMPANY = { ktc: 'tax_pack.company.ktc', nextrade: 'tax_pack.company.nextrade', rtm: 'tax_pack.company.rtm' };
export var TAX_PACK_PAYROLL = 'tax_pack.payroll';
export var PRIVATE_ACCOUNTS_PERM = 'bank.view_private';

// PAYROLL (Max, 11 Dec 2026: "Payroll for accountant's always and super admin.") — ONE rule for who may open a real statement PDF
// (it shows payroll debits) and see the amounts of payroll lines in the reconciliation list. Everyone else who may see the
// company's statements sees the grid and the status, and payroll lines as "Payroll (hidden)" with no amount; the totals and the
// difference are still worked out on the server, so the month balances. Change it here and only here.
export var STATEMENT_PAYROLL_RULE = {
  superAdmin: true,              // the super admin, always
  statementsAccountant: true,    // an accountant switched on for "Bank statements & reconciliation" of THAT company, always
  taxPackPayroll: true,          // anyone holding the Tax pack payroll switch
};

// The OLD rule (statements needed Tax pack payroll before anything could be seen). Off in Build 1; true switches it back: nobody but
// the super admin sees any statement without the Tax pack payroll switch.
export var STATEMENTS_REQUIRE_TAX_PACK_PAYROLL = false;

// The history window (employees see only the permitted history; only the super admin sees all-time). true = a statement whose
// period starts before the window's first day is not shown to anyone but the super admin. One switch point.
export var STATEMENTS_USE_VISIBILITY_WINDOW = true;

// isSuperAdmin: the verified super admin. has(perm) → boolean (the server's permission check). company: 'ktc' | 'nextrade' | 'rtm'.
// → { view, upload, reconcile, approve, payroll, manage }
//   view       see the grid, the status, the reconciliation (payroll lines hidden unless payroll)
//   upload / reconcile / approve   add statement PDFs, type balances, tick lines, reconcile, approve a typed first opening
//   payroll    open the real PDF and see payroll lines (STATEMENT_PAYROLL_RULE)
//   manage     reopen any reconciled statement, void a statement, add an account that is not in the bank feed (super admin only)
export function statementRights(isSuperAdmin, has, company) {
  var none = { view: false, upload: false, reconcile: false, approve: false, payroll: false, manage: false };
  if (STATEMENT_COMPANIES.indexOf(company) < 0) { return none; }
  var h = typeof has === 'function' ? has : function () { return false; };
  if (isSuperAdmin === true) { return { view: true, upload: true, reconcile: true, approve: true, payroll: STATEMENT_PAYROLL_RULE.superAdmin === true, manage: true }; }
  var accountant = h(STATEMENTS_PERM_PREFIX + company) === true;
  var reports = h(TAX_PACK_VIEW) === true && h(TAX_PACK_COMPANY[company]) === true;
  var view = accountant || reports;
  if (!view || (STATEMENTS_REQUIRE_TAX_PACK_PAYROLL === true && h(TAX_PACK_PAYROLL) !== true)) { return none; }
  var payroll = (STATEMENT_PAYROLL_RULE.statementsAccountant === true && accountant) || (STATEMENT_PAYROLL_RULE.taxPackPayroll === true && h(TAX_PACK_PAYROLL) === true);
  return { view: true, upload: accountant, reconcile: accountant, approve: accountant, payroll: payroll, manage: false };
}

// Reopen: the super admin always; a person who reconciles may reopen a statement that shows Recheck (a ticked line changed later,
// or the previous statement's closing moved), so it can be fixed and reconciled again.
export function mayReopen(rights, effective) {
  return !!(rights && (rights.manage === true || (rights.reconcile === true && effective === 'recheck')));
}
