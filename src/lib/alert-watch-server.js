// v55.83-AIJ — the part of the alerts that runs by the clock, from the 10-minute job that already sends the reminders
// (/api/reminders/dispatch): an alert nobody opened in 2 hours goes to the next person, new bills wait to be checked, a ticket went
// past its due date. Each thing is rung about ONCE: before a phone rings, one line is added to hub_alert_marks, and the database
// refuses the same line twice (two jobs running at the same moment cannot both ring).
// Between 8 PM and 8 AM Eastern nothing here rings: an alert that is still waiting then is passed on at 8 AM.
// Nothing runs while no rule is saved (one small read, and it stops). It never throws, never waits longer than WATCH_WAIT_MS, and
// changes no wire, ticket, bill or question. The people are worked out here from the Hub's own records.
// SWC-safe: var + string concatenation only.
import { pushKeys, ringPeople, devicesOf, alertFacts, closeSleptAlerts } from './phone-alerts-server';
import { ALERT_LOG, ALERT_LOG_COLS, settleAlerts, alertCloses, isRecordId, ticketPeople, ticketCopyPush, ticketLatePush, billsPush, passedPush } from './phone-alerts';
import { ASK_TABLE } from './preload-ask';
import { MARKS_TABLE, PASS_WITHIN_MS, BILLS_EVERY_MS, alertRow, toPassOn, passMark, lateMark, billsMark, inTheDay, ticketIsLate, whoGets, withStarts } from './alert-rules';
import { readRules, mayGet, mayHave, ownerId } from './alert-rules-server';
import { etDateStr, etHour } from './et-time';
import { readOwn, asRules, ringOwn, ownStillOpen, quiet, inTime } from './own-alerts-server'; // v55.83-AIP — the owner's own alerts
import { ownNeeds } from './own-alerts';
import { ticketMorning, listsStillOpen } from './ticket-reminders-server'; // v55.83-AJG — the four daily ticket lists
import { setupMorning } from './setup-reminder-server'; // v55.83-AKN — alerts are not on yet on the phone and the computer
import { openMorning, dailyStillOpen } from './open-lists-server'; // v55.83-AKZ — new bills, and Egypt invoices with no transaction
import { answerLate } from './answer-late-server'; // v55.83-AKO — a message nobody answered for 48 hours
import { messagesMorning } from './message-morning-server'; // v55.83-ALI — every morning: the messages that still wait for an answer
import { myMorning, passMine } from './my-morning-server'; // v55.83-AMQ — the one alert of the morning, with one list
import { taskAlerts, openTasks, taskLinks } from './work-alerts-server'; // the three alerts of Tasks and rules (off until the owner switches them on)

// both are counted from the start of the job, the reminders before it included (the route itself may run 60 seconds)
export var WATCH_WAIT_MS = 45000;  // the job answers after this long at the latest
export var WAKE_MAX_MS = 8000;     // v55.83-AJK: closing sleeping alerts gets this long at most, after the alerts
export var WATCH_START_MS = 25000; // nothing new is begun after this long: what was written down as rung has time to ring; the rest 10 minutes later
export var LATE_AT_ONCE = 20;      // late tickets rung about in one run; the rest 10 minutes later
export var PASS_AT_ONCE = 30;      // the same for alerts passed on
export var BEFORE_LIST_MS = 9000;  // v55.83-AMQ: the list of the morning waits this long at most for the other alerts of the run
var NIGHT_MARGIN_MS = 10000;      // and nothing is begun in the last seconds before 8 PM: the phone would ring after it
var LATE_PAGE = 60; var LATE_PAGES = 40;    // late tickets are looked through page by page
var RANG_PAGE = 500; var RANG_PAGES = 6;    // the history lines of the last day too
var SUBJECTS_AT_ONCE = 60;

async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'error' } }; } }
// Write down "this was rung about". true = it is ours to ring now; false = it was rung about already, or it could not be written.
async function claim(db, mark, what, subject, people, at) {
  var line = { mark: mark, what: what, subject: subject, people: people };
  if (at) { line.at = at; }
  var w = await ask(db.from(MARKS_TABLE).insert(line));
  return !w.error;
}
async function namesOf(db, ids) {
  var out = { active: {}, names: {}, ok: false };
  var list = ids.filter(function (id, i, a) { return id && a.indexOf(id) === i; });
  if (!list.length) { out.ok = true; return out; }
  var u = await ask(db.from('users').select('id, name, active').in('id', list).limit(300));
  if (u.error || !Array.isArray(u.data)) { return out; }
  out.ok = true;
  u.data.forEach(function (x) { if (x && x.id) { out.names[x.id] = x.name || ''; if (x.active !== false) { out.active[x.id] = true; } } });
  return out;
}

