'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { indexReportSelections, resolveReportSelection, selectionScopeKey } from '../lib/profitability-report-selections';
import styles from './ProfitabilitySalesSelection.module.css';

const list = value => Array.isArray(value) ? value : [];
const currencies = ['USD', 'CAD', 'EUR'];
const selectable = ['DRAFT', 'POSTED', 'SENT', 'VIEWED', 'PAID', 'PARTIAL', 'PARTIALLY_PAID', 'OVERDUE', 'UNPAID', 'OPEN', 'APPROVED'];
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const companyFilter = value => ['KTC', 'NextTrade'].includes(value) ? value : 'all';
const scopeFor = invoice => ({ basis: 'profitability', month: invoice.month, currency: invoice.currency,
  id: invoice.selection_item_key || invoice.id, category: invoice.selection_category_key || 'sales:KTC' });

function money(cents, currency) {
  if (!Number.isSafeInteger(cents)) return 'Not available';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100); }
  catch { return `${(cents / 100).toFixed(2)} ${currency || ''}`; }
}
function statusText(invoice) {
  if (invoice.company === 'KTC') return invoice.source_reason || (invoice.selection_eligible ? 'Recognized sale' : 'Review required');
  if (invoice.invoice_status === 'DRAFT') return 'Draft / provisional';
  if (invoice.invoice_status === 'POSTED') return 'Posted / payment status unavailable';
  return invoice.invoice_status || 'Status unavailable';
}

// Only the imported source identity may be sent to the NextTrade selection API.
export function salesSelectionInvoices(report) {
  const source = list(report?.profitability?.rows);
  const ktcLines = new Map();
  source.filter(line => line.company === 'KTC' && line.sourceType === 'invoice_line' && ['goods_revenue', 'transport_revenue'].includes(line.category)).forEach(line => {
    const key = JSON.stringify([line.invoice_id, line.month, line.currency]);
    if (!ktcLines.has(key)) ktcLines.set(key, []);
    ktcLines.get(key).push(line);
  });
  const ktc = list(report?.profitability?.salesSelectionRows).filter(row => row.company === 'KTC' && row.sourceType === 'invoice_selection')
    .map(row => ({ ...row, key: JSON.stringify(['KTC', row.id, row.month, row.currency]),
      lines: ktcLines.get(JSON.stringify([row.invoice_id, row.month, row.currency])) || [] }));
  const imported = new Map();
  source.filter(row => row.company === 'NextTrade' && row.sourceType === 'nexttrade_invoice_line').forEach((row, index) => {
    const key = row.nextrade_invoice_id || row.source_key || row.id || `unidentified:${index}`;
    const header = { id: row.nextrade_invoice_id || null, company: 'NextTrade', source_key: row.source_key,
      ref: row.ref, who: row.who, date: row.date, month: row.month, currency: row.currency,
      cents: row.invoice_subtotal_cents, tax_cents: row.invoice_tax_cents, total_cents: row.invoice_total_cents,
      invoice_status: row.invoice_status, revision: row.revision, invoice_selected: row.invoice_selected };
    const signature = JSON.stringify(header);
    if (!imported.has(key)) imported.set(key, { ...header, key: JSON.stringify(['NextTrade', key]), lines: [], signature, conflict: false });
    const invoice = imported.get(key);
    if (signature !== invoice.signature) invoice.conflict = true;
    const old = invoice.lines.find(line => row.id && line.id === row.id);
    if (old) {
      if (old.source_line_amount_cents !== row.source_line_amount_cents || old.description !== row.description) invoice.conflict = true;
    } else invoice.lines.push(row);
  });
  return [...ktc, ...imported.values()].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(a.ref || '').localeCompare(String(b.ref || '')));
}

export function salesSelectionRestriction(invoice) {
  if (!validDate(invoice.date) || invoice.month !== invoice.date.slice(0, 7)) return 'Invoice date unavailable';
  if (!currencies.includes(invoice.currency)) return 'Unsupported native currency';
  if (invoice.company === 'KTC') return invoice.selection_eligible === true && invoice.invoice_id
    && invoice.id === `sales:invoice:${invoice.invoice_id}` && scopeFor(invoice).id === invoice.id
    && scopeFor(invoice).category === 'sales:KTC' && selectionScopeKey(scopeFor(invoice)) ? '' : invoice.source_reason || 'Not eligible for report selection';
  if (!invoice.id || !Number.isSafeInteger(invoice.revision) || invoice.revision < 1 || invoice.revision >= 2147483647) return 'Invoice identity or revision unavailable';
  if (invoice.date < '2026-06-01') return 'Before June 1, 2026';
  if (/^(VOID|VOIDED|DELETED|CANCELLED|CANCELED)$/.test(invoice.invoice_status || '')) return 'Void, deleted or cancelled invoice';
  if (!selectable.includes(invoice.invoice_status) || invoice.conflict) return 'Invoice needs review';
  const amounts = invoice.lines.map(row => row.source_line_amount_cents);
  if (![invoice.cents, invoice.tax_cents, invoice.total_cents, ...amounts].every(Number.isSafeInteger)
    || invoice.cents < 0 || invoice.tax_cents < 0 || invoice.total_cents <= 0 || invoice.cents + invoice.tax_cents !== invoice.total_cents
    || !amounts.length || amounts.reduce((sum, amount) => sum + amount, 0) !== invoice.cents
    || invoice.lines.some(row => !Number.isSafeInteger(row.cents))) return 'Invoice amounts require review';
  return '';
}

