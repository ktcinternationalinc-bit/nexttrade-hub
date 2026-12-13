'use client';
// v55.83-AHL — transfers the Wave / QuickBooks way (Max 13 Dec 2026: "transfers between company bank accounts have to work the way they work
// with wave or quickbooks and accepted by accounting standards"; "make sure that all of the transfers that we have are working the way they
// should work from an accounting perspective … not double counted … or we have to make a list of those transfers to fix them").
//   default TransferCheckPanel — every Hub bank line marked as a transfer (KTC, Nextrade, RTM), what is wrong with it and the fix, problems
//                                first. Each fix is one click (pair, unpair, take "Transfer" off, name an account outside the Hub); each is
//                                saved in the line's history and can be undone; nothing is deleted.
//   TransferSidePicker          — "which account did the money go to / come from?": the lines on the company's other accounts with the same
//                                amount, the other way, within 3 days; a wider search; or an account that is not in the Hub.
// Everything goes to /api/accounting/categories (transfers / transfer_sides / transfer_pair / transfer_unpair / transfer_recategorize /
// transfer_record_other), which checks the person again. SWC-safe: var + string concatenation.
import React, { useEffect, useState } from 'react';
import { CategorySelect, hubCategoryApi } from './CategoryPicker';
import { TRANSFER_FLAGS } from '../lib/transfer-check';
import { isTransferCategory } from '../lib/category-rules';

var NAMES = { ktc: 'KTC', nextrade: 'Nextrade', rtm: 'RTM', all: 'All three' };
function money(n) { return '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function palette(dark) {
  return dark ? { bg: '#0f0f0f', box: '#161616', text: '#f5f5f5', soft: '#c8c8c8', line: '#3a3a3a', accent: '#c9a640', accentText: '#000000', warn: '#fbbf24', bad: '#fca5a5', good: '#86efac', chip: '#262626' }
    : { bg: '#ffffff', box: '#f8fafc', text: '#0f172a', soft: '#475569', line: '#e2e8f0', accent: '#1d4ed8', accentText: '#ffffff', warn: '#b45309', bad: '#b91c1c', good: '#047857', chip: '#eef2ff' };
}
function flagColor(C, flag) { return flag === 'paired_ok' || flag === 'outside_hub' ? C.good : flag === 'one_side_missing' ? C.warn : C.bad; }

