// v55.83-AEN — Warehouse check: Cambridge Obsoletes bills are looked for in the warehouse's OBSOLETE system (Max, 7 Dec 2026).
//
// Max: "This is still not getting picked up. The Cambridge obsolete ... It's not getting picked up in the warehouse check or anywhere
// else." · "with the Cambridge bill, for the obsoletes, you have to look in the obsolete system. That's where it's scanned in. It's
// outside of the regular stocks with the pounds and stuff. It's in the other system."
//
// The warehouse's receipts feed (?refs=) carries, since build 2026.12.07-obsolete-feed, an add-only "obsolete" block: the Obsolete IMS
// scan-ins (yards and rolls) whose Reference No / NEXPAC Bill equals one of the refs. An older feed has no block: then nothing here
// changes the regular check (fail soft) and the bill says the OBSOLETE system was not checked.
//
// Rules:
//  • a bill is an OBSOLETE bill when one of its product lines says "Obsolete" (strong); a bill with yard lines only (e.g. "(YDS)") is
//    looked up there too (weak) — but a weak bill is only shown from the obsolete system when it is FOUND there;
//  • this applies only to a bill the regular check could not place (no confirmed receipt, no receipt with its reference) — a bill whose
//    goods are in the regular scan-ins (e.g. Texas Obsoletes in Houston) keeps the regular comparison;
//  • it is found by the bill's CGT reference (and each long number inside it, e.g. "CGT REFERENCE# 110511 & 110525") and the NexPac
//    bill number; the obsolete scan-in has no Extensiv transaction number, so that cannot be used;
//  • yards billed vs yards scanned, no tolerance (Max 27 Nov: yards are always the same as yards). Equal = ✓ found in the OBSOLETE
//    system; any difference, or not found, needs a person's decision with a note;
//  • obsolete receipts are stored apart from the regular ones (their own source "<source>:obsolete"), so nothing that reads the
//    regular receipts (inbound auto-link, profitability, shipment details) ever sees them.
// Pure, no database, no network. Client-safe. SWC-safe: var + string concatenation only.
import { normRef, billUnit, isNexpac, r3, canonical, YD_PER_M } from './weight-check';

export var OBSOLETE_BUILD = 'v55.83-AEN';
export function obsoleteSource(source) { return String(source || 'nextrade') + ':obsolete'; }
export function isObsoleteSource(source) { return /:obsolete$/.test(String(source || '')); }

function isItem(line) { return !line.line_kind || line.line_kind === 'item'; }
export function isObsoleteLine(line) { return !!line && isItem(line) && /obsolet/i.test(String(line.description || '')); }
export function isYardLine(line) { return !!line && isItem(line) && (billUnit(line.unit).kind === 'length' || /\(\s*yds?\s*\)/i.test(String(line.description || ''))); }
// 'strong' (a line says Obsolete) · 'weak' (yard lines only) · null (not looked up in the obsolete system)
export function obsoleteBillKind(lines) {
  var ls = lines || [];
  if (ls.some(isObsoleteLine)) { return 'strong'; }
  if (ls.some(isYardLine)) { return 'weak'; }
  return null;
}
// what is looked for in the obsolete system: the whole reference, every long number inside it, and the NexPac bill number
export function obsoleteRefs(bill) {
  var out = []; var seen = {};
  function add(basis, raw) { var n = normRef(raw); if (!n || seen[n]) { return; } seen[n] = true; out.push({ basis: basis, raw: String(raw).trim(), norm: n }); }
  var ref = bill && bill.other_reference ? String(bill.other_reference) : '';
  if (ref) {
    add('cgt_reference', ref);
    (ref.match(/\d{5,}/g) || []).forEach(function (t) { add('cgt_reference', t); });
  }
  if (bill && isNexpac(bill.vendor_name) && bill.bill_number) { add('nexpac_bill', bill.bill_number); }
  return out;
}
var BASIS_WORDS = { cgt_reference: 'CGT reference', nexpac_bill: 'NexPac bill' };

