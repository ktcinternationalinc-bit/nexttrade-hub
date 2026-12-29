// A reminder or a meeting in the calendar, made from a message. Max 27 Dec 2026: "add reminder to calendar, or create meeting in calendar. That
// would be all the topic right from that message that you can go right to it and do it."
// PROVES (the REAL rules, server code, door and screens; a pretend database; invented people; no network, no live data):
//   1. the words and small rules; 2. making it: who may, what is refused, the e-mails; 3. what the message shows, moved, called off, taken out, and
//   a reminder only to who is on it; 4. the way back, only for the conversation; 5. the reminder rings at its time; 6. the screens; 7. connected.
//   The script itself runs on a real database: sql-message-calendar.mjs.
//   node __tests__/test-message-calendar.cjs
var fs = require('fs'); var path = require('path'); require('sucrase/register');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..'); process.exitCode = 1; var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function lib(rel) { return require(path.join(ROOT, rel)); }
function put(rel, exports) { var p = path.join(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exports }; }
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', LEFT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', BOOKS = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
var CHAT = '11111111-2222-4333-8444-555555555555', T0 = Date.parse('2026-12-28T15:00:00Z'); var NY = 'America/New_York', CA = 'Africa/Cairo';
var mailed = []; put('src/lib/notify-server.js', { notifyServer: async function (type, who, subject, html, me) { mailed.push([who.slice(), subject, html, me]); }, notifyTicketAssignedServer: async function () {} });
var rang = []; var PSR = lib('src/lib/phone-alerts-server.js'); put('src/lib/phone-alerts-server.js', Object.assign({}, PSR, { ringPeople: async function (d, ids, p) { rang.push([ids.slice().sort().join(), p]); return { ready: true }; } }));
put('src/lib/record-alerts-server.js', { ringTicketEvent: async function () { return { ok: true }; } });
var CLOSED = {}; // whose Calendar is switched off
put('src/lib/server-permissions.js', { loadUserPermissions: async function (db, id) { return db.failOn.perms ? { readError: true } : { userId: id, role: 'sales', closed: !!CLOSED[id] }; } });
var AG = lib('src/lib/assistant-guard.js'); put('src/lib/assistant-guard.js', Object.assign({}, AG, { canUseModule: function (ctx, m) { return !!ctx && !(m === 'Calendar' && ctx.closed); } }));

