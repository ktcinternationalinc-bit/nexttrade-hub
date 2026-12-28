// v55.83-AIJ — "Every message sent in the Hub": one list of conversations, team messages, Ask Max and automatic alerts, for the owner's
// own sign-in only (Max 23 Dec 2026: "I have to have an admin portal where I see all the messages that are sent ... and what they do and
// acknowledge and all that stuff that happens"). This file turns the Hub's own records into the lines of that list. No browser, no
// database, and nothing that writes: reading a message here marks nothing as read and tells nobody.
// SWC-safe: var + string concatenation only.

export var MSG_PAGE = 20;           // lines on one page
export var MSG_KINDS = ['chat', 'team', 'ask', 'auto'];
export var MSG_KIND_WORDS = { chat: 'Conversation', team: 'Team message', ask: 'Ask Max', auto: 'Automatic alert' };
var UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export function ms(v) { var t = new Date(v || 0).getTime(); return isFinite(t) ? t : 0; }
function num(v) { var n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }
function uniq(list) { return (list || []).filter(function (v, i, a) { return v && a.indexOf(v) === i; }); }

// The name of one message in the list: chat:<id>, team:<id>, ask:<number>, auto:<number of its first history line>. null = not one.
export function messageKey(v) {
  var m = String(v || '').toLowerCase().match(new RegExp('^(?:(chat|team):(' + UUID + ')|(ask|auto):([1-9][0-9]{0,14}))$'));
  return m ? { kind: m[1] || m[3], id: m[2] || Number(m[4]) } : null;
}

// ── The order of the list, and where a page ends: newest first.
// Where the next page starts: for every source the last line that was used, by its exact time AND its id (many lines can have the very
// same time), or 'end'. { chat: { at, id } | 'end', team: ..., ask: ..., auto: ... }; a source that is not named starts at its newest line.
export function cleanCursor(v) {
  if (!v || typeof v !== 'object') { return null; }
  var out = {}; var n = 0;
  MSG_KINDS.forEach(function (k) {
    var p = v[k];
    if (p === 'end') { out[k] = 'end'; n++; return; }
    var at = p && typeof p.at === 'string' ? p.at : ''; var id = p ? String(p.id) : '';
    if (!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d(:?\d\d)?)?$/.test(at) || !ms(at)) { return; }
    if (k === 'chat' || k === 'team' ? !new RegExp('^' + UUID + '$', 'i').test(id) : !num(id)) { return; }
    out[k] = { at: at, id: k === 'chat' || k === 'team' ? id.toLowerCase() : num(id) }; n++;
  });
  return n ? out : null;
}

// ── One line of the list per message. status = { word, tone: green | amber | red | grey, since } (since = "for how long", when it waits);
//    waiting = nobody has answered or acknowledged it yet (the filter "Not answered yet").
function st(word, tone, since) { return { word: word, tone: tone, since: since || null }; }

// lines = its written lines (id, chat_id, person_id, kind, at), any order; cut = there are more lines than were read
export function chatItem(chat, members, lines, cut) {
  var people = uniq((chat.people || []).concat([chat.started_by]));
  var others = people.filter(function (id) { return id !== chat.started_by; });
  var texts = (lines || []).filter(function (l) { return l && l.kind === 'text'; }).sort(function (a, b) { return num(a.id) - num(b.id); });
  var last = texts[texts.length - 1] || null;
  var readers = people.filter(function (id) { return !last || id !== last.person_id; });
  var lastId = last ? num(last.id) : num(chat.last_line_id);
  var read = readers.filter(function (id) { return (members || []).some(function (m) { return m && m.person_id === id && num(m.read_line_id) >= lastId; }); });
  var answered = texts.some(function (l) { return l.person_id !== chat.started_by; });
  var status;
  if (chat.closed_at) { status = st('Closed', 'grey'); }
  else if (read.length === readers.length) { status = answered ? st('Answered', 'green') : st('Opened', 'green'); }
  else if (read.length) { status = st(read.length + ' of ' + readers.length + ' opened', 'amber'); }
  else { status = st('Not opened', 'red', last ? last.at : chat.last_line_at); }
  return { key: 'chat:' + chat.id, kind: 'chat', ms: ms(chat.last_line_at), at: chat.last_line_at, from: chat.started_by || null, to: others, people: people,
    title: String(chat.subject || '').substring(0, 80), detail: { lines: texts.length, more: !!cut, about: !!chat.about_message }, status: status, waiting: !chat.closed_at && (!answered || read.length < readers.length) };
}

