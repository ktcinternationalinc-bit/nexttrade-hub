'use client';
// Accountant pages beside the Tax pack (Max, 5 Dec 2026: "let the accountant look at the bank transactions as well as reports ...
// And categorizations"). Bank transactions and Categories, per company, only for the companies the super admin switched on — the
// server (/api/accounting/accountant) refuses anything else; these screens only show what it answered. A category change touches
// ONE line: no rule is learned and no other line changes.
import { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

var C = { panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', gap: '#dc2626', check: '#ca8a04', ok: '#16a34a' };
var cell = { padding: '5px 8px', borderBottom: '1px solid ' + C.line, verticalAlign: 'top', fontSize: 13 };
var num = Object.assign({}, cell, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
var head = Object.assign({}, cell, { color: C.dim, fontWeight: 700, textAlign: 'left', position: 'sticky', top: 0, background: C.panel, fontSize: 12 });
var ctl = { background: '#111', color: C.text, border: '1px solid ' + C.line, padding: '6px 8px', fontSize: 13, borderRadius: 0 };
var on = { background: C.text, color: '#000', fontWeight: 700 };
export var ACCOUNTANT_SHORT = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM' };

export function accountantCall(body) {
  return hubFetch('/api/accounting/accountant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The answer was not readable (' + r.status + ').' }; }); })
    .catch(function (e) { return { ok: false, error: 'Could not reach the Hub: ' + ((e && e.message) || 'network') }; });
}
function usd(n) { var x = Number(n || 0); return '$' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function today() { return new Date().toISOString().substring(0, 10); }
function monthsAgo(m) { var d = new Date(); d.setMonth(d.getMonth() - m); return d.toISOString().substring(0, 10); }

function CompanyButtons(props) {
  return <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
    {props.list.map(function (k) { return <button key={k} type="button" onClick={function () { props.onPick(k); }} style={Object.assign({}, ctl, props.company === k ? on : {})}>{ACCOUNTANT_SHORT[k]}</button>; })}
  </div>;
}

// props: companies (keys with Bank transactions on), scope ({ ktc: { categories_edit } ... }), windowFrom
export function AccountantBank(props) {
  var list = props.companies || [];
  var [company, setCompany] = useState(list[0] || '');
  var [from, setFrom] = useState(monthsAgo(3));
  var [to, setTo] = useState(today());
  var [res, setRes] = useState(null);
  var [cats, setCats] = useState(null);
  var [err, setErr] = useState('');
  var [busy, setBusy] = useState('');
  var [find, setFind] = useState('');
  var [saved, setSaved] = useState('');
  useEffect(function () { if (list.length && list.indexOf(company) < 0) { setCompany(list[0]); } }, [list.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  var canChange = !!(props.scope && props.scope[company] && props.scope[company].categories_edit === true);

  function load() {
    if (!company) { return; }
    setBusy('Reading the bank lines…'); setErr(''); setSaved(''); setRes(null);
    accountantCall({ action: 'bank_lines', company: company, from: from, to: to }).then(function (j) {
      if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'Could not load.'); }
      if (canChange) { return accountantCall({ action: 'categories', company: company }).then(function (c) { setCats(c && c.ok ? c.categories.filter(function (x) { return x.active && !x.is_payroll; }) : null); }); }
      setCats(null); return null;
    }).then(function () { setBusy(''); });
  }
  function change(line, key) {
    if (!key || key === line.category_key) { return; }
    setBusy('Saving…'); setErr(''); setSaved('');
    accountantCall({ action: 'set_category', company: company, id: line.id, category_key: key, expected_category: line.category_key }).then(function (j) {
      if (j && j.ok) {
        setRes(function (r) { return Object.assign({}, r, { lines: r.lines.map(function (l) { return l.id === line.id ? Object.assign({}, l, { category_key: j.category_key, category: j.category }) : l; }) }); });
        setSaved('Saved: ' + line.date + ' ' + usd(line.amount) + ' → ' + j.category + (j.ktc_bill && j.ktc_bill.action && j.ktc_bill.action !== 'none' ? ' (KTC bill ' + j.ktc_bill.action + (j.ktc_bill.bill_number ? ' ' + j.ktc_bill.bill_number : '') + ')' : '') + '. Only this line changed.');
      } else { setErr((j && j.error) || 'Not saved.'); }
    }).then(function () { setBusy(''); });
  }
  var shown = res ? res.lines.filter(function (l) { var f = find.trim().toLowerCase(); return !f || (l.description + ' ' + l.merchant + ' ' + (l.category || '') + ' ' + l.account).toLowerCase().indexOf(f) >= 0; }) : [];
  var inSum = 0, outSum = 0; shown.forEach(function (l) { if (l.direction === 'in') { inSum += l.amount; } else { outSum += l.amount; } });

  if (!list.length) { return <div style={{ color: C.dim }}>No company is switched on for you here.</div>; }
  return <div>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', margin: '6px 0 10px' }}>
      <CompanyButtons list={list} company={company} onPick={function (k) { setCompany(k); setRes(null); setCats(null); }} />
      <input type="date" style={ctl} value={from} onChange={function (e) { setFrom(e.target.value); }} aria-label="From" />
      <input type="date" style={ctl} value={to} onChange={function (e) { setTo(e.target.value); }} aria-label="To" />
      <button type="button" disabled={!!busy || !company} onClick={load} style={Object.assign({}, ctl, { borderColor: C.ok })}>Show bank lines</button>
      {res && <input style={ctl} value={find} onChange={function (e) { setFind(e.target.value); }} placeholder="Find…" aria-label="Find" />}
    </div>
    {props.windowFrom && <div style={{ color: C.dim, fontSize: 12, marginBottom: 6 }}>You can see bank lines from {props.windowFrom} on.</div>}
    {busy && <div style={{ color: C.dim }}>{busy}</div>}
    {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 10, fontWeight: 600 }}>{err}</div>}
    {saved && <div style={{ background: C.ok, color: '#fff', padding: '6px 12px', marginBottom: 10, fontWeight: 600 }}>{saved}</div>}
    {res && <div>
      <div style={{ fontSize: 13, marginBottom: 6 }}><strong>{shown.length}</strong> lines · {res.from} → {res.to} · money in <strong>{usd(inSum)}</strong> · money out <strong>{usd(outSum)}</strong>
        {res.private_left_out > 0 && <span style={{ color: '#fcd34d' }}> · {res.private_left_out} lines on private accounts left out</span>}
        {res.payroll_left_out > 0 && <span style={{ color: '#fcd34d' }}> · {res.payroll_left_out} payroll lines left out</span>}
        {res.note && <span style={{ color: '#fcd34d' }}> · {res.note}</span>}</div>
      {canChange && <div style={{ color: C.dim, fontSize: 12, marginBottom: 6 }}>Changing a category changes that one line only. Pending lines, transfers and payroll lines cannot be changed here.</div>}
      <div style={{ maxHeight: '65vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Date', 'Description', 'Account', 'Money in', 'Money out', 'Category'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}</tr></thead><tbody>
        {shown.map(function (l) {
          var locked = l.pending || l.transfer;
          return <tr key={l.id}>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{l.date}{l.pending && <div style={{ color: C.check, fontSize: 11 }}>pending</div>}</td>
            <td style={cell}>{l.description}{l.merchant && l.merchant !== l.description && <div style={{ color: C.dim, fontSize: 11 }}>{l.merchant}</div>}</td>
            <td style={Object.assign({}, cell, { color: C.dim })}>{l.account}</td>
            <td style={num}>{l.direction === 'in' ? usd(l.amount) : ''}</td>
            <td style={num}>{l.direction !== 'in' ? usd(l.amount) : ''}</td>
            <td style={cell}>{canChange && cats && !locked
              ? <select style={ctl} value={l.category_key || ''} disabled={!!busy} onChange={function (e) { change(l, e.target.value); }} aria-label={'Category for ' + l.date + ' ' + l.description}>
                  {!l.category_key && <option value="">— not categorised —</option>}
                  {l.category_key && !cats.some(function (c) { return c.key === l.category_key; }) && <option value={l.category_key}>{l.category}</option>}
                  {cats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
                </select>
              : (l.category ? l.category : <span style={{ color: '#fca5a5' }}>not categorised</span>)}{l.transfer && <div style={{ color: C.dim, fontSize: 11 }}>transfer</div>}</td>
          </tr>; })}
      </tbody></table></div>
    </div>}
    {!res && !busy && !err && <div style={{ color: C.dim, marginTop: 14 }}>Pick a company and dates, then press <strong>Show bank lines</strong>.</div>}
  </div>;
}

// props: companies (keys with Categories on)
export function AccountantCategories(props) {
  var list = props.companies || [];
  var [company, setCompany] = useState(list[0] || '');
  var [res, setRes] = useState(null);
  var [err, setErr] = useState('');
  useEffect(function () { if (list.length && list.indexOf(company) < 0) { setCompany(list[0]); } }, [list.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () {
    if (!company) { return; }
    setErr(''); setRes(null);
    accountantCall({ action: 'categories', company: company }).then(function (j) { if (j && j.ok) { setRes(j); } else { setErr((j && j.error) || 'Could not load.'); } });
  }, [company]);
  if (!list.length) { return <div style={{ color: C.dim }}>No company is switched on for you here.</div>; }
  return <div>
    <div style={{ margin: '6px 0 10px' }}><CompanyButtons list={list} company={company} onPick={setCompany} /></div>
    {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', marginBottom: 10, fontWeight: 600 }}>{err}</div>}
    {res && <div style={{ maxHeight: '65vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Category', 'Kind', 'In use'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}</tr></thead><tbody>
      {res.categories.map(function (c) { return <tr key={c.key}><td style={cell}>{c.label}{c.is_payroll && <span style={{ color: C.dim, fontSize: 11 }}> · payroll</span>}</td><td style={Object.assign({}, cell, { color: C.dim })}>{c.kind || ''}</td><td style={cell}>{c.active ? 'yes' : 'no (switched off)'}</td></tr>; })}
    </tbody></table></div>}
  </div>;
}