// 1 · "If nobody opens it in 2 hours". Answers how many alerts were passed on.
// Page by page: what was opened, dealt with or cannot be passed on never keeps a later alert from its turn.
async function passOn(db, rules, env, now, late) {
  var withNext = Object.keys(rules).filter(function (k) { return rules[k].on && rules[k].next.length && rules[k].next_since && !(rules[k].own && quiet(rules[k].own.rule, now)); });
  if (!withNext.length) { return 0; }
  var since = new Date(now - Math.max.apply(null, withNext.map(function (k) { return rules[k].within_ms || PASS_WITHIN_MS; }))).toISOString();
  var rang = await rangSince(db, since);
  if (!rang) { return 0; }
  rang = rang.filter(function (e) { return e && e.data && e.data.inlist !== true && withNext.indexOf(e.data.what) !== -1; }); // v55.83-AMQ: what stands in the list of the morning is passed on with that list (passMine)
  var subjects = toPassOn(rang, [], rules, now).map(function (p) { return p.subject; }).filter(function (s, i, a) { return a.indexOf(s) === i; }); // none is 2 hours old: no more reading
  var mayOf = {}; var passed = 0;
  for (var g = 0; g < subjects.length && passed < PASS_AT_ONCE && !late(); g += SUBJECTS_AT_ONCE) {
    var group = subjects.slice(g, g + SUBJECTS_AT_ONCE);
    var o = await ask(db.from(ALERT_LOG).select('id, subject, kind, person_id, at').eq('kind', 'opened').in('subject', group).gte('at', since).order('id', { ascending: false }).limit(1000));
    if (o.error || !Array.isArray(o.data)) { continue; }
    // who wrote on those tickets since (the Hub's own note when somebody gives a ticket on counts as that person doing something)
    var acted = []; var tids = group.filter(function (s) { return /^TKT:/.test(s) && isRecordId(s.substring(4)); }).map(function (s) { return s.substring(4); });
    if (tids.length) {
      var c = await ask(db.from('ticket_comments').select('ticket_id, created_by, created_at').in('ticket_id', tids).gte('created_at', since).order('created_at', { ascending: false }).limit(1000));
      if (c.error || !Array.isArray(c.data)) { group = group.filter(function (s) { return !/^TKT:/.test(s); }); } // not known: the tickets wait for the next run
      else { acted = c.data.filter(Boolean).map(function (x) { return { subject: 'TKT:' + String(x.ticket_id).toLowerCase(), person_id: x.created_by, at: x.created_at }; }); }
    }
    var due = toPassOn(rang.filter(function (e) { return group.indexOf(e.subject) !== -1; }), o.data, rules, now, acted);
    if (!due.length) { continue; }
    due = await stillWaiting(db, due, now, rules);
    for (var i = 0; i < due.length && passed < PASS_AT_ONCE && !late(); i++) {
      if (await passOne(db, due[i], rules, env, mayOf, late)) { passed++; }
    }
  }
  return passed;
}
async function passOne(db, p, rules, env, mayOf, late) {
  var rule = rules[p.what]; var row = rule.own || alertRow(p.what);
  if (!mayOf[p.what]) { mayOf[p.what] = rule.own ? await mayHave(db, ownNeeds(rule.own.rule), rule.next) : await mayGet(db, p.what, rule.next); }
  var may = mayOf[p.what];
  if (!row || !may) { return false; } // not known: looked at again in 10 minutes
  var to = rule.next.filter(function (id) { return may[id] === true && p.got.indexOf(id) === -1 && id !== p.actor && id !== p.never && (!p.only || p.only.indexOf(id) !== -1); });
  if (!to.length) { return false; }
  var pushTo = function (url) { return passedPush({ kind: p.what, title: p.title || p.last.title, body: p.last.body, inside: p.last.inside, hours: rule.own ? rule.own.rule.pass : 2, url: url, line: p.last.line, id: p.subject.replace(/^[A-Z]{2,6}:/, '') }); };
  // a task: the link is worked out again for each person, because not everybody can open what the first person could
  var parts = p.task ? (await taskLinks(db, p.task, to)).map(function (g) { return { ids: g[1], push: pushTo(g[0]) }; }) : null;
  if (parts && parts.length > 1) { var event = Date.now() + '-p'; parts.forEach(function (x) { x.push.event = event; }); }
  return ringOnce(db, { mark: passMark(p), what: 'pass', subject: p.subject }, to, parts || pushTo(p.last.url), env, p.actor, late);
}
// The "rang" lines since then, oldest pages last. null = they could not be read. Conversations and team messages have their own way and
// are never passed on: they are left out in the question itself, so a busy day of messages cannot push an alert out of what is read.
async function rangSince(db, since) {
  var out = []; var under = 0;
  for (var i = 0; i < RANG_PAGES; i++) {
    var q = db.from(ALERT_LOG).select(ALERT_LOG_COLS + ', actor_id').eq('kind', 'rang').not('subject', 'like', 'CHAT:%').not('subject', 'like', 'MSG:%').gte('at', since);
    if (under) { q = q.lt('id', under); }
    var r = await ask(q.order('id', { ascending: false }).limit(RANG_PAGE));
    if (r.error || !Array.isArray(r.data)) { return null; }
    out = out.concat(r.data);
    if (r.data.length < RANG_PAGE) { break; }
    under = Number(r.data[r.data.length - 1].id);
  }
  return out;
}
// Ring about one thing, once. In this order: which devices (a read that fails leaves nothing written down, the next run tries again),
// then "this was rung about" is written down, then the phones. true = it was ours and the phones were rung.
// push = one alert for everybody, or a list of { ids, push } when not everybody gets the same link.
async function ringOnce(db, m, to, push, env, actorId, late) {
  var dev = await devicesOf(db, to);
  if (!dev.ok || late()) { return false; }
  if (!(await claim(db, m.mark, m.what, m.subject, to, m.at))) { return false; }
  if (!Array.isArray(push)) { await ringPeople(db, to, push, env, { actorId: actorId || null, subs: dev.subs }); return true; }
  for (var i = 0; i < push.length; i++) {
    var ids = push[i].ids;
    await ringPeople(db, ids, push[i].push, env, { actorId: actorId || null, subs: dev.subs.filter(function (s) { return ids.indexOf(s.user_id) !== -1; }) });
  }
  return true;
}
// Take out what was dealt with without the alert being opened: a wire that was signed or stopped, a question that was answered or
// closed, a ticket that was closed. What cannot be read is left for the next run.
async function stillWaiting(db, due, now, rules) {
  var asAlerts = due.map(function (p) { return { subject: p.subject, what: p.what, at: p.started, done_at: null }; });
  var facts = await alertFacts(db, null, asAlerts.filter(function (a) { var c = alertCloses(a.what); return c === 'sign' || c === 'answer'; }));
  var settled = settleAlerts(asAlerts, facts);
  var tids = due.filter(function (p) { return /^TKT:/.test(p.subject); }).map(function (p) { return p.subject.substring(4); }).filter(function (id, i, a) { return isRecordId(id) && a.indexOf(id) === i; });
  var tickets = {};
  if (tids.length) {
    var tk = await ask(db.from('tickets').select('id, ticket_number, status, due_date, assigned_to, additional_assignees, created_by, is_private, is_confidential').in('id', tids).limit(100));
    if (!tk.error && Array.isArray(tk.data)) { tk.data.forEach(function (t) { if (t && t.id) { tickets[String(t.id).toLowerCase()] = t; } }); }
  }
  // the first signer of a wire never gets the alert for the 2nd signature, whoever pressed the button
  var second = due.filter(function (p) { return p.what === 'wire_sign_2' && isRecordId(p.subject.substring(5)); }).map(function (p) { return p.subject.substring(5); });
  var firstBy = {};
  if (second.length) {
    var sg = await ask(db.from('wire_packages').select('id, signoff1_by').in('id', second).limit(100));
    if (!sg.error && Array.isArray(sg.data)) { sg.data.forEach(function (x) { if (x && x.id) { firstBy[String(x.id).toLowerCase()] = x.signoff1_by || ''; } }); }
  }
  // nor does the person who asked the question get their own question
  var asked = due.filter(function (p) { return p.what === 'preload_ask' && /^ASK:[1-9][0-9]{0,14}$/.test(p.subject); }).map(function (p) { return Number(p.subject.substring(4)); });
  var askedBy = {};
  if (asked.length) {
    var qa = await ask(db.from(ASK_TABLE).select('order_id, asked_by').in('order_id', asked).is('answer', null).is('closed_at', null).limit(100));
    if (!qa.error && Array.isArray(qa.data)) { qa.data.forEach(function (x) { if (x) { askedBy[String(Number(x.order_id))] = x.asked_by || ''; } }); }
  }
  // the bills were all checked without the alert being opened: nothing waits any more
  var bills = null;
  if (due.some(function (p) { return p.what === 'bill_check'; })) {
    var vb = await ask(db.from('vendor_bills').select('id, disputed').eq('record_status', 'active').eq('validation_status', 'pending').limit(200));
    if (!vb.error && Array.isArray(vb.data)) { bills = vb.data.filter(function (x) { return x && x.disputed !== true; }).length; }
  }
  // a task that was finished without the alert being opened is not passed on
  var tasks = due.some(function (p) { return /^TASK:/.test(p.subject); }) ? await openTasks(db, now) : null;
  // v55.83-AJG: a ticket list passes on only while something is still in it; the next person opens that person's list
  var lists = due.filter(function (p) { return /^TKTS:/.test(p.subject); }).map(function (p) { return p.subject; });
  var listNow = lists.length ? await listsStillOpen(db, lists, now) : null;
  // v55.83-AKZ: and for the daily lists of open work
  var dailies = due.filter(function (p) { return /^DAILY:/.test(p.subject); }).map(function (p) { return p.subject; });
  var dailyNow = dailies.length ? await dailyStillOpen(db, dailies, now) : null;
  // the same for the owner's own alerts
  var mine = due.filter(function (p) { return /^OWN:/.test(p.subject); }).map(function (p) { return p.subject; });
  var ownOpen = mine.length ? await ownStillOpen(db, rules || {}, mine, now) : null;
  var out = [];
  due.forEach(function (p, i) {
    if (settled[i].done_at) { return; }
    if (/^OWN:/.test(p.subject) && !(ownOpen && ownOpen(p.subject, p.rang, rules[p.what].pass_ms))) { return; } // done meanwhile, its clock started again, or it could not be read
    if (/^TKTS:/.test(p.subject)) { var li = listNow && listNow[p.subject]; if (!li) { return; } p.title = li.title; p.last = Object.assign({}, p.last, { url: li.url, body: 'Open the list to see them.' }); }
    if (/^DAILY:/.test(p.subject) && !(dailyNow && dailyNow[p.subject])) { return; }
    if (/^TASK:/.test(p.subject)) { p.task = tasks && tasks.get(p.subject); if (!p.task) { return; } } // finished, or it could not be read
    if (p.what === 'bill_check' && !bills) { return; } // none left, or it could not be read
    var closes = alertCloses(p.what); var id = p.subject.replace(/^[A-Z]{2,6}:/, '');
    if (closes === 'sign') {
      var w = facts.wires.filter(function (x) { return x && String(x.id).toLowerCase() === id; })[0];
      if (!w) { return; } // it could not be read
      if (p.what === 'wire_sign_2') { if (firstBy[id] === undefined) { return; } p.never = firstBy[id]; }
    }
    if (closes === 'answer') { if (askedBy[String(Number(id))] === undefined) { return; } p.never = askedBy[String(Number(id))]; } // no open question there, or it could not be read
    if (/^TKT:/.test(p.subject)) {
      var t = tickets[id];
      if (!t) { return; }
      if (t.status === 'Closed' || t.status === 'Resolved' || t.is_private === true) { return; }
      if (p.what === 'ticket_late' && !(t.due_date && String(t.due_date).substring(0, 10) < etDateStr(new Date(now)))) { return; } // it got a new due date, which has not passed
      if (p.what === 'ticket_assigned' && !ticketPeople(t, null, 'assigned').some(function (id) { return p.got.indexOf(id) !== -1; })) { return; } // somebody else has it now, and was told
      if (t.is_confidential === true) { p.only = ticketPeople(t, null, 'reply'); } // only the people on a confidential ticket see it
      p.ticket = t;
    }
    out.push(p);
  });
  // "is assigned to you" is only true for the person who has the ticket: the next person reads who it was given to
  var given = out.filter(function (p) { return p.what === 'ticket_assigned' && p.ticket; });
  if (given.length) {
    var ids = []; given.forEach(function (p) { ids.push(p.ticket.assigned_to, p.actor, p.got[0]); });
    var who = await namesOf(db, ids);
    given.forEach(function (p) { p.title = ticketCopyPush('assigned', p.ticket, who.names[p.actor] || '', who.names[p.ticket.assigned_to] || who.names[p.got[0]] || '').title; });
  }
  return out;
}