// props: company, line ({ id, date, amount, direction, account, text }), dark, onDone(result), onClose
export function TransferSidePicker(props) {
  var C = palette(props.dark === true); var api = hubCategoryApi(props.company);
  var [data, setData] = useState(null); var [err, setErr] = useState(''); var [busy, setBusy] = useState(false);
  var [q, setQ] = useState(''); var [wide, setWide] = useState(false); var [outside, setOutside] = useState(''); var [showOutside, setShowOutside] = useState(false);
  function load(w, qq) {
    setErr(''); setData(null);
    api.call('transfer_sides', { id: props.line.id, wide: w === true, q: qq || '' }).then(function (j) { if (j && j.ok) { setData(j); } else { setErr((j && j.error) || 'The other side could not be looked up.'); } });
  }
  useEffect(function () { load(false, ''); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function pair(otherId) {
    setBusy(true); setErr('');
    api.call('transfer_pair', { a: props.line.id, b: otherId }).then(function (j) {
      if (j && j.ok) { if (props.onDone) { props.onDone({ paired: true, category: j.category, message: j.message }); } }
      else { setErr((j && j.error) || 'Not paired.'); }
    }).finally(function () { setBusy(false); });
  }
  function recordOutside() {
    setBusy(true); setErr('');
    api.call('transfer_record_other', { id: props.line.id, name: outside }).then(function (j) {
      if (j && j.ok) { if (props.onDone) { props.onDone({ outside: true, message: j.message }); } }
      else { setErr((j && j.error) || 'Not saved.'); }
    }).finally(function () { setBusy(false); });
  }
  var l = props.line || {};
  var cands = (data && data.candidates) || [];
  var btn = { padding: '6px 10px', fontWeight: 800, fontSize: 11, border: '1px solid ' + C.accent, background: C.accent, color: C.accentText, cursor: 'pointer' };
  var btn2 = Object.assign({}, btn, { background: 'transparent', color: C.text, border: '1px solid ' + C.line });
  return <div role="dialog" aria-modal="true" aria-label="Pick the other side of this transfer" onClick={function () { if (props.onClose) { props.onClose(); } }}
    style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
    <div onClick={function (e) { e.stopPropagation(); }} style={{ background: C.bg, color: C.text, border: '2px solid ' + C.line, width: 'min(760px, 100%)', maxHeight: '88vh', overflow: 'auto', padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontWeight: 900, fontSize: 15 }}>↔ Which account did the money {l.direction === 'out' ? 'go to' : 'come from'}?</div>
          <div style={{ fontSize: 11, color: C.soft, marginTop: 2 }}>{l.date} · {l.account || 'account'} · {l.direction === 'out' ? 'out' : 'in'} {money(l.amount)} · {l.text}</div>
          <div style={{ fontSize: 11, color: C.soft, marginTop: 4 }}>A transfer has two sides with the same amount: one account sends, the other receives. It is never income or spending. Paying the company’s own card is a “Card payment”.</div>
        </div>
        <button type="button" onClick={function () { if (props.onClose) { props.onClose(); } }} style={btn2} aria-label="Close">✕</button>
      </div>
      {err && <div role="alert" style={{ marginTop: 8, color: C.bad, fontWeight: 800, fontSize: 12 }}>{err}</div>}
      {!data && !err && <div style={{ marginTop: 10, fontSize: 12, color: C.soft }}>Looking at the other accounts…</div>}
      {data && <div style={{ marginTop: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 800 }}>{wide ? 'Lines on the other accounts within 90 days (closest amount first):' : (cands.length ? 'Same amount, the other way, within 3 days, on another account:' : 'No line on another account has the same amount within 3 days.')}</div>
        {cands.length > 0 && <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 6, fontSize: 12 }}>
          <thead><tr style={{ textAlign: 'left', color: C.soft }}><th style={{ padding: 4 }}>Date</th><th style={{ padding: 4 }}>Account</th><th style={{ padding: 4 }}>Words on the line</th><th style={{ padding: 4, textAlign: 'right' }}>Amount</th><th style={{ padding: 4 }}>Category now</th><th style={{ padding: 4 }}></th></tr></thead>
          <tbody>{cands.map(function (c) {
            return <tr key={c.id} style={{ borderTop: '1px solid ' + C.line }}>
              <td style={{ padding: 4, whiteSpace: 'nowrap' }}>{c.date}</td>
              <td style={{ padding: 4 }}>{c.account || '—'}{c.card ? ' (card)' : ''}</td>
              <td style={{ padding: 4 }}>{c.text}</td>
              <td style={{ padding: 4, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 800, color: c.same_amount ? C.text : C.warn }}>{c.direction === 'out' ? '−' : '+'}{money(c.amount)}</td>
              <td style={{ padding: 4 }}>{c.category || 'none'}</td>
              <td style={{ padding: 4 }}><button type="button" disabled={busy || !c.same_amount} title={c.same_amount ? 'These two lines become one transfer' : 'A transfer has the same amount on both sides'} onClick={function () { pair(c.id); }} style={btn}>Pair</button></td>
            </tr>;
          })}</tbody>
        </table>}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
          <input value={q} onChange={function (e) { setQ(e.target.value); }} onKeyDown={function (e) { if (e.key === 'Enter') { setWide(true); load(true, q); } }} placeholder="Search words, amount or date"
            aria-label="Search the other accounts" style={{ padding: '6px 8px', fontSize: 12, border: '1px solid ' + C.line, background: C.box, color: C.text, minWidth: 200 }} />
          <button type="button" disabled={busy} onClick={function () { setWide(true); load(true, q); }} style={btn2}>Look wider (90 days)</button>
          {data.line && data.line.own_transfer && <button type="button" disabled={busy} onClick={function () { setShowOutside(!showOutside); }} style={btn2}>The other account is not in the Hub</button>}
        </div>
        {showOutside && <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <input value={outside} onChange={function (e) { setOutside(e.target.value); }} placeholder="Its name, e.g. Savings ••1234" aria-label="The other account's name"
            style={{ padding: '6px 8px', fontSize: 12, border: '1px solid ' + C.line, background: C.box, color: C.text, minWidth: 240 }} />
          <button type="button" disabled={busy || outside.trim().length < 3} onClick={recordOutside} style={btn}>Save the account’s name</button>
          <span style={{ fontSize: 11, color: C.soft }}>The line stays a transfer; the name is kept on it.</span>
        </div>}
      </div>}
    </div>
  </div>;
}

