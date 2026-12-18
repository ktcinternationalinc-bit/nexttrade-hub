'use client';
import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X, Trash2, Plus, Check, Undo2 } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { allocationSummary, moneyCents } from '../lib/rtm-bank-reconciliation';

const field = 'nt-light border rounded px-2 py-1.5 text-xs';
const money = value => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const searchTerms = value => value.trim().toLowerCase().split(/\s+/).filter(Boolean);
function matchesBill(bill, terms) {
  const text = [bill.vendor_name, bill.bill_number, bill.release_number, bill.category].join(' ').toLowerCase();
  return terms.every(term => text.includes(term));
}
const resultLimit = 30;
const billLabel = b => `${b.vendor_name} / ${b.bill_number || 'No bill number'}${b.release_number ? ' / ' + b.release_number : ''}`;

// A bill may have several payment records when the funding was split.
function evidenceByBill(evidence) {
  const rows = new Map();
  for (const entry of evidence) {
    const { bill, payment } = entry;
    const cents = moneyCents(payment?.amount);
    if (entry.unavailable || !bill?.id || !cents) {
      rows.set('unavailable-' + entry.payment_id, { unavailable: true });
      continue;
    }
    const row = rows.get(bill.id) || { bill, dates: new Set(), recorded: 0, reused: 0 };
    row.dates.add(payment.paid_date);
    if (entry.created_payment) row.recorded += cents;
    else row.reused += cents;
    rows.set(bill.id, row);
  }
  return [...rows];
}

function PendingReview({ amount, currency }) {
  return <p role="status" className="hub-light p-3 mb-3 bg-amber-50 text-amber-900">
    <strong>Wire matched to the bills.</strong> Finance needs to review funding for {money(amount)} {currency} of this payment.
  </p>;
}

const sourceLabels = {
  week: 'Paid date or previous 7 days',
  earlier: 'Earlier in the same year',
  boundary: 'December funding applied in January',
  pending: 'Pending review',
  existing: 'Previously recorded payment',
};

// Only the owner receives these source totals from the server.
function FundingReview({ current, snapshot }) {
  const sources = current.funding_review;
  const pending = Number(current.funding_pending);
  if (!Array.isArray(sources) || !sources.length) {
    return pending > 0 ? <PendingReview amount={pending} currency={snapshot.currency} /> : null;
  }
  const year = snapshot.date.slice(0, 4);
  return <details className="mt-4 rounded border border-slate-200 p-3">
    <summary className="cursor-pointer font-semibold">KTC funding review · Payment year {year}
      {pending > 0 && <span className="ml-2 text-amber-900">{money(pending)} {snapshot.currency} pending</span>}
    </summary>
    <p className="my-2 text-slate-600">The RTM paid date determines the year. Funding from that date or the previous seven days takes priority, followed by earlier transfers from the same year. December funds can cover a January payment only within those seven days.</p>
    <div className="overflow-x-auto"><table className="w-full text-left">
      <thead><tr className="border-b"><th className="p-2">Source date</th><th className="p-2">Source</th><th className="p-2 text-right">Amount ({snapshot.currency})</th></tr></thead>
      <tbody>{sources.map((source, i) => <tr key={i} className="border-b">
        <td className="p-2">{source.date || '—'}</td>
        <td className="p-2">{sourceLabels[source.kind] || 'Recorded source'}</td>
        <td className="p-2 text-right tabular-nums">{money(source.amount)}</td>
      </tr>)}</tbody>
    </table></div>
  </details>;
}

