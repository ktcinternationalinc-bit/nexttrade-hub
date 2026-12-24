'use client';
// v55.83-AIT — CUSTOMER MONEY IN & OUT (Max, 23 Dec 2026: "how much money he paid last week or this week ... he was invoiced something and
// then he put in this amount"). Finance · Accounting · Customer ledger · "In & out".
// All customers: who paid in the dates. One customer: every invoice and every deposit, one line each, with the balance after it.
// Money that is on no invoice yet is in the yellow box. The figures come from /api/accounting/customer-in-out (READ ONLY).
import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import InvoicePeek from './InvoicePeek';
import { todayET, fmtET } from '../lib/et-time';
import { PERIODS, periodDates } from '../lib/customer-in-out';

var INK = '#0f172a'; var SUB = '#334155'; var LINE = '#cbd5e1'; var RED = '#991b1b'; var GREEN = '#065f46'; var BLUE = '#1e40af';
export function usd(v) { if (v === null || v === undefined) { return 'Restricted'; } return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export function shortDay(d) { return d ? fmtET(d + 'T12:00:00Z', 'date') : ''; }
export function balanceText(v) { return v === null || v === undefined ? 'not shown' : v < 0 ? usd(-v) + ' credit' : usd(v); }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }
function rangeText(r) { return r.from && r.to ? shortDay(r.from) + ' to ' + shortDay(r.to) : r.from ? 'From ' + shortDay(r.from) : r.to ? 'Up to ' + shortDay(r.to) : 'All dates'; }

// what one ledger line says. forCustomer = the printed copy: never the bank's words, never another customer's part.
export function lineText(e, forCustomer) {
  if (e.kind === 'invoice') { return 'Invoice ' + e.number + (e.release ? ' · release ' + e.release : ''); }
  if (e.kind === 'wave') { return (forCustomer ? 'Payments on invoice ' + e.number + ' (before June 2026)' : 'Invoice ' + e.number + ': paid in Wave before the Hub, date not recorded'); }
  if (e.kind === 'closed') { return 'Invoice ' + e.number + (forCustomer ? ': closed' : ': closed, no payment recorded'); }
  if (e.kind === 'settled') { return 'Invoice ' + e.number + ': settled, nothing more due'; }
  var on = (e.pieces || []).filter(function (p) { return p.amount; }); var now = on.filter(function (p) { return !p.older; });
  var parts = now.map(function (p, i) { return (i ? '' : now.length === 1 ? 'invoice ' : 'invoices ') + p.number + ' (' + usd(p.amount) + ')'; }).concat(on.filter(function (p) { return p.older; }).map(function (p) { return 'an older invoice (' + usd(p.amount) + ')'; }));
  return 'Payment received' + (parts.length ? ' for ' + parts.join(', ') : '') + (e.credit ? (parts.length ? ' + ' : ': ') + usd(e.credit) + ' kept as credit' : '') + (forCustomer ? '' : checkText(e) ? ' [' + checkText(e) + ']' : '');
}
// a deposit that does not add up: what is wrong, and that it is not counted
export function checkText(e) {
  if (e.check) { return 'Not counted: something is wrong with the bank line of this payment. Somebody who can see that bank account must check it.'; }
  if (e.no_money > 0 && e.problem) { return usd(e.no_money) + ' is not counted: the bank line it was matched to ' + e.problem + '. Check it in Bank review & matching.'; }
  if (e.no_money > 0) { return usd(e.no_money) + ' more was written on invoices or kept as credit than this deposit brought in. It is not counted. Check it in Bank review & matching.'; }
  return '';
}

