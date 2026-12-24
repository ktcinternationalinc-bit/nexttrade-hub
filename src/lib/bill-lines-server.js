// v55.83-RQ — server side of bill lines, the commission split and the price check (rules in ./bill-lines.js).
import { shapeLine, splitBill, priceCheck, commissionRuleFor } from './bill-lines';
import { checkShippingBill, isShippingBill } from './shipping-bill-check';
import { isInboundRateRule, checkInboundTruckingBill, inboundCheckScope, typeDiffersFlag, checkMonthlyFreightBill } from './inbound-bill-check'; // inbound trucking: the warehouse check (Max 20 Dec)

export async function loadCommissionRules(db) {
  try { var r = await db.from('bill_commission_rules').select('*'); return r.error ? [] : (r.data || []).filter(function (x) { return x.active !== false; }); } catch (e) { return []; }
}
export async function loadPriceRules(db) {
  try { var r = await db.from('bill_price_rules').select('*'); return r.error ? [] : (r.data || []).filter(function (x) { return x.active !== false; }); } catch (e) { return []; }
}
export async function loadLines(db, billId) {
  var r = await db.from('vendor_bill_lines').select('*').eq('bill_id', billId).order('line_no', { ascending: true });
  if (r.error) { return { error: r.error }; }
  return { lines: r.data || [] };
}

// replace a bill's lines (a validated bill's lines are frozen — the DB trigger refuses too)
export async function saveBillLines(db, bill, rawLines, source, userId) {
  if (bill.validation_status === 'validated') { return { error: 'This bill is validated — reopen its validation to change its lines.', status: 409 }; }
  // v55.83-ZY — Other services / Operational bills are services: their lines are charges, NEVER a product (goods)
  var zyService = bill.bill_type === 'other_services' || bill.shipment_direction === 'operational';
  var defKind = (bill.bill_type === 'trucking' || bill.bill_type === 'shipping' || bill.bill_type === 'bonded_brokerage' || zyService) ? 'charge' : 'item';
  var shaped = (rawLines || []).slice(0, 60).map(function (l, i) {
    var x = shapeLine(Object.assign({}, l, { line_no: i + 1, line_kind: l.line_kind || (/commission/i.test(String(l.description || '')) ? 'commission' : defKind) }), i);
    x.line_no = i + 1; if (zyService && x.line_kind === 'item') { x.line_kind = 'charge'; } return x;
  }).filter(function (l) { return l.description || l.amount != null; });
  var crs = await loadCommissionRules(db);
  var cr = commissionRuleFor(crs, bill.vendor_name);
  var sp = splitBill(shaped, cr);
  var del = await db.from('vendor_bill_lines').delete().eq('bill_id', bill.id);
  if (del.error) { return { error: del.error.message, status: /vendor_bill_lines/.test(del.error.message) ? 400 : 500, sql_missing: /does not exist|relation/.test(del.error.message) }; }
  if (sp.lines.length) {
    var now = new Date().toISOString();
    var rows = sp.lines.map(function (l) { return Object.assign({}, l, { bill_id: bill.id, source: source === 'read_from_bill' ? 'read_from_bill' : 'manual', created_by: userId || null, updated_at: now }); });
    var ins = await db.from('vendor_bill_lines').insert(rows);
    if (ins.error) { return { error: ins.error.message, status: 500 }; }
  }
  return { ok: true, lines: sp.lines, commission_rule: cr };
}

// the Hub's first look: compare the lines with the price rules; the result is stored on the bill.
// A NEW result clears an earlier written resolution (it resolved something else) unless the bill is already validated.
// what a flag IS (not how it is worded) — a re-worded check must not wipe a person's written resolution (review #14)
function flagSig(flags) {
  return (flags || []).map(function (f) { return [f.code, f.line_no || 0, f.rule_id || '', Math.round((Number(f.expected) || 0) * 100000), Math.round((Number(f.actual) || 0) * 100000)].join(':'); }).sort().join('|');
}

