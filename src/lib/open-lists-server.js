// v55.83-AKZ — the daily lists of work that is still open, server side: what is on a list right now (for the box on the screen,
// /api/open-lists), and ringing the two that belong to the Hub from the 10-minute job (alert-watch-server.js). The lists of the owner's own
// alerts ring in own-alerts-server.js. The rules and the words are in open-lists.js.
// Nothing here changes an invoice, a bill or an order. What cannot be read rings nothing: it is looked at again 10 minutes later.
// SWC-safe: var + string concatenation only.
import { MARKS_TABLE, DAY_FROM_HOUR, alertRow, whoGets } from './alert-rules';
import { canGet, mayHave, assignedJobs } from './alert-rules-server';
import { MORNING_TO_HOUR, dayOf, isSunday, dueWords } from './ticket-reminders';
import { MESSAGES_LIST, openListOf, isOwnList, openMark, OLD_BILLS_LIST, billDays, daysWords, newBills, oldBills, realEntry, unattached, openTitle, openPush, agoWords } from './open-lists';
import { readIn } from './work-quality-server';
import { loadPayrollBills } from './payroll-bills';
import { ownOpenNow } from './own-alerts-server';
import { ownNeeds, NOTS } from './own-alerts';
import { OWN_SAYS, POINTS } from './alert-point';
import { messagesListFor } from './message-morning-server'; // v55.83-ALI
import { etDateStr, etHour } from './et-time';

var PAGE = 1000; var PAGES = 10;
var INVOICE_COLS = 'id, order_number, customer_name, customer_name_en, invoice_date, total_amount, outstanding, total_collected, created_at';
var BILL_COLS = 'id, vendor_name, bill_number, bill_date, currency, total_amount, release_number, created_at, validation_status, disputed';
async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'error' } }; } }
function dayIn(iso) { return etDateStr(new Date(iso)); }
async function pages(make) { // null = it could not be read, or not all of it
  var out = [];
  for (var i = 0; i < PAGES; i++) {
    var r = await ask(make().order('id', { ascending: true }).range(i * PAGE, i * PAGE + PAGE - 1));
    if (r.error || !Array.isArray(r.data)) { return null; }
    out = out.concat(r.data);
    if (r.data.length < PAGE) { return out; }
  }
  return null;
}

// The Egypt invoices with no transaction: { invoices, checks: { invoice id: true } }, or null when that is not known.
export async function egyptOpen(db, today) {
  try {
    var all = await pages(function () { return db.from('invoices').select(INVOICE_COLS); });
    if (!all) { return null; }
    var maybe = unattached(all, {}, today, dayIn); // most invoices are out already: only the rest is looked up
    if (!maybe.length) { return { invoices: [], checks: {} }; }
    var ids = new Set(maybe.map(function (v) { return v.id; }));
    var got = await Promise.all([
      readIn(ids, function (part) { return db.from('treasury').select('id, linked_invoice_id, dedup_sibling_id, description').in('linked_invoice_id', part).order('id'); }, 60),
      readIn(ids, function (part) { return db.from('egypt_bank_transactions').select('id, matched_invoice_id, deleted_at').in('matched_invoice_id', part).order('id'); }, 60),
      readIn(ids, function (part) { return db.from('checks').select('id, invoice_id, status').in('invoice_id', part).order('id'); }, 60),
    ]);
    var attached = {}; var checks = {};
    got[0].filter(realEntry).forEach(function (t) { attached[t.linked_invoice_id] = true; });
    got[1].forEach(function (b) { if (!b.deleted_at) { attached[b.matched_invoice_id] = true; } });
    got[2].forEach(function (c) { if (c.status !== 'bounced') { checks[c.invoice_id] = true; } });
    return { invoices: unattached(maybe, attached, today, dayIn), checks: checks };
  } catch (e) { return null; }
}
// The bills entered the day before that are not validated yet, or null. Payroll bills are never on it.
export async function billsOpen(db, today) {
  var from = new Date(billDays(today).from + 'T00:00:00Z').toISOString(); // midnight in London is the evening before in New York: a little more than needed is read
  var got = await Promise.all([pages(function () { return db.from('vendor_bills').select(BILL_COLS).eq('record_status', 'active').gte('created_at', from); }), loadPayrollBills(db)]);
  if (!got[0] || !got[1] || got[1].error || !got[1].ids) { return null; }
  return newBills(got[0], got[1].ids, today, dayIn);
}

