// Accounting portal downloads (Max, 11-12 Dec 2026: "export, download report to a PDF"). Every section of the portal offers:
//   • Download Excel — a real .xlsx (the Hub's own xlsx library), one sheet per table, numbers kept as numbers so SUM works;
//   • Download PDF   — a clean print page (black on white, the company, the period, the date printed) handed to the browser's print
//                      window: choose "Save as PDF". The Hub has no PDF library; nothing is sent anywhere, the page is made in the browser.
// A document: { title, company, period, sections: [{ heading, columns: [{ key, label, type }], rows: [{...}], totals: {...}, notes: [] }] }
// column type: 'text' (default) | 'date' | 'money' | 'number'. Browser only for the two download steps; the builders are pure.
// SWC-safe: var + string concatenation.

export function money(n) {
  if (n === null || n === undefined || n === '' || isNaN(Number(n))) { return ''; }
  var v = Math.round(Number(n) * 100) / 100;
  return (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
// a text cell never starts a spreadsheet formula
export function safeText(v) { var s = String(v === null || v === undefined ? '' : v); return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; }
export function cellText(col, v) {
  if (v === null || v === undefined) { return ''; }
  if (col && col.type === 'money') { return money(v); }
  if (col && col.type === 'number') { return Number(v).toLocaleString('en-US'); }
  if (typeof v === 'boolean') { return v ? 'Yes' : 'No'; }
  return String(v);
}
export function fileSafe(s) { return String(s || 'report').replace(/[^A-Za-z0-9._ -]+/g, '').replace(/\s+/g, '-').substring(0, 80) || 'report'; }
export function todayStamp() { return new Date().toISOString().substring(0, 10); }

// ── PDF: the print page (pure)
export function printableHtml(doc) {
  var d = doc || {};
  var head = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' + esc((d.company ? d.company + ' — ' : '') + (d.title || 'Report')) + '</title><style>' +
    '@page{size:auto;margin:14mm 12mm}body{font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff;font-size:11px;margin:0}' +
    'h1{font-size:18px;margin:0 0 2px}h2{font-size:13px;margin:16px 0 6px;border-bottom:2px solid #000;padding-bottom:2px}.meta{font-size:11px;color:#222;margin-bottom:10px}' +
    'table{border-collapse:collapse;width:100%;margin-bottom:6px}th,td{border:1px solid #444;padding:3px 5px;text-align:left;vertical-align:top}th{background:#e5e5e5;font-weight:700}' +
    'td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}tr.t td{font-weight:700;border-top:2px solid #000}.note{font-size:10px;color:#222;margin:2px 0}' +
    'thead{display:table-header-group}tr{page-break-inside:avoid}.sec{page-break-inside:auto}' +
    '</style></head><body>';
  var top = '<h1>' + esc(d.title || 'Report') + '</h1><div class="meta">' + esc(d.company || '') + (d.period ? ' · ' + esc(d.period) : '') + ' · Printed ' + esc(todayStamp()) + '</div>';
  var body = (d.sections || []).map(function (s) {
    var cols = s.columns || [];
    var th = cols.map(function (c) { var n = c.type === 'money' || c.type === 'number'; return '<th' + (n ? ' class="n"' : '') + '>' + esc(c.label) + '</th>'; }).join('');
    var rows = (s.rows || []).map(function (r) {
      return '<tr>' + cols.map(function (c) { var n = c.type === 'money' || c.type === 'number'; return '<td' + (n ? ' class="n"' : '') + '>' + esc(cellText(c, r[c.key])) + '</td>'; }).join('') + '</tr>';
    }).join('');
    var tot = s.totals ? '<tr class="t">' + cols.map(function (c, i) { var v = s.totals[c.key]; var n = c.type === 'money' || c.type === 'number';
      return '<td' + (n ? ' class="n"' : '') + '>' + esc(v === undefined ? (i === 0 ? 'Total' : '') : cellText(c, v)) + '</td>'; }).join('') + '</tr>' : '';
    var empty = !(s.rows || []).length ? '<tr><td colspan="' + Math.max(cols.length, 1) + '">Nothing in this period.</td></tr>' : '';
    var notes = (s.notes || []).filter(Boolean).map(function (n) { return '<div class="note">' + esc(n) + '</div>'; }).join('');
    return '<div class="sec">' + (s.heading ? '<h2>' + esc(s.heading) + '</h2>' : '') + (cols.length ? '<table><thead><tr>' + th + '</tr></thead><tbody>' + rows + empty + tot + '</tbody></table>' : '') + notes + '</div>';
  }).join('');
  var foot = (d.notes || []).filter(Boolean).map(function (n) { return '<div class="note">' + esc(n) + '</div>'; }).join('');
  return head + top + body + foot + '</body></html>';
}

// ── PDF: print the page from a hidden frame (no new window); if the browser refuses, the page opens in a new tab to print from there
export function printPdf(doc) {
  if (typeof document === 'undefined') { return { ok: false, error: 'Printing works in the browser only.' }; }
  var html = printableHtml(doc);
  try {
    var f = document.createElement('iframe');
    f.setAttribute('aria-hidden', 'true'); f.setAttribute('tabindex', '-1');
    f.style.position = 'fixed'; f.style.right = '0'; f.style.bottom = '0'; f.style.width = '0'; f.style.height = '0'; f.style.border = '0';
    f.onload = function () {
      try { f.contentWindow.focus(); f.contentWindow.print(); }
      catch (e) { openInTab(html); }
      setTimeout(function () { try { f.parentNode.removeChild(f); } catch (eR) { /* already gone */ } }, 120000);
    };
    f.srcdoc = html;
    document.body.appendChild(f);
    return { ok: true };
  } catch (e) { return openInTab(html); }
}
function openInTab(html) {
  try {
    var url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (eU) { /* fine */ } }, 120000);
    return { ok: true, tab: true };
  } catch (e2) { return { ok: false, error: 'The print page could not be opened. Allow this site to open a tab and try again.' }; }
}

