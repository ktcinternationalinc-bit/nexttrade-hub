// Tax portal → Home: the bank reconciliation board (v55.83-AGW; Max 12 Dec 2026: "There is no bank reconciliation. I put that there has to
// be in the tax portal, the bank reconciliation, to see the bank statements, to do all that stuff. Okay, it's got to be full.").
// From the Bank reconciliation & statements grid (/api/accounting/statements action 'grid' — the server decides per company what is
// shown): for the company and tax year on screen, every bank and card account × every month that is over: reconciled, waiting (uploaded,
// not reconciled yet, or a difference to recheck), or missing (no statement yet). Months by the statement's END date, like the grid.
// Plain JS: used by the Home screen and by node tests.

import { monthCellStatus } from './statement-reconcile';

export var RECON_WORDS = { reconciled: 'Reconciled', archive: 'Reconciled (KTC Wave archive)', recheck: 'Difference to recheck', open: 'Uploaded, not reconciled yet',
  missing: 'No statement yet', not_over: 'Month not over yet' };
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function reconMonthLabel(ym) { return MONTHS[Number(ym.substring(5, 7)) - 1] + ' ' + ym.substring(2, 4); }
function pad(n) { return (n < 10 ? '0' : '') + n; }
// 'YYYY-MM' of every month from the period's first to its last
export function reconMonths(from, to) {
  var out = []; if (!from || !to || from > to) { return out; }
  var y = Number(from.substring(0, 4)); var m = Number(from.substring(5, 7)); var endY = Number(to.substring(0, 4)); var endM = Number(to.substring(5, 7));
  while (y < endY || (y === endY && m <= endM)) { out.push(y + '-' + pad(m)); m++; if (m > 12) { m = 1; y++; } if (out.length > 36) { break; } }
  return out;
}
// grid: the statements route answer; today: 'YYYY-MM-DD' → { months, rows: [{ key, label, kind, cells: [{ ym, status, id? }] }], totals, loaded }
export function reconBoard(grid, company, from, to, today) {
  var g = grid || {}; var months = reconMonths(from, to); var thisMonth = String(today || '').substring(0, 7);
  var accounts = (g.accounts || []).filter(function (a) { return a.company === company; })
    .map(function (a) { return { key: a.account_key, kind: a.kind, last_four: a.last_four, bank_name: a.bank_name, source: a.source }; });
  if (company === 'ktc') {
    (g.archive || []).forEach(function (x) {
      if (!accounts.some(function (r) { return r.last_four === x.last_four && r.kind === 'bank'; })) { accounts.push({ key: 'archive:' + x.last_four, kind: 'bank', last_four: x.last_four, bank_name: 'Archive only', source: 'archive' }); }
    });
  }
  accounts.sort(function (a, b) { return (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || String(a.last_four).localeCompare(String(b.last_four)); });
  var stm = {}; (g.statements || []).forEach(function (s) { if (s.company !== company || !s.period_to) { return; } var k = s.account_key + '|' + s.period_to.substring(0, 7); (stm[k] = stm[k] || []).push(s); });
  var arch = {}; if (company === 'ktc') { (g.archive || []).forEach(function (x) { arch[x.last_four + '|' + x.month] = x; }); }
  // v55.83-AHD: one shared rule with the statements grid (monthCellStatus): a month the 2025 archive shows as reconciled stays reconciled
  // after its PDF is uploaded; when the PDF's closing or dates do not agree, the cell keeps a separate Recheck note (counted in notes).
  var totals = { due: 0, reconciled: 0, waiting: 0, missing: 0, notes: 0 };
  var rows = accounts.map(function (a) {
    var cells = months.map(function (ym) {
      var list = stm[a.key + '|' + ym] || [];
      var archRow = a.kind === 'bank' ? arch[a.last_four + '|' + ym] || null : null;
      var c = monthCellStatus(list, archRow);
      var st = c.status === 'archive_review' ? 'recheck' : c.status === 'none' ? (thisMonth && ym >= thisMonth ? 'not_over' : 'missing') : c.status;
      if (st !== 'not_over') { totals.due++; if (st === 'reconciled' || st === 'archive') { totals.reconciled++; } else if (st === 'missing') { totals.missing++; } else { totals.waiting++; } }
      if (c.note) { totals.notes++; }
      return { ym: ym, status: st, id: c.id || null, note: c.note || null, basis: c.basis || null, title: c.title || '' };
    });
    return { key: a.key, kind: a.kind, label: (a.bank_name || (a.kind === 'card' ? 'Card' : 'Bank')) + ' ••' + (a.last_four || '????'), source: a.source, cells: cells };
  });
  return { months: months, rows: rows, totals: totals, loaded: (g.statements || []).filter(function (s) { return s.company === company; }).length };
}
