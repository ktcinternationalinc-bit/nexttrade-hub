'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Archive, Check, FileText, Plus, RefreshCw, Save, Search, Trash2, X } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { receiptChoices, draftForLine, checkMappingDraft } from '../lib/profitability-inbound-mapping-view';
import styles from './InboundCostMappingsPanel.module.css';
import InboundOrderEvidencePanel from './InboundOrderEvidencePanel';

const ENDPOINT = '/api/accounting/inbound-cost-mappings';
const money = cents => Number.isSafeInteger(cents) ? (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : 'Not available';
const pounds = value => value !== null && value !== undefined && Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-US', { maximumFractionDigits: 6 }) : 'Not available';
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const blankPart = () => ({ receipt_id: '', amount: '', covered_weight_lb: '', coverage_kind: 'full_receipt' });
const uuid = value => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value || '');
const reference = (value, fallback) => value && !uuid(String(value)) ? value : fallback;
function lineStatus(line) {
  if (!line.eligible || line.mapping?.flags?.length || line.mapping?.parts?.some(part => part.flags?.length)) return 'review';
  return !line.mapping || line.mapping.retired ? 'unmapped' : 'current';
}
const statusLabel = status => ({ review: 'Needs review', unmapped: 'Unmapped', current: 'Current' })[status];
const flagLabel = flag => ({ bill_not_eligible: 'Bill is not eligible', bill_source_changed: 'Bill changed',
  receipt_basis_changed: 'Scan-in evidence changed', receipt_changed: 'Receipt changed', receipt_not_ready: 'Receipt is incomplete',
  receipt_missing: 'Receipt unavailable', receipt_source_changed: 'Receipt source changed' })[flag] || String(flag).replace(/_/g, ' ');

async function request(body, signal) {
  const response = await hubFetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal });
  let result;
  try { result = await response.json(); } catch { throw new Error('The server response could not be read. Refresh mappings before continuing.'); }
  if (!response.ok || !result?.ok || result.installed === false) {
    const failure = new Error(result?.installed === false ? 'Receipt cost mappings are unavailable. Database setup is required.'
      : result?.error || `Mapping request failed (HTTP ${response.status}).`);
    failure.status = response.status;
    throw failure;
  }
  return result;
}

