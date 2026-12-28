// v55.83-ALT — Max 28 Dec 2026: "KTC Hub encountered an error". The check of the calendar read the text of the files and pressed nothing.
// Here every box and every view of the calendar is really drawn: each kind of entry (also an old one that says no clock and has no length), before and
// after the script, as a plain person, as the maker, as the super admin. The first find of this test: Postpone on an entry without a clock.
// Invented people only.
const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:9'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test'; // no real address: nothing is read here
require('sucrase/register');
const React = global.React = require('react'); const { renderToStaticMarkup } = require('react-dom/server');
const src = path.join(__dirname, '..', 'src'); let n = 0; const wrong = [];
const draw = (why, c, p) => { n += 1; try { const h = renderToStaticMarkup(React.createElement(c, p)); assert.ok(typeof h === 'string'); return h; } catch (e) { wrong.push(why + ': ' + String(e.message).slice(0, 120)); return ''; } };
const load = f => require(path.join(src, f)); const has = f => fs.existsSync(path.join(src, f));
const T = load('lib/calendar-time.js'); const K = load('lib/meeting-clock.js'); const NY = K.NEW_YORK; const CAI = K.CAIRO;
const id = c => c.repeat(8) + '-0000-4000-8000-' + c.repeat(12); const ME = id('a'), SAM = id('b'), KIM = id('c'), OWNER = id('d'), CUST = id('9');
const users = [[ME, 'Dana', 'sales'], [SAM, 'Sam', 'sales'], [KIM, 'Kim', 'admin'], [OWNER, 'Owner', 'super_admin']].map(x => ({ id: x[0], name: x[1], role: x[2], active: true }));
const now = Date.now(); const today = K.onClock(now, NY).date; const day = d => new Date(Date.parse(today + 'T12:00:00Z') + d * 864e5).toISOString().slice(0, 10);
const words = iso => String(iso); const none = () => {}; const nameOf = u => (users.find(x => x.id === u) || {}).name || '—';

// 1. every entry there can be
let k = 0; const ev = more => { k += 1; return Object.assign({ id: '77777777-7777-4777-8777-' + ('000000000000' + k).slice(-12), title: 'Entry ' + k, event_type: 'meeting', event_date: day(1), event_time: '10:00:00', time_zone: NY, all_day: false,
  status: 'scheduled', event_status: null, completed: false, created_by: ME, assigned_to: ME, attendees: [ME, SAM], declined_by: [], decline_reasons: {}, recurring: 'none', recurrence_interval: 1, notes_count: 0, created_at: new Date(now - 9e8).toISOString() }, more); };
const kinds = {
  'a plain meeting': {}, 'no clock said': { time_zone: null }, 'no time': { event_time: null }, 'the whole day': { all_day: true, event_time: null }, 'a time that cannot be read': { event_time: 'noon' },
  'today': { event_date: day(0) }, 'over': { event_date: day(-3) }, 'held': { event_date: day(-3), completed: true, event_status: 'attended', notes_count: 2 }, 'called off': { status: 'cancelled', cancelled_at: new Date(now).toISOString(), cancelled_by: SAM, cancellation_reason: 'The road is closed' },
  'waits for a new day': { event_status: 'postponed', event_date: day(-1) }, 'repeats': { series_id: id('4'), recurring: 'weekly' }, 'a visit': { event_type: 'visit', customer_id: CUST, location: 'Their shop' }, 'a reminder': { event_type: 'reminder', attendees: [ME] },
  'a task': { event_type: 'task' }, 'a kind nobody knows': { event_type: 'something' }, 'no kind': { event_type: null }, 'somebody said no': { declined_by: [SAM], decline_reasons: { [SAM]: 'In the warehouse' } }, 'nobody on it': { attendees: null, assigned_to: null, declined_by: null, decline_reasons: null },
  'people who left': { attendees: [ME, id('e')], created_by: id('e') }, 'a link': { join_link: 'https://meet.example.com/abc', description: 'اجتماع' }, 'no title': { title: null } };
