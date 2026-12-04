'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Plus, RefreshCw, Save } from 'lucide-react';
import styles from './NextradeCostMappingPanel.module.css';
import NextradeOwnGroupsPanel from './NextradeOwnGroupsPanel';
import { suggestNtMapping } from '../lib/nextrade-own-groups';

export const nextradeMappingKey = product => JSON.stringify([product.product_code, product.unit]);
const supportedUnit = unit => ['lb', 'kg', 't', 'yd', 'lm'].includes(unit);
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date))
  && new Date(date).toISOString().slice(0, 10) === date;
const sameRange = (left, right) => left && right && left.from === right.from && left.to === right.to;
const failureMessage = failure => failure?.message || 'The mapping request could not be confirmed.';
// NT own groups (Claude, Max 4 Dec): a select value is a KTC group id, or 'nt:' + a NextTrade-only group id.
const NT = 'nt:';
export const mappingTargetValue = mapping => mapping?.nt_group_id && !mapping?.group_id ? NT + mapping.nt_group_id : mapping?.group_id ?? '';
export function suggestionValue(suggestion) {
  if (suggestion?.kind === 'ktc' && suggestion.group_id) return suggestion.group_id;
  if (suggestion?.kind === 'nt' && suggestion.nt_group_id) return NT + suggestion.nt_group_id;
  return '';
}

export function costStatusLabel(summary) {
  return ({ available: 'Bill-supported cost available', estimated: 'Estimated product cost available',
    provisional: 'Bill cost available; awaiting validation', partial: 'Some invoice lines still need costs',
    missing: 'Product cost missing', unavailable: 'Cost check unavailable', not_included: 'No included invoice lines',
    refresh_required: 'Mapping saved; refresh cost check' })[summary?.state] || 'Mapped; cost check required';
}

export function mappingSavePayload(product, groupId, range) {
  if (!product.product_code || !supportedUnit(product.unit)) throw new Error('Original product code and unit are required.');
  const revision = product.mapping ? product.mapping.revision : 0;
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Mapping revision is unavailable. Refresh the mappings.');
  const ntId = typeof groupId === 'string' && groupId.startsWith(NT) ? groupId.slice(NT.length) : null;
  // A KTC group or a clear on a code that never had a NextTrade-only group sends exactly what it always sent.
  if (!ntId && !product.mapping?.nt_group_id) return { action: 'set', ...range, product_code: product.product_code, unit: product.unit,
    group_id: groupId || null, revision };
  return { action: 'set', ...range, product_code: product.product_code, unit: product.unit,
    group_id: ntId ? null : groupId || null, nt_group_id: ntId, revision };
}

export function confirmedMappingRow(result, payload) {
  const row = result?.row;
  if (result?.ok !== true || !row || row.product_code !== payload.product_code || row.unit !== payload.unit
    || row.group_id !== payload.group_id || 'nt_group_id' in payload && (row.nt_group_id ?? null) !== payload.nt_group_id
    || !Number.isSafeInteger(row.revision) || row.revision <= payload.revision) {
    throw new Error('The saved mapping could not be confirmed. Refresh before saving again.');
  }
  return row;
}

