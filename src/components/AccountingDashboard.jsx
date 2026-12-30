// v55.83-BG — Accounting dashboard. Sections: A Receivables Summary, B Upcoming
// Due, C Overdue Aging (+ per-row View/Ignore + $200 threshold toggle), D Bank
// Review, E Wave Sync. AR is computed per invoice (never stale balance_due):
//   open = total_amount - wave_imported_paid - SUM(non-void hub/plaid payments)
// Excludes void/cancelled/archived/deleted. Ignored overdue invoices are kept out
// of overdue totals unless the toggle is on.
import { useAccountingRefresh } from './CategoryPicker';
import { useState, useEffect } from 'react';
import RestrictedNotice from './RestrictedNotice';
import InvoicePeek from './InvoicePeek'; // 5 Dec (Max): click any invoice in a card's list to open it
import { supabase, dbUpdate, logActivity } from '../lib/supabase';
import { isPaymentVoid } from '../lib/payment-matching';
import { canViewBank, canSeeAmounts, canViewCompanyTotals, canViewArSummary, canViewArCustomerBalances, canViewArOverdue, canViewArUpcomingDue, canViewArInvoiceBalances, canManageOverdueDashboard } from '../lib/bank-permissions';
import { isArEligible } from '../lib/ar-eligibility';
import { canSeeMargin } from '../lib/margin-visibility';
import { acctAccess, canSeeInsight, INSIGHT_WORDS } from '../lib/accounting-access'; // v55.83-RE
import { fetchAllRows } from '../lib/fetch-all-rows';
import { getActiveWaveBusiness, scopeIfRegistered } from '../lib/wave-business';
import { businessOfInvoice } from '../lib/business-of';
import { isInvoiceSettled, canSettleInvoices } from '../lib/invoice-settled'; // Max 10 + 11 Dec 2026 — Settled invoices
import SettleBucketCard from './SettleBucketCard';

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
var OVERDUE_MIN = 200;

