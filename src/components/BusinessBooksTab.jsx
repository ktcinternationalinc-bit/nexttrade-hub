'use client';
// v55.83-OQ — Accounting > All Invoices (Max, Oct 13): "one tab that shows
// everything, closed and open invoices, for each type. US business and Egypt
// business — these are 2 separate businesses."
// Every recorded invoice appears here with independent confirmation and payment
// status. Only unposted Preload invoices live in Drafts. US = USD, Egypt = EGP.
import { useAccountingRefresh } from './CategoryPicker';
import React, { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { bankSessionHeaders } from '../lib/bank-visibility-client'; // v55.83-QM — match deposits from here too
import InvoicePeek from './InvoicePeek'; // v55.83-QN — click an invoice number → details + ✏ Edit
import { isPaymentVoid } from '../lib/payment-matching';
import { canViewArInvoiceBalances } from '../lib/bank-permissions'; // eslint-disable-line no-unused-vars
import { acctAccess, canSeeInsight } from '../lib/accounting-access'; // v55.83-RE
import { fetchAllRows } from '../lib/fetch-all-rows';
import { businessOfInvoice } from '../lib/business-of';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WQ — every accounting call carries the signed-in person's token
import { isInvoiceSettled, SETTLED_COLOURS, SETTLED_BALANCE_TEXT } from '../lib/invoice-settled'; // Max 10 + 11 Dec 2026 — Settled invoices

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }

