'use client';
// Accounting portal — Reports (Max 11-12 Dec 2026: "comparable or better than QuickBooks and Wave Financials"). The accountant's
// reports in the accountant's terms — Profit & Loss (total, by month, vs last year), Balance Sheet, Trial Balance, General Ledger, AR
// and AP Aging, Cash Flow Statement, Sales by Customer — plus the Readiness check the Home page and Close the books show. Each report
// says where its numbers come from (the SOURCES tags), downloads as Excel and PDF, and EVERY amount from the books opens the lines
// behind it, right under the row clicked (the History panel's category → lines, for every year and every book).
import React, { useEffect, useRef, useState } from 'react';
import { TP_COMPANIES, TP_BASES, SOURCES, AGING_BUCKETS, REPORT_WORDS, ARCHIVE_RECONCILIATION_AREA, ARCHIVE_RECONCILIATION_COLUMNS, ARCHIVE_RECONCILIATION_STATUS } from '../../lib/tax-pack-reports';
import { INTERNAL_NOTE, INTERNAL_SOURCE, INTERNAL_OPENS } from '../../lib/tax-pack-reports'; // KTC Internal view (Max 12 Dec 2026)
import { internalBridgeWords } from '../../lib/tax-pack-reports'; // the bridge in one line (Period Stats' rule, Max 12 Dec 2026)
import { THEME, SRC_COLOR, cell, num, head, headNum, ctl, on, panel, block, money, pct, amountLink } from './portal-theme';
import { reportName } from './portal-export';
import { AREA_SECTION } from './portal-menu';

var C = THEME;
var GL_SHOWN = 500;
var CALCULATED = /^(Retained earnings \(profit of earlier years\)|Profit this year \(to the date\)|Profit this period \(to the date\))$/;
function srcWord(s) { return s === 'wave_ktc' || s === 'wave_cash' ? 'Wave' : s === 'clickbooks' ? 'Hub books' : s === 'ktc_wave_to_rtm' ? 'KTC Wave' : s === 'via_rtm' ? 'Paid via RTM' : s === 'hub_invoices' ? 'Hub invoices' : 'Hub bank'; }

// one amount; with onOpen it is a button that opens the lines behind it
export function Amt(props) {
  var text = props.v === '' || props.v === undefined ? '' : money(props.v);
  if (!props.onOpen || !props.v) { return <span>{text}</span>; }
  return <button type="button" className="tp-amount" style={amountLink} title="Show the lines behind this amount" aria-expanded={props.open === true} onClick={props.onOpen}>{text}</button>;
}

export function Sources(props) {
  var res = props.res;
  return (
    <div style={Object.assign({}, panel, { margin: '10px 0 14px', padding: '8px 12px' })}>
      <div style={{ fontSize: 12, color: C.dim, marginBottom: 4 }}>Where these numbers come from · basis: {res.basis}</div>
      {(res.segments || []).map(function (s, i) { return <div key={i} style={{ fontSize: 13, marginBottom: 4 }}><span style={block(SRC_COLOR[s.source] || C.blue)}>{s.from} → {s.to}</span>{s.label}
        {s.evidence && <div style={{ color: C.dim }}>{s.evidence}</div>}</div>; })}
      {res.prior && (res.prior.segments || []).map(function (s, i) { return <div key={'p' + i} style={{ fontSize: 13, marginBottom: 4 }}><span style={block(SRC_COLOR[s.source] || C.blue)}>last year {s.from} → {s.to}</span>{s.label}</div>; })}
      {res.as_of_source && <div style={{ fontSize: 13 }}><span style={block(SRC_COLOR[res.as_of_source])}>at {res.as_of}</span>{SOURCES[res.as_of_source]}</div>}
      {(res.notes || []).map(function (t, i) { return <div key={'n' + i} style={{ fontSize: 13, color: '#fcd34d', marginTop: 3 }}>• {t}</div>; })}
      {res.private_left_out > 0 && <div style={{ fontSize: 13, color: '#fcd34d', marginTop: 3 }}>• {res.private_left_out} lines on private bank accounts are left out for you.</div>}
      {res.after_cutover_wave_net_minor !== undefined && <div style={{ fontSize: 13, color: C.dim, marginTop: 3 }}>Wave shows {money(res.after_cutover_wave_net_minor)} in net profit for the dates covered by the Hub. This comparison is excluded from the total.</div>}
    </div>
  );
}

