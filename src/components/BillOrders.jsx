'use client';
// ONE BILL FOR SEVERAL RELEASES (Max, 27 Dec 2026). The orders a bill is for, one row each: customer, container, estimate and share. It stands
//   • under the fields where a bill is added or edited (mode "edit": the bill is not saved yet, so a change goes back to the form),
//   • in step 1 of the validation (mode "validate") and on the bill's card (mode "card"): "Add" saves the release at once.
// Another order on the same booking or container is only a question here. Nothing is added until a person presses the button.
// All rules and words: src/lib/bill-releases.js.
import React, { useEffect, useRef, useState } from 'react';
import { MOST_RELEASES, addReleases, askForMore, centsOf, dollars, estimatesTogether, listed, mainQuantity, needsALook, readShares, releasesOn, removeRelease, shareBill, totalHint } from '../lib/bill-releases';
import { billShipmentDirection } from '../lib/bill-shipment-details';
import { niceDate } from '../lib/audit-words';
import css from './BillOrders.module.css';

const FIELDS = ['id', 'vendor_name', 'bill_number', 'bill_date', 'bill_type', 'shipment_direction', 'release_number', 'other_reference', 'notes'];

// Only a bill for goods going out has orders. A bill just read from a file has no direction yet: its booking may name them.
export function mayHaveOrders(bill) {
  if (bill.bill_type === 'supplier') return false;
  const direction = billShipmentDirection(bill);
  return direction === 'outbound' || (!direction && bill.bill_type !== 'bonded_brokerage' && !!String(bill.other_reference || '').trim());
}

function useOrders(api, bill, active) {
  const [answer, setAnswer] = useState(null);
  const asked = useRef(false);
  const draft = {}; for (const field of FIELDS) draft[field] = bill[field] ?? null;
  const key = JSON.stringify(draft);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      asked.current = true;
      api({ action: 'bill_orders', id: bill.id || undefined, bill: { ...draft, total_amount: bill.total_amount } })
        .then(j => { if (live) setAnswer(j && j.ok ? j : old => ({ ...old, error: (j && j.error) || 'The orders could not be read.' })); });
    }, asked.current ? 500 : 0); // the first look at once, then when the typing stops
    return () => { live = false; clearTimeout(timer); };
  }, [key, active]); // eslint-disable-line react-hooks/exhaustive-deps
  return [answer, setAnswer];
}

function Facts({ order }) {
  const boxes = order.containers || [];
  return <span className={css.facts}>
    <b>{order.raw}</b>
    <span>{[order.customer, boxes.length ? (boxes.length === 1 ? 'container ' : 'containers ') + boxes.join(', ') : null, order.shipped ? 'shipped ' + niceDate(order.date) : null].filter(Boolean).join(' · ')
      || (order.looking ? 'Looking for the order…' : order.several ? 'On more than one Warehouse order' : 'Not in the Warehouse orders the Hub has')}</span>
  </span>;
}

