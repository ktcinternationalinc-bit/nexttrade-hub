// Bills-paid email (Max 8 Dec 2026: "Did we create the email to show that we paid what for what invoices, bills…?" → "Yes, build it";
// answers: sent BY HAND (a person presses Send), to the vendor's email on file OR one typed in, for ALL wires — vendor wires, RTM wires
// and money-outs found in the bank after the fact).
// Pure helpers, no 'use client' — used by the screen (WirePaidEmail.jsx) and the server route (api/accounting/wire-paid-email).

function money(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }

// one plain address: something@something.tld, no spaces, no commas
export function isEmail(s) { return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i.test(String(s || '').trim()); }

// "a@x.com, b@y.com; c@z.com" → ['a@x.com','b@y.com','c@z.com'] (lower-cased, de-duplicated, order kept)
export function splitEmails(s) {
  var out = []; var seen = {};
  String(s || '').split(/[,;\s]+/).forEach(function (x) {
    var e = x.trim().toLowerCase();
    if (e && !seen[e]) { seen[e] = true; out.push(e); }
  });
  return out;
}

// vendor names compared loosely: case, punctuation and company endings do not matter ("ACME Logistics, LLC" = "acme logistics")
export function vendorKey(name) {
  return String(name || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(llc|l l c|inc|incorporated|corp|corporation|co|company|ltd|limited|lp|llp|plc|sa|gmbh)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// lines: [{ bill_id, vendor_name, bill_number, release_number, bill_date, amount }] → one group per vendor (first-seen order)
export function groupPaidLines(lines) {
  var groups = []; var byKey = {};
  (lines || []).forEach(function (l) {
    if (!l || !l.bill_id) { return; }
    var name = String(l.vendor_name || '').trim() || 'Unknown vendor';
    var k = vendorKey(name) || name.toLowerCase();
    if (!byKey[k]) { byKey[k] = { key: k, vendor_name: name, lines: [], total: 0 }; groups.push(byKey[k]); }
    byKey[k].lines.push(l);
    byKey[k].total = r2(byKey[k].total + (Number(l.amount) || 0));
  });
  return groups;
}

function pad(s, n) { s = String(s == null ? '' : s); return s.length >= n ? s + ' ' : s + new Array(n - s.length + 1).join(' '); }

// The draft the person sees and can change before pressing Send.
// wire: { date, reference, label }   group: from groupPaidLines   sender: company name signing the email
export function buildPaidEmail(wire, group, sender) {
  var w = wire || {}; var g = group || { vendor_name: '', lines: [], total: 0 };
  var from = String(sender || 'KTC International').trim();
  var ref = String(w.reference || '').trim();
  var date = String(w.date || '').substring(0, 10);
  var n = g.lines.length;
  var subject = 'Payment sent' + (date ? ' ' + date : '') + ' — $' + money(g.total) + ' for ' + n + ' bill' + (n === 1 ? '' : 's') + (ref ? ' (ref ' + ref + ')' : '');
  var L = [];
  L.push('Hello ' + (g.vendor_name || '') + ',');
  L.push('');
  L.push('We sent you a payment' + (date ? ' on ' + date : '') + (ref ? ' (bank reference ' + ref + ')' : '') + '. It pays the bill' + (n === 1 ? '' : 's') + ' below:');
  L.push('');
  L.push(pad('Bill #', 22) + pad('Release #', 18) + pad('Bill date', 12) + 'Paid');
  g.lines.forEach(function (l) {
    L.push(pad(l.bill_number || '—', 22) + pad(l.release_number || '—', 18) + pad(String(l.bill_date || '—').substring(0, 10), 12) + '$' + money(l.amount));
  });
  L.push('');
  L.push('Total paid: $' + money(g.total));
  L.push('');
  L.push('Please let us know if anything does not match your records.');
  L.push('');
  L.push('Thank you,');
  L.push(from);
  return { subject: subject, body: L.join('\n') };
}

// What the server accepts — returns '' when fine, else the plain reason it refuses
export function paidEmailProblem(p) {
  var to = Array.isArray(p && p.to) ? p.to : [];
  var cc = Array.isArray(p && p.cc) ? p.cc : [];
  if (!to.length) { return 'Type the email address to send it to.'; }
  if (to.length + cc.length > 10) { return 'At most 10 addresses.'; }
  var bad = to.concat(cc).filter(function (e) { return !isEmail(e); });
  if (bad.length) { return 'This is not an email address: ' + bad[0]; }
  if (!String((p && p.subject) || '').trim()) { return 'The subject is empty.'; }
  if (!String((p && p.body) || '').trim()) { return 'The email text is empty.'; }
  if (String(p.body).length > 20000) { return 'The email text is too long.'; }
  var ids = Array.isArray(p && p.bill_ids) ? p.bill_ids : [];
  if (!ids.length || ids.length > 200) { return 'The email must list the bills of this wire.'; }
  var w = (p && p.wire) || {};
  if (['package', 'bank', 'rtm'].indexOf(w.kind) < 0 || !w.id) { return 'Which wire is this for? Open the wire again.'; }
  return '';
}