export default function ProfitabilitySalesSelection(props) {
  if (props.active === false || !props.report) return null;
  const report = props.report;
  const identity = JSON.stringify([props.userId, report.revision, report.generated_at || report.generatedAt,
    report.can_manage_selections === true, report.can_manage_nexttrade_invoices === true]);
  return <SalesSelection key={identity} {...props} />;
}

function SalesSelection({ report, userId, active = true, busy = false, stale = false, externalStale,
  onChanged, onBusyChange, focus, month: initialMonth = '', company: initialCompany = 'all', onOpen, canInvoice = false,
  selectionDocuments, onSavedDocument }) {
  const invoices = useMemo(() => salesSelectionInvoices(report), [report]);
  const [month, setMonth] = useState(focus?.month || initialMonth);
  const [company, setCompany] = useState(companyFilter(focus?.company || initialCompany));
  const [saved, setSaved] = useState(new Map());
  const [savedInvoices, setSavedInvoices] = useState(new Map());
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const preferences = useMemo(() => indexReportSelections([...list(report.selection_preferences),
    ...(selectionDocuments instanceof Map ? [...selectionDocuments.values()] : list(selectionDocuments)), ...saved.values()]),
  [report.selection_preferences, selectionDocuments, saved]);
  const review = useRef(null), operation = useRef(null), mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; operation.current?.release(); };
  }, []);
  useEffect(() => {
    if (!focus) return;
    setMonth(focus.month || ''); setCompany(companyFilter(focus.company));
    review.current?.scrollIntoView({ block: 'start' }); review.current?.focus({ preventScroll: true });
  }, [focus?.token, focus?.month, focus?.company]); // eslint-disable-line react-hooks/exhaustive-deps
  const months = [...new Set(invoices.map(row => row.month).filter(value => /^\d{4}-\d{2}$/.test(value || '')))].sort();
  const hasSaved = saved.size > 0 || savedInvoices.size > 0;
  // Without an explicit external-staleness signal, a stale report is never editable.
  const locked = !active || !userId || busy || !!saving || !!error || externalStale === true
    || (stale && (externalStale !== false || !hasSaved));
  const canManage = invoice => invoice.company === 'NextTrade' ? report.can_manage_nexttrade_invoices === true
    : report.can_manage_selections === true && Array.isArray(report.selection_preferences);
  function selected(invoice) {
    if (invoice.company === 'NextTrade') return (savedInvoices.get(invoice.id) || invoice).invoice_selected === true;
    const scope = scopeFor(invoice);
    return invoice.selection_eligible && preferences.has(selectionScopeKey(scope)) ? resolveReportSelection(preferences, scope).included : invoice.report_selected === true;
  }
  async function save(invoice, included) {
    if (locked || operation.current || !canManage(invoice) || salesSelectionRestriction(invoice)) return;
    const imported = invoice.company === 'NextTrade';
    const scope = scopeFor(invoice), scopeKey = selectionScopeKey(scope);
    const current = savedInvoices.get(invoice.id) || invoice;
    const previous = preferences.get(scopeKey);
    const request = imported ? { action: 'selection', user_id: userId, id: invoice.id, included, revision: current.revision }
      : { action: 'set', user_id: userId, basis: 'profitability', month: invoice.month, currency: invoice.currency,
        kind: 'item', key: scope.id, included, revision: previous?.revision ?? 0 };
    let released = false;
    const pending = { release: () => { if (!released) { released = true; onBusyChange?.(false); } } };
    operation.current = pending; setSaving(invoice.key); setMessage(''); onBusyChange?.(true);
    try {
      const response = await hubFetch(imported ? '/api/accounting/nextrade-invoices' : '/api/accounting/profitability-report-selections', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.ok !== true) throw new Error(typeof body?.error === 'string' ? body.error : `Selection could not be confirmed (HTTP ${response.status}).`);
      const result = body.row;
      if (imported) {
        if (result?.id !== invoice.id || result.included !== included || result.revision !== request.revision + 1) throw new Error('The server did not confirm this invoice selection.');
        if (mounted.current) {
          setSavedInvoices(previousSaved => new Map(previousSaved).set(invoice.id, { invoice_selected: included, revision: result.revision }));
          onSavedDocument?.(null);
        }
      } else {
        const choice = result?.decisions?.items?.[scope.id];
        if (result?.company_id !== 'KTC' || selectionScopeKey(result) !== scopeKey || result.revision !== request.revision + 1
          || choice?.included !== included || choice.revision !== result.revision || !indexReportSelections([result]).has(scopeKey)) throw new Error('The server did not confirm this report selection.');
        if (mounted.current) {
          setSaved(previousSaved => new Map(previousSaved).set(scopeKey, result));
          onSavedDocument?.(result);
        }
      }
      if (mounted.current) setMessage('Selection saved. Report totals await manual refresh.');
    } catch (failure) {
      if (mounted.current) setError(`${failure.message || 'Selection could not be saved.'} Refresh report before retrying.`);
    } finally {
      // A failed/abandoned response may still have committed; always invalidate the snapshot.
      if (operation.current === pending) { operation.current = null; if (mounted.current) setSaving(''); }
      pending.release();
      onChanged?.(invoice.date);
    }
  }
  const visible = invoices.filter(invoice => (!month || invoice.month === month) && (company === 'all' || invoice.company === company));
  return <section ref={review} tabIndex={-1} className={styles.root} aria-label="Sales selection">
    <h3>KTC and NextTrade sales</h3>
    <div className={styles.filters}>
      <label>Company<select aria-label="Sales company" value={company} disabled={!!saving} onChange={event => setCompany(event.target.value)}>
        <option value="all">KTC and NextTrade</option><option value="KTC">KTC</option><option value="NextTrade">NextTrade</option>
      </select></label>
      <label>Invoice month<select aria-label="Sales month" value={month} disabled={!!saving} onChange={event => setMonth(event.target.value)}>
        <option value="">All months</option>{[...new Set([...months, month].filter(Boolean))].sort().map(value => <option key={value}>{value}</option>)}
      </select></label>
    </div>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {(saving || message) && <p role="status" className={styles.note}>{saving ? 'Saving invoice selection...' : message}</p>}
    {(stale || externalStale) && !message && <p className={styles.note}>Report is out of date. Manual refresh required.</p>}
    {!visible.length ? <p className={styles.note}>No invoice records in this report scope.</p> : <div className={styles.scroll} tabIndex={0} role="region" aria-label="Invoice selections"><table className={styles.table}>
      <thead><tr><th scope="col">Report choice</th><th scope="col">Company / invoice</th><th scope="col">Customer</th><th scope="col">Date</th><th scope="col">Amount excl. tax</th><th scope="col">Status / detail</th></tr></thead>
      <tbody>{visible.map(invoice => {
        const restriction = salesSelectionRestriction(invoice);
        const allowed = canManage(invoice);
        const checked = selected(invoice);
        return <tr key={invoice.key}>
          <td><select className={styles.choice} aria-label={`Report choice for ${invoice.company} invoice ${invoice.ref || invoice.id || 'unidentified'}`}
            value={checked ? 'include' : 'exclude'} disabled={locked || !allowed || !!restriction} onChange={event => save(invoice, event.target.value === 'include')}>
            <option value="include">Include</option><option value="exclude">Exclude</option></select>
            <small>{restriction || (!allowed ? 'Read-only' : '')}</small></td>
          <th scope="row"><small>{invoice.company}</small>{invoice.ref || 'Invoice reference unavailable'}
            {invoice.company === 'KTC' && canInvoice && invoice.invoice_id && onOpen && <button type="button" className={styles.sourceButton}
              title="Open KTC invoice" aria-label={`Open KTC invoice ${invoice.ref || invoice.invoice_id}`} onClick={() => onOpen(invoice)}><FileText size={14} />Invoice</button>}</th>
          <td>{invoice.who || 'Customer unavailable'}</td><td>{invoice.date || 'Not available'}</td>
          <td className={styles.amount}>{money(invoice.cents, invoice.currency)}<small>{invoice.currency}</small></td>
          <td>{statusText(invoice)}{invoice.company === 'NextTrade' && report.settings?.currency && invoice.currency !== report.settings.currency && <small>Outside report currency ({report.settings.currency})</small>}
            <details><summary>Line items ({invoice.lines.length})</summary><ul className={styles.lines}>{invoice.lines.map((line, index) => <li key={line.id || index}>
              <span>{line.description || line.product || (line.category === 'transport_revenue' ? 'Shipping charged' : 'Description unavailable')}
                {invoice.company === 'KTC' && <small>{line.category === 'transport_revenue' ? 'Shipping charged' : 'Goods sales'}</small>}</span>
              <span>{money(invoice.company === 'NextTrade' ? line.source_line_amount_cents : line.cents, invoice.currency)}</span>
            </li>)}</ul></details></td>
        </tr>;
      })}</tbody>
    </table></div>}
  </section>;
}
