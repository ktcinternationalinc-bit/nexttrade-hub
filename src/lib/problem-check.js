// v55.83-AKP — the original issue of a message, checked by the Hub. Max 26 Dec 2026: "You need to confirm that the problem was solved",
// "System needs to have that check in there for original issue automated" and "All messages opened from checks will be able to be confirmed
// by automation. You are the one who flagged issue originally".
// A message written from the page of an order (order-message.js) carries the door to that order and the sentence of the check that found the
// issue. issuesIn(text) reads both back; issueNow(key, o, now) says if that issue is still there. o = the order as the Hub sees it:
// { stage, load, deposit, orange, te, queue, invoice: 'yes' | 'draft' | 'no', docs: 'yes' | 'no' }, an empty or missing one = not known.
// Pure. SWC-safe: var + string concatenation only.
import { POINTS } from './alert-point';
import { stageRank } from './order-lifecycle';
import { loadPassed } from './order-status-watch';
import { LATE_SAY } from './order-message';
import { NOT_VALIDATED_SAY, EXTRA_SAY } from './bill-message';
import { linkParts } from './chats';

// must = when it is solved. The papers go out with the invoice, so both sentences about them ask for both.
export var CHECKS = {
  shipped: { must: 'the order is marked Shipped, or it did not leave and has a new load date' },
  in_process: { must: 'the order is in Shipping In Process' },
  left_pending: { must: 'the order left Pending' },
  queue: { must: 'the order is in the order queue' },
  load_date: { must: 'the load date is typed' },
  deposit: { must: 'the deposit box says Yes with the amount, or N/A' },
  invoice: { must: 'the KTC invoice is approved' },
  invoice_docs: { must: 'the KTC invoice is approved and the papers are marked as sent to the client' },
  boxes: { must: 'every open box of the order is filled in' },
  te: { must: 'the 7512 T&E number is filled in' },
};
// v55.83-AKR: the same for a message written from a bill (bill-message.js): { bill: its id, keys }. The bill is read in the Hub itself.
export var BILL_CHECKS = {
  bill_validated: { must: 'the bill is validated, or taken out (void or deleted)' },
  bill_extra: { must: 'it is answered who paid the extra' },
};
function knownBill(key) { return Object.prototype.hasOwnProperty.call(BILL_CHECKS, key); }
var BILL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function known(key) { return Object.prototype.hasOwnProperty.call(CHECKS, key); }

// { order: '1724', keys: ['shipped', 'in_process'] }, { bill: its id, keys: ['bill_validated'] } or null: not written from a check, or the sentence was taken out
export function issuesIn(text) {
  var s = String(text || ''); var door = linkParts(s).filter(function (p) { return p.order || p.bill; }).pop();
  if (!door) { return null; }
  if (door.bill) {
    var found = (s.indexOf(NOT_VALIDATED_SAY) !== -1 ? ['bill_validated'] : []).concat(s.indexOf(EXTRA_SAY) !== -1 ? ['bill_extra'] : []);
    return found.length ? { bill: door.bill, keys: found } : null;
  }
  var keys = Object.keys(POINTS).filter(function (k) { return known(k) && s.indexOf(POINTS[k].say) !== -1; });
  if (s.indexOf(LATE_SAY) !== -1 && keys.indexOf('shipped') === -1) { keys.unshift('shipped'); }
  return keys.length ? { order: door.order, keys: keys } : null;
}
// what is kept in the record, read back: only an order number and checks the Hub knows
export function cleanCheck(c) {
  if (c && BILL_ID.test(String(c.bill || '')) && Array.isArray(c.keys)) { var bk = c.keys.filter(knownBill); return bk.length && bk.length === c.keys.length ? { bill: String(c.bill), keys: bk, line: Number(c.line) || 0 } : null; }
  if (!c || !/^[1-9][0-9]{0,9}$/.test(String(c.order || '')) || !Array.isArray(c.keys)) { return null; }
  var keys = c.keys.filter(known); return keys.length && keys.length === c.keys.length ? { order: String(c.order), keys: keys, line: Number(c.line) || 0 } : null;
}
export function mustWords(check) { return check ? check.keys.map(function (k) { return (CHECKS[k] || BILL_CHECKS[k]).must; }).join('; and ') : ''; }