// who a team message went to: the one person, or everybody who was on the team then (and anyone who acknowledged it), never its sender
export function teamPeople(a, acks, users) {
  if (a.target_user) { return [a.target_user]; }
  var acked = {}; (acks || []).forEach(function (k) { if (k && k.announcement_id === a.id) { acked[k.user_id] = true; } });
  return (users || []).filter(function (u) { return u && u.id && u.id !== a.posted_by && (acked[u.id] || (u.active !== false && (!u.created_at || ms(u.created_at) <= ms(a.created_at)))); }).map(function (u) { return u.id; });
}
export function teamItem(a, acks, users) {
  var to = teamPeople(a, acks, users);
  var done = to.filter(function (id) { return (acks || []).some(function (k) { return k && k.announcement_id === a.id && k.user_id === id; }); });
  var off = a.active === false;
  var words = to.length === 1 ? (done.length ? 'Acknowledged' : 'Not acknowledged') : done.length + ' of ' + to.length + ' acknowledged';
  var tone = done.length === to.length ? 'green' : off ? 'grey' : done.length ? 'amber' : 'red';
  return { key: 'team:' + a.id, kind: 'team', ms: ms(a.created_at), at: a.created_at, from: a.posted_by || null, to: a.target_user ? to : 'everyone', people: uniq(to.concat([a.posted_by])),
    title: String(a.title || '').substring(0, 160), detail: { off: off, level: String(a.priority || '') }, status: st(words, tone, !off && done.length < to.length ? a.created_at : null), waiting: !off && done.length < to.length };
}

// the history lines ("rang") that belong to one question: its first ring, right after it was asked, and the ones passed on after that
export function ringsOfAsk(ask, events) {
  var from = ms(ask.asked_at) - 60000; var until = ask.answered_at || ask.closed_at ? ms(ask.answered_at || ask.closed_at) + 60000 : Infinity;
  var rows = (events || []).filter(function (e) { return e && e.kind === 'rang' && e.subject === 'ASK:' + Number(ask.order_id) && e.data && e.data.what === 'preload_ask' && ms(e.at) >= from && ms(e.at) <= until; })
    .sort(function (a, b) { return num(a.id) - num(b.id); });
  if (!rows.length) { return []; }
  var ring = rows[0].data.ring;
  return rows.filter(function (e) { return e.data.ring === ring || e.data.via === 'passed'; });
}
// f.on = was the alert "Ask Max" ON when it was asked (null = not known). Who got it is only what the history says: when it says nothing,
// nobody is named (detail.rung = 'off': the alert was switched off · 'unknown': nothing was written down)
export function askItem(row, draft, events, f) {
  var rings = ringsOfAsk(row, events);
  var to = uniq(rings.map(function (e) { return e.person_id; }));
  var rung = to.length ? '' : (f && f.on === false ? 'off' : 'unknown');
  var answered = row.answer === 'looks_good' || row.answer === 'changes';
  var opened = (events || []).some(function (e) { return e && e.kind === 'opened' && e.subject === 'ASK:' + Number(row.order_id) && rings.some(function (r) { return r.person_id === e.person_id && num(r.id) < num(e.id); }); });
  var status = answered ? st(row.answer === 'looks_good' ? 'Answered: looks good' : 'Answered: changes asked', 'green')
    : row.closed_at ? st(row.closed_reason === 'superseded' ? 'Asked again later' : 'Closed', 'grey')
    : opened ? st('Opened, not answered', 'amber', row.asked_at) : st(rung ? 'Not answered' : 'Not opened', 'red', row.asked_at); // nobody named: whether it was opened is not known
  return { key: 'ask:' + Number(row.id), kind: 'ask', ms: ms(row.asked_at), at: row.asked_at, from: row.asked_by || null, to: to, people: uniq(to.concat([row.asked_by, row.answered_by])),
    title: '', detail: { invoice: draft ? String(draft.invoice_number || '') : '', release: draft ? String(draft.release_number || '') : '', rung: rung }, status: status, waiting: !answered && !row.closed_at };
}

