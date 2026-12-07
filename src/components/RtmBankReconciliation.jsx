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

export default function RtmBankReconciliation({ bankId, userId, onClose, onOpenBill, onSaved }) {
  const dialog = useRef(null), searchInput = useRef(null), pending = useRef(null), nextRow = useRef(0);
  const pendingReduction = useRef(null);
  const [data, setData] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [allocations, setAllocations] = useState([]), [fee, setFee] = useState('0'), [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false), [search, setSearch] = useState('');
  const [paymentSearch, setPaymentSearch] = useState('');
  const [reduction, setReduction] = useState(null), [notice, setNotice] = useState('');
  async function api(body) {
    const r = await hubFetch('/api/accounting/rtm-bank-reconciliation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userId, bank_transaction_id: bankId, ...body }) });
    const j = await r.json().catch(() => ({ error: `Server response ${r.status}. Reload before retrying.` }));
    if (!r.ok || !j.ok) throw new Error(j.error || 'Reconciliation did not complete.');
    return j;
  }
  async function load() {
    setBusy(true); setError(''); setNotice('');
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
      await api({ ...body, request_id: pending.current.id });
      if (onSaved) onSaved(action);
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
  const portionsByBill = new Map();
  for (const row of allocations) {
    if (row.bill_id) portionsByBill.set(row.bill_id, (portionsByBill.get(row.bill_id) || 0) + (moneyCents(row.amount) || 0));
  }
  const overBalance = [...portionsByBill].some(([id, cents]) => cents > (moneyCents(billsById.get(id)?.open) || 0));
  const funding = (data?.funding || []).filter(f => f.state !== 'confirmed' && f.unallocated > 0);
  const fundingById = new Map((data?.funding || []).map(transfer => [transfer.id, transfer]));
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
      if (rows.length >= 100 || (!split && existing.length)) return rows;
      const transfer = funding.find(f => !existing.some(row => row.funding_id === f.id));
      if (!transfer) return rows;
      return [...rows, { rowKey, bill_id: billId, funding_id: transfer.id, amount: '' }];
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
  return <dialog ref={dialog} aria-labelledby="rtm-reconciliation-heading" onCancel={e => { e.preventDefault(); leave(onClose); }} className="nt-paper rtm-reconciliation rounded-lg p-0" style={{ background: 'white', color: '#152321', width: 'min(1120px, calc(100vw - 32px))', maxHeight: '90vh' }}>
    <style>{`.rtm-reconciliation .text-blue-800{color:#1e40af!important}.rtm-reconciliation th{color:#475569!important}.rtm-reconciliation header{background:#f0f5f4!important;color:#152321!important}`}</style>
    <header className="flex justify-between items-start gap-3 p-4 border-b sticky top-0 bg-white z-10">
      <div><h3 id="rtm-reconciliation-heading" className="text-base font-bold">RTM payment / bill reconciliation</h3>
        {data && <p className="text-xs mt-1">{data.snapshot.date} / {data.bank.merchant_name || data.bank.name} / <strong>{money(data.bank.amount_abs)} {data.snapshot.currency}</strong></p>}</div>
      <div className="flex gap-2"><button type="button" aria-label="Refresh reconciliation" title="Refresh reconciliation" disabled={busy} onClick={() => leave(load)} className="p-2 border rounded"><RefreshCw size={16} /></button>
        <button type="button" aria-label="Close reconciliation" title="Close" disabled={busy} onClick={() => leave(onClose)} className="p-2 border rounded"><X size={16} /></button></div>
    </header>
    <div className="p-4 text-xs">
      {busy && <p role="status" className="mb-3">Loading or saving payment evidence...</p>}
      {error && <p role="alert" className="hub-light p-3 mb-3 bg-red-50 text-red-800">{error}</p>}
      {notice && <p role="status" className="hub-light p-3 mb-3 bg-emerald-50 text-emerald-900">{notice}</p>}
      {data && <>
        <p className="mb-4 text-slate-600">RTM bank evidence only. KTC funding remains on the original transfer. Recorded bill payments are reused; linking does not send money or create a second bank expense.</p>
        {data.current ? <>
          <h4 className="font-bold text-sm">Reconciled bill payments</h4>
          <p className="my-2">Reference: {data.current.reason}</p>
          <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr className="border-b"><th className="p-2">Bill / vendor / release</th><th className="p-2">Paid date</th><th className="p-2">KTC funding</th><th className="p-2 text-right">Bill portion</th></tr></thead><tbody>
            {data.current.evidence.map(e => <tr key={e.payment_id} className="border-b">{e.unavailable ? <td colSpan={4} className="p-2 text-red-800">Linked payment is no longer eligible or visible. Review its original payment record.</td> : <>
              <td className="p-2"><button type="button" className="text-blue-800 underline text-left" onClick={() => openBill(e.bill)}>{billLabel(e.bill)}</button><small className="block mt-1">{e.created_payment ? 'Payment recorded with this reconciliation' : 'Existing payment reused'}</small></td>
              <td className="p-2">{e.payment.paid_date}</td><td className="p-2">{e.funding.posted_date || e.funding.date}<br />{e.funding.name}<br />Transfer {money(e.funding.amount_abs)}<small className="block break-all">{e.funding.id}</small></td><td className="p-2 text-right">{money(e.payment.amount)}</td>
            </>}</tr>)}
          </tbody></table></div>
          <p className="mt-3">Bank fee within RTM debit: {money(data.current.bank_fee)} {data.snapshot.currency}. No additional KTC expense is posted here.</p>
          {data.canManage && <div className="mt-5 border-t pt-4 flex flex-wrap items-end gap-3">
            <label>Reason — type it first, then the buttons turn on<input className={`${field} block mt-1 w-72 max-w-full`} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => { if (window.confirm('Unlink this bank evidence? Bill payments and funding allocations will remain recorded; they will NOT be paid or reversed again.')) save('reverse'); }} className="border rounded px-3 py-2 flex items-center gap-2 disabled:opacity-50"><Undo2 size={14} /> Unlink bank evidence only (bills stay paid)</button>
            <button type="button" disabled={busy || reason.trim().length < 5} onClick={() => { if (window.confirm('Undo this matching? The bill payments it recorded are voided (kept on file, marked voided), so every bill goes back to unpaid — still validated and selectable on a new wire. The bank line is free to match again.')) save('undo_matching'); }} className="border-2 border-red-700 text-red-800 font-semibold rounded px-3 py-2 flex items-center gap-2 disabled:opacity-50"><Undo2 size={14} /> 🗑 Delete this matching — bills back to unpaid</button>
          </div>}
        </> : <>
          {data.reversed_count > 0 && <p className="mb-3 text-amber-800">Earlier bank evidence was unlinked. Use Link a recorded payment to reuse the payments already entered.</p>}
          <label className="block font-semibold">Find bills by vendor, bill number or release<input ref={searchInput} type="search" value={search} onChange={e => setSearch(e.target.value)} className={`${field} block mt-1 w-full font-normal`} /></label>
          <section className="max-h-52 overflow-auto mt-2" aria-label="Bill search results">
            <ul>{results.slice(0, resultLimit).map(bill => <li key={bill.id} className="flex flex-wrap items-center justify-between gap-2 border-b px-2 py-1.5">
              <div><span className="font-semibold">{billLabel(bill)}</span><span className="ml-2 text-slate-600">Open {money(bill.open)}</span></div>
              <div className="flex items-center gap-3">
                {canReduce(bill) && <button type="button" aria-label={`Reduce bill ${billLabel(bill)}`} onClick={() => startReduction(bill)} disabled={busy} className="text-blue-800 underline disabled:opacity-50">Reduce bill</button>}
                <button type="button" aria-label={`Add bill ${billLabel(bill)}`} disabled={!canAdd || !funding.length} onClick={() => addBill(bill.id)} className="flex gap-1 items-center border rounded px-2 py-1 disabled:opacity-50"><Plus size={14} /> Add bill</button>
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
          {!funding.length && <p className="text-amber-800 my-2">No earlier unreconciled KTC funding is available for new bill portions. Review confirmed transfers in Bills / Funds.</p>}
          {unlinked.length > 0 && <details className="my-3">
            <summary className="cursor-pointer font-semibold">Link a recorded payment</summary>
            <p className="my-2 text-slate-600">Use this for payments already entered in Bills / Funds that still need a wire link.</p>
            <label className="block">Find an unlinked payment<input type="search" value={paymentSearch} onChange={e => setPaymentSearch(e.target.value)} className={`${field} block mt-1 w-full`} /></label>
            <ul className="max-h-44 overflow-auto my-2">{matchingPayments.slice(0, resultLimit).map(payment => {
              const bill = billsById.get(payment.bill_id), transfer = fundingById.get(payment.bank_transaction_id);
              return <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 border-b p-2">
                <div><span className="font-semibold">{billLabel(bill)}</span><span className="ml-2 text-slate-600">{money(payment.amount)} / Paid {payment.paid_date} / KTC funding {transfer?.posted_date || transfer?.date}</span></div>
                <button type="button" disabled={!canAdd} onClick={() => linkPayment(payment.id)} className="border rounded px-2 py-1 disabled:opacity-50">Link payment</button>
              </li>;
            })}</ul>
            {!matchingPayments.length && <p role="status">No unlinked payments match.</p>}
            {matchingPayments.length > resultLimit && <p className="text-slate-600">Showing the first {resultLimit} matches. Refine your search to find a specific payment.</p>}
          </details>}
          {allocations.length > 0 && <section className="mt-4" aria-label="Selected bill portions">
            <h4 className="font-bold text-sm">Selected bill portions</h4>
            <p className="mt-1 text-slate-600">Enter the amount paid for each bill and confirm its KTC funding transfer.</p>
            {allocations.map((a, i) => {
              const payment = paymentsById.get(a.payment_id);
              const bill = billsById.get(payment?.bill_id || a.bill_id);
              const canSplit = !payment && funding.some(transfer => !allocations.some(row => row.bill_id === bill.id && row.funding_id === transfer.id));
              return <div key={a.payment_id || a.rowKey} className="grid gap-2 items-end py-3 border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))' }}>
                <div><button type="button" onClick={() => openBill(bill)} className="font-semibold text-blue-800 underline text-left">{billLabel(bill)}</button><p className="mt-1 text-slate-600">{payment ? `Recorded payment / ${payment.paid_date}` : `Open ${money(bill.open)}`}</p>
                  {!payment && canReduce(bill) && <button type="button" aria-label={`Reduce bill ${billLabel(bill)}`} onClick={() => startReduction(bill)} disabled={busy} className="mt-1 text-blue-800 underline disabled:opacity-50">Reduce bill</button>}
                </div>
                {payment ? <p className="font-semibold">{money(payment.amount)}</p> : <>
                  <label>KTC funding transfer<select aria-label={`Funding ${i + 1}`} className={`${field} block w-full mt-1`} disabled={busy} value={a.funding_id} onChange={e => change(i, { funding_id: e.target.value })}>{funding.map(f => <option key={f.id} value={f.id}>{f.posted_date || f.date} / unallocated {money(f.unallocated)} / {f.name}</option>)}</select></label>
                  <label>Bill portion<input aria-label={`Amount ${i + 1}`} className={`${field} block w-full mt-1`} type="number" min="0.01" step="0.01" value={a.amount} disabled={busy} onChange={e => change(i, { amount: e.target.value })} /></label>
                </>}
                <div className="flex gap-3 items-center">{canSplit && <button type="button" disabled={!canAdd} onClick={() => addBill(bill.id, true)} className="text-blue-800 underline disabled:opacity-50">Add split</button>}<button type="button" title="Remove allocation" aria-label={`Remove allocation ${i + 1}`} className="p-2 border rounded" disabled={busy} onClick={() => setAllocations(rows => rows.filter(row => row !== a))}><Trash2 size={16} /></button></div>
              </div>;
            })}
          </section>}

          <div className="border-t mt-4 pt-4 flex gap-4 flex-wrap items-end">
            <label>Bank fee within RTM debit<input className={`${field} block mt-1`} type="number" min="0" step="0.01" disabled={busy || !data.canManage} value={fee} onChange={e => setFee(e.target.value)} /></label>
            <p className="font-bold">Bill portions {money(subtotal / 100)} {data.snapshot.currency} · {summary.error ? 'Complete the entries to check the remaining amount' : `Unallocated ${money(summary.difference / 100)} ${data.snapshot.currency}`}</p>
          </div>
          <label className="block mt-4">Payment reference / evidence note<input className={`${field} block w-full mt-1`} maxLength={500} disabled={busy || !data.canManage} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <label className="flex gap-2 items-center mt-4"><input type="checkbox" checked={confirmed} disabled={busy || !data.canManage} onChange={e => setConfirmed(e.target.checked)} /> I checked the statement and confirm RTM already paid these bill portions.</label>
          {overBalance && <p role="alert" className="mt-3 text-amber-900">A selected bill’s portions exceed its open balance. Update the portions before approving.</p>}
          <button type="button" disabled={busy || !data.canManage || !!reduction || overBalance || !summary.balanced || !confirmed || reason.trim().length < 3} onClick={() => save('approve')} className="flex gap-2 items-center bg-teal-800 text-white rounded px-4 py-2 mt-4 disabled:opacity-40"><Check size={16} /> Approve reconciliation</button>
          {!data.canManage && <p className="mt-2 text-amber-800">Read only. RTM Manage, Advances Manage and Bills Manage are required to reconcile.</p>}
        </>}
      </>}
    </div>
  </dialog>;
}