// ── Excel: the sheets (pure) → [{ name, rows: [[cell]] , moneyCols: [index] }]
export function sheetName(s, used) {
  var base = String(s || 'Sheet').replace(/[\[\]\*\?\/\\:]/g, ' ').trim().substring(0, 28) || 'Sheet';
  var name = base; var i = 2;
  while (used[name.toLowerCase()]) { name = base.substring(0, 25) + ' ' + i; i++; }
  used[name.toLowerCase()] = true;
  return name;
}
export function excelSheets(doc) {
  var d = doc || {}; var used = {};
  return (d.sections || []).map(function (s) {
    var cols = s.columns || [];
    var aoa = [[safeText(d.title || 'Report')], [safeText((d.company || '') + (d.period ? ' · ' + d.period : '') + ' · Printed ' + todayStamp())], []];
    if (s.heading) { aoa.push([safeText(s.heading)]); }
    var headerRow = aoa.length;
    aoa.push(cols.map(function (c) { return c.label; }));
    (s.rows || []).forEach(function (r) {
      aoa.push(cols.map(function (c) {
        var v = r[c.key];
        if (v === null || v === undefined || v === '') { return ''; }
        if (c.type === 'money' || c.type === 'number') { var n = Number(v); return isFinite(n) ? n : safeText(v); }
        if (typeof v === 'boolean') { return v ? 'Yes' : 'No'; }
        return safeText(v);
      }));
    });
    if (s.totals) { aoa.push(cols.map(function (c, i) { var v = s.totals[c.key]; if (v === undefined) { return i === 0 ? 'Total' : ''; } return (c.type === 'money' || c.type === 'number') ? Number(v) : safeText(v); })); }
    (s.notes || []).filter(Boolean).forEach(function (n) { aoa.push([safeText(n)]); });
    return { name: sheetName(s.heading || s.name || 'Sheet', used), rows: aoa, headerRow: headerRow, moneyCols: cols.map(function (c, i) { return c.type === 'money' ? i : -1; }).filter(function (i) { return i >= 0; }),
      widths: cols.map(function (c) { return { wch: c.type === 'money' ? 14 : c.type === 'date' ? 11 : Math.min(48, Math.max(10, String(c.label || '').length + 4)) }; }) };
  });
}
export function downloadExcel(doc, fileName) {
  var sheets = excelSheets(doc);
  return import('xlsx').then(function (mod) {
    var XLSX = mod && mod.utils ? mod : (mod && mod.default);
    var wb = XLSX.utils.book_new();
    (sheets.length ? sheets : [{ name: 'Report', rows: [['Nothing to download.']], moneyCols: [], widths: [] }]).forEach(function (sh) {
      var ws = XLSX.utils.aoa_to_sheet(sh.rows);
      ws['!cols'] = sh.widths;
      for (var r = (sh.headerRow || 0) + 1; r < sh.rows.length; r++) {
        sh.moneyCols.forEach(function (c) { var ref = XLSX.utils.encode_cell({ r: r, c: c }); if (ws[ref] && ws[ref].t === 'n') { ws[ref].z = '#,##0.00'; } });
      }
      XLSX.utils.book_append_sheet(wb, ws, sh.name);
    });
    XLSX.writeFile(wb, fileSafe(fileName || ((doc && doc.company ? doc.company + '-' : '') + (doc && doc.title ? doc.title : 'report') + '-' + todayStamp())) + '.xlsx');
    return { ok: true };
  }).catch(function (e) { return { ok: false, error: 'The Excel file could not be made (' + ((e && e.message) || 'error') + ').' }; });
}
