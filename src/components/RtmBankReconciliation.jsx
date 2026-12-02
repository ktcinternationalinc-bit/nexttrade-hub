'use client';
import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, X, Trash2, Plus, Check, Undo2 } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { allocationSummary } from '../lib/rtm-bank-reconciliation';

const field = 'nt-light border rounded px-2 py-1.5 text-xs';
const money = value => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const billLabel = b => `${b.vendor_name} / ${b.bill_number || 'No bill number'}${b.release_number ? ' / ' + b.release_number : ''}`;

export default function RtmBankReconciliation({ bankId, userId, onClose, onOpenBill }) {
  const dialog = useRef(null), pending = useRef(null);
  const [data, setData] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [allocations, setAllocations] = useState([]), [fee, setFee] = useState('0'), [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false), [search, setSearch] = useState('');
  async function api(body) {
    const r = await hubFetch('/api/accounting/rtm-bank-reconciliation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userId, bank_transaction_id: bankId, ...body }) });
    const j = await r.json().catch(() => ({ error: `Server response ${r.status}. Reload before retrying.` }));
    if (!r.ok || !j.ok) throw new Error(j.error || 'Reconciliation did not complete.');
    return j;
  }
  async function load() {
    setBusy(true); setError('');
    try { setData(await api({ action: 'detail' })); setAllocations([]); setConfirmed(false); pending.current = null; }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { dialog.current?.showModal(); load(); }, [bankId, userId]); // No timer or focus refresh; saves explicitly reload their evidence.
  function leave(action) {
    if (busy) return;
    if (allocations.length && !window.confirm('Discard the unsaved bill selections?')) return;
    action();
  }
  function change(index, patch) { setAllocations(a => a.map((x, i) => i === index ? { ...x, ...patch } : x)); }
  async function save(action) {
    const body = action === 'reverse' ? { action, reconciliation_id: data.current.id, reason } : { action, allocations, bank_fee: fee, reason, already_paid: confirmed, bank_snapshot: data.snapshot };
    const fingerprint = JSON.stringify(body);
    if (!pending.current || pending.current.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true); setError('');
    try { await api({ ...body, request_id: pending.current.id }); await load(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const summary = allocationSummary(allocations, data?.payments || [], data?.bank.amount_abs, fee);
  const bills = (data?.bills || []).filter(b => `${billLabel(b)} ${b.category || ''}`.toLowerCase().includes(search.toLowerCase()));
  const funding = (data?.funding || []).filter(f => f.state !== 'confirmed' && f.unallocated > 0);
  const available = (data?.bills || []).filter(b => b.open > 0 && !b.reserved && (bills.includes(b) || allocations.some(a => a.bill_id === b.id)));
  const payments = (data?.payments || []).filter(p => bills.some(b => b.id === p.bill_id));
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
      {error && <p role="alert" className="p-3 mb-3 bg-red-50 text-red-800">{error}</p>}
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
            <label>Reason for unlinking<input className={`${field} block mt-1 w-72 max-w-full`} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></label>
            <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => { if (window.confirm('Unlink this bank evidence? Bill payments and funding allocations will remain recorded; they will NOT be paid or reversed again.')) save('reverse'); }} className="border rounded px-3 py-2 flex items-center gap-2 disabled:opacity-50"><Undo2 size={14} /> Unlink bank evidence</button>
          </div>}
        </> : <>
          {data.reversed_count > 0 && <p className="mb-3 text-amber-800">Earlier bank evidence was unlinked. Its payments remain recorded and can be selected below.</p>}
          <label className="block mb-4">Find bills by vendor, bill number or release<input type="search" value={search} onChange={e => setSearch(e.target.value)} className={`${field} block mt-1 w-full`} /></label>
          <h4 className="font-bold text-sm">1. Previously recorded payments</h4>
          <div className="max-h-56 overflow-auto my-2"><table className="w-full text-left"><thead><tr className="border-b"><th className="p-2">Select / bill</th><th className="p-2">Paid</th><th className="p-2">KTC funding date</th><th className="p-2 text-right">Amount</th></tr></thead><tbody>
            {payments.map(p => { const b = data.bills.find(b => b.id === p.bill_id), f = data.funding.find(f => f.id === p.bank_transaction_id); return <tr key={p.id} className="border-b"><td className="p-2"><label className="inline-flex gap-2 items-center"><input type="checkbox" disabled={busy || !data.canManage} aria-label={`Use recorded payment ${billLabel(b)} ${p.paid_date} ${p.amount}`} checked={allocations.some(a => a.payment_id === p.id)} onChange={e => setAllocations(a => e.target.checked ? [...a, { payment_id: p.id }] : a.filter(x => x.payment_id !== p.id))} /></label> <button type="button" onClick={() => openBill(b)} className="text-blue-800 underline">{billLabel(b)}</button></td><td className="p-2">{p.paid_date}</td><td className="p-2">{f.posted_date || f.date}</td><td className="p-2 text-right">{money(p.amount)}</td></tr>; })}
          </tbody></table>{!payments.length && <p className="p-2">No available recorded payments match.</p>}</div>
          <h4 className="font-bold text-sm mt-5">2. Bills already paid but not yet recorded</h4>
          <p className="mt-1 mb-3 text-slate-600">Validated, undisputed bills only. The proposed funding is the latest earlier available KTC transfer; confirm it against your records. Split amounts across transfers when needed.</p>
          {allocations.map((a, i) => a.payment_id ? null : <div key={i} className="grid gap-2 items-end py-3 border-b" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <label>Bill<select aria-label={`Bill ${i + 1}`} className={`${field} block w-full mt-1`} disabled={busy} value={a.bill_id} onChange={e => change(i, { bill_id: e.target.value })}><option value="">Select bill</option>{available.map(b => <option key={b.id} value={b.id}>{billLabel(b)} / open {money(b.open)}</option>)}</select></label>
            <label>KTC funding transfer<select aria-label={`Funding ${i + 1}`} className={`${field} block w-full mt-1`} disabled={busy} value={a.funding_id} onChange={e => change(i, { funding_id: e.target.value })}><option value="">Select transfer</option>{funding.map(f => <option key={f.id} value={f.id}>{f.posted_date || f.date} / unallocated {money(f.unallocated)} / {f.name}</option>)}</select></label>
            <label>Bill portion<input aria-label={`Amount ${i + 1}`} className={`${field} block w-full mt-1`} type="number" min="0.01" step="0.01" value={a.amount} disabled={busy} onChange={e => change(i, { amount: e.target.value })} /></label>
            <div className="flex gap-3 items-center">{a.bill_id && <button type="button" onClick={() => openBill(data.bills.find(b => b.id === a.bill_id))} className="text-blue-800 underline">Open bill</button>}<button type="button" title="Remove allocation" aria-label={`Remove allocation ${i + 1}`} className="p-2 border rounded" disabled={busy} onClick={() => setAllocations(rows => rows.filter((_, j) => i !== j))}><Trash2 size={16} /></button></div>
          </div>)}
          {data.canManage && <button type="button" className="flex gap-2 items-center border rounded px-3 py-2 my-3" disabled={busy || allocations.length >= 100 || !available.length || !funding.length} onClick={() => setAllocations(a => [...a, { bill_id: '', funding_id: funding[0]?.id || '', amount: '' }])}><Plus size={14} /> Add bill portion</button>}
          {!funding.length && <p className="text-amber-800 my-2">No earlier unreconciled KTC funding is available for new payment history. Existing payments above can still be linked. Confirmed transfers must be reviewed in Bills / Funds before adding missing history.</p>}
          <div className="border-t mt-4 pt-4 flex gap-4 flex-wrap items-end">
            <label>Bank fee within RTM debit<input className={`${field} block mt-1`} type="number" min="0" step="0.01" disabled={busy || !data.canManage} value={fee} onChange={e => setFee(e.target.value)} /></label>
            <p className="font-bold">Bill portions: {money((summary.total || 0) / 100)} / Unallocated: {summary.error ? 'Check entries' : money(summary.difference / 100)} {data.snapshot.currency}</p>
          </div>
          <label className="block mt-4">Payment reference / evidence note<input className={`${field} block w-full mt-1`} maxLength={500} disabled={busy || !data.canManage} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <label className="flex gap-2 items-center mt-4"><input type="checkbox" checked={confirmed} disabled={busy || !data.canManage} onChange={e => setConfirmed(e.target.checked)} /> I checked the statement and confirm RTM already paid these bill portions.</label>
          <button type="button" disabled={busy || !data.canManage || !summary.balanced || !confirmed || reason.trim().length < 3} onClick={() => save('approve')} className="flex gap-2 items-center bg-teal-800 text-white rounded px-4 py-2 mt-4 disabled:opacity-40"><Check size={16} /> Approve reconciliation</button>
          {!data.canManage && <p className="mt-2 text-amber-800">Read only. RTM Manage, Advances Manage and Bills Manage are required to reconcile.</p>}
        </>}
      </>}
    </div>
  </dialog>;
}