export default function AccountingDashboard(props) {
  var userProfile = props.userProfile || null;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
  var mayView = canViewBank(isSuperAdmin, modulePerms);
  var seeAmounts = canSeeAmounts(isSuperAdmin, modulePerms);
  // AR summary/totals are now their own first-class permission (ar.view_summary), no longer
  // bundled into generic company-totals/invoice-view.
  var seeTotals = canViewArSummary(isSuperAdmin, modulePerms, userProfile && userProfile.role);
  var seeCustBalances = canViewArCustomerBalances(isSuperAdmin, modulePerms, userProfile && userProfile.role);
  // v55.83-GF — AR is permission-split: summary / upcoming-due / overdue / invoice-balances are
  // SEPARATE permissions, and AR money is NOT tied to bank-amount permission. The dashboard is no
  // longer all-or-nothing on bank access — any AR permission lets the user in, and each card shows
  // "Restricted" individually.
  var _role = userProfile && userProfile.role;
  var seeUpcoming = canViewArUpcomingDue(isSuperAdmin, modulePerms, _role);
  var seeOverdue = canViewArOverdue(isSuperAdmin, modulePerms, _role);
  var seeInvoiceBal = canViewArInvoiceBalances(isSuperAdmin, modulePerms, _role);
  var seeWaveSync = isSuperAdmin || (modulePerms['wave.sync.view'] === true);
  // v55.83-RE (Max, Nov 8 15:12 — Unified Accounting Permissions, IDENTICAL in
  // KTC Hub and Wave Hub): P1 Accounting Access opens this dashboard and shows
  // Expected (due windows), Late and Total Overdue with their invoices; P3
  // Invoicing & Collections shows Still Open (Open AR), Paid, credits and
  // customer balances with their records; P2 Bank & Financial Summary shows
  // money that came in (payments received today). Card navigation follows each
  // card's own group — never blanket-blocked.
  var AV = acctAccess(isSuperAdmin, modulePerms, _role, 'wave'); // RF — a Wave Hub screen
  seeTotals = AV.inv; seeCustBalances = AV.inv;
  seeUpcoming = AV.ops; seeOverdue = AV.ops; seeInvoiceBal = AV.access;
  var anyAccess = AV.access;
  var showPaidInPeriod = canSeeMargin(isSuperAdmin, modulePerms);
  function csym() { return d && d.activeCur === 'EGP' ? 'EGP ' : '$'; }
  function money(n) { return (seeAmounts && AV.fin) ? (csym() + fmt(n)) : (AV.fin ? '•••••' : 'Restricted'); } // v55.83-RE — money received is a P2 value
  // Max 9 Dec — every invoice TOTAL on this screen (Open AR, Paid in period, Overdue, Due windows, customer balances) needs Managerial
  // accounting insight. The cards still open their invoices (the rows stay); only the totals say Restricted.
  var seeInsight = canSeeInsight(isSuperAdmin === true, modulePerms);
  function tmoney(n) { return seeTotals && seeInsight ? (csym() + fmt(n)) : 'Restricted'; }
  function tdue(n) { return seeUpcoming && seeInsight ? (csym() + fmt(n)) : 'Restricted'; }
  function tover(n) { return seeOverdue && seeInsight ? (csym() + fmt(n)) : 'Restricted'; }
  function armoney(n) { return seeInvoiceBal ? (csym() + fmt(n)) : 'Restricted'; }
  // v55.83-GH — overdue write actions (seeWaveSync is computed above, before anyAccess).
  var canManageOverdue = canManageOverdueDashboard(isSuperAdmin, modulePerms, _role);

  var [d, setD] = useState(null);
  var [loading, setLoading] = useState(true);
  var [refreshing, setRefreshing] = useState(false);   // v55.83-HB — non-blocking refresh (keeps data on screen)
  var [lastLoaded, setLastLoaded] = useState(null);     // v55.83-HB — "updated at" indicator
  var [showSmall, setShowSmall] = useState(false);     // show small (<$200) + ignored overdue
  var [busy, setBusy] = useState(false);
  var [viewing, setViewing] = useState(null);
  var [viewItems, setViewItems] = useState([]);
  // v55.83-OM (Max): period-scoped dashboard. Default = June 1, 2026 onward;
  // presets + custom dates; every card clicks through to its invoices.
  var [pFrom, setPFrom] = useState('2026-06-01');
  var [pTo, setPTo] = useState('');
  var [drill, setDrill] = useState(null); // { title, note, rows }
  var [peekId, setPeekId] = useState(null); // 5 Dec (Max): the invoice opened from a card's list
  var [showLegend, setShowLegend] = useState(false); // v55.83-OW — card definitions on demand
  // v55.83-OQ (Max): US and Egypt are TWO SEPARATE BUSINESSES. The dashboard
  // shows ONE at a time — US = USD invoices only (default), Egypt = EGP only.
  var [biz, setBiz] = useState('US');

  function daysUntil(due, today) {
    if (!due) return 0;
    return Math.round((new Date(due + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000);
  }

  // v55.83-HB — load(silent): silent refresh keeps the current dashboard on screen
  // (sets `refreshing` instead of the full-screen `loading`), so a manual Refresh or a
  // silo switch doesn't blank the view.
  function load(silent, pf, pt, bz) {
    if (pf === undefined) { pf = pFrom; }
    if (pt === undefined) { pt = pTo; }
    if (bz === undefined) { bz = biz; }
    var activeCur = bz === 'EG' ? 'EGP' : 'USD';
    if (silent) { setRefreshing(true); } else { setLoading(true); }
    var today = new Date().toISOString().substring(0, 10);
    Promise.all([
      fetchAllRows('accounting_invoices', '*').catch(function () { return { data: [] }; }),
      fetchAllRows('accounting_customers', 'id,company_name,business_tag').catch(function () { return { data: [] }; }),
      fetchAllRows('accounting_invoice_payments', 'accounting_invoice_id,amount,payment_date,sync_status,bank_transaction_id,voided').catch(function () { return { data: [] }; }),
      supabase.from('bank_transactions').select('id,review_status,wave_business_id,account_id,pending') /* v55.83-XT */.then(function (x) { return x; }).catch(function () { return { data: [] }; }),
      supabase.from('wave_sync_log').select('entity_type,success,error_message,completed_at,attempted_at').order('id', { ascending: false }).limit(1).then(function (x) { return x; }).catch(function () { return { data: [] }; }),
      fetchAllRows('wave_business_registry', '*').catch(function () { return { data: [] }; }),
      supabase.from('daily_log').select('entry_text,log_date,log_category').in('log_category', ['accounting_invoices', 'accounting_proformas', 'accounting_customers', 'bank_review']).order('log_date', { ascending: false }).limit(12).then(function (x) { return x; }).catch(function () { return { data: [] }; }),
      supabase.from('wave_business_settings').select('wave_business_id, default_plaid_account_id').then(function (x) { return x; }).catch(function () { return { data: [] }; }),
    ]).then(function (r) {
      var reg = (r[5] && r[5].data) || []; var activeBiz = getActiveWaveBusiness(); var inv = scopeIfRegistered((r[0] && r[0].data) || [], activeBiz, reg, true);
      var custs = (r[1] && r[1].data) || [];
      // SILO SCOPING (v55.83-FV): bank transactions and payments must be scoped to the ACTIVE
      // Wave business, never summed across all silos. bank_transactions carries wave_business_id
      // (set on ingest/assignment), so it scopes directly via the same fail-safe helper as
      // invoices. accounting_invoice_payments has NO wave_business_id column, so a payment is
      // scoped by whether its parent invoice belongs to this silo (invoices are already scoped).
      var txns = scopeIfRegistered((r[3] && r[3].data) || [], activeBiz, reg, true);
      // v55.83-GG — also scope the bank widget to this silo's DEFAULT bank account when one is set,
      // so the dashboard matches Bank Review instead of mixing accounts. Falls back to silo-wide.
      var defAcctD = null;
      ((r[7] && r[7].data) || []).forEach(function (s) { if (s && s.wave_business_id === activeBiz && s.default_plaid_account_id) { defAcctD = s.default_plaid_account_id; } });
      if (defAcctD && txns.some(function (t) { return t.account_id === defAcctD; })) { txns = txns.filter(function (t) { return t.account_id === defAcctD; }); }
      var invIdSet = {}; inv.forEach(function (i) { invIdSet[i.id] = true; });
      var pays = ((r[2] && r[2].data) || []).filter(function (p) { return invIdSet[p.accounting_invoice_id]; });
      var lastLog = (r[4] && r[4].data && r[4].data[0]) || null;
      var activity = (r[6] && r[6].data) || [];
      var custName = {}; var custBizTag = {};
      custs.forEach(function (c) { custName[c.id] = c.company_name; if (c.business_tag) { custBizTag[c.id] = c.business_tag; } });
      // v55.83-OS (Max, verbatim): US = "entered or subject to pending move
      // to Wave"; Egypt = everything else. One shared rule (business-of.js),
      // customer tag overriding in both directions.
      function bizOf(i) { return businessOfInvoice(i, custBizTag); }

      var payByInv = {};
      pays.forEach(function (p) {
        if (isPaymentVoid(p)) return;
        payByInv[p.accounting_invoice_id] = (payByInv[p.accounting_invoice_id] || 0) + (Number(p.amount) || 0);
      });
      var paidTodayTotal = 0, paidTodayCount = 0;
      // v55.83-GJ — when a default bank account is set, count only payments deposited to it
      // (linked to a bank transaction in that account), so the bank section is fully consistent.
      var defAcctTxnIds = null;
      if (defAcctD) { defAcctTxnIds = {}; txns.forEach(function (t) { defAcctTxnIds[t.id] = true; }); }
      pays.forEach(function (p) {
        if (p.payment_date !== today || p.sync_status === 'void') { return; }
        if (defAcctTxnIds && !(p.bank_transaction_id && defAcctTxnIds[p.bank_transaction_id])) { return; }
        paidTodayTotal += Number(p.amount) || 0; paidTodayCount++;
      });

      function isLive(i) { var st = i.record_status; return st !== 'void' && st !== 'cancelled' && st !== 'archived' && st !== 'deleted'; }
      function paidOf(i) { return r2((Number(i.wave_imported_paid) || 0) + (payByInv[i.id] || 0)); }
      function openOf(i) { return r2((Number(i.total_amount) || 0) - (Number(i.wave_imported_paid) || 0) - (payByInv[i.id] || 0)); }
      // v55.83-OM — the period scopes everything in sections A/B/C by invoice_date.
      // Blank from = beginning of time, blank to = today and beyond.
      // v55.83-OV — two sets: arBizAll (eligible + this business, ANY date) so
      // a payment received in the period counts even when its invoice is dated
      // before the period; arInv adds the period filter for the AR cards.
      var arBizAll = inv.filter(function (i) { return isArEligible(i) && bizOf(i) === bz; });
      var arInv = arBizAll.filter(function (i) {
        var idt = i.invoice_date || '';
        if (pf && idt && idt < pf) { return false; }
        if (pt && idt && idt > pt) { return false; }
        return true;
      });
      // v55.83-OQ — paid DURING the period, for the ACTIVE business: non-void
      // payment rows dated inside the window whose parent invoice is in this
      // business. (Wave-imported lifetime paid totals carry no per-payment
      // dates, so they cannot be period-dated — the drill note says so.)
      var curByInv = {}; var invMeta = {};
      arBizAll.forEach(function (i) { curByInv[i.id] = i.currency || 'USD'; invMeta[i.id] = i; }); // OV: payments count by PAYMENT date, not the invoice's date
      // v55.83-OU (Max): ONE ROW PER INVOICE — all its payments in the period
      // aggregated into a single line (Paid = their sum, Inv date = the latest
      // payment date). Balance = the invoice's REAL remaining balance today
      // (openOf), negative in violet = OVERPAID. Zero-amount rows are noise.
      var paidPeriodTotal = 0; var paidAgg = {}; var paidPayCount = 0;
      var periodPayments = showPaidInPeriod ? pays : [];
      periodPayments.forEach(function (p) {
        if (isPaymentVoid(p)) { return; }
        var pd = p.payment_date || '';
        if (!pd) { return; }
        if (pf && pd < pf) { return; }
        if (pt && pd > pt) { return; }
        if (curByInv[p.accounting_invoice_id] !== activeCur) { return; }
        if (Math.abs(Number(p.amount) || 0) < 0.005) { return; }
        var iid = p.accounting_invoice_id;
        var mi = invMeta[iid] || {};
        paidPeriodTotal += Number(p.amount) || 0;
        paidPayCount += 1;
        if (!paidAgg[iid]) { paidAgg[iid] = { id: iid, num: mi.invoice_number || '(unknown)', cust: '', inv_date: pd, due_date: mi.due_date || '', total: r2(mi.total_amount), paid: 0, balance: mi.id ? openOf(mi) : 0, du: 0, source: 'payment' }; }
        paidAgg[iid].paid = r2(paidAgg[iid].paid + (Number(p.amount) || 0));
        if (pd > paidAgg[iid].inv_date) { paidAgg[iid].inv_date = pd; }
      });
      var paidPeriodRows = Object.keys(paidAgg).map(function (k) { return paidAgg[k]; });
      paidPeriodRows.sort(function (a, b) { return (a.inv_date || '') < (b.inv_date || '') ? 1 : -1; });

      var overdueRows = [], currentRows = [], creditRows = [];
      var openTotal = 0, openCount = 0, creditTotal = 0;
      var balByCust = {};
      var nonUsd = {};   // currency code -> { open native, count } — kept separate, never summed into USD
      arInv.forEach(function (i) {
        var ob = openOf(i);
        var cur = i.currency || 'USD';
        // Settled (Max 10 + 11 Dec 2026): "balance 0 as per settlement" — out of Open AR, Overdue AR, the due windows and the
        // customer balances on this screen (its settle amount is in the Settle bucket card). The books and Wave still show it open.
        if (ob > 0.005 && isInvoiceSettled(i)) { return; }
        if (cur !== activeCur) {
          // v55.83-OQ — the OTHER business / other currencies: counted in the
          // separate strip, never mixed into the active business's numbers.
          if (Math.abs(ob) > 0.005) { if (!nonUsd[cur]) { nonUsd[cur] = { open: 0, count: 0 }; } nonUsd[cur].open += ob; nonUsd[cur].count += 1; }
          return;
        }
        if (ob < -0.005) {
          creditTotal += (-ob);
          creditRows.push({ id: i.id, num: i.invoice_number, cust: custName[i.accounting_customer_id] || '(unknown)', inv_date: i.invoice_date || '', due_date: i.due_date || '', total: r2(i.total_amount), paid: paidOf(i), balance: ob, du: 0, source: i.source === 'wave_import' ? 'Wave' : 'Hub' });
          return;
        }
        if (ob <= 0.005) return;
        openTotal += ob; openCount += 1;
        balByCust[i.accounting_customer_id] = (balByCust[i.accounting_customer_id] || 0) + ob;
        var du = daysUntil(i.due_date, today);
        var row = {
          id: i.id, num: i.invoice_number, cust: custName[i.accounting_customer_id] || '(unknown)',
          inv_date: i.invoice_date || '', due_date: i.due_date || '', status: i.payment_status || '',
          total: r2(i.total_amount), paid: paidOf(i), balance: ob,
          source: i.source === 'wave_import' ? 'Wave' : 'Hub',
          du: du, ignored: i.overdue_dashboard_ignored === true
        };
        if (du < 0) overdueRows.push(row); else currentRows.push(row);
      });
      function byDue(a, b) { var ad = a.due_date || '9999-12-31', bd = b.due_date || '9999-12-31'; return ad < bd ? -1 : ad > bd ? 1 : 0; }
      overdueRows.sort(byDue); currentRows.sort(byDue);

      var custBalances = Object.keys(balByCust).map(function (id) { return { name: custName[id] || '(unknown)', bal: r2(balByCust[id]) }; })
        .sort(function (a, b) { return b.bal - a.bal; }).slice(0, 8);

      var unmatched = txns.filter(function (t) { return t.pending !== true && (t.review_status || 'unreviewed') === 'unreviewed'; }); // v55.83-XT
      var pendingApprovalRows = inv.filter(function (i) { return isLive(i) && i.approval_status === 'internal_review'; })
        .map(function (i) { return { id: i.id, num: i.invoice_number, cust: custName[i.accounting_customer_id] || '(unknown)', inv_date: i.invoice_date || '', due_date: i.due_date || '', total: r2(i.total_amount), paid: 0, balance: r2(i.total_amount), du: 0, source: i.source === 'wave_import' ? 'Wave' : 'Hub' }; });
      var pendingApproval = pendingApprovalRows;

      // Wave sync counts (from invoice wave_sync_status)
      var ws = { pending: 0, failed: 0, conflict: 0, synced: 0 };
      arInv.forEach(function (i) { var s = i.wave_sync_status; if (s === 'pending_sync') ws.pending++; else if (s === 'failed') ws.failed++; else if (s === 'conflict') ws.conflict++; else if (s === 'synced') ws.synced++; });

      // diagnostic audit
      var diag = { total: inv.length, wave: 0, hub: 0, withWaveId: 0, byYear: {}, maxDate: '', maxNum: '', sumTotal: 0, sumWave: 0, sumHub: 0, inclAR: 0 };
      inv.forEach(function (i) {
        if (i.source === 'wave_import') diag.wave++; else diag.hub++;
        if (i.wave_invoice_id) diag.withWaveId++;
        var yr = i.invoice_date ? String(i.invoice_date).substring(0, 4) : '(no date)'; diag.byYear[yr] = (diag.byYear[yr] || 0) + 1;
        if ((i.invoice_date || '') > diag.maxDate) diag.maxDate = i.invoice_date || diag.maxDate;
        if ((i.invoice_number || '') > diag.maxNum) diag.maxNum = i.invoice_number || diag.maxNum;
        diag.sumTotal += Number(i.total_amount) || 0; diag.sumWave += Number(i.wave_imported_paid) || 0;
      });
      Object.keys(payByInv).forEach(function (k) { diag.sumHub += payByInv[k]; });
      diag.inclAR = openCount; diag.sumTotal = r2(diag.sumTotal); diag.sumWave = r2(diag.sumWave); diag.sumHub = r2(diag.sumHub);
      var nonUsdList = Object.keys(nonUsd).map(function (c) { return { cur: c, open: r2(nonUsd[c].open), count: nonUsd[c].count }; }).sort(function (a, b) { return b.open - a.open; });

      paidPeriodRows.forEach(function (r) { var mi2 = invMeta[r.id]; if (mi2) { r.cust = custName[mi2.accounting_customer_id] || ''; } });
      setD({
        activeCur: activeCur, biz: bz,
        paidPeriodTotal: r2(paidPeriodTotal), paidPeriodRows: paidPeriodRows, paidPayCount: paidPayCount,
        openTotal: r2(openTotal), openCount: openCount, creditTotal: r2(creditTotal),
        overdueRows: overdueRows, currentRows: currentRows, custBalances: custBalances,
        unmatchedCount: unmatched.length, pendingApproval: pendingApproval.length, approvalRows: pendingApprovalRows, creditRows: creditRows.sort(function (a, b) { return a.balance - b.balance; }),
        paidTodayTotal: r2(paidTodayTotal), paidTodayCount: paidTodayCount, paidTodayDefaultScoped: !!defAcctD,
        nonUsd: nonUsdList,
        ws: ws, lastLog: lastLog, activity: activity, diag: diag
      });
    }).catch(function (e) { console.error('[acctdash]', e); }).finally(function () { setLoading(false); setRefreshing(false); setLastLoaded(new Date()); });
  }
  useAccountingRefresh(function () { setDrill(null); load(true); }, anyAccess && !loading && !refreshing);
  useEffect(function () { if (anyAccess) load(false, '2026-06-01', '', 'US'); else setLoading(false); }, []);
  // USA overview (super admin try-out, 30 Dec 2026): that page shows this screen and Books together and hands both ONE period.
  // props.period = { from, to, n } — n counts the changes (0 = the first showing, already read above). The old screen is never given it.
  var ovPeriod = props.period || null;
  useEffect(function () { if (!ovPeriod || !ovPeriod.n || !anyAccess) { return; } setPFrom(ovPeriod.from || ''); setPTo(ovPeriod.to || ''); setDrill(null); load(true, ovPeriod.from || '', ovPeriod.to || '', 'US'); }, [ovPeriod ? ovPeriod.n : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleIgnore(row, ignore) {
    if (busy) return;
    if (!canManageOverdue) { return; } // v55.83-GH — write-guard alongside the hidden buttons
    var note = '';
    if (ignore) { note = window.prompt('Hide ' + (row.num || 'invoice') + ' from overdue dashboard. Optional note:') ; if (note === null) return; }
    setBusy(true);
    var patch = ignore
      ? { overdue_dashboard_ignored: true, overdue_dashboard_ignored_by: userProfile && userProfile.id, overdue_dashboard_ignored_at: new Date().toISOString(), overdue_dashboard_ignore_note: (note || '').trim() || null }
      : { overdue_dashboard_ignored: false, overdue_dashboard_ignored_by: null, overdue_dashboard_ignored_at: null, overdue_dashboard_ignore_note: null };
    dbUpdate('accounting_invoices', row.id, patch, userProfile && userProfile.id)
      .then(function () { return logActivity(userProfile && userProfile.id, (ignore ? 'Ignored' : 'Un-ignored') + ' overdue invoice ' + (row.num || row.id) + ' on dashboard' + (ignore && note ? ' (' + note + ')' : ''), 'accounting_invoices'); })
      .then(function () { load(); })
      .catch(function (e) { console.error('[ignore]', e); })
      .finally(function () { setBusy(false); });
  }
  function openView(row) {
    setViewing(row); setViewItems([]);
    supabase.from('accounting_invoice_items').select('*').eq('invoice_id', row.id).order('sort_order', { ascending: true })
      .then(function (r) { setViewItems((r && r.data) || []); }).catch(function () { setViewItems([]); });
  }

  // Settled (Max 11 Dec 2026): a person with the "Mark invoices settled 🔒" switch sees the Settle bucket card even without the rest of the dashboard
  if (!anyAccess) return <div className="p-3"><RestrictedNotice title="Restricted" message="You don't have permission to view the Accounting dashboard. Ask an admin for an AR or Bank viewing permission." />{canSettleInvoices(isSuperAdmin, modulePerms) && <div className="mt-2" style={{ maxWidth: 360 }}><SettleBucketCard business="US" currency="USD" /></div>}</div>;
  if (loading || !d) return <div className="p-4 text-slate-400 text-sm">Loading dashboard…</div>;

  // overdue filter: default hide <$200 and ignored; toggle shows all
  var shownOverdue = showSmall ? d.overdueRows : d.overdueRows.filter(function (r) { return !r.ignored && r.balance >= OVERDUE_MIN; });
  var overdueTotal = r2(shownOverdue.reduce(function (a, r) { return a + r.balance; }, 0));
  function odBucket(rows, lo, hi) { var f = rows.filter(function (r) { var o = -r.du; return o >= lo && (hi == null || o <= hi); }); return { t: r2(f.reduce(function (a, r) { return a + r.balance; }, 0)), c: f.length, rows: f }; }
  function duBucket(rows, lo, hi) { var f = rows.filter(function (r) { return r.du >= lo && (hi == null || r.du <= hi); }); return { t: r2(f.reduce(function (a, r) { return a + r.balance; }, 0)), c: f.length, rows: f }; }
  var nowB = duBucket(d.currentRows, 0, 0), d30 = duBucket(d.currentRows, 1, 30), d60 = duBucket(d.currentRows, 31, 60), d90 = duBucket(d.currentRows, 61, 90);
  var o30 = odBucket(shownOverdue, 1, 30), o60 = odBucket(shownOverdue, 31, 60), o90 = odBucket(shownOverdue, 61, 90), o90p = odBucket(shownOverdue, 91, null);

  function Stat(p) {
    return (
      <div onClick={p.onClick || null} title={p.onClick ? 'Click to see the invoices behind this number' : undefined}
        data-ov-stat="1" className={'rounded-lg p-3 ' + (p.tone || 'bg-slate-800') + (p.onClick ? ' cursor-pointer hover:ring-2 hover:ring-sky-400' : '')}>
        <div className="text-[10px] font-bold text-slate-300 uppercase tracking-wide">{p.title}{p.onClick ? ' ▸' : ''}</div>
        <div className="text-lg font-extrabold text-white mt-0.5">{p.big}</div>
        {p.sub ? <div className="text-[10px] text-slate-300 mt-0.5">{p.sub}</div> : null}
      </div>
    );
  }
  // v55.83-OM — drill-down: the invoice list behind whichever card was clicked.
  function openDrill(title, rows, note, unit) { setDrill({ title: title, rows: rows || [], note: note || '', unit: unit || '' }); }
  function drillCsv() {
    if (!drill || !drill.rows.length) { return; }
    var cols = ['num', 'cust', 'inv_date', 'due_date', 'total', 'paid', 'balance', 'du', 'source'];
    var lines = ['invoice,customer,invoice_date,due_date,total,paid,balance,days_to_due,source'];
    drill.rows.forEach(function (r) { lines.push(cols.map(function (c) { return '"' + String(r[c] == null ? '' : r[c]).replace(/"/g, '""') + '"'; }).join(',')); });
    var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (drill.title || 'drill').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.csv'; a.click();
  }
  function DrillPanel() {
    if (!drill || (!showPaidInPeriod && drill.title === 'Paid in period')) { return null; }
    return (
      <div data-ov-drill="1" className="mt-3 bg-white text-slate-900 rounded-lg p-3 border-2 border-sky-400">
        <div className="flex items-center justify-between mb-1 flex-wrap gap-2">
          <div className="text-sm font-extrabold">{drill.title} — {drill.rows.length} {drill.unit || 'invoice(s)'}</div>
          <div className="flex gap-2">
            <button onClick={drillCsv} className="text-[10px] bg-slate-800 text-white rounded px-2 py-1 font-bold">⬇ CSV</button>
            <button onClick={function () { setDrill(null); }} className="text-[10px] bg-slate-500 text-white rounded px-2 py-1 font-bold">✕ Close</button>
          </div>
        </div>
        {drill.note ? <div className="text-[11px] text-slate-600 mb-2">{drill.note}</div> : null}
        {drill.rows.length > 0 && (function () {
          var sT = 0, sP = 0, sB = 0;
          drill.rows.forEach(function (r) { sT += Number(r.total) || 0; sP += Number(r.paid) || 0; sB += Number(r.balance) || 0; });
          return (
            <div className="flex gap-4 flex-wrap text-[11px] font-extrabold mb-2 px-2 py-1.5 rounded" style={{ background: '#f1f5f9', color: '#0f172a' }}>
              {seeInsight ? <><span>Σ Total: {fmt(sT)}</span><span>Σ Paid: {fmt(sP)}</span><span>Σ Balance: {fmt(sB)}</span></> : <span data-testid="dash-drill-restricted">Σ totals restricted — {INSIGHT_WORDS}</span>}
              <span className="font-semibold text-slate-500">— these rows ARE the card's number; the matching Σ equals it to the cent</span>
            </div>
          );
        })()}
        {drill.rows.length === 0 ? <div className="text-xs text-slate-500 italic">Nothing in this bucket for the selected period.</div> : (
          <div style={{ overflowX: 'auto' }}><div style={{ minWidth: '720px' }}>
            <div className="grid text-[11px] font-extrabold text-slate-600 border-b border-slate-200" style={{ gridTemplateColumns: '110px 1fr 84px 84px 84px 84px 90px 60px' }}>
              <div className="py-1">Number</div><div className="py-1">Customer</div><div className="py-1">Inv date</div><div className="py-1">Due date</div><div className="py-1 text-right">Total</div><div className="py-1 text-right">Paid</div><div className="py-1 text-right">Balance</div><div className="py-1 text-right">Days</div>
            </div>
            <div style={{ maxHeight: '45vh', overflowY: 'auto' }}>
              {drill.rows.map(function (t) {
                return (
                  <div key={t.id} onClick={t.id ? function () { setPeekId(t.id); } : undefined} title={t.id ? 'Open this invoice' : undefined} className={'grid text-[11px] border-b border-slate-100 last:border-0 items-center' + (t.id ? ' cursor-pointer hover:bg-sky-50' : '')} style={{ gridTemplateColumns: '110px 1fr 84px 84px 84px 84px 90px 60px' }}>
                    <div className="py-1 font-mono font-bold" style={t.id ? { color: '#0369a1', textDecoration: 'underline' } : undefined}>{t.num || '—'}</div>
                    <div className="py-1 truncate">{t.cust}</div>
                    <div className="py-1">{t.inv_date || '—'}</div>
                    <div className="py-1">{t.due_date || '—'}</div>
                    <div className="py-1 text-right font-mono">{fmt(t.total)}</div>
                    <div className="py-1 text-right font-mono">{fmt(t.paid)}</div>
                    <div className={'py-1 text-right font-mono font-bold ' + (t.balance < 0 ? 'text-violet-700' : t.du < 0 ? 'text-rose-700' : '')}>{fmt(t.balance)}</div>
                    <div className={'py-1 text-right font-bold ' + (t.du < 0 ? 'text-rose-700' : 'text-slate-600')}>{t.du < 0 ? (-t.du + ' late') : t.du}</div>
                  </div>
                );
              })}
            </div>
          </div></div>
        )}
      </div>
    );
  }
  var PRESETS_OM = [
    ['Jun 1 →', '2026-06-01', ''],
    ['This year', '2026-01-01', ''],
    ['2025', '2025-01-01', '2025-12-31'],
    ['2024', '2024-01-01', '2024-12-31'],
    ['All history', '', '']
  ];
  function Section(p) { return <div className="mt-5" data-ov-sec={String(p.title).substring(0, 3)}><div className="text-sm font-extrabold text-slate-100 mb-2">{p.title}</div>{p.children}</div>; }

  return (
    <div className="p-4" data-ov="dash">
      {/* v55.83-HB — header with non-blocking Refresh + last-updated. */}
      <div data-ov="dash-head" className="flex items-center justify-between mb-1 flex-wrap gap-2">
        <div className="text-lg font-extrabold text-slate-100">📊 Accounting Dashboard</div>
        <div className="flex items-center gap-2">
          {lastLoaded && <span className="text-[10px] text-slate-400">Updated {lastLoaded.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>}
          <button onClick={function () { if (!loading && !refreshing) { load(true); } }} disabled={loading || refreshing} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white rounded text-xs font-bold">{refreshing ? '↻ Refreshing…' : '↻ Refresh'}</button>
        </div>
      </div>

      {/* v55.83-OM — period selector: default June 1 2026 onward; one-tap + custom. */}
      <div data-ov="dash-period" className="flex gap-2 items-center flex-wrap mt-3 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2">
        <span className="text-[11px] font-extrabold text-slate-200">Business:</span>
        {[['US', '🇺🇸 US (USD)'], ['EG', '🇪🇬 Egypt (EGP)']].map(function (bopt) {
          var bact = biz === bopt[0];
          return <button key={bopt[0]} disabled={refreshing} onClick={function () { setBiz(bopt[0]); setDrill(null); load(true, pFrom, pTo, bopt[0]); }}
            className={'px-2 py-1 rounded text-[10px] font-extrabold ' + (bact ? 'bg-emerald-500 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600')}>{bopt[1]}</button>;
        })}
        <span className="text-slate-600">|</span>
        <span className="text-[11px] font-extrabold text-slate-200">Period:</span>
        {PRESETS_OM.map(function (ps) {
          var active = pFrom === ps[1] && pTo === ps[2];
          return <button key={ps[0]} disabled={refreshing} onClick={function () { setPFrom(ps[1]); setPTo(ps[2]); setDrill(null); load(true, ps[1], ps[2], biz); }}
            className={'px-2 py-1 rounded text-[10px] font-extrabold ' + (active ? 'bg-sky-500 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600')}>{ps[0]}</button>;
        })}
        <span className="text-[10px] font-bold text-slate-400 ml-1">custom:</span>
        <input type="date" value={pFrom} onChange={function (e) { setPFrom(e.target.value); }} className="px-2 py-1 rounded border border-slate-600 bg-slate-900 text-slate-100 text-xs" />
        <input type="date" value={pTo} onChange={function (e) { setPTo(e.target.value); }} className="px-2 py-1 rounded border border-slate-600 bg-slate-900 text-slate-100 text-xs" />
        <button disabled={refreshing} onClick={function () { setDrill(null); load(true, pFrom, pTo, biz); }} className="px-3 py-1 rounded text-[10px] font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white">Apply</button>
        <span className="text-[10px] text-slate-400">showing invoices dated {pFrom || 'the beginning'} → {pTo || 'today'} · click any card to see its invoices</span>
      </div>

      <button data-ov="dash-legend" onClick={function () { setShowLegend(!showLegend); }} className="mt-2 px-3 py-1.5 rounded text-[11px] font-extrabold bg-slate-800 text-slate-200 border border-slate-600 hover:bg-slate-700">{showLegend ? '✕ Hide card definitions' : 'ℹ️ What does each card mean?'}</button>
      {showLegend && (
        <div data-ov="dash-legend-text" className="mt-2 bg-white text-slate-900 rounded-lg p-3 text-[12px] leading-relaxed">
          <div className="font-extrabold mb-1">Every card, defined exactly (all: this business only, live invoices only — void/cancelled/archived and Wave-drafts never count):</div>
          <div><b>Open AR</b> — invoices DATED in the period whose balance is above zero TODAY (balance = total − everything ever paid). A fully-paid invoice can NEVER appear here.</div>
          {showPaidInPeriod && <div><b>Paid in period</b> — money RECEIVED during the period, counted by PAYMENT date (one line per invoice, installments summed). An invoice shows here even if dated before the period, and a 0.00 balance here is GOOD — fully collected. An invoice can appear in BOTH cards: paid something this period AND still owing.</div>}
          <div><b>Overdue AR</b> — the slice of Open AR past its due date, ≥ $200 unless the toggle below shows all. Always ≤ Open AR.</div>
          <div><b>Customer credits</b> — invoices paid MORE than their total; money owed back. Never part of Open AR.</div>
          <div><b>Approvals pending</b> — Hub invoices sitting in review, ALL TIME (not period-scoped — labeled so).</div>
          <div><b>B · Upcoming due</b> — Open AR that is NOT yet overdue, bucketed by days until due. <b>C · Overdue aging</b> — Open AR that IS overdue, bucketed by days late. B + C together = Open AR (C shows ≥$200 unless toggled).</div>
          <div className="mt-1 text-slate-600">Open any card and check the Σ Balance line — it equals the card to the cent, from the same rows.</div>
        </div>
      )}

      {/* A — Receivables Summary */}
      {!seeInsight && <div data-testid="dash-insight-note" className="mb-2 rounded-lg p-2 text-[12px] font-bold" style={{ background: '#1e293b', color: '#fde68a', border: '1px solid #92400e' }}>🔒 Invoice totals on this screen (Open AR, Paid in period, Overdue, Due) are restricted — {INSIGHT_WORDS}. Each card still opens its invoices.</div>}
      <Section title="A · Receivables summary">
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
          <Stat title={'Open AR (' + (d.activeCur || 'USD') + ')'} big={tmoney(d.openTotal)} sub={seeTotals ? (d.openCount + ' open · invoices DATED in this period · same number as Books → "Still open (from these)"') : ''} tone="bg-slate-800"
            onClick={seeTotals ? function () { openDrill('Open AR', d.currentRows.concat(d.overdueRows), 'Every invoice in the period with money still owed TODAY (current + overdue). A zero-balance row is impossible here by construction — fully-collected invoices that received money this period live in the Paid-in-period card instead.'); } : null} />
          {showPaidInPeriod && <Stat title={'Paid in period (' + (d.activeCur || 'USD') + ')'} big={tmoney(d.paidPeriodTotal)} sub={seeTotals ? (d.paidPeriodRows.length + ' invoice(s) · ' + (d.paidPayCount || 0) + ' payment(s)') : ''} tone={d.paidPeriodTotal ? 'bg-emerald-900' : 'bg-slate-800'}
            onClick={seeTotals ? function () { openDrill('Paid in period', d.paidPeriodRows, 'One row per INVOICE that RECEIVED money this period: Paid = everything received in the period (installments summed), Inv date = latest payment date, Balance = remaining balance TODAY. Balance 0.00 here is GOOD — fully collected. Still-owing rows also appear in Open AR; that overlap is correct. Negative violet = overpaid. Wave-imported lifetime paid amounts carry no per-payment dates and cannot appear here.', 'invoice(s)'); } : null} />}
          <Stat title="Overdue AR (USD)" big={tover(overdueTotal)} sub={seeOverdue ? (shownOverdue.length + ' overdue' + (showSmall ? '' : ' (≥ $200)')) : ''} tone={shownOverdue.length ? 'bg-rose-900' : 'bg-slate-800'}
            onClick={seeOverdue ? function () { openDrill('Overdue AR', shownOverdue, 'Invoices past their due date with a balance' + (showSmall ? '.' : ' (≥ $200 — tick the toggle below to include small/ignored).')); } : null} />
          <Stat title="Customer credits (USD)" big={tmoney(d.creditTotal)} sub={seeTotals ? 'overpaid / not AR' : ''} tone={d.creditTotal ? 'bg-violet-900' : 'bg-slate-800'}
            onClick={seeTotals ? function () { openDrill('Customer credits', d.creditRows || [], 'Invoices where the customer PAID MORE than the invoice total — money owed back to them or applied to their next invoice. Negative balance = the credit amount.'); } : null} />
          <Stat title="Approvals pending" big={AV.access ? d.pendingApproval : 'Restricted'} sub={AV.access ? 'invoices in review (all time)' : ''} tone={d.pendingApproval ? 'bg-blue-900' : 'bg-slate-800'}
            onClick={AV.access ? function () { openDrill('Approvals pending', d.approvalRows || [], 'Hub invoices sitting in internal review, waiting to be approved and pushed. Not period-scoped.'); } : null} />
          {canSettleInvoices(isSuperAdmin, modulePerms) && <SettleBucketCard business={biz} currency={d.activeCur || (biz === 'EG' ? 'EGP' : 'USD')} />}
        </div>
        <DrillPanel />
        {d.nonUsd && d.nonUsd.length > 0 && (
          <div className="mt-2">
            <div className="text-[11px] font-bold text-amber-300 mb-1">This business, other currency (e.g. an Egyptian customer invoiced in USD) — shown separately, never summed into {d.activeCur === 'EGP' ? 'EGP' : 'USD'}:</div>
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
              {d.nonUsd.map(function (n) { return <Stat key={n.cur} title={'Open AR (' + n.cur + ')'} big={seeTotals && seeInsight ? (n.cur + ' ' + fmt(n.open)) : 'Restricted'} sub={seeTotals ? (n.count + ' invoice(s) · native') : ''} tone="bg-amber-900" />; })}
            </div>
            <div className="text-[10px] text-slate-400 mt-1">To fold these into one USD figure, log the USD↔currency rate in FX Rates and they’ll convert; until then they stay in their own currency.</div>
          </div>
        )}
      </Section>

      {/* B — Upcoming Due */}
      <Section title="B · Upcoming due (not overdue)">
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
          <Stat title="Due now" big={tdue(nowB.t)} sub={seeUpcoming ? (nowB.c + ' invoice(s)') : ''} tone="bg-slate-800" onClick={seeUpcoming ? function () { openDrill('Due now (today)', nowB.rows, 'On time — due today, not yet late.'); } : null} />
          <Stat title="Due in 1–30 days" big={tdue(d30.t)} sub={seeUpcoming ? (d30.c + ' invoice(s)') : ''} tone="bg-slate-800" onClick={seeUpcoming ? function () { openDrill('Due in 1–30 days', d30.rows, 'On time — due within the next 30 days.'); } : null} />
          <Stat title="Due in 31–60 days" big={tdue(d60.t)} sub={seeUpcoming ? (d60.c + ' invoice(s)') : ''} tone="bg-slate-800" onClick={seeUpcoming ? function () { openDrill('Due in 31–60 days', d60.rows, 'On time — due in 31–60 days.'); } : null} />
          <Stat title="Due in 61–90 days" big={tdue(d90.t)} sub={seeUpcoming ? (d90.c + ' invoice(s)') : ''} tone="bg-slate-800" onClick={seeUpcoming ? function () { openDrill('Due in 61–90 days', d90.rows, 'On time — due in 61–90 days.'); } : null} />
        </div>
      </Section>

      {/* C — Overdue Aging */}
      <Section title="C · Overdue aging">
        <div className="flex items-center justify-between mb-2">
          <div className="grid gap-2 flex-1" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
            <Stat title="Overdue 1–30" big={tover(o30.t)} sub={seeOverdue ? (o30.c + ' inv') : ''} tone={o30.t ? 'bg-rose-900' : 'bg-slate-800'} onClick={seeOverdue ? function () { openDrill('Overdue 1–30 days late', o30.rows, '1 to 30 days past the due date.'); } : null} />
            <Stat title="Overdue 31–60" big={tover(o60.t)} sub={seeOverdue ? (o60.c + ' inv') : ''} tone={o60.t ? 'bg-rose-900' : 'bg-slate-800'} onClick={seeOverdue ? function () { openDrill('Overdue 31–60 days late', o60.rows, '31 to 60 days past the due date.'); } : null} />
            <Stat title="Overdue 61–90" big={tover(o90.t)} sub={seeOverdue ? (o90.c + ' inv') : ''} tone={o90.t ? 'bg-rose-900' : 'bg-slate-800'} onClick={seeOverdue ? function () { openDrill('Overdue 61–90 days late', o90.rows, '61 to 90 days past the due date.'); } : null} />
            <Stat title="Overdue 90+" big={tover(o90p.t)} sub={seeOverdue ? (o90p.c + ' inv') : ''} tone={o90p.t ? 'bg-rose-950' : 'bg-slate-800'} onClick={seeOverdue ? function () { openDrill('Overdue 90+ days late', o90p.rows, 'More than 90 days past the due date.'); } : null} />
          </div>
        </div>
        {seeOverdue && (
        <label className="text-[11px] text-slate-200 font-bold flex items-center gap-2 mb-2 bg-slate-800 border border-slate-600 rounded px-3 py-1.5 cursor-pointer w-fit">
          <input type="checkbox" checked={showSmall} onChange={function (e) { setShowSmall(e.target.checked); }} /> Show small (under $200) &amp; ignored overdue invoices
        </label>
        )}
        <div className="bg-white text-slate-900 rounded-lg p-3">
          {!seeOverdue ? <div className="text-xs text-slate-500 italic">Restricted — you don&#39;t have permission to view overdue invoices.</div> : shownOverdue.length === 0 ? <div className="text-xs text-slate-500 italic">No overdue invoices{showSmall ? '' : ' at or above $200'}.</div> : (
            <div style={{ overflowX: 'auto' }}><div style={{ minWidth: '760px' }}>
              <div className="grid text-[11px] font-extrabold text-slate-600 border-b border-slate-200" style={{ gridTemplateColumns: '90px 1fr 84px 70px 84px 64px 150px' }}>
                <div className="py-1">Number</div><div className="py-1">Customer</div><div className="py-1">Due date</div><div className="py-1 text-right">Days</div><div className="py-1 text-right">Balance</div><div className="py-1">Source</div><div className="py-1">Actions</div>
              </div>
              <div style={{ maxHeight: '40vh', overflowY: 'auto' }}>
                {shownOverdue.map(function (t) {
                  return (
                    <div key={t.id} className={'grid text-[11px] border-b border-slate-100 last:border-0 items-center ' + (t.ignored ? 'opacity-60' : '')} style={{ gridTemplateColumns: '90px 1fr 84px 70px 84px 64px 150px' }}>
                      <div className="py-1 font-mono font-bold text-slate-900">{t.num || '—'}</div>
                      <div className="py-1 text-slate-900 truncate">{t.cust}</div>
                      <div className="py-1 text-rose-700 font-bold">{t.due_date || '—'}</div>
                      <div className="py-1 text-right text-rose-700 font-bold">{-t.du}</div>
                      <div className="py-1 text-right font-mono font-bold text-slate-900">{armoney(t.balance)}</div>
                      <div className="py-1"><span className={'text-[9px] rounded px-1 py-0.5 font-bold text-white ' + (t.source === 'Wave' ? 'bg-sky-700' : 'bg-emerald-700')}>{t.source}</span></div>
                      <div className="py-1 flex gap-1">
                        <button onClick={function () { openView(t); }} className="text-[10px] bg-sky-700 hover:bg-sky-600 text-white rounded px-1.5 py-0.5 font-bold">View</button>
                        {canManageOverdue && (t.ignored
                          ? <button disabled={busy} onClick={function () { toggleIgnore(t, false); }} className="text-[10px] bg-amber-600 hover:bg-amber-500 text-white rounded px-1.5 py-0.5 font-bold">Un-ignore</button>
                          : <button disabled={busy} onClick={function () { toggleIgnore(t, true); }} className="text-[10px] bg-slate-600 hover:bg-slate-500 text-white rounded px-1.5 py-0.5 font-bold">Ignore</button>)}
                        {t.ignored ? <span className="text-[9px] text-slate-500 self-center">ignored</span> : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div></div>
          )}
          <div className="text-[10px] text-slate-500 mt-1">Ignore hides an invoice from overdue reporting only — it does not delete it or change Wave, and it is reversible (toggle above to see &amp; un-ignore).</div>
        </div>
      </Section>

      {/* D — Bank Review */}
      <Section title="D · Bank review">
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
          {mayView ? <Stat title="Unmatched bank txns" big={d.unmatchedCount} sub="not yet reviewed/matched" tone={d.unmatchedCount ? 'bg-amber-900' : 'bg-slate-800'} /> : <Stat title="Unmatched bank txns" big="Restricted" sub="bank view permission required" tone="bg-slate-800" />}
          {mayView ? <Stat title="Payments received today" big={d.paidTodayCount} sub={(seeInsight ? money(d.paidTodayTotal) : 'Restricted') + (d.paidTodayDefaultScoped ? ' · default account' : ' · all silo accounts')} tone="bg-emerald-900" /> : <Stat title="Payments received today" big="Restricted" sub="bank view permission required" tone="bg-slate-800" />}
        </div>
        <div className="flex items-center gap-2 mt-2">
          {mayView && <button onClick={function () { if (props.onOpenBankReview) { props.onOpenBankReview(); } }} className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-bold">🏦 Open Bank Review &amp; Matching</button>}
          <span className="text-[10px] text-slate-400">Match deposits to invoices and categorize expenses here.</span>
        </div>
        <div className="text-[10px] text-slate-400 mt-1">“Deposits awaiting allocation” will appear here once its calculation is verified.</div>
      </Section>

      {/* E — Wave Sync */}
      <Section title="E · Wave sync">
        {!seeWaveSync ? <div className="text-xs text-slate-500 italic bg-white rounded-lg p-3">Restricted — requires the Wave: View Sync Center permission.</div> : (
        <div>
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
            <Stat title="Pending sync" big={d.ws.pending} sub="awaiting push" tone={d.ws.pending ? 'bg-blue-900' : 'bg-slate-800'} />
            <Stat title="Failed sync" big={d.ws.failed} sub="need attention" tone={d.ws.failed ? 'bg-rose-900' : 'bg-slate-800'} />
            <Stat title="Conflicts" big={d.ws.conflict} sub="changed both sides" tone={d.ws.conflict ? 'bg-amber-900' : 'bg-slate-800'} />
            <Stat title="Last sync" big={d.lastLog ? (d.lastLog.success ? 'OK' : 'Failed') : '—'} sub={d.lastLog ? String(d.lastLog.completed_at || d.lastLog.attempted_at || '').substring(0, 16).replace('T', ' ') : 'no runs yet'} tone={d.lastLog && !d.lastLog.success ? 'bg-rose-900' : 'bg-slate-800'} />
          </div>
          <div className="text-[10px] text-slate-400 mt-1">Hub→Wave push is staged (payments carry wave IDs + pending_wave_sync); the scheduled sync job is a later build.</div>
        </div>
        )}
      </Section>

      {/* Top customers — separate permission: ar.view_customer_balances */}
      <Section title="Top customer balances">
        <div className="bg-white text-slate-900 rounded-lg p-3">
          {!seeInsight ? <div data-testid="dash-cust-restricted" className="text-xs italic" style={{ color: '#475569' }}>Customer balance totals are restricted — {INSIGHT_WORDS}.</div> : !seeCustBalances ? <div className="text-xs text-slate-500 italic">You don't have permission to view customer balances.</div> :
            d.custBalances.length === 0 ? <div className="text-xs text-slate-500 italic">No outstanding balances.</div> :
            d.custBalances.map(function (c, i) {
              return <div key={i} className="flex justify-between text-xs py-1 border-b border-slate-100 last:border-0"><span className="font-medium text-slate-900 truncate">{c.name}</span><span className="font-mono font-bold text-slate-900">{'$' + fmt(c.bal)}</span></div>;
            })}
          {seeCustBalances && <div className="text-[10px] text-slate-500 mt-1">total − Wave paid − bank payments · void/cancelled/archived excluded</div>}
        </div>
      </Section>

      {isSuperAdmin && seeTotals && (
        <div data-ov="dash-audit" className="mt-4 bg-slate-950 text-slate-100 rounded-lg p-3 border border-slate-700 text-[11px]">
          <div className="font-extrabold text-amber-300 mb-1">🔬 AR data audit (super-admin)</div>
          <div className="grid gap-1" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))' }}>
            <div>Invoices loaded: <b>{d.diag.total}</b> (Wave {d.diag.wave} · Hub {d.diag.hub})</div>
            <div>With Wave ID: <b>{d.diag.withWaveId}</b> <span className="text-slate-400">(audit ≈ 1,285)</span></div>
            <div>Max invoice date: <b>{d.diag.maxDate || '—'}</b></div>
            <div>Max invoice #: <b>{d.diag.maxNum || '—'}</b></div>
            <div>Σ total: <b>{money(d.diag.sumTotal)}</b></div>
            <div>Σ Wave paid: <b>{money(d.diag.sumWave)}</b></div>
            <div>Σ Hub paid: <b>{money(d.diag.sumHub)}</b></div>
            <div>Open AR: <b className="text-emerald-300">{money(d.openTotal)}</b></div>
          </div>
          <div className="mt-1">By year: {Object.keys(d.diag.byYear).sort().map(function (y) { return y + ': ' + d.diag.byYear[y]; }).join('  ·  ')}</div>
        </div>
      )}

      {peekId && <InvoicePeek invoiceId={peekId} onClose={function () { setPeekId(null); }} onEdit={function (id2) { try { window.__ntOpenInvoiceEdit = id2; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id2 })); } catch (eP) {} setPeekId(null); if (props.onGoInvoices) { props.onGoInvoices(); } }} />}

      {viewing && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 50, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflowY: 'auto', padding: '24px' }} onClick={function () { setViewing(null); }}>
          <div className="bg-slate-900 border border-slate-600 rounded-xl w-full text-slate-100" style={{ maxWidth: '720px' }} onClick={function (e) { e.stopPropagation(); }}>
            <div className="flex items-center justify-between p-3 border-b border-slate-700">
              <div className="font-extrabold">Invoice {viewing.num} <span className="text-[10px] text-slate-400">(read-only)</span></div>
              <button onClick={function () { setViewing(null); }} className="text-slate-300 hover:text-white px-2">✕</button>
            </div>
            <div className="p-3 text-xs">
              <div className="grid gap-1 mb-2" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                <div><div className="text-[10px] text-slate-400">Customer</div>{viewing.cust}</div>
                <div><div className="text-[10px] text-slate-400">Due date</div><span className="text-rose-400 font-bold">{viewing.due_date || '—'}</span></div>
                <div><div className="text-[10px] text-slate-400">Source</div>{viewing.source}</div>
              </div>
              <table className="w-full mb-2"><thead><tr className="text-slate-400 text-left"><th className="py-1">Description</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Line</th></tr></thead>
                <tbody>{viewItems.length === 0 ? <tr><td colSpan={4} className="text-slate-500 italic py-1">No line items.</td></tr> : viewItems.map(function (it, i) {
                  var lt = (it.line_total != null && Number(it.line_total) !== 0) ? Number(it.line_total) : (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
                  return <tr key={i} className="border-t border-slate-800"><td className="py-1">{it.description || it.product_ref || ''}</td><td className="text-right">{it.quantity}</td><td className="text-right font-mono">{fmt(it.unit_price)}</td><td className="text-right font-mono">{fmt(lt)}</td></tr>;
                })}</tbody>
              </table>
              <div className="flex justify-end gap-4 text-right">
                <div><div className="text-[10px] text-slate-400">Total</div><b>{armoney(viewing.total)}</b></div>
                <div><div className="text-[10px] text-slate-400">Paid</div>{armoney(viewing.paid)}</div>
                <div><div className="text-[10px] text-slate-400">Balance</div><b className="text-rose-300">{armoney(viewing.balance)}</b></div>
              </div>
              <div className="text-[10px] text-slate-500 mt-2">To edit this invoice, open it from Accounting → Invoices (Reopen if approved).</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