// ---------------------------------------------------------------- the feed's obsolete block → stored receipts
var REC_FIELDS = ['id', 'reference_number', 'nexpac_bill', 'receipt_date', 'created_at', 'updated_at', 'pallet_count', 'pallets_sent', 'yards_total', 'rolls_total', 'weight_total',
  'scanned_out_pallets', 'missing_pallets', 'extensiv_transaction'];
var BOND_FIELDS = ['cgt_reference', 'inbound_control_number', 'entry_id', 'bill_of_lading_number', 'container_trailer_number', 'bond_status'];
var PALLET_FIELDS = ['id', 'stock_pallet_id', 'storage_unit', 'yard_sum', 'yard_unit', 'no_of_rolls', 'weight_sum', 'weight_unit', 'lot_number', 'is_scan_out', 'is_missing', 'is_revert',
  'release_number', 'sr_no', 'material_number', 'material_name', 'color_name', 'grain_name', 'created_at', 'updated_at'];
function pick(o, fields) { var out = {}; if (!o || typeof o !== 'object') { return out; } fields.forEach(function (f) { if (Object.prototype.hasOwnProperty.call(o, f)) { var v = o[f]; out[f] = (v !== null && typeof v === 'object') ? null : v; } }); return out; }
function idStr(v) { return v === null || v === undefined ? '' : String(v).trim(); }
// → { present: false } (an older warehouse feed) or { present: true, ok, complete, error, receipts: [stored receipt data] }
export function normaliseObsoleteBlock(block, source) {
  if (!block || typeof block !== 'object' || Array.isArray(block)) { return { present: false, ok: false, complete: false, receipts: [] }; }
  if (block.ok === false || !Array.isArray(block.receipts) || !Array.isArray(block.pallets)) { return { present: true, ok: false, complete: false, error: String(block.error || 'the obsolete answer was not in the expected shape').substring(0, 200), receipts: [] }; }
  var src = obsoleteSource(source);
  var palletsBy = {}; block.pallets.forEach(function (p) { var x = pick(p, PALLET_FIELDS); var k = idStr(x.stock_pallet_id); (palletsBy[k] = palletsBy[k] || []).push(x); });
  var cut = {}; (Array.isArray(block.truncated_ids) ? block.truncated_ids : []).forEach(function (i) { cut[idStr(i)] = true; });
  var out = [];
  block.receipts.forEach(function (r0) {
    var r = pick(r0, REC_FIELDS); var wid = idStr(r.id); if (!wid) { return; }
    var pallets = (palletsBy[wid] || []).sort(function (a, b) { return Number(a.id) - Number(b.id); });
    var pc = Number(r.pallet_count);
    var rec = Object.assign({}, r, { id: 'obs-' + wid, warehouse_receipt_id: wid, system: 'obsolete', source: src, state: 'present',
      supplier: r0 && r0.supplier && typeof r0.supplier === 'object' ? { id: idStr(r0.supplier.id) || null, name: r0.supplier.name ? String(r0.supplier.name).substring(0, 160) : null } : null,
      warehouse: r0 && r0.warehouse && typeof r0.warehouse === 'object' ? { id: idStr(r0.warehouse.id) || null, name: r0.warehouse.name ? String(r0.warehouse.name).substring(0, 160) : null } : null,
      bond: r0 && r0.bond && typeof r0.bond === 'object' ? pick(r0.bond, BOND_FIELDS) : null,
      pallets: pallets, read_complete: !cut[wid] && isFinite(pc) && pc === pallets.length });
    rec.refs = obsoleteReceiptRefs(rec);
    out.push(rec);
  });
  return { present: true, ok: true, complete: block.truncated !== true && out.every(function (x) { return x.read_complete; }), receipts: out };
}
export function obsoleteReceiptRefs(r) {
  var vals = [r.reference_number, r.nexpac_bill, r.bond && r.bond.cgt_reference, r.bond && r.bond.inbound_control_number];
  var out = []; vals.forEach(function (v) { var n = normRef(v); if (n && out.indexOf(n) < 0) { out.push(n); } }); return out;
}

