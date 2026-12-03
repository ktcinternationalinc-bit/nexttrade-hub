'use client';

// NT exact cost matching — NexTrade orders: match each product line to the exact supplier bill line(s) its goods came from.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Link2, RefreshCw, Search, X } from 'lucide-react';
import { EXACT_TOLERANCE, rankCandidates, roundQty } from '../lib/nextrade-exact-cost';
import BillDocViewer from './BillDocViewer';
import styles from './NextradeCostMatchPanel.module.css';

const list = value => Array.isArray(value) ? value : [];
const qtyText = (value, unit) => value === null || value === undefined ? '—'
  : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 3 })} ${unit || ''}`.trim();
const money = cents => cents === null || cents === undefined ? '—'
  : (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const rateText = (rate, unit) => rate === null || rate === undefined ? '—' : `$${rate.toLocaleString('en-US', { maximumFractionDigits: 4 })} / ${unit}`;
const dateText = value => {
  if (!value) return '—';
  const d = new Date(String(value).slice(0, 10) + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : value;
};
const STATUS = {
  matched: { label: 'Matched', css: 'ok' }, part_matched: { label: 'Part matched', css: 'part' }, not_matched: { label: 'Not matched', css: 'none' },
  over_matched: { label: 'Over matched', css: 'bad' }, stale: { label: 'Invoice changed', css: 'bad' }, no_quantity: { label: 'No quantity on invoice', css: 'bad' },
  service: { label: 'Service — no goods cost', css: 'service' },
  blocked: { label: 'Cost needs review', css: 'bad' },
};
const ORIGIN = { CANADA: 'Cambridge (1001)', HOUSTON: 'Texas (1002)' };

export function orderStatus(order) {
  const goods = list(order.lines).filter(line => line.status !== 'service');
  if (!order.evidence) return 'no_evidence';
  if (!goods.length) return 'service_only';
  if (goods.some(line => line.status === 'blocked')) return 'blocked';
  if (goods.every(line => line.status === 'matched')) return 'matched';
  if (goods.some(line => ['matched', 'part_matched', 'over_matched', 'stale'].includes(line.status))) return 'part_matched';
  return 'not_matched';
}

export function orderInFilter(order, filter) {
  return filter === 'all' || (filter === 'not_matched'
    ? !['matched', 'service_only'].includes(order.state) : order.state === filter);
}

// The shape rankCandidates expects, from one server candidate row.
export function candidateForRanking(c) {
  return { ...c, bill: { id: c.bill_id, record_status: 'active', currency: c.currency, release_number: c.release_number, bill_date: c.bill_date, review_status: c.review_status },
    line: { id: c.bill_line_id, line_kind: c.line_kind || 'item', qty: c.qty, amount: c.cost_cents === null ? null : c.cost_cents / 100, unit: c.unit, description: c.description } };
}

export default function NextradeCostMatchPanel({ request, from, to, active = true, canManage = false, scopeKey = '', onSaved }) {
  const [data, setData] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('not_matched'), [open, setOpen] = useState(null), [search, setSearch] = useState(''), [showAll, setShowAll] = useState(false);
  const [qty, setQty] = useState({}), [removing, setRemoving] = useState(null), [reason, setReason] = useState(''), [viewing, setViewing] = useState(null);
  const viewButton = (key, path) => path ? <button type="button" className={styles.link} onClick={() => setViewing(viewing === key ? null : key)}>{viewing === key ? 'Hide bill' : 'View bill'}</button> : <small>No bill file attached</small>;
  const pending = useRef(null), mounted = useRef(false);

  async function load(keepNotice = false) {
    if (typeof request !== 'function' || !from || !to) return;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setBusy('list'); setError(''); if (!keepNotice) setNotice('');
    try {
      const result = await request({ action: 'list', from, to }, controller.signal);
      if (!mounted.current || pending.current !== controller) return;
      if (!Array.isArray(result.orders) || !Array.isArray(result.candidates)) throw new Error('The server returned an invalid match list.');
      setData(result);
    } catch (failure) {
      if (failure?.name !== 'AbortError' && mounted.current) setError(failure?.message || 'Matches could not be loaded.');
    } finally { if (mounted.current && pending.current === controller) { pending.current = null; setBusy(''); } }
  }
  useEffect(() => { mounted.current = true; setData(null); if (active) void load(); return () => { mounted.current = false; pending.current?.abort(); }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, active]);

  const editable = canManage && data?.can_manage === true && data?.installed !== false && !busy;
  const orders = useMemo(() => list(data?.orders).map(order => ({ ...order, state: orderStatus(order) })), [data]);
  const counts = useMemo(() => orders.reduce((n, o) => ({ ...n, [o.state]: (n[o.state] || 0) + 1 }), {}), [orders]);
  const shown = orders.filter(o => orderInFilter(o, filter));
  const candidates = useMemo(() => list(data?.candidates).map(candidateForRanking), [data]);
  const totals = useMemo(() => {
    let sold = 0, matched = 0, cost = 0, costKnown = true;
    orders.forEach(o => list(o.lines).forEach(l => {
      if (l.status === 'service' || !(l.quantity > 0) || l.unit !== 'lb') return;
      sold += l.quantity; matched += Math.min(l.matched_quantity || 0, l.quantity);
    }));
    orders.forEach(o => list(o.lines).forEach(l => { if (l.status === 'blocked') costKnown = false;
      if (l.status === 'matched') { if (Number.isSafeInteger(l.cost_cents)) cost += l.cost_cents; else costKnown = false; } }));
    return { sold: roundQty(sold), matched: roundQty(matched), cost: costKnown ? cost : null };
  }, [orders]);

  async function act(payload, key, success) {
    if (!editable) return;
    setBusy(key); setError(''); setNotice('');
    try {
      await request(payload);
      if (!mounted.current) return;
      setNotice(success); setRemoving(null); setReason('');
      onSaved?.();
      setBusy('');
      await load(true);
    } catch (failure) {
      if (mounted.current) { setError(failure?.message || 'Nothing was changed.'); setBusy(''); }
    }
  }

  function matchRow(order, line, c) {
    const left = roundQty(line.quantity - (line.matched_quantity || 0));
    const key = order.invoice_id + ':' + line.position + ':' + c.bill_line_id;
    const fallback = roundQty(Math.min(left, c.left_qty));
    const value = qty[key] ?? String(fallback);
    const asked = Number(value);
    const valid = asked > 0 && asked <= left + EXACT_TOLERANCE && asked <= c.left_qty + EXACT_TOLERANCE && Math.round(asked * 1000) / 1000 === asked;
    return <tr key={c.bill_line_id} className={c.tier === 0 ? styles.preferred : undefined}>
      <td><strong>Bill {c.bill_number || '—'}</strong><small>{c.vendor || 'Vendor not supplied'}</small><small>{dateText(c.bill_date)}{c.dated_after_sale ? ' · after the sale' : ''}</small>{viewButton('c:' + key, c.attachment_path)}
        {viewing === 'c:' + key && <div className={styles.viewer}><BillDocViewer bill={{ attachment_path: c.attachment_path }} /></div>}</td>
      <td>{c.description}<small>{c.tier === 0 ? 'Used before for this product' : c.tier === 1 ? 'Linked to this product’s cost group' : ''}{c.origin ? ` · ${c.origin === 'CANADA' ? 'Cambridge' : 'Texas'}` : ''}{c.review_status !== 'validated' ? ' · bill awaiting validation' : ''}</small></td>
      <td className={styles.num}>{rateText(c.rate, c.unit)}</td>
      <td className={styles.num}>{qtyText(c.left_qty, c.unit)}<small>of {qtyText(c.qty, c.unit)}</small></td>
      <td><input aria-label={`Quantity to match from bill ${c.bill_number}`} inputMode="decimal" value={value} disabled={!editable}
        onChange={event => setQty(previous => ({ ...previous, [key]: event.target.value.replace(/[^0-9.]/g, '') }))} />
        {valid && c.rate !== null && <small>= {money(Math.round(asked * c.rate * 100))}</small>}</td>
      <td><button type="button" className={styles.primary} disabled={!editable || !valid}
        onClick={() => act({ action: 'match', invoice_id: order.invoice_id, source_hash: order.source_hash, line_position: line.position, bill_line_id: c.bill_line_id, quantity: asked },
          'match:' + key, `Matched ${qtyText(asked, line.unit)} of ${line.product_code} on ${order.invoice_number} to bill ${c.bill_number}. Refresh the Profitability report to see it there.`)}>
        <Link2 size={14} />{busy === 'match:' + key ? 'Saving…' : 'Match'}</button></td>
    </tr>;
  }

  function matcher(order, line) {
    const sale = { unit: line.unit, quantity: line.quantity, currency: order.currency, release: order.release, invoice_date: order.invoice_date };
    const ranked = rankCandidates(sale, candidates, { preferred: line.hint_preferred, linked: line.hint_linked });
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = words.length ? ranked.filter(c => words.every(w => `${c.bill_number} ${c.vendor} ${c.description}`.toLowerCase().includes(w))) : ranked;
    const visible = showAll || words.length ? found : found.slice(0, 8);
    return <div className={styles.matcher}>
      <div className={styles.matcherHead}>
        <strong>Which bill line did these {line.product_code} goods come from?</strong>
        <span>{qtyText(roundQty(line.quantity - (line.matched_quantity || 0)), line.unit)} still to match · only {ORIGIN[order.origin] || 'same-warehouse'} lines in {line.unit} with pounds left are shown</span>
        <label className={styles.search}><Search size={14} /><input aria-label="Search bill lines" placeholder="Search bill number, vendor or description" value={search} onChange={event => setSearch(event.target.value)} /></label>
      </div>
      {!found.length ? <p className={styles.warning}><AlertTriangle size={15} />No bill line fits: same unit ({line.unit}), same warehouse, not already used up. Enter the supplier bill (with its lines) in Bills first.</p>
        : <div className={styles.scroll}><table className={styles.table}><thead><tr><th>Bill</th><th>Bill line</th><th>Price</th><th>Left on line</th><th>Quantity</th><th /></tr></thead>
          <tbody>{visible.map(c => matchRow(order, line, c))}</tbody></table></div>}
      {!showAll && !words.length && found.length > 8 && <button type="button" className={styles.link} onClick={() => setShowAll(true)}>Show all {found.length} bill lines that fit</button>}
    </div>;
  }

  function lineRow(order, line) {
    const st = STATUS[line.status] || STATUS.not_matched;
    const isOpen = open === order.invoice_id + ':' + line.position;
    const canMatch = editable && ['not_matched', 'part_matched'].includes(line.status);
    return <div key={line.position} className={styles.line}>
      <div className={styles.lineHead}>
        <div className={styles.product}><strong>{line.product_code || line.description}</strong>{line.status !== 'service' && <small>{String(line.description || '').split(/\r?\n/).slice(1).join(' ').trim()}</small>}</div>
        {line.status !== 'service' && <div className={styles.qty}><span>Sold <b>{qtyText(line.quantity, line.unit)}</b></span><span>Matched <b>{qtyText(line.matched_quantity || 0, line.unit)}</b></span></div>}
        <span className={`${styles.chip} ${styles[st.css]}`}>{st.label}</span>
        {line.status === 'matched' && <span className={styles.cost}>{money(line.cost_cents)}</span>}
        {canMatch && <button type="button" className={styles.button} onClick={() => { setOpen(isOpen ? null : order.invoice_id + ':' + line.position); setSearch(''); setShowAll(false); }}>
          {isOpen ? <><X size={14} />Close</> : <><Link2 size={14} />{line.status === 'part_matched' ? 'Match the rest' : 'Match'}</>}</button>}
      </div>
      {line.status === 'stale' && <p className={styles.warning}><AlertTriangle size={15} />The invoice or a matched bill line changed after it was matched, so this line has no cost until a person checks it. Check each match below; remove any that no longer fit and match again.</p>}
      {line.cost_blocked_reason && <p className={styles.warning} role="status"><AlertTriangle size={15} />{line.cost_blocked_reason}</p>}
      {line.status === 'part_matched' && <p className={styles.note}>Until the rest is matched, Profitability uses this product’s usual estimate for the rest — or shows the cost as unknown if there is none.</p>}
      {line.status === 'over_matched' && <p className={styles.warning}><AlertTriangle size={15} />More is matched than was sold. Remove a match.</p>}
      {list(line.matches).map(m => <div key={m.id} className={styles.match}>
        {line.status === 'blocked' ? <AlertTriangle size={14} /> : <Check size={14} />}
        <span>{m.hidden ? 'Bill evidence is unavailable or outside your permitted scope' : <>Bill <b>{m.bill_number}</b> · {m.vendor} · {dateText(m.bill_date)} · {m.description}</>}</span>
        <span className={styles.num}>{qtyText(m.quantity, m.unit)} = <b>{money(m.cents)}</b></span>
        {m.bill_changed === 'identity' && <small className={styles.alert}>Bill line changed since matching</small>}
        {m.bill_changed === 'amount' && <small>Bill amount changed since matching — the current amount is used</small>}
        {!m.hidden && viewButton('m:' + m.id, m.attachment_path)}
        {editable && !m.hidden && removing !== m.id && <button type="button" className={styles.link} onClick={() => { setRemoving(m.id); setReason(''); }}>Remove</button>}
        {removing === m.id && <span className={styles.remove}>
          <input aria-label="Why is this match removed" placeholder="Why? (e.g. wrong bill)" value={reason} onChange={event => setReason(event.target.value)} />
          <button type="button" className={styles.button} disabled={reason.trim().length < 3 || !!busy}
            onClick={() => act({ action: 'remove', match_id: m.id, reason: reason.trim() }, 'remove:' + m.id, `Match removed from ${order.invoice_number} (kept in history). Refresh the Profitability report to see it there.`)}>Remove match</button>
          <button type="button" className={styles.link} onClick={() => setRemoving(null)}>Cancel</button></span>}
        {viewing === 'm:' + m.id && <div className={styles.viewer}><BillDocViewer bill={{ attachment_path: m.attachment_path }} /></div>}
      </div>)}
      {isOpen && matcher(order, line)}
    </div>;
  }

  if (!active) return null;
  const tabs = [['not_matched', 'Needs attention'], ['part_matched', 'Part matched'], ['matched', 'Matched'], ['all', 'All']];
  return <section className={styles.root} aria-label="Match costs to NexTrade orders" aria-busy={!!busy}>
    <header className={styles.header}>
      <div><h3>Match costs to orders (exact)</h3>
        <p>For each NexTrade order, pick the supplier bill line the goods came from. Cost = quantity sold × that bill line’s own price. A bill line’s pounds can be used only once; units are never converted; unmatched stays “cost unknown”, never $0.</p></div>
      <button type="button" className={styles.button} disabled={!!busy || typeof request !== 'function'} onClick={() => load()}><RefreshCw size={15} />{busy === 'list' ? 'Loading…' : 'Refresh'}</button>
    </header>
    {error && <p role="alert" className={styles.error}><AlertTriangle size={15} />{error}</p>}
    {notice && <p role="status" className={styles.success}><Check size={15} />{notice}</p>}
    {data?.installed === false && <p className={styles.warning}><AlertTriangle size={15} />Exact matching is not switched on yet: its SQL (sql/nextrade-exact-cost-matches.sql) has to be run once in Supabase. Until then this list is read-only.</p>}
    {data && !canManage && <p className={styles.warning}>You can see the matches. Matching needs the NextTrade Manage permission.</p>}
    {data?.visibility_floor && <p className={styles.warning}>Your permitted history begins {data.visibility_floor}. Earlier orders and bills are not shown.</p>}
    {data && <>
      <div className={styles.summary}>
        <span><b>{orders.length}</b> orders</span>
        <span><b>{qtyText(totals.matched, 'lb')}</b> of {qtyText(totals.sold, 'lb')} matched</span>
        <span>Usable matched cost <b>{money(totals.cost)}</b></span>
      </div>
      <div className={styles.tabs} role="tablist">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={filter === key}
        className={filter === key ? styles.tabOn : styles.tab} onClick={() => setFilter(key)}>
        {label} <span>{key === 'all' ? orders.length : key === 'not_matched' ? orders.filter(o => orderInFilter(o, key)).length : counts[key] || 0}</span></button>)}</div>
      {!shown.length && <p className={styles.empty}>{filter === 'not_matched' ? 'No orders need matching or cost review.' : 'No orders here.'}</p>}
      {shown.map(order => <article key={order.invoice_id} className={styles.order}>
        <header><div><strong>{order.invoice_number}</strong><span>{order.customer}</span></div>
          <div className={styles.meta}><span>{dateText(order.invoice_date)}</span><span>{ORIGIN[order.origin] || 'Warehouse unknown'}</span></div></header>
        {!order.evidence ? <p className={styles.warning}><AlertTriangle size={15} />The original invoice lines (quantities and units) have not been captured for this invoice, so there is nothing to match yet.</p>
          : list(order.lines).map(line => lineRow(order, line))}
      </article>)}
    </>}
    {!data && !busy && !error && <p className={styles.empty}>Not loaded yet. Press Refresh.</p>}
  </section>;
}
