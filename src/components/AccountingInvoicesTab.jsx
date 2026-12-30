// v55.83-AC — Accounting invoices + proformas (app-owned, accounting_customer_id only).
// Approval: draft -> internal_review -> approved (Owner/Admin/Accounting Manager).
// Proformas never touch balances until converted. Printable PDF via browser print.
import { useAccountingRefresh } from './CategoryPicker';
import { Fragment, useState, useEffect, useRef } from 'react';
// v55.83-AIA — the last phone-alert link this browser tab already acted on. Kept outside the screen so that coming back to
// Invoices, or changing a filter, never opens the same draft a second time.
let askJumpHandled = 0;
import RestrictedNotice from './RestrictedNotice';
import PreloadInvoicePanel, { PreloadOrder, matchingDrafts, updatePreload } from './PreloadInvoicePanel';
import { supabase, dbInsert, dbUpdate, logActivity } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetch-all-rows';
import { floorDateFor, labelForWindow } from '../lib/visibility-window';
import { scopeIfRegistered, getActiveWaveBusiness } from '../lib/wave-business';
import { businessOfInvoice, US_WAVE_BUSINESS_ID, isScopedUsInvoice, US_INVOICE_EDIT_PERMISSION } from '../lib/business-of';
import { canViewInvoices, canCreateInvoice, canApproveInvoices, canMatchPayments } from '../lib/bank-permissions';
import { roundMoney, isPaymentVoid } from '../lib/payment-matching';
import { canDeleteInvoices, INVOICE_DELETE_DENIED } from '../lib/invoice-delete-access'; // v55.83-UM
import { hubFetch } from '../lib/hub-fetch'; // v55.83-UM — signed-in token on lifecycle calls
import { recoverPreload } from '../lib/preload-recovery';
import { applyCanadian, applyReference, changeInvoiceField, referenceNote, referenceProblem, referenceRelease, watchReference } from '../lib/invoice-reference-ui-25';
import { dbDelete } from '../lib/supabase';
import { invoiceLifecycle, proformaLifecycle, archivePatch, voidPatch, restorePatch } from '../lib/record-lifecycle';
import { SHIPPING_TERMS, SHIPPING_TERMS_WORDS, checkShippingTerms, minShippingCharge, MARKUP_NOTE_MIN, fillShippingLine, autoShippingLine } from '../lib/shipping-terms'; // v55.83-TG (+ XV)
import { isTransportLine } from '../lib/profitability'; // v55.83-TG
import ProformaLinkBox, { proformaLinksApi } from './ProformaLinkBox'; // v55.83-VZ — proforma ↔ invoice links + signed proforma
import ProformaPeek from './ProformaPeek';
import InvoicePeek from './InvoicePeek';
import CustomsInvoiceBox from './CustomsInvoiceBox'; // v55.83-XD — customs invoice saved under an invoice (counted nowhere)
import { WHO_PAYS_PARTS, PAYER_WORDS, payerOf, payerFields, checkWhoPays, whoPaysGaps, whoPaysTermsProblem, ktcShippingCostText } from '../lib/invoice-who-pays';
import ShippingPartsBox from './ShippingPartsBox'; // v55.83-WH — internal breakdown of the shipping (never printed)
import InvoiceShippingBreakdown, { useInvoiceShipping, ReleaseNumbers, BreakdownButton } from './InvoiceShippingBreakdown'; // Max 30 Dec 2026 — the same, shown in the read-only window
import InvoiceHistory from './InvoiceHistory';
import { openNewMessage, chatsAreReady } from './HubChats'; // Max 30 Dec 2026 — "Send a message" about the invoice on the window
import { invoiceMessage } from '../lib/invoice-message';
import { paymentSource } from '../lib/bank-line-division'; // Max 30 Dec 2026 — a payment opens the bank line it was matched to
import PreloadAskBox, { PreloadAsksStrip, sendAsk } from './PreloadAskBox'; // Ask Max: optional second look at a Preload draft
import CustomerDoesBox, { CustomerShippingOptions } from './CustomerDoesBox'; // v55.83-SCO — customer does their own trucking / freight
import { CashInvoiceReceipt } from './CashOnHandPanel';
import { isInvoiceSettled, settledOpen, SETTLED_COLOURS, SETTLED_BALANCE_TEXT } from '../lib/invoice-settled'; // Max 10 + 11 Dec 2026 — Settled invoices
import InvoiceSettleBox from './InvoiceSettleBox';
import { invoiceListStatus, invoiceListGroup } from '../lib/invoice-list-status'; // Invoices merge (5 Dec 2026) — Open / Paid / Drafts buttons, display only
import { invoiceClosedTag } from '../lib/invoice-closed'; // Max 5 Dec 2026 — closed as paid without a payment (small grey tag)
import { sortInvoiceRows, nextInvoiceSort, invoiceDaysLate, localToday, aggregateByCustomer, CUSTOMER_SORT_COLUMNS, CUSTOMER_DEFAULT_SORT } from '../lib/invoice-sort-late'; // Invoices try-out (Max 5 Dec) — column sort + late rows, display only

import { createPortal } from 'react-dom';
import InvoicesProList, { ProButton } from './InvoicesProList'; // New Invoices (Max 30 Dec 2026) — the table of the new screen, layout only
import { proInvoiceStatus, proInvoiceTotals } from '../lib/invoice-pro-status';

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function blankItem() { return { description: '', quantity: '1', unit_price: '0', sku: '', product_ref: '', wave_product_id: '', wave_product_name: '' }; }
function itemTotal(it, hubOnly) {
  if (!hubOnly) return roundMoney((Number(it.quantity) || 0) * (Number(it.unit_price) || 0));
  const q = Number(it.quantity) || 0, p = Number(it.unit_price) || 0;
  // Round half cents away from zero like PostgreSQL, including discounts.
  const product = Math.round(q * 1000) * Math.round(Math.abs(p) * 100);
  if (Number.isSafeInteger(product) && q >= 0 && Number(q.toFixed(3)) === q && Number(p.toFixed(2)) === p) {
    return Math.sign(p) * Math.round(product / 1000) / 100;
  }
  return roundMoney(q * p);
}
const NOTE_LINE = { stop: '#ef4444', wait: '#f59e0b', good: '#22c55e' }; // v55.83-AKV — the line beside the invoice number message
function docTotal(items, hubOnly) { var t = 0; (items || []).forEach(function (it) { t += itemTotal(it, hubOnly); }); return roundMoney(t); }
// Confirmation belongs to the invoice register. Hub approval, Wave and payment
// each keep their own status and must not turn an invoice back into a Preload draft.
function invoiceLabel(row) {
  const status = row.hub_invoice_status;
  if (status === 'confirmed') return 'Confirmed';
  if (status === 'pending_approval') return 'Pending approval';
  return status ? status.replace(/_/g, ' ') : 'Status unavailable';
}
function approvalLabel(row) {
  if (row.approval_status === 'draft') return 'Approval pending';
  return row.approval_status ? labelStatus(row.approval_status) : '—';
}
function waveLabel(row) {
  return row.wave_status === 'DRAFT' ? 'Wave approval pending' : (row.wave_status || '—');
}
function invoiceStatusText(row) {
  return [invoiceLabel(row), approvalLabel(row), waveLabel(row)].join(' ');
}
function Field(props) { return <div><div className="text-[10px] text-slate-400 font-semibold">{props.label}</div><div className="text-slate-100 font-medium">{props.value}</div></div>; }
function Row(props) { return <div className={'flex justify-between py-0.5 ' + (props.bold ? 'font-extrabold text-slate-100 border-t border-slate-700 mt-0.5 pt-1' : 'text-slate-300')}><span>{props.k}</span><span className="font-mono">{props.v}</span></div>; }

function MiniTypeahead(props) {
  var items = props.items || [];
  var st = useState(''); var q = st[0]; var setQ = st[1];
  var os = useState(false); var open = os[0]; var setOpen = os[1];
  var getLabel = props.getLabel; var sel = items.find(function (x) { return x.id === props.value; });
  var matched = (q.trim() ? items.filter(function (x) { return getLabel(x).toLowerCase().indexOf(q.trim().toLowerCase()) >= 0; }) : items);
  var shown = matched.slice(0, 50);
  var moreCount = matched.length - shown.length;
  return (
    <div className="relative">
      <input value={open ? q : (sel ? getLabel(sel) : '')} placeholder={props.placeholder} disabled={props.disabled}
        onFocus={function () { setOpen(true); setQ(''); }} onBlur={function () { setTimeout(function () { setOpen(false); }, 150); }}
        onChange={function (e) { setQ(e.target.value); setOpen(true); }}
        className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs disabled:opacity-60" />
      {open && !props.disabled && (
        <div className="absolute z-30 left-0 right-0 bg-slate-900 border border-slate-600 rounded mt-0.5 max-h-48 overflow-auto shadow-xl">
          {shown.length === 0 ? <div className="px-2 py-1 text-[11px] text-slate-500 italic">no matches</div> :
            shown.map(function (x) { return <div key={x.id} onMouseDown={function () { props.onPick(x.id); setOpen(false); }} className="px-2 py-1 text-[11px] text-slate-100 hover:bg-indigo-600/40 cursor-pointer">{getLabel(x)}</div>; })}
          {moreCount > 0 && <div className="px-2 py-1 text-[10px] text-amber-300 italic border-t border-slate-700">+{moreCount} more — keep typing to narrow</div>}
        </div>
      )}
    </div>
  );
}

var inp = 'w-full bg-slate-800 border border-slate-600 rounded px-2 py-1 text-slate-100 text-xs';

