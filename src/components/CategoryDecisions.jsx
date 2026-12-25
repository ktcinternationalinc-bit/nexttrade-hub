'use client';
// v55.83-AHI — KTC up to 31 Oct 2026: the Hub's categories and KTC's tax record (the Wave record), side by side (Max 13 Dec 2026: "whatever I
// put the categories in the KTC transactions, it should show up wherever in the taxes as well. And if I change something in the taxes, a
// category, it should update in the KTC transactions"; "the hub overtakes the others").
//   1. Tie each income / expense category to its tax account (once; a suggestion is shown where the names agree).
//   2. The list to decide: where the Hub and the tax record disagree today — READ ONLY until a person presses "Hub stands" or
//      "Tax record stands" on a line. Nothing changes by itself.
//   3. KTC lines marked Transfer with no other side (a warning; they are paired in KTC transactions).
//   The two-way link (a change on one side moves the other) is switched by the super admin in the Hub, and ships OFF.
// Used in the Hub (KTC transactions, super admin; /api/accounting/categories) and in the Tax portal (Transactions, KTC; the accountant route).
// api: { ties(), saveTie(key, accountKey|null), setSync(on) | null, decisions(from, to), decide({ hub_id, wave_ref, use, category_key }) }
import React, { useState, useEffect } from 'react';
import { DECISION_WORDS } from '../lib/category-hub';

var PAGE = 300;
var TYPES = ['disagree', 'hub_not_pnl', 'wave_not_pnl', 'wave_blank', 'hub_blank', 'hub_not_tied', 'wave_split'];
function money(n) { return '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function colors(dark) {
  return dark ? { bg: '#111111', panel: '#1a1a1a', text: '#f1f5f9', dim: '#cbd5e1', line: '#475569', ctlBg: '#ffffff', ctlText: '#0f172a' }
    : { bg: '#ffffff', panel: '#f8fafc', text: '#0f172a', dim: '#475569', line: '#cbd5e1', ctlBg: '#ffffff', ctlText: '#0f172a' };
}

