// v55.83-Z — Phase 2: Bank transaction review + classification + matching UI.
// Money math comes from src/lib/payment-matching.js (validated). Permissions from
// src/lib/bank-permissions.js. No Wave sync here. No deletes. Approved = locked.
import { useState, useEffect, useMemo, useRef } from 'react';
import { depositSyncRows, paymentSyncDisplay } from '../lib/payment-sync-display';
import { isHubPreload } from '../lib/wave-sync-eligibility';
import { beginCredit, pendingCredit, finishCredit } from '../lib/bank-credit-intent';
import RestrictedNotice from './RestrictedNotice';
import SiloBanner from './SiloBanner';
import { assertMatchSameSilo } from '../lib/wave-silo-guard';
import { supabase, dbInsert, dbUpdate, logActivity } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetch-all-rows';
import { livePaidCents, withLivePaid } from '../lib/invoice-paid-live';
import { getActiveWaveBusiness, scopeIfRegistered } from '../lib/wave-business';
import {
  canViewBank, canSeeAmounts, canClassify, canMatchPayments, canReopen,
  maskAmount, CLASSIFICATIONS, REVIEW_STATUSES,
} from '../lib/bank-permissions';
import { classifyApplication, computeInvoiceBalance, validateSplit, bankAllocationStatus, roundMoney, isPaymentVoid } from '../lib/payment-matching';
import { floorDateFor, labelForWindow } from '../lib/visibility-window';
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-XU — Remove category (verified sign-in)
import { singleLineWords } from '../lib/category-clear-words'; // v55.83-XU (Codex 20:34)
import { isStalePending, pendingLabel } from '../lib/pending-age'; // v55.83-XT
import { CategorySelect, CategoryHistory, useCategoryPulse, hubCategoryApi } from './CategoryPicker'; // v55.83-AHI — the one picker
import { US_WAVE_BUSINESS_ID } from '../lib/business-of';
import { statementMatchDate, statementPairHints } from '../lib/bank-ingest';
import BankLineDivision from './BankLineDivision'; // Max 30 Dec 2026

function invoiceTotal(inv) {
  // PINNED v55.83-AA: this app stores the invoice total in total_amount
  // (legacy rows may use amount). No other fallbacks.
  if (!inv) return 0;
  var v = inv.total_amount != null ? inv.total_amount : (inv.amount != null ? inv.amount : 0);
  return Number(v) || 0;
}
function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function labelize(s) { return String(s || '').replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }
function normDuplicateText(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 80); }
function txnAmountCents(t) { return Math.round(Number(t && t.amount_abs != null ? t.amount_abs : Math.abs(Number(t && t.amount) || 0)) * 100); }

function Typeahead(props) {
  var items = props.items || [];
  var value = props.value || '';
  var getLabel = props.getLabel || function (x) { return x.id; };
  var onPick = props.onPick || function () {};
  var st = useState(''); var q = st[0]; var setQ = st[1];
  var os = useState(false); var open = os[0]; var setOpen = os[1];
  var selected = items.find(function (x) { return x.id === value; });
  // v55.83-LE (Max: "only ~10 chart of accounts… where are the rest" / Codex transparency FAIL) — the
  // picker used to hard-cap at 10, so the rest of a full chart of accounts was invisible (it was there,
  // just not rendered). Show a generous, scrollable window (50) and ALWAYS surface the true total +
  // how many more match, so the full list is reachable by typing and the count is never a mystery.
  var CAP = 50;
  var filtered = q.trim() ? items.filter(function (x) { return getLabel(x).toLowerCase().indexOf(q.trim().toLowerCase()) >= 0; }) : items;
  var shown = filtered.slice(0, CAP);
  var more = filtered.length - shown.length;
  return (
    <div className="relative mb-1">
      <input value={open ? q : (selected ? getLabel(selected) : '')} placeholder={props.placeholder}
        onFocus={function () { setOpen(true); setQ(''); }}
        onBlur={function () { setTimeout(function () { setOpen(false); }, 150); }}
        onChange={function (e) { setQ(e.target.value); setOpen(true); }}
        className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs" />
      {open && (
        <div className="absolute z-20 left-0 right-0 bg-slate-900 border border-slate-600 rounded mt-0.5 max-h-64 overflow-auto shadow-xl">
          {props.allowClear && <div onMouseDown={function () { onPick(''); setOpen(false); }} className="px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 cursor-pointer">— clear —</div>}
          {shown.length === 0 ? <div className="px-2 py-1 text-[11px] text-slate-500 italic">no matches{items.length ? (' (' + items.length + ' available — adjust your search)') : ''}</div> :
            shown.map(function (x) { return <div key={x.id} onMouseDown={function () { onPick(x.id); setOpen(false); }} className="px-2 py-1 text-[11px] text-slate-100 hover:bg-indigo-600/40 cursor-pointer">{getLabel(x)}</div>; })}
          {more > 0 && <div className="px-2 py-1 text-[10px] text-amber-300 bg-slate-950 sticky bottom-0 border-t border-slate-700">+{more} more of {filtered.length} — type to narrow</div>}
          {more === 0 && shown.length > 0 && <div className="px-2 py-1 text-[10px] text-slate-500 bg-slate-950 sticky bottom-0 border-t border-slate-800">{shown.length} shown{q.trim() ? '' : (' of ' + items.length + ' total')}</div>}
        </div>
      )}
    </div>
  );
}

