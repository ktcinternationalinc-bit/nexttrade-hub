// v55.83-AU — Customer AR History (read-only). Per accounting customer: AR
// summary, invoice history, payment history, proformas. Balance formula (locked):
//   open = total_amount - wave_imported_paid - SUM(hub/plaid payment rows)
// Wave imported paid is NEVER turned into payment rows -> no double-count.
import { useAccountingRefresh } from './CategoryPicker';
import { useState, useEffect, useMemo } from 'react';
import { paymentSyncDisplay } from '../lib/payment-sync-display';
import { isHubPreload } from '../lib/wave-sync-eligibility';
import RestrictedNotice from './RestrictedNotice';
import InvoicePeek from './InvoicePeek'; // v55.83-QN (Max 15:49: "invoices should be clickable and editable")
import { isArEligible } from '../lib/ar-eligibility';
import { supabase } from '../lib/supabase';
import { canViewAccountingCustomers, canViewCustomerAr, canSeeAmounts } from '../lib/bank-permissions';
import { canSeeInsight } from '../lib/accounting-access'; // Max 9 Dec — a customer's invoiced / paid / open TOTALS need Managerial accounting insight
import { fetchAllRows } from '../lib/fetch-all-rows';
import { isPaymentVoid } from '../lib/payment-matching';
import { getActiveWaveBusiness, scopeIfRegistered } from '../lib/wave-business';
import { floorDateFor, labelForWindow, isWithinWindow } from '../lib/visibility-window';
import { isInvoiceSettled, SETTLED_COLOURS, SETTLED_BALANCE_TEXT } from '../lib/invoice-settled'; // Max 10 + 11 Dec 2026 — Settled invoices

