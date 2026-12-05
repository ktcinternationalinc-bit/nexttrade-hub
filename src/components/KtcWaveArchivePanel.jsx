'use client';
// KTC Wave archive reports (Max, 4 Dec 2026: "I don't want anybody in Wave … we're going to use that to do the taxes"). The whole KTC
// Wave ledger lives in the Hub; this panel shows P&L, Trial Balance, Balance Sheet and the General Ledger CSV from it, per year or any
// period. Wave is the book up to 31 Oct 2026; after that the Hub's ClickBooks reports are the book (no day is counted twice).
// Super admin only (the server checks it again). Read-only.
import React, { useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

var REPORTS = [['profit_loss', 'Profit & Loss'], ['balance_sheet', 'Balance Sheet'], ['trial_balance', 'Trial Balance'], ['general_ledger', 'General Ledger (CSV)']];
var YEARS = ['2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018'];
function usd(m) { return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(m || 0) / 100); }

function Rows(props) {
  return (
    <table className="w-full text-sm mt-2"><tbody>
      {props.rows.map(function (r, i) { return <tr key={i} className="border-b border-slate-100"><td className="py-1 pr-2">{r.account}</td><td className="py-1 text-right tabular-nums">{usd(r.amount_minor)}</td></tr>; })}
      <tr className="font-semibold"><td className="py-1">{props.label}</td><td className="py-1 text-right tabular-nums">{usd(props.total)}</td></tr>
    </tbody></table>
  );
}

