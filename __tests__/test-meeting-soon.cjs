// An alert 15 minutes before a meeting, and every calendar time on both clocks. Max 27 Dec 2026: "the alert should also remind you if there's
// a meeting scheduled. Okay, you get an alert before 15 minutes before the meeting." and, asked which clock a 9:15 AM meeting is on: "both times".
// PROVES (the REAL rules, server code, doors and screens; a pretend database; invented people; no network, no live data):
//   1. the two clocks, summer time included; 2. which entries ring, who and when; 3. the job of every minute: once per person and start, a moved
//   meeting again, never for one called off, declined or checked in; 4. the two doors; 5. the alert closes by itself; 6. the reminder e-mails;
//   7. the screens; 8. where it is connected. The script itself runs on a real database: sql-calendar-clock.mjs.
//   node __tests__/test-meeting-soon.cjs
var fs = require('fs'); var path = require('path'); require('sucrase/register');
var ROOT = process.env.HUB_ROOT || path.join(__dirname, '..'); process.exitCode = 1; var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function lib(rel) { return require(path.join(ROOT, rel)); }
function put(rel, exports) { var p = path.join(ROOT, rel); require.cache[p] = { id: p, filename: p, loaded: true, exports: exports }; }
var DANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', LEE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', KIM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', LEFT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', BOOKS = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
var E1 = '11111111-2222-4333-8444-555555555551', E2 = '11111111-2222-4333-8444-555555555552', E3 = '11111111-2222-4333-8444-555555555553', SERIES = '99999999-2222-4333-8444-555555555559';
var MIN = 60000;

// a pretend database: the calendar, the team, the marks, the check-ins
function makeDb(t) {
  var db = { t: Object.assign({ calendar_events: [], users: [], hub_alert_marks: [], meeting_checkins_21: [], hub_alert_rules_now: [] }, t), failOn: {}, calls: [] };
  db.from = function (table) {
    var q = { op: 'select', f: [], lim: 1e6 };
    var run = function () {
      db.calls.push(table + ':' + q.op); if (db.failOn[table]) { return { data: null, error: { message: 'pretend fault' } }; }
      if (q.op === 'insert') { if (db.t[table].some(function (r) { return r.mark === q.p.mark; })) { return { data: null, error: { code: '23505' } }; } db.t[table].push(q.p); return { data: null, error: null }; }
      return { data: (db.t[table] || []).filter(function (r) { return q.f.every(function (g) { return g(r); }); }).slice(0, q.lim), error: null };
    };
    var api = { then: function (a, b) { return Promise.resolve().then(run).then(a, b); }, select: function (c) { db.cols = c; return api; }, insert: function (p) { q.op = 'insert'; q.p = p; return api; }, limit: function (n) { q.lim = n; return api; }, order: function () { return api; },
      maybeSingle: function () { return Promise.resolve().then(run).then(function (r) { return { data: r.data ? r.data[0] || null : null, error: r.error }; }); } };
    [['eq', function (a, b) { return a === b; }], ['in', function (a, b) { return b.indexOf(a) >= 0; }], ['gte', function (a, b) { return a >= b; }], ['lte', function (a, b) { return a <= b; }]].forEach(function (x) { api[x[0]] = function (c, v) { q.f.push(function (r) { return x[1](r[c], v); }); return api; }; });
    return api;
  };
  return db;
}
var TEAM = [{ id: DANA, name: 'Dana', role: 'admin', active: true }, { id: SAM, name: 'Sam', role: 'sales', active: true }, { id: LEE, name: 'Lee', role: 'sales', active: true }, { id: KIM, name: 'Kim', role: 'sales', active: true }, { id: LEFT, name: 'Left', role: 'sales', active: false }, { id: BOOKS, name: 'Books', role: 'accountant', active: true }];
function meet(p) { return Object.assign({ id: E1, title: 'Review of the load', event_date: '2026-12-29', event_time: '09:15:00', time_zone: 'America/New_York', event_type: 'meeting', status: 'scheduled', assigned_to: DANA, attendees: [DANA, SAM], declined_by: null, all_day: false, completed: false, created_by: DANA }, p); }

