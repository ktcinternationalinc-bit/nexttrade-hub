'use client';
// v55.83-RH/RI — 📤 Wires, approved BEFORE the money leaves.
// RI (Max, Nov 9 10:37): "it is very USER UNFRIENDLY. WHAT IS GOING ON ...i
// don't know how to even proceed. how to even choose a freaking bill. make it
// simple and user friedly"
//  → a guided screen: 1) who gets the money (3 big buttons) 2) tick the bills
//    (every open bill is listed, searchable — no setup first; a missing release
//    # is typed right on the row) 3) Save — the check runs by itself. Each wire
//    then shows ONE "next step" box with the one thing to do now, and a
//    progress bar of the steps.
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom'; // v55.83-AEG — Validate now opens in its own window over the wire
import { fillToAmount, fillVendors } from '../lib/wire-fill'; // v55.83-SC — build a wire for an amount
import { requestFit } from '../lib/wire-funding';
import { wireBillsToShow, groupByVendor, groupTotals, tickGroup } from '../lib/wire-bill-tree';
import { billsForChosenVendors, afterValidated, switchWireVendor } from '../lib/wire-bill-tree'; // v55.83-AEF — the vendor chip narrows the list · AEG — validated in the pop-up
import IssueDecisions, { SettledAtValidation } from './IssueDecisions'; // v55.83-AEL — ✓ Validated / ✗ Disputed + why, right under each issue
import WireSignChecklist from './WireSignChecklist'; // v55.83 wire one-list (Max 8 Dec) — the second signer: one button, one list, sign at the bottom
import ExtraQuestion, { useExtraContext, extraStillNeeded } from './BillExtraQuestion'; // v55.83-AJH — "Who paid the extra?"
import { billExtra } from '../lib/bill-extra';
import AgreedReductionFields, { agreedMissing } from './AgreedReductionFields'; // Max 7 Dec — vendor agreed to a lower amount
import { composeResolution, missingIssueDecisions, decisionNotes, issueTitle, issuePlainTitle } from '../lib/price-issue-notes'; // AEL // v55.83-VK — the company's bills as a tree
import { validatedPicks } from '../lib/wire-bill-tree';
import { requestCopyModel, requestCopyHtml } from '../lib/wire-request-print'; // v55.83-SQ — the two printable copies of a request // v55.83-SP — a request drawn from a transfer never goes over it
import { supabase } from '../lib/supabase';
import { todayET, fmtET } from '../lib/et-time';
import { applyConfirmationAnswer, startConfirmationFile, confirmationSendProblem } from '../lib/wire-confirmation';
import { PKG_STATUS_LABEL, wireReady, validationExempt, NEXTRADE_BILL_NOTE } from '../lib/wire-audit';
import { presetPick, presetPickMany, isCurrentBillsReply } from '../lib/wire-bill-tree'; // v55.83-XX — "Pay ▸ From a KTC transfer to NextTrade" ticks that one bill
import { BILL_TYPES, BILL_TYPE_LABEL, BILL_DIRECTIONS, BILL_DIRECTION_LABEL, isServiceOnlyBill } from '../lib/bill-extract'; // ZY + directions
import BillLinesPanel, { PriceCheckBox } from './BillLinesPanel';
import BillOrders from './BillOrders'; // one bill for several releases
import { ValidateStepBar, VStepHead, ShipmentCompareTable } from './ValidateSteps'; // Max 10 Dec — Validate now: the same 4 steps as 💸 Bills
import WarehouseCheckBox from './WarehouseCheckBox'; // Max 10 Dec — the Warehouse Check (weights) runs in step 1 of Validate now
import BillDocViewer from './BillDocViewer'; // Max 10 Dec — the bill itself, beside its charges
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WQ — every accounting call carries the signed-in person's token
import { notifyKtcExpensesChanged } from '../lib/expense-report-events';
import WirePaidEmail from './WirePaidEmail'; // Max 8 Dec 2026 — ✉ email the vendor which bills this wire paid (by hand)
import WireInboxPanel from './WireInboxPanel'; // v55.83-XC — 📥 Bank confirmations
import { isPartnerFee, feeLooksLikePartnerBill } from '../lib/partner-fee'; // v55.83-ZP — partner-fee bills in their own column, counted once

