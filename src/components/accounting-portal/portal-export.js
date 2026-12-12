// Accounting portal — the one call to the server and the downloads (Max: "Obviously you need to be able to download a report ...
// export, download report to a PDF"). Every report and list downloads as Excel (the xlsx workbook) and as PDF: the browser's own
// Save-as-PDF, printing only the report with its header (company, period, basis, sources, printed date) and page numbers — no PDF
// library, no pop-up window. Excel and PDF are made from the SAME rows (portalExportRows), so they always agree.
import { hubFetch } from '../../lib/hub-fetch';
import { TP_COMPANIES, TP_PORTAL_REPORTS, portalExportRows } from '../../lib/tax-pack-reports';

// The Tax pack route is the only server the portal's own sections call (the accountant route is called by the Data build's sections;
// the archived books by the History panel). extra: the drill-down / payroll fields. The server checks the sign-in, the company, the
// period and payroll for every call.
export function fetchReport(company, report, p, basis, extra) {
  var body = Object.assign({}, extra || {}, { company: company, report: report, from: p.from, to: p.to, basis: basis === 'accrual' ? 'accrual' : 'cash' });
  return hubFetch('/api/accounting/tax-pack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The answer was not readable (' + r.status + ').' }; }); })
    .catch(function (e) { return { ok: false, error: 'Could not reach the Hub: ' + ((e && e.message) || 'network') }; });
}
// → { ok, companies: ['ktc', ...], payroll, super_admin, name, accountant } — the companies the super admin switched on for this person
export function fetchScope() { return fetchReport('', 'scope', { from: '', to: '' }); }

export function reportName(res) {
  if (res.report === 'drill') { var d = res.data || {}; return 'Lines behind ' + (d.account || (d.group === 'pnl' ? 'net profit' : 'total ' + String(d.group || '').replace('_', ' '))); }
  return TP_PORTAL_REPORTS[res.report] || res.report;
}
export function titleRows(res) {
  var co = TP_COMPANIES[res.company];
  // KTC Internal view (Max 12 Dec 2026): every download of it says so in its first line and its file name
  var rows = [[co.label + ' — ' + reportName(res) + (res.internal_view === true ? ' — INTERNAL VIEW (not for the tax return)' : '')], ['Period: ' + res.from + ' to ' + res.to + (res.as_of ? ' (as of ' + res.as_of + ')' : '')], ['Basis: ' + res.basis]];
  if (res.prior) { rows.push(['Compared with: ' + res.prior.from + ' to ' + res.prior.to]); }
  if (res.selected_payees) { rows.push(['Selected payees: ' + res.selected_payees + ' of ' + res.available_payees]); }
  (res.segments || []).forEach(function (s) {
    rows.push(['Source ' + s.from + ' to ' + s.to + ': ' + s.label]);
    if (s.evidence) { rows.push([s.evidence]); }
  });
  (res.notes || []).forEach(function (t) { rows.push(['Note: ' + t]); });
  rows.push(['Made from the Hub on ' + new Date().toISOString().substring(0, 10) + '. Read only.']); rows.push([]);
  return rows;
}
export function basisTag(res) { return res && TP_COMPANIES[res.company] && TP_COMPANIES[res.company].both_bases && res.basis_key ? '-' + res.basis_key : ''; }
export function fileName(res, ext) { return TP_COMPANIES[res.company].short + '-' + reportName(res).replace(/[^A-Za-z0-9]+/g, '-').replace(/-+$/, '') + basisTag(res) + (res.internal_view === true ? '-INTERNAL' : '') + '-' + res.from + '-to-' + res.to + '.' + ext; }
export function rowsOf(res) { return res && res.ok !== false && res.data ? portalExportRows(res.report, res.data) : [['Not available: ' + ((res && res.error) || 'see the notes above')]]; }

// list: answers of the Tax pack route (one sheet each) → one .xlsx file
export async function toExcel(list, name) {
  var XLSX = await import('xlsx'); var wb = XLSX.utils.book_new(); var used = {};
  list.forEach(function (res) {
    var ws = XLSX.utils.aoa_to_sheet(titleRows(res).concat(rowsOf(res)));
    ws['!cols'] = [{ wch: 44 }].concat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(function () { return { wch: 16 }; }));
    var base = reportName(res).replace(/[\\\/?*\[\]:]/g, ' ').substring(0, 28); var sheet = base; var k = 2;
    while (used[sheet]) { sheet = base + ' ' + k++; } used[sheet] = true;
    XLSX.utils.book_append_sheet(wb, ws, sheet);
  });
  XLSX.writeFile(wb, name);
}
// the printable document of one answer (the portal draws it in #tp-print and calls window.print())
export function printDoc(res) {
  var t = titleRows(res);
  return { title: fileName(res, 'pdf').replace(/\.pdf$/, ''), heading: t[0][0], meta: t.slice(1).filter(function (r) { return r.length; }).map(function (r) { return r[0]; }), rows: rowsOf(res) };
}
