// Ask the Hub — the pallets of the NT warehouse (Max 30 Dec 2026: "go into the NT warehouse and do investigations like this"). The Hub's
// own server reads the warehouse's receipts feed that Profitability → In & out already reads (stock-in-out-server.js): every receipt,
// every pallet, whether and on which release it left. READ ONLY, nothing is stored. One read of the whole warehouse is kept in memory
// for ten minutes, and every answer says when it was read. The same counting rules as In & out: products sold by the yard are counted in
// yards, the others in pounds; a pallet is gone when its one order has a shipped date and a shipped status, or it was written off (IH).
// SWC-safe: var + string concatenation.
import { readAllReceipts } from './stock-in-out-server';
import { logFacts } from './stock-in-out';
import { productLine, regionOfWarehouse } from './stock-by-product';
import { receiptsFeedConfig } from './weight-check-feed-server';
import { splitReleases } from './warehouse-shipping';
import { relKey } from './profitability';
import { matchNames } from './ask-usa-names';
import { USA } from './ask-usa-tools';

var KEEP_MS = 10 * 60 * 1000; var kept = null; // { key, at, promise, done }
export function forgetReceipts() { kept = null; }
function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function r1(n) { return Math.round(n * 10) / 10; }
function day(s) { var t = String(s || '').substring(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ''; }
function clean(s, max) { return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 120); }

// → { receipts, lookups, readAt, notRead, whole }. A read that failed is not kept. waitMs: how long this question can wait for it.
export async function readReceipts(o) {
  var now = (o.now || new Date()).getTime(); var cfg = receiptsFeedConfig(o.env || {});
  if (cfg.error) { throw new Error('the warehouse receipts are not connected to the Hub'); }
  if (!kept || kept.key !== cfg.url || now - kept.at > KEEP_MS) {
    var mine = { key: cfg.url, at: now }; kept = mine;
    mine.promise = (async function () {
      var seen = await o.db.from('wc_receipt_versions').select('receipt_id').order('fetched_at', { ascending: false }).limit(1000); var top = 0;
      ((seen && seen.data) || []).forEach(function (x) { top = Math.max(top, num(x.receipt_id)); });
      var got = await readAllReceipts(o.env, top, o.fetchImpl); if (!got.ok) { throw new Error(got.error || 'the warehouse did not answer'); }
      return { receipts: got.receipts.filter(function (r) { return Number(r.is_draf) !== 1; }), lookups: got.lookups || {}, readAt: got.generated_at || new Date(now).toISOString(), notRead: got.not_read.length + got.receipts.filter(function (r) { return r.read_complete === false; }).length, whole: got.exhausted === true };
    })();
    mine.promise.catch(function () { if (kept === mine) { kept = null; } });
  }
  var wait = Number(o.waitMs) > 0 ? Number(o.waitMs) : 0; if (!wait) { return kept.promise; }
  var timer; var late = new Promise(function (_, no) { timer = setTimeout(function () { no(new Error('the warehouse needed more than ' + Math.round(wait / 1000) + ' seconds to send its pallets; asking again in a minute usually works')); }, wait); });
  try { return await Promise.race([kept.promise, late]); } finally { clearTimeout(timer); }
}

function named(got, l) { // the words of a pallet
  var t = got.lookups || {}; function of(table, id) { return clean((t[table] || {})[String(id)]); }
  var grade = of('cgt_grades', l.cgt); var type = of('product_types', l.product_type); var line = grade || type ? productLine([grade, type]).label : 'Not sorted yet';
  return { grade: grade || type, type: type, line: line, color: of('colors', l.color), nt: of('nt_grades', l.nt) };
}
function parts(s) { return clean(s).toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/).filter(Boolean).map(function (w) { return w.length > 3 ? w.replace(/s$/, '') : w; }); }
// how well a pallet fits the words: 4 = one of its names is exactly that, 3 = all words stand in one of its names, 2 = in its names together
// (also as the beginning of a word), 1 = only in the text or label of the pallet, 0 = no
function fit(words, n, l) {
  var names = [n.grade, n.type, n.line, n.color, n.nt].map(parts); var all = [].concat.apply([], names);
  function whole(list) { return words.every(function (w) { return list.indexOf(w) >= 0; }); }
  if (names.some(function (p) { return p.length === words.length && whole(p); })) { return 4; } if (names.some(whole)) { return 3; }
  if (words.every(function (w) { return all.some(function (x) { return /^\d+$/.test(w) ? x === w : x.indexOf(w) === 0; }); })) { return 2; }
  var text = [l.description, l.skew_number].join(' ').toLowerCase(); return words.every(function (w) { return !/^\d+$/.test(w) && text.indexOf(w) >= 0; }) ? 1 : 0;
}
// only the best kind of fit counts, so “Grade 5” never brings Grade 50, and a word in a label counts only when no name has it
function bestFit(got, words) {
  if (!words.length) { return function () { return true; }; } var seen = {}; var best = 0;
  function of(l) { var k = [l.cgt, l.product_type, l.color, l.nt, l.description, l.skew_number].join('|'); if (seen[k] === undefined) { seen[k] = fit(words, named(got, l), l); } return seen[k]; }
  got.receipts.forEach(function (r) { (r.logs || []).forEach(function (l) { best = Math.max(best, of(l)); }); });
  // a part of a name (“foam”) means everything with that word, also when one name is exactly the word
  var low = words.length === 1 && !/\d/.test(words[0]) ? Math.min(best, 3) : best; return function (l) { return best > 0 && of(l) >= low; };
}
function caveats(got) { var out = []; if (!got.whole) { out.push('The warehouse did not confirm that this is its whole receipt list.'); } if (got.notRead) { out.push(got.notRead + ' receipts could not be read in full, so these figures may be too low.'); } return out; }
export var APART = 'Obsoletes that are scanned into the separate OBSOLETE system of the warehouse are not in these figures; the Hub cannot read that system pallet by pallet yet.';
var UNIT = 'Products sold by the yard are counted in yards, all others in pounds. Never add the two.';

