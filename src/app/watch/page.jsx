'use client';
// Super-admin watch (Max, 4 Dec 2026) — the special link: /watch
// 1. Flagged bills (3rd audit): every bill the Hub / AI flagged at ANY time (price check at import or now, duplicate warning,
//    reader trouble, dispute, cleared resolution) with what was paid — filter to "paid" and look back in hindsight.
// 2. Out of normal: invoices and bills that do not look like that customer's / vendor's usual, overpaid, different bank details, …
// Read only. The server refuses anyone but the super admin.
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { hubFetch } from '../../lib/hub-fetch';
import { FLAG_KINDS } from '../../lib/super-admin-watch';
import { VALIDATION_FILTERS, passesValidation, sortWatchBills, nextSort } from '../../lib/watch-bill-view'; // AEI

var C = { bg: '#000', panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', high: '#dc2626', medium: '#ea580c', low: '#ca8a04', ok: '#16a34a', blue: '#2563eb' };
var cell = { padding: '6px 8px', borderBottom: '1px solid ' + C.line, verticalAlign: 'top', fontSize: 13 };
var head = Object.assign({}, cell, { color: C.dim, fontWeight: 700, textAlign: 'left', position: 'sticky', top: 0, background: C.panel, fontSize: 12 });
var ctl = { background: '#111', color: C.text, border: '1px solid ' + C.line, padding: '6px 8px', fontSize: 13, borderRadius: 0 };
function money(x) { var n = Number(x) || 0; return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function block(color) { return { display: 'inline-block', background: color, color: '#fff', padding: '1px 6px', fontSize: 11, fontWeight: 700, marginRight: 4, marginBottom: 2 }; }
var KIND_COLOR = { agreed_reduction: '#0d9488', price_at_import: C.high, price_now: C.high, price_resolved: C.medium, price_resolution_cleared: C.medium, duplicate_warning: C.blue, duplicate_dismissed: C.blue, reader_problem: '#7c3aed', disputed: C.low, validation_reopened: C.low, order_override: C.high }; // AEF
var PAY_WORD = { paid: 'Paid', part_paid: 'Part paid', unpaid: 'Unpaid' };

function csvCell(v) { var s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
function downloadCsv(name, rows) {
  var text = rows.map(function (r) { return r.map(csvCell).join(','); }).join('\n');
  var url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  var a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

export default function WatchPage() {
  var [signedIn, setSignedIn] = useState(null);
  var [data, setData] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState(false);
  var [tab, setTab] = useState('bills');
  // bills filters — default = the 3rd audit: flagged at any time AND paid
  var [payF, setPayF] = useState('any_paid');
  var [kindF, setKindF] = useState('price_any');
  var [q, setQ] = useState('');
  var [from, setFrom] = useState('');
  var [valF, setValF] = useState('validated'); // AEI (Max 7 Dec) — validated bills first: the ones someone signed off despite a flag
  var [sortBy, setSortBy] = useState(null);
  var [open, setOpen] = useState({});
  // findings filters
  var [sevF, setSevF] = useState('');
  var [areaF, setAreaF] = useState('');
  var [fq, setFq] = useState('');

  function load() {
    setBusy(true); setErr('');
    hubFetch('/api/super-admin/watch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load' }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The answer was not readable (' + r.status + ').' }; }); })
      .then(function (j) { if (j && j.ok) { setData(j); } else { setErr((j && j.error) || 'Could not load.'); } })
      .catch(function (e) { setErr('Could not reach the Hub: ' + ((e && e.message) || 'network')); })
      .then(function () { setBusy(false); });
  }
  useEffect(function () {
    supabase.auth.getSession().then(function (s) { var ok = !!(s && s.data && s.data.session); setSignedIn(ok); if (ok) { load(); } });
  }, []);

  var bills = useMemo(function () {
    var rows = (data && data.flagged_bills) || []; var qq = q.trim().toLowerCase();
    return rows.filter(function (b) {
      if (payF === 'any_paid' && b.pay_state === 'unpaid') { return false; }
      if (payF && payF !== 'any_paid' && payF !== 'all' && b.pay_state !== payF) { return false; }
      if (kindF === 'price_any' && !b.price_flag_ever) { return false; }
      if (kindF && kindF !== 'price_any' && kindF !== 'all' && b.kinds.indexOf(kindF) < 0) { return false; }
      if (!passesValidation(b, valF)) { return false; }
      if (from && (b.last_paid || b.bill_date || '') < from) { return false; }
      if (qq && (b.vendor + ' ' + b.bill_number + ' ' + b.release_number + ' ' + b.category).toLowerCase().indexOf(qq) < 0) { return false; }
      return true;
    });
  }, [data, payF, kindF, q, from, valF]);
  var shownBills = useMemo(function () { return sortWatchBills(bills, sortBy); }, [bills, sortBy]);
  function sortHead(col, label, right) {
    var on = sortBy && sortBy.col === col;
    return <th style={Object.assign({}, head, { cursor: 'pointer', userSelect: 'none' }, right ? { textAlign: 'right' } : {}, on ? { color: C.text } : {})} title="Click to sort; click again to flip" onClick={function () { setSortBy(function (s) { return nextSort(s, col); }); }}>{label}{on ? (sortBy.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>;
  }
  var findings = useMemo(function () {
    var rows = (data && data.findings) || []; var qq = fq.trim().toLowerCase();
    return rows.filter(function (f) {
      if (sevF && f.severity !== sevF) { return false; }
      if (areaF && f.area !== areaF) { return false; }
      if (qq && (f.who + ' ' + f.ref + ' ' + f.title + ' ' + f.detail).toLowerCase().indexOf(qq) < 0) { return false; }
      return true;
    });
  }, [data, sevF, areaF, fq]);
  var sev = { high: 0, medium: 0, low: 0 }; ((data && data.findings) || []).forEach(function (f) { sev[f.severity] = (sev[f.severity] || 0) + 1; });

  if (signedIn === false) {
    return <div style={{ padding: 40, color: C.text, fontFamily: 'system-ui' }}>Sign in first: <a href="/login" style={{ color: '#60a5fa' }}>open the Hub sign-in</a>, then come back to this link.</div>;
  }
  return (
    <div style={{ background: C.bg, minHeight: '100vh', color: C.text, fontFamily: 'system-ui, sans-serif', padding: '18px 22px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 16, flexWrap: 'wrap' }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>Claude's watch — super admin</h1>
        <span style={{ color: C.dim, fontSize: 13 }}>Read only. Things worth a second look — a finding is a question, not a verdict.</span>
        <a href="/" style={{ color: '#60a5fa', fontSize: 13, marginLeft: 'auto' }}>← Back to the Hub</a>
      </div>
      <div style={{ display: 'flex', gap: 8, margin: '14px 0', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" onClick={function () { setTab('bills'); }} style={Object.assign({}, ctl, tab === 'bills' ? { background: C.text, color: '#000', fontWeight: 700 } : {})}>Flagged bills — 3rd audit{data ? ' (' + (data.flagged_bills || []).length + ')' : ''}</button>
        <button type="button" onClick={function () { setTab('odd'); }} style={Object.assign({}, ctl, tab === 'odd' ? { background: C.text, color: '#000', fontWeight: 700 } : {})}>Out of normal{data ? ' (' + (data.findings || []).length + ')' : ''}</button>
        <button type="button" onClick={load} disabled={busy} style={ctl}>{busy ? 'Loading…' : '↻ Refresh'}</button>
        {data && <span style={{ color: C.dim, fontSize: 12 }}>Checked {new Date(data.generated_at).toLocaleString()} · {data.counts.bills} bills · {data.counts.invoices} US invoices · {data.counts.egypt_invoices} Egypt invoices</span>}
      </div>
      {err && <div style={{ background: C.high, color: '#fff', padding: '8px 12px', marginBottom: 12, fontWeight: 600 }}>{err}</div>}
      {!data && !err && <div style={{ color: C.dim }}>Loading…</div>}

      {data && tab === 'bills' && <div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <select style={ctl} value={payF} onChange={function (e) { setPayF(e.target.value); }} aria-label="Payment">
            <option value="any_paid">Paid or part paid</option><option value="paid">Fully paid</option><option value="part_paid">Part paid</option><option value="unpaid">Not paid yet</option><option value="all">Any payment state</option>
          </select>
          <select style={ctl} value={kindF} onChange={function (e) { setKindF(e.target.value); }} aria-label="Flag">
            <option value="price_any">Price check flag (at any time)</option><option value="all">Any AI / Hub flag</option>
            {Object.keys(FLAG_KINDS).map(function (k) { return <option key={k} value={k}>{FLAG_KINDS[k]}</option>; })}
          </select>
          <select style={ctl} value={valF} onChange={function (e) { setValF(e.target.value); }} aria-label="Validation">
            {Object.keys(VALIDATION_FILTERS).map(function (k) { return <option key={k} value={k}>{VALIDATION_FILTERS[k]}</option>; })}
          </select>
          {sortBy && <button type="button" style={ctl} onClick={function () { setSortBy(null); }}>Clear sort</button>}
          <input style={ctl} type="date" value={from} onChange={function (e) { setFrom(e.target.value); }} aria-label="Paid or dated from" title="Paid (or bill dated) on or after" />
          <input style={Object.assign({}, ctl, { minWidth: 220 })} placeholder="Vendor, bill #, release #, category" value={q} onChange={function (e) { setQ(e.target.value); }} />
          <button type="button" style={ctl} onClick={function () {
            downloadCsv('flagged-bills.csv', [['Vendor', 'Bill #', 'Bill date', 'Release #', 'Total', 'Paid', 'Last paid', 'Payment', 'Validated by', 'Flags']].concat(shownBills.map(function (b) {
              return [b.vendor, b.bill_number, b.bill_date, b.release_number, b.total, b.paid, b.last_paid, PAY_WORD[b.pay_state], b.validated_by_name, b.flags.map(function (f) { return FLAG_KINDS[f.kind] + (f.detail ? ': ' + f.detail : ''); }).join(' | ')];
            })));
          }}>Download CSV</button>
        </div>
        <div style={{ color: C.dim, fontSize: 13, marginBottom: 8 }}>{bills.length} bill{bills.length === 1 ? '' : 's'} · total {money(bills.reduce(function (s, b) { return s + b.total; }, 0))} · paid {money(bills.reduce(function (s, b) { return s + b.paid; }, 0))}. Click a column name to sort. Click a row to see every flag, the person's resolution and who validated it.</div>
        <div style={{ overflow: 'auto', maxHeight: '72vh', border: '1px solid ' + C.line }}>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr>{sortHead('vendor', 'Vendor')}{sortHead('bill_number', 'Bill #')}{sortHead('bill_date', 'Bill date')}{sortHead('total', 'Total', true)}{sortHead('paid', 'Paid', true)}{sortHead('last_paid', 'Last paid')}{sortHead('validated_by', 'Validated by')}{sortHead('flags', 'Flags')}</tr></thead>
            <tbody>{shownBills.map(function (b) {
              var isOpen = !!open[b.id];
              return [<tr key={b.id} onClick={function () { setOpen(function (o) { var n = Object.assign({}, o); n[b.id] = !o[b.id]; return n; }); }} style={{ cursor: 'pointer', background: isOpen ? '#141414' : 'transparent' }}>
                <td style={cell}>{b.vendor}{b.release_number ? <div style={{ color: C.dim, fontSize: 11 }}>Release {b.release_number}</div> : null}</td>
                <td style={cell}>{b.bill_number || '—'}</td><td style={cell}>{b.bill_date}</td>
                <td style={Object.assign({}, cell, { textAlign: 'right' })}>{money(b.total)}</td>
                <td style={Object.assign({}, cell, { textAlign: 'right' })}><span style={block(b.pay_state === 'paid' ? C.ok : b.pay_state === 'part_paid' ? C.low : '#525252')}>{PAY_WORD[b.pay_state]}</span> {money(b.paid)}</td>
                <td style={cell}>{b.last_paid || '—'}</td>
                <td style={cell}>{b.validated_by_name || (b.validation_status === 'validated' ? '(unknown)' : '— not validated')}</td>
                <td style={cell}>{b.kinds.map(function (k) { return <span key={k} style={block(KIND_COLOR[k] || '#525252')}>{FLAG_KINDS[k] || k}</span>; })}</td>
              </tr>, isOpen ? <tr key={b.id + '-d'}><td colSpan={8} style={Object.assign({}, cell, { background: '#141414' })}>
                {b.flags.map(function (f, i) {
                  return <div key={i} style={{ marginBottom: 6 }}><span style={block(KIND_COLOR[f.kind] || '#525252')}>{FLAG_KINDS[f.kind] || f.kind}</span>
                    <span style={{ color: C.dim, fontSize: 12 }}>{f.at ? new Date(f.at).toLocaleString() : ''}{f.by_name ? ' · ' + f.by_name : ''}</span>
                    {f.detail ? <div style={{ marginLeft: 4, marginTop: 2, whiteSpace: 'pre-wrap' }}>{f.detail}</div> : null}</div>;
                })}
                {b.validated_at ? <div style={{ color: C.dim, fontSize: 12 }}>Validated {new Date(b.validated_at).toLocaleString()}{b.validated_by_name ? ' by ' + b.validated_by_name : ''}. Category: {b.category || '—'}</div> : null}
              </td></tr> : null];
            })}</tbody>
          </table>
          {!bills.length && <div style={{ padding: 16, color: C.dim }}>No bill matches these filters.</div>}
        </div>
      </div>}

      {data && tab === 'odd' && <div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
          <span style={block(C.high)}>High {sev.high}</span><span style={block(C.medium)}>Medium {sev.medium}</span><span style={block(C.low)}>Low {sev.low}</span>
          <select style={ctl} value={sevF} onChange={function (e) { setSevF(e.target.value); }} aria-label="Severity"><option value="">Every level</option><option value="high">High only</option><option value="medium">Medium only</option><option value="low">Low only</option></select>
          <select style={ctl} value={areaF} onChange={function (e) { setAreaF(e.target.value); }} aria-label="Area"><option value="">Bills + invoices</option><option value="invoice">US invoices</option><option value="egypt_invoice">Egypt invoices</option><option value="bill">Bills</option></select>
          <input style={Object.assign({}, ctl, { minWidth: 220 })} placeholder="Customer, vendor, invoice #…" value={fq} onChange={function (e) { setFq(e.target.value); }} />
          <button type="button" style={ctl} onClick={function () {
            downloadCsv('out-of-normal.csv', [['Level', 'Area', 'What', 'Detail', 'Customer / vendor', 'Ref', 'Date', 'Amount']].concat(findings.map(function (f) { return [f.severity, f.area, f.title, f.detail, f.who, f.ref, f.date, f.amount]; })));
          }}>Download CSV</button>
        </div>
        <div style={{ overflow: 'auto', maxHeight: '72vh', border: '1px solid ' + C.line }}>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={head}>Level</th><th style={head}>What looks odd</th><th style={head}>Customer / vendor</th><th style={head}>Ref</th><th style={head}>Date</th><th style={Object.assign({}, head, { textAlign: 'right' })}>Amount</th></tr></thead>
            <tbody>{findings.map(function (f, i) {
              return <tr key={i}>
                <td style={cell}><span style={block(C[f.severity])}>{f.severity.toUpperCase()}</span></td>
                <td style={cell}><div style={{ fontWeight: 700 }}>{f.title}</div><div style={{ color: C.dim, fontSize: 12 }}>{f.detail}</div></td>
                <td style={cell}>{f.who}<div style={{ color: C.dim, fontSize: 11 }}>{f.area === 'bill' ? 'Bill' : f.area === 'egypt_invoice' ? 'Egypt invoice' : 'US invoice'}</div></td>
                <td style={cell}>{f.ref || '—'}</td><td style={cell}>{f.date || '—'}</td>
                <td style={Object.assign({}, cell, { textAlign: 'right' })}>{f.amount == null ? '—' : (f.area === 'egypt_invoice' ? Number(f.amount).toLocaleString('en-US') : money(f.amount))}</td>
              </tr>;
            })}</tbody>
          </table>
          {!findings.length && <div style={{ padding: 16, color: C.dim }}>Nothing out of normal with these filters.</div>}
        </div>
      </div>}
    </div>
  );
}
