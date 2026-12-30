// v55.83-AIJ — who gets which automatic alert: the rules, with no browser and no database in them (so they can be tested and shared
// by the screen and the server). Max 23 Dec 2026: "I need for certain alerts to come up for certain people ... where I can select who
// that message goes to originally".
// The safety of this file: an alert with no saved rule, or with a rule that cannot be read, goes to exactly the people it goes to
// today. A list on which nobody can get the alert any more falls back to those same people, so an alert is never lost silently.
// SWC-safe: var + string concatenation only.

export var OWNER_TABLE = 'hub_owner';           // whose own sign-in opens the screen (one person)
export var RULES_TABLE = 'hub_alert_rules';     // add-only: every change is a new line, the newest line of an alert is its rule
export var RULES_NOW = 'hub_alert_rules_now';   // the newest line of each alert
export var MARKS_TABLE = 'hub_alert_marks';     // add-only: what the 10-minute job has rung about (never twice for the same thing)
export var RULE_COLS = 'id, kind, is_on, people, next_people, on_since, next_since, replaces, changed_by, changed_at';

export var PASS_AFTER_MS = 2 * 60 * 60 * 1000;      // nobody opened it for this long: it goes to the next person
export var PASS_WITHIN_MS = 24 * 60 * 60 * 1000;    // an alert older than this is not passed on any more
export var BILLS_EVERY_MS = 2 * 60 * 60 * 1000;     // new bills are grouped: at most one alert in this long
export var DAY_FROM_HOUR = 8;                       // passing on and the two new alerts ring between 8 AM ...
export var DAY_TO_HOUR = 20;                        // ... and 8 PM Eastern, never at night
export var RULE_PEOPLE_MAX = 30;
export var RULE_NEXT_MAX = 10;

