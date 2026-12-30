// v55.83-AKC — what an alert about an order is about, whether it is still so, and what to do about it. Max 25 Dec 2026: "it's clear ...
// what exactly is the point of the alert, it should be written on the top" and "there should be something to show them what they need to
// do to resolve it".
// alertPoint(alert) = which question the alert asks ('invoice_docs', 'in_process', 'queue' ...). pointHow(key) = the one line in the box.
// The same question answered from the order as it is now: order-point.js. Pure: no browser, no database, no imports. SWC-safe: var + string concatenation only.

// Tasks and rules (work-tasks.js) → the question. The owner's own alerts say the question at the end of their title: the words are NOTS
// (own-alerts.js), written again here because this file is on every page and that one is not (the test keeps the two the same).
var TASK_POINT = { pending_load: 'left_pending', in_process: 'in_process', deposit_answer: 'deposit', ship_day: 'shipped', orange: 'boxes', invoice_docs: 'invoice_docs',
  rates: 'rates', wire_final: 'wire_final' };
export var OWN_SAYS = { 'not in Shipping In Process': 'in_process', 'nothing in the order queue': 'queue', 'still Pending': 'left_pending', 'not marked Shipped': 'shipped', 'the deposit box is not finished': 'deposit',
  'the T&E or an orange box is still open': 'boxes', 'the 7512 T&E is not entered': 'te', 'invoice and papers not sent to the client': 'docs', 'there is no invoice for it': 'invoice', 'not validated': 'bill_validated' };

export var EMAIL_BOX = '“Customer Email and all paperwork completed”';
// say = the problem in one sentence · how = what to do, in one line · part = the part of the order page it is about
export var POINTS = {
  invoice_docs: { say: 'The client did not get the invoice and the papers yet.', how: 'Make the KTC invoice, email it with the papers to the client, then mark the email box Yes in Nextrade.', part: 'invoice docs' },
  invoice: { say: 'There is no KTC invoice for this order yet.', how: 'Make the KTC invoice with this release number.', part: 'invoice' },
  docs: { say: 'The client did not get the invoice and the papers yet.', how: 'Email the invoice and the papers to the client, then mark the email box Yes in Nextrade.', part: 'docs' },
  in_process: { say: 'This order has a load date, but it is not in Shipping In Process.', how: 'Fill in the shipping boxes in Nextrade and press Submit.', part: 'next' },
  left_pending: { say: 'This order has a load date, but it is still Pending.', how: 'Fill in Pre-Load Ready in Nextrade and press Submit.', part: 'next' },
  queue: { say: 'This order has a load date, but nothing is in the order queue.', how: 'Open its order queue in Nextrade and type what this order takes.', part: 'next' },
  shipped: { say: 'The loading day came, but this order is not marked Shipped.', how: 'If it left, mark it Shipped in Nextrade. If it did not leave, change the load date.', part: 'ship' },
  deposit: { say: 'The deposit answer of this order is not finished.', how: 'Answer the deposit box in Nextrade, with the amount.', part: 'deposit' },
  load_date: { say: 'This order is in Shipping In Process, but it has no load date.', how: 'Type the load date in Nextrade and press Submit.', part: 'next' }, // v55.83-AKM: from Out of the ordinary
  boxes: { say: 'This order shipped, but boxes on its page are still open.', how: 'Fill in the open boxes in Nextrade and press Submit.', part: 'missing' },
  te: { say: 'This order shipped, but its 7512 T&E number is not filled in.', how: 'Type the 7512 T&E number in Nextrade and press Submit.', part: 'missing' }
};

