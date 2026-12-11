'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Camera, Download, FileText, ListTree, RefreshCw, Pencil, X } from 'lucide-react';
import InvoicePeek from './InvoicePeek';
import BillPeek from './BillPeek';
import { hubFetch } from '../lib/hub-fetch';
import { KTC_EXPENSES_CHANGED, NEXTRADE_COST_UNITS_CHANGED, notifyKtcExpensesChanged } from '../lib/expense-report-events';
import { metricDrilldown, categoryTarget, sourceLabel } from '../lib/profitability-cash-drilldown';
import ProfitabilityCategoryEditor from './ProfitabilityCategoryEditor';
import ProfitabilityExpenseSelection, { reviewSourceAmounts, reviewTreatment } from './ProfitabilityExpenseSelection';
import ProfitabilityOrderCosts, { UnreviewedBillCosts } from './ProfitabilityOrderCosts';
import ProfitabilityNexttradeCosts, { FixBox, nexttradeSalesCostFixes } from './ProfitabilityNexttradeCosts';
import ProfitabilitySalesSelection from './ProfitabilitySalesSelection';
import ProfitabilityProfitLadder from './ProfitabilityProfitLadder';
import InboundCostMappingsPanel from './InboundCostMappingsPanel';
import NextradeReportCostsPanel from './NextradeReportCostsPanel';
import ProfitabilityEstimateSnapshotsPanel, { snapshotRecoveryScope, retainSnapshotRecoveryScope } from './ProfitabilityEstimateSnapshotsPanel';
import { ORDER_METRICS } from '../lib/profitability-order-costs';
import styles from './ProfitabilityCashFlowTab.module.css';

const VIEWS = [['profitability', 'Profitability'], ['cash', 'Cash Movement']];
const DEFAULT_OPTIONS = { include_ktc: true, include_nexttrade: false, include_nexttrade_sales: false, exclude_1003: false };
const GROUPS = ['category', 'shipment', 'invoice', 'counterparty', 'account', 'wire'];
const PROFIT_METRICS = [
  ['total_sales_cents', 'Total sales'],
  ['goods_revenue_cents', 'Goods sales'], ['transport_revenue_cents', 'Shipping charged'],
  ['cnf_shipping_cost_cents', 'Shipping cost inside CNF prices'], ['product_net_revenue_cents', 'Products after CNF shipping'],
  ['goods_profit_cents', 'Product profit'], ['transport_profit_cents', 'Transport profit'],
  ['unreviewed_bill_cost_cents', 'Costs awaiting bill review'],
  ['shipment_cost_cents', 'Total order costs'],
  ['shipment_profit_cents', 'Total order profit'], ['operating_expenses_cents', 'KTC operating expenses'],
  ['nexttrade_sales_cents', 'NextTrade sales'], ['nexttrade_expenses_cents', 'NextTrade expenses'],
  ['nexttrade_product_cost_cents', 'Nextrade product cost'], ['nexttrade_order_profit_cents', 'Nextrade order profit'],
  ['operating_result_cents', 'Internal operating result'], ['estimated_cost_cents', 'Estimated costs'],
];
const CASH_METRICS = [
  ['bank_receipts_cents', 'KTC bank receipts'], ['bank_payments_cents', 'KTC bank payments'],
  ['bank_net_cents', 'KTC bank net movement'], ['opening_cash_cents', 'Opening KTC cash'],
  ['closing_cash_cents', 'Closing KTC cash'], ['card_activity_cents', 'Card activity'],
  ['nexttrade_receipts_cents', 'NextTrade receipts'], ['nexttrade_payments_cents', 'NextTrade payments'],
  ['ktc_management_expenses_cents', 'Selected KTC expenses'],
  ['ktc_expense_excluded_cents', 'Report-excluded expenses (adjustment)'],
  ['income_excluded_cents', 'Report-excluded income (adjustment)'],
  ['management_net_cents', 'Filtered management movement'],
];
const PROFIT_SECTIONS = [
  ['Period result', ['total_sales_cents', 'shipment_cost_cents', 'shipment_profit_cents', 'operating_result_cents']],
  ['Sales and transport', ['goods_revenue_cents', 'transport_revenue_cents', 'nexttrade_sales_cents']],
  // Profit ladder (Max 4 Dec): the shipping inside CNF prices is a cost of the goods, not a sale.
  ['Profit and cost review', ['cnf_shipping_cost_cents', 'product_net_revenue_cents', 'goods_profit_cents', 'transport_profit_cents', 'nexttrade_product_cost_cents', 'nexttrade_order_profit_cents', 'estimated_cost_cents', 'unreviewed_bill_cost_cents']],
  ['Operating expenses', ['operating_expenses_cents', 'nexttrade_expenses_cents']],
];
const MONTHLY_SUMMARY = ['total_sales_cents', 'shipment_cost_cents', 'shipment_profit_cents', 'operating_expenses_cents', 'nexttrade_expenses_cents', 'operating_result_cents'];

export function formatCents(value, currency = 'USD') {
  if (value === undefined) return 'Not supplied / restricted';
  if (value === null || typeof value !== 'number' || !Number.isFinite(value)) return 'Not available';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value / 100); }
  catch { return `${(value / 100).toFixed(2)} ${currency}`; }
}

function words(value) { return String(value ?? '').replace(/[_-]/g, ' '); }
function list(value) { return Array.isArray(value) ? value : []; }
// NT cost reminders (Max 4 Dec): every release in a list also names its customer. Sale rows carry the customer
// themselves; bill rows carry the vendor, so their customer comes from the sale rows of the same release (display only).
const SALE_ROW_TYPES = ['invoice_line', 'nexttrade_invoice_line', 'nexttrade_product_cost'];
const releaseParts = value => String(value || '').split(/[,;]+/).map(part => part.trim()).filter(Boolean);
export function releaseCustomerMap(rows) {
  const map = new Map();
  list(rows).forEach(row => {
    if (!SALE_ROW_TYPES.includes(row?.sourceType) || !row.who) return;
    releaseParts(row.release || (row.sourceType === 'invoice_line' ? '' : row.ref)).forEach(release => {
      if (!map.has(release)) map.set(release, new Set());
      map.get(release).add(String(row.who).trim());
    });
  });
  return map;
}
export function releaseCustomerWords(row, releaseCustomers) {
  if (!row?.release) return '';
  if (SALE_ROW_TYPES.includes(row.sourceType)) return row.who ? ' / Customer: ' + row.who : '';
  const names = new Set();
  releaseParts(row.release).forEach(release => (releaseCustomers?.get(release) || []).forEach(name => names.add(name)));
  return names.size ? ' / Customer: ' + [...names].sort().join(', ') : ' / Customer not found for this release';
}
// end release customers

export function coverageEntries(value, prefix = '') {
  if (value === null || typeof value !== 'object') return [[prefix, value === null ? 'Not available' : String(value ?? 'Not supplied')]];
  return Object.entries(value).flatMap(([key, child]) => coverageEntries(child, prefix ? `${prefix} / ${words(key)}` : words(key)));
}

export function groupSourceRows(rows, grouping) {
  const grouped = new Map();
  rows.forEach(row => {
    const key = grouping === 'shipment' ? row.shipment || row.shipment_id || row.release || row.release_number
      : grouping === 'counterparty' ? row.who
      : grouping === 'invoice' ? row.ref || row.invoice_id
      : grouping === 'account' ? row.account_label || row.account_id
      : grouping === 'wire' ? row.wire_id || row.transfer_id
      : row.category;
    const label = key ? grouping === 'category' ? sourceLabel(key) : String(key) : `No ${grouping} supplied`;
    const currency = row.currency || 'Currency not supplied';
    const groupKey = JSON.stringify([label, currency]);
    if (!grouped.has(groupKey)) grouped.set(groupKey, { key: groupKey, label, currency, rows: [] });
    grouped.get(groupKey).rows.push(row);
  });
  return [...grouped.values()].map(group => {
    if (!['invoice', 'shipment'].includes(grouping)) return group;
    const invoices = group.rows.filter(row => ['invoice_line', 'nexttrade_invoice_line'].includes(row.sourceType));
    if (!invoices.length) return group;
    const customers = [...new Set(invoices.map(row => row.who?.trim()).filter(Boolean))];
    return { ...group, label: `${group.label} / ${customers.join(', ') || 'Customer unavailable'}` };
  });
}

export function displaySourceGroups(section, view, grouping) {
  if (view !== 'cash' || grouping !== 'category' || !Array.isArray(section?.groups)) return groupSourceRows(list(section?.rows), grouping);
  // The engine substitutes valid explanations for bank parents; never sum both here.
  const included = section.groups.map(group => ({ ...group, label: sourceLabel(group.label), rows: list(group.rows) }));
  const excluded = groupSourceRows(list(section.rows).filter(row => row.included !== true), grouping)
    .map(group => ({ ...group, key: `excluded:${group.key}`, label: `Excluded / ${group.label}` }));
  return [...included, ...excluded];
}

function MetricValue({ totals, metric, currency }) {
  const known = totals?.[`known_${metric}`];
  const ntMetricsMissing = Number.isSafeInteger(totals?.nexttrade_sales_cents) && totals.nexttrade_sales_cents !== 0
    && (totals.nexttrade_product_cost_cents === undefined || totals.nexttrade_order_profit_cents === undefined);
  const ntCostGap = ntMetricsMissing || totals?.nexttrade_product_cost_cents === null && Number.isSafeInteger(totals?.known_nexttrade_product_cost_cents);
  const dependsOnNtCost = ['nexttrade_order_profit_cents', 'shipment_profit_cents', 'nexttrade_product_cost_cents', 'shipment_cost_cents', 'operating_result_cents'].includes(metric);
  // Older report contracts supplied KTC-only totals alongside combined sales.
  // Missing NT cost metrics cannot certify those totals as combined results.
  const value = ntCostGap && dependsOnNtCost ? null : totals?.[metric];
  return <><span>{formatCents(value, currency)}</span>{value == null && typeof known === 'number' && !(metric === 'nexttrade_order_profit_cents' && ntCostGap) && <small>Known subtotal: {formatCents(known, currency)}</small>}{metric === 'total_sales_cents' && <small>Included Nextrade sales: {formatCents(totals?.nexttrade_sales_cents, currency)}</small>}{metric === 'shipment_profit_cents' && <small>Included Nextrade profit: {formatCents(ntMetricsMissing ? null : totals?.nexttrade_order_profit_cents, currency)}</small>}{metric === 'shipment_cost_cents' && <small>Included Nextrade product cost: {formatCents(ntMetricsMissing ? null : totals?.nexttrade_product_cost_cents, currency)}</small>}{ntCostGap && dependsOnNtCost && <><small>Nextrade sales included: {formatCents(totals.nexttrade_sales_cents, currency)}</small><small>Known Nextrade product costs: {formatCents(totals.known_nexttrade_product_cost_cents ?? null, currency)}</small>{ntMetricsMissing && <small>Nextrade cost totals were not supplied by this report.</small>}<small>Cost gap: incomplete evidence; total profit unavailable.</small></>}{metric === 'shipment_cost_cents' && typeof totals?.confirmed_cost_cents === 'number' && <small>Confirmed: {formatCents(totals.confirmed_cost_cents, currency)}</small>}</>;
}

