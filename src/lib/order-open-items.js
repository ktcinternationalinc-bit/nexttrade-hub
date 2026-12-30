// v55.83 (Max 11 Dec, order-stages notes 6 + 7: "YES FOR THIS>> BUILD THIS NOW>") — what is still open on an order, stage by stage,
// for the Work Feed's urgent order-status items:
//   6a  a load date is in and Pre-load / Shipping In Process is still open (urgent once the load date has come, or the 30-hour rule is missed)
//   6b  the order is shipped but fields are still open from Shipping In Process through End Stage
// Source, in this order:
//   1. the warehouse's own list: feed.orders[i].open_items = [{ stage, key, label, section? }], the blank required fields of Nextrade's
//      OrderStageRules::checklist (staging build 2026.12.11-order-stages-e). Before Shipped it covers Pre-load, Shipping In Process and
//      Shipped only, so Post Load / End Stage come from the Hub's mirror for those orders. An order whose status the Hub does not know
//      gets [] meaning "not worked out": the mirror is used.
//   2. when the warehouse copy does not send it, or does not say it was worked out (capabilities.order_stage_fields not true): the Hub's
//      mirror of the same rule (order-next-move stageChecklist). A field the Hub cannot see is "unknown": never open, never done.
// Older Warehouse lists may still include export fields for Canada domestic orders. Only customer and shipment
// facts belong on that Warehouse checklist. The Hub checks the actual invoice separately.
// Pure: no database, no clock. SWC-safe (var + concatenation).
import { stageChecklist } from './order-next-move';
import { canadaDomestic, CANADA_DOMESTIC_KEEP, stageRank, needsCanadaTick, TICK_WORDS } from './order-lifecycle';

export var OPEN_STAGES = ['preload', 'shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage', 'closed'];
var SECTIONS = ['order_details', 'preload', 'shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage', 'closed'];
// The columns of each stage form on the Nextrade order page (the warehouse's own column names). A field the warehouse lists WITHOUT a
// section is entered in the form that has its column. Anything else — the customer, the country and the bonded customs / sign-off
// details (scan_out_additional_infos) — sits in the order details at the top of the page (warehouse session, 11 Dec).
var FORM_KEYS = {
  preload: ['deposit_received', 'deposit_amount'],
  shipping_in_process: ['freight_forwarder', 'best_rate_received', 'shipping_line', 'booking_completed', 'erd', 'sailing_date', 'truker_name', 'trucker_quote',
    'load_date', 'release_notes', 'booking_number', 'america_reference', 'arrival_date', 'acid_received', 'acid_number', 'shipping_doc_type', 'order_payment_type'],
  shipped: ['item_shipped_scanned_out', 'shipped_date'], // the shipped date is on the page twice; the Shipped form's copy marks the order Shipped
  post_loading_documentation: ['pre_shipping_docs', 'final_doc_submitted_to_ff', 'ktc_report_sent', 'customer_email_all_paper_work', 'obelete_report_updated'],
  end_stage: ['final_bl_draft_to_customer', 'release_requested', 'final_document_to_customer', 'final_payment', 'bl_received', 'final_document_to_bank', 'final_document_to_cargox'],
  closed: ['ff_invoivce', 'ff_paid', 'ff_date_paid', 'ff_invoice', 'trucker_paid', 'trucker_date', 'final_payment_closed']
};
export function sectionForKey(key, stage) {
  if (FORM_KEYS[stage] && FORM_KEYS[stage].indexOf(key) >= 0) { return stage; }
  var hit = Object.keys(FORM_KEYS).filter(function (s) { return FORM_KEYS[s].indexOf(key) >= 0; })[0];
  return hit || 'order_details'; // e.g. End Stage "shipping_doc_type (set it in Shipping In Process)" → Shipping In Process; bonded → top
}

function txt(v) { return v === null || v === undefined ? '' : String(v).trim(); }

// The warehouse's list, cleaned: known stages only, short strings, one entry per key (the earliest stage wins). null = not usable: not
// sent, the copy does not say its list was worked out (feed capabilities.order_stage_fields must be true — passed in as trusted), or
// an order the list does not cover (closed / cancelled / drafts (is_draft 1) and statuses the Hub does not know get [] = "not listed";
// HubFeedController::stageFields + OrderStageRules::openItems, staging build 2026.12.11-order-stages-e).
var LISTED_STATUSES = ['pending', 'preload', 'shipping_in_process', 'shipped', 'post_loading_documentation', 'end_stage'];
export function warehouseOpenItems(order, trusted) {
  var raw = order ? order.open_items : null;
  if (trusted !== true || !Array.isArray(raw)) { return null; }
  if (LISTED_STATUSES.indexOf(txt(order.status)) < 0 || Number(order.is_draft) === 1) { return null; }
  var canada = canadaDomestic(order);
  var seen = {}; var out = [];
  raw.slice(0, 300).forEach(function (it) {
    if (!it || typeof it !== 'object') { return; }
    var stage = txt(it.stage); var key = txt(it.key).substring(0, 80); var label = txt(it.label).substring(0, 160);
    if (OPEN_STAGES.indexOf(stage) < 0 || (!key && !label)) { return; }
    if (canada && CANADA_DOMESTIC_KEEP.indexOf(key) < 0) { return; }
    var section = SECTIONS.indexOf(txt(it.section)) >= 0 ? txt(it.section) : sectionForKey(key, stage);
    var id = key || label;
    if (seen[id]) { return; }
    seen[id] = true;
    out.push({ stage: stage, key: key || null, label: label || key, section: section });
  });
  return out.sort(function (a, b) { return OPEN_STAGES.indexOf(a.stage) - OPEN_STAGES.indexOf(b.stage); });
}