function Card(p) {
  return <div className="px-3 py-2" style={{ background: p.bg || '#ffffff', color: p.ink || INK, border: '1px solid ' + (p.line || LINE) }}>
    <div className="text-[11px] font-bold">{p.label}</div>
    <div className="text-lg font-extrabold tabular-nums">{p.value}</div>
    {p.note && <div className="text-[11px]">{p.note}</div>}
  </div>;
}
function Warn(p) { return <div className="text-[12px] font-bold p-2" style={{ color: '#78350f', background: '#fef3c7', border: '1px solid #f59e0b' }}>{p.children}</div>; }
var HEAD = { background: INK, color: '#ffffff', position: 'sticky', top: 0 };
// WIDE = only where there is room (a computer); NARROW = only on a phone, where every line says date and amount in fewer columns
var WIDE = ' hidden md:table-cell'; var NARROW = ' md:hidden';
function Th(p) { return <th className={'px-2 py-2 font-bold ' + (p.right ? 'text-right' : 'text-left') + (p.cls || ' whitespace-nowrap')}>{p.children}</th>; }
function afterText(d, today) { return !d.to || (today && d.to >= today) ? 'Owes now' : 'Owed after ' + shortDay(d.to); }

export function OneCustomer(p) {
  var d = p.data; var onInvoice = p.onInvoice;
  function inv(id, text) { return <button type="button" onClick={function () { onInvoice(id); }} className="underline font-bold text-left" style={{ color: BLUE }}>{text}</button>; }
  function what(e) {
    if (e.kind === 'invoice') { return <span>{inv(e.invoice_id, 'Invoice ' + e.number)}{e.release ? ' · release ' + e.release : ''}</span>; }
    if (e.kind !== 'deposit') { return <span style={{ color: SUB }}>{lineText(e)}</span>; }
    return <div>
      <div><b style={{ color: e.in ? GREEN : RED }}>{e.in ? 'Payment received' : 'Payment to check'}</b>{e.pieces.length ? ' for ' + (e.pieces.length === 1 ? 'invoice ' : 'invoices ') : ''}
        {e.pieces.map(function (x, i) { return <span key={(x.invoice_id || 'old') + i}>{i ? ', ' : ''}{x.older ? 'from before the dates you can see' : inv(x.invoice_id, x.number)}{(e.pieces.length > 1 || e.credit > 0) && x.amount ? ' ' + usd(x.amount) : ''}</span>; })}
        {e.credit > 0 && <b style={{ color: BLUE }}>{(e.pieces.length ? ' + ' : ': ') + usd(e.credit) + ' kept as credit'}</b>}</div>
      {(e.words || e.elsewhere > 0) && <div className="text-[11px]" style={{ color: SUB }}>{e.words}{e.elsewhere > 0 ? (e.words ? ' · ' : '') + 'the deposit was ' + usd(e.deposit_total) + ', the other ' + usd(e.elsewhere) + ' is not on this customer' : ''}</div>}
      {checkText(e) && <div className="text-[11px] font-bold" style={{ color: RED }}>{'⚠ ' + checkText(e)}</div>}
    </div>;
  }
  var bal = d.opening !== null;
  return <div className="space-y-2">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
      <Card label={d.from ? 'Owed on ' + shortDay(d.from) : 'Owed at the start'} value={d.opening === null ? 'Not shown' : balanceText(d.opening)} />
      <Card label="Invoiced in these dates" value={usd(d.invoiced)} note={plural(d.invoices, 'invoice')} />
      <Card label="Paid in these dates" value={usd(d.paid)} note={plural(d.deposits, 'payment')} bg="#d1fae5" line="#059669" ink="#064e3b" />
      <Card label={afterText(d, p.today)} value={d.closing === null ? 'Not shown' : balanceText(d.closing)} bg={d.closing > 0 ? '#fee2e2' : '#ffffff'} line={d.closing > 0 ? '#dc2626' : LINE} ink={d.closing > 0 ? '#7f1d1d' : INK} />
    </div>
    {d.to_check > 0 && <div className="text-[13px] font-bold p-2" data-testid="in-out-to-check" style={{ color: '#7f1d1d', background: '#fee2e2', border: '2px solid #dc2626' }}>{'⚠ ' + plural(d.to_check, 'payment') + ' on this page ' + (d.to_check === 1 ? 'does' : 'do') + ' not add up with the bank. Look at the red lines before you print or send this: the balance may be wrong.'}</div>}
    <div className="overflow-auto" style={{ border: '1px solid ' + LINE, maxHeight: '70vh' }}>
      <table className="w-full text-[13px]" style={{ color: INK, background: '#ffffff' }}>
        <thead><tr style={HEAD}><Th cls={WIDE}>Date</Th><Th>What</Th><Th right cls={WIDE}>Invoiced</Th><Th right cls={WIDE}>Paid</Th><Th right cls={NARROW}>Amount</Th>{bal && <Th right>Balance</Th>}</tr></thead>
        <tbody>
          {bal && <tr style={{ background: '#e2e8f0', fontWeight: 700 }}><td className={'px-2 py-2 whitespace-nowrap' + WIDE}>{shortDay(d.from) || 'Start'}</td><td className="px-2 py-2">Balance before these dates</td><td className={WIDE} /><td className={WIDE} /><td className={NARROW} /><td className="px-2 py-2 text-right tabular-nums">{balanceText(d.opening)}</td></tr>}
          {d.lines.map(function (e, i) { var dep = e.kind === 'deposit';
            return <tr key={i} data-kind={e.kind} style={{ background: dep ? (e.in ? '#ecfdf5' : '#fef2f2') : '#ffffff', borderTop: '1px solid ' + LINE }}>
              <td className={'px-2 py-2 whitespace-nowrap align-top' + WIDE}>{shortDay(e.date) || 'No date'}</td>
              <td className="px-2 py-2 align-top"><div className={'text-[11px] font-bold' + NARROW}>{shortDay(e.date) || 'No date'}</div>{what(e)}</td>
              <td className={'px-2 py-2 text-right tabular-nums align-top' + NARROW} style={{ color: dep ? GREEN : INK, fontWeight: dep ? 800 : 400 }}>{e.out || e.in ? usd(e.out || e.in) : ''}<div className="text-[11px]">{e.out ? 'invoiced' : dep ? (e.in ? 'paid' : 'not counted') : 'taken off'}</div></td>
              <td className={'px-2 py-2 text-right tabular-nums align-top' + WIDE}>{e.out ? usd(e.out) : ''}</td>
              <td className={'px-2 py-2 text-right tabular-nums align-top' + WIDE} style={{ color: dep ? GREEN : SUB, fontWeight: dep ? 800 : 400 }}>{e.in ? usd(e.in) : ''}</td>
              {bal && <td className="px-2 py-2 text-right tabular-nums align-top font-bold" style={{ color: e.balance > 0 ? INK : GREEN }}>{balanceText(e.balance)}</td>}
            </tr>; })}
          {!d.lines.length && <tr><td colSpan={bal ? 5 : 4} className="px-3 py-5 text-center" style={{ color: SUB }}>No invoice and no payment in these dates.</td></tr>}
          {bal && <tr style={{ background: '#e2e8f0', fontWeight: 800, borderTop: '2px solid #64748b' }}><td className={'px-2 py-2 whitespace-nowrap' + WIDE}>{shortDay(d.to) || 'End'}</td><td className="px-2 py-2">Balance after these dates</td><td className={NARROW} /><td className={'px-2 py-2 text-right tabular-nums' + WIDE}>{usd(d.invoiced)}</td>
            <td className={'px-2 py-2 text-right tabular-nums' + WIDE} style={{ color: GREEN }}>{usd(d.paid)}</td><td className="px-2 py-2 text-right tabular-nums">{balanceText(d.closing)}</td></tr>}
        </tbody>
      </table>
    </div>
    {(d.wave > 0 || d.closed > 0 || d.settled > 0) && <div className="text-[12px] p-2" style={{ color: INK, background: '#f1f5f9', border: '1px solid ' + LINE }}>
      {'Not in “Paid”: '}{[d.wave > 0 ? usd(d.wave) + ' paid in Wave before the Hub (the date was not recorded, so it stands on the invoice’s own date)' : '', d.closed > 0 ? usd(d.closed) + ' closed without a payment' : '', d.settled > 0 ? usd(d.settled) + ' settled' : ''].filter(Boolean).join(' · ')}</div>}
    {d.other_currency_invoices > 0 && <Warn>{plural(d.other_currency_invoices, 'invoice') + ' of these dates ' + (d.other_currency_invoices === 1 ? 'is' : 'are') + ' in another currency and not on this page.'}</Warn>}
    {d.floor && <Warn>{'You see from ' + shortDay(d.floor) + ' on. Balances are not shown, because they also count older invoices.'}</Warn>}
    {d.restricted && <Warn>Totals and balances are shown to people with “Managerial accounting insight”.</Warn>}
  </div>;
}

