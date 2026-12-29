// v55.83-AKP — the record of a problem, and the Hub's own check of the original issue (the rules: problem-check.js). Max 26 Dec 2026: "Only
// when recipient checks solved then you will go and check. Otherwise every 3 hours."
//   checkOnPress   somebody pressed "It is solved": the order is looked at now, in the Warehouse
//   checkProblems  every 3 hours (job=problems of the order monitor): each open problem that came from a check, as the Hub last saw its order
// v55.83-AKR: a bill is read in the Hub itself, so it is always seen as it is now. No Warehouse is asked for it.
// It only reads, and adds a line to the add-only record when the issue is gone. SWC-safe: var + string concatenation only.
import { createHash } from 'crypto';
import { PROBLEM_KINDS, PROBLEM_SOLVED, problemNow, newestOf, peopleList } from './chat-problem';
import { issuesIn, cleanCheck, checkState } from './problem-check';
import { goneNow } from './chat-removed-server'; // v55.83-AMF
import { lineGone } from './chat-removed';
import { releasesOf } from './order-lifecycle';
import { readAnswers, addInvoiceEstimates, markExtras } from './bill-extra-server'; // v55.83-AKR: a message written from a bill

var ALERT_RECORD = 'hub_loop_events'; // the same add-only record as chats-server.js
export var CHECK_DAYS = 60;      // a problem older than this is not looked at by itself any more; pressing the button always works
export var LOOK_WAIT_MS = 40000; // the Warehouse gets this long when somebody waits for the answer
async function ask(q) { try { var r = await q; return r && !r.error && Array.isArray(r.data) ? r.data : null; } catch (e) { return null; } }
function low(v) { return String(v || '').toLowerCase(); }

// one step per state: the same press twice, or two people pressing the same thing at once, is written down once
export function problemOnce(kind, chatId, person, last) { return createHash('sha256').update('chat-problem|' + kind + '|' + low(chatId) + '|' + low(person) + '|' + last).digest('hex'); }
// person = one, or a list when several are responsible (v55.83-AME): then the record keeps people, and person = the first of them
// more = what else is kept: { check } with 'on', { hub: true } when the Hub saw that it is solved, { boss: true } when a super admin said so
export function problemRow(kind, chatId, me, person, last, more) {
  var who = peopleList(person);
  return { subject: 'CHAT:' + low(chatId), kind: kind, actor_id: me, person_id: me, token_hash: problemOnce(kind, chatId, who.slice().sort().join(','), last), data: Object.assign(who.length ? { person: who[0] } : {}, who.length > 1 ? { people: who } : {}, more || {}) };
}
// the lines of the record as chat-problem.js wants them
export function problemLines(rows) {
  return (rows || []).filter(function (r) { return r && PROBLEM_KINDS.indexOf(r.kind) !== -1; }).map(function (r) { var d = r.data || {}; return { id: r.id, subject: r.subject, kind: r.kind, person_id: r.person_id, at: r.at, person: d.person, people: Array.isArray(d.people) ? d.people : null, check: cleanCheck(d.check), hub: d.hub === true, boss: d.boss === true }; });
}
// The issue the newest message from the page of an order, or from a bill, is about. undefined = could not be read, null = this conversation has none.
export async function issueOf(db, chatId) {
  var l = await ask(db.from('hub_chat_lines').select('id, body').eq('chat_id', chatId).eq('kind', 'text').ilike('body', '%/?%=%').order('id', { ascending: false }).limit(10));
  var gone = l && l.length ? await goneNow(db) : null; if (!l || (l.length && !gone)) { return undefined; }
  l = l.filter(function (x) { return !lineGone(gone, x.id); }); // a message that was deleted is about nothing any more
  for (var i = 0; i < l.length; i++) { var c = issuesIn(l[i].body); if (c) { return Object.assign(c, { line: Number(l[i].id) }); } }
  return null;
}