// The automatic alerts, in the order the screen shows them.
//   mode 'list'  the alert goes to the names on the list (with no list saved: the people the Hub picks by itself, as before)
//   mode 'plus'  the people of the record always get it (they cannot be taken off); names can only be added to them
//   needs        what a person must be able to do to be on the list at all: sign | invoice | bills | ticket | egypt | work (anybody on the team)
//   starts       ON or OFF while Max has saved nothing: the five alerts that work today are ON, the two new ones are OFF
export var ALERT_ROWS = [
  { kind: 'wire_sign_1', mode: 'list', needs: 'sign', starts: true, name: 'A wire waits for the 1st signature', ar: 'حوالة مستنية التوقيع الأول', note: 'only people allowed to sign', short: '1st signature' },
  { kind: 'wire_sign_2', mode: 'list', needs: 'sign', starts: true, name: 'A wire waits for the 2nd signature', ar: 'حوالة مستنية التوقيع التاني', note: 'never the first signer', short: '2nd signature' },
  // Max 30 Dec 2026 — alone: the super admin only (settle-alert-server.js). OFF stops the ringing, never the line in My open items.
  { kind: 'settle_confirm', mode: 'plus', alone: true, needs: 'invoice', starts: true, isNew: true, fixed: 'the super admin', name: 'An invoice is marked settled and needs your confirmation', ar: 'فاتورة اتعلّم عليها إنها اتسوّت ومحتاجة تأكيدك', note: 'it stays open until you confirm it or say no; until then the invoice still counts as money to collect', short: 'confirm settled' },
  { kind: 'preload_ask', mode: 'list', needs: 'invoice', starts: true, name: 'Ask Max on an invoice', ar: 'سؤال لماكس على فاتورة', note: 'only people who can open invoices; the answer buttons work for a super admin', short: 'Ask Max' },
  { kind: 'ticket_assigned', mode: 'plus', needs: 'ticket', starts: true, fixed: 'the person it is given to', name: 'A ticket is given to someone', ar: 'تذكرة اتعينت لحد', note: '', short: 'given to someone' },
  { kind: 'ticket_reply', mode: 'plus', needs: 'ticket', starts: true, fixed: 'the people on that ticket', name: 'A reply on a ticket', ar: 'رد على تذكرة', note: '', short: 'a reply' },
  { kind: 'bill_check', mode: 'list', needs: 'bills', starts: false, isNew: true, name: 'A bill waits to be checked', ar: 'فاتورة مورد مستنية المراجعة', note: 'only people who may check bills; new bills together, at most one alert in 2 hours', short: 'bills to check' },
  { kind: 'ticket_late', mode: 'plus', needs: 'ticket', starts: false, isNew: true, fixed: 'the person who has it', name: 'A ticket goes past its due date', ar: 'تذكرة عدّى ميعادها', note: 'once per due date, in the daytime; while the daily list of overdue tickets below is ON, the person who has it gets that list instead, and only the added names get this one', short: 'past its due date' },
  // v55.83-AMQ — ONE alert at 8 AM with ONE list (my-morning-server.js). While it is ON, the daily lists below ring no phone of their own: each of them is a part of that
  // list, and ON / OFF there says whether the part stands in it. Switched OFF, they ring one by one again as before.
  { kind: 'my_items', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'everybody, each with the own open items', name: 'My open items: one alert and one list, every morning', ar: 'حاجاتي المفتوحة: تنبيه واحد وقايمة واحدة كل يوم الصبح', note: 'at 8 AM New York (3 PM Egypt): reminders and meetings of the day, messages, agreements, tickets, bills, orders. The daily lists below are parts of it: ON or OFF there says whether that part is in the list', short: 'my open items' },
  // v55.83-AJG — the four daily ticket lists (ticket-reminders.js). An added name gets the list of the whole team.
  { kind: 'tickets_soon', mode: 'plus', needs: 'ticket', starts: true, isNew: true, daily: true, fixed: 'the person who has the ticket', name: 'Tickets due tomorrow', ar: 'تذاكر ميعادها بكرة', note: 'one list at 8 AM, the day before; an added name gets the list of the whole team', short: 'due tomorrow' },
  { kind: 'tickets_today', mode: 'plus', needs: 'ticket', starts: true, isNew: true, daily: true, fixed: 'the person who has the ticket', name: 'Tickets due today', ar: 'تذاكر ميعادها النهارده', note: 'one list at 8 AM; an added name gets the list of the whole team', short: 'due today' },
  { kind: 'tickets_late', mode: 'plus', needs: 'ticket', starts: true, isNew: true, daily: true, nextOf: 'ticket_late', fixed: 'the person who has the ticket', name: 'All overdue tickets, every day', ar: 'كل التذاكر المتأخرة، كل يوم', note: 'one list at 8 AM, every day but Sunday, until they are closed or get a new date; an added name gets the list of the whole team', short: 'overdue tickets' },
  { kind: 'tickets_closed', mode: 'plus', needs: 'ticket', starts: true, isNew: true, daily: true, fixed: 'the person who opened the ticket', name: 'Tickets somebody else closed yesterday', ar: 'تذاكر حد تاني قفلها امبارح', note: 'one list at 8 AM for the person who opened them; an added name gets the list of the whole team', short: 'closed yesterday' },
  // v55.83-AKZ — two daily lists (open-lists-server.js). job = until names are chosen here, it goes to the person who has that job in Work assignments
  { kind: 'bills_new', mode: 'list', needs: 'bills', starts: true, isNew: true, daily: true, job: 'bill_validate', name: 'Bills not validated yet: the new ones and the old ones', ar: 'فواتير موردين لسه ماتراجعتش: الجديدة والقديمة', note: 'two lists in the morning, every day but Sunday: the new bills of the day before (on Monday: of Saturday and Sunday), and the older bills that are still not validated', short: 'new bills' },
  { kind: 'egypt_invoices', mode: 'list', needs: 'egypt', starts: true, isNew: true, daily: true, job: 'invoice_bank', name: 'Egypt invoices with no transaction attached', ar: 'فواتير مصر اللي لسه مش مربوطة بحركة', note: 'one list at 8 AM Eastern, every day, until every invoice has a transaction; only people who can open the Egypt Treasury', short: 'Egypt invoices' },
  // v55.83-AKN — alone: only the person it is about gets it, so no names can be added (setup-reminder-server.js)
  { kind: 'setup_both', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'each person who does not have both yet', name: 'Alerts are not on yet, on the phone and on the computer', ar: 'التنبيهات لسه مش شغالة على الموبايل والكمبيوتر', note: 'once a day at 8 AM, every day but Sunday, with a button to the steps, until both are on', short: 'set up alerts' },
  // v55.83-AKO — alone too: the person who did not answer, and that person's manager (answer-late-server.js)
  { kind: 'answer_late', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'the person who did not answer, and that person’s manager if the message went to the manager too', name: 'A message is not answered for 48 hours', ar: 'رسالة من غير رد من 48 ساعة', note: 'once per message, in the daytime, never on a Sunday; it tells them that it lowers their Quality grade', short: 'not answered' },
  // v55.83-ALI — alone too: everybody gets only their own messages (message-morning-server.js)
  { kind: 'messages_wait', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'each person who has not answered', name: 'Messages that wait for an answer, every morning', ar: 'رسايل مستنية رد، كل يوم الصبح', note: 'every morning but Sunday: the messages the person has not opened, and those the person is responsible for, until they are solved or closed; a reply or Acknowledge does not take them off', short: 'messages waiting' },
  // v55.83-ALK — alone too: everybody invited (meeting-soon-server.js, once a minute, not in the 10-minute job)
  { kind: 'meeting_soon', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'everybody invited, without those who declined', name: 'A meeting, a call or a visit starts in 15 minutes', ar: 'اجتماع أو مكالمة أو زيارة بعد 15 دقيقة', note: 'once per entry and start; a moved one rings before its new time', short: 'meeting soon' },
  // v55.83-ALQ — alone too: the people on that entry, never the one who made the change (calendar-change-server.js)
  { kind: 'meeting_change', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'the people who are on it, and the person who made it', name: 'Something changed in a calendar entry you are on', ar: 'حاجة اتغيرت في ميعاد انت فيه', note: 'every change: moved, postponed, called off, back on, people, place, link, title, notes, done; also your working hours and days off, and a day off of somebody on an entry you made; at once, never to the person who changed it', short: 'calendar change' },
  // a reminder in the calendar made from a message: the person who made it, and whoever they added
  { kind: 'calendar_reminder', mode: 'plus', alone: true, needs: 'work', starts: true, isNew: true, daily: true, fixed: 'the person who made it, and whoever they added', name: 'A reminder in the calendar', ar: 'تذكير حطيته في التقويم', note: '15 minutes before, and once more at its own time unless it is done; a moved reminder rings for its new time', short: 'reminder' },
  // The tasks of Attendance & Idle Time → Tasks and rules (work-alerts-server.js): the hours and the people are set there, only ON / OFF and more names are set here.
  { kind: 'task_started', mode: 'plus', needs: 'work', starts: false, isNew: true, fixed: 'the people responsible for that task', name: 'A task starts (for example: a load date was typed)', ar: 'مهمة بدأت', note: 'once per task, in the daytime; who is responsible is set in Tasks and rules', short: 'task started' },
  { kind: 'task_due_soon', mode: 'plus', needs: 'work', starts: false, isNew: true, fixed: 'the people responsible for that task', name: 'A task is due in 2 hours', ar: 'مهمة فاضل عليها ساعتين', note: 'once per task, in the daytime', short: 'task due soon' },
  { kind: 'task_late', mode: 'plus', needs: 'work', starts: false, isNew: true, fixed: 'the people responsible for that task, and you', name: 'A task is late', ar: 'مهمة اتأخرت', note: 'once per task, in the daytime', short: 'task late' },
  { kind: 'canada_invoice', mode: 'plus', alone: true, needs: 'invoice', starts: true, isNew: true, fixed: 'the designated Canada invoicing account only', name: 'A new Canada domestic inland order needs an invoice', ar: 'طلب شحن بري داخلي جديد في كندا محتاج فاتورة', note: 'One private Hub alert when the order is created. It closes when the Hub finds an invoice.', short: 'Canada inland invoice' },
];
// The one list of alerts. The database checks only the shape of a name, so a later alert is one line here and needs no database
// change; a name that is not here is refused when saving and passed over when reading.
export function alertRow(kind) { return ALERT_ROWS.filter(function (r) { return r.kind === kind; })[0] || null; }