const kits = [['before the script', {}], ['no length said', { length_min: null }], ['45 minutes', { length_min: 45 }]].concat(has('lib/calendar-results.js') ? [['answers, nobody yet', { length_min: 30, accepted_by: null, other_times: null, not_held_reason: null }],
  ['answers', { length_min: 30, accepted_by: [ME], other_times: { [SAM]: { date: day(3), time: '17:00', clock: CAI, scope: 'one', words: 'After the truck' } }, not_held_reason: null }]] : []);
const lists = {}; for (const [kit, more] of kits) { lists[kit] = Object.keys(kinds).map(name => Object.assign(ev(kinds[name]), more, { called: name })); }

// 2. the box of an entry, in each of its states
const Edit = load('components/CalendarEdit.jsx').default; const customers = [{ id: CUST, name: 'Invented Shop' }];
const hours = [{ person_id: ME, time_zone: NY, from_time: '08:00:00', to_time: '17:00:00', is_set: true }, { person_id: KIM, time_zone: CAI, from_time: '10:00:00', to_time: '18:00:00', is_set: true }];
const off = [{ person_id: SAM, first_day: day(1), last_day: day(2), id: 'off1' }]; const aroundOf = (list, full) => ({ list: T.busyList(list), hours: full ? hours : [], off: full ? off : [], free: [], zone: NY });
for (const kit of Object.keys(lists)) { const around = aroundOf(lists[kit], kit !== 'before the script');
  for (const e of lists[kit]) { for (const [me, role] of [[ME, 'sales'], [SAM, 'sales'], [KIM, 'admin'], [OWNER, 'super_admin']]) { for (const start of ['', 'postpone', 'cancel']) {
    for (const take of start === 'postpone' && me === ME ? [null, { date: day(2), time: '15:00', clock: CAI }] : [null]) {
      const h = draw([kit, e.called, role, start || 'open', take ? 'a free time taken' : ''].join(', '), Edit, { event: e, start, me, role, users, customers, today, fmtWhen: words, around, take, onClose: none, onDone: none, onAnswered: none, onSaid: none, extra: null });
      if (h && !h.includes('data-calendar="edit"')) { wrong.push('no box: ' + kit + ', ' + e.called); } } } } } }

// 3. the views, full and empty, on both clocks
const V = load('components/CalendarViews.jsx'); const Bits = load('components/CalendarBits.jsx'); const P = load('components/CalendarPeople.jsx'); const New = load('components/CalendarNew.jsx').default;
for (const kit of Object.keys(lists).concat('nothing')) { const list = lists[kit] || []; const around = aroundOf(list, kit !== 'before the script' && kit !== 'nothing');
  for (const zone of [NY, CAI]) { const days = V.byDay(list, zone); const all = { days, today, now, zone, me: ME, nameOf, customerOf: () => 'Invented Shop', clash: {}, around, onOpen: none, onDay: none, onHour: none, onMore: none, many: 60 }; const at = kit + ', ' + zone + ', ';
    for (const date of [day(-3), today, day(1)]) { draw(at + 'week', V.WeekView, { ...all, date }); draw(at + 'day', V.DayView, { ...all, date, list: days[date] || [], buttonsOf: () => null, cardButtons: () => null }); draw(at + 'strip', V.DayStrip, { ...all, date });
      for (const narrow of [false, true]) { draw(at + 'month', V.MonthView, { ...all, date, narrow }); } draw(at + 'list', V.ListView, { ...all, date }); }
    draw(at + 'who is free', P.WhoIsFree, { around, users, me: ME, today, start: {}, now, ready: kit !== 'before the script', onTake: none, onClose: none });
    for (const role of ['sales', 'admin', 'super_admin']) { draw(at + 'hours, ' + role, P.HoursBox, { around, users, me: role === 'super_admin' ? OWNER : ME, role, today, zone, now, events: list, onSaved: none, onClose: none }); }
    for (const preset of [null, {}, { people: [SAM] }, { date: day(1), time: '10:00', clock: CAI, minutes: 30, people: [ME, KIM] }]) { for (const inline of [true, false]) { draw(at + 'new', New, { me: ME, users, customers, around, ready: true, zone, today, preset, inline, onClose: none, onSaved: none }); } }
    for (const e of list) { draw(at + 'line, ' + e.called, Bits.EventLine, { ev: e, me: ME, nameOf, customerOf: () => '', zone, now, clash: false, onOpen: none, showDay: true }); }
    if (has('components/CalendarWork.jsx')) { draw(at + 'customer visits', load('components/CalendarWork.jsx').default, { events: list, today, nameOf, customerOf: () => 'Invented Shop', onOpen: none, onClose: none }); }
    if (has('components/CalendarAsks.jsx')) { const A = load('components/CalendarAsks.jsx'); draw(at + 'waiting for an answer', A.default, { asks: A.calendarAsks(list, ME, now), me: ME, nameOf, onOpen: none, onMove: none, onDone: none }); } } }