function n(v) { return v == null || v === '' ? 0 : Number(v) || 0; }
function money(v, show) { if (!show) return '•••'; var x = n(v); return x.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function isDead(inv) { var s = inv.record_status; return s === 'void' || s === 'cancelled' || s === 'archived' || s === 'deleted'; }
function isDraft(inv) { return inv.wave_status === 'DRAFT' || inv.wave_status === 'SAVED' || inv.approval_status === 'draft'; }

export default function AccountingCustomerHistory(props) {
  var peekGo = props.onGo || function () {};
  var pk = useState(null); var peekId = pk[0]; var setPeekId = pk[1]; // v55.83-QN — click an invoice → popup; ✏ Edit jumps to the editor
  function openInvoiceEditor(idQ) {
    try { window.__ntOpenInvoiceEdit = idQ; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: idQ })); } catch (eQ) {}
    setPeekId(null); peekGo('invoices');
  }
  var userProfile = props.userProfile || null;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
  // v55.83-HR (Codex P0) — customer AR history is a customer/AR document view, not bank data.
  var _role = userProfile && userProfile.role;
  var mayView = canViewAccountingCustomers(isSuperAdmin, modulePerms, _role) || canViewCustomerAr(isSuperAdmin, modulePerms);
  var showAmt = canSeeAmounts(isSuperAdmin, modulePerms);
  var seeInsight = canSeeInsight(isSuperAdmin === true, modulePerms);
  function tot(v) { return seeInsight ? money(v, showAmt) : (showAmt ? 'Restricted' : '•••'); } // the invoice rows below keep their own amounts
  var toast = props.toast || { error: function () {}, success: function () {} };

  var [customers, setCustomers] = useState([]);
  var [invoices, setInvoices] = useState([]);
  var invoiceById = useMemo(function () {
    return new Map(invoices.map(function (i) { return [i.id, i]; }));
  }, [invoices]);
  var [payments, setPayments] = useState([]);
  var [proformas, setProformas] = useState([]);
  var [bankTxns, setBankTxns] = useState({});
  var [loading, setLoading] = useState(true);
  var [sel, setSel] = useState(null);
  var [filter, setFilter] = useState('all'); // all | review | open
  var [search, setSearch] = useState('');
  var [invSort, setInvSort] = useState('desc'); // v55.83-KF — invoice date sort: 'desc' = newest first (default)

  // v55.83-JQ — admin history-visibility window. The customer's OPEN BALANCE / aging uses ALL-TIME
  // data (loaded in full); the floor only hides older DETAIL rows (invoices/payments/proformas) for
  // normal users. Super-admin always sees everything (floor = null).
  var [visCfg, setVisCfg] = useState({ window: 'all', customDays: null, customFrom: null });
  var arFloor = floorDateFor({ window: visCfg.window, customDays: visCfg.customDays, customFrom: visCfg.customFrom, isSuperAdmin: isSuperAdmin }, new Date());

  function safe(q) { return q.then(function (r) { return r && r.data ? r.data : []; }).catch(function () { return []; }); }
  function loadHistory() {
    if (!mayView) { setLoading(false); return; }
    fetch('/api/admin/visibility').then(function (x) { return x.json(); }).then(function (j) { if (j && j.value) { setVisCfg(j.value); } }).catch(function () {});
    Promise.all([
      safe(fetchAllRows('accounting_customers', '*', 'company_name', true)),
      safe(fetchAllRows('accounting_invoices', '*')),
      safe(fetchAllRows('accounting_invoice_payments', '*')),
      safe(fetchAllRows('accounting_proformas', '*')),
      safe(fetchAllRows('bank_transactions', 'id, posted_date, name, amount_abs, direction')),
      safe(fetchAllRows('wave_business_registry', '*'))
    ]).then(function (res) {
      var reg = res[5] || [];
      var act = getActiveWaveBusiness();
      setCustomers(scopeIfRegistered(res[0] || [], act, reg, true)); setInvoices(scopeIfRegistered(res[1] || [], act, reg, true)); setPayments(scopeIfRegistered(res[2] || [], act, reg, true)); setProformas(scopeIfRegistered(res[3] || [], act, reg, true));
      var bt = {}; (res[4] || []).forEach(function (t) { bt[t.id] = t; }); setBankTxns(bt);
    }).catch(function (e) { console.error('[ar] load', e); toast.error('Failed to load AR history'); })
      .finally(function () { setLoading(false); });
  }
  useEffect(loadHistory, []);
  useAccountingRefresh(loadHistory, mayView && !loading);

  // payments grouped by invoice
  function hubPaidForInvoice(invId) {
    var sum = 0; payments.forEach(function (p) { if (p.accounting_invoice_id === invId && !isPaymentVoid(p)) sum += n(p.amount); }); return sum;
  }
  // v55.83-KC (Codex/Max — "AL MOUSTAFA 98 vs 53"): Wave-IMPORTED invoices link by wave_customer_id, NOT
  // accounting_customer_id, so matching only on accounting_customer_id UNDER-COUNTS a customer's invoices.
  // Also match by the customer's wave_customer_id when present (no bleed: only this customer's Wave id).
  function custWaveId(custId) { var c = customers.find(function (x) { return x.id === custId; }); return c && c.wave_customer_id ? c.wave_customer_id : null; }
  // v55.83-PW (Max): "merge and unmerge more than one customer to make it one
  // set of data aggregated... see the names together." A merged customer
  // points at its primary (merged_into); every lookup below aggregates across
  // the WHOLE group. Nothing on invoices/payments is rewritten — unmerge just
  // clears the pointer.
  function groupMembers(custId) {
    var ids = [custId];
    customers.forEach(function (c) { if (c.merged_into === custId) { ids.push(c.id); } });
    return ids;
  }
  function groupWaveIds(custId) {
    var ws = [];
    groupMembers(custId).forEach(function (id2) { var w2 = custWaveId(id2); if (w2) { ws.push(w2); } });
    return ws;
  }
  function groupNames(custId) {
    return groupMembers(custId).map(function (id3) {
      var c3 = customers.find(function (x) { return x.id === id3; });
      return c3 ? (c3.company_name || c3.contact_name || '?') : '?';
    });
  }
  function mergeInto(memberId, primaryId) {
    if (!memberId || memberId === primaryId) { return; }
    // flatten: anything already merged into the member follows it to the new primary
    var toMove = [memberId];
    customers.forEach(function (c) { if (c.merged_into === memberId) { toMove.push(c.id); } });
    supabase.from('accounting_customers').update({ merged_into: primaryId }).in('id', toMove).select('id').then(function (r) {
      if (r.error) { toast.error('Merge failed: ' + r.error.message + (/merged_into/.test(r.error.message) ? ' — run the PW SQL first.' : '')); return; }
      setCustomers(customers.map(function (c) { return toMove.indexOf(c.id) >= 0 ? Object.assign({}, c, { merged_into: primaryId }) : c; }));
      toast.success('Merged — totals now aggregated. Unmerge any time.');
    });
  }
  function unmergeOne(memberId) {
    supabase.from('accounting_customers').update({ merged_into: null }).eq('id', memberId).select('id').then(function (r) {
      if (r.error) { toast.error('Unmerge failed: ' + r.error.message); return; }
      setCustomers(customers.map(function (c) { return c.id === memberId ? Object.assign({}, c, { merged_into: null }) : c; }));
      toast.success('Unmerged — the name is its own customer again.');
    });
  }
  function invoicesFor(custId) { var ids = groupMembers(custId); var ws = groupWaveIds(custId); return invoices.filter(function (i) { return ids.indexOf(i.accounting_customer_id) >= 0 || (i.wave_customer_id && ws.indexOf(i.wave_customer_id) >= 0); }); }
  function proformasFor(custId) { var ids = groupMembers(custId); var ws = groupWaveIds(custId); return proformas.filter(function (p) { return ids.indexOf(p.accounting_customer_id) >= 0 || (p.wave_customer_id && ws.indexOf(p.wave_customer_id) >= 0); }); }
  function paymentsFor(custId) {
    var invIds = {}; invoicesFor(custId).forEach(function (i) { invIds[i.id] = true; });
    var gids = groupMembers(custId);
    return payments.filter(function (p) { return gids.indexOf(p.accounting_customer_id) >= 0 || invIds[p.accounting_invoice_id]; });
  }

  // v55.83-KB (Max, final call — overrides the earlier AR-aging-exemption): EMPLOYEES see ONLY the
  // permitted period in EVERY bubble, INCLUDING Open balance. Only a super-admin sees the full all-time
  // numbers. arFloor is null for super-admin → window == all-time (they see everything); for an employee
  // arFloor is set → every total/count is limited to invoices dated within the window.
  function summary(custId) {
    var invs = invoicesFor(custId);
    var s = { invoiced: 0, waveePaid: 0, hubPaid: 0, open: 0, openCount: 0, paidCount: 0, partialCount: 0, overdueCount: 0, settledCount: 0, windowed: !!arFloor };
    var today = new Date().toISOString().substring(0, 10);
    invs.forEach(function (i) {
      if (!isArEligible(i)) return;  // shared rule: drafts + void/cancelled/archived/deleted excluded; unsent INCLUDED
      if ((i.currency || 'USD') !== 'USD') return; // keep currencies separate — USD summary only
      if (!isWithinWindow(i.invoice_date, arFloor)) { return; } // employees: ONLY the permitted period (every bubble)
      var total = n(i.total_amount);
      var wave = n(i.wave_imported_paid);
      var hub = hubPaidForInvoice(i.id);
      var bal = total - wave - hub;
      // Settled: balance 0 as per settlement — not open, not overdue, and NOT counted as paid (Codex 11 Dec 05:30). The paid amounts
      // (Wave and Hub) are the recorded payments, unchanged.
      var settledNow = bal > 0.0001 && isInvoiceSettled(i); if (settledNow) { bal = 0; }
      s.invoiced += total; s.waveePaid += wave; s.hubPaid += hub; s.open += bal;
      if (settledNow) s.settledCount++;
      else if (bal <= 0.0001) s.paidCount++;
      else { s.openCount++; if (wave + hub > 0.0001) s.partialCount++; if (i.due_date && i.due_date < today) s.overdueCount++; }
    });
    s.totalPaid = s.waveePaid + s.hubPaid;
    return s;
  }

  // v55.83-JZ (Codex — "AL MOUSTAFA 53 vs 98"): explain the invoice count. Shows exactly why the AR
  // summary counts fewer invoices than the customer's total: drafts, void/cancelled/archived/deleted,
  // and non-USD currencies are excluded from AR; the visibility window hides older DETAIL rows for
  // non-super-admins (balances stay all-time). So total = arEligibleUsd + excluded; displayed ≤ total.
  function breakdown(custId) {
    var invs = invoicesFor(custId);
    var w = custWaveId(custId);
    var b = { total: invs.length, arUsd: 0, paid: 0, open: 0, excludedDraft: 0, excludedDead: 0, excludedNonUsd: 0, hiddenByWindow: 0, displayed: 0, byAcctId: 0, byWaveId: 0 };
    invs.forEach(function (i) {
      // linkage provenance — proves where the count comes from (direct Hub link vs Wave-imported link).
      if (i.accounting_customer_id === custId) { b.byAcctId++; } else if (w && i.wave_customer_id === w) { b.byWaveId++; }
      var dead = isDead(i);
      var elig = isArEligible(i);
      var usd = (i.currency || 'USD') === 'USD';
      if (dead) { b.excludedDead++; }
      else if (!elig) { b.excludedDraft++; }   // remaining non-eligible = true drafts
      else if (!usd) { b.excludedNonUsd++; }
      else {
        b.arUsd++;
        var bal = n(i.total_amount) - n(i.wave_imported_paid) - hubPaidForInvoice(i.id);
        if (bal > 0.0001 && isInvoiceSettled(i)) { b.settled = (b.settled || 0) + 1; } // Settled: neither open nor paid
        else if (bal <= 0.0001) { b.paid++; } else { b.open++; }
      }
      // displayed in the windowed detail list (super-admin: arFloor null → all shown)
      if (isWithinWindow(i.invoice_date, arFloor)) { b.displayed++; } else { b.hiddenByWindow++; }
    });
    return b;
  }

  if (!mayView) return <div className="p-6"><RestrictedNotice title="Customer AR History restricted" message="Requires Accounting Customers: View (ACCT-002) or Customer: View AR. Bank View is NOT required." /></div>;
  if (loading) return <div className="p-6 text-slate-300">Loading customer AR history…</div>;

  var listed = customers.filter(function (c) {
    if (c.merged_into) { return false; } // folded into its primary — names shown together there
    if (filter === 'review' && c.needs_review !== true) return false;
    if (filter === 'open' && summary(c.id).open <= 0.0001) return false;
    if (search.trim()) { var q = search.trim().toLowerCase(); if ((c.company_name || '').toLowerCase().indexOf(q) < 0 && (c.email || '').toLowerCase().indexOf(q) < 0) return false; }
    return true;
  });
  var selCust = sel ? customers.filter(function (c) { return c.id === sel; })[0] : null;
  var sum = selCust ? summary(selCust.id) : null;

  return (
    <div className="p-4 text-slate-100">
      <div className="text-lg font-extrabold mb-2">📒 Customer AR History</div>
      <div className="flex gap-4" style={{ alignItems: 'flex-start' }}>
        {/* left: customer list */}
        <div style={{ width: '300px', flexShrink: 0 }}>
          <input value={search} onChange={function (e) { setSearch(e.target.value); }} placeholder="Search customers…" className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs mb-2" />
          <div className="flex gap-1 mb-2">
            {['all', 'review', 'open'].map(function (fk) {
              return <button key={fk} onClick={function () { setFilter(fk); }} className={'px-2 py-1 text-[11px] rounded font-bold ' + (filter === fk ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300')}>{fk === 'all' ? 'All' : fk === 'review' ? 'Needs review' : 'Open balance'}</button>;
            })}
          </div>
          <div style={{ maxHeight: '70vh', overflowY: 'auto' }} className="border border-slate-700 rounded">
            {listed.length === 0 ? <div className="p-3 text-slate-400 italic text-xs">No customers.</div> :
              listed.map(function (c) {
                var st = summary(c.id);
                return (
                  <div key={c.id} onClick={function () { setSel(c.id); }} className={'px-2 py-1.5 cursor-pointer border-b border-slate-800 ' + (sel === c.id ? 'bg-slate-700' : 'hover:bg-slate-800')}>
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-xs text-slate-100 truncate">{groupNames(c.id).join(' + ') || '(no name)'}</span>
                      {groupMembers(c.id).length > 1 && <span className="text-[9px] rounded px-1 py-0.5 font-extrabold" style={{ background: '#e0e7ff', color: '#312e81' }}>⛓ {groupMembers(c.id).length} merged</span>}
                      {c.needs_review === true && <span className="text-[9px] bg-amber-400 text-amber-950 rounded px-1 font-bold">review</span>}
                    </div>
                    <div className="text-[10px] text-slate-400">Open: {tot(st.open)}</div>
                  </div>
                );
              })}
          </div>
        </div>

        {/* right: detail */}
        <div style={{ flex: 1, minWidth: 0 }}>
          {!selCust ? <div className="text-slate-400 italic text-sm p-4">Select a customer to see their receivables history.</div> : (
            <div>
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <div className="text-base font-extrabold">{groupNames(selCust.id).join(' + ')}</div>
                {groupMembers(selCust.id).length > 1 && <span className="text-[10px] rounded px-1.5 py-0.5 font-bold" style={{ background: '#e0e7ff', color: '#312e81' }}>⛓ one customer, {groupMembers(selCust.id).length} names — totals aggregated</span>}
                {selCust.needs_review === true && <span className="text-[10px] bg-amber-400 text-amber-950 rounded px-1.5 py-0.5 font-bold">NEEDS REVIEW (placeholder from import)</span>}
              </div>
              {/* v55.83-PW — merge/unmerge (super admin): non-destructive, one
                  pointer per merged name; unmerge restores instantly. */}
              {isSuperAdmin && <div className="flex gap-2 items-center flex-wrap mb-2 rounded-lg p-2" style={{ background: '#0f172a', border: '1px solid #334155' }}>
                <span className="text-[10px] font-extrabold text-slate-300">⛓ Merge:</span>
                <select value="" onChange={function (e) { if (e.target.value) { mergeInto(e.target.value, selCust.id); } }}
                  className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-[11px]" style={{ maxWidth: 260 }}>
                  <option value="">merge another customer into this one…</option>
                  {customers.filter(function (c5) { return c5.id !== selCust.id && !c5.merged_into; }).map(function (c5) {
                    return <option key={c5.id} value={c5.id}>{c5.company_name || c5.contact_name || '(no name)'}</option>;
                  })}
                </select>
                {groupMembers(selCust.id).filter(function (id5) { return id5 !== selCust.id; }).map(function (id5) {
                  var c6 = customers.find(function (x) { return x.id === id5; });
                  return <span key={id5} className="inline-flex items-center gap-1 text-[10px] font-bold rounded px-1.5 py-0.5" style={{ background: '#1e293b', color: '#e2e8f0', border: '1px solid #334155' }}>
                    {(c6 && (c6.company_name || c6.contact_name)) || '?'}
                    <button onClick={function () { unmergeOne(id5); }} title="Unmerge — this name becomes its own customer again" className="font-extrabold" style={{ color: '#f87171' }}>✕ unmerge</button></span>;
                })}
                <span className="text-[9px] text-slate-500">Nothing is rewritten — invoices keep their original customer; unmerge any name any time.</span>
              </div>}
              <div className="flex gap-2 items-center flex-wrap" style={{ display: 'none' }}>
                <span className="text-[11px] text-slate-400 ml-1" title="Org history-visibility window (super admin sets it in Settings → Accounting Visibility). Employees see ONLY this window — every total, count and balance is limited to it. Super-admin sees all history.">Visibility: <b className={arFloor ? 'text-sky-300' : 'text-slate-200'}>{isSuperAdmin ? 'All history (super-admin)' : labelForWindow(visCfg.window, visCfg.customDays)}</b>{arFloor ? <span> (everything from {arFloor})</span> : null}</span>
              </div>

              {/* AR summary — v55.83-KB: EVERY bubble reflects the permitted window for employees; super-admin sees all. */}
              <div className="grid grid-cols-4 gap-2 mb-3">
                <Card label="Total invoiced" val={tot(sum.invoiced)} bg="bg-slate-100 text-slate-900" />
                <Card label="Paid (Wave)" val={tot(sum.waveePaid)} bg="bg-sky-100 text-sky-950" />
                <Card label="Paid (Hub/Plaid)" val={tot(sum.hubPaid)} bg="bg-violet-100 text-violet-950" />
                <Card label="Open balance" val={tot(sum.open)} bg="bg-rose-100 text-rose-950" />
              </div>
              <div className="text-[10px] text-slate-500 mb-2 -mt-1">{sum.windowed ? <span>These totals show the permitted window only: <b>{labelForWindow(visCfg.window, visCfg.customDays)}</b> (from {arFloor}). A super-admin set this in Settings → Accounting Visibility.</span> : <span>Showing <b>all history</b> (super-admin).</span>}</div>
              <div className="flex gap-2 mb-2 text-[11px]">
                <Pill label="Open" v={sum.openCount} c="bg-rose-600 text-white" />
                <Pill label="Paid" v={sum.paidCount} c="bg-emerald-600 text-white" />
                {sum.settledCount > 0 && <span className="rounded px-2 py-1 font-bold" style={{ background: SETTLED_COLOURS.chip, color: SETTLED_COLOURS.text }} title={SETTLED_BALANCE_TEXT}>Settled: {sum.settledCount}</span>}
                <Pill label="Partial" v={sum.partialCount} c="bg-amber-500 text-amber-950" />
                <Pill label="Overdue" v={sum.overdueCount} c="bg-rose-800 text-white" />
                <Pill label="Total paid" v={tot(sum.totalPaid)} c="bg-slate-700 text-white" />
              </div>
              {/* v55.83-JZ — invoice-count breakdown so a "98 vs 53" mismatch is explainable on-screen. */}
              {(function () {
                var b = breakdown(selCust.id);
                var excluded = b.excludedDraft + b.excludedDead + b.excludedNonUsd;
                return (
                  <div className="mb-4 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2 leading-5">
                    <b>Invoice count for this customer:</b> {b.total} total ({b.byAcctId} linked directly{b.byWaveId > 0 ? ', ' + b.byWaveId + ' linked via Wave customer id' : ''}) · <b>{b.arUsd}</b> counted in AR all-time (USD) = {b.open} open + {b.paid} paid{b.settled ? ' + ' + b.settled + ' settled' : ''}.
                    {excluded > 0 ? <span> · {excluded} excluded from AR ({b.excludedDraft} draft, {b.excludedDead} void/cancelled/archived/deleted, {b.excludedNonUsd} non-USD).</span> : null}
                    {arFloor ? <span> · Employees see only the window: <b>{b.displayed} invoice row(s) shown, {b.hiddenByWindow} older hidden</b>, and every total/balance above is limited to that window. (You, super-admin, see all-time.)</span> : null}
                  </div>
                );
              })()}

              {/* invoices */}
              <Section title="Invoices">
                <div className="overflow-x-auto"><table className="w-full text-xs">
                  <thead><tr className="text-slate-400 text-left"><th className="py-1">Invoice</th><th>Source</th><th className="cursor-pointer select-none text-sky-300 hover:text-sky-200" onClick={function () { setInvSort(invSort === 'desc' ? 'asc' : 'desc'); }} title="Click to sort by date">Date {invSort === 'desc' ? '▼' : '▲'}</th><th>Due</th><th>Status</th><th className="text-right">Total</th><th className="text-right">Wave paid</th><th className="text-right">Hub paid</th><th className="text-right">Balance</th><th>Sync</th></tr></thead>
                  <tbody>{invoicesFor(selCust.id).filter(function (i) { return isWithinWindow(i.invoice_date, arFloor); }).slice().sort(function (a, b) { var da = a.invoice_date || ''; var db = b.invoice_date || ''; if (da === db) return 0; return (invSort === 'desc' ? (da < db ? 1 : -1) : (da < db ? -1 : 1)); }).map(function (i) {
                    var hub = hubPaidForInvoice(i.id); var bal = n(i.total_amount) - n(i.wave_imported_paid) - hub; var dead = isDead(i);
                    var settledRow = !dead && bal > 0.0001 && isInvoiceSettled(i); if (settledRow) { bal = 0; } // balance 0 as per settlement
                    return <tr key={i.id} className={'border-t border-slate-800 ' + (dead ? 'opacity-50 line-through' : '')}>
                      <td className="py-1 font-bold"><button onClick={function () { setPeekId(i.id); }} title="Open this invoice — details, items, payments, and ✏ Edit" className="underline decoration-dotted" style={{ color: '#7dd3fc' }}>{i.invoice_number || i.id.slice(0, 6)}</button></td>
                      <td>{i.source === 'wave_import' ? <span className="text-[9px] bg-sky-700 text-white rounded px-1">Wave</span> : <span className="text-[9px] bg-emerald-700 text-white rounded px-1">Hub</span>}{i.is_historical ? <span className="ml-1 text-[9px] bg-slate-600 text-white rounded px-1">hist</span> : null}</td>
                      <td>{i.invoice_date || ''}</td><td>{i.due_date || ''}</td><td>{settledRow ? <span className="px-1 rounded text-[10px] font-extrabold" style={{ background: SETTLED_COLOURS.chip, color: SETTLED_COLOURS.text }} title={SETTLED_BALANCE_TEXT}>SETTLED</span> : (i.payment_status || '')}{i.record_status && i.record_status !== 'active' ? ' · ' + i.record_status : ''}</td>
                      <td className="text-right">{money(i.total_amount, showAmt)}</td><td className="text-right">{money(i.wave_imported_paid, showAmt)}</td><td className="text-right">{money(hub, showAmt)}</td>
                      <td className="text-right font-bold">{money(bal, showAmt)}</td><td>{isHubPreload(i) && !i.wave_invoice_id && i.wave_sync_status !== 'synced' ? 'Hub only' : i.wave_sync_status || ''}</td>
                    </tr>;
                  })}</tbody>
                </table></div>
              </Section>

              {/* payments */}
              <Section title="Payment history (Hub / Plaid matches)">
                <div className="text-[10px] text-slate-400 italic mb-1">Wave-imported invoices carry only an aggregate paid total (shown per invoice as "Wave paid") — Wave's API does not expose individual historical payment dates. Bank-matched payments below show full detail.</div>
                {paymentsFor(selCust.id).length === 0 ? <div className="text-slate-400 italic text-xs">No Hub/Plaid payments matched yet. (Wave-imported paid amounts are shown per invoice above, not as separate payments.)</div> :
                  <div className="overflow-x-auto"><table className="w-full text-xs">
                    <thead><tr className="text-slate-400 text-left"><th className="py-1">Date</th><th>Bank description</th><th className="text-right">Amount</th><th>Source</th><th>Sync to Wave</th></tr></thead>
                    <tbody>{paymentsFor(selCust.id).filter(function (p) { return isWithinWindow(p.payment_date || (bankTxns[p.bank_transaction_id] && bankTxns[p.bank_transaction_id].posted_date), arFloor); }).map(function (p) {
                      var bt = p.bank_transaction_id ? bankTxns[p.bank_transaction_id] : null;
                      var sync = paymentSyncDisplay(p, invoiceById.get(p.accounting_invoice_id));
                      var failed = sync === 'failed' || sync === 'sync failed';
                      return <tr key={p.id} className="border-t border-slate-800">
                        <td className="py-1">{p.payment_date || (bt && bt.posted_date) || ''}</td>
                        <td>{bt && bt.name ? bt.name : (p.memo || '—')}</td>
                        <td className="text-right font-bold">{money(p.amount, showAmt)}</td>
                        <td>{p.source || ''}</td>
                        <td><span title={failed ? p.sync_error || '' : ''} className={sync === 'Synced to Wave' ? 'text-emerald-400' : failed ? 'text-rose-400' : sync === 'Pending Wave sync' ? 'text-amber-400' : 'text-slate-300'}>{sync}</span></td>
                      </tr>;
                    })}</tbody>
                  </table></div>}
              </Section>

              {/* proformas */}
              <Section title="Proformas">
                {proformasFor(selCust.id).length === 0 ? <div className="text-slate-400 italic text-xs">No proformas.</div> :
                  <div className="overflow-x-auto"><table className="w-full text-xs">
                    <thead><tr className="text-slate-400 text-left"><th className="py-1">Proforma</th><th>Status</th><th className="text-right">Total</th><th>Converted invoice</th></tr></thead>
                    <tbody>{proformasFor(selCust.id).filter(function (pf) { return isWithinWindow(pf.proforma_date, arFloor); }).map(function (pf) {
                      return <tr key={pf.id} className="border-t border-slate-800"><td className="py-1 font-bold text-slate-100">{pf.proforma_number || pf.id.slice(0, 6)}</td><td>{pf.status || ''}</td><td className="text-right">{money(pf.total_amount, showAmt)}</td><td>{pf.converted_invoice_id ? 'yes' : '—'}</td></tr>;
                    })}</tbody>
                  </table></div>}
              </Section>

              {/* deductions placeholder */}
              <Section title="Deductions / claims">
                <div className="text-slate-400 italic text-xs">Deductions not yet enabled.</div>
              </Section>
            </div>
          )}
        </div>
      </div>
      {peekId && <InvoicePeek invoiceId={peekId} onClose={function () { setPeekId(null); }} onEdit={openInvoiceEditor} />}
    </div>
  );
}

function Card(props) { return <div className={'rounded p-2 ' + props.bg}><div className="text-[10px] font-semibold opacity-80">{props.label}</div><div className="text-base font-extrabold">{props.val}</div></div>; }
function Pill(props) { return <span className={'rounded px-2 py-1 font-bold ' + props.c}>{props.label}: {props.v}</span>; }
function Section(props) { return <div className="mb-4"><div className="text-xs font-bold text-slate-300 mb-1 border-b border-slate-700 pb-0.5">{props.title}</div>{props.children}</div>; }
