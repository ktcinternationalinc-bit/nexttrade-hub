// v55.83-RE — Unified Accounting Permissions (Max, Nov 8 15:12, "Claude
// Implementation Instructions — KTC Hub & Wave Hub — Unified Accounting
// Permissions"). ONE definition used by every accounting screen (ClickBooks /
// KTC Hub and the Wave Hub screens) and by the server, so both hubs behave
// identically:
//
//   P1  accounting.view           Accounting Access — opens the Accounting
//                                 module in both hubs; REQUIRED before any other
//                                 accounting permission takes effect.
//   P2  accounting.view_totals    Bank & Financial Summary — Bank Balance,
//                                 Came In, Went Out, Sales, Net Moved,
//                                 Projected Net.
//   P3  accounting.view_invoicing Invoicing & Collections — Invoiced, Paid,
//                                 Still Open, Collected (+ their records).
//   Always visible with P1: Expected (≤30 / 31–60 / 61–90 / 90+), Bills Due,
//   Late, Total Overdue — clickable to their records.
//
// Card navigation is NOT tied to P2: a card is clickable when its own group is
// allowed. A P2 card without P2 shows "Restricted" and does not open (its rows
// would add up to the restricted number). Super admin (and the owner/admin
// roles, which the server already treats as all-permissions) see everything.
// Pure functions — the launch test runs them for real.