export function alertPoint(alert) {
  var a = alert || {}; var s = String(a.subject || '');
  if (a.what === 'canada_invoice') { return 'invoice'; }
  var task = s.match(/^TASK:[^:]*:[^:]*:([a-z0-9_-]+)$/i);
  if (task) { return Object.prototype.hasOwnProperty.call(TASK_POINT, task[1]) ? TASK_POINT[task[1]] : ''; }
  if (/^OWN:/.test(s)) {
    var title = String(a.title || '');
    var said = Object.keys(OWN_SAYS).filter(function (k) { return title.slice(-(k.length + 2)) === ': ' + k; })[0];
    return said ? OWN_SAYS[said] : '';
  }
  return '';
}
// tasks and own alerts about something else than an order: only the line in the box
var HOWS = { rates: 'Save a shipping rate, a quote or a booking for this ticket in Shipping.', wire_final: 'Check the wire and give the final approval.', bill_validated: 'Open the bill, check it and validate it.' };
export function pointHow(key) { return Object.prototype.hasOwnProperty.call(POINTS, key) ? POINTS[key].how : Object.prototype.hasOwnProperty.call(HOWS, key) ? HOWS[key] : ''; }

// The words of the box: { body, how }. how = the line under "What to do". An alert about something else than an order says it at the end
// of its own words ("It passed its check. Open it to check the bills and sign."): those words move under "What to do", in every box the same.
export function boxWords(alert) {
  var a = alert || {}; var body = String(a.body || ''); var how = pointHow(alertPoint(a));
  if (how) { return { body: body.replace(/ ?Open it to finish it\.$/, ''), how: how }; }
  if (a.what === 'setup_both') { return { body: body, how: 'Press Open it: the steps are there.\nاضغط Open it: الخطوات موجودة هناك.' }; } // v55.83-AKN
  if (a.what === 'calendar_reminder') { return { body: body, how: 'Press Open it: what it is about is there. When you did it, press It is done.\nاضغط Open it: الموضوع هناك. ولما تخلصه اضغط It is done.' }; } // a reminder made from a message
  if (a.what === 'meeting_change' && /^CHNG:(hours$|off-|away-)/.test(String(a.subject || ''))) { // v55.83-ALT: working hours and days off
    return { body: body, how: /^CHNG:hours/.test(a.subject) ? 'Press Open it: the hours are there. If they are wrong, change them there.\nاضغط Open it: المواعيد هناك، ولو فيها غلط غيّرها هناك.'
      : 'Press Open it: the calendar opens on that day.\nاضغط Open it: الكالندر هيفتح على اليوم ده.' };
  }
  if (a.what === 'meeting_change') { return { body: body, how: /asks for another time/.test(String(a.title || '')) ? 'Press Open it: move it to that time, or keep it.\nاضغط Open it: انقله للميعاد ده أو سيبه زي ما هو.' : 'Press Open it to see it. If you are invited, say if you can come.\nاضغط Open it عشان تشوفه. ولو انت معزوم قول هتيجي ولا لأ.' }; } // v55.83-ALQ
  if (a.what === 'meeting_soon') { return { body: body, how: 'Press Open it: the meeting, the link to join and Check in are there.\nاضغط Open it: الاجتماع والرابط وتسجيل الحضور هناك.' }; } // v55.83-ALK
  if (a.what === 'answer_late') { // v55.83-AKO
    return { body: body, how: /:team$/.test(String(a.subject || '')) ? 'Press Open it. Make sure they write back or press Acknowledge.\nاضغط Open it، واتأكد إنهم يردوا أو يضغطوا Acknowledge.'
      : 'Press Open it. Write back, or press Acknowledge.\nاضغط Open it واكتب ردك، أو اضغط Acknowledge.' };
  }
  var m = body.match(/^(|[\s\S]*[.:][ \n])Open (?:it|the list) to ([^.]+\.)$/); // v55.83-ALH: also after a line of its own ("No subject yet. ...")
  if (m && m[2] !== 'finish it.') { return { body: m[1].trim(), how: m[2].charAt(0).toUpperCase() + m[2].slice(1) }; }
  return { body: body, how: a.what === 'wire_sign_2' ? 'Check the bills and sign.' : '' };
}

// "It was due Fri, Dec 25, 10:09 AM." — the alert's own words without the task's name and without "Open it to finish it."
export function alertWhenWords(body) {
  var b = String(body || '').replace(/ ?Open it to finish it\.$/, '').trim();
  var due = b.match(/(?:^|\. )((?:It was due|Due) .+\.)$/);
  var by = b.match(/^Nobody opened this alert in \d+ hours?\./);
  return due ? (by ? by[0] + ' ' : '') + due[1] : b;
}
