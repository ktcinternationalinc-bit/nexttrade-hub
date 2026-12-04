// KTC Wave archive reports (Max, 4 Dec 2026: "I don't want anybody in Wave. I want to pull everything that we have in Wave into my
// system, and we're going to use that to do the taxes"). The whole KTC Wave ledger (every line since 2018) is archived in
// wave_history (business 'ktc'); these pure helpers turn the per-account totals into P&L, Trial Balance and Balance Sheet, and the
// lines into a General Ledger CSV. No database access here. SWC-safe: var + concat.
//
// CUT-OVER (no double counting): the KTC books are Wave up to and including WAVE_LAST_DAY, the Hub (ClickBooks) from the day after.
// Archive reports are therefore CLAMPED at WAVE_LAST_DAY. Wave lines dated after it are shown only as a comparison figure, never
// added to a report total. The ClickBooks reports cover the rest; the opening balances there must equal this archive's balances at
// WAVE_LAST_DAY (the screen shows the archive Trial Balance at that date for that check).
export var WAVE_BUSINESS = 'ktc';
export var WAVE_LAST_DAY = '2026-10-31';
export var FIRST_DAY = '2000-01-01';
export var REPORTS = { profit_loss: 1, trial_balance: 1, balance_sheet: 1, general_ledger: 1 };

export function validDate(x) { return typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(x + 'T00:00:00Z').toISOString().substring(0, 10) === x; }

// The archive part of a period. A period that starts after the cut-over has no archive part (archive: null).
export function clampPeriod(from, to) {
  var end = to > WAVE_LAST_DAY ? WAVE_LAST_DAY : to;
  return { archive: from <= end ? { from: from, to: end } : null, after: to > WAVE_LAST_DAY ? { from: from > WAVE_LAST_DAY ? from : '2026-11-01', to: to } : null };
}

function n(v) { return Number(v || 0); }
function isPnl(a) { return a.account_group === 'Income' || a.account_group === 'Expense'; }
// natural sign: assets and expenses are debit-normal, the rest credit-normal
function natural(a) { var d = n(a.debit_minor) - n(a.credit_minor); return (a.account_group === 'Asset' || a.account_group === 'Expense') ? d : -d; }

// Trial balance at a date, the accountant's way: balance-sheet accounts carry every line up to the date; income and expense accounts
// carry only the lines of that calendar year (yearTotals); all earlier years' profit is one line, "Retained earnings (earlier years)".
// Debits = credits still holds exactly.
export function trialBalance(allTotals, yearTotals) {
  var rows = []; var dr = 0, cr = 0;
  function add(name, group, type, net) {
    if (net === 0) { return; }
    var r = { account: name, group: group, type: type, debit_minor: net > 0 ? net : 0, credit_minor: net < 0 ? -net : 0 };
    dr += r.debit_minor; cr += r.credit_minor; rows.push(r);
  }
  (allTotals || []).filter(function (a) { return !isPnl(a); }).forEach(function (a) { add(a.account_name, a.account_group, a.account_type, n(a.debit_minor) - n(a.credit_minor)); });
  var earlier = profitLoss(allTotals).net_minor - profitLoss(yearTotals).net_minor;
  add('Retained earnings (profit of earlier years)', 'Equity', 'calculated', -earlier);
  (yearTotals || []).filter(isPnl).forEach(function (a) { add(a.account_name, a.account_group, a.account_type, n(a.debit_minor) - n(a.credit_minor)); });
  return { rows: rows, debit_minor: dr, credit_minor: cr, balanced: dr === cr };
}

export function profitLoss(totals) {
  var income = [], expense = [], inc = 0, exp = 0;
  (totals || []).filter(isPnl).forEach(function (a) {
    var v = natural(a); if (v === 0) { return; }
    var r = { account: a.account_name, type: a.account_type, amount_minor: v };
    if (a.account_group === 'Income') { income.push(r); inc += v; } else { expense.push(r); exp += v; }
  });
  return { income: income, expense: expense, income_minor: inc, expense_minor: exp, net_minor: inc - exp };
}

// Balance sheet at a date = every line up to that date. Profit not closed into equity is shown the way Wave shows it: earlier years'
// profit and this year's profit as two equity lines, so Assets = Liabilities + Equity holds exactly.
export function balanceSheet(totals, yearTotals) {
  var sec = { Asset: [], Liability: [], Equity: [] }, sum = { Asset: 0, Liability: 0, Equity: 0 };
  (totals || []).forEach(function (a) {
    if (!sec[a.account_group]) { return; }
    var v = natural(a); if (v === 0) { return; }
    sec[a.account_group].push({ account: a.account_name, type: a.account_type, amount_minor: v }); sum[a.account_group] += v;
  });
  var profit = profitLoss(totals).net_minor; var thisYear = profitLoss(yearTotals).net_minor;
  sec.Equity.push({ account: 'Retained earnings (profit of earlier years)', type: 'calculated', amount_minor: profit - thisYear });
  sec.Equity.push({ account: 'Profit this year (to the date)', type: 'calculated', amount_minor: thisYear }); sum.Equity += profit;
  return { assets: sec.Asset, liabilities: sec.Liability, equity: sec.Equity, assets_minor: sum.Asset, liabilities_minor: sum.Liability, equity_minor: sum.Equity, balanced: sum.Asset === sum.Liability + sum.Equity };
}

function csvCell(v) { var s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) { s = "'" + s; } return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function money(m) { return (n(m) / 100).toFixed(2); }
export var GL_HEADER = ['Date', 'Wave transaction', 'Account', 'Account group', 'Account type', 'Description', 'Line description', 'Debit', 'Credit', 'Other accounts', 'Customer', 'Vendor', 'Invoice #', 'Bill #', 'Memo'];
export function glCsv(lines) {
  var out = [GL_HEADER.map(csvCell).join(',')];
  (lines || []).forEach(function (l) {
    out.push([l.posted_date, l.wave_transaction_id || l.transaction_ref, l.account_name, l.account_group, l.account_type, l.description, l.line_description,
      money(l.debit_minor), money(l.credit_minor), l.other_accounts, l.customer, l.vendor, l.invoice_number, l.bill_number, l.memo].map(csvCell).join(','));
  });
  return out.join('\r\n') + '\r\n';
}