// v55.83-RF (Max, Nov 8 15:25: "2 switches with same permissioning for both")
// — P1 is now TWO area switches, one per hub, with the SAME P2/P3 rules inside
// each:  P1a accounting.clickbooks.access → ClickBooks (KTC Hub) screens;
//        P1b accounting.wavehub.access    → Wave Hub screens.
// The Accounting menu shows with either. The RE key accounting.view is
// retired but still honoured as "both" so nobody is locked out before the RF
// SQL moves its holders onto the two switches.
export var P1 = 'accounting.view'; // retired — counts as both hubs
export var P1_KTC = 'accounting.clickbooks.access';
export var P1_WAVE = 'accounting.wavehub.access';
export var P2 = 'accounting.view_totals';
export var P3 = 'accounting.view_invoicing';
// Max 9 Dec 2026: "certain things need special permissioning ... managerial accounting insight, and that has to be a new permission"
// — U.S. side. Without it: All Invoices shows "Restricted" for Invoiced, Paid in period and Still open, and Books shows
// "Restricted" for Still open. OFF for everyone until the super admin switches it on (never from a role); the super admin always has it.
export var MANAGERIAL_INSIGHT = 'accounting.managerial_insight';
export function canSeeInsight(isSuperAdmin, mp) { return isSuperAdmin === true || !!(mp && mp[MANAGERIAL_INSIGHT] === true); }
// Max 9 Dec (later, on the Stats screen): "another place ... also needs to be restricted. Same places, same things ... it should be
// restricted in every place that has those items." ONE mask for the Stats / Books period answer: without the switch the server
// sends NO invoice totals (invoiced, collected, still open — with their counts and rows), no per-month invoiced / collected / net
// cash, and no income side of the Income Statement (money in by category, real income, taxable income). Bills and spending stay.
export var INSIGHT_WORDS = 'needs Managerial accounting insight';
var INSIGHT_INCOME_KEYS = ['in_categories', 'in_transfers', 'in_uncategorized', 'total_in', 'real_income', 'taxable_income', 'not_pnl_in'];
export function maskStatsInsight(p, allowed) {
  if (!p || allowed === true) { return p; }
  var o = Object.assign({}, p);
  if (p.invoices) { o.invoices = Object.keys(p.invoices).reduce(function (a, k) { a[k] = null; return a; }, {}); }
  if (p.drills) { o.drills = Object.assign({}, p.drills, { invoiced: [], collected: [], collected_on_period: [], open_invoices: [] }); }
  if (p.months) {
    o.months = p.months.map(function (m) {
      var c = Object.assign({}, m);
      ['invoiced', 'invoiced_count', 'collected', 'collected_count', 'net', 'net_cash'].forEach(function (k) { if (k in c) { c[k] = null; } });
      return c;
    });
  }
  if (p.spending) {
    var s = Object.assign({}, p.spending);
    INSIGHT_INCOME_KEYS.forEach(function (k) { delete s[k]; });
    s.in_rows = []; s.income_restricted = true;
    o.spending = s;
  }
  o.insight_restricted = true;
  return o;
}
// Books cash flow: the money collected on invoices (of which SALES) and what is expected in (open invoices due) are invoice totals.
// The invoice ROWS stay; the totals and what is worked out from them (projected net) are not sent.
export function maskCashflowInsight(p, allowed) {
  if (!p || allowed === true) { return p; }
  var o = Object.assign({}, p);
  o.sales_in = null;
  if (p.ahead) { o.ahead = Object.assign({}, p.ahead, { expected_in: null, projected_net: null }); }
  if (p.drills) {
    var d = Object.assign({}, p.drills);
    ['sales_in', 'expected_in'].forEach(function (k) { if (d[k] && !d[k].masked) { d[k] = Object.assign({}, d[k], { sum: null }); } });
    o.drills = d;
  }
  o.insight_restricted = true;
  return o;
}
// Forecast (also the Expected / Late cards on Books): what is coming in per due window is open A/R. Rows stay; the per-window
// totals, the net / running position worked out from them and the left-out older total are not sent.
export function maskForecastInsight(p, allowed) {
  if (!p || allowed === true) { return p; }
  var o = Object.assign({}, p);
  if (p.buckets) {
    o.buckets = {};
    Object.keys(p.buckets).forEach(function (k) { o.buckets[k] = Object.assign({}, p.buckets[k], { ar: null, net: null, running: null }); });
  }
  if (p.excluded_old) { o.excluded_old = Object.assign({}, p.excluded_old, { sum: null }); }
  o.insight_restricted = true;
  return o;
}
// Books (view: 'books') for a person without the switch: the Still open total and its rows are not sent at all.
export function maskBooksInsight(p, allowed) {
  if (!p || allowed === true) { return p; }
  var o = Object.assign({}, p);
  if (p.invoices) { o.invoices = Object.assign({}, p.invoices, { still_open_from_period: null }); }
  if (p.drills) { o.drills = Object.assign({}, p.drills, { open_invoices: [] }); }
  o.insight_restricted = true;
  return o;
}
export var KTC_SCREENS = ['books_home', 'all_txns', 'categories', 'bills', 'wires', 'waiting', /* v55.83-SI */ 'monthend', /* v55.83-SK */ 'journals', /* v55.83-SL */ 'period_stats', 'forecast', 'clickbooks_reports', 'clickbooks_admin', 'profitability_cash_flow', /* v55.83-AAI */ 'wave_cleanup', /* Profitability merge 4 Dec */ 'profitability_merged'];
export var WAVE_SCREENS = ['dashboard', 'review', 'invoices', /* Invoices merge 5 Dec */ 'invoices_merged', 'all_invoices', 'proformas', 'recon', 'customers', 'arhistory', 'ledger', 'customers_overview', 'balances', 'sales_report', 'pnl', 'purchaseorders', 'wavehub', 'company'];

// hub: 'ktc' | 'wave' | undefined (= either hub)
export function acctAccess(isSuperAdmin, mp, role, hub) {
  var all = isSuperAdmin === true; /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  var m = mp || {};
  var legacy = m[P1] === true;
  var ktc = all || legacy || m[P1_KTC] === true;
  var wave = all || legacy || m[P1_WAVE] === true;
  var access = hub === 'ktc' ? ktc : hub === 'wave' ? wave : (ktc || wave);
  return {
    access: access,
    ktc: ktc,
    wave: wave,
    // v55.83-TP (Max, Nov 17) — money totals (bank balance, came in / went out, net) are SENSITIVE: only the super admin or an
    // explicit grant; an owner / admin role no longer implies them.
    fin: access && (isSuperAdmin === true || m[P2] === true),
    inv: access && (all || m[P3] === true),
    ops: access,
  };
}
// Which hub a screen belongs to ('both' for the audit trail).
export function screenHub(key) { return KTC_SCREENS.indexOf(key) >= 0 ? 'ktc' : WAVE_SCREENS.indexOf(key) >= 0 ? 'wave' : 'both'; }

