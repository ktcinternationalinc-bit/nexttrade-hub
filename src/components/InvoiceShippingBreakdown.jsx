'use client';
// Max, 30 Dec 2026 — inside the read-only invoice windows: the release number that opens the order, and, under the shipping line,
// how the shipping was broken down: what each part was expected to cost, the ACTUAL cost (the bill) and what the customer is charged, with a
// soft warning when less than $500 is left between the two. INTERNAL: this is a screen only. Printing and the PDF are made somewhere else and
// never read any of this. The server decides who gets it (/api/accounting/profitability, the same permission as the box where it is typed);
// a person it refuses sees no button at all. Own black background and own colours, so it reads the same on a dark and on a white window.
import React, { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { releasesOfText } from './ShippingPartsBox';
import { relKey } from '../lib/profitability';
import { moneyText } from '../lib/shipping-cost-words';
import { EXPECTED_FROM, PART_NAMES, shippingSummary } from '../lib/invoice-shipping-breakdown';

function ask(body) {
  return hubFetch('/api/accounting/profitability', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly.' }; }).then(function (j) { return Object.assign({ status: r.status }, j); }); });
}

// invoice = the invoice on the window, or null. → { releases, orders, allowed, openAt, toggle }: allowed only after the server said yes.
export function useInvoiceShipping(invoice) {
  var id = invoice ? invoice.id : null; var text = invoice ? invoice.release_number || '' : '';
  var releases = releasesOfText(text); var key = String(id) + '|' + releases.join('|');
  var s1 = useState({ key: '', orders: {}, allowed: false }); var got = s1[0]; var setGot = s1[1];
  var s2 = useState({ key: '', at: null }); var open = s2[0]; var setOpen = s2[1];
  useEffect(function () {
    if (!id || !releases.length) { return undefined; }
    var live = true;
    ask({ action: 'release_orders', releases: releases }).then(function (j) { if (live) { setGot({ key: key, orders: (j && j.ok && j.orders) || {}, allowed: !!(j && j.ok) }); } })
      .catch(function () { if (live) { setGot({ key: key, orders: {}, allowed: false }); } });
    return function () { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  var mine = got.key === key; var at = open.key === key ? open.at : null;
  return { releases: releases, orders: mine ? got.orders : {}, allowed: mine && got.allowed, openAt: at, toggle: function (i) { setOpen({ key: key, at: at === i ? null : i }); } };
}

// The release number(s): each one opens its order when this person may open orders and the order is in the warehouse list.
export function ReleaseNumbers(props) {
  var list = props.releases || [];
  if (!list.length) { return <span>{props.text || 'None'}</span>; }
  return <span data-invoice-release="1">{list.map(function (rel, i) {
    var order = (props.orders || {})[relKey(rel)];
    return <span key={rel}>{i ? ', ' : ''}{order
      ? <a href={'/?order=' + encodeURIComponent(order)} target="_blank" rel="noopener noreferrer" title={'Open the order of release ' + rel} style={{ color: props.linkColour || '#7dd3fc', fontWeight: 800, textDecoration: 'underline', textUnderlineOffset: '3px' }}>{rel + ' ↗'}</a>
      : <b>{rel}</b>}</span>;
  })}</span>;
}

// The words to press at the shipping line (i = which line; -1 = under the lines, when the invoice has no shipping line)
export function BreakdownButton(props) {
  return <button type="button" onClick={props.onClick} aria-expanded={!!props.open} data-shipping-breakdown-button="1"
    style={{ background: '#000000', color: '#fde047', border: '1px solid #fde047', borderRadius: 0, padding: '2px 8px', fontSize: 11, fontWeight: 800, cursor: 'pointer', marginLeft: props.first ? 0 : 8, whiteSpace: 'nowrap' }}>{(props.open ? '▾ ' : '▸ ') + 'How it was broken down'}</button>;
}

var GREY = '#cbd5e1'; var WHITE = '#f8fafc';
var CELL = { padding: '6px 6px', borderTop: '1px solid #334155', verticalAlign: 'top', textAlign: 'right' };
var FIRST = Object.assign({}, CELL, { textAlign: 'left' });
// a phone: the lines of the invoice are wider than the screen, so the box keeps to the width that is seen, with small letters and plain headings
var FIT = { boxSizing: 'border-box', maxWidth: 'calc(100vw - 80px)' };
var SMALL = { fontSize: 10, color: GREY, fontWeight: 400, overflowWrap: 'anywhere' };
function Amount(props) { return <div style={{ fontVariantNumeric: 'tabular-nums', fontSize: 12, fontWeight: props.bold ? 800 : 600, color: WHITE }}>{moneyText(props.cents)}</div>; }
function Words(props) { return <div style={{ color: GREY, fontSize: 12 }}>{props.children}</div>; }

function actualCell(r) {
  if (r.actualCents !== null) {
    var numbers = r.bills.length ? r.bills.map(function (b) { return (b.number || 'no number') + (b.vendor ? ', ' + b.vendor : ''); }).join(' · ') : r.numbers;
    return <React.Fragment><Amount cents={r.actualCents} bold={true} />
      {numbers && <div style={SMALL}>{'Bill ' + numbers}</div>}
      {r.sharedWith.length > 1 && <div style={SMALL}>{'Its part of one bill for ' + r.sharedWith.join(' and ')}</div>}
      {!r.checked && <div style={Object.assign({}, SMALL, { color: '#fde047' })}>Not checked yet</div>}</React.Fragment>;
  }
  if (r.state === 'typed_only') { return <Words>—</Words>; }
  if (r.state === 'customer') { return <Words>The customer pays this</Words>; }
  if (r.state === 'unchecked') { return <Words>Bill received, not checked yet</Words>; }
  if (r.state === 'look') { return <Words>{r.note || 'Look at the bills of this order'}</Words>; }
  if (r.state === 'no_access') { return <Words>You need access to Bills</Words>; }
  if (r.state === 'unread') { return <Words>Could not be read</Words>; }
  if (r.state === 'no_order') { return <Words>Order not in the warehouse list</Words>; }
  return <Words>No bill yet</Words>;
}

// props: invoiceId, releases (as typed), items (the invoice lines), call (tests)
export default function InvoiceShippingBreakdown(props) {
  var s1 = useState(props.initialData || null); var data = s1[0]; var setData = s1[1];
  var s2 = useState(0); var again = s2[0]; var setAgain = s2[1];
  useEffect(function () {
    var live = true; setData(null);
    (props.call || ask)({ action: 'shipping_breakdown', releases: props.releases, invoice_id: props.invoiceId }).then(function (j) { if (live) { setData(j && j.ok ? j : { ok: false, error: (j && j.error) || 'Could not be loaded.' }); } })
      .catch(function () { if (live) { setData({ ok: false, error: 'Could not reach the server.' }); } });
    return function () { live = false; };
  }, [props.invoiceId, (props.releases || []).join('|'), again]); // eslint-disable-line react-hooks/exhaustive-deps

  var frame = Object.assign({ background: '#000000', color: WHITE, border: '1px solid #64748b', borderRadius: 0, padding: 8, fontSize: 12, textAlign: 'left', whiteSpace: 'normal' }, FIT);
  if (!data) { return <div data-shipping-breakdown="1" style={frame}>Loading…</div>; }
  if (!data.ok) { return <div data-shipping-breakdown="1" style={frame}><b>{data.error}</b> <button type="button" onClick={function () { setAgain(again + 1); }} style={{ background: '#000', color: '#7dd3fc', border: '1px solid #7dd3fc', padding: '1px 8px', fontWeight: 700 }}>Try again</button></div>; }
  var list = data.releases || []; var one = list.length === 1; var inPrice = data.terms === 'CNF_INCLUDED';
  var sum = shippingSummary(list, props.items, data.terms); var charges = sum.charges;
  function chargedCell(r) {
    var own = r.part === 'both' ? (charges.both !== null ? charges.both : charges.freight !== null || charges.trucking !== null ? (charges.freight || 0) + (charges.trucking || 0) : null) : charges[r.part];
    if (own !== null && own !== undefined) { return <Amount cents={own} />; }
    if (r.part !== 'other' && charges.both !== null) { return <Words>in one line, see total</Words>; }
    return <Words>{inPrice ? 'inside the price' : '—'}</Words>;
  }
  var head = ['Part', 'Expected', 'Actual cost', 'Charged to the customer'];
  return <div data-shipping-breakdown="1" style={frame}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', marginBottom: 6 }}>
      <b style={{ fontSize: 13 }}>How the shipping was broken down</b>
      <span style={{ color: GREY, fontSize: 11 }}>Internal. Never printed, never sent to the customer.</span>
    </div>
    {list.map(function (rel) {
      return <div key={rel.key} data-release-block={rel.release} style={{ marginBottom: 10 }}>
        <div style={{ fontWeight: 800, margin: '4px 0' }}>Release <ReleaseNumbers releases={[rel.release]} orders={data.orders} /></div>
        {rel.bills_error && <div style={{ color: '#fca5a5', fontWeight: 700 }}>{rel.bills_error}</div>}
        {rel.empty && <div style={{ background: '#1e293b', color: WHITE, border: '1px solid #64748b', padding: '6px 8px', marginBottom: 6 }}><b>Nothing is typed for this release yet.</b>{' It is typed on this invoice: Edit, then “Inside the shipping” under the shipping terms.' + (data.can_type ? '' : ' That needs Invoices: Edit.')}</div>}
        {!rel.empty && <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
          <colgroup><col style={{ width: '23%' }} /><col style={{ width: '24%' }} /><col style={{ width: '28%' }} /><col style={{ width: '25%' }} /></colgroup>
          <thead><tr>{head.map(function (h, i) { return <th key={h} style={{ textAlign: i ? 'right' : 'left', padding: '4px 6px', color: GREY, fontSize: 11, fontWeight: 700, textTransform: 'none', letterSpacing: 0, verticalAlign: 'bottom' }}>{h}</th>; })}</tr></thead>
          <tbody>
            {rel.rows.map(function (r) {
              return <tr key={r.part} data-part={r.part}>
                <td style={FIRST}><b>{PART_NAMES[r.part]}</b>{r.part === 'other' && r.note && <div style={SMALL}>{r.note}</div>}</td>
                <td style={CELL}>{r.expectedCents !== null ? <Amount cents={r.expectedCents} /> : <Words>{r.customer ? '—' : 'Not typed yet'}</Words>}{r.expectedFrom && r.expectedFrom !== 'box' && <div style={SMALL}>{EXPECTED_FROM[r.expectedFrom]}</div>}</td>
                <td style={CELL}>{actualCell(r)}</td>
                <td style={CELL}>{one ? chargedCell(r) : <Words>see below</Words>}</td>
              </tr>;
            })}
            {one && charges.other !== null && !rel.rows.some(function (r) { return r.part === 'other'; }) && <tr data-part="extra"><td style={FIRST}><b>Extra charge</b><div style={SMALL}>{charges.lines.filter(function (l) { return l.part === 'other'; }).map(function (l) { return l.description; }).join(', ')}</div></td>
              <td style={CELL}><Words>—</Words></td><td style={CELL}><Words>—</Words></td><td style={CELL}><Amount cents={charges.other} /></td></tr>}
            {one && <TotalRow sum={sum} inPrice={inPrice} />}
          </tbody>
        </table>}
        {rel.bondCents !== null && <div style={{ color: GREY, marginTop: 4 }}>{'Bond / brokerage inside the charge: ' + moneyText(rel.bondCents) + '. For information only, it is counted with the goods.'}</div>}
      </div>;
    })}
    {!one && list.length > 0 && <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed', marginBottom: 6 }}>
      <colgroup><col style={{ width: '23%' }} /><col style={{ width: '24%' }} /><col style={{ width: '28%' }} /><col style={{ width: '25%' }} /></colgroup>
      <tbody><TotalRow sum={sum} inPrice={inPrice} name={'All ' + list.length + ' releases'} /></tbody></table>}
    {sum.warning && <div role="status" data-shipping-warning="1" style={{ background: '#fbbf24', color: '#000000', fontWeight: 800, padding: '7px 9px', marginTop: 4 }}>{'⚠ ' + sum.warning}</div>}
    {sum.costCents !== null && !sum.allBilled && !sum.warning && <div style={{ color: GREY, fontSize: 11 }}>The bill replaces the expected amount when it arrives.</div>}
  </div>;
}

function TotalRow(props) {
  var sum = props.sum; var cell = Object.assign({}, CELL, { borderTop: '2px solid #f8fafc' });
  return <tr data-part="total"><td style={Object.assign({}, cell, { textAlign: 'left' })}><b>{props.name || 'Total'}</b></td>
    <td style={cell}>{sum.expectedCents !== null ? <Amount cents={sum.expectedCents} bold={true} /> : <Words>Not complete</Words>}</td>
    <td style={cell}>{sum.billedCents !== null ? <React.Fragment><Amount cents={sum.billedCents} bold={true} />{!sum.allBilled && <div style={SMALL}>bills so far</div>}</React.Fragment> : <Words>—</Words>}</td>
    <td style={cell}>{sum.chargedCents !== null ? <Amount cents={sum.chargedCents} bold={true} /> : <Words>{props.inPrice ? 'inside the price' : 'No shipping line'}</Words>}</td></tr>;
}