function makeDb() {
  var db = { failOn: {}, n: 0, asked: null, t: { hub_chat_events: [], hub_loop_events: [], hub_alert_rules_now: [], calendar_events: [], scheduled_reminders: [], audit_log: [], daily_log: [], hub_chats: [{ id: CHAT, people: [DANA, SAM, LEE], subject: 'Count' }],
    hub_chat_lines: [{ id: 11, chat_id: CHAT, person_id: SAM, kind: 'text', body: '12 pallets are missing.', at: '2026-12-28T14:00:00Z' }, { id: 12, chat_id: CHAT, person_id: DANA, kind: 'text', body: 'We talk.', at: '2026-12-28T14:05:00Z' }],
    users: [[DANA, 'sales'], [SAM, 'sales'], [LEE, 'sales'], [KIM, 'sales'], [BOOKS, 'accountant']].map(function (u) { return { id: u[0], role: u[1], active: true }; }).concat([{ id: LEFT, role: 'sales', active: false }]) } };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6 };
    var run = function () { if (db.failOn[table]) { return { data: null, error: db.failOn[table] === true ? { message: 'pretend fault' } : db.failOn[table] }; } if (q.op === 'insert') { [].concat(q.p).forEach(function (r) { db.t[table].push(r); }); return { data: null, error: null }; }
      return { data: db.t[table].filter(function (r) { return q.f.every(function (g) { return g(r); }); }).slice(0, q.lim).map(function (r) { return Object.assign({}, r); }), error: null }; };
    var api = { then: function (a, b) { return Promise.resolve().then(run).then(a, b); }, select: function () { return api; }, order: function () { return api; }, limit: function (n) { q.lim = n; return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; },
      eq: function (c, v) { q.f.push(function (r) { return String(r[c]) === String(v); }); return api; }, gt: function (c, v) { q.f.push(function (r) { return Number(r[c]) > v; }); return api; }, in: function (c, v) { q.f.push(function (r) { return v.map(String).indexOf(String(r[c])) >= 0; }); return api; } };
    return api;
  };
  // what the script does, in short (the real one is proven by sql-message-calendar.mjs)
  db.rpc = async function (name, p) {
    if (name !== 'hub_event_from_message' || db.failOn.rpc) { return { data: null, error: db.failOn.rpc || { code: 'PGRST202' } }; }
    db.asked = p; if (!db.t.hub_chats.some(function (c) { return c.id === p.p_chat && c.people.indexOf(p.p_me) >= 0; })) { return { data: null, error: { code: 'P0001', message: 'event_not_yours' } }; }
    var had = db.t.hub_chat_events.filter(function (l) { return l.line_id === p.p_line && l.what === p.p_what && (p.p_what === 'meeting' || l.made_by === p.p_me) && db.t.calendar_events.some(function (e) { return e.id === l.event_id && e.status !== 'cancelled'; }); })[0];
    if (had) { return { data: [{ event_id: had.event_id, made: false }], error: null }; }
    if (!db.t.hub_chat_lines.some(function (l) { return l.id === p.p_line; })) { return { data: null, error: { code: 'P0001', message: 'event_line' } }; }
    var id = '77777777-7777-4777-8777-' + ('000000000000' + (++db.n)).slice(-12);
    db.t.calendar_events.push({ id: id, title: p.p_title, description: p.p_text, event_date: p.p_date, event_time: p.p_time + ':00', time_zone: p.p_zone, event_type: p.p_what, attendees: p.p_people, assigned_to: p.p_people[0], created_by: p.p_me, status: 'scheduled', completed: false, all_day: false, declined_by: [] });
    db.t.hub_chat_events.push({ id: db.n, chat_id: p.p_chat, line_id: p.p_line, event_id: id, what: p.p_what, made_by: p.p_me }); return { data: [{ event_id: id, made: true }], error: null };
  };
  return db;
}
var keyN = 0; function key() { return 'press-' + ('0000000000000000' + (++keyN)).slice(-16); }

