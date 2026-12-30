// v55.83-AKC — an alert about an order, answered from the order as it is NOW: pointNow(key, report) gives the problem, what is still missing
// and the steps to finish it, each with the button that opens the right place. key = alertPoint(alert) from alert-point.js; report = what the
// order-monitor route answers for one order. Used by the Orders screen only. Pure. SWC-safe: var + string concatenation only.
import { canadaDomestic, stageRank } from './order-lifecycle';
import { isOpenState } from './order-next-move';
import { EMAIL_BOX, POINTS } from './alert-point';

function sec(label, section) { return { label: label, section: section || null }; }
function step(text, go) { return go ? { text: text, go: go } : { text: text }; }
function nextrade(section) { return { kind: 'section', section: section }; }

function invoiceSide(r) {
  var inv = r.invoice || {}; var rel = r.release_number ? ' ' + r.release_number : '';
  if (inv.state === 'current') { return { still: [], steps: [] }; }
  var live = (inv.items || []).filter(function (i) { return i.record_status === 'active' && i.approval_status !== 'approved'; });
  if (inv.state === 'draft_only' || inv.state === 'in_approval') {
    var one = live.length === 1 ? live[0] : null;
    return { still: [sec(inv.state === 'draft_only' ? 'The KTC invoice is only a draft' : 'The KTC invoice waits for approval')],
      steps: [step((inv.state === 'draft_only' ? 'Finish the draft invoice' : 'Get the invoice approved') + (one ? ' ' + one.number : '') + '.', one ? { kind: 'invoice', id: one.id, number: one.number } : { kind: 'invoices' })] };
  }
  return { still: [sec(inv.state === 'cancelled_only' ? 'The only KTC invoice was cancelled' : 'No KTC invoice for this order')],
    steps: [step('Make the invoice: in Invoices press + New invoice and type the release number' + rel + ' in Release #.', { kind: 'invoices' })] };
}
function docsSide(r) {
  var it = (r.items || []).filter(function (x) { return x.key === 'customer_email_all_paper_work'; })[0];
  if (!it) { return null; }
  if (it.status === 'done' || it.status === 'na') { return { still: [], steps: [] }; }
  return { still: [sec('The box ' + EMAIL_BOX + ' is not Yes', 'post_loading_documentation')],
    steps: [step('Email the invoice and the papers to the client.'), step('In Nextrade, open Post Load Documentation, set ' + EMAIL_BOX + ' to Yes and press Submit.', nextrade('post_loading_documentation'))] };
}
function sections(list) { var seen = {}; return list.map(function (i) { return i.section; }).filter(function (s) { if (!s || s === 'hub' || seen[s]) { return false; } seen[s] = true; return true; }); }
var SECTION_NAME = { order_details: 'the order details at the top', preload: 'Pre-Load Ready', shipping_in_process: 'Shipping In Process', shipped: 'Shipped', post_loading_documentation: 'Post Load Documentation', end_stage: 'End Stage' };
// one step for each section: its open boxes by name when they are few, else how many
function fill(list) {
  return sections(list).map(function (s) {
    var mine = list.filter(function (i) { return i.section === s; }).map(function (i) { return i.label; });
    var what = mine.length > 4 ? 'its ' + mine.length + ' open boxes' : mine.map(function (x) { return '“' + x + '”'; }).join(', ').replace(/, (“[^“]*)$/, ' and $1');
    return step('In Nextrade, open ' + (SECTION_NAME[s] || 'the order') + ', fill in ' + what + ' and press Submit.', nextrade(s));
  });
}