// 2 · "A bill waits to be checked": the bills added since the last alert, together, at most once in 2 hours. Answers how many bills.
async function newBills(db, rule, env, now, tooLate) {
  if (!rule || !rule.on || !rule.on_since) { return 0; }
  var last = await ask(db.from(MARKS_TABLE).select('mark, at').eq('what', 'bill_check').order('at', { ascending: false }).limit(1));
  if (last.error || !Array.isArray(last.data)) { return 0; }
  var at = last.data[0] ? new Date(last.data[0].at).getTime() : 0;
  if (at && now - at < BILLS_EVERY_MS) { return 0; }
  var until = new Date(now - 60000).toISOString(); // the last minute waits for the next look: a bill being saved right now is never skipped
  var from = Math.max(at, new Date(rule.on_since).getTime() || 0);
  var b = await ask(db.from('vendor_bills').select('id, created_by, disputed').eq('record_status', 'active').eq('validation_status', 'pending').gt('created_at', new Date(from).toISOString()).lte('created_at', until).limit(200));
  if (b.error || !Array.isArray(b.data)) { return 0; }
  var fresh = b.data.filter(function (x) { return x && x.disputed !== true; }); // a disputed bill waits for the vendor, not for a check
  if (!fresh.length) { return 0; }
  var may = await mayGet(db, 'bill_check', rule.people || []);
  if (!may) { return 0; }
  var got = whoGets('bill_check', rule, [], { may: may, last: [await ownerId(db)] });
  // a person who added every one of these bills is not told about them, unless nobody else is on the list
  var others = got.people.filter(function (id) { return fresh.some(function (x) { return x.created_by !== id; }); });
  var to = others.length ? others : got.people;
  if (!to.length) { return 0; }
  var rung = await ringOnce(db, { mark: billsMark(new Date(from).toISOString()), what: 'bill_check', subject: 'BILLS:check', at: until }, to, billsPush(fresh.length), env, null, tooLate);
  return rung ? fresh.length : 0;
}

