'use client';
// RTM Wires — the second way (Max, 6 Dec 2026): set the wire up BEFORE RTM's bank shows it. Pick the exact bills and the amount
// for each; when RTM's bank line for that money arrives the Hub links it by itself (same amount, or up to $100 more as an extra
// charge; the line nearest the wire date, up to 4 months back). When it cannot be sure, the lines that fit are listed here and a
// person links the right one with one click. The first way — start from an RTM bank line, "Reconcile bills" — is unchanged below.
// Max 7 Dec 2026: a new wire is a DRAFT → 📤 Send (1st signature) → ✓ second sign-off by another person = SENT; only then the Hub
// looks for RTM's bank line, for 7 days, vendor first then the closest amount. A linked wire's matching can be undone (bills unpaid).
import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, X, Link2, Ban, Send, CheckCircle2, Undo2 } from 'lucide-react';
import { hubFetch } from '../lib/hub-fetch';
import { moneyCents } from '../lib/rtm-bank-reconciliation';
import WirePaidEmail from './WirePaidEmail'; // Max 8 Dec 2026 — ✉ email the vendor which bills this RTM wire paid (by hand)
import { ValidateInline } from './WirePackagesPanel'; // Max 7 Dec: validate a bill in a pop-up right on the wire screen — same form + audit as 💸 Bills

const field = 'nt-light border rounded px-2 py-1.5 text-xs';
const money = v => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => new Date().toISOString().substring(0, 10);
const billLabel = b => (b.vendor_name || '?') + ' / ' + (b.bill_number || 'No bill number') + (b.release_number ? ' / ' + b.release_number : '');
const STATUS = { draft: ['Draft — not sent', '#e0e7ff', '#3730a3'], to_sign: ['Sent — needs the 2nd sign-off', '#fde68a', '#78350f'],
  waiting: ['Signed off — looking in the bank (7 days)', '#fef3c7', '#92400e'], linked: ['Linked to the bank line', '#d1fae5', '#065f46'], cancelled: ['Cancelled', '#f1f5f9', '#475569'] };

