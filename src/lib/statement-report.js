// Accounting portal — the reconciliation REPORT of one statement (Excel rows and the paper / print view), built from the server's
// detail answer only (figures worked out on the server, account shown by its last 4, payroll lines hidden for people who may not see
// payroll). Pure functions; the screen turns the rows into an .xlsx (the xlsx package already in the Hub) or opens the print view.
// SWC-safe: var + string concatenation.
import { centsText, lastFourLabel, statementShownStatus, archiveAgreeText } from './statement-reconcile';

function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function money(m) { return m === null || m === undefined ? '' : centsText(m); }
function when(t) { return t ? String(t).replace('T', ' ').substring(0, 16) + ' UTC' : ''; }

export function accountTitle(d) {
  var a = (d && d.account) || {};
  return (d && d.company_name ? d.company_name + ' · ' : '') + (a.bank_name || (a.kind === 'card' ? 'Card' : 'Bank')) + ' ' + lastFourLabel(a.last_four) + (a.kind === 'card' ? ' (credit card)' : '');
}
// v55.83-AHD — the status shown for this statement, the 2025 KTC archive included (one shared rule: statementShownStatus). d.archive is
// the server's answer about the archive month this statement ends in (only for the SAME account; reconciled = the archive month is).
export function shownStatus(d) {
  var s = (d && d.statement) || {}; var a = d && d.archive;
  return statementShownStatus(s, a && a.reconciled === true && a.check ? a.check : null);
}
export function statusText(d) {
  var s = (d && d.statement) || {};
  if (s.status === 'void') { return 'Void'; }
  return shownStatus(d).label || s.effective || '';
}
// the words about the 2025 archive for the report (empty when this statement is not in an archive month of its account)
export function archiveReportText(d) {
  var a = d && d.archive;
  if (!a) { return ''; }
  if (a.reconciled !== true) { return 'The 2025 KTC archive month ' + (a.month || '') + ' needs review; this statement is reconciled on its own lines.'; }
  var head = 'Reconciled in the 2025 KTC archive (' + (Number(a.matched_count) || 0) + ' lines matched, difference 0.00). ';
  var s = (d && d.statement) || {};
  if (s.reconciled_basis === 'archive') { return head + 'Accepted from the archive: ' + archiveAgreeText(a.check); }
  return head + archiveAgreeText(a.check);
}

// lines on this statement / outstanding at its end. Hidden payroll lines keep their place with no amount.
export function reportLines(d) {
  var st = (d && d.statement) || {};
  var cleared = []; var outstanding = [];
  ((d && d.lines) || []).forEach(function (l) {
    var row = { date: l.date, text: l.text, amount: l.payroll_hidden ? null : (l.cleared ? l.cleared_amount : l.amount), hidden: l.payroll_hidden === true,
      note: l.later_statement_to ? 'cleared on the statement ending ' + l.later_statement_to : (l.changed ? 'changed in the bank feed since it was ticked' : '') };
    if (l.cleared) { cleared.push(row); return; }
    if (l.pending || l.duplicate || !l.date || l.date > st.period_to) { return; }
    outstanding.push(row);
  });
  ((d && d.missing_lines) || []).forEach(function (m) { cleared.push({ date: m.date, text: 'No longer in the bank feed', amount: m.amount, hidden: m.amount === null, note: 'ticked, then removed from the feed' }); });
  return { cleared: cleared, outstanding: outstanding };
}