export function stockNow(got, input, today, tables, limit, orderOf) {
  var words = parts(input.product); var fits = bestFit(got, words); var waits = {}; var detail = input.detail || 'product'; var groups = {}; var all = { lb: 0, yd: 0, pallets: 0, heldLb: 0, heldYd: 0, held: 0, rollsLb: 0, ghosts: 0, ghostLb: 0, ghostYd: 0 }; var noDate = 0; var seen = {};
  got.receipts.forEach(function (r) { (r.logs || []).forEach(function (l) {
    var n = named(got, l); if (!fits(l)) { return; }
    var f = logFacts(r, l); var place = regionOfWarehouse(f.warehouse, n.grade); if (input.place && place !== input.place) { return; }
    if (!f.in_date) { noDate++; return; } if (f.in_date > today || (f.out_date && f.out_date <= today) || (f.purge_date && f.purge_date <= today)) { return; }
    seen[n.line] = true;
    var k = [n.line, place].concat(detail === 'grade_and_color' ? [n.grade, n.color] : detail === 'receipt' ? [r.id, n.grade] : []).join('|');
    var g = groups[k] || (groups[k] = { product: detail === 'product' ? n.line : n.grade || n.line, color: detail === 'grade_and_color' ? n.color : '', place: place, receipt: detail === 'receipt' ? String(r.id) : '', in_date: detail === 'receipt' ? f.in_date : '', supplier: detail === 'receipt' ? clean(r.supplier && r.supplier.name, 80) : '', pallets: 0, lb: 0, yd: 0, held: 0, ghost: 0 });
    g.pallets++; g.lb += f.lb; g.yd += f.yd; all.pallets++; all.lb += f.lb; all.yd += f.yd; if (f.yd > 0) { all.rollsLb += num(l.weight); }
    var on = f.unclear ? uniqueReleases(l) : [];
    if (f.unclear && !on.length) { g.ghost += f.yd > 0 ? f.yd : f.lb; all.ghosts++; all.ghostLb += f.lb; all.ghostYd += f.yd; }
    if (on.length) { g.held += f.yd > 0 ? f.yd : f.lb; all.held++; all.heldLb += f.lb; all.heldYd += f.yd; var wk = on.length === 1 ? on[0].key : '?'; var h = waits[wk] || (waits[wk] = { release: on.length === 1 ? on[0].text : 'on several orders', pallets: 0, lb: 0, yd: 0 }); h.pallets++; h.lb += f.lb; h.yd += f.yd; }
  }); });
  var rows = Object.keys(groups).map(function (k) { var g = groups[k]; return Object.assign(g, { lb: g.lb ? r1(g.lb) : null, yd: g.yd ? r1(g.yd) : null, held: g.held ? r1(g.held) : null, ghost: g.ghost ? r1(g.ghost) : null }); }).sort(function (a, b) { return (b.lb || 0) - (a.lb || 0) || (b.yd || 0) - (a.yd || 0); });
  if (!rows.length) { return { found: false, business: USA, message: 'Nothing in the warehouse now fits' + (words.length ? ' “' + clean(input.product, 60) + '”' : '') + (input.place ? ' in ' + input.place : '') + '.', products_in_the_warehouse: linesNow(got, today), not_complete: caveats(got) }; }
  var out = { found: true, business: USA, on_hand_now: { pallets: all.pallets, pounds: r1(all.lb), yards: r1(all.yd) }, of_this_on_an_order_but_not_shipped: { pallets: all.held, pounds: r1(all.heldLb), yards: r1(all.heldYd) }, unit_note: UNIT, not_in_here: APART, not_complete: caveats(got) };
  if (all.ghosts) { out.of_this_marked_as_scanned_out_but_on_no_order = { pallets: all.ghosts, pounds: r1(all.ghostLb), yards: r1(all.ghostYd), meaning: 'The warehouse marks these pallets as scanned out but names no order for them. They are counted as still here; they may be gone. Say this when it is a real part of the figure.' }; }
  if (all.rollsLb) { out.weight_of_the_yard_goods_in_pounds = r1(all.rollsLb); } if (noDate) { out.not_counted = noDate + ' pallets have no scan-in date.'; }
  out.stock = tables.add({ title: 'In the warehouse now' + (words.length ? ': ' + clean(input.product, 40) : '') + (input.place ? ', ' + input.place : ''), business: USA, source: 'NT warehouse pallets', cols: [{ k: 'product', label: detail === 'product' ? 'Product' : 'Grade', keep: 1 }, { k: 'color', label: 'Colour' }, { k: 'receipt', label: 'Receipt' }, { k: 'in_date', label: 'Came in', t: 'date' }, { k: 'supplier', label: 'Supplier' }, { k: 'place', label: 'Place' }, { k: 'pallets', label: 'Pallets', t: 'num' }, { k: 'lb', label: 'Pounds', t: 'num' }, { k: 'yd', label: 'Yards', t: 'num' }, { k: 'held', label: 'On an order, not shipped', t: 'num' }, { k: 'ghost', label: 'Scanned out, no order', t: 'num' }], rows: rows.slice(0, limit), total_rows: rows.length });
  var held = Object.keys(waits).map(function (k) { var h = waits[k]; var go = orderOf && orderOf[k]; return { release: h.release, pallets: h.pallets, lb: h.lb ? r1(h.lb) : null, yd: h.yd ? r1(h.yd) : null, _open: go ? { release: go } : {} }; }).sort(function (a, b) { return (b.lb || 0) - (a.lb || 0) || (b.yd || 0) - (a.yd || 0); });
  if (held.length) { out.orders_these_pallets_wait_for = tables.add({ title: 'On an order, not shipped yet' + (words.length ? ': ' + clean(input.product, 40) : ''), business: USA, source: 'NT warehouse pallets', cols: [{ k: 'release', label: 'Release', keep: 1 }, { k: 'pallets', label: 'Pallets', t: 'num' }, { k: 'lb', label: 'Pounds', t: 'num' }, { k: 'yd', label: 'Yards', t: 'num' }], rows: held }); }
  return out;
}
function uniqueReleases(l) { var seen = {}; return splitReleases(l.out_release_number).concat(splitReleases(l.out_releases)).filter(function (x) { if (seen[x.key]) { return false; } seen[x.key] = true; return true; }).map(function (x) { return { key: x.key, text: clean(x.raw, 40) }; }); }
function linesNow(got, today) { var s = {}; got.receipts.forEach(function (r) { (r.logs || []).forEach(function (l) { var f = logFacts(r, l); if (f.in_date && f.in_date <= today && !(f.out_date && f.out_date <= today) && !(f.purge_date && f.purge_date <= today)) { s[named(got, l).line] = true; } }); }); return Object.keys(s).sort().slice(0, 40); }

