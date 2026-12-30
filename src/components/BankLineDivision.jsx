'use client';
// Max 30 Dec 2026 — "I need to be able to click on any of these payments, and it would take me to the transaction page, show me which payment was
// matched." Stands on top of Bank Review when the person came from a payment of an invoice: the bank line of that payment, whole, and how it was
// divided, with the payment that was pressed marked. Only reads and shows; every action stays where it was, in the panel of the line.
// Own black background and own colours; it fits a phone.
import React from 'react';
import { lineDivision } from '../lib/bank-line-division';
import { moneyText } from '../lib/shipping-cost-words';

var WHITE = '#f8fafc'; var GREY = '#cbd5e1'; var GOLD = '#fde047';
var BOX = { background: '#000000', border: '1px solid ' + GOLD, borderRadius: 0, padding: '12px 14px', marginBottom: 12, color: WHITE, boxSizing: 'border-box', maxWidth: 'min(760px, calc(100vw - 48px))' };
var CELL = { padding: '7px 8px', borderTop: '1px solid #334155', verticalAlign: 'top' };
var NUM = Object.assign({}, CELL, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', width: 1 });

// from = { invoice (its number), paymentId, cents }, line = the row of the bank, or null (not among the lines this person sees)
export default function BankLineDivision(props) {
  var from = props.from || {}; var name = 'invoice ' + (from.invoice || 'without a number');
  if (!props.line) {
    return <div data-bank-line-box="missing" role="status" style={BOX}>
      <div style={{ fontSize: 15, fontWeight: 800, color: GOLD }}>{'The bank line of this payment is not shown here'}</div>
      <div style={{ fontSize: 13, marginTop: 4, lineHeight: 1.5 }}>{'The payment on ' + name + ' is matched to a bank line, but that line is not among the lines you see here. It can belong to another company than the one chosen on top, to a private account, or to a time before the history you may see. Nothing is wrong with the payment.'}</div>
    </div>;
  }
  var line = props.line; var d = lineDivision({ line: line, pays: props.pays, alloc: props.alloc, parked: props.parked, credits: props.credits, invoices: props.invoices, customers: props.customers, payId: from.paymentId });
  var hide = props.seeAmounts === false; // "Bank: See Amounts" is off: the size of the line and the other parts stay hidden, the payment of the own invoice does not
  var money = function (c, own) { return hide && !own ? '•••••' : moneyText(c); };
  var fact = function (label, value) { return <div style={{ minWidth: 0 }}><div style={{ fontSize: 11, color: GREY }}>{label}</div><div style={{ fontSize: 13, fontWeight: 700, overflowWrap: 'anywhere' }}>{value}</div></div>; };
  return <div data-bank-line-box="1" style={BOX}>
    <div style={{ fontSize: 15, fontWeight: 800, color: GOLD }}>{'The bank line behind the payment on ' + name}</div>
    <div style={{ fontSize: 13, margin: '4px 0 10px', lineHeight: 1.5 }}>{!d.here ? 'This payment is not on the bank line any more. Somebody changed the match.'
      : !d.several && d.restCents === 0 ? 'The whole bank line is this one payment.'
      : hide ? 'The payment is one part of this bank line.' : moneyText(d.here.cents) + ' of the ' + moneyText(d.wholeCents) + ' on the bank line is this payment. The rest is below.'}</div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 10 }}>
      {fact('Date at the bank', String(line.posted_date || line.date || 'pending').substring(0, 10))}
      {fact('Account', props.account || '')}
      {fact('Words of the bank', line.name || '(none)')}
    </div>
    <table data-bank-line-parts="1" style={{ width: '100%', borderCollapse: 'collapse' }}><tbody>
      {d.rows.map(function (r) {
        return <tr key={r.key} data-bank-line-here={r.here ? '1' : undefined} style={r.here ? { background: '#1f1a00' } : undefined}>
          <td style={Object.assign({}, CELL, { fontSize: 13, fontWeight: r.here ? 800 : 600, borderLeft: '3px solid ' + (r.here ? GOLD : 'transparent') })}>{r.what}
            {r.who ? <div style={{ fontSize: 12, fontWeight: 400, color: GREY }}>{r.who}</div> : null}
            {r.here ? <div style={{ fontSize: 12, fontWeight: 700, color: GOLD }}>The payment you pressed</div> : null}</td>
          <td style={Object.assign({}, NUM, { fontSize: 14, fontWeight: r.here ? 800 : 600 })}>{money(r.cents, r.here)}</td></tr>;
      })}
      {d.restCents > 0 ? <tr><td style={Object.assign({}, CELL, { fontSize: 13, fontWeight: 700, color: GOLD, borderLeft: '3px solid transparent' })}>Not given to anything yet</td><td style={Object.assign({}, NUM, { fontSize: 14, fontWeight: 700, color: GOLD })}>{money(d.restCents)}</td></tr> : null}
      {d.restCents < 0 ? <tr><td style={Object.assign({}, CELL, { fontSize: 13, fontWeight: 700, color: '#fca5a5', borderLeft: '3px solid transparent' })}>More was given out than the line holds</td><td style={Object.assign({}, NUM, { fontSize: 14, fontWeight: 700, color: '#fca5a5' })}>{money(-d.restCents)}</td></tr> : null}
      <tr><td style={Object.assign({}, CELL, { fontSize: 13, fontWeight: 800, borderTop: '2px solid ' + GREY, borderLeft: '3px solid transparent' })}>{'The whole bank line, money ' + (d.moneyIn ? 'in' : 'out')}</td><td style={Object.assign({}, NUM, { fontSize: 14, fontWeight: 800, borderTop: '2px solid ' + GREY })}>{money(d.wholeCents)}</td></tr>
    </tbody></table>
    {!d.moneyIn ? <div style={{ fontSize: 13, marginTop: 8, color: '#fca5a5', lineHeight: 1.5 }}>This line is money that left the account. A payment of a customer should be money that came in, so somebody should look at this match.</div> : null}
  </div>;
}