// ---------------------------------------------------------------- figures of one obsolete receipt
function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
function fmt(n) { return n == null ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
function money(n) { return n == null ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function palletYd(p) {
  var y = num(p.yard_sum); if (y == null) { return null; }
  var u = String(p.yard_unit || '').toUpperCase().trim();
  if (!u || /^(YD|YDS|YARD|YARDS)$/.test(u)) { return y; }
  if (/^(M|MTR|METER|METERS|METRE|METRES)$/.test(u)) { return y * YD_PER_M; }
  return null;
}
export function obsoleteFigures(r) {
  var ps = (r && r.pallets) || [];
  var yd = 0; var ydOk = true; var rolls = 0; var lb = 0; var lbAny = false;
  ps.forEach(function (p) {
    var y = palletYd(p); if (y == null) { ydOk = false; } else { yd += y; }
    rolls += num(p.no_of_rolls) || 0;
    var w = num(p.weight_sum); if (w != null && w > 0 && /^(LB|LBS|)$/.test(String(p.weight_unit || '').toUpperCase().trim())) { lb += w; lbAny = true; }
  });
  return { pallets: ps.length, yd: ydOk ? r3(yd) : null, rolls: rolls, lb: lbAny ? r3(lb) : null, scanned_out: ps.filter(function (p) { return Number(p.is_scan_out) === 1; }).length, missing: ps.filter(function (p) { return Number(p.is_missing) === 1; }).length };
}
export function obsoleteSummary(r) {
  var f = obsoleteFigures(r);
  return 'Obsolete system receipt ' + (r.reference_number || r.warehouse_receipt_id || r.id) + ' · ' + f.pallets + ' pallet' + (f.pallets === 1 ? '' : 's') + ' · ' + fmt(f.yd) + ' yd · ' + fmt(f.rolls) + ' roll' + (f.rolls === 1 ? '' : 's') +
    (f.missing ? ' · ' + f.missing + ' marked missing' : '');
}

// the commission on a commission bill (information): "Commission 12.5%" = 12.5% of the obsolete lines' amount?
export function commissionBasis(lines, compared) {
  var c = (lines || []).filter(function (l) { return l.line_kind === 'commission' || /commission/i.test(String(l.description || '')); })[0];
  if (!c) { return null; }
  var m = String(c.description || '').match(/(\d+(?:\.\d+)?)\s*%/);
  var pct = m ? Number(m[1]) : null;
  var amt = num(c.amount); if (amt == null && num(c.qty) != null && num(c.unit_price) != null) { amt = r3(num(c.qty) * num(c.unit_price)); }
  var base = 0; var baseOk = true; (compared || []).forEach(function (l) { var a = num(l.amount); if (a == null && num(l.qty) != null && num(l.unit_price) != null) { a = num(l.qty) * num(l.unit_price); } if (a == null) { baseOk = false; } else { base += a; } });
  base = baseOk ? Math.round(base * 100) / 100 : null;
  var expected = pct != null && base != null ? Math.round(base * pct) / 100 : null;
  return { description: c.description || null, pct: pct, amount: amt, basis_amount: base, expected: expected, consistent: expected != null && amt != null ? Math.abs(expected - amt) < 0.02 : null };
}

// ---------------------------------------------------------------- the comparison
// o = { bill, lines, kind: 'strong'|'weak', refs: obsoleteRefs(bill), receipts: [stored obsolete receipt data], searches: { norm: { found, at } } }
// → { item } (shown instead of the regular "no receipt" line) · { note } (strong bill, obsolete system not checked) · {} (nothing)
export function compareObsolete(o) {
  var b = o.bill || {}; var refs = o.refs || []; var searches = o.searches || {};
  var searched = refs.length > 0 && refs.some(function (r) { return !!searches[r.norm]; });
  // a stored receipt counts only while the latest search for that reference still finds it (a removed scan-in is not evidence)
  var hits = {}; var keys = [];
  refs.forEach(function (r) {
    var s = searches[r.norm]; if (!s || !(Number(s.found) > 0)) { return; }
    var rs = (o.receipts || []).filter(function (x) { return x && x.state !== 'removed' && (x.refs || []).indexOf(r.norm) >= 0; });
    hits[r.norm] = rs.map(function (x) { return x.source + ':' + x.id; });
    rs.forEach(function (x) { var k = x.source + ':' + x.id; if (keys.indexOf(k) < 0) { keys.push(k); } });
  });
  keys.sort();
  var recs = keys.map(function (k) { return (o.receipts || []).filter(function (x) { return x.source + ':' + x.id === k; })[0]; });
  if (!keys.length && (!searched || o.kind !== 'strong')) {
    return o.kind === 'strong' && !searched ? { note: 'The OBSOLETE system was not checked yet: the warehouse feed does not send its obsolete scan-ins (or Recheck warehouse has not run since it does).' } : {};
  }
  var compared = (o.lines || []).filter(o.kind === 'strong' ? isObsoleteLine : isYardLine);
  var key = 'b:' + b.id + '|obsolete';
  var refWords = refs.map(function (r) { return (BASIS_WORDS[r.basis] || r.basis) + ' ' + r.raw; }).join(', ');
  var units = compared.map(function (l) { return { l: l, u: billUnit(l.unit) }; });
  var billedYd = 0; var unitProblem = [];
  units.forEach(function (x) { var q = num(x.l.qty); if (x.u.kind !== 'length') { unitProblem.push('line ' + x.l.line_no + ' (' + (x.l.description || '') + '): ' + (x.u.kind === 'unknown' ? x.u.reason : 'billed by weight, the obsolete system counts yards')); } else if (q == null) { unitProblem.push('line ' + x.l.line_no + ': no readable quantity'); } else { billedYd += q * x.u.toYd; } });
  billedYd = r3(billedYd);
  var tot = { pallets: 0, yd: 0, ydOk: true, rolls: 0, lb: null, out: 0, missing: 0 };
  var rows = [];
  recs.forEach(function (r) {
    var f = obsoleteFigures(r); tot.pallets += f.pallets; if (f.yd == null) { tot.ydOk = false; } else { tot.yd += f.yd; } tot.rolls += f.rolls; if (f.lb != null) { tot.lb = r3((tot.lb || 0) + f.lb); } tot.out += f.scanned_out; tot.missing += f.missing;
    (r.pallets || []).forEach(function (p) { var y = palletYd(p); rows.push({ id: Number(p.id), receipt_key: r.source + ':' + r.id, skew: p.material_number || null, pallet: p.storage_unit || null, lb: num(p.weight_sum), yd: y == null ? null : r3(y), rolls: num(p.no_of_rolls), pl_kg: null, scanned_out: Number(p.is_scan_out) === 1, sold_by: 'length', missing: Number(p.is_missing) === 1, product: [p.material_name, p.color_name, p.grain_name].filter(Boolean).join(' · ') || null }); });
  });
  var receivedYd = keys.length && tot.ydOk ? r3(tot.yd) : null;
  var reasons = []; var outcome; var words;
  var ambiguous = Object.keys(hits).filter(function (n) { return hits[n].length > 1; });
  var incomplete = recs.filter(function (r) { return r.read_complete === false; });
  var summaries = recs.map(obsoleteSummary);
  if (!keys.length) {
    outcome = 'product_missing'; words = 'Not found in the OBSOLETE system';
    reasons.push('not found in the OBSOLETE system (Obsolete IMS → Scan in) — no obsolete scan-in carries this bill’s reference (' + refWords + '), and no regular receipt either — needs a note');
  } else if (ambiguous.length) {
    outcome = 'cannot_compare'; words = 'Found in the OBSOLETE system — more than one scan-in carries the same reference';
    reasons.push('reference ' + ambiguous.join(', ') + ' is on ' + hits[ambiguous[0]].length + ' obsolete scan-ins — a person must check which one this bill is for');
  } else if (incomplete.length) {
    outcome = 'cannot_compare'; words = 'Found in the OBSOLETE system — the answer was incomplete';
    reasons.push('the warehouse answer for obsolete receipt ' + incomplete.map(function (r) { return r.reference_number || r.id; }).join(', ') + ' was incomplete — Recheck warehouse');
  } else if (!compared.length || unitProblem.length || receivedYd == null) {
    outcome = 'cannot_compare'; words = 'Found in the OBSOLETE system — cannot compare the yards';
    if (!compared.length) { reasons.push('the bill has no obsolete / yard line to compare'); }
    if (unitProblem.length) { reasons.push(unitProblem.join('; ')); }
    if (receivedYd == null && keys.length) { reasons.push('a pallet of the obsolete scan-in has no readable yards'); }
  } else if (Math.abs(receivedYd - billedYd) < 1e-9) {
    outcome = 'equal'; words = 'Found in the OBSOLETE system — yards equal';
    reasons.push('found in the OBSOLETE system: ' + summaries.join(' + '));
  } else {
    outcome = 'discrepancy'; words = 'Found in the OBSOLETE system — yards differ';
    var d0 = r3(receivedYd - billedYd);
    if (d0 < 0) { reasons.push('billed MORE than was scanned into the OBSOLETE system (' + fmt(Math.abs(d0)) + ' yd) — never allowed, no tolerance'); }
    reasons.push('yards differ: billed ' + fmt(billedYd) + ' yd, scanned ' + fmt(receivedYd) + ' yd in the OBSOLETE system (' + (d0 > 0 ? '+' : '') + fmt(d0) + ' yd) — needs a note');
  }
  var compares = ['equal', 'discrepancy'].indexOf(outcome) >= 0;
  var diff = compares ? r3(receivedYd - billedYd) : null;
  var pct = diff != null && billedYd ? Math.round(diff / billedYd * 10000) / 100 : null;
  var ydRes = compares ? (Math.abs(diff) < 1e-9 ? 'equal' : 'discrepancy') : (receivedYd != null && compared.length ? 'not_checked' : 'not_recorded');
  var checks = {
    weight: { unit: 'lb', billed: null, received: tot.lb, diff: null, pct: null, result: 'not_recorded', note: 'not on the bill (billed in yards)', over: false, tol: null },
    yards: { unit: 'yd', billed: compared.length ? billedYd : null, received: receivedYd, diff: diff, pct: pct, result: ydRes, note: keys.length ? null : 'not found in the OBSOLETE system', over: diff != null && diff < -1e-9, tol: null }
  };
  var label = compared.map(function (l) { return l.description; }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(' + ') || 'Obsolete goods';
  var bill_lines = compared.map(function (l) { var u = billUnit(l.unit); return { bill_id: b.id, bill_number: b.bill_number || null, line_no: l.line_no, line_id: l.id || null, description: l.description, qty: num(l.qty), unit: l.unit || null, conversion: u.label || u.reason || null }; });
  var receipts = recs.map(function (r) { var f = obsoleteFigures(r); return { key: r.source + ':' + r.id, id: r.id, warehouse_receipt_id: r.warehouse_receipt_id || null, reference_number: r.reference_number || null, nexpac_bill: r.nexpac_bill || null,
    receipt_date: r.receipt_date || null, warehouse: r.warehouse ? r.warehouse.name : null, supplier: r.supplier ? r.supplier.name : null, pallets: f.pallets, yd: f.yd, rolls: f.rolls, lb: f.lb, missing: f.missing, scanned_out: f.scanned_out, summary: obsoleteSummary(r) }; });
  var inputs = {
    item_key: key, system: 'obsolete', kind: o.kind,
    refs: refs.map(function (r) { return [r.basis, r.norm, searches[r.norm] ? Number(searches[r.norm].found) : null]; }),
    receipts: recs.map(function (r) { return [r.source + ':' + r.id, r.read_complete === false ? 'incomplete' : 'complete']; }),
    logs: rows.map(function (s) { return [s.id, s.receipt_key, s.yd, s.rolls]; }).sort(function (x, y) { var a = canonical(x); var c = canonical(y); return a < c ? -1 : (a > c ? 1 : 0); }),
    bill_lines: compared.map(function (l) { return [b.id, String(l.description || '').toLowerCase().replace(/\s+/g, ' ').trim(), num(l.qty), String(l.unit || '').toUpperCase().trim()]; }),
    basis: 'yd'
  };
  var item = {
    item_key: key, kind: 'product', group_key: key, bill_ids: [b.id], receipt_keys: keys, product_label: label + ' · OBSOLETE system', product_key: 'obsolete',
    outcome: outcome, reasons: reasons, provisional: false, bill_lines: bill_lines, scan_rows: rows, inputs: inputs,
    figures: { basis: 'yd', unit: 'yd', billed: compared.length ? billedYd : null, received: receivedYd, diff: diff, pct: pct, billed_lb: null, billed_yd: compared.length ? billedYd : null,
      received_lb: tot.lb, received_yd: receivedYd, received_rolls: keys.length ? tot.rolls : null, declared_pl_kg: null, conversion: units.map(function (x) { return x.u.label || x.u.reason; }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(', '),
      scans: rows.length, scanned_out: tot.out, checks: checks },
    obsolete: { system: 'obsolete', found: keys.length > 0, kind: o.kind, outcome_words: words, refs_looked: refs.map(function (r) { return { basis: r.basis, basis_words: BASIS_WORDS[r.basis] || r.basis, ref: r.raw, found: searches[r.norm] ? Number(searches[r.norm].found) : null, at: searches[r.norm] ? searches[r.norm].at || null : null }; }),
      receipts: receipts, totals: keys.length ? { pallets: tot.pallets, yd: receivedYd, rolls: tot.rolls, lb: tot.lb, missing: tot.missing } : null,
      commission: commissionBasis(o.lines, compared), extensiv_note: 'the obsolete scan-in has no Extensiv transaction number, so it cannot be matched on it' }
  };
  return { item: item };
}

// one plain line for the card: "✓ Found in the OBSOLETE system — Obsolete system receipt 80218023 · 8 pallets · 2,069 yd · 8 rolls"
export function obsoleteCardLine(ob, figures) {
  if (!ob) { return null; }
  var f = figures || {};
  var recs = (ob.receipts || []).map(function (r) { return r.summary; }).join(' + ');
  var looked = (ob.refs_looked || []).map(function (r) { return r.basis_words + ' ' + r.ref; }).join(', ');
  var head = !ob.found ? 'Not found in the OBSOLETE system — looked for ' + looked + '. Needs a note.'
    : (f.diff != null && Math.abs(f.diff) < 1e-9 ? '✓ Found in the OBSOLETE system — ' + recs
      : (f.diff != null ? 'Found in the OBSOLETE system, but the yards differ: billed ' + fmt(f.billed) + ' yd, scanned ' + fmt(f.received) + ' yd (' + (f.diff > 0 ? '+' : '') + fmt(f.diff) + ' yd) — ' + recs + '. Needs a note.'
        : 'Found in the OBSOLETE system — ' + recs + ' — ' + (ob.outcome_words || 'cannot compare')));
  var c = ob.commission;
  var comm = c && c.pct != null && c.amount != null ? 'Commission ' + c.pct + '% = $' + money(c.amount) + (c.basis_amount != null ? ' on $' + money(c.basis_amount) + ' billed' + (f.billed != null ? ' for ' + fmt(f.billed) + ' yd' : '') : '') + (c.consistent === false ? ' — does NOT equal ' + c.pct + '% of the billed lines ($' + money(c.expected) + ')' : '') : null;
  return { ok: !!ob.found && f.diff != null && Math.abs(f.diff) < 1e-9, text: head, commission: comm };
}
