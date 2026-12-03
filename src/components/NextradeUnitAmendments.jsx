'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ScanEye } from 'lucide-react';
import styles from './NextradeInvoicesPanel.module.css';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function readRequest(text) {
  let body;
  try { body = JSON.parse(text.trim()); } catch { throw new Error('Paste a valid correction request in JSON format.'); }
  if (body?.company_id !== 'NEXTRADE_BOOKS' || body.action !== 'amend_units'
    || !Array.isArray(body.amendments) || body.amendments.length < 1 || body.amendments.length > 20
    || new TextEncoder().encode(JSON.stringify(body.amendments)).length > 65536) {
    throw new Error('Use a Nextrade invoice unit correction request with 1 to 20 lines, up to 64 KiB.');
  }
  return body.amendments;
}

async function review(request, amendments, signal) {
  const { rows } = await request({ action: 'review_units', amendments }, signal);
  if (!Array.isArray(rows) || rows.length !== amendments.length || !rows.every((row, index) => {
    const item = amendments[index];
    return row?.invoice_id === item?.invoice_id && row?.invoice_number === item?.invoice_number
      && row.line_position === item.line_position && row.product_code === item.product_code
      && typeof row.customer === 'string' && row.customer.trim().length > 0
      && row.captured_unit === item.old_unit && row.proposed_unit === item.new_unit
      && typeof row.already_recorded === 'boolean' && row.effective_unit === (row.already_recorded ? item.new_unit : item.old_unit);
  })) throw new Error('The invoice review was incomplete. Review the request again.');
  return rows;
}

export default function NextradeUnitAmendments({ request, disabled, onSaved }) {
  const [draft, setDraft] = useState(''), [reviewed, setReviewed] = useState(null);
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [saved, setSaved] = useState(null);
  const pending = useRef(null), mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pending.current?.kind === 'review') pending.current.controller.abort();
    };
  }, []);

  async function run(save) {
    if (!mounted.current || disabled || pending.current || (save && !reviewed?.rows.some(row => !row.already_recorded))) return;
    const controller = new AbortController();
    const operation = { kind: save ? 'save' : 'review', controller };
    const savedRows = reviewed?.rows, invalidate = onSaved;
    pending.current = operation;
    setBusy(save ? 'save' : 'review'); setError(''); setSaved(null);
    try {
      const amendments = save ? reviewed.amendments : readRequest(draft);
      if (!save) setReviewed(null);
      let receipt;
      if (save) {
        receipt = await request({ action: 'amend_units', amendments }, controller.signal);
        if (!Number.isInteger(receipt.inserted) || receipt.inserted < 0 || receipt.inserted > amendments.length
          || !Array.isArray(receipt.amendment_ids) || receipt.amendment_ids.length !== amendments.length
          || new Set(receipt.amendment_ids).size !== amendments.length || !receipt.amendment_ids.every(id => uuid.test(id))) {
          throw new Error('The save response was incomplete.');
        }
        if (mounted.current) setSaved(receipt);
      }
      if (!mounted.current) return;
      operation.kind = 'review';
      const rows = await review(request, amendments, controller.signal);
      if (save && rows.some(row => !row.already_recorded)) throw new Error('The saved units could not be verified on the invoices.');
      if (mounted.current && !controller.signal.aborted) setReviewed({ amendments, rows });
    } catch (failure) {
      if (mounted.current && !controller.signal.aborted) {
        setReviewed(null);
        setError([failure.message, save && 'Review the request again to check the current units.'].filter(Boolean).join(' '));
      }
    } finally {
      if (pending.current === operation) pending.current = null;
      if (mounted.current && !controller.signal.aborted) setBusy('');
      // A failed response can still follow a committed save; invalidate even after navigation.
      if (save) invalidate(savedRows);
    }
  }
  const locked = Boolean(busy) || disabled;
  const count = reviewed?.rows.filter(row => !row.already_recorded).length ?? 0;
  return <details className={styles.amendments}>
    <summary>Invoice unit corrections</summary>
    <label className={styles.amendmentInput}>Reviewed correction request (JSON)
      <textarea rows={4} value={draft} disabled={locked} spellCheck={false}
        onChange={event => { setDraft(event.target.value); setReviewed(null); setError(''); setSaved(null); }} />
    </label>
    <button type="button" className={styles.button} disabled={locked || !draft.trim()} onClick={() => run(false)}>
      <ScanEye size={16} aria-hidden="true" />{busy === 'review' ? 'Checking invoice lines…' : 'Review invoice lines'}</button>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {saved && <p role="status" className={styles.success}>The Hub recorded {saved.inserted} new {saved.inserted === 1 ? 'correction' : 'corrections'}.
      <small>Confirmation IDs {saved.amendment_ids.join(', ')}</small></p>}
    {reviewed && <>
      <div className={styles.scroll} role="region" aria-label="Reviewed unit corrections" tabIndex={0}>
        <table className={styles.totals}><thead><tr>{['Invoice / customer', 'Quantity', 'Unit price (USD)', 'Charge', 'Captured unit', 'Current costing unit', 'Confirmed unit', 'Owner confirmation'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{reviewed.rows.map(row => <tr key={row.invoice_id + ':' + row.line_position}>
            <th scope="row">{row.invoice_number}<small>{row.customer}</small><small>{row.invoice_date} · {row.product_code} · Line {row.line_position}</small></th>
            <td>{row.quantity}</td><td>{row.unit_price}</td><td>{usd.format(row.amount)}</td>
            <td>{row.captured_unit}</td><td>{row.effective_unit}</td><td>{row.proposed_unit}</td>
            <td>{row.statement}<small>{row.confirmed_date} · {row.reference}</small></td>
          </tr>)}</tbody></table>
      </div>
      {count ? <button type="button" className={styles.primaryButton} disabled={locked} onClick={() => run(true)}>
        <Check size={16} aria-hidden="true" />{busy === 'save' ? 'Recording corrections…' : 'Confirm and record ' + count + (count === 1 ? ' correction' : ' corrections')}</button>
        : <p role="status" className={styles.success}>All reviewed lines use their confirmed units.</p>}
    </>}
  </details>;
}