// Work feed tidy-up (Max, 5 Dec): opened from the work feed, the panel also shows a plain title + one sentence (intro), a clear
// "← Back to my work feed" button (backLabel) that closes through the same guarded close() as the X, and a plain line for the
// pallet links (ordersIntro). All three are optional and display-only; without them (Profitability) the panel is unchanged.
const FEED_INTRO_STYLE = { background: '#000000', color: '#ffffff', padding: '10px 12px', margin: '0 0 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 };
const FEED_BACK_STYLE = { background: '#ffffff', color: '#000000', border: '1px solid #ffffff', borderRadius: 0, padding: '8px 14px', fontWeight: 800, fontSize: 13, whiteSpace: 'nowrap' };
export default function InboundCostMappingsPanel({ userProfile, from, to, active = true, onOpenBill, onClose, onChanged, focusTarget = null, intro = null, backLabel = '', ordersIntro = '' }) {
  const uid = useId(), panel = useRef(null), heading = useRef(null), editorHeading = useRef(null);
  const mounted = useRef(false), pending = useRef(null), generation = useRef(0), latest = useRef(null);
  const [dates, setDates] = useState({ from: from || '', to: to || '' });
  const [stored, setStored] = useState(null), [selectedId, setSelectedId] = useState('');
  const [parts, setParts] = useState([]), [reason, setReason] = useState(''), [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState(''), [status, setStatus] = useState('all');
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [candidateOnly, setCandidateOnly] = useState(!!focusTarget?.candidate_bill_ids?.length);
  const userId = userProfile?.id;
  const scopeKey = JSON.stringify(userProfile || null);
  const data = stored?.scope === scopeKey ? stored.result : null;
  const lines = data?.lines || [], receipts = data?.receipts || [];
  const selected = lines.find(line => line.id === selectedId);
  const choices = useMemo(() => receiptChoices(receipts), [receipts]);
  const focusedChoices = [...choices].sort((a, b) => Number(String(b.id) === String(focusTarget?.receipt_id)) - Number(String(a.id) === String(focusTarget?.receipt_id)));
  const checked = useMemo(() => selected ? checkMappingDraft({ line: selected, parts, receipts, source: data.source }) : null,
    [selected, parts, receipts, data?.source]);
  const rangeChanged = !!data && (stored.requested.from !== dates.from || stored.requested.to !== dates.to);
  const validRange = validDate(dates.from) && validDate(dates.to) && dates.from <= dates.to && dates.from >= '2019-01-01'
    && Date.parse(dates.to) - Date.parse(dates.from) <= 3660 * 86400000;
  const editable = active && data?.can_manage === true && !stale && !rangeChanged && !busy;
  const validReason = reason.trim().length >= 5 && reason.trim().length <= 1000;
  const visibleLines = lines.filter(line => (status === 'all' || lineStatus(line) === status)
    && (!candidateOnly || !focusTarget || focusTarget.candidate_bill_ids?.includes(line.bill?.id))
    && [line.bill?.bill_number, line.bill?.vendor_name, line.bill?.bill_date, line.description].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  latest.current = { active, scopeKey, userId, dirty, onClose, onChanged };

  function discardConfirmed() { return !latest.current.dirty || window.confirm('Discard the unsaved allocation changes?'); }
  function markInterruptedSave(operation) {
    if (operation?.kind !== 'save' || operation.scope !== latest.current.scopeKey || operation.reportMarked) return;
    operation.reportMarked = true;
    try { latest.current.onChanged?.(); } catch { /* The local evidence remains stale even if the parent is leaving. */ }
  }
  function close() {
    if (pending.current?.kind === 'save' || !discardConfirmed()) return;
    generation.current += 1; pending.current?.controller.abort(); pending.current = null; setBusy('');
    latest.current.onClose?.();
  }
  function begin(kind) {
    if (!mounted.current || !latest.current.active || !latest.current.userId || pending.current) return null;
    const operation = { controller: new AbortController(), generation: ++generation.current, scope: latest.current.scopeKey, kind };
    pending.current = operation; setBusy(kind); setError(''); setNotice('');
    return operation;
  }
  function current(operation) {
    return mounted.current && latest.current.active && pending.current === operation && generation.current === operation.generation
      && latest.current.scopeKey === operation.scope && !operation.controller.signal.aborted;
  }
  function fail(failure, operation) {
    if (!current(operation)) return;
    markInterruptedSave(operation);
    setStale(true); setError(failure.message || 'The request could not be confirmed. Refresh mappings before continuing.');
    // Access loss must not leave another person's financial evidence visible.
    if ([401, 403].includes(failure.status)) { setStored(null); setSelectedId(''); setParts([]); setReason(''); setDirty(false); }
  }
  function finish(operation) {
    if (pending.current !== operation) return;
    pending.current = null;
    if (mounted.current) setBusy('');
  }
  function setLine(line) {
    if (pending.current || selectedId === line.id || !discardConfirmed()) return;
    setSelectedId(line.id); setParts(draftForLine(line)); setReason(''); setDirty(false); setNotice('');
  }
  async function refresh() {
    if (!validRange || pending.current || !discardConfirmed()) return;
    const requested = { ...dates }, keepId = selectedId;
    const operation = begin('list'); if (!operation) return;
    try {
      const result = await request({ action: 'list', ...requested, user_id: userId }, operation.controller.signal);
      if (!current(operation)) return;
      if (result.installed !== true || !Array.isArray(result.lines) || !Array.isArray(result.receipts)
        || !['nextrade-live', 'nextrade-staging'].includes(result.source)
        || new Set(result.lines.map(line => line.id)).size !== result.lines.length
        || result.lines.some(line => !line.id || !line.bill?.id)) throw new Error('Mapping evidence is incomplete. No new list was loaded.');
      if (focusTarget && result.source !== focusTarget.source) throw new Error('Warehouse source changed since this work item was read. Close mappings and refresh the work feed.');
      setStored({ scope: operation.scope, result, requested }); setStale(false);
      const next = result.lines.find(line => line.id === keepId);
      setSelectedId(next?.id || ''); setParts(next ? draftForLine(next) : []); setReason(''); setDirty(false);
      setNotice('Mappings refreshed.');
    } catch (failure) { fail(failure, operation); }
    finally { finish(operation); }
  }
  function updatePart(index, field, value) {
    setParts(previous => previous.map((part, i) => {
      if (i !== index) return part;
      const next = { ...part, [field]: value };
      const choice = choices.find(item => item.id === next.receipt_id);
      if ((field === 'receipt_id' || field === 'coverage_kind') && next.coverage_kind === 'full_receipt') {
        next.covered_weight_lb = choice?.ready ? String(choice.weight_lb) : '';
      }
      return next;
    }));
    setDirty(true); setNotice('');
  }
  async function save(retire = false) {
    if (!editable || !selected || !validReason || pending.current) return;
    if (retire ? !selected.mapping || selected.mapping.retired : !checked?.ok) return;
    if (retire && !window.confirm('Retire this mapping? Its history will be kept. This does not delete the bill or receipt.')) return;
    const payload = { action: 'save', source: data.source, bill_line_id: selected.id, revision: selected.mapping?.revision || 0,
      bill_snapshot: selected.snapshot, parts: retire ? [] : checked.payloadParts, reason: reason.trim(), user_id: userId };
    const operation = begin('save'); if (!operation) return;
    try {
      const result = await request(payload, operation.controller.signal);
      if (!current(operation)) return;
      const version = result.version;
      if (!version || version.bill_line_id !== payload.bill_line_id || version.bill_id !== selected.bill.id
        || version.revision !== payload.revision + 1 || version.source !== payload.source || !Array.isArray(result.parts)
        || result.parts.length !== payload.parts.length || payload.parts.some(part => !result.parts.some(saved =>
          saved.receipt_id === part.receipt_id && Number(saved.amount_cents) === part.amount_cents
          && Number(saved.covered_weight_lb) === part.covered_weight_lb && saved.coverage_kind === part.coverage_kind))) {
        throw new Error('Save confirmation is incomplete. The mapping may have been saved; refresh before retrying.');
      }
      const mapping = { ...version, parts: result.parts.map(part => ({ ...part, flags: [] })), flags: [], retired: retire };
      setStored(previous => ({ ...previous, result: { ...previous.result,
        lines: previous.result.lines.map(line => line.id === selected.id ? { ...line, mapping } : line) } }));
      setParts(draftForLine({ mapping })); setReason(''); setDirty(false); setStale(true);
      setNotice(`Mapping ${retire ? 'retired' : 'saved'} (revision ${version.revision}). Refresh mappings before another change. Report results have not been refreshed.`);
      try { latest.current.onChanged?.(); } catch { setNotice('Mapping saved. Refresh mappings and the report before continuing.'); }
    } catch (failure) { fail(failure, operation); }
    finally { finish(operation); }
  }

  useEffect(() => {
    mounted.current = true;
    return () => { markInterruptedSave(pending.current); mounted.current = false; generation.current += 1; pending.current?.controller.abort(); pending.current = null; };
  }, []);
  useEffect(() => {
    generation.current += 1; pending.current?.controller.abort(); pending.current = null;
    setBusy(''); setStored(null); setSelectedId(''); setParts([]); setReason(''); setDirty(false); setStale(false); setError(''); setNotice('');
  }, [scopeKey]);
  useEffect(() => {
    if (!active) {
      if (pending.current?.kind === 'save') {
        setError('The save response was interrupted. The mapping may have been saved. Refresh mappings before continuing.');
        markInterruptedSave(pending.current);
      }
      generation.current += 1; pending.current?.controller.abort(); pending.current = null;
      setBusy(''); setStale(true);
      return undefined;
    }
    const previous = document.activeElement, node = panel.current;
    heading.current?.focus();
    return () => { if (node?.contains(document.activeElement) || document.activeElement === document.body) previous?.focus?.(); };
  }, [active]);
  useEffect(() => { setDates({ from: from || '', to: to || '' }); }, [from, to]);
  useEffect(() => { if (active && selectedId) editorHeading.current?.focus(); }, [selectedId, active]);
  useEffect(() => {
    function beforeUnload(event) { if (latest.current.dirty || pending.current?.kind === 'save') { event.preventDefault(); event.returnValue = ''; } }
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  if (!active) return null;
  const flags = [...new Set([...(selected?.mapping?.flags || []), ...(selected?.mapping?.parts || []).flatMap(part => part.flags || [])])];
  const preview = checked?.preview;
  return <section ref={panel} className={styles.panel} aria-labelledby={`${uid}-title`} aria-busy={!!busy}
    onKeyDown={event => { if (event.key === 'Escape' && onClose && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); close(); } }}>
    {(intro || (backLabel && onClose)) && <div style={FEED_INTRO_STYLE} data-testid="feed-panel-intro">
      {backLabel && onClose && <button type="button" style={FEED_BACK_STYLE} data-testid="feed-panel-back" disabled={busy === 'save'} onClick={close}>{'← ' + backLabel}</button>}
      {intro && <div style={{ flex: '1 1 320px', minWidth: 0 }}><strong style={{ display: 'block', fontSize: 16, fontWeight: 900, color: '#ffffff' }}>{intro.title}</strong>
        <p style={{ marginTop: 4, fontSize: 13, lineHeight: 1.45, color: '#e5e5e5' }}>{intro.text}</p></div>}
    </div>}
    <header className={styles.header}>
      <div><h2 ref={heading} tabIndex={-1} id={`${uid}-title`}>Inbound trucking allocations</h2><p>Bill lines / Original warehouse scan-in pounds</p></div>
      {onClose && <button type="button" className={styles.iconButton} title="Close inbound cost mappings" aria-label="Close inbound cost mappings" disabled={busy === 'save'} onClick={close}><X size={18} /></button>}
    </header>
    {data && <p className={styles.scope}>Report cost replacement: {data.report_cost_replacement_active === true
      ? 'Active for supported allocations; unresolved portions retain their estimates.'
      : 'Not active. The report retains existing inbound estimates.'}</p>}
    {focusTarget && <div className={styles.scope} data-testid="inbound-mapping-focus">
      <strong>Work feed receipt: {focusTarget.receipt_id}</strong>
      <span>{focusTarget.source === 'nextrade-live' ? 'Live warehouse source' : 'Staging warehouse source'}</span>
      <span>Candidate bills: {focusTarget.candidate_bill_ids?.length || 0}</span>
      {data && !choices.some(choice => String(choice.id) === String(focusTarget.receipt_id)) && <strong>Receipt is not in the loaded evidence.</strong>}
    </div>}
    <details open={ordersOpen} onToggle={event => setOrdersOpen(event.currentTarget.open)}>
      <summary>{ordersIntro ? 'Pallet-to-inbound links (optional check)' : 'Pallet-to-inbound links'}</summary>
      <InboundOrderEvidencePanel userProfile={userProfile} from={from} to={to} active={active && ordersOpen}
        intro={ordersIntro} backLabel={ordersIntro && onClose ? backLabel : ''} onBack={close}
        onClose={() => setOrdersOpen(false)} onChanged={() => { setStale(true); latest.current.onChanged?.(); }} />
    </details>
    <div className={styles.filters}>
      <label>Bill date from<input type="date" min="2019-01-01" value={dates.from} disabled={!!busy} onChange={event => setDates(value => ({ ...value, from: event.target.value }))} /></label>
      <label>Bill date to<input type="date" min={dates.from || '2019-01-01'} value={dates.to} disabled={!!busy} onChange={event => setDates(value => ({ ...value, to: event.target.value }))} /></label>
      <button type="button" className={styles.primaryButton} onClick={refresh} disabled={!!busy || !validRange || !userId}><RefreshCw size={16} className={busy === 'list' ? styles.spinning : ''} />{busy === 'list' ? 'Refreshing...' : 'Refresh mappings'}</button>
    </div>
    {!validRange && <p className={styles.warning}>Choose valid bill dates, from 2019 onward, within a ten-year range.</p>}
    {!userId && <p role="alert" className={styles.error}>Sign in to review cost mappings.</p>}
    {error && <p role="alert" className={styles.error}><AlertTriangle size={17} /><span>{error}</span></p>}
    {notice && <p role="status" className={styles.notice}><Check size={16} /><span>{notice}</span></p>}
    {data && <>
      <div className={styles.scope}>
        <span>Loaded bill dates: {data.from} to {data.to}</span><span>{data.source === 'nextrade-live' ? 'Live warehouse source' : 'Staging warehouse source'}</span>
        <span>Stored receipts only; no fresh warehouse read</span>
        {data.history_floor && <span>Access begins {data.history_floor}</span>}{data.payroll_excluded && <span>Payroll restricted</span>}
        {!data.can_manage && <strong>Read-only access</strong>}
      </div>
      {(stale || rangeChanged) && <p className={styles.warning}>{rangeChanged ? 'Date filters changed. Loaded evidence is unchanged.' : 'Loaded evidence needs refresh.'} Refresh mappings before saving.</p>}
      <div className={styles.workspace}>
        <div className={styles.listSection}>
          <div className={styles.listFilters}>
            {focusTarget && <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={candidateOnly} disabled={!!busy} onChange={event => setCandidateOnly(event.target.checked)} />Candidate bills only</label>}
            <label className={styles.search}><span>Find a bill line</span><div><Search size={15} /><input type="search" placeholder="Bill, vendor or description" value={search} disabled={!!busy} onChange={event => setSearch(event.target.value)} /></div></label>
            <label>Status<select aria-label="Status" value={status} disabled={!!busy} onChange={event => setStatus(event.target.value)}><option value="all">All</option><option value="unmapped">Unmapped</option><option value="review">Needs review</option><option value="current">Current</option></select></label>
          </div>
          <p className={styles.count}>{visibleLines.length} of {lines.length} bill lines</p>
          <div className={styles.lineList} aria-label="Bill lines">
            {visibleLines.map(line => <button type="button" key={line.id} className={`${styles.lineButton} ${selectedId === line.id ? styles.selected : ''}`}
              aria-pressed={selectedId === line.id} disabled={!!busy} onClick={() => setLine(line)}>
              <span className={styles.lineTop}><strong>{reference(line.bill.bill_number, 'Bill without number')}</strong><span className={lineStatus(line) === 'review' ? styles.reviewBadge : styles.statusBadge}>{statusLabel(lineStatus(line))}</span></span>
              <span>{line.bill.vendor_name || 'Vendor not supplied'}</span><span className={styles.lineDescription}>{line.description || 'Charge description not supplied'}</span>
              <span className={styles.lineBottom}><span>{line.bill.bill_date}</span><strong>{(line.cost_amount ?? line.amount) != null && Number.isFinite(Number(line.cost_amount ?? line.amount)) ? Number(line.cost_amount ?? line.amount).toLocaleString('en-US', { style: 'currency', currency: 'USD' }) : 'Amount unavailable'}</strong></span>
              {line.bill.validation_status !== 'validated' && <span className={styles.pendingLabel}>Unvalidated cost evidence / Not payable</span>}
            </button>)}
            {!visibleLines.length && <p className={styles.empty}>{lines.length ? 'No bill lines match these filters.' : 'No bill lines in the permitted period.'}</p>}
          </div>
        </div>
        <div className={styles.editor}>
          {!selected ? <p className={styles.empty}>No bill line selected.</p> : <>
            <div className={styles.editorHeader}><div><h3 ref={editorHeading} tabIndex={-1}>{reference(selected.bill.bill_number, 'Bill without number')} / {selected.bill.vendor_name || 'Vendor not supplied'}</h3><p>{selected.description || 'Charge description not supplied'}</p><small>{selected.bill.bill_date}{selected.qty != null ? ` / ${selected.qty} ${selected.unit || ''}` : ''}{selected.mapping ? ` / Mapping revision ${selected.mapping.revision}${selected.mapping.retired ? ' (retired)' : ''}` : ''}</small></div>
              <button type="button" className={styles.secondaryButton} disabled={!!busy || typeof onOpenBill !== 'function'} title="Open source bill" onClick={() => { if (!discardConfirmed()) return; setStale(true); onOpenBill({ id: selected.bill.id, bill_number: selected.bill.bill_number, title: selected.bill.vendor_name || 'Bill' }); }}><FileText size={16} />Bill</button>
            </div>
            {selected.bill.validation_status !== 'validated' ? <p className={styles.warning}>Unvalidated cost evidence / Not payable</p> : <p className={styles.validated}>Validated bill evidence</p>}
            {flags.length > 0 && <p className={styles.warning}>Saved mapping needs review: {flags.map(flagLabel).join('; ')}.</p>}
            {!selected.eligible && <p className={styles.error}>This line is not eligible for a new allocation. An existing mapping can still be retired.</p>}
            <div className={styles.amounts}><div><span>Bill line</span><strong>{money(checked?.source_cents)}</strong></div><div><span>Allocated</span><strong>{money(checked?.allocated_cents)}</strong></div><div><span>Unallocated</span><strong className={checked?.remaining_cents < 0 ? styles.negative : ''}>{money(checked?.remaining_cents)}</strong></div></div>
            <form onSubmit={event => { event.preventDefault(); void save(); }}>
              <fieldset className={styles.allocations} disabled={!editable || !selected.eligible}>
                <legend>Receipt allocations</legend>
                {parts.map((part, index) => {
                  const choice = choices.find(item => item.id === part.receipt_id);
                  return <div className={styles.allocationRow} key={index}>
                    <label className={styles.receiptField}>Receipt {index + 1}<select aria-label={`Receipt ${index + 1}`} value={part.receipt_id} onChange={event => updatePart(index, 'receipt_id', event.target.value)}>
                      <option value="">Select receipt</option>{part.receipt_id && !choice && <option value={part.receipt_id} disabled>Previously mapped receipt unavailable</option>}
                      {focusedChoices.map((item, optionIndex) => <option key={`${item.id}:${optionIndex}`} value={item.id} disabled={!item.ready || parts.some((other, i) => i !== index && other.receipt_id === item.id)}>{String(item.id) === String(focusTarget?.receipt_id) ? 'Work feed load / ' : ''}{uuid(item.reference) ? ['Receipt without reference', item.date, item.warehouse, item.weight_lb === null ? 'Weight unavailable' : pounds(item.weight_lb) + ' lb'].filter(Boolean).join(' / ') : item.label}{!item.ready ? ' / Unavailable' : ''}</option>)}
                    </select>{choice && <small>{pounds(choice.weight_lb)} lb / {choice.pallet_count} pallets{!choice.ready ? ` / ${choice.reason}` : ''}</small>}</label>
                    <label>Coverage<select aria-label={`Coverage ${index + 1}`} value={part.coverage_kind} onChange={event => updatePart(index, 'coverage_kind', event.target.value)}><option value="full_receipt">Full receipt</option><option value="partial_weight">Partial weight</option></select></label>
                    <label>Covered lb<input inputMode="decimal" aria-label={`Covered pounds ${index + 1}`} value={part.covered_weight_lb} readOnly={part.coverage_kind === 'full_receipt'} onChange={event => updatePart(index, 'covered_weight_lb', event.target.value)} />
                      {part.coverage_kind === 'full_receipt' && choice?.ready && Number(part.covered_weight_lb) !== choice.weight_lb && <button type="button" className={styles.weightUpdate} title="Use current scan-in pounds" onClick={() => updatePart(index, 'covered_weight_lb', String(choice.weight_lb))}><RefreshCw size={13} />Use {pounds(choice.weight_lb)} lb</button>}
                    </label>
                    <label>Allocated USD<input inputMode="decimal" aria-label={`Allocated USD ${index + 1}`} value={part.amount} onChange={event => updatePart(index, 'amount', event.target.value)} /></label>
                    <button type="button" className={styles.iconButton} title={`Remove allocation ${index + 1} from draft`} aria-label={`Remove allocation ${index + 1} from draft`} onClick={() => { setParts(value => value.filter((_, i) => i !== index)); setDirty(true); }}><Trash2 size={16} /></button>
                  </div>;
                })}
                {!parts.length && <p className={styles.empty}>No receipt allocations.</p>}
                <button type="button" className={styles.secondaryButton} disabled={parts.length >= 500 || !choices.some(choice => choice.ready)} onClick={() => { setParts(value => [...value, blankPart()]); setDirty(true); }}><Plus size={16} />Add receipt</button>
              </fieldset>
              {parts.length > 0 && checked?.errors.length > 0 && <ul className={styles.validation} aria-label="Allocation issues">{checked.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>}
              {preview && <section className={styles.preview} aria-label="Proposed cost breakdown"><h4>Proposed cost breakdown</h4><p>Stored scan-in weights / This allocation only / Not a posted report</p>
                <dl className={styles.portions}>{[['sold', 'Sold'], ['inventory', 'Stock'], ['in_house', 'In-house'], ['unresolved', 'Unresolved']].map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(preview.totals?.portions?.[key]?.allocated_cents)}</dd></div>)}</dl>
                {!!preview.orders?.length && <details><summary>Sold releases ({preview.orders.length})</summary><p className={styles.muted}>Customer not supplied by warehouse feed</p><div className={styles.tableScroll}><table><thead><tr><th>Release</th><th>Allocated inbound cost</th></tr></thead><tbody>{preview.orders.map((order, index) => <tr key={order.key || `${order.order_id}:${index}`}><td>{order.release_numbers?.map(value => reference(value, 'Release not supplied')).join(', ') || 'Release not supplied'}</td><td>{money(order.allocated_cents)}</td></tr>)}</tbody></table></div></details>}
                {preview.totals?.portions?.unresolved?.allocated_cents > 0 && <p className={styles.warning}>Unresolved cost has no confirmed shipment attribution.</p>}
              </section>}
              <label className={styles.reason}>Reason for this version<textarea rows={2} maxLength={1000} value={reason} disabled={!editable} placeholder="Reason for the allocation or retirement" onChange={event => { setReason(event.target.value); setDirty(true); }} /><small>{reason.trim().length}/1000 characters (minimum 5)</small></label>
              <div className={styles.actions}><button type="submit" className={styles.primaryButton} disabled={!editable || !checked?.ok || !validReason}><Save size={16} />{busy === 'save' ? 'Saving...' : 'Save allocation'}</button>
                {selected.mapping && !selected.mapping.retired && <button type="button" className={styles.retireButton} disabled={!editable || !validReason} onClick={() => void save(true)}><Archive size={16} />Retire mapping</button>}
                {dirty && <span className={styles.dirty}>Unsaved changes</span>}
              </div>
            </form>
          </>}
        </div>
      </div>
    </>}
    {!data && !busy && !error && <p className={styles.empty}>No mappings loaded.</p>}
  </section>;
}