export async function runPriceCheck(db, billId, pre, opts) {
  var o = opts || {};
  var b = await db.from('vendor_bills').select('*').eq('id', billId).maybeSingle();
  if (b.error || !b.data) { return { error: (b.error && b.error.message) || 'Bill not found.' }; }
  if (o.shippingIssue && (b.data.record_status !== 'active' || b.data.validation_status === 'validated')) return { error: 'Only an active bill with open validation can be flagged for shipping review.' };
  var L = await loadLines(db, billId);
  if (L.error) { return { error: L.error.message, sql_missing: true }; }
  var rules = pre && pre.rules ? pre.rules : await loadPriceRules(db); var crs = pre && pre.crs ? pre.crs : await loadCommissionRules(db);
  var cr = commissionRuleFor(crs, b.data.vendor_name);
  // an inbound-load rate (Price rules words INBOUND + BONDED / NOT BONDED) is compared with the whole bill by the inbound check below,
  // never line by line: it is left out here (no such rule = nothing changes)
  var pc = priceCheck(b.data, L.lines, rules.filter(function (r) { return !isInboundRateRule(r); }), cr);
  const reviewBill = { ...b.data, ...(o.shippingFields || {}) };
  let shipment = { flags: [], releases: [] };
  try {
    shipment = await checkShippingBill(db, reviewBill, L.lines);
  } catch (error) {
    if (o.requireShipping) return { error: 'Shipping costs and the Warehouse order could not be checked. Try again before validating.' };
    shipment.flags = [{ code: 'shipment_check_unavailable', text: 'The Warehouse order and shipping estimate could not be checked. Run the shipping check again.', blocking: true }];
  }
  // Inbound trucking bills (Max 20 Dec): load found and received, bonded, usual amount, billed twice — inbound-bill-check.js.
  // Add-only: an outbound bill never reaches this (isShippingBill above is outbound / unset only; this is inbound only).
  // QA 20 Dec: also a bill of a vendor whose usual inbound-load amounts are under Price rules, before its type and direction are picked
  // ('assumed'); that vendor's bill marked another type → an issue ('type_differs'); the NexPac monthly freight bill → its lines are
  // looked up on the other trucking bills ('monthly'). Anything else: no change.
  var inbound = null; var monthly = null;
  var inScope = inboundCheckScope(reviewBill, rules);
  if (inScope === 'inbound' || inScope === 'assumed') {
    var asInbound = inScope === 'assumed' ? { ...reviewBill, bill_type: 'trucking', shipment_direction: 'inbound' } : reviewBill;
    try {
      inbound = await checkInboundTruckingBill(db, asInbound, L.lines, rules, o.env || process.env, pre && pre.inboundCache);
    } catch (eIn) {
      if (o.requireShipping) return { error: 'The warehouse receipts could not be read, so this inbound trucking bill could not be checked. Try again before validating.' };
      inbound = { unavailable: true, flags: [{ code: 'shipment_inbound_check_unavailable', text: 'The warehouse receipts could not be read, so the load, the bond and the amount of this inbound bill were not checked. Run the check again.', blocking: true }], notes: [], loads: [], comparisons: [], references: [] };
    }
    if (inScope === 'assumed') {
      inbound.assumed = true;
      inbound.notes = [{ code: 'INBOUND_ASSUMED', text: 'Type and direction are not picked yet. Checked as an inbound truck, because Price rules have the usual inbound-load amounts for ' + (reviewBill.vendor_name || 'this vendor') + '.' }].concat(inbound.notes || []);
    }
    // QA 20 Dec — one cause, one issue: line price issues that add up to exactly the difference from the usual amount already say it
    var amtFlag = (inbound.flags || []).filter(function (f) { return f.code === 'shipment_inbound_amount_differs'; })[0];
    if (amtFlag) {
      var lineCents = pc.flags.filter(function (f) { return (f.code === 'PRICE_HIGH' || f.code === 'PRICE_LOW') && f.line_no != null; }).reduce(function (a, f) { return a + Math.round((Number(f.impact) || 0) * 100); }, 0);
      if (lineCents !== 0 && lineCents === Math.round((Number(amtFlag.actual) - Number(amtFlag.expected)) * 100)) {
        inbound.flags = inbound.flags.filter(function (f) { return f !== amtFlag; });
        inbound.notes = (inbound.notes || []).concat([{ code: 'INBOUND_AMOUNT_BY_LINES', text: 'The difference from the usual amount is the line price issue above.' }]);
      }
    }
    shipment.flags = shipment.flags.concat(inbound.flags);
  } else if (inScope === 'type_differs') {
    shipment.flags.push(typeDiffersFlag(reviewBill));
  } else if (inScope === 'monthly') {
    try { monthly = await checkMonthlyFreightBill(db, reviewBill, L.lines); } catch (eMo) { monthly = { monthly: true, flags: [], notes: [{ code: 'INBOUND_MONTHLY_UNAVAILABLE', text: 'The freight lines could not be compared with the trucking bills (billed twice). Run the check again.' }] }; }
    if (monthly) { shipment.flags = shipment.flags.concat(monthly.flags || []); }
  }
  const manualIssue = o.shippingIssue || b.data.price_check?.shipping_issue || null;
  if (manualIssue) shipment.flags.push({ code: 'shipment_manual', rule_id: manualIssue, text: manualIssue });
  pc.flags = pc.flags.concat(shipment.flags);
  if (pc.flags.length) pc.status = 'flagged';
  var stored = { status: pc.status, flags: pc.flags, notes: pc.notes, checked: pc.checked, lines: pc.lines, commission_rule: cr ? { vendor: cr.vendor_match, rate: Number(cr.rate) } : null };
  if (isShippingBill(reviewBill)) {
    stored.shipment_releases = shipment.releases;
    stored.shipment_match = shipment.match;
    stored.shipment_comparisons = shipment.comparisons;
    stored.shipment_orders = shipment.orders;
    if (shipment.estimate) stored.shipment_estimate = shipment.estimate; // AJH: what "Who paid the extra?" measures from
  }
  if (inbound) {
    stored.inbound = { build: inbound.build || null, references: inbound.references || [], load: inbound.load || null, loads: inbound.loads || [], bonded_on_bill: inbound.bonded_on_bill == null ? null : inbound.bonded_on_bill,
      comparisons: inbound.comparisons || [], notes: inbound.notes || [], checked: inbound.checked || 0, unavailable: inbound.unavailable === true,
      vendor_bills: inbound.vendor_bills || [], not_set_up: inbound.not_set_up === true, assumed: inbound.assumed === true };
  }
  if (monthly) { stored.inbound_monthly = { build: monthly.build || null, notes: monthly.notes || [], hits: monthly.hits || 0 }; pc.notes = pc.notes.concat(monthly.notes || []); }
  if (manualIssue) stored.shipping_issue = manualIssue;
  if (b.data.validation_status === 'validated' || o.readOnly) { return { ok: true, check: stored, lines: pc.split_lines, commission_rule: cr, bill: b.data, unsaved: true }; }
  // review #9 — the stored split follows the current commission rule (rate changed, vendor added / turned off): rewrite changed lines
  var fixed = 0;
  for (var k = 0; k < pc.split_lines.length; k++) {
    var nl = pc.split_lines[k]; var ol = L.lines.filter(function (x) { return x.line_no === nl.line_no; })[0];
    if (!ol || !ol.id) { continue; }
    var diff = ol.line_kind !== nl.line_kind || Number(ol.cost_amount == null ? NaN : ol.cost_amount) !== Number(nl.cost_amount == null ? NaN : nl.cost_amount) ||
      Number(ol.commission_amount == null ? NaN : ol.commission_amount) !== Number(nl.commission_amount == null ? NaN : nl.commission_amount);
    if (diff && !(ol.cost_amount == null && nl.cost_amount == null && ol.commission_amount == null && nl.commission_amount == null && ol.line_kind === nl.line_kind)) {
      var lu = await db.from('vendor_bill_lines').update({ line_kind: nl.line_kind, cost_amount: nl.cost_amount, commission_amount: nl.commission_amount, commission_rate: nl.commission_rate, updated_at: new Date().toISOString() }).eq('id', ol.id);
      if (!lu.error) { fixed++; }
    }
  }
  // code review 20 Dec: the inbound check reads for a few seconds — a bill validated meanwhile is left as it is
  var nowB = await db.from('vendor_bills').select('validation_status').eq('id', billId).maybeSingle();
  if (nowB && nowB.data && nowB.data.validation_status === 'validated') { return { ok: true, check: stored, lines: pc.split_lines, commission_rule: cr, bill: b.data, unsaved: true }; }
  var patch = { price_check_status: pc.status, price_check: stored, price_check_at: new Date().toISOString() };
  var hadNote = String(b.data.price_resolved_note || '').trim().length > 0;
  var sameFlags = flagSig(b.data.price_check && b.data.price_check.flags) === flagSig(pc.flags);
  var cleared = false;
  if (!sameFlags && hadNote) { patch.price_resolved_by = null; patch.price_resolved_at = null; patch.price_resolved_note = null; cleared = true; }
  var up = await db.from('vendor_bills').update(patch).eq('id', billId);
  if (up.error) { return { error: up.error.message, sql_missing: /price_check/.test(up.error.message), check: stored }; }
  if (cleared) { // review #14 — never silently: the old resolution answered different problems
    try { await db.from('hub_audit_log').insert({ actor_id: o.actorId || null, action: 'bill_price_resolution_cleared', entity: 'vendor_bill', entity_id: String(billId),
      details: { reason: 'the price check found different problems', old_note: b.data.price_resolved_note, old_flags: ((b.data.price_check && b.data.price_check.flags) || []).map(function (f) { return f.text; }), new_flags: pc.flags.map(function (f) { return f.text; }) } }); } catch (eA) { /* fail-soft */ }
  }
  return { ok: true, check: stored, lines: pc.split_lines, commission_rule: cr, bill: b.data, lines_rewritten: fixed, resolution_cleared: cleared };
}

