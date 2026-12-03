'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, FileText, RefreshCw, Upload, X } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { NEXTRADE_COST_UNITS_CHANGED, notifyKtcExpensesChanged } from '../lib/expense-report-events';
import { scopeNextradeInvoiceCsv } from '../lib/nextrade-invoice-csv-scope';
import NextradeCostMappingPanel from './NextradeCostMappingPanel';
import NextradeCostMatchPanel from './NextradeCostMatchPanel';
import NextradeUnitAmendments from './NextradeUnitAmendments';
import styles from './NextradeInvoicesPanel.module.css';

const CUTOFF = '2026-06-01';
const SOURCE = { source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', confirmed_company_name: 'Nextrade LLC' };
const list = value => Array.isArray(value) ? value : [];
const number = value => value == null || value === '' || typeof value === 'boolean' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const today = () => { const date = new Date(); return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-'); };
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function invoiceChoice(invoice) {
  return invoice.included === true ? 'Included' : Number(invoice.revision) > 0 ? 'Excluded' : 'Unselected';
}
export function invoiceRestriction(invoice) {
  if (!validDate(invoice.invoice_date || '')) return 'Invoice date unavailable';
  if (invoice.invoice_date < CUTOFF) return 'Before June 1, 2026';
  if (/^(void|voided|cancelled|canceled)$/i.test(invoice.status || '')) return 'Void or cancelled invoice';
  if (invoice.selection_eligible === false || invoice.needs_review === true) return 'Invoice needs review';
  return '';
}
export function invoiceTotals(invoices) {
  const currencies = new Map();
  for (const invoice of invoices) {
    const currency = invoice.currency || 'Unknown';
    if (!currencies.has(currency)) currencies.set(currency, { currency, Included: 0, Excluded: 0, Unselected: 0, unknown: 0 });
    const totals = currencies.get(currency), amount = number(invoice.total);
    if (amount === null) totals.unknown++;
    else totals[invoiceChoice(invoice)] += Math.round(amount * 100);
  }
  return [...currencies.values()];
}
function money(value, currency) {
  const amount = number(value);
  if (amount === null) return '-';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount); }
  catch { return `${amount.toFixed(2)} ${currency || ''}`; }
}
function statusLabel(status) {
  if (/^posted$/i.test(status || '')) return 'Posted invoice (payment status unavailable)';
  if (/^draft$/i.test(status || '')) return 'Draft / provisional';
  return status ? String(status).replace(/[_-]/g, ' ').replace(/^./, letter => letter.toUpperCase()) : 'Status unavailable';
}
function messages(items) {
  return list(items).map(item => typeof item === 'string' ? item : [item.row != null ? `Row ${item.row}` : item.line != null ? `Line ${item.line}` : '', item.message || item.error || item.code || 'Import issue'].filter(Boolean).join(': '));
}
function Issues({ errors = [], warnings = [] }) {
  return <>{messages(errors).map((message, index) => <p key={`error-${index}`} role="alert" className={styles.error}><AlertTriangle size={16} />{message}</p>)}
    {messages(warnings).map((message, index) => <p key={`warning-${index}`} className={styles.warning}><AlertTriangle size={16} />{message}</p>)}</>;
}
function InvoiceTable({ invoices, preview = false, canManage, disabled, savingId, loadingId, onSelect, onExpand }) {
  const [expanded, setExpanded] = useState({});
  return <div className={styles.scroll} tabIndex={0} role="region" aria-label={preview ? 'Invoice preview' : 'Saved invoices'}><table className={styles.table}>
    <thead><tr><th scope="col">Details</th>{!preview && <th scope="col">Include</th>}<th scope="col">Invoice / customer</th><th scope="col">Invoice date</th><th scope="col">Status</th><th scope="col">Currency</th><th scope="col">Subtotal</th><th scope="col">Tax</th><th scope="col">Total</th></tr></thead>
    <tbody>{invoices.map((invoice, index) => {
      const key = invoice.id || invoice.source_key || String(index), open = !!expanded[key];
      const restriction = invoiceRestriction(invoice), choice = invoiceChoice(invoice);
      return <React.Fragment key={key}><tr>
        <td><button type="button" className={styles.iconButton} disabled={!!loadingId && !open} aria-label={`${open ? 'Collapse' : 'Expand'} invoice ${invoice.invoice_number || key}`} aria-expanded={open} title="Invoice line items" onClick={() => { setExpanded(previous => ({ ...previous, [key]: !previous[key] })); if (!open && !Array.isArray(invoice.line_items)) onExpand?.(invoice); }}>{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button></td>
        {!preview && <td><label className={styles.choice}><input type="checkbox" aria-label={`Include invoice ${invoice.invoice_number || key}`} checked={invoice.included === true}
          disabled={!canManage || disabled || !!restriction || !invoice.id || !Number.isInteger(invoice.revision)} onChange={event => onSelect(invoice, event.target.checked)} />{savingId === invoice.id ? 'Saving...' : choice}</label>{restriction && <small>{restriction}</small>}</td>}
        <td><strong>{invoice.invoice_number || 'Invoice number unavailable'}</strong><small>{invoice.customer || 'Customer unavailable'}</small></td>
        <td>{invoice.invoice_date || '-'}</td><td>{statusLabel(invoice.status)}</td><td>{invoice.currency || '-'}</td>
        <td className={styles.amount}>{money(invoice.subtotal, invoice.currency)}</td><td className={styles.amount}>{money(invoice.tax, invoice.currency)}</td><td className={styles.amount}>{money(invoice.total, invoice.currency)}</td>
      </tr>{open && <tr><td colSpan={preview ? 8 : 9} className={styles.lineCell}>
        <p className={styles.source}>Source: {invoice.source_key || 'Not supplied'}{invoice.original_invoice_evidence?.observed_url && <> / <a href={invoice.original_invoice_evidence.observed_url} target="_blank" rel="noopener noreferrer">Original Wave invoice</a></>}</p>
        {loadingId && loadingId === invoice.id ? <p role="status">Loading line items...</p> : !Array.isArray(invoice.line_items) && onExpand ? <button type="button" className={styles.button} disabled={!!loadingId} onClick={() => onExpand(invoice)}><RefreshCw size={16} />Load line items</button> : list(invoice.line_items).length ? <table className={styles.lines} aria-label={`Line items for ${invoice.invoice_number || key}`}><thead><tr><th scope="col">Product / description</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Unit price</th><th scope="col">Amount</th></tr></thead><tbody>{invoice.line_items.map((line, lineIndex) => <tr key={line.id || lineIndex}><td>{line.product_code || line.product || line.name || '-'}{line.description && <small>{line.description}</small>}{line.line_kind === 'service' && <small>Service / not product weight</small>}</td><td className={styles.amount}>{number(line.quantity ?? line.observed_quantity ?? line.qty) ?? '-'}</td><td>{line.unit || '-'}{line.unit_provenance?.kind === 'user_confirmation' && <small>Owner confirmed</small>}</td><td className={styles.amount}>{money(line.unit_price, invoice.currency)}</td><td className={styles.amount}>{money(line.amount ?? line.total, invoice.currency)}</td></tr>)}</tbody></table> : <p className={styles.empty}>No line items supplied.</p>}
      </td></tr>}</React.Fragment>;
    })}</tbody>
  </table></div>;
}

export default function NextradeInvoicesPanel({ userProfile, canManage = false, active = true, onOpenCostGroup }) {
  const initialRange = useRef({ from: CUTOFF, to: today() });
  const [dates, setDates] = useState(initialRange.current), [loadedDates, setLoadedDates] = useState(null);
  const [invoices, setInvoices] = useState(null), [diagnostics, setDiagnostics] = useState({});
  const [hasMore, setHasMore] = useState(false), [serverCanManage, setServerCanManage] = useState(true);
  const [canAmendUnits, setCanAmendUnits] = useState(false), [unitRevision, setUnitRevision] = useState(0);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [stale, setStale] = useState(false);
  const [file, setFile] = useState(null), [currency, setCurrency] = useState(''), [confirmed, setConfirmed] = useState(false);
  const [fileScope, setFileScope] = useState(null);
  const [preview, setPreview] = useState(null), [importResult, setImportResult] = useState(null);
  const operation = useRef(null), mounted = useRef(false);
  const initialLoadScope = useRef(null);
  const userId = userProfile?.id;
  const validDates = validDate(dates.from) && validDate(dates.to) && dates.from <= dates.to;
  const filtersChanged = loadedDates && (dates.from !== loadedDates.from || dates.to !== loadedDates.to);
  const api = useCallback(async (payload, signal) => {
    const response = await hubFetch('/api/accounting/nextrade-invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, user_id: userId }), signal });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) {
      const failure = new Error(body?.error || `Invoice request could not be confirmed (HTTP ${response.status}).`);
      failure.status = response.status; failure.errors = body?.errors; failure.warnings = body?.warnings; throw failure;
    }
    return body;
  }, [userId]);
  const mappingApi = useCallback(async (payload, signal) => {
    const response = await hubFetch('/api/accounting/nextrade-cost-mapping', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, user_id: userId }), signal });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw Object.assign(new Error(body?.error || `Cost mapping request failed (HTTP ${response.status}).`), { status: response.status });
    return body;
  }, [userId]);
  const matchApi = useCallback(async (payload, signal) => {
    const response = await hubFetch('/api/accounting/nextrade-cost-match', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, user_id: userId }), signal });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw Object.assign(new Error(body?.error || `Cost match request failed (HTTP ${response.status}).`), { status: response.status });
    return body;
  }, [userId]);
  function begin(kind) {
    if (!mounted.current || !active || !userId || operation.current) return null;
    const pending = { controller: new AbortController() };
    operation.current = pending; setBusy(kind); setError(''); return pending;
  }
  function current(pending) { return mounted.current && operation.current === pending && !pending.controller.signal.aborted; }
  function finish(pending) { if (operation.current === pending) { operation.current = null; if (mounted.current) setBusy(''); } }
  function failed(failure, pending, changed = false) {
    if (!current(pending)) return;
    setError(failure.message || 'The request could not be confirmed.');
    setDiagnostics({ errors: failure.errors, warnings: failure.warnings });
    if (changed) setStale(true);
    if ([401, 403].includes(failure.status)) { setInvoices(null); setPreview(null); setServerCanManage(false); }
  }
  const load = useCallback(async (range, offset = 0) => {
    const pending = begin('list'); if (!pending) return;
    try {
      const result = await api({ action: 'list', ...range, limit: 250, offset }, pending.controller.signal);
      const rows = result.rows || result.invoices;
      if (!Array.isArray(rows)) throw new Error('The server returned an invalid invoice list.');
      if (!current(pending)) return;
      setInvoices(previous => offset ? [...new Map([...(previous || []), ...rows].map(row => [row.id, row])).values()] : rows);
      setHasMore(result.has_more === true); setServerCanManage(result.can_manage !== false);
      setCanAmendUnits(result.can_amend_units === true);
      setLoadedDates(range); setDiagnostics(result); setStale(false);
    } catch (failure) { failed(failure, pending, true); }
    finally { finish(pending); }
  }, [api, active]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; operation.current?.controller.abort(); operation.current = null; initialLoadScope.current = null; };
  }, []);
  useEffect(() => {
    if (!active) {
      if (operation.current) {
        operation.current.controller.abort(); operation.current = null;
        setBusy(''); setStale(true);
      }
      return;
    }
    // Returning from cost setup retains the snapshot and filters; only Refresh reloads it.
    if (userId && initialLoadScope.current !== userId) {
      initialLoadScope.current = userId;
      load(initialRange.current);
    }
  }, [load, active, userId]);

  async function chooseFile(event) {
    const chosen = event.target.files?.[0];
    setPreview(null); setFile(null); setFileScope(null); setImportResult(null); setConfirmed(false); setDiagnostics({});
    if (!chosen) return;
    const pending = begin('reading'); if (!pending) return;
    try {
      if (!/\.csv$/i.test(chosen.name)) throw new Error('Choose a CSV file from the Wave export.');
      if (!chosen.size || chosen.size > 25 * 1024 * 1024) throw new Error('Choose a non-empty CSV export no larger than 25 MB.');
      const scoped = scopeNextradeInvoiceCsv(await chosen.text(), { from: CUTOFF });
      if (new TextEncoder().encode(scoped.csv).length > 1500000) throw new Error('The scoped CSV still exceeds the 1.5 MB import limit. Choose a smaller export.');
      if (current(pending)) { setFile({ csv_text: scoped.csv, filename: chosen.name }); setFileScope(scoped); }
    } catch (failure) { failed(failure, pending); }
    finally { finish(pending); }
  }
  async function previewFile() {
    if (!canManage || !serverCanManage || !file || !currency) return;
    const pending = begin('preview'); if (!pending) return;
    setPreview(null); setImportResult(null); setDiagnostics({});
    try {
      const result = await api({ action: 'preview', ...file, ...SOURCE, ledger_currency: currency }, pending.controller.signal);
      if (!Array.isArray(result.invoices)) throw new Error('The preview did not return invoice records.');
      if (current(pending)) { setPreview(result); setDiagnostics(result); }
    } catch (failure) { failed(failure, pending); }
    finally { finish(pending); }
  }
  async function importFile() {
    if (!canManage || !serverCanManage || !confirmed || !file || !currency || preview?.can_import === false || !preview?.invoices.length || list(preview.errors).length) return;
    const pending = begin('import'); if (!pending) return;
    try {
      const result = await api({ action: 'import', ...file, ...SOURCE, ledger_currency: currency }, pending.controller.signal);
      if (list(result.errors).length) throw Object.assign(new Error('The import returned errors. Refresh invoices before retrying.'), result);
      if (!['inserted', 'updated', 'unchanged'].every(key => Number.isSafeInteger(result[key]) && result[key] >= 0)
        || result.inserted + result.updated + result.unchanged !== preview.invoices.length) throw new Error('The import counts were not confirmed. Refresh invoices before retrying.');
      notifyKtcExpensesChanged(preview.invoices.map(invoice => invoice.invoice_date).filter(Boolean).sort()[0]);
      if (current(pending)) { setImportResult(result); setPreview(null); setDiagnostics(result); setStale(true); setConfirmed(false); }
    } catch (failure) { failed(failure, pending, true); setPreview(null); }
    finally { finish(pending); }
  }
  async function selectInvoice(invoice, included) {
    if (!canManage || !serverCanManage || stale || filtersChanged || invoiceRestriction(invoice)) return;
    const pending = begin(`selection:${invoice.id}`); if (!pending) return;
    try {
      const result = await api({ action: 'selection', id: invoice.id, included, revision: invoice.revision }, pending.controller.signal);
      const saved = result.row || result.invoice || list(result.invoices).find(row => row.id === invoice.id);
      if (!saved || saved.id !== invoice.id || saved.included !== included || !Number.isInteger(saved.revision) || saved.revision <= invoice.revision) throw new Error('The selection save was not confirmed. Refresh invoices before retrying.');
      notifyKtcExpensesChanged(invoice.invoice_date);
      if (current(pending)) { setInvoices(previous => previous.map(row => row.id === saved.id ? { ...row, ...saved } : row)); setDiagnostics(result); }
    } catch (failure) { failed(failure, pending, true); }
    finally { finish(pending); }
  }
  async function loadDetail(invoice) {
    const pending = begin(`detail:${invoice.id}`); if (!pending) return;
    try {
      const result = await api({ action: 'detail', id: invoice.id }, pending.controller.signal);
      if (result.row?.id !== invoice.id || !Array.isArray(result.row.line_items)) throw new Error('Invoice line items could not be loaded.');
      if (current(pending)) setInvoices(previous => previous.map(row => row.id === invoice.id ? { ...row, ...result.row } : row));
    } catch (failure) { failed(failure, pending); }
    finally { finish(pending); }
  }
  function unitsSaved(rows) {
    const ids = new Set(rows.map(row => row.invoice_id));
    setInvoices(previous => previous?.map(invoice => {
      if (!ids.has(invoice.id)) return invoice;
      const { line_items, original_invoice_evidence, ...header } = invoice;
      return header;
    }));
    setUnitRevision(value => value + 1);
    window.dispatchEvent(new Event(NEXTRADE_COST_UNITS_CHANGED));
  }
  const totals = invoiceTotals(invoices || []);
  const journal = [...list(invoices), ...list(preview?.invoices)].some(invoice => /^posted$/i.test(invoice.status || ''));
  return <section className={styles.root} aria-label="Nextrade invoices" hidden={!active} style={!active ? { display: 'none' } : undefined}>
    <header className={styles.header}><div><h3>Nextrade invoices</h3><p>Nextrade LLC / Invoice amounts, not cash receipts</p></div><button type="button" className={styles.button} title="Refresh invoices" disabled={!!busy || !userId || !validDates} onClick={() => load({ ...dates })}><RefreshCw size={16} />Refresh invoices</button></header>
    <div className={styles.filters}><label>From<input type="date" value={dates.from} onChange={event => setDates(previous => ({ ...previous, from: event.target.value }))} /></label><label>To<input type="date" value={dates.to} onChange={event => setDates(previous => ({ ...previous, to: event.target.value }))} /></label>
      <span role="status" aria-live="polite">{busy === 'list' ? 'Loading invoices...' : invoices ? `${invoices.length} invoices loaded` : 'No invoices loaded'}</span></div>
    {!userId && <p role="alert" className={styles.error}>Sign in to load invoices.</p>}
    {!validDates && <p role="alert" className={styles.error}>Enter a valid date range.</p>}
    {diagnostics.policy?.visibility_floor && <p className={styles.warning}>Your permitted accounting history begins {diagnostics.policy.visibility_floor}. Earlier invoices are not shown.</p>}
    {filtersChanged && <p className={styles.warning}>Filters changed. Displayed invoices are from {loadedDates.from} to {loadedDates.to}. Refresh invoices to apply.</p>}
    {stale && <p className={styles.warning}>Refresh invoices before making further selections. Displayed records may be out of date.</p>}
    {error && <p role="alert" className={styles.error}><AlertTriangle size={16} />{error}</p>}
    <Issues {...diagnostics} />
    {userId && <NextradeCostMatchPanel request={matchApi} from={dates.from} to={dates.to} active={active} scopeKey={`${userId}:${canManage}:${unitRevision}`} canManage={canManage} onSaved={() => notifyKtcExpensesChanged(CUTOFF)} />}
    {userId && <NextradeCostMappingPanel request={mappingApi} from={dates.from} to={dates.to} active={active} scopeKey={`${userId}:${canManage}:${unitRevision}`} canManage={canManage && serverCanManage} onSaved={() => notifyKtcExpensesChanged(CUTOFF)} onOpenCostGroup={onOpenCostGroup} />}
    {active && userId && invoices && canManage && serverCanManage && canAmendUnits && !stale && !filtersChanged &&
      <NextradeUnitAmendments key={userId} request={api} disabled={!!busy} onSaved={unitsSaved} />}
    {journal && <p className={styles.warning}>Journal export: invoice dates are journal dates. Full invoice and payment status are unavailable. Only invoice journal entries are shown, not receipts.</p>}
    {canManage && serverCanManage && <section className={styles.importBand} aria-label="Invoice import"><h4>Wave invoice CSV</h4>
      <div className={styles.importControls}><label>CSV file<input type="file" accept=".csv,text/csv" disabled={!!busy} onChange={chooseFile} /></label>
        <label>Export currency<select aria-label="Export currency" value={currency} disabled={!!busy} required onChange={event => { setCurrency(event.target.value); setPreview(null); setConfirmed(false); }}><option value="">Choose currency</option>{['USD', 'CAD', 'EUR'].map(value => <option key={value}>{value}</option>)}</select></label>
        <button type="button" className={styles.button} disabled={!!busy || !file || !currency} onClick={previewFile}><FileText size={16} />{busy === 'preview' ? 'Previewing...' : 'Preview CSV'}</button>
      </div>
      {fileScope && <p className={styles.source}>{file.filename} / {fileScope.format === 'wave_accounting_journal' ? `Invoice journals from ${fileScope.from}: ${fileScope.keptRows} of ${fileScope.inputRows} source rows retained, including balancing rows.` : `CSV: ${fileScope.inputRows} source rows; no journal scoping applied.`}</p>}
      {preview && <><div className={styles.previewHeader}><h4>Import preview / {preview.invoices.length} invoices</h4><button type="button" className={styles.iconButton} title="Close preview" aria-label="Close preview" disabled={!!busy} onClick={() => setPreview(null)}><X size={16} /></button></div>
        {preview.invoices.length ? <InvoiceTable invoices={preview.invoices} preview /> : <p className={styles.empty}>No invoice records found in this file.</p>}
        <label className={styles.confirm}><input type="checkbox" checked={confirmed} disabled={!!busy} onChange={event => setConfirmed(event.target.checked)} />I confirm this file belongs to Nextrade LLC.</label>
        <button type="button" className={styles.primaryButton} disabled={!!busy || !confirmed || preview.can_import === false || !preview.invoices.length || !!list(preview.errors).length} onClick={importFile}><Upload size={16} />{busy === 'import' ? 'Importing...' : 'Import invoices'}</button>
      </>}
      {importResult && <p role="status" className={styles.success}>Import completed. Existing invoice selections are retained. Refresh invoices to load the saved records.{['imported', 'inserted', 'updated', 'unchanged', 'skipped'].filter(key => number(importResult[key]) !== null).map(key => <span key={key}> {key[0].toUpperCase() + key.slice(1)}: {importResult[key]}.</span>)}</p>}
    </section>}
    {!!totals.length && <div className={styles.scroll} tabIndex={0} role="region" aria-label="Invoice totals by currency"><table className={styles.totals}><caption>Invoice totals including tax / loaded invoices{hasMore ? ' only; more invoices available' : ''}</caption><thead><tr><th scope="col">Currency</th><th scope="col">Included</th><th scope="col">Excluded</th><th scope="col">Unselected</th></tr></thead><tbody>{totals.map(group => <tr key={group.currency}><th scope="row">{group.currency}{group.unknown > 0 && <small>{group.unknown} unknown amounts</small>}</th>{['Included', 'Excluded', 'Unselected'].map(choice => <td key={choice}>{money(group[choice] / 100, group.currency)}</td>)}</tr>)}</tbody></table></div>}
    {invoices?.length > 0 && <InvoiceTable invoices={invoices} canManage={canManage && serverCanManage} disabled={!!busy || stale || !!filtersChanged} savingId={busy.startsWith('selection:') ? busy.slice(10) : null} loadingId={busy.startsWith('detail:') ? busy.slice(7) : null} onSelect={selectInvoice} onExpand={loadDetail} />}
    {hasMore && <button type="button" className={styles.button} disabled={!!busy || stale || !!filtersChanged} onClick={() => load(loadedDates, invoices.length)}><ChevronDown size={16} />Load more invoices</button>}
    {invoices?.length === 0 && <p className={styles.empty}>No invoices found for {loadedDates.from} to {loadedDates.to}.</p>}
  </section>;
}