// ---------- the lines behind an amount ----------
// open: { key, label, params: { account | group, source?, kind?, side? }, period: { from, to } }
export function DrillPanel(props) {
  var o = props.open; var ask = props.ask;
  var [ans, setAns] = useState(null);
  var [err, setErr] = useState('');
  useEffect(function () {
    var live = true; setAns(null); setErr('');
    ask('drill', o.params, o.period).then(function (j) { if (!live) { return; } if (j && j.ok) { setAns(j); } else { setErr((j && j.error) || 'The lines could not be read.'); } });
    return function () { live = false; };
  }, [o.key, props.snapshot]); // eslint-disable-line react-hooks/exhaustive-deps
  var d = ans && ans.data; var group = !!o.params.group || !!(d && d.show_account); // the Internal view always names each line's account
  var side = (d && d.side ? d.side : o.params.side) === 'credit' ? -1 : 1;
  var startDay = (ans && ans.segments && ans.segments[0] && ans.segments[0].from) || o.period.from;
  return (
    <div style={{ border: '1px solid ' + C.blue, background: '#05070d', padding: '10px 12px', margin: '4px 0 10px' }} role="region" aria-label={'Lines behind ' + o.label}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>Lines behind {o.label}</strong>
        <span style={{ color: C.dim, fontSize: 13 }}>{o.period.from} → {o.period.to}{o.params.source ? ' · ' + SOURCES[o.params.source] : ''}</span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {d && <button type="button" style={ctl} onClick={function () { props.onExcel(ans); }}>Download Excel</button>}
          {d && <button type="button" style={ctl} onClick={function () { props.onPdf(ans); }}>Download PDF</button>}
          <button type="button" style={ctl} onClick={props.onClose}>Close</button>
        </span>
      </div>
      {!ans && !err && <div style={{ color: C.dim, fontSize: 13, marginTop: 6 }}>Reading the lines…</div>}
      {err && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '6px 10px', marginTop: 6, fontWeight: 600 }}>{err}</div>}
      {d && <div style={{ marginTop: 6 }}>
        {(ans.notes || []).map(function (t, i) { return <div key={i} style={{ fontSize: 13, color: '#fcd34d' }}>• {t}</div>; })}
        {d.payroll_left_out > 0 && <div style={{ fontSize: 13, color: '#fcd34d' }}>• {d.payroll_left_out} lines touch payroll and are left out for you.</div>}
        <div style={{ fontSize: 13, color: C.dim, margin: '4px 0' }}>{d.count.toLocaleString()} line{d.count === 1 ? '' : 's'}{d.complete === false ? ' — the first ' + d.rows.length.toLocaleString() + ' are listed; the General Ledger holds every line' : ''}.</div>
        <div style={{ maxHeight: '50vh', overflow: 'auto', border: '1px solid ' + C.line }}>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Date', 'Book'].concat(group ? ['Account'] : []).concat(['Description', 'Customer / vendor', 'Reference', 'Bank account']).map(function (h) { return <th key={h} style={head}>{h}</th>; })}<th style={headNum}>Debit</th><th style={headNum}>Credit</th></tr></thead>
            <tbody>
              {d.opening_minor !== null && <tr><td style={cell} colSpan={group ? 7 : 6}><strong>Opening balance</strong> at the start of {startDay}</td><td style={num} colSpan={2}><strong>{money(d.opening_minor)}</strong></td></tr>}
              {d.rows.map(function (r, i) { return <tr key={i}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{r.date}</td><td style={cell}><span style={block(SRC_COLOR[r.source] || C.blue)}>{srcWord(r.source)}</span></td>{group && <td style={cell}>{r.account}</td>}<td style={cell}>{r.description}</td><td style={cell}>{r.party}</td><td style={cell}>{r.ref}</td><td style={cell}>{r.bank}</td><td style={num}>{r.debit_minor ? money(r.debit_minor) : ''}</td><td style={num}>{r.credit_minor ? money(r.credit_minor) : ''}</td></tr>; })}
              {!d.rows.length && <tr><td style={cell} colSpan={9}>No lines in this period.</td></tr>}
              <tr><td style={Object.assign({}, cell, { fontWeight: 800 })} colSpan={group ? 7 : 6}>Total of the lines</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.debit_minor)}</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.credit_minor)}</td></tr>
              {d.opening_minor !== null && <tr><td style={Object.assign({}, cell, { fontWeight: 800 })} colSpan={group ? 7 : 6}>Closing balance on {o.period.to}</td><td style={Object.assign({}, num, { fontWeight: 800 })} colSpan={2}>{money(d.opening_minor + side * d.net_debit_minor)}</td></tr>}
            </tbody></table>
        </div>
      </div>}
    </div>
  );
}
// a table's open drill-down (one at a time): [open, toggle(key, label, params, period)]
function useDrill() {
  var [open, setOpen] = useState(null);
  function toggle(key, label, params, period) { setOpen(function (cur) { return cur && cur.key === key ? null : { key: key, label: label, params: params, period: period }; }); }
  return [open, toggle, function () { setOpen(null); }];
}
function drillRow(open, prefix, span, ctx, close) {
  if (!open || open.key.indexOf(prefix + '§') !== 0) { return null; }
  return <tr key={prefix + '§drill'}><td colSpan={span} style={{ padding: 0, borderBottom: '1px solid ' + C.line }}><DrillPanel open={open} snapshot={ctx.snapshot} ask={ctx.ask} onExcel={ctx.onExcel} onPdf={ctx.onPdf} onClose={close} /></td></tr>;
}
var tot = function (base) { return Object.assign({}, base, { fontWeight: 700 }); };

