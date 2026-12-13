// Accounting portal — the left menu (Max 11-12 Dec 2026: "just make sure that we have all the spots, that everything that we have is
// there"). Every spot, grouped the way QuickBooks Online groups them, and who sees each one. The SERVER decides what each person may
// read (the Tax pack route per company, the accountant route per area); this only hides a menu item that would open nothing.
// Plain JS (no JSX): safe in the browser and in node tests.

// [key, label, one line under the heading]
export var PORTAL_GROUPS = [
  { key: 'home', label: 'Home', items: [['home', 'Home', 'The company and year at a glance: what is ready, what is open and what still needs work.']] },
  // v55.83-AGW (Max 12 Dec 2026: "We have all of the breakdowns of the income, the expenses. We can change it right in there.")
  { key: 'income', label: 'Income & expenses', items: [['income_expenses', 'Income & expenses', 'Every income and expense category with its lines, debits, credits and amount — click a category for its transactions, change a line’s category right there.']] },
  { key: 'banking', label: 'Banking', items: [
    // v55.83-AGW (Max 12 Dec: "There is no bank reconciliation ... it's got to be full"): named for what it does, first in Banking
    ['statements', 'Bank reconciliation & statements', 'Every bank and card account, month by month: drop in the real statement PDF, review the Hub’s matches with the bank feed, then Reconcile the month when the difference is zero.'],
    ['transactions', 'Transactions', 'Every money movement of the company, as the books hold it.'],
    ['bank', 'Bank transactions', 'The company’s bank lines, with their categories (one line changed at a time, where switched on).'],
    ['categories', 'Categories', 'The company’s category list.'],
  ] },
  { key: 'sales', label: 'Sales', items: [['sales', 'Sales', 'Invoices, customers, customer statements, open balances, settled invoices, credits and write-offs.']] },
  { key: 'purchases', label: 'Purchases', items: [['purchases', 'Purchases', 'Bills, vendors, vendor statements, credits, payments and wires.']] },
  { key: 'reports', label: 'Reports', items: [
    ['profit_loss', 'Profit & Loss', 'Income and expenses — in total, by month, or against last year.'],
    ['balance_sheet', 'Balance Sheet', 'What the company owns and owes on the last day of the period.'],
    ['trial_balance', 'Trial Balance', 'Every account’s debit or credit balance on the last day of the period.'],
    ['general_ledger', 'General Ledger', 'Every line posted in the period, in date order.'],
    ['aging', 'AR and AP Aging', 'Open customer invoices and vendor bills by age.'],
    ['cash_flow', 'Cash Flow Statement', 'Where the cash came from and went.'],
    ['sales_by_customer', 'Sales by Customer', 'Sales for the period, customer by customer.'],
  ] },
  { key: 'journal', label: 'Journal entries', items: [['journal', 'Journal entries', 'Entries made in the books by hand, with who made them and why.']] },
  { key: 'taxes', label: 'Taxes', items: [
    ['list_1099', '1099 list', 'Payees who need a 1099 review for the calendar year.'],
    ['payroll', 'Payroll (941 / 940 / W-2)', 'The saved payroll reports and tax forms.'],
  ] },
  { key: 'close', label: 'Close the books', items: [
    ['readiness', 'Readiness check', 'Every gap to close before filing, for the company’s tax year.'],
    ['close', 'Month-end close', 'Month-end status for each month, and the audit trail.'],
  ] },
  { key: 'history', label: 'History', items: [['history', 'Archived books', 'The old books, kept in the Hub: KTC Wave, Nextrade QuickBooks and Wave, RTM Wave.']] },
  { key: 'documents', label: 'Documents', items: [['documents', 'Documents', 'Statements, receipts, bills and other files kept for the books.']] },
];
// the menu spots that are Tax pack reports (asked from the Tax pack route for the chosen company and period)
export var REPORT_SECTIONS = { profit_loss: 1, balance_sheet: 1, trial_balance: 1, general_ledger: 1, aging: 1, cash_flow: 1, sales_by_customer: 1, list_1099: 1, readiness: 1 };
// the spots the Data build's sections fill (each gets { company, from, to, scope, theme })
export var DATA_SECTIONS = { transactions: 1, sales: 1, purchases: 1, journal: 1, close: 1, documents: 1 };
// Profit & Loss: three ways to read it
export var PNL_VIEWS = [['profit_loss', 'Total'], ['pnl_months', 'By month'], ['pnl_compare', 'vs last year']];

