// v55.83-ALV — the days of orders in the calendar (Max 28 Dec 2026, calendar step 4). Read from where the orders already keep them and never
// copied into the calendar, so a date that is changed there simply shows on its new day.
//   US     pl_warehouse_shipping: the copy of the warehouse that the Hub reads again every three hours (the live feed itself takes up to two
//          minutes). Its load_date and arrival_date, for the active warehouse, without test orders, cancelled ones and write-offs (IH-).
//   Egypt  inventory_shipment_headers: Inventory → Inbound Shipments. Its arrival date, or the expected one while there is none.
// Two businesses: two readings, two lists, two switches. Nothing here ever joins or counts them together, and each side is read only when the
// person may open its own screen and switched it on. Only the order number, the day and the way to open it: no customer, no supplier, no amount.
// Server only. Never throws. SWC-safe: var + string concatenation only.
import { addDays } from './recurrence';
import { onClock, NEW_YORK } from './meeting-clock';
import { isWarehouseTestRow } from './warehouse-shipping';
import { TABLE, sidesFor } from './calendar-person-server';
import { notThere } from './calendar-rules';

export var DAYS_BACK = 62; export var DAYS_AHEAD = 400;
var PAGE = 1000;
async function ask(q) { try { return (await q) || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'failed' } }; } }
async function pages(make) {
  var all = [];
  for (var at = 0; at < 10000; at += PAGE) { var r = await ask(make().range(at, at + PAGE - 1)); if (r.error) { return { error: r.error }; } all = all.concat(r.data || []); if ((r.data || []).length < PAGE) { return { data: all }; } }
  return { data: all };
}
function between(d, from, to) { return !!d && d >= from && d <= to; }
var NONE = ['cancelled', 'canceled'];

// → { list: [{ id, order, what: 'load' | 'arrive', number, date, done }], read_at } or { error }
export async function usDays(db, from, to) {
  var s = await ask(db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').limit(1)); if (s.error) { return { error: 'read' }; }
  var source = ((s.data || [])[0] || {}).value; if (!source) { return { error: 'read' }; }
  var both = await Promise.all(['load_date', 'arrival_date'].map(function (col) {
    return pages(function () { return db.from('pl_warehouse_shipping').select('id, order_id, release_number, status, load_date, arrival_date, shipped_date, flags, last_checked_at').eq('source', source).eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).gte(col, from).lte(col, to).order('id'); });
  }));
  if (both[0].error || both[1].error) { return { error: 'read' }; }
  var rows = {}; both[0].data.concat(both[1].data).forEach(function (r) { rows[r.id] = r; }); var list = []; var read = '';
  Object.keys(rows).forEach(function (k) {
    var r = rows[k]; var n = String(r.release_number || '').trim();
    if (!(Number(r.order_id) > 0) || isWarehouseTestRow(r) || NONE.indexOf(String(r.status || '').toLowerCase()) !== -1 || /^IH-/i.test(n)) { return; }
    if (r.last_checked_at && r.last_checked_at > read) { read = r.last_checked_at; }
    if (between(r.load_date, from, to)) { list.push({ id: 'us-load-' + r.order_id, order: Number(r.order_id), what: 'load', number: n || String(r.order_id), date: r.load_date, done: !!r.shipped_date }); }
    if (between(r.arrival_date, from, to)) { list.push({ id: 'us-arrive-' + r.order_id, order: Number(r.order_id), what: 'arrive', number: n || String(r.order_id), date: r.arrival_date, done: false }); }
  });
  return { list: inOrder(list), read_at: read || null };
}
// → { list: [{ id, receipt, what: 'arrive' | 'expected', number, date }] } or { error }
export async function egyptDays(db, from, to) {
  var r = await pages(function () { return db.from('inventory_shipment_headers').select('id, receipt_number, status, eta_date, arrival_date, cancelled_at, merged_into_shipment_id').order('id'); });
  if (r.error) { return { error: 'read' }; } var list = [];
  r.data.forEach(function (h) {
    var n = String(h.receipt_number || '').trim(); if (!n || h.cancelled_at || h.merged_into_shipment_id || NONE.indexOf(String(h.status || '').toLowerCase()) !== -1) { return; }
    var day = h.arrival_date || h.eta_date; if (between(day, from, to)) { list.push({ id: 'eg-' + h.id, receipt: n, what: h.arrival_date ? 'arrive' : 'expected', number: n, date: day }); }
  });
  return { list: inOrder(list) };
}
function inOrder(list) { return list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.number < b.number ? -1 : a.number > b.number ? 1 : a.what < b.what ? 1 : -1; }); }

// What this person sees: { ok, ready, us: null | { list, read_at } | { error }, egypt: the same }. null = not switched on, or not allowed.
export async function orderDays(db, me, ctx, nowMs) {
  var p = await ask(db.from(TABLE).select('us_orders, egypt_orders').eq('person_id', me).limit(1)); if (p.error) { return notThere(p.error) ? { ok: true, ready: false, us: null, egypt: null } : { ok: false, error: 'The days of the orders could not be read. Please try again.' }; }
  var row = (p.data || [])[0] || {}; var may = sidesFor(ctx); var today = onClock(nowMs, NEW_YORK).date; var from = addDays(today, -DAYS_BACK); var to = addDays(today, DAYS_AHEAD);
  var got = await Promise.all([row.us_orders === true && may.us ? usDays(db, from, to) : null, row.egypt_orders === true && may.egypt ? egyptDays(db, from, to) : null]);
  return { ok: true, ready: true, us: got[0], egypt: got[1] };
}
