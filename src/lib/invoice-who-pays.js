// Shipping is answered only by the live customer_does_* switches. Historical false was a default, not an answer.
export var WHO_PAYS_SINCE = '2026-11-16'; // Max 14 Dec: the invoice maker updates the invoices from 16 Nov on
export var WHO_PAYS_PARTS = [['trucking', 'Trucking'], ['freight', 'Shipping (ocean freight)']];
export var PAYER_WORDS = { ktc: 'KTC pays', customer: 'Customer pays' };

export var PAYER_FIELDS = 'customer_does_trucking,customer_does_freight,customer_does_trucking_answered,customer_does_freight_answered,trucking_cost_estimate,freight_cost_estimate';

// Strict USD amounts, with optional thousands separators. A blank is not a zero.
export function whoPaysMoney(v) {
  if (v == null || (typeof v === 'string' && !v.trim())) return null;
  if (typeof v !== 'string' && typeof v !== 'number') return NaN;
  var s = String(v).trim();
  if (!/^\$?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(s)) return NaN;
  var n = Number(s.replace(/[$,]/g, ''));
  return n <= 10000000 ? n : NaN;
}
export function payerOf(row, part) {
  var field = 'customer_does_' + part;
  if (row && row[field] === true) return 'customer';
  return row && row[field] === false && row[field + '_answered'] === true ? 'ktc' : null;
}
export function payerFields(row) {
  var out = {};
  WHO_PAYS_PARTS.forEach(function (pair) {
    var part = pair[0]; var field = 'customer_does_' + part;
    var who = payerOf(row, part);
    out[field] = who === 'customer';
    out[field + '_answered'] = !!who;
    out[part + '_cost_estimate'] = who === 'ktc' && row[part + '_cost_estimate'] != null ? row[part + '_cost_estimate'] : null;
  });
  return out;
}
export function priceOf(row, part) {
  var r = row || {};
  return whoPaysMoney(r[part + '_cost_estimate']);
}
// What is missing, in plain words, for one invoice's saved terms row (null / undefined = no row at all). [] = clear.
export function whoPaysGaps(row) {
  var out = [];
  if (!row || !row.shipping_terms) { out.push('shipping terms'); }
  WHO_PAYS_PARTS.forEach(function (pp) {
    var part = pp[0]; var word = part === 'trucking' ? 'trucking' : 'shipping';
    var payer = payerOf(row, part);
    if (!payer) { out.push('who pays the ' + word); return; }
    if (payer === 'ktc') { var pr = priceOf(row, part); if (pr === null || isNaN(pr)) { out.push('the ' + word + ' price KTC pays'); } }
  });
  if (!out.length && row.shipping_terms !== 'EXW' && !(Number(ktcShippingCostText(row)) > 0)) out.push('a positive combined KTC shipping estimate');
  return out;
}
export function whoPaysUnclear(row) { return whoPaysGaps(row).length > 0; }
// only what one bill needs: a trucking bill → the terms + the trucking answer; a shipping (freight) bill → the terms + the shipping answer
export function whoPaysPartGaps(row, part) {
  var word = part === 'trucking' ? ' trucking' : ' shipping';
  return whoPaysGaps(row).filter(function (g) { return g === 'shipping terms' || g.indexOf('combined') >= 0 || g.indexOf(word) >= 0; });
}
// one line for notes and lists: "Trucking: KTC pays $1,250.00 · Shipping: customer pays"
export function whoPaysLine(row) {
  return WHO_PAYS_PARTS.map(function (pp) {
    var part = pp[0]; var payer = payerOf(row, part); var label = part === 'trucking' ? 'Trucking' : 'Shipping';
    if (!payer) { return label + ': not answered'; }
    if (payer === 'customer') { return label + ': customer pays'; }
    var pr = priceOf(row, part);
    return label + ': KTC pays' + (pr === null || isNaN(pr) ? ' (no price)' : ' $' + pr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  }).join(' · ');
}
// ── Work Feed (Max 14 Dec: "put it on [the invoice maker's] feed to update those invoices from Nov 16") — one item per unclear KTC invoice.
// invoices: accounting_invoices rows (already the KTC ones since 16 Nov, active) · termsById: { id: pl_invoice_terms row } ·
// names: { accounting_customer_id: name } · floor: the person's history window ('YYYY-MM-DD' or null). The key prefix is the task key
// in work-feed-tasks.js (INVOICE_WHO_PAYS_TASK).
export var WHO_PAYS_STEPS = ['Press “Open the invoice →”. The invoice opens in the invoice editor at the shipping box.',
  'Under “Who pays?”, pick KTC pays or Customer pays for the trucking and for the shipping. When KTC pays, type the price KTC expects to pay.',
  'Press Save. The invoice leaves this list.'];
export function invoiceWhoPaysItems(invoices, termsById, names, floor) {
  var t = termsById || {}; var n = names || {};
  return (invoices || []).filter(function (inv) {
    if (!inv || !inv.id) { return false; }
    var day = String(inv.invoice_date || inv.created_at || '').slice(0, 10);
    return !(floor && day && day < floor);
  }).map(function (inv) {
    var row = t[inv.id] || null; var gaps = whoPaysGaps(row);
    if (!gaps.length) { return null; }
    var num = inv.invoice_number ? String(inv.invoice_number) : '(no number)';
    var cust = n[inv.accounting_customer_id] || '';
    var approved = String(inv.approval_status || '').toLowerCase() === 'approved';
    var title = 'Invoice ' + num + (inv.release_number ? ' · release ' + inv.release_number : '') + (cust ? ' · ' + cust : '');
    var steps = approved ? ['This invoice is approved. Someone with “Invoice: Edit” opens it with “Open the invoice →”, or it is reopened first (needs “Invoice: Approve”).'].concat(WHO_PAYS_STEPS.slice(1)) : WHO_PAYS_STEPS;
    var day = String(inv.invoice_date || inv.created_at || '').slice(0, 10);
    return { key: 'invoice_who_pays:' + inv.id, title: title, issue: title + ': still needs ' + gaps.join(', ') + '.' + (approved ? ' It is approved, so it must be reopened or opened by someone with Invoice: Edit.' : ''),
      detail: row ? whoPaysLine(row) : 'Nothing saved about shipping yet.', chip: day ? 'dated ' + day : null, steps: steps, todo: steps[0], stuck: false,
      target: { kind: 'acct', sub: 'invoices' }, fix: { kind: 'invoice', id: inv.id, focus: 'shipping' } };
  }).filter(Boolean);
}

// Incomplete preload drafts may omit an answer. Confirmation and the invoice editor require both.
export function checkWhoPays(input, incomplete) {
  var row = input || {}; var total = 0; var any = false; var value = payerFields(row);
  for (var k = 0; k < WHO_PAYS_PARTS.length; k++) {
    var part = WHO_PAYS_PARTS[k][0]; var label = WHO_PAYS_PARTS[k][1];
    var key = 'customer_does_' + part;
    if ((row[key] != null && typeof row[key] !== 'boolean') ||
        (row[key + '_answered'] != null && typeof row[key + '_answered'] !== 'boolean')) {
      return { ok: false, error: 'Check who pays for ' + label.toLowerCase() + '.' };
    }
    var payer = payerOf(row, part);
    if (!payer && !incomplete) return { ok: false, error: 'Choose who pays for ' + label.toLowerCase() + '.' };
    var price = priceOf(row, part);
    if (Number.isNaN(price)) return { ok: false, error: label + ' must be a nonnegative price with up to two decimal places.' };
    if (payer !== 'ktc' && price !== null) return { ok: false, error: 'Enter an estimate only for costs KTC pays.' };
    if (payer === 'ktc') {
      if (!incomplete && price === null) return { ok: false, error: 'Enter the estimated ' + label.toLowerCase() + ' cost for KTC.' };
      value[part + '_cost_estimate'] = price;
      if (price !== null) { total += Math.round(price * 100); any = true; }
    }
  }
  if (total > 1000000000) return { ok: false, error: 'Check the combined shipping cost.' };
  return { ok: true, value: value, ktcTotal: any ? total / 100 : null };
}
export function ktcShippingCostText(row) {
  var checked = checkWhoPays(row, true);
  return checked.ok && checked.ktcTotal !== null ? String(checked.ktcTotal) : '';
}
// Only call after breakdownIsComplete. Match ShippingPartsBox and never
// reduce an existing markup basis to the estimate when actuals are known.
export function actualShippingCost(entered, rows) {
  var cents = (rows || []).reduce(function (sum, row) {
    if (!['trucking', 'freight', 'other'].includes(row.part)) return sum;
    return sum + Math.round((Number(row.amount) || 0) * 100);
  }, 0);
  return Math.max(Number(entered) || 0, cents / 100);
}
// The answers against the shipping terms (checked = checkWhoPays result, ok). CNF = KTC pays the shipping: KTC must pay something above
// $0 (the same rule as the shipping cost today) → { block }. EXW = the customer arranges transport: KTC paying a part is allowed but asked
// about → { warn }. null = nothing to say.
export var CNF_NEEDS_KTC = 'CNF means KTC pays the shipping. Pick "KTC pays" for the shipping (or the trucking) and type a price above $0, or pick EXW.';
export function whoPaysTermsProblem(terms, checked) {
  if (!checked || !checked.ok) { return null; }
  if (terms === 'CNF_INCLUDED' || terms === 'CNF_SEPARATE') { return checked.ktcTotal > 0 ? null : { block: CNF_NEEDS_KTC }; }
  if (terms === 'EXW') {
    var ktcParts = WHO_PAYS_PARTS.filter(function (pp) { return payerOf(checked.value, pp[0]) === 'ktc'; }).map(function (pp) { return pp[0] === 'trucking' ? 'trucking' : 'shipping'; });
    return ktcParts.length ? { warn: 'EXW usually means the customer arranges the transport, but this invoice says KTC pays the ' + ktcParts.join(' and the ') + '. Check that this is right.' } : null;
  }
  return null;
}