export default function RtmBankReconciliation({ bankId, userId, onClose, onOpenBill, onSaved }) {
  const dialog = useRef(null), searchInput = useRef(null), pending = useRef(null), nextRow = useRef(0);
  const pendingReduction = useRef(null);
  const [data, setData] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [allocations, setAllocations] = useState([]), [fee, setFee] = useState('0'), [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false), [search, setSearch] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [reduction, setReduction] = useState(null), [notice, setNotice] = useState('');
  const [matchedPending, setMatchedPending] = useState(0);
  async function api(body) {
    const r = await hubFetch('/api/accounting/rtm-bank-reconciliation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userId, bank_transaction_id: bankId, ...body }) });
    const j = await r.json().catch(() => ({ error: `Server response ${r.status}. Reload before retrying.` }));
    if (!r.ok || !j.ok) throw new Error(j.error || 'Reconciliation did not complete.');
    return j;
  }
  async function load() {
    setBusy(true); setError(''); setNotice(''); setMatchedPending(0);
    try { setData(await api({ action: 'detail' })); setAllocations([]); setConfirmed(false); setReduction(null); pending.current = null; }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { dialog.current?.showModal(); load(); }, [bankId, userId]); // No timer or focus refresh; saves explicitly reload their evidence.
  function leave(action) {
    if (busy) return;
    if ((allocations.length || reduction) && !window.confirm('Discard the unsaved bill entries?')) return;
    action();
  }
  function close() {
    if (matchedPending > 0) {
      if (onSaved) onSaved('approve');
      else onClose();
    } else leave(onClose);
  }
  function change(index, patch) { setAllocations(a => a.map((x, i) => i === index ? { ...x, ...patch } : x)); }
  async function save(action) {
    const body = action === 'reverse' || action === 'undo_matching' ? { action, reconciliation_id: data.current.id, reason } : {
      action, allocations: allocations.map(({ rowKey, ...allocation }) => allocation),
      bank_fee: fee, reason, already_paid: confirmed, bank_snapshot: data.snapshot,
    };
    const fingerprint = JSON.stringify(body);
    if (!pending.current || pending.current.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true); setError('');
    try {
      const result = await api({ ...body, request_id: pending.current.id });
      if (action === 'approve' && Number(result.funding_pending) > 0) {
        // The parent closes the dialog on save. Keep this receipt visible until acknowledged.
        setNotice('');
        setMatchedPending(Number(result.funding_pending));
      } else if (onSaved) onSaved(action);
      else await load();
    }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const bills = data?.bills || [];
  const billsById = new Map(bills.map(bill => [bill.id, bill]));
  const reductionBill = billsById.get(reduction?.billId);
  const reductionCents = moneyCents(reduction?.amount);
  const canReduce = bill => data?.canManage && !bill.reserved && bill.open > 0;
  const validReduction = reductionBill && canReduce(reductionBill) && reductionCents > 0 &&
    reductionCents <= moneyCents(reductionBill.open) && reduction.reason.trim().length >= 3 && reduction.reason.trim().length <= 300;
  const payments = data?.payments || [];
  const paymentsById = new Map(payments.map(payment => [payment.id, payment]));
  const summary = allocationSummary(allocations, payments, data?.bank.amount_abs, fee);
  const subtotal = summary.total ?? allocations.reduce((total, row) => total + (moneyCents(row.payment_id ? paymentsById.get(row.payment_id)?.amount : row.amount) || 0), 0);
  // Legacy servers sent a transfer list without a mode flag. An explicit mode always takes precedence.
  const manualFunding = data?.pooled === false || (data?.pooled == null && Array.isArray(data?.funding));
  const funding = manualFunding ? (data.funding || []).filter(f => f.state !== 'confirmed' && f.unallocated > 0) : [];
  const portionsByBill = new Map(), portionsByTransfer = new Map();
  for (const row of allocations) {
    if (!row.bill_id) continue;
    const cents = moneyCents(row.amount) || 0;
    portionsByBill.set(row.bill_id, (portionsByBill.get(row.bill_id) || 0) + cents);
    if (manualFunding) portionsByTransfer.set(row.funding_id, (portionsByTransfer.get(row.funding_id) || 0) + cents);
  }
  const overBalance = [...portionsByBill].some(([id, cents]) => cents > (moneyCents(billsById.get(id)?.open) || 0));
  const overFunding = funding.find(f => portionsByTransfer.get(f.id) > moneyCents(f.unallocated));
  const terms = searchTerms(search);
  const selectedBills = new Set(allocations.map(row => row.bill_id));
  const selectedPayments = new Set(allocations.map(row => row.payment_id));
  const results = bills.filter(bill => bill.open > 0 && !bill.reserved && !selectedBills.has(bill.id) && matchesBill(bill, terms));
  const unlinked = data?.current ? [] : payments.filter(payment => billsById.has(payment.bill_id));
  const paymentTerms = searchTerms(paymentSearch);
  const matchingPayments = unlinked.filter(payment => !selectedPayments.has(payment.id) && matchesBill(billsById.get(payment.bill_id), paymentTerms));
  const canAdd = !busy && data?.canManage && allocations.length < 100;
  function addBill(billId, split = false) {
    const rowKey = nextRow.current++;
    setAllocations(rows => {
      const existing = rows.filter(row => row.bill_id === billId);
      if (rows.length >= 100 || (existing.length && !(manualFunding && split))) return rows;
      const row = { rowKey, bill_id: billId, amount: '' };
      if (manualFunding) {
        const transfer = funding.find(f => !existing.some(item => item.funding_id === f.id));
        if (!transfer) return rows;
        row.funding_id = transfer.id;
      }
      return [...rows, row];
    });
    if (!split) searchInput.current?.select();
  }
  function linkPayment(paymentId) {
    setAllocations(rows => rows.length >= 100 || rows.some(row => row.payment_id === paymentId)
      ? rows : [...rows, { payment_id: paymentId }]);
  }
  function startReduction(bill) {
    setReduction({ billId: bill.id, amount: '', reason: '' });
    setNotice('');
    setError('');
  }
  async function reduceBill(event) {
    event.preventDefault();
    if (busy || !validReduction) return;
    const body = { action: 'reduce_bill', bill_id: reductionBill.id, amount: reduction.amount, reason: reduction.reason.trim() };
    const fingerprint = JSON.stringify(body);
    if (pendingReduction.current?.fingerprint !== fingerprint) pendingReduction.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api({ ...body, request_id: pendingReduction.current.id });
      setData(previous => ({ ...previous, bills: previous.bills.map(bill => bill.id === reductionBill.id
        ? { ...bill, open: Number(result.bill_left), credited: Number(result.credited) } : bill) }));
      setReduction(null);
      setConfirmed(false);
      pendingReduction.current = null;
      setNotice(`Reduced ${billLabel(reductionBill)} by ${money(result.amount)} ${data.snapshot.currency}. Open balance ${money(result.bill_left)} ${data.snapshot.currency}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function openBill(b) { leave(() => onOpenBill?.({ id: b.id, bill_number: b.bill_number, title: billLabel(b) })); }
  return <dialog ref={dialog} aria-labelledby="rtm-reconciliation-heading" onCancel={e => { e.preventDefault(); close(); }} className="nt-paper rtm-reconciliation rounded-lg p-0" style={{ background: 'white', color: '#152321', width: 'min(1120px, calc(100vw - 32px))', maxHeight: '90vh' }}>
    <style>{`.rtm-reconciliation .text-blue-800{color:#1e40af!important}.rtm-reconciliation th{color:#475569!important}.rtm-reconciliation header{background:#f0f5f4!important;color:#152321!important}`}</style>
    <header className="flex justify-between items-start gap-3 p-4 border-b sticky top-0 bg-white z-10">
      <div className="min-w-0"><h3 id="rtm-reconciliation-heading" className="text-base font-bold">RTM payment / bill reconciliation</h3>
        {data && <><p className="text-sm mt-1">Paid {data.snapshot.date} · <strong>{money(data.bank.amount_abs)} {data.snapshot.currency}</strong></p>
          <p className="text-xs mt-1 break-words">{data.bank.merchant_name || data.bank.name}</p></>}</div>
      <div className="flex gap-2">{!matchedPending && <button type="button" aria-label="Refresh reconciliation" title="Refresh reconciliation" disabled={busy} onClick={() => leave(load)} className="p-2 border rounded"><RefreshCw size={16} /></button>}
        <button type="button" aria-label="Close reconciliation" title="Close" disabled={busy} onClick={close} className="p-2 border rounded"><X size={16} /></button></div>
    </header>
    <div className="p-4 text-xs">
      {busy && <p role="status" className="mb-3">Loading or saving payment evidence...</p>}
      {error && <p role="alert" className="hub-light p-3 mb-3 bg-red-50 text-red-800">{error}</p>}
      {notice && <p role="status" className="hub-light p-3 mb-3 bg-emerald-50 text-emerald-900">{notice}</p>}
      {matchedPending > 0 ? <>
        <PendingReview amount={matchedPending} currency={data.snapshot.currency} />
        <button autoFocus type="button" className="rounded bg-teal-800 text-white px-4 py-2" onClick={close}>Done</button>
      </> : data && <>
        {data.current ? <>
          <h4 className="font-bold text-sm">Reconciled bill payments</h4>
          <p className="my-2">Reference: {data.current.reason}</p>
          <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b"><th className="p-2">Bill / vendor / release</th><th className="p-2">Paid date</th><th className="p-2 text-right">Amount matched ({data.snapshot.currency})</th></tr></thead><tbody>
            {evidenceByBill(data.current.evidence).map(([key, row]) => <tr key={key} className="border-b">{row.unavailable ? <td colSpan={3} className="p-2 text-red-800">Linked payment is no longer eligible or visible. Review its original payment record.</td> : <>
              <td className="p-2"><button type="button" className="text-blue-800 underline text-left" onClick={() => openBill(row.bill)}>{billLabel(row.bill)}</button>
                <small className="block mt-1">{!row.reused ? 'Payment recorded with this reconciliation' : !row.recorded ? 'Existing payment reused' : `${money(row.recorded / 100)} recorded here · ${money(row.reused / 100)} previously recorded`}</small>
              </td>
              <td className="p-2">{[...row.dates].sort().join(', ')}</td><td className="p-2 text-right">{money((row.recorded + row.reused) / 100)}</td>
            </>}</tr>)}
          </tbody></table></div>
          <p className="mt-3">Bank fee within RTM debit {money(data.current.bank_fee)} {data.snapshot.currency}</p>
          <FundingReview current={data.current} snapshot={data.snapshot} />
          {data.canManage && <div className="mt-5 border-t pt-4 flex flex-wrap items-end gap-3">
            <label>Reason — type it first, then the buttons turn on<input className={`${field} block mt-1 w-72 max-w-full`} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => { if (window.confirm('Unlink this bank evidence? The recorded payments will stay on file and the bills will stay paid.')) save('reverse'); }} className="border rounded px-3 py-2 flex items-center gap-2 disabled:opacity-50"><Undo2 size={14} /> Unlink bank evidence only (bills stay paid)</button>
            <button type="button" disabled={busy || reason.trim().length < 5} onClick={() => { if (window.confirm('Undo this matching? The bill payments it recorded are voided (kept on file, marked voided), so every bill goes back to unpaid — still validated and selectable on a new wire. The bank line is free to match again.')) save('undo_matching'); }} className="border-2 border-red-700 text-red-800 font-semibold rounded px-3 py-2 flex items-center gap-2 disabled:opacity-50"><Undo2 size={14} /> 🗑 Delete this matching — bills back to unpaid</button>
          </div>}
        </> : <>
          <p className="mb-4 text-slate-600">Choose the bills RTM paid with this wire and enter the amount for each. {manualFunding && 'Choose the original KTC funding transfer for each new bill portion. '}Matching does not send money or create a second bank expense.</p>
          {data.reversed_count > 0 && <p className="mb-3 text-amber-800">Earlier bank evidence was unlinked. Use Link a recorded payment to reuse the payments already entered.</p>}
          <label className="block font-semibold">Find bills by vendor, bill number or release<input ref={searchInput} type="search" value={search} onChange={e => setSearch(e.target.value)} className={`${field} block mt-1 w-full font-normal`} /></label>
          <section className="max-h-52 overflow-auto mt-2" aria-label="Bill search results">
            <ul>{results.slice(0, resultLimit).map(bill => <li key={bill.id} className="flex flex-wrap items-center justify-between gap-2 border-b px-2 py-1.5">
              <div><span className="font-semibold">{billLabel(bill)}</span><span className="ml-2 text-slate-600">Open {money(bill.open)}</span></div>
              <div className="flex items-center gap-3">
                {canReduce(bill) && <button type="button" aria-label={`Reduce bill ${billLabel(bill)}`} onClick={() => startReduction(bill)} disabled={busy} className="text-blue-800 underline disabled:opacity-50">Reduce bill</button>}
                <button type="button" aria-label={`Add bill ${billLabel(bill)}`} disabled={!canAdd || (manualFunding && !funding.length)} onClick={() => addBill(bill.id)} className="flex gap-1 items-center border rounded px-2 py-1 disabled:opacity-50"><Plus size={14} /> Add bill</button>
              </div>
            </li>)}</ul>
            {!results.length && <p role="status" className="p-2">{terms.length ? 'No eligible open bills match this search.' : 'No more eligible open bills to add.'}</p>}
            {results.length > resultLimit && <p className="p-2 text-slate-600">Showing the first {resultLimit} matches. Refine your search to find a specific bill.</p>}
          </section>
          {reductionBill && <form onSubmit={reduceBill} className="my-3 rounded border border-slate-300 p-3">
            <h4 className="font-bold text-sm">Reduce {billLabel(reductionBill)}</h4>
            <p className="mt-1">Open balance {money(reductionBill.open)} {data.snapshot.currency}</p>
            <div className="flex flex-wrap gap-3 items-end my-2">
              <label>Deduct from bill<input autoFocus required type="number" min="0.01" max={reductionBill.open} step="0.01" value={reduction.amount} disabled={busy} onChange={e => setReduction({ ...reduction, amount: e.target.value })} className={`${field} block mt-1`} /></label>
              <label className="grow">Reason agreed with vendor<input required minLength={3} maxLength={300} value={reduction.reason} disabled={busy} onChange={e => setReduction({ ...reduction, reason: e.target.value })} className={`${field} block mt-1 w-full`} /></label>
              {reductionCents > 0 && reductionCents <= moneyCents(reductionBill.open) && <p className="font-semibold">New open balance {money((moneyCents(reductionBill.open) - reductionCents) / 100)} {data.snapshot.currency}</p>}
            </div>
            <div className="flex gap-3">
              <button type="submit" disabled={busy || !validReduction} className="rounded bg-teal-800 px-3 py-2 text-white disabled:opacity-40">Save reduction</button>
              <button type="button" disabled={busy} onClick={() => setReduction(null)} className="rounded border px-3 py-2">Cancel</button>
            </div>
          </form>}
          {manualFunding && !funding.length && <p className="text-amber-800 my-2">No earlier unreconciled KTC funding is available for new bill portions. Review transfers in Bills / Funds.</p>}
          {unlinked.length > 0 && <details className="my-3">
            <summary className="cursor-pointer font-semibold">Link a recorded payment</summary>
            <p className="my-2 text-slate-600">Use this for payments already entered in Bills / Funds that still need a wire link.</p>
            <label className="block">Find an unlinked payment<input type="search" value={paymentSearch} onChange={e => setPaymentSearch(e.target.value)} className={`${field} block mt-1 w-full`} /></label>
            <ul className="max-h-44 overflow-auto my-2">{matchingPayments.slice(0, resultLimit).map(payment => {
              const bill = billsById.get(payment.bill_id);
              return <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
                <div><span className="font-semibold">{billLabel(bill)}</span><span className="ml-2 text-slate-600">{money(payment.amount)} {data.snapshot.currency} / Paid {payment.paid_date}</span></div>
                <button type="button" disabled={!canAdd} onClick={() => linkPayment(payment.id)} className="border rounded px-2 py-1 disabled:opacity-50">Link payment</button>
              </li>;
            })}</ul>
            {!matchingPayments.length && <p role="status">No unlinked payments match.</p>}
            {matchingPayments.length > resultLimit && <p className="text-slate-600">Showing the first {resultLimit} matches. Refine your search to find a specific payment.</p>}
          </details>}
          {allocations.length > 0 && <section className="mt-4" aria-label="Selected bill portions">
            <h4 className="font-bold text-sm">Selected bill portions</h4>
            <p className="mt-1 text-slate-600">Enter the amount this wire paid toward each bill. Linked payments already count toward the wire total.</p>
            {allocations.map((a, i) => {
              const payment = paymentsById.get(a.payment_id);
              const bill = billsById.get(payment?.bill_id || a.bill_id);
              const canSplit = manualFunding && !payment && funding.some(f => !allocations.some(row => row.bill_id === bill.id && row.funding_id === f.id));
              return <div key={a.payment_id || a.rowKey} className="flex flex-wrap gap-3 items-end py-3 border-b">
                <div className="grow min-w-0"><button type="button" onClick={() => openBill(bill)} className="font-semibold text-blue-800 underline text-left">{billLabel(bill)}</button><p className="mt-1 text-slate-600">{payment ? `Recorded payment / ${payment.paid_date}` : `Open ${money(bill.open)}`}</p>
                  {!payment && canReduce(bill) && <button type="button" aria-label={`Reduce bill ${billLabel(bill)}`} onClick={() => startReduction(bill)} disabled={busy} className="mt-1 text-blue-800 underline disabled:opacity-50">Reduce bill</button>}
                </div>
                {manualFunding && !payment && <label className="max-w-full">KTC funding transfer
                  <select aria-label={`Funding ${i + 1}`} className={`${field} block w-72 max-w-full mt-1`} disabled={busy} value={a.funding_id} onChange={e => change(i, { funding_id: e.target.value })}>
                    {funding.map(f => <option key={f.id} value={f.id}>{f.posted_date || f.date} / unallocated {money(f.unallocated)} / {f.name}</option>)}
                  </select>
                </label>}
                {payment ? <p className="font-semibold">{money(payment.amount)} {data.snapshot.currency}</p> :
                  <label>Amount paid ({data.snapshot.currency})<input aria-label={`Amount ${i + 1}`} className={`${field} block w-40 text-right mt-1`} type="number" min="0.01" max={bill.open} step="0.01" value={a.amount} disabled={busy} onChange={e => change(i, { amount: e.target.value })} /></label>}
                {canSplit && <button type="button" disabled={!canAdd} onClick={() => addBill(bill.id, true)} className="text-blue-800 underline disabled:opacity-50">Add split</button>}
                <button type="button" title="Remove allocation" aria-label={`Remove allocation ${i + 1}`} className="p-2 border rounded" disabled={busy} onClick={() => setAllocations(rows => rows.filter(row => row !== a))}><Trash2 size={16} /></button>
              </div>;
            })}
          </section>}

          <div className="border-t mt-4 pt-4 flex gap-4 flex-wrap items-end">
            <label>Bank fee within RTM debit<input className={`${field} block mt-1`} type="number" min="0" step="0.01" disabled={busy || !data.canManage} value={fee} onChange={e => setFee(e.target.value)} /></label>
            <div role="status">
              <p>Bills {money(subtotal / 100)} {data.snapshot.currency} · Wire total {money(data.bank.amount_abs)} {data.snapshot.currency}</p>
              <p className="font-bold">{summary.error ? 'Complete the amounts to check the wire total.' :
                summary.balanced ? 'Bills and fee match the wire exactly.' :
                !summary.difference ? 'Select a bill or recorded payment.' :
                `${money(Math.abs(summary.difference) / 100)} ${data.snapshot.currency} ${summary.difference > 0 ? 'left to match' : 'over the wire total'}`}</p>
            </div>
          </div>
          <label className="block mt-4">Payment reference / evidence note<input className={`${field} block w-full mt-1`} maxLength={500} disabled={busy || !data.canManage} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <label className="flex gap-2 items-center mt-4"><input type="checkbox" checked={confirmed} disabled={busy || !data.canManage} onChange={e => setConfirmed(e.target.checked)} /> I checked the statement and confirm RTM already paid these bill portions.</label>
          {overBalance && <p role="alert" className="mt-3 text-amber-900">The total for a bill exceeds its open balance. Update it before approving.</p>}
          {overFunding && <p role="alert" className="mt-3 text-amber-900">The KTC transfer dated {overFunding.posted_date || overFunding.date} has {money(overFunding.unallocated)} {data.snapshot.currency} available. These bills use {money(portionsByTransfer.get(overFunding.id) / 100)} {data.snapshot.currency}. Check the transfer and split amounts.</p>}
          <button type="button" disabled={busy || !data.canManage || !!reduction || overBalance || !!overFunding || !summary.balanced || !confirmed || reason.trim().length < 3} onClick={() => save('approve')} className="flex gap-2 items-center bg-teal-800 text-white rounded px-4 py-2 mt-4 disabled:opacity-40"><Check size={16} /> Approve reconciliation</button>
          {!data.canManage && <p className="mt-2 text-amber-800">Read only. RTM Manage, Advances Manage and Bills Manage are required to reconcile.</p>}
        </>}
      </>}
    </div>
  </dialog>;
}