export function AllCustomers(p) {
  var d = p.data; var u = p.unmatched; var t = d.totals;
  return <div className="space-y-2">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
      {t && <Card label="Paid in these dates" value={usd(t.paid)} note={plural(t.deposits, 'deposit') + ' from ' + plural(t.paying, 'customer')} bg="#d1fae5" line="#059669" ink="#064e3b" />}
      {t && <Card label="Invoiced in these dates" value={usd(t.invoiced)} note={plural(t.invoices, 'invoice')} />}
      {u && <Card label="Came in, on no invoice yet" value={usd(u.sure_total)} note={plural(u.sure.length, 'deposit') + ' to match'} bg={u.sure.length ? '#fef3c7' : '#ffffff'} line={u.sure.length ? '#f59e0b' : LINE} ink={u.sure.length ? '#78350f' : INK} />}
    </div>
    <div className="overflow-auto" style={{ border: '1px solid ' + LINE, maxHeight: '70vh' }}>
      <table className="w-full text-[13px]" style={{ color: INK, background: '#ffffff' }}>
        <thead><tr style={HEAD}><Th>Customer</Th><Th right>Paid</Th><Th right cls={WIDE}>Last payment</Th><Th right>Invoiced</Th>{!d.restricted && !d.floor && <Th right cls=" ">{afterText(d, p.today)}</Th>}</tr></thead>
        <tbody>
          {d.rows.map(function (r, i) { return <tr key={r.customer_id || 'none'} data-row={r.name} onClick={function () { if (r.customer_id) { p.onPick(r.customer_id); } }} title={r.customer_id ? 'Open the ledger of ' + r.name : ''} style={{ background: r.deposits ? '#ecfdf5' : (i % 2 ? '#f8fafc' : '#ffffff'), borderTop: '1px solid ' + LINE, cursor: r.customer_id ? 'pointer' : 'default' }}>
            <td className="px-2 py-2 font-bold">{r.customer_id ? <button type="button" className="underline text-left" style={{ color: BLUE }}>{r.name}</button> : r.name}{r.to_check > 0 && <span style={{ color: RED }}>{' ⚠ ' + plural(r.to_check, 'payment') + ' to check, open it'}</span>}</td>
            <td className="px-2 py-2 text-right tabular-nums font-extrabold" style={{ color: r.deposits ? GREEN : SUB }}>{r.deposits ? usd(r.paid) : '—'}{r.deposits > 1 && <div className="text-[11px] font-normal" style={{ color: SUB }}>{r.deposits + ' payments'}</div>}{r.last_paid && <div className={'text-[11px] font-normal' + NARROW} style={{ color: SUB }}>{shortDay(r.last_paid)}</div>}</td>
            <td className={'px-2 py-2 text-right whitespace-nowrap' + WIDE}>{shortDay(r.last_paid) || '—'}</td>
            <td className="px-2 py-2 text-right tabular-nums">{r.invoices ? usd(r.invoiced) : '—'}{r.invoices > 1 && <div className="text-[11px]" style={{ color: SUB }}>{r.invoices + ' invoices'}</div>}</td>
            {!d.restricted && !d.floor && <td className="px-2 py-2 text-right tabular-nums font-bold" style={{ color: r.balance > 0 ? RED : GREEN }}>{balanceText(r.balance)}</td>}
          </tr>; })}
          {!d.rows.length && <tr><td colSpan={5} className="px-3 py-5 text-center" style={{ color: SUB }}>Nobody was invoiced and nobody paid in these dates.</td></tr>}
          {t && d.rows.length > 0 && <tr style={{ background: '#e2e8f0', fontWeight: 800, borderTop: '2px solid #64748b' }}><td className="px-2 py-2">{'All ' + plural(t.customers, 'customer')}</td><td className="px-2 py-2 text-right tabular-nums" style={{ color: GREEN }}>{usd(t.paid)}</td><td className={WIDE} /><td className="px-2 py-2 text-right tabular-nums">{usd(t.invoiced)}</td>{!d.floor && <td />}</tr>}
        </tbody>
      </table>
    </div>
    {t && t.wave > 0 && <div className="text-[12px] p-2" style={{ color: INK, background: '#f1f5f9', border: '1px solid ' + LINE }}>{'Not in “Paid”: ' + usd(t.wave) + ' on the invoices of these dates was paid in Wave before the Hub, and the day it was paid was not recorded.'}</div>}
    {d.floor && <Warn>{'You see from ' + shortDay(d.floor) + ' on. Balances are not shown, because they also count older invoices.'}</Warn>}
    {d.restricted && <Warn>Amounts are shown to people with “Managerial accounting insight”.</Warn>}
    {u && <Unmatched data={u} />}
    {!u && p.note && <Warn>{p.note}</Warn>}
  </div>;
}