// state: 'open' = still so · 'done' = finished since · 'unknown' = the Hub cannot see it. still = what is missing (with the Nextrade section it
// is entered in, when there is one). steps = what to do, in order; go = the button beside a step.
export function pointNow(key, report) {
  var r = report || {}; var p = Object.prototype.hasOwnProperty.call(POINTS, key) ? POINTS[key] : null;
  var rank = stageRank(r.stage); var f = r.alert_facts || {};
  function out(state, still, steps, note) { return { key: key, say: p.say, parts: state === 'open' ? p.part.split(' ') : [], state: state, still: still || [], steps: steps || [], note: note || '' }; }
  if (!p) { return null; }
  if (r.stage === 'cancelled') { return out('done', [], [], 'The order is cancelled. Nothing is left to do.'); }
  if (rank < 0) { return out('unknown'); }
  if (canadaDomestic(r)) {
    if (key === 'invoice_docs') { return pointNow('invoice', r); }
    if (['docs', 'deposit', 'te', 'in_process', 'load_date', 'left_pending'].indexOf(key) >= 0) {
      return out('done', [], [], 'This check does not apply to a Canada domestic inland order.');
    }
  }
  if (key === 'invoice_docs' || key === 'invoice' || key === 'docs') {
    var b = key === 'invoice' ? { still: [], steps: [] } : docsSide(r);
    // the papers cannot go out without the invoice: also when the alert asks about the papers only, the invoice comes first
    var a = key === 'docs' && b && !b.still.length ? { still: [], steps: [] } : invoiceSide(r);
    if (!b) { return out(a.still.length ? 'open' : 'unknown', a.still, a.steps); }
    var still = a.still.concat(b.still);
    if (!still.length) { return out('done', [], [], key === 'invoice' ? 'The invoice is there.' : key === 'docs' ? 'The papers are marked as sent to the client.' : 'The invoice is there and the papers are marked as sent to the client.'); }
    var res = out('open', still, a.steps.concat(b.steps));
    res.parts = (a.still.length ? ['invoice'] : []).concat(b.still.length ? ['docs'] : []);
    return res;
  }
  if (key === 'in_process' || key === 'left_pending') {
    if (rank >= stageRank(key === 'in_process' ? 'shipping_in_process' : 'preload')) { return out('done', [], [], 'The order is in ' + (r.stage_label || 'its next stage') + ' now.'); }
    if (r.next_move && !r.scheduled) { return out('done', [], [], 'The load date was taken out of the order.'); }
    var m = r.next_move || {};
    var own = function (stage) { return (r.items || []).filter(function (i) { return i.stage === stage && i.applies && (i.status === 'missing' || i.status === 'waiting'); }).map(function (i) { return sec(i.label, i.stage); }); };
    var need = m.needs ? m.needs.filter(function (i) { return isOpenState(i.state); }).map(function (i) { return sec(i.label, i.section); }) : own('preload');
    if (key === 'in_process' && !(m.next && m.next.stage === 'shipping_in_process')) { need = need.concat(own('shipping_in_process')); }
    var where = key === 'in_process' ? 'shipping_in_process' : 'preload';
    var todo = fill(need);
    // the last Submit is always the one of the stage the order has to reach
    if (sections(need).indexOf(where) < 0) { todo.push(step('In Nextrade, open ' + SECTION_NAME[where] + ' and press Submit.', nextrade(where))); }
    return out('open', need, todo);
  }
  if (key === 'queue') {
    if (rank >= stageRank('shipped')) { return out('done', [], [], 'The order shipped. The queue no longer matters.'); }
    if (r.next_move && !r.scheduled) { return out('done', [], [], 'The load date was taken out of the order.'); }
    if (f.queue === null || f.queue === undefined) { return out('unknown', [], [step('Open the order queue of this order in Nextrade and check it.', { kind: 'queue' })]); }
    if (f.queue > 0) { return out('done', [], [], 'The order is in the order queue now.'); }
    return out('open', [sec('No product is reserved for this order')], [step('Open the order queue of this order in Nextrade.', { kind: 'queue' }), step('In the column “This order”, type the weight this order takes of each product.'), step('Press “Save notes and queue”.')]);
  }
  if (key === 'shipped') {
    if (rank >= stageRank('shipped')) { return out('done', [], [], 'The order is marked Shipped.'); }
    return out('open', [sec('The order is still in ' + (r.stage_label || 'an earlier stage'), 'shipped')], [
      step('If the load left: in Nextrade, open Shipped, set “Items Shipped and Scanned Out” to Yes, type the shipped date and press Submit.', nextrade('shipped')),
      step('If it did not leave: open Shipping In Process, change the load date and press Submit.', nextrade('shipping_in_process'))]);
  }
  if (key === 'load_date') {
    if (rank >= stageRank('shipped')) { return out('done', [], [], 'The order is marked Shipped.'); }
    if (r.scheduled) { return out('done', [], [], 'The load date is typed now.'); }
    if (rank !== stageRank('shipping_in_process')) { return out('done', [], [], 'The order is in ' + (r.stage_label || 'another stage') + ' now.'); }
    return out('open', [sec('The load date is empty', 'shipping_in_process')], [step('In Nextrade, open Shipping In Process, type the load date with its hour and press Submit.', nextrade('shipping_in_process'))]);
  }
  if (key === 'deposit') {
    var d = f.deposit;
    if (d === 'yes' || d === 'na') { return out('done', [], [], d === 'yes' ? 'The deposit box says Yes, with the amount.' : 'The deposit box says that no deposit is needed.'); }
    if (d === undefined || d === null) { return out('unknown', [], [step('Open Pre-Load Ready in Nextrade and check the deposit box.', nextrade('preload'))]); }
    return out('open', [sec(d === 'amount' ? 'The deposit box says Yes, but the amount is not typed' : d === 'no' ? 'The deposit box says No' : 'The deposit box is empty', 'preload')], [
      step(d === 'amount' ? 'In Nextrade, open Pre-Load Ready, type the deposit amount and press Submit.' : 'When the deposit came: in Nextrade, open Pre-Load Ready, set Deposit Received to Yes, type the amount and press Submit.', nextrade('preload'))]
      .concat(d === 'amount' ? [] : [step('When no deposit is needed: choose N/A there, write why and press Submit.')]));
  }
  // boxes / te: only an order that shipped is asked about them
  if (rank < stageRank('shipped')) { return out('unknown', [], [], 'The order is not marked Shipped now.'); }
  var open = key === 'te' ? f.te : f.boxes; // null = the Hub cannot see all of them
  if (!Array.isArray(open)) { return out('unknown', [], [step('Open the order in Nextrade and check the boxes that are still orange.', nextrade('order_details'))]); }
  if (!open.length) { return out('done', [], [], key === 'te' ? 'The 7512 T&E number is filled in.' : 'Every box is filled in.'); }
  return out('open', open.map(function (i) { return sec(i.label, i.section); }), fill(open));
}