var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isPersonId(v) { return typeof v === 'string' && UUID.test(v); }
// real ids only, each once, in the order given
export function idList(v) {
  var out = [];
  (Array.isArray(v) ? v : []).forEach(function (id) { var s = typeof id === 'string' ? id.toLowerCase() : ''; if (UUID.test(s) && out.indexOf(s) === -1) { out.push(s); } });
  return out;
}

// One saved line as the code uses it, or null when it is not a usable rule.
export function ruleOf(row) {
  if (!row || !alertRow(row.kind) || typeof row.is_on !== 'boolean') { return null; }
  return { id: Number(row.id) || 0, kind: row.kind, on: row.is_on, people: Array.isArray(row.people) ? idList(row.people) : null, next: idList(row.next_people),
    on_since: row.on_since || null, next_since: row.next_since || null, changed_by: row.changed_by || null, changed_at: row.changed_at || null };
}
// Is this alert on? With nothing saved: as it starts (the five of today on, the two new ones off).
export function alertIsOn(kind, rule) { var r = alertRow(kind); return !!r && (rule ? rule.on === true : r.starts === true); }

// v55.83-AJG — the rule of an alert that is ON from the start and rings by the clock, while nothing is saved for it: ON, nobody added.
// nextOf: who gets it when nobody opens it is taken over from the alert it replaces, so a name the owner chose there is not lost.
export function startRule(kind, rules) {
  var row = alertRow(kind); if (!row || !row.daily || !row.starts) { return null; }
  var from = row.nextOf && rules && rules[row.nextOf];
  var next = from && from.on ? from.next.slice() : [];
  return { id: 0, kind: kind, on: true, people: null, next: next, on_since: null, next_since: next.length ? from.next_since : null, changed_by: null, changed_at: null };
}
// the saved rules with those starting rules beside them
export function withStarts(rules) {
  var out = Object.assign({}, rules);
  ALERT_ROWS.forEach(function (r) { if (r.daily && !out[r.kind]) { out[r.kind] = startRule(r.kind, rules); } });
  return out;
}