// The bills as they are now: { its id: { status, validated, extra } } (problem-check.js billIssueNow). null = not known now.
export async function billsSeen(db, checks) {
  var ids = checks.map(function (c) { return c.bill; }).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  if (!ids.length) { return {}; }
  var rows = await ask(db.from('vendor_bills').select('*').in('id', ids).limit(200));
  if (!rows) { return null; }
  var by = {}; ids.forEach(function (id) { by[id] = { status: 'gone' }; });
  rows.forEach(function (b) { by[low(b.id)] = { status: (b.record_status || 'active') === 'active' ? 'active' : b.record_status === 'void' ? 'void' : 'gone', validated: b.validation_status === 'validated' }; });
  var asked = rows.filter(function (b) { return by[low(b.id)].status === 'active' && checks.some(function (c) { return c.bill === low(b.id) && c.keys.indexOf('bill_extra') !== -1; }); });
  if (asked.length) {
    try {
      await addInvoiceEstimates(db, asked);
      for (var i = 0; i < asked.length; i++) {
        var b = asked[i]; var read = await readAnswers(db, b.id); if (b.estimate_unread || !read.ready) { continue; }
        markExtras([b], read); by[low(b.id)].extra = !b.extra ? 'none' : b.extra.answer ? 'answered' : 'asked';
      }
    } catch (e) { /* then who paid the extra is not known now */ }
  }
  return by;
}
// The orders as the Hub last saw them: { look: when, by: { '1724': { stage, load, … } } }. An order that is not in it was never seen. null = not known now.
export async function ordersSeen(db, checks) {
  var ids = checks.map(function (c) { return c.order; }).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  if (!ids.length) { return { look: 0, by: {} }; }
  var paper = checks.some(function (c) { return c.order && c.keys.some(function (k) { return k === 'invoice' || k === 'invoice_docs'; }); });
  var got = await Promise.all([
    ask(db.from('work_order_looks_32').select('seen_at').order('seen_at', { ascending: false }).limit(1)),
    ask(db.from('work_order_facts_32').select('order_id, fact, seen_at, value').in('order_id', ids).order('seen_at', { ascending: true }).limit(1000)),
    paper ? ask(db.from('work_delivery_24').select('order_id, doc_value, doc_state, invalidated').in('order_id', ids)) : [],
    paper ? ask(db.from('warehouse_reference_index_24').select('order_id, release').in('order_id', ids)) : [],
  ]);
  if (got.some(function (g) { return !g; })) { return null; }
  var by = {};
  got[1].forEach(function (f) { (by[String(f.order_id)] = by[String(f.order_id)] || {})[f.fact] = f.value; }); // the oldest first, so the newest stays
  got[2].forEach(function (d) { var o = by[String(d.order_id)]; if (o && d.invalidated !== true) { o.docs = d.doc_value === 'yes' || d.doc_value === 'na' ? 'yes' : d.doc_value === 'no' || d.doc_state === 'pending' || d.doc_state === 'overdue' ? 'no' : null; } });
  for (var i = 0; i < got[3].length; i++) {
    var o = by[String(got[3][i].order_id)]; var rel = String(got[3][i].release || '').trim();
    if (!o || !/^[0-9A-Za-z-]{4,40}$/.test(rel)) { continue; }
    var inv = await ask(db.from('accounting_invoices').select('release_number, po_so_number, record_status, approval_status').or('release_number.ilike.%' + rel + '%,po_so_number.ilike.%' + rel + '%').limit(50));
    if (!inv) { return null; }
    var key = releasesOf(rel)[0];
    var mine = inv.filter(function (v) { return (v.record_status || 'active') === 'active' && releasesOf(v.release_number).concat(releasesOf(v.po_so_number)).indexOf(key) !== -1; });
    o.invoice = mine.some(function (v) { return v.approval_status === 'approved'; }) ? 'yes' : mine.length ? 'draft' : 'no';
  }
  return { look: Date.parse((got[0][0] || {}).seen_at || '') || 0, by: by };
}
// 'done' | 'open' (with words) | 'none' the Hub does not see this order or that part of it, a person has to say it | 'later' not known now
function verdict(problem, seen, nowMs) {
  if (problem.check.bill) { // read this moment
    var b = seen && seen.bills && seen.bills[problem.check.bill]; if (!b) { return { state: 'later', words: [] }; }
    var s = checkState(problem.check, b, nowMs); return s.state === 'unknown' ? { state: problem.check.keys.indexOf('bill_extra') !== -1 && !b.extra ? 'later' : 'none', words: [] } : s;
  }
  if (!seen || !(seen.look > Date.parse(problem.from))) { return { state: 'later', words: [] }; } // not looked at since the message was written
  var r = checkState(problem.check, seen.by[problem.check.order], nowMs);
  return r.state === 'unknown' ? { state: 'none', words: [] } : r;
}

// look() = the Warehouse is read now and written down. What counts is that the Hub has a newer look at it afterwards.
export async function checkOnPress(db, problem, look, nowMs) {
  if (problem.check.bill) { return verdict(problem, { bills: await billsSeen(db, [problem.check]) }, nowMs); }
  var before = await ordersSeen(db, [problem.check]); var a = verdict(problem, before, nowMs);
  if (a.state === 'done') { return a; }
  var t = null; var cap = new Promise(function (r) { t = setTimeout(function () { r(false); }, LOOK_WAIT_MS); });
  try { if (look) { await Promise.race([look(), cap]); } } catch (e) { /* then there is no newer look below */ } clearTimeout(t);
  var after = await ordersSeen(db, [problem.check]);
  if (!after || !(after.look > (before ? before.look : 0))) { return { state: 'later', words: [] }; }
  return verdict(problem, after, nowMs);
}

// Answers { open, solved }: how many problems from a check are open, and how many of them the Hub now wrote down as solved.
export async function checkProblems(db, nowMs) {
  var rows = await ask(db.from(ALERT_RECORD).select('id, subject, kind, person_id, data, at').in('kind', PROBLEM_KINDS).gte('at', new Date(nowMs - CHECK_DAYS * 86400000).toISOString()).order('id', { ascending: false }).limit(1000));
  if (!rows) { return { open: 0, solved: 0, note: 'read' }; }
  var by = {}; problemLines(rows).forEach(function (e) { (by[e.subject] = by[e.subject] || []).push(e); });
  var open = Object.keys(by).map(function (s) { return { chat: s.substring(5), now: problemNow(by[s]), last: newestOf(by[s]) }; }).filter(function (x) { return x.now && !x.now.solved && x.now.check; });
  if (!open.length) { return { open: 0, solved: 0 }; }
  var checks = open.map(function (x) { return x.now.check; }); var both = await Promise.all([ordersSeen(db, checks), billsSeen(db, checks)]); var seen = both[0]; var n = 0;
  for (var i = 0; i < open.length; i++) {
    if (verdict(open[i].now, open[i].now.check.bill ? { bills: both[1] } : seen, nowMs).state !== 'done') { continue; }
    try { var w = await db.from(ALERT_RECORD).insert(problemRow(PROBLEM_SOLVED, open[i].chat, null, null, open[i].last, { hub: true })); if (w && !w.error) { n++; } } catch (e) { /* three hours later */ }
  }
  return { open: open.length, solved: n };
}
