'use client';

import React, { useState } from 'react';
import { FileText, X } from 'lucide-react';
import { orderCostGroups, orderMetricDetail, costStatus } from '../lib/profitability-order-costs';
import { sourceLabel } from '../lib/profitability-cash-drilldown';
import styles from './ProfitabilityCashFlowTab.module.css';

const numeric = value => typeof value === 'number' && Number.isFinite(value);
// Same rule the server applies to a typed cost (profitability route, correct_line_cost).
const RATE_PATTERN = /^(?:\d{1,4}(?:\.\d{1,9})?|\.\d{1,9})$/;
const quantity = value => numeric(value) ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 5 }).format(value) : 'Not supplied';
function Expand({ title, children }) {
  const [open, setOpen] = useState(false);
  return <details className={styles.details} onToggle={event => setOpen(event.currentTarget.open)}><summary>{title}</summary>{open && children}</details>;
}

function CostEditor({ row, onSave, disabled }) {
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState('');
  const [rate, setRate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const correction = row.cost_correction;
  function edit() {
    setDescription(row.description || row.product || '');
    setRate(correction.rate == null ? '' : String(correction.rate));
    setSaved(false);
    setError('');
    setEditing(true);
  }
  async function save(event) {
    event.preventDefault();
    if (saving || disabled) return;
    const typed = rate.trim();
    if (correction.rate_editable && typed && !RATE_PATTERN.test(typed)) {
      setError('Enter the cost as a plain number, for example 0.60. Leave it empty to use the source cost.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(row, description, correction.rate_editable ? typed || null : correction.rate == null ? null : String(correction.rate));
      setEditing(false);
      setSaved(true);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }
  const unit = row.unit_cost_unit;
  const rateMoney = value => new Intl.NumberFormat('en-US', { style: 'currency', currency: row.currency || 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(value);
  // Quantity the cost rate is multiplied by: pounds for /lb, otherwise the amount divided by the current rate.
  const costQuantity = unit === 'lb' && numeric(row.shipping_weight_lb) ? row.shipping_weight_lb
    : numeric(row.cents) && numeric(row.unit_cost) && row.unit_cost > 0 ? row.cents / 100 / row.unit_cost : null;
  const typedRate = RATE_PATTERN.test(rate.trim()) ? Number(rate.trim()) : null;
  const current = numeric(row.unit_cost) ? `${rateMoney(row.unit_cost)}/${unit}` : 'not set';
  if (!editing) return <div className={styles.costActions}>
    <button type="button" className={styles.sourceButton} disabled={disabled} onClick={edit}>Edit product and cost</button>
    {saved && <span role="status" className={styles.costSaved}>Correction saved.</span>}
    {saved && disabled && <span className={styles.costHint}>Reloading the report with the new cost…</span>}
  </div>;
  const hintId = `cost-hint-${row.id}`;
  return <form className={styles.costEditor} onSubmit={save} aria-label="Edit product and cost">
    <h4>Edit product and cost</h4>
    <fieldset disabled={saving || disabled}>
      {correction.rate_editable ? <div>
        <label>Entered cost ({row.currency}/{unit})
          <input className={styles.rateInput} type="text" inputMode="decimal" value={rate} onChange={event => setRate(event.target.value)} placeholder="Use source cost" aria-describedby={hintId} autoFocus />
        </label>
        <p className={styles.costHint} id={hintId}>Cost per unit now: <strong>{current}</strong>. Type the cost per {unit} for this invoice line, or leave it empty to go back to the source cost.</p>
      </div> : <p className={styles.costHint}>Cost comes from linked purchases. Open the supporting bill to review it.</p>}
      {correction.rate_editable && typedRate != null && numeric(costQuantity) && <p className={styles.costPreview} aria-live="polite">
        New product cost: {quantity(costQuantity)} {unit} × {rateMoney(typedRate)}/{unit} = <strong>{rateMoney(Math.round(costQuantity * typedRate * 100) / 100)}</strong>
        {numeric(row.cents) && <> (now {rateMoney(row.cents / 100)})</>}
      </p>}
      <label>Product description <span className={styles.costHint}>(change only if the name is wrong)</span>
        <input className={styles.descriptionInput} value={description} onChange={event => setDescription(event.target.value)} required maxLength={300} />
      </label>
      <div className={styles.costActions}>
        <button className={styles.sourceButton} type="submit">{saving ? 'Saving…' : 'Save correction'}</button>
        <button className={styles.sourceButton} type="button" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function CostCalculation({ row, format, onOpen, canBill, onSaveCost, disabled }) {
  const evidence = row.cost_evidence || {};
  const bills = evidence.bills || [];
  const money = value => format(value, row.currency);
  const averaged = evidence.allocation_kind === 'purchase_average' && (bills.length > 0 || evidence.history_hidden);
  const receiptCost = evidence.allocation_kind === 'receipt_inbound';
  const productCost = row.category === 'base_cost';
  const perUnit = productCost && numeric(row.unit_cost) && row.unit_cost_unit
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: row.currency, maximumFractionDigits: 9 }).format(row.unit_cost) : null;
  return <div className={styles.costEvidence}>
    <p><strong>{row.description || row.product || 'Product line'}</strong><small>Release: {row.release || 'Not supplied'} / {row.who || 'Customer unavailable'} / Weight: {quantity(row.shipping_weight_lb)} lb</small></p>
    <p className={styles.notice}>{costStatus(row)}{averaged && '. Supporting purchases establish a rate; they are not proof that these exact goods shipped on this order.'}</p>
    {productCost && <p>Cost per unit: <strong>{perUnit ? `${perUnit}/${row.unit_cost_unit}` : 'Unavailable'}</strong></p>}
    {productCost && onSaveCost && row.cost_correction && row.unit_cost_unit &&
      <CostEditor row={row} onSave={onSaveCost} disabled={disabled} />}
    {evidence.method === 'window' && <p>Method: quantity-weighted purchase average from the 90 days up to the invoice date.</p>}
    {evidence.method === 'last_purchase' && <p>Method: most recent linked purchase before the invoice date.</p>}
    {evidence.method === 'assumed_earliest' && <p>Method: assumed rate from the earliest recorded purchase window; not a shipment-matched cost.</p>}
    {evidence.method === 'release' && <p>Method: linked purchase lines on this release, allocated to the product quantity.</p>}
    {evidence.source && <p>Source: {evidence.source}</p>}
    {evidence.supplier_origin && <p><strong>Supplier bill pool: {evidence.supplier_origin === 'HOUSTON' ? 'Texas (1002)' : evidence.supplier_origin === 'CANADA' ? 'Canada (1001)' : evidence.supplier_origin}</strong></p>}
    {receiptCost ? <>
      <p>Validated bills: <strong>{money(evidence.confirmed_cents)}</strong> + unreviewed bills: <strong>{money(evidence.unreviewed_cents)}</strong> + estimated remainder: <strong>{money(evidence.estimated_cents)}</strong> = <strong>{money(row.cents)}</strong></p>
      <p>Order receipt weight: <strong>{quantity(evidence.original_scan_in_weight_lb)} lb</strong> from the original warehouse scan-in. Each inbound load uses its own bill and received weight.</p>
      <p>This product line receives {quantity(evidence.invoice_presentation_weight_lb)} / {quantity(evidence.presentation_total_weight_lb)} lb of the fixed order cost of <strong>{money(evidence.order_cost_cents)}</strong>. Invoice weight only divides that order total; it does not change the inbound cost rate.</p>
      <p className={styles.meta}>Warehouse evidence as of {evidence.source_generated_at || 'date unavailable'}. Unreviewed bills are provisional costs, not permission to pay a wire.</p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label="Inbound receipt cost allocations"><table className={styles.table}>
        <thead><tr><th>Receipt</th><th>Bill</th><th>Review</th><th>This line's cost</th></tr></thead>
        <tbody>{(evidence.allocations || []).map(part => {
          const bill = bills.find(item => item.bill_id === part.bill_id);
          return <tr key={part.id}><td>{part.receipt_id}</td><td>{canBill && bill ? <button type="button" className={styles.sourceButton} onClick={() => onOpen({ ...row, invoice_id: null, bill_id: bill.bill_id, ref: bill.bill_number || '', who: bill.vendor, date: bill.date })}><FileText size={14} />{bill.bill_number || 'Open bill'}</button> : bill?.bill_number || 'Restricted bill'}<small>{bill?.vendor}</small></td><td>{part.review_status === 'validated' ? 'Validated' : 'Unreviewed'}</td><td className={styles.numeric}>{money(part.actual_cents)}</td></tr>;
        })}</tbody>
      </table></div>
    </> : evidence.allocation_kind !== 'confirmed_coverage' && (!productCost || row.unit_cost_unit !== 'yd' && row.unit_cost_unit !== 'lm') && numeric(evidence.pool_cost_cents) && evidence.pool_weight_lb > 0 ? <>
      <p>Purchase {row.category === 'commission' ? 'commission' : 'cost'} pool: <strong>{money(evidence.pool_cost_cents)}</strong> / {quantity(evidence.pool_weight_lb)} lb = <strong>${evidence.rate_per_lb.toFixed(6)}/lb</strong></p>
      <p>{quantity(evidence.weight_lb)} lb x ${evidence.rate_per_lb.toFixed(6)}/lb = <strong>{money(row.cents)}</strong> allocated to this product line.<small>The allocation uses the unrounded rate; displayed dollars are rounded to cents.</small></p>
    </> : evidence.allocation_kind === 'confirmed_coverage' ? <p>Bill-covered amount: {money(evidence.actual_cents)} + estimated remainder: {money(evidence.estimated_cents)} = <strong>{money(row.cents)}</strong><small>Covered quantity: {quantity(evidence.covered_quantity)}; estimated quantity: {quantity(evidence.estimated_quantity)} {evidence.unit || ''}</small></p>
      : row.category === 'inbound_allowance' ? <p>{row.cents === 0 ? 'No inbound allowance applied.' : `${quantity(row.shipping_weight_lb)} lb x $0.02/lb inbound allowance`} = <strong>{money(row.cents)}</strong></p>
        : <p>Amount allocated to this product line: <strong>{money(row.cents)}</strong>{numeric(evidence.release_total_cents) && <small>Release component total: {money(evidence.release_total_cents)} / total allocation weight: {quantity(evidence.allocation_weight_lb)} lb. Product lines share release costs by weight, with cent rounding.</small>}</p>}
    {row.included_shipping_cost && <p className={styles.meta}>Included CNF transport cost: deducted in product profit and total order costs once; not deducted again in transport profit.</p>}
    {numeric(row.estimate_before_bill_cents) && <p>{receiptCost ? 'Estimate under current rules (not a frozen original)' : 'Before bill'}: {money(row.estimate_before_bill_cents)} / Change: {money(row.bill_variance_cents)}</p>}
    {evidence.history_hidden && <p className={styles.notice}>Some purchase evidence is outside your permitted history. The full calculation cannot be reconstructed from the visible bills alone.</p>}
    {!!bills.length && <div className={styles.scroll} tabIndex={0} role="region" aria-label="Supporting cost bills"><table className={styles.table}>
      <thead><tr><th>Bill / vendor</th><th>Description</th><th>Review</th><th>Source weight</th><th>{receiptCost ? 'Allocated to this product line' : averaged ? 'Amount in purchase pool' : 'Source bill amount'}</th></tr></thead>
      <tbody>{bills.map((bill, index) => <tr key={`${bill.bill_id}-${index}`}>
        <td>{canBill && bill.bill_id ? <button type="button" className={styles.sourceButton} onClick={() => onOpen({ ...row, invoice_id: null, bill_id: bill.bill_id, ref: bill.bill_number || '', who: bill.vendor, date: bill.date })}><FileText size={14} />Bill {bill.bill_number || index + 1}</button> : `Bill ${bill.bill_number || index + 1}`}<small>{bill.vendor}</small><small>{bill.date}</small></td>
        <td>{bill.description || sourceLabel(row.category)}</td><td>{bill.review_status === 'validated' ? 'Validated bill' : bill.review_status === 'disputed' ? 'Disputed bill' : 'Awaiting validation'}{averaged && <small>Order allocation remains estimated</small>}</td>
        <td>{numeric(bill.weight_lb) ? `${quantity(bill.weight_lb)} lb` : 'Not applicable'}</td><td className={styles.numeric}>{money(bill.amount_cents)}{numeric(bill.release_share_cents) && <small>Release share: {money(bill.release_share_cents)}</small>}</td>
      </tr>)}</tbody>
    </table></div>}
    {!bills.length && <p className={styles.meta}>{evidence.history_hidden ? 'Bill details restricted by history access.' : 'No supporting bill detail supplied for this cost. This is not evidence of payment.'}</p>}
  </div>;
}

export function UnreviewedBillCosts({ rows, format, onOpen, canInvoice, canBill }) {
  return <div aria-label="Costs awaiting bill review">
    <p className={styles.notice}>Already included in total order costs, not an additional expense. These allocations rely on bills awaiting validation or under dispute. The period follows the customer invoice date; supporting bills may be older.</p>
    {rows.map(row => {
      const evidence = row.cost_evidence || {};
      const bills = [...new Map((evidence.bills || []).filter(b => b.review_status !== 'validated').map(b => [b.bill_id, b])).values()];
      const unresolvedIds = (row.bill_ids || []).filter(id => !(evidence.bills || []).some(b => b.bill_id === id));
      if (!evidence.history_hidden) unresolvedIds.forEach(id => bills.push({ bill_id: id }));
      return <section key={row.id} className={styles.reviewCost}>
        <div className={styles.componentRow}><strong>{row.ref} / {row.release || 'No release'} / {row.who || 'Customer unavailable'} / {sourceLabel(row.category)}</strong><strong>{format(row.contribution_cents, row.currency)}</strong></div>
        <p>{row.description || row.product}<small>{row.date} / {row.who} / {row.bill_review_status === 'disputed' ? 'Disputed bill evidence' : 'Awaiting bill validation'}</small></p>
        {numeric(row.estimate_before_bill_cents) && <p>Previous estimate: {format(row.estimate_before_bill_cents, row.currency)} / Change: {format(row.bill_variance_cents, row.currency)}</p>}
        {bills.map(bill => <div key={bill.bill_id} className={styles.componentRow}>
          <span><strong>Bill {bill.bill_number || 'reference unavailable'}</strong><small>{bill.vendor || 'Vendor not supplied'} / {bill.date || 'Date not supplied'} / {bill.review_status === 'disputed' ? 'Disputed' : 'Awaiting validation'}</small></span>
          {canBill && bill.bill_id && <button type="button" className={styles.sourceButton} onClick={() => onOpen({ ...row, invoice_id: null, bill_id: bill.bill_id, ref: bill.bill_number || '', who: bill.vendor, date: bill.date, review_bill: true })}><FileText size={14} />Open bill to review{bill.bill_number ? ` ${bill.bill_number}` : ''}</button>}
        </div>)}
        {!canBill && <p className={styles.notice}>Bill access is required to review the source records.</p>}
        {!bills.length && <p className={styles.notice}>{evidence.history_hidden ? 'Supporting bills are outside your permitted history.' : 'Supporting bill references are unavailable; this cost cannot be confirmed here.'}</p>}
        <Expand title="Calculation and supporting evidence"><CostCalculation row={row} format={format} onOpen={onOpen} canBill={canBill} /></Expand>
        {canInvoice && row.invoice_id && <button type="button" className={styles.sourceButton} onClick={() => onOpen(row)}><FileText size={14} />Invoice {row.ref}</button>}
      </section>;
    })}
    {!rows.length && <p className={styles.empty}>No included costs awaiting bill review in this period.</p>}
  </div>;
}

export default function ProfitabilityOrderCosts({ rows, format, onOpen, canInvoice, canBill, selectedRows, selectedLabel, onSaveCost, disabled }) {
  const [selectedMetric, setSelectedMetric] = useState(null);
  const orders = orderCostGroups(rows);
  const selectedKeys = selectedRows ? new Set(selectedRows.filter(row => row.sourceType === 'invoice_line').map(row => JSON.stringify([row.invoice_id || row.sourceId, row.release || '', row.currency]))) : null;
  return <div aria-label="Order cost breakdown">
    {orders.filter(order => !selectedKeys || selectedKeys.has(order.key)).map(order => {
      const byCost = new Map();
      order.costRows.forEach(row => { if (!byCost.has(row.category)) byCost.set(row.category, []); byCost.get(row.category).push(row); });
      const money = value => format(value, order.currency);
      const costs = order.costRows;
      const shippingCosts = costs.filter(row => ['trucking_cost', 'freight_cost', 'shipping_other', 'shipping_combined_share'].includes(row.category));
      const transportCost = shippingCosts.every(row => numeric(row.cents)) ? shippingCosts.reduce((sum, row) => sum + row.cents, 0) : null;
      const margin = component => {
        const parts = order.rows.filter(row => row.profit_component === component);
        return parts.length && parts.every(row => row.profit_component_known !== false && numeric(row.signed_cents)) ? parts.reduce((sum, row) => sum + row.signed_cents, 0) : null;
      };
      const separatelyDeducted = shippingCosts.filter(row => !row.included_shipping_cost);
      const separateTransportCost = separatelyDeducted.every(row => numeric(row.cents)) ? separatelyDeducted.reduce((sum, row) => sum + row.cents, 0) : null;
      const selectedAmount = selectedRows?.filter(row => JSON.stringify([row.invoice_id || row.sourceId, row.release || '', row.currency]) === order.key).reduce((sum, row) => sum + (row.contribution_cents || 0), 0);
      const detail = selectedMetric?.key === order.key ? orderMetricDetail(order, selectedMetric.metric) : null;
      const metricButton = (metric, label, value) => <button type="button" className={styles.metricButton}
        aria-label={`${order.ref} ${label} breakdown`} aria-expanded={selectedMetric?.key === order.key && selectedMetric.metric === metric}
        onClick={() => setSelectedMetric(previous => previous?.key === order.key && previous.metric === metric ? null : { key: order.key, metric })}>{money(value)}</button>;
      return <section key={order.key} className={styles.shipment} aria-label={`${order.ref || 'Invoice'} shipment profitability`}>
        <header className={styles.header}>
          <div><h3>{order.customer}</h3><div className={styles.meta}>Release {order.release || 'not supplied'} / {order.rows[0]?.date}</div></div>
          {canInvoice && order.rows[0]?.invoice_id ? <button type="button" className={styles.sourceButton} onClick={() => onOpen(order.rows[0])}><FileText size={15} />Invoice {order.ref}</button> : <strong>{order.ref || 'Invoice unavailable'}</strong>}
        </header>
        <div aria-label={`${order.ref || 'Invoice'} invoice amounts`}>
          <div className={styles.componentRow}><strong>Total invoice amount</strong><strong>{money(order.invoiceCents)}</strong></div>
          <div className={styles.componentRow}><span>Goods sales</span><span>{money(order.goodsCents)}</span></div>
          <div className={styles.componentRow}><span>Shipping charged to customer</span><span>{money(order.shippingCents)}</span></div>
        </div>
        {selectedLabel && !['Goods sales', 'Shipping charged', 'Total sales'].includes(selectedLabel) && <div className={styles.componentRow}><span>{selectedLabel}</span><strong>{money(selectedAmount)}</strong></div>}
        <dl className={styles.shipmentMetrics}>
          <div><dt>Gross product P&amp;L</dt><dd>{metricButton('gross', 'Gross product P&L', order.grossProductCents)}</dd><small>Goods less supplier cost and included CNF transport</small></div>
          <div><dt>Shipment expenses</dt><dd>{metricButton('expenses', 'Shipment expenses', order.shipmentExpenseCents)}</dd><small>Commission, inbound, bond and brokerage</small></div>
          <div><dt>Transport P&amp;L</dt><dd>{metricButton('transport', 'Transport P&L', order.transportProfitCents)}</dd><small>Shipping charged less separately deducted transport costs</small></div>
          <div><dt>Net shipment P&amp;L</dt><dd>{metricButton('net', 'Net shipment P&L', order.profitCents)}</dd><small>Gross product P&amp;L - shipment expenses + transport P&amp;L</small></div>
        </dl>
        {detail && <section className={styles.orderSummary} aria-label={`${order.ref} ${detail.label} calculation`}>
          <header className={styles.header}><h3>{detail.label} / {order.ref} / {order.customer}</h3>
            <button type="button" className={styles.iconButton} aria-label={`Close ${order.ref} calculation`} title="Close calculation" onClick={() => setSelectedMetric(null)}><X size={16} /></button></header>
          {detail.components.map((component, index) => <div className={styles.componentRow} key={`${component.label}-${index}`}>
            <span>{component.sign < 0 ? '- ' : index ? '+ ' : ''}{component.label}</span><strong>{money(component.value)}</strong>
          </div>)}
          <div className={styles.componentRow}><strong>= {detail.label}</strong><strong>{money(detail.value)}</strong></div>
          {!numeric(detail.value) && <p className={styles.notice}>This result is not available while required costs or profit evidence remain unknown. Missing amounts are not zero.</p>}
          {!!detail.revenueRows.length && <Expand title="Customer invoice lines">
            {detail.revenueRows.map(row => <div key={row.id} className={styles.componentRow}><span>{row.description || row.product || sourceLabel(row.category)}<small>{sourceLabel(row.category)} / {row.ref}</small></span><strong>{money(row.cents)}</strong></div>)}
          </Expand>}
          {detail.rows.map(row => <Expand key={row.id} title={<>{sourceLabel(row.category)} / {row.description || row.product || 'Product line'}<span>{money(row.cents)} / {costStatus(row)}</span></>}>
            <CostCalculation row={row} format={format} onOpen={onOpen} canBill={canBill} onSaveCost={onSaveCost} disabled={disabled} />
          </Expand>)}
          {selectedMetric.metric === 'transport' && order.includedTransportCents > 0 && <p className={styles.notice}>{money(order.includedTransportCents)} of CNF transport is already deducted in gross product P&amp;L. It is not deducted here again.</p>}
          <p className={styles.meta}>These amounts are already in the shipment totals, not additional deductions. Company operating expenses remain separate.</p>
        </section>}
        <p className={styles.meta}>Shipment costs only; company operating expenses remain separate. Costs may include estimates.</p>
        <Expand title={`${order.ref || 'Invoice'} / Cost breakdown and supporting bills`}>
        <div className={styles.orderSummary}>
          <div className={styles.componentRow}><strong>Goods sales</strong><span>{money(order.goodsCents)}</span></div>
          <div className={styles.componentRow}><strong>Shipping charged to customer</strong><span>{money(order.shippingCents)}</span></div>
          {[...byCost].map(([category, componentRows]) => {
            const total = componentRows.every(row => numeric(row.cents)) ? componentRows.reduce((sum, row) => sum + row.cents, 0) : null;
            const status = [...new Set(componentRows.map(costStatus))].join(' / ');
            return <Expand key={category} title={<>{sourceLabel(category)}<span>{money(total)} / {status}</span></>}>
              {componentRows.map(row => <CostCalculation key={row.id} row={row} format={format} onOpen={onOpen} canBill={canBill} onSaveCost={onSaveCost} disabled={disabled} />)}
            </Expand>;
          })}
          <div className={styles.componentRow}><strong>Total order costs</strong><span>{money(order.costCents)}{order.costCents === null && <small>Known costs: {money(order.knownCostCents)}</small>}</span></div>
          <div className={styles.componentRow}><strong>Product profit</strong><span>{money(margin('goods'))}</span></div>
          <div className={styles.componentRow}><strong>Transport profit</strong><span>{money(order.shippingCents)} charged - {money(separateTransportCost)} separately deducted transport costs = <strong>{money(margin('transport'))}</strong></span></div>
          <div className={styles.componentRow}><strong>Total order profit</strong><span>{money(order.goodsCents)} + {money(order.shippingCents)} - {money(order.costCents)} = <strong>{money(order.profitCents)}</strong></span></div>
          <p className={styles.meta}>Trucking and freight within order costs: {money(transportCost)}. Included once, not added again.</p>
          {order.rows.some(row => row.cnf_shipping_included) && <p className={styles.notice}>CNF: included transport costs reduce product profit. Additional customer shipping charges contribute to transport profit; the included transport cost is not deducted twice.</p>}
        </div>
        </Expand>
      </section>;
    })}
    {!orders.length && <p className={styles.empty}>No included order records in this period.</p>}
  </div>;
}