// WHO GETS AN ALERT.
//   today = the people the Hub picks by itself (what happens on live without this screen)
//   f.may = { id: true } the chosen people who can get this alert now (active, allowed); null = that could not be read
//   f.skip = ids that never get this one (the person who caused it, the first signer)
//   f.last = who gets it when a chosen list leaves nobody and "today" has nobody either (the owner, for a new alert)
// Answers { on, people, from }: from = 'today' | 'list' | 'plus' | 'fallback' | 'off'.
export function whoGets(kind, rule, today, f) {
  var x = f || {};
  var row = alertRow(kind);
  var base = (today || []).slice();
  if (!row || !rule) { return { on: row ? row.starts : true, people: row && !row.starts ? [] : base, from: 'today' }; }
  if (rule.on !== true) { return { on: false, people: [], from: 'off' }; }
  var skip = x.skip || [];
  var chosen = rule.people === null ? [] : rule.people;
  if (!chosen.length || !x.may) {
    if (row.mode === 'list' && !base.length) { return { on: true, people: idList(x.last).filter(function (id) { return skip.indexOf(id) === -1; }), from: 'fallback' }; }
    return { on: true, people: base, from: chosen.length ? 'fallback' : 'today' };
  }
  var can = chosen.filter(function (id) { return x.may[id] === true && skip.indexOf(id) === -1; });
  if (row.mode === 'plus') { return { on: true, people: base.concat(can.filter(function (id) { return base.indexOf(id) === -1; })), from: 'plus' }; }
  if (can.length) { return { on: true, people: can, from: 'list' }; }
  if (base.length) { return { on: true, people: base, from: 'fallback' }; }
  return { on: true, people: idList(x.last).filter(function (id) { return skip.indexOf(id) === -1; }), from: 'fallback' };
}