// props: api, bill, lines (of a bill that is not saved yet), mode, canManage, onChange({ release_number, total_amount }) for "edit",
// onAdded(answer of the server) for the other two
export default function BillOrders({ api, bill, lines: typedLines, mode, canManage, onChange, onAdded }) {
  const edit = mode === 'edit';
  const on = releasesOn(bill.release_number);
  const open = bill.record_status !== 'void' && bill.validation_status !== 'validated'; // the releases of a validated bill are locked
  const active = mayHaveOrders(bill) && (on.length > 1 || open);
  const [answer, setAnswer] = useOrders(api, bill, active);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sharing, setSharing] = useState(null); // the shares while a person types them: { KEY: text }
  if (!active || (!answer && !on.length)) return null;

  const known = [...((answer && answer.orders) || []), ...((answer && answer.proposals) || [])];
  const orders = on.map(one => ({ containers: [], warehouse: {}, hub: {}, found: false, looking: !answer || !answer.orders, ...known.find(order => order.key === one.key), key: one.key, raw: one.raw }))
    .map(order => ({ ...order, looking: order.looking && !order.found }));
  const looking = orders.some(order => order.looking);
  const proposals = open ? ((answer && answer.proposals) || []).filter(order => !on.some(one => one.key === order.key)) : [];
  const lines = typedLines || (answer && answer.lines) || [];
  const totalCents = centsOf(bill.total_amount);
  const together = estimatesTogether(orders, bill.bill_type, answer && answer.both);
  const quantity = mainQuantity(lines);
  const share = totalCents > 0 ? shareBill({ totalCents, orders, quantity, estimates: together && together.each, saved: answer && answer.saved }) : null;
  const hint = totalHint({ totalCents, lines, orders, proposals });
  const ask = askForMore({ totalCents, orders, proposals, together, quantity, lines });
  const look = looking || !answer ? [] : needsALook({ totalCents, orders, together, billType: bill.bill_type, lines });
  const several = orders.length > 1;
  if (!edit && !several && !ask && !hint) return null;

  function put(releases, total) { // edit: into the form · the others: saved now
    setError('');
    if (edit) {
      const text = addReleases(bill.release_number, releases);
      if (releasesOn(text).length > MOST_RELEASES) { setError('One bill can be for at most ' + MOST_RELEASES + ' releases.'); return; }
      onChange({ ...(releases.length ? { release_number: text } : {}), ...(total ? { total_amount: String(total / 100) } : {}) }); setValue(''); return;
    }
    setBusy(true);
    api({ action: 'add_bill_releases', id: bill.id, releases, expected: bill.release_number || '' })
      .then(j => { if (j && j.ok) onAdded(j); else setError((j && j.error) || 'The release was not saved.'); }).finally(() => setBusy(false));
  }
  function saveShares(body) {
    setBusy(true); setError('');
    api({ action: 'save_bill_shares', id: bill.id, ...body }).then(j => {
      if (j && j.ok) { setAnswer(old => ({ ...old, saved: j.saved })); setSharing(null); } else setError((j && j.error) || 'The shares were not saved.');
    }).finally(() => setBusy(false));
  }
  const typed = sharing ? readShares(orders, totalCents, sharing) : null;
  const names = proposals.map(order => order.raw);
  const difference = together && together.cents !== null && totalCents !== null ? totalCents - together.cents : null;
  const canShare = !edit && canManage && share && several && bill.record_status !== 'void';

  return <section className={css.box + (mode === 'card' ? ' ' + css.inCard : '')} aria-label="The releases on this bill" data-testid="bill-orders" data-mode={mode}>
    {orders.length > 0 && <>
      <h3>{several ? 'This bill is for ' + orders.length + ' releases' : 'This bill is for 1 release'}</h3>
      <ul className={css.rows} data-share={several ? 'true' : undefined}>
        {orders.map((order, i) => <li key={order.key} data-testid="bill-order">
          <Facts order={order} />
          {together && <span className={css.amount}><small>Estimate</small>{together.each[i] === null ? 'None' : dollars(together.each[i])}</span>}
          {several && share && <span className={css.amount} data-share-of={order.raw}><small>Its share of this bill</small>
            {sharing ? <input className="nt-light" inputMode="decimal" aria-label={'Share of ' + order.raw} value={sharing[order.key] ?? ''} disabled={busy} onChange={e => setSharing({ ...sharing, [order.key]: e.target.value })} />
              : dollars(share.shares[i].cents)}</span>}
          {edit && open && several && <button type="button" className={css.remove} aria-label={'Take ' + order.raw + ' off this bill'} title="Take this release off the bill" onClick={() => onChange({ release_number: removeRelease(bill.release_number, order.key) })}>✕</button>}
        </li>)}
      </ul>
      {together && together.cents !== null && totalCents > 0 && <dl className={css.sum} data-testid="bill-orders-sum">
        <div><dt>{several ? orders.length + ' estimates together' : 'Estimate'}</dt><dd>{dollars(together.cents)}</dd></div>
        <div><dt>This bill</dt><dd>{dollars(totalCents)}</dd></div>
        <div data-over={difference > 0 ? 'true' : undefined}><dt>{difference > 0 ? 'More than the estimate' + (several ? 's' : '') : difference < 0 ? 'Less than the estimate' + (several ? 's' : '') : 'Difference'}</dt><dd>{difference ? dollars(Math.abs(difference)) : 'None'}</dd></div>
      </dl>}
      {several && share && !sharing && <p className={css.note}>
        {share.words + '. The shares always add up to the bill.' + (share.stale ? ' The shares typed before were for another total or other releases, so they no longer count.' : '')}
        {canShare && <> <button type="button" className={css.link} onClick={() => { setError(''); setSharing(Object.fromEntries(share.shares.map(one => [one.key, (one.cents / 100).toFixed(2)]))); }}>Change the shares</button></>}
      </p>}
      {sharing && <div className={css.sharing}>
        <p role="status">{typed.error || 'The shares add up to the bill.'}</p>
        <button type="button" className={css.button} data-main="true" disabled={busy || !!typed.error} onClick={() => saveShares({ shares: sharing })}>Save the shares</button>
        {share.rule === 'typed' && <button type="button" className={css.button} disabled={busy} onClick={() => saveShares({ reset: true })}>Go back to the usual shares</button>}
        <button type="button" className={css.link} onClick={() => { setSharing(null); setError(''); }}>Cancel</button>
      </div>}
    </>}

    {hint ? <div className={css.ask} role="alert" data-testid="bill-total-hint">
      <p>{hint.text}</p>
      {edit && open && <button type="button" className={css.button} data-main="true" onClick={() => put(hint.add, hint.cents)}>{'Put back ' + dollars(hint.cents) + (hint.add.length ? ' and add ' + listed(hint.add) : '')}</button>}
      {!edit && open && canManage && hint.add.length > 0 && <button type="button" className={css.button} data-main="true" disabled={busy} onClick={() => put(hint.add)}>{'Add ' + listed(hint.add)}</button>}
      {!edit && <p>Then press Edit on the bill and put the amount back.</p>}
    </div>
      : proposals.length > 0 && (ask ? <div className={css.ask} data-testid="bill-orders-ask">
        <p><b>{!orders.length ? (proposals.length === 1 ? 'Is this bill for this order?' : 'Which of these ' + proposals.length + ' orders is this bill for?')
          : proposals.length === 1 ? 'Is this bill for this order too?' : 'Is this bill for these orders too?'}</b> {'Same ' + proposals[0].why + '.'}</p>
        <ul className={css.rows}>{proposals.map(order => <li key={order.key} data-testid="bill-order-proposed">
          <Facts order={order} />
          <span className={css.amount}><small>Estimate</small>{(cents => cents === null || cents === undefined ? 'None' : dollars(cents))((estimatesTogether([order], bill.bill_type, false) || { each: [null] }).each[0])}</span>
          {canManage && <button type="button" className={css.button} data-main={proposals.length === 1 ? 'true' : undefined} disabled={busy} onClick={() => put([order.raw])}>{'Add ' + order.raw}</button>}
        </li>)}</ul>
        {canManage && proposals.length > 1 && proposals.length <= MOST_RELEASES - on.length && <button type="button" className={css.button} data-main="true" disabled={busy} onClick={() => put(names)}>{'Add all ' + proposals.length}</button>}
      </div>
        : <p className={css.note}>{'Also on ' + proposals[0].why + ': '}{proposals.map((order, i) => <React.Fragment key={order.key}>{i ? ', ' : ''}{order.raw}{canManage && <> <button type="button" className={css.link} disabled={busy} onClick={() => put([order.raw])}>Add</button></>}</React.Fragment>)}{'.'}</p>)}

    {edit && open && on.length > 0 && <form className={css.add} onSubmit={e => { e.preventDefault(); if (value.trim()) put([value]); }}>
      <label>+ Add another release<input className="nt-light" value={value} placeholder="Release number" onChange={e => setValue(e.target.value)} /></label>
      <button type="submit" className={css.button} disabled={!value.trim()}>Add</button>
    </form>}
    {edit && !open && <p className={css.note}>This bill is validated. To change its releases, reopen the validation first.</p>}

    {edit && look.length > 0 && !hint && !ask && <div className={css.look} data-testid="bill-orders-look"><b>Still to check</b><ul>{look.map(text => <li key={text}>{text}</li>)}</ul></div>}
    {(error || (answer && answer.error)) && <p className={css.error} role="alert">{error || answer.error}</p>}
  </section>;
}