(async function () {
  console.log('\n1. The two clocks');
  var K = lib('src/lib/meeting-clock.js'); var NY = K.NEW_YORK, CA = K.CAIRO;
  var both = function (d, t, z) { return K.bothTimes({ event_date: d, event_time: t, time_zone: z }); };
  check('9:15 in New York is 4:15 PM in Cairo, whichever of the two it was typed on', both('2026-12-29', '09:15:00', NY) === '9:15 AM New York · 4:15 PM Cairo' && both('2026-12-29', '16:15', CA) === '9:15 AM New York · 4:15 PM Cairo');
  check('summer time by the real clocks: 7 hours in January and July, 6 in the weeks when only New York has changed', both('2027-01-12', '09:15', NY) === '9:15 AM New York · 4:15 PM Cairo' && both('2027-07-12', '09:15', NY) === '9:15 AM New York · 4:15 PM Cairo' && both('2027-04-05', '09:15', NY) === '9:15 AM New York · 3:15 PM Cairo');
  check('another day on the other clock says which day', both('2026-12-29', '21:00', NY) === '9:00 PM New York · 4:00 AM Cairo (Wed)' && both('2026-12-29', '01:00', CA) === '6:00 PM New York (Mon) · 1:00 AM Cairo');
  check('an old entry without a clock is read as Cairo time, and the Hub knows nobody said it', both('2026-12-29', '09:15', null) === '2:15 AM New York · 9:15 AM Cairo' && K.clockSaid({ time_zone: null }) === false && K.clockSaid({ time_zone: 'Europe/Paris' }) === false && K.clockSaid({ time_zone: NY }));
  check('no time, all day or nonsense: no time is made up', K.bothTimes({ event_date: '2026-12-29' }) === '' && K.bothTimes(meet({ all_day: true })) === '' && both('2026-12-29', '29:99', NY) === '' && both('soon', '09:15', NY) === '' && K.bothTimes(null) === '');
  check('the day and both times in words', K.whenWords(meet()) === 'Tue, Dec 29 · 9:15 AM New York · 4:15 PM Cairo' && K.whenWords({ event_date: '2026-12-29' }) === 'Tue, Dec 29');
  check('the form shows the other clock at once', K.otherTime('2026-12-29', '09:15', NY) === '4:15 PM Cairo' && K.otherTime('2026-12-29', '16:15', CA) === '9:15 AM New York' && K.otherTime('', '09:15', NY) === '');
  check('a new entry starts on the clock of the computer: Egypt = Cairo, America = New York, elsewhere the nearer one', K.hereClock('Africa/Cairo') === CA && K.hereClock('America/Chicago') === NY && K.hereClock('Europe/Berlin') === CA && K.hereClock('America/Los_Angeles') === NY && K.hereClock('No/Where') === NY);
  var old = function (p) { return meet(Object.assign({ time_zone: null }, p)); };
  check('who may say the clock of an old entry: who made it, with no maker who has it, and the owner', K.maySayClock(old(), DANA, 'sales') && !K.maySayClock(old(), SAM, 'admin') && K.maySayClock(old({ created_by: null, assigned_to: SAM }), SAM, 'sales') && K.maySayClock(old(), KIM, 'super_admin') && !K.maySayClock(null, DANA, ''));
  var ask = K.clocksToSay([old({ id: E2, series_id: SERIES, event_date: '2026-12-31' }), old({ id: E1, series_id: SERIES }), old({ id: E3 }), meet({ id: 'a' }), old({ id: 'b', event_date: '2026-12-01' }), old({ id: 'c', status: 'cancelled' }), old({ id: 'd', created_by: SAM }), old({ id: 'e', event_time: null })], DANA, '2026-12-28');
  check('the question comes once for a repeating entry (its next day), only for my own, only for days to come', ask.map(function (e) { return e.id; }).join() === [E1, E3].join(), ask.map(function (e) { return e.id; }));

  console.log('\n2. Which entries ring, who and when');
  var S = lib('src/lib/meeting-soon.js'); var AT = K.startOf(meet()); // 14:15 UTC
  check('the start is the moment on its own clock', AT === Date.parse('2026-12-29T14:15:00Z'));
  var due = function (ev, left) { return S.dueNow([ev], AT - left).length === 1; };
  check('15 minutes before: the nearest minute rings, not 16 minutes before', due(meet(), 15 * MIN) && due(meet(), 15.5 * MIN) && !due(meet(), 15.6 * MIN) && !due(meet(), 60 * MIN));
  check('a meeting made 5 minutes before its start still rings; one that started does not', due(meet(), 5 * MIN) && !due(meet(), 0) && !due(meet(), -3 * MIN));
  check('called off, postponed, completed, no time, all day: no alert', [{ status: 'cancelled' }, { event_status: 'Postponed' }, { cancelled_at: 'x' }, { completed: true }, { event_time: null }, { all_day: true }].every(function (p) { return !due(meet(p), 15 * MIN); }));
  check('calls and visits ring too (ALQ), but not an old one whose clock nobody said (it got 9:00 by itself); tasks do not', ['call', 'visit'].every(function (t) { return due(meet({ event_type: t }), 15 * MIN) && !due(meet({ event_type: t, time_zone: null }), S.startOf ? 0 : 15 * MIN) && S.ringsBefore(meet({ event_type: t, time_zone: null })) === false; }) && ['task', 'deadline', 'constructor', undefined].every(function (t) { return !due(meet({ event_type: t }), 15 * MIN); }));
  var V = S.soonPush(meet({ event_type: 'visit', title: 'Visit Invented Shop' }), ['Sam'], AT - 15 * MIN); check('a visit: the locked phone does not name the customer, the Hub does', V.title === 'KTC Hub · Visit in 15 minutes' && V.body.indexOf('Invented') === -1 && V.inside.indexOf('Visit Invented Shop\n9:15 AM New York') === 0 && S.soonPush(meet(), [], AT - 15 * MIN).inside === undefined, V);
  var rem = function (p) { return meet(Object.assign({ event_type: 'reminder', title: 'Call the yard' }, p)); }; var ring = function (p, left) { return S.ringOf(rem(p), AT - left); };
  check('a reminder (Max 28 Dec 2026): 15 minutes before AND at its time; done in between: not again; set for 3 minutes from now: only at its time', ring({}, 15 * MIN) === 'early' && ring({}, 16 * MIN) === '' && ring({}, 6 * MIN) === 'early' && ring({}, 3 * MIN) === '' && ring({}, 0) === 'time' && ring({}, -10 * MIN) === 'time' && ring({}, -21 * MIN) === '' && ring({ completed: true }, 0) === '');
  check('the two rings are two lines, so each rings once', S.soonMark(rem(), DANA, 'early') !== S.soonMark(rem(), DANA, 'time') && S.soonMark(rem(), DANA, 'time') === S.soonMark(rem(), DANA) && S.soonMark(meet(), DANA, 'early') === S.soonMark(meet(), DANA));
  var E = S.soonPush(rem(), [], AT - 15 * MIN), L = S.soonPush(rem(), [], AT); var asA = function (p) { return { id: 5, what: p.kind, subject: 'MEET:' + p.id, title: p.title }; };
  check('it says how long, the minutes go on in the box, and the first one goes when the time has come', E.title === 'KTC Hub · Reminder in 15 minutes: Call the yard' && L.title === 'KTC Hub · Reminder: Call the yard' && S.soonTitle(asA(E), AT - 6 * MIN) === 'Reminder in 6 minutes: Call the yard' && S.soonTitle(asA(E), AT) === 'Reminder: Call the yard' && S.earlyOver(asA(E), AT - 5 * MIN) === '' && /time has come/.test(S.earlyOver(asA(E), AT)) && S.earlyOver(asA(L), AT) === '' && S.earlyOver(asA(S.soonPush(meet(), [], AT - 15 * MIN)), AT) === '', [E.title, S.soonTitle(asA(E), AT)]);
  check('a call and a visit count down with their own word', S.soonTitle(asA(V), AT - 4 * MIN) === 'Visit in 4 minutes' && S.soonTitle(asA(V), AT) === 'Visit started');
  check('everybody invited, each once, without who declined; who made it only when invited', JSON.stringify(S.invited(meet({ attendees: [DANA, SAM, LEE, SAM], declined_by: [SAM], created_by: KIM }))) === JSON.stringify([DANA, LEE]) && S.invited(null).length === 0);
  check('a moved meeting has another name, so it rings again', S.soonMark(meet(), DANA) !== S.soonMark(meet({ event_time: '10:00' }), DANA) && S.soonMark(meet(), DANA) === S.soonMark(meet({ event_time: '16:15', time_zone: CA }), DANA) && S.soonMark(meet(), DANA).length <= 200);
  var P = S.soonPush(meet(), ['Sam', 'Lee', 'Kim', 'Ann', 'Bob'], AT - 15 * MIN);
  check('the alert names the meeting, both times and who comes; it opens that meeting', P.title === 'KTC Hub · Meeting in 15 minutes: Review of the load' && P.body.indexOf('9:15 AM New York · 4:15 PM Cairo\nWith Sam, Lee, Kim and 2 more.') === 0 && /[\u0600-\u06ff]/.test(P.body) && P.url === '/?meet=' + E1 && P.body.length <= 200, P);
  check('a phone that was off gets it only until the start', P.good_for === 900 && S.soonPush(meet(), [], AT - 5000).good_for === 60 && S.soonPush(meet({ title: '' }), [], AT - MIN).title === 'KTC Hub · Meeting in 1 minute: Meeting');

  console.log('\n3. The job of every minute');
  var PAS = lib('src/lib/phone-alerts-server.js'); var realPush = PAS;
  var rang = []; var devOk = true;
  put('src/lib/phone-alerts-server.js', { pushKeys: function (e) { return { ready: !!(e && e.keys) }; }, devicesOf: async function (d, ids) { return { ok: devOk, subs: ids.map(function (i) { return { user_id: i }; }) }; }, ringPeople: async function (d, ids, payload) { rang.push([ids[0], payload.title, payload.body]); return { ready: true }; } });
  delete require.cache[path.join(ROOT, 'src/lib/meeting-soon-server.js')]; var J = lib('src/lib/meeting-soon-server.js'); var ENV = { keys: 1 }; var T15 = AT - 15 * MIN;
  var run = async function (db, at) { rang = []; var r = await J.ringMeetingsSoon(db, ENV, at === undefined ? T15 : at); return r; };
  var db = makeDb({ users: TEAM, calendar_events: [meet({ attendees: [DANA, SAM, LEE, LEFT, BOOKS], declined_by: [LEE] }), meet({ id: E2, event_time: '12:00:00' }), meet({ id: E3, status: 'cancelled' })] });
  var r1 = await run(db);
  check('everybody invited gets one alert; not who declined, who left, or an outside role', r1.ok && r1.people === 2 && r1.meetings === 1 && rang.map(function (x) { return x[0]; }).sort().join() === [DANA, SAM].join(), [r1, rang]);
  check('it names the others, not the person', rang.every(function (x) { return x[2].indexOf(x[0] === DANA ? 'With Sam.' : 'With Dana.') > 0; }), rang);
  var r2 = await run(db, T15 + MIN); check('a minute later: nobody a second time', r2.ok && r2.people === 0 && rang.length === 0 && db.t.hub_alert_marks.length === 2);
  db.t.calendar_events[0].event_time = '09:45:00'; await run(db, T15 + 2 * MIN); var none = rang.length; await run(db, T15 + 30 * MIN);
  check('moved half an hour: nothing at the old hour, a new alert before the new one', none === 0 && rang.length === 2 && rang[0][2].indexOf('9:45 AM New York') === 0, rang);
  var db3 = makeDb({ users: TEAM, calendar_events: [meet()], meeting_checkins_21: [{ event_id: E1, person: SAM }] }); await run(db3); check('who is checked in already is left alone', rang.length === 1 && rang[0][0] === DANA);
  var db4 = makeDb({ users: TEAM, calendar_events: [meet()] }); devOk = false; await run(db4); var held = rang.length; devOk = true; await run(db4, T15 + MIN);
  check('the devices could not be read: nothing is marked, the next minute rings', held === 0 && rang.length === 2);
  var db5 = makeDb({ users: TEAM, calendar_events: [meet()] }); db5.failOn.calendar_events = true; var r5 = await run(db5); db5.failOn = { users: true }; var r5b = await run(db5); check('the calendar or the team cannot be read: it says so and rings nobody', r5.ok === false && r5b.ok === false && rang.length === 0);
  var off = makeDb({ users: TEAM, calendar_events: [meet()] }); var AR = lib('src/lib/alert-rules.js'); var AS = lib('src/lib/alert-rules-server.js'); var RT = rd('src/lib/alert-rules-server.js').match(/RULES_NOW = '([a-z_0-9]+)'/) || rd('src/lib/alert-rules.js').match(/RULES_NOW = '([a-z_0-9]+)'/);
  off.t[RT[1]] = [{ id: 3, kind: 'meeting_soon', is_on: false, people: null, next_people: [], on_since: null, next_since: null, changed_by: DANA, changed_at: '2026-12-28T10:00:00Z' }]; var r6 = await run(off);
  check('switched off by the owner in Set-up: silent', r6.ok && rang.length === 0 && r6.note === 'switched off', [r6, await AS.readRule(off, 'meeting_soon')]);
  var quiet = makeDb({ users: TEAM, calendar_events: [meet({ event_time: '18:00' })] }); await run(quiet); check('no meeting near: one small read and nothing more', quiet.calls.join() === 'calendar_events:select');
  var noKeys = await J.ringMeetingsSoon(quiet, {}, T15); check('without the phone alert keys it does nothing', noKeys.note === 'no phone alerts here');

  console.log('\n4. The two doors');
  var WHO = null, GO = false; var RG = lib('src/lib/route-guards.js');
  put('src/lib/route-guards.js', Object.assign({}, RG, { requireSignedIn: async function () { return WHO; }, guardFail: function (w) { return Response.json({ ok: false, error: w.error }, { status: w.status || 401 }); } }));
  put('src/lib/no-store-db.js', { createNoStoreClient: function () { GO = true; return makeDb({ users: TEAM }); } });
  var soon = lib('src/app/api/meetings/soon/route.js'); var call = async function (secret, env) { var keep = Object.assign({}, process.env); Object.assign(process.env, { CRON_SECRET: 'invented-secret-1234567890', VERCEL_ENV: env, SUPABASE_SERVICE_ROLE_KEY: 'x', NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid' }); GO = false; var r = await soon.GET(new Request('https://example.invalid/api/meetings/soon', { headers: secret ? { authorization: 'Bearer ' + secret } : {} })); ['CRON_SECRET', 'VERCEL_ENV', 'SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL'].forEach(function (k) { if (keep[k] === undefined) { delete process.env[k]; } else { process.env[k] = keep[k]; } }); return [r.status, GO]; };
  var no = await call('', 'production'), wrong = await call('invented-secret-1234567899', 'production'), trial = await call('invented-secret-1234567890', 'preview'), yes = await call('invented-secret-1234567890', 'production');
  check('only the timer may ring: no secret or a wrong one is refused, a trial copy of the Hub rings nobody', no.join() === '401,false' && wrong.join() === '401,false' && trial.join() === '403,false' && yes.join() === '200,true', [no, wrong, trial, yes]);
  var clock = lib('src/app/api/meetings/clock/route.js'); var asked = []; var cdb = makeDb({ calendar_events: [meet({ time_zone: null })] }); cdb.rpc = async function (n, p) { asked.push([n, p]); return cdb.bad ? { error: { message: 'secret words of the database' } } : { data: 88, error: null }; };
  var say = async function (me, role, body) { asked = []; WHO = me ? { userId: me, role: role, db: cdb } : { error: 'sign in', status: 401 }; var r = await clock.POST(new Request('https://example.invalid/x', { method: 'POST', body: JSON.stringify(body) })); return [r.status, await r.json(), asked.length]; };
  var c1 = await say(DANA, 'sales', { id: E1, clock: NY });
  check('who made it says the clock: one answer, for all days', c1[0] === 200 && c1[1].ok && c1[1].entries === 88 && asked[0][0] === 'calendar_clock_set' && asked[0][1].p_event === E1 && asked[0][1].p_zone === NY, c1);
  var bad = [await say(null, '', { id: E1, clock: NY }), await say(SAM, 'admin', { id: E1, clock: NY }), await say(DANA, 'sales', { id: E1, clock: 'UTC' }), await say(DANA, 'sales', { id: 'x', clock: NY }), await say(DANA, 'sales', { id: E2, clock: NY })];
  check('not signed in, somebody else\'s entry, another clock, no entry: refused, nothing is written', bad.map(function (x) { return x[0]; }).join() === '401,403,400,400,404' && bad.every(function (x) { return x[2] === 0; }), bad);
  var own = await say(KIM, 'super_admin', { id: E1, clock: CA }); cdb.bad = true; var broke = await say(DANA, 'sales', { id: E1, clock: NY }); check('the owner may say it too; a fault is told in plain words', own[0] === 200 && broke[0] === 503 && JSON.stringify(broke[1]).indexOf('secret') === -1);

  console.log('\n5. The alert closes by itself');
  var PA = lib('src/lib/phone-alerts.js'); var ST = Math.round(AT / 60000); var subj = 'MEET:' + E1 + ':' + ST;
  var line = PA.alertLines(P, [DANA], [], null, T15, 'x'); check('the line written down says which meeting and which start, also for somebody without a phone', line.length === 1 && line[0].subject === subj && line[0].kind === 'rang' && line[0].data.url === '/?meet=' + E1 && line[0].data.body === P.body, line);
  check('its link is one the Hub opens, and only a real one', PA.MEET_LINK.test('/?meet=' + E1) && !PA.MEET_LINK.test('/?meet=1') && !PA.MEET_LINK.test('/?meet=' + E1 + '&x=1'));
  var A = { id: 7, what: 'meeting_soon', subject: subj, title: P.title, at: new Date(T15).toISOString() };
  check('the headline counts down in the box, then says it started', S.startOfAlert(A) === AT && S.soonTitle(A, AT - 6 * MIN) === 'Meeting in 6 minutes: Review of the load' && S.soonTitle(A, AT - MIN) === 'Meeting in 1 minute: Review of the load' && S.soonTitle(A, AT + 2 * MIN) === 'Meeting started: Review of the load' && S.soonTitle({ title: 'KTC Hub · Something else' }, AT) === 'Something else');
  var over = function (p, at) { return S.soonOver(p === null ? null : meet(p), DANA, AT, at === undefined ? T15 : at); };
  check('taken out, called off, moved, declined, or started half an hour ago: over; else it waits', over({}) === '' && over({}, AT + 29 * MIN) === '' && /has started/.test(over({}, AT + 31 * MIN)) && /taken out/.test(over(null)) && /called off/.test(over({ status: 'cancelled' })) && /moved/.test(over({ event_time: '10:00' })) && /moved/.test(over({ event_time: null })) && /not coming/.test(over({ declined_by: [DANA] })));
  var fdb = makeDb({ calendar_events: [meet({ status: 'cancelled' })] }); var facts = await realPush.alertFacts(fdb, DANA, [A]); var done = PA.settleAlerts([A], facts, Date.now())[0], open = PA.settleAlerts([A], { meetings: {} }, Date.now())[0];
  check('in the Hub: the waiting alert of a meeting that was called off is closed, with the reason', /called off/.test(done.done_how || '') && !open.done_at, [facts, done]);
  fdb.failOn.calendar_events = true; var f2 = await realPush.alertFacts(fdb, DANA, [A]); check('the calendar cannot be read: the alert stays', !Object.keys(f2.meetings).length);

  console.log('\n6. The reminder e-mails');
  var RC = lib('src/lib/recurrence.js'); var when = function (d, t, z) { return RC.computeReminderTimes(d, t, z).filter(function (x) { return x.remind_type === '30min_before'; })[0].scheduled_for.slice(5, 16); };
  check('30 minutes before, on the clock of the entry, in winter and in summer', when('2027-02-10', '09:15', NY) === '02-10T13:45' && when('2027-07-13', '09:15', NY) === '07-13T12:45' && when('2027-02-10', '09:15', CA) === '02-10T06:45' && when('2027-07-13', '09:15', CA) === '07-13T05:45' && when('2027-07-13', '09:15') === '07-13T05:45');
  check('the evening before and that morning stay at 18:00 and 08:00 in Cairo', RC.cairoToUTC('2027-02-10', '18:00').slice(11, 16) === '16:00' && RC.cairoToUTC('2027-07-13', '08:00').slice(11, 16) === '05:00');
  var M = S.eventMail(meet({ title: 'Load <b>12</b>' }), SAM, '30min_before', T15);
  check('the e-mail has both times and no foreign code', M.body.indexOf('9:15 AM New York · 4:15 PM Cairo') > 0 && M.body.indexOf('&lt;b&gt;') > 0 && M.body.indexOf('<b>') === -1 && M.subject === 'Upcoming: Load <b>12</b>');
  check('no e-mail when it was called off, this person declined, or it started', S.eventMail(meet({ status: 'cancelled' }), SAM, 'day_of', T15).skip && S.eventMail(meet({ declined_by: [SAM] }), SAM, 'day_of', T15).skip && !S.eventMail(meet({ declined_by: [SAM] }), DANA, 'day_of', T15).skip && S.eventMail(meet(), SAM, '30min_before', AT + MIN).skip);
  var RM = rd('src/lib/reminders.js'), CT = rd('src/components/CalendarTab.jsx');
  check('who declines gets no more e-mails, the others keep theirs (v55.83-ALQ: seen when the e-mail is due, no list is emptied)', /declined/.test(String(S.eventMail(Object.assign({}, meet(), { declined_by: [SAM] }), SAM, '30min_before', AT - 60 * MIN).skip)) && !S.eventMail(Object.assign({}, meet(), { declined_by: [SAM] }), DANA, '30min_before', AT - 60 * MIN).skip && !/cancelEventReminders/.test(CT));

  console.log('\n7. The screens');
  put('src/lib/supabase.js', { supabase: { from: function () { return {}; } }, dbInsert: function () {}, dbUpdate: function () {} }); put('src/lib/hub-fetch.js', { hubFetch: function () { return Promise.resolve({ json: function () { return {}; } }); } });
  var R = require('react'), D = require('react-dom/server'); var U = lib('src/components/MeetingClock.jsx'); var draw = function (x, p) { return D.renderToStaticMarkup(R.createElement(x, p)); };
  var pick = draw(U.ClockPick, { value: NY, date: '2026-12-29', time: '09:15', onChange: function () {} });
  check('the form: two clocks, the chosen one pressed, the other time beside it', (pick.match(/data-meeting="clock"/g) || []).length === 2 && /aria-pressed="true"[^>]*>New York time/.test(pick) && pick.indexOf('= 4:15 PM Cairo') > 0, pick);
  var un = draw(U.ClockPick, { value: '', date: '2026-12-29', time: '09:15', onChange: function () {} }); check('a clock nobody said: none is pressed, and the time says "if this is Cairo time"', !/aria-pressed="true"/.test(un) && un.indexOf('= 2:15 AM New York, if this is Cairo time') > 0, un);
  check('no time, or all day: nothing is worked out', draw(U.ClockPick, { value: NY, date: '2026-12-29', time: '', onChange: function () {} }).indexOf('other-time') === -1 && draw(U.ClockPick, { value: NY, date: '2026-12-29', time: '09:15', disabled: true, onChange: function () {} }).indexOf('other-time') === -1);
  var q = function (ev, me, role) { return draw(U.ClockAsk, { event: ev, me: me, role: role || 'sales', dark: true }); };
  var q1 = q(meet({ time_zone: null, series_id: SERIES }), DANA); check('the question on an old entry: two buttons, one answer for all days', q1.indexOf('This is New York time') > 0 && q1.indexOf('This is Cairo time') > 0 && q1.indexOf('all days to come') > 0 && q(meet({ time_zone: null }), DANA).indexOf('all days to come') === -1);
  check('not for others, not when it is known, not without a time', q(meet({ time_zone: null }), SAM) === '' && q(meet(), DANA) === '' && q(meet({ time_zone: null, event_time: null }), DANA) === '');
  var BX = rd('src/components/MeetingBox.jsx');
  check('the box: both times, Join, the same check-in as the Calendar, the way to the calendar', /bothTimes\(ev\)/.test(BX) && /\/api\/meeting-checkin/.test(BX) && /action === 'checkin'/.test(BX) && /rel="noreferrer"/.test(BX) && /onCalendar\(ev\)/.test(BX) && /https\?/.test(BX));
  check('it says nothing about who can read what', !/private|nobody else can|owner can/i.test(BX + rd('src/components/MeetingClock.jsx')));

  console.log('\n8. Where it is connected');
  var V = JSON.parse(rd('vercel.json')); var cron = V.crons.filter(function (c) { return c.path === '/api/meetings/soon'; }); check('the timer runs it every minute, once', cron.length === 1 && cron[0].schedule === '* * * * *');
  var row = AR.ALERT_ROWS.filter(function (x) { return x.kind === 'meeting_soon'; })[0]; check('Set-up → Alerts & messages has its row, on from the start', !!row && row.starts === true && row.alone === true && AR.alertIsOn('meeting_soon', null) === true && AR.alertIsOn('meeting_soon', { on: false }) === false);
  var PG = rd('src/app/page.jsx'); check('the page opens a meeting alone, over any screen, and closes the alert as opened', /k !== 'chat' && k !== 'meet'/.test(PG) && /setMeetingOpen\(rid\); return;/.test(PG) && PG.indexOf("alertOpenedHere('/?' + k + '=' + rid)") < PG.indexOf("if (k === 'meet')") && (PG.match(/\(tkt\|wire\|chat\|meet(\|inv)?\)=/g) || []).length === 2 && /<MeetingBox id=\{meetingOpen\}/.test(PG));
  check('signed out: the link waits until the sign-in, on both roads', /match\(\/\[\?&\]\(tkt\|wire\|chat\|meet\|inv\)=/.test(rd('src/components/PhoneAlerts.jsx')) && !/tkt\|wire\|chat\)=/.test(PG + rd('src/components/PhoneAlerts.jsx')));
  check('"Open in the calendar" only for who has the Calendar; it opens that entry', /onCalendar=\{visibleTabs\.some\(t => t\.id === 'calendar'\) \? openInCalendar : null\}/.test(PG) && /openEvent=\{calendarEvent\}/.test(PG) && /openEditEvent\(ev\);/.test(CT));
  check('the Calendar sends the clock with every new time (a changed clock moves the reminders: test-calendar-repairs.cjs)', /clock: x\.clock \|\| zone/.test(rd('src/components/CalendarNew.jsx')) && /out\.time_zone = is\.time_zone/.test(rd('src/components/CalendarEdit.jsx')));
  check('the Calendar reads past the first thousand entries', /\.range\(from, from \+ 999\)/.test(CT));
  var bare = ['src/components/CalendarTab.jsx', 'src/app/page.jsx', 'src/components/PersonalDashboard.jsx'].filter(function (f) { return /\{ev\.event_time|event_time\.substring|notesEvent\.event_time/.test(rd(f)); }); check('no screen shows a time without its clock any more', bare.length === 0, bare);
  var ASK = rd('src/app/api/ask/route.js'); check('the assistant can add an entry again, on a clock, and asks when none was said', /addEntry\(supabase, \{ id: userId, role: ctx\.role \}, \{ title: a\.title, date: a\.event_date, time: a\.event_time \|\| '', clock: cleanClock\(a\.time_zone\)/.test(ASK) && /about: a\.notes \|\| a\.description/.test(ASK) && !/from\('calendar_events'\)\.(insert|update|delete)/.test(ASK) && /ASK before you add or move anything/.test(ASK));
  var sql = rd('sql/calendar-clock.sql'); check('the script deletes nothing, and only the server may call the function', !/\bDELETE\b|\bDROP\b|\bTRUNCATE\b/.test(sql.replace(/--.*$/gm, '')) && /REVOKE ALL ON FUNCTION public\.calendar_clock_set\(uuid, text\) FROM PUBLIC, anon, authenticated/.test(sql));
  console.log('\ntest-meeting-soon: ' + pass + ' passed, ' + fail + ' failed'); process.exitCode = fail ? 1 : 0;
})().catch(function (e) { console.log('CRASH', e); process.exitCode = 1; });
