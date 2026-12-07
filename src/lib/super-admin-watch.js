// Super-admin watch (Max, 4 Dec 2026): "filter by bills that had an initial price check flag or any other AI flag that was paid
// so I can look at it in hindsight as the super admin — a 3rd audit" + "send me anything else that might be weird with invoices
// that is out of normal for that customer ... a special super-admin link to get feedback from you, Claude".
// PURE rules only (no database, no network): the route reads the rows, these functions find the things worth a second look.
// READ ONLY: nothing here changes a bill, an invoice or a flag. A finding is a question for Max, never a verdict.
// SWC-safe: var + string concatenation only.

export var WATCH_BUILD = 'v55.83-watch-1';

function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
function round2(x) { return Math.round(num(x) * 100) / 100; }
function txt(x) { return String(x == null ? '' : x).trim(); }
function dayOf(s) { var m = /^(\d{4}-\d{2}-\d{2})/.exec(txt(s)); return m ? m[1] : ''; }
function daysBetween(a, b) { var da = Date.parse(dayOf(a)); var db = Date.parse(dayOf(b)); if (!isFinite(da) || !isFinite(db)) { return null; } return Math.round((db - da) / 86400000); }
function money(x) { var n = round2(x); return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function pct(x) { return Math.round(x * 100) + '%'; }

export function median(list) {
  var a = (list || []).filter(function (v) { return isFinite(v); }).slice().sort(function (x, y) { return x - y; });
  if (!a.length) { return null; }
  var m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// a name used as a grouping key: same letters, case and spacing ignored
export function nameKey(s) { return txt(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
// a line description as a product key: numbers (release #, dates, weights) and punctuation ignored
export function productKey(s) { return txt(s).toLowerCase().replace(/[0-9]+/g, ' ').replace(/[^a-z]+/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 48); }

// ---------------------------------------------------------------------------------------------------------------------------
// 1. Bills: every AI / Hub flag a bill EVER had (not only today's status — a re-check overwrites price_check_status, but the
//    import event keeps the first look, the audit log keeps a cleared resolution, the resolution note proves a flag at validation).
// ---------------------------------------------------------------------------------------------------------------------------
export var FLAG_KINDS = {
  price_at_import: 'Price check flagged at import',
  price_now: 'Price check flagged now',
  price_resolved: 'Price flag resolved by a person',
  price_resolution_cleared: 'Price resolution cleared (problems changed)',
  duplicate_warning: 'Possible duplicate at import',
  duplicate_dismissed: 'Duplicate warning dismissed',
  reader_problem: 'AI reader had trouble with the file',
  disputed: 'Disputed',
  validation_reopened: 'Validation reopened',
  order_override: 'Validated without the Warehouse order (by a written note)', // v55.83-AEF
  agreed_reduction: 'Amount lowered at validation (vendor agreed)' // Max 7 Dec 2026
};
export var PRICE_KINDS = { price_at_import: 1, price_now: 1, price_resolved: 1, price_resolution_cleared: 1 };

function flagTexts(list) {
  return (Array.isArray(list) ? list : []).map(function (f) { return typeof f === 'string' ? f : txt(f && (f.text || f.message || f.code)); }).filter(function (t) { return !!t; });
}

export function billFlagHistory(bill, events, audits) {
  var out = [];
  var b = bill || {};
  (events || []).forEach(function (e) {
    var d = e && e.details && typeof e.details === 'object' ? e.details : {};
    if (e.kind === 'file_ingested') {
      if (d.price_check === 'flagged') { out.push({ kind: 'price_at_import', at: e.created_at, detail: flagTexts(d.price_flags).join(' · ') }); }
      if (txt(d.duplicate_warning)) { out.push({ kind: 'duplicate_warning', at: e.created_at, detail: txt(typeof d.duplicate_warning === 'string' ? d.duplicate_warning : JSON.stringify(d.duplicate_warning)) }); }
      if (flagTexts(d.reader_flags).length) { out.push({ kind: 'reader_problem', at: e.created_at, detail: flagTexts(d.reader_flags).join(' · ') }); }
    } else if (e.kind === 'dup_dismissed') {
      out.push({ kind: 'duplicate_dismissed', at: e.created_at, detail: txt(d.reason), by: e.actor_id || null });
    } else if (e.kind === 'disputed') {
      out.push({ kind: 'disputed', at: e.created_at, detail: txt(d.reason), by: e.actor_id || null });
    } else if (e.kind === 'validated' && Array.isArray(d.order_override) && d.order_override.length) { // v55.83-AEF
      out.push({ kind: 'order_override', at: e.created_at, detail: flagTexts(d.order_override).join(' · ') + (d.issue_notes && typeof d.issue_notes === 'object' ? ' — note: ' + Object.keys(d.issue_notes).map(function (k) { return txt(d.issue_notes[k]); }).join(' · ') : ''), by: e.actor_id || null });
    } else if (e.kind === 'agreed_reduction') { // Max 7 Dec 2026 — before → after, why, who at the vendor agreed
      out.push({ kind: 'agreed_reduction', at: e.created_at, detail: 'Invoiced $' + Number(d.from || 0).toFixed(2) + ' → agreed $' + Number(d.to || 0).toFixed(2) + ' (−$' + Number(d.cut || 0).toFixed(2) + '). ' + txt(d.contact) + ': ' + txt(d.reason) });
    } else if (e.kind === 'validation_reopened') {
      out.push({ kind: 'validation_reopened', at: e.created_at, detail: txt(d.reason), by: e.actor_id || null });
    }
  });
  if (b.price_check_status === 'flagged') { out.push({ kind: 'price_now', at: b.price_check_at || null, detail: flagTexts(b.price_check && b.price_check.flags).join(' · ') }); }
  if (txt(b.price_resolved_note)) { out.push({ kind: 'price_resolved', at: b.price_resolved_at || null, detail: txt(b.price_resolved_note), by: b.price_resolved_by || null }); }
  if (b.disputed === true && !out.some(function (f) { return f.kind === 'disputed'; })) { out.push({ kind: 'disputed', at: null, detail: txt(b.dispute_reason) }); }
  (audits || []).forEach(function (a) {
    if (a && a.action === 'bill_price_resolution_cleared') {
      var ad = a.details || {};
      out.push({ kind: 'price_resolution_cleared', at: a.created_at, detail: 'Old note: ' + txt(ad.old_note) + (flagTexts(ad.old_flags).length ? ' — old problems: ' + flagTexts(ad.old_flags).join(' · ') : ''), by: a.actor_id || null });
    }
  });
  return out;
}

function groupBy(list, keyFn) { var m = {}; (list || []).forEach(function (x) { var k = keyFn(x); if (k == null || k === '') { return; } (m[k] = m[k] || []).push(x); }); return m; }

// → every active bill that EVER had a flag, with what it paid; the screen filters (paid only, price only, …)
export function flaggedBillRows(input) {
  var I = input || {};
  var evBy = groupBy(I.events, function (e) { return e.bill_id; });
  var auBy = groupBy(I.audits, function (a) { return a.entity_id; });
  var payBy = groupBy((I.payments || []).filter(function (p) { return p.voided !== true; }), function (p) { return p.bill_id; });
  var names = I.userNames || {};
  var rows = [];
  (I.bills || []).forEach(function (b) {
    if (b.record_status && b.record_status !== 'active') { return; }
    var flags = billFlagHistory(b, evBy[b.id] || [], auBy[String(b.id)] || []);
    if (!flags.length) { return; }
    var pays = payBy[b.id] || [];
    var paid = round2(pays.reduce(function (s, p) { return s + num(p.amount); }, 0));
    var lastPaid = pays.map(function (p) { return dayOf(p.paid_date); }).sort().pop() || null;
    var total = round2(b.total_amount);
    var kinds = {}; flags.forEach(function (f) { kinds[f.kind] = 1; if (f.by) { f.by_name = names[f.by] || null; } });
    rows.push({
      id: b.id, vendor: txt(b.vendor_name), bill_number: txt(b.bill_number), bill_date: dayOf(b.bill_date), category: txt(b.category),
      release_number: txt(b.release_number), total: total, paid: paid, last_paid: lastPaid,
      pay_state: paid <= 0 ? 'unpaid' : (paid + 0.005 >= total ? 'paid' : 'part_paid'),
      validation_status: txt(b.validation_status), validated_by: b.validated_by || null, validated_by_name: names[b.validated_by] || null, validated_at: b.validated_at || null,
      price_flag_ever: Object.keys(kinds).some(function (k) { return PRICE_KINDS[k] === 1; }),
      kinds: Object.keys(kinds), flags: flags
    });
  });
  rows.sort(function (a, b) { return (b.last_paid || b.bill_date || '').localeCompare(a.last_paid || a.bill_date || ''); });
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------------------
// 2. "Out of normal" findings. Each: { area, severity: high|medium|low, kind, title, detail, who, ref, date, amount, id }
// ---------------------------------------------------------------------------------------------------------------------------
var SEV_RANK = { high: 0, medium: 1, low: 2 };
function finding(area, severity, kind, title, detail, who, ref, date, amount, id) {
  return { area: area, severity: severity, kind: kind, title: title, detail: detail, who: who || '', ref: ref || '', date: date || '', amount: amount == null ? null : round2(amount), id: id || null };
}

// amount far from the same party's usual (median of their OTHER documents; needs 4+ others to say "usual")
function amountOutliers(docs, area, word, limits) {
  var L = limits || { high: 3, veryHigh: 6, low: 0.2, highSev: 'medium', veryHighSev: 'high' };
  var out = [];
  var by = groupBy(docs, function (d) { return d.party_key; });
  Object.keys(by).forEach(function (k) {
    var list = by[k].filter(function (d) { return num(d.total) > 0; });
    if (list.length < 5) { return; }
    list.forEach(function (d) {
      var others = list.filter(function (o) { return o !== d; }).map(function (o) { return num(o.total); });
      var med = median(others); if (!med) { return; }
      var ratio = num(d.total) / med;
      if (ratio >= L.high) {
        out.push(finding(area, ratio >= L.veryHigh ? L.veryHighSev : L.highSev, 'amount_high', word + ' ' + ratio.toFixed(1) + '× this ' + (area === 'bill' ? 'vendor' : 'customer') + '\'s usual',
          money(d.total) + ' vs a usual ' + money(med) + ' (median of ' + others.length + ' others).', d.party, d.ref, d.date, d.total, d.id));
      } else if (ratio <= L.low) {
        out.push(finding(area, 'low', 'amount_low', word + ' far below this ' + (area === 'bill' ? 'vendor' : 'customer') + '\'s usual',
          money(d.total) + ' vs a usual ' + money(med) + ' (median of ' + others.length + ' others).', d.party, d.ref, d.date, d.total, d.id));
      }
    });
  });
  return out;
}

// same party, same amount to the cent, close dates → possible double entry
function duplicateAmounts(docs, area, word, withinDays, dismissedPairs) {
  var out = [];
  var by = groupBy(docs.filter(function (d) { return num(d.total) > 0; }), function (d) { return d.party_key + '|' + round2(d.total).toFixed(2); });
  Object.keys(by).forEach(function (k) {
    var list = by[k].slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); });
    for (var i = 1; i < list.length; i++) {
      var a = list[i - 1]; var b = list[i];
      var gap = daysBetween(a.date, b.date);
      if (gap == null || gap > withinDays) { continue; }
      if (dismissedPairs && (dismissedPairs[a.id + '|' + b.id] || dismissedPairs[b.id + '|' + a.id])) { continue; }
      if (a.ref && b.ref && a.ref === b.ref && area === 'bill') { continue; } // the import duplicate check owns exact-number duplicates
      out.push(finding(area, 'medium', 'same_amount', 'Two ' + word.toLowerCase() + 's, same amount, ' + gap + ' day' + (gap === 1 ? '' : 's') + ' apart',
        money(b.total) + ' on ' + (a.ref || '(no #)') + ' (' + a.date + ') and ' + (b.ref || '(no #)') + ' (' + b.date + '). Double entry, or two real shipments?', b.party, b.ref, b.date, b.total, b.id));
    }
  });
  return out;
}

// bank details printed on invoices (terms / notes): account + routing numbers. Only the LAST 4 digits ever leave this function.
export function bankNumbersIn(text) {
  var s = txt(text).replace(/\s+/g, ' ');
  var acct = []; var rout = [];
  var reA = /ACCOUNT\s*#?\s*:?\s*([0-9]{6,17})/gi; var m;
  while ((m = reA.exec(s))) { acct.push(m[1]); }
  var reR = /ROUTING\s*(?:NUMBER|#)?\s*:?\s*(?:is\s*)?([0-9]{9})/gi;
  while ((m = reR.exec(s))) { rout.push(m[1]); }
  var reR2 = /routing number\s+([0-9]{9})/gi;
  while ((m = reR2.exec(s))) { rout.push(m[1]); }
  function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
  return { accounts: uniq(acct), routings: uniq(rout) }; // one invoice counts once per number
}
function last4(n) { return '…' + String(n).slice(-4); }

export function invoiceFindings(input) {
  var I = input || {};
  var custName = {}; (I.customers || []).forEach(function (c) { custName[c.id] = txt(c.company_name || c.contact_name) || '(no name)'; });
  var inv = (I.invoices || []).filter(function (v) { return !v.record_status || v.record_status === 'active'; });
  var docs = inv.map(function (v) {
    return { id: v.id, party_key: v.accounting_customer_id || ('n:' + nameKey(custName[v.accounting_customer_id])), party: custName[v.accounting_customer_id] || '(no customer)',
      ref: txt(v.invoice_number), date: dayOf(v.invoice_date), total: num(v.total_amount), raw: v };
  });
  var out = [];
  out = out.concat(amountOutliers(docs, 'invoice', 'Invoice'));
  out = out.concat(duplicateAmounts(docs, 'invoice', 'Invoice', 10, null));

  docs.forEach(function (d) {
    var v = d.raw;
    if (num(v.total_amount) <= 0) { out.push(finding('invoice', 'medium', 'zero_total', 'Invoice with a zero or negative total', 'Total ' + money(v.total_amount) + '.', d.party, d.ref, d.date, v.total_amount, d.id)); }
    if (num(v.amount_paid) > num(v.total_amount) + 1) { out.push(finding('invoice', 'medium', 'overpaid', 'Invoice paid more than its total', 'Paid ' + money(v.amount_paid) + ' on a ' + money(v.total_amount) + ' invoice (' + money(num(v.amount_paid) - num(v.total_amount)) + ' over). Credit or mistake?', d.party, d.ref, d.date, v.total_amount, d.id)); }
  });

  // release number missing where this customer almost always has one
  var byC = groupBy(docs, function (d) { return d.party_key; });
  Object.keys(byC).forEach(function (k) {
    var list = byC[k]; if (list.length < 5) { return; }
    var withRel = list.filter(function (d) { return !!txt(d.raw.release_number); }).length;
    if (withRel / list.length < 0.8 || withRel === list.length) { return; }
    list.forEach(function (d) {
      if (txt(d.raw.release_number) || d.raw.is_historical === true) { return; }
      out.push(finding('invoice', 'low', 'no_release', 'No release # (this customer\'s invoices usually have one)', withRel + ' of ' + list.length + ' invoices for this customer carry a release #.', d.party, d.ref, d.date, d.total, d.id));
    });
  });

  // lines: total vs sum of lines; qty × price vs line total; unit price far from this customer's usual for the same product
  var items = groupBy(I.items, function (x) { return x.invoice_id; });
  var docBy = {}; docs.forEach(function (d) { docBy[d.id] = d; });
  var priceHist = {}; // customer|product → [{ price, doc }]
  docs.forEach(function (d) {
    var lines = items[d.id] || []; if (!lines.length) { return; }
    var sum = round2(lines.reduce(function (s, l) { return s + num(l.line_total); }, 0));
    if (Math.abs(sum - round2(d.total)) > 1) { out.push(finding('invoice', 'medium', 'lines_vs_total', 'Invoice total does not equal its lines', 'Lines add to ' + money(sum) + ', the invoice says ' + money(d.total) + '.', d.party, d.ref, d.date, d.total, d.id)); }
    lines.forEach(function (l) {
      var q = num(l.quantity); var p = num(l.unit_price); var lt = num(l.line_total);
      if (q && p && Math.abs(round2(q * p) - round2(lt)) > 1) { out.push(finding('invoice', 'low', 'qty_x_price', 'A line where quantity × price ≠ line total', txt(l.description).substring(0, 80) + ': ' + q + ' × ' + money(p) + ' = ' + money(q * p) + ' but the line says ' + money(lt) + '.', d.party, d.ref, d.date, d.total, d.id)); }
      var pk = productKey(l.description || l.wave_product_name);
      if (!pk || p <= 0) { return; }
      var hk = d.party_key + '|' + pk;
      (priceHist[hk] = priceHist[hk] || []).push({ price: p, doc: d, desc: txt(l.description || l.wave_product_name) });
    });
  });
  Object.keys(priceHist).forEach(function (hk) {
    var list = priceHist[hk]; if (list.length < 4) { return; }
    list.forEach(function (e) {
      var others = list.filter(function (o) { return o !== e; }).map(function (o) { return o.price; });
      var med = median(others); if (!med) { return; }
      var dev = (e.price - med) / med;
      if (Math.abs(dev) < 0.35) { return; }
      var sev = Math.abs(dev) >= 0.6 ? (dev < 0 ? 'high' : 'medium') : 'low'; // selling CHEAP to a customer is the costly surprise
      out.push(finding('invoice', sev, dev < 0 ? 'price_low' : 'price_high', 'Unit price ' + pct(Math.abs(dev)) + (dev < 0 ? ' BELOW' : ' above') + ' this customer\'s usual',
        e.desc.substring(0, 60) + ': ' + money(e.price) + ' vs a usual ' + money(med) + ' (median of ' + others.length + ' other lines).', e.doc.party, e.doc.ref, e.doc.date, e.doc.total, e.doc.id));
    });
  });

  // bank details on the invoice that differ from the ones on most invoices (payment-diversion check). Last 4 digits only.
  var acctCount = {}; var routCount = {}; var seen = [];
  inv.forEach(function (v) {
    var bn = bankNumbersIn(txt(v.terms) + ' ' + txt(v.notes));
    if (!bn.accounts.length && !bn.routings.length) { return; }
    seen.push({ v: v, bn: bn });
    bn.accounts.forEach(function (a) { acctCount[a] = (acctCount[a] || 0) + 1; });
    bn.routings.forEach(function (r) { routCount[r] = (routCount[r] || 0) + 1; });
  });
  if (seen.length >= 5) {
    // a number printed on 3+ invoices is a known company account (old accounts from earlier years included);
    // one printed on only 1–2 invoices is the odd one out — a typo, or someone's account that is not the company's
    var topA = Object.keys(acctCount).sort(function (a, b) { return acctCount[b] - acctCount[a]; })[0];
    seen.forEach(function (s) {
      var d = docBy[s.v.id]; if (!d) { return; }
      var oddA = s.bn.accounts.filter(function (a) { return acctCount[a] < 3; });
      var oddR = s.bn.routings.filter(function (r) { return routCount[r] < 3; });
      if (!oddA.length && !oddR.length) { return; }
      out.push(finding('invoice', 'high', 'bank_details', 'Invoice prints bank details seen almost nowhere else',
        (oddA.length ? 'Account ' + oddA.map(last4).join(', ') + ' is on ' + oddA.map(function (a) { return acctCount[a]; }).join('/') + ' invoice(s) only (usual ' + last4(topA) + ', on ' + acctCount[topA] + '). ' : '') +
        (oddR.length ? 'Routing ' + oddR.map(last4).join(', ') + ' is on ' + oddR.map(function (r) { return routCount[r]; }).join('/') + ' invoice(s) only. ' : '') + 'Make sure the customer paid into a company account.',
        d.party, d.ref, d.date, d.total, d.id));
    });
  }
  return out;
}

// Egypt invoices (invoices table): amount vs the customer's usual, over-collected, duplicates — by customer name
export function egyptInvoiceFindings(rows) {
  var docs = (rows || []).map(function (v) {
    var nm = txt(v.customer_name_en || v.customer_name) || '(no customer)';
    return { id: v.id, party_key: v.customer_id || ('n:' + nameKey(nm)), party: nm + ' (Egypt)', ref: txt(v.order_number), date: dayOf(v.invoice_date), total: num(v.total_amount), raw: v };
  });
  // Egypt invoices swing far more (rolls vs containers): only the extreme ones, as low / medium
  var out = amountOutliers(docs, 'egypt_invoice', 'Egypt invoice', { high: 6, veryHigh: 15, low: 0.08, highSev: 'low', veryHighSev: 'medium' }).concat(duplicateAmounts(docs, 'egypt_invoice', 'Egypt invoice', 7, null));
  docs.forEach(function (d) {
    var paid = Math.max(num(d.raw.total_collected), num(d.raw.amount_paid));
    if (d.total > 0 && paid > d.total * 1.01 + 1) { out.push(finding('egypt_invoice', 'low', 'overpaid', 'Egypt invoice collected more than its total', 'Collected ' + paid.toLocaleString('en-US') + ' on ' + d.total.toLocaleString('en-US') + '.', d.party, d.ref, d.date, d.total, d.id)); }
  });
  return out;
}

export function billFindings(input) {
  var I = input || {};
  var bills = (I.bills || []).filter(function (b) { return !b.record_status || b.record_status === 'active'; });
  var payBy = groupBy((I.payments || []).filter(function (p) { return p.voided !== true; }), function (p) { return p.bill_id; });
  var dismissed = {}; (I.events || []).forEach(function (e) { if (e.kind === 'dup_dismissed' && e.details && e.details.other_id) { dismissed[e.bill_id + '|' + e.details.other_id] = 1; } });
  var docs = bills.map(function (b) { return { id: b.id, party_key: nameKey(b.vendor_name), party: txt(b.vendor_name) || '(no vendor)', ref: txt(b.bill_number), date: dayOf(b.bill_date), total: num(b.total_amount), raw: b }; });
  var out = amountOutliers(docs, 'bill', 'Bill').concat(duplicateAmounts(docs, 'bill', 'Bill', 30, dismissed));
  var firstByVendor = {}; docs.slice().sort(function (a, b) { return (a.date || '').localeCompare(b.date || ''); }).forEach(function (d) { if (!firstByVendor[d.party_key]) { firstByVendor[d.party_key] = d; } });
  var countByVendor = {}; docs.forEach(function (d) { countByVendor[d.party_key] = (countByVendor[d.party_key] || 0) + 1; });
  docs.forEach(function (d) {
    var pays = payBy[d.id] || [];
    var paid = round2(pays.reduce(function (s, p) { return s + num(p.amount); }, 0));
    if (paid > round2(d.total) + 1) { out.push(finding('bill', 'high', 'overpaid', 'Bill paid MORE than its total', 'Paid ' + money(paid) + ' on a ' + money(d.total) + ' bill (' + money(paid - d.total) + ' over, ' + pays.length + ' payment' + (pays.length === 1 ? '' : 's') + ').', d.party, d.ref, d.date, d.total, d.id)); }
    if (paid > 0 && d.raw.validation_status !== 'validated') { out.push(finding('bill', 'high', 'paid_unvalidated', 'Bill paid but never validated', 'Paid ' + money(paid) + '; validation: ' + (txt(d.raw.validation_status) || 'none') + '.', d.party, d.ref, d.date, d.total, d.id)); }
    if (paid >= 10000 && countByVendor[d.party_key] === 1) { out.push(finding('bill', 'medium', 'new_vendor_big', 'First and only bill from this vendor, paid ' + money(paid), 'A new vendor with one large payment is worth a look (who set it up, is the bank account right).', d.party, d.ref, d.date, d.total, d.id)); }
    pays.forEach(function (p) {
      var early = daysBetween(p.paid_date, d.date);
      if (early != null && early > 45) { out.push(finding('bill', 'low', 'paid_before_bill', 'Paid ' + early + ' days BEFORE the bill date', 'Payment ' + money(p.amount) + ' on ' + dayOf(p.paid_date) + ', bill dated ' + d.date + '. Prepayment, or wrong date?', d.party, d.ref, d.date, d.total, d.id)); }
    });
  });
  return out;
}

// the whole watch list, most serious first
export function watchFindings(input) {
  var I = input || {};
  var all = [].concat(billFindings(I), invoiceFindings(I), egyptInvoiceFindings(I.egyptInvoices));
  all.sort(function (a, b) { return (SEV_RANK[a.severity] - SEV_RANK[b.severity]) || (b.date || '').localeCompare(a.date || ''); });
  return all;
}