// → [[cells]] for the summary sheet
export function reportSummaryRows(d) {
  var st = (d && d.statement) || {}; var f = (d && d.report) || {}; var card = d && d.account && d.account.kind === 'card';
  var rows = [
    ['Bank reconciliation'],
    ['Account', accountTitle(d)],
    ['Statement period', st.period_from + ' to ' + st.period_to],
    ['Status', statusText(d)],
    ['Reconciled by', st.reconciled_by_name ? st.reconciled_by_name + ', ' + when(st.reconciled_at) + (st.reconciled_basis === 'archive' ? ' (accepted from the 2025 archive)' : st.reconciled_basis === 'wave' ? ' (on KTC’s Wave record)' : st.reconciled_basis === 'note' ? ' (with a note: ' + (st.reconciled_note || '') + ')' : '') : ''],
    [],
    [card ? 'Statement new balance (owed)' : 'Statement closing balance', money(f.statement_closing)],
    [card ? 'Previous balance (opening)' : 'Opening balance', money(f.opening), st.opening_source === 'typed' ? 'typed by ' + (st.opening_by_name || '?') + (st.opening_approved_by_name ? ', approved by ' + st.opening_approved_by_name : ', NOT approved yet') : 'the previous statement’s closing balance'],
    [card ? 'Cleared payments and credits' : 'Cleared money in', money(f.cleared_in)],
    [card ? 'Cleared charges' : 'Cleared money out', money(f.cleared_out)],
    [card ? 'Cleared balance (opening + charges − payments)' : 'Cleared balance (opening + in − out)', money(f.cleared_balance)],
    ['Difference (statement − cleared balance)', money(f.difference)],
    [],
    [card ? 'Outstanding payments and credits (in the Hub, not on this statement)' : 'Outstanding money in (in the Hub, not on this statement)', money(f.outstanding_in)],
    [card ? 'Outstanding charges (in the Hub, not on this statement)' : 'Outstanding money out (in the Hub, not on this statement)', money(f.outstanding_out)],
    ['Adjusted book balance', money(f.adjusted_book)],
  ];
  if (d && d.payroll_hidden_count) { rows.push([], ['Payroll lines hidden from this report: ' + d.payroll_hidden_count + ' (their amounts are included in every total above)']); }
  var at = archiveReportText(d);
  if (at) { rows.splice(5, 0, ['2025 archive', at]); }
  return rows;
}
export function reportLineRows(list) {
  return [['Date', 'Description', 'Amount (+ in / − out)', 'Note']].concat((list || []).map(function (r) { return [r.date || '', r.text || '', r.hidden ? 'hidden' : money(r.amount), r.note || '']; }));
}

// the paper version: white page, black text, square tables; prints itself
export function printHtml(d) {
  var parts = reportLines(d);
  function table(rows, head) {
    return '<table>' + rows.map(function (r, i) {
      var tag = head && i === 0 ? 'th' : 'td';
      return '<tr>' + r.map(function (c, j) { return '<' + tag + (j > 0 && /^[−\-]?[\d,]+\.\d{2}$/.test(String(c)) ? ' class="n"' : '') + '>' + esc(c) + '</' + tag + '>'; }).join('') + '</tr>';
    }).join('') + '</table>';
  }
  var summary = reportSummaryRows(d).filter(function (r) { return r.length; });
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc('Reconciliation ' + accountTitle(d) + ' ' + ((d && d.statement && d.statement.period_to) || '')) + '</title>' +
    '<style>@page{size:letter;margin:14mm}body{font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff;font-size:11px}h1{font-size:16px;margin:0 0 6px}h2{font-size:13px;margin:14px 0 4px;border-bottom:2px solid #000}' +
    'table{border-collapse:collapse;width:100%}td,th{border:1px solid #000;padding:3px 5px;text-align:left;vertical-align:top}th{background:#e5e5e5}.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '.foot{margin-top:12px;font-size:10px;color:#333}</style></head><body>' +
    '<h1>' + esc(summary[0][0] + ': ' + accountTitle(d)) + '</h1>' +
    table(summary.slice(1)) +
    '<h2>Cleared on this statement (' + parts.cleared.length + ')</h2>' + table(reportLineRows(parts.cleared), true) +
    '<h2>Outstanding at ' + esc((d && d.statement && d.statement.period_to) || '') + ' (' + parts.outstanding.length + ')</h2>' + table(reportLineRows(parts.outstanding), true) +
    '<div class="foot">Printed from the Hub (Tax pack → Bank statements &amp; reconciliation). Account numbers show the last 4 digits only.</div>' +
    '<script>window.onload=function(){window.print();}<\/script></body></html>';
}