export default function AccountingInvoicesTab(props) {
  var toast = props.toast || { success: function () {}, error: function () {} };
  // v55.83-OD — click-to-edit release editor (button cell, cannot lose the click)
  var rs1 = useState(null); var relEditId = rs1[0]; var setRelEditId = rs1[1];
  var rs2 = useState(''); var relDraft = rs2[0]; var setRelDraft = rs2[1];
  var rs3 = useState(0); var relBump = rs3[0]; var setRelBump = rs3[1];
  var rs4 = useState(''); var relErr = rs4[0]; var setRelErr = rs4[1];
  var userProfile = props.userProfile || null;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};

  // v55.83-HR (Codex P0) — Invoices/Proformas are DOCUMENT screens; gate on invoice.view /
  // invoice.create, NOT bank.view. A user can work invoices without seeing bank transactions.
  var _role = userProfile && userProfile.role;
  var mayView = canViewInvoices(isSuperAdmin, modulePerms, _role);
  var mayEdit = canCreateInvoice(isSuperAdmin, modulePerms, _role);
  function mayScopedEdit(row) { return isInvoice() && mayView && modulePerms[US_INVOICE_EDIT_PERMISSION] === true && isScopedUsInvoice(row); }
  // Max 10 Dec 2026 — a U.S. invoice lowered below what is already paid: the extra becomes an open customer credit.
  // The screen's guess only; the server checks the access again and its answer (serverCredit) wins.
  function mayUsServerEdit(row) { return isInvoice() && mayView && isScopedUsInvoice(row) && (isSuperAdmin === true || modulePerms[US_INVOICE_EDIT_PERMISSION] === true); }
  function mayCreditExtra(row) { return mayUsServerEdit(row) && canMatchPayments(isSuperAdmin, modulePerms); }
  var mayApprove = canApproveInvoices(isSuperAdmin, modulePerms, _role);
  function showInvoiceHistory(row) {
    if (!isInvoice() || !mayView || ['accountant', 'customer', 'client', 'vendor'].includes(_role)) return false;
    if (row && !(row.wave_business_id === US_WAVE_BUSINESS_ID && businessOfInvoice(row) === 'US')) return false;
    return isSuperAdmin || mayEdit || mayApprove || modulePerms[US_INVOICE_EDIT_PERMISSION] === true || modulePerms['audit.view'] === true;
  }
  // v55.83-UM — delete / void / cancel / archive / restore: the super admin, or the “Delete / void invoices 🔒” switch ON (no role gives it)
  var mayLifecycle = canDeleteInvoices(isSuperAdmin, modulePerms);
  var mayRecordCash = isSuperAdmin || (modulePerms['bank.view_private'] === true && modulePerms['cash.manage'] === true);

  var [mode, setMode] = useState(props.defaultMode || 'invoices');     // invoices | proformas
  var [businessId, setBusinessId] = useState(null);
  var [businessName, setBusinessName] = useState('KTC International Inc.');
  var [company, setCompany] = useState(null);
  var [customers, setCustomers] = useState([]);
  var [invoices, setInvoices] = useState([]);
  const [registerUnavailable, setRegisterUnavailable] = useState(false);
  var [proformas, setProformas] = useState([]);
  var [waveProducts, setWaveProducts] = useState([]); // v55.83-IY — per-silo Wave product catalog for per-line selection
  var [pmCount, setPmCount] = useState({});
  var [hubPaidMap, setHubPaidMap] = useState({});
  var [showArchived, setShowArchived] = useState(false);
  var [search, setSearch] = useState('');
  // v55.83-OS (Max): the invoice list opens on the US business ONLY — Wave-
  // bound invoices (in Wave or pending push). Egypt is its own chip.
  var [bizFilter, setBizFilter] = useState('US');
  // Invoices merge (5 Dec 2026, Max) — inside the one Invoices try-out screen (InvoicesMergedTab) its header
  // chooses the business (US or Egypt, never both: two separate businesses), the search words and whether
  // archived / voided rows show. DISPLAY ONLY. Without props.merged nothing here changes.
  var M = props.merged || null;
  if (M) { search = M.search || ''; bizFilter = M.biz === 'EG' ? 'EG' : 'US'; showArchived = M.showArchived === true; }
  // New Invoices (Max 30 Dec 2026, super admin try-out): merged.pro = draw the same rows as one clean table (InvoicesProList), the
  // buttons in the header of the new screen, and hand the header the totals of the rows. DISPLAY ONLY. Without merged.pro nothing changes.
  var PRO = !!(M && M.pro === true);
  var waveBiz = getActiveWaveBusiness() || '';
  var [waveReg, setWaveReg] = useState([]);
  useEffect(function () { fetchAllRows('wave_business_registry', '*').then(function (r) { setWaveReg((r && r.data) || []); }).catch(function () {}); }, []);
  var [loading, setLoading] = useState(true);
  var [busy, setBusy] = useState(false);

  var [editing, setEditing] = useState(null);     // null | 'new' | row
  const [preloadList, setPreloadList] = useState(null);
  const [preloadVersion, setPreloadVersion] = useState(0);
  const [draftTab, setDraftTab] = useState(false);
  const preloadPending = useRef(false);
  const viewer = userProfile?.id;
  const preloadScope = mayView && isInvoice() && bizFilter !== 'EG' && (!waveBiz || waveBiz === 'all' || waveBiz === US_WAVE_BUSINESS_ID);
  const preloadData = preloadScope && preloadList?.viewer === viewer ? preloadList : null;
  const showDrafts = preloadScope && (M ? M.payFilter === 'draft' : draftTab);
  const onlyDrafts = M ? isInvoice() && M.payFilter === 'draft' : showDrafts;
  const preload = editing?.preload;
  const hubOnly = !!preload || editing?.source === 'hub_preload';
  const staleDraft = !!preload && !preloadData?.drafts.some(row => row.order_id === preload.order_id &&
    row.revision === preload.revision && row.status === preload.status && !row.blocked_reason);
  const [postedCheck, setPostedCheck] = useState(null);
  const canWriteDraft = !postedCheck && !staleDraft && !preload?.blocked_reason && preloadData?.canWrite;
  const canConfirmDraft = !postedCheck && !staleDraft && !preload?.blocked_reason && preloadData?.canConfirm;
  // Ask Max (optional): the question typed in the draft, and whether the Ask Max box is switched on for this person.
  const [askNote, setAskNote] = useState('');
  const [askReady, setAskReady] = useState(false);
  // Whether Max was already asked about the revision on screen, and what the draft held when it was opened.
  const [askWaiting, setAskWaiting] = useState(false);
  const preloadOpened = useRef('');
  useEffect(function () {
    if (showDrafts) setPreloadVersion(v => v + 1);
  }, [showDrafts]);
  var [hdr, setHdr] = useState({});
  var [items, setItems] = useState([blankItem()]);
  var [viewing, setViewing] = useState(null);
  var [viewItems, setViewItems] = useState([]);
  var [viewPayments, setViewPayments] = useState([]);
  var [viewLoading, setViewLoading] = useState(false);
  var viewRead = useRef(null);
  var [visCfg, setVisCfg] = useState({ window: 'all', customDays: null, customFrom: null }); // v55.83-JL admin visibility window
  // v55.83-VZ — the small marks on the lists (which invoice has a proforma; which proforma has invoices / a signed copy) and the two pop-ups
  var [linkMap, setLinkMap] = useState({ by_invoice: {}, by_proforma: {} });
  var [peekInv, setPeekInv] = useState(null);
  var [peekPf, setPeekPf] = useState(null);
  function loadLinkMap() {
    proformaLinksApi({ action: 'map' }).then(function (j) { setLinkMap({ by_invoice: j.by_invoice || {}, by_proforma: j.by_proforma || {} }); }).catch(function () { /* the lists work without the marks */ });
  }
  function openPeekInvoice(id) { setPeekPf(null); setPeekInv(id); }
  function openPeekProforma(id) { setPeekInv(null); setPeekPf(id); }

  const pendingView = useRef(null);
  if (pendingView.current && (pendingView.current.viewer !== viewer || !preloadScope)) pendingView.current = null;
  async function load() {
    setLoading(true);
    const requested = pendingView.current;
    // v55.83-JL — admin history-visibility floor. Apply at the QUERY (not fetch-then-hide) so older
    // rows never enter non-super-admin state. invoices floor on invoice_date, proformas on proforma_date.
    var _floor = null;
    try {
      var _vr = await fetch('/api/admin/visibility').then(function (x) { return x.json(); }).catch(function () { return null; });
      if (_vr && _vr.value) { setVisCfg(_vr.value); _floor = floorDateFor({ window: _vr.value.window, customDays: _vr.value.customDays, customFrom: _vr.value.customFrom, isSuperAdmin: isSuperAdmin }, new Date()); }
    } catch (eVis) {}
    var _invFloor = _floor ? { col: 'invoice_date', value: _floor } : null;
    var _proFloor = _floor ? { col: 'proforma_date', value: _floor } : null;
    Promise.all([
      supabase.from('businesses').select('id,name').limit(1),
      supabase.from('accounting_customers').select('*').order('company_name', { ascending: true }),
      fetchAllRows('hub_invoice_register_32', '*', 'created_at', false, _invFloor),
      fetchAllRows('accounting_proformas', '*', 'created_at', false, _proFloor),
      supabase.from('company_profile').select('*').limit(1),
      supabase.from('payment_matches').select('invoice_id, voided').then(function (x) { return x; }).catch(function () { return { data: [] }; }),
      supabase.from('wave_products').select('wave_business_id, wave_product_id, name, description, is_archived').then(function (x) { return x; }).catch(function () { return { data: [] }; }),
    ]).then(async function (r) {
      setWaveProducts((r[6] && r[6].data) || []);
      var b = (r[0] && r[0].data && r[0].data[0]) || null;
      if (b) { setBusinessId(b.id); if (b.name) setBusinessName(b.name); }
      setCustomers((r[1] && r[1].data) || []);
      const failed = !r[2] || !!r[2].error || !Array.isArray(r[2].data);
      setRegisterUnavailable(failed);
      var invRows = failed ? [] : r[2].data;
      setInvoices(invRows);
      if (requested && requested === pendingView.current) {
        pendingView.current = null;
        const invoice = invRows.find(i => i.id === requested.invoice_id && i.source === 'hub_preload' &&
          i.invoice_number === requested.invoice_number && i.release_number === requested.release_number &&
          i.wave_business_id === US_WAVE_BUSINESS_ID && i.record_status === 'active');
        if (invoice) openView(invoice);
        else toast.error('Could not open the verified invoice. Refresh Invoices and search for ' + requested.invoice_number + '.');
      }
      setProformas((r[3] && r[3].data) || []); setCompany((r[4] && r[4].data && r[4].data[0]) || null);
      var pm = {}; ((r[5] && r[5].data) || []).forEach(function (row) { if (row && row.invoice_id && row.voided !== true) pm[row.invoice_id] = true; }); setPmCount(pm);
      // v55.83-JL/JM — payment rows: when a visibility floor is active (non-super-admin), DON'T load
      // all-history payments into state. Scope them to the in-window invoice ids (chunked .in). A
      // super-admin (no floor) keeps the full fetch since they see everything anyway.
      var payRows = [];
      if (_floor) {
        var invIds = invRows.map(function (i) { return i.id; }).filter(Boolean);
        var CH = 200; var ci;
        for (ci = 0; ci < invIds.length; ci += CH) {
          var chunk = invIds.slice(ci, ci + CH);
          var prc = await supabase.from('accounting_invoice_payments').select('accounting_invoice_id, amount, voided, sync_status').in('accounting_invoice_id', chunk).then(function (x) { return x; }).catch(function () { return { data: [] }; });
          if (prc && prc.data) { payRows = payRows.concat(prc.data); }
        }
      } else {
        var allPr = await fetchAllRows('accounting_invoice_payments', 'accounting_invoice_id, amount, voided, sync_status').then(function (x) { return x; }).catch(function () { return { data: [] }; });
        payRows = (allPr && allPr.data) || [];
      }
      var paidMap = {};
      payRows.forEach(function (p) {
        if (!p || !p.accounting_invoice_id) { return; }
        if (isPaymentVoid(p)) { return; }
        paidMap[p.accounting_invoice_id] = (paidMap[p.accounting_invoice_id] || 0) + (Number(p.amount) || 0);
      });
      setHubPaidMap(paidMap);
    }).catch(function (e) { console.error('[acctinv] load', e); toast.error('Failed to load'); })
      .finally(function () { setLoading(false); });
  }
  useAccountingRefresh(function () { load(); loadLinkMap(); }, mayView && !busy && !loading && !editing && !viewing);
  useEffect(function () { if (mayView) { load(); loadLinkMap(); } else setLoading(false); }, []);

  function custName(id) { var c = customers.find(function (x) { return x.id === id; }); return c ? (c.company_name || c.contact_name || id) : '—'; }
  function lcTbl() { return isInvoice() ? 'accounting_invoices' : 'accounting_proformas'; }
  function lcName(row) { return (isInvoice() ? row.invoice_number : row.proforma_number) || row.id; }
  function lcKind() { return isInvoice() ? 'invoice' : 'proforma'; }
  function lcRefresh() { setEditing(null); load(); }
  // v55.83-QM (Max 15:17: "tried to delete an invoice and it was not removed
  // and remained on all transactions") — deleting an invoice RELEASES its
  // bank matches: its payments are voided (never hard-deleted) and the
  // deposits reopen as unmatched, so All Transactions reflects it instantly.
  function releaseBankMatches(invoiceId) {
    return supabase.from('accounting_invoice_payments')
      .update({ voided: true })
      .eq('accounting_invoice_id', invoiceId).not('bank_transaction_id', 'is', null).neq('voided', true)
      .select('bank_transaction_id')
      .then(function (r0) {
        var txIds = []; ((r0 && r0.data) || []).forEach(function (p0) { if (p0.bank_transaction_id && txIds.indexOf(p0.bank_transaction_id) < 0) { txIds.push(p0.bank_transaction_id); } });
        return supabase.from('bank_transactions')
          .update({ matched_invoice_id: null, review_status: 'unreviewed' })
          .eq('matched_invoice_id', invoiceId)
          .then(function () {
            // v55.83-QZ2 (review fix) — a deposit SPLIT across several invoices
            // points its matched_invoice_id at only one of them; every deposit
            // that just lost a payment re-opens (it is no longer fully placed).
            if (!txIds.length) { return null; }
            return supabase.from('bank_transactions').update({ review_status: 'unreviewed' })
              .in('id', txIds).in('review_status', ['reviewed', 'approved']);
          })
          .then(function () { return txIds.length; });
      }).catch(function () { return 0; });
  }
  // v55.83-UM — every lifecycle change goes through the server, which checks the person and the record again
  function lcServer(action, row, reason) {
    return hubFetch('/api/accounting/invoice-lifecycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userProfile && userProfile.id, action: action, kind: lcKind(), id: row.id, reason: reason || null }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ').' }; }); })
      .then(function (j) { if (!j || !j.ok) { throw new Error((j && j.error) || 'Not saved.'); } return j; });
  }
  function doLcDelete(row) {
    if (!window.confirm('Permanently delete this ' + lcKind() + '? This CANNOT be undone.\n\nAny bank deposits matched to it are RELEASED back to unmatched (their payments voided, never deleted).')) return;
    lcServer('delete', row).then(function (j) {
      if (j.released > 0) { toast.success(j.released + ' bank match(es) released back to unmatched.'); }
      return logActivity(userProfile && userProfile.id, 'Deleted ' + lcKind() + ' ' + lcName(row), 'accounting_invoices').then(function () { toast.success('Deleted'); lcRefresh(); });
    }).catch(function (e) { toast.error('Delete failed: ' + ((e && e.message) || 'error')); });
  }
  // v55.83-NC (Max Aug 11) — "Can we actually delete an invoice from the
  // accounting side that will then delete from wave". A Wave-linked invoice is
  // (rightly) blocked from the plain lifecycle Delete; this path deletes the
  // Wave copy FIRST via /api/wave/delete-invoice, then the Hub record. Wave
  // refusal stops everything with nothing changed. Wave-pushed payments block
  // server-side; Hub-only payments need a second acknowledgement.
  function deleteWithWave(row, ackHubPayments) {
    if (!mayLifecycle) { toast.error(INVOICE_DELETE_DENIED); return; }
    var sure = window.confirm(
      'PERMANENTLY delete invoice ' + (row.invoice_number || row.id) + '?\n\n' +
      (row.wave_invoice_id ? 'Its Wave copy will be deleted FIRST — if Wave refuses, nothing is deleted anywhere.\n' : '') +
      'This CANNOT be undone.');
    if (!sure) { return; }
    setBusy(true);
    // v55.83-UM (Codex 21:35 P1) — nothing is changed here before the server answers: the server releases the bank lines itself,
    // in the same locked step as the Hub delete, and only after Wave confirmed its copy is gone
    hubFetch('/api/wave/delete-invoice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: waveBiz, hub_record_id: row.id, confirm_delete: true, user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); })
      .then(function (res) {
        var j = res.j || {};
        if (j.ok === true) {
          toast.success('Invoice ' + (j.invoice_number || '') + ' deleted' + (j.deleted_in_wave ? ' from Wave and the Hub' : ' from the Hub') + (j.released_bank_lines ? ' · ' + j.released_bank_lines + ' bank line(s) back to review' : ''));
          logActivity(userProfile && userProfile.id, 'Deleted invoice ' + (row.invoice_number || row.id) + (j.deleted_in_wave ? ' (Wave copy deleted too)' : ''), 'accounting_invoices');
          setEditing(null); setViewing(null); load();
          return;
        }
        // v55.83-UM — payments are never deleted: an invoice with payment records is refused (void or archive it); no second confirm
        toast.error('Delete stopped: ' + (j.error || ('HTTP ' + res.status)));
      })
      .catch(function (e) { toast.error('Delete failed: ' + ((e && e.message) || 'network error')); })
      .finally(function () { setBusy(false); });
  }
  function doLcArchive(row) {
    if (!window.confirm('Archive this ' + lcKind() + '? It stays in the records (Wave link preserved) but is hidden from the active list.')) return;
    lcServer('archive', row)
      .then(function () { return logActivity(userProfile && userProfile.id, 'Archived ' + lcKind() + ' ' + lcName(row), 'accounting_invoices'); })
      .then(function () { toast.success('Archived'); lcRefresh(); })
      .catch(function (e) { console.error('[lifecycle] archive', e); toast.error('Archive failed: ' + ((e && e.message) || 'error')); });
  }
  function doLcVoid(row, kind) {
    var reason = window.prompt((kind === 'cancelled' ? 'Cancel' : 'Void') + ' reason (optional):', '');
    if (reason === null) return;
    lcServer(kind === 'cancelled' ? 'cancel' : 'void', row, reason)
      .then(function () { return logActivity(userProfile && userProfile.id, (kind === 'cancelled' ? 'Cancelled ' : 'Voided ') + lcKind() + ' ' + lcName(row) + (reason ? (' — ' + reason) : ''), 'accounting_invoices'); })
      .then(function () { toast.success(kind === 'cancelled' ? 'Cancelled' : 'Voided'); lcRefresh(); })
      .catch(function (e) { console.error('[lifecycle] void', e); toast.error('Failed: ' + ((e && e.message) || 'error')); });
  }
  function doLcRestore(row) {
    lcServer('restore', row)
      .then(function () { return logActivity(userProfile && userProfile.id, 'Restored ' + lcKind() + ' ' + lcName(row), 'accounting_invoices'); })
      .then(function () { toast.success('Restored'); lcRefresh(); })
      .catch(function (e) { console.error('[lifecycle] restore', e); toast.error('Restore failed: ' + ((e && e.message) || 'error')); });
  }
  function isInvoice() { return mode === 'invoices'; }

  // v55.83-ED — ONE normalized status + ONE eligibility helper, used everywhere.
  function getInvStatus(row) { return String((row && row.approval_status) || 'draft').trim().toLowerCase(); }
  function invActions(row) {
    var st = getInvStatus(row);
    var isInv = isInvoice();
    return {
      status: st,
      canSubmit: isInv && mayEdit && st === 'draft',
      canApprove: isInv && (mayApprove || isSuperAdmin) && st === 'internal_review',
      canReopen: isInv && (mayApprove || isSuperAdmin) && st === 'approved',
      canEditInvoice: isInv && mayEdit && st !== 'approved',
      // v55.83-NA — "Update in Wave" appears when this Hub-authored invoice has a
      // Wave copy AND was reopened+edited after syncing (pending_sync). Only
      // approvers see it: the flow re-approves and then deletes+recreates in
      // Wave, both privileged actions. Wave-imported invoices are excluded —
      // the Hub never deletes a Wave-authored invoice (server enforces too).
      canUpdateWave: isInv && (mayApprove || isSuperAdmin) && row.source !== 'hub_preload'
        && !!row.wave_invoice_id
        && row.source !== 'wave_import'
        && row.wave_sync_status === 'pending_sync'
    };
  }
  var rows = scopeIfRegistered((isInvoice() ? invoices : proformas), waveBiz, waveReg, true);
  // v55.83-EI — the customer picker must only offer customers in the ACTIVE silo,
  // so an invoice can never be linked to a wrong-/cross-silo customer.
  var scopedCustomers = scopeIfRegistered(customers, waveBiz, waveReg, true);
  var custTagByIdOS = {};
  customers.forEach(function (c) { if (c && c.business_tag) { custTagByIdOS[c.id] = c.business_tag; } });
  var displayRows = rows
    // Invoices merge (Max 5 Dec 2026: "SPLIT") — on the try-out screen proformas are split US / Egypt by the SAME rule as invoices
    // (businessOfInvoice: Wave business, then currency, then the customer's mark). The old Proformas screen still lists them all.
    .filter(function (r) { if (M && !isInvoice()) { return businessOfInvoice(r, custTagByIdOS) === bizFilter; } if (!isInvoice()) { return true; } if (bizFilter === 'ALL') { return true; } return businessOfInvoice(r, custTagByIdOS) === bizFilter; }) // OS: US book by default
    .filter(function (r) { if (showArchived) return true; var st = r.record_status; return st !== 'archived' && st !== 'void' && st !== 'cancelled'; })
    .filter(function (r) {
      if (!search.trim()) return true;
      var qq = search.trim().toLowerCase();
      var numv = ((isInvoice() ? r.invoice_number : r.proforma_number) || '') + ' ' + (r.release_number || ''); // NO: release # searchable
      var cn = custName(r.accounting_customer_id) || '';
      var stat = (isInvoice() ? invoiceStatusText(r) : (r.status || '')) + ' ' + (r.payment_status || '');
      var srcv = r.source === 'wave_import' ? 'wave' : 'hub';
      return (numv + ' ' + cn + ' ' + stat + ' ' + srcv).toLowerCase().indexOf(qq) >= 0;
    })
    .slice()
    .sort(function (a, b) {
      var da = (isInvoice() ? a.invoice_date : a.proforma_date) || '';
      var db = (isInvoice() ? b.invoice_date : b.proforma_date) || '';
      if (da < db) return 1; if (da > db) return -1; return 0;
    });
  // Open and Paid use the All Invoices financial rules. Drafts comes only from
  // the separate Preload queue, regardless of an existing invoice's approval.
  // Void / cancelled / archived / deleted rows (shown only with "Show archived") count under All only, as All Invoices leaves them out.
  function mergedGroup(r) { var rs = r.record_status; if (rs === 'void' || rs === 'cancelled' || rs === 'archived' || rs === 'deleted') { return 'other'; } return invoiceListGroup(invoiceListStatus(r, rowCalc(r).paid)); }
  // Late (Max 5 Dec: "the ones that are late should be in red") — money still owed, due date before today, not voided /
  // archived (src/lib/invoice-sort-late.js). Uses the balance this list already shows. Try-out screen only; invoices only.
  var mergedToday = localToday();
  function mergedDaysLate(r) { if (!M || !isInvoice()) { return 0; } return invoiceDaysLate(r, rowCalc(r).balance, mergedToday); }
  // By customer (Max 5 Dec: "sort by customer and get their aggregated values ... what his totals are, how much he owes") —
  // one line per customer from the SAME rows and the SAME amounts the list shows (aggregateByCustomer adds them up, nothing else).
  function mergedCustKey(r) { return r.accounting_customer_id ? String(r.accounting_customer_id) : '__none__'; }
  function mergedCustItem(r) { var c = rowCalc(r); return { customerId: mergedCustKey(r), name: custName(r.accounting_customer_id), total: c.total, paid: c.paid, balance: settledOpen(r, c.balance), daysLate: mergedDaysLate(r), invoiceDate: r.invoice_date, dueDate: r.due_date }; }
  var mergedCustomers = null;   // By customer view lines
  var mergedCustSummary = null; // the one-customer strip above the list
  var mergedCounts = null;
  if (M && isInvoice()) {
    if (M.customerId) { displayRows = displayRows.filter(function (r) { return mergedCustKey(r) === M.customerId; }); } // a customer picked in By customer
    mergedCustomers = aggregateByCustomer(displayRows.map(mergedCustItem));
    mergedCounts = { all: displayRows.length, open: 0, paid: 0, draft: 0, late: 0, customers: mergedCustomers.length };
    mergedCounts.draft = preloadData ? matchingDrafts(preloadData.drafts, search, custName).length : null;
    displayRows.forEach(function (r) { var g = mergedGroup(r); if (g === 'open' || g === 'paid') { mergedCounts[g] += 1; } if (mergedDaysLate(r) > 0) { mergedCounts.late += 1; } });
    if (onlyDrafts) { displayRows = []; }
    else if (M.payFilter === 'late') { displayRows = displayRows.filter(function (r) { return mergedDaysLate(r) > 0; }); }
    else if (M.payFilter === 'customers') { /* the customer lines are shown instead of the invoice rows */ }
    else if (M.payFilter && M.payFilter !== 'all') { displayRows = displayRows.filter(function (r) { return mergedGroup(r) === M.payFilter; }); }
    // the strip: when a customer is picked, or every row shown belongs to one customer (e.g. the search found one customer) —
    // that customer's figures over ALL their invoices of this business (same archived / voided choice), not only the rows shown.
    var oneCust = M.customerId || null;
    if (!oneCust && M.payFilter !== 'customers' && displayRows.length > 0) {
      var k0 = mergedCustKey(displayRows[0]);
      if (displayRows.every(function (r) { return mergedCustKey(r) === k0; })) { oneCust = k0; }
    }
    if (!onlyDrafts && oneCust && M.payFilter !== 'customers') {
      var custAll = rows
        .filter(function (r) { return businessOfInvoice(r, custTagByIdOS) === bizFilter; })
        .filter(function (r) { if (showArchived) return true; var st = r.record_status; return st !== 'archived' && st !== 'void' && st !== 'cancelled'; })
        .filter(function (r) { return mergedCustKey(r) === oneCust; });
      mergedCustSummary = aggregateByCustomer(custAll.map(mergedCustItem))[0] || null;
    }
  }
  var mergedByCust = !!(mergedCustomers && M.payFilter === 'customers');
  function mergedCustValue(g, key) { return g[key]; }
  var mergedCustSort = (M && M.custSort) || CUSTOMER_DEFAULT_SORT;
  if (mergedCustomers) { mergedCustomers = sortInvoiceRows(mergedCustomers, mergedCustSort, mergedCustValue, CUSTOMER_SORT_COLUMNS); }
  var MERGED_CUST_HEAD = [['name', 'Customer'], ['count', 'Invoices', 1], ['invoiced', 'Invoiced', 1], ['paid', 'Paid', 1], ['owed', 'Owed', 1], ['late_owed', 'Late owed', 1], ['oldest_unpaid_due', 'Oldest unpaid due'], ['last_invoice', 'Last invoice']];
  var custCols = 'minmax(200px,1fr) 80px 120px 120px 120px 150px 130px 110px';
  // Column sort (Max 5 Dec: "sort by due date, or customers ... the balance, highest balance, or the paid amounts") — by the
  // values the list shows, blanks last; no sort chosen = the default newest first above. Try-out screen only.
  function mergedSortValue(r, key) {
    var inv = isInvoice();
    if (key === 'number') { return inv ? r.invoice_number : r.proforma_number; }
    if (key === 'release') { return inv ? r.release_number : null; }
    if (key === 'customer') { return custName(r.accounting_customer_id); }
    if (key === 'inv_date') { return inv ? r.invoice_date : r.proforma_date; }
    if (key === 'due_date') { return inv ? r.due_date : r.valid_until; }
    if (key === 'total') { return r.total_amount; }
    if (key === 'paid') { return inv ? rowCalc(r).paid : null; }
    if (key === 'balance') { return inv ? rowCalc(r).balance : null; }
    if (key === 'source') { return inv ? (r.source === 'wave_import' ? 'Wave' : 'Hub') : null; }
    if (key === 'status') { return inv ? invoiceStatusText(r) + ' ' + rowCalc(r).paymentStatus : labelStatus(r.status); }
    return null;
  }
  if (M && M.sort) { displayRows = sortInvoiceRows(displayRows, M.sort, mergedSortValue); }
  var MERGED_HEAD = [['number', 'Number'], ['release', 'Release #'], ['customer', 'Customer'], ['inv_date', 'Inv date'], ['due_date', 'Due date'], ['total', 'Total', 1], ['paid', 'Paid', 1], ['balance', 'Balance', 1], ['source', 'Source'], ['status', 'Status']];
  var MERGED_HEAD_INVOICE_ONLY = { release: 1, paid: 1, balance: 1, source: 1 }; // columns a proforma does not fill (shown as —), not sortable there
  function mergedHeadLabel(key) { var h = MERGED_HEAD.filter(function (x) { return x[0] === key; })[0]; if (!h) { return ''; } return key === 'due_date' && !isInvoice() ? 'Valid until' : h[1]; }
  function mergedCsv() {
    if (onlyDrafts || !displayRows.length) { return; }
    if (mergedCustomers && M.payFilter === 'customers') { // By customer: the customer lines, in the order shown
      var cl = [['customer', 'invoices', 'invoiced', 'paid', 'owed', 'late_owed', 'late_invoices', 'oldest_unpaid_due', 'last_invoice', 'business'].join(',')];
      mergedCustomers.forEach(function (g) { cl.push([g.name, g.count, g.invoiced, g.paid, g.owed, g.late_owed, g.late_count, g.oldest_unpaid_due, g.last_invoice, bizFilter === 'EG' ? 'Egypt' : 'US'].map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(',')); });
      var cb = new Blob(['﻿' + cl.join('\n')], { type: 'text/csv;charset=utf-8' });
      var ca = document.createElement('a'); ca.href = URL.createObjectURL(cb);
      ca.download = 'invoices-' + (bizFilter === 'EG' ? 'egypt' : 'us') + '-by-customer.csv'; ca.click();
      return;
    }
    var head = isInvoice() ? ['invoice', 'release', 'customer', 'invoice_date', 'due_date', 'total', 'paid', 'balance', 'currency', 'list_status', 'approval_status', 'source', 'in_wave', 'days_late', 'hub_invoice_status', 'hub_confirmed_at', 'wave_status']
      : ['proforma', 'customer', 'proforma_date', 'valid_until', 'total', 'currency', 'status'];
    var lines = [head.join(',')];
    displayRows.forEach(function (r) {
      var vals;
      if (isInvoice()) { var c0 = rowCalc(r); vals = [r.invoice_number, r.release_number, custName(r.accounting_customer_id), r.invoice_date, r.due_date, c0.total, c0.paid, c0.balance, String(r.currency || 'USD').toUpperCase(), invoiceListStatus(r, c0.paid), r.approval_status, r.source === 'wave_import' ? 'Wave' : 'Hub', r.wave_invoice_id ? 'yes' : 'no', mergedDaysLate(r) || '', r.hub_invoice_status, r.hub_confirmed_at, r.wave_status]; }
      else { vals = [r.proforma_number, custName(r.accounting_customer_id), r.proforma_date, r.valid_until, r.total_amount, String(r.currency || 'USD').toUpperCase(), r.status]; }
      lines.push(vals.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (isInvoice() ? 'invoices-' + (bizFilter === 'EG' ? 'egypt' : 'us') + '-' + (M && M.payFilter ? M.payFilter : 'all') : 'proformas-' + (bizFilter === 'EG' ? 'egypt' : 'us')) + '.csv'; a.click();
  }
  var mergedCountsKey = mergedCounts ? [mergedCounts.all, mergedCounts.open, mergedCounts.paid, mergedCounts.draft, mergedCounts.late, mergedCounts.customers].join('|') : '';
  useEffect(function () { if (M && typeof M.onCounts === 'function') { M.onCounts(mergedCounts); } }, [mergedCountsKey]); // eslint-disable-line
  // New Invoices: the four figures on top of the new screen = the By customer lines added up (same rows, same amounts, to the cent)
  var proTotals = PRO && mergedCustomers ? proInvoiceTotals(mergedCustomers) : null;
  var proTotalsKey = proTotals ? [proTotals.invoiced, proTotals.paid, proTotals.owed, proTotals.late_owed, proTotals.count, proTotals.late_count, proTotals.customers_owing].join('|') : '';
  useEffect(function () { if (PRO && typeof M.onTotals === 'function') { M.onTotals(proTotals); } }, [proTotalsKey]); // eslint-disable-line
  // When this list turns itself into the other kind (Convert to invoice switches to invoices), the try-out screen follows,
  // so its header never says Proformas over an invoice list. The convert itself is untouched.
  useEffect(function () { if (M && typeof M.onModeChange === 'function' && mode !== (props.defaultMode || 'invoices')) { M.onModeChange(mode); } }, [mode]); // eslint-disable-line
  // v55.83-NT — Release # inline column (Max: enter it right from the invoice list)
  var gcols = '92px 96px minmax(140px,1fr) 82px 82px 92px 82px 90px 54px 98px 142px';
  if (M) { gcols = '92px 104px minmax(160px,1fr) 86px 100px 100px 90px 96px 54px 156px 250px'; } // Invoices merge — wider Status / Actions so the two status labels and the buttons are not cut (layout only)

  function startNew() {
    editRead.current = null;
    setSaveBlock('');
    var today = new Date().toISOString().substring(0, 10);
    if (isInvoice()) setHdr({ invoice_number: '', release_number: '', accounting_customer_id: '', invoice_date: today, due_date: '', notes: '', terms: '', shipping_terms: '', shipping_cost_estimate: '' });
    else setHdr({ proforma_number: '', accounting_customer_id: '', proforma_date: today, valid_until: '', notes: '', terms: '' });
    setItems([blankItem()]); setEditing('new'); forgetShipActual(); // v55.83-YU: a new document knows nothing about actual costs yet
  }
  // v55.83-PQ (Max, 05:13): "upload invoices and from invoices it will create
  // the invoice based on data and show on both systems" — the reader proposes,
  // the HUMAN confirms in this same editor, the save flows to Wave + ClickBooks
  // like any hand-entered invoice.
  function importInvoiceFile(file) {
    if (!file) { return; }
    var rd = new FileReader();
    rd.onload = function () {
      var b64 = String(rd.result || '').split(',')[1] || '';
      setBusy(true);
      toast.success('Reading the invoice…');
      hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'extract_invoice', invoice_id: 'n/a', file_base64: b64, media_type: file.type, user_id: userProfile && userProfile.id }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!(j && j.ok && j.draft)) { toast.error((j && j.error) || 'Could not read the invoice.'); return; }
          var d2 = j.draft;
          var today2 = new Date().toISOString().substring(0, 10);
          var pickedCust = '';
          var cands = j.customer_candidates || [];
          if (cands.length > 0 && cands[0].score >= 0.99) { pickedCust = cands[0].id; } // exact-ish match only; otherwise the human picks
          setHdr({ invoice_number: d2.invoice_number || '', release_number: '', accounting_customer_id: pickedCust,
            invoice_date: d2.invoice_date || today2, due_date: d2.due_date || '',
            notes: (d2.notes || '') + (d2.customer_name && !pickedCust ? ((d2.notes ? ' · ' : '') + 'Document says customer: ' + d2.customer_name) : ''), terms: '', shipping_terms: '', shipping_cost_estimate: '' });
          var its = (d2.line_items || []).map(function (li) {
            return { description: li.description || '', quantity: String(li.quantity !== null && li.quantity !== undefined ? li.quantity : 1),
              unit_price: String(li.unit_price !== null && li.unit_price !== undefined ? li.unit_price : (li.line_total !== null && li.line_total !== undefined ? li.line_total : 0)),
              sku: '', product_ref: '', wave_product_id: '', wave_product_name: '' };
          });
          setItems(its.length ? its : [blankItem()]); forgetShipActual();
          setEditing('new');
          var msgs = (j.problems || []).slice();
          if (!pickedCust) { msgs.unshift(cands.length ? 'Pick the customer (best guesses are in the dropdown).' : 'Pick the customer.'); }
          if (msgs.length) { toast.error('Check before saving: ' + msgs.join(' ')); } else { toast.success('Invoice read — review every field, then Save.'); }
        })
        .catch(function (e) { toast.error('Import failed: ' + ((e && e.message) || 'network')); })
        .finally(function () { setBusy(false); });
    };
    rd.readAsDataURL(file);
  }
  // v55.83-PW (Max, 10:46): "should be able to click on button to actually
  // open invoice to edit if necessary from here" — any invoice peek's ✏ Edit
  // lands here: fetch the full row by id and open the SAME editor.
  function openEditById(id) {
    if (!id || !isInvoice() || !mayView) { return; }
    supabase.from('hub_invoice_register_32').select('*').eq('id', id).maybeSingle().then(function (r) {
      if (!r || !r.data) { toast.error('Could not open that invoice.'); return; }
      if (!mayScopedEdit(r.data) && (locked(r.data) || !mayEdit)) { setEditing(null); openView(r.data); }
      else { startEdit(r.data); }
    });
  }
  // v55.83-WJ (Max: "take me to the exact invoice and exact area where i would enter that amount") — when another screen opens an
  // invoice FOR ITS SHIPPING COST (window.__ntInvoiceFocus = 'shipping'), the edit window scrolls to the shipping box, outlines it,
  // opens the internal breakdown and puts the cursor in the cost box. The hint is used once.
  var sSF = useState(false); var shipFocus = sSF[0]; var setShipFocus = sSF[1];
  useEffect(function () {
    if (!editing || typeof window === 'undefined' || window.__ntInvoiceFocus !== 'shipping') { return; }
    window.__ntInvoiceFocus = null; setShipFocus(true);
    setTimeout(function () { var box = document.getElementById('nt-invoice-shipping'); if (box) { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); box.style.outline = '3px solid #f59e0b'; setTimeout(function () { box.style.outline = ''; }, 4000); } var inp0 = document.getElementById('nt-invoice-ship-cost'); if (inp0 && !inp0.disabled) { inp0.focus(); } }, 250);
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () { if (!editing && shipFocus) { setShipFocus(false); } }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(function () {
    if (!mayView || mode !== 'invoices') { return; }
    var pending = typeof window !== 'undefined' ? window.__ntOpenInvoiceEdit : null;
    if (pending) { window.__ntOpenInvoiceEdit = null; openEditById(pending); }
    function onEvt(e) { if (e && e.detail) { window.__ntOpenInvoiceEdit = null; openEditById(e.detail); } }
    window.addEventListener('nt-open-invoice-edit', onEvt);
    return function () { window.removeEventListener('nt-open-invoice-edit', onEvt); };
  }, [mayView, mayEdit, modulePerms[US_INVOICE_EDIT_PERMISSION], mode]); // eslint-disable-line
  // v55.83-TG — the invoice's shipping terms live in pl_invoice_terms (server route; the browser cannot read that table)
  function loadShippingTerms(invId, cb, isCurrent) {
    if (!invId) { return; }
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'get_shipping_terms', invoice_id: invId, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error('Shipping options could not be loaded.');
        if (isCurrent && !isCurrent()) return;
        setShipActualFor(j.cost_is_actual === true && String(j.release_number || '').trim() ? String(j.release_number).trim() : null);
        cb({ ...(j.who_pays || {}), who_pays_ready: j.who_pays_ready === true, shipping_terms: j.shipping_terms || '', shipping_cost_estimate: j.shipping_cost_estimate === null || j.shipping_cost_estimate === undefined ? '' : String(j.shipping_cost_estimate), markup_override_note: j.markup_override_note || '' }, j.shipping_updated_at || null);
      })
      .catch(function () {
        if (!isCurrent || isCurrent()) {
          setHdr(function (h) { return { ...h, who_pays_ready: 'error' }; });
          toast.error('Shipping options could not be loaded. Reopen the invoice to retry.');
        }
      });
  }
  // A saved invoice gets its capability and answers together. A draft uses its own revision.
  var [newPayersReady, setNewPayersReady] = useState(null);
  useEffect(function () {
    if (editing !== 'new' || !isInvoice()) return;
    var live = true;
    setNewPayersReady(null);
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'who_pays_ready' }) }).then(function (r) { return r.json(); }).then(function (j) {
      if (live) setNewPayersReady(j && j.ok && typeof j.ready === 'boolean' ? j.ready : 'error');
    }, function () { if (live) setNewPayersReady('error'); });
    return function () { live = false; };
  }, [editing, mode]);
  var payersState = preload ? !!preloadData?.payersReady : editing === 'new' ? newPayersReady : hdr.who_pays_ready;
  var payersOn = payersState === true;
  function invoiceShippingCost() {
    return payersOn && hdr.shipping_terms !== 'EXW' && !shipCostIsActual() ? ktcShippingCostText(hdr) : hdr.shipping_cost_estimate;
  }
  function payerValidation() {
    var checked = checkWhoPays(hdr);
    if (!checked.ok) return { block: checked.error };
    return whoPaysTermsProblem(hdr.shipping_terms, checked) || {};
  }
  var [scopedLinesReady, setScopedLinesReady] = useState(null);
  var [scopedShippingReady, setScopedShippingReady] = useState(false);
  var [scopedMarkupRequired, setScopedMarkupRequired] = useState(false);
  var [serverCredit, setServerCredit] = useState(null); // Max 10 Dec — the server's own paid figure + credit access, after a "below paid" answer
  var editRead = useRef(null);
  function startEdit(row) {
    var request = { id: row.id };
    editRead.current = request;
    setScopedLinesReady(null);
    setScopedShippingReady(false);
    setScopedMarkupRequired(false);
    setServerCredit(null);
    setSaveBlock('');
    forgetShipActual();
    var tbl = isInvoice() ? 'accounting_invoice_items' : 'accounting_proforma_items';
    var key = isInvoice() ? 'invoice_id' : 'proforma_id';
    setHdr(Object.assign({ shipping_terms: '', shipping_cost_estimate: '' }, row)); setEditing(row); setItems([blankItem()]);
    if (isInvoice()) {
      loadShippingTerms(row.id, function (t, revision) {
        request.shipping = t;
        request.shippingRevision = revision;
        setHdr(function (h) { return Object.assign({}, h, t); });
        setScopedShippingReady(true);
      }, function () { return editRead.current === request; });
    }
    supabase.from(tbl).select('*').eq(key, row.id).order('sort_order', { ascending: true }).then(function (r) {
      if (editRead.current !== request) return;
      if (!r || r.error) { toast.error('Could not load invoice lines.'); return; }
      setScopedLinesReady(row.id);
      var its = ((r && r.data) || []).map(function (it) { return { id: it.id, description: it.description || '', quantity: String(it.quantity != null ? it.quantity : 1), unit_price: String(it.unit_price != null ? it.unit_price : 0), sku: it.sku || '', product_ref: it.product_ref || '', wave_product_id: it.wave_product_id || '', wave_product_name: it.wave_product_name || '' }; });
      request.products = new Map(its.map(function (it) { return [it.id, it.wave_product_id]; }));
      setItems(its.length ? its : [blankItem()]);
    });
  }
  // v55.83-QZ (Max, Nov 8 11:51: "need to be able to duplicate bills or
  // invoices with the ability to edit the fields"). Opens the editor as a NEW
  // document prefilled from this one — customer, lines (fresh, no ids),
  // release, notes, terms; today's date with the same payment terms; NUMBER
  // left blank on purpose (never a duplicate invoice number). Saves as a
  // brand-new DRAFT — nothing about the original (payments, Wave link,
  // approval) is copied.
  function startDuplicate(row) {
    var request = {};
    editRead.current = request;
    var tbl = isInvoice() ? 'accounting_invoice_items' : 'accounting_proforma_items';
    var key = isInvoice() ? 'invoice_id' : 'proforma_id';
    var today = new Date().toISOString().substring(0, 10);
    var d0 = isInvoice() ? row.invoice_date : row.proforma_date;
    var e0 = isInvoice() ? row.due_date : row.valid_until;
    var span = (d0 && e0) ? Math.round((Date.parse(e0) - Date.parse(d0)) / 86400000) : null;
    var newEnd = (span != null && span >= 0) ? new Date(Date.parse(today) + span * 86400000).toISOString().substring(0, 10) : '';
    if (isInvoice()) { setHdr({ invoice_number: '', release_number: row.release_number || '', accounting_customer_id: row.accounting_customer_id || '', invoice_date: today, due_date: newEnd, notes: row.notes || '', terms: row.terms || '', shipping_terms: '', shipping_cost_estimate: '' }); loadShippingTerms(row.id, function (t) { setHdr(function (h) { return Object.assign({}, h, t, { markup_override_note: '' /* v55.83-XV — a copy needs its own reason */ }); }); }, function () { return editRead.current === request; }); }
    else { setHdr({ proforma_number: '', accounting_customer_id: row.accounting_customer_id || '', proforma_date: today, valid_until: newEnd, notes: row.notes || '', terms: row.terms || '' }); }
    setEditing('new'); setItems([blankItem()]);
    supabase.from(tbl).select('*').eq(key, row.id).order('sort_order', { ascending: true }).then(function (r) {
      if (editRead.current !== request) return;
      var its = ((r && r.data) || []).map(function (it) { return { description: it.description || '', quantity: String(it.quantity != null ? it.quantity : 1), unit_price: String(it.unit_price != null ? it.unit_price : 0), sku: it.sku || '', product_ref: it.product_ref || '', wave_product_id: it.wave_product_id || '', wave_product_name: it.wave_product_name || '' }; });
      setItems(its.length ? its : [blankItem()]);
    });
    toast.success('Copy opened as a NEW draft — give it its own number, change anything, then Save.');
  }
  var viewShip = useInvoiceShipping(viewing && isInvoice() ? viewing : null); // Max 30 Dec 2026 — the order behind the release, and who may see the breakdown
  function readViewPayments(id) {
    return supabase.from('accounting_invoice_payments').select('*').eq('accounting_invoice_id', id).order('payment_date', { ascending: true })
      .then(function (r) { return r.error ? null : (r.data || []); }).catch(function () { return null; });
  }
  function openView(row) {
    var request = { id: row.id };
    viewRead.current = request;
    setViewing(row); setViewItems([]); setViewPayments([]); setViewLoading(true);
    var tbl = isInvoice() ? 'accounting_invoice_items' : 'accounting_proforma_items';
    var key = isInvoice() ? 'invoice_id' : 'proforma_id';
    var pItems = supabase.from(tbl).select('*').eq(key, row.id).order('sort_order', { ascending: true }).then(function (r) { return (r && r.data) || []; }).catch(function () { return []; });
    var pPays = isInvoice()
      ? readViewPayments(row.id)
      : Promise.resolve([]);
    Promise.all([pItems, pPays]).then(function (res) {
      if (viewRead.current === request) { setViewItems(res[0]); setViewPayments(res[1] || []); }
    }).finally(function () { if (viewRead.current === request) { setViewLoading(false); } });
  }
  // back from the bank line of a payment (AccountingTab, 'nt-acct-returned'): a match may have been changed there, so the payments are read again,
  // and the whole list too when they are not the same any more
  var backFromBank = useRef(null);
  backFromBank.current = function () {
    var request = viewRead.current; if (!viewing || !request || request.id !== viewing.id || !isInvoice()) { return; }
    var key = function (l) { return (l || []).map(function (p) { return p.id + '|' + p.amount + '|' + p.bank_transaction_id + '|' + p.voided + '|' + p.sync_status; }).join(); };
    var before = key(viewPayments);
    readViewPayments(request.id).then(function (now) { if (now && viewRead.current === request && key(now) !== before) { setViewPayments(now); load(); } });
  };
  useEffect(function () {
    var on = function (e) { var s = e && e.detail && e.detail.sub; if (s === 'invoices' || s === 'invoices_merged') { backFromBank.current(); } };
    window.addEventListener('nt-acct-returned', on);
    return function () { window.removeEventListener('nt-acct-returned', on); };
  }, []);
  function cashReceiptSaved(invoiceId) {
    var request = viewRead.current;
    load();
    if (!request || request.id !== invoiceId) { return; }
    return readViewPayments(invoiceId).then(function (payments) {
      if (viewRead.current !== request) { return; }
      if (payments) { setViewPayments(payments); }
      else { toast.error('Cash receipt saved. Reopen the invoice to refresh payment history.'); }
    });
  }
  // List-row paid/balance/status derived from loaded payment rows (+ wave_imported_paid),
  // so the blotter is correct even when the stored amount_paid/balance_due are stale.
  function rowCalc(row) {
    var total = row.total_amount != null ? roundMoney(Number(row.total_amount)) : 0;
    var waveImp = Number(row.wave_imported_paid) || 0;
    var hub = Number(hubPaidMap[row.id]) || 0;
    var paid = roundMoney(waveImp + hub);
    var balance = roundMoney(Math.max(0, total - paid));
    var status = paid <= 0.0001 ? 'unpaid' : (balance <= 0.0001 ? 'paid' : 'partial');
    return { total: total, paid: paid, balance: balance, paymentStatus: status };
  }
  function viewCalc() {
    var lineSum = 0;
    viewItems.forEach(function (it) {
      var lt = (it.line_total != null && Number(it.line_total) !== 0) ? Number(it.line_total) : (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
      lineSum += lt;
    });
    lineSum = roundMoney(lineSum);
    var docTot = (viewing && viewing.total_amount != null) ? roundMoney(Number(viewing.total_amount)) : lineSum;
    var adjustment = roundMoney(docTot - lineSum);
    var waveImported = viewing ? (Number(viewing.wave_imported_paid) || 0) : 0;
    var hubPaid = 0;
    viewPayments.forEach(function (p) { if (!isPaymentVoid(p)) { hubPaid += Number(p.amount) || 0; } });
    hubPaid = roundMoney(hubPaid);
    var paid = roundMoney(waveImported + hubPaid);
    var balance = roundMoney(Math.max(0, docTot - paid));
    var paymentStatus = paid <= 0.0001 ? 'unpaid' : (balance <= 0.0001 ? 'paid' : 'partial');
    return { lineSum: lineSum, docTot: docTot, adjustment: adjustment, waveImported: waveImported, hubPaid: hubPaid, paid: paid, balance: balance, paymentStatus: paymentStatus };
  }
  function uh(k, v) { setHdr(function (h) { return changeInvoiceField(h, k, v); }); }
  function ui(i, k, v) { var c = items.slice(); c[i] = Object.assign({}, c[i]); c[i][k] = v; setItems(c); }
  // v55.83-MS (Codex delta 5) — selecting a Wave product is SYNC METADATA ONLY: it sets the line's
  // wave_product_id (the required Wave accounting carrier) + name, and NEVER touches the user's description,
  // quantity, or unit price. The Hub line description pushes to Wave verbatim (per-line override), so the
  // carrier product's name/description must not clobber what the user deliberately typed.
  function setLineWaveProduct(i, productId) {
    var prod = null; waveProducts.forEach(function (p) { if (p.wave_product_id === productId && (!preload || p.wave_business_id === US_WAVE_BUSINESS_ID)) { prod = p; } });
    var c = items.slice(); c[i] = Object.assign({}, c[i] || {});
    c[i].wave_product_id = productId || '';
    c[i].wave_product_name = prod ? (prod.name || '') : '';
    setItems(c);
  }
  // v55.83-MS (Codex QA #1) — change a line's Wave product. Always update local state; if the invoice is LOCKED
  // (approved/pending) and the line already exists (has an id), persist the mapping immediately via the
  // metadata-only server action so the per-line product can be set WITHOUT reopening the invoice's financials.
  function onLineProductChange(i, productId) {
    var existing = items[i];
    var prevProductId = existing ? (existing.wave_product_id || '') : '';
    setLineWaveProduct(i, productId);
    if (locked(editing) && existing && existing.id && editing && editing.id) {
      var prod = null; waveProducts.forEach(function (p) { if (p.wave_product_id === productId) { prod = p; } });
      hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_line_product', invoice_id: editing.id, item_id: existing.id, wave_product_id: productId || null, wave_product_name: prod ? (prod.name || '') : null, user_id: (userProfile && userProfile.id) || null }) })
        .then(function (r) { return r.json(); })
        .then(function (d) { if (d && d.ok) { toast.success('Wave product mapped to this line (no financial change).'); } else { toast.error('Mapping failed: ' + ((d && d.error) || 'unknown') + ' — reverted.'); setLineWaveProduct(i, prevProductId); } })
        // v55.83-MS (Codex caution) — the dropdown is optimistic; on a failed/blocked server write, REVERT the
        // local selection so a failed mapping is never mistaken for persisted Hub state.
        .catch(function (e) { toast.error('Mapping failed: ' + ((e && e.message) || 'network error') + ' — reverted.'); setLineWaveProduct(i, prevProductId); });
    }
  }
  function addItem() { setItems(items.concat([blankItem()])); }
  function rmItem(i) { var c = items.slice(); c.splice(i, 1); setItems(c.length ? c : [blankItem()]); }

  function scopedEditor(row) { return mayScopedEdit(row) && (!mayEdit || (getInvStatus(row) === 'approved' && !mayApprove)); }
  function locked(row) {
    if (row?.preload) return busy || !canWriteDraft;
    return isInvoice() && getInvStatus(row) === 'approved' && !scopedEditor(row);
  }
  // Max 10 Dec 2026 — paid now vs the new total. Paid = Wave-imported paid + the Hub's non-void payments
  // (or the server's own figure after it answered "below paid"). Null when the new total is not below paid.
  function creditInfo() {
    if (!isInvoice() || !editing || editing === 'new' || scopedLinesReady !== editing.id) return null;
    var fromServer = serverCredit && serverCredit.id === editing.id ? serverCredit : null;
    var paid = fromServer && fromServer.paid != null ? roundMoney(Number(fromServer.paid))
      : roundMoney((Number(editing.wave_imported_paid) || 0) + (Number(hubPaidMap[editing.id]) || 0));
    var total = docTotal(items, hubOnly);
    if (!(paid > 0) || total >= paid - 0.005) return null;
    var may = fromServer && typeof fromServer.may_credit === 'boolean' ? fromServer.may_credit : mayCreditExtra(editing);
    return { paid: paid, total: total, extra: roundMoney(paid - total), may: may, us: mayUsServerEdit(editing) };
  }
  function saveScopedInvoice(credit) {
    if (scopedLinesReady !== editing.id) return;
    var invId = editing.id;
    var request = editRead.current;
    var previousShipping = request && request.shipping;
    var shipping = previousShipping && (hdr.shipping_terms !== previousShipping.shipping_terms ||
      hdr.shipping_cost_estimate !== previousShipping.shipping_cost_estimate ||
      (payersOn && JSON.stringify(payerFields(hdr)) !== JSON.stringify(payerFields(previousShipping))))
      ? { terms: hdr.shipping_terms, cost: invoiceShippingCost(), who_pays: payersOn ? payerFields(hdr) : undefined, expected_updated_at: request.shippingRevision } : null;
    if (shipping && payersOn) {
      var issue = payerValidation();
      if (issue.block) { setSaveBlock(issue.block); toast.error(issue.block); return; }
      if (issue.warn && !window.confirm(issue.warn)) return;
    }
    var details = {};
    ['accounting_customer_id', 'invoice_number', 'release_number', 'invoice_date'].forEach(function (field) {
      if ((hdr[field] || null) !== (editing[field] || null)) details[field] = hdr[field] || null;
    });
    var reason = getInvStatus(editing) === 'approved' ? window.prompt('Why are you changing this approved invoice?') : null;
    if (getInvStatus(editing) === 'approved' && (!reason || !reason.trim())) return;
    setBusy(true);
    setSaveBlock('');
    hubFetch('/api/accounting/invoice-write', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign(details, { action: 'edit_us_invoice', invoice_id: editing.id, expected_updated_at: editing.updated_at,
        due_date: hdr.due_date || null, notes: hdr.notes || null, terms: hdr.terms || null, reason: reason,
        shipping: shipping, markup_override_note: hdr.markup_override_note || '',
        credit_reason: credit ? credit.reason : null, credit_expected: credit ? credit.expected : null,
        items: items.filter(function (it) { return it.id || (it.description || '').trim() || Number(it.unit_price) || it.wave_product_id; })
          .map(function (it) {
            var line = { id: it.id, description: it.description, quantity: it.quantity, unit_price: it.unit_price };
            if (!it.id || request.products.get(it.id) !== it.wave_product_id) line.wave_product_id = it.wave_product_id;
            return line;
          }) })),
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.code === 'markup_note_needed') setScopedMarkupRequired(true);
      if (j.code === 'below_paid') setServerCredit({ id: invId, paid: j.paid, may_credit: j.may_credit });
      if (!j.ok) throw new Error(j.error || 'The invoice was not saved.');
      var moved = j.credit && Number(j.credit.credit_total) > 0 ? Number(j.credit.credit_total) : 0;
      if (moved) toast.success('Saved. $' + fmt(moved) + ' moved to an open credit for the customer' + (j.reopened ? ' — returned for approval' : '') + '.', { duration: 10000 });
      else toast.success(j.reopened ? 'Saved and returned for approval' : 'Saved');
      setEditing(null); load();
    }).catch(function (e) { setSaveBlock(e.message || 'The invoice was not saved.'); toast.error(e.message || 'The invoice was not saved.'); })
      .finally(function () { setBusy(false); });
  }

  // v55.83-TZ (Yasmeen, Nov 17: "the system will not allow me to save") — why Save stopped, in red next to the button (the pop-up alone was missed)
  var sSb = useState(''); var saveBlock = sSb[0]; var setSaveBlock = sSb[1];
  // v55.83-YP (Max, Nov 24) — shipActualFor = the Release # text whose COMPLETE breakdown is typed (the actual costs): only then is cost + 7% checked.
  // autoShip = the amount the Hub itself last put on the shipping line, so a line priced by hand is never overwritten.
  var sAc = useState(null); var shipActualFor = sAc[0]; var setShipActualFor = sAc[1];
  var sAu = useState(null); var autoShip = sAu[0]; var setAutoShip = sAu[1];
  function forgetShipActual() { setShipActualFor(null); setAutoShip(null); }
  function shipCostIsActual() { var r = String(hdr.release_number || '').trim(); return !!r && shipActualFor === r; }
  function autoShipLine(costText, terms) {
    if (locked(editing)) { return; }
    var a = autoShippingLine(items, costText, autoShip, terms, isTransportLine, blankItem);
    if (a.changed) { setItems(a.items); setAutoShip(a.amount); toast.success(a.why === 'added' ? ('Shipping line added at $' + Number(a.amount).toFixed(2) + ' (the cost you typed). Change the amount if you charge more or less.') : ('The shipping line now follows the cost: $' + Number(a.amount).toFixed(2) + '.')); }
  }
  // AHS.25 — the release identifies a Warehouse order. Only its America Reference Number
  // supplies an Invoice #. Keep manual and extracted numbers intact until the editor chooses Apply.
  const draftCustomers = preload ? customers.filter(c => c.wave_business_id === US_WAVE_BUSINESS_ID &&
    !c.merged_into && (c.status || 'active') === 'active' && (c.record_status || 'active') === 'active') : [];
  const billTo = preload && draftCustomers.find(c => c.id === hdr.accounting_customer_id);
  function draftCustomerLabel(c) {
    return [c.company_name || c.contact_name, c.email, c.city, '#' + String(c.id).slice(-8)].filter(Boolean).join(' · ');
  }
  function openPreload(row) {
    if (!preloadScope || busy || preloadPending.current) return;
    editRead.current = null;
    forgetShipActual();
    setShipFocus(false); // a draft never opens the internal breakdown by itself
    setSaveBlock('');
    setScopedMarkupRequired(false);
    setAskNote('');
    setPostedCheck(null);
    // Deliberately no invoice id, item ids or legacy approval fields in this editor.
    setEditing({ preload: row, viewer });
    const [header, shown] = draftForm(row);
    setHdr(header);
    setItems(shown);
    preloadOpened.current = JSON.stringify([header, shown]);
  }
  function draftForm(row, defaultDate = localToday()) {
    const header = { invoice_date: defaultDate, accounting_customer_id: '', ...row.header,
      invoice_number: row.invoice_number, release_number: row.release_number };
    const lines = (row.items || []).map(line => ({
      description: line.description || '', quantity: String(line.quantity ?? ''), unit_price: String(line.unit_price ?? ''),
      sku: line.sku || '', product_ref: line.product_ref || ''
    }));
    return [header, lines.length ? lines : [blankItem()]];
  }
  function recoveryOptions() {
    if (!staleDraft || !preloadData?.canWrite || !preloadOpened.current || editing.viewer !== viewer || preload.blocked_reason) return null;
    const row = preloadData.drafts.find(r => r.order_id === preload.order_id);
    if (!row || row.blocked_reason || !(row.revision > preload.revision) ||
        row.invoice_number !== preload.invoice_number || row.release_number !== preload.release_number ||
        row.warehouse_customer !== preload.warehouse_customer) return null;
    const base = JSON.parse(preloadOpened.current);
    const saved = draftForm(row, base[0].invoice_date);
    return { row, saved, ...recoverPreload(base, [hdr, items], saved) };
  }
  function reviewChanges(choice) {
    const options = recoveryOptions();
    if (!options || busy || preloadPending.current) return;
    const [header, lines] = options[choice];
    setEditing({ preload: options.row, viewer });
    setHdr(header);
    setItems(lines);
    preloadOpened.current = JSON.stringify(options.saved);
    forgetShipActual();
    setScopedMarkupRequired(false);
    setSaveBlock('');
    setPostedCheck(null);
    toast.success('Changes combined for review. Nothing has been saved yet.');
  }
  function verifiedPost(row) {
    return row?.status === 'confirmed' && row.invoice_id && row.already_confirmed === true &&
      Number(row.order_id) === Number(preload.order_id) && row.invoice_number === preload.invoice_number &&
      row.release_number === preload.release_number;
  }
  async function checkPosted() {
    if (!preloadData?.canConfirm || editing.viewer !== viewer || busy || preloadPending.current) return;
    preloadPending.current = true;
    setBusy(true);
    try {
      const res = await hubFetch('/api/accounting/preload-invoices?confirmed_order_id=' + encodeURIComponent(preload.order_id), { cache: 'no-store' });
      const result = await res.json();
      if (!res.ok || !result.ok || !verifiedPost(result.draft)) {
        setSaveBlock(result.error || 'Could not verify this invoice. Refresh Drafts before continuing.');
        return;
      }
      setPostedCheck(result.draft);
      setSaveBlock('');
    } catch {
      setSaveBlock('Could not check the confirmation. Try again when connected.');
    } finally {
      preloadPending.current = false;
      setBusy(false);
      setPreloadVersion(v => v + 1);
    }
  }
  function recoveryNotice() {
    if (postedCheck && verifiedPost(postedCheck)) return <div role="status" className="bg-emerald-950 text-emerald-100 p-3 rounded">
      Invoice #{postedCheck.invoice_number} is already confirmed for release {postedCheck.release_number}. No additional changes were posted. Review your entries here before leaving.
      <button type="button" className="ml-2 underline font-bold" disabled={busy} onClick={() => {
        pendingView.current = { ...postedCheck, viewer };
        setEditing(null); setDraftTab(false); setPreloadList(null); setSearch(postedCheck.invoice_number);
        if (M && props.onGo) props.onGo('invoices');
        load();
      }}>Open confirmed invoice</button>
    </div>;
    const options = recoveryOptions();
    const button = 'mt-2 mr-2 rounded bg-sky-800 px-3 py-2 text-white font-bold';
    return <div role="alert" className="bg-amber-950 text-amber-100 p-3 rounded">
      {staleDraft && 'This draft is no longer current. '}
      {options ? <>
        A newer draft is available. Keep changes made in different fields and review before saving.
        {options.conflicts.length > 0 ? <>
          <p>Both versions changed the sections below. Choose which version to keep for those sections.</p>
          {options.conflicts.map(c => <details key={c.label} className="my-2"><summary className="cursor-pointer font-bold">{c.label} · Compare changes</summary>
            <div className="grid md:grid-cols-2 gap-2">{[['Yours', c.typed], ['Saved', c.latest]].map(([label, value]) =>
              <div key={label}><b>{label}</b>{(Array.isArray(value) ? value : [value]).map((obj, n) =>
                <div key={n} className="border-t border-amber-700 py-1 break-words">{Object.entries(obj).map(([k,v]) =>
                  <div key={k}>{k.replaceAll('_', ' ')} · {k === 'accounting_customer_id' ? (draftCustomers.find(d => d.id === v)?.company_name || v || '—') : String(v === '' ? '—' : v)}</div>)}</div>)}</div>)}</div>
          </details>)}
          <button type="button" disabled={busy} className={button} onClick={() => reviewChanges('mine')}>Keep mine for conflicts</button>
          <button type="button" disabled={busy} className={button} onClick={() => reviewChanges('theirs')}>Use saved for conflicts</button>
        </> : <button type="button" disabled={busy} className={button} onClick={() => reviewChanges('mine')}>Combine and review</button>}
      </> : <>
        {staleDraft && 'Check the invoice or refresh Drafts before continuing.'}
        {preloadData?.canConfirm && <button type="button" disabled={busy} className={button} onClick={checkPosted}>Check confirmed invoice</button>}
      </>}
    </div>;
  }
  async function postPreload(action) {
    if (!preload || editing.viewer !== viewer || busy || preloadPending.current || !preloadScope) return;
    if (action === 'confirm' ? !canConfirmDraft : action !== 'save' || !canWriteDraft) return;
    const lines = items.filter(it => it.description.trim() || it.sku || it.product_ref ||
      !['', '1'].includes(it.quantity) || !['', '0'].includes(it.unit_price));
    function problem(message) { setSaveBlock(message); toast.error(message); }
    if (action === 'confirm') {
      if (!billTo) return problem('Choose an active US accounting customer to bill.');
      if (!hdr.invoice_date) return problem('Enter the invoice date.');
      if (!lines.length || lines.some(it => !it.description.trim() || !(Number(it.quantity) > 0) ||
          !it.unit_price.trim() || !Number.isFinite(Number(it.unit_price))) || !(docTotal(lines, hubOnly) > 0)) {
        return problem('Enter a description, positive quantity and unit price for each line. The invoice total must be positive.');
      }
      const issue = payersOn ? payerValidation() : {};
      if (issue.block) return problem(issue.block);
      const check = checkShippingTerms(hdr.shipping_terms, invoiceShippingCost(),
        lines.map(it => ({ description: it.description, amount: itemTotal(it, hubOnly) })), isTransportLine, { costIsActual: shipCostIsActual() });
      if (!check.ok) return problem(check.error);
      if (check.markup && String(hdr.markup_override_note || '').trim().length < MARKUP_NOTE_MIN) {
        setScopedMarkupRequired(true);
        return problem('Enter the reason for charging below shipping cost plus 7%.');
      }
      if (issue.warn) check.warnings.push(issue.warn);
      const warnings = check.warnings.length ? check.warnings.join('\n') + '\n\n' : '';
      if (!window.confirm(warnings + 'Confirm invoice #' + preload.invoice_number + ' for ' + draftCustomerLabel(billTo) +
          '?\nRelease ' + preload.release_number + ' · $' + fmt(docTotal(lines, hubOnly)) + '\nThis invoice will count toward sales and balances.')) return;
    }
    setSaveBlock('');
    preloadPending.current = true;
    setBusy(true);
    try {
      const result = await updatePreload(preload, action, canWriteDraft ? hdr : null, lines);
      if (result.already_confirmed) {
        if (!verifiedPost(result)) return problem('The saved invoice details changed. Check Invoices before continuing.');
        setPostedCheck(result);
        return;
      }
      setEditing(null);
      toast.success('Invoice #' + preload.invoice_number + (action === 'save' ? ' saved as a draft.' : ' confirmed.'));
      if (action === 'confirm') {
        setDraftTab(false);
        setSearch('');
        setPreloadList(null);
        if (M && props.onGo) props.onGo('invoices');
        load();
      }
    } catch (err) {
      problem(err.message || 'Check the draft status before trying again.');
    } finally {
      preloadPending.current = false;
      setBusy(false);
      setPreloadVersion(v => v + 1);
    }
  }
  // Ask Max is optional. It saves the draft, then puts a notice on the owner's bell. Confirm never waits for it.
  async function askMax() {
    if (!preload || editing.viewer !== viewer || busy || preloadPending.current || !preloadScope || !canWriteDraft) return;
    const lines = items.filter(it => it.description.trim() || it.sku || it.product_ref ||
      !['', '1'].includes(it.quantity) || !['', '0'].includes(it.unit_price));
    // Asked already, nothing typed for Max and nothing changed since the draft was opened: one question is enough.
    if (askWaiting && !askNote.trim() && preloadOpened.current === JSON.stringify([hdr, items])) {
      toast.success('Max was already asked about this version of the draft and nothing changed since, so no second notice was sent. You can confirm it without waiting.');
      return;
    }
    setSaveBlock('');
    preloadPending.current = true;
    setBusy(true);
    let saved = null;
    try {
      saved = await updatePreload(preload, 'save', hdr, lines);
      await sendAsk(saved.order_id, saved.revision, askNote);
      setEditing(null);
      setAskNote('');
      toast.success('Invoice #' + preload.invoice_number + ' saved and Max was asked. You can confirm it without waiting.');
    } catch (err) {
      const message = err.message || 'Check the draft status before trying again.';
      if (saved) {
        // The draft is saved as a new revision; only the question failed. Close so Drafts reloads that revision.
        setEditing(null);
        toast.error('The draft was saved, but Max was not asked: ' + message + ' Open the draft and press Ask Max again.');
      } else {
        setSaveBlock(message);
        toast.error(message);
      }
    } finally {
      preloadPending.current = false;
      setBusy(false);
      setPreloadVersion(v => v + 1);
    }
  }
  function openAskedDraft(orderId) {
    const row = preloadData?.drafts.find(d => Number(d.order_id) === Number(orderId));
    if (!row) { toast.error('That draft is not in the list right now. Open Drafts and refresh.'); return; }
    openPreload(row);
  }
  // v55.83-AIA — a phone alert about Ask Max lands here. props.deepLink.ask = { order, n } comes from the page (<hub>/?ask=<order>).
  // It waits for the drafts list, then opens that draft through the same door as "Open draft". One try per alert, and it never
  // replaces an invoice or draft that is already open on this screen (unsaved typing stays).
  const askJump = props.deepLink && props.deepLink.ask;
  useEffect(() => {
    if (!askJump || !askJump.order || !askJump.n || askJumpHandled === askJump.n) return;
    if (!mayView || !isInvoice()) return;
    if (!preloadScope) { askJumpHandled = askJump.n; toast.error('Switch to the US business to open the draft from that alert.'); return; }
    if (!preloadData || busy || preloadPending.current) return; // the Drafts list is still loading
    askJumpHandled = askJump.n;
    if (editing) { toast.error('Save or close what is open here first. Then open the draft under Drafts, or under Waiting for your answer.'); return; }
    const row = preloadData.drafts.find(d => Number(d.order_id) === Number(askJump.order));
    if (!row) { toast.error('The draft from that alert is not in the Drafts list any more. It may already be confirmed.'); return; }
    openPreload(row);
    toast.success('Opened from your alert. Taking you to the Ask Max box of this draft.');
    // the draft is long, most of all on a phone: bring the Ask Max box (the question and the answer buttons) into view once it is drawn
    [700, 1800].forEach(ms => setTimeout(() => {
      try { const box = document.querySelector('section[aria-label="Ask Max"]'); if (box) box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* it stays where it is */ }
    }, ms));
  }, [askJump && askJump.n, preloadScope, preloadData, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  var [americaResult, setAmericaResult] = useState(null);
  var [americaRetry, setAmericaRetry] = useState(0);
  var americaRelease = !hubOnly && isInvoice() && mayView && editing && (mayEdit || scopedEditor(editing)) && !locked(editing)
    ? referenceRelease(editing, waveBiz, hdr.release_number) : '';
  var americaId = editing && editing !== 'new' ? editing.id : null;
  var americaKey = americaRelease ? JSON.stringify([userProfile && userProfile.id, americaId, americaRelease, americaRetry]) : '';
  var americaCurrent = americaResult && americaResult.key === americaKey ? americaResult : null;
  var americaMatch = americaCurrent && americaCurrent.reference;
  // v55.83-AKI / ALB: no America number. Only a ticked Canadian order uses its order number: it fills in by itself, the button puts it back
  var ownNumber = americaCurrent && americaCurrent.canada;
  var americaNote = referenceNote(americaRelease, americaCurrent, hdr.invoice_number);
  const reservedDraft = editing === 'new' && preloadData?.drafts.find(row =>
    (row.release_number && String(row.release_number).trim() === String(hdr.release_number || '').trim()) ||
    (row.invoice_number && String(row.invoice_number).trim() === String(hdr.invoice_number || '').trim()));
  var americaBlock = reservedDraft ? 'Invoice #' + reservedDraft.invoice_number + ' already exists for release ' +
    reservedDraft.release_number + '. Close this form and open the existing invoice in Drafts.' :
    referenceProblem(americaRelease, americaCurrent, hdr.invoice_number);
  useEffect(function () {
    setAmericaResult(null);
    if (!americaRelease) return;
    return watchReference(hubFetch, americaRelease, americaId, function (result) {
      setAmericaResult({ ...result, key: americaKey });
      if (!americaId && result.reference) setHdr(function (h) { return applyReference(h, result.reference, true); });
      if (!americaId && result.canada) setHdr(function (h) { return applyCanadian(h, result.canada, true); });
    });
  }, [americaKey, americaRelease, americaId]);
  function save() {
    if (preload) return;
    if (americaBlock) { toast.error(americaBlock); return; }
    var cx = creditInfo();
    if (cx && cx.us && !locked(editing)) {
      var creditWhy = String(hdr.credit_reason || '').replace(/\s+/g, ' ').trim();
      if (cx.may && !creditWhy) {
        var cw = 'The new total ($' + fmt(cx.total) + ') is below what is already paid ($' + fmt(cx.paid) + '). Type the reason in the yellow credit box above Save; the extra $' + fmt(cx.extra) + ' then becomes an open credit for the customer.';
        toast.error(cw); setSaveBlock(cw);
        setTimeout(function () { try { var bx = document.getElementById('nt-credit-box'); if (bx) { bx.scrollIntoView({ block: 'center' }); var ta = bx.querySelector('textarea'); if (ta) { ta.focus(); } } } catch (eC) { /* the box is shown either way */ } }, 150);
        return;
      }
      saveScopedInvoice(cx.may ? { reason: creditWhy, expected: cx.extra } : null); return;
    }
    if (scopedEditor(editing)) { saveScopedInvoice(); return; }
    if (!mayEdit) { toast.error('You do not have permission to edit.'); return; }
    if (editing !== 'new' && locked(editing)) { toast.error('Approved invoice is locked. Reopen to edit.'); return; }
    if (!hdr.accounting_customer_id) { toast.error('Pick an accounting customer.'); return; }
    var clean = items.filter(function (it) { return (it.description || '').trim() || Number(it.unit_price) || Number(it.quantity); });
    if (clean.length === 0) { toast.error('Add at least one line item.'); return; }
    var total = docTotal(clean, hubOnly);
    // v55.83-TG (Max): every invoice has ONE shipping-terms value, and a shipping line must cover our cost + 7%
    var shipCheck = null;
    if (isInvoice()) {
      if (typeof payersState !== 'boolean') {
        var problem = payersState === 'error' ? 'Could not load shipping options. Reopen this invoice.' : 'Wait for shipping options to load before saving.';
        toast.error(problem); setSaveBlock(problem); return;
      }
      var issue = payersOn ? payerValidation() : {};
      if (issue.block) { setSaveBlock(issue.block); toast.error(issue.block); return; }
      shipCheck = checkShippingTerms(hdr.shipping_terms, invoiceShippingCost(), clean.map(function (it) { return { description: it.description, amount: itemTotal(it, hubOnly) }; }), isTransportLine, { costIsActual: shipCostIsActual() /* v55.83-YP */ });
      if (!shipCheck.ok) { toast.error(shipCheck.error); setSaveBlock(shipCheck.error); return; } // TZ — also shown by the Save button
      setSaveBlock('');
      // v55.83-XV (Max, Nov 23) — below cost + 7% is saved only with a written reason (kept on the audit trail by the server)
      var mk7 = shipCheck.markup || null; var mkNote = String(hdr.markup_override_note || '').replace(/\s+/g, ' ').trim();
      if (mk7 && mkNote.length < MARKUP_NOTE_MIN) { var m7 = 'The shipping line(s) total $' + mk7.charged.toFixed(2) + ', below our shipping cost + 7% ($' + mk7.need.toFixed(2) + '). To save it anyway, type the reason in the red box under the shipping cost (at least ' + MARKUP_NOTE_MIN + ' characters).'; toast.error(m7); setSaveBlock(m7); return; }
      var otherW = shipCheck.warnings.filter(function (w) { return !(mk7 && w === mk7.warning); });
      if (issue.warn) otherW.push(issue.warn);
      if (otherW.length && typeof window !== 'undefined' && !window.confirm('Please check before saving:\n\n- ' + otherW.join('\n- ') + '\n\nSave anyway? (It will also show on the profit report as a warning.)')) { return; }
    }
    setBusy(true);
    var tbl = isInvoice() ? 'accounting_invoices' : 'accounting_proformas';
    var itemTbl = isInvoice() ? 'accounting_invoice_items' : 'accounting_proforma_items';
    var fk = isInvoice() ? 'invoice_id' : 'proforma_id';
    // Recompute paid from ACTUAL non-void payments (not the stale header amount_paid), so
    // editing line items on an invoice that already has payments can't drift the balance.
    // Max 10 Dec 2026 — was hubPaidMap[editing] (the object, never a key), so paid was always 0 and a save wrote amount_paid 0 / 'unpaid'
    // over invoices that had payments. Now the same figure the list and the server use: Wave-imported paid + Hub payments.
    var realPaid = (editing && editing !== 'new') ? roundMoney((Number(editing.wave_imported_paid) || 0) + (Number(hubPaidMap[editing.id]) || 0)) : 0;
    // v55.83-JP (audit) — do NOT silently floor the balance to 0 when the new total is BELOW what's
    // already been paid: that hides an overpayment and falsely shows the invoice "paid". Block the edit
    // and tell the user to handle the existing payment first (unmatch / issue a credit).
    if (isInvoice() && total < roundMoney(realPaid) - 0.01) {
      setBusy(false);
      var jp = 'This invoice already has ' + fmt(realPaid) + ' applied, but the new total is ' + fmt(total) + '. Reducing it below the paid amount would hide an overpayment. Unmatch/reverse the excess payment first, or raise the total.' + (isScopedUsInvoice(editing) ? ' (A person with U.S. invoice edit access and "Payments: Match" access can save it and move the extra to an open credit for the customer.)' : '');
      toast.error(jp); setSaveBlock(jp);
      return;
    }
    var newBalance = roundMoney(Math.max(0, total - realPaid));
    var newStatus = realPaid <= 0.0001 ? 'unpaid' : (newBalance <= 0.0001 ? 'paid' : 'partial');
    var hpayload = isInvoice()
      ? { invoice_number: hdr.invoice_number || null, release_number: (hdr.release_number || '').trim() || null, accounting_customer_id: hdr.accounting_customer_id, invoice_date: hdr.invoice_date || null, due_date: hdr.due_date || null, notes: hdr.notes || null, terms: hdr.terms || null, total_amount: total, amount_paid: roundMoney(realPaid), balance_due: newBalance, payment_status: newStatus, updated_by: userProfile && userProfile.id }
      : { proforma_number: hdr.proforma_number || null, accounting_customer_id: hdr.accounting_customer_id, proforma_date: hdr.proforma_date || null, valid_until: hdr.valid_until || null, notes: hdr.notes || null, terms: hdr.terms || null, total_amount: total, updated_by: userProfile && userProfile.id };

    var getId;
    if (editing === 'new') {
      hpayload.business_id = businessId; hpayload.created_by = userProfile && userProfile.id;
      if (isInvoice()) { hpayload.approval_status = 'draft'; if (hpayload.payment_status == null) { hpayload.payment_status = 'unpaid'; } } // v55.83-EA — never leave status NULL
      if (waveBiz) { hpayload.wave_business_id = waveBiz; } // v55.83-DY — tag active silo
      if (!hpayload.source) { hpayload.source = 'hub'; }
      getId = dbInsert(tbl, hpayload, userProfile && userProfile.id).then(function (res) { return res && res[0] ? res[0].id : (res && res.id); });
    } else {
      getId = dbUpdate(tbl, editing.id, hpayload, userProfile && userProfile.id).then(function () { return editing.id; });
    }
    getId.then(function (docId) {
      if (!docId) throw new Error('Could not determine document id after save.');
      // Replace line items: delete existing, insert current set.
      return supabase.from(itemTbl).delete().eq(fk, docId).then(function () {
        var chain = Promise.resolve();
        clean.forEach(function (it, idx) {
          chain = chain.then(function () {
            var payload = { business_id: businessId, description: it.description || null, quantity: Number(it.quantity) || 0, unit_price: Number(it.unit_price) || 0, line_total: itemTotal(it, hubOnly), sku: it.sku || null, product_ref: it.product_ref || null, sort_order: idx };
            // v55.83-IY — persist the per-line Wave product selection (printed description stays separate).
            if (it.wave_product_id) { payload.wave_product_id = it.wave_product_id; payload.wave_product_name = it.wave_product_name || null; if (isInvoice()) { payload.wave_product_source = 'selected'; } }
            payload[fk] = docId;
            return dbInsert(itemTbl, payload, userProfile && userProfile.id);
          });
        });
        return chain.then(function () { return docId; });
      });
    }).then(function (docId) {
      if (!shipCheck) { return docId; }
      return hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_shipping_terms', invoice_id: docId, who_pays: payersOn ? payerFields(hdr) : undefined, expected_updated_at: editing === 'new' ? null : editRead.current?.shippingRevision || null, shipping_terms: shipCheck.value.shipping_terms, shipping_cost_estimate: shipCheck.value.shipping_cost_estimate, markup_override_note: String(hdr.markup_override_note || '') /* v55.83-XV; v55.83-YU: ALWAYS sent — the server decides whether it is needed, a saved reason is never stripped */, user_id: userProfile && userProfile.id }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (!(j && j.ok && (!payersOn || j.who_pays_saved))) { throw { termsFailed: true, docId: docId, msg: (j && j.error) || 'unknown error', code: (j && j.code) || '' }; } return docId; }, function () { throw { termsFailed: true, docId: docId, msg: 'network' }; });
    }).then(function (docId) {
      return logActivity(userProfile && userProfile.id, (editing === 'new' ? 'Created ' : 'Updated ') + (isInvoice() ? 'invoice ' : 'proforma ') + (hpayload.invoice_number || hpayload.proforma_number || docId) + ' (' + fmt(total) + ')', 'accounting_' + mode);
    }).then(function () { toast.success('Saved'); setEditing(null); load(); })
      .catch(function (e) {
        if (e && e.termsFailed && e.code === 'markup_note_needed') {
          // v55.83-YU (Codex 24 Nov, P2) — the server found the ACTUAL costs typed and the shipping charged below cost + 7% with no reason.
          // Show the reason box and say exactly what to do; never 'press Save again' on a save that will fail the same way.
          setShipActualFor(String(hdr.release_number || '').trim() || null);
          var mN = 'The invoice is saved, but its shipping terms are not yet: the actual shipping costs are typed for this release and the shipping line is below cost + 7%. Type the reason in the red box under the shipping cost, then press Save again.';
          setSaveBlock(mN); toast.error(mN, { duration: 15000 });
          if (editing === 'new') { setEditing(Object.assign({}, hdr, { id: e.docId, approval_status: 'draft' })); }
          setTimeout(function () { try { var bx = document.getElementById('nt-ship-override'); if (bx) { bx.scrollIntoView({ block: 'center' }); var ta = bx.querySelector('textarea'); if (ta) { ta.focus(); } } } catch (eF) { /* the box is shown either way */ } }, 150);
          load(); return;
        }
        if (e && e.termsFailed) {
          // v55.83-TG (Codex P2) — PARTIAL save: the invoice and its lines are saved, the shipping terms are not. Stay in the editor
          // on the SAVED invoice (so pressing Save again updates it — never a duplicate) with the user's choices kept.
          toast.error('PARTLY SAVED: the invoice is saved, but its SHIPPING TERMS were not (' + e.msg + '). Your choice is still here — press Save again.', { duration: 15000 });
          if (editing === 'new') { setEditing(Object.assign({}, hdr, { id: e.docId, approval_status: 'draft' })); }
          load(); return;
        }
        console.error('[save] Save failed: ', e); toast.error('Save failed: ' + ((e && e.message) || 'unknown error — check console'));
      })
      .finally(function () { setBusy(false); });
  }

  // v55.83-JD — approval now goes through the SERVICE-ROLE route /api/accounting/invoice-write. The
  // old browser dbUpdate was silently filtered to 0 rows by RLS (app auth is by email, users.id !=
  // auth.uid()), so "Approve" toasted success but the invoice stayed DRAFT and could never reach Wave.
  function setApproval(row, status) {
    if (status === 'approved' && !mayApprove) { toast.error('You need the “Approve & reopen invoices” switch (Settings → Banking & Accounting Access → 3 · Bank work). Ask the super admin.'); return; }
    if (!mayEdit && status !== 'approved') { toast.error('No permission.'); return; }
    setBusy(true);
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_approval', invoice_id: row.id, status: status, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) { throw new Error((j && j.error) || 'approval did not save'); }
        return logActivity(userProfile && userProfile.id, 'Invoice ' + (row.invoice_number || row.id) + ' -> ' + status, 'accounting_invoices').then(function () { return j; });
      })
      .then(function () {
        toast.success('Invoice ' + status.replace('_', ' '));
        // v55.83-JP (audit) — close whichever modal was showing this row so its buttons/lock reflect
        // the new status instead of staying stale (the old modal kept showing "Approve" after approval).
        setEditing(function (ed) { return (ed && ed !== 'new' && ed.id === row.id) ? null : ed; });
        setViewing(function (v) { return (v && v.id === row.id) ? null : v; });
        load();
      })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Could not ' + (status === 'approved' ? 'approve' : 'update') + ' invoice: ' + ((e && e.message) || 'unknown error') + ' (screenshot for Claude)'); })
      .finally(function () { setBusy(false); });
  }
  // v55.83-NA — the amend-and-re-push flow, in the order that keeps Wave safe:
  //   1. approve the amended Hub invoice (invoice-write set_approval — an
  //      approved amend is what gets pushed, never a half-edited draft)
  //   2. replace-invoice: server deletes the OLD Wave copy and unlinks it
  //      (refuses outright if any payment is already recorded in Wave)
  //   3. push-invoice-v2: the existing, battle-tested push recreates it from
  //      the current Hub data (product mapping, currency guarantee, DRAFT
  //      auto-approve and read-back all still apply)
  // If step 3 fails, the invoice sits honestly in pending_sync with no Wave
  // copy — visible in the Sync Center, recoverable with a normal push. At no
  // point can two copies exist in Wave.
  function updateInWave(row) {
    if (!(mayApprove || isSuperAdmin)) { toast.error('Only an Owner/Admin or Accounting Manager can update Wave.'); return; }
    if (!row || !row.wave_invoice_id) { toast.error('This invoice has no Wave copy — use the normal push.'); return; }
    var sure = window.confirm(
      'Update invoice ' + (row.invoice_number || row.id) + ' in Wave?\n\n' +
      'Wave has no edit — the old Wave copy will be DELETED and a new one created from the amended Hub invoice.\n' +
      'The Wave invoice id will change. Payments already recorded in Wave will block this (by design).\n\n' +
      'Continue?');
    if (!sure) { return; }
    setBusy(true);
    var uid = (userProfile && userProfile.id) || null;
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_approval', invoice_id: row.id, status: 'approved', user_id: uid }) })
      .then(function (r) { return r.json(); })
      .then(function (aj) {
        if (!aj || !aj.ok) { throw new Error('Could not approve the amended invoice: ' + ((aj && aj.error) || 'unknown error')); }
        toast.success('Amended invoice approved — replacing the Wave copy…');
        return hubFetch('/api/wave/replace-invoice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: waveBiz, hub_record_id: row.id, confirm_replace: true, user_id: uid }) }).then(function (r) { return r.json(); });
      })
      .then(function (rj) {
        if (!rj || rj.ok !== true) { throw new Error((rj && rj.error) || 'Wave did not delete the old copy — nothing was changed.'); }
        toast.success('Old Wave copy removed — pushing the amended invoice…');
        return hubFetch('/api/wave/push-invoice-v2', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: waveBiz, hub_record_id: row.id, dry_run: false, user_id: uid }) }).then(function (r) { return r.json(); });
      })
      .then(function (pj) {
        // Same result reading as approveAndPushInvoice in the Sync Center: never
        // treat a bare wave_invoice_id as success.
        var draftStuck = !!(pj && (pj.needs_approval === true || pj.wave_status === 'DRAFT' || pj.wave_sync_status === 'pushed_draft'));
        var currencyBad = !!(pj && pj.currency_mismatch === true);
        var pushed = !!(pj && (pj.success === true || pj.ok === true) && !draftStuck && !currencyBad);
        if (pushed) { toast.success('Wave now shows the amended invoice.'); }
        else if (draftStuck) { toast.error('Amended invoice created in Wave but is still DRAFT — use "Approve in Wave" in the Sync Center. ' + ((pj && pj.warning) || '')); }
        else if (currencyBad) { toast.error('Amended invoice created but its currency does not match: ' + ((pj && pj.error) || 'fix the customer currency in Wave')); }
        else { toast.error('Old copy was removed but the re-push failed: ' + ((pj && pj.error) || 'see Sync Log') + ' — the invoice is in Pending Sync; push it from the Sync Center once fixed.'); }
        logActivity(uid, 'Updated invoice ' + (row.invoice_number || row.id) + ' in Wave (delete + recreate)', 'accounting_invoices');
        setViewing(null); load();
      })
      .catch(function (e) { toast.error((e && e.message) || 'Update in Wave failed'); load(); })
      .finally(function () { setBusy(false); });
  }
  function reopenInvoice(row) {
    if (!mayApprove) { toast.error('You need the “Approve & reopen invoices” switch (Settings → Banking & Accounting Access → 3 · Bank work). Ask the super admin.'); return; }
    var reason = window.prompt('Reopen approved invoice for editing. Reason:') || '';
    if (!reason.trim()) { toast.error('Reason required.'); return; }
    setBusy(true);
    var waveTouch = (row.source === 'wave_import' || row.wave_sync_status === 'synced');
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reopen', invoice_id: row.id, wave_touch: waveTouch, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j || !j.ok) { throw new Error((j && j.error) || 'reopen did not save'); } return j; })
      .then(function () { return logActivity(userProfile && userProfile.id, 'Reopened invoice ' + (row.invoice_number || row.id) + ' (' + reason.trim() + ')' + (waveTouch ? ' [marked pending Wave re-sync]' : ''), 'accounting_invoices'); })
      .then(function () {
        toast.success('Reopened — now editable' + (waveTouch ? ' (will need Wave re-sync)' : ''));
        load();
        var reopened = Object.assign({}, row, { approval_status: 'internal_review', ready_for_wave: false });
        if (waveTouch) { reopened.wave_sync_status = 'pending_sync'; }
        if (mayEdit) { setViewing(null); startEdit(reopened); }
        else { setEditing(null); openView(reopened); }
      })
      .catch(function (e) { console.error('[save] Failed: ', e); toast.error('Failed: ' + ((e && e.message) || 'unknown error — check console')); })
      .finally(function () { setBusy(false); });
  }

  function convertProforma(row) {
    if (!mayEdit) { toast.error('No permission to convert.'); return; }
    if (row.status === 'converted') { toast.error('Already converted.'); return; }
    if (!window.confirm('Convert this proforma into a real invoice? This creates an invoice and locks the proforma as Converted.')) return;
    setBusy(true);
    supabase.from('accounting_proforma_items').select('*').eq('proforma_id', row.id).order('sort_order', { ascending: true })
      .then(function (r) {
        var its = (r && r.data) || [];
        var total = roundMoney(its.reduce(function (a, it) { return a + (Number(it.line_total) || 0); }, 0)) || Number(row.total_amount) || 0;
        var invPayload = { business_id: row.business_id || businessId, wave_business_id: (row.wave_business_id || waveBiz || null), source: (row.source || 'hub'), accounting_customer_id: row.accounting_customer_id, invoice_number: null, invoice_date: new Date().toISOString().substring(0, 10), due_date: null, notes: row.notes || null, terms: row.terms || null, total_amount: total, amount_paid: 0, balance_due: total, payment_status: 'unpaid', approval_status: 'draft', created_by: userProfile && userProfile.id };
        return dbInsert('accounting_invoices', invPayload, userProfile && userProfile.id).then(function (res) {
          var invId = res && res[0] ? res[0].id : (res && res.id);
          var chain = Promise.resolve();
          its.forEach(function (it, idx) {
            // v55.83-JP (audit) — carry the per-line Wave product across the conversion, or the
            // invoice loses the silo's chosen Wave product and falls back to the default on push.
            chain = chain.then(function () { return dbInsert('accounting_invoice_items', { business_id: row.business_id || businessId, invoice_id: invId, description: it.description, quantity: it.quantity, unit_price: it.unit_price, line_total: it.line_total, sku: it.sku, product_ref: it.product_ref, wave_product_id: it.wave_product_id || null, wave_product_name: it.wave_product_name || null, wave_product_source: it.wave_product_id ? (it.wave_product_source || 'selected') : null, sort_order: idx }, userProfile && userProfile.id); });
          });
          return chain.then(function () {
            return dbUpdate('accounting_proformas', row.id, { status: 'converted', converted_invoice_id: invId, updated_by: userProfile && userProfile.id }, userProfile && userProfile.id);
          }).then(function () { return logActivity(userProfile && userProfile.id, 'Converted proforma ' + (row.proforma_number || row.id) + ' to invoice', 'accounting_proformas'); });
        });
      })
      .then(function () { toast.success('Converted to invoice'); setMode('invoices'); load(); loadLinkMap(); })
      .catch(function (e) { console.error('[save] Convert failed: ', e); toast.error('Convert failed: ' + ((e && e.message) || 'unknown error — check console')); })
      .finally(function () { setBusy(false); });
  }

  function printDoc(row) {
    var tbl = isInvoice() ? 'accounting_invoice_items' : 'accounting_proforma_items';
    var key = isInvoice() ? 'invoice_id' : 'proforma_id';
    supabase.from(tbl).select('*').eq(key, row.id).order('sort_order', { ascending: true }).then(function (r) {
      var its = (r && r.data) || [];
      var cust = customers.find(function (c) { return c.id === row.accounting_customer_id; }) || {};
      var title = isInvoice() ? 'INVOICE' : 'PROFORMA INVOICE';
      var num = isInvoice() ? (row.invoice_number || row.id) : (row.proforma_number || row.id);
      var d1 = isInvoice() ? row.invoice_date : row.proforma_date;
      var d2label = isInvoice() ? 'Due' : 'Valid until';
      var d2 = isInvoice() ? row.due_date : row.valid_until;
      var lines = its.map(function (it) { return '<tr><td>' + esc(it.description) + '</td><td class="r">' + esc(it.quantity) + '</td><td class="r">' + fmt(it.unit_price) + '</td><td class="r">' + fmt(it.line_total) + '</td></tr>'; }).join('');
      var lineSum = roundMoney(its.reduce(function (a, it) { return a + (Number(it.line_total) || 0); }, 0));
      // v55.83-BA — printed total must equal the imported Wave/stored total. If a
      // Wave-level discount made the stored total less than the line subtotal, show
      // a visible adjustment line so the print reconciles exactly.
      var docTot = row.total_amount != null ? roundMoney(Number(row.total_amount)) : lineSum;
      var adjustment = roundMoney(docTot - lineSum);
      var c = company || {};
      // v55.83-IN — use the SAME canonical figure as the on-screen blotter/ledger
      // (wave_imported_paid + non-void Hub payment rows), not the stale stored amount_paid/balance_due,
      // so the printed/PDF invoice never disagrees with what staff see on screen.
      var paid = roundMoney((Number(row.wave_imported_paid) || 0) + (Number(hubPaidMap[row.id]) || 0));
      var bal = roundMoney(Math.max(0, docTot - paid));
      var notes = row.notes || (isInvoice() ? (c.default_invoice_notes || '') : (c.default_proforma_notes || ''));
      var terms = row.terms || (c.default_payment_terms || '');
      var logoHtml = c.logo_data_url ? '<img src="' + c.logo_data_url + '" style="max-height:70px;max-width:200px;margin-bottom:6px"/>' : '';
      var compName = c.company_name || businessName;
      var compLines = [c.address, c.phone, c.email, c.website, (c.tax_id ? 'Tax ID: ' + c.tax_id : '')].filter(Boolean).map(esc).join('<br>');
      var paidRows = isInvoice() ? ('<tr><td colspan="3" class="r">Amount paid</td><td class="r">' + fmt(paid) + '</td></tr><tr><td colspan="3" class="r tot">Balance due</td><td class="r tot">' + fmt(bal) + '</td></tr>') : '';
      // Settled (Max 11 Dec 2026: "in the invoice ... it's been [settled] to the customer, they can see it"): the printed invoice says it
      // was settled and shows balance due 0. The internal note and the settle amount are never printed.
      if (isInvoice() && isInvoiceSettled(row) && bal > 0.005) {
        paidRows = '<tr><td colspan="3" class="r">Amount paid</td><td class="r">' + fmt(paid) + '</td></tr>'
          + '<tr><td colspan="3" class="r">Settled ' + esc(String(row.settled_at).substring(0, 10)) + '</td><td class="r">' + fmt(bal) + '</td></tr>'
          + '<tr><td colspan="3" class="r tot">Balance due (as per settlement)</td><td class="r tot">' + fmt(0) + '</td></tr>';
      }
      var html = '<html><head><title>' + esc(num) + '</title><style>'
        + 'body{font-family:Arial,Helvetica,sans-serif;color:#111;padding:32px;max-width:780px;margin:auto}'
        + 'h1{font-size:22px;margin:0}.muted{color:#555}.r{text-align:right}'
        + 'table{width:100%;border-collapse:collapse;margin-top:18px}'
        + 'th,td{border-bottom:1px solid #ddd;padding:8px;font-size:13px}th{background:#f4f4f4;text-align:left}'
        + '.tot{font-size:15px;font-weight:bold}.head{display:flex;justify-content:space-between;align-items:flex-start}'
        + '.box{font-size:13px;line-height:1.5}.terms{margin-top:14px;font-size:12px;color:#444;white-space:pre-wrap}'
        + '.sigwrap{display:flex;justify-content:space-between;margin-top:48px}.sig{width:45%}.sigline{border-top:1px solid #333;margin-top:40px;padding-top:4px;font-size:12px;color:#555}'
        + '</style></head><body>'
        + '<div class="head"><div>' + logoHtml + '<h1>' + esc(compName) + '</h1><div class="muted box">' + compLines + '</div></div>'
        + '<div class="r"><h1>' + title + '</h1><div class="muted">#' + esc(num) + '</div><div class="muted box" style="margin-top:8px">Date: ' + esc(d1 || '') + '<br>' + d2label + ': ' + esc(d2 || '')
        + (isInvoice() && String(row.release_number || '').trim() ? '<br>Release: ' + esc(String(row.release_number).trim()) : '') + '</div></div></div>' // Max 30 Dec 2026
        + '<div style="margin-top:18px" class="box"><b>Bill to:</b><br>' + esc(cust.company_name || '') + '<br>' + esc(cust.contact_name || '') + '<br>' + esc(cust.billing_address || '') + '<br>' + esc(cust.email || '') + '  ' + esc(cust.phone || '') + '</div>'
        + '<table><thead><tr><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Line total</th></tr></thead>'
        + '<tbody>' + lines + '</tbody>'
        + '<tfoot>'
        + (adjustment !== 0 ? ('<tr><td colspan="3" class="r">Subtotal</td><td class="r">' + fmt(lineSum) + '</td></tr><tr><td colspan="3" class="r">' + (adjustment < 0 ? 'Discount / adjustment' : 'Adjustment') + '</td><td class="r">' + fmt(adjustment) + '</td></tr>') : '')
        + '<tr><td colspan="3" class="r tot">Total</td><td class="r tot">' + fmt(docTot) + '</td></tr>' + paidRows + '</tfoot></table>'
        + (notes ? '<div class="terms"><b>Notes:</b>\n' + esc(notes) + '</div>' : '')
        + (terms ? '<div class="terms"><b>Terms:</b>\n' + esc(terms) + '</div>' : '')
        + '<div class="sigwrap"><div class="sig"><div class="sigline">Customer signature / date</div></div><div class="sig"><div class="sigline">Authorized signature (' + esc(compName) + ')</div></div></div>'
        + '<script>window.onload=function(){window.print();}<\/script></body></html>';
      var w = window.open('', '_blank');
      if (!w) { toast.error('Allow pop-ups to print/save the PDF.'); return; }
      w.document.open(); w.document.write(html); w.document.close();
    });
  }

  if (!mayView) return <div className="p-6"><RestrictedNotice title="Invoices restricted" message="Requires the Invoices: View permission (code ACCT-004 / invoice.view). Ask an admin to grant it in Settings — Bank View is NOT required." /></div>;
  if (loading) return <div className="p-6 text-slate-300">Loading…</div>;

  var liveTotal = docTotal(items, hubOnly);

  // The release number of an invoice row: shown, and edited in place. One function, used by the old list and by the new one.
  function releaseCell(row) {
    return (
                    row.source === 'hub_preload' ? <span className="px-1 font-mono text-[10px]">{row.release_number}</span> :
                    relEditId === row.id ? (
                      <div>
                        <input autoFocus value={relDraft}
                          onChange={function (e) { setRelDraft(e.target.value); }}
                          onClick={function (e) { e.stopPropagation(); }}
                          onKeyDown={function (e) { e.stopPropagation(); if (e.key === 'Escape') { setRelEditId(null); setRelErr(''); } if (e.key === 'Enter') { e.target.blur(); } }}
                          onBlur={function () {
                            var v = (relDraft || '').trim();
                            var cur = row.release_number || '';
                            setRelEditId(null); setRelErr('');
                            if (v === cur) { return; }
                            hubFetch('/api/reconcile/nexttrade', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'set_release', user_id: userProfile && userProfile.id, system: 'accounting', id: row.id, release_number: v }) })
                              .then(function (r) { return r.json(); })
                              .then(function (j) {
                                if (!j || j.ok !== true) {
                                  // v55.83-OG — a rejection must be IMPOSSIBLE to miss:
                                  // reopen the editor with the typed value and the reason in red.
                                  var msg = (j && j.error) || 'Save failed';
                                  toast.error(msg);
                                  setRelDraft(v); setRelErr(msg); setRelEditId(row.id);
                                  return;
                                }
                                row.release_number = j.saved;
                                toast.success('Release ' + (j.saved || 'cleared') + ' saved' + (j.saved && j.saved !== v ? ' (expanded from ' + v + ')' : ''));
                                setRelBump(relBump + 1);
                              })
                              .catch(function (er) { var m2 = 'Save failed: ' + ((er && er.message) || 'network'); toast.error(m2); setRelDraft(v); setRelErr(m2); setRelEditId(row.id); });
                          }}
                          className="w-full px-1 py-0.5 rounded border-2 border-amber-400 bg-white text-[10px] font-mono font-bold text-slate-900" placeholder="1193 or 1002-1193" />
                        {relErr ? <div className="text-[9px] font-bold mt-0.5 px-1 py-0.5 rounded" style={{ background: '#fee2e2', color: '#7f1d1d' }}>{relErr}</div> : null}
                      </div>
                    ) : (
                      <button type="button" onClick={function (e) { e.stopPropagation(); setRelDraft(row.release_number || ''); setRelErr(''); setRelEditId(row.id); }}
                        title={row.release_number ? 'Click to edit the release number' : 'No release number — click to add'}
                        className={row.release_number ? 'w-full text-left px-1 py-0.5 rounded border border-slate-600 bg-slate-900 text-[10px] font-mono text-slate-100' : 'w-full text-left px-1 py-0.5 rounded border-2 border-amber-400 bg-amber-50 text-[10px] font-extrabold text-amber-900'}>
                        {row.release_number || '+ Release #'}
                      </button>
                    )

    );
  }

  // ── New Invoices (merged.pro): the same rows as one clean table. Every value, every permission and every handler below is the
  //    one the old row uses (see the old row further down); only the drawing differs (InvoicesProList). ──
  // Max 30 Dec 2026 ("I'm getting rid of anything dealing with the Wave ... we're using the Hub exclusively"): the new table has no
  // Source column, no "Wave approval pending" word and no "Update in Wave" button. The old list keeps all three (the switch goes back to it).
  var PRO_HEAD_ORDER = ['number', 'customer', 'release', 'inv_date', 'due_date', 'total', 'paid', 'balance', 'status'];
  var proHead = PRO_HEAD_ORDER.map(function (k) {
    var h = MERGED_HEAD.filter(function (x) { return x[0] === k; })[0];
    return { key: k, label: k === 'inv_date' ? 'Date' : k === 'due_date' ? (isInvoice() ? 'Due' : 'Valid until') : h[1], right: !!h[2], sortable: !(!isInvoice() && MERGED_HEAD_INVOICE_ONLY[k]) };
  });
  var proRows = !(PRO && !onlyDrafts && !mergedByCust) ? [] : displayRows.map(function (row) {
    var inv = isInvoice(); var rc = rowCalc(row); var late = mergedDaysLate(row); var a = invActions(row);
    var settled = inv && isInvoiceSettled(row) && rc.balance > 0.005;
    var closed = inv ? invoiceClosedTag(row) : null;
    var st = proInvoiceStatus({ isInvoice: inv, recordStatus: row.record_status, settled: settled, daysLate: late, paymentStatus: rc.paymentStatus,
      docLabel: inv ? invoiceLabel(row) : '', waveDraft: false, closedTag: closed ? closed.label : '', proformaStatus: row.status });
    if (settled) { st.title = SETTLED_BALANCE_TEXT + ' — the books and the tax reports still show it open'; }
    else if (closed) { st.title = closed.title; }
    var acts = [{ name: 'view', label: 'Open', onClick: function () { openView(row); } },
      { name: 'print', label: 'Print / Save PDF', onClick: function () { printDoc(row); } }];
    if (mayEdit) { acts.push({ name: 'duplicate', label: 'Duplicate', title: 'Duplicate — opens a NEW draft with the same customer and lines; give it its own number and edit anything', onClick: function () { startDuplicate(row); } }); }
    if (inv && a.canSubmit) { acts.push({ name: 'submit', label: 'Submit for review', disabled: busy, onClick: function () { setApproval(row, 'internal_review'); } }); }
    if (inv && a.canApprove) { acts.push({ name: 'approve', label: 'Approve', disabled: busy, onClick: function () { setApproval(row, 'approved'); } }); }
    if (scopedEditor(row)) { acts.push({ name: 'edit', label: 'Edit', disabled: busy, onClick: function () { startEdit(row); } }); }
    if (inv && a.canReopen) { acts.push({ name: 'reopen', label: 'Reopen', disabled: busy, onClick: function () { reopenInvoice(row); } }); }
    if (!inv && mayEdit && row.status !== 'converted') { acts.push({ name: 'convert', label: 'Convert to invoice', disabled: busy, onClick: function () { convertProforma(row); } }); }
    // the one next step shown on the row itself: what this invoice is waiting for from this person
    var next = null;
    ['approve', 'submit', 'convert'].forEach(function (n) { if (!next) { next = acts.filter(function (x) { return x.name === n; })[0] || null; } });
    var marks = null;
    if (inv && linkMap.by_invoice[row.id]) {
      marks = <button type="button" onClick={function (e) { e.stopPropagation(); openPeekProforma(linkMap.by_invoice[row.id].proforma_id); }} title="Made from this proforma — click to open it"
        style={{ marginLeft: 6, minHeight: 0, padding: '0 5px', fontSize: 10.5, fontWeight: 700, lineHeight: '16px', borderRadius: 2, background: '#0e2740', color: '#6fb1ff', border: '1px solid #27507d', cursor: 'pointer' }}>PF {linkMap.by_invoice[row.id].proforma_number || ''} ↗</button>;
    } else if (!inv && linkMap.by_proforma[row.id]) {
      var lp = linkMap.by_proforma[row.id];
      marks = <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: '#6fb1ff', whiteSpace: 'nowrap' }}>{lp.invoices > 0 ? <span title="Invoices made from this proforma — open it to see them">{lp.invoices} invoice{lp.invoices > 1 ? 's' : ''}</span> : null}{lp.signed > 0 ? <span title="A signed copy is on file — open it to see it" style={{ color: '#3ddc97' }}>{lp.invoices > 0 ? ' · ' : ''}✍ signed</span> : null}</span>;
    }
    return { id: row.id, late: late, number: inv ? row.invoice_number : row.proforma_number, marks: marks, customer: custName(row.accounting_customer_id),
      release: inv ? releaseCell(row) : <span style={{ color: '#8b97a6' }}>—</span>,
      date: inv ? row.invoice_date : row.proforma_date, due: inv ? row.due_date : row.valid_until,
      total: fmt(row.total_amount), paid: inv ? fmt(rc.paid) : '—', balance: inv ? fmt(settledOpen(row, rc.balance)) : '—', balanceTitle: settled ? SETTLED_BALANCE_TEXT : '',
      status: st, primary: next, actions: acts, onOpen: function () { openView(row); } };
  });
  // the buttons of the new screen: in its header when the header gives a place for them (merged.actionsEl), else right here
  var proActions = !PRO ? null : <div data-pro-actions="1" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
    <ProButton name="export" onClick={mergedCsv} disabled={onlyDrafts || !displayRows.length} title="Download the rows shown below as a spreadsheet (CSV)">⬇ Export</ProButton>
    {!onlyDrafts && mayEdit && isInvoice() && <label data-pro-btn="import" title="Upload a photo or PDF of an invoice — it is read and opened in the editor for you to check before it is saved"
      style={{ minHeight: 34, display: 'inline-flex', alignItems: 'center', padding: '6px 14px', fontSize: 13, fontWeight: 700, borderRadius: 2, cursor: 'pointer', whiteSpace: 'nowrap', background: '#14181d', color: '#ffffff', border: '1px solid #303a46' }}>
      Import invoice
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" style={{ display: 'none' }}
        onChange={function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; importInvoiceFile(f); }} /></label>}
    {!onlyDrafts && mayEdit && <ProButton kind="primary" name="new" onClick={startNew}>+ New {isInvoice() ? 'invoice' : 'proforma'}</ProButton>}
  </div>;

  return (
    <div className="p-4 text-slate-100" style={PRO ? { padding: 0 } : undefined}>
      {PRO && (M.actionsEl ? createPortal(proActions, M.actionsEl) : <div style={{ marginBottom: 8 }}>{proActions}</div>)}
      {/* v55.83-AKV — the buttons go to a second line on a phone: before, they made the page wider than the screen and hid + New invoice */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2" style={PRO ? { display: 'none' } : undefined}>
        {M && <div className="text-xs font-bold text-slate-300">{(bizFilter === 'EG' ? '🇪🇬 Egypt ' : '🇺🇸 US ') + (isInvoice() ? 'invoices' : 'proformas')}</div>}
        {!M && <div className="flex flex-wrap gap-1">
          <button onClick={function () { setMode('invoices'); setDraftTab(false); setEditing(null); }} aria-pressed={isInvoice() && !showDrafts} className={'px-3 py-1.5 text-xs rounded font-bold ' + (isInvoice() && !showDrafts ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300')}>Invoices</button>
          {preloadScope && <button onClick={() => setDraftTab(true)} aria-pressed={showDrafts} className={'px-3 py-1.5 text-xs rounded font-bold border border-amber-500 ' + (showDrafts ? 'bg-amber-300 text-slate-950' : 'bg-slate-800 text-amber-200')}>Drafts{preloadData ? ' (' + preloadData.drafts.length + ')' : ''}</button>}
          <button onClick={function () { setMode('proformas'); setDraftTab(false); setEditing(null); }} className={'px-3 py-1.5 text-xs rounded font-bold ' + (!isInvoice() ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300')}>Proformas</button>
          {!onlyDrafts && <label className="text-xs text-slate-100 font-bold flex items-center gap-2 ml-2 bg-slate-800 border border-slate-600 rounded px-3 py-1.5 cursor-pointer hover:bg-slate-700"><input type="checkbox" checked={showArchived} onChange={function (e) { setShowArchived(e.target.checked); }} /> Show archived/voided</label>}
        </div>}
        {!onlyDrafts && mayEdit && <button onClick={startNew} className="px-3 py-1.5 text-xs bg-emerald-700 hover:bg-emerald-600 rounded font-bold">+ New {isInvoice() ? 'invoice' : 'proforma'}</button>}
        {!onlyDrafts && mayEdit && isInvoice() && <label className="px-3 py-1.5 text-xs rounded font-bold" style={{ background: '#1d4ed8', color: '#ffffff', cursor: 'pointer' }} title="Upload a photo/PDF of an invoice — it is read and opened in the editor for you to confirm; saving pushes to Wave and ClickBooks like any invoice">
          📷 Import invoice
          <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" style={{ display: 'none' }}
            onChange={function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; importInvoiceFile(f); }} /></label>}
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-2" data-list-info="1" style={PRO ? { justifyContent: 'flex-end', marginBottom: 6 } : undefined}>
        {isInvoice() && !M && [['US', '🇺🇸 US'], ['EG', '🇪🇬 Egypt'], ['ALL', 'All']].map(function (bf) {
          var act = bizFilter === bf[0];
          return <button key={bf[0]} onClick={function () { setBizFilter(bf[0]); if (bf[0] === 'EG') setDraftTab(false); }}
            title={bf[0] === 'US' ? 'US invoices in USD' : bf[0] === 'EG' ? 'Egypt invoices in EGP' : 'Both businesses'}
            className={'px-2 py-1.5 rounded text-[11px] font-extrabold ' + (act ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 border border-slate-600 hover:bg-slate-700')}>{bf[1]}</button>;
        })}
        {!M && <input value={search} onChange={function (e) { setSearch(e.target.value); }} placeholder={'Search ' + (isInvoice() ? 'invoices' : 'proformas') + ' — number, release, customer or status…'} className="bg-slate-800 border border-slate-600 rounded px-2 py-1.5 text-slate-100 text-xs" style={{ width: '380px' }} />}
        {!M && search.trim() && <button onClick={function () { setSearch(''); }} className="text-[11px] text-slate-300 hover:text-white">clear</button>}
        {M && !PRO && <button onClick={mergedCsv} hidden={onlyDrafts} disabled={onlyDrafts || !displayRows.length} title="Download the rows shown below as a spreadsheet (CSV)" className="px-2 py-1.5 rounded text-[11px] font-extrabold bg-slate-700 text-white">⬇ CSV</button>}
        {(function () {
          var f = floorDateFor({ window: visCfg.window, customDays: visCfg.customDays, customFrom: visCfg.customFrom, isSuperAdmin: isSuperAdmin }, new Date());
          var lbl = isSuperAdmin ? 'All history (super-admin)' : labelForWindow(visCfg.window, visCfg.customDays);
          // newest loaded date among the rows currently shown (invoice_date / proforma_date)
          var newest = null;
          (isInvoice() ? invoices : proformas).forEach(function (row) { var d = ((isInvoice() ? row.invoice_date : row.proforma_date) || '').substring(0, 10); if (d && (!newest || d > newest)) { newest = d; } });
          return <span className="text-[11px] text-slate-400 ml-1" title="Org history-visibility window (super admin sets it in Settings → Accounting Visibility).">Visibility: <b className={f ? 'text-sky-300' : 'text-slate-200'}>{lbl}</b>{f ? <span> (from {f})</span> : null}{PRO ? null : <span> · Newest: <b className="text-slate-200">{newest || '—'}</b></span>}</span>;
        })()}
        {onlyDrafts ? null : mergedByCust ? <span className="text-[11px] text-slate-400">{mergedCustomers.length} customers · {displayRows.length} invoices · sorted by {(MERGED_CUST_HEAD.filter(function (h) { return h[0] === mergedCustSort.key; })[0] || ['', ''])[1] + (mergedCustSort.dir === 'desc' ? ' ▼' : ' ▲')} · click a customer to open their invoices</span>
          : <span className="text-[11px] text-slate-400">{displayRows.length} shown · {M && M.sort ? 'sorted by ' + mergedHeadLabel(M.sort.key) + (M.sort.dir === 'desc' ? ' ▼' : ' ▲') : 'newest first'}</span>}
        {M && !onlyDrafts && !mergedByCust && M.sort && typeof M.onSort === 'function' && <button type="button" onClick={function () { M.onSort(null); }} title="Back to the normal order: newest invoice first" className="px-2 py-1 rounded text-[11px] font-bold bg-slate-800 text-slate-200 border border-slate-600">↺ newest first</button>}
        {M && !onlyDrafts && isInvoice() && mergedCounts && mergedCounts.late > 0 && <span className="text-[11px] font-extrabold" style={{ color: '#fca5a5' }}>{mergedCounts.late} late</span>}
      </div>

      {preloadScope && isSuperAdmin && <PreloadAsksStrip key={'asks-' + viewer} version={preloadVersion} busy={busy} onOpen={openAskedDraft} />}
      {preloadScope && <PreloadInvoicePanel key={viewer} viewer={viewer} version={preloadVersion}
        data={preloadData} onData={setPreloadList} search={search} customerName={custName}
        visible={showDrafts} onOpen={openPreload} busy={busy} />}
      {onlyDrafts && !preloadScope && <p className="text-sm text-amber-200">Switch to the US business to see Preload drafts.</p>}
      {mergedCustSummary && (function () {
        var g = mergedCustSummary;
        function cell(label, value, red) { return <div style={{ padding: '4px 10px', borderLeft: '1px solid #303a46' }}><div style={{ fontSize: 9, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: '#b0b8c4' }}>{label}</div><div style={{ fontSize: 13, fontWeight: 800, fontFamily: 'ui-monospace, monospace', color: red ? '#fca5a5' : '#ffffff' }}>{value}</div></div>; }
        return <div data-cust-summary={g.customerId} className="mb-2" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0, background: g.late_owed > 0 ? '#3a0d12' : '#0b0d10', border: '1px solid ' + (g.late_owed > 0 ? '#7f1d1d' : '#303a46'), boxShadow: g.late_owed > 0 ? 'inset 4px 0 0 #ef4444' : 'none' }}>
          <div style={{ padding: '4px 10px' }}><div style={{ fontSize: 9, fontWeight: 800, letterSpacing: 1, textTransform: 'uppercase', color: '#b0b8c4' }}>{'Customer · all ' + (bizFilter === 'EG' ? 'Egypt' : 'US') + ' invoices' + (showArchived ? ' incl. archived / voided' : '')}</div><div style={{ fontSize: 14, fontWeight: 800 }}>{g.name}</div></div>
          {cell('Invoices', g.count)}
          {cell('Invoiced', fmt(g.invoiced))}
          {cell('Paid', fmt(g.paid))}
          {cell('Owed', fmt(g.owed))}
          {cell('Late owed', fmt(g.late_owed) + (g.late_count ? ' (' + g.late_count + ' late)' : ''), g.late_owed > 0)}
          {cell('Oldest unpaid due', g.oldest_unpaid_due || '—', g.late_owed > 0)}
          {cell('Last invoice', g.last_invoice || '—')}
          {M.customerId && typeof M.onPickCustomer === 'function' && <button type="button" onClick={function () { M.onPickCustomer(null, ''); }} title="Show every customer again" className="ml-auto mr-2 px-2 py-1 rounded text-[11px] font-bold bg-slate-800 text-slate-200 border border-slate-600">✕ all customers</button>}
        </div>;
      })()}

      {mergedByCust && <div className="border border-slate-700 rounded mb-4" style={{ overflowX: 'auto' }} data-by-customer="1">
        <div style={{ minWidth: '1030px' }}>
          <div className="bg-slate-800 text-[11px] font-extrabold grid" style={{ gridTemplateColumns: custCols, position: 'sticky', top: 0, zIndex: 2 }}>
            {MERGED_CUST_HEAD.map(function (h) {
              var act = mergedCustSort.key === h[0];
              return <button key={h[0]} type="button" data-cust-sort-col={h[0]}
                onClick={function () { if (typeof M.onCustSort === 'function') { M.onCustSort(nextInvoiceSort(mergedCustSort, h[0])); } }}
                title={'Sort by ' + h[1] + ' — click again to reverse'}
                className={'px-2 py-1.5 font-extrabold hover:text-white' + (h[2] ? ' text-right' : ' text-left')}
                style={{ color: act ? '#f5b800' : undefined, background: 'transparent', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {h[1]}{act ? (mergedCustSort.dir === 'desc' ? ' ▼' : ' ▲') : <span style={{ opacity: 0.35 }}> ↕</span>}
              </button>;
            })}
          </div>
          <div style={{ maxHeight: '58vh', overflowY: 'auto' }}>
            {mergedCustomers.length === 0 ? <div className="p-4 text-slate-400 italic text-sm">No invoices{search.trim() ? ' match your search' : ' yet'}.</div> :
              mergedCustomers.map(function (g) {
                var late = g.late_owed > 0;
                return <div key={g.customerId} data-cust-row={g.customerId} data-late={late ? g.late_count : undefined}
                  onClick={function () { if (typeof M.onPickCustomer === 'function') { M.onPickCustomer(g.customerId, g.name); } }}
                  title={'Open ' + g.name + '’s invoices'}
                  className="grid items-center border-t border-slate-800 hover:bg-slate-800/40 cursor-pointer"
                  style={late ? (PRO ? { gridTemplateColumns: custCols, boxShadow: 'inset 3px 0 0 #ff5d5d' } : { gridTemplateColumns: custCols, background: '#3a0d12', boxShadow: 'inset 4px 0 0 #ef4444' }) : { gridTemplateColumns: custCols }}>
                  <div className="px-2 py-1.5 text-xs font-bold text-slate-100 truncate">{g.name}</div>
                  <div className="px-2 py-1.5 text-right text-xs font-mono">{g.count}</div>
                  <div className="px-2 py-1.5 text-right text-xs font-mono font-bold">{fmt(g.invoiced)}</div>
                  <div className="px-2 py-1.5 text-right text-[11px] font-mono text-slate-300">{fmt(g.paid)}</div>
                  <div className="px-2 py-1.5 text-right text-xs font-mono font-bold">{fmt(g.owed)}</div>
                  <div className="px-2 py-1.5 text-right text-[11px] font-mono" style={late ? { color: '#fca5a5', fontWeight: 800 } : undefined}>{late ? fmt(g.late_owed) + ' (' + g.late_count + ' late)' : '—'}</div>
                  <div className="px-2 py-1.5 text-[11px]" style={late ? { color: '#fca5a5', fontWeight: 700 } : undefined}>{g.oldest_unpaid_due || '—'}</div>
                  <div className="px-2 py-1.5 text-[11px] text-slate-300">{g.last_invoice || '—'}</div>
                </div>;
              })}
          </div>
        </div>
      </div>}

      {PRO && !onlyDrafts && !mergedByCust && <div className="mb-4"><InvoicesProList rows={proRows} head={proHead} sort={M.sort || null}
        onSort={function (k) { if (typeof M.onSort === 'function') { M.onSort(nextInvoiceSort(M.sort, k)); } }}
        empty={isInvoice() && registerUnavailable ? <span role="alert" style={{ color: '#ffb020' }}>Could not load the invoice register. <button type="button" className="font-bold underline" onClick={load}>Retry</button></span> : 'No ' + (isInvoice() ? 'invoices' : 'proformas') + (search.trim() ? ' match your search' : ' here yet') + '.'} /></div>}
      {!PRO && !onlyDrafts && !mergedByCust && <div className="border border-slate-700 rounded mb-4" style={{ overflowX: 'auto' }}>
        <div style={{ minWidth: M ? '1304px' : '1010px' }}>
          {!M && <div className="bg-slate-800 text-[11px] font-extrabold grid" style={{ gridTemplateColumns: gcols, position: 'sticky', top: 0, zIndex: 2 }}>
            <div className="px-2 py-1.5">Number</div><div className="px-2 py-1.5">Release #</div><div className="px-2 py-1.5">Customer</div><div className="px-2 py-1.5">Inv date</div><div className="px-2 py-1.5">{isInvoice() ? 'Due date' : 'Valid until'}</div><div className="px-2 py-1.5 text-right">Total</div><div className="px-2 py-1.5 text-right">Paid</div><div className="px-2 py-1.5 text-right">Balance</div><div className="px-2 py-1.5">Source</div><div className="px-2 py-1.5">Status</div><div className="px-2 py-1.5">Actions</div>
          </div>}
          {M && <div className="bg-slate-800 text-[11px] font-extrabold grid" style={{ gridTemplateColumns: gcols, position: 'sticky', top: 0, zIndex: 2 }}>
            {MERGED_HEAD.map(function (h) {
              var label = mergedHeadLabel(h[0]);
              if (!isInvoice() && MERGED_HEAD_INVOICE_ONLY[h[0]]) { return <div key={h[0]} className={'px-2 py-1.5' + (h[2] ? ' text-right' : '')}>{label}</div>; }
              var act = !!(M.sort && M.sort.key === h[0]);
              return <button key={h[0]} type="button" data-sort-col={h[0]}
                onClick={function () { if (typeof M.onSort === 'function') { M.onSort(nextInvoiceSort(M.sort, h[0])); } }}
                title={'Sort by ' + label + ' — click again to reverse'}
                className={'px-2 py-1.5 font-extrabold hover:text-white' + (h[2] ? ' text-right' : ' text-left')}
                style={{ color: act ? '#f5b800' : undefined, background: 'transparent', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                {label}{act ? (M.sort.dir === 'desc' ? ' ▼' : ' ▲') : <span style={{ opacity: 0.35 }}> ↕</span>}
              </button>;
            })}
            <div className="px-2 py-1.5">Actions</div>
          </div>}
          <div style={{ maxHeight: '58vh', overflowY: 'auto' }}>
          {isInvoice() && registerUnavailable ? <div role="alert" className="p-4 text-sm text-amber-200">
            Could not load the invoice register. <button type="button" className="font-bold underline" onClick={load}>Retry</button>
          </div> : displayRows.length === 0 ? <div className="p-4 text-slate-400 italic text-sm">No {isInvoice() ? 'invoices' : 'proformas'}{search.trim() ? ' match your search' : ' yet'}.</div> :
            displayRows.map(function (row) {
              var rc = rowCalc(row);
              var lateDays = mergedDaysLate(row); // always 0 on the old screens and for proformas
              return (
                <div key={row.id} className="grid items-center border-t border-slate-800 hover:bg-slate-800/40" data-late={lateDays > 0 ? lateDays : undefined}
                  style={lateDays > 0 ? { gridTemplateColumns: gcols, background: '#3a0d12', boxShadow: 'inset 4px 0 0 #ef4444' } : { gridTemplateColumns: gcols }}>
                  <div className="px-2 py-1.5 text-xs font-mono text-slate-200 cursor-pointer" onClick={function () { openView(row); }}>{(isInvoice() ? row.invoice_number : row.proforma_number) || <span className="text-slate-500 italic">(none)</span>}
                    {/* v55.83-VZ — where it came from / what it made, right on the list */}
                    {isInvoice() && linkMap.by_invoice[row.id] ? <button type="button" onClick={function (e) { e.stopPropagation(); openPeekProforma(linkMap.by_invoice[row.id].proforma_id); }} title="Made from this proforma — click to open it" className="block mt-0.5 text-[9px] bg-indigo-700 hover:bg-indigo-600 text-white rounded px-1 py-0.5 font-bold font-sans">PF {linkMap.by_invoice[row.id].proforma_number || ''} ↗</button> : null}
                    {!isInvoice() && linkMap.by_proforma[row.id] ? <span className="block mt-0.5 font-sans">{linkMap.by_proforma[row.id].invoices > 0 ? <span className="text-[9px] bg-indigo-700 text-white rounded px-1 py-0.5 font-bold mr-1" title="Invoices made from this proforma — open it to see them">{linkMap.by_proforma[row.id].invoices} invoice{linkMap.by_proforma[row.id].invoices > 1 ? 's' : ''}</span> : null}{linkMap.by_proforma[row.id].signed > 0 ? <span className="text-[9px] bg-emerald-700 text-white rounded px-1 py-0.5 font-bold" title="A signed copy is on file — open it to see it">✍ signed</span> : null}</span> : null}</div>
                  <div className="px-1 py-1" onClick={function (e) { e.stopPropagation(); }}>{isInvoice() ? releaseCell(row) : <span className="text-[10px] text-slate-500">—</span>}</div>
                  <div className="px-2 py-1.5 text-xs text-slate-100 truncate cursor-pointer" onClick={function () { openView(row); }}>{custName(row.accounting_customer_id)}</div>
                  <div className="px-2 py-1.5 text-[11px] text-slate-300">{(isInvoice() ? row.invoice_date : row.proforma_date) || '—'}</div>
                  {lateDays > 0 ? <div className="px-2 py-1.5 text-[11px] font-bold" style={{ color: '#fca5a5' }}>{row.due_date}
                    <span className="block mt-0.5 text-[9px] font-extrabold rounded px-1 py-0.5" style={{ background: '#b91c1c', color: '#ffffff', width: 'fit-content', whiteSpace: 'nowrap' }} title="Money still owed and the due date has passed">LATE · {lateDays} day{lateDays === 1 ? '' : 's'}</span></div>
                    : <div className="px-2 py-1.5 text-[11px] text-slate-300">{(isInvoice() ? row.due_date : row.valid_until) || '—'}</div>}
                  <div className="px-2 py-1.5 text-right text-xs font-mono font-bold">{fmt(row.total_amount)}</div>
                  <div className="px-2 py-1.5 text-right text-[11px] font-mono text-slate-300">{isInvoice() ? fmt(rc.paid) : '—'}</div>
                  <div className="px-2 py-1.5 text-right text-[11px] font-mono text-slate-200" title={isInvoice() && isInvoiceSettled(row) ? SETTLED_BALANCE_TEXT : undefined}>{isInvoice() ? fmt(settledOpen(row, rc.balance)) : '—'}</div>
                  <div className="px-2 py-1.5">{isInvoice() ? <span className={'text-[9px] rounded px-1 py-0.5 font-bold ' + (row.source === 'wave_import' ? 'bg-sky-700 text-white' : 'bg-emerald-700 text-white')}>{row.source === 'wave_import' ? 'Wave' : 'Hub'}</span> : '—'}</div>
                  <div className="px-2 py-1.5">
                    {isInvoice() ? <div className="mb-1">
                      <span className={'text-[10px] px-1.5 py-0.5 rounded font-bold ' +
                        (row.hub_invoice_status === 'confirmed' ? 'bg-emerald-700 text-white' :
                          row.hub_invoice_status === 'pending_approval' ? 'bg-amber-200 text-amber-950' : 'bg-slate-700 text-slate-200')}>
                        {invoiceLabel(row)}
                      </span>
                      {row.wave_status === 'DRAFT' && <div className="text-[10px] mt-1 text-amber-200">{waveLabel(row)}</div>}
                    </div> : <span className={'text-[10px] px-1.5 py-0.5 rounded font-bold ' + statusColor(row.status)}>{labelStatus(row.status)}</span>}
                    {isInvoice() ? (isInvoiceSettled(row) && rc.balance > 0.005 ? <span className="ml-1 text-[9px] px-1 py-0.5 rounded font-bold" style={{ background: SETTLED_COLOURS.chip, color: SETTLED_COLOURS.text }} title={SETTLED_BALANCE_TEXT + ' — the books, Wave and the tax reports still show it open'}>settled</span> : <span className={'ml-1 text-[9px] px-1 py-0.5 rounded font-bold ' + (rc.paymentStatus === 'paid' ? 'bg-emerald-700 text-white' : (rc.paymentStatus === 'partial' ? 'bg-amber-200 text-amber-950' : 'bg-slate-600 text-white'))}>{rc.paymentStatus}</span>) : null}{isInvoice() && invoiceClosedTag(row) ? <span className="ml-1 text-[9px] rounded px-1 py-0.5" style={{ background: '#e2e8f0', color: '#475569' }} title={invoiceClosedTag(row).title}>{invoiceClosedTag(row).label}</span> : null}
                    {!isInvoice() && row.record_status && row.record_status !== 'active' ? <span className="ml-1 text-[9px] bg-slate-600 text-white rounded px-1 font-bold">{String(row.record_status).toUpperCase()}</span> : null}
                  </div>
                  <div className="px-2 py-1.5 flex gap-1 flex-wrap">
                    <button onClick={function () { openView(row); }} className="text-[10px] bg-sky-700 hover:bg-sky-600 text-white rounded px-1.5 py-0.5 font-bold">View</button>
                    <button onClick={function () { printDoc(row); }} className="text-[10px] bg-slate-700 hover:bg-slate-600 text-white rounded px-1.5 py-0.5 font-bold" title="Print / Save PDF">Print</button>
                    {mayEdit && <button onClick={function () { startDuplicate(row); }} className="text-[10px] bg-teal-700 hover:bg-teal-600 text-white rounded px-1.5 py-0.5 font-bold" title="Duplicate — opens a NEW draft with the same customer and lines; give it its own number and edit anything">⧉ Duplicate</button>}
                    {isInvoice() && invActions(row).canSubmit && <button onClick={function () { setApproval(row, 'internal_review'); }} disabled={busy} className="text-[10px] bg-amber-600 text-white rounded px-1.5 py-0.5 font-bold">Submit</button>}
                    {isInvoice() && invActions(row).canApprove && <button onClick={function () { setApproval(row, 'approved'); }} disabled={busy} className="text-[10px] bg-blue-700 text-white rounded px-1.5 py-0.5 font-bold">Approve</button>}
                    {scopedEditor(row) && <button onClick={function () { startEdit(row); }} disabled={busy} className="text-[10px] bg-amber-600 hover:bg-amber-500 text-white rounded px-1.5 py-0.5 font-bold">Edit</button>}
                    {isInvoice() && invActions(row).canReopen && <button onClick={function () { reopenInvoice(row); }} disabled={busy} className="text-[10px] bg-slate-700 text-white rounded px-1.5 py-0.5 font-bold">Reopen</button>}
                    {isInvoice() && invActions(row).canUpdateWave && <button onClick={function () { updateInWave(row); }} disabled={busy} className="text-[10px] bg-violet-700 hover:bg-violet-600 text-white rounded px-1.5 py-0.5 font-bold" title="Wave has no edit — deletes the old Wave copy and recreates it from this amended invoice">🔁 Update in Wave</button>}
                    {!isInvoice() && mayEdit && row.status !== 'converted' && <button onClick={function () { convertProforma(row); }} disabled={busy} className="text-[10px] bg-emerald-700 text-white rounded px-1.5 py-0.5 font-bold">Convert</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>}

      {viewing && (function () {
        var vc = viewCalc();
        var localInvoice = viewing.source === 'hub_preload';
        var src = viewing.source === 'wave_import' ? 'Wave import' : 'Hub-created';
        var editable = isInvoice() ? (viewing.approval_status !== 'approved') : (viewing.status !== 'converted');
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 50, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflowY: 'auto', padding: '88px 16px 32px' }} onClick={function () { setViewing(null); }}>
            <div className="bg-slate-900 border border-slate-600 rounded-xl w-full" style={{ maxWidth: '840px', maxHeight: 'calc(100vh - 120px)', overflowY: 'auto' }} onClick={function (e) { e.stopPropagation(); }}>
              <div className="flex items-center justify-between p-3 border-b border-slate-700">
                <div className="font-extrabold text-slate-100">View {isInvoice() ? 'invoice' : 'proforma'} · {(isInvoice() ? viewing.invoice_number : viewing.proforma_number) || '(no number)'} <span className="text-[10px] text-slate-400 font-medium">(read-only)</span></div>
                <div className="flex gap-1 flex-wrap">
                  {/* Max 30 Dec 2026: "There should be a send a message for this invoice that will link that invoice to the message." Messages opens on a new conversation; nothing is sent before Start is pressed there */}
                  {isInvoice() && chatsAreReady() && <button type="button" data-invoice-message="1" onClick={function () { openNewMessage(invoiceMessage({ invoice: viewing, customer: custName(viewing.accounting_customer_id) })); }} className="text-[11px] px-2 py-1 font-bold" style={{ background: '#000000', color: '#fde047', border: '1px solid #fde047', borderRadius: 0 }}>✉ Send a message</button>}
                  <button onClick={function () { printDoc(viewing); }} className="text-[11px] bg-slate-700 hover:bg-slate-600 text-white rounded px-2 py-1 font-bold">Print / Save PDF</button>
                  {isInvoice() && mayEdit && (viewing.approval_status || 'draft') === 'draft' && <button onClick={function () { var row = viewing; setApproval(row, 'internal_review'); setViewing(null); }} disabled={busy} className="text-[11px] bg-amber-600 hover:bg-amber-500 text-white rounded px-2 py-1 font-bold">Submit for Review</button>}
                  {isInvoice() && mayApprove && viewing.approval_status === 'internal_review' && <button onClick={function () { var row = viewing; setApproval(row, 'approved'); setViewing(null); }} disabled={busy} className="text-[11px] bg-blue-700 hover:bg-blue-600 text-white rounded px-2 py-1 font-bold">Approve</button>}
                  {invActions(viewing).canReopen && <button onClick={function () { reopenInvoice(viewing); }} disabled={busy} className="text-[11px] bg-slate-700 hover:bg-slate-600 text-white rounded px-2 py-1 font-bold">Reopen</button>}
                  {isInvoice() && invActions(viewing).canUpdateWave && <button onClick={function () { var row = viewing; updateInWave(row); }} disabled={busy} className="text-[11px] bg-violet-700 hover:bg-violet-600 text-white rounded px-2 py-1 font-bold" title="Wave has no edit — deletes the old Wave copy and recreates it from this amended invoice">🔁 Update in Wave</button>}
                  {((editable && mayEdit) || mayScopedEdit(viewing)) && <button onClick={function () { var row = viewing; setViewing(null); startEdit(row); }} className="text-[11px] bg-amber-600 hover:bg-amber-500 text-white rounded px-2 py-1 font-bold">Edit</button>}
                  {mayEdit && <button onClick={function () { var row = viewing; setViewing(null); startDuplicate(row); }} className="text-[11px] bg-teal-700 hover:bg-teal-600 text-white rounded px-2 py-1 font-bold">⧉ Duplicate</button>}
                  <button onClick={function () { setViewing(null); }} className="text-slate-300 hover:text-white text-sm px-2">✕</button>
                </div>
              </div>
              <div className="p-3 text-slate-100 text-xs">
                <div className="grid gap-2 mb-3" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                  <Field label="Customer" value={custName(viewing.accounting_customer_id)} />
                  <Field label={isInvoice() ? 'Invoice date' : 'Date'} value={(isInvoice() ? viewing.invoice_date : viewing.proforma_date) || '—'} />
                  <Field label={isInvoice() ? 'Due date' : 'Valid until'} value={(isInvoice() ? viewing.due_date : viewing.valid_until) || '—'} />
                  {isInvoice() && <Field label="Release number" value={<ReleaseNumbers releases={viewShip.releases} text={String(viewing.release_number || '').trim()} orders={viewShip.orders} />} />}
                  <Field label="Status" value={(isInvoice() ? invoiceLabel(viewing) : labelStatus(viewing.status)) + (isInvoice() ? ' · ' + vc.paymentStatus : (viewing.payment_status ? ' · ' + viewing.payment_status : '')) + (isInvoice() && invoiceClosedTag(viewing) ? ' · ' + invoiceClosedTag(viewing).label : '')} />
                  {isInvoice() && <Field label="Hub approval" value={approvalLabel(viewing)} />}
                  {isInvoice() && !localInvoice && viewing.wave_status && <Field label="Wave status" value={waveLabel(viewing)} />}
                  <Field label="Source" value={src + (viewing.is_historical ? ' · historical' : '')} />
                  {isInvoice() && !localInvoice && <Field label="Wave sync" value={viewing.wave_sync_status || '—'} />}
                </div>

                <div className="text-[11px] font-bold text-slate-300 mb-1 border-b border-slate-700 pb-0.5">Line items</div>
                {viewLoading ? <div className="text-slate-400 italic py-2">Loading…</div> : (
                  <table className="w-full mb-2"><thead><tr className="text-slate-400 text-left"><th className="py-1">Description</th><th className="text-right">Qty</th><th className="text-right">Unit price</th><th className="text-right">Line total</th></tr></thead>
                    <tbody>{viewItems.length === 0 ? <tr><td colSpan={4} className="text-slate-500 italic py-1">No line items.</td></tr> : viewItems.map(function (it, i) {
                      var lt = (it.line_total != null && Number(it.line_total) !== 0) ? Number(it.line_total) : (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
                      // Max 30 Dec 2026: a press on the shipping line (or its button) shows how it was broken down, under that line. Internal, screen only.
                      var ship = viewShip.allowed && isTransportLine(it.description); var shipOpen = ship && viewShip.openAt === i;
                      return <Fragment key={i}><tr className="border-t border-slate-800" onClick={ship ? function () { viewShip.toggle(i); } : undefined} style={ship ? { cursor: 'pointer' } : undefined}><td className="py-1">{it.description || (it.product_ref || '')}{ship && <BreakdownButton open={shipOpen} onClick={function (e) { e.stopPropagation(); viewShip.toggle(i); }} />}</td><td className="text-right">{it.quantity}</td><td className="text-right font-mono">{fmt(it.unit_price)}</td><td className="text-right font-mono">{fmt(lt)}</td></tr>
                        {shipOpen && <tr><td colSpan={4} className="py-1"><InvoiceShippingBreakdown invoiceId={viewing.id} releases={viewShip.releases} items={viewItems} /></td></tr>}</Fragment>;
                    })}</tbody>
                  </table>
                )}
                {!viewLoading && viewShip.allowed && !viewItems.some(function (it) { return isTransportLine(it.description); }) && <div className="mb-2">
                  <BreakdownButton first={true} open={viewShip.openAt === -1} onClick={function () { viewShip.toggle(-1); }} /> <span className="text-slate-300">No shipping line on this invoice.</span>
                  {viewShip.openAt === -1 && <div className="mt-1"><InvoiceShippingBreakdown invoiceId={viewing.id} releases={viewShip.releases} items={viewItems} /></div>}
                </div>}

                <div className="flex justify-end"><div style={{ minWidth: '280px' }}>
                  {vc.adjustment !== 0 && <Row k="Subtotal" v={fmt(vc.lineSum)} />}
                  {vc.adjustment !== 0 && <Row k={vc.adjustment < 0 ? 'Discount / adjustment' : 'Adjustment'} v={fmt(vc.adjustment)} />}
                  <Row k="Total" v={fmt(vc.docTot)} bold={true} />
                  {isInvoice() && !localInvoice && <Row k="Wave imported paid" v={fmt(vc.waveImported)} />}
                  {isInvoice() && <Row k="Payments recorded in the Hub" v={fmt(vc.hubPaid)} />}
                  {isInvoice() && <Row k="Balance due" v={isInvoiceSettled(viewing) && vc.balance > 0.005 ? '0.00 — as per settlement' : fmt(vc.balance)} bold={true} />}
                </div></div>
                {/* Settled (Max 10 + 11 Dec 2026): the mark for everyone; the note, amount and Settle / Undo for the super admin and switch holders */}
                {isInvoice() && <div className="hub-light rounded-lg px-2 pb-2 mt-2" style={{ background: '#ffffff', color: '#0f172a' }}>
                  <InvoiceSettleBox invoice={viewing} open={vc.balance} onChanged={function (j) { setViewing(Object.assign({}, viewing, { settled_at: (j && j.settled_at) || null })); load(); }} />
                </div>}

                {isInvoice() && (
                  <div className="mt-3">
                    <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] font-bold text-slate-300 mb-2 border-b border-slate-700 pb-1">Payment history
                      {mayRecordCash && !viewLoading && vc.balance > 0 && viewing.wave_business_id === US_WAVE_BUSINESS_ID &&
                        (viewing.record_status || 'active') === 'active' && String(viewing.currency || 'USD').toUpperCase() === 'USD' &&
                        <CashInvoiceReceipt key={viewing.id} invoiceId={viewing.id} due={vc.balance} toast={toast} onSaved={function () { return cashReceiptSaved(viewing.id); }} />}
                    </div>
                    {viewPayments.length === 0 ? <div className="text-slate-400 italic">No payments recorded in the Hub. {!localInvoice && vc.waveImported > 0 ? 'Wave-imported paid (' + fmt(vc.waveImported) + ') is an aggregate from Wave — individual historical dates are not exposed by Wave\u2019s API.' : ''}</div> :
                      <table className="w-full"><thead><tr className="text-slate-400 text-left"><th className="py-1">Date</th><th className="text-right">Amount</th><th>Source</th>{!localInvoice && <th>Wave sync</th>}</tr></thead>
                        <tbody>{viewPayments.map(function (p) {
                          // Max 30 Dec 2026: a press on a payment opens the bank line it was matched to. No bank line, or nobody who may see the bank: only the words
                          var from = paymentSource(p); var see = from.line && props.onOpenBankLine ? function () { props.onOpenBankLine({ txnId: from.line, paymentId: p.id, invoice: viewing.invoice_number || '' }); } : null;
                          return <tr key={p.id} data-invoice-payment={see ? 'line' : 'plain'} onClick={see || undefined} title={see ? 'Show the bank line of this payment' : undefined} className={'border-t border-slate-800' + (see ? ' hover:bg-slate-800' : '')} style={see ? { cursor: 'pointer' } : undefined}><td className="py-1">{p.payment_date || '—'}</td><td className="text-right font-mono">{fmt(p.amount)}</td><td><div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px' }}><span>{from.words}</span>{see && <button type="button" data-invoice-payment-line="1" onClick={function (e) { e.stopPropagation(); see(); }} style={{ background: '#000000', color: '#fde047', border: '1px solid #fde047', borderRadius: 0, padding: '2px 8px', fontSize: 11, fontWeight: 800, cursor: 'pointer', whiteSpace: 'nowrap' }}>See the bank line ›</button>}</div></td>{!localInvoice && <td>{p.sync_status === 'synced' ? <span className="text-emerald-400">synced</span> : p.sync_status === 'failed' ? <span className="text-rose-400">failed</span> : <span className="text-amber-400">pending Wave sync</span>}</td>}</tr>;
                        })}</tbody>
                      </table>}
                  </div>
                )}

                {viewing.notes && <div className="mt-3 bg-slate-800 rounded p-2 text-slate-200"><span className="font-bold">Notes:</span> {viewing.notes}</div>}
                {/* v55.83-VZ — the proforma it came from / the invoices it made, and the signed proforma */}
                <ProformaLinkBox kind={isInvoice() ? 'invoice' : 'proforma'} docId={viewing.id} doc={viewing} mayEdit={mayEdit} toast={toast}
                  invoices={scopeIfRegistered(invoices, waveBiz, waveReg, true)} proformas={scopeIfRegistered(proformas, waveBiz, waveReg, true)} customerName={custName} linkMap={linkMap}
                  onOpenInvoice={openPeekInvoice} onOpenProforma={openPeekProforma} onChanged={loadLinkMap} />
                {showInvoiceHistory(viewing) && <InvoiceHistory key={viewing.id} invoiceId={viewing.id} />}
                {localInvoice && showInvoiceHistory(viewing) && <PreloadAskBox key={'ask-' + viewing.id} invoiceId={viewing.id} />}
                {/* v55.83-XD — customs invoices saved under this invoice: their own tables, counted nowhere */}
                {isInvoice() && <CustomsInvoiceBox invoice={viewing} items={viewItems} company={company} customer={customers.find(function (c) { return c.id === viewing.accounting_customer_id; }) || null} mayEdit={mayEdit} toast={toast} />}
              </div>
            </div>
          </div>
        );
      })()}

      {editing && (!preload || (preloadScope && editing.viewer === viewer)) && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 50, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', overflowY: 'auto', padding: '88px 16px 32px' }} onClick={function () { if (!busy) setEditing(null); }}>
        <div className="border border-slate-700 rounded bg-slate-900 p-3 w-full" style={{ maxWidth: '900px', maxHeight: 'calc(100vh - 120px)', overflowY: 'auto' }} onClick={function (e) { e.stopPropagation(); }}>
          <div className="flex items-center justify-between mb-2 sticky top-0 bg-slate-900 py-1 z-10">
            <div className="font-extrabold">{preload ? 'Draft' : editing === 'new' ? 'New' : 'Edit'} {isInvoice() ? 'invoice' : 'proforma'}{!preload && editing !== 'new' && locked(editing) ? ' (approved — locked)' : ''}</div>
            <div className="flex items-center gap-2">
              {!preload && editing !== 'new' && invActions(editing).canReopen && <button type="button" onClick={function () { reopenInvoice(editing); }} disabled={busy} className="text-[11px] bg-slate-700 hover:bg-slate-600 text-white rounded px-2 py-1 font-bold">Reopen</button>}
              <button disabled={!!preload && busy} onClick={function () { setEditing(null); }} className="text-slate-400 hover:text-slate-200 text-xs">✕ close</button>
            </div>
          </div>
          {preload && <div className="mb-3 p-3 rounded bg-slate-800 text-xs text-slate-100">
            <div className="flex flex-wrap gap-3 mb-1">
              <b>Warehouse customer · {preload.warehouse_customer || 'Unavailable'}</b>
              <PreloadOrder id={preload.order_id} />
            </div>
            <div>Check who to bill. Changing the accounting customer leaves the order unchanged. The invoice counts toward sales and balances only after confirmation.</div>
            {preload.blocked_reason && <div role="alert" className="text-rose-200">{preload.blocked_reason}</div>}
            {!preload.blocked_reason && (staleDraft || postedCheck || (saveBlock && preloadData?.canConfirm)) && recoveryNotice()}
            {hdr.accounting_customer_id && !billTo && <div role="alert" className="text-rose-200">The selected billing customer is unavailable. Check the customer before confirming.</div>}
          </div>}
          {scopedEditor(editing) && getInvStatus(editing) === 'approved' && <p className="mb-2 text-xs text-slate-300">Saving sends this invoice back for approval.</p>}
          {/* v55.83-AKV — three boxes in a row, two on a phone, so a release number is never cut off */}
          <div className="grid gap-2 mb-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(max(130px, 30%), 1fr))' }}>
            <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">Accounting customer *</span>
              <MiniTypeahead items={preload ? draftCustomers : scopedEditor(editing) ? customers.filter(function (c) {
                return c.id === editing.accounting_customer_id ||
                  ((!c.wave_business_id || c.wave_business_id === US_WAVE_BUSINESS_ID) &&
                    ((c.business_id || null) === (editing.business_id || null) || (!c.business_id && c.wave_business_id === US_WAVE_BUSINESS_ID)));
              }) : scopedCustomers} value={hdr.accounting_customer_id} disabled={locked(editing)} getLabel={preload ? draftCustomerLabel : function (c) { return c.company_name || c.contact_name || c.id; }} onPick={function (id) { uh('accounting_customer_id', id); }} placeholder="Search customer…" /></label>
            <div>
              <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">{isInvoice() ? 'Invoice #' : 'Proforma #'}</span><input value={(isInvoice() ? hdr.invoice_number : hdr.proforma_number) || ''} disabled={hubOnly || locked(editing)} onChange={function (e) { uh(isInvoice() ? 'invoice_number' : 'proforma_number', e.target.value); }} className={inp} /></label>
            </div>
            {/* v55.83-NO — the SECOND reference. NextTrade orders only carry a
                release number; joining the two systems needs it here too. */}
            <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">Release # <span className="text-slate-500">(warehouse order, e.g. 1002-1193)</span></span><input value={hdr.release_number || ''} disabled={hubOnly || locked(editing)} onChange={function (e) { uh('release_number', e.target.value); }} placeholder="optional" className={inp} /></label>
            {/* v55.83-AKV — the answer about the invoice number, across the whole form: beside one box it is a thin column on a phone */}
            {americaRelease && <div aria-live="polite" className="text-xs" style={{ gridColumn: '1 / -1' }}>
              {americaMatch && <div style={{color:'#a7f3d0'}}>
                America Reference Number <b>{americaMatch.warehouse_reference}</b> · Invoice # <b>{americaMatch.invoice_number}</b>
                {americaBlock && <button type="button" disabled={busy} className="ml-1 px-2 py-1 rounded font-bold bg-emerald-700 text-white"
                  onClick={function () { setHdr(function (h) { return applyReference(h, americaMatch, false); }); }}>Apply</button>}
              </div>}
              {americaNote && <div data-canada-number={americaNote.tone} style={{ borderLeft: '4px solid ' + NOTE_LINE[americaNote.tone], background: '#000000', color: '#ffffff', padding: '8px 12px', fontSize: 13, lineHeight: 1.45 }}>
                <div>{americaNote.en}</div>
                <div dir="rtl" lang="ar" style={{ textAlign: 'left', lineHeight: 1.7 }}>{americaNote.ar}</div>
                {americaNote.use && <button type="button" disabled={busy} className="mt-2 font-bold" style={{ background: '#16a34a', color: '#ffffff', fontSize: 14, padding: '10px 14px' }}
                  onClick={function () { setHdr(function (h) { return applyCanadian(h, ownNumber, false); }); }}>{'Use ' + americaNote.use + ' as the invoice number'}</button>}
                {americaNote.again && <button type="button" className="mt-2 font-bold" style={{ border: '1px solid #ffffff', color: '#ffffff', padding: '8px 14px' }}
                  onClick={function () { setAmericaRetry(function (n) { return n + 1; }); }}>Check again</button>}
              </div>}
              {americaBlock && !(americaNote && americaNote.en === americaBlock) && <div style={{color:americaCurrent?'#fecaca':'#bae6fd'}}>{americaBlock}
                {americaCurrent?.error && <button type="button" className="ml-1 underline font-bold text-sky-200"
                  onClick={function () { setAmericaRetry(function (n) { return n + 1; }); }}>Retry</button>}
              </div>}
            </div>}
            <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">{isInvoice() ? 'Invoice date' : 'Date'}</span><input type="date" value={(isInvoice() ? hdr.invoice_date : hdr.proforma_date) || ''} disabled={locked(editing)} onChange={function (e) { uh(isInvoice() ? 'invoice_date' : 'proforma_date', e.target.value); }} className={inp} /></label>
            <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">{isInvoice() ? 'Due date' : 'Valid until'}</span><input type="date" value={(isInvoice() ? hdr.due_date : hdr.valid_until) || ''} disabled={locked(editing)} onChange={function (e) { uh(isInvoice() ? 'due_date' : 'valid_until', e.target.value); }} className={inp} /></label>
          </div>

          {isInvoice() && (!scopedEditor(editing) || scopedShippingReady || scopedMarkupRequired) && (function () {
            var st = hdr.shipping_terms || '';
            var shipAmt = items.reduce(function (t, it) { return t + (isTransportLine(it.description) ? itemTotal(it, hubOnly) : 0); }, 0);
            var c = Number(invoiceShippingCost()) || 0;
            var noLineExw = st === 'EXW'; // v55.83-YP (Max, Nov 24): EXW never has a shipping cost
            var actual7 = shipCostIsActual();
            var earlierCost = preload ? preload.header?.shipping_cost_estimate : editRead.current?.shipping?.shipping_cost_estimate;
            var gaps = payersOn ? whoPaysGaps(hdr).filter(function (gap) { return gap !== 'shipping terms'; }) : [];
            function changePayer(part, payer, price) {
              setHdr(function (h) {
                var next = Object.assign({}, h);
                next['customer_does_' + part] = payer === 'customer';
                next['customer_does_' + part + '_answered'] = true;
                next[part + '_cost_estimate'] = payer === 'customer' ? null : price;
                if (!actual7 && h.shipping_terms !== 'EXW') next.shipping_cost_estimate = ktcShippingCostText(next);
                return next;
              });
            }
            var belowMinimum = st === 'CNF_SEPARATE' && actual7 && c > 0 && shipAmt > 0 && shipAmt + 0.005 < minShippingCharge(c);
            return (
              <div id="nt-invoice-shipping" className="mb-2 rounded p-2" style={{ border: '2px solid ' + (st ? '#334155' : '#f59e0b'), background: st ? 'transparent' : 'rgba(245,158,11,0.08)' }}>
                <div className="text-[11px] font-bold text-slate-200 mb-1">Shipping terms {!scopedEditor(editing) && <span className="font-normal text-slate-400">(required)</span>}</div>
                <div className="flex flex-wrap gap-3 mb-1">
                  {SHIPPING_TERMS.map(function (k) { return (
                    <label key={k} className="flex items-center gap-1 text-xs text-slate-100 cursor-pointer">
                      <input type="radio" name="ship_terms" checked={st === k} disabled={locked(editing) || (scopedEditor(editing) && !scopedShippingReady)} onChange={function () { var costNow = k === 'EXW' ? '' : (payersOn && !actual7 ? ktcShippingCostText(hdr) : (hdr.shipping_cost_estimate || '')); setHdr(function (h) { var n = Object.assign({}, h, { shipping_terms: k }); if (k === 'EXW') { n.shipping_cost_estimate = ''; } else if (payersOn && !actual7) { n.shipping_cost_estimate = costNow; } return n; }); if (k === 'CNF_SEPARATE') { autoShipLine(costNow, k); } }} />{SHIPPING_TERMS_WORDS[k]}
                    </label>); })}
                </div>
                {payersOn && <div id="nt-invoice-who-pays" className="mt-2" data-testid="invoice-who-pays">
                  <div className="text-xs font-bold text-slate-200 mb-2">Who pays? <span className="font-normal">Enter what KTC expects to pay in USD. Bills replace the estimates.</span></div>
                  {WHO_PAYS_PARTS.map(function (pair) {
                    var part = pair[0]; var payer = payerOf(hdr, part);
                    var amount = hdr[part + '_cost_estimate'] ?? '';
                    return <fieldset key={part} className="flex flex-wrap gap-3 items-center mb-2 text-xs text-slate-100" disabled={locked(editing)}>
                      <legend className="sr-only">{pair[1]}</legend>
                      <span className={payer ? 'text-slate-100' : 'text-amber-300'} style={{ minWidth: 170 }}>{pair[1] + (payer ? '' : ' (not answered)')}</span>
                      {['ktc', 'customer'].map(function (who) { return <label key={who} className="flex gap-1 items-center">
                        <input type="radio" name={'who_pays_' + part} value={who} checked={who === payer} disabled={locked(editing)}
                          onChange={function () { changePayer(part, who, amount); }} />{PAYER_WORDS[who]}
                      </label>; })}
                      {payer === 'ktc' && <label className="flex gap-1 items-center">
                        Estimate $<input className={inp} style={{ width: 115 }} inputMode="decimal" aria-label={pair[1] + ' estimate in USD'}
                          value={amount} disabled={locked(editing)} onChange={function (e) { changePayer(part, payer, e.target.value); }}
                          onBlur={function () { if (!actual7 && !gaps.length) autoShipLine(ktcShippingCostText(hdr), st); }} />
                      </label>}
                    </fieldset>;
                  })}
                  {st !== 'EXW' && <div className="text-xs text-slate-200">
                    KTC estimate for freight and trucking {ktcShippingCostText(hdr) ? '$' + Number(ktcShippingCostText(hdr)).toFixed(2) : '—'}
                  </div>}
                  {st !== 'EXW' && !actual7 && gaps.length > 0 && Number(earlierCost) > 0 && <div className="text-xs text-slate-300">
                    Previously saved combined cost ${Number(earlierCost).toFixed(2)}. Enter each part separately below its payer.
                  </div>}
                  {gaps.length > 0 && <div className="text-xs text-amber-300 mt-1">
                    {preload ? 'Needed before confirmation' : 'Needed to save shipping'} — {gaps.join(', ')}.
                  </div>}
                </div>}
                {typeof payersState !== 'boolean' && <div role="status" className="text-xs text-amber-300">
                  {payersState === 'error' ? 'Shipping options could not be loaded. Reopen the invoice.' : 'Loading shipping options…'}
                </div>}
                {(payersState === false || (payersOn && actual7 && !noLineExw)) && <label className="flex items-center gap-2 text-[11px] text-slate-400 flex-wrap">
                  <span>{'Our shipping cost (freight + trucking)' + (st === 'EXW' ? ' — none on EXW' : '')}</span>
                  <input id="nt-invoice-ship-cost" value={hdr.shipping_cost_estimate || ''} disabled={locked(editing) || noLineExw || (scopedEditor(editing) && !scopedShippingReady)} onChange={function (e) { uh('shipping_cost_estimate', e.target.value); }} onBlur={function (e) { autoShipLine(e.target.value, st); }} placeholder={noLineExw ? 'none on EXW' : 'e.g. 5325'} className={inp} style={{ maxWidth: '140px' }} />
                  <span>{payersOn ? 'actual cost from the release breakdown' : 'estimate — the bills replace it when they arrive'}</span>
                </label>}
                {/* v55.83-WH — the internal breakdown; saved for the release through the Profitability route, never into the invoice */}
                {!scopedEditor(editing) && <ShippingPartsBox key={preload ? 'draft-' + preload.order_id + '-' + hdr.release_number : 'spb-' + (shipFocus ? 'open' : 'closed')} initialOpen={shipFocus} releaseText={hdr.release_number} charged={shipAmt} terms={st} userId={userProfile && userProfile.id} toast={toast} disabled={!!preload && locked(editing)} onTotal={function (tot, info) { setShipActualFor(String(hdr.release_number || '').trim() || null); /* v55.83-YP: the complete breakdown = the actual costs */ if (locked(editing) || noLineExw) { return; } setHdr(function (h) { return Number(h.shipping_cost_estimate) === Number(tot) && String(h.shipping_cost_estimate || '') !== '' ? h : Object.assign({}, h, { shipping_cost_estimate: String(tot) }); }); if (info && info.fromSave) { var fl = fillShippingLine(items, tot, st, isTransportLine, blankItem); if (fl.changed) { setItems(fl.items); toast.success('The shipping line on this invoice is now $' + Number(tot).toFixed(2) + ' (the breakdown total). Save the invoice to keep it.'); } else if (fl.why === 'several_lines') { toast.error('This invoice has ' + fl.count + ' shipping lines, so the total was not put in for you. Set the amounts yourself.'); } } } /* v55.83-XV — the breakdown total fills the cost box; after a Save in the box, the shipping charge line too */} />}
                {/* v55.83-SCO — customer does their own trucking / freight (Max 8 Dec); saved at once, audited; hidden until the SQL is run */}
                {!payersOn && preload && <CustomerShippingOptions disabled={locked(editing)}
                  trucking={!!hdr.customer_does_trucking} freight={!!hdr.customer_does_freight}
                  onChange={(part, value) => uh('customer_does_' + part, value)} />}
                {payersState === false && !scopedEditor(editing) && editing && editing.id && <CustomerDoesBox invoiceId={editing.id} userId={userProfile && userProfile.id} toast={toast} disabled={locked(editing)} />}
                {st === 'CNF_SEPARATE' && c > 0 && actual7 && <div className="text-[11px] mt-1" style={{ color: shipAmt + 0.005 >= minShippingCharge(c) ? '#86efac' : '#fca5a5' }}>{'Our actual shipping cost is typed, so the shipping line(s) should total at least $' + minShippingCharge(c).toFixed(2) + ' (cost + 7%). Now: $' + shipAmt.toFixed(2) + '. You may charge less with a written reason, or more freely.'}</div>}
                {st === 'CNF_SEPARATE' && c > 0 && !actual7 && <div className="text-[11px] mt-1" style={{ color: '#cbd5e1' }}>{'Shipping charged: $' + shipAmt.toFixed(2) + '. The cost + 7% check applies once actual trucking and freight costs are on file.'}</div>}
                {/* v55.83-XV — the override: a written reason, required to save below cost + 7%, kept on the audit trail */}
                {(belowMinimum || ((scopedEditor(editing) || preload) && scopedMarkupRequired) || (preload && st === 'CNF_SEPARATE' && c > 0 && shipAmt > 0 && shipAmt + 0.005 < minShippingCharge(c))) && <div id="nt-ship-override" className="rounded-lg p-2 mt-2" style={{ background: '#fef2f2', border: '2px solid #dc2626', color: '#450a0a' }}>
                  <div className="text-[12px] font-extrabold" style={{ color: '#7f1d1d' }}>Reason for charging below shipping cost plus 7%</div>
                  <textarea value={hdr.markup_override_note || ''} disabled={locked(editing)} onChange={function (e) { uh('markup_override_note', e.target.value); }} rows={2} maxLength={500} placeholder="Why is the shipping charged below our cost + 7%? (for example: price agreed with the customer before the freight went up)" aria-label="Reason for charging shipping below cost plus 7 percent" className="nt-light w-full mt-1 px-2 py-1 rounded text-[12px]" style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #dc2626' }} />
                  <div className="text-[11px] mt-1" style={{ color: '#7f1d1d' }}>{preload ? 'Explain any exception to the shipping markup here. You can still save an unfinished draft.' : 'Required to save (at least ' + MARKUP_NOTE_MIN + ' characters). Saved on the audit trail with your name, the cost, the amount charged and the shortfall. The invoice still shows as a warning on the profit report.'}</div>
                </div>}
              </div>);
          })()}
          <div className="text-[11px] font-bold text-slate-200 mb-1">Line items</div>
          {(function () {
            var editorWaveBiz = (preload || scopedEditor(editing)) ? US_WAVE_BUSINESS_ID : waveBiz;
            var siloProducts = hubOnly ? [] : waveProducts.filter(function (p) { return (!editorWaveBiz || editorWaveBiz === 'all' || p.wave_business_id === editorWaveBiz) && p.is_archived !== true; }).sort(function (a, b) { return String(a.name || '').localeCompare(String(b.name || '')); });
            return items.map(function (it, i) {
            return (
              <div key={i} className="flex gap-1 mb-1 items-center flex-wrap">
                {/* v55.83-IY — per-line Wave product selector (the product Wave receives on push) */}
                {/* v55.83-MS — per-line Wave product selector = the required Wave accounting CARRIER for this
                    line. Options show the Wave name + description to help pick; selecting it is metadata only and
                    does NOT change your line description, which pushes to Wave exactly as typed. Optional — a
                    line with no product uses the Settings default product as the fallback carrier. */}
                {!hubOnly && <select value={it.wave_product_id || ''} disabled={locked(editing) && !it.id} onChange={function (e) { onLineProductChange(i, e.target.value); }} className="w-44 bg-slate-800 border border-slate-600 rounded px-1 py-1 text-slate-100 text-xs" title="Optional Wave product used to sync this line. Your description is sent to Wave as typed.">
                  <option value="">{siloProducts.length ? '— Wave product (uses default) —' : '— no products pulled —'}</option>
                  {it.wave_product_id && !siloProducts.some(function (p) { return p.wave_product_id === it.wave_product_id; }) && <option value={it.wave_product_id}>{it.wave_product_name || it.wave_product_id}</option>}
                  {siloProducts.map(function (p) { var d = (p.description && p.description.trim()) ? (' — ' + p.description.substring(0, 40)) : ''; return <option key={p.wave_product_id} value={p.wave_product_id}>{(p.name || p.wave_product_id) + d}</option>; })}
                </select>}
                <input value={it.description} disabled={locked(editing)} onChange={function (e) { ui(i, 'description', e.target.value); }} placeholder={hubOnly ? "Line description" : "Line description (sent to Wave)"} title={hubOnly ? 'Description on the customer invoice' : 'This is the line description sent to Wave.'} className={inp + ' flex-1'} />
                <input value={it.quantity} disabled={locked(editing)} onChange={function (e) { ui(i, 'quantity', e.target.value); }} placeholder="Qty" aria-label="Quantity" className="w-16 bg-slate-800 border border-slate-600 rounded px-1 py-1 text-slate-100 text-xs" />
                <input value={it.unit_price} disabled={locked(editing)} onChange={function (e) { ui(i, 'unit_price', e.target.value); }} placeholder="Unit price" aria-label="Unit price" className="w-20 bg-slate-800 border border-slate-600 rounded px-1 py-1 text-slate-100 text-xs" />
                <div className="w-24 text-right text-xs font-mono text-slate-200">{fmt(itemTotal(it, hubOnly))}</div>
                {!locked(editing) && <button onClick={function () { rmItem(i); }} aria-label="Remove line" className="text-rose-300 text-xs px-1 font-bold">✕</button>}
              </div>
            );
            });
          })()}
          {!locked(editing) && <button onClick={addItem} className="text-[11px] text-indigo-300 font-bold mb-2">+ add line</button>}
          {!locked(editing) && <button onClick={function () { setItems(items.concat([{ description: 'Discount', quantity: '1', unit_price: '-0.00', sku: '', product_ref: '', wave_product_id: '', wave_product_name: '' }])); }}
            title="Type the discount as a negative price."
            className="text-[11px] text-emerald-300 font-bold mb-2 ml-3">− add discount line</button>}
          <div className="text-right text-sm font-bold mb-2">Total: {fmt(liveTotal)}</div>

          <div className="grid gap-2 mb-2" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">Notes</span><textarea rows={2} value={hdr.notes || ''} disabled={locked(editing)} onChange={function (e) { uh('notes', e.target.value); }} className={inp} /></label>
            <label className="block"><span className="block text-[11px] text-slate-400 mb-0.5">Terms</span><textarea rows={2} value={hdr.terms || ''} disabled={locked(editing)} onChange={function (e) { uh('terms', e.target.value); }} className={inp} /></label>
          </div>
          {editing !== 'new' && editing.id && <div className="mb-2"><ProformaLinkBox kind={isInvoice() ? 'invoice' : 'proforma'} docId={editing.id} doc={editing} mayEdit={mayEdit} toast={toast}
                  invoices={scopeIfRegistered(invoices, waveBiz, waveReg, true)} proformas={scopeIfRegistered(proformas, waveBiz, waveReg, true)} customerName={custName} linkMap={linkMap}
                  onOpenInvoice={openPeekInvoice} onOpenProforma={openPeekProforma} onChanged={loadLinkMap} /></div>}
          {/* Max 10 Dec 2026 — new total below what is already paid: the extra becomes an open credit for the customer (server: hub_edit_us_invoice_v2) */}
          {!preload && (mayEdit || scopedEditor(editing)) && !locked(editing) && (function () {
            var cx = creditInfo();
            if (!cx || !cx.us) return null;
            var who = custName(hdr.accounting_customer_id || editing.accounting_customer_id);
            if (!who || who === '—') who = 'this customer';
            return (<div id="nt-credit-box" role="status" className="rounded-lg p-2 mb-2" style={{ background: '#fffbeb', border: '2px solid #d97706', color: '#451a03', maxWidth: 760 }}>
              <div className="text-[12px] font-extrabold" style={{ color: '#78350f' }}>The new total is below what is already paid</div>
              <div className="text-[12px] mt-1 font-bold" style={{ color: '#451a03' }}>{'Already paid $' + fmt(cx.paid) + '   ·   New total $' + fmt(cx.total) + '   ·   Extra $' + fmt(cx.extra)}</div>
              {cx.may ? <div>
                <div className="text-[11px] mt-1" style={{ color: '#451a03' }}>{'Saving moves the extra $' + fmt(cx.extra) + ' off this invoice into an open credit for ' + who + '. The invoice then shows paid $' + fmt(cx.total) + ' and balance $0.00. The credit stays on the same bank deposit and can be put on another invoice of this customer later. If a payment on this invoice is already in Wave, the Hub stops and changes nothing (that payment needs a correction by hand).'}</div>
                <textarea value={hdr.credit_reason || ''} onChange={function (e) { uh('credit_reason', e.target.value); }} rows={2} maxLength={500} placeholder="Why is this invoice lower than what the customer paid? (for example: 60 rolls short, price corrected with the customer)" aria-label="Reason for moving the extra to a customer credit" className="nt-light w-full mt-1 px-2 py-1 rounded text-[12px]" style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #d97706' }} />
                <div className="text-[11px] mt-1" style={{ color: '#78350f' }}>Required to save. Kept on the audit trail with your name, the old and new totals and the credit amount.</div>
              </div> : <div className="text-[11px] mt-1" style={{ color: '#451a03' }}>Moving the extra to a customer credit needs U.S. invoice edit access and &quot;Payments: Match&quot; access. Ask an admin, or raise the total.</div>}
            </div>);
          })()}
          {(preload || editing.id) && showInvoiceHistory(preload ? null : editing) && <InvoiceHistory
            key={preload ? 'draft-' + preload.order_id : editing.id} orderId={preload?.order_id} invoiceId={editing.id} />}
          {preload && <PreloadAskBox key={'ask-' + preload.order_id} orderId={preload.order_id} revision={preload.revision}
            note={askNote} onNote={canWriteDraft && !isSuperAdmin ? setAskNote : undefined} onReady={setAskReady} disabled={busy}
            onWaiting={setAskWaiting} onChanged={() => setPreloadVersion(v => v + 1)}
            viewerName={userProfile && userProfile.name} toast={toast} version={preloadVersion} />}
          {preload && <div aria-live="polite" className="sticky bottom-0 flex items-center justify-end gap-2 flex-wrap border-t border-slate-700 bg-slate-900 py-3">
            {saveBlock && <div role="alert" className="text-xs text-rose-200 w-full">{saveBlock}</div>}
            {canWriteDraft && !canConfirmDraft && <span className="text-xs text-slate-300 mr-auto">Someone with invoice approval access can confirm your saved draft.</span>}
            {canWriteDraft && askReady && !isSuperAdmin && <button type="button" disabled={busy} onClick={askMax}
              title="Optional. Saves the draft and puts a notice on Max's bell. The invoice can be confirmed without his answer."
              className="px-3 py-2 border border-amber-300 text-amber-200 hover:bg-slate-800 rounded text-xs font-bold disabled:opacity-50">Ask Max (optional)</button>}
            {canWriteDraft && <button type="button" disabled={busy} onClick={() => postPreload('save')}
              className="px-3 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded text-xs font-bold disabled:opacity-50">Save draft</button>}
            {canConfirmDraft && <button type="button" disabled={busy} onClick={() => postPreload('confirm')}
              className="px-3 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded text-xs font-bold disabled:opacity-50">Confirm invoice</button>}
            {busy && <span className="text-xs text-slate-200">Saving…</span>}
          </div>}
          {!preload && (mayEdit || scopedEditor(editing)) && !locked(editing) && (
            <div className="flex gap-2 flex-wrap">
              {saveBlock && <span className="text-[11px] font-bold mr-2" style={{ color: '#fca5a5', maxWidth: 520 }}>⛔ Not saved: {saveBlock}</span>}
              {americaBlock && <span className="text-xs self-center" style={{color:americaCurrent?'#fecaca':'#bae6fd'}}>{americaBlock}</span>}
              <button onClick={save} disabled={busy || !!americaBlock || (scopedEditor(editing) && scopedLinesReady !== editing.id)} className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-bold disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
              <button onClick={function () { setEditing(null); }} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded text-xs font-bold">Cancel</button>
              {isInvoice() && editing !== 'new' && invActions(editing).canSubmit && <button onClick={function () { var row = editing; setApproval(row, 'internal_review'); }} disabled={busy} className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-xs font-bold">Submit for Review</button>}
              {isInvoice() && editing !== 'new' && invActions(editing).canApprove && <button onClick={function () { var row = editing; setApproval(row, 'approved'); }} disabled={busy} className="px-3 py-1.5 bg-blue-700 hover:bg-blue-600 text-white rounded text-xs font-bold">Approve</button>}
              {null}
            </div>
          )}
          {!preload && mayEdit && editing !== 'new' && (function () {
            var lc = isInvoice() ? invoiceLifecycle(editing, { paymentMatchCount: pmCount[editing.id] ? 1 : 0 }, userProfile && userProfile.role, mayLifecycle) : proformaLifecycle(editing, userProfile && userProfile.role, mayLifecycle);
            return (
              <div className="flex gap-2 mt-2 flex-wrap items-center border-t border-slate-700 pt-2">
                {editing.record_status && editing.record_status !== 'active' && <span className="text-[11px] bg-slate-600 text-white rounded px-1.5 py-0.5 font-bold">{String(editing.record_status).toUpperCase()}</span>}
                {lc.canHardDelete && <button onClick={function () { doLcDelete(editing); }} className="px-3 py-1.5 bg-rose-700 hover:bg-rose-600 text-white rounded text-xs font-bold">Delete</button>}
                {lc.canVoid && <button onClick={function () { doLcVoid(editing, 'void'); }} className="px-3 py-1.5 bg-orange-700 hover:bg-orange-600 text-white rounded text-xs font-bold">Void</button>}
                {lc.canCancel && <button onClick={function () { doLcVoid(editing, 'cancelled'); }} className="px-3 py-1.5 bg-amber-700 hover:bg-amber-600 text-white rounded text-xs font-bold">Mark cancelled</button>}
                {lc.canArchive && <button onClick={function () { doLcArchive(editing); }} className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-xs font-bold">Archive</button>}
                {lc.canRestore && <button onClick={function () { doLcRestore(editing); }} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-bold">Restore</button>}
                {/* v55.83-NC — a Wave-linked Hub invoice can now be deleted THROUGH
                    Wave. The plain lifecycle Delete stays blocked (its blocker is
                    correct: a Hub-only delete would orphan the Wave copy); this
                    button takes the safe route instead. */}
                {!lc.canHardDelete && isInvoice() && !!editing.wave_invoice_id && !hubOnly && editing.source !== 'wave_import' && mayLifecycle &&
                  <button onClick={function () { deleteWithWave(editing); }} disabled={busy} className="px-3 py-1.5 bg-rose-800 hover:bg-rose-700 text-white rounded text-xs font-bold" title="Deletes the Wave copy first, then the Hub invoice">🗑 Delete (incl. Wave)</button>}
                {!lc.canHardDelete && lc.blockReason && <span className="text-[11px] text-amber-300 font-semibold">{lc.blockReason}</span>}
              </div>
            );
          })()}
        </div>
        </div>
      )}
      {/* v55.83-VZ — the linked document, opened on top of whatever is on screen */}
      <InvoicePeek invoiceId={peekInv} onClose={function () { setPeekInv(null); }} onOpenProforma={openPeekProforma} onEdit={function (id) { setPeekInv(null); openEditById(id); }} />
      <ProformaPeek proformaId={peekPf} onClose={function () { setPeekPf(null); }} onOpenInvoice={openPeekInvoice} />
    </div>
  );
}

function statusColor(s) {
  if (s === 'approved') return 'bg-blue-700 text-white';
  if (s === 'internal_review') return 'bg-amber-600 text-white';
  if (s === 'converted') return 'bg-indigo-700 text-white';
  if (s === 'accepted') return 'bg-emerald-700 text-white';
  if (s === 'rejected') return 'bg-rose-700 text-white';
  if (s === 'sent') return 'bg-slate-600 text-white';
  return 'bg-slate-700 text-slate-200';
}
function labelStatus(s) { return String(s || 'draft').replace(/_/g, ' '); }