export default function BusinessBooksTab(props) {
  var userProfile = props.userProfile || null;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
  // v55.83-RE (Max, Nov 8 15:12): All Invoices = Invoiced / Paid / Still Open
  // and their invoices — the P3 Invoicing & Collections group (P1 required).
  var mayView = acctAccess(isSuperAdmin, modulePerms, userProfile && userProfile.role, 'wave').inv; // RF — Wave Hub screen
  // Max 9 Dec 2026 — Managerial accounting insight (U.S.): without it the three money totals show "Restricted"; the rows stay.
  var seeInsight = canSeeInsight(isSuperAdmin === true, modulePerms);

  var [biz, setBiz] = useState('US');
  var [from, setFrom] = useState('2026-06-01');
  var [to, setTo] = useState('');
  var [preset, setPreset] = useState('Jun 1 →');
  var [statusFilter, setStatusFilter] = useState('all'); // all | open | paid | confirmed
  // v55.83-TQ (Max, Nov 17: "i need a search and sort here") — search any column; click a column heading to sort by it
  var [q, setQ] = useState('');
  var [sortK, setSortK] = useState('inv_date');
  var [sortD, setSortD] = useState(-1); // -1 = newest / largest first
  var [mInv, setMInv] = useState(null);     // v55.83-QM (Max 15:33 "add the matching... on this location as well") — {invoice, invoice_open, candidates}
  var [mAmt2, setMAmt2] = useState({});
  var [mBusy, setMBusy] = useState(false);
  var [mErr2, setMErr2] = useState('');
  var [peekId2, setPeekId2] = useState(null); // v55.83-QN (Max 15:49)
  var onGo2 = props.onGo || function () {};
  function openInvoiceEditor2(idQ) {
    try { window.__ntOpenInvoiceEdit = idQ; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: idQ })); } catch (eQ2) {}
    setPeekId2(null); onGo2('invoices');
  }
  var [raw, setRaw] = useState(null);
  var [loading, setLoading] = useState(true);
  // Invoices merge (5 Dec 2026, Max) — inside the one Invoices try-out screen (InvoicesMergedTab) its header chooses the
  // business (US or Egypt, never both) and the search words, and this view takes the new black look. DISPLAY ONLY:
  // the rows, totals, status rule and matching below are untouched. Without props.merged nothing here changes.
  var M = props.merged || null;
  if (M) { biz = M.biz === 'EG' ? 'EG' : 'US'; q = M.search || ''; }
  var dk = !!M;
  var noWave = !!(M && M.noWave === true); // the new Invoices (30 Dec 2026): the Hub is the only source — no Source / In Wave columns there
  function dkCard(base, tone) { if (!dk) { return base; } return { background: '#14181d', color: '#ffffff', border: '1px solid #303a46', borderTop: '3px solid ' + (tone || '#4a5868'), outline: base.outline && base.outline !== 'none' ? '2px solid #f5b800' : 'none' }; }
  function dkBtn(base, act) { if (!dk) { return base; } return act ? { background: '#ffffff', color: '#000000', border: '1px solid #ffffff' } : { background: '#14181d', color: '#ffffff', border: '1px solid #303a46' }; }

  function iso(d) { return d.toISOString().substring(0, 10); }
  function agoDays(n) { var d = new Date(); d.setDate(d.getDate() - n); return iso(d); }
  var PRESETS = [
    ['Jun 1 →', '2026-06-01', ''],
    ['Last 3 months', agoDays(90), ''],
    ['This year', '2026-01-01', ''],
    ['2025', '2025-01-01', '2025-12-31'],
    ['All history', '', '']
  ];

  function load() { // v55.83-QM — reusable so matching refreshes the list
    if (!mayView) { setLoading(false); return; }
    Promise.all([
      fetchAllRows('hub_invoice_register_32', '*', 'id', true).catch(function () { return { data: [] }; }),
      fetchAllRows('accounting_customers', 'id,company_name,contact_name,business_tag').catch(function () { return { data: [] }; }),
      fetchAllRows('accounting_invoice_payments', 'accounting_invoice_id,amount,payment_date,sync_status,voided').catch(function () { return { data: [] }; })
    ]).then(function (r) {
      setRaw({ inv: (r[0] && r[0].data) || [], custs: (r[1] && r[1].data) || [], pays: (r[2] && r[2].data) || [] });
    }).catch(function () { setRaw({ inv: [], custs: [], pays: [] }); }).finally(function () { setLoading(false); });
  }
  useAccountingRefresh(load, mayView && !loading);
  useEffect(function () { load(); }, []); // eslint-disable-line

  if (!mayView) { return <div className="bg-white rounded-xl border border-slate-200 p-4 text-xs text-slate-600 font-bold">Restricted — needs "P3 · Invoicing & Collections" (with P1 · Accounting Access) in Settings → 🏦 Banking & Accounting Access.</div>; }
  if (loading || !raw) { return <div className="bg-white rounded-xl border border-slate-200 p-4 text-xs text-slate-500">Loading all invoices…</div>; }

  var activeCur = biz === 'EG' ? 'EGP' : 'USD';
  var lockTotals = biz === 'US' && !seeInsight; // the U.S. side only (Max 9 Dec)
  function tot(n) { return lockTotals ? 'Restricted' : fmt(n); }
  var sym = activeCur === 'EGP' ? 'EGP ' : '$';
  var custName = {}; var custBizTag = {};
  raw.custs.forEach(function (c) { custName[c.id] = c.company_name || c.contact_name || ''; if (c.business_tag) { custBizTag[c.id] = c.business_tag; } });
  // v55.83-OS — the shared Wave-bound rule: US = in Wave or headed there.
  function bizOfInv(i) { return businessOfInvoice(i, custBizTag); }
  var payByInv = {};
  raw.pays.forEach(function (p) { if (isPaymentVoid(p)) { return; } payByInv[p.accounting_invoice_id] = (payByInv[p.accounting_invoice_id] || 0) + (Number(p.amount) || 0); });

  var rows = []; var tInvoiced = 0, tPaidAmt = 0, tOpen = 0; var cPaid = 0, cOpen = 0, cConfirmed = 0, cCredit = 0; var otherCurCount = 0;
  var cSettled = 0; // Settled invoices (Max 10 + 11 Dec 2026)
  var paidInPeriod = 0;
  raw.inv.forEach(function (i) {
    var rs = i.record_status;
    if (rs === 'void' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') { return; }
    if (bizOfInv(i) !== biz) { return; } // OR: the customer's business decides — an Egyptian customer's USD invoice stays in the Egypt book
    var idt = i.invoice_date || '';
    if (from && idt && idt < from) { return; }
    if (to && idt && idt > to) { return; }
    var total = r2(i.total_amount);
    var paid = r2((Number(i.wave_imported_paid) || 0) + (payByInv[i.id] || 0));
    var bal = r2(total - paid);
    var isDraft = i.hub_invoice_status !== 'confirmed' && (i.wave_status ? i.wave_status === 'DRAFT' : i.approval_status !== 'approved');
    if (i.hub_invoice_status === 'confirmed') { cConfirmed += 1; }
    var st;
    if (isDraft && Math.abs(bal - total) < 0.005 && paid < 0.005 && bal > 0.005) { st = 'DRAFT'; cOpen += 1; }
    else if (bal < -0.005) { st = 'CREDIT'; cCredit += 1; }
    else if (bal <= 0.005) { st = 'PAID'; cPaid += 1; }
    else if (paid > 0.005) { st = 'PARTIAL'; cOpen += 1; }
    else { st = 'UNPAID'; cOpen += 1; }
    // Settled (Max 10 + 11 Dec 2026): "balance 0 as per settlement" — its own SETTLED status (teal), out of Open and Still open.
    // The stored total and paid are untouched: the books, Wave and the tax reports still show the invoice open.
    var settled = isInvoiceSettled(i) && (st === 'UNPAID' || st === 'PARTIAL');
    if (settled) { st = 'SETTLED'; cOpen -= 1; cSettled += 1; }
    var rowCur = i.currency || 'USD';
    // Money cards stay single-currency (the book's main currency); invoices in
    // another currency are listed with their own symbol and counted separately.
    // v55.83-OT (Max): Hub drafts are REAL invoices — entered = counted.
    // v55.83-OV: true WAVE drafts (unapproved inside Wave) stay out of money
    // totals, matching the dashboard's isArEligible — listed with chip only.
    var isWaveDraft = i.wave_status === 'DRAFT';
    if (rowCur === activeCur && !isWaveDraft) { tInvoiced = r2(tInvoiced + total); tPaidAmt = r2(tPaidAmt + paid); if (bal > 0.005 && !settled) { tOpen = r2(tOpen + bal); } }
    if (rowCur !== activeCur) { otherCurCount += 1; }
    rows.push({ id: i.id, num: i.invoice_number || '(no number)', cust: custName[i.accounting_customer_id] || '', inv_date: idt, due_date: i.due_date || '', total: total, paid: paid, balance: settled ? 0 : bal, settled: settled, status: st, confirmed: i.hub_invoice_status === 'confirmed', waveDraft: isWaveDraft, cur: rowCur, in_wave: !!i.wave_invoice_id, source: i.source === 'wave_import' ? 'Wave' : 'Hub', rel: String(i.release_number || i.po_so_number || '') });
  });
  raw.pays.forEach(function (p) {
    if (isPaymentVoid(p)) { return; }
    var pd = p.payment_date || '';
    if (!pd) { return; }
    if (from && pd < from) { return; }
    if (to && pd > to) { return; }
    var parent = raw.inv.find(function (i) { return i.id === p.accounting_invoice_id; });
    if (!parent || bizOfInv(parent) !== biz || (parent.currency || 'USD') !== activeCur) { return; }
    paidInPeriod = r2(paidInPeriod + (Number(p.amount) || 0));
  });
  var NUMERIC = { total: 1, paid: 1, balance: 1 };
  rows.sort(function (a, b) {
    var x = a[sortK], y = b[sortK];
    if (NUMERIC[sortK]) { x = Number(x) || 0; y = Number(y) || 0; } else { x = String(x == null ? '' : x).toLowerCase(); y = String(y == null ? '' : y).toLowerCase(); }
    if (x === y) { return (a.inv_date || '') < (b.inv_date || '') ? 1 : -1; }
    return (x < y ? -1 : 1) * sortD;
  });
  var qq = q.trim().toLowerCase(); var qNum = Number(qq.replace(/[$,\s]/g, ''));
  var shown = rows.filter(function (r) {
    if (qq) {
      var hay = [r.num, r.cust, r.rel, r.inv_date, r.due_date, r.status === 'DRAFT' ? 'Pending approval' : r.status, r.confirmed ? 'Confirmed' : '', r.source].join(' ').toLowerCase();
      var amtHit = qNum > 0 && [r.total, r.paid, r.balance].some(function (v) { return Math.abs((Number(v) || 0) - qNum) < 0.005 || String((Number(v) || 0).toFixed(2)).indexOf(qq.replace(/[$,\s]/g, '')) >= 0; });
      if (hay.indexOf(qq) < 0 && !amtHit) { return false; }
    }
    if (statusFilter === 'open') { return r.status === 'UNPAID' || r.status === 'PARTIAL'; }
    if (statusFilter === 'paid') { return r.status === 'PAID'; }
    if (statusFilter === 'confirmed') { return r.confirmed; }
    if (statusFilter === 'settled') { return r.status === 'SETTLED'; }
    return true;
  });

  // v55.83-QM — match FROM an invoice: pick the deposits that paid it.
  // Candidates come from invoice_match_candidates (money-in, unapplied
  // remainder, scored); the WRITE is bank-write match_invoice — the same
  // guarded path as everywhere else.
  function openInvMatch(r) {
    setMBusy(true); setMErr2('');
    hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'invoice_match_candidates', invoice_id: r.id, user_id: userProfile && userProfile.id }) })
      .then(function (x) { return x.json(); })
      .then(function (j) {
        if (j && j.ok) {
          var d0 = {};
          (j.candidates || []).forEach(function (c0) { d0[c0.txn.id] = String(Math.min(c0.remaining, j.invoice_open != null ? j.invoice_open : c0.remaining)); });
          setMAmt2(d0); setMInv(j);
        } else { alert((j && j.error) || 'Could not load deposit candidates.'); }
      }).finally(function () { setMBusy(false); });
  }
  function applyInvMatch(c0) {
    var amt0 = Number(mAmt2[c0.txn.id]);
    if (!(amt0 > 0)) { setMErr2('Enter the amount to apply.'); return; }
    setMBusy(true); setMErr2('');
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'match_invoice', txn: c0.txn, invoice: mInv.invoice, amount: amt0, user_id: userProfile && userProfile.id }) });
    }).then(function (x) { return x.json(); }).then(function (j) {
      if (j && (j.ok || j.success)) { openInvMatch({ id: mInv.invoice.id }); load(); }
      else { setMErr2((j && j.error) || 'Match failed.'); }
    }).catch(function (e0) { setMErr2('Could not reach the matching service: ' + ((e0 && e0.message) || 'network error')); })
      .finally(function () { setMBusy(false); });
  }
  function csv() {
    if (!shown.length) { return; }
    var lines = ['invoice,customer,invoice_date,due_date,total,paid,balance,status,hub_invoice_status,source,in_wave'];
    shown.forEach(function (r) { lines.push([r.num, r.cust, r.inv_date, r.due_date, r.total, r.paid, r.balance, r.status === 'DRAFT' ? 'PENDING APPROVAL' : r.status, r.confirmed ? 'confirmed' : 'pending_approval', r.source, r.in_wave ? 'yes' : 'no'].map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',')); });
    var blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'all-invoices-' + biz.toLowerCase() + '.csv'; a.click();
  }
  var STATUS_STYLE = {
    PAID: { background: '#dcfce7', color: '#052e16' }, PARTIAL: { background: '#fef3c7', color: '#451a03' },
    UNPAID: { background: '#fee2e2', color: '#450a0a' }, DRAFT: { background: '#e2e8f0', color: '#334155' },
    CREDIT: { background: '#ede9fe', color: '#3b0764' },
    SETTLED: { background: SETTLED_COLOURS.chip, color: SETTLED_COLOURS.text }
  };
  if (dk) { STATUS_STYLE = { PAID: { background: '#3ddc97', color: '#000000' }, PARTIAL: { background: '#ffb020', color: '#000000' }, UNPAID: { background: '#ff5d5d', color: '#000000' }, DRAFT: { background: '#b0b8c4', color: '#000000' }, CREDIT: { background: '#b79bff', color: '#000000' }, SETTLED: { background: SETTLED_COLOURS.chip, color: '#000000' } }; }
  var th = { background: '#0f172a', color: '#fff' };
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="flex gap-2 items-center flex-wrap mb-2">
        {!M && <div className="text-sm font-extrabold text-slate-900 mr-1">📚 All Invoices</div>}
        {M && <div className="text-xs font-extrabold mr-1" style={{ color: '#ffffff' }}>{biz === 'EG' ? '🇪🇬 Egypt (EGP)' : '🇺🇸 US (USD)'} · totals, payments and matching · period:</div>}
        {!M && [['US', '🇺🇸 US (USD)'], ['EG', '🇪🇬 Egypt (EGP)']].map(function (b) {
          var act = biz === b[0];
          return <button key={b[0]} onClick={function () { setBiz(b[0]); }}
            className="px-2 py-1 rounded-lg text-[10px] font-extrabold"
            style={act ? { background: '#059669', color: '#fff' } : { background: '#f1f5f9', color: '#334155' }}>{b[1]}</button>;
        })}
        {!M && <span className="text-slate-300">|</span>}
        {PRESETS.map(function (ps) {
          var act = preset === ps[0];
          return <button key={ps[0]} onClick={function () { setPreset(ps[0]); setFrom(ps[1]); setTo(ps[2]); }}
            className="px-2 py-1 rounded-lg text-[10px] font-extrabold"
            style={dkBtn(act ? { background: '#0f172a', color: '#fff' } : { background: '#f1f5f9', color: '#334155' }, act)}>{ps[0]}</button>;
        })}
        <input type="date" value={from} onChange={function (e) { setFrom(e.target.value); setPreset('custom'); }} className="px-2 py-1 rounded border border-slate-300 text-xs" />
        <input type="date" value={to} onChange={function (e) { setTo(e.target.value); setPreset('custom'); }} className="px-2 py-1 rounded border border-slate-300 text-xs" />
        <button onClick={csv} className="ml-auto px-2 py-1 rounded text-[10px] font-bold bg-slate-800 text-white">⬇ CSV</button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-2">
        {/* v55.83-QM (Max 15:33): cards are CLICKABLE — the table below IS the underlying data */}
        <div onClick={function () { setStatusFilter('all'); }} className="rounded-lg p-2 cursor-pointer" title="Click: show every invoice behind this number below" style={dkCard({ background: '#f1f5f9', color: '#0f172a', outline: statusFilter === 'all' ? '2px solid #0369a1' : 'none' }, '#ffffff')}><div className="text-[10px] font-bold">Invoiced ({activeCur})</div><div className="text-lg font-black" data-insight-total="invoiced">{tot(tInvoiced)}</div><div className="text-[9px]">{lockTotals ? 'needs Managerial accounting insight · click for rows' : 'Preload drafts excluded · click for rows'}</div></div>
        <div onClick={function () { setStatusFilter('all'); }} className="rounded-lg p-2 cursor-pointer" title="Click: the rows below — the Paid column is what was collected" style={dkCard({ background: '#dcfce7', color: '#052e16' }, '#3ddc97')}><div className="text-[10px] font-bold">Paid in period</div><div className="text-lg font-black" data-insight-total="paid">{tot(paidInPeriod)}</div><div className="text-[9px]">{lockTotals ? 'needs Managerial accounting insight · click for rows' : 'recorded payments · click for rows'}</div></div>
        <div onClick={function () { setStatusFilter('open'); }} className="rounded-lg p-2 cursor-pointer" title="Click: only the invoices still carrying a balance" style={dkCard(lockTotals ? { background: '#f1f5f9', color: '#0f172a', outline: statusFilter === 'open' ? '2px solid #0369a1' : 'none' } : { background: tOpen ? '#fee2e2' : '#dcfce7', color: tOpen ? '#450a0a' : '#052e16', outline: statusFilter === 'open' ? '2px solid #0369a1' : 'none' }, lockTotals ? '#4a5868' : tOpen ? '#ff5d5d' : '#3ddc97')}><div className="text-[10px] font-bold">Still open</div><div className="text-lg font-black" data-insight-total="open">{tot(tOpen)}</div><div className="text-[9px]">{lockTotals ? 'needs Managerial accounting insight · click for rows' : 'click for rows'}</div></div>
        <div onClick={function () { setStatusFilter('paid'); }} className="rounded-lg p-2 cursor-pointer" title="Click: the closed (fully paid) invoices" style={dkCard({ background: '#f1f5f9', color: '#0f172a', outline: statusFilter === 'paid' ? '2px solid #0369a1' : 'none' }, '#3ddc97')}><div className="text-[10px] font-bold">Closed · Open</div><div className="text-lg font-black">{cPaid} · {cOpen}</div>{cCredit ? <div className="text-[9px]">+ {cCredit} overpaid</div> : <div className="text-[9px]">click for rows</div>}</div>
        <div onClick={function () { setStatusFilter('confirmed'); }} className="rounded-lg p-2 cursor-pointer" title="Show confirmed Hub invoices" style={dkCard({ background: cConfirmed ? '#e2e8f0' : '#f1f5f9', color: '#334155', outline: statusFilter === 'confirmed' ? '2px solid #0369a1' : 'none' }, '#b0b8c4')}><div className="text-[10px] font-bold">Confirmed</div><div className="text-lg font-black">{cConfirmed}</div><div className="text-[9px]">Hub invoices · click for rows</div></div>
      </div>
      <div className="flex gap-1 mb-2">
        {[['all', 'All'], ['open', 'Open'], ['paid', 'Closed (paid)'], ['confirmed', 'Confirmed'], ['settled', 'Settled']].map(function (f) {
          var act = statusFilter === f[0];
          return <button key={f[0]} onClick={function () { setStatusFilter(f[0]); }}
            className="px-2 py-1 rounded text-[10px] font-extrabold"
            style={dkBtn(act ? { background: '#0369a1', color: '#fff' } : { background: '#f1f5f9', color: '#334155' }, act)}>{f[1]}</button>;
        })}
        {!M && <input value={q} onChange={function (e) { setQ(e.target.value); }} placeholder="🔍 search invoice #, customer, release, amount…" className="ml-2 px-2 py-1 rounded border border-slate-300 text-[11px] nt-light" style={{ width: 260, background: '#ffffff', color: '#0f172a' }} />}
        {!M && q && <button onClick={function () { setQ(''); }} className="px-1.5 rounded text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>✕</button>}
        <span className="text-[10px] text-slate-500 self-center ml-1">{shown.length} invoice(s){noWave ? '' : ' — Hub-entered and Wave-pushed alike, nothing hidden'}{cSettled ? ' · ' + cSettled + ' settled (' + SETTLED_BALANCE_TEXT.toLowerCase() + ')' : ''}{otherCurCount ? ' · ' + otherCurCount + ' in another currency (listed with own symbol, excluded from the money cards)' : ''}</span>
      </div>
      <div className="overflow-auto rounded border border-slate-200 nt-solid-head" style={{ maxHeight: 480 }}>
        <table className="w-full text-[11px]">
          <thead><tr>{[['num', 'Invoice'], ['cust', 'Customer'], ['inv_date', 'Inv date'], ['due_date', 'Due date'], ['total', 'Total'], ['paid', 'Paid'], ['balance', 'Balance'], ['status', 'Status'], ['source', 'Source'], ['in_wave', 'In Wave'], ['', '']].filter(function (h) { return !noWave || (h[0] !== 'source' && h[0] !== 'in_wave'); }).map(function (h, hi) {
            var on = h[0] && sortK === h[0];
            return <th key={hi} className="px-2 py-1 text-left font-bold sticky top-0" style={Object.assign({}, th, h[0] ? { cursor: 'pointer', userSelect: 'none' } : {})} title={h[0] ? 'Click to sort by ' + h[1] + (on ? ' (click again to reverse)' : '') : ''}
              onClick={h[0] ? function () { if (sortK === h[0]) { setSortD(-sortD); } else { setSortK(h[0]); setSortD(NUMERIC[h[0]] || h[0] === 'inv_date' || h[0] === 'due_date' ? -1 : 1); } } : undefined}>{h[1]}{on ? (sortD > 0 ? ' ▲' : ' ▼') : ''}</th>; })}</tr></thead>
          <tbody>{shown.map(function (r, i) {
            return (
              <tr key={r.id} className="border-t border-slate-200" data-settled={r.settled ? '1' : undefined} style={r.settled ? (dk ? { background: '#000000', color: '#ffffff', borderColor: '#303a46', boxShadow: 'inset 4px 0 0 ' + SETTLED_COLOURS.chip } : { background: SETTLED_COLOURS.row, color: SETTLED_COLOURS.text, boxShadow: 'inset 4px 0 0 ' + SETTLED_COLOURS.bar }) : (dk ? { background: i % 2 ? '#0b0d10' : '#000000', color: '#ffffff', borderColor: '#303a46' } : { background: i % 2 ? '#f8fafc' : '#fff', color: '#0f172a' })}>
                <td className="px-2 py-1 font-mono font-bold whitespace-nowrap"><button onClick={function () { setPeekId2(r.id); }} title="Open this invoice — details, items, payments, and ✏ Edit" className="underline decoration-dotted" style={{ color: dk ? '#f5b800' : '#0369a1' }}>{r.num}</button></td>
                <td className="px-2 py-1 truncate" style={{ maxWidth: 220 }}>{r.cust}</td>
                <td className="px-2 py-1 whitespace-nowrap">{r.inv_date || '—'}</td>
                <td className="px-2 py-1 whitespace-nowrap">{r.due_date || '—'}</td>
                <td className="px-2 py-1 text-right font-mono">{(r.cur === 'EGP' ? 'EGP ' : '$')}{fmt(r.total)}</td>
                <td className="px-2 py-1 text-right font-mono">{(r.cur === 'EGP' ? 'EGP ' : '$')}{fmt(r.paid)}</td>
                <td className="px-2 py-1 text-right font-mono font-bold" title={r.settled ? SETTLED_BALANCE_TEXT + ' — the books, Wave and the tax reports still show it open' : undefined}>{(r.cur === 'EGP' ? 'EGP ' : '$')}{fmt(r.balance)}{r.settled && <div className="text-[9px] font-bold" style={{ fontFamily: 'inherit' }}>as per settlement</div>}</td>
                <td className="px-2 py-1"><span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={STATUS_STYLE[r.status]}>{r.status === 'DRAFT' ? 'PENDING APPROVAL' : r.status}</span>{r.confirmed && <div className="text-[10px] font-bold">Confirmed</div>}{r.waveDraft && <div className="text-[10px]">Wave approval pending · excluded from totals</div>}</td>
                {!noWave && <td className="px-2 py-1"><span className={'text-[9px] rounded px-1 py-0.5 font-bold text-white ' + (r.source === 'Wave' ? 'bg-sky-700' : 'bg-emerald-700')}>{r.source}</span></td>}
                {!noWave && <td className="px-2 py-1 text-[10px] font-bold">{r.in_wave ? '✓' : '—'}</td>}
                <td className="px-2 py-1">{r.balance > 0.005 && r.cur !== 'EGP' &&
                  <button onClick={function () { openInvMatch(r); }} disabled={mBusy} title="Match this invoice to the deposit(s) that paid it — same guarded matching as everywhere else" className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={dk ? { background: '#f5b800', color: '#1a1203' } : { background: '#eef2ff', color: '#312e81' }}>🔗 match</button>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      {peekId2 && <InvoicePeek invoiceId={peekId2} onClose={function () { setPeekId2(null); }} onEdit={openInvoiceEditor2} />}
      {mInv && <div onClick={function () { setMInv(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div onClick={function (e) { e.stopPropagation(); }} className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0', maxWidth: 760, width: '100%', maxHeight: '80vh', overflowY: 'auto' }}>
          <div className="flex gap-2 items-center flex-wrap mb-1">
            <div className="text-[11px] font-extrabold" style={{ color: '#312e81' }}>🔗 Which deposit(s) paid invoice {mInv.invoice.invoice_number || ''}{mInv.invoice.release_number ? ' · Release ' + mInv.invoice.release_number : ''}? Open balance <b>${fmt(mInv.invoice_open || 0)}</b> — deposits with unapplied money, best fit first (💯 = equals it to the cent):</div>
            <div className="flex-1" />
            <button onClick={function () { setMInv(null); }} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>✓ done</button>
          </div>
          {mErr2 && <div className="mb-1 rounded p-1.5 text-[10px] font-extrabold" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#7f1d1d' }}>✗ {mErr2}</div>}
          {(mInv.candidates || []).length === 0 && <div className="text-[10px]" style={{ color: '#334155' }}>No deposits with unapplied money found in the last 8 months. If the money arrived under another account, connect that bank — or match from 📑 All Transactions when it lands.</div>}
          {(mInv.candidates || []).map(function (c0) {
            return <div key={c0.txn.id} className="flex gap-2 items-center py-1 flex-wrap" style={{ borderBottom: '1px solid #f1f5f9' }}>
              {c0.exact && <span>💯</span>}
              <span className="text-[11px] font-extrabold" style={{ color: '#0f172a' }}>{c0.txn.posted_date || c0.txn.date} · {String(c0.txn.merchant_name || c0.txn.name || '').substring(0, 44)}</span>
              <span className="text-[10px]" style={{ color: '#64748b' }}>deposit ${fmt(c0.txn.amount_abs)} · unapplied <b style={{ color: '#065f46' }}>${fmt(c0.remaining)}</b></span>
              <div className="flex-1" />
              <input value={mAmt2[c0.txn.id] || ''} onChange={function (e) { var n0 = Object.assign({}, mAmt2); n0[c0.txn.id] = e.target.value; setMAmt2(n0); }}
                className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px] text-right tabular-nums nt-light" style={{ width: 100 }} />
              <button onClick={function () { applyInvMatch(c0); }} disabled={mBusy} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff', opacity: mBusy ? 0.5 : 1 }}>apply ✓</button>
            </div>;
          })}
        </div>
      </div>}
    </div>
  );
}