// the companies an accountant area is switched on for (accountant route scope)
export function companiesFor(acct, area) { return ['ktc', 'nextrade', 'rtm'].filter(function (k) { return !!(acct && acct.companies && acct.companies[k] && acct.companies[k][area] === true); }); }
// each Data spot opens with its OWN switch (accountant route areas), never by Reports alone (Codex QA 12 Dec 07:12Z: a person switched on
// for Nextrade Sales only must see Sales, for Nextrade, with no Reports)
export var SECTION_AREA = { transactions: 'bank', sales: 'sales', purchases: 'purchases', journal: 'journal_view', close: 'close', documents: 'documents', bank: 'bank', categories: 'categories' };
// → the companies this spot opens for this person (the company buttons at the top follow the spot chosen)
export function sectionCompanies(key, ctx) {
  var c = ctx || {}; var reports = (c.allowed || []).slice();
  if (SECTION_AREA[key]) { return companiesFor(c.acct, SECTION_AREA[key]); }
  if (key === 'statements') { var st = companiesFor(c.acct, 'statements'); return ['ktc', 'nextrade', 'rtm'].filter(function (k) { return reports.indexOf(k) >= 0 || st.indexOf(k) >= 0; }); }
  if (key === 'history') { return []; } // the archived books have their own book picker
  return reports; // home, the reports, 1099, payroll, readiness: the Tax pack companies
}

// ctx: { allowed: [Tax pack companies], acct: accountant scope answer, histBooks: [archived books], payroll: true|false }
export function itemVisible(key, ctx) {
  var c = ctx || {}; var reports = !!(c.allowed && c.allowed.length);
  if (key === 'bank' || key === 'categories') { return companiesFor(c.acct, key).length > 0; }
  if (key === 'statements') { return reports || companiesFor(c.acct, 'statements').length > 0; } // Build 1: accountants switched on for a company's bank statements
  if (key === 'payroll') { return reports && c.payroll === true; } // super admin, accountants, "Tax pack: payroll" (the server decides)
  if (key === 'history') { return !!(c.histBooks && c.histBooks.length); }
  if (DATA_SECTIONS[key]) { return companiesFor(c.acct, SECTION_AREA[key]).length > 0; } // its own switch, for at least one company
  return reports; // home, statements, reports, 1099, readiness
}
// → the groups with only the items this person may open (empty groups dropped)
export function portalMenu(ctx) {
  return PORTAL_GROUPS.map(function (g) { return { key: g.key, label: g.label, items: g.items.filter(function (t) { return itemVisible(t[0], ctx); }) }; })
    .filter(function (g) { return g.items.length > 0; });
}
export function firstItem(ctx) { var m = portalMenu(ctx); return m.length ? m[0].items[0][0] : null; }
export function itemOf(key) {
  for (var i = 0; i < PORTAL_GROUPS.length; i++) { for (var j = 0; j < PORTAL_GROUPS[i].items.length; j++) { if (PORTAL_GROUPS[i].items[j][0] === key) { return { group: PORTAL_GROUPS[i], item: PORTAL_GROUPS[i].items[j] }; } } }
  return null;
}
// where a readiness item leads (its area → the menu spot that fixes it)
export var AREA_SECTION = { 'Uncategorised': 'income_expenses', 'Bank reconciliation': 'statements', 'Wave archive reconciliation': 'statements', 'Statement coverage': 'statements', 'Daily feed': 'statements',
  'Invoices': 'sales', 'Payroll': 'income_expenses', 'Months with no data': 'general_ledger', 'Accountant decisions': 'journal', 'Cash source': 'profit_loss' };