export default function KtcWaveArchivePanel() {
  var [report, setReport] = useState('profit_loss');
  var [from, setFrom] = useState('2025-01-01');
  var [to, setTo] = useState('2025-12-31');
  var [res, setRes] = useState(null);
  var [error, setError] = useState('');
  var [busy, setBusy] = useState(false);
  var asOf = report === 'trial_balance' || report === 'balance_sheet';

  function year(y) { setFrom(y + '-01-01'); setTo(y === '2026' ? '2026-10-31' : y + '-12-31'); }
  function run() {
    setBusy(true); setError(''); setRes(null);
    hubFetch('/api/accounting/ktc-wave-archive', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ report: report, from: from, to: to }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The report could not be read.' }; }); })
      .then(function (j) {
        if (!(j && j.ok)) { setError((j && j.error) || 'The report could not be read.'); return; }
        setRes(j);
        if (j.csv) {
          var url = URL.createObjectURL(new Blob([j.csv], { type: 'text/csv;charset=utf-8' }));
          var a = document.createElement('a'); a.href = url; a.download = 'KTC-Wave-general-ledger-' + j.archive_period.from + '-to-' + j.archive_period.to + '.csv';
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        }
      })
      .catch(function () { setError('The report could not be read — check your connection.'); })
      .finally(function () { setBusy(false); });
  }

  var d = res && res.data;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-bold">📚 KTC Wave archive — the full Wave ledger, kept in the Hub (for taxes)</h3>
      <p className="text-sm mt-1"><a href="/tax-pack" className="font-semibold text-sky-700 underline">🧾 Open the Tax pack</a> — KTC, Nextrade and RTM for 2025 and 2026: every report the accountants need, a 1099 list and a readiness check, with Excel and PDF downloads.</p>
      <p className="text-xs text-slate-500 mt-1">Every KTC Wave line since 2018. Wave is the book up to <strong>31 Oct 2026</strong>; from 1 Nov 2026 the Hub's ClickBooks reports are the book. A period that runs past 31 Oct 2026 shows Wave only up to that day, so no day is counted twice.</p>
      <div className="flex flex-wrap items-end gap-2 mt-3 text-sm">
        <select value={report} onChange={function (e) { setReport(e.target.value); setRes(null); }} className="rounded border border-slate-300 px-2 py-1">{REPORTS.map(function (r) { return <option key={r[0]} value={r[0]}>{r[1]}</option>; })}</select>
        {!asOf && <label className="flex flex-col text-xs">From<input type="date" value={from} onChange={function (e) { setFrom(e.target.value); }} className="rounded border border-slate-300 px-2 py-1 text-sm" /></label>}
        <label className="flex flex-col text-xs">{asOf ? 'As of' : 'To'}<input type="date" value={to} onChange={function (e) { setTo(e.target.value); }} className="rounded border border-slate-300 px-2 py-1 text-sm" /></label>
        <button onClick={run} disabled={busy} className="rounded border border-sky-600 px-3 py-1.5">{busy ? 'Reading…' : 'Show'}</button>
      </div>
      <div className="flex flex-wrap gap-1 mt-2 text-xs">{YEARS.map(function (y) { return <button key={y} onClick={function () { year(y); }} className="rounded border border-slate-300 px-2 py-0.5">{y === '2026' ? '2026 (to 31 Oct)' : y}</button>; })}</div>
      {error && <div role="alert" className="mt-3 rounded border border-rose-400 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {res && !res.archive_period && <p className="mt-3 text-sm text-amber-800">This period is after 31 Oct 2026 — use the ClickBooks reports for it.</p>}
      {res && res.archive_period && res.archive_period.to !== res.to && <p className="mt-3 text-sm text-amber-800">Shown up to 31 Oct 2026 (the last Wave day). Use the ClickBooks reports for {res.after_cutover_period.from} to {res.after_cutover_period.to}.</p>}
      {res && res.archive_empty && <p className="mt-3 text-sm text-amber-800">No Wave lines in this period — the archive may not be loaded yet.</p>}
      {res && res.csv && <p className="mt-3 text-sm">✓ Downloaded {res.lines} ledger lines{res.complete === false ? ' — NOT complete, choose a shorter period' : ''}.</p>}
      {d && res.report === 'profit_loss' && <div className="mt-3">
        <Rows rows={d.income} label="Total income" total={d.income_minor} />
        <Rows rows={d.expense} label="Total expenses" total={d.expense_minor} />
        <p className="font-bold mt-2">Net profit {usd(d.net_minor)}</p>
        {res.after_cutover_wave && <p className="text-xs text-slate-500 mt-2">For comparison only (not in the totals): Wave also holds {usd(res.after_cutover_wave.net_minor)} net after 31 Oct 2026.</p>}
        <p className="text-xs text-slate-500 mt-1">Wave's "Unrealized loss on foreign exchange" is worked out by Wave when it draws its report and is not a ledger line, so it is not here.</p>
      </div>}
      {d && res.report === 'balance_sheet' && <div className="mt-3">
        <Rows rows={d.assets} label="Total assets" total={d.assets_minor} />
        <Rows rows={d.liabilities} label="Total liabilities" total={d.liabilities_minor} />
        <Rows rows={d.equity} label="Total equity" total={d.equity_minor} />
        <p className={'text-sm mt-2 ' + (d.balanced ? 'text-emerald-700' : 'text-rose-700')}>{d.balanced ? '✓ Assets = liabilities + equity' : '⚠ Does not balance — tell the developer'}</p>
      </div>}
      {d && res.report === 'trial_balance' && <div className="mt-3">
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th>Account</th><th>Group</th><th className="text-right">Debit</th><th className="text-right">Credit</th></tr></thead><tbody>
          {d.rows.map(function (r, i) { return <tr key={i} className="border-b border-slate-100"><td className="py-1 pr-2">{r.account}</td><td>{r.group}</td><td className="text-right tabular-nums">{r.debit_minor ? usd(r.debit_minor) : ''}</td><td className="text-right tabular-nums">{r.credit_minor ? usd(r.credit_minor) : ''}</td></tr>; })}
          <tr className="font-semibold"><td>Total</td><td></td><td className="text-right tabular-nums">{usd(d.debit_minor)}</td><td className="text-right tabular-nums">{usd(d.credit_minor)}</td></tr>
        </tbody></table>
        <p className={'text-sm mt-2 ' + (d.balanced ? 'text-emerald-700' : 'text-rose-700')}>{d.balanced ? '✓ Debits = credits' : '⚠ Does not balance — tell the developer'}</p>
      </div>}
    </div>
  );
}