function releasesOfPallet(l) { var keys = splitReleases(l.out_release_number).map(function (x) { return x.key; }); splitReleases(l.out_releases).forEach(function (x) { if (keys.indexOf(x.key) < 0) { keys.push(x.key); } }); return keys; }
export function orderPallets(got, key, label, open, tables) {
  var rows = []; var several = 0; var receipts = {}; var by = {}; var lb = 0; var yd = 0; var rolls = 0;
  got.receipts.forEach(function (r) { (r.logs || []).forEach(function (l) {
    if (!key || releasesOfPallet(l).indexOf(key) < 0) { return; } var n = named(got, l); var more = Number(l.out_count) > 1; if (more) { several++; } receipts[r.id] = true;
    var w = num(l.weight); var y = num(l.yards); lb += w; yd += y; rolls += num(l.roll_count) || num(l.rolls); var gk = n.grade || n.line; var g = by[gk + '|' + n.color] || (by[gk + '|' + n.color] = { product: gk, color: n.color, pallets: 0, lb: 0, yd: 0 }); g.pallets++; g.lb += w; g.yd += y;
    rows.push({ pallet: clean(l.pallet_id || l.skew_number || l.id, 40), product: gk, color: n.color, lb: w ? r1(w) : null, yd: y ? r1(y) : null, rolls: num(l.roll_count) || num(l.rolls) || null, lot: clean(l.lot_number || l.batch_number, 40), receipt: String(r.id), came: day(r.receipt_date), note: more ? 'linked to ' + num(l.out_count) + ' orders' : '' });
  }); });
  if (!rows.length) { return { found: false, business: USA, message: 'No pallet in the warehouse is linked to ' + label + '. An order that has not been loaded yet has no pallets.', not_in_here: APART, not_complete: caveats(got) }; }
  var groups = Object.keys(by).map(function (k) { var g = by[k]; return { product: g.product, color: g.color, pallets: g.pallets, lb: g.lb ? r1(g.lb) : null, yd: g.yd ? r1(g.yd) : null }; }).sort(function (a, b) { return (b.lb || 0) - (a.lb || 0); });
  var out = { found: true, business: USA, release: label, pallets: rows.length, weight_of_all_pallets_in_pounds: r1(lb), weight_of_all_pallets_in_kg: r1(lb / 2.20462), yards: yd ? r1(yd) : 0, rolls: rolls || null, came_in_on_receipts: Object.keys(receipts), not_in_here: APART, not_complete: caveats(got), note: 'Net weight as scanned in the warehouse, in pounds. An invoice can be in KG.' };
  if (several) { out.check = several + ' pallets are linked to more than one order in the warehouse, so they may be counted here and on the other order too.'; }
  out.per_product = tables.add({ title: 'Loaded on ' + label, business: USA, source: 'NT warehouse pallets', cols: [{ k: 'product', label: 'Grade', keep: 1 }, { k: 'color', label: 'Colour' }, { k: 'pallets', label: 'Pallets', t: 'num' }, { k: 'lb', label: 'Pounds', t: 'num' }, { k: 'yd', label: 'Yards', t: 'num' }], rows: groups });
  out.pallet_list = tables.add({ title: 'Pallets of ' + label, business: USA, source: 'NT warehouse pallets', cols: [{ k: 'pallet', label: 'Pallet', keep: 1 }, { k: 'product', label: 'Grade' }, { k: 'color', label: 'Colour' }, { k: 'lb', label: 'Pounds', t: 'num' }, { k: 'yd', label: 'Yards', t: 'num' }, { k: 'rolls', label: 'Rolls', t: 'num' }, { k: 'lot', label: 'Lot' }, { k: 'receipt', label: 'Receipt' }, { k: 'came', label: 'Came in', t: 'date' }, { k: 'note', label: 'Note' }], rows: rows, tell: 5 });
  return out;
}
// the weight that is on each release (pallets on one order only)
export function poundsByRelease(got) {
  var by = {}; got.receipts.forEach(function (r) { (r.logs || []).forEach(function (l) { if (Number(l.out_count) !== 1) { return; } releasesOfPallet(l).forEach(function (k) { var g = by[k] || (by[k] = { lb: 0, yd: 0, pallets: 0 }); g.lb += num(l.weight); g.yd += num(l.yards); g.pallets++; }); }); });
  Object.keys(by).forEach(function (k) { by[k].lb = r1(by[k].lb); by[k].yd = r1(by[k].yd); }); return by;
}

