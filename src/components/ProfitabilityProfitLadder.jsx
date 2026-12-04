'use client';

// Profit ladder (Max 4 Dec 2026): sales -> product profit -> transport profit -> KTC order profit
// -> NextTrade -> total order profit -> internal operating result, one readable block.
// DISPLAY ONLY: every amount comes from the loaded report totals (see profitability-profit-ladder.js).
import React from 'react';
import { buildProfitLadder } from '../lib/profitability-profit-ladder';
import styles from './ProfitabilityProfitLadder.module.css';

const SIGN = { 1: '+', '-1': '−', 0: '=' };

function Amount({ entry, format, currency }) {
  if (entry.value === null) {
    return <span className={styles.missing}>{entry.missing === 'incomplete' ? 'Not complete yet' : entry.missing === 'not_supplied' ? 'Not supplied' : 'Not available'}</span>;
  }
  return <span className={styles.amount}>{format(entry.value, currency)}{entry.partial && <small className={styles.partial}>known so far</small>}</span>;
}

function Line({ entry, result, format, currency, onOpenMetric }) {
  const sign = result ? '=' : SIGN[entry.sign];
  const label = <>{entry.label}</>;
  const target = entry.open || entry.key;
  return <tr className={result ? styles.result : entry.subtotal ? styles.subtotal : entry.pending ? styles.pending : undefined}>
    <td className={styles.sign} aria-hidden="true">{sign}</td>
    <th scope="row">{onOpenMetric && target
      ? <button type="button" className={styles.link} aria-label={'Profit ladder: show the records behind ' + entry.label} onClick={() => onOpenMetric(target)}>{label}</button>
      : label}</th>
    <td className={styles.value}><Amount entry={entry} format={format} currency={currency} /></td>
  </tr>;
}

export default function ProfitabilityProfitLadder({ totals, options, currency = 'USD', format, onOpenMetric, onReviewNextradeCosts, onSetNextradeCosts }) {
  const ladder = buildProfitLadder(totals, options);
  if (!ladder) return null;
  const pending = ladder.nexttrade_pending_sales_cents;
  return <div className={styles.ladder} role="region" aria-label="Profit ladder">
    <h3>From sales to profit</h3>
    <p className={styles.intro}>Each step starts from the line above it. Every amount is the same total shown in the cards below; click a line to see the records behind it.</p>
    <div className={styles.steps}>{ladder.steps.map(step => <div className={styles.step} key={step.key} data-step={step.key}>
      <h4>{step.title}</h4>
      <table className={styles.table}><tbody>
        {step.lines.map((entry, index) => <Line key={step.key + ':' + index} entry={entry} format={format} currency={currency} onOpenMetric={onOpenMetric} />)}
        <Line entry={step.result} result format={format} currency={currency} onOpenMetric={onOpenMetric} />
      </tbody></table>
      {step.key === 'nexttrade' && Number.isFinite(pending) && pending !== 0 && <p className={styles.warn}>
        <strong>{format(pending, currency)} of NextTrade sales still have no product cost.</strong> Their profit is not counted yet, so NextTrade profit, total order profit and the operating result are known so far only.{' '}
        {onReviewNextradeCosts && <button type="button" className={styles.link} onClick={onReviewNextradeCosts}>See which NextTrade lines have no cost</button>}
        {onSetNextradeCosts && <>{' '}<button type="button" className={styles.link} onClick={onSetNextradeCosts}>Set NextTrade costs now</button></>}
      </p>}
      {step.partial && step.key !== 'nexttrade' && <p className={styles.hint}>Some orders still miss a cost, so this step shows what is known so far.</p>}
      {step.adds_up === false && <p className={styles.hint}>These known-so-far figures cover different orders, so they do not subtract exactly. Click a line to see which orders are missing a figure.</p>}
      {step.note && <p className={styles.hint}>{step.note}</p>}
    </div>)}</div>
  </div>;
}
