'use client';
// v55.83-PB — Accounting > Bills (AP). Max (Nov 5): "add a vendors bill side".
// Enter what the company owes, track OPEN / PARTIAL / PAID, and pay a bill by
// linking the REAL bank transaction (money out, settled). Writes need the
// bills.manage permission; nothing is ever deleted — bills void, payments void.
import React, { useState, useEffect, useId, useRef } from 'react';
import { searchBills, sortBills, groupByVendor, groupBillsByStatus, BILL_SORTS } from '../lib/bill-groups'; // v55.83-VU — grouped by vendor, search, sort
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-TO — verified sign-in + one id per click for money actions
import { billServiceDate, notesWithServiceDate, shipmentEvidenceText } from '../lib/bill-shipment-evidence';
import { openNewMessage, chatsAreReady } from './HubChats'; // v55.83-AKR — a message about this bill
import { billMessage } from '../lib/bill-message';
import { issueFigures } from '../lib/price-issue-notes';
import { oneBillLine, noBillsAccess } from '../lib/one-bill'; // Max 25 Dec — a click on a bill anywhere shows that one bill
import { notifyKtcExpensesChanged } from '../lib/expense-report-events';
import { US_WAVE_BUSINESS_ID } from '../lib/business-of';
import { BILL_TYPES, BILL_TYPE_LABEL, BILL_DIRECTIONS, BILL_DIRECTION_LABEL, isServiceOnlyBill, isPayrollAutoValidated } from '../lib/bill-extract'; // ZY + directions
import { importPagesState, pickedPages, problemsBesidesPages, notesWithReleaseSource, importSaveGate } from '../lib/bill-pages-ui'; // v55.83-VV
import BillPagesBox from './BillPagesBox'; // v55.83-VV
import { pdfPageCountFromBase64 } from '../lib/pdf-page-count-browser'; // v55.83-VV — real page count of an imported PDF
import BillLinesPanel, { PriceCheckBox } from './BillLinesPanel'; // v55.83-RQ
import AgreedReductionFields, { agreedMissing } from './AgreedReductionFields'; // Max 7 Dec — vendor agreed to a lower amount
import { agreedLabel } from '../lib/bill-agreed-reduction';
import { composeResolution, missingIssueDecisions, decisionNotes, issueTitle, issuePlainTitle } from '../lib/price-issue-notes'; // AEL — a decision under each issue
import IssueDecisions from './IssueDecisions'; // v55.83-AEL — ✓ Validated / ✗ Disputed + why, right under each issue
import { ValidateStepBar, VStepHead, ShipmentCompareTable } from './ValidateSteps'; // v55.83-AET — the validate panel as 4 numbered steps
import InboundLoadBox from './InboundLoadBox'; // inbound trucking: what the warehouse check found for the load (Max 20 Dec)
import { isNexpac } from '../lib/weight-check'; // the same NexPac test as the server (no server code inside)
import PriceRulesPanel from './PriceRulesPanel';
import RepeatingBillsPanel from './RepeatingBillsPanel'; // v55.83-TV
import NextradeBillsPanel from './NextradeBillsPanel'; // v55.83-TW
import { splitKtcNextrade, groupNextradeSection, payableIds, waitingValidation } from '../lib/nextrade-bill-sections'; // 3 Dec — KTC / NexTrade sections, Category → Vendor
import { NEXTRADE_OPEN_WIRE_EVENT, NEXTRADE_PAY_OPENING_EVENT } from '../lib/nextrade-bill-groups';
import AdvancesPanel from './AdvancesPanel'; // v55.83-TX
import FundsHeldPanel from './FundsHeldPanel'; // v55.83-WF — funds with RTM / NextTrade, transfer by transfer
import BillDocViewer, { BillDocToggle } from './BillDocViewer'; // v55.83-SN — the actual bill, on the screen
import WireQuickView from './WireQuickView'; // v55.83-SU — open the wire / request that paid a bill
import PayablesPanel from './PayablesPanel'; // v55.83-SJ
import BillReportsPanel from './BillReportsPanel';
import DuplicateBillsPanel from './DuplicateBillsPanel'; // v55.83-WZ — bills with the same vendor and number, to resolve
import BillCategoryRulesPanel from './BillCategoryRulesPanel';
import VendorCreditsPanel from './VendorCreditsPanel'; // v55.83-YD — vendor credit memos applied to bills // v55.83-WX — vendor (+ amount / words) → category
import VendorStatementPanel from './VendorStatementPanel'; // v55.83-WT — check a vendor's statement (read-only)
import BillPeek from './BillPeek'; // v55.83-WT — the bill pop-up, opened from the statement check
import WarehouseCheckBox from './WarehouseCheckBox'; // v55.83-XB — billed vs scanned-in weight, inside a bill's details
import WeightCheckPanel from './WeightCheckPanel'; // v55.83-XB — the warehouse-check exception report + report history
import BillPaymentsReport from './BillPaymentsReport'; // v55.83-ZZ — Bills → 💸 Payments (what was paid, when, by which wire)
import { statementMoney } from '../lib/vendor-statement'; // v55.83-WT
import { allocateBankLine } from '../lib/bill-bank-pay'; // v55.83-TH
import { describeAudit, niceWhen, niceDate } from '../lib/audit-words'; // v55.83-TH
import { partnerFeeLookalikes } from '../lib/partner-fee'; // v55.83-ZP — a bill that looks like the monthly partner fee but has no category
import tableStyles from './BillsTable.module.css';
import BillOrders from './BillOrders'; // Max 27 Dec 2026 — one bill for several releases
import { stepLeft } from '../lib/bill-accepted';
import BillCard, { Fold } from './BillCard'; // v55.83-AJH — the opened bill on one readable card
import ExtraQuestion, { useExtraContext, extraStillNeeded } from './BillExtraQuestion'; // v55.83-AJH — "Who paid the extra?"
import { ExtraAnswersList, waitingForAnswer } from './ExtraChargesReport';
import cardStyles from './BillCard.module.css';
import { billExtra, afterCheck, centsText, needsFile, vendorKey } from '../lib/bill-extra';
import { directionWhileTyping, warehouseMatch } from '../lib/inbound-load-entry'; // Max 24 Dec — a warehouse load number never picks Outbound by itself
import { billShipmentDirection, shownReference } from '../lib/bill-shipment-details';
import { todayET } from '../lib/et-time';
import { billActions, mainAction, barActions, statusBlock, wireLine, validationLine, priceLine, dueLine, vendorFacts, heldLine, plainWord } from '../lib/bill-row'; // Max 24 Dec — one bill on one line, its next step on the line, every other button in one bar

// Vendor | Bill # | Bill date, due | Release or reference | Amount | Paid | Still open | Status, validation | the main button and View
const BILL_COLUMN_COUNT = 9;

function BillGroupLabel({ label, expanded, onToggle, title }) {
  if (!onToggle) return <span className={tableStyles.groupLabel} title={title}>{label}</span>;
  return <button type="button" className={tableStyles.groupLabel} onClick={onToggle} aria-expanded={expanded} title={title}>
    <span className={tableStyles.chevron} aria-hidden="true">{expanded ? '▾' : '▸'}</span>{label}
  </button>;
}

