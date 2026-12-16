// Tax pack (Max, 5 Dec 2026: "25 was not filed. None of them were filed. So we need to have everything ready." — and: KTC, Nextrade
// and RTM have to be done). Everything the accountants need for the 2025 and 2026 returns, straight from the Hub: P&L, balance sheet,
// trial balance, general ledger, AR / AP aging, the 1099 list and a readiness check. PURE helpers (no database) — safe in the browser
// and on the server. SWC-safe: var + string concatenation.
//
// WHERE EACH NUMBER COMES FROM (no day is ever counted twice):
//   KTC       Wave ledger archived in the Hub (wave_history, business 'ktc') up to 31 Oct 2026; the Hub's ClickBooks books from 1 Nov 2026.
//             Wave lines dated 1-27 Nov 2026 are comparison only (never in a total).
//   Nextrade  Wave history archived in the Hub (cash basis, wave_history.cash_entries) up to 31 May 2026; the Hub's categorised bank
//             lines from 1 Jun 2026. QuickBooks is a separate historical comparison.
//   RTM       the Hub's categorised bank lines. RTM's Wave books end 29 Dec 2023 (Transaction history, book 'rtm'). RTM's TAX YEAR
//             runs 1 Nov – 31 Oct (Max 8 Dec 2026): tax year 2025 = 1 Nov 2024 – 31 Oct 2025; years, quarters and months follow it.
import { trialBalance as waveTrialBalance, profitLoss as waveProfitLoss, balanceSheet as waveBalanceSheet } from './ktc-wave-archive';
// KTC Internal view (Max 12 Dec 2026: "keep the same logic that we had before") — Period Stats' breakdown of money sent to RTM, imported
import { buildPaidThroughBlocks, remainderRows, partyKeyOf } from './paid-through-blocks';

export var TP_COMPANIES = {
  ktc: { key: 'ktc', label: 'KTC International Enterprises LLC', short: 'KTC', basis: 'Cash — money in and money out (KTC files on the cash basis)', both_bases: true },
  nextrade: { key: 'nextrade', label: 'Nextrade Industries LLC', short: 'Nextrade', basis: 'Cash — money in and money out' },
  rtm: { key: 'rtm', label: 'RTM', short: 'RTM', basis: 'Cash — money in and money out' },
};
// KTC files on the CASH basis (Max 9 Dec 2026: "we are on a cash basis … That's how we do our taxes") and wants a switch: "a button that
// shows us based on accrual and based on cash". Cash is the default. Nextrade and RTM books are cash only.
export var TP_BASES = { cash: 'Cash', accrual: 'Accrual' };
export var BASIS_WORDS = {
  cash: 'Cash — money in and money out (KTC files on the cash basis)',
  accrual: 'Accrual — sales when invoiced, as Wave kept the ledger (for comparison; KTC files on the cash basis)',
};
// → 'cash' | 'accrual' (only KTC has the choice; anything unknown is cash)
export function basisFor(company, asked) { return TP_COMPANIES[company] && TP_COMPANIES[company].both_bases === true && asked === 'accrual' ? 'accrual' : 'cash'; }
export function basisWords(company, basis) { return TP_COMPANIES[company] && TP_COMPANIES[company].both_bases === true ? BASIS_WORDS[basis === 'accrual' ? 'accrual' : 'cash'] : TP_COMPANIES[company].basis; }
export var CASH_ADJ = {
  ar: 'Cash basis: change in customer balances (invoiced, not yet collected / collected from earlier invoices)',
  ap: 'Cash basis: change in vendor balances (billed, not yet paid / paid from earlier bills)',
  prepay: 'Cash basis: change in customer prepayments and credits (money received before the sale)',
};
// Wave per-account totals for a period → the lines that turn Wave's ACCRUAL profit into CASH profit:
//   cash income   = accrual income − increase in receivables + increase in customer prepayments
//   cash expenses = accrual expenses − increase in payables
// Each is ONE visible line (never hidden inside another account), so the accountant can see exactly what the switch changes.
export function cashAdjustFromWave(totals) {
  var ar = 0, ap = 0, pre = 0;
  (totals || []).forEach(function (a) { var t = String(a.account_type || ''); var d = n(a.debit_minor) - n(a.credit_minor);
    if (t === 'System Receivable Invoice') { ar += d; } else if (t === 'System Payable Bill') { ap -= d; } else if (t === 'Customer Prepayments and Customer Credits') { pre -= d; } });
  var out = [];
  if (ar !== 0) { out.push({ account: CASH_ADJ.ar, group: 'income', amount_minor: -ar, cash_adjustment: true }); }
  if (pre !== 0) { out.push({ account: CASH_ADJ.prepay, group: 'income', amount_minor: pre, cash_adjustment: true }); }
  if (ap !== 0) { out.push({ account: CASH_ADJ.ap, group: 'expense', amount_minor: -ap, cash_adjustment: true }); }
  return out;
}
export var TP_YEARS = ['2025', '2026'];
// Tax-year end month per company (12 = the calendar year). RTM: 31 Oct (Max 8 Dec 2026: "RTM's fiscal year ends at the end of October").
export var TP_FISCAL_END = { rtm: 10 };
// RTM's tax year 2027 started 1 Nov 2026 — its lines have to be in the pack as they come in.
var TP_YEARS_BY_COMPANY = { rtm: ['2025', '2026', '2027'] };
export function yearsFor(company) { return TP_YEARS_BY_COMPANY[company] || TP_YEARS; }
export function fiscalEnd(company) { return TP_FISCAL_END[company] || 12; }
// Per-company access (Max 5 Dec: "specific to specific companies, for the tax purposes"). Anyone but the super admin sees ONLY the
// companies switched on for them — in the picker, every report and every download; the route refuses the others (403).
export var TP_COMPANY_PERMS = { ktc: 'tax_pack.company.ktc', nextrade: 'tax_pack.company.nextrade', rtm: 'tax_pack.company.rtm' };
// has(perm) → boolean. → the company keys this person may open, in picker order
export function companiesAllowed(isSuperAdmin, has) {
  return Object.keys(TP_COMPANIES).filter(function (k) { return isSuperAdmin === true || (typeof has === 'function' && has(TP_COMPANY_PERMS[k]) === true); });
}
export var TP_REPORTS = { profit_loss: 'Profit & Loss', balance_sheet: 'Balance Sheet', trial_balance: 'Trial Balance', general_ledger: 'General Ledger', aging: 'AR and AP aging', list_1099: '1099 list', readiness: 'Readiness check' };
export var KTC_WAVE_LAST_DAY = '2026-10-31';
export var KTC_HUB_FIRST_DAY = '2026-11-01';
export var NEXTRADE_WAVE_LAST_DAY = '2026-05-31';
export var NEXTRADE_HUB_FIRST_DAY = '2026-06-01';
export var LIMIT_1099_MINOR = 60000; // $600 — payments made in 2025 and earlier
// 1099-NEC / 1099-MISC threshold by the year the money was paid (One Big Beautiful Bill Act s.70433): $600 up to 2025, $2,000 for
// payments made from 1 Jan 2026 (the IRS indexes it for inflation from 2027 — check the IRS figure before filing 2027 forms).
// An attorney's gross proceeds stay at $600, so a legal payee from $600 is still listed, with a flag.
export var LIMIT_1099_2026_MINOR = 200000;
export var LIMIT_1099_ATTORNEY_MINOR = 60000;
export function limit1099(year) { return Number(year) >= 2026 ? LIMIT_1099_2026_MINOR : LIMIT_1099_MINOR; }
// Forms for a year are due 31 January of the next year; a Saturday or Sunday moves it to the Monday (2025 forms: 2 Feb 2026;
// 2026 forms: 1 Feb 2027).
export function due1099(year) {
  var y = Number(year) + 1; var d = new Date(Date.UTC(y, 0, 31)); var w = d.getUTCDay();
  if (w === 6) { d = new Date(Date.UTC(y, 1, 2)); } else if (w === 0) { d = new Date(Date.UTC(y, 1, 1)); }
  return d.toISOString().substring(0, 10);
}
export var DUE_1099 = due1099(2026);
export var SOURCES = {
  wave_ktc: 'KTC Wave ledger (kept in the Hub)',
  clickbooks: 'Hub books — ClickBooks (KTC)',
  wave_cash: 'Nextrade Wave history (cash basis, kept in the Hub)',
  hub_bank: 'Hub bank lines (categorised in the Hub)',
  hub_invoices: 'Hub invoices and payments',
  hub_bills: 'Hub bills and bill payments',
  ktc_wave_to_rtm: 'KTC’s Wave — money KTC sent to RTM (RTM accounts / days the Hub has no RTM bank line for)',
  via_rtm: 'Paid via RTM — KTC’s bills RTM paid, the rest stays Professional fees (Internal view only)', // KTC Internal view (Max 12 Dec 2026) — never in the Tax view
};
export var GROUPS = { income: 'Income', cogs: 'Cost of goods sold', expense: 'Expenses', other_income: 'Other income', other_expense: 'Other expenses' };
var GROUP_ORDER = ['income', 'cogs', 'expense', 'other_income', 'other_expense'];
export var PAYROLL_RE = /\b(payroll|salar(?:y|ies)|wages?|gross pay|employer tax(?:es)?|warehouse staff)\b/i;

