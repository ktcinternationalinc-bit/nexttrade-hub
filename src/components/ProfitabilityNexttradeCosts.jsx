'use client';

import React, { useState } from 'react';
import { FileText, Link2, Pencil } from 'lucide-react';
import styles from './ProfitabilityCashFlowTab.module.css';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const complete = rows => rows.length && rows.every(row => finite(row.cents)) ? rows.reduce((sum, row) => sum + row.cents, 0) : null;
const firstLine = text => String(text || '').split(/\r?\n/)[0].trim();
const restLines = text => String(text || '').split(/\r?\n/).slice(1).join(' ').trim();
const UNIT_WORDS = { yd: 'yard', lb: 'pound', kg: 'kilogram', t: 'ton', lm: 'linear metre' };
const unitWord = unit => UNIT_WORDS[unit] || unit || 'unit';
const isService = cost => cost?.line_kind === 'service' || cost?.cost_evidence?.method === 'not_applicable';
// NT typed line costs (Max 4 Dec): a cost typed on this line, or the last one typed for the same item.
const typedCost = cost => ['nextrade_typed_line', 'nextrade_last_typed'].includes(cost?.cost_evidence?.method);
const serviceNoCost = cost => isService(cost) && !typedCost(cost);
const LINE_RATE = /^\d{1,9}(\.\d{1,6})?$/;

// NT cost reminders (Max 4 Dec): every order without a product cost says, in plain words, what is missing on
// each line, where to fix it and which button takes you there. Display only: nothing here changes a figure.
export function nexttradeCostFix(cost) {
  if (!cost || isService(cost) || finite(cost.cents)) return null;
  const code = cost.product_code || firstLine(cost.description) || 'this product';
  const unit = cost.cost_unit || cost.unit || null;
  const label = code + (unit ? ' (' + unitWord(unit) + 's)' : '');
  const reason = String(cost.reason || '');
  const mapping = cost.nexttrade_mapping;
  if (!mapping?.group_id && /mapping/i.test(reason)) {
    return { kind: 'link', label, code, unit,
      title: label + ' is not linked to a KTC product yet.',
      steps: ['Click "Link ' + code + ' to a KTC product" below. The Nextrade product costs panel opens at the top of this page.',
        'Stay on "Product groups and rates" and find ' + label + ' in the list (it says Unmapped).',
        'Pick the KTC product it is the same as, or a NextTrade-only group, and save.',
        'Press "Refresh report" at the top of this page.'] };
  }
  if (mapping?.group_id && /compatible source units|missing from existing setup|verified matching unit/i.test(reason)) {
    const group = cost.mapped_group_name || 'its KTC product group';
    const per = unit === 'yd' ? 'per yard (goods kept in yards)' : 'per lb';
    return { kind: 'rate', label, code, unit, group, groupId: mapping.group_id,
      title: label + ' is linked to ' + group + ', but ' + group + ' has no cost per ' + unitWord(unit) + ' yet'
        + (unit === 'yd' ? '. The supplier bills are by weight, and the Hub never guesses pounds-to-yards.' : '.'),
      steps: ['Click "Set the cost on ' + group + '" below. It opens Profitability, Set-up, at the ' + group + ' group.',
        'On the line "When no supplier bill gives a cost, use:", type the cost and choose "' + per + '".',
        'Click "save".',
        'Come back to this page and press "Refresh report".'] };
  }
  return { kind: 'other', label, code, unit,
    title: label + ': ' + (reason || 'no product cost was found.'),
    steps: ['Click "Open Nextrade product costs" below and check the link for ' + label + '.',
      'If the link is right, set the cost on that KTC product group (Profitability, Set-up), then press "Refresh report".'] };
}

// NT sales list flag (Max 4 Dec): for the NextTrade sales rows of one list group, the fix for every counted line that
// has no product cost, read from that line's own product-cost row. Display only.
export function nexttradeSalesCostFixes(saleRows, allRows) {
  const costs = (Array.isArray(allRows) ? allRows : []).filter(row => row?.sourceType === 'nexttrade_product_cost');
  const seen = new Set();
  return (Array.isArray(saleRows) ? saleRows : []).filter(row => row?.included && row.sourceType === 'nexttrade_invoice_line').map(sale => {
    const fix = nexttradeCostFix(costs.find(row => row.nextrade_invoice_id === sale.nextrade_invoice_id && row.line_index === sale.line_index));
    return fix && { ...fix, ref: sale.ref || null };
  }).filter(fix => fix && !seen.has(fix.kind + ':' + fix.label) && seen.add(fix.kind + ':' + fix.label));
}