// 3 · "A ticket goes past its due date": once per ticket and due date. Answers how many tickets.
// daily (v55.83-AJG) = the daily list of overdue tickets is ON: the person who has the ticket gets that list, so only the added names ring here.
async function lateTickets(db, rule, env, now, tooLate, daily) {
  if (!rule || !rule.on || !rule.on_since || (daily && !(rule.people || []).length)) { return 0; }
  var today = etDateStr(new Date(now)); var since = etDateStr(new Date(rule.on_since));
  var may = rule.people ? await mayGet(db, 'ticket_late', rule.people) : {};
  if (!may) { return 0; }
  var late = []; // [{ t, to }]
  // page by page, newest due date first: the ones that were rung about already, or that have nobody to ring, do not keep the others out
  for (var page = 0; page < LATE_PAGES && late.length < LATE_AT_ONCE && !tooLate(); page++) {
    var r = await ask(db.from('tickets').select('id, ticket_number, status, priority, due_date, assigned_to, additional_assignees, created_by, is_private, is_confidential').lt('due_date', today).gte('due_date', since).neq('status', 'Closed').order('due_date', { ascending: false }).order('id', { ascending: true }).range(page * LATE_PAGE, page * LATE_PAGE + LATE_PAGE - 1));
    if (r.error || !Array.isArray(r.data)) { break; }
    var here = r.data.filter(function (t) { return t && isRecordId(t.id) && ticketIsLate(t, today, since); });
    if (here.length) {
      var m = await ask(db.from(MARKS_TABLE).select('mark').in('mark', here.map(function (t) { return lateMark(t.id, t.due_date); })).limit(LATE_PAGE));
      if (m.error || !Array.isArray(m.data)) { break; }
      var did = {}; m.data.forEach(function (x) { did[x.mark] = true; });
      here = here.filter(function (t) { return !did[lateMark(t.id, t.due_date)]; });
    }
    if (here.length) {
      var all = []; here.forEach(function (t) { all = all.concat(ticketPeople(t, null, 'reply')); });
      var who = await namesOf(db, all);
      if (!who.ok) { break; }
      here.forEach(function (t) { var to = lateTo(t, rule, who, may, daily); if (to.length) { late.push({ t: t, to: to }); } });
    }
    if (r.data.length < LATE_PAGE) { break; }
  }
  var n = 0;
  for (var i = 0; i < late.length && n < LATE_AT_ONCE && !tooLate(); i++) {
    var t = late[i].t;
    if (await ringOnce(db, { mark: lateMark(t.id, t.due_date), what: 'ticket_late', subject: 'TKT:' + String(t.id).toLowerCase() }, late[i].to, ticketLatePush(t), env, null, tooLate)) { n++; }
  }
  return n;
}
// who hears that a ticket is late: the people who have it and the added names. v55.83-AJK (Max 24 Dec 2026: "I should only get the
// tickets that I've been assigned to ... not the ones I open"): no longer the person who opened it when nobody active has it; the
// same people as holders() in ticket-reminders.js, so nobody is taken off here for a daily list they do not get.
function lateTo(t, rule, who, may, daily) {
  var own = ticketPeople(t, null, 'assigned').filter(function (id) { return who.active[id]; });
  var all = t.is_confidential === true ? own : whoGets('ticket_late', rule, own, { may: may }).people;
  return daily ? all.filter(function (id) { return own.indexOf(id) === -1; }) : all;
}

