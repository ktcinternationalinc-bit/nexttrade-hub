// v55.83-AD — Accounting tab: groups the accounting screens under one tab.
// (The Plaid bank connection/import stays in the Bank tab.)
import { useEffect, useRef, useState } from 'react';
import WaveBusinessFilter from './WaveBusinessFilter';
import AccountingDashboard from './AccountingDashboard';
import { DashboardScreen, InvoicesScreen } from './NewScreenSwitch'; // 30 Dec 2026 — the super admin's old / new switch for Invoices and the dashboard
import { useNewScreens } from '../lib/use-new-screens';
import { NEW_INVOICES_REPLACES } from '../lib/new-screens';
import { acctAccess, screenHub } from '../lib/accounting-access'; // v55.83-RE / RF
import { canViewBank } from '../lib/bank-permissions';
import CompanyProfileTab from './CompanyProfileTab';
import AccountingCustomerHistory from './AccountingCustomerHistory';
import CustomerLedger from './CustomerLedger';
import WaveHub from './WaveHub';
import WaveHistoryTab, { fetchHistory } from './WaveHistoryTab';
import KtcWaveArchivePanel from './KtcWaveArchivePanel'; // all-business history (Max 6 Dec): KTC Wave + Nextrade QuickBooks, super admin
import AccountingCustomersTab from './AccountingCustomersTab';
import AccountingInvoicesTab from './AccountingInvoicesTab';
import NexttradeReconciliation from './NexttradeReconciliation';
import OpenBalancesTab from './OpenBalancesTab';
import CashOnHandPanel from './CashOnHandPanel'; // v55.83-YF — Cash on Hand
import CustomersOverviewTab from './CustomersOverviewTab'; // v55.83-VN — every customer: invoiced, paid, received, owed, by period
import SalesReportTab from './SalesReportTab';
import PnLTab from './PnLTab';
import ArrivalRemindersTab from './ArrivalRemindersTab'; // v55.83-XG — arrival + final-payment reminders (Max, 22 Nov)
import OrderMonitorTab from './OrderMonitorTab'; // v55.83-TI — order lifecycle, exceptions, deposits, 30-hour deadline
import InvoicesMergedTab from './InvoicesMergedTab'; // Invoices merge (5 Dec 2026) — Invoices + All invoices + Proformas in one screen, new skin, super admin try-out
import ProfitabilityMergedTab from './ProfitabilityMergedTab'; // Profitability merge (4 Dec 2026) — one screen, new skin, super admin try-out
import ProfitabilityTab from './ProfitabilityTab'; // v55.83-SY — profitability by product / customer / invoice (not the cash report)
import ProfitabilityCashFlowTab from './ProfitabilityCashFlowTab';
import { canOpenTypedPnl } from '../lib/margin-visibility';
import BusinessBooksTab from './BusinessBooksTab';
import BankReviewTab from './BankReviewTab';
import PurchaseOrdersTab from './PurchaseOrdersTab';
// v55.83-PB — LedgerlyHub hidden per Max ('i don't know what ledgerly is so hide it');
// the component file stays on disk but is no longer imported or routed.
import BooksHomeTab from './BooksHomeTab';
import JournalEntriesTab from './JournalEntriesTab'; // v55.83-SL
import MonthEndTab from './MonthEndTab'; // v55.83-SK
import WaitingTab from './WaitingTab'; // v55.83-SI
import BillsTab from './BillsTab';
import CompanyBooksTab from './CompanyBooksTab'; // v55.83-TW
import CashForecastTab from './CashForecastTab';
import PeriodStatsTab from './PeriodStatsTab';
import ExpenseRulesTab from './ExpenseRulesTab'; // v55.83-PI
import KtcWorklistsTab from './KtcWorklistsTab'; // v55.83-AAI — 🧹 Wave clean-up worklists
import AllTransactionsTab from './AllTransactionsTab'; // v55.83-PW
import ClickBooksUSCore from './ClickBooksUSCore';
import ClickBooksUSWorkflows from './ClickBooksUSWorkflows';
import ClickBooksUSReports from './ClickBooksUSReports';
import ClickBooksUSCutover from './ClickBooksUSCutover';
import AuditTrailTab from './AuditTrailTab'; // v55.83-QI
import WiresTab from './WiresTab'; // v55.83-RG
import { useBankVisibility } from '../lib/use-bank-visibility';
import { OPEN_PARTY_FUNDS_EVENT } from '../lib/partner-fee'; // v55.83-ZP
import { noBillsAccess, billOpening } from '../lib/one-bill';