// { state: 'open' | 'done' | 'unknown', words }
export function issueNow(key, o, nowMs) {
  var x = o || {}; var rank = stageRank(x.stage); var left = rank >= stageRank('shipped');
  function open(w) { return { state: 'open', words: w }; }
  function done(w) { return { state: 'done', words: w }; }
  var not = { state: 'unknown', words: '' };
  if (!known(key)) { return not; }
  if (x.stage === 'cancelled') { return done('The order is cancelled.'); }
  if (rank < 0) { return not; }
  if (key === 'shipped') {
    if (left) { return done('The order is marked Shipped.'); }
    if (x.load && !loadPassed(x.load, nowMs)) { return done('The order has a new load date.'); }
    return open('The order is not marked Shipped, and it has no new load date.');
  }
  if (key === 'in_process') { return rank >= stageRank('shipping_in_process') ? done('The order is in Shipping In Process or later.') : !x.load ? done('The load date was taken out.') : open('The order is not in Shipping In Process.'); }
  if (key === 'left_pending') { return rank >= stageRank('preload') ? done('The order left Pending.') : !x.load ? done('The load date was taken out.') : open('The order is still Pending.'); }
  if (key === 'load_date') { return left ? done('The order is marked Shipped.') : x.load ? done('The load date is typed.') : rank !== stageRank('shipping_in_process') ? done('The order is not in Shipping In Process any more.') : open('The load date is still empty.'); }
  if (key === 'queue') { return left ? done('The order is marked Shipped.') : !/^\d+$/.test(String(x.queue || '')) ? not : Number(x.queue) > 0 ? done('The order is in the order queue.') : open('Nothing is in the order queue for this order.'); }
  if (key === 'deposit') { return x.deposit === undefined || x.deposit === null ? not : x.deposit === 'yes' || x.deposit === 'na' ? done('The deposit box is answered.') : open(x.deposit === 'amount' ? 'The deposit box says Yes, but the amount is not typed.' : 'The deposit box is not answered with Yes or N/A.'); }
  if (key === 'boxes') { return !left || !/^\d+$/.test(String(x.orange || '')) ? not : Number(x.orange) ? open(x.orange + (Number(x.orange) === 1 ? ' box' : ' boxes') + ' of the order still open.') : done('Every box of the order is filled in.'); }
  if (key === 'te') { return !left || !/^[01]$/.test(String(x.te || '')) ? not : x.te === '1' ? open('The 7512 T&E number is still empty.') : done('The 7512 T&E number is filled in.'); }
  // the invoice, and the papers with it
  if (x.invoice === 'no' || x.invoice === 'draft') { return open(x.invoice === 'no' ? 'There is still no KTC invoice for this order.' : 'The KTC invoice is not approved yet.'); }
  if (key === 'invoice') { return x.invoice === 'yes' ? done('The KTC invoice is approved.') : not; }
  if (x.docs === 'no') { return open('The papers are not marked as sent to the client.'); }
  return x.invoice === 'yes' && x.docs === 'yes' ? done('The KTC invoice is approved and the papers are marked as sent to the client.') : not;
}
// o = the bill as the Hub has it now: { status: 'active' | 'void' | 'gone', validated, extra: 'none' | 'asked' | 'answered' }, a missing one = not known.
export function billIssueNow(key, o) {
  var x = o || {};
  if (x.status === 'void' || x.status === 'gone') { return { state: 'done', words: x.status === 'void' ? 'The bill is void.' : 'The bill was deleted.' }; }
  if (x.status !== 'active') { return { state: 'unknown', words: '' }; }
  if (key === 'bill_validated') { return x.validated ? { state: 'done', words: 'The bill is validated.' } : { state: 'open', words: 'The bill is still not validated.' }; }
  if (key === 'bill_extra') { return x.extra === 'answered' || x.extra === 'none' ? { state: 'done', words: x.extra === 'none' ? 'The bill is not above its estimate any more.' : 'It is answered who paid the extra.' } : x.extra === 'asked' ? { state: 'open', words: 'Nobody has said yet who paid the extra.' } : { state: 'unknown', words: '' }; }
  return { state: 'unknown', words: '' };
}
// All of them together: still there as soon as one is; solved only when every one is; else the Hub cannot know.
export function checkState(check, o, nowMs) {
  var all = (check ? check.keys : []).map(function (k) { return check.bill ? billIssueNow(k, o) : issueNow(k, o, nowMs); });
  var words = function (st) { return all.filter(function (a) { return a.state === st; }).map(function (a) { return a.words; }).filter(function (w, i, l) { return l.indexOf(w) === i; }); };
  if (words('open').length) { return { state: 'open', words: words('open') }; }
  return all.length && all.every(function (a) { return a.state === 'done'; }) ? { state: 'done', words: words('done') } : { state: 'unknown', words: [] };
}