export default function BankReviewTab(props) {
  var toast = props.toast || { success: function () {}, error: function () {}, info: function () {}, warn: function () {} };
  var userProfile = props.userProfile || null;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
  var customers = props.customers || [];
  var invoices = props.invoices || [];
  var onReload = props.onReload || function () {};

  var seeAmounts = canSeeAmounts(isSuperAdmin, modulePerms);
  var mayClassify = canClassify(isSuperAdmin, modulePerms);
  var mayMatch = canMatchPayments(isSuperAdmin, modulePerms);
  var mayReopen = canReopen(isSuperAdmin, modulePerms, userProfile && userProfile.role);

  var [txns, setTxns] = useState([]);
  // v55.83-ZD rev3 — say "excluding payroll bank lines" only once the database rule that leaves them out is installed (never a false note)
  var [payrollGuard, setPayrollGuard] = useState(false);
  useEffect(function () { try { supabase.rpc('hub_payroll_lines_guard_installed').then(function (r) { setPayrollGuard(!!(r && r.data === true)); }, function () {}); } catch (e) {} }, []);
  var [matchesByTxn, setMatchesByTxn] = useState({});
  var [paysByTxn, setPaysByTxn] = useState({});   // v55.83-ID — non-voided payment rows per bank txn (orphan detection)
  var [splitCountByTxn, setSplitCountByTxn] = useState({}); // v55.83-NJ — raw split rows per txn (stale-split unmatch)
  var [allocByTxn, setAllocByTxn] = useState({}); // v55.83-JC — {paid,split,unapplied} per bank txn (money-conservation gate)
  var [visCfg, setVisCfg] = useState({ window: 'all', customDays: null, customFrom: null }); // v55.83-JE — admin history-visibility window
  // The active date floor: null for super-admin or "all history". Normal users are clamped to it.
  var visFloor = floorDateFor({ window: visCfg.window, customDays: visCfg.customDays, customFrom: visCfg.customFrom, isSuperAdmin: isSuperAdmin }, new Date());
  var [acctCustomers, setAcctCustomers] = useState([]);
  var [acctInvoices, setAcctInvoices] = useState([]);
  var invoiceById = useMemo(function () {
    return new Map(acctInvoices.map(function (i) { return [i.id, i]; }));
  }, [acctInvoices]);

  function syncRowsForDeposit(t) {
    var ms = matchesByTxn[t.id] || [];
    var ids = ms.length ? ms.map(function (m) { return m.invoice_id; }) : [t.matched_invoice_id];
    return depositSyncRows(paysByTxn[t.id] || [], ids, invoiceById);
  }
  var [registry, setRegistry] = useState([]);
  var [plaidAccts, setPlaidAccts] = useState({});
  function bizLabel(id) { if (!id) { return 'All businesses'; } var e = registry.find(function (r) { return r.wave_business_id === id; }); return e ? (e.label || id) : id; }
  var [loading, setLoading] = useState(true);
  var [sel, setSel] = useState(null);            // selected transaction
  // v55.83-AHI (Max 13 Dec: "There's just crazy inconsistencies on how we are categorizing, in different areas … They should be consistent") —
  // a KTC line is categorized from KTC's ONE category list with the same picker as KTC transactions and the Tax portal (Bank review's own
  // fixed list is no longer used for KTC). Another company's line keeps its old list: US and Egypt never mix.
  var catHubB = hubCategoryApi('ktc');
  var [ktcCats, setKtcCats] = useState(null); // null = still reading
  var [ktcCatsErr, setKtcCatsErr] = useState('');
  function loadKtcCats() { return catHubB.list().then(function (j) { if (j && j.ok) { setKtcCats(j.categories || []); setKtcCatsErr(''); } else { setKtcCats([]); setKtcCatsErr((j && j.error) || 'KTC\'s category list could not be read.'); } }); }
  useEffect(function () { if (mayClassify) { loadKtcCats(); } }, []);
  function ktcCatLabel(k) { var hit = null; (ktcCats || []).forEach(function (c) { if (c.key === k) { hit = c; } }); return hit ? hit.label : labelize(k); }
  // every 30 seconds: a category changed anywhere → only the lines that changed are read again (this screen holds up to 6,000 lines)
  var seenB = useRef(null);
  function pulseB() { return catHubB.pulse().then(function (j) { if (j && j.ok && seenB.current === null) { seenB.current = j.at || ''; } return j; }); }
  function onPulseB(at) {
    var since = seenB.current; seenB.current = at;
    if (!since || !mayClassify || getActiveWaveBusiness() !== US_WAVE_BUSINESS_ID) { load(true); return; }
    catHubB.changed(since).then(function (j) {
      if (!j || !j.ok) { load(true); return; }
      if (j.too_many) { load(); return; }
      var fresh = {}; (j.lines || []).forEach(function (l) { fresh[l.id] = l; });
      if (!Object.keys(fresh).length) { return; }
      setTxns(function (cur) { return (cur || []).map(function (x) { return fresh[x.id] ? Object.assign({}, x, fresh[x.id]) : x; }); });
      setSel(function (cur) { return cur && fresh[cur.id] ? Object.assign({}, cur, fresh[cur.id]) : cur; });
    });
  }
  var deepLinkRef = useRef(false);               // v55.83-IN — one-shot guard for the Bank-tab deep-link
  // Max 30 Dec 2026 — the person pressed a payment on an invoice: { invoice, paymentId }. The bank line of that payment stands on top, whole and
  // divided (BankLineDivision), and the list stands at that line.
  var deepId = (props.deepLink && props.deepLink.txnId) || null; var fromPay = deepId && props.deepLink.fromPayment ? props.deepLink.fromPayment : null;
  var listRef = useRef(null); var listAtLine = useRef(false);
  var [busy, setBusy] = useState(false);

  // filters
  var [fStatus, setFStatus] = useState('unreviewed');
  var [fDirection, setFDirection] = useState('all');
  var [fAccount, setFAccount] = useState('all');
  var [autoAcctDone, setAutoAcctDone] = useState(false);
  var [fUnsupported, setFUnsupported] = useState(false);
  var [search, setSearch] = useState('');
  var [fFrom, setFFrom] = useState('');
  var [fTo, setFTo] = useState('');

  // match panel working state
  var [mCustomerId, setMCustomerId] = useState('');
  var [mInvoiceId, setMInvoiceId] = useState('');
  var [mAmount, setMAmount] = useState('');
  var [editMatchAmt, setEditMatchAmt] = useState({}); // v55.83-KD — per-match amount editor (reverse & re-apply)
  var [creditDraft, setCreditDraft] = useState({ id: null, cust: '', amt: null }); // 3 Dec — "give the extra to the customer as a credit" box
  var [creditPut, setCreditPut] = useState({ id: null, inv: '', amt: '' }); // 4 Dec — "put this credit on an invoice" (one at a time)
  var [parkedByTxn, setParkedByTxn] = useState({}); // 3 Dec — open parked (unapplied) rows + open customer credits per bank txn, with their customer
  var [mNotes, setMNotes] = useState('');
  var [splitMode, setSplitMode] = useState(false);
  var [splitRows, setSplitRows] = useState([]);
  var [waveCategories, setWaveCategories] = useState([]);
  var [catDiag, setCatDiag] = useState(null); // v55.83-JA — {total, usable, hidden_receivable, error} for the dropdown empty-state
  var [catPulling, setCatPulling] = useState(false); // v55.83-KF — inline "Pull Wave categories now"
  var [catPullMsg, setCatPullMsg] = useState(null);

  useCategoryPulse(pulseB, onPulseB, canViewBank(isSuperAdmin, modulePerms) && !busy && !splitMode && !loading);
  var loadSequence = useRef(0);
  async function load(background) {
    var sequence = ++loadSequence.current;
    if (background !== true) setLoading(true);
    // v55.83-IT (Codex FAIL — data consistency) — scope by the active silo at the QUERY before the
    // 1000 limit, exactly like BankTab. Previously a global limit(1000) could fill up with other
    // silos' newer rows and leave the active silo a stale subset (KTC 6338 "stopping at June 11").
    var _activeBizRev = getActiveWaveBusiness();
    // v55.83-JE — admin history-visibility window. Fetch the org policy, then clamp the query by
    // posted_date for NON-super-admins. Super-admins (visFloor null) always see all stored history.
    var _floor = visFloor;
    try {
      var _vr = await fetch('/api/admin/visibility').then(function (r) { return r.json(); }).catch(function () { return null; });
      if (_vr && _vr.value) { setVisCfg(_vr.value); _floor = floorDateFor({ window: _vr.value.window, customDays: _vr.value.customDays, customFrom: _vr.value.customFrom, isSuperAdmin: isSuperAdmin }, new Date()); }
    } catch (eVis) {}
    // v55.83-QU (Max, Nov 8 11:15: "if I do a manual bank input with csv... it
    // also needs to show up in the bank matching section... all transactions in
    // both systems should be matching") — the single limit(1000) cut off older
    // history (a 2-year CSV import is thousands of rows), so Bank Review showed
    // FEWER rows than All Transactions. Now paged in 1000-row pages up to 6000,
    // same silo scope, newest first, with the same tie-breaker for stable pages.
    function _txPage(fromRow) {
      var q9 = supabase.from('bank_transactions').select('*').order('posted_date', { ascending: false, nullsFirst: false }).order('id', { ascending: true });
      if (_activeBizRev) { q9 = q9.eq('wave_business_id', _activeBizRev); }
      if (_floor) { q9 = q9.gte('posted_date', _floor); }
      return q9.range(fromRow, fromRow + 999);
    }
    var _txQRev = (async function () {
      var all9 = []; var err9 = null;
      for (var pg9 = 0; pg9 < 6; pg9++) {
        var r9 = await _txPage(pg9 * 1000);
        if (r9 && r9.error) { err9 = r9.error; break; }
        var d9 = (r9 && r9.data) || [];
        all9 = all9.concat(d9);
        if (d9.length < 1000) { break; }
      }
      // the line the person was sent to is older than the lines read above: it is read by itself, with the same company and the same period
      if (deepId && !err9 && !all9.some(function (x) { return x.id === deepId; })) {
        var q1 = supabase.from('bank_transactions').select('*').eq('id', deepId);
        if (_activeBizRev) { q1 = q1.eq('wave_business_id', _activeBizRev); }
        if (_floor) { q1 = q1.gte('posted_date', _floor); }
        var one9 = await q1.limit(1); if (one9 && !one9.error && (one9.data || []).length) { all9 = all9.concat(one9.data); }
      }
      return { data: all9, error: all9.length ? null : err9 };
    })();
    Promise.all([
      _txQRev,
      // v55.83-RB (gap review, Max Nov 8 12:23: "complete all of the gap review items") — every
      // side list is PAGED like the transactions: a single select stops at 1,000 rows, so
      // older payments/matches/splits/parked money silently vanished from the allocation
      // gate and the Matched badges once the books grew past 1,000 of them.
      fetchAllRows('payment_matches', '*', 'id', true),
      fetchAllRows('accounting_customers', '*', 'company_name', true),
      fetchAllRows('accounting_invoices', '*', 'created_at', false),
      fetchAllRows('wave_business_registry', '*'),
      supabase.from('plaid_accounts').select('id,connection_id,business_id,plaid_account_id,name,official_name,mask,type,subtype,iso_currency,is_read_only,updated_at,wave_business_id'),
      Promise.resolve({ data: [] }), // v55.83-MS (gap-finder #9) — res[6] retired: the paginated, silo-scoped /api/wave/categories route (reloadCats) is the ONLY category source; this slot stays to preserve res[] indices.
      supabase.from('wave_business_settings').select('wave_business_id, default_plaid_account_id'),
      fetchAllRows('accounting_invoice_payments', 'id, bank_transaction_id, accounting_invoice_id, amount, voided, sync_status, wave_payment_id, source', 'id', true),
      fetchAllRows('bank_transaction_splits', 'id, bank_transaction_id, split_amount, linked_type', 'id', true),
      fetchAllRows('unapplied_deposits', 'id, bank_transaction_id, amount, status, accounting_customer_id, customer_id, business_id, wave_business_id', 'id', true),
      fetchAllRows('customer_credits', 'id, source_transaction_id, amount, status, accounting_customer_id', 'id', true),
    ]).then(function (res) {
      if (sequence !== loadSequence.current) return;
      var reg = (res[4] && res[4].data) || []; var t = scopeIfRegistered((res[0] && res[0].data) || [], getActiveWaveBusiness(), reg, true);
      // v55.83-IC (Codex FAIL) — only ACTIVE matches drive the Matched badge / detail panel /
      // unmatch button. Voided payment_matches stay in the DB for audit but must NOT make a
      // transaction look matched (otherwise an unmatched txn still shows as matched).
      var m = ((res[1] && res[1].data) || []).filter(function (x) { return x && x.voided !== true; });
      var byTxn = {};
      m.forEach(function (x) { (byTxn[x.bank_transaction_id] = byTxn[x.bank_transaction_id] || []).push(x); });
      // v55.83-ID — non-voided payment rows grouped by bank txn. Used to detect ORPHAN payments
      // (a recorded payment with no active match) so they can be reversed instead of being stuck.
      var paysBy = {};
      // v55.83-JC — accumulate every piecewise disposition per bank txn for the money-conservation
      // gate: invoice payments + saved split lines + open unapplied deposits.
      var allocBy = {};
      var parkedBy = {}; // 3 Dec — open parked + open credit rows per txn (for the Matched box breakdown + the credit button)
      function parkedOf(id) { if (!parkedBy[id]) { parkedBy[id] = { unapplied: [], credits: [] }; } return parkedBy[id]; }
      function bucket(id) { if (!allocBy[id]) { allocBy[id] = { paid: 0, split: 0, unapplied: 0 }; } return allocBy[id]; }
      ((res[8] && res[8].data) || []).forEach(function (p) {
        if (!p || !p.bank_transaction_id || isPaymentVoid(p)) { return; }
        (paysBy[p.bank_transaction_id] = paysBy[p.bank_transaction_id] || []).push(p);
        bucket(p.bank_transaction_id).paid += Number(p.amount) || 0;
      });
      // v55.83-NJ — raw split-row presence per txn (NO invoice exclusion). The alloc
      // bucket below rightly excludes invoice-linked splits (JK), but the unmatch
      // guard needs to know whether ANY split display exists — Max's deposit 271758
      // had only invoice-linked stale splits, which the alloc bucket reads as zero.
      var splitCountBy = {};
      ((res[9] && res[9].data) || []).forEach(function (s) {
        if (!s || !s.bank_transaction_id) { return; }
        splitCountBy[s.bank_transaction_id] = (splitCountBy[s.bank_transaction_id] || 0) + 1;
        // v55.83-JK — an invoice-linked split also has a payment row for the same dollars; counting
        // both double-counts. Exclude linked_type==='invoice' here, exactly like the server.
        if (String(s.linked_type || '') === 'invoice') { return; }
        bucket(s.bank_transaction_id).split += Number(s.split_amount) || 0;
      });
      ((res[10] && res[10].data) || []).forEach(function (u) {
        if (!u || !u.bank_transaction_id) { return; }
        if (u.status && u.status !== 'open') { return; } // only open (still-unallocated) deposits count as allocation of the deposit
        bucket(u.bank_transaction_id).unapplied += Number(u.amount) || 0;
        parkedOf(u.bank_transaction_id).unapplied.push(u);
      });
      // v55.83-JH (Codex P0) — overpayment can land in customer_credits (keyed by source_transaction_id),
      // not unapplied_deposits. Count OPEN, non-void credits too, or an over-paid deposit looks short in
      // the UI and is wrongly blocked. Mirrors the server allocationForTxn.
      ((res[11] && res[11].data) || []).forEach(function (c) {
        if (!c || !c.source_transaction_id) { return; }
        if (c.status && c.status !== 'open') { return; } // reversed credits are status 'void' — excluded (schema-safe: no `voided` column dependency)
        bucket(c.source_transaction_id).unapplied += Number(c.amount) || 0;
        parkedOf(c.source_transaction_id).credits.push(c);
      });
      var pa = {}; ((res[5] && res[5].data) || []).forEach(function (a) { if (a.plaid_account_id) { pa[a.plaid_account_id] = a; } });
      setPlaidAccts(pa);
      // Wave categories scoped to the active silo, for the categorization dropdown.
      // v55.83-GR — dedupe by wave_account_id and drop receivable / system-receivable accounts.
      // Those aren't valid manual categories (a customer payment links to an invoice + the Wave
      // payment account, not to A/R), and Wave returns several near-identical receivable rows,
      // which made the dropdown unusable ("Accounts Receivable / System Receivable / Invoice" spam).
      var activeBiz = getActiveWaveBusiness();
      var seenAcct = {};
      var cats = ((res[6] && res[6].data) || []).filter(function (c) {
        if (activeBiz && c.wave_business_id !== activeBiz) { return false; }
        if (!c.wave_account_id || seenAcct[c.wave_account_id]) { return false; }
        seenAcct[c.wave_account_id] = true;
        var sub = String(c.subtype || '').toUpperCase();
        var nm = String(c.wave_account_name || '').toUpperCase();
        if (sub.indexOf('RECEIVABLE') >= 0 || nm.indexOf('RECEIVABLE') >= 0) { return false; }
        return true;
      });
      // v55.83-MS (Codex Round-2) — do NOT seed waveCategories from the client query above (res[6]): it is
      // un-paginated (Supabase 1000-row cap) and not silo-scoped at the query level, so on a >1000-row silo it
      // can render a capped / cross-silo dropdown. The service-role route (reloadCats, below) is the ONLY
      // source — it paginates and scopes to the active silo, and clears the list on failure.
      void cats;
      setRegistry(reg);
      setTxns(t); setMatchesByTxn(byTxn); setPaysByTxn(paysBy); setAllocByTxn(allocBy); setParkedByTxn(parkedBy); setSplitCountByTxn(splitCountBy);
      // v55.83-JA — load categories via the SERVICE-ROLE route too (bypasses RLS). The client query
      // above can come back empty under RLS even when Sync Center shows "89 loaded". The route returns
      // the usable list + diagnostic counts so the dropdown is authoritative and the empty-state honest.
      reloadCats();
      // v55.83-GD — auto-load this silo's default bank account into the account filter, once per
      // mount (the component remounts on silo switch via its key). User can still switch manually.
      try {
        var activeBizA = getActiveWaveBusiness();
        if (!autoAcctDone && activeBizA) {
          var defAcct = null;
          ((res[7] && res[7].data) || []).forEach(function (s) { if (s && s.wave_business_id === activeBizA && s.default_plaid_account_id) { defAcct = s.default_plaid_account_id; } });
          if (defAcct && t.some(function (x) { return x.account_id === defAcct; })) { setFAccount(maskKeyOf(defAcct, pa)); }
          setAutoAcctDone(true);
        }
      } catch (eAuto) {}
      setAcctCustomers(scopeIfRegistered((res[2] && res[2].data) || [], getActiveWaveBusiness(), reg, true));
      // paid and open on every invoice come from the payments just read, so a paid invoice is not offered as open; if the payments
      // could not be read, the stored figures stay
      var payRead = res[8] && !res[8].error && Array.isArray(res[8].data);
      setAcctInvoices(scopeIfRegistered(payRead ? withLivePaid((res[3] && res[3].data) || [], livePaidCents(res[8].data)) : ((res[3] && res[3].data) || []), getActiveWaveBusiness(), reg, true));
      setSel(function (cur) { return cur && t.find(function (x) { return x.id === cur.id; }) || null; });
      // v55.83-IN — deep-link from the Bank tab "Match in Bank Review" button: auto-open the txn.
      if (deepId && !deepLinkRef.current) {
        deepLinkRef.current = true;
        var deepHit = null;
        t.forEach(function (x) { if (x.id === deepId) { deepHit = x; } });
        if (deepHit) {
          // v55.83-IT (Codex FAIL) — preserve the bank-account context the user came from instead of
          // resetting to All accounts. Clear status/search so the row is visible, but keep its account.
          setFStatus('all'); setFAccount(deepHit.account_id ? maskKeyOf(deepHit.account_id, pa) : 'all'); setSearch('');
          openTxn(deepHit);
          if (!fromPay && toast && toast.success) { toast.success('Opened the transaction for matching.'); }
        } else if (!fromPay && toast && toast.error) {
          toast.error('That bank transaction is not loaded in Bank Review here — set the account to the right one and widen the date range, then click it.');
        }
      }
    }).catch(function (e) { console.error('[bankreview] load', e); toast.error('Failed to load bank transactions'); })
      .finally(function () { if (sequence === loadSequence.current) setLoading(false); });
  }
  useEffect(function () { if (canViewBank(isSuperAdmin, modulePerms)) load(); else setLoading(false); }, []);

  // the list scrolls inside its own frame until the line of the payment is seen; the page itself does not move
  useEffect(function () {
    if (!fromPay || loading || listAtLine.current || !sel || sel.id !== deepId || !listRef.current) { return; }
    var row = listRef.current.querySelector('[data-bank-line="' + deepId + '"]'); if (!row) { return; }
    listAtLine.current = true; listRef.current.scrollTop += row.getBoundingClientRect().top - listRef.current.getBoundingClientRect().top - 60;
  }, [loading, sel, fAccount, fStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Label an account using the REAL Plaid account data (name + mask), joined by
  // account_id -> plaid_accounts.plaid_account_id. Falls back to subtype + a short
  // id suffix only if the account isn't in plaid_accounts yet.
  function acctLabel(t) {
    var src = t.bank_source || 'Account';
    var a = plaidAccts[t.account_id];
    if (a) {
      var nm = a.name || a.official_name || (a.subtype ? (String(a.subtype).charAt(0).toUpperCase() + String(a.subtype).slice(1)) : 'Account');
      var mask = a.mask ? (' \u00b7\u00b7' + a.mask) : '';
      return src + ' \u2014 ' + nm + mask;
    }
    var sub = t.account_subtype ? (' ' + String(t.account_subtype).charAt(0).toUpperCase() + String(t.account_subtype).slice(1)) : '';
    var idTail = t.account_id ? (' \u00b7\u00b7' + String(t.account_id).slice(-4)) : '';
    return src + sub + idTail + ' (mask pending re-sync)';
  }
  // v55.83-KY — the account FILTER must show ONE entry per real account. Reconnecting a bank gives the
  // same account a new id, so two "··6338" used to appear. Key by mask so duplicates collapse into one
  // entry, and selecting it shows that real account's transactions across BOTH ids (current + historical).
  function maskKeyOf(accountId, mapOverride) { var a = (mapOverride || plaidAccts)[accountId]; return (a && a.mask) ? ('mask:' + a.mask) : ('acct:' + accountId); }
  var pairHints = useMemo(function () { return statementPairHints(txns, plaidAccts); }, [txns, plaidAccts]);
  var accounts = useMemo(function () {
    var s = {}; var order = [];
    txns.forEach(function (t) { if (!t.account_id) { return; } var k = maskKeyOf(t.account_id); if (!s[k]) { s[k] = acctLabel(t); order.push(k); } });
    return order.map(function (k) { return { id: k, label: s[k] }; });
  }, [txns, plaidAccts]);

  function duplicateKeyOf(t) {
    if (!t) { return null; }
    var d = String(t.posted_date || t.date || '').substring(0, 10);
    if (!d || t.pending === true || !t.account_id) { return null; }
    var accountKey = maskKeyOf(t.account_id);
    var bankKey = normDuplicateText(t.bank_source || '');
    var desc = t.check_number ? ('check' + normDuplicateText(t.check_number)) : normDuplicateText(t.name || t.merchant_name || '');
    if (!desc || txnAmountCents(t) <= 0) { return null; }
    return String(t.wave_business_id || getActiveWaveBusiness() || 'no-silo') + '|' + bankKey + '|' + accountKey + '|' + d + '|' + String(t.direction || '') + '|' + String(t.iso_currency || '') + '|' + txnAmountCents(t) + '|' + String(t.channel || '') + '|' + desc;
  }

  function hasAccountingActivity(t) {
    if (!t || !t.id) { return false; }
    if (t.matched_invoice_id || t.linked_id || t.accounting_customer_id || t.wave_account_id || t.classification || t.notes) { return true; }
    var st = t.review_status || 'unreviewed';
    if (st === 'reviewed' || st === 'approved' || st === 'ignored' || st === 'needs_clarification') { return true; }
    if (matchesByTxn[t.id] && matchesByTxn[t.id].length) { return true; }
    if (paysByTxn[t.id] && paysByTxn[t.id].length) { return true; }
    var a = allocByTxn[t.id];
    if (a && ((Number(a.paid) || 0) > 0 || (Number(a.split) || 0) > 0 || (Number(a.unapplied) || 0) > 0)) { return true; }
    return false;
  }

  function keeperScore(t) {
    var st = (t && t.review_status) || 'unreviewed';
    var score = 0;
    if (hasAccountingActivity(t)) { score += 1000; }
    if (st === 'approved') { score += 500; }
    if (st === 'reviewed') { score += 350; }
    if (st === 'duplicate') { score -= 800; }
    if (t && t.matched_invoice_id) { score += 250; }
    if (matchesByTxn[t.id] && matchesByTxn[t.id].length) { score += 250; }
    if (paysByTxn[t.id] && paysByTxn[t.id].length) { score += 250; }
    if (t && t.wave_account_id) { score += 100; }
    if (t && t.classification) { score += 50; }
    if (t && t.updated_at) { score += Math.min(20, String(t.updated_at).length); }
    return score;
  }

  var duplicateReview = useMemo(function () {
    var groups = {}; var keys = [];
    txns.forEach(function (t) {
      var k = duplicateKeyOf(t);
      if (!k) { return; }
      if (!groups[k]) { groups[k] = []; keys.push(k); }
      groups[k].push(t);
    });
    var hidden = {}; var keeperByDup = {}; var reviewGroups = []; var alreadyMarked = 0; var conflicted = 0;
    keys.forEach(function (k) {
      var g = groups[k];
      if (!g || g.length < 2) { return; }
      var acctIds = {};
      g.forEach(function (t) { if (t && t.account_id) { acctIds[t.account_id] = true; } });
      var highConfidenceRelink = Object.keys(acctIds).length > 1;
      if (!highConfidenceRelink) { return; }
      var sorted = g.slice().sort(function (a, b) {
        var ds = keeperScore(b) - keeperScore(a);
        if (ds !== 0) { return ds; }
        return String(a.created_at || a.updated_at || '').localeCompare(String(b.created_at || b.updated_at || ''));
      });
      var keeper = sorted[0];
      var extras = [];
      sorted.slice(1).forEach(function (t) {
        if ((t.review_status || 'unreviewed') === 'duplicate') { alreadyMarked++; extras.push(t); return; }
        if (hasAccountingActivity(t)) { conflicted++; return; }
        hidden[t.id] = true; keeperByDup[t.id] = keeper.id; extras.push(t);
      });
      if (extras.length) { reviewGroups.push({ key: k, keeper: keeper, extras: extras }); }
    });
    return { hidden: hidden, keeperByDup: keeperByDup, groups: reviewGroups, hiddenCount: Object.keys(hidden).length, alreadyMarked: alreadyMarked, conflicted: conflicted };
  }, [txns, plaidAccts, matchesByTxn, paysByTxn, allocByTxn]);

  function isReviewDuplicate(t) {
    return !!(t && (duplicateReview.hidden[t.id] || (t.review_status || 'unreviewed') === 'duplicate'));
  }

  var filtered = useMemo(function () {
    var list = txns.slice();
    // v55.83-MU — Accounting Bank Review duplicate guard. Relinked Plaid rows can have new
    // transaction/account ids for the same real-world bank event. Keep normal review lists clean by
    // hiding inferred duplicate extras and already-marked duplicates unless the operator deliberately
    // chooses the Duplicate audit filter.
    if (fStatus === 'duplicate') {
      list = list.filter(function (t) { return (t.review_status || 'unreviewed') === 'duplicate' || duplicateReview.hidden[t.id]; });
    } else if (fStatus === 'all') {
      list = list.filter(function (t) { return (t.review_status || 'unreviewed') !== 'duplicate' && !duplicateReview.hidden[t.id]; });
      // v55.83-QW (Max, Nov 8 11:33: "duplicates should not be displayed by
      // default") — "All statuses" means all REAL transactions. Rows marked
      // duplicate are only shown when you pick the Duplicate filter.
    } else {
      list = list.filter(function (t) { return (t.review_status || 'unreviewed') !== 'duplicate' && !duplicateReview.hidden[t.id]; });
      list = list.filter(function (t) { return (t.review_status || 'unreviewed') === fStatus; });
    }
    if (fDirection !== 'all') list = list.filter(function (t) { return t.direction === fDirection; });
    if (fAccount !== 'all') list = list.filter(function (t) { return maskKeyOf(t.account_id) === fAccount; });
    if (fUnsupported) list = list.filter(function (t) { return t.unsupported_account === true; });
    if (fFrom) list = list.filter(function (t) { return (t.posted_date || t.date) >= fFrom; });
    if (fTo) list = list.filter(function (t) { return (t.posted_date || t.date) <= fTo; });
    if (search.trim()) {
      var q = search.trim().toLowerCase();
      list = list.filter(function (t) {
        return (t.name || '').toLowerCase().indexOf(q) >= 0
          || (t.merchant_name || '').toLowerCase().indexOf(q) >= 0
          || String(t.amount_abs || t.amount || '').indexOf(q) >= 0
          || (t.classification || '').toLowerCase().indexOf(q) >= 0;
      });
    }
    return list;
  }, [txns, fStatus, fDirection, fAccount, fUnsupported, fFrom, fTo, search, duplicateReview]);

  function openTxn(t) {
    setSel(t); setMCustomerId(t.accounting_customer_id || ''); setMInvoiceId(''); setMAmount(String(t.amount_abs || Math.abs(Number(t.amount)) || ''));
    setMNotes(t.notes || '');
  }
  function isLocked(t) { return t && t.review_status === 'approved'; }

  // ---- mutations ----
  // v55.83-IP — route core Bank Review writes through the SERVICE-ROLE server endpoint so they
  // bypass row-level-security (the app authenticates by email, so client writes were being silently
  // filtered to 0 rows by auth.uid()-based RLS). Returns the parsed JSON or throws with the reason.
  function bankWrite(action, payload) {
    var bodyObj = Object.assign({ action: action, user_id: userProfile && userProfile.id }, payload || {});
    return bankSessionHeaders(supabase, true)
      .then(function (headers) { return fetch('/api/accounting/bank-write', { method: 'POST', headers: headers, body: JSON.stringify(bodyObj) }); })
      .then(function (r) { return r.json(); })
        .then(function (j) { if (!j || !j.ok) { var error = new Error((j && j.error) || 'Server rejected the write.'); error.outcome = j && j.outcome; throw error; } return j; });
  }

  function markHiddenDuplicates() {
    if (!mayMatch) { toast.error('You do not have permission to mark duplicate bank transactions.'); return; }
    var ids = Object.keys(duplicateReview.hidden || {});
    if (!ids.length) { toast.success('No duplicate extras to mark.'); return; }
    if (!window.confirm('Mark ' + ids.length + ' hidden duplicate bank transaction' + (ids.length === 1 ? '' : 's') + ' as Duplicate?\n\nThis does not delete anything. Rows with matches/payments/splits are preserved and skipped.')) { return; }
    setBusy(true);
    bankWrite('mark_review_duplicates', { duplicate_transaction_ids: ids })
      .then(function (j) { toast.success('Marked ' + (j.marked || 0) + ' duplicate row' + ((j.marked || 0) === 1 ? '' : 's') + ((j.skipped || 0) ? (' · skipped ' + j.skipped + ' protected row(s)') : '')); load(); })
      .catch(function (e) { toast.error('Could not mark duplicates: ' + ((e && e.message) || 'unknown error')); })
      .finally(function () { setBusy(false); });
  }

  function patchTxn(t, patch, activity) {
    // v55.83-IN — return the updated row so callers can VERIFY the write actually persisted
    // (a silent 0-row / RLS-filtered update would otherwise look like a successful save).
    return dbUpdate('bank_transactions', t.id, Object.assign({ updated_by: userProfile && userProfile.id }, patch), userProfile && userProfile.id)
      .then(function (row) { if (activity) logActivity(userProfile && userProfile.id, activity, 'bank_review'); return row; });
  }

  // v55.83-KF — load the silo's usable Wave categories via the service-role route (RLS-proof).
  function reloadCats() {
    var abiz = getActiveWaveBusiness();
    if (!abiz || abiz === 'all') { setWaveCategories([]); setCatDiag(null); return; }
    hubFetch('/api/wave/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: abiz, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        // v55.83-MS (Codex Round-2) — on failure CLEAR the dropdown (don't leave a stale/capped list visible)
        // and surface the error, so the user never silently sees a wrong/partial category set.
        if (j && j.ok) { setWaveCategories(j.categories || []); setCatDiag({ total: j.total, usable: j.usable_count, hidden_receivable: j.hidden_receivable_count, error: null }); }
        else { setWaveCategories([]); setCatDiag({ error: (j && j.error) || 'category load failed' }); }
      })
      .catch(function (e) { setWaveCategories([]); setCatDiag({ error: (e && e.message) || 'network error' }); });
  }

  // v55.83-KF (Max — "for the 100th time, categories aren't flowing"): pull THIS silo's Wave Chart of
  // Accounts on demand, right from Bank Review, and surface the exact Wave result inline (incl. a Wave
  // access error verbatim — the usual root cause is the configured token not seeing this Wave business).
  function pullCategories() {
    var abiz = getActiveWaveBusiness();
    if (!abiz || abiz === 'all') { toast.error('Pick a specific silo (top of page) first.'); return; }
    setCatPulling(true); setCatPullMsg(null);
    hubFetch('/api/wave/sync-categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: abiz, includeProduction: true, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) {
          var res = (j.results && j.results[0]) || {};
          if (res.ok === false) { setCatPullMsg('✕ Wave rejected this silo: ' + (res.error || 'unknown') + '. The configured Wave token likely can\'t access this Wave business — that\'s why the dropdown is empty.'); }
          else { setCatPullMsg('✓ Pulled from Wave: ' + (res.created || 0) + ' new, ' + (res.updated || 0) + ' updated, ' + (res.skipped || 0) + ' unchanged. Reloading…'); reloadCats(); }
        } else { setCatPullMsg('✕ Pull failed: ' + ((j && j.error) || 'unknown')); }
      })
      .catch(function (e) { setCatPullMsg('✕ Pull error: ' + ((e && e.message) || 'network')); })
      .finally(function () { setCatPulling(false); });
  }

  // v55.83-XU (Max 22 Nov: "i need to be able to uncATEORIZE A SELCTION AFTER I CATEGORIZE IT.") — the same server action and
  // checks as All Transactions; asks first
  function removeCategory(t) {
    if (!t || !mayClassify) { return; }
    if (!window.confirm('Take the category off this line?\n\nIt goes back to Uncategorized and rules will not fill it again. A line already in the ClickBooks ledger, sent to Wave, in a closed month, matched, paired as a transfer or verified is left as it is.')) { return; }
    setBusy(true);
    hubFetch('/api/accounting/expense-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'clear_category', payload: { ids: [t.id], confirm: true } }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .then(function (j) {
        var w = singleLineWords(j); // (Codex 20:34) this line's own reason when it was kept — this screen has no list
        if (w.ok) { toast.success(w.text); setSel(Object.assign({}, t, { classification: null, category_source: 'cleared' })); load(); }
        else { toast.error(w.text, { duration: 12000 }); }
      })
      .catch(function (e) { toast.error('Could not reach the server (' + ((e && e.message) || 'network') + ').'); })
      .finally(function () { setBusy(false); });
  }

  function setClassification(t, cls) {
    if (!mayClassify) { toast.error('You do not have Bank: Classify permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first to edit.'); return; }
    if (isReviewDuplicate(t)) { toast.error('This row is a duplicate in Bank Review. Keep the original row; duplicates cannot be classified or matched.'); return; }
    if (t.pending === true) { toast.error('Still pending at the bank. It is categorized once the final line arrives.'); return; } // v55.83-XT
    setBusy(true);
    // v55.83-GS — a classification change is Wave-impacting, so mark the txn pending Wave sync
    // (category_status doubles as the bank-txn Wave-sync flag). This is what makes it appear in
    // the Wave Sync Center (as Hub-only/unsupported for now) instead of silently staying hidden.
    // v55.83-AHI — a pick here is a PERSON's pick (category_source 'classification'): a rule never overwrites it
    var clsPatch = { classification: cls, review_status: t.review_status === 'unreviewed' ? 'reviewed' : t.review_status, category_status: 'pending_wave_sync', category_source: 'classification' };
    // v55.83-IP — service-role endpoint (bypasses RLS) so the categorization persists.
    bankWrite('classify', { bank_transaction_id: t.id, patch: clsPatch, screen: 'bank_review' })
      .then(function (j) { toast.success('Classified as ' + ktcCatLabel(cls) + (j && j.wave && j.wave.moved ? ' · KTC’s tax record moved with it' : '')); setSel(Object.assign({}, t, clsPatch)); load(); })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Could not classify: ' + ((e && e.message) || 'unknown error') + ' (screenshot for Claude)'); })
      .finally(function () { setBusy(false); });
  }

  // v55.83-FZ — main Wave-category (Chart of Accounts) selector for a whole transaction (not just
  // inside split mode). Stores the REAL Wave account fields so it can later be pushed to Wave.
  // Requires bank_transactions category columns (see SQL handed to Max).
  function setWaveCategory(t, accountId) {
    if (!mayClassify) { toast.error('You do not have Bank: Classify permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first to edit.'); return; }
    if (isReviewDuplicate(t)) { toast.error('This row is a duplicate in Bank Review. Keep the original row; duplicates cannot be categorized.'); return; }
    var patch;
    if (!accountId) {
      patch = { wave_account_id: null, wave_account_name: null, wave_account_type: null, wave_account_subtype: null, category_source: null, category_status: 'local_only' };
    } else {
      var cat = null; waveCategories.forEach(function (c) { if (c.wave_account_id === accountId) { cat = c; } });
      if (!cat) { return; }
      patch = { wave_account_id: cat.wave_account_id, wave_account_name: cat.wave_account_name, wave_account_type: cat.type || null, wave_account_subtype: cat.subtype || null, category_source: 'wave', category_status: 'pending_wave_sync', review_status: t.review_status === 'unreviewed' ? 'reviewed' : t.review_status };
    }
    setBusy(true);
    // v55.83-IP — service-role endpoint (bypasses RLS) so the Wave category persists.
    bankWrite('set_wave_category', { bank_transaction_id: t.id, patch: patch })
      .then(function () { setSel(Object.assign({}, t, patch)); toast.success(accountId ? ('Wave category: ' + patch.wave_account_name) : 'Category cleared'); load(); })
      .catch(function (e) { console.error('[wave-cat] save', e); toast.error('Could not save category: ' + ((e && e.message) || 'unknown error') + ' (screenshot for Claude)'); })
      .finally(function () { setBusy(false); });
  }

  // Group loaded (already silo-scoped) Wave categories by account type, ordering the groups by
  // relevance to the transaction direction (money-out shows EXPENSE/COGS first; money-in INCOME).
  function orderedCatGroups(direction) {
    var groups = {};
    waveCategories.forEach(function (c) { var ty = c.type || 'OTHER'; if (!groups[ty]) { groups[ty] = []; } groups[ty].push(c); });
    var order = direction === 'out'
      ? ['EXPENSE', 'COST_OF_GOODS_SOLD', 'LIABILITY', 'ASSET', 'INCOME', 'EQUITY']
      : ['INCOME', 'ASSET', 'LIABILITY', 'EXPENSE', 'EQUITY'];
    var keys = Object.keys(groups).sort(function (a, b) {
      var ia = order.indexOf(a); var ib = order.indexOf(b);
      if (ia < 0) { ia = 99; } if (ib < 0) { ib = 99; }
      if (ia !== ib) { return ia - ib; }
      return a.localeCompare(b);
    });
    return keys.map(function (k) { return { type: k, items: groups[k].slice().sort(function (x, y) { return String(x.wave_account_name).localeCompare(String(y.wave_account_name)); }) }; });
  }

  // v55.83-JC — money-conservation status for a transaction (see bankAllocationStatus). Uses the
  // allocation map built in load(). A transaction allocated piecewise (invoice payments / splits /
  // unapplied deposits) is only "complete" when those sum to the full transaction amount.
  function txnAllocation(t) {
    if (!t) { return bankAllocationStatus({ txnAmount: 0 }); }
    var a = allocByTxn[t.id] || { paid: 0, split: 0, unapplied: 0 };
    var total = Number(t.amount_abs != null ? t.amount_abs : Math.abs(Number(t.amount) || 0));
    return bankAllocationStatus({ txnAmount: total, paid: a.paid, split: a.split, unapplied: a.unapplied });
  }

  function setStatus(t, status, reasonRequired) {
    if (isLocked(t) && status !== 'approved') { toast.error('Approved — reopen first.'); return; }
    if (isReviewDuplicate(t) && status !== 'duplicate') { toast.error('Duplicate rows cannot be marked ' + labelize(status) + '. Work from the original transaction row.'); return; }
    // v55.83-JC — ACCOUNTING INTEGRITY: never let a partially-allocated transaction become reviewed/
    // approved. Money must be fully accounted for first (invoice payment + splits + unapplied =
    // transaction total), or explicitly carried as needs_clarification.
    if (status === 'reviewed' || status === 'approved') {
      var allocS = txnAllocation(t);
      if (allocS.overAllocated) { toast.error('Over-allocated by ' + fmt(Math.abs(allocS.remaining)) + ' — remove or reduce a line before marking ' + labelize(status) + '.'); return; }
      if (!allocS.complete) { toast.error(fmt(allocS.remaining) + ' of this ' + fmt(allocS.total) + ' transaction is unallocated. Apply it to an invoice, split it, park it as unapplied, or mark the remainder Uncategorized / Needs review before marking ' + labelize(status) + '.'); return; }
    }
    var reason = '';
    if (reasonRequired) { reason = window.prompt('Reason for marking ' + labelize(status) + ':') || ''; if (!reason.trim()) { toast.error('Reason required.'); return; } }
    setBusy(true);
    var noteVal = reason ? ((t.notes || '') + (t.notes ? ' | ' : '') + labelize(status) + ': ' + reason.trim()) : null;
    // v55.83-IP — go through the service-role endpoint (bypasses RLS) so the status actually persists.
    bankWrite('set_status', { bank_transaction_id: t.id, status: status, notes: noteVal })
      .then(function (j) {
        var row = j && j.row;
        if (row && row.review_status === status) { toast.success('Marked ' + labelize(status)); }
        else { toast.error('Saved, but the status did not read back as expected. Refresh and verify.'); }
        load(); setSel(null);
      })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Save failed: ' + ((e && e.message) || 'unknown error') + ' (screenshot this for Claude)'); })
      .finally(function () { setBusy(false); });
  }

  function approve(t) {
    if (!mayMatch && !isSuperAdmin) { toast.error('Approval requires Payments: Match (or admin).'); return; }
    if (isReviewDuplicate(t)) { toast.error('Duplicate rows cannot be approved. Work from the original transaction row.'); return; }
    // v55.83-JC — same money-conservation gate as setStatus: a partially-allocated transaction can
    // never be approved/locked. Approve is the point of no return for Wave, so this is the hard stop.
    var allocA = txnAllocation(t);
    if (allocA.overAllocated) { toast.error('Over-allocated by ' + fmt(Math.abs(allocA.remaining)) + ' — fix the lines before approving.'); return; }
    if (!allocA.complete) { toast.error(fmt(allocA.remaining) + ' of this ' + fmt(allocA.total) + ' transaction is unallocated. Every dollar must be accounted for before approving — apply it to an invoice, split it, park it as unapplied, or mark the remainder Uncategorized / Needs review.'); return; }
    setBusy(true);
    // v55.83-IP — service-role endpoint (bypasses RLS).
    bankWrite('set_status', { bank_transaction_id: t.id, status: 'approved' })
      .then(function (j) {
        var row = j && j.row;
        if (row && row.review_status === 'approved') { toast.success('Approved & locked'); }
        else { toast.error('Saved, but did not read back as approved. Refresh and verify.'); }
        load(); setSel(null);
      })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Approve failed: ' + ((e && e.message) || 'unknown error') + ' (screenshot this for Claude)'); })
      .finally(function () { setBusy(false); });
  }
  function reopen(t) {
    if (!mayReopen) { toast.error('Only an Owner/Admin or Accounting Manager can reopen an approved transaction.'); return; }
    var reason = window.prompt('Reopen this approved transaction for editing. Reason:') || '';
    if (!reason.trim()) { toast.error('Reason required.'); return; }
    setBusy(true);
    patchTxn(t, { review_status: 'reviewed' }, 'Reopened approved bank txn ' + (t.name || t.id) + ' (' + reason.trim() + ')')
      .then(function () { toast.success('Reopened'); load(); })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Failed: ' + ((e && e.message) || 'unknown error — check console')); })
      .finally(function () { setBusy(false); });
  }

  // v55.83-AY — create a Wave-syncable payment row alongside every payment_match.
  function createInvPaymentRow(inv, t, amt, matchId, notes) {
    var cust = acctCustomers.find(function (cc) { return cc.id === inv.accounting_customer_id; });
    return dbInsert('accounting_invoice_payments', {
      business_id: t.business_id || inv.business_id || null,
      wave_business_id: (inv.wave_business_id || t.wave_business_id || getActiveWaveBusiness() || null), // v55.83-DZ — silo tag
      accounting_invoice_id: inv.id,
      accounting_customer_id: inv.accounting_customer_id || null,
      amount: amt,
      payment_date: t.posted_date || t.date || null,
      source: 'plaid_match',
      bank_transaction_id: t.id,
      payment_match_id: matchId || null,
      wave_payment_id: null,
      sync_status: 'pending_wave_sync',
      wave_invoice_id: inv.wave_invoice_id || null,
      wave_customer_id: cust && cust.wave_customer_id ? cust.wave_customer_id : null,
      memo: notes || null,
      created_by: userProfile && userProfile.id
    }, userProfile && userProfile.id);
  }

  // v55.83-AY — canonical balance: amount_paid = wave_imported_paid + SUM(hub payment rows).
  // Reads accounting_invoice_payments (NOT payment_matches) so it never clobbers the
  // Wave-imported paid amount and never double-counts.
  function recomputeInvoice(invId) {
    // Resolve the invoice from memory; if missing (different page/silo not loaded), fetch it
    // from the DB so we never compute against total=0 and corrupt amount_paid/balance_due.
    var inMem = acctInvoices.find(function (i) { return i.id === invId; });
    function compute(inv) {
      if (!inv) { return Promise.resolve(); } // safety: never write balances for an unknown invoice
      return supabase.from('accounting_invoice_payments').select('amount, voided, sync_status').eq('accounting_invoice_id', invId).then(function (r) {
        // v55.83-IM (QA fix) — Supabase resolves with {error} (no throw). If we don't check it,
        // a failed read yields hubPaid=0 and we'd WRITE a wrong amount_paid/balance_due, corrupting
        // a correct invoice. Throw so the caller's .catch surfaces it and we never persist bad math.
        if (r && r.error) { throw r.error; }
        var total = invoiceTotal(inv);
        var waveImported = (inv && Number(inv.wave_imported_paid)) || 0;
        var hubPaid = 0;
        ((r && r.data) || []).forEach(function (p) { if (!isPaymentVoid(p)) { hubPaid += Number(p.amount) || 0; } });
        var amountPaid = Math.round((waveImported + hubPaid) * 100) / 100;
        var balanceDue = Math.round((total - amountPaid) * 100) / 100;
        if (balanceDue < 0) { balanceDue = 0; } // overpayment goes to customer_credits, not negative balance
        var status = balanceDue <= 0.0001 ? 'paid' : (amountPaid > 0.0001 ? 'partial' : 'unpaid');
        return dbUpdate('accounting_invoices', invId, { amount_paid: amountPaid, balance_due: balanceDue, payment_status: status }, userProfile && userProfile.id);
      });
    }
    if (inMem) { return compute(inMem); }
    return supabase.from('accounting_invoices').select('*').eq('id', invId).then(function (r) {
      if (r && r.error) { throw r.error; } // v55.83-IM — don't silently skip recompute on a failed fetch
      var inv = (r && r.data && r.data.length) ? r.data[0] : null;
      return compute(inv);
    });
  }

  function unmatch(t) {
    if (!t || !mayMatch) { toast.error('You do not have Payments: Match permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    var ms = matchesByTxn[t.id] || [];
    var orphanPays = paysByTxn[t.id] || [];
    // v55.83-NJ (deposit 271758) — a deposit can hold STALE split rows with every payment
    // already voided (the pre-NI unmatch left them). There is nothing "live" to unmatch,
    // but the display allocation must still be clearable — the server unmatch now tears
    // split rows down, so let it through.
    var staleSplits = (splitCountByTxn[t.id] || 0) > 0;
    // v55.83-ID — also allow reversing a recorded payment that has NO active match (orphan), so
    // such a payment isn't stuck. The void+recompute below keys on bank_transaction_id either way.
    if (ms.length === 0 && orphanPays.length === 0 && !staleSplits) { toast.error('Nothing to unmatch on this transaction.'); return; }
    // v55.83-IE (Codex FAIL) — do NOT locally void a payment that has already been pushed to Wave
    // (has a wave_payment_id, or sync_status synced/manual_done). Local-only reversal would leave
    // the Hub and Wave out of sync. Reverse it in Wave first, then re-import/reconcile.
    var syncedPay = (paysByTxn[t.id] || []).some(function (p) { return p && (p.wave_payment_id || p.sync_status === 'synced' || p.sync_status === 'manual_done'); });
    if (syncedPay) { toast.error('This payment was already pushed to Wave. Reverse/remove it in Wave first, then run Wave import/reconcile. Local reverse is blocked to keep the Hub and Wave in sync.'); return; }
    var _confirmMsg = (ms.length === 0 && orphanPays.length === 0 && staleSplits)
      ? 'Clear the split allocation on this transaction?\n\nIts payments were already reversed — this removes the leftover split lines so the deposit can be re-allocated cleanly.'
      : ms.length === 0
      ? 'Reverse the recorded payment on this transaction?\n\nThis voids the payment row(s) and restores the invoice balance(s). It is logged, not hard-deleted.'
      : 'Unmatch this payment?\n\nThe invoice balance will be restored. This REVERSES the match (it is voided + logged, not hard-deleted) and can be re-matched afterwards.';
    if (!window.confirm(_confirmMsg)) { return; }
    setBusy(true);
    // v55.83-IS (Codex CORE FAIL) — reverse/unmatch must NOT use client-side Supabase writes (same
    // RLS trap as match: they can silently 0-row under live RLS). Route the whole reversal through the
    // service-role endpoint, which voids the payment rows + matches + overpayment credits, recomputes
    // every affected invoice, and unlinks the bank txn — atomically, RLS-proof.
    bankWrite('unmatch', { bank_transaction_id: t.id, wave_business_id: t.wave_business_id || getActiveWaveBusiness() || null })
      .then(function () { toast.success('Unmatched — invoice balance restored'); onReload(); load(); setSel(null); })
      .catch(function (e) {
        var msg = (e && e.message) || 'unknown error';
        // v55.83-OL — the Wave-pushed dead end gets a real exit: reverse here,
        // then a checklist of the exact payments to delete inside Wave.
        if (msg.indexOf('already pushed to Wave') > -1) {
          var go = window.confirm('This payment was already pushed to Wave.\n\nUnmatch anyway? The Hub will reverse it here (invoice balances restored, deposit reopened) and show you the exact payment(s) you must then delete inside Wave.');
          if (!go) { toast.error('Unmatch cancelled.'); return; }
          bankWrite('force_unmatch_wave', { bank_transaction_id: t.id, wave_business_id: t.wave_business_id || getActiveWaveBusiness() || null })
            .then(function (j) {
              var todo = (j && j.wave_reversal_needed) || [];
              if (todo.length) {
                var lines = todo.map(function (w) { return '• Invoice ' + w.invoice + ' — ' + w.amount + ' (Wave payment: ' + w.wave_payment_id + ')'; });
                window.alert('Unmatched here. NOW DELETE THESE PAYMENT(S) INSIDE WAVE:\n\n' + lines.join('\n') + '\n\nUntil you do, Wave shows this money as paid and the Hub does not.');
              }
              if (j && j.warning) { toast.error(j.warning + ' Refresh; if it stays, screenshot for Claude.'); }
              else { toast.success('Unmatched — invoice balances restored. ' + (todo.length ? todo.length + ' payment(s) to delete in Wave.' : '')); }
              onReload(); load(); setSel(null);
            })
            .catch(function (e2) { toast.error('Unmatch anyway failed: ' + ((e2 && e2.message) || 'unknown') + ' — screenshot for Claude.'); })
            .finally(function () { setBusy(false); });
          return;
        }
        console.error('[unmatch]', e); toast.error('Unmatch failed: ' + msg + ' — screenshot for Claude.');
      })
      .finally(function () { setBusy(false); });
  }

  // v55.83-KD (Codex P0 — "editing a matched amount silently no-ops") — there was NO way to change an
  // existing match's amount; the amount field below only ADDS a new match. This reverses the current
  // match(es) on the deposit and re-applies the chosen amount to the same invoice, via the already-tested
  // service-role unmatch + match_invoice routes (atomic each), so an edit actually persists.
  function updateMatchAmount(m) {
    var t = sel; if (!t || !mayMatch) { toast.error('You do not have Payments: Match permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    var inv = acctInvoices.find(function (i) { return i.id === m.invoice_id; });
    if (!inv) { toast.error('Could not find the matched invoice.'); return; }
    var newAmt = roundMoney(Number(editMatchAmt[m.id]));
    if (!(newAmt > 0)) { toast.error('Enter a new amount greater than zero.'); return; }
    var depositAmt = roundMoney(Number(t.amount_abs != null ? t.amount_abs : (t.amount || 0)));
    if (depositAmt > 0 && newAmt > depositAmt + 0.01) { toast.error('Amount can\'t exceed the deposit (' + fmt(depositAmt) + ').'); return; }
    var syncedPay = (paysByTxn[t.id] || []).some(function (p) { return p && (p.wave_payment_id || p.sync_status === 'synced' || p.sync_status === 'manual_done'); });
    if (syncedPay) { toast.error('This payment was already pushed to Wave — change it in Wave, then re-import. Local edit is blocked to keep Hub and Wave in sync.'); return; }
    if (!window.confirm('Update the matched amount on this deposit to ' + fmt(newAmt) + '?\n\nThis reverses the current match(es) and re-applies ' + fmt(newAmt) + ' to invoice ' + (inv.invoice_number || inv.id) + ' — atomically (an overpayment becomes a customer credit).')) { return; }
    setBusy(true);
    var activeBiz = getActiveWaveBusiness();
    var siloId = activeBiz || inv.wave_business_id || t.wave_business_id || null;
    var custForWave = acctCustomers.find(function (cc) { return cc.id === inv.accounting_customer_id; });
    // v55.83-KE — ONE atomic server transition (update_match): reverses old + applies new + recomputes
    // both invoices, blocks Wave-synced rows. No more two-call unmatch→match (which could leave the
    // deposit unmatched if the second call failed).
    bankWrite('update_match', {
      bank_transaction_id: t.id, new_invoice_id: inv.id, amount: newAmt, wave_business_id: siloId,
      wave_customer_id: custForWave && custForWave.wave_customer_id ? custForWave.wave_customer_id : null,
      credit_customer_id: inv.accounting_customer_id || null, match_customer_id: inv.accounting_customer_id || null
    })
      .then(function (j) { toast.success('Match updated to ' + fmt((j && j.applied) || newAmt) + ((j && j.overpayment > 0) ? ' · ' + fmt(j.overpayment) + ' to customer credit' : '')); if (j && j.warning) { toast.error('Saved, but: ' + j.warning + ' — refresh; if balances look off, screenshot for Claude.'); } setEditMatchAmt({}); onReload(); load(); })
      .catch(function (e) { console.error('[update-match]', e); toast.error('Update failed: ' + ((e && e.message) || 'unknown error') + (/pushed to Wave/.test((e && e.message) || '') ? '' : ' — screenshot for Claude.')); load(); })
      .finally(function () { setBusy(false); });
  }

  function addSplitRow() { setSplitRows(splitRows.concat([{ amount: '', category: '', customer_id: '', invoice_id: '', notes: '' }])); }
  function updSplitRow(i, k, v) { var c = splitRows.slice(); c[i] = Object.assign({}, c[i]); c[i][k] = v; setSplitRows(c); }
  function rmSplitRow(i) { var c = splitRows.slice(); c.splice(i, 1); setSplitRows(c); }
  function saveSplits() {
    var t = sel; if (!t || !mayMatch) return;
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    if (isReviewDuplicate(t)) { toast.error('This row is a duplicate in Bank Review. Work from the original transaction row.'); return; }
    // Money-in only for invoice-linked splits: an outgoing transfer cannot pay a customer invoice.
    if (t.direction === 'out') {
      var hasInvoiceLine = splitRows.some(function (r) { return r.invoice_id; });
      if (hasInvoiceLine) { toast.error('This is an OUTGOING transaction. Split lines cannot be linked to a customer invoice on money-out.'); return; }
    }
    var txnAmt = Number(t.amount_abs || Math.abs(Number(t.amount)));
    var v = validateSplit(txnAmt, splitRows.map(function (r) { return { split_amount: r.amount }; }));
    if (!v.valid) { toast.error('Splits must be > 0 and not exceed ' + fmt(txnAmt) + ' (allocated ' + fmt(v.allocated) + ').'); return; }
    // v55.83-JC — ACCOUNTING INTEGRITY: a split must consume the WHOLE transaction. Marking a txn
    // reviewed with money left over is the hole Codex flagged. The remainder must be an explicit line
    // (another invoice/category, an unapplied/credit line, or an explicit Uncategorized / Needs review).
    if (!v.fullyAllocated) { toast.error(fmt(v.remaining) + ' remains unallocated. Add another line, park it as unapplied, or mark the remainder Uncategorized / Needs review — a split must cover the full ' + fmt(txnAmt) + '.'); return; }
    // v55.83-HE (Codex QA) — block the save if a split line picked a Wave category that no longer
    // resolves, so we never persist a raw "wave:<uuid>" token as the category.
    var badWave = splitRows.some(function (r) {
      if (!(r.category && r.category.indexOf('wave:') === 0)) { return false; }
      var _id = r.category.slice(5);
      return !waveCategories.some(function (c) { return c.wave_account_id === _id; });
    });
    if (badWave) { toast.error('A split line has an unrecognized Wave category — re-pick it and try again.'); return; }
    setBusy(true);
    // v55.83-JJ — the WRITE now goes through the service-role route (RLS-proof). Resolve each line's
    // Wave category client-side (so the server gets a real wave_account_id, not a "wave:<uuid>" token),
    // then POST the resolved rows. The server inserts splits + invoice match/payment/recompute and only
    // marks the txn reviewed when it is fully allocated. (Was a browser dbInsert/dbUpdate chain.)
    var outRows = splitRows.map(function (r) {
      var row = { amount: roundMoney(Number(r.amount)), category: r.category || null, customer_id: r.customer_id || null, invoice_id: r.invoice_id || null, notes: r.notes || null };
      if (r.category && r.category.indexOf('wave:') === 0) {
        var _wid = r.category.slice(5); var _cat = null; var _ci;
        for (_ci = 0; _ci < waveCategories.length; _ci++) { if (waveCategories[_ci].wave_account_id === _wid) { _cat = waveCategories[_ci]; break; } }
        if (_cat) { row.category = _cat.wave_account_name; row.wave_account_id = _cat.wave_account_id; row.wave_account_name = _cat.wave_account_name; }
      }
      return row;
    });
    bankWrite('save_splits', {
      txn: { id: t.id, business_id: t.business_id, wave_business_id: t.wave_business_id, amount_abs: t.amount_abs, amount: t.amount, posted_date: t.posted_date, date: t.date, direction: t.direction, classification: t.classification, review_status: t.review_status },
      rows: outRows,
      wave_business_id: t.wave_business_id || getActiveWaveBusiness() || null,
      accounting_customer_id: t.accounting_customer_id || null
    })
      .then(function () { toast.success('Split saved (' + splitRows.length + ' lines)'); setSplitMode(false); setSplitRows([]); onReload(); load(); })
      .catch(function (e) { console.error('[save] Split failed: ', e); toast.error('Split failed: ' + ((e && e.message) || 'unknown error') + ' — screenshot for Claude.'); })
      .finally(function () { setBusy(false); });
  }

  function applyToInvoice() {
    var t = sel; if (!t) return;
    if (!mayMatch) { toast.error('You do not have Payments: Match permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    if (isReviewDuplicate(t)) { toast.error('This row is a duplicate in Bank Review. Work from the original transaction row.'); return; }
    // Money-in only: a customer invoice payment must come from an INCOMING deposit. Outgoing
    // transfers (direction 'out') are money leaving and must never be matched to a customer
    // invoice — that is what produced the bogus duplicate $250 rows.
    if (t.direction === 'out') { toast.error('This is an OUTGOING transaction (money out). Only incoming deposits can be matched to a customer invoice.'); return; }
    var inv = acctInvoices.find(function (i) { return i.id === mInvoiceId; });
    if (!inv) { toast.error('Pick an invoice.'); return; }
    // Guardrail: never match across Wave businesses (silo). Routed through the shared
    // wave-silo guard so match + future push enforcement use ONE source of truth.
    var activeBiz = getActiveWaveBusiness();
    var siloCheck = assertMatchSameSilo({ activeBusinessId: activeBiz, bankTxn: t, invoice: inv, customer: null, labelFor: bizLabel });
    if (!siloCheck.ok) { toast.error(siloCheck.message); return; }
    if (t.business_id && inv.business_id && t.business_id !== inv.business_id) { toast.error('That invoice belongs to another business.'); return; }
    var apply = roundMoney(Number(mAmount));
    if (!(apply > 0)) { toast.error('Enter an amount greater than zero.'); return; }
    // v55.83-IM (QA fix) — a single deposit may legitimately pay MULTIPLE invoices (split), but the
    // cumulative amount posted from it must never exceed the deposit, or we over-post cash. Guard
    // against over-application using the already-posted (non-void) payment rows for this txn.
    var depositAmt = roundMoney(Number(t.amount_abs != null ? t.amount_abs : (t.amount || 0)));
    var alreadyApplied = 0;
    (paysByTxn[t.id] || []).forEach(function (p) { if (!isPaymentVoid(p)) { alreadyApplied += Number(p.amount) || 0; } });
    if (depositAmt > 0 && roundMoney(alreadyApplied + apply) > depositAmt + 0.01) {
      toast.error('Cannot apply ' + fmt(apply) + ' — this transaction is ' + fmt(depositAmt) + ' and ' + fmt(alreadyApplied) + ' is already applied. Remaining to apply: ' + fmt(roundMoney(depositAmt - alreadyApplied)) + '.');
      return;
    }
    setBusy(true);
    var siloId = activeBiz || (inv && inv.wave_business_id) || t.wave_business_id || null; // v55.83-DZ
    var custForWave = acctCustomers.find(function (cc) { return cc.id === inv.accounting_customer_id; });
    // v55.83-IP — the ENTIRE match (match row + payment row + recompute + overpayment credit +
    // bank-txn stamp) is now done atomically server-side with the service-role key (bypasses RLS,
    // which was silently dropping these writes). One call, all-or-nothing, anti-double-count enforced.
    bankWrite('match_invoice', {
      txn: { id: t.id, business_id: t.business_id, wave_business_id: t.wave_business_id, amount_abs: t.amount_abs, amount: t.amount, posted_date: t.posted_date, date: t.date, classification: t.classification, accounting_customer_id: t.accounting_customer_id, review_status: t.review_status },
      invoice: { id: inv.id, business_id: inv.business_id, wave_business_id: inv.wave_business_id, total_amount: invoiceTotal(inv), wave_imported_paid: inv.wave_imported_paid, accounting_customer_id: inv.accounting_customer_id, invoice_number: inv.invoice_number, wave_invoice_id: inv.wave_invoice_id },
      amount: apply,
      wave_business_id: siloId,
      wave_customer_id: custForWave && custForWave.wave_customer_id ? custForWave.wave_customer_id : null,
      match_customer_id: mCustomerId || null,
      credit_customer_id: mCustomerId || inv.accounting_customer_id || null,
      notes: mNotes || null
    })
      .then(function (j) {
        // v55.83-JC — be truthful about the bank transaction, not just the invoice. If the deposit
        // is not fully allocated, say what's left and that it must be handled before the txn is done.
        var rem = Number(j.deposit_remaining || 0);
        if (j.fully_allocated === false && rem > 0.01) {
          toast.success('Applied ' + fmt(j.applied) + ' to the invoice. ' + fmt(rem) + ' of this deposit is still unallocated — apply it to another invoice, split it, park it as unapplied, or mark it Uncategorized / Needs review. The transaction stays open until then.');
        } else {
          toast.success('Matched ' + fmt(j.applied) + (j.type === 'partial' ? ' (partial)' : '') + (j.overpayment > 0 ? ' · ' + fmt(j.overpayment) + ' to customer credit' : ''));
        }
        onReload(); load();
      })
      .catch(function (e) { console.error('[save] Match failed: ', e); toast.error('Match failed: ' + ((e && e.message) || 'unknown error') + ' — screenshot this for Claude.'); })
      .finally(function () { setBusy(false); });
  }
  // 3 Dec 2026 (Max: "apply an overpayment as a credit to the customer directly from the payment without having to
  // uncategorize it") — what on this deposit can still become a customer credit: the unallocated remainder plus OPEN parked
  // (unapplied) rows with no customer or the chosen customer. Mirrors bank-write remainder_to_credit, which re-checks it all.
  function creditInfo(t) {
    var al = txnAllocation(t);
    var pk = parkedByTxn[t.id] || { unapplied: [], credits: [] };
    var ms = matchesByTxn[t.id] || [];
    var defCust = '';
    if (ms.length) { var mi = acctInvoices.find(function (i) { return i.id === ms[0].invoice_id; }); if (mi && mi.accounting_customer_id) { defCust = mi.accounting_customer_id; } }
    if (!defCust && t.accounting_customer_id) { defCust = t.accounting_customer_id; }
    var cust = (creditDraft.id === t.id) ? creditDraft.cust : defCust;
    var parkedAll = 0, parkedNoName = 0, parkedUsable = 0, credits = 0;
    var recipient = acctCustomers.find(function (c) { return c.id === cust; });
    var businessId = t.business_id || (recipient && recipient.business_id);
    var waveId = t.wave_business_id || (recipient && recipient.wave_business_id);
    pk.unapplied.forEach(function (u) {
      var amount = Number(u.amount) || 0;
      parkedAll += amount;
      if ((u.business_id && u.business_id !== businessId) || (u.wave_business_id && u.wave_business_id !== waveId)) return;
      if (!u.accounting_customer_id && !u.customer_id) { parkedNoName += amount; parkedUsable += amount; }
      else if (cust && u.accounting_customer_id === cust) { parkedUsable += amount; }
    });
    pk.credits.forEach(function (c) { credits += Number(c.amount) || 0; });
    var free = Math.max(0, roundMoney(al.remaining));
    return { alloc: al, cust: cust, parkedAll: roundMoney(parkedAll), parkedNoName: roundMoney(parkedNoName), credits: roundMoney(credits), free: free, available: roundMoney(free + parkedUsable) };
  }
  function giveCredit() {
    var t = sel; if (!t || !mayMatch) { toast.error('You do not have Payments: Match permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    if (isReviewDuplicate(t)) { toast.error('This row is a duplicate in Bank Review. Work from the original transaction row.'); return; }
    if (t.direction === 'out') { toast.error('This is money OUT — a customer credit can only come from a deposit.'); return; }
    var ci = creditInfo(t);
    if (!ci.alloc.hasPiecewise) { toast.error('Match this deposit to an invoice or park it first — a deposit categorized as one whole has nothing left over.'); return; }
    if (!ci.cust) { toast.error('Pick the customer who gets the credit.'); return; }
    var amountText = String(creditDraft.id === t.id && creditDraft.amt != null ? creditDraft.amt : ci.available).trim();
    if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(amountText)) { toast.error('Enter a dollar amount with up to two decimal places.'); return; }
    var amt = Number(amountText);
    if (!(amt > 0)) { toast.error('Enter an amount greater than zero.'); return; }
    if (amt > ci.available || ci.alloc.remaining < 0) { toast.error('Check the exact cents available on this deposit.'); return; }
    var cu = acctCustomers.find(function (c) { return c.id === ci.cust; });
    var cuName = (cu && (cu.company_name || cu.contact_name)) || 'this customer';
    if (!window.confirm('Give ' + fmt(amt) + ' of this deposit to ' + cuName + ' as a customer credit?\n\nThe invoice match on this deposit stays exactly as it is — nothing is unmatched or uncategorized. ' + (ci.parkedNoName > 0 ? 'The unallocated part is used first, then money parked without a customer. ' : '') + 'The credit is kept in the Hub (nothing is sent to Wave).')) { return; }
    try {
      var intent = beginCredit(window.localStorage, userProfile.id, t.id, ci.cust, amt);
      if (intent.customer_id !== ci.cust || intent.amount !== amt) {
        toast.info('Another credit request was saved for this deposit. Check its outcome first.');
        setCreditDraft({ id: null, cust: '', amt: null });
        return;
      }
      sendCreditIntent(intent, false);
    } catch (_) { toast.error('The request could not be retained on this device. Check browser storage and try again.'); }
  }

  function clearCreditRequest(intent) {
    try { finishCredit(window.localStorage, userProfile.id, intent); return ''; }
    catch (_) { return ' This browser could not clear the saved request. Check it again when storage is available.'; }
  }

  function sendCreditIntent(intent, checkOnly) {
    setBusy(true);
    bankWrite('remainder_to_credit', Object.assign({}, intent, { check_only: checkOnly }))
      .then(function (result) {
        if (!result.recorded) {
          toast.info('No completed credit was found for this request. Retry the saved request to submit it again safely.');
          return;
        }
        var cleanupNote = clearCreditRequest(intent);
        toast.success(fmt(result.amount) + ' was recorded as a customer credit.' +
          (result.leftover_parked > 0 ? ' ' + fmt(result.leftover_parked) + ' remains parked.' : '') + cleanupNote);
        setCreditDraft({ id: null, cust: '', amt: null });
        // Refreshing the dashboard is independent of the committed credit result.
        Promise.resolve().then(onReload).catch(function () { toast.info(fmt(result.amount) + ' credit recorded. Refresh the dashboard to see the updated balances.'); });
        load();
      }, function (e) {
        if (!checkOnly && e.outcome === 'rejected') {
          toast.error(e.message + clearCreditRequest(intent));
        } else {
          toast.error('Credit outcome unconfirmed. Check the saved request. ' + (e.message || ''));
        }
        load();
      }).finally(function () { setBusy(false); });
  }
  // 4 Dec 2026 (Max: "place overpayments on invoices and keep track of the over or under payments by customers") — an open
  // credit on this deposit goes on another invoice of the same customer as a NEW payment from this same deposit (bank-write
  // apply_credit, add-only). Undo voids only what the apply made and opens the credit again (unapply_credit).
  function putCreditOnInvoice(cr) {
    var t = sel; if (!t || !mayMatch) { toast.error('You do not have Payments: Match permission.'); return; }
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    var invId = creditPut.id === cr.id ? creditPut.inv : '';
    if (!invId) { toast.error('Pick the invoice to put the credit on.'); return; }
    var inv = acctInvoices.find(function (i) { return i.id === invId; });
    var amt = creditPut.id === cr.id && creditPut.amt !== '' ? roundMoney(Number(creditPut.amt)) : null;
    if (amt !== null && !(amt > 0)) { toast.error('Enter an amount greater than zero, or leave it empty for the most it can take.'); return; }
    if (!window.confirm('Put ' + (amt !== null ? fmt(amt) : 'as much as fits (up to ' + fmt(cr.amount) + ')') + ' of this customer credit on invoice ' + ((inv && inv.invoice_number) || '') + '?\n\nIt becomes a payment from this same deposit. ' + (isHubPreload(inv) ? 'This payment stays in the Hub.' : 'Only eligible payments can be pushed to Wave.') + ' Nothing already recorded is changed.')) { return; }
    setBusy(true);
    bankWrite('apply_credit', { credit_id: cr.id, invoice_id: invId, amount: amt })
      .then(function (j) { toast.success('Put ' + fmt(j.applied) + ' on invoice ' + (j.invoice_number || '') + (j.credit_left ? ' · ' + fmt(j.credit_left) + ' of the credit is still open' : '') + '.'); if (j.warning) { toast.error(j.warning); } setCreditPut({ id: null, inv: '', amt: '' }); onReload(); load(); })
      .catch(function (e) { console.error('[apply-credit]', e); toast.error('Not saved: ' + ((e && e.message) || 'unknown error')); load(); })
      .finally(function () { setBusy(false); });
  }
  function undoCreditPayment(p) {
    if (!mayMatch) { toast.error('You do not have Payments: Match permission.'); return; }
    var inv = acctInvoices.find(function (i) { return i.id === p.accounting_invoice_id; });
    if (!window.confirm('Undo: take ' + fmt(p.amount) + ' back off invoice ' + ((inv && inv.invoice_number) || '') + ' and make it an open customer credit again?')) { return; }
    setBusy(true);
    bankWrite('unapply_credit', { payment_id: p.id })
      .then(function (j) { toast.success('Undone — ' + fmt(j.undone) + ' is an open credit again.'); if (j.warning) { toast.error(j.warning); } onReload(); load(); })
      .catch(function (e) { console.error('[unapply-credit]', e); toast.error('Not undone: ' + ((e && e.message) || 'unknown error')); load(); })
      .finally(function () { setBusy(false); });
  }
  function createUnapplied() {
    var t = sel; if (!t || !mayMatch) return;
    if (isLocked(t)) { toast.error('Approved — reopen first.'); return; }
    if (isReviewDuplicate(t)) { toast.error('This row is a duplicate in Bank Review. Work from the original transaction row.'); return; }
    var amt = roundMoney(Number(mAmount));
    if (!(amt > 0)) { toast.error('Enter an amount.'); return; }
    // v55.83-JC — money conservation: parking part of a deposit only finishes the transaction if the
    // park (plus anything already allocated) covers the whole deposit. Otherwise leave it unreviewed
    // so the remainder is still surfaced — don't silently mark a partially-parked deposit reviewed.
    var allocU = txnAllocation(t);
    var afterPark = roundMoney(allocU.allocated + amt);
    var parkRemaining = roundMoney(allocU.total - afterPark);
    var parkComplete = !(allocU.total > 0) || parkRemaining <= 0.01;
    setBusy(true);
    // v55.83-JJ — the WRITE now goes through the service-role route (RLS-proof). The server inserts the
    // unapplied deposit and only marks the txn reviewed when the park completes the allocation. (Was a
    // browser dbInsert + patchTxn chain that could silently 0-row under RLS.)
    bankWrite('create_unapplied', {
      txn: { id: t.id, business_id: t.business_id, wave_business_id: t.wave_business_id, classification: t.classification, review_status: t.review_status },
      amount: amt,
      customer_id: mCustomerId || null,
      wave_business_id: t.wave_business_id || getActiveWaveBusiness() || null,
      notes: mNotes || null
    })
      .then(function () { toast.success(parkComplete ? 'Unapplied deposit created — awaiting allocation' : ('Unapplied deposit of ' + fmt(amt) + ' created. ' + fmt(parkRemaining) + ' of this deposit is still unallocated — the transaction stays open until every dollar is handled.')); onReload(); load(); })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Could not park the deposit: ' + ((e && e.message) || 'unknown error') + ' — screenshot for Claude.'); })
      .finally(function () { setBusy(false); });
  }

  if (!canViewBank(isSuperAdmin, modulePerms)) {
    return (
      <div className="p-6">
        <RestrictedNotice title="Bank review restricted" message="Viewing bank transactions requires the Bank: View permission." />
      </div>
    );
  }
  if (loading) return <div className="p-6 text-slate-300">Loading bank transactions…</div>;

  // v55.83-BX (Part 7) — find the selected customer so Wave-imported invoices that
  // link by wave_customer_id (not accounting_customer_id) still appear. Never offer
  // void/cancelled/archived/deleted invoices to match against.
  var selectedCust = null; acctCustomers.forEach(function (c) { if (c.id === mCustomerId) selectedCust = c; });
  var invForCustomer = acctInvoices.filter(function (i) {
    if (sel && sel.business_id && i.business_id && sel.business_id !== i.business_id) return false; // guardrail
    var rs = i.record_status;
    if (rs === 'void' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') return false;
    if (!mCustomerId) return true;
    if (i.accounting_customer_id === mCustomerId) return true;
    if (selectedCust && selectedCust.wave_customer_id && i.wave_customer_id && i.wave_customer_id === selectedCust.wave_customer_id) return true;
    return false;
  }).sort(function (a, b) {
    // balance-first so open invoices surface above fully-paid ones
    var ba = invoiceTotal(a) - (Number(a.amount_paid) || 0); var bb = invoiceTotal(b) - (Number(b.amount_paid) || 0);
    return bb - ba;
  });

  return (
    <div className="p-4 text-slate-100">
      <div className="flex items-center justify-between mb-3">
        <div className="text-lg font-extrabold">🏦 Bank Review &amp; Matching</div>
        <button onClick={load} className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 rounded font-bold border border-slate-700">↻ Refresh</button>
      </div>

      {(function () {
        var activeBiz = getActiveWaveBusiness();
        var entry = registry.find(function (r) { return r.wave_business_id === activeBiz; });
        return (
          <SiloBanner
            registered={!!entry}
            isTest={!!(entry && entry.is_production === false)}
            canWrite={!!(entry && entry.writes_enabled === true)}
            label={entry ? (entry.label || activeBiz) : (activeBiz || 'No business selected')}
          />
        );
      })()}

      {fromPay && (function () {
        var its = txns.filter(function (x) { return x.id === deepId; })[0] || null; var kept = parkedByTxn[deepId] || {};
        return <BankLineDivision from={fromPay} line={its} account={its ? acctLabel(its) : ''} pays={paysByTxn[deepId] || []} alloc={its ? txnAllocation(its) : null} parked={kept.unapplied} credits={kept.credits}
          invoices={acctInvoices} customers={acctCustomers} seeAmounts={seeAmounts} />;
      })()}

      {/* Filters */}
      <div className="flex flex-wrap gap-2 mb-3 text-xs">
        <select value={fStatus} onChange={function (e) { setFStatus(e.target.value); }} className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100">
          <option value="all">All statuses</option>
          {REVIEW_STATUSES.map(function (s) { return <option key={s} value={s}>{labelize(s)}</option>; })}
        </select>
        <select value={fDirection} onChange={function (e) { setFDirection(e.target.value); }} className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100">
          <option value="all">In &amp; Out</option><option value="in">Money In</option><option value="out">Money Out</option>
        </select>
        <select value={fAccount} onChange={function (e) { setFAccount(e.target.value); }} className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100">
          <option value="all">All accounts</option>
          {accounts.map(function (a) { return <option key={a.id} value={a.id}>{a.label}</option>; })}
        </select>
        <input type="date" value={fFrom} onChange={function (e) { setFFrom(e.target.value); }} className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100" />
        <input type="date" value={fTo} onChange={function (e) { setFTo(e.target.value); }} className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100" />
        <input placeholder="Search name / amount / class" value={search} onChange={function (e) { setSearch(e.target.value); }} className="bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 flex-1 min-w-[160px]" />
        <label className="flex items-center gap-1 text-amber-300"><input type="checkbox" checked={fUnsupported} onChange={function (e) { setFUnsupported(e.target.checked); }} /> Unsupported only</label>
      </div>

      {(function () {
        var inSilo = txns.length;
        var showing = filtered.length;
        var hidden = inSilo - showing;
        var acctName = fAccount === 'all' ? 'All accounts' : (function () { var a = accounts.find(function (x) { return x.id === fAccount; }); return a ? a.label : fAccount; })();
        var unassignedNote = txns.some(function (t) { return !t.wave_business_id; });
        // v55.83-JE — data-freshness: newest loaded posted date + the active visibility window.
        var newestLoaded = null;
        txns.forEach(function (t) { var d = (t.posted_date || t.date || '').substring(0, 10); if (d && (!newestLoaded || d > newestLoaded)) { newestLoaded = d; } });
        var winLabel = isSuperAdmin ? 'All history (super-admin)' : labelForWindow(visCfg.window, visCfg.customDays);
        return (
          <div className="mb-3 rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-xs text-slate-100 flex flex-wrap gap-x-4 gap-y-1">
            <span>Silo transactions: <b className="text-white">{inSilo}</b></span>
            <span>Account: <b className="text-white">{acctName}</b></span>
            <span>Status filter: <b className="text-white">{fStatus === 'all' ? 'All' : fStatus}</b></span>
            <span>Showing: <b className="text-white">{showing}</b></span>
            {/* v55.83-ZD rev3 — the same words for everyone without P&L access, whether or not payroll lines exist */}
            {payrollGuard && !isSuperAdmin && modulePerms['pnl.view'] !== true ? <span className="text-amber-200">Excluding payroll bank lines (shown to the super admin and people with P&amp;L access)</span> : null}
            <span>Newest loaded: <b className="text-white">{newestLoaded || '—'}</b></span>
            <span title="How far back history is shown. A super admin can change this in Settings → Accounting visibility.">Visibility: <b className={visFloor ? 'text-sky-300' : 'text-white'}>{winLabel}</b>{visFloor ? <span className="text-slate-400"> (from {visFloor})</span> : null}</span>
            {hidden > 0 && <span className="text-amber-300">Hidden by filters: <b>{hidden}</b>{fAccount !== 'all' ? ' (mostly other accounts — pick All accounts to see them)' : ''}</span>}
            {duplicateReview.hiddenCount > 0 && <span className="text-rose-200 font-bold">Duplicate extras hidden: <b>{duplicateReview.hiddenCount}</b>{mayMatch ? <button onClick={markHiddenDuplicates} disabled={busy} className="ml-2 px-2 py-0.5 bg-rose-700 hover:bg-rose-600 text-white rounded text-[10px] disabled:opacity-50">Mark duplicate extras</button> : null}</span>}
            {duplicateReview.alreadyMarked > 0 && <span className="text-slate-400">Already marked duplicate: <b>{duplicateReview.alreadyMarked}</b></span>}
            {duplicateReview.conflicted > 0 && <span className="text-amber-300 font-bold" title="These duplicate-looking rows have matches, payments, splits, notes, categories, or reviewed status, so Bank Review keeps them visible for manual accounting review.">Protected duplicate conflicts: <b>{duplicateReview.conflicted}</b></span>}
            {accounts.length > 1 && fAccount === 'all' && <span className="text-slate-400">{accounts.length} accounts in this silo</span>}
            {unassignedNote && <span className="text-amber-300 font-bold">⚠ Some bank transactions are unassigned — assign them on the Bank tab before matching.</span>}
          </div>
        );
      })()}

      <div className="grid" style={{ gridTemplateColumns: sel ? '1fr 420px' : '1fr', gap: '12px' }}>
        {/* List */}
        <div className="border border-slate-700 rounded overflow-hidden">
          <div className="bg-slate-800/70 text-[11px] font-extrabold grid" style={{ gridTemplateColumns: '90px 70px 1fr 110px 120px 110px' }}>
            <div className="px-2 py-1.5">Date</div><div className="px-2 py-1.5">Dir</div><div className="px-2 py-1.5">Description</div>
            <div className="px-2 py-1.5 text-right">Amount</div><div className="px-2 py-1.5">Hub category</div><div className="px-2 py-1.5">Status / Wave</div>
          </div>
          <div ref={listRef} style={{ maxHeight: '60vh', overflow: 'auto' }}>
            {filtered.length === 0 ? <div className="p-4 text-slate-400 italic text-sm">No transactions match these filters.</div> :
              filtered.map(function (t) {
                var matched = matchesByTxn[t.id] && matchesByTxn[t.id].length > 0;
                var inferredDup = duplicateReview.hidden[t.id] && (t.review_status || 'unreviewed') !== 'duplicate';
                var statementDay = statementMatchDate(t);
                var sourceNote = t.channel === 'statement_import' ? 'Statement import'
                  : statementDay && statementDay !== (t.posted_date || t.date) ? 'Bank feed · Eastern date ' + statementDay : '';
                return (
                  <div key={t.id} data-bank-line={t.id} onClick={function () { openTxn(t); }}
                       className={'grid items-center border-t border-slate-800 cursor-pointer hover:bg-slate-800/50 ' + (sel && sel.id === t.id ? 'bg-slate-800/70 ' : '') + (t.review_status === 'approved' ? 'opacity-80' : '')}
                       style={{ gridTemplateColumns: '90px 70px 1fr 110px 120px 110px', outline: fromPay && t.id === deepId ? '2px solid #fde047' : undefined, outlineOffset: -2 }}>
                    <div className="px-2 py-1.5 text-[11px] font-mono text-slate-300">{(t.posted_date || t.date || '').toString().substring(0, 10) || <span className="text-orange-300">pending</span>}
                      {sourceNote && <div className="font-sans text-[10px] text-sky-200">{sourceNote}</div>}
                      {seeAmounts && pairHints.has(t.id) && <div className="font-sans text-[10px] text-amber-200">Possible copy of {pairHints.get(t.id)}</div>}
                    </div>
                    <div className="px-2 py-1.5 text-[11px] font-bold">{t.direction === 'in' ? <span className="text-emerald-300">IN</span> : <span className="text-rose-300">OUT</span>}</div>
                    <div className="px-2 py-2 text-xs text-slate-100 whitespace-normal break-words leading-snug" title={t.name || ''}>{t.name}{t.pending === true ? <span className="ml-1 text-[10px] font-bold rounded px-1" title="A pending line never counts in any total, match or rule. It is replaced automatically when the final line arrives." style={{ background: isStalePending(t) ? '#92400e' : '#334155', color: '#f8fafc' }}>{pendingLabel(t)}</span> : null}{t.unsupported_account ? <span className="ml-1 text-[10px] bg-amber-500/20 text-amber-200 border border-amber-500/40 rounded px-1">⚠ credit/loan</span> : null}{!t.posted_date ? <span className="ml-1 text-[10px] bg-orange-500/20 text-orange-200 rounded px-1">pending</span> : null}{matched ? <span className="ml-1 text-[10px] bg-indigo-500/20 text-indigo-200 rounded px-1">matched</span> : null}{inferredDup ? <span className="ml-1 text-[10px] bg-rose-500/20 text-rose-100 border border-rose-500/40 rounded px-1">inferred duplicate</span> : null}</div>
                    <div className="px-2 py-1.5 text-right text-xs font-mono font-bold text-slate-100">{seeAmounts ? fmt(t.amount_abs || Math.abs(Number(t.amount))) : maskAmount(null, false)}</div>
                    <div className="px-2 py-1.5 text-[11px] text-slate-300">{
                      t.wave_business_id === US_WAVE_BUSINESS_ID
                        ? (t.classification ? ktcCatLabel(t.classification) : <span className="text-slate-500 italic">Uncategorized</span>)
                        : (t.company_category ? labelize(t.company_category) : t.classification ? labelize(t.classification) : <span className="text-slate-500 italic">Uncategorized</span>)
                    }</div>
                    <div className="px-2 py-1.5">
                      <span className={'text-[10px] px-1.5 py-0.5 rounded font-bold ' + (t.review_status === 'approved' ? 'bg-blue-700 text-white' : t.review_status === 'reviewed' ? 'bg-emerald-700 text-white' : t.review_status === 'ignored' || t.review_status === 'duplicate' ? 'bg-slate-600 text-white' : t.review_status === 'needs_clarification' ? 'bg-amber-600 text-white' : 'bg-slate-700 text-slate-200')}>{labelize(t.review_status || 'unreviewed')}</span>
                      {/* v55.83-GR/LF — Wave sync status is SEPARATE from Hub review. "Approved" never means
                          "synced to Wave". The mirror badge is split-aware: a deposit MATCHED to an invoice
                          syncs as an invoice PAYMENT (show INV# + status); an unmatched categorized txn syncs
                          as a money transaction; a category that came FROM Wave shows "⇐ from Wave". */}
                      {(function () {
                        var rows = syncRowsForDeposit(t);
                        if (rows.length) {
                          return rows.map(function (row) {
                            var inv = row.invoice;
                            var invTxt = inv ? ('INV ' + (inv.invoice_number || inv.id) + (inv.payment_status ? (' · ' + inv.payment_status) : '')) : 'invoice';
                            var pcls = row.label === 'Synced to Wave' ? 'bg-emerald-800 text-emerald-100'
                              : row.label === 'Pending Wave sync' ? 'bg-violet-700 text-white' : 'bg-slate-700 text-slate-100';
                            return <span key={row.id || 'unknown'} className={'block mt-1 text-[9px] px-1.5 py-0.5 rounded font-bold w-fit ' + pcls}>{row.label + ' · ' + invTxt}</span>;
                          });
                        }
                        var cs = t.category_status;
                        // v55.83-LG (Codex) — "from Wave" means the category was MIRRORED IN (CSV/import),
                        // NOT a Hub-picked Wave chart account (Hub selection also writes category_source
                        // 'wave'). Only wave_csv / wave_import are inbound; everything else is Hub-side.
                        var fromWave = (t.category_source === 'wave_csv' || t.category_source === 'wave_import');
                        var wlabel = (fromWave && cs === 'synced') ? '⇐ from Wave' : cs === 'pending_wave_sync' ? '⧖ Wave: pending' : cs === 'synced' ? '✓ Wave: synced' : (cs === 'sync_failed' || cs === 'failed') ? '✕ Wave: failed' : cs === 'local_only' ? 'Hub only' : (t.wave_account_id ? '⧖ Wave: pending' : 'Wave: not synced');
                        var wcls = cs === 'synced' ? (fromWave ? 'bg-sky-800 text-sky-100' : 'bg-emerald-800 text-emerald-100') : (cs === 'sync_failed' || cs === 'failed') ? 'bg-rose-800 text-rose-100' : cs === 'pending_wave_sync' ? 'bg-violet-700 text-white' : 'bg-slate-700 text-slate-400';
                        return <span className={'block mt-1 text-[9px] px-1.5 py-0.5 rounded font-bold w-fit ' + wcls}>{wlabel}</span>;
                      })()}
                    </div>
                  </div>
                );
              })}
          </div>
          <div className="bg-slate-800/40 text-[10px] text-slate-400 px-2 py-1">{filtered.length} shown{!seeAmounts ? ' · amounts hidden (no See Amounts permission)' : ''}</div>
        </div>

        {/* Detail / match panel */}
        {sel && (
          <div className="border border-slate-700 rounded bg-slate-900/60 p-3 text-sm">
            <div className="flex items-center justify-between mb-2">
              <div className="font-extrabold text-slate-100 truncate">{sel.name}</div>
              {/* v55.83-SO — an obvious way out of the transaction, and back to where the person came from */}
              <div className="flex items-center gap-2 shrink-0">
                {props.onBack && <button onClick={function () { setSel(null); props.onBack(); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #1d4ed8' }}>← Back{props.backLabel ? ' to ' + props.backLabel : ''}</button>}
                <button onClick={function () { setSel(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1' }}>✕ Close</button>
              </div>
            </div>
            {isReviewDuplicate(sel) && <div className="bg-rose-100 text-rose-950 rounded p-2 text-xs font-semibold mb-2">Duplicate bank row. Use the original transaction row for matching, categorizing, review, and approval. This duplicate is kept only for audit.</div>}
            {sel.unsupported_account && <div className="bg-amber-100 text-amber-950 rounded p-2 text-xs font-semibold mb-2">⚠ Credit/loan account — money-in/out direction is NOT auto-verified for these. Review manually before approving.</div>}
            {isLocked(sel) && <div className="bg-blue-100 text-blue-950 rounded p-2 text-xs font-semibold mb-2 flex items-center justify-between"><span>🔒 Approved &amp; locked.</span>{mayReopen ? <button onClick={function () { reopen(sel); }} className="px-2 py-0.5 bg-blue-700 text-white rounded text-[11px] font-bold">Reopen to edit</button> : <span className="text-[11px]">Owner/Accounting only</span>}</div>}

            <div className="bg-white text-slate-900 rounded p-2 mb-2 text-xs font-medium">
              <div className="flex justify-between"><span>Direction</span><span className="font-bold">{sel.direction === 'in' ? 'Money In' : 'Money Out'}</span></div>
              <div className="flex justify-between"><span>Amount</span><span className="font-mono font-bold">{seeAmounts ? fmt(sel.amount_abs || Math.abs(Number(sel.amount))) : '•••••'}</span></div>
              <div className="flex justify-between"><span>Date</span><span>{(sel.posted_date || sel.date || 'pending').toString().substring(0, 10)}</span></div>
              <div className="flex justify-between"><span>Method</span><span>{labelize(sel.channel || 'other')}{sel.check_number ? ' #' + sel.check_number : ''}</span></div>
            </div>

            {/* Classification */}
            <div className="mb-2">
              <div className="text-[11px] text-slate-400 mb-1">Classification</div>
              {sel.wave_business_id === US_WAVE_BUSINESS_ID ? <div className="flex items-center gap-1">
                {/* v55.83-AHI — KTC: the one picker, KTC's one list (the same as KTC transactions and the Tax portal) + the line's history */}
                <CategorySelect cats={ktcCats || []} value={sel.classification || ''} currentLabel={labelize(sel.classification)} disabled={!mayClassify || isLocked(sel) || busy || ktcCats === null}
                  placeholder={ktcCats === null ? 'reading the list…' : '— choose —'} big={true} maxWidth="100%" style={{ width: '100%' }} onPick={function (k) { if (k) { setClassification(sel, k); } }} />
                <CategoryHistory load={function () { return catHubB.history(sel.id); }} labelOf={ktcCatLabel} />
              </div> : <select value={sel.classification || ''} disabled={!mayClassify || isLocked(sel)} onChange={function (e) { setClassification(sel, e.target.value); }} className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs disabled:opacity-50">
                <option value="">— choose —</option>
                {CLASSIFICATIONS.map(function (c) { return <option key={c} value={c}>{labelize(c)}</option>; })}
              </select>}
              {sel.wave_business_id === US_WAVE_BUSINESS_ID && ktcCatsErr && <div className="text-[10px] mt-0.5" style={{ color: '#fcd34d' }}>{ktcCatsErr}</div>}
              {/* v55.83-XU (Max 22 Nov) — take the category off this line, with the same checks as All Transactions */}
              {sel.classification && mayClassify && <button onClick={function () { removeCategory(sel); }} disabled={busy} className="mt-1 px-2 py-1 rounded text-[11px] font-bold disabled:opacity-50" style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #f59e0b' }}>✕ Remove category</button>}
            </div>

            {/* v55.83-FZ — Wave Category (Chart of Accounts). Real Wave accounts, scoped to the
                active silo. Separate from invoice matching: for a customer payment matched to an
                invoice you don't need a category; this is for expenses/transfers/other income. */}
            <div className="mb-2">
              <div className="text-[11px] text-slate-400 mb-1">Wave Category (Chart of Accounts)</div>
              {waveCategories.length > 0 ? (
                <div>
                  {/* v55.83-KY — SEARCHABLE category picker (was a native <select> you had to scroll). Items
                      stay in direction-aware order (expense-first for money-out, income-first for money-in);
                      type is shown so two similarly-named accounts are distinguishable. */}
                  {(!mayClassify || isLocked(sel)) ? (
                    <div className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-300 text-xs">{sel.wave_account_name || '— none —'}{isLocked(sel) ? ' (reopen to change)' : ''}</div>
                  ) : (
                    <Typeahead
                      items={[].concat.apply([], orderedCatGroups(sel.direction).map(function (grp) { return grp.items.map(function (c) { return { id: c.wave_account_id, name: c.wave_account_name, subtype: c.subtype, type: grp.type }; }); }))}
                      value={sel.wave_account_id || ''} allowClear={true} placeholder="Search Wave categories…"
                      getLabel={function (c) { return c.name + (c.subtype ? ' (' + c.subtype + ')' : '') + (c.type ? ' · ' + c.type : ''); }}
                      onPick={function (id) { setWaveCategory(sel, id); }} />
                  )}
                  {sel.wave_account_id && <div className="text-[10px] text-violet-300 mt-0.5">Selected: {sel.wave_account_name}{sel.category_status ? (' · ' + sel.category_status) : ''}</div>}
                  {/* v55.83-LE — always show the true usable total + a refresh, so it's clear the full chart of accounts is loaded (not just the ~10 visible). */}
                  <div className="text-[10px] text-slate-500 mt-0.5">{(catDiag && catDiag.usable != null ? catDiag.usable : waveCategories.length) + ' categories available'}{catDiag && catDiag.hidden_receivable ? (' · ' + catDiag.hidden_receivable + ' system/AP/AR hidden') : ''}{mayClassify ? ' · ' : ''}{mayClassify && <button onMouseDown={function (e) { e.preventDefault(); }} onClick={pullCategories} disabled={catPulling} className="underline hover:text-slate-300 disabled:opacity-50">{catPulling ? 'refreshing…' : 'refresh from Wave'}</button>}</div>
                  {sel.direction === 'in' && <div className="text-[10px] text-slate-500 mt-0.5">Money-in: if this is a customer invoice payment, match it to the invoice below instead of categorizing.</div>}
                </div>
              ) : (
                <div className="text-[10px] text-amber-300 space-y-1">
                  <div className="font-semibold">{
                    catDiag && catDiag.error
                      ? ('Could not load Wave categories: ' + catDiag.error)
                      : (catDiag && catDiag.total > 0 && catDiag.usable === 0
                          ? (catDiag.total + ' Wave accounts loaded, but 0 are usable as categories after hiding ' + (catDiag.hidden_receivable || 0) + ' receivable/system account(s).')
                          : 'No Wave categories loaded for this silo yet.')
                  }</div>
                  {/* v55.83-KF — full live diagnostic + one-click pull, right beside the dropdown (Codex/Max). */}
                  <div className="text-slate-400">Silo: <b className="text-slate-200">{getActiveWaveBusiness() || '(none — pick a specific silo)'}</b> · stored in Hub: total {catDiag ? catDiag.total : 0}, usable {catDiag ? (catDiag.usable != null ? catDiag.usable : 0) : 0}{catDiag && catDiag.hidden_receivable ? (', hidden ' + catDiag.hidden_receivable + ' receivable/system') : ''}.</div>
                  {mayClassify && <button onClick={pullCategories} disabled={catPulling} className="px-2 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded text-[11px] font-bold disabled:opacity-50">{catPulling ? 'Pulling from Wave…' : '⟳ Pull Wave categories now'}</button>}
                  {catPullMsg && <div className="text-slate-100 bg-slate-800 rounded px-2 py-1">{catPullMsg}</div>}
                </div>
              )}
            </div>

            {matchesByTxn[sel.id] && matchesByTxn[sel.id].length > 0 && (
              <div className="bg-indigo-100 text-indigo-950 rounded p-2 text-xs font-semibold mb-2">
                <div className="font-bold mb-1">Matched</div>
                {matchesByTxn[sel.id].map(function (m) {
                  var inv = acctInvoices.find(function (i) { return i.id === m.invoice_id; });
                  var cust = inv ? acctCustomers.find(function (cc) { return cc.id === inv.accounting_customer_id; }) : null;
                  return (
                    <div key={m.id} className="flex items-center justify-between gap-2 flex-wrap mb-1">
                      <span>{cust ? (cust.company_name + ' · ') : ''}Invoice {(inv && (inv.invoice_number || inv.id)) || m.invoice_id} · {fmt(m.matched_amount)}{m.match_type ? (' · ' + labelize(m.match_type)) : ''}</span>
                      {/* v55.83-KD — edit the EXISTING match amount (reverse & re-apply), so the amount field isn't a silent no-op. */}
                      {m.match_type === 'credit_applied' ? <span className="text-[10px] font-bold text-indigo-700">from customer credit — undo it in the credit box below</span> : null}
                      {mayMatch && !isLocked(sel) && m.match_type !== 'credit_applied' && (
                        <span className="flex items-center gap-1">
                          <input value={editMatchAmt[m.id] != null ? editMatchAmt[m.id] : String(m.matched_amount)} onChange={function (e) { var v = e.target.value; setEditMatchAmt(function (p) { var nx = Object.assign({}, p); nx[m.id] = v; return nx; }); }} className="w-20 bg-white border border-indigo-300 rounded px-1 py-0.5 text-indigo-950 text-[11px]" title="Change the matched amount, then click Update" />
                          <button onClick={function () { updateMatchAmount(m); }} disabled={busy} className="px-1.5 py-0.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-[10px] font-bold disabled:opacity-50">Update amount</button>
                        </span>
                      )}
                    </div>
                  );
                })}
                {/* v55.83-KF — how much of the deposit is still unaccounted-for (Max: "warn me if the full amount is not
                    accounted for"). 3 Dec — counts EVERYTHING on the deposit (invoice payments + split lines + parked
                    unapplied money + customer credits), the same math as the review gate; it used to count invoice matches
                    only, so a deposit whose extra was already parked still showed as "unallocated". */}
                {(function () {
                  var ci = creditInfo(sel); var al = ci.alloc;
                  var parts = [];
                  if (ci.parkedAll > 0.005) { parts.push(fmt(ci.parkedAll) + ' parked as unapplied' + (ci.parkedNoName > 0.005 ? (ci.parkedNoName === ci.parkedAll ? ' (no customer)' : (' (' + fmt(ci.parkedNoName) + ' with no customer)')) : '')); }
                  if (ci.credits > 0.005) { parts.push(fmt(ci.credits) + ' customer credit'); }
                  var extra = parts.length ? <div className="text-[10px] mt-0.5">Also on this deposit: {parts.join(' · ')}.</div> : null;
                  if (al.remaining > 0.005) { return <div className="mt-1 px-2 py-1 rounded bg-amber-200 text-amber-950 text-[11px] font-bold">⚠ {fmt(al.remaining)} of this {fmt(al.total)} deposit is still unallocated — give it to the customer as a credit (green box below), apply it to another invoice (split below), park it, or mark the remainder Needs review before approving.{extra}</div>; }
                  if (al.overAllocated) { return <div className="mt-1 px-2 py-1 rounded bg-rose-200 text-rose-950 text-[11px] font-bold">⚠ Over-allocated by {fmt(Math.abs(al.remaining))} — reduce a match amount.{extra}</div>; }
                  return <div className="mt-1 text-[10px] text-emerald-700 font-bold">✓ Fully allocated ({fmt(al.total)}).{extra}</div>;
                })()}
                {/* v55.83-KE — show the REAL current attachment + Wave sync state (Codex). */}
                {(function () {
                  var ps = (paysByTxn[sel.id] || []).filter(function (p) { return !isPaymentVoid(p); });
                  var pushed = ps.some(function (p) { return p.wave_payment_id || p.sync_status === 'synced' || p.sync_status === 'manual_done'; });
                  var st = syncRowsForDeposit(sel).map(function (row) {
                    return (row.invoice ? 'INV ' + (row.invoice.invoice_number || row.invoice.id) + ' · ' : '') + row.label;
                  }).join(' / ');
                  return <div className="text-[10px] mt-0.5">Wave sync: <b>{st}</b>{ps.length ? (' · ' + ps.length + ' payment row(s)') : ''}. {pushed ? 'For payments already in Wave, change them there and re-import.' : '“Update amount” reverses & re-applies; “Unmatch” fully reverses.'}</div>;
                })()}
                {mayMatch && !isLocked(sel) && <button onClick={function () { unmatch(sel); }} disabled={busy} className="mt-1.5 px-2 py-1 bg-rose-700 hover:bg-rose-600 text-white rounded text-[11px] font-bold disabled:opacity-50">Unmatch (reverse)</button>}
                {isLocked(sel) && <div className="text-[10px] mt-1">Reopen the transaction to unmatch.</div>}
              </div>
            )}

            {/* 3 Dec 2026 — give the deposit's extra (unallocated or parked without a customer) to the customer as a credit,
                straight from the payment: the invoice match stays as it is, nothing is unmatched or uncategorized. */}
            {mayMatch && (function () {
              var pending;
              try { pending = pendingCredit(window.localStorage, userProfile.id, sel.id); }
              catch (_) { return <p>Browser storage is unavailable. Check it before moving a deposit to credit.</p>; }
              if (pending) return <div className="border border-amber-500 rounded p-2 mb-2" role="status">
                <p>A previous credit request needs confirmation.</p>
                <p className="text-xs break-all">Request {pending.request_id}</p>
                <button type="button" disabled={busy} onClick={function () { sendCreditIntent(pending, true); }}>Check request</button>
                <button type="button" className="ml-3" disabled={busy} onClick={function () { sendCreditIntent(pending, false); }}>Retry same request</button>
              </div>;
              if (isLocked(sel) || isReviewDuplicate(sel) || sel.direction !== 'in') return null;
              var ci = creditInfo(sel);
              if (!ci.alloc.hasPiecewise || !(ci.available > 0.005)) { return null; } // a deposit categorized as one whole has nothing left over
              var amtVal = (creditDraft.id === sel.id && creditDraft.amt != null) ? creditDraft.amt : String(ci.available);
              return (
                <div className="border border-emerald-500 rounded p-2 mb-2 bg-slate-900">
                  <div className="text-[11px] font-bold text-emerald-300 mb-1">Give the extra to the customer as a credit</div>
                  <div className="text-[10px] text-slate-300 mb-1">{fmt(ci.available)} of this deposit is not on an invoice{ci.parkedNoName > 0.005 ? (' (' + fmt(ci.parkedNoName) + ' of it is parked without a customer)') : ''}. Move it to the customer&apos;s credit — the invoice match stays exactly as it is.</div>
                  <Typeahead items={acctCustomers} value={ci.cust} allowClear={true} placeholder="Customer who gets the credit…"
                    getLabel={function (c) { return (c.company_name || c.contact_name || c.id) + (c.email ? ' · ' + c.email : ''); }}
                    onPick={function (id) { setCreditDraft({ id: sel.id, cust: id || '', amt: creditDraft.id === sel.id ? creditDraft.amt : null }); }} />
                  <div className="flex gap-1">
                    <input value={amtVal} onChange={function (e) { var v = e.target.value; setCreditDraft({ id: sel.id, cust: ci.cust, amt: v }); }} placeholder="Amount" className="flex-1 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs" title="How much of this deposit becomes the customer's credit" />
                    <button onClick={giveCredit} disabled={busy || !ci.cust} className="px-2 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-bold disabled:opacity-50">Move to customer credit</button>
                  </div>
                </div>
              );
            })()}

            {/* 4 Dec 2026 — customer credit(s) on this deposit: put one on another invoice of the same customer; see / undo the ones already put. */}
            {(function () {
              var crs = ((parkedByTxn[sel.id] || {}).credits || []);
              var apps = (paysByTxn[sel.id] || []).filter(function (p) { return p.source === 'customer_credit'; });
              if (!crs.length && !apps.length) { return null; }
              var touched = {}; ((paysByTxn[sel.id] || [])).forEach(function (p) { touched[p.accounting_invoice_id] = true; });
              var canAct = mayMatch && !isLocked(sel);
              return (
                <div className="border border-sky-500 rounded p-2 mb-2 bg-slate-900">
                  <div className="text-[11px] font-bold text-sky-300 mb-1">Customer credit on this deposit</div>
                  {crs.map(function (cr) {
                    var cu = acctCustomers.find(function (c) { return c.id === cr.accounting_customer_id; });
                    var opts = acctInvoices.filter(function (i) { var rs = i.record_status; return i.accounting_customer_id === cr.accounting_customer_id && !touched[i.id] && rs !== 'void' && rs !== 'cancelled' && rs !== 'archived' && rs !== 'deleted' && Number(i.balance_due) > 0.005 && (!i.currency || String(i.currency).toUpperCase() === 'USD'); })
                      .sort(function (a, b) { return String(a.invoice_date || '').localeCompare(String(b.invoice_date || '')); });
                    var mine = creditPut.id === cr.id;
                    return (
                      <div key={cr.id} className="mb-1.5">
                        <div className="text-[11px] text-slate-200"><b className="text-emerald-300">{fmt(cr.amount)}</b> open credit for <b>{(cu && (cu.company_name || cu.contact_name)) || 'the customer'}</b></div>
                        {canAct && (opts.length ? (
                          <div className="flex gap-1 mt-0.5">
                            <select value={mine ? creditPut.inv : ''} onChange={function (e) { setCreditPut({ id: cr.id, inv: e.target.value, amt: '' }); }} className="flex-1 bg-slate-800 border border-slate-600 rounded px-1 py-1 text-slate-100 text-[11px]">
                              <option value="">Put it on invoice… (oldest first)</option>
                              {opts.map(function (i) { return <option key={i.id} value={i.id}>{(i.invoice_number || i.id) + ' · ' + String(i.invoice_date || '').substring(0, 10) + ' · owes ' + fmt(i.balance_due)}</option>; })}
                            </select>
                            <input value={mine ? creditPut.amt : ''} onChange={function (e) { setCreditPut({ id: cr.id, inv: mine ? creditPut.inv : '', amt: e.target.value }); }} placeholder="max" title="Empty = as much as fits" className="w-20 bg-slate-800 border border-slate-600 rounded px-1 py-1 text-slate-100 text-[11px]" />
                            <button onClick={function () { putCreditOnInvoice(cr); }} disabled={busy || !mine || !creditPut.inv} className="px-2 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded text-[11px] font-bold disabled:opacity-50">Put on invoice</button>
                          </div>
                        ) : <div className="text-[10px] text-slate-400">No other unpaid invoice of this customer right now — keep it for the next invoice or return it by wire.</div>)}
                      </div>
                    );
                  })}
                  {apps.map(function (p) {
                    var inv = acctInvoices.find(function (i) { return i.id === p.accounting_invoice_id; });
                    var inWave = !!(p.wave_payment_id || p.sync_status === 'synced' || p.sync_status === 'manual_done' || p.sync_status === 'syncing'); // review R2 — a push in progress may already be in Wave
                    return (
                      <div key={p.id} className="text-[11px] text-slate-300 flex items-center gap-2 flex-wrap">
                        <span>{fmt(p.amount)} of credit put on invoice <b>{(inv && inv.invoice_number) || p.accounting_invoice_id}</b> · {paymentSyncDisplay(p, inv)}</span>
                        {canAct && !inWave && <button onClick={function () { undoCreditPayment(p); }} disabled={busy} className="px-1.5 py-0.5 bg-rose-700 hover:bg-rose-600 text-white rounded text-[10px] font-bold disabled:opacity-50">Undo</button>}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* v55.83-ID — ORPHAN recorded payment: a payment row with no active match. Surfaced so
                it can be reversed instead of being stuck (inline-styled for guaranteed contrast). */}
            {(!matchesByTxn[sel.id] || matchesByTxn[sel.id].length === 0) && paysByTxn[sel.id] && paysByTxn[sel.id].length > 0 && (
              <div style={{ background: '#7f1d1d', color: '#fff', borderRadius: 8, padding: '8px 10px', marginBottom: 8 }}>
                <div style={{ fontWeight: 800, marginBottom: 2 }}>⚠ Recorded payment with no match</div>
                <div style={{ fontSize: 11 }}>This deposit has {paysByTxn[sel.id].length} recorded payment(s) but no active match — likely an import or a match that didn&apos;t complete. Reverse it to restore the invoice balance.</div>
                {mayMatch && !isLocked(sel) && <button onClick={function () { unmatch(sel); }} disabled={busy} className="mt-1.5 px-2 py-1 bg-white text-rose-800 rounded text-[11px] font-bold disabled:opacity-50">Reverse recorded payment</button>}
                {isLocked(sel) && <div style={{ fontSize: 10, marginTop: 4 }}>Reopen the transaction to reverse.</div>}
              </div>
            )}

            {/* Match to invoice */}
            {mayMatch && !isLocked(sel) && (
              <div className="border-t border-slate-700 pt-2 mb-2">
                <div className="text-[11px] font-bold text-slate-200 mb-1">{(matchesByTxn[sel.id] && matchesByTxn[sel.id].length > 0) ? 'Add ANOTHER invoice to this deposit (split)' : 'Match to invoice'}</div>
                {(matchesByTxn[sel.id] && matchesByTxn[sel.id].length > 0) ? <div className="text-[10px] text-amber-300 mb-1">Already matched above. To CHANGE the amount, use “Update amount” on the match. This panel ADDS a second invoice (a split).</div> : null}
                <Typeahead items={acctCustomers} value={mCustomerId} allowClear={true} placeholder="Search accounting customer…"
                  getLabel={function (c) { return (c.company_name || c.contact_name || c.id) + (c.email ? ' · ' + c.email : ''); }}
                  onPick={function (id) { setMCustomerId(id); setMInvoiceId(''); }} />
                <Typeahead items={invForCustomer} value={mInvoiceId} allowClear={true} placeholder="Search invoice…"
                  getLabel={function (i) { return (i.invoice_number || i.id) + ' · ' + (i.currency || 'USD') + ' ' + fmt(invoiceTotal(i)) + (i.wave_status ? ' · ' + i.wave_status : '') + (i.amount_paid ? (' · paid ' + fmt(i.amount_paid)) : ''); }}
                  onPick={function (id) { setMInvoiceId(id); }} />
                <div className="flex gap-1 mb-1">
                  <input value={mAmount} onChange={function (e) { setMAmount(e.target.value); }} placeholder="Amount to apply" className="flex-1 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs" />
                  <button onClick={applyToInvoice} disabled={busy} className="px-2 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-bold disabled:opacity-50">Apply</button>
                </div>
                <button onClick={createUnapplied} disabled={busy} className="w-full px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px] font-bold border border-slate-700">Park as unapplied deposit</button>
                <div className="text-[10px] text-slate-500 mt-1">Partial applies what you enter; an overpayment automatically becomes a customer credit. Money already parked or left over can be given to the customer as a credit from the green box above — no need to unmatch.</div>
              </div>
            )}

            {/* Split across multiple lines */}
            {mayMatch && !isLocked(sel) && (
              <div className="border-t border-slate-700 pt-2 mb-2">
                <div className="flex items-center justify-between mb-1">
                  <div className="text-[11px] font-bold text-slate-200">Split across multiple lines</div>
                  <button onClick={function () { var nx = !splitMode; setSplitMode(nx); if (nx && splitRows.length === 0) addSplitRow(); }} className="text-[11px] text-indigo-300">{splitMode ? 'hide' : 'split…'}</button>
                </div>
                {splitMode && (
                  <div>
                    {splitRows.map(function (r, i) {
                      return (
                        <div key={i} className="border border-slate-700 rounded p-1.5 mb-1 bg-slate-900/50">
                          <div className="flex gap-1 mb-1">
                            <input value={r.amount} onChange={function (e) { updSplitRow(i, 'amount', e.target.value); }} placeholder="Amount" className="w-24 bg-slate-800 border border-slate-600 rounded px-1 py-0.5 text-slate-100 text-[11px]" />
                            <select value={r.category} onChange={function (e) { updSplitRow(i, 'category', e.target.value); }} className="flex-1 bg-slate-800 border border-slate-600 rounded px-1 py-0.5 text-slate-100 text-[11px]">
                              <option value="">category…</option>
                              {waveCategories.length > 0 && <optgroup label="Wave categories">
                                {waveCategories.map(function (c) { return <option key={c.wave_account_id} value={'wave:' + c.wave_account_id}>{c.wave_account_name}{c.subtype ? (' (' + c.subtype + ')') : ''}</option>; })}
                              </optgroup>}
                              <optgroup label="General">
                                {CLASSIFICATIONS.map(function (c) { return <option key={c} value={c}>{labelize(c)}</option>; })}
                              </optgroup>
                            </select>
                            <button onClick={function () { rmSplitRow(i); }} className="text-rose-300 text-[11px] px-1 font-bold">✕</button>
                          </div>
                          <Typeahead items={acctCustomers} value={r.customer_id} allowClear={true} placeholder="accounting customer (optional)"
                            getLabel={function (c) { return (c.company_name || c.contact_name || c.id) + (c.email ? ' · ' + c.email : ''); }}
                            onPick={function (id) { updSplitRow(i, 'customer_id', id); }} />
                          <Typeahead items={acctInvoices.filter(function (iv) { if (sel && sel.business_id && iv.business_id && sel.business_id !== iv.business_id) return false; return !r.customer_id || iv.accounting_customer_id === r.customer_id; })} value={r.invoice_id} allowClear={true} placeholder="invoice (optional)"
                            getLabel={function (iv) { return (iv.invoice_number || iv.id) + ' · ' + fmt(invoiceTotal(iv)); }}
                            onPick={function (id) { updSplitRow(i, 'invoice_id', id); }} />
                          <input value={r.notes} onChange={function (e) { updSplitRow(i, 'notes', e.target.value); }} placeholder="note" className="w-full bg-slate-800 border border-slate-600 rounded px-1 py-0.5 text-slate-100 text-[11px] mt-1" />
                        </div>
                      );
                    })}
                    {(function () {
                      var txnTot = Number(sel.amount_abs || Math.abs(Number(sel.amount)));
                      var allocd = splitRows.reduce(function (a, r) { return a + (Number(r.amount) || 0); }, 0);
                      var rem = roundMoney(txnTot - allocd);
                      return (
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <div className="flex gap-2">
                            <button onClick={addSplitRow} className="text-indigo-300 font-bold">+ add line</button>
                            {/* v55.83-JC — explicit residual action (Codex): never auto-guess Uncategorized; the user adds it on purpose. Hub-only — no Wave category push. */}
                            {rem > 0.01 && <button onClick={function () { setSplitRows(splitRows.concat([{ amount: String(rem), category: 'needs_clarification', customer_id: '', invoice_id: '', notes: 'Uncategorized / Needs review (Hub-only — not pushed to Wave)' }])); }} className="text-amber-300 font-bold" title="Add the unallocated remainder as an explicit Uncategorized / Needs review line. Hub-only — it will not create a Wave category transaction.">+ remainder ({fmt(rem)}) as Needs review</button>}
                          </div>
                          <span className={rem > 0.01 ? 'text-amber-300 font-bold' : (rem < -0.01 ? 'text-rose-400 font-bold' : 'text-emerald-300')}>Allocated {fmt(allocd)} / {seeAmounts ? fmt(txnTot) : '•••••'}{rem > 0.01 ? ' · ' + fmt(rem) + ' left' : (rem < -0.01 ? ' · over by ' + fmt(-rem) : ' ✓')}</span>
                        </div>
                      );
                    })()}
                    <button onClick={saveSplits} disabled={busy} className="w-full px-2 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-[11px] font-bold disabled:opacity-50">Save split</button>
                    <div className="text-[10px] text-slate-500 mt-1">Every dollar must be allocated: lines tied to an invoice record a payment and update its balance; the remainder can be another category, an unapplied/credit line, or an explicit Uncategorized / Needs review line. A split must cover the full transaction.</div>
                  </div>
                )}
              </div>
            )}

            {/* Notes + actions */}
            <textarea value={mNotes} onChange={function (e) { setMNotes(e.target.value); }} placeholder="Notes" className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs mb-2" rows={2} />
            <div className="flex flex-wrap gap-1">
              <button onClick={function () { setStatus(sel, 'reviewed'); }} disabled={busy || isLocked(sel)} className="px-2 py-1 bg-emerald-700 hover:bg-emerald-600 text-white rounded text-[11px] font-bold disabled:opacity-50">Save reviewed</button>
              <button onClick={function () { approve(sel); }} disabled={busy} className="px-2 py-1 bg-blue-700 hover:bg-blue-600 text-white rounded text-[11px] font-bold disabled:opacity-50">Approve</button>
              <button onClick={function () { setStatus(sel, 'ignored', true); }} disabled={busy || isLocked(sel)} className="px-2 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded text-[11px] font-bold disabled:opacity-50">Ignore</button>
              <button onClick={function () { setStatus(sel, 'duplicate', true); }} disabled={busy || isLocked(sel)} className="px-2 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded text-[11px] font-bold disabled:opacity-50">Duplicate</button>
              <button onClick={function () { setStatus(sel, 'needs_clarification', true); }} disabled={busy || isLocked(sel)} className="px-2 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded text-[11px] font-bold disabled:opacity-50">Needs clarification</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
