// v55.83-SI — master plan build 2 (Max, Nov 12 13:00: "Start. Make sure you don't break anything while updating"):
// "Waiting for me" — one list per person of what is waiting on THEM in Bills and Wires, and what is stuck.
// Pure: it only READS what the Bills list and the Wires list already return. Nothing here writes anything.
function days(a, b) { var x = new Date(String(a || '').substring(0, 10) + 'T00:00:00Z').getTime(); var y = new Date(String(b).substring(0, 10) + 'T00:00:00Z').getTime(); return isNaN(x) || isNaN(y) ? null : Math.floor((y - x) / 86400000); }
function money(x) { return '$' + (Math.round((Number(x) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

import { needsFile, vendorKey } from './bill-extra';
export var STUCK_BILL_DAYS = 3;   // a bill waiting this long for validation is marked stuck
export var STUCK_WIRE_DAYS = 3; var STUCK_UNUSED_DAYS = 7; // SP — unused transfer money older than a week   // a pre-wire / unsigned wire this old is marked stuck
export var STUCK_BANK_DAYS = 7;   // a SENT wire with no bank line after this many days is marked stuck
export var DUE_SOON_DAYS = 7;

// input: { bills: [...from Bills list], wires: [...from Wires list], perms: { bills, prepare, signoff, send }, userId, today: 'YYYY-MM-DD' }
// → { sections: [{ key, title, hint, go, items: [{ id, title, detail, amount, age, stuck }] }], total, stuck }
export function waitingFor(input) {
  var i = input || {}; var p = i.perms || {}; var today = i.today || new Date().toISOString().substring(0, 10);
  var activeBills = (i.bills || []).filter(function (b) { return b.record_status !== 'void' && b.record_status !== 'deleted'; });
  var bills = activeBills.filter(function (b) { return b.status === 'OPEN' || b.status === 'PARTIAL'; });
  var wires = i.wires || [];
  var out = [];
  function sec(key, title, hint, go, items) { if (items.length) { items.sort(function (a, b) { return (b.stuck ? 1 : 0) - (a.stuck ? 1 : 0) || (b.age || 0) - (a.age || 0); }); out.push({ key: key, title: title, hint: hint, go: go, items: items }); } }
  function billItem(b, since, limit, extra) {
    var age = days(since, today);
    return { id: b.id, title: b.vendor_name + ' · bill ' + (b.bill_number || '—'), detail: (extra ? extra + ' · ' : '') + (b.due_date ? 'due ' + b.due_date : 'no due date'), amount: money(b.open != null ? b.open : b.total_amount), age: age, stuck: limit != null && age != null && age >= limit, kind: 'bill', bill_number: b.bill_number || '' }; // v55.83-XL — the row can open this exact bill
  }
  function wireItem(w, since, limit, extra) {
    var age = days(since, today);
    return { id: w.id, title: w.label + ' → ' + (w.payee_name || '?'), detail: (extra ? extra + ' · ' : '') + (w.bills || 0) + ' bill(s)', amount: money(w.total), age: age, stuck: limit != null && age != null && age >= limit };
  }
  if (p.bills) {
    sec('bill_flags', 'Bill flags to resolve', 'Review price or shipment discrepancies before validating a bill.', 'bills',
      activeBills.filter(function (b) { return b.validation_status !== 'validated' && b.price_check_status === 'flagged' && !b.price_resolved_at; }).flatMap(function (b) {
        const shipping = (b.price_check?.flags || []).filter(flag => flag.code?.startsWith('shipment_')).map(flag => flag.text);
        if (!bills.includes(b) && !shipping.length) return [];
        return [{ ...billItem(b, b.created_at, STUCK_BILL_DAYS, 'flagged'), shipping }];
      }));
    sec('bill_validate', 'Bills to validate', 'A bill cannot be wired until it is validated (type, inbound / outbound, 3 checks).', 'bills',
      bills.filter(function (b) { return b.validation_status !== 'validated' && b.status !== 'DISPUTED' && !(b.price_check_status === 'flagged' && !b.price_resolved_at); }).map(function (b) { return billItem(b, b.created_at, STUCK_BILL_DAYS, b.validation_draft ? 'started' : null); }));
  }
  // v55.83-AJH — bills with no file, one line per vendor (one statement can be attached to all of them). files: 'all' for the person whose
  // job it is, 'mine' = only the bills this person entered. Not passed (the Waiting for me screen) = no such list, as before.
  if (p.bills && i.files) {
    var byVendor = {};
    activeBills.forEach(function (b) { if (needsFile(b) && (i.files === 'all' || (!!i.userId && b.created_by === i.userId))) { var vk = vendorKey(b.vendor_name); (byVendor[vk] = byVendor[vk] || []).push(b); } });
    sec('bill_file_missing', 'Bills with no file', 'Attach the vendor’s invoice or statement, so anyone can check the bill.', 'bills', Object.keys(byVendor).map(function (vk) {
      var list = byVendor[vk].sort(function (x, y) { return String(x.bill_date || x.created_at || '').localeCompare(String(y.bill_date || y.created_at || '')); }); var first = list[0];
      var age = days(list.map(function (b) { return String(b.created_at || ''); }).sort()[0], today);
      return { id: first.id, feed_id: vk, kind: 'bill', bill_number: first.bill_number || '', title: first.vendor_name + ' · ' + list.length + ' bill' + (list.length === 1 ? '' : 's') + ' with no file',
        detail: list.slice(0, 6).map(function (b) { return b.bill_number || '(no number)'; }).join(', ') + (list.length > 6 ? ' and ' + (list.length - 6) + ' more' : ''),
        amount: money(list.reduce(function (a, b) { return a + (Number(b.total_amount) || 0); }, 0)), age: age, stuck: age != null && age >= STUCK_BILL_DAYS };
    }));
  }
  if (p.prepare) {
    sec('wire_fix', 'Pre-wires to finish', 'These wires did not pass the check yet. Open the wire to see what it needs.', 'wires',
      wires.filter(function (w) { return w.status === 'needs_check' || w.status === 'flagged'; }).map(function (w) { return wireItem(w, w.created_at, STUCK_WIRE_DAYS, w.status === 'flagged' ? 'check found a problem' : 'not checked yet'); }));
  }
  if (p.signoff) {
    sec('wire_sign', 'Wires waiting for your signature', 'Open each bill, check it, then sign. Two different people must sign.', 'wires',
      wires.filter(function (w) { return w.status === 'awaiting_1st' || (w.status === 'awaiting_2nd' && (w.signer_ids || []).indexOf(i.userId) < 0); }).map(function (w) { return wireItem(w, w.created_at, STUCK_WIRE_DAYS, w.status === 'awaiting_2nd' ? 'one signature in — needs yours' : 'needs the first signature'); }));
  }
  // v55.83-ABK (Max, 3 Dec: "2nd signer or anyone else after the seond signature has come it") — once both signatures are in, the
  // send step is open to everyone who works with wires, so these two lists are too (the proof list stays with “Wires: Send”)
  if (p.send || p.signoff || p.prepare) {
    // v55.83-ABK — a wire straight to a vendor needs no confirmation: the Hub closes it when the bank feed shows it. It is only
    // marked stuck when the bank has not shown it a week after the second signature (then: enter the proof by hand).
    sec('wire_send', 'Approved — ready to send', 'Both signatures are in. Send it at the bank. A wire straight to a vendor is marked sent and paid by the Hub when the bank shows it — nothing to enter. Any other wire: mark it sent with the confirmation.', 'wires',
      wires.filter(function (w) { return w.status === 'ready_to_send'; }).map(function (w) { return w.bank_auto ? wireItem(w, w.approved_at || w.created_at, STUCK_BANK_DAYS, 'waiting for the bank') : wireItem(w, w.created_at, STUCK_WIRE_DAYS, 'approved'); }));
    sec('wire_bank', 'Sent — no bank line yet', 'The Hub has not found this wire in the bank after ' + STUCK_BANK_DAYS + ' days. Check the sent date, or pick the bank line by hand.', 'wires',
      wires.filter(function (w) { return w.status === 'sent' && w.sent_date && days(w.sent_date, today) >= STUCK_BANK_DAYS; }).map(function (w) { var it = wireItem(w, w.sent_date, STUCK_BANK_DAYS, 'sent ' + w.sent_date); it.stuck = true; return it; }));
  }
  if (p.send) {
    sec('wire_proof', 'Paid — waiting for proof', 'The bank line is matched; the payer’s proof of payment to the vendors is still missing.', 'wires',
      wires.filter(function (w) { return w.status === 'awaiting_proof'; }).map(function (w) { return wireItem(w, w.sent_date || w.created_at, null, (w.rtm_pending || 0) + ' bill(s) without proof'); }));
  }
  // v55.83-SP (Max, Nov 15: "it should be waiting for me ... every transfer should be used totally") — money already sent to
  // RTM / NextTrade that no bill and no service fee has used yet
  if (p.prepare) {
    sec('transfer_unused', 'Transfers with money still unused', 'This money was sent to the paid-through company but is not tied to bills yet. Build a request from it, or book the rest as their service fee.', 'wires',
      (i.funding || []).filter(function (f) { return Number(f.remaining) > 0.005; }).map(function (f) {
        var age = days(f.date, today);
        return { id: f.id, title: (f.payee || '?') + ' · transfer of ' + f.date, detail: money(f.amount) + ' sent · ' + money(f.used) + ' used' + (f.planned > 0 ? ' · ' + money(f.planned) + ' on requests not sent yet' : ''), amount: money(f.remaining), age: age, stuck: age != null && age >= STUCK_UNUSED_DAYS, chip: 'unused' };
      }));
  }
  if (p.prepare) {
    sec('bill_ready', 'Validated bills not on any wire', 'Due within ' + DUE_SOON_DAYS + ' days or already late. Build a wire for them.', 'wires',
      bills.filter(function (b) { if (b.validation_status !== 'validated' || b.wire_state || b.status === 'DISPUTED' || !b.due_date) { return false; } var d = days(today, b.due_date); return d != null && d <= DUE_SOON_DAYS; })
        .map(function (b) { var late = days(b.due_date, today); var it = billItem(b, b.due_date, null, late > 0 ? late + ' day(s) late' : 'due soon'); it.age = late > 0 ? late : 0; it.stuck = late > 0; it.chip = late > 0 ? 'late · ' + late + ' day' + (late === 1 ? '' : 's') : (late === 0 ? 'due today' : 'due in ' + (-late) + ' day' + (late === -1 ? '' : 's')); return it; }));
  }
  var total = 0; var stuck = 0;
  out.forEach(function (s) { total += s.items.length; s.items.forEach(function (x) { if (x.stuck) { stuck++; } }); });
  return { sections: out, total: total, stuck: stuck };
}