// props: companies (the ones this person may open; 'all' for the super admin), company (start), dark, canChange, title, onClose
export default function TransferCheckPanel(props) {
  var C = palette(props.dark === true);
  var companies = (props.companies || []).filter(function (c) { return NAMES[c]; }); if (!companies.length) { companies = ['ktc']; }
  var [company, setCompany] = useState(props.company && companies.indexOf(props.company) >= 0 ? props.company : companies[0]);
  var [data, setData] = useState(null); var [err, setErr] = useState(''); var [msg, setMsg] = useState(''); var [busy, setBusy] = useState(false);
  var [show, setShow] = useState('problems'); var [picker, setPicker] = useState(null); var [recat, setRecat] = useState(null); var [cats, setCats] = useState({});
  var canChange = props.canChange !== false;
  var api = hubCategoryApi(company);
  function load() {
    setErr(''); setData(null);
    api.call('transfers').then(function (j) { if (j && j.ok) { setData(j); } else { setErr((j && j.error) || 'The transfers could not be checked.'); } });
  }
  useEffect(function () { setMsg(''); setPicker(null); setRecat(null); load(); }, [company]); // eslint-disable-line react-hooks/exhaustive-deps
  function catsFor(co) {
    if (cats[co]) { return; }
    hubCategoryApi(co).call('list').then(function (j) { if (j && j.ok) { var n = Object.assign({}, cats); n[co] = (j.categories || []).filter(function (c) { return !isTransferCategory(co, c); }); setCats(n); } });
  }
  function act(co, action, extra, done) {
    setBusy(true); setErr(''); setMsg('');
    hubCategoryApi(co).call(action, extra).then(function (j) {
      if (j && j.ok) { setMsg(j.message || 'Saved.'); if (done) { done(); } load(); } else { setErr((j && j.error) || 'Not saved.'); }
    }).finally(function () { setBusy(false); });
  }
  var rows = ((data && data.rows) || []).filter(function (r) {
    if (show === 'problems') { return r.flag !== 'paired_ok' && r.flag !== 'outside_hub'; }
    if (show === 'all') { return true; }
    return r.flag === show;
  });
  var counts = (data && data.counts) || {};
  var btn = { padding: '4px 8px', fontWeight: 800, fontSize: 11, border: '1px solid ' + C.accent, background: C.accent, color: C.accentText, cursor: 'pointer', marginRight: 4, marginTop: 2 };
  var btn2 = Object.assign({}, btn, { background: 'transparent', color: C.text, border: '1px solid ' + C.line });
  var th = { padding: '6px 6px', textAlign: 'left', color: C.soft, fontSize: 11, fontWeight: 800, borderBottom: '1px solid ' + C.line, whiteSpace: 'nowrap' };
  var td = { padding: '6px 6px', fontSize: 12, verticalAlign: 'top', borderBottom: '1px solid ' + C.line };
  function fixButtons(r) {
    if (!canChange || !r.fix) { return null; }
    var k = r.fix.kind; var out = [];
    if (k === 'pair' && r.fix.other_id) { out.push(<button key="p" type="button" disabled={busy} onClick={function () { act(r.company, 'transfer_pair', { a: r.id, b: r.fix.other_id }); }} style={btn}>Pair them</button>); }
    if (k === 'unpair') { out.push(<button key="u" type="button" disabled={busy} onClick={function () { if (window.confirm('Unpair this transfer? Both lines go back to no category (the history keeps it; Undo works).')) { act(r.company, 'transfer_unpair', { group_id: r.group_id }); } }} style={btn}>Unpair</button>); }
    if (!r.group_id && (k === 'choose' || k === 'record_or_recategorize' || k === 'pair')) { out.push(<button key="c" type="button" disabled={busy} onClick={function () { setPicker(r); }} style={btn2}>Pick the other side</button>); }
    if (!r.group_id && (k === 'recategorize' || k === 'record_or_recategorize' || k === 'choose' || k === 'pair')) {
      out.push(<button key="r" type="button" disabled={busy} onClick={function () { catsFor(r.company); setRecat({ id: r.id, company: r.company, key: '' }); }} style={btn2}>Not a transfer: pick its category</button>);
    }
    return out;
  }
  return <div style={{ background: C.bg, color: C.text, border: '2px solid ' + C.line, padding: 12, marginTop: 10 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <div style={{ fontWeight: 900, fontSize: 15 }}>{props.title || '↔ Transfers check — every line marked as a transfer'}</div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {companies.length > 1 && companies.map(function (c) { return <button key={c} type="button" onClick={function () { setCompany(c); }} aria-pressed={c === company} style={c === company ? btn : btn2}>{NAMES[c]}</button>; })}
        <button type="button" onClick={load} disabled={busy} style={btn2}>↻ Check again</button>
        {props.onClose && <button type="button" onClick={props.onClose} style={btn2} aria-label="Close">✕</button>}
      </div>
    </div>
    <div style={{ fontSize: 11, color: C.soft, marginTop: 4, maxWidth: '90ch' }}>A transfer between two of the company’s own accounts has two sides with the same amount: one out, one in, within a few days. It is never income or spending. Money between two companies (KTC and RTM: KTC → RTM is fees) is not a transfer between own accounts. Nothing here changes a line until you click; every change is in the line’s history and can be undone.</div>
    {data && <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
      <button type="button" onClick={function () { setShow('problems'); }} aria-pressed={show === 'problems'} style={show === 'problems' ? btn : btn2}>To fix ({counts.problems || 0})</button>
      {Object.keys(TRANSFER_FLAGS).map(function (k) { return counts[k] ? <button key={k} type="button" onClick={function () { setShow(k); }} aria-pressed={show === k} style={show === k ? btn : btn2}>{TRANSFER_FLAGS[k].words} ({counts[k]})</button> : null; })}
      <button type="button" onClick={function () { setShow('all'); }} aria-pressed={show === 'all'} style={show === 'all' ? btn : btn2}>All ({((data && data.rows) || []).length})</button>
    </div>}
    {data && data.tax_record_note && <div style={{ fontSize: 11, color: C.soft, marginTop: 6 }}>{data.tax_record_note}</div>}
    {err && <div role="alert" style={{ marginTop: 8, color: C.bad, fontWeight: 800, fontSize: 12 }}>{err}</div>}
    {msg && <div role="status" style={{ marginTop: 8, color: C.good, fontWeight: 800, fontSize: 12 }}>{msg}</div>}
    {!data && !err && <div style={{ marginTop: 10, fontSize: 12, color: C.soft }}>Checking every transfer…</div>}
    {data && !rows.length && <div style={{ marginTop: 10, fontSize: 12, fontWeight: 800, color: C.good }}>{show === 'problems' ? 'Nothing to fix: every transfer has its two sides.' : 'None.'}</div>}
    {recat && <div style={{ marginTop: 8, padding: 8, border: '1px solid ' + C.line, background: C.box, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ fontSize: 12, fontWeight: 800 }}>This line is not a transfer. Its category:</span>
      <CategorySelect cats={cats[recat.company] || []} value={recat.key} big={true} maxWidth={240} placeholder="— none (leave it blank)" onPick={function (k) { setRecat(Object.assign({}, recat, { key: k || '' })); }} />
      <button type="button" disabled={busy} onClick={function () { act(recat.company, 'transfer_recategorize', { id: recat.id, category_key: recat.key || null }, function () { setRecat(null); }); }} style={btn}>Save</button>
      <button type="button" onClick={function () { setRecat(null); }} style={btn2}>Cancel</button>
    </div>}
    {rows.length > 0 && <div style={{ overflowX: 'auto', marginTop: 8 }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead><tr><th style={th}>What is wrong</th><th style={th}>Date</th>{company === 'all' && <th style={th}>Company</th>}<th style={th}>Bank account</th><th style={th}>Words on the line</th><th style={Object.assign({}, th, { textAlign: 'right' })}>Amount</th><th style={th}>Other side</th><th style={th}>The fix</th></tr></thead>
      <tbody>{rows.map(function (r) {
        return <tr key={r.id}>
          <td style={Object.assign({}, td, { fontWeight: 900, color: flagColor(C, r.flag) })}>{r.flag_words}{r.kind_words ? <div style={{ fontWeight: 700, color: C.soft, fontSize: 11 }}>{r.kind_words}</div> : null}</td>
          <td style={Object.assign({}, td, { whiteSpace: 'nowrap' })}>{r.date}</td>
          {company === 'all' && <td style={td}>{NAMES[r.company]}</td>}
          <td style={td}>{r.account || '—'}</td>
          <td style={td}>{r.text}</td>
          <td style={Object.assign({}, td, { textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 800 })}>{r.direction === 'out' ? '−' : '+'}{money(r.amount)}</td>
          <td style={td}>{r.other ? <span>{r.other.company !== r.company ? NAMES[r.other.company] + ' · ' : ''}{r.other.date} · {r.other.account || '—'} · {r.other.direction === 'out' ? '−' : '+'}{money(r.other.amount)}{r.other.category ? ' · ' + r.other.category : ''}</span> : (r.candidates && r.candidates.length ? r.candidates.length + ' possible' : '—')}</td>
          <td style={td}><div style={{ fontSize: 11, marginBottom: 2 }}>{r.fix ? r.fix.words : ''}</div>{fixButtons(r)}</td>
        </tr>;
      })}</tbody>
    </table></div>}
    {picker && <TransferSidePicker company={picker.company} dark={props.dark === true} line={{ id: picker.id, date: picker.date, amount: picker.amount, direction: picker.direction, account: picker.account, text: picker.text }}
      onClose={function () { setPicker(null); }} onDone={function (res) { setPicker(null); setMsg(res.message || 'Saved.'); load(); }} />}
  </div>;
}
