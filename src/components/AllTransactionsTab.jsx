'use client';
// v55.83-PW — Accounting > 📑 All Transactions (Max, Nov 7 10:51): "should be
// a section where all accounting transactions from all bank accounts that are
// added to see everything and able to sort and filter and do multiple
// category updates and do matching from there as well."
//
// Every account in one table · click a column to sort · filter by account /
// direction / category state / text / dates · tick rows → apply ONE category
// to all of them (learns rules like single picks) · deposits jump straight
// into Bank Review matching.
import React, { useState, useEffect } from 'react';
import {useTransactionPages} from './TransactionPages';
import {readRows} from '../lib/transaction-display';
import TransactionRule from './TransactionRule';
import UndoPickBar from './UndoPickBar'; // v55.83-WP — undo the last category pick
import { keepUndoBar, undoChangedSomething } from '../lib/undo-bar-state'; // v55.83-WS — the Undo bar stays only when the undo can be finished
import DuplicateCheckPanel from './DuplicateCheckPanel'; // v55.83-SO
import { supabase } from '../lib/supabase';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-TO — verified sign-in + one id per click for money actions
import { NOT_VALIDATED_LABEL } from '../lib/bill-payable'; // v55.83-AFX — Max 10 Dec: only validated bills are paid from a bank line
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import WireQuickView from './WireQuickView'; // v55.83-RM
import { matchesTransaction, searchFragments } from '../lib/transaction-search';
import PendingBankRepair from './PendingBankRepair';
import { isStalePending, pendingLabel } from '../lib/pending-age'; // v55.83-XT
import { notifyKtcExpensesChanged } from '../lib/expense-report-events';
import { CategorySelect, CategoryBulkBar, CategoryChangeBar, CategoryHistory, useCategoryPulse, hubCategoryApi } from './CategoryPicker'; // v55.83-AHI — the one picker
import CategoryDecisions, { hubDecisionsApi } from './CategoryDecisions'; // v55.83-AHI — Hub ↔ tax record (super admin)
import TransferCheckPanel from './TransferCheckPanel'; // v55.83-AHL — the check of every transfer (both sides, never counted twice)
function pairedBy(j, id) { return !!(j && j.auto_paired && (j.auto_paired.paired || []).some(function (p) { return p.id === id; })); } // v55.83-AHL
import { changeWords } from '../lib/category-hub';
import { placedState, needsPlacing, unplacedAmount, placedWords, CENT } from '../lib/bank-line-placed'; // v55.83-AHR — one answer per bank line

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

const historyDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
function historyDay(value) {
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) ? <time dateTime={value}>{historyDate.format(stamp)}</time> : '—';
}

