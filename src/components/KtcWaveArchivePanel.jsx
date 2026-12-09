'use client';
// Archived books (Wave / QuickBooks) kept in the Hub. First the KTC Wave archive (Max, 4 Dec 2026: "I don't want anybody in Wave …
// we're going to use that to do the taxes"); widened 6 Dec 2026 to every archived business (Max 5-6 Dec: "one place, every business,
// every category"): KTC (Wave) and Nextrade (QuickBooks (New)), one business at a time, never mixed. KANDIL EGYPT kept out (Max 6 Dec).
// Views: by category (click one to see its lines), P&L, Balance Sheet, Trial Balance, General Ledger CSV, and the saved files
// (reports, tax forms, payroll reports, bill attachments). Each book is the record up to its last day; the Hub after it (no day is
// counted twice). The super admin, and (Max 6 Dec) the people switched on in the Tax pack for that company — props.books lists the
// books the server opened for this person; the server checks every request again, payroll included. Read-only.
import React, { useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

// [id, name, last day of the book, first year, tax-year end month (RTM: 1 Nov – 31 Oct; the others: the calendar year)]
var BOOKS = [
  ['ktc', 'KTC International — Wave', '2026-10-31', 2018, 12],
  ['nextrade', 'Nextrade Industries — Wave', '2026-05-31', 2021, 12],
  ['nextrade_qbo', 'Nextrade Industries — QuickBooks', '2026-05-31', 2023, 12],
  ['rtm', 'RTM Capital — Wave', '2023-12-31', 2022, 10],
];
// the tax year a day falls in (RTM: 1 Nov 2024 – 31 Oct 2025 is tax year 2025)
function taxYearOf(d, fyEnd) { var y = Number(d.substring(0, 4)); return fyEnd < 12 && Number(d.substring(5, 7)) > fyEnd ? y + 1 : y; }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function monthEnd(y, m) { return y + '-' + pad2(m) + '-' + pad2(new Date(Date.UTC(y, m, 0)).getUTCDate()); }
function yearRange(y, fyEnd) { var n = Number(y); return fyEnd < 12 ? { from: (n - 1) + '-' + pad2(fyEnd + 1) + '-01', to: monthEnd(n, fyEnd) } : { from: n + '-01-01', to: n + '-12-31' }; }
var REPORTS = [['categories', 'By category'], ['profit_loss', 'Profit & Loss'], ['balance_sheet', 'Balance Sheet'], ['trial_balance', 'Trial Balance'], ['general_ledger', 'General Ledger (CSV)'], ['files', 'Saved files']];
var KIND_LABELS = { accounting: 'Wave ledger export', customers: 'Customers', vendors: 'Vendors', bill_items: 'Bill items', estimates: 'Estimates',
  qbo_journal: 'QuickBooks journal', qbo_general_ledger: 'QuickBooks general ledger', qbo_customers: 'Customers', qbo_vendors: 'Vendors', qbo_employees: 'Employees',
  qbo_report: 'QuickBooks reports', payroll_report: 'Payroll reports', tax_form: 'Tax forms (941, W-2, W-3, C-3, NJ)', note: 'Notes', wave_report: 'Wave reports', attachment: 'Bill attachments' };
var GROUP_LABELS = { Income: 'Income', Expense: 'Expenses (incl. cost of goods sold)', Asset: 'Assets', Liability: 'Liabilities', Equity: 'Equity' };
function usd(m) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(m || 0) / 100); }
function longDay(d) { return new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); }
function size(b) { var n = Number(b || 0); return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

function Rows(props) {
  return (
    <table className="w-full text-sm mt-2"><tbody>
      {props.rows.map(function (r, i) { return <tr key={i} className="border-b border-slate-100"><td className="py-1 pr-2">{r.account}</td><td className="py-1 text-right tabular-nums">{usd(r.amount_minor)}</td></tr>; })}
      <tr className="font-semibold"><td className="py-1">{props.label}</td><td className="py-1 text-right tabular-nums">{usd(props.total)}</td></tr>
    </tbody></table>
  );
}

function post(body) {
  return hubFetch('/api/accounting/ktc-wave-archive', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The report could not be read.' }; }); });
}

// the books the server opens for the person signed in ([] when none or unreadable) — for the Tax pack's Transaction history tab
export function archiveScope() {
  return post({ report: 'scope' }).then(function (j) { return j && j.ok && Array.isArray(j.books) ? j.books : []; }).catch(function () { return []; });
}

export default function KtcWaveArchivePanel(props) {
  var picker = props && props.picker === true;
  var shown = (props && Array.isArray(props.books)) ? BOOKS.filter(function (b) { return props.books.indexOf(b[0]) >= 0; }) : BOOKS;
  var [business, setBusiness] = useState((props && props.business) || (shown[0] || BOOKS[0])[0]);
  var [report, setReport] = useState(picker ? 'categories' : 'profit_loss');
  var [from, setFrom] = useState('2025-01-01');
  var [to, setTo] = useState('2025-12-31');
  var [res, setRes] = useState(null);
  var [lines, setLines] = useState(null);
  var [openAcct, setOpenAcct] = useState('');
  var [error, setError] = useState('');
  var [busy, setBusy] = useState(false);
  var book = shown.find(function (b) { return b[0] === business; }) || shown[0] || BOOKS[0];
  var lastDay = book[2]; var fyEnd = book[4] || 12;
  var asOf = report === 'trial_balance' || report === 'balance_sheet';
  var lastYear = taxYearOf(lastDay, fyEnd);
  var years = []; for (var yy = lastYear; yy >= book[3]; yy--) { years.push(String(yy)); }

  function choose(b) {
    setBusiness(b); setRes(null); setLines(null); setError('');
    // open the new book on its own last tax year (RTM's Wave ends in 2023 — a 2025 period would show nothing)
    var nb = BOOKS.find(function (x) { return x[0] === b; }); if (nb) { var r = yearRange(taxYearOf(nb[2], nb[4] || 12), nb[4] || 12); setFrom(r.from); setTo(r.to < nb[2] ? r.to : nb[2]); }
  }
  function year(y) { var r = yearRange(y, fyEnd); setFrom(r.from); setTo(r.to < lastDay ? r.to : lastDay); }
  function run() {
    setBusy(true); setError(''); setRes(null); setLines(null);
    post({ business: business, report: report, from: from, to: to })
      .then(function (j) {
        if (!(j && j.ok)) { setError((j && j.error) || 'The report could not be read.'); return; }
        setRes(j);
        if (j.csv) {
          var url = URL.createObjectURL(new Blob([j.csv], { type: 'text/csv;charset=utf-8' }));
          var a = document.createElement('a'); a.href = url; a.download = business + '-general-ledger-' + j.archive_period.from + '-to-' + j.archive_period.to + '.csv';
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        }
      })
      .catch(function () { setError('The report could not be read — check your connection.'); })
      .finally(function () { setBusy(false); });
  }
  function openCategory(account) {
    // Max 8 Dec: the lines open right under the category clicked (not at the bottom of the page); a second click closes them
    if (openAcct === account && lines) { setLines(null); setOpenAcct(''); return; }
    setOpenAcct(account);
    setBusy(true); setError(''); setLines(null);
    post({ business: business, report: 'category_lines', account: account, from: from, to: to })
      .then(function (j) { if (!(j && j.ok)) { setError((j && j.error) || 'The lines could not be read.'); return; } setLines(j); })
      .catch(function () { setError('The lines could not be read — check your connection.'); })
      .finally(function () { setBusy(false); });
  }
  function openFile(f) {
    setBusy(true); setError('');
    post({ business: business, report: 'file', sha256: f.sha256 })
      .then(function (j) {
        if (!(j && j.ok)) { setError((j && j.error) || 'The file could not be opened.'); return; }
        var raw = atob(j.base64); var arr = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) { arr[i] = raw.charCodeAt(i); }
        var url = URL.createObjectURL(new Blob([arr], { type: j.content_type }));
        var a = document.createElement('a'); a.href = url;
        if (j.content_type === 'application/pdf' || j.content_type.indexOf('image/') === 0 || j.content_type === 'text/plain') { a.target = '_blank'; a.rel = 'noopener'; } else { a.download = j.file_name; }
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      })
      .catch(function () { setError('The file could not be opened — check your connection.'); })
      .finally(function () { setBusy(false); });
  }

  // the lines of the category clicked, drawn right under that category's row
  function linesBox() {
    return <div className="mt-1 rounded border border-sky-200 bg-white p-3 font-normal">
      {lines.payroll_left_out > 0 && <p className="mb-2 text-sm text-amber-800">{lines.payroll_left_out} line{lines.payroll_left_out === 1 ? '' : 's'} of this category touch payroll and are left out (super admin / "Tax pack: payroll" only).</p>}
      <div className="flex items-center justify-between"><div className="font-semibold text-sm">{lines.account} — {lines.total_lines} line{lines.total_lines === 1 ? '' : 's'}{lines.complete === false ? ' (first 3,000 shown — choose a shorter period)' : ''}</div><button onClick={function () { setLines(null); setOpenAcct(''); }} className="text-xs underline">Close</button></div>
      <div className="max-h-96 overflow-auto mt-2"><table className="w-full text-xs"><thead><tr className="text-left text-slate-500"><th>Date</th><th>Transaction</th><th>Customer / vendor</th><th>Note</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead><tbody>
        {lines.rows.map(function (l, i) { return <tr key={i} className="border-b border-slate-100"><td className="py-0.5 pr-2 whitespace-nowrap">{l.date}</td><td className="pr-2">{l.description}</td><td className="pr-2">{l.customer || l.vendor || ''}</td><td className="pr-2">{l.line || l.memo || ''}</td><td className="text-right tabular-nums">{l.debit_minor ? usd(l.debit_minor) : ''}</td><td className="text-right tabular-nums">{l.credit_minor ? usd(l.credit_minor) : ''}</td></tr>; })}
      </tbody></table></div>
    </div>;
  }

  var d = res && res.data;
  var fileGroups = {};
  if (res && res.files) { res.files.forEach(function (f) { var k = (KIND_LABELS[f.file_kind] || f.file_kind) + (f.folder && f.file_kind === 'attachment' ? ' — ' + f.folder.replace(/^Attachments\//, '') : ''); (fileGroups[k] = fileGroups[k] || []).push(f); }); }
  var catGroups = [];
  if (d && res.report === 'categories') { d.forEach(function (r) { var g = catGroups.find(function (x) { return x.group === r.group; }); if (!g) { g = { group: r.group, rows: [], total: 0 }; catGroups.push(g); } g.rows.push(r); g.total += r.amount_minor; }); }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-bold">📚 {picker ? 'Transaction history — the old Wave and QuickBooks books, kept in the Hub' : 'KTC Wave archive — the full Wave ledger, kept in the Hub (for taxes)'}</h3>
      <p className="text-sm mt-1"><a href="/tax-pack" className="font-semibold text-sky-700 underline">🧾 Open the Tax pack</a> — KTC, Nextrade and RTM for 2025 and 2026: every report the accountants need, a 1099 list and a readiness check, with Excel and PDF downloads.</p>
      <p className="text-xs text-slate-500 mt-1">One business at a time — never added together. {book[1]} is the book up to <strong>{longDay(lastDay)}</strong>; after that the Hub is the book, so no day is counted twice.{business === 'nextrade' || business === 'nextrade_qbo' ? ' Nextrade kept books in both Wave and QuickBooks before 1 Jun 2026 — each is shown on its own here, never added together.' : ''}{business === 'rtm' ? ' RTM\u2019s tax year runs 1 Nov – 31 Oct. Wave holds RTM only up to 29 Dec 2023; from 1 Nov 2024 RTM\u2019s books are its Hub bank lines — open the Tax pack, RTM, tax year 2025 or 2026.' : ''}</p>
      {picker && <div className="flex flex-wrap gap-1 mt-3" role="tablist" aria-label="Business">{shown.map(function (b) {
        return <button key={b[0]} role="tab" aria-selected={business === b[0]} onClick={function () { choose(b[0]); }} className={'rounded border px-3 py-1 text-sm ' + (business === b[0] ? 'border-sky-700 bg-sky-700 text-white' : 'border-slate-300')}>{b[1]}</button>;
      })}</div>}

      <div className="flex flex-wrap items-end gap-2 mt-3 text-sm">
        <select aria-label="Report" value={report} onChange={function (e) { setReport(e.target.value); setRes(null); setLines(null); }} className="rounded border border-slate-300 px-2 py-1">{(picker ? REPORTS : REPORTS.filter(function (r) { return r[0] !== 'categories' && r[0] !== 'files'; })).map(function (r) { return <option key={r[0]} value={r[0]}>{r[1]}</option>; })}</select>
        {report !== 'files' && !asOf && <label className="flex flex-col text-xs">From<input type="date" value={from} onChange={function (e) { setFrom(e.target.value); }} className="rounded border border-slate-300 px-2 py-1 text-sm" /></label>}
        {report !== 'files' && <label className="flex flex-col text-xs">{asOf ? 'As of' : 'To'}<input type="date" value={to} onChange={function (e) { setTo(e.target.value); }} className="rounded border border-slate-300 px-2 py-1 text-sm" /></label>}
        <button onClick={run} disabled={busy} className="rounded border border-sky-600 px-3 py-1.5">{busy ? 'Reading…' : 'Show'}</button>
      </div>
      {report !== 'files' && <div className="flex flex-wrap gap-1 mt-2 text-xs">{years.map(function (y) { var r = yearRange(y, fyEnd); var yTo = r.to < lastDay ? r.to : lastDay; var on = to === yTo && (asOf || from === r.from); return <button key={y} aria-pressed={on} onClick={function () { year(y); }} title={r.from + ' → ' + yTo} className={'rounded border px-2 py-0.5 ' + (on ? 'border-sky-700 bg-sky-700 text-white font-semibold' : 'border-slate-300')}>{(fyEnd < 12 ? 'Tax year ' : '') + y + (r.to > lastDay ? ' (to ' + longDay(lastDay) + ')' : '')}</button>; })}</div>}
      {error && <div role="alert" className="mt-3 rounded border border-rose-400 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {res && res.report !== 'files' && !res.archive_period && <p className="mt-3 text-sm text-amber-800">This period is after {longDay(lastDay)} — use the Hub's own reports for it.</p>}
      {res && res.archive_period && res.archive_period.to !== res.to && <p className="mt-3 text-sm text-amber-800">Shown up to {longDay(lastDay)} (the last day of this book). Use the Hub's own reports for {res.after_cutover_period.from} to {res.after_cutover_period.to}.</p>}
      {res && res.archive_empty && <p className="mt-3 text-sm text-amber-800">No lines in this period.</p>}
      {res && res.payroll_left_out > 0 && <p className="mt-3 text-sm text-amber-800">Payroll is left out here ({res.payroll_left_out} {res.report === 'categories' ? 'categor' + (res.payroll_left_out === 1 ? 'y' : 'ies') : 'line' + (res.payroll_left_out === 1 ? '' : 's')}) — payroll is shown to the super admin and to people with "Tax pack: payroll" only.</p>}
      {res && res.files_left_out > 0 && <p className="mt-3 text-sm text-amber-800">{res.files_left_out} saved file{res.files_left_out === 1 ? ' is' : 's are'} not shown: ledger exports, reports, payroll and tax forms hold payroll amounts — they open for the super admin and "Tax pack: payroll" only.</p>}
      {res && res.csv && <p className="mt-3 text-sm">✓ Downloaded {res.lines} ledger lines{res.complete === false ? ' — NOT complete, choose a shorter period' : ''}.</p>}

      {d && res.report === 'categories' && <div className="mt-3">
        {catGroups.map(function (g) {
          return <div key={g.group} className="mt-3"><div className="font-semibold text-sm">{GROUP_LABELS[g.group] || g.group}</div>
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th>Category</th><th className="text-right">Lines</th><th className="text-right">Debits</th><th className="text-right">Credits</th><th className="text-right">Amount</th></tr></thead><tbody>
              {g.rows.map(function (r) { var isOpen = openAcct === r.account; return <React.Fragment key={r.account}><tr className={'border-b border-slate-100 cursor-pointer hover:bg-sky-50' + (isOpen && lines ? ' bg-sky-50 font-semibold' : '')} aria-expanded={isOpen && !!lines} onClick={function () { openCategory(r.account); }} title={isOpen && lines ? 'Hide the lines' : 'Show the lines'}><td className="py-1 pr-2 text-sky-800 underline">{isOpen && lines ? '▾ ' : '▸ '}{r.account}</td><td className="text-right tabular-nums">{r.lines}</td><td className="text-right tabular-nums">{usd(r.debit_minor)}</td><td className="text-right tabular-nums">{usd(r.credit_minor)}</td><td className="text-right tabular-nums">{usd(r.amount_minor)}</td></tr>
                {isOpen && busy && !lines && <tr><td colSpan={5} className="py-2 text-xs text-slate-500">Reading the lines…</td></tr>}
                {isOpen && lines && <tr><td colSpan={5} className="pb-3">{linesBox()}</td></tr>}</React.Fragment>; })}
              <tr className="font-semibold"><td>Total {(GROUP_LABELS[g.group] || g.group).toLowerCase()}</td><td></td><td></td><td></td><td className="text-right tabular-nums">{usd(g.total)}</td></tr>
            </tbody></table></div>;
        })}
        {res.after_cutover_wave && <p className="text-xs text-slate-500 mt-2">For comparison only (not in the totals): the old book also holds {usd(res.after_cutover_wave.net_minor)} net profit after {longDay(lastDay)}.</p>}
      </div>}
      {d && res.report === 'profit_loss' && <div className="mt-3">
        <Rows rows={d.income} label="Total income" total={d.income_minor} />
        <Rows rows={d.expense} label="Total expenses" total={d.expense_minor} />
        <p className="font-bold mt-2">Net profit {usd(d.net_minor)}</p>
        {res.after_cutover_wave && <p className="text-xs text-slate-500 mt-2">For comparison only (not in the totals): the old book also holds {usd(res.after_cutover_wave.net_minor)} net after {longDay(lastDay)}.</p>}
        {business === 'ktc' && <p className="text-xs text-slate-500 mt-1">Wave's "Unrealized loss on foreign exchange" is worked out by Wave when it draws its report and is not a ledger line, so it is not here.</p>}
      </div>}
      {d && res.report === 'balance_sheet' && <div className="mt-3">
        <Rows rows={d.assets} label="Total assets" total={d.assets_minor} />
        <Rows rows={d.liabilities} label="Total liabilities" total={d.liabilities_minor} />
        <Rows rows={d.equity} label="Total equity" total={d.equity_minor} />
        <p className={'text-sm mt-2 ' + (d.balanced ? 'text-emerald-700' : 'text-rose-700')}>{d.balanced ? '✓ Assets = liabilities + equity' : '⚠ Does not balance — tell the developer'}</p>
        {business === 'nextrade_qbo' && <p className="text-xs text-slate-500 mt-1">Max, 5 Dec 2026: the 21 payroll tax items QuickBooks marks "past due" were paid by check, outside QuickBooks — they are not a debt.</p>}
      </div>}
      {d && res.report === 'trial_balance' && <div className="mt-3">
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th>Account</th><th>Group</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead><tbody>
          {d.rows.map(function (r, i) { return <tr key={i} className="border-b border-slate-100"><td className="py-1 pr-2">{r.account}</td><td>{r.group}</td><td className="text-right tabular-nums">{r.debit_minor ? usd(r.debit_minor) : ''}</td><td className="text-right tabular-nums">{r.credit_minor ? usd(r.credit_minor) : ''}</td></tr>; })}
          <tr className="font-semibold"><td>Total</td><td></td><td className="text-right tabular-nums">{usd(d.debit_minor)}</td><td className="text-right tabular-nums">{usd(d.credit_minor)}</td></tr>
        </tbody></table>
        <p className={'text-sm mt-2 ' + (d.balanced ? 'text-emerald-700' : 'text-rose-700')}>{d.balanced ? '✓ Debits = credits' : '⚠ Does not balance — tell the developer'}</p>
      </div>}
      {res && res.files && <div className="mt-3">
        {res.files.length === 0 && <p className="text-sm text-amber-800">No saved files for this business yet.</p>}
        {Object.keys(fileGroups).sort().map(function (k) {
          return <div key={k} className="mt-3"><div className="font-semibold text-sm">{k}</div><ul className="text-sm">
            {fileGroups[k].map(function (f) { return <li key={f.sha256} className="flex items-center justify-between border-b border-slate-100 py-1"><span>{f.file_name} <span className="text-xs text-slate-500">· {size(f.byte_size)}</span></span><button disabled={busy} onClick={function () { openFile(f); }} className="rounded border border-slate-300 px-2 py-0.5 text-xs">Open</button></li>; })}
          </ul></div>;
        })}
      </div>}
    </div>
  );
}