// What Max changed on one row, checked. change = { kind, on, people, next }: people null = "as the Hub picks them".
// may = { id: true } everybody who can get this alert now. Answers { ok, error } or { ok, rule: { on, people, next } }.
export function checkChange(change, may) {
  var c = change || {};
  var row = alertRow(c.kind);
  if (!row) { return { ok: false, error: 'That is not one of the alerts.' }; }
  if (typeof c.on !== 'boolean') { return { ok: false, error: 'Choose ON or OFF.' }; }
  if (c.people !== null && !Array.isArray(c.people)) { return { ok: false, error: 'The names did not arrive. Nothing was changed.' }; }
  if (!Array.isArray(c.next)) { return { ok: false, error: 'The names did not arrive. Nothing was changed.' }; }
  var people = c.people === null ? null : idList(c.people);
  var next = idList(c.next);
  if ((people && people.length !== c.people.length) || next.length !== c.next.length) { return { ok: false, error: 'One of these is not a person of the Hub. Nothing was changed.' }; }
  if ((people && people.length > RULE_PEOPLE_MAX) || next.length > RULE_NEXT_MAX) { return { ok: false, error: 'That is too many names.' }; }
  if (row.alone && ((people && people.length) || next.length)) { return { ok: false, error: 'Only the person it is about gets this alert. You can switch it ON or OFF.' }; }
  if (row.mode === 'plus' && people && !people.length) { people = null; } // nobody added = only the people of the record
  if (row.mode === 'list' && people && !people.length) { return { ok: false, error: 'Somebody must stay on the list. To stop this alert, switch it OFF.' }; }
  if (row.kind === 'bill_check' && c.on && !people) { return { ok: false, error: 'Add at least one person first, then switch it ON.' }; }
  return { ok: true, rule: { on: c.on, people: people, next: next }, unknown: (people || []).concat(next).filter(function (id) { return !(may && may[id] === true); }) };
}

// The new line that takes the place of the saved one. "ON since" and "next since" are kept while they stay on, so a small change
// (one more name) never makes the job forget what is still waiting.
export function nextLine(kind, prev, rule, me, nowIso) {
  var wasOn = alertIsOn(kind, prev);
  var hadNext = !!(prev && prev.on && prev.next.length);
  var hasNext = rule.on && rule.next.length > 0;
  return { kind: kind, is_on: rule.on, people: rule.people, next_people: rule.next,
    on_since: rule.on ? (wasOn && prev && prev.on_since ? prev.on_since : nowIso) : null,
    next_since: hasNext ? (hadNext && prev.next_since ? prev.next_since : nowIso) : null,
    replaces: prev ? prev.id : 0, changed_by: me };
}

// One change in words, for the list of changes. before / after = the rule of that moment (before may be null: nothing was saved).
export function changeWords(kind, before, after, nameOf) {
  var row = alertRow(kind);
  if (!row || !after) { return ''; }
  var n = function (id) { return String((nameOf && nameOf(id)) || 'somebody'); };
  var minus = function (a, b) { return (a || []).filter(function (id) { return (b || []).indexOf(id) === -1; }); };
  var out = [];
  var on0 = alertIsOn(kind, before);
  if (on0 !== after.on) { out.push(after.on ? 'switched ON' : 'switched OFF'); }
  var p0 = before ? before.people : null;
  if (after.people === null && p0 !== null) { out.push(row.mode === 'plus' ? 'took off the added names' : 'back to the people the Hub picks'); }
  else if (after.people !== null && p0 === null) { out.push((row.mode === 'plus' ? 'added ' : 'list: ') + after.people.map(n).join(', ')); }
  else if (after.people !== null) {
    var add = minus(after.people, p0); var off = minus(p0, after.people);
    if (add.length) { out.push('added ' + add.map(n).join(', ')); }
    if (off.length) { out.push('took off ' + off.map(n).join(', ')); }
  }
  var x0 = before ? before.next : [];
  if (minus(after.next, x0).length || minus(x0, after.next).length) { out.push(after.next.length ? 'after 2 hours it goes to ' + after.next.map(n).join(', ') : 'nobody gets it after 2 hours'); }
  return out.length ? out.join(' · ') : 'saved with no change';
}

