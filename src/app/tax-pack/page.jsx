'use client';
// Tax pack — /tax-pack (Max, 5 Dec 2026: "25 was not filed. None of them were filed. So we need to have everything ready." KTC, Nextrade
// and RTM). Pick a company, a year and a period; see the P&L, balance sheet, trial balance, general ledger, AR / AP aging, the 1099 list
// and the readiness check — each number tagged with where it comes from. Every report downloads as Excel and as PDF (print → Save as
// PDF), and "Whole year → one Excel" puts all seven in one workbook for the accountant.
// For the super admin and the accountants the super admin names (permission "Tax pack: View"). READ-ONLY: nothing can be changed here.
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { hubFetch } from '../../lib/hub-fetch';
import BankStatementsPortal from '../../components/BankStatementsPortal';
import { TP_COMPANIES, TP_REPORTS, TP_BASES, SOURCES, AGING_BUCKETS, periodOf, exportRows, yearsFor, yearPeriod, yearName, monthNames, fiscalEnd } from '../../lib/tax-pack-reports';
import { ARCHIVE_RECONCILIATION_AREA, ARCHIVE_RECONCILIATION_COLUMNS, ARCHIVE_RECONCILIATION_STATUS } from '../../lib/tax-pack-reports';
// KTC: Cash / Accrual switch (Max 9 Dec 2026: "a button that shows us based on accrual and based on cash" — cash is what the taxes are
// filed on, so it is the default). Nextrade and RTM are cash only, so the switch is not shown for them.
import { AccountantBank, AccountantCategories, accountantCall } from '../../components/AccountantPanels';
import KtcWaveArchivePanel, { archiveScope } from '../../components/KtcWaveArchivePanel';
// Accountant access (Max 5 Dec): beside the reports, Bank transactions and Categories tabs — each shown only when the super admin
// switched it on for at least one company (the server refuses the rest, per company)
// + Transaction history (Max 6 Dec: "also available for permissions and accountant permission"): the old Wave / QuickBooks books, one
// tab, shown when the server opens at least one book for this person (the same Tax pack company switches; payroll checked there)
// Bank statements & reconciliation (Accounting portal Build 1, Dec 2026): the real statement PDFs, the grid of every account × month and
// the reconcile screen — shown to the super admin, people with Tax pack Reports for a company, and the accountants switched on for a
// company's bank statements (the server decides everything per company)
var ACCT_TABS = [['reports', 'Reports'], ['statements', 'Bank statements & reconciliation'], ['bank', 'Bank transactions'], ['categories', 'Categories'], ['history', 'Transaction history (Wave + QuickBooks)']];
function companiesFor(acct, area) { return ['ktc', 'nextrade', 'rtm'].filter(function (k) { return !!(acct && acct.companies && acct.companies[k] && acct.companies[k][area] === true); }); }

