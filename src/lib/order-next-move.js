// Orders: where the order is NOW, its NEXT stage, and the FULL list of what that next move needs (Max, 10 Dec 2026: "this tool needs
// to be a little bit more precise with explaining what's missing. So what stage it's in, what items are missing, or it's looking for,
// or where we are right now ... where it is and where it should be").
//
// The list follows the warehouse's own rule (Nextrade app/Services/OrderStageRules.php, missingStageFields): to move an order INTO a
// stage, that stage's section of the Nextrade order page must be filled. Each item says which Nextrade section it is entered in, with
// the page anchor that section already has (the stage forms' ids, on the live page since the 14 Nov baseline).
// Fields the warehouse checks but does NOT send to the Hub (the bonded USA order details) are listed as "not sent to the Hub — check
// in Nextrade". They are never guessed and never counted as done.
// Gaps in an EARLIER section that will stop a LATER stage (the shipping document type and the order / payment type stop End Stage)
// are listed apart, and so are the items the Hub's own checklist still counts as open in stages already reached (the Hub does not
// close an order until they are done).
// Pure: no database, no clock. SWC-safe (var + concatenation).
import { STAGES, stageRank, acidCountry, hasTime, canadaDomestic, CANADA_DOMESTIC_KEEP, CANADA_DOMESTIC_WHY } from './order-lifecycle';
import { STAGE_WORDS, NEXTRADE_SECTIONS, NOT_SENT_WORDS, sectionLink, sectionLabel } from './order-sections';

export { STAGE_WORDS, NEXTRADE_SECTIONS, NOT_SENT_WORDS, sectionLink, sectionLabel };

function txt(v) { return v === null || v === undefined ? '' : String(v).trim(); }
function lc(v) { return txt(v).toLowerCase(); }
var YES = ['yes'];

// The bonded USA form (OrderStageRules::usesBondedUsaForm): warehouse "usa" and a bonded order
export function bondedUsa(order) {
  var o = order || {}; var b = o.is_bonded_order;
  return lc(o.warehouse_name) === 'usa' && (b === true || b === 1 || txt(b) === '1' || lc(b) === 'true');
}
// OrderStageRules: blState / bankState — only the two known values decide; blank or anything else is MISSING (never N/A)
function blState(v) { var t = txt(v); return t === 'original_bl' ? 'required' : (t === 'swb' ? 'na' : 'missing'); }
function bankState(v) { var t = txt(v); return t === 'cad' ? 'required' : (t === 'non_bank' ? 'na' : 'missing'); }
function countryState(c) { var a = acidCountry(c); return a === 'unknown' ? 'missing' : (a === 'yes' ? 'required' : 'na'); }

// The bonded USA order details (Nextrade: order_additional_info) — the warehouse checks them, the feed does not send them
var BONDED_SHIPPING = ['Trucker Bond #', 'Carrier Name', 'Country of Origin', 'Exporter of Record', 'Consignee / Buyer Information', 'Consignee Address',
  'US Port of Destination', 'FIRMS Code of Destination', 'Carrier Tax ID', 'Ocean Carrier Terminal FIRMS Code'];
var BONDED_POST_LOAD = ['Bill of Lading / Waybill Number', 'Seal Photo', 'Container / Trailer Number', 'AES ITN', 'Seal Number', 'Inspector', 'Sign-off Date', 'Owner Name'];

// One value as stored in Nextrade → its state. ok = the answers that count as done for a select (yes/no/na …); text fields: filled = done.
function valueState(v, ok) {
  var t = txt(v);
  if (t === '' || /^0000-00-00/.test(t)) { return { state: 'missing' }; }
  var l = t.toLowerCase();
  if (l === 'na' || l === 'n/a') { return { state: 'na', why: 'answered N/A in Nextrade' }; }
  if (ok) { return ok.indexOf(l) >= 0 ? { state: 'done' } : { state: 'answered', answer: t }; }
  return { state: 'done' };
}

// The Hub's checklist key for a warehouse field (only where they differ)
var HUB_KEY = { obelete_report_updated: 'obsolete_report' };
var WAREHOUSE_KEY = { obsolete_report: 'obelete_report_updated' };