export function FixBox({ fix, onOpenCosts, onOpenCostGroup, costRange }) {
  const openGroup = fix.kind === 'rate' && typeof onOpenCostGroup === 'function'
    ? () => onOpenCostGroup({ groupId: fix.groupId, productCode: fix.code, unit: fix.unit, from: costRange?.from, to: costRange?.to }) : null;
  return <div className={styles.notice} role="note" data-testid="nt-cost-fix">
    <strong>{fix.title}</strong>
    <ol style={{ margin: '4px 0 4px 18px', padding: 0 }}>{fix.steps.map(step => <li key={step}>{step}</li>)}</ol>
    {openGroup && <button type="button" className={styles.sourceButton} onClick={openGroup}><Pencil size={14} />Set the cost on {fix.group}</button>}
    {fix.kind === 'rate' && !openGroup && <small>You cannot open Profitability, Set-up. Ask someone who can to set the cost on {fix.group}.</small>}
    {fix.kind !== 'rate' && typeof onOpenCosts === 'function' && <button type="button" className={styles.sourceButton} onClick={onOpenCosts}><Link2 size={14} />{fix.kind === 'link' ? 'Link ' + fix.code + ' to a KTC product' : 'Open Nextrade product costs'}</button>}
  </div>;
}

// NT typed line costs (Max 4 Dec): "things that are unknown, we have to enter here manually". One box per line:
// the cost per unit for this line; bills on the same release are shown with a button that fills the box.
function LineCostBox({ source, money, onSave, disabled }) {
  const typed = source.typed_line;
  const [rate, setRate] = useState(typed.kind === 'line' && typed.rate !== null ? String(typed.rate) : '');
  const [saving, setSaving] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState(false);
  const qty = finite(source.quantity) && source.quantity > 0 ? source.quantity : 1;
  const per = typed.unit === 'each' ? 'each' : unitWord(typed.unit);
  const preview = LINE_RATE.test(rate.trim()) ? Math.round(qty * Number(rate.trim()) * 100) : null;
  async function save(value) {
    if (saving || disabled) return;
    if (value !== null && !LINE_RATE.test(value)) { setError('Type the cost as a plain number, for example 563 or 0.15.'); return; }
    setSaving(true); setError('');
    try { await onSave(source, value); setSaved(true); } catch (failure) { setError(failure.message); } finally { setSaving(false); }
  }
  return <form className={styles.costEditor} data-testid="nt-line-cost" aria-label={'Cost for ' + (firstLine(source.description) || 'this line')}
    onSubmit={event => { event.preventDefault(); void save(rate.trim()); }}>
    <h4>Cost for {firstLine(source.description) || 'this line'}</h4>
    <fieldset disabled={saving || disabled}>
      <p className={styles.costHint}>{typed.kind === 'line' ? 'Typed for this line: ' + money(Math.round(typed.rate * qty * 100)) + (qty !== 1 ? ' (' + typed.rate + ' per ' + per + ')' : '') + '.'
        : typed.kind === 'last' ? 'Using the last cost typed for this item: ' + typed.rate + ' per ' + per + (typed.from_invoice ? ' (from ' + typed.from_invoice + ', ' + typed.from_date + ')' : ' (from an earlier invoice)') + '. Type a cost to set this line.'
        : 'No cost entered yet.'}</p>
      {!!(source.release_bills || []).length && <div className={styles.costHint}>Bills on release {source.release_number}:
        {source.release_bills.map(bill => <div key={bill.bill_id} className={styles.costActions}>
          <span>{bill.vendor || 'Vendor'} {bill.bill_number ? '#' + bill.bill_number : ''} / {bill.date} / {money(bill.amount_cents)}{bill.shared_with ? ' (its share of ' + money(bill.share_of_cents) + ', also for ' + bill.shared_with.join(', ') + ')' : ''} / {bill.review_status === 'validated' ? 'validated' : bill.review_status === 'disputed' ? 'disputed' : 'awaiting validation'}</span>
          {Number.isSafeInteger(bill.amount_cents) && bill.review_status !== 'disputed' && <button type="button" className={styles.sourceButton}
            onClick={() => setRate(String(Math.round(bill.amount_cents / qty) / 100))}>Use this bill</button>}
        </div>)}
        <small>A bill is not applied by itself; press Use this bill, then Save.</small></div>}
      <label>Cost per {per} (USD)
        <input className={styles.rateInput} type="text" inputMode="decimal" value={rate} onChange={event => { setRate(event.target.value); setSaved(false); }} placeholder="e.g. 563" />
      </label>
      {preview !== null && <p className={styles.costPreview}>{qty} {per} x {rate.trim()} = <strong>{money(preview)}</strong></p>}
      <div className={styles.costActions}>
        <button type="submit" className={styles.sourceButton}>{saving ? 'Saving…' : 'Save cost'}</button>
        {typed.kind === 'line' && <button type="button" className={styles.sourceButton} onClick={() => void save(null)}>Clear typed cost</button>}
        {saved && <span role="status" className={styles.costSaved}>Cost saved. The report is reloading.</span>}
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </form>;
}