// 4 · v55.83-AIP — the owner's own alerts: ringing, and passing on. Read and rung beside the others, never before them: whatever happens
// here, the alerts above have their full time.
async function ownAlerts(db, env, now, tooLate, one) {
  var none = function () { return 0; };
  var own = await readOwn(db); // not there yet, or not readable: nothing of his own rings
  if (!own.list.some(function (a) { return a.on; })) { return { any: false, passed: 0, rang: 0 }; }
  var both = await Promise.all([passOn(db, asRules(own.list), env, now, tooLate).catch(none), ringOwn(db, own.list, env, now, claim, tooLate, one).catch(none)]);
  return { any: true, passed: both[0], rang: both[1] };
}

// The whole look. Answers { ok, note, passed, bills, late } (and tasks, when a task alert is on) and never throws.
// beganMs = when the job began (Date.now()); nothing new is begun more than WATCH_START_MS after it.
export async function watchAlerts(db, env, nowMs, beganMs) {
  var out = { ok: true, note: '', passed: 0, bills: 0, late: 0 };
  try {
    if (!pushKeys(env).ready) { out.note = 'no_keys'; return out; } // no phone can ring: nothing is written down as rung
    var now = Number(nowMs) || Date.now();
    var began = Number(beganMs) || Date.now();
    var started = Date.now();
    // asked again right before anything is written down as rung: the time of the ring counts, not the time the job began
    var tooLate = function () { return Date.now() - began >= WATCH_START_MS || !inTheDay(etHour(new Date(now + Date.now() - started + NIGHT_MARGIN_MS))); };
    if (Date.now() - began >= WATCH_START_MS) { out.note = 'no_time'; return out; } // the reminders took the time: the alerts wait for the next run, 10 minutes later
    var saved = await readRules(db);
    if (!saved.known) { out.note = saved.missing ? 'not_ready' : 'read'; return out; }
    if (!inTheDay(etHour(new Date(now)))) { out.note = 'night'; return out; } // no phone rings at night
    var has = Object.keys(saved.rules).length > 0;
    var rules = withStarts(saved.rules); // v55.83-AJG: the four daily ticket lists are ON from the start
    var ring = function (m, to, push) { return ringOnce(db, m, to, push, env, null, tooLate); };
    // v55.83-AMQ: the one alert of the morning takes the place of the daily lists: they do not ring by themselves while it is ON (rules.my_items)
    var one = rules.my_items.on === true; var zero = Promise.resolve(0);
    var morning = one ? zero : ticketMorning(db, rules, now, ring, tooLate).catch(function () { return 0; });
    var setup = one ? zero : setupMorning(db, rules, now, ring, tooLate).catch(function () { return 0; });
    var silent = answerLate(db, rules, now, ring, tooLate).catch(function () { return 0; });
    var open = one ? zero : openMorning(db, rules, now, ring, tooLate).catch(function () { return 0; });
    var letters = one ? zero : messagesMorning(db, rules, now, ring, tooLate).catch(function () { return 0; });
    var others = !has ? [] : [
      passOn(db, rules, env, now, tooLate).catch(function () { return 0; }),
      newBills(db, saved.rules.bill_check, env, now, tooLate).catch(function () { return 0; }),
      lateTickets(db, saved.rules.ticket_late, env, now, tooLate, rules.tickets_late.on).catch(function () { return 0; }),
      taskAlerts(db, saved.rules, env, now, claim, tooLate, one).catch(function () { return 0; }),
    ];
    var mine = inTime(ownAlerts(db, env, now, tooLate, one), Math.max(1000, WATCH_WAIT_MS - 5000 - (Date.now() - began))).catch(function () { return { any: true, passed: 0, rang: 0, slow: true }; });
    // what rings or is written down in this run stands on the list too, so the list is counted after it (at most 9 seconds later)
    var before = Promise.race([Promise.all(others.concat([mine])), new Promise(function (go) { var t = setTimeout(go, BEFORE_LIST_MS); if (t && t.unref) { t.unref(); } })]);
    var list = one ? before.then(function () { return Promise.all([myMorning(db, rules, now, ring, tooLate), passMine(db, rules, now, ring, tooLate).catch(function () { return 0; })]); }).catch(function () { return [0, 0]; }) : Promise.resolve([0, 0]);
    var done = await Promise.all(others); var own = await mine; var listed = await list; var lists = await morning; var asked = await setup; var unanswered = await silent; var daily = await open; var waiting = await letters;
    if (waiting) { out.messages = waiting; }
    if (listed[0]) { out.mine = listed[0]; }
    if (daily) { out.open = daily; }
    if (lists) { out.lists = lists; }
    if (asked) { out.setup = asked; }
    if (unanswered) { out.answers = unanswered; }
    if (!has && !own.any && !lists && !asked && !unanswered && !daily && !waiting && !listed[0] && !listed[1]) { out.note = 'no_rules'; return out; }
    out.passed = (done[0] || 0) + own.passed + listed[1]; out.bills = done[1] || 0; out.late = done[2] || 0;
    if (done[3]) { out.tasks = done[3]; }
    if (own.rang) { out.own = own.rang; }
    if (own.slow) { out.note = 'own_slow'; }
    return out;
  } catch (e) { out.ok = false; out.note = 'error'; return out; }
}
// The same, for the job: it waits at most WATCH_WAIT_MS and never throws, so the reminders are never held up or lost.
export function watchAlertsSoon(db, env, waitMs, nowMs, beganMs) {
  var left = Math.max(1000, (Number(waitMs) > 0 ? Number(waitMs) : WATCH_WAIT_MS) - (Number(beganMs) > 0 ? Date.now() - Number(beganMs) : 0));
  if (Number(waitMs) > 0 && !beganMs) { left = Number(waitMs); }
  return new Promise(function (resolve) {
    var settled = false;
    var end = function (v) { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    var timer = setTimeout(function () { end({ ok: false, note: 'slow', passed: 0, bills: 0, late: 0 }); }, left);
    // v55.83-AJK — after the alerts: an alert the owner put to sleep closes when its work is no longer open. By day only (the open
    // work is not read at night for it), only in the time that is left, and the answer of the alerts is never changed or held up by
    // it: what does not fit is done 10 minutes later. It never throws.
    var startedAt = Date.now();
    var wake = function (out) {
      var nowW = Number(nowMs) || Date.now();
      var room = Math.min(WAKE_MAX_MS, left - (Date.now() - startedAt) - 2000);
      if (room < 2000 || !inTheDay(etHour(new Date(nowW)))) { return out; }
      return new Promise(function (done) {
        var over = setTimeout(function () { done(out); }, room);
        var strict = function (d, n) { return openTasks(d, n, true); };
        Promise.resolve().then(function () { return closeSleptAlerts(db, nowW, strict); }).then(function (n) { if (n && out) { out.woke = n; } clearTimeout(over); done(out); }, function () { clearTimeout(over); done(out); });
      });
    };
    Promise.resolve().then(function () { return watchAlerts(db, env, nowMs, beganMs); }).then(wake).then(end, function () { end({ ok: false, note: 'error', passed: 0, bills: 0, late: 0 }); });
  });
}