export function OutsideDatesNotice({ accounts, locked, busy, onAllDates }) {
  const [open, setOpen] = useState(false);
  if (!accounts?.length) return null;
  const total = accounts.reduce((n, account) => n + Number(account.lines), 0);
  const cell = { padding: '8px 10px', verticalAlign: 'top', textAlign: 'left', whiteSpace: 'normal' };
  const heading = { ...cell, background: '#f1f5f9', position: 'sticky', top: 0, color: '#475569' };
  return <section aria-label="Transactions outside the selected dates" className="mb-2 rounded-lg text-xs"
    style={{ color: '#334155', border: '1px solid #dbe4ef', background: '#f8fafc', minWidth: 0 }}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1" style={{ padding: '6px 10px' }}>
      <span><strong style={{ color: '#0f172a' }}>{total.toLocaleString('en-US')} {total === 1 ? 'transaction' : 'transactions'}</strong> outside the selected dates</span>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-1 font-semibold" style={{ color: '#1d4ed8', minHeight: 32 }}>
        {open ? 'Hide' : 'Show'} {accounts.length.toLocaleString('en-US')} {accounts.length === 1 ? 'account' : 'accounts'}
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" style={{ transform: open ? 'rotate(180deg)' : undefined }}>
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {locked ? <span style={{ color: '#475569' }}>Your access is limited to the default dates.</span> :
        <button type="button" onClick={onAllDates} disabled={busy} className="ml-auto rounded-md px-3 font-semibold"
          style={{ color: '#1e40af', background: '#fff', border: '1px solid #bfdbfe', minHeight: 32, opacity: busy ? 0.55 : 1 }}>All dates</button>}
    </div>
    {open && <div tabIndex={0} role="region" aria-label="Account date ranges"
      style={{ maxHeight: 300, overflow: 'auto', borderTop: '1px solid #dbe4ef', background: '#fff' }}>
      <table aria-label="Transactions outside the selected dates by account"
        style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: 12, lineHeight: 1.45, fontVariantNumeric: 'tabular-nums' }}>
        <thead><tr>
          <th scope="col" style={heading}>Account</th>
          <th scope="col" style={{ ...heading, textAlign: 'right' }}>Lines</th>
          <th scope="col" style={heading}>Earliest</th>
          <th scope="col" style={heading}>Latest</th>
        </tr></thead>
        <tbody>{accounts.map((a, index) =>
          <tr key={a.account} style={{ background: index % 2 ? '#f8fafc' : '#fff' }}>
            <th scope="row" style={{ ...cell, fontWeight: 600, overflowWrap: 'anywhere', minWidth: 104 }}>{a.account}</th>
            <td style={{ ...cell, textAlign: 'right' }}>{Number(a.lines).toLocaleString('en-US')}</td>
            <td style={cell}>{historyDay(a.first)}</td>
            <td style={cell}>{historyDay(a.last)}</td>
          </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

export default function AllTransactionsTab(props) {
  var userProfile = props.userProfile;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var modulePerms = props.modulePerms || {};
// v55.83-SA (Max, Nov 12 07:27: "Why are people not seeing bills when they have permission") — owner / admin = every switch
  // (the permissions box says "always (admin)" and the server already agrees); the screen gates now say the same.
  var canUse = isSuperAdmin || modulePerms['bank.classify'] === true; /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  var toast = props.toast || { success: function () {}, error: function () {} };
  var onGo = props.onGo || function () {};
  // v55.83-TQ (Max, Nov 17) — ➕ Add a transaction by hand: super admin, or someone the super admin switched on (never a role)
  var canAddTx = isSuperAdmin || modulePerms['bank.add_transactions'] === true;
  var sAdd = useState(null); var addF = sAdd[0]; var setAddF = sAdd[1]; // null = closed
  var sAddA = useState([]); var addAccts = sAddA[0]; var setAddAccts = sAddA[1];
  function txApi(payload) { return hubFetch('/api/accounting/manual-transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id }, payload)) }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; }); }); }
  function openAdd() { setAddF({ plaid_account_id: '', date: new Date().toISOString().substring(0, 10), direction: 'out', amount: '', description: '', check_number: '', request_id: 'tx-' + Date.now().toString(36) + Math.random().toString(36).substring(2, 10), dup: null }); txApi({ action: 'accounts' }).then(function (j) { if (j && j.ok) { setAddAccts(j.accounts || []); } else { toast.error((j && j.error) || 'Could not load the accounts.'); } }); }
  function saveAdd(confirmDup) {
    var f = addF; if (!f) { return; }
    setBusy(true);
    txApi({ action: 'add', plaid_account_id: f.plaid_account_id, date: f.date, direction: f.direction, amount: f.amount, description: f.description, check_number: f.check_number, request_id: f.request_id, confirm_duplicate: confirmDup === true }).then(function (j) {
      if (j && j.ok) { toast.success(j.already_added ? 'That transaction was already added.' : 'Transaction added — categorize or match it in the list.'); setAddF(null); load(); return; }
      if (j && j.possible_duplicates) { setAddF(Object.assign({}, f, { dup: j.error })); return; }
      // TQ (Codex QA 17 Nov) — saved earlier with different details: keep the form; "Add as a new line" gets a fresh id
      if (j && j.changed_after_save) { setAddF(Object.assign({}, f, { dup: null, changed: j.error })); return; }
      toast.error((j && j.error) || 'Not added.');
    }).finally(function () { setBusy(false); });
  }

  var s1 = useState(null); var data = s1[0]; var setData = s1[1];
  var s2 = useState(false); var busy = s2[0]; var setBusy = s2[1];
  var s3 = useState('2026-01-01'); var from = s3[0]; var setFrom = s3[1];
  var s4 = useState(new Date().toISOString().substring(0, 10)); var to = s4[0]; var setTo = s4[1];
  var s5 = useState('all'); var fAcct = s5[0]; var setFAcct = s5[1];
  var s6 = useState('all'); var fDir = s6[0]; var setFDir = s6[1];
  var s7 = useState('all'); var fCat = s7[0]; var setFCat = s7[1]; // all/uncategorized/categorized/transfers/matched
  var s8 = useState(''); var q = s8[0]; var setQ = s8[1];
  var searchMode = useState(false); var wholeWords = searchMode[0]; var setWholeWords = searchMode[1];
  var s9 = useState('date'); var sortBy = s9[0]; var setSortBy = s9[1];
  var s10 = useState(true); var sortDesc = s10[0]; var setSortDesc = s10[1];
  var s11 = useState({}); var sel = s11[0]; var setSel = s11[1];
  var s12 = useState(''); var bulkCat = s12[0]; var setBulkCat = s12[1];
  var s13 = useState([]); var cats = s13[0]; var setCats = s13[1];
  var s14 = useState(null); var mPanel = s14[0]; var setMPanel = s14[1]; // v55.83-PW inline matching {txn, candidates}
  var s15 = useState({}); var mAmt = s15[0]; var setMAmt = s15[1];       // per-candidate apply amount
  var s16 = useState({}); var expanded = s16[0]; var setExpanded = s16[1]; // v55.83-PZ — click a description to see ALL of it
  var s17 = useState(null); var tPanel = s17[0]; var setTPanel = s17[1];   // v55.83-PZ (Max 11:24) — transfer pairing {txn, candidates}
  var s18 = useState(null); var rtmPanel = s18[0]; var setRtmPanel = s18[1]; // v55.83-QB (Max 11:38) — RTM third-party payment {txn, bills, amt}
  var s19 = useState(''); var mQ = s19[0]; var setMQ = s19[1];               // v55.83-QF (Max 12:08) — search inside the match popup
  var s20 = useState(''); var mErr = s20[0]; var setMErr = s20[1];           // v55.83-QM (Max 15:08 "it wont apply") — the REASON shows IN the popup, impossible to miss
  var s21 = useState(null); var dupPanel = s21[0]; var setDupPanel = s21[1];
  var sWire = useState(null); var wireView = sWire[0]; var setWireView = sWire[1];
  var sRowBusy = useState({}); var rowBusy = sRowBusy[0]; var setRowBusy = sRowBusy[1]; // v55.83-RN — only the row being saved waits
  // (s21: v55.83-QM duplicates panel {groups}; sWire: v55.83-RM click a wire line → its bills, approvals, history)

  // v55.83-RN (Max, Nov 9 20:18: "I tried selecting a category ... and nothing updated") — every call answers: a timeout or
  // non-JSON reply becomes a message on screen instead of a silent nothing
  // v55.83-WP (Max, 21 Nov: "need to be able to undo a category selection") — the last pick's undo point, and the undo itself
  var sXL = useState(null); var leftList = sXL[0]; var setLeftList = sXL[1]; // v55.83-XU — lines left by Remove category
  var sUndo = useState(null); var undoPt = sUndo[0]; var setUndoPt = sUndo[1]; var sUndoB = useState(false); var undoBusy = sUndoB[0]; var setUndoBusy = sUndoB[1];
  function undoPick() { if (!undoPt || undoBusy) { return; } setUndoBusy(true); api('undo_category_pick', { undo_id: undoPt.id }).then(function (j) { if (j && j.ok) { toast.success(j.message || 'Undone.', { duration: 9000 }); setUndoPt(null); quietReload(); } else { toast.error((j && j.error) || 'Not undone.', { duration: 12000 }); if (keepUndoBar(j)) { if (undoChangedSomething(j)) { quietReload(); } } else { setUndoPt(null); } } }).finally(function () { setUndoBusy(false); }); }
  function api(action, payload) {
    return hubFetch('/api/accounting/expense-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: action, payload: payload || {}, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + ') — try again in a moment.' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  // the row changes ON SCREEN at once; the full list refreshes quietly behind it
  function patchRow(id, fields) {
    setData(function (d0) { if (!d0 || !d0.transactions) { return d0; } return Object.assign({}, d0, { transactions: d0.transactions.map(function (x) { return x.id === id ? Object.assign({}, x, fields) : x; }) }); });
  }
  const pageFor=useTransactionPages([from,to,fAcct,fDir,fCat,q,wholeWords,sortBy,sortDesc]);
  const [draft,setDraft]=useState(null);
  const seq=React.useRef(0);
  const loadingTable=React.useRef(false);
  function loadAllDates() {
    if (busy || loadingTable.current || data?.date_filters_locked) return;
    const today = new Date().toISOString().substring(0, 10);
    setFrom('2000-01-01');
    setTo(today);
    load('2000-01-01', today);
  }
  function quietReload() {
    if (loadingTable.current) return;
    const token=++seq.current;
    api('all_transactions', { from:data?.from||from, to:data?.to||to, compact:true }).then(readRows).then(function (j) { if (token===seq.current && j && j.ok) { setData(j); } });
  }
  function load(fOv, tOv) {
    var fUse = typeof fOv === 'string' ? fOv : from; var tUse = typeof tOv === 'string' ? tOv : to; // v55.83-RC — "All dates" passes its own window
    setBusy(true);
    loadingTable.current=true;
    const token=++seq.current;
    Promise.all([api('all_transactions', { from: fUse, to: tUse,compact:true }).then(readRows), api('list')]).then(function (rs) {
      if(token!==seq.current)return;
      var j = rs[0];
      if (j && j.ok) { setData(j); setSel({}); } else { toast.error((j && j.error) || 'Could not load.'); }
      if (rs[1] && rs[1].ok) { setCats((rs[1].categories || []).filter(function (c) { return c.active !== false; })); }
    }).finally(function () { if(token===seq.current){loadingTable.current=false;setBusy(false);} });
  }
  // v55.83-AHI — the one picker: what the last change did (with Undo), and a quiet reload when a category changes anywhere (every 30 s)
  var sChg = useState(null); var lastChange = sChg[0]; var setLastChange = sChg[1];
  var [decideOpen, setDecideOpen] = useState(false); // v55.83-AHI — the Hub ↔ tax record panel
  var [transfersOpen, setTransfersOpen] = useState(false); // v55.83-AHL — the Transfers check
  var catHub = hubCategoryApi('ktc');
  function pulseReload() { quietReload(); api('list').then(function (jl) { if (jl && jl.ok) { setCats((jl.categories || []).filter(function (c) { return c.active !== false; })); } }); }
  useCategoryPulse(catHub.pulse, pulseReload, canUse && !busy);
  function undoChange(changeId) {
    return catHub.undo(changeId).then(function (j) {
      if (j && j.ok) { toast.success(j.message || 'Undone.', { duration: 9000 }); setLastChange(null); notifyKtcExpensesChanged(); quietReload(); }
      else { toast.error((j && j.error) || 'Not undone.', { duration: 12000 }); }
    });
  }
  useEffect(function () { if (canUse) { load(); } }, []); // eslint-disable-line

  if (!canUse) {
    return <div className="rounded-xl p-4 text-sm" style={{ background: '#ffffff', border: '1px solid #e2e8f0', color: '#334155' }}>
      All Transactions needs the <b>Bank: Categorize Transactions</b> permission — ask an admin in Settings → 🏦 Banking & Accounting Access.</div>;
  }

  var txns = (data && data.transactions) || [];
  var accounts = [];
  txns.forEach(function (t) { if (accounts.indexOf(t.account) < 0) { accounts.push(t.account); } });
  var loadedAccounts = new Set(accounts);
  ((data && data.connected_accounts) || []).forEach(function (a) { if (!loadedAccounts.has(a)) accounts.push(a); });
  accounts.sort();
  var labelOf = {}; cats.forEach(function (c) { labelOf[c.key] = c.label; });

  var rows = txns.filter(function (t) {
    if (fAcct !== 'all' && t.account !== fAcct) { return false; }
    if (fDir !== 'all' && t.direction !== fDir) { return false; }
    if (fCat === 'uncategorized' && !needsPlacing(t)) { return false; } // v55.83-AHR — also money parked as uncategorized / only partly placed
    if (fCat === 'categorized' && !t.classification) { return false; }
    if (fCat === 'transfers' && !(t.transfer || t.classification === 'transfer')) { return false; }
    if (fCat === 'matched' && !t.matched) { return false; }
    if (fCat === 'advances' && !t.advance) { return false; } // v55.83-QF
    if (!matchesTransaction(t, q, wholeWords, labelOf)) { return false; }
    return true;
  });
  rows = rows.slice().sort(function (a, b) {
    var va = sortBy === 'amount' ? a.amount : sortBy === 'account' ? a.account : sortBy === 'who' ? a.who : a.date;
    var vb = sortBy === 'amount' ? b.amount : sortBy === 'account' ? b.account : sortBy === 'who' ? b.who : b.date;
    if (va < vb) { return sortDesc ? 1 : -1; }
    if (va > vb) { return sortDesc ? -1 : 1; }
    return 0;
  });
  const pages=pageFor(rows.length);
  var selIds = Object.keys(sel).filter(function (k) { return sel[k]; });
  var sumSel = 0; rows.forEach(function (t) { if (sel[t.id] && t.pending !== true) { sumSel += t.direction === 'out' ? -t.amount : t.amount; } }); // v55.83-XT

  function th(key, label, right) {
    return <th className={'py-1.5 pr-2 font-semibold cursor-pointer select-none ' + (right ? 'text-right' : 'text-left')}
      onClick={function () { if (sortBy === key) { setSortDesc(!sortDesc); } else { setSortBy(key); setSortDesc(true); } }}>
      {label}{sortBy === key ? (sortDesc ? ' ↓' : ' ↑') : ''}</th>;
  }
  function toggleAll() {
    var pickable = rows.filter(function (t) { return t.pending !== true; }); // v55.83-XT — a pending line is never selected for a category
    var all = {}; var every = pickable.length > 0 && pickable.every(function (t) { return sel[t.id]; });
    if (!every) { pickable.forEach(function (t) { all[t.id] = true; }); }
    setSel(all);
  }
  function applyBulk(pickKey) {
    var bulkCat = pickKey || ''; setBulkCat(bulkCat);
    if (!bulkCat || selIds.length === 0) { return; }
    setBusy(true);
    api('bulk_classify', { ids: selIds, classification: bulkCat, learn:false }).then(function (j) {
      if (j && j.ok) {
        if (j.updated > 0) {
          notifyKtcExpensesChanged();
          const line=txns.find(t=>t.id===selIds[0]);
          if(line && selIds.length===1 && bulkCat!=='transfer')setDraft({line,category:bulkCat,saved:true});
        }
        setLastChange({ change_id: j.change_id || null, message: changeWords({ updated: j.updated, learned: j.rules_learned, look_alikes: j.look_alikes_updated, wave: j.wave }) }); // v55.83-AHI
        if (bulkCat === 'transfer') { var apN = (j.auto_paired && j.auto_paired.paired) ? j.auto_paired.paired.length : 0; toast.success('Marked ' + j.updated + ' as TRANSFERS — they never count as income or spending in any report.' + (apN ? ' ' + apN + ' paired with their other side by themselves.' : '') + ' The rest: click ↔ on a row, or open ↔ Transfers check.'); } // v55.83-AHL
        else { toast.success('Category applied to ' + j.updated + ' transaction(s); ' + (j.rules_learned || 0) + ' rule(s) learned' + (j.look_alikes_updated ? '; ' + j.look_alikes_updated + ' similar transaction(s) updated too' : '') + (j.wave_updated ? '; Wave category set on ' + j.wave_updated + ' (queued to sync)' : '; no compatible Wave account — Wave left empty') + '.'); }
        if (j.look_alikes_error) { toast.error('Look-alike lines NOT updated: ' + j.look_alikes_error, { duration: 9000 }); } // v55.83-TZ (Codex 19:55): a refused spread is said on every screen
        load();
      }
      else { toast.error((j && j.error) || 'Bulk update failed.'); }
    }).finally(function () { setBusy(false); });
  }
  // v55.83-XU (Max 22 Nov: "i need to be able to uncATEORIZE A SELCTION AFTER I CATEGORIZE IT.") — asks first, with the count
  function removeCategory() {
    if (selIds.length === 0) { return; }
    if (!window.confirm('Take the category off ' + selIds.length + ' line(s)?\n\nThey go back to Uncategorized and rules will not fill them again. Lines already in the ClickBooks ledger, sent to Wave, in a closed month, matched to an invoice or bill, paired as a transfer or verified are LEFT as they are and listed.')) { return; }
    setBusy(true);
    api('clear_category', { ids: selIds, confirm: true }).then(function (j) {
      if (j && j.ok) {
        notifyKtcExpensesChanged();
        var left = (j.refused || []).length;
        if (left) { toast.error(j.message, { duration: 9000 }); setLeftList(j.refused); } else { toast.success(j.message); setLeftList(null); }
        load();
      } else { toast.error((j && j.error) || 'Nothing was changed.'); }
    }).finally(function () { setBusy(false); });
  }
  // (Codex 18:08) the lines that were LEFT stay listed (date, payee, amount, reason) until closed; a restricted line is counted only
  function leftPanel() {
    if (!leftList || !leftList.length) { return null; }
    var seenL = leftList.filter(function (x) { return !x.restricted; }); var restL = leftList.length - seenL.length;
    return <div className="mb-2 rounded-lg p-2 text-[11px]" style={{ background: '#fffbeb', border: '1px solid #f59e0b', color: '#78350f' }}>
      <div className="flex items-center gap-2 mb-1"><b>{leftList.length} line(s) kept their category</b><button onClick={function () { setLeftList(null); }} className="ml-auto px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#ffffff', border: '1px solid #f59e0b', color: '#78350f' }}>close</button></div>
      {seenL.map(function (x) { return <div key={x.id} className="flex gap-2"><span className="tabular-nums">{x.date}</span><span className="font-semibold">{x.who}</span><span className="tabular-nums">${fmt(x.amount)}</span><span>— {x.why}</span></div>; })}
      {restL > 0 && <div>{restL} line(s) you may not change were left as they are.</div>}
    </div>;
  }
  // v55.83-QF (Max 12:08): search ANY invoice/bill from inside the popup
  // (q goes server-side over ALL open rows), apply to SEVERAL for the same
  // deposit, leave the rest for later. keepOpen=true refreshes the popup
  // in place after each apply instead of closing it.
  function openMatch(t, q, keepOpen) {
    var isBill = t.direction === 'out'; // v55.83-PW (Max 11:02): spending matches to BILLS the same way
    setBusy(true);
    if (!keepOpen) { setMQ(q || ''); }
    hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: isBill ? 'bill_match_candidates' : 'deposit_match_candidates', bank_transaction_id: t.id, q: q || '', user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.ok) {
          var remQ = (j.txn.remaining != null) ? j.txn.remaining : j.txn.amount_abs;
          var d2 = {};
          (j.candidates || []).forEach(function (c2) { if (c2.validated === false) { return; } d2[c2.id || c2.bill_id] = String(Math.min(c2.open, remQ)); });
          setMAmt(d2); setMPanel({ kind: isBill ? 'bill' : 'invoice', txn: j.txn, candidates: j.candidates || [], src: t });
        } else { toast.error((j && j.error) || 'Could not load match candidates.'); }
      }).finally(function () { setBusy(false); });
  }
  function doBillMatch(cand) {
    if (cand.validated === false) { toast.error(NOT_VALIDATED_LABEL + ' — only validated bills can be paid (Max, 10 Dec). Nothing was recorded.'); return; } // AFX
    var amt = Number(mAmt[cand.bill_id]);
    if (!(amt > 0)) { toast.error('Enter the amount to apply.'); return; }
    setBusy(true);
    // record_payment: overpay + over-allocation + settled-out guards live server-side.
    hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'record_payment', bill_id: cand.bill_id, amount: amt, paid_date: mPanel.txn.posted_date || mPanel.txn.date, bank_transaction_id: mPanel.txn.id, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); }).then(function (j) {
        if (j && (j.ok || !j.error)) { setMErr(''); toast.success('Bill ' + cand.ref + ' paid $' + fmt(amt) + ' ✓ — popup stays open: match more or ✕ when done (the rest can wait).'); openMatch(mPanel.src, mQ, true); load(); }
        else { setMErr(j.error || 'Could not record the bill payment.'); toast.error(j.error || 'Could not record the bill payment.'); }
      }).finally(function () { setBusy(false); });
  }
  function doMatch(cand) {
    var amt = Number(mAmt[cand.id]);
    if (!(amt > 0)) { toast.error('Enter the amount to apply.'); return; }
    setBusy(true);
    // The write goes through bank-write match_invoice — the SAME guarded path
    // as Bank Review (silo guard, over-apply guard, money conservation).
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'match_invoice', txn: mPanel.txn, invoice: cand.invoice, amount: amt, user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && (j.ok || j.success)) { setMErr(''); toast.success('Matched $' + fmt(amt) + ' to ' + cand.ref + ' ✓ (flows to Wave + ClickBooks) — match more or ✕ when done; whatever is left shows as ◐ PARTIAL.'); openMatch(mPanel.src, mQ, true); load(); }
      else { setMErr((j && j.error) || 'Match failed — no reason given by the server.'); toast.error((j && j.error) || 'Match failed.'); }
    }).catch(function (eM2) { setMErr('Could not reach the matching service: ' + ((eM2 && eM2.message) || 'network error') + ' — try again; nothing was saved.'); })
      .finally(function () { setBusy(false); });
  }
  // v55.83-PZ (Max, Nov 7 11:24): "when matching or categorization we can
  // select transfer and that clickbooks will give options to other transfers
  // that match from other accounts and will not count as income etc in tax
  // reporting or pnl". Same engine as the 🏷 tab: transfer_candidates finds
  // the opposite leg (same cents, other account, ±7 days); pair_transfer
  // writes ONE group — and anything classified 'transfer' (paired or not) is
  // already excluded from income, spending, tax reports and the P&L.
  function openTransfer(t, manual, q) {
    setBusy(true);
    api('transfer_candidates', { bank_transaction_id: t.id, manual: manual === true, q: q || '' }).then(function (j) {
      if (j && j.ok) { setTPanel({ txn: j.txn, candidates: j.candidates || [], manual: manual === true, q: q || '', src: t }); }
      else { toast.error((j && j.error) || 'Could not look for the other leg.'); }
    }).finally(function () { setBusy(false); });
  }
  function doPair(a2, b2) {
    setBusy(true);
    api('pair_transfer', { a: a2, b: b2 }).then(function (j) {
      if (j && j.ok) { toast.success('Paired ↔ both legs are ONE transfer — never income, never spending; excluded from tax reports and the P&L.'); setTPanel(null); load(); }
      else { toast.error((j && j.error) || 'Could not pair.'); }
    }).finally(function () { setBusy(false); });
  }
  // v55.83-QA (Max, Nov 7 11:32 screenshot): "we need to be able to enter
  // categories ... from here" — the Category column is now a dropdown on
  // every row. One pick = the SAME engine as bulk: whitelisted category,
  // rule learned, Wave ride-along; picking Transfer offers the other leg.
  function setCatOne(t, key) {
    if (!key) { return; }
    // v55.83-QM (Max 13:27): "able to add categories on the fly from the drop down"
    if (key === '__new__') {
      var nm = window.prompt('New category name (it is created as an EXPENSE type — change the type later in 🏷 Categories & Rules):');
      if (!nm || !nm.trim()) { return; }
      setBusy(true);
      api('save_category', { label: nm.trim(), kind: 'expense' }).then(function (jc) {
        var newKey = jc && (jc.key || (jc.category && jc.category.key));
        if (jc && jc.ok && newKey) { load(); setBusy(false); setCatOne(t, newKey); }
        else if (jc && jc.ok) { load(); toast.success('Category created — pick it from the dropdown.'); }
        else { toast.error((jc && jc.error) || 'Could not create the category.'); }
      }).finally(function () { setBusy(false); });
      return;
    }
    var before = t.classification || null;
    patchRow(t.id, { classification: key, _saving: true }); // v55.83-RN — show the pick immediately
    setRowBusy(function (m) { var n = Object.assign({}, m); n[t.id] = true; return n; });
    api('bulk_classify', { ids: [t.id], classification: key, single_pick: true, learn:false }).then(function (j) { // QZ2: one person-picked row is finished like Bank Review (reviewed when fully accounted for)
      if (j && j.ok && !(j.updated > 0)) { j = { ok: false, error: 'Nothing was saved — this transaction was not found (it may have been merged or removed). Reload the page.' }; }
      if (j && j.ok) {
        setUndoPt(j.undo_id ? { id: j.undo_id, who: t.merchant_name || t.name, label: key, hours: j.undo_hours, ready: j.undo_ready !== false } : null);
        if (j.wave && j.wave.moved) { toast.success('The tax record (KTC’s Wave record) moved with it.'); } // v55.83-AHI
        patchRow(t.id, { classification: key, _saving: false, _saved: true });
        if(key!=='transfer')setDraft({line:t,category:key,saved:true});
        notifyKtcExpensesChanged(t.posted_date || t.date);
        if (key === 'transfer') { // v55.83-AHL — paired by itself when exactly one line can be the other side; otherwise: which account?
          if (pairedBy(j, t.id)) { toast.success('Marked as a TRANSFER and paired with its other side by itself (same amount, the other way, within 3 days, another account).'); }
          else { toast.success('Marked as a TRANSFER — never income, never spending. Which account did the money ' + (t.direction === 'out' ? 'go to' : 'come from') + '?'); openTransfer(t); }
        }
        else { toast.success('Category saved' + ((j.rules_learned || 0) > 0 ? ' · rule learned for next time' : '') + (j.look_alikes_updated ? ' · ' + j.look_alikes_updated + ' similar transaction(s) updated too' : '') + (j.look_alikes_left_people ? ' · ' + j.look_alikes_left_people + ' set by hand left as they are' : '') + (j.wave_updated ? ' · Wave category set (queued to sync)' : ' · no compatible Wave account — Wave left empty') + ((j.reviewed || 0) > 0 ? ' · marked reviewed → reaches the ClickBooks ledger within 15 min' : '') + '.'); }
        if (j.look_alikes_error) { toast.error('Look-alike lines NOT updated: ' + j.look_alikes_error, { duration: 9000 }); } // v55.83-TZ (Codex 19:55): a refused spread is said on every screen
        quietReload();
      } else { patchRow(t.id, { classification: before, _saving: false }); toast.error((j && j.error) || 'Could not save the category.'); }
    }).finally(function () { setRowBusy(function (m) { var n = Object.assign({}, m); delete n[t.id]; return n; }); });
  }
  // v55.83-QA (Max 11:32): "...and also attach it to a bill from here" — even
  // when the bill was never entered: ➕ creates the bill FROM the transaction
  // (vendor, date, amount — vendor's remembered category fills in server-side)
  // and immediately records this transaction as its payment. Two guarded
  // writes, same paths as the Bills tab (save_bill + record_payment).
  function createBillFromTxn() {
    var t = mPanel.txn;
    var vend = String(t.merchant_name || t.name || '').trim();
    if (!vend) { toast.error('This transaction has no merchant name — add the bill in the Bills tab instead.'); return; }
    setBusy(true);
    hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save_bill', user_id: userProfile && userProfile.id,
        bill: { vendor_name: vend, bill_date: t.posted_date || t.date, total_amount: t.amount_abs,
          bill_number: 'BANK-' + String(t.posted_date || t.date || '').replace(/-/g, '') + '-' + String(t.id || '').replace(/-/g, '').substring(0, 6).toUpperCase(), // v55.83-RN — RL made the bill # required; a bill made from a bank line is numbered from it
          category: t.classification || '', notes: 'Created from bank transaction dated ' + (t.posted_date || t.date) + ' in All Transactions.' } }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.id) { throw new Error((j && j.error) || 'Could not create the bill.'); }
        // v55.83-AFX — Max 10 Dec 2026 ("Yes, block it"): a new bill starts NOT validated and only validated bills are paid from a
        // bank line, so this saves the bill only. The bank line stays free until the bill is validated and paid from Bills → Pay.
        toast.success('Bill created for ' + vend + ' ($' + fmt(t.amount_abs) + '). It is NOT marked paid yet: only validated bills can be paid (Max, 10 Dec). Validate it in 🧾 Bills, then press Pay there and pick this bank line.', { duration: 9000 });
        setMPanel(null); load();
      })
      .catch(function (e) { toast.error((e && e.message) || 'Could not create the bill.'); })
      .finally(function () { setBusy(false); });
  }
  // v55.83-QB (Max, Nov 7 11:38): "when we select RTM for a transfer...
  // it asks for what bills it's paid. Then we can select those bills and
  // match those bills to that payment." The per-bill MONEY writes reuse
  // record_payment (method 'rtm') — same guards as every bill payment —
  // and rtm_flag only stamps the transaction. Tax reports keep ONE
  // professional-fee line; the Stats radio shows the real categories.
  function billsApi(payload) {
    return hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id }, payload)) })
      .then(function (r) { return r.json(); });
  }
  // v55.83-QF (Max 12:14): advance = money out before the bills exist.
  function flagAdvance(t, clear) {
    setBusy(true);
    billsApi({ action: 'advance_flag', bank_transaction_id: t.id, clear: clear === true }).then(function (j) {
      if (j && j.ok) {
        toast.success(clear ? '⏳ Advance flag cleared.' : '⏳ Flagged as an ADVANCE — find it any time under the ⏳ Advances filter and attach the real bills with 🔗 when they arrive.');
        setMPanel(null); load();
      } else { toast.error((j && j.error) || 'Could not flag the advance.'); }
    }).finally(function () { setBusy(false); });
  }
  // v55.83-QM (Max 13:30/15:08): "need to be able to unmatch after matching...
  // To change from original matching." Goes through bank-write 'unmatch' —
  // payments voided (never hard-deleted), invoice balances restored, the
  // deposit reopened. Wave-pushed payments ask once, then reverse here and
  // name what to delete inside Wave.
  // v55.83-QQ (Max 16:08: "all remaining amounts should automatically move
  // to uncategorized") — ✓ done parks the remainder as an UNAPPLIED
  // (uncategorized) deposit through the same guarded bank-write path, so
  // every dollar is placed and the row never lingers as ◐ partial.
  function finishMatch() {
    var t = mPanel.src || mPanel.txn;
    var rem = mPanel.txn.remaining != null ? mPanel.txn.remaining : 0;
    if (mPanel.kind !== 'invoice' || !(rem > 0.005) || !(Number(mPanel.txn.applied) > 0.005)) { setMPanel(null); return; }
    setBusy(true);
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'create_unapplied', txn: { id: t.id }, amount: rem, notes: 'Parked automatically from the match popup — place it later from Bank Review.', user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) { toast.success('✓ $' + fmt(rem) + ' parked as UNCATEGORIZED — every dollar of this deposit is placed; move it later from Bank Review.'); }
      else { toast.error((j && j.error) || 'Could not park the remainder — it stays as ◐ partial.'); }
      setMPanel(null); load();
    }).catch(function (eP9) { toast.error((eP9 && eP9.message) || 'Could not park the remainder.'); setMPanel(null); })
      .finally(function () { setBusy(false); });
  }
  function doUnmatch(t, force) {
    if (!force && !window.confirm('Unmatch this transaction?\n\nAll its matches are REVERSED (voided + logged, never deleted), invoice balances are restored, and it can be re-matched or split differently afterwards.')) { return; }
    setBusy(true);
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: force ? 'force_unmatch_wave' : 'unmatch', bank_transaction_id: t.id, user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) { setMErr(''); if (j.warning) { toast.error(j.warning + ' Refresh; if it stays, screenshot for Claude.'); } else { toast.success('Unmatched ✓ — balances restored; match it again or split it however you need.'); } setMPanel(null); load(); }
      else if (j && j.wave_pushed) {
        if (window.confirm('This payment was already pushed to Wave.\n\nUnmatch anyway? The hub reverses it here and shows the exact payment(s) you must then delete inside Wave.')) { doUnmatch(t, true); }
      } else { setMErr((j && j.error) || 'Unmatch failed.'); toast.error((j && j.error) || 'Unmatch failed.'); }
    }).catch(function (eU2) { toast.error((eU2 && eU2.message) || 'Unmatch failed.'); })
      .finally(function () { setBusy(false); });
  }
  // v55.83-QY (Max, Nov 8 11:45–11:50): the same flow for EVERY paid-through
  // company — RTM Capital (outside service; unlinked rest = its fee) and
  // NextTrade Industries (related company; KTC sends money as needed, so an
  // unlinked rest = an ADVANCE awaiting its costs, never a fee).
  var PT_KIND = { 'rtm capital': 'service_provider', 'nexttrade industries': 'affiliate' };
  function openRtm(t, payer) {
    var p0 = payer || t.third_party || 'RTM Capital';
    setBusy(true);
    billsApi({ action: 'rtm_open_bills', payer: p0 }).then(function (j) {
      if (j && j.ok) { setRtmPanel({ txn: t, bills: j.bills || [], amt: {}, payer: p0, kind: PT_KIND[String(p0).toLowerCase()] || 'service_provider' }); }
      else { toast.error((j && j.error) || 'Could not load the bills ' + p0 + ' pays.'); }
    }).finally(function () { setBusy(false); });
  }
  function saveRtm() {
    var t = rtmPanel.txn;
    var picks = [];
    (rtmPanel.bills || []).forEach(function (b) { var a = Number(rtmPanel.amt[b.id]); if (a > 0) { picks.push({ bill: b, amount: Math.round(a * 100) / 100 }); } }); var nvR = picks.filter(function (p) { return p.bill.validated === false; }); if (nvR.length) { toast.error(nvR.map(function (p) { return p.bill.vendor_name + (p.bill.bill_number ? ' · ' + p.bill.bill_number : ''); }).join(', ') + ': not validated. Only validated bills can be paid (Max, 10 Dec); validate in 🧾 Bills first. Nothing was saved.'); return; } // AFX
    var sum = 0; picks.forEach(function (p) { sum += p.amount; });
    if (sum > t.amount + 0.005) { toast.error('Selected bills ($' + fmt(sum) + ') exceed this payment ($' + fmt(t.amount) + ') — RTM cannot cover more than you sent.'); return; }
    setBusy(true);
    var chain = Promise.resolve({ okAll: true, done: 0 });
    picks.forEach(function (p) {
      chain = chain.then(function (acc) {
        if (!acc.okAll) { return acc; }
        return billsApi({ action: 'record_payment', bill_id: p.bill.id, amount: p.amount, paid_date: t.date, bank_transaction_id: t.id, method: 'rtm' })
          .then(function (j) {
            if (j && (j.ok || !j.error)) { return { okAll: true, done: acc.done + 1 }; }
            toast.error('Stopped at ' + (p.bill.vendor_name || 'a bill') + ': ' + (j.error || 'failed') + '. ' + acc.done + ' bill(s) before it ARE covered and stay covered.');
            return { okAll: false, done: acc.done };
          });
      });
    });
    chain.then(function (acc) {
      return billsApi({ action: 'rtm_flag', bank_transaction_id: t.id, payer: rtmPanel.payer }).then(function (jf) {
        if (jf && jf.ok) {
          if (acc.okAll) { toast.success('🏢 ' + rtmPanel.payer + ' payment saved — ' + acc.done + ' bill(s) covered ($' + fmt(Math.min(sum, t.amount)) + '). Tax reports keep ONE line; flip that company\'s switch in 📈 Stats to see the real categories.'); }
        } else { toast.error((jf && jf.error) || 'Could not flag the payment.'); }
        setRtmPanel(null); load();
      });
    }).finally(function () { setBusy(false); });
  }
  // v55.83-QM (Max 13:33 + 15:03: "there are duplicates .. help and why are
  // they showing"): relink copies — the SAME real transaction stored once
  // under the old bank link and once under the new one. The scan groups
  // identical lines (account label + date + amount + direction + text),
  // KEEPS the copy carrying work (match/category/verified, else the first)
  // and sends the extras to bank-write mark_review_duplicates — the server
  // re-verifies high confidence and refuses protected rows. Marked
  // duplicates vanish from every list and every total (never deleted).
  function scanDuplicates() {
    var groups = {}; var found = [];
    rows.forEach(function (t0) {
      if (t0.pending) { return; }
      var k0 = String(t0.account) + '|' + String(t0.date) + '|' + Number(t0.amount).toFixed(2) + '|' + t0.direction + '|' + String(t0.who || '').toLowerCase().replace(/\s+/g, ' ').trim().substring(0, 80);
      if (!groups[k0]) { groups[k0] = []; }
      groups[k0].push(t0);
    });
    Object.keys(groups).forEach(function (k1) {
      var g1 = groups[k1];
      if (g1.length < 2) { return; }
      var keep = g1[0];
      g1.forEach(function (t1) { if ((t1.matched || t1.verified || t1.classification) && !(keep.matched || keep.verified || keep.classification)) { keep = t1; } });
      found.push({ keep: keep, extras: g1.filter(function (t2) { return t2.id !== keep.id; }) });
    });
    if (!found.length) { toast.success('No identical copies found in the loaded rows — nothing to clean.'); return; }
    setDupPanel({ groups: found });
  }
  function hideDuplicates() {
    var ids = [];
    (dupPanel.groups || []).forEach(function (g2) { g2.extras.forEach(function (t3) { ids.push(t3.id); }); });
    if (!ids.length) { return; }
    setBusy(true);
    bankSessionHeaders(supabase, true).then(function (h) {
      return fetch('/api/accounting/bank-write', { method: 'POST', headers: h,
        body: JSON.stringify({ action: 'mark_review_duplicates', duplicate_transaction_ids: ids, user_id: userProfile && userProfile.id }) });
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok) {
        toast.success('🧹 ' + (j.marked || 0) + ' duplicate copy(ies) hidden from every list and total' + ((j.skipped || 0) > 0 ? ' · ' + j.skipped + ' skipped (has accounting activity or did not verify as a safe copy — handle those by hand)' : '') + '. Nothing was deleted — they are marked DUPLICATE and recoverable.');
        setDupPanel(null); load();
      } else { toast.error((j && j.error) || 'Could not mark the duplicates.'); }
    }).catch(function (eD3) { toast.error((eD3 && eD3.message) || 'Could not mark the duplicates.'); })
      .finally(function () { setBusy(false); });
  }
  function csv() {
    var lines = ['date,account,description,direction,amount,category,verified,matched,transfer'];
    rows.forEach(function (t) {
      lines.push([t.date, '"' + String(t.account).replace(/"/g, '""') + '"', '"' + String(t.who).replace(/"/g, '""') + '"',
        t.direction, t.amount.toFixed(2), t.classification || '', t.verified ? 'yes' : '', t.matched ? 'yes' : '', t.transfer ? 'yes' : ''].join(','));
    });
    var blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'all-transactions-' + from + '_to_' + to + '.csv'; a.click();
  }

  return <div className="flex flex-col gap-2">
    <UndoPickBar point={undoPt} busy={undoBusy} onUndo={undoPick} onClose={function () { setUndoPt(null); }} />
    {canAddTx && !addF && <div className="flex justify-end"><button type="button" onClick={openAdd} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }} title="Add one bank transaction by hand (when the bank or a statement does not have it)">➕ Add transaction</button></div>}
    {canAddTx && addF && <div className="rounded-xl p-3 grid gap-2" style={{ background: '#f0fdf4', border: '1px solid #86efac', color: '#14532d' }}>
      <div className="flex items-center gap-2"><b className="text-[13px]">➕ Add a transaction by hand</b><div className="flex-1" /><button type="button" onClick={function () { setAddF(null); }} className="text-[12px] underline">cancel</button></div>
      <div className="flex flex-wrap gap-2 items-center text-[12px]">
        <select value={addF.plaid_account_id} onChange={function (e) { setAddF(Object.assign({}, addF, { plaid_account_id: e.target.value, dup: null })); }} className="px-2 py-1 rounded border nt-light" style={{ background: '#ffffff', color: '#0f172a', minWidth: 220 }}><option value="">— account —</option>{addAccts.map(function (a) { return <option key={a.plaid_account_id} value={a.plaid_account_id}>{a.label}</option>; })}</select>
        <input type="date" value={addF.date} onChange={function (e) { setAddF(Object.assign({}, addF, { date: e.target.value, dup: null })); }} className="px-2 py-1 rounded border nt-light" style={{ background: '#ffffff', color: '#0f172a' }} />
        <select value={addF.direction} onChange={function (e) { setAddF(Object.assign({}, addF, { direction: e.target.value, dup: null })); }} className="px-2 py-1 rounded border nt-light" style={{ background: '#ffffff', color: '#0f172a' }}><option value="out">Money OUT</option><option value="in">Money IN</option></select>
        <span>$</span><input value={addF.amount} onChange={function (e) { setAddF(Object.assign({}, addF, { amount: e.target.value, dup: null })); }} placeholder="amount" className="px-2 py-1 rounded border nt-light" style={{ background: '#ffffff', color: '#0f172a', width: 110 }} />
        <input value={addF.description} onChange={function (e) { setAddF(Object.assign({}, addF, { description: e.target.value, dup: null })); }} placeholder="description — who paid / who was paid, what for" className="px-2 py-1 rounded border nt-light" style={{ background: '#ffffff', color: '#0f172a', flex: '1 1 260px' }} />
        <input value={addF.check_number} onChange={function (e) { setAddF(Object.assign({}, addF, { check_number: e.target.value })); }} placeholder="check # (optional)" className="px-2 py-1 rounded border nt-light" style={{ background: '#ffffff', color: '#0f172a', width: 120 }} />
        <button type="button" disabled={busy} onClick={function () { saveAdd(false); }} className="px-3 py-1 rounded-lg font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>Add</button>
      </div>
      {addF.dup && <div className="text-[12px] font-bold" style={{ color: '#9a3412' }}>{'⚠ ' + addF.dup} <button type="button" disabled={busy} onClick={function () { saveAdd(true); }} className="ml-2 px-2 py-0.5 rounded font-extrabold" style={{ background: '#9a3412', color: '#ffffff' }}>Yes — it is a different transaction, add it</button></div>}
      {addF.changed && <div className="text-[12px] font-bold" style={{ color: '#991b1b' }}>{'⛔ ' + addF.changed} <button type="button" disabled={busy} onClick={function () { setAddF(Object.assign({}, addF, { changed: null, request_id: 'tx-' + Date.now().toString(36) + Math.random().toString(36).substring(2, 10) })); }} className="ml-2 px-2 py-0.5 rounded font-extrabold" style={{ background: '#991b1b', color: '#ffffff' }}>Make it a new line (then press Add)</button></div>}
      <div className="text-[11px]" style={{ color: '#166534' }}>It is saved like a bank line (marked “entered by hand” with your name), then categorize or match it in the list as usual. If the bank later sends it with the SAME date, amount and in/out on this account, the bank’s copy is skipped. If its date differs by a few days, both stay and Check for duplicates lists the pair for you to decide — nothing is removed on its own.</div>
    </div>}
    {wireView && <WireQuickView wire={wireView} userProfile={userProfile} onClose={function () { setWireView(null); }} />}
    <DuplicateCheckPanel userProfile={userProfile} toast={toast} onChanged={function () { load(); }} />
    <div className="rounded-xl p-3" style={{ background: '#ffffff', border: '1px solid #e2e8f0' }}>
      <div className="flex gap-2 items-center flex-wrap mb-2">
        <div className="text-sm font-extrabold" style={{ color: '#0f172a' }}>📑 All Transactions — every connected account</div>
        <div className="flex-1" />
        {data?.from && <strong className="text-xs" style={{color:'#475569'}}>Loaded {data.from==='2000-01-01'?'all history':data.from} through {data.to}</strong>}
        <input type="date" value={from} onChange={function (e) { setFrom(e.target.value); }} className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }} />
        <span className="text-[10px]" style={{ color: '#64748b' }}>→</span>
        <input type="date" value={to} onChange={function (e) { setTo(e.target.value); }} className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }} />
        <button onClick={load} disabled={busy} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>Load</button>
        {!data?.date_filters_locked && !data?.outside_dates?.length && <button type="button" onClick={loadAllDates} disabled={busy} title="Include older statement imports" className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#e0e7ff', color: '#312e81', opacity: busy ? 0.5 : 1 }}>All dates</button>}
        <button onClick={scanDuplicates} title="Find identical copies left by a bank reconnect (same account, date, amount, direction, text) — keep the one carrying work, hide the extras from every list and total. Nothing is deleted." className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#b45309', color: '#ffffff' }}>🧹 Find duplicates</button>
        <button onClick={csv} className="px-2 py-1 rounded-lg text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>⬇ CSV</button>
      </div>
      <div className="flex gap-1.5 items-center flex-wrap mb-2">
        <select value={fAcct} onChange={function (e) { setFAcct(e.target.value); }} className="px-1.5 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }}>
          <option value="all">All accounts ({accounts.length})</option>
          {accounts.map(function (a) { return <option key={a} value={a}>{a}{loadedAccounts.has(a) ? '' : ' · No entries in these dates'}</option>; })}
        </select>
        <select value={fDir} onChange={function (e) { setFDir(e.target.value); }} className="px-1.5 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff' }}>
          <option value="all">In + out</option><option value="in">Money in</option><option value="out">Money out</option>
        </select>
        {['all', 'uncategorized', 'categorized', 'transfers', 'matched', 'advances'].map(function (f) {
          var on = fCat === f;
          return <button key={f} onClick={function () { setFCat(f); }} className="px-2 py-1 rounded-lg text-[10px] font-extrabold"
            style={on ? { background: '#1e293b', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>
            {f === 'all' ? 'Everything' : f === 'uncategorized' ? '⚠ Uncategorized' : f === 'categorized' ? 'Categorized' : f === 'transfers' ? '↔ Transfers' : f === 'matched' ? '🔗 Matched' : '⏳ Advances'}</button>;
        })}
        <input value={q} onChange={function (e) { setQ(e.target.value); }} placeholder="Search transactions" aria-label="Search transactions"
          className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ color: '#0f172a', background: '#ffffff', width: 170 }} />
        <label className="inline-flex items-center gap-1 text-[10px] whitespace-nowrap" style={{ color: '#334155' }}>
          <input type="checkbox" checked={wholeWords} onChange={function (e) { setWholeWords(e.target.checked); }} /> Whole words
        </label>
        <span className="text-[10px] font-bold" style={{ color: '#64748b' }}>{rows.length} matching of {txns.length} loaded{data && data.capped ? ' · ⚠ 30,000-line cap — narrow the dates' : ''}</span>
      </div>
      {/* v55.83-AHR — what the Uncategorized list holds, in one line */}
      {fCat === 'uncategorized' && <div className="mb-2 rounded-lg p-2 text-[10px] font-bold" style={{ background: '#fff7ed', border: '1px solid #fdba74', color: '#7c2d12' }}>
        {rows.length} line(s) · ${fmt(rows.reduce(function (s9, t9) { return s9 + (t9.pending ? 0 : unplacedAmount(t9)); }, 0))} still needs a home: lines with no category yet, money parked as uncategorized, and lines only partly placed. A credit held for a customer is placed money, so it is not listed here (it shows as 💳 on its line).
      </div>}
      {data && data.bank_sync_warning && <div role="status" className="mb-2 p-2 border rounded-lg text-xs" style={{ background: '#fffbeb', borderColor: '#fcd34d', color: '#92400e' }}>{data.bank_sync_warning}</div>}
      {isSuperAdmin && <div className="mb-2"><PendingBankRepair onChanged={quietReload} /></div>}
      <OutsideDatesNotice key={data?.from + '/' + data?.to} accounts={data?.outside_dates}
        locked={data?.date_filters_locked} busy={busy} onAllDates={loadAllDates} />

      {/* bulk bar */}
      {leftPanel()}
      {/* v55.83-AHI — KTC up to 31 Oct 2026: the Hub's categories next to KTC's tax record; ties, the list to decide, the two-way link (super admin) */}
      {isSuperAdmin && <div className="mb-2"><button type="button" onClick={function () { setDecideOpen(!decideOpen); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold"
        style={{ background: decideOpen ? '#0f172a' : '#ffffff', color: decideOpen ? '#ffffff' : '#0f172a', border: '1px solid #0f172a' }}>⚖ Hub ↔ tax record (KTC up to 31 Oct 2026)</button></div>}
      {isSuperAdmin && decideOpen && <CategoryDecisions onChanged={pulseReload} api={hubDecisionsApi(catHub.call)} canChange={true} onClose={function () { setDecideOpen(false); }} />}
      <div className="mb-2"><button type="button" onClick={function () { setTransfersOpen(!transfersOpen); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold"
        style={{ background: transfersOpen ? '#0f172a' : '#ffffff', color: transfersOpen ? '#ffffff' : '#0f172a', border: '1px solid #0f172a' }}>↔ Transfers check — every transfer, both sides</button></div>
      {transfersOpen && <TransferCheckPanel companies={isSuperAdmin ? ['all', 'ktc', 'nextrade', 'rtm'] : ['ktc']} company={isSuperAdmin ? 'all' : 'ktc'} onClose={function () { setTransfersOpen(false); }} />}
      {/* v55.83-AHI — the one picker's bar (the same on every screen): tick lines → one category → Apply to selected; ✕ Remove category (v55.83-XU) */}
      <CategoryChangeBar change={lastChange} onUndo={undoChange} onClose={function () { setLastChange(null); }} />
      <CategoryBulkBar count={selIds.length} cats={cats} busy={busy} onApply={applyBulk} onRemove={removeCategory} onClear={function () { setSel({}); }}
        sum={selIds.length ? 'Σ ' + (sumSel < 0 ? '−$' : '+$') + fmt(Math.abs(sumSel)) : ''}
        note="Bulk updates the selected transactions. Choose Rule on a row to apply a rule to existing and future matches. 🔗 on any deposit matches it to an invoice right here — splits/unapplied live in Bank Review." />

      {draft && <TransactionRule company="ktc" draft={draft} onApplied={quietReload} close={()=>setDraft(null)} />}
      {pages.controls}
      <div ref={pages.box} className="overflow-x-auto" style={{ maxHeight: 520, overflowY: 'auto' }}><table className="w-full text-[11px]">
        <thead><tr style={{ borderBottom: '1px solid #cbd5e1', color: '#475569', position: 'sticky', top: 0, background: '#ffffff' }}>
          <th className="py-1.5 pr-1"><input type="checkbox" title="Select posted transactions across all matching pages" checked={rows.some(function (t) { return t.pending !== true; }) && rows.every(function (t) { return t.pending === true || sel[t.id]; })} onChange={toggleAll} /></th>
          {th('date', 'Date')}{th('account', 'Account')}{th('who', 'Description')}
          {th('amount', 'Amount', true)}
          <th className="py-1.5 pr-2 text-left font-semibold">Category</th>
          <th className="py-1.5 text-left font-semibold">Status</th></tr></thead>
        <tbody style={{ color: '#0f172a' }}>
          {rows.slice(pages.start,pages.end).map(function (t) {
            return <tr key={t.id} style={{ borderBottom: '1px solid #f1f5f9', opacity: t.pending ? 0.5 : 1 }}>
              <td className="py-1 pr-1"><input type="checkbox" disabled={t.pending === true} title={t.pending ? 'Pending at the bank. It cannot be categorized until the final line arrives' : undefined} checked={!!sel[t.id] && t.pending !== true} onChange={function () { if (t.pending === true) { return; } var n2 = Object.assign({}, sel); n2[t.id] = !n2[t.id]; setSel(n2); }} /></td>
              <td className="py-1 pr-2 whitespace-nowrap">{t.date}</td>
              <td className="py-1 pr-2 whitespace-nowrap text-[10px]">{t.account}</td>
              <td className="py-1 pr-2 font-semibold cursor-pointer" title="Click to show the full description"
                onClick={function () { var e2 = Object.assign({}, expanded); e2[t.id] = !e2[t.id]; setExpanded(e2); }}
                style={expanded[t.id] || q.trim() ? { whiteSpace: 'normal', overflowWrap: 'anywhere', maxWidth: 420 } : {}}>
                {/* v55.83-SU — a transfer can carry several requests: one chip each */}
                {(t.wires && t.wires.length > 1 ? t.wires : (t.wire ? [t.wire] : [])).map(function (wv) { return <button key={wv.id} onClick={function (e) { e.stopPropagation(); setWireView(wv); }} title={wv.kind === 'package' ? 'Open the wire: the bills it paid, who approved it, its history' : 'Money out that paid bills like a wire, with no wire approved in advance — open the bills'}
                  className="mr-1 px-1.5 py-0.5 rounded text-[10px] font-extrabold" style={wv.kind === 'package' ? (wv.status === 'reversed' ? { background: '#e2e8f0', color: '#7f1d1d' } : { background: '#4338ca', color: '#ffffff' }) : { background: '#fee2e2', color: '#7f1d1d', border: '1px solid #fca5a5' }}>
                  {wv.kind === 'package' ? '📤 ' + wv.label + (wv.status === 'reversed' ? ' (undone)' : '') : '🏦 wire · no approval'}</button>; })}
                {searchFragments(expanded[t.id] || q.trim() ? (t.who_full || t.who) : (String(t.who).substring(0, 46) + (String(t.who_full || t.who).length > 46 ? '…' : '')), q, wholeWords).map(function (part, pi) {
                  return part.match ? <mark key={pi} style={{ background: '#fef08a', color: '#0f172a' }}>{part.text}</mark> : <React.Fragment key={pi}>{part.text}</React.Fragment>;
                })}</td>
              <td className="py-1 pr-2 text-right font-extrabold tabular-nums" style={{ color: t.direction === 'out' ? '#7f1d1d' : '#065f46' }}>{(t.direction === 'out' ? '−$' : '+$') + fmt(t.amount)}</td>
              <td className="py-1 pr-2">
                {t.transfer ? <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#dbeafe', color: '#1e40af' }}>↔ transfer</span>
                  : <span>{/* v55.83-RN · v55.83-AHI: the one picker */}<CategorySelect cats={cats} value={t.classification || ''} disabled={!!rowBusy[t.id] || t.pending} maxWidth={150}
                      title={t.pending ? 'Pending at the bank — categorize it once it settles' : 'Save a category for this transaction, then optionally save a rule'}
                      onPick={function (k) { setCatOne(t, k); }} allowNew={true} onNew={function () { setCatOne(t, '__new__'); }} />
                    {!t.pending && <button type="button" disabled={!!rowBusy[t.id]} className="ml-1 font-bold tx-rule-link underline" onClick={()=>setDraft({line:t,category:t.classification||''})}>Rule</button>}
                    <CategoryHistory load={function () { return catHub.history(t.id); }} labelOf={function (k) { return labelOf[k]; }} />{t._saving ? <span className="ml-1 text-[9px] font-bold" style={{ color: '#64748b' }}>saving…</span> : t._saved ? <span className="ml-1 text-[9px] font-extrabold" style={{ color: '#065f46' }}>✓ saved</span> : null}
                    {t.pending ? <div className="text-[8px]" style={{ color: '#64748b' }}>pending — pick after it settles</div> : null}</span>}</td>
              <td className="py-1 text-[9px]">
                {t.pending && <span className="mr-1 font-bold" title="A pending line never counts in any total, report, match or rule. It is replaced automatically when the final line arrives." style={{ color: isStalePending(t) ? '#b45309' : '#64748b' }}>{pendingLabel(t)}</span>}
                {/* v55.83-QF (Max 12:08): "signified as partial matched or split full or split partial or unmatched" */}
                {(function () {
                  // v55.83-AHR (Max 13 Dec) — one answer per line (src/lib/bank-line-placed.js): invoices / bills, the credit held for a
                  // customer, money parked as uncategorized, what is not placed. A credit is placed money, never "left".
                  var ps = placedState(t); var legs = Number(t.applied_legs) || 0; var tip = placedWords(t);
                  var cls = 'px-1 py-0.5 rounded font-extrabold mr-1 underline decoration-dotted';
                  if (ps.state === 'over') { return <button onClick={function () { openMatch(t); }} className={cls} title={tip + ' — open it to see where; fix the extra in Bank Review'} style={{ background: '#fee2e2', color: '#991b1b' }}>⚠ over by ${fmt(ps.over)}</button>; }
                  var chips = [];
                  if (ps.state === 'partial') { chips.push(<button key="p" onClick={function () { openMatch(t); }} className={cls} title={tip + ' — click to see where it went and place the rest'} style={{ background: '#fef3c7', color: '#92400e' }}>◐ {legs > 1 ? 'split partial' : 'partial'} · ${fmt(ps.left)} not placed</button>); }
                  else if (ps.state === 'full' && ps.placed - ps.credit > CENT) { chips.push(<button key="f" onClick={function () { openMatch(t); }} className={cls} title={'Fully placed: ' + tip + ' — click to see where'} style={{ background: '#d1fae5', color: '#065f46' }}>🔗 {legs > 1 ? 'split full (' + legs + ')' : 'matched'}</button>); }
                  if (ps.credit > CENT) { chips.push(<button key="c" onClick={function () { openMatch(t); }} className={cls} title={'The extra the customer paid is kept as an open credit for ' + (t.credit_for || 'the customer') + ' — it is placed money. Use it on an open invoice from Customers & balances.'} style={{ background: '#ccfbf1', color: '#115e59' }}>💳 ${fmt(ps.credit)} credit held{t.credit_for ? ' · ' + t.credit_for : ''}</button>); }
                  if (ps.parked > CENT) { chips.push(<button key="u" onClick={function () { openMatch(t); }} className={cls} title={'$' + fmt(ps.parked) + ' of this line is parked as UNCATEGORIZED — it still needs a home (it shows under ⚠ Uncategorized). Click to place it.'} style={{ background: '#ffedd5', color: '#9a3412' }}>⚠ ${fmt(ps.parked)} parked as uncategorized</button>); }
                  if (!chips.length && t.matched) { chips.push(<button key="m" onClick={function () { openMatch(t); }} className={cls} title="Click to see WHERE it is matched (invoice, amount, date) — unmatch from there if needed" style={{ background: '#d1fae5', color: '#065f46' }}>🔗 matched</button>); }
                  if (!chips.length && t.direction === 'in' && t.classification === 'customer_payment' && !t.pending && !t.transfer) { chips.push(<span key="n" className="px-1 py-0.5 rounded font-extrabold mr-1" title="Categorized as a customer payment but not matched to any invoice yet — click 🔗 match to put it on the invoice(s) it pays" style={{ background: '#f1f5f9', color: '#475569' }}>no invoice yet</span>); }
                  return chips.length ? chips : null;
                })()}
                {t.transfer && <span className="px-1 py-0.5 rounded font-extrabold mr-1" style={{ background: '#dbeafe', color: '#1e40af' }}>↔ transfer</span>}
                {t.advance && <span className="px-1 py-0.5 rounded font-extrabold mr-1" title="Advance — money sent before the bills exist. Click 🔗 to attach the real bills when they arrive." style={{ background: '#fef3c7', color: '#92400e' }}>⏳ advance</span>}
                {t.verified && <span className="px-1 py-0.5 rounded font-extrabold mr-1" style={{ background: '#ecfdf5', color: '#064e3b' }}>✓</span>}
                {!t.transfer && !t.pending && (t.matched || (Number(t.applied) || 0) > 0.005) &&
                  <button onClick={function () { doUnmatch(t); }} title="Unmatch — reverse ALL matches on this transaction (voided + logged, never deleted); balances restored; re-match or split differently after" className="px-1 py-0.5 rounded font-bold mr-1" style={{ background: '#fff1f2', color: '#9f1239' }}>⊘</button>}
                {((!t.matched && !t.transfer && !t.pending) || (!t.transfer && !t.pending && (Number(t.applied) || 0) > 0.005 && (Number(t.applied) || 0) < t.amount - 0.005)) &&
                  <button onClick={function () { openMatch(t); }} title={t.direction === 'in' ? 'Match this deposit to an invoice right here — several invoices can share one deposit' : 'Match this payment to an open BILL right here — several bills can share one payment'} className="px-1 py-0.5 rounded font-bold mr-1" style={{ background: '#eef2ff', color: '#312e81' }}>🔗 {t.direction === 'in' ? 'match' : 'bill'}</button>}
                {!t.transfer && !t.pending &&
                  <button onClick={function () { openTransfer(t); }} title="This is a transfer between our own accounts (incl. credit cards) — find the matching leg on another account. Transfers never count as income or spending." className="px-1 py-0.5 rounded font-bold" style={{ background: '#dbeafe', color: '#1e40af' }}>↔</button>}
                {/* v55.83-QF (Max 12:13: "not crazy that you put everything that can
                    be a bill with rtm symbol") — the RTM entry point moved INTO the
                    🔗 match popup as a radio; only ALREADY-FLAGGED rows keep a chip. */}
                {t.third_party && !t.pending &&
                  <button onClick={function () { openRtm(t, t.third_party); }} title={'Payment to ' + t.third_party + ' — click to review or cover more bills'} className="px-1 py-0.5 rounded font-extrabold ml-1" style={{ background: '#fbcfe8', color: '#9d174d' }}>{String(t.third_party || '').toLowerCase().indexOf('nexttrade') >= 0 ? '🏭 NextTrade ✓' : '🏢 RTM ✓'}</button>}
              </td></tr>;
          })}
        </tbody>
      </table></div>
      {rows.length > 100 && <div className="text-xs mt-1">Search and CSV include all matching pages. The header checkbox selects all matching posted transactions.</div>}
      {mPanel && <div onClick={function () { setMPanel(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={function (e) { e.stopPropagation(); }} className="rounded-lg p-3" style={{ background: '#eef2ff', border: '1px solid #c7d2fe', maxWidth: 760, width: '100%', maxHeight: '80vh', overflowY: 'auto' }}>
        <div className="flex gap-2 items-center mb-1 flex-wrap">
          <div className="text-[11px] font-extrabold" style={{ color: '#312e81' }}>
            🔗 {mPanel.kind === 'bill' ? 'Match payment to a BILL' : 'Match deposit to an invoice'}: {(mPanel.kind === 'bill' ? '−$' : '+$') + fmt(mPanel.txn.amount_abs)} on {mPanel.txn.posted_date || mPanel.txn.date}
            {/* v55.83-QT (Max, Nov 8 11:09: "on the top it should also show the description") — the FULL bank text, never cut */}
            <div className="mt-1 rounded p-1.5 text-[11px] font-bold" style={{ background: '#ffffff', border: '1px solid #c7d2fe', color: '#0f172a', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              📝 {[mPanel.txn.merchant_name, mPanel.txn.name].filter(function (x9, i9, a9) { return x9 && a9.indexOf(x9) === i9; }).join(' · ') || '(no description from the bank)'}
              {mPanel.src && mPanel.src.account ? <span className="font-semibold" style={{ color: '#64748b' }}> — {mPanel.src.account}</span> : null}
            </div></div>
          <div className="flex-1" />
          {mPanel.kind === 'bill' && <button onClick={createBillFromTxn} disabled={busy} title="No bill entered yet? Create it from this transaction (vendor, date, amount). It starts NOT validated: validate it in Bills, then pay it from this bank line (Max, 10 Dec)"
            className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#047857', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>➕ Create bill from this transaction</button>}
          {((mPanel.txn.applied || 0) > 0.005 || (mPanel.src && mPanel.src.matched)) && <button onClick={function () { doUnmatch(mPanel.src || mPanel.txn); }} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#fff1f2', color: '#9f1239' }}>↩ unmatch all & start over</button>}
          <button onClick={function () { onGo('review'); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#f1f5f9', color: '#334155' }}>splits / unapplied → Bank Review</button>
          <button onClick={finishMatch} disabled={busy} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>
            {mPanel.kind === 'invoice' && (Number(mPanel.txn.applied) || 0) > 0.005 && (mPanel.txn.remaining || 0) > 0.005 ? '✓ done — park $' + fmt(mPanel.txn.remaining) + ' as UNCATEGORIZED' : '✓ done'}</button>
        </div>
        {/* v55.83-QF (Max 12:13): the RTM choice lives HERE, not on every row —
            "when you click to match there is a radio box to select RTM
            professional fee and then able to select underlying bills". */}
        {mPanel.kind === 'bill' && <div className="flex gap-3 items-center flex-wrap mb-1 rounded p-1.5" style={{ background: '#ffffff', border: '1px solid #c7d2fe' }}>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#0f172a' }}><input type="radio" checked readOnly /> Pay open bills (normal)</label>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#9d174d' }}>
            <input type="radio" checked={false} onChange={function () { var t0 = mPanel.src; setMPanel(null); openRtm(t0, 'RTM Capital'); }} />
            🏢 RTM professional fee — pick the via-RTM bills it covers; whatever you leave unallocated is RTM's management fee</label>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#115e59' }}>
            <input type="radio" checked={false} onChange={function () { var t2 = mPanel.src; setMPanel(null); openRtm(t2, 'NextTrade Industries'); }} />
            🏭 Payment to NextTrade Industries — pick the costs it covers (payroll, rent, utilities…); anything not yet linked stays an ADVANCE until its bills come in</label>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#92400e' }} title="Money sent before the bills exist — flag it, find it under the ⏳ Advances filter, and attach the real bills right here when they arrive.">
            <input type="radio" checked={false} onChange={function () { flagAdvance(mPanel.src, false); }} />
            ⏳ Advance for FUTURE bills — flag now, attach the actual bills here later</label>
          {mPanel.src && mPanel.src.advance && <button onClick={function () { flagAdvance(mPanel.src, true); }} className="px-2 py-0.5 rounded text-[9px] font-extrabold" style={{ background: '#fef3c7', color: '#92400e' }}>bills attached → clear ⏳ flag</button>}
        </div>}
        {mErr && <div className="mb-1 rounded p-1.5 text-[10px] font-extrabold" style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#7f1d1d' }}>✗ {mErr}</div>}
        {/* v55.83-QQ — WHERE THE MONEY WENT: every applied piece, named */}
        {(mPanel.txn.applied_detail || []).length > 0 && <div className="mb-1 rounded-lg p-2" style={{ background: '#ecfdf5', border: '1px solid #a7f3d0' }}>
          <div className="text-[10px] font-extrabold mb-0.5" style={{ color: '#064e3b' }}>💰 Where this money went so far:</div>
          {/* v55.83-RD (Max, Nov 8 14:24: "description should also be displayed in this area when seeing where it was matched") */}
          <div className="text-[10px] mb-1" style={{ color: '#064e3b' }}><span className="font-extrabold">Bank line:</span> {[mPanel.txn.merchant_name, mPanel.txn.name].filter(function (x8, i8, a8) { return x8 && a8.indexOf(x8) === i8; }).join(' · ') || '(no description from the bank)'}</div>
          {(mPanel.txn.applied_detail || []).map(function (d5, di) {
            return <div key={di} className="py-0.5" style={{ borderBottom: di < mPanel.txn.applied_detail.length - 1 ? '1px solid #d1fae5' : 'none', color: '#064e3b' }}>
              <div className="flex gap-2 text-[10px]">
                <span className="font-extrabold tabular-nums">${fmt(d5.amount)}</span>
                <span>→</span>
                <span className="font-bold">{d5.kind === 'credit' ? '💳 CREDIT held for ' + (d5.party || 'the customer') + (d5.note ? ' — ' + d5.note : '') + ' (placed: use it on an open invoice from Customers & balances)' : d5.kind === 'unapplied' ? '📥 UNCATEGORIZED (parked — place later from Bank Review)' : (d5.kind === 'rtm_bill' ? '🏢 RTM-covered bill: ' : '') + (d5.ref || d5.invoice_id || d5.bill_id)}{d5.rel ? ' · Release ' + d5.rel : ''}{d5.kind === 'invoice' && d5.party ? ' · ' + d5.party : ''}</span>
                <div className="flex-1" />
                <span style={{ color: '#047857' }}>{d5.date || ''}</span>
              </div>
              {d5.desc && <div className="text-[10px] pl-4" style={{ color: '#065f46', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>📝 {d5.desc}</div>}
            </div>;
          })}
        </div>}
        {/* v55.83-QF (Max 12:08) — applied/remaining tracker + search over ALL open rows */}
        <div className="flex gap-2 items-center flex-wrap mb-1">
          <span className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: (mPanel.txn.applied || 0) > 0.005 ? '#fef3c7' : '#ffffff', border: '1px solid #c7d2fe', color: '#312e81' }}>
            applied ${fmt(mPanel.txn.applied || 0)} · remaining ${fmt(mPanel.txn.remaining != null ? mPanel.txn.remaining : mPanel.txn.amount_abs)}</span>
          <span className="text-[9px]" style={{ color: '#312e81' }}>apply to several — leave the rest and it shows as ◐ PARTIAL to come back to later.</span>
          {(Number(mPanel.txn.over_by) || 0) > CENT && <span className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#fee2e2', border: '1px solid #fecaca', color: '#991b1b' }}>⚠ over by ${fmt(mPanel.txn.over_by)} — more payments and credits than this money; fix it in Bank Review</span>}
          <div className="flex-1" />
          <input value={mQ} onChange={function (e) { setMQ(e.target.value); }}
            onKeyDown={function (e) { if (e.key === 'Enter') { openMatch(mPanel.src, mQ, true); } }}
            placeholder="search anything — name, invoice #, release, amount…"
            className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ width: 240 }} />
          <button onClick={function () { openMatch(mPanel.src, mQ, true); }} disabled={busy} className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>🔍 search all</button>
        </div>
        {(Number(mPanel.txn.applied) || 0) > 0.005 && (Number(mPanel.txn.remaining) || 0) <= 0.005 ? <div className="rounded-lg p-2 text-[11px] font-extrabold" style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#064e3b' }}>✅ Fully placed — every dollar of this transaction is accounted for (see above). To change it: ↩ unmatch all & start over.</div> :
        mPanel.candidates.length === 0 ? <div className="text-[10px]" style={{ color: '#312e81' }}>{mQ ? 'Nothing matches "' + mQ + '" among the OPEN ' + (mPanel.kind === 'bill' ? 'bills' : 'invoices') + ' — try fewer words, or just digits of the amount.' : 'No open ' + (mPanel.kind === 'bill' ? 'bills' : 'invoices') + ' found to match against.'}</div> :
          mPanel.candidates.map(function (c3, ci3) {
            var cid = c3.id || c3.bill_id; var nv3 = mPanel.kind === 'bill' && c3.validated === false; // AFX — shown, not payable
            return <div key={cid}>
            {ci3 === 0 && <div className="text-[10px] font-extrabold mb-0.5 mt-1" style={{ color: '#312e81' }}>{(Number(mPanel.txn.applied) || 0) > 0.005 ? '➡ Put the REST (or ✓ done parks it as UNCATEGORIZED):' : '➡ Pick where this money goes:'}</div>}
            <div className="py-1 px-1 rounded" style={{ borderBottom: '1px solid #e0e7ff', background: ci3 % 2 ? '#f8fafc' : 'transparent', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 110px 84px', gap: 8, alignItems: 'center' }}>
              <div style={{ minWidth: 0 }}>
                <span className="text-[11px] font-extrabold" style={{ color: '#0f172a' }}>{c3.exact ? '💯 ' : ''}{c3.ref}{c3.rel ? ' · ' + c3.rel : ''}</span>
                <span className="text-[10px] font-semibold ml-1" style={{ color: '#334155' }}>{String(c3.customer || c3.vendor || '').substring(0, 34)}</span>
                <div className="text-[10px]" style={{ color: '#64748b' }}>due {c3.due || '—'} · open <b style={{ color: '#78350f' }}>${fmt(c3.open)}</b> of ${fmt(c3.total)}</div>{nv3 && <div className="text-[10px] font-extrabold" style={{ color: '#991b1b' }}>{NOT_VALIDATED_LABEL + ' (only validated bills can be paid)'}</div>}
              </div>
              <input disabled={nv3} value={mAmt[cid] || ''} onChange={function (e) { var n3 = Object.assign({}, mAmt); n3[cid] = e.target.value; setMAmt(n3); }}
                className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px] text-right tabular-nums nt-light" />
              <button onClick={function () { if (mPanel.kind === 'bill') { doBillMatch(c3); } else { doMatch(c3); } }} disabled={busy || nv3} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: nv3 ? '#e2e8f0' : '#1d4ed8', color: nv3 ? '#334155' : '#ffffff', opacity: busy ? 0.5 : 1 }}>{nv3 ? 'validate first' : 'apply ✓'}</button>
            </div>
            </div>;
          })}
      </div>
      </div>}
      {tPanel && <div onClick={function () { setTPanel(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={function (e) { e.stopPropagation(); }} className="rounded-lg p-3" style={{ background: '#eff6ff', border: '1px solid #bfdbfe', maxWidth: 680, width: '100%', maxHeight: '80vh', overflowY: 'auto' }}>
        <div className="flex gap-2 items-center mb-1 flex-wrap">
          <div className="text-[11px] font-extrabold" style={{ color: '#1e3a8a' }}>
            ↔ Pair the transfer: {String(tPanel.txn.merchant_name || tPanel.txn.name || '').substring(0, 44)} · {(tPanel.txn.direction === 'out' ? '−$' : '+$') + fmt(tPanel.txn.amount_abs)} on {tPanel.txn.posted_date || tPanel.txn.date} — the other leg (same amount, opposite direction, ANOTHER account, ±7 days):</div>
          <div className="flex-1" />
          <button onClick={function () { setTPanel(null); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#dbeafe', color: '#1e3a8a' }}>✕</button>
        </div>
        <div className="text-[9px] mb-1" style={{ color: '#1e40af' }}>Paired transfers never count as income or deductible spending — they are excluded from tax reports, the P&L and the Books totals automatically. In the ledger each leg moves through 1090 Inter-account transfer clearing, so both bank balances move and the clearing nets to zero.</div>
        {/* v55.83-QX — manual search when the automatic match finds nothing */}
        <div className="flex gap-2 items-center flex-wrap mb-1 rounded p-1.5" style={{ background: '#ffffff', border: '1px solid #bfdbfe' }}>
          <span className="text-[10px] font-extrabold" style={{ color: '#1e3a8a' }}>{tPanel.manual ? '🔎 Manual search (±90 days, any amount, closest amount first):' : '⚡ Automatic: same amount, other account, ±10 days.'}</span>
          <div className="flex-1" />
          <input value={tPanel.q || ''} onChange={function (e) { setTPanel(Object.assign({}, tPanel, { q: e.target.value })); }}
            onKeyDown={function (e) { if (e.key === 'Enter') { openTransfer(tPanel.src || tPanel.txn, true, tPanel.q); } }}
            placeholder="search the other side — text, amount, date…" className="px-2 py-1 rounded-lg border border-slate-300 text-[10px] nt-light" style={{ width: 220 }} />
          <button onClick={function () { openTransfer(tPanel.src || tPanel.txn, true, tPanel.q); }} disabled={busy} className="px-2 py-1 rounded-lg text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>🔎 pick it myself</button>
        </div>
        {tPanel.candidates.length === 0 ? <div className="text-[10px] rounded p-1.5" style={{ background: '#ffffff', border: '1px solid #bfdbfe', color: '#1e3a8a' }}>
          <b>No other leg found{tPanel.manual ? ' in the last ±90 days' : ''}.</b> Pick what this really is:
          <div className="mt-0.5">• <b>Your own account that isn't in the hub yet</b> (a card, savings, PNC): add it (Bank → Import bank statement → ➕ account), then pair. Until then just set the category to Transfer — it stays out of income and spending and sits in the transit clearing account.</div>
          <div>• <b>Paying a credit card</b> that is not connected: Transfer too — it reduces what you owe on the card; the card PURCHASES are the expenses, never the payment.</div>
          <div>• <b>Money to or from the owner</b>: use Owner draw / Owner contribution — not a transfer, not an expense.</div>
          <div>• <b>Another company of the group</b> (KTC Egypt, etc.): intercompany loan — not a transfer and not income/expense.</div>
          <div>• <b>Loan payment</b>: principal reduces the loan (not deductible); only the interest is an expense.</div>
        </div> :
          tPanel.candidates.map(function (c4) {
            return <div key={c4.id} className="flex gap-2 items-center py-0.5" style={{ borderBottom: '1px solid #dbeafe' }}>
              <span className="text-[10px] font-semibold flex-1" style={{ color: '#0f172a' }}>{c4.posted_date || c4.date} · {c4.account_label ? <b>{c4.account_label}</b> : null}{c4.account_label ? ' · ' : ''}{String(c4.merchant_name || c4.name || '').substring(0, 50)} · ${fmt(c4.amount_abs)} ({c4.direction === 'in' ? 'money in' : 'money out'})
                {c4.same_amount === false && <span className="ml-1 px-1 rounded font-extrabold" style={{ background: '#fef3c7', color: '#92400e' }}>amount differs by ${fmt(Math.abs((Number(c4.amount_abs) || 0) - (Number(tPanel.txn.amount_abs) || 0)))}</span>}</span>
              <button onClick={function () { doPair(tPanel.txn.id, c4.id); }} disabled={busy || c4.same_amount === false} title={c4.same_amount === false ? 'The two legs of one transfer are the same money — they must match to the cent. A wire/bank fee is its own line: categorize it as Bank fees.' : 'Pair these two as ONE transfer between your own accounts'} className="px-2 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff', opacity: (busy || c4.same_amount === false) ? 0.4 : 1 }}>pair these ↔</button>
            </div>;
          })}
      </div>
      </div>}
      {rtmPanel && <div onClick={function () { setRtmPanel(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={function (e) { e.stopPropagation(); }} className="rounded-lg p-3" style={{ background: '#fdf2f8', border: '1px solid #fbcfe8', maxWidth: 760, width: '100%', maxHeight: '80vh', overflowY: 'auto' }}>
        <div className="flex gap-2 items-center mb-1 flex-wrap">
          <div className="text-[11px] font-extrabold" style={{ color: '#9d174d' }}>🏢 Payment to {rtmPanel.payer}: {String(rtmPanel.txn.who || '').substring(0, 40)} · −${fmt(rtmPanel.txn.amount)} on {rtmPanel.txn.date} — pick the bills {rtmPanel.payer} covers with this money:</div>
          <div className="flex-1" />
          <button onClick={function () { setRtmPanel(null); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#fce7f3', color: '#9d174d' }}>✕</button>
        </div>
        <div className="flex gap-3 items-center flex-wrap mb-1 rounded p-1.5" style={{ background: '#ffffff', border: '1px solid #fbcfe8' }}>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#0f172a' }}>
            <input type="radio" checked={false} onChange={function () { var t1 = rtmPanel.txn; setRtmPanel(null); openMatch(t1); }} /> Pay open bills (normal)</label>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#9d174d' }}><input type="radio" checked={rtmPanel.payer === 'RTM Capital'} onChange={function () { openRtm(rtmPanel.txn, 'RTM Capital'); }} /> 🏢 RTM professional fee</label>
          <label className="flex items-center gap-1 text-[10px] font-bold" style={{ color: '#115e59' }}><input type="radio" checked={rtmPanel.payer === 'NextTrade Industries'} onChange={function () { openRtm(rtmPanel.txn, 'NextTrade Industries'); }} /> 🏭 NextTrade Industries</label>
        </div>
        <div className="text-[9px] mb-1" style={{ color: '#9d174d' }}>Tax reports and the default P&L keep this payment as ONE line under its own category. The covered bills appear in their REAL categories only when {rtmPanel.payer}'s switch in 📈 Stats is on. {rtmPanel.kind === 'affiliate' ? 'Anything not linked yet stays an ADVANCE with NextTrade — link its bills here when they arrive (its service fee is just one of those bills).' : 'Anything you leave unallocated = RTM\'s professional/management fee.'}</div>
        {(rtmPanel.bills || []).length === 0 && <div className="text-[10px] mb-2" style={{ color: '#9d174d' }}>No open bills paid via {rtmPanel.payer} yet. Enter them in 🧾 Bills with 🏢 Paid via → {rtmPanel.payer} — then come back. You can still flag this payment now.</div>}
        {(rtmPanel.bills || []).map(function (b5) {
          return <div key={b5.id} className="flex gap-2 items-center py-1 flex-wrap" style={{ borderBottom: '1px solid #fce7f3' }}>
            <span className="text-[11px] font-extrabold" style={{ color: '#0f172a' }}>{b5.vendor_name}{b5.bill_number ? ' · ' + b5.bill_number : ''}</span>
            <span className="text-[10px]" style={{ color: '#64748b' }}>{b5.category || 'uncategorized'} · due {b5.due_date || '—'} · open <b style={{ color: '#78350f' }}>${fmt(b5.open)}</b> of ${fmt(b5.total_amount)}</span>{b5.validated === false && <span className="text-[10px] font-extrabold" style={{ color: '#991b1b' }}>{NOT_VALIDATED_LABEL}</span>}
            <div className="flex-1" />
            <input disabled={b5.validated === false} value={rtmPanel.amt[b5.id] || ''} placeholder="0.00" onChange={function (e) { var n5 = Object.assign({}, rtmPanel.amt); n5[b5.id] = e.target.value; setRtmPanel(Object.assign({}, rtmPanel, { amt: n5 })); }}
              className="px-1.5 py-0.5 rounded border border-slate-300 text-[10px] text-right tabular-nums nt-light" style={{ color: '#0f172a', background: '#ffffff', width: 100 }} />
            <button disabled={b5.validated === false} onClick={function () { var n6 = Object.assign({}, rtmPanel.amt); n6[b5.id] = String(Math.min(b5.open, rtmPanel.txn.amount)); setRtmPanel(Object.assign({}, rtmPanel, { amt: n6 })); }} className="px-1.5 py-0.5 rounded text-[9px] font-bold" style={{ background: '#fce7f3', color: '#9d174d' }}>fill</button>
          </div>;
        })}
        <div className="flex gap-2 items-center mt-2 flex-wrap">
          {(function () {
            var s6 = 0; (rtmPanel.bills || []).forEach(function (b6) { var a6 = Number(rtmPanel.amt[b6.id]); if (a6 > 0) { s6 += a6; } });
            var rem = Math.round((rtmPanel.txn.amount - s6) * 100) / 100;
            return <span className="text-[10px] font-extrabold" style={{ color: rem < -0.005 ? '#7f1d1d' : '#9d174d' }}>Σ selected ${fmt(s6)} of ${fmt(rtmPanel.txn.amount)} — {rem < -0.005 ? 'OVER by $' + fmt(Math.abs(rem)) : (rtmPanel.kind === 'affiliate' ? 'advance with NextTrade, awaiting its costs (the rest): $' : 'RTM professional/management fee (the rest): $') + fmt(rem)}</span>;
          })()}
          <div className="flex-1" />
          <button onClick={saveRtm} disabled={busy} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#9d174d', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>Save — flag RTM & cover selected ✓</button>
        </div>
      </div>
      </div>}
      {dupPanel && <div onClick={function () { setDupPanel(null); }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 95, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={function (e) { e.stopPropagation(); }} className="rounded-lg p-3" style={{ background: '#fffbeb', border: '1px solid #fde68a', maxWidth: 820, width: '100%', maxHeight: '80vh', overflowY: 'auto' }}>
        <div className="flex gap-2 items-center mb-1 flex-wrap">
          <div className="text-[11px] font-extrabold" style={{ color: '#78350f' }}>🧹 {dupPanel.groups.length} duplicate group(s) — same account, date, amount, direction and text. These come from reconnecting a bank (the old link's copies stayed). The copy carrying your work is KEPT; the extras get marked DUPLICATE — out of every list and total, never deleted, recoverable.</div>
          <div className="flex-1" />
          <button onClick={function () { setDupPanel(null); }} className="px-2 py-0.5 rounded text-[10px] font-bold" style={{ background: '#fef3c7', color: '#78350f' }}>✕</button>
        </div>
        {dupPanel.groups.slice(0, 40).map(function (g3, gi) {
          return <div key={gi} className="py-1" style={{ borderBottom: '1px solid #fde68a' }}>
            <div className="text-[10px] font-extrabold" style={{ color: '#0f172a' }}>{g3.keep.date} · {String(g3.keep.who || '').substring(0, 60)} · {(g3.keep.direction === 'out' ? '−$' : '+$') + fmt(g3.keep.amount)} · {g3.keep.account}</div>
            <div className="text-[9px]" style={{ color: '#78350f' }}>keeps: 1 copy{g3.keep.matched ? ' (matched)' : g3.keep.classification ? ' (categorized)' : ''} · hides: {g3.extras.length} extra cop{g3.extras.length === 1 ? 'y' : 'ies'}</div>
          </div>;
        })}
        {dupPanel.groups.length > 40 && <div className="text-[9px] mt-1" style={{ color: '#78350f' }}>…and {dupPanel.groups.length - 40} more group(s) — all included below.</div>}
        <div className="mt-2">
          <button onClick={hideDuplicates} disabled={busy} className="px-3 py-1.5 rounded-lg text-[11px] font-extrabold" style={{ background: '#b45309', color: '#ffffff', opacity: busy ? 0.5 : 1 }}>
            Hide {(function () { var n4 = 0; dupPanel.groups.forEach(function (g4) { n4 += g4.extras.length; }); return n4; })()} duplicate cop{(function () { var n5 = 0; dupPanel.groups.forEach(function (g5) { n5 += g5.extras.length; }); return n5 === 1 ? 'y' : 'ies'; })()} ✓
          </button>
        </div>
      </div>
      </div>}
    </div>
  </div>;
}