function Disclosure({ title, children }) {
  const [open, setOpen] = useState(false);
  return <details className={styles.details} onToggle={event => setOpen(event.currentTarget.open)}><summary>{title}</summary>{open && children}</details>;
}

function SourceRows({ rows, onOpen, onOpenWire, canInvoice, canBill, context, includeKtc, onEditCategory, getCategoryTarget, getMappingNotice, categoryNeedsRefresh, disabled, selectionControl, reviewKind = 'expense', expenseEvidence, releaseCustomers }) {
  if (!rows.length) return <p className={styles.empty}>No source rows returned for this scope.</p>;
  const reviewing = !!selectionControl || !!expenseEvidence || context === 'profitability' && rows.every(row => ['vendor_bill', 'bank_expense', 'nexttrade_expense', 'rtm_fee_expense'].includes(row.sourceType));
  return <div className={styles.scroll} tabIndex={0} role="region" aria-label="Source records"><table className={styles.table}>
    <thead><tr><th scope="col">{selectionControl ? 'Include / date' : 'Date / owner'}</th><th scope="col">Source / invoice line</th><th scope="col">Reporting category / counterparty</th><th scope="col">{expenseEvidence ? 'How the report uses it' : 'Treatment at last refresh'}</th>{reviewing && <th scope="col">Original source amount</th>}<th scope="col">{expenseEvidence ? selectionControl ? 'Counted in expenses' : 'Additional expense' : reviewing ? 'Counted in loaded report' : context === 'unknown' ? 'Source amount' : rows.some(row => Object.hasOwn(row, 'contribution_cents')) ? 'Contribution to total' : 'Amount'}</th><th scope="col">Signed source amount</th></tr></thead>
    <tbody>{rows.map((row, index) => <tr key={`${row.id || row.sourceId || 'row'}-${index}`}>
      <td>{selectionControl?.(row)}{row.date || 'Not supplied'}
        {row.sourceType === 'rtm_payment_explanation' || ['wire_allocation', 'wire_approved_bill'].includes(row.sourceType) ? <small>KTC funding date</small>
          : row.date_basis === 'service_date' ? <small>Service / expense date</small>
            : row.date_basis === 'bill_date_fallback' ? <small>Bill date</small> : null}
        <small>{row.company || 'Owner not supplied'}</small>{row.review_note && <small>{row.review_note}</small>}</td>
      <td><strong>{row.ref || row.label || row.sourceId || 'Source record'}</strong>{['invoice_line', 'nexttrade_invoice_line'].includes(row.sourceType) && <><small>{row.who || 'Customer unavailable'}</small><p className={styles.lineDescription}>{row.description || row.product || 'Invoice-line description not supplied'}</p></>}<small>{sourceLabel(row.category)} / {sourceLabel(row.sourceType)}</small>
        {row.source_file && <small>Export: {row.source_file}</small>}
        {row.sourceType === 'vendor_bill' && row.description && <small>{row.description}</small>}
        {Number.isSafeInteger(row.bill_total_cents) && <small>Full bill {formatCents(row.bill_total_cents, row.currency)}
          {Number.isSafeInteger(row.bill_remainder_cents) && <> · Other bill costs {formatCents(row.bill_remainder_cents, row.currency)}</>}
          {Number.isSafeInteger(row.itemized_professional_fee_cents) && <> · Itemized inspection fee {formatCents(row.itemized_professional_fee_cents, row.currency)}</>}
        </small>}
        {row.release && <small>Release / order: {row.release}{releaseCustomerWords(row, releaseCustomers)}</small>}
        {row.request_label && <small>{row.request_label}{row.approved_at ? ' · second signature ' + row.approved_at.slice(0, 10) : ''}</small>}
        {(row.bill_date || row.date_basis === 'service_date' && row.source_date && row.source_date !== row.date) && <small>Bill dated {row.bill_date || row.source_date}</small>}
        {row.paid_date && <small>Recorded payment date {row.paid_date}</small>}
        {row.source_treatment_reason && <small>{row.source_treatment_reason}</small>}
        {row.release_scope_note && <small>{row.release_scope_note}</small>}
        {Number.isSafeInteger(row.release_scope_excluded_cents) && <small>1003 portion excluded: {formatCents(row.release_scope_excluded_cents, row.currency)}</small>}
        {row.currency === 'USD' && row.status !== 'restricted' && <div className={styles.sourceLinks}>
          {row.invoice_id && canInvoice && <button type="button" className={styles.sourceButton} title="Open invoice" onClick={() => onOpen(row)}><FileText size={14} />Invoice</button>}
          {canBill && [...new Set([row.bill_id, ...list(row.bill_ids)].filter(Boolean))].map((billId, billIndex, bills) => <button key={billId} type="button" className={styles.sourceButton} title={`Open bill evidence: ${billId}`} onClick={() => onOpen({ ...row, invoice_id: null, bill_id: billId, ref: row.invoice_id ? row.bill_number || '' : row.ref })}><FileText size={14} />{bills.length > 1 ? `Bill ${billIndex + 1}` : 'Bill'}</button>)}
          {context === 'profitability' && row.wire_id && onOpenWire && <button type="button" className={styles.sourceButton} onClick={() => onOpenWire(row.wire_id)}><FileText size={14} />RTM wire</button>}
        </div>}
        <details className={styles.recordIds}><summary>Source details{row.order_cost_references?.length ? ` · ${row.order_cost_references.length} order-cost references` : ''}</summary><small>{sourceLabel(row.sourceType)} / {row.sourceId || row.id || 'Source identity not supplied'}</small>{row.line_id && <small>Line: {row.line_id}</small>}{row.bank_id && <small>Bank record: {row.bank_id}</small>}{row.source_transaction_id && <small>Books transaction: {row.source_transaction_id}</small>}{list(row.order_cost_references).map((reference, index) => <small key={index}>{[reference.invoice, reference.release, reference.customer].filter(Boolean).join(' / ')}{Number.isSafeInteger(reference.allocated_cents) && ` / Allocated: ${formatCents(reference.allocated_cents, row.currency)}`}{reference.estimated_pool ? ' / Estimate pool' : ''}</small>)}</details>
        {row.status !== 'restricted' && row.bill_id && list(row.cost_coverage).some(entry => entry.bill_id === row.bill_id) && <details className={styles.recordIds}>
          <summary>Represented cost evidence</summary>
          <small>Source cost portions, not additional deductions from this wire.</small>
          {list(row.cost_coverage).filter(entry => entry.bill_id === row.bill_id).map((entry, index) => <div key={`${entry.id}-${index}`}>
            <small>{entry.component ? sourceLabel(entry.component) : 'Represented cost'} / {entry.ref || 'Reference not supplied'}{entry.who && ` (${entry.who})`}{entry.release && ` / Release ${entry.release}`}: {formatCents(entry.represented_cents, row.currency)}
              {entry.date && ` / ${entry.date}`}{entry.outside_period && ' / Outside this period'}{entry.report_excluded && ' / Excluded by saved report selection'}
            </small>
            {entry.invoice_id && canInvoice && row.currency === 'USD' && <button type="button" className={styles.sourceButton} title={`Open invoice evidence: ${entry.ref || 'Invoice'}`}
              onClick={() => onOpen({ invoice_id: entry.invoice_id, ref: entry.ref, who: entry.who, currency: row.currency })}><FileText size={14} />Invoice{entry.ref ? ` ${entry.ref}` : ''}</button>}
            <details className={styles.recordIds}><summary>Source details</summary>
              <small>Component: {entry.component_id || 'Not supplied'}</small><small>Source identity: {entry.id || 'Not supplied'}</small>
            </details>
          </div>)}
        </details>}
      </td>
      <td>{sourceLabel(row.category || 'Uncategorized')}{(row.source_category || row.original_category) && <small>Original: {sourceLabel(row.source_category || row.original_category)}</small>}{row.hub_category && <small>Hub: {sourceLabel(row.hub_category)}</small>}<small>{row.who || ''}</small>{row.account_id && <small>Account: {row.account_label || row.account_id}</small>}
        {getMappingNotice?.(row) && <small>{getMappingNotice(row)}</small>}
        {getCategoryTarget?.(row) && <button type="button" disabled={disabled} className={styles.sourceButton} onClick={() => onEditCategory(row)}><Pencil size={14} />{categoryNeedsRefresh ? 'Refresh to edit category' : getCategoryTarget(row).kind === 'nexttrade_mapping' ? 'Set KTC category mapping' : 'Edit category'}</button>}
        {row.split_category && <small>Split category is maintained in NextTrade books.</small>}
      </td>
      <td>{reviewing ? row.sourceType === 'rtm_payment_explanation' ? 'Wire reconciliation; not an additional expense' : reviewTreatment(row) : context === 'unknown' ? 'Incomplete evidence; outside known subtotal' : context === 'wire' || context === 'split' ? 'Explanation only' : context === 'card' ? 'Card activity; not bank movement' : context === 'cash' && row.company === 'KTC' && row.included && !includeKtc ? 'KTC bank movement; excluded from management' : row.presentation_only ? 'Category explanation; same bank movement' : row.included === true ? 'Included' : row.included === false ? 'Excluded' : 'Inclusion not supplied'}{Number.isSafeInteger(row.rtm_covered_fee_cents)
        ? <small>{formatCents(row.rtm_covered_fee_cents, row.currency)} within the {formatCents(row.bill_total_cents ?? row.original_expense_cents, row.currency)} bill</small>
        : row.included === false && ['vendor_bill', 'bank_expense', 'nexttrade_expense'].includes(row.sourceType) && <small>Added to operating expenses here: {formatCents(0, row.currency)}</small>}
        {row.status !== 'rtm_funded_bill' && <small>{context === 'wire' && row.sourceType === 'wire_remainder' ? 'Unallocated cash; not the provisional fee total' : words(row.status)}</small>}
        {row.status !== 'restricted' && row.bill_id && (Object.hasOwn(row, 'cost_overlap_cents') || Object.hasOwn(row, 'cost_coverage_status')) && <>
          <small>Cost coverage: {row.cost_coverage_status ? words(row.cost_coverage_status) : 'Not supplied / restricted'}</small>
          <small>Validation: {row.reduces_professional_fees === true ? 'active, validated, undisputed bill link' : row.reduces_professional_fees === false ? 'no eligible validated bill link' : 'Not supplied / restricted'}</small>
          {row.bill_validation_status && row.bill_validation_status !== 'validated' && <small>Unvalidated - blocked for new payable wires.</small>}
          {row.sourceType === 'wire_approved_bill' || row.status === 'approved_payment_pending' ? <small>Two signatures; payment pending. Signatures do not prove bank settlement.</small>
            : row.sourceType === 'wire_allocation' && <small>Posted payment allocation; bank settlement is separate evidence.</small>}
        </>}
        <small>{row.reason}</small>{row.source_reason && row.source_reason !== row.reason && <small>Source treatment: {row.source_reason}</small>}{expenseEvidence && <>{row.nexttrade_bill_copy && <small>KTC copy of a NextTrade expense</small>}{expenseEvidence(row).map((reason, index) => <small key={index}>{reason}</small>)}</>}</td>
      {reviewing && <td className={styles.numeric}>{formatCents(reviewSourceAmounts(row, context, reviewKind).original, row.currency)}{Object.hasOwn(row, 'ktc_covered_cents') && row.ktc_covered_cents !== 0 && <small>KTC-covered portion: {formatCents(row.ktc_covered_cents, row.currency)}</small>}{Object.hasOwn(row, 'nexttrade_product_cost_consumed_cents') && row.nexttrade_product_cost_consumed_cents !== 0 && <small>Allocated to product costs: {formatCents(row.nexttrade_product_cost_consumed_cents, row.currency)}</small>}</td>}
      <td className={styles.numeric}>{formatCents(reviewing ? reviewSourceAmounts(row, context, reviewKind).counted : context !== 'unknown' && Object.hasOwn(row, 'contribution_cents') ? row.contribution_cents : row.cents, row.currency)}<small>{row.currency || 'Currency not supplied'}</small>{typeof row.estimate_before_bill_cents === 'number' && <small>Before bill: {formatCents(row.estimate_before_bill_cents, row.currency)}<br />Difference: {formatCents(row.bill_variance_cents, row.currency)}</small>}
        {row.status !== 'restricted' && row.bill_id && (Object.hasOwn(row, 'cost_overlap_cents') || Object.hasOwn(row, 'cost_coverage_status')) && <>
          <small>Represented cost within funding: {formatCents(row.cost_overlap_cents, row.currency)}</small>
          <small>Pending-validation deduction: {formatCents(row.provisional_overlap_reduction_cents, row.currency)}</small>
          <small>Validated deduction: {formatCents(row.validated_fee_reduction_cents, row.currency)}</small>
          <small>Funding not represented by costs: {formatCents(row.funding_not_represented_cents, row.currency)}</small>
          {row.inventory_funding_cents !== undefined && <small>Goods funding outside sold costs: {formatCents(row.inventory_funding_cents, row.currency)} (not an expense or fee)</small>}
          {list(row.inventory_funding_sources).map(source => <small key={source.id}>{source.status === 'goods_classification_review'
            ? 'Goods-only bill classification; physical stock still needs reconciliation.'
            : `Remaining source purchase cost: ${formatCents(source.remaining_cents, row.currency)}${source.source_quantity ? ` from ${source.source_quantity} ${source.unit || ''} purchased` : ''}.`}</small>)}
          {row.funding_unexplained_cents !== undefined && <small>Linked funding still unexplained: {formatCents(row.funding_unexplained_cents, row.currency)}</small>}
          <small>Bill unfunded portion: {formatCents(row.bill_unfunded_cents, row.currency)}</small>
        </>}
      </td>
      <td className={styles.numeric}>{formatCents(row.signed_cents, row.currency)}</td>
    </tr>)}</tbody>
  </table></div>;
}

