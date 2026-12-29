// Who paid the extra? — the reads and the one insert (Max, 24 Dec 2026). Rules: ./bill-extra.js. Table: public.bill_extra_answers
// (sql/v55-83-AJH-bill-extra-answers.sql), add-only. Until that SQL is run, ready is false and nothing is asked or required.
import { fetchAllPagesStrict } from './paged-fetch';
import { US_WAVE_BUSINESS_ID } from './business-of';
import { splitReleases } from './warehouse-shipping';
import { billExtra, canHaveExtra, centsText, currentAnswer, estimateFor, extraProblem, namesEstimate, toCents } from './bill-extra';
import { invoicePricesForBills } from './shipping-bill-check';
import { bothPartsEstimates, orderExpectations } from './order-shipping-costs-server';

var FIELDS = 'id,bill_id,bill_cents,estimate_cents,estimate_source,extra_cents,answer,charged_cents,invoice_id,invoice_number,note,answered_by,answered_by_name,answered_at';
var TRANSPORT_WORDS = /\b(truck\w*|dray\w*|freight|deliver\w*|haul\w*|chassis|storage|detention|demurrage|dry[ -]?run|split|waiting|overweight|fuel|toll\w*|surcharge|accessorial|pre[ -]?pull|layover|shipping|transport\w*|extra|additional)\b/i;
export function extrasTableMissing(error) {
  return !!error && (['42P01', 'PGRST205'].indexOf(error.code) >= 0 || /bill_extra_answers.*(does not exist|schema cache)|Could not find the table/i.test(String(error.message || '')));
}

// → { ready, byBill: { billId: [rows] }, error }. ready false + no error = the table is not there yet. An error is never read as "not answered".
export async function readAnswers(db, billId) {
  var probe = await db.from('bill_extra_answers').select('id').limit(1);
  if (probe.error) { return extrasTableMissing(probe.error) ? { ready: false, byBill: {} } : { ready: false, byBill: {}, error: 'The answers on extra charges could not be read.' }; }
  try {
    var rows = await fetchAllPagesStrict(function (from, to) {
      var q = db.from('bill_extra_answers').select(FIELDS);
      if (billId) { q = q.eq('bill_id', billId); }
      return q.order('answered_at', { ascending: false }).order('id').range(from, to);
    });
    var by = {}; rows.forEach(function (r) { (by[r.bill_id] = by[r.bill_id] || []).push(r); });
    return { ready: true, byBill: by };
  } catch (e) { return { ready: false, byBill: {}, error: 'The answers on extra charges could not be read.' }; }
}

// A check saved before this build kept the warehouse quote only, while the yellow box measures from the price on the customer's invoice.
// That price is looked up here and set beside the bill (invoice_estimate), so both say the same. Nothing is stored. When it cannot be
// read those bills are marked estimate_unread and nothing is asked about them: an answer is kept for good, so it is never given on a
// figure that may be wrong. → '' or the words to show.
export async function addInvoiceEstimates(db, bills) {
  var orders = await addOrderEstimates(db, bills); var prices = await addInvoicePrices(db, bills); var both = await addBothParts(db, bills);
  return [orders, prices, both].filter(Boolean).join(' ');
}

// v55.83-AMH — a validated bill is measured from what its order expects, worked out by the order page's own rules: the order then never asks for
// an answer the bill has no question for. order_releases = the orders the bill belongs to, also when they were found by its container. Nothing is
// stored. A bill that is not validated is checked again each time it is opened, so it keeps the estimate of that check.
export async function addOrderEstimates(db, bills) {
  var checked = (bills || []).filter(function (b) { return canHaveExtra(b) && b.validation_status === 'validated'; });
  if (!checked.length) { return ''; }
  try {
    var source = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
    if (source.error) { throw new Error('The Warehouse copy could not be read.'); }
    var found = await orderExpectations(db, (source.data && source.data.value) || 'nextrade-staging', checked.map(function (b) { return b.id; }));
    checked.forEach(function (b) {
      var x = found.get(String(b.id)); if (!x) { return; }
      b.order_releases = x.releases; if (x.estimate) { b.order_estimate = x.estimate; } if (x.fullCents) { b.full_cents = x.fullCents; }
    });
    return '';
  } catch (e) {
    checked.forEach(function (b) { b.estimate_unread = true; });
    return 'The orders of the shipping and trucking bills could not be read, so their extras are not shown.';
  }
}

