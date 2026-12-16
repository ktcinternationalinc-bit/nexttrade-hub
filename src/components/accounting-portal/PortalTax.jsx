'use client';
// Accounting portal — Taxes. The 1099 list (the whole calendar year: $600 floor for 2025, $2,000 for payments made from 2026, due
// dates moved off weekends) and Payroll: the saved payroll reports and tax forms (941, 940, W-2 / W-3, Texas copies) from the archived
// books. Intuit QuickBooks Payroll files the 941s — said plainly. Payroll is for the super admin, the accountants and anyone with
// "Tax pack: payroll" (the Tax pack route refuses everyone else, file by file).
import React, { useEffect, useState } from 'react';
import { TP_COMPANIES } from '../../lib/tax-pack-reports';
import { THEME, cell, num, head, headNum, ctl, on, panel, block, money } from './portal-theme';
import { Sources } from './PortalReports';
import { reportName } from './portal-export';

var C = THEME;
function size(b) { var n = Number(b || 0); return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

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
  return <div><div style={{ marginBottom: 8, fontSize: 14, lineHeight: 1.5 }}><strong>{d.rows.length}</strong> payees meet the {money(d.limit_minor)} review floor for {d.year} after known card payments are excluded (the floor is $600 for 2025 and $2,000 for payments made from 2026).
    {' '}Forms for {d.year} are due <strong>{d.due}</strong>.{d.late && <strong style={{ color: '#f87171' }}> That date has passed: these forms are late. File them with the accountant now.</strong>}
    {' '}<strong>{d.likely}</strong> pass the preliminary payee checks. <strong>{d.purpose_review_count}</strong> need a purchase-purpose review.{d.payment_review_count > 0 && <span> <strong>{d.payment_review_count}</strong> have amounts with no bank or card payment found.</span>}
    {' '}Confirm the payment method, invoice and vendor tax documentation before deciding which forms to file.</div>
    {d.rows.length > 0 && <div role="group" aria-label="Select payee companies" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '12px 0' }}>
      <input type="search" aria-label="Search payee companies" placeholder="Search payee companies" value={search} onChange={function (e) { setSearch(e.target.value); }} style={Object.assign({}, ctl, { flex: '1 1 180px', minWidth: 0, maxWidth: 320, cursor: 'text' })} />
      <button type="button" style={ctl} disabled={chosen.length === d.rows.length} title="Select every payee in this report" onClick={function () { setSelected(new Set(d.rows.map(function (row) { return row.payee; }))); }}>Select all</button>
      <button type="button" style={ctl} disabled={!chosen.length} onClick={function () { setSelected(new Set()); }}>Clear selection</button>
      <span role="status" style={{ color: C.dim, fontSize: 13 }}>{chosen.length} selected</span>
      <button type="button" style={Object.assign({}, ctl, chosen.length ? on : {})} disabled={!chosen.length} onClick={function () { props.onExport(chosen); }}>Export selected</button>
    </div>}
    <div style={{ maxHeight: '60vh', overflow: 'auto', border: '1px solid ' + C.line }}><table aria-label="1099 payees" style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th scope="col" style={head}>Payee</th><th scope="col" style={headNum}>Paid (USD)</th><th scope="col" style={headNum}>Confirmed payments</th>{['Looks like', 'Accounts', 'Check'].map(function (h) { return <th key={h} scope="col" style={head}>{h}</th>; })}</tr></thead><tbody>
      {!matches.length && <tr><td colSpan={6} style={cell}>{searchTerm ? 'No payee companies match your search.' : 'No payees meet the review floor in the available sources.'}</td></tr>}
      {matches.map(function (r) { var color = r.entity === 'corporation' ? '#525252' : r.entity === 'lawyer' ? C.gap : C.check;
        return <tr key={r.payee}><td style={Object.assign({}, cell, { fontWeight: 700 })}><label style={{ display: 'flex', alignItems: 'baseline', gap: 6, cursor: 'pointer' }}><input type="checkbox" aria-label={'Select ' + r.payee} checked={selected.has(r.payee)} onChange={function () { toggle(r.payee); }} />{r.payee}</label></td><td style={num}>{money(r.total_minor - (r.unconfirmed_minor || 0))}{r.unconfirmed_minor > 0 && <div style={{ color: C.check, fontSize: 12, fontWeight: 400 }}>+ {money(r.unconfirmed_minor)} no payment found</div>}</td><td style={num}>{r.count - (r.unconfirmed_count || 0)}{r.unconfirmed_count > 0 && <div style={{ color: C.check, fontSize: 12, fontWeight: 400 }}>+ {r.unconfirmed_count} not confirmed</div>}</td><td style={cell}><span style={block(color)}>{r.entity}</span>{r.entity_words}</td><td style={Object.assign({}, cell, { color: C.dim })}>{r.accounts.join(', ')}</td><td style={Object.assign({}, cell, { color: '#fcd34d' })}>{r.flags.join(' · ')}</td></tr>; })}
    </tbody></table></div></div>;
}

