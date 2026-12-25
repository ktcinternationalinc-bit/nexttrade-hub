'use client';
// v55.83-SY — Accounting > 📊 Profitability (product · customer · invoice). Max, Nov 16 2026.
// NOT the cash report: dated by invoice date, includes unpaid invoices and bills, a standard inbound allowance and
// labelled estimates. Every number here is worked out by lib/profitability.js on the server; this screen only shows it
// and lets a person make the REPORT decisions (names that belong together, units, pricing basis, …).
// Nothing on this screen changes an invoice, a bill, inventory or the ledger.
// All colours are inline: the dark theme repaints the bg-white class, which is how the Stats table became unreadable.
import { useAccountingRefresh } from './CategoryPicker';
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom'; // v55.83-UM — full screen above the Hub header
import WarehouseShippingPanel from './WarehouseShippingPanel'; // v55.83-TG
import { supabase } from '../lib/supabase'; // v55.83-TG
import InvoicePeek from './InvoicePeek'; // v55.83-VG — view the invoice from this page (edit opens the Invoices screen)
import { filterRowsBySearch } from '../lib/profitability-search'; // v55.83-VG — the search box
import { bucketOf, bucketsBetween, periodBreakdown, linesToFix, openTasks, formulaFixes, returnVerdict, addPeriodCell, blankPeriodRow, settlePeriodRow, avgProfitPerUnit } from '../lib/pnl-period';
import { runReportLoad } from '../lib/report-load'; // v55.83-ZQ
import FixChips from './FixChips'; // v55.83-WN — each missing thing on a line is a button that jumps to where it is fixed
import { needCategoryList, pickerState, pickableCategories, currentCategoryOf, categoryLabel, samePick } from '../lib/cat-picker-state'; // v55.83-WR — the category menu loads in the pop-up too
import AvgProfitCell from './AvgProfitCell'; // v55.83-WK — average profit per unit, never from an unknown profit
import CustomerBalances, { BalanceCell } from './CustomerBalances'; // v55.83-WY — held for / still owed by each customer, today, not in profit
import { balanceOfCustomer } from '../lib/customer-balances';
import UndoPickBar from './UndoPickBar'; // v55.83-WS — undo the last category pick
import { keepUndoBar, undoChangedSomething } from '../lib/undo-bar-state'; // v55.83-WS — the Undo bar stays only when the undo can be finished
import CombinedShippingNote from './CombinedShippingNote'; // v55.83-VS — neutral note: a combined transportation cost is known, nothing to fix
import ProfitabilityStockInOut from './ProfitabilityStockInOut'; // Max 9 Dec 2026 — In & out: bought, scanned, sold, left, worth, future profit
import InboundTruckingView from './InboundTruckingView'; // v55.83-VR — Kronos freight against pounds received (tracking only)
import { expenseScope, expenseRequests, pendingRequests, loadExpensePeriods, totalExpenses, finalPnl, expensesOffReason } from '../lib/pnl-expenses'; // v55.83-VQ — expense columns and the final P&L per period
import ProfitabilityMonthly from './ProfitabilityMonthly'; // Profitability merge (4 Dec 2026) — average price and cost per month
import KeepYardsPreview from './KeepYardsPreview'; // v55.83-VX — before / after of keeping a description in yards
import ExtraReportLine from './ExtraChargesReport'; // v55.83-AJH — extras above the estimates: charged to customers, or paid by KTC (information only)
import BillPeek from './BillPeek'; // v55.83-VY — a bill paid from RTM / NextTrade funds, opened on top
import ExpenseDetail from './ExpenseDetail'; // v55.83-VT — what is behind one expense figure
import PnlFormula from './PnlFormula'; // v55.83-VT — the formula of a row, with its numbers
import { readWideView, writeWideView } from '../lib/wide-view'; // Max 8 Dec 2026 — Wide view: the page uses the whole window
import PeriodPaidComparison, { negativeInk } from './PeriodPaidComparison';
import { combinePaidComparisons } from '../lib/period-paid-comparison';
import { pnlFormula, periodInvoices } from '../lib/pnl-expense-detail';
import { rtmAdjust, foldUnc } from './PeriodStatsTab'; // v55.83-VQ — the Income Statement's own real-cost rule (one copy) // v55.83-VL — P&L by period: periods and the breakdown of one period
import { bankSessionHeaders } from '../lib/bank-visibility-client'; // 4 Dec 2026 — put a customer credit on an invoice (bank-write apply_credit / unapply_credit)
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WQ — every accounting call carries the signed-in person's token
import { singleLineWords } from '../lib/category-clear-words'; // v55.83-XU (Codex 20:34)
import { KTC_EXPENSES_CHANGED, notifyKtcExpensesChanged } from '../lib/expense-report-events';

var INK = '#0f172a'; var SUB = '#475569'; var LINE = '#e2e8f0';
// v55.83-TC (Max, Nov 16: "you need a bottom and side scroll bar to move within the square") — the Hub's dark theme draws 6 px white
// scroll bars, invisible on these white tables. These are grey, 14 px, always there.
var SCROLL_CSS = '.pl-scroll{scrollbar-width:auto;scrollbar-color:#94a3b8 #e2e8f0}.pl-scroll::-webkit-scrollbar{width:14px;height:14px}.pl-scroll::-webkit-scrollbar-track{background:#e2e8f0}.pl-scroll::-webkit-scrollbar-thumb{background:#94a3b8;border-radius:7px;border:3px solid #e2e8f0}.pl-scroll::-webkit-scrollbar-thumb:hover{background:#64748b}.pl-scroll::-webkit-scrollbar-corner{background:#e2e8f0}' +
  // Max 8 Dec 2026 — every figure on one line (no 8-line stacks); the description, Needs attention and the drill-down panel wrap on purpose
  '.pl-cells td,.pl-cells th{white-space:nowrap}.pl-cells td.pl-wrap,.pl-cells th.pl-wrap{white-space:normal}';
function fmt(n) { if (n === undefined) { return '🔒'; } return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } // v55.83-XK — undefined = hidden by the server (🔒), never 0
function usd(n) { return n === undefined ? '🔒' : '$' + fmt(n); } // Keep hidden values redacted; format visible amounts without recursion.
function pf(n) { return n === undefined ? '🔒 hidden' : usd(n); } // v55.83-TG — profit hidden without 'P&L: See profit & margin'
function fmt0(n) { return (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 0 }); }
function fmt4(n) { return n === undefined ? '🔒' : n === null ? '—' : '$' + Number(n).toFixed(4); } // v55.83-XK — 🔒 when hidden

var FLAG_WORDS = {
  basis_missing: 'Pricing basis not set (EXW / CNF / trucking included)',
  transport_not_separated: 'Transportation not separated from the price',
  release_missing: 'No release number on the invoice',
  release_split_missing: 'Invoice is on two releases — pounds per release not entered',
  unit_unknown: 'Unit not set (pounds, kilograms, tons, yards or linear metres)',
  cost_missing: 'Goods cost missing',
  cost_manual: 'Goods cost typed by hand',
  cost_assumed_before_first_purchase: 'Sold before our first supplier bill for it — cost taken from the first 90 days of purchases on record (assumed bought earlier at that price)', // v55.83-TJ
  purchase_line_without_cost: 'A linked supplier bill line has no cost on it',
  no_bill_description_linked: 'No supplier bill description linked to this product',
  not_grouped_no_cost_source: 'Not in a product group, so no cost source',
  outbound_bill_missing: 'Outbound transportation bill missing',
  outbound_estimate: 'Outbound transportation is an ESTIMATE',
  allocation_unresolved_missing_weight: 'A split could not be made — a product has no weight',
  embedded_exceeds_goods: 'Transportation entered is more than the goods on the invoice',
  manual_transport_ignored_not_inclusive: 'A typed transportation amount was ignored (invoice is not CNF / trucking included)',
  bill_line_unit_unknown: 'A linked supplier bill line has no usable unit',
  brokerage_bill_on_non_houston_release: 'Brokerage / bonded bill is on a release that is not Houston',
  bill_split_unresolved: 'A bill could not be split between its releases',
  release_sold_more_than_billed: 'More was sold on this release than the supplier bill shows — cost stretched at the bill rate, check the weights', // D3 (Max 9 Dec)
  transport_bill_not_marked_outbound: 'A trucking / shipping bill on this release is not marked OUTBOUND, so it was not counted',
  service_bill_on_release_not_counted: 'An Other services bill is tied to this shipment and is NOT in its profit yet', // v55.83-ZY (Codex ZY-01)
  two_trucking_bills_on_one_release: 'TWO trucking bills on one release (only one is allowed)',
  warehouse_cost_not_usable: 'The warehouse has this release but its shipping cost cannot be used yet (a part is missing, or two orders share the release)', // v55.83-TG
  basis_not_stated_on_invoice: 'The invoice does not say CNF or EXW — basis guessed by the rule, please check', // v55.83-TG
  headliner_and_foam: 'A line says both headliner and foam. It is counted as HEADLINER (1.25 lb per yard), not foam (3 lb) — fix the name if that is wrong', // v55.83-VQ
  foam_evidence_conflict: 'A line says both “no foam” and foam (product name vs description). It is counted as NOT foam (2.5 lb per yard) — fix the name if it is foam', // v55.83-UZ
  basis_assumed_from_shipping_line:'The invoice has a shipping line, so shipping is taken as charged on that line — NOT inside the goods price (Max’s rule). Set CNF/EXW on the invoice to confirm', // v55.83-TJ
  basis_exw_without_shipping_line: 'EXW, but the invoice has no shipping charge line and the warehouse shows shipping costs', // v55.83-TG
  basis_set_differs_from_invoice_text: 'The basis set in the Hub differs from what the invoice text says (CNF / EXW)', // v55.83-TG
  basis_invoice_says_both_cnf_and_exw: 'The invoice text mentions both CNF and EXW', // v55.83-TG
  own_transport_but_invoice_charges_shipping: 'Warehouse looks like customer’s own transport, but the invoice charges shipping', // v55.83-TG
  shipping_charged_below_cost_plus_7pct: 'Shipping charged on the invoice is less than our shipping cost + 7%', // v55.83-TG
  exw_but_shipping_cost_on_release: 'EXW with no shipping line, but we have a shipping cost on this release', // v55.83-TG
  cnf_separate_without_shipping_line: 'Set as “CNF, separate shipping line”, but the invoice has no shipping line', // v55.83-TG
  shipping_markup_not_checkable: 'Shipping line present, but our shipping cost is not known yet — the 7% check waits', // v55.83-TG
  invoice_shipping_estimates_differ: 'Invoices on the same release give different shipping-cost estimates — the largest is used', // v55.83-TG
  invoice_shipping_estimate_split_unresolved: 'An invoice on several releases has a shipping estimate, but a release has no pounds — it cannot be split, so it is not used' // v55.83-TG
};
var BASIS_WORDS = { EXW: 'EXW', CNF: 'CNF', TRUCKING_INCLUDED: 'Trucking included' };
var UNIT_WORDS = { lb: 'pounds', kg: 'kilograms', t: 'tons', yd: 'yards', lm: 'linear metres' }; // v55.83-TA — + tons (1 ton = 1,000 kg = 2,204.62 lb) // v55.83-SZ — + kilograms (1 kg = 2.20462 lb)
var COLS = [['goods_revenue', 'Goods revenue'], ['transport_revenue', 'Transport charged'], ['base_cost', 'Goods cost'], ['commission', 'Commission'], ['inbound_allowance', 'Inbound allowance'], ['outbound_cost', 'Outbound transport'], ['bonded', 'Bonded / brokerage']];