// ── The 10-minute job.
function ms(v) { var t = new Date(v).getTime(); return isFinite(t) ? t : 0; }
// The alerts that wait to be passed on. rang = the "rang" lines of the last day (newest or oldest first, it does not matter);
// opened = the "opened" lines about the same subjects; rules = { kind: rule }.
// One ring = the lines of one alert (one per person it rang for; the added names of a ticket alert belong to it, they carry the same
// event). A ring was seen when one of THOSE people opened an alert about the same thing after it rang for them (it opens the record as
// it is then, with everything rung before), or wrote on the ticket after it (acted = [{ subject, person_id, at }]); somebody else
// opening an older alert about the same ticket does not count, nor does what was written before the alert rang. Once it was
// passed on, everything before that is done. The rings that nobody saw go on together, with the newest text.
// Answers [{ what, subject, first (the id of the oldest unopened ring), started, got: [ids], actor, last: { title, body, url, line } }].
export function toPassOn(rang, opened, rules, nowMs, acted) {
  var now = Number(nowMs) || 0;
  var by = {}; var keys = [];
  (rang || []).forEach(function (e) {
    var d = (e && e.data) || {};
    var what = String(d.what || '');
    var rule = rules && rules[what];
    if (!e || !Number(e.id) || !e.subject || !rule || !rule.on || !rule.next.length) { return; }
    var k = e.subject + '|' + what;
    if (!by[k]) { by[k] = []; keys.push(k); }
    by[k].push(e);
  });
  var lastOpened = {}; // the last time each person opened an alert about each thing
  (opened || []).forEach(function (e) { if (e && e.kind === 'opened' && e.person_id) { var o = e.subject + '|' + e.person_id; if (Number(e.id) > (lastOpened[o] || 0)) { lastOpened[o] = Number(e.id); } } });
  var lastActed = {}; // the last time each person wrote there
  (acted || []).forEach(function (a) { if (a && a.subject && a.person_id) { var o = a.subject + '|' + a.person_id; if (ms(a.at) > (lastActed[o] || 0)) { lastActed[o] = ms(a.at); } } });
  var ringOf = function (e) { return String(e.data.event || e.data.ring || e.id); };
  var out = [];
  keys.forEach(function (k) {
    var rows = by[k].slice().sort(function (a, b) { return Number(a.id) - Number(b.id); });
    var what = String(rows[0].data.what); var rule = rules[what]; var subject = rows[0].subject;
    var done = 0; var seen = {};
    rows.forEach(function (e) {
      if (e.data.via === 'passed' && Number(e.id) > done) { done = Number(e.id); }
      if ((lastOpened[subject + '|' + e.person_id] || 0) > Number(e.id) || (lastActed[subject + '|' + e.person_id] || 0) > ms(e.at)) { seen[ringOf(e)] = true; }
    });
    var open = rows.filter(function (e) { return Number(e.id) > done && !seen[ringOf(e)] && ms(e.at) >= ms(rule.next_since) && now - ms(e.at) <= (rule.within_ms || PASS_WITHIN_MS); });
    if (!open.length || !rule.next_since) { return; }
    var first = open[0]; var last = open[open.length - 1];
    if (now - ms(first.at) < (rule.pass_ms || PASS_AFTER_MS)) { return; } // v55.83-AIP: the owner's own alerts say their own hours
    var got = [];
    open.forEach(function (e) { if (e.person_id && got.indexOf(e.person_id) === -1) { got.push(e.person_id); } });
    out.push({ what: what, subject: subject, first: Number(first.id), started: first.at, rang: last.at, got: got, actor: last.actor_id || null,
      last: Object.assign({ title: String(last.data.title || ''), body: String(last.data.push || last.data.body || ''), url: String(last.data.url || '/'), line: Number(last.data.line) || 0 }, last.data.push ? { inside: String(last.data.body || '') } : {}) });
  });
  return out;
}
export function passMark(p) { return 'pass:' + p.what + ':' + p.subject + ':' + p.first; }
export function lateMark(ticketId, due) { return 'late:' + String(ticketId).toLowerCase() + ':' + String(due).substring(0, 10); }
export function billsMark(lastIso) { return 'bills:after:' + String(lastIso || ''); }
export function inTheDay(hourEastern) { return hourEastern >= DAY_FROM_HOUR && hourEastern < DAY_TO_HOUR; }

// A ticket that just went past its due date: not closed, not private, with a due date before today (Eastern) that was not already
// past when the alert was switched on.
export function ticketIsLate(t, todayEt, onSinceEt) {
  if (!t || t.is_private === true || !t.due_date) { return false; }
  var due = String(t.due_date).substring(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !onSinceEt) { return false; }
  var s = String(t.status || '');
  return s !== 'Closed' && s !== 'Resolved' && due < todayEt && due >= onSinceEt;
}