(async function () {
  console.log('\n1. The words and small rules');
  var E = lib('src/lib/chat-events.js');
  check('a meeting starts with everybody of the conversation on it, a reminder with me alone', E.firstPeople('meeting', [DANA, SAM, LEE], SAM).join() === [SAM, DANA, LEE].join() && E.firstPeople('reminder', [DANA, SAM], SAM).join() === SAM);
  check('one field for the place or the link', E.placeOrLink(' https://example.invalid/r ').link === 'https://example.invalid/r' && E.placeOrLink('Office,  2nd floor').place === 'Office, 2nd floor' && E.placeOrLink('javascript:alert(1)').link === '' && E.placeOrLink(null).place === '');
  var F = { title: 'Count', date: '2026-12-29', time: '09:15', clock: NY, people: [DANA] }; var miss = function (p, now) { return E.eventMissing(Object.assign({}, F, p), now || T0); };
  check('what is missing is said in a few words; a time that has passed is refused', miss({}) === '' && /title/.test(miss({ title: ' ' })) && /day/.test(miss({ date: '' })) && /time/.test(miss({ time: '' })) && /clock/.test(miss({ clock: 'UTC' })) && /passed/.test(miss({}, Date.parse('2026-12-29T14:15:00Z'))) && /who/.test(miss({ people: [] })));
  var on = { what: 'meeting', state: 'here', date: '2026-12-29', time: '09:15:00', zone: NY, made_by: DANA, line: 11 }; var st = function (p, now) { return E.eventState(Object.assign({}, on, p), now || T0); };
  check('how it stands: on, called off, done, over, taken out', st({}) === 'on' && st({ off: true }) === 'off' && st({ done: true }) === 'done' && st({}, T0 + 9e7) === 'past' && st({ state: 'gone' }) === 'gone');
  check('the block and the time in words', E.eventBlock(on, T0).label === 'Meeting' && E.eventBlock(Object.assign({}, on, { off: true }), T0).label === 'Meeting called off' && E.eventBlock(Object.assign({}, on, { what: 'reminder', done: true }), T0).label === 'Reminder done' && E.eventWhen(on) === 'Tue, Dec 29 · 9:15 AM New York · 4:15 PM Cairo');
  check('one meeting at a time for a message; a reminder for each person', !E.mayMakeEvent([on], 11, 'meeting', SAM, T0) && E.mayMakeEvent([on], 12, 'meeting', SAM, T0) && E.mayMakeEvent([on], 11, 'reminder', SAM, T0) && E.mayMakeEvent([Object.assign({}, on, { off: true })], 11, 'meeting', SAM, T0) && !E.mayMakeEvent([Object.assign({}, on, { what: 'reminder' })], 11, 'reminder', DANA, T0) && E.mayMakeEvent([Object.assign({}, on, { what: 'reminder' })], 11, 'reminder', SAM, T0));

  console.log('\n2. Making it');
  var S = lib('src/lib/chat-events-server.js'); var db = makeDb();
  var body = function (p) { return Object.assign({ id: CHAT, line: 11, what: 'meeting', title: ' Count  again ', text: '12 pallets are missing.', date: '2026-12-29', time: '09:15', clock: NY, people: [LEE, DANA, SAM], place: 'https://example.invalid/r', key: key() }, p); };
  var m = await S.eventFromMessage(db, DANA, body(), T0);
  check('a meeting: title, words, day, clock, people and link go into the calendar, who makes it stands first', m.ok && !m.already && db.asked.p_title === 'Count again' && db.asked.p_people.join() === [DANA, LEE, SAM].join() && db.asked.p_zone === NY && db.asked.p_link === 'https://example.invalid/r' && db.asked.p_place === '', [m, db.asked]);
  check('the others get an ALERT and the e-mail of a new entry, with both times; not the person who made it (Max 28 Dec 2026: "even an invite to a meeting")', rang.length === 1 && rang[0][0] === [LEE, SAM].sort().join() && rang[0][1].kind === 'meeting_change' && /you are invited$/.test(rang[0][1].title) && rang[0][1].url === '/?meet=' + m.event.id && mailed.length === 1 && mailed[0][0].sort().join() === [LEE, SAM].sort().join() && mailed[0][2].indexOf('Tue, Dec 29 · 9:15 AM New York · 4:15 PM Cairo') > 0, [rang, mailed]);
  var rem = db.t.scheduled_reminders; check('and the reminder e-mails as for every entry, only those still to come', rem.length === 9 && rem.filter(function (r) { return r.remind_type === '30min_before'; }).every(function (r) { return r.scheduled_for === '2026-12-29T13:45:00.000Z'; }), rem.length);
  check('it is written in the audit trail and the daily log', db.t.audit_log.length === 1 && /Created meeting from a message/.test(db.t.daily_log[0].entry_text));
  mailed = []; rang = []; var again = await S.eventFromMessage(db, SAM, body(), T0); check('somebody presses it later: the one that is there, no second e-mail', again.ok && again.already && again.event.id === m.event.id && mailed.length === 0 && rang.length === 0 && db.t.calendar_events.length === 1);
  var r = await S.eventFromMessage(db, DANA, body({ what: 'reminder', people: [DANA], place: '' }), T0); check('a reminder for me: no e-mail to anybody, nothing waiting', r.ok && r.event.what === 'reminder' && mailed.length === 0 && rang.length === 0 && db.t.scheduled_reminders.length === 9);
  var no = async function (p, me, d) { var x = await S.eventFromMessage(d || db, me || DANA, body(Object.assign({ line: 12 }, p)), T0); return x.ok ? 'made' : x.why; };
  var got = [await no({ title: '' }), await no({ date: '2026-02-30' }), await no({ time: '' }), await no({ clock: 'UTC' }), await no({ date: '2026-12-27' }), await no({ people: [] }), await no({ people: [LEFT] }), await no({ people: [BOOKS] }), await no({ people: ['x'] }), await no({ what: 'call' }), await no({ key: '' }), await no({ text: new Array(4100).join('x') }), await no({ line: 99 }), await no({}, KIM)];
  check('refused: no title, no day, no time, no clock, in the past, nobody, somebody who left, an outside role, a third kind, no key, too long, no message, not in the conversation', got.join() === 'event_title,event_when,event_when,event_when,event_past,event_people,event_people,event_people,bad,bad,bad,event_long,event_line,not_yours', got);
  CLOSED[DANA] = true; S.forgetEvents(); var shut = await no({}); var can = (await S.eventsOfChat(db, DANA, CHAT)).can; delete CLOSED[DANA]; S.forgetEvents(); check('the Calendar is switched off for this person: no button, and the server refuses', shut === 'event_off' && can === false);
  var d2 = makeDb(); d2.failOn.rpc = { code: 'PGRST202' }; var nr = await no({}, DANA, d2); d2.failOn = { perms: true }; var pr = await no({}, DANA, d2); d2.failOn = { users: true }; var ur = await no({}, DANA, d2);
  check('the script was not run, or something cannot be read: plain refusals, nothing is made', nr === 'event_not_ready' && pr === 'read' && ur === 'read' && !d2.t.calendar_events.length);

  console.log('\n3. What the message shows');
  var see = async function (me) { return (await S.eventsOfChat(db, me, CHAT)).list; };
  var mine = await see(DANA), theirs = await see(LEE); check('the meeting shows to everybody in the conversation, my reminder only to me', mine.length === 2 && theirs.length === 1 && theirs[0].what === 'meeting' && mine[0].people.length === 3, [mine, theirs]);
  var row = db.t.calendar_events[0]; row.event_time = '10:00:00'; var moved = (await see(LEE))[0]; row.declined_by = [LEE]; var dec = (await see(LEE))[0]; row.status = 'cancelled'; var offd = (await see(LEE))[0]; row.status = 'scheduled'; row.completed = true; var held = (await see(LEE))[0];
  check('moved, declined, called off or held in the Calendar: the message says it by itself', E.eventWhen(moved) === 'Tue, Dec 29 · 10:00 AM New York · 5:00 PM Cairo' && dec.no[0] === LEE && E.eventState(offd, T0) === 'off' && E.eventState(held, T0) === 'done');
  db.t.calendar_events.shift(); var gone = (await see(LEE))[0]; check('taken out of the calendar: it says so, with no name and no time', gone.state === 'gone' && gone.date === undefined && gone.people === undefined);
  var d3 = makeDb(); d3.failOn.hub_chat_events = { code: 'PGRST205' }; S.forgetEvents(); var before = await S.eventsOfChat(d3, DANA, CHAT); S.forgetEvents(); d3.failOn.hub_chat_events = true; var fault = await S.eventsOfChat(d3, DANA, CHAT); check('before the script: no button and nothing on the message; a fault: the screen keeps what it has', before.can === false && before.list.length === 0 && fault.list === null);

  console.log('\n4. The way back');
  S.forgetEvents(); var d4 = makeDb(); var made = await S.eventFromMessage(d4, DANA, body({ people: [DANA, KIM] }), T0); var from = async function (me) { return (await S.messageOfEvent(d4, me, made.event.id)).from; };
  var fDana = await from(DANA), fKim = await from(KIM); check('from the entry to the message: only for the people in the conversation; somebody invited from outside it is told nothing', fDana.chat === CHAT && fDana.line === 11 && fDana.by === SAM && fKim === null && Object.keys(fDana).indexOf('body') === -1, [fDana, fKim]);
  check('an entry that was not made of a message: nothing', (await S.messageOfEvent(d4, DANA, SAM)).from === null && (await S.messageOfEvent(d4, DANA, 'x')).ok === false);

  console.log('\n5. The reminder rings 15 minutes before and at its time');
  var M = lib('src/lib/meeting-soon.js'); var ev = { id: SAM, title: 'Call the yard', event_type: 'reminder', event_date: '2026-12-29', event_time: '09:00', time_zone: NY, attendees: [DANA], assigned_to: DANA, status: 'scheduled' }; var AT = Date.parse('2026-12-29T14:00:00Z');
  var due = function (left, p) { return M.dueNow([Object.assign({}, ev, p)], AT - left).length === 1; };
  check('at its time and 15 minutes before (Max 28 Dec), not in between; up to 20 minutes late when it could not ring; never when it is done or called off', due(0) && due(20000) && due(15 * 60000) && !due(5 * 60000) && !due(16 * 60000) && due(-15 * 60000) && !due(-21 * 60000) && !due(0, { completed: true }) && !due(0, { status: 'cancelled' }));
  var P = M.soonPush(ev, [], AT); check('it says what it is about, both times, and opens that reminder', P.kind === 'calendar_reminder' && P.title === 'KTC Hub · Reminder: Call the yard' && P.body.indexOf('9:00 AM New York · 4:00 PM Cairo') === 0 && P.url === '/?meet=' + SAM);
  var over = function (p) { return M.soonOver(Object.assign({}, ev, p), DANA, AT, AT + 9e8); }; check('it waits until it is opened or done; moved, done or called off: it closes', over({}) === '' && /done/.test(over({ completed: true })) && /moved/.test(over({ event_time: '10:00' })) && /called off/.test(over({ status: 'cancelled' })) && /not for you/.test(over({ attendees: [SAM], assigned_to: SAM })));
  var PA = lib('src/lib/phone-alerts.js'); check('it is written down like every alert', PA.alertLines(P, [DANA], [], null, AT, 'x')[0].subject === 'MEET:' + SAM + ':' + AT / 60000 && lib('src/lib/alert-rules.js').alertIsOn('calendar_reminder', null));

  console.log('\n6. The screens');
  put('src/lib/supabase.js', { supabase: { from: function () { return {}; } }, dbInsert: function () {}, dbUpdate: function () {} }); put('src/lib/hub-fetch.js', { hubFetch: function () { return Promise.resolve({ json: function () { return {}; } }); } });
  var R = require('react'), D = require('react-dom/server'); var U = lib('src/components/ChatEvent.jsx'); var draw = function (x, p) { return D.renderToStaticMarkup(R.createElement(x, p)); }; var names = {}; names[DANA] = 'Dana'; names[SAM] = 'Sam'; names[LEE] = 'Lee'; var nameOf = function (id) { return names[id]; };
  var acts = function (can, open) { return draw(U.LineActs, { can: can, on: function () {}, startOpen: open }); }; var cnt = function (h, w) { return h.split(w).length - 1; };
  check('under a message ONE button; the three choices come when it is pressed', cnt(acts(['ticket', 'reminder', 'meeting']), '<button') === 1 && /Ticket, reminder, meeting/.test(acts(['ticket', 'reminder', 'meeting'])) && cnt(acts(['ticket', 'reminder', 'meeting'], true), '<button') === 4 && /Add reminder to calendar/.test(acts(['ticket', 'reminder', 'meeting'], true)) && /Create meeting in calendar/.test(acts(['reminder', 'meeting'], true)));
  check('only one choice left: it stands there by itself; none: nothing', /data-hub-chats="ticket-on-this"/.test(acts(['ticket'])) && cnt(acts(['ticket']), '<button') === 1 && acts([]) === '');
  var form = function (p) { return draw(U.EventForm, { start: Object.assign({ what: 'meeting', from: 'Sam', title: 'Count', text: '12 pallets are missing.', date: '', time: '', clock: NY, who: [DANA, SAM, LEE], people: [{ id: DANA, name: 'Dana' }, { id: SAM, name: 'Sam' }, { id: LEE, name: 'Lee' }], team: [{ id: KIM, name: 'Kim' }] }, p), me: DANA, onMake: function () {}, onBack: function () {} }); };
  var f1 = form(); check('the form of a meeting is filled in: title, words, everybody of the conversation; the day and the time are chosen', /value="Count"/.test(f1) && f1.indexOf('12 pallets are missing.') > 0 && cnt(f1, '✓ ') === 3 && /disabled=""[^>]*>.*?Create meeting/.test(f1.slice(f1.indexOf('event-make') - 60)) && /Choose the day/.test(f1), f1.slice(-600));
  var far = '2099-12-29'; var f2 = form({ date: far, time: '09:15' }); check('with a day and a time: the other clock beside it, and what everybody gets', /= 4:15 PM Cairo/.test(f2) && /alert 15 minutes before/.test(f2));
  var f3 = form({ what: 'reminder', who: [DANA], date: far, time: '09:00' }); check('a reminder: only me is chosen, no place, it rings 15 minutes before and at that time', cnt(f3, '✓ ') === 1 && f3.indexOf('event-place') === -1 && /You get an alert 15 minutes before, and again at that time/.test(f3));
  check('it says who can read the words, and one press leaves them out; it promises nothing', /Everybody who uses the Calendar can read the title and these words/.test(f1) && /Leave the words out/.test(f1) && !/private|nobody else|only you can/i.test(rd('src/components/ChatEvent.jsx').replace(/^\s*\/\/.*$/gm, '')));
  var card = draw(U.EventCard, { e: { id: LEE, what: 'meeting', state: 'here', date: far, time: '09:15', zone: NY, people: [DANA, SAM, LEE], no: [LEE], made_by: DANA }, me: DANA, nameOf: nameOf, onOpen: function () {} }); check('on the message: the day, both times, who comes and who not, and Open', /9:15 AM New York · 4:15 PM Cairo/.test(card) && />You, Sam · not coming: Lee/.test(card) && /data-hub-chats="event-open"/.test(card), card);
  var cg = draw(U.EventCard, { e: { id: LEE, what: 'meeting', state: 'gone', made_by: DANA }, me: DANA, nameOf: nameOf, onOpen: function () {} }); check('taken out: said, and nothing to open', /taken out/.test(cg) && cg.indexOf('event-open') === -1);

  console.log('\n7. Where it is connected');
  var HC = rd('src/components/HubChats.jsx'), RT = rd('src/app/api/chats/route.js'), PG = rd('src/app/page.jsx'), CT = rd('src/components/CalendarTab.jsx'), BX = rd('src/components/MeetingBox.jsx');
  check('the door has both actions, and every refusal has its words', /action === 'event_make'/.test(RT) && /action === 'event_from'/.test(RT) && ['event_title', 'event_when', 'event_past', 'event_people', 'event_long', 'event_off', 'event_line', 'event_write', 'event_not_ready'].every(function (w) { return RT.indexOf('  ' + w + ': [') > 0; }));
  check('a conversation brings its entries, and a look brings how they stand now', /events: o\.events, can_event: o\.can_event/.test(RT) && /events: k\.events, can_event: k\.can_event/.test(RT));
  check('Open on the message opens that entry alone; from there and from the Calendar back to the message', /onEvent=\{setMeetingOpen\}/.test(PG) && /extra=\{<EventFrom eventId=\{meetingOpen\}/.test(PG) && /<EventFrom eventId=\{editEvent\.id\}/.test(CT) && /onMessage=\{openChatHere\}/.test(PG) && /changeCalendar\(\{ id: id, action: 'done' \}\)/.test(BX));
  var CH = lib('src/lib/chats.js'); check('the small line is never an answer and never an unanswered message', lib('src/components/HubChats.jsx').systemWords({ kind: 'meeting_made', body: '' }) === 'put a meeting in the calendar' && !/meeting_made/.test(rd('src/lib/chats.js') + rd('src/lib/chats-server.js')) && !!CH);
  check('what was typed is kept when somebody goes back; a lost answer never makes two', /ticketKept\.current\[planning\.chat/.test(HC) && /action: 'event_make'/.test(HC) && /keyForSend\(ticketTry\.current, JSON\.stringify\(body\)/.test(HC));
  var sql = rd('sql/message-calendar.sql'); check('the script deletes nothing and gives browsers nothing', !/\bDELETE\b|DROP TABLE|\bTRUNCATE\b|DROP COLUMN/.test(sql.replace(/--.*$/gm, '')) && /ENABLE ROW LEVEL SECURITY/.test(sql) && /GRANT SELECT, INSERT ON public\.hub_chat_events TO service_role/.test(sql));
  check('What’s New tells it', /reminder or a meeting/i.test(rd('src/components/WhatsNewWidget.jsx')));
  console.log('\ntest-message-calendar: ' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('CRASH', e); process.exitCode = 1; });