function WireReconciliation({ wireGroups, sourceProps }) {
  return <section className={styles.band} aria-label="Wire allocations"><h3>RTM and wire reconciliation</h3>
    <p className={styles.meta}>Historical funding, cost coverage and bill validation are separate. Unvalidated bills cannot be selected for a new wire. Identified goods funding outside sold costs is not an expense or fee; neither coverage nor signatures proves bank settlement.</p>
    {list(wireGroups).map(wire => {
      const hasFeeBreakdown = wire.provisional_fee_cents !== undefined || wire.validated_fee_reduction_cents !== undefined || wire.provisional_overlap_reduction_cents !== undefined;
      return <details className={styles.details} key={wire.id} id={`profitability-wire-${wire.id}`}><summary>{wire.party || 'Wire'} / {wire.date}<span>Original {formatCents(wire.sent_cents, wire.currency)}</span>
          {/* Max 4 Dec: show what is still left to allocate on the top line (same unallocated amount as the "Unallocated RTM cash" row). */}
          <span>{wire.uncategorized_cents === null || wire.uncategorized_cents === undefined ? 'Remaining to allocate: not confirmed' : `Remaining to allocate ${formatCents(wire.uncategorized_cents, wire.currency)}`}</span></summary>
        <dl className={styles.wireTotals}>
          <div><dt>Original KTC transfer</dt><dd>{formatCents(wire.sent_cents, wire.currency)}</dd></div>
          {hasFeeBreakdown && <>
            <div><dt>Represented cost within funding</dt><dd>{formatCents(wire.cost_overlap_cents, wire.currency)}<small>Already reflected in the deductions below; not an extra deduction.</small></dd></div>
            <div><dt>Deduction for bills awaiting validation</dt><dd>{formatCents(wire.provisional_overlap_reduction_cents, wire.currency)}</dd></div>
            <div><dt>Reduction from validated linked bills</dt><dd>{formatCents(wire.validated_fee_reduction_cents, wire.currency)}</dd></div>
            {wire.inventory_funding_cents !== undefined && <div><dt>Goods funding outside sold costs</dt><dd>{formatCents(wire.inventory_funding_cents, wire.currency)}<small>Not order cost, operating expense or Professional Fees.</small></dd></div>}
          </>}
          <div><dt>Recorded fee</dt><dd>{formatCents(wire.fee_cents, wire.currency)}</dd></div>
          {wire.refunded_cents !== undefined && <div><dt>Returned funding</dt><dd>{formatCents(wire.refunded_cents, wire.currency)}</dd></div>}
          <div><dt>{hasFeeBreakdown ? 'Remaining provisional Professional Fees' : 'Uncategorized funding'}</dt><dd>{formatCents(hasFeeBreakdown ? wire.provisional_fee_cents : wire.uncategorized_cents, wire.currency)}</dd></div>
          <div><dt>Posted bill payments</dt><dd>{formatCents(wire.allocated_cents, wire.currency)}</dd></div>
          {wire.approved_pending_cents !== undefined && <div><dt>Two signatures, payment pending</dt><dd>{formatCents(wire.approved_pending_cents, wire.currency)}</dd></div>}
          {wire.funding_balance_cents !== undefined && <div><dt>Funding difference after payments, approvals, fees and returns</dt><dd>{formatCents(wire.funding_balance_cents, wire.currency)}<small>Cash allocation difference, not the remaining provisional fee.</small>{wire.valid === false && <small>Unreconciled allocation evidence.</small>}</dd></div>}
        </dl>
        {(wire.valid === false || wire.provisional_fee_cents === null) && <p className={styles.notice}>Incomplete or conflicting allocation evidence. Remaining fees are not confirmed; known amounts are not proof of reconciliation.</p>}
        <details className={styles.recordIds}>
          <summary>How these amounts were calculated</summary>
          <small>KTC bank transaction ID {wire.id}</small>
          <small>Posted bill payments and signature-approved funding describe payment allocations, not additional expenses or proof of bank settlement. Bill validation is a separate status.</small>
          {hasFeeBreakdown && <small>Remaining provisional Professional Fees equal original funding less the pending-validation deduction, validated reduction, identified goods funding outside sold costs, recorded fees and returned funding. Represented cost is already included in those reductions. Funding is allocated by bank posting date, with source identity breaking same-day ties. Missing amounts are not inferred.</small>}
          <small>Each linked bill shows its own funding portion, represented cost and unfunded bill portion. The full bill and its cost evidence are not additional wire deductions.</small>
        </details>
        <SourceRows rows={list(wire.rows)} {...sourceProps} context="wire" />
      </details>;
    })}
    {!list(wireGroups).length && <p className={styles.empty}>No wire explanations returned.</p>}
  </section>;
}

function Coverage({ coverage }) {
  const accounts = list(coverage?.byAccount);
  const months = list(coverage?.byAccountMonth);
  const verified = months.filter(month => month.status === 'RECONCILED').length;
  const missing = months.filter(month => month.availability === 'NO_SUPPLIED_ACTIVITY').length;
  const currencies = [...new Set(accounts.map(account => account.currency || 'Unknown'))].join(', ');
  function status(value) { return value === 'RECONCILED' ? 'Verified' : value === 'NOT_VERIFIED' ? 'Not verified' : 'Not supplied'; }
  function reason(value) { return words(value).toLowerCase().replace(/^./, letter => letter.toUpperCase()); }
  function amount(value, currency) {
    if (typeof value !== 'number' || !currency) return 'Not available';
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value); }
    catch { return `${value} ${currency}`; }
  }
  return <>
    <dl className={styles.coverageMeta}>
      <div><dt>Accounts in scope</dt><dd>{accounts.length}</dd></div>
      <div><dt>Account periods verified</dt><dd>{verified} / {months.length}</dd></div>
      <div><dt>Periods without supplied activity</dt><dd>{missing}</dd></div>
      <div><dt>Native currencies</dt><dd>{currencies || 'Not supplied'}</dd></div>
    </dl>
    <p className={styles.meta}>{coverage?.status === 'RECONCILED' ? 'Supplied account-period cash evidence verified; company-wide completeness is not established.' : 'Account coverage is not independently verified. No supplied activity does not establish a zero balance.'}</p>
    {accounts.map(account => <details className={styles.details} key={`${account.accountId}-${account.currency}`}>
      <summary>{account.accountName || account.accountId}<span>{account.currency || 'Currency unknown'} / {status(account.status)} / {account.count} records</span></summary>
      <p className={styles.meta}>Account: {account.accountId} / {account.accountType || 'Type not supplied'} / {account.active === false ? 'Inactive historical account' : account.active === true ? 'Active account' : 'Account activity status not supplied'}</p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={`${account.accountName || account.accountId} monthly coverage`}><table className={styles.table}>
        <thead><tr><th scope="col">Month</th><th scope="col">Coverage</th><th scope="col">Records</th><th scope="col">Credits</th><th scope="col">Debits</th><th scope="col">Original / Hub categories</th><th scope="col">Evidence / exceptions</th></tr></thead>
        <tbody>{months.filter(month => month.accountId === account.accountId && month.currency === account.currency).map(month => <tr key={month.month}>
          <th scope="row">{month.month}<small>{month.from} to {month.to}</small></th>
          <td>{status(month.status)}<small>{month.availability === 'NO_SUPPLIED_ACTIVITY' ? 'No supplied activity' : month.availability === 'VERIFIED_NO_ACTIVITY' ? 'Verified no activity' : month.availability === 'ACTIVITY_PRESENT' ? 'Activity present' : 'Availability not supplied'}</small></td>
          <td>{month.count}<small>Pending: {month.pendingCount ?? 'Not supplied'}</small><small>Unlinked: {month.matches?.unlinked ?? 'Not supplied'}</small></td>
          <td className={styles.numeric}>{amount(month.credits, month.currency)}</td><td className={styles.numeric}>{amount(month.debits, month.currency)}</td>
          <td>Original unknown: {month.originalCategory?.unknown ?? 'Not supplied'}<small>Original uncategorized: {month.originalCategory?.uncategorized ?? 'Not supplied'}</small><small>Hub unknown: {month.hubCategory?.unknown ?? 'Not supplied'}</small></td>
          <td>{list(month.verification?.reasons).map(code => <small key={code}>{reason(code)}</small>)}<small>{month.verification?.sourceId || 'Independent source not supplied'}</small><small>Missing posting date: {month.fallbackDateCount ?? 'Not supplied'} / Invalid: {month.invalidCount ?? 'Not supplied'}</small></td>
        </tr>)}</tbody>
      </table></div>
      <dl className={styles.coverageMeta}>
        <div><dt>Activity dates</dt><dd>{account.firstDate || 'Not supplied'} to {account.lastDate || 'Not supplied'}</dd></div>
        <div><dt>Linked records</dt><dd>{account.matches?.linked ?? 'Not supplied'}</dd></div>
        <div><dt>Duplicates excluded</dt><dd>{account.duplicateCount ?? 'Not supplied'}</dd></div>
        <div><dt>Conflicting records</dt><dd>{account.conflictCount ?? 'Not supplied'}</dd></div>
      </dl>
    </details>)}
    {!accounts.length && <p className={styles.empty}>No account coverage register returned.</p>}
  </>;
}