// after the price / commission rules change: re-check the bills that still matter — active, not validated, not fully paid —
// newest first, within a time budget so saving a rule never times out (review #8); the rest are checked when opened
export async function recheckOpenBills(db, opts) {
  var o = opts || {}; var started = Date.now(); var budget = o.budgetMs || 35000;
  var r = await db.from('vendor_bills').select('id, validation_status, record_status, total_amount, bill_date').neq('validation_status', 'validated').eq('record_status', 'active');
  var rows = ((r && r.data) || []);
  var ids = rows.map(function (x) { return x.id; });
  var paid = {};
  for (var c = 0; c < ids.length; c += 200) {
    var pr = await db.from('vendor_bill_payments').select('bill_id, amount, voided').in('bill_id', ids.slice(c, c + 200));
    ((pr && pr.data) || []).forEach(function (p) { if (p.voided !== true) { paid[p.bill_id] = (paid[p.bill_id] || 0) + (Number(p.amount) || 0); } });
  }
  var todo = rows.filter(function (x) { return (Number(x.total_amount) || 0) - (paid[x.id] || 0) > 0.005; })
    .sort(function (a, b) { return String(b.bill_date || '').localeCompare(String(a.bill_date || '')); });
  var n = 0; var pre = { rules: await loadPriceRules(db), crs: await loadCommissionRules(db), inboundCache: {} };
  for (var i = 0; i < todo.length; i++) {
    if (Date.now() - started > budget) { break; }
    var x = await runPriceCheck(db, todo[i].id, pre, { actorId: o.actorId }); if (x && x.ok) { n++; }
  }
  return { checked: n, remaining: Math.max(0, todo.length - n) };
}
