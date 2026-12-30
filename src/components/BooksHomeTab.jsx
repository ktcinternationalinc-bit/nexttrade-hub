'use client';
// v55.83-PB — Accounting > 🏦 Books (Max, Nov 5): "something useful where all
// of these things are being matched in the background for expenses and i am
// easily matching items to invoices... see how money will move in and out".
// One home screen: money in/out for a period, expected-in vs bills-due, and
// WORK QUEUES — deposits to match, expenses to categorize (one click, with
// background rule proposals), bills due. All US business.
import React, { useState, useEffect, useRef } from 'react';
import { groupBillsDue, agingDrillRows } from '../lib/books-home-view'; // v55.83-SS / ST
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-TO — verified sign-in + one id per click for money actions
import { US_WAVE_BUSINESS_ID } from '../lib/business-of';
import { CLASSIFICATIONS } from '../lib/bank-permissions';
import { readRuleModes } from '../lib/bank-rule-storage';
import { bestRule } from '../lib/expense-rules'; // v55.83-PI — suggest from learned rules
import InvoicePeek from './InvoicePeek'; // v55.83-PS — click a reference → the invoice pops up
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import { acctAccess, canSeeInsight } from '../lib/accounting-access'; // v55.83-RE — unified accounting permissions
import { canSeeMargin } from '../lib/margin-visibility';
import { useAccountingRefresh } from './CategoryPicker'; // v55.83-AJR — the forecast follows bills, invoices and payments changed on any screen
import { ProjectedBalanceRow, BankMoneyPanel } from './ProjectedBalance'; // v55.83-AJR — the bank money behind Projected balance