var C = { bg: '#000', panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', gap: '#dc2626', check: '#ca8a04', ok: '#16a34a', blue: '#2563eb' };
var SRC_COLOR = { wave_ktc: '#7c3aed', clickbooks: '#2563eb', wave_cash: '#9333ea', hub_bank: '#0891b2', hub_invoices: '#2563eb', hub_bills: '#2563eb', ktc_wave_to_rtm: '#b45309' };
var cell = { padding: '5px 8px', borderBottom: '1px solid ' + C.line, verticalAlign: 'top', fontSize: 13 };
var num = Object.assign({}, cell, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
var head = Object.assign({}, cell, { color: C.dim, fontWeight: 700, textAlign: 'left', position: 'sticky', top: 0, background: C.panel, fontSize: 12 });
var ctl = { background: '#111', color: C.text, border: '1px solid ' + C.line, padding: '6px 8px', fontSize: 13, borderRadius: 0 };
var on = { background: C.text, color: '#000', fontWeight: 700 };
function money(m) { var x = Number(m || 0) / 100; return (x < 0 ? '-$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function block(color) { return { display: 'inline-block', background: color, color: '#fff', padding: '1px 6px', fontSize: 11, fontWeight: 700, marginRight: 6 }; }
var REPORT_KEYS = Object.keys(TP_REPORTS);
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
var GL_SHOWN = 500;

function fetchReport(company, report, p, basis) {
  return hubFetch('/api/accounting/tax-pack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company: company, report: report, from: p.from, to: p.to, basis: basis === 'accrual' ? 'accrual' : 'cash' }) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The answer was not readable (' + r.status + ').' }; }); })
    .catch(function (e) { return { ok: false, error: 'Could not reach the Hub: ' + ((e && e.message) || 'network') }; });
}
// → { ok, companies: ['ktc', ...] } — the companies the super admin switched on for this person (the super admin: all three)
function fetchScope() { return fetchReport('', 'scope', { from: '', to: '' }); }
function titleRows(res) {
  var co = TP_COMPANIES[res.company];
  var rows = [[co.label + ' — ' + TP_REPORTS[res.report]], ['Period: ' + res.from + ' to ' + res.to + (res.as_of ? ' (as of ' + res.as_of + ')' : '')], ['Basis: ' + res.basis]];
  if (res.selected_payees) { rows.push(['Selected payees: ' + res.selected_payees + ' of ' + res.available_payees]); }
  (res.segments || []).forEach(function (s) {
    rows.push(['Source ' + s.from + ' to ' + s.to + ': ' + s.label]);
    if (s.evidence) { rows.push([s.evidence]); }
  });
  (res.notes || []).forEach(function (t) { rows.push(['Note: ' + t]); });
  rows.push(['Made from the Hub on ' + new Date().toISOString().substring(0, 10) + '. Read only.']); rows.push([]);
  return rows;
}
function basisTag(res) { return res && TP_COMPANIES[res.company] && TP_COMPANIES[res.company].both_bases && res.basis_key ? '-' + res.basis_key : ''; }
function fileName(res, ext) { return TP_COMPANIES[res.company].short + '-' + TP_REPORTS[res.report].replace(/[^A-Za-z0-9]+/g, '-') + basisTag(res) + '-' + res.from + '-to-' + res.to + '.' + ext; }
async function toExcel(list, name) {
  var XLSX = await import('xlsx'); var wb = XLSX.utils.book_new();
  list.forEach(function (res) {
    var ws = XLSX.utils.aoa_to_sheet(titleRows(res).concat(res.ok && res.data ? exportRows(res.report, res.data) : [['Not available: ' + (res.error || 'see the notes above')]]));
    XLSX.utils.book_append_sheet(wb, ws, TP_REPORTS[res.report].replace(/[\\\/?*\[\]:]/g, ' ').substring(0, 31));
  });
  XLSX.writeFile(wb, name);
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function toPdf(res) {
  var rows = exportRows(res.report, res.data); var t = titleRows(res);
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(fileName(res, 'pdf')) + '</title><style>body{font-family:Arial,sans-serif;font-size:10px;color:#000;margin:18px}' +
    'h1{font-size:15px;margin:0 0 6px}p{margin:1px 0;color:#333}table{border-collapse:collapse;width:100%;margin-top:10px}td{border-bottom:1px solid #ccc;padding:2px 4px;vertical-align:top}' +
    'td.n{text-align:right;white-space:nowrap}tr.h td{font-weight:bold;background:#eee}@page{size:landscape;margin:12mm}</style></head><body><h1>' + esc(t[0][0]) + '</h1>' +
    t.slice(1).map(function (r) { return r.length ? '<p>' + esc(r[0]) + '</p>' : ''; }).join('') + '<table>' +
    rows.map(function (r, i) { return '<tr' + (i === 0 || r.length === 1 ? ' class="h"' : '') + '>' + r.map(function (c) { return '<td' + (typeof c === 'number' ? ' class="n"' : '') + (r.length === 1 ? ' colspan="9"' : '') + '>' + esc(typeof c === 'number' ? c.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : c) + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</table><script>window.onload=function(){window.print();}<\/script></body></html>';
  var w = window.open('', '_blank'); if (!w) { return false; } w.document.open(); w.document.write(html); w.document.close(); return true;
}

function Sources(props) {
  var res = props.res;
  return (
    <div style={{ margin: '10px 0', padding: '8px 10px', background: C.panel, border: '1px solid ' + C.line }}>
      <div style={{ fontSize: 12, color: C.dim, marginBottom: 4 }}>Where these numbers come from · basis: {res.basis}</div>
      {(res.segments || []).map(function (s, i) { return <div key={i} style={{ fontSize: 13, marginBottom: 4 }}><span style={block(SRC_COLOR[s.source] || C.blue)}>{s.from} → {s.to}</span>{s.label}
        {s.evidence && <div style={{ color: C.dim }}>{s.evidence}</div>}</div>; })}
      {res.as_of_source && <div style={{ fontSize: 13 }}><span style={block(SRC_COLOR[res.as_of_source])}>at {res.as_of}</span>{SOURCES[res.as_of_source]}</div>}
      {(res.notes || []).map(function (t, i) { return <div key={'n' + i} style={{ fontSize: 12, color: '#fcd34d', marginTop: 3 }}>• {t}</div>; })}
      {res.private_left_out > 0 && <div style={{ fontSize: 12, color: '#fcd34d', marginTop: 3 }}>• {res.private_left_out} lines on private bank accounts are left out for you.</div>}
      {res.after_cutover_wave_net_minor !== undefined && <div style={{ fontSize: 12, color: C.dim, marginTop: 3 }}>For comparison only (never in a total): Wave still holds {money(res.after_cutover_wave_net_minor)} net profit after 31 Oct 2026.</div>}
    </div>
  );
}

function Pnl(props) {
  var d = props.d; var src = d.sources;
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={head}>Account</th>{src.map(function (s) { return <th key={s} style={Object.assign({}, head, { textAlign: 'right' })}><span style={block(SRC_COLOR[s])}>{' '}</span>{SOURCES[s]}</th>; })}<th style={Object.assign({}, head, { textAlign: 'right' })}>Total</th></tr></thead>
      <tbody>
        {d.sections.filter(function (sec) { return sec.rows.length; }).map(function (sec) { return [
          <tr key={sec.group}><td colSpan={src.length + 2} style={Object.assign({}, cell, { fontWeight: 800, paddingTop: 12 })}>{sec.label}</td></tr>,
        ].concat(sec.rows.map(function (r) { return <tr key={sec.group + r.account}><td style={cell}>{r.account}{r.guessed && <span style={Object.assign(block(C.check), { marginLeft: 6 })}>grouped by name</span>}{r.uncategorized && <span style={Object.assign(block(C.gap), { marginLeft: 6 })}>uncategorised</span>}{r.cash_adjustment && <span style={Object.assign(block(C.blue), { marginLeft: 6 })}>cash adjustment</span>}</td>{src.map(function (s) { return <td key={s} style={num}>{r.amounts[s] ? money(r.amounts[s]) : ''}</td>; })}<td style={num}>{money(r.total_minor)}</td></tr>; }))
          .concat([<tr key={sec.group + 't'}><td style={Object.assign({}, cell, { fontWeight: 700 })}>Total {sec.label.toLowerCase()}</td>{src.map(function (s) { return <td key={s} style={Object.assign({}, num, { fontWeight: 700 })}>{money(sec.totals[s])}</td>; })}<td style={Object.assign({}, num, { fontWeight: 700 })}>{money(sec.total_minor)}</td></tr>]); })}
        <tr><td style={Object.assign({}, cell, { fontWeight: 800, fontSize: 15 })}>Net profit</td>{src.map(function (s) { return <td key={s} style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.net_by_source[s])}</td>; })}<td style={Object.assign({}, num, { fontWeight: 800, fontSize: 15 })}>{money(d.net_minor)}</td></tr>
      </tbody>
      {d.review && d.review.count > 0 && <caption style={{ captionSide: 'bottom', textAlign: 'left', color: '#fca5a5', fontSize: 13, paddingTop: 8 }}>Not categorised yet, so NOT in the totals: {d.review.count} bank lines — money in {money(d.review.money_in_minor)}, money out {money(d.review.money_out_minor)}.</caption>}
    </table>
  );
}
function Sections(props) {
  var d = props.d;
  return <div>{[['Assets', d.assets, d.assets_minor], ['Liabilities', d.liabilities, d.liabilities_minor], ['Equity', d.equity, d.equity_minor]].map(function (x) {
    return <table key={x[0]} style={{ borderCollapse: 'collapse', width: '100%', marginBottom: 12 }}><tbody>
      <tr><td colSpan={2} style={Object.assign({}, cell, { fontWeight: 800 })}>{x[0]}</td></tr>
      {(x[1] || []).map(function (r, i) { return <tr key={i}><td style={cell}>{r.account}</td><td style={num}>{money(r.amount_minor)}</td></tr>; })}
      <tr><td style={Object.assign({}, cell, { fontWeight: 700 })}>Total {x[0].toLowerCase()}</td><td style={Object.assign({}, num, { fontWeight: 700 })}>{money(x[2])}</td></tr></tbody></table>; })}
    <div style={{ color: d.balanced ? C.ok : C.gap, fontWeight: 700 }}>{d.balanced ? '✓ Assets = liabilities + equity' : '⚠ Does not balance — tell the developer'}</div></div>;
}
function Tb(props) {
  var d = props.d;
  return <div><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={head}>Account</th><th style={head}>Group</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Debit</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Credit</th></tr></thead><tbody>
    {d.rows.map(function (r, i) { return <tr key={i}><td style={cell}>{r.account}</td><td style={Object.assign({}, cell, { color: C.dim })}>{r.group}</td><td style={num}>{r.debit_minor ? money(r.debit_minor) : ''}</td><td style={num}>{r.credit_minor ? money(r.credit_minor) : ''}</td></tr>; })}
    <tr><td style={Object.assign({}, cell, { fontWeight: 800 })}>Total</td><td style={cell}></td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.debit_minor)}</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.credit_minor)}</td></tr></tbody></table>
    <div style={{ color: d.balanced ? C.ok : C.gap, fontWeight: 700, marginTop: 6 }}>{d.balanced ? '✓ Debits = credits' : '⚠ Does not balance — tell the developer'}</div></div>;
}
function Gl(props) {
  var rows = props.d.rows;
  return <div><div style={{ color: C.dim, fontSize: 13, marginBottom: 6 }}>{rows.length.toLocaleString()} lines{rows.length > GL_SHOWN ? ' — the first ' + GL_SHOWN + ' are shown here; the Excel and PDF hold every line' : ''}.</div>
    <div style={{ maxHeight: '60vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Date', 'Source', 'Account', 'Description', 'Debit', 'Credit', 'Customer / vendor', 'Reference', 'Bank account'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}</tr></thead><tbody>
      {rows.slice(0, GL_SHOWN).map(function (r, i) { return <tr key={i}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{r.date}</td><td style={cell}><span style={block(SRC_COLOR[r.source] || C.blue)}>{r.source === 'wave_ktc' || r.source === 'wave_cash' ? 'Wave' : r.source === 'clickbooks' ? 'Hub books' : r.source === 'ktc_wave_to_rtm' ? 'KTC Wave' : 'Hub bank'}</span></td><td style={cell}>{r.account}</td><td style={cell}>{r.description}</td><td style={num}>{r.debit_minor ? money(r.debit_minor) : ''}</td><td style={num}>{r.credit_minor ? money(r.credit_minor) : ''}</td><td style={cell}>{r.party}</td><td style={cell}>{r.ref}</td><td style={cell}>{r.bank}</td></tr>; })}
    </tbody></table></div></div>;
}
function AgingTable(props) {
  var a = props.a;
  if (!a && props.restricted === true) { return <div data-testid="aging-ar-restricted" style={{ background: '#fef3c7', color: '#451a03', border: '1px solid #b45309', padding: '8px 10px', fontWeight: 800, marginBottom: 12 }}>🔒 {props.title}: restricted — needs the Managerial accounting insight permission. The super admin grants it in Settings → Banking & Accounting Access.</div>; }
  if (!a) { return <div style={{ color: C.dim, marginBottom: 12 }}>{props.title}: not available.</div>; }
  return <div style={{ marginBottom: 18 }}>
    <div style={{ fontWeight: 800, margin: '6px 0' }}>{props.title} <span style={block(SRC_COLOR[a.source] || C.blue)}>{SOURCES[a.source]}</span><span style={{ color: C.dim, fontSize: 12 }}>at {a.as_of} · aged from the {a.aged_from}</span></div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>{AGING_BUCKETS.map(function (b) { return <div key={b[0]} style={{ background: C.panel, border: '1px solid ' + C.line, padding: '6px 10px' }}><div style={{ color: C.dim, fontSize: 11 }}>{b[1]}</div><div style={{ fontWeight: 800 }}>{money(a.summary.buckets[b[0]])}</div></div>; })}
      <div style={{ background: C.text, color: '#000', padding: '6px 10px' }}><div style={{ fontSize: 11 }}>Total open</div><div style={{ fontWeight: 800 }}>{money(a.summary.total_minor)}</div></div>
      {a.summary.overpaid_minor !== 0 && <div style={{ background: C.check, color: '#000', padding: '6px 10px' }}><div style={{ fontSize: 11 }}>Overpaid / credits (not in total)</div><div style={{ fontWeight: 800 }}>{money(a.summary.overpaid_minor)}</div></div>}</div>
    <div style={{ maxHeight: '40vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Number', props.party, 'Date', 'Due', 'Days', 'Open'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}</tr></thead><tbody>
      {a.items.map(function (r, i) { return <tr key={i}><td style={cell}>{r.number}</td><td style={cell}>{r.party}</td><td style={cell}>{r.date}</td><td style={cell}>{r.due || ''}</td><td style={num}>{r.days}</td><td style={Object.assign({}, num, r.open_minor < 0 ? { color: '#fcd34d' } : {})}>{money(r.open_minor)}</td></tr>; })}
    </tbody></table></div></div>;
}
function List1099(props) {
  var d = props.d;
  var [search, setSearch] = useState('');
  var [selected, setSelected] = useState(function () { return new Set(); });
  var searchTerm = search.trim().toLocaleLowerCase();
  var matches = d.rows.filter(function (row) { return row.payee.toLocaleLowerCase().includes(searchTerm); });
  var chosen = d.rows.filter(function (row) { return selected.has(row.payee); });
  function toggle(payee) {
    setSelected(function (current) {
      var next = new Set(current);
      if (next.has(payee)) { next.delete(payee); } else { next.add(payee); }
      return next;
    });
  }
  return <div><div style={{ marginBottom: 8, fontSize: 13 }}><strong>{d.rows.length}</strong> payees meet the {money(d.limit_minor)} review floor for {d.year} after known card payments are excluded.
    {' '}<strong>{d.likely}</strong> pass the preliminary payee checks. <strong>{d.purpose_review_count}</strong> need a purchase-purpose review.
    {' '}Confirm the payment method, invoice and vendor tax documentation before deciding which forms to file.</div>
    {d.rows.length > 0 && <div role="group" aria-label="Select payee companies" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '12px 0' }}>
      <input type="search" aria-label="Search payee companies" placeholder="Search payee companies" value={search} onChange={function (e) { setSearch(e.target.value); }} style={Object.assign({}, ctl, { flex: '1 1 180px', minWidth: 0, maxWidth: 320 })} />
      <button type="button" style={ctl} disabled={chosen.length === d.rows.length} title="Select every payee in this report" onClick={function () { setSelected(new Set(d.rows.map(function (row) { return row.payee; }))); }}>Select all</button>
      <button type="button" style={ctl} disabled={!chosen.length} onClick={function () { setSelected(new Set()); }}>Clear selection</button>
      <span role="status" style={{ color: C.dim, fontSize: 13 }}>{chosen.length} selected</span>
      <button type="button" style={Object.assign({}, ctl, chosen.length ? on : {})} disabled={!chosen.length} onClick={function () { props.onExport(chosen); }}>Export selected</button>
    </div>}
    <div style={{ maxHeight: '60vh', overflow: 'auto', border: '1px solid ' + C.line }}><table aria-label="1099 payees" style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Payee', 'Paid (USD)', 'Payments', 'Looks like', 'Accounts', 'Check'].map(function (h) { return <th key={h} scope="col" style={head}>{h}</th>; })}</tr></thead><tbody>
      {!matches.length && <tr><td colSpan={6} style={cell}>{searchTerm ? 'No payee companies match your search.' : 'No payees meet the review floor in the available sources.'}</td></tr>}
      {matches.map(function (r) { var color = r.entity === 'corporation' ? C.dim : r.entity === 'lawyer' ? C.gap : C.check;
        return <tr key={r.payee}><td style={Object.assign({}, cell, { fontWeight: 700 })}><label style={{ display: 'flex', alignItems: 'baseline', gap: 6, cursor: 'pointer' }}><input type="checkbox" aria-label={'Select ' + r.payee} checked={selected.has(r.payee)} onChange={function () { toggle(r.payee); }} />{r.payee}</label></td><td style={num}>{money(r.total_minor)}</td><td style={num}>{r.count}</td><td style={cell}><span style={block(color)}>{r.entity}</span>{r.entity_words}</td><td style={Object.assign({}, cell, { color: C.dim })}>{r.accounts.join(', ')}</td><td style={Object.assign({}, cell, { color: '#fcd34d' })}>{r.flags.join(' · ')}</td></tr>; })}
    </tbody></table></div></div>;
}
function Readiness(props) {
  var d = props.d; var color = { gap: C.gap, check: C.check, ok: C.ok }; var word = { gap: 'GAP', check: 'CHECK', ok: 'OK' };
  return <div><div style={{ fontSize: 15, fontWeight: 800, marginBottom: 8 }}>{d.gaps ? d.gaps + ' gaps to review for ' + d.year : d.items.some(function (item) { return item.level === 'check'; }) ? 'Review outstanding checks for ' + d.year : 'Readiness checks for ' + d.year}</div>
    {(d.archive_reconciliations || []).length > 0 && <div style={{ overflowX: 'auto', marginBottom: 12 }}>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <caption style={{ textAlign: 'left', fontWeight: 800, padding: '6px 0' }}>{ARCHIVE_RECONCILIATION_AREA}</caption>
        <thead><tr>{ARCHIVE_RECONCILIATION_COLUMNS.map(function (h) { return <th key={h} scope="col" style={head}>{h}</th>; })}</tr></thead>
        <tbody>{d.archive_reconciliations.map(function (r) {
          var completed = r.status === 'reconciled';
          return <tr key={r.account_mask + '-' + r.month}>
            <th scope="row" style={Object.assign({}, cell, { textAlign: 'left' })}>••{r.account_mask}</th><td style={cell}>{r.month}</td>
            <td style={cell}><span style={block(completed ? C.ok : C.check)}>{completed && <span aria-hidden="true">✓ </span>}{ARCHIVE_RECONCILIATION_STATUS[r.status]}</span></td>
            <td style={num}>{r.matched_count === null ? '—' : r.matched_count}</td><td style={num}>{r.difference_cents === null ? '—' : money(r.difference_cents)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {d.items.map(function (it, i) { return <div key={i} style={{ display: 'flex', gap: 8, padding: '6px 0', borderBottom: '1px solid ' + C.line, fontSize: 13 }}><span style={Object.assign(block(color[it.level]), { minWidth: 52, textAlign: 'center' })}>{word[it.level]}</span><span style={{ color: C.dim, minWidth: 150 }}>{it.area}</span><span>{it.text}</span></div>; })}</div>;
}

export default function TaxPackPage() {
  var [signedIn, setSignedIn] = useState(null);
  var [company, setCompany] = useState('ktc');
  var [year, setYear] = useState('2025');
  var [kind, setKind] = useState('year');
  var [part, setPart] = useState('1');
  var [cFrom, setCFrom] = useState('2025-01-01');
  var [cTo, setCTo] = useState('2025-12-31');
  var [report, setReport] = useState('readiness');
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState('');
  var [allowed, setAllowed] = useState(null); // companies switched on for this person (null = still asking the server)
  var [acct, setAcct] = useState(null); // accountant access per company (reports / bank / categories / categories_edit)
  var [tab, setTab] = useState('reports');
  var [histBooks, setHistBooks] = useState(null); // the archived books the server opens for this person
  var [basis, setBasis] = useState('cash'); // KTC only; cash is what the taxes are filed on
  var readNumber = useRef(0);
  useEffect(function () { supabase.auth.getSession().then(function (s) { setSignedIn(!!(s && s.data && s.data.session)); }); }, []);
  useEffect(function () {
    if (signedIn !== true) { return; }
    archiveScope().then(setHistBooks);
    accountantCall({ action: 'scope' }).then(function (a) {
      var sc = a && a.ok ? a : null; setAcct(sc || { companies: {} });
      // no Reports company switched on (and the scope was read): the Tax pack itself is not asked, the first open tab is shown
      if (sc && !companiesFor(sc, 'reports').length) { setAllowed([]); var first = ACCT_TABS.filter(function (t) { return t[0] !== 'reports' && companiesFor(sc, t[0]).length; })[0]; if (first) { setTab(first[0]); } return null; }
      return fetchScope().then(function (j) {
        if (j && j.ok && Array.isArray(j.companies)) { var list = j.companies.filter(function (k) { return !!TP_COMPANIES[k]; }); setAllowed(list); if (list.length && list.indexOf(company) < 0) { setCompany(list[0]); } }
        else { setAllowed([]); setErr((j && j.error) || 'Could not check which companies are open to you.'); }
      });
    });
  }, [signedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  var mayOpen = !!(allowed && allowed.indexOf(company) >= 0);
  var period = periodOf(year, kind, part, cFrom, cTo, company);
  // RTM's tax year is 1 Nov – 31 Oct: the year buttons, quarters and months follow the company chosen
  function clearReport() { readNumber.current++; setRes(null); setErr(''); if (busy === 'Reading…') { setBusy(''); } }
  function pickYear(c, y) { var p = yearPeriod(c, y); clearReport(); setYear(y); setCFrom(p.from); setCTo(p.to); }
  function pickCompany(k) { setCompany(k); var ys = yearsFor(k); pickYear(k, ys.indexOf(year) >= 0 ? year : ys[0]); }

  var bothBases = TP_COMPANIES[company] && TP_COMPANIES[company].both_bases === true;
  function pickBasis(b) { setBasis(b); if (res && res.company === company) { show(res.report, b); } }
  function show(rep, b) {
    var r = rep || report; setReport(r); var useBasis = b || basis;
    if (r !== 'list_1099' && !period) { setErr('Choose a valid period.'); return; }
    var currentRead = ++readNumber.current;
    var dates = r === 'list_1099' ? { from: year + '-01-01', to: year + '-12-31' } : period;
    setBusy('Reading…'); setErr(''); setRes(null);
    fetchReport(company, r, dates, useBasis).then(function (j) {
      if (currentRead !== readNumber.current) { return; }
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'Could not load.'); }
      setBusy('');
    });
  }
  function wholeYear() {
    var p = periodOf(year, 'year', null, null, null, company); var list = []; var i = 0;
    setErr(''); setBusy('Building the whole-year workbook…');
    function next() {
      if (i >= REPORT_KEYS.length) { return toExcel(list, TP_COMPANIES[company].short + (bothBases ? '-' + basis : '') + '-Tax-pack-' + yearName(company, year) + '.xlsx').catch(function () { setErr('The Excel file could not be made.'); }).then(function () { setBusy(''); }); }
      var k = REPORT_KEYS[i++]; setBusy('Building the whole-year workbook… ' + TP_REPORTS[k]);
      var dates = k === 'list_1099' ? { from: year + '-01-01', to: year + '-12-31' } : p;
      return fetchReport(company, k, dates, basis).then(function (j) { list.push(j && j.ok ? j : { ok: false, company: company, report: k, from: dates.from, to: dates.to, basis: TP_COMPANIES[company].basis, error: (j && j.error) || 'not available' }); return next(); });
    }
    next();
  }

  if (signedIn === false) { return <div style={{ background: C.bg, minHeight: '100vh', color: C.text, padding: 24, fontFamily: 'system-ui, sans-serif' }}>Sign in first: <a href="/" style={{ color: '#60a5fa' }}>open the Hub sign-in</a>, then come back to /tax-pack.</div>; }
  return (
    <div style={{ background: C.bg, minHeight: '100vh', color: C.text, fontFamily: 'system-ui, sans-serif', padding: '18px 22px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>Tax pack</h1>
        <span style={{ color: C.dim, fontSize: 13 }}>Everything the accountants need for the 2025 and 2026 returns, straight from the Hub. Reports are read only.</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 14 }}>
          <a href="/" style={{ color: '#60a5fa', fontSize: 13 }}>← Back to the Hub</a>
          <button type="button" onClick={function () { supabase.auth.signOut().then(function () { window.location.href = '/'; }); }} style={Object.assign({}, ctl, { padding: '2px 8px' })}>Sign out</button>
        </span>
      </div>

      <div style={{ display: 'flex', gap: 6, margin: '14px 0 4px', flexWrap: 'wrap' }}>
        {ACCT_TABS.filter(function (t) { return t[0] === 'reports' ? (allowed === null || allowed.length > 0) : t[0] === 'statements' ? (!!allowed?.length || companiesFor(acct, 'statements').length > 0) : t[0] === 'history' ? !!(histBooks && histBooks.length) : companiesFor(acct, t[0]).length > 0; }).map(function (t) { return <button key={t[0]} type="button" onClick={function () { setTab(t[0]); }} style={Object.assign({}, ctl, { fontSize: 14, padding: '7px 14px' }, tab === t[0] ? on : {})}>{t[1]}</button>; })}
      </div>
      {tab === 'statements' && (!!allowed?.length || companiesFor(acct, 'statements').length > 0) && <BankStatementsPortal />}
      {tab === 'bank' && <AccountantBank companies={companiesFor(acct, 'bank')} scope={acct && acct.companies} windowFrom={acct && acct.window_from} />}
      {tab === 'categories' && <AccountantCategories companies={companiesFor(acct, 'categories')} />}
      {tab === 'history' && histBooks && histBooks.length > 0 && <div style={{ marginTop: 12, color: '#111' }}><KtcWaveArchivePanel picker books={histBooks} /></div>}
      {tab === 'reports' && <>
      <div style={{ display: 'flex', gap: 6, margin: '14px 0 8px', flexWrap: 'wrap', alignItems: 'center' }}>
        {allowed === null && <span style={{ color: C.dim, fontSize: 12 }}>Checking your companies…</span>}
        {(allowed || []).map(function (k) { return <button key={k} type="button" onClick={function () { pickCompany(k); }} style={Object.assign({}, ctl, company === k ? on : {})}>{TP_COMPANIES[k].short}</button>; })}
        <span style={{ width: 14 }} />
        {yearsFor(company).map(function (y) { var yp = yearPeriod(company, y); return <button key={y} type="button" title={yp.from + ' → ' + yp.to} onClick={function () { pickYear(company, y); }} style={Object.assign({}, ctl, year === y ? on : {})}>{yearName(company, y)}</button>; })}
        {fiscalEnd(company) < 12 && <span style={{ color: C.dim, fontSize: 12 }}>tax year 1 Nov – 31 Oct</span>}
        <span style={{ width: 14 }} />
        <select style={ctl} value={kind} onChange={function (e) { setKind(e.target.value); setPart('1'); clearReport(); }} aria-label="Period">
          <option value="year">Whole year</option><option value="quarter">Quarter</option><option value="month">Month</option><option value="custom">Custom dates</option>
        </select>
        {kind === 'quarter' && <select style={ctl} value={part} onChange={function (e) { setPart(e.target.value); clearReport(); }} aria-label="Quarter">{['1', '2', '3', '4'].map(function (q) { return <option key={q} value={q}>Q{q}</option>; })}</select>}
        {kind === 'month' && <select style={ctl} value={part} onChange={function (e) { setPart(e.target.value); clearReport(); }} aria-label="Month">{monthNames(company).map(function (m, i) { return <option key={m} value={String(i + 1)}>{m}</option>; })}</select>}
        {kind === 'custom' && <><input type="date" style={ctl} value={cFrom} onChange={function (e) { setCFrom(e.target.value); clearReport(); }} aria-label="From" /><input type="date" style={ctl} value={cTo} onChange={function (e) { setCTo(e.target.value); clearReport(); }} aria-label="To" /></>}
        <span style={{ color: C.dim, fontSize: 12 }}>{period ? period.from + ' → ' + period.to : 'invalid period'}</span>
      </div>

      <div style={{ display: 'flex', gap: 6, margin: '0 0 10px', flexWrap: 'wrap', alignItems: 'center' }}>
        {REPORT_KEYS.map(function (k) { return <button key={k} type="button" disabled={!!busy || !mayOpen} onClick={function () { show(k); }} style={Object.assign({}, ctl, report === k && res ? on : {}, k === 'readiness' ? { borderColor: C.gap } : {})}>{TP_REPORTS[k]}</button>; })}
        <span style={{ width: 14 }} />
        <button type="button" disabled={!!busy || !mayOpen} onClick={wholeYear} style={Object.assign({}, ctl, { borderColor: C.ok })}>Whole {yearName(company, year)} → one Excel</button>
        {bothBases && <span role="group" aria-label="Basis" style={{ display: 'inline-flex', gap: 0, marginLeft: 14, alignItems: 'center' }}>
          <span style={{ color: C.dim, fontSize: 12, marginRight: 6 }}>Basis</span>
          {['cash', 'accrual'].map(function (b) { return <button key={b} type="button" aria-pressed={basis === b} disabled={!!busy} onClick={function () { pickBasis(b); }} style={Object.assign({}, ctl, { padding: '6px 14px' }, basis === b ? on : {})}>{TP_BASES[b]}{b === 'cash' ? ' (taxes)' : ''}</button>; })}
        </span>}
      </div>
      {mayOpen && <div style={{ color: C.dim, fontSize: 12, marginBottom: 8 }}>{TP_COMPANIES[company].label} · balance sheet, trial balance and aging are at the last day of the period.</div>}

      {busy && <div style={{ color: C.dim }}>{busy}</div>}
      {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 12, fontWeight: 600 }}>{err}</div>}
      {res && mayOpen && res.company === company && <div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <h2 style={{ fontSize: 18, margin: 0 }}>{TP_REPORTS[res.report]} — {TP_COMPANIES[res.company].short}, {res.from} to {res.to}{TP_COMPANIES[res.company].both_bases && res.basis_key ? ' · ' + TP_BASES[res.basis_key] + ' basis' : ''}</h2>
          {res.data && <button type="button" style={ctl} onClick={function () { toExcel([res], fileName(res, 'xlsx')).catch(function () { setErr('The Excel file could not be made.'); }); }}>⬇ Excel</button>}
          {res.data && <button type="button" style={ctl} onClick={function () { if (!toPdf(res)) { setErr('Allow pop-ups for the Hub to make the PDF (it opens the print window: choose "Save as PDF").'); } }}>⬇ PDF</button>}
        </div>
        <Sources res={res} />
        {!res.data && <div style={{ color: '#fcd34d' }}>Not available for this company and date — see the notes above.</div>}
        {res.data && res.report === 'profit_loss' && <Pnl d={res.data} />}
        {res.data && res.report === 'balance_sheet' && <Sections d={res.data} />}
        {res.data && res.report === 'trial_balance' && <Tb d={res.data} />}
        {res.data && res.report === 'general_ledger' && <Gl d={res.data} />}
        {res.data && res.report === 'aging' && <div><AgingTable title="Customers who owe us (AR)" party="Customer" a={res.data.ar} restricted={res.data.ar_restricted === true} /><AgingTable title="Vendors we owe (AP)" party="Vendor" a={res.data.ap} /></div>}
        {res.data && res.report === 'list_1099' && <List1099 key={company + '-' + res.data.year} d={res.data} onExport={function (rows) {
          var filtered = Object.assign({}, res, { selected_payees: rows.length, available_payees: res.data.rows.length, data: Object.assign({}, res.data, { rows: rows }) });
          toExcel([filtered], fileName(filtered, 'xlsx').replace('.xlsx', '-selected.xlsx')).catch(function () { setErr('The selected payee workbook could not be made.'); });
        }} />}
        {res.data && res.report === 'readiness' && <Readiness d={res.data} />}
      </div>}
      {!res && !busy && !err && <div style={{ color: C.dim, marginTop: 20 }}>Pick a company, a year and a report. Start with the <strong>Readiness check</strong> — it lists every gap to close before filing.</div>}
      </>}
    </div>
  );
}