// ---------- Profit & Loss: a column per book ----------
function Pnl(props) {
  var d = props.d; var res = props.res; var ctx = props.ctx; var src = d.sources; var per = { from: res.from, to: res.to };
  var [open, toggle, close] = useDrill(); var span = src.length + 2;
  // props.internal (the Internal view, Codex QA 12 Dec 2026): every amount opens its lines too, read with internal: true — a KTC account
  // less the sends that moved, a bill category KTC's bills paid via RTM, RTM's Professional Fees line KTC's sends less those bills
  function a(key, label, params, v) { var p = props.internal === true ? Object.assign({}, params, { internal: true }) : params; return <Amt v={v} open={!!open && open.key === key} onOpen={function () { toggle(key, label, p, per); }} />; }
  return (
    <table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={head}>Account</th>{src.map(function (s) { return <th key={s} style={headNum}><span style={block(SRC_COLOR[s])}>{' '}</span>{SOURCES[s]}</th>; })}<th style={headNum}>Total</th></tr></thead>
      <tbody>
        {d.sections.filter(function (sec) { return sec.rows.length; }).map(function (sec) { return [
          <tr key={sec.group}><td colSpan={span} style={Object.assign({}, cell, { fontWeight: 800, paddingTop: 14 })}>{sec.label}</td></tr>,
        ].concat(sec.rows.map(function (r) { var k = sec.group + '|' + r.account; return <React.Fragment key={k}><tr className={open && open.key.indexOf(k + '§') === 0 ? 'tp-open' : ''}><td style={cell}>{r.account}{r.guessed && <span style={Object.assign(block(C.check), { marginLeft: 6 })}>grouped by name</span>}{r.uncategorized && <span style={Object.assign(block(C.gap), { marginLeft: 6 })}>uncategorised</span>}{r.cash_adjustment && <span style={Object.assign(block(C.blue), { marginLeft: 6 })}>cash adjustment</span>}{r.amounts[INTERNAL_SOURCE] !== undefined && <span style={GOLD_TAG}>{(d.remainder_accounts || []).indexOf(r.account) >= 0 ? 'sent − bills' : 'paid via RTM'}</span>}</td>
          {src.map(function (s) { return <td key={s} style={num}>{r.amounts[s] ? a(k + '§' + s, r.account, { account: r.account, source: s }, r.amounts[s]) : ''}</td>; })}<td style={num}>{a(k + '§all', r.account, { account: r.account }, r.total_minor)}</td></tr>{drillRow(open, k, span, ctx, close)}</React.Fragment>; }))
          .concat([<React.Fragment key={sec.group + 't'}><tr><td style={tot(cell)}>Total {sec.label.toLowerCase()}</td>{src.map(function (s) { return <td key={s} style={tot(num)}>{a('§' + sec.group + '§' + s, 'total ' + sec.label.toLowerCase(), { group: sec.group, source: s }, sec.totals[s])}</td>; })}<td style={tot(num)}>{a('§' + sec.group + '§all', 'total ' + sec.label.toLowerCase(), { group: sec.group }, sec.total_minor)}</td></tr>{drillRow(open, '§' + sec.group, span, ctx, close)}</React.Fragment>]); })}
        <tr><td style={Object.assign({}, cell, { fontWeight: 800, fontSize: 15 })}>Net profit</td>{src.map(function (s) { return <td key={s} style={Object.assign({}, num, { fontWeight: 800 })}>{a('§pnl§' + s, 'net profit', { group: 'pnl', source: s }, d.net_by_source[s])}</td>; })}<td style={Object.assign({}, num, { fontWeight: 800, fontSize: 15 })}>{a('§pnl§all', 'net profit', { group: 'pnl' }, d.net_minor)}</td></tr>
        {drillRow(open, '§pnl', span, ctx, close)}
        {d.review && d.review.count > 0 && <tr><td colSpan={span} style={Object.assign({}, cell, { color: '#fca5a5' })}>Not categorised yet, so NOT in the totals: {d.review.count} bank lines — money in {money(d.review.money_in_minor)}, money out {money(d.review.money_out_minor)}. {props.internal !== true && <button type="button" className="tp-amount" style={amountLink} onClick={function () { toggle('§review§x', 'the lines not categorised yet', { account: 'Not categorised yet', source: 'hub_bank' }, per); }}>Show them</button>}</td></tr>}
        {drillRow(open, '§review', span, ctx, close)}
      </tbody>
    </table>
  );
}