function nd(x) { return (x === null || x === undefined) ? '—' : '$' + (Number(x) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } // v55.83-PO
function fmt(n) { if (n == null) { return '•••'; } return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } // v55.83-QI — masked totals render as •••
function iso(d) { return d.toISOString().substring(0, 10); }
function agoDays(n) { var d = new Date(); d.setDate(d.getDate() - n); return iso(d); }
var TODAY = iso(new Date());

export default function BooksHomeTab(props) {
  var userProfile = props.userProfile;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
  var toast = props.toast || { success: function () {}, error: function () {} };
  var onGo = props.onGo || function () {};

  var s1 = useState('2026-06-01'); var from = s1[0]; var setFrom = s1[1]; // v55.83-PO (Max 04:31): "should default to june 1st when first showing page"
  var s2 = useState(''); var to = s2[0]; var setTo = s2[1];
  var s3 = useState(null); var cf = s3[0]; var setCf = s3[1];
  var s4 = useState({ in_unmatched: 0, out_unreviewed: 0 }); var qCounts = s4[0]; var setQCounts = s4[1];
  var s5 = useState([]); var outQueue = s5[0]; var setOutQueue = s5[1];
  var s6 = useState({}); var clsDraft = s6[0]; var setClsDraft = s6[1];
  var sCat = useState(null); var dynCats = sCat[0]; var setDynCats = sCat[1]; // v55.83-PI custom categories
  var sRul = useState([]); var hubRules = sRul[0]; var setHubRules = sRul[1]; // v55.83-PI learned/manual rules
  var s7 = useState([]); var proposals = s7[0]; var setProposals = s7[1];
  var s8 = useState(false); var busy = s8[0]; var setBusy = s8[1];
  var s9 = useState('Jun 1 →'); var preset = s9[0]; var setPreset = s9[1];
  var s10 = useState(null); var late = s10[0]; var setLate = s10[1];
  var s11 = useState(null); var drift = s11[0]; var setDrift = s11[1];
  var s12 = useState({}); var remTone = s12[0]; var setRemTone = s12[1];
  var s13 = useState(null); var fc = s13[0]; var setFc = s13[1]; // aging forecast strip
  var s14b = useState(null); var fcDrill = s14b[0]; var setFcDrill = s14b[1]; // v55.83-PK {bucket, kind} — the rows behind a strip number
  var s15b = useState(null); var cfDrill = s15b[0]; var setCfDrill = s15b[1]; // v55.83-PL {keys:[{key,sign}], title} — the rows behind a period card
  var s16b = useState(null); var ps = s16b[0]; var setPs = s16b[1]; // v55.83-PN — sales with ACTUAL invoices for the period (same engine as the Stats tab)
  var sPk = useState(null); var peekId = sPk[0]; var setPeekId = sPk[1]; // v55.83-PS
  var sBk = useState(false); var bankOpen = sBk[0]; var setBankOpen = sBk[1]; // v55.83-AJR — the accounts behind Projected balance, open or closed

  var PRESETS = [
    ['Jun 1 →', '2026-06-01', ''], // v55.83-PK (Max): "something from june 1st as selection next to month year etc"
    ['This year', TODAY.substring(0, 4) + '-01-01', ''],
    ['Nov 1 →', '2026-11-01', ''],
    ['Last 30 days', agoDays(30), ''],
    ['Last 7 days', agoDays(7), ''],
    ['This month', TODAY.substring(0, 8) + '01', ''],
  ];

  function billsApi(payload, onStatus) {
    return hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id }, payload)) })
      .then(function (r) { if (onStatus) { onStatus(r.status); } return r.json(); });
  }

  function loadCashflow(f, t) {
    billsApi({ action: 'cashflow', from: f, to: t || TODAY }).then(function (j) {
      if (j && j.ok) { setCf(j); }
      else { setCf({ denied: true, error: (j && j.error) || 'Could not load.' }); } // PG: never a stuck spinner
    }).catch(function () { setCf({ denied: true, error: 'Could not load.' }); });
  }
  function loadQueues() {
    // Deposits waiting to be matched to invoices (money in, unreviewed, unlinked)
    supabase.from('bank_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'in').eq('review_status', 'unreviewed')
      .is('matched_invoice_id', null).neq('pending', true)
      .then(function (r) { setQCounts(function (q) { return Object.assign({}, q, { in_unmatched: r.count || 0 }); }); });
    // Expenses waiting for a category (money out, unreviewed) — inline queue
    supabase.from('bank_transactions')
      .select('id, date, posted_date, amount_abs, name, merchant_name, classification, review_status, pending')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'out').eq('review_status', 'unreviewed')
      .neq('pending', true).order('date', { ascending: false }).limit(8)
      .then(function (r) { setOutQueue(r.data || []); prefillSuggestions(r.data || [], hubRules); });
    supabase.from('bank_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'out').eq('review_status', 'unreviewed').neq('pending', true)
      .then(function (r) { setQCounts(function (q) { return Object.assign({}, q, { out_unreviewed: r.count || 0 }); }); });
  }
  function loadCatalog() {
    // v55.83-PI — Max: "create categories to mark expenses... automatically
    // remember previous selections for the future and use them". Fail-soft:
    // until the PI SQL runs, the built-in list keeps working.
    supabase.from('expense_categories').select('key, label, active, sort').eq('active', true).order('sort')
      .then(function (r) { if (!r.error && r.data && r.data.length) { setDynCats(r.data); } })
      .catch(function () {});
    readRuleModes(function (mode) { return supabase.from('us_expense_rules').select('id, match_text, classification, auto_apply, active' + mode).eq('active', true).limit(1000); })
      .then(function (r) { if (!r.error && r.data) { setHubRules(r.data); prefillSuggestions(outQueue, r.data); } })
      .catch(function () {});
  }
  function prefillSuggestions(queue, rulesList) {
    if (!queue || !queue.length || !rulesList || !rulesList.length) { return; }
    setClsDraft(function (d) {
      var nd = Object.assign({}, d);
      queue.forEach(function (t) {
        if (nd[t.id]) { return; } // never stomp a human's draft
        var r = bestRule(rulesList, (t.merchant_name || '') + ' ' + (t.name || ''));
        if (r) { nd[t.id] = r.classification; }
      });
      return nd;
    });
  }
  function loadProposals() {
    // Background rule engine suggestions (super admin / rules operators; hidden otherwise)
    bankSessionHeaders(supabase, false).then(function (h) {
      return fetch('/api/accounting/clickbooks-us/rules', { headers: h });
    }).then(function (r) { return r.json(); }).then(function (j) {
      var list = (j && j.ok && j.data && j.data.proposals) || [];
      setProposals(list.filter(function (p) { return p && p.state === 'proposed' && p.stale !== true; }).slice(0, 8));
    }).catch(function () { setProposals([]); });
  }
  function loadLate() {
    hubFetch('/api/accounting/reminders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'suggest', min_days: 30, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) { setLate(j); }
        else { setLate({ rows: [], total_late: 0, total_open: 0, denied: true, error: (j && j.error) || '' }); } // PG: degrade, don't hang
      }).catch(function () { setLate({ rows: [], total_late: 0, total_open: 0, denied: true }); });
  }
  // quiet = in the background: a read that fails leaves the figures as they are. An older answer never replaces a newer one.
  // Refused (401 or 403: the right was taken away, or signed out) is not a failed read: the figures and the open list go at once.
  var fcRead = useRef({ asked: 0, shown: 0, at: 0, heard: null, timer: null }); var homeRef = useRef(null);
  function loadForecastStrip(quiet) {
    var st = fcRead.current; var n = ++st.asked; st.at = Date.now(); clearTimeout(st.timer);
    var refused = false;
    billsApi({ action: 'forecast' }, function (status) { refused = status === 401 || status === 403; }).then(function (j) {
      if (n < st.shown) { return; }
      if (j && j.ok) { st.shown = n; setFc(j); }
      else if (!quiet || refused) { st.shown = n; setFc({ denied: true }); setFcDrill(null); setBankOpen(false); }
    }).catch(function () { if ((!quiet || refused) && n > st.shown) { st.shown = n; setFc({ denied: true }); setFcDrill(null); setBankOpen(false); } });
  }
  // A bill, an invoice or a payment changed on another screen or by a colleague: read again, at most once a minute, and only while this
  // screen is in view (behind another screen it waits until it is in view again).
  function followForecast() {
    var st = fcRead.current; clearTimeout(st.timer);
    var box = homeRef.current; if (box && props.period && box.closest) { box = box.closest('[data-usa-overview]') || box; } // on the USA overview this box takes no room of its own: ask the page
    var away = document.visibilityState === 'hidden' || (box && !box.getClientRects().length);
    var wait = away ? 5000 : st.at + 60000 - Date.now();
    if (wait > 0) { st.timer = setTimeout(followForecast, wait); return; }
    loadForecastStrip(true);
  }
  useAccountingRefresh(function (at) {
    var st = fcRead.current; var first = st.heard === null; st.heard = at;
    if (!first) { followForecast(); } // the first answer is only the starting point: the strip is being read at the same moment
  }, !(fc && fc.denied), 'orders');
  useEffect(function () { return function () { clearTimeout(fcRead.current.timer); }; }, []);
  function loadDrift() {
    billsApi({ action: 'drift_status' }).then(function (j) {
      if (j && j.ok && j.available && j.drift && Number(j.drift.count) > 0) { setDrift(j.drift); }
    }).catch(function () {});
  }
  function remind(r, channel) {
    var key = r.invoice_id + channel;
    var tone = remTone[r.invoice_id] || 'gentle';
    hubFetch('/api/accounting/reminders', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send', invoice_id: r.invoice_id, channel: channel, tone: tone, lang: 'en', user_id: userProfile && userProfile.id }) })
      .then(function (x) { return x.json(); }).then(function (j) {
        if (j && j.ok && j.channel === 'email') { toast.success('Reminder emailed to ' + j.to + ' — logged on the invoice.'); loadLate(); }
        else if (j && j.ok && j.wa_link) { toast.success('WhatsApp opened with the message ready — logged.'); window.open(j.wa_link, '_blank'); loadLate(); }
        else { toast.error((j && j.error) || 'Could not send.'); }
      });
  }
  useEffect(function () { loadCashflow(from, to); loadPeriodStats(from, to); loadQueues(); loadCatalog(); loadProposals(); loadLate(); loadDrift(); loadForecastStrip(); }, []);
  // v55.83-SO — coming Back to this screen after a quick jump: refresh the numbers, keep the filters
  useEffect(function () {
    function onBack(ev) { if (ev && ev.detail && ev.detail.sub === 'books_home') { loadQueues(); loadForecastStrip(true); } }
    window.addEventListener('nt-acct-returned', onBack);
    return function () { window.removeEventListener('nt-acct-returned', onBack); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-SS — the rows behind a card open BELOW all the cards; bring them into view so a tap on a card visibly does something
  var drillRef = useRef(null); var fcRef = useRef(null);
  useEffect(function () { if (fcDrill && fcRef.current && fcRef.current.scrollIntoView) { try { fcRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (eSf) { /* stays where it is */ } } }, [fcDrill]); // eslint-disable-line
  useEffect(function () { if (cfDrill && drillRef.current && drillRef.current.scrollIntoView) { try { drillRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (eSv) { /* older browsers: stays where it is */ } } }, [cfDrill]); // eslint-disable-line
  useEffect(function () { prefillSuggestions(outQueue, hubRules); }, [outQueue, hubRules]); // eslint-disable-line // eslint-disable-line

  function applyPeriod(f, t, label) { setFrom(f); setTo(t); setPreset(label); loadCashflow(f, t); loadPeriodStats(f, t); }
  // USA overview (super admin try-out, 30 Dec 2026): that page shows this screen and the Accounting dashboard together and hands both ONE period.
  // props.period = { from, to, n } — n counts the changes (0 = the first showing, already read above). The old screen is never given it.
  var ovPeriod = props.period || null;
  useEffect(function () { if (!ovPeriod || !ovPeriod.n) { return; } applyPeriod(ovPeriod.from || '2000-01-01', ovPeriod.to || '', 'custom'); loadQueues(); loadProposals(); loadLate(); loadDrift(); loadForecastStrip(true); }, [ovPeriod ? ovPeriod.n : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  function loadPeriodStats(f, t) {
    // v55.83-PN (Max, 04:16): "also need to see sales (with actual invoices)
    // as part of in and out section. add a new set of rows with this data."
    // Same period_stats engine as the 📉 Stats tab — one source of truth.
    billsApi({ action: 'period_stats', view: 'books', from: f, to: t || TODAY }).then(function (j) {
      if (j && j.ok) { setPs(j); } else { setPs(null); }
    }).catch(function () { setPs(null); });
  }

  function classify(t, cls) {
    if (!cls) { return; }
    setBusy(true);
    var patch = { classification: cls, review_status: 'reviewed', category_status: 'pending_wave_sync', category_source: 'classification' };
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'classify', bank_transaction_id: t.id, patch: patch, user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && (j.ok || j.success)) { toast.success('Categorized.'); if (j.look_alikes && j.look_alikes.error) { toast.error('Look-alike lines NOT updated: ' + j.look_alikes.error, { duration: 9000 }); } /* v55.83-TZ */ loadQueues(); }
      else { toast.error((j && j.error) || 'Could not categorize.'); }
    }).catch(function (e) { toast.error('Could not categorize: ' + ((e && e.message) || 'network')); })
      .finally(function () { setBusy(false); });
  }
  function decideProposal(p, accept) {
    setBusy(true);
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/clickbooks-us/rules', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'decide_proposal', payload: { id: p.id, accept: accept, reason: accept ? 'Accepted from Books home by owner' : 'Dismissed from Books home by owner' } }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) { toast.success(accept ? 'Applied.' : 'Dismissed.'); loadProposals(); loadQueues(); }
      else { toast.error((j && j.error) || 'Could not save the decision.'); }
    }).finally(function () { setBusy(false); });
  }

  var sum = (cf && cf.summary) || null;
  // v55.83-RE (Max, Nov 8 15:12) — each card follows ITS OWN group: P2 Bank &
  // Financial Summary (Came In, Went Out, Sales, Net Moved, Projected Net), P3
  // Invoicing & Collections (Invoiced, Paid, Still Open, Collected), P1
  // operational (Expected, Bills Due, Late, Total Overdue). Navigation is never
  // blanket-blocked: a card opens whenever its own group is allowed.
  var V = (cf && cf.vis) || (ps && ps.vis) || acctAccess(isSuperAdmin, modulePerms, userProfile && userProfile.role, 'ktc');
  var showInvoiceActivity = canSeeMargin(isSuperAdmin, modulePerms) && !!ps && ps.books_open_only !== true;
  var openInvoiceDetailsOnly = !!cfDrill && cfDrill.src === 'ps' && !showInvoiceActivity;
  var canShowDrill = !cfDrill || cfDrill.src !== 'ps' || (V.inv && (showInvoiceActivity || cfDrill.keys[0].key === 'open_invoices'));
  if (cfDrill && cfDrill.src === 'ps' && cfDrill.keys[0].key === 'open_invoices' && !canSeeInsight(isSuperAdmin === true, modulePerms)) { canShowDrill = false; }
  var RESTRICTED = 'Restricted';
  // Max 9 Dec 2026 — Books "Still open" needs Managerial accounting insight (the server does not send the number without it)
  var seeInsight = canSeeInsight(isSuperAdmin === true, modulePerms) && !(ps && ps.insight_restricted === true);
  var VI = !!V.inv && seeInsight; // Max 9 Dec — every invoice total on Books (Invoiced, Paid on these, Collected, Still open) needs Managerial accounting insight
  function insAmt(v) { return (!seeInsight || v === null || v === undefined) ? RESTRICTED : '$' + fmt(v); } // an invoice total the server may have withheld
  function insSub(t) { return V.inv && !seeInsight ? 'needs Managerial accounting insight' : t; }
  function gv(ok, text) { return ok ? text : RESTRICTED; }
  function go(ok, fn) { return ok ? fn : null; }
  function Card(p2) {
    // v55.83-PL — cards are buttons: the rows that support the number open below
    var inner = <React.Fragment>
      <div className="text-[10px] font-extrabold" style={{ color: p2.fg, opacity: 0.75 }}>{p2.label}</div>
      <div className="text-lg font-extrabold tabular-nums" style={{ color: p2.fg }}>{p2.value}</div>
      {p2.sub && <div className="text-[10px] font-semibold" style={{ color: p2.fg, opacity: 0.75 }}>{p2.sub}</div>}
    </React.Fragment>;
    if (p2.onClick) {
      return <button data-ov-card="1" onClick={p2.onClick} title="Show the rows behind this number" className="rounded-xl p-3 text-left"
        style={{ background: p2.bg, border: '1px solid ' + p2.border, minWidth: 150, cursor: 'pointer' }}>{inner}</button>;
    }
    return <div data-ov-card="1" className="rounded-xl p-3" style={{ background: p2.bg, border: '1px solid ' + p2.border, minWidth: 150 }}>{inner}</div>;
  }

  return <div className="flex flex-col gap-3" ref={homeRef} data-ov="books">
    <InvoicePeek invoiceId={openInvoiceDetailsOnly ? null : peekId} onClose={function () { setPeekId(null); }} onEdit={function (id2) { try { window.__ntOpenInvoiceEdit = id2; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id2 })); } catch (e4) {} setPeekId(null); onGo('invoices'); }} />
    {/* ── Period + cash flow ── */}
    <div data-ov="books-main" className="bg-white rounded-xl border border-slate-200 p-3">
      <div data-ov="books-head" className="flex gap-2 items-center flex-wrap mb-2">
        <div className="text-sm font-extrabold text-slate-900 mr-1">🏦 Books — money in & out (US)</div>
        {PRESETS.map(function (p2) {
          return <button key={p2[0]} onClick={function () { applyPeriod(p2[1], p2[2], p2[0]); }}
            className="px-2 py-1 rounded-lg text-[10px] font-extrabold"
            style={preset === p2[0] ? { background: '#1e293b', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>{p2[0]}</button>;
        })}
        <span className="text-[10px] font-bold text-slate-500">custom:</span>
        <input type="date" className="px-2 py-1 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white" value={from} onChange={function (e) { applyPeriod(e.target.value, to, 'custom'); }} />
        <span className="text-[10px] text-slate-500">→</span>
        <input type="date" className="px-2 py-1 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white" value={to} onChange={function (e) { applyPeriod(from, e.target.value, 'custom'); }} />
      </div>
      {(!V.fin || !V.inv) && <div className="mb-2 rounded-lg p-2 text-[10px] font-bold" style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' }}>
        🔒 {!V.fin ? 'Bank & Financial Summary (P2) not granted — Bank Balance, Came In, Went Out, Sales, Net Moved and Projected Net show "Restricted". ' : ''}{!V.inv ? 'Invoicing & Collections (P3) not granted — Invoiced, Paid, Still Open and Collected show "Restricted". ' : ''}Every other card opens its records as usual.{cf && cf.date_filters_locked ? ' · Date range locked to the default.' : ''}</div>}
      {cf && cf.denied ? <div className="text-[11px]" style={{ color: '#92400e' }}>{cf.error || 'The money view needs the Bills: View permission — ask an admin in Settings → 🏦 Banking & Accounting Access.'}</div> :
       !sum ? <div className="text-[11px] text-slate-500">Loading cash flow…</div> :
        <div data-ov="books-groups" className="flex flex-col gap-2.5">
          {/* v55.83-PP (Max, 04:35): "organize these datas in a way to easily
              read and understand and the cards should be grouped in a way that
              makes sense" — four labeled groups, each answering ONE question. */}
          <div data-ov="g1">
            <div className="text-[11px] font-extrabold mb-1 rounded px-2 py-1" style={{ color: '#0f172a', background: '#e2e8f0', display: 'inline-block' }}>🏦 1 · BANK REALITY — money that actually moved in this period (from the bank feed)</div>
            <div className="flex gap-2 flex-wrap">
              <Card label={'CAME IN' + (V.fin ? ' (' + sum.actual_in_count + ' bank txns)' : '')} value={gv(V.fin, '$' + fmt(sum.actual_in))} bg="#d1fae5" border="#a7f3d0" fg="#065f46" sub="settled deposits — transfers between your own accounts are not counted"
                onClick={go(V.fin, function () { setCfDrill({ title: 'Came in — settled bank deposits', keys: [{ key: 'came_in', sign: 1 }] }); })} />
              <Card label={'of which SALES' + (V.fin ? ' (' + (cf.sales_in_count || 0) + ')' : '')} value={gv(V.fin && seeInsight && cf.sales_in !== null, '$' + fmt(cf.sales_in || 0))} bg="#ecfdf5" border="#6ee7b7" fg="#064e3b" sub="deposits matched to invoices / customer payments"
                onClick={go(V.fin, function () { setCfDrill({ title: 'Sales received — deposits matched to invoices or categorized customer payment', keys: [{ key: 'sales_in', sign: 1 }] }); })} />
              <Card label={'WENT OUT' + (V.fin ? ' (' + sum.actual_out_count + ')' : '')} value={gv(V.fin, '$' + fmt(sum.actual_out))} bg="#fee2e2" border="#fecaca" fg="#7f1d1d" sub="settled spending — transfers between your own accounts are not counted"
                onClick={go(V.fin, function () { setCfDrill({ title: 'Went out — settled bank spending', keys: [{ key: 'went_out', sign: -1 }] }); })} />
              <Card label="NET MOVED" value={gv(V.fin, (sum.actual_net >= 0 ? '+$' : '−$') + fmt(Math.abs(sum.actual_net)))} bg="#e0e7ff" border="#c7d2fe" fg="#312e81" sub="in − out, bank reality"
                onClick={go(V.fin, function () { setCfDrill({ title: 'Net moved — every settled bank transaction (in +, out −)', keys: [{ key: 'came_in', sign: 1 }, { key: 'went_out', sign: -1 }] }); })} />
              {/* v55.83-SO — money moved between the company's own accounts: shown, never added to in or out */}
              {cf.transfers_between && cf.transfers_between.count > 0 && <Card label={'BETWEEN OWN ACCOUNTS' + (V.fin ? ' (' + cf.transfers_between.count + ')' : '')} value={gv(V.fin, '$' + fmt(cf.transfers_between.total))} bg="#f1f5f9" border="#cbd5e1" fg="#0f172a" sub="linked transfers — not income, not spending, not in the totals" />}
            </div>
            {cf.transfers_unlinked && cf.transfers_unlinked.count > 0 && <div className="mt-1 rounded-lg px-3 py-2 text-[11px] font-bold" style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #fcd34d' }}>
              ⚠ {cf.transfers_unlinked.count} bank {cf.transfers_unlinked.count === 1 ? 'line is' : 'lines are'} marked “transfer” but not linked to {cf.transfers_unlinked.count === 1 ? 'its' : 'their'} other side{V.fin ? ' ($' + fmt(cf.transfers_unlinked.total) + ')' : ''}. The second leg is missing. {cf.transfers_unlinked.count === 1 ? 'It is' : 'They are'} treated as a transfer — not counted in CAME IN or WENT OUT. Link {cf.transfers_unlinked.count === 1 ? 'it' : 'them'} in Categories → Intra-company transfers, or pick the real category.
            </div>}
          </div>
          {ps && ps.invoices && <div data-ov="g2">
            <div className="text-[11px] font-extrabold mb-1 rounded px-2 py-1" style={{ color: '#0f172a', background: '#e2e8f0', display: 'inline-block' }}>🧾 2 · INVOICES CREATED IN THIS PERIOD — and what happened to those exact invoices</div>
            <div className="flex gap-2 flex-wrap">
              {showInvoiceActivity && <><Card label={'INVOICED' + (VI ? ' (' + (ps.invoices.count || 0) + ' invoices)' : '')} value={gv(VI, '$' + fmt(ps.invoices.invoiced))} bg="#eef2ff" border="#c7d2fe" fg="#312e81" sub={insSub('invoices issued in the period')}
                onClick={go(VI, function () { setCfDrill({ src: 'ps', title: 'Invoiced — actual invoices issued in this period', keys: [{ key: 'invoiced', sign: 1 }] }); })} />
              <Card label={'PAID ON THESE' + (VI ? ' (' + (ps.invoices.collected_on_period_count || 0) + ' payments)' : '')} value={gv(VI, '$' + fmt(ps.invoices.collected_on_period || 0))} bg="#ecfdf5" border="#6ee7b7" fg="#064e3b" sub={insSub('received in period, on THESE invoices only')}
                onClick={go(VI, function () { setCfDrill({ src: 'ps', title: 'Paid in this period on invoices created in this period', keys: [{ key: 'collected_on_period', sign: 1 }] }); })} /></>}
              <Card label="STILL OPEN (from these)" value={gv(V.inv && seeInsight, '$' + fmt(ps.invoices.still_open_from_period))} bg="#fffbeb" border="#fcd34d" fg="#78350f" sub={V.inv && !seeInsight ? 'needs Managerial accounting insight' : 'invoiced in period, not yet paid (any date)'}
                onClick={go(V.inv && seeInsight, function () { setCfDrill({ src: 'ps', title: 'Still open — invoiced in this period, not yet paid', keys: [{ key: 'open_invoices', sign: 1 }] }); })} />
            </div>
          </div>}
          {showInvoiceActivity && ps.invoices && <div data-ov="g3">
            <div className="text-[11px] font-extrabold mb-1 rounded px-2 py-1" style={{ color: '#0f172a', background: '#e2e8f0', display: 'inline-block' }}>💰 3 · ALL INVOICE MONEY RECEIVED THIS PERIOD — whatever the invoice's date (old invoices included)</div>
            <div className="flex gap-2 flex-wrap">
              <Card label={'COLLECTED — ALL INVOICES' + (VI ? ' (' + (ps.invoices.collected_count || 0) + ' payments)' : '')} value={gv(VI, '$' + fmt(ps.invoices.collected))} bg="#ecfdf5" border="#6ee7b7" fg="#064e3b" sub={insSub('each row says if its invoice is from this period or older')}
                onClick={go(VI, function () { setCfDrill({ src: 'ps', title: 'Collected — every invoice payment received in this period (old invoices included)', keys: [{ key: 'collected', sign: 1 }] }); })} />
            </div>
          </div>}
          {cf.ahead && <div data-ov="g4">
            {/* v55.83-PS (Max 05:33): "expected in... for what period?" — AHEAD
                means AHEAD: the next 30 days from TODAY, whatever period the
                cards above are set to. Overdue money lives in the Late strip. */}
            <div className="text-[10px] font-extrabold mb-1" style={{ color: '#64748b' }}>📅 4 · WHAT'S AHEAD — falling due in the NEXT 30 DAYS ({cf.ahead.from} → {cf.ahead.to}), whatever period is picked above. Already-late money is in the strip below, aged.</div>
            <div className="flex gap-2 flex-wrap">
              {/* v55.83-PS (Max 05:34): "next 30 days.. 31-60. 61-90 90+.
                  expected money based on invoices" — the four due windows,
                  fed by the SAME buckets as the strip (one source of truth). */}
              {fc && fc.buckets && ['D0-30', 'D31-60', 'D61-90', 'D90+'].map(function (bk) {
                var LB = { 'D0-30': 'EXPECTED ≤30 DAYS', 'D31-60': 'EXPECTED 31–60', 'D61-90': 'EXPECTED 61–90', 'D90+': 'EXPECTED 90+ DAYS' };
                return <Card key={bk} label={LB[bk] + ' (' + fc.buckets[bk].ar_count + ' inv)'} value={insAmt(fc.buckets[bk].ar)} bg="#ecfeff" border="#a5f3fc" fg="#155e75" sub={bk === 'D0-30' ? 'open invoices due in the next 30 days' : 'open invoices due in this window'}
                  onClick={function () { setFcDrill({ bucket: bk, kind: 'in' }); }} />;
              })}
              {!(fc && fc.buckets) && <Card label={'EXPECTED IN (' + cf.ahead.expected_in_count + ' invoices due)'} value={insAmt(cf.ahead.expected_in)} bg="#ecfeff" border="#a5f3fc" fg="#155e75" sub="open invoices due in the next 30 days"
                onClick={function () { setCfDrill({ title: 'Expected in — open invoices due in the next 30 days', keys: [{ key: 'expected_in', sign: 1 }] }); }} />}
              <Card label={'BILLS DUE (' + cf.ahead.due_out_count + ')'} value={'$' + fmt(cf.ahead.due_out)} bg="#ffedd5" border="#fed7aa" fg="#431407" sub="open bills due in the next 30 days"
                onClick={function () { setCfDrill({ title: 'Bills due in the next 30 days', keys: [{ key: 'bills_due', sign: -1 }] }); }} />
              <Card label="PROJECTED NET (30d)" value={gv(V.fin && seeInsight && cf.ahead.projected_net !== null, (cf.ahead.projected_net >= 0 ? '+$' : '−$') + fmt(Math.abs(cf.ahead.projected_net)))} bg={cf.ahead.projected_net >= 0 ? '#d1fae5' : '#fee2e2'} border={cf.ahead.projected_net >= 0 ? '#a7f3d0' : '#fecaca'} fg={cf.ahead.projected_net >= 0 ? '#065f46' : '#7f1d1d'} sub="expected in − bills due, next 30 days"
                onClick={go(V.fin, function () { setCfDrill({ title: 'Projected net, next 30 days — expected in (+) vs bills due (−)', keys: [{ key: 'expected_in', sign: 1 }, { key: 'bills_due', sign: -1 }] }); })} />
            </div>
          </div>}
          {fc && fc.buckets && <div data-ov="g5">
            {/* v55.83-PT (Max 05:48): "also need to see invoice overdue 1-30.
                31-60. 61-90. 91+" — the late ladder as cards, same buckets as
                the strip (one source of truth), click → the exact invoices. */}
            <div className="text-[10px] font-extrabold mb-1" style={{ color: '#7f1d1d' }}>⚠ 5 · OVERDUE INVOICES — already past the due date, aged by days late (invoices created since Apr 1, 2026)</div>
            <div className="flex gap-2 flex-wrap">
              {['L1-30', 'L31-60', 'L61-90', 'L90+'].map(function (lk) {
                var LL = { 'L1-30': 'LATE 1–30 DAYS', 'L31-60': 'LATE 31–60', 'L61-90': 'LATE 61–90', 'L90+': 'LATE 91+ DAYS' };
                return <Card key={lk} label={LL[lk] + ' (' + fc.buckets[lk].ar_count + ' inv)'} value={insAmt(fc.buckets[lk].ar)} bg="#fee2e2" border="#fecaca" fg="#7f1d1d" sub="click for the exact invoices"
                  onClick={function () { setFcDrill({ bucket: lk, kind: 'in' }); }} />;
              })}
              <Card label="TOTAL OVERDUE" value={insAmt(['L1-30', 'L31-60', 'L61-90', 'L90+'].reduce(function (s, k) { var a = fc.buckets[k].ar; return s === null || a === null || a === undefined ? null : s + a; }, 0))} bg="#fff1f2" border="#fecdd3" fg="#7f1d1d" sub={(fc.buckets['L1-30'].ar_count + fc.buckets['L31-60'].ar_count + fc.buckets['L61-90'].ar_count + fc.buckets['L90+'].ar_count) + ' invoices late in total'}
                onClick={function () { setFcDrill({ buckets: ['L1-30', 'L31-60', 'L61-90', 'L90+'], kind: 'in', label: 'All overdue invoices' }); }} />
            </div>
          </div>}
        </div>}
      {cfDrill && cfDrill.src === 'ps' && !ps && <div className="mt-2 text-[11px] font-bold" style={{ color: '#431407', background: '#ffedd5', borderRadius: 8, padding: 8 }}>Could not load the invoice data for this period — check your Bills/AR permission.</div>}
      {cfDrill && canShowDrill && (cfDrill.src === 'ps' ? (ps && ps.drills) : (cf && cf.drills)) && (function () {
        var srcMap = cf && cf.drills;
        if (cfDrill.src === 'ps') {
          var inv2 = ps.invoices || {};
          srcMap = {
            invoiced: { count: inv2.count || 0, sum: inv2.invoiced || 0, rows: (ps.drills && ps.drills.invoiced) || [] },
            collected: { count: inv2.collected_count || 0, sum: inv2.collected || 0, rows: (ps.drills && ps.drills.collected) || [] },
            collected_on_period: { count: inv2.collected_on_period_count || 0, sum: inv2.collected_on_period || 0, rows: (ps.drills && ps.drills.collected_on_period) || [] },
            open_invoices: { count: ((ps.drills && ps.drills.open_invoices) || []).length, sum: inv2.still_open_from_period || 0, rows: (ps.drills && ps.drills.open_invoices) || [] },
          };
        }
        return (function () {
        var merged = []; var total = 0; var fullCount = 0; var capped = false;
        cfDrill.keys.forEach(function (k) {
          var d3 = srcMap[k.key]; if (!d3) { return; }
          total += k.sign * d3.sum; fullCount += d3.count;
          if (d3.count > (d3.rows || []).length) { capped = true; }
          (d3.rows || []).forEach(function (r5) { merged.push({ invoice_id: r5.invoice_id || null, rel: r5.rel || null, ref: r5.ref, who: r5.who, date: r5.date, due: r5.due, total: r5.total, paid: r5.paid, open: r5.open, amount: r5.amount, sign: k.sign, source: r5.source }); });
        });
        merged.sort(function (a3, b5) { return b5.amount - a3.amount; });
        var shown2 = merged.slice(0, 300);
        return <div ref={drillRef} data-ov-drill="1" className="mt-2 rounded-lg p-2" style={{ background: '#f8fafc', border: '2px solid #1d4ed8', scrollMarginTop: 90 }}>
          <div className="flex gap-2 items-center mb-1 flex-wrap">
            <div className="text-[11px] font-extrabold" style={{ color: '#0f172a' }}>
              {cfDrill.title} — {fullCount} row(s), Σ {(total >= 0 ? '+$' : '−$') + fmt(Math.abs(Math.round(total * 100) / 100))} (equals the card to the cent)</div>
            <div className="flex-1" />
            <button onClick={function () { setCfDrill(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #0f172a' }}>✕ Close</button>
          </div>
          {/* v55.83-SS — on a phone nine columns do not fit (only Ref and Who showed): one stacked row per line, amount always visible */}
          <div className="md:hidden" style={{ maxHeight: 420, overflowY: 'auto' }}>
            {shown2.map(function (r7, i7) {
              return <div key={i7} className="py-2" style={{ borderBottom: '1px solid #e2e8f0', color: '#0f172a' }}>
                <div className="flex gap-2 items-start">
                  <div className="flex-1 min-w-0">
                    {!openInvoiceDetailsOnly && r7.invoice_id
                      ? <button onClick={function () { setPeekId(r7.invoice_id); }} className="font-extrabold underline text-left text-[13px]" style={{ color: '#1d4ed8' }}>{r7.ref}{r7.rel ? ' · ' + r7.rel : ''}</button>
                      : <div className="font-extrabold text-[13px]">{r7.ref}</div>}
                    <div className="text-[12px] font-semibold" style={{ color: '#334155' }}>{String(r7.who || '').substring(0, 60)}</div>
                  </div>
                  <div className="text-[14px] font-extrabold tabular-nums whitespace-nowrap" style={{ color: r7.sign < 0 ? '#7f1d1d' : '#065f46' }}>{(r7.sign < 0 ? '−$' : '+$') + fmt(r7.amount)}</div>
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: '#475569' }}>
                  {(r7.date ? r7.date : '—') + (r7.due ? ' · due ' + r7.due : '') + (!openInvoiceDetailsOnly && r7.total != null ? ' · original ' + nd(r7.total) : '') + (!openInvoiceDetailsOnly && r7.paid != null ? ' · paid ' + nd(r7.paid) : '') + (r7.open != null ? ' · balance ' + nd(r7.open) : '')}
                  {r7.source ? <span style={{ color: '#64748b' }}>{' · ' + r7.source}</span> : null}
                </div>
              </div>;
            })}
          </div>
          <div className="hidden md:block overflow-x-auto" style={{ maxHeight: 320, overflowY: 'auto' }}><table className="w-full text-[10px]">
            <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
              <th className="py-1 pr-2 text-left font-semibold">Ref</th><th className="py-1 pr-2 text-left font-semibold">Who / description</th>
              <th className="py-1 pr-2 text-left font-semibold">Date</th><th className="py-1 pr-2 text-left font-semibold">Due</th>
              {!openInvoiceDetailsOnly && <><th className="py-1 pr-2 text-right font-semibold">Original</th><th className="py-1 pr-2 text-right font-semibold">Paid</th></>}
              <th className="py-1 pr-2 text-right font-semibold">Balance</th>
              <th className="py-1 pr-2 text-right font-semibold">Amount</th><th className="py-1 text-left font-semibold">Where from</th></tr></thead>
            <tbody style={{ color: '#0f172a' }}>
              {shown2.map(function (r6, i2) {
                return <tr key={i2} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td className="py-0.5 pr-2 whitespace-nowrap">{!openInvoiceDetailsOnly && r6.invoice_id
                    ? <button onClick={function () { setPeekId(r6.invoice_id); }} className="font-bold underline" style={{ color: '#1d4ed8' }} title="Open the invoice">{r6.ref}{r6.rel ? ' · ' + r6.rel : ''}</button>
                    : <span>{r6.ref}</span>}</td>
                  <td className="py-0.5 pr-2 font-semibold">{String(r6.who || '').substring(0, 48)}</td>
                  <td className="py-0.5 pr-2 whitespace-nowrap">{r6.date || '—'}</td>
                  <td className="py-0.5 pr-2 whitespace-nowrap" style={{ color: '#7f1d1d' }}>{r6.due || '—'}</td>
                  {!openInvoiceDetailsOnly && <><td className="py-0.5 pr-2 text-right tabular-nums">{nd(r6.total)}</td>
                  <td className="py-0.5 pr-2 text-right tabular-nums">{nd(r6.paid)}</td></>}
                  <td className="py-0.5 pr-2 text-right font-bold tabular-nums" style={{ color: '#78350f' }}>{nd(r6.open)}</td>
                  <td className="py-0.5 pr-2 text-right font-extrabold tabular-nums" style={{ color: r6.sign < 0 ? '#7f1d1d' : '#065f46' }}>{(r6.sign < 0 ? '−$' : '+$') + fmt(r6.amount)}</td>
                  <td className="py-0.5" style={{ color: '#64748b' }}>{r6.source}</td></tr>;
              })}
            </tbody>
          </table></div>
          {(capped || merged.length > shown2.length) && <div className="text-[10px] mt-1" style={{ color: '#64748b' }}>Biggest rows shown ({shown2.length} of {fullCount}) — the Σ above still covers ALL of them. Narrow the period for the full list.</div>}
        </div>;
      })();
      })()}
      {cfDrill && cfDrill.src !== 'ps' && cf && !cf.drills && <div className="mt-2 text-[11px] font-bold" style={{ color: '#431407', background: '#ffedd5', borderRadius: 8, padding: 8 }}>Deploy v55.83-PL to get the rows behind the cards — then click again.</div>}
      {/* v55.83-SS — was one long run of dark-red text on the dark page (unreadable), one entry per bill: now a white panel, one line per vendor */}
      {cf && cf.bills_due && cf.bills_due.length > 0 && (function () {
        var gd = groupBillsDue(cf.bills_due);
        return <div data-ov="bills-due" className="mt-2 rounded-lg p-3" style={{ background: '#ffffff', border: '1px solid #fdba74', color: '#0f172a' }}>
          <div className="flex gap-2 items-center flex-wrap mb-1">
            <div className="text-[13px] font-extrabold" style={{ color: '#0f172a' }}>{'Bills due in this period — ' + gd.count + ' bill' + (gd.count === 1 ? '' : 's') + ', $' + fmt(gd.total)}</div>
            <div className="flex-1" />
            <button onClick={function () { setCfDrill({ title: 'Bills due in the next 30 days', keys: [{ key: 'bills_due', sign: -1 }] }); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#1d4ed8', border: '2px solid #1d4ed8' }}>See every bill</button>
          </div>
          {gd.groups.map(function (g) {
            return <div key={g.vendor} className="flex gap-2 items-baseline py-1.5" style={{ borderTop: '1px solid #f1f5f9' }}>
              <div className="flex-1 min-w-0">
                <div className="text-[13px] font-bold" style={{ color: '#0f172a' }}>{g.vendor}</div>
                <div className="text-[11px]" style={{ color: '#475569' }}>{g.count + ' bill' + (g.count === 1 ? '' : 's') + (g.first_due ? ' · due ' + (g.first_due === g.last_due ? g.first_due : g.first_due + ' → ' + g.last_due) : '')}</div>
              </div>
              <div className="text-[14px] font-extrabold tabular-nums whitespace-nowrap" style={{ color: '#7f1d1d' }}>{'$' + fmt(g.total)}</div>
            </div>;
          })}
        </div>;
      })()}
    </div>

    {/* ── Aging forecast strip (Max: the dashboard should show late 1-30/31-60/61-90/90+ and upcoming, in AND out, with shortage forecasting) ── */}
    {fc && !fc.denied && fc.buckets && <div data-ov="strip" className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
      <div className="flex gap-2 items-center mb-2">
        <div className="text-xs font-extrabold" style={{ color: '#0f172a' }}>📈 Late & upcoming — in vs out</div>
        <div className="flex-1" />
        {(function () {
          var order = fc.bucket_order || []; var firstShort = null;
          order.forEach(function (b) { if (firstShort === null && fc.buckets[b] && fc.buckets[b].running < -0.005) { firstShort = b; } });
          var L = { 'L90+': '90+ late', 'L61-90': '61–90 late', 'L31-60': '31–60 late', 'L1-30': '1–30 late', 'D0-30': 'due ≤30d', 'D31-60': 'due 31–60', 'D61-90': 'due 61–90', 'D90+': 'due 90+' };
          return firstShort
            ? <span className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#fee2e2', color: '#7f1d1d' }}>⚠ projected shortage from "{L[firstShort] || firstShort}" window</span>
            : <span className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#d1fae5', color: '#065f46' }}>bills covered by expected collections ✓</span>;
        })()}
        <button onClick={function () { onGo('forecast'); }} className="px-2 py-1 rounded-lg text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>full forecast →</button>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-[11px]" style={{ minWidth: 700 }}>
        <thead>
          {/* v55.83-PO (Max 04:30): "should be really based on invoices that are
              late or on time" — it IS: these group headers now say so. */}
          <tr style={{ color: '#475569' }}>
            <th className="py-0.5 pr-2">&nbsp;</th>
            <th colSpan={4} className="py-0.5 px-1 text-center font-extrabold" style={{ color: '#7f1d1d', background: '#fff1f2', borderRadius: 6 }}>⚠ ALREADY LATE — past the due date, aged by days late</th>
            <th colSpan={4} className="py-0.5 px-1 text-center font-extrabold" style={{ color: '#065f46', background: '#f0fdf4', borderRadius: 6 }}>ON TIME — not due yet, by when it comes due</th>
          </tr>
          <tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
          <th className="py-1 pr-2 text-left font-semibold">&nbsp;</th>
          {(fc.bucket_order || []).map(function (b) {
            var L = { 'L90+': '90+ days late', 'L61-90': '61–90 late', 'L31-60': '31–60 late', 'L1-30': '1–30 late', 'D0-30': 'due ≤30d', 'D31-60': 'due 31–60d', 'D61-90': 'due 61–90d', 'D90+': 'due 90d+' };
            return <th key={b} className="py-1 px-1 text-right font-semibold" style={String(b).charAt(0) === 'L' ? { color: '#7f1d1d' } : {}}>{L[b] || b}</th>;
          })}
        </tr></thead>
        <tbody style={{ color: '#0f172a' }}>
          <tr><td className="py-1 pr-2 font-bold whitespace-nowrap" style={{ color: '#065f46' }}>In — open invoices<div className="text-[9px] font-semibold" style={{ color: '#64748b' }}>what customers owe us</div></td>
            {(fc.bucket_order || []).map(function (b) {
              return <td key={b} className="py-0.5 px-0.5 text-right">
                <button onClick={function () { setFcDrill({ bucket: b, kind: 'in' }); }} title="Show the invoices behind this number"
                  className="w-full rounded px-1 py-0.5 text-right tabular-nums font-semibold"
                  style={{ background: '#d1fae5', color: '#065f46', border: '1px solid #a7f3d0' }}>{insAmt(fc.buckets[b].ar)}<div className="text-[8px] font-bold" style={{ opacity: 0.75 }}>{fc.buckets[b].ar_count} invoice(s)</div></button></td>;
            })}</tr>
          <tr><td className="py-1 pr-2 font-bold whitespace-nowrap" style={{ color: '#7f1d1d' }}>Out — open bills<div className="text-[9px] font-semibold" style={{ color: '#64748b' }}>what we owe vendors</div></td>
            {(fc.bucket_order || []).map(function (b) {
              return <td key={b} className="py-0.5 px-0.5 text-right">
                <button onClick={function () { setFcDrill({ bucket: b, kind: 'out' }); }} title="Show the bills behind this number"
                  className="w-full rounded px-1 py-0.5 text-right tabular-nums font-semibold"
                  style={{ background: '#fee2e2', color: '#7f1d1d', border: '1px solid #fecaca' }}>${fmt(fc.buckets[b].ap)}<div className="text-[8px] font-bold" style={{ opacity: 0.75 }}>{fc.buckets[b].ap_count} bill(s)</div></button></td>;
            })}</tr>
          {V.fin && seeInsight && <tr style={{ borderTop: '1px solid #e2e8f0' }}><td className="py-1 pr-2 font-bold" style={{ color: '#334155' }}>Position<div className="text-[9px] font-semibold" style={{ color: '#64748b' }}>running in − out</div></td>
            {(fc.bucket_order || []).map(function (b) {
              var pos = fc.buckets[b].running >= 0;
              return <td key={b} className="py-0.5 px-0.5 text-right">
                <button onClick={function () { setFcDrill({ bucket: b, kind: 'cum' }); }} title="Show every invoice/bill making up this running number"
                  className="w-full rounded px-1 py-1 text-right font-extrabold tabular-nums"
                  style={{ color: pos ? '#065f46' : '#7f1d1d', background: pos ? '#f0fdf4' : '#fff1f2', border: '1px solid ' + (pos ? '#bbf7d0' : '#fecdd3') }}>{(pos ? '+' : '−') + '$' + fmt(Math.abs(fc.buckets[b].running))}</button></td>;
            })}</tr>}
          {/* v55.83-AJR — the bank money is bank accounts less cards, with the age of the oldest balance; the accounts open below the table */}
          {fc.bank_balance && seeInsight && <ProjectedBalanceRow bankBalance={fc.bank_balance} buckets={fc.buckets} bucketOrder={fc.bucket_order || []} today={fc.today} open={bankOpen} onToggle={function () { setBankOpen(!bankOpen); }} />}
        </tbody>
      </table></div>
      {fc.bank_balance && seeInsight && bankOpen && <BankMoneyPanel bankBalance={fc.bank_balance} today={fc.today} onClose={function () { setBankOpen(false); }} />}
      <div className="text-[10px] mt-1" style={{ color: '#64748b' }}>Every number here is real invoices/bills by DUE DATE — nothing else. ⚠ side = already late (aged by how long). Green side = on time, by when it comes due. Position = running in − out; where it turns red is where cash runs short. Click any number for the exact invoices/bills behind it.{fc.bank_balance && seeInsight && typeof fc.bank_balance.bank === 'number' ? ' Projected balance starts from the bank accounts less what is owed on cards, each at the balance the bank last sent. Investments are not counted.' : ''}{fc.excluded_old && fc.excluded_old.count > 0 ? ' · Only invoices CREATED since Apr 1, 2026 are counted — ' + fc.excluded_old.count + ' older invoice(s) (' + (fc.excluded_old.sum == null ? 'amount restricted' : '$' + fmt(fc.excluded_old.sum)) + ') are left out as pre-system history whose payments may simply never have been matched.' : ''}</div>
      {fcDrill && (function () {
        var L2 = { 'L90+': '⚠ 90+ days late', 'L61-90': '⚠ 61–90 late', 'L31-60': '⚠ 31–60 late', 'L1-30': '⚠ 1–30 late', 'D0-30': 'Due ≤30 days', 'D31-60': 'Due 31–60', 'D61-90': 'Due 61–90', 'D90+': 'Due 90+' };
        // v55.83-ST — one tested helper picks the rows (TOTAL OVERDUE now opens ALL late invoices, not only 1–30 days)
        var adr = agingDrillRows(fc.rows || [], fcDrill, fc.bucket_order || []); var all = adr.rows; var sum = adr.sum;
        var shown = all.slice(0, 300);
        return <div ref={fcRef} data-ov-drill="1" className="mt-2 rounded-lg p-2" style={{ background: '#f8fafc', border: '2px solid #1d4ed8', scrollMarginTop: 90 }}>
          <div className="flex gap-2 items-center mb-1 flex-wrap">
            <div className="text-[11px] font-extrabold" style={{ color: '#0f172a' }}>
              {fcDrill.label ? fcDrill.label : (fcDrill.kind === 'cum' ? 'Running position through · ' : fcDrill.kind === 'in' ? 'Coming in · ' : 'Going out · ') + (L2[fcDrill.bucket] || fcDrill.bucket)} — {all.length} row(s), Σ {(sum < 0 ? '−$' : '$') + fmt(Math.abs(Math.round(sum * 100) / 100))} (equals the number above to the cent)</div>
            <div className="flex-1" />
            <button onClick={function () { setFcDrill(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #0f172a' }}>✕ Close</button>
          </div>
          {/* v55.83-SS — phone: one stacked row per invoice / bill, the open amount always visible */}
          <div className="md:hidden" style={{ maxHeight: 420, overflowY: 'auto' }}>
            {shown.map(function (r8, i8) {
              var neg = fcDrill.kind === 'cum' && r8.kind === 'out';
              return <div key={i8} className="py-2" style={{ borderBottom: '1px solid #e2e8f0', color: '#0f172a' }}>
                <div className="flex gap-2 items-start">
                  <div className="flex-1 min-w-0">
                    {r8.invoice_id
                      ? <button onClick={function () { setPeekId(r8.invoice_id); }} className="font-extrabold underline text-left text-[13px]" style={{ color: '#1d4ed8' }}>{r8.ref}{r8.rel ? ' · ' + r8.rel : ''}</button>
                      : <div className="font-extrabold text-[13px]">{r8.ref}</div>}
                    <div className="text-[12px] font-semibold" style={{ color: '#334155' }}>{String(r8.who || '').substring(0, 60)}</div>
                  </div>
                  <div className="text-[14px] font-extrabold tabular-nums whitespace-nowrap" style={{ color: neg ? '#7f1d1d' : '#0f172a' }}>{(fcDrill.kind === 'cum' ? (neg ? '−$' : '+$') : '$') + fmt(r8.amount)}</div>
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: '#475569' }}>
                  {(r8.date ? r8.date : '—') + (r8.due ? ' · due ' + r8.due : '') + (r8.total != null ? ' · original ' + nd(r8.total) : '') + (r8.paid != null ? ' · paid ' + nd(r8.paid) : '')}
                  {r8.source ? <span style={{ color: '#64748b' }}>{' · ' + r8.source}</span> : null}
                </div>
              </div>;
            })}
          </div>
          <table className="hidden md:table w-full text-[10px]">
            <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
              <th className="py-1 pr-2 text-left font-semibold">Reference</th><th className="py-1 pr-2 text-left font-semibold">{fcDrill.kind === 'out' ? 'Vendor' : fcDrill.kind === 'cum' ? 'Customer / Vendor' : 'Customer'}</th>
              <th className="py-1 pr-2 text-left font-semibold">Date</th><th className="py-1 pr-2 text-left font-semibold">Due</th>
              <th className="py-1 pr-2 text-right font-semibold">Original</th><th className="py-1 pr-2 text-right font-semibold">Paid</th>
              <th className="py-1 pr-2 text-right font-semibold">Open</th><th className="py-1 text-left font-semibold">Where from</th></tr></thead>
            <tbody style={{ color: '#0f172a' }}>
              {shown.map(function (r, i) {
                return <tr key={i} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td className="py-0.5 pr-2 font-semibold">{r.invoice_id
                    ? <button onClick={function () { setPeekId(r.invoice_id); }} className="font-bold underline" style={{ color: '#1d4ed8' }} title="Open the invoice">{r.ref}{r.rel ? ' · ' + r.rel : ''}</button>
                    : <span>{r.ref}</span>}</td><td className="py-0.5 pr-2">{r.who}</td>
                  <td className="py-0.5 pr-2 whitespace-nowrap">{r.date || '—'}</td>
                  <td className="py-0.5 pr-2 whitespace-nowrap" style={{ color: '#7f1d1d' }}>{r.due || '—'}</td>
                  <td className="py-0.5 pr-2 text-right tabular-nums">{nd(r.total)}</td>
                  <td className="py-0.5 pr-2 text-right tabular-nums">{nd(r.paid)}</td>
                  <td className="py-0.5 pr-2 text-right font-extrabold tabular-nums" style={fcDrill.kind === 'cum' && r.kind === 'out' ? { color: '#7f1d1d' } : {}}>{(fcDrill.kind === 'cum' ? (r.kind === 'out' ? '−$' : '+$') : '$') + fmt(r.amount)}</td>
                  <td className="py-0.5" style={{ color: '#64748b' }}>{r.source}</td></tr>;
              })}
            </tbody>
          </table>
          {all.length > shown.length && <div className="text-[10px] mt-1" style={{ color: '#64748b' }}>Showing the biggest {shown.length} of {all.length} — the Σ above still covers all of them. The 📈 Forecast tab has the full list + CSV.</div>}
        </div>;
      })()}
    </div>}

    {/* ── Work queues ── */}
    <div data-ov="queues" className="grid md:grid-cols-2 gap-3">
      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="text-xs font-extrabold text-slate-900 mb-1">📥 Deposits to match to invoices</div>
        <div className="text-2xl font-extrabold tabular-nums" style={{ color: qCounts.in_unmatched > 0 ? '#1d4ed8' : '#065f46' }}>{qCounts.in_unmatched}</div>
        <div className="text-[11px] font-bold mb-2 rounded px-2 py-0.5" style={{ display: 'inline-block', color: qCounts.in_unmatched > 0 ? '#78350f' : '#065f46', background: qCounts.in_unmatched > 0 ? '#fef3c7' : '#d1fae5' }}>{qCounts.in_unmatched > 0 ? 'money-in transactions waiting to be connected to an invoice' : 'all caught up ✓'}</div>
        {qCounts.in_unmatched > 0 && <button onClick={function () { onGo('review'); }} className="px-3 py-1.5 rounded-lg text-[11px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>Open matching →</button>}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="text-xs font-extrabold text-slate-900 mb-1">🏷️ Expenses to categorize <span className="font-semibold text-slate-500">({qCounts.out_unreviewed} waiting)</span></div>
        {outQueue.length === 0 ? <div className="text-[11px] font-bold rounded px-2 py-0.5" style={{ display: 'inline-block', color: '#065f46', background: '#d1fae5' }}>all caught up ✓</div> :
          outQueue.map(function (t) {
            return <div key={t.id} className="flex gap-2 items-center py-1" style={{ borderBottom: '1px solid #f1f5f9' }}>
              <span className="text-[10px] text-slate-500 whitespace-nowrap">{t.posted_date || t.date}</span>
              <span className="text-[11px] font-semibold text-slate-800 flex-1 truncate" title={t.merchant_name || t.name}>{String(t.merchant_name || t.name || '').substring(0, 42)}</span>
              <span className="text-[11px] font-extrabold tabular-nums" style={{ color: '#7f1d1d' }}>-${fmt(t.amount_abs)}</span>
              <select className="px-1 py-0.5 rounded border border-slate-300 text-[10px] text-slate-900 bg-white" value={clsDraft[t.id] || ''} onChange={function (e) { var d = {}; d[t.id] = e.target.value; setClsDraft(Object.assign({}, clsDraft, d)); }}>
                <option value="">category…</option>
                {(dynCats || CLASSIFICATIONS.map(function (c) { return { key: c, label: c }; })).map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
              </select>
              <button onClick={function () { classify(t, clsDraft[t.id]); }} disabled={busy || !clsDraft[t.id]} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || !clsDraft[t.id]) ? 0.5 : 1 }}>✓</button>
            </div>;
          })}
        {qCounts.out_unreviewed > outQueue.length && <button onClick={function () { onGo('review'); }} className="mt-2 px-2 py-1 rounded-lg text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>See all {qCounts.out_unreviewed} in Bank Review →</button>}
      </div>
    </div>

    {/* ── Background suggestions (rules engine) ── */}
    {proposals.length > 0 && <div data-ov="proposals" className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="text-xs font-extrabold text-slate-900 mb-1">🤖 Suggested by your rules (background) — one click to apply</div>
      {proposals.map(function (p2) {
        var oc = p2.outcome || {};
        var ocLabel = oc.category || oc.classification || (oc.splits && oc.splits.length ? oc.splits.length + '-way split' : 'rule outcome');
        return <div key={p2.id} className="flex gap-2 items-center py-1" style={{ borderBottom: '1px solid #f1f5f9' }}>
          <span className="text-[11px] text-slate-800 flex-1 truncate">{(p2.description || 'Bank transaction') + (p2.date ? ' · ' + p2.date : '') + (p2.amount ? ' · $' + fmt(p2.amount) : '')} → <b>{ocLabel}</b></span>
          <button onClick={function () { decideProposal(p2, true); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>Apply</button>
          <button onClick={function () { decideProposal(p2, false); }} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#fee2e2', color: '#7f1d1d' }}>Dismiss</button>
        </div>;
      })}
      <div className="text-[10px] text-slate-500 mt-1">Rules are created in ClickBooks Admin → Rules; new bank expenses get proposals automatically every 15 minutes.</div>
    </div>}

    {/* v55.83-PF — drift alarm (QA critical #1): hub vs ledger divergence, never silent */}
    {drift && <div data-ov="drift" className="bg-white rounded-xl p-3" style={{ border: '2px solid #dc2626' }}>
      <div className="text-xs font-extrabold" style={{ color: '#7f1d1d' }}>⚠ Ledger drift: {drift.count} posted expense(s) whose category changed afterwards</div>
      <div className="text-[11px] mt-1" style={{ color: '#334155' }}>
        {(drift.items || []).slice(0, 5).map(function (d, i) {
          return <div key={i}>{(d.date || '') + ' · ' + String(d.description || '').substring(0, 40) + ' · $' + fmt(d.amount) + ' — posted to "' + (d.posted_to_account || '?') + '", now reads "' + (d.current_classification || 'unclassified') + '"'}</div>;
        })}
      </div>
      <div className="text-[10px] mt-1" style={{ color: '#64748b' }}>The books and Bank Review disagree on these. Tell Claude — fixing is a deliberate reverse-and-repost, never automatic.</div>
    </div>}

    {/* v55.83-PF — "if something's late... a quick button" */}
    <div data-ov="late" className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="text-xs font-extrabold text-slate-900 mb-1">⏰ Late customers (30+ days)
        {late && <span className="font-semibold text-slate-500"> — {late.total_late} invoice(s), {late.total_open == null ? 'amount restricted' : '$' + fmt(late.total_open) + ' open'}</span>}</div>
      {!late ? <div className="text-[11px] text-slate-500">Loading…</div> :
        late.denied ? <div className="text-[11px]" style={{ color: '#92400e' }}>{late.error || 'Needs the AR balances permission.'}</div> :
        (late.rows || []).length === 0 ? <div className="text-[11px]" style={{ color: '#065f46' }}>nobody is 30+ days late ✓</div> :
        (late.rows || []).slice(0, 8).map(function (r) {
          return <div key={r.invoice_id} className="flex gap-2 items-center py-1 flex-wrap" style={{ borderBottom: '1px solid #f1f5f9' }}>
            <span className="text-[11px] font-semibold text-slate-800 flex-1 truncate" title={r.customer}>{r.customer}</span>
            <span className="text-[10px] text-slate-500">{r.invoice_number}</span>
            <span className="text-[11px] font-extrabold tabular-nums" style={{ color: '#7f1d1d' }}>${fmt(r.open)}</span>
            <span className="text-[10px] font-bold" style={{ color: '#b45309' }}>{r.days_late}d late</span>
            {r.last_reminder && <span className="text-[9px] text-slate-400" title={'Last reminded ' + r.last_reminder.at}>↩ {String(r.last_reminder.at).substring(0, 10)}</span>}
            <select className="px-1 py-0.5 rounded border border-slate-300 text-[10px] text-slate-900 bg-white" value={remTone[r.invoice_id] || 'gentle'}
              onChange={function (e) { var d2 = {}; d2[r.invoice_id] = e.target.value; setRemTone(Object.assign({}, remTone, d2)); }}>
              <option value="gentle">gentle</option><option value="firm">firm</option></select>
            <button onClick={function () { remind(r, 'email'); }} disabled={!r.email} title={r.email || 'no email on customer'}
              className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: r.email ? '#1d4ed8' : '#e2e8f0', color: r.email ? '#ffffff' : '#94a3b8' }}>✉ Email</button>
            <button onClick={function () { remind(r, 'whatsapp'); }} disabled={!r.phone} title={r.phone || 'no phone on customer'}
              className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: r.phone ? '#047857' : '#e2e8f0', color: r.phone ? '#ffffff' : '#94a3b8' }}>🟢 WhatsApp</button>
          </div>;
        })}
      <div className="text-[10px] text-slate-500 mt-1">Email sends instantly; WhatsApp opens with the message ready to tap. Every reminder is logged on the invoice.</div>
    </div>
  </div>;
}
