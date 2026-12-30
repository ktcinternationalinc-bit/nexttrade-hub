// Ask the Hub — reads the USA records for the assistant (Max 30 Dec 2026). SELECT ONLY: nothing here writes, and nothing here asks a person
// for a change. Rules kept in one place:
//  • every look-up checks the signed-in person's own switches (ask-usa-tools.js) and the history window; what is left out is NAMED;
//  • amounts are added up here, in whole cents, over everything found — never by the assistant, never over a cut list;
//  • the same rules as the Hub's own screens: what is paid / open / settled = customers-overview.js, shipping cost = order-shipping-costs.js,
//    bills = cashflow.js. A warehouse "paid" tick or a bank line is never proof that something is paid;
//  • USA and Egypt never meet in one table or one total. KANDIL EGYPT's Wave invoices are not on the USA side;
//  • nothing found is an answer too: it says exactly what was looked in.
// SWC-safe: var + string concatenation.
import { userHasPermission } from './server-permissions';
import { windowFloorFor } from './visibility-window-server';
import { fetchAllPagesStrict } from './paged-fetch';
import { payrollBillScope, payrollFilteredDb, EXCLUDING_PAYROLL_NOTE } from './payroll-bills';
import { privateScope, dropPrivate } from './private-accounts-server';
import { buildCustomersOverview } from './customers-overview';
import { businessOfInvoice, US_WAVE_BUSINESS_ID } from './business-of';
import { isPaymentVoid } from './payment-matching';
import { isInvoiceClosed } from './invoice-closed';
import { splitReleases, isWarehouseTestRow, statusWords, warehouseContainers, FLAG_TEXT, SHIPPED_STATUSES } from './warehouse-shipping';
import { relKey } from './profitability';
import { orderShippingCosts } from './order-shipping-costs';
import { loadOrderBills, loadTerms } from './order-shipping-costs-server';
import { readAnswers } from './bill-extra-server';
import { answerLine, currentAnswer } from './bill-extra';
import { billOpenBalance, billStatus } from './cashflow';
import { loadBillCredits } from './vendor-credits-server';
import { readIn } from './release-wire-server';
import { matchNames, nameScore, SURE, NEAR } from './ask-usa-names';
import { EGYPT, EGYPT_LISTS, TOOL_NEEDS, TOOL_WHAT, USA, andWords, makeTables, may, missing, needWords } from './ask-usa-tools';
import { APART, orderPallets, poundsByRelease, readReceipts, receiptsFound, stockNow } from './ask-usa-warehouse';

function cents(v) { var n = Number(v); return isFinite(n) ? Math.round(n * 100) : 0; }
function usd(c) { return Math.round(c) / 100; }
function day(s) { var t = String(s || '').substring(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ''; }
function sum(list, f) { return list.reduce(function (a, x) { return a + f(x); }, 0); }
function uniq(a) { return a.filter(function (x, i) { return x && a.indexOf(x) === i; }); }
function clean(s, max) { return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 160); }
// a bank account or card number inside a text: only its last four digits stay
export function hideAccounts(s) { return String(s || '').replace(/\d[\d\- ]{6,}\d/g, function (m) { if (/^\d{5,7}( +\d{5,7})+$/.test(m)) { return m; } var d = m.replace(/\D/g, ''); return d.length >= 8 ? '…' + d.slice(-4) : m; }); }
function newest(field) { return function (a, b) { var x = String(a[field] || ''); var y = String(b[field] || ''); return x < y ? 1 : x > y ? -1 : 0; }; }
function wordStarts(words) { var res = words.map(function (w) { return new RegExp('(^|[^a-z0-9\\u0600-\\u06ff])' + w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); }); return function (text) { var t = String(text || '').toLowerCase(); return res.every(function (x) { return x.test(t); }); }; }
function capped(n) { var x = Math.floor(Number(n)); return x > 0 ? Math.min(x, 200) : 20; }
function range(input) { return { from: day(input.date_from), to: day(input.date_to) }; }
function within(d, r) { return !!d && (!r.from || d >= r.from) && (!r.to || d <= r.to); }
function between(r) { return r.from || r.to ? (r.from ? ' from ' + r.from : '') + (r.to ? ' to ' + r.to : '') : ''; }
function timeNY(iso) { try { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' New York time'; } catch (e) { return String(iso || ''); } }
export function todayNY(now) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date()); }

var INVOICE_COLS = 'id, invoice_number, release_number, po_so_number, accounting_customer_id, invoice_date, due_date, total_amount, wave_imported_paid, record_status, wave_status, approval_status, currency, source, wave_invoice_id, wave_business_id, settled_at, closed_reason, closed_amount, closed_at';
var ORDER_COLS = 'id, source, section, superseded, in_latest_feed, order_id, release_number, release_key, customer_name, warehouse_name, status, is_bonded, country, order_created, shipped_date, load_date, ship_date, ship_date_basis, sailing_date, arrival_date, freight_forwarder, shipping_line, trucker_name, booking_number, flags, conflict, source_link, last_checked_at, container_numbers:detail->container_numbers';
var BILL_COLS = 'id, vendor_name, bill_number, bill_date, due_date, currency, total_amount, original_total_amount, category, record_status, validation_status, disputed, dispute_reason, paid_via, release_number, warehouse_reference, other_reference, shipment_direction, bill_type, notes, attachment_path, wave_business_id';