// Which group a dashboard value belongs to.
export var CARD_GROUP = {
  bank_balance: 'fin', came_in: 'fin', went_out: 'fin', sales: 'fin', net_moved: 'fin', projected_net: 'fin',
  invoiced: 'inv', paid: 'inv', still_open: 'inv', collected: 'inv',
  expected: 'ops', bills_due: 'ops', late: 'ops', total_overdue: 'ops',
};
export function cardAllowed(v, card) { var g = CARD_GROUP[card] || 'fin'; return !!(v && v[g]); }

function nullNums(o, keys) {
  if (!o) { return o; }
  var c = Object.assign({}, o);
  keys.forEach(function (k) { if (Object.prototype.hasOwnProperty.call(c, k)) { c[k] = null; } });
  return c;
}
var LOCKED_DRILL = { masked: true, count: null, sum: null, rows: [] };

// Books (cash flow): Came In / Went Out / Net Moved / Sales / Projected Net are
// P2; Expected In and Bills Due (with their records) stay with P1.
export function maskCashflow(p, v) {
  if (!p || (v && v.fin)) { return p; }
  var o = Object.assign({}, p);
  o.summary = p.summary ? Object.keys(p.summary).reduce(function (a, k) { a[k] = null; return a; }, {}) : p.summary;
  o.sales_in = null; o.sales_in_count = null;
  if (p.ahead) { o.ahead = nullNums(p.ahead, ['projected_net']); }
  if (p.drills) {
    o.drills = Object.assign({}, p.drills, { sales_in: LOCKED_DRILL, came_in: LOCKED_DRILL, went_out: LOCKED_DRILL });
  }
  o.fin_restricted = true;
  return o;
}

// Stats / period engine: invoice figures are P3; bill payments, net cash and
// the spending/income analysis (Went Out, Sales) are P2; bills entered and
// bills still open (what we owe) stay with P1 like Bills Due.
export function maskPeriodStats(p, v) {
  if (!p) { return p; }
  var o = Object.assign({}, p);
  var d = Object.assign({}, p.drills || {});
  if (!(v && v.inv)) {
    o.invoices = p.invoices ? Object.keys(p.invoices).reduce(function (a, k) { a[k] = null; return a; }, {}) : p.invoices;
    d.invoiced = []; d.collected = []; d.collected_on_period = []; d.open_invoices = [];
    o.inv_restricted = true;
  }
  if (!(v && v.fin)) {
    o.bills = nullNums(p.bills, ['paid', 'paid_count']);
    d.bills_paid = [];
    o.spending = null;
    o.fin_restricted = true;
  }
  o.drills = d;
  o.months = (p.months || []).map(function (m) {
    var c = Object.assign({}, m);
    if (!(v && v.inv)) { ['invoiced', 'invoiced_count', 'collected', 'collected_count'].forEach(function (k) { if (k in c) { c[k] = null; } }); }
    if (!(v && v.fin)) { ['bills_paid', 'bills_paid_count', 'bill_payments', 'net_cash', 'net'].forEach(function (k) { if (k in c) { c[k] = null; } }); }
    return c;
  });
  return o;
}

// Books needs only open balances for staff without invoice activity visibility.
export function booksOpenInvoices(p) {
  return {
    invoices: { still_open_from_period: p.invoices.still_open_from_period },
    drills: {
      open_invoices: p.drills.open_invoices.map(function (row) {
        return { ref: row.ref, rel: row.rel, who: row.who, date: row.date, due: row.due, open: row.open, amount: row.open, source: row.source };
      }),
    },
    books_open_only: true,
  };
}

// Forecast: expected (D buckets), late (L buckets) and bills due stay with P1;
// the net / running position and the bank balance are P2.
export function maskForecast(p, v) {
  if (!p || (v && v.fin)) { return p; }
  var o = Object.assign({}, p);
  if (p.buckets) {
    o.buckets = {};
    Object.keys(p.buckets).forEach(function (k) { o.buckets[k] = nullNums(p.buckets[k], ['net', 'running']); });
  }
  o.bank_balance = null;
  o.fin_restricted = true;
  return o;
}