function BillsTableViewport({ children, full, onToggleFull }) {
  const top = useRef(null);
  const spacer = useRef(null);
  const viewport = useRef(null);
  const [overflows, setOverflows] = useState(false);

  function syncScroll(from, to) {
    if (Math.abs(from.scrollLeft - to.scrollLeft) >= 1) to.scrollLeft = from.scrollLeft;
  }

  useEffect(function () {
    const tableViewport = viewport.current;
    const topBar = top.current;
    const topSpacer = spacer.current;
    function resize() {
      const overflow = tableViewport.scrollWidth - tableViewport.clientWidth;
      topSpacer.style.width = Math.max(0, overflow + topBar.clientWidth) + 'px';
      tableViewport.style.setProperty('--bills-view', tableViewport.clientWidth + 'px'); // v55.83-AJH: the bill card is as wide as what is visible, not as the table
      tableViewport.setAttribute('data-size', tableViewport.clientWidth < 860 ? 'cards' : tableViewport.clientWidth >= 1240 ? 'wide' : 'normal'); // phone and tablet: every bill is a card; nothing scrolls sideways
      setOverflows(overflow > 0);
      syncScroll(tableViewport, topBar);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(tableViewport);
    observer.observe(tableViewport.firstElementChild);
    resize();
    return function () { observer.disconnect(); };
  }, []);

  return <div className={tableStyles.wrap}>
    <div ref={top} className={tableStyles.top} data-overflow={overflows}
      aria-hidden={!overflows} aria-label="Scroll bill columns" role="region" tabIndex={overflows ? 0 : -1}
      onScroll={function (event) { syncScroll(event.currentTarget, viewport.current); }}>
      <div ref={spacer} className={tableStyles.spacer} />
    </div>
    <div ref={viewport} className={tableStyles.viewport} data-full={full ? 'true' : 'false'} tabIndex={0} role="region" aria-label="Bills table"
      onScroll={function (event) { syncScroll(event.currentTarget, top.current); }}>
      {children}
    </div>
    {onToggleFull && <button type="button" className={tableStyles.fullToggle} aria-pressed={!!full} onClick={onToggleFull}
      title={full ? 'Put the list back in a box that scrolls inside the page' : 'Open the whole list on the page — no scrolling inside a box'}>{full ? '▴ Fit the list to the screen' : '▾ Show the full list'}</button>}
  </div>;
}
// v55.83-RP — where an imported value came from, said plainly to the person validating it
var SRC_WORDS = { vendor_default: '🏷 this vendor’s bills are always this way', read_from_bill: '🤖 read from the bill', vendor_history: '🧠 from this vendor’s past bills', release_number: '🤖 release # on the bill → outbound', validator: '✓ set at validation', manual: '✍ set by hand' };

// NT sections (Codex 3 Dec 18:42): open/closed state keyed by category / vendor keys — a null-prototype dictionary, so a key like
// "__proto__" or "constructor" is an ordinary entry that can be opened and closed
function nullDict() { return Object.create(null); }
function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
var TODAY = todayET(); // the Hub's day (New York): with the UTC day a bill due today was already late from 7 PM

export default function BillsTab(props) {
  var userProfile = props.userProfile;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
// v55.83-SA (Max, Nov 12 07:27: "Why are people not seeing bills when they have permission") — owner / admin = every switch
  // (the permissions box says "always (admin)" and the server already agrees); the screen gates now say the same.
  var bossB = isSuperAdmin; /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  var canView = bossB || modulePerms['bills.view'] === true || modulePerms['bills.manage'] === true;
  var canManage = bossB || modulePerms['bills.manage'] === true;
  var canWeightCheck = canView && (bossB || modulePerms['bills.weight_check.view'] === true); // v55.83-XB (the server checks again)
  var wcWire = props.warehousePreset || null; // v55.83-ZL: { wire_id, seq, n } from a wire's "Check these bills against the warehouse"
  var toast = props.toast || { success: function () {}, error: function () {} };
  const [checkingRelease, setCheckingRelease] = useState(null);
  const [releaseSuggestion, setReleaseSuggestion] = useState(null);

  var s1 = useState(null); var data = s1[0]; var setData = s1[1];
  var sE = useState(''); var loadErr = sE[0]; var setLoadErr = sE[1]; // v55.83-SA — why the list did not load, ON the screen (a toast is missed; an empty list looks like "no bills")
  var s2 = useState(false); var busy = s2[0]; var setBusy = s2[1];
  var sWq = useState(null); var wireQuick = sWq[0]; var setWireQuick = sWq[1]; // v55.83-SU
  var sPk = useState(null); var peekBill = sPk[0]; var setPeekBill = sPk[1]; // v55.83-WT — a bill opened from the statement check (bill facts)
  var s3 = useState(null); var editing = s3[0]; var setEditing = s3[1]; // bill draft or null
  var s4 = useState(null); var paying = s4[0]; var setPaying = s4[1];   // {bill, amount, paid_date, bank_transaction_id}
  var s5 = useState('open'); var filter = s5[0]; var setFilter = s5[1];
  var s6 = useState([]); var outTxns = s6[0]; var setOutTxns = s6[1];
  var s7 = useState(null); var expanded = s7[0]; var setExpanded = s7[1];
  var s8 = useState(null); var importFile = s8[0]; var setImportFile = s8[1]; // {file, base64, media_type}
  var s9 = useState(false); var reading = s9[0]; var setReading = s9[1];
  var s10 = useState([]); var importNotes = s10[0]; var setImportNotes = s10[1];
  var sVM = useState(null); var importPages = sVM[0]; var setImportPages = sVM[1]; // v55.83-VV — { pages (server answer), count, pick: { pageNo: true }, review }
  var s11 = useState(null); var validating = s11[0]; var setValidating = s11[1]; // {bill, checks, notes}
  var s12 = useState(null); var disputing = s12[0]; var setDisputing = s12[1];   // {bill, reason, follow_up_date}
  var s13 = useState(null); var dueThru = s13[0]; var setDueThru = s13[1];       // result of due_through
  var s14 = useState(''); var thruDate = s14[0]; var setThruDate = s14[1];
  var s15 = useState(null); var cats = s15[0]; var setCats = s15[1];           // v55.83-PJ — shared category list (null = not loaded, free text fallback)
  var s16 = useState(''); var newCatB = s16[0]; var setNewCatB = s16[1];       // v55.83-PJ — inline add-category
  var s17 = useState(false); var addingCat = s17[0]; var setAddingCat = s17[1];
  // v55.83-RQ (Max 21:18: "with bills we can sort them by the types and the direction") + the rules / reports panels
  var s18 = useState(''); var typeF = s18[0]; var setTypeF = s18[1];
  var s19 = useState(''); var dirF = s19[0]; var setDirF = s19[1];
  var s20 = useState('due'); var sortBy = s20[0]; var setSortBy = s20[1];
  // v55.83-VU (Max, Nov 20: "group under every different vendor ... drill down ... filter, search ... sort by the invoice date, by the invoice number")
  var sVd = useState('asc'); var sortDir = sVd[0]; var setSortDir = sVd[1];
  var sVq = useState(''); var billQ = sVq[0]; var setBillQ = sVq[1];
  var sVg = useState('grouped'); var listView = sVg[0]; var setListView = sVg[1]; // 'grouped' = one row per vendor, opened to its bills · 'all' = every bill in one list
  var [closedStatusGroups, setClosedStatusGroups] = useState({});
  var sVo = useState({}); var openVendors = sVo[0]; var setOpenVendors = sVo[1];
  // 3 Dec (Max: "separate section for the next trade ... groupings under category ... then ... grouped by the individual types") —
  // which of the two sections are closed, and which NexTrade categories / vendor sub-groups are open
  var sSc = useState(nullDict); var shutSec = sSc[0]; var setShutSec = sSc[1];
  var sNo = useState(nullDict); var openNt = sNo[0]; var setOpenNt = sNo[1];
  // Max 10 Dec: "need to be able to sort by validated and not validated" — the sort was there, but inside closed vendor groups nothing seemed to move.
  // Sorting by Validation (or payment Status) now splits the list into those sections: ▾ Unvalidated · n / ▾ Validated · n (▼ again = Validated first).
  function statusSortView(k) { if ((k === 'validation' || k === 'payment') && listView !== 'all' && listView !== k) { setListView(k); } }
  function sortOn(k) { statusSortView(k); if (sortBy === k) { setSortDir(sortDir === 'asc' ? 'desc' : 'asc'); } else { setSortBy(k); setSortDir(k === 'amount' || k === 'open' ? 'desc' : 'asc'); } }
  var s21 = useState(null); var panel = s21[0]; var setPanel = s21[1]; // 'rules' | 'reports'
  useEffect(function () { if (wcWire && wcWire.wire_id && canWeightCheck) { setPanel('weightcheck'); } }, [wcWire && wcWire.n]); // eslint-disable-line react-hooks/exhaustive-deps -- v55.83-ZL: opened from a wire
  var s21b = useState(null); var rulePrefill = s21b[0]; var setRulePrefill = s21b[1]; // v55.83-ZP — { vendor_match, amount_exact, category, name, n }
  var s22 = useState(''); var priceF = s22[0]; var setPriceF = s22[1];
  var s22v = useState(''); var valF = s22v[0]; var setValF = s22v[1]; // v55.83-UB: validated / not validated
  // v55.83-RU (Max, Nov 9 21:48: "please save entries when we validate even if we have not yet fully validated. such as just
  // entering the type or the direction") — every entry in the validation panel is saved as it is made
  var s23 = useState(''); var vSaved = s23[0]; var setVSaved = s23[1];
  var s24 = useState(null); var pricePreview = s24[0]; var setPricePreview = s24[1];
  // v55.83-SV — possible duplicates: the block shown when a save is refused, the 'these are different bills' box, and the override switch
  var sDb = useState(null); var dupBlock = sDb[0]; var setDupBlock = sDb[1]; // { sig, reasons }
  var sDa = useState(null); var dupAsk = sDa[0]; var setDupAsk = sDa[1];     // { id, reason }
  var forceDup = useRef(false);
  var s26 = useState(null); var history = s26[0]; var setHistory = s26[1]; // v55.83-TH — {bill, rows, err} plain-words history of one bill
  var s25 = useState(null); var rowAsk = s25[0]; var setRowAsk = s25[1]; // RV — void bill / void payment / resolve dispute, asked under the row (no browser pop-ups)
  function closePanels() { if (vRef.current && vTimer.current) { flushV(); } vRef.current = null; setValidating(null); setPaying(null); setHistory(null); setDisputing(null); setRowAsk(null); setEditing(function (e) { return e && e.id ? null : e; }); } // RU — the price check of a bill being imported, before Save
  var vRef = useRef(null); var vTimer = useRef(null);
  function flushV() {
    if (vTimer.current) { clearTimeout(vTimer.current); vTimer.current = null; }
    var v = vRef.current; if (!v) { return Promise.resolve(null); }
    setVSaved('Saving…');
    return api({ action: 'save_validation_progress', id: v.bill.id, bill_type: v.btype || null, shipment_direction: v.dir || null,
      draft: { checks: v.checks || {}, notes: v.notes || '', price_resolution: v.price_resolution || '', price_notes: v.price_notes || {}, issue_decisions: v.issue_decisions || {}, warehouse_reference: v.warehouse_reference || '', extra_answer: v.extra_answer || null } }).then(function (j) {
      if (j && j.ok) {
        var d = new Date(); setVSaved('✓ Saved ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + (j.warning ? ' — ' + j.warning : ''));
        if (j.price_check && vRef.current?.bill.id === v.bill.id && vRef.current.btype === v.btype && vRef.current.dir === v.dir) applyValidationPriceCheck(v.bill.id, j);
      }
      else { setVSaved('⛔ Not saved: ' + ((j && j.error) || 'error')); }
      return j;
    });
  }
  // patch the panel; typing waits ~0.7 s, a click (type, direction, a check box) saves at once
  function setV(patch, now) {
    var n = Object.assign({}, validating, patch, { err: '' });
    setValidating(n); vRef.current = n;
    if (vTimer.current) { clearTimeout(vTimer.current); }
    if (now) { flushV(); } else { vTimer.current = setTimeout(flushV, 700); }
  }
  function closeV() { var had = !!vTimer.current; (had ? flushV() : Promise.resolve()).then(function () { vRef.current = null; setValidating(null); setVSaved(''); load(); }); }
  var s18b = useState('14'); var scanDays = s18b[0]; var setScanDays = s18b[1]; // v55.83-QK — how far back the mailbox scan looks
  var s19v = useState(''); var thruVendor = s19v[0]; var setThruVendor = s19v[1]; // v55.83-QR — '' = all vendors
  var s20p = useState([{ name: 'RTM Capital', kind: 'service_provider' }, { name: 'NextTrade Industries', kind: 'affiliate' }]); var parties = s20p[0]; var setParties = s20p[1]; // v55.83-QY
  var [importOpen, setImportOpen] = useState(false);
  // Max 7 Dec: "I should also be able to expand the page to see the bills" — the whole list on the page, no inner scroll box. Kept per browser.
  var [fullList, setFullList] = useState(false);
  useEffect(function () { try { if (window.localStorage.getItem('hub_bills_full_list') === '1') { setFullList(true); } } catch (eFl) {} }, []);
  function toggleFullList() { var next = !fullList; setFullList(next); try { window.localStorage.setItem('hub_bills_full_list', next ? '1' : '0'); } catch (eFl2) {} }
  // Max 10 Dec: "the find is NOT working ... i should be able to click on a search button" — 🔍 Search (or Enter) jumps to the results.
  // "i need to be able to maximize screen as well" — ⛶ Full screen fills the window with the Bills screen; Esc or the button leaves it.
  function runBillSearch() { var q0 = String(billQ || '').trim(); if (q0 !== billQ) { setBillQ(q0); } setTimeout(function () { var el = document.getElementById('nt-bills-results'); if (el && el.scrollIntoView) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 60); }
  var [maxed, setMaxed] = useState(false);
  useEffect(function () { if (!maxed) { return undefined; } function onKeyMax(e) { if (e.key === 'Escape') { setMaxed(false); } } window.addEventListener('keydown', onKeyMax); return function () { window.removeEventListener('keydown', onKeyMax); }; }, [maxed]);
  // Max 24 Dec ("This part, more than anything, needs to be cleaned up"): the strips above the list are one row of boxes; each opens below, one at a time
  var [box, setBox] = useState(''); // '' | tools | mailbox | owe | funds | review | extra
  var [filtersOpen, setFiltersOpen] = useState(false);
  var [held, setHeld] = useState({ data: null, err: '' }); // what the Advances panel read, for the box "Advances and funds"
  // "Pay ▸" on a NexTrade bill and the P&L funds box open the advances / funds panels from elsewhere: their box opens by itself, then the page goes there
  useEffect(function () {
    function showIn(id) { setBox('funds'); setTimeout(function () { var el = document.getElementById(id); if (el && el.scrollIntoView) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, 60); }
    function onAdvance() { showIn('nt-advances'); }
    function onFunds() { showIn('nt-funds-held'); }
    window.addEventListener('hub-pay-party', onAdvance); window.addEventListener(NEXTRADE_PAY_OPENING_EVENT, onFunds);
    if (props.fundsTarget && props.fundsTarget.n) { onFunds(); }
    return function () { window.removeEventListener('hub-pay-party', onAdvance); window.removeEventListener(NEXTRADE_PAY_OPENING_EVENT, onFunds); };
  }, [props.fundsTarget && props.fundsTarget.n]); // eslint-disable-line react-hooks/exhaustive-deps
  var importPanelId = useId();
  var importButtonRef = useRef(null);

  function api(payload) {
    return hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id, work_feed: props.workFeed }, payload)) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ') — try again.' }; }); }) // v55.83-RO
      .then(function (j) {
        if (j.ok && ['save_bill', 'validate_bill', 'reopen_validation', 'attach_bill_file', 'dispute_bill', 'resolve_dispute'].includes(payload.action)) {
          notifyKtcExpensesChanged(payload.bill_date, payload.id || payload.bill?.id);
        } else if (j.ok && ['save_bill_lines', 'save_validation_progress', 'void_bill', 'delete_bill', 'pay_bills_from_bank', 'void_payment'].includes(payload.action)) {
          notifyKtcExpensesChanged(payload.bill_date);
        }
        return j;
      })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  var sRd = useState(0); var listReading = sRd[0] > 0; var setListReading = sRd[1]; // the LIST is being read (`reading` = a document or the mailbox; busy ends with whatever was saved)
  function load() {
    setBusy(true); setListReading(function (n) { return n + 1; });
    api({ action: 'list' }).then(function (j) {
      if (j && j.ok) { setData(j); setLoadErr(''); } else { setLoadErr((j && j.error) || 'Could not load bills.'); toast.error((j && j.error) || 'Could not load bills.'); }
    }).finally(function () { setBusy(false); setListReading(function (n) { return n - 1; }); });
  }
  // v55.83-XL (Max, Nov 23) + AKE (Max 25 Dec: "it just takes me to the generic billing page..instead of the exact bill") — a bill pressed anywhere
  // in the Hub: ONLY that bill is on the screen, open, with its buttons; nothing of the list around it until "Show all bills". When it still needs
  // validating and this person may validate, its checks are open too. Only what is SHOWN changes. Filters, search and groups play no part in it.
  var xlDone = useRef(0);
  var sXl = useState(props.openBillTarget && props.openBillTarget.id ? props.openBillTarget : null); var oneBill = sXl[0]; var setOneBill = sXl[1]; // { id, bill_number, title, note } | null = the whole list
  var oneRow = oneBill ? ((data && data.bills) || []).filter(function (x) { return x.id === oneBill.id; })[0] || null : null;
  var xlN = props.openBillTarget ? props.openBillTarget.n : 0;
  // Another bill was pressed: that bill alone, without a tool, box or full screen left open from before. A jump from here to Wires and back brings
  // the same number again: what was on the screen stays (this bill, its copy, or the list after "Show all bills").
  var xlSeen = useRef(xlN);
  useEffect(function () { if (!xlN || xlN === xlSeen.current) { return; } xlSeen.current = xlN; setPanel(null); setBox(''); setMaxed(false); setOneBill(props.openBillTarget); }, [xlN]); // eslint-disable-line react-hooks/exhaustive-deps
  var askSeen = useRef(props.wholeListAsk); // "Bills" chosen in the menu, or a jump to Bills that is not about one bill
  useEffect(function () { if (props.wholeListAsk === askSeen.current) { return; } askSeen.current = props.wholeListAsk; setOneBill(null); }, [props.wholeListAsk]);
  useEffect(function () {
    var t = props.openBillTarget;
    if (!t || !oneRow || oneRow.id !== t.id || xlDone.current === t.n) { return; }
    xlDone.current = t.n;
    var b = oneRow;
    closePanels(); setExpanded(b.id);
    var needsV = (t.section === 'bill_validate' || t.section === 'bill_flags') && canManage && b.record_status === 'active' && b.validation_status !== 'validated';
    if (needsV) { openValidationFor(b); }
    showRow(b.id);
  }, [xlN, oneRow]); // eslint-disable-line react-hooks/exhaustive-deps
  function showRow(id) { setTimeout(function () { var el = document.getElementById('bill-row-' + id); if (el) { el.scrollIntoView({ block: 'nearest' }); } }, 150); } // moves the page only when the bill is outside the window
  useEffect(function () { if (canView) { load(); loadCats(); api({ action: 'paid_through_parties' }).then(function (jp) { if (jp && jp.ok && (jp.parties || []).length) { setParties(jp.parties); } }).catch(function () {}); } }, []); // eslint-disable-line
  var wasActive = useRef(props.active);
  useEffect(function () {
    if (wasActive.current === false && props.active && canView) { load(); }
    wasActive.current = props.active;
  }, [props.active, canView]); // eslint-disable-line react-hooks/exhaustive-deps
  function loadCats() {
    // v55.83-PJ (Max): "categories for bills should be a dropdown to select
    // with an ability to add a category". Shared list with expenses. Fail-soft:
    // if the PI SQL hasn't run, the old free-text box keeps working.
    supabase.from('expense_categories').select('key, label, active, sort').eq('active', true).order('sort')
      .then(function (r) { if (!r.error && r.data && r.data.length) { setCats(r.data); } })
      .catch(function () {});
  }
  function addCatB() {
    var label = newCatB.trim();
    if (label.length < 2) { return; }
    setBusy(true);
    hubFetch('/api/accounting/expense-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_category', payload: { label: label }, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) {
          toast.success('Category "' + label + '" added.'); setNewCatB(''); setAddingCat(false); loadCats();
          if (j.category && j.category.key) { setEditing(function (ed) { return ed ? Object.assign({}, ed, { category: j.category.key, category_rule_id: null }) : ed; }); }
        } else { toast.error((j && j.error) || 'Could not add the category.'); }
      }).finally(function () { setBusy(false); });
  }

  // settled OUT bank transactions of the US business, newest first, for the pay picker
  function loadOutTxns() {
    supabase.from('bank_transactions')
      .select('id, date, posted_date, amount_abs, name, merchant_name, pending, direction, wave_business_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('direction', 'out')
      .order('date', { ascending: false }).limit(200)
      .then(function (r) { setOutTxns((r.data || []).filter(function (t) { return t.pending !== true; })); });
  }

  // v55.83-PC — import a bill: the AI reads it, the form gets pre-filled,
  // MAX confirms. Unreadable fields stay blank — never guessed.
  // v55.83-QG (Max 12:19: "can we import multiple documents at the same
  // time... check for duplicates or previously paid.. still have a human
  // validation column"). ONE file keeps the check-every-field editor flow;
  // SEVERAL files run the queue: each becomes a PENDING-VALIDATION bill
  // (document attached, vendor memory fills the category, exact duplicates
  // skipped and said, same-amount look-alikes created with a loud ⚠ naming
  // the suspect and whether it is already PAID). Humans validate, always.
  // v55.83-QJ (Max 12:42/12:47: "baby steps to set up email... ktcus.com
  // lives on hostinger") — a Scan-now button so the mailbox setup can be
  // TESTED immediately instead of waiting for the hourly run.
  // v55.83-QL (Max 13:19): 🩺 investigates layer by layer — settings,
  // sign-in, inbox, keywords, what the scanner actually SEES — so "is it
  // working?" always gets a named answer.
  function diagnoseMailbox() {
    setReading(true); setImportNotes(['🩺 Testing the mailbox connection, step by step…']);
    hubFetch('/api/accounting/bills/email-scan', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userProfile && userProfile.id, diagnose: true, days: Number(scanDays) }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.diagnose) { setImportNotes(j.steps || []); toast[j.working ? 'success' : 'error'](j.working ? 'Connection WORKS — see the step-by-step report.' : 'Found the problem — see the step-by-step report.'); }
        else { setImportNotes([(j && j.error) || 'Test failed.']); toast.error((j && j.error) || 'Test failed.'); }
      })
      .catch(function (e3) { toast.error((e3 && e3.message) || 'Test failed.'); })
      .finally(function () { setReading(false); });
  }
  function scanMailbox() {
    setReading(true); setImportNotes(['📧 Scanning the bills mailbox (last ' + scanDays + ' days)…']);
    hubFetch('/api/accounting/bills/email-scan', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userProfile && userProfile.id, days: Number(scanDays) }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) {
          var lines = ['📧 ' + j.mailbox + ' — keywords: ' + (j.keywords || []).join(', '),
            '— ' + j.matched_messages + ' matching email(s) in the last ' + (j.days || scanDays) + ' days · ' + j.new_messages_processed + ' new · ' + j.bills_created + ' bill(s) created as PENDING VALIDATION'];
          (j.bills || []).forEach(function (b0) { lines.push('✅ ' + (b0.vendor || '(unread vendor)') + (b0.amount ? ' — $' + Number(b0.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '') + (b0.warned ? ' · ⚠ possible duplicate — check the note' : '') + (b0.price_check === 'flagged' ? ' · ⚠ PRICE CHECK FLAGGED' : '')); (b0.price_flags || []).forEach(function (ft) { lines.push('      ⚠ ' + ft); }); });
          (j.skipped || []).forEach(function (s0) { lines.push('⏭ ' + s0.file + ' — ' + s0.reason); });
          if (Number(j.remaining_new) > 0) { lines.push('⏳ ' + j.remaining_new + ' more matching email(s) not yet read — click 📧 Scan again to continue (it reads up to 8 new emails per pass, so a 3-month backlog takes a few clicks; the hourly auto-run keeps chipping away too).'); }
          setImportNotes(lines);
          toast.success(j.bills_created + ' bill(s) from the mailbox — the scanner runs hourly on its own.');
          if (j.bills_created > 0) { load(); }
        } else {
          setImportNotes([(j && j.error) || 'Scan failed.']);
          toast.error((j && j.error) || 'Scan failed.');
        }
      })
      .catch(function (e2) { toast.error((e2 && e2.message) || 'Scan failed.'); })
      .finally(function () { setReading(false); });
  }
  function onPickFiles(e) {
    importFiles(e.target.files);
    e.target.value = '';
  }
  function importFiles(files) {
    if (!canManage || busy || reading) { return; }
    var list = Array.from(files || []).slice(0, 20);
    if (!list.length) { return; }
    var badT = list.filter(function (f9) { return ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'].indexOf(f9.type) < 0; });
    if (badT.length === list.length) { toast.error('Those files are not photos or PDFs (' + badT.map(function (f8) { return f8.name + ': ' + (f8.type || 'unknown type'); }).join(', ') + ').'); setImportNotes(['✗ Not a JPG/PNG/PDF: ' + badT.map(function (f7) { return f7.name; }).join(', ')]); return; }
    if (list.length === 1) { onPickFile(list[0]); return; }
    var okT = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'image/gif': 1, 'application/pdf': 1 };
    var good = list.filter(function (f0) { return okT[f0.type] && f0.size <= 10 * 1024 * 1024; });
    if (!good.length) { toast.error('Use JPG, PNG, WebP, GIF, or PDF files up to 10 MB each.'); setImportNotes(['✗ No selected bill files meet the file type and size limits.']); return; }
    setImportOpen(false); setReading(true); setImportNotes(['⏳ Importing ' + good.length + ' document(s)…']);
    var notesQ = []; var madeQ = 0;
    var chainQ = Promise.resolve(true);
    good.forEach(function (f1, qi) {
      chainQ = chainQ.then(function () {
        return new Promise(function (res) {
          var rq = new FileReader();
          rq.onerror = rq.onabort = function () {
            notesQ.push('✗ ' + f1.name + ' could not be read from your device.');
            res(true);
          };
          rq.onload = function () {
            var b64q = String(rq.result).split(',')[1] || '';
            // v55.83-VV — the real page count goes along (best effort) so the reader's page list can be compared with it
            (f1.type === 'application/pdf' ? pdfPageCountFromBase64(b64q) : Promise.resolve(null)).then(function (nq) { return api({ action: 'ingest_bill_file', filename: f1.name, media_type: f1.type, file_base64: b64q, page_count: nq || undefined }); }).then(function (jq) {
              if (jq && jq.created) {
                madeQ++;
                if (jq.pages && jq.pages.words) { notesQ.push('   ' + f1.name + ' — ' + jq.pages.words); }
                notesQ.push('✅ ' + (jq.vendor || f1.name) + (jq.amount ? ' — $' + Number(jq.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '') + ' → PENDING VALIDATION' + (jq.duplicate_warning ? ' · ' + jq.duplicate_warning : '') + ((jq.reader_flags || []).length ? ' · reader flags: ' + jq.reader_flags.length : '') + (jq.lines_read ? ' · ' + jq.lines_read + ' line(s) read' : ' · no lines read') +
                  (jq.price_check === 'flagged' ? ' · ⚠ PRICE CHECK FLAGGED' : jq.price_check === 'ok' ? ' · ✅ prices match the rules' : jq.price_check === 'no_rules' ? ' · no price rule applies yet' : ''));
                (jq.price_flags || []).forEach(function (ft) { notesQ.push('      ⚠ ' + ft); });
              } else if (jq && jq.skipped) {
                notesQ.push((jq.pages_need_review ? '🚩 ' : '⏭ ') + f1.name + ' — ' + (jq.pages_need_review ? '' : 'skipped: ') + (jq.reason || '')); 
              } else {
                notesQ.push('✗ ' + f1.name + ' — ' + ((jq && jq.error) || 'failed'));
              }
              setImportNotes(['⏳ ' + (qi + 1) + ' of ' + good.length + ' processed…'].concat(notesQ));
              res(true);
            }).catch(function () { notesQ.push('✗ ' + f1.name + ' — network error'); res(true); });
          };
          rq.readAsDataURL(f1);
        });
      });
    });
    chainQ.then(function () {
      setImportNotes(notesQ.concat(['— ' + madeQ + ' bill(s) created as PENDING VALIDATION. Open each, run the three checks, and validate.']));
      toast.success(madeQ + ' of ' + good.length + ' document(s) imported — every one awaits YOUR validation.');
      load();
    }).finally(function () { setReading(false); });
  }
  function onPickFile(f) {
    if (!f) { return; }
    var okTypes = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'image/gif': 1, 'application/pdf': 1 };
    if (!okTypes[f.type]) { toast.error('Use a JPG/PNG photo or a PDF.'); return; }
    if (f.size > 10 * 1024 * 1024) { toast.error('Keep the file at 10 MB or less.'); setImportNotes(['✗ ' + f.name + ' is larger than 10 MB.']); return; }
    setImportOpen(false);
    setReading(true);
    setImportPages(null);
    setImportNotes(['📄 Opening "' + f.name + '"…']);
    var rd = new FileReader();
    rd.onerror = rd.onabort = function () {
      var message = 'Could not read "' + f.name + '" from your device. Choose the file again.';
      setImportNotes(['✗ ' + message]);
      toast.error(message);
      setReading(false);
    };
    rd.onload = function () {
      var b64 = String(rd.result).split(',')[1] || '';
      setImportNotes(['📄 Reading "' + f.name + '" (' + Math.round(f.size / 1024) + ' KB) — the AI is extracting vendor, number, dates and amount…']);
      // v55.83-VV — count the PDF's pages here first (best effort), then read
      (f.type === 'application/pdf' ? pdfPageCountFromBase64(b64) : Promise.resolve(null)).then(function (n) { readImported(f, b64, n, null); });
    };
    rd.readAsDataURL(f);
  }
  // v55.83-VV — "Use these pages instead": the same file is read again, taking the bill from the ticked pages only
  function rereadPages() {
    if (!importFile || !importPages) { return; }
    var want = pickedPages(importPages);
    if (!want.length) { toast.error('Tick at least one page.'); return; }
    setReading(true);
    readImported(importFile.file, importFile.base64, importFile.page_count || importPages.count || null, want);
  }
  function readImported(f, b64, pageCount, forcedPages) {
    {
      var guard = new Promise(function (res, rej) { setTimeout(function () { rej(new Error('no answer after 75 seconds')); }, 75000); });
      Promise.race([api({ action: 'extract_bill', file_base64: b64, media_type: f.type, page_count: pageCount || undefined, pages: forcedPages || undefined }), guard]).then(function (j) {
        if (j && j.ok && j.draft) {
          setImportFile({ file: f, base64: b64, media_type: f.type, page_count: pageCount || null });
          var pgSt = importPagesState(j, pageCount); // confirmed always starts false: every new file and every re-read asks for the tick again
          setImportPages(pgSt);
          var notes2 = problemsBesidesPages(j, pgSt); // the page sentence has its own box
          if (!j.draft.category && j.suggested_category) { notes2.push(j.suggested_category_rule ? '🏷 Category pre-filled by a bill category rule — change it if wrong.' : '🧠 Category pre-filled from what you picked for this vendor before — change it if wrong.'); }
          if (!j.draft.category && j.suggested_category_conflict) { notes2.push('🏷 No category pre-filled: ' + j.suggested_category_conflict + ' — pick it by hand.'); } // v55.83-WX
          var srt = j.sorted || {};
          notes2.push(srt.bill_type ? 'Type: ' + BILL_TYPE_LABEL[srt.bill_type] + ' (' + SRC_WORDS[srt.bill_type_source] + ').' : 'Type: could not tell from the bill — left blank, it is picked at validation.');
          notes2.push(srt.shipment_direction && srt.direction_source === 'vendor_default' ? 'Direction: ' + BILL_DIRECTION_LABEL[srt.shipment_direction] + ' (the usual one for this vendor).' : srt.shipment_direction ? 'Direction: Outbound ➡ (release ' + srt.release_number + ' is on the bill).' : srt.release_number ? 'Direction: ' + srt.release_number + ' is not a sale release (100x-…) — left blank, it is marked at validation.' : 'Direction: no release # on the bill — left blank, it is marked at validation.');
          setImportNotes(notes2);
          setEditing({
            vendor_name: j.draft.vendor_name || '', bill_number: j.draft.bill_number || '',
            bill_date: j.draft.bill_date || TODAY, due_date: j.draft.due_date || '',
            service_date: j.draft.service_date || undefined,
            total_amount: j.draft.total_amount || '', category: j.draft.category || j.suggested_category || '',
            category_rule_id: !j.draft.category && j.suggested_category_rule ? j.suggested_category_rule.id : null, // v55.83-WX — kept as "set by rule" only if the same rule still gives it
            notes: notesWithReleaseSource(j.draft.notes, j.pages), _imported: true, // VV — where the release came from stays on the bill
            // v55.83-RP — type + release + reference + direction from the import (blank when the bill does not make it clear)
            bill_type: (j.sorted && j.sorted.bill_type) || '', bill_type_source: (j.sorted && j.sorted.bill_type_source) || null,
            release_number: (j.sorted && j.sorted.release_number) || '', other_reference: (j.sorted && j.sorted.other_reference) || '',
            shipment_direction: (j.sorted && j.sorted.shipment_direction) || null, direction_source: (j.sorted && j.sorted.direction_source) || null,
            lines: Array.isArray(j.draft.lines) ? j.draft.lines : [], // v55.83-RQ — saved with the bill; the price check runs then
          });
          setPricePreview(j.price_preview || null);
          if (j.price_preview && j.price_preview.status === 'flagged') { toast.error('⚠ The price check found ' + j.price_preview.flags.length + ' problem(s) on this bill — see the red box.'); }
          else { toast.success('Bill read — check every field, then Save.'); }
          setTimeout(function () { try { var ed = document.getElementById('nt-bill-editor'); if (ed) { ed.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } catch (eS) {} }, 60);
        } else { toast.error((j && j.error) || 'Could not read the bill — enter it manually.'); setImportNotes(['✗ ' + ((j && j.error) || 'Could not read the bill — enter it manually.')]); }
      }).catch(function (eR9) { // v55.83-QO — a killed/timed-out request is SAID, never silent
        toast.error('The reader took too long or the connection dropped (' + ((eR9 && eR9.message) || 'network') + ') — try again. If it keeps happening, send just the invoice page (page 1) instead of the merged PDF.');
        setImportNotes(['✗ Read failed — the request timed out or dropped. Try again (the fix in this build raises the server time limit), or import just page 1.']);
      }).finally(function () { setReading(false); });
    }
  }
  // v55.83-VV — which pages the bill was taken from, which were left out, and a way to pick other pages
  var pagesBox = (editing && editing._imported && importPages && importPages.pages) ? <BillPagesBox state={importPages} reading={reading} onReread={rereadPages}
    onPick={function (pn, on) { var np = Object.assign({}, importPages.pick); np[pn] = on; setImportPages(Object.assign({}, importPages, { pick: np })); }}
    onConfirm={function (on) { setImportPages(Object.assign({}, importPages, { confirmed: on })); }} /> : null;

  // v55.83-AJH — a bill above its estimate is validated only with "Who paid the extra?" (the lowered amount counts, when the vendor agreed to one).
  // Its hook stays above the return below: the switches are read again while the screen is open, and the number of hooks may never change.
  const vLowered = validating && validating.agreed && String(validating.agreed.amount || '').trim() ? Number(String(validating.agreed.amount).replace(/[$,]/g, '')) : null;
  const vExtra = validating ? billExtra({ ...validating.bill, bill_type: validating.btype, shipment_direction: validating.dir, total_amount: vLowered > 0 ? vLowered : validating.bill.total_amount }) : null;
  const vExtraQ = useExtraContext(api, validating ? validating.bill.id : null, !!vExtra);

  if (!canView) {
    return <div className="nt-paper rounded-xl border border-slate-200 p-4 text-sm" style={{ background: '#ffffff', color: '#334155' }}>
      {oneBill && <p className="font-bold mb-1" style={{ color: '#991b1b' }}>{noBillsAccess(oneBill)}</p>}
      Bills need the <b>Bills: View</b> permission — ask an admin to grant it in Settings → 🏦 Banking & Accounting Access.</div>;
  }

  var catLabelOf = {}; (cats || []).forEach(function (c) { catLabelOf[c.key] = c.label; }); // v55.83-PJ
  var bills = (data && data.bills) || [];
  // v55.83-AEF — only an issue a note cannot clear (duplicate / conflicting release, no release at all) stops validation outright
  const vIssueFlags = ((validating?.flags && validating.flags.length ? validating.flags : null) || validating?.bill.price_check?.flags || []); // AET — an empty list never hides the stored issues
  const vIssueOpen = !!validating && vIssueFlags.length > 0 && (validating.bill.price_check_status === 'flagged' || !!validating.flags) && (!validating.bill.price_resolved_note || vIssueFlags.some(flag => flag.blocking));
  // v55.83-AEL — with issues open, each issue is answered right under it (✓ Validated / ✗ Disputed + why); those answers replace the
  // separate "HOW did you verify it" and price-resolution boxes. A bill with no open issue keeps the HOW box.
  const vIssueMissing = vIssueOpen ? missingIssueDecisions(vIssueFlags, validating.issue_decisions || {}) : [];
  function vStillNeeded(ck0) {
    if (!validating) { return []; }
    var out = [];
    if (!validating.btype) { out.push('pick the TYPE of bill'); }
    if (!validating.dir) { out.push('mark what it is for: Inbound, Outbound or Operational'); }
    if (!(ck0.matches_records && ck0.goods_received && ck0.charges_accurate)) { out.push('tick all three checks'); }
    if (!vIssueOpen && String(validating.notes || '').trim().length < 10) { out.push('write HOW you verified it (10+ characters)'); }
    vIssueMissing.forEach(function (m) { out.push('Issue “' + String(m.title).substring(0, 140) + '” — ' + m.why); });
    agreedMissing(validating.agreed, validating.bill && validating.bill.total_amount).forEach(function (m) { out.push(m); });
    var xNeed = extraStillNeeded(vExtra, vExtraQ.context, validating.extra_answer); if (xNeed) { out.push(xNeed); }
    return out;
  }
  var reviewHits = null; if (String(billQ || '').trim() !== '') { reviewHits = {}; searchBills(bills, billQ, catLabelOf).forEach(function (rb) { reviewHits[rb.id] = true; }); } // Max 10 Dec: the search filters "Shipping bills to review" too
  const shippingReviewBills = canView ? bills.filter(bill => (!reviewHits || reviewHits[bill.id] === true) && bill.record_status === 'active' && bill.validation_status !== 'validated' && !bill.price_resolved_at && bill.price_check?.flags?.some(flag => flag.code?.startsWith('shipment_') && !flag.code.startsWith('shipment_inbound_')))
    .sort((a, b) => String(b.bill_date || b.created_at || '').localeCompare(String(a.bill_date || a.created_at || ''))) : [];
  var pfLike = partnerFeeLookalikes(bills); // v55.83-ZP — bill id → the partner-fee bill (same vendor, same total) it looks like
  var payments = (data && data.payments) || [];
  var totals = (data && data.totals) || { open: 0, overdue: 0, open_count: 0 };
  var dupN = bills.filter(function (b) { return b.record_status === 'active' && !!b.dup_flag; }).length; // v55.83-SV
  var dupBlockBox = (dupBlock && editing && dupBlock.sig === dupSig(editing)) ? <div className="rounded-lg px-3 py-2 mb-2" style={{ flexBasis: '100%', width: '100%', background: '#e9d5ff', color: '#3b0764', border: '2px solid #7e22ce' }}>
    <div className="text-[12px] font-extrabold">⚠ NOT SAVED — this looks like a bill that is already in the Hub</div>
    {dupBlock.reasons.map(function (r, i) { return <div key={i} className="text-[11px]">{'• ' + r}</div>; })}
    <div className="text-[11px] mt-1">If it really is a different bill, save it anyway. Your name is recorded against that decision.</div>
    <button onClick={saveBillAnyway} disabled={busy} className="mt-1 px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#6b21a8', color: '#ffffff' }}>Save anyway — it is a different bill</button>
  </div> : null;
  var shown = bills.filter(function (b) {
    if (String(billQ || '').trim() !== '') { return true; } // Max 10 Dec ("the find is NOT working"): a search looks in EVERY tab — Open, Paid, Disputed, Void
    if (filter === 'open') { return b.record_status === 'active' && b.disputed !== true && b.open > 0.005; }
    if (filter === 'paid') { return b.record_status === 'active' && b.open <= 0.005; }
    if (filter === 'disputed') { return b.disputed === true && b.record_status === 'active'; }
    if (filter === 'duplicates') { return b.record_status === 'active' && !!b.dup_flag; }
    if (filter === 'void') { return b.record_status === 'void'; }
    return true;
  }).filter(function (b) {
    if (typeF && (typeF === 'none' ? !!b.bill_type : b.bill_type !== typeF)) { return false; }
    if (dirF && (dirF === 'none' ? !!billShipmentDirection(b) : billShipmentDirection(b) !== dirF)) { return false; }
    if (priceF && (b.price_check_status || 'not_checked') !== priceF) { return false; }
    if (valF && (valF === 'validated' ? b.validation_status !== 'validated' : b.validation_status === 'validated')) { return false; }
    return true;
  });
  // v55.83-VU — search, then sort (one tested place: src/lib/bill-groups.js), then group by vendor
  shown = sortBills(searchBills(shown, billQ, catLabelOf), sortBy, sortDir);
  // 3 Dec (Max: "I need the next trade bills to be separated from all the other bills ... you'll have the KTC, and then there'll be a separate
  // section for the next trade") — once the Hub has any NexTrade bill (server mark nextrade_bill), the list is two sections: KTC bills
  // (grouped by vendor, as before) and NexTrade bills (Category → Vendor → bills). Same rows, same buttons; only the arrangement changes.
  var hasNt = bills.some(function (b) { return b && b.nextrade_bill === true; });
  var splitNt = splitKtcNextrade(shown);
  var ktcShown = hasNt ? splitNt.ktc : shown;
  var vendorGroups = groupByVendor(ktcShown, TODAY, sortBy === 'vendor' ? sortDir : 'asc'); // v55.83-WK — Vendor ▼ lists the groups Z → A too
  var ntCats = hasNt ? groupNextradeSection(splitNt.nextrade, catLabelOf, TODAY) : [];
  var searching = String(billQ || '').trim() !== '';
  var byStatus = listView === 'payment' || listView === 'validation';
  function vendorOpen(g) { return searching || vendorGroups.length === 1 || openVendors[g.key] === true; }
  function toggleVendor(g) { var o = Object.assign({}, openVendors); if (o[g.key]) { delete o[g.key]; } else { o[g.key] = true; } setOpenVendors(o); }
  // a heading line of the list: name and counts | amount | paid | still open | what can be done with the whole group. The same columns as a bill.
  function headLine(key, className, expanded, name, sums, side) {
    return <tr key={key} className={className} data-expanded={expanded} data-line="head">
      <td colSpan={4}>{name}</td>
      <td className={tableStyles.num} data-label="Amount">{'$' + fmt(sums[0])}</td><td className={tableStyles.num} data-label="Paid">{'$' + fmt(sums[1])}</td><td className={tableStyles.openAmount} data-label="Still open">{'$' + fmt(sums[2])}</td>
      <td colSpan={2}>{side ? <div className={tableStyles.groupSide}>{side}</div> : null}</td>
    </tr>;
  }
  function dollars(g) { return [g.total_cents / 100, g.paid_cents / 100, g.open_cents / 100]; }
  function vendorHead(g) {
    var isO = vendorOpen(g);
    return headLine('vg:' + g.key, tableStyles.group, isO, <div className={tableStyles.groupMeta}>
      <BillGroupLabel label={g.vendor} expanded={isO} onToggle={searching || vendorGroups.length === 1 ? null : function () { toggleVendor(g); }} />
      <span>{g.count + (g.count === 1 ? ' bill' : ' bills')}</span>
      {g.late > 0 && <span className={tableStyles.lateTag}>{g.late + ' late'}</span>}
      {g.earliest_due && <span>{(g.earliest_due < TODAY ? 'Due since ' : 'Next due ') + niceDate(g.earliest_due)}</span>}
    </div>, dollars(g), g.duplicates > 0 || g.payroll ? <>
      {g.duplicates > 0 && <span className={tableStyles.duplicateCount}>{g.duplicates + (g.duplicates === 1 ? ' possible duplicate' : ' possible duplicates')}</span>}
      {g.payroll && <span className={tableStyles.tag} title="Payroll details are restricted to super admins">Super admin only</span>}
    </> : null);
  }
  // ── NexTrade section (3 Dec) ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  // "Pay ▸" on a group: ONE new wire to NextTrade Industries (Accounting → Wires) with each open bill of the group ticked for what is still
  // owed. Nothing is paid by opening it — the transfer, the check and the two signatures follow as for any NextTrade wire.
  function payNtGroup(list, label) {
    var ids = payableIds(list); if (!ids.length) { return; }
    var chosen = new Set(ids);
    var selected = list.filter(function (b) { return chosen.has(b.id); }).map(function (b) {
      return { id: b.id, vendor_name: b.vendor_name, bill_number: b.bill_number, bill_date: b.bill_date, open: b.open };
    });
    try { window.dispatchEvent(new CustomEvent(NEXTRADE_OPEN_WIRE_EVENT, { detail: { payee: 'NextTrade Industries', bill_ids: ids, selected_bills: selected, group_label: label } })); } catch (eP) { /* old browser */ }
  }
  // Only VALIDATED open bills are offered (Max 3 Dec: "Only validated bills are to be payable as wired"; v55.83-ABN covers Nextrade bills);
  // the ones still waiting are counted next to it and never ticked.
  function payNtButton(list, label) {
    var ids = payableIds(list); var waiting = waitingValidation(list);
    if (!ids.length && !waiting) { return null; }
    var byId = {}; ids.forEach(function (id) { byId[id] = true; });
    var c = 0; (list || []).forEach(function (b) { if (byId[b.id]) { c += Math.round((Number(b.open) || 0) * 100); } });
    var wait = waiting ? <span className={tableStyles.waitTag} title="Open bills that are not validated yet. They cannot go on a wire until they are validated.">{waiting + ' awaiting validation'}</span> : null;
    return <span className={tableStyles.groupPay}>{ids.length > 0 && <button type="button" onClick={function () { payNtGroup(list, label); }} title={'Opens Wires → ＋ New wire to NextTrade Industries with these ' + ids.length + ' validated open bill(s) ticked. You pick the KTC transfer it is paid from; the usual check and two signatures follow. Nothing is paid by opening it.'}
      className={tableStyles.payButton}>{'Pay ' + ids.length + ' · $' + fmt(c / 100)}</button>}{wait}</span>;
  }
  function secOpen(k) { return searching || shutSec[k] !== true; }
  function toggleSec(k) { var o = Object.assign(Object.create(null), shutSec); if (o[k] === true) { delete o[k]; } else { o[k] = true; } setShutSec(o); }
  function sumOf(list, f) { var c = 0; (list || []).forEach(function (b) { if (b.record_status === 'active') { c += Math.round((Number(b[f]) || 0) * 100); } }); return c / 100; }
  function sectionHead(k, title, list, extra, side) {
    var isO = secOpen(k);
    return headLine('sec:' + k, tableStyles.sectionRow, isO, <div className={tableStyles.groupMeta}>
      <BillGroupLabel label={title} expanded={isO} onToggle={searching ? null : function () { toggleSec(k); }} />
      <span>{list.length + (list.length === 1 ? ' bill' : ' bills')}</span>{extra}
    </div>, [sumOf(list, 'total_amount'), sumOf(list, 'paid'), sumOf(list, 'open')], side);
  }
  function ntIsOpen(key, onlyOne) { return searching || onlyOne || openNt[key] === true; }
  function toggleNt(key) { var o = Object.assign(Object.create(null), openNt); if (o[key] === true) { delete o[key]; } else { o[key] = true; } setOpenNt(o); } // own true only (Codex 3 Dec finding 5)
  function ntCatHead(c) {
    var isO = ntIsOpen(c.key, ntCats.length === 1);
    return headLine('ntc:' + c.key, tableStyles.group, isO, <div className={tableStyles.groupMeta}>
      <BillGroupLabel label={c.label} expanded={isO} onToggle={searching || ntCats.length === 1 ? null : function () { toggleNt(c.key); }} />
      <span>{c.count + (c.count === 1 ? ' bill' : ' bills')}</span>
      <span>{c.vendors.length + (c.vendors.length === 1 ? ' vendor' : ' vendors')}</span>
      {c.late > 0 && <span className={tableStyles.lateTag}>{c.late + ' late'}</span>}
    </div>, dollars(c), <>{payNtButton(c.bills, c.label)}{c.payroll && <span className={tableStyles.tag}>Super admin only</span>}</>);
  }
  function ntVendorHead(c, v) {
    var isO = ntIsOpen(v.key, c.vendors.length === 1);
    var more = v.names.length > 1 ? v.names.length + ' names on the bills: ' + v.names.join(' · ') : '';
    return headLine('ntv:' + v.key, tableStyles.group, isO, <div className={tableStyles.groupMeta + ' ' + tableStyles.nested}>
      <BillGroupLabel label={v.label} title={more || undefined} expanded={isO} onToggle={searching || c.vendors.length === 1 ? null : function () { toggleNt(v.key); }} />
      <span>{v.count + (v.count === 1 ? ' bill' : ' bills')}</span>
      {v.names.length > 1 && <span title={more}>{v.names.length} names</span>}
      {v.late > 0 && <span className={tableStyles.lateTag}>{v.late + ' late'}</span>}
    </div>, dollars(v), c.vendors.length > 1 ? payNtButton(v.bills, c.label + ' → ' + v.label) : null);
  }
  function renderStatusGroups(rows, section, billRow) {
    return groupBillsByStatus(rows, listView, sortBy === listView && sortDir === 'desc').flatMap(function (group) {
      var key = section + '|' + listView + '|' + group.label;
      var open = searching || !closedStatusGroups[key];
      var head = headLine(key, tableStyles.group, open, <div className={tableStyles.groupMeta}>
        <BillGroupLabel label={group.label} expanded={open} onToggle={function () {
          setClosedStatusGroups(function (groups) { return Object.assign({}, groups, { [key]: !groups[key] }); });
        }} />
        <span>{group.bills.length + (group.bills.length === 1 ? ' bill' : ' bills')}</span>
      </div>, [sumOf(group.bills, 'total_amount'), sumOf(group.bills, 'paid'), sumOf(group.bills, 'open')], section === 'nt' ? payNtButton(group.bills, group.label) : null);
      return open ? [head, ...group.bills.map(billRow)] : [head];
    });
  }
  function renderBillList(billRow) {
    if (oneBill) { return oneRow ? [billRow(oneRow)] : []; }
    if (!hasNt) {
      if (byStatus) { return renderStatusGroups(shown, 'ktc', billRow); }
      if (listView === 'all') { return shown.map(billRow); }
      var out0 = []; vendorGroups.forEach(function (g) { out0.push(vendorHead(g)); if (vendorOpen(g)) { g.bills.forEach(function (b0) { out0.push(billRow(b0)); }); } }); return out0;
    }
    var out = [];
    out.push(sectionHead('ktc', 'KTC bills', splitNt.ktc, null, null));
    if (secOpen('ktc')) {
      if (byStatus) { out.push(...renderStatusGroups(splitNt.ktc, 'ktc', billRow)); }
      else if (listView === 'all') { splitNt.ktc.forEach(function (b1) { out.push(billRow(b1)); }); }
      else { vendorGroups.forEach(function (g) { out.push(vendorHead(g)); if (vendorOpen(g)) { g.bills.forEach(function (b2) { out.push(billRow(b2)); }); } }); }
    }
    var ntOpenAll = listView === 'grouped' && ntCats.length > 0 ? <span className={tableStyles.groupActions}><button type="button" onClick={function () { var o = Object.create(null); ntCats.forEach(function (c0) { o[c0.key] = true; c0.vendors.forEach(function (v0) { o[v0.key] = true; }); }); setOpenNt(o); var sh = Object.assign(Object.create(null), shutSec); delete sh.nt; setShutSec(sh); }} className={tableStyles.textButton}>Expand all</button><button type="button" onClick={function () { setOpenNt(Object.create(null)); }} className={tableStyles.textButton}>Collapse all</button></span> : null;
    out.push(sectionHead('nt', 'NexTrade bills', splitNt.nextrade, ntOpenAll, payNtButton(splitNt.nextrade, 'all NexTrade bills shown')));
    if (secOpen('nt')) {
      if (!splitNt.nextrade.length) { out.push(<tr key="nt-none"><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-3 text-[11px]" style={{ color: '#64748b' }}>No NexTrade bills match the filters above.</td></tr>); }
      else if (byStatus) { out.push(...renderStatusGroups(splitNt.nextrade, 'nt', billRow)); }
      else if (listView === 'all') { splitNt.nextrade.forEach(function (b3) { out.push(billRow(b3)); }); }
      else {
        ntCats.forEach(function (c) {
          out.push(ntCatHead(c));
          if (!ntIsOpen(c.key, ntCats.length === 1)) { return; }
          c.vendors.forEach(function (v) { out.push(ntVendorHead(c, v)); if (ntIsOpen(v.key, c.vendors.length === 1)) { v.bills.forEach(function (b4) { out.push(billRow(b4)); }); } });
        });
      }
    }
    return out;
  }
  // a column heading; two sorts can share one heading (Bill date over Due, Status over Validation)
  function th(sorts, right) {
    var on = sorts.filter(function (x) { return x[1] === sortBy; })[0];
    return <th scope="col" aria-sort={on ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined} className={right ? tableStyles.num : undefined}>{sorts.map(function (x) {
      return <button type="button" key={x[1]} onClick={function () { sortOn(x[1]); }} title={'Sort by ' + x[0].toLowerCase() + (sortBy === x[1] ? ' — click again to reverse' : '')} className={tableStyles.sortHead} data-active={sortBy === x[1]}>{x[0] + (sortBy === x[1] ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '')}</button>;
    })}</th>;
  }
  function paysOf(id) { return payments.filter(function (p) { return p.bill_id === id; }); }
  // v55.83-RZ (Max 00:17: "it goes from OPEN to READY ... and then ... the status of the bills become PAID") — a bill on a wire shows
  // where the wire is: OPEN (being signed) → READY (both signatures) → SENT (waiting for the bank line) → PAID (matched)
  // v55.83-SU — the wire(s) / request(s) that PAID this bill: click to open it (bills, signatures, history)
  function paidByLinks(b) {
    return (b.paid_by_wires || []).map(function (w, i) {
      return <div key={w.id + '-' + i}><button type="button" onClick={function (e) { e.stopPropagation(); setWireQuick(w); }} title={'Open ' + w.label + ' — the ' + (w.request ? 'request to ' : 'wire to ') + (w.payee || '') + ' that paid $' + fmt(w.amount) + ' of this bill'}
        className={tableStyles.quietLink}>{w.label}</button></div>; });
  }
  // the wire this bill is on now: Being prepared (can still change) → Ready (both signatures) → Sent (waiting for the bank line); press its number to open it
  function wireUnder(b) {
    var w = wireLine(b, fmt); if (!w) { return null; }
    var id = b.wire_state.package_id;
    return <div className={tableStyles.sub} title={b.wire_state_words || undefined}>{w.step + ', '}{id ? <button type="button" className={tableStyles.quietLink} onClick={function () { setWireQuick({ kind: 'package', id: id, label: w.wire }); }}>{w.wire}</button> : w.wire}{w.payee ? <div>{'to ' + w.payee}</div> : null}{w.part ? <div>{w.part}</div> : null}</div>;
  }
  // v55.83-XL — the validation opener as one function (the PENDING chip and "Open this bill" from Waiting for me both use it)
  function openValidationFor(b) { closePanels(); var dr = b.validation_draft || {}; var v0 = { bill: b, checks: dr.checks || {}, notes: dr.notes || '', price_resolution: dr.price_resolution || '', price_notes: (dr.price_notes && typeof dr.price_notes === 'object') ? dr.price_notes : {}, issue_decisions: (dr.issue_decisions && typeof dr.issue_decisions === 'object') ? dr.issue_decisions : {}, extra_answer: (dr.extra_answer && typeof dr.extra_answer === 'object') ? dr.extra_answer : {}, warehouse_reference: dr.warehouse_reference || '', dir: (b.shipment_direction === 'inbound' || b.shipment_direction === 'outbound') ? b.shipment_direction : (b.default_direction || ''), dirDefault: !b.shipment_direction && !!b.default_direction, dirSuggest: b.shipment_direction ? '' : (b.suggested_direction || ''), btype: BILL_TYPE_LABEL[b.bill_type] ? b.bill_type : '' }; vRef.current = v0; setVSaved(dr.at ? 'Picked up where ' + (dr.by_name || 'someone') + ' left off (' + String(dr.at).substring(0, 16).replace('T', ' ') + ')' : ''); setValidating(v0); loadValidationCheck(b); }
  // v55.83-AET (Max 8 Dec: "this is what I should look at initially when I open it") — on open, the bill's stored check is read
  // (bill_lines, read only); only when a shipping-type bill has never been compared with the Warehouse order does it run that compare
  // once (the same as pressing the button). The issues and the Warehouse order are then the first thing in the panel.
  function loadValidationCheck(b) {
    var shipType = ['shipping', 'trucking', 'other_services', 'bonded_brokerage'].indexOf(b.bill_type) >= 0;
    function mark(on) { setValidating(function (v) { return v && v.bill.id === b.id ? Object.assign({}, v, { checking: on }) : v; }); }
    mark(true);
    api({ action: 'bill_lines', id: b.id }).then(function (j) {
      var pc = j && j.ok ? j.price_check : null;
      var compared = !!(pc && ((pc.shipment_orders || []).length || (pc.shipment_comparisons || []).length));
      if (pc && pc.status) { applyValidationPriceCheck(b.id, { price_check: pc }); }
      if (compared || !shipType || !canManage || b.validation_status === 'validated' || (pc && pc.inbound)) { return null; } // an inbound truck was just compared with the warehouse
      var wref = (b.validation_draft && b.validation_draft.warehouse_reference) || undefined;
      return api({ action: 'price_check', id: b.id, warehouse_reference: wref }).then(function (r) { if (r && r.ok && r.price_check) { applyValidationPriceCheck(b.id, r); } });
    }).catch(function () { /* the panel still works; the compare button is there */ }).finally(function () { mark(false); });
  }
  function validTitle(b) {
    if (b.validation_status !== 'validated') { return 'This bill still needs the validation checks'; }
    return 'Validated ' + (b.validated_at ? niceDate(String(b.validated_at).substring(0, 10)) : '') + (b.validation_notes ? ' — ' + b.validation_notes : '') + (b.price_check_status === 'ok' ? ' · Prices OK' : '');
  }
  // What each button is called, says and does — one place for the button on the line and the ones in the bar. Which ones a bill HAS: src/lib/bill-row.js.
  function billAction(key, b) {
    if (key === 'resolve') { return { label: 'Resolve', title: 'Close this dispute and write how it was resolved', go: function () { closePanels(); setRowAsk({ kind: 'resolve', bill: b, text: '' }); } }; }
    if (key === 'validate') { return { label: 'Validate', title: 'Open the validation checks of this bill', go: function () { openValidationFor(b); } }; }
    if (key === 'pay') { return { label: 'Pay from a bank line', short: 'Pay', title: 'Pay from a bank line — pick the money-out bank transaction, then the bills it paid', go: function () { closePanels(); var pp = { bill: b, picks: [b], amounts: {}, line: null, lines: null }; setPaying(pp); findLines(pp, '', ''); } }; }
    if (key === 'pay_nt') { return { label: 'Pay through NextTrade', short: 'Pay', title: 'Opens Wires → ＋ New wire to NextTrade Industries with this bill ticked. Nothing is paid by opening it.', go: function () { payNtGroup([b], (b.vendor_name || '') + ' ' + (b.bill_number || '')); } }; }
    if (key === 'edit') { return { label: 'Edit', title: 'Change the bill', go: function () { closePanels(); setEditing(Object.assign({}, b)); } }; }
    // v55.83-QZ (Max, Nov 8 11:51): duplicate a bill, then edit anything — a NEW pending-validation bill;
    // bill number left blank (never a duplicate), today's date with the same terms, no payments/document/validation copied
    if (key === 'duplicate') { return { label: 'Duplicate', title: 'Duplicate — opens a NEW bill prefilled from this one; edit anything before saving', go: function () {
      var span0 = (b.bill_date && b.due_date) ? Math.round((Date.parse(b.due_date) - Date.parse(b.bill_date)) / 86400000) : null;
      setEditing({ vendor_name: b.vendor_name, bill_number: '', bill_date: TODAY,
        due_date: (span0 != null && span0 >= 0) ? new Date(Date.parse(TODAY) + span0 * 86400000).toISOString().substring(0, 10) : '',
        total_amount: b.total_amount, category: b.category || '', notes: notesWithServiceDate(b.notes, null), paid_via: b.paid_via || null, currency: b.currency || 'USD', release_number: b.release_number || '', other_reference: b.other_reference || '', shipment_direction: b.shipment_direction || null, bill_type: b.bill_type || '', bill_type_source: b.bill_type_source || null }); // v55.83-RJ/RL/RP — the release shows when editing (it used to open blank)
      toast.success('Copy opened as a NEW bill — give it its own bill number, change anything, then Save.');
      setTimeout(function () { try { var ed2 = document.getElementById('nt-bill-editor'); if (ed2) { ed2.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } catch (eS2) {} }, 60);
    } }; }
    if (key === 'dispute') { return { label: 'Dispute', title: 'Dispute this bill — a High ticket with a follow-up date is made', go: function () { closePanels(); setDisputing({ bill: b }); } }; }
    if (key === 'reopen') { return { label: 'Reopen validation', title: 'Reopen the validation to fix this bill (it must be validated again before it can be wired)', go: function () { closePanels(); setRowAsk({ kind: 'reopen', bill: b, text: '' }); } }; }
    if (key === 'undo_pay') { return { label: 'Undo payment', title: 'Undo a payment on this bill — it is kept on record as undone, the bill opens again and its bank line is free again', go: function () { closePanels(); setRowAsk({ kind: 'undo_pay', bill: b, text: '', payment: null }); } }; }
    if (key === 'message') { return { label: '✉ Send a message about this', title: 'Opens Messages with this bill and what is wrong with it already written. You choose who it goes to.', go: function () { writeAbout(b); } }; }
    if (key === 'history') { return { label: 'History', title: 'Everything that happened to this bill, in plain words', go: function () { if (history && history.bill.id === b.id) { setHistory(null); } else { openHistory(b); } } }; }
    if (key === 'void') { return { label: 'Void', title: 'Void — for a real bill that was cancelled. It stays visible as Void.', go: function () { closePanels(); setRowAsk({ kind: 'void_bill', bill: b }); } }; }
    return { label: 'Delete', title: 'Delete — for a bill that should never have been in the Hub (e.g. imported twice). Its history is kept.', go: function () { closePanels(); setRowAsk({ kind: 'delete', bill: b, text: '' }); } };
  }
  // v55.83-AKR (Max 26 Dec 2026: "if I open a bill and I see an issue I could send a message to someone in regards to that error, right from
  // there") — Messages opens on a new conversation with the bill as its subject and what the Hub found on it in the words. Nothing is sent
  // before the person ticks who it is for and presses Start.
  function writeAbout(b, more) { // more = one more thing to say, from the card (v55.83-AMH: the note does not say why the extra was accepted)
    var dup = b.dup_flag && b.dup_flag.level !== 'unlikely' ? b.dup_flag.others.map(function (id) { var o = bills.filter(function (x) { return x.id === id; })[0]; return o && o.bill_number; }).filter(Boolean) : null;
    openNewMessage(billMessage({ bill: b, day: niceDate, note: oneBill && oneBill.id === b.id ? stepLeft(oneBill.note, b.extra) : '',
      extra: b.extra && !b.extra.answer && data && data.extras_ready ? b.extra : null,
      issues: (more ? [more] : []).concat(b.price_check_status === 'flagged' && !b.price_resolved_note ? ((b.price_check && b.price_check.flags) || []).map(function (f) { return [issuePlainTitle(f), issueFigures(f)].filter(Boolean).join(': '); }) : [])
        .concat(dup ? ['It may be the same bill twice' + (dup.length ? ': see bill ' + dup.join(', ') : '') + '.'] : [], b.disputed === true ? ['The bill is disputed.'] : [], needsFile(b) ? ['The bill has no file.'] : [], dueLine(b, TODAY).late ? ['It is ' + dueLine(b, TODAY).late + '.'] : []) }));
  }
  function actionButton(key, b, className, short) { var a = billAction(key, b); return <button type="button" key={key} className={className} title={a.title} data-action={key} onClick={a.go}>{(short && a.short) || a.label}</button>; }
  // v55.83-WT — "Show it in the Bills list" from the statement check: every filter cleared, that bill number searched, the bill
  // opened (View bill), and the row scrolled to. Only what is SHOWN changes — the bill itself is not touched.
  function showBillInList(f) {
    closePanels(); setFilter('all'); setTypeF(''); setDirF(''); setPriceF(''); setValF(''); setOneBill(null); setListView('all');
    setBillQ(String(f.bill_number || '')); setExpanded(f.id);
    setTimeout(function () { try { var el = document.getElementById('bill-row-' + f.id); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } } catch (eS) { /* nothing to scroll to */ } }, 150);
  }
  function applyValidationPriceCheck(billId, result) {
    const fields = { price_check: result.price_check, price_check_status: result.price_check.status, ...(result.resolution_cleared ? { price_resolved_note: null, price_resolved_at: null } : {}) };
    // the same as on the row: an estimate that could not be read when the list opened is known again after this check, so the open window asks too
    setValidating(current => current?.bill.id === billId ? { ...current, flags: null, err: '', bill: afterCheck({ ...current.bill, ...fields }) } : current);
    setData(current => current?.bills ? { ...current, bills: current.bills.map(bill => bill.id === billId ? afterCheck({ ...bill, ...fields }) : bill) } : current);
  }
  // v55.83-AJH — opening a bill that is not validated runs its price check again (as before the card): the row and the card show the new result
  function openedCheck(billId, j) {
    if (j && j.ok && j.price_check && j.price_check.status) { applyValidationPriceCheck(billId, { price_check: j.price_check, resolution_cleared: !j.price_resolved_note }); }
  }
  // one bill for several releases: the box under the fields changes the form; the same rule as typing in Release # sets the direction
  function changeOrders(change) {
    setEditing(function (e) { return e ? Object.assign({}, e, change, change.release_number ? directionWhileTyping(e, change.release_number) : null) : e; });
  }
  // … and in the validation or on the card the release is already saved: the bill, its questions and the list follow at once
  function releasesAdded(billId, j) {
    const more = { release_number: j.release_number };
    setValidating(current => current?.bill.id === billId ? { ...current, dir: current.dir || 'outbound', bill: { ...current.bill, ...more } } : current);
    setData(current => current?.bills ? { ...current, bills: current.bills.map(bill => bill.id === billId ? { ...bill, ...more, shipment_release: j.release_number } : bill) } : current);
    if (j.price_check) applyValidationPriceCheck(billId, j);
    toast.success('Saved. This bill is now for ' + j.release_number + '.');
    load();
  }
  async function checkValidationShipping(manual) {
    const billId = validating.bill.id;
    const reference = validating.warehouse_reference;
    const issue = validating.shipping_issue || '';
    setBusy(true);
    try {
      const saved = await flushV();
      if (!saved?.ok) return;
      const result = await api({ action: 'price_check', id: billId, warehouse_reference: reference || undefined, ...(manual ? { shipping_issue: issue } : {}) });
      if (!result?.ok) { toast.error(result?.error || 'Could not check shipping costs.'); return; }
      applyValidationPriceCheck(billId, result);
      if (manual) {
        setValidating(current => current?.bill.id === billId ? { ...current, shipping_issue: '' } : current);
        toast.success('Bill flagged for shipping review in the Work Feed.');
      }
    } finally {
      setBusy(false);
    }
  }
  // Inbound trucking (Max 20 Dec): find the load in the warehouse (asks the warehouse for the bill's load number first) and compare
  async function checkValidationInbound(lookUp, quiet) { // quiet = a found load is already said by the caller
    const billId = validating.bill.id;
    const reference = String(validating.warehouse_reference || '').trim();
    setBusy(true);
    try {
      const saved = await flushV();
      if (!saved?.ok) return;
      const result = await api({ action: 'inbound_check', id: billId, warehouse_reference: reference || undefined, look_up: lookUp === true });
      if (!result?.ok) { toast.error(result?.error || 'Could not check the load.'); return; }
      if (result.saved) { applyValidationPriceCheck(billId, result); }
      else { setValidating(current => current?.bill.id === billId ? { ...current, err: '', flags: (result.price_check?.flags || []).length ? result.price_check.flags : null, bill: { ...current.bill, price_check: result.price_check } } : current); }
      const look = result.look_up;
      if (look && look.ok === false && !result.inbound?.load) toast.error('The warehouse could not be asked (' + (look.error || 'error') + ') — the check used the Hub’s copy of the warehouse receipts.');
      else if (result.inbound?.load) { if (!quiet) toast.success('Load found in the warehouse: receipt ' + result.inbound.load.receipt_id + (result.inbound.load.received ? ', received ' + result.inbound.load.received : '') + '.'); }
      else {
        const first = (result.price_check?.flags || []).find(f => /^shipment_inbound_(no_reference|load_not_found|not_received|load_several|check_unavailable)$/.test(f.code || ''));
        toast.error(first ? issuePlainTitle(first) + ' — see the issue below.' : (result.inbound?.not_set_up ? 'The warehouse receipts are not set up in the Hub.' : 'No single finished warehouse receipt was found — see the issues below.'));
      }
    } finally {
      setBusy(false);
    }
  }
  function openDoc(path) {
    var priv = String(path).indexOf('pv/') === 0;
    var bucket = priv ? 'bills-private' : 'attachments';
    // v55.83-RV (review #10) — the tab is opened INSIDE the click (a pop-up blocker allows that), then pointed at the private link
    var w = null; try { w = window.open('', '_blank'); if (w) { w.opener = null; w.document.title = 'Opening the bill…'; } } catch (eW) { w = null; }
    supabase.storage.from(bucket).createSignedUrl(path, 3600).then(function (r) {
      var u = r && r.data && r.data.signedUrl;
      if (!u && !priv) { u = (supabase.storage.from('attachments').getPublicUrl(path).data || {}).publicUrl; }
      if (u) { if (w) { w.location.href = u; } else { window.location.assign(u); } } else { if (w) { w.close(); } toast.error('Could not open the file.'); }
    }).catch(function () { if (w) w.close(); toast.error('Could not open the file.'); });
  }

  async function checkAttachedRelease(bill) {
    setCheckingRelease(bill.id);
    setReleaseSuggestion(null);
    try {
      const result = await api({ action: 'check_bill_release', bill_id: bill.id });
      if (result?.error) { toast.error(result.error); return; }
      if ((result?.several || []).length > 1) { // the booking of this invoice is on several orders: the bill opens and asks which ones
        closePanels(); setExpanded(bill.id); setEditing({ ...bill, other_reference: bill.other_reference || result.reference });
        toast.success('The booking or container of this invoice is on ' + result.several.length + ' orders. Pick the ones this bill is for.');
        return;
      }
      if (!result?.release?.number) { toast.error('No release number was found in the invoice, packing list, or warehouse references.'); return; }
      setReleaseSuggestion({ billId: bill.id, path: bill.attachment_path, ...result.release });
      toast.success(`${result.release.source}: ${result.release.number}. Review the release to save it.`);
    } catch (error) {
      toast.error(error?.message || 'Could not check the attached invoice.');
    } finally {
      setCheckingRelease(null);
    }
  }

  function saveBill() {
    var d = Object.assign({}, editing || {});
    // v55.83-VV (Codex 21:08) — pages not confirmed: the person must tick that the fields were checked against the bill itself
    var pgGate = importSaveGate(d, importPages);
    if (pgGate.blocked) { toast.error(pgGate.message); return; }
    d.notes = pgGate.notes;
    setBusy(true);
    var pre = Promise.resolve(null);
    var fileLost = false; // v55.83-SV — a file that did not upload is never silent
    var sendForce = forceDup.current === true; forceDup.current = false;
    if (importFile && d._imported) {
      var safeName = String(importFile.file.name || 'bill').replace(/[^a-zA-Z0-9._-]/g, '_').substring(0, 60);
      var storagePath = 'pv/' + Date.now() + '-' + safeName; // v55.83-PE: private bucket — financial documents are not public files
      pre = importFile._path ? Promise.resolve(importFile._path) : supabase.storage.from('bills-private').upload(storagePath, importFile.file, { upsert: false })
        .then(function (r) { if (r && r.error) { return null; } importFile._path = storagePath; return storagePath; })
        .catch(function () { return null; });
    }
    pre.then(function (att) {
      if (att) { d.attachment_path = att; }
      else if (importFile && d._imported) { fileLost = true; } // v55.83-SV — the upload failed: the bill still saves, and the person is TOLD
      return api({ action: 'save_bill', bill: d, confirm_duplicate: sendForce });
    }).then(function (j) {
      if (j && j.ok) {
        if (j.price_check && j.price_check.status === 'flagged') { toast.error('Bill saved — ⚠ PRICE CHECK FLAGGED: ' + j.price_check.flags[0].text + (j.price_check.flags.length > 1 ? ' (+' + (j.price_check.flags.length - 1) + ' more — open the bill)' : '')); }
        else { toast.success('Bill saved.' + (j.price_check && j.price_check.status === 'ok' ? ' ✅ Prices match the rules.' : '') + (j.warning ? ' ⚠ ' + j.warning : '')); }
        if (j.duplicate_warning) { toast.error('⚠ ' + j.duplicate_warning); }
        if (j.category_prefill_removed) { toast.error('🏷 ' + j.category_prefill_removed, { duration: 12000 }); } // v55.83-WX (Codex 09:18)
        else if (j.category_conflict) { toast.error('🏷 No category set: ' + j.category_conflict + ' — pick it on the bill.', { duration: 12000 }); }
        if (fileLost) { toast.error('⚠ The bill was saved, but its FILE DID NOT UPLOAD. Open the bill and use “＋ Attach the bill”.'); }
        setDupBlock(null);
        setEditing(null); setImportFile(null); setImportNotes([]); setPricePreview(null); load();
        if (oneBill && !d.id && j.id) { setOneBill({ id: j.id, bill_number: d.bill_number, title: d.vendor_name }); setExpanded(j.id); } // a copy made from the one bill on the screen: now that copy
        if (oneBill) { showRow(d.id || j.id); } // saved: its line with Validate is back in the window
      } else if (j && j.duplicate) {
        setDupBlock({ sig: dupSig(d), reasons: j.duplicate_reasons || [] });
        toast.error('NOT SAVED — this looks like a duplicate. Read the purple box next to Save.');
      } else { toast.error((j && j.error) || 'Save failed.'); }
    }).finally(function () { setBusy(false); });
  }
  function dupSig(d) {
    return [d.vendor_name, d.bill_number, d.total_amount, d.bill_date, d.release_number,
      d.other_reference, d.shipment_direction, d.bill_type, d.service_date ?? billServiceDate(d)]
      .map(value => String(value || '').trim().toUpperCase()).join('|');
  }
  function saveBillAnyway() { forceDup.current = true; saveBill(); }
  function dismissDup(b) {
    var why = String((dupAsk && dupAsk.reason) || '').trim();
    if (why.length < 10) { toast.error('Write why these are different bills (a short sentence).'); return; }
    setBusy(true);
    api({ action: 'dismiss_bill_dup', bill_id: b.id, other_ids: [dupAsk.otherId], reason: why }).then(function (j) {
      if (j && j.ok) { toast.success('Recorded: not a duplicate. The flag is cleared for that pair.'); setDupAsk(null); load(); }
      else { toast.error((j && j.error) || 'Could not record it.'); }
    }).finally(function () { setBusy(false); });
  }
  // v55.83-TH (Max, Nov 16) — every payment is linked to the real bank line; one bank line can pay several bills, the last one partly
  function findLines(pp, q, amount) {
    setPaying(Object.assign({}, pp, { q: q, amountQ: amount, lines: null, err: '' }));
    api({ action: 'bank_lines_for_bills', q: q || '', amount: amount || '' }).then(function (j) {
      setPaying(function (cur) { return cur && cur.bill.id === pp.bill.id ? Object.assign({}, cur, { lines: (j && j.ok) ? j.lines : [], err: (j && j.ok) ? '' : ((j && j.error) || 'Could not load the bank lines.') }) : cur; });
    });
  }
  function refill(pp, line, picks) {
    var al = allocateBankLine(line ? line.remaining : 0, picks.map(function (b) { return { bill_id: b.id, open: b.open }; }));
    var amounts = {}; al.lines.forEach(function (l) { amounts[l.bill_id] = l.amount; });
    return Object.assign({}, pp, { line: line, picks: picks, amounts: amounts, err: '' });
  }
  function savePayment() {
    var p = paying || {};
    if (!p.line) { setPaying(Object.assign({}, p, { err: 'Pick the bank transaction that paid this bill first.' })); return; }
    var rows = (p.picks || []).map(function (b) { return { bill_id: b.id, amount: Number((p.amounts || {})[b.id]) || 0 }; }).filter(function (x) { return x.amount > 0; });
    if (!rows.length) { setPaying(Object.assign({}, p, { err: 'Nothing to pay — the amounts are all zero.' })); return; }
    setBusy(true);
    api({ action: 'pay_bills_from_bank', bank_transaction_id: p.line.id, bills: rows })
      .then(function (j) {
        if (j && j.ok) { toast.success('Paid ' + j.paid + ' bill' + (j.paid === 1 ? '' : 's') + ' ($' + fmt(j.total) + ') from the ' + niceDate(p.line.date) + ' bank line' + (j.left_on_bank_line > 0.005 ? ' — $' + fmt(j.left_on_bank_line) + ' of it is still free.' : ' — the bank line is fully used.')); setPaying(null); load(); }
        else { setPaying(function (cur) { return cur ? Object.assign({}, cur, { err: (j && j.error) || 'Payment failed.' }) : cur; }); }
      }).finally(function () { setBusy(false); });
  }
  function openHistory(b) {
    closePanels(); setHistory({ bill: b, rows: null });
    api({ action: 'bill_history', id: b.id }).then(function (j) { setHistory(function (h) { return h && h.bill.id === b.id ? Object.assign({}, h, { rows: (j && j.ok) ? j.rows : [], err: (j && j.ok) ? '' : ((j && j.error) || 'Could not load the history.') }) : h; }); });
  }

  function resetFilters() { setTypeF(''); setDirF(''); setPriceF(''); setValF(''); setSortBy('due'); setSortDir('asc'); setBillQ(''); }
  const filtersOn = [typeF, dirF, priceF, valF].filter(Boolean).length;
  const tools = [
    ['reports', 'Reports', true],
    ['payments', 'Payments', canView],
    ['repeating', 'Repeating bills', true],
    ['nextrade', 'NexTrade bills', true],
    ['vcredits', 'Vendor credits', canView],
    ['statement', 'Check a vendor statement', canView],
    ['duplicates', 'Duplicates to resolve', canView],
    ['weightcheck', 'Warehouse check', canWeightCheck],
    ['rules', 'Price rules', true],
    ['catrules', 'Category rules', canView],
  ].filter(function (tool) { return tool[2]; });
  const openTool = tools.filter(function (tool) { return tool[0] === panel; })[0];
  const extraWaiting = data && data.extras_ready ? waitingForAnswer(bills) : [];
  // the boxes above the list: what each one is and, in a few words, what is in it now. A yellow edge = somebody still has to answer.
  const oneLine = oneBill ? oneBillLine(oneBill, { bill: oneRow, read: !!data && !listReading && !loadErr, failed: !!loadErr && !listReading, from: props.openedFromLabel }) : null; // while the list is read again, a new copy is not in it yet
  const boxes = [
    { key: 'tools', label: 'Tools', line: openTool ? openTool[1] + ' is open' : 'Reports, checks, rules' },
    canManage && { key: 'mailbox', label: 'Mailbox', line: reading ? 'Reading…' : 'Scan for new bills' },
    { key: 'owe', label: 'What do we owe?', line: 'By vendor and date' },
    { key: 'funds', label: 'Advances and funds', line: heldLine(held.data, held.err, fmt) },
    shippingReviewBills.length > 0 && { key: 'review', label: 'Shipping to review', line: shippingReviewBills.length + (shippingReviewBills.length === 1 ? ' bill' : ' bills') + ' to check', ask: true },
    extraWaiting.length > 0 && { key: 'extra', label: 'Who paid the extra?', line: extraWaiting.length + (extraWaiting.length === 1 ? ' bill, ' : ' bills, ') + centsText(extraWaiting.reduce(function (a, b0) { return a + b0.extra.extraCents; }, 0)), ask: true },
  ].filter(function (x) { return x && (panel !== 'weightcheck' || x.key === 'tools' || x.key === 'mailbox'); }); // AEV: with Warehouse check open, only that check
  var inp = 'px-2 py-1 rounded-lg border border-slate-300 text-xs text-slate-900 nt-light';
  return <div data-maximized={maxed ? 'true' : 'false'} style={maxed ? { position: 'fixed', inset: 0, zIndex: 300, overflow: 'auto', background: '#ffffff', padding: 12 } : undefined}><section className={'nt-paper ' + tableStyles.screen} aria-label="Bills">
    {wireQuick && <WireQuickView wire={wireQuick} userProfile={userProfile} onClose={function () { setWireQuick(null); }} />}
    {peekBill && <div onClick={function () { setPeekBill(null); }} style={{ position: 'fixed', inset: 0, zIndex: 320, background: 'rgba(15,23,42,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}><div onClick={function (e) { e.stopPropagation(); }}>
      <BillPeek row={{ bill_number: peekBill.bill_number, vendor: peekBill.vendor_name, bill_date: peekBill.bill_date, release: peekBill.release_number, bill_total_cents: Math.round((Number(peekBill.total) || 0) * 100), cents: Math.round((Number(peekBill.paid) || 0) * 100), attachment_path: peekBill.attachment_path }}
        paidLabel="Paid so far" goBillsLabel="Show it in the Bills list"
        extraLines={[['Open', statementMoney(peekBill.open)], ['Status', peekBill.status + (peekBill.disputed ? ' · disputed' : '') + (peekBill.paid_via ? ' · paid through ' + peekBill.paid_via : '')], ['Due date', peekBill.due_date || '—'], ['Validation', peekBill.validation_status === 'validated' ? 'validated' : 'not validated'],
          ['Payments', (peekBill.payments || []).length ? peekBill.payments.map(function (p) { return (p.date || '?') + ' ' + statementMoney(p.amount) + (p.wire ? ' · ' + p.wire.label : (p.bank ? ' · bank line' : '')) + (p.method ? ' · ' + p.method : ''); }).join(' | ') : 'none'],
          ['On a wire now', peekBill.wire_state_words || '—']]}
        note="Opened from the statement check — read-only. To change this bill, show it in the Bills list and use its buttons there."
        onOpenDoc={openDoc} onGoBills={function () { var pb = peekBill; setPeekBill(null); showBillInList(pb); }} onClose={function () { setPeekBill(null); }} /></div></div>}
    {loadErr && <div className="rounded-lg px-3 py-2 mb-2 text-[13px] font-extrabold flex gap-2 items-center flex-wrap" style={{ background: '#fef2f2', color: '#991b1b', border: '2px solid #fca5a5' }}>
      <span>{'⛔ The bills did not load: ' + loadErr}</span>
      <button onClick={load} className="px-2 py-1 rounded text-[12px] font-extrabold" style={{ background: '#991b1b', color: '#ffffff' }}>Try again</button></div>}
    {oneBill && <div id="nt-one-bill" className={tableStyles.oneBill} data-tone={oneLine.tone}>
      <span role="status">{oneLine.text}</span>
      <button type="button" className={tableStyles.control} onClick={function () { setOneBill(null); }}>Show all bills</button>
      {oneRow && oneRow.record_status === 'active' && stepLeft(oneBill.note, oneRow.extra) && <p className={tableStyles.oneNote}><b>What to do here:</b>{' ' + stepLeft(oneBill.note, oneRow.extra)}{chatsAreReady() && <><br /><button type="button" data-action="message-top" className={tableStyles.control} style={{ marginTop: 8 }} onClick={function () { writeAbout(oneRow); }}>✉ Send a message about this</button></>}</p>}
    </div>}
    {!oneBill && <>
    <header className={tableStyles.header}>
      <div className={tableStyles.heading}>
        <h2>Bills</h2>
        <div className={tableStyles.actions}>
          <button type="button" onClick={function () { setMaxed(!maxed); }} aria-pressed={maxed} className={tableStyles.control} title={maxed ? 'Back to the normal screen (or press Esc)' : 'Fill the whole window with the Bills screen'}>{maxed ? '✕ Exit full screen' : '⛶ Full screen'}</button><button type="button" onClick={load} disabled={busy} className={tableStyles.control}>Refresh</button>
          {canManage && <button ref={importButtonRef} type="button" onClick={function () { setImportOpen(!importOpen); }}
            disabled={busy || reading} aria-expanded={importOpen} aria-controls={importOpen ? importPanelId : undefined}
            className={tableStyles.control}>{reading ? 'Reading…' : 'Import bills'}</button>}
          {canManage && <button type="button" onClick={function () { setEditing({ bill_date: TODAY }); }} disabled={busy} className={tableStyles.primary}>+ Add bill</button>}
        </div>
      </div>
      {canManage && importOpen && <section id={importPanelId} aria-label="Import bills" className="mt-3 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 p-3 text-slate-900"
        onDragOver={function (e) {
          if (!e.dataTransfer.types.includes('Files')) { return; }
          e.preventDefault();
          e.dataTransfer.dropEffect = busy || reading ? 'none' : 'copy';
        }}
        onDrop={function (e) {
          e.preventDefault();
          importFiles(e.dataTransfer.files);
        }}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <label htmlFor={importPanelId + '-files'} className="block text-sm font-semibold">Drop bill files here or choose files</label>
            <p id={importPanelId + '-limits'} className="mt-1 text-xs text-slate-600">Up to 20 PDFs or images (JPG, PNG, WebP, GIF), 10 MB each.</p>
            <input id={importPanelId + '-files'} type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
              aria-describedby={importPanelId + '-limits'} disabled={busy || reading} onChange={onPickFiles}
              className="mt-2 block max-w-full text-xs file:mr-2 file:rounded-md file:border-0 file:bg-blue-700 file:px-3 file:py-1.5 file:font-semibold file:text-white" />
          </div>
          <button type="button" className={tableStyles.control} onClick={function () { setImportOpen(false); importButtonRef.current?.focus(); }}>Close import</button>
        </div>
      </section>}
      <dl className={tableStyles.balances}>
        <div><dt>Open balance</dt><dd>${fmt(totals.open)} <span>{totals.open_count} open</span></dd></div>
        <div><dt>Overdue</dt><dd data-overdue={totals.overdue > 0}>${fmt(totals.overdue)}</dd></div>
      </dl>
      {totals.payroll_note && <p className={tableStyles.payrollNote}>{totals.payroll_note}</p>}
    </header>
    <div className={tableStyles.statusBar}>
      <div className={tableStyles.statusFilters} role="group" aria-label="Bill status">
        {[['open', 'Open'], ['paid', 'Paid'], ['duplicates', 'Possible duplicates'], ['disputed', 'Disputed'], ['void', 'Void'], ['all', 'All']].map(function ([key, label]) {
          return <button type="button" key={key} aria-pressed={filter === key} onClick={function () { setFilter(key); }}>
            {label}{key === 'duplicates' && dupN > 0 && <span className={tableStyles.duplicateCount}>{dupN}</span>}
          </button>;
        })}
      </div>
    </div>
    {/* AEV (Max 8 Dec: "when he clicks on warehouse check, it should just show him the things to review ... and that's it") — with Warehouse check open,
        the Bills page around it (search, filters, advances, funds, the due-by lookup and the bills list) is hidden. Close it to get the list back. */}
    {panel !== 'weightcheck' && <>
    <div className={tableStyles.searchBar}>
      <input type="search" value={billQ} onChange={function (e) { setBillQ(e.target.value); }} onKeyDown={function (e) { if (e.key === 'Enter') { e.preventDefault(); runBillSearch(); } }} placeholder="Search vendor, bill #, release, reference or amount" aria-label="Search bills" className={'nt-light ' + tableStyles.control + ' ' + tableStyles.search} />
      <button type="button" className={tableStyles.primary} onClick={runBillSearch} data-testid="bill-search-button">Search</button>
      <button type="button" className={tableStyles.control} aria-expanded={filtersOpen} aria-controls="nt-bills-filters" data-on={filtersOn > 0 ? 'true' : undefined} onClick={function () { setFiltersOpen(!filtersOpen); }}>{'Filters' + (filtersOn ? ' (' + filtersOn + ' on)' : '')}<span className={tableStyles.arrow} aria-hidden="true">{filtersOpen ? '▲' : '▼'}</span></button>
      <label className={tableStyles.pick}><span>Group:</span><select className="nt-light" value={listView} aria-label="Group bills by" onChange={function (event) {
        var view = event.target.value;
        setListView(view);
        if (view === 'payment' || view === 'validation') { setFilter('all'); }
      }}>
        <option value="grouped">Category / vendor</option><option value="payment">Payment status</option><option value="validation">Validation status</option><option value="all">No grouping</option>
      </select></label>
      <label className={tableStyles.pick}><span>Sort:</span><select className="nt-light" value={sortBy} onChange={function (e) { statusSortView(e.target.value); setSortBy(e.target.value); }} aria-label="Sort by">{BILL_SORTS.map(function (o) { return <option key={o.key} value={o.key}>{o.label.charAt(0).toUpperCase() + o.label.slice(1)}</option>; })}</select></label>
      <button type="button" onClick={function () { setSortDir(sortDir === 'asc' ? 'desc' : 'asc'); }} className={tableStyles.control} aria-label={sortDir === 'asc' ? 'Ascending. Switch to descending' : 'Descending. Switch to ascending'} title={sortDir === 'asc' ? 'Ascending' : 'Descending'}>{sortDir === 'asc' ? '↑' : '↓'}</button>
    </div>
    {filtersOpen && <div className={tableStyles.filterBar} id="nt-bills-filters" role="group" aria-label="Filters">
      <select className={tableStyles.control + ' nt-light'} value={typeF} onChange={function (e) { setTypeF(e.target.value); }} aria-label="Bill type">
        <option value="">All bill types</option>{BILL_TYPES.map(function (t) { return <option key={t} value={t}>{plainWord(BILL_TYPE_LABEL[t])}</option>; })}<option value="none">Type not set</option></select>
      <select className={tableStyles.control + ' nt-light'} value={dirF} onChange={function (e) { setDirF(e.target.value); }} aria-label="Direction">
        <option value="">All directions</option>{BILL_DIRECTIONS.map(function (k) { return <option key={k} value={k}>{plainWord(BILL_DIRECTION_LABEL[k])}</option>; })}<option value="none">Direction not set</option></select>
      <select className={tableStyles.control + ' nt-light'} value={priceF} onChange={function (e) { setPriceF(e.target.value); }} aria-label="Price check">
        <option value="">Any price check</option><option value="flagged">Price flagged</option><option value="ok">Prices OK</option><option value="no_rules">No price rule</option><option value="not_checked">Not checked</option></select>
      <select className={tableStyles.control + ' nt-light'} value={valF} onChange={function (e) { setValF(e.target.value); }} aria-label="Validation">
        <option value="">Any validation</option><option value="validated">Validated</option><option value="not_validated">Not validated</option></select>
      {(typeF || dirF || priceF || valF || sortBy !== 'due' || sortDir !== 'asc' || billQ) && <button type="button" onClick={resetFilters} className={tableStyles.textButton}>Reset filters</button>}
    </div>}
    </>}
    </>}
    {(!oneBill || box) && <div className={tableStyles.boxes} role="group" aria-label="More on this screen">
      {boxes.map(function (x) { var on = box === x.key;
        return <button type="button" key={x.key} aria-expanded={on} aria-controls={'nt-bills-box-' + x.key} data-box={x.key} data-ask={x.ask ? 'true' : undefined} onClick={function () { setBox(on ? '' : x.key); }}>
          <b>{x.label}</b><span>{x.line}</span><i aria-hidden="true">{on ? '▲' : '▼'}</i></button>; })}
    </div>}
    <div className={tableStyles.drawer + ' ' + tableStyles.tools} id="nt-bills-box-tools" hidden={box !== 'tools'} role="group" aria-label="Bill tools">
      {tools.map(function ([key, label]) {
        return <button type="button" key={key} className={tableStyles.control} aria-pressed={panel === key}
          data-testid={key === 'payments' ? 'payments-tab' : undefined} onClick={function () {
            setPanel(panel === key ? null : key);
          }}>{label}</button>;
      })}
    </div>
    {canManage && <div className={tableStyles.drawer + ' ' + tableStyles.mailbox} id="nt-bills-box-mailbox" hidden={box !== 'mailbox'} role="group" aria-label="Bills mailbox">
      <label className={tableStyles.pick}><span>Look back:</span><select value={scanDays} onChange={function (e) { setScanDays(e.target.value); }} title="How far back the mailbox scan looks" className="nt-light" aria-label="Mailbox scan period">
        <option value="14">last 2 weeks</option><option value="30">last month</option><option value="60">last 2 months</option><option value="90">last 3 months</option><option value="120">last 4 months</option>
      </select></label>
      <button type="button" onClick={scanMailbox} disabled={reading || busy} title="Check the bills mailbox for invoices and import new ones for validation."
        className={tableStyles.primary}>Scan mailbox now</button>
      <button type="button" onClick={diagnoseMailbox} disabled={reading || busy} title="Check mailbox sign-in and search settings."
        className={tableStyles.control}>Test mailbox connection</button>
    </div>}
    {/* v55.83-PE — "If I ask how much we owe through <date>, I should immediately
        receive a complete and accurate list, by vendor, with the total." */}
    {panel !== 'weightcheck' && <div className={tableStyles.drawer + ' ' + tableStyles.dueLookup} id="nt-bills-box-owe" hidden={box !== 'owe'}>
      <div className="flex gap-2 items-center flex-wrap">
        <span className="font-semibold">What do we owe</span>
        {/* v55.83-QR (Max): one vendor, or all — up to a chosen date */}
        <select value={thruVendor} onChange={function (e) { setThruVendor(e.target.value); setDueThru(null); }} className={tableStyles.control + ' nt-light'} aria-label="Vendor for balance lookup">
          <option value="">— all vendors —</option>
          {(function () { var seen = {}; var list = []; bills.forEach(function (b0) { var v0 = String(b0.vendor_name || '').trim(); if (v0 && b0.record_status === 'active' && !seen[v0.toLowerCase()]) { seen[v0.toLowerCase()] = true; list.push(v0); } }); return list.sort(function (a, b) { return a.localeCompare(b); }).map(function (v1) { return <option key={v1} value={v1}>{v1}</option>; }); })()}
        </select>
        <span className="text-xs font-extrabold" style={{ color: '#0f172a' }}>through</span>
        <input type="date" aria-label="Due through date" className={tableStyles.control + ' nt-light'} value={thruDate} onChange={function (e) { setThruDate(e.target.value); }} />
        <button onClick={function () { if (!thruDate) { toast.error('Pick a date.'); return; } setBusy(true); api({ action: 'due_through', through: thruDate, vendor: thruVendor || undefined }).then(function (j) { if (j && j.ok) { setDueThru(j); } else { toast.error((j && j.error) || 'Failed.'); } }).finally(function () { setBusy(false); }); }}
          disabled={busy} className={tableStyles.control}>Show balance</button>
        {dueThru && <button onClick={function () {
          var L2 = ['vendor,bill_number,due_date,open_balance,validation'];
          (dueThru.bills || []).forEach(function (b2) { L2.push(['"' + String(b2.vendor).replace(/"/g, '""') + '"', '"' + String(b2.bill_number || '').replace(/"/g, '""') + '"', b2.due_date, b2.open.toFixed(2), b2.validation].join(',')); });
          L2.push(''); L2.push('TOTAL OWED through ' + dueThru.through + ',,,' + dueThru.total_owed.toFixed(2) + ',');
          var blob = new Blob([L2.join('\n')], { type: 'text/csv' }); var a2 = document.createElement('a');
          a2.href = URL.createObjectURL(blob); a2.download = 'bills-due' + (dueThru.vendor ? '-' + String(dueThru.vendor).replace(/[^a-zA-Z0-9]+/g, '_').substring(0, 30) : '') + '-through-' + dueThru.through + '.csv'; a2.click();
        }} className={tableStyles.control}>⬇ CSV</button>}
      </div>
      {dueThru && <div className="mt-2">
        <dl className={tableStyles.oweFigures}>
          <div><dt>{(dueThru.vendor ? dueThru.vendor + ', total through ' : 'Total through ') + niceDate(dueThru.through)}</dt><dd>${fmt(dueThru.total_owed)}<span>{dueThru.bill_count + (Number(dueThru.bill_count) === 1 ? ' bill' : ' bills')}</span></dd></div>
          <div><dt>Already overdue</dt><dd data-overdue={Number(dueThru.overdue_now) > 0}>${fmt(dueThru.overdue_now)}</dd></div>
          <div><dt>Coming due</dt><dd>${fmt(dueThru.not_yet_due)}</dd></div>
          <div><dt>Validated</dt><dd>${fmt(dueThru.validated_open)}</dd></div>
          <div><dt>Not validated</dt><dd>${fmt(dueThru.pending_validation_open)}</dd></div>
        </dl>
        {(dueThru.disputed_excluded || []).length > 0 && <div className="text-[12px] font-bold mt-1" style={{ color: '#b91c1c' }}>{dueThru.disputed_excluded.length + (dueThru.disputed_excluded.length === 1 ? ' disputed bill is' : ' disputed bills are') + ' not in the total'}</div>}
        {!dueThru.vendor && <div className="text-[11px] mt-1" style={{ color: '#334155' }}>
          <b>By vendor:</b> {(dueThru.by_vendor || []).map(function (v) { return v.vendor + ' $' + fmt(v.open) + ' (' + v.count + ')'; }).join(' · ') || 'nothing due'}
        </div>}
        {/* v55.83-QR — the bills behind the number, one line each */}
        {(dueThru.bills || []).length > 0 && <table className={tableStyles.oweTable}>
          <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569' }}>
            {(dueThru.vendor ? [] : ['Vendor']).concat(['Bill #', 'Bill date', 'Due', 'Total', 'Paid', 'Owed', 'Validation']).map(function (h) { return <th key={h} className={'py-1 pr-2 font-semibold ' + (['Total', 'Paid', 'Owed'].indexOf(h) >= 0 ? 'text-right' : 'text-left')}>{h}</th>; })}
          </tr></thead>
          <tbody style={{ color: '#0f172a' }}>
            {dueThru.bills.map(function (b3) {
              var late3 = String(b3.due_date) < TODAY;
              return <tr key={b3.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                {!dueThru.vendor && <td className="py-1 pr-2 font-semibold">{b3.vendor}</td>}
                <td className="py-1 pr-2">{b3.bill_number || '—'}</td>
                <td className="py-1 pr-2">{b3.bill_date ? niceDate(b3.bill_date) : '—'}</td>
                <td className="py-1 pr-2" style={{ color: late3 ? '#b91c1c' : '#0f172a', fontWeight: late3 ? 700 : 400 }}>{niceDate(b3.due_date)}{late3 ? ', overdue' : ''}</td>
                <td className="py-1 pr-2 text-right tabular-nums">${fmt(b3.total)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">${fmt(b3.paid)}</td>
                <td className="py-1 pr-2 text-right tabular-nums font-extrabold">${fmt(b3.open)}</td>
                <td className="py-1 pr-2">{b3.validation === 'validated' ? 'Validated' : 'Not validated'}</td>
              </tr>;
            })}
          </tbody>
        </table>}
        {(dueThru.bills || []).length === 0 && <div className="text-[11px] mt-1" style={{ color: '#065f46' }}>Nothing owed{dueThru.vendor ? ' to ' + dueThru.vendor : ''} through {niceDate(dueThru.through)}.</div>}
      </div>}
    </div>}
    {/* both stay loaded while the box is folded: "Pay ▸" and the P&L funds box open them from elsewhere */}
    <div className={tableStyles.drawer} id="nt-bills-box-funds" hidden={box !== 'funds' || panel === 'weightcheck'}>
      {canView && panel !== 'weightcheck' && <AdvancesPanel userProfile={userProfile} toast={toast} onChanged={load} onSummary={function (d, er) { setHeld({ data: d, err: er }); }} />}{/* v55.83-TX — advance balances */}
      {canView && panel !== 'weightcheck' && <FundsHeldPanel userProfile={userProfile} toast={toast} onChanged={load} openTarget={props.fundsTarget || null} />}{/* v55.83-WF — funds held, per transfer (closed until opened; reads only when opened) */}
    </div>
    {/* Max 8 Dec 2026 ("would probably look better on the bills validation page") — moved here from Warehouse check: trucking bills not validated yet
        whose amount differs from the warehouse / Hub estimate. Each one opens its validation, where the difference is answered ✓ Validated or ✗ Disputed.
        Light box with dark text set inline: the dark skin turns bg-white / text-slate-* grey (light-box-contrast rule). */}
    {canView && panel !== 'weightcheck' && shippingReviewBills.length > 0 && <div data-testid="shipping-review" className={tableStyles.drawer + ' hub-light'} id="nt-bills-box-review" hidden={box !== 'review'} style={{ background: '#ffffff', color: '#0f172a' }}>
      <div className="text-xs" style={{ color: '#404040' }}>Trucking billed different from the estimate. Validate or dispute each one.</div>
      {shippingReviewBills.map(bill => <div key={bill.id} className="mt-2 pt-2 text-xs" style={{ borderTop: '1px solid #e2e8f0', color: '#0f172a' }}>
        <div className="flex flex-wrap items-center gap-2"><strong>{bill.vendor_name} · {bill.bill_number || 'Unnumbered bill'}</strong><time style={{ color: '#475569' }}>{niceDate(bill.bill_date)}</time>
          <button type="button" className={tableStyles.textButton} onClick={() => { setPanel(null); showBillInList(bill); if (canManage) openValidationFor(bill); }}>{canManage ? 'Open validation' : 'Open bill'}</button></div>
        <ul className="mt-1 list-disc pl-4" style={{ color: '#1e293b' }}>{bill.price_check.flags.filter(flag => flag.code?.startsWith('shipment_') && !flag.code.startsWith('shipment_inbound_')).map((flag, index) => <li key={index}>{flag.text}</li>)}</ul>
      </div>)}
    </div>}
    {canView && panel !== 'weightcheck' && extraWaiting.length > 0 && <div className={tableStyles.drawerFlush} id="nt-bills-box-extra" hidden={box !== 'extra'}>
      <ExtraAnswersList bills={bills} ready={!!(data && data.extras_ready)} canManage={canManage} onOpen={function (b) { showBillInList(b); }} /></div>}{/* v55.83-AJH */}
    {panel === 'nextrade' && <NextradeBillsPanel userProfile={userProfile} isSuperAdmin={isSuperAdmin} cats={cats} onClose={function () { setPanel(null); }} />}{/* v55.83-XX — grouped by the Bills categories; Pay ▸ chooser */}
    {panel === 'repeating' && <RepeatingBillsPanel userProfile={userProfile} canManage={canManage} cats={cats} toast={toast} onClose={function () { setPanel(null); }} onChanged={load} />}
    {panel === 'rules' && <PriceRulesPanel api={api} toast={toast} onClose={function () { setPanel(null); }} onChanged={load} />}
    {/* v55.83-SJ — what we owe by age + bills on the books before they are paid */}
    {panel === 'reports' && <PayablesPanel bills={(data && data.bills) || []} userId={userProfile && userProfile.id} />}
    {panel === 'reports' && <BillReportsPanel api={api} onClose={function () { setPanel(null); }} />}
    {/* v55.83-WT — read-only: it is given the list already loaded here and opens bills / wires with the read-only viewers */}
    {panel === 'vcredits' && canView && <VendorCreditsPanel userProfile={userProfile} toast={toast} onClose={function () { setPanel(null); }} onChanged={function () { load(); }} />}{/* v55.83-YD */}
    {panel === 'catrules' && canView && <BillCategoryRulesPanel userProfile={userProfile} prefill={rulePrefill} onClose={function () { setPanel(null); setRulePrefill(null); }} onChanged={function () { load(); }} />}
    {panel === 'duplicates' && canView && <DuplicateBillsPanel userProfile={userProfile} onClose={function () { setPanel(null); }} onChanged={function () { load(); }} />}
    {panel === 'payments' && canView && <BillPaymentsReport api={api} onClose={function () { setPanel(null); }} />}{/* v55.83-ZZ */}
    {panel === 'weightcheck' && canWeightCheck && <>
      <WeightCheckPanel bills={bills} toast={toast} openDoc={openDoc} wirePreset={wcWire} onClose={function () { setPanel(null); }} />
    </>}{/* v55.83-XB */}
    {panel === 'statement' && canView && <VendorStatementPanel bills={bills} payments={payments} enrichWarnings={(data && data.enrich_warnings) || []} userProfile={userProfile} onClose={function () { setPanel(null); }}
      onOpenBill={function (f) { setPeekBill(f); }} onOpenWire={function (w) { setWireQuick(w); }} />}

    {/* v55.83-QS (Max, Nov 8 01:02: "the import bills is not working... nothing
        happens") — status lines (reading, multi-import results, mailbox scan,
        🩺 diagnostics) used to render ONLY inside an open bill editor, so most
        of them were never visible. Now they always show here. */}
    {(reading || (importNotes.length > 0 && !(editing && editing._imported))) && <div className="rounded-xl p-3 mb-3" style={{ background: '#f0f9ff', border: '1px solid #7dd3fc' }}>
      <div className="flex gap-2 items-center mb-1">
        <span className="text-xs font-extrabold" style={{ color: '#0c4a6e' }}>{reading ? '⏳ Working… (reading a document can take up to a minute — keep this tab open)' : '📋 Result'}</span>
        <div className="flex-1" />
        {!reading && <button onClick={function () { setImportNotes([]); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#e0f2fe', color: '#0c4a6e' }}>✕ clear</button>}
      </div>
      {importNotes.map(function (ln, li) { return <div key={li} className="text-[11px] py-0.5" style={{ color: '#0f172a', whiteSpace: 'pre-wrap' }}>{ln}</div>; })}
    </div>}



    {editing && !editing.id && <div id="nt-bill-editor" className="rounded-xl p-3 mb-3" style={{ background: '#eff6ff', border: '1px solid #bfdbfe' }}>
      <div className="text-xs font-extrabold mb-2" style={{ color: '#1e3a8a' }}>{editing.id ? 'Edit bill' : (editing._imported ? '📷 Imported bill — CHECK every field before saving' : 'New bill')}</div>
      {pagesBox}
      {editing._imported && importNotes.length > 0 && <div className="text-[11px] rounded-lg p-2 mb-2" style={{ background: '#ffedd5', color: '#431407', border: '1px solid #fdba74' }}>{importNotes.join(' ')}</div>}
      {editing._imported && pricePreview && <PriceCheckBox check={pricePreview} status={pricePreview.status} onRules={function () { setPanel('rules'); }} />}
      {editing._imported && Array.isArray(editing.lines) && editing.lines.length > 0 && <div className="rounded-lg p-2 mb-2" style={{ background: '#ffffff', border: '1px solid #bfdbfe' }}>
        <div className="text-[11px] font-extrabold mb-1" style={{ color: '#1e3a8a' }}>{'Lines read from the bill (' + editing.lines.length + ') — saved with the bill; open it afterwards to fix any line. The Hub checks the prices on save.'}</div>
        <table className="w-full text-[11px]"><tbody style={{ color: '#0f172a' }}>
          {editing.lines.map(function (l, i) { return <tr key={i} style={{ borderTop: '1px solid #f1f5f9' }}>
            <td className="pr-2" style={{ color: '#64748b' }}>{i + 1}</td><td className="pr-2 font-bold">{l.description}</td><td className="pr-2 text-right">{l.qty != null ? Number(l.qty).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + (l.unit || '') : ''}</td>
            <td className="pr-2 text-right">{l.unit_price != null ? '@ $' + l.unit_price : ''}</td><td className="text-right font-bold">{l.amount != null ? '$' + fmt(l.amount) : ''}</td></tr>; })}
          <tr style={{ borderTop: '2px solid #cbd5e1' }}><td /><td className="font-extrabold">Lines total</td><td /><td /><td className="text-right font-extrabold" style={{ color: Math.abs(editing.lines.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0) - Number(editing.total_amount || 0)) > 0.01 ? '#b91c1c' : '#065f46' }}>{'$' + fmt(editing.lines.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0))}</td></tr>
        </tbody></table>
      </div>}
      <div className="flex gap-2 flex-wrap items-center">
        <input className={inp} style={{ width: 200 }} placeholder="Vendor *" value={editing.vendor_name || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { vendor_name: e.target.value })); }} />
        <input className={inp} style={{ width: 120 }} placeholder="Bill # *" value={editing.bill_number || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { bill_number: e.target.value })); }} />
        {/* v55.83-RP — type of bill (optional when saving; required to validate) */}
        <select className={inp} style={{ width: 175 }} value={editing.bill_type || ''} title={editing.bill_type && SRC_WORDS[editing.bill_type_source] ? SRC_WORDS[editing.bill_type_source] : 'Type of bill — required before it can be validated'} onChange={function (e) { setEditing(Object.assign({}, editing, { bill_type: e.target.value, bill_type_source: 'manual' })); }}>
          <option value="">type of bill…</option>
          {BILL_TYPES.map(function (t) { return <option key={t} value={t}>{BILL_TYPE_LABEL[t]}</option>; })}
        </select>
        {/* v55.83-RL (Max, Nov 9 12:20: "check box if outbound or inbound -- if inbound release number not necessary but a reference
            number is necessary. if outbound then release number is necessary and reference number is not") */}
        <span className="flex gap-1 items-center" title="Outbound needs the release #; inbound needs the reference">
          {BILL_DIRECTIONS.map(function (k) { return [k, BILL_DIRECTION_LABEL[k]]; }).map(function (d0) {
            var onD = editing.shipment_direction === d0[0];
            return <button key={d0[0]} type="button" onClick={function () { setEditing(Object.assign({}, editing, { shipment_direction: onD ? null : d0[0], direction_source: 'manual' })); }} className="px-2 py-1 rounded text-[10px] font-extrabold"
              style={onD ? { background: '#1e293b', color: '#ffffff' } : { background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1' }}>{d0[1]}</button>;
          })}
        </span>
        <input className={inp} style={{ width: Math.min(420, Math.max(150, 30 + String(editing.release_number || '').length * 8)), maxWidth: '100%', borderColor: editing.shipment_direction === 'outbound' && !editing.release_number ? '#f87171' : undefined }} placeholder={'Release #' + (editing.shipment_direction === 'outbound' ? ' *' : '')} title="The release this bill belongs to, needed for OUTBOUND bills. More than one release: put a comma between them, or use “Add another release” below." value={editing.release_number || ''} onChange={function (e) { var rv = e.target.value; setEditing(Object.assign({}, editing, { release_number: rv }, directionWhileTyping(editing, rv))); }} />
        <input className={inp} style={{ width: 140, borderColor: editing.shipment_direction === 'inbound' && !editing.other_reference ? '#f87171' : undefined }} placeholder={'Reference (BOL / PO…)' + (editing.shipment_direction === 'inbound' ? ' *' : '')} title="Any other reference on the bill besides the bill # and release # — needed for INBOUND bills (v55.83-RL)" value={editing.other_reference || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { other_reference: e.target.value })); }} />
        <input className={inp} type="number" step="0.01" style={{ width: 120 }} placeholder="Amount *" value={editing.total_amount || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { total_amount: e.target.value })); }} />
        <label className="text-[10px] font-bold text-slate-600">Bill date<input className={inp + ' ml-1'} type="date" value={editing.bill_date || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { bill_date: e.target.value })); }} /></label>
        <label className="text-[10px] font-bold text-slate-600">Date of service<input className={inp + ' ml-1'} type="date" value={editing.service_date ?? billServiceDate(editing) ?? ''} onChange={function (e) { setEditing({ ...editing, service_date: e.target.value }); }} /></label>
        <label className="text-[10px] font-bold text-slate-600">Due<input className={inp + ' ml-1'} type="date" value={editing.due_date || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { due_date: e.target.value })); }} /></label>
        {cats ? <span className="inline-flex items-center gap-1">
          <select className={inp} style={{ width: 170 }} value={editing.category || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { category: e.target.value, category_rule_id: null })); }}>
            <option value="">category…</option>
            {cats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
            {editing.category && !cats.some(function (c) { return c.key === editing.category; }) && <option value={editing.category}>{editing.category}</option>}
          </select>
          {!addingCat && <button onClick={function () { setAddingCat(true); }} title="Add a new category" className="px-2 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>＋</button>}
          {addingCat && <span className="inline-flex items-center gap-1">
            <input className={inp} style={{ width: 130 }} placeholder="new category…" value={newCatB} onChange={function (e) { setNewCatB(e.target.value); }} />
            <button onClick={addCatB} disabled={busy || newCatB.trim().length < 2} className="px-2 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || newCatB.trim().length < 2) ? 0.5 : 1 }}>add</button>
            <button onClick={function () { setAddingCat(false); setNewCatB(''); }} className="px-1.5 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>✕</button>
          </span>}
        </span> :
        <input className={inp} style={{ width: 160 }} placeholder="Category (e.g. Freight)" value={editing.category || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { category: e.target.value, category_rule_id: null })); }} />}
        {/* v55.83-QB/QY (Max): another company pays this bill for us — RTM Capital (outside service) or NextTrade Industries (Texas warehouse) */}
        <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#9d174d' }} title="Another company pays this bill for us (RTM Capital, NextTrade Industries). It is tracked here but stays OUT of what-we-owe totals and cash forecasts. Link it to the payment you send that company: All Transactions → 🔗 on the money-out → 🏢 Payment to a paid-through company.">
          🏢 Paid via
          <select value={editing.paid_via || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { paid_via: e.target.value || null })); }} className="px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light">
            <option value="">— we pay it directly —</option>
            {parties.map(function (p0) { return <option key={p0.name} value={p0.name}>{p0.name}</option>; })}
          </select></label>
        <input className={inp} style={{ width: 220 }} placeholder="Notes" value={editing.notes || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { notes: e.target.value })); }} />
        <BillOrders api={api} mode="edit" bill={editing} lines={editing.id ? null : editing.lines} canManage={canManage} onChange={changeOrders} />
        {dupBlockBox}<button onClick={saveBill} disabled={busy} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>Save</button>
        <button onClick={function () { setEditing(null); }} className="px-3 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>Cancel</button>
      </div>
    </div>}


    <div id="nt-bills-results" style={{ scrollMarginTop: 72 }} />
    {panel !== 'weightcheck' && !oneBill && <div className={tableStyles.listLine}>
      {searching ? <span role="status" data-testid="bill-search-result" className={tableStyles.resultCount} data-none={shown.length ? undefined : 'true'}>
        {shown.length ? <><b>{shown.length + (shown.length === 1 ? ' bill' : ' bills') + ' found for “' + String(billQ).trim() + '”'}</b>{', looking in every tab' + (shippingReviewBills.length ? ' (' + shippingReviewBills.length + ' of them also in Shipping to review)' : '')}</>
          : <><b>{'No bill matches “' + String(billQ).trim() + '” in any tab.'}</b>{' Check the number' + (filtersOn ? ', or press Reset filters to clear the other filters.' : '.')}</>}
      </span> : <span role="status" className={tableStyles.resultCount}><b>{data ? shown.length + (shown.length === 1 ? ' bill' : ' bills') : loadErr ? 'Bills unavailable' : 'Loading bills…'}</b></span>}
      {filtersOn > 0 && <span className={tableStyles.resultCount}>{filtersOn + (filtersOn === 1 ? ' filter is on' : ' filters are on')}</span>}
      {billQ && <button type="button" className={tableStyles.textButton} onClick={function () { setBillQ(''); }}>Clear search</button>}
      {filtersOn > 0 && <button type="button" className={tableStyles.textButton} onClick={resetFilters}>Reset filters</button>}
      <span className={tableStyles.listSwitches}>
        {listView === 'grouped' && !searching && vendorGroups.length > 1 && <>
          <button type="button" className={tableStyles.textButton} onClick={function () { var next = {}; vendorGroups.forEach(function (group) { next[group.key] = true; }); setOpenVendors(next); }}>Expand vendors</button>
          <button type="button" className={tableStyles.textButton} onClick={function () { setOpenVendors({}); }}>Collapse vendors</button>
        </>}
        <button type="button" className={tableStyles.textButton} aria-pressed={fullList} onClick={toggleFullList} title={fullList ? 'Put the list back in a box that scrolls inside the page' : 'Open the whole list on the page — no scrolling inside a box'}>{fullList ? 'Fit list to screen' : 'Show full list'}</button>
      </span>
    </div>}
    {panel !== 'weightcheck' && (!oneBill || oneRow) && <BillsTableViewport full={fullList || !!oneBill} onToggleFull={oneBill ? null : toggleFullList}>
      <table className={tableStyles.table + ' w-full text-xs text-left'}>
        <colgroup><col /><col className={tableStyles.colBill} /><col className={tableStyles.colDate} /><col className={tableStyles.colRef} /><col className={tableStyles.colAmount} /><col className={tableStyles.colPaid} /><col className={tableStyles.colOpen} /><col className={tableStyles.colStatus} /><col className={tableStyles.colGo} /></colgroup>
        <thead><tr>
          {th([['Vendor', 'vendor']])}{th([['Bill #', 'bill_number']])}{th([['Bill date', 'bill_date'], ['Due', 'due']])}
          <th scope="col">Release or reference</th>{th([['Amount', 'amount']], true)}<th scope="col" className={tableStyles.num}>Paid</th>{th([['Still open', 'open']], true)}
          {th([['Status', 'payment'], ['Validation', 'validation']])}<th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {renderBillList(function (b) {
            const direction = billShipmentDirection(b);
            const release = direction === 'outbound' ? (b.shipment_release || b.release_number) : null;
            const severalFound = (b.shipment_releases_found || []).length > 1 && canManage && b.record_status === 'active' && b.validation_status !== 'validated' ? b.shipment_releases_found : null; // its booking stands on more than one order
            const reference = shownReference(b);
            const suggestion = releaseSuggestion?.billId === b.id && releaseSuggestion.path === b.attachment_path ? releaseSuggestion : null;
            const canCheckInvoice = !release && direction === 'outbound' && canManage && b.record_status === 'active' && !!b.attachment_path;
            const otherRef = direction !== 'inbound' ? b.other_reference : null; // any other number on the bill
            const actions = billActions(b, { canManage: canManage, payNt: b.nextrade_bill === true && payableIds([b]).length > 0, hasPayment: paysOf(b.id).some(function (p0) { return !p0.voided; }), canWrite: chatsAreReady() && !(oneBill && oneBill.note && oneBill.id === b.id && b.record_status === 'active') });
            const main = mainAction(b, actions); const bar = barActions(actions, main);
            const due = dueLine(b, TODAY); const block = statusBlock(b); const valid = validationLine(b, isPayrollAutoValidated(b)); const price = priceLine(b);
            const facts = vendorFacts(b, { category: b.category ? (catLabelOf[b.category] || b.category) : '', categoryTitle: b.category_source === 'rule' ? 'Category set by a bill category rule (Bills → Tools → Category rules). Change it on the bill and it becomes yours.' : 'Category',
              type: plainWord(BILL_TYPE_LABEL[b.bill_type]), typeTitle: SRC_WORDS[b.bill_type_source] || 'Type of bill', direction: direction === 'inbound' ? 'Inbound' : direction === 'outbound' ? 'Outbound' : direction ? 'Operational' : '', directionTitle: SRC_WORDS[b.direction_source] || '' });
            var dupOn = b.record_status === 'active' && !!b.dup_flag; var dupStrong = dupOn && b.dup_flag.level === 'strong'; // v55.83-SV
            const dupUnlikely = dupOn && b.dup_flag.level === 'unlikely';
            const dupBackground = dupUnlikely ? '#fef9c3' : (dupStrong ? '#e9d5ff' : '#f3e8ff');
            const dupColor = dupUnlikely ? '#713f12' : '#3b0764';
            const dupBorder = dupUnlikely ? '#a16207' : '#7e22ce';
            const dupLabel = dupUnlikely ? 'Unlikely duplicate' : (dupStrong ? 'Likely duplicate' : 'Possible duplicate');
            const warehouseEvidence = shipmentEvidenceText(b);
            const serviceDate = billServiceDate(b);
            return <React.Fragment key={b.id}>
              <tr id={'bill-row-' + b.id} className={tableStyles.billLine} data-line="bill" data-opened={expanded === b.id ? 'true' : undefined}>
                <td><bdi className={tableStyles.vendorName}>{b.vendor_name}</bdi>
                  <div className={tableStyles.sub}>{facts.map(function (f, i) { return <span key={i} title={f.title || undefined} data-tone={f.tone}>{(i ? ' · ' : '') + f.text}</span>; })}</div>
                  {Array.isArray(b.payroll_reasons) && b.payroll_reasons.length > 0 && <div className={tableStyles.sub} data-tone="bad">{'Payroll: ' + b.payroll_reasons.join(' · ')}</div>}</td>
                <td data-label="Bill #">{b.bill_number || '—'}</td>
                <td data-label="Bill date">{b.bill_date ? niceDate(b.bill_date) : '—'}<div className={tableStyles.sub} data-tone={due.late ? 'bad' : undefined}>{due.text}{due.late && <div>{due.late}</div>}</div></td>
                <td data-label="Release or reference">{release ? (b.attachment_path ?
                  <button type="button" className={tableStyles.invoiceLink} onClick={function () { openDoc(b.attachment_path); }}
                    title={(b.shipment_release_source || 'Bill') + ' · Open this invoice'} aria-label={'Open invoice for release ' + release}>{release}</button> :
                  <span title="No invoice attached">{release}</span>) :
                  severalFound ?
                    <button type="button" className={tableStyles.textButton} disabled={busy || !!editing} title={'Its booking or container is on ' + severalFound.join(', ') + '. Open the bill and pick.'}
                      onClick={function () { closePanels(); setExpanded(b.id); setEditing(Object.assign({}, b)); }}>{'Pick from ' + severalFound.length + ' orders'}</button> :
                  canCheckInvoice ?
                    <button type="button" className={tableStyles.textButton} disabled={!!checkingRelease || busy || reading || !!editing}
                      title={suggestion ? suggestion.source + ' · ' + suggestion.number : 'Look for the release number in the attached invoice'} onClick={function () {
                        if (!suggestion) { checkAttachedRelease(b); return; }
                        closePanels();
                        setExpanded(b.id);
                        setEditing({ ...b, release_number: suggestion.number });
                      }}>{suggestion ? 'Review release' : checkingRelease === b.id ? 'Checking…' : 'Check invoice'}</button> :
                    direction === 'inbound' ? <span title="Load number or reference">{reference || '—'}</span> : <span title={reference ? 'Load number or reference' : otherRef ? 'Other reference' : undefined}>{reference || otherRef || '—'}</span>}
                  {(release || canCheckInvoice) && otherRef && <div className={tableStyles.sub} title="Other reference">{otherRef}</div>}
                  {direction === 'inbound' && <div className={tableStyles.sub} title={typeof b.shipment_bonded === 'boolean' ? 'Confirmed by the NT Warehouse receipt' : 'No warehouse receipt says it yet'}>{b.shipment_bonded === true ? 'Bonded' : b.shipment_bonded === false ? 'Not bonded' : 'Bond not confirmed'}</div>}</td>
                <td className={tableStyles.num} data-label="Amount">${fmt(b.total_amount)}{data && data.extras_ready && b.extra && b.record_status === 'active' ? <div className={tableStyles.sub} data-tone={b.extra.answer ? undefined : 'bad'} title={'The estimate was ' + centsText(b.extra.estimateCents)}>{'+' + centsText(b.extra.extraCents)}<div>{b.extra.answer ? (b.extra.answer.answer === 'customer' ? 'customer paid' : 'KTC paid') : 'who paid it?'}</div></div> : null}</td>
                <td className={tableStyles.num} data-label="Paid">${fmt(b.paid)}{paidByLinks(b)}</td>
                <td className={tableStyles.openAmount} data-label="Still open">${fmt(b.open)}</td>
                <td className={tableStyles.statusCell}><span className={tableStyles.block} data-tone={block.tone}>{block.text}</span>{wireUnder(b)}
                  {valid && <div className={tableStyles.sub} data-tone={valid.tone} title={validTitle(b)}>{valid.text}</div>}
                  {price && <div className={tableStyles.sub} data-tone={price.tone} title={((b.price_check && b.price_check.flags) || []).map(function (f) { return f.text; }).join('\n') || undefined}>{price.text}</div>}</td>
                <td className={tableStyles.rowActions}><div className={tableStyles.go}>
                  {main && actionButton(main, b, tableStyles.rowMain, true)}
                  <button type="button" className={tableStyles.rowView} aria-expanded={expanded === b.id} onClick={function () { setExpanded(expanded === b.id ? null : b.id); }} title={b.attachment_path ? 'Open the bill: the actual document, what the Hub read from it, and every other button' : 'Open the bill and every other button — no file is attached yet'}>{expanded === b.id ? 'Close' : 'View'}</button>
                </div></td>
              </tr>
              {/* v55.83-RV (Max 22:47: "the validation section should go BELOW the actual bill ... so we are not scrolling all the way up")
                  — validate / pay / dispute / edit / void open right under the bill they are for */}
              {dupOn && <tr><td colSpan={BILL_COLUMN_COUNT} className={tableStyles.warnLine} style={{ background: dupBackground, color: dupColor, boxShadow: 'inset 4px 0 0 ' + dupBorder }}><div>
                <div><b>{dupLabel + ', check before paying.'}</b>{b.dup_flag.reasons.map(function (r1, i1) { return <div key={i1}>{r1}</div>; })}{(warehouseEvidence || serviceDate) && <div>{['Date of service ' + (serviceDate ? niceDate(serviceDate) : 'not recorded') + '.', warehouseEvidence].filter(Boolean).join(' ')}</div>}</div>
                {canManage && (dupAsk && dupAsk.id === b.id ? <span className={tableStyles.warnForm}>
                  {b.dup_flag.others.length > 1 && <select aria-label="Bill to compare" value={dupAsk.otherId} onChange={e => setDupAsk({ ...dupAsk, otherId: e.target.value })} className={inp}>
                    <option value="">Choose the other bill</option>
                    {b.dup_flag.others.map(id => {
                      const other = bills.find(bill => bill.id === id);
                      return <option key={id} value={id}>{other ? [other.vendor_name, other.bill_number, other.bill_date, other.other_reference].filter(Boolean).join(' · ') : id}</option>;
                    })}
                  </select>}
                  <input value={dupAsk.reason} onChange={e => setDupAsk({ ...dupAsk, reason: e.target.value })} placeholder="Why are these different bills? (required — it is kept on record)" className="nt-light px-2 py-1 rounded-lg text-[12px]" style={{ minWidth: 'min(20rem, 100%)', flex: 1, background: '#ffffff', color: '#0f172a', border: '1px solid ' + dupBorder }} />
                  <button type="button" onClick={function () { dismissDup(b); }} disabled={busy || !dupAsk.otherId} className={tableStyles.primary}>Record: not a duplicate</button>
                  <button type="button" onClick={function () { setDupAsk(null); }} className={tableStyles.control}>Cancel</button>
                </span> : <button type="button" onClick={function () { setDupAsk({ id: b.id, otherId: b.dup_flag.others.length === 1 ? b.dup_flag.others[0] : '', reason: '' }); }} className={tableStyles.control}>These are different bills</button>)}
              </div></td></tr>}
              {/* v55.83-ZP (Max 26 Nov: "if we find a charge for 45250 that is a bill for partner fee. should be placed in the correct column") — said, never set by itself */}
              {pfLike[b.id] && <tr><td colSpan={BILL_COLUMN_COUNT} className={tableStyles.warnLine} style={{ background: '#fff7ed', color: '#7c2d12', boxShadow: 'inset 4px 0 0 #c2410c' }}><div>
                <span><b>Looks like the monthly partner fee.</b>{' Same vendor and amount as bill #' + (pfLike[b.id].bill_number || '?') + ', which is a partner fee. This one has no category, so it is not in the partner-fee column.'}</span>
                <span className={tableStyles.warnForm}>
                  {canManage ? <button type="button" onClick={function () { var lk = pfLike[b.id]; closePanels(); setEditing(Object.assign({}, b, { category: lk.category, category_rule_id: null })); toast.success('Category set to “' + (catLabelOf[lk.category] || lk.category) + '” in the editor — check it and press Save.'); setTimeout(function () { try { var ed3 = document.getElementById('nt-bill-editor'); if (ed3) { ed3.scrollIntoView({ behavior: 'smooth', block: 'start' }); } } catch (eS3) {} }, 60); }} className={tableStyles.control}>Set as partner fee</button> : null}
                  {canView ? <button type="button" onClick={function () { var lk = pfLike[b.id]; setRulePrefill({ name: (b.vendor_name || 'Vendor') + ' monthly partner fee', vendor_match: b.vendor_name || '', amount_exact: Number(b.total_amount) || null, category: lk.category, n: Date.now() }); setPanel('catrules'); }} title="Opens Category rules with this vendor, this exact amount and the partner-fee category filled in — nothing is saved until you press Save rule" className={tableStyles.control}>Make it a rule</button> : null}
                </span>
              </div></td></tr>}
              {/* View opens the bill and, right under its line, every other button it has: in one row, Void and Delete apart */}
              {expanded === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className={tableStyles.barCell}><div className={tableStyles.actionBar} role="group" aria-label={'Bill ' + (b.bill_number || '') + ' actions'} data-testid="bill-actions">
                {canManage && b.bank_payment_needs_validation && b.record_status === 'active' && b.open > 0.005 && <span title="Only validated bills can be paid, from a bank line the same as on a wire (Max, 10 Dec). Validate this bill first.">Pay: validate first</span>}
                {bar.left.map(function (k) { return actionButton(k, b, tableStyles.control); })}
                <div className={tableStyles.apart}>{bar.right.map(function (k) { return actionButton(k, b, tableStyles.danger); })}</div>
              </div></td></tr>}
              {validating && validating.bill.id === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-1" style={{ background: '#ffffff' }}>
<div className="hub-light rounded-xl p-4 mb-3" style={{ background: '#ffffff', border: '1px solid #cbd5e1', color: '#0f172a' }}>
      {/* v55.83-AEL (Max 7 Dec: "I really need this easier on the eyes, more user friendly") — a light, calm box: white, dark text, clear
          spacing; the issues come first as readable cards, each answered right under it; no Tailwind bg-white / text-slate-* here (AEK). */}
      <div className="flex items-start justify-between gap-2"><div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', marginBottom: 4 }}>Validate: {validating.bill.vendor_name} {validating.bill.bill_number ? '· ' + validating.bill.bill_number : ''} — ${fmt(validating.bill.total_amount)}</div><button onClick={closeV} title="Close this panel — what you entered is kept" className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>✕ Close</button></div>
      {(function () {
        var ckS = validating.checks || {}; var nI = vIssueOpen ? vIssueFlags.length : 0; var leftI = vIssueOpen ? vIssueMissing.length : 0;
        return <ValidateStepBar steps={[
          { n: 1, label: 'Look at what the Hub found', done: !validating.checking && leftI === 0, detail: validating.checking ? 'Checking the Warehouse order…' : nI ? (nI - leftI) + ' of ' + nI + ' issues answered' : 'No issues found' },
          { n: 2, label: 'Bill type & direction', done: !!(validating.btype && validating.dir), detail: [validating.btype ? BILL_TYPE_LABEL[validating.btype] : 'type?', validating.dir ? BILL_DIRECTION_LABEL[validating.dir] : 'direction?'].join(' · ') },
          { n: 3, label: 'Your three checks', done: !!(ckS.matches_records && ckS.goods_received && ckS.charges_accurate), detail: [ckS.matches_records, ckS.goods_received, ckS.charges_accurate].filter(Boolean).length + ' of 3 ticked' },
          { n: 4, label: 'Mark validated', done: false, detail: vStillNeeded(ckS).length ? vStillNeeded(ckS).length + ' thing(s) still needed' : 'Ready — press ✓ Mark validated' },
        ]} />;
      })()}
      <div style={{ fontSize: 11, color: '#475569', margin: '0 0 4px' }}>Everything you enter is saved as you go. Confirm a check only if you really did it — your name and the time are kept on the audit trail.</div>
      <VStepHead n={1} title="Look at what the Hub found" hint="the Warehouse order, the estimates, and each issue — answer every issue right under it" done={!validating.checking && (!vIssueOpen || vIssueMissing.length === 0)} />
      {validating.checking && <div data-testid="validate-checking" style={{ fontSize: 12, color: '#475569', margin: '4px 0' }}>{validating.dir === 'inbound' ? 'Looking for the load in the warehouse…' : 'Checking this bill against the Warehouse order…'}</div>}
      {!vIssueOpen && !validating.checking && !(validating.bill.price_check && ((validating.bill.price_check.shipment_orders || []).length || (validating.bill.price_check.shipment_comparisons || []).length)) && <div style={{ fontSize: 12, color: '#065f46', fontWeight: 700, margin: '4px 0' }}>✓ The Hub found no issue on this bill.</div>}
      {((['shipping', 'trucking', 'other_services', 'bonded_brokerage'].includes(validating.btype) && !['inbound', 'operational'].includes(validating.dir)) || (validating.bill.price_check?.shipment_orders || []).length > 0 || (validating.bill.price_check?.shipment_comparisons || []).length > 0) && <div className="mt-1 rounded-lg p-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', color: '#0f172a', fontSize: 12 }}>
        <div className="flex flex-wrap items-center gap-2">
          <strong style={{ color: '#0f172a', fontSize: 13 }}>Warehouse order and shipping costs</strong>
          <button type="button" disabled={busy || validating.checking} onClick={() => checkValidationShipping(false)} className="rounded-lg px-2 py-1 font-bold disabled:opacity-50" style={{ background: '#ffffff', color: '#1e293b', border: '1px solid #94a3b8' }}>{(validating.bill.price_check?.shipment_orders || []).length ? '↻ Compare again' : '🔎 Find the Warehouse order & compare costs'}</button>
        </div>
        {/* v55.83-AEF (Max 7 Dec: "what does this check shipping costs really do.. or even the flag for review") — said in plain words */}
        <BillOrders api={api} mode="validate" bill={{ ...validating.bill, bill_type: validating.btype || validating.bill.bill_type, shipment_direction: validating.dir || validating.bill.shipment_direction }} canManage={canManage} onAdded={function (j) { releasesAdded(validating.bill.id, j); }} />
        <div className="mt-2"><ShipmentCompareTable check={validating.bill.price_check || {}} /></div>
        {/* AEL — "Flag for review" no longer dominates: a quiet link opens it */}
        {!validating.flagOpen ? <button type="button" onClick={function () { setValidating(function (v0) { return v0 ? Object.assign({}, v0, { flagOpen: true }) : v0; }); }} className="mt-2" style={{ background: 'none', border: 'none', padding: 0, color: '#1d4ed8', fontSize: 11, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>⚑ Something else wrong (a new charge, a freight issue)? Flag it for review…</button>
          : <div className="mt-2 flex flex-wrap items-center gap-2">
            <input className={inp} aria-label="Shipping issue" placeholder="Describe a new charge or a freight issue" value={validating.shipping_issue || ''} onChange={event => { const shipping_issue = event.target.value; setValidating(current => current ? { ...current, shipping_issue } : current); }} />
            <button type="button" disabled={busy || String(validating.shipping_issue || '').trim().length < 10} onClick={() => checkValidationShipping(true)} className="rounded-lg px-2 py-1 font-bold disabled:opacity-50" style={{ background: '#ffffff', color: '#92400e', border: '1px solid #d97706' }}>⚑ Flag for review</button>
          </div>}
        <details className="mt-2" style={{ fontSize: 11, color: '#475569' }}><summary style={{ cursor: 'pointer', fontWeight: 700, color: '#334155' }}>What do these buttons do?</summary>
          <p className="mt-1" style={{ fontSize: 11, color: '#475569' }}><b>Find the Warehouse order &amp; compare costs</b> looks up this bill’s release # (or the container / invoice # in “Warehouse ref”) in the Warehouse orders, then compares what is billed with the Hub estimate and the Warehouse estimate. It changes nothing on the bill except the list of issues below. Run it again after you correct the release #.</p>
          <p className="mt-1" style={{ fontSize: 11, color: '#64748b' }}><b>⚑ Flag for review</b> is for a problem the Hub did not catch (a new charge, a freight issue). What you type is added to this bill as an issue: the bill shows in Work Feed (“Price and shipping flags on bills”) and in the shipping list of 💸 Bills → Warehouse check, the flag is kept on the audit trail and on Watch, and the bill cannot be validated until that issue is answered below. It does not dispute the bill, hold a wire or contact the vendor.</p>
        </details>
      </div>}
      {((validating.btype === 'trucking' && validating.dir === 'inbound' && !isNexpac(validating.bill.vendor_name)) || !!validating.bill.price_check?.inbound) &&
        <InboundLoadBox check={validating.bill.price_check || {}} canRun={canManage && (validating.btype === 'trucking' || !validating.btype) && (validating.dir === 'inbound' || !validating.dir) && validating.bill.validation_status !== 'validated'} busy={busy || validating.checking} onCheck={checkValidationInbound}
          reference={validating.warehouse_reference || ''} onReference={function (v) { setV({ warehouse_reference: v }); }} />}
      {/* v55.83-AEL — the issues as readable cards; RIGHT UNDER EACH ONE: ✓ Validated / ✗ Disputed + exactly why */}
      {vIssueOpen ? <IssueDecisions flags={vIssueFlags} decisions={validating.issue_decisions || {}} legacyNotes={validating.price_notes || {}} meName={userProfile && userProfile.name} disabled={busy}
        onDraft={function (k, val) { var pn = Object.assign({}, validating.price_notes || {}); pn[k] = val; setV({ price_notes: pn }); }} onBlur={flushV}
        ruleNotes={((validating.flags ? null : validating.bill.price_check) || {}).notes || []}
        onDecide={function (k, d) {
          var dec = Object.assign({}, validating.issue_decisions || {}); var pn = Object.assign({}, validating.price_notes || {});
          if (d) { dec[k] = d; } else { delete dec[k]; }
          if (d && d.decision === 'validated') { pn[k] = d.note; } else { delete pn[k]; } // the AEF per-issue note = the validated answer
          setV({ issue_decisions: dec, price_notes: pn }, true);
        }}
        onDispute={function (f, k, note) {
          // the EXISTING dispute flow (ticket, follow-up, off the payable totals); a bill already disputed keeps its one ticket
          var dec0 = validating.issue_decisions || {};
          var already = validating.bill.disputed === true || Object.keys(dec0).some(function (x) { return dec0[x] && dec0[x].decision === 'disputed'; });
          if (already) { toast.success('Recorded as disputed — the bill is already disputed; work its ticket.'); return Promise.resolve({ ok: true }); }
          var plain = issuePlainTitle(f);
          return api({ action: 'dispute_bill', id: validating.bill.id, reason: note + ' (issue: ' + plain + ')', issue: { key: k, code: f.code || '', title: plain, text: String(issueTitle(f)).substring(0, 300) } }).then(function (j) {
            if (j && j.ok) { toast.success('✗ Disputed — ticket ' + j.ticket_number + ' opened; the bill is off the payable totals until it is resolved.'); setValidating(function (v0) { return v0 ? Object.assign({}, v0, { bill: Object.assign({}, v0.bill, { disputed: true }) }) : v0; }); }
            return j;
          });
        }} />
        : (validating.bill.price_check_status === 'flagged' || validating.flags) && <div className="mt-2">
        <PriceCheckBox check={validating.flags ? { status: 'flagged', flags: validating.flags } : validating.bill.price_check} status="flagged" resolved={validating.bill.price_resolved_note} />
      </div>}
      {/* v55.83-AET (Max 8 Dec: "and then you have the bill ... the part where it lists the charges, that should be right next to the
          invoice") — the bill itself and the charges read from it, side by side, right under the issues */}
      <div data-testid="validate-bill-and-charges" className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div><div style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', marginBottom: 4 }}>The bill</div><BillDocViewer bill={validating.bill} api={api} toast={toast} canManage={canManage} onChanged={load} /></div>
        <div><div style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', marginBottom: 4 }}>The charges on it</div><BillLinesPanel bill={validating.bill} api={api} toast={toast} canManage={canManage} onChanged={load} hideCheck={true} onRules={function () { setPanel('rules'); }} /></div>
      </div>
      <ExtraQuestion extra={vExtra} context={vExtraQ.context} onReload={vExtraQ.reload} value={validating.extra_answer} disabled={busy} onChange={function (n) { setV({ extra_answer: n }); }} />
      <VStepHead n={2} title="Bill type and direction" hint="pick one of each" done={!!(validating.btype && validating.dir)} />
      {/* v55.83-RP (Max 21:04: "Prior to validation there MUST be a selection of the TYPE of bill and the direction of the bill") */}
      <div className="flex gap-2 items-center mb-2 flex-wrap">
        <span style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', minWidth: 96 }}>Type of bill:</span>
        {BILL_TYPES.map(function (t) { var on = validating.btype === t; return <button key={t} onClick={function () { setV({ btype: t }, true); }} className="px-3 py-1 rounded-lg text-[12px] font-extrabold" style={{ background: on ? '#334155' : '#ffffff', color: on ? '#ffffff' : '#334155', border: '1px solid ' + (on ? '#334155' : (validating.btype ? '#cbd5e1' : '#f87171')) }}>{BILL_TYPE_LABEL[t]}</button>; })}
        <span style={{ fontSize: 11, color: '#64748b' }}>{'(required' + (validating.bill.bill_type && SRC_WORDS[validating.bill.bill_type_source] ? ' — pre-picked: ' + SRC_WORDS[validating.bill.bill_type_source] + ', confirm or change' : '') + ')'}</span>
      </div>
      {/* v55.83-RO (Max 20:54: "we need to know whether a bill is for inbound or outbound and it should be marked during validation") */}
      <div className="flex gap-2 items-center mb-2 flex-wrap">
        <span style={{ fontSize: 12, fontWeight: 800, color: '#0f172a', minWidth: 96 }}>This bill is for:</span>
        {BILL_DIRECTIONS.map(function (k) { return [k, BILL_DIRECTION_LABEL[k]]; }).map(function (o) { var on = validating.dir === o[0]; var sg = !validating.dir && validating.dirSuggest === o[0]; return <button key={o[0]} onClick={function () { setV({ dir: o[0] }, true); }} className="px-3 py-1 rounded-lg text-[12px] font-extrabold" style={{ background: on ? '#1d4ed8' : sg ? '#dbeafe' : '#ffffff', color: on ? '#ffffff' : '#1e3a8a', border: sg ? '2px dashed #1d4ed8' : '1px solid ' + (on ? '#1d4ed8' : (validating.dir ? '#cbd5e1' : '#f87171')) }}>{o[1]}</button>; })}
        <span style={{ fontSize: 11, color: '#64748b' }}>{'(required' + (validating.dirDefault ? ' — pre-picked: ' + validating.bill.vendor_name + ' bills are always ' + validating.dir + ' — click the other one to change it' : (validating.bill.shipment_direction && SRC_WORDS[validating.bill.direction_source] ? ' — pre-picked: ' + SRC_WORDS[validating.bill.direction_source] : '')) + ' — inbound needs a reference #, outbound a release # before it is wired)'}</span>
        {!validating.dir && validating.dirSuggest && <div style={{ flexBasis: '100%' }}><div data-testid="direction-suggested" style={{ maxWidth: 'min(640px, 80vw)', overflowWrap: 'anywhere', fontSize: 12, fontWeight: 800, color: '#1e3a8a' }}>{'Suggested: ' + (validating.dirSuggest === 'inbound' ? 'Inbound' : validating.dirSuggest) + '. Click it to confirm, or pick another.'}</div></div>}
      </div>
      <VStepHead n={3} title="Your three checks" hint="tick each one only if you did it" done={!!((validating.checks || {}).matches_records && (validating.checks || {}).goods_received && (validating.checks || {}).charges_accurate)} />
      <div style={{ marginBottom: 6 }}>
      {[['matches_records', 'The bill matches our system records (PO/shipment/order)'], ['goods_received', 'The goods or services were actually received'], ['charges_accurate', 'The charges are accurate and legitimate']].map(function (c) {
        return <label key={c[0]} className="flex gap-2 items-center py-0.5" style={{ color: '#0f172a', fontSize: 12 }}>
          <input type="checkbox" checked={validating.checks[c[0]] === true} onChange={function (e) { var ch = Object.assign({}, validating.checks); ch[c[0]] = e.target.checked; setV({ checks: ch }, true); }} />{c[1]}</label>;
      })}
      </div>
      <div className="flex gap-2 items-center mt-2 flex-wrap">
        <input className={inp} style={{ width: 170 }} placeholder="Warehouse ref (optional)" value={validating.warehouse_reference || ''} onChange={function (e) { setV({ warehouse_reference: e.target.value }); }} />
        <button disabled={busy} onClick={function () {
          var refv = String(validating.warehouse_reference || '').trim();
          if (refv.length < 2) { toast.error('Type a reference first.'); return; }
          var forBill = validating.bill.id;
          var showMatch = function (m) { setValidating(function (v0) { return v0 && v0.bill.id === forBill ? Object.assign({}, v0, { system_match: m }) : v0; }); };
          showMatch({ reference: refv, asking: true }); setBusy(true);
          api({ action: 'match_reference', reference: refv, direction: validating.dir || undefined }).finally(function () { setBusy(false); }).then(function (j) {
            if (j && j.ok) {
              // Max 24 Dec: inbound bill = what came IN, outbound bill = what goes OUT, never the other way round (inbound-load-entry.js)
              var side = validating.dir || validating.dirSuggest; var mt = warehouseMatch(refv, j, side); var hits = mt.hits; var none = mt.none;
              showMatch({ reference: refv, found: hits.length > 0, hits: hits, none: none });
              if (hits.length) { toast.success('System match: ' + hits[0] + (hits.length > 1 ? ' (+' + (hits.length - 1) + ' more)' : '')); } else { toast.error(none); }
              // an inbound truck: the box in step 1 and the issues follow what was just found (Max 24 Dec)
              if ((j.receipts || []).length && side === 'inbound' && validating.btype === 'trucking' && !isNexpac(validating.bill.vendor_name)) { checkValidationInbound(false, true); }
            } else { showMatch(null); toast.error((j && j.error) || 'Lookup failed.'); }
          }).catch(function () { showMatch(null); toast.error('Lookup failed.'); });
        }} className="px-2 py-1 rounded-lg text-[11px] font-bold disabled:opacity-50" style={{ background: '#ffffff', color: '#0369a1', border: '1px solid #0ea5e9' }}>🔎 Check warehouse</button>
        {/* on its own line and never wider than the screen: it used to be cut off at the edge (Max 24 Dec) */}
        {validating.system_match && <div style={{ flexBasis: '100%' }}><div data-testid="warehouse-ref-answer" className="text-[12px] font-bold" style={{ maxWidth: 'min(640px, 80vw)', whiteSpace: 'normal', overflowWrap: 'anywhere', color: validating.system_match.asking ? '#475569' : validating.system_match.found ? '#065f46' : '#7f1d1d' }}>
          {validating.system_match.asking ? 'Asking the warehouse…' : validating.system_match.found ? '✓ ' + validating.system_match.hits[0] : '✕ ' + validating.system_match.none}</div></div>}
      </div>
      <VStepHead n={4} title="Mark validated" hint="when steps 1–3 are done" done={false} />
      {agreedLabel(validating.bill) && <div className="mt-2 text-[12px] font-bold" style={{ color: '#115e59' }}>💲 {agreedLabel(validating.bill)}{validating.bill.agreed_reduction_contact ? ' — ' + validating.bill.agreed_reduction_contact : ''}</div>}
      <AgreedReductionFields value={validating.agreed || { open: false }} onChange={function (n) { setValidating(function (v0) { return v0 ? Object.assign({}, v0, { agreed: n, err: '' }) : v0; }); }} total={validating.bill.total_amount} />
      <div className="flex gap-2 items-center mt-3 flex-wrap">
        {/* v55.83-RO (Max, Nov 9 20:49: "after i select all and mark save...it does NOT save") — the HOW note was empty, the
            refusal only flashed as a toast. Now the button says exactly what is missing and any refusal shows right here.
            v55.83-AEL — the HOW box is asked ONLY for a bill with no open issue; with issues, the answers under each issue are the record. */}
        {!vIssueOpen && <input className={inp} style={{ width: 380, borderColor: String(validating.notes || '').trim().length < 10 ? '#f87171' : undefined }} placeholder="HOW did you verify it? (required — at least a sentence; goes on the audit trail)" value={validating.notes || ''} onChange={function (e) { setV({ notes: e.target.value }); }} onBlur={flushV} />}
        {(function () {
          var ck0 = validating.checks || {};
          var stillNeeded = vStillNeeded(ck0);
          var missing = stillNeeded.join('; ');
          return <button onClick={function () {
            if (missing) { setValidating(Object.assign({}, validating, { err: 'To validate: ' + missing + '.' })); return; }
            setBusy(true);
            if (vTimer.current) { clearTimeout(vTimer.current); vTimer.current = null; }
            api(Object.assign({ action: 'validate_bill', id: validating.bill.id, checks: validating.checks, notes: vIssueOpen ? '' : validating.notes, shipment_direction: validating.dir, bill_type: validating.btype, price_resolution: vIssueOpen ? composeResolution(vIssueFlags, validating.price_notes || {}) : (validating.price_resolution || ''), warehouse_reference: validating.warehouse_reference || '', system_match: validating.system_match || null }, vIssueOpen ? { price_notes: validating.price_notes || {} } : {}, vIssueOpen ? { issue_decisions: validating.issue_decisions || {} } : {}, vExtra && validating.extra_answer && validating.extra_answer.answer ? { extra_answer: validating.extra_answer, extra_cents: vExtra.extraCents } : {}, validating.agreed && String(validating.agreed.amount || '').trim() ? { agreed_reduction: { amount: validating.agreed.amount, reason: validating.agreed.reason, contact: validating.agreed.contact } } : {})).then(function (j) {
              if (j && j.ok) { toast.success('✓ Validated — recorded on the audit trail with your name' + (vIssueOpen ? ', with your answer on each issue' : '') + '.' + (j.agreed ? ' Amount lowered to $' + Number(j.agreed.to).toFixed(2) + ' (invoiced $' + Number(j.agreed.from).toFixed(2) + ').' : '') + ' It can now go on a wire.'); vRef.current = null; setVSaved(''); setValidating(null); load(); }
              else { if (j && j.extra_needed && j.price_check) { applyValidationPriceCheck(validating.bill.id, { price_check: j.price_check }); } setValidating(function (v0) { return v0 ? Object.assign({}, v0, { err: (j && j.error) || 'Validation refused.', flags: (j && j.price_flags) || v0.flags }) : v0; }); toast.error((j && j.error) || 'Validation refused.'); }
            }).finally(function () { setBusy(false); });
          }} disabled={busy} title={missing ? 'Still needed: ' + missing : 'Record the validation'} className="px-4 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: missing ? '#e2e8f0' : '#047857', color: missing ? '#1e293b' : '#ffffff' }}>✓ Mark validated</button>;
        })()}
        <button onClick={closeV} title="What you entered is kept — finish it later" className="px-3 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>Close — finish later</button>
        {vSaved && <span className="text-[11px] font-bold" style={{ color: /^⛔/.test(vSaved) ? '#b91c1c' : '#065f46' }}>{vSaved}</span>}
      </div>
      {/* v55.83-AEF — everything still needed, always in view (not only in the button's hover text) */}
      {(function () { var sn = vStillNeeded(validating.checks || {}); return sn.length ? <div className="mt-2 rounded-lg px-3 py-2 text-[12px]" style={{ background: '#fff7ed', border: '1px solid #fdba74', color: '#7c2d12' }}><b>{'Still needed before “✓ Mark validated” (' + sn.length + '):'}</b><ul className="list-disc ml-5">{sn.map(function (t, i) { return <li key={i}>{t}</li>; })}</ul></div> : <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: '#ecfdf5', border: '1px solid #6ee7b7', color: '#065f46' }}>✓ Everything is filled in — press “✓ Mark validated”.</div>; })()}
      {validating.err && <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-extrabold" style={{ background: '#fee2e2', border: '1px solid #fca5a5', color: '#7f1d1d' }}>⛔ {validating.err}</div>}
    </div>
              </td></tr>}
              {paying && paying.bill.id === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-1" style={{ background: '#ffffff' }}>
<div className="rounded-xl p-3 mb-3" style={{ background: '#f0fdf4', border: '1px solid #86efac' }}>
      {(function () {
        var pp = paying; var line = pp.line; var amounts = pp.amounts || {};
        var used = (pp.picks || []).reduce(function (t, x) { return t + (Number(amounts[x.id]) || 0); }, 0);
        var left = line ? Math.round((line.remaining - used) * 100) / 100 : 0;
        var pickedIds = {}; (pp.picks || []).forEach(function (x) { pickedIds[x.id] = true; });
        var more = bills.filter(function (x) { return x.bank_payment_eligible && !pickedIds[x.id] && x.record_status === 'active' && x.open > 0.005 && !x.paid_via && !(x.wire_state && x.wire_state.state) && (pp.allVendors || x.vendor_name === pp.bill.vendor_name); }).slice(0, 60);
        return <div className="grid gap-2">
          <div className="text-xs font-extrabold" style={{ color: '#14532d' }}>{'Pay ' + pp.bill.vendor_name + (pp.bill.bill_number ? ' bill ' + pp.bill.bill_number : '') + ' — from a bank line'}</div>
          <div className="text-[11px]" style={{ color: '#166534' }}><b>Step 1.</b> Pick the money-out bank transaction that paid it. A payment cannot be recorded without one. Only bank lines with money still free are listed.</div>
          <div className="flex gap-2 flex-wrap items-center">
            <input className={inp} style={{ width: 200 }} placeholder="search name (e.g. NexPac, RTM)" value={pp.q || ''} onChange={function (e) { setPaying(Object.assign({}, pp, { q: e.target.value })); }} onKeyDown={function (e) { if (e.key === 'Enter') { findLines(pp, pp.q, pp.amountQ); } }} />
            <input className={inp} style={{ width: 120 }} placeholder="amount, e.g. 20000" value={pp.amountQ || ''} onChange={function (e) { setPaying(Object.assign({}, pp, { amountQ: e.target.value })); }} onKeyDown={function (e) { if (e.key === 'Enter') { findLines(pp, pp.q, pp.amountQ); } }} />
            <button onClick={function () { findLines(pp, pp.q, pp.amountQ); }} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>Find</button>
          </div>
          {pp.lines === null && <div className="text-[11px]" style={{ color: '#64748b' }}>Loading bank lines…</div>}
          {pp.lines && pp.lines.length === 0 && <div className="text-[11px]" style={{ color: '#9a3412' }}>No money-out bank line with money still free matches that. Try another name or amount.</div>}
          {pp.lines && pp.lines.length > 0 && <div className="rounded-lg overflow-auto" style={{ border: '1px solid #bbf7d0', maxHeight: 190, background: '#ffffff' }}>
            <table className="w-full text-[11px]"><tbody>{pp.lines.map(function (t) { var on = line && line.id === t.id;
              return <tr key={t.id} onClick={function () { setPaying(refill(pp, t, pp.picks)); }} style={{ cursor: 'pointer', background: on ? '#dcfce7' : '#ffffff', borderTop: '1px solid #f0fdf4' }}>
                <td className="px-2 py-1"><input type="radio" readOnly checked={!!on} /></td><td className="px-2 py-1 whitespace-nowrap">{niceDate(t.date)}</td><td className="px-2 py-1">{t.name}</td>
                <td className="px-2 py-1 text-right whitespace-nowrap">{'$' + fmt(t.amount)}</td><td className="px-2 py-1 text-right whitespace-nowrap font-extrabold" style={{ color: '#047857' }}>{'$' + fmt(t.remaining) + ' free'}</td></tr>; })}</tbody></table></div>}
          {line && <div className="grid gap-1">
            <div className="text-[11px]" style={{ color: '#166534' }}><b>Step 2.</b> The bills this bank line paid. Each bill gets its full open amount until the bank line runs out; the last one is paid partly. You can change any amount.</div>
            <table className="w-full text-[11px]" style={{ background: '#ffffff', border: '1px solid #bbf7d0' }}><tbody>{pp.picks.map(function (x, i) { var a = Number(amounts[x.id]) || 0;
              return <tr key={x.id} style={{ borderTop: '1px solid #f0fdf4' }}><td className="px-2 py-1 font-bold">{x.vendor_name + ' bill ' + (x.bill_number || '—')}</td><td className="px-2 py-1 text-right">{'open $' + fmt(x.open)}</td>
                <td className="px-2 py-1 text-right">$<input className={inp} type="number" step="0.01" style={{ width: 110 }} value={amounts[x.id] === undefined ? '' : amounts[x.id]} onChange={function (e) { var am = Object.assign({}, amounts); am[x.id] = e.target.value; setPaying(Object.assign({}, pp, { amounts: am })); }} /></td>
                <td className="px-2 py-1" style={{ color: a > 0 && a < x.open - 0.005 ? '#9a3412' : '#047857', fontWeight: 700 }}>{a <= 0 ? 'not paid from this line' : (a < x.open - 0.005 ? 'partly paid — $' + fmt(x.open - a) + ' stays open' : 'paid in full')}</td>
                <td className="px-2 py-1 text-right">{i > 0 && <button onClick={function () { setPaying(refill(pp, line, pp.picks.filter(function (y) { return y.id !== x.id; }))); }} className="px-1.5 py-0.5 rounded text-[10px]" style={{ background: '#f1f5f9', color: '#334155' }}>remove</button>}</td></tr>; })}</tbody></table>
            <div className="text-[12px] font-extrabold" style={{ color: left < -0.005 ? '#b91c1c' : '#14532d' }}>{'Bank line $' + fmt(line.remaining) + ' free · using $' + fmt(used) + ' · ' + (left < -0.005 ? 'OVER by $' + fmt(-left) + ' — lower an amount' : (left > 0.005 ? '$' + fmt(left) + ' still free — add more bills below' : 'fully used'))}</div>
            {left > 0.005 && more.length > 0 && <div className="grid gap-1"><div className="text-[11px] font-bold" style={{ color: '#166534' }}>{'Add another bill this bank line paid (' + (pp.allVendors ? 'any vendor' : pp.bill.vendor_name) + '):'}</div>
              <div className="flex gap-1 flex-wrap">{more.map(function (x) { return <button key={x.id} onClick={function () { setPaying(refill(pp, line, pp.picks.concat([x]))); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#ffffff', color: '#14532d', border: '1px solid #86efac' }}>{'+ ' + (x.bill_number || '—') + ' · $' + fmt(x.open) + (pp.allVendors ? ' · ' + x.vendor_name : '')}</button>; })}</div>
              <label className="text-[10px] flex items-center gap-1" style={{ color: '#334155' }}><input type="checkbox" checked={!!pp.allVendors} onChange={function (e) { setPaying(Object.assign({}, pp, { allVendors: e.target.checked })); }} />show other vendors' bills too</label></div>}
            <div className="text-[11px]" style={{ color: '#334155' }}>{'Paid on: ' + niceDate(line.date) + ' (the bank line’s date)'}</div>
          </div>}
          {pp.err && <div className="rounded px-2 py-1.5 text-[12px] font-extrabold" style={{ background: '#fee2e2', border: '1px solid #fca5a5', color: '#7f1d1d' }}>{'⛔ ' + pp.err}</div>}
          <div className="flex gap-2">
            <button onClick={savePayment} disabled={busy || !line || left < -0.005} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || !line || left < -0.005) ? 0.5 : 1 }}>{busy ? 'Saving…' : 'Record payment' + ((pp.picks || []).length > 1 ? 's' : '')}</button>
            <button onClick={function () { setPaying(null); }} className="px-3 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>Cancel</button>
          </div>
        </div>;
      })()}
    </div>
              </td></tr>}
              {disputing && disputing.bill.id === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-1" style={{ background: '#ffffff' }}>
<div className="rounded-xl p-3 mb-3" style={{ background: '#f5f3ff', border: '1px solid #c4b5fd' }}>
      <div className="text-xs font-extrabold mb-1" style={{ color: '#4c1d95' }}>Dispute: {disputing.bill.vendor_name} {disputing.bill.bill_number ? '· ' + disputing.bill.bill_number : ''}</div>
      <div className="text-[11px] mb-2" style={{ color: '#5b21b6' }}>A dispute without a ticket does not exist. This creates a High ticket with a follow-up date; the bill leaves the payable totals until resolved.</div>
      <div className="flex gap-2 items-center flex-wrap">
        <input className={inp} style={{ width: 380 }} placeholder="Reason for the dispute (required)" value={disputing.reason || ''} onChange={function (e) { setDisputing(Object.assign({}, disputing, { reason: e.target.value })); }} />
        <label className="text-[10px] font-bold text-slate-600">Follow-up<input className={inp + ' ml-1'} type="date" value={disputing.follow_up_date || ''} onChange={function (e) { setDisputing(Object.assign({}, disputing, { follow_up_date: e.target.value })); }} /></label>
        <button onClick={function () {
          setBusy(true);
          api({ action: 'dispute_bill', id: disputing.bill.id, reason: disputing.reason, follow_up_date: disputing.follow_up_date }).then(function (j) {
            if (j && j.ok) { toast.success('Disputed — ticket ' + j.ticket_number + ' created.'); setDisputing(null); load(); }
            else { toast.error((j && j.error) || 'Failed.'); }
          }).finally(function () { setBusy(false); });
        }} disabled={busy} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#6d28d9', color: '#ffffff' }}>⚑ Dispute + ticket</button>
        <button onClick={function () { setDisputing(null); }} className="px-3 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>Cancel</button>
      </div>
    </div>
              </td></tr>}
              {editing && editing.id === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-1" style={{ background: '#ffffff' }}>
<div id="nt-bill-editor" className="rounded-xl p-3 mb-3" style={{ background: '#eff6ff', border: '1px solid #bfdbfe' }}>
      <div className="text-xs font-extrabold mb-2" style={{ color: '#1e3a8a' }}>{editing.id ? 'Edit bill' : (editing._imported ? '📷 Imported bill — CHECK every field before saving' : 'New bill')}</div>
      {editing._imported && importNotes.length > 0 && <div className="text-[11px] rounded-lg p-2 mb-2" style={{ background: '#ffedd5', color: '#431407', border: '1px solid #fdba74' }}>{importNotes.join(' ')}</div>}
      {editing._imported && pricePreview && <PriceCheckBox check={pricePreview} status={pricePreview.status} onRules={function () { setPanel('rules'); }} />}
      {editing._imported && Array.isArray(editing.lines) && editing.lines.length > 0 && <div className="rounded-lg p-2 mb-2" style={{ background: '#ffffff', border: '1px solid #bfdbfe' }}>
        <div className="text-[11px] font-extrabold mb-1" style={{ color: '#1e3a8a' }}>{'Lines read from the bill (' + editing.lines.length + ') — saved with the bill; open it afterwards to fix any line. The Hub checks the prices on save.'}</div>
        <table className="w-full text-[11px]"><tbody style={{ color: '#0f172a' }}>
          {editing.lines.map(function (l, i) { return <tr key={i} style={{ borderTop: '1px solid #f1f5f9' }}>
            <td className="pr-2" style={{ color: '#64748b' }}>{i + 1}</td><td className="pr-2 font-bold">{l.description}</td><td className="pr-2 text-right">{l.qty != null ? Number(l.qty).toLocaleString('en-US', { maximumFractionDigits: 3 }) + ' ' + (l.unit || '') : ''}</td>
            <td className="pr-2 text-right">{l.unit_price != null ? '@ $' + l.unit_price : ''}</td><td className="text-right font-bold">{l.amount != null ? '$' + fmt(l.amount) : ''}</td></tr>; })}
          <tr style={{ borderTop: '2px solid #cbd5e1' }}><td /><td className="font-extrabold">Lines total</td><td /><td /><td className="text-right font-extrabold" style={{ color: Math.abs(editing.lines.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0) - Number(editing.total_amount || 0)) > 0.01 ? '#b91c1c' : '#065f46' }}>{'$' + fmt(editing.lines.reduce(function (a, l) { return a + (Number(l.amount) || 0); }, 0))}</td></tr>
        </tbody></table>
      </div>}
      <div className="flex gap-2 flex-wrap items-center">
        <input className={inp} style={{ width: 200 }} placeholder="Vendor *" value={editing.vendor_name || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { vendor_name: e.target.value })); }} />
        <input className={inp} style={{ width: 120 }} placeholder="Bill # *" value={editing.bill_number || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { bill_number: e.target.value })); }} />
        {/* v55.83-RP — type of bill (optional when saving; required to validate) */}
        <select className={inp} style={{ width: 175 }} value={editing.bill_type || ''} title={editing.bill_type && SRC_WORDS[editing.bill_type_source] ? SRC_WORDS[editing.bill_type_source] : 'Type of bill — required before it can be validated'} onChange={function (e) { setEditing(Object.assign({}, editing, { bill_type: e.target.value, bill_type_source: 'manual' })); }}>
          <option value="">type of bill…</option>
          {BILL_TYPES.map(function (t) { return <option key={t} value={t}>{BILL_TYPE_LABEL[t]}</option>; })}
        </select>
        {/* v55.83-RL (Max, Nov 9 12:20: "check box if outbound or inbound -- if inbound release number not necessary but a reference
            number is necessary. if outbound then release number is necessary and reference number is not") */}
        <span className="flex gap-1 items-center" title="Outbound needs the release #; inbound needs the reference">
          {BILL_DIRECTIONS.map(function (k) { return [k, BILL_DIRECTION_LABEL[k]]; }).map(function (d0) {
            var onD = editing.shipment_direction === d0[0];
            return <button key={d0[0]} type="button" onClick={function () { setEditing(Object.assign({}, editing, { shipment_direction: onD ? null : d0[0], direction_source: 'manual' })); }} className="px-2 py-1 rounded text-[10px] font-extrabold"
              style={onD ? { background: '#1e293b', color: '#ffffff' } : { background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1' }}>{d0[1]}</button>;
          })}
        </span>
        <input className={inp} style={{ width: Math.min(420, Math.max(150, 30 + String(editing.release_number || '').length * 8)), maxWidth: '100%', borderColor: editing.shipment_direction === 'outbound' && !editing.release_number ? '#f87171' : undefined }} placeholder={'Release #' + (editing.shipment_direction === 'outbound' ? ' *' : '')} title="The release this bill belongs to, needed for OUTBOUND bills. More than one release: put a comma between them, or use “Add another release” below." value={editing.release_number || ''} onChange={function (e) { var rv = e.target.value; setEditing(Object.assign({}, editing, { release_number: rv }, directionWhileTyping(editing, rv))); }} />
        <input className={inp} style={{ width: 140, borderColor: editing.shipment_direction === 'inbound' && !editing.other_reference ? '#f87171' : undefined }} placeholder={'Reference (BOL / PO…)' + (editing.shipment_direction === 'inbound' ? ' *' : '')} title="Any other reference on the bill besides the bill # and release # — needed for INBOUND bills (v55.83-RL)" value={editing.other_reference || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { other_reference: e.target.value })); }} />
        <input className={inp} type="number" step="0.01" style={{ width: 120 }} placeholder="Amount *" value={editing.total_amount || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { total_amount: e.target.value })); }} />
        <label className="text-[10px] font-bold text-slate-600">Bill date<input className={inp + ' ml-1'} type="date" value={editing.bill_date || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { bill_date: e.target.value })); }} /></label>
        <label className="text-[10px] font-bold text-slate-600">Date of service<input className={inp + ' ml-1'} type="date" value={editing.service_date ?? billServiceDate(editing) ?? ''} onChange={function (e) { setEditing({ ...editing, service_date: e.target.value }); }} /></label>
        <label className="text-[10px] font-bold text-slate-600">Due<input className={inp + ' ml-1'} type="date" value={editing.due_date || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { due_date: e.target.value })); }} /></label>
        {cats ? <span className="inline-flex items-center gap-1">
          <select className={inp} style={{ width: 170 }} value={editing.category || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { category: e.target.value, category_rule_id: null })); }}>
            <option value="">category…</option>
            {cats.map(function (c) { return <option key={c.key} value={c.key}>{c.label}</option>; })}
            {editing.category && !cats.some(function (c) { return c.key === editing.category; }) && <option value={editing.category}>{editing.category}</option>}
          </select>
          {!addingCat && <button onClick={function () { setAddingCat(true); }} title="Add a new category" className="px-2 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>＋</button>}
          {addingCat && <span className="inline-flex items-center gap-1">
            <input className={inp} style={{ width: 130 }} placeholder="new category…" value={newCatB} onChange={function (e) { setNewCatB(e.target.value); }} />
            <button onClick={addCatB} disabled={busy || newCatB.trim().length < 2} className="px-2 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: (busy || newCatB.trim().length < 2) ? 0.5 : 1 }}>add</button>
            <button onClick={function () { setAddingCat(false); setNewCatB(''); }} className="px-1.5 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>✕</button>
          </span>}
        </span> :
        <input className={inp} style={{ width: 160 }} placeholder="Category (e.g. Freight)" value={editing.category || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { category: e.target.value, category_rule_id: null })); }} />}
        {/* v55.83-QB/QY (Max): another company pays this bill for us — RTM Capital (outside service) or NextTrade Industries (Texas warehouse) */}
        <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#9d174d' }} title="Another company pays this bill for us (RTM Capital, NextTrade Industries). It is tracked here but stays OUT of what-we-owe totals and cash forecasts. Link it to the payment you send that company: All Transactions → 🔗 on the money-out → 🏢 Payment to a paid-through company.">
          🏢 Paid via
          <select value={editing.paid_via || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { paid_via: e.target.value || null })); }} className="px-1 py-0.5 rounded border border-slate-300 text-[10px] nt-light">
            <option value="">— we pay it directly —</option>
            {parties.map(function (p0) { return <option key={p0.name} value={p0.name}>{p0.name}</option>; })}
          </select></label>
        <input className={inp} style={{ width: 220 }} placeholder="Notes" value={editing.notes || ''} onChange={function (e) { setEditing(Object.assign({}, editing, { notes: e.target.value })); }} />
        <BillOrders api={api} mode="edit" bill={editing} lines={editing.id ? null : editing.lines} canManage={canManage} onChange={changeOrders} />
        {dupBlockBox}<button onClick={saveBill} disabled={busy} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>Save</button>
        <button onClick={function () { setEditing(null); }} className="px-3 py-1 rounded-lg text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>Cancel</button>
      </div>
    </div>
              </td></tr>}
              {history && history.bill.id === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-1" style={{ background: '#ffffff' }}>
                <div className="rounded-xl p-3" style={{ background: '#f8fafc', border: '1px solid #cbd5e1' }}>
                  <div className="flex items-center gap-2 mb-2"><div className="text-[13px] font-extrabold" style={{ color: '#0f172a' }}>{'🕘 History — ' + b.vendor_name + ' bill ' + (b.bill_number || '—')}</div><div className="flex-1" /><button onClick={function () { setHistory(null); }} className="px-2 py-0.5 rounded text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>✕ Close</button></div>
                  {history.rows === null && <div className="text-[11px]" style={{ color: '#64748b' }}>Loading…</div>}
                  {history.err && <div className="text-[11px] font-bold" style={{ color: '#b91c1c' }}>{history.err}</div>}
                  {history.rows && history.rows.length === 0 && !history.err && <div className="text-[11px]" style={{ color: '#64748b' }}>Nothing recorded for this bill yet.</div>}
                  {history.rows && history.rows.length > 0 && <ol className="grid gap-1.5" style={{ listStyle: 'none', margin: 0, padding: 0 }}>{history.rows.map(function (r0, i) { var dsc = describeAudit(r0);
                    return <li key={i} className="grid gap-0.5 rounded-lg px-2.5 py-1.5" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
                      <div className="text-[12px]" style={{ color: '#0f172a' }}><b>{r0.who}</b>{' — ' + dsc.sentence}</div>
                      <div className="text-[10px]" style={{ color: '#64748b' }}>{niceWhen(r0.at)}{dsc.facts.length ? ' · ' + dsc.facts.join(' · ') : ''}</div></li>; })}</ol>}
                </div>
              </td></tr>}
              {rowAsk && rowAsk.bill.id === b.id && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-2 px-1" style={{ background: '#ffffff' }}>
                <div className="rounded-xl p-3" style={{ background: rowAsk.kind === 'resolve' ? '#ecfdf5' : '#fee2e2', border: '2px solid ' + (rowAsk.kind === 'resolve' ? '#10b981' : '#dc2626') }}>
                  <div className="text-[13px] font-extrabold mb-1" style={{ color: rowAsk.kind === 'resolve' ? '#065f46' : '#7f1d1d' }}>{rowAsk.kind === 'delete' ? '🗑 Delete ' + rowAsk.bill.vendor_name + ' · ' + (rowAsk.bill.bill_number || '—') + ' ($' + fmt(rowAsk.bill.total_amount) + ')? It disappears from the Hub — lists, reports, wires, duplicate checks. Use this for a bill that should never have been here (e.g. imported twice). For a real bill that was cancelled, use Void instead (it stays visible as VOID). Its history stays on the audit trail.' : rowAsk.kind === 'reopen' ? '↩ Reopen the validation of this bill? It goes back to PENDING (audited) — fix it, then validate it again before it can be wired.' : rowAsk.kind === 'void_bill' ? '🗑 Void this bill? It stays on record as VOID (audited) and leaves what we owe.' : rowAsk.kind === 'void_payment' ? '🗑 Void this payment of $' + fmt(rowAsk.payment.amount) + ' (' + rowAsk.payment.paid_date + ')? The bill becomes open again by that amount.' : rowAsk.kind === 'undo_pay' ? '↩ Undo a payment on ' + rowAsk.bill.vendor_name + ' bill ' + (rowAsk.bill.bill_number || '—') + '. Pick the payment, write why. It stays on record as UNDONE (nothing is deleted), the bill opens again by that amount, and its bank line is free again for that amount.' : '✓ Resolve the dispute — how was it resolved? (goes on the audit trail)'}</div>
                  {rowAsk.kind === 'undo_pay' && <div className="grid gap-1 mb-2">{paysOf(rowAsk.bill.id).filter(function (p0) { return !p0.voided; }).map(function (p0) { var on = rowAsk.payment && rowAsk.payment.id === p0.id;
                    return <label key={p0.id} className="flex items-center gap-2 text-[12px] rounded px-2 py-1" style={{ background: on ? '#ffedd5' : '#ffffff', border: '1px solid #fdba74', color: '#431407', cursor: 'pointer' }}><input type="radio" checked={!!on} onChange={function () { setRowAsk(Object.assign({}, rowAsk, { payment: p0, err: '' })); }} />{'$' + fmt(p0.amount) + ' paid ' + niceDate(p0.paid_date) + (p0.bank_transaction_id ? ' · from a bank line' : ' · no bank line')}</label>; })}</div>}
                  <div className="flex gap-2 items-center flex-wrap">
                    {(rowAsk.kind === 'resolve' || rowAsk.kind === 'reopen' || rowAsk.kind === 'delete' || rowAsk.kind === 'undo_pay' || rowAsk.kind === 'void_payment') && <input autoFocus className={inp} style={{ flex: '1 1 360px' }} placeholder={rowAsk.kind === 'undo_pay' || rowAsk.kind === 'void_payment' ? 'Why is this payment undone? (required — e.g. linked to the wrong bank line)' : rowAsk.kind === 'delete' ? 'Why is it deleted? (required — e.g. imported twice)' : rowAsk.kind === 'reopen' ? 'Why is it reopened? (required — e.g. wrong amount on line 3)' : 'How was it resolved? (at least a sentence)'} value={rowAsk.text || ''} onChange={function (e) { setRowAsk(Object.assign({}, rowAsk, { text: e.target.value, err: '' })); }} />}
                    <button disabled={busy} onClick={function () {
                      var ra = rowAsk; var req = ra.kind === 'delete' ? { action: 'delete_bill', id: ra.bill.id, reason: ra.text || '' } : ra.kind === 'reopen' ? { action: 'reopen_validation', id: ra.bill.id, reason: ra.text || '' } : ra.kind === 'void_bill' ? { action: 'void_bill', id: ra.bill.id } : ra.kind === 'void_payment' || ra.kind === 'undo_pay' ? { action: 'void_payment', id: ra.payment && ra.payment.id, reason: ra.text || '' } : { action: 'resolve_dispute', id: ra.bill.id, resolution: ra.text || '' };
                      if (ra.kind === 'undo_pay' && !ra.payment) { setRowAsk(Object.assign({}, ra, { err: 'Pick which payment to undo.' })); return; }
                      if ((ra.kind === 'undo_pay' || ra.kind === 'void_payment') && String(ra.text || '').trim().length < 5) { setRowAsk(Object.assign({}, ra, { err: 'Write why this payment is undone — it goes on the audit trail.' })); return; }
                      if (ra.kind === 'resolve' && String(ra.text || '').trim().length < 10) { setRowAsk(Object.assign({}, ra, { err: 'Write how it was resolved — at least a sentence.' })); return; }
                      if (ra.kind === 'delete' && String(ra.text || '').trim().length < 5) { setRowAsk(Object.assign({}, ra, { err: 'Write why it is deleted (at least 5 characters) — it goes on the audit trail.' })); return; }
                      if (ra.kind === 'reopen' && String(ra.text || '').trim().length < 5) { setRowAsk(Object.assign({}, ra, { err: 'Write why it is reopened — it goes on the audit trail.' })); return; }
                      setBusy(true);
                      api(req).then(function (j) {
                        if (j && j.ok) { toast.success(ra.kind === 'delete' ? '🗑 Bill deleted — it is gone from the Hub (its history is kept).' : ra.kind === 'reopen' ? '↩ Validation reopened — the bill is PENDING again.' : ra.kind === 'void_bill' ? 'Bill voided.' : ra.kind === 'void_payment' || ra.kind === 'undo_pay' ? '↩ Payment undone — the bill is open again' + (j.open_after != null ? ' ($' + fmt(j.open_after) + ' open)' : '') + ' and its bank line is free again.' : 'Dispute resolved.'); setRowAsk(null); load(); }
                        else { setRowAsk(function (r0) { return r0 ? Object.assign({}, r0, { err: (j && j.error) || 'It did not go through — the server did not say why.' }) : r0; }); }
                      }).finally(function () { setBusy(false); });
                    }} className="px-4 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: rowAsk.kind === 'resolve' ? '#047857' : rowAsk.kind === 'reopen' ? '#1e293b' : '#b91c1c', color: '#ffffff' }}>{busy ? 'Working…' : rowAsk.kind === 'resolve' ? '✓ Resolve' : rowAsk.kind === 'reopen' ? '↩ Reopen it' : rowAsk.kind === 'delete' ? '🗑 Delete it' : rowAsk.kind === 'undo_pay' ? '↩ Undo this payment' : '🗑 Void it'}</button>
                    <button onClick={function () { setRowAsk(null); }} className="px-3 py-1.5 rounded-lg text-[12px] font-bold" style={{ background: '#ffffff', color: '#334155', border: '1px solid #cbd5e1' }}>Keep it</button>
                  </div>
                  {rowAsk.err && <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#b91c1c', border: '1px solid #fca5a5' }}>{'⛔ ' + rowAsk.err}</div>}
                </div>
              </td></tr>}
              {expanded === b.id && !(validating && validating.bill.id === b.id) && <tr><td colSpan={BILL_COLUMN_COUNT} className={tableStyles.cardCell}>{/* AET — while validating, the bill is shown inside the validate panel */}
                {/* v55.83-AJH — one readable card (it replaces the two loose columns of v55.83-SN; everything they had is on it) */}
                <div className={cardStyles.dock}><div className={cardStyles.frame}>
                <BillCard key={b.id} bill={b} payments={paysOf(b.id)} api={api} toast={toast} canManage={canManage} extrasReady={!!(data && data.extras_ready)} category={b.category ? (catLabelOf[b.category] || b.category) + (b.category_source === 'rule' ? ' (set by a rule)' : '') : ''}
                  orders={<BillOrders api={api} mode="card" bill={b} canManage={canManage} onAdded={function (j) { releasesAdded(b.id, j); }} />}
                  onWrite={chatsAreReady() ? function (more) { writeAbout(b, more); } : null}
                  onChanged={load} onClose={function () { setExpanded(null); }} onValidate={canManage && b.record_status === 'active' && b.validation_status !== 'validated' ? function () { openValidationFor(b); } : null}
                  recheck={b.record_status === 'active' && b.validation_status !== 'validated' && !(b.price_check_status === 'flagged' && !b.price_resolved_note)} onChecked={openedCheck}
                  file={<BillDocViewer plain bill={b} api={api} toast={toast} canManage={canManage} onChanged={load}
                    also={needsFile(b) ? bills.filter(function (o) { return o.id !== b.id && needsFile(o) && vendorKey(o.vendor_name) === vendorKey(b.vendor_name); }) : []} />}>
                {b.notes && <Fold title="Notes on the bill" open><div style={{ whiteSpace: 'pre-wrap' }}>{b.notes}</div></Fold>}
                <Fold title={'Payments (' + paysOf(b.id).length + ')'}>
                {paysOf(b.id).length === 0 ? <span className="text-[11px]">No payments yet.</span> :
                  paysOf(b.id).map(function (p) {
                    return <div key={p.id} className="text-[11px] flex gap-2 items-center">
                      <span>{'$' + fmt(p.amount) + ' paid ' + niceDate(p.paid_date) + (p.voided ? ' — UNDONE' : '') + (p.bank_transaction_id ? ' · 🏦 from a bank line' : ' · ⚠ no bank line (recorded before this was required)')}</span>
                      {canManage && !p.voided && <button onClick={function () { closePanels(); setRowAsk({ kind: 'undo_pay', bill: b, payment: p, text: '' }); }} className="px-1.5 py-0.5 rounded text-[10px] font-bold" style={{ background: '#fff7ed', color: '#9a3412', border: '1px solid #fdba74' }}>↩ undo</button>}
                    </div>;
                  })}
                </Fold>
                <Fold title={canManage ? 'Price check, and edit the charges' : 'Price check and the charges'} open={b.price_check_status === 'flagged' && !b.price_resolved_note}><div className="hub-light"><BillLinesPanel bill={b} api={api} toast={toast} canManage={canManage} onChanged={load} onRules={function () { setPanel('rules'); }}
                  onLoaded={b.record_status === 'active' && b.validation_status !== 'validated' ? function (j) { openedCheck(b.id, j); } : null} /></div></Fold>
                {canWeightCheck && !isServiceOnlyBill(b) && <Fold title="Warehouse check"><div className="hub-light"><WarehouseCheckBox bill={b} toast={toast} /></div></Fold>}{/* ZY: never for a service / operational bill */}{/* v55.83-XB */}
                </BillCard>
                </div></div>
              </td></tr>}
            </React.Fragment>;
          })}
          {!oneBill && shown.length === 0 && <tr><td colSpan={BILL_COLUMN_COUNT} className="py-4 text-center text-slate-500 text-[11px]">{busy ? 'Loading…' : (searching ? 'No bill matches “' + billQ + '” in any tab. Check the number, or press Reset to clear the other filters.' : 'No bills here yet.')}</td></tr>}
        </tbody>
      </table>
    </BillsTableViewport>}
  </section></div>;
}