export default function AccountingTab(props) {
  var financialAccess = useBankVisibility();
  // v55.83-IN — open directly on a deep-linked sub-tab (e.g. Bank Review from the Bank tab's
  // "Match in Bank Review" button). props.deepLink = { sub, txnId }; txnId flows to children via {...props}.
  var _initSub = (props.deepLink && props.deepLink.sub) || 'dashboard';
  // v55.83-MD/ME — old deep-links to the three separate Wave tabs now land on the unified Wave hub, but we
  // PRESERVE which sub-section was intended so a go-to-import/sync jump doesn't strand the user on Connect.
  var _initWaveStep = null;
  if (_initSub === 'wave') { _initWaveStep = 'connect'; }
  else if (_initSub === 'waveimport') { _initWaveStep = 'mirror'; }
  else if (_initSub === 'wavesync') { _initWaveStep = 'sync'; }
  if (_initWaveStep) { _initSub = 'wavehub'; }
  var [sub, setSub] = useState(_initSub);
  // v55.83-SO (Max, Nov 15: "Add an obvious Close/Back control to transaction details and other pages opened
  // during quick actions. Return me to the previous screen while preserving my filters and position.")
  // A jump made from INSIDE a screen (a card, a queue button, "open in Bank Review") remembers where the
  // person was. That screen stays alive but hidden, so its filters, open rows and typed text are untouched,
  // and Back returns to the same scroll position. Picking a tab from the strip is a fresh start (no Back).
  var [back, setBack] = useState(null); // { sub, y } | null
  var [reviewTxn, setReviewTxn] = useState(null); // v55.83-AAI — { id, n }: Bank Review opened ON a line from 🧹 Wave clean-up
  // v55.83-ZN — opts { backLabel, note }: a jump can name its way back ("the fix list") and say what to do on the screen it opens
  function goFrom(k, opts) {
    if (!k || k === sub) { return; }
    var y0 = 0; try { y0 = window.scrollY || 0; } catch (e0) {}
    setBack({ sub: sub, y: y0, label: (opts && opts.backLabel) || '', note: (opts && opts.note) || '', vendorBalances: opts?.vendorBalances, bill: opts?.bill === true,
      over: k === 'wires' && sub === 'bills' && billTarget ? { back: back, bill: billTarget } : opts?.fromInvoice && back ? { back: back, bill: null } : null }); // a bill paid through Wires: Back is that bill, and its own Back is still there
    if (!opts?.bill) { askWholeList(k); }
    setVendorBalancesReturn(null);
    setSub(k);
    try { window.scrollTo(0, 0); } catch (e1) {}
  }
  function goBack(afterReturn) {
    var b0 = back; if (!b0) { return; }
    if (b0.sub === 'wires' && wcPreset) setWireOpen({ id: wcPreset.wire_id, n: Date.now(), fromWarehouseCheck: true });
    if (sub === 'review') { setReviewTxn(null); } // the line it was opened on is done: the next visit is a plain one
    setBack(null); setBillTarget(null); setCostGroupTarget(null); setVendorBalancesReturn(b0.vendorBalances || null); setSub(b0.sub);
    if (b0.over) { setBack(b0.over.back); setBillTarget(b0.over.bill); }
    setTimeout(function () {
      try { window.scrollTo(0, b0.y || 0); window.dispatchEvent(new CustomEvent('nt-acct-returned', { detail: { sub: b0.sub } })); } catch (e2) {}
      if (typeof afterReturn === 'function') { afterReturn(); }
    }, 60);
  }
  function pickTab(k) { setBack(null); setBillTarget(null); setWireOpen(null); setCostGroupTarget(null); setVendorBalancesReturn(null); setReviewTxn(null); askWholeList(k); setSub(k); }
  var [billsHome, setBillsHome] = useState(0); // counts the visits that ask for the whole Bills list: the menu, or a jump that is not about one bill
  function askWholeList(k) { if (k === 'bills') { setBillsHome(function (n) { return n + 1; }); } }
  var [costGroupTarget, setCostGroupTarget] = useState(null);
  var [vendorBalancesReturn, setVendorBalancesReturn] = useState(null);
  function openCostGroup(target) {
    if (!canOpenProfitability || !hubAllows('profitability') || !target || !target.groupId) { return; }
    setCostGroupTarget(Object.assign({}, target));
    goFrom('profitability', { backLabel: sub === 'profitability_cash_flow' ? 'Profitability & Cash Flow' : 'Nextrade' });
  }
  // v55.83-XL — "Open this bill" from Waiting for me: Bills opens on that exact bill; the Back button (SO) returns to the list
  // v55.83-AAA — 📋 My work feed (home screen) can open Accounting ON a bill (deepLink.bill) or ON a wire (deepLink.wire); its Back = props.onReturn
  var _dl = props.deepLink || {};
  var [billTarget, setBillTarget] = useState(_dl.bill && _dl.bill.id && _initSub === 'bills' ? Object.assign({}, _dl.bill, { n: Date.now() }) : null); // { id, bill_number, title, section, n } | null
  var [wireOpen, setWireOpen] = useState(_dl.wire && _dl.wire.id && _initSub === 'wires' ? { id: _dl.wire.id, n: Date.now() } : null); // { id, n } | null
  var feedBill = !back && !!props.onReturn && !!billTarget; // the bill was opened from the work feed, not from Waiting for me
  // v55.83-AGB (Codex 10 Dec) — a <hub>/?bill=<id> link from outside the Hub (the warehouse Close section) opens that bill too, with no Back
  // button (there is nothing in the Hub to go back to). Bills still decides what this person may see.
  var linkBill = !back && !props.onReturn && !!billTarget && billTarget.fromLink === true;
  // v55.83-AKE (Max 25 Dec: "when i click on the bill it just takes me to the generic billing page..instead of the exact bill") — ONE rule for
  // every screen: the jump itself says that it was made to open a bill. There was a list of screens here, and Orders and the new Profitability
  // were not on it. t.from = the name for the Back button and the line in Bills; t.note = what to do on the bill (Bills says it above that bill).
  var jumpBill = !!back && back.bill === true;
  function openBillFrom(t, vendorBalances) { if (!t || !t.id) { return; } setBillTarget(Object.assign({}, t, { n: Date.now() })); goFrom('bills', { vendorBalances, bill: true, backLabel: t.from }); }
  // Max 30 Dec 2026, on the payments of an invoice: "I need to be able to click on any of these payments, and it would take me to the transaction
  // page, show me which payment was matched." Bank Review opens on exactly that line; Invoices stays alive behind it, so Back is the same invoice.
  function openPaymentLine(p) { // p = { txnId, paymentId, invoice: its number }
    if (!p || !p.txnId) { return; }
    setReviewTxn({ id: p.txnId, n: Date.now(), from: { invoice: p.invoice || '', paymentId: p.paymentId || null } });
    goFrom('review', { backLabel: 'invoice ' + (p.invoice || 'without a number'), fromInvoice: true });
  }
  // v55.83-XX (Max, 23 Nov: Nextrade bills "will be available for only Nextrade payments wires") — 🟦 Nextrade bills → Pay ▸ → "From a KTC
  // transfer to NextTrade" asks (window event hub-open-nextrade-wire) for Wires → ＋ New wire to NextTrade with that bill ticked. goFrom keeps
  // the SO Back button. Nothing is written by opening it; the transfer is picked by the person.
  var [wirePreset, setWirePreset] = useState(null); // { payee, bill_id, bill_number, n } | null
  useEffect(function () {
    function onOpenWire(e) {
      var d = (e && e.detail) || {};
      var ids = Array.isArray(d.bill_ids) ? d.bill_ids.filter(function (x) { return !!x; }) : []; // Nextrade section: Pay ▸ on a whole group (3 Dec)
      if (!d.bill_id && !ids.length) { return; }
      setWirePreset({ payee: d.payee || 'NextTrade Industries', bill_id: d.bill_id || null, bill_ids: ids.length ? ids : null, selected_bills: d.selected_bills || [], selected_picks: d.selected_picks, bill_number: d.bill_number || '', group_label: d.group_label || '', n: Date.now() });
      goFrom('wires');
    }
    try { window.addEventListener('hub-open-nextrade-wire', onOpenWire); } catch (e0) { return undefined; }
    return function () { try { window.removeEventListener('hub-open-nextrade-wire', onOpenWire); } catch (e1) {} };
  }, [sub, back, billTarget]); // eslint-disable-line react-hooks/exhaustive-deps -- goFrom remembers the bill and its way back as they are NOW
  useEffect(function () { if (sub !== 'wires' && wirePreset) { setWirePreset(null); } }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps -- leaving Wires forgets the preset (a later visit opens nothing by itself)
  // v55.83-ZL (Max 26 Nov: "check for a specific wire that was built..only looking at those bills"): a wire's "Check these bills against the
  // warehouse" asks (window event hub-open-warehouse-check) for Bills → Warehouse check with that wire chosen. Nothing is written by opening it.
  var [wcPreset, setWcPreset] = useState(null); // { wire_id, seq, n } | null
  useEffect(function () { if (sub !== 'bills' && wcPreset) { setWcPreset(null); } }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps -- leaving Bills forgets the wire (a later visit opens nothing by itself)
  useEffect(function () {
    function onOpenWc(e) { var d = (e && e.detail) || {}; if (!d.wire_id) { return; } setWcPreset({ wire_id: d.wire_id, seq: d.seq || null, secondSignoff: d.secondSignoff === true, n: Date.now() }); goFrom('bills', { backLabel: 'this wire' }); }
    try { window.addEventListener('hub-open-warehouse-check', onOpenWc); } catch (e0) { return undefined; }
    return function () { try { window.removeEventListener('hub-open-warehouse-check', onOpenWc); } catch (e1) {} };
  }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-ZP — "🔗 Link the bills it paid" (P&L funds box) asks (window event hub-open-party-funds) for Bills → 🏦 Funds with RTM /
  // NextTrade, opened at that company's transfers. Nothing is written by opening it; the person ticks the bills.
  var [fundsTarget, setFundsTarget] = useState(null); // { party, transfer_id, n } | null
  useEffect(function () {
    function onOpenFunds(e) { var d = (e && e.detail) || {}; if (!d.party) { return; } setFundsTarget({ party: d.party, transfer_id: d.transfer_id || null, n: Date.now() }); goFrom('bills'); }
    try { window.addEventListener(OPEN_PARTY_FUNDS_EVENT, onOpenFunds); } catch (e0) { return undefined; }
    return function () { try { window.removeEventListener(OPEN_PARTY_FUNDS_EVENT, onOpenFunds); } catch (e1) {} };
  }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (sub !== 'bills' && fundsTarget) { setFundsTarget(null); } }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps -- leaving Bills forgets it
  function alive(k) { return sub === k || (back && (back.sub === k || (back.over && back.over.back && back.over.back.sub === k))); }
  function shown(k) { return { display: sub === k ? 'block' : 'none' }; }
  // v55.83-ABG — the NEW Hub menu (HubFrameNav, behind the super admin's switch) can drive this screen. All three props are optional;
  // without them nothing here changes. props.frameSub { k, n } = "show this screen": a fresh pick, exactly like pressing its strip button
  // (the same pickTab; the same guards below still refuse a screen this person may not open). props.onSubChange tells the menu which
  // screen is showing (also after a jump made inside a screen). props.frameNav hides the button strip, because the menu replaces it.
  var frameN = props.frameSub ? props.frameSub.n : 0;
  var frameSeen = useRef(frameN); // a pick that was already there when this screen opened was honoured through deepLink.sub
  useEffect(function () {
    if (!props.frameSub || !props.frameSub.k || frameN === frameSeen.current) { return; }
    frameSeen.current = frameN; pickTab(props.frameSub.k);
  }, [frameN]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (props.onSubChange) { props.onSubChange(sub); } }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps
  var [waveKey, setWaveKey] = useState('');
  var [historyAccess, setHistoryAccess] = useState(null);
  var authUserId = props.user?.id;
  useEffect(function () {
    var active = true;
    setHistoryAccess(null);
    if (authUserId) fetchHistory({ action: 'access' }).then(function (access) {
      if (active) setHistoryAccess({ ...access, userId: authUserId });
    }).catch(function () {});
    return function () { active = false; };
  }, [authUserId]);
  var mayViewWaveHistory = !!historyAccess && historyAccess.userId === authUserId;
  // 30 Dec 2026 — the super admin's old / new switch (Invoices + dashboard). Only ever true for him, while he has the new screens on.
  var newScreensOn = useNewScreens(props.isSuperAdmin === true || !!(props.userProfile && props.userProfile.role === 'super_admin'));
  var tabs = [
    ['dashboard', '📊 Dashboard'],
    ['books_home', '🏦 Books'], // v55.83-PB — ONE home: cash in/out, match queues, bills due
    ['waiting', '🔔 Waiting for me'], // v55.83-SI — master plan build 2: what needs this person in Bills and Wires, and what is stuck
    ['nextrade', '🟦 Nextrade'], // v55.83-TW — Nextrade's own books (no Wave)
    ['rtm', '🟪 RTM'], // v55.83-TW — RTM's own books (no Wave)
    ['bills', '💸 Bills'], // v55.83-PB — vendor bills (AP): what we owe, pay from the bank feed
    ['wires', '🏦 Wires'], // v55.83-RG — wires sent: audit + AI + two-person sign-off, click → every bill paid
    ['rtm_wires', 'RTM Wires'],
    ['forecast', '📈 Forecast'], // v55.83-PD — 30/60/90 in vs out, shortages, click-through drill
    ['journals', '✍️ Journal entries'], // v55.83-SL — written by one person, approved by another, then in the ledger
    ['monthend', '📅 Month-end'], // v55.83-SK — reconcile each bank account to its statement, then close the month
    ['period_stats', '📉 Stats & Income Statement (cash)'], // v55.83-PH — Jun 1 → : invoices & bills, monthly breakdown
    ['categories', '🏷 Categories & Rules'], // v55.83-PI — own categories, learned rules, verified stamp
    ['wave_cleanup', '🧹 Wave clean-up'], // v55.83-AAI
    ['all_txns', '📑 All Transactions'], // v55.83-PW — every account, sort/filter/bulk-categorize
    ['clickbooks_reports', '📊 Financial Reports'], // v55.83-PB — P&L / balance sheet / GL from the real ledger
    ['clickbooks_admin', '⚙️ ClickBooks Admin'], // v55.83-PB — foundation/rules/migration/cutover, tucked away
    ['audit', '🧾 Audit Trail'], // v55.83-QI (Max 12:33) — who changed/matched/created/validated what, append-only
    ['company', '🏢 Company Profile'],
    ['arhistory', '📒 Customer AR History'],
    ['ledger', '📑 Customer Ledger'],
    ['customers', '👤 Customers'],
    ['invoices', '🧾 Invoices'],
    ['orders', '🚚 Orders — stage & what is missing'], // v55.83-TI (Max, Nov 16)
    ['arrival_reminders', '📨 Arrival & final-payment reminders'], // v55.83-XG (Max, 22 Nov)
    ['recon', '🔎 Order Reconciliation'], // v55.83-NV — moved from Admin: it is accounting work
    ['customers_overview', '👥 Customers overview (invoiced · paid · owed)'], // v55.83-VN (Max, Nov 19)
    ['balances', '💰 Open Balances'], // v55.83-OJ — who owes what, overdue in orange
    ['sales_report', '📈 Sales Report'], // v55.83-ON — by product + customer, avg price, shipping separate
    ['profitability', '📊 Profitability (product · customer · invoice)'], // v55.83-SY — actual bill costs, transportation charged vs paid, by release
    ['profitability_cash_flow', 'Profitability & Cash Flow'],
    ['profitability_merged', 'Profitability (new · try-out)'], // Profitability merge (4 Dec 2026, Max): both screens in one, new skin — super admin only for now
    ['pnl', '📊 P&L (typed costs)'], // v55.83-OO — effective-dated costs, profit per product/invoice, own permissions
    ['invoices_merged', 'Invoices (new · try-out)'], // Invoices merge (5 Dec 2026, Max): three invoice screens in one, logic untouched — super admin only for now
    ['all_invoices', '📚 All Invoices'], // v55.83-OQ — US/Egypt split, open+closed+drafts, nothing hidden
    ['proformas', '📄 Proformas'],
    ['purchaseorders', '📦 Purchase Orders'],
    ['review', '🏦 Bank Review & Matching'],
    // v55.83-MD — the three scattered Wave tabs (Connection / Import / Sync Center) are now ONE guided
    // "🌊 Wave" tab (WaveHub) with a Connect → Import → Review&Push step flow.
    ['wavehub', '🌊 Wave'],
  ];
  if (mayViewWaveHistory) tabs.push(['wavehistory', 'Wave History']);
  tabs.push(['archived_books', '📚 Transaction history (Wave + QuickBooks)']); // super admin only, filtered below
  // v55.83-GB — Wave Sync Center is now permission-gated: only super_admin OR a user granted
  // wave.sync.view sees the tab and can mount the screen. (Server routes already enforce the
  // specific push/import/settings permissions; this controls the screen itself.)
  var mp = props.modulePerms || {};
  var userProfile = props.userProfile; // v55.83-RG — was referenced (Audit Trail tab, wires gate) but never declared
  var isSuper = props.isSuperAdmin === true || (props.userProfile && props.userProfile.role === 'super_admin');
  var canOpenProfitability = isSuper || mp['pnl.view'] === true;
  var canOpenCashProfit = isSuper || (mp['pnl.view'] === true && mp['pnl.view_margin'] === true && mp['pnl.view_revenue'] !== false && mp['accounting.view_totals'] === true && mp['accounting.view_invoicing'] === true && mp['accounting.managerial_insight'] === true); // Max 9 Dec — + Managerial accounting insight
  var canOpenPnl = canOpenTypedPnl(isSuper, mp);
  var canOpenRtmWires = isSuper || (mp['pnl.view_revenue'] !== false && (mp['company.rtm.view'] === true || mp['company.rtm.manage'] === true) && (mp['accounting.view_totals'] === true || mp['company.rtm.wires'] === true) /* v55.83-AEH */ && (mp['bills.view'] === true || mp['bills.manage'] === true));
  tabs = tabs.filter(function (tab) {
    if (tab[0] === 'profitability_cash_flow') { return canOpenCashProfit; }
    if (tab[0] === 'profitability_merged') { return isSuper; }
    if (tab[0] === 'invoices_merged') { return isSuper; }
    if (tab[0] === 'archived_books') { return isSuper; }

    if (tab[0] === 'profitability') { return canOpenProfitability; }
    if (tab[0] === 'pnl') { return canOpenPnl; }
    if (tab[0] === 'rtm_wires') { return canOpenRtmWires; }
    return true;
  });
  // v55.83-YF — Cash on Hand is a PRIVATE account: the tab shows for the super admin or "Bank: See private accounts" (the server decides again)
  if (isSuper || mp['bank.view_private'] === true) { tabs.splice(tabs.findIndex(function (t) { return t[0] === 'balances'; }) + 1, 0, ['cash', '💵 Cash on Hand']); }
  // v55.83-SA (Max, Nov 12 07:27: "Why are people not seeing bills when they have permission") — owner / admin = every switch
  // (the permissions box says "always (admin)" and the server already agrees); the screen gates now say the same.
  var bossA = isSuper; /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  // v55.83-PW (Max): LEVEL 1 — "permission to see accounting in general".
  // The umbrella accounting.view opens the area; so does ANY specific
  // accounting permission (backward compatible). Super admin always.
  // v55.83-PZ (Max, Nov 7 11:17: "i need this organized in a better way...
  // to make sense") — tabs grouped by WHAT YOU'RE DOING, labeled rows like
  // the Books-home card groups. Order Reconciliation under SELLING (Max,
  // 11:19). Same tabs, same permissions — only the arrangement changed.
  var TAB_GROUPS = [
    ['📥 DAILY WORK — handle the money', ['books_home', 'all_txns', 'review', 'cash', 'categories', 'wave_cleanup']],
    ['🧾 SELLING — customers & what they owe', ['orders', 'arrival_reminders', 'invoices', 'all_invoices', 'proformas', 'recon', 'invoices_merged', 'customers', 'arhistory', 'ledger', 'customers_overview', 'balances']],
    ['🛒 BUYING — vendors & what we owe', ['waiting', 'bills', 'wires', 'rtm_wires', 'purchaseorders']],
    ['📊 REPORTS · SALES & CUSTOMERS', ['dashboard', 'sales_report', 'profitability', 'profitability_cash_flow', 'profitability_merged', 'pnl']],
    ['📊 REPORTS · MONEY & CASH', ['period_stats', 'forecast', 'monthend']],
    ['📊 REPORTS · LEDGER (ClickBooks)', ['clickbooks_reports', 'journals']],
    ['📚 HISTORICAL REPORTS', ['archived_books', 'wavehistory']],
    ['🏢 OTHER COMPANIES — their own books', ['nextrade', 'rtm']], // v55.83-TW (Max: three separate companies)
    ['⚙️ SYSTEM — rarely touched', ['company', 'wavehub', 'clickbooks_admin', 'audit']],
  ];
  // v55.83-RE (Max, Nov 8 15:12) — P1 "Accounting Access" is REQUIRED before
  // any other accounting permission takes effect (both hubs, one definition).
  var acctV = acctAccess(isSuper, mp, props.userProfile && props.userProfile.role);
  var hasAnyAccounting = acctV.access;
  // v55.83-RF (Max, Nov 8 15:25: "2 switches with same permissioning for both")
  // — each screen belongs to ONE hub and shows only with that hub's switch;
  // P2/P3 rules are identical inside both. The audit trail serves either hub.
  function hubAllows(k) { var h = screenHub(k); return h === 'ktc' ? acctV.ktc : h === 'wave' ? acctV.wave : acctV.access; }

  var canWaveSync = isSuper || mp['wave.sync.view'] === true;
  var clickbooksEnabled = process.env.NEXT_PUBLIC_CLICKBOOKS_US_ENABLED === 'true';
  var workflowsEnabled = clickbooksEnabled && process.env.NEXT_PUBLIC_CLICKBOOKS_US_WORKBENCH_ENABLED === 'true';
  var reportsEnabled = clickbooksEnabled && process.env.NEXT_PUBLIC_CLICKBOOKS_US_REPORTS_ENABLED === 'true';
  var cutoverEnabled = clickbooksEnabled && process.env.NEXT_PUBLIC_CLICKBOOKS_US_CUTOVER_ENABLED === 'true';
  var canClickbooks = financialAccess.canViewFullDashboard === true || financialAccess.isVerifiedSuperAdmin === true;
  var canLedgerly = financialAccess.canViewFullDashboard === true || financialAccess.canViewBankBalances === true;
  if (!hasAnyAccounting) {
    if (billTarget && props.permsReady === false) { return <p role="status" className="m-6 p-4 text-sm font-bold" style={{ background: '#ffffff', color: '#0f172a', maxWidth: 560 }}>{billOpening(billTarget)}</p>; } // the switches are still being read
    return <div className="p-6"><div className="rounded-xl p-4 text-sm" style={{ background: '#ffffff', border: '1px solid #e2e8f0', color: '#334155', maxWidth: 560 }}>
      {billTarget && <p className="font-bold mb-1" style={{ color: '#991b1b' }}>{noBillsAccess(billTarget)}</p>}
      <b>Accounting is locked for your account.</b> Ask an admin for <b>P1a · ClickBooks (KTC Hub) Access</b> and/or <b>P1b · Wave Hub Access</b> in Settings → 🏦 Banking & Accounting Access — every other accounting permission takes effect only with one of them.</div></div>;
  }
  // 30 Dec 2026 (Max: "there's too much invoices ... one professional, precise place") — while the super admin has the new Invoices on,
  // the three other invoice lines leave HIS strip: all three are inside the new screen. The screens stay (a saved link still opens them).
  if (newScreensOn) { tabs = tabs.filter(function (tab) { return NEW_INVOICES_REPLACES.indexOf(tab[0]) < 0; }); }
  // v55.83-RF — never render a screen of a hub this user has no switch for (deep links, card jumps)
  if (sub === 'pnl' && !canOpenPnl && canOpenProfitability) { sub = 'profitability'; }
  var billRefused = sub === 'bills' && !hubAllows('bills') && !!billTarget; // never another screen without a word
  if (!hubAllows(sub) || (sub === 'profitability_cash_flow' && !canOpenCashProfit) || (sub === 'profitability_merged' && !isSuper) || (sub === 'invoices_merged' && !isSuper) || (sub === 'profitability' && !canOpenProfitability) || (sub === 'pnl' && !canOpenPnl)) {
    sub = acctV.ktc ? 'books_home' : 'dashboard';
  }
  var mayOpenLine = hubAllows('review') && canViewBank(isSuper, mp) && (isSuper || mp['pnl.view_revenue'] !== false); // a payment of an invoice opens its bank line: the same rule as the tab Bank Review
  const AccountingNavigation = sub === 'bills' ? 'details' : 'div';
  return (
    <div>
      {!props.frameNav && <AccountingNavigation open={sub === 'bills' ? true : undefined} className={(sub === 'bills' ? 'px-3 py-2' : 'p-3') + ' border-b border-slate-800'}>
        {sub === 'bills' && <summary className="cursor-pointer py-1 text-xs font-semibold text-slate-300">Accounting navigation</summary>}
        {TAB_GROUPS.map(function (g) {
          var keep = {};
          tabs.filter(function (t) { return hubAllows(t[0]) && (isSuper || mp['pnl.view_revenue'] !== false || t[0] === 'profitability' || t[0] === 'pnl') /* v55.83-XK — a researcher sees only Profitability and P&L (the server refuses the rest) */ &&(t[0] !== 'clickbooks_reports' || (reportsEnabled && canClickbooks)) && (t[0] !== 'clickbooks_admin' || (clickbooksEnabled && financialAccess.isVerifiedSuperAdmin === true)) && (t[0] !== 'bills' || bossA || mp['bills.view'] === true || mp['bills.manage'] === true) && (t[0] !== 'journals' || bossA || mp['journals.prepare'] === true || mp['journals.approve'] === true) && (t[0] !== 'waiting' || bossA || mp['bills.view'] === true || mp['bills.manage'] === true || mp['wires.view'] === true || mp['wires.prepare'] === true || mp['wires.signoff'] === true || mp['wires.send'] === true) && (t[0] !== 'wires' || isSuper || mp['wires.view'] === true || mp['wires.prepare'] === true || mp['wires.signoff'] === true || mp['wires.send'] === true) && (t[0] !== 'forecast' || acctV.access) && (t[0] !== 'period_stats' || acctV.access) && (t[0] !== 'categories' || bossA || mp['bank.classify'] === true) && (t[0] !== 'all_txns' || bossA || mp['bank.classify'] === true) && (t[0] !== 'audit' || bossA || mp['audit.view'] === true) && (t[0] !== 'nextrade' || isSuper || mp['company.nextrade.view'] === true || mp['company.nextrade.manage'] === true) && (t[0] !== 'rtm' || isSuper || mp['company.rtm.view'] === true || mp['company.rtm.manage'] === true) && (t[0] !== 'orders' || bossA || mp['orders.monitor'] === true || mp['orders.manage'] === true); }).forEach(function (t2) { keep[t2[0]] = t2[1]; });
          var items = g[1].filter(function (k) { return keep[k]; });
          if (!items.length) { return null; }
          return <div key={g[0]} className="mb-1.5">
            <div className="text-[9px] font-extrabold uppercase tracking-wider mb-0.5" style={{ color: '#64748b' }}>{g[0]}</div>
            <div className="flex flex-wrap gap-1">
              {items.map(function (k) {
                return <button key={k} onClick={function () { pickTab(k); }}
                  className={'px-3 py-1.5 text-xs rounded font-bold ' + (sub === k ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700')}>
                  {keep[k]}
                </button>;
              })}
            </div>
          </div>;
        })}
      </AccountingNavigation>}
      {sub !== 'profitability_cash_flow' && sub !== 'wavehistory' && sub !== 'archived_books' && sub !== 'books_home' && sub !== 'nextrade' && sub !== 'rtm' && sub !== 'bills' && sub !== 'wires' && sub !== 'rtm_wires' && sub !== 'waiting' && sub !== 'monthend' && sub !== 'journals' && sub !== 'forecast' && sub !== 'period_stats' && sub !== 'categories' && sub !== 'all_txns' && sub !== 'clickbooks_reports' && sub !== 'clickbooks_admin' && <div className="px-3 pt-3" style={newScreensOn && (sub === 'invoices' || sub === 'dashboard') && (!waveKey || waveKey === 'all') ? { display: 'none' } : undefined}>
        <WaveBusinessFilter onChange={function (b) { setWaveKey(b || ''); }} />
      </div>}
      {/* v55.83-SO — the obvious way back after a quick jump, or after arriving from another part of the Hub */}
      {((back && back.sub !== sub) || props.onReturn) && <div className="px-3 pt-3 flex items-center gap-2 flex-wrap">
        {back && back.sub !== sub && <button onClick={goBack} className="px-4 py-2 rounded-lg text-[13px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #1d4ed8' }}>← Back to {back.label || labelOfSub(tabs, back.sub)}</button>}
        {back && back.sub !== sub && back.note && <span className="text-[12px] font-bold px-2 py-1 rounded" style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #f59e0b' }}>{'What to do here: ' + back.note}</span>}
        {!(back && back.sub !== sub) && props.onReturn && <button onClick={props.onReturn} className="px-4 py-2 rounded-lg text-[13px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #1d4ed8' }}>← Back to {props.returnLabel || 'where you were'}</button>}
        {!(back && back.sub !== sub) && props.onReturn && props.returnNote && <span className="text-[12px] font-bold px-2 py-1 rounded" style={{ background: '#fef3c7', color: '#78350f', border: '1px solid #f59e0b' }}>{'What to do here: ' + props.returnNote}</span>}
        <span className="text-[11px]" style={{ color: '#cbd5e1' }}>Your filters and place are kept.</span>
      </div>}
      {billRefused && <p role="status" className="mx-3 mt-3 px-3 py-2 text-[13px] font-bold" style={{ background: '#ffffff', color: '#991b1b', border: '1px solid #991b1b' }}>{noBillsAccess(billTarget)}</p>}
      {alive('dashboard') && <div style={shown('dashboard')}><DashboardScreen key={'acct-dash|' + waveKey} {...props} onOpenBankReview={function () { goFrom('review'); }} onGoInvoices={function () { goFrom('invoices'); }} onGoNew={goFrom} /></div>}
      {alive('books_home') && <div className="p-3" style={shown('books_home')}><BooksHomeTab {...props} onGo={goFrom} /></div>}
      {alive('waiting') && <div className="p-3" style={shown('waiting')}><WaitingTab {...props} onGo={goFrom} onOpenBill={openBillFrom} /></div>}
      {sub === 'monthend' && <div className="p-3"><MonthEndTab /></div>}
      {sub === 'journals' && <div className="p-3"><JournalEntriesTab /></div>}
      {alive('nextrade') && <div className="p-3" style={shown('nextrade')}><CompanyBooksTab key="nextrade" company="nextrade" active={sub === 'nextrade'} userProfile={props.userProfile} toast={props.toast} canManage={isSuper || mp['company.nextrade.manage'] === true} canCreateKtcCategory={isSuper || mp['bank.classify'] === true || mp['bills.manage'] === true} onOpenCostGroup={canOpenProfitability && hubAllows('profitability') ? openCostGroup : undefined} /></div>}
      {sub === 'rtm' && <div className="p-3"><CompanyBooksTab key="rtm" company="rtm" userProfile={props.userProfile} toast={props.toast} canManage={isSuper || mp['company.rtm.manage'] === true} /></div>}
      {(sub === 'bills' || (sub === 'wires' && wirePreset && back?.sub === 'bills')) && <div className="p-1 sm:p-2" style={shown('bills')}><BillsTab {...props} active={sub === 'bills'} warehousePreset={wcPreset && { ...wcPreset, onBack: goBack }} openBillTarget={jumpBill || linkBill || feedBill ? billTarget : null} openedFromLabel={jumpBill ? back.label || labelOfSub(tabs, back.sub) : linkBill ? 'a link from the warehouse' : feedBill ? 'your work feed' : ''} fundsTarget={fundsTarget} wholeListAsk={billsHome} /></div>}
      {sub === 'wires' && <div className="p-3"><WiresTab {...props} wirePreset={wirePreset} onBackToBills={wirePreset && back?.sub === 'bills' ? goBack : null} openWire={!back && (props.onReturn || wireOpen?.fromWarehouseCheck) ? wireOpen : null} onOpenBill={openBillFrom} vendorBalancesOnReturn={vendorBalancesReturn} onOpenRtmWires={canOpenRtmWires ? function () { goFrom('rtm_wires'); } : null} /></div>}
      {sub === 'rtm_wires' && canOpenRtmWires && <div className="p-3"><CompanyBooksTab key="rtm_wires" company="rtm" rtmWirePortal userProfile={props.userProfile} toast={props.toast} canManage={isSuper || mp['company.rtm.manage'] === true} onOpenBill={openBillFrom} vendorBalancesOnReturn={vendorBalancesReturn} onOpenWires={() => goFrom('wires')} /></div>}
      {alive('forecast') && <div className="p-3" style={shown('forecast')}><CashForecastTab {...props} onGo={goFrom} /></div>}
      {alive('period_stats') && <div className="p-3" style={shown('period_stats')}><PeriodStatsTab {...props} onGo={goFrom} /></div>}
      {sub === 'categories' && <div className="p-3"><ExpenseRulesTab {...props} /></div>}
      {sub === 'wave_cleanup' && <div className="p-3"><KtcWorklistsTab {...props} onOpenBankReview={function (txnId) { setReviewTxn({ id: txnId, n: Date.now() }); goFrom('review', { backLabel: 'Wave clean-up', note: 'Link this payment to its invoice, then press Back.' }); }} /></div>}
      {alive('all_txns') && <div className="p-3" style={shown('all_txns')}><AllTransactionsTab {...props} onGo={goFrom} /></div>}
      {sub === 'clickbooks_reports' && reportsEnabled && canClickbooks && <ClickBooksUSReports {...props} onGo={goFrom} />}
      {sub === 'clickbooks_admin' && clickbooksEnabled && <ClickBooksAdmin workflowsEnabled={workflowsEnabled} cutoverEnabled={cutoverEnabled} canClickbooks={canClickbooks} />}
      {sub === 'audit' && <div className="p-3"><AuditTrailTab userProfile={userProfile} isSuperAdmin={isSuper} /></div>}
      {sub === 'company' && <CompanyProfileTab {...props} />}
      {alive('arhistory') && <div style={shown('arhistory')}><AccountingCustomerHistory key={'acct-arh|' + waveKey} {...props} onGo={goFrom} /></div>}
      {sub === 'ledger' && <CustomerLedger key={'acct-led|' + waveKey} {...props} />}
      {sub === 'customers' && <AccountingCustomersTab key={'acct-cus|' + waveKey} {...props} />}
      {alive('invoices') && <div style={shown('invoices')}><InvoicesScreen key={'acct-inv|' + waveKey} {...props} defaultMode="invoices" onOpenBankLine={mayOpenLine ? openPaymentLine : null} onGoNew={goFrom} /></div>}
      {sub === 'recon' && <NexttradeReconciliation {...props} />}
      {sub === 'customers_overview' && <CustomersOverviewTab {...props} onGo={goFrom} />}
      {sub === 'balances' && <OpenBalancesTab {...props} />}
      {sub === 'cash' && <div className="p-3"><CashOnHandPanel userProfile={props.userProfile} toast={props.toast} /></div>}
      {sub === 'sales_report' && <SalesReportTab {...props} />}
      {sub === 'pnl' && <PnLTab {...props} />}
      {alive('orders') && <div className="p-3" style={shown('orders')}><OrderMonitorTab {...props} onGo={goFrom} onOpenBill={hubAllows('bills') && (bossA || (mp['pnl.view_revenue'] !== false && (mp['bills.view'] === true || mp['bills.manage'] === true))) ? openBillFrom : null} /></div>}
      {sub === 'arrival_reminders' && <div className="p-3"><ArrivalRemindersTab {...props} /></div>}
      {/* v55.83-ZN — kept alive (hidden) while a fix is made on another screen, so "← Back to the fix list" returns to the same period and row */}
      {alive('profitability') && canOpenProfitability && hubAllows('profitability') && <div className="p-3" style={shown('profitability')}><ProfitabilityTab {...props} onGo={goFrom} onOpenBill={openBillFrom} costGroupTarget={costGroupTarget} /></div>}
      {alive('profitability_cash_flow') && canOpenCashProfit && <div className="p-3" style={shown('profitability_cash_flow')}><ProfitabilityCashFlowTab {...props} active={sub === 'profitability_cash_flow'} onGo={goFrom} onOpenBill={openBillFrom} onOpenCostGroup={canOpenProfitability && hubAllows('profitability') ? openCostGroup : undefined} /></div>}
      {alive('profitability_merged') && isSuper && <div className="p-3" style={shown('profitability_merged')}><ProfitabilityMergedTab {...props} active={sub === 'profitability_merged'} onGo={goFrom} onOpenBill={openBillFrom} onOpenCostGroup={canOpenProfitability && hubAllows('profitability') ? openCostGroup : undefined} /></div>}
      {alive('invoices_merged') && isSuper && <div style={shown('invoices_merged')}><InvoicesMergedTab key={'acct-im|' + waveKey} {...props} onGo={goFrom} onOpenBankLine={mayOpenLine ? openPaymentLine : null} /></div>}
      {alive('all_invoices') && <div style={shown('all_invoices')}><BusinessBooksTab {...props} onGo={goFrom} /></div>}
      {sub === 'proformas' && <AccountingInvoicesTab key={'acct-pf|' + waveKey} {...props} defaultMode="proformas" />}
      {sub === 'purchaseorders' && <PurchaseOrdersTab {...props} />}
      {sub === 'review' && <BankReviewTab key={'acct-rev|' + waveKey + (reviewTxn ? '|' + reviewTxn.n : '')} {...props} deepLink={reviewTxn ? { sub: 'review', txnId: reviewTxn.id, fromPayment: reviewTxn.from || null } : props.deepLink} onBack={back ? goBack : (props.onReturn || null)} backLabel={back ? back.label || labelOfSub(tabs, back.sub) : (props.returnLabel || '')} />}
      {sub === 'wavehub' && <WaveHub key={'acct-wavehub|' + waveKey} {...props} waveKey={waveKey} canWaveSync={canWaveSync} initialWaveStep={_initWaveStep} />}
      {sub === 'wavehistory' && mayViewWaveHistory && <WaveHistoryTab mayManage={historyAccess.mayManage} />}
      {sub === 'archived_books' && isSuper && <div className="p-3"><KtcWaveArchivePanel picker /></div>}
    </div>
  );
}

// v55.83-SO — the plain name of a screen for the Back button (the tab label without its icon)
export function labelOfSub(tabs, k) {
  var hit = null;
  (tabs || []).forEach(function (t) { if (t && t[0] === k) { hit = t[1]; } });
  return hit ? String(hit).replace(/^[^A-Za-z0-9]+/, '').trim() : 'the previous screen';
}

// v55.83-PB — the four engine-room ClickBooks screens live behind ONE admin tab
// (Max: "what is this shit with the tabs of clickbook. just useless shit").
// Daily value lives in 🏦 Books and 📊 Financial Reports; this is the machinery.
function ClickBooksAdmin(props) {
  var [view, setView] = useState('foundation');
  var views = [
    ['foundation', 'Foundation audit'],
    ['workflows', 'Rules & Migration'],
    ['cutover', 'Parallel & Cutover'],
  ];
  return (
    <div className="p-3">
      <div className="flex gap-1 mb-3">
        {views.map(function (v) {
          if (v[0] === 'workflows' && !props.workflowsEnabled) { return null; }
          if (v[0] === 'cutover' && !props.cutoverEnabled) { return null; }
          return (
            <button key={v[0]} onClick={function () { setView(v[0]); }}
              className={'px-3 py-1.5 text-xs rounded font-bold ' + (view === v[0] ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700')}>
              {v[1]}
            </button>
          );
        })}
      </div>
      {view === 'foundation' && <ClickBooksUSCore canView={props.canClickbooks} />}
      {view === 'workflows' && props.workflowsEnabled && <ClickBooksUSWorkflows />}
      {view === 'cutover' && props.cutoverEnabled && <ClickBooksUSCutover />}
    </div>
  );
}