export function reportCsv(report, view, settings, grouping, successfulAt, error) {
  const output = [];
  const meta = (section, field, value) => output.push({ section, field, value });
  const source = (section, row) => output.push({ section, ...Object.fromEntries([
    'id', 'sourceId', 'sourceType', 'date', 'month', 'currency', 'company', 'category', 'source_category', 'original_category',
    'hub_category', 'classification', 'company_category', 'category_verified', 'presentation_only', 'label', 'description',
    'product', 'line_id', 'cents', 'signed_cents', 'included', 'status', 'reason', 'invoice_id', 'bill_id', 'account_id',
    'bank_id', 'wire_id', 'transfer_id', 'release', 'shipment_id', 'who', 'ref', 'request_label', 'approved_at', 'paid_date', 'bill_date', 'date_basis', 'source_date',
    'nextrade_category_label', 'ktc_mapped_category',
    'release_scope_excluded', 'release_scope_original_cents', 'release_scope_excluded_cents', 'release_scope_note',
  ].map(key => [key, row[key] === null ? 'Not available' : row[key]])) });
  Object.entries({ ...settings, view, grouping, revision: report.revision, generated_at: report.generated_at || report.generatedAt, last_successful: successfulAt, stale_error: error || '', status: report.status, basis: report[view]?.basis }).forEach(([key, value]) => meta('settings', key, value));
  coverageEntries(report.scope || {}).forEach(([key, value]) => meta('scope', key, value));
  coverageEntries(report.refresh || {}).forEach(([key, value]) => meta('refresh', key, value));
  Object.entries(report[view]?.totals || {}).forEach(([key, value]) => meta('totals', key, value === null ? 'Not available' : value));
  list(report.monthly).forEach(month => Object.entries(month[view] || {}).forEach(([key, value]) => meta(`month ${month.month}`, key, value === null ? 'Not available' : value)));
  if (view === 'profitability') list(report.vendorBills).forEach(row => {
    const section = `KTC vendor bills ${row.month}`;
    meta(section, 'bill_count', row.count);
    meta(section, 'missing_amount_or_currency_count', row.missing);
    Object.entries(row.amounts).forEach(([currency, amount]) => meta(section, `billed_cents_${currency}`, amount));
  });
  list(report[view]?.rows).forEach(row => source('source', row));
  if (view === 'cash') {
    if (grouping === 'category') list(report.cash?.groups).forEach(group => list(group.rows).forEach(row => source('category_presentation_not_additional_movement', row)));
    list(report.cash?.cardRows).forEach(row => source('card_activity_not_additional_bank_payment', row));
    list(report.cash?.wireGroups).forEach(wire => {
      Object.entries(wire).filter(([key]) => key !== 'rows').forEach(([key, value]) => meta(`wire_explanation ${wire.id}`, key, value));
      list(wire.rows).forEach(row => source(`wire_detail_not_additional_payment ${wire.id}`, row));
    });
    list(report.cash?.splitGroups).forEach(split => {
      Object.entries(split).filter(([key]) => key !== 'rows').forEach(([key, value]) => meta(`split_explanation ${split.id}`, key, value));
      list(split.rows).forEach(row => source(`split_detail_not_additional_payment ${split.id}`, row));
    });
  }
  list(report.warnings).forEach(warning => meta('warning', warning.code, [warning.message, warning.sourceId, warning.month].filter(Boolean).join(' | ')));
  coverageEntries(report.coverage || {}).forEach(([key, value]) => meta('coverage', key, value));
  const columns = [...new Set(output.flatMap(row => Object.keys(row)))];
  return [columns.map(csvCell).join(','), ...output.map(row => columns.map(key => csvCell(row[key])).join(','))].join('\r\n');
}