// 4. a clock that is not said is Cairo, wherever it is asked: an empty one given to the browser stops the whole screen
for (const z of ['', null, undefined]) { n += 1; try { assert.equal(K.onClock(now, z).time, K.onClock(now, CAI).time); assert.equal(K.momentOf(today, '10:00', z), K.momentOf(today, '10:00', CAI)); } catch (e) { wrong.push('the clock "' + z + '": ' + e.message); }
  draw('length, no clock', Bits.LengthPick, { value: 45, date: day(1), time: '10:00', zone: z, type: 'meeting', onChange: none }); draw('length, no time', Bits.LengthPick, { value: 0, date: '', time: '', zone: z, type: '', onChange: none }); }
n += 1; if (K.hereClock('Europe/Berlin') !== CAI || K.hereClock('No/Where') !== NY) { wrong.push('the clock of a computer in another country'); }

// 4b. step 4: the days of orders in every view, the box of the link, and all of it once more in Arabic
if (has('components/CalendarSay.jsx')) {
  const { CalendarLang } = load('components/CalendarSay.jsx'); const { orderMarks } = load('lib/calendar-mine.js'); const Links = load('components/CalendarLinks.jsx').default;
  const inAr = (why, c, p) => { n += 1; try { const h = renderToStaticMarkup(React.createElement(CalendarLang.Provider, { value: 'ar' }, React.createElement(c, p))); assert.ok(typeof h === 'string'); return h; } catch (e) { wrong.push('Arabic, ' + why + ': ' + String(e.message).slice(0, 120)); return ''; } };
  const us = { list: [{ id: 'us-load-1', order: 501, what: 'load', number: '1002-77', date: day(1), done: false }, { id: 'us-arrive-1', order: 501, what: 'arrive', number: '1002-77', date: day(3), done: false }, { id: 'us-load-2', order: 502, what: 'load', number: '1002-78', date: day(-1), done: true }], read_at: null };
  const egypt = { list: [{ id: 'eg-1', receipt: '5188', what: 'expected', number: '5188', date: day(1) }, { id: 'eg-2', receipt: '5190', what: 'arrive', number: '5190', date: today }] };
  for (const [name, days1] of [['both', { us, egypt }], ['only US', { us, egypt: null }], ['only Egypt', { us: null, egypt }], ['not read', { us: { error: 'read' }, egypt: null }], ['nothing', null]]) {
    const marks = orderMarks(days1); for (const base of [[], lists[Object.keys(lists).pop()]]) { const list = base.concat(marks); const around = aroundOf(list, true);
      for (const zone of [NY, CAI]) { const days = V.byDay(list, zone); const all = { days, today, now, zone, me: ME, nameOf, customerOf: () => 'Invented Shop', clash: {}, around, onOpen: none, onDay: none, onHour: none, onMore: none, many: 60 }; const at = 'orders ' + name + ', ' + base.length + ', ' + zone + ', ';
        for (const d of [draw, inAr]) { d(at + 'week', V.WeekView, { ...all, date: today }); d(at + 'strip', V.DayStrip, { ...all, date: today }); d(at + 'list', V.ListView, { ...all, date: today }); for (const narrow of [false, true]) { d(at + 'month', V.MonthView, { ...all, date: today, narrow }); } for (const o of [today, day(1), day(-1)]) { d(at + 'day', V.DayView, { ...all, date: o, list: days[o] || [], buttonsOf: () => null, cardButtons: () => null }); }
          for (const both of [true, false]) { d(at + 'legend', V.Legend, { both, clash: true, orders: marks.length ? ['us', 'egypt'] : [] }); } for (const m of marks) { d(at + 'line', Bits.EventLine, { ev: m, me: ME, nameOf, customerOf: () => '', zone, now, clash: false, onOpen: none, showDay: true }); } } } } }
  const mines = { 'before the script': { ok: true, ready: false }, 'nothing chosen': { ok: true, ready: true, lang: '', may: { us: true, egypt: true }, on: { us: false, egypt: false }, link: { on: false, made_at: null, read_at: null } }, 'all on': { ok: true, ready: true, lang: 'ar', may: { us: true, egypt: true }, on: { us: true, egypt: true }, link: { on: true, made_at: new Date(now - 9e8).toISOString(), read_at: new Date(now).toISOString() } },
    'no orders at all': { ok: true, ready: true, lang: 'en', may: { us: false, egypt: false }, on: {}, link: { on: true, made_at: new Date(now).toISOString(), read_at: null } }, 'only Egypt': { ok: true, ready: true, lang: '', may: { us: false, egypt: true }, on: { us: false, egypt: true }, link: { on: false } }, 'not there': null };
  for (const k1 of Object.keys(mines)) { for (const lang of ['en', 'ar']) { for (const trouble of [null, { us: true, egypt: true }]) { (lang === 'ar' ? inAr : draw)('the link box, ' + k1, Links, { mine: mines[k1], lang, trouble, onLang: none, onMine: none, fmtWhen: words, onClose: none }); } } }
  const full = lists[Object.keys(lists).pop()]; const around = aroundOf(full, true);
  for (const e of full) { for (const [me, role] of [[ME, 'sales'], [SAM, 'sales'], [OWNER, 'super_admin']]) { for (const start of ['', 'postpone', 'cancel']) { const h = inAr(e.called + ', ' + role + ', ' + (start || 'open'), Edit, { event: e, start, me, role, users, customers, today, fmtWhen: words, around, onClose: none, onDone: none, onAnswered: none, onSaid: none, extra: null }); if (h && !(h.includes('data-calendar="edit"') && h.includes('dir="rtl"'))) { wrong.push('Arabic, no box from right to left: ' + e.called); } } } inAr('line, ' + e.called, Bits.EventLine, { ev: e, me: ME, nameOf, customerOf: () => '', zone: NY, now, clash: true, onOpen: none, showDay: true }); }
  for (const u of users) { inAr('hours, ' + u.role, P.HoursBox, { around, users, me: u.id, role: u.role, today, zone: NY, now, events: full, onSaved: none, onClose: none }); inAr('customer visits', load('components/CalendarWork.jsx').default, { events: full, today, nameOf, customerOf: () => 'Invented Shop', onOpen: none, onClose: none }); }
  inAr('who is free', P.WhoIsFree, { around, users, me: ME, today, start: {}, now, ready: true, onTake: none, onClose: none }); for (const inline of [true, false]) { inAr('new', New, { me: ME, users, customers, around, ready: true, zone: NY, today, preset: { date: day(1), time: '10:00', clock: CAI, minutes: 30, people: [ME, KIM] }, inline, onClose: none, onSaved: none }); }
}

// 5. the whole calendar and the calendar on Home, as they stand before anything is read
const Tab = load('components/CalendarTab.jsx').default; const Home = load('components/HomeCalendar.jsx').default;
for (const u of users) { draw('the calendar, ' + u.role, Tab, { customers, user: { id: u.id }, userProfile: u, users, tickets: [], onOpenTicket: none, onReload: none }); draw('Home, ' + u.role, Home, { me: u.id, role: u.role, users, posts: [], n: 0, onOpen: none, onMove: none, onCalendar: none, onSaid: none }); }
draw('the calendar, nobody known yet', Tab, { customers: [], user: null, userProfile: null, users: [], tickets: [] });

assert.ok(!wrong.length, wrong.length + ' cannot be drawn:\n  ' + [...new Set(wrong)].slice(0, 12).join('\n  '));
console.log(n + ' passed, 0 failed');