export default function ProfitabilityNexttradeCosts({ rows = [], format, onOpen, canBill, onOpenCosts, onOpenCostGroup, costRange, onSaveLineCost, disabled }) {
  const invoices = new Map();
  rows.filter(row => row.included && ['nexttrade_invoice_line', 'nexttrade_product_cost'].includes(row.sourceType)).forEach(row => {
    const key = JSON.stringify([row.nextrade_invoice_id, row.currency]);
    if (!invoices.has(key)) invoices.set(key, { key, ref: row.ref, who: row.who, date: row.date, currency: row.currency, sales: [], costs: [] });
    invoices.get(key)[row.sourceType === 'nexttrade_product_cost' ? 'costs' : 'sales'].push(row);
  });
  if (!invoices.size) return null;
  const all = [...invoices.values()];
  const missing = all.filter(invoice => !finite(complete(invoice.costs)));
  return <section className={styles.band} aria-label="Nextrade order cost breakdown">
    <h3>Nextrade sales less product cost</h3>
    {missing.length > 0 && <div className={styles.notice} role="status" data-testid="nt-cost-missing-summary">
      <strong>{missing.length} of {all.length} Nextrade orders have no product cost yet, so their profit is not counted.</strong>
      <div>{missing.map(invoice => invoice.ref + ' / ' + (invoice.who || 'Customer unavailable')).join(' · ')}</div>
      <small>Open an order below: it says what is missing on each line, and its button takes you to the place to fix it.</small>
      {typeof onOpenCosts === 'function' && <div><button type="button" className={styles.sourceButton} onClick={onOpenCosts}><Link2 size={14} />Open Nextrade product costs</button></div>}
    </div>}
    {all.map(invoice => {
      const sales = complete(invoice.sales), cost = complete(invoice.costs);
      const money = amount => format(amount, invoice.currency);
      const profit = finite(sales) && finite(cost) ? sales - cost : null;
      const costFor = sale => invoice.costs.find(row => row.line_index === sale.line_index);
      const fixes = invoice.sales.map(sale => nexttradeCostFix(costFor(sale))).filter(Boolean);
      const observedUrl = invoice.costs.find(row => row.original_invoice_evidence?.observed_url)?.original_invoice_evidence.observed_url;
      return <details className={styles.details} key={invoice.key}>
        <summary>{invoice.ref} / {invoice.who || 'Customer unavailable'}<span>{invoice.date} / Profit: {money(profit)}{!finite(cost) ? ' / No product cost yet: open to fix' : ''}</span></summary>
        <div className={styles.costEvidence}>
          <div className={styles.componentRow}><span>Selected invoice sales, excluding tax</span><strong>{money(sales)}</strong></div>
          <div className={styles.componentRow}><span>Less product cost</span><strong>{money(cost)}</strong></div>
          <div className={styles.componentRow}><span>Nextrade order profit</span><strong>{money(profit)}</strong></div>
          {observedUrl && <a href={observedUrl} target="_blank" rel="noopener noreferrer">Original invoice {invoice.ref}</a>}
          {!finite(cost) && <p className={styles.notice}>Product cost needs linking. Sales are not treated as profit.</p>}
          {fixes.map(fix => <FixBox key={fix.kind + ':' + fix.label} fix={fix} onOpenCosts={onOpenCosts} onOpenCostGroup={onOpenCostGroup} costRange={costRange} />)}
          <div data-testid="nt-invoice-copy">
            <strong>Invoice copy stored in the Hub</strong>
            <div className={styles.scroll}><table className={styles.table}>
              <thead><tr><th scope="col">Line</th><th scope="col">Quantity</th><th scope="col">Sales</th><th scope="col">Product cost</th></tr></thead>
              <tbody>{invoice.sales.map(sale => {
                const source = costFor(sale);
                return <tr key={sale.id}>
                  <td>{firstLine(sale.description) || 'Invoice line'}{restLines(sale.description) && <small>{restLines(sale.description)}</small>}</td>
                  <td>{source?.quantity != null ? source.quantity.toLocaleString('en-US') + ' ' + (source.cost_unit || source.unit || '') : 'Not supplied'}</td>
                  <td>{money(sale.cents)}</td>
                  <td>{serviceNoCost(source) ? 'Service, no cost entered' : finite(source?.cents) ? money(source.cents) + (typedCost(source) ? ' (typed)' : '') : 'Missing'}</td>
                </tr>;
              })}</tbody>
            </table></div>
          </div>
          {invoice.sales.map(sale => {
            const source = costFor(sale);
            const evidence = source?.cost_evidence;
            return <details className={styles.details} key={sale.id}>
              <summary>{sale.description || 'Invoice line'}<span>Sales {money(sale.cents)} / {isService(source) ? 'Cost' : 'Product cost'} {serviceNoCost(source) ? 'not entered' : money(source?.cents)}{typedCost(source) ? ' (typed)' : ''}</span></summary>
              <div className={styles.costEvidence}>
                <p>{typedCost(source) ? (source.cost_evidence.method === 'nextrade_typed_line' ? 'Cost typed for this line.' : 'Last cost typed for ' + (firstLine(source.description) || 'this item') + '.') : serviceNoCost(source) ? 'Service line: no cost entered yet, so it counts as $0. Type its cost below.' : source?.reason || 'Product cost from the existing cost setup.'}</p>
                {onSaveLineCost && source?.typed_line && (isService(source) || typedCost(source) || /mapping/i.test(source?.reason || '')) && !source?.nexttrade_mapping?.group_id && !source?.nexttrade_mapping?.nt_group_id
                  && <LineCostBox source={source} money={money} onSave={onSaveLineCost} disabled={disabled} />}
                {source?.quantity != null && <p>Original quantity: {source.quantity.toLocaleString('en-US')} {source.cost_unit || source.unit || ''}{source.product_code ? ` / ${source.product_code}` : ''}{source.mapped_group_name ? ` / Linked to KTC product: ${source.mapped_group_name}` : ''}</p>}
                {evidence && <>
                  <p>Quantity: {evidence.quantity ?? 'Not supplied'} {evidence.unit || ''} / Rate: {finite(evidence.rate_per_unit) ? evidence.rate_per_unit.toFixed(6) : 'Not supplied'} / Product cost: <strong>{money(source.cents)}</strong></p>
                  <p>{evidence.estimate ? 'Estimated product cost' : 'Supplier-bill product allocation'}{evidence.effective_date ? ` / Effective from ${evidence.effective_date}` : ''}</p>
                  {(evidence.bills || []).map((bill, index) => <div className={styles.componentRow} key={`${bill.bill_id}:${index}`}>
                    <span>{bill.vendor} / {bill.description}<small>{bill.date} / {bill.review_status === 'validated' ? 'Validated bill' : 'Awaiting bill validation'}</small></span>
                    {canBill && bill.bill_id ? <button type="button" className={styles.sourceButton} onClick={() => onOpen({ ...source, invoice_id: null, bill_id: bill.bill_id, ref: bill.bill_number, who: bill.vendor, date: bill.date })}><FileText size={14} />Bill {bill.bill_number || 'source'}</button> : <span>{bill.bill_number || 'Bill reference unavailable'}</span>}
                  </div>)}
                  {(evidence.allocations || []).map((allocation, index) => <p key={`${allocation.bill_line_id}:${index}`}>Product portion already included in order cost: {money(allocation.allocated_cents)}. No second expense deduction for this portion.</p>)}
                  {evidence.history_hidden && <p className={styles.notice}>Some cost evidence is outside your permitted history.</p>}
                </>}
              </div>
            </details>;
          })}
        </div>
      </details>;
    })}
  </section>;
}