export function Unmatched(p) {
  var u = p.data; if (!u.sure.length && !u.unsorted.length) { return null; }
  function table(rows) {
    return <div className="overflow-auto"><table className="w-full text-[13px]" ><tbody>{rows.map(function (x, i) { return <tr key={i} style={{ borderTop: '1px solid #f59e0b' }}>
      <td className="px-2 py-1.5 whitespace-nowrap">{shortDay(x.date)}</td><td className="px-2 py-1.5">{x.words}</td>
      <td className="px-2 py-1.5 text-right tabular-nums font-extrabold whitespace-nowrap">{usd(x.left)}{x.left !== x.amount && <div className="text-[11px] font-normal">{'left of ' + usd(x.amount)}</div>}</td></tr>; })}</tbody></table></div>;
  }
  return <div className="p-3 space-y-2" data-testid="in-out-unmatched" style={{ background: '#fef3c7', border: '2px solid #f59e0b', color: '#451a03' }}>
    {u.sure.length > 0 && <div><div className="font-extrabold">{'Came in, but on no invoice yet: ' + plural(u.sure.length, 'deposit') + (u.sure_total === null ? '' : ', ' + usd(u.sure_total))}</div>
      <div className="text-[12px]">These are on nobody’s ledger until somebody matches them. To match one: left menu, Bank, then Bank review & matching.</div>{table(u.sure)}</div>}
    {u.unsorted.length > 0 && <details><summary className="cursor-pointer font-bold">{plural(u.unsorted.length, 'more deposit') + ' nobody has sorted yet' + (u.unsorted_total === null ? '' : ', ' + usd(u.unsorted_total)) + '. They may not be from a customer. Show them'}</summary>{table(u.unsorted)}</details>}
  </div>;
}