// One bill for the shipping and the trucking of an order is measured from both together. Only bills that look too high now are looked at.
// When the orders cannot be read, nothing is asked about them (as below).
async function addBothParts(db, bills) {
  var high = (bills || []).filter(function (b) { return billExtra(b) && !b.order_estimate && !estimateFor(b).both; });
  if (!high.length) { return ''; }
  try {
    var source = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
    if (source.error) { throw new Error('The Warehouse copy could not be read.'); }
    var found = await bothPartsEstimates(db, (source.data && source.data.value) || 'nextrade-staging', high.map(function (b) { return { bill: { id: b.id, bill_type: b.bill_type, vendor_name: b.vendor_name, total_amount: b.total_amount }, releases: releasesOf(b) }; }));
    high.forEach(function (b) { if (found.has(b.id)) { b.both_estimate = found.get(b.id); } });
    return '';
  } catch (e) {
    high.forEach(function (b) { b.estimate_unread = true; });
    return 'The orders of the shipping and trucking bills could not be read, so their extras are not shown.';
  }
}

async function addInvoicePrices(db, bills) {
  var older = (bills || []).filter(function (b) { return canHaveExtra(b) && !b.order_estimate && !b.full_cents && !b.estimate_unread && !namesEstimate(b); });
  var one = older.map(function (b) { var r = releasesOf(b); return { bill: b, key: r.length === 1 && r[0] ? r[0].key : '' }; }).filter(function (x) { return !!x.key; });
  if (!one.length) { return ''; }
  try {
    var prices = await invoicePricesForBills(db, one.map(function (x) { return { id: x.bill.id, bill_type: x.bill.bill_type, releaseKey: x.key }; }));
    one.forEach(function (x) { if (prices.has(x.bill.id)) { x.bill.invoice_estimate = { source: 'invoice', cents: prices.get(x.bill.id) }; } });
    return '';
  } catch (e) {
    one.forEach(function (x) { x.bill.estimate_unread = true; });
    return 'The invoice prices of older shipping and trucking bills could not be read, so their extras are not shown.';
  }
}

// Each bill above its estimate gets .extra { billCents, estimateCents, source, extraCents, answer }.
export function markExtras(bills, read) {
  (bills || []).forEach(function (b) {
    var x = billExtra(b); if (!x) { return; }
    x.answer = read && read.ready ? currentAnswer(x, read.byBill[b.id]) : null;
    b.extra = x;
  });
  return bills;
}

async function openInvoices(db, build) {
  return fetchAllPagesStrict(function (from, to) {
    return build(db.from('accounting_invoices').select('id,invoice_number,release_number,invoice_date,created_at,record_status,wave_business_id')
      .eq('wave_business_id', US_WAVE_BUSINESS_ID).eq('record_status', 'active')).order('id').range(from, to);
  });
}

// The release(s) of a bill: the orders found for it (addOrderEstimates), the ones its shipping check matched, else the release number typed on it.
export function releasesOf(bill) {
  if (bill && bill.order_releases && bill.order_releases.length) { return bill.order_releases; }
  var kept = bill && bill.price_check && bill.price_check.shipment_releases;
  return Array.isArray(kept) && kept.length ? kept : splitReleases(bill && bill.release_number);
}

// The customer and the invoices of the bill's release(s) (the Warehouse copy already holds that link), and which invoice lines are about
// transport. Invoices before the person's history window are left out and counted; line amounts only for people who may see invoice amounts.
export async function releaseInvoices(db, releases, opts) {
  var o = opts || {}; var keys = (releases || []).map(function (r) { return r && r.key; }).filter(Boolean);
  if (!keys.length) { return { customers: [], invoices: [], hidden: 0 }; }
  var src = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle();
  if (src.error) { throw new Error('The Warehouse copy could not be read.'); }
  var orders = await db.from('pl_warehouse_shipping').select('release_key,customer_name,invoice_matches').eq('source', (src.data && src.data.value) || 'nextrade-staging')
    .eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).in('release_key', keys);
  if (orders.error) { throw new Error('The Warehouse orders could not be read.'); }
  function uniq(list) { return list.filter(function (x, k) { return x && list.indexOf(x) === k; }); }
  var customers = uniq((orders.data || []).map(function (r) { return String(r.customer_name || '').trim(); }));
  var ids = uniq((orders.data || []).reduce(function (all, r) { return all.concat((r.invoice_matches || []).map(function (m) { return m && m.id; })); }, []));
  var found = ids.length ? await openInvoices(db, function (q) { return q.in('id', ids); }) : [];
  var seen = found.filter(function (i) { return !(o.floor && String(i.invoice_date || i.created_at || '').slice(0, 10) < o.floor); });
  if (!seen.length) { return { customers: customers, invoices: [], hidden: found.length }; }
  var items = await db.from('accounting_invoice_items').select('invoice_id,description,line_total').in('invoice_id', seen.map(function (i) { return i.id; }));
  if (items.error) { throw new Error('The invoice lines could not be read.'); }
  return { customers: customers, hidden: found.length - seen.length, invoices: seen.map(function (i) {
    return { id: i.id, number: String(i.invoice_number || ''), date: String(i.invoice_date || '').slice(0, 10) || null,
      lines: (items.data || []).filter(function (l) { return l.invoice_id === i.id && TRANSPORT_WORDS.test(String(l.description || '')); })
        .map(function (l) { return { description: String(l.description || '').slice(0, 120), amount: o.amounts ? Number(l.line_total) || 0 : null }; }) };
  }).sort(function (a, b) { return a.number.localeCompare(b.number); }) };
}