export default function CategoryDecisions(props) {
  var api = props.api; var C = colors(props.dark === true);
  var canChange = props.canChange === true;
  var [ties, setTies] = useState(null); var [tiesErr, setTiesErr] = useState(''); var [tieBusy, setTieBusy] = useState('');
  var [sync, setSyncState] = useState(null); var [syncBusy, setSyncBusy] = useState(false);
  var [from, setFrom] = useState('2024-12-01'); var [to, setTo] = useState('2026-10-31');
  var [dec, setDec] = useState(null); var [decErr, setDecErr] = useState(''); var [decBusy, setDecBusy] = useState(false);
  var [type, setType] = useState(''); var [limit, setLimit] = useState(PAGE);
  var [mask, setMask] = useState(''); var [amount, setAmount] = useState('');
  var [rowBusy, setRowBusy] = useState(''); var [pickFor, setPickFor] = useState({}); var [msg, setMsg] = useState('');

  function loadTies() {
    setTiesErr('');
    return Promise.resolve(api.ties()).then(function (j) {
      if (j && j.ok) { setTies(j); setSyncState(j.sync || null); } else { setTiesErr((j && j.error) || 'The categories or the tax record could not be read.'); }
    });
  }
  useEffect(function () { loadTies(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function saveTie(key, accountKey) {
    setDec(null); setTieBusy(key); setMsg('');
    Promise.resolve(api.saveTie(key, accountKey || null)).then(function (j) {
      setTieBusy('');
      if (j && j.ok) {
        setTies(function (cur) { return cur ? Object.assign({}, cur, { rows: cur.rows.map(function (r) { return r.key === key ? Object.assign({}, r, { tie: j.tie || null, suggest: j.tie ? null : r.suggest }) : r; }) }) : cur; });
      } else { setMsg((j && j.error) || 'Not saved. Nothing was changed.'); }
    });
  }
  function switchSync(on) {
    if (!api.setSync) { return; }
    if (typeof window !== 'undefined' && !window.confirm(on
      ? 'Switch the two-way link ON?\n\nFrom now on, for KTC lines up to 31 Oct 2026: a category picked in the Hub moves the line in KTC’s tax record to the tied account, and a move in the tax record changes the Hub line (when exactly one category is tied to that account). Every move is kept in the history and can be put back.\n\nDecide the list below first.'
      : 'Switch the two-way link OFF?\n\nThe Hub and the tax record stop following each other. Nothing already moved changes back.')) { return; }
    setSyncBusy(true); setMsg('');
    Promise.resolve(api.setSync(on)).then(function (j) {
      setSyncBusy(false);
      if (j && j.ok) { setSyncState(j.sync || { on: on }); setMsg(on ? 'The two-way link is ON.' : 'The two-way link is OFF.'); } else { setMsg((j && j.error) || 'Not changed.'); }
    });
  }
  async function loadDecisions(note) {
    setDecBusy(true); setDecErr(''); setMsg(typeof note === 'string' ? note : ''); setLimit(PAGE); setPickFor({});
    try {
      var j = await api.decisions(from, to);
      if (j && j.ok) { setDec(j); } else { setDec(null); setDecErr((j && j.error) || 'The list could not be read.'); }
    } catch (e) { setDec(null); setDecErr('Could not check the list. Read it again before making another change.'); }
    finally { setDecBusy(false); }
  }
  async function decide(r, use, key) {
    if (rowBusy || decBusy || !canChange) { return; }
    var where = (r.mask ? 'Account •' + r.mask + '   ' : '') + r.date + '   ' + money(r.amount) + (r.direction === 'in' ? ' received' : ' out');
    var change = use === 'hub' ? 'Change the tax record for ' + r.wave_date + ' from ' + r.wave_account + ' to ' + r.hub_account + '?' :
      'Change the Hub category from ' + (r.hub_label || 'blank') + ' to ' + labelOf(key) + '?';
    if (!window.confirm(where + '\n\n' + change + '\n\nThis changes one entry. Any matching return needs its own review.')) { return; }
    var expected = { account_id: r.account_id, date: r.date, direction: r.direction, amount: r.amount, hub_key: r.hub_key,
      hub_account: r.hub_account, wave_account: r.wave_account, wave_date: r.wave_date };
    setRowBusy(r.hub_id); setMsg('');
    try {
      var j = await api.decide({ hub_id: r.hub_id, wave_ref: r.wave_ref, use: use, category_key: key || undefined, expected: expected });
      if (j && j.ok) {
        if (props.onChanged) { props.onChanged(); }
        await loadDecisions(where + (j.unchanged ? ' already agreed.' : use === 'hub' ? ' moved to ' + j.account + ' in the tax record.' : ' saved as ' + labelOf(j.category_key) + ' in the Hub.'));
      } else { setMsg((j && j.error) || 'Could not confirm the save. Read the list again.'); setDec(null); }
    } catch (e) { setMsg('The connection dropped. Read the list again to check if the change was saved.'); setDec(null); }
    finally { setRowBusy(''); }
  }
  function labelOf(k) { var hit = null; ((ties && ties.rows) || []).forEach(function (r) { if (r.key === k) { hit = r.label; } }); return hit || (dec && dec.labels && dec.labels[k]) || k || ''; }

  var cell = { padding: '4px 6px', borderTop: '1px solid ' + C.line, fontSize: 12, verticalAlign: 'top', color: C.text };
  var head = { padding: '4px 6px', fontSize: 11, textAlign: 'left', color: C.dim, fontWeight: 800 };
  var ctl = { background: C.ctlBg, color: C.ctlText, border: '1px solid ' + C.line, fontSize: 12, padding: '3px 6px' };
  function btn(bg) { return { background: bg, color: '#ffffff', border: 'none', fontSize: 11, fontWeight: 800, padding: '3px 8px', cursor: 'pointer' }; }
  var targets = (ties && ties.targets) || [];
  var tiedN = ((ties && ties.rows) || []).filter(function (r) { return r.tie; }).length;
  var rows = (dec && dec.rows) || [];
  var shown = type ? rows.filter(function (r) { return r.type === type; }) : rows;
  var digits = amount.trim().replace(/^\$/, '');
  var validAmount = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(digits);
  var cents = Math.round(Number(digits.replace(/,/g, '')) * 100);
  var filtering = !!(mask || amount.trim());
  if (filtering) { shown = shown.filter(function (r) {
    return (!mask || r.mask === mask) && (!amount.trim() || (validAmount && Math.round(Number(r.amount) * 100) === cents));
  }); }
  var counts = {}; rows.forEach(function (r) { counts[r.type] = (counts[r.type] || 0) + 1; });
  var pnlCats = ((ties && ties.rows) || []);

  return <div data-testid="category-decisions" style={{ background: C.bg, color: C.text, border: '1px solid ' + C.line, padding: 12, marginBottom: 12 }}>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
      <strong style={{ fontSize: 14 }}>KTC — Hub categories and the tax record (up to 31 Oct 2026)</strong>
      {props.onClose && <button type="button" onClick={props.onClose} style={Object.assign({}, ctl, { marginLeft: 'auto' })}>Close</button>}
    </div>
    <div style={{ fontSize: 12, marginBottom: 8, color: C.dim }}>Compare KTC bank entries with the history saved in the Hub through October 31, 2026. Both sides are in the Hub. From November 1, 2026 the reports use the Hub bank feed directly.</div>

    <div style={{ background: C.panel, border: '1px solid ' + C.line, padding: 8, marginBottom: 10, fontSize: 12 }}>
      <strong>Two-way link: </strong>
      {sync ? (sync.on ? <span style={{ background: '#166534', color: '#ffffff', padding: '1px 8px', fontWeight: 800 }}>ON</span> : <span style={{ background: '#7c2d12', color: '#ffffff', padding: '1px 8px', fontWeight: 800 }}>OFF</span>) : '…'}
      <span style={{ color: C.dim }}>{sync && sync.on ? ' — a category picked in the Hub moves the tax record, and a move in the tax record changes the Hub line.' : ' — the Hub and the tax record do not follow each other yet. Tie the categories and decide the list first.'}</span>
      {api.setSync && sync && <button type="button" disabled={syncBusy} onClick={function () { switchSync(!sync.on); }} style={Object.assign(btn(sync.on ? '#7f1d1d' : '#166534'), { marginLeft: 8, opacity: syncBusy ? 0.5 : 1 })}>{sync.on ? 'Switch it off' : 'Switch it on'}</button>}
      {!api.setSync && <span style={{ color: C.dim }}> (the super admin switches it in the Hub)</span>}
    </div>
    {msg && <div role="status" style={{ background: '#1e3a8a', color: '#ffffff', padding: '4px 8px', fontSize: 12, fontWeight: 700, marginBottom: 8 }}>{msg}</div>}

    <div style={{ fontWeight: 800, fontSize: 13, margin: '6px 0' }}>1. Each category and its tax account {ties ? '(' + tiedN + ' of ' + ties.rows.length + ' tied)' : ''}</div>
    {tiesErr && <div style={{ color: '#fca5a5', fontSize: 12 }}>{tiesErr}</div>}
    {!ties && !tiesErr && <div style={{ color: C.dim, fontSize: 12 }}>Reading…</div>}
    {ties && <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid ' + C.line, marginBottom: 10 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={head}>Hub category</th><th style={head}>Type</th><th style={head}>Tax record account</th><th style={head}></th></tr></thead>
        <tbody>{ties.rows.map(function (r) {
          return <tr key={r.key}>
            <td style={cell}>{r.label}</td>
            <td style={Object.assign({}, cell, { color: C.dim })}>{String(r.kind || '').replace(/_/g, ' ')}</td>
            <td style={cell}>{canChange ? <select value={r.tie ? r.tie.account_key : ''} disabled={!!tieBusy || !!rowBusy || decBusy} onChange={function (e) { saveTie(r.key, e.target.value); }} style={Object.assign({}, ctl, { maxWidth: 300 })} aria-label={'Tax account for ' + r.label}>
              <option value="">— not tied —</option>
              {targets.map(function (t) { return <option key={t.key} value={t.key}>{t.label}{t.group ? ' · ' + t.group : ''}</option>; })}
            </select> : (r.tie ? r.tie.account_name : <span style={{ color: C.dim }}>not tied</span>)}</td>
            <td style={cell}>{canChange && !r.tie && r.suggest && <button type="button" disabled={!!tieBusy || !!rowBusy || decBusy} onClick={function () { saveTie(r.key, r.suggest.account_key); }} style={btn('#1d4ed8')}>Use “{r.suggest.account_name}”</button>}</td>
          </tr>;
        })}</tbody></table>
    </div>}

    <div style={{ fontWeight: 800, fontSize: 13, margin: '6px 0' }}>2. Where the Hub and the tax record disagree today — nothing changes until a person decides a line</div>
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6, fontSize: 12 }}>
      <span>From</span><input type="date" disabled={decBusy || !!rowBusy} value={from} max="2026-10-31" onChange={function (e) { setDec(null); setFrom(e.target.value); }} style={ctl} aria-label="From" />
      <span>to</span><input type="date" disabled={decBusy || !!rowBusy} value={to} max="2026-10-31" onChange={function (e) { setDec(null); setTo(e.target.value); }} style={ctl} aria-label="To" />
      <button type="button" disabled={decBusy || !!rowBusy || !!tieBusy} onClick={loadDecisions} style={Object.assign(btn('#0f766e'), { opacity: decBusy ? 0.5 : 1 })}>{decBusy ? 'Reading…' : dec ? 'Read the list again' : 'Read the list'}</button>
      <label>Last 4 digits <input aria-label="Last 4 digits" value={mask} maxLength={4} inputMode="numeric" placeholder="All" style={Object.assign({}, ctl, { width: 60 })} onChange={function (e) { setMask(e.target.value.replace(/\D/g, "")); setLimit(PAGE); }} /></label>
      <label>Exact amount <input aria-label="Exact amount" value={amount} inputMode="decimal" placeholder="Both directions" style={Object.assign({}, ctl, { width: 124 })} onChange={function (e) { setAmount(e.target.value); setLimit(PAGE); }} /></label>
      {(filtering || type) && <button type="button" style={ctl} onClick={function () { setMask(""); setAmount(""); setType(""); setLimit(PAGE); }}>Clear filters</button>}
      {dec && <select value={type} onChange={function (e) { setType(e.target.value); setLimit(PAGE); }} style={ctl} aria-label="Which kind">
        <option value="">All kinds ({rows.length})</option>
        {TYPES.filter(function (t) { return counts[t]; }).map(function (t) { return <option key={t} value={t}>{DECISION_WORDS[t]} ({counts[t]})</option>; })}
      </select>}
    </div>
    {dec && (filtering || type) && <div role="status" style={{ fontSize: 12, marginBottom: 5 }}>{amount.trim() && !validAmount ? "Enter a positive amount with up to two decimal places." : mask && mask.length !== 4 ? "Enter all four account digits." : shown.length + (shown.length === 1 ? " difference" : " differences") + " shown. This list only includes matched records that disagree. Equal amounts alone do not prove a reversal."}</div>}
    {decErr && <div style={{ color: '#fca5a5', fontSize: 12 }}>{decErr}</div>}
    {dec && <div style={{ fontSize: 12, color: C.dim, marginBottom: 4 }}>{dec.compared.toLocaleString('en-US')} Hub lines tied one to one to a tax-record line ({dec.from} to {dec.to}); {rows.length.toLocaleString('en-US')} to decide.</div>}
    {dec && rows.length > 0 && <div style={{ maxHeight: 420, overflowY: 'auto', border: '1px solid ' + C.line, marginBottom: 10 }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={head}>Date</th><th style={head}>Amount</th><th style={head}>Bank</th><th style={head}>Description</th><th style={head}>What</th><th style={head}>Hub category</th><th style={head}>Tax record account</th>{canChange && <th style={head}>Decide</th>}</tr></thead>
        <tbody>{shown.slice(0, limit).map(function (r) {
          var hubOk = (r.type === 'disagree' || r.type === 'wave_blank') && !!r.hub_account;
          var waveOne = r.wave_categories && r.wave_categories.length === 1 ? r.wave_categories[0] : null;
          var waveOk = r.type === 'disagree' || r.type === 'hub_blank' || r.type === 'hub_not_pnl' || r.type === 'hub_not_tied';
          var busy = !!rowBusy || decBusy || !!tieBusy || syncBusy;
          return <tr key={r.hub_id + r.wave_ref}>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{r.date}{r.wave_date && r.wave_date !== r.date ? <div style={{ color: C.dim }}>tax: {r.wave_date}</div> : null}</td>
            <td style={Object.assign({}, cell, { whiteSpace: 'nowrap', textAlign: 'right' })}>{r.direction === 'in' ? '+' : '−'}{money(r.amount)}</td>
            <td style={cell}>{r.mask && <strong>•{r.mask} </strong>}{r.bank}</td>
            <td style={cell}>{r.text}{r.wave_text ? <div style={{ color: C.dim }}>{r.wave_text}</div> : null}</td>
            <td style={cell}>{DECISION_WORDS[r.type] || r.type}</td>
            <td style={cell}>{r.hub_label || <span style={{ color: C.dim }}>none</span>}{r.hub_account ? <div style={{ color: C.dim }}>→ {r.hub_account}</div> : null}</td>
            <td style={cell}>{r.wave_account || (r.wave_accounts ? r.wave_accounts.join(' + ') : <span style={{ color: C.dim }}>not income or expense</span>)}</td>
            {canChange && <td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>
              {hubOk && <button type="button" disabled={busy} onClick={function () { decide(r, 'hub'); }} style={Object.assign(btn('#1d4ed8'), { marginRight: 4, opacity: busy ? 0.5 : 1 })} title={'The Hub stands: the tax record moves to ' + r.hub_account}>Hub stands</button>}
              {waveOk && waveOne && <button type="button" disabled={busy} onClick={function () { decide(r, 'wave', waveOne); }} style={Object.assign(btn('#6d28d9'), { opacity: busy ? 0.5 : 1 })} title={'The tax record stands: the Hub line becomes ' + labelOf(waveOne)}>Tax record stands → {labelOf(waveOne)}</button>}
              {waveOk && !waveOne && <span>
                <select value={pickFor[r.hub_id] || ''} onChange={function (e) { var n = Object.assign({}, pickFor); n[r.hub_id] = e.target.value; setPickFor(n); }} style={Object.assign({}, ctl, { maxWidth: 170 })} aria-label="Hub category to use">
                  <option value="">Hub category…</option>
                  {pnlCats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
                </select>
                <button type="button" disabled={busy || !pickFor[r.hub_id]} onClick={function () { decide(r, 'wave', pickFor[r.hub_id]); }} style={Object.assign(btn('#6d28d9'), { marginLeft: 4, opacity: (busy || !pickFor[r.hub_id]) ? 0.5 : 1 })}>Use it</button>
              </span>}
            </td>}
          </tr>;
        })}</tbody></table>
      {shown.length > limit && <button type="button" onClick={function () { setLimit(limit + PAGE); }} style={Object.assign({}, ctl, { margin: 6 })}>Show {Math.min(PAGE, shown.length - limit)} more of {shown.length - limit}</button>}
    </div>}
    {dec && !rows.length && <div style={{ fontSize: 12, marginBottom: 10 }}>No category differences found among the matched lines in this period.</div>}

    {dec && <div>
      <div style={{ fontWeight: 800, fontSize: 13, margin: '6px 0' }}>3. KTC lines marked Transfer with no other side ({dec.lone.length})</div>
      <div style={{ fontSize: 12, color: C.dim, marginBottom: 4 }}>A transfer moves money between two of KTC’s own accounts and is never income or expense. These have no other side yet: pair each one in KTC transactions (↔), or give it its real category.</div>
      {dec.lone.length > 0 && <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid ' + C.line }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={head}>Date</th><th style={head}>Amount</th><th style={head}>Bank</th><th style={head}>Description</th></tr></thead>
          <tbody>{dec.lone.map(function (l) {
            return <tr key={l.id}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{l.date}</td><td style={Object.assign({}, cell, { whiteSpace: 'nowrap', textAlign: 'right' })}>{l.direction === 'in' ? '+' : '−'}{money(l.amount)}</td><td style={cell}>{l.bank}</td><td style={cell}>{l.text}</td></tr>;
          })}</tbody></table>
      </div>}
    </div>}
  </div>;
}

// the two answer sources
export function hubDecisionsApi(call) {
  return {
    ties: function () { return call('ties', {}); },
    saveTie: function (key, accountKey) { return call('save_tie', { category_key: key, account_key: accountKey }); },
    setSync: function (on) { return call('set_sync', { on: on === true }); },
    decisions: function (from, to) { return call('decisions', { from: from, to: to }); },
    decide: function (o) { return call('decide', o); }
  };
}
export function portalDecisionsApi(portalCall) {
  function call(action, extra) { return Promise.resolve(portalCall(Object.assign({ action: action, company: 'ktc' }, extra || {}))).catch(function (e) { return { ok: false, error: (e && e.message) || 'Could not reach the server.' }; }); }
  return {
    ties: function () { return call('category_ties'); },
    saveTie: function (key, accountKey) { return call('category_save_tie', { category_key: key, account_key: accountKey }); },
    setSync: null,
    decisions: function (from, to) { return call('category_decisions', { from: from, to: to }); },
    decide: function (o) { return call('category_decide', o); }
  };
}
