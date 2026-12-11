'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { FileText, History, RefreshCw, Save, Search, X } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { KTC_EXPENSES_CHANGED } from '../lib/expense-report-events';
import ProfitabilityOrderCosts from './ProfitabilityOrderCosts';
import { costStatus } from '../lib/profitability-order-costs';
import { sourceLabel } from '../lib/profitability-cash-drilldown';
import { compareEstimateSnapshotDocuments, estimateSnapshotCostBreakdown, validateEstimateSnapshotDocument } from '../lib/profitability-estimate-snapshots';
import styles from './ProfitabilityEstimateSnapshotsPanel.module.css';

const ENDPOINT = '/api/accounting/profitability-estimate-snapshots';
const METRICS = [['goods_revenue_cents', 'Goods sales'], ['transport_revenue_cents', 'Shipping charged'],
  ['shipment_cost_cents', 'Total order costs'], ['shipment_profit_cents', 'Total order profit']];
const uuid = value => /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value || '');
const hash = value => /^[a-f\d]{64}$/i.test(value || '');
const monthValid = value => /^20\d{2}-(0[1-9]|1[0-2])$/.test(value || '');
const reasonValid = value => typeof value === 'string' && value.length > 0 && value.length <= 1000
  && value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value);
const RECOVERY_PREFIX = 'ktc-profitability-snapshot-intent:v1:';
export function snapshotRecoveryScope(profile, isSuperAdmin, accessKey = '') {
  return uuid(profile?.id) && (isSuperAdmin === true || profile.role === 'super_admin')
    ? JSON.stringify([profile.id, profile.role, isSuperAdmin === true, accessKey]) : null;
}
function recoveryKey(userId, month) { return RECOVERY_PREFIX + encodeURIComponent(userId) + ':' + month; }
function recoveryValid(value, key) {
  const intent = value?.intent;
  return value?.schema_version === 1 && value.company_id === 'KTC' && value.currency === 'USD' && uuid(value.user_id)
    && typeof value.scope === 'string' && monthValid(value.month) && key === recoveryKey(value.user_id, value.month)
    && Object.keys(value).sort().join(',') === 'company_id,currency,intent,month,schema_version,scope,user_id'
    && intent && Object.keys(intent).sort().join(',') === 'expected_revision,preview_hash,reason,request_id'
    && uuid(intent.request_id) && hash(intent.preview_hash) && Number.isSafeInteger(intent.expected_revision)
    && intent.expected_revision >= 0 && intent.expected_revision < 2147483647 && reasonValid(intent.reason);
}
// Only a pending request's identity/intent survives navigation, never report data.
export function retainSnapshotRecoveryScope(scope) {
  if (typeof window === 'undefined') return [];
  const retained = [];
  try {
    for (const key of Object.keys(window.sessionStorage).filter(key => key.startsWith(RECOVERY_PREFIX))) {
      let value;
      try { value = JSON.parse(window.sessionStorage.getItem(key)); } catch { value = null; }
      if (!scope || !recoveryValid(value, key) || value.scope !== scope) window.sessionStorage.removeItem(key);
      else retained.push(value);
    }
  } catch { return []; }
  return retained;
}
function persistRecovery(userId, scope, month, intent) {
  try {
    const value = { schema_version: 1, user_id: userId, scope, company_id: 'KTC', currency: 'USD', month, intent };
    const key = recoveryKey(userId, month), json = JSON.stringify(value);
    if (!recoveryValid(value, key)) return false;
    window.sessionStorage.setItem(key, json);
    return window.sessionStorage.getItem(key) === json;
  } catch { return false; }
}
function removeRecovery(userId, month) { try { window.sessionStorage.removeItem(recoveryKey(userId, month)); } catch { /* Storage may be disabled. */ } }
const money = cents => Number.isSafeInteger(cents) ? (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : 'Not available';
const timestamp = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Time unavailable';
const scopeMatches = (value, month) => value?.company_id === 'KTC' && value.currency === 'USD' && value.month === month;
function documentValid(document, month) {
  if (!scopeMatches(document, month)) return false;
  try { validateEstimateSnapshotDocument(pureDocument(document)); return true; } catch { return false; }
}
function pureDocument(document) { const { capture_context, ...pure } = document; return pure; }
function snapshotValid(snapshot, month) {
  return scopeMatches(snapshot, month) && uuid(snapshot.id) && uuid(snapshot.request_id)
    && Number.isSafeInteger(snapshot.revision) && snapshot.revision > 0 && hash(snapshot.content_hash)
    && documentValid(snapshot.document, month);
}
function actorLabel(actor) { return typeof actor === 'string' ? actor : actor?.name || actor?.id || 'Actor unavailable'; }
function evidenceStatus(row) {
  if (!row) return 'Not in this snapshot';
  if (row.included === false) return 'Excluded from this saved treatment';
  return ['goods_revenue', 'transport_revenue'].includes(row.category) ? 'Customer invoice amount' : costStatus(row);
}

function LineCostEvidence({ row }) {
  const correction = row?.applied_correction;
  if (correction) return <small>
    {correction.rate === null ? 'Correction rate missing' : `Applied correction: $${correction.rate} per ${correction.unit}`}
    {correction.updated_at && <> · Updated <time dateTime={correction.updated_at}>{correction.updated_at}</time></>}
  </small>;
  const entered = row?.documented_correction;
  if (entered) {
    const effective = row.effective_unit_cost;
    return <small>Documented correction (unapplied): {entered.rate === null ? 'No rate entered' : `$${entered.rate} per ${entered.unit}`}
      {' · Updated '}<time dateTime={entered.updated_at}>{entered.updated_at}</time>
      {entered.needs_cost && ' · Marked as needing cost'}
      {' · Effective cost: '}{effective.rate === null ? `Unknown per ${effective.unit}` : `$${effective.rate} per ${effective.unit}`}
    </small>;
  }
  const basis = { actual: 'Receipt cost', default_2c: 'Default 2¢/lb', none: 'No inbound charge' }[row?.inbound_basis];
  return basis ? <small>{basis}{row.inbound_default_reason && <> · {row.inbound_default_reason}</>}</small> : null;
}

export default function ProfitabilityEstimateSnapshotsPanel({ userProfile, isSuperAdmin = false, accessKey = '', month: initialMonth, active = true, onClose, onOpen }) {
  const uid = useId(), heading = useRef(null), panel = useRef(null), pending = useRef(null), generation = useRef(0), sourceRevision = useRef(0);
  const mounted = useRef(false), latest = useRef(null);
  const authorized = !!userProfile?.id && (isSuperAdmin === true || userProfile.role === 'super_admin');
  const scope = snapshotRecoveryScope(userProfile, isSuperAdmin, accessKey);
  const [month, setMonth] = useState(monthValid(initialMonth) ? initialMonth : '');
  const [preview, setPreview] = useState(null), [stale, setStale] = useState(false), [reason, setReason] = useState('');
  const [history, setHistory] = useState(null), [selectedId, setSelectedId] = useState(''), [saved, setSaved] = useState(null);
  const [comparison, setComparison] = useState(null), [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [request, setRequest] = useState(null), [blocked, setBlocked] = useState(false);
  const [outcomeNotFound, setOutcomeNotFound] = useState(false);
  const [evidenceScope, setEvidenceScope] = useState(scope);
  const visible = authorized && evidenceScope === scope;
  const uncertain = !!request;
  const dirty = !!reason.trim() || uncertain;
  const reasonError = reason && /[\u0000-\u001f\u007f]/.test(reason) ? 'Use a single-line reason without line breaks, tabs or control characters.'
    : reason.trim().length > 1000 ? 'The reason must be 1 to 1,000 characters.' : '';
  latest.current = { scope, authorized, active, onClose, dirty };

  function discardConfirmed() {
    return !dirty || window.confirm(uncertain
      ? `Save outcome is still unknown. Close and keep request ${request.request_id} for a read-only outcome check when reopened?`
      : 'Close without saving this snapshot?');
  }
  function close() { if (pending.current?.action === 'capture' || !discardConfirmed()) return; onClose?.(); }
  function clearData() { setPreview(null); setHistory(null); setSaved(null); setSelectedId(''); setComparison(null); setReason(''); setRequest(null); setOutcomeNotFound(false); setStale(false); }
  function chooseMonth(value) {
    if (busy || uncertain || (dirty && !window.confirm('Discard the unsaved snapshot reason and change month?'))) return;
    clearData(); setMonth(value); setError(''); setNotice('');
  }
  function current(operation) {
    return mounted.current && latest.current.active && latest.current.authorized && latest.current.scope === operation.scope
      && pending.current === operation && generation.current === operation.generation && !operation.controller.signal.aborted;
  }
  async function call(action, extra = {}) {
    if (!active || !authorized || blocked || !monthValid(month) || pending.current) return null;
    const operation = { action, scope, generation: ++generation.current, sourceRevision: sourceRevision.current, controller: new AbortController() };
    pending.current = operation; setBusy(action); setError(''); setNotice('');
    try {
      const response = await hubFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: operation.controller.signal,
        body: JSON.stringify({ action, company_id: 'KTC', month, currency: 'USD', user_id: userProfile.id, ...extra }) });
      let body;
      try { body = await response.json(); } catch { throw new Error('The response could not be verified.'); }
      if (!current(operation)) return null;
      if (!response.ok || body?.ok !== true) {
        const failure = new Error(body?.setup_needed ? 'Snapshot storage is not installed. No snapshot history or zero balance can be assumed.' : body?.error || `Snapshot request failed (HTTP ${response.status}).`);
        Object.assign(failure, { status: response.status, scopeInvalidated: body?.scope_invalidated, code: body?.code, outcomeUnknown: body?.outcome_unknown }); throw failure;
      }
      if (!scopeMatches(body, month)) throw new Error('The returned snapshot scope does not match this KTC month.');
      return { body, revisionChanged: sourceRevision.current !== operation.sourceRevision };
    } catch (failure) {
      if (!current(operation)) return null;
      setError(failure.message || 'Snapshot request could not be verified.');
      const invalidIntent = action === 'capture' && failure.status === 400 && failure.code === 'invalid_request' && failure.outcomeUnknown !== true;
      if (invalidIntent) { removeRecovery(userProfile.id, month); setRequest(null); setOutcomeNotFound(false); }
      else if (failure.scopeInvalidated || [401, 403].includes(failure.status)) { retainSnapshotRecoveryScope(null); clearData(); setBlocked(true); }
      else {
        if (action === 'capture' || action === 'preview') setStale(true);
        if (action === 'preview') setComparison(value => value ? { ...value, stale: true } : value);
        if (action === 'capture' && failure.status === 409 && failure.outcomeUnknown !== true) { removeRecovery(userProfile.id, month); setRequest(null); }
      }
      return null;
    } finally {
      if (pending.current === operation) { pending.current = null; if (mounted.current) setBusy(''); }
    }
  }
  function badResponse(message) { setError(message); setStale(true); setComparison(value => value ? { ...value, stale: true } : value); }
  async function readPreview(compare = false) {
    if (uncertain || (!compare && dirty && !window.confirm('Replace this unsaved preview and reason with current values?'))) return;
    const result = await call('preview'); if (!result) return;
    const body = result.body;
    if (!documentValid(body.document, month) || !hash(body.preview_hash) || !Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0) {
      badResponse('Current values are incomplete. No usable preview was loaded.'); return;
    }
    if (compare) {
      try {
        const changes = compareEstimateSnapshotDocuments(pureDocument(saved.document), pureDocument(body.document));
        setComparison({ ...body, changes: changes.rows, components: changes.components, stale: result.revisionChanged });
      }
      catch { badResponse('Saved and current evidence cannot be compared safely. Load the snapshot and current values again.'); }
      return;
    }
    setPreview(body); setReason(''); setStale(result.revisionChanged);
    setNotice(result.revisionChanged ? 'Sources changed during the read. Preview again before saving.' : 'Current values previewed. Nothing has been saved.');
  }
  async function loadHistory() {
    const result = await call('list'); if (!result) return;
    const body = result.body;
    if (!Array.isArray(body.snapshots) || !Number.isSafeInteger(body.latest_revision)
      || body.snapshots.some(item => !scopeMatches(item, month) || !uuid(item.id) || !Number.isSafeInteger(item.revision))) {
      badResponse('Snapshot history could not be verified.'); return;
    }
    setHistory(body); setNotice(body.snapshots.length ? 'Snapshot history loaded.' : 'No saved snapshots for this month. Original estimate unavailable.');
  }
  async function loadDetail() {
    const result = await call('detail', { id: selectedId }); if (!result) return;
    if (!snapshotValid(result.body.snapshot, month) || result.body.snapshot.id !== selectedId) { badResponse('Snapshot detail could not be verified.'); return; }
    setSaved(result.body.snapshot); setComparison(null);
  }
  function acceptSaved(snapshot, requestId) {
    if (!snapshotValid(snapshot, month) || snapshot.request_id !== requestId) { badResponse('Save confirmation is incomplete. Keep this request ID and check its outcome.'); return false; }
    removeRecovery(userProfile.id, month);
    setSaved(snapshot); setSelectedId(snapshot.id); setComparison(null); setRequest(null); setOutcomeNotFound(false); setReason(''); setStale(true);
    setHistory(previous => previous ? { ...previous, latest_revision: Math.max(previous.latest_revision, snapshot.revision),
      snapshots: [snapshot, ...previous.snapshots.filter(item => item.id !== snapshot.id)] } : previous);
    setNotice(`Snapshot saved: revision ${snapshot.revision}. Report results have not been refreshed.`); return true;
  }
  async function save() {
    if (!preview || stale || uncertain || busy || reasonError || !reasonValid(reason.trim())) return;
    if (!window.confirm(`Save an immutable KTC/USD snapshot for ${month}? It records current values, including estimates and bill costs, and cannot replace the historical original.`)) return;
    const payload = { request_id: crypto.randomUUID(), expected_revision: preview.expected_revision, preview_hash: preview.preview_hash, reason: reason.trim() };
    if (!persistRecovery(userProfile.id, scope, month, payload)) { setError('Save recovery cannot be retained in this browser session. No save was sent. Keep your reason and restore session storage before saving.'); return; }
    setRequest(payload); setOutcomeNotFound(false);
    const result = await call('capture', payload);
    if (result) acceptSaved(result.body.snapshot, payload.request_id);
  }
  async function checkOutcome() {
    if (!request) return;
    const result = await call('outcome', { request_id: request.request_id }); if (!result) return;
    if (result.body.status === 'committed') acceptSaved(result.body.snapshot, request.request_id);
    else if (result.body.status === 'not_found' && result.body.snapshot === null) { setOutcomeNotFound(true); setNotice('No committed snapshot was found at this check. The earlier save may still complete. No retry was sent. A manual retry uses the same request ID and original values.'); }
    else badResponse('The save outcome is still uncertain. Keep this request ID and check again.');
  }
  async function retryCapture() {
    if (!request || !outcomeNotFound || busy || !window.confirm('Retry this exact save request? The original request ID, preview, revision and reason will be reused; no new snapshot request is created.')) return;
    const payload = request; setOutcomeNotFound(false);
    const result = await call('capture', payload); if (result) acceptSaved(result.body.snapshot, payload.request_id);
  }
  function openSource(row) { if (!busy && (!dirty || window.confirm('Open the source record while this snapshot remains unsaved?'))) onOpen?.(row); }

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; generation.current++; pending.current?.controller.abort(); pending.current = null; }; }, []);
  useEffect(() => {
    generation.current++; pending.current?.controller.abort(); pending.current = null; setBusy(''); clearData(); setBlocked(false); setError(''); setNotice(''); setEvidenceScope(scope);
    const stored = retainSnapshotRecoveryScope(authorized ? scope : null);
    const recovery = stored.find(value => value.month === month) || stored[0];
    if (recovery) {
      setMonth(recovery.month); setRequest(recovery.intent); setReason(recovery.intent.reason); setStale(true);
      setNotice('A pending save request was restored for this user and month. Check its outcome explicitly before another save.');
    }
  }, [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) {
      if (pending.current?.action === 'capture') { setError('Save confirmation was interrupted. Check the retained request ID before any further save.'); setStale(true); }
      generation.current++; pending.current?.controller.abort(); pending.current = null; setBusy(''); return undefined;
    }
    setBlocked(false);
    const previous = document.activeElement, node = panel.current; heading.current?.focus();
    return () => { if (node?.contains(document.activeElement) || document.activeElement === document.body) previous?.focus?.(); };
  }, [active]);
  useEffect(() => {
    const changed = () => { sourceRevision.current++; setStale(true); setComparison(value => value ? { ...value, stale: true } : value); };
    window.addEventListener(KTC_EXPENSES_CHANGED, changed); return () => window.removeEventListener(KTC_EXPENSES_CHANGED, changed);
  }, []);
  useEffect(() => {
    const unload = event => { if (latest.current.dirty || pending.current?.action === 'capture') { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', unload); return () => window.removeEventListener('beforeunload', unload);
  }, []);

  function sourceLinks(row) {
    return <div className={styles.sources}>{row.invoice_id && onOpen && <button type="button" className={styles.link} onClick={() => openSource(row)}><FileText size={14} />Invoice {row.ref}</button>}
      {[...new Set([row.bill_id, ...(row.bill_ids || []), ...(row.cost_evidence?.bills || []).map(bill => bill.bill_id)].filter(Boolean))].map(id => {
        const bill = row.cost_evidence?.bills?.find(item => item.bill_id === id);
        return onOpen && <button type="button" className={styles.link} key={id} onClick={() => openSource({ ...row, invoice_id: null, bill_id: id, ref: bill?.bill_number || '', who: bill?.vendor || '', date: bill?.date })}><FileText size={14} />Bill {bill?.bill_number || id}</button>;
      })}</div>;
  }
  function sourceContext(row) {
    const context = row.source_context;
    if (!context || ['goods_revenue', 'transport_revenue'].includes(row.category)) return null;
    const values = [['Cost method', context.cost_method], ['Cost level', context.cost_level], ['Cost note', context.cost_note],
      ['Sold quantity', context.sold_qty], ['Sold unit', context.sold_unit], ['Product weight (lb)', context.pounds],
      ['Original quantity', context.orig_qty], ['Original unit', context.orig_unit], ['Original unit price', context.orig_unit_price],
      ['Receipt source', context.inbound_receipt_source], ['Receipt read ID', context.inbound_receipt_read_id], ['Receipt generated', context.inbound_receipt_generated_at]];
    for (const [label, configured] of [['Configured line', context.configured_line_cost], ['Configured group', context.configured_group_cost]]) {
      if (!configured) continue;
      values.push([label + ' ID', configured.invoice_item_id || configured.group_id], [label + ' cost rate', configured.cost_per_lb],
        [label + ' commission rate', configured.commission_per_lb], [label + ' rate unit', configured.cost_unit], [label + ' note', configured.note]);
    }
    if (context.invoice_terms) values.push(['Invoice shipping basis', context.invoice_terms.basis], ['Shipping terms', context.invoice_terms.shipping_terms],
      ['Configured shipping estimate', context.invoice_terms.shipping_cost_estimate]);
    const available = values.filter(([, value]) => value !== undefined && value !== null && value !== '');
    return available.length ? <details className={styles.details}><summary>Cost basis and configured values</summary>
      <dl className={styles.context}>{available.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>
    </details> : null;
  }
  function records(rows) {
    return <><ProfitabilityOrderCosts rows={rows} format={money} onOpen={openSource} canInvoice={!!onOpen} canBill={!!onOpen} />
      {rows.map((row, index) => <div key={row.id || index} className={styles.record}>
        <strong>{row.ref || 'Invoice unavailable'} / {row.release || 'Release unavailable'} / {row.who || 'Customer unavailable'}</strong>
        <p>{row.description || row.product || 'Description unavailable'} / {sourceLabel(row.category)}: {money(row.cents)}</p>
        <small>{evidenceStatus(row)}</small> <LineCostEvidence row={row} />{sourceLinks(row)}{sourceContext(row)}
      </div>)}</>;
  }
  function componentTable(components, beforeLabel, region, afterLabel = 'Current costs') {
    return <div className={styles.scroll} role="region" tabIndex={0} aria-label={region}><table className={styles.table}>
      <thead><tr><th>Cost component</th><th>{beforeLabel}</th><th>{afterLabel}</th><th>Difference</th></tr></thead>
      <tbody>{components.map(component => <tr key={component.category}>
        <th>{sourceLabel(component.category)}<small>{component.current.row_count} invoice-line components</small></th>
        {[component.saved, component.current].map((amount, index) => <td key={index} className={styles.numeric}>{money(amount.cents)}
          {amount.unknown_count > 0 && <small>{amount.unknown_count} unknown; known portion {money(amount.known_cents)}</small>}
          {amount.included_count < amount.row_count && <small>{amount.row_count - amount.included_count} excluded</small>}
        </td>)}
        <td className={styles.numeric}>{money(component.delta_cents)}<small>{component.population_changed ? 'Components added or removed'
          : component.treatment_changed ? 'Inclusion changed' : component.changed_rows ? `${component.changed_rows} components changed` : 'Unchanged'}</small></td>
      </tr>)}</tbody>
    </table></div>;
  }
  function lineComparison(pairs, beforeLabel, region, afterLabel = 'Current amount and evidence') {
    return <div className={styles.scroll} role="region" tabIndex={0} aria-label={region}><table className={styles.table}>
      <thead><tr><th>Order / customer / component</th><th>{beforeLabel}</th><th>{afterLabel}</th><th>Change</th></tr></thead>
      <tbody>{pairs.map(pair => {
        const before = pair.saved, now = pair.current, row = now || before;
        return <tr key={pair.id}><th>{row?.ref || 'Invoice unavailable'} / {row?.release || 'Release unavailable'}<small>{row?.who || 'Customer unavailable'}</small>
          <small>{sourceLabel(row?.category || 'unknown')} / {row?.description || 'Description unavailable'}</small><small>Invoice line: {row?.line_id}</small></th>
          <td>{money(pair.saved_cents)}<small>{evidenceStatus(before)}</small><LineCostEvidence row={before} />{before && sourceLinks(before)}</td>
          <td>{money(pair.current_cents)}<small>{evidenceStatus(now)}</small><LineCostEvidence row={now} />{now && sourceLinks(now)}</td>
          <td className={styles.numeric}>{money(pair.delta_cents)}<small>{pair.treatment_changed ? 'Inclusion changed' : pair.change === 'changed' && pair.delta_cents === 0 ? 'Evidence changed' : pair.change}</small></td></tr>;
      })}</tbody>
    </table></div>;
  }
  function summary(document, title, readInterval = null) {
    const breakdown = estimateSnapshotCostBreakdown(pureDocument(document));
    const baselineDate = readInterval?.finished_at || document.capture_context?.read_finished_at;
    return <section className={styles.section} aria-label={title}><h3>{title}</h3>
      <div className={styles.scope}><span>{document.period.from} to {document.period.to}</span><span>KTC / USD / Order profitability only</span></div>
      <p className={styles.notice}>Original estimate unavailable. No contemporaneous estimate was recorded. Configured costs use the inputs and rules recorded in this document, not the original estimate; saving a snapshot does not create original history.</p>
      <p className={styles.metadata}>Configured baseline date: <time dateTime={baselineDate || undefined}>{timestamp(baselineDate)}</time> / Original estimate date: Not recorded.</p>
      {document.period.from < '2026-06-01' && <p className={styles.notice}>Historical KTC cost coverage is unverified. Earlier bills and shipment evidence may be incomplete; this saved picture is not tax-ready.</p>}
      <dl className={styles.metrics}>{METRICS.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(document.current.totals[key])}</dd></div>)}</dl>
      {!document.current.rows.length && <p>No order records supplied. This does not establish complete coverage or a zero balance.</p>}
      {!!breakdown.rows.length && <><h3>Configured estimate vs as-of costs</h3>
        {componentTable(breakdown.components, 'Configured estimate (not original)', 'Configured estimate cost breakdown', 'As-of costs')}
        <details className={styles.details}><summary>Compare cost components by invoice line</summary>
          {lineComparison(breakdown.rows, 'Configured amount and evidence (not original)', 'Configured invoice-line comparison', 'As-of amount and evidence')}
        </details></>}
      <details className={styles.details}><summary>Order costs and source records</summary>
        {records(document.current.rows)}
      </details>
      {document.reconstructed_baseline?.kind === 'reconstructed_current_rules' && <details className={styles.details}><summary>Configured costs in this document without Hub bills (not original)</summary>
        <dl className={styles.metrics}>{METRICS.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(document.reconstructed_baseline.totals?.[key])}</dd></div>)}</dl>
        {records(document.reconstructed_baseline.rows || [])}
      </details>}
    </section>;
  }
  if (!visible) return null;
  return <section ref={panel} hidden={!active} className={styles.panel} aria-labelledby={`${uid}-heading`} aria-busy={!!busy}
    onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <header className={styles.header}><div><h2 ref={heading} tabIndex={-1} id={`${uid}-heading`}>Profitability snapshots</h2><div className={styles.scope}>KTC / USD / One month / Super admin</div></div>
      <button type="button" className={styles.close} aria-label="Close profitability snapshots" disabled={busy === 'capture'} onClick={close}><X size={18} /></button></header>
    <div className={styles.toolbar}><label>Snapshot month<input type="month" value={month} disabled={!!busy || uncertain} onChange={event => chooseMonth(event.target.value)} /></label>
      <button type="button" className={styles.primary} disabled={!!busy || blocked || uncertain || !monthValid(month)} onClick={() => readPreview()}><Search size={16} />Preview current values</button>
      <button type="button" className={styles.button} disabled={!!busy || blocked || !monthValid(month)} onClick={loadHistory}><History size={16} />Load history</button></div>
    {busy && <p role="status">{busy === 'capture' ? 'Saving snapshot...' : 'Reading snapshot evidence...'}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}{notice && <p role="status" className={styles.success}>{notice}</p>}
    {blocked && <p className={styles.error}>Snapshot access could not be verified. Reopen after access is restored.</p>}
    {request && <div className={styles.notice} role="status"><strong>Save outcome not yet confirmed</strong><p>Request ID: {request.request_id}</p>
      <div className={styles.actions}><button type="button" className={styles.button} disabled={!!busy || blocked} onClick={checkOutcome}><RefreshCw size={16} />Check save outcome</button>
        {outcomeNotFound && <button type="button" className={styles.button} disabled={!!busy || blocked} onClick={retryCapture}><Save size={16} />Retry same save request</button>}</div></div>}
    {preview && <>{summary(preview.document, 'Unsaved current-as-of preview', preview.read_interval)}
      <p className={styles.metadata}>Expected revision: {preview.expected_revision} / Read: {timestamp(preview.read_interval?.started_at)} to {timestamp(preview.read_interval?.finished_at)}. Matching reads, not an atomic database snapshot.</p>
      {stale && <p role="status" className={styles.notice}>Preview is stale. Preview current values again before saving.</p>}
      <div className={styles.save}><label>Reason for snapshot<textarea maxLength={1000} value={reason} aria-invalid={!!reasonError} aria-describedby={reasonError ? `${uid}-reason-error` : undefined} disabled={!!busy || uncertain || blocked} onChange={event => setReason(event.target.value)} /></label>
        <button type="button" className={styles.primary} disabled={!!busy || blocked || stale || uncertain || !!reasonError || !reasonValid(reason.trim())} onClick={save}><Save size={16} />Save snapshot</button></div>
      {reasonError && <p id={`${uid}-reason-error`} role="alert" className={styles.error}>{reasonError}</p>}</>}
    {history && <section className={styles.section} aria-label="Immutable snapshot history"><h3>Immutable snapshot history</h3>
      {!history.snapshots.length ? <p>No saved snapshots for this month. Original estimate unavailable.</p> : <div className={styles.history}><label>Saved snapshot<select value={selectedId} disabled={!!busy} onChange={event => setSelectedId(event.target.value)}>
        <option value="">Select a saved snapshot</option>{history.snapshots.map(item => <option key={item.id} value={item.id}>{item.revision === 1 ? 'First saved snapshot' : `Revision ${item.revision}`} / {timestamp(item.captured_at)} / {item.reason}</option>)}</select></label>
        <button type="button" className={styles.button} disabled={!!busy || blocked || !uuid(selectedId)} onClick={loadDetail}><FileText size={16} />Load snapshot</button></div>}
    </section>}
    {saved && <section aria-label="Saved snapshot detail"><div className={styles.header}><h3>{saved.revision === 1 ? 'First saved snapshot' : `Saved snapshot revision ${saved.revision}`}</h3>
      <button type="button" className={styles.button} disabled={!!busy || blocked || uncertain} onClick={() => readPreview(true)}><RefreshCw size={16} />Compare current</button></div>
      <p className={styles.metadata}>Saved {timestamp(saved.captured_at)} by {actorLabel(saved.actor)} / {saved.reason}</p>
      <p className={styles.metadata}>Capture build: {saved.document.capture_context?.build?.server_version || 'Not recorded'} / Commit: {saved.document.capture_context?.build?.commit_sha || 'Not recorded'} / Calculation: {saved.document.calculation_version || 'Not recorded'}</p>
      {summary(saved.document, 'Saved current-as-of values')}
      <details className={styles.details}><summary>Snapshot identity</summary><p>{saved.id}</p><p>Content hash: {saved.content_hash}</p><p>Request ID: {saved.request_id}</p></details>
      {comparison && <section className={styles.section} aria-label="Saved versus current comparison"><h3>Saved versus current</h3>
        {comparison.stale && <p role="status" className={styles.notice}>Current comparison is stale. Compare current again for a fresh read.</p>}
        <div className={styles.scroll} role="region" tabIndex={0} aria-label="Snapshot comparison values"><table className={styles.table}><thead><tr><th>Component</th><th>Saved</th><th>Current</th><th>Change</th></tr></thead>
          <tbody>{METRICS.map(([key, label]) => { const original = saved.document.current.totals[key], currentValue = comparison.document.current.totals[key];
            return <tr key={key}><th>{label}</th><td className={styles.numeric}>{money(original)}</td><td className={styles.numeric}>{money(currentValue)}</td><td className={styles.numeric}>{money(Number.isSafeInteger(original) && Number.isSafeInteger(currentValue) ? currentValue - original : null)}</td></tr>; })}</tbody></table></div>
        <h3>Order and component comparison</h3>
        {componentTable(comparison.components, 'Saved costs', 'Saved cost component totals')}
        {lineComparison(comparison.changes, 'Saved amount and evidence', 'Order component comparison')}
        {summary(comparison.document, 'Current comparison evidence', comparison.read_interval)}
      </section>}
    </section>}
    {!preview && !history && !saved && !busy && !error && <p className={styles.metadata}>No snapshot evidence loaded.</p>}
  </section>;
}