// The Hub's mirror: every stage's checklist (stageChecklist).
//   open    — what can be fixed in Nextrade and is not done: blank, or answered with something that is not done
//   unknown — what the Hub cannot see, so it can neither call it open nor done (Codex 11 Dec 15:48): fields this warehouse copy does not
//             have ("untracked", e.g. shipping_doc_type on an older copy) and the bonded details the feed does not send ("not_sent")
// N/A and done are left out of both.
function mirrorWalk(ctx, stages) {
  var seen = {}; var open = []; var unknown = [];
  (stages || OPEN_STAGES).forEach(function (stage) {
    stageChecklist(stage, ctx).forEach(function (it) {
      if (seen[it.key]) { return; }
      if (it.state === 'untracked' || it.state === 'not_sent') {
        seen[it.key] = true;
        unknown.push({ stage: stage, key: it.key, label: it.label, section: it.section || stage, state: it.state });
        return;
      }
      if (it.state !== 'missing' && it.state !== 'answered') { return; }
      seen[it.key] = true;
      open.push({ stage: stage, key: it.key, answered: it.state === 'answered', label: it.label + (it.state !== 'answered' ? '' : it.key === 'load_date' ? ' — the time is missing' : it.answer ? ' (answered “' + String(it.answer).substring(0, 40) + '”)' : ''), section: it.section || stage });
    });
  });
  return { open: open, unknown: unknown };
}
export function mirrorOpenItems(ctx, stages) { return mirrorWalk(ctx, stages).open; }

// order = the warehouse order (with open_items / canada_domestic when sent) · ctx = the stageChecklist context { order, rows, items,
// untracked, obsolete } plus stage_fields = feed capabilities.order_stage_fields (true = the warehouse worked its list out this time).
// → { source, canada_domestic, items: open fields, unknown: fields the Hub cannot see (never counted as done) }
export function openByStage(order, ctx) {
  var mctx = Object.assign({}, ctx || {}, { order: order });
  var wh = warehouseOpenItems(order, !!ctx && ctx.stage_fields === true);
  var canada = canadaDomestic(order);
  // ALB — the America number box is locked: on an order that shipped from Canada without a number, the line says where the tick is
  var tick = needsCanadaTick(order, ((ctx || {}).rows || {}).shipping_in_process);
  function words(list) { return tick ? list.map(function (it) { return it.key === 'america_reference' ? Object.assign({}, it, { label: it.label + ' (' + TICK_WORDS + ')' }) : it; }) : list; }
  if (wh === null) { var m = mirrorWalk(mctx); return { source: 'hub', canada_domestic: canada, items: words(m.open), unknown: m.unknown }; }
  // The warehouse lists BLANK required fields only (OrderStageRules: filled = done, so a yes/no box answered "no" counts as filled there).
  // The Hub keeps its stricter reading: an answer it can see that is not done ("no") stays open — added from the Hub's mirror.
  // Before Shipped the warehouse lists Pre-load, Shipping In Process and Shipped only: the later stages come from the mirror, unknowns
  // included. From Shipped on its list covers every stage, bonded details included: a blank it leaves out is filled.
  var before = stageRank(order.status) < stageRank('shipped');
  var LATER = ['post_loading_documentation', 'end_stage', 'closed'];
  var have = {}; wh.forEach(function (it) { if (it.key) { have[it.key] = true; } });
  var mm = mirrorWalk(mctx);
  var extra = mm.open.filter(function (it) { return !have[it.key] && (it.answered || (before && LATER.indexOf(it.stage) >= 0)); });
  var unknown = before ? mm.unknown.filter(function (it) { return LATER.indexOf(it.stage) >= 0; }) : [];
  var items = wh.concat(extra).sort(function (a, b) { return OPEN_STAGES.indexOf(a.stage) - OPEN_STAGES.indexOf(b.stage); });
  return { source: extra.length || unknown.length ? 'warehouse+hub' : 'warehouse', canada_domestic: canada, items: words(items), unknown: unknown };
}