function localDate(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function periodDates(period, anchor) {
  const date = new Date(`${anchor}T12:00:00`);
  const year = date.getFullYear();
  const month = date.getMonth();
  const start = period === 'year' ? 0 : period === 'quarter' ? Math.floor(month / 3) * 3 : month;
  const length = period === 'year' ? 12 : period === 'quarter' ? 3 : 1;
  return { date_from: localDate(new Date(year, start, 1)), date_to: localDate(new Date(year, start + length, 0)) };
}

export function csvCell(value) {
  let text = value == null ? '' : String(value);
  // Quote escaping alone does not stop spreadsheet formula execution.
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function dateLabel(value) {
  if (!value) return 'Not available';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

// isActive is required when the host keeps an inactive tab mounted.
// Profitability merge (4 Dec 2026, Max: "The counterparty, the wire, the account. What is this?") — plain names for the row grouping,
// used only when the merged screen asks for them (plainGroupNames). Bank account and Wire payment are offered on Cash only, where rows have them.
export const PLAIN_GROUP_NAMES = { category: 'Type of cost', shipment: 'Release / container', invoice: 'Invoice', counterparty: 'Customer or vendor', account: 'Bank account', wire: 'Wire payment' };
export function groupChoices(view, plain) { return plain && view !== 'cash' ? GROUPS.filter(key => key !== 'account' && key !== 'wire') : GROUPS; }

export default function ProfitabilityCashFlowTab({ userProfile, modulePerms = {}, isSuperAdmin = false, active = true, isActive = active, onOpenBill, onOpenCostGroup, view: viewProp, onViewChange, hideViewTabs = false, plainGroupNames = false, sharedDates, refreshSignal = 0, exportSignal = 0, hideTitle = false, hideDateControls = false, onReport, exclude1003 }) {
  const id = useId();
  // Profitability merge: the merged screen may drive the view (viewProp) and hide the tab strip; without those props, as before.
  const [view, setViewRaw] = useState(viewProp || 'profitability');
  const setView = next => { setViewRaw(next); if (onViewChange) onViewChange(next); };
  useEffect(() => { if (viewProp && viewProp !== view) setViewRaw(viewProp); }, [viewProp]); // eslint-disable-line react-hooks/exhaustive-deps
  const [period, setPeriod] = useState('month');
  const [dates, setDates] = useState(() => periodDates('month', localDate(new Date())));
  const [preferences, setPreferences] = useState(() => ({ profitability: { ...DEFAULT_OPTIONS }, cash: { ...DEFAULT_OPTIONS } }));
  const [grouping, setGrouping] = useState('category');
  const groupKeys = groupChoices(view, plainGroupNames);
  const groupName = key => (plainGroupNames ? PLAIN_GROUP_NAMES[key] : null) || key[0].toUpperCase() + key.slice(1);
  useEffect(() => { if (!groupKeys.includes(grouping)) setGrouping('category'); }, [view, plainGroupNames]); // eslint-disable-line react-hooks/exhaustive-deps
  const [currency, setCurrency] = useState('USD');
  const [refresh, setRefresh] = useState(0);
  const lastManualRefresh = useRef(0);
  const [results, setResults] = useState({});
  const [peek, setPeek] = useState(null);
  const [sourceChangedSinceLoad, setSourceChanged] = useState(false);
  const [selection, setSelection] = useState(null);
  const [inboundMappingsOpen, setInboundMappingsOpen] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsVisited, setSnapshotsVisited] = useState(false);
  const [nextradeCostsOpen, setNextradeCostsOpen] = useState(false);
  const [expenseFocus, setExpenseFocus] = useState(null);
  const [salesFocus, setSalesFocus] = useState(null);
  const [salesVisited, setSalesVisited] = useState(false);
  const [incomeFocus, setIncomeFocus] = useState(null);
  const [selectionEdits, setSelectionEdits] = useState(null);
  const [expandedMonths, setExpandedMonths] = useState(false);
  const [editing, setEditing] = useState(null);
  const [pendingCategoryEdit, setPendingCategoryEdit] = useState(null);
  const [categoryMessage, setCategoryMessage] = useState('');
  const [categoryRevision, setCategoryRevision] = useState(0);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [selectionExternalStale, setSelectionExternalStale] = useState(false);
  const ownSelectionEvent = useRef(false);
  const detailRef = useRef(null);
  const salesDisclosure = useRef(null);
  const dialog = useRef(null);
  const inboundTrigger = useRef(null);
  const snapshotsTrigger = useRef(null);
  const generation = useRef(0);
  const sourceRevision = useRef(0);
  const categorySourceRevision = useRef(0);
  const options = preferences[view];
  const userId = userProfile?.id;
  const accessKey = JSON.stringify([userId, userProfile?.role, isSuperAdmin, Object.keys(modulePerms).sort().map(key => [key, modulePerms[key]])]);
  const validDates = /^\d{4}-\d{2}-\d{2}$/.test(dates.date_from) && /^\d{4}-\d{2}-\d{2}$/.test(dates.date_to) && dates.date_from <= dates.date_to;
  const requestBody = useMemo(() => ({ ...dates, ...options, user_id: userId }), [dates, options, userId]);
  const requestJson = JSON.stringify(requestBody);
  // Both views are returned together. Local navigation must not recalculate them.
  const requestKey = JSON.stringify([accessKey, requestJson]);
  const result = results[requestKey];
  const sourceChanged = sourceChangedSinceLoad || result?.refresh === -1;
  const report = result?.report;
  // Profitability merge redo (5 Dec 2026): the merged screen owns ONE date range, ONE Refresh and ONE CSV button, and shows headline
  // cards from this report. All of it is driven by props; without them (the old menu entry) nothing below runs.
  useEffect(() => { if (sharedDates && sharedDates.from && sharedDates.to && (sharedDates.from !== dates.date_from || sharedDates.to !== dates.date_to)) { setPeriod('custom'); setDates({ date_from: sharedDates.from, date_to: sharedDates.to }); } }, [sharedDates && sharedDates.from, sharedDates && sharedDates.to]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (refreshSignal > 0) setRefresh(value => value + 1); }, [refreshSignal]);
  // The merged screen's header switch "Leave out 1003 orders" (a boolean prop) drives this report option; without the prop, as before.
  useEffect(() => { if (typeof exclude1003 === 'boolean') setPreferences(previous => ({ ...previous, profitability: { ...previous.profitability, exclude_1003: exclude1003 } })); }, [exclude1003]);
  useEffect(() => { if (onReport) onReport({ report: report || null, busy: !!result?.busy, error: result?.error || '', options }); }, [report, result?.busy, result?.error, options]); // eslint-disable-line react-hooks/exhaustive-deps
  const section = report?.[view];
  const metrics = view === 'cash' ? CASH_METRICS : PROFIT_METRICS;
  const monthlyMetrics = view === 'profitability' && !expandedMonths ? metrics.filter(([key]) => MONTHLY_SUMMARY.includes(key)) : metrics;
  const metricSections = view === 'profitability' ? PROFIT_SECTIONS : [['Cash movement', CASH_METRICS.map(([key]) => key)]];
  const groups = useMemo(() => displaySourceGroups(section, view, grouping), [section, view, grouping]);
  const superUser = isSuperAdmin || userProfile?.role === 'super_admin';
  const canInvoice = superUser || modulePerms['accounting.view_invoicing'] === true;
  const canBill = superUser || modulePerms['bills.view'] === true || modulePerms['bills.manage'] === true;
  const canReviewNextradeCosts = superUser || ['company.nextrade.view', 'pnl.view', 'pnl.view_margin',
    'pnl.view_revenue', 'accounting.view_totals', 'accounting.view_invoicing'].every(key => modulePerms[key] === true);
  const canMapInbound = canBill && (superUser || ['pnl.view', 'pnl.view_margin', 'pnl.view_revenue', 'accounting.view_totals', 'bills.weight_check.view']
    .every(key => modulePerms[key] === true));
  const editPermissions = { bank: superUser || modulePerms['bank.classify'] === true,
    bill: superUser || modulePerms['bills.manage'] === true, nexttrade: superUser || modulePerms['company.nextrade.manage'] === true };
  const linkedExpenses = useMemo(() => {
    const byBill = new Map();
    for (const row of list(report?.profitability?.rows)) {
      if (row.sourceType !== 'nexttrade_expense' || !row.bill_id || row.status === 'restricted') continue;
      if (!byBill.has(row.bill_id)) byBill.set(row.bill_id, []);
      byBill.get(row.bill_id).push(row);
    }
    return byBill;
  }, [report]);
  const getCategoryTarget = row => categoryTarget(row, editPermissions, linkedExpenses.get(row.bill_id));
  function getMappingNotice(row) {
    const linked = row.linked_nexttrade_bill ? linkedExpenses.get(row.bill_id) : null;
    const sources = linked || (row.company === 'NextTrade' ? [row] : []);
    const missing = [...new Set(sources.filter(source => source.ktc_mapped_category === null)
      .map(source => source.nextrade_category_label || source.nextrade_category).filter(Boolean))];
    if (missing.length) return 'KTC category mapping required for NextTrade: ' + missing.join(', ') + '.';
    if (linked?.length === 1 && linked[0].ktc_mapped_category && linked[0].ktc_mapped_category !== row.bill_category) {
      return 'Review KTC category mapping. The linked NextTrade category maps to ' + sourceLabel(linked[0].ktc_mapped_category) + '.';
    }
    return row.linked_nexttrade_bill && !linked?.length ? 'Edit the linked source in NextTrade Books.' : '';
  }
  const categoryNeedsRefresh = result?.categoryRevision !== categoryRevision || !!result?.error;
  const detail = useMemo(() => selection ? metricDrilldown(report, view, selection.metric, selection.month, grouping) : null, [report, view, selection, grouping]);
  const metricLabel = key => [...PROFIT_METRICS, ...CASH_METRICS].find(([metric]) => metric === key)?.[1] || words(key.replace(/_cents$/, ''));
  const detailGroups = useMemo(() => groupSourceRows(detail?.rows || [], grouping), [detail, grouping]);
  function renderDetailGroup(group) {
    const shipmentView = view === 'profitability' && ['shipment', 'invoice'].includes(grouping) && group.rows.some(row => row.sourceType === 'invoice_line');
    const otherRows = shipmentView ? group.rows.filter(row => row.sourceType !== 'invoice_line') : group.rows;
    // NT sales list flag (Max 4 Dec): a NextTrade sale with no product cost is flagged on its own line, with the fix and its button.
    const ntFixes = nexttradeSalesCostFixes(otherRows, section.rows);
    return <React.Fragment key={group.key}>
      {shipmentView && <ProfitabilityOrderCosts rows={list(section.rows).filter(row => !selection.month || row.month === selection.month)} selectedRows={group.rows} selectedLabel={metricLabel(selection.metric)} format={formatCents} {...sourceProps} />}
      {!!otherRows.length && <Disclosure title={<>{group.label}<span>{otherRows.length} records / {formatCents(otherRows.reduce((sum, row) => sum + (row.contribution_cents || 0), 0), group.currency)}</span>{!!ntFixes.length && <strong data-testid="nt-sales-no-cost" style={{ color: '#b42318' }}>No product cost</strong>}</>}><SourceRows rows={otherRows} {...sourceProps} /></Disclosure>}
      {ntFixes.map(fix => <FixBox key={group.key + ':' + fix.kind + ':' + fix.label} fix={{ ...fix, title: (fix.ref ? fix.ref + ': ' : '') + fix.title }}
        onOpenCosts={canReviewNextradeCosts ? openNextradeCosts : undefined} onOpenCostGroup={onOpenCostGroup} costRange={{ from: dates.date_from, to: dates.date_to }} />)}
    </React.Fragment>;
  }
  function openMetric(metric, month = null) {
    if (view === 'profitability' && ['operating_expenses_cents', 'nexttrade_expenses_cents'].includes(metric)) {
      setSelection(null);
      setExpenseFocus({ company: metric === 'operating_expenses_cents' ? 'KTC' : 'NextTrade', month });
      return;
    }
    setSelection({ metric, month });
    setGrouping(['goods_revenue_cents', 'transport_revenue_cents', 'nexttrade_sales_cents'].includes(metric) ? 'invoice' : 'category');
  }
  function openSales(company = 'all', month = '') {
    if (salesDisclosure.current) salesDisclosure.current.open = true;
    setSalesVisited(true);
    setSalesFocus({ company, month, token: Date.now() });
  }
  useEffect(() => { if (selection) { detailRef.current?.scrollIntoView({ block: 'start' }); detailRef.current?.focus({ preventScroll: true }); } }, [selection]);
  function openSource(row) {
    if (row.status === 'restricted') return;
    if (row.invoice_id && canInvoice) {
      setPeek(row);
    } else if (row.bill_id && canBill) {
      if (typeof onOpenBill === 'function') {
        setPeek(null);
        onOpenBill({ id: row.bill_id, bill_number: row.ref || '', title: row.who || row.label || 'Bill', ...(row.review_bill ? { section: 'bill_validate' } : {}) });
      } else {
        setPeek(row);
      }
    }
  }
  function openCategory(row) {
    setCategoryMessage('');
    if (!categoryNeedsRefresh) { setEditing(row); return; }
    setPendingCategoryEdit({ rowId: row.id, requestKey, view, refresh: refresh + 1 });
    setRefresh(value => value + 1);
  }
  function openWire(id) {
    const wire = document.getElementById(`profitability-wire-${id}`);
    if (!wire) return;
    wire.open = true;
    wire.scrollIntoView({ block: 'start' });
    wire.querySelector('summary')?.focus({ preventScroll: true });
  }
  async function saveLineCost(row, description, rate) {
    if (categoryNeedsRefresh) throw new Error('Refresh the report before editing another product cost.');
    const response = await hubFetch('/api/accounting/profitability', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'correct_line_cost', invoice_item_id: row.line_id, invoice_id: row.invoice_id,
        description, rate, unit: row.unit_cost_unit, updated_at: row.cost_correction.updated_at }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw new Error(body?.error || 'Unable to save the product correction.');
    notifyKtcExpensesChanged(row.date);
    // Max 4 Dec: a saved cost must show at once. Reload the report once, as the category editor does.
    setRefresh(value => value + 1);
  }
  // NT typed line costs (Max 4 Dec): freight / brokerage / rewinding / unmapped product cost typed on a NextTrade line.
  async function saveNtLineCost(row, rate) {
    if (categoryNeedsRefresh) throw new Error('Refresh the report before typing another cost.');
    const response = await hubFetch('/api/accounting/nextrade-cost-mapping', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'line_cost', from: dates.date_from, to: dates.date_to, invoice_id: row.nextrade_invoice_id,
        line_index: row.line_index, line_key: row.typed_line.key, unit: row.typed_line.unit, cost_per_unit: rate,
        expected_latest: row.typed_line.latest_id || null }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw new Error(body?.error || 'Unable to save the cost.');
    notifyKtcExpensesChanged(row.date);
    setRefresh(value => value + 1);
  }
  const missingNextradeCostOrders = useMemo(() => [...new Map(list(report?.profitability?.rows)
    .filter(row => row.included && row.sourceType === 'nexttrade_product_cost' && row.cents == null)
    .map(row => [row.nextrade_invoice_id || row.ref, (row.ref || 'Invoice') + ' / ' + (row.who || 'Customer unavailable')])).values()], [report]);
  function openNextradeCosts() {
    setNextradeCostsOpen(true);
    // The panel opens at the top of the page; bring it into view so the click visibly lands somewhere.
    setTimeout(() => document.querySelector('section[aria-label="Nextrade product costs"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }
  const releaseCustomers = useMemo(() => releaseCustomerMap([...list(report?.profitability?.rows), ...list(report?.cash?.rows)]), [report]);
  const sourceProps = { onOpen: openSource, onOpenWire: openWire, canInvoice, canBill, context: view, includeKtc: options.include_ktc, releaseCustomers,
    onSaveCost: superUser || modulePerms['pnl.edit_costs'] === true ? saveLineCost : undefined,
    getCategoryTarget, getMappingNotice, onEditCategory: openCategory, categoryNeedsRefresh,
    disabled: result?.busy || selectionBusy };
  useEffect(() => {
    if (!pendingCategoryEdit || result?.lastAttempt !== pendingCategoryEdit.refresh) return;
    setPendingCategoryEdit(null);
    if (pendingCategoryEdit.requestKey !== requestKey || pendingCategoryEdit.view !== view || categoryNeedsRefresh) return;
    const candidates = [...list(section?.rows), ...list(section?.cardRows),
      ...['groups', 'wireGroups', 'splitGroups'].flatMap(key => list(section?.[key]).flatMap(group => list(group.rows)))];
    const row = candidates.find(candidate => candidate.id === pendingCategoryEdit.rowId
      && categoryTarget(candidate, editPermissions, linkedExpenses.get(candidate.bill_id)));
    if (row) setEditing(row);
    else setCategoryMessage('This row is no longer available to edit in the refreshed report.');
  }, [pendingCategoryEdit, result?.lastAttempt, requestKey, view, categoryNeedsRefresh, section, linkedExpenses, superUser, modulePerms]); // eslint-disable-line react-hooks/exhaustive-deps
  function selectionChanged(date) {
    ownSelectionEvent.current = true;
    try { notifyKtcExpensesChanged(date); } finally { ownSelectionEvent.current = false; }
  }
  function selectionDocumentSaved(document) {
    setSelectionEdits(`${requestKey}:${result.successfulAt}`);
    if (!document) return;
    setResults(previous => {
      const current = previous[requestKey];
      if (!current?.report || current.successfulAt !== result.successfulAt) return previous;
      const documents = list(current.report.selection_preferences);
      const sameScope = row => row.basis === document.basis && row.month === document.month && row.currency === document.currency;
      if (documents.some(row => sameScope(row) && row.revision >= document.revision)) return previous;
      return { ...previous, [requestKey]: { ...current, report: { ...current.report,
        selection_preferences: [...documents.filter(row => !sameScope(row)), document] } } };
    });
  }

  useEffect(() => { setResults({}); setInboundMappingsOpen(false); setNextradeCostsOpen(false); setSnapshotsOpen(false); setSnapshotsVisited(false); }, [accessKey]);
  useEffect(() => { retainSnapshotRecoveryScope(snapshotRecoveryScope(userProfile, !!superUser, accessKey)); }, [accessKey, superUser]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPeek(null); }, [requestKey, isActive]);
  useEffect(() => {
    setSelection(null); setExpenseFocus(null); setSalesFocus(null); setSalesVisited(false);
    setEditing(null); setPendingCategoryEdit(null); setCategoryMessage('');
  }, [requestKey, view]);
  useEffect(() => {
    const changed = event => {
      sourceRevision.current += 1;
      if (event.type === KTC_EXPENSES_CHANGED && !ownSelectionEvent.current) {
        categorySourceRevision.current += 1;
        setCategoryRevision(categorySourceRevision.current);
        setSelectionExternalStale(true);
      }
      setSourceChanged(true);
      setResults(previous => Object.fromEntries(Object.entries(previous).map(([key, value]) => [key, { ...value, refresh: -1 }])));
    };
    window.addEventListener(KTC_EXPENSES_CHANGED, changed);
    window.addEventListener(NEXTRADE_COST_UNITS_CHANGED, changed);
    return () => {
      window.removeEventListener(KTC_EXPENSES_CHANGED, changed);
      window.removeEventListener(NEXTRADE_COST_UNITS_CHANGED, changed);
    };
  }, []);
  useEffect(() => {
    if (!peek || !dialog.current) return undefined;
    const previousFocus = document.activeElement;
    dialog.current.showModal();
    return () => { previousFocus?.focus?.(); };
  }, [peek]);

  useEffect(() => {
    if (!isActive || !userId || !validDates) return undefined;
    // Navigation alone does not reload the report.
    if (refresh === lastManualRefresh.current) return undefined;
    lastManualRefresh.current = refresh;
    let disposed = false;
    let controller;
    function cancel() {
      generation.current += 1;
      controller?.abort();
    }
    async function load() {
      if (disposed) return;
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const current = ++generation.current;
      const requestedRevision = sourceRevision.current;
      const requestedCategoryRevision = categorySourceRevision.current;
      setResults(previous => ({ ...previous, [requestKey]: { ...previous[requestKey], busy: true } }));
      try {
        const response = await hubFetch('/api/accounting/profitability-cash-flow', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: requestJson, signal,
        });
        const body = await response.json().catch(() => null);
        if (disposed || signal.aborted || current !== generation.current) return;
        if (!response.ok || body?.ok === false || body?.error || !body) {
          const error = new Error(typeof body?.error === 'string' ? body.error : body?.error?.message || `Report request failed (HTTP ${response.status}).`);
          error.denied = response.status === 401 || response.status === 403;
          throw error;
        }
        if (!body.report || !body.report.profitability || !body.report.cash || body.report.schemaVersion !== 1) throw new Error('The server returned an unsupported report format.');
        const changedDuringLoad = requestedRevision !== sourceRevision.current;
        setResults(previous => ({ ...previous, [requestKey]: { refresh: changedDuringLoad ? -1 : refresh, lastAttempt: refresh,
          categoryRevision: requestedCategoryRevision, report: body.report, busy: false, error: '', successfulAt: new Date().toISOString() } }));
        setSourceChanged(changedDuringLoad);
        setSelectionExternalStale(changedDuringLoad);
      } catch (error) {
        if (disposed || signal.aborted || current !== generation.current) return;
        setResults(previous => ({ ...(error.denied ? {} : previous), [requestKey]: {
          ...(!error.denied ? previous[requestKey] : {}),
          lastAttempt: refresh, busy: false, error: error.message || 'Unable to load report.',
        } }));
      }
    }
    load();
    return () => {
      disposed = true;
      cancel();
      setResults(previous => previous[requestKey]?.busy ? { ...previous, [requestKey]: { ...previous[requestKey], busy: false } } : previous);
    };
  }, [isActive, userId, validDates, requestKey, requestJson, refresh]);

  function updateOption(name, value) {
    setPreferences(previous => ({ ...previous, [view]: { ...previous[view], [name]: value } }));
  }
  function updatePeriod(value) {
    setPeriod(value);
    if (value !== 'custom') setDates(periodDates(value, dates.date_from || localDate(new Date())));
  }
  function tabKey(event, index) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
    setView(VIEWS[next][0]);
    document.getElementById(`${id}-${VIEWS[next][0]}`)?.focus();
  }
  useEffect(() => { if (exportSignal > 0) exportCsv(); }, [exportSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  function exportCsv() {
    if (!report) return;
    const csv = reportCsv(report, view, { ...requestBody, currency }, grouping, result.successfulAt, result.error);
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `ktc-${view}-${dates.date_from}-${dates.date_to}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className={styles.root} aria-label="Profitability and Cash Flow" hidden={!isActive}>
    <header className={styles.header}>
      {hideTitle ? <div /> : <div><h2>Profitability &amp; Cash Flow</h2><div className={styles.meta}>KTC <span>Internal management report</span></div></div>}
      <div className={styles.actions}>
        {superUser && <button ref={snapshotsTrigger} type="button" className={styles.refreshButton} aria-expanded={snapshotsOpen} onClick={() => { setSnapshotsVisited(true); setSnapshotsOpen(true); }}><Camera size={17} />Profitability snapshots</button>}
        {canReviewNextradeCosts && <button type="button" className={styles.refreshButton} aria-expanded={nextradeCostsOpen} onClick={() => setNextradeCostsOpen(true)}><ListTree size={17} />Nextrade product costs</button>}
        {canMapInbound && <button ref={inboundTrigger} type="button" className={styles.refreshButton} title="Review inbound cost mappings" aria-expanded={inboundMappingsOpen} onClick={() => setInboundMappingsOpen(true)}><ListTree size={17} />Inbound trucking allocations</button>}
        {!hideDateControls && <button type="button" className={styles.refreshButton} title="Refresh report" aria-label="Refresh report" disabled={!validDates || !userId || result?.busy || selectionBusy} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={17} className={result?.busy ? styles.spin : ''} />{result?.busy ? 'Refreshing...' : 'Refresh report'}</button>}
        {!hideDateControls && <button type="button" className={styles.iconButton} title="Export CSV" aria-label="Export CSV" disabled={!report} onClick={exportCsv}><Download size={17} /></button>}
      </div>
    </header>
    {snapshotsVisited && superUser && <ProfitabilityEstimateSnapshotsPanel key={accessKey} userProfile={userProfile} isSuperAdmin={superUser} accessKey={accessKey}
      month={dates.date_from.slice(0, 7)} active={isActive && snapshotsOpen} onOpen={openSource}
      onClose={() => { setSnapshotsOpen(false); snapshotsTrigger.current?.focus(); }} />}
    {nextradeCostsOpen && canReviewNextradeCosts && <NextradeReportCostsPanel key={accessKey} userId={userId} from={dates.date_from} to={dates.date_to}
      active={isActive} scopeKey={accessKey} canManage={editPermissions.nexttrade} onOpenCostGroup={onOpenCostGroup}
      onSaved={() => notifyKtcExpensesChanged(dates.date_from)} onClose={() => setNextradeCostsOpen(false)} />}
    {inboundMappingsOpen && canMapInbound && <InboundCostMappingsPanel userProfile={userProfile} from={dates.date_from} to={dates.date_to} active={isActive}
      onOpenBill={onOpenBill} onChanged={() => notifyKtcExpensesChanged(dates.date_from)}
      onClose={() => { setInboundMappingsOpen(false); inboundTrigger.current?.focus(); }} />}
    {!hideViewTabs && <div className={styles.tabs} role="tablist" aria-label="Report view">{VIEWS.map(([key, label], index) => <button type="button" role="tab" key={key} id={`${id}-${key}`} aria-selected={view === key} aria-controls={`${id}-panel`} tabIndex={view === key ? 0 : -1} onClick={() => setView(key)} onKeyDown={event => tabKey(event, index)}>{label}</button>)}</div>}
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${view}`}>
      <p className={styles.meta}>{view === 'profitability'
        ? 'Operating bills use their service or expense date when available, then the bill date. Shipment costs follow the related sale in sales margin.'
        : 'KTC cash follows the bank posting date. RTM bill payments explain how KTC funding was used.'}</p>
      <div className={styles.controls}>
        {!hideDateControls && <><label>Period<select aria-label="Period" value={period} onChange={event => updatePeriod(event.target.value)}><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option><option value="custom">Custom dates</option></select></label>
        <label>From<input type="date" value={dates.date_from} onChange={event => { setPeriod('custom'); setDates(previous => ({ ...previous, date_from: event.target.value })); }} /></label>
        <label>To<input type="date" value={dates.date_to} onChange={event => { setPeriod('custom'); setDates(previous => ({ ...previous, date_to: event.target.value })); }} /></label>
        </>}<label>Currency<select aria-label="Currency" value={currency} disabled title="USD report; native-currency coverage is listed separately" onChange={event => setCurrency(event.target.value)}><option value="USD">USD</option></select></label>
        <label>{plainGroupNames ? 'Show rows by' : 'Group by'}<select aria-label={plainGroupNames ? 'Show rows by' : 'Group by'} value={grouping} onChange={event => setGrouping(event.target.value)}>{groupKeys.map(key => <option value={key} key={key}>{groupName(key)}</option>)}</select></label>
      </div>
      <div className={styles.switches}>
        <label><input type="checkbox" checked={options.include_ktc} onChange={event => updateOption('include_ktc', event.target.checked)} />Include KTC transactions</label>
        <label><input type="checkbox" checked={options.include_nexttrade} onChange={event => updateOption('include_nexttrade', event.target.checked)} />Include NextTrade expenses</label>
        <label><input type="checkbox" checked={options.include_nexttrade_sales} onChange={event => updateOption('include_nexttrade_sales', event.target.checked)} />Include NextTrade {view === 'cash' ? 'receipts' : 'sales'}</label>
        {view === 'profitability' && typeof exclude1003 !== 'boolean' && <label><input type="checkbox" checked={options.exclude_1003} onChange={event => updateOption('exclude_1003', event.target.checked)} />Exclude 1003 release orders</label>}
      </div>
      <div className={styles.freshness} role="status" aria-live="polite">{result?.busy ? 'Refreshing report...' : report ? 'Report loaded' : 'No report loaded for these filters. Press Refresh report.'}<span>Last successful: {dateLabel(result?.successfulAt)}</span></div>
      {sourceChanged && <p className={styles.notice}>Source records changed. Displayed amounts have not been recalculated. Press Refresh report when ready.</p>}
      {categoryMessage && <p className={styles.notice} role="status">{categoryMessage}</p>}
      {!validDates && <p className={styles.error} role="alert">Enter a valid period with the end date on or after the start date.</p>}
      {!userId && <p className={styles.error} role="alert">Sign in to load authorized report data.</p>}
      {result?.error && <div className={styles.error} role="alert"><AlertTriangle size={17} /><div>{report && <strong>Stale report. </strong>}{result.error}</div></div>}
      {report && <>
        <div className={styles.actions}>
          {view === 'profitability' && <button type="button" className={styles.refreshButton} onClick={() => openSales()}><Pencil size={16} />Include / exclude sales</button>}
          {view === 'cash' && <button type="button" className={styles.refreshButton} onClick={() => setIncomeFocus({ company: 'all', month: '', token: Date.now() })}><Pencil size={16} />Include / exclude income</button>}
          <button type="button" className={styles.refreshButton} onClick={() => setExpenseFocus({ company: 'all', month: '', token: Date.now() })}><Pencil size={16} />Include / exclude expenses</button>
        </div>
        <div className={styles.scope}>
          <strong>{words(report.status || 'Coverage not confirmed')}{section?.totals?.provisional === true ? ' / Provisional' : ''}</strong>
          <span>{section?.basis || 'Basis not supplied'}</span>
          <span>{report.scope?.from || dates.date_from} to {report.scope?.to || dates.date_to} / {report.scope?.currency || currency}</span>
          <span>Revision: {report.revision || 'Not supplied'}</span>
          {view === 'profitability' && report.settings?.exclude1003 && <span>1003 releases excluded / attributed sales, costs and expenses only</span>}
          <span>Source calculation: {dateLabel(report.generated_at || report.generatedAt)}</span>
        </div>
        {(report.scope?.history_limited || report.scope?.private_accounts_filtered) && <p className={styles.notice}>{report.scope.history_limited && 'History is limited to the authorized period. '}{report.scope.private_accounts_filtered && 'Private accounts are excluded from this authorized scope.'}</p>}
        {report.inbound_history?.limited === true && <p className={styles.notice} role="note" aria-label="Limited-history receipt costing"><strong>Limited-history receipt costing. </strong>Receipt costs use only bill evidence within your authorized history window{report.inbound_history.floor ? ` (from ${report.inbound_history.floor})` : ''}. Estimates remain where eligible in-window evidence is unavailable. Figures may differ from a full-history report.</p>}
        {view === 'profitability' && <ProfitabilityProfitLadder totals={section?.totals} options={options} currency={currency} format={formatCents} onOpenMetric={metric => openMetric(metric)} onReviewNextradeCosts={() => openMetric('nexttrade_product_cost_cents')} onSetNextradeCosts={canReviewNextradeCosts ? () => setNextradeCostsOpen(true) : undefined} />}
        {view === 'cash' && <p className={styles.notice}>Bank movement is separate from filtered management movement. Opening and closing cash are not reconciled unless supported by the source coverage.</p>}
        {view === 'profitability' && section?.totals?.unvalidated_expense_count > 0 && <p className={styles.notice}>Includes unvalidated bills: {formatCents(section.totals.unvalidated_expense_cents, currency)} across {section.totals.unvalidated_expense_count} bills. These expenses are included provisionally, not confirmed. <button type="button" className={styles.sourceButton} onClick={() => openMetric('operating_expenses_cents')}>Review included expenses</button></p>}
        {view === 'profitability' && list(section.rows).some(row => row.included && row.sourceType === 'nexttrade_product_cost' && row.cents == null) && <p className={styles.notice} data-testid="nt-cost-reminder">Nextrade sales are included, but product-cost evidence is incomplete. Combined order profit is not yet available.{' '}
          {/* NT cost reminders (Max 4 Dec): name the orders still without a cost, so the reminder says which ones to fix. */}
          <strong>{missingNextradeCostOrders.length} Nextrade order{missingNextradeCostOrders.length === 1 ? '' : 's'} without a product cost: {missingNextradeCostOrders.slice(0, 12).join(' · ')}{missingNextradeCostOrders.length > 12 ? ' and ' + (missingNextradeCostOrders.length - 12) + ' more' : ''}.</strong>{' '}
          Click "Review missing Nextrade costs": each order there says what is missing and has a button to the place to fix it.{' '}
          <button type="button" className={styles.sourceButton} onClick={() => openMetric('nexttrade_product_cost_cents')}>Review missing Nextrade costs</button>{canReviewNextradeCosts && <button type="button" className={styles.sourceButton} onClick={openNextradeCosts}>Set Nextrade product costs</button>}</p>}
        {metricSections.map(([title, keys]) => <section className={styles.metricSection} aria-label={title} key={title}><h3>{title}</h3><div className={styles.metrics}>{keys.map(metric => <div key={metric}><button type="button" className={styles.metricButton} aria-label={`${metricLabel(metric)} breakdown`} onClick={() => openMetric(metric)}><span className={styles.metricLabel}>{metricLabel(metric)}</span><strong><MetricValue totals={section?.totals} metric={metric} currency={currency} /></strong></button></div>)}</div>
          {keys.includes('operating_expenses_cents') && <p className={styles.meta}>Click either expense total to review and select the expenses behind it.</p>}
        </section>)}
        {view === 'profitability' && <p className={styles.meta}>Missing cost records: {section?.totals?.missing_cost_count ?? 'Not supplied'}</p>}
        <section className={styles.band} aria-label="Monthly comparison"><header className={styles.header}><h3>Monthly comparison</h3>{view === 'profitability' && <label className={styles.expenseChoice}><input type="checkbox" checked={expandedMonths} onChange={event => setExpandedMonths(event.target.checked)} />All monthly columns</label>}</header>
          <div className={styles.scroll} tabIndex={0} role="region" aria-label="Monthly comparison table"><table className={styles.table}><thead><tr><th scope="col">Month</th>{monthlyMetrics.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr></thead><tbody>
            {list(report.monthly).map(month => <tr key={month.month}><th scope="row">{month.month}</th>{monthlyMetrics.map(([key, label]) => <td className={styles.numeric} key={key}><button type="button" className={styles.metricButton} aria-label={`${month.month} ${label} breakdown`} onClick={() => openMetric(key, month.month)}><MetricValue totals={month[view]} metric={key} currency={currency} /></button></td>)}</tr>)}
          </tbody></table></div>{!list(report.monthly).length && <p className={styles.empty}>No monthly results returned.</p>}
        </section>
        {view === 'profitability' && !!report.vendorBills?.length && <section className={styles.band} aria-label="KTC vendor bills">
          <header className={styles.header}><h3>Total vendor bills</h3></header>
          <p className={styles.meta}>KTC bills visible to your account, grouped by bill date. Includes unpaid bills and bills for inventory on hand. Credit notes reduce these totals.</p>
          <div className={styles.scroll} tabIndex={0} role="region" aria-label="Vendor bills by month"><table className={styles.table}>
            <thead><tr><th scope="col">Month</th><th scope="col">Bills</th><th scope="col">Billed amount</th></tr></thead>
            <tbody>{report.vendorBills.map(row => <tr key={row.month}>
              <th scope="row">{row.month}</th><td className={styles.numeric}>{row.count}</td>
              <td className={styles.numeric}>{Object.entries(row.amounts).map(([code, amount]) => <div key={code}>{code} {formatCents(amount, code)}</div>)}
                {!row.count && '0'}{row.missing > 0 && <small>Amount or currency unavailable for {row.missing} {row.missing === 1 ? 'bill' : 'bills'}</small>}</td>
            </tr>)}</tbody>
          </table></div>
        </section>}
        {selection && detail && <section ref={detailRef} tabIndex={-1} className={styles.band} aria-label="Selected total breakdown">
          <header className={styles.header}><div><h3>{metricLabel(selection.metric)} / {selection.month || 'Full period'}</h3><MetricValue totals={selection.month ? report.monthly.find(month => month.month === selection.month)?.[view] : section.totals} metric={selection.metric} currency={currency} /></div>
            <button type="button" className={styles.iconButton} aria-label="Close breakdown" onClick={() => setSelection(null)}><X size={16} /></button></header>
          <div className={styles.controls}><label>Breakdown month<select aria-label="Breakdown month" value={selection.month || ''} onChange={event => setSelection(previous => ({ ...previous, month: event.target.value || null }))}><option value="">Full period</option>{list(report.monthly).map(month => <option key={month.month} value={month.month}>{month.month}</option>)}</select></label>
            {!(view === 'profitability' && ORDER_METRICS.includes(selection.metric)) && <label>{plainGroupNames ? 'Show rows by' : 'Breakdown grouping'}<select aria-label={plainGroupNames ? 'Show rows by' : 'Breakdown grouping'} value={grouping} onChange={event => setGrouping(event.target.value)}>{groupKeys.map(key => <option key={key} value={key}>{plainGroupNames ? groupName(key) : words(key)}</option>)}</select></label>}</div>
          {detail.note && <p className={styles.notice}>{detail.note}</p>}
          {view === 'cash' && ['bank_receipts_cents', 'nexttrade_receipts_cents', 'income_excluded_cents'].includes(selection.metric) && <button type="button" className={styles.refreshButton} onClick={() => setIncomeFocus({ company: selection.metric === 'bank_receipts_cents' ? 'KTC' : selection.metric === 'nexttrade_receipts_cents' ? 'NextTrade' : 'all', month: selection.month, token: Date.now() })}><Pencil size={16} />Include / exclude this income</button>}
          {view === 'profitability' && ['total_sales_cents', 'goods_revenue_cents', 'transport_revenue_cents', 'nexttrade_sales_cents'].includes(selection.metric) && <button type="button" className={styles.refreshButton} onClick={() => openSales(selection.metric === 'nexttrade_sales_cents' ? 'NextTrade' : 'all', selection.month)}><Pencil size={16} />Include / exclude these sales</button>}
          {['operating_expenses_cents', 'nexttrade_expenses_cents', 'ktc_management_expenses_cents', 'ktc_expense_excluded_cents', 'nexttrade_payments_cents'].includes(selection.metric) && <button type="button" className={styles.refreshButton} onClick={() => setExpenseFocus({ company: selection.metric.startsWith('nexttrade') ? 'NextTrade' : 'KTC', month: selection.month, token: Date.now() })}><Pencil size={16} />Include / exclude these expenses</button>}
          {detail.components.map(component => <div className={styles.componentRow} key={component.key}><button type="button" className={styles.sourceButton} onClick={() => openMetric(component.key, selection.month)}>{component.sign === 1 ? '+' : '-'} {metricLabel(component.key)}</button><span>{formatCents(component.value, currency)}{component.excluded && ' (KTC excluded)'}</span></div>)}
          {view === 'profitability' && selection.metric === 'unreviewed_bill_cost_cents' ? <UnreviewedBillCosts rows={detail.rows} format={formatCents} {...sourceProps} /> : view === 'profitability' && ORDER_METRICS.includes(selection.metric) ? <ProfitabilityOrderCosts rows={list(section.rows).filter(row => !selection.month || row.month === selection.month)} format={formatCents} {...sourceProps} /> : detailGroups.map(renderDetailGroup)}
          {view === 'profitability' && ['shipment_cost_cents', 'shipment_profit_cents', 'nexttrade_product_cost_cents', 'nexttrade_order_profit_cents'].includes(selection.metric) && <ProfitabilityNexttradeCosts rows={list(section.rows).filter(row => !selection.month || row.month === selection.month)} format={formatCents} {...sourceProps}
            onOpenCosts={canReviewNextradeCosts ? openNextradeCosts : undefined} onOpenCostGroup={onOpenCostGroup} costRange={{ from: dates.date_from, to: dates.date_to }}
            onSaveLineCost={canReviewNextradeCosts && editPermissions.nexttrade ? saveNtLineCost : undefined} />}
          {detail.subtotal !== null && <p className={styles.meta}>Source subtotal: {formatCents(detail.subtotal, currency)} / {detail.matches ? 'Reconciles to the supplied total or known subtotal' : 'Reconciliation incomplete'}</p>}
          {!!detail.unknown.length && <Disclosure title={<>Unknown amounts / incomplete profit lines<span>{detail.unknown.length} records outside the known subtotal</span></>}><SourceRows rows={detail.unknown} {...sourceProps} context="unknown" /></Disclosure>}
          {!!detail.excluded.length && <Disclosure title={<>Not counted<span>{detail.excluded.length} records</span></>}><SourceRows rows={detail.excluded} {...sourceProps} /></Disclosure>}
        </section>}
        {view === 'profitability' && <details key={requestKey} ref={salesDisclosure} className={styles.details}
          onToggle={event => { if (event.currentTarget.open) setSalesVisited(true); }}>
          <summary>KTC and NextTrade sales</summary>
          {salesVisited && <ProfitabilitySalesSelection report={report} userId={userId} focus={salesFocus}
            stale={sourceChanged && selectionEdits !== `${requestKey}:${result.successfulAt}`} externalStale={selectionExternalStale}
            busy={result.busy || !!result.error || selectionBusy} active={isActive}
            onChanged={selectionChanged} onSavedDocument={selectionDocumentSaved} onBusyChange={setSelectionBusy} onOpen={openSource} canInvoice={canInvoice} />}
        </details>}
        {view === 'cash' && <ProfitabilityExpenseSelection key={`income:${requestKey}:${result.successfulAt}`} kind="income" report={report} view={view} userId={userId} focus={incomeFocus}
          stale={sourceChanged && selectionEdits !== `${requestKey}:${result.successfulAt}`} externalStale={selectionExternalStale}
          busy={result.busy || !!result.error || selectionBusy} active={isActive}
          onChanged={selectionChanged} onSavedDocument={selectionDocumentSaved} onBusyChange={setSelectionBusy}
          renderRows={(rows, selectionControl) => <SourceRows rows={rows} {...sourceProps} selectionControl={selectionControl} reviewKind="income" />} />}
        <ProfitabilityExpenseSelection key={`${requestKey}:${view}`} report={report} view={view} userId={userId} focus={expenseFocus}
          loadedAt={result.successfulAt} onRefresh={() => setRefresh(value => value + 1)}
          renderTotal={(company, month) => <MetricValue totals={month ? report.monthly.find(period => period.month === month)?.[view] : section.totals}
            metric={company === 'KTC' ? 'operating_expenses_cents' : 'nexttrade_expenses_cents'} currency={currency} />}
          stale={sourceChanged && selectionEdits !== `${requestKey}:${result.successfulAt}`} externalStale={selectionExternalStale} busy={result.busy || !!result.error || selectionBusy} active={isActive}
          onSavedDocument={selectionDocumentSaved}
          onChanged={selectionChanged} onBusyChange={setSelectionBusy}
          renderRows={(rows, selectionControl, expenseEvidence) => <SourceRows rows={rows} {...sourceProps} selectionControl={selectionControl} expenseEvidence={expenseEvidence} />} />
        <section className={styles.band} aria-label="Source drilldown"><h3>Source records <span className={styles.count}>{groups.reduce((count, group) => count + group.rows.length, 0)}</span></h3>
          {view === 'cash' && grouping === 'category' && Array.isArray(section?.groups) && <p className={styles.meta}>Category explanations replace their bank parents in this breakdown; bank totals are unchanged.</p>}
          {view === 'profitability' && grouping === 'shipment' && <ProfitabilityOrderCosts rows={list(section.rows)} format={formatCents} {...sourceProps} />}
          {groups.map(group => {
            const rows = view === 'profitability' && grouping === 'shipment' ? group.rows.filter(row => row.sourceType !== 'invoice_line') : group.rows;
            return rows.length ? <Disclosure key={group.key} title={<>{group.label}<span>{group.currency} / {rows.length} records{group.cents !== undefined ? ` / ${formatCents(group.cents, group.currency)}` : ''}</span></>}><SourceRows rows={rows} {...sourceProps} /></Disclosure> : null;
          })}
          {!groups.length && <p className={styles.empty}>No source rows returned for this scope.</p>}
        </section>
        <WireReconciliation wireGroups={report.cash.wireGroups} sourceProps={sourceProps} />
        {list(report.cash.splitGroups).length > 0 && <section className={styles.band} aria-label="Bank split allocations"><h3>Bank split allocations</h3>
          {report.cash.splitGroups.map(split => <details className={styles.details} key={split.id}><summary>{split.date} / {split.id}<span>{formatCents(split.cents, split.currency)} / {split.valid ? 'Allocated breakdown' : 'Allocation needs review'}</span></summary>
            {!split.valid && <p className={styles.notice}>The parent bank amount remains in category totals; this allocation is not used.</p>}
            <SourceRows rows={list(split.rows)} {...sourceProps} context="split" />
          </details>)}
        </section>}
        {view === 'cash' && <details className={styles.details}><summary>Card activity<span>{list(report.cash.cardRows).length} records</span></summary><p className={styles.meta}>Card activity is separate from bank cash payments.</p><SourceRows rows={list(report.cash.cardRows)} {...sourceProps} context="card" /></details>}
        <section className={styles.band} aria-label="Warnings"><details className={styles.details}><summary>Unresolved items and warnings <span className={styles.count}>{list(report.warnings).length}</span></summary>
          {list(report.warnings).length ? <ul className={styles.warnings}>{report.warnings.map((warning, index) => <li key={`${warning.code}-${index}`}><AlertTriangle size={15} /><div>{warning.message || words(warning.code)}<small>{[warning.month, warning.sourceId, warning.code].filter(Boolean).join(' / ')}</small></div></li>)}</ul> : <p className={styles.empty}>No warnings returned. Source coverage remains authoritative.</p>}
        </details></section>
        <details className={styles.details} open><summary>Source coverage<span>{words(report.status || 'Not confirmed')}</span></summary>
          <Coverage coverage={report.coverage} />
        </details>
      </>}
    </div>
    {editing && report && isActive && getCategoryTarget(editing) && <ProfitabilityCategoryEditor key={editing.id} row={editing} target={getCategoryTarget(editing)} userId={userId} stale={categoryNeedsRefresh || !!result?.busy} onClose={() => setEditing(null)} onSaved={row => { setEditing(null); notifyKtcExpensesChanged(row.date); setRefresh(value => value + 1); }} />}
    {peek && (report || snapshotsVisited) && isActive && typeof document !== 'undefined' && createPortal(<dialog ref={dialog} className={styles.dialog} aria-label={peek.invoice_id ? 'Invoice evidence' : 'Bill evidence'} onCancel={() => setPeek(null)} onClick={event => { if (event.target === dialog.current) setPeek(null); }}>
      {peek.invoice_id && canInvoice ? <InvoicePeek invoiceId={peek.invoice_id} onClose={() => setPeek(null)} /> : canBill ? <BillPeek row={{ bill_number: peek.ref, vendor: peek.who || peek.label, bill_date: peek.date, bill_total_cents: null, cents: peek.cents, comparison_record: true, source: peek.sourceType, bank_ref: peek.reason }} onClose={() => setPeek(null)} /> : null}
    </dialog>, document.body)}
  </section>;
}
