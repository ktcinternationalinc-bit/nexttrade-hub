'use client';

import React from 'react';
import { FileText } from 'lucide-react';
import styles from './ProfitabilityCashFlowTab.module.css';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const complete = rows => rows.length && rows.every(row => finite(row.cents)) ? rows.reduce((sum, row) => sum + row.cents, 0) : null;

export default function ProfitabilityNexttradeCosts({ rows = [], format, onOpen, canBill }) {
  const invoices = new Map();
  rows.filter(row => row.included && ['nexttrade_invoice_line', 'nexttrade_product_cost'].includes(row.sourceType)).forEach(row => {
    const key = JSON.stringify([row.nextrade_invoice_id, row.currency]);
    if (!invoices.has(key)) invoices.set(key, { key, ref: row.ref, who: row.who, date: row.date, currency: row.currency, sales: [], costs: [] });
    invoices.get(key)[row.sourceType === 'nexttrade_product_cost' ? 'costs' : 'sales'].push(row);
  });
  if (!invoices.size) return null;
  return <section className={styles.band} aria-label="Nextrade order cost breakdown">
    <h3>Nextrade sales less product cost</h3>
    {[...invoices.values()].map(invoice => {
      const sales = complete(invoice.sales), cost = complete(invoice.costs);
      const money = amount => format(amount, invoice.currency);
      const profit = finite(sales) && finite(cost) ? sales - cost : null;
      return <details className={styles.details} key={invoice.key}>
        <summary>{invoice.ref} / {invoice.who || 'Customer unavailable'}<span>{invoice.date} / Profit: {money(profit)}</span></summary>
        <div className={styles.costEvidence}>
          <div className={styles.componentRow}><span>Selected invoice sales, excluding tax</span><strong>{money(sales)}</strong></div>
          <div className={styles.componentRow}><span>Less product cost</span><strong>{money(cost)}</strong></div>
          <div className={styles.componentRow}><span>Nextrade order profit</span><strong>{money(profit)}</strong></div>
          {invoice.costs[0]?.original_invoice_evidence?.observed_url && <a href={invoice.costs[0].original_invoice_evidence.observed_url} target="_blank" rel="noopener noreferrer">Original invoice {invoice.ref}</a>}
          {!finite(cost) && <p className={styles.notice}>Product cost needs linking. Sales are not treated as profit.</p>}
          {invoice.sales.map(sale => {
            const source = invoice.costs.find(row => row.line_index === sale.line_index);
            const evidence = source?.cost_evidence;
            return <details className={styles.details} key={sale.id}>
              <summary>{sale.description || 'Invoice line'}<span>Sales {money(sale.cents)} / Product cost {money(source?.cents)}</span></summary>
              <div className={styles.costEvidence}>
                <p>{source?.reason || 'Product cost from the existing cost setup.'}</p>
                {source?.quantity != null && <p>Original quantity: {source.quantity.toLocaleString('en-US')} {source.unit || ''}{source.product_code ? ` / ${source.product_code}` : ''}</p>}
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