export function validDate(x) { return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(x + 'T00:00:00Z').toISOString().substring(0, 10) === x; }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function lastDay(y, m) { return y + '-' + pad(m) + '-' + pad(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
function n(v) { return Number(v || 0); }
function minDate(a, b) { return a < b ? a : b; }
function maxDate(a, b) { return a > b ? a : b; }

// the tax year a day falls in: RTM 2024-11-01 → '2025'; the calendar-year companies → the day's own year
export function fiscalYearOf(company, d) { var y = Number(String(d).substring(0, 4)); var fe = fiscalEnd(company); return String(fe < 12 && Number(String(d).substring(5, 7)) > fe ? y + 1 : y); }
export function yearPeriod(company, year) { var y = Number(year); var fe = fiscalEnd(company); return fe < 12 ? { from: (y - 1) + '-' + pad(fe + 1) + '-01', to: lastDay(y, fe) } : { from: y + '-01-01', to: y + '-12-31' }; }
// short button name: 'FY2025' for a Nov–Oct company, '2025' for the others
export function yearName(company, year) { return fiscalEnd(company) < 12 ? 'FY' + year : String(year); }
// month p (1 = the first month of the tax year) → { y, m }
function fiscalMonth(company, year, p) { var fe = fiscalEnd(company); var m = ((fe + p - 1) % 12) + 1; return { y: fe < 12 && m > fe ? Number(year) - 1 : Number(year), m: m }; }
var MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// the 12 month names in tax-year order (RTM: Nov, Dec, Jan … Oct)
export function monthNames(company) { var out = []; for (var p = 1; p <= 12; p++) { out.push(MONTH_SHORT[fiscalMonth(company, 2000, p).m - 1]); } return out; }
// year '2025' + kind year | quarter (part 1-4) | month (part 1-12, in tax-year order) | custom (from, to) → { from, to } or null.
// company is optional: without it (or for KTC / Nextrade) the year is the calendar year.
export function periodOf(year, kind, part, from, to, company) {
  if (kind === 'custom') { return validDate(from) && validDate(to) && from <= to ? { from: from, to: to } : null; }
  var y = Number(year); if (!(y >= 2000 && y <= 2100)) { return null; }
  if (kind === 'year') { return yearPeriod(company, y); }
  var p = Number(part); var a; var b;
  if (kind === 'quarter' && p >= 1 && p <= 4) { a = fiscalMonth(company, y, p * 3 - 2); b = fiscalMonth(company, y, p * 3); return { from: a.y + '-' + pad(a.m) + '-01', to: lastDay(b.y, b.m) }; }
  if (kind === 'month' && p >= 1 && p <= 12) { a = fiscalMonth(company, y, p); return { from: a.y + '-' + pad(a.m) + '-01', to: lastDay(a.y, a.m) }; }
  return null;
}

// The pieces of a period and the source that is the book for each piece.
export function segmentsFor(company, from, to) {
  var out = [];
  function add(source, f, t) { if (f <= t) { out.push({ source: source, label: SOURCES[source], from: f, to: t }); } }
  if (company === 'ktc') { add('wave_ktc', from, minDate(to, KTC_WAVE_LAST_DAY)); add('clickbooks', maxDate(from, KTC_HUB_FIRST_DAY), to); }
  else if (company === 'nextrade') { add('wave_cash', from, minDate(to, NEXTRADE_WAVE_LAST_DAY)); add('hub_bank', maxDate(from, NEXTRADE_HUB_FIRST_DAY), to); }
  else if (company === 'rtm') { add('hub_bank', from, to); }
  return out;
}
// The one source that holds the balance sheet / trial balance at a date.
export function asOfSource(company, asOf) {
  if (company === 'ktc') { return asOf <= KTC_WAVE_LAST_DAY ? 'wave_ktc' : 'clickbooks'; }
  if (company === 'nextrade') { return asOf <= NEXTRADE_WAVE_LAST_DAY ? 'wave_cash' : null; }
  return null;
}
export function monthsOf(from, to) {
  var out = []; var y = Number(from.substring(0, 4)); var m = Number(from.substring(5, 7));
  var endY = Number(to.substring(0, 4)); var endM = Number(to.substring(5, 7));
  while (y < endY || (y === endY && m <= endM)) { out.push(y + '-' + pad(m)); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

// ---------- classification ----------
// KTC Wave account (account_group / account_type from the Wave export)
export function waveGroup(a) {
  if (a.account_group === 'Income') { return a.account_type === 'Other Income' ? 'other_income' : 'income'; }
  if (a.account_group === 'Expense') { return a.account_type === 'Cost of Goods Sold' ? 'cogs' : 'expense'; }
  return null;
}
// Nextrade Wave cash history has NO account type in the file. A kind saved in the cash mapping wins; otherwise the account NAME is used
// and the account is marked guessed (the readiness check lists every guessed account for the accountant to confirm).
var BS_ASSET = /\b(checking|savings|mmkt|money market|cash on hand|petty cash|receivable|clearing|in transit|inventory|prepaid|deposits?|loan to|due from|wave payments|accumulated)\b|\b(equipment|vehicles?|furniture|machinery|building|land)$/i;
var EXPENSE_FIRST = /\b(insurance|expenses?)\b/i; // "liability Insurance", "Interest Expense" are costs, never balance-sheet accounts
var BS_LIAB = /\b(credit ?card|creditcard|amex|payable|liabilit(?:y|ies)|loan from|due to|line of credit|accrued|sales tax)\b/i;
var BS_EQUITY = /\b(equity|capital|owner|drawings?|distributions?|contributions?|retained|opening balance|member)\b/i;
var INCOME_RE = /\b(sales|income|revenue|discounts? given|sales discounts?|returned checks?|interest earned|bank interest|commission received|refunds? received)\b/i;
var OTHER_INCOME_RE = /\b(interest|other income|gain)\b/i;
var COGS_RE = /\b(purchases?|cost of goods|cogs|materials|resale|freight in|inbound freight)\b/i;
var MAPPED = { income: 'income', other_income: 'other_income', expense: 'expense', cogs: 'cogs', other_expense: 'other_expense', asset: 'Asset', liability: 'Liability', equity: 'Equity', transfer: 'Asset', not_pnl: 'Equity' };
export function cashAccountClass(name, mappedKind) {
  var mk = String(mappedKind || '').toLowerCase();
  if (MAPPED[mk]) { var v = MAPPED[mk]; return GROUPS[v] ? { group: v, bs: null, guessed: false } : { group: null, bs: v, guessed: false }; }
  var s = String(name || '');
  if (/^uncategori[sz]ed income/i.test(s)) { return { group: 'income', bs: null, guessed: false, uncategorized: true }; }
  if (/^uncategori[sz]ed expense/i.test(s)) { return { group: 'expense', bs: null, guessed: false, uncategorized: true }; }
  if (EXPENSE_FIRST.test(s)) { return { group: 'expense', bs: null, guessed: true }; }
  if (BS_LIAB.test(s)) { return { group: null, bs: 'Liability', guessed: true }; }
  if (BS_EQUITY.test(s)) { return { group: null, bs: 'Equity', guessed: true }; }
  if (BS_ASSET.test(s)) { return { group: null, bs: 'Asset', guessed: true }; }
  if (INCOME_RE.test(s)) { return { group: OTHER_INCOME_RE.test(s) && !/sales/i.test(s) ? 'other_income' : 'income', bs: null, guessed: true }; }
  if (COGS_RE.test(s)) { return { group: 'cogs', bs: null, guessed: true }; }
  return { group: 'expense', bs: null, guessed: true };
}
// Hub company category kind (company_categories.kind)
export function categoryGroup(kind) { return GROUPS[kind] ? kind : null; }

// Natural amount of a P&L group: income groups = credit − debit; cost groups = debit − credit.
function natural(group, debit, credit) { return group === 'income' || group === 'other_income' ? credit - debit : debit - credit; }

// ---------- Profit & Loss ----------
// parts: [{ source, rows: [{ account, group, amount_minor, guessed?, uncategorized?, payroll? }] }] → one P&L, a column per source.
export function mergePnl(parts) {
  var sources = []; var byKey = {}; var review = { count: 0, money_in_minor: 0, money_out_minor: 0, by_source: {} };
  (parts || []).forEach(function (p) {
    if (sources.indexOf(p.source) < 0) { sources.push(p.source); }
    (p.rows || []).forEach(function (r) {
      if (!GROUPS[r.group]) { return; }
      var k = r.group + '|' + r.account;
      var row = byKey[k] || (byKey[k] = { group: r.group, account: r.account, amounts: {}, total_minor: 0, guessed: false, uncategorized: false, cash_adjustment: false });
      row.amounts[p.source] = n(row.amounts[p.source]) + n(r.amount_minor); row.total_minor += n(r.amount_minor);
      if (r.guessed) { row.guessed = true; } if (r.uncategorized) { row.uncategorized = true; } if (r.cash_adjustment) { row.cash_adjustment = true; }
    });
    if (p.review) { review.count += n(p.review.count); review.money_in_minor += n(p.review.money_in_minor); review.money_out_minor += n(p.review.money_out_minor); review.by_source[p.source] = p.review; }
  });
  var sections = GROUP_ORDER.map(function (g) {
    var rows = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(function (r) { return r.group === g && r.total_minor !== 0; })
      .sort(function (a, b) { return a.account < b.account ? -1 : a.account > b.account ? 1 : 0; });
    var tot = {}; var total = 0; rows.forEach(function (r) { total += r.total_minor; sources.forEach(function (s) { tot[s] = n(tot[s]) + n(r.amounts[s]); }); });
    return { group: g, label: GROUPS[g], rows: rows, totals: tot, total_minor: total };
  });
  function t(g) { var s = sections.filter(function (x) { return x.group === g; })[0]; return s ? s.total_minor : 0; }
  var bySource = {};
  sources.forEach(function (s) { var v = 0; sections.forEach(function (sec) { var a = n(sec.totals[s]); v += sec.group === 'income' || sec.group === 'other_income' ? a : -a; }); bySource[s] = v; });
  return { sources: sources, sections: sections, income_minor: t('income'), cogs_minor: t('cogs'), gross_profit_minor: t('income') - t('cogs'),
    expense_minor: t('expense'), other_income_minor: t('other_income'), other_expense_minor: t('other_expense'),
    net_minor: t('income') - t('cogs') - t('expense') + t('other_income') - t('other_expense'), net_by_source: bySource, review: review };
}
// KTC Wave per-account totals → P&L part rows
export function pnlRowsFromWave(totals) {
  return (totals || []).map(function (a) { var g = waveGroup(a); if (!g) { return null; }
    return { account: a.account_name, group: g, amount_minor: natural(g, n(a.debit_minor), n(a.credit_minor)), uncategorized: /^Uncategorized/i.test(a.account_type || ''), payroll: PAYROLL_RE.test(a.account_name || '') || a.account_type === 'Payroll Expense' };
  }).filter(Boolean);
}
// ClickBooks profit_loss rows: { name, type: income|expense|…, amountCents } (natural sign already)
export function pnlRowsFromClickbooks(data) {
  return ((data && data.rows) || []).map(function (r) {
    var t = String(r.type || '').toLowerCase();
    var g = t === 'income' || t === 'revenue' ? 'income' : t === 'other_income' ? 'other_income' : t === 'cogs' || t === 'cost_of_goods_sold' ? 'cogs' : t === 'other_expense' ? 'other_expense' : t === 'expense' ? 'expense' : null;
    return g ? { account: r.name, group: g, amount_minor: n(r.amountCents), payroll: PAYROLL_RE.test(r.name || '') } : null;
  }).filter(Boolean);
}
// Nextrade Wave cash per-account totals → P&L part rows (balance-sheet accounts left out)
export function pnlRowsFromCash(totals) {
  return (totals || []).map(function (a) { var c = cashAccountClass(a.account_name, a.mapped_kind); if (!c.group) { return null; }
    return { account: a.account_name, group: c.group, amount_minor: natural(c.group, n(a.debit_minor), n(a.credit_minor)), guessed: c.guessed, uncategorized: !!c.uncategorized, payroll: PAYROLL_RE.test(a.account_name || '') };
  }).filter(Boolean);
}

export function pnlSourceEvidence(source, basis, rows, company) {
  if (!rows) { return 'Source unavailable. This segment contributes no figures.'; }
  if (!rows.length) { return 'The source returned no visible rows for this segment. Check the period against its statements.'; }
  if (source === 'wave_cash') {
    var saved = 0, inferred = 0, uncategorized = 0;
    rows.forEach(function (row) {
      var kind = cashAccountClass(row.account_name, row.mapped_kind);
      if (!kind.group) { return; }
      if (kind.guessed) { inferred++; } else if (kind.uncategorized) { uncategorized++; } else { saved++; }
    });
    return 'Wave cash P&L accounts include ' + saved + ' mapped in the Hub, ' + inferred + ' inferred from names and ' + uncategorized + ' uncategorized. Compare these totals with the Wave cash P&L for the same dates. The QuickBooks archive is for comparison only.';
  }
  if (source === 'wave_ktc') {
    return 'Uses the imported KTC Wave ledger. ' + (basis === 'cash' ? 'Cash profit adjusts the accrual ledger for receivables, payables and customer prepayments. Compare with the Wave cash P&L for the same dates.' : 'Accrual profit uses the ledger classifications. Compare with the same-period Wave accrual P&L.');
  }
  if (source === 'clickbooks') {
    return 'Uses ClickBooks account types on the ' + basis + ' basis. Verify opening balances at cutover and tie each bank and card account to its statement.';
  }
  return 'Uses saved Hub bank categories on the cash basis. ' + (company === 'rtm' ? 'Verify receipts and spending against RTM statements, including months with no visible bank activity.' : 'Compare the bank activity with statements and check for overlap at the Wave cutover.');
}
// Hub bank lines (amount_abs dollars, direction in|out, company_category, transfer_group_id) + categories → P&L part
export function pnlFromBank(lines, cats) {
  var byKey = {}; (cats || []).forEach(function (c) { byKey[c.key] = c; });
  var acc = {}; var review = { count: 0, money_in_minor: 0, money_out_minor: 0 };
  (lines || []).forEach(function (l) {
    if (!l || l.pending === true || l.transfer_group_id) { return; }
    var amt = Math.round(n(l.amount_abs) * 100); var isIn = l.direction === 'in';
    var c = byKey[l.company_category]; var g = c ? categoryGroup(c.kind) : null;
    if (!c) { review.count++; if (isIn) { review.money_in_minor += amt; } else { review.money_out_minor += amt; } return; }
    if (!g) { return; } // transfer / not profit & loss
    var k = g + '|' + c.label; var r = acc[k] || (acc[k] = { account: c.label, group: g, amount_minor: 0, payroll: c.is_payroll === true });
    r.amount_minor += natural(g, isIn ? 0 : amt, isIn ? amt : 0);
  });
  return { rows: Object.keys(acc).map(function (k) { return acc[k]; }), review: review };
}

// ---------- Trial balance / balance sheet ----------
// Nextrade Wave cash totals → the same shape the KTC Wave helpers use, so the same (tested) maths apply.
export function cashToWaveShape(totals) {
  return (totals || []).map(function (a) { var c = cashAccountClass(a.account_name, a.mapped_kind);
    return { account_key: a.account_key, account_name: a.account_name, account_group: c.group ? (c.group === 'income' || c.group === 'other_income' ? 'Income' : 'Expense') : c.bs,
      account_type: c.group === 'other_income' ? 'Other Income' : c.group === 'cogs' ? 'Cost of Goods Sold' : (c.guessed ? 'guessed from the name' : 'mapped'), debit_minor: n(a.debit_minor), credit_minor: n(a.credit_minor), guessed: c.guessed };
  });
}
export function trialBalanceFromWave(allTotals, yearTotals) { return waveTrialBalance(allTotals, yearTotals); }
export function balanceSheetFromWave(allTotals, yearTotals) { return waveBalanceSheet(allTotals, yearTotals); }
export function profitLossFromWave(totals) { return waveProfitLoss(totals); }
// ClickBooks trial balance rows { code, name, type, debitCents, creditCents, netDebitCents } → { rows:[account, group, debit_minor, credit_minor] }
export function trialBalanceFromClickbooks(data) {
  var rows = []; var dr = 0; var cr = 0;
  ((data && data.rows) || []).forEach(function (r) { var net = n(r.netDebitCents); if (net === 0) { return; }
    var row = { account: r.name, group: r.type, debit_minor: net > 0 ? net : 0, credit_minor: net < 0 ? -net : 0 }; dr += row.debit_minor; cr += row.credit_minor; rows.push(row); });
  return { rows: rows, debit_minor: dr, credit_minor: cr, balanced: dr === cr };
}
export function balanceSheetFromClickbooks(data) {
  var sec = { asset: [], liability: [], equity: [] };
  ((data && data.rows) || []).forEach(function (r) { var t = String(r.type || '').toLowerCase(); if (sec[t] && n(r.amountCents) !== 0) { sec[t].push({ account: r.name, amount_minor: n(r.amountCents) }); } });
  var tot = (data && data.totals) || {};
  if (n(tot.currentEarningsCents) !== 0) { sec.equity.push({ account: 'Profit this period (to the date)', amount_minor: n(tot.currentEarningsCents) }); }
  return { assets: sec.asset, liabilities: sec.liability, equity: sec.equity, assets_minor: n(tot.assetsCents), liabilities_minor: n(tot.liabilitiesCents),
    equity_minor: n(tot.liabilitiesAndEquityCents) - n(tot.liabilitiesCents), balanced: n(tot.differenceCents) === 0 };
}

// ---------- General ledger ----------
export var GL_COLUMNS = ['Date', 'Source', 'Account', 'Description', 'Debit', 'Credit', 'Customer / vendor', 'Reference', 'Bank account'];
export function glFromWave(lines) {
  return (lines || []).map(function (l) { return { date: l.posted_date, source: 'wave_ktc', account: l.account_name, description: [l.description, l.line_description].filter(Boolean).join(' — '),
    debit_minor: n(l.debit_minor), credit_minor: n(l.credit_minor), party: l.customer || l.vendor || '', ref: l.invoice_number ? 'Invoice ' + l.invoice_number : l.bill_number ? 'Bill ' + l.bill_number : (l.wave_transaction_id || l.transaction_ref || ''), bank: '' }; });
}
export function glFromClickbooks(data) {
  return ((data && data.rows) || []).map(function (r) { return { date: r.date, source: 'clickbooks', account: r.accountName, description: [r.description, r.lineDescription].filter(Boolean).join(' — '),
    debit_minor: n(r.debitCents), credit_minor: n(r.creditCents), party: '', ref: r.sourceKind || '', bank: '' }; });
}
export function glFromCash(lines) {
  return (lines || []).map(function (l) { return { date: l.posted_date, source: 'wave_cash', account: l.account_name, description: l.description || '', debit_minor: n(l.debit_minor), credit_minor: n(l.credit_minor), party: '', ref: 'Wave row ' + l.source_row, bank: '' }; });
}
// A bank line is one side: money out = a debit to its category, money in = a credit to it. The bank account is its own column.
// ---------- RTM: money KTC sent to RTM, from KTC's Wave (Max 8 Dec 2026: "can you use wave statement for the rtm needs that you need") ----------
// RTM's own Wave ends 29 Dec 2023 and the Hub has RTM bank lines only for 9909 (from 14 Jan 2025) and 1654 (from 14 Dec 2024). KTC's Wave
// records every send from KTC to an RTM account, so RTM's income from KTC is complete from it: each send becomes an RTM money-in line,
// Professional Fee Payment (Max: anything KTC sends to RTM is a professional fee). Only where the Hub has no RTM bank line for it — the
// account is not linked, or the day is before the Hub's first line for that account — and never when a Hub line of the same account, amount
// and ±3 days exists (no day counted twice). RTM's own spending from those accounts is NOT in KTC's books: that still needs statements.
export var RTM_KNOWN_MASKS = { '9909': 1, '1654': 1, '0233': 1, '3637': 1, '0225': 1, '0308': 1, '1149': 1, '0086': 1, '3776': 1 };
// KTC's own accounts are NEVER RTM (Max 8 Dec 2026: KTC's sends to its own ••4221 stay Professional fees — they are not money sent to RTM),
// even when the text also names RTM CAPITAL
export var KTC_OWN_MASKS = { '4221': 1 };
// the RTM account a KTC Wave description points at: a known RTM last-4 after ... / xxxx / *, or any last-4 (or 'wire') when it names RTM CAPITAL
export function rtmMaskOf(desc) {
  var s = String(desc || ''); var re = /(?:\.{3}|x{3,}|\*)\s*(\d{4})\b/gi; var m; var first = null; var own = false;
  while ((m = re.exec(s))) { if (KTC_OWN_MASKS[m[1]]) { own = true; continue; } if (RTM_KNOWN_MASKS[m[1]]) { return m[1]; } if (!first) { first = m[1]; } }
  if (/RTM CAPITAL/i.test(s)) { return first || (own ? null : 'wire'); }
  return null;
}
export function ktcWaveAccountLabel(mask) { return mask === 'wire' ? 'RTM account not named (wire) — from KTC’s Wave' : 'RTM ••' + mask + ' — from KTC’s Wave'; }
function dayNum(d) { return Date.parse(String(d) + 'T00:00:00Z') / 86400000; }
// waveRows: KTC's Wave lines (wave_history_ledger_lines). hubFirstByMask: { mask: first Hub line date }. hubRows + maskById: the RTM Hub
// bank lines of the period and their account's last four digits. → RTM bank-shaped lines (direction in, Professional Fee Payment).
export function rtmLinesFromKtcWave(waveRows, hubFirstByMask, hubRows, maskById) {
  var out = []; var seen = {}; var hubByMask = {};
  (hubRows || []).forEach(function (h) { var mk = maskById && maskById[h.account_id]; if (!mk || h.direction !== 'in') { return; } (hubByMask[mk] || (hubByMask[mk] = [])).push(h); });
  (waveRows || []).forEach(function (l) {
    if (!l || l.account_type !== 'Cash and Bank' || !(n(l.credit_minor) > 0)) { return; } // money OUT of a KTC bank account
    var d = String(l.description || ''); if (!/(transfer|wire)/i.test(d)) { return; }
    var mask = rtmMaskOf(d); if (!mask) { return; }
    var day = l.posted_date; var first = hubFirstByMask && hubFirstByMask[mask];
    if (first && day >= first) { return; } // the Hub has this RTM account from that day — its bank line is the record
    var amt = n(l.credit_minor);
    var twin = (hubByMask[mask] || []).some(function (h) { return Math.round(n(h.amount_abs) * 100) === amt && Math.abs(dayNum(h.posted_date || h.date) - dayNum(day)) <= 3; });
    if (twin) { return; }
    var key = String(l.wave_transaction_id) + ':' + String(l.source_row); if (seen[key]) { return; } seen[key] = true;
    out.push({ id: 'ktcwave:' + key, date: day, posted_date: day, amount_abs: amt / 100, direction: 'in', account_id: 'ktcwave:' + mask, name: 'From KTC: ' + d,
      merchant_name: 'KTC International Enterprises LLC', pending: false, review_status: null, company_category: 'professional_fee_payment', transfer_group_id: null, hub_category: null,
      source: 'ktc_wave_to_rtm', ktc_booked_as: String(l.other_accounts || ''), wave_transaction_id: l.wave_transaction_id });
  });
  return out;
}

// ---------- KTC Internal view (Max 12 Dec 2026). Two views of KTC's Profit & Loss and Income & expenses, on the rule Max named ("How did it
// work before? We're going to keep the same logic that we had before" — "KTC pays professional fees to RTM. RTM pays and manages these bills
// ... the breakdown ... gets subtracted from the professional fees that were actually submitted to RTM ... And anything in excess is left as
// professional fees. This is like a rule we've had forever."):
//   Tax view (the default — the numbers the return uses): every send from KTC to RTM stays where KTC booked it (Professional fees).
//   Internal view (KTC only; the super admin, or "Tax pack: Internal view" with KTC and RTM switched on; never an accountant): the same sends
//   leave the line KTC booked them to; KTC's bills marked "Paid via RTM" (paid by RTM in these dates) go into their own categories; the rest
//   stays Professional fees, in Period Stats' own words (its remainder row's name). The breakdown IS Period Stats' breakdown:
//   buildPaidThroughBlocks + remainderRows from src/lib/paid-through-blocks.js, imported, never copied. v55.83-AHP (Max 13 Dec 2026): before 1 June 2026 RTM's own payments count too (rtm-provider-pays.js).
//   Net profit is the same in both views. Only real sends to RTM accounts move (rtmMaskOf): a consulting firm KTC pays straight from its own
//   bank, and KTC's transfers to its own accounts (••4221), stay under Professional fees.
export var INTERNAL_VIEW_PERM = 'tax_pack.internal_view';
export var INTERNAL_SOURCE = 'via_rtm';
export var INTERNAL_RTM_PARTY = 'RTM Capital';
export var INTERNAL_VIA_SUFFIX = ' (paid via RTM)';
export var INTERNAL_NO_BILLS = 'No bills are marked “paid via RTM” in these dates, so all of it stays Professional fees. Mark a bill “Paid via RTM” in Bills to break it down.';
// v55.83-AHP (Max 13 Dec 2026) — RTM's own payments before 1 June 2026
// RTM's lines in these dates that are not counted as KTC's costs (rtm-provider-pays left) → one sentence, or '' when none
export function rtmLeftWords(left) {
  var l = left || {}; var parts = [];
  function one(k, words) { var x = l[k]; if (x && x.count) { parts.push(words + ': ' + plural(x.count, 'line', 'lines') + ', ' + usd(Math.round(n(x.total) * 100))); } }
  one('own', 'sent to KTC’s or RTM’s own accounts'); one('not_spending', 'refunds and RTM’s own transfers'); one('no_category', 'no category on RTM’s line yet (stays Professional fees)');
  return parts.length ? 'RTM payments not counted as KTC’s costs — ' + parts.join('; ') + '.' : '';
}
export var INTERNAL_NO_BILLS_RTM = 'No bills are marked “Paid via RTM” in these dates, so RTM’s own payments are used. Once a bill is linked to RTM, the bill counts instead of RTM’s payment.';
export function INTERNAL_RTM_PAID_WORDS(count, amount) { return 'Before 1 Jun 2026, RTM’s own payments to its payees count as KTC’s costs: ' + count + ' (' + amount + '), each in the category on RTM’s bank line (Accounting → RTM → Transactions). Money RTM sent to KTC’s or RTM’s own accounts, refunds and lines without a category are not counted; a bill linked to RTM always wins.'; }
export var INTERNAL_NO_MOVES = 'No line moves in the Internal view — change a line’s category in the Tax view.';
export var INTERNAL_NOTE = 'Internal only — not for the tax return. Money KTC sent to RTM is broken down into KTC’s bills that RTM paid (“Paid via RTM”); the rest stays Professional fees.';
export var INTERNAL_OPENS = 'Every amount opens its lines: bills paid via RTM list the bills, and RTM’s Professional Fees line lists KTC’s sends to RTM less those bills.';
export var INTERNAL_REFUSED = 'The Internal view is for KTC, for the super admin or a person the super admin switched on for “Tax pack: Internal view” (with KTC and RTM). An accountant never gets it. Nothing was shown.';
var SPEND_GROUPS = { cogs: 1, expense: 1, other_expense: 1 };
// who: the Tax pack identity ({ superAdmin, internalView, accountant, companies }) → may this person see KTC's Internal view
export function internalViewAllowed(company, who) {
  if (company !== 'ktc' || !who) { return false; }
  if (who.superAdmin === true) { return true; }
  var cos = who.companies || [];
  return who.internalView === true && who.accountant !== true && cos.indexOf('ktc') >= 0 && cos.indexOf('rtm') >= 0;
}
// a KTC bank text that is a transfer / wire to or from an RTM account → that account's last four ('wire' when only RTM CAPITAL is named)
export function rtmSendMask(desc) { var d = String(desc || ''); return /(transfer|wire)/i.test(d) ? rtmMaskOf(d) : null; }
// lines: the KTC lines that moved (the RTM Professional Fees line opens them; a KTC account's lines leave them out)
function moveResult() { return { accounts: {}, sends: 0, sent_minor: 0, backs: 0, back_minor: 0, list: [], lines: [], not_expense: { count: 0, amount_minor: 0 }, unpaired: { count: 0, amount_minor: 0 } }; }
// lines === null: the book gives no line counts (the Hub books) — the moved amount carries none either
function moveAdd(res, account, debit, credit, lines) {
  var a = res.accounts[account] || (res.accounts[account] = { amount_minor: 0, debit_minor: lines === null ? null : 0, credit_minor: lines === null ? null : 0, lines: lines === null ? null : 0 });
  a.amount_minor += debit - credit;
  if (lines !== null && a.lines !== null) { a.debit_minor += debit; a.credit_minor += credit; a.lines += lines; }
}
function moveCount(res, mask, day, amt) {
  if (amt >= 0) { res.sends++; res.sent_minor += amt; } else { res.backs++; res.back_minor += -amt; }
  res.list.push({ mask: mask, date: day, amount_minor: amt });
}
// KTC's Wave lines (wave_history_ledger_lines) → what KTC booked to Expenses for money it sent to RTM, net of money RTM sent back that KTC
// booked against an expense (a fee refund). A Wave transaction counts when one of its KTC bank lines is a transfer / wire to or from an RTM
// account; its Expenses lines (with the names the Hub's re-files give them, as the P&L shows them) are what moves. A send booked anywhere
// else (a loan, a transfer, cost of goods) stays where KTC booked it, counted apart.
export function ktcRtmFromWave(lines) {
  var res = moveResult(); var byTxn = {}; var order = [];
  (lines || []).forEach(function (l) {
    if (!l) { return; }
    var t = String(l.wave_transaction_id || '');
    if (!t) { if (l.account_type === 'Cash and Bank' && rtmSendMask(l.description) && n(l.credit_minor) > n(l.debit_minor)) { res.unpaired.count++; res.unpaired.amount_minor += n(l.credit_minor) - n(l.debit_minor); } return; }
    if (!byTxn[t]) { byTxn[t] = []; order.push(t); } byTxn[t].push(l);
  });
  order.forEach(function (t) {
    var rows = byTxn[t]; var bank = null; var mask = null;
    rows.forEach(function (l) { if (bank || l.account_type !== 'Cash and Bank') { return; } var mk = rtmSendMask(l.description); if (mk) { bank = l; mask = mk; } });
    if (!bank) { return; }
    var out = n(bank.credit_minor) - n(bank.debit_minor); // > 0: money out of KTC (a send); < 0: money back from RTM
    var exp = rows.filter(function (l) { return waveGroup(l) === 'expense'; });
    if (!exp.length) { if (out > 0) { res.not_expense.count++; res.not_expense.amount_minor += out; } return; }
    var amt = 0;
    exp.forEach(function (l) { moveAdd(res, l.account_name, n(l.debit_minor), n(l.credit_minor), 1); amt += n(l.debit_minor) - n(l.credit_minor); res.lines.push(l); });
    moveCount(res, mask, bank.posted_date, amt);
  });
  return res;
}
// KTC's Hub books (from 1 Nov 2026): the general-ledger lines of an Expenses account whose bank text is a transfer / wire to or from an RTM
// account. cbRows: the period's P&L rows of the Hub books (account + group) — only their Expenses accounts move. The Hub books' report gives
// no line counts, so the moved amounts carry none.
export function ktcRtmFromClickbooks(glData, cbRows) {
  var res = moveResult(); var exp = {};
  (cbRows || []).forEach(function (r) { if (r && r.group === 'expense') { exp[r.account] = true; } });
  ((glData && glData.rows) || []).forEach(function (r) {
    if (!r || !exp[r.accountName]) { return; }
    var mk = rtmSendMask([r.description, r.lineDescription].filter(Boolean).join(' ')); if (!mk) { return; }
    var d = n(r.debitCents); var c = n(r.creditCents); if (d === c) { return; }
    moveAdd(res, r.accountName, d, c, null); moveCount(res, mk, r.date, d - c); res.lines.push(r);
  });
  return res;
}
// RTM Capital's paid-through company record (paid_through_parties rows; the built-in one before that table exists). RTM is the service
// provider here, always: its provider_from split (bills / service fee / waiting, line by line) needs the BANK line each RTM bill payment came
// from, and KTC's books here are Wave and the Hub books — so the rule is the one Max named: sends − bills paid via RTM, the rest stays fees.
export function internalParty(rows) {
  var hit = (rows || []).filter(function (p) { return p && p.active !== false && partyKeyOf(p.name) === partyKeyOf(INTERNAL_RTM_PARTY); })[0];
  return { name: hit ? String(hit.name) : INTERNAL_RTM_PARTY, kind: 'service_provider', remainder_label: (hit && hit.remainder_label) || 'RTM service fee (payments − covered bills)' };
}
// KTC's bill categories (expense_categories rows) → the names and kinds, and the Professional fees key — the same setup Period Stats makes
export function internalCats(rows) {
  var labels = {}; var kinds = {}; var prof = null;
  (rows || []).forEach(function (c) { if (c && c.key) { labels[c.key] = c.label; kinds[c.key] = c.kind || 'expense'; } });
  Object.keys(labels).forEach(function (k) { if (!prof && /professional/i.test(String(labels[k] || k))) { prof = k; } });
  return { catLabels: labels, kindOf: function (k) { return kinds[k] || 'expense'; }, profKey: prof || '__professional_fees_pt' };
}
// the sends that moved (ktcRtmFromWave / ktcRtmFromClickbooks .list) → Period Stats' payment lines (dollars): one per send or payment back
export function internalPayments(moved, payer, profKey) {
  var out = [];
  Object.keys(moved || {}).forEach(function (src) {
    ((moved[src] && moved[src].list) || []).forEach(function (x, i) {
      out.push({ id: src + ':' + i, date: x.date, amount: n(x.amount_minor) / 100, classification: profKey || 'professional_fees', payer: payer || INTERNAL_RTM_PARTY, marked: true,
        who: x.mask === 'wire' ? 'RTM (wire)' : 'RTM ••' + x.mask });
    });
  });
  return out;
}
// o: { moved, parties, pays, billById, historicalPayerByPayment, cats, from, to } → Period Stats' block for RTM Capital (buildPaidThroughBlocks),
// or null when there is nothing in these dates. Only bills RTM paid itself count ("Paid via RTM": method 'rtm', or an older payment matched to
// an RTM transfer): a bill paid from an advance or a starting balance has no send in these dates in KTC's books to come out of.
export function internalBlock(o) {
  var x = o || {}; var party = internalParty(x.parties); var c = internalCats(x.cats);
  var pays = (x.pays || []).filter(function (p) { return p && !p.party_opening_id && (p.method === 'rtm' || p.method === 'historical_reconciliation'); });
  // v55.83-AHP — x.providerPays: RTM's own payments before 1 June 2026 (rtmProviderPayInputs, KTC's Wave account names); bills win
  var blocks = buildPaidThroughBlocks({ parties: [party], lines: internalPayments(x.moved, party.name, c.profKey), pays: pays, billById: x.billById || {},
    historicalPayerByPayment: x.historicalPayerByPayment || {}, requests: [], catLabels: c.catLabels, kindOf: c.kindOf, from: x.from, to: x.to, splits: {}, refunds: {}, profKey: c.profKey,
    providerPays: x.providerPays || [] });
  return blocks.filter(function (b) { return partyKeyOf(b.payer) === partyKeyOf(party.name); })[0] || null;
}
// parts: the Tax view parts of the period (P&L rows, or Income & expenses rows); moved: { source: ktcRtmFromWave / ktcRtmFromClickbooks };
// block: internalBlock → the Internal view parts: the sends out of KTC's lines (in their own book's column) and, in a column of their own
// ("Paid via RTM"), each bill category — into the KTC account of exactly that name, else its own line "<category> (paid via RTM)" — and
// Period Stats' remainder rows (remainderRows: sends − bills). Works for mergePnl and for mergeIncomeExpenses (each reads the fields it knows).
export function internalParts(parts, moved, block) {
  var out = (parts || []).map(function (p) { return Object.assign({}, p, { rows: (p.rows || []).slice() }); });
  var sent = 0; var list = []; var names = {};
  (parts || []).forEach(function (p) { (p.rows || []).forEach(function (r) { if (r && SPEND_GROUPS[r.group] && !names[r.account]) { names[r.account] = r.group; } }); });
  Object.keys(moved || {}).forEach(function (src) {
    var m = moved[src]; var part = out.filter(function (p) { return p.source === src; })[0];
    if (!m || !m.accounts || !part) { return; }
    Object.keys(m.accounts).forEach(function (acc) {
      var a = m.accounts[acc]; if (!n(a.amount_minor)) { return; }
      var known = a.lines !== null && a.lines !== undefined;
      part.rows.push({ source: src, account: acc, group: 'expense', key: null, lines: known ? -a.lines : null, debit_minor: known ? -a.debit_minor : null, credit_minor: known ? -a.credit_minor : null, amount_minor: -n(a.amount_minor) });
      sent += n(a.amount_minor); list.push({ source: src, account: acc, amount_minor: n(a.amount_minor) });
    });
  });
  var rows = []; var covered = 0; var rem = 0; var cats = []; var remainder = []; var bills = 0;
  ((block && block.allocations_by_cat) || []).forEach(function (c) {
    var amt = Math.round(n(c.total) * 100); if (!amt) { return; }
    var label = String(c.label || c.key || 'Uncategorized'); var g = names[label]; var kg = categoryGroup(c.kind);
    var group = g || (SPEND_GROUPS[kg] ? kg : 'expense'); var account = g ? label : label + INTERNAL_VIA_SUFFIX;
    // v55.83-AHP — a bill category and RTM's own payments with the same KTC name share ONE line (e.g. both "Trucking")
    var same = rows.filter(function (x) { return x.account === account && x.group === group; })[0];
    if (same) { same.lines += n(c.count); same.amount_minor += amt; same.debit_minor = same.amount_minor > 0 ? same.amount_minor : 0; same.credit_minor = same.amount_minor < 0 ? -same.amount_minor : 0; }
    else { rows.push({ source: INTERNAL_SOURCE, account: account, group: group, key: null, lines: n(c.count), debit_minor: amt > 0 ? amt : 0, credit_minor: amt < 0 ? -amt : 0, amount_minor: amt, payroll: PAYROLL_RE.test(label) }); }
    covered += amt; bills += n(c.count);
    cats.push({ key: c.key, label: label, account: account, group: group, merged: !!g, count: n(c.count), amount_minor: amt });
  });
  (block ? remainderRows(block) : []).forEach(function (r) {
    var amt = Math.round(n(r.total) * 100); if (!amt) { return; }
    rows.push({ source: INTERNAL_SOURCE, account: r.label, group: 'expense', key: null, lines: null, debit_minor: null, credit_minor: null, amount_minor: amt });
    rem += amt; remainder.push({ account: r.label, amount_minor: amt });
  });
  if (rows.length) { out.push({ source: INTERNAL_SOURCE, rows: rows }); }
  // v55.83-AHP — RTM's own payments (before 1 June 2026) are counted apart from the bills: covered = bills + RTM's payments
  var rtmN = n(block && block.rtm_paid_count); var rtmMinor = Math.round(n(block && block.rtm_paid_total) * 100);
  return { parts: out, sent_minor: sent, covered_minor: covered, remainder_minor: rem, bills: bills - rtmN, moved: list, cats: cats, remainder: remainder,
    rtm_paid_count: rtmN, rtm_paid_minor: rtmMinor, rtm_paid_matched: n(block && block.rtm_paid_matched), rtm_paid_offset_minor: Math.round(n(block && block.rtm_paid_offset) * 100),
    truncated: !!(block && (block.rows || []).length < bills) };
}
// which lines a clicked Internal view amount stands for (ip: internalParts) → { ktc: KTC's own lines (less the sends), keys: the bill
// categories whose bills are listed, remainder: KTC's sends with the bills taken off (label: the RTM Professional Fees line) }
export function internalPick(account, group, only, ip) {
  var x = ip || {}; var via = !only || only === INTERNAL_SOURCE;
  var rem = (x.remainder || []).map(function (r) { return r.account; }); var isRem = !!account && rem.indexOf(account) >= 0;
  var keys = {}; var any = false;
  if (via && !isRem) { (x.cats || []).forEach(function (c) { if (account ? c.account === account : (group === 'pnl' || c.group === group)) { keys[c.key] = true; any = true; } }); }
  return { ktc: !isRem && only !== INTERNAL_SOURCE, keys: keys, bills: any, label: rem[0] || null,
    remainder: via && rem.length > 0 && (isRem || (!account && (group === 'pnl' || group === 'expense'))) };
}
// Period Stats' bill rows (block.rows) → the lines behind the bill amounts (general-ledger shape): keys = { category: true } (true: all of them).
// takenOff (the RTM Professional Fees line's name): each bill as a minus line under it — the sends less these lines add up to that line.
export function internalBillLines(block, ip, keys, takenOff) {
  var acc = {}; var lab = {}; ((ip && ip.cats) || []).forEach(function (c) { acc[c.key] = c.account; lab[c.key] = c.label; });
  return ((block && block.rows) || []).filter(function (r) { return r && acc[r.category] && (keys === true || !!(keys && keys[r.category])); }).map(function (r) {
    var amt = Math.round(n(r.amount) * 100); var v = takenOff ? -amt : amt; var no = r.ref && r.ref !== '—' ? String(r.ref) : '';
    if (r.rtm_line) { // v55.83-AHP — an RTM payment before 1 June 2026 (no bill stands for it)
      return { date: r.date, source: INTERNAL_SOURCE, account: takenOff || acc[r.category],
        description: takenOff ? 'RTM paid (' + lab[r.category] + ') — taken off the sends' : 'Paid by RTM (RTM’s bank line, before 1 Jun 2026)',
        debit_minor: v > 0 ? v : 0, credit_minor: v < 0 ? -v : 0, party: r.who || '', ref: 'RTM payment', bank: 'RTM', bill_id: null, bill_number: null, rtm_line: r.rtm_line };
    }
    return { date: r.date, source: INTERNAL_SOURCE, account: takenOff || acc[r.category],
      description: takenOff ? 'Bill paid via RTM (' + lab[r.category] + ') — taken off the sends' : 'Paid via RTM' + (r.release ? ' · release ' + r.release : ''),
      debit_minor: v > 0 ? v : 0, credit_minor: v < 0 ? -v : 0, party: r.who || '', ref: no ? 'Bill ' + no : 'Bill (no number)', bank: '', bill_id: r.bill_id || null, bill_number: no || null };
  });
}
// those lines on the Income & expenses lines panel: the bill's documents are looked up by its number and vendor (as a KTC Wave line's are);
// never a move or a rule in the Internal view
export function internalIeLines(rows) {
  return (rows || []).map(function (r) {
    return Object.assign({}, r, { move: null, no_move: INTERNAL_NO_MOVES, rule: null,
      doc: r.bill_number ? { kind: 'wave', bill: r.bill_number, invoice: null, party: String(r.party || '').substring(0, 120) } : null,
      no_doc: r.bill_number ? null : 'This bill has no bill number, so its file cannot be looked up here — open it in Purchases → Bills.' });
  });
}
function usd(m) { var v = n(m); var s = (Math.abs(v) / 100).toFixed(2).split('.'); return (v < 0 ? '-$' : '$') + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + s[1]; }
export function internalUsd(m) { return usd(m); }
function plural(k, one, many) { return k + ' ' + (k === 1 ? one : many); }
// the "Paid via RTM" column's source line on the screen and in the downloads
export function internalSegment(from, to) { return { source: INTERNAL_SOURCE, label: SOURCES[INTERNAL_SOURCE], from: from, to: to, evidence: 'KTC’s bills marked “Paid via RTM”, on the day RTM paid them, and the rest of KTC’s sends to RTM in these dates (the rule Period Stats uses). Before 1 Jun 2026 RTM’s own payments from its bank lines count too, by the category on RTM’s line; a bill linked to RTM wins. Internal view only.' }; }
// the bridge in one plain sentence: sent − bills paid via RTM = what stays Professional fees
export function internalBridgeWords(s) {
  var r = n(s && s.remainder_minor); var lab = s && s.remainder && s.remainder[0] ? s.remainder[0].account : '';
  return 'Sent to RTM ' + usd(s && s.sent_minor) + (n(s && s.rtm_paid_minor) ? ' − paid by RTM (bills and RTM’s own payments) ' : ' − bills paid via RTM ') + usd(s && s.covered_minor) + ' = ' + usd(r) +
    (r > 0 ? ' stays Professional fees' + (lab ? ' (“' + lab + '”)' : '') + '.' : r < 0 ? ': the bills paid via RTM are more than what KTC sent in these dates' + (lab ? ' (“' + lab + '”, one minus line, so the totals stay the same)' : '') + '.' : ' — all of it is broken down into bills.');
}
// moved + internalParts' answer → { summary, notes }: what moved, the bills paid via RTM, the bridge, and which category went where
export function internalSummary(moved, ip) {
  var x = ip || {};
  var s = { sent_minor: n(x.sent_minor), covered_minor: n(x.covered_minor), remainder_minor: n(x.remainder_minor), bills: n(x.bills), rtm_paid_count: n(x.rtm_paid_count), rtm_paid_minor: n(x.rtm_paid_minor), sends: 0, gross_minor: 0, backs: 0, back_minor: 0, accounts: {},
    not_expense: { count: 0, amount_minor: 0 }, unpaired: { count: 0, amount_minor: 0 }, cats: x.cats || [], remainder: x.remainder || [] };
  Object.keys(moved || {}).forEach(function (src) {
    var m = moved[src]; if (!m) { return; }
    s.sends += n(m.sends); s.gross_minor += n(m.sent_minor); s.backs += n(m.backs); s.back_minor += n(m.back_minor);
    s.not_expense.count += n(m.not_expense && m.not_expense.count); s.not_expense.amount_minor += n(m.not_expense && m.not_expense.amount_minor);
    s.unpaired.count += n(m.unpaired && m.unpaired.count); s.unpaired.amount_minor += n(m.unpaired && m.unpaired.amount_minor);
  });
  (x.moved || []).forEach(function (y) { s.accounts[y.account] = n(s.accounts[y.account]) + n(y.amount_minor); });
  var notes = []; var accs = Object.keys(s.accounts).sort();
  if (s.sends || s.backs) {
    notes.push('KTC sent RTM ' + usd(s.gross_minor) + ' in ' + plural(s.sends, 'send', 'sends') + (s.backs ? ' and RTM sent ' + usd(s.back_minor) + ' back in ' + plural(s.backs, 'payment', 'payments') : '') +
      ' in these dates. ' + usd(s.sent_minor) + ' is taken out of ' + (accs.length ? accs.join(', ') : 'KTC’s expenses') + '.');
  } else { notes.push('KTC’s books count no money sent to RTM as an expense in these dates.'); }
  notes.push(internalBridgeWords(s));
  // v55.83-AHP — before 1 June 2026, RTM's own payments (bills linked to RTM win)
  if (s.rtm_paid_count) { notes.push(INTERNAL_RTM_PAID_WORDS(plural(s.rtm_paid_count, 'payment', 'payments'), usd(s.rtm_paid_minor))); }
  if (n(x.rtm_paid_matched)) { notes.push(plural(n(x.rtm_paid_matched), 'RTM payment is', 'RTM payments are') + ' not counted on their own: a KTC bill marked “Paid via RTM” of the same amount stands for ' + (n(x.rtm_paid_matched) === 1 ? 'it' : 'them') + ' (bills win).'); }
  if (n(x.rtm_paid_offset_minor)) { notes.push(usd(x.rtm_paid_offset_minor) + ' of RTM’s payments is not counted again: KTC bills marked “Paid via RTM” that match no single RTM payment already count it (bills win).'); }
  if (!s.bills) { notes.push(s.rtm_paid_count ? INTERNAL_NO_BILLS_RTM : INTERNAL_NO_BILLS); }
  else {
    notes.push(plural(s.bills, 'payment', 'payments') + ' on KTC bills marked “Paid via RTM” (' + usd(s.covered_minor - s.rtm_paid_minor) + ') ' + (s.bills === 1 ? 'is' : 'are') + ' in these dates, each counted on the day RTM paid it.');
    var into = s.cats.filter(function (c) { return c.merged; }).map(function (c) { return c.label; });
    var own = s.cats.filter(function (c) { return !c.merged; }).map(function (c) { return '“' + c.account + '”'; });
    if (into.length) { notes.push('Added to the KTC account with the same name as the bill’s category: ' + into.join(', ') + '.'); }
    if (own.length) { notes.push('No KTC account has the name of ' + (own.length === 1 ? 'this category' : 'these categories') + ', so ' + (own.length === 1 ? 'it has its own line' : 'each has its own line') + ': ' + own.join(', ') + '.'); }
    if (s.cats.some(function (c) { return c.group !== 'expense'; })) { notes.push('A bill in a cost-of-goods or other-expense category takes its amount out of Expenses into that group; net profit stays the same.'); }
    if (x.truncated) { notes.push('Only the first 300 bill payments via RTM are listed when an amount is opened; the amounts count all of them.'); }
  }
  if (s.not_expense.count) { notes.push(plural(s.not_expense.count, 'send', 'sends') + ' to RTM (' + usd(s.not_expense.amount_minor) + ') ' + (s.not_expense.count === 1 ? 'was' : 'were') + ' not booked as an expense in KTC’s books (for example a loan or a transfer), so ' + (s.not_expense.count === 1 ? 'it stays' : 'they stay') + ' where KTC booked ' + (s.not_expense.count === 1 ? 'it' : 'them') + '.'); }
  if (s.unpaired.count) { notes.push(plural(s.unpaired.count, 'send', 'sends') + ' to RTM (' + usd(s.unpaired.amount_minor) + ') ' + (s.unpaired.count === 1 ? 'has' : 'have') + ' no Wave transaction number, so the line ' + (s.unpaired.count === 1 ? 'it was' : 'they were') + ' booked to cannot be found — ' + (s.unpaired.count === 1 ? 'it stays' : 'they stay') + ' where KTC booked ' + (s.unpaired.count === 1 ? 'it' : 'them') + '.'); }
  notes.push('Only money sent to RTM accounts moves. Other consulting fees KTC paid straight from its own bank, and KTC’s transfers to its own accounts, stay under Professional fees. Net profit is the same in both views.');
  return { summary: s, notes: notes };
}

export function glFromBank(lines, cats, accountLabels) {
  var byKey = {}; (cats || []).forEach(function (c) { byKey[c.key] = c; });
  return (lines || []).filter(function (l) { return l && l.pending !== true; }).map(function (l) {
    var amt = Math.round(n(l.amount_abs) * 100); var c = byKey[l.company_category];
    var account = l.transfer_group_id ? 'Transfer between own accounts' : c ? c.label : 'Not categorised yet';
    return { date: l.posted_date || l.date, source: l.source || 'hub_bank', account: account, description: l.name || l.merchant_name || '', debit_minor: l.direction === 'in' ? 0 : amt, credit_minor: l.direction === 'in' ? amt : 0,
      party: l.merchant_name || '', ref: '', bank: (accountLabels && accountLabels[l.account_id]) || '' };
  });
}
export function sortGl(rows) { return (rows || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }); }

// ---------- AR / AP aging ----------
export var AGING_BUCKETS = [['0_30', '0-30 days'], ['31_60', '31-60 days'], ['61_90', '61-90 days'], ['91_180', '91-180 days'], ['181_plus', 'Over 180 days']];
export function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
export function bucketOf(days) { return days <= 30 ? '0_30' : days <= 60 ? '31_60' : days <= 90 ? '61_90' : days <= 180 ? '91_180' : '181_plus'; }
function agingSummary(items) {
  var b = {}; AGING_BUCKETS.forEach(function (x) { b[x[0]] = 0; }); var total = 0; var credits = 0;
  items.forEach(function (i) { if (i.open_minor > 0) { b[i.bucket] += i.open_minor; total += i.open_minor; } else { credits += i.open_minor; } });
  return { buckets: b, total_minor: total, overpaid_minor: credits };
}
// KTC Wave receivable lines (account_type 'System Receivable Invoice'), each with invoice_number + customer → open invoices at asOf.
// Aged from the invoice date (the first charge on the invoice) — Wave's export holds no due date.
// kind 'ap': Wave payable lines (account_type 'Payable' / 'System Payable Bill') by bill_number + vendor, credit-normal.
export function arAgingFromWave(lines, asOf, kind) {
  var ap = kind === 'ap'; var inv = {};
  (lines || []).forEach(function (l) {
    var isDoc = ap ? (/payable/i.test(l.account_type || '') && !!l.bill_number) : (l.account_type === 'System Receivable Invoice' && !!l.invoice_number);
    if (!isDoc || l.posted_date > asOf) { return; }
    var num = ap ? l.bill_number : l.invoice_number; var party = ap ? l.vendor : l.customer;
    var charge = ap ? n(l.credit_minor) : n(l.debit_minor);
    var r = inv[num] || (inv[num] = { number: num, party: party || '', date: null, open_minor: 0 });
    r.open_minor += ap ? n(l.credit_minor) - n(l.debit_minor) : n(l.debit_minor) - n(l.credit_minor);
    if (charge > 0 && (!r.date || l.posted_date < r.date)) { r.date = l.posted_date; }
    if (!r.party && party) { r.party = party; }
  });
  var items = Object.keys(inv).map(function (k) { var r = inv[k]; r.date = r.date || asOf; r.days = daysBetween(r.date, asOf); r.bucket = bucketOf(r.days); return r; })
    .filter(function (r) { return r.open_minor !== 0; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  return { kind: ap ? 'ap' : 'ar', source: 'wave_ktc', as_of: asOf, aged_from: ap ? 'bill date' : 'invoice date', items: items, summary: agingSummary(items) };
}
// Hub documents (invoices or bills) + their payments → open at asOf, aged from the due date (or the document date when none).
// docs: [{ id, number, party, date, due, total }] (dollars); pays: [{ doc_id, date, amount }] (dollars)
export function agingFromDocs(kind, source, docs, pays, asOf) {
  var paid = {}; (pays || []).forEach(function (p) { if (p.date && p.date <= asOf) { paid[p.doc_id] = n(paid[p.doc_id]) + Math.round(n(p.amount) * 100); } });
  var items = (docs || []).filter(function (d) { return d.date && d.date <= asOf; }).map(function (d) {
    var open = Math.round(n(d.total) * 100) - n(paid[d.id]); var from = d.due || d.date; var days = Math.max(0, daysBetween(from, asOf));
    return { number: d.number || '', party: d.party || '', date: d.date, due: d.due || null, open_minor: open, days: days, bucket: bucketOf(days) };
  }).filter(function (r) { return r.open_minor !== 0; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  return { kind: kind, source: source, as_of: asOf, aged_from: 'due date (invoice / bill date when there is none)', items: items, summary: agingSummary(items) };
}

// ---------- 1099 list ----------
// Who was paid what in the year. payments: [{ date, payee, amount_minor, account, by_card, source, goods? }]
var PAYEE_PREFIX = /^(?:(?:online|internet|mobile)\s+)?(?:transfer\s+to|zelle(?:\s+payment)?\s+to|wire\s+(?:transfer\s+)?(?:to|out)|outgoing\s+wire(?:\s+transfer)?(?:\s+to)?|ach\s+(?:debit|payment|pmt)|payment\s+to|bill\s*pay(?:ment)?(?:\s+to)?|pos\s+(?:debit|purchase)|debit\s+card\s+purchase|purchase\s+authorized\s+on\s+\d+\/\d+|check\s+#?\s*\d+(?:\s+to)?|recurring\s+payment(?:\s+to)?)\s*[:\-]?\s*/i;
export function payeeOf(desc) {
  var s = String(desc || '').replace(/\s+/g, ' ').trim();
  for (var i = 0; i < 3; i++) { var t = s.replace(PAYEE_PREFIX, ''); if (t === s) { break; } s = t; }
  s = s.replace(/\s+(?:ref(?:erence)?|conf(?:irmation)?|trn|id|ppd|ccd|web|tel)\b.*$/i, '').replace(/\s+#?\d{4,}.*$/, '').replace(/\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?.*$/, '').replace(/[*#]+$/, '').trim();
  return s || String(desc || '').trim() || 'Unknown payee';
}
export function payeeKey(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(inc|llc|corp|co|ltd|the)\b/g, '').replace(/\s+/g, ' ').trim().substring(0, 40) || 'unknown'; }
// Use the purchase account as evidence of what was paid for. A P&L cost classification alone does not establish the purpose.
function purchasePurpose(account, isCogs) {
  var label = String(account || '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  var cogsLabel = /^(?:cost of goods sold|cogs)(?: |$)/.test(label) || /^purchases?$/.test(label);
  label = label.replace(/^(?:cost of goods sold|cogs) +/, '');
  // A transportation word in an account is a reason to check the invoice. Supplies, insurance and equipment have their own purposes.
  if (/\b(?:freight|trucking|shipping|hauling|haulage|cartage|drayage|storage|transportation)\b/.test(label) &&
      !/\b(?:supplies|materials|inventory|merchandise|resale|containers?|boxes|labels?|equipment|insurance)\b/.test(label)) { return 'freight_storage'; }
  if (/^(?:purchases? (?:of )?(?:resale items|merchandise for resale)|merchandise(?: for resale)?|inventory for resale)$/.test(label)) { return 'merchandise'; }
  if ((isCogs || cogsLabel) && /^(?:contract(?:ed)? labor|subcontract(?:ed)? labor|subcontractor services|consulting(?: fees)?|professional fees)$/.test(label)) { return 'service'; }
  if (isCogs || cogsLabel) { return 'review_cogs'; }
  // KTC's Hub bank lines from 1 Nov 2026 carry no category: keep them on the review list, never counted as a likely 1099 amount (Codex 11 Dec)
  if (!label || /^(?:uncategori[sz]ed(?: expense)?|not categori[sz]ed|unassigned)$/.test(label)) { return 'review_uncategorized'; }
  return null;
}
var NOT_A_1099 = /\b(irs|internal revenue|comptroller|franchise tax|department of|dept of|state of|county|city of|treasury|us customs|cbp|amazon|google|microsoft|apple|adobe|fedex|ups|usps|dhl|at ?& ?t|verizon|t-mobile|comcast|spectrum|paypal|stripe|square|intuit|quickbooks|wave|chase|bank of america|pnc|td bank|wells fargo|american express|amex|capital one|citi|insurance|geico|progressive|state farm|uber|lyft|airlines?|hotel|marriott|hilton)\b/i;
export function entityType(name) {
  var s = String(name || '');
  if (/\b(law|attorneys?|legal|esq|lawyers?)\b/i.test(s)) { return { type: 'lawyer', words: 'Name suggests a legal practice. Check the payment and Form W-9.' }; }
  if (/\b(inc|incorporated|corp|corporation|ltd|limited|plc)\b\.?/i.test(s)) { return { type: 'corporation', words: 'Name suggests a corporation. Verify the tax classification on Form W-9.' }; }
  if (/\b(llc|l\.l\.c)\b\.?/i.test(s)) { return { type: 'llc', words: 'Name suggests an LLC. Check its tax classification on Form W-9.' }; }
  if (/\b(llp|lp|pllc|partners|partnership)\b/i.test(s)) { return { type: 'partnership', words: 'Name suggests a partnership. Verify the tax classification on Form W-9.' }; }
  return { type: 'individual', words: 'Entity type unconfirmed. Check Form W-9.' };
}
export function list1099(payments, year, today) {
  var y = String(year); var by = {}; var limit = limit1099(y); var due = due1099(y);
  (payments || []).forEach(function (p) {
    // a refund (p.refund, negative amount) lowers what was paid to that payee; anything else must be a positive payment
    if (!p || String(p.date || '').substring(0, 4) !== y || !(p.refund === true ? n(p.amount_minor) < 0 : n(p.amount_minor) > 0)) { return; }
    var payee = p.payee || 'Unknown payee'; var k = payeeKey(payee);
    var r = by[k] || (by[k] = { payee: payee, key: k, total_minor: 0, card_minor: 0, goods_minor: 0, freight_minor: 0, service_minor: 0, unclear_minor: 0, uncategorized_minor: 0, carrier_hint_minor: 0, mixed_minor: 0, unconfirmed_minor: 0, unconfirmed_count: 0, unverified_method_minor: 0, count: 0, accounts: {}, sources: {}, first: p.date, last: p.date });
    if (p.refund !== true) { r.count++; } r.accounts[p.account || ''] = true; r.sources[p.source] = true;
    if (p.date < r.first) { r.first = p.date; } if (p.date > r.last) { r.last = p.date; }
    var amount = n(p.amount_minor);
    if (p.by_card) { r.card_minor += amount; return; }
    r.total_minor += amount;
    if (p.purpose === 'merchandise' || p.goods === true) { r.goods_minor += amount; }
    if (p.purpose === 'freight_storage') { r.freight_minor += amount; }
    if (p.purpose === 'service') { r.service_minor += amount; }
    if (p.purpose === 'review_cogs') { r.unclear_minor += amount; }
    if (p.purpose === 'review_uncategorized') { r.uncategorized_minor += amount; }
    if ((p.purpose === 'review_cogs' || p.purpose === 'review_uncategorized') && /\b(freight|trucking|hauling|haulage|cartage|drayage|logistics)\b/i.test(payee)) { r.carrier_hint_minor += amount; }
    if (p.purpose === 'mixed') { r.mixed_minor += amount; }
    if (p.no_money_seen) { r.unconfirmed_minor += amount; if (p.refund !== true) { r.unconfirmed_count++; } } else if (p.method_unknown) { r.unverified_method_minor += amount; }
  });
  var rows = Object.keys(by).map(function (k) { var r = by[k]; var e = entityType(r.payee); var flags = [];
    if (NOT_A_1099.test(r.payee)) { flags.push('Government, bank or large company — usually not a 1099 payee'); }
    if (r.goods_minor > 0) { flags.push('$' + (r.goods_minor / 100).toFixed(2) + ' in a merchandise or resale goods account. Confirm the purchase against the invoice.'); }
    if (r.freight_minor > 0) { flags.push('$' + (r.freight_minor / 100).toFixed(2) + ' in an account that mentions transportation or storage. Check the invoice for freight, other services or goods.'); }
    if (r.service_minor > 0) { flags.push('$' + (r.service_minor / 100).toFixed(2) + ' in a service account within cost of goods sold. Review the invoice and vendor documentation.'); }
    if (r.unclear_minor > 0) { flags.push('$' + (r.unclear_minor / 100).toFixed(2) + ' in cost of goods sold has an unclear purchase purpose. Review the billed goods and services.'); }
    if (r.uncategorized_minor > 0) { flags.push('$' + (r.uncategorized_minor / 100).toFixed(2) + ' has no purchase category. Review the invoice or payment details to identify the goods or services.'); }
    if (r.carrier_hint_minor > 0) { flags.push('The payee name suggests transportation on $' + (r.carrier_hint_minor / 100).toFixed(2) + ' of the amount awaiting review. Confirm the service on the invoice.'); }
    if (r.mixed_minor > 0) { flags.push('$' + (r.mixed_minor / 100).toFixed(2) + ' paid on bills that mix goods and services. Check which bills each payment paid.'); }
    if (r.unconfirmed_minor > 0) { flags.push('No bank or card payment found for $' + (r.unconfirmed_minor / 100).toFixed(2) + ' (booked against owner equity or a journal). Check whether this payee was actually paid before counting it.'); }
    if (r.unverified_method_minor > 0) { flags.push('Payment method unverified for $' + (r.unverified_method_minor / 100).toFixed(2) + ' in the cash import. Check payment records.'); }
    if (r.card_minor > 0) { flags.push('Card payments of ' + (r.card_minor / 100).toFixed(2) + ' left out — the card company reports those'); }
    if (/\b(chk|sav|checking|savings)\b/i.test(r.payee) || /^transfer\b/i.test(r.payee)) { flags.push('Looks like a bank transfer — check whether this is a vendor or one of our own accounts'); }
    return { payee: r.payee, total_minor: r.total_minor, card_minor: r.card_minor, goods_minor: r.goods_minor, freight_minor: r.freight_minor, service_minor: r.service_minor, unclear_minor: r.unclear_minor, uncategorized_minor: r.uncategorized_minor, carrier_hint_minor: r.carrier_hint_minor, mixed_minor: r.mixed_minor, unconfirmed_minor: r.unconfirmed_minor, unconfirmed_count: r.unconfirmed_count, confirmed_count: r.count - r.unconfirmed_count, unverified_method_minor: r.unverified_method_minor, count: r.count, first: r.first, last: r.last,
      accounts: Object.keys(r.accounts).filter(Boolean).sort(), sources: Object.keys(r.sources), entity: e.type, entity_words: e.words, flags: flags };
  }).filter(function (r) { return r.total_minor >= limit || (r.entity === 'lawyer' && r.total_minor >= LIMIT_1099_ATTORNEY_MINOR); }).map(function (r) {
    if (r.total_minor < limit) { r.flags.push('Below the $' + (limit / 100).toFixed(0) + ' floor for ' + y + ', listed because an attorney’s gross proceeds still need a 1099 from $600. Check what the payment was for.'); }
    return r;
  }).sort(function (a, b) { return b.total_minor - a.total_minor; });
  var day = String(today || '').substring(0, 10);
  return { year: y, limit_minor: limit, due: due, late: !!day && day > due, rows: rows,
    purpose_review_count: rows.filter(function (r) { return r.freight_minor + r.service_minor + r.unclear_minor + r.uncategorized_minor + r.mixed_minor > 0 || (r.goods_minor > 0 && r.goods_minor < r.total_minor); }).length,
    payment_review_count: rows.filter(function (r) { return r.unconfirmed_minor > 0; }).length,
    likely: rows.filter(function (r) { return r.entity !== 'corporation' && !NOT_A_1099.test(r.payee) && r.total_minor - r.goods_minor - r.freight_minor - r.service_minor - r.unclear_minor - r.uncategorized_minor - r.mixed_minor - r.unconfirmed_minor >= (r.entity === 'lawyer' ? LIMIT_1099_ATTORNEY_MINOR : limit); }).length };
}
// KTC Wave lines → payments. Money must be seen leaving (Codex QA 12 Dec): an expense counts as a payment when the other side is a
// bank account (Cash and Bank) or a card; an expense booked against a Payable account is a BILL (left out), and the bill's payment —
// the Payable account debited with a bank or card on the other side — counts on the day it was paid. An expense whose other side is
// neither (owner equity, a journal, nothing named) stays on the list but is marked "payment method unverified"; a Payable debit
// against anything but a bank or card (a vendor credit applied, a journal) is not a payment at all. A refund back from the vendor into
// a bank or card lowers that payee's total. The bill's purpose carries to its payment only when all that vendor's bills share one
// purpose; a vendor whose bills mix purposes is marked for review. Payroll is never a 1099 payment.
export function paymentsFromWave(lines) {
  var cards = {}; var banks = {}; var payables = {};
  (lines || []).forEach(function (l) {
    if (l.account_type === 'Credit Card') { cards[l.account_name] = true; }
    if (l.account_type === 'Cash and Bank') { banks[l.account_name] = true; }
    if (isPayableAccount(l)) { payables[l.account_name] = true; }
  });
  function touches(map, other) { return Object.keys(map).some(function (c) { return other.indexOf(c) >= 0; }) || (map === payables && /\bpayable\b/i.test(other)); }
  var out = []; var billPurposes = {};
  (lines || []).forEach(function (l) {
    if (l.account_group !== 'Expense' || l.account_type === 'Payroll Expense' || PAYROLL_RE.test(l.account_name || '')) { return; }
    var other = String(l.other_accounts || ''); var payee = l.vendor || payeeOf(l.description); var net = n(l.debit_minor) - n(l.credit_minor);
    var purpose = purchasePurpose(l.account_name, l.account_type === 'Cost of Goods Sold');
    if (touches(payables, other)) { var k = payeeKey(payee); var bp = billPurposes[k] || (billPurposes[k] = { purposes: {}, account: l.account_name }); bp.purposes[String(purpose)] = true; return; }
    if (net === 0) { return; }
    var byCard = touches(cards, other); var byBank = touches(banks, other);
    if (net < 0 && !byCard && !byBank) { return; } // a credit that did not come back as money is not a refund
    var p = { date: l.posted_date, payee: payee, amount_minor: net, account: l.account_name, by_card: byCard, source: 'wave_ktc', purpose: purpose };
    if (net < 0) { p.refund = true; }
    if (!byCard && !byBank) { p.method_unknown = true; p.no_money_seen = true; }
    out.push(p);
  });
  (lines || []).forEach(function (l) {
    if (!isPayableAccount(l) || !(n(l.debit_minor) > n(l.credit_minor))) { return; }
    var other = String(l.other_accounts || ''); var byCard = touches(cards, other);
    if (!byCard && !touches(banks, other)) { return; } // a vendor credit or a journal against the bill is not money paid
    var payee = l.vendor || payeeOf(l.description); var bill = billPurposes[payeeKey(payee)];
    var kinds = bill ? Object.keys(bill.purposes) : []; var purpose = kinds.length === 1 ? (kinds[0] === 'null' ? null : kinds[0]) : (kinds.length > 1 ? 'mixed' : null);
    out.push({ date: l.posted_date, payee: payee, amount_minor: n(l.debit_minor) - n(l.credit_minor), account: bill ? bill.account : l.account_name, by_card: byCard, source: 'wave_ktc', purpose: purpose, bill_payment: true });
  });
  return out;
}
function isPayableAccount(l) { return !!l && (l.account_type === 'Payable' || l.account_type === 'Accounts Payable' || (l.account_group === 'Liability' && /\bpayable\b/i.test(l.account_name || '') && !/\b(payroll|tax|sales tax|wages?)\b/i.test(l.account_name || ''))); }
export function paymentsFromCash(lines) {
  return (lines || []).filter(function (l) { var c = cashAccountClass(l.account_name, l.mapped_kind); return (c.group === 'expense' || c.group === 'cogs' || c.group === 'other_expense') && n(l.debit_minor) > n(l.credit_minor) && !PAYROLL_RE.test(l.account_name || ''); })
    .map(function (l) { var c = cashAccountClass(l.account_name, l.mapped_kind); return { date: l.posted_date, payee: payeeOf(l.description), amount_minor: n(l.debit_minor) - n(l.credit_minor), account: l.account_name, by_card: false, method_unknown: true, source: 'wave_cash', purpose: purchasePurpose(l.account_name, c.group === 'cogs') }; });
}
// Hub bank lines: money out on an expense-kind category (or, for KTC, any money out that is not a transfer / payroll).
export function paymentsFromBank(lines, cats, cardAccounts, source) {
  var byKey = {}; (cats || []).forEach(function (c) { byKey[c.key] = c; });
  return (lines || []).filter(function (l) {
    if (!l || l.pending === true || l.direction !== 'out' || l.transfer_group_id) { return false; }
    var c = byKey[l.company_category];
    if (cats) { return !!c && (c.kind === 'expense' || c.kind === 'cogs' || c.kind === 'other_expense') && c.is_payroll !== true; }
    return !PAYROLL_RE.test(String(l.hub_category || '') + ' ' + String(l.name || '')) && !/transfer/i.test(String(l.hub_category || ''));
  }).map(function (l) { var c = byKey[l.company_category];
    return { date: l.posted_date || l.date, payee: l.merchant_name || payeeOf(l.name), amount_minor: Math.round(n(l.amount_abs) * 100), account: c ? c.label : (l.hub_category || 'Not categorised'),
      by_card: !!(cardAccounts && cardAccounts[l.account_id]), source: source || 'hub_bank', purpose: purchasePurpose(c ? c.label : l.hub_category, !!c && c.kind === 'cogs') }; });
}

// ---------- readiness ----------
// The plain-words list of every gap for one company and year. input (all optional, built by the server):
//   company, year, today, segments, monthCounts {source: {ym: lines}}, uncategorized [{source, count, amount_minor, words}],
//   guessedAccounts [names], reconciledMonths [ym] | null (unknown), payrollMonths {ym: true}, paidHubOpenWave [{number, customer, open_minor}],
//   archiveReconciliations [account-month rows] | null (unavailable),
//   unlinkedPayments {count, amount_minor}, cleanupOpen {count}, notInstalled [words], clickbooksReadiness {...}, privateLeftOut n
export var ARCHIVE_RECONCILIATION_AREA = 'Wave archive reconciliation';
export var ARCHIVE_RECONCILIATION_COLUMNS = ['Account', 'Month', 'Status', 'Matched transactions', 'Difference (USD)'];
export var ARCHIVE_RECONCILIATION_STATUS = { reconciled: 'Reconciled', needs_review: 'Needs review' };

export function readiness(input) {
  var i = input || {}; var items = [];
  function add(level, area, text) { items.push({ level: level, area: area, text: text }); }
  var y = String(i.year); var today = i.today || new Date().toISOString().substring(0, 10);
  var yf = i.year_from || y + '-01-01'; var yt = i.year_to || y + '-12-31'; // RTM: 1 Nov – 31 Oct
  var end = yt < today ? yt : today; var monthStart = i.coverageFrom || yf; var months = monthStart <= end ? monthsOf(monthStart, end) : [];
  (i.notInstalled || []).forEach(function (w) { add('gap', 'Data', w); });
  // months with no data, per source that is the book for that month
  var empty = []; var unknownMonths = false;
  (i.segments || []).forEach(function (s) {
    var counts = (i.monthCounts && i.monthCounts[s.source]) || null; if (!counts) { unknownMonths = true; return; }
    monthsOf(s.from, s.to < end ? s.to : end).forEach(function (ym) { if (!n(counts[ym])) { empty.push(ym + ' (' + SOURCES[s.source] + ')'); } });
  });
  if (empty.length) { add('gap', 'Months with no data', 'No lines at all for: ' + empty.join(', ') + '.'); }
  else if (months.length && !unknownMonths && (i.segments || []).length) { add('ok', 'Months with no data', 'Every month from ' + months[0] + ' to ' + months[months.length - 1] + ' has lines.'); }
  if (yt > today) { add('check', 'Months with no data', (yt === y + '-12-31' ? y : 'Tax year ' + y + ' (' + yf + ' → ' + yt + ')') + ' is not over yet — the pack covers up to ' + today + '.'); }
  // Report sync health even for quiet accounts. A posting date alone cannot confirm when the link ran.
  if (i.feeds) {
    var fed = [];
    i.feeds.forEach(function (f) {
      var posted = f.newest ? ' Last posted transaction on ' + f.newest + '.' : ' No posted transactions yet.';
      if (!f.daily) { add('check', 'Daily feed', f.label + ' uses manual imports. Keep uploaded statements current.' + posted); }
      else if (f.status === 'error') { add('gap', 'Daily feed', f.label + ' reported a sync error. Check Banking for details. Reconnect only if prompted.' + posted); }
      else if (f.status === 'partial') { add('check', 'Daily feed', f.label + ' synced with a warning. Review the details in Banking.' + posted); }
      else if (f.status === 'stale') { add('gap', 'Daily feed', f.label + ' has no successful sync in the last 24 hours. Check Banking.' + posted); }
      else if (f.status === 'unconfirmed' || f.last_sync === null) { add('check', 'Daily feed', f.label + ' has no confirmed recent sync. Check Banking.' + posted); }
      else if (f.last_sync === undefined && (!f.newest || Date.parse(today) - Date.parse(f.newest) > 4 * 86400000)) {
        // Older reports supplied no sync timestamp. Flag the coverage gap without diagnosing a failed connection.
        add('gap', 'Daily feed', f.label + ' lacks recent feed evidence. Check the sync date in Banking.' + posted);
      }
      else { fed.push(f.label); }
    });
    if (fed.length) { add('ok', 'Daily feed', 'Recent bank feed activity for ' + fed.join(', ') + '.'); }
  }
  // uncategorised
  var unc = (i.uncategorized || []).filter(function (u) { return n(u.count) > 0; });
  unc.forEach(function (u) { add('gap', 'Uncategorised', u.words || (u.count + ' lines (' + (n(u.amount_minor) / 100).toFixed(2) + ') are not categorised — ' + SOURCES[u.source] + '.')); });
  if (!unc.length && !unknownMonths) { add('ok', 'Uncategorised', 'No uncategorised lines found in the sources read.'); }
  if ((i.guessedAccounts || []).length) { add('check', 'Uncategorised', i.guessedAccounts.length + ' Nextrade Wave accounts have no saved type. Check their classifications in Wave cash history.'); }
  var cbr = i.clickbooksReadiness;
  if (cbr) {
    if (n(cbr.usedTaxAccountsUnmapped) > 0) { add('gap', 'Uncategorised', cbr.usedTaxAccountsUnmapped + ' Hub (ClickBooks) accounts in use have no tax line yet.'); }
    if (n(cbr.accountsNeedingReview) > 0) { add('check', 'Uncategorised', cbr.accountsNeedingReview + ' Hub (ClickBooks) accounts still need their tax / cash-flow setting reviewed.'); }
  }
  // bank reconciliation
  (i.bankActivity || []).forEach(function (account) {
    add('check', 'Statement coverage', account.label + ' has visible bank activity in ' + account.months.join(', ') + '. Verify statement openings and closings, including intervening months with no activity.');
  });
  var segments = i.segments || [];
  var nativeMonths = segments.filter(function (s) { return s.source === 'clickbooks' || s.source === 'hub_bank'; }).flatMap(function (s) { return monthsOf(s.from, s.to); });
  if (nativeMonths.length) {
    if (i.reconciledMonths === null || i.reconciledMonths === undefined) { add('gap', 'Bank reconciliation', 'The Hub cannot tell which months were reconciled yet (database update pending). Treat every month as not reconciled.'); }
    else {
      var notRec = nativeMonths.filter(function (ym) { return i.reconciledMonths.indexOf(ym) < 0; });
      if (notRec.length) { add('gap', 'Bank reconciliation', 'No bank statement reconciliation recorded in the Hub for: ' + notRec.join(', ') + '. Each bank and card account needs its month-end statement balance checked.'); }
      else if (i.company === 'ktc') { add('check', 'Bank reconciliation', 'Each ClickBooks month has at least one recorded reconciliation. Confirm coverage for each bank and card account.'); }
      else { add('check', 'Bank reconciliation', 'Each month has a recorded reconciliation for at least one account. Verify coverage for each bank and card account.'); }
    }
  }
  var archive = i.archiveReconciliations;
  if (i.company === 'ktc' && segments.some(function (s) { return s.source === 'wave_ktc'; })) {
    if (archive === undefined) { add('check', ARCHIVE_RECONCILIATION_AREA, 'No Wave archive reconciliation months are available in your history window.'); }
    else if (archive === null) { add('gap', ARCHIVE_RECONCILIATION_AREA, 'The Hub could not load the Wave archive reconciliation register.'); }
    else if (!archive.length) { add('gap', ARCHIVE_RECONCILIATION_AREA, 'No account-month reconciliations are recorded for the Wave archive in this period.'); }
    else {
      var review = archive.filter(function (r) { return r.status === 'needs_review'; }).length;
      add(review ? 'gap' : 'check', ARCHIVE_RECONCILIATION_AREA, (archive.length - review) + ' of ' + archive.length + ' recorded account-months are reconciled. Check coverage for each bank and card account across the Wave period.');
    }
  }
  if (segments.some(function (s) { return s.source === 'wave_cash'; })) { add('check', 'Bank reconciliation', 'Wave did not include which months were reconciled in its export — reconcile the Wave months against the bank statements.'); }
  // invoices paid in the Hub but open in Wave
  if (i.company === 'ktc') {
    var ph = i.paidHubOpenWave || [];
    if (ph.length) { var s = 0; ph.forEach(function (x) { s += n(x.open_minor); }); add('gap', 'Invoices', ph.length + ' invoices are paid in the Hub but still open in Wave on 31 Oct 2026 (' + (s / 100).toFixed(2) + '): ' + ph.slice(0, 30).map(function (x) { return x.number; }).join(', ') + (ph.length > 30 ? ' …' : '') + '.'); }
    else if (i.paidHubOpenWave) { add('ok', 'Invoices', 'No invoice is paid in the Hub but open in Wave.'); }
    if (i.unlinkedPayments && n(i.unlinkedPayments.count) > 0) { add('gap', 'Invoices', i.unlinkedPayments.count + ' customer payments in Wave are not linked to an invoice (' + (n(i.unlinkedPayments.amount_minor) / 100).toFixed(2) + ') — see Wave clean-up.'); }
  }
  // payroll
  var payM = i.payrollMonths || {}; var payCount = Object.keys(payM).length;
  if (unknownMonths) { add('check', 'Payroll', 'Payroll coverage is unverified for the source months that could not be read.'); }
  else if (!payCount) { add('check', 'Payroll', 'No transactions are categorized as payroll in the Hub for ' + y + '. Review Hub categories and payroll records; this does not prove payroll was unpaid or missing.'); }
  else { var missing = months.filter(function (ym) { return !payM[ym]; }); if (missing.length) { add('check', 'Payroll', 'No transactions categorized as payroll in the Hub for: ' + missing.join(', ') + '. Review uncategorized and other expense transactions against payroll records; this is not proof of nonpayment.'); } else { add('ok', 'Payroll', 'Payroll found in every month.'); } }
  if (i.company === 'nextrade') {
    var historical = (i.segments || []).find(function (segment) { return segment.source === 'wave_cash'; });
    if (historical) {
      var span = historical.from + ' to ' + historical.to;
      add('check', 'Cash source', 'For ' + span + ', the historical P&L uses the Nextrade Wave cash import. The QuickBooks archive is for comparison only. Verify the Wave cash P&L for these dates.');
    }
    if (i.cleanupOpen && n(i.cleanupOpen.count) > 0) { add('gap', 'Data', i.cleanupOpen.count + ' Wave vs QuickBooks differences are still open on the clean-up list.'); }
  }
  if (i.company === 'nextrade' || i.company === 'rtm') { add('check', 'Data', 'From ' + (i.company === 'rtm' ? '1 Nov 2024' : '1 Jun 2026') + ' the Hub keeps bank lines for ' + TP_COMPANIES[i.company].short + ', not a full ledger: there is no balance sheet, trial balance or customer / vendor aging until opening balances are entered.'); }
  if (i.company === 'rtm') {
    add('check', 'Data', 'RTM’s tax year runs 1 Nov – 31 Oct. RTM’s Wave books (to 29 Dec 2023) are under Transaction history.');
    var kf = i.ktcFill;
    if (kf && n(kf.count) > 0) { add('ok', 'Data', kf.count + ' sends from KTC to RTM (' + (n(kf.amount_minor) / 100).toFixed(2) + ') come from KTC’s Wave, for RTM accounts / days the Hub has no RTM bank line for (' + (kf.accounts || []).join(', ') + '). They count as Professional Fee Payment.'); }
    add('check', 'Bank reconciliation', 'Match RTM receipts and spending to monthly statements for every bank and card account in the fiscal year. KTC transfer records establish only the sender side of a receipt.');
  }
  if (i.company === 'ktc') { add('check', 'Accountant decisions', 'Open accountant decisions for KTC: opening balances, customer overpayments, Professional Fees (transfers to RTM), K-1 from Nextrade, uncategorised items and the foreign-exchange revaluation Wave calculates but never booked.'); }
  if (n(i.privateLeftOut) > 0) { add('check', 'Data', i.privateLeftOut + ' lines on private bank accounts are left out for you — the super admin sees them.'); }
  var order = { gap: 0, check: 1, ok: 2 };
  items.sort(function (a, b) { return order[a.level] - order[b.level]; });
  var out = { company: i.company, year: y, year_from: yf, year_to: yt, items: items, gaps: items.filter(function (x) { return x.level === 'gap'; }).length };
  if (i.company === 'ktc' && archive !== undefined) { out.archive_reconciliations = archive; }
  return out;
}

// ---------- export rows (Excel and PDF use the same rows) ----------
function d2(m) { return Math.round(n(m)) / 100; }
export function exportRows(report, data) {
  var rows = [];
  if (!data) { return rows; }
  if (report === 'profit_loss') {
    var src = data.sources || [];
    rows.push(['Account'].concat(src.map(function (s) { return SOURCES[s]; })).concat(['Total']));
    (data.sections || []).forEach(function (sec) {
      if (!sec.rows.length) { return; }
      rows.push([sec.label]);
      sec.rows.forEach(function (r) { rows.push([r.account + (r.guessed ? ' (grouped by name)' : '')].concat(src.map(function (s) { return d2(r.amounts[s]); })).concat([d2(r.total_minor)])); });
      rows.push(['Total ' + sec.label.toLowerCase()].concat(src.map(function (s) { return d2(sec.totals[s]); })).concat([d2(sec.total_minor)]));
    });
    rows.push(['Net profit'].concat(src.map(function (s) { return d2(data.net_by_source[s]); })).concat([d2(data.net_minor)]));
    if (data.review && data.review.count) { rows.push(['Not categorised yet (not in the totals): ' + data.review.count + ' lines, money in ' + d2(data.review.money_in_minor) + ', money out ' + d2(data.review.money_out_minor)]); }
  } else if (report === 'balance_sheet') {
    [['Assets', 'assets', 'assets_minor'], ['Liabilities', 'liabilities', 'liabilities_minor'], ['Equity', 'equity', 'equity_minor']].forEach(function (x) {
      rows.push([x[0]]); (data[x[1]] || []).forEach(function (r) { rows.push([r.account, d2(r.amount_minor)]); }); rows.push(['Total ' + x[0].toLowerCase(), d2(data[x[2]])]);
    });
  } else if (report === 'trial_balance') {
    rows.push(['Account', 'Group', 'Debit', 'Credit']);
    (data.rows || []).forEach(function (r) { rows.push([r.account, r.group || '', r.debit_minor ? d2(r.debit_minor) : '', r.credit_minor ? d2(r.credit_minor) : '']); });
    rows.push(['Total', '', d2(data.debit_minor), d2(data.credit_minor)]);
  } else if (report === 'general_ledger') {
    rows.push(GL_COLUMNS);
    (data.rows || []).forEach(function (r) { rows.push([r.date, SOURCES[r.source] || r.source, r.account, r.description, r.debit_minor ? d2(r.debit_minor) : '', r.credit_minor ? d2(r.credit_minor) : '', r.party, r.ref, r.bank]); });
  } else if (report === 'aging') {
    [['Customers (AR)', data.ar], ['Vendors (AP)', data.ap]].forEach(function (x) {
      var a = x[1]; rows.push([x[0] + (a ? ' — ' + (SOURCES[a.source] || '') + ', at ' + a.as_of + ', aged from ' + a.aged_from : (x[0] === 'Customers (AR)' && data.ar_restricted === true ? ' — restricted (needs Managerial accounting insight)' : ' — not available'))]);
      if (!a) { return; }
      rows.push(['Number', 'Customer / vendor', 'Date', 'Due', 'Days', 'Open']);
      a.items.forEach(function (r) { rows.push([r.number, r.party, r.date, r.due || '', r.days, d2(r.open_minor)]); });
      AGING_BUCKETS.forEach(function (b) { rows.push(['', b[1], '', '', '', d2(a.summary.buckets[b[0]])]); });
      rows.push(['', 'Total open', '', '', '', d2(a.summary.total_minor)]);
      if (a.summary.overpaid_minor) { rows.push(['', 'Overpaid / credits (not in the total)', '', '', '', d2(a.summary.overpaid_minor)]); }
    });
  } else if (report === 'list_1099') {
    rows.push(['Payee', 'Paid in ' + data.year + ' (USD, known card payments excluded)', 'Booked, no bank or card payment found (USD)', 'Confirmed payments', 'First', 'Last', 'Looks like', 'Accounts', 'Check', 'Sources']);
    (data.rows || []).forEach(function (r) { rows.push([r.payee, d2(r.total_minor - n(r.unconfirmed_minor)), d2(n(r.unconfirmed_minor)), r.count - n(r.unconfirmed_count), r.first, r.last, r.entity_words, r.accounts.join('; '), r.flags.join(' · '), (r.sources || []).map(function (s) { return SOURCES[s] || s; }).join('; ')]); });
  } else if (report === 'readiness') {
    rows.push(['Status', 'Area', 'What']);
    (data.items || []).forEach(function (r) { rows.push([r.level === 'gap' ? 'GAP' : r.level === 'check' ? 'CHECK' : 'OK', r.area, r.text]); });
    if ((data.archive_reconciliations || []).length) {
      rows.push([ARCHIVE_RECONCILIATION_AREA], ARCHIVE_RECONCILIATION_COLUMNS);
      data.archive_reconciliations.forEach(function (r) {
        rows.push(['••' + r.account_mask, r.month, ARCHIVE_RECONCILIATION_STATUS[r.status], r.matched_count === null ? '' : r.matched_count, r.difference_cents === null ? '' : d2(r.difference_cents)]);
      });
    }
  }
  return rows;
}

// =====================================================================================================================================
// ACCOUNTING PORTAL (Max 11-12 Dec 2026: "one fantastic, phenomenal, sharp, professional portal that has all this ... comparable or
// better than QuickBooks and Wave"). The reports the portal adds to the Tax pack, PURE helpers (no database): Profit & Loss by month,
// Profit & Loss against the same period last year, the Cash Flow Statement (built from the change in the balance-sheet accounts),
// the lines behind a number (drill-down), the saved payroll files grouped by form, and the export rows for each. SWC-safe.
// =====================================================================================================================================
export var TP_PORTAL_REPORTS = Object.assign({}, TP_REPORTS, {
  pnl_months: 'Profit & Loss by month', pnl_compare: 'Profit & Loss vs last year', cash_flow: 'Cash Flow Statement', sales_by_customer: 'Sales by customer',
});
// Requests the route answers for the portal beside the reports above (never in the whole-year workbook)
export var TP_PORTAL_ACTIONS = { pnl_months: 1, pnl_compare: 1, cash_flow: 1, sales_by_customer: 1, drill: 1, home: 1, payroll: 1, payroll_file: 1,
  ie_categories: 1, ie_lines: 1, ie_targets: 1 }; // AGW: Tax portal → Income & expenses (portal-income-expenses.js)
// "Whole year → one Excel": every report, in the order an accountant reads them
export var TP_WORKBOOK = ['readiness', 'profit_loss', 'pnl_months', 'pnl_compare', 'balance_sheet', 'trial_balance', 'general_ledger', 'aging', 'cash_flow', 'sales_by_customer', 'list_1099'];
// One short line under each report: where its numbers come from (the SOURCES tags say which book, by date)
export var REPORT_WORDS = {
  profit_loss: 'Income and expenses for the period, a column for each book the numbers come from.',
  pnl_months: 'The same Profit & Loss, one column per month.',
  pnl_compare: 'This period beside the same dates one year earlier, with the change.',
  balance_sheet: 'What the company owns and owes on the last day of the period.',
  trial_balance: 'Every account’s debit or credit balance on the last day of the period.',
  general_ledger: 'Every line posted in the period, in date order.',
  aging: 'Open customer invoices (AR) and vendor bills (AP) on the last day of the period, by age.',
  cash_flow: 'Where the cash came from and went: net income adjusted by the change in each balance-sheet account.',
  sales_by_customer: 'Sales for the period, by customer.',
  list_1099: 'Payees paid enough in the calendar year to need a 1099 review.',
  readiness: 'Every gap to close before filing.',
};

function pad2p(v) { return (v < 10 ? '0' : '') + v; }
// the same day one year earlier / later (29 Feb → 28 Feb)
export function shiftYear(d, years) {
  var y = Number(String(d).substring(0, 4)) + Number(years || 0); var m = Number(String(d).substring(5, 7)); var day = Number(String(d).substring(8, 10));
  var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return y + '-' + pad2p(m) + '-' + pad2p(day > last ? last : day);
}
export function prevDay(d) { return new Date(Date.parse(d + 'T00:00:00Z') - 86400000).toISOString().substring(0, 10); }
export function nextDay(d) { return new Date(Date.parse(d + 'T00:00:00Z') + 86400000).toISOString().substring(0, 10); }
var MONTH_WORD = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// the months of a period, each cut to the period → [{ key: 'YYYY-MM', label: 'Jan 2025', from, to }]
export function monthColumns(from, to) {
  return monthsOf(from, to).map(function (ym) {
    var y = Number(ym.substring(0, 4)); var m = Number(ym.substring(5, 7)); var f = ym + '-01'; var t = lastDay(y, m);
    return { key: ym, label: MONTH_WORD[m - 1] + ' ' + y, from: f < from ? from : f, to: t > to ? to : t };
  });
}
export var MAX_PNL_MONTHS = 24;

// P&L with one column per period (months, or this year / last year). cols: [{ key, label, from, to, pnl: mergePnl(...) }]
// → { columns, sections: [{ group, label, rows: [{ account, amounts: { key: minor }, total_minor, flags }], totals, total_minor }],
//     net: { key }, net_minor, income_minor, ..., review: { key: { count, money_in_minor, money_out_minor } } }
export function pnlColumns(cols) {
  var columns = (cols || []).map(function (c) { return { key: c.key, label: c.label, from: c.from, to: c.to }; });
  var byKey = {};
  (cols || []).forEach(function (c) {
    ((c.pnl && c.pnl.sections) || []).forEach(function (sec) {
      sec.rows.forEach(function (r) {
        var k = sec.group + '|' + r.account;
        var row = byKey[k] || (byKey[k] = { group: sec.group, account: r.account, amounts: {}, total_minor: 0, guessed: false, uncategorized: false, cash_adjustment: false });
        row.amounts[c.key] = n(row.amounts[c.key]) + n(r.total_minor); row.total_minor += n(r.total_minor);
        if (r.guessed) { row.guessed = true; } if (r.uncategorized) { row.uncategorized = true; } if (r.cash_adjustment) { row.cash_adjustment = true; }
      });
    });
  });
  var sections = GROUP_ORDER.map(function (g) {
    var rows = Object.keys(byKey).map(function (k) { return byKey[k]; }).filter(function (r) { return r.group === g && Object.keys(r.amounts).some(function (c) { return r.amounts[c] !== 0; }); })
      .sort(function (a, b) { return a.account < b.account ? -1 : a.account > b.account ? 1 : 0; });
    var tot = {}; var total = 0;
    rows.forEach(function (r) { total += r.total_minor; columns.forEach(function (c) { tot[c.key] = n(tot[c.key]) + n(r.amounts[c.key]); }); });
    return { group: g, label: GROUPS[g], rows: rows, totals: tot, total_minor: total };
  });
  function sec(g) { return sections.filter(function (x) { return x.group === g; })[0]; }
  var net = {}; var review = {};
  columns.forEach(function (c) {
    var v = 0; sections.forEach(function (s) { var a = n(s.totals[c.key]); v += s.group === 'income' || s.group === 'other_income' ? a : -a; }); net[c.key] = v;
  });
  (cols || []).forEach(function (c) { if (c.pnl && c.pnl.review && c.pnl.review.count) { review[c.key] = { count: c.pnl.review.count, money_in_minor: c.pnl.review.money_in_minor, money_out_minor: c.pnl.review.money_out_minor }; } });
  var inc = sec('income').total_minor, cogs = sec('cogs').total_minor, exp = sec('expense').total_minor, oi = sec('other_income').total_minor, oe = sec('other_expense').total_minor;
  return { columns: columns, sections: sections, net: net, net_minor: inc - cogs - exp + oi - oe, income_minor: inc, cogs_minor: cogs, gross_profit_minor: inc - cogs, expense_minor: exp, other_income_minor: oi, other_expense_minor: oe, review: review };
}
// This period beside last year: pnlColumns([current, prior]) + the change for each row, section and the net (prior 0 → no %)
export function pnlCompare(current, prior) {
  var t = pnlColumns([current, prior]);
  function change(a, b) { var d = n(a) - n(b); return { change_minor: d, change_pct: n(b) !== 0 ? Math.round((d / Math.abs(n(b))) * 1000) / 10 : null }; }
  t.sections.forEach(function (s) {
    s.rows.forEach(function (r) { Object.assign(r, change(r.amounts.current, r.amounts.prior)); });
    Object.assign(s, { change: change(s.totals.current, s.totals.prior) });
  });
  t.net_change = change(t.net.current, t.net.prior);
  return t;
}

// ---------- Cash Flow Statement ----------
// Indirect method, the way QuickBooks and Wave draw it: net income, then the change in every balance-sheet account that is not cash,
// as operating, investing or financing. A balance that grew uses cash (an asset) or brings cash (a liability or equity). The change
// in cash it adds up to is checked against the cash accounts themselves.
export var CASH_FLOW_SECTIONS = [['operating', 'Operating activities'], ['investing', 'Investing activities'], ['financing', 'Financing activities']];
// Wave account types (KTC's Wave ledger): cash, and the section each other balance-sheet type belongs to
export var CASH_FLOW_WAVE_TYPES = {
  'Cash and Bank': 'cash', 'Money in Transit': 'cash', 'Transfers': 'cash',
  'System Receivable Invoice': 'operating', 'Other Short-Term Asset': 'operating', 'Inventory': 'operating', 'Depreciation and Amortization': 'operating',
  'Credit Card': 'operating', 'Customer Prepayments and Customer Credits': 'operating', 'Due For Payroll': 'operating', 'Other Short-Term Liability': 'operating',
  'Payable': 'operating', 'System Payable Bill': 'operating', 'Sales Taxes': 'operating', 'Sales Tax': 'operating',
  'Property, Plant, Equipment': 'investing', 'Other Long-Term Asset': 'investing',
  'Loan and Line of Credit': 'financing', 'Other Long-Term Liability': 'financing', 'Business Owner Contribution and Drawing': 'financing', 'Retained Earnings: Profit': 'financing',
};
var CF_CASH_NAME = /\b(checking|savings|mmkt|money market|cash on hand|petty cash|cash|bank)\b/i;
var CF_NOT_CASH = /\b(receivable|clearing|payable|loan|deposit|prepaid|inventory|card)\b/i;
var CF_NONCASH_OP = /\b(accumulated|depreciation|amortization)\b/i;
var CF_INVEST = /\b(equipment|vehicles?|furniture|machinery|building|land|leasehold|computers?|investments?|fixed assets?)\b/i;
var CF_FINANCE = /\b(loans?|line of credit|notes? payable|mortgage|due to|due from|loan to|shareholder|members?|owner|capital|equity|drawings?|distributions?|contributions?|retained|opening balance)\b/i;
// a balance-sheet account by its name (Nextrade Wave history, Hub books): 'cash' | 'operating' | 'investing' | 'financing'
export function cashFlowClassByName(name, group, isBank) {
  var s = String(name || '');
  if (group === 'Asset' && (isBank === true || (isBank !== false && CF_CASH_NAME.test(s) && !CF_NOT_CASH.test(s)))) { return 'cash'; }
  if (CF_NONCASH_OP.test(s)) { return 'operating'; }
  if (group === 'Asset' && CF_INVEST.test(s)) { return 'investing'; }
  if (group === 'Equity' || CF_FINANCE.test(s)) { return 'financing'; }
  return 'operating';
}
export function cashFlowClassWave(a) {
  var t = CASH_FLOW_WAVE_TYPES[String(a.account_type || '')];
  return t || cashFlowClassByName(a.account_name, a.account_group);
}
// totals: Wave-shaped per-account totals OF THE PERIOD (account_name, account_group, account_type, debit_minor, credit_minor).
// classify(a) → 'cash' | 'operating' | 'investing' | 'financing'.
export function cashFlowFromTotals(totals, classify) {
  var ni = 0; var cash = 0; var lines = { operating: [], investing: [], financing: [] }; var guessed = false;
  (totals || []).forEach(function (a) {
    var g = a.account_group; var dc = n(a.debit_minor) - n(a.credit_minor);
    if (g === 'Income' || g === 'Expense') { ni -= dc; return; }
    if (g !== 'Asset' && g !== 'Liability' && g !== 'Equity') { return; }
    var c = classify(a);
    if (c === 'cash') { cash += dc; return; }
    if (dc === 0) { return; }
    if (a.guessed) { guessed = true; }
    (lines[c] || lines.operating).push({ account: a.account_name, group: g, type: a.account_type || '', amount_minor: -dc, guessed: !!a.guessed });
  });
  function sum(list) { var s = 0; list.forEach(function (l) { s += l.amount_minor; }); return s; }
  Object.keys(lines).forEach(function (k) { lines[k].sort(function (x, y) { return x.account < y.account ? -1 : x.account > y.account ? 1 : 0; }); });
  var op = ni + sum(lines.operating); var inv = sum(lines.investing); var fin = sum(lines.financing);
  return { net_income_minor: ni, operating: lines.operating, investing: lines.investing, financing: lines.financing, operating_minor: op, investing_minor: inv, financing_minor: fin,
    net_change_minor: op + inv + fin, cash_change_minor: cash, balanced: op + inv + fin === cash, guessed: guessed };
}
// Hub books (ClickBooks): two balance sheets (the day before the period, the last day) + the period's net income → the same shape.
// A bank account (bankSensitive asset) is cash.
export function cashFlowFromBalances(startData, endData, netIncomeMinor) {
  var acc = {};
  function take(data, sign) {
    ((data && data.rows) || []).forEach(function (r) {
      var t = String(r.type || '').toLowerCase(); var g = t === 'asset' ? 'Asset' : t === 'liability' ? 'Liability' : t === 'equity' ? 'Equity' : null; if (!g) { return; }
      var k = String(r.id || r.name); var a = acc[k] || (acc[k] = { account_name: r.name, account_group: g, account_type: r.bankSensitive === true ? 'bank' : '', bank: r.bankSensitive === true, delta: 0 });
      a.delta += sign * n(r.amountCents);
    });
  }
  take(startData, -1); take(endData, 1);
  var totals = Object.keys(acc).map(function (k) { var a = acc[k]; var dc = a.account_group === 'Asset' ? a.delta : -a.delta;
    return { account_name: a.account_name, account_group: a.account_group, account_type: a.account_type, bank: a.bank, debit_minor: dc > 0 ? dc : 0, credit_minor: dc < 0 ? -dc : 0 }; });
  var ni = n(netIncomeMinor);
  totals.push({ account_name: 'Net income', account_group: 'Income', account_type: 'calculated', debit_minor: ni < 0 ? -ni : 0, credit_minor: ni > 0 ? ni : 0 });
  return cashFlowFromTotals(totals, function (a) { return cashFlowClassByName(a.account_name, a.account_group, a.bank === true); });
}
export function bankCashOf(data) { var s = 0; ((data && data.rows) || []).forEach(function (r) { if (String(r.type || '').toLowerCase() === 'asset' && r.bankSensitive === true) { s += n(r.amountCents); } }); return s; }
export function cashOfTotals(totals, classify) { var s = 0; (totals || []).forEach(function (a) { if (a.account_group === 'Asset' && classify(a) === 'cash') { s += n(a.debit_minor) - n(a.credit_minor); } }); return s; }
// parts: [{ source, from, to, flow, begin_cash_minor, end_cash_minor }] in date order → one statement, a column per source.
// difference_minor ≠ 0 means the books disagree at a hand-over (the next book's opening cash is not the last book's closing cash).
export function mergeCashFlow(parts) {
  var sources = []; var rows = {}; var ni = {}; var totalNi = 0; var guessed = false; var unbalanced = [];
  (parts || []).forEach(function (p) {
    if (sources.indexOf(p.source) < 0) { sources.push(p.source); }
    var f = p.flow; ni[p.source] = n(ni[p.source]) + n(f.net_income_minor); totalNi += n(f.net_income_minor); if (f.guessed) { guessed = true; }
    if (!f.balanced) { unbalanced.push(p.source); }
    CASH_FLOW_SECTIONS.forEach(function (sec) {
      (f[sec[0]] || []).forEach(function (l) {
        var k = sec[0] + '|' + l.account; var r = rows[k] || (rows[k] = { section: sec[0], account: l.account, group: l.group, amounts: {}, total_minor: 0, guessed: false });
        r.amounts[p.source] = n(r.amounts[p.source]) + l.amount_minor; r.total_minor += l.amount_minor; if (l.guessed) { r.guessed = true; }
      });
    });
  });
  var sections = CASH_FLOW_SECTIONS.map(function (sec) {
    var list = Object.keys(rows).map(function (k) { return rows[k]; }).filter(function (r) { return r.section === sec[0] && r.total_minor !== 0; })
      .sort(function (a, b) { return a.account < b.account ? -1 : a.account > b.account ? 1 : 0; });
    var tot = {}; var total = 0;
    list.forEach(function (r) { total += r.total_minor; sources.forEach(function (s) { tot[s] = n(tot[s]) + n(r.amounts[s]); }); });
    if (sec[0] === 'operating') { total += totalNi; sources.forEach(function (s) { tot[s] = n(tot[s]) + n(ni[s]); }); }
    return { key: sec[0], label: sec[1], rows: list, totals: tot, total_minor: total };
  });
  var net = 0; sections.forEach(function (s) { net += s.total_minor; });
  var first = (parts || [])[0]; var last = (parts || [])[(parts || []).length - 1];
  var begin = first ? n(first.begin_cash_minor) : 0; var end = begin + net; var bookEnd = last ? n(last.end_cash_minor) : end;
  return { sources: sources, net_income_by_source: ni, net_income_minor: totalNi, sections: sections, net_change_minor: net, begin_cash_minor: begin, end_cash_minor: end,
    book_end_cash_minor: bookEnd, difference_minor: bookEnd - end, guessed: guessed, unbalanced: unbalanced,
    periods: (parts || []).map(function (p) { return { source: p.source, from: p.from, to: p.to }; }) };
}
// Cash flow is drawn from a ledger with balances. Where the Hub keeps bank lines only, it is not available yet — the plain reason.
export function cashFlowUnavailable(company, from, to) {
  var co = TP_COMPANIES[company] ? TP_COMPANIES[company].short : company;
  if (company === 'nextrade') { return 'Not available yet for Nextrade after 31 May 2026 (' + (from > NEXTRADE_HUB_FIRST_DAY ? from : NEXTRADE_HUB_FIRST_DAY) + ' to ' + to + '): from 1 Jun 2026 the Hub keeps Nextrade’s bank lines, not a full ledger, so there is no balance sheet to measure the change in each account. It becomes available once Nextrade’s opening balances are entered in the Hub. The Profit & Loss (cash basis) shows the money in and out meanwhile.'; }
  return 'Not available yet for ' + co + ': the Hub keeps ' + co + '’s bank lines, not a full ledger with opening balances, so there is no balance sheet to measure the change in each account. It becomes available once ' + co + '’s opening balances are entered in the Hub. The Profit & Loss (cash basis) shows the money in and out meanwhile.';
}

// ---------- the lines behind a number (drill-down) ----------
export var MAX_DRILL_ROWS = 3000;
export var DRILL_GROUPS = { income: 1, cogs: 1, expense: 1, other_income: 1, other_expense: 1, pnl: 1 };
// The KTC cash-basis lines are not ledger accounts: each opens the lines of the balance it is the change of
export var CASH_ADJ_TYPES = {};
CASH_ADJ_TYPES[CASH_ADJ.ar] = ['System Receivable Invoice'];
CASH_ADJ_TYPES[CASH_ADJ.ap] = ['System Payable Bill'];
CASH_ADJ_TYPES[CASH_ADJ.prepay] = ['Customer Prepayments and Customer Credits'];
// accounts: { name: true } (or null = any); → does this KTC Wave line belong to the number clicked?
export function waveLineMatches(l, account, accounts) {
  if (!l) { return false; }
  if (account) { var types = CASH_ADJ_TYPES[account]; return types ? types.indexOf(l.account_type) >= 0 : l.account_name === account; }
  if (accounts) { if (accounts[l.account_name]) { return true; } var keys = Object.keys(CASH_ADJ_TYPES); for (var i = 0; i < keys.length; i++) { if (accounts[keys[i]] && CASH_ADJ_TYPES[keys[i]].indexOf(l.account_type) >= 0) { return true; } } }
  return false;
}
// the account names of a P&L group per source (from the parts the P&L is made of) → { source: { account: true } }
export function groupAccounts(parts, group) {
  var out = {};
  (parts || []).forEach(function (p) {
    var m = out[p.source] || (out[p.source] = {});
    (p.rows || []).forEach(function (r) { if (GROUPS[r.group] && (group === 'pnl' || r.group === group)) { m[r.account] = true; } });
  });
  return out;
}
// GL-shaped lines → the drill answer (sorted, capped, totals over every line)
export function drillResult(rows, opening) {
  var all = sortGl(rows); var dr = 0, cr = 0;
  all.forEach(function (r) { dr += n(r.debit_minor); cr += n(r.credit_minor); });
  return { rows: all.slice(0, MAX_DRILL_ROWS), count: all.length, complete: all.length <= MAX_DRILL_ROWS, debit_minor: dr, credit_minor: cr, net_debit_minor: dr - cr,
    opening_minor: opening === undefined ? null : opening };
}

// ---------- payroll (Taxes → Payroll) ----------
// The saved payroll reports and tax forms, grouped by form. Intuit QuickBooks Payroll files the 941s (Max 11 Dec 2026).
export var PAYROLL_FILE_KINDS = { payroll_report: 1, tax_form: 1 };
export var PAYROLL_BOOKS = { ktc: ['ktc'], nextrade: ['nextrade', 'nextrade_qbo'], rtm: ['rtm'] };
export var PAYROLL_FILER = 'Intuit QuickBooks Payroll files the federal 941 returns (and the 940 and W-2s) for the payroll it runs. The copies kept in the Hub are for the accountant’s records — nothing here is filed from the Hub.';
export function payrollFormGroup(name, kind) {
  var s = String(name || '');
  if (/\b941\b|941[-_ ]?x?\b/i.test(s)) { return 'Form 941 (quarterly federal payroll)'; }
  if (/\b940\b/.test(s)) { return 'Form 940 (annual federal unemployment)'; }
  if (/\bW[-_ ]?[23]\b/i.test(s)) { return 'W-2 / W-3 (employee wage statements)'; }
  if (/\b(texas|twc|c[-_ ]?3|tx)\b/i.test(s)) { return 'Texas copies (TWC / C-3)'; }
  if (/\b(nj|new jersey)\b/i.test(s)) { return 'New Jersey copies'; }
  return kind === 'tax_form' ? 'Other tax forms' : 'Payroll reports';
}
export var PAYROLL_GROUP_ORDER = ['Form 941 (quarterly federal payroll)', 'Form 940 (annual federal unemployment)', 'W-2 / W-3 (employee wage statements)', 'Texas copies (TWC / C-3)', 'New Jersey copies', 'Other tax forms', 'Payroll reports'];

// ---------- sales by customer ----------
// rows: [{ party, amount_minor, source }] → [{ customer, total_minor, count, sources }] largest first
export function salesByParty(rows) {
  var by = {};
  (rows || []).forEach(function (r) {
    if (!r || !n(r.amount_minor)) { return; }
    var name = String(r.party || '').trim() || 'No customer named'; var k = name.toLowerCase();
    var x = by[k] || (by[k] = { customer: name, total_minor: 0, count: 0, sources: {} });
    x.total_minor += n(r.amount_minor); x.count++; x.sources[r.source] = true;
  });
  var list = Object.keys(by).map(function (k) { var x = by[k]; return { customer: x.customer, total_minor: x.total_minor, count: x.count, sources: Object.keys(x.sources) }; })
    .filter(function (x) { return x.total_minor !== 0; }).sort(function (a, b) { return b.total_minor - a.total_minor; });
  var total = 0; list.forEach(function (x) { total += x.total_minor; });
  return { rows: list, total_minor: total };
}

// ---------- export rows for the portal reports (Excel and PDF use the same rows) ----------
export function portalExportRows(report, data) {
  var rows = [];
  if (!data) { return rows; }
  if (report === 'pnl_months' || report === 'pnl_compare') {
    var cols = data.columns || []; var cmp = report === 'pnl_compare';
    rows.push(['Account'].concat(cols.map(function (c) { return c.label; })).concat(cmp ? ['Change', 'Change %'] : ['Total']));
    var tail = function (o, total) { return cmp ? [d2(o.change_minor), o.change_pct === null || o.change_pct === undefined ? '' : o.change_pct] : [d2(total)]; };
    (data.sections || []).forEach(function (sec) {
      if (!sec.rows.length) { return; }
      rows.push([sec.label]);
      sec.rows.forEach(function (r) { rows.push([r.account + (r.guessed ? ' (grouped by name)' : '')].concat(cols.map(function (c) { return d2(r.amounts[c.key]); })).concat(tail(r, r.total_minor))); });
      rows.push(['Total ' + sec.label.toLowerCase()].concat(cols.map(function (c) { return d2(sec.totals[c.key]); })).concat(cmp ? tail(sec.change, 0) : [d2(sec.total_minor)]));
    });
    rows.push(['Net profit'].concat(cols.map(function (c) { return d2(data.net[c.key]); })).concat(cmp ? tail(data.net_change, 0) : [d2(data.net_minor)]));
    return rows;
  }
  if (report === 'cash_flow') {
    var src = data.sources || []; var many = src.length > 1;
    rows.push(['Line'].concat(many ? src.map(function (s) { return SOURCES[s]; }) : []).concat(['Amount']));
    var line = function (label, amounts, total) { rows.push([label].concat(many ? src.map(function (s) { return d2(amounts[s]); }) : []).concat([d2(total)])); };
    (data.sections || []).forEach(function (sec) {
      rows.push([sec.label]);
      if (sec.key === 'operating') { line('Net income', data.net_income_by_source || {}, data.net_income_minor); }
      sec.rows.forEach(function (r) { line((sec.key === 'operating' ? 'Change in ' : '') + r.account + (r.guessed ? ' (grouped by name)' : ''), r.amounts, r.total_minor); });
      line('Net cash from ' + sec.label.toLowerCase(), sec.totals, sec.total_minor);
    });
    rows.push(['Net change in cash', d2(data.net_change_minor)]);
    rows.push(['Cash at the beginning of the period', d2(data.begin_cash_minor)]);
    rows.push(['Cash at the end of the period', d2(data.end_cash_minor)]);
    if (data.difference_minor) { rows.push(['Difference to the cash accounts in the books (check the hand-over between books)', d2(data.difference_minor)]); }
    return rows;
  }
  if (report === 'drill') {
    rows.push(GL_COLUMNS);
    var hasOpening = data.opening_minor !== null && data.opening_minor !== undefined; var credit = data.side === 'credit';
    // a balance in its own column: a debit-side account (asset) under Debit, a credit-side one (liability, equity) under Credit
    var bal = function (label, v) { rows.push(['', '', data.account || '', label, credit ? '' : d2(v), credit ? d2(v) : '']); };
    if (hasOpening) { bal('Opening balance', data.opening_minor); }
    (data.rows || []).forEach(function (r) { rows.push([r.date, SOURCES[r.source] || r.source, r.account, r.description, r.debit_minor ? d2(r.debit_minor) : '', r.credit_minor ? d2(r.credit_minor) : '', r.party, r.ref, r.bank]); });
    rows.push(['Total', '', '', data.count + ' lines' + (data.complete === false ? ' (first ' + MAX_DRILL_ROWS + ' listed)' : ''), d2(data.debit_minor), d2(data.credit_minor)]);
    if (hasOpening) { bal('Closing balance', n(data.opening_minor) + (credit ? -1 : 1) * n(data.net_debit_minor)); }
    return rows;
  }
  if (report === 'sales_by_customer') {
    rows.push(['Customer', 'Sales (USD)', 'Lines', 'Source']);
    (data.rows || []).forEach(function (r) { rows.push([r.customer, d2(r.total_minor), r.count, (r.sources || []).map(function (s) { return SOURCES[s] || s; }).join('; ')]); });
    rows.push(['Total', d2(data.total_minor)]);
    return rows;
  }
  return exportRows(report, data);
}