export function receiptsFound(got, input, range, floor, tables, limit) {
  var words = parts(input.product); var fits = bestFit(got, words); var ref = relKey(input.reference); var from = range.from; if (floor && (!from || from < floor)) { from = floor; }
  var okSup = null; var near = [];
  if (input.supplier) { var names = {}; got.receipts.forEach(function (r) { var n = clean(r.supplier && r.supplier.name); if (n) { names[n] = true; } }); var m = matchNames(input.supplier, Object.keys(names).map(function (n) { return { name: n }; })); okSup = m.sure.map(function (x) { return x.name; }); near = m.near.map(function (x) { return x.name; }); if (!okSup.length) { return { found: false, business: USA, message: 'No warehouse receipt is from a supplier written like “' + clean(input.supplier, 60) + '”.', near_names: near }; } }
  var rows = []; var T = { lb: 0, yd: 0, pallets: 0 }; var hits = [];
  got.receipts.forEach(function (r) {
    var d = day(r.receipt_date); if ((from && (!d || d < from)) || (range.to && (!d || d > range.to))) { return; } if (okSup && okSup.indexOf(clean(r.supplier && r.supplier.name)) < 0) { return; }
    var info = r.info || {}; var refs = [r.id, r.reference_number, r.nexpac_bill, info.cgt_reference, info.inbound_control_number, info.bill_of_lading_number, info.container_trailer_number, info.invoice_code].map(function (x) { return relKey(x); }).filter(Boolean);
    if (ref && !refs.some(function (x) { return x === ref || (ref.length >= 5 && x.indexOf(ref) >= 0); })) { return; }
    var logs = (r.logs || []).filter(fits); if (words.length && !logs.length) { return; }
    var q = { lb: 0, yd: 0, left: 0 }; var what = {}; logs.forEach(function (l) { var f = logFacts(r, l); q.lb += f.lb; q.yd += f.yd; if (f.out_date || f.purge_date) { q.left++; } what[named(got, l).grade || 'Not sorted yet'] = true; });
    T.lb += q.lb; T.yd += q.yd; T.pallets += logs.length; hits.push(r);
    rows.push({ receipt: String(r.id), date: d, supplier: clean(r.supplier && r.supplier.name, 80), reference: clean(r.reference_number || info.cgt_reference || info.bill_of_lading_number, 60), container: clean(info.container_trailer_number, 40), place: regionOfWarehouse(r.warehouse && r.warehouse.name, ''), what: Object.keys(what).slice(0, 5).join(', ') + (Object.keys(what).length > 5 ? ' and more' : ''), pallets: logs.length, lb: q.lb ? r1(q.lb) : null, yd: q.yd ? r1(q.yd) : null, left: q.left || null });
  });
  rows.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : Number(b.receipt) - Number(a.receipt); });
  if (!rows.length) { return { found: false, business: USA, message: 'No warehouse receipt fits' + (input.reference ? ' “' + clean(input.reference, 60) + '”' : '') + (words.length ? ' with “' + clean(input.product, 60) + '”' : '') + '.', not_complete: caveats(got) }; }
  var out = { found: true, business: USA, receipts_found: rows.length, came_in: { pallets: T.pallets, pounds: r1(T.lb), yards: r1(T.yd) }, unit_note: UNIT, not_in_here: APART, not_complete: caveats(got) };
  out.receipts = tables.add({ title: 'Received in the warehouse', business: USA, source: 'NT warehouse receipts', cols: [{ k: 'receipt', label: 'Receipt', keep: 1 }, { k: 'date', label: 'Date', t: 'date' }, { k: 'supplier', label: 'Supplier' }, { k: 'reference', label: 'Reference' }, { k: 'container', label: 'Container' }, { k: 'place', label: 'Place' }, { k: 'what', label: 'Product' }, { k: 'pallets', label: 'Pallets', t: 'num' }, { k: 'lb', label: 'Pounds', t: 'num' }, { k: 'yd', label: 'Yards', t: 'num' }, { k: 'left', label: 'Pallets gone', t: 'num' }], rows: rows.slice(0, limit), total_rows: rows.length });
  if (hits.length === 1) {
    var one = hits[0]; var info1 = one.info || {}; if (info1.has_discrepancy && String(info1.has_discrepancy) !== '0') { out.difference_noted_in_the_warehouse = clean([info1.discrepancy_type, info1.discrepancy_reason, info1.discrepancy_note].filter(Boolean).join(', '), 300); }
    var by = {}; (one.logs || []).forEach(function (l) { var n = named(got, l); var f = logFacts(one, l); var k = (n.grade || n.line) + '|' + n.color + '|' + (l.out_release_number || ''); var g = by[k] || (by[k] = { product: n.grade || n.line, color: n.color, pallets: 0, lb: 0, yd: 0, went: Number(l.out_count) > 1 ? 'several orders' : clean(l.out_release_number, 40) || (Number(l.is_scan_out) === 1 ? 'scanned out, no order named' : 'still here'), out: f.out_date || f.purge_date }); g.pallets++; g.lb += f.lb; g.yd += f.yd; });
    out.where_it_went = tables.add({ title: 'Receipt ' + one.id + ': what it held and where it went', business: USA, source: 'NT warehouse pallets', cols: [{ k: 'product', label: 'Grade', keep: 1 }, { k: 'color', label: 'Colour' }, { k: 'pallets', label: 'Pallets', t: 'num' }, { k: 'lb', label: 'Pounds', t: 'num' }, { k: 'yd', label: 'Yards', t: 'num' }, { k: 'went', label: 'On release' }, { k: 'out', label: 'Left', t: 'date' }], rows: Object.keys(by).map(function (k) { return Object.assign(by[k], { lb: by[k].lb ? r1(by[k].lb) : null, yd: by[k].yd ? r1(by[k].yd) : null }); }) });
  }
  return out;
}
