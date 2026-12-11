'use client';

import React, { useState } from 'react';
import { supabase } from '../lib/supabase';
import StockByProductBoard from './StockByProductBoard';
import styles from './ProfitabilityStockInOut.module.css';

const quantityFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const moneyFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
function monthName(key) {
  return new Date(key + '-01T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function dateName(key) {
  return new Date(key + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
function quantity(q) {
  if (!q) return 'Unavailable';
  const parts = [];
  if (q.lb) parts.push(quantityFormat.format(q.lb) + ' lb');
  if (q.yd) parts.push(quantityFormat.format(q.yd) + ' yd');
  return parts.length ? parts.join(' · ') : '0';
}
function money(value) {
  return Number.isFinite(value) ? moneyFormat.format(value) : 'Unavailable';
}
function payments(row) {
  const p = row && row.vendor_payments;
  if (p && p.status === 'restricted') return 'Restricted';
  return p && p.status === 'available' ? money(p.usd) : 'Unavailable';
}
function hasQuantity(q) { return !!(q && (q.lb || q.yd)); }

function Figures({ items }) {
  return <dl className={styles.figures}>{items.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
  )}</dl>;
}

function Report({ rep }) {
  const [selected, setSelected] = useState('');
  const [showProducts, setShowProducts] = useState(false);
  const months = rep.by_product?.monthly || [];
  const statements = rep.rows || [];
  const rows = statements.map((statement, index) => ({ statement, movement: months[index]?.month === statement.month ? months[index] : months.find(m => m.month === statement.month) }));
  const active = rows.find(r => r.statement.month === selected) || rows[rows.length - 1];
  if (!active) return <p role="status" className={styles.notice}>{rep.baseline?.reason || 'No months are available for this reporting period.'}</p>;

  const wh = rep.warehouse;
  const whOk = !!wh?.ok && rep.baseline?.status !== 'unavailable';
  const partialRead = whOk && !!(wh.not_read || wh.incomplete_receipts || wh.logs_without_date);
  const m = whOk ? active.movement : null;
  const bill = active.statement;
  const asOf = rep.as_of || rep.by_product?.as_of;
  const start = dateName(rep.start_date);
  const inProgress = asOf?.slice(0, 7) === bill.month;
  function valuation(row, field) {
    if (!whOk || !row || partialRead || rep.bills_available === false) return 'Unavailable';
    if (row[field] === undefined && rep.by_product?.money_hidden && field !== 'inventory_cost') return 'Restricted';
    return money(row[field]);
  }
  return <>
    {rep.window_note && <p className={styles.notice}>{rep.window_note}</p>}
    {!whOk && <p role="status" className={styles.notice}><strong>Opening stock unavailable.</strong> {rep.baseline?.reason || wh?.error} Supplier bill and payment figures are shown where available.</p>}
    {partialRead && <p role="status" className={styles.notice}>Warehouse history is incomplete. Quantities cover the dated scans available. Closing-stock values are unavailable until the missing records can be checked.</p>}
    <div className={styles.baseline}><div><span>Opening stock · {start}</span><strong>{quantity(whOk ? rep.opening : null)}</strong></div>
      <div><p>{rep.window_note ? 'Warehouse stock at the start of your reporting window.' : 'Stock already in the warehouse when June began, before the June IH deductions.'}</p>
      {rep.opening?.multiple_order_lines > 0 && <p>{rep.opening.multiple_order_lines} opening scan {rep.opening.multiple_order_lines === 1 ? 'line has' : 'lines have'} multiple order links and counts as on hand pending confirmation.</p>}</div></div>
    <section aria-label="Monthly inventory movement" className={styles.section}>
      <div className={styles.sectionHead}><h3>Month by month</h3>{asOf && <span>Through {dateName(asOf)}</span>}</div>
      <div className={styles.scroll} tabIndex={0} aria-label="Monthly inventory table">
        <table className={styles.table}><thead><tr>
          <th scope="col">Month</th><th scope="col">Opening stock</th><th scope="col">Received</th><th scope="col">Shipped</th>
          <th scope="col">IH deductions</th>
          <th scope="col">Stock left</th><th scope="col">Supplier payments</th><th scope="col">Potential gross profit</th>
        </tr></thead><tbody>{rows.map(({ statement, movement }) => {
          const isSelected = statement.month === bill.month;
          const stock = whOk ? movement : null;
          return <tr key={statement.month} data-selected={isSelected}>
            <th scope="row"><button type="button" aria-pressed={isSelected} onClick={() => setSelected(statement.month)}>{monthName(statement.month)}</button>
              {statement.month === rep.start_date.slice(0, 7) && rep.start_date.slice(-2) !== '01' && <small>From {start}</small>}
              {asOf?.slice(0, 7) === statement.month && <small>Month to date</small>}</th>
            <td>{quantity(stock?.opening)}</td><td>{quantity(stock?.received)}</td><td>{quantity(stock?.shipped)}</td>
            <td>{quantity(stock?.purged)}</td>
            <td>{quantity(stock?.closing)}</td><td>{payments(statement)}</td>
            <td>{valuation(stock, 'possible_profit')}{stock?.valuation_status === 'partial' && Number.isFinite(stock.possible_profit) && !partialRead && rep.bills_available !== false && <small>Priced stock only</small>}</td>
          </tr>;
        })}</tbody></table>
      </div>
    </section>

    <section className={styles.detail} aria-label="Selected month detail">
      <div className={styles.sectionHead}><div><h3>{monthName(bill.month)}</h3>{inProgress && <span>Month to date · through {dateName(asOf)}</span>}</div>
        <label>Report month<select className="nt-light" value={bill.month} onChange={e => setSelected(e.target.value)}>
          {rows.map(({ statement }) => <option key={statement.month} value={statement.month}>{monthName(statement.month)}</option>)}
        </select></label></div>

      <div className={styles.grid}>
        <section className={styles.card}><h4>Where shipments came from</h4>
          <Figures items={[
            ['This month’s receipts', quantity(m?.shipped_current)],
            ['Earlier receipts since the opening date', quantity(m?.shipped_carry)],
            [rep.window_note ? 'Opening stock' : 'Original June 1 stock', quantity(m?.shipped_opening)],
            ...(hasQuantity(m?.shipped_unmatched) ? [['Shipment without matched stock', quantity(m.shipped_unmatched)]] : []),
            ['Total shipped', quantity(m?.shipped)]
          ]}/>
          <p>For each product, place and unit, shipments use this month’s receipts first, earlier receipts second, and the original stock last.</p>
        </section>
        <section className={styles.card}><h4>Supplier bills and payments</h4>
          <Figures items={[
            ['Goods billed this month', rep.bills_available === false ? 'Unavailable' : money(active.movement?.billed_usd)],
            ['Quantity on goods bills', quantity(rep.bills_available === false ? null : active.movement?.billed_quantity)],
            ['Quantity sold on invoices', quantity(bill.sold)],
            ['Payments on goods bills', payments(bill)]
          ]}/>
          <p>USD supplier bills are grouped by bill date. Payments use the date bank or Cash on Hand funds were applied to a goods bill. Payments on mixed bills can include fees. Advances and vendor credits are excluded.</p>
          {rep.bills_available !== false && active.movement?.billed_unknown_lines > 0 && <p>{active.movement.billed_unknown_lines} goods bill {active.movement.billed_unknown_lines === 1 ? 'line has' : 'lines have'} an unrecognized unit. Its dollar amount is included in goods billed.</p>}
          {rep.bills_available !== false && rep.by_product?.bills_per_month?.[bill.month] === 0 && <p>No supplier goods bill was found for this month.</p>}
        </section>
        <section className={styles.card}><h4>Value of stock left</h4>
          <Figures items={[
            ['Estimated selling value', valuation(m, 'estimated_sales_value')],
            ['Estimated inventory cost', valuation(m, 'inventory_cost')],
            ['Potential gross profit', valuation(m, 'possible_profit')]
          ]}/>
          {m?.valuation_status === 'partial' || m?.valuation_status === 'unavailable' ? <p className={styles.coverage}>Missing selling prices or cost rates for {quantity(m.unvalued)}. Estimates cover only stock with both rates.</p> : null}
          <p>Uses the last three months’ average selling prices after applicable shipping. Opening stock uses its starting rates. Later receipts use average supplier costs through this month. Overhead is excluded.</p>
        </section>
      </div>
      {m && <div className={styles.balance}><strong>{inProgress ? 'Stock left to date' : 'Month-end stock'} · {quantity(m.closing)}</strong>
        <span>{quantity(m.closing_opening)} from {rep.window_note ? 'opening stock' : 'June 1 stock'} <span aria-hidden="true"> / </span> {quantity(m.closing_new)} from later receipts</span></div>}
      {m && hasQuantity(m.purged) && <details className={styles.sources}><summary>IH deductions · {quantity(m.purged)}</summary>
        <p>These in-house orders removed stock from the warehouse. Each deduction is counted once in the month it happened.</p>
        <Figures items={[
          [rep.window_note ? 'Deducted from opening stock' : 'Deducted from June 1 stock', quantity(m.purged_opening)],
          ['Deducted from later receipts', quantity(m.purged_new)],
          ...(hasQuantity(m.purged_unmatched) ? [['Without matched stock', quantity(m.purged_unmatched)]] : []),
          ['Total IH deductions', quantity(m.purged)]
        ]}/>
        {bill.ih_orders?.length > 0 && <ul className={styles.orderList}>{bill.ih_orders.map(order =>
          <li key={JSON.stringify([order.date, order.order_id, order.release])}>
            {dateName(order.date)} · {order.release || (order.order_id ? 'Order ' + order.order_id : 'Unidentified IH lines')} · {quantity(order)}
          </li>)}</ul>}
      </details>}
      {hasQuantity(m?.purged_unmatched) && <p className={styles.notice}>Write-offs exceeding available stock: {quantity(m.purged_unmatched)}. Review the warehouse movement for this month.</p>}
    </section>
    <details className={styles.sources}><summary>Warehouse sources and counting rules</summary>
      <p>Opening stock + received − shipped − IH deductions = stock left. Each month’s closing stock becomes the next month’s opening stock. Pounds and yards are tracked separately. A scan assigned to an unshipped order stays in stock.</p>
      <p>Scanned pounds include pallets (about 55 lb each) and roll cores. Bill dates can differ from receipt dates. A bill line without a unit counts as pounds when it is a goods line.</p>
      {whOk && <p>{quantityFormat.format(wh.receipts || 0)} receipts · {quantityFormat.format(wh.lines || 0)} scan lines · {wh.skipped_drafts || 0} drafts excluded · {wh.incomplete_receipts || 0} incomplete receipts · {wh.not_read || 0} unread receipts · {wh.logs_without_date || 0} undated lines. Deleted receipts cannot be counted.</p>}
      {whOk && rep.opening?.by_warehouse?.length > 0 && <Figures items={rep.opening.by_warehouse.map(x=>[x.warehouse,quantity(x)])}/>}
    </details>
    {whOk && rep.bills_available !== false && rep.by_product && <div className={styles.products}>
      <button className={styles.productButton} type="button" aria-expanded={showProducts} onClick={() => setShowProducts(!showProducts)}>{showProducts ? 'Hide product and warehouse detail' : 'View product and warehouse detail'}</button>
      {showProducts && <StockByProductBoard board={rep.by_product} />}
    </div>}
  </>;
}

export default function ProfitabilityStockInOut({ userProfile }) {
  const [state, setState] = useState({ loading: false, error: null, report: null });
  async function load() {
    setState(previous => ({ ...previous, loading: true, error: null }));
    try {
      const session = await supabase.auth.getSession();
      const response = await fetch('/api/accounting/stock-in-out', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (session.data?.session?.access_token || '') },
        body: JSON.stringify({ user_id: userProfile?.id })
      });
      const result = await response.json();
      if (!response.ok || !result.ok || !result.report) throw new Error(result.error || 'The report could not be loaded.');
      setState({ loading: false, error: null, report: result.report });
    } catch (error) {
      setState({ loading: false, error: error.message || 'Could not reach the server.', report: null });
    }
  }
  return <div className={styles.report} data-stock-in-out="1">
    <header className={styles.header}><div><h2>Monthly inventory</h2><p>Goods received, stock shipped, supplier payments and the potential profit on what remains.</p></div>
      <button type="button" className={styles.primary} onClick={load} disabled={state.loading}>{state.loading ? 'Reading warehouse…' : state.report ? 'Refresh monthly report' : 'Load monthly report'}</button></header>
    {state.loading && <p role="status" className={styles.loading}>Reading warehouse receipts, supplier bills and sales. This can take about a minute.</p>}
    {state.error && <p role="alert" className={styles.notice}>{state.error}</p>}
    {state.report && <Report rep={state.report} />}
  </div>;
}