// ctx = { order, rows: { stage: row }, items: the Hub checklist (requirementItems, after the person's N/A overrides), untracked: { field: true },
//         obsolete: bool (obsolete goods on the order) }
// Returns the items the warehouse checks to let the order INTO `stage`, each { key, label, state, answer?, why?, section, dependency? }.
// state: done · na · missing (blank) · answered (an answer that is not done, e.g. "no") · untracked (this warehouse copy has no such field) ·
//        not_sent (the warehouse checks it, the feed does not send it)
export function stageChecklist(stage, ctx) {
  var c = ctx || {}; var o = c.order || {}; var rows = c.rows || {}; var un = c.untracked || {};
  var pre = rows.preload || {}; var sip = rows.shipping_in_process || {}; var shp = rows.shipped || {}; var post = rows.post_loading_documentation || {};
  var end = rows.end_stage || {}; var cls = rows.closed || {};
  var hub = {}; (c.items || []).forEach(function (it) { hub[it.key] = it; });
  var bonded = bondedUsa(o);
  var canada = canadaDomestic(o);
  var out = [];
  function add(key, label, section, st, extra) {
    var it = Object.assign({ key: key, label: label, section: section }, st, extra || {});
    if (canada && CANADA_DOMESTIC_KEEP.indexOf(key) < 0) { it.state = 'na'; it.why = CANADA_DOMESTIC_WHY; delete it.answer; out.push(it); return; }
    if (canada && key === 'item_shipped_scanned_out' && it.state === 'na') { it.state = 'answered'; it.answer = 'N/A'; delete it.why; }
    // a person's "N/A" on the Hub's Orders report (kept with a reason) counts as N/A here too
    var h = hub[HUB_KEY[key] || key];
    if (it.state !== 'done' && h && h.status === 'na' && /^set N\/A by /.test(String(h.why || ''))) { it.state = 'na'; it.why = h.why; }
    out.push(it);
  }
  function field(row, key, label, section, ok, extra) { add(key, label, section, valueState(row[key], ok), extra); }
  function notSent(labels, section) { if (canada) { return; } labels.forEach(function (l, i) { out.push({ key: 'not_sent_' + stage + '_' + i, label: l, section: section, state: 'not_sent', why: NOT_SENT_WORDS }); }); }
  function typeField(key, label, value, known) {
    if (un[key]) { add(key, label, 'shipping_in_process', { state: 'untracked', why: 'this warehouse copy has no such field yet' }, { dependency: stage !== 'shipping_in_process' }); return; }
    var t = txt(value);
    add(key, label, 'shipping_in_process', known.indexOf(t) >= 0 ? { state: 'done' } : (t === '' ? { state: 'missing' } : { state: 'answered', answer: t, why: 'not one of the values Nextrade knows' }), { dependency: stage !== 'shipping_in_process' });
  }
  var cs = countryState(o.country);
  if (stage === 'preload') {
    field(pre, 'deposit_received', 'Deposit Received', 'preload', YES);
    if (lc(pre.deposit_received) === 'yes') { field(pre, 'deposit_amount', 'Deposit Amount', 'preload', null); }
    add('customer', 'Customer', 'order_details', txt(o.customer_id) !== '' && txt(o.customer_id) !== '0' ? { state: 'done' } : (txt(o.customer_name) ? { state: 'done' } : { state: 'missing' }));
    add('country', 'Country', 'order_details', valueState(o.country, null));
  } else if (stage === 'shipping_in_process') {
    [['freight_forwarder', 'Freight Forwarder'], ['best_rate_received', 'Best Rate Received'], ['shipping_line', 'Shipping Line']].forEach(function (f) { field(sip, f[0], f[1], 'shipping_in_process', null); });
    field(sip, 'booking_completed', 'Booking Completed', 'shipping_in_process', ['yes', 'customer']);
    [['erd', 'ERD'], ['sailing_date', 'Sailing Date'], ['truker_name', 'Trucker Name'], ['trucker_quote', 'Trucker Quote']].forEach(function (f) { field(sip, f[0], f[1], 'shipping_in_process', null); });
    var ld = valueState(sip.load_date, null);
    if (ld.state === 'done' && !hasTime(sip.load_date)) { ld = { state: 'answered', answer: txt(sip.load_date).substring(0, 10), why: 'the load time is missing (the Hub needs it for the 30-hour rule)' }; }
    add('load_date', 'Load Date (with the time)', 'shipping_in_process', ld);
    field(sip, 'release_notes', 'Release Notes Submitted', 'shipping_in_process', YES);
    [['booking_number', 'Booking Number'], ['america_reference', 'America Reference Number'], ['arrival_date', 'Arrival Date']].forEach(function (f) { field(sip, f[0], f[1], 'shipping_in_process', null); });
    if (cs !== 'na') {
      var why = cs === 'missing' ? 'the destination country is not set, so it counts as needed' : 'destination is ' + txt(o.country);
      field(sip, 'acid_received', 'ACID Received', 'shipping_in_process', YES, { why: why });
      field(sip, 'acid_number', 'ACID Number', 'shipping_in_process', null, { why: why });
    }
    typeField('shipping_doc_type', 'Shipping document type (Original BL / SWB)', sip.shipping_doc_type, ['original_bl', 'swb']);
    typeField('order_payment_type', 'Order / payment type (CAD / Non-bank)', sip.order_payment_type, ['cad', 'non_bank']);
    if (bonded) { notSent(BONDED_SHIPPING, 'order_details'); }
  } else if (stage === 'shipped') {
    field(shp, 'item_shipped_scanned_out', 'Items Shipped and Scanned Out', 'shipped', YES);
    add('shipped_date', 'Shipped Date', 'shipped', valueState(o.shipped_date, null)); // warehouse 11 Dec: the Shipped form's copy (its Submit marks the order Shipped)
  } else if (stage === 'post_loading_documentation') {
    var preDocs = txt(post.pre_shipping_docs) !== '' ? post.pre_shipping_docs : sip.pre_shipping_docs; // moved to this section; the old value still counts
    add('pre_shipping_docs', 'Pre-Shipping Docs Customer Approved', 'post_loading_documentation', valueState(preDocs, YES));
    field(post, 'final_doc_submitted_to_ff', 'Final Docs Submitted to FF', 'post_loading_documentation', YES);
    field(post, 'ktc_report_sent', 'KTC Report Sent', 'post_loading_documentation', YES);
    field(post, 'customer_email_all_paper_work', 'Customer Email and all paperwork completed', 'post_loading_documentation', YES);
    if (c.obsolete) { field(post, 'obelete_report_updated', 'Obsolete Report Updated', 'post_loading_documentation', YES, { why: 'obsolete goods on this order' }); }
    if (bonded) { notSent(BONDED_POST_LOAD, 'order_details'); }
  } else if (stage === 'end_stage') {
    field(end, 'final_bl_draft_to_customer', 'Final BL Draft submitted to customer and approved', 'end_stage', YES);
    field(end, 'release_requested', 'Release Requested', 'end_stage', YES);
    field(end, 'final_document_to_customer', 'Final Documents submitted to customer', 'end_stage', YES);
    field(end, 'final_payment', 'Final Payment', 'end_stage', ['paid', 'bank_doc']);
    // the three that depend on an earlier answer: listed when it says they apply; the earlier answer itself when it is missing
    var bl = un.shipping_doc_type ? 'missing' : blState(sip.shipping_doc_type);
    if (bl === 'required' || un.shipping_doc_type) { field(end, 'bl_received', 'BL Received', 'end_stage', YES, { why: un.shipping_doc_type ? 'needed: the document type is not tracked on this warehouse copy' : 'applies: Original BL' }); }
    if (bl === 'missing') { typeField('shipping_doc_type', 'Shipping document type (Original BL / SWB)', sip.shipping_doc_type, ['original_bl', 'swb']); }
    var bk = un.order_payment_type ? 'missing' : bankState(sip.order_payment_type);
    if (bk === 'required' || un.order_payment_type) { field(end, 'final_document_to_bank', 'Final Documents submitted to bank', 'end_stage', YES, { why: un.order_payment_type ? 'needed: the payment type is not tracked on this warehouse copy' : 'applies: CAD' }); }
    if (bk === 'missing') { typeField('order_payment_type', 'Order / payment type (CAD / Non-bank)', sip.order_payment_type, ['cad', 'non_bank']); }
    if (cs === 'required') { field(end, 'final_document_to_cargox', 'Final Documents submitted to CargoX', 'end_stage', YES, { why: 'applies: ' + txt(o.country) }); }
    if (cs === 'missing') { add('country', 'Country', 'order_details', { state: 'missing' }, { dependency: true, why: 'decides whether CargoX applies' }); }
  } else if (stage === 'closed') {
    field(cls, 'final_payment_closed', 'Customer Final Payment', 'closed', ['paid', 'bank_paid']);
  }
  return out;
}