// ── Automatic alerts: the history has one "rang" line per person; the lines of one ring are one message.
export function ringGroups(rows) {
  var by = {}; var keys = [];
  (rows || []).forEach(function (e) {
    if (!e || e.kind !== 'rang' || !num(e.id)) { return; }
    var k = e.subject + '|' + String((e.data || {}).ring || e.id);
    if (!by[k]) { by[k] = []; keys.push(k); }
    by[k].push(e);
  });
  return keys.map(function (k) { return by[k].sort(function (a, b) { return num(a.id) - num(b.id); }); });
}
// the first time each person opened an alert about this subject after a ring: { person id: at }
export function openedBy(rows, events) {
  var out = {};
  (rows || []).forEach(function (r) {
    (events || []).forEach(function (e) {
      if (e && e.kind === 'opened' && e.subject === r.subject && e.person_id === r.person_id && num(e.id) > num(r.id) && (!out[r.person_id] || ms(e.at) < ms(out[r.person_id]))) { out[r.person_id] = e.at; }
    });
  });
  return out;
}
export var AUTO_WORDS = { wire_sign_1: '1st signature', wire_sign_2: '2nd signature', ticket_assigned: 'given to', ticket_reply: 'a reply', ticket_late: 'past its due date', tickets_soon: 'due tomorrow', tickets_today: 'due today', tickets_late: 'overdue tickets', tickets_closed: 'closed yesterday', bills_new: 'new bills', egypt_invoices: 'Egypt invoices', setup_both: 'set up alerts', answer_late: 'not answered', messages_wait: 'messages waiting', meeting_soon: 'meeting soon', calendar_reminder: 'reminder', meeting_change: 'calendar change', bill_check: 'bills to check', task_started: 'task started', task_due_soon: 'task due soon', task_late: 'task late', test: 'a test' };
export function autoTitle(row) {
  var d = (row && row.data) || {}; var t = String(d.title || '');
  var m = t.match(/\b(TKT-[0-9]{1,8}|WP-[0-9]{1,8})\b/);
  if (/^TKT:/.test(row.subject)) { return 'Ticket' + (m ? ' ' + m[1] : ''); }
  if (/^WIRE:/.test(row.subject)) { return 'Wire' + (m ? ' ' + m[1] : ''); }
  if (/^BILLS:/.test(row.subject)) { return 'Bills to be checked'; }
  if (/^TEST:/.test(row.subject)) { return 'Test alert'; }
  return t.replace(/^KTC Hub · /, '') || 'Alert';
}
// group = the "rang" lines of one ring; events = the "opened" lines about it; settled = { done_at, done_how } from the Hub's own record of a wire
export function autoItem(group, events, settled) {
  var top = group[0]; var d = top.data || {}; var what = String(d.what || '');
  var to = uniq(group.map(function (e) { return e.person_id; }));
  var opened = openedBy(group, events); var n = Object.keys(opened).length;
  var wire = what === 'wire_sign_1' || what === 'wire_sign_2';
  var status; var waiting;
  if (what === 'test') { status = st('Test', 'grey'); waiting = false; }
  else if (wire && settled && settled.done_at) { status = /^Signed/.test(String(settled.done_how)) ? st('Signed', 'green') : st('Closed', 'grey'); status.at = settled.done_at; waiting = false; }
  else if (wire) { status = n ? st('Opened, not signed', 'amber', top.at) : st('Not opened', 'red', top.at); waiting = true; }
  else if (n && n === to.length) { status = st('Opened', 'green'); waiting = false; }
  else if (n) { status = st(n + ' of ' + to.length + ' opened', 'amber'); waiting = false; }
  else { status = st('Not opened', 'red', top.at); waiting = true; }
  return { key: 'auto:' + num(top.id), kind: 'auto', ms: ms(top.at), at: top.at, from: null, to: to, people: uniq(to.concat([top.actor_id])), title: autoTitle(top),
    detail: { what: AUTO_WORDS[what] || (/^own_/.test(what) ? 'your own alert' : ''), hours: Number(d.hours) || 2, via: d.via === 'passed' || d.via === 'copy' ? d.via : '' }, status: status, waiting: waiting };
}

// Does this line belong in what is asked for? q = { kind, person, waiting }
export function wanted(item, q) {
  var x = q || {};
  if (x.kind && item.kind !== x.kind) { return false; }
  if (x.waiting && !item.waiting) { return false; }
  return !x.person || item.people.indexOf(x.person) !== -1;
}
// what the screen asks for, made safe
export function cleanQuery(b) {
  var x = b || {};
  return { kind: MSG_KINDS.indexOf(x.kind) !== -1 ? x.kind : '', person: new RegExp('^' + UUID + '$', 'i').test(String(x.person || '')) ? String(x.person).toLowerCase() : '', waiting: x.waiting === true, before: cleanCursor(x.before) };
}

// ── "First sent to | Sent | On the phone | Opened | Answered". rows = that person's "rang" lines about it, oldest first.
// phone = when a device of theirs took the alert; when none did, why, in words.
export function phoneCell(rows) {
  var mine = rows || [];
  var ok = mine.filter(function (e) { return Number((e.data || {}).delivered) > 0; })[0];
  if (ok) { return { at: ok.at, why: '' }; }
  if (!mine.length) { return { at: null, why: 'not rung' }; }
  return { at: null, why: mine.some(function (e) { return Number((e.data || {}).devices) > 0; }) ? 'not reached' : 'no phone' };
}
// how long something waits, in plain words: '' under an hour, then hours, then days
export function waitWords(since, nowMs) {
  var gap = (Number(nowMs) || 0) - ms(since);
  if (!since || gap < 60 * 60 * 1000) { return ''; }
  var h = Math.floor(gap / 3600000);
  if (h < 48) { return h + (h === 1 ? ' hour' : ' hours'); }
  return Math.floor(h / 24) + ' days';
}