// o = { db, userId, ctx (loadUserPermissions), scope (readScope), env, fetchImpl, now, deadline (ms: how long the warehouse may take) }
export function makeLookups(o) {
  var db = o.db; var ctx = o.ctx; var today = todayNY(o.now); var isSuper = ctx && ctx.isSuperAdmin === true;
  var mem = {}; var tables = makeTables(); var lookedIn = []; var links = {}; var refusals = [];
  function once(key, fn) { if (!mem[key]) { mem[key] = fn(); } return mem[key]; }
  function can(key) { return may(ctx, key); }
  function looked(where) { if (lookedIn.indexOf(where) < 0) { lookedIn.push(where); } return where; }
  // a record's own number, so the number in the answer can be pressed
  function link(text, open) { var t = clean(text, 60); if (t && !links[t]) { links[t] = open; } return open; }
  function withheld(keys, what) { var m = missing(ctx, keys); return m.length ? what + ' not shown: needs ' + andWords(m) + ' (Settings)' : ''; }

  function floor() { return once('floor', async function () { var w = await windowFloorFor(db, ctx); if (w.error) { throw new Error(w.error); } return w.floor || ''; }); }
  function billsDb() { return once('billsDb', async function () { var s = await payrollBillScope(db, o.userId); if (s.error) { throw new Error(s.error); } return payrollFilteredDb(db, s); }); }
  function source() { return once('source', async function () {
    var r = await db.from('pl_warehouse_settings').select('value').eq('key', 'active_source').maybeSingle(); if (r.error) { throw new Error('The warehouse copy in use could not be read.'); }
    return String((r.data && r.data.value) || 'nextrade-staging').replace(/"/g, '');
  }); }
  function orders() { return once('orders', async function () {
    var src = await source(); var low = await floor();
    var rows = await fetchAllPagesStrict(function (a, b) { return db.from('pl_warehouse_shipping').select(ORDER_COLS).eq('source', src).eq('section', 'main').eq('superseded', false).eq('in_latest_feed', true).order('id').range(a, b); });
    rows = rows.filter(function (r) { return !isWarehouseTestRow(r) && (!low || !left(r) || shipDay(r) >= low); });
    rows.readAt = rows.reduce(function (m, r) { return String(r.last_checked_at || '') > m ? String(r.last_checked_at) : m; }, '');
    return rows;
  }); }
  function left(r) { return SHIPPED_STATUSES.indexOf(r.status) >= 0 && !!shipDay(r); }
  function shipDay(r) { return day(r.shipped_date) || day(r.ship_date); }
  function writeOff(r) { return /^\s*IH\b|^IH-/i.test(String(r.release_number || '')); }
  function placeOf(r) { var p = (/^\s*(\d{4})/.exec(String(r.release_number || '')) || [])[1]; return p === '1002' ? 'USA' : p === '1001' ? 'Canada' : /canada/i.test(r.warehouse_name || '') ? 'Canada' : /usa|texas|houston/i.test(r.warehouse_name || '') ? 'USA' : ''; }
  async function warehouseWords() { var rows = await orders(); return 'the NT warehouse order list' + (rows.readAt ? ' (read ' + timeNY(rows.readAt) + ')' : ''); }

  // every USA invoice with what is paid and open: the same rule as the Customers screen
  function books() { return once('books', async function () {
    var low = await floor(); var got = await Promise.all([
      fetchAllPagesStrict(function (a, b) { return db.from('accounting_invoices').select(INVOICE_COLS).order('id').range(a, b); }),
      fetchAllPagesStrict(function (a, b) { return db.from('accounting_customers').select('id, company_name, contact_name, business_tag, wave_business_id, record_status').order('id').range(a, b); }),
      fetchAllPagesStrict(function (a, b) { return db.from('accounting_invoice_payments').select('id, accounting_invoice_id, amount, payment_date, source, voided, sync_status, bank_transaction_id').order('id').range(a, b); }),
      fetchAllPagesStrict(function (a, b) { return db.from('customer_credits').select('id, accounting_customer_id, amount, status, notes, created_at, wave_business_id').eq('status', 'open').order('id').range(a, b); }),
      orders().catch(function () { return []; })
    ]);
    var tag = {}; var name = {}; got[1].forEach(function (c) { tag[c.id] = c.business_tag || null; name[c.id] = clean(c.company_name || c.contact_name); });
    var rep = buildCustomersOverview({ invoices: got[0], customers: got[1], payments: got[2], credits: got[3], warehouse: got[4], from: '', to: '', floor: low || null, today: today, business: 'US' });
    var facts = {}; var held = {}; rep.rows.forEach(function (r) { r.invoices.forEach(function (v) { facts[v.id] = v; }); if (r.credit_held > 0) { held[r.customer_id] = r.credits; } });
    // the invoices of the USA side this person may see (drafts and cancelled ones only when somebody asks for that very number)
    var all = got[0].filter(function (i) { return businessOfInvoice(i, tag) === USA_SIDE && (!low || day(i.invoice_date) >= low); }).map(function (i) {
      var f = facts[i.id] || null; var counts = !!f;
      return { id: i.id, number: clean(i.invoice_number), customer_id: i.accounting_customer_id, customer: name[i.accounting_customer_id] || '(no customer)', date: day(i.invoice_date), due: day(i.due_date), release: clean(i.release_number), po: clean(i.po_so_number),
        currency: i.currency || 'USD', total: cents(i.total_amount), counts: counts, paid: f && f.paid !== null ? cents(f.paid) : null, open: f && f.balance !== null ? cents(f.balance) : null, over: f ? cents(f.overpaid) : 0,
        waveUndated: cents(i.wave_imported_paid) - (isInvoiceClosed(i) ? cents(i.closed_amount) : 0), late: f ? f.days_overdue : 0, kind: f ? f.status : i.record_status !== 'active' ? i.record_status : i.wave_status === 'DRAFT' || i.approval_status === 'draft' ? 'draft' : 'other currency',
        closed: isInvoiceClosed(i) ? cents(i.closed_amount) : null, closedWhy: isInvoiceClosed(i) ? clean(i.closed_reason) : '' };
    });
    all.forEach(function (v) { link(v.number, { kind: 'usa_invoice', id: v.id, number: v.number }); });
    var pays = got[2].filter(function (p) { return !isPaymentVoid(p) && (!low || day(p.payment_date) >= low); });
    var customers = got[1].filter(function (c) { return c.wave_business_id === US_WAVE_BUSINESS_ID || (!c.wave_business_id && c.business_tag !== 'egypt') || all.some(function (v) { return v.customer_id === c.id; }); });
    var byRelease = {}; all.forEach(function (v) { if (v.kind !== 'void' && v.kind !== 'archived' && v.kind !== 'cancelled' && v.kind !== 'deleted') { splitReleases(v.release).forEach(function (r) { (byRelease[r.key] = byRelease[r.key] || []).push(v); }); } });
    return { all: all, live: all.filter(function (v) { return v.counts; }), pays: pays, customers: customers, held: held, byRelease: byRelease, name: name };
  }); }
  function statusOf(v) {
    if (!v.counts) { return v.kind === 'draft' ? 'Draft, not sent' : v.kind === 'other currency' ? 'In ' + v.currency : v.kind; }
    if (v.kind === 'limited') { return 'Has payments before the dates you can see'; }
    if (v.closed !== null) { return 'Marked paid' + (v.closed > 0 ? ', ' + usd(v.closed).toFixed(2) + ' was never received' : ''); }
    return v.kind === 'paid' ? (v.over > 0 ? 'Paid, ' + usd(v.over).toFixed(2) + ' too much' : 'Paid') : v.kind === 'settled' ? 'Settled' : (v.kind === 'partial' ? 'Partly paid' : 'Not paid') + (v.late > 0 ? ', ' + v.late + ' days late' : '');
  }
  var INV = [{ k: 'number', label: 'Invoice', keep: 1 }, { k: 'customer', label: 'Customer' }, { k: 'date', label: 'Date', t: 'date' }, { k: 'due', label: 'Due', t: 'date' }, { k: 'release', label: 'Release' }, { k: 'total', label: 'Total', t: 'money' }, { k: 'paid', label: 'Paid', t: 'money' }, { k: 'open', label: 'Open', t: 'money' }, { k: 'status', label: 'Status', t: 'tag' }];
  function invRow(v) {
    var money = can('balances');
    return { number: v.number, customer: v.customer, date: v.date, due: v.due, release: v.release, total: usd(v.total), paid: money && v.paid !== null ? usd(v.paid) : null, open: money && v.open !== null ? usd(v.open) : null, status: money || !v.counts ? statusOf(v) : null,
      _open: Object.assign({ number: { kind: 'usa_invoice', id: v.id, number: v.number } }, can('orders') && can('accounting') && releaseLink(v.release) ? { release: releaseLink(v.release) } : {}) };
  }
  function releaseLink(text) { var k = splitReleases(text); return k.length === 1 && mem.orderByKey && mem.orderByKey[k[0].key] ? mem.orderByKey[k[0].key] : null; }
  async function knowOrders() { // so a release number in any table can be pressed
    if (mem.orderByKey || !can('orders') || !can('accounting')) { return; }
    var by = {}; try { (await orders()).forEach(function (r) { if (r.release_key) { by[r.release_key] = orderOpen(r); link(r.release_number, by[r.release_key]); } }); } catch (e) { /* the numbers are then shown without a button */ }
    mem.orderByKey = by;
  }
  function orderOpen(r) { return { kind: 'order', id: r.order_id, source: r.source, release: clean(r.release_number) }; }
  function orderRow(r, b) {
    var inv = b && can('invoices') ? b.byRelease[r.release_key] || [] : []; var one = inv.length === 1 ? inv[0] : null; var open = { release: orderOpen(r) }; if (one) { open.invoice = { kind: 'usa_invoice', id: one.id, number: one.number }; }
    return { release: clean(r.release_number) || 'order ' + r.order_id, customer: clean(r.customer_name), status: writeOff(r) ? 'Written off in the warehouse' : statusWords(r.status), created: day(r.order_created), shipped: left(r) ? shipDay(r) : '', planned: left(r) ? '' : day(r.load_date) || day(r.ship_date), arrival: day(r.arrival_date), to: clean(r.country, 60), place: placeOf(r),
      invoice: inv.map(function (v) { return v.number; }).join(', ') || (b && can('invoices') ? 'no invoice yet' : ''), total: one ? usd(one.total) : null, open: one && can('balances') && one.open !== null ? usd(one.open) : null, _open: open };
  }
  var ORD = [{ k: 'release', label: 'Release', keep: 1 }, { k: 'customer', label: 'Customer (warehouse)' }, { k: 'status', label: 'Status', t: 'tag' }, { k: 'created', label: 'Created', t: 'date' }, { k: 'shipped', label: 'Shipped', t: 'date' }, { k: 'planned', label: 'Planned', t: 'date' }, { k: 'arrival', label: 'Arrives', t: 'date' }, { k: 'to', label: 'Going to' }, { k: 'place', label: 'From' }, { k: 'pounds', label: 'Pounds', t: 'num' }, { k: 'yards', label: 'Yards', t: 'num' }, { k: 'invoice', label: 'Invoice' }, { k: 'total', label: 'Invoice total', t: 'money' }, { k: 'open', label: 'Open', t: 'money' }];

  // ---------- whose name is it ----------
  // → { typed, hub: [{id,name}], names: [warehouse names], linked: [{id,name,on,of,whole}], near, note }
  function who(typed) { return once('who:' + String(typed).toLowerCase(), async function () {
    var seeOrders = can('orders') && can('accounting'); var seeHub = can('invoices') || can('customers') || can('balances');
    var b = seeHub ? await books() : null; var rows = seeOrders ? await orders() : [];
    if (seeHub) { looked('the USA customer list of the Hub (' + b.customers.length + ' customers)'); } if (seeOrders) { looked(await warehouseWords()); }
    var hub = b ? matchNames(typed, b.customers.map(function (c) { return { id: c.id, name: b.name[c.id], names: [c.company_name, c.contact_name] }; })) : { sure: [], near: [] };
    var byName = {}; rows.forEach(function (r) { var n = clean(r.customer_name); if (n) { (byName[n] = byName[n] || []).push(r); } });
    var wh = matchNames(typed, Object.keys(byName).map(function (n) { return { name: n, orders: byName[n] }; }));
    var linked = {}; var warehouseLinked = {};
    if (b) {
      wh.sure.forEach(function (w) { var with1 = w.orders.filter(function (r) { return r.release_key && b.byRelease[r.release_key]; }); with1.forEach(function (r) { uniq(b.byRelease[r.release_key].map(function (v) { return v.customer_id; })).forEach(function (id) {
        if (hub.sure.some(function (h) { return h.id === id; })) { return; } var L = linked[id] || (linked[id] = { id: id, name: b.name[id], on: 0, of: 0, releases: {}, warehouse_name: w.name }); L.on += 1; L.releases[r.release_key] = true; L.of = with1.length;
      }); }); });
      hub.sure.forEach(function (h) { b.live.forEach(function (v) { if (v.customer_id !== h.id) { return; } splitReleases(v.release).forEach(function (rel) { rows.forEach(function (r) { if (r.release_key === rel.key) { var n = clean(r.customer_name); if (n && !wh.sure.some(function (w) { return w.name === n; })) { warehouseLinked[n] = (warehouseLinked[n] || 0) + 1; } } }); }); }); });
    }
    // the Hub customer behind a warehouse name IS that customer only when most of its own orders carry that name too; an importer who pays for
    // several customers is not: then only the invoices of these very releases count
    var orderName = {}; if (b) { rows.forEach(function (r) { if (r.release_key) { orderName[r.release_key] = clean(r.customer_name); } }); }
    var links1 = Object.keys(linked).map(function (id) {
      var L = linked[id]; var own = 0; var other = {}; b.live.forEach(function (v) { if (v.customer_id !== id) { return; } splitReleases(v.release).forEach(function (rel) { var n = orderName[rel.key]; if (!n) { return; } if (wh.sure.some(function (w) { return w.name === n; })) { own++; } else { other[n] = (other[n] || 0) + 1; } }); });
      L.others = Object.keys(other); L.whole = L.on * 2 >= L.of && own >= sum(L.others, function (n) { return other[n]; }); return L;
    }).sort(function (x, y) { return y.on - x.on; });
    var nearBy = {}; hub.near.forEach(function (h) { nearBy[h.name.toLowerCase()] = { name: h.name, score: h.score, where: 'Hub customer' }; });
    wh.near.forEach(function (w) { var k = w.name.toLowerCase(); var t = 'warehouse, ' + w.orders.length + (w.orders.length === 1 ? ' order' : ' orders'); if (nearBy[k]) { nearBy[k].where += ' and ' + t; } else { nearBy[k] = { name: w.name, score: w.score, where: t }; } });
    var near = Object.keys(nearBy).map(function (k) { return nearBy[k]; }).sort(function (x, y) { return y.score - x.score; }).slice(0, 8);
    var note = links1.filter(function (L) { return L.whole; }).map(function (L) { return 'The warehouse calls this customer “' + L.warehouse_name + '”. The Hub invoices them under “' + L.name + '” (' + L.on + ' of ' + L.of + ' invoiced orders).'; })
      .concat(links1.filter(function (L) { return !L.whole; }).map(function (L) { return L.on + ' orders of “' + L.warehouse_name + '” are invoiced to “' + L.name + '”, who also pays for other customers (' + L.others.slice(0, 4).join(', ') + (L.others.length > 4 ? ' and others' : '') + '). Only the invoices of these ' + L.on + ' orders are counted here, not the rest of “' + L.name + '”.'; })).concat(Object.keys(warehouseLinked).map(function (n) { return 'In the warehouse some of these orders are written under “' + n + '”.'; }));
    // nobody is written like that, but one near name is far ahead of all others: that one is taken, and it is said
    if (!hub.sure.length && !wh.sure.length && near.length && near[0].score >= 0.8 && near[0].name !== typed && (near.length < 2 || near[0].score - near[1].score >= 0.12)) {
      var took = await who(near[0].name); return Object.assign({}, took, { note: ['Nobody is written exactly “' + clean(typed, 60) + '”. Taken: “' + near[0].name + '”, by far the nearest name. Say so.'].concat(took.note) });
    }
    return { typed: typed, hub: hub.sure, names: wh.sure.map(function (w) { return w.name; }), warehouse: wh.sure, linked: links1, linkedNames: Object.keys(warehouseLinked), near: near, note: note, sure: hub.sure.length > 0 || wh.sure.length > 0 };
  }); }
  function closeNames(w) { return w.near.filter(function (n) { return n.score >= 0.75; }).slice(0, 4).map(function (n) { return n.name; }); }
  function notSure(w, what) { return { found: false, message: 'No USA customer is written like “' + w.typed + '”' + (what ? ', so no ' + what + ' were looked up' : '') + '.', near_names: w.near.map(function (n) { return { name: n.name, where: n.where, how_close: n.score }; }), what_to_do: w.near.length ? 'Several names could be meant: offer the near names. If one is clearly the one, call the tool again with that exact name and say you took it.' : 'Say it was not found and where the Hub looked.' }; }
  function mine(w) { // the invoices of a customer: the Hub customer, the one behind the warehouse name, or only the invoices on those releases
    return function (v) { return w.hub.some(function (h) { return h.id === v.customer_id; }) || w.linked.some(function (L) { return L.id === v.customer_id && (L.whole || splitReleases(v.release).some(function (r) { return L.releases[r.key]; })); }); };
  }
  function theirOrders(w, rows, b) {
    var keys = {}; if (b) { b.all.filter(function (v) { return w.hub.some(function (h) { return h.id === v.customer_id; }); }).forEach(function (v) { splitReleases(v.release).forEach(function (r) { keys[r.key] = true; }); }); }
    return rows.filter(function (r) { return w.names.indexOf(clean(r.customer_name)) >= 0 || (r.release_key && keys[r.release_key]); });
  }

  var run = {};
  run.find_customer = async function (input) {
    if (!((can('orders') && can('accounting')) || can('invoices') || can('customers') || can('balances'))) { return refuse(['customers'], 'USA customers'); }
    var w = await who(input.name); if (!w.sure) { return notSure(w); }
    var b = can('invoices') || can('customers') || can('balances') ? await books() : null; var rows = [];
    w.hub.concat(w.linked).forEach(function (h) {
      var inv = b.live.filter(function (v) { return v.customer_id === h.id && (h.whole !== false || splitReleases(v.release).some(function (x) { return h.releases[x.key]; })); }).sort(newest('date')); var ok = can('invoices');
      rows.push({ name: h.name, where: 'Hub customer' + (h.on ? h.whole ? ' (invoiced for “' + h.warehouse_name + '”)' : ' (only its invoices for “' + h.warehouse_name + '”)' : ''), count: ok ? inv.length : null, last: ok && inv[0] ? inv[0].number : '', date: ok && inv[0] ? inv[0].date : '', _open: ok && inv[0] ? { last: { kind: 'usa_invoice', id: inv[0].id, number: inv[0].number } } : {} });
    });
    w.warehouse.forEach(function (x) { var l = x.orders.slice().sort(newest('order_created'))[0]; rows.push({ name: x.name, where: 'NT warehouse orders', count: x.orders.length, last: clean(l.release_number), date: day(l.order_created), _open: { last: orderOpen(l) } }); });
    return { found: true, business: USA, notes: w.note, matches: tables.add({ title: 'Customer “' + clean(input.name, 60) + '”', business: USA, source: 'Hub customers and NT warehouse orders', cols: [{ k: 'name', label: 'Name', keep: 1 }, { k: 'where', label: 'Where' }, { k: 'count', label: 'Invoices / orders', t: 'num' }, { k: 'last', label: 'Newest' }, { k: 'date', label: 'Date', t: 'date' }], rows: rows }), other_near_names: w.near.slice(0, 5).map(function (n) { return n.name; }) };
  };
  run.customer_orders = async function (input) {
    var w = await who(input.customer); if (!w.sure) { return notSure(w, 'orders'); }
    var b = can('invoices') ? await books() : null; await knowOrders(); var rows = theirOrders(w, await orders(), b).sort(newest('order_created')); var all = rows;
    if (input.status === 'shipped') { rows = rows.filter(left).sort(function (x, y) { return shipDay(x) < shipDay(y) ? 1 : -1; }); } else if (input.status === 'not_shipped') { rows = rows.filter(function (r) { return !left(r); }); }
    var gone = all.filter(function (r) { return left(r) && !writeOff(r); }).sort(function (x, y) { return shipDay(x) < shipDay(y) ? 1 : -1; });
    var by = {}; all.forEach(function (r) { var s = statusWords(r.status); by[s] = (by[s] || 0) + 1; });
    return { found: rows.length > 0, business: USA, notes: w.note, orders_found: rows.length, all_orders_of_this_customer: all.length, by_status_of_all: by, newest_order_created: all[0] ? { release: clean(all[0].release_number), created: day(all[0].order_created), status: statusWords(all[0].status) } : null,
      last_shipped: gone[0] ? { day: shipDay(gone[0]), releases: gone.filter(function (r) { return shipDay(r) === shipDay(gone[0]); }).map(function (r) { return clean(r.release_number); }), details: 'order_in_full' } : null,
      orders: tables.add({ title: (input.status === 'shipped' ? 'Shipped orders of ' : input.status === 'not_shipped' ? 'Orders not shipped yet, ' : 'Orders of ') + (w.names[0] || w.hub[0].name), business: USA, currency: 'USD', source: await warehouseWords(), cols: ORD, rows: rows.slice(0, capped(input.limit)).map(function (r) { return orderRow(r, b); }), total_rows: rows.length }),
      not_shown: [withheld(['invoices'], 'Invoice numbers and totals'), withheld(['balances'], 'What is open')].filter(Boolean) };
  };

  function lineRows(items) { return items.slice().sort(function (a, b) { return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0); }).map(function (l) { return { product: clean(l.description || l.wave_product_name || l.sku), quantity: l.quantity === null ? null : Number(l.quantity), price: l.unit_price === null ? null : Number(l.unit_price), amount: usd(cents(l.line_total !== null && l.line_total !== undefined ? l.line_total : (Number(l.quantity) || 0) * (Number(l.unit_price) || 0))) }; }); }
  var LINES = [{ k: 'product', label: 'Product line', keep: 1 }, { k: 'quantity', label: 'Quantity', t: 'num' }, { k: 'price', label: 'Price', t: 'num' }, { k: 'amount', label: 'Amount', t: 'money' }];
  async function invoiceParts(v) { // one invoice: its summary, its lines, its payments
    var b = await books(); looked('the USA invoices of the Hub (' + b.all.length + ')'); await knowOrders();
    var items = await readIn(db, 'accounting_invoice_items', 'id, invoice_id, description, quantity, unit_price, line_total, sku, sort_order, wave_product_name', 'invoice_id', [v.id]); var lines = lineRows(items);
    var out = { invoice: tables.add({ title: 'Invoice ' + v.number, business: USA, currency: v.currency, source: 'Hub invoice ' + v.number, cols: INV, rows: [invRow(v)] }),
      product_lines: tables.add({ title: 'Product lines of ' + v.number, business: USA, currency: v.currency, source: 'Hub invoice ' + v.number, cols: LINES, rows: lines }), lines_add_up_to: usd(sum(lines, function (l) { return cents(l.amount); })) };
    if (v.closedWhy) { out.marked_paid_because = v.closedWhy; }
    if (can('balances')) {
      var pays = b.pays.filter(function (p) { return p.accounting_invoice_id === v.id; }).sort(newest('payment_date'));
      out.payments = pays.length ? tables.add({ title: 'Payments on ' + v.number, business: USA, currency: v.currency, source: 'payments recorded in the Hub', cols: [{ k: 'date', label: 'Date', t: 'date', keep: 1 }, { k: 'amount', label: 'Amount', t: 'money' }, { k: 'how', label: 'Recorded from' }], rows: pays.map(function (p) { return { date: day(p.payment_date) || 'no date', amount: usd(cents(p.amount)), how: p.bank_transaction_id ? 'bank deposit matched to the invoice' : clean(p.source || 'typed in the Hub') }; }) }) : 'No dated payment is recorded in the Hub.';
      if (v.waveUndated > 0) { out.paid_in_wave_without_a_date = usd(v.waveUndated); }
      if (b.held[v.customer_id]) { out.credit_we_hold_for_this_customer = usd(sum(b.held[v.customer_id], function (c) { return c.cents; })); }
    } else { out.not_shown = [withheld(['balances'], 'Payments and what is open')]; }
    return out;
  }
  function findInvoices(b, typed) {
    var t = clean(typed).toLowerCase(); var bare = t.replace(/[^a-z0-9]/g, ''); var digits = (t.match(/\d+/g) || []).pop() || '';
    var exact = b.all.filter(function (v) { return v.number.toLowerCase().replace(/[^a-z0-9]/g, '') === bare; }); if (exact.length) { return exact; }
    return digits ? b.all.filter(function (v) { return ((v.number.match(/\d+/g) || []).pop() || '') === digits && (/^\W*\d+\W*$/.test(t) || /inv|america/.test(t)); }) : [];
  }
  run.invoice_in_full = async function (input) {
    var b = await books(); looked('the USA invoices of the Hub (' + b.all.length + ')'); await knowOrders(); var hits = findInvoices(b, input.number); var live = hits.filter(function (v) { return v.counts; }); if (live.length) { hits = live; }
    if (!hits.length) { var key = relKey(input.number); var by = b.byRelease[key] || []; if (by.length) { hits = by; } }
    if (!hits.length) { return { found: false, message: 'No USA invoice has the number “' + clean(input.number, 60) + '”.' }; }
    if (hits.length > 1) { return { found: true, business: USA, several: 'Several invoices fit. Say which ones, or ask.', invoices: tables.add({ title: 'Invoices that fit “' + clean(input.number, 60) + '”', business: USA, currency: 'USD', cols: INV, rows: hits.sort(newest('date')).slice(0, 30).map(invRow), total_rows: hits.length }) }; }
    var out = Object.assign({ found: true, business: USA }, await invoiceParts(hits[0])); var rel = splitReleases(hits[0].release);
    if (rel.length && can('orders') && can('accounting')) {
      var rows = (await orders()).filter(function (r) { return rel.some(function (x) { return x.key === r.release_key; }); }); looked(await warehouseWords());
      out.warehouse_orders = rows.length ? tables.add({ title: 'Warehouse order of ' + hits[0].number, business: USA, source: await warehouseWords(), cols: ORD.filter(function (c) { return c.k !== 'total' && c.k !== 'open' && c.k !== 'invoice'; }), rows: rows.map(function (r) { return orderRow(r, null); }) }) : 'The release on this invoice is not in the warehouse order list.';
    }
    return out;
  };
  run.invoices_list = async function (input) {
    if (input.status && input.status !== 'all' && !can('balances')) { return refuse(['balances'], 'Which invoices are paid or open'); }
    var b = await books(); var r = range(input); looked('the USA invoices of the Hub (' + b.live.length + ' that count)'); await knowOrders(); var rows = b.live; var notes = []; var w = null;
    if (input.customer) { w = await who(input.customer); if (!w.sure) { return notSure(w, 'invoices'); } rows = rows.filter(mine(w)); notes = w.note.slice(); }
    if (r.from || r.to) { rows = rows.filter(function (v) { return within(v.date, r); }); }
    var st = input.status || 'all';
    if (st === 'open') { rows = rows.filter(function (v) { return v.open > 0; }); } else if (st === 'overdue') { rows = rows.filter(function (v) { return v.open > 0 && v.late > 0; }); } else if (st === 'paid') { rows = rows.filter(function (v) { return v.kind === 'paid'; }); }
    rows.sort(newest('date')); if (input.sort === 'largest_open') { rows.sort(function (x, y) { return (y.open || 0) - (x.open || 0); }); } else if (input.sort === 'most_overdue') { rows.sort(function (x, y) { return y.late - x.late; }); }
    var hidden = rows.filter(function (v) { return v.kind === 'limited'; }).length; var out = { found: rows.length > 0, business: USA, notes: notes, invoices_found: rows.length };
    if (!rows.length) { out.message = 'No ' + (st === 'all' ? '' : st + ' ') + 'invoice' + (w ? ' of this customer' : '') + between(r) + '.'; if (w) { out.found = true; out.message = 'The customer is known. ' + out.message; } }
    if (w && closeNames(w).length) { out.other_names_close_to_it = closeNames(w); }
    // one customer's sums need Managerial accounting insight; the whole company's also Money totals (the same as the Customers screen)
    var need = w ? ['insight'] : ['insight', 'totals'];
    if (need.every(can)) {
      out.totals_of_all_found = { currency: 'USD', invoiced: usd(sum(rows, function (v) { return v.total; })) };
      if (can('balances')) { out.totals_of_all_found.paid = usd(sum(rows, function (v) { return v.paid || 0; })); out.totals_of_all_found.open = usd(sum(rows, function (v) { return v.open || 0; })); out.totals_of_all_found.overdue = usd(sum(rows, function (v) { return v.late > 0 ? v.open || 0 : 0; })); var over = sum(rows, function (v) { return v.over; }); if (over) { out.totals_of_all_found.paid_more_than_invoiced = usd(over); out.totals_of_all_found.why_the_sums_differ = 'Some invoices were paid more than their total, so invoiced minus paid is less than open.'; } out.totals_of_all_found.open_invoices = rows.filter(function (v) { return v.open > 0; }).length; }
      if (hidden) { out.totals_of_all_found.not_complete = hidden + ' invoices have payments before the dates this person can see, so paid and open leave them out.'; }
      if (w) { var c = 0; w.hub.concat(w.linked.filter(function (L) { return L.whole; })).forEach(function (h) { c += sum(b.held[h.id] || [], function (x) { return x.cents; }); }); if (c && can('balances')) { out.credit_we_hold_for_this_customer = usd(c); } }
    } else { out.not_shown = [withheld(need, 'The sums')]; }
    if (rows.length) { out.invoices = tables.add({ title: (st === 'all' ? 'Invoices' : st === 'open' ? 'Open invoices' : st === 'overdue' ? 'Late invoices' : 'Paid invoices') + (w ? ' of ' + (((w.linked.filter(function (L) { return L.whole; })[0] || {}).name && !w.hub.length ? w.linked.filter(function (L) { return L.whole; })[0].name : (w.hub[0] || {}).name) || w.names[0] || clean(input.customer)) : '') + between(r), business: USA, currency: 'USD', source: 'Hub invoices, USA', cols: INV, rows: rows.slice(0, capped(input.limit)).map(invRow), total_rows: rows.length }); }
    if (!can('balances')) { out.not_shown = (out.not_shown || []).concat(withheld(['balances'], 'Paid and open')); }
    return out;
  };
  run.invoice_lines = async function (input) {
    var b = await books(); var r = range(input); await knowOrders(); var invs = b.live; var notes = [];
    if (input.customer) { var w = await who(input.customer); if (!w.sure) { return notSure(w, 'product lines'); } invs = invs.filter(mine(w)); notes = w.note.slice(); }
    if (r.from || r.to) { invs = invs.filter(function (v) { return within(v.date, r); }); }
    looked('the product lines of ' + invs.length + ' USA invoices'); var byId = {}; invs.forEach(function (v) { byId[v.id] = v; });
    var items = invs.length > 400 ? (await once('items', function () { return fetchAllPagesStrict(function (x, y) { return db.from('accounting_invoice_items').select('id, invoice_id, description, quantity, unit_price, line_total, sku, sort_order, wave_product_name').order('id').range(x, y); }); })).filter(function (l) { return byId[l.invoice_id]; })
      : await readIn(db, 'accounting_invoice_items', 'id, invoice_id, description, quantity, unit_price, line_total, sku, sort_order, wave_product_name', 'invoice_id', Object.keys(byId));
    var words = clean(input.product).toLowerCase().split(' ').filter(Boolean).map(function (x) { return x.replace(/s$/, ''); });
    var hits = items.filter(function (l) { var hay = (String(l.description || '') + ' ' + String(l.wave_product_name || '') + ' ' + String(l.sku || '')).toLowerCase(); return words.every(function (x) { return hay.indexOf(x) >= 0; }); }); var starts = wordStarts(words); var real = hits.filter(function (l) { return starts(String(l.description || '') + ' ' + String(l.wave_product_name || '') + ' ' + String(l.sku || '')); }); if (real.length) { hits = real; } // “tile” is not textile
    hits = hits.map(function (l) { return { l: l, v: byId[l.invoice_id] }; }).sort(function (x, y) { return x.v.date < y.v.date ? 1 : -1; });
    if (!hits.length) { return { found: false, business: USA, notes: notes, message: 'No invoice line' + (words.length ? ' has the words “' + clean(input.product, 60) + '”' : '') + between(r) + '.' }; }
    var out = { found: true, business: USA, notes: notes, lines_found: hits.length };
    var groups = {}; hits.forEach(function (h) { var n = clean(h.l.description || h.l.wave_product_name).toUpperCase(); var g = groups[n] || (groups[n] = { product: n, lines: 0, quantity: 0, amount: 0, low: null, high: null, last: h.v.date, last_price: Number(h.l.unit_price) }); var pr = Number(h.l.unit_price); g.lines++; g.quantity += Number(h.l.quantity) || 0; g.amount += cents(h.l.line_total); if (isFinite(pr)) { g.low = g.low === null ? pr : Math.min(g.low, pr); g.high = g.high === null ? pr : Math.max(g.high, pr); } });
    var gl = Object.keys(groups).map(function (k) { return groups[k]; }).sort(function (x, y) { return y.amount - x.amount; }); var need = input.customer ? ['insight'] : ['insight', 'totals'];
    if (need.every(can)) { out.per_product = tables.add({ title: 'Sold per product' + between(r), business: USA, currency: 'USD', source: 'Hub invoice lines, USA', cols: [{ k: 'product', label: 'Product line', keep: 1 }, { k: 'lines', label: 'Lines', t: 'num' }, { k: 'quantity', label: 'Quantity', t: 'num' }, { k: 'amount', label: 'Amount', t: 'money' }, { k: 'last', label: 'Last sold', t: 'date' }, { k: 'last_price', label: 'Last price', t: 'num' }, { k: 'low', label: 'Lowest', t: 'num' }, { k: 'high', label: 'Highest', t: 'num' }], rows: gl.slice(0, 60).map(function (g) { return Object.assign({}, g, { quantity: Math.round(g.quantity * 100) / 100, amount: usd(g.amount) }); }), total_rows: gl.length }); out.unit_note = 'The unit (KG, LB, yard) stands in the product name. Never add quantities of different units.'; }
    else { out.not_shown = [withheld(need, 'The sums per product')]; }
    out.lines = tables.add({ title: 'Invoice lines' + (input.product ? ' “' + clean(input.product, 40) + '”' : '') + between(r), business: USA, currency: 'USD', source: 'Hub invoice lines, USA', cols: [{ k: 'date', label: 'Date', t: 'date', keep: 1 }, { k: 'number', label: 'Invoice' }, { k: 'customer', label: 'Customer' }].concat(LINES), rows: hits.slice(0, capped(input.limit)).map(function (h) { return Object.assign({ date: h.v.date, number: h.v.number, customer: h.v.customer, _open: { number: { kind: 'usa_invoice', id: h.v.id, number: h.v.number } } }, lineRows([h.l])[0]); }), total_rows: hits.length });
    return out;
  };
  run.payments_received = async function (input) {
    var b = await books(); var r = range(input); looked('the customer payments recorded in the Hub (USA)'); var byId = {}; var invs = b.live; var notes = [];
    if (input.customer) { var w = await who(input.customer); if (!w.sure) { return notSure(w, 'payments'); } invs = invs.filter(mine(w)); notes = w.note.slice(); }
    invs.forEach(function (v) { byId[v.id] = v; });
    var rows = b.pays.filter(function (p) { return byId[p.accounting_invoice_id] && (!(r.from || r.to) || within(day(p.payment_date), r)); }).sort(newest('payment_date')); var undated = invs.filter(function (v) { return v.waveUndated > 0; });
    var out = { found: rows.length > 0, business: USA, notes: notes, payments_found: rows.length }; if (!rows.length) { out.message = 'No dated payment is recorded' + between(r) + '.'; }
    if (undated.length) { out.also = undated.length + ' of these invoices hold money that was already recorded in Wave without a date. It counts as paid but it is not in this list.'; }
    var need = input.customer ? ['insight'] : ['insight', 'totals']; if (need.every(can)) { out.total_received = { currency: 'USD', amount: usd(sum(rows, function (p) { return cents(p.amount); })) }; if (undated.length && input.customer) { out.paid_in_wave_without_a_date = usd(sum(undated, function (v) { return v.waveUndated; })); } } else { out.not_shown = [withheld(need, 'The sum')]; }
    if (rows.length) { out.payments = tables.add({ title: 'Payments received' + between(r), business: USA, currency: 'USD', source: 'payments recorded in the Hub', cols: [{ k: 'date', label: 'Date', t: 'date', keep: 1 }, { k: 'customer', label: 'Customer' }, { k: 'number', label: 'Invoice' }, { k: 'amount', label: 'Amount', t: 'money' }], rows: rows.slice(0, capped(input.limit)).map(function (p) { var v = byId[p.accounting_invoice_id]; return { date: day(p.payment_date) || 'no date', customer: v.customer, number: v.number, amount: usd(cents(p.amount)), _open: { number: { kind: 'usa_invoice', id: v.id, number: v.number } } }; }), total_rows: rows.length }); }
    return out;
  };

  // ---------- one order ----------
  function findOrders(rows, b, typed) {
    var t = clean(typed); var key = relKey(t.replace(/^(release|order|rel|no\.?|number|#)\s*/i, '')); var bare = key.replace(/^0+/, ''); var hit;
    hit = rows.filter(function (r) { return r.release_key && (r.release_key === key || splitReleases(r.release_number).some(function (x) { return x.key === key; })); }); if (hit.length) { return hit; }
    if (/^\d+$/.test(bare) && bare.length <= 6) { hit = rows.filter(function (r) { return String(r.order_id) === bare || String(r.release_number || '').replace(/^.*-\s*/, '').trim() === bare; }); if (hit.length) { return hit; } }
    if (key.length >= 6) { hit = rows.filter(function (r) { return warehouseContainers(r).some(function (c) { return relKey(c) === key; }) || relKey(r.booking_number) === key; }); if (hit.length) { return hit; } }
    if (b) { var keys = {}; findInvoices(b, t).forEach(function (v) { splitReleases(v.release).forEach(function (x) { keys[x.key] = true; }); }); hit = rows.filter(function (r) { return keys[r.release_key]; }); }
    return hit || [];
  }
  var CHANGE_WORDS = { status: 'Status', ship_date: 'Ship date', shipped_date: 'Shipped date', load_date: 'Load date', sailing_date: 'Sailing', arrival_date: 'Arrival', freight_forwarder: 'Forwarder', trucker_name: 'Trucker', customer_name: 'Customer', release_number: 'Release', booking_number: 'Booking', freight_estimate: 'Freight estimate', trucking_estimate: 'Trucking estimate', freight_final: 'Freight paid amount typed', trucking_final: 'Trucking paid amount typed', shipping_line: 'Shipping line', country: 'Going to' };
  function changeWords(c) { return Object.keys(c || {}).filter(function (k) { return CHANGE_WORDS[k] && c[k] && typeof c[k] === 'object'; }).map(function (k) { function s(v) { return v === null || v === undefined || v === '' ? 'empty' : k === 'status' ? statusWords(v) : clean(v, 60); } return CHANGE_WORDS[k] + ': ' + s(c[k].from) + ' → ' + s(c[k].to); }).join('; '); }
  run.order_in_full = async function (input) {
    var rows = await orders(); var b = can('invoices') ? await books() : null; looked(await warehouseWords()); await knowOrders(); var hits = findOrders(rows, b, input.number);
    if (!hits.length) { var k = relKey(input.number); var inv = b ? b.byRelease[k] || [] : []; return { found: false, message: 'No warehouse order has the number “' + clean(input.number, 60) + '” (looked at releases, order numbers, containers, bookings and invoices).', invoices_with_this_release: inv.map(function (v) { return v.number; }), near_releases: rows.filter(function (r) { return r.release_key && k.length >= 5 && nameScore(k, r.release_key) >= 0.85; }).slice(0, 5).map(function (r) { return clean(r.release_number); }) }; }
    if (hits.length > 1) { return { found: true, business: USA, several: 'Several orders fit “' + clean(input.number, 60) + '”. Say which ones, or ask.', orders: tables.add({ title: 'Orders that fit “' + clean(input.number, 60) + '”', business: USA, currency: 'USD', source: await warehouseWords(), cols: ORD, rows: hits.sort(newest('order_created')).slice(0, 20).map(function (r) { return orderRow(r, b); }), total_rows: hits.length }) }; }
    var r = hits[0]; var facts = []; function fact(k, v, open) { if (v) { facts.push(Object.assign({ fact: k, value: v }, open ? { _open: { value: open } } : {})); } }
    fact('Release', clean(r.release_number), orderOpen(r)); fact('Customer in the warehouse', clean(r.customer_name)); fact('Status', writeOff(r) ? 'Written off in the warehouse, not a shipment' : statusWords(r.status)); fact('Warehouse order number', String(r.order_id || '')); fact('Created', day(r.order_created));
    if (left(r)) { fact('Left the warehouse', shipDay(r) + (day(r.shipped_date) ? '' : ' (load date)')); } else { fact('Planned to load', day(r.load_date) || day(r.ship_date)); fact('Left the warehouse', 'not yet'); }
    fact('Sailing', day(r.sailing_date)); fact('Arrival', day(r.arrival_date) ? day(r.arrival_date) + (day(r.arrival_date) <= today ? ' (this date has passed)' : ' (expected)') : ''); fact('Going to', clean(r.country, 60)); fact('Container', warehouseContainers(r).join(', ')); fact('Booking', clean(r.booking_number, 60)); fact('Shipping line', clean(r.shipping_line, 60)); fact('Forwarder', clean(r.freight_forwarder, 80)); fact('Trucker', clean(r.trucker_name, 80)); fact('Warehouse', [clean(r.warehouse_name, 60), r.is_bonded === true ? 'bonded' : ''].filter(Boolean).join(', '));
    var out = { found: true, business: USA, order: tables.add({ title: 'Order ' + clean(r.release_number), business: USA, source: await warehouseWords(), cols: [{ k: 'fact', label: 'Order', keep: 1 }, { k: 'value', label: clean(r.release_number) }], rows: facts }), warehouse_link: clean(r.source_link, 200), not_shown: [] };
    var flags = (r.flags || []).map(function (f) { return FLAG_TEXT[f]; }).filter(Boolean); if (flags.length) { out.hub_remarks = flags.slice(0, 8); }
    if (b) { var on = r.release_key ? b.byRelease[r.release_key] || [] : []; if (on.length) { out.invoices = []; for (var i = 0; i < Math.min(on.length, 4); i++) { out.invoices.push(await invoiceParts(on[i])); } } else { out.invoices = 'No Hub invoice carries this release number yet.'; } } else { out.not_shown.push(withheld(['invoices'], 'The invoice, its product lines and payments')); }
    out.shipping_cost = await shippingCost(r); if (typeof out.shipping_cost === 'string') { out.not_shown.push(out.shipping_cost); delete out.shipping_cost; }
    var h = await db.from('pl_warehouse_shipping_history').select('changed_at, kind, changes').eq('record_id', r.id).order('changed_at', { ascending: false }).limit(30);
    var ch = h.error ? [] : (h.data || []).map(function (x) { return { at: day(x.changed_at), what: x.kind === 'created' ? 'First seen by the Hub' : changeWords(x.changes) }; }).filter(function (x) { return x.what; });
    if (ch.length) { out.changes_in_the_warehouse = tables.add({ title: 'What changed on ' + clean(r.release_number), business: USA, source: 'changes the Hub saw in the warehouse', cols: [{ k: 'at', label: 'Seen', t: 'date', keep: 1 }, { k: 'what', label: 'Change' }], rows: ch }); }
    out.pallets = can('stock') ? 'The loaded pallets (product, weight, lot) are in the tool order_pallets.' : withheld(['stock'], 'The loaded pallets'); out.not_shown = out.not_shown.filter(Boolean);
    return out;
  };
  async function shippingCost(r) { // the parts are what the order screen shows to everybody who may see orders; the bills themselves need “See bills”
    var bdb = await billsDb(); var low = await floor(); var openBills = can('books') && can('bills'); var facts = await loadOrderBills(bdb, r.source, true); var row = Array.from(facts.rows.values()).filter(function (x) { return String(x.id) === String(r.id); })[0]; if (!row) { return 'The shipping cost of this order could not be read.'; }
    looked('the shipping, trucking and other vendor bills'); var partners = new Map([[row.id, row]]); partners.forEach(function (p) { var m = facts.matched.get(p.id); (m ? m.freight.concat(m.trucking) : []).forEach(function (bill) { bill.releases.forEach(function (x) { if (!partners.has(x.rowId) && facts.rows.get(x.rowId)) { partners.set(x.rowId, facts.rows.get(x.rowId)); } }); }); });
    await loadTerms(bdb, Array.from(partners.values()), low || null); var answers = await readAnswers(db);
    var costs = orderShippingCosts(row, { matched: facts.matched, rows: facts.rows, floor: low || null }, function () { return { canOpenBills: openBills, canLeave: false, answerText: answerLine, answerFor: function (id, a, e) { return currentAnswer({ billCents: a, estimateCents: e }, answers.byBill[id]); } }; });
    var shown = openBills ? costs.lanes.reduce(function (a, l) { return a.concat(l.bills); }, []).concat(costs.others) : []; var ids = uniq(shown.map(function (x) { return x.id; })); var paid = {}; var extra = [];
    if (ids.length) { (await readIn(bdb, 'vendor_bill_payments', 'id, bill_id, amount, voided', 'bill_id', ids)).forEach(function (p) { if (p.voided !== true) { paid[p.bill_id] = (paid[p.bill_id] || 0) + cents(p.amount); } });
      extra = (await readIn(bdb, 'vendor_bill_lines', 'id, bill_id, line_no, description, qty, unit, unit_price, amount', 'bill_id', ids)).sort(function (x, y) { return (x.line_no || 0) - (y.line_no || 0); }); }
    var out = { what_counts: 'A bill counts, not the amount typed in the warehouse. Expected = the price on the customer invoice or the warehouse estimate.' }; var known = costs.lanes.filter(function (l) { return l.expectedCents !== null; });
    if (costs.lanes.length) { out.parts = tables.add({ title: 'Shipping cost of ' + clean(r.release_number), business: USA, currency: 'USD', source: 'warehouse estimate and Hub bills', cols: [{ k: 'part', label: 'Part', keep: 1 }, { k: 'company', label: 'Company' }, { k: 'expected', label: 'Expected', t: 'money' }, { k: 'billed', label: 'Billed', t: 'money' }, { k: 'difference', label: 'Difference', t: 'money' }, { k: 'bill', label: 'Bill' }, { k: 'say', label: 'What the Hub says' }], rows: costs.lanes.map(function (l) { return { part: l.name, company: l.company, expected: l.expectedCents === null ? null : usd(l.expectedCents), billed: l.billedCents === null ? null : usd(l.billedCents), difference: l.differenceCents === null ? null : usd(l.differenceCents), bill: l.numbers || l.billedWords, say: clean(l.sentence, 400), _open: openBills && l.bills.length === 1 ? { bill: { kind: 'bill', id: l.bills[0].id, bill_number: l.bills[0].number } } : {} }; }) }); out.expected_total = known.length === costs.lanes.length ? usd(sum(known, function (l) { return l.expectedCents; })) : null; out.billed_total = costs.lanes.every(function (l) { return l.billedCents !== null; }) ? usd(sum(costs.lanes, function (l) { return l.billedCents; })) : null;
      var billed = costs.lanes.filter(function (l) { return l.billedCents !== null; }); var none = costs.lanes.filter(function (l) { return l.billedCents === null; });
      if (billed.length && none.length) { out.billed_so_far = usd(sum(billed, function (l) { return l.billedCents; })); } if (none.length) { out.final_cost_not_known_because = none.map(function (l) { return 'no amount yet for ' + l.name.toLowerCase() + (l.company ? ' (' + l.company + ')' : ''); }).join(', '); }
    } else { out.parts = 'No shipping or trucking cost is recorded for this order.'; }
    if (shown.length) { shown.forEach(function (x) { link(x.number, { kind: 'bill', id: x.id, bill_number: x.number }); });
      var dueOf = {}; (await readIn(bdb, 'vendor_bills', 'id, due_date', 'id', ids)).forEach(function (x) { dueOf[x.id] = day(x.due_date); });
      out.bills = tables.add({ title: 'Bills for ' + clean(r.release_number), business: USA, currency: 'USD', source: 'Hub vendor bills', cols: [{ k: 'number', label: 'Bill', keep: 1 }, { k: 'vendor', label: 'Vendor' }, { k: 'amount', label: 'Amount', t: 'money' }, { k: 'paid', label: 'Paid in the Hub', t: 'money' }, { k: 'due', label: 'Due', t: 'date' }, { k: 'checked', label: 'Checked', t: 'tag' }], rows: shown.map(function (x) { return { number: x.number, vendor: x.vendor, due: dueOf[x.id] || '', amount: x.cents === null ? null : usd(x.cents), paid: usd(paid[x.id] || 0), checked: x.checked ? 'Checked' : 'Not checked yet', _open: { number: { kind: 'bill', id: x.id, bill_number: x.number } } }; }) });
      if (extra.length) { var no = {}; shown.forEach(function (x) { no[x.id] = x.number; }); out.lines_on_these_bills = tables.add({ title: 'What the bills charge', business: USA, currency: 'USD', source: 'lines of the bills', cols: [{ k: 'number', label: 'Bill', keep: 1 }, { k: 'line', label: 'Line' }, { k: 'qty', label: 'Quantity', t: 'num' }, { k: 'amount', label: 'Amount', t: 'money' }], rows: extra.map(function (l) { return { number: no[l.bill_id], line: clean(l.description, 200), qty: l.qty === null ? null : Number(l.qty), amount: usd(cents(l.amount)) }; }) }); } }
    var odd = costs.lanes.filter(function (l) { return openBills && l.differenceCents && l.bills.length && !l.bills.some(function (x) { return extra.some(function (q) { return q.bill_id === x.id; }); }); });
    if (odd.length) { out.reason_for_the_difference = 'The Hub holds no lines for ' + odd.map(function (l) { return 'bill ' + l.numbers; }).join(' and ') + ', so no reason for the difference is recorded.'; }
    if (!openBills) { out.not_shown = withheld(['books', 'bills'], 'The bills themselves'); }
    return out;
  }
  run.shipments = async function (input) {
    var rows = (await orders()).filter(function (r) { return !writeOff(r); }); var b = can('invoices') ? await books() : null; looked(await warehouseWords()); await knowOrders(); var r = range(input); var by = input.by || 'shipped'; var notes = [];
    if (input.customer) { var w = await who(input.customer); if (!w.sure) { return notSure(w, 'shipments'); } rows = theirOrders(w, rows, b); notes = w.note.slice(); }
    var dayOf = by === 'arrival' ? function (x) { return day(x.arrival_date); } : by === 'planned' ? function (x) { return left(x) ? '' : day(x.load_date) || day(x.ship_date); } : function (x) { return left(x) ? shipDay(x) : ''; };
    if (input.place) { rows = rows.filter(function (x) { return placeOf(x) === input.place; }); }
    if (input.without_invoice) { if (!b) { return refuse(['invoices'], 'Which orders have no invoice'); } rows = rows.filter(function (x) { return !(b.byRelease[x.release_key] || []).length; }); notes.push('Only orders whose release stands on no Hub invoice. The Hub does not know whether every order needs one (a sample or a move to another store may not).'); }
    var undated = by === 'planned' ? rows.filter(function (x) { return !left(x) && !dayOf(x); }).length : 0; rows = rows.filter(function (x) { return dayOf(x) && within(dayOf(x), r); }).sort(function (x, y) { return dayOf(x) < dayOf(y) ? 1 : -1; });
    var out = { found: rows.length > 0, business: USA, notes: notes, orders_found: rows.length, counted_by: by === 'shipped' ? 'the day the order left the warehouse' : by === 'planned' ? 'the planned load date of orders that have not left' : 'the arrival date' };
    if (undated) { out.also = undated + ' more orders are not shipped and have no planned date.'; } if (!rows.length) { out.message = 'No order' + (by === 'shipped' ? ' left the warehouse' : by === 'planned' ? ' is planned' : ' arrives') + between(r) + '.'; return out; }
    var made = rows.map(function (x) { return orderRow(x, b); });
    if (input.with_pounds) { if (!can('stock')) { out.not_shown = [withheld(['stock'], 'The pounds')]; } else { var lb = poundsByRelease(await receipts()); var L = 0; var Y = 0; rows.forEach(function (x, i) { var q = lb[x.release_key]; if (q) { made[i].pounds = q.lb; made[i].yards = q.yd || null; L += q.lb; Y += q.yd; } }); out.loaded_pounds = Math.round(L); if (Y) { out.loaded_yards = Math.round(Y); } var none = made.filter(function (x) { return x.pounds === undefined; }).length; if (none) { out.no_pallets_found_for = none + ' orders'; } out.pounds_note = APART; } }
    out.orders = tables.add({ title: (by === 'shipped' ? 'Shipped' : by === 'planned' ? 'Planned to ship' : 'Arrivals') + (input.without_invoice ? ', no invoice yet' : '') + (input.customer ? ' for ' + clean(input.customer, 40) : '') + between(r), business: USA, currency: 'USD', source: await warehouseWords(), cols: ORD, rows: made.slice(0, capped(input.limit)), total_rows: rows.length });
    return out;
  };

  // ---------- the pallets (the warehouse's receipts feed, read by the server) ----------
  function receipts() { return once('receipts', async function () { var got = await readReceipts({ db: db, env: o.env, fetchImpl: o.fetchImpl, waitMs: o.deadline ? Math.max(3000, o.deadline - Date.now()) : 0, now: o.now }); looked('every pallet of the NT warehouse (' + got.receipts.length + ' receipts, read ' + timeNY(got.readAt) + ')'); return got; }); }
  run.warehouse_stock = async function (input) { await knowOrders(); return stockNow(await receipts(), input, today, tables, capped(input.limit), mem.orderByKey || null); };
  run.warehouse_receipts = async function (input) { return receiptsFound(await receipts(), input, range(input), await floor(), tables, capped(input.limit)); };
  run.order_pallets = async function (input) {
    var key = relKey(String(input.release).replace(/^(release|order)\s*/i, '')); var row = null; if (can('orders') && can('accounting')) { await knowOrders(); var hits = findOrders(await orders(), null, input.release); if (hits.length === 1) { row = hits[0]; key = row.release_key; } }
    if (!isSuper && !row) { return { found: false, message: 'No order you may see has the release “' + clean(input.release, 40) + '”.' }; }
    return orderPallets(await receipts(), key, row ? clean(row.release_number) : clean(input.release, 40), row ? orderOpen(row) : null, tables);
  };

  // ---------- vendor bills, wires, bank ----------
  function bills() { return once('bills', async function () {
    var bdb = await billsDb(); var low = await floor(); var got = await Promise.all([fetchAllPagesStrict(function (a, b) { return bdb.from('vendor_bills').select(BILL_COLS).eq('record_status', 'active').order('id').range(a, b); }), fetchAllPagesStrict(function (a, b) { return bdb.from('vendor_bill_payments').select('id, bill_id, amount, paid_date, method, voided').order('id').range(a, b); })]);
    var list = got[0].filter(function (x) { return !low || day(x.bill_date) >= low; }); var credits = await loadBillCredits(bdb, list.map(function (x) { return x.id; })); if (credits.error) { throw new Error(credits.error); }
    var pays = {}; got[1].forEach(function (p) { (pays[p.bill_id] = pays[p.bill_id] || []).push(p); });
    return list.map(function (x) { var c = (credits.byBill || {})[x.id] || 0; var bal = billOpenBalance(x, pays[x.id] || [], c); link(x.bill_number, { kind: 'bill', id: x.id, bill_number: x.bill_number }); return Object.assign({}, x, { paid: bal.paid, credited: bal.credited, open: bal.open, state: billStatus(x, pays[x.id] || [], c), pays: (pays[x.id] || []).filter(function (p) { return p.voided !== true; }) }); });
  }); }
  function vendorFilter(list, typed, field) { var names = uniq(list.map(function (x) { return clean(x[field]); })); var m = matchNames(typed, names.map(function (n) { return { name: n }; })); var ok = m.sure.map(function (x) { return x.name; }); return { ok: ok, near: m.near.map(function (x) { return x.name; }), rows: list.filter(function (x) { return ok.indexOf(clean(x[field])) >= 0; }) }; }
  run.vendor_bills = async function (input) {
    var list = await bills(); looked('the vendor bills of the Hub (' + list.length + (isSuper ? '' : ', ' + EXCLUDING_PAYROLL_NOTE) + ')'); var r = range(input); var rows = list; await knowOrders();
    if (input.vendor) { var f = vendorFilter(rows, input.vendor, 'vendor_name'); if (!f.ok.length) { return { found: false, message: 'No vendor is written like “' + clean(input.vendor, 60) + '”.', near_names: f.near }; } rows = f.rows; }
    if (input.bill_number) { var n = relKey(input.bill_number); var ex = rows.filter(function (x) { return relKey(x.bill_number) === n; }); rows = ex.length ? ex : rows.filter(function (x) { return n.length >= 3 && relKey(x.bill_number).indexOf(n) >= 0; }); }
    if (input.release) { var k = relKey(input.release); rows = rows.filter(function (x) { return [x.release_number, x.warehouse_reference, x.other_reference].some(function (t) { return splitReleases(t).some(function (s) { return s.key === k; }); }); }); }
    if (input.type) { rows = rows.filter(function (x) { return x.bill_type === input.type; }); } if (r.from || r.to) { rows = rows.filter(function (x) { return within(day(x.bill_date), r); }); }
    var st = input.status || 'all'; rows = rows.filter(function (x) { return st === 'open' ? x.open > 0.005 : st === 'overdue' ? x.open > 0.005 && day(x.due_date) && day(x.due_date) < today : st === 'paid' ? x.state === 'PAID' : st === 'disputed' ? x.disputed === true : st === 'not_checked' ? x.validation_status !== 'validated' : true; }).sort(newest('bill_date'));
    var out = { found: rows.length > 0, business: USA, bills_found: rows.length }; if (!rows.length) { out.message = 'No ' + (st === 'all' ? '' : st.replace('_', ' ') + ' ') + 'bill fits' + between(r) + '.' + (input.release ? ' A bill can be in the Hub without its release number: order_in_full finds those too, look there before you say that no bill came.' : ''); return out; }
    if (can('totals')) { var cur = {}; var longAgo = new Date(Date.parse(today + 'T12:00:00Z') - 120 * 86400000).toISOString().slice(0, 10); rows.forEach(function (x) { var c = x.currency || 'USD'; var t = cur[c] || (cur[c] = { currency: c, bills: 0, billed: 0, paid: 0, still_to_pay: 0, overdue: 0, old: 0, oldSum: 0, noDue: 0 }); t.bills++; t.billed += cents(x.total_amount); t.paid += cents(x.paid); if (x.open > 0) { t.still_to_pay += cents(x.open); if (!day(x.due_date)) { t.noDue++; } if (!x.paid && !x.credited && day(x.bill_date) && day(x.bill_date) < longAgo) { t.old++; t.oldSum += cents(x.open); } if (day(x.due_date) && day(x.due_date) < today) { t.overdue += cents(x.open); } } }); out.totals_of_all_found = Object.keys(cur).map(function (c) { var t = cur[c]; ['billed', 'paid', 'still_to_pay', 'overdue'].forEach(function (q) { t[q] = usd(t[q]); });
      if (t.noDue) { t.open_bills_without_a_due_date = t.noDue; t.about_overdue = 'Overdue counts only bills that have a due date.'; } if (t.old) { t.open_for_more_than_120_days_without_any_payment = { bills: t.old, still_to_pay: usd(t.oldSum), meaning: 'No payment was ever recorded on these old bills. They may have been paid outside the Hub; the Hub cannot tell. Say this when it is a large part of the sum.' }; }
      delete t.noDue; delete t.old; delete t.oldSum; return t; }); } else { out.not_shown = [withheld(['totals'], 'The sums')]; }
    out.bills = tables.add({ title: (st === 'all' ? 'Vendor bills' : 'Vendor bills, ' + st.replace('_', ' ')) + between(r), business: USA, currency: 'USD', source: 'Hub vendor bills', cols: [{ k: 'number', label: 'Bill', keep: 1 }, { k: 'vendor', label: 'Vendor' }, { k: 'type', label: 'Kind' }, { k: 'date', label: 'Date', t: 'date' }, { k: 'due', label: 'Due', t: 'date' }, { k: 'release', label: 'Release' }, { k: 'total', label: 'Amount', t: 'money' }, { k: 'paid', label: 'Paid', t: 'money' }, { k: 'open', label: 'Still to pay', t: 'money' }, { k: 'status', label: 'Status', t: 'tag' }], rows: rows.slice(0, capped(input.limit)).map(function (x) { var rl = releaseLink(x.release_number); return { number: clean(x.bill_number) || '(no number)', vendor: clean(x.vendor_name), type: String(x.bill_type || '').replace('_', ' '), date: day(x.bill_date), due: day(x.due_date), release: clean(x.release_number), total: usd(cents(x.total_amount)), paid: x.paid, open: Math.max(0, x.open), status: [x.disputed === true ? 'Disputed' : x.state === 'PAID' ? 'Paid' : x.state === 'PARTIAL' ? 'Partly paid' : day(x.due_date) && day(x.due_date) < today ? 'Late' : 'Not paid', x.validation_status === 'validated' ? '' : 'not checked'].filter(Boolean).join(', '), _open: Object.assign({ number: { kind: 'bill', id: x.id, bill_number: x.bill_number } }, rl ? { release: rl } : {}) }; }), total_rows: rows.length });
    if (rows.length === 1) {
      var x = rows[0]; var bdb = await billsDb(); var ln = (await readIn(bdb, 'vendor_bill_lines', 'id, bill_id, line_no, description, qty, unit, unit_price, amount', 'bill_id', [x.id])).sort(function (a, b) { return (a.line_no || 0) - (b.line_no || 0); });
      if (ln.length) { out.lines = tables.add({ title: 'Lines of bill ' + clean(x.bill_number), business: USA, currency: x.currency || 'USD', source: 'bill ' + clean(x.bill_number), cols: [{ k: 'line', label: 'Line', keep: 1 }, { k: 'qty', label: 'Quantity', t: 'num' }, { k: 'unit', label: 'Unit' }, { k: 'price', label: 'Price', t: 'num' }, { k: 'amount', label: 'Amount', t: 'money' }], rows: ln.map(function (l) { return { line: clean(l.description, 200), qty: l.qty === null ? null : Number(l.qty), unit: clean(l.unit, 20), price: l.unit_price === null ? null : Number(l.unit_price), amount: usd(cents(l.amount)) }; }) }); }
      out.payments = x.pays.length ? tables.add({ title: 'Payments of bill ' + clean(x.bill_number), business: USA, currency: x.currency || 'USD', source: 'payments recorded in the Hub', cols: [{ k: 'date', label: 'Date', t: 'date', keep: 1 }, { k: 'amount', label: 'Amount', t: 'money' }, { k: 'how', label: 'How' }], rows: x.pays.sort(newest('paid_date')).map(function (p) { return { date: day(p.paid_date) || 'no date', amount: usd(cents(p.amount)), how: clean(p.method, 40).replace(/_/g, ' ') }; }) }) : 'No payment is recorded for this bill.';
      if (x.dispute_reason) { out.dispute_reason_typed_by_a_person = clean(x.dispute_reason, 300); } if (x.original_total_amount !== null && cents(x.original_total_amount) !== cents(x.total_amount)) { out.amount_first_billed = usd(cents(x.original_total_amount)); } if (x.credited) { out.vendor_credit_used = x.credited; } if (x.paid_via) { out.paid_through = clean(x.paid_via, 60); }
    }
    return out;
  };
  var ONLY_HUB = 'Only wires that were prepared in the Hub are here. A wire that was sent straight from the bank stands in bank_lines.';
  var WIRE_WORDS = { draft: 'Being prepared', approved: 'Approved, not sent', sent: 'Sent, waiting for the bank line', attached: 'Sent, bank line attached', cancelled: 'Cancelled', reversed: 'Undone' };
  run.wires_sent = async function (input) {
    var bdb = await billsDb(); var low = await floor(); var r = range(input); var list = (await fetchAllPagesStrict(function (a, b) { return bdb.from('wire_packages').select('id, seq, payee_kind, payee_name, fee_amount, status, approved_total, sent_date, sent_at, created_at, bank_transaction_id').order('id').range(a, b); })).map(function (w) { return Object.assign({}, w, { d: day(w.sent_date) || day(w.sent_at) || day(w.created_at) }); }).filter(function (w) { return !low || w.d >= low; });
    looked('the wires prepared in the Hub (' + list.length + ')'); var rows = list; if (input.number) { rows = rows.filter(function (w) { return Number(w.seq) === Number(input.number); }); } if (r.from || r.to) { rows = rows.filter(function (w) { return within(w.d, r); }); }
    if (input.payee) { var f = vendorFilter(rows, input.payee, 'payee_name'); if (!f.ok.length) { return { found: false, message: 'No wire to a name like “' + clean(input.payee, 60) + '”' + between(r) + '.', near_names: f.near, note: ONLY_HUB }; } rows = f.rows; }
    if (!rows.length) { return { found: false, message: 'No wire fits' + between(r) + '.', note: ONLY_HUB }; }
    rows.sort(newest('d')); var show = rows.slice(0, capped(input.limit)); var lines = await readIn(bdb, 'wire_package_lines', 'id, package_id, bill_id, amount', 'package_id', show.map(function (w) { return w.id; })); var ids = uniq(lines.map(function (l) { return l.bill_id; })); var bl = ids.length ? await readIn(bdb, 'vendor_bills', 'id, bill_number, vendor_name', 'id', ids) : []; var byB = {}; bl.forEach(function (x) { byB[x.id] = x; });
    var out = { found: true, business: USA, wires_found: rows.length, note: ONLY_HUB };
    out.wires = tables.add({ title: 'Wires' + (input.payee ? ' to ' + clean(input.payee, 40) : '') + between(r), business: USA, currency: 'USD', source: 'Hub wires', cols: [{ k: 'no', label: 'Wire', keep: 1 }, { k: 'to', label: 'To' }, { k: 'date', label: 'Date', t: 'date' }, { k: 'amount', label: 'Amount', t: 'money' }, { k: 'status', label: 'Status', t: 'tag' }, { k: 'bills', label: 'Bills' }], rows: show.map(function (w) { var mine2 = lines.filter(function (l) { return l.package_id === w.id; }); return { no: 'Wire ' + w.seq, to: clean(w.payee_name), date: w.d, amount: usd(w.approved_total !== null ? cents(w.approved_total) : sum(mine2, function (l) { return cents(l.amount); }) + cents(w.fee_amount)), status: WIRE_WORDS[w.status] || clean(String(w.status).replace(/_/g, ' ')), bills: mine2.map(function (l) { return byB[l.bill_id] ? clean(byB[l.bill_id].bill_number) : ''; }).filter(Boolean).slice(0, 8).join(', ') + (mine2.length > 8 ? ' and ' + (mine2.length - 8) + ' more' : ''), _open: { no: { kind: 'wire', id: w.id } } }; }), total_rows: rows.length });
    return out;
  };
  run.bank_lines = async function (input) {
    var r = range(input); if (!input.text && input.amount === undefined && !r.from && !r.to) { r.from = new Date(Date.parse(today + 'T12:00:00Z') - 30 * 86400000).toISOString().slice(0, 10); } var low = await floor(); if (low && (!r.from || r.from < low)) { r.from = low; }
    var bdb = await billsDb(); var scope = await privateScope(db, o.userId); if (scope.error) { throw new Error(scope.error); } var words = clean(input.text, 60).replace(/[%_,()\\*]/g, ' ').split(' ').filter(Boolean).slice(0, 5);
    var rows = await fetchAllPagesStrict(function (a, b) {
      var q = bdb.from('bank_transactions').select('id, date, posted_date, name, merchant_name, direction, amount_abs, account_id, check_number, pending, review_status, classification, linked_type, wave_business_id').neq('review_status', 'duplicate'); words.forEach(function (w) { q = q.ilike('name', '%' + w + '%'); });
      if (input.amount !== undefined) { var n = Math.abs(Number(input.amount)); q = q.gte('amount_abs', n - 0.005).lte('amount_abs', n + 0.005); } if (r.from) { q = q.gte('date', r.from); } if (r.to) { q = q.lte('date', r.to); } if (input.direction) { q = q.eq('direction', input.direction); } if (!isSuper) { q = q.eq('wave_business_id', US_WAVE_BUSINESS_ID); }
      return q.order('date', { ascending: false }).order('id').range(a, b);
    });
    var reg = await db.from('wave_business_registry').select('wave_business_id, label'); var co = {}; ((reg && reg.data) || []).forEach(function (x) { co[x.wave_business_id] = String(x.label || ''); }); var acc = await db.from('plaid_accounts').select('plaid_account_id, name, mask'); var an = {}; ((acc && acc.data) || []).forEach(function (x) { an[x.plaid_account_id] = '…' + String(x.mask || '').slice(-4); });
    rows = dropPrivate(rows, scope).filter(function (t) { return !/egypt/i.test(co[t.wave_business_id] || ''); }); looked('the bank lines in the Hub (USA side)' + between(r));
    var starts = wordStarts(words); var hit = rows.filter(function (t) { return starts(t.name); }); var inside = rows.length - hit.length; if (hit.length || !words.length) { rows = hit; } // a short name is not the middle of a longer word
    if (!rows.length) { return { found: false, message: 'No bank line fits' + between(r) + '.' }; }
    function side(d) { return usd(sum(rows.filter(function (t) { return t.direction === d; }), function (t) { return cents(t.amount_abs); })); } function company(t) { return !t.wave_business_id ? 'not set' : /^nextrade/i.test(co[t.wave_business_id] || '') ? 'Nextrade' : /^rtm/i.test(co[t.wave_business_id] || '') ? 'RTM' : t.wave_business_id === US_WAVE_BUSINESS_ID ? 'KTC' : clean(co[t.wave_business_id], 40); }
    var out = { found: true, business: USA, lines_found: rows.length, warning: 'A bank line alone never proves that an invoice or a bill is paid.' }; if (words.length && !hit.length) { out.only_inside_other_words = 'The words stand only inside other words of these lines; they are probably about something else.'; } else if (inside) { out.left_out = inside + ' lines where the words stand only inside other words'; } if (can('totals')) { out.total_in = side('in'); out.total_out = side('out'); }
    out.lines = tables.add({ title: 'Bank lines' + (words.length ? ' “' + words.join(' ') + '”' : '') + between(r), business: USA, currency: 'USD', source: 'bank lines in the Hub', cols: [{ k: 'date', label: 'Date', t: 'date', keep: 1 }, { k: 'text', label: 'Bank line' }, { k: 'in', label: 'In', t: 'money' }, { k: 'out', label: 'Out', t: 'money' }, { k: 'account', label: 'Account' }, { k: 'company', label: 'Company' }], rows: rows.slice(0, capped(input.limit)).map(function (t) { var a = usd(cents(t.amount_abs)); return { date: day(t.posted_date) || day(t.date), text: hideAccounts(clean(t.name || t.merchant_name, 260)) + (t.pending ? ' (pending)' : ''), in: t.direction === 'in' ? a : null, out: t.direction === 'out' ? a : null, account: an[t.account_id] || '', company: company(t) }; }), total_rows: rows.length });
    return out;
  };

  // ---------- Egypt, on its own ----------
  run.egypt_records = async function (input) {
    var L = EGYPT_LISTS[input.list]; if (!L) { return { found: false, message: 'Unknown Egypt list.' }; }
    var sc = o.scope || {}; if (sc[L[0]] !== true) { refusals.push('Egypt ' + input.list); return { refused: true, message: 'Egypt ' + (input.list === 'cash' ? 'treasury lines' : input.list.replace('_', ' ')) + ' are not shown: this needs the Egypt “Treasury” switch' + (L[1] === 'Treasury' ? '' : ' and “' + L[1] + '”') + ' (Settings). Nothing was read.' }; }
    var low = await floor(); var r = range(input); if (low && (!r.from || r.from < low)) { r.from = low; } var lim = capped(input.limit); var no = clean(input.order_number, 40); var text = clean(input.text, 60).replace(/[%_,()\\*]/g, ' ').trim();
    function read(table, cols, more) { return fetchAllPagesStrict(function (a, b) { return more(db.from(table).select(cols)).order('id').range(a, b); }); }
    function named(rows, fields) { if (!input.name) { return { rows: rows }; } var best = matchNames(input.name, uniq(rows.map(function (x) { return fields.map(function (f) { return clean(x[f]); }).filter(Boolean).join(' | '); })).map(function (n) { return { name: n, names: n.split(' | ') }; })); var ok = best.sure.map(function (x) { return x.name; }); if (!ok.length) { return { rows: [], near: best.near.map(function (x) { return x.name; }) }; } function nm(x) { return fields.map(function (f) { return clean(x[f]); }).filter(Boolean).join(' | '); }
      return { rows: rows.filter(function (x) { return ok.indexOf(nm(x)) >= 0; }), names: ok, close: best.near.slice(0, 5).map(function (n) { return { name: n.name, rows: rows.filter(function (x) { return nm(x) === n.name; }) }; }) }; }
    function dated(q, f) { if (r.from) { q = q.gte(f, r.from); } if (r.to) { q = q.lte(f, r.to); } return q; }
    function answer(got, what, title, cols, make, extra) { looked('the Egypt ' + what + between(r)); var rows = got.rows; if (!rows.length) { return { found: false, business: EGYPT, message: 'No Egypt ' + what + (input.name ? ' for “' + clean(input.name, 60) + '”' : '') + ' fits.', near_names: got.near || [] }; } return Object.assign({ found: true, business: EGYPT, currency: 'EGP', rows_found: rows.length, names_matched: (got.names || []).slice(0, 5) }, extra ? extra(rows) : {}, got.close && got.close.length ? { other_spellings_not_counted_above: got.close.map(function (c) { return Object.assign({ name: c.name, rows: c.rows.length }, extra ? extra(c.rows) : {}); }), about_other_spellings: 'In Egypt one customer can stand under an English and an Arabic spelling. These names are close but NOT in the figures above. If one could be the same customer, say so with its own figure and ask; never add them up.' } : {}, { list: tables.add({ title: 'Egypt: ' + title + between(r), business: EGYPT, currency: 'EGP', source: 'Egypt ' + what, cols: cols, rows: rows.slice(0, lim).map(make), total_rows: rows.length }) }); }
    function add(f) { return function (x) { return cents(x[f]); }; }
    if (input.list === 'orders') {
      var inv = await read('invoices', 'id, order_number, customer_name, customer_name_en, invoice_date, total_amount, total_collected, outstanding, sales_rep, release_number', function (q) { q = dated(q, 'invoice_date'); return no ? q.eq('order_number', no) : q; }); if (input.only_open) { inv = inv.filter(function (x) { return Number(x.outstanding) > 0.005; }); } inv.sort(newest('invoice_date')); inv.slice(0, 200).forEach(function (x) { var n = clean(x.order_number); if (/[A-Za-z]/.test(n)) { link(n, { kind: 'egypt_invoice', id: x.id }); } });
      return answer(named(inv, ['customer_name', 'customer_name_en']), 'orders', 'orders', [{ k: 'no', label: 'Order', keep: 1 }, { k: 'customer', label: 'Customer' }, { k: 'date', label: 'Date', t: 'date' }, { k: 'total', label: 'Total', t: 'money' }, { k: 'paid', label: 'Collected', t: 'money' }, { k: 'open', label: 'Open', t: 'money' }, { k: 'rep', label: 'Sales person' }], function (x) { return { no: clean(x.order_number), customer: clean(x.customer_name_en || x.customer_name), date: day(x.invoice_date), total: usd(cents(x.total_amount)), paid: usd(cents(x.total_collected)), open: usd(cents(x.outstanding)), rep: clean(x.sales_rep, 60), _open: { no: { kind: 'egypt_invoice', id: x.id } } }; }, function (rows) { return { totals_of_all_found: { currency: 'EGP', invoiced: usd(sum(rows, add('total_amount'))), collected: usd(sum(rows, add('total_collected'))), open: usd(sum(rows, function (x) { return Math.max(0, cents(x.outstanding)); })) } }; });
    }
    if (input.list === 'order_lines') {
      var its = await read('invoice_items', 'id, order_number, product_code, description, description_en, quantity, unit_price, line_total, uom, created_at', function (q) { return no ? q.eq('order_number', no) : q; }); if (text) { var tw = text.toLowerCase().split(' ').filter(Boolean); its = its.filter(function (x) { var h = (String(x.description || '') + ' ' + String(x.description_en || '') + ' ' + String(x.product_code || '')).toLowerCase(); return tw.every(function (w) { return h.indexOf(w) >= 0; }); }); }
      return answer({ rows: its }, 'order lines', 'order lines', [{ k: 'no', label: 'Order', keep: 1 }, { k: 'product', label: 'Product line' }, { k: 'qty', label: 'Quantity', t: 'num' }, { k: 'unit', label: 'Unit' }, { k: 'price', label: 'Price', t: 'num' }, { k: 'amount', label: 'Amount', t: 'money' }], function (x) { return { no: clean(x.order_number), product: clean(x.description_en || x.description || x.product_code), qty: Number(x.quantity) || 0, unit: clean(x.uom, 20), price: Number(x.unit_price) || 0, amount: usd(cents(x.line_total)) }; }, function (rows) { return { sum_of_all_lines: usd(sum(rows, add('line_total'))) }; });
    }
    if (input.list === 'cash') {
      var tr = await read('treasury', 'id, transaction_date, order_number, description, description_en, cash_in, cash_out, bank_in, bank_out, category, currency, is_bank_placeholder', function (q) { q = dated(q, 'transaction_date'); return no ? q.eq('order_number', no) : q; }); tr = tr.filter(function (x) { return x.is_bank_placeholder !== true && (x.currency || 'EGP') === 'EGP'; });
      var cw = (text + ' ' + clean(input.name, 60)).trim().toLowerCase().split(' ').filter(Boolean); if (cw.length) { tr = tr.filter(function (x) { var h = (String(x.description || '') + ' ' + String(x.description_en || '') + ' ' + String(x.category || '')).toLowerCase(); return cw.every(function (w) { return h.indexOf(w) >= 0; }); }); } tr.sort(newest('transaction_date'));
      return answer({ rows: tr }, 'treasury lines', 'treasury', [{ k: 'date', label: 'Date', t: 'date', keep: 1 }, { k: 'what', label: 'Description' }, { k: 'in', label: 'Cash in', t: 'money' }, { k: 'out', label: 'Cash out', t: 'money' }, { k: 'bin', label: 'Bank in', t: 'money' }, { k: 'bout', label: 'Bank out', t: 'money' }, { k: 'cat', label: 'Category' }, { k: 'no', label: 'Order' }], function (x) { return { date: day(x.transaction_date), what: hideAccounts(clean(x.description_en || x.description, 120)), in: Number(x.cash_in) ? usd(cents(x.cash_in)) : null, out: Number(x.cash_out) ? usd(cents(x.cash_out)) : null, bin: Number(x.bank_in) ? usd(cents(x.bank_in)) : null, bout: Number(x.bank_out) ? usd(cents(x.bank_out)) : null, cat: clean(x.category, 60), no: clean(x.order_number, 40) }; }, function (rows) { return { totals_of_all_found: { currency: 'EGP', cash_in: usd(sum(rows, add('cash_in'))), cash_out: usd(sum(rows, add('cash_out'))), bank_in: usd(sum(rows, add('bank_in'))), bank_out: usd(sum(rows, add('bank_out'))) } }; });
    }
    if (input.list === 'checks') {
      var ck = await read('checks', 'id, customer_name, customer_name_en, order_number, amount, check_date, due_date, collection_date, status, check_number, bank_name', function (q) { q = dated(q, 'check_date'); return no ? q.eq('order_number', no) : q; }); if (input.only_open) { ck = ck.filter(function (x) { return x.status !== 'collected'; }); } ck.sort(newest('check_date'));
      return answer(named(ck, ['customer_name', 'customer_name_en']), 'checks', 'checks', [{ k: 'customer', label: 'Customer', keep: 1 }, { k: 'amount', label: 'Amount', t: 'money' }, { k: 'date', label: 'Check date', t: 'date' }, { k: 'status', label: 'Status', t: 'tag' }, { k: 'collected', label: 'Collected', t: 'date' }, { k: 'no', label: 'Order' }], function (x) { return { customer: clean(x.customer_name_en || x.customer_name), amount: usd(cents(x.amount)), date: day(x.check_date), status: clean(x.status, 30), collected: day(x.collection_date), no: clean(x.order_number, 40) }; }, function (rows) { return { total: usd(sum(rows, add('amount'))) }; });
    }
    if (input.list === 'debts') { var db1 = await read('debts', 'id, customer_name, customer_name_en, debtor_name_en, total_debt, updated_at', function (q) { return q; }); return answer(named(db1, ['customer_name', 'customer_name_en', 'debtor_name_en']), 'debts', 'debts', [{ k: 'who', label: 'Who', keep: 1 }, { k: 'debt', label: 'Debt', t: 'money' }], function (x) { return { who: clean(x.debtor_name_en || x.customer_name_en || x.customer_name), debt: usd(cents(x.total_debt)) }; }, function (rows) { return { total: usd(sum(rows, add('total_debt'))) }; }); }
    var cu = await read('customers', 'id, name, name_en, name_ar, group_name, industry, city, status, assigned_rep, last_contact_date', function (q) { return q; });
    return answer(named(cu, ['name', 'name_en', 'name_ar']), 'customers', 'customers', [{ k: 'name', label: 'Customer', keep: 1 }, { k: 'group', label: 'Group' }, { k: 'industry', label: 'Industry' }, { k: 'city', label: 'City' }, { k: 'status', label: 'Status', t: 'tag' }, { k: 'last', label: 'Last contact', t: 'date' }], function (x) { return { name: clean(x.name_en || x.name), group: clean(x.group_name, 60), industry: clean(x.industry, 60), city: clean(x.city, 60), status: clean(x.status, 30), last: day(x.last_contact_date) }; });
  };

  function refuse(keys, what) { var m = missing(ctx, keys); refusals.push(what); return { refused: true, message: what + ' cannot be shown to this person: needs ' + andWords(m.length ? m : keys.map(needWords)) + ' (Settings). Nothing was read.' }; }
  var WHAT = TOOL_WHAT;
  // the reason in plain words when the Hub wrote it itself; the words of the database stay in the server's log
  function why(e) { var m = clean(e && e.message, 200); return /warehouse/i.test(m) && !/page \d|column|relation|permission denied/i.test(m) ? ': ' + m.replace(/\.$/, '') : ''; }
  return {
    today: today, tables: tables.list, lookedIn: lookedIn, links: links, refusals: refusals,
    // → { content, is_error }. Never throws: a failed read is told as failed, never as "nothing found".
    run: async function (name, input) {
      var i = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
      if (!run[name] || !Object.prototype.hasOwnProperty.call(TOOL_NEEDS, name)) { return { content: JSON.stringify({ error: 'There is no tool with this name.' }), is_error: true }; }
      try {
        var need = TOOL_NEEDS[name]; var out = need.every(can) ? await run[name](i) : refuse(need, WHAT[name] || 'This');
        return { content: JSON.stringify(out), is_error: false };
      } catch (e) {
        console.warn('[ask] look-up ' + name + ' failed: ' + ((e && e.message) || e));
        return { content: JSON.stringify({ error: (WHAT[name] || 'This') + ' could not be read just now' + why(e) + '. Say that it could not be read. Do not say that nothing was found.' }), is_error: true };
      }
    }
  };
}
var USA_SIDE = 'US';
export { SURE, NEAR };