// The invoice a person named, by its full number or by the digits alone ("1234" for "AMERICA 1234"). Exactly one, or a plain reason.
export async function findInvoice(db, typed) {
  var want = String(typed || '').trim().replace(/\s+/g, ' ');
  if (!/^[0-9A-Za-z][0-9A-Za-z #./_-]{0,39}$/.test(want)) { return { error: 'Type the invoice number as it is on the invoice.' }; }
  var digits = (want.match(/(\d+)\s*$/) || [])[1];
  var rows = await openInvoices(db, function (q) { return q.ilike('invoice_number', '%' + (digits || want).replace(/[%_]/g, '') + '%'); });
  var norm = function (s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); };
  var hits = rows.filter(function (r) { return norm(r.invoice_number) === norm(want); });
  if (!hits.length && digits && norm(want) === digits) { hits = rows.filter(function (r) { return (String(r.invoice_number || '').match(/(\d+)\s*$/) || [])[1] === digits; }); }
  if (hits.length > 1) { return { error: 'More than one invoice has the number ' + want + '. Type the full number.' }; }
  if (!hits.length) { return { error: 'Invoice ' + want + ' is not in the Hub. If it is not made yet, answer "KTC paid it" for now and change the answer when the invoice is made.' }; }
  return { id: hits[0].id, number: String(hits[0].invoice_number || want) };
}

// What still stops an answer that comes with a validation (nothing is written here). seenCents = the extra the person had on the screen.
// → { none: true } nothing to save | { stop: { error, status } } | { given }
export async function checkAnswer(db, bill, input, seenCents) {
  var extra = billExtra(bill); if (!extra) { return { none: true }; }
  var read = await readAnswers(db, bill.id);
  if (read.error) { return { stop: { error: read.error + ' Nothing was validated. Try again.', status: 503 } }; }
  var given = input && typeof input === 'object' && input.answer ? input : null;
  if (!read.ready || (!given && currentAnswer(extra, read.byBill[bill.id]))) { return { none: true }; }
  if (given && Number(seenCents) !== extra.extraCents) { return { stop: { error: 'The extra on this bill is now ' + centsText(extra.extraCents) + '. Nothing was validated. Check who paid it, then press “Mark validated” again.', status: 409 } }; }
  var problem = extraProblem(given, extra); if (problem) { return { stop: { error: problem, status: 409 } }; }
  if (given.answer === 'customer') { var inv = await findInvoice(db, given.invoice_number); if (inv.error) { return { stop: { error: inv.error, status: 400 } }; } }
  return { given: given };
}

// Checks what was entered against the bill as it is NOW and adds one row. bill = a fresh vendor_bills row (with the check just run).
// → { ok, row, same } or { error, status }
export async function saveAnswer(db, bill, input, person) {
  var extra = billExtra(bill); var i = input || {};
  var problem = extraProblem(i, extra); if (problem) { return { error: problem, status: 400 }; }
  var read = await readAnswers(db, bill.id);
  if (!read.ready) { return { error: read.error || 'Answers on extra charges cannot be saved yet: the database step was not run.', status: 503 }; }
  var inv = null;
  if (i.answer === 'customer') { inv = await findInvoice(db, i.invoice_number); if (inv.error) { return { error: inv.error, status: 400 }; } }
  var row = { bill_id: bill.id, bill_cents: extra.billCents, estimate_cents: extra.estimateCents, estimate_source: extra.source, extra_cents: extra.extraCents,
    answer: i.answer, charged_cents: inv ? toCents(i.amount) : 0, invoice_id: inv ? inv.id : null, invoice_number: inv ? inv.number : null,
    note: String(i.note).trim(), answered_by: person.id, answered_by_name: person.name || null };
  var last = currentAnswer(extra, read.byBill[bill.id]);
  // the same click twice, or the same answer sent again with the validation: nothing is added
  if (last && ['answer', 'invoice_id', 'note'].every(function (k) { return (last[k] || null) === (row[k] || null); }) && Number(last.charged_cents) === row.charged_cents) { return { ok: true, row: last, same: true }; }
  var ins = await db.from('bill_extra_answers').insert(row).select(FIELDS).maybeSingle();
  if (ins.error || !ins.data) { return { error: 'The answer was not saved. Nothing was changed. Try again.', status: 503 }; }
  return { ok: true, row: ins.data, same: false, before: last };
}