function fmt(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function d16(x) { return String(x || '').substring(0, 16).replace('T', ' '); }
// v55.83-WV (Codex 21 Nov) — ONE business date: today on the Hub's clock (Eastern, et-time.js), the SAME day the server checks "not in
// the future" against. toISOString() was the UTC day: after ~6 pm in Houston it was already tomorrow.
function localStamp(x) { return x ? fmtET(x, 'datetime') : ''; }
function localToday() { return todayET(); }
// the date "Sent on" starts from: the wire date when it is today or earlier, otherwise today
function sendDateFor(pkg) { var t = localToday(); var w = pkg && pkg.planned_send_date ? String(pkg.planned_send_date).substring(0, 10) : ''; return w && w <= t ? w : t; }
var INK = '#0f172a'; var SUB = '#334155'; var MUTED = '#64748b';
var PST = {
  needs_check: { background: '#e0e7ff', color: '#312e81' }, flagged: { background: '#fee2e2', color: '#7f1d1d' },
  awaiting_1st: { background: '#fef3c7', color: '#78350f' }, awaiting_2nd: { background: '#ffedd5', color: '#7c2d12' },
  ready_to_send: { background: '#d1fae5', color: '#065f46' }, sent: { background: '#dbeafe', color: '#1e3a8a' },
  awaiting_proof: { background: '#fae8ff', color: '#701a75' }, complete: { background: '#065f46', color: '#ffffff' }, cancelled: { background: '#e2e8f0', color: '#475569' },
  reversed: { background: '#e2e8f0', color: '#7f1d1d' },
};
// what the list says to do next, in plain words
// v55.83-RX (Max, Nov 9 23:41: "next step after both signatures...SEND TO RTM (if for RTM). SEND to NEXTRADE (if set up for
// nextrade) Send to Supplier/Vendor (if being sent directly)")
function sendWords(p) {
  if (!p) { return 'Send it'; }
  if (p.payee_kind === 'service_provider') { return 'Send to ' + (p.payee_name || 'RTM Capital'); }
  if (p.payee_kind === 'affiliate') { return 'Send to ' + (p.payee_name || 'NextTrade Industries'); }
  return 'Send to the vendor — ' + (p.payee_name || '?');
}
function sentWords(p) {
  if (!p) { return 'Sent'; }
  return 'Sent to ' + (p.payee_kind === 'vendor' ? 'the vendor' : (p.payee_name || '?'));
}
// v55.83-ABK (Max, 3 Dec: "the wires thru RTM has changed as we have created a new workflow thru RTM Wires ... we can remove the RTM
// wire from that selection") — RTM Capital (a paid-through company that is not NextTrade) is no longer a choice for a NEW wire or a
// past wire here: what RTM pays for us is matched to its bills in RTM Wires. Wires to RTM already made stay in the list and still
// open, change and finish exactly as before — nothing is removed.
function movedToRtmWires(x) { return !!x && x.kind !== 'affiliate'; }
function RtmMovedNote(p) {
  var names = (p.parties || []).filter(movedToRtmWires).map(function (x) { return x.name; });
  if (!names.length) { return null; }
  var who = names.join(' / ');
  return <div className="rounded-lg px-3 py-2 mb-3 text-[12px]" style={{ background: '#eff6ff', color: '#1e3a8a', border: '1px solid #93c5fd' }}>
    <b>{'🏢 ' + who + ' is no longer chosen here.'}</b>{' What ' + who + ' pays for us is matched to its bills in RTM Wires.'}
    {p.onOpen ? <button onClick={p.onOpen} className="ml-2 underline font-extrabold" style={{ color: '#1d4ed8' }}>Open RTM Wires →</button> : <span>{' Open it from Accounting → BUYING → RTM Wires.'}</span>}
  </div>;
}
var PRE_WIRE = { needs_check: 1, flagged: 1, awaiting_1st: 1, awaiting_2nd: 1 }; // v55.83-SD — a wire nobody has fully approved yet: still the preparer's to change or delete
var NEXT_WORDS = {
  needs_check: 'Check it', flagged: 'Fix the problems', awaiting_1st: '1st person signs', awaiting_2nd: '2nd person signs',
  ready_to_send: 'Send it at the bank', sent: 'Attach the bank line', awaiting_proof: 'Add RTM proof', complete: 'Done', cancelled: '—', reversed: 'Undone',
};
// v55.83-RL — the wire's history in plain words (Max 12:18: "audit should include whatever ... was done")
var HIST_WORDS = {
  wire_bill_reviewed: '👁 opened and checked a bill', wire_package_deleted: '🗑 deleted the wire', wire_package_prepared: '➕ prepared the wire',
   wire_package_updated: '✏ changed the wire', wire_package_audit_run: '🤖 check ran',
  wire_check_overridden: '↷ overrode a check', wire_package_signoff_1: '✍ signed 1st', wire_package_signoff_2: '✍ signed 2nd (approved)',
  wire_warehouse_bill_confirmed: 'Confirmed a bill in Warehouse Check for the second signature',
  wire_package_sent: '📤 marked it sent', wire_package_attached: '🔗 attached the bank line', wire_package_rtm_proof: '📎 added RTM proof',
  bill_paid_via_set: '🏢 bills marked “paid through”', wire_package_cancelled: '✕ cancelled', wire_package_reversed: '↩ undid the wire', wire_package_mark_failed: '⚠ marking failed',
  wire_recorded_after_the_fact: '🕘 recorded a wire sent before the Hub had wires', wire_sent_date_changed: '📅 corrected the sent date', wire_date_changed: '📅 changed the wire date', wire_confirmation_read: '🔎 bank confirmation read' /* WV */, bank_line_filed_professional_fees: '🗂 bank line filed under professional fees', // v55.83-RZ
};
// how to fix each blocking problem
var FIX = {
  RELEASE_MISSING: 'Type the release # on that bill in the table below.',
  RELEASE_UNKNOWN: 'Double-check the release # on that bill.',
  PAID_BEFORE: 'It is already paid — ✏ Change the wire and untick it.',
  PART_PAID_BEFORE: 'Make sure the amount is only what is still owed.',
  OVERPAID: '✏ Change the wire and lower the amount.',
  PAYEE_MISMATCH: '✏ Change the wire and untick it (it belongs on another wire).',
  IN_OTHER_PACKAGE: 'It is on another wire — untick it here, or cancel that wire.',
  DUP_RELEASE: 'Same vendor, same release AND same date as another bill — a duplicate: check in 💸 Bills and void it (or fix the date if it is a different charge).',
  DUP_RELEASE_IN_WIRE: 'Same vendor, same release, same date twice on this wire — untick one (or fix the bill date if they are different charges).',
  DUP_REF: 'Same reference AND date as another bill — check in 💸 Bills and void the duplicate.',
  DUP_REF_IN_WIRE: 'Same reference and date twice on this wire — untick one.',
  BILL_NUMBER_MISSING: 'Type the bill # in 💸 Bills (or override with the reason).', BILL_DATE_MISSING: 'Set the bill date in 💸 Bills (or override with the reason).',
  DIRECTION_MISSING: 'Tick ⬅ Inbound or Outbound ➡ on that bill in the table below.', REFERENCE_MISSING: 'An inbound bill needs its reference — type it in the table below.',
  DUP_OTHER_REF: 'Same reference and date as another bill of this vendor — check in 💸 Bills.', DUP_OTHER_REF_IN_WIRE: 'Same reference and date twice on this wire — untick one.',
  BILL_VOID: 'The bill is void — untick it.', BILL_DISPUTED: 'The bill is disputed — untick it until it is resolved.',
  FEE_NOT_ALLOWED: 'A wire straight to a vendor cannot carry a fee — remove it.', NO_BILLS: '✏ Change the wire and tick its bills.',
};
var inp = 'px-2 py-1.5 rounded-lg border border-slate-300 text-[12px] nt-light';
var inpS = { color: INK, background: '#ffffff' };
// v55.83-RL (Max 12:18–12:20) — the bill's release #, INBOUND / OUTBOUND tick and other reference, editable in place.
// outbound → release # required; inbound → reference required; NextTrade overhead → neither.
function BillFields(p) {
  var b = p.bill || {}; var edit = p.editable === true;
  var s1 = useState(null); var relD = s1[0]; var setRelD = s1[1];
  var s2 = useState(null); var refD = s2[0]; var setRefD = s2[1];
  var dir = String(b.shipment_direction || '').toLowerCase();
  var needRel = !p.releaseOptional && dir !== 'inbound' && dir !== 'operational'; // ZY — operational needs neither
  var needRef = dir === 'inbound';
  function save(field, value, done) { p.onSave(field, value, function (ok) { if (ok && done) { done(); } }); }
  function chip(v, label) {
    var on = dir === v;
    return <button key={v} disabled={!edit || p.busy} onClick={function () { if (!on) { save('shipment_direction', v); } }} className="px-1.5 py-0.5 rounded text-[10px] font-extrabold"
      style={on ? { background: '#1e293b', color: '#ffffff' } : { background: '#ffffff', color: edit ? '#334155' : '#94a3b8', border: '1px solid ' + (!dir && !p.releaseOptional ? '#f87171' : '#cbd5e1') }}>{label}</button>;
  }
  function field(label, val, draft, setDraft, fieldName, need) {
    if (val && draft == null) {
      return <div className="text-[11px]" style={{ color: '#0f172a' }}>{label + ': '}<b>{val}</b>{edit ? <button onClick={function () { setDraft(val); }} className="ml-1 text-[10px] font-bold underline" style={{ color: '#1d4ed8' }}>change</button> : null}</div>;
    }
    if (!edit) { return need ? <div className="text-[11px] font-extrabold" style={{ color: '#b91c1c' }}>{label + ': missing'}</div> : null; }
    return <div className="flex gap-1 items-center mt-0.5">
      <input value={draft || ''} onChange={function (e) { setDraft(e.target.value); }} placeholder={label + (need ? ' (needed)' : ' (optional)')}
        className="px-1.5 py-0.5 rounded border text-[11px] nt-light" style={{ width: 120, color: '#0f172a', background: '#ffffff', borderColor: need ? '#f87171' : '#cbd5e1' }} />
      <button disabled={p.busy} onClick={function () { save(fieldName, draft, function () { setDraft(null); }); }} className="px-1.5 py-0.5 rounded text-[10px] font-extrabold" style={{ background: '#1d4ed8', color: '#ffffff' }}>save</button>
    </div>;
  }
  return <div onClick={function (e) { e.stopPropagation(); }}>
    {b.bill_type ? <div className="text-[10px] font-extrabold mb-0.5" style={{ color: '#7c2d12' }}>{BILL_TYPE_LABEL[b.bill_type] || b.bill_type}</div> : null}
    <div className="flex gap-1 items-center">{chip('inbound', '⬅ Inbound')}{chip('outbound', 'Outbound ➡')}{chip('operational', BILL_DIRECTION_LABEL.operational)}{!dir && !p.releaseOptional ? <span className="text-[10px] font-bold" style={{ color: '#b91c1c' }}>tick one</span> : null}</div>
    {field('Release #', b.release_number, relD, setRelD, 'release_number', needRel)}
    {field('Reference', b.other_reference, refD, setRefD, 'other_reference', needRef)}
  </div>;
}

// v55.83-RO (Max, Nov 9 20:49: "validation needs to take place first before wiring ... you cannot pay a wire unless it has
// been validated") — validate a bill right where it is picked: the same 3 checks + HOW, the same audited record as 💸 Bills.
// the lowered amount the person typed (null = not lowered)
function agreedBody(ar) { return ar && String(ar.amount || '').trim() ? { amount: ar.amount, reason: ar.reason, contact: ar.contact } : null; }
export function ValidateInline(p) { // exported: RTM Wires → Create a wire uses the same pop-up (Max 7 Dec)
  var s1 = useState(false); var open = s1[0]; var setOpen = s1[1];
  var s2 = useState({ matches_records: false, goods_received: false, charges_accurate: false }); var ck = s2[0]; var setCk = s2[1];
  var s3 = useState(''); var how = s3[0]; var setHow = s3[1];
  var s4 = useState(''); var err = s4[0]; var setErr = s4[1];
  var s5 = useState(false); var busy = s5[0]; var setBusy = s5[1];
  var s6 = useState(BILL_DIRECTIONS.indexOf(p.dir) >= 0 ? p.dir : ''); var dir = s6[0]; var setDir = s6[1]; // Max 20:54: in / out marked during validation
  var s7 = useState(BILL_TYPE_LABEL[p.btype] ? p.btype : ''); var btype = s7[0]; var setBtype = s7[1]; // Max 21:04: the TYPE too
  // v55.83-RV (review #3) — the same rules as 💸 Bills: the price check is shown, a flagged bill needs a written resolution,
  // and every entry is saved as it is made (type / direction on the bill, ticks / notes as a draft)
  var s8 = useState(null); var pc = s8[0]; var setPc = s8[1];
  var s9 = useState(''); var res = s9[0]; var setRes = s9[1];
  var s10 = useState(''); var savedTxt = s10[0]; var setSavedTxt = s10[1];
  var sAR = useState({ open: false }); var ar = sAR[0]; var setAr = sAR[1]; // Max 7 Dec — vendor agreed to a lower amount
  var s11 = useState({}); var pn = s11[0]; var setPn = s11[1]; // v55.83-AEF — one note per issue
  var s12 = useState({}); var dec = s12[0]; var setDec = s12[1]; // v55.83-AEL — ✓ Validated / ✗ Disputed + why, per issue
  var tRef = useRef(null);
  var sChk = useState('idle'); var chk = sChk[0]; var setChk = sChk[1]; // idle → running → done | failed
  var sChkE = useState(''); var chkErr = sChkE[0]; var setChkErr = sChkE[1];
  var sLn = useState([]); var billLines = sLn[0]; var setBillLines = sLn[1];
  var sAt = useState(null); var billFile = sAt[0]; var setBillFile = sAt[1];
  var sWc = useState('loading'); var wcState = sWc[0]; var setWcState = sWc[1]; // weights: loading | ok | na (not in the check / not switched on) | failed
  // v55.83-AJH — "Who paid the extra?" is asked here too: this window validates the same bill with the same server rules
  var s13 = useState({}); var xa = s13[0]; var setXa = s13[1];
  var sSg = useState(''); var dirSuggest = sSg[0]; var setDirSuggest = sSg[1]; // Max 24 Dec — an inbound trucker's bill: Inbound is suggested, a person clicks it
  var sBn = useState(null); var billNow = sBn[0]; var setBillNow = sBn[1]; // the release #, reference and date of the bill: one bill can be for several releases
  var agreedNow = agreedBody(ar); var agreedTotal = agreedNow ? Number(String(agreedNow.amount).replace(/[$,]/g, '')) : 0;
  var xtra = billExtra({ bill_type: btype, shipment_direction: dir, total_amount: agreedTotal > 0 ? agreedTotal : p.total, price_check: pc && pc.check });
  var xq = useExtraContext(post, open ? p.billId : null, !!xtra);
  var typeRef = useRef(0);
  var wcKeyRef = useRef(0); // Codex 17:18: each check (open, reopen, ↻ again) gets a new key; an answer for an older key is ignored
  function post(body) {
    return hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: p.userId }, body, body && body.action === 'validate_bill' ? { agreed_reduction: agreedBody(ar) } : {}, body && body.action === 'validate_bill' && issueOpen ? { issue_decisions: dec } : {}, body && body.action === 'validate_bill' && xtra && xa.answer ? { extra_answer: xa, extra_cents: xtra.extraCents } : {})) }) // AJH: who paid the extra, with the extra on the screen // AEL: each issue's answer rides on the request too // Max 7 Dec — vendor agreed to a lower amount
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer (HTTP ' + r.status + ').' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  // Max 10 Dec: "When you validate now, it should also do the warehouse check as well before the user is able to validate it ... and then it
  // should go through the same process". Opening the window runs the Warehouse check for this one bill (bill_lines re-runs the Warehouse order /
  // shipping-cost check on the server; the Warehouse Check of weights loads in step 1). ✓ Mark validated stays off until it has run. Then the
  // same 4 steps as 💸 Bills. The server re-runs the order check again at validate_bill and refuses unanswered issues, as before.
  function runCheck() {
    wcKeyRef.current = wcKeyRef.current + 1; setWcState('loading'); // the weights are read again too (WarehouseCheckBox reloadKey)
    setChk('running'); setChkErr('');
    return post({ action: 'bill_lines', id: p.billId }).then(function (j) {
      if (!(j && j.ok)) { setChk('failed'); setChkErr((j && j.error) || 'the server did not answer'); return null; }
      setPc({ check: j.price_check, status: j.price_check_status, resolved: j.price_resolved_note });
      setBillLines(j.lines || []); setBillFile(j.attachment_path || null); setBillNow(j.bill || null); setChk('done');
      return j;
    });
  }
  function begin() {
    setOpen(true);
    runCheck().then(function (j) {
      if (!(j && j.ok)) { return; }
      if (!dir && j.default_direction) { setDir(j.default_direction); setSavedTxt('Pre-picked ' + j.default_direction + ' (this vendor’s bills are always ' + j.default_direction + ') — click the other to change'); } // RW
      setDirSuggest(j.suggested_direction || '');
      var dr = j.validation_draft || {};
      if (dr.checks) { setCk({ matches_records: dr.checks.matches_records === true, goods_received: dr.checks.goods_received === true, charges_accurate: dr.checks.charges_accurate === true }); }
      if (dr.notes) { setHow(dr.notes); } if (dr.price_resolution) { setRes(dr.price_resolution); } if (dr.price_notes && typeof dr.price_notes === 'object') { setPn(dr.price_notes); } if (dr.issue_decisions && typeof dr.issue_decisions === 'object') { setDec(dr.issue_decisions); }
      if (dr.extra_answer && typeof dr.extra_answer === 'object') { setXa(dr.extra_answer); }
      if (dr.at) { setSavedTxt('Picked up where ' + (dr.by_name || 'someone') + ' left off'); }
    });
  }
  if (!open) {
    return <div onClick={function (e) { e.stopPropagation(); }}><span className="text-[11px] font-extrabold" style={{ color: '#b91c1c' }}>⛔ not validated</span>
      {p.canValidate ? <button onClick={begin} className="ml-1 px-2 py-0.5 rounded text-[11px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>✓ Validate now</button>
        : <span className="ml-1 text-[10px]" style={{ color: '#64748b' }}>— validated in 💸 Bills by someone with “Add / change bills”</span>}</div>;
  }
  var all3 = ck.matches_records && ck.goods_received && ck.charges_accurate;
  var issueFlags = (pc && pc.check && pc.check.flags) || [];
  var issueOpen = !!(pc && pc.status === 'flagged' && issueFlags.length && (!pc.resolved || issueFlags.some(function (f) { return f.blocking; })));
  var issueMissing = issueOpen ? missingIssueDecisions(issueFlags, dec) : []; // AEL: every issue answered under it
  function keep(patch, now) {
    var body = Object.assign({ action: 'save_validation_progress', id: p.billId, draft: { checks: patch.ck || ck, notes: patch.how != null ? patch.how : how, price_resolution: patch.res != null ? patch.res : res, price_notes: patch.pn || pn, issue_decisions: patch.dec || dec, extra_answer: patch.xa || xa } }, patch.fields || {});
    if (tRef.current) { clearTimeout(tRef.current); }
    if (patch.fields) { typeRef.current = typeRef.current + 1; } var typeN = typeRef.current;
    var go = function () { setSavedTxt('Saving…'); post(body).then(function (j) { setSavedTxt(j && j.ok ? '✓ Saved' : '⛔ Not saved: ' + ((j && j.error) || 'error'));
      // v55.83-AJH: a new type or direction gives a new check (issues, estimate): show it now, not after a refused click. An older answer is ignored.
      if (j && j.ok && j.price_check && typeN === typeRef.current) { setPc(function (c0) { return { check: j.price_check, status: j.price_check.status, resolved: j.resolution_cleared ? null : c0 && c0.resolved }; }); } }); };
    if (now) { go(); } else { tRef.current = setTimeout(go, 700); }
  }
  var stillNeeded = [];
  var shipType = ['shipping', 'trucking', 'other_services', 'bonded_brokerage'].indexOf(btype) >= 0 && ['inbound', 'operational'].indexOf(dir) < 0;
  var weighs = !isServiceOnlyBill({ bill_type: btype, shipment_direction: dir }); // the same rule as 💸 Bills: never for a service / operational bill
  if (chk === 'idle' || chk === 'running') { stillNeeded.push('wait for the Warehouse check to finish (step 1)'); }
  if (chk === 'failed') { stillNeeded.push('the Warehouse check did not run — press ↻ Run the Warehouse check again (step 1)'); }
  var weightsOk = !weighs || wcState === 'ok' || wcState === 'na';
  if (weighs && wcState === 'loading') { stillNeeded.push('wait for the Warehouse Check of weights to load (step 1)'); }
  if (weighs && wcState === 'failed') { stillNeeded.push('the Warehouse Check of weights did not load, or its Recheck of the warehouse failed — press ↻ Run the Warehouse check again (step 1)'); }
  if (!btype) { stillNeeded.push('pick the TYPE of bill'); } if (!dir) { stillNeeded.push('mark it Inbound or Outbound'); }
  if (!all3) { stillNeeded.push('tick all three checks'); } if (!issueOpen && how.trim().length < 10) { stillNeeded.push('write HOW you verified it (10+ characters)'); } // AEL: with issues, the answers are the record
  issueMissing.forEach(function (m) { stillNeeded.push('issue “' + String(m.title).substring(0, 120) + '” — ' + m.why); });
  agreedMissing(ar, p.total).forEach(function (m) { stillNeeded.push(m); });
  var xNeed = chk === 'done' ? extraStillNeeded(xtra, xq.context, xa) : ''; if (xNeed) { stillNeeded.push(xNeed); }
  var missing = stillNeeded.join('; ');
  function box(k, label) {
    return <label key={k} className="flex items-center gap-1.5 text-[11px] py-0.5" style={{ color: '#0f172a', cursor: 'pointer' }}>
      <input type="checkbox" checked={!!ck[k]} onChange={function (e) { var n = Object.assign({}, ck); n[k] = e.target.checked; setCk(n); setErr(''); keep({ ck: n }, true); }} style={{ width: 15, height: 15 }} />{label}</label>;
  }
  function save() {
    if (missing) { setErr('To validate: ' + missing + '.'); return; }
    if (tRef.current) { clearTimeout(tRef.current); }
    setBusy(true);
    var pn = issueOpen ? decisionNotes(issueFlags, dec) : s11[0]; // AEL: the per-issue notes = the ✓ Validated answers
    var how = issueOpen ? '' : s3[0]; // AEL: no separate HOW box when every issue was answered (the server writes the record from the answers)
    var res = issueOpen ? composeResolution(issueFlags, pn) : s9[0]; // AEF: with issues open, the kept text is every issue with its note
    post(Object.assign(issueOpen ? { price_notes: pn } : {}, { action: 'validate_bill', id: p.billId, checks: ck, notes: how, shipment_direction: dir, bill_type: btype, price_resolution: res }))
      .then(function (j) {
        if (j && j.ok) { setOpen(false); if (p.onDone) { p.onDone(dir, btype); } }
        else { setErr((j && j.error) || 'Validation refused.'); if (j && j.price_flags) { setPc({ check: Object.assign({}, pc && pc.check, { status: 'flagged', flags: j.price_flags }), status: 'flagged' }); } else if (j && j.extra_needed && j.price_check) { setPc({ check: j.price_check, status: j.price_check.status, resolved: pc && pc.resolved }); } }
      }).finally(function () { setBusy(false); });
  }
  // v55.83-AEG (Max 7 Dec: "validate now should let me do it in a pop up window") — the same form, in a window over the wire. The wire
  // underneath is not touched: its ticks stay as they are, and the bill turns validated there as soon as this window saves.
  var form = <div onClick={function (e) { e.stopPropagation(); }} className="hub-light rounded-lg p-3" style={{ background: '#ffffff', border: '1px solid #cbd5e1', color: '#0f172a', minWidth: 300 }}>{/* AEL: light and calm (AEK contrast rule) */}
    {p.label && <div className="flex items-start justify-between gap-2 mb-1"><div className="text-[14px] font-extrabold" style={{ color: '#0f172a' }}>{'Validate ' + p.label}</div>
      <button onClick={function () { setOpen(false); setErr(''); }} className="px-3 py-1 rounded-lg text-[11px] font-extrabold" style={{ background: '#1e293b', color: '#ffffff' }}>✕ Close — what you entered is kept</button></div>}
    <div className="text-[11px] font-extrabold mb-0.5" style={{ color: '#334155' }}>Validate — only what you actually checked (audited with your name; saved as you go)</div>
    {/* Max 10 Dec — the same 4 steps as 💸 Bills; step 1 = the Warehouse check, run when this window opened */}
    <ValidateStepBar steps={[
      { n: 1, label: 'Warehouse check & what the Hub found', done: chk === 'done' && weightsOk && issueMissing.length === 0, detail: chk === 'failed' ? 'The check did not run — run it again' : chk !== 'done' ? 'Checking the Warehouse…' : (issueOpen ? (issueFlags.length - issueMissing.length) + ' of ' + issueFlags.length + ' issues answered' : 'No issues found') },
      { n: 2, label: 'Bill type & direction', done: !!(btype && dir), detail: [btype ? BILL_TYPE_LABEL[btype] : 'type?', dir ? BILL_DIRECTION_LABEL[dir] : 'direction?'].join(' · ') },
      { n: 3, label: 'Your three checks', done: !!all3, detail: [ck.matches_records, ck.goods_received, ck.charges_accurate].filter(Boolean).length + ' of 3 ticked' },
      { n: 4, label: 'Mark validated', done: false, detail: stillNeeded.length ? stillNeeded.length + ' thing(s) still needed' : 'Ready — press ✓ Mark validated' },
    ]} />
    <VStepHead n={1} title="Warehouse check — what the Hub found" hint="runs by itself when this window opens; answer every issue right under it" done={chk === 'done' && weightsOk && issueMissing.length === 0} />
    <div data-testid="wire-validate-check" className="flex flex-wrap items-center gap-2 text-[12px] mb-1" style={{ color: INK }}>
      {chk === 'done' ? <span style={{ color: '#065f46', fontWeight: 800 }}>✓ Warehouse check run just now for this bill</span>
        : chk === 'failed' ? <span style={{ color: '#b91c1c', fontWeight: 800 }}>{'⛔ The Warehouse check did not run: ' + chkErr}</span>
        : <span style={{ color: '#b45309', fontWeight: 800 }}>Checking this bill against the Warehouse…</span>}
      <button type="button" disabled={chk === 'running' || busy} onClick={function () { runCheck(); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#ffffff', color: '#1e293b', border: '1px solid #94a3b8', opacity: chk === 'running' ? 0.6 : 1 }}>↻ Run the Warehouse check again</button>
    </div>
    {shipType && billNow ? <div style={{ maxWidth: 900 }}><BillOrders api={post} mode="validate" bill={Object.assign({}, billNow, { id: p.billId, total_amount: p.total, bill_type: btype, shipment_direction: dir })} canManage={p.canValidate} onAdded={function () { runCheck(); }} /></div> : null}
    {shipType && chk === 'done' && pc && pc.check ? <div className="mb-1" style={{ maxWidth: 900 }}><ShipmentCompareTable check={pc.check} /></div> : null}
    {weighs ? <WarehouseCheckBox bill={{ id: p.billId }} reloadKey={wcKeyRef.current} onStart={function (k) { if (k === wcKeyRef.current) { setWcState('loading'); } }} onLoaded={function (j, st, k) { if (k === wcKeyRef.current) { setWcState(st); } }} /> : null}
    {weighs && wcState === 'failed' ? <div data-testid="wire-validate-weights-failed" className="text-[12px] font-extrabold mt-1" style={{ color: '#b91c1c' }}>⛔ The Warehouse Check of weights did not load, or its Recheck of the warehouse failed — press ↻ Run the Warehouse check again. ✓ Mark validated stays off until it answers.</div> : null}
    {/* v55.83-AEL — the issues as readable cards, each answered right under it (✓ Validated / ✗ Disputed + why) */}
    {issueOpen ? <div style={{ maxWidth: 900 }}><IssueDecisions flags={issueFlags} decisions={dec} legacyNotes={pn} meName={p.meName} disabled={busy} ruleNotes={(pc && pc.check && pc.check.notes) || []}
      onDraft={function (k, val) { var n2 = Object.assign({}, pn); n2[k] = val; setPn(n2); keep({ pn: n2 }); }}
      onDecide={function (k, d) { var n3 = Object.assign({}, dec); if (d) { n3[k] = d; } else { delete n3[k]; } setDec(n3); setErr(''); keep({ dec: n3 }, true); }}
      onDispute={function (f, k, note) {
        var already = Object.keys(dec).some(function (x) { return dec[x] && dec[x].decision === 'disputed'; });
        if (already) { return Promise.resolve({ ok: true }); } // the bill already has its one dispute ticket
        var plain = issuePlainTitle(f);
        return post({ action: 'dispute_bill', id: p.billId, reason: note + ' (issue: ' + plain + ')', issue: { key: k, code: f.code || '', title: plain, text: String(issueTitle(f)).substring(0, 300) } });
      }} /></div>
      : pc && pc.status === 'flagged' && <div style={{ maxWidth: 900 }}><PriceCheckBox check={pc.check} status="flagged" resolved={pc.resolved} /></div>}
    {chk === 'done' && (billFile || billLines.length > 0) ? <div data-testid="wire-validate-bill-and-charges" className="mt-2 grid grid-cols-1 lg:grid-cols-2 gap-3">
      <div><div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>The bill</div>{billFile ? <BillDocViewer bill={{ id: p.billId, attachment_path: billFile }} canManage={false} /> : <div className="text-[11px]" style={{ color: '#64748b' }}>No bill file attached.</div>}</div>
      <div><div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>The charges on it</div>{billLines.length ? <table className="w-full text-[11px]" style={{ color: INK }}><tbody>{billLines.map(function (l, li) { return <tr key={(l.id || '') + ':' + li} style={{ borderTop: '1px solid #e2e8f0' }}><td className="py-1 pr-2">{l.description || '—'}</td><td className="py-1 pr-2 text-right tabular-nums">{l.qty != null ? l.qty + (l.unit ? ' ' + l.unit : '') : ''}</td><td className="py-1 text-right tabular-nums">{l.amount != null ? '$' + fmt(l.amount) : ''}</td></tr>; })}</tbody></table> : <div className="text-[11px]" style={{ color: '#64748b' }}>No charges read from the bill yet.</div>}</div>
    </div> : null}
    {chk === 'done' ? <ExtraQuestion extra={xtra} context={xq.context} onReload={xq.reload} value={xa} disabled={busy} onChange={function (n) { setXa(n); setErr(''); keep({ xa: n }); }} /> : null}
    <VStepHead n={2} title="Bill type and direction" hint="pick one of each" done={!!(btype && dir)} />
    <div className="flex gap-1 my-1 flex-wrap">
      {BILL_TYPES.map(function (t) { var on = btype === t; return <button key={t} onClick={function () { setBtype(t); setErr(''); keep({ fields: { bill_type: t } }, true); }} className="px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: on ? '#7c2d12' : '#ffffff', color: on ? '#ffffff' : '#7c2d12', border: '1px solid ' + (on ? '#7c2d12' : (btype ? '#cbd5e1' : '#f87171')) }}>{BILL_TYPE_LABEL[t]}</button>; })}
    </div>
    <div className="flex gap-1 my-1">
      {BILL_DIRECTIONS.map(function (k) { return [k, BILL_DIRECTION_LABEL[k]]; }).map(function (o) { var on = dir === o[0]; return <button key={o[0]} onClick={function () { setDir(o[0]); setErr(''); keep({ fields: { shipment_direction: o[0] } }, true); }} className="px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: on ? '#1d4ed8' : '#ffffff', color: on ? '#ffffff' : '#1e3a8a', border: '1px solid ' + (on ? '#1d4ed8' : (dir ? '#cbd5e1' : '#f87171')) }}>{o[1]}</button>; })}
      <span className="text-[10px] self-center" style={{ color: '#78350f' }}>{!dir && dirSuggest === 'inbound' ? '(required) Suggested: Inbound. Click it to confirm, or pick another.' : '(required)'}</span>
    </div>
    <VStepHead n={3} title="Your three checks" hint="tick each one only if you did it" done={!!all3} />
    {box('matches_records', 'Matches our records (PO / shipment / order)')}{box('goods_received', 'Goods or services were received')}{box('charges_accurate', 'Charges are accurate and legitimate')}
    {!issueOpen && <input value={how} onChange={function (e) { setHow(e.target.value); setErr(''); keep({ how: e.target.value }); }} placeholder="HOW did you verify it? (required)" className="w-full mt-1 px-1.5 py-1 rounded border text-[11px] nt-light" style={{ color: '#0f172a', background: '#ffffff', borderColor: how.trim().length < 10 ? '#f87171' : '#cbd5e1' }} />}
    <AgreedReductionFields value={ar} onChange={function (n) { setAr(n); setErr(''); }} total={p.total} />
    <VStepHead n={4} title="Mark validated" hint="when steps 1–3 are done" done={false} />
    {stillNeeded.length > 0 && <div className="mt-1 rounded px-2 py-1 text-[11px]" style={{ background: '#fff7ed', border: '1px solid #fdba74', color: '#7c2d12' }}><b>{'Still needed (' + stillNeeded.length + '):'}</b><ul className="list-disc ml-4">{stillNeeded.map(function (t, i) { return <li key={i}>{t}</li>; })}</ul></div>}
    <div className="flex gap-1 mt-1 items-center">
      <button onClick={save} disabled={busy || chk !== 'done' || !weightsOk} title={missing ? 'Still needed: ' + missing : ''} className="px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: missing ? '#94a3b8' : '#047857', color: '#ffffff' }}>{busy ? 'Saving…' : '✓ Mark validated'}</button>
      <button onClick={function () { setOpen(false); setErr(''); }} className="px-2 py-1 rounded text-[11px] font-bold" style={{ background: '#e2e8f0', color: '#334155' }}>close — finish later</button>
      {savedTxt && <span className="text-[10px] font-bold" style={{ color: /^⛔/.test(savedTxt) ? '#b91c1c' : '#065f46' }}>{savedTxt}</span>}
    </div>
    {err && <div className="mt-1 text-[11px] font-extrabold" style={{ color: '#b91c1c' }}>⛔ {err}</div>}
  </div>;
  var popup = <div onClick={function (e) { e.stopPropagation(); }} role="dialog" aria-modal="true" aria-label={'Validate ' + (p.label || 'bill')} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 12px', overflowY: 'auto' }}>
    <div style={{ width: 'min(1000px, 100%)', background: '#ffffff', borderRadius: 12, boxShadow: '0 20px 50px rgba(0,0,0,0.35)' }}>{form}</div></div>;
  return <div onClick={function (e) { e.stopPropagation(); }}><span className="text-[11px] font-extrabold" style={{ color: '#b45309' }}>✎ being validated in the window…</span>
    {typeof document !== 'undefined' ? createPortal(popup, document.body) : popup}</div>;
}

// v55.83-RY (Max, Nov 10 00:11: "should be able to view when you are signing off on a wire. you should be able to view each bill
// and close the bill as you check before you approve it and sign it") — the bill itself, opened from the wire: the document,
// every fact, its lines (cost + commission), its price check and who validated it; "✓ Checked — close" records it.
function BillReviewModal(p) {
  var l = p.line || {}; var b = l.bill || {};
  var s1 = useState(null); var docUrl = s1[0]; var setDocUrl = s1[1];
  var s2 = useState(''); var docErr = s2[0]; var setDocErr = s2[1];
  var s3 = useState(false); var busy = s3[0]; var setBusy = s3[1];
  useEffect(function () {
    setDocUrl('');
    setDocErr('');
    if (!b.attachment_path) { return undefined; }
    var alive = true; var path = String(b.attachment_path); var priv = path.indexOf('pv/') === 0;
    supabase.storage.from(priv ? 'bills-private' : 'attachments').createSignedUrl(path, 3600).then(function (r) {
      if (!alive) { return; }
      var u = r && r.data && r.data.signedUrl;
      if (u) { setDocUrl(u); }
      else { setDocErr('The bill document could not be opened (' + ((r && r.error && r.error.message) || 'no link') + ').'); }
    }).catch(function (e) { if (alive) { setDocErr('The bill document could not be opened (' + ((e && e.message) || 'error') + ').'); } });
    return function () { alive = false; };
  }, [b.attachment_path]); // eslint-disable-line
  function billsApi(payload) {
    return hubFetch('/api/accounting/bills', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: p.userId }, payload)) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer (HTTP ' + r.status + ').' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  var isPdf = /\.pdf($|\?)/i.test(String(b.attachment_path || ''));
  var before = l.other_payments || [];
  function fact(k, v, warn) { return <div className="flex gap-2 text-[12px] py-0.5" style={{ borderBottom: '1px solid #f1f5f9' }}><span className="w-36 shrink-0" style={{ color: MUTED }}>{k}</span><span className="font-bold" style={{ color: warn ? '#b91c1c' : INK }}>{v}</span></div>; }
  return <div onClick={p.onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.6)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px 12px', overflowY: 'auto' }}>
    <div onClick={function (e) { e.stopPropagation(); }} className="nt-paper rounded-2xl p-4" style={{ width: 'min(1250px, 100%)', border: '2px solid #4f46e5' }}>
      <div className="flex gap-2 items-center flex-wrap mb-3">
        <div className="text-[16px] font-extrabold" style={{ color: INK }}>{(b.vendor_name || '?') + ' · bill ' + (b.bill_number || '—') + ' · $' + fmt(l.amount) + ' on this wire'}</div>
        {p.reviewedByMe && <span className="px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: '#dcfce7', color: '#14532d' }}>✓ you checked it</span>}
        <div className="flex-1" />
        {p.canReview && !p.reviewedByMe && <button disabled={busy} onClick={function () { setBusy(true); Promise.resolve(p.onReviewed()).finally(function () { setBusy(false); }); }} className="px-4 py-2 rounded-lg text-[13px] font-extrabold" style={{ background: '#047857', color: '#ffffff' }}>{busy ? 'Saving…' : '✓ I checked this bill — close'}</button>}
        <button onClick={p.onClose} className="px-3 py-2 rounded-lg text-[12px] font-extrabold" style={{ background: '#ffffff', color: SUB, border: '1px solid #cbd5e1' }}>✕ Close</button>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)' }}>
        <div className="rounded-xl overflow-hidden" style={{ border: '1px solid #e2e8f0', background: '#f8fafc', minHeight: 420 }}>
          {!b.attachment_path ? <div className="p-6 text-[13px] font-bold" style={{ color: '#b45309' }}>No vendor document is attached to this bill.{/^Created from Nextrade\b/i.test(b.notes || '') ? ' See the Nextrade bank-feed details under Notes.' : ''}</div>
            : docErr ? <div className="p-6 text-[13px] font-bold" style={{ color: '#b91c1c' }}>{docErr}</div>
            : !docUrl ? <div className="p-6 text-[12px]" style={{ color: MUTED }}>Loading the bill…</div>
            : isPdf ? <iframe title="bill" src={docUrl} style={{ width: '100%', height: 720, border: 0, background: '#ffffff' }} />
            : <img alt="bill" src={docUrl} style={{ width: '100%', display: 'block', background: '#ffffff' }} />}
          {docUrl && <div className="px-3 py-1.5 text-[11px]" style={{ borderTop: '1px solid #e2e8f0' }}><a href={docUrl} target="_blank" rel="noreferrer" className="underline font-bold" style={{ color: '#1d4ed8' }}>open the document in a new tab</a></div>}
        </div>
        <div>
          <div className="rounded-xl p-3 mb-2" style={{ border: '1px solid #e2e8f0', background: '#ffffff' }}>
            {fact('Vendor', b.vendor_name || '—')}{fact('Bill #', b.bill_number || 'missing', !b.bill_number)}{fact('Bill date', b.bill_date || 'missing', !b.bill_date)}{fact('Due', b.due_date || '—')}
            {fact('Type', BILL_TYPE_LABEL[b.bill_type] || 'not set', !b.bill_type)}{fact('In / Out', BILL_DIRECTION_LABEL[b.shipment_direction] ? BILL_DIRECTION_LABEL[b.shipment_direction] : 'not set', !b.shipment_direction)}
            {fact('Release #', b.release_number || (b.shipment_direction === 'outbound' ? 'MISSING (outbound needs one)' : '—'), b.shipment_direction === 'outbound' && !b.release_number)}
            {fact('Reference', b.other_reference || (b.shipment_direction === 'inbound' ? 'MISSING (inbound needs one)' : '—'), b.shipment_direction === 'inbound' && !b.other_reference)}
            {fact('Bill total', '$' + fmt(b.total_amount))}{fact('Paid before', before.length ? before.map(function (o) { return '$' + fmt(o.amount) + ' ' + (o.paid_date || '') + ' (' + o.label + ')'; }).join('; ') : 'nothing', before.length > 0)}
            {fact('On this wire', '$' + fmt(l.amount))}{fact('Category', b.category ? String(b.category).replace(/_/g, ' ') : '—')}
            {fact('Validated', b.validation_status === 'validated' ? '✓ ' + String(b.validated_at || '').substring(0, 10) + (b.validation_notes ? ' — “' + b.validation_notes + '”' : '') : 'NOT validated', b.validation_status !== 'validated')}
            {b.notes ? fact('Notes', b.notes) : null}
          </div>
          <BillLinesPanel bill={b} api={billsApi} toast={p.toast} canManage={false} />
        </div>
      </div>
      {p.canReview && !p.reviewedByMe && <div className="mt-3 text-[11px]" style={{ color: MUTED }}>“✓ I checked this bill” is recorded with your name for this exact wire. If the wire changes, the bills must be checked again before signing.</div>}
    </div>
  </div>;
}

function Btn(p) {
  var col = p.color || '#1e293b';
  return <button onClick={p.onClick} disabled={p.disabled} title={p.title} className={'rounded-lg font-extrabold disabled:opacity-40 ' + (p.big ? 'px-4 py-2 text-[13px]' : 'px-3 py-1.5 text-[12px]')}
    style={p.light ? { background: '#ffffff', color: SUB, border: '1px solid #cbd5e1' } : { background: col, color: '#ffffff' }}>{p.children}</button>;
}

// v55.83-RZ (Max 00:20: "for those bills paid prior to this function — retroactively — we should be able to update the date of the
// wire and you will look for the actual wire that was sent for that set of bills ... and match them") — super admin only
function PastWireForm(p) {
  var past = p.past; var setPast = p.setPast; var payees = p.payees;
  function set(k, v) { var o = {}; o[k] = v; o.err = ''; setPast(Object.assign({}, past, o)); }
  var picksN = Object.keys(past.picks).length; var sum = 0; Object.keys(past.picks).forEach(function (k) { sum += Number(String(past.picks[k] || '').replace(/,/g, '')) || 0; });
  var vendorPicked = null; if (past.kind === 'vendor' && past.bills) { past.bills.forEach(function (b) { if (past.picks[b.id] != null && !vendorPicked) { vendorPicked = b.vendor_name; } }); }
  return <div className="rounded-xl p-3 mb-3" style={{ background: '#f8fafc', border: '2px solid #0f766e' }}>
    <div className="flex items-center gap-2 mb-1"><div className="text-[14px] font-extrabold" style={{ color: INK }}>🕘 Record a wire that was sent before the Hub had wires</div><div className="flex-1" /><Btn light onClick={function () { setPast(null); }}>Close</Btn></div>
    <div className="text-[12px] mb-2" style={{ color: SUB }}>First pick who actually paid the vendor. <b>A vendor directly</b>: we wired the vendor from our own bank — tick the bills and roughly when, and the Hub finds that money-out in the bank (a week either side; up to $100 more is accepted as an extra charge) and records the bills PAID. No signatures; your reason is kept in the history. <b>A company paid for us</b>: the vendor was paid by that company out of money we had already sent it, so our bank only shows the money we sent the company — you pick that transfer and tick the bills it covered.</div>
    <div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>1 · Who got the money?</div>
    <div className="flex gap-2 flex-wrap mb-2">
      <button onClick={function () { p.onPick('vendor', ''); }} className="rounded-lg px-3 py-2 text-[12px] font-extrabold" style={{ background: past.kind === 'vendor' ? '#0f766e' : '#ffffff', color: past.kind === 'vendor' ? '#ffffff' : INK, border: '1px solid #94a3b8' }}>🧾 A vendor directly<div className="text-[10px] font-bold" style={{ opacity: 0.85 }}>we wired the vendor from our own bank</div></button>
      {/* v55.83-SV (Max, Nov 16: "how to send a previous wire sent thru RTM? makes 0 sense") — the companies are choices again. They open the steps for
          bills a company paid FOR us out of money we had already sent it (two signatures) — never the no-signature past wire. */}
      {(payees.parties || []).filter(function (x) { return !movedToRtmWires(x); }).map(function (x) {
        var k = x.kind === 'affiliate' ? 'affiliate' : 'service_provider';
        return <button key={x.name} onClick={function () { p.onParty(k, x.name); }} className="rounded-lg px-3 py-2 text-[12px] font-extrabold text-left" style={{ background: '#ffffff', color: INK, border: '1px solid #94a3b8' }}>{'🏢 ' + x.name + ' paid the vendors for us'}<div className="text-[10px] font-bold" style={{ color: SUB }}>{'out of money we had already sent to ' + x.name}</div></button>;
      })}
    </div>
    <RtmMovedNote parties={payees.parties} onOpen={p.onOpenRtmWires} />
    {past.kind && <div>
      <div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>2 · The bills that wire paid (change the amount for a part payment)</div>
      {!past.bills ? <div className="text-[12px]" style={{ color: MUTED }}>Loading the open bills…</div> : past.bills.length === 0 ? <div className="text-[12px]" style={{ color: SUB }}>No open bills for this choice.</div>
        : <div className="overflow-x-auto rounded-lg mb-2" style={{ border: '1px solid #e2e8f0', maxHeight: 320, overflowY: 'auto' }}><table className="w-full text-[12px]"><tbody style={{ color: INK }}>
          {past.bills.map(function (b) {
            var on = past.picks[b.id] != null; var off = (past.kind === 'vendor' && vendorPicked && b.vendor_name !== vendorPicked && !on);
            return <tr key={b.id} style={{ borderTop: '1px solid #f1f5f9', background: on ? '#ecfdf5' : '#ffffff', opacity: off ? 0.45 : 1 }}>
              <td className="px-2 py-1.5"><input type="checkbox" checked={on} disabled={off} onChange={function () { var pk = Object.assign({}, past.picks); if (on) { delete pk[b.id]; } else { pk[b.id] = String(b.open); } set('picks', pk); }} style={{ width: 16, height: 16 }} /></td>
              <td className="px-2 py-1.5 font-bold">{b.vendor_name}<div className="text-[10px]" style={{ color: MUTED }}>{'Bill ' + (b.bill_number || '—') + ' · ' + (b.bill_date || '') + (b.release_number ? ' · rel ' + b.release_number : '') + (b.on_package ? ' · ' + b.on_package + ' already — left for this wire: $' + fmt(b.open) : '')}</div></td>
              <td className="px-2 py-1.5 text-right tabular-nums" style={{ color: SUB }}>{'open $' + fmt(b.open)}</td>
              <td className="px-2 py-1.5 text-right">{on ? <input value={past.picks[b.id]} onChange={function (e) { var pk = Object.assign({}, past.picks); pk[b.id] = e.target.value; set('picks', pk); }} className={inp} style={Object.assign({ width: 110, textAlign: 'right' }, inpS)} /> : null}</td></tr>;
          })}</tbody></table></div>}
      <div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>{'3 · When and why' + (picksN ? ' — ' + picksN + ' bill(s), $' + fmt(sum) : '')}</div>
      <div className="flex gap-2 items-center flex-wrap">
        <label className="text-[12px] font-bold" style={{ color: SUB }}>Sent about <input type="date" value={past.date} onChange={function (e) { set('date', e.target.value); }} className={inp} style={inpS} /></label>
        <input value={past.ref} onChange={function (e) { set('ref', e.target.value); }} placeholder="bank wire reference (optional)" className={inp} style={Object.assign({ width: 200 }, inpS)} />
        <input value={past.reason} onChange={function (e) { set('reason', e.target.value); }} placeholder="what this was (e.g. June wire to RTM for these NexPac bills)" className={inp} style={Object.assign({ flex: '1 1 280px' }, inpS)} />
        <Btn big color="#0f766e" onClick={p.onSave} disabled={p.busy}>{p.busy ? 'Working…' : '🕘 Record it & find it in the bank'}</Btn>
      </div>
    </div>}
    {past.err && <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#b91c1c', border: '1px solid #fca5a5' }}>{'⛔ ' + past.err}</div>}
  </div>;
}

export default function WirePackagesPanel(props) {
  var userProfile = props.userProfile; var toast = props.toast; var perms = props.perms || {};
  var billsSeq = useRef(0);
  var a1 = useState(null); var list = a1[0]; var setList = a1[1];
  var a2 = useState(false); var busy = a2[0]; var setBusy = a2[1];
  var a3 = useState('open'); var fSt = a3[0]; var setFSt = a3[1];
  var a4 = useState(null); var det = a4[0]; var setDet = a4[1];
  var a5 = useState(null); var ed = a5[0]; var setEd = a5[1];
  var a6 = useState(null); var payees = a6[0]; var setPayees = a6[1];
  var a7 = useState(''); var note = a7[0]; var setNote = a7[1];
  var a8 = useState({ date: localToday(), ref: '', file: null, path: null, read: null, reading: false, typed: {} }); var sendF = a8[0]; var setSendF = a8[1];
  var a9 = useState(null); var cands = a9[0]; var setCands = a9[1];
  var a10 = useState(''); var ovr = a10[0]; var setOvr = a10[1];
  var a11 = useState({ ticks: {}, date: '', ref: '', file: null }); var proofF = a11[0]; var setProofF = a11[1];
  var a12 = useState(''); var q = a12[0]; var setQ = a12[1];
  var a13 = useState({}); var relDraft = a13[0]; var setRelDraft = a13[1];
  var a14 = useState(false); var showMore = a14[0]; var setShowMore = a14[1];
  var a15 = useState(null); var setup = a15[0]; var setSetup = a15[1];
  var a16 = useState({}); var ovrDraft = a16[0]; var setOvrDraft = a16[1];
  var a17 = useState(null); var delAsk = a17[0]; var setDelAsk = a17[1];
  var a19 = useState(null); var dateAsk = a19[0]; var setDateAsk = a19[1]; // RZ — correcting the sent date
  var a19w = useState(null); var wireDateAsk = a19w[0]; var setWireDateAsk = a19w[1]; // WV — changing the wire date of a wire not sent yet
  var a22 = useState(null); var vCopy = a22[0]; var setVCopy = a22[1];     // SQ — attaching the company's wire copy for one vendor
  var a21 = useState(null); var feeAsk = a21[0]; var setFeeAsk = a21[1];   // SP — changing the service fee of a sent request
  var a20 = useState(null); var past = a20[0]; var setPast = a20[1];         // RZ — recording a wire sent before the Hub had wires
  var a24 = useState(false); var manualProof = a24[0]; var setManualProof = a24[1]; // ABK — a vendor wire: the by-hand proof form, opened on request
  var a23 = useState(false); var inboxOpen = a23[0]; var setInboxOpen = a23[1]; // XC — the bank-confirmation inbox shown above the list
  var a18 = useState(null); var viewLine = a18[0]; var setViewLine = a18[1]; // RY — the bill opened from the wire // v55.83-RO — the delete / undo question, inline // v55.83-RL — reasons being typed, per check
  var [scopedDraft, setScopedDraft] = useState(null);

  // v55.83-RJ (review gap 9) — every call returns an answer object; a timeout / non-JSON reply becomes a readable error, never a frozen screen
  function api(payload) {
    return hubFetch('/api/accounting/wire-packages', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ user_id: userProfile && userProfile.id, work_feed: props.workFeed }, payload)) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server did not answer properly (HTTP ' + r.status + '). Reload and check the wire list before trying again.' }; }); })
      .catch(function (e) { return { ok: false, error: 'Could not reach the server (' + ((e && e.message) || 'network') + ').' }; });
  }
  function load() { api({ action: 'list' }).then(function (j) { if (j && j.ok) { setList(j.packages || []); (j.auto_matched || []).forEach(function (m) { toast.success('🔗 ' + m.label + ' found in the bank — ' + m.bills_paid + ' bill(s) now PAID' + (m.bank_fee ? ' (extra charge $' + fmt(m.bank_fee) + ')' : '') + '.'); });
    if (j.auto_close_skipped) { toast.error('The Hub could not finish looking for approved wires in the bank this time — nothing was closed by itself. It tries again on the next bank sync.'); } // ACT
    (j.auto_closed || []).forEach(function (m) { toast.success('✅ ' + m.label + ' found in the bank — marked sent (' + m.sent_date + '), ' + m.bills_paid + ' bill(s) now PAID' + (m.bank_fee ? ' (extra charge $' + fmt(m.bank_fee) + ')' : '') + '. Nothing to enter.'); }); } else { setList([]); if (j && j.error) { toast.error(j.error); } } }).catch(function () { setList([]); }); }
  function open(id) {
    setBusy(true); setNote(''); setCands(null); setOvr(''); setRelDraft({}); setDelAsk(null); setDateAsk(null); setFeeAsk(null); setVCopy(null);
    api({ action: 'get', id: id }).then(function (j) {
      if (j && j.ok) { setDet(j); setEd(null); setProofF({ ticks: {}, date: '', ref: '', file: null }); setSendF({ pkgId: j.package.id, date: sendDateFor(j.package), ref: '', file: null, path: null, read: null, reading: false, typed: {} }); setWireDateAsk(null); setManualProof(false); if (j.package.raw_status === 'sent' || (j.package.status === 'ready_to_send' && j.package.bank_auto)) { loadCands(id); } }
      else { toast.error((j && j.error) || 'Could not open the wire.'); }
    }).finally(function () { setBusy(false); });
  }
  function act(payload, okMsg, after) {
    setBusy(true);
    return api(payload).then(function (j) {
      if (j && j.ok) {
        if (payload.action === 'signoff' && j.approved || ['mark_sent', 'attach'].includes(payload.action) && j.bills_paid > 0) {
          notifyKtcExpensesChanged(null, null, true);
        }
        if (okMsg) { toast.success(typeof okMsg === 'function' ? okMsg(j) : okMsg); } load(); if (after) { after(j); } else if (payload.id) { open(payload.id); }
      }
      else { toast.error((j && j.error) || 'That did not work.'); }
      return j;
    }).finally(function () { setBusy(false); });
  }
  function upload(file, pkgId) {
    var safe = String(file.name || 'proof').replace(/[^a-zA-Z0-9._-]/g, '_').substring(0, 60);
    var path = 'pv/wire-' + pkgId + '-' + Date.now() + '-' + safe;
    return supabase.storage.from('bills-private').upload(path, file, { upsert: false }).then(function (r) {
      if (r && r.error) { throw new Error('Upload failed: ' + r.error.message); }
      return { path: path, name: file.name };
    });
  }
  function openFile(path) {
    var w = null; try { w = window.open('', '_blank'); } catch (eW) { w = null; } // RV (review #10) — opened inside the click
    supabase.storage.from('bills-private').createSignedUrl(path, 3600).then(function (r) {
      var u = r && r.data && r.data.signedUrl; if (u) { if (w) { w.location.href = u; } else { window.location.assign(u); } } else { if (w) { w.close(); } toast.error('Could not open the file.'); }
    });
  }
  // ── step 1 + 2: the new / change form
  function withPayees(fn) {
    if (payees) { fn(payees); return; }
    setBusy(true);
    api({ action: 'payees' }).then(function (j) { if (j && j.ok) { setPayees(j); fn(j); } else { toast.error((j && j.error) || 'Could not load who wires can go to.'); } }).finally(function () { setBusy(false); });
  }
  function startNew() { withPayees(function () { setDet(null); setQ(''); setEd({ id: null, kind: null, payee: '', fee: '', fee_note: '', memo: '', picks: {}, bills: null, fundId: null, fund: null, planned: '' }); }); }
  function startChange(existing) {
    withPayees(function () {
      var p = existing.package; var picks = {}; var info = {};
      existing.lines.forEach(function (l) { picks[l.bill_id] = String(l.amount); info[l.bill_id] = l; });
      var selected = scopedDraft && scopedDraft.id === p.id ? scopedDraft : null;
      setQ('');
      setEd({ id: p.id, kind: p.payee_kind, payee: p.payee_kind === 'vendor' ? '' : p.payee_name, fee: p.fee_amount ? String(p.fee_amount) : '', fee_note: p.fee_note || '', memo: p.memo || '', picks: picks, bills: null, lineInfo: info, fundId: p.funding_txn_id || null, fund: null, planned: p.planned_send_date || '', scope: selected?.scope, scopeBills: selected?.scopeBills, presetLabel: selected?.presetLabel });
      loadBills(p.payee_kind, p.payee_kind === 'vendor' ? '' : p.payee_name, p.id);
      if (p.payee_kind !== 'vendor') { loadFunding(p.payee_kind, p.payee_name); }
    });
  }
  function pickPayee(kind, name) {
    setEd(Object.assign({}, ed, { kind: kind, payee: name, picks: {}, bills: null, fee: kind !== 'vendor' ? ed.fee : '', fillMsg: null, fillVendors: [], fundId: null, fund: null, onlyTheirs: undefined, shut: {}, presetBill: null, presetBills: null, presetLabel: "", presetMsg: null }));
    loadBills(kind, name, ed.id);
    if (kind !== 'vendor') { loadFunding(kind, name); }
  }
  // v55.83-SP — the transfers already sent to this company that still have money on them
  function loadFunding(kind, payee) {
    api({ action: 'funding_lines', payee_name: payee }).then(function (j) {
      setEd(function (e) {
        if (!e || e.kind !== kind || String(e.payee || '') !== String(payee || '')) { return e; }
        return Object.assign({}, e, { fund: (j && j.ok) ? (j.lines || []) : [], fundErr: (j && j.ok) ? '' : ((j && j.error) || 'Could not load the transfers.') });
      });
    });
  }
  function fundWaiting(x) { return !!x && x.status !== undefined && x.status !== null && x.confirmed !== true; } // v55.83-WF
  function fundLine() { return (ed && ed.fundId && (ed.fund || []).filter(function (x) { return x.id === ed.fundId; })[0]) || null; }
  function fillToLeft() {
    var fl = fundLine(); if (!fl) { return; }
    var f = fillToAmount(ed.bills || [], String(fl.remaining), { fee: ed.fee, vendors: ed.fillVendors || [] });
    if (!f.ok) { setEd(Object.assign({}, ed, { target: String(fl.remaining), fillMsg: { bad: true, text: f.error } })); return; }
    var text = f.count + ' bill(s) chosen, oldest due first — bills $' + fmt(f.bills_total) + (f.fee > 0 ? ' + service fee $' + fmt(f.fee) : '') + ' = $' + fmt(f.total) + ' of the $' + fmt(fl.remaining) + ' left on the transfer.'
      + (f.partial ? ' ' + f.partial.vendor_name + ' ' + (f.partial.bill_number || '') + ' is paid in part: $' + fmt(f.partial.paid) + ' of $' + fmt(f.partial.of) + '.' : '')
      + (f.short > 0.005 ? ' Not enough validated bills yet: $' + fmt(f.short) + ' stays on the transfer, waiting for bills (or raise the service fee to use it).' : '');
    setEd(Object.assign({}, ed, { target: String(fl.remaining), picks: f.picks, fillMsg: { bad: false, text: text } }));
  }
  function loadBills(kind, payee, pkgId) {
    var seq = ++billsSeq.current;
    api({ action: 'open_bills', payee_kind: kind, payee_name: payee, package_id: pkgId }).then(function (j) {
      var current = true;
      setEd(function (e) {
        if (!isCurrentBillsReply(e, kind, payee, seq, billsSeq.current)) { current = false; return e; } // review gap 10 + Codex 3 Dec: an older same-payee answer never fills a newer preset
        var bills = (j && j.ok) ? j.bills : [];
        if (e.scope) {
          var byId = new Map(bills.map(function (b) { return [String(b.id), b]; }));
          bills = e.scope.map(function (id) { return byId.get(String(id)); }).filter(Boolean);
        }
        var nx = Object.assign({}, e, { bills: bills, picks: (j && j.ok) ? validatedPicks(e.picks, bills) : e.picks, nextradeErr: (j && j.ok && j.nextrade_check_error) || '', billsError: j && j.ok ? '' : (j && j.error) || 'Could not load the bills.' });
        // v55.83-XX — opened from 🟦 Nextrade bills → Pay ▸: tick that one bill for what is still owed (never the transfer); else say why
        // Nextrade section (3 Dec) — Pay ▸ on a whole category / vendor group: every bill of it ticked for what is still owed; the ones that
        // could not be ticked are said, with the reason (same rules as one bill). Never the transfer.
        if (e.presetBills && j && j.ok) {
          var result = presetPickMany(nx.picks, bills, e.scope);
          nx.picks = e.presetAmounts ? Object.fromEntries(result.ticked
            .filter(function (bill) { return Object.hasOwn(e.presetAmounts, bill.id); })
            .map(function (bill) { return [bill.id, e.presetAmounts[bill.id]]; })) : result.picks;
          if (result.skipped.length) {
            nx.presetMsg = { bad: true, text: result.skipped.length + ' of the selected bills could not be ticked. ' +
              [...new Set(result.skipped.map(function (bill) { return bill.why; }))].join(' ') };
          }
          nx.presetBills = null;
        }
        if (e.presetBill && j && j.ok) { var pp = presetPick(nx.picks, nx.bills, e.presetBill); nx.picks = pp.picks; nx.presetBill = null; nx.presetMsg = pp.ticked ? { bad: false, text: (pp.bill.vendor_name || 'The bill') + ' ' + (pp.bill.bill_number || '') + ' is ticked for $' + fmt(pp.bill.open) + '. Pick the KTC transfer to NextTrade it is paid from (below), or leave it as an ordinary wire, then Save & check.' } : { bad: true, text: pp.why } }
        return nx;
      });
      if (current && !(j && j.ok)) { toast.error((j && j.error) || 'Could not load the bills.'); }
    });
  }
  // v55.83-XX (Max, 23 Nov: Nextrade bills "will be available for only Nextrade payments wires") — 🟦 Nextrade bills → Pay ▸ → "From a KTC
  // transfer to NextTrade" lands here: a NEW wire to NextTrade Industries with that bill ticked. The transfer is NOT picked for the person.
  // v55.83-AAA — 📋 My work feed: "Open it →" on a wire opens that wire's details here (read only; the same open() as clicking it)
  var openWireN = props.openWire ? props.openWire.n : 0;
  useEffect(function () { var ow = props.openWire; if (ow && ow.id) { open(ow.id); } }, [openWireN]); // eslint-disable-line react-hooks/exhaustive-deps
  var presetN = props.preset ? props.preset.n : 0;
  useEffect(function () {
    var pr = props.preset; var many = pr && Array.isArray(pr.bill_ids) && pr.bill_ids.length ? pr.bill_ids : null;
    if (!pr || (!pr.bill_id && !many)) { return; }
    withPayees(function (pj) {
      var hit = null; ((pj && pj.parties) || []).forEach(function (p) { if (!hit && p.kind === 'affiliate' && (!pr.payee || String(p.name).toLowerCase() === String(pr.payee).toLowerCase())) { hit = p; } });
      if (!hit) { toast.error('NextTrade Industries is not set up as a paid-through company — open ＋ New wire by hand.'); return; }
      setDet(null); setQ('');
      var scope = many ? Array.from(new Set(many)) : null;
      setEd({ id: null, kind: 'affiliate', payee: hit.name, fee: '', fee_note: '', memo: '', picks: {}, bills: null, fundId: null, fund: null, planned: '', presetBill: many ? null : pr.bill_id, presetBills: scope, presetAmounts: pr.selected_picks, presetLabel: pr.group_label || '', presetMsg: null, scope: scope, scopeBills: pr.selected_bills || [], onlyTheirs: undefined, shut: {} });
      loadBills('affiliate', hit.name, null); loadFunding('affiliate', hit.name);
    });
  }, [presetN]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-SC — "build a wire for a certain amount": the Hub ticks validated bills (oldest due first) and pays the last one in part
  function fillWire() {
    var fv = ed.fillVendors || [];
    if (ed.kind === 'vendor' && fv.length !== 1) { setEd(Object.assign({}, ed, { fillMsg: { bad: true, text: 'A wire straight to a vendor pays one vendor — choose exactly one vendor above.' } })); return; }
    var f = fillToAmount(ed.bills || [], ed.target, { fee: ed.kind !== 'vendor' ? ed.fee : 0, vendors: fv });
    if (!f.ok) { setEd(Object.assign({}, ed, { fillMsg: { bad: true, text: f.error } })); return; }
    var text = f.count + ' bill(s) chosen, oldest due first — bills $' + fmt(f.bills_total) + (f.fee > 0 ? ' + service fee $' + fmt(f.fee) : '') + ' = $' + fmt(f.total) + '.'
      + (f.partial ? ' ' + f.partial.vendor_name + ' ' + (f.partial.bill_number || '') + ' is paid in part: $' + fmt(f.partial.paid) + ' of $' + fmt(f.partial.of) + '.' : '')
      + (f.short > 0.005 ? ' There are not enough validated bills: $' + fmt(f.short) + ' short of the amount.' : '') + ' Change any tick or amount below before saving.';
    setEd(Object.assign({}, ed, { picks: f.picks, fillMsg: { bad: f.short > 0.005, text: text } }));
  }
  // Max 10 Dec ("i am not able to select multiple validated bills..only one") — make this direct wire the given vendor's; other ticks come off
  function switchVendor(vendor, tick) {
    var sw = switchWireVendor(ed.bills || [], ed.picks, vendor);
    var pk = sw.picks; if (tick && wireReady(tick)) { pk = Object.assign({}, pk); pk[tick.id] = String(tick.open); }
    var words = sw.dropped.map(function (b) { return b.vendor_name + ' bill ' + (b.bill_number || '—'); }).join(', ');
    var text = 'This wire is now for ' + vendor + ' — tick as many of its validated bills as you need.' + (words ? ' Unticked ' + words + ' (a wire straight to a vendor pays one vendor).' : '');
    setEd(Object.assign({}, ed, { fillVendors: [vendor], picks: pk, fillMsg: { bad: false, text: text } }));
    if (words) { toast.success(text); }
  }
  function togglePick(b) {
    if (!wireReady(b)) { return; }
    var pk = Object.assign({}, ed.picks);
    if (pk[b.id] != null) { delete pk[b.id]; } else { pk[b.id] = String(b.open); }
    setEd(Object.assign({}, ed, { picks: pk }));
  }
  // v55.83-RL — save the release # / reference / inbound-outbound of a bill, then refresh where it shows
  function saveField(billId, field, value, done) {
    var v = String(value == null ? '' : value).trim();
    if (field !== 'shipment_direction' && v.length < 2) { toast.error(field === 'other_reference' ? 'Type the reference.' : 'Type the release #.'); if (done) { done(false); } return; }
    var payload = { action: 'set_bill_release', bill_id: billId, field: field }; payload[field] = v;
    setBusy(true);
    api(payload).then(function (j) {
      if (j && j.ok) {
        toast.success((field === 'shipment_direction' ? (v === 'inbound' ? 'Marked INBOUND' : v === 'operational' ? 'Marked OPERATIONAL' : 'Marked OUTBOUND') : (field === 'other_reference' ? 'Reference ' : 'Release ') + j.value + ' saved') + ' on the bill.');
        setEd(function (e) { return (e && e.bills) ? Object.assign({}, e, { bills: e.bills.map(function (x) { if (x.id !== billId) { return x; } var y = Object.assign({}, x); y[field] = j.value; return y; }) }) : e; });
        if (det && det.package && det.package.raw_status === 'draft') { recheck(); }
        if (done) { done(true); }
      } else { toast.error((j && j.error) || 'Could not save it.'); if (done) { done(false); } }
    }).finally(function () { setBusy(false); });
  }
  function saveRelease(billId, after) {
    var v = String(relDraft[billId] || '').trim();
    if (v.length < 2) { toast.error('Type the release #.'); return; }
    setBusy(true);
    api({ action: 'set_bill_release', bill_id: billId, release_number: v }).then(function (j) {
      if (j && j.ok) {
        toast.success('Release ' + j.release_number + ' saved on the bill.');
        var d2 = Object.assign({}, relDraft); delete d2[billId]; setRelDraft(d2);
        if (after) { after(j); }
      } else { toast.error((j && j.error) || 'Could not save the release #.'); }
    }).finally(function () { setBusy(false); });
  }
  function saveWire() {
    var billBy = {}; (ed.bills || []).forEach(function (b) { billBy[b.id] = b; });
    if (Object.keys(ed.picks).some(function (id) { return !wireReady(billBy[id]); })) { toast.error('Unvalidated or unavailable bills cannot be paid. Refresh the bills before saving.'); return; }
    var lines = []; var bad = null;
    var over = null;
    Object.keys(ed.picks).forEach(function (k) {
      var typed = String(ed.picks[k] == null ? '' : ed.picks[k]).trim();
      var a = Number(typed.replace(/,/g, ''));
      var shapeOk = /^\d+(\.\d+)?$/.test(typed) || /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed); // "1,250.00" yes, "1,00.00" no
      if (!Number.isFinite(a) || Math.round(a * 100) < 1 || !shapeOk) { var bb0 = billBy[k]; bad = bad || ((bb0 && (bb0.vendor_name + ' ' + (bb0.bill_number || ''))) || 'a ticked bill'); return; }
      if (ed.scope && Math.round(a * 100) > Math.round(Number(billBy[k].open) * 100)) { over = billBy[k]; }
      lines.push({ bill_id: k, amount: Math.round(a * 100) / 100 });
    });
    if (bad) { toast.error('The amount for ' + bad + ' is not a number — type it like 1250.00 (or untick the bill).'); return; }
    if (over) { toast.error('Enter $' + fmt(over.open) + ' or less for ' + over.vendor_name + ' bill ' + (over.bill_number || '—') + '.'); return; }
    var feeV = String(ed.fee || '').replace(/,/g, '').trim();
    if (ed.kind === 'service_provider' && feeV && !(Number(feeV) >= 0)) { toast.error('The fee is not a number — type it like 250.00, or leave it empty.'); return; }
    var payload = { action: 'save_draft', id: ed.id, payee_kind: ed.kind, payee_name: ed.payee, fee_amount: ed.kind !== 'vendor' ? (Number(feeV) || 0) : 0, fee_note: ed.fee_note, memo: ed.memo, lines: lines };
    // v55.83-ZP — a service fee equal to an open partner-fee bill is refused unless the person says it is a different fee, and why
    if (ed.pfAsk && ed.pfAsk.diff === true) { if (String(ed.pfAsk.reason || '').trim().length < 5) { toast.error('Say why this fee is not the partner-fee bill (at least 5 characters), or add the bill instead.'); return; } payload.it_is_a_different_fee = true; payload.different_fee_reason = ed.pfAsk.reason; }
    if (ed.planned || ed.id) { payload.planned_send_date = ed.planned || null; } // v55.83-WV — the wire date, for every wire (was requests only)
    if (ed.kind !== 'vendor') { // v55.83-SP — only sent when it applies, so ordinary wires are saved exactly as before
      if (ed.fundId || ed.id) { payload.funding_txn_id = ed.fundId || null; }
      var flS = fundLine();
      if (flS) { var sumS = 0; lines.forEach(function (l) { sumS += l.amount; }); var fitS = requestFit(flS.remaining, sumS, Number(feeV) || 0);
        if (!fitS.fits) { toast.error('This request is $' + fmt(fitS.total) + ' but only $' + fmt(flS.remaining) + ' is left on the transfer — $' + fmt(fitS.over_by) + ' too much. Lower a bill amount or the fee.'); return; } }
    }
    act(payload,
      function (j) { return j.audit ? (j.audit.pass ? '✅ Saved and checked — it is ready for the 1st signature.' : '⛔ Saved — the check found ' + j.audit.blocks + ' problem(s) to fix. See the red box.') : 'Saved.'; },
      function (j) {
        if (ed.scope) { setScopedDraft({ id: j.id, scope: ed.scope, scopeBills: ed.scopeBills, presetLabel: ed.presetLabel }); }
        setEd(null);
        open(j.id);
      }).then(function (j) {
        // ZP rev2 — the server names the bill only to someone who may see bills; otherwise the choice still opens, without the bill
        if (j && !j.ok && j.code === 'partner_fee_as_fee') { setEd(function (e0) { return e0 ? Object.assign({}, e0, { pfAsk: { bill: j.partner_fee_bill || { hidden: true, text: j.error }, diff: false, reason: '' } }) : e0; }); }
      });
  }
  // ── wire actions
  function recheck() { return act({ action: 'run_check', id: det.package.id }, function (j) { return j.pass ? '✅ Check passed.' : '⛔ Still ' + j.blocks + ' problem(s).'; }); }
  function reviewBill(l) { // RY — "close the bill as you check"
    return api({ action: 'review_bill', id: det.package.id, bill_id: l.bill_id }).then(function (j) {
      if (j && j.ok) { toast.success('✓ Checked — ' + (j.left ? j.left + ' bill(s) left to check before you can sign.' : 'all bills checked. You can sign now.')); setViewLine(null); open(det.package.id); }
      else { toast.error((j && j.error) || 'Not recorded.'); }
    });
  }
  function sign() {
    act({ action: 'signoff', id: det.package.id, note: note }, function (j) { return j.approved ? '✅ 2nd signature — APPROVED. It can be sent now.' : '✍ 1st signature recorded — now a DIFFERENT person signs.'; }).then(function () { setNote(''); }); }
  function sendIt() {
    var probS = confirmationSendProblem(sendF, det.package.id, localToday()); // v55.83-WV (Codex 09:09) — one rule set, tested in the library
    if (probS) { toast.error(probS); return; }
    setBusy(true);
    // v55.83-WV — the file read a moment ago is already uploaded: the same file is the proof (no second upload)
    // v55.83-XC — or the confirmation already attached to this wire from 📥 Bank confirmations (the server checks it belongs to this wire)
    var readyPath = sendF.path && sendF.pkgId === det.package.id && (sendF.path.indexOf('pv/wire-' + det.package.id + '-') === 0 || (sendF.file && sendF.file.inbox === true && sendF.path.indexOf('pv/wire-inbox-') === 0));
    (readyPath ? Promise.resolve({ path: sendF.path, name: sendF.file.name }) : upload(sendF.file, det.package.id)).then(function (u) {
      return act({ action: 'mark_sent', id: det.package.id, sent_date: sendF.date, bank_reference: sendF.ref, proof_path: u.path, proof_name: u.name }, function (j) {
        return j.matched ? 'Bank transaction matched and ' + j.bills_paid + ' bill payment(s) recorded.' : 'Marked sent. The Hub will retry the bank match on sync. Review the bank line in Wires if it needs a manual match.';
      });
    }).catch(function (e) { toast.error((e && e.message) || 'Upload failed.'); setBusy(false); });
  }
  // v55.83-WV (Max 21 Nov: "it should be able to read the pdf or screenshot to update the reference ... and the sent on dates") — the
  // confirmation is uploaded the moment it is picked, then READ: Reference and Sent on are filled unless the person typed them
  // already; what was read and anything that does not match this wire is shown. Nothing is saved until "Mark as sent".
  function pickConfirmation(file) {
    if (!file) { return; }
    var pkgId = det.package.id;
    var defDate = sendDateFor(det.package);
    setSendF(function (f0) { return startConfirmationFile(f0, file, pkgId, defDate); }); // v55.83-WV (Codex 09:09) — the previous file's filled values go
    upload(file, pkgId).then(function (u) {
      setSendF(function (f0) { return f0.file === file && f0.pkgId === pkgId ? Object.assign({}, f0, { path: u.path }) : f0; });
      return api({ action: 'read_confirmation', id: pkgId, proof_path: u.path });
    }).then(function (j) { setSendF(function (f0) { return applyConfirmationAnswer(f0, file, pkgId, j); }); })
      .catch(function (e) { setSendF(function (f0) { return applyConfirmationAnswer(f0, file, pkgId, { ok: false, error: (e && e.message) || 'Upload failed — try again.' }); }); });
  }
  // v55.83-XC — the bank confirmation attached to this wire from the inbox: used as the proof, with what the server read from it
  // (reference and Sent on filled the same way as a file picked here; anything the person typed stays)
  function takeInboxConfirmation() {
    var ic = det && det.inbox_confirmation; if (!ic) { return; }
    var pkgId = det.package.id; var pseudo = { name: ic.file_name || 'bank confirmation', inbox: true };
    setSendF(function (f0) {
      var s1 = Object.assign({}, startConfirmationFile(f0, pseudo, pkgId, sendDateFor(det.package)), { path: ic.path });
      return applyConfirmationAnswer(s1, pseudo, pkgId, ic.read ? { ok: true, read: ic.read, fill: ic.fill, warnings: ic.warnings || [] } : { ok: false, error: 'This confirmation could not be read — type the reference and pick the date yourself.' });
    });
  }
  // v55.83-WV (Max 21 Nov: "be able to edit that field in the previous wires i created") — the wire date of a wire not sent yet;
  // signatures stay valid (the date is not part of what was signed)
  function saveWireDate() {
    if (!wireDateAsk) { return; }
    act({ action: 'set_wire_date', id: det.package.id, wire_date: wireDateAsk.date || null, reason: wireDateAsk.reason || '' }, function (j) { return j.to ? '📅 Wire date set to ' + j.to + '.' : '📅 Wire date cleared.'; });
  }
  // v55.83-SP — a request drawn from a transfer: no bank confirmation (nothing leaves our bank); the bills are recorded paid on the transfer
  function sendRequest() {
    if (!sendF.date) { toast.error('Pick the date the request went to ' + det.package.payee_name + '.'); return; }
    act({ action: 'mark_sent', id: det.package.id, sent_date: sendF.date }, function (j) { return '📤 Request sent — ' + j.bills_paid + ' bill payment(s) recorded on the transfer, dated ' + j.paid_date + '. $' + fmt(j.left_on_transfer) + ' left on the transfer.'; });
  }
  // v55.83-SQ — print a copy of the request: for the company (vendor, bills, total) or ours (with the bill breakdown)
  function printCopy(kind) {
    var w = null; try { w = window.open('', '_blank'); } catch (eW) { w = null; }
    if (!w) { toast.error('The browser blocked the print window. Allow pop-ups for this site and press the button again.'); return; }
    var html = requestCopyHtml(requestCopyModel(det.package, det.lines, det.audit, kind, new Date().toISOString().substring(0, 16).replace('T', ' ')));
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(function () { try { w.focus(); w.print(); } catch (eP) { /* the page is open; the person can print from the browser */ } }, 300);
  }
  // v55.83-SQ — the company's wire copy for ONE vendor of the request
  function saveVendorCopy() {
    if (!vCopy.date) { setVCopy(Object.assign({}, vCopy, { err: 'The date ' + det.package.payee_name + ' wired the vendor is required.' })); return; }
    if (!vCopy.file) { setVCopy(Object.assign({}, vCopy, { err: 'Attach the copy of the wire (PDF or picture).' })); return; }
    setBusy(true);
    upload(vCopy.file, det.package.id).then(function (u) {
      return act({ action: 'rtm_proof', id: det.package.id, line_ids: vCopy.line_ids, paid_date: vCopy.date, reference: vCopy.refText || vCopy.ref, proof_path: u.path, proof_name: u.name }, function () { return '📎 Wire copy saved for ' + vCopy.vendor + ' (' + vCopy.ref + ').'; }, function () { setVCopy(null); open(det.package.id); });
    }).catch(function (e) { setBusy(false); setVCopy(function (v0) { return v0 ? Object.assign({}, v0, { err: (e && e.message) || 'The file could not be uploaded.' }) : v0; }); });
  }
  function saveFee() {
    if (String(feeAsk.reason || '').trim().length < 5) { setFeeAsk(Object.assign({}, feeAsk, { err: 'Say why the service fee changes (at least 5 characters).' })); return; }
    act({ action: 'change_fee', id: det.package.id, fee_amount: feeAsk.fee, reason: feeAsk.reason }, function (j) { return 'Service fee changed from $' + fmt(j.from) + ' to $' + fmt(j.to) + '. $' + fmt(j.left_on_transfer) + ' left on the transfer.'; },
      function () { setFeeAsk(null); open(det.package.id); }).then(function (j) { if (!(j && j.ok)) { setFeeAsk(function (f0) { return f0 ? Object.assign({}, f0, { err: (j && j.error) || 'Not saved.' }) : f0; }); } });
  }
  // v55.83-RZ — look in the bank feed now (the Hub also does this on every bank sync / statement import / opening Wires)
  function matchNow() {
    return act({ action: 'match_now', id: det.package.id }, function (j) {
      var r = j.result || {};
      if (j.from_bank) { return j.matched ? '✅ Found in the bank — marked sent (' + j.sent_date + ') and ' + j.bills_paid + ' bill(s) recorded PAID. Nothing to enter.' : (j.why ? 'Not closed by itself: ' + j.why + '. If a line below is this wire, press “This is it”.' : j.skipped ? 'The Hub could not finish looking through every approved wire this time, so it closed nothing (that keeps two wires from taking one bank line). Press “Look in the bank now” again in a minute.' : 'Not in the bank feed yet. It is checked again on every bank sync (every 2 hours).'); }
      if (j.matched) { return '🔗 Found it in the bank — the bills are now PAID.'; }
      return (r.ambiguous || []).length ? 'Not matched by itself: ' + (r.ambiguous[0].why || 'more than one bank line fits') + '. Pick the right line below.' : 'Not in the bank feed yet. It is checked again on every bank sync (every 2 hours).';
    }, function () { open(det.package.id); });
  }
  function saveSentDate() {
    if (!dateAsk || !dateAsk.date) { setDateAsk(Object.assign({}, dateAsk, { err: 'Pick the date it was really sent.' })); return; }
    if (String(dateAsk.reason || '').trim().length < 5) { setDateAsk(Object.assign({}, dateAsk, { err: 'Say why the date changes (at least 5 characters).' })); return; }
    act({ action: 'set_sent_date', id: det.package.id, sent_date: dateAsk.date, reason: dateAsk.reason }, function (j) { return j.matched ? '📅 Date corrected — and the bank line was found: the bills are now PAID.' : '📅 Date corrected — looking around the new date.'; },
      function () { setDateAsk(null); open(det.package.id); }).then(function (j) { if (!(j && j.ok)) { setDateAsk(function (d0) { return d0 ? Object.assign({}, d0, { err: (j && j.error) || 'Not saved.' }) : d0; }); } });
  }
  // v55.83-SV — bills a company (RTM / NextTrade) already paid for us: the same request steps, opened with the company picked and explained in plain words
  function startPaidFor(kind, name) {
    setPast(null); setDet(null); setQ('');
    setEd({ id: null, kind: kind, payee: name, fee: '', fee_note: '', memo: '', picks: {}, bills: null, fundId: null, fund: null, planned: '', fillMsg: null, fillVendors: [], paidFor: true });
    loadBills(kind, name, null);
    loadFunding(kind, name);
  }
  function startPast() { withPayees(function () { setDet(null); setEd(null); setPast({ kind: null, payee: '', bills: null, picks: {}, date: '', ref: '', reason: '', err: '' }); }); }
  function pastPick(kind, name) {
    var nx = Object.assign({}, past, { kind: kind, payee: name, bills: null, picks: {}, err: '' }); setPast(nx);
    api({ action: 'open_bills', payee_kind: kind, payee_name: name, past: true }).then(function (j) {
      setPast(function (p0) { return p0 && p0.kind === kind && p0.payee === name ? Object.assign({}, p0, { bills: (j && j.ok) ? (j.bills || []) : [], err: (j && j.ok) ? '' : ((j && j.error) || 'Could not load the bills.') }) : p0; });
    });
  }
  function savePast() {
    var lines = []; var bad = null;
    Object.keys(past.picks).forEach(function (k) { var a = Number(String(past.picks[k] || '').replace(/,/g, '')); if (!(a > 0)) { bad = true; } else { lines.push({ bill_id: k, amount: Math.round(a * 100) / 100 }); } });
    var err = !lines.length ? 'Tick the bills that wire paid.' : bad ? 'Every ticked bill needs the amount the wire paid (a number like 1250.00).' : !past.date ? 'Pick the date the wire was sent (roughly is fine — the Hub looks a week either side).' : String(past.reason || '').trim().length < 10 ? 'Say what this wire was (at least 10 characters) — it is kept with the wire.' : '';
    if (err) { setPast(Object.assign({}, past, { err: err })); return; }
    setBusy(true);
    api({ action: 'record_past_wire', payee_kind: past.kind, payee_name: past.payee, lines: lines, sent_date: past.date, bank_reference: past.ref, reason: past.reason }).then(function (j) {
      if (j && j.ok) { toast.success(j.matched ? '🔗 ' + j.label + ' recorded and FOUND in the bank — the bills are now PAID.' : '🕘 ' + j.label + ' recorded as sent on ' + past.date + '. Not found in the bank feed yet — open it to pick the bank line or correct the date.'); setPast(null); load(); open(j.id); }
      else { setPast(function (p0) { return p0 ? Object.assign({}, p0, { err: (j && j.error) || 'Not recorded.' }) : p0; }); }
    }).finally(function () { setBusy(false); });
  }
  function loadCands(id) { api({ action: 'bank_candidates', id: id }).then(function (j) { setCands(j && j.ok ? j : { candidates: [], error: j && j.error }); }); }
  function addProof() {
    var ids = Object.keys(proofF.ticks).filter(function (k) { return proofF.ticks[k]; });
    if (!ids.length) { toast.error('Tick the bills this proof covers (in the table below).'); return; }
    if (!proofF.date) { toast.error('The date RTM paid.'); return; }
    if (!proofF.file) { toast.error("Attach RTM's proof."); return; }
    setBusy(true);
    upload(proofF.file, det.package.id).then(function (u) {
      return act({ action: 'rtm_proof', id: det.package.id, line_ids: ids, paid_date: proofF.date, reference: proofF.ref, proof_path: u.path, proof_name: u.name }, function (j) { return '📎 Proof saved for ' + j.confirmed + ' bill(s).'; });
    }).catch(function (e) { toast.error((e && e.message) || 'Upload failed.'); setBusy(false); });
  }
  useEffect(function () { load(); api({ action: 'setup' }).then(function (j) { if (j && j.ok) { setSetup(j); } }); }, []); // eslint-disable-line

  var OPEN_ST = { needs_check: 1, flagged: 1, awaiting_1st: 1, awaiting_2nd: 1, ready_to_send: 1, sent: 1, awaiting_proof: 1 };
  var rows = (list || []).filter(function (p) { return fSt === 'all' || (fSt === 'open' ? OPEN_ST[p.status] : fSt === 'cancelled' ? (p.status === 'cancelled' || p.status === 'reversed') : p.status === fSt); });

  // ═════════ the NEW / CHANGE form ═════════
  if (ed && payees) {
    var scoped = !!ed.scope;
    var picksN = Object.keys(ed.picks).length;
    var billsSum = 0; Object.keys(ed.picks).forEach(function (k) { billsSum += Number(String(ed.picks[k] || '').replace(/,/g, '')) || 0; });
    // review gap 4 — ticked bills that are no longer payable (paid, void, other company) are listed so they can be unticked
    var listedIds = {}; (ed.bills || []).forEach(function (b) { listedIds[b.id] = true; });
    var staleIds = ed.bills ? Object.keys(ed.picks).filter(function (k) { return !listedIds[k]; }) : [];
    var feeN = ed.kind !== 'vendor' ? (Number(String(ed.fee || '').replace(/,/g, '')) || 0) : 0; // v55.83-SC — RTM or NextTrade (Max Nov 12 09:40)
    var pickedVendor = null;
    if (ed.kind === 'vendor' && ed.bills) { ed.bills.forEach(function (b) { if (ed.picks[b.id] != null && !pickedVendor) { pickedVendor = b.vendor_name; } }); }
    var qq = q.trim().toLowerCase();
    // v55.83-AEF (Max 7 Dec) — a vendor chip picked above narrows this list to that vendor (ticked bills stay); validated first
    var shown = billsForChosenVendors(ed.bills || [], scoped ? [] : ed.fillVendors, ed.picks).filter(function (b) { return !qq || [b.vendor_name, b.bill_number, b.release_number].join(' ').toLowerCase().indexOf(qq) >= 0; });
    var mineB = shown.filter(function (b) { return !b.needs_mark; }); var otherB = shown.filter(function (b) { return b.needs_mark; });
    // v55.83-VK (Max 19 Nov: "filter by nextrade if i am wiring to nextrade..using their bills only") — a wire to NextTrade lists
    // only NextTrade's bills to begin with; one press shows every open bill. A bill already ticked always stays in view.
    var onlyTheirs = ed.kind !== 'vendor' && (ed.onlyTheirs === undefined ? ed.kind === 'affiliate' : ed.onlyTheirs === true);
    var otherShown = ed.kind !== 'vendor' ? wireBillsToShow(otherB, ed.picks, onlyTheirs) : otherB;
    var mineT = scoped ? null : groupTotals(mineB, ed.picks); var mineGroups = scoped ? [] : groupByVendor(mineB, ed.picks);
    var scopeBills = new Map((ed.scopeBills || []).map(function (b) { return [String(b.id), b]; }));
    var renderRow = function (b) {
      var on = ed.picks[b.id] != null;
      var notValid = !wireReady(b);
      var off = (ed.kind === 'vendor' && pickedVendor && b.vendor_name !== pickedVendor && !on) || notValid;
      var original = scopeBills.get(String(b.id));
      return <tr key={b.id} onClick={function () { if (!off) { togglePick(b); } }} style={{ borderTop: '1px solid #e2e8f0', background: notValid ? '#f8fafc' : on ? '#ecfdf5' : '#ffffff', cursor: off ? 'not-allowed' : 'pointer', opacity: off && !notValid ? 0.45 : 1 }}>
        <td className="px-2 py-2" style={{ width: 28 }}><input type="checkbox" readOnly checked={on && !notValid} disabled={off} title={notValid ? 'Unvalidated - not payable' : 'Select bill'} aria-label={(notValid ? 'Unvalidated - ' : 'Select ') + b.vendor_name + ' ' + (b.bill_number || '')} style={{ width: 18, height: 18 }} /></td>
        <td className="px-2 py-2"><div className="text-[13px] font-extrabold" style={{ color: INK }}>{b.vendor_name}</div>
          {notValid && <div className="text-[12px] font-extrabold" style={{ color: '#92400e' }}>Unvalidated</div>}
          {notValid ? <ValidateInline billId={b.id} total={b.total_amount} label={b.vendor_name + ' bill ' + (b.bill_number || '—') + ' · $' + fmt(b.open)} dir={b.shipment_direction} btype={b.bill_type} userId={userProfile && userProfile.id} meName={userProfile && userProfile.name} canValidate={!!perms.bills} onDone={function (d, t) {
            // v55.83-AEG — the bill turns validated right here, every tick already on the wire stays, and the new one is ticked when it can be
            var r = afterValidated(ed, b, d, t);
            setEd(function (e) { return afterValidated(e, b, d, t).ed; });
            toast.success('✓ ' + b.vendor_name + ' ' + (b.bill_number || '') + ' validated' + (r.ticked ? ' and ticked on this wire for $' + fmt(b.open) + '.' : r.why ? ' — not ticked: ' + r.why : '.'));
            loadBills(ed.kind, ed.payee, ed.id);
          }} /> : <div className="text-[10px] font-extrabold" style={{ color: '#065f46' }}>✓ validated</div>}
          <div className="text-[11px]" style={{ color: MUTED }}>{'Bill ' + (b.bill_number || '—') + (b.due_date ? ' · due ' + b.due_date : b.bill_date ? ' · ' + b.bill_date : '')}{b.on_package ? ' · ' + b.on_package + ' already — left for this wire: $' + fmt(b.open) : ''}{b.disputed ? ' · DISPUTED' : ''}</div></td>
        {!scoped && <td className="px-2 py-2"><BillFields bill={b} editable={!!perms.prepare} busy={busy} releaseOptional={b.release_optional} onSave={function (field, value, done) { saveField(b.id, field, value, done); }} /></td>}
        <td className="px-2 py-2 text-right text-[12px] tabular-nums" style={{ color: SUB }}>${fmt(b.open)}{original && Math.round(Number(original.open) * 100) !== Math.round(Number(b.open) * 100) && <div className="text-[11px]">{'$' + fmt(original.open) + ' at selection'}</div>}</td>
        <td className="px-2 py-2 text-right" onClick={function (e) { e.stopPropagation(); }}>{on && !notValid ? <input value={ed.picks[b.id]} inputMode="decimal" aria-label={'Amount to pay for ' + b.vendor_name + ' bill ' + (b.bill_number || '')} onChange={function (e) { var pk = Object.assign({}, ed.picks); pk[b.id] = e.target.value; setEd(Object.assign({}, ed, { picks: pk })); }}
          className="px-1.5 py-1 rounded border text-[12px] text-right nt-light" style={{ width: 100, color: INK, background: '#ffffff', borderColor: '#cbd5e1' }} /> : <span className="text-[11px]" style={{ color: MUTED }}>{notValid ? 'Not payable' : (off ? 'another vendor — this wire pays ' + pickedVendor + ' only' : 'tick to pay')}</span>}{off && !notValid && ed.kind === 'vendor' && pickedVendor ? <div><button type="button" onClick={function (e) { e.stopPropagation(); switchVendor(b.vendor_name, b); }} className="mt-1 px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: '#0f766e', color: '#ffffff' }}>{'Switch this wire to ' + b.vendor_name}</button></div> : null}</td>
      </tr>;
    };
    var head = <thead><tr style={{ background: '#f1f5f9', color: SUB }}><th></th><th className="px-2 py-1.5 text-left text-[11px]">Vendor · bill</th>{!scoped && <th className="px-2 py-1.5 text-left text-[11px]">In / Out · Release # · Reference</th>}<th className="px-2 py-1.5 text-right text-[11px]">Still owed</th><th className="px-2 py-1.5 text-right text-[11px]">Pay now</th></tr></thead>;
    var scopeTotals = scoped ? groupTotals(ed.bills, ed.picks) : null;
    return <div className="nt-paper rounded-xl p-4" style={{ border: '2px solid #0f766e' }}>
      <div className="flex gap-2 items-center mb-3">
        <div className="text-[16px] font-extrabold" style={{ color: INK }}>{ed.id ? '✏ Change this wire' : (ed.paidFor ? '🏢 Bills ' + ed.payee + ' paid for us' : '＋ New wire')}</div>
        <div className="flex-1" />
        {props.onBackToBills ? <Btn light onClick={props.onBackToBills} disabled={busy}>← Back to Bills</Btn> : <Btn light onClick={function () { setEd(null); }}>✕ Close</Btn>}
      </div>
      {scoped && <section className="mb-3" aria-label="Selected Nextrade bills">
        <h3 className="text-sm font-extrabold" style={{ color: INK }}>{(ed.presetLabel || 'Selected Nextrade bills') + ' · ' + ed.scope.length + ' selected in Bills'}</h3>
        <p className="text-[12px] mb-2" style={{ color: SUB }}>Pay through {ed.payee}. Clear a checkbox to skip a bill or reduce its Pay now amount to pay part of it.</p>
        {!ed.bills ? <p className="text-xs" style={{ color: SUB }}>Loading selected bills…</p> : ed.billsError ?
          <div className="flex items-center gap-2 text-xs" style={{ color: '#b91c1c' }}>{ed.billsError}<Btn light onClick={function () { loadBills(ed.kind, ed.payee, ed.id); }}>Retry</Btn></div> :
          <div className="rounded-lg overflow-x-auto" style={{ border: '1px solid #cbd5e1' }}>
            <div className="flex flex-wrap gap-2 items-center px-2 py-1">
              <Btn light disabled={!scopeTotals.tickable || scopeTotals.ticked === scopeTotals.tickable} onClick={function () { setEd(Object.assign({}, ed, { picks: tickGroup(ed.picks, ed.bills, true) })); }}>Include all payable bills</Btn>
              <Btn light disabled={!picksN} onClick={function () { setEd(Object.assign({}, ed, { picks: {} })); }}>Clear selection</Btn>
              <span className="text-xs font-bold" style={{ color: SUB }}>{picksN} included · ${fmt(billsSum)}</span>
            </div>
            <table className="w-full">{head}<tbody>
              {ed.bills.map(renderRow)}
              {ed.scope.filter(function (id) { return !listedIds[id]; }).map(function (id) {
                var b = scopeBills.get(String(id)) || (ed.lineInfo && ed.lineInfo[id]?.bill) || {};
                return <tr key={id} style={{ borderTop: '1px solid #e2e8f0', color: SUB }}>
                  <td className="px-2 py-2"><input type="checkbox" disabled={ed.picks[id] == null} checked={ed.picks[id] != null} aria-label="Remove unavailable bill" onChange={function () { var picks = Object.assign({}, ed.picks); delete picks[id]; setEd(Object.assign({}, ed, { picks: picks })); }} /></td>
                  <td className="px-2 py-2 text-xs"><b>{b.vendor_name || 'Selected bill'}</b><div>{b.bill_number || '—'}{b.bill_date ? ' · ' + b.bill_date : ''}</div></td>
                  <td className="px-2 py-2 text-xs text-right">{b.open != null ? '$' + fmt(b.open) + ' at selection' : '—'}</td>
                  <td className="px-2 py-2 text-xs text-right">Unavailable for this wire</td>
                </tr>;
              })}
            </tbody></table>
          </div>}
      </section>}
      {!scoped && ed.presetBill && <div className="rounded-lg px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#eff6ff', color: '#1e3a8a', border: '1px solid #93c5fd' }}>🟦 Opened from Nextrade bills — loading the bill…</div>}
      {ed.presetMsg && <div className="rounded-lg px-3 py-2 mb-2 text-[12px] font-bold" style={ed.presetMsg.bad ? { background: '#fef2f2', color: '#991b1b', border: '1px solid #fca5a5' } : { background: '#eff6ff', color: '#1e3a8a', border: '1px solid #93c5fd' }}>{(ed.presetMsg.bad ? '⚠ ' : '🟦 ') + ed.presetMsg.text}</div>}
      {ed.paidFor && <div className="rounded-xl p-3 mb-3 text-[12px]" style={{ background: '#eff6ff', color: '#1e3a8a', border: '1px solid #93c5fd' }}>
        <div className="font-extrabold mb-1">{'How this works — nothing is sent to the bank from here'}</div>
        <div>{'1. We sent ' + ed.payee + ' a lump of money. That is the only line our bank shows.'}</div>
        <div>{'2. ' + ed.payee + ' then paid our vendors out of that lump. Those payments are not in our bank.'}</div>
        <div>{'3. Below: pick the transfer (the lump), then tick the bills it paid. The total cannot be more than the lump, less the service fee.'}</div>
        <div>{'4. Two people sign. The bills are then marked PAID, dated the day the lump left our bank.'}</div>
        <div className="mt-1" style={{ color: '#1e40af' }}>{'If the transfer is not listed below: open All Transactions, find the money we sent ' + ed.payee + ', and mark that line as sent to ' + ed.payee + ' (the 🏢 button on the line). Then come back.'}</div>
      </div>}
      {!scoped && <>
      {/* step 1 */}
      <div className="text-[13px] font-extrabold mb-2" style={{ color: INK }}>1 · Who receives the money?</div>
      <div className="flex gap-2 flex-wrap mb-4">
        {(payees.parties || []).filter(function (p) { return !movedToRtmWires(p) || (ed.kind === 'service_provider' && ed.payee === p.name); }).map(function (p) {
          var k = p.kind === 'affiliate' ? 'affiliate' : 'service_provider'; var on = ed.kind === k && ed.payee === p.name;
          return <button key={p.name} onClick={function () { pickPayee(k, p.name); }} className="rounded-xl px-4 py-3 text-left" style={{ minWidth: 200, background: on ? '#0f766e' : '#ffffff', color: on ? '#ffffff' : INK, border: '2px solid ' + (on ? '#0f766e' : '#cbd5e1') }}>
            <div className="text-[14px] font-extrabold">🏢 {p.name}</div><div className="text-[11px]" style={{ opacity: 0.85 }}>{k === 'affiliate' ? 'pays the vendors for us · optional service fee' : 'pays the vendors for us · optional service fee'}</div></button>;
        })}
        <button onClick={function () { pickPayee('vendor', ''); }} className="rounded-xl px-4 py-3 text-left" style={{ minWidth: 200, background: ed.kind === 'vendor' ? '#0f766e' : '#ffffff', color: ed.kind === 'vendor' ? '#ffffff' : INK, border: '2px solid ' + (ed.kind === 'vendor' ? '#0f766e' : '#cbd5e1') }}>
          <div className="text-[14px] font-extrabold">🧾 A vendor directly</div><div className="text-[11px]" style={{ opacity: 0.85 }}>we wire the vendor ourselves · one vendor · closes by itself from the bank feed</div></button>
      </div>
      {ed.kind !== 'service_provider' && <RtmMovedNote parties={payees.parties} onOpen={props.onOpenRtmWires} />}
      </>}
      {/* v55.83-SP — where the money comes from: a transfer already sent, or a new wire */}
      {ed.kind && ed.kind !== 'vendor' && <div className="rounded-xl p-3 mb-3" style={{ background: '#ffffff', border: '2px solid ' + (ed.fundId ? '#0f766e' : '#cbd5e1') }}>
        <div className="text-[13px] font-extrabold mb-1" style={{ color: INK }}>{ed.paidFor ? 'Which transfer paid these bills? (Where does the money come from?)' : 'Where does the money come from?'}</div>
        {!ed.fund ? <div className="text-[12px]" style={{ color: MUTED }}>{ed.fundErr ? '⛔ ' + ed.fundErr : 'Looking for transfers already sent to ' + ed.payee + '…'}</div> : <div>
          {ed.fund.length === 0 && <div className="text-[12px] mb-1" style={{ color: SUB }}>{'No transfer to ' + ed.payee + ' has money left on it. To use one, mark the bank line “sent to ' + ed.payee + '” in All Transactions — or continue below with a new wire.'}</div>}
          {ed.fund.length > 0 && <div className="text-[12px] mb-2 font-bold" style={{ color: '#92400e' }}>{'💰 ' + ed.fund.length + ' transfer(s) to ' + ed.payee + ' still have money waiting for bills. Pick one: the bills you tick are then paid OUT OF that transfer (the Hub calls this a request to ' + ed.payee + '). Nothing new leaves our bank.'}</div>}
          <div className="flex flex-col gap-1.5">
            {ed.fund.map(function (x) { var on = ed.fundId === x.id; var waitC = fundWaiting(x); // v55.83-WF: not confirmed = shown, not usable
              if (waitC) { return <div key={x.id} className="rounded-lg px-3 py-2 text-left" style={{ background: '#f1f5f9', color: MUTED, border: '2px dashed #cbd5e1' }}>
                <div className="flex gap-3 items-center flex-wrap text-[12px]"><span className="font-extrabold">{'○ ' + x.date + ' · transfer $' + fmt(x.amount)}</span>
                  <span className="font-extrabold" style={{ color: '#b45309' }}>{'⏳ not confirmed as funds held by ' + ed.payee + ' yet — confirm it in Bills → Funds with ' + ed.payee + ' before using it'}</span></div>
                <div className="text-[11px]">{String(x.name || '').substring(0, 90)}</div></div>; }
              return <button key={x.id} onClick={function () { setEd(Object.assign({}, ed, { fundId: on ? null : x.id, fillMsg: null })); }} className="rounded-lg px-3 py-2 text-left" style={{ background: on ? '#ecfdf5' : '#f8fafc', color: INK, border: '2px solid ' + (on ? '#0f766e' : '#e2e8f0') }}>
                <div className="flex gap-3 items-center flex-wrap text-[12px]">
                  <span className="font-extrabold">{(on ? '◉ ' : '○ ') + x.date + ' · transfer $' + fmt(x.amount)}</span>
                  <span style={{ color: SUB }}>{'already used $' + fmt(x.used) + (x.requests.length ? ' (' + x.requests.map(function (r) { return r.label; }).join(', ') + ')' : '')}</span>
                  <span className="font-extrabold" style={{ color: '#065f46' }}>{'left $' + fmt(x.remaining)}</span>
                  {x.planned > 0 && <span style={{ color: '#92400e' }}>{x.reserved !== undefined ? '· $' + fmt(x.reserved) + ' reserved on other requests not sent yet (already taken off “left”)' : '· $' + fmt(x.planned) + ' on requests not sent yet'}</span>}
                </div>
                <div className="text-[11px]" style={{ color: MUTED }}>{String(x.name || '').substring(0, 90)}</div></button>; })}
            <button onClick={function () { setEd(Object.assign({}, ed, { fundId: null, fillMsg: null })); }} className="rounded-lg px-3 py-2 text-left text-[12px] font-extrabold" style={{ background: !ed.fundId ? '#eff6ff' : '#f8fafc', color: INK, border: '2px solid ' + (!ed.fundId ? '#1d4ed8' : '#e2e8f0') }}>{(!ed.fundId ? '◉ ' : '○ ') + 'A new wire from our bank (not sent yet) — works as before'}</button>
          </div>
          {fundLine() && (function () { var fl = fundLine(); var fit = requestFit(fl.remaining, billsSum, feeN);
            return <div className="mt-2 rounded-lg p-2" style={{ background: fit.fits ? '#ecfdf5' : '#fef2f2', border: '1px solid ' + (fit.fits ? '#6ee7b7' : '#fca5a5') }}>
              <div className="flex gap-4 flex-wrap text-[12px] font-bold" style={{ color: INK }}>
                <span>{'Transfer $' + fmt(fl.amount)}</span><span>{'− already used $' + fmt(fl.used)}</span>
                <span>{'− this request $' + fmt(fit.total) + ' (bills $' + fmt(fit.bills) + ' + service fee $' + fmt(fit.fee) + ')'}</span>
                <span className="font-extrabold" style={{ color: fit.fits ? '#065f46' : '#b91c1c' }}>{fit.fits ? (fit.exact ? '= $0.00 left — the transfer is fully used ✓' : '= $' + fmt(fit.left_after) + ' left, waiting for bills') : '⛔ $' + fmt(fit.over_by) + ' more than the transfer — lower a bill amount or the fee'}</span>
              </div>
              <div className="flex gap-2 items-center flex-wrap mt-1.5">
                {!scoped && <Btn color="#0f766e" onClick={fillToLeft} disabled={busy || !ed.bills}>{'⚡ Fill to the $' + fmt(fl.remaining) + ' that is left'}</Btn>}
                <span className="text-[11px]" style={{ color: SUB }}>{!scoped && 'Validated bills, oldest due first, the last one paid in part. '}The bills are recorded paid on {fl.date}.</span>
              </div></div>; })()}
        </div>}
      </div>}
      {/* step 2 */}
      {!scoped && ed.kind && ed.bills && <div className="rounded-xl p-3 mb-3" style={{ background: '#ffffff', border: '1px solid #cbd5e1' }}>
        <div className="flex gap-2 items-center flex-wrap">
          <div className="text-[13px] font-extrabold" style={{ color: INK }}>⚡ Build this wire for an amount</div>
          <span className="text-[13px] font-bold" style={{ color: SUB }}>$</span>
          <input value={ed.target || ''} onChange={function (e) { setEd(Object.assign({}, ed, { target: e.target.value, fillMsg: null })); }} placeholder="e.g. 25000" inputMode="decimal" className={inp} style={Object.assign({ width: 130 }, inpS)} />
          <Btn color="#0f766e" onClick={fillWire} disabled={busy}>Choose the bills for me</Btn>
          <span className="text-[11px]" style={{ color: SUB }}>Validated bills, oldest due first; the last one is paid in part to land on the amount{ed.kind !== 'vendor' ? ' (the service fee below counts toward it)' : ''}.</span>
        </div>
        {/* v55.83-SE (Max Nov 12 09:56: "we should choose the vendor or vendors in which we need to send the wire to") */}
        <div className="flex gap-2 items-center flex-wrap mt-2">
          <span className="text-[12px] font-bold" style={{ color: SUB }}>{ed.kind === 'vendor' ? 'For which vendor?' : 'For which vendors?'}</span>
          {ed.kind !== 'vendor' && <button onClick={function () { setEd(Object.assign({}, ed, { fillVendors: [], fillMsg: null })); }} className="rounded-full px-3 py-1 text-[12px] font-extrabold" style={!(ed.fillVendors || []).length ? { background: '#0f172a', color: '#ffffff', border: '1px solid #0f172a' } : { background: '#ffffff', color: INK, border: '1px solid #94a3b8' }}>All vendors</button>}
          {fillVendors(ed.bills).map(function (v) {
            var on = (ed.fillVendors || []).indexOf(v.vendor) >= 0;
            return <button key={v.vendor} onClick={function () {
              if (ed.kind === 'vendor' && (ed.fillVendors || []).indexOf(v.vendor) < 0) { switchVendor(v.vendor); return; } // Max 10 Dec: the chip switches the wire
              var cur = (ed.fillVendors || []).slice(); var ix = cur.indexOf(v.vendor);
              if (ed.kind === 'vendor') { cur = ix >= 0 ? [] : [v.vendor]; } else if (ix >= 0) { cur.splice(ix, 1); } else { cur.push(v.vendor); }
              setEd(Object.assign({}, ed, { fillVendors: cur, fillMsg: null }));
            }} className="rounded-full px-3 py-1 text-[12px] font-extrabold" style={on ? { background: '#0f766e', color: '#ffffff', border: '1px solid #0f766e' } : { background: '#ffffff', color: INK, border: '1px solid #94a3b8' }}>{(on ? '✓ ' : '') + v.vendor + ' · $' + fmt(v.open)}</button>;
          })}
          {fillVendors(ed.bills).length === 0 && <span className="text-[12px] font-bold" style={{ color: '#9a3412' }}>No validated open bills yet — validate them first (the list below shows what is waiting).</span>}
        </div>
        {ed.fillMsg && <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-bold" style={ed.fillMsg.bad ? { background: '#fef2f2', color: '#991b1b', border: '1px solid #fca5a5' } : { background: '#ecfdf5', color: '#065f46', border: '1px solid #6ee7b7' }}>{(ed.fillMsg.bad ? '⚠ ' : '✓ ') + ed.fillMsg.text}</div>}
      </div>}
      {!scoped && ed.kind && <div className="rounded-lg px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#fffbeb', border: '1px solid #fcd34d', color: '#78350f' }}>
        Only validated bills are payable. Unvalidated bills remain visible and cannot be selected.
        {ed.nextradeErr ? <div className="mt-1" style={{ color: '#991b1b' }}>{'⚠ ' + ed.nextradeErr}</div> : null}
      </div>}
      {ed.kind && <div>
        {!scoped && <>
        <div className="flex gap-2 items-center flex-wrap mb-2">
          <div className="text-[13px] font-extrabold" style={{ color: INK }}>2 · Tick the bills this wire pays</div>
          <input value={q} onChange={function (e) { setQ(e.target.value); }} placeholder="🔎 search vendor, bill # or release #" className={inp} style={Object.assign({ flex: '1 1 260px' }, inpS)} />
          {/* v55.83-AEF (Max 7 Dec: "need to be able to expand this page") — the bill list at full length instead of a short scrolling box */}
          <button type="button" onClick={function () { setEd(Object.assign({}, ed, { bigList: !ed.bigList })); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold" style={{ background: ed.bigList ? '#0f172a' : '#ffffff', color: ed.bigList ? '#ffffff' : INK, border: '1px solid #94a3b8' }}>{ed.bigList ? '⤡ Shorter list' : '⤢ Expand the list'}</button>
        </div>
        {ed.kind !== 'vendor' && ed.bills && <div className="flex gap-1 items-center flex-wrap mb-2">
          <span className="text-[11px] font-bold" style={{ color: SUB }}>Show:</span>
          <button type="button" onClick={function () { setEd(Object.assign({}, ed, { onlyTheirs: true })); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={onlyTheirs ? { background: '#0f766e', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>{'Only ' + ed.payee + '’s bills (' + mineB.length + ')'}</button>
          <button type="button" onClick={function () { setEd(Object.assign({}, ed, { onlyTheirs: false })); }} className="px-2.5 py-1 rounded-lg text-[11px] font-extrabold" style={!onlyTheirs ? { background: '#0f766e', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>{'All open bills (' + (mineB.length + otherB.length) + ')'}</button>
        </div>}
        {staleIds.length > 0 && <div className="rounded-lg p-2 mb-2" style={{ background: '#fee2e2', border: '1px solid #fca5a5' }}>
          <div className="text-[12px] font-extrabold mb-1" style={{ color: '#7f1d1d' }}>{'⚠ ' + staleIds.length + ' bill(s) on this wire can no longer be paid by it (already paid, void, or paid through another company) — untick them:'}</div>
          {staleIds.map(function (k) {
            var li = (ed.lineInfo || {})[k] || {}; var bb1 = li.bill || {};
            return <label key={k} className="flex items-center gap-2 text-[12px] py-0.5" style={{ color: '#7f1d1d', cursor: 'pointer' }}>
              <input type="checkbox" checked={true} onChange={function () { var pk = Object.assign({}, ed.picks); delete pk[k]; setEd(Object.assign({}, ed, { picks: pk })); }} style={{ width: 16, height: 16 }} />
              <b>{bb1.vendor_name || 'Bill'}</b>{' ' + (bb1.bill_number || '') + ' · $' + fmt(ed.picks[k]) + (bb1.record_status && bb1.record_status !== 'active' ? ' · VOID' : '') + (bb1.paid_via && ed.kind !== 'vendor' && bb1.paid_via !== ed.payee ? ' · paid through ' + bb1.paid_via : '')}</label>;
          })}</div>}
        {!ed.bills ? <div className="text-[12px] py-3" style={{ color: MUTED }}>Loading the open bills…</div> : <div className="rounded-lg overflow-auto mb-3" style={{ maxHeight: ed.bigList ? 'none' : 420, border: '1px solid #e2e8f0' }}>
          <table className="w-full">
            {/* v55.83-VK (Max 19 Nov) — the company's own bills as a tree: tick ALL, tick one vendor, or tick single bills */}
            {ed.kind !== 'vendor' && mineB.length > 0 && <tbody><tr style={{ background: '#ecfeff' }}>
              <td className="px-2 py-1.5" style={{ width: 28 }}><input type="checkbox" title={'Tick every validated bill paid through ' + ed.payee} checked={mineT.tickable > 0 && mineT.ticked >= mineT.tickable} disabled={!mineT.tickable} onChange={function () { setEd(Object.assign({}, ed, { picks: tickGroup(ed.picks, mineB, !(mineT.tickable > 0 && mineT.ticked >= mineT.tickable)) })); }} style={{ width: 18, height: 18 }} /></td>
              <td colSpan={2} className="px-2 py-1.5 text-[12px] font-extrabold" style={{ color: '#155e75' }}>{'Bills paid through ' + ed.payee + ' — ' + mineT.count + ' bill(s)' + (mineT.tickable < mineT.count ? ' · ' + (mineT.count - mineT.tickable) + ' not validated yet' : '')}<span className="font-normal" style={{ color: SUB }}>{' · tick here to pay them all'}</span></td>
              <td className="px-2 py-1.5 text-right text-[12px] font-extrabold tabular-nums" style={{ color: '#155e75' }}>${fmt(mineT.open)}</td>
              <td className="px-2 py-1.5 text-right text-[12px] font-extrabold tabular-nums" style={{ color: '#065f46' }}>{mineT.ticked ? mineT.ticked + ' ticked · $' + fmt(mineT.pay) : ''}</td></tr></tbody>}
            {head}
            {ed.kind === 'vendor' && <tbody>{shown.map(renderRow)}</tbody>}
            {ed.kind !== 'vendor' && mineGroups.map(function (g) {
              var shut = !!(ed.shut && ed.shut[g.vendor]); var allOn = g.tickable > 0 && g.ticked >= g.tickable;
              return <tbody key={'g-' + g.vendor}>
                {mineGroups.length > 1 && <tr style={{ background: '#f0fdfa', borderTop: '2px solid #99f6e4', cursor: 'pointer' }} onClick={function () { var sh = Object.assign({}, ed.shut || {}); sh[g.vendor] = !shut; setEd(Object.assign({}, ed, { shut: sh })); }}>
                  <td className="px-2 py-1.5" onClick={function (e) { e.stopPropagation(); }}><input type="checkbox" title={'Tick every validated bill of ' + g.vendor} checked={allOn} disabled={!g.tickable} onChange={function () { setEd(Object.assign({}, ed, { picks: tickGroup(ed.picks, g.bills, !allOn) })); }} style={{ width: 16, height: 16 }} /></td>
                  <td colSpan={2} className="px-2 py-1.5 text-[12px] font-extrabold" style={{ color: INK }}>{(shut ? '▸ ' : '▾ ') + g.vendor + ' — ' + g.count + ' bill(s)'}</td>
                  <td className="px-2 py-1.5 text-right text-[12px] font-bold tabular-nums" style={{ color: SUB }}>${fmt(g.open)}</td>
                  <td className="px-2 py-1.5 text-right text-[11px] font-bold tabular-nums" style={{ color: '#065f46' }}>{g.ticked ? g.ticked + ' ticked · $' + fmt(g.pay) : ''}</td></tr>}
                {!(shut && mineGroups.length > 1) && g.bills.map(renderRow)}
              </tbody>; })}
            {ed.kind !== 'vendor' && otherShown.length > 0 && <tbody><tr><td colSpan={5} className="px-2 py-1.5 text-[11px] font-extrabold" style={{ background: '#f8fafc', color: SUB }}>{onlyTheirs ? 'Other bills already ticked on this wire (' + otherShown.length + ')' : 'Other open bills (' + otherShown.length + ') — ticking one marks it “paid through ' + ed.payee + '”'}</td></tr>{otherShown.map(renderRow)}</tbody>}
            {ed.kind !== 'vendor' && onlyTheirs && mineB.length === 0 && otherShown.length === 0 && otherB.length > 0 && <tbody><tr><td colSpan={5} className="px-3 py-4 text-[12px]" style={{ color: MUTED }}>{(qq ? 'No bill paid through ' + ed.payee + ' matches “' + q + '”. ' : 'No open, validated bill is marked “paid through ' + ed.payee + '” yet. ') + 'Press “All open bills” above to see the other ' + otherB.length + '.'}</td></tr></tbody>}
            {shown.length === 0 && <tbody><tr><td colSpan={5} className="px-3 py-4 text-[12px]" style={{ color: MUTED }}>{qq ? 'Nothing matches “' + q + '”.' : 'No open bills. Add the bill in 💸 Bills first.'}</td></tr></tbody>}
          </table></div>}
        </>}
        {/* step 3 */}
        <div className="rounded-xl p-3 flex gap-3 items-center flex-wrap" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
          <div className="text-[13px] font-extrabold" style={{ color: INK }}>{!scoped && '3 · '}{picksN} bill(s) · ${fmt(billsSum)}</div>
          {ed.kind !== 'vendor' && <span className="flex gap-1 items-center"><span className="text-[12px] font-bold" style={{ color: SUB }}>+ {ed.payee} service fee (optional) $</span>
            <input value={ed.fee} onChange={function (e) { setEd(Object.assign({}, ed, { fee: e.target.value })); }} placeholder="0" className={inp} style={Object.assign({ width: 90 }, inpS)} />
            {feeN > 0 && <input value={ed.fee_note} onChange={function (e) { setEd(Object.assign({}, ed, { fee_note: e.target.value })); }} placeholder="what the fee is for" className={inp} style={Object.assign({ width: 170 }, inpS)} />}</span>}
          {/* v55.83-ZP — a fee of exactly an open partner-fee bill would count that partner fee twice: offer the bill instead */}
          {ed.kind !== 'vendor' && feeN > 0 && (function () {
            var pb = (ed.pfAsk && ed.pfAsk.bill) || feeLooksLikePartnerBill(feeN, ed.bills || []); if (!pb) { return null; }
            var cand = (ed.bills || []).filter(function (x) { return x.id === pb.id; })[0];
            var ask = ed.pfAsk || { bill: pb, diff: false, reason: '' };
            return <div className="w-full rounded-lg p-2 text-[12px]" style={{ background: '#fff7ed', border: '1px solid #fdba74', color: '#7c2d12' }}>
              <div className="font-extrabold">{pb.hidden ? '⚠ ' + (pb.text || 'That is the amount still open on a partner-fee bill you cannot see.') : '⚠ $' + fmt(feeN) + ' is the amount still open on partner-fee bill #' + (pb.bill_number || '?') + ' (' + (pb.vendor_name || 'vendor') + '). Typed as a fee it would count that partner fee twice — once as the fee and again when the bill is paid.'}</div>
              <div className="flex gap-2 items-center flex-wrap mt-1">
                {pb.hidden ? null : cand ? <Btn color="#c2410c" onClick={function () { var pk = Object.assign({}, ed.picks); pk[cand.id] = String(cand.open); setEd(Object.assign({}, ed, { picks: pk, fee: '', fee_note: '', pfAsk: null })); }}>{'＋ Add bill #' + (pb.bill_number || '') + ' instead (fee back to 0)'}</Btn>
                  : <span className="font-bold">{'Bill #' + (pb.bill_number || '') + ' is not offered for this wire — open it in 💸 Bills to see why.'}</span>}
                <label className="flex items-center gap-1 font-bold"><input type="checkbox" checked={ask.diff === true} onChange={function (e) { setEd(Object.assign({}, ed, { pfAsk: Object.assign({}, ask, { diff: e.target.checked }) })); }} /> It is a different fee</label>
                {ask.diff === true && <input value={ask.reason} onChange={function (e) { setEd(Object.assign({}, ed, { pfAsk: Object.assign({}, ask, { reason: e.target.value }) })); }} placeholder="why it is not that bill (kept in the history)" className={inp} style={Object.assign({ width: 260 }, inpS)} />}
              </div></div>;
          })()}
          {/* v55.83-WV (Max 21 Nov) — the real date of the wire, which may not be today; any date (a wire already sent, or a plan) */}
          <label className="text-[12px] font-bold flex items-center gap-1" style={{ color: SUB }}>{ed.fundId ? '📅 Date funds used' : '📅 Wire date'}
            <input type="date" value={ed.planned || ''} onChange={function (e) { setEd(Object.assign({}, ed, { planned: e.target.value })); }} className={inp} style={inpS} />
            <span className="text-[11px] font-normal" style={{ color: MUTED }}>{(ed.planned ? '' : 'Optional — the day it was / will be sent. ') + 'A label only — nothing is sent or recorded paid on that date by itself.'}</span></label>
          <div className="flex-1" />
          <div className="text-[15px] font-extrabold" style={{ color: INK }}>{(ed.fundId ? 'This request: $' : 'Total to wire: $') + fmt(billsSum + feeN)}</div>
          <Btn big color="#0f766e" onClick={saveWire} disabled={busy || !picksN}>{busy ? 'Saving & checking…' : '💾 Save & check →'}</Btn>
        </div>
      </div>}
    </div>;
  }

  // ═════════ one wire ═════════
  if (det) {
    var P = det.package; var st = P.status; var A = det.audit;
    var blocks = (det.checks.checks || []).filter(function (c) { return c.level === 'block'; });
    var warnsL = (det.checks.checks || []).filter(function (c) { return c.level === 'warn' || c.level === 'info'; });
    var allValid = det.lines.every(function (l) { return wireReady(l.bill) || (P.raw_status !== 'draft' && P.payee_kind === 'affiliate' && validationExempt(l.bill)); });
    var steps = [['Bills validated', allValid], ['Prepared', true], ['Checked', st !== 'needs_check' && st !== 'flagged'], ['1st signature', !!(A.signoff1 && A.signoff1.valid)], ['2nd signature', !!(A.signoff2 && A.signoff2.valid)], [sentWords(P), !!P.sent], ['Bank line attached', !!P.attached]];
    if (P.paid_through) { steps.push([P.payee_name + ' proof', st === 'complete']); }
    var amountNow = P.approved_total != null ? P.approved_total : P.total;
    var canSend = perms.send || P.can_send === true; // ABK — “Wires: Send”, or anyone once both signatures are on THIS wire (decided on the server)
    var canTick = P.paid_through && (P.raw_status === 'sent' || P.raw_status === 'attached') && P.rtm_pending > 0;
    var nextBox = null;
    if (st === 'cancelled') { nextBox = <div style={{ color: SUB }}>{'Cancelled by ' + (P.cancelled && P.cancelled.by) + ': ' + (P.cancelled && P.cancelled.note)}</div>; }
    else if (st === 'reversed') { nextBox = <div style={{ color: '#7f1d1d' }}>{'↩ Undone by ' + (P.reversed && P.reversed.by) + ' on ' + d16(P.reversed && P.reversed.at) + ': “' + (P.reversed && P.reversed.note) + '”. The bill payments it recorded were voided and the bills are back to how they were. This record is kept.'}</div>; }
    else if (st === 'needs_check') {
      nextBox = <div><div className="mb-2" style={{ color: INK }}>The wire changed since it was checked. Check it again.</div>{(perms.prepare || perms.signoff) ? <Btn big color="#4338ca" onClick={recheck} disabled={busy}>🤖 Check it now</Btn> : null}</div>;
    } else if (st === 'flagged') {
      nextBox = <div><div className="mb-2 font-extrabold" style={{ color: '#7f1d1d' }}>{'Fix ' + blocks.length + ' problem(s) before anyone can sign:'}</div>
        {blocks.map(function (c, i) {
          var od = ovrDraft[c.key];
          return <div key={i} className="rounded-lg px-3 py-2 mb-1" style={{ background: '#fee2e2', color: '#7f1d1d' }}><div className="font-bold">⛔ {c.text}</div>
            {FIX[c.code] ? <div className="text-[12px]" style={{ color: '#991b1b' }}>→ {FIX[c.code]}</div> : null}
            {/* v55.83-RL (Max 12:17: "should be override button. with reason and audit of who approved it") */}
            {c.overridable ? (perms.override ? (od == null
              ? <button onClick={function () { var d = Object.assign({}, ovrDraft); d[c.key] = ''; setOvrDraft(d); }} className="mt-1 px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: '#ffffff', color: '#9a3412', border: '1px solid #fdba74' }}>↷ Override…</button>
              : <div className="flex gap-1 items-center mt-1 flex-wrap">
                <input value={od} onChange={function (e) { var d = Object.assign({}, ovrDraft); d[c.key] = e.target.value; setOvrDraft(d); }} placeholder="why it is OK to pay anyway (kept with your name)" className={inp} style={Object.assign({ flex: '1 1 300px' }, inpS)} />
                <Btn color="#9a3412" disabled={busy} onClick={function () { if (String(od).trim().length < 10) { toast.error('Write why it is OK to pay anyway — at least 10 characters (kept with your name).'); var d0 = Object.assign({}, ovrDraft); d0[c.key + '__err'] = true; setOvrDraft(d0); return; } act({ action: 'override_check', id: P.id, check_key: c.key, reason: od }, function (j) { return j.pass ? '↷ Overridden — the wire can be signed now.' : '↷ Overridden — ' + j.blocks + ' problem(s) left.'; }).then(function () { var d = Object.assign({}, ovrDraft); delete d[c.key]; setOvrDraft(d); }); }}>↷ Override</Btn>
                <Btn light onClick={function () { var d = Object.assign({}, ovrDraft); delete d[c.key]; setOvrDraft(d); }}>cancel</Btn>
                {ovrDraft[c.key + '__err'] && String(od).trim().length < 10 && <div className="w-full text-[11px] font-extrabold" style={{ color: '#b91c1c' }}>⛔ Write why it is OK to pay anyway — at least 10 characters (review #13: the button no longer greys out silently).</div>}</div>)
              : <div className="text-[11px] mt-1" style={{ color: '#9a3412' }}>Can be overridden by someone with “Override wire checks”.</div>)
              : (c.why_not ? <div className="text-[11px] mt-1" style={{ color: '#7f1d1d' }}>{'Cannot be overridden: ' + c.why_not + '.'}</div> : null)}
          </div>;
        })}
        <div className="flex gap-2 mt-2">{perms.prepare && <Btn color="#0f766e" onClick={function () { startChange(det); }}>✏ Change the wire</Btn>}{(perms.prepare || perms.signoff) && <Btn color="#4338ca" onClick={recheck} disabled={busy}>🤖 Check again</Btn>}</div></div>;
    } else if (st === 'awaiting_1st' || st === 'awaiting_2nd') {
      var second = st === 'awaiting_2nd';
      var who = second ? '2nd' : '1st';
      var wc = A.warehouse_signoff;
      var warehouseBills = (wc && wc.bills) || [];
      var confirmed = warehouseBills.filter(function (bill) { return bill.confirmed; }).length;
      var standardBills = second ? [] : det.lines;
      var standardLeft = standardBills.filter(function (line) { return (A.my_reviewed || []).indexOf(line.bill_id) < 0; }).length;
      var signDisabled = busy || !allValid || standardLeft > 0 || (second && (!wc || wc.error || confirmed < warehouseBills.length));
      var ovrd = (det.checks.checks || []).filter(function (c) { return c.level === 'overridden'; });
      // v55.83 wire one-list (Max 8 Dec) — the second signer gets ONE list: every bill, PASS / PASS — REVIEWED / FAIL / SERVICE, one
      // action each, the first validator's record under each bill, and the signature at the bottom of the same list
      var secondList = second && perms.signoff && !A.i_signed_first;
      nextBox = <div><div className="mb-2" style={{ color: INK }}>{second ? 'First signature by ' + A.signoff1.name + '. A different person completes the second signature.' : 'The wire check passed. Open each bill below before signing.'}</div>
        {ovrd.length > 0 && <div className="rounded-lg p-2 mb-2" style={{ background: '#fff7ed', border: '1px solid #fdba74' }}>
          <div className="text-[12px] font-extrabold mb-1" style={{ color: '#9a3412' }}>{'↷ ' + ovrd.length + ' problem(s) were OVERRIDDEN — read before signing:'}</div>
          {ovrd.map(function (c, i) { return <div key={i} className="text-[12px]" style={{ color: '#7c2d12' }}>{'• ' + c.text + ' — overridden by ' + ((c.override && c.override.by_name) || 'someone') + ': “' + ((c.override && c.override.reason) || '') + '”'}</div>; })}</div>}
        {/* v55.83-AEL (Max 7 Dec) — per bill, what the first person settled at validation: each issue's answer and every field changed.
            For the second signer it now sits under each bill of the one list (WireSignChecklist), right where they confirm. */}
        {!secondList && <SettledAtValidation lines={det.lines} />}
        {A.ai_ok !== true && <div className="text-[12px] mb-2" style={{ color: '#9a3412' }}>{A.ai_ok === false ? 'The AI review raised concerns (see below) — write what you checked.' : 'The AI review did not run — write what you checked.'}</div>}
        {!perms.signoff ? <div style={{ color: SUB }}>Waiting for someone with “Wires: Sign Off”.</div>
          : (st === 'awaiting_2nd' && A.i_signed_first) ? <div className="font-bold" style={{ color: '#9a3412' }}>You signed first — the 2nd signature must be someone else.</div>
          : secondList ? <WireSignChecklist pkg={P} lines={det.lines} wc={wc} signoff1={A.signoff1} note={note} setNote={setNote} onSign={sign} signBlocked={busy || !allValid}
              noteRequired={A.ai_ok !== true} signHelp={A.ai_ok !== true ? 'Every bill is confirmed. The AI review did not pass — write what you checked (at least 10 characters), then sign.' : null} api={api} toast={toast} />
          : <div className="space-y-3">
            {second && wc && wc.error && <div role="alert" className="text-sm font-semibold" style={{ color: '#9a3412' }}>{wc.error}</div>}
            {second && warehouseBills.length > 0 && <div className="hub-light rounded-lg border border-blue-200 bg-blue-50 p-3" style={{ color: INK }}>
              <div className="font-extrabold">1. Confirm bills in Warehouse Check</div>
              <div className="my-1 text-sm">{confirmed} of {warehouseBills.length} confirmed by you.</div>
              <Btn big color="#1d4ed8" onClick={function () { window.dispatchEvent(new CustomEvent('hub-open-warehouse-check', { detail: { wire_id: P.id, seq: P.seq, secondSignoff: true } })); }}>{confirmed === warehouseBills.length ? 'View Warehouse Check' : 'Open Warehouse Check'}</Btn>
            </div>}
            {!second && <div className="text-sm font-semibold" style={{ color: standardLeft ? '#9a3412' : '#065f46' }}>
              You checked {standardBills.length - standardLeft} of {standardBills.length} bills.{standardLeft > 0 && ' Open the remaining bills below.'}
            </div>}
            <div className="flex gap-2 items-center flex-wrap"><input value={note} onChange={function (e) { setNote(e.target.value); }} placeholder={A.ai_ok === true ? 'what you checked (optional)' : 'what you checked (required)'} className={inp} style={Object.assign({ flex: '1 1 280px' }, inpS)} />
              <Btn big color="#047857" onClick={sign} disabled={!!signDisabled}>{'✍ ' + (second && warehouseBills.length ? '2. ' : '') + 'Sign as ' + who}</Btn></div>
          </div>}</div>;
    } else if (st === 'ready_to_send' && P.funding_txn_id) {
      nextBox = <div><div className="mb-1 text-[15px] font-extrabold" style={{ color: '#065f46' }}>{'📤 Send this request to ' + P.payee_name + ' — $' + fmt(P.total)}</div>
        <div className="mb-2 font-bold" style={{ color: '#065f46' }}>{'Approved by ' + A.signoff1.name + ' and ' + A.signoff2.name + '. The money is already with ' + P.payee_name + (P.funding && P.funding.date ? ' (transfer of ' + P.funding.date + ')' : '') + ' — no wire leaves our bank. When you send, each bill’s payment is recorded against that transfer, dated ' + ((P.funding && P.funding.date) || 'the transfer date') + '.'}</div>
        {P.planned_send_date && <div className="mb-1 text-[12px]" style={{ color: SUB }}>{'Planned for ' + P.planned_send_date + ' (a label — it does not send by itself).'}</div>}
        {canSend ? <div className="flex gap-2 items-center flex-wrap">
          <label className="text-[12px] font-bold" style={{ color: SUB }}>Request sent on <input type="date" value={sendF.date} max={localToday()} onChange={function (e) { setSendF(Object.assign({}, sendF, { date: e.target.value })); }} className={inp} style={inpS} /></label>
          <Btn big color="#1d4ed8" onClick={sendRequest} disabled={busy}>{'📤 Send request ' + P.label + ' to ' + P.payee_name}</Btn></div>
          : <div style={{ color: SUB }}>Waiting for someone with “Wires: Send”.</div>}</div>;
    } else if (st === 'ready_to_send' && P.bank_auto && !manualProof) {
      // v55.83-ABK (Max, 3 Dec) — a wire straight to a vendor: nothing to type or attach. The Hub finds the money-out in KTC's own bank
      // feed (same amount + the vendor's name), marks the wire sent, records the bills PAID and closes it. A person steps in only when
      // the Hub cannot be sure (one click on the right line) or the bank feed never shows it (the proof entered by hand, as before).
      var listW = (cands && cands.candidates) || [];
      var feeMaxW = (cands && cands.auto_fee_max) || 100;
      // v55.83-ACT (review, 4 Dec) — say which lines the Hub will still take by itself and which wait for a person (and why), and warn
      // when KTC's own bank feed has gone quiet: a wire sent after that day cannot show up until the feed works again.
      var autoW = listW.filter(function (c) { return c.names_vendor && !c.why_not_auto; });
      var quietW = (cands && cands.bank_feed_quiet) || [];
      nextBox = <div>
        <div className="mb-1 text-[15px] font-extrabold" style={{ color: '#065f46' }}>{'✅ Approved — waiting for the bank · $' + fmt(P.total) + ' to ' + P.payee_name}</div>
        <div className="mb-2" style={{ color: INK }}>{'Approved by ' + A.signoff1.name + ' and ' + A.signoff2.name + '. Send exactly $' + fmt(P.total) + ' to ' + P.payee_name + ' at the bank. '}<b>There is nothing to fill in here.</b>{' The Hub checks KTC’s bank feed on every bank sync. When it sees this amount going out to ' + P.payee_name + ', it marks the wire sent, records the bills PAID and closes it.'}</div>
        {quietW.length > 0 && <div className="rounded-lg px-3 py-2 mb-2 text-[12px]" style={{ background: '#fffbeb', border: '1px solid #f59e0b', color: '#78350f' }}>
          <b>{'⚠ KTC’s bank feed is not up to date. '}</b>{quietW.map(function (q) { return q.bank + ': ' + q.note; }).join(' ')}
          {' A wire sent after that day will not show here until the bank feed works again — if it is urgent, use “Enter the proof by hand”.'}</div>}
        <div className="rounded-lg px-3 py-2 mb-2" style={{ background: listW.length ? '#fff7ed' : '#f1f5f9', border: '1px solid ' + (listW.length ? '#fdba74' : '#cbd5e1'), color: INK }}>
          {!cands ? <div style={{ color: MUTED }}>Looking in the bank feed…</div>
            : cands.error ? <div className="font-bold" style={{ color: '#b91c1c' }}>{'⛔ ' + cands.error}</div>
            : listW.length === 0 ? <div><b>🕓 Not seen in the bank yet.</b>{' The Hub has looked at every bank line from four months before ' + (cands.has_wire_date ? 'the wire date (' + cands.wire_day + ')' : 'the second signature') + ' until today. No unused money-out of this amount is there. ' + (quietW.length ? 'It looks again on every bank sync.' : 'Nothing to do — it looks again on every bank sync.')}</div>
            : <div>
              <div className="font-extrabold mb-1" style={{ color: '#9a3412' }}>{(listW.length === 1 ? 'One bank line of this amount was found.' : listW.length + ' bank lines of this amount were found — nearest the wire’s date first.') + (autoW.length ? ' The Hub takes the nearest line that names the vendor by itself — press “Look in the bank now” to do it now. If another approved wire of the same amount is nearer to that line, the line goes to that wire instead.' : ' The Hub did not take ' + (listW.length === 1 ? 'it' : 'them') + ' by itself — the reason is on each line.') + (canSend ? ' If a line is this wire, press “This is it”.' : '')}</div>
              {listW.map(function (c) {
                var over = c.amount - P.total; var okOver = over > 0.005 && over <= feeMaxW + 0.005; var bad = !c.exact && !okOver;
                return <div key={c.id} className="flex gap-2 items-center flex-wrap rounded-lg px-3 py-2 mb-1" style={{ background: '#ffffff', border: '1px solid ' + (c.names_vendor ? '#a7f3d0' : '#fed7aa') }}>
                  <span className="font-bold">{c.date}</span><span className="font-extrabold tabular-nums">−${fmt(c.amount)}</span><span className="flex-1">{c.name}</span>
                  <span className="text-[11px] font-bold" style={{ color: c.exact ? '#065f46' : okOver ? '#0e7490' : '#9a3412' }}>{c.exact ? 'exact amount' : okOver ? '+$' + fmt(over) + ' extra charge (accepted)' : (over > 0 ? '+' : '') + fmt(over) + ' different — super admin only'}</span>
                  <span className="text-[11px] font-bold" style={{ color: c.names_vendor ? '#065f46' : '#9a3412' }}>{c.names_vendor ? '✓ names the vendor' : '⚠ vendor name not shown'}</span>
                  {typeof c.days_off === 'number' ? <span className="text-[11px]" style={{ color: SUB }}>{c.days_off === 0 ? 'on the wire’s date' : c.days_off + (c.days_off === 1 ? ' day' : ' days') + ' from the wire’s date'}</span> : null}
                  {c.why_not_auto && c.names_vendor ? <span className="text-[11px] font-bold" style={{ color: '#9a3412' }}>{'Not taken by itself: ' + c.why_not_auto}</span> : null}
                  {canSend && <Btn color="#1d4ed8" onClick={function () { act({ action: 'attach', id: P.id, bank_transaction_id: c.id, names_vendor: c.names_vendor === true, override_note: bad ? ovr : '' }, function (j) { return '✅ Marked sent (' + j.sent_date + ') and ' + j.bills_paid + ' bill(s) recorded PAID — the bank line is the proof.'; }); }} disabled={busy}>🔗 This is it</Btn>}
                </div>;
              })}
              {canSend && listW.some(function (c) { var o2 = c.amount - P.total; return !c.exact && !(o2 > 0.005 && o2 <= feeMaxW + 0.005); }) && <input value={ovr} onChange={function (e) { setOvr(e.target.value); }} placeholder="if the amount is different — super admin only: why (bank fee, FX…)" className={inp} style={Object.assign({ width: '100%' }, inpS)} />}
            </div>}
        </div>
        {canSend ? <div className="flex gap-2 items-center flex-wrap">
          <Btn color="#0f766e" onClick={matchNow} disabled={busy}>🔎 Look in the bank now</Btn>
          <Btn light onClick={function () { setManualProof(true); }}>✍ Not in the bank feed? Enter the proof by hand</Btn>
          <span className="text-[11px]" style={{ color: SUB }}>By hand = the sent date, the bank’s reference and its confirmation, as before.</span></div>
          : <div style={{ color: SUB }}>Nothing to do here — the Hub closes it when the bank shows it.</div>}
      </div>;
    } else if (st === 'ready_to_send') {
      nextBox = <div>{P.bank_auto ? <div className="mb-2"><button onClick={function () { setManualProof(false); }} className="underline font-bold text-[12px]" style={{ color: '#1d4ed8' }}>← Back — let the Hub find it in the bank feed</button></div> : null}<div className="mb-1 text-[15px] font-extrabold" style={{ color: '#065f46' }}>{'📤 ' + sendWords(P) + ' — $' + fmt(P.total)}</div>
        <div className="mb-2 font-bold" style={{ color: '#065f46' }}>{'Approved by ' + A.signoff1.name + ' and ' + A.signoff2.name + '. Wire exactly $' + fmt(P.total) + ' to ' + P.payee_name + (P.payee_kind === 'vendor' ? ' (the vendor, directly)' : '') + ' from the bank, then fill this in:'}</div>
        {canSend && det.inbox_confirmation && !(sendF.file && sendF.file.inbox) && <div className="mb-2"><Btn color="#0f766e" disabled={busy} onClick={takeInboxConfirmation}>{'📥 Use the confirmation from the inbox: ' + (det.inbox_confirmation.file_name || 'bank confirmation')}</Btn></div>}
        {canSend ? <div className="flex gap-2 items-center flex-wrap">
          <label className="text-[12px] font-bold rounded-lg px-2 py-1.5" style={{ color: INK, background: '#f1f5f9', border: '1px dashed #94a3b8', cursor: 'pointer' }}>📎 {sendF.file ? sendF.file.name : '1 · Attach the bank confirmation (PDF / screenshot) — the Hub reads it'}
            <input type="file" accept="application/pdf,image/*" onChange={function (e) { var f1 = e.target.files && e.target.files[0]; e.target.value = ''; pickConfirmation(f1); }} style={{ display: 'none' }} /></label>
          <label className="text-[12px] font-bold" style={{ color: SUB }}>Sent on <input type="date" value={sendF.date} max={localToday()} onChange={function (e) { setSendF(Object.assign({}, sendF, { date: e.target.value, typed: Object.assign({}, sendF.typed, { date: true }) })); }} className={inp} style={inpS} /></label>
          <input value={sendF.ref} onChange={function (e) { setSendF(Object.assign({}, sendF, { ref: e.target.value, typed: Object.assign({}, sendF.typed, { ref: true }) })); }} placeholder="bank's wire reference #" className={inp} style={Object.assign({ width: 240 }, inpS)} />
          <Btn big color="#1d4ed8" onClick={sendIt} disabled={busy || sendF.reading}>{'📤 Mark as sent to ' + (P.payee_kind === 'vendor' ? 'the vendor' : P.payee_name)}</Btn></div>
          : <div style={{ color: SUB }}>Waiting for someone with “Wires: Send”.</div>}
        {/* v55.83-WV — what the Hub read from the bank's confirmation, and anything that does not match this wire */}
        {canSend && sendF.reading && <div className="mt-2 text-[12px] font-bold" style={{ color: '#1d4ed8' }}>🔎 Reading the confirmation…</div>}
        {canSend && sendF.read && sendF.read.error && <div className="mt-2 text-[12px] font-extrabold" style={{ color: '#b45309' }}>{'⚠ ' + sendF.read.error}</div>}
        {canSend && sendF.read && sendF.read.read && <div className="mt-2 rounded-lg p-2 text-[12px]" style={{ background: (sendF.read.warnings || []).length ? '#fff7ed' : '#ecfdf5', border: '1px solid ' + ((sendF.read.warnings || []).length ? '#fdba74' : '#a7f3d0'), color: INK }}>
          <div className="font-extrabold mb-0.5">{'🔎 Read from the confirmation — check it before you press “Mark as sent”:'}</div>
          <div>{['Reference ' + (sendF.read.read.reference || '—') + (sendF.read.read.transaction_number ? ' · Transaction ' + sendF.read.read.transaction_number : ''), 'Wire date ' + (sendF.read.read.sent_date || '—'), 'Amount ' + (sendF.read.read.amount != null ? (sendF.read.read.currency ? sendF.read.read.currency + ' ' + fmt(sendF.read.read.amount) : fmt(sendF.read.read.amount) + ' (currency not shown — unverified)') : '—'), 'To ' + (sendF.read.read.beneficiary || '—'), sendF.read.read.status ? 'Status ' + sendF.read.read.status : null].filter(Boolean).join(' · ')}</div>
          {(sendF.read.warnings || []).map(function (w, i) { return <div key={i} className="font-bold" style={{ color: '#9a3412' }}>{'⚠ ' + w}</div>; })}
          {((sendF.typed && sendF.typed.date && sendF.read.fill && sendF.read.fill.sent_date && sendF.read.fill.sent_date !== sendF.date) || (sendF.typed && sendF.typed.ref && sendF.read.fill && sendF.read.fill.reference && sendF.read.fill.reference !== sendF.ref)) && <div className="mt-0.5" style={{ color: SUB }}>You typed your own value in a box, so it was kept. <button onClick={function () { setSendF(Object.assign({}, sendF, { date: sendF.read.fill.sent_date || sendF.date, ref: sendF.read.fill.reference || sendF.ref, typed: {}, filledFrom: sendF.file })); }} className="underline font-bold" style={{ color: '#1d4ed8' }}>Use what was read</button></div>}
        </div>}</div>;
    } else if (st === 'sent') {
      nextBox = <div><div className="mb-1" style={{ color: INK }}>{(P.sent.after_the_fact ? '🕘 Recorded after the fact — sent about ' : 'Sent ') + P.sent.date + ' (ref ' + P.sent.reference + '). The Hub looks for the $' + fmt(amountNow) + ' money-out in the bank feed by itself (every bank sync / statement import) — when exactly one wire-looking line fits, the bills become PAID automatically. You can always pick the line yourself below. A line up to $' + ((cands && cands.auto_fee_max) || 100) + ' more is accepted — the extra is ' + (P.payee_kind === 'vendor' ? 'booked with the bill it paid (that bill’s category — cost of goods by default).' : 'part of the ' + P.payee_name + ' line, filed under professional fees.')}</div>
        {P.sent.after_the_fact && P.sent.after_the_fact_note && <div className="text-[11px] mb-1" style={{ color: SUB }}>{'Why: “' + P.sent.after_the_fact_note + '”'}</div>}
        <div className="flex gap-2 items-center flex-wrap mb-2">
          {canSend && <Btn color="#0f766e" onClick={matchNow} disabled={busy}>🔎 Look in the bank now</Btn>}
          {canSend && !dateAsk && <Btn light onClick={function () { setDateAsk({ date: P.sent.date || '', reason: '', err: '' }); }}>📅 Wrong date? Change the sent date</Btn>}
        </div>
        {dateAsk && <div className="rounded-lg p-2 mb-2" style={{ background: '#eff6ff', border: '1px solid #93c5fd' }}>
          <div className="flex gap-2 items-center flex-wrap">
            <label className="text-[12px] font-bold" style={{ color: SUB }}>Really sent on <input type="date" value={dateAsk.date} onChange={function (e) { setDateAsk(Object.assign({}, dateAsk, { date: e.target.value, err: '' })); }} className={inp} style={inpS} /></label>
            <input value={dateAsk.reason} onChange={function (e) { setDateAsk(Object.assign({}, dateAsk, { reason: e.target.value, err: '' })); }} placeholder="why (e.g. the bank sent it on the 12th)" className={inp} style={Object.assign({ flex: '1 1 240px' }, inpS)} />
            <Btn color="#1d4ed8" onClick={saveSentDate} disabled={busy}>📅 Save date &amp; look again</Btn><Btn light onClick={function () { setDateAsk(null); }}>Cancel</Btn></div>
          {dateAsk.err && <div className="mt-1 text-[12px] font-extrabold" style={{ color: '#b91c1c' }}>{'⛔ ' + dateAsk.err}</div>}</div>}
        {cands && (cands.candidates || []).length > 1 && <div className="text-[12px] font-extrabold mb-1" style={{ color: '#9a3412' }}>{cands.candidates.length + ' bank lines could be this wire — the Hub never guesses. Pick the right one:'}</div>}
        {!cands ? <div style={{ color: MUTED }}>Looking in the bank feed…</div> : (cands.candidates || []).length === 0
          ? <div style={{ color: SUB }}>{cands.error || 'Not in the bank feed yet (searched 3 days before to 2 weeks after ' + P.sent.date + ').'} <button onClick={function () { loadCands(P.id); }} className="underline font-bold" style={{ color: '#1d4ed8' }}>look again</button></div>
          : <div>{cands.candidates.map(function (c) {
            return <div key={c.id} className="flex gap-2 items-center flex-wrap rounded-lg px-3 py-2 mb-1" style={{ background: c.exact ? '#ecfdf5' : '#fff7ed', border: '1px solid ' + (c.exact ? '#a7f3d0' : '#fed7aa'), color: INK }}>
              <span className="font-bold">{c.date}</span><span className="font-extrabold tabular-nums">−${fmt(c.amount)}</span><span className="flex-1">{c.name}</span>
              <span className="text-[11px] font-bold" style={{ color: c.exact ? '#065f46' : (c.amount - amountNow > 0 && c.amount - amountNow <= ((cands && cands.auto_fee_max) || 100) + 0.005) ? '#0e7490' : '#9a3412' }}>{c.exact ? 'exact amount' : (c.amount - amountNow > 0 && c.amount - amountNow <= ((cands && cands.auto_fee_max) || 100) + 0.005) ? '+$' + fmt(c.amount - amountNow) + ' extra charge (accepted)' : (c.amount - amountNow > 0 ? '+' : '') + fmt(c.amount - amountNow) + ' different — super admin only'}</span>
              {canSend && <Btn color="#1d4ed8" onClick={function () { act({ action: 'attach', id: P.id, bank_transaction_id: c.id, override_note: c.exact ? '' : ovr }, function (j) { return '🔗 Attached — ' + j.bills_paid + ' bill(s) now recorded paid.'; }); }} disabled={busy}>🔗 This is it</Btn>}
            </div>;
          })}{cands.candidates.some(function (c) { return !c.exact && !(c.amount - amountNow > 0 && c.amount - amountNow <= ((cands && cands.auto_fee_max) || 100) + 0.005); }) && <input value={ovr} onChange={function (e) { setOvr(e.target.value); }} placeholder="if the amount is different — super admin only: why (bank fee, FX…)" className={inp} style={Object.assign({ width: '100%' }, inpS)} />}</div>}</div>;
    } else if (st === 'awaiting_proof') {
      nextBox = <div><div className="mb-2" style={{ color: INK }}>{'In the bank. Now add ' + P.payee_name + '’s proof that it paid the vendors: tick the bills it covers in the table below (' + P.rtm_pending + ' still without proof), then:'}</div>
        {(perms.send || perms.prepare) ? <div className="flex gap-2 items-center flex-wrap">
          <label className="text-[12px] font-bold" style={{ color: SUB }}>{P.payee_name} paid on <input type="date" value={proofF.date} onChange={function (e) { setProofF(Object.assign({}, proofF, { date: e.target.value })); }} className={inp} style={inpS} /></label>
          <input value={proofF.ref} onChange={function (e) { setProofF(Object.assign({}, proofF, { ref: e.target.value })); }} placeholder="their reference (optional)" className={inp} style={Object.assign({ width: 180 }, inpS)} />
          <label className="text-[12px] font-bold rounded-lg px-2 py-1.5" style={{ color: INK, background: '#f1f5f9', border: '1px dashed #94a3b8', cursor: 'pointer' }}>📎 {proofF.file ? proofF.file.name : 'their proof (PDF / screenshot)'}
            <input type="file" accept="application/pdf,image/*" onChange={function (e) { setProofF(Object.assign({}, proofF, { file: e.target.files && e.target.files[0] })); }} style={{ display: 'none' }} /></label>
          <Btn big color="#a21caf" onClick={addProof} disabled={busy}>📎 Save proof</Btn></div> : <div style={{ color: SUB }}>Waiting for someone with “Wires: Send”.</div>}</div>;
    } else if (st === 'complete') { nextBox = <div className="font-bold" style={{ color: '#065f46' }}>🏁 Done — approved, sent, in the bank{P.paid_through ? ', and every bill has ' + P.payee_name + '’s proof' : ''}.{P.sent && P.sent.from_bank ? ' Proof: KTC’s own bank feed — ' + (P.sent.auto ? 'found by the Hub, nothing was typed.' : 'the bank line was confirmed by ' + P.sent.by + '.') : ''}</div>; }

    return <div className="nt-paper rounded-xl p-4" style={{ border: '2px solid #6366f1' }}>
      {PRE_WIRE[st] && <div className="rounded-lg px-3 py-2 mb-3 text-[12px] font-bold" style={{ background: '#f1f5f9', color: '#0f172a', border: '1px solid #cbd5e1' }}>
        📝 This is a PRE-WIRE — nothing has been approved or sent. {perms.prepare ? 'You can ✏ Change it (bills, amounts, fee, who gets it) or 🗑 Delete it; the bills go back to open.' : 'The preparer can still change or delete it.'} Changing it after a signature clears that signature.</div>}
      <div className="flex gap-2 items-center flex-wrap mb-3">
        {props.onBackToBills && <Btn light onClick={props.onBackToBills} disabled={busy}>← Back to Bills</Btn>}
        <Btn light onClick={function () { setDet(null); }}>← All wires</Btn>
        <div className="text-[16px] font-extrabold" style={{ color: INK }}><span className="font-mono">{P.label}</span>{' · $' + fmt(amountNow) + ' to ' + P.payee_name}</div>
        {/* v55.83-SD (Max Nov 12 09:44: "after creating the wire from bills it is seen as a prewire status that can be cancelled or modified by the user") */}
        {PRE_WIRE[st] && <span className="px-2 py-1 rounded text-[11px] font-extrabold" style={{ background: '#0f172a', color: '#ffffff' }}>PRE-WIRE</span>}
        <span className="px-2 py-1 rounded text-[11px] font-extrabold" style={PST[st]}>{st === 'ready_to_send' && P.bank_auto ? 'approved — waiting for the bank' : PKG_STATUS_LABEL[st]}</span>
        <div className="flex-1" />
        {perms.prepare && P.raw_status === 'draft' && <Btn light onClick={function () { startChange(det); }}>✏ Change</Btn>}
        {/* v55.83-RL (Max 12:17: "ability to delete the wire and everything return to previous state") */}
        {perms.prepare && P.raw_status === 'draft' && (st !== 'ready_to_send' || perms.superAdmin) && <Btn color="#b91c1c" onClick={function () { setDelAsk({ mode: 'erase', reason: '' }); }}>{st === 'ready_to_send' ? '🗑 Delete / cancel (super admin)' : '🗑 Delete wire'}</Btn>}
        {/* v55.83-RZ (Max 00:18 + "1 yes") — after both signatures only the super admin can delete or cancel it */}
        {P.raw_status === 'draft' && st === 'ready_to_send' && !perms.superAdmin && <span className="text-[10px] font-bold" style={{ color: MUTED }}>Both signatures are in — only the super admin can delete or cancel it now.</span>}
        {perms.undo && (P.raw_status === 'sent' || P.raw_status === 'attached') && <Btn color="#7f1d1d" onClick={function () { setDelAsk({ mode: 'undo', reason: '' }); }}>↩ Undo &amp; delete wire</Btn>}
        {!perms.undo && (P.raw_status === 'sent' || P.raw_status === 'attached') && <span className="text-[10px]" style={{ color: MUTED }}>A sent wire can be undone only by the super admin.</span>}
      </div>
      {/* Max 8 Dec 2026 — once the money went out: ✉ email each vendor which bills it paid (a person presses Send) */}
      {P.sent && (P.raw_status === 'sent' || P.raw_status === 'attached') && <WirePaidEmail userId={userProfile && userProfile.id} wire={{ kind: 'package', id: P.id, label: P.label, date: P.sent.date, amount: amountNow, reference: P.sent.reference }}
        lines={(det.lines || []).map(function (l) { var b = l.bill || {}; return { bill_id: l.bill_id, vendor_name: b.vendor_name, bill_number: b.bill_number, release_number: b.release_number, bill_date: b.bill_date, amount: l.amount }; })} />}
      {/* v55.83-RO (Max 20:50: "i need to be able to delete a wire that is in progress") — asked right here, no pop-up */}
      {delAsk && <div className="rounded-xl p-3 mb-3" style={{ background: '#fee2e2', border: '2px solid #b91c1c' }}>
        <div className="text-[13px] font-extrabold mb-1" style={{ color: '#7f1d1d' }}>{delAsk.mode === 'erase' ? '🗑 Delete this wire? Its bills go back to how they were (nothing was paid). The history keeps a copy.' : '↩ Undo this SENT wire? The bill payments it recorded are voided, the bills go back to how they were, the bank line is freed. The wire stays on record as undone.'}</div>
        <div className="flex gap-2 items-center flex-wrap">
          {/* v55.83-RV (Max 22:47: "i cannot delete..it doesn't work") — the button was greyed out until a reason was typed and said
              nothing; now it always answers: what is missing, or the server's own reason, right here in the box */}
          <input autoFocus value={delAsk.reason} onChange={function (e) { setDelAsk(Object.assign({}, delAsk, { reason: e.target.value, err: '' })); }} placeholder={delAsk.mode === 'erase' ? 'Why is it being deleted? (required — e.g. made by mistake)' : 'Why is it being undone? (required — at least 10 characters)'} className={inp} style={Object.assign({ flex: '1 1 320px', borderColor: delAsk.err ? '#dc2626' : '#cbd5e1' }, inpS)} />
          <Btn big color="#b91c1c" disabled={busy} onClick={function () {
            var need = delAsk.mode === 'erase' ? 3 : 10;
            if (delAsk.reason.trim().length < need) { setDelAsk(Object.assign({}, delAsk, { err: 'Type why first (at least ' + need + ' characters) — it is kept with the wire’s history.' })); return; }
            var wasErase = delAsk.mode === 'erase'; var idD = P.id;
            act({ action: 'delete_wire', id: idD, reason: delAsk.reason }, wasErase ? '🗑 Wire deleted — everything is back to how it was.' : '↩ Wire undone — everything is back to how it was before it.',
              function () { setDelAsk(null); if (wasErase) { setDet(null); } else { open(idD); } })
              .then(function (j) { if (!(j && j.ok)) { setDelAsk(function (d0) { return d0 ? Object.assign({}, d0, { err: (j && j.error) || 'The wire was not deleted — the server did not say why.' }) : d0; }); } });
          }}>{busy ? 'Working…' : (delAsk.mode === 'erase' ? '🗑 Delete it' : '↩ Undo it')}</Btn>
          <Btn light onClick={function () { setDelAsk(null); }}>Keep it</Btn>
        </div>
        {delAsk.err && <div className="mt-2 rounded-lg px-3 py-2 text-[12px] font-extrabold" style={{ background: '#ffffff', color: '#b91c1c', border: '1px solid #fca5a5' }}>{'⛔ ' + delAsk.err}</div>}
      </div>}
      {viewLine && <BillReviewModal line={viewLine} userId={userProfile && userProfile.id} toast={toast}
        canReview={!!perms.signoff && P.raw_status === 'draft' && st !== 'awaiting_2nd'} reviewedByMe={((A && A.my_reviewed) || []).indexOf(viewLine.bill_id) >= 0}
        onReviewed={function () { return reviewBill(viewLine); }} onClose={function () { setViewLine(null); }} />}
      {/* progress */}
      <div className="flex gap-1 flex-wrap mb-3">
        {steps.map(function (s0, i) {
          var cur = !s0[1] && (i === 0 || steps[i - 1][1]);
          return <div key={i} className="rounded-lg px-2 py-1 text-[11px] font-extrabold" style={s0[1] ? { background: '#d1fae5', color: '#065f46' } : cur ? { background: '#1e293b', color: '#ffffff' } : { background: '#f1f5f9', color: '#94a3b8' }}>{(s0[1] ? '✓ ' : (i + 1) + ' · ') + s0[0]}</div>;
        })}
      </div>
      {/* v55.83-WV (Max 21 Nov) — the two dates kept apart: when the wire was made in the Hub, and when it really went (per the bank) */}
      <div className="rounded-lg px-3 py-2 mb-3 flex gap-x-5 gap-y-1 items-center flex-wrap text-[12px]" style={{ background: '#ffffff', border: '1px solid #e2e8f0', color: INK }}>
        <span><span style={{ color: MUTED }}>Created in the Hub </span><b>{localStamp(P.created_at)}</b>{P.created_by ? <span style={{ color: MUTED }}>{' by ' + P.created_by}</span> : null}</span>
        {P.sent && P.sent.date ? <span><span style={{ color: MUTED }}>{P.funding_txn_id ? 'Date funds used ' : 'Sent (per the bank confirmation) '}</span><b>{P.sent.date}</b></span>
          : <span><span style={{ color: MUTED }}>{P.funding_txn_id ? 'Planned date funds used ' : 'Planned wire date '}</span><b>{P.planned_send_date || 'not set'}</b><span style={{ color: MUTED }}>{' · not marked sent yet'}</span>
            {P.raw_status === 'draft' && (perms.prepare || perms.send) && !wireDateAsk && <button onClick={function () { setWireDateAsk({ date: P.planned_send_date || '', reason: '' }); }} className="ml-2 underline font-bold" style={{ color: '#1d4ed8' }}>📅 Change</button>}</span>}
        {wireDateAsk && P.raw_status === 'draft' && <span className="flex gap-2 items-center flex-wrap">
          <input type="date" value={wireDateAsk.date} onChange={function (e) { setWireDateAsk(Object.assign({}, wireDateAsk, { date: e.target.value })); }} className={inp} style={inpS} />
          <input value={wireDateAsk.reason} onChange={function (e) { setWireDateAsk(Object.assign({}, wireDateAsk, { reason: e.target.value })); }} placeholder="why (optional)" className={inp} style={Object.assign({ width: 180 }, inpS)} />
          <Btn color="#1d4ed8" onClick={saveWireDate} disabled={busy}>Save date</Btn><Btn light onClick={function () { setWireDateAsk(null); }}>Cancel</Btn>
          {(A && (A.signoff1 || A.signoff2)) ? <span className="text-[11px]" style={{ color: MUTED }}>The signatures stay — the date is not part of what was signed.</span> : null}</span>}
      </div>
      {/* the ONE thing to do now */}
      <div className="rounded-xl p-3 mb-3 text-[13px]" style={{ background: '#f8fafc', border: '2px solid #1e293b' }}>
        <div className="text-[11px] font-extrabold mb-1" style={{ color: MUTED, letterSpacing: 1 }}>NEXT STEP</div>{nextBox}</div>

      {/* v55.83-SP — the transfer this request draws from, and the request vendor by vendor */}
      {P.funding_txn_id && <div className="rounded-xl p-3 mb-3" style={{ background: '#ffffff', border: '1px solid #cbd5e1' }}>
        <div className="text-[13px] font-extrabold mb-1" style={{ color: INK }}>{'💰 Request ' + P.label + ' — drawn from a transfer to ' + P.payee_name}</div>
        {!P.funding || P.funding.missing ? <div className="text-[12px] font-bold" style={{ color: '#b91c1c' }}>⛔ The transfer is no longer marked as sent to {P.payee_name}. Mark it again in All Transactions, or change this request.</div>
          : <div className="flex gap-4 flex-wrap text-[12px] font-bold" style={{ color: INK }}>
            <span>{'Transfer of ' + P.funding.date + ': $' + fmt(P.funding.amount)}</span>
            <span style={{ color: SUB }}>{'bills are recorded paid on ' + P.funding.date + (P.sent && P.sent.date ? ' · request sent ' + P.sent.date : (P.planned_send_date ? ' · planned for ' + P.planned_send_date : ''))}</span>
            <span style={{ color: SUB }}>{'bills paid from it $' + fmt(P.funding.bills) + ' · service fees $' + fmt(P.funding.fees)}</span>
            <span className="font-extrabold" style={{ color: P.funding.remaining > 0.005 ? '#92400e' : '#065f46' }}>{P.funding.remaining > 0.005 ? '$' + fmt(P.funding.remaining) + ' still unused — waiting for bills' : 'fully used ✓'}</span>
            {P.funding.fit && <span className="font-extrabold" style={{ color: P.funding.fit.fits ? '#065f46' : '#b91c1c' }}>{P.funding.fit.fits ? 'after this request: $' + fmt(P.funding.fit.left_after) + ' left' : '⛔ this request is $' + fmt(P.funding.fit.over_by) + ' more than what is left — change it'}</span>}
            {P.funding.other_requests.length > 0 && <span style={{ color: SUB }}>{'also on this transfer: ' + P.funding.other_requests.map(function (r) { return r.label + ' $' + fmt(r.total); }).join(', ')}</span>}
          </div>}
        {P.funding && (P.funding.currency_mismatch || []).length > 0 && <div className="mt-2 rounded-lg p-2 text-[12px] font-extrabold" style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fca5a5' }}>
          {'⚠ Currency does not match: the transfer is in ' + P.funding.currency + ' but ' + P.funding.currency_mismatch.map(function (c) { return c.vendor + ' ' + c.bill_number + ' is in ' + c.currency; }).join('; ') + '. Amounts are not converted — check before sending.'}</div>}
        <div className="mt-2 flex gap-2 flex-wrap items-center">
          <Btn light onClick={function () { printCopy('payee'); }}>{'🖨 Copy for ' + P.payee_name}</Btn>
          <Btn light onClick={function () { printCopy('ktc'); }}>🖨 Our copy (bill by bill)</Btn>
          <span className="text-[11px]" style={{ color: MUTED }}>{'Both carry ' + P.label + ' and a reference per vendor. ' + P.payee_name + '’s copy shows vendors, number of bills and totals only.'}</span>
        </div>
        {(P.by_vendor || []).length > 0 && <div className="overflow-x-auto rounded-lg mt-2" style={{ border: '1px solid #e2e8f0' }}><table className="w-full text-[12px]">
          <thead><tr style={{ background: '#f1f5f9', color: SUB }}><th className="px-2 py-1.5 text-left">Reference</th><th className="px-2 py-1.5 text-left">{'Vendor ' + P.payee_name + ' pays'}</th><th className="px-2 py-1.5 text-right">Bills</th><th className="px-2 py-1.5 text-right">Amount</th><th className="px-2 py-1.5 text-left">{P.payee_name + '’s wire copy'}</th></tr></thead>
          <tbody style={{ color: INK }}>
            {P.by_vendor.map(function (v) { return <tr key={v.ref} style={{ borderTop: '1px solid #e2e8f0' }}><td className="px-2 py-1.5 font-extrabold">{v.ref}</td><td className="px-2 py-1.5 font-bold">{v.vendor}{v.partial ? <span className="ml-1 text-[11px]" style={{ color: '#92400e' }}>{'(' + v.partial + ' paid in part)'}</span> : null}</td><td className="px-2 py-1.5 text-right">{v.bills}</td><td className="px-2 py-1.5 text-right font-bold">{'$' + fmt(v.amount)}</td>
              <td className="px-2 py-1.5">{P.raw_status !== 'attached' ? <span style={{ color: MUTED }}>after the request is sent</span> : <span className="flex gap-2 items-center flex-wrap">
                {(v.copies || []).map(function (c) { return <button key={c.id} onClick={function () { openFile(c.path); }} className="underline font-bold" style={{ color: '#1d4ed8' }}>{'📎 ' + (c.file_name || 'wire copy') + (c.paid_date ? ' · wired ' + c.paid_date : '')}</button>; })}
                {(v.waiting_line_ids || []).length === 0 ? <span className="font-extrabold" style={{ color: '#065f46' }}>✓ in</span>
                  : <span className="flex gap-2 items-center"><span className="font-extrabold" style={{ color: '#92400e' }}>{'⏳ waiting' + ((v.copies_in || 0) > 0 ? ' for ' + v.waiting_line_ids.length + ' of ' + v.bills + ' bills' : '')}</span>
                    <Btn light onClick={function () { setVCopy({ ref: v.ref, vendor: v.vendor, line_ids: v.waiting_line_ids, date: '', refText: '', file: null, err: '' }); }}>📎 Attach copy</Btn></span>}
              </span>}</td></tr>; })}
            <tr style={{ borderTop: '2px solid #cbd5e1', background: '#f8fafc' }}><td className="px-2 py-1.5 font-extrabold" colSpan={3}>{P.payee_name + ' service fee' + (P.fee_note ? ' (' + P.fee_note + ')' : '')}</td><td className="px-2 py-1.5 text-right font-bold">{'$' + fmt(P.fee_amount)}</td><td></td></tr>
            <tr style={{ background: '#f8fafc' }}><td className="px-2 py-1.5 font-extrabold" colSpan={3}>Request total</td><td className="px-2 py-1.5 text-right font-extrabold">{'$' + fmt(P.total)}</td><td></td></tr>
          </tbody></table></div>}
        {vCopy && <div className="rounded-lg p-2 mt-2" style={{ background: '#faf5ff', border: '1px solid #d8b4fe' }}>
          <div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>{'📎 ' + P.payee_name + '’s wire copy for ' + vCopy.vendor + ' — ' + vCopy.ref}</div>
          <div className="flex gap-2 items-center flex-wrap">
            <label className="text-[12px] font-bold" style={{ color: SUB }}>Wired on <input type="date" value={vCopy.date} onChange={function (e) { setVCopy(Object.assign({}, vCopy, { date: e.target.value, err: '' })); }} className={inp} style={inpS} /></label>
            <input value={vCopy.refText} onChange={function (e) { setVCopy(Object.assign({}, vCopy, { refText: e.target.value })); }} placeholder={'their wire reference (optional)'} className={inp} style={Object.assign({ width: 220 }, inpS)} />
            <label className="text-[12px] font-bold rounded-lg px-2 py-1.5" style={{ color: INK, background: '#f1f5f9', border: '1px dashed #94a3b8', cursor: 'pointer' }}>📎 {vCopy.file ? vCopy.file.name : 'the wire copy (PDF / picture)'}
              <input type="file" accept="application/pdf,image/*" onChange={function (e) { setVCopy(Object.assign({}, vCopy, { file: e.target.files && e.target.files[0], err: '' })); }} style={{ display: 'none' }} /></label>
            <Btn color="#7e22ce" onClick={saveVendorCopy} disabled={busy}>Save copy</Btn><Btn light onClick={function () { setVCopy(null); }}>Cancel</Btn></div>
          {vCopy.err && <div className="mt-1 text-[12px] font-extrabold" style={{ color: '#b91c1c' }}>{'⛔ ' + vCopy.err}</div>}</div>}
        {P.raw_status === 'attached' && perms.send && !feeAsk && <div className="mt-2"><Btn light onClick={function () { setFeeAsk({ fee: String(P.fee_amount || 0), reason: '', err: '' }); }}>✏ Change the service fee</Btn>
          {/* v55.83-SU (Max: "We can book it as a professional fee, or we can put it as remaining waiting for bills") */}
          {P.funding && !P.funding.missing && P.funding.remaining > 0.005 && <span> <Btn light onClick={function () { setFeeAsk({ fee: (Math.round(((Number(P.fee_amount) || 0) + P.funding.remaining) * 100) / 100).toFixed(2), reason: 'Book the unused $' + fmt(P.funding.remaining) + ' of the transfer as the service fee', err: '' }); }}>{'💰 Book the unused $' + fmt(P.funding.remaining) + ' as the service fee'}</Btn></span>}
          <span className="text-[11px]" style={{ color: MUTED }}> No new signatures — a reason is kept in the history.</span></div>}
        {feeAsk && <div className="rounded-lg p-2 mt-2" style={{ background: '#eff6ff', border: '1px solid #93c5fd' }}>
          <div className="flex gap-2 items-center flex-wrap">
            <label className="text-[12px] font-bold" style={{ color: SUB }}>Service fee $ <input value={feeAsk.fee} inputMode="decimal" onChange={function (e) { setFeeAsk(Object.assign({}, feeAsk, { fee: e.target.value, err: '' })); }} className={inp} style={Object.assign({ width: 110 }, inpS)} /></label>
            <input value={feeAsk.reason} onChange={function (e) { setFeeAsk(Object.assign({}, feeAsk, { reason: e.target.value, err: '' })); }} placeholder="why it changes" className={inp} style={Object.assign({ flex: '1 1 240px' }, inpS)} />
            <Btn color="#1d4ed8" onClick={saveFee} disabled={busy}>Save fee</Btn><Btn light onClick={function () { setFeeAsk(null); }}>Cancel</Btn></div>
          {P.funding && !P.funding.missing && <div className="mt-1 text-[11px]" style={{ color: SUB }}>{'Room on the transfer: the fee can be at most $' + fmt((Number(P.fee_amount) || 0) + Math.max(0, P.funding.remaining)) + '.'}</div>}
          {feeAsk.err && <div className="mt-1 text-[12px] font-extrabold" style={{ color: '#b91c1c' }}>{'⛔ ' + feeAsk.err}</div>}</div>}
      </div>}

      {/* the bills */}
      {/* v55.83-ZP — the partner-fee share is shown apart (its own column) but is the SAME bill lines: never added a second time */}
      <div className="text-[13px] font-extrabold mb-1" style={{ color: INK }}>{'Bills on this wire (' + det.lines.length + ') · bills $' + fmt(P.partner_fee > 0 ? P.other_bills : P.bills_total) + (P.partner_fee > 0 ? ' + partner fee $' + fmt(P.partner_fee) : '') + (P.fee_amount > 0 ? ' + ' + P.payee_name + ' fee $' + fmt(P.fee_amount) + (P.fee_note ? ' (' + P.fee_note + ')' : '') : '') + (P.partner_fee > 0 || P.fee_amount > 0 ? ' = $' + fmt(P.total) : '')}
        {(st === 'awaiting_2nd' && perms.signoff && !A.i_signed_first) ? null /* v55.83 wire one-list: the second signer uses Check the bills — one button */ : <>{perms.warehouse && det.lines.length ? <button type="button" onClick={function () { try { window.dispatchEvent(new CustomEvent('hub-open-warehouse-check', { detail: { wire_id: P.id, seq: P.seq } })); } catch (eW) {} }} className="ml-2 px-2 py-0.5 text-[11px] font-extrabold" style={{ background: '#000000', color: '#ffffff', border: '1px solid #000000', borderRadius: 2, letterSpacing: '0.04em' }} title="Opens Bills → Warehouse check showing ONLY the bills on this wire: billed vs scanned into the warehouse, PASS or FAIL per bill">🏭 Check these bills against the warehouse</button> : null}</>}{/* v55.83-ZL (Max 26 Nov) */}</div>
      {P.partner_fee > 0 && <div className="text-[11px] mb-1" style={{ color: SUB }}>The partner fee is the partner-fee bill’s share of this wire. It is counted once, as that bill (in C · Partner fee in the P&L), never also as a fee or a second bill.</div>}
      <div className="overflow-x-auto rounded-lg mb-3" style={{ border: '1px solid #e2e8f0' }}><table className="w-full text-[12px]">
        <thead><tr style={{ background: '#f1f5f9', color: SUB }}>
          {canTick ? <th className="px-2 py-1.5"></th> : null}
          <th className="px-2 py-1.5 text-left">Vendor · bill</th>
          <th className="px-2 py-1.5 text-left">Category · dates</th>
          <th className="px-2 py-1.5 text-right whitespace-nowrap">Bill total</th><th className="px-2 py-1.5 text-right whitespace-nowrap">On this wire</th>{P.partner_fee > 0 ? <th className="px-2 py-1.5 text-right" title="The partner-fee bill’s share of this wire — the same money as its line, shown in its own column, counted once">Partner fee</th> : null}
          <th className="px-2 py-1.5 text-left">Bill details</th>{P.paid_through ? <th className="px-2 py-1.5 text-left">{P.payee_name} proof</th> : null}</tr></thead>
        <tbody style={{ color: INK }}>
          {det.lines.map(function (l) {
            var b = l.bill || {}; var before = l.other_payments || [];
            var revs = ((A && A.reviews) || []).filter(function (r) { return r.bill_id === l.bill_id; }); var mineRv = revs.some(function (r) { return r.me; });
            return <tr key={l.line_id} style={{ borderTop: '1px solid #f1f5f9', verticalAlign: 'top' }}>
              {canTick ? <td className="px-2 py-1.5">{!l.rtm.confirmed_at ? <input type="checkbox" style={{ width: 16, height: 16 }} checked={!!proofF.ticks[l.line_id]} onChange={function (e) { var t2 = Object.assign({}, proofF.ticks); t2[l.line_id] = e.target.checked; setProofF(Object.assign({}, proofF, { ticks: t2 })); }} /> : '✓'}</td> : null}
              <td className="px-2 py-1.5" style={{ maxWidth: 320, overflowWrap: 'anywhere' }}>
                <div className="font-bold">{b.vendor_name || 'Vendor unavailable'}</div>
                <div className="text-[11px]" style={{ color: SUB }}>{b.bill_number || '—'}{/^Created from Nextrade\b/i.test(b.notes || '') ? ' · Nextrade bank-feed bill' : ''}</div>
                {l.will_mark && P.raw_status === 'draft' && <div className="text-[10px]" style={{ color: SUB }}>{'Paid through ' + P.payee_name + ' when sent'}</div>}
              </td>
              <td className="px-2 py-1.5">
                <div>{b.category ? String(b.category).replace(/_/g, ' ') : '—'}</div>
                <div className="text-[11px] whitespace-nowrap" style={{ color: SUB }}>{b.bill_date || 'Bill date missing'}</div>
                {b.due_date && <div className="text-[11px] whitespace-nowrap" style={{ color: SUB }}>{'Due ' + b.due_date}</div>}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">${fmt(b.total_amount)}</td>
              {/* v55.83-ZP — each line's money sits in exactly ONE of the two columns: This wire (other bills) or Partner fee */}
              {P.partner_fee > 0 && isPartnerFee(b) ? <td className="px-2 py-1.5 text-right tabular-nums" style={{ color: MUTED }}>—</td> : <td className="px-2 py-1.5 text-right tabular-nums font-extrabold">${fmt(l.amount)}</td>}
              {P.partner_fee > 0 ? <td className="px-2 py-1.5 text-right tabular-nums font-extrabold" style={{ color: '#7c2d12' }}>{isPartnerFee(b) ? '$' + fmt(l.amount) : ''}</td> : null}
              <td className="px-2 py-1.5">
                <button onClick={function () { setViewLine(l); }} className="px-2 py-1 rounded-lg text-[11px] font-extrabold whitespace-nowrap" style={mineRv ? { background: '#dcfce7', color: '#14532d', border: '1px solid #86efac' } : { background: '#4f46e5', color: '#ffffff' }}>{st === 'awaiting_2nd' ? 'View bill' : mineRv ? '✓ Checked · view' : perms.signoff && P.raw_status === 'draft' ? '👁 Open & check' : 'View bill'}</button>
                {revs.length > 0 && <div className="text-[10px] mt-0.5" style={{ color: SUB }}>{'Checked by ' + revs.map(function (r) { return r.by; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', ')}</div>}
                {before.length > 0 && <div className="text-[11px]" style={{ color: SUB }}>{'Paid before $' + fmt(before.reduce(function (sum, payment) { return sum + (Number(payment.amount) || 0); }, 0))}</div>}
                <details className="text-[11px] mt-0.5" style={{ color: SUB }}>
                  <summary className="cursor-pointer">{!wireReady(b) && P.raw_status === 'draft' ? 'Unvalidated · bill fields' : 'Bill fields'}</summary>
                  {!wireReady(b) && P.raw_status === 'draft' ? <ValidateInline billId={l.bill_id} total={b.total_amount} label={(b.vendor_name || '') + ' bill ' + (b.bill_number || '—')} dir={b.shipment_direction} btype={b.bill_type} userId={userProfile && userProfile.id} meName={userProfile && userProfile.name} canValidate={!!perms.bills} onDone={function () { toast.success('✓ Validated.'); recheck(); }} /> : b.validation_status !== 'validated' && P.payee_kind === 'affiliate' && validationExempt(b) ? <div>{NEXTRADE_BILL_NOTE}</div> : null}
                  <BillFields bill={b} editable={P.raw_status === 'draft' && !!perms.prepare} busy={busy} releaseOptional={P.payee_kind === 'affiliate'} onSave={function (field, value, done) { saveField(l.bill_id, field, value, done); }} />
                </details>
              </td>
              {P.paid_through ? <td className="px-2 py-1.5 text-[11px]">{l.rtm.confirmed_at ? <span style={{ color: '#065f46' }}>✓ paid {l.rtm.paid_date}{l.rtm.reference ? ' · ' + l.rtm.reference : ''}</span> : <span style={{ color: MUTED }}>—</span>}</td> : null}
            </tr>;
          })}
        </tbody></table></div>

      {/* the record: checks, AI, signatures, proofs */}
      <button onClick={function () { setShowMore(!showMore); }} className="text-[12px] font-extrabold mb-2" style={{ color: '#1d4ed8' }}>{(showMore ? '▾' : '▸') + ' The full record — every check, the AI review, signatures and proof files'}</button>
      {showMore && <div className="rounded-xl p-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0' }}>
        <div className="text-[12px] font-extrabold mb-1" style={{ color: INK }}>{'🤖 Checks' + (det.frozen_checks ? ' (as signed)' : '') + (A.checked_at ? ' · ' + d16(A.checked_at) + (A.checked_by ? ' by ' + A.checked_by : '') : '')}</div>
        {(det.checks.checks || []).map(function (c, i) {
          var s = c.level === 'block' ? { bg: '#fee2e2', fg: '#7f1d1d', ic: '⛔' } : c.level === 'overridden' ? { bg: '#ffedd5', fg: '#7c2d12', ic: '↷' } : c.level === 'warn' ? { bg: '#fef3c7', fg: '#78350f', ic: '⚠' } : c.level === 'info' ? { bg: '#e0f2fe', fg: '#0c4a6e', ic: 'ℹ' } : { bg: '#d1fae5', fg: '#065f46', ic: '✅' };
          return <div key={i} className="text-[12px] font-bold rounded px-2 py-1 mb-0.5" style={{ background: s.bg, color: s.fg }}>{s.ic} {c.text}{c.level === 'overridden' && c.override ? ' — overridden by ' + (c.override.by_name || 'someone') + ' ' + d16(c.override.at) + ': “' + c.override.reason + '”' : ''}</div>;
        })}
        {A.ai_summary && <div className="mt-2 rounded p-2 text-[12px]" style={{ background: '#ffffff', border: '1px solid #e2e8f0', color: INK, whiteSpace: 'pre-wrap' }}><b>AI review:</b>{'\n'}{A.ai_summary}</div>}
        <div className="text-[12px] mt-2" style={{ color: INK }}>{'✍ 1st: ' + (A.signoff1 ? A.signoff1.name + ' ' + d16(A.signoff1.at) + (A.signoff1.valid ? '' : ' (no longer counts — the wire changed)') + (A.signoff1.note ? ' — “' + A.signoff1.note + '”' : '') : '—')}</div>
        <div className="text-[12px]" style={{ color: INK }}>{'✍ 2nd: ' + (A.signoff2 ? A.signoff2.name + ' ' + d16(A.signoff2.at) + (A.signoff2.valid ? '' : ' (no longer counts)') + (A.signoff2.note ? ' — “' + A.signoff2.note + '”' : '') : '—')}</div>
        {P.sent && <div className="text-[12px]" style={{ color: INK }}>{'📤 Sent ' + P.sent.date + ' · ref ' + P.sent.reference + ' · by ' + P.sent.by}</div>}
        {P.attached && <div className="text-[12px]" style={{ color: INK }}>{'🔗 Bank line ' + (P.attached.bank ? P.attached.bank.date + ' −$' + fmt(P.attached.bank.amount) + ' ' + P.attached.bank.name : '') + (P.attached.auto ? ' · matched automatically by the Hub' : ' · attached by ' + P.attached.by) + (P.attached.bank_fee > 0 ? ' · extra charge $' + fmt(P.attached.bank_fee) + (P.payee_kind === 'vendor' ? ' (booked with the bill)' : ' (in the professional-fees line)') : P.attached.note ? ' · amount difference accepted: “' + P.attached.note + '”' : '')}</div>}
        {(det.overrides || []).length > 0 && <div className="mt-2">
          <div className="text-[12px] font-extrabold" style={{ color: '#9a3412' }}>↷ Overrides (who approved, why)</div>
          {det.overrides.map(function (o, i) { return <div key={i} className="text-[12px]" style={{ color: INK }}>{d16(o.at) + ' · ' + o.by + ' · ' + (o.text || o.code) + ' — “' + o.reason + '”' + (o.counts ? '' : ' (no longer counts — the wire changed after it)')}</div>; })}</div>}
        {(det.history || []).length > 0 && <div className="mt-2">
          <div className="text-[12px] font-extrabold" style={{ color: INK }}>🧾 History — every step, who and when</div>
          {det.history.map(function (h, i) {
            var d0 = h.details || {}; var extra = '';
            if (h.action === 'wire_package_updated' && d0.changes) { var c0 = d0.changes; extra = [c0.payee ? 'pay to ' + c0.payee.from + ' → ' + c0.payee.to : '', c0.fee ? 'fee ' + c0.fee.from + ' → ' + c0.fee.to : '', (c0.bills_added || []).length ? '+' + c0.bills_added.length + ' bill(s)' : '', (c0.bills_removed || []).length ? '−' + c0.bills_removed.length + ' bill(s)' : '', (c0.amounts_changed || []).length ? (c0.amounts_changed.length + ' amount(s) changed') : ''].filter(Boolean).join(', '); }
            if (h.action === 'wire_package_audit_run') { extra = d0.pass ? 'passed' : (d0.blocks + ' problem(s)'); }
            if (h.action === 'wire_check_overridden') { extra = (d0.check || d0.code) + ' — “' + d0.reason + '”'; }
            if (h.action === 'wire_package_reversed' || h.action === 'wire_package_cancelled') { extra = '“' + (d0.reason || d0.note || '') + '”'; }
            if (h.action === 'wire_package_sent') { extra = 'ref ' + (d0.bank_reference || ''); }
            if (h.action === 'wire_package_sent' && d0.from_bank_feed) { extra = 'from the bank feed, ' + (d0.matched || '') + ' — ' + (d0.sent_date || '') + ' · $' + fmt(d0.bank_amount) + (d0.bank_line ? ' · ' + d0.bank_line : '') + (d0.vendor_named ? '' : ' · vendor name not shown in the bank line'); } // ABK
            if (h.action === 'wire_sent_date_changed') { extra = (d0.from || '?') + ' → ' + d0.to + ' — “' + (d0.reason || '') + '”'; } // RZ
            if (h.action === 'wire_date_changed') { extra = (d0.from || 'none') + ' → ' + (d0.to || 'none') + (d0.reason ? ' — “' + d0.reason + '”' : ''); } // WV
            if (h.action === 'wire_package_sent' && d0.server_read) { extra += (d0.date_as_read === false ? ' · sent date typed over the one read (' + d0.server_read.sent_date + ')' : (d0.date_as_read ? ' · sent date as read from the bank confirmation' : ' · bank confirmation read')) + (d0.reference_as_read === false ? ' · reference typed over the one read' : ''); } // WV
            if (h.action === 'wire_package_attached' && d0.matched) { extra = d0.matched + (d0.bank_fee ? ' · extra charge $' + fmt(d0.bank_fee) : ''); } // RZ
            return <div key={i} className="text-[12px]" style={{ color: INK }}>{d16(h.at) + ' · ' + h.by + ' · ' + (HIST_WORDS[h.action] || h.action) + (extra ? ' · ' + extra : '')}</div>;
          })}</div>}
        {(det.files || []).map(function (f) {
          return <div key={f.id} className="text-[12px]" style={{ color: INK }}>{(f.kind === 'bank_confirmation' ? '🏦 Bank confirmation' : f.kind === 'rtm_proof' ? '📎 ' + P.payee_name + ' proof' : '📄 File') + ' · '}<button onClick={function () { openFile(f.path); }} className="underline font-bold" style={{ color: '#1d4ed8' }}>{f.file_name || 'open'}</button>{' · ' + (f.by || '') + ' ' + d16(f.at)}</div>;
        })}
      </div>}
    </div>;
  }

  // ═════════ the list ═════════
  return <div className="nt-paper rounded-xl p-4">
    <div className="flex gap-2 items-center flex-wrap mb-1">
      <div className="text-[16px] font-extrabold" style={{ color: INK }}>📤 Wires — approved before the money leaves</div>
      <div className="flex-1" />
      <Btn light={!inboxOpen} color="#1e293b" onClick={function () { setInboxOpen(!inboxOpen); }}>{inboxOpen ? '✕ Close bank confirmations' : '📥 Bank confirmations'}</Btn>
      {perms.superAdmin && <Btn light onClick={startPast} disabled={busy}>🕘 Record a past wire</Btn>}
      {perms.prepare && <Btn big color="#0f766e" onClick={startNew} disabled={busy}>＋ New wire</Btn>}
    </div>
    {inboxOpen && <div className="mb-3"><WireInboxPanel api={function (pl) { return api(pl).then(function (j) { if (j && j.ok && (pl.action === 'inbox_link' || pl.action === 'inbox_dismiss')) { load(); } return j; }); }} toast={toast} supabase={supabase} perms={perms} /></div>}
    {past && payees && <PastWireForm past={past} setPast={setPast} payees={payees} busy={busy} onPick={pastPick} onParty={startPaidFor} onSave={savePast} onOpenRtmWires={props.onOpenRtmWires} />}
    <div className="text-[12px] mb-3" style={{ color: SUB }}><b>Paying a vendor now:</b> ＋ New wire → pick who gets the money → tick the bills → it checks itself → 2 people sign → send it at the bank. A wire straight to a vendor then closes by itself when the bank shows it; a NextTrade wire still needs its bank line attached. <b>Already paid, before the Hub had wires:</b> 🕘 Record a past wire → pick who paid (us, or a company that paid for us).</div>
    {/* v55.83-RJ (review gaps 7, 15) — anything that would stop a wire, said up front */}
    {setup && (function () {
      var warnsS = [];
      if (!setup.sql_ok) { warnsS.push('The database is not ready for wires: ' + (setup.sql_error || 'run the wire SQL files') + '.'); }
      if (!(setup.parties || []).length) { warnsS.push('No paid-through companies (RTM Capital / NextTrade Industries) are set up.'); }
      Object.keys(setup.unknown_paid_via || {}).forEach(function (k) { warnsS.push(setup.unknown_paid_via[k] + ' open bill(s) say “paid through ' + k + '”, which is not a registered company — fix it on those bills in 💸 Bills, or they cannot go on a wire.'); });
      var signers = (setup.people && setup.people['wires.signoff']) || [];
      if (signers.filter(function (x) { return !x.broken; }).length < 2) { warnsS.push('Only ' + signers.filter(function (x) { return !x.broken; }).length + ' person can sign wires — two DIFFERENT people must sign. Turn on “Sign wires” for someone else in Settings → 🏦 Banking & Accounting Access.'); }
      if (!setup.ai_key_set) { warnsS.push('The AI review is not switched on (no AI key on the server) — signers will be asked to write what they checked.'); }
      if (!warnsS.length) { return null; }
      return <div className="rounded-lg p-2 mb-3" style={{ background: '#fef3c7', border: '1px solid #fcd34d' }}>
        <div className="text-[12px] font-extrabold mb-1" style={{ color: '#78350f' }}>Before your first wire:</div>
        {warnsS.map(function (w, i) { return <div key={i} className="text-[12px]" style={{ color: '#78350f' }}>• {w}</div>; })}</div>;
    })()}
    <div className="flex gap-1.5 flex-wrap mb-2">
      {[['open', 'In progress'], ['all', 'All'], ['complete', 'Done'], ['cancelled', 'Cancelled / undone']].map(function (k) {
        var n = (list || []).filter(function (p) { return k[0] === 'all' || (k[0] === 'open' ? OPEN_ST[p.status] : k[0] === 'cancelled' ? (p.status === 'cancelled' || p.status === 'reversed') : p.status === k[0]); }).length;
        return <button key={k[0]} onClick={function () { setFSt(k[0]); }} className="px-3 py-1.5 rounded-lg text-[12px] font-extrabold"
          style={fSt === k[0] ? { background: '#1e293b', color: '#ffffff' } : { background: '#f1f5f9', color: SUB }}>{k[1] + ' (' + n + ')'}</button>;
      })}
    </div>
    {!list ? <div className="text-[12px]" style={{ color: MUTED }}>Loading…</div> : rows.length === 0
      ? <div className="rounded-xl p-6 text-center" style={{ background: '#f8fafc', border: '1px dashed #cbd5e1' }}>
        <div className="text-[14px] font-extrabold mb-1" style={{ color: INK }}>{fSt === 'open' ? 'No wires in progress.' : 'Nothing here.'}</div>
        {perms.prepare ? <div className="text-[12px] mb-3" style={{ color: SUB }}>Click “＋ New wire” to prepare one.</div> : <div className="text-[12px]" style={{ color: SUB }}>Preparing a wire needs “Wires: Prepare”.</div>}
        {perms.prepare && <Btn big color="#0f766e" onClick={startNew}>＋ New wire</Btn>}</div>
      : <div className="overflow-x-auto rounded-lg" style={{ border: '1px solid #e2e8f0' }}><table className="w-full text-[12px]">
        <thead><tr style={{ background: '#f1f5f9', color: SUB }}><th className="px-2 py-2 text-left">Wire</th><th className="px-2 py-2 text-left whitespace-nowrap">Created in the Hub</th><th className="px-2 py-2 text-left whitespace-nowrap" title="The date the wire was sent, as confirmed when it was marked sent. Not sent yet: the planned wire date, in grey.">Sent (bank confirmation)</th><th className="px-2 py-2 text-left">To</th><th className="px-2 py-2 text-left">Vendors</th><th className="px-2 py-2 text-right">Amount</th><th className="px-2 py-2 text-right whitespace-nowrap" title="The partner-fee bills' share of the amount — part of it, counted once (as those bills), never added on top">of which partner fee</th><th className="px-2 py-2 text-left">Next step</th><th></th></tr></thead>
        <tbody style={{ color: INK }}>
          {rows.map(function (p) {
            return <tr key={p.id} onClick={function () { open(p.id); }} style={{ borderTop: '1px solid #f1f5f9', cursor: 'pointer' }}>
              <td className="px-2 py-2"><div className="font-mono font-extrabold">{p.label}</div></td>
              {/* v55.83-WV (Max 21 Nov: "a column ... wire creation (in system) and a column when it was actually sent from the confirmation") */}
              <td className="px-2 py-2 whitespace-nowrap tabular-nums" style={{ color: SUB }}>{localStamp(p.created_at)}</td>
              <td className="px-2 py-2 whitespace-nowrap tabular-nums">{p.sent_date ? <b>{p.sent_date}</b> : (p.planned_send_date ? <span style={{ color: MUTED }} title="Not marked sent yet — this is the planned wire date, not proof the money left">{'planned ' + p.planned_send_date + ' · not sent'}</span> : <span style={{ color: MUTED }}>not sent</span>)}</td>
              <td className="px-2 py-2 font-bold">{p.payee_name}</td>
              <td className="px-2 py-2">{p.vendors.join(', ')}<span style={{ color: MUTED }}>{' · ' + p.bills + ' bill(s)'}</span></td>
              <td className="px-2 py-2 text-right tabular-nums font-extrabold">${fmt(p.total)}</td>
              <td className="px-2 py-2 text-right tabular-nums" style={{ color: p.partner_fee > 0 ? '#7c2d12' : MUTED }}>{p.partner_fee == null ? '—' : p.partner_fee > 0 ? '$' + fmt(p.partner_fee) : ''}</td>
              <td className="px-2 py-2"><span className="px-2 py-1 rounded text-[11px] font-extrabold whitespace-nowrap" style={PST[p.status]}>{(PRE_WIRE[p.status] ? 'PRE-WIRE · ' : '') + (p.status === 'ready_to_send' && p.bank_auto ? 'Send at the bank — closes by itself' : (p.status === 'ready_to_send' ? sendWords(p) : NEXT_WORDS[p.status]))}</span></td>
              <td className="px-2 py-2 text-right font-extrabold whitespace-nowrap" style={{ color: '#1d4ed8' }}>
                {perms.prepare && OPEN_ST[p.status] && p.status !== 'sent' && p.status !== 'awaiting_proof' && (p.status !== 'ready_to_send' || perms.superAdmin) ? <button onClick={function (e) { e.stopPropagation(); open(p.id); setDelAsk({ mode: 'erase', reason: '' }); }} title="Delete this wire (not sent yet)" className="mr-2 px-1.5 py-0.5 rounded text-[11px] font-extrabold" style={{ background: '#fee2e2', color: '#b91c1c' }}>🗑</button> : null}
                open →</td>
            </tr>;
          })}
        </tbody></table></div>}
  </div>;
}
