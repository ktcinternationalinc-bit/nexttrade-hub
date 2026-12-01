'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUpRight, RefreshCw, Save } from 'lucide-react';
import styles from './NextradeCostMappingPanel.module.css';

export const nextradeMappingKey = product => JSON.stringify([product.product_code, product.unit]);
const supportedUnit = unit => ['lb', 'kg', 't', 'yd', 'lm'].includes(unit);
const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date))
  && new Date(date).toISOString().slice(0, 10) === date;
const sameRange = (left, right) => left && right && left.from === right.from && left.to === right.to;
const failureMessage = failure => failure?.message || 'The mapping request could not be confirmed.';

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
  return { action: 'set', ...range, product_code: product.product_code, unit: product.unit,
    group_id: groupId || null, revision };
}

export function confirmedMappingRow(result, payload) {
  const row = result?.row;
  if (result?.ok !== true || !row || row.product_code !== payload.product_code || row.unit !== payload.unit
    || row.group_id !== payload.group_id || !Number.isSafeInteger(row.revision) || row.revision <= payload.revision) {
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
  const pending = useRef(null), mounted = useRef(false), latest = useRef(null), initialized = useRef(false);
  latest.current = { request, from, to, active, canManage, scopeKey, onSaved, onOpenCostGroup };
  const validRange = validDate(from) && validDate(to) && from <= to;
  const rangeChanged = loadedRange && !sameRange(loadedRange, { from, to });
  const editable = canManage && serverCanManage && !busy && !stale && !rangeChanged;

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
    if ([401, 403].includes(failure?.status)) { setProducts(null); setGroups([]); setDrafts({}); setServerCanManage(false); }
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
    try {
      const result = await latest.current.request({ action: 'list', ...range }, operation.controller.signal);
      if (!current(operation)) return;
      if (result?.ok !== true || !Array.isArray(result.products) || !Array.isArray(result.groups)) {
        throw new Error('The server returned an invalid mapping list.');
      }
      const keys = result.products.map(nextradeMappingKey);
      if (new Set(keys).size !== keys.length) throw new Error('Duplicate product and unit mappings require review.');
      setProducts(result.products); setGroups(result.groups); setDrafts({});
      setUnresolvedEvidence(Number.isSafeInteger(result.evidence_scope?.unresolved_invoice_count)
        && result.evidence_scope.unresolved_invoice_count > 0 ? result.evidence_scope.unresolved_invoice_count : 0);
      setLoadedRange(range); setServerCanManage(result.can_manage === true); setStale(false);
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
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
    const key = nextradeMappingKey(product), groupId = drafts[key] ?? product.mapping?.group_id ?? '';
    if (groupId && !groups.some(group => group.id === groupId)) return;
    const operation = begin(key); if (!operation) return;
    try {
      const payload = mappingSavePayload(product, groupId, loadedRange);
      const result = await latest.current.request(payload, operation.controller.signal);
      if (!current(operation)) return;
      const row = confirmedMappingRow(result, payload);
      setProducts(previous => previous?.map(item => nextradeMappingKey(item) === key
        ? { ...item, mapping: row, cost_status: { state: 'refresh_required' } } : item));
      setDrafts(previous => { const next = { ...previous }; delete next[key]; return next; });
      setNotice(`${product.product_code} (${product.unit}): ${row.group_id ? 'mapping saved' : 'mapping cleared'}. Report results are unchanged until refreshed.`);
      latest.current.onSaved?.(row);
      if (reviewCost && row.group_id) openCostGroup(product, row.group_id);
    } catch (failure) { failed(failure, operation); }
    finally { finish(operation); }
  }

  useEffect(() => {
    mounted.current = true;
    setProducts(null); setGroups([]); setDrafts({}); setLoadedRange(null);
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
    {products?.length === 0 && <p className={styles.empty}>No original product evidence in this invoice period.</p>}
    {products === null && busy !== 'list' && !error && <p className={styles.empty}>Product mappings have not been loaded.</p>}
    {!!products?.length && <div className={styles.scroll} tabIndex={0} role="region" aria-label="Product cost mapping table">
      <table className={styles.table}><thead><tr><th scope="col">Product code</th><th scope="col">Original descriptions</th>
        <th scope="col">Quantity unit</th><th scope="col">Count</th><th scope="col">Existing cost group</th><th scope="col">Status</th><th scope="col">Save</th></tr></thead>
        <tbody>{products.map(product => {
          const key = nextradeMappingKey(product), saved = product.mapping?.group_id ?? '';
          const selected = drafts[key] ?? saved, changed = selected !== saved;
          const unitKnown = supportedUnit(product.unit), available = groups.some(group => group.id === saved);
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
              {groups.map(group => <option key={group.id} value={group.id}>{group.display_label || group.display_name}</option>)}
            </select>
              {selected && typeof onOpenCostGroup === 'function' && <button type="button" className={styles.costAction}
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
  </section>;
}