// request(payload, signal) is the parent's authenticated mapping API callback.
// scopeKey must change with the signed-in identity/access scope; dates refresh manually.
export default function NextradeCostMappingPanel({ request, from, to, canManage = false, active = true, scopeKey = '', onSaved, onOpenCostGroup }) {
  const [products, setProducts] = useState(null), [groups, setGroups] = useState([]);
  const [loadedRange, setLoadedRange] = useState(null), [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [stale, setStale] = useState(false), [serverCanManage, setServerCanManage] = useState(false);
  const [unresolvedEvidence, setUnresolvedEvidence] = useState(0);
  const [nt, setNt] = useState(null), [newDrafts, setNewDrafts] = useState({}), [prefill, setPrefill] = useState(null);
  const ownGroupsRef = useRef(null), pendingDraft = useRef(null);
  const pending = useRef(null), mounted = useRef(false), latest = useRef(null), initialized = useRef(false);
  latest.current = { request, from, to, active, canManage, scopeKey, onSaved, onOpenCostGroup };
  const validRange = validDate(from) && validDate(to) && from <= to;
  const rangeChanged = loadedRange && !sameRange(loadedRange, { from, to });
  const editable = canManage && serverCanManage && !busy && !stale && !rangeChanged;
  const newEditable = canManage && serverCanManage && !busy && !stale;
  const ntActive = (nt?.groups || []).filter(group => group.active);
  const targetExists = value => typeof value === 'string' && value.startsWith(NT)
    ? ntActive.some(group => NT + group.id === value) : groups.some(group => group.id === value);
  const targetOptions = () => <>
    {ntActive.length ? <optgroup label="KTC product groups">{groups.map(group => <option key={group.id} value={group.id}>{group.display_label || group.display_name}</option>)}</optgroup>
      : groups.map(group => <option key={group.id} value={group.id}>{group.display_label || group.display_name}</option>)}
    {!!ntActive.length && <optgroup label="NextTrade-only groups">{ntActive.map(group => <option key={group.id} value={NT + group.id}>
      {group.display_name} ({group.cost_source === 'estimate' ? 'ESTIMATE' : 'supplier bills'})</option>)}</optgroup>}
  </>;

  function begin(label) {
    if (!mounted.current || !latest.current.active || pending.current || typeof latest.current.request !== 'function') return null;
    const operation = { controller: new AbortController(), scopeKey: latest.current.scopeKey };
    pending.current = operation; setBusy(label); setError(''); setNotice('');
    return operation;
  }
  function current(operation) {
    return mounted.current && pending.current === operation && !operation.controller.signal.aborted
      && latest.current.active && operation.scopeKey === latest.current.scopeKey;
  }
  function failed(failure, operation) {
    if (!current(operation)) return;
    setError(failureMessage(failure)); setStale(true);
    if ([401, 403].includes(failure?.status)) { setProducts(null); setGroups([]); setDrafts({}); setServerCanManage(false); setNt(null); setNewDrafts({}); }
  }
  function finish(operation) {
    if (pending.current !== operation) return;
    pending.current = null;
    if (mounted.current) setBusy('');
  }
  async function load() {
    const range = { from: latest.current.from, to: latest.current.to };
    if (!validDate(range.from) || !validDate(range.to) || range.from > range.to) return;
    const operation = begin('list'); if (!operation) return;
    let billNamesFor = null;
    try {
      const result = await latest.current.request({ action: 'list', ...range }, operation.controller.signal);
      if (!current(operation)) return;
      if (result?.ok !== true || !Array.isArray(result.products) || !Array.isArray(result.groups)) {
        throw new Error('The server returned an invalid mapping list.');
      }
      const keys = result.products.map(nextradeMappingKey);
      if (new Set(keys).size !== keys.length) throw new Error('Duplicate product and unit mappings require review.');
      setProducts(result.products); setGroups(result.groups); setDrafts({});
      setNt(result.nt_installed === undefined ? null : { installed: result.nt_installed === true,
        groups: Array.isArray(result.nt_groups) ? result.nt_groups : [], unmapped: Array.isArray(result.unmapped) ? result.unmapped : null,
        from: result.unmapped_from, to: result.unmapped_to, billNames: Array.isArray(result.bill_names) ? result.bill_names : null,
        notes: Array.isArray(result.nt_notes) ? result.nt_notes : [] });
      setNewDrafts({});
      // a group just made from a row comes back pre-selected in that row (still unsaved: the person presses Save)
      const made = pendingDraft.current; pendingDraft.current = null;
      if (made && (result.nt_groups || []).some(group => group.active && NT + group.id === made.value)) {
        if (made.box === 'new') setNewDrafts({ [made.key]: made.value }); else setDrafts({ [made.key]: made.value });
      }
      if (result.nt_installed === true && result.can_manage === true) billNamesFor = { range, groups: result.groups, ntGroups: result.nt_groups || [] };
      setUnresolvedEvidence(Number.isSafeInteger(result.evidence_scope?.unresolved_invoice_count)
        && result.evidence_scope.unresolved_invoice_count > 0 ? result.evidence_scope.unresolved_invoice_count : 0);
      setLoadedRange(range); setServerCanManage(result.can_manage === true); setStale(false);
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
    if (billNamesFor) void loadBillNames(billNamesFor);
  }
  // Supplier bill names are a separate read (payroll-scoped, Manage only), so the list itself stays as cheap as before.
  async function loadBillNames({ range, groups: ktcGroups, ntGroups }) {
    const operation = begin('bill-names'); if (!operation) return;
    try {
      const result = await latest.current.request({ action: 'group_bill_names', ...range }, operation.controller.signal);
      if (!current(operation)) return;
      if (result?.ok !== true || !Array.isArray(result.bill_names)) throw new Error('Supplier bill names could not be listed just now. Refresh to retry.');
      setNt(previous => previous && { ...previous, billNames: result.bill_names,
        unmapped: previous.unmapped && previous.unmapped.map(item => item.suggestion ? item
          : { ...item, suggestion: suggestNtMapping(item, { ktcGroups, ntGroups, billNames: result.bill_names }) }) });
    } catch (failure) {
      if ([401, 403].includes(failure?.status)) failed(failure, operation);
      else if (current(operation)) setNt(previous => previous && { ...previous,
        notes: [...previous.notes, 'Supplier bill names could not be listed just now. Refresh to retry.'] });
    } finally { finish(operation); }
  }
  function openCostGroup(product, groupId) {
    if (!groupId || typeof latest.current.onOpenCostGroup !== 'function') return;
    const key = nextradeMappingKey(product);
    setProducts(previous => previous?.map(item => nextradeMappingKey(item) === key
      ? { ...item, cost_status: { state: 'refresh_required' } } : item));
    latest.current.onOpenCostGroup({ groupId, productCode: product.product_code, unit: product.unit, ...loadedRange });
  }
  async function save(product, reviewCost = false) {
    if (!editable || !sameRange(loadedRange, latest.current) || !latest.current.canManage) return;
    const key = nextradeMappingKey(product), groupId = drafts[key] ?? mappingTargetValue(product.mapping);
    if (groupId && !targetExists(groupId)) return;
    const operation = begin(key); if (!operation) return;
    try {
      const payload = mappingSavePayload(product, groupId, loadedRange);
      const result = await latest.current.request(payload, operation.controller.signal);
      if (!current(operation)) return;
      const row = confirmedMappingRow(result, payload);
      setProducts(previous => previous?.map(item => nextradeMappingKey(item) === key
        ? { ...item, mapping: row, cost_status: { state: 'refresh_required' } } : item));
      setDrafts(previous => { const next = { ...previous }; delete next[key]; return next; });
      setNotice(`${product.product_code} (${product.unit}): ${row.group_id || row.nt_group_id ? 'mapping saved' : 'mapping cleared'}. Report results are unchanged until refreshed.`);
      latest.current.onSaved?.(row);
      if (reviewCost && row.group_id) openCostGroup(product, row.group_id);
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
  }
  // "Unmapped — new": codes on any NextTrade invoice since the cut-off (or the person's window), saved over that whole range.
  async function saveNew(item) {
    if (!newEditable || !nt?.from || !nt?.to || !latest.current.canManage) return;
    const key = nextradeMappingKey(item), value = newDrafts[key] ?? suggestionValue(item.suggestion);
    if (!value || !targetExists(value)) return;
    const operation = begin('new:' + key); if (!operation) return;
    let saved = false;
    try {
      const payload = mappingSavePayload(item, value, { from: nt.from, to: nt.to });
      const result = await latest.current.request(payload, operation.controller.signal);
      if (!current(operation)) return;
      const row = confirmedMappingRow(result, payload);
      saved = true;
      setNotice(`${item.product_code} (${item.unit}): mapping saved. Report results are unchanged until refreshed.`);
      latest.current.onSaved?.(row);
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
    if (saved) void load();
  }
  // One NextTrade-only group change; the route checks Manage and the person's dates again.
  async function sendGroup(payload) {
    const operation = begin('nt-group');
    if (!operation) throw new Error('Another change is still running. Try again in a moment.');
    try {
      const result = await latest.current.request({ ...payload, ...loadedRange }, operation.controller.signal);
      if (!current(operation)) throw new Error('The screen changed while saving. Refresh to see the result.');
      if (result?.ok !== true) throw new Error('The change could not be confirmed. Refresh before retrying.');
      return result;
    } catch (failure) {
      if ([401, 403].includes(failure?.status)) failed(failure, operation);
      throw failure;
    } finally { finish(operation); }
  }
  // "+ New product group" from a row: opens the NextTrade-only group form for that code; the new group is then
  // pre-selected in the same row, so the next click is Save.
  function createFor(item, box = 'main') {
    setPrefill({ ...(item.suggestion?.kind === 'new_nt' ? item.suggestion : {}), product_code: item.product_code, unit: item.unit,
      for_key: nextradeMappingKey(item), box });
    ownGroupsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }
  function groupCreated(group, origin) {
    if (group?.id && origin?.for_key) pendingDraft.current = { key: origin.for_key, value: NT + group.id, box: origin.box };
  }

  useEffect(() => {
    mounted.current = true;
    setProducts(null); setGroups([]); setDrafts({}); setLoadedRange(null); setNt(null); setNewDrafts({}); setPrefill(null);
    setUnresolvedEvidence(0);
    setServerCanManage(false); setStale(false); setError(''); setNotice(''); setBusy('');
    initialized.current = active;
    if (active) void load();
    return () => { mounted.current = false; pending.current?.controller.abort(); pending.current = null; };
    // Filter changes intentionally do not fetch; the parent remounts on access changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);
  useEffect(() => {
    if (!active) {
      if (pending.current) {
        pending.current.controller.abort(); pending.current = null;
        setBusy(''); setStale(true);
      }
    } else if (!initialized.current) {
      initialized.current = true; void load();
    }
    // A return from cost setup keeps the saved mappings and requires explicit Refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, scopeKey]);

  if (!active) return null;
  return <section className={styles.root} aria-label="Nextrade product cost mappings" aria-busy={!!busy}>
    <header className={styles.header}><h3>Nextrade Product Cost Mapping</h3>
      <button type="button" className={styles.button} aria-label="Refresh cost mappings" title="Refresh cost mappings"
        disabled={!!busy || !validRange || typeof request !== 'function'} onClick={load}><RefreshCw size={16} />Refresh</button>
    </header>
    {error && <p role="alert" className={styles.error}><AlertTriangle size={16} />{error}</p>}
    {!validRange && <p className={styles.warning}>A valid invoice date range is required.</p>}
    {(rangeChanged || stale) && <p className={styles.warning}><AlertTriangle size={16} />{rangeChanged ? 'Invoice date range changed. Mappings shown are from the previous range.' : 'Mapping data is stale. Refresh required before another save.'}</p>}
    {notice && <p role="status" className={styles.success}>{notice}</p>}
    {unresolvedEvidence > 0 && <p className={styles.warning}><AlertTriangle size={16} />{unresolvedEvidence} selected invoice{unresolvedEvidence === 1 ? '' : 's'} lack current original evidence. Product mappings for those invoices are unavailable.</p>}
    {busy === 'list' && <p role="status" className={styles.empty}>Loading product mappings...</p>}
    {(nt?.notes || []).map((note, index) => <p key={index} className={styles.warning}><AlertTriangle size={16} />{note}</p>)}
    {!!nt?.unmapped && <div className={styles.newBox} role="region" aria-label="Unmapped new product codes">
      <h4>Unmapped — new <small>Every product code on a NextTrade invoice from {nt.from} to {nt.to} that has no cost group yet. A suggestion is only pre-filled; nothing is saved until you press Save.</small></h4>
      {!nt.unmapped.length && <p className={styles.empty}>Every product code is mapped.</p>}
      {!!nt.unmapped.length && <div className={styles.scroll} tabIndex={0}><table className={styles.newTable}><thead><tr>
        <th scope="col">Product code</th><th scope="col">First / last seen</th><th scope="col">Lines</th><th scope="col">Quantity</th><th scope="col">Where</th><th scope="col">Map to</th><th scope="col">Save</th></tr></thead>
        <tbody>{nt.unmapped.map(item => {
          const key = nextradeMappingKey(item), value = newDrafts[key] ?? suggestionValue(item.suggestion);
          const blocked = !item.unit_known || !supportedUnit(item.unit) ? 'Unit missing on the invoice — fix the invoice unit first'
            : !(item.included_line_count > 0) ? 'Only on invoices left out of reports — nothing to map yet' : '';
          return <tr key={key}><td><strong>{item.product_code}</strong>{(item.description_examples || []).map((d, i) => <small key={i}>{d}</small>)}</td>
            <td>{item.first_seen}<small>last {item.last_seen}</small></td>
            <td className={styles.count}>{item.line_count} lines<small>{item.invoice_count} invoices{item.included_line_count !== item.line_count ? `, ${item.included_line_count} lines in reports` : ''}</small></td>
            <td className={styles.count}>{item.quantity === null ? 'Unknown' : Number(item.quantity).toLocaleString('en-US', { maximumFractionDigits: 1 })} {item.unit || ''}</td>
            <td>{(item.origins || []).map(origin => ({ 1001: 'Canada', 1002: 'Houston', 1003: '1003', other: 'Other' })[origin] || origin).join(', ')}</td>
            <td>{blocked ? <span className={styles.missing}>{blocked}</span> : <>
              <select aria-label={`Cost group for new code ${item.product_code} (${item.unit})`} value={value} disabled={!newEditable}
                onChange={event => setNewDrafts(previous => ({ ...previous, [key]: event.target.value }))}>
                <option value="">Choose a group…</option>{targetOptions()}</select>
              {!!item.suggestion && <small>Suggested: {item.suggestion.why}</small>}
              {nt.installed && canManage && <button type="button" className={styles.costAction} disabled={!newEditable} onClick={() => createFor(item, 'new')}>
                <Plus size={15} />{item.suggestion?.kind === 'new_nt' ? `Create NextTrade-only group "${item.suggestion.name}"` : 'Create NextTrade-only group'}</button>}
            </>}</td>
            <td><button type="button" className={styles.iconButton} title={`Save ${item.product_code} (${item.unit || 'unknown unit'}) mapping`}
              aria-label={`Save new code ${item.product_code} (${item.unit || 'unknown unit'}) mapping`}
              disabled={!newEditable || !!blocked || !value || !targetExists(value)} onClick={() => saveNew(item)}>
              {busy === 'new:' + key ? '…' : <Save size={16} />}</button></td></tr>;
        })}</tbody></table></div>}
    </div>}
    {products?.length === 0 && <p className={styles.empty}>No original product evidence in this invoice period.</p>}
    {products === null && busy !== 'list' && !error && <p className={styles.empty}>Product mappings have not been loaded.</p>}
    {!!products?.length && <div className={styles.scroll} tabIndex={0} role="region" aria-label="Product cost mapping table">
      <table className={styles.table}><thead><tr><th scope="col">Product code</th><th scope="col">Original descriptions</th>
        <th scope="col">Quantity unit</th><th scope="col">Count</th><th scope="col">Existing cost group</th><th scope="col">Status</th><th scope="col">Save</th></tr></thead>
        <tbody>{products.map(product => {
          const key = nextradeMappingKey(product), saved = mappingTargetValue(product.mapping);
          const selected = drafts[key] ?? saved, changed = selected !== saved, ntTarget = selected.startsWith(NT);
          const unitKnown = supportedUnit(product.unit), available = targetExists(saved);
          const revisionKnown = !product.mapping || Number.isSafeInteger(product.mapping.revision) && product.mapping.revision >= 0;
          const status = !unitKnown ? 'Original unit missing; cost unknown' : !revisionKnown ? 'Revision unavailable; refresh required'
            : changed ? 'Unsaved change' : !saved ? 'Unmapped; cost unknown' : !available ? 'Cost group unavailable; cost unknown' : costStatusLabel(product.cost_status);
          return <tr key={key}><td><strong>{product.product_code || 'Code unavailable'}</strong></td>
            <td className={styles.descriptions}>{Array.isArray(product.description_examples) && product.description_examples.length
              ? product.description_examples.map((description, index) => <div key={index}>{description}</div>) : 'Original description unavailable'}</td>
            <td>{product.unit || 'Unknown'}</td><td className={styles.count}>{product.line_count ?? '-'} lines<small>{product.invoice_count ?? '-'} invoices</small></td>
            <td><select aria-label={`Cost group for ${product.product_code} (${product.unit || 'unknown unit'})`} value={selected}
              disabled={!editable || !unitKnown || !revisionKnown || !product.product_code}
              onChange={event => setDrafts(previous => ({ ...previous, [key]: event.target.value }))}>
              <option value="">Unmapped</option>{saved && !available && <option value={saved} disabled>Unavailable cost group</option>}
              {targetOptions()}
            </select>
              {ntTarget && <small>NextTrade-only group — its cost is set below under NextTrade-only product groups.</small>}
              {nt?.installed === true && canManage && unitKnown && !!product.product_code && <button type="button" className={styles.costAction}
                aria-label={`New product group for ${product.product_code} (${product.unit || 'unknown unit'})`}
                disabled={!editable} onClick={() => createFor(product)}><Plus size={15} />New product group</button>}
              {selected && !ntTarget && typeof onOpenCostGroup === 'function' && <button type="button" className={styles.costAction}
                aria-label={`${changed ? 'Save and set cost' : 'Set or review cost'} for ${product.product_code} (${product.unit || 'unknown unit'})`}
                disabled={!!busy || stale || !!rangeChanged || !unitKnown || !revisionKnown
                  || !groups.some(group => group.id === selected) || (changed && !editable)}
                onClick={() => changed ? save(product, true) : openCostGroup(product, saved)}>
                <ArrowUpRight size={15} />{changed ? 'Save & set cost' : 'Set or review cost'}
              </button>}
            </td><td><span className={!saved || !unitKnown || ['missing', 'partial', 'unavailable'].includes(product.cost_status?.state) ? styles.missing : styles.status}>{busy === key ? 'Saving...' : status}</span>
              {!changed && saved && available && <>
                {product.cost_status?.line_count > 0 && <small>{product.cost_status.known_count ?? 0} of {product.cost_status.line_count} included lines costed</small>}
                {(product.cost_status?.rates || []).map((rate, index) => <small key={index}>
                  {Number.isFinite(rate.rate_per_unit) ? `${rate.currency || 'USD'} ${rate.rate_per_unit.toLocaleString('en-US', { maximumFractionDigits: 6 })} / ${rate.unit}` : 'Rate unavailable'}
                </small>)}
                {(product.cost_status?.reasons || []).map((reason, index) => <small key={index}>{reason}</small>)}
              </>}
            </td>
            <td><button type="button" className={styles.iconButton} title={`Save ${product.product_code} (${product.unit || 'unknown unit'}) mapping`}
              aria-label={`Save ${product.product_code} (${product.unit || 'unknown unit'}) mapping`}
              disabled={!editable || !unitKnown || !revisionKnown || !changed || !product.product_code} onClick={() => save(product)}><Save size={16} /></button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    {nt && <div ref={ownGroupsRef}><NextradeOwnGroupsPanel groups={nt.groups} billNames={nt.billNames} installed={nt.installed}
      editable={canManage && serverCanManage && !stale} busy={busy} floor={nt.from && nt.from > '2026-06-01' ? nt.from : null}
      send={sendGroup} onChanged={() => { void load(); }} onCreated={groupCreated} prefill={prefill} onPrefillUsed={() => setPrefill(null)} /></div>}
  </section>;
}
