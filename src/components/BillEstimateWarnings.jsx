'use client';
// SHIPPING COSTS TO CHECK, on My work (Max, 24 Dec 2026: "what am I supposed to be seeing?"). One row per bill: which order, what KTC expected,
// what was typed, what was billed, and how far apart. "See why" opens the order at its bills, where the next step stands.
import React, { useEffect, useRef, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { GROUPS, LANE_NAME, differenceText, moneyText } from '../lib/shipping-cost-words';
import { BOX, FigureHead, Figures, GRID, INK, RULE, SUB, YELLOW } from './ShippingCostParts';

const FIRST = 3; // rows shown before "more"
// these groups say in the title what is wrong; the others need one more sentence on the row
const TITLE_SAYS_IT = { unchecked: 1, charged: 1 };

function post(userId, payload) {
  return hubFetch('/api/work-feed/bill-estimate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: userId }, payload)) })
    .then(async r => ({ ...(await r.json().catch(() => ({ ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }))), status: r.status }))
    .catch(() => ({ ok: false, error: 'Could not reach the server.' }));
}
const loadsOf = lines => lines.reduce((n, line) => n + line.items.length, 0);

function Row({ line, here, refRow, onSee, disabled }) {
  const releases = line.releases.join(' + ');
  return <div className={GRID + ' px-3 py-2.5'} style={{ borderTop: '1px solid ' + RULE, outline: here ? '3px solid ' + YELLOW : undefined, outlineOffset: -3 }}
    data-testid="shipping-cost-line" tabIndex={-1} ref={refRow}>
    <span className="col-span-3 xl:col-span-1 block min-w-0" style={{ overflowWrap: 'anywhere' }}>
      <span className="block text-[15px] font-bold" style={{ color: YELLOW, fontFamily: 'ui-monospace, Consolas, monospace' }}>{releases}</span>
      <span className="block text-[13px]" style={{ color: SUB }}>{[line.customer, line.name, line.company].filter(Boolean).join(' · ')}</span>
      {!TITLE_SAYS_IT[line.group] ? <span className="block text-[13px]" style={{ color: INK }}>{line.sentence}</span>
        : line.missing && <span className="block text-[13px]" style={{ color: INK }}>{line.missing}</span>}
    </span>
    <Figures line={line} />
    {onSee && line.order ? <button type="button" disabled={disabled} onClick={() => onSee(line)} aria-label={'See why: ' + line.name + ' of ' + releases}
      className="col-span-3 xl:col-span-1 px-2 py-2 text-sm font-extrabold hover:bg-yellow-400 hover:text-black focus-visible:outline-2 focus-visible:outline-white"
      style={{ border: '2px solid ' + YELLOW, color: YELLOW }}>See why →</button> : <span className="hidden xl:block" />}
  </div>;
}

function Group({ group, lines, open, onToggle, all, onAll, rowProps }) {
  const loads = loadsOf(lines);
  const shown = all ? lines : lines.slice(0, FIRST);
  const hint = loads > lines.length ? group.hint + ' · ' + loads + ' orders on ' + lines.length + ' rows' : group.hint;
  return <section aria-label={group.title} style={{ borderTop: '2px solid #525252' }} data-testid={'shipping-cost-group-' + group.id}>
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
      <span className="px-2 py-0.5 text-center text-base font-extrabold tabular-nums" style={{ background: YELLOW, color: '#000000', minWidth: 40 }}>{loads}</span>
      <span className="flex-1 min-w-0 md:flex md:flex-wrap md:items-baseline md:gap-x-3">
        <span className="block text-base font-extrabold" style={{ color: INK }}>{group.title}</span>
        <span className="block text-sm" style={{ color: SUB }}>{hint}</span>
      </span>
      <span aria-hidden="true" style={{ color: YELLOW, fontSize: 26, lineHeight: 1 }}>{open ? '▾' : '▸'}</span>
    </button>
    {open && <div className="pb-1">
      <FigureHead />
      {shown.map(line => <Row key={line.key} line={line} {...rowProps(line)} />)}
      {lines.length > FIRST && <button type="button" onClick={onAll} className="block w-full px-3 py-2.5 text-left text-sm font-bold" style={{ borderTop: '1px solid ' + RULE, color: YELLOW }}>
        {all ? '▴ Show fewer' : '▸ ' + (lines.length - FIRST) + ' more'}
      </button>}
    </div>}
  </section>;
}

export default function BillEstimateWarnings({ userId, isSuper, refresh, onOpen, shippingReview, onReviewHandled }) {
  const [state, setState] = useState({ loading: true });
  const [turn, setTurn] = useState(0);
  const [folded, setFolded] = useState({}); // group → open or closed, once the person touched it
  const [all, setAll] = useState({});
  const [showSeen, setShowSeen] = useState(false);
  const [notice, setNotice] = useState(null);
  const [here, setHere] = useState(null); // the row the person came back to
  const hereRow = useRef(null);

  useEffect(() => { setFolded({}); setAll({}); setShowSeen(false); setNotice(null); setHere(null); }, [userId]);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    setState(prev => prev.viewer === userId ? { ...prev, loading: true } : { loading: true });
    post(userId, { action: 'list' }).then(answer => { if (live) setState({ loading: false, ...answer, viewer: userId }); });
    return () => { live = false; };
  }, [userId, turn, refresh]);

  // Back from an order: show the same row again, or say that it is done. The list can arrive later than the click on Back.
  useEffect(() => {
    if (!shippingReview || state.viewer !== userId || state.loading) return;
    if (shippingReview.userId !== userId || state.status === 403) { onReviewHandled(); return; }
    if (!state.ok) return;
    onReviewHandled();
    const line = (state.lines || []).find(l => l.items.some(i => i.key === shippingReview.key));
    if (!line) { setHere(null); setNotice(shippingReview.title + ' is done. It is no longer on the list.'); return; }
    const same = line.items.some(i => i.key === shippingReview.key && i.fingerprint === shippingReview.fingerprint);
    setFolded(f => ({ ...f, [line.group]: true })); setAll(a => ({ ...a, [line.group]: true })); setHere(line.key);
    setNotice(same ? null : shippingReview.title + ' changed. Look at the new amounts.');
  }, [shippingReview, onReviewHandled, state, userId]);
  useEffect(() => {
    if (!here) return;
    hereRow.current?.focus({ preventScroll: true });
    hereRow.current?.scrollIntoView({ block: 'center' });
  }, [here]);

  if (state.viewer !== userId || state.status === 403) return null;
  if (state.loading && !state.lines) return null;
  if (!state.ok) {
    return <p role="status" className="mb-3 text-sm" style={{ color: '#fecaca' }} data-testid="bill-estimate-error">The shipping costs could not be checked: {state.error || 'no answer'} <button type="button" onClick={() => setTurn(t => t + 1)} className="underline">Try again</button></p>;
  }
  const lines = state.lines || [];
  const history = state.history || [];
  const groups = GROUPS.map(group => ({ group, lines: lines.filter(l => l.group === group.id) })).filter(g => g.lines.length);

  function see(line) {
    const title = 'Release ' + line.releases.join(' + ') + ' · ' + line.name;
    onOpen({ kind: 'order', ...line.order, section: 'bills', part: line.part }, {
      title, todo: title + ' — ' + line.sentence, shippingReview: { userId, key: line.items[0].key, fingerprint: line.items[0].fingerprint, title },
    });
  }

  return <div data-testid="bill-estimate-warnings">
    {notice && <p role="status" className="mb-2 px-3 py-2 text-sm font-bold" style={{ background: YELLOW, color: '#000000' }}>{notice}</p>}
    {lines.length > 0 && <section aria-label="Shipping costs to check" className="mb-3" style={{ border: '2px solid ' + YELLOW, background: BOX, color: INK }}>
      <div className="flex items-center justify-between gap-3 px-3 py-2" style={{ background: YELLOW, color: '#000000' }}>
        <h3 className="text-base md:text-lg font-extrabold">SHIPPING COSTS TO CHECK · {loadsOf(lines)}</h3>
        <button type="button" className="text-sm font-bold underline" disabled={state.loading} onClick={() => setTurn(t => t + 1)}>{state.loading ? 'Reading…' : 'Refresh'}</button>
      </div>
      {groups.map(({ group, lines: list }, i) => <Group key={group.id} group={group} lines={list} open={folded[group.id] ?? i === 0} all={!!all[group.id]}
        onToggle={() => setFolded(f => ({ ...f, [group.id]: !(f[group.id] ?? i === 0) }))} onAll={() => setAll(a => ({ ...a, [group.id]: !a[group.id] }))}
        rowProps={line => ({ here: here === line.key, refRow: here === line.key ? hereRow : null, onSee: onOpen && see, disabled: state.loading })} />)}
    </section>}
    {isSuper && history.length > 0 && <section className="mb-3 px-3 py-2" style={{ background: BOX, border: '2px solid ' + YELLOW, color: INK }} data-testid="bill-estimate-seen">
      <button type="button" onClick={() => setShowSeen(v => !v)} className="text-sm font-extrabold" style={{ color: YELLOW }} aria-expanded={showSeen}>
        {showSeen ? '▾' : '▸'} Left as it is · {history.length} (only you see this)
      </button>
      {showSeen && history.map(r => <div key={'h' + r.id} className="py-2 mt-2" style={{ borderTop: '1px solid ' + RULE }}>
        <div className="text-sm font-bold">Release {r.release_number || '—'} · {LANE_NAME[r.part] || r.part}{r.current ? '' : ' · the amounts changed since'}</div>
        <div className="text-[13px] tabular-nums" style={{ color: SUB }}>Expected {moneyText(r.estimate_cents)} · typed {moneyText(r.typed_cents)} · billed {moneyText(r.bill_cents)}</div>
        {(Array.isArray(r.differences) ? r.differences : []).map(d => <div key={d.kind} className="text-[13px]" style={{ color: SUB }}>{differenceText(d)}</div>)}
        <div className="text-sm mt-1"><strong>{r.reason}</strong> · {r.seen_by_name || 'someone'}{r.seen_at ? ', ' + String(r.seen_at).slice(0, 10) : ''}</div>
      </div>)}
    </section>}
  </div>;
}
