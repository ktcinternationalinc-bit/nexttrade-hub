'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, RefreshCw, Search, X } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import styles from './InboundOrderEvidencePanel.module.css';

const ENDPOINT = '/api/accounting/inbound-order-evidence';
const MAX_SELECTED = 5;
const sources = new Set(['nextrade-live', 'nextrade-staging']);
const identity = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? String(Number(value)) : null;
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const dateLabel = value => validDate(String(value || '').slice(0, 10)) ? new Date(String(value).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'Not supplied';
const timeLabel = value => validTime(value) ? new Date(value).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : 'Not checked';
const reference = row => row.release_number && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(row.release_number) ? row.release_number : `Order ${row.order_id}`;
const customer = row => row.customer_name || 'Customer not supplied';
const issueLabel = value => ({
  order_membership_not_checked: 'Order receipts have not been checked', latest_order_check_failed: 'Latest warehouse check failed',
  order_membership_not_ready: 'Order membership needs review', order_receipt_evidence_changed: 'Receipt evidence changed',
  overlapping_order_checks: 'Overlapping warehouse checks', order_read_time_invalid: 'Check timestamp needs review',
  order_evidence_changed: 'Order evidence changed during this batch',
  order_not_found: 'Order not found in the warehouse', order_membership_incomplete: 'Incomplete order membership',
  warehouse_response_incomplete: 'Incomplete warehouse response', order_has_no_pallets: 'No linked pallets',
  missing_order_has_links: 'Pallet links remain for a missing order', draft_or_unknown_order: 'Draft or unknown order',
  in_house_or_unknown_order: 'In-house or unknown order', missing_release_label: 'Release reference missing',
  order_not_shipped: 'Shipment is not confirmed', orphan_pallet_membership: 'Pallet or receipt link missing',
  repeated_membership_link: 'Repeated pallet link', multiple_order_memberships: 'Pallet linked more than once',
  receipt_missing_or_conflicting: 'Receipt missing or conflicting', scan_missing_or_conflicting: 'Scan missing or conflicting',
  receipt_basis_not_ready: 'Receipt scan-in weights need review', scan_weight_not_ready: 'Scan-in weight unavailable',
  outbound_link_conflict: 'Outbound link conflicts with the order', order_membership_mismatch: 'Order and receipt membership differ',
  order_membership_ambiguous: 'Ambiguous pallet membership', order_weight_out_of_range: 'Scan-in weight out of range',
})[value] || String(value).replace(/_/g, ' ');

function stateFor(row, uncertain) {
  if (uncertain.has(String(row.order_id))) return 'uncertain';
  if (row.eligible !== true) return 'unavailable';
  if (!row.evidence?.checked_at) return 'unchecked';
  return row.evidence.usable_for_costing === true ? 'checked' : 'review';
}
const stateLabel = state => ({ uncertain: 'Refresh not confirmed', unavailable: 'Unavailable', unchecked: 'Not checked', checked: 'Checked', review: 'Needs review' })[state];

async function request(body, signal) {
  const response = await hubFetch(ENDPOINT, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  let result;
  try { result = await response.json(); } catch {
    const error = new Error('The server response could not be read.'); error.status = response.status; throw error;
  }
  if (!response.ok || result?.ok !== true || result.installed === false) {
    const error = new Error(result?.installed === false ? 'Order evidence is unavailable. Database setup is required.'
      : result?.error || `Order evidence request failed (HTTP ${response.status}).`);
    error.status = response.status; throw error;
  }
  return result;
}

// Work feed tidy-up (Max, 5 Dec): optional plain line (intro) and "← Back to my work feed" (backLabel + onBack: this panel's own
// guarded close, then the caller's). Display only; without them (Profitability) the panel is unchanged.
export default function InboundOrderEvidencePanel({ userProfile, from, to, active = true, onChanged, onClose, intro = '', backLabel = '', onBack = null }) {
  const uid = useId(), panel = useRef(null), heading = useRef(null), selectAll = useRef(null);
  const mounted = useRef(false), latest = useRef(null), pending = useRef(null), generation = useRef(0);
  const [dates, setDates] = useState({ from: from || '', to: to || '' });
  const [stored, setStored] = useState(null), [selected, setSelected] = useState([]), [uncertainIds, setUncertainIds] = useState([]);
  const [busy, setBusy] = useState(''), [stale, setStale] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [search, setSearch] = useState(''), [filter, setFilter] = useState('all');
  const scope = JSON.stringify(userProfile || null), userId = userProfile?.id;
  const data = stored?.scope === scope ? stored.result : null;
  const orders = data?.orders || [];
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const uncertain = useMemo(() => new Set(uncertainIds), [uncertainIds]);
  const validRange = validDate(dates.from) && validDate(dates.to) && dates.from >= '2019-01-01' && dates.from <= dates.to
    && Date.parse(dates.to) - Date.parse(dates.from) <= 3660 * 86400000;
  const rangeChanged = !!data && (dates.from !== stored.requested.from || dates.to !== stored.requested.to);
  const canSelect = !!data && data.can_refresh === true && !busy && !stale && !rangeChanged && active;
  const visible = orders.filter(row => (filter === 'all' || stateFor(row, uncertain) === filter)
    && [reference(row), customer(row), row.shipped_date].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const eligibleVisible = visible.filter(row => row.eligible === true);
  const visibleSelected = eligibleVisible.filter(row => selectedSet.has(String(row.order_id))).length;
  const allVisibleSelected = eligibleVisible.length > 0 && visibleSelected === eligibleVisible.length;
  latest.current = { scope, active, userId, onChanged, onClose, selected };

  function confirmDiscard() { return !latest.current.selected.length || window.confirm('Clear the selected orders?'); }
  function notifyChanged(operation) {
    if (operation?.kind !== 'refresh' || operation.scope !== latest.current.scope || operation.notified) return;
    operation.notified = true;
    try { latest.current.onChanged?.(); } catch { /* Report refresh is owned by the parent; never repeat the warehouse request. */ }
  }
  function begin(kind, ids = []) {
    if (!mounted.current || !latest.current.active || !latest.current.userId || pending.current) return null;
    const operation = { kind, ids, scope: latest.current.scope, generation: ++generation.current, controller: new AbortController() };
    pending.current = operation; setBusy(kind); setError(''); setNotice('');
    return operation;
  }
  function current(operation) {
    return mounted.current && latest.current.active && latest.current.scope === operation.scope && pending.current === operation
      && generation.current === operation.generation && !operation.controller.signal.aborted;
  }
  function failed(failure, operation) {
    if (!current(operation)) return;
    setStale(true); notifyChanged(operation);
    if (operation.kind === 'refresh') setUncertainIds(value => [...new Set([...value, ...operation.ids])]);
    setError((failure.message || 'Order evidence could not be confirmed.') + (operation.kind === 'refresh'
      ? ' The warehouse check may have been recorded. Load orders before another refresh.' : ' No new order list was loaded.'));
    if ([401, 403].includes(failure.status)) { setStored(null); setSelected([]); setUncertainIds([]); }
  }
  function finish(operation) {
    if (pending.current !== operation) return;
    pending.current = null;
    if (mounted.current) setBusy('');
  }
  function close() { closeThen(null); }
  function closeThen(after) {
    if (pending.current?.kind === 'refresh' || !confirmDiscard()) return;
    generation.current += 1; pending.current?.controller.abort(); pending.current = null; setBusy('');
    latest.current.onClose?.();
    if (typeof after === 'function') after();
  }
  async function loadOrders() {
    if (!validRange || pending.current || !confirmDiscard()) return;
    const requested = { ...dates }, operation = begin('list'); if (!operation) return;
    try {
      const result = await request({ action: 'list', ...requested, user_id: userId }, operation.controller.signal);
      if (!current(operation)) return;
      if (!sources.has(result.source) || result.warehouse_read !== false || !Array.isArray(result.orders)
        || typeof result.can_refresh !== 'boolean' || !validDate(result.from) || result.from < requested.from || result.to !== requested.to
        || new Set(result.orders.map(row => identity(row.order_id))).size !== result.orders.length
        || result.orders.some(row => !identity(row.order_id) || row.source !== result.source || row.section !== 'main' || typeof row.eligible !== 'boolean'
          || (row.evidence && (row.evidence.source !== result.source || String(row.evidence.order_id) !== String(row.order_id) || typeof row.evidence.usable_for_costing !== 'boolean')))) {
        throw new Error('Order list confirmation is incomplete.');
      }
      setStored({ scope: operation.scope, requested, result }); setSelected([]); setUncertainIds([]); setStale(false);
      setNotice('Orders loaded. Stored evidence only.');
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
  }
  async function refreshSelected() {
    if (!canSelect || !selected.length || selected.length > MAX_SELECTED || pending.current) return;
    const ids = [...selected];
    if (ids.some(id => !orders.some(row => String(row.order_id) === id && row.eligible === true))) return;
    const operation = begin('refresh', ids); if (!operation) return;
    try {
      const result = await request({ action: 'refresh', ...stored.requested, source: data.source, order_ids: ids, user_id: userId }, operation.controller.signal);
      if (!current(operation)) return;
      if (result.source !== data.source || result.warehouse_read !== true
        || typeof result.can_refresh !== 'boolean' || typeof result.complete !== 'boolean'
        || !Array.isArray(result.results) || result.results.length !== ids.length
        || new Set(result.results.map(row => identity(row.order_id))).size !== ids.length
        || new Set(result.results.map(row => identity(row.read_id))).size !== ids.length
        || result.results.some(row => !ids.includes(identity(row.order_id)) || row.source !== data.source
          || typeof row.ok !== 'boolean' || !identity(row.read_id) || !validTime(row.checked_at)
          || typeof row.attempted !== 'boolean' || (row.ok && !row.attempted)
          || typeof row.usable_for_costing !== 'boolean' || !Array.isArray(row.flags) || row.as_of_snapshot !== true
          || (row.ok ? !validTime(row.generated_at) || row.order?.source !== data.source || row.order?.section !== 'main'
            || identity(row.order?.order_id) !== identity(row.order_id) || typeof row.order?.usable_for_costing !== 'boolean'
            || (row.usable_for_costing && (!row.order.usable_for_costing || row.flags.length > 0))
            : row.order !== null || row.generated_at !== null || row.usable_for_costing !== false
              || !row.flags.includes('latest_order_check_failed') || typeof row.error !== 'string' || !row.error))
        || JSON.stringify(result.attempted_order_ids) !== JSON.stringify(result.results.filter(row => row.attempted).map(row => row.order_id))
        || JSON.stringify(result.completed_order_ids) !== JSON.stringify(result.results.filter(row => row.ok).map(row => row.order_id))
        || result.complete !== result.results.every(row => row.ok && row.usable_for_costing)) {
        throw new Error('Warehouse check confirmation is incomplete.');
      }
      const updates = new Map(result.results.map(row => [identity(row.order_id), row]));
      setStored(previous => previous?.scope !== operation.scope ? previous : { ...previous, result: { ...previous.result,
        can_refresh: result.can_refresh, orders: previous.result.orders.map(row => updates.has(String(row.order_id))
          ? { ...row, evidence: updates.get(String(row.order_id)) } : row) } });
      const failures = result.results.filter(row => !row.ok), checked = ids.length - failures.length;
      setSelected(failures.map(row => identity(row.order_id))); setUncertainIds(value => value.filter(id => !updates.has(id)));
      const reviewed = result.results.filter(row => row.ok && !row.usable_for_costing).length;
      setNotice(`${checked} order${checked === 1 ? '' : 's'} checked.${reviewed ? ` ${reviewed} ${reviewed === 1 ? 'needs' : 'need'} review.` : ''} Report results have not been refreshed.`);
      if (failures.length) setError(`${failures.length} order check${failures.length === 1 ? '' : 's'} failed. Earlier evidence for those orders is no longer usable. No checks were retried.`);
      notifyChanged(operation);
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
  }
  function toggleOrder(id) {
    if (!canSelect) return;
    setSelected(value => value.includes(id) ? value.filter(key => key !== id) : value.length < MAX_SELECTED ? [...value, id] : value);
    setNotice('');
  }
  function toggleAll() {
    if (!canSelect) return;
    const visibleIds = new Set(eligibleVisible.map(row => String(row.order_id)));
    setSelected(value => allVisibleSelected ? value.filter(id => !visibleIds.has(id))
      : [...new Set([...value, ...visibleIds])].slice(0, MAX_SELECTED));
    setNotice('');
  }

  useEffect(() => {
    mounted.current = true;
    return () => { notifyChanged(pending.current); mounted.current = false; generation.current += 1; pending.current?.controller.abort(); pending.current = null; };
  }, []);
  useEffect(() => {
    generation.current += 1; pending.current?.controller.abort(); pending.current = null;
    setStored(null); setSelected([]); setUncertainIds([]); setBusy(''); setStale(false); setError(''); setNotice(''); setSearch(''); setFilter('all');
  }, [scope]);
  useEffect(() => {
    if (!active) {
      const operation = pending.current;
      if (operation?.kind === 'refresh') {
        notifyChanged(operation); setUncertainIds(value => [...new Set([...value, ...operation.ids])]);
        setError('The warehouse check was interrupted and may have been recorded. Load orders before another refresh.'); setNotice('');
      }
      generation.current += 1; operation?.controller.abort(); pending.current = null; setBusy(''); setStale(true);
      return undefined;
    }
    const before = document.activeElement, node = panel.current; heading.current?.focus();
    return () => { if (node?.contains(document.activeElement) || document.activeElement === document.body) before?.focus?.(); };
  }, [active]);
  useEffect(() => { setDates({ from: from || '', to: to || '' }); }, [from, to]);
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = visibleSelected > 0 && !allVisibleSelected; }, [visibleSelected, allVisibleSelected, data]);
  useEffect(() => {
    function beforeUnload(event) { if (pending.current?.kind === 'refresh') { event.preventDefault(); event.returnValue = ''; } }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  if (!active) return null;
  return <section ref={panel} className={styles.panel} aria-labelledby={`${uid}-title`} aria-busy={!!busy}
    onKeyDown={event => { if (event.key === 'Escape' && onClose && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    {(intro || (backLabel && onBack)) && <div style={{ background: '#000000', color: '#ffffff', padding: '10px 12px', margin: '0 0 14px', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }} data-testid="feed-panel-intro">
      {backLabel && onBack && <button type="button" style={{ background: '#ffffff', color: '#000000', border: '1px solid #ffffff', borderRadius: 0, padding: '8px 14px', fontWeight: 800, fontSize: 13, whiteSpace: 'nowrap' }} data-testid="feed-panel-back" disabled={busy === 'refresh'} onClick={() => closeThen(onBack)}>{'← ' + backLabel}</button>}
      {intro && <p style={{ flex: '1 1 320px', minWidth: 0, fontSize: 13, lineHeight: 1.45, color: '#e5e5e5' }}>{intro}</p>}
    </div>}
    <header className={styles.header}><div><h2 ref={heading} tabIndex={-1} id={`${uid}-title`}>Pallet-to-inbound links</h2><p>Main warehouse orders / Original scan-in weights</p></div>
      {onClose && <button type="button" className={styles.iconButton} title="Close order receipt evidence" aria-label="Close order receipt evidence" disabled={busy === 'refresh'} onClick={close}><X size={18} /></button>}
    </header>
    <div className={styles.filters}>
      <label>Shipped from<input type="date" min="2019-01-01" value={dates.from} disabled={!!busy} onChange={event => setDates(value => ({ ...value, from: event.target.value }))} /></label>
      <label>Shipped to<input type="date" min={dates.from || '2019-01-01'} value={dates.to} disabled={!!busy} onChange={event => setDates(value => ({ ...value, to: event.target.value }))} /></label>
      <button type="button" className={styles.secondaryButton} disabled={!userId || !validRange || !!busy} onClick={loadOrders}><Download size={16} />{busy === 'list' ? 'Loading orders...' : 'Load orders'}</button>
    </div>
    {!validRange && <p className={styles.warning}>Choose a valid shipping period from 2019 onward, up to 10 years.</p>}
    {!userId && <p className={styles.warning}>Sign in to load order evidence.</p>}
    {error && <p className={styles.error} role="alert"><AlertTriangle size={17} /><span>{error}</span></p>}
    {notice && <p className={styles.notice} role="status"><Check size={17} /><span>{notice}</span></p>}
    {data && <>
      <div className={styles.scope}><span>{data.source === 'nextrade-live' ? 'Live warehouse source' : 'Staging warehouse source'}</span>
        <span>{dateLabel(data.from)} - {dateLabel(data.to)}</span><span>Stored, dated evidence</span>
        {data.history_floor && <span>History permitted from {dateLabel(data.history_floor)}</span>}{!data.can_refresh && <strong>Read-only access</strong>}
      </div>
      {(stale || rangeChanged) && <p className={styles.warning}>{rangeChanged ? 'Shipping period changed.' : 'Loaded evidence needs review.'} Load orders before refreshing warehouse evidence.</p>}
      <div className={styles.listFilters}>
        <label className={styles.search}>Find an order<div><Search size={15} /><input type="search" placeholder="Customer or release" value={search} disabled={!!busy} onChange={event => setSearch(event.target.value)} /></div></label>
        <label>Evidence status<select value={filter} disabled={!!busy} onChange={event => setFilter(event.target.value)}>
          <option value="all">All</option><option value="unchecked">Not checked</option><option value="checked">Checked</option><option value="review">Needs review</option><option value="uncertain">Refresh not confirmed</option><option value="unavailable">Unavailable</option>
        </select></label>
      </div>
      <div className={styles.actions}>
        <label className={styles.checkboxLabel}><input ref={selectAll} type="checkbox" aria-label="Select all eligible visible orders, up to 5" checked={allVisibleSelected}
          disabled={!canSelect || !eligibleVisible.length || (selected.length >= MAX_SELECTED && visibleSelected === 0)} onChange={toggleAll} />Select all <small>(max 5)</small></label>
        <span className={styles.selectionCount} aria-live="polite">{selected.length} selected{selected.some(id => !visible.some(row => String(row.order_id) === id)) ? ` / ${selected.filter(id => !visible.some(row => String(row.order_id) === id)).length} hidden by filters` : ''}</span>
        <button type="button" className={styles.iconButton} title="Clear selection" aria-label="Clear selection" disabled={!!busy || !selected.length} onClick={() => setSelected([])}><X size={16} /></button>
        <button type="button" className={styles.primaryButton} disabled={!canSelect || !selected.length} onClick={refreshSelected}><RefreshCw size={16} className={busy === 'refresh' ? styles.spinning : ''} />{busy === 'refresh' ? 'Checking warehouse...' : 'Refresh selected'}</button>
      </div>
      <p className={styles.count}>{visible.length} of {orders.length} orders{selected.length === MAX_SELECTED ? ' / Selection limit reached' : ''}</p>
      <div className={styles.tableRegion} tabIndex={0} aria-label="Warehouse orders">
        <table className={styles.table}><thead><tr><th scope="col"><span className={styles.srOnly}>Select</span></th><th scope="col">Customer / Release</th><th scope="col">Shipped</th><th scope="col">Evidence</th><th scope="col">Last checked</th></tr></thead>
          <tbody>{visible.map(row => {
            const id = String(row.order_id), state = stateFor(row, uncertain), evidence = row.evidence;
            const flags = [...new Set([...(Array.isArray(row.flags) ? row.flags : []), ...(evidence?.flags || []), ...(evidence?.order?.flags || [])])];
            return <tr key={id} className={selectedSet.has(id) ? styles.selectedRow : ''}>
              <td className={styles.selectCell}><input type="checkbox" aria-label={`Select ${reference(row)} - ${customer(row)} (order ${id})`} checked={selectedSet.has(id)}
                disabled={!canSelect || row.eligible !== true || (!selectedSet.has(id) && selected.length >= MAX_SELECTED)} onChange={() => toggleOrder(id)} /></td>
              <td className={styles.identityCell}><strong>{customer(row)}</strong><span>{reference(row)}</span><small>Order {id} / {row.status ? String(row.status).replace(/_/g, ' ') : 'Shipment status unavailable'}</small></td>
              <td className={styles.shippedCell} data-label="Shipped">{dateLabel(row.shipped_date)}</td>
              <td className={styles.evidenceCell}><span className={state === 'checked' ? styles.checkedBadge : styles.reviewBadge}>{stateLabel(state)}</span>
                {row.eligible !== true && <small>Conflicting shipping evidence</small>}
                {(flags.length > 0 || evidence?.order) && <details><summary>Evidence details</summary>
                  {flags.length > 0 && <ul>{flags.map(flag => <li key={flag}>{issueLabel(flag)}</li>)}</ul>}
                  {evidence?.error && <small>{evidence.error}</small>}
                  {evidence?.order && <dl><div><dt>Pallet links</dt><dd>{Number.isSafeInteger(evidence.order.link_count) ? evidence.order.link_count : 'Unavailable'}</dd></div>
                    <div><dt>Original scan-in lb</dt><dd>{typeof evidence.order.source_scanned_weight_lb === 'number' && Number.isFinite(evidence.order.source_scanned_weight_lb) ? evidence.order.source_scanned_weight_lb.toLocaleString('en-US', { maximumFractionDigits: 6 }) : 'Unavailable'}</dd></div></dl>}
                  {evidence?.generated_at && <small>Warehouse snapshot: {timeLabel(evidence.generated_at)}</small>}
                </details>}
              </td>
              <td className={styles.checkedCell} data-label="Last checked">{timeLabel(evidence?.checked_at)}{evidence?.checked_at && <small>{evidence.flags?.includes('latest_order_check_failed') ? 'Failed attempt' : 'As-of evidence'}{state === 'uncertain' ? ' / Refresh not confirmed' : ''}</small>}</td>
            </tr>;
          })}</tbody>
        </table>
        {!visible.length && <p className={styles.empty}>{orders.length ? 'No orders match these filters.' : 'No orders in the permitted shipping period.'}</p>}
      </div>
    </>}
    {!data && !busy && !error && <p className={styles.empty}>No orders loaded.</p>}
  </section>;
}