// props: res (the list_1099 answer), ctx { onExcel, onPdf, onExcelList }
export function Tax1099(props) {
  var res = props.res; var ctx = props.ctx;
  return <div>
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <h2 style={{ fontSize: 20, margin: 0 }}>{reportName(res)} — {res.year}</h2>
      <span style={{ color: C.dim, fontSize: 14 }}>{TP_COMPANIES[res.company].short} · the whole calendar year {res.from} to {res.to}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
        {res.data && <button type="button" style={ctl} onClick={function () { ctx.onExcel(res); }}>Download Excel</button>}
        {res.data && <button type="button" style={ctl} onClick={function () { ctx.onPdf(res); }}>Download PDF</button>}
      </span>
    </div>
    <div style={{ color: C.dim, fontSize: 14, marginTop: 4 }}>Payees paid enough in the calendar year to need a 1099 review — from the bank and ledger lines of the year (payroll never; card payments left out).</div>
    <Sources res={res} />
    {!res.data && <div style={{ color: '#fcd34d' }}>Not available for this company and year — see the notes above.</div>}
    {res.data && <List1099 key={res.company + '-' + res.data.year} d={res.data} onExport={function (rows) {
      var filtered = Object.assign({}, res, { selected_payees: rows.length, available_payees: res.data.rows.length, data: Object.assign({}, res.data, { rows: rows }) });
      ctx.onExcel(filtered, '-selected');
    }} />}
  </div>;
}

// props: company, period, ask(report, extra, period) → Promise, theme
export function Payroll(props) {
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState('');
  useEffect(function () {
    var live = true; setRes(null); setErr('');
    props.ask('payroll', null, props.period).then(function (j) { if (!live) { return; } if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'The payroll files could not be read.'); } });
    return function () { live = false; };
  }, [props.company, props.period.from, props.period.to, props.refreshVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  function openFile(f) {
    setBusy(f.sha256); setErr('');
    props.ask('payroll_file', { book: f.book, sha256: f.sha256 }, props.period, true).then(function (j) {
      setBusy('');
      if (!(j && j.ok && j.data)) { setErr((j && j.error) || 'The file could not be opened.'); return; }
      var raw = atob(j.data.base64); var arr = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) { arr[i] = raw.charCodeAt(i); }
      var url = URL.createObjectURL(new Blob([arr], { type: j.data.content_type }));
      var a = document.createElement('a'); a.href = url; a.download = j.data.file_name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    });
  }
  var d = res && res.data; var groups = {};
  if (d) { d.files.forEach(function (f) { (groups[f.form] = groups[f.form] || []).push(f); }); }
  return <div>
    <h2 style={{ fontSize: 20, margin: 0 }}>Payroll — {TP_COMPANIES[props.company].short}</h2>
    <div style={{ color: C.dim, fontSize: 14, marginTop: 4 }}>The payroll reports and tax forms kept in the Hub: Form 941 (quarterly), Form 940 (annual unemployment), W-2 / W-3 and the Texas copies.</div>
    <div style={Object.assign({}, panel, { margin: '12px 0', borderLeft: '4px solid ' + C.blue, fontSize: 14 })}><strong>Who files:</strong> {d ? d.filer : 'Intuit QuickBooks Payroll files the federal 941 returns for the payroll it runs.'}</div>
    {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 12, fontWeight: 600 }}>{err}</div>}
    {!res && !err && <div style={{ color: C.dim }}>Reading the saved payroll files…</div>}
    {res && (res.notes || []).map(function (t, i) { return <div key={i} style={{ fontSize: 14, color: '#fcd34d', marginBottom: 4 }}>• {t}</div>; })}
    {d && (d.groups || []).filter(function (g) { return groups[g]; }).map(function (g) {
      return <div key={g} style={{ marginTop: 14 }}><div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>{g} <span style={{ color: C.dim, fontWeight: 400, fontSize: 13 }}>· {groups[g].length} file{groups[g].length === 1 ? '' : 's'}</span></div>
        <table style={{ borderCollapse: 'collapse', width: '100%' }}><tbody>
          {groups[g].map(function (f) { return <tr key={f.book + f.sha256}><td style={cell}>{f.file_name}<div style={{ color: C.dim, fontSize: 12 }}>{f.book === 'nextrade_qbo' ? 'Nextrade — QuickBooks' : f.book === 'nextrade' ? 'Nextrade — Wave' : f.book === 'rtm' ? 'RTM — Wave' : 'KTC — Wave'}{f.folder ? ' · ' + f.folder : ''}</div></td><td style={Object.assign({}, num, { color: C.dim })}>{size(f.byte_size)}</td><td style={Object.assign({}, cell, { width: 110, textAlign: 'right' })}><button type="button" style={ctl} disabled={!!busy} onClick={function () { openFile(f); }}>{busy === f.sha256 ? 'Opening…' : 'Download'}</button></td></tr>; })}
        </tbody></table></div>;
    })}
  </div>;
}