async function call(userId, body) {
  const r = await hubFetch('/api/accounting/rtm-wire-plans', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: userId }, body)) });
  const j = await r.json().catch(() => ({ ok: false, error: 'Server answer ' + r.status + ' was not readable. Reload before trying again.' }));
  if (!r.ok || !j.ok) { const e = new Error(j.error || 'It did not work.'); e.sqlMissing = !!j.sql_missing; throw e; }
  return j;
}
async function callRecon(userId, body) {
  const r = await hubFetch('/api/accounting/rtm-bank-reconciliation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: userId }, body)) });
  const j = await r.json().catch(() => ({ ok: false, error: 'Server answer ' + r.status + ' was not readable. Reload before trying again.' }));
  if (!r.ok || !j.ok) throw new Error(j.error || 'It did not work.');
  return j;
}
const addDay = (iso, n) => { const t = Date.parse(String(iso || '').substring(0, 10) + 'T00:00:00Z'); return Number.isFinite(t) ? new Date(t + n * 864e5).toISOString().substring(0, 10) : ''; };

function NewWire({ userId, onClose, onSaved, onOpenBill }) {
  const [setup, setSetup] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [validatedMsg, setValidatedMsg] = useState('');
  const [rows, setRows] = useState([]), [search, setSearch] = useState(''), [fee, setFee] = useState('0'), [note, setNote] = useState(''), [date, setDate] = useState(today());
  useEffect(() => {
    setBusy(true);
    call(userId, { action: 'setup' }).then(setSetup).catch(e => setError(e.message)).finally(() => setBusy(false));
  }, [userId]);
  const bills = (setup && setup.bills) || [], funding = (setup && setup.funding) || [], toValidate = (setup && setup.to_validate) || [];
  const pooled = setup?.pooled === true;
  const needsTransfer = !pooled && !funding.length;
  // after a bill is validated in the pop-up: load the list again (the picked rows stay) — it moves up into the bills you can add
  function reload() { return call(userId, { action: 'setup' }).then(setSetup).catch(e => setError(e.message)); }
  const byId = new Map(bills.map(b => [b.id, b]));
  const picked = new Set(rows.map(r => r.bill_id));
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const results = bills.filter(b => b.open > 0 && !b.reserved && !picked.has(b.id) && terms.every(t => billLabel(b).toLowerCase().includes(t) || String(b.category || '').toLowerCase().includes(t)));
  const waitingResults = toValidate.filter(b => terms.every(t => billLabel(b).toLowerCase().includes(t) || String(b.category || '').toLowerCase().includes(t)));
  const billCents = rows.reduce((s, r) => s + (moneyCents(r.amount) || 0), 0);
  const feeCents = moneyCents(fee === '' ? '0' : fee);
  const complete = rows.length > 0 && rows.every(r => moneyCents(r.amount) && (pooled || r.funding_id)) && feeCents !== null && note.trim().length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  function add(b) {
    if (needsTransfer || b.reserved || !(b.open > 0)) return;
    const row = { bill_id: b.id, amount: b.open.toFixed(2) };
    if (!pooled) row.funding_id = (funding.find(f => f.unallocated >= b.open) || funding[0]).id;
    setRows(rs => rs.length >= 100 || rs.some(r => r.bill_id === b.id) ? rs : [...rs, row]);
  }
  function change(i, patch) { setRows(rs => rs.map((r, j) => j === i ? Object.assign({}, r, patch) : r)); }
  async function save() {
    setBusy(true); setError('');
    try {
      const allocations = rows.map(({ bill_id, amount, funding_id }) => pooled ? { bill_id, amount } : { bill_id, amount, funding_id });
      const j = await call(userId, { action: 'create', wire_date: date, bank_fee: fee === '' ? '0' : fee, note: note.trim(), allocations });
      onSaved(j);
    } catch (e) { setError(e.message); setBusy(false); }
  }
  return <div role="dialog" aria-label="New RTM wire" className="nt-paper rounded-lg border border-slate-300 p-4 mb-4 text-xs" style={{ background: 'white', color: '#152321' }}>
    <div className="flex items-start justify-between gap-3 mb-2">
      <div><h3 className="text-sm font-bold">New RTM wire — set up before the bank line</h3>
        <p className="mt-1 text-slate-600">Pick the exact bills and the amount for each. It is saved as a DRAFT. Then press 📤 Send, and a second person signs off — that is the wire going out. From then on the Hub looks in RTM’s bank for 7 days (the vendor’s name first, then the closest amount) and links it by itself; the bills become paid. No money moves from here.</p></div>
      <button type="button" aria-label="Close" className="p-2 border rounded" disabled={busy} onClick={onClose}><X size={14} /></button>
    </div>
    {error && <p role="alert" className="hub-light p-2 mb-2 bg-red-50 text-red-800">{error}</p>}
    {!setup && busy && <p role="status">Loading the bills RTM can pay…</p>}
    {setup && <>
      {needsTransfer && <p className="text-amber-800 mb-2">No KTC transfer is available. Review transfers in Bills / Funds.</p>}
      <label className="block font-semibold">Find bills by vendor, bill number, release or category<input type="search" value={search} onChange={e => setSearch(e.target.value)} className={field + ' block mt-1 w-full font-normal'} /></label>
      {/* Max 10 Dec: "a really strong split ... the colors of the validated versus the colors of the unvalidated ... they're all one big page" — two solid blocks */}
      <div data-testid="rtm-validated-list" className="hub-light" style={{ border: '3px solid #15803d', marginTop: 10, marginBottom: 18, background: '#ffffff' }}>
      <p className="px-3 py-2 text-[13px] font-extrabold" style={{ background: '#15803d', color: '#ffffff', margin: 0 }}>✓ Validated — ready to add ({results.length}) <span className="text-[11px] font-semibold" style={{ color: '#dcfce7' }}>· press + Add to put a bill on this wire</span></p>
      <ul className="max-h-48 overflow-auto">{results.slice(0, 30).map(b => <li key={b.id} className="flex items-center justify-between gap-2 px-2 py-1.5" style={{ background: '#f0fdf4', color: '#052e16', borderBottom: '1px solid #bbf7d0' }}>
        <span><b>{billLabel(b)}</b> <span className="text-slate-600">Open {money(b.open)}{b.on_waiting_wire > 0 ? ' (after ' + money(b.on_waiting_wire) + ' on another waiting RTM wire)' : ''}</span></span>
        <button type="button" disabled={busy || needsTransfer || rows.length >= 100} onClick={() => add(b)} className="flex gap-1 items-center border rounded px-2 py-1 disabled:opacity-50"><Plus size={13} /> Add</button>
      </li>)}{!results.length && <li className="p-2 text-slate-600">{terms.length ? 'No validated open bill matches.' : 'No more validated open bills RTM can pay.'}</li>}</ul></div>
      {validatedMsg && <p role="status" className="hub-light p-2 mb-2 bg-emerald-50 text-emerald-900">{validatedMsg}</p>}
      {waitingResults.length > 0 && <div data-testid="rtm-not-validated-list" className="hub-light mb-3" style={{ border: '3px solid #b91c1c', background: '#ffffff' }}>
        <p className="px-3 py-2 text-[13px] font-extrabold" style={{ background: '#b91c1c', color: '#ffffff', margin: 0 }}>⛔ NOT VALIDATED ({waitingResults.length}) — these cannot go on a wire<span className="block text-[11px] font-semibold" style={{ color: '#fee2e2' }}>Press ✓ Validate now: the bill opens in a window, the Warehouse check runs first, and when you finish it moves up to the green list and is validated everywhere (Bills, wires, Warehouse check).</span></p>
        <ul className="max-h-56 overflow-auto">{waitingResults.slice(0, 30).map(b => <li key={b.id} className="flex items-center justify-between gap-2 px-2 py-1.5" style={{ background: '#fef2f2', color: '#450a0a', borderTop: '1px solid #fecaca' }}>
          <span><b>{billLabel(b)}</b> <span className="text-slate-600">Open {money(b.open)}</span></span>
          <ValidateInline billId={b.id} total={b.total_amount} label={billLabel(b) + ' · $' + money(b.open)} dir={b.shipment_direction} btype={b.bill_type} userId={userId} canValidate={true}
            onDone={() => { setValidatedMsg('✓ ' + billLabel(b) + ' validated — it is now in the list above; press + Add.'); reload(); }} />
        </li>)}</ul></div>}
      {rows.length > 0 && <table className="w-full text-left mb-3"><thead><tr className="border-b"><th className="p-1.5">Bill</th>{!pooled && <th className="p-1.5">KTC funding transfer</th>}<th className="p-1.5 text-right">Amount for this bill</th><th /></tr></thead><tbody>
        {rows.map((r, i) => { const b = byId.get(r.bill_id) || {}; return <tr key={r.bill_id} className="border-b">
          <td className="p-1.5"><button type="button" className="text-blue-800 underline text-left" onClick={() => onOpenBill && onOpenBill({ id: b.id, bill_number: b.bill_number, title: billLabel(b) })}>{billLabel(b)}</button><div className="text-slate-600">Open {money(b.open)}</div></td>
          {!pooled && <td className="p-1.5"><select aria-label={'Funding ' + (i + 1)} className={field + ' w-full'} value={r.funding_id} disabled={busy} onChange={e => change(i, { funding_id: e.target.value })}>{funding.map(f => <option key={f.id} value={f.id}>{(f.posted_date || f.date) + ' / left ' + money(f.unallocated) + ' / ' + (f.name || '')}</option>)}</select></td>}
          <td className="p-1.5 text-right"><input aria-label={'Amount ' + (i + 1)} type="number" min="0.01" step="0.01" className={field + ' w-32 text-right'} value={r.amount} disabled={busy} onChange={e => change(i, { amount: e.target.value })} /></td>
          <td className="p-1.5"><button type="button" aria-label={'Remove ' + (i + 1)} className="p-1.5 border rounded" disabled={busy} onClick={() => setRows(rs => rs.filter((x, j) => j !== i))}><X size={13} /></button></td>
        </tr>; })}
      </tbody></table>}
      <div className="flex flex-wrap gap-3 items-end">
        <label>Wire date<input type="date" className={field + ' block mt-1'} value={date} disabled={busy} onChange={e => setDate(e.target.value)} /></label>
        <label>RTM fee in the same bank line<input type="number" min="0" step="0.01" className={field + ' block mt-1 w-28'} value={fee} disabled={busy} onChange={e => setFee(e.target.value)} /></label>
        <label className="grow">Note (what this wire is for)<input maxLength={500} className={field + ' block mt-1 w-full'} value={note} disabled={busy} onChange={e => setNote(e.target.value)} /></label>
      </div>
      <p className="font-bold mt-3">Bills {money(billCents / 100)} + RTM fee {money((feeCents || 0) / 100)} = RTM bank line to look for {money((billCents + (feeCents || 0)) / 100)} (or up to $100 more)</p>
      <button type="button" disabled={busy || !complete} onClick={save} className="mt-3 rounded bg-teal-800 text-white px-4 py-2 disabled:opacity-40">{busy ? 'Saving…' : 'Save — wait for the bank line'}</button>
    </>}
  </div>;
}

export default function RtmWirePlans({ userId, onOpenBill, onLinked }) {
  const [data, setData] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [creating, setCreating] = useState(false), [cancel, setCancel] = useState(null), [showDone, setShowDone] = useState(false), [undo, setUndo] = useState(null);
  const [emailFor, setEmailFor] = useState(null); // Max 8 Dec 2026 — the RTM wire whose ✉ email box is open
  async function load(quiet) {
    setBusy(true); if (!quiet) { setError(''); }
    try {
      const j = await call(userId, { action: 'list' });
      setData(j);
      if ((j.auto_linked || []).length) { setNotice(j.auto_linked.length + ' RTM wire(s) found in the RTM bank and linked — their bills are now paid.'); if (onLinked) onLinked(); }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (userId) load(); }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(body, done) {
    setBusy(true); setError(''); setNotice('');
    try { const j = body.action === 'undo_matching' ? await callRecon(userId, body) : await call(userId, body); setNotice(done(j)); setCancel(null); setUndo(null); await load(true); if ((body.action === 'link' || body.action === 'undo_matching' || (body.action === 'signoff' && j.linked_now)) && onLinked) onLinked(); }
    catch (e) { setError(e.message); setBusy(false); }
  }
  if (!data && !error) return <p role="status" className="text-xs mb-3">Loading RTM wires waiting for the bank…</p>;
  if (data && data.sql_missing) return <p className="text-xs mb-3 text-amber-800">RTM wires set up before the bank line need a one-time database update (sql/rtm-wire-plans.sql) before they can be used.</p>;
  const plans = (data && data.plans) || [];
  const OPEN = ['draft', 'to_sign', 'waiting'];
  const waiting = plans.filter(p => OPEN.indexOf(p.status) >= 0);
  const done = plans.filter(p => OPEN.indexOf(p.status) < 0);
  const me = data && data.me, boss = !!(data && data.isSuperAdmin);
  const canManage = !!(data && data.canManage);
  function row(p) {
    const st = STATUS[p.status] || STATUS.waiting;
    return <div key={p.id} className="border-b border-slate-200 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="px-2 py-0.5 font-bold" style={{ background: st[1], color: st[2] }}>{st[0]}</span>
        <b>{money(p.total)} {p.currency}</b><span className="text-slate-600">wire date {p.wire_date} · set up by {p.created_by_name || 'someone'} · {p.note}</span>
        <div className="grow" />
        {p.status === 'draft' && canManage && <button type="button" disabled={busy} onClick={() => act({ action: 'send', plan_id: p.id }, () => 'Sent for the second sign-off. Another person now presses ✓ Second sign-off.')} className="flex items-center gap-1 rounded bg-teal-800 text-white px-2 py-1 font-bold"><Send size={12} /> Send</button>}
        {p.status === 'to_sign' && canManage && <button type="button" disabled={busy || (p.sent_by === me && !boss)} title={p.sent_by === me && !boss ? 'Another person gives the second sign-off.' : ''} onClick={() => act({ action: 'signoff', plan_id: p.id }, j => j.linked_now ? 'Signed off — and RTM’s bank already shows it: linked, bills paid' + (j.extra > 0 ? ' (extra charge ' + money(j.extra) + ').' : '.') : 'Signed off: the wire is sent. The Hub looks for it in RTM’s bank for the next 7 days.')} className="flex items-center gap-1 rounded bg-emerald-800 text-white px-2 py-1 font-bold disabled:opacity-40"><CheckCircle2 size={12} /> Second sign-off — send it</button>}
        {OPEN.indexOf(p.status) >= 0 && canManage && <button type="button" disabled={busy} onClick={() => setCancel({ id: p.id, reason: '' })} className="flex items-center gap-1 border rounded px-2 py-1"><Ban size={12} /> 🗑 Delete wire (bills go back)</button>}
        {p.status === 'linked' && canManage && p.reconciliation_id && p.linked_line && <button type="button" disabled={busy} onClick={() => setUndo({ id: p.id, reason: '' })} className="flex items-center gap-1 border border-red-700 text-red-800 rounded px-2 py-1"><Undo2 size={12} /> Undo matching</button>}
      </div>
      <ul className="mt-1 ml-2">{p.bills.map((b, i) => <li key={i}><button type="button" className="text-blue-800 underline text-left" onClick={() => onOpenBill && onOpenBill({ id: b.bill_id, bill_number: b.bill_number, title: billLabel(b) })}>{billLabel(b)}</button> — {money(b.amount)}</li>)}
        {p.bank_fee > 0 && <li className="text-slate-600">RTM fee {money(p.bank_fee)}</li>}</ul>
      {(p.status === 'waiting' || p.status === 'linked') && <div className="mt-1 ml-2">
        <button type="button" onClick={() => setEmailFor(emailFor === p.id ? null : p.id)} className="rounded border border-blue-800 text-blue-900 px-2 py-1 font-bold">{emailFor === p.id ? 'Close the email' : '✉ Email the vendor which bills this wire paid'}</button>
        {emailFor === p.id && <div className="mt-1"><WirePaidEmail userId={userId} wire={{ kind: 'rtm', id: p.id, label: 'RTM wire', date: p.wire_date, amount: p.total, reference: '' }} lines={p.bills} /></div>}
      </div>}
      {(p.sent_at || p.signoff_at) && <p className="mt-1 ml-2 text-slate-700">{p.sent_at ? '📤 Sent by ' + (p.sent_by_name || 'someone') + ' · ' + new Date(p.sent_at).toLocaleString() : ''}{p.signoff_at ? ' · ✓ second sign-off by ' + (p.signoff_by_name || 'someone') + ' · ' + new Date(p.signoff_at).toLocaleString() : ''}{p.status === 'waiting' && p.signoff_at ? ' · looking in RTM’s bank until ' + addDay(p.signoff_at, 7) : ''}</p>}
      {p.status === 'to_sign' && p.sent_by === me && !boss && <p className="mt-1 ml-2 text-amber-800">You pressed Send — another person gives the second sign-off.</p>}
      {undo && undo.id === p.id && <div className="flex flex-wrap items-end gap-2 mt-2 ml-2">
        <label className="grow">Why undo this matching? (the bills go back to unpaid, still validated)<input autoFocus maxLength={300} className={field + ' block mt-1 w-full'} value={undo.reason} onChange={e => setUndo({ id: p.id, reason: e.target.value })} /></label>
        <button type="button" disabled={busy || undo.reason.trim().length < 5} onClick={() => { if (window.confirm('Undo this matching? The bill payments it recorded are voided (kept on file, marked voided), so the bills are unpaid again — still validated and selectable on a new wire. This RTM wire is cancelled.')) act({ action: 'undo_matching', bank_transaction_id: p.linked_line.id, reconciliation_id: p.reconciliation_id, reason: undo.reason.trim() }, j => 'Matching undone: ' + (j.payments_voided || 0) + ' bill payment(s) voided (' + money(j.amount_voided) + '). The bills are unpaid again and can go on a new wire.'); }} className="rounded border border-red-700 text-red-800 px-3 py-1.5 disabled:opacity-40">Undo the matching</button>
        <button type="button" disabled={busy} onClick={() => setUndo(null)} className="rounded border px-3 py-1.5">Keep it</button>
      </div>}
      {OPEN.indexOf(p.status) >= 0 && <div className="mt-1 ml-2">
        {p.last_check && p.last_check.why && <p className={p.last_check.decision === 'failed' || p.last_check.decision === 'person' ? 'text-amber-800' : 'text-slate-600'}>{p.last_check.why}{p.last_check_at ? ' (checked ' + new Date(p.last_check_at).toLocaleString() + ')' : ''}</p>}
        {p.status === 'waiting' && p.candidates.length > 0 && <div className="mt-1"><p className="font-semibold">{p.overdue ? 'Not found in the 7 days — RTM bank lines that could be it:' : 'RTM bank lines that fit:'}</p>
          <ul>{p.candidates.map(c => <li key={c.id} className="flex flex-wrap items-center gap-2 py-0.5">
            <span>{c.date} · {money(c.amount)}{c.extra > 0 ? ' (extra charge ' + money(c.extra) + ')' : ''} · {c.text}{c.names_vendor ? ' · names the vendor' : ''}</span>
            {canManage && <button type="button" disabled={busy} onClick={() => act({ action: 'link', plan_id: p.id, bank_transaction_id: c.id }, j => 'Linked. The bills are now paid' + (j.extra > 0 ? ' (extra charge ' + money(j.extra) + ' counted as RTM fee).' : '.'))} className="flex items-center gap-1 border rounded px-2 py-0.5 text-blue-800"><Link2 size={12} /> Link this line</button>}
          </li>)}</ul></div>}
        {cancel && cancel.id === p.id && <div className="flex flex-wrap items-end gap-2 mt-2">
          <label className="grow">Why is this wire cancelled?<input autoFocus maxLength={300} className={field + ' block mt-1 w-full'} value={cancel.reason} onChange={e => setCancel({ id: p.id, reason: e.target.value })} /></label>
          <button type="button" disabled={busy || cancel.reason.trim().length < 3} onClick={() => act({ action: 'cancel', plan_id: p.id, reason: cancel.reason.trim() }, () => 'Wire cancelled (kept on file).')} className="rounded border px-3 py-1.5 disabled:opacity-40">Cancel this wire</button>
          <button type="button" disabled={busy} onClick={() => setCancel(null)} className="rounded border px-3 py-1.5">Keep it</button>
        </div>}
      </div>}
      {p.status === 'linked' && <p className="mt-1 ml-2 text-emerald-900">{p.linked_auto ? 'Found in the RTM bank by the Hub' : 'Linked by ' + (p.linked_by_name || 'a person')}{p.linked_line ? ' — ' + p.linked_line.date + ' · ' + money(p.linked_line.amount) + ' · ' + p.linked_line.text : ''}{p.extra_charge > 0 ? ' · extra charge ' + money(p.extra_charge) : ''}{p.linked_at ? ' · ' + new Date(p.linked_at).toLocaleString() : ''}</p>}
      {p.status === 'cancelled' && <p className="mt-1 ml-2 text-slate-600">Cancelled by {p.cancelled_by_name || 'someone'}{p.cancelled_at ? ' on ' + new Date(p.cancelled_at).toLocaleString() : ''}: {p.cancel_reason}</p>}
    </div>;
  }
  return <section aria-label="RTM wires set up before the bank line" className="hub-light mb-4 text-xs" style={{ color: '#0f172a' }}>
    <div className="flex flex-wrap items-center gap-2 mb-2">
      <h3 className="text-sm font-bold">Wires you created — not yet matched to RTM’s bank ({waiting.length})</h3>
      <div className="grow" />
      <button type="button" aria-label="Refresh RTM wires" disabled={busy} onClick={() => load()} className="p-1.5 border rounded"><RefreshCw size={13} /></button>
      {canManage && !creating && <button type="button" disabled={busy} onClick={() => setCreating(true)} className="flex items-center gap-1 rounded bg-teal-800 text-white px-4 py-2 text-sm font-extrabold"><Plus size={15} /> Create a wire (before the bank sends it)</button>}
    </div>
    <p className="mb-2 text-slate-700"><b>How it works:</b> 1. <b>Create a wire</b> and pick the bills it pays. 2. Press <b>📤 Send</b>. 3. A second person signs it off. 4. The Hub then looks in RTM’s bank for 7 days and matches the wire by itself. To take a wire back before it is matched, press <b>🗑 Delete wire</b> — its bills return to unpaid (the record is kept, marked deleted). A wire that is already matched is undone under <b>✅ Paid &amp; matched wires</b>.</p>
    {error && <p role="alert" className="hub-light p-2 mb-2 bg-red-50 text-red-800">{error}</p>}
    {notice && <p role="status" className="hub-light p-2 mb-2 bg-emerald-50 text-emerald-900">{notice}</p>}
    {creating && <NewWire userId={userId} onOpenBill={onOpenBill} onClose={() => setCreating(false)} onSaved={j => { setCreating(false); setNotice('Saved as a draft. Press 📤 Send on it; then a second person gives the sign-off.'); load(true); if (j.linked_now && onLinked) onLinked(); }} />}
    {data && data.send_sql_missing && <p className="hub-light p-2 mb-2 bg-amber-50 text-amber-900">Send and the second sign-off need a one-time database update (sql/rtm-wire-send-and-undo.sql). Until it is run, a new RTM wire cannot be saved.</p>}
    {waiting.length ? waiting.map(row) : <p className="text-slate-600">No RTM wire is waiting.</p>}
    {done.length > 0 && <div className="mt-2"><button type="button" className="text-blue-800 underline" onClick={() => setShowDone(v => !v)}>{showDone ? 'Hide' : 'Show'} linked / cancelled RTM wires of the last 60 days ({done.length})</button>{showDone && done.map(row)}</div>}
  </section>;
}