// v55.83-AMQ — every active bill that is not validated, in its two lists: { fresh: the day before, old: all the older ones }, or null when that is not known.
export async function billsBoth(db, today) {
  var got = await Promise.all([pages(function () { return db.from('vendor_bills').select(BILL_COLS).eq('record_status', 'active').or('validation_status.is.null,validation_status.neq.validated'); }), loadPayrollBills(db)]);
  if (!got[0] || !got[1] || got[1].error || !got[1].ids) { return null; }
  return { fresh: newBills(got[0], got[1].ids, today, dayIn), old: oldBills(got[0], got[1].ids, today, dayIn) };
}
// Who gets the list of Egypt invoices or of bills now: [ids], or null when it is not known. The people chosen in Alerts & messages, else the person with that job.
export async function peopleOf(db, kind, rule, known) {
  var row = alertRow(kind); var jobs = known === undefined ? await assignedJobs(db) : known;
  if (!jobs && !rule.people) { return null; } // who has this work could not be read
  var base = jobs && jobs[row.job] ? [jobs[row.job]] : [];
  var may = await mayHave(db, row.needs, (rule.people || []).concat(base));
  return may ? whoGets(kind, rule, base.filter(function (id) { return may[id] === true; }), { may: may }).people : null;
}

// THE MORNING of the two lists that belong to the Hub. Answers how many went out. ring(mark, to, push) = ringOnce of the job.
export async function openMorning(db, rules, now, ring, tooLate) {
  var hour = etHour(new Date(now)); var today = etDateStr(new Date(now));
  if (hour < DAY_FROM_HOUR || hour >= MORNING_TO_HOUR) { return 0; }
  var kinds = ['egypt_invoices', 'bills_new'].filter(function (k) { return rules[k] && rules[k].on && !(k === 'bills_new' && isSunday(today)); });
  if (!kinds.length) { return 0; }
  var m = await ask(db.from(MARKS_TABLE).select('mark').in('mark', kinds.map(function (k) { return openMark(openListOf(k), today); })).limit(kinds.length));
  if (m.error || !Array.isArray(m.data)) { return 0; }
  var did = {}; m.data.forEach(function (r) { did[r.mark] = true; });
  kinds = kinds.filter(function (k) { return !did[openMark(openListOf(k), today)]; });
  if (!kinds.length) { return 0; }
  var jobs = await assignedJobs(db); var n = 0;
  for (var i = 0; i < kinds.length && !tooLate(); i++) {
    var kind = kinds[i]; var list = openListOf(kind); var to = await peopleOf(db, kind, rules[kind], jobs);
    if (!to || !to.length) { continue; }
    var open = list === 'egypt' ? await egyptOpen(db, today) : await billsOpen(db, today);
    var count = !open ? 0 : list === 'egypt' ? open.invoices.length : open.length;
    if (!count || tooLate()) { continue; }
    if (await ring({ mark: openMark(list, today), what: kind, subject: 'DAILY:' + list }, to, openPush(kind, list, count, list === 'bills' ? { days: daysWords(billDays(today)) } : null))) { n++; }
  }
  return n;
}
// Nobody opened a list in 2 hours: which of these lists still have something in them? { subject: true }, or null when it could not be read.
export async function dailyStillOpen(db, subjects, now) {
  var today = etDateStr(new Date(now)); var out = {};
  if (subjects.indexOf('DAILY:egypt') !== -1) { var e = await egyptOpen(db, today); if (e && e.invoices.length) { out['DAILY:egypt'] = true; } }
  if (subjects.indexOf('DAILY:bills') !== -1) { var b = await billsOpen(db, today); if (b && b.length) { out['DAILY:bills'] = true; } }
  return out;
}

