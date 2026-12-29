'use client';
// BILLS AND COSTS on the order page (Max, 24 Dec 2026: "I should be able to click the bills for that related order from there"). The shipping
// and the trucking of this order: expected, typed, billed, the difference, every bill with its button, and what to do next.
// The server decides who sees it. Without the right to open bills there is no bill button and no list of other bills.
import React, { useEffect, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { moneyText, reasonProblem } from '../lib/shipping-cost-words';
import { BOX, FigureHead, Figures, GRID, INK, RULE, SUB, YELLOW } from './ShippingCostParts';

function post(payload) {
  return hubFetch('/api/work-feed/bill-estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    .then(async r => ({ ...(await r.json().catch(() => ({ ok: false }))), status: r.status })).catch(() => ({ ok: false }));
}
const PLAIN = { border: '2px solid ' + YELLOW, color: YELLOW };
const FULL = { background: YELLOW, color: '#000000', border: '2px solid ' + YELLOW };
const BUTTON = 'block w-full px-3 py-2 text-sm font-extrabold text-center focus-visible:outline-2 focus-visible:outline-white';

// "Recorded payments: $0.00 of $6,825.00." A bill from an account statement also has a part that is still open there.
function paidWords(bills) {
  return bills.map(b => (bills.length > 1 ? b.number + ': ' : '') + moneyText(b.paidCents) + ' of ' + moneyText(b.cents) + (b.openCents !== b.cents ? ' (still open on the statement: ' + moneyText(b.openCents) + ')' : '')).join(' · ');
}

function Leave({ lane, userId, onSaved }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setSaving(true); setError('');
    const answer = await post({ user_id: userId, action: 'mark_seen', items: lane.items.map(i => ({ key: i.key, fingerprint: i.fingerprint })), reason });
    setSaving(false);
    if (!answer.ok) { setError(answer.error || 'Nothing was saved. Try again.'); return; }
    onSaved(lane);
  }
  if (!open) return <>
    <button type="button" onClick={() => setOpen(true)} className={BUTTON} style={{ border: '2px solid #a3a3a3', color: INK }}>Leave it as it is…</button>
    <span className="text-sm" style={{ color: SUB }}>Write why. The line goes away.</span>
  </>;
  return <div className="md:col-span-2 flex flex-wrap items-center gap-2">
    <input autoFocus value={reason} maxLength={500} onChange={e => setReason(e.target.value)} aria-label="Why it stays as it is" placeholder="Why does it stay as it is?"
      className="px-3 py-2 text-sm nt-light" style={{ flex: '1 1 260px', background: '#ffffff', color: '#000000', border: '2px solid ' + YELLOW }} />
    <button type="button" disabled={saving || !!reasonProblem(reason)} onClick={save} className="px-4 py-2 text-sm font-extrabold disabled:opacity-50" style={FULL}>{saving ? 'Saving…' : 'Save'}</button>
    <button type="button" disabled={saving} onClick={() => { setOpen(false); setReason(''); setError(''); }} className="px-4 py-2 text-sm font-bold" style={{ border: '2px solid #a3a3a3', color: INK }}>Cancel</button>
    {error && <span role="alert" className="w-full text-sm font-bold" style={{ color: '#fca5a5' }}>{error}</span>}
  </div>;
}

// openBill(bill, note, section): that bill in Bills, with the way back to this order and what to do on it
function Lane({ lane, first, asked, canLeave, userId, openBill, onSaved }) {
  const openable = lane.items.length > 0 && canLeave && lane.items.every(i => i.reviewable);
  // the step buttons open the same bills; the ones a person has nothing to do on stand on the line
  const steps = lane.left ? lane.todo.filter(t => t.kind === 'complete_bill') : lane.items.length || lane.todo.some(t => t.bill) ? lane.todo : [];
  const inSteps = steps.filter(t => t.bill).map(t => t.bill.id);
  const others = lane.bills.filter(b => !inSteps.includes(b.id));
  return <div data-testid={'order-cost-' + lane.part} className="py-3" style={{ borderTop: first ? undefined : '1px solid ' + RULE, outline: asked ? '3px solid ' + YELLOW : undefined, outlineOffset: -3 }}>
    <div className={GRID + ' px-3'}>
      <span className="col-span-3 xl:col-span-1 block min-w-0">
        <span className="block text-[17px] font-extrabold" style={{ color: INK }}>{lane.name}</span>
        <span className="block text-[13px]" style={{ color: SUB }}>{lane.company || 'No company on the order'}</span>
      </span>
      <Figures line={lane} notes />
      <span className="col-span-3 xl:col-span-1 grid gap-1">{openBill && others.map(b => <button key={b.id} type="button" onClick={() => openBill(b)}
        className={BUTTON} style={PLAIN}>Open bill <span className="whitespace-nowrap">{b.number} →</span></button>)}</span>
    </div>
    <p className="px-3 mt-1.5 text-sm" style={{ color: INK }}>{lane.sentence}{lane.extraIs ? ' On the bill the extra ' + moneyText(lane.extraCents) + ' is “' + lane.extraIs + '”.' : ''}</p>
    {lane.bills.length > 0 && <p className="px-3 mt-1 text-[13px] tabular-nums" style={{ color: SUB }}>Recorded payments: {paidWords(lane.bills)}</p>}
    {lane.left && <p className="px-3 mt-1 text-sm" style={{ color: SUB }}>Left as it is: <strong style={{ color: INK }}>{lane.left.reason}</strong> · {lane.left.by || 'someone'}{lane.left.at ? ', ' + String(lane.left.at).slice(0, 10) : ''}</p>}
    {(steps.length > 0 || (openable && !lane.left)) && <div className="mx-3 mt-2.5 grid gap-2 md:grid-cols-[290px_minmax(0,1fr)] md:gap-x-4 items-center">
      {steps.map((step, i) => {
        const label = (steps.length > 1 ? (i + 1) + ' · ' : '') + step.label;
        const look = i === 0 ? FULL : PLAIN;
        return <React.Fragment key={i}>
          {step.bill && openBill ? <button type="button" onClick={() => openBill(step.bill, step.how, step.card ? undefined : 'bill_validate')} className={BUTTON} style={look}>{label}</button>
            : step.link ? <a href={step.link} target="_blank" rel="noreferrer" className={BUTTON} style={look}>{label} ↗</a>
              : <strong className="block text-sm md:text-right" style={{ color: YELLOW }}>{label}</strong>}
          <span className="text-sm" style={{ color: SUB, overflowWrap: 'anywhere' }}>{step.how}</span>
        </React.Fragment>;
      })}
      {openable && <Leave lane={lane} userId={userId} onSaved={onSaved} />}
    </div>}
  </div>;
}

// stamp = when the order above was read: read again after somebody checked a bill or changed the order, what is on the screen stays until then
export default function OrderBillsAndCosts({ order, source, stamp, userId, focus, onOpenBill, onShown }) {
  const [state, setState] = useState(null);
  const [turn, setTurn] = useState(0);
  const [saved, setSaved] = useState('');
  const box = useRef(null);
  const scrolled = useRef(null);
  const orderId = order && order.id;

  useEffect(() => {
    if (!orderId || !userId) { setState(null); return undefined; }
    let live = true;
    post({ user_id: userId, action: 'order_costs', order_id: orderId, source }).then(answer => { if (live) setState({ ...answer, orderId }); });
    return () => { live = false; };
  }, [orderId, source, stamp, userId, turn, !!onOpenBill]); // eslint-disable-line react-hooks/exhaustive-deps

  // v55.83-AMH: back from the bill (somebody checked it, or said who paid the extra) → read these costs again at once. The order itself is read again
  // at most once a minute, and until then it kept asking what was just answered.
  useEffect(() => {
    const back = e => { if (e && e.detail && e.detail.sub === 'orders') setTurn(t => t + 1); };
    window.addEventListener('nt-acct-returned', back);
    return () => window.removeEventListener('nt-acct-returned', back);
  }, []);

  const ready = !!state && state.orderId === orderId && state.ok && Array.isArray(state.lanes);
  useEffect(() => { if (onShown) onShown(ready ? orderId : null); }, [ready, orderId]); // eslint-disable-line react-hooks/exhaustive-deps
  // From the yellow box the page opens here. Only once: a later reading of the same order never moves the page.
  const wanted = !!focus && focus.section === 'bills' && Number(focus.id) === Number(orderId);
  useEffect(() => {
    if (!ready || !wanted || scrolled.current === orderId) return;
    scrolled.current = orderId;
    const at = setTimeout(() => box.current?.scrollIntoView({ block: 'start' }), 60);
    return () => clearTimeout(at);
  }, [ready, wanted, orderId]);

  if (!state || state.orderId !== orderId) return null;
  if (!ready) {
    if (state.status === 403 || state.status === 404) return null;
    return <p role="status" className="text-sm font-bold" style={{ color: '#b42318' }}>The bills and costs of this order could not be read. <button type="button" className="underline" onClick={() => setTurn(t => t + 1)}>Try again</button></p>;
  }
  const lanes = state.lanes;
  const openBill = onOpenBill && ((b, note, section) => onOpenBill({ id: b.id, bill_number: b.number, title: b.vendor, from: 'order ' + (order.release_number || order.id), ...(note ? { note } : {}), ...(section ? { section } : {}) }));
  return <section ref={box} id="nt-order-costs" aria-label="Bills and costs" data-testid="order-costs" style={{ background: BOX, color: INK, border: '2px solid ' + YELLOW, scrollMarginTop: 8 }}>
    <h3 className="px-3 py-2 text-base font-extrabold" style={{ background: YELLOW, color: '#000000' }}>Bills and costs</h3>
    {saved && <p role="status" className="px-3 pt-2 text-sm font-bold" style={{ color: YELLOW }}>{saved}</p>}
    {lanes.length > 0 ? <><div className="pt-1"><FigureHead /></div>
      {lanes.map((lane, i) => <Lane key={lane.part + (lane.items[0]?.fingerprint || '')} lane={lane} first={i === 0} asked={wanted && lanes.length > 1 && lane.parts.includes(focus.part)} canLeave={state.can_leave && state.ready} userId={userId} openBill={openBill}
        onSaved={done => { setSaved('Saved. ' + done.name + ' is off the list in My work.'); setTurn(t => t + 1); }} />)}</>
      : <p className="px-3 py-3 text-sm" style={{ color: SUB }}>No shipping or trucking cost is known for this order yet.</p>}
    {openBill && state.others.length > 0 && <div className="px-3 py-3" style={{ borderTop: '1px solid ' + RULE }}>
      <div className="text-sm font-extrabold" style={{ color: YELLOW }}>Other bills</div>
      <div className="mt-1.5 grid gap-1.5">{state.others.map(b => <div key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <button type="button" className="font-extrabold underline underline-offset-2" style={{ color: YELLOW }} onClick={() => openBill(b)}>{b.number}</button>
        <span>{b.vendor}</span><span style={{ color: SUB }}>{b.kind}</span><span className="tabular-nums font-semibold">{moneyText(b.cents)}</span><span className="tabular-nums" style={{ color: SUB }}>recorded payments {moneyText(b.paidCents)}</span>{!b.checked && <span style={{ color: SUB }}>not checked yet</span>}
      </div>)}</div>
    </div>}
    {(state.others.length > 0 || lanes.some(l => l.bills.length > 0)) && <p className="px-3 py-2 text-[13px]" style={{ borderTop: '1px solid ' + RULE, color: SUB }}>To confirm payment, match each bill to its share of the wire and the posted bank transaction.</p>}
  </section>;
}
