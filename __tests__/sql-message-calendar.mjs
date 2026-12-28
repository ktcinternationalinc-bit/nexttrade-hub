// A reminder or a meeting in the calendar, made from a message (Max 27 Dec 2026): the REAL sql/message-calendar.sql on a throwaway real
// Postgres server, after the real scripts of Messages, tickets and the two clocks. Invented rows only. Not run on live.
// RUN: EMBEDDED_PG_DIR=D:/GITHUB/_test-tools/epg node __tests__/sql-message-calendar.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const EPG = process.env.EMBEDDED_PG_DIR || 'D:/GITHUB/_test-tools/epg';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sql = (f) => fs.readFileSync(path.join(root, 'sql', f), 'utf8');
const req = createRequire(path.join(EPG, 'package.json'));
const EmbeddedPostgres = (await import('file://' + req.resolve('embedded-postgres').split(String.fromCharCode(92)).join('/'))).default;
const dataDir = path.join(EPG, 'data-msgcal-' + Date.now()); const port = 56700 + Math.floor(Math.random() * 800);
const server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let pass = 0; const ok = (l) => { pass++; console.log('  ✓ ' + l); };
await server.initialise(); await server.start();
const conn = async (role) => { const c = new (req('pg').Client)({ host: 'localhost', port, user: 'postgres', password: 'test-only', database: 'postgres' }); await c.connect(); if (role) { await c.query('set role ' + role); } return c; };
const id = (n) => [8, 4, 4, 4, 12].map((l, i) => (i === 2 ? '4' : i === 3 ? '8' : String(n)) + String(n).repeat(l - 1)).join('-');
const DANA = id(1), SAM = id(2), LEE = id(3), KIM = id(4), CHAT = id(9), OTHER = id(8);
try {
  const o = await conn();
  await o.query(`create schema extensions; create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public, extensions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant all on sequences to anon, authenticated, service_role; alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    create table public.users (id uuid primary key, name text, name_ar text, active boolean default true, created_at timestamptz default '2026-01-01');
    create table public.announcements (id uuid primary key default gen_random_uuid(), title text, body text, posted_by uuid, target_user uuid, active boolean default true, created_at timestamptz default now());
    create table public.tickets (id uuid primary key default gen_random_uuid(), ticket_number text, title text not null, description text, order_number text, client_name text, status text not null default 'New', priority text default 'medium', assigned_to uuid, due_date date, created_by uuid,
      closed_by uuid, closed_at timestamptz, updated_by uuid, is_private boolean not null default false, private_to uuid, is_confidential boolean not null default false);
    -- the calendar as it is live: the same columns, the same checks, the same open door for signed-in browsers
    create table public.calendar_events (id uuid primary key default gen_random_uuid(), title text not null, event_date date not null, event_time time, event_type text default 'task', recurring text, recurring_end date, assigned_to uuid references public.users(id), completed boolean default false,
      created_by uuid references public.users(id), created_at timestamptz default now(), event_status text, updated_at timestamptz default now(), series_id uuid, is_series_master boolean default false, description text, status text default 'scheduled', cancelled_at timestamptz, attendees uuid[] default '{}',
      declined_by uuid[] default '{}', location text, join_link text, all_day boolean not null default false,
      constraint calendar_events_event_type_check check (event_type = any (array['task', 'meeting', 'call', 'visit'])), constraint calendar_events_recurring_check check (recurring = any (array['none', 'daily', 'weekly', 'biweekly', 'monthly', 'custom'])), constraint calendar_events_status_check check (status = any (array['scheduled', 'cancelled', 'completed'])));
    alter table public.calendar_events enable row level security; create policy all_events on public.calendar_events for all using (true) with check (true);
    create table public.scheduled_reminders (id uuid primary key default gen_random_uuid(), target_kind text not null, target_id uuid not null, target_user_id uuid, remind_type text not null, scheduled_for timestamptz not null, sent_at timestamptz);`);
  await o.query(sql('v55-83-AIH-conversations.sql')); await o.query(sql('v55-83-AKF-message-search-subject-agreements.sql'));
  await assert.rejects(o.query(sql('message-calendar.sql')), /Run message-tickets.sql first/); await o.query('rollback'); await o.query(sql('message-tickets.sql'));
  await assert.rejects(o.query(sql('message-calendar.sql')), /Run calendar-clock.sql first/); await o.query('rollback'); await o.query(sql('calendar-clock.sql'));
  ok('in the wrong order it stops with plain words and changes nothing');
  await o.query("insert into public.users (id, name) values ($1,'Dana'),($2,'Sam'),($3,'Lee'),($4,'Kim')", [DANA, SAM, LEE, KIM]);
  await o.query("insert into public.hub_chats (id, started_by, people, people_key) values ($1,$2,$3,$4),($5,$2,$6,$7)", [CHAT, DANA, [DANA, SAM, LEE], 'a'.repeat(64), OTHER, [DANA, KIM], 'b'.repeat(64)]);
  const line = async (chat, who, body, kind) => Number((await o.query('insert into public.hub_chat_lines (chat_id, person_id, body, kind) values ($1,$2,$3,$4) returning id', [chat, who, body, kind || 'text'])).rows[0].id);
  const L1 = await line(CHAT, DANA, '12 pallets are missing.'), L2 = await line(CHAT, SAM, 'We count again.'), L4 = await line(OTHER, KIM, 'Another one.'), SUBJ = await line(CHAT, DANA, 'Count', 'subject'), TKT = await line(CHAT, DANA, 'TKT-0001', 'ticket_made');
  await o.query("insert into public.calendar_events (title, event_date, event_time, event_type, created_by) values ('Old meeting', '2026-12-29', '09:15', 'meeting', $1), ('Old call', '2026-12-30', null, 'call', $1)", [DANA]);
  const print = async () => JSON.stringify([(await o.query('select * from public.calendar_events order by id')).rows, (await o.query('select * from public.hub_chat_lines order by id')).rows, (await o.query('select * from public.hub_chats order by id')).rows]);
  const before = await print(); await o.query(sql('message-calendar.sql')); await o.query(sql('message-calendar.sql')); assert.equal(await print(), before); assert.ok(TKT); ok('it runs twice with no error; no entry, message or conversation is changed, and the lines of tickets stay allowed');

  const s = await conn('service_role'), s2 = await conn('service_role'), b = await conn('authenticated'); let n = 0; const key = () => 'press-' + String(++n).padStart(16, '0');
  const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const make = (c, p) => { const x = { me: DANA, chat: CHAT, line: L1, what: 'meeting', title: 'Count again', text: '12 pallets are missing.', date: day, time: '09:15', zone: 'America/New_York', people: [DANA, SAM, LEE], place: '', link: 'https://example.invalid/room', key: key(), ...p };
    return c.query('select * from public.hub_event_from_message($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [x.me, x.chat, x.line, x.what, x.title, x.text, x.date, x.time, x.zone, x.people, x.place, x.link, x.key]).then((r) => r.rows[0]); };
  const small = async () => (await o.query("select person_id, kind, body from public.hub_chat_lines where kind = 'meeting_made' order by id")).rows; const many = async () => Number((await o.query('select count(*) n from public.calendar_events')).rows[0].n);
  const K = key(); const m1 = await make(s, { key: K }); assert.equal(m1.made, true);
  const row = (await o.query('select *, event_date::text d from public.calendar_events where id = $1', [m1.event_id])).rows[0];
  assert.deepEqual([row.title, row.description, row.d, row.event_time, row.time_zone, row.event_type, row.status, row.all_day, row.assigned_to, row.attendees, row.created_by, row.join_link, row.location, row.completed, row.recurring], ['Count again', '12 pallets are missing.', day, '09:15:00', 'America/New_York', 'meeting', 'scheduled', false, DANA, [DANA, SAM, LEE], DANA, 'https://example.invalid/room', null, false, 'none']);
  assert.deepEqual(await small(), [{ person_id: DANA, kind: 'meeting_made', body: '' }]); ok('one press makes the meeting with its clock and its people, ties it to the message and writes one small line');
  const was = await many(); const again = await make(s, { key: K }), second = await make(s, { me: SAM }); assert.deepEqual([again.event_id, again.made, second.event_id, second.made, await many()], [m1.event_id, false, m1.event_id, false, was]); ok('the same press twice, or somebody else later: no second meeting');
  await s.query('begin'); const first = await make(s, { line: L2 }); const lateP = make(s2, { line: L2, me: LEE }); let waits = true; await Promise.race([lateP.then(() => { waits = false; }), new Promise((r) => setTimeout(r, 300))]); const waited = waits; await s.query('commit'); const late = await lateP;
  assert.deepEqual([waited, late.event_id, late.made], [true, first.event_id, false]); ok('two people at the same moment: one meeting');
  const r1 = await make(s, { what: 'reminder', people: [DANA] }), r2 = await make(s, { what: 'reminder', people: [SAM], me: SAM }), r3 = await make(s, { what: 'reminder', people: [DANA] });
  assert.deepEqual([r1.made, r2.made, r1.event_id !== r2.event_id, r3.event_id, r3.made, (await small()).length], [true, true, true, r1.event_id, false, 2]); ok('a reminder: each person their own, one at a time, and no line in the conversation');
  await b.query("update public.calendar_events set completed = true where id = $1", [r1.event_id]); await b.query("update public.calendar_events set status = 'cancelled' where id = $1", [m1.event_id]);
  const r4 = await make(s, { what: 'reminder', people: [DANA] }), m2 = await make(s, {}); assert.deepEqual([r4.made, m2.made], [true, true]); ok('done, or called off in the Calendar: a new one may be made');
  await o.query('update public.calendar_events set event_date = $2 where id = $1', [m2.event_id, new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10)]); const m3 = await make(s, {}); assert.equal(m3.made, true); await b.query('delete from public.calendar_events where id = $1', [m3.event_id]); assert.equal((await make(s, {})).made, true); ok('it was held, or taken out of the calendar: the same');
  for (const [w, p, re] of [['somebody who is not in the conversation', { me: KIM }, /event_not_yours/], ['a message of another conversation', { line: L4 }, /event_line/], ['a small line that is no message', { line: SUBJ }, /event_line/], ['a third kind', { what: 'call' }, /event_bad/], ['nobody on it', { people: [] }, /event_bad/], ['no time', { time: null }, /event_bad/], ['a clock the calendar does not know', { line: L2, what: 'reminder', zone: 'UTC' }, /time_zone_check/], ['somebody who does not exist', { line: L2, what: 'reminder', people: [id(7)] }, /foreign key/]]) {
    const had = await many(); await assert.rejects(() => make(s, p), re, w); assert.equal(await many(), had); ok('refused, and nothing is left behind: ' + w);
  }
  for (const t of ['reminder', 'deadline']) { await b.query('insert into public.calendar_events (title, event_date, event_type) values ($1, $2, $3)', ['x', day, t]); } await assert.rejects(b.query("insert into public.calendar_events (title, event_date, event_type) values ('x', now(), 'party')"), /event_type_check/); ok('the Calendar may save a Reminder and a Deadline, and still no unknown kind');
  for (const role of ['anon', 'authenticated']) { await b.query('reset role'); await b.query('set role ' + role); await assert.rejects(() => b.query('select * from public.hub_chat_events'), /permission denied/); await assert.rejects(() => make(b, {}), /permission denied/); }
  await assert.rejects(() => s.query('delete from public.hub_chat_events'), /permission denied/); await assert.rejects(() => s.query("update public.hub_chat_events set what = 'meeting'"), /permission denied/); ok('a browser gets nothing of the new table; the server can only read and add');
  for (const c of [s, s2, b, o]) { await c.end(); }
  console.log(pass + ' passed, 0 failed');
} catch (e) { console.log(pass + ' passed, then FAILED: ' + (e && e.stack ? e.stack.split('\n').slice(0, 9).join('\n') : e)); process.exitCode = 1; }
await server.stop(); process.exit(process.exitCode || 0);
