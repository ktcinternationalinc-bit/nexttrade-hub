// v55.83-WY — customer balances TODAY: held for the customer (overpaid) and still owed by the customer (underpaid).
// Max, 21 Nov 2026. Never part of a profit figure and never part of the tax P&L: shown so it is not forgotten. Stateless: it
// shows what src/lib/customer-balances.js worked out on the server. Money is whole cents.
import React from 'react';

function money(c) { var v = (Number(c) || 0) / 100; return '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
var HELD = '#065f46'; var OWED = '#9a3412'; var SUB = '#64748b';

// One cell for the "By customer" table: two separate amounts, never netted.
// props: c (the customer's balance row or null), loading, error
export function BalanceCell(props) {
  if (props.loading) { return <span style={{ color: SUB }}>…</span>; }
  if (props.error) { return <span style={{ color: SUB }} title={props.error}>not loaded</span>; }
  var c = props.c;
  if (!c || (!c.held_cents && !c.owed_cents && !(c.recon || []).length)) { return <span style={{ color: SUB }}>—</span>; }
  return (
    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end' }}>
      {c.held_cents ? <span style={{ color: HELD, fontWeight: 700 }} title="Paid to us beyond their invoices — held for the customer, to return or apply">{'held ' + money(c.held_cents)}</span> : null}
      {c.owed_cents ? <span style={{ color: OWED, fontWeight: 700 }} title="Invoice balances not fully paid yet">{'owed ' + money(c.owed_cents)}</span> : null}
      {(c.recon || []).length ? <span style={{ color: '#b45309', fontSize: 10 }}>{(c.recon || []).length + ' to check'}</span> : null}
    </span>
  );
}

// 4 Dec 2026 (Max: "we need to place overpayments on invoices and keep track of the over or under payments by customers") —
// put one open credit on one of the same customer's unpaid invoices. The server (bank-write apply_credit) checks everything again.
export function ApplyCredit(props) { // v55.83-AHR — also used by Customers & balances ("Use credit")
  var h = props.h; var owed = props.owed || [];
  var first = owed.length ? owed[0].invoice_id : '';
  var si = React.useState(first); var pick = si[0]; var setInv = si[1];
  var row = null; owed.forEach(function (r) { if (r.invoice_id === pick) { row = r; } });
  if (!row && owed.length) { row = owed[0]; } // review nit — after a reload the picked invoice may be gone: fall back to what the list shows
  var inv = row ? row.invoice_id : '';
  var dflt = row && row.balance_cents !== undefined && row.balance_cents !== null ? Math.min(h.cents, row.balance_cents) : h.cents;
  var sa = React.useState(''); var amt = sa[0]; var setAmt = sa[1];
  var sb = React.useState(false); var busy = sb[0]; var setBusy = sb[1];
  var sm = React.useState(''); var msg = sm[0]; var setMsg = sm[1];
  if (!owed.length) { return <span style={{ color: SUB }}>{' — no unpaid invoice of this customer to put it on (return it by wire, or keep it for the next invoice)'}</span>; }
  function go(e) {
    e.stopPropagation(); if (busy) { return; }
    var dollars = amt === '' ? dflt / 100 : Number(amt);
    if (!(dollars > 0)) { setMsg('Enter an amount.'); return; }
    if (!window.confirm('Put ' + money(Math.round(dollars * 100)) + ' of this credit on invoice ' + ((row && row.number) || '') + '?\n\nIt is recorded as a payment from the same bank deposit (Wave will see that deposit paying both invoices when you push payments). You can undo it until it is pushed to Wave.')) { return; }
    setBusy(true); setMsg('');
    Promise.resolve(props.onApply({ credit_id: h.id, invoice_id: inv, amount: dollars })).then(function (j) { setBusy(false); if (j && j.ok) { setMsg('Done.'); } else { setMsg((j && j.error) || 'Not saved.'); } }, function (er) { setBusy(false); setMsg((er && er.message) || 'Not saved.'); });
  }
  return (
    <span onClick={function (e) { e.stopPropagation(); }} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap', marginLeft: 6 }}>
      <select value={inv} onChange={function (e) { setInv(e.target.value); setAmt(''); }} style={{ border: '1px solid #cbd5e1', fontSize: 11, padding: '1px 2px' }}>
        {owed.map(function (r) { return <option key={r.invoice_id} value={r.invoice_id}>{(r.number || 'invoice') + ' · ' + r.date + (r.balance_cents !== undefined && r.balance_cents !== null ? ' · owed ' + money(r.balance_cents) : '')}</option>; })}
      </select>
      <input value={amt} placeholder={(dflt / 100).toFixed(2)} onChange={function (e) { setAmt(e.target.value); }} style={{ width: 80, border: '1px solid #cbd5e1', fontSize: 11, padding: '1px 3px' }} title="Amount to put on the invoice (empty = the most it can take)" />
      <button type="button" disabled={busy} onClick={go} style={{ background: HELD, color: '#fff', fontWeight: 800, fontSize: 11, padding: '1px 8px', opacity: busy ? 0.5 : 1 }}>{busy ? 'Saving…' : 'Put on invoice'}</button>
      {msg ? <span style={{ color: msg === 'Done.' ? HELD : '#991b1b', fontWeight: 700 }}>{msg}</span> : null}
    </span>
  );
}

// The full panel: totals, one line per customer (open it for the invoices and credits), and money with no customer.
// props: data (the server answer), loading, error, onOpenInvoice(id), compact (true in the pop-up: totals + first customers)
export default function CustomerBalances(props) {
  var d = props.data; var open = React.useState(null); var opened = open[0]; var setOpened = open[1];
  var head = <div style={{ fontWeight: 800, fontSize: 12, color: '#0f172a' }}>Customer balances today <span style={{ fontWeight: 600, color: SUB }}>— not in the profit and not in the tax P&L; noted so nothing is forgotten</span></div>;
  if (props.loading) { return <div className="px-3 py-2 text-[11px]">{head}<div style={{ color: SUB }}>Loading…</div></div>; }
  if (props.error) { return <div className="px-3 py-2 text-[11px]">{head}<div style={{ color: '#991b1b' }}>{props.error}</div></div>; }
  if (!d) { return null; }
  var t = d.totals || {}; var list = d.customers || []; var shown = props.compact ? list.slice(0, 8) : list;
  function invoiceRef(row, color) {
    if (!props.onOpenInvoice) { return <b>{row.number || 'invoice'}</b>; }
    return <button type="button" onClick={function (e) { e.stopPropagation(); props.onOpenInvoice(row.invoice_id); }} style={{ color: color, fontWeight: 800, textDecoration: 'underline' }}>{row.number || 'invoice'}</button>;
  }
  return (
    <div className="px-3 py-2 text-[11px]" style={{ color: '#0f172a' }}>
      {head}
      <div style={{ color: SUB, marginBottom: 4 }}>{'Balances as they are today (' + (d.as_of || '') + '), not this month’s activity.' + (d.window_floor ? ' Only invoices and credits from ' + d.window_floor + ' on, the history you may see.' : '')}</div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
        <span><b style={{ color: HELD }}>{'Held for customers ' + money(t.held_cents)}</b></span>
        <span><b style={{ color: OWED }}>{'Still owed by customers ' + money(t.owed_cents)}</b>{' (part paid ' + money(t.owed_partly_cents) + ' · not paid at all ' + money(t.owed_unpaid_cents) + ')'}</span>
        {t.unidentified_cents ? <span><b>{'Customer not identified ' + money(t.unidentified_cents)}</b></span> : null}
        {t.recon_count ? <span style={{ color: '#b45309' }}><b>{t.recon_count + ' invoice(s) to check' + (t.over_cents ? ' (paid ' + money(t.over_cents) + ' more than their totals)' : '')}</b>{' — their own figures disagree, so they are left out of both amounts'}</span> : null}
        {t.applied_cents ? <span><b style={{ color: '#1d4ed8' }}>{'Credits already put on invoices ' + money(t.applied_cents)}</b></span> : null}
        {t.orphan_cents ? <span style={{ color: '#991b1b' }}><b>{'Credits to restore ' + money(t.orphan_cents)}</b>{' — their payment was voided on another screen'}</span> : null}
      </div>
      <table className="w-full"><tbody>
        {shown.map(function (c) { var k = c.customer_id || c.customer; var isO = opened === k; return [
          <tr key={k} onClick={function () { setOpened(isO ? null : k); }} style={{ borderTop: '1px solid #e2e8f0', cursor: 'pointer' }}>
            <td className="py-1">{(isO ? '▾ ' : '▸ ') + c.customer}</td>
            <td className="py-1 text-right" style={{ color: HELD }}>{c.held_cents ? 'held ' + money(c.held_cents) : ''}</td>
            <td className="py-1 text-right" style={{ color: OWED }}>{c.owed_cents ? 'owed ' + money(c.owed_cents) + ' (' + c.owed.length + ' invoice' + (c.owed.length === 1 ? '' : 's') + (c.owed_partly_cents ? ', ' + money(c.owed_partly_cents) + ' short-paid' : '') + ')' : ''}{c.over_cents ? <div style={{ color: '#b45309', fontSize: 10 }}>{'overpaid invoices ' + money(c.over_cents) + ' — to check'}</div> : null}</td>
          </tr>,
          isO ? <tr key={k + ':x'}><td colSpan={3} style={{ background: '#f8fafc', padding: 4 }}>
            {c.owed.map(function (r) { return <div key={r.invoice_id} style={{ display: 'flex', gap: 8 }}>{invoiceRef(r, '#1d4ed8')}<span>{r.date + (r.total_cents !== undefined ? ' · total ' + money(r.total_cents) + ' · paid ' + money(r.paid_cents) : '') + ' · '}<b style={{ color: OWED }}>{'owed ' + money(r.balance_cents)}</b>{(r.partly ? ' · part paid' : ' · not paid') + (r.age_days !== null && r.age_days !== undefined ? ' · ' + r.age_days + ' days' : '')}</span></div>; })}
            {c.held.map(function (h) { return <div key={h.kind + h.id}><b style={{ color: HELD }}>{'held ' + money(h.cents)}</b>{' · ' + (h.kind === 'credit' ? 'customer credit' : 'deposit not applied') + (h.date ? ' since ' + h.date : '') + ' — to return by wire or apply to a next invoice'}{h.kind === 'credit' && props.onApply ? <ApplyCredit key={h.id + ':' + h.cents} h={h} owed={c.owed} onApply={props.onApply} /> : null}{h.kind !== 'credit' && props.onApply ? <span style={{ color: SUB }}>{' — make it a customer credit first (Bank Review → the deposit → green box), then put it on an invoice here'}</span> : null}</div>; })}
            {(c.orphans || []).map(function (a) { return <div key={'o' + a.payment_id} style={{ color: '#991b1b' }}>{'credit ' + money(a.cents) + ' was put on ' + (a.number || 'an invoice') + ' but that payment was voided on another screen — the money is now in neither place'}{props.onUndo ? <button type="button" onClick={function (e) { e.stopPropagation(); if (window.confirm('Restore ' + money(a.cents) + ' as an open credit for this customer?')) { props.onUndo(a.payment_id); } }} style={{ marginLeft: 6, fontWeight: 800, textDecoration: 'underline' }}>Restore credit</button> : null}</div>; })}
            {(c.applied || []).map(function (a) { return <div key={'a' + a.payment_id} style={{ color: '#1d4ed8' }}>{'credit ' + money(a.cents) + ' put on '}{invoiceRef({ invoice_id: a.invoice_id, number: a.number }, '#1d4ed8')}{(a.date ? ' (deposit of ' + a.date + ')' : '') + (a.in_wave ? ' · in Wave' : ' · waiting for the Wave payment push')}{!a.in_wave && props.onUndo ? <button type="button" onClick={function (e) { e.stopPropagation(); if (window.confirm('Undo: take ' + money(a.cents) + ' back off invoice ' + (a.number || '') + ' and make it an open credit again?')) { props.onUndo(a.payment_id); } }} style={{ marginLeft: 6, color: '#991b1b', fontWeight: 800, textDecoration: 'underline' }}>Undo</button> : null}</div>; })}
            {(c.recon || []).map(function (r) { return <div key={'r' + r.invoice_id} style={{ color: '#b45309' }}>{invoiceRef(r, '#b45309')}{' to check: ' + (r.reason || 'its figures disagree') + (r.total_cents !== undefined ? ' — total ' + money(r.total_cents) + ', paid ' + money(r.paid_cents) + (r.credit_applied_cents ? ', credit applied ' + money(r.credit_applied_cents) : '') + ', balance on the invoice ' + money(r.balance_cents) : '') + '. Not counted in either amount until checked.'}</div>; })}
            {Object.keys(c.other_currency || {}).map(function (cur) { return <div key={cur} style={{ color: SUB }}>{'Also owed in ' + cur + ': ' + ((c.other_currency[cur] || 0) / 100).toFixed(2) + ' ' + cur + ' (not added to the dollars)'}</div>; })}
          </td></tr> : null]; })}
      </tbody></table>
      {props.compact && list.length > shown.length ? <div style={{ color: SUB }}>{'+ ' + (list.length - shown.length) + ' more customers — see Profitability → By customer'}</div> : null}
      {(d.unidentified || []).length ? <div style={{ marginTop: 4 }}><b>Customer not identified</b>{(d.unidentified || []).map(function (u) { return <div key={u.id} style={{ color: SUB }}>{money(u.cents) + (u.date ? ' since ' + u.date : '') + ' — a deposit not yet tied to a customer; never added to any customer'}</div>; })}</div> : null}
    </div>
  );
}