export default function ProfitabilityTab(props) {
  var feedTask = props.deepLink?.profitabilityTask;
  var userProfile = props.userProfile;
  var toast = props.toast || { success: function () {}, error: function () {} };
  var s1 = useState(props.costGroupTarget?.from || '2026-06-01'); var from = s1[0]; var setFrom = s1[1];
  var s2 = useState(props.costGroupTarget?.to || ''); var to = s2[0]; var setTo = s2[1];
  var s3 = useState(null); var data = s3[0]; var setData = s3[1];
  var s4 = useState(false); var busy = s4[0]; var setBusy = s4[1];
  var sEF = useState(true); var onlyDiff = sEF[0]; var setOnlyDiff = sEF[1]; // v55.83-TG — Estimate vs Final: show only differences
  var s5 = useState(props.costGroupTarget ? 'setup' : feedTask ? 'period' : (props.view || 'product')); var view = s5[0]; var setViewRaw = s5[1];
  // Profitability merge (4 Dec 2026): the merged screen drives the view from its own tabs (props.view) and hears every jump made
  // inside (a fix button opening Set-up or Containers) through props.onViewChange, so its tab follows. Without these props: as before.
  var onViewChange = props.onViewChange; var setView = function (v) { setViewRaw(v); if (onViewChange) { onViewChange(v); } };
  useEffect(function () { if (props.view && props.view !== view) { setViewRaw(props.view); } }, [props.view]); // eslint-disable-line react-hooks/exhaustive-deps
  var [costGroupError, setCostGroupError] = useState('');
  var [costGroupNotice, setCostGroupNotice] = useState('');
  var focusedCostGroup = useRef(null);
  // v55.83-VG (Max, Nov 19: "need a search on this page" · "click on the view invoice and see a copy of the invoice and edit it from there")
  var sQ = useState(''); var searchQ = sQ[0]; var setSearchQ = sQ[1];
  // D1 (Max 9 Dec) — "you have to also advise that there is no data on how to fix it. Take us right there": the invoice list showing
  // only the sales left out of the profit because a cost has no figure at all
  var mO = useState(false); var missingOnly = mO[0]; var setMissingOnly = mO[1];
  var sPk = useState(null); var peekId = sPk[0]; var setPeekId = sPk[1];
  var onGo = props.onGo || function () {};
  var s6 = useState(null); var open = s6[0]; var setOpen = s6[1];
  var s7 = useState({}); var pick = s7[0]; var setPick = s7[1];
  var s8 = useState(''); var groupName = s8[0]; var setGroupName = s8[1];
  var s9 = useState(''); var addTo = s9[0]; var setAddTo = s9[1];
  var s10 = useState(null); var linkFor = s10[0]; var setLinkFor = s10[1];
  var s11 = useState({}); var billPick = s11[0]; var setBillPick = s11[1];
  var s12 = useState(''); var billQ = s12[0]; var setBillQ = s12[1];
  var s13 = useState({}); var draft = s13[0]; var setDraft = s13[1];
  var s14 = useState(''); var nameQ = s14[0]; var setNameQ = s14[1];
  var s15 = useState(false); var showWarn = s15[0]; var setShowWarn = s15[1];
  // v55.83-UI (Max, Nov 18: "more professional ... extra text on hover ... a scroll bar to move left to right ... show more of the screen")
  var sAb = useState(false); var showAbout = sAb[0]; var setShowAbout = sAb[1];
  var sFull = useState(false); var full = sFull[0]; var setFull = sFull[1];
  // Max 8 Dec 2026 ("need to be able to pull the screen out to see the entire page") — Wide view lifts the Hub's 1280 px page cap on
  // this screen (page.jsx listens); on by default, remembered in this browser. costOpen: the "Cost from" bills folded out per line.
  var sWide = useState(true); var wideOn = sWide[0]; var setWideOn = sWide[1];
  useEffect(function () { setWideOn(readWideView()); }, []);
  function toggleWide() { var on = !wideOn; setWideOn(on); writeWideView(on); }
  var sCostOpen = useState({}); var costOpen = sCostOpen[0]; var setCostOpen = sCostOpen[1];
  var topBar = useRef(null); var topInner = useRef(null); var tableBox = useRef(null); 
  // v55.83-UI (Max: "2 layers ... when we scroll the second layer that starts with invoice disappears") — the shipments header sticks
  // right UNDER the main header while its shipments are on screen; outerHead measures how tall the main header is
  var outerHead = useRef(null); var sHH = useState(44); var headH = sHH[0]; var setHeadH = sHH[1];
  useEffect(function () { // the top scroll bar is as wide as the table, so it moves it left / right from the top
    function size() { if (topInner.current && tableBox.current && topBar.current) { var tb = tableBox.current; topInner.current.style.width = Math.max(0, tb.scrollWidth - tb.clientWidth + topBar.current.clientWidth) + 'px'; } if (outerHead.current) { var hh = outerHead.current.offsetHeight || 44; if (hh !== headH) { setHeadH(hh); } } }
    size(); var t = setTimeout(size, 300); window.addEventListener('resize', size);
    return function () { clearTimeout(t); window.removeEventListener('resize', size); };
  });
  useEffect(function () { if (!full) { return undefined; } function esc(e) { if (e.key === 'Escape') { setFull(false); } } window.addEventListener('keydown', esc); return function () { window.removeEventListener('keydown', esc); }; }, [full]);
  // v55.83-VQ (Max, Nov 19: in full screen, “type it” / identifying a product "takes me to a screen where I can't move. I'm frozen") —
  // those buttons open Containers or Set-up, which have no full-screen table and no Exit button, while full screen stayed ON and
  // kept the page locked. Full screen now ends the moment the view is one that has no full-screen table.
  var FULL_VIEWS = ['product', 'customer', 'invoice', 'period'];
  useEffect(function () { if (full && FULL_VIEWS.indexOf(view) < 0) { setFull(false); } }, [view, full]);
  // v55.83-UM (Codex UI P2) — no guard flag: copy the left position only when it differs, so a vertical-only scroll can never
  // swallow the next horizontal move; the copied scroll fires back once, finds the positions equal and stops
  function syncFrom(src, dst) { if (!src.current || !dst.current) { return; } var x = src.current.scrollLeft; if (Math.abs(dst.current.scrollLeft - x) < 1) { return; } dst.current.scrollLeft = x; }
  // full screen: the page behind does not scroll, the focus moves to the exit button and comes back after
  var fullBtn = useRef(null);
  useEffect(function () { if (fullBtn.current) { try { fullBtn.current.focus(); } catch (eF) {} } if (!full) { return undefined; } var prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return function () { document.body.style.overflow = prev; }; }, [full]);
  var s16 = useState('month'); var pGran = s16[0]; var setPGran = s16[1]; // v55.83-TN — P&L by period: week / month / quarter / year
  var s18 = useState(feedTask?.month || null); var pOpen = s18[0]; var setPOpen = s18[1];
  var s17 = useState('all'); var pPre = s17[0]; var setPPre = s17[1]; // v55.83-TN — release prefix: all / 1001 / 1002 / 1003 / other
  // v55.83-VQ (Max, Nov 19: "where are the rest of the columns and the total final pnl per month") — each period's expenses come from
  // the Income Statement (period_stats), asked for exactly the days of that period that are INSIDE this report. The rules of what is
  // asked, what an answer means and what the total is are in src/lib/pnl-expenses.js (tested); this only keeps the answers.
  // (Codex 22:20 / 22:35): the dates are the report's own; every period of the report is asked, also one with no sales; a new
  // report, grouping or person throws the old answers away and ignores late ones; a failed period can be asked again.
  var s19 = useState({}); var pExp = s19[0]; var setPExp = s19[1];
  var [comparisonKey, setComparisonKey] = useState(null);
  var [expenseBasis, setExpenseBasis] = useState('bank');
  var s20 = useState({ from: '', to: '' }); var applied = s20[0]; var setApplied = s20[1]; // the dates the report on screen was loaded with
  var expGen = useRef(0); var expAuto = useRef(-1);
  var s21 = useState({ busy: false, report: null, error: '' }); var inb = s21[0]; var setInb = s21[1]; var inbGen = useRef(0); // v55.83-VR — inbound trucking tracker
  // v55.83-VT (Max, Nov 20: "click on expenses to see the underlying" · "for me to change if necessary" · "formula ... in a hover button")
  var s22 = useState(null); var xOpen = s22[0]; var setXOpen = s22[1]; // the expense line opened: period|box|category
  var s23 = useState(null); var fShow = s23[0]; var setFShow = s23[1]; // the formula panel: { key, pinned }
  var s24 = useState(null); var catList = s24[0]; var setCatList = s24[1]; var s25 = useState({}); var catSaving = s25[0]; var setCatSaving = s25[1];
  var isSuper = (userProfile && userProfile.role === 'super_admin') || props.isSuperAdmin === true; // v55.83-XQ — the "paid through RTM / NextTrade" figure is shown to super-admin only (Max)
  var canPick = isSuper || (props.modulePerms || {})['bank.classify'] === true;
  var canPickBill = isSuper || (props.modulePerms || {})['bills.manage'] === true;
  var canPickNexttrade = isSuper || (props.modulePerms || {})['company.nextrade.manage'] === true;
  // v55.83-WP (Max, 21 Nov: "need to be able to undo a category selection") — the last pick's undo point, and the undo itself
  var sUndo = useState(null); var undoPt = sUndo[0]; var setUndoPt = sUndo[1]; var sUndoB = useState(false); var undoBusy = sUndoB[0]; var setUndoBusy = sUndoB[1];
  function undoPick() { if (!undoPt || undoBusy) { return; } setUndoBusy(true); erApi('undo_category_pick', { undo_id: undoPt.id }).then(function (j) { if (j && j.ok) { toast.success(j.message || 'Undone.', { duration: 9000 }); setUndoPt(null); refreshExpenseCategories(); } else { toast.error((j && j.error) || 'Not undone.', { duration: 12000 }); if (keepUndoBar(j)) { if (undoChangedSomething(j)) { refreshExpenseCategories(); } } else { setUndoPt(null); } } }).finally(function () { setUndoBusy(false); }); }
  function erApi(action, payload) {
    return hubFetch('/api/accounting/expense-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: action, payload: payload || {}, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  // v55.83-WR (Max, 21 Nov: "should be able to change category right from here but not working") — the list is fetched when ANY
  // place with the menu is open: a line of the expense table OR the "How [month] is worked out" pop-up. A failed fetch is said, with a retry.
  var s29 = useState(''); var catErr = s29[0]; var setCatErr = s29[1]; var catLoading = useRef(false);
  function loadCats() { if (!(canPick || canPickBill) || catLoading.current) { return; } catLoading.current = true; setCatErr(''); erApi('list').then(function (j) { if (j && j.ok) { setCatList(pickableCategories(j.categories)); } else { setCatErr((j && j.error) || 'The categories could not be loaded.'); } }).finally(function () { catLoading.current = false; }); }
  useEffect(function () { if (needCategoryList({ canPick: canPick, loaded: Array.isArray(catList), loading: catLoading.current, xOpen: xOpen, fShow: fShow })) { loadCats(); } }, [xOpen, fShow]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nexttradeCats, setNexttradeCats] = useState(null);
  const [nexttradeCatError, setNexttradeCatError] = useState('');
  const nexttradeCatLoading = useRef(false);
  function categoryApi(path, body) {
    return hubFetch('/api/accounting/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, user_id: userProfile?.id }) }).then(response => response.json())
      .catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }));
  }
  function loadNexttradeCats() {
    if (!canPickNexttrade || nexttradeCatLoading.current) return;
    nexttradeCatLoading.current = true;
    setNexttradeCatError('');
    categoryApi('company-books', { action: 'categories', company: 'nextrade' }).then(result => {
      if (result.ok && !result.sql_missing) setNexttradeCats(pickableCategories(result.categories).filter(category => category.direction !== 'in'));
      else setNexttradeCatError(result.error || result.sql_missing || 'NextTrade categories could not be loaded.');
    }).finally(() => { nexttradeCatLoading.current = false; });
  }
  useEffect(function () {
    if (view !== 'period') return;
    if (!catList && !catErr) loadCats();
    if (!nexttradeCats && !nexttradeCatError) loadNexttradeCats();
  }, [view, canPick, canPickBill, canPickNexttrade]); // eslint-disable-line react-hooks/exhaustive-deps
  // the SAME save as Stats → Income Statement (expense-rules bulk_classify, single pick); then every period is asked again
  function pickCat(row, key) {
    if (!key || !row || !row.id) { return; }
    // v55.83-XU (Max 22 Nov) — take the category off this line: the same server action and checks as All Transactions; asks first
    if (key === '__remove__') {
      if (!window.confirm('Take the category off this line (' + String(row.who || '').substring(0, 40) + ')?\n\nIt goes back to Uncategorized and rules will not fill it again. A line already in the ClickBooks ledger, sent to Wave, in a closed month, matched, paired as a transfer or verified is left as it is.')) { return; }
      setCatSaving(function (m) { var n = Object.assign({}, m); n[row.id] = true; return n; });
      erApi('clear_category', { ids: [row.id], confirm: true }).then(function (j) {
        var w = singleLineWords(j); // (Codex 20:34) this line's own reason when it was kept — this screen has no list
        if (w.ok) { toast.success(w.text); refreshExpenseCategories(row.date); }
        else { toast.error(w.text, { duration: 12000 }); }
      }).finally(function () { setCatSaving(function (m) { var n = Object.assign({}, m); delete n[row.id]; return n; }); });
      return;
    }
    // v55.83-ZK — the same category again: nothing is sent, and the screen says so instead of 'saved'
    if (samePick(row, key, catList)) { toast.error('This line is already under “' + categoryLabel(key, catList) + '”. Nothing was changed — pick a different category to move it.', { duration: 9000 }); return; }
    var fromLbl = categoryLabel(currentCategoryOf(row, catList), catList); var toLbl = categoryLabel(key, catList);
    setCatSaving(function (m) { var n = Object.assign({}, m); n[row.id] = true; return n; });
    erApi('bulk_classify', { ids: [row.id], classification: key, single_pick: true, report_pick: true }).then(function (j) {
      if (j && j.ok && j.updated > 0) { setUndoPt(j.undo_id ? { id: j.undo_id, who: row.who, label: toLbl, hours: j.undo_hours, ready: j.undo_ready !== false } : null); toast.success('Moved ' + (fromLbl ? 'from “' + fromLbl + '” ' : '') + 'to “' + toLbl + '”.'); refreshExpenseCategories(row.date); }
      else { toast.error((j && j.error) || 'Nothing was saved — reload the page and try again.'); }
    }).finally(function () { setCatSaving(function (m) { var n = Object.assign({}, m); delete n[row.id]; return n; }); });
  }
  // v55.83-VY (Codex 12:57: "Show unresolved candidates for authorized confirmation") — a transfer recognised only from the bank's
  // text is confirmed by a person with the EXISTING action that marks a bank line with the company (bills route rtm_flag: its own
  // permission, KTC account, settled and private-line checks, audit entry). Then the expenses are loaded again.
  function confirmFunds(line, payer) {
    if (!line || !line.id || !payer) { return; }
    hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rtm_flag', bank_transaction_id: line.id, payer: payer, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json().catch(function () { return { error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .catch(function (e) { return { error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; })
      .then(function (j) { if (j && j.ok) { toast.success('Confirmed: sent to ' + payer + '. The expenses are loaded again.'); startExpenses({ ignoreCache: true }); } else { toast.error((j && j.error) || 'Not saved.'); } });
  }
  var s27 = useState(null); var billPeek = s27[0]; var setBillPeek = s27[1]; // { row, payer } — v55.83-VY
  function openBill(row, payer) { setBillPeek({ row: row, payer: payer }); }
  function saveSourceCategory(row, kind, id, current, value) {
    const key = value === '__remove__' ? null : value;
    if (key === current) return;
    if (!key && kind === 'nextrade' && !window.confirm('Remove this NextTrade category? Its linked KTC bill may be voided.')) return;
    setCatSaving(previous => ({ ...previous, [id]: true }));
    const request = kind === 'nextrade'
      ? categoryApi('company-books', { action: 'set_category', company: 'nextrade', ids: [id], category_key: key, learn: false })
      : categoryApi('bills', { action: 'set_bill_category', id, category: key, expected_category: current });
    request.then(result => {
      if (!result.ok || kind === 'nextrade' && !result.saved) { toast.error(result.error || 'The category could not be saved.'); return; }
      toast.success(key ? 'Category saved.' : 'Category removed.');
      setBillPeek(previous => {
        if (!previous) return previous;
        const field = kind === 'nextrade' ? 'nextrade_category' : 'bill_category';
        const recordId = kind === 'nextrade' ? previous.row.nextrade_transaction_id : previous.row.bill_id;
        return recordId === id ? { ...previous, row: { ...previous.row, [field]: key } } : previous;
      });
      refreshExpenseCategories(row.date || row.paid_date || row.bill_date);
    }).finally(() => setCatSaving(previous => ({ ...previous, [id]: false })));
  }
  // the bill's own file: the same private-link rule as the Bills screen (the storage rules decide who may open it)
  function openBillDoc(path) {
    if (!path) { return; } var priv = String(path).indexOf('pv/') === 0; var bucket = priv ? 'bills-private' : 'attachments';
    var w = null; try { w = window.open('', '_blank'); if (w) { w.document.title = 'Opening the bill…'; } } catch (eW) { w = null; }
    supabase.storage.from(bucket).createSignedUrl(path, 3600).then(function (r) { var u = r && r.data && r.data.signedUrl; if (!u && !priv) { u = (supabase.storage.from('attachments').getPublicUrl(path).data || {}).publicUrl; } if (u) { if (w) { w.location.href = u; } else { window.location.assign(u); } } else { if (w) { w.close(); } toast.error('Could not open the file — you may not have access to it.'); } });
  }
  // v55.83-WE (Max, Nov 20: "take me to the exact invoice and exact area where i would enter that amount") — opens the invoice in
  // its edit window on the Invoices screen (the same hand-over the invoice pop-up's Edit uses): shipping terms and the shipping cost box are at its top
  // v55.83-WJ (Max: "the exact invoice and exact area where i would enter that amount") — the hand-over also says WHERE: the Invoices
  // screen opens the invoice for editing, scrolls to its shipping box, opens the internal breakdown and puts the cursor in the cost box
  function editInvoice(id, backOpts) { if (!id) { return; } setFull(false); setFShow(null); try { window.__ntInvoiceFocus = 'shipping'; window.__ntOpenInvoiceEdit = id; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id })); } catch (e5) {} onGo('invoices', backOpts); }
  // v55.83-ZN (Max, 26 Nov: "a button to take you to the exact place to update or fix it ... with direction and then a back button to
  // take you back to that screen ... and it updates correctly on this blotter after it is updated") — ONE button per row of the fix
  // list: it opens the exact place (the unit box of that description in Set-up, that product's supplier-bill link, the invoice's
  // edit window, its row in By invoice), highlights it, shows the row's direction there, and remembers the way back: the same
  // period opened and the same row. A save reloads the report, so on the way back the row is gone or says what is still open.
  var sFF = useState(null); var fixFrom = sFF[0]; var setFixFrom = sFF[1]; // { pOpen, key, title, direction, y }
  var sFN = useState(''); var focusName = sFN[0]; var setFocusName = sFN[1]; // the description whose unit box is highlighted in Set-up
  var sRet = useState(null); var fixReturned = sRet[0]; var setFixReturned = sRet[1]; // { key, title } — shown once back on the list
  var loadSeq = useRef(0); var sRf = useState({ seq: 0, state: 'idle', error: '' }); var refresh = sRf[0]; var setRefresh = sRf[1]; // ZN rev2 — the last load and how it ended
  var sFF2 = useState(null); var fromFormula = sFF2[0]; var setFromFormula = sFF2[1]; // { key, label } — the fix list was opened from that period's pop-up
  function markEl(el) { if (!el) { return; } try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); var o = el.style.outline; el.style.outline = '3px solid #f59e0b'; el.style.outlineOffset = '2px'; setTimeout(function () { el.style.outline = o; }, 4000); } catch (eM) {} }
  // opts { pOpen, formula, formulaLabel } — v55.83-ZN: a fix started from the "How … is worked out" pop-up comes back to that pop-up
  function goPlace(t, opts) {
    var f = t && t.fix; if (!f) { return; }
    var y0 = 0; try { y0 = window.scrollY || 0; } catch (eY) {}
    var b = { pOpen: opts && opts.pOpen !== undefined ? opts.pOpen : pOpen, key: t.key, title: t.title, direction: f.direction || '', y: y0, formula: (opts && opts.formula) || null, formulaLabel: (opts && opts.formulaLabel) || '' };
    var backWords = b.formula ? '“How ' + b.formulaLabel + ' is worked out”' : 'the fix list';
    setFixReturned(null);
    if (f.go === 'invoice') { if (!f.invoice_id) { return; } setFixFrom(b); editInvoice(f.invoice_id, { backLabel: backWords, note: f.direction || '' }); return; }
    setFixFrom(b); setFull(false); setFShow(null);
    if (f.go === 'unit' || f.go === 'names') { setOpen(null); setView('setup'); setNameQ(f.name || ''); setFocusName(f.go === 'unit' ? (f.name || '') : ''); if (f.go === 'names') { setTimeout(function () { markEl(document.getElementById('pl-setup-names')); }, 200); } return; }
    if (f.go === 'link') { openSetupFor(f.name, f.group_id); return; }
    if (f.go === 'invoice_row') { setSearchQ(String(f.invoice || '')); setView('invoice'); setOpen(f.invoice_id ? 'invoice:' + f.invoice_id : null); }
  }
  function backToFixList() {
    var f = fixFrom; if (!f) { return; }
    // ZN rev2 — the list is loaded again on the way back and the verdict waits for THAT load (seq): a save's own reload may have failed
    setFixFrom(null); setFocusName(''); setView('period'); setPOpen(f.pOpen); setOpen(null); setFixReturned({ key: f.key, title: f.title, seq: loadSeq.current + 1 }); load(applied.from, applied.to);
    if (f.formula) { setFShow({ key: f.formula, pinned: true }); } // back to the pop-up it was started from (its counts come from the reloaded report)
    setTimeout(function () {
      try {
        var hit = null; document.querySelectorAll('[data-task-key]').forEach(function (el) { if (el.getAttribute('data-task-key') === f.key) { hit = el; } });
        if (hit) { hit.scrollIntoView({ block: 'center' }); var o = hit.style.boxShadow; hit.style.boxShadow = 'inset 0 0 0 3px #f59e0b'; setTimeout(function () { hit.style.boxShadow = o; }, 2500); }
        else { var bx = document.getElementById('nt-fix-list') || document.getElementById('nt-fix-returned'); if (bx) { bx.scrollIntoView({ block: 'start' }); } else { window.scrollTo(0, f.y || 0); } }
      } catch (eB) {}
    }, 150);
  }
  // the unit box of the description being fixed: scrolled to, outlined and given the cursor once Set-up is on screen
  useEffect(function () {
    if (!focusName || view !== 'setup') { return; }
    var tm = setTimeout(function () { try { var hit = null; var nz = function (x) { return String(x || '').replace(/\s+/g, ' ').trim().toLowerCase(); }; document.querySelectorAll('[data-unit-name]').forEach(function (el) { if (nz(el.getAttribute('data-unit-name')) === nz(focusName)) { hit = el; } }); if (hit) { markEl(hit); if (hit.focus) { hit.focus({ preventScroll: true }); } } } catch (eF) {} }, 250);
    return function () { clearTimeout(tm); };
  }, [focusName, view, data]);
  // back from the Invoices screen (AccountingTab's "← Back to the fix list"): reload the report — the invoice may have changed — and land on the row
  useEffect(function () {
    function onBack(ev) { if (!ev || !ev.detail || ev.detail.sub !== 'profitability' || !fixFrom) { return; } backToFixList(); /* ZN rev2: backToFixList reloads once itself */ }
    try { window.addEventListener('nt-acct-returned', onBack); } catch (eL) {}
    return function () { try { window.removeEventListener('nt-acct-returned', onBack); } catch (eL2) {} };
  });
  // …and a product with no supplier cost: Set-up, already filtered to that product, where a supplier bill line is linked to it
  // v55.83-WJ — straight to THAT product in Set-up with its “link supplier bill” control already open (the same jump the cost
  // chips use: goFix scrolls to the product card and outlines it); a description that is not under a product yet goes to the names list, filtered
  function openSetupFor(name, gid) { setFull(false); setFShow(null); if (gid) { goFix('link', gid); } else { goFix('names', null, String(name || '')); } }
  function catPicker(row) {
    if (row.split_category) return <span className="text-[11px]" style={{ color: SUB }}>Edit split in NextTrade → Transactions</span>;
    const nexttrade = !!row.nextrade_transaction_id;
    const bill = !nexttrade && !!row.bill_id;
    const id = nexttrade ? row.nextrade_transaction_id : bill ? row.bill_id : row.id;
    const allowed = nexttrade ? canPickNexttrade : bill ? canPickBill : canPick && row.bank_edit;
    if (!allowed || !id) return null;
    if (catSaving[id]) return <span role="status" style={{ color: SUB, fontSize: 11 }}>Saving category…</span>;
    const list = nexttrade ? nexttradeCats : catList;
    const load = nexttrade ? loadNexttradeCats : loadCats;
    const error = nexttrade ? nexttradeCatError : catErr;
    const state = pickerState(list, error);
    if (state === 'error') return <button type="button" title={error} onClick={load} className="rounded px-1.5 py-0.5 text-[11px] font-bold" style={{ background: '#fef2f2', color: '#991b1b' }}>Retry categories</button>;
    if (state === 'loading') return <span role="status" style={{ color: SUB, fontSize: 11 }}>Loading categories…</span>;
    const recordCategory = (nexttrade ? row.nextrade_category : bill ? (row.bill_category !== undefined ? row.bill_category : row.category === 'uncategorized' ? null : row.category) : row.bank_category ?? row.category) || null;
    const options = bill ? list.filter(category => ['expense', 'other_expense', 'cogs'].includes(category.kind || 'expense')) : list;
    const selected = currentCategoryOf({ category: recordCategory }, options);
    const label = nexttrade ? 'NextTrade category' : bill ? 'Bill category' : 'Bank category';
    return <label className="inline-flex flex-wrap items-center gap-1 text-[11px]">
      <span>{label}</span>
      <select value={selected} aria-label={label + ' for ' + (row.ref || row.bill_number || row.who || row.vendor || 'this transaction')}
        onClick={event => event.stopPropagation()} onChange={event => {
          const key = event.target.value;
          if (nexttrade || bill) saveSourceCategory(row, nexttrade ? 'nextrade' : 'bill', id, recordCategory, key);
          else pickCat({ ...row, category: recordCategory }, key);
        }}
        className="nt-light rounded border px-1 py-0.5 font-semibold" style={{ background: '#ffffff', color: '#0f172a', maxWidth: 208 }}>
        {!selected && <option value="" disabled>{recordCategory ? categoryLabel(recordCategory, list) : 'Choose a category…'}</option>}
        {options.map(category => <option key={category.key} value={category.key}>{category.label}</option>)}
        {recordCategory && <option value="__remove__">Remove category</option>}
      </select>
    </label>;
  }
  var todayIso = new Date().toISOString().substring(0, 10);
  var floorIso = (data && data.window_floor) || '';
  var effFrom = applied.from && floorIso && floorIso > applied.from ? floorIso : (applied.from || floorIso || '');
  var effTo = applied.to && applied.to < todayIso ? applied.to : todayIso;
  var expScope = expenseScope(pGran, effFrom, effTo, userProfile && userProfile.id);
  function periodKeys() { // every period of the report: the ones with sales AND every period between its two dates
    var seen = {}; var keys = [];
    bucketsBetween(effFrom, effTo, pGran).forEach(function (b0) { if (!seen[b0.key]) { seen[b0.key] = true; keys.push(b0.key); } });
    ((data && data.cells) || []).forEach(function (c) { var b1 = bucketOf(c.invoice_date, pGran); if (b1.key !== 'zz' && !seen[b1.key]) { seen[b1.key] = true; keys.push(b1.key); } });
    return keys.sort();
  }
  function startExpenses(opts) {
    var reqs = pendingRequests(expenseRequests(periodKeys(), pGran, effFrom, effTo), pExp, expScope, opts);
    if (!reqs.length) { return; }
    const first = opts?.first;
    if (first) reqs.sort((a, b) => Number(b.from <= first && first <= b.to) - Number(a.from <= first && first <= a.to));
    var gen = expGen.current; var scope = expScope;
    loadExpensePeriods({ requests: reqs, adjust: rtmAdjust, fold: foldUnc,
      isCurrent: function () { return expGen.current === gen; },
      put: function (k, res) { if (expGen.current !== gen) { return; } setPExp(function (prev) { var nx = Object.assign({}, prev); nx[scope + '|' + k] = res; return nx; }); },
      fetchOne: function (q) { return hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'period_stats', paid_comparison: true, from: q.from, to: q.to, user_id: userProfile && userProfile.id }) }).then(function (r) { return r.json(); }); } });
  }
  function refreshExpenseCategories(date) {
    expGen.current += 1;
    expAuto.current = expGen.current;
    startExpenses({ ignoreCache: true, first: date });
  }
  useEffect(function () {
    function updateExpenses(event) {
      if (view === 'period' && pPre === 'all' && data?.cells && effFrom) {
        refreshExpenseCategories(event.detail?.date);
      } else {
        expGen.current += 1;
        setPExp({});
      }
    }
    window.addEventListener(KTC_EXPENSES_CHANGED, updateExpenses);
    return function () { window.removeEventListener(KTC_EXPENSES_CHANGED, updateExpenses); };
  });
  // a new report, another grouping or another person: the answers kept so far no longer apply
  useEffect(function () { expGen.current += 1; setPExp({}); }, [data, pGran, userProfile && userProfile.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 13 periods or fewer load by themselves, once per report; more than that wait for the “Load expenses” button (same loader)
  useEffect(function () {
    if (view !== 'period' || pPre !== 'all' || !data || !data.cells) { return; }
    if (!effFrom) { return; } // no start date: nothing is asked (see expOn)
    if (expAuto.current === expGen.current) { return; }
    if (periodKeys().length > 13) { return; }
    expAuto.current = expGen.current; startExpenses({ ignoreCache: true });
  }, [view, pGran, pPre, data, applied]); // eslint-disable-line react-hooks/exhaustive-deps

  // v55.83-VX (Max, Nov 20: "a radio button to those items in yards excluded from the lb conversion" · "without causing mayhem") —
  // nothing is switched before the person has seen what it changes: the server works the report out both ways (keep_preview).
  var s26 = useState(null); var keepAsk = s26[0]; var setKeepAsk = s26[1]; // { names, keep, preview, error, loading }
  function askKeep(names, keep) {
    if (!names || !names.length) { return; }
    setKeepAsk({ names: names, keep: keep, loading: true });
    call({ action: 'keep_preview', names: names, keep: keep, date_from: applied.from || null, date_to: applied.to || null }).then(function (j) {
      setKeepAsk(function (cur) { if (!cur || cur.names !== names) { return cur; } return (j && j.ok) ? { names: names, keep: keep, preview: j.preview } : { names: names, keep: keep, error: (j && j.error) || 'The preview could not be worked out.' }; });
    });
  }
  function confirmKeep() { var k = keepAsk; if (!k || !k.preview) { return; } act({ action: 'set_name_keep', names: k.preview.names.map(function (n) { return n.name; }), keep: k.keep }, 'Saved.').then(function (ok) { if (ok) { setKeepAsk(null); } }); }
  // how a quantity is shown when goods kept in yards are involved: pounds and yards are never added together
  // v55.83-WK — a per-unit figure: per pound for the pound goods, per yard for the yard goods; a row with both shows both, side by side
  // Max 7 Dec 2026 — the average price leaves out the CNF shipping KTC pays. Under it, in grey, the price as invoiced (shipping inside)
  // when the two differ; an amber dot when some CNF lines in the average have no shipping cost yet (their shipping is still inside).
  function netAvgNote(r) {
    var gl = r.avg_goods_price_gross_per_lb; var gy = r.avg_goods_price_gross_per_yd;
    var dl = gl !== null && gl !== undefined && r.avg_goods_price_per_lb !== null && r.avg_goods_price_per_lb !== undefined && Math.abs(gl - r.avg_goods_price_per_lb) >= 0.00005;
    var dy = gy !== null && gy !== undefined && r.avg_goods_price_per_yd !== null && r.avg_goods_price_per_yd !== undefined && Math.abs(gy - r.avg_goods_price_per_yd) >= 0.00005;
    var n = Number(r.cnf_avg_unknown_lines) || 0;
    if (!dl && !dy && !n) { return null; }
    return <div data-cnf-net-avg style={{ color: SUB, fontWeight: 400 }}>
      {(dl || dy) && <span title="The price as invoiced, with the CNF shipping still inside">{'invoiced ' + [dl ? fmt4(gl) + ' / lb' : null, dy ? fmt4(gy) + ' / yd' : null].filter(Boolean).join(' · ')}</span>}
      {n > 0 && dot(n + ' CNF sale line(s) in this average have no shipping cost yet (no bill and no estimate) — their shipping is still inside the price. Add the bill or the estimate on the Containers tab.')}
    </div>;
  }
  function perUnit(lb, yd) { var a = !(lb === null || lb === undefined); var b = !(yd === null || yd === undefined); if (a && b) { return <span>{fmt4(lb) + ' / lb'}<div style={{ color: '#1d4ed8' }}>{fmt4(yd) + ' / yd'}</div></span>; } if (b) { return fmt4(yd) + ' / yd'; } if (a) { return fmt4(lb); } return <span style={{ color: '#b45309' }}>—</span>; }
  function qtyText(lb, yd) { var a = Number(lb) || 0; var b = Number(yd) || 0; if (b > 0 && a > 0) { return fmt0(a) + ' lb + ' + fmt0(b) + ' yd'; } if (b > 0) { return fmt0(b) + ' yd'; } return fmt0(a); }
  // v55.83-WY (Max, 21 Nov: "a running report for each customer stating overpaid invoices and underpaid invoices") — today's
  // balances, asked when By customer or the period pop-up is shown; never part of any profit figure
  var s30 = useState({ loading: false, data: null, error: '' }); var custBal = s30[0]; var setCustBal = s30[1]; var custBalGen = useRef(0);
  // the same answer, compact, for the "How [month] is worked out" pop-up
  function balancesNote() { return <CustomerBalances compact data={custBal.data} loading={custBal.loading} error={custBal.error} onOpenInvoice={showProfit ? setPeekId : undefined} />; }
  function loadCustBal() { var g = ++custBalGen.current; setCustBal({ loading: true, data: null, error: '' }); call({ action: 'customer_balances' }).then(function (j) { if (g !== custBalGen.current) { return; } if (j && j.ok) { setCustBal({ loading: false, data: j, error: '' }); } else { setCustBal({ loading: false, data: null, error: (j && j.error) || 'The customer balances could not be loaded.' }); } }); }
  useEffect(function () { if ((view === 'customer' || fShow) && !custBal.data && !custBal.loading && !custBal.error) { loadCustBal(); } }, [view, fShow]); // eslint-disable-line react-hooks/exhaustive-deps
  // 4 Dec 2026 (Max: "place overpayments on invoices and keep track of the over or under payments by customers") — the same
  // service-role route Bank Review uses; it needs Payments: Match and re-checks the customer, the invoice balance and the deposit.
  function creditWrite(action, payload) {
    return bankSessionHeaders(supabase, true)
      .then(function (headers) { return fetch('/api/accounting/bank-write', { method: 'POST', headers: headers, body: JSON.stringify(Object.assign({ action: action }, payload || {})) }); })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) { toast.success(action === 'apply_credit' ? ('Put ' + Number(j.applied || 0).toFixed(2) + ' on invoice ' + (j.invoice_number || '') + (j.credit_left ? ' · ' + Number(j.credit_left).toFixed(2) + ' of the credit is still open' : '') + '. Push it to Wave from Wave Sync Center like any payment.') : 'Undone — the credit is open again.'); if (j.warning) { toast.error(j.warning); } loadCustBal(); }
        else { toast.error((j && j.error) || 'Not saved.', { duration: 12000 }); }
        return j;
      }, function (e) { toast.error((e && e.message) || 'Not saved.'); return { ok: false, error: (e && e.message) || 'Not saved.' }; });
  }
  function call(payload) {
    // v55.83-TG — the server checks the sign-in token itself (it no longer trusts the user id in the request)
    return supabase.auth.getSession().then(function (sres) {
      var token = sres && sres.data && sres.data.session ? sres.data.session.access_token : '';
      return fetch('/api/accounting/profitability', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token }, body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id }, payload)) });
    })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  // v55.83-VR — the inbound trucking tracker: asked when its tab is opened, and again when a new report is applied (same dates)
  function loadInbound() {
    var gen = ++inbGen.current; setInb({ busy: true, report: null, error: '' });
    call({ action: 'inbound_trucking', date_from: applied.from || null, date_to: applied.to || null }).then(function (j) {
      if (gen !== inbGen.current) { return; }
      if (!j || j.ok !== true) { setInb({ busy: false, report: null, error: (j && j.error) || 'The Kronos bills did not load.' }); return; }
      setInb({ busy: false, report: j, error: '' });
    });
  }
  useEffect(function () { if (view === 'inbound') { loadInbound(); } }, [view, applied]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-ZN rev2 (Codex 26 Nov) — every load is numbered and records how it ended ({ seq, state: loading | ok | failed, error }), so the
  // fix list's "Fixed / Still open" is only said from a reload that really finished, never from the figures from before. Returns true / false.
  function load(f, t) {
    // v55.83-ZQ (Codex re-review P2) — runReportLoad drops an answer that is no longer the newest load's BEFORE it touches the data, the
    // dates, the status, busy or a message (two reloads finishing out of order can no longer put old figures under a newer "ok")
    return runReportLoad({ seqRef: loadSeq, call: call, setRefresh: setRefresh, setBusy: setBusy, setData: setData, setApplied: setApplied, toastError: function (m) { toast.error(m); } }, f === undefined ? from : f, t === undefined ? to : t);
  }
  useAccountingRefresh(function () { load(applied.from, applied.to); }, !!data && !busy && !Object.values(catSaving).some(Boolean));
  useEffect(function () { load(from, to); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Profitability merge redo (5 Dec 2026): the merged screen owns ONE date range and ONE Refresh (props.sharedDates = { from, to, seq }:
  // a new seq loads those dates) and shows headline cards from this report (props.onData). Without these props nothing below runs.
  useEffect(function () { var sd = props.sharedDates; if (!sd || !sd.seq) { return; } setFrom(sd.from || ''); setTo(sd.to || ''); load(sd.from || '', sd.to || ''); }, [props.sharedDates && props.sharedDates.seq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (props.onData) { props.onData({ data: data, busy: busy }); } }, [data, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () {
    focusedCostGroup.current = null; setCostGroupError(''); setCostGroupNotice('');
    if (!props.costGroupTarget) { return; }
    setView('setup'); setOpen(null); setFull(false); setFocusName('');
    setFixFrom(null); setFixReturned(null); setNameQ(''); setLinkFor(null);
  }, [props.costGroupTarget]);
  useEffect(function () {
    var target = props.costGroupTarget;
    if (!target || view !== 'setup' || focusedCostGroup.current === target) { return; }
    if (refresh.state === 'failed') {
      setCostGroupError('The requested cost group could not be loaded. ' + refresh.error); return;
    }
    if (refresh.state !== 'ok' || !data || busy) { return; }
    var groups = data.groups || [];
    var group = groups.find(function (g) { return String(g.id) === String(target.groupId); });
    // The assembler merges persisted same-name IDs into one canonical cost group.
    var aliases = groups.filter(function (g) { return (g.merged_group_ids || []).some(function (id) { return String(id) === String(target.groupId); }); });
    if (!group && aliases.length === 1) { group = aliases[0]; }
    if (!target.groupId || !group) {
      setCostGroupError('The cost group for ' + (target.productCode || 'this Nextrade product') + ' is unavailable. No alternative group was opened.'); return;
    }
    var element = document.getElementById('pl-group-' + group.id);
    if (!element) {
      setCostGroupError('The requested cost group could not be displayed. No alternative group was opened.'); return;
    }
    setCostGroupError(''); focusedCostGroup.current = target;
    setCostGroupNotice(String(group.id) !== String(target.groupId)
      ? 'This mapping uses the shared ' + group.name + ' cost group.' : '');
    markEl(element); element.focus({ preventScroll: true });
  }, [props.costGroupTarget, view, data, busy, refresh]);
  var feedTaskOpened = useRef(false);
  useEffect(function () {
    if (!feedTask || !data || feedTaskOpened.current || view !== 'period' || pOpen !== feedTask.month) { return; }
    feedTaskOpened.current = true;
    var taskRow = Array.from(document.querySelectorAll('[data-task-key]')).find(function (el) { return el.getAttribute('data-task-key') === feedTask.task; });
    if (taskRow) { taskRow.scrollIntoView({ block: 'center' }); markEl(taskRow); }
    else { document.getElementById('nt-fix-list')?.scrollIntoView({ block: 'start' }); }
  }, [data, feedTask, pOpen, view]);
  function act(payload, okMsg) {
    setBusy(true);
    return call(payload).then(function (j) {
      if (j && j.ok) { if (j.message || okMsg) { toast.success(j.message || okMsg); } notifyKtcExpensesChanged(); load(); return true; } // TB — the server says when it merged into an existing product
      toast.error((j && j.error) || 'Not saved.'); setBusy(false); return false;
    });
  }
  function d(k, v) { var o = Object.assign({}, draft); o[k] = v; setDraft(o); }

  var canEdit = !!(data && data.can_edit);
  var showProfit = !!(data && data.can_see_margin === true && data.revenue_hidden !== true);

  function showColumn(label) {
    return showProfit || !/\b(profit|margin)\b|^final p&l|^(Goods revenue|(?:Avg )?\$ \/ lb|Invoiced|Sold for|Revenue not counted)/i.test(label);
  }
  var box = { background: '#ffffff', color: INK, border: '1px solid ' + LINE };
  var th = { background: '#0f172a', color: '#ffffff' };
  var inp = { background: '#ffffff', color: INK, border: '1px solid #94a3b8' };
  // v55.83-UM (Codex UI P2) — every amber dot / dash is a small button: hover shows the words, and Tab + Enter or a tap shows them too
  function explain(tip) { var t = String(tip || 'Part of this amount is still missing.'); if (toast.info) { toast.info(t); } else { toast.success(t); } }
  function dot(tip) { var t = tip || 'Only part of this amount is known — part missing'; return <button type="button" aria-label={t} title={t} onClick={function (e) { e.stopPropagation(); explain(t); }} style={{ display: 'inline-block', width: 13, height: 13, borderRadius: 7, background: '#f59e0b', backgroundClip: 'content-box', padding: 3, marginLeft: 2, verticalAlign: 'middle', cursor: 'help', border: 0 }} />; }
  function dash(tip) { return <button type="button" aria-label={tip} title={tip} onClick={function (e) { e.stopPropagation(); explain(tip); }} style={{ color: '#b45309', fontWeight: 700, cursor: 'help', background: 'transparent', border: 0, padding: '0 2px' }}>—</button>; }
  function money(row, f) {
    if (row && row[f] === undefined) { return '🔒'; } // v55.83-XK — hidden by the server
    if (row.unknown_fields && row.unknown_fields.indexOf(f) >= 0) { // v55.83-TB (Max: "looks so awful") — the known amount plainly, a small note that part is missing
      // v55.83-UI — no text in the cell: the known number with an amber dot; the words are on hover
      if ((Number(row[f]) || 0) === 0) { return dash('Missing — nothing is known yet for this amount'); }
      return <span>{usd(row[f])}{dot()}</span>;
    }
    return usd(row[f]);
  }
  // v55.83-TJ (Max, Nov 17: "not sure what these messages mean. they need to be more meaningful and maybe link us directly to where
  // we make the update or change") — every reason a cost is missing, in plain words, with a button that opens the exact place to fix it
  function costHelp(w) {
    var why = String(w.why || ''); var first = (why.match(/first one: ([0-9-]+)/) || [])[1] || '';
    var sold = w.first_sale ? (w.sales > 1 ? 'Sold from ' : 'Sold on ') + w.first_sale : 'Sold';
    if (why === 'unit not set') { return { text: 'We don’t know if this is sold by the lb, kg or ton, so it has no pounds.', fix: 'Set the unit', go: 'names' }; }
    if (why === 'not in a product group') { return { text: 'This description is not part of a product yet, so no supplier bills are tied to it.', fix: 'Put it in a product', go: 'names' }; }
    if (why === 'no supplier description linked') { return { text: 'Nobody has said which supplier bills are what we pay for this product.', fix: 'Link supplier bills', go: 'link' }; }
    if (why === 'a linked supplier bill line has no cost') { return { text: 'One of its supplier bill lines has no amount, so the cost can’t be worked out.', fix: 'See its supplier bills', go: 'group' }; }
    if (why === 'a weight on the invoice is missing') { return { text: 'Another line on the same invoice has no unit, so the invoice can’t be split by weight.', fix: 'Set the unit', go: 'names' }; }
    if (why.indexOf('have no bill lines') >= 0) { return { text: 'The supplier descriptions linked to it have no bills in the Hub yet.', fix: 'Link other supplier bills', go: 'link' }; }
    if (why.indexOf('have no unit') >= 0) { return { text: 'Its supplier bill lines don’t say lb, kg or ton.', fix: 'See its supplier bills', go: 'group' }; }
    if (why.indexOf('no linked purchase dated on or before') >= 0) { return { text: sold + ', but the first supplier bill we have for it is dated ' + (first || '?') + ' — there is no purchase before the sale to take the cost from. Link the older supplier bill, or type a cost per lb.', fix: 'Link an older bill or type a cost', go: 'group' }; }
    return { text: why, fix: 'Open the set-up', go: 'names' };
  }
  function goFix(go, gid, name) {
    setView('setup'); setOpen(null);
    if (go === 'names' && name) { setNameQ(name); }
    if (go === 'link' && gid) { setLinkFor(gid); setBillPick({}); setBillQ(''); }
    var target = go === 'names' ? 'pl-setup-names' : (gid ? 'pl-group-' + gid : 'pl-setup-groups');
    setTimeout(function () { var el = document.getElementById(target); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.style.outline = '3px solid #f59e0b'; setTimeout(function () { el.style.outline = ''; }, 3000); } }, 200);
  }
  function fixChip(list, fallbackGid) { // v55.83-UI — reasons on hover; one small button opens the place to fix it
    if (!list || !list.length) { return null; }
    var tip = list.map(function (w) { return (w.sales > 1 ? w.sales + ' sales: ' : '') + costHelp(w).text; }).join('\n');
    var w0 = list[0]; var h0 = costHelp(w0); var gid0 = w0.group_id || fallbackGid || null;
    return <div className="mt-0.5"><button title={tip + (canEdit ? '\n\nClick: ' + h0.fix : '')} aria-label={canEdit ? h0.fix + ': ' + tip : 'Why the cost is missing: ' + tip} onClick={function (e) { e.stopPropagation(); if (canEdit) { goFix(h0.go, gid0, (w0.names || [])[0]); } else { explain(tip); } }} className="px-1.5 py-0.5 rounded font-bold" style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', fontSize: 10, cursor: canEdit ? 'pointer' : 'help' }}>{canEdit ? '⚠ ' + h0.fix : '⚠ why?'}</button></div>;
  }
  function costHelpBlock(list, fallbackGid) {
    if (!list || !list.length) { return null; }
    return <div className="text-left" style={{ color: '#92400e', fontSize: 10, lineHeight: 1.25, minWidth: 200, maxWidth: 260, whiteSpace: 'normal' }}>{list.slice(0, 3).map(function (w, ix) {
      var h = costHelp(w); var gid = w.group_id || fallbackGid || null;
      return <div key={ix} className="mt-1"><b>{w.sales > 1 ? w.sales + ' sales: ' : ''}</b>{h.text}
        {canEdit && <div><button onClick={function (e) { e.stopPropagation(); goFix(h.go, gid, (w.names || [])[0]); }} className="mt-0.5 px-1.5 py-0.5 rounded font-extrabold" style={{ background: '#b45309', color: '#ffffff', fontSize: 10 }}>{'→ ' + h.fix}</button></div>}</div>; })}</div>;
  }
  function cellMoney(v) { return v === undefined ? '🔒' : v === null ? <span style={{ color: '#b45309', fontWeight: 800 }}>unknown</span> : usd(v); }
  function statusChip(row) {
    if (row.complete) { return <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#d1fae5', color: '#065f46' }}>COMPLETE</span>; }
    return <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#fef3c7', color: '#78350f' }}>{row.estimate ? 'ESTIMATE / INCOMPLETE' : 'INCOMPLETE'}</span>;
  }
  function Btn(p) { return <button onClick={p.onClick} disabled={p.disabled || busy} title={p.title} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={Object.assign({ background: p.bg || '#f1f5f9', color: p.color || '#334155', opacity: (p.disabled || busy) ? 0.5 : 1 }, p.style || {})}>{p.children}</button>; }

  // v55.83-XS (Max, Nov 21: "I would like to open the invoice from here as well and update trucking from here as well") — in the
  // drill-down, type the trucking / freight of THIS line's release (the whole release, shared over its lines by pounds) with the
  // same save as Containers. Not offered when a bill for that part is in the Hub (the bill is final) or the line has no release yet.
  function cellPartInput(c, partName) {
    if (!canEdit || !c.release || (partName === 'trucking' ? c.trucking_kind : c.freight_kind) === 'bill') { return null; }
    if (!data.part_estimates_ready) { return null; }
    var k = 'cp:' + c.release + ':' + partName; var rel = c.release_raw || c.release;
    return <div className="mt-0.5 flex gap-1 items-center justify-end flex-nowrap" onClick={function (e) { e.stopPropagation(); }}>
      <span style={{ fontSize: 9 }}>$</span>
      <input value={draft[k] === undefined ? '' : draft[k]} onChange={function (e) { d(k, e.target.value); }} placeholder="release total" aria-label={partName + ' cost for release ' + rel} title={'The ' + partName + ' cost for the WHOLE release ' + rel + ' (shared over its lines by pounds). Used until its bill is in the Hub.'} className="nt-light px-1 py-0.5 rounded text-[10px]" style={Object.assign({ width: 72 }, inp)} />
      <button type="button" disabled={busy || draft[k] === undefined || String(draft[k]).trim() === ''} onClick={function (e) { e.stopPropagation(); act({ action: 'set_part_estimate', release: rel, part: partName, amount: draft[k] }, (partName === 'trucking' ? 'Trucking' : 'Freight') + ' saved for release ' + rel + '. The bill replaces it when it arrives.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[k]; setDraft(o); } }); }} className="px-1.5 py-0.5 rounded font-extrabold text-[10px]" style={{ background: '#b45309', color: '#ffffff' }}>save</button>
    </div>;
  }
  // ── drill-down: the cells behind a row ──
  function cellsTable(cells, invoiceRow, nested) {
    // nested (inside a report table): no scroll box of its own, so its header sticks against the report's scroll box, under the main header
    return <div className={(nested ? '' : 'overflow-auto pl-scroll ') + 'rounded nt-solid-head'} style={nested ? { border: '1px solid #7dd3fc' } : { border: '1px solid #cbd5e1', maxHeight: '55vh' }}>
      <table className="w-full text-[10px] pl-cells" style={{ minWidth: 1500 }}>
        <thead style={{ top: nested ? headH : 0, zIndex: 4 }}><tr>{['Invoice', 'Customer', 'Release', 'Original description', 'Original qty', 'Pounds', 'Goods revenue', '$ / lb', 'Transport charged', 'Goods cost', 'Cost from', 'Commission', 'Inbound', 'Bonded / brokerage', 'Goods profit', 'Trucking (our cost)', 'Freight / shipping (our cost)', 'Transport profit', 'Total profit', 'Needs attention'].filter(showColumn).map(function (h) { return <th key={h} className="px-1.5 py-1 text-left font-bold nt-th-sub" style={th}>{h}</th>; })}</tr></thead>
        <tbody>{cells.map(function (c, i) {
          return <tr key={c.invoice_id + ':' + c.line_id + ':' + c.release + ':' + i} style={{ background: i % 2 ? '#f8fafc' : '#ffffff', color: INK, borderTop: '1px solid ' + LINE }}>
            <td className="px-1.5 py-1 font-bold">{c.invoice}<div style={{ color: SUB }}>{c.invoice_date}{showProfit && c.invoice_id && <button type="button" onClick={function (e) { e.stopPropagation(); setPeekId(c.invoice_id); }} className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold" title={'See invoice ' + c.invoice + ' — Edit invoice is inside'} style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd' }}>view invoice</button>}</div></td>
            <td className="px-1.5 py-1">{c.customer}</td>
            <td className="px-1.5 py-1">{c.release_raw || <span style={{ color: '#b45309' }}>none</span>}<div style={{ color: c.origin ? SUB : '#b45309' }}>{c.origin || 'origin unknown'}</div></td>
            <td className="px-1.5 py-1 pl-wrap" style={{ minWidth: 240, maxWidth: 380 }}>{c.description}</td>
            <td className="px-1.5 py-1 text-right">{fmt(c.orig_qty) + ' ' + (c.orig_unit ? (UNIT_WORDS[c.orig_unit] || c.orig_unit) : '')}{showProfit && <div style={{ color: SUB }}>{'@ $' + Number(c.orig_unit_price || 0).toFixed(4) + (c.unit_factor && c.unit_factor !== 1 ? ' · ×' + c.unit_factor : '')}</div>}</td>
            <td className="px-1.5 py-1 text-right font-bold">{c.pounds === null ? <span style={{ color: '#b45309' }}>unit not set</span> : (c.keep_unit ? <span title={'Kept in yards — not converted to pounds. Shipping weight ' + fmt0(c.pounds) + ' lb is used only to share the release’s shipping cost.'}>{fmt0(c.sold_qty) + (c.sold_unit === 'lm' ? ' m' : ' yd')}<div style={{ color: SUB, fontWeight: 400 }}>{c.sold_unit === 'lm' ? 'kept in metres (= ' + fmt0(c.sold_yards) + ' yd)' : 'kept in yards'}</div></span> : fmt0(c.pounds))}</td>
            {showProfit && <td className="px-1.5 py-1 text-right">{cellMoney(c.goods_revenue)}{c.cnf_shipping_included && <div style={{ color: SUB }}>Included shipping: {cellMoney(c.cnf_shipping_cost)}<br />Product after shipping: {cellMoney(c.product_net_revenue)}</div>}{!c.goods_price_confirmed && <div style={{ color: '#b45309' }}>not confirmed</div>}</td>}
            {showProfit && <td className="px-1.5 py-1 text-right">{(function () {
              // Max 7 Dec 2026 — $ per lb / yd after the CNF shipping we pay; the invoiced price (shipping inside) in grey under it
              var q = c.keep_unit ? c.sold_qty : c.pounds; var u = c.keep_unit ? (c.sold_unit === 'lm' ? ' / m' : ' / yd') : '';
              if (!(q > 0) || c.goods_revenue === null || c.goods_revenue === undefined || !c.goods_price_confirmed) { return '—'; }
              var shipKnown = c.cnf_shipping_included && c.cnf_shipping_cost !== null && c.cnf_shipping_cost !== undefined;
              var net = c.goods_revenue - (shipKnown ? Number(c.cnf_shipping_cost) || 0 : 0);
              return <span>{fmt4(net / q) + u}
                {shipKnown && Number(c.cnf_shipping_cost) !== 0 && <div style={{ color: SUB }}>{'invoiced ' + fmt4(c.goods_revenue / q) + u}</div>}
                {c.cnf_shipping_included && !shipKnown && <div style={{ color: '#b45309' }}>CNF shipping not known yet — still inside</div>}</span>;
            })()}</td>}
            <td className="px-1.5 py-1 text-right">{cellMoney(c.transport_revenue)}<div style={{ color: SUB }}>{c.transport_source || ''}</div></td>
            <td className="px-1.5 py-1 text-right">{cellMoney(c.base_cost)}<div style={{ color: SUB }}>{c.keep_unit ? (c.base_cost_per_sold_unit !== null && c.base_cost_per_sold_unit !== undefined ? fmt4(c.base_cost_per_sold_unit) + (c.sold_unit === 'lm' ? ' / m' : ' / yd') : '') : (c.base_cost_per_lb !== null ? fmt4(c.base_cost_per_lb) + ' / lb' : '')}</div>{(c.flags || []).indexOf('supplier_line_by_weight_not_used') >= 0 && c.base_cost === null ? <div style={{ color: '#b45309', fontWeight: 700 }}>bought by weight, sold by the yard — type a cost per yard</div> : null}{(c.flags || []).indexOf('typed_cost_is_per_pound') >= 0 ? <div style={{ color: '#b45309', fontWeight: 700 }}>the typed cost is per pound — type it per yard</div> : null}{(c.flags || []).indexOf('typed_cost_is_per_yard') >= 0 ? <div style={{ color: '#b45309', fontWeight: 700 }}>the typed cost is per yard — type it per pound</div> : null}{c.cost_missing_reason ? costHelpBlock([{ why: c.cost_missing_reason, sales: 1, group_id: c.group_id, first_sale: c.invoice_date, names: [c.description] }]) : null}</td>
            <td className="px-1.5 py-1" title={(c.cost_sources || []).map(function (s) { return (s.vendor || '') + ' ' + (s.bill_number || '') + ' · ' + (s.bill_date || '') + ' · ' + s.description + ' · ' + fmt0(s.pounds) + ' lb · $' + (s.cost === null ? '?' : fmt(s.cost)); }).join('\n')}>
              {c.cost_method === 'manual' ? <span style={{ color: '#7c2d12', fontWeight: 700 }}>{'typed by hand (' + (c.cost_level || 'sale') + ')' + (c.cost_note ? ' — ' + c.cost_note : '')}</span> : null}
              {c.cost_method === 'manual' ? null : c.cost_method === 'release' ? 'bill on the same release' : c.cost_method === 'window' ? 'bills in the 90 days before' : c.cost_method === 'last_purchase' ? 'last purchase before' : c.cost_method === 'assumed_earliest' ? <span style={{ color: '#7c2d12', fontWeight: 700 }}>{'assumed: sold before our first bill (' + (c.cost_first_purchase || '?') + ') — price of the first 90 days'}</span> : c.cost_method === 'manual' ? 'typed by hand' : <span style={{ color: '#b45309' }}>none</span>}
              {canEdit && c.line_id && c.pounds !== null && (c.base_cost === null || c.cost_method === 'assumed_earliest' || (c.cost_method === 'manual' && c.cost_level === 'sale')) && <div className="mt-0.5 flex gap-1 items-center flex-wrap" onClick={function (e) { e.stopPropagation(); }}>
                <span>$</span><input value={draft['lc:' + c.line_id] !== undefined ? draft['lc:' + c.line_id] : (c.cost_method === 'manual' ? String(c.keep_unit ? c.base_cost_per_sold_unit : c.base_cost_per_lb) : '')} onChange={function (e) { d('lc:' + c.line_id, e.target.value); }} placeholder={c.keep_unit ? (c.sold_unit === 'lm' ? 'cost / m' : 'cost / yd') : 'cost / lb'} className="nt-light rounded px-1 text-[10px]" style={Object.assign({ width: 64 }, inp)} title={c.keep_unit ? 'Goods cost per YARD for this sale (kept in yards)' : 'Goods cost per POUND for this sale'} />
                {c.keep_unit ? <span>{c.sold_unit === 'lm' ? 'per m' : 'per yd'}</span> : null}{c.keep_unit ? null : <span>+</span>}<input hidden={!!c.keep_unit} value={draft['lm:' + c.line_id] !== undefined ? draft['lm:' + c.line_id] : (c.cost_method === 'manual' ? String(c.commission_per_lb || 0) : '')} onChange={function (e) { d('lm:' + c.line_id, e.target.value); }} placeholder="comm. / lb" className="nt-light rounded px-1 text-[10px]" style={Object.assign({ width: 64 }, inp)} title="Commission per pound (0 if none)" />
                <button disabled={busy || !data.manual_costs_ready} onClick={function () { act({ action: 'set_manual_cost', level: 'line', invoice_item_id: c.line_id, cost_unit: c.keep_unit ? 'sold_unit' : 'lb', cost_per_lb: draft['lc:' + c.line_id] === undefined ? (c.cost_method === 'manual' ? (c.keep_unit ? c.base_cost_per_sold_unit : c.base_cost_per_lb) : '') : draft['lc:' + c.line_id], commission_per_lb: c.keep_unit ? '' : draft['lm:' + c.line_id] === undefined ? (c.cost_method === 'manual' ? c.commission_per_lb : '') : draft['lm:' + c.line_id] }, 'Cost for this sale saved (typed by hand).'); }} className="px-1.5 rounded text-[10px] font-extrabold" style={{ background: '#7c2d12', color: '#ffffff' }} title={data.manual_costs_ready ? 'Save this cost for this sale only. Leave the cost empty and save to remove it.' : 'Run sql/v55-83-SY-profitability.sql in Supabase once more to turn this on'}>save</button>
              </div>}
              {(c.cost_sources || []).length > 0 && (function () {
                // Max 8 Dec 2026 — one line: how many bills, then the bills themselves on hover or folded out (nothing dropped)
                var ck = c.invoice_id + ':' + c.line_id + ':' + c.release + ':' + i; var srcs = c.cost_sources || []; var isOpenC = !!costOpen[ck];
                var nums = srcs.map(function (s) { return s.bill_number || '?'; }).filter(function (x, ix, arr) { return arr.indexOf(x) === ix; });
                return <span>{' · '}<button type="button" onClick={function (e) { e.stopPropagation(); var o = Object.assign({}, costOpen); if (isOpenC) { delete o[ck]; } else { o[ck] = true; } setCostOpen(o); }} aria-expanded={isOpenC} className="font-bold" style={{ color: '#1d4ed8', background: 'transparent', padding: 0 }} title={'Bills ' + nums.join(', ') + ' — click to ' + (isOpenC ? 'fold them away' : 'list them here')}>{(isOpenC ? '▾ ' : '▸ ') + nums.length + (nums.length === 1 ? ' bill' : ' bills') + ' (' + nums[0] + (nums.length > 1 ? ' +' + (nums.length - 1) : '') + ')'}</button>
                  {isOpenC && <div className="mt-0.5" style={{ color: SUB }}>{srcs.map(function (s, si) { return <div key={si}>{(s.vendor ? s.vendor + ' ' : '') + (s.bill_number || '?') + ' · ' + (s.bill_date || '') + ' · ' + fmt0(s.pounds) + ' lb · $' + (s.cost === null ? '?' : fmt(s.cost))}</div>; })}</div>}</span>;
              })()}</td>
            <td className="px-1.5 py-1 text-right">{cellMoney(c.commission)}</td>
            <td className="px-1.5 py-1 text-right">{cellMoney(c.inbound_allowance)}{c.inbound_basis === 'actual' ? <div data-d5-line-basis="actual" style={{ color: SUB, fontSize: 9 }}>actual receipt cost</div> : c.inbound_basis === 'default_2c' ? <div data-d5-line-basis="default_2c" style={{ color: '#b45309', fontSize: 9 }} title={c.inbound_default_reason || ''}>{'2¢ default' + (c.inbound_default_reason ? ' — ' + c.inbound_default_reason : '')}</div> : null}</td>
            <td className="px-1.5 py-1 text-right">{cellMoney(c.bonded)}{c.bonded_from && <div style={{ color: SUB, fontSize: 9 }}>{c.bonded_from}</div>}</td>
            {showProfit && <td className="px-1.5 py-1 text-right font-extrabold">{c.goods_profit === null ? <span style={{ color: "#b45309" }}>unknown</span> : pf(c.goods_profit)}</td>}
            <td className="px-1.5 py-1 text-right">{c.trucking_cost === null ? <span style={{ color: '#b45309' }}>none yet</span> : usd(c.trucking_cost)}<div style={{ color: c.trucking_kind === 'bill' ? SUB : '#b45309', fontSize: 9 }}>{c.trucking_from || ''}</div>{cellPartInput(c, 'trucking')}{c.shipping_other ? <div style={{ color: '#7c2d12', fontSize: 9, fontWeight: 700 }}>{'+ other $' + fmt(c.shipping_other) + (c.shipping_other_label ? ' (' + c.shipping_other_label + ')' : '')}</div> : null}{c.bond_inside_shipping !== null && c.bond_inside_shipping !== undefined ? <div style={{ color: SUB, fontSize: 9 }}>{'bond inside the charge: $' + fmt(c.bond_inside_shipping) + ' (already in goods cost)'}</div> : null}</td>
            <td className="px-1.5 py-1 text-right">{c.freight_cost === null ? <span style={{ color: '#b45309' }}>none yet</span> : usd(c.freight_cost)}<div style={{ color: c.freight_kind === 'bill' ? SUB : '#b45309', fontSize: 9 }}>{c.freight_from || ''}</div>{cellPartInput(c, 'freight')}</td>
            {showProfit && <td className="px-1.5 py-1 text-right">{c.transport_profit === undefined ? "🔒" : c.transport_profit === null ? <span style={{ color: "#b45309" }}>unknown</span> : "$" + fmt(c.transport_profit)}</td>}
            {showProfit && <td className="px-1.5 py-1 text-right font-extrabold" style={{ color: c.complete ? (c.profit >= 0 ? '#065f46' : '#7f1d1d') : '#78350f' }}>{pf(c.profit)}<div className="font-bold">{c.complete ? 'complete' : 'known part only'}</div></td>}
            <td className="px-1.5 py-1 pl-wrap" style={{ color: '#92400e', minWidth: 260 }}>{(c.flags || []).filter(function (f, ix, arr) { return arr.indexOf(f) === ix; }).map(function (f) { return <div key={f}>{'• ' + (FLAG_WORDS[f] || f)}</div>; })}
              {invoiceRow && canEdit && <div className="mt-0.5"><select value={c.orig_unit || ''} onChange={function (e) { act({ action: 'set_line_unit', invoice_item_id: c.line_id, unit: e.target.value }, 'Unit of this one line saved.'); }} className="nt-light rounded text-[10px]" style={inp} title="Unit of THIS line only (overrides the unit of the description)">
                <option value="">line unit: as the description</option><option value="lb">this line: pounds</option><option value="kg">this line: kilograms</option><option value="t">this line: tons</option><option value="yd">this line: yards</option><option value="lm">this line: linear metres</option></select></div>}</td>
          </tr>;
        })}</tbody>
      </table></div>;
  }

  // ── what a person sets for ONE invoice (report only) ──
  // v55.83-TE — a customer's usual pricing basis (Maa Kirpa: always CNF)
  function customerPanel(row, cs) {
    var cid = cs.length ? cs[0].customer_id : null; if (!cid) { return null; }
    var cur = null; (data.customer_basis || []).forEach(function (x) { if (x.customer_id === cid) { cur = x.basis; } });
    return <div className="rounded-lg p-2 mb-2 flex gap-2 items-center flex-wrap" style={{ background: '#eff6ff', border: '1px solid #93c5fd', color: '#1e3a8a' }}>
      <span className="text-[11px] font-extrabold">{row.label + '’s usual pricing basis:'}</span>
      {['EXW', 'CNF', 'TRUCKING_INCLUDED'].map(function (b0) { var on = cur === b0;
        return <button key={b0} disabled={!canEdit || busy || !data.customer_terms_ready} onClick={function () { act({ action: 'set_customer_basis', customer_id: cid, customer_name: row.label, basis: on ? '' : b0 }, on ? 'Usual basis removed for ' + row.label + '.' : row.label + ' is now usually ' + BASIS_WORDS[b0] + '. Every invoice of theirs without its own basis uses it.'); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={on ? { background: '#1d4ed8', color: '#ffffff' } : { background: '#ffffff', color: '#1e3a8a', border: '1px solid #93c5fd' }}>{(on ? '✓ ' : '') + BASIS_WORDS[b0]}</button>; })}
      <span className="text-[10px]">{data.customer_terms_ready ? 'Used for every invoice of this customer that has no basis of its own. Click again to remove.' : 'Run sql/v55-83-SY-profitability.sql in Supabase once more to turn this on.'}</span>
    </div>;
  }
  // v55.83-TE — every container (release) in the period and what its shipping cost
  // v55.83-TG (Max, Nov 16 workflow) — one part (freight or trucking): estimate → bill (final) → difference
  function partText(pp, rel, partName, x) {
    if (!pp) { return <span style={{ color: SUB }}>—</span>; }
    return <div>
      <div>{'est. ' + (pp.estimate === null ? 'missing' : usd(pp.estimate))}{pp.estimate_from ? <span style={{ color: SUB }}>{' (' + pp.estimate_from + ')'}</span> : null}</div>
      <div style={{ fontWeight: 800, color: pp.bill !== null ? '#166534' : '#b45309' }}>{pp.bill !== null ? 'BILLED $' + fmt(pp.bill) + ' — final' : 'no bill yet — estimate used'}</div>
      {(pp.bills || []).filter(bill => bill.matched_containers?.length || bill.matched_invoice).map((bill, index) => <div key={index} style={{ color: SUB, fontSize: 10 }}>{(bill.bill_number || 'Bill') + ' matched by ' + (bill.matched_invoice ? 'invoice ' + bill.matched_invoice : 'container ' + bill.matched_containers.join(', '))}</div>)}
      {pp.differs && <div style={{ color: '#b91c1c', fontWeight: 800 }}>{'⚠ difference ' + (pp.difference > 0 ? '+' : '') + usd(pp.difference)}</div>}
      {pp.payment_differs_from_bill && <div style={{ color: '#b91c1c', fontWeight: 700 }}>{'⚠ warehouse payment $' + fmt(pp.warehouse_payment) + ' ≠ bill'}</div>}
      {partInput(rel, partName, pp, x)}
    </div>;
  }
  // v55.83-TL (Max, Nov 17: "we should manually be able to enter it, and then it gets overridden if you have a bill ... for that
  // specific release number") — type trucking or freight for ONE release; the bill for that part replaces it when it is in the Hub
  // v55.83-TL — one outbound part on a report row: the number when known (even if the other part is not), else a plain note + the way to fix it
  function partCell(r, f, word) {
    var unk = r.unknown_fields && r.unknown_fields.indexOf(f) >= 0; var v = Number(r[f]) || 0;
    var go = <div><button onClick={function (e) { e.stopPropagation(); setView('containers'); setOpen(null); }} className="mt-0.5 px-1.5 py-0.5 rounded font-bold" title="Open Containers to type it" style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', fontSize: 10 }}>⚠ type it</button></div>;
    // Max 4 Dec 2026 ("when I'm ... going through shipment by shipment ... and the cost is incorrect, I should be able to change it
    // there") — on By invoice the shipment opens right here, with its change box, instead of leaving for Containers
    if (view === 'invoice' && r && r.key) {
      var here = function (label, tip) { return <div><button onClick={function (e) { e.stopPropagation(); setOpen('invoice:' + r.key); }} className="mt-0.5 px-1.5 py-0.5 rounded font-bold" title={tip} style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', fontSize: 10 }}>{label}</button></div>; };
      if (!unk) { return <span>{usd(v)}{canEdit && here('✎ change', 'Open this shipment to change its ' + word + ' cost')}</span>; }
      if (v === 0) { return <span>{dash('No ' + word + ' bill, Nextrade figure or typed amount yet.')}{canEdit && here('⚠ type it', 'Open this shipment to type its ' + word + ' cost')}</span>; }
      return <span>{usd(v)}{dot('Some containers have no ' + word + ' yet — only the known part is shown')}{canEdit && here('✎ change', 'Open this shipment to change its ' + word + ' cost')}</span>;
    }
    if (!unk) { return usd(v); }
    if (v === 0) { return <span>{dash('No ' + word + ' bill, Nextrade figure or typed amount yet.')}{canEdit && go}</span>; }
    return <span>{usd(v)}{dot('Some containers have no ' + word + ' yet — only the known part is shown')}</span>;
  }
  // Max 4 Dec 2026 — when a figure typed for this part would NOT be used, say why instead of offering a box that changes nothing
  function partBlocked(pp, x) {
    if (x && x.unsplit_bill) { return 'A bill covers freight and trucking together — split it in Bills (the bill wins over a typed figure).'; }
    if (pp && pp.customer_does) { return 'The customer does this part (' + (pp.estimate_from || 'set on the invoice') + ') — $0 unless a bill comes in. Change it on the invoice.'; }
    if (x && x.parts && x.parts.invoice_box !== null && x.parts.invoice_box !== undefined) { return 'The invoice’s “Our shipping cost” box ($' + fmt(x.parts.invoice_box) + ', freight and trucking together) is used for this release, so a figure typed here is not used. Change that box on the invoice (🧾 view invoice → Edit).'; }
    return null;
  }
  function partInput(rel, partName, pp, x) {
    if (!canEdit || !rel || !partName) { return null; }
    if (pp && pp.bill !== null) { return null; }
    var blocked = partBlocked(pp, x); if (blocked) { return <div className="mt-0.5" style={{ color: '#92400e', fontSize: 10, fontWeight: 700, whiteSpace: 'normal' }}>{blocked}</div>; }
    var k = 'pe:' + rel + ':' + partName;
    if (!data.part_estimates_ready) { return <div style={{ color: SUB, fontSize: 10 }}>Run sql/v55-83-TL-trucking-freight.sql in Supabase to type it here.</div>; }
    return <div className="mt-0.5 flex gap-1 items-center flex-wrap" onClick={function (e) { e.stopPropagation(); }}>
      <span style={{ fontSize: 10 }}>type $</span>
      <input value={draft[k] !== undefined ? draft[k] : (pp && pp.typed !== null && pp.typed !== undefined ? String(pp.typed) : '')} onChange={function (e) { d(k, e.target.value); }} placeholder={partName === 'trucking' ? 'trucking' : 'freight'} className="nt-light px-1.5 py-0.5 rounded text-[10px]" style={Object.assign({ width: 76 }, inp)} title="Used for this release until its bill is in the Hub. Empty + save removes it." />
      <Btn onClick={function () { act({ action: 'set_part_estimate', release: rel, part: partName, amount: draft[k] === undefined ? (pp && pp.typed !== null && pp.typed !== undefined ? pp.typed : '') : draft[k] }, (partName === 'trucking' ? 'Trucking' : 'Freight') + ' saved for ' + rel + '. The bill replaces it when it arrives.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[k]; setDraft(o); } }); }}>save</Btn>
    </div>;
  }
  // v55.83-TN (Max, Nov 17: "I need to see what the P&L was for the month, week, quarter, year or custom — for the goods and then for
  // the transportation, and between 1001 or 1002 or 1003 (by what the release number starts with)") — the SAME lines as the rest of this
  // report (so the numbers agree), summed per week / month / quarter / year of the invoice date, goods and transport side by side.
  function setRange(kind) {
    var now = new Date(); var y = now.getFullYear(); var m = now.getMonth(); var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var iso = function (dt) { return dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()); };
    var f = null;
    if (kind === 'week') { var dw = (now.getDay() + 6) % 7; f = new Date(y, m, now.getDate() - dw); setPGran('week'); }
    if (kind === 'month') { f = new Date(y, m, 1); setPGran('week'); }
    if (kind === 'quarter') { f = new Date(y, m - (m % 3), 1); setPGran('month'); }
    if (kind === 'year') { f = new Date(y, 0, 1); setPGran('month'); }
    if (!f) { return; }
    var fs0 = iso(f); var ts0 = iso(now); setFrom(fs0); setTo(ts0); load(fs0, ts0);
  }
  function prefixOf(c) { var m0 = String(c.release_raw || '').match(/^\s*(\d{4})\s*-/); return m0 ? m0[1] : ''; }
  function periodView() {
    var cells = (data.cells || []).filter(function (c) { var p0 = prefixOf(c); return pPre === 'all' || (pPre === 'other' ? ['1001', '1002', '1003'].indexOf(p0) < 0 : p0 === pPre); });
    // v55.83-VQ (Codex 22:50 P1) — the server's own answer decides (can_see_margin false), also for a period with no sales at all; the
    // missing-field check stays as a second lock
    var hidden = !showProfit || cells.some(function (c) { return c.goods_profit === undefined || c.profit === undefined; });
    // v55.83-XK — a researcher: no revenue in this table (nor the goods cost worked out from it); the open tasks are still listed
    var revH = !!(data && data.revenue_hidden === true); var REV_PERIOD = { goods_revenue: 1, transport_revenue: 1, uncounted_revenue: 1, goods_cost: 1 };
    var add = addPeriodCell; // v55.83-VT — the sums live in src/lib/pnl-period.js (tested), unchanged, plus the combined shipping amount
    // v55.83-UD — total profit is ALWAYS goods profit + transport profit (each over the lines whose costs are known)
    var settle = settlePeriodRow; var blank = blankPeriodRow;
    var by = {}; var tot = blank('total', 'Total');
    cells.forEach(function (c) { var b = bucketOf(c.invoice_date, pGran); var r = by[b.key] || (by[b.key] = blank(b.key, b.label)); add(r, c); add(tot, c); });
    // v55.83-VQ (Codex 22:20) — every period between the report's two dates has a row, also one with no sales (its expenses still count)
    bucketsBetween(effFrom, effTo, pGran).forEach(function (b0) { if (!by[b0.key]) { by[b0.key] = blank(b0.key, b0.label); } });
    var rows = Object.keys(by).sort().map(function (k) { return settle(by[k]); }); settle(tot);
    var periodColumns = ['Period', 'Pounds', 'Goods profit', 'Transport profit', 'Total profit', 'A · Warehouse / Office', 'C · Partner fee', 'D · Payroll', 'E · Taxes', 'Uncategorized expenses', 'FINAL P&L', 'Goods revenue', 'Goods cost', 'Margin', 'Avg profit / lb', 'Transport charged', 'Trucking (our cost)', 'Freight (our cost)', 'Lines'].filter(showColumn);
    function cell(r, f, isProfit) {
      if (isProfit && hidden) { return '🔒'; }
      if (revH && REV_PERIOD[f]) { return '🔒'; } // v55.83-XK
      var v = r[f] / 100; var miss = r.miss[f] || 0;
      return <span><span style={negativeInk(v)}>{(v < 0 ? '−$' : '$') + fmt(Math.abs(v))}</span>{miss > 0 && (r.key === 'total' ? <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{miss + ' sale line(s) missing this'}</div> : <button onClick={function (e) { e.stopPropagation(); setPOpen(r.key); }} title="Show these sale lines and how to fix them" style={{ display: 'block', marginLeft: 'auto', color: '#b45309', fontSize: 9, fontWeight: 800, textDecoration: 'underline', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>{miss + ' missing — see & fix'}</button>)}</span>;
    }
    function pct(a, b) { if (hidden) { return '🔒'; } if (!b) { return '—'; } var value = Math.round(a / b * 1000) / 10; return <span style={negativeInk(value)}>{value + '%'}</span>; }
    function csv() {
      var head = ['Period', 'Lines', 'Pounds', 'Yards (kept in yards)', 'Goods revenue', 'Goods cost (goods + commission + inbound + bonded + included CNF shipping)', 'Goods profit', 'Goods margin %', 'Transport charged', 'Trucking (our cost)', 'Freight (our cost)', 'Transport profit', 'Total profit (goods + transport)', 'Revenue not counted (cost unknown)', 'Lines not complete', 'Expense dates', 'A Warehouse / Office', 'C Partner fee', 'D Payroll', 'E Taxes', 'Uncategorized expenses (not taken off)', 'Held with RTM / NextTrade at the end of the period (not an expense)', 'Paid through RTM / NextTrade (bills they settled — information only, not deducted; recognition follows the underlying bills and allocations)', 'FINAL P&L (total profit − A − C − D − E)', 'Final P&L complete?'];
      var lines = [head].concat(rows.concat([tot]).map(function (r) { return [r.label, r.lines, Math.round(r.pounds), Math.round(r.yards || 0), revH ? 'hidden' : r.goods_revenue / 100, revH ? 'hidden' : r.goods_cost / 100, hidden ? '' : r.goods_profit / 100, hidden ? '' : (r.goods_revenue ? Math.round(r.goods_profit / r.goods_revenue * 1000) / 10 : ''), revH ? 'hidden' : r.transport_revenue / 100, r.trucking_cost / 100, r.freight_cost / 100, hidden ? '' : r.transport_profit / 100, hidden ? '' : r.profit / 100, revH ? 'hidden' : r.uncounted_revenue / 100, r.incomplete].concat((function () {
        // the expense columns of the CSV follow the screen exactly: empty when not shown there (other release filter, locked, not loaded, total incomplete)
        var e = expOn ? expOf(r) : null; var isTot = r.key === 'total';
        if (!e || e.status !== 'ok') { return [e && e.from ? e.from + ' to ' + e.to : '', '', '', '', '', '', '', '', '', expOn ? (e ? (e.why || e.status) : 'not loaded') : expOff.short]; }
        var f = (hidden || (isTot && !e.complete)) ? { cents: null, complete: false } : finalPnl(r.profit, e.cols, (r.incomplete || 0) + (r.uncounted || 0));
        return [isTot ? (e.loaded + ' of ' + e.periods + ' periods') : e.from + ' to ' + e.to, e.cols.A.cents / 100, e.cols.C.cents / 100, e.cols.D.cents / 100, e.cols.E.cents / 100, e.cols.unassigned.cents / 100, (e.cols.held ? e.cols.held.cents : 0) / 100, isSuper ? (e.cols.paid_through_cents || 0) / 100 : '', f.cents === null ? '' : f.cents / 100, f.cents === null ? 'not shown' : (f.complete ? 'yes' : (f.assumed !== 0 ? 'provisional — ' + (f.assumed / 100) + ' assumed already inside profit by category name' + (e.cols.unassigned.cents !== 0 ? '; uncategorized not taken off' : '') : 'known part only'))];
      })()); }));
      var text = lines.map(function (l) { return l.filter(function (_, i) { return showColumn(head[i]); }).map(function (x) { var t0 = String(x === null || x === undefined ? '' : x); return /[",\n]/.test(t0) ? '"' + t0.replace(/"/g, '""') + '"' : t0; }).join(','); }).join('\n');
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = 'pnl-by-' + pGran + '-' + (pPre === 'all' ? 'all' : pPre) + '-' + (from || 'start') + '-to-' + (to || 'today') + '.csv'; a.click();
    }
    function money(c) { return c === null || c === undefined ? '🔒' : (c < 0 ? '−$' : '$') + fmt(Math.abs(c / 100)); }
    function breakdownPanel(r, cs) {
      var bd = periodBreakdown(cs, hidden);
      function side(group, title, color) {
        return <div style={{ flex: '1 1 320px', minWidth: 300 }}>
          <div className="font-extrabold text-[11px] mb-1" style={{ color: color }}>{title}</div>
          <table className="w-full text-[11px]" style={{ background: '#ffffff', border: '1px solid ' + LINE }}><tbody>{bd.categories.filter(function (x) { return x.group === group && (showProfit || (x.kind !== 'profit' && x.key !== 'goods_revenue')); }).map(function (x) {
            var isP = x.kind === 'profit';
            return <tr key={x.key} style={{ borderTop: '1px solid ' + LINE, fontWeight: isP ? 800 : 400, background: isP ? '#ecfdf5' : '#ffffff', color: INK }}>
              <td className="px-2 py-1">{(x.kind === 'out' ? '− ' : x.kind === 'in' ? '+ ' : '= ') + x.label}</td>
              <td className="px-2 py-1 text-right tabular-nums" style={isP && x.cents !== null && x.cents >= 0 ? { color: '#065f46' } : negativeInk(x.cents)}>{money(x.cents)}{x.missing > 0 && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{x.missing + ' line(s) missing — listed under “Lines to fix”'}</div>}</td>
            </tr>; })}</tbody></table>
        </div>;
      }
      function list(title, items) {
        return <div style={{ flex: '1 1 320px', minWidth: 300 }}>
          <div className="font-extrabold text-[11px] mb-1" style={{ color: INK }}>{title + ' (' + items.length + ')'}</div>
          <div className="overflow-auto pl-scroll" style={{ maxHeight: 240, border: '1px solid ' + LINE, background: '#ffffff' }}><table className="w-full text-[11px]">
            <thead><tr style={{ background: '#f1f5f9', color: '#334155' }}>{['', 'Pounds'].concat(showProfit ? ['Goods profit', 'Transport profit', 'Total'] : []).map(function (h, i) { return <th key={i} className={'px-2 py-1 font-bold ' + (i === 0 ? 'text-left' : 'text-right')}>{h}</th>; })}</tr></thead>
            <tbody>{items.map(function (it) { return <tr key={it.name} style={{ borderTop: '1px solid ' + LINE, color: INK }}>
              <td className="px-2 py-1">{it.name}{it.missing > 0 && <span style={{ color: '#b45309', fontWeight: 700 }}>{' · some costs not known yet'}</span>}</td>
              <td className="px-2 py-1 text-right tabular-nums">{qtyText(it.pounds, it.yards)}</td>
              {showProfit && <td className="px-2 py-1 text-right tabular-nums" style={negativeInk(it.goods_profit)}>{money(it.goods_profit)}</td>}
              {showProfit && <td className="px-2 py-1 text-right tabular-nums" style={negativeInk(it.transport_profit)}>{money(it.transport_profit)}</td>}
              {showProfit && <td className="px-2 py-1 text-right tabular-nums font-extrabold" style={it.profit === null ? undefined : { color: it.profit >= 0 ? '#065f46' : '#7f1d1d' }}>{money(it.profit)}</td>}
            </tr>; })}</tbody></table></div>
        </div>;
      }
      // v55.83-VQ (Max: "what does this mean? how do I go and fix it?") — the lines behind every amber note, why, and where to fix
      var fx = linesToFix(cs, revH ? false : hidden, { revenueHidden: revH }); // v55.83-XK — a researcher keeps the list (no revenue in it)
      function goFix(where, row) { setFull(false); setOpen(null); if (where === 'invoice' && row) { setSearchQ(String(row.invoice || '')); setView('invoice'); if (row.invoice_id) { setOpen('invoice:' + row.invoice_id); } } else { setView(where === 'containers' ? 'containers' : (where === 'invoice' ? 'invoice' : 'setup')); } }
      // v55.83-VS (Max, Nov 20: "MUCH more clarity on what to fix exactly ... user friendly to resolve and to update after resolved") —
      // WHAT REMAINS OPEN: one row per thing to do. Shipping is typed right here (0 is a figure); saving reloads the report, so a
      // resolved row leaves the list by itself.
      var ot = openTasks(cs, revH ? false : hidden, { revenueHidden: revH });
      var invs = periodInvoices(cs, hidden);
      // v55.83-ZN (Max, 26 Nov) — ONE clear button per row: t.fix (from openTasks) names the exact place; goPlace opens it, highlights it,
      // shows the row's direction there and keeps the way back. A unit the description names itself ("… BY KGs") is one click: ✓ Yes, kilos.
      function fixBtn(t) {
        var f = t.fix; if (!f) { return null; }
        if ((f.go === 'unit' || f.go === 'names' || f.go === 'link') && !canEdit) { return <span style={{ color: SUB }}>needs “P&L: Edit Product Costs”</span>; }
        return <button onClick={function (e) { e.stopPropagation(); goPlace(t); }} title={f.direction || ''} className="px-2.5 py-1 rounded font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>{f.label}</button>;
      }
      function sugBtn(t) {
        var s0 = t.suggest; if (!s0 || !canEdit) { return null; }
        return <button disabled={busy} onClick={function (e) { e.stopPropagation(); act({ action: 'set_name_unit', names: [s0.name], unit: s0.unit }, 'Saved: “' + s0.name + '” is sold in ' + s0.words + '. The list is refreshed.'); }} title={'Its name says ' + s0.words + ': saves that unit for “' + s0.name + '”'} className="px-2.5 py-1 rounded font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>{'✓ Yes, ' + s0.words}</button>;
      }
      function taskAction(t) {
        if (t.action === 'type') {
          if (!canEdit) { return <span style={{ color: SUB }}>needs “P&L: Edit Product Costs”</span>; }
          if (!data.part_estimates_ready) { return <button onClick={function (e) { e.stopPropagation(); goFix('containers', null); }} className="px-2 py-0.5 rounded font-extrabold" style={{ background: '#b45309', color: '#ffffff' }}>Open Containers →</button>; }
          var tk = 'ot:' + t.key; var inv0 = (t.invoices || []).filter(function (x) { return !!x.invoice_id; })[0];
          return <span className="flex gap-1 items-center flex-wrap justify-end" onClick={function (e) { e.stopPropagation(); }}>{fixBtn(t)}<span style={{ color: SUB }}>or type it here:</span>
            <span>$</span><input value={draft[tk] === undefined ? '' : draft[tk]} onChange={function (e) { d(tk, e.target.value); }} placeholder={t.part + ' cost'} aria-label={t.part + ' cost for release ' + t.release} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({ width: 96 }, inp)} />
            <button disabled={draft[tk] === undefined || String(draft[tk]).trim() === ''} onClick={function (e) { e.stopPropagation(); act({ action: 'set_part_estimate', release: t.release, part: t.part, amount: draft[tk] }, (t.part === 'trucking' ? 'Trucking' : 'Freight') + ' saved for ' + t.release + '. The list is refreshed.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[tk]; setDraft(o); } }); }} className="px-2 py-0.5 rounded font-extrabold" style={{ background: (draft[tk] === undefined || String(draft[tk]).trim() === '') ? '#94a3b8' : '#047857', color: '#ffffff' }}>Save</button>
          </span>;
        }
        if (t.action === 'cost') {
          if (!canEdit) { return <span style={{ color: SUB }}>needs “P&L: Edit Product Costs”</span>; }
          if (!data.manual_costs_ready) { return fixBtn(t); }
          var ck = 'oc:' + t.key; var cEmpty = draft[ck] === undefined || String(draft[ck]).trim() === '';
          return <span className="flex gap-1 items-center flex-wrap justify-end" onClick={function (e) { e.stopPropagation(); }}>{fixBtn(t)}<span style={{ color: SUB }}>or type the cost here:</span>
            <span>$</span><input value={draft[ck] === undefined ? '' : draft[ck]} onChange={function (e) { d(ck, e.target.value); }} placeholder={t.cost_unit === 'sold_unit' ? 'cost per yd' : 'cost per lb'} aria-label={'Cost per ' + (t.cost_unit === 'sold_unit' ? 'yard' : 'pound') + ' of ' + t.product} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({ width: 96 }, inp)} /><span>{t.cost_unit === 'sold_unit' ? 'per yd' : 'per lb'}</span>
            <button disabled={cEmpty} onClick={function (e) { e.stopPropagation(); act({ action: 'set_manual_cost', level: 'group', group_id: t.group_id, cost_unit: t.cost_unit === 'sold_unit' ? 'sold_unit' : 'lb', cost_per_lb: draft[ck], commission_per_lb: '' }, 'Cost saved for ' + t.product + ' (typed by hand). The list is refreshed.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[ck]; setDraft(o); } }); }} className="px-2 py-0.5 rounded font-extrabold" style={{ background: cEmpty ? '#94a3b8' : '#047857', color: '#ffffff' }}>Save</button>
          </span>;
        }
        // v55.83-VT kept (Max, Nov 20: "it should give you that pop-up there, what to fix, and then it'll update it in its own place"):
        // the unit can still be picked right in the row; ZN adds the one-click proposal and the button to the exact place in Set-up
        var nmList = (t.kind === 'pounds' || t.kind === 'not_shared') ? (t.names || []) : (t.fix && t.fix.go === 'unit' && t.fix.name ? [t.fix.name] : []);
        return <span className="flex gap-1 items-center flex-wrap justify-end" onClick={function (e) { e.stopPropagation(); }}>{sugBtn(t)}
          {canEdit && nmList.map(function (nm) { return <span key={nm} className="flex gap-1 items-center">{nmList.length > 1 ? <b style={{ maxWidth: 220 }}>{nm}</b> : null}<span style={{ color: SUB }}>{t.suggest ? 'or pick:' : 'pick here:'}</span>
            <select value="" disabled={busy} aria-label={'Unit of ' + nm} onChange={function (e) { var u = e.target.value; if (!u) { return; } act({ action: 'set_name_unit', names: [nm], unit: u }, 'Unit saved for “' + nm + '”. The list is refreshed.'); }} className="nt-light px-1.5 py-0.5 rounded text-[11px] font-bold" style={inp}>
              <option value="">pick the unit…</option>{['lb', 'kg', 't', 'yd', 'lm'].map(function (u) { return <option key={u} value={u}>{UNIT_WORDS[u]}</option>; })}</select></span>; })}
          {fixBtn(t)}</span>;
      }
      // v55.83-WN — a button on a sale line jumps to its numbered row above, marks it for a moment and puts the cursor in its box / menu
      function goTask(f) { try { var el = document.getElementById('nt-open-task-' + f.n); if (!el) { return; } el.scrollIntoView({ block: 'center', behavior: 'smooth' }); var old = el.style.boxShadow; el.style.boxShadow = 'inset 0 0 0 3px #f59e0b'; setTimeout(function () { el.style.boxShadow = old; }, 2500); var first = el.querySelector('input, select') || el.querySelector('span:last-child button'); if (first && first.focus) { first.focus({ preventScroll: true }); } } catch (eG) {} }
      var openBox = ot.tasks.length === 0 ? null : <div className="mb-2 rounded-lg" style={{ background: '#ffffff', border: '1px solid #f59e0b' }}>
        <div className="px-2 py-1.5 font-extrabold text-[12px]" style={{ background: '#fef3c7', color: '#92400e' }}>{'What remains open in ' + r.label + ': ' + ot.tasks.length + ' thing(s) to fix, covering ' + ot.lines + ' sale line(s). Fix one and it leaves this list.'}</div>
        {ot.tasks.slice(0, 100).map(function (t, i) { return <div key={t.key} id={'nt-open-task-' + (i + 1)} data-task-key={t.key} className="px-2 py-1.5 text-[11px] flex gap-2 items-start flex-wrap" style={{ borderTop: '1px solid ' + LINE, color: INK }}>
          <span style={{ flex: '1 1 420px' }}><b>{(i + 1) + '. ' + t.title + '.'}</b>
            <div className="mt-0.5">{t.what || t.how}</div>
            {t.todo ? <div className="mt-0.5"><b style={{ color: '#92400e' }}>What to do: </b>{t.todo}</div> : null}
            <div className="mt-0.5" style={{ color: SUB }}>{t.lines + ' line(s)' + (t.sold_for === null || t.sold_for === undefined ? '' : ', sold for $' + fmt(t.sold_for)) /* v55.83-XK — no sale amount for a researcher */ + ((t.kind === 'trucking' || t.kind === 'freight') && t.charged > 0 ? ' · the invoice charges the customer $' + fmt(t.charged) + ' for shipping' : '') + (t.invoices.length ? ' · invoice ' : '')}{t.invoices.slice(0, 6).map(function (x) { return x.invoice_id ? <button key={x.invoice} onClick={function (ev) { ev.stopPropagation(); setPeekId(x.invoice_id); }} title="Open this invoice on top of this page" className="mr-1 px-1.5 rounded font-extrabold" style={{ background: '#dbeafe', color: '#1d4ed8', border: '1px solid #93c5fd' }}>{x.invoice + ' ↗'}</button> : <span key={x.invoice} className="mr-1">{x.invoice}</span>; })}{t.invoices.length > 6 ? '+' + (t.invoices.length - 6) + ' more' : ''}</div></span>
          <span>{taskAction(t)}</span>
        </div>; })}
        {ot.tasks.length > 100 && <div className="px-2 py-1 text-[10px]" style={{ color: SUB }}>{'Showing the first 100 of ' + ot.tasks.length + '.'}</div>}
        <div className="px-2 py-1 text-[10px]" style={{ color: SUB, borderTop: '1px solid ' + LINE }}>A figure that is already there — a bill, a typed figure or an estimate, also 0 — counts as known and is not listed. A bill for the release always replaces a typed figure or an estimate.</div>
      </div>;
      var fixBox = fx.rows.length === 0 ? null : <div id="nt-fix-list" className="mb-3 rounded-lg p-2" style={{ background: '#fffbeb', border: '2px solid #f59e0b' }}>
        <div className="font-extrabold text-[12px]" style={{ color: '#92400e' }}>{'⚠ Lines to fix — ' + fx.rows.length + ' of ' + fx.total + ' sale lines in ' + r.label + ' are missing a cost, so their profit is not counted yet.'}</div>
        {openBox}
        <div className="text-[11px] mb-1" style={{ color: '#92400e' }}>The same sale lines, one by one. Click what is missing on a line and it takes you to its number in the list above, where it is fixed:</div>
        <div className="overflow-auto pl-scroll mt-1" style={{ maxHeight: 260, border: '1px solid ' + LINE, background: '#ffffff' }}><table className="w-full text-[11px]">
          <thead><tr style={{ background: '#fef3c7', color: '#92400e' }}>{['Invoice', 'Date', 'Customer', 'Product', 'Release', 'Sold for', 'What is missing', ''].filter(showColumn).map(function (h, i) { return <th key={i} className={'px-2 py-1 font-bold ' + (i === 5 ? 'text-right' : 'text-left')}>{h}</th>; })}</tr></thead>
          <tbody>{fx.rows.slice(0, 300).map(function (w, i) { return <tr key={i} style={{ borderTop: '1px solid ' + LINE, color: INK }}>
            <td className="px-2 py-1 font-bold">{w.invoice}</td><td className="px-2 py-1">{w.invoice_date}</td><td className="px-2 py-1">{w.customer}</td><td className="px-2 py-1">{w.product}</td><td className="px-2 py-1">{w.release || '—'}</td>
            {showProfit && <td className="px-2 py-1 text-right tabular-nums">{w.sold_for === null ? '—' : usd(w.sold_for)}</td>}<td className="px-2 py-1"><FixChips fixes={(ot.by_line || {})[w.idx]} fallback={w.missing_text} onGo={goTask} /></td>
            <td className="px-2 py-1 text-right">{/* v55.83-VR (Max, Nov 20: "it just closes full screen but invoice never comes up") — the invoice itself opens on top, right here, also in full screen; the second button goes to its row in By invoice */}
              {showProfit && w.invoice_id ? <button onClick={function (e) { e.stopPropagation(); setPeekId(w.invoice_id); }} className="px-2 py-0.5 rounded font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>Open this invoice →</button> : null}
              <button onClick={function (e) { e.stopPropagation(); goFix('invoice', w); }} className="ml-1 px-2 py-0.5 rounded font-bold" style={{ background: '#ffffff', color: '#1d4ed8', border: '1px solid #bfdbfe' }}>its row in By invoice</button></td>
          </tr>; })}</tbody></table></div>
        {fx.rows.length > 300 && <div className="text-[10px] mt-1" style={{ color: SUB }}>{'Showing the 300 biggest of ' + fx.rows.length + '.'}</div>}
      </div>;
      return <div>
        {/* v55.83-ZN — back from fixing a row: it says whether that row is now gone (fixed) or what is still open, from the reloaded report */}
        {fromFormula && fromFormula.key === r.key && <div className="mb-2"><button onClick={function (e) { e.stopPropagation(); setFromFormula(null); setFShow({ key: r.key, pinned: true }); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #1d4ed8' }}>{'← Back to “How ' + fromFormula.label + ' is worked out”'}</button><span className="ml-2 text-[11px]" style={{ color: SUB }}>Its figures are worked out again from what you fix here.</span></div>}
        {fixReturned && (function () {
          // ZN rev2 (Codex 26 Nov) — said ONLY from the reload made on the way back (or a later one): loading → "checking"; failed → the error and
          // Try again, never a verdict from the old figures; ok → Fixed (the row has left the list) or Still open (what is left). Shown also when
          // that was the period's LAST issue (this sits outside the fix box, which is gone when the list is empty).
          var vd = returnVerdict(fixReturned, refresh, ot.tasks); var st = vd.state === 'fixed' || vd.state === 'still_open' ? 'ok' : vd.state; var still = vd.still;
          var look = st === 'loading' ? { background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1' } : st === 'failed' ? { background: '#fee2e2', color: '#7f1d1d', border: '2px solid #dc2626' } : (still ? { background: '#fef3c7', color: '#78350f', border: '2px solid #f59e0b' } : { background: '#dcfce7', color: '#14532d', border: '2px solid #16a34a' });
          var words = st === 'loading' ? 'Checking the list again…' : st === 'failed' ? '⚠ The list could not be checked again, so it is not known yet whether “' + fixReturned.title + '” is fixed. ' + (refresh.error || '') : (still ? '⚠ Still open: ' + still.title + '. ' + (still.todo || still.how) : '✓ Fixed: ' + fixReturned.title + ' — it has left the list.' + (vd.none_left ? ' Nothing is left to fix in ' + r.label + '.' : ''));
          return <div id="nt-fix-returned" role="status" data-state={vd.state} className="mb-2 rounded-lg px-2 py-1.5 text-[12px] font-bold flex gap-2 items-center flex-wrap" style={look}><span style={{ flex: '1 1 300px' }}>{words}</span>
            {st === 'failed' ? <button onClick={function (e) { e.stopPropagation(); setFixReturned(Object.assign({}, fixReturned, { seq: loadSeq.current + 1 })); load(applied.from, applied.to); }} className="px-2 py-0.5 rounded font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>Try again</button> : null}
            <button onClick={function (e) { e.stopPropagation(); setFixReturned(null); }} className="px-2 py-0.5 rounded font-bold" style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1' }}>OK</button></div>; })()}
        {fixBox}
        {/* Codex 07:20 P2 — shown on its own, also when the period has nothing to fix; openTasks returns no list at all to a person who may not see profit */}
        <CombinedShippingNote combined={ot.combined} />
        <div className="font-extrabold text-[12px] mb-2" style={{ color: INK }}>{r.label + ' — breakdown · ' + bd.lines + ' line(s) · ' + fmt0(bd.pounds) + ' lb' + (bd.yards > 0 ? ' + ' + fmt0(bd.yards) + ' yd kept in yards' : '')}{showProfit && (' · total profit ' + money(bd.total.profit) + ' (goods ' + money(bd.total.goods_profit) + ' + transport ' + money(bd.total.transport_profit) + ')')}</div>
        <div className="flex gap-3 flex-wrap mb-2">{side('goods', 'GOODS', '#1e3a8a')}{side('transport', 'TRANSPORTATION', '#7c2d12')}</div>
        <div className="flex gap-3 flex-wrap">{list('By product', bd.products)}{list('By customer', bd.customers)}</div>
        {/* v55.83-VT (Max, Nov 20: "open the invoice from this page with a button that produces a pop up") */}
        <div className="mt-2"><div className="font-extrabold text-[11px] mb-1" style={{ color: INK }}>{'Invoices in ' + r.label + ' (' + invs.length + ')' + (showProfit ? ' — Open shows the invoice on top of this page' : '')}</div>
          <div className="overflow-auto pl-scroll" style={{ maxHeight: 260, border: '1px solid ' + LINE, background: '#ffffff' }}><table className="w-full text-[11px]">
            <thead><tr style={{ background: '#f1f5f9', color: '#334155' }}>{['Invoice', 'Date', 'Customer', 'Release', 'Lines', 'Sold for', 'Total profit', ''].filter(showColumn).map(function (h, i) { return <th key={i} className={'px-2 py-1 font-bold ' + (i >= 4 && i <= 6 ? 'text-right' : 'text-left')}>{h}</th>; })}</tr></thead>
            <tbody>{invs.map(function (iv) { return <tr key={iv.key} style={{ borderTop: '1px solid ' + LINE, color: INK }}>
              <td className="px-2 py-1 font-bold">{iv.invoice}</td><td className="px-2 py-1">{iv.date}</td><td className="px-2 py-1">{iv.customer}</td><td className="px-2 py-1">{iv.releases.join(', ') || '—'}</td><td className="px-2 py-1 text-right tabular-nums">{iv.lines}</td>
              {showProfit && <td className="px-2 py-1 text-right tabular-nums" style={negativeInk(iv.sold_cents)}>{money(iv.sold_cents)}</td>}{showProfit && <td className="px-2 py-1 text-right tabular-nums font-extrabold" style={negativeInk(iv.profit)}>{money(iv.profit)}{iv.missing > 0 && <span style={{ color: '#b45309', fontWeight: 700 }}>{' · known part'}</span>}</td>}
              <td className="px-2 py-1 text-right">{showProfit && iv.invoice_id ? <button onClick={function (ev) { ev.stopPropagation(); setPeekId(iv.invoice_id); }} className="px-2 py-0.5 rounded font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>Open ↗</button> : null}</td></tr>; })}</tbody></table></div></div>
        {expPanel(r)}
        <div className="text-[10px] mt-1" style={{ color: SUB }}>The commission taken off above is the per-pound commission inside goods profit; there is no separate commission expense column. FINAL P&L = total profit − A − C − D − E. Profit is dated by invoice date; expenses by the date the money left the bank.</div>
      </div>;
    }
    // v55.83-VQ — the expense columns. Only with ALL releases: the Income Statement's expenses are the whole company's and cannot
    // be split by release prefix. The Total row adds the periods that have loaded and says so when some have not.
    // v55.83-VQ (Codex 22:50 P2) — and only with a FROM date: with no start the periods before the first sale are unknown (a month
    // with rent and no invoice would be missed), so no expenses and no final figure are worked out at all
    var expOff = expensesOffReason(pPre === 'all', !!effFrom); // v55.83-VR — one reason for the table line, the opened period and the CSV
    var expOn = pPre === 'all' && !!effFrom; var EXK = ['A', 'C', 'D', 'E', 'unassigned'];
    var expKeys = rows.filter(function (r0) { return r0.key !== 'zz'; }).map(function (r0) { return r0.key; });
    var totalExp = totalExpenses(expKeys, pExp, expScope);
    function expOf(r) { return r.key === 'total' ? totalExp : pExp[expScope + '|' + r.key]; }
    function comparisonPanel() {
      if (hidden || revH) { return null; }
      var dated = rows.filter(function (r) { return r.key !== 'zz'; });
      if (!dated.length) { return null; }
      var options = dated.length > 1 && dated.length === rows.length ? dated.concat([tot]) : dated;
      var picked = options.find(function (r) { return r.key === (comparisonKey || pOpen); }) || options[0];
      var exp = expOn ? expOf(picked) : null;
      var compare = picked.key === 'total' ? (expOn && combinePaidComparisons(dated.map(function (r) { return expOf(r)?.paidComparison; }))) : exp?.paidComparison;
      var status = !expOn ? expOff.long : exp?.why || (exp?.status === 'ok' ? 'Payment comparison unavailable for these dates or permissions.' : 'Loading payments…');
      if (expOn && picked.key === 'total' && !exp.complete) { status = 'The comparison total appears once all selected periods have loaded.'; }
      var pnl = exp?.status === 'ok' && (picked.key !== 'total' || exp.complete)
        ? finalPnl(picked.profit, exp.cols, (picked.incomplete || 0) + (picked.uncounted || 0)) : null;
      var invoiceRows = periodInvoices(cells.filter(function (c) { return picked.key === 'total' || bucketOf(c.invoice_date, pGran).key === picked.key; }), false, true)
        .map(function (iv) { return { id: iv.key, invoice_id: iv.invoice_id, ref: iv.invoice, who: iv.customer, date: iv.date, cents: iv.sold_cents }; });
      function fixCosts() {
        setPOpen(picked.key);
        window.requestAnimationFrame(function () { window.requestAnimationFrame(function () { document.getElementById('nt-fix-list')?.scrollIntoView({ block: 'start' }); }); });
      }
      return <PeriodPaidComparison key={picked.key} period={picked} periods={options} onPeriod={setComparisonKey} comparison={compare} status={status} invoiceRows={invoiceRows} onOpenInvoice={setPeekId}
        basis={expenseBasis} onBasisChange={setExpenseBasis} categoryPicker={catPicker}
        onOpenTransactions={canPick && props.onGo ? function () { onGo('all_txns', { backLabel: 'the expense breakdown' }); } : null}
        onOpenBill={function (bill) { openBill(Object.assign({}, bill, { vendor: bill.who, bill_number: bill.ref, paid_date: bill.date, comparison_record: true })); }}
        pnl={pnl} pnlExpenses={exp?.cols} onOpenPnl={function () { setFShow({ key: picked.key, pinned: true }); }}
        onFixCosts={picked.key === 'total' ? null : fixCosts} />;
    }
    function expCell(r, k) {
      if (!expOn) { return '—'; }
      var e = expOf(r); if (!e || e.status === 'loading') { return '…'; }
      if (e.status === 'locked') { return '🔒'; }
      if (e.status !== 'ok') { return <span title={e.why} style={{ color: '#b45309' }}>n/a</span>; }
      return <span><span style={negativeInk(e.cols[k].cents)}>{money(e.cols[k].cents)}</span>{r.key === 'total' && !e.complete && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{e.loaded + ' of ' + e.periods + ' periods only'}</div>}
        {k === 'A' && isSuper && e.cols.paid_through_cents > 0 && <div style={{ color: '#1d4ed8', fontSize: 9, fontWeight: 700 }} title="Bills RTM / NextTrade settled for you this period (trucking, inbound, fees, …), linked to a transfer or not. Information only; not deducted again here. Cost recognition follows the underlying bills and allocations.">{'(' + money(e.cols.paid_through_cents) + ' paid through RTM / NextTrade)'}</div>}</span>;
    }
    // v55.83-VT — the formula of the row: shows while the mouse is on the button, stays when the button is clicked
    function fBtn(r) { return <button onClick={function (ev) { ev.stopPropagation(); setFShow(fShow && fShow.key === r.key && fShow.pinned ? null : { key: r.key, pinned: true }); }} onMouseEnter={function () { if (!fShow || !fShow.pinned) { setFShow({ key: r.key, pinned: false }); } }} onMouseLeave={function () { if (fShow && !fShow.pinned) { setFShow(null); } }} title="How this figure is worked out — what was used and what was not" aria-label={'How the final P&L of ' + r.label + ' is worked out'} style={{ marginLeft: 4, padding: '0 5px', borderRadius: 999, border: '1px solid #0f172a', background: '#ffffff', color: '#0f172a', fontSize: 10, fontWeight: 800, cursor: 'pointer' }}>ƒ how?</button>; }
    function finalCell(r) {
      if (!expOn) { return '—'; } if (hidden) { return '🔒'; }
      var e = expOf(r); if (!e || e.status === 'loading') { return '…'; }
      if (e.status === 'locked') { return '🔒'; }
      if (e.status !== 'ok') { return <span title={e.why} style={{ color: '#b45309' }}>n/a</span>; }
      if (r.key === 'total' && !e.complete) { return <span style={{ color: '#b45309', fontSize: 10, fontWeight: 700 }} title="A total with periods missing is not a total">not shown until every period has its expenses</span>; }
      var f = finalPnl(r.profit, e.cols, (r.incomplete || 0) + (r.uncounted || 0));
      return <span style={{ color: f.cents >= 0 ? '#065f46' : '#7f1d1d' }}>{money(f.cents)}{fBtn(r)}
        {e.cols.unassigned.cents !== 0 && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{'if the uncategorized is all expense: ' + money(f.cents - e.cols.unassigned.cents)}</div>}
        {f.assumed !== 0 && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{'provisional: ' + money(f.assumed) + ' of supplier / trucker payments assumed already inside profit'}</div>}
        {f.unconfirmed > 0 && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{'provisional: ' + money(f.unconfirmed) + ' sent to the RTM / NextTrade account is not confirmed yet — ƒ how? → A'}</div>}
        {f.rtm_provisional_cents > 0 && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{money(f.rtm_provisional_cents) + ' in provisional RTM Professional Fees — ƒ how? → A'}</div>}
        {!f.complete && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>known part only</div>}</span>;
    }
    function expPanel(r) {
      if (!expOn) { return <div className="text-[11px] mt-2" style={{ color: SUB }}>{expOff.long}</div>; }
      var e = expOf(r); if (!e || e.status !== 'ok') { return <div className="text-[11px] mt-2" style={{ color: '#b45309' }}>{e && e.why ? e.why : 'Expenses for this period are loading…'}</div>; }
      var groups = [['A', 'A · Warehouse / Office'], ['C', 'C · Partner fee'], ['D', 'D · Payroll'], ['E', 'E · Taxes'], ['unassigned', 'Uncategorized expenses — not taken off the profit yet'], ['held', 'Funds with RTM / NextTrade — held with them at the end of these dates: NOT an expense'], ['in_profit', 'Paid to suppliers, truckers, brokers — ASSUMED already inside goods and transport profit (by the category’s name, not checked line by line), so NOT taken off again']];
      return <div className="mt-2">
        <div className="font-extrabold text-[11px] mb-1" style={{ color: '#7c2d12' }}>{'EXPENSES paid ' + e.from + ' → ' + e.to + ' (from the Income Statement, real-cost look)'}</div>
        <div className="flex gap-3 flex-wrap">{groups.map(function (g) { var col = e.cols[g[0]]; var wide = xOpen && xOpen.indexOf(r.key + '|' + g[0] + '|') === 0;
          return <div key={g[0]} style={{ flex: wide ? '1 1 100%' : '1 1 260px', minWidth: 240 }}><table className="w-full text-[11px]" style={{ background: '#ffffff', border: '1px solid ' + LINE }}><tbody>
            <tr style={{ background: g[0] === 'unassigned' ? '#fef3c7' : (g[0] === 'held' ? '#dcfce7' : (g[0] === 'in_profit' ? '#f1f5f9' : '#ffedd5')), color: INK, fontWeight: 800 }}><td className="px-2 py-1">{g[1]}</td><td className="px-2 py-1 text-right tabular-nums" style={negativeInk(col.cents)}>{money(col.cents)}</td></tr>
            {col.cats.map(function (c0) { var xk = r.key + '|' + g[0] + '|' + c0.key; var isX = xOpen === xk;
              return [<tr key={c0.key} onClick={function (ev) { ev.stopPropagation(); setXOpen(isX ? null : xk); }} title={isX ? 'Close' : 'Show what is behind this figure'} style={{ borderTop: '1px solid ' + LINE, color: INK, cursor: 'pointer', background: isX ? '#e0f2fe' : '#ffffff' }}><td className="px-2 py-1"><span style={{ color: '#1d4ed8', fontWeight: 800 }}>{isX ? '▾ ' : '▸ '}</span><span style={{ textDecoration: 'underline' }}>{c0.label}</span></td><td className="px-2 py-1 text-right tabular-nums" style={negativeInk(c0.cents)}>{money(c0.cents)}</td></tr>,
                isX ? <tr key={c0.key + ':x'}><td colSpan={2} style={{ background: '#f0f9ff', borderTop: '1px solid #7dd3fc', padding: 4 }}><ExpenseDetail makeup={e.detail && e.detail.byKey[c0.key]} rowsListed={e.detail ? e.detail.rows_listed : false} picker={catPicker} onConfirm={confirmFunds} onOpenBill={openBill} funding={(function () { var mk = e.detail && e.detail.byKey[c0.key]; return mk && mk.funding_key !== undefined ? ((e.detail.funding || []).filter(function (fu) { return fu.key === mk.funding_key; })[0] || null) : null; })()} catLabel={function (k) { var mk2 = e.detail && e.detail.byKey[k]; return mk2 ? mk2.label : k; }} /></td></tr> : null]; })}
            {col.cats.length === 0 && <tr><td colSpan={2} className="px-2 py-1" style={{ color: SUB }}>nothing</td></tr>}
          </tbody></table></div>; })}</div>
        <div className="text-[10px] mt-1" style={{ color: SUB }}>Open an expense category to see its bank transactions, bills, and NextTrade charges. Where you have editing access, changing a category refreshes the report.</div>
        {/* v55.83-XQ — view-only: everything RTM / NextTrade settled this period, so Max can see it at a glance. Never added to the P&L. */}
        {isSuper && e.cols.paid_through_cents > 0 && <div className="text-[11px] mt-1 px-2 py-1" style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', fontWeight: 700 }}>
          {'Paid through RTM / NextTrade this period: ' + money(e.cols.paid_through_cents) + ' — the bills they settled for you (trucking, inbound, fees, …).'}
          {e.cols.paid_through_unlinked_cents > 0 && <div style={{ fontWeight: 400 }}>{'of which ' + money(e.cols.paid_through_unlinked_cents) + ' — funding transfer not linked (paid through them with no transfer named yet).'}</div>}
          <div style={{ fontWeight: 400 }}>Information only; not deducted again here. Cost recognition follows the underlying bills and allocations.</div>
        </div>}
      </div>;
    }
    var hd = { background: '#f1f5f9', color: '#334155' };
    // v55.83-VL (Max, Nov 19: "i need full screen look like you did on the other tab. as well as scroll bar on top") — the same full
    // screen and the same top bar as By product; ("click in to see the breakdown of each month for each category") a period opens.
    var body = <div role={full ? 'dialog' : undefined} aria-modal={full ? 'true' : undefined} aria-label={full ? 'P&L by period, full screen' : undefined} style={full ? { position: 'fixed', inset: 0, zIndex: 200, background: '#ffffff', color: INK, padding: 10, display: 'flex', flexDirection: 'column' } : {}}>
      <div className="flex gap-2 items-center flex-wrap mb-2 text-[11px]">
        <b>Dates:</b>
        {[['week', 'This week'], ['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year']].map(function (x) { return <Btn key={x[0]} onClick={function () { setRange(x[0]); }}>{x[1]}</Btn>; })}
        <span style={{ color: SUB }}>{'or Custom: set the two dates at the top and press Apply · showing ' + (from || 'the start') + ' → ' + (to || 'today')}</span>
      </div>
      <div className="flex gap-2 items-center flex-wrap mb-2 text-[11px]">
        <b>Group by:</b>
        {[['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']].map(function (x) { return <button key={x[0]} onClick={function () { setPGran(x[0]); }} className="px-2.5 py-1 rounded-lg font-extrabold" style={pGran === x[0] ? { background: '#0f172a', color: '#ffffff' } : hd}>{x[1]}</button>; })}
        <b className="ml-2">Releases:</b>
        {[['all', 'All'], ['1001', '1001- (Canada)'], ['1002', '1002- (Houston)'], ['1003', '1003-'], ['other', 'Other / none']].map(function (x) { return <button key={x[0]} onClick={function () { setPPre(x[0]); }} className="px-2.5 py-1 rounded-lg font-extrabold" style={pPre === x[0] ? { background: '#0f172a', color: '#ffffff' } : hd}>{x[1]}</button>; })}
        <div className="flex-1" /><Btn onClick={csv}>⬇ CSV</Btn>
      </div>
      <div className="flex items-center gap-2 mb-1 text-[11px]" style={{ color: SUB }}>
        <button ref={fullBtn} onClick={function () { setFull(!full); }} className="px-2.5 py-1 rounded-lg font-extrabold" style={full ? { background: '#0f172a', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155', border: '1px solid ' + LINE }} title={full ? 'Back to the normal page (Esc)' : 'Show the table on the whole screen'}>{full ? '✕ Exit full screen' : '⤢ Full screen'}</button>
        {!full && <button type="button" onClick={toggleWide} className="px-2.5 py-1 rounded-lg font-extrabold" style={wideOn ? { background: '#0f172a', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155', border: '1px solid ' + LINE }} aria-pressed={wideOn} title={wideOn ? 'The page uses the whole window. Click to go back to the narrower page.' : 'Use the whole width of the window for this page (remembered in this browser)'}>{wideOn ? '↔ Wide view: on' : '↔ Wide view: off'}</button>}
        <span>Click a period to open its breakdown · drag the bar below to move left / right</span>
        {!expOn && expOff && <span style={{ color: '#b45309', fontWeight: 700 }}>{expOff.long}</span>}
        {expOn && <span style={{ color: totalExp.complete ? '#065f46' : '#b45309', fontWeight: 700 }}>{'Expenses: ' + totalExp.loaded + ' of ' + totalExp.periods + ' periods loaded' + (totalExp.loading ? ' · ' + totalExp.loading + ' loading…' : '') + (totalExp.failed ? ' · ' + totalExp.failed + ' failed' : '') + (totalExp.unavailable ? ' · ' + totalExp.unavailable + ' not open to you' : '')}</span>}
        {expOn && totalExp.missing > 0 && totalExp.loading === 0 && <button onClick={function () { startExpenses({}); }} className="px-2.5 py-1 rounded-lg font-extrabold" style={{ background: '#7c2d12', color: '#ffffff' }}>{'Load expenses for ' + totalExp.missing + ' period(s)'}</button>}
        {expOn && totalExp.failed > 0 && totalExp.loading === 0 && <button onClick={function () { startExpenses({ retryErrors: true }); }} className="px-2.5 py-1 rounded-lg font-extrabold" style={{ background: '#b45309', color: '#ffffff' }}>{'Try again (' + totalExp.failed + ' failed)'}</button>}
        {expOn && <span style={{ color: SUB }}>{'· ' + (effFrom || 'the start') + ' → ' + effTo}</span>}
      </div>
      {full ? <div className="max-h-[45vh] overflow-auto">{comparisonPanel()}</div> : comparisonPanel()}
      <div ref={topBar} onScroll={function () { syncFrom(topBar, tableBox); }} className="overflow-x-auto overflow-y-hidden pl-scroll" style={{ height: 16, marginBottom: 2 }}><div ref={topInner} style={{ height: 1 }} /></div>
      <div ref={tableBox} onScroll={function () { syncFrom(tableBox, topBar); }} className="overflow-auto rounded pl-scroll nt-solid-head" style={{ border: '1px solid ' + LINE, maxHeight: full ? 'none' : '65vh', flex: full ? '1 1 auto' : undefined }}>
        <table className="w-full text-[11px]" style={{ minWidth: 2050 }}>
          <thead ref={outerHead}>
            <tr><th className="px-2 py-1" /><th className="px-2 py-1" />{showProfit && <th colSpan={3} className="px-2 py-1 text-center font-extrabold" style={{ background: '#064e3b', color: '#ffffff' }}>PROFIT ON SALES</th>}<th colSpan={5} className="px-2 py-1 text-center font-extrabold" style={{ background: '#7c2d12', color: '#ffffff' }}>EXPENSES (paid in the period)</th>{showProfit && <th className="px-2 py-1 text-center font-extrabold" style={{ background: '#0f172a', color: '#ffffff' }}>BOTTOM LINE</th>}<th colSpan={showProfit ? 4 : 1} className="px-2 py-1 text-center font-extrabold nt-th-goods">{showProfit ? 'GOODS — how the goods profit is made' : 'GOODS'}</th><th colSpan={3} className="px-2 py-1 text-center font-extrabold nt-th-transport">{showProfit ? 'TRANSPORTATION — how the transport profit is made' : 'TRANSPORTATION'}</th><th className="px-2 py-1" /></tr>
            <tr>{periodColumns.map(function (h, i) { return <th key={h} className={'px-2 py-1.5 font-bold ' + (i === 0 ? 'text-left' : 'text-right')}>{h}</th>; })}</tr>
          </thead>
          <tbody>{rows.concat(rows.length > 1 ? [tot] : []).map(function (r, i) {
            var isT = r.key === 'total'; var isOpen = !isT && pOpen === r.key;
            var out = [<tr key={r.key} onClick={isT ? undefined : function () { setComparisonKey(r.key); setPOpen(isOpen ? null : r.key); }} title={isT ? undefined : (isOpen ? 'Close the breakdown' : 'Open the breakdown of ' + r.label)} style={{ background: isT ? '#e2e8f0' : (isOpen ? '#e0f2fe' : (i % 2 ? '#f8fafc' : '#ffffff')), color: INK, borderTop: '1px solid ' + LINE, fontWeight: isT ? 800 : 400, cursor: isT ? 'default' : 'pointer' }}>
              <td className="px-2 py-1.5 font-bold">{isT ? '' : (isOpen ? '▾ ' : '▸ ')}{r.label}{!isT && expOf(r) && expOf(r).partial && <div style={{ color: SUB, fontSize: 9, fontWeight: 400 }}>{expOf(r).from + ' → ' + expOf(r).to + ' only'}</div>}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{fmt0(r.pounds)}{r.yards > 0 && <div style={{ color: '#1d4ed8', fontSize: 10, fontWeight: 700 }} title="Goods kept in yards — not converted to pounds">{'+ ' + fmt0(r.yards) + ' yd'}</div>}</td>
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums font-extrabold" style={{ color: r.goods_profit >= 0 ? '#065f46' : '#7f1d1d', background: isT ? undefined : '#ecfdf5' }}>{cell(r, 'goods_profit', true)}</td>}
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums font-extrabold" style={{ color: r.transport_profit >= 0 ? '#065f46' : '#7f1d1d', background: isT ? undefined : '#ecfdf5' }}>{cell(r, 'transport_profit', true)}</td>}
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums font-extrabold" style={{ color: r.profit >= 0 ? '#065f46' : '#7f1d1d', background: isT ? undefined : '#d1fae5' }}>{hidden ? '🔒' : <span>{(r.profit < 0 ? '−$' : '$') + fmt(Math.abs(r.profit / 100))}{r.uncounted > 0 && <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{r.uncounted + ' line(s) / $' + fmt(r.uncounted_revenue / 100) + ' revenue not counted until their cost is known'}</div>}</span>}</td>}
              {EXK.map(function (k) { return <td key={'x' + k} className="px-2 py-1.5 text-right tabular-nums" style={{ background: isT ? undefined : (k === 'unassigned' ? '#fef3c7' : '#fff7ed') }}>{expCell(r, k)}</td>; })}
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums font-extrabold" style={{ background: isT ? undefined : '#e2e8f0' }}>{finalCell(r)}</td>}
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums">{cell(r, 'goods_revenue')}</td>}
              <td className="px-2 py-1.5 text-right tabular-nums">{cell(r, 'goods_cost')}</td>
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums">{pct(r.goods_profit, r.goods_revenue)}</td>}
              {showProfit && <td className="px-2 py-1.5 text-right tabular-nums"><AvgProfitCell avg={avgProfitPerUnit(r)} hidden={hidden} /></td>}
              <td className="px-2 py-1.5 text-right tabular-nums">{cell(r, 'transport_revenue')}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{cell(r, 'trucking_cost')}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{cell(r, 'freight_cost')}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{r.lines}{r.incomplete > 0 && (isT ? <div style={{ color: '#b45309', fontSize: 9, fontWeight: 700 }}>{r.incomplete + ' to fix'}</div> : <button onClick={function (e) { e.stopPropagation(); setPOpen(r.key); }} title="Show the sale lines that are missing a cost and how to fix them" style={{ display: 'block', marginLeft: 'auto', color: '#b45309', fontSize: 9, fontWeight: 800, textDecoration: 'underline', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>{r.incomplete + ' to fix — show'}</button>)}</td>
            </tr>];
            if (isOpen) { out.push(<tr key={r.key + ':open'}><td colSpan={periodColumns.length} className="px-3 py-2" style={{ background: '#f0f9ff', borderTop: '1px solid #7dd3fc' }}>{breakdownPanel(r, cells.filter(function (c) { return bucketOf(c.invoice_date, pGran).key === r.key; }))}</td></tr>); }
            return out; })}
            {rows.length === 0 && <tr><td colSpan={periodColumns.length} className="px-3 py-4 text-center" style={{ color: SUB }}>No sales in these dates for these releases.</td></tr>}</tbody>
        </table>
      </div>
      {fShow && (function () { var fr = rows.concat([tot]).filter(function (x) { return x.key === fShow.key; })[0]; if (!fr) { return null; } return <div style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 250, pointerEvents: fShow.pinned ? 'auto' : 'none' }}><PnlFormula title={fr.label || 'the total'} balancesBlock={balancesNote()} detail={(function () { var ee0 = expOn ? expOf(fr) : null; return ee0 && ee0.status === 'ok' ? (ee0.detail || null) : null; })()} picker={catPicker} onShowOpen={fr.key === 'total' ? null : function (taskKey) { setFShow(null); setPOpen(fr.key); setFromFormula({ key: fr.key, label: fr.label }); setTimeout(function () { try { var hit = null; if (taskKey) { document.querySelectorAll('[data-task-key]').forEach(function (el) { if (el.getAttribute('data-task-key') === taskKey) { hit = el; } }); } var el2 = hit || document.getElementById('nt-fix-list'); if (el2) { el2.scrollIntoView({ block: hit ? 'center' : 'start' }); if (hit) { markEl(hit); } } } catch (eS) {} }, 200); }} fixesFor={fr.key === 'total' ? null : function (side) { var fc = cells.filter(function (c) { return bucketOf(c.invoice_date, pGran).key === fr.key; }); return formulaFixes(fc, openTasks(fc, revH ? false : hidden, { revenueHidden: revH }))[side]; }} onFix={fr.key === 'total' ? null : function (t) { setFShow(null); goPlace(t, { pOpen: fr.key, formula: fr.key, formulaLabel: fr.label }); }} onConfirm={confirmFunds} onOpenBill={openBill} catLabel={function (k) { var ee = expOn ? expOf(fr) : null; var mk3 = ee && ee.detail && ee.detail.byKey[k]; return mk3 ? mk3.label : k; }} formula={pnlFormula(fr, expOn ? expOf(fr) : null, hidden)} onClose={fShow.pinned ? function () { setFShow(null); } : null} /></div>; })()}
      <div className="text-[10px] mt-1" style={{ color: SUB }}>Dated by invoice date. Goods cost = goods + commission + inbound allowance + included CNF shipping + bonded ($200 per Houston container; brokerage is the same thing and is not added twice). Transport profit = shipping charged to customers less shipping costs not already deducted from CNF products. Total profit = goods profit + transport profit; a line whose cost is not known yet adds nothing to profit until it is (its revenue is shown under the total). “Not known yet” = some lines have no figure for that column yet (e.g. a bill not in) — the total shows only what is known. The same lines as By product / customer / invoice, so the totals agree.</div>
    </div>;
    return full && typeof document !== 'undefined' ? createPortal(props.portalClass ? <div className={props.portalClass}>{body}</div> : body, document.body) : body;
  }
  function estFinalView() {
    var all = (data.containers || []).filter(function (x) { return x.parts && (x.parts.freight.bill !== null || x.parts.trucking.bill !== null || x.parts.freight.estimate !== null || x.parts.trucking.estimate !== null); });
    var list = onlyDiff ? all.filter(function (x) { var pp = x.parts; return pp.freight.differs || pp.trucking.differs || pp.freight.payment_differs_from_bill || pp.trucking.payment_differs_from_bill; }) : all;
    var tot = { fe: 0, fb: 0, te: 0, tb: 0 };
    list.forEach(function (x) { var pp = x.parts; if (pp.freight.bill !== null && pp.freight.estimate !== null) { tot.fe += pp.freight.estimate; tot.fb += pp.freight.bill; } if (pp.trucking.bill !== null && pp.trucking.estimate !== null) { tot.te += pp.trucking.estimate; tot.tb += pp.trucking.bill; } });
    function csv() {
      var rows = [['Release', 'Customer(s)', 'Invoice(s)', 'Freight estimate', 'Freight estimate from', 'Freight bill', 'Freight difference', 'Freight bills', 'Trucking estimate', 'Trucking estimate from', 'Trucking bill', 'Trucking difference', 'Trucking bills', 'Final confirmed']];
      list.forEach(function (x) { var f = x.parts.freight; var t = x.parts.trucking; rows.push([x.raw, x.customers.join(' / '), x.invoices.join(' / '), f.estimate, f.estimate_from, f.bill, f.difference, f.bills.map(function (b) { return (b.vendor || '') + ' ' + (b.bill_number || ''); }).join(' / '), t.estimate, t.estimate_from, t.bill, t.difference, t.bills.map(function (b) { return (b.vendor || '') + ' ' + (b.bill_number || ''); }).join(' / '), x.parts.final_confirmed ? 'yes' : 'no']); });
      var txt = rows.map(function (r) { return r.map(function (v) { var q = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(q) ? '"' + q.replace(/"/g, '""') + '"' : q; }).join(','); }).join('\n');
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' })); a.download = 'estimate-vs-final-shipping.csv'; a.click();
    }
    return <div>
      <div className="text-[11px] mb-2" style={{ color: SUB }}>{'Each shipment’s first ESTIMATE against the BILLED amount (the final cost), freight and trucking separately. A cost is final only when its bill is in the Hub; until then the profit report uses the estimate. Bills shared by several releases are split by pounds.'}</div>
      <div className="flex gap-2 items-center mb-2 flex-wrap text-[11px]">
        <label className="flex items-center gap-1 font-bold" style={{ color: INK }}><input type="checkbox" checked={onlyDiff} onChange={function (e) { setOnlyDiff(e.target.checked); }} />Only shipments with a difference</label>
        <span style={{ color: SUB }}>{list.length + ' of ' + all.length + ' shipment(s)'}</span>
        <span style={{ color: INK, fontWeight: 700 }}>{'Billed vs estimated — freight $' + fmt(tot.fb) + ' vs $' + fmt(tot.fe) + ' (' + (tot.fb - tot.fe >= 0 ? '+' : '') + fmt(tot.fb - tot.fe) + '), trucking $' + fmt(tot.tb) + ' vs $' + fmt(tot.te) + ' (' + (tot.tb - tot.te >= 0 ? '+' : '') + fmt(tot.tb - tot.te) + ')'}</span>
        <Btn onClick={csv}>⬇ Download (CSV)</Btn>
      </div>
      <div className="overflow-auto rounded pl-scroll nt-solid-head" style={{ border: '1px solid ' + LINE, maxHeight: '70vh' }}>
        <table className="w-full text-[11px]" style={{ minWidth: 900 }}>
          <thead><tr>{['Container (release)', 'Customer(s)', 'Invoice(s)', 'Freight / shipping', 'Trucking', 'Total', 'Status'].map(function (h) { return <th key={h} className="px-2 py-1.5 text-left font-bold sticky top-0" style={Object.assign({}, th, { zIndex: 2 })}>{h}</th>; })}</tr></thead>
          <tbody>{list.map(function (x, i) { var pp = x.parts; var diffRow = pp.freight.differs || pp.trucking.differs;
            return <tr key={x.key} style={{ background: diffRow ? '#fef2f2' : (i % 2 ? '#f8fafc' : '#ffffff'), color: INK, borderTop: '1px solid ' + LINE }}>
              <td className="px-2 py-1.5 font-bold">{x.raw}</td><td className="px-2 py-1.5">{x.customers.join(', ')}</td><td className="px-2 py-1.5">{x.invoices.join(', ')}</td>
              <td className="px-2 py-1.5">{partText(pp.freight)}</td><td className="px-2 py-1.5">{partText(pp.trucking)}</td>
              <td className="px-2 py-1.5 tabular-nums">{(pp.estimate_total === null ? 'est. missing' : 'est. $' + fmt(pp.estimate_total)) + (pp.bill_total !== null ? ' · billed $' + fmt(pp.bill_total) : '')}{pp.total_differs && <div style={{ color: '#b91c1c', fontWeight: 800 }}>{'⚠ ' + (pp.total_difference > 0 ? '+' : '') + usd(pp.total_difference)}</div>}</td>
              <td className="px-2 py-1.5 font-bold" style={{ color: pp.final_confirmed ? '#166534' : '#b45309' }}>{pp.final_confirmed ? 'FINAL — both billed' : (pp.freight.bill !== null || pp.trucking.bill !== null ? 'PART BILLED — rest is estimate' : 'ESTIMATE — no bill yet')}</td></tr>; })}
          {list.length === 0 && <tr><td colSpan={7} className="px-2 py-4 text-center" style={{ color: SUB, background: '#ffffff' }}>{onlyDiff ? 'No differences between estimates and bills in this period.' : 'No shipments with an estimate or a bill in this period.'}</td></tr>}</tbody>
        </table></div>
    </div>;
  }
  function containersView() {
    var list = data.containers || [];
    var miss = list.filter(function (x) { return x.status === 'missing'; }).length;
    var wPart = function (amt, kind, man) { return man !== null && man !== undefined ? usd(man) + ' (corrected)' : amt === null || amt === undefined ? 'missing' : usd(amt) + (kind === 'bill' ? ' Hub bill' : kind === 'final' ? ' final' : ' quote'); };
    return <div>
      <WarehouseShippingPanel userProfile={userProfile} toast={toast} onChanged={function () { load(); }} warehouseOn={data.warehouse_on === true} />
      <div className="text-[11px] mb-2" style={{ color: SUB }}>{'What each container cost us to ship (outbound trucking / shipping bills with the same release number). Where no bill is in yet, type an estimate; it is replaced, never added to, when the bill arrives. For CNF invoices with no amount typed, this cost is what is taken out of the price. ' + miss + ' of ' + list.length + ' container(s) have no shipping cost yet.'}</div>
      <div className="overflow-auto rounded pl-scroll nt-solid-head" style={{ border: '1px solid ' + LINE, maxHeight: '70vh' }}>
        <table className="w-full text-[11px]" style={{ minWidth: 1130 }}>
          <thead><tr>{['Release', 'Container number', 'From', 'Customer(s)', 'Invoice(s)', 'Pounds', 'Shipping cost used', 'Freight / shipping (estimate → bill)', 'Trucking (estimate → bill)', 'Where it comes from', 'Warehouse (Nextrade) order', 'Estimate while the bill is missing'].map(function (h) { return <th key={h} className="px-2 py-1.5 text-left font-bold sticky top-0" style={Object.assign({}, th, { zIndex: 2 })}>{h}</th>; })}</tr></thead>
          <tbody>{list.map(function (x, i) { var k = 'x:' + x.key;
            return <tr key={x.key} style={{ background: x.status === 'missing' ? '#fff7ed' : (i % 2 ? '#f8fafc' : '#ffffff'), color: INK, borderTop: '1px solid ' + LINE }}>
              <td className="px-2 py-1.5 font-bold">{x.raw}</td><td className="px-2 py-1.5 font-mono">{[...new Set((x.warehouse || []).flatMap(order => order.container_numbers || []))].join(', ') || '—'}</td><td className="px-2 py-1.5">{x.origin || <span style={{ color: '#b45309' }}>unknown</span>}</td>
              <td className="px-2 py-1.5">{x.customers.join(', ')}</td><td className="px-2 py-1.5">{x.invoices.join(', ')}</td><td className="px-2 py-1.5 text-right tabular-nums">{fmt0(x.pounds)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums font-bold" style={{ minWidth: 230 }}>{x.status === 'bill' || x.status === 'warehouse_final' ? usd(x.shipping_actual) : x.status === 'estimate' || x.status === 'warehouse_estimate' ? usd(x.shipping_estimate) : <span style={{ color: '#b45309' }}>Unknown — needs to be entered</span>}{x.used_breakdown && <div className="text-left font-normal" style={{ color: SUB, fontSize: 10, whiteSpace: 'normal', lineHeight: 1.35 }} title="How Shipping cost used is made up: each part and where its figure comes from (1 bill, 2 the invoice's Our shipping cost box, 3 typed in the Hub, 4 the NexTrade warehouse estimate)">{x.used_breakdown}</div>}{(x.needs_entry || []).length > 0 && x.status !== 'missing' && <div className="text-left" style={{ color: '#b45309', fontSize: 10, fontWeight: 800 }}>{'Needs to be entered: ' + x.needs_entry.join(' and ') + ' — it is on the Work Feed'}</div>}{x.unsplit_bill && <div className="text-left" style={{ color: '#b91c1c', fontSize: 10, fontWeight: 800 }}>{'⚠ A bill covers freight and trucking — split it in Bills'}</div>}</td>
              <td className="px-2 py-1.5">{partText(x.parts && x.parts.freight, x.raw, 'freight', x)}</td><td className="px-2 py-1.5">{partText(x.parts && x.parts.trucking, x.raw, 'trucking', x)}</td>
              <td className="px-2 py-1.5">{x.status === 'warehouse_final' || x.status === 'warehouse_estimate' ? <span style={{ color: x.status === 'warehouse_final' ? '#166534' : '#b45309', fontWeight: 700 }}>{(x.status === 'warehouse_final' ? 'FINAL — billed' : 'ESTIMATE — final only when the bills are in the Hub') + (x.bills.length ? ' + Hub bill ' + x.bills.map(function (b0) { return (b0.bill_number || '') + ' $' + fmt(b0.amount); }).join(' · ') : '')}</span> : x.status === 'bill' ? x.bills.map(function (b0) { return (b0.vendor || '') + ' ' + (b0.bill_number || '') + ' $' + fmt(b0.amount); }).join(' · ') : x.status === 'estimate' ? <span style={{ color: '#b45309', fontWeight: 700 }}>ESTIMATE (no bill yet)</span> : <span style={{ color: '#b45309' }}>no outbound bill with this release number</span>}</td>
              <td className="px-2 py-1.5">{(x.warehouse || []).length === 0 ? <span style={{ color: SUB }}>not in the warehouse sync</span> : x.warehouse.map(function (w) { return <div key={w.id}>
                <a href={w.link || '#'} target="_blank" rel="noreferrer" style={{ color: '#1d4ed8', fontWeight: 700 }}>{'order ' + w.order_id}</a>{' · freight ' + wPart(w.freight_used, w.freight_kind, w.manual_freight) + ' + trucking ' + wPart(w.trucking_used, w.trucking_kind, w.manual_trucking)}
                {(w.bill_checks || []).filter(function (c) { return c.status === 'bill_above_quote' || c.status === 'bill_below_quote'; }).map(function (c) { return <div key={c.part} style={{ color: '#b91c1c', fontWeight: 700 }}>{'⚠ ' + c.part + ' bill $' + fmt(c.bill_total) + ' vs quote $' + fmt(c.quote) + ' (' + (c.difference > 0 ? '+' : '') + fmt(c.difference) + ') — demurrage? extra charges?'}</div>; })}
              </div>; })}{!data.warehouse_on && (x.warehouse || []).length > 0 && <div style={{ color: SUB, fontSize: 10 }}>shown only — not in the numbers until the switch is on</div>}</td>
              <td className="px-2 py-1.5">{x.status === 'bill' || x.status === 'warehouse_final' ? <span style={{ color: SUB }}>{x.status === 'bill' ? 'bill in — no estimate needed' : 'warehouse final — no estimate needed'}</span> : <span style={{ color: SUB }}>{(x.warehouse || []).length ? 'from Nextrade Shipping In Progress until the bill' : 'not in Nextrade yet — fill it on the order there'}</span>}</td></tr>; })}
          {list.length === 0 && <tr><td colSpan={12} className="px-2 py-4 text-center" style={{ color: SUB, background: '#ffffff' }}>No invoice in this period has a release number.</td></tr>}</tbody>
        </table></div>
    </div>;
  }
  function invoicePanel(row) {
    var iv = row.invoice; if (!iv) { return null; }
    var bK = 'b:' + iv.id;
    var basis = draft[bK] !== undefined ? draft[bK] : (iv.basis || '');
    var mine = (data.cells || []).filter(function (c) { return c.invoice_id === iv.id; });
    return <div className="rounded-lg p-2 mb-2" style={{ background: '#eff6ff', border: '1px solid #93c5fd', color: '#1e3a8a' }}>
      <div className="text-[11px] font-extrabold mb-1">For the report only — the invoice the customer received is not changed. Every change is recorded with your name.</div>
      <div className="flex gap-2 items-center flex-wrap mb-1">
        <span className="text-[11px] font-bold">Pricing basis:</span>
        {['EXW', 'CNF', 'TRUCKING_INCLUDED'].map(function (b0) { var on = basis === b0;
          return <button key={b0} disabled={!canEdit || busy} onClick={function () { d(bK, b0); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={on ? { background: '#1d4ed8', color: '#ffffff' } : { background: '#ffffff', color: '#1e3a8a', border: '1px solid #93c5fd' }}>{(on ? '✓ ' : '') + BASIS_WORDS[b0]}</button>; })}
        {iv.basis_source === 'customer' && <span className="text-[10px] font-bold" style={{ color: '#1e3a8a' }}>{'Using ' + iv.customer + '’s usual: ' + BASIS_WORDS[iv.basis] + '. Click a button and save to set THIS invoice differently.'}</span>}
        {!iv.basis && iv.suggested_basis && <span className="text-[10px] font-bold" style={{ color: '#92400e' }}>{'The invoice wording suggests ' + BASIS_WORDS[iv.suggested_basis] + ' — confirm it by clicking.'}</span>}
        {!iv.basis && !iv.suggested_basis && <span className="text-[10px] font-bold" style={{ color: '#92400e' }}>Nothing on the invoice says which — it stays unresolved until you choose.</span>}
      </div>
      {(basis === 'CNF' || basis === 'TRUCKING_INCLUDED') && <div className="text-[10px] mb-1">Included CNF shipping is allocated by product weight and deducted from product profit once. Additional customer shipping charges contribute to shipping profit. For CNF with shipping charged separately, shipping profit is the customer charge less our shipping cost.</div>}
      {basis === 'EXW' && <div className="text-[10px] mb-1">EXW: the goods price is goods only. Transportation revenue is whatever separate transportation line the invoice carries.</div>}
      {canEdit && <Btn bg="#1d4ed8" color="#ffffff" disabled={!basis} onClick={function () { act({ action: 'set_terms', invoice_id: iv.id, basis: basis, embedded_transport: iv.embedded_transport }, 'Saved for the report.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[bK]; setDraft(o); } }); }}>Save pricing basis</Btn>}
      {iv.releases.length > 1 && <div className="mt-2">
        <div className="text-[11px] font-extrabold">{'This invoice is on ' + iv.releases.length + ' releases (' + iv.releases.map(function (r) { return r.raw; }).join(', ') + '). Enter the POUNDS of each line on each release:'}</div>
        {mine.filter(function (c, ix, arr) { return arr.findIndex(function (x) { return x.line_id === c.line_id; }) === ix; }).map(function (c) {
          return <div key={c.line_id} className="flex gap-2 items-center flex-wrap text-[11px] py-0.5">
            <span className="font-bold" style={{ minWidth: 220 }}>{c.description}</span>
            {iv.releases.map(function (r) { var k = 'r:' + c.line_id + ':' + r.key;
              return <span key={r.key}>{r.raw + ' '}<input value={draft[k] !== undefined ? draft[k] : ''} disabled={!canEdit} onChange={function (e) { d(k, e.target.value); }} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({ width: 90 }, inp)} placeholder="pounds" /></span>; })}
            {canEdit && <Btn onClick={function () { var p = {}; iv.releases.forEach(function (r) { var v = Number(String(draft['r:' + c.line_id + ':' + r.key] || '').replace(/,/g, '')); if (v > 0) { p[r.key] = v; } }); act({ action: 'set_line_release_pounds', invoice_item_id: c.line_id, pounds: p }, 'Pounds per release saved.'); }}>save</Btn>}
          </div>; })}
      </div>}
      {shipCostEditor(iv)}
    </div>;
  }
  // Max 4 Dec 2026: "If I need to change the freight cost or the trucking cost when I'm in the profitability place and I'm going
  // through shipment by shipment ... I should be able to change it there, and wherever I change it there, I should update everywhere
  // else, unless you get the invoices [bills] ... The bills overtake everything ... Otherwise, whatever I put in the hub takes
  // precedence. And then thirdly, it's whatever's in the estimate ... from the NT warehouse." (Replaces the v55.83-TK note that said typing was not possible here.)
  // Each release of the opened shipment: freight and trucking as the cost uses them, where each comes from, and a change box. Saved
  // into the same per-release figure as Containers (set_part_estimate), so every screen built on the Profitability engine uses it.
  function shipCostEditor(iv) {
    var rels = (iv.releases || []).map(function (r) { return { r: r, x: (data.containers || []).filter(function (c) { return c.key === r.key; })[0] }; }).filter(function (o) { return !!o.x; });
    if (!rels.length) { return null; }
    var PARTS = [['freight', 'Freight / shipping'], ['trucking', 'Trucking']];
    return <div className="mt-2 rounded p-2 hub-light" data-ship-cost-editor="1" style={{ background: '#ffffff', border: '1px solid #fcd34d', color: INK }} onClick={function (e) { e.stopPropagation(); }}>
      <div className="text-[12px] font-extrabold" style={{ color: '#7c2d12' }}>Shipping cost for this shipment — change it here</div>
      <div className="text-[10px] mb-1" style={{ color: SUB, whiteSpace: 'normal' }}>Which figure counts: 1 a bill for that part (always wins — a trucking bill goes to trucking, a freight / shipping bill to freight; a bill with both is split by its lines) · 2 the invoice’s “Our shipping cost” box, only when it is filled · 3 the figure typed here (or in Containers) · 4 the NexTrade warehouse estimate. A figure saved here is used everywhere the Hub shows this shipment — every Profitability view, Containers, Month by month, the P&L and the average price per lb / yd — until a bill for that part comes in. The NexTrade warehouse itself is not changed. Every change is recorded with your name and the amount before.</div>
      {rels.map(function (o) { var x = o.x; var up = x.used_parts || {};
        var used = x.status === 'bill' || x.status === 'warehouse_final' ? x.shipping_actual : x.shipping_estimate;
        return <div key={x.key} className="mt-1 pt-1" style={{ borderTop: '1px solid ' + LINE }}>
          <div className="text-[11px] font-extrabold">{'Release ' + x.raw + ' — shipping cost used: '}{used === null || used === undefined ? <span style={{ color: '#b45309' }}>Unknown — needs to be entered</span> : usd(used)}</div>
          {x.used_breakdown && <div className="text-[10px]" style={{ color: SUB, whiteSpace: 'normal' }}>{x.used_breakdown}</div>}
          <table className="text-[11px] mt-1"><tbody>{PARTS.map(function (pn) {
            var name = pn[0]; var pp = (x.parts || {})[name] || null; var u = up[name] || null; var k = 'pe:' + x.raw + ':' + name;
            var now = u ? <span><b>{usd(u.amount)}</b><span style={{ color: SUB }}>{' — ' + (u.kind === 'estimate' ? 'estimate, ' : '') + u.from}</span></span>
              : (up.combined !== null && up.combined !== undefined) ? <span style={{ color: SUB }}>{'inside the combined ' + usd(up.combined) + ' (' + up.combined_from + ' — freight and trucking not divided)'}</span>
              : <span style={{ color: '#b45309', fontWeight: 700 }}>Unknown — needs to be entered</span>;
            var billIn = pp && pp.bill !== null && pp.bill !== undefined;
            var blocked = billIn ? null : partBlocked(pp, x);
            var cur = draft[k] !== undefined ? draft[k] : (pp && pp.typed !== null && pp.typed !== undefined ? String(pp.typed) : '');
            return <tr key={name}>
              <td className="pr-2 py-0.5 font-bold" style={{ whiteSpace: 'nowrap', verticalAlign: 'top' }}>{pn[1]}</td>
              <td className="pr-3 py-0.5" style={{ whiteSpace: 'normal', verticalAlign: 'top', minWidth: 260 }}>{now}</td>
              <td className="py-0.5" style={{ whiteSpace: 'normal', verticalAlign: 'top' }}>{!canEdit ? null
                : billIn ? <span style={{ color: '#166534', fontWeight: 700 }}>{'The bill wins (' + (pp.bills || []).map(function (b) { return b.bill_number || 'bill'; }).join(', ') + '). Wrong? Correct the bill in Accounting → Bills.'}</span>
                : blocked ? <span style={{ color: '#92400e', fontWeight: 700 }}>{blocked}</span>
                : !data.part_estimates_ready ? <span style={{ color: SUB }}>Run sql/v55-83-TL-trucking-freight.sql in Supabase to type it here.</span>
                : <span className="flex gap-1 items-center flex-wrap">
                  <span>{'$'}</span>
                  <input value={cur} onChange={function (e) { d(k, e.target.value); }} aria-label={pn[1] + ' cost for release ' + x.raw} placeholder={name === 'trucking' ? 'trucking' : 'freight'} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({ width: 96 }, inp)} title="Used for this release until its bill is in the Hub. 0 is a figure. Empty + save removes it." />
                  <Btn bg="#7c2d12" color="#ffffff" onClick={function () { act({ action: 'set_part_estimate', release: x.raw, part: name, amount: cur }, pn[1] + ' saved for ' + x.raw + ' — used everywhere until the bill arrives.').then(function (ok) { if (ok) { var o2 = Object.assign({}, draft); delete o2[k]; setDraft(o2); } }); }}>save</Btn>
                  {pp && pp.typed !== null && pp.typed !== undefined && <span style={{ color: SUB, fontSize: 10 }}>{'typed now: ' + usd(pp.typed)}</span>}
                </span>}</td>
            </tr>; })}</tbody></table>
        </div>; })}
    </div>;
  }

  // one row's cells — the same columns for a top line and for an original description underneath it
  function rowTds(r, isInvoice, isOpen, sub) {
    var pc = sub ? 'px-2 py-1 text-right tabular-nums' : 'px-2 py-1.5 text-right tabular-nums';
    var cells = [
      <td key="c0" className={sub ? 'px-2 py-1' : 'px-2 py-1.5 font-bold'} style={Object.assign({ position: 'sticky', left: 0, zIndex: 1, background: 'inherit', minWidth: 220, maxWidth: 300, whiteSpace: 'normal' }, sub ? { paddingLeft: 26 } : {})}>{(isOpen ? '▾ ' : '▸ ') + r.label}
        {!sub && r.grouped && <span className="ml-1 text-[9px] font-semibold" style={{ color: '#64748b' }}>{'(' + r.name_list.length + ' names)'}</span>}
        {isInvoice && r.invoice && <div className="font-normal" style={{ color: SUB }}>{r.invoice.date + ' · ' + r.invoice.customer + ' · ' + (r.invoice.basis ? BASIS_WORDS[r.invoice.basis] + (r.invoice.basis_source === 'customer' ? ' (customer’s usual)' : r.invoice.basis_source === 'inferred' ? ' (inferred by rule)' : r.invoice.basis_source === 'shipping_line_rule' ? ' (assumed — shipping line on the invoice, not in the price)' : r.invoice.basis_source === 'invoice_text' ? ' (stated on invoice)' : r.invoice.basis_source === 'invoice_form' ? (r.invoice.shipping_terms === 'CNF_SEPARATE' ? ' (separate shipping line — set on invoice)' : ' (set on invoice)') : '') : 'basis not set') + ' · ' + (r.invoice.releases.map(function (x) { return x.raw; }).join(', ') || 'no release')}</div>}
        {showProfit && isInvoice && !sub && r.invoice && r.invoice.id && <button type="button" onClick={function (e) { e.stopPropagation(); setPeekId(r.invoice.id); }} className="mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold" style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' }} title="Open a copy of this invoice. From there, Edit opens it in the Invoices screen.">🧾 view invoice</button>}</td>,
      <td key="c1" className={pc}>{qtyText(r.pounds, r.yards)}{r.pounds_incomplete && dot('Some weights are missing — only lines with a weight are counted')}</td>,
      showProfit && <td key="c2" className={pc + (sub ? '' : ' font-bold')}>{money(r, 'goods_revenue')}{(r.cnf_shipping_cost > 0 || (r.unknown_fields || []).includes('cnf_shipping_cost')) && <div style={{ color: SUB }}>Included shipping: {money(r, 'cnf_shipping_cost')}<br />Product after shipping: {money(r, 'product_net_revenue')}</div>}</td>,
      showProfit && <td key="c3" className={pc + (sub ? '' : ' font-extrabold')} style={sub ? {} : { color: '#065f46' }}>{perUnit(r.avg_goods_price_per_lb, r.avg_goods_price_per_yd)}{netAvgNote(r)}</td>,
      <td key="c4" className={pc}>{money(r, 'transport_revenue')}</td>,
      <td key="c5" className={pc} title={(r.cost_missing_why || []).map(function (w) { return w.sales + ' sale(s): ' + w.why; }).join('\n')}>{money(r, 'base_cost')}{fixChip(r.cost_missing_why, r.key.indexOf('g:') === 0 ? r.key.substring(2) : (r.parent && r.parent.indexOf('g:') === 0 ? r.parent.substring(2) : null))}</td>,
      <td key="c6" className={pc + (sub ? '' : ' font-extrabold')} style={sub ? {} : { color: '#7f1d1d' }}>{perUnit(r.avg_base_cost_per_lb, r.avg_base_cost_per_yd)}</td>,
      <td key="c6b" className={pc + (sub ? '' : ' font-extrabold')} style={sub ? {} : { color: '#7f1d1d' }} title="(goods cost + commission + inbound allowance) ÷ pounds">{perUnit(r.avg_all_cost_per_lb, r.avg_all_cost_per_yd)}</td>,
      <td key="c7" className={pc}>{money(r, 'commission')}</td>,
      <td key="c8" className={pc}>{money(r, 'inbound_allowance')}</td>,
      <td key="c11" className={pc}>{money(r, 'bonded')}</td>,
      <td key="c12" className={pc}>{usd(r.total_cost)}{r.total_cost_known === false && dot('Not all costs are known yet')}</td>,
      showProfit && <td key="c12b" className={pc + " font-extrabold"} style={{ color: r.goods_profit_known ? (r.goods_profit >= 0 ? "#065f46" : "#7f1d1d") : "#78350f" }}>{pf(r.goods_profit)}{r.goods_profit_known === false && r.goods_profit !== undefined && dot('known part only — some costs are missing')}</td>,
      <td key="c9t" className={pc}>{partCell(r, 'trucking_cost', 'trucking')}</td>,
      <td key="c9f" className={pc}>{partCell(r, 'freight_cost', 'freight / shipping')}</td>,
      showProfit && <td key="c14" className={pc}>{r.transport_profit === undefined ? '🔒' : r.transport_profit === null ? <span style={{ color: '#b45309' }}>unknown</span> : usd(r.transport_profit)}</td>,
      showProfit && <td key="c13" className={pc + ' font-extrabold'} style={{ color: r.complete ? (r.profit >= 0 ? '#065f46' : '#7f1d1d') : '#78350f' }}>{pf(r.profit)}{!r.complete && dot('known part only — some costs are missing')}</td>,
      <td key="c15" className="px-2 py-1 text-right">{statusChip(r)}</td>
    ];
    if (view === 'customer' && !sub) {
      cells.splice(1, 0, <td key="c16" className="px-2 py-1 text-right tabular-nums" style={{ background: '#f8fafc', minWidth: 150 }}><BalanceCell c={balanceOfCustomer(custBal.data, r.key)} loading={custBal.loading} error={custBal.error} /></td>);
    }
    return cells;
  }
  function detailRow(key, r, cs, isInvoice, columnCount) {
    return <tr key={key + ':d'}><td colSpan={columnCount} className="px-2 py-2 pl-wrap" style={{ background: '#f1f5f9' }}>
      {isInvoice && invoicePanel(r)}
      {view === 'customer' && customerPanel(r, cs)}
      <div className="text-[10px] mb-1" style={{ color: SUB }}>{'Releases: ' + (r.release_list.length ? r.release_list.join(', ') : 'none') + ' · ' + r.invoice_count + ' invoice(s) · ' + cs.length + ' line(s). Hover over “Cost from” to see the supplier bills behind a cost.'}</div>
      {cellsTable(cs, isInvoice, true)}</td></tr>;
  }
  function viewTable(rowsAll, firstCol, isInvoice) {
    var columns = [[firstCol, ''], ['Pounds', 'Total pounds sold'], ['Goods revenue', 'Goods billed on the customer invoice. Included CNF shipping is shown separately and deducted from product profit.'], ['Avg $ / lb', '(Goods revenue − the CNF shipping we pay) ÷ pounds (÷ yards for goods kept in yards). FOB and other sales have no CNF shipping, so their average is the invoice price. Grey figure under it = the price as invoiced, with the shipping still inside.'], ['Transport charged', 'Shipping / trucking billed to the customer'], ['Goods cost', 'What we paid suppliers for these pounds'], ['Avg cost / lb', 'Goods cost ÷ pounds'], ['Avg cost all / lb', '(goods cost + commission + inbound allowance) ÷ pounds'], ['Commission', ''], ['Inbound allowance', 'Standard $0.02 per pound — an allowance, not a real payment'], ['Bonded / brokerage', '$200 per Houston container; not on paper / foil'], ['Total cost', 'Goods cost + commission + inbound + bonded + included CNF shipping'], ['Goods profit', 'Goods revenue − total cost'], ['Trucking', 'Our trucking cost'], ['Freight', 'Our freight / shipping cost'], ['Transport profit', 'Transport charged less shipping costs not already deducted from CNF products'], ['Total profit', 'Goods profit + transport profit'], ['', '']].concat(view === 'customer' ? [['Held · owed today', 'Customer balances as they are today — money held for the customer and invoice balances still owed. Not part of any profit figure and not in the tax P&L.']] : []).filter(function (column) { return showColumn(column[0]); });
    // Keep today's balance beside the customer, separate from period profitability.
    if (view === 'customer') { columns.splice(1, 0, columns.pop()); }
    var columnCount = columns.length;
    var rows = filterRowsBySearch(rowsAll, searchQ); // v55.83-VG — search only chooses which rows are shown
    if (missingOnly && isInvoice) { rows = rows.filter(function (r0) { return (r0.uncounted_lines || 0) > 0; }); }
    // v55.83-TA — under each MERGED product, its original descriptions, each with its own totals and averages
    var subsOf = {};
    if (view === 'product') { ((data && data.by_product_names) || []).forEach(function (s0) { (subsOf[s0.parent] = subsOf[s0.parent] || []).push(s0); }); }
    var tableView = <div role={full ? 'dialog' : undefined} aria-modal={full ? 'true' : undefined} aria-label={full ? 'Profitability table, full screen' : undefined} style={full ? { position: 'fixed', inset: 0, zIndex: 200, background: '#ffffff', color: INK, padding: 10, display: 'flex', flexDirection: 'column' } : {}}>
      <div className="flex items-center gap-2 mb-1 text-[11px]" style={{ color: SUB }}>
        <button ref={fullBtn} onClick={function () { setFull(!full); }} className="px-2.5 py-1 rounded-lg font-extrabold" style={full ? { background: '#0f172a', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155', border: '1px solid ' + LINE }} title={full ? 'Back to the normal page (Esc)' : 'Show the table on the whole screen'}>{full ? '✕ Exit full screen' : '⤢ Full screen'}</button>
        {!full && <button type="button" onClick={toggleWide} className="px-2.5 py-1 rounded-lg font-extrabold" style={wideOn ? { background: '#0f172a', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155', border: '1px solid ' + LINE }} aria-pressed={wideOn} title={wideOn ? 'The page uses the whole window. Click to go back to the narrower page.' : 'Use the whole width of the window for this page (remembered in this browser)'}>{wideOn ? '↔ Wide view: on' : '↔ Wide view: off'}</button>}
        <span>Drag the bar below to move left / right · hover, tap or Tab to an amber dot for details</span>
      </div>
      <div ref={topBar} onScroll={function () { syncFrom(topBar, tableBox); }} className="overflow-x-auto overflow-y-hidden pl-scroll" style={{ height: 16, marginBottom: 2 }}><div ref={topInner} style={{ height: 1 }} /></div>
      <div ref={tableBox} onScroll={function () { syncFrom(tableBox, topBar); }} className="overflow-auto rounded pl-scroll nt-solid-head" style={{ border: '1px solid ' + LINE, maxHeight: full ? 'none' : '75vh', flex: full ? '1 1 auto' : undefined }}>
      <table className="w-full text-[11px] pl-cells" style={{ minWidth: 1500 }}>
        <thead ref={outerHead}><tr>{columns.map(function (hx, i) { var h = hx[0]; return <th key={h + i} title={hx[1] || undefined} className={'px-2 py-1.5 font-bold sticky top-0 ' + (i === 0 ? 'text-left' : 'text-right')} style={i === 0 ? Object.assign({}, th, { left: 0, zIndex: 3 }) : Object.assign({}, th, { zIndex: 2, cursor: hx[1] ? 'help' : 'default' })}>{h}</th>; })}</tr></thead>
        <tbody>{rows.map(function (r, i) {
          var isOpen = open === view + ':' + r.key;
          // v55.83-TB (Max: "should be all showing high level names .. drill down to see each name below it .. and further drill down
          // to the shipments for each name") — closed by default; open a merged product → its descriptions; open a description → its shipments
          var subs = r.grouped ? (subsOf[r.key] || []) : [];
          var openSub = subs.some(function (s0) { return open === view + ':' + s0.key; });
          var expanded = isOpen || openSub;
          var out = [<tr key={r.key} onClick={function () { setOpen(expanded ? null : view + ':' + r.key); }} style={{ background: expanded ? '#e0f2fe' : (i % 2 ? '#f8fafc' : '#ffffff'), color: INK, borderTop: '1px solid ' + LINE, cursor: 'pointer' }}>{rowTds(r, isInvoice, expanded, false)}</tr>];
          if (expanded && subs.length) {
            subs.forEach(function (s0) {
              var sOpen = open === view + ':' + s0.key;
              out.push(<tr key={s0.key} onClick={function () { setOpen(sOpen ? view + ':' + r.key : view + ':' + s0.key); }} style={{ background: sOpen ? '#dbeafe' : '#f8fafc', color: '#334155', borderTop: '1px solid #e2e8f0', cursor: 'pointer' }} /* sticky name cell inherits this */>{rowTds(s0, false, sOpen, true)}</tr>);
              if (sOpen) { out.push(detailRow(s0.key, s0, (data.cells || []).filter(function (c) { return c.product_key === s0.parent && c.name_key === s0.name_key; }), false, columnCount)); }
            });
          } else if (isOpen) {
            out.push(detailRow(r.key, r, (data.cells || []).filter(function (c) { return (view === 'product' ? c.product_key : view === 'customer' ? c.customer : c.invoice_id) === r.key; }), isInvoice, columnCount));
          }
          return out;
        })}
        {rows.length === 0 && <tr><td colSpan={columnCount} className="px-2 py-4 text-center" style={{ color: SUB, background: '#ffffff' }}>No invoices in this period.</td></tr>}</tbody>
      </table></div></div>;
    return full && typeof document !== 'undefined' ? createPortal(props.portalClass ? <div className={props.portalClass}>{tableView}</div> : tableView, document.body) : tableView;
  }

  // ── set-up: descriptions, units, groups, supplier bill links ──
  function setupView() {
    var names = (data.invoice_names || []).filter(function (n) { var q = nameQ.trim().toLowerCase(); return !q || (n.name + ' ' + (n.group || '')).toLowerCase().indexOf(q) >= 0; });
    var picked = Object.keys(pick).filter(function (k) { return pick[k]; });
    var pickedNames = (data.invoice_names || []).filter(function (n) { return pick[n.key]; }).map(function (n) { return n.name; });
    return <div>
      <div className="rounded-lg p-3 mb-3" style={box}>
        <div className="text-[13px] font-extrabold mb-1">1 · Weights (how many pounds in one unit)</div>
        <div className="text-[11px] mb-2" style={{ color: SUB }}>Everything is converted to pounds. Kilograms and tons use the real conversion. Yards and linear metres use OUR reporting weights, which are not a physical conversion. Quantity × weight = pounds. Price ÷ weight = price per pound. Example: $0.30 per yard ÷ 2.5 = $0.12 per pound.</div>
        <div className="flex gap-3 items-center flex-wrap text-[12px]">
          <span><b>1 kilogram = 2.20462 lb</b> <span style={{ color: SUB }}>(fixed)</span></span>
          <span><b>1 ton = 1,000 kg = 2,204.62 lb</b> <span style={{ color: SUB }}>(fixed)</span></span>
          {['yd', 'lm'].map(function (u) { var k = 'f:' + u;
            return <span key={u} className="flex items-center gap-1"><b>{'1 ' + (u === 'yd' ? 'yard' : 'linear metre') + ' ='}</b>
              <input value={draft[k] !== undefined ? draft[k] : String((data.factors || {})[u] || '')} disabled={!canEdit} onChange={function (e) { d(k, e.target.value); }} className="nt-light px-2 py-1 rounded text-[12px]" style={Object.assign({ width: 70 }, inp)} /> lb
              {canEdit && draft[k] !== undefined && <Btn bg="#047857" color="#ffffff" onClick={function () { act({ action: 'set_factor', unit: u, pounds_per_unit: draft[k] }, 'Weight saved.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[k]; setDraft(o); } }); }}>save</Btn>}</span>; })}
        </div>
      </div>

      <div id="pl-setup-names" className="rounded-lg p-3 mb-3" style={box}>
        <div className="text-[13px] font-extrabold mb-1">2 ·What we call things when we SELL — set the unit, and put the same product under one name</div>
        <div className="text-[11px] mb-2" style={{ color: SUB }}>Typing a name that already exists ADDS the ticked descriptions to that product — you never get two products with the same name. An invoice line has a quantity but no unit, so the Hub must be told once per description whether it is sold in pounds, kilograms, tons, yards or linear metres. Tick descriptions that are the same product and give them one name. This changes the report only; the invoices keep their own wording.</div>
        <div className="flex gap-2 items-center flex-wrap mb-2">
          <input value={nameQ} onChange={function (e) { setNameQ(e.target.value); }} placeholder="find a description…" className="nt-light px-2 py-1 rounded text-[12px]" style={Object.assign({ width: 220 }, inp)} />
          <span className="text-[11px] font-bold" style={{ color: SUB }}>{picked.length + ' ticked'}</span>
          {canEdit && <span className="flex items-center gap-1 text-[11px]"><b>Set ticked to:</b>{['lb', 'kg', 't', 'yd', 'lm'].map(function (u) { return <Btn key={u} disabled={!picked.length} onClick={function () { act({ action: 'set_name_unit', names: pickedNames, unit: u }, picked.length + ' description(s) set to ' + UNIT_WORDS[u] + '.'); }}>{UNIT_WORDS[u]}</Btn>; })}{data.keep_unit_ready ? <Btn disabled={!picked.length} title="Ticked descriptions sold in yards: keep them in yards (not converted to pounds). You see what changes before it is saved." onClick={function () { askKeep(pickedNames, true); }}>keep in yards…</Btn> : null}{data.keep_unit_ready ? <Btn disabled={!picked.length} title="Ticked descriptions: convert to pounds again" onClick={function () { askKeep(pickedNames, false); }}>convert to pounds…</Btn> : null}<Btn disabled={!picked.length} title="Not a product: shipping or an extra shipping cost charged to the customer" onClick={function () { act({ action: 'set_name_kind', names: pickedNames, kind: 'transport' }, picked.length + ' description(s) now counted as shipping charged to the customer.').then(function (ok) { if (ok) { setPick({}); } }); }}>🚚 shipping charge</Btn></span>}
          {canEdit && <span className="flex items-center gap-1 text-[11px]"><b>Group ticked as:</b>
            <input value={groupName} onChange={function (e) { setGroupName(e.target.value); }} placeholder="the name YOU want on the report" className="nt-light px-2 py-1 rounded text-[12px]" style={Object.assign({ width: 230 }, inp)} />
            <Btn bg="#047857" color="#ffffff" disabled={!picked.length || groupName.trim().length < 2} onClick={function () { act({ action: 'group_save', display_name: groupName, invoice_names: pickedNames }, 'Group “' + groupName.trim() + '” saved.').then(function (ok) { if (ok) { setPick({}); setGroupName(''); } }); }}>Save group</Btn></span>}
          {canEdit && (data.groups || []).length > 0 && <span className="flex items-center gap-1 text-[11px]"><b>or add ticked to:</b>
            <select value={addTo} onChange={function (e) { setAddTo(e.target.value); }} className="nt-light px-2 py-1 rounded text-[12px]" style={inp}><option value="">an existing group…</option>{(data.groups || []).map(function (g) { return <option key={g.id} value={g.id}>{g.name}</option>; })}</select>
            <Btn disabled={!picked.length || !addTo} onClick={function () { act({ action: 'group_save', id: addTo, invoice_names: pickedNames }, 'Added to the group.').then(function (ok) { if (ok) { setPick({}); setAddTo(''); } }); }}>Add</Btn></span>}
        </div>
        {(data.transport_names || []).length > 0 && <div className="rounded-lg p-2 mb-2 text-[11px]" style={{ background: '#e0f2fe', color: '#0c2a5e', border: '1px solid #7dd3fc' }}>
          <b>Counted as SHIPPING CHARGED TO THE CUSTOMER (transport revenue, not a product):</b>
          <div className="flex gap-1.5 flex-wrap mt-1">{(data.transport_names || []).map(function (t0) {
            return <span key={t0.key} className="inline-flex items-center gap-1 px-2 py-0.5 rounded" style={{ background: '#ffffff', border: '1px solid #7dd3fc' }}>{t0.name + (t0.invoiced === undefined ? '' : ' · $' + fmt(t0.invoiced)) + ' · ' + t0.how}
              {canEdit && <button onClick={function () { act({ action: 'set_name_kind', names: [t0.name], kind: 'goods' }, '“' + t0.name + '” is now counted as a product.'); }} title="This is actually a product, not a shipping charge" style={{ fontWeight: 900, color: '#7f1d1d' }}>✕ it is a product</button>}</span>; })}</div>
          {!data.kinds_ready && <div className="mt-1 font-bold" style={{ color: '#92400e' }}>To mark descriptions yourself, run sql/v55-83-SY-profitability.sql in Supabase once more.</div>}
        </div>}
        <div className="overflow-auto rounded pl-scroll nt-solid-head" style={{ border: '1px solid ' + LINE, maxHeight: 380 }}>
          <table className="w-full text-[11px]">
            <thead><tr>{['', 'Description on the invoices', 'Lines', 'Quantity', 'Invoiced', 'Sold in', 'Yard goods: convert or keep', 'Reported as'].filter(showColumn).map(function (h, i) { return <th key={h + i} className="px-2 py-1 text-left font-bold sticky top-0" style={th}>{h}</th>; })}</tr></thead>
            <tbody>{names.map(function (n, i) {
              return <tr key={n.key} style={{ background: pick[n.key] ? '#ecfdf5' : (i % 2 ? '#f8fafc' : '#ffffff'), color: INK, borderTop: '1px solid ' + LINE }}>
                <td className="px-2 py-1"><input type="checkbox" checked={!!pick[n.key]} onChange={function () { var o = Object.assign({}, pick); o[n.key] = !o[n.key]; setPick(o); }} style={{ width: 15, height: 15 }} /></td>
                <td className="px-2 py-1 font-bold">{n.name}</td><td className="px-2 py-1">{n.lines}</td><td className="px-2 py-1 tabular-nums">{fmt(n.qty)}</td>{showProfit && <td className="px-2 py-1 tabular-nums">{usd(n.invoiced)}</td>}
                <td className="px-2 py-1"><select data-unit-name={n.name} aria-label={'What “' + n.name + '” is sold in'} value={n.unit || ''} disabled={!canEdit || busy} onChange={function (e) { if (e.target.value === '__transport') { act({ action: 'set_name_kind', names: [n.name], kind: 'transport' }, '“' + n.name + '” is now counted as shipping charged to the customer.'); } else if (e.target.value) { act({ action: 'set_name_unit', names: [n.name], unit: e.target.value }, 'Unit saved for “' + n.name + '”.'); } }} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({}, inp, n.unit ? {} : { border: '2px solid #f59e0b' })}>
                  <option value="">⚠ not set</option><option value="lb">pounds</option><option value="kg">kilograms</option><option value="t">tons</option><option value="yd">yards</option><option value="lm">linear metres</option><option value="__transport">🚚 not a product — a shipping charge</option></select></td>
                <td className="px-2 py-1">{(n.unit === 'yd' || n.unit === 'lm') ? (n.keep_rule ? <span className="font-bold" style={{ color: '#1d4ed8' }} title="Headliner is bought and sold in yards, so it is always kept in yards (rule, 20 Nov 2026)">kept in yards — headliner rule</span> : data.keep_unit_ready ? <span className="flex gap-2 items-center" role="radiogroup" aria-label={'Yard goods: ' + n.name}>
                  <label className="flex items-center gap-1" style={{ cursor: canEdit ? 'pointer' : 'default' }}><input type="radio" name={'keep:' + n.key} checked={!n.keep_unit} disabled={!canEdit || busy} onChange={function () { if (n.keep_unit) { askKeep([n.name], false); } }} />convert to pounds</label>
                  <label className="flex items-center gap-1 font-bold" style={{ cursor: canEdit ? 'pointer' : 'default', color: n.keep_unit ? '#1d4ed8' : INK }}><input type="radio" name={'keep:' + n.key} checked={!!n.keep_unit} disabled={!canEdit || busy} onChange={function () { if (!n.keep_unit) { askKeep([n.name], true); } }} />keep in yards</label></span>
                  : <span style={{ color: SUB }} title="Run sql/v55-83-VX-keep-in-yards.sql in Supabase once to turn this on">converted to pounds (the keep-in-yards choice needs one database script)</span>) : <span style={{ color: SUB }}>—</span>}</td>
                <td className="px-2 py-1">{n.group ? <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#e0e7ff', color: '#312e81' }}>{n.group}</span> : <span style={{ color: SUB }}>its own name</span>}</td></tr>;
            })}</tbody>
          </table></div>
      </div>

      <div id="pl-setup-groups" className="rounded-lg p-3" style={box}>
        <div className="text-[13px] font-extrabold mb-1">3 ·Product groups — the name shown, and the SUPPLIER BILL descriptions that are its cost</div>
        <div className="text-[11px] mb-2" style={{ color: SUB }}>Linking a supplier description says “this is what we pay for that product”. The cost of a sale is then taken from those bill lines only: first a bill on the same release, otherwise bills dated in the 90 days before the invoice, otherwise the last purchase before it. A sale is charged the cost per pound × its own pounds, never a whole bill. Names that merely look alike are never assumed to be the same product.</div>
        {(data.groups || []).length === 0 && <div className="text-[11px]" style={{ color: SUB }}>No groups yet. Tick descriptions in section 2 and save a group.</div>}
        {(data.groups || []).map(function (g) {
          var nk = 'g:' + g.id; var isLink = linkFor === g.id;
          var bq = billQ.trim().toLowerCase();
          var linked = {}; g.bill_names.forEach(function (x) { linked[x.key] = true; });
          var cand = (data.bill_names || []).filter(function (b0) { return !linked[b0.key] && (!bq || (b0.name + ' ' + b0.vendors.join(' ')).toLowerCase().indexOf(bq) >= 0); }).slice(0, 200);
          return <div key={g.id} id={'pl-group-' + g.id} tabIndex={-1} className="rounded-lg p-2 mb-2" style={{ background: '#f8fafc', border: '1px solid #cbd5e1', color: INK }}>
            <div className="flex gap-2 items-center flex-wrap mb-1">
              <input value={draft[nk] !== undefined ? draft[nk] : g.name} disabled={!canEdit} onChange={function (e) { d(nk, e.target.value); }} className="nt-light px-2 py-1 rounded text-[12px] font-extrabold" style={Object.assign({ width: 280 }, inp)} />
              {canEdit && draft[nk] !== undefined && draft[nk].trim() !== g.name && <Btn bg="#047857" color="#ffffff" onClick={function () { act({ action: 'group_save', id: g.id, display_name: draft[nk] }, 'Name changed on the report.').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[nk]; setDraft(o); } }); }}>save name</Btn>}
              <div className="flex-1" />
              {canEdit && <Btn onClick={function () { setLinkFor(isLink ? null : g.id); setBillPick({}); setBillQ(''); }}>{isLink ? 'close' : '🔗 Link supplier bill descriptions'}</Btn>}
              {canEdit && (draft['dz:' + g.id] ? <span className="flex items-center gap-1 text-[11px]"><b style={{ color: '#7f1d1d' }}>Un-group these names?</b><Btn bg="#b91c1c" color="#ffffff" onClick={function () { act({ action: 'group_dissolve', id: g.id }, 'Group removed. The descriptions report under their own names again; nothing else changed.'); }}>yes</Btn><Btn onClick={function () { d('dz:' + g.id, false); }}>no</Btn></span>
                : <Btn onClick={function () { d('dz:' + g.id, true); }} title="The descriptions go back to their own names. Invoices and bills are untouched.">un-group</Btn>)}
            </div>
            <div className="text-[11px] mb-1"><b>Sold as:</b> {g.invoice_names.length === 0 ? <span style={{ color: '#b45309' }}>no sales descriptions</span> : g.invoice_names.map(function (x) { return <span key={x.key} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded mr-1 mb-1" style={{ background: '#e0e7ff', color: '#312e81' }}>{x.name}{canEdit && <button onClick={function () { act({ action: 'group_remove_name', group_id: g.id, source: 'invoice', name_key: x.key }, 'Taken out of the group.'); }} title="Take this description out of the group" style={{ fontWeight: 900 }}>✕</button>}</span>; })}</div>
            {(function () { var gc = null; (data.group_costs || []).forEach(function (x) { if (x.group_id === g.id) { gc = x; } }); var kc = 'gc:' + g.id; var km = 'gm:' + g.id; var ku = 'gu:' + g.id; var gUnit = draft[ku] !== undefined ? draft[ku] : ((gc && gc.cost_unit) || 'lb'); var gYd = gUnit === 'sold_unit'; // v55.83-VX — per pound, or per yard for goods kept in yards
              return <div className="flex gap-1 items-center flex-wrap text-[11px] mb-1"><b>When no supplier bill gives a cost, use:</b> $
                <input value={draft[kc] !== undefined ? draft[kc] : (gc ? String(gc.cost_per_lb) : '')} disabled={!canEdit} onChange={function (e) { d(kc, e.target.value); }} aria-label={'Product cost rate for ' + g.name} placeholder={gYd ? 'cost / yd' : 'cost / lb'} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({ width: 80 }, inp)} /> {data.keep_unit_ready ? <select value={gUnit} disabled={!canEdit} onChange={function (e) { d(ku, e.target.value); }} aria-label={'Cost unit for ' + g.name} className="nt-light px-1 py-0.5 rounded text-[11px]" style={inp}><option value="lb">per lb</option><option value="sold_unit">per yard (goods kept in yards)</option></select> : 'per lb'} {gYd ? null : '+ commission $'}
                <input value={draft[km] !== undefined ? draft[km] : (gc ? String(gc.commission_per_lb || 0) : '')} disabled={!canEdit} onChange={function (e) { d(km, e.target.value); }} placeholder="0" hidden={gYd} className="nt-light px-1.5 py-0.5 rounded text-[11px]" style={Object.assign({ width: 70 }, inp)} /> {gYd ? null : 'per lb'}
                {canEdit && <Btn disabled={!data.manual_costs_ready} onClick={function () { act({ action: 'set_manual_cost', level: 'group', group_id: g.id, cost_unit: gUnit, cost_per_lb: draft[kc] === undefined ? (gc ? gc.cost_per_lb : '') : draft[kc], commission_per_lb: gYd ? '' : (draft[km] === undefined ? (gc ? gc.commission_per_lb : '') : draft[km]) }, 'Default cost saved for ' + g.name + ' (typed by hand, ' + (gYd ? 'per yard' : 'per pound') + ').').then(function (ok) { if (ok) { var o = Object.assign({}, draft); delete o[kc]; delete o[km]; delete o[ku]; setDraft(o); } }); }}>save</Btn>}
                <span className="text-[10px]" style={{ color: SUB }}>{data.manual_costs_ready ? 'Used only for sales with no cost from a linked bill; shown as “typed by hand”. A cost typed on one sale wins over this. Empty + save removes it.' : 'Run sql/v55-83-SY-profitability.sql once more to turn this on.'}</span></div>;
            })()}
            {g.link_stats && g.bill_names.length > 0 && <div className="text-[10px] mb-1" style={{ color: g.link_stats.usable ? '#065f46' : '#92400e' }}>{g.link_stats.usable ? g.link_stats.usable + ' supplier bill line(s) can be used for cost; the earliest is dated ' + g.link_stats.first + '. Sales before that date use the price of the first 90 days of purchases (assumed bought earlier).' : (g.link_stats.lines ? '⚠ The ' + g.link_stats.lines + ' linked supplier bill line(s) have no unit (lb / kg / ton …), so they cannot be turned into a cost per pound. Open those bills on the Bills screen and fill in the unit on each line.' : '⚠ No supplier bill in the Hub has a line with these descriptions yet.')}</div>}
            <div className="text-[11px]"><b>Cost comes from supplier bill lines called:</b> {g.bill_names.length === 0 ? <span className="font-extrabold" style={{ color: '#b45309' }}>No supplier bill descriptions linked</span> : g.bill_names.map(function (x) { var bn = (data.bill_names || []).filter(function (b0) { return b0.key === x.key; })[0]; var okU = bn && bn.usable_lines > 0; return <span key={x.key} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded mr-1 mb-1" style={okU ? { background: '#d1fae5', color: '#065f46' } : { background: '#fef3c7', color: '#78350f', border: '1px solid #f59e0b' }} title={bn ? bn.lines + ' bill line(s), ' + bn.usable_lines + ' with a unit' + (bn.unit_from_name ? ' (unit read from the description)' : '') : 'no bill line with this description'}>{x.name}<span style={{ fontSize: 9, fontWeight: 700 }}>{bn ? ' · ' + bn.lines + ' line(s)' + (okU ? '' : ' · ⚠ no unit') : ' · ⚠ no bill lines'}</span>{canEdit && <button onClick={function () { act({ action: 'group_remove_name', group_id: g.id, source: 'bill', name_key: x.key }, 'Unlinked.'); }} title="Unlink this supplier description" style={{ fontWeight: 900 }}>✕</button>}</span>; })}</div>
            {isLink && <div className="mt-2 rounded p-2" style={{ background: '#ffffff', border: '1px solid #94a3b8' }}>
              <div className="flex gap-2 items-center flex-wrap mb-1">
                <input value={billQ} onChange={function (e) { setBillQ(e.target.value); }} placeholder="find a supplier description or vendor…" className="nt-light px-2 py-1 rounded text-[12px]" style={Object.assign({ width: 260 }, inp)} />
                <Btn bg="#047857" color="#ffffff" disabled={!Object.keys(billPick).some(function (k) { return billPick[k]; })} onClick={function () { var ns = (data.bill_names || []).filter(function (b0) { return billPick[b0.key]; }).map(function (b0) { return b0.name; }); act({ action: 'group_save', id: g.id, bill_names: ns }, ns.length + ' supplier description(s) linked.').then(function (ok) { if (ok) { setBillPick({}); setLinkFor(null); } }); }}>Link ticked</Btn>
                <span className="text-[10px]" style={{ color: SUB }}>{(data.bill_names || []).length + ' different descriptions on supplier bills'}</span>
              </div>
              {(data.bill_names || []).length === 0 && <div className="text-[11px] font-bold" style={{ color: '#b45309' }}>No supplier bill has its product lines stored yet, so there is nothing to link. Open a supplier bill on the Bills screen and enter or read its lines first.</div>}
              <div className="overflow-auto" style={{ maxHeight: 260 }}><table className="w-full text-[11px]"><tbody>{cand.map(function (b0, i) {
                return <tr key={b0.key} style={{ background: billPick[b0.key] ? '#ecfdf5' : (i % 2 ? '#f8fafc' : '#ffffff'), color: INK, borderTop: '1px solid ' + LINE }}>
                  <td className="px-2 py-1"><input type="checkbox" checked={!!billPick[b0.key]} onChange={function () { var o = Object.assign({}, billPick); o[b0.key] = !o[b0.key]; setBillPick(o); }} style={{ width: 15, height: 15 }} /></td>
                  <td className="px-2 py-1 font-bold">{b0.name}</td><td className="px-2 py-1">{b0.vendors.join(', ')}</td><td className="px-2 py-1">{b0.lines + ' line(s)'}</td>
                  <td className="px-2 py-1 tabular-nums">{fmt(b0.qty) + ' ' + b0.units.map(function (u) { return u === '?' ? '⚠ no unit' : (UNIT_WORDS[u] || u); }).join(' / ')}</td><td className="px-2 py-1 tabular-nums">{usd(b0.cost)}</td><td className="px-2 py-1">{'last ' + (b0.last_date || '—')}</td></tr>; })}</tbody></table></div>
            </div>}
          </div>;
        })}
      </div>
    </div>;
  }

  var tt = data && data.totals;
  var warnCount = {}; ((data && data.flags) || []).forEach(function (f) { warnCount[f.kind] = (warnCount[f.kind] || 0) + 1; });
  var cellWarn = {}; ((data && data.cells) || []).forEach(function (c) { (c.flags || []).forEach(function (f) { cellWarn[f] = (cellWarn[f] || 0) + 1; }); });
  var allWarnKinds = Object.keys(Object.assign({}, cellWarn, warnCount));
  var incomplete = tt ? ((data.cells || []).filter(function (c) { return !c.complete; }).length) : 0;

  return <div className="rounded-xl p-3" style={{ background: '#ffffff', color: INK, border: '1px solid ' + LINE }}>
    <style>{SCROLL_CSS}</style>
    {costGroupError && <div role="alert" className="p-2 mb-2 text-[12px]" style={{ background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca' }}>{costGroupError}</div>}
    {props.costGroupTarget && view === 'setup' && <div className="mb-2 text-[12px] font-bold">Nextrade product: {props.costGroupTarget.productCode || 'Unspecified'} ({props.costGroupTarget.unit || 'unit unavailable'})</div>}
    {costGroupNotice && view === 'setup' && <div role="status" className="p-2 mb-2 text-[12px]" style={{ background: '#eff6ff', color: '#1e40af', border: '1px solid #bfdbfe' }}>{costGroupNotice}</div>}
    <div className="flex gap-2 items-center flex-wrap mb-2">
      {!props.hideOwnBar && <div className="text-sm font-extrabold" style={{ color: INK }}>📊 Profitability — by product, customer and invoice</div>}
      {data && data.revenue_hidden === true && <div className="text-[11px] font-bold mt-1" style={{ color: '#92400e' }}>🔒 {data.insight_restricted === true ? 'Sales, revenue, profit and margin are restricted — needs Managerial accounting insight.' : 'Sales, revenue, profit and margin are hidden for you (“P&L: See sales & revenue” is off).'} Costs, pounds, releases and the list of what remains open are all here.</div>}
      {data && data.can_see_margin === false && data.revenue_hidden !== true && <div className="text-[11px] font-bold mt-1" style={{ color: '#92400e' }}>🔒 Profit, margin and goods revenue are hidden. Your super admin can enable Show profit & margin in Settings → Banking & Accounting Access.</div>}
      {!props.hideOwnBar && <><input type="date" value={from} onChange={function (e) { setFrom(e.target.value); }} className="nt-light px-2 py-1 rounded text-xs" style={inp} />
      <span style={{ color: SUB }}>→</span>
      <input type="date" value={to} onChange={function (e) { setTo(e.target.value); }} className="nt-light px-2 py-1 rounded text-xs" style={inp} />
      <Btn bg="#047857" color="#ffffff" onClick={function () { load(from, to); }}>Apply</Btn></>}
      {busy && <span className="text-[11px]" style={{ color: SUB }}>Working…</span>}
    </div>
    <div className="rounded-lg px-3 py-1.5 mb-3 text-[11px] flex items-center gap-2 flex-wrap" style={{ background: '#f8fafc', color: '#334155', border: '1px solid ' + LINE }}>
      <span><b>Profit view</b> — sales margins by invoice date. Operating expenses in P&amp;L by period follow recorded payment dates.</span>
      <button onClick={function () { setShowAbout(!showAbout); }} className="font-bold underline" style={{ color: '#1d4ed8' }}>{showAbout ? 'Hide details' : 'About this report'}</button>
      {showAbout && <div className="w-full mt-1"><b>Sales margin</b> puts sales and their shipment costs in the customer invoice period, including unpaid invoices and bills. Inbound allowance is a standard $0.02 per pound. A bonded / brokerage bill matched to an eligible Houston release replaces its standard charge. Shipping can use actual bills, entered costs or estimates. <b>P&amp;L by period</b> uses KTC payment dates and the original dates of categorized charges NextTrade incurred for KTC. RTM bills follow their own categories, and the provisional remainder is counted under A · Warehouse / Office. For customer receipts and payments, open <b>Accounting → Stats → Income Statement (cash basis)</b>.</div>}
    </div>

    {data && data.setup_needed && <div className="rounded-lg p-3 text-[12px]" style={{ background: '#fffbeb', color: '#78350f', border: '1px solid #f59e0b' }}>
      <div className="font-extrabold mb-1">One-time setup before this report can run</div>
      <div>1. Open supabase.com in your browser and sign in. Click the Hub’s project.</div>
      <div>2. In the left menu click “SQL Editor”, then “New query”.</div>
      <div>3. On this computer open the file <b>sql/v55-83-SY-profitability.sql</b> (inside the nexttrade-hub folder) with Notepad. Select all, copy, paste it into the query box.</div>
      <div>4. Click “Run”. It should list eight table names starting with pl_.</div>
      <div>5. Come back here and click Apply.</div>
      <div className="mt-1">It only adds the tables that hold your report choices. It changes no invoice, bill or accounting entry.</div>
    </div>}

    {!tt && data && !data.setup_needed && view === 'setup' && setupView()}
    {tt && <div>
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 mb-2">
        {(showProfit ? [['Goods revenue', money(tt, 'goods_revenue'), '#16a34a']] : []).concat([['Transport charged', money(tt, 'transport_revenue'), '#0284c7'], ['Goods cost', money(tt, 'base_cost'), '#dc2626'], ['Commission', money(tt, 'commission'), '#dc2626'], ['Inbound allowance', money(tt, 'inbound_allowance'), '#ea580c'], ['Outbound transport', money(tt, 'outbound_cost'), '#dc2626']]).concat(showProfit ? [[tt.complete ? 'Profit (goods + transport)' : 'Profit (known lines only)', pf(tt.profit), tt.complete ? '#059669' : '#d97706', tt.complete || !tt.uncounted_lines ? '' : tt.uncounted_lines + ' line(s) · $' + fmt(tt.uncounted_revenue) + ' not counted', tt.complete ? 'Goods profit + transport profit' : 'Goods profit + transport profit, known lines only' + (tt.uncounted_lines ? ' — ' + tt.uncounted_lines + ' line(s) / $' + fmt(tt.uncounted_revenue) + ' revenue not counted until their cost is known' : '')]] : []).map(function (k) {
          return <div key={k[0]} className="rounded-lg px-3 py-2" title={k[4] || undefined} style={{ background: '#ffffff', border: '1px solid ' + LINE, borderLeft: '4px solid ' + k[2], color: INK }}><div className="text-[10px] font-bold uppercase tracking-wide" style={{ color: '#64748b' }}>{k[0]}</div><div className="text-[16px] font-black tabular-nums" style={{ color: '#0f172a' }}>{k[1]}</div>{k[3] ? <div className="text-[10px] font-semibold" style={{ color: '#92400e' }}>{k[3]}</div> : null}</div>; })}
      </div>
      {showProfit && (tt.uncounted_lines || 0) > 0 && <div data-d1-no-cost="1" className="rounded-lg p-2 mb-2 text-[12px] font-bold flex gap-2 items-center flex-wrap" style={{ background: '#fffbeb', color: '#78350f', border: '1px solid #f59e0b' }}>
        <span>{'⚠ ' + tt.uncounted_lines + ' sale line(s)' + (tt.uncounted_revenue === undefined || tt.uncounted_revenue === null ? '' : ' · $' + fmt(tt.uncounted_revenue)) + ' with no cost data — left out of the profit total until a figure is entered (a bill, the invoice’s “Our shipping cost” box, a typed cost or an estimate). Every other sale counts on the best figure there is now and updates by itself when the bill comes in.'}</span>
        <button type="button" onClick={function () { setMissingOnly(true); setSearchQ(''); setView('invoice'); setOpen(null); setFixFrom(null); setFixReturned(null); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#b45309', color: '#ffffff' }}>Show these sales and fix them →</button>
      </div>}
      {showProfit && (data.flags || []).some(function (f) { return f.kind === 'release_sold_more_than_billed'; }) && <div data-d3-sold-more="1" className="rounded-lg p-2 mb-2 text-[11px]" style={{ background: '#fffbeb', color: '#78350f', border: '1px solid #f59e0b' }}>
        <div className="font-extrabold text-[12px]">⚠ Direct loads sold for more than the supplier billed (the cost is stretched: the bill’s rate × the pounds sold)</div>
        {(data.flags || []).filter(function (f) { return f.kind === 'release_sold_more_than_billed'; }).map(function (f) { return <div key={f.release}>{'• ' + f.note + ((f.bills || []).length ? ' Bill ' + f.bills.map(function (b) { return (b.bill_number || '(no number)') + (b.vendor ? ' (' + b.vendor + ')' : ''); }).join(', ') + '.' : '') + ((f.invoices || []).length ? ' Invoice ' + f.invoices.map(function (x) { return x.invoice; }).join(', ') + '.' : '') + ' It is on the Work Feed of the person who handles supplier costs.'}</div>; })}
      </div>}
      {missingOnly && view === 'invoice' && <div className="rounded-lg p-2 mb-2 text-[11px] font-bold flex gap-2 items-center" style={{ background: '#fffbeb', color: '#78350f', border: '1px solid #f59e0b' }}>
        <span>Showing only the invoices with a sale that has no cost data. Open an invoice: each missing cost says what is missing, with a button to the place to enter it.</span>
        <button type="button" onClick={function () { setMissingOnly(false); }} className="px-2 py-0.5 rounded" style={{ background: '#ffffff', color: '#334155', border: '1px solid #f59e0b' }}>Show all invoices</button>
      </div>}
      <div className="flex gap-2 items-center flex-wrap mb-2 text-[11px]">
        <span style={{ color: SUB }}>{fmt0(tt.pounds) + ' lb · ' + data.counts.invoices_in_period + ' invoice(s) · bonded / brokerage $' + fmt(tt.bonded) + ' (standard $' + fmt(data.bonded_per_houston_release || 200) + ' per Houston shipment)'}</span>
        {data.inbound_basis_counts && <span data-d5-inbound-basis="1" style={{ color: SUB }}>{'Inbound trucking: ' + data.inbound_basis_counts.actual + ' sale line(s) on the actual receipt cost · ' + data.inbound_basis_counts.default_2c + ' on the 2¢ / lb default (no receipt cost yet)' + (data.inbound_basis_counts.none ? ' · ' + data.inbound_basis_counts.none + ' with none (1001- / 1003- loads, or goods kept in yards)' : '')}</span>}
        {data.inbound_note && <span className="font-bold" style={{ color: '#b45309' }}>{data.inbound_note}</span>}
        {(data.actual_bonded_bills || []).length > 0 && <span style={{ color: SUB }}>{'Actual bonded bills dated in this period: $' + fmt(data.actual_bonded_total) + ' (' + data.actual_bonded_bills.length + ') — for comparison only, not added.'}</span>}
        <span className="px-1.5 py-0.5 rounded font-extrabold" style={data.reconciled.product && data.reconciled.customer && data.reconciled.invoice ? { background: '#d1fae5', color: '#065f46' } : { background: '#fee2e2', color: '#7f1d1d' }}>{data.reconciled.product && data.reconciled.customer && data.reconciled.invoice ? '✓ the three views add up to the same totals' : '⛔ the views do NOT add up — tell the developer'}</span>
        {data.counts.invoices_brought_in_for_shared_releases > 0 && <span style={{ color: SUB }}>{data.counts.invoices_brought_in_for_shared_releases + ' invoice(s) outside these dates share a release and were used for the cost split only'}</span>}
      </div>
      <ExtraReportLine userId={userProfile && userProfile.id} from={applied.from} to={applied.to} loaded={data} />
      {/* v55.83-YD (Codex 23 Nov) — vendor credits applied in these dates are NOT in these figures yet: an explicit pending adjustment */}
      {data.vendor_credits_pending && (data.vendor_credits_pending.count > 0 || data.vendor_credits_pending.error) && <div data-yd-pending="1" className="rounded-lg p-2 mb-3 text-[11px] font-bold" style={{ background: '#fff7ed', color: '#9a3412', border: '1px solid #fb923c' }}>
        {data.vendor_credits_pending.error ? data.vendor_credits_pending.error : ('⚠ Pending adjustment — NOT final: ' + data.vendor_credits_pending.count + ' vendor credit(s) applied to bills in these dates (' + Object.keys(data.vendor_credits_pending.by_currency).map(function (k) { return k + ' ' + Number(data.vendor_credits_pending.by_currency[k]).toFixed(2); }).join(', ') + ') are not taken off the costs here yet. They already lower what those bills owe (Bills → Vendor credits).')}</div>}
      {(allWarnKinds.length > 0 || (data.unallocated || []).length > 0 || data.bills_note) && <div className="rounded-lg p-2 mb-3" style={{ background: '#fffbeb', color: '#78350f', border: '1px solid #f59e0b' }}>
        <div className="flex gap-2 items-center flex-wrap">
          <div className="text-[12px] font-extrabold">{'⚠ ' + incomplete + ' of ' + (data.cells || []).length + ' line(s) are incomplete. A margin is not called complete while something it needs is missing.'}</div>
          <div className="flex-1" /><Btn onClick={function () { setShowWarn(!showWarn); }}>{showWarn ? 'hide' : 'show what is missing'}</Btn>
        </div>
        {data.bills_note && <div className="text-[11px] font-bold mt-1">{data.bills_note}</div>}
        {showWarn && <div className="mt-1 text-[11px]">
          {allWarnKinds.map(function (k) { return <div key={k}>{'• ' + (FLAG_WORDS[k] || k) + ' — ' + ((cellWarn[k] || 0) ? cellWarn[k] + ' line(s)' : warnCount[k] + ' time(s)')}</div>; })}
          {(data.unallocated || []).length > 0 && <div className="mt-1 font-extrabold">Amounts NOT yet placed on any product (they are not lost, and not in the profit above):</div>}
          {(data.unallocated || []).map(function (u, i) { return <div key={i}>{'• $' + fmt(u.amount) + ' — ' + String(u.what).replace(/_/g, ' ') + (u.invoice ? ' · invoice ' + u.invoice : '') + (u.bill ? ' · bill ' + u.bill : '') + (u.vendor ? ' (' + u.vendor + ')' : '') + (u.release ? ' · release ' + u.release : '') + ' — ' + u.why}</div>; })}
          {(data.flags || []).filter(function (f) { return f.kind === 'shipping_charged_below_cost_plus_7pct' || f.kind === 'exw_but_shipping_cost_on_release' || f.kind === 'cnf_separate_without_shipping_line' || f.kind === 'invoice_shipping_estimates_differ' || f.kind === 'invoice_shipping_estimate_split_unresolved'; }).slice(0, 60).map(function (f, i) { return <div key={'s' + i} style={{ color: '#991b1b', fontWeight: 700 }}>{'• ' + (FLAG_WORDS[f.kind] || f.kind) + ': ' + (f.invoice ? 'invoice ' + f.invoice : '') + (f.release ? 'release ' + f.release : '') + (f.charged !== undefined ? ' — charged $' + fmt(f.charged) : '') + (f.cost !== undefined ? ', our cost $' + fmt(f.cost) + (f.cost_kind === 'estimate' ? ' (estimate)' : ' (bill)') : '') + (f.minimum !== undefined ? ', minimum $' + fmt(f.minimum) + ', short by $' + fmt(f.short_by) : '') + (f.used !== undefined ? ' — $' + fmt(f.used) + ' used' : '') + (f.releases ? ' — releases ' + f.releases.join(', ') : '') + (f.amount !== undefined ? ' — $' + fmt(f.amount) : '')}</div>; })}
          {(data.flags || []).filter(function (f) { return f.kind === 'two_trucking_bills_on_one_release' || f.kind === 'transport_bill_not_marked_outbound' || f.kind === 'service_bill_on_release_not_counted' || f.kind === 'brokerage_bill_on_non_houston_release' || f.kind === 'bill_split_unresolved'; }).slice(0, 40).map(function (f, i) { return <div key={'f' + i}>{'• ' + (FLAG_WORDS[f.kind] || f.kind) + ': ' + (f.bill ? 'bill ' + f.bill + ' ' : '') + (f.vendor ? '(' + f.vendor + ') ' : '') + (f.release ? 'release ' + f.release + ' ' : '') + (f.releases ? 'release ' + f.releases.join(', ') + ' ' : '') + (f.bills ? '— bills ' + f.bills.join(', ') : '') + (f.why ? '— ' + f.why : '')}</div>; })}
        </div>}
      </div>}
      <div className="flex gap-1.5 flex-wrap mb-2">
        {!props.hideViewSwitcher && <>
        {/* v55.83-VL (Max, Nov 19: "Names, units and supplier links should be in a separate place ... different button and look" · "just make them look separated somehow") — three groups: reports, shipping, set-up */}
        <span className="flex gap-1.5 flex-wrap items-center px-1.5 py-1 rounded-lg" style={{ border: '1px solid ' + LINE }}>
          <span className="text-[10px] font-extrabold uppercase" style={{ color: SUB }}>Reports</span>
          {[['period', showProfit ? '📅 P&L by period (goods · transport)' : '📅 Costs by period (goods · transport)'], ['product', 'By product'], ['customer', 'By customer'], ['invoice', 'By invoice'], ['stock', '📦 In & out (stock)']].map(function (v) {
            return <button key={v[0]} onClick={function () { setView(v[0]); setOpen(null); setFixFrom(null); setFixReturned(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={view === v[0] ? { background: '#0f172a', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>{v[1]}</button>; })}
        </span>
        <span className="flex gap-1.5 flex-wrap items-center px-1.5 py-1 rounded-lg" style={{ border: '1px solid #7dd3fc', background: '#f0f9ff' }}>
          <span className="text-[10px] font-extrabold uppercase" style={{ color: '#075985' }}>Shipping</span>
          {[['containers', '🚢 Containers (shipping cost)'], ['estfinal', '⚖ Estimate vs Final (shipping)'], ['inbound', '🚚 Inbound trucking (Kronos)']].map(function (v) {
            return <button key={v[0]} onClick={function () { setView(v[0]); setOpen(null); setFixFrom(null); setFixReturned(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={view === v[0] ? { background: '#075985', color: '#ffffff' } : { background: '#e0f2fe', color: '#075985' }}>{v[1]}</button>; })}
        </span>
        <button onClick={function () { setView('setup'); setOpen(null); setFixFrom(null); setFixReturned(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" title="Set-up, not a report: product names, units and which supplier bills belong to which product" style={view === 'setup' ? { background: '#7c2d12', color: '#ffffff', border: '2px solid #7c2d12' } : { background: '#ffffff', color: '#7c2d12', border: '2px dashed #c2410c' }}>⚙ Set-up: names, units and supplier links</button>
        </>}
        {view === 'product' && <span className="text-[11px] self-center" style={{ color: SUB }}>Click a product to see the names that make it up. Click a name to see its shipments.</span>}
        {(view === 'product' || view === 'customer' || view === 'invoice') && <span className="flex items-center gap-1 ml-auto">
          <input type="search" value={searchQ} onChange={function (e) { setSearchQ(e.target.value); setOpen(null); }} placeholder="🔎 Search invoice, customer, release, product…" aria-label="Search the rows of this table" className="nt-light px-2.5 py-1.5 rounded-lg text-[12px]" style={{ width: 290, border: '1px solid ' + LINE, background: '#ffffff', color: INK }} />
          {searchQ.trim() !== '' && <span className="text-[11px] font-bold" style={{ color: '#b45309' }}>{filterRowsBySearch(view === 'product' ? (data.by_product || []) : view === 'customer' ? (data.by_customer || []) : (data.by_invoice || []), searchQ).length + ' of ' + (view === 'product' ? (data.by_product || []) : view === 'customer' ? (data.by_customer || []) : (data.by_invoice || [])).length + ' shown — the totals above are for ALL rows'}</span>}
          {searchQ.trim() !== '' && <button type="button" onClick={function () { setSearchQ(''); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#f1f5f9', color: '#334155', border: '1px solid ' + LINE }}>clear</button>}
        </span>}
      </div>
      {/* v55.83-ZN — on the screen where a row of the fix list is fixed: what to do here, and the way back to the same period and row */}
      {fixFrom && view !== 'period' && <div role="status" className="mb-2 rounded-lg p-2 flex gap-2 items-center flex-wrap" style={{ background: '#fef3c7', border: '2px solid #f59e0b', color: '#78350f' }}>
        <button onClick={backToFixList} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#0f172a', border: '2px solid #1d4ed8' }}>{'← Back to ' + (fixFrom.formula ? '“How ' + fixFrom.formulaLabel + ' is worked out”' : 'the fix list')}</button>
        <span className="text-[12px]" style={{ flex: '1 1 320px' }}><b>{'Fixing: ' + fixFrom.title + '. '}</b>{fixFrom.direction ? 'What to do here: ' + fixFrom.direction : ''}</span>
      </div>}
      {view === 'period' && periodView()}
      {view === 'product' && viewTable(data.by_product || [], 'Product', false)}
      {view === 'customer' && viewTable(data.by_customer || [], 'Customer', false)}
      {view === 'customer' && <details className="mt-3 rounded" style={{ border: '1px solid #e2e8f0', background: '#ffffff' }}>
        <summary className="px-3 py-2 text-[12px] font-bold cursor-pointer" style={{ color: INK }}>Customer balances today: invoices owed and credits (separate from P&amp;L)</summary>
        <CustomerBalances data={custBal.data} loading={custBal.loading} error={custBal.error} onOpenInvoice={showProfit ? setPeekId : undefined} onApply={function (x) { return creditWrite('apply_credit', x); }} onUndo={function (pid) { return creditWrite('unapply_credit', { payment_id: pid }); }} />
      </details>}
      {view === 'invoice' && viewTable(data.by_invoice || [], 'Invoice', true)}
      {(view === 'months' || view === 'customer_months') && <ProfitabilityMonthly cells={data.cells || []} by={view === 'customer_months' ? 'customer' : 'product'} showProfit={showProfit} renderLines={function (cells) { return cellsTable(cells, false, false); }} />}
      {view === 'setup' && setupView()}
      {view === 'containers' && containersView()}
      {view === 'estfinal' && estFinalView()}
      {view === 'stock' && <ProfitabilityStockInOut userProfile={userProfile} />}
      {view === 'inbound' && <InboundTruckingView report={inb.report} busy={inb.busy} error={inb.error} onReload={loadInbound} yardPounds={inb.report && inb.report.yard_pounds} />}
      <div className="text-[10px] mt-2" style={{ color: SUB }}>
        Goods profit = invoiced goods − included CNF shipping − goods cost − commission − inbound allowance − bonded/brokerage. Transport profit = shipping charged to customers less shipping costs not already deducted from CNF products. Total profit = both. Averages are total ÷ total pounds. Costs that belong to a release are split across all the goods on that release by pounds, before any grouping or filter. Bonded / brokerage (the same thing) is $200 per Houston container (release 1002-), none on paper / foil containers or Canada (1001-). A bonded or brokerage bill that names exactly that one Houston release replaces the $200; any other bonded / brokerage bill is only listed for comparison.
      </div>
    </div>}
    {!data && busy && <div className="text-[12px] p-2" style={{ color: SUB }}>Building the report…</div>}
    <UndoPickBar point={undoPt} busy={undoBusy} onUndo={undoPick} onClose={function () { setUndoPt(null); }} />
    {/* v55.83-VQ (Max, Nov 19: "clicking on view invoice from here is not working" — in FULL SCREEN the invoice opened BEHIND the table: the full-screen layer is above the viewer's own layer. The viewer is now mounted on the page body, above full screen.) */}
    {billPeek && typeof document !== 'undefined' && createPortal(<div className={props.portalClass} onClick={function () { setBillPeek(null); }} style={{ position: 'fixed', inset: 0, zIndex: 330, background: 'rgba(15,23,42,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}><div onClick={function (e) { e.stopPropagation(); }}><BillPeek row={billPeek.row} payer={billPeek.payer} categoryEditor={catPicker(billPeek.row)} onOpenDoc={openBillDoc} goBillsLabel={props.onOpenBill && billPeek.row.bill_id ? 'Open this bill' : ''} onGoBills={function () { var r = billPeek.row; setBillPeek(null); setFull(false); if (props.onOpenBill && r.bill_id) { props.onOpenBill({ id: r.bill_id, bill_number: r.bill_number || '', title: r.vendor || '' }); } else { onGo('bills'); } }} onClose={function () { setBillPeek(null); }} /></div></div>, document.body)}
    {keepAsk && typeof document !== 'undefined' && createPortal(<div className={props.portalClass} onClick={function () { setKeepAsk(null); }} style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(15,23,42,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}><div onClick={function (e) { e.stopPropagation(); }}><KeepYardsPreview ask={keepAsk} busy={busy} onConfirm={confirmKeep} onCancel={function () { setKeepAsk(null); }} /></div></div>, document.body)}
    {showProfit && peekId && typeof document !== 'undefined' && createPortal(<div className={props.portalClass} style={{ position: 'fixed', inset: 0, zIndex: 300 }}><InvoicePeek invoiceId={peekId} onClose={function () { setPeekId(null); }} onEdit={function (id2) { setFull(false); try { window.__ntOpenInvoiceEdit = id2; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: id2 })); } catch (e4) {} setPeekId(null); setFull(false); onGo('invoices'); }} /></div>, document.body)}
  </div>;
}