export function isOpenState(state) { return state === 'missing' || state === 'answered' || state === 'untracked'; }

// Where a Hub checklist item that is still open in a stage already reached is entered
export function hubItemSection(it, deposit) {
  if (it.key === 'customer') { return 'order_details'; }
  if (it.key === 'deposit') { return deposit && deposit.status === 'unknown' ? 'preload' : 'hub'; }
  if (it.key === 'ktc_invoice_created') { return 'hub'; }
  if (it.key === 'shipped_date') { return 'shipped'; }
  return it.stage;
}

// ev = what evaluateOrder returned (order, items, deposit, closure) · rows = the order's stage rows · opts = { untracked, obsolete }
export function nextMove(ev, rows, opts) {
  var e = ev || {}; var o = e.order || {}; var st = o.status; var rank = stageRank(st); var op = opts || {};
  var ctx = { order: o, rows: rows || {}, items: e.items || [], untracked: op.untracked || {}, obsolete: !!op.obsolete };
  var out = { now: { stage: st || null, label: STAGE_WORDS[st] || txt(st) || 'not known' }, next: null, needs: [], blocks_later: [], earlier_open: [], hub_close: [],
    counts: { done: 0, open: 0, not_sent: 0 }, bonded_usa: bondedUsa(o), canada_domestic: canadaDomestic(o), note: null };
  if (st === 'cancelled') { out.note = 'Cancelled in Nextrade — nothing more is needed.'; return out; }
  if (st === 'closed') {
    out.note = o.close_stage_unknown ? 'Warehouse work is closed. The Hub could not check the final bills. Try again.'
      : o.close_stage === 'closed_waiting_final_bill' ? 'Closed – waiting for final bill. Accounting can finish matching the bill in the Hub.'
      : o.close_stage === 'closed_final' ? 'Closed – final. Wire matching is separate.'
      : txt(o.close_stage) ? 'Warehouse work is closed. Vendor bill status is unconfirmed.'
      : 'Closed — nothing more is needed.'; // Nextrade does not send the new state for this order (all of them before that release): the old words stay
    return out;
  }
  if (rank < 0) { out.note = 'Nextrade sent a stage the Hub does not know (' + (txt(st) || 'blank') + ') — check the order in Nextrade.'; return out; }
  // Canada domestic skips export stages. Do not send a user into Post Load to create a Hub invoice.
  if (out.canada_domestic) {
    var beforeShip = rank < stageRank('shipped');
    out.next = beforeShip ? { stage: 'shipped', label: 'Ship to customer', section: 'shipped' }
      : { stage: 'invoice', label: 'KTC invoice', section: 'hub' };
    out.needs = (e.items || []).filter(function (it) {
      return it.applies && (!beforeShip || it.key !== 'ktc_invoice_created');
    }).map(function (it) {
      return { key: it.key, label: it.label, state: it.status === 'waiting' ? 'missing' : it.status, section: hubItemSection(it) };
    });
    out.counts.done = out.needs.filter(function (it) { return it.state === 'done'; }).length;
    out.counts.open = out.needs.length - out.counts.done;
    if (!beforeShip && !out.counts.open) {
      out.next = null;
      out.note = 'Canada domestic inland order · Shipped directly to the customer. KTC invoice recorded.';
    }
    return out;
  }
  var nextStage = STAGES[rank + 1];
  out.next = { stage: nextStage, label: STAGE_WORDS[nextStage], section: nextStage };
  out.needs = stageChecklist(nextStage, ctx);
  var listed = {}; out.needs.forEach(function (it) { listed[it.key] = true; });
  // later stages: what an EARLIER section is missing that will stop them (e.g. the document / payment type stop End Stage)
  for (var r = rank + 2; r < STAGES.length; r++) {
    var s = STAGES[r];
    var gaps = stageChecklist(s, ctx).filter(function (it) { return it.dependency === true && isOpenState(it.state) && !listed[it.key]; });
    gaps.forEach(function (it) { listed[it.key] = true; });
    if (gaps.length) { out.blocks_later.push({ stage: s, label: STAGE_WORDS[s], items: gaps }); }
  }
  // the Hub's own checklist: still open in a stage already reached — the Hub does not close the order until these are done
  (e.items || []).forEach(function (it) {
    if (!it.applies || stageRank(it.stage) > rank || (it.status !== 'missing' && it.status !== 'untracked')) { return; }
    var wk = WAREHOUSE_KEY[it.key] || it.key; if (listed[wk]) { return; }
    listed[wk] = true;
    out.earlier_open.push({ key: wk, label: it.label, state: it.status === 'untracked' ? 'untracked' : 'missing', why: it.key === 'deposit' ? (e.deposit && e.deposit.words) || it.why : it.why, section: hubItemSection(it, e.deposit), stage: it.stage });
  });
  // moving to Closed: the Hub's own closing check also needs these (paid invoice, paid forwarder / trucker bills …)
  if (nextStage === 'closed' && e.closure && Array.isArray(e.closure.missing)) {
    out.hub_close = e.closure.missing.filter(function (m) { return !/^(Order created|Pre-load Ready|Shipping In Process|Shipped|Post-loading docs|End stage): /.test(String(m)) && m !== 'not shipped yet'; });
  }
  out.needs.forEach(function (it) { if (it.state === 'not_sent') { out.counts.not_sent++; } else if (isOpenState(it.state)) { out.counts.open++; } else { out.counts.done++; } });
  return out;
}

// One line for the archive snapshot / a CSV: "Now: Shipped → Next: Post Load Documentation · 2 of 5 done"
export function nextMoveLine(m) {
  if (!m) { return ''; }
  if (!m.next) { return 'Now: ' + m.now.label + (m.note ? ' — ' + m.note : ''); }
  var n = m.counts.done + m.counts.open;
  return 'Now: ' + m.now.label + ' → Next: ' + m.next.label + ' · ' + m.counts.done + ' of ' + n + ' done' + (m.counts.not_sent ? ' · ' + m.counts.not_sent + ' to check in Nextrade' : '');
}