function esc(x) { return String(x === null || x === undefined ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
// the paper: one customer's copy can go to the customer; the list of all customers is for the office
export function printHtml(out, today) {
  var one = out.mode === 'one'; var d = one ? out.one : out.all; var bal = one ? d.opening !== null : !d.restricted && !d.floor; var rows = '';
  function r(cells, cls) { rows += '<tr' + (cls ? ' class="' + cls + '"' : '') + '>' + cells.map(function (c, i) { return '<td' + (i >= (one ? 2 : 1) ? ' class="r"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>'; }
  if (one) {
    if (bal) { r([shortDay(d.from), 'Balance before', '', '', balanceText(d.opening)], 'b'); }
    d.lines.forEach(function (e) { if (e.kind === 'deposit' && !e.in) { return; } r([shortDay(e.date), lineText(e, true), e.out ? usd(e.out) : '', e.in ? usd(e.in) : ''].concat(bal ? [balanceText(e.balance)] : [])); });
    if (bal) { r([shortDay(d.to || today), 'Balance after', '', '', balanceText(d.closing)], 'b'); }
  } else {
    d.rows.forEach(function (x) { r([x.name, x.deposits ? usd(x.paid) : '', shortDay(x.last_paid), x.invoices ? usd(x.invoiced) : ''].concat(bal ? [balanceText(x.balance)] : [])); });
    if (d.totals) { r(['All ' + d.totals.customers + ' customers', usd(d.totals.paid), '', usd(d.totals.invoiced)].concat(bal ? [''] : []), 'b'); }
  }
  var head = one ? ['Date', 'What', 'Invoiced', 'Paid'] : ['Customer', 'Paid', 'Last payment', 'Invoiced']; if (bal) { head.push('Balance'); }
  return '<html><head><title>' + esc(one ? d.name + ' - invoices and payments' : 'Customers - invoices and payments') + '</title><style>body{font-family:Arial,sans-serif;color:#0f172a;padding:24px}h1{margin:0;font-size:20px}table{width:100%;border-collapse:collapse;margin-top:12px;font-size:12px}th,td{border:1px solid #94a3b8;padding:5px 8px;vertical-align:top}th{background:#e2e8f0;text-align:left}.r{text-align:right;white-space:nowrap}.b td{font-weight:bold;background:#f1f5f9}thead{display:table-header-group}tr{page-break-inside:avoid}</style></head><body>'
    + '<h1>KTC International</h1><div style="font-size:14px;margin-top:6px"><b>' + esc(one ? d.name : 'All customers') + '</b><br>Invoices and payments, ' + esc(rangeText(d)) + ', US dollars</div>'
    + '<table><thead><tr>' + head.map(function (h, i) { return '<th' + (i >= (one ? 2 : 1) ? ' class="r"' : '') + '>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></body></html>';
}
export function sheetRows(out) {
  if (out.mode === 'one') {
    var d = out.one; var bal = d.opening !== null; var a = [['Date', 'What', 'Invoiced', 'Paid'].concat(bal ? ['Balance'] : [])];
    if (bal) { a.push([d.from || '', 'Balance before', '', '', d.opening]); }
    d.lines.forEach(function (e) { a.push([e.date, lineText(e, false), e.out || '', e.in || ''].concat(bal ? [e.balance] : [])); });
    if (bal) { a.push([d.to || '', 'Balance after', '', '', d.closing]); } return a;
  }
  var v = out.all; var b2 = !v.restricted && !v.floor;
  return [['Customer', 'Paid', 'Payments', 'Last payment', 'Invoiced', 'Invoices'].concat(b2 ? ['Balance'] : [])].concat(v.rows.map(function (r) {
    return [r.name, r.paid === null ? 'Restricted' : r.paid, r.deposits, r.last_paid || '', r.invoiced === null ? 'Restricted' : r.invoiced, r.invoices].concat(b2 ? [r.balance] : []); }));
}

export default function CustomerInOut(props) {
  var userProfile = props.userProfile; var toast = props.toast;
  var s1 = useState('week'); var period = s1[0]; var setPeriod = s1[1];
  var s2 = useState(''); var from = s2[0]; var setFrom = s2[1];
  var s3 = useState(''); var to = s3[0]; var setTo = s3[1];
  var s4 = useState(props.customerId || null); var cust = s4[0]; var setCust = s4[1];
  var s5 = useState(null); var out = s5[0]; var setOut = s5[1];
  var s6 = useState(true); var busy = s6[0]; var setBusy = s6[1];
  var s7 = useState(''); var err = s7[0]; var setErr = s7[1];
  var s8 = useState(''); var search = s8[0]; var setSearch = s8[1];
  var s9 = useState(null); var peek = s9[0]; var setPeek = s9[1];
  var names = useRef([]); var turn = useRef(0);

  function load(pr, f, t, c) {
    var rng = pr === 'custom' ? { from: f, to: t } : periodDates(pr, todayET()); var mine = ++turn.current; // the answer of an older click never replaces a newer one
    setBusy(true); setErr('');
    return supabase.auth.getSession().then(function (sres) {
      var token = sres && sres.data && sres.data.session ? sres.data.session.access_token : '';
      return fetch('/api/accounting/customer-in-out', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify({ user_id: userProfile && userProfile.id, customer_id: c || null, date_from: rng.from || null, date_to: rng.to || null }) });
    }).then(function (r) { return r.json(); })
      .then(function (j) { if (mine !== turn.current) { return; } if (!j || j.ok !== true) { setOut(null); setErr((j && j.error) || 'The report could not be loaded.'); } else { names.current = j.customers || []; setOut(j); } setBusy(false); })
      .catch(function () { if (mine !== turn.current) { return; } setOut(null); setErr('The report could not be loaded. Check the internet connection and try again.'); setBusy(false); });
  }
  useEffect(function () { load(period, from, to, cust); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function pickPeriod(k) {
    if (k === 'custom') { var now = periodDates(period === 'custom' ? 'week' : period, todayET()); var f = from || now.from; var t = to || now.to; setFrom(f); setTo(t); setPeriod('custom'); load('custom', f, t, cust); return; }
    setPeriod(k); load(k, from, to, cust);
  }
  function pickDates(f, t) { setFrom(f); setTo(t); if (!f || !t || f <= t) { load('custom', f, t, cust); } }
  function pickCust(id) { setCust(id); setSearch(''); load(period, from, to, id); }
  function print() { var w = window.open('', '_blank'); if (!w) { if (toast && toast.error) { toast.error('The browser blocked the print window. Allow pop-ups for the Hub.'); } return; } w.document.write(printHtml(out, todayET())); w.document.close(); w.focus(); w.print(); }
  function excel() {
    import('xlsx').then(function (XLSX) {
      var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheetRows(out)), 'In and out');
      if (out.mode === 'all' && out.unmatched && out.unmatched.sure.length) { XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Date', 'Bank text', 'Not matched yet', 'Deposit']].concat(out.unmatched.sure.map(function (x) { return [x.date, x.words, x.left, x.amount]; }))), 'On no invoice yet'); }
      var d = out.one || out.all; XLSX.writeFile(wb, ('in-and-out ' + (out.one ? d.name : 'all customers') + ' ' + (d.from || '') + ' ' + (d.to || '')).replace(/[^A-Za-z0-9 ._-]+/g, '-').trim() + '.xlsx');
    }).catch(function () { if (toast && toast.error) { toast.error('The Excel file could not be made. Try again.'); } });
  }
  var d = out ? (out.one || out.all) : null; var name = cust ? ((names.current.filter(function (c) { return c.id === cust; })[0] || {}).name || (out && out.one && out.one.name) || '') : '';
  var q = search.trim().toLowerCase(); var found = q ? names.current.filter(function (c) { return c.name.toLowerCase().indexOf(q) >= 0; }) : [];
  var btn = 'px-3 py-2 text-[13px] font-bold'; var badDates = period === 'custom' && from && to && from > to;
  function chip(on) { return on ? { background: INK, color: '#ffffff', border: '1px solid ' + INK } : { background: '#ffffff', color: INK, border: '1px solid #64748b' }; }
  return <div className="p-3 space-y-3" style={{ background: '#f8fafc', color: INK }}>
    <div className="flex items-center justify-between flex-wrap gap-2">
      <div><h2 className="text-lg font-extrabold" style={{ color: INK }}>{cust ? name || 'Customer' : 'All customers'}</h2>
        <div className="text-[12px]" style={{ color: SUB }}>{(d ? rangeText(d) + ' · ' : '') + 'invoiced and paid, US dollars'}</div></div>
      <div className="flex gap-2"><button type="button" disabled={!out || busy} onClick={print} className={btn} style={Object.assign({ opacity: !out || busy ? 0.5 : 1 }, chip(false))}>Print</button>
        <button type="button" disabled={!out || busy} onClick={excel} className={btn} style={Object.assign({ opacity: !out || busy ? 0.5 : 1 }, chip(false))}>Excel</button></div>
    </div>
    <div className="flex flex-wrap gap-2">{PERIODS.map(function (x) { return <button key={x[0]} type="button" onClick={function () { pickPeriod(x[0]); }} className={btn} style={chip(period === x[0])}>{x[1]}</button>; })}</div>
    {period === 'custom' && <div className="flex flex-wrap items-center gap-2 text-[13px] font-bold">
      <label>From <input type="date" value={from} onChange={function (e) { pickDates(e.target.value, to); }} className="nt-light px-2 py-1.5" style={{ background: '#ffffff', color: INK, border: '1px solid #64748b' }} /></label>
      <label>To <input type="date" value={to} onChange={function (e) { pickDates(from, e.target.value); }} className="nt-light px-2 py-1.5" style={{ background: '#ffffff', color: INK, border: '1px solid #64748b' }} /></label>
      {badDates && <span style={{ color: RED }}>The start date is after the end date.</span>}</div>}
    <div className="flex flex-wrap items-end gap-2">
      <button type="button" onClick={function () { pickCust(null); }} className={btn} style={chip(!cust)}>All customers</button>
      <div style={{ flex: '1 1 260px', maxWidth: 460 }}>
        <label className="block text-left text-[12px] font-bold" style={{ textAlign: 'left', color: INK }} htmlFor="in-out-find">Find a customer</label>
        <input id="in-out-find" value={search} onChange={function (e) { setSearch(e.target.value); }} placeholder="Type a customer name" aria-label="Find a customer" className="nt-light w-full px-3 py-2 text-[14px]" style={{ background: '#ffffff', color: INK, border: '1px solid #64748b' }} />
        {q && <div style={{ background: '#ffffff', border: '1px solid #64748b', maxHeight: 260, overflowY: 'auto' }}>
          {found.slice(0, 50).map(function (c) { return <button key={c.id} type="button" onClick={function () { pickCust(c.id); }} className="block w-full text-left px-3 py-2 text-[13px] font-bold" style={{ color: BLUE, borderTop: '1px solid ' + LINE }}>{c.name}</button>; })}
          {found.length === 0 && <div className="px-3 py-2 text-[13px]" style={{ color: SUB }}>No customer with that name.</div>}
          {found.length > 50 && <div className="px-3 py-2 text-[12px]" style={{ color: SUB }}>{(found.length - 50) + ' more. Type more of the name.'}</div>}
        </div>}
      </div>
    </div>
    {err && <div className="p-2 text-[13px] font-bold" style={{ color: '#7f1d1d', background: '#fee2e2', border: '1px solid #dc2626' }}>{err}</div>}
    {busy && <div className="text-[13px] font-bold" style={{ color: SUB }}>Loading…</div>}
    {out && <div style={{ opacity: busy ? 0.5 : 1 }}>
      {out.mode === 'one' ? <OneCustomer data={out.one} onInvoice={setPeek} today={todayET()} /> : <AllCustomers data={out.all} unmatched={out.unmatched} note={out.unmatched_note} onPick={pickCust} today={todayET()} />}
      {out.mode === 'one' && out.unmatched && out.unmatched.sure.length > 0 && <div className="mt-2"><Warn>{plural(out.unmatched.sure.length, 'deposit') + ' of these dates ' + (out.unmatched.sure.length === 1 ? 'is' : 'are') + ' on no invoice yet, so on nobody’s ledger. '}<button type="button" className="underline font-extrabold" onClick={function () { pickCust(null); }}>Show them</button></Warn></div>}
    </div>}
    <div className="text-[12px]" style={{ color: SUB }}>“Paid” is money that reached the bank, on the day the bank has it. Weeks run Monday to Sunday. Money sent back to a customer and returned checks are not linked to a customer in the Hub, so they are not on this page.</div>
    {peek && <InvoicePeek invoiceId={peek} onClose={function () { setPeek(null); }} />}
  </div>;
}