// ── the box on the screen
function money(v, currency) { return (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (currency || 'USD'); }
function monthWords(day) { return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(day + 'T12:00:00Z')); }
function etWords(ms) { return dueWords(etDateStr(new Date(ms))); }
function cut(v, n) { return String(v || '').replace(/\s+/g, ' ').trim().substring(0, n); }
var ORDER_START = { load_date: 'Load date typed ', loading: 'Loading day ', shipped: 'Shipped ' };
// The records of one of the owner's own alerts as rows (own = { rule, group, items }).
export function ownRows(own, today) {
  var group = own.group; var point = OWN_SAYS[NOTS[own.rule.not].say] || ''; // the question of this list, for the top of the order page
  return own.items.map(function (i) {
    var since = etDateStr(new Date(i.late || i.by)); var order = String(i.url || '').match(/^\/\?order=([1-9][0-9]{0,9})$/); var bill = String(i.ref).match(/^b([0-9a-f-]{36})$/i);
    return { id: i.ref, kind: group === 'bill' ? 'bill' : 'order', open: order ? order[1] : bill ? bill[1].toLowerCase() : '', point: POINTS[point] ? point : '', why: POINTS[point] ? POINTS[point].say.replace(/\.$/, '') : '', no: cut(String(i.label).replace(/^(Order|Bill) /, ''), 60),
      what: group === 'bill' ? 'Entered ' + etWords(i.start) : i.early ? 'Load date was already in on ' + etWords(i.start) : ORDER_START[own.rule.when] + etWords(own.rule.when === 'shipped' ? i.start - 1000 : i.start), loads: i.loads || undefined, note: i.count > 0 ? i.count + (i.count === 1 ? ' box' : ' boxes') + ' still open' : '',
      amount: '', group: '', mark: i.loads ? i.loads.charAt(0).toUpperCase() + i.loads.substring(1) : since >= today ? 'Late today' : agoWords(since, today) + ' late' };
  });
}
// One list as this person may read it: { ok, list, today, title, under, rows } or { ok: false, why }. ctx = the person's rights, me = the
// signed-in person: the list of messages is that person's own and nobody else's.
export async function openListFor(db, ctx, list, nowMs, me) {
  var today = etDateStr(new Date(nowMs)); var no = function (why) { return { ok: false, why: why }; };
  if (isOwnList(list)) {
    var own = await ownOpenNow(db, list, nowMs, function (rule) { return canGet(ownNeeds(rule), ctx); });
    if (!own.ok) { return no(own.why); }
    return { ok: true, list: list, today: today, title: openTitle(list, own.items.length, { not: own.rule.not, group: own.group }), under: '', rows: ownRows(own, today) };
  }
  if (list === MESSAGES_LIST) { return canGet('work', ctx) ? messagesListFor(db, me, nowMs) : no('not_yours'); }
  if (list === 'egypt') {
    if (!canGet('egypt', ctx)) { return no('not_yours'); }
    var e = await egyptOpen(db, today);
    if (!e) { return no('read'); }
    return { ok: true, list: list, today: today, title: openTitle(list, e.invoices.length), under: '', rows: e.invoices.map(function (v) {
      var day = dayOf(v.invoice_date);
      return { id: String(v.id).toLowerCase(), kind: 'invoice', open: String(v.id).toLowerCase(), no: cut(v.order_number, 40) || 'No number', what: cut(v.customer_name || v.customer_name_en, 120) || 'No customer', note: (day ? 'Dated ' + dueWords(day) : 'No date') + (e.checks[v.id] ? ' · a check is on file' : ''),
        amount: money(v.outstanding === null || v.outstanding === undefined ? v.total_amount : v.outstanding, 'EGP'), group: day ? day.substring(0, 4) : 'No date', mark: day ? agoWords(day, today) : '' };
    }) };
  }
  if (list === 'bills' || list === OLD_BILLS_LIST) {
    if (!canGet('bills', ctx)) { return no('not_yours'); }
    var older = list === OLD_BILLS_LIST; var b = older ? await billsBoth(db, today) : await billsOpen(db, today); if (older && b) { b = b.old; }
    if (!b) { return no('read'); }
    return { ok: true, list: list, today: today, title: openTitle(list, b.length), under: older ? 'The newest first' : 'Entered ' + daysWords(billDays(today)), rows: b.map(function (x) {
      var in9 = older && x.created_at ? dayIn(x.created_at) : '';
      return { id: String(x.id).toLowerCase(), kind: 'bill', open: String(x.id).toLowerCase(), no: cut(x.bill_number, 40) || 'No number', what: cut(x.vendor_name, 120) || 'No vendor', note: [x.release_number ? 'Release ' + cut(x.release_number, 60) : '', x.bill_date ? 'Dated ' + dueWords(dayOf(x.bill_date)) : ''].filter(Boolean).join(' · '),
        amount: money(x.total_amount, cut(x.currency, 6)), group: in9 ? 'Entered in ' + monthWords(in9) : '', mark: in9 ? agoWords(in9, today) + ' old' : 'Not validated' };
    }) };
  }
  return no('bad');
}