// ---------- Profit & Loss by month / vs last year ----------
function PnlColumns(props) {
  var d = props.d; var res = props.res; var ctx = props.ctx; var cmp = props.compare === true; var cols = d.columns;
  var [open, toggle, close] = useDrill(); var span = cols.length + (cmp ? 3 : 2);
  function per(c) { return c ? { from: c.from, to: c.to } : { from: res.from, to: res.to }; }
  function a(key, label, params, v, c) { return <Amt v={v} open={!!open && open.key === key} onOpen={function () { toggle(key, label + (c ? ' — ' + c.label : ''), params, per(c)); }} />; }
  function changeCells(o) { return [<td key="ch" style={Object.assign({}, num, { color: o.change_minor < 0 ? '#fca5a5' : C.text })}>{money(o.change_minor)}</td>, <td key="pc" style={Object.assign({}, num, { color: C.dim })}>{pct(o.change_pct)}</td>]; }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: cmp ? 0 : 240 + cols.length * 120 }}><thead><tr><th style={Object.assign({}, head, { left: 0, zIndex: 2 })}>Account</th>{cols.map(function (c) { return <th key={c.key} style={headNum}>{cmp ? (c.key === 'current' ? 'This period' : 'Same period last year') : c.label}{cmp && <div style={{ fontWeight: 400, textTransform: 'none' }}>{c.from} → {c.to}</div>}</th>; })}{cmp ? [<th key="c" style={headNum}>Change</th>, <th key="p" style={headNum}>Change %</th>] : <th style={headNum}>Total</th>}</tr></thead>
        <tbody>
          {d.sections.filter(function (sec) { return sec.rows.length; }).map(function (sec) { return [
            <tr key={sec.group}><td colSpan={span} style={Object.assign({}, cell, { fontWeight: 800, paddingTop: 14 })}>{sec.label}</td></tr>,
          ].concat(sec.rows.map(function (r) { var k = sec.group + '|' + r.account; return <React.Fragment key={k}><tr><td style={Object.assign({}, cell, { minWidth: 200 })}>{r.account}{r.uncategorized && <span style={Object.assign(block(C.gap), { marginLeft: 6 })}>uncategorised</span>}{r.cash_adjustment && <span style={Object.assign(block(C.blue), { marginLeft: 6 })}>cash adjustment</span>}</td>
            {cols.map(function (c) { return <td key={c.key} style={num}>{r.amounts[c.key] ? a(k + '§' + c.key, r.account, { account: r.account }, r.amounts[c.key], c) : ''}</td>; })}
            {cmp ? changeCells(r) : <td style={tot(num)}>{a(k + '§all', r.account, { account: r.account }, r.total_minor)}</td>}</tr>{drillRow(open, k, span, ctx, close)}</React.Fragment>; }))
            .concat([<React.Fragment key={sec.group + 't'}><tr><td style={tot(cell)}>Total {sec.label.toLowerCase()}</td>{cols.map(function (c) { return <td key={c.key} style={tot(num)}>{a('§' + sec.group + '§' + c.key, 'total ' + sec.label.toLowerCase(), { group: sec.group }, sec.totals[c.key], c)}</td>; })}{cmp ? changeCells(sec.change) : <td style={tot(num)}>{a('§' + sec.group + '§all', 'total ' + sec.label.toLowerCase(), { group: sec.group }, sec.total_minor)}</td>}</tr>{drillRow(open, '§' + sec.group, span, ctx, close)}</React.Fragment>]); })}
          <tr><td style={Object.assign({}, cell, { fontWeight: 800, fontSize: 15 })}>Net profit</td>{cols.map(function (c) { return <td key={c.key} style={Object.assign({}, num, { fontWeight: 800 })}>{a('§pnl§' + c.key, 'net profit', { group: 'pnl' }, d.net[c.key], c)}</td>; })}{cmp ? changeCells(d.net_change) : <td style={Object.assign({}, num, { fontWeight: 800, fontSize: 15 })}>{a('§pnl§all', 'net profit', { group: 'pnl' }, d.net_minor)}</td>}</tr>
          {drillRow(open, '§pnl', span, ctx, close)}
          {Object.keys(d.review || {}).length > 0 && <tr><td colSpan={span} style={Object.assign({}, cell, { color: '#fca5a5' })}>Bank lines not categorised yet (NOT in the totals): {Object.keys(d.review).map(function (k) { var c = cols.filter(function (x) { return x.key === k; })[0]; return (c ? (cmp ? (k === 'current' ? 'this period' : 'last year') : c.label) : k) + ' ' + d.review[k].count; }).join(' · ')}.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Balance Sheet ----------
function Sections(props) {
  var d = props.d; var res = props.res; var ctx = props.ctx; var asOf = res.as_of || res.to;
  var [open, toggle, close] = useDrill();
  var per = { from: res.from <= asOf ? res.from : asOf.substring(0, 4) + '-01-01', to: asOf };
  return <div>{[['Assets', d.assets, d.assets_minor, 'debit'], ['Liabilities', d.liabilities, d.liabilities_minor, 'credit'], ['Equity', d.equity, d.equity_minor, 'credit']].map(function (x) {
    return <table key={x[0]} style={{ borderCollapse: 'collapse', width: '100%', marginBottom: 14 }}><tbody>
      <tr><td colSpan={2} style={Object.assign({}, cell, { fontWeight: 800, fontSize: 15 })}>{x[0]}</td></tr>
      {(x[1] || []).map(function (r, i) { var k = x[0] + '|' + r.account; var calc = CALCULATED.test(r.account) || r.type === 'calculated';
        return <React.Fragment key={i}><tr><td style={cell}>{r.account}{calc && <span style={{ color: C.dim, fontSize: 12 }}> · calculated{/Profit this/.test(r.account) ? ' — ' : ''}{/Profit this/.test(r.account) && <button type="button" className="tp-amount" style={amountLink} onClick={function () { ctx.onOpen('profit_loss'); }}>open the Profit & Loss</button>}</span>}</td>
          <td style={num}>{calc ? money(r.amount_minor) : <Amt v={r.amount_minor} open={!!open && open.key === k + '§b'} onOpen={function () { toggle(k + '§b', r.account, { account: r.account, kind: 'balance', side: x[3], source: res.as_of_source || undefined }, per); }} />}</td></tr>{drillRow(open, k, 2, ctx, close)}</React.Fragment>; })}
      <tr><td style={tot(cell)}>Total {x[0].toLowerCase()}</td><td style={tot(num)}>{money(x[2])}</td></tr></tbody></table>; })}
    <div style={{ color: d.balanced ? '#4ade80' : '#f87171', fontWeight: 700 }}>{d.balanced ? '✓ Assets = liabilities + equity' : '⚠ Does not balance — tell the developer'}</div></div>;
}
// ---------- Trial Balance ----------
function Tb(props) {
  var d = props.d; var res = props.res; var ctx = props.ctx; var asOf = res.as_of || res.to;
  var [open, toggle, close] = useDrill();
  function drill(r) {
    var g = String(r.group || '').toLowerCase(); var pnl = /^(income|expense|cogs|other_income|other_expense|cost of goods sold)$/.test(g);
    var params = pnl ? { account: r.account, source: res.as_of_source || undefined } : { account: r.account, kind: 'balance', side: g === 'asset' ? 'debit' : 'credit', source: res.as_of_source || undefined };
    // income and expense rows: Wave's trial balance holds them from 1 January of the year of the last day; the Hub books' from the period's
    // first day (never before 1 Nov 2026). Balance rows: the opening balance on the period's first day + the lines.
    var per = pnl ? { from: res.as_of_source === 'clickbooks' ? (res.from < '2026-11-01' ? '2026-11-01' : res.from) : asOf.substring(0, 4) + '-01-01', to: asOf } : { from: res.from <= asOf ? res.from : asOf.substring(0, 4) + '-01-01', to: asOf };
    toggle(r.account + '§tb', r.account, params, per);
  }
  return <div><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={head}>Account</th><th style={head}>Group</th><th style={headNum}>Debit</th><th style={headNum}>Credit</th></tr></thead><tbody>
    {d.rows.map(function (r, i) { var calc = r.type === 'calculated' || CALCULATED.test(r.account); var isOpen = !!open && open.key === r.account + '§tb';
      return <React.Fragment key={i}><tr><td style={cell}>{r.account}{calc && <span style={{ color: C.dim, fontSize: 12 }}> · calculated</span>}</td><td style={Object.assign({}, cell, { color: C.dim })}>{r.group}</td>
        <td style={num}>{r.debit_minor ? (calc ? money(r.debit_minor) : <Amt v={r.debit_minor} open={isOpen} onOpen={function () { drill(r); }} />) : ''}</td><td style={num}>{r.credit_minor ? (calc ? money(r.credit_minor) : <Amt v={r.credit_minor} open={isOpen} onOpen={function () { drill(r); }} />) : ''}</td></tr>{drillRow(open, r.account, 4, ctx, close)}</React.Fragment>; })}
    <tr><td style={Object.assign({}, cell, { fontWeight: 800 })}>Total</td><td style={cell}></td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.debit_minor)}</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.credit_minor)}</td></tr></tbody></table>
    <div style={{ color: d.balanced ? '#4ade80' : '#f87171', fontWeight: 700, marginTop: 6 }}>{d.balanced ? '✓ Debits = credits' : '⚠ Does not balance — tell the developer'}</div></div>;
}
// ---------- General Ledger ----------
function Gl(props) {
  var rows = props.d.rows; var [q, setQ] = useState('');
  var t = q.trim().toLowerCase();
  var shown = t ? rows.filter(function (r) { return (r.account + ' ' + r.description + ' ' + r.party + ' ' + r.ref).toLowerCase().indexOf(t) >= 0; }) : rows;
  return <div><div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
      <input type="search" aria-label="Search the ledger" placeholder="Search account, description, name, reference" value={q} onChange={function (e) { setQ(e.target.value); }} style={Object.assign({}, ctl, { flex: '1 1 220px', maxWidth: 420, cursor: 'text' })} />
      <span style={{ color: C.dim, fontSize: 13 }}>{shown.length.toLocaleString()} of {rows.length.toLocaleString()} lines{shown.length > GL_SHOWN ? ' — the first ' + GL_SHOWN + ' are shown here; the Excel and PDF hold every line' : ''}.</span></div>
    <div style={{ maxHeight: '65vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Date', 'Source', 'Account', 'Description'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}<th style={headNum}>Debit</th><th style={headNum}>Credit</th>{['Customer / vendor', 'Reference', 'Bank account'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}</tr></thead><tbody>
      {shown.slice(0, GL_SHOWN).map(function (r, i) { return <tr key={i}><td style={Object.assign({}, cell, { whiteSpace: 'nowrap' })}>{r.date}</td><td style={cell}><span style={block(SRC_COLOR[r.source] || C.blue)}>{r.source === 'wave_ktc' || r.source === 'wave_cash' ? 'Wave' : r.source === 'clickbooks' ? 'Hub books' : r.source === 'ktc_wave_to_rtm' ? 'KTC Wave' : 'Hub bank'}</span></td><td style={cell}>{r.account}</td><td style={cell}>{r.description}</td><td style={num}>{r.debit_minor ? money(r.debit_minor) : ''}</td><td style={num}>{r.credit_minor ? money(r.credit_minor) : ''}</td><td style={cell}>{r.party}</td><td style={cell}>{r.ref}</td><td style={cell}>{r.bank}</td></tr>; })}
    </tbody></table></div></div>;
}
// ---------- AR / AP aging ----------
function AgingTable(props) {
  var a = props.a; var [bucket, setBucket] = useState('');
  if (!a && props.restricted === true) { return <div data-testid="aging-ar-restricted" style={{ background: C.check, color: '#000', border: '1px solid #b45309', padding: '8px 10px', fontWeight: 800, marginBottom: 12 }}>🔒 {props.title}: restricted — needs the Managerial accounting insight permission. The super admin grants it in Settings → Banking & Accounting Access.</div>; }
  if (!a) { return <div style={{ color: C.dim, marginBottom: 12 }}>{props.title}: not available.</div>; }
  var items = bucket ? a.items.filter(function (r) { return r.bucket === bucket; }) : a.items;
  var tile = function (key, label, amount, extra) { var isOn = bucket === key; return <button key={key || 'all'} type="button" aria-pressed={isOn} onClick={function () { setBucket(isOn ? '' : key); }} style={Object.assign({}, panel, { padding: '7px 12px', textAlign: 'left', cursor: 'pointer', color: C.text }, isOn ? on : {}, extra || {})} title={key ? 'Show only these' : 'Show every open item'}><div style={{ fontSize: 12, color: isOn ? '#000' : C.dim }}>{label}</div><div style={{ fontWeight: 800 }}>{money(amount)}</div></button>; };
  return <div style={{ marginBottom: 20 }}>
    <div style={{ fontWeight: 800, margin: '6px 0', fontSize: 15 }}>{props.title} <span style={block(SRC_COLOR[a.source] || C.blue)}>{SOURCES[a.source]}</span><span style={{ color: C.dim, fontSize: 12, fontWeight: 400 }}>at {a.as_of} · aged from the {a.aged_from}</span></div>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>{AGING_BUCKETS.map(function (b) { return tile(b[0], b[1], a.summary.buckets[b[0]]); })}
      {tile('', 'Total open', a.summary.total_minor, bucket ? {} : { background: C.text, color: '#000' })}
      {a.summary.overpaid_minor !== 0 && <div style={{ background: C.check, color: '#000', padding: '7px 12px' }}><div style={{ fontSize: 12 }}>Overpaid / credits (not in total)</div><div style={{ fontWeight: 800 }}>{money(a.summary.overpaid_minor)}</div></div>}</div>
    <div style={{ maxHeight: '45vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr>{['Number', props.party, 'Date', 'Due'].map(function (h) { return <th key={h} style={head}>{h}</th>; })}<th style={headNum}>Days</th><th style={headNum}>Open</th></tr></thead><tbody>
      {items.map(function (r, i) { return <tr key={i}><td style={cell}>{r.number}</td><td style={cell}>{r.party}</td><td style={cell}>{r.date}</td><td style={cell}>{r.due || ''}</td><td style={num}>{r.days}</td><td style={Object.assign({}, num, r.open_minor < 0 ? { color: '#fcd34d' } : {})}>{money(r.open_minor)}</td></tr>; })}
      {!items.length && <tr><td colSpan={6} style={cell}>Nothing open{bucket ? ' in this age band' : ''}.</td></tr>}
    </tbody></table></div></div>;
}
// ---------- Cash Flow Statement ----------
function CashFlow(props) {
  var d = props.d; var res = props.res; var ctx = props.ctx; var src = d.sources; var many = src.length > 1; var span = (many ? src.length : 0) + 2;
  var [open, toggle, close] = useDrill();
  function perOf(s) { var p = (d.periods || []).filter(function (x) { return x.source === s; })[0]; return p ? { from: p.from, to: p.to } : { from: res.from, to: res.to }; }
  function line(key, label, amounts, total, account, bold) {
    var b = bold ? { fontWeight: 800 } : {};
    return <React.Fragment key={key}><tr><td style={Object.assign({}, cell, b, { paddingLeft: bold ? 10 : 22 })}>{label}</td>
      {many && src.map(function (s) { return <td key={s} style={Object.assign({}, num, b)}>{account ? <Amt v={amounts[s]} open={!!open && open.key === key + '§' + s} onOpen={function () { toggle(key + '§' + s, account, { account: account, source: s }, perOf(s)); }} /> : money(amounts[s])}</td>; })}
      <td style={Object.assign({}, num, b)}>{account ? <Amt v={total} open={!!open && open.key === key + '§all'} onOpen={function () { toggle(key + '§all', account, { account: account }, { from: res.from, to: res.to }); }} /> : money(total)}</td></tr>{drillRow(open, key, span, ctx, close)}</React.Fragment>;
  }
  return <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={head}>Line</th>{many && src.map(function (s) { return <th key={s} style={headNum}><span style={block(SRC_COLOR[s])}>{' '}</span>{SOURCES[s]}</th>; })}<th style={headNum}>Amount</th></tr></thead>
    <tbody>
      {d.sections.map(function (sec) {
        var out = [<tr key={sec.key}><td colSpan={span} style={Object.assign({}, cell, { fontWeight: 800, paddingTop: 14, fontSize: 15 })}>{sec.label}</td></tr>];
        if (sec.key === 'operating') { out.push(<tr key="ni"><td style={Object.assign({}, cell, { paddingLeft: 22 })}>Net income <button type="button" className="tp-amount" style={Object.assign({}, amountLink, { color: C.dim, fontSize: 12 })} onClick={function () { ctx.onOpen('profit_loss'); }}>open the Profit & Loss</button></td>{many && src.map(function (s) { return <td key={s} style={num}>{money(d.net_income_by_source[s])}</td>; })}<td style={num}>{money(d.net_income_minor)}</td></tr>); }
        sec.rows.forEach(function (r) { out.push(line(sec.key + '|' + r.account, (sec.key === 'operating' ? 'Change in ' : '') + r.account, r.amounts, r.total_minor, r.account)); });
        out.push(line(sec.key + '§t', 'Net cash from ' + sec.label.toLowerCase(), sec.totals, sec.total_minor, null, true));
        return <React.Fragment key={sec.key}>{out}</React.Fragment>;
      })}
      <tr><td style={Object.assign({}, cell, { fontWeight: 800, fontSize: 15 })} colSpan={span - 1}>Net change in cash</td><td style={Object.assign({}, num, { fontWeight: 800, fontSize: 15 })}>{money(d.net_change_minor)}</td></tr>
      <tr><td style={cell} colSpan={span - 1}>Cash at the beginning of the period</td><td style={num}>{money(d.begin_cash_minor)}</td></tr>
      <tr><td style={Object.assign({}, cell, { fontWeight: 800 })} colSpan={span - 1}>Cash at the end of the period</td><td style={Object.assign({}, num, { fontWeight: 800 })}>{money(d.end_cash_minor)}</td></tr>
      {d.difference_minor !== 0 && <tr><td style={Object.assign({}, cell, { color: '#fca5a5' })} colSpan={span - 1}>Difference to the cash accounts in the books (check the opening balances at the hand-over between books)</td><td style={Object.assign({}, num, { color: '#fca5a5' })}>{money(d.difference_minor)}</td></tr>}
    </tbody></table></div>;
}
// ---------- Sales by customer ----------
function SalesTable(props) {
  var d = props.d;
  return <div style={{ maxHeight: '65vh', overflow: 'auto', border: '1px solid ' + C.line }}><table style={{ borderCollapse: 'collapse', width: '100%' }}><thead><tr><th style={head}>Customer</th><th style={headNum}>Sales</th><th style={headNum}>Lines</th><th style={head}>Source</th></tr></thead><tbody>
    {d.rows.map(function (r, i) { return <tr key={i}><td style={cell}>{r.customer}</td><td style={num}>{money(r.total_minor)}</td><td style={num}>{r.count}</td><td style={Object.assign({}, cell, { color: C.dim })}>{(r.sources || []).map(function (s) { return SOURCES[s] || s; }).join(' · ')}</td></tr>; })}
    {!d.rows.length && <tr><td colSpan={4} style={cell}>No sales in this period.</td></tr>}
    <tr><td style={tot(cell)}>Total</td><td style={tot(num)}>{money(d.total_minor)}</td><td style={cell} colSpan={2}></td></tr>
  </tbody></table></div>;
}
// ---------- Readiness check ----------
export function Readiness(props) {
  var d = props.d; var color = { gap: C.gap, check: C.check, ok: C.ok }; var word = { gap: 'GAP', check: 'CHECK', ok: 'OK' };
  var canOpen = props.canOpen || function () { return false; };
  return <div><div style={{ fontSize: 15, fontWeight: 800, marginBottom: 8 }}>{d.gaps ? d.gaps + ' gaps to review for ' + d.year : d.items.some(function (item) { return item.level === 'check'; }) ? 'Review outstanding checks for ' + d.year : 'Readiness checks for ' + d.year}</div>
    {(d.archive_reconciliations || []).length > 0 && <div style={{ overflowX: 'auto', marginBottom: 12, maxHeight: props.compact ? 260 : 'none', overflowY: props.compact ? 'auto' : 'visible' }}>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <caption style={{ textAlign: 'left', fontWeight: 800, padding: '6px 0' }}>{ARCHIVE_RECONCILIATION_AREA}</caption>
        <thead><tr>{ARCHIVE_RECONCILIATION_COLUMNS.map(function (h, i) { return <th key={h} scope="col" style={i >= 3 ? Object.assign({}, head, { textAlign: 'center' }) : head}>{h}</th>; })}</tr></thead>
        <tbody>{d.archive_reconciliations.map(function (r) {
          var completed = r.status === 'reconciled';
          return <tr key={r.account_mask + '-' + r.month}>
            <th scope="row" style={Object.assign({}, cell, { textAlign: 'left' })}>••{r.account_mask}</th><td style={cell}>{r.month}</td>
            <td style={cell}><span style={block(completed ? C.ok : C.check)}>{completed && <span aria-hidden="true">✓ </span>}{ARCHIVE_RECONCILIATION_STATUS[r.status]}</span></td>
            <td style={Object.assign({}, num, { textAlign: 'center' })}>{r.matched_count === null ? '—' : r.matched_count}</td><td style={Object.assign({}, num, { textAlign: 'center' })}>{r.difference_cents === null ? '—' : money(r.difference_cents)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {d.items.map(function (it, i) { var to = AREA_SECTION[it.area]; return <div key={i} style={{ display: 'flex', gap: 10, padding: '7px 0', borderBottom: '1px solid ' + C.line, fontSize: 14, alignItems: 'baseline' }}><span style={Object.assign(block(color[it.level]), { minWidth: 56, textAlign: 'center' })}>{word[it.level]}</span><span style={{ color: C.dim, minWidth: 160 }}>{it.area}</span><span style={{ flex: 1 }}>{it.text}</span>
      {to && canOpen(to) && <button type="button" style={Object.assign({}, ctl, { padding: '3px 8px', fontSize: 12 })} onClick={function () { props.onOpen(to, to === 'income_expenses' ? { categoryFocus: it.area === 'Uncategorised' ? 'uncategor' : '', period: d.year_from && d.year_to ? { from: d.year_from, to: d.year_to } : null } : null); }}>{to === 'income_expenses' ? 'Review Hub categories' : 'Open'} →</button>}</div>; })}</div>;
}

// ---------- KTC Internal view (Max 12 Dec 2026: "there still has to be that button that we can show with the internal P&L, which shows me the
// breakdown"). The switch shows only when the server said this person may see it (internal_allowed); the server decides, this only shows. ----------
var GOLD_TAG = { display: 'inline-block', background: C.gold, color: '#000', padding: '2px 7px', fontSize: 12, fontWeight: 800, marginLeft: 6, lineHeight: '16px' };
export function ViewSwitch(props) {
  var v = props.view === 'internal' ? 'internal' : 'tax';
  return <div data-testid="tp-view-switch" style={{ margin: '10px 0 6px' }}>
    <span role="group" aria-label="Tax view or Internal view" style={{ display: 'inline-flex', verticalAlign: 'middle' }}>
      {[['tax', 'Tax view'], ['internal', 'Internal view']].map(function (b) { return <button key={b[0]} type="button" aria-pressed={v === b[0]} disabled={props.busy === true} onClick={function () { props.onPick(b[0]); }} style={Object.assign({}, ctl, { marginRight: -1, fontWeight: 700 }, v === b[0] ? on : {})}>{b[1]}</button>; })}
    </span>
    {v === 'tax' && <span style={{ color: C.dim, fontSize: 13, marginLeft: 10 }}>As filed: money KTC sent to RTM stays one Professional fees line.</span>}
    {v === 'internal' && <div style={{ background: C.gold, color: '#000', fontWeight: 800, padding: '6px 10px', marginTop: 8 }}>{INTERNAL_NOTE}</div>}
  </div>;
}
// the Internal view in three numbers (Max 12 Dec 2026, Period Stats' rule): sent to RTM, KTC's bills RTM paid, what stays Professional fees
export function InternalSummary(props) {
  var s = props.s || {}; var accs = Object.keys(s.accounts || {}).sort(); var r = s.remainder_minor || 0;
  function tile(label, v, sub) {
    return <div style={{ background: C.panel, border: '1px solid ' + C.line, borderTop: '3px solid ' + C.gold, padding: '8px 12px', minWidth: 180, flex: '1 1 180px' }}>
      <div style={{ color: C.dim, fontSize: 11, fontWeight: 800, letterSpacing: 0.6, textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 3, fontVariantNumeric: 'tabular-nums', color: v < 0 ? '#f87171' : C.text }}>{money(v)}</div>
      {sub && <div style={{ color: C.dim, fontSize: 12, marginTop: 2 }}>{sub}</div>}</div>;
  }
  return <div data-testid="tp-internal-summary" style={{ margin: '8px 0 12px' }}>
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      {tile('Sent to RTM', s.sent_minor, accs.length ? 'taken out of ' + accs.join(', ') : 'nothing in these dates')}
      {tile('Bills paid via RTM', s.covered_minor, s.bills ? s.bills + (s.bills === 1 ? ' payment' : ' payments') + ' on KTC bills, in their own categories' : 'none marked in these dates')}
      {tile(r < 0 ? 'Professional Fees adjustment' : 'Stays Professional fees', r, 'sent − bills paid via RTM')}
    </div>
    <div data-testid="tp-internal-bridge" style={{ fontSize: 14, fontWeight: 700, marginTop: 8 }}>{internalBridgeWords(s)}</div>
  </div>;
}
// an answer with its internal rows → what the screen and the downloads show in the Internal view (marked on every page and file)
export function internalShown(j) {
  return Object.assign({}, j, { data: j.internal.data, internal_view: true, segments: (j.segments || []).concat(j.internal.segment ? [j.internal.segment] : []),
    notes: [INTERNAL_NOTE].concat(j.internal.notes || []).concat(j.notes || []), basis: j.basis + ' · Internal view (not for the tax return)' });
}

// ---------- one report: heading, where it comes from, downloads, the report ----------
export function ReportView(props) {
  var res = props.res; var ctx = props.ctx; var co = TP_COMPANIES[res.company];
  var key = res.report;
  // KTC Internal view: read from the server on the first click (it checks again), never kept across companies, periods or bases
  var mayInternal = key === 'profit_loss' && res.company === 'ktc' && res.internal_allowed === true;
  var [view, setView] = useState(props.startView === 'internal' ? 'internal' : 'tax');
  var [inner, setInner] = useState(props.startInternal || null);
  var [innerErr, setInnerErr] = useState(''); var [innerBusy, setInnerBusy] = useState(false);
  var innerNo = useRef(0); var shownFor = useRef(res);
  useEffect(function () {
    var old = shownFor.current;
    if (old === res) return;
    shownFor.current = res;
    innerNo.current++;
    if (mayInternal && view === 'internal' && old.company === res.company && old.report === res.report &&
        old.from === res.from && old.to === res.to && old.basis_key === res.basis_key) {
      pick('internal', true);
      return;
    }
    setView('tax'); setInner(null); setInnerErr(''); setInnerBusy(false);
  }, [res]); // eslint-disable-line react-hooks/exhaustive-deps
  function pick(v, refresh) {
    if (v !== 'internal') { setView('tax'); return; }
    setView('internal'); if (!refresh && (inner || innerBusy)) { return; }
    var n = ++innerNo.current; setInnerBusy(true); setInnerErr('');
    ctx.ask('profit_loss', { internal: true }, { from: res.from, to: res.to }, true).then(function (j) {
      if (n !== innerNo.current) { return; }
      setInnerBusy(false);
      if (j && j.ok && j.company === res.company && j.internal && j.internal.data) { setInner(j); } else { setInner(null); setInnerErr((j && j.error) || 'The Internal view could not be read.'); }
    });
  }
  var internalOn = mayInternal && view === 'internal';
  var shown = internalOn && inner ? internalShown(inner) : res;
  var waiting = internalOn && !inner;
  return <div>
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <h2 style={{ fontSize: 20, margin: 0 }}>{reportName(res)}</h2>
      {internalOn && <span style={GOLD_TAG}>Internal view</span>}
      <span style={{ color: C.dim, fontSize: 14 }}>{co.short} · {res.from} to {res.to}{res.as_of && res.as_of !== res.to ? ' · as of ' + res.as_of : ''}{co.both_bases && res.basis_key ? ' · ' + TP_BASES[res.basis_key] + ' basis' : ''}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {shown.data && !waiting && <button type="button" style={ctl} onClick={function () { ctx.onExcel(shown); }}>Download Excel</button>}
        {shown.data && !waiting && <button type="button" style={ctl} onClick={function () { ctx.onPdf(shown); }}>Download PDF</button>}
        {props.extraButtons}
      </span>
    </div>
    {REPORT_WORDS[key] && <div style={{ color: C.dim, fontSize: 14, marginTop: 4 }}>{REPORT_WORDS[key]}{res.data && /^(profit_loss|pnl_months|pnl_compare|balance_sheet|trial_balance|cash_flow)$/.test(res.report) ? (internalOn ? ' ' + INTERNAL_OPENS + ' Nothing moves in the Internal view.' : ' Click any amount to see the lines behind it.') : ''}</div>}
    {mayInternal && <ViewSwitch view={view} onPick={pick} busy={innerBusy} />}
    {waiting && innerBusy && <div role="status" style={{ color: C.dim, margin: '8px 0' }}>Reading the Internal view…</div>}
    {waiting && innerErr && <div role="alert" style={{ background: C.gap, color: '#fff', padding: '8px 12px', margin: '8px 0', fontWeight: 600 }}>{innerErr}</div>}
    {internalOn && inner && <InternalSummary s={inner.internal.summary} />}
    {!waiting && <Sources res={shown} />}
    {!waiting && !shown.data && !shown.restricted && <div style={{ color: '#fcd34d', fontSize: 14 }}>Not available for this company and date — see the notes above.</div>}
    {!waiting && shown.data && res.report === 'profit_loss' && <Pnl key={internalOn ? 'internal' : 'tax'} d={shown.data} res={shown} ctx={ctx} internal={internalOn} />}
    {res.data && res.report === 'pnl_months' && <PnlColumns d={res.data} res={res} ctx={ctx} />}
    {res.data && res.report === 'pnl_compare' && <PnlColumns d={res.data} res={res} ctx={ctx} compare />}
    {res.data && res.report === 'balance_sheet' && <Sections d={res.data} res={res} ctx={ctx} />}
    {res.data && res.report === 'trial_balance' && <Tb d={res.data} res={res} ctx={ctx} />}
    {res.data && res.report === 'general_ledger' && <Gl d={res.data} />}
    {res.data && res.report === 'aging' && <div><AgingTable title="Customers who owe us (AR)" party="Customer" a={res.data.ar} restricted={res.data.ar_restricted === true} /><AgingTable title="Vendors we owe (AP)" party="Vendor" a={res.data.ap} /></div>}
    {res.data && res.report === 'cash_flow' && <CashFlow d={res.data} res={res} ctx={ctx} />}
    {res.data && res.report === 'sales_by_customer' && <SalesTable d={res.data} />}
    {res.data && res.report === 'readiness' && <Readiness d={res.data} onOpen={ctx.onOpen} canOpen={ctx.canOpen} />}
  </div>;
}
