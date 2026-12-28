// The clock of a calendar entry (Max 27 Dec 2026: "both times"): the REAL sql/calendar-clock.sql on a throwaway real Postgres server.
// Invented rows only. Not run on live.
// RUN: EMBEDDED_PG_DIR=D:/GITHUB/_test-tools/epg node __tests__/sql-calendar-clock.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const EPG = process.env.EMBEDDED_PG_DIR || 'D:/GITHUB/_test-tools/epg';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL = fs.readFileSync(path.join(root, 'sql', 'calendar-clock.sql'), 'utf8');
const req = createRequire(path.join(EPG, 'package.json'));
const EmbeddedPostgres = (await import('file://' + req.resolve('embedded-postgres').split(String.fromCharCode(92)).join('/'))).default;
const dataDir = path.join(EPG, 'data-calclock-' + Date.now()); const port = 55900 + Math.floor(Math.random() * 800);
const server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let pass = 0; const ok = (l) => { pass++; console.log('  ✓ ' + l); };
await server.initialise(); await server.start();
const conn = async (role) => { const c = new (req('pg').Client)({ host: 'localhost', port, user: 'postgres', password: 'test-only', database: 'postgres' }); await c.connect(); if (role) { await c.query('set role ' + role); } return c; };
const id = (n) => [8, 4, 4, 4, 12].map((l, i) => (i === 2 ? '4' : i === 3 ? '8' : String(n)) + String(n).repeat(l - 1)).join('-');
const DANA = id(1), SAM = id(2), SERIES = id(5);
try {
  const o = await conn();
  await o.query(`create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    create table public.calendar_events (id uuid primary key default gen_random_uuid(), title text not null, event_date date not null, event_time time, event_type text default 'meeting', assigned_to uuid, created_by uuid,
      attendees uuid[], status text default 'scheduled', series_id uuid, is_series_master boolean default false, all_day boolean default false, updated_at timestamptz default now());
    create table public.scheduled_reminders (id uuid primary key default gen_random_uuid(), target_kind text not null, target_id uuid not null, target_user_id uuid not null, remind_type text not null, scheduled_for timestamptz not null,
      sent_at timestamptz, created_at timestamptz default now(), unique (target_kind, target_id, target_user_id, remind_type, scheduled_for));`);
  const year = new Date().getUTCFullYear() + 1;
  const ev = async (title, date, time, more) => { const m = { by: DANA, series: null, first: false, type: 'meeting', ...more };
    return (await o.query('insert into public.calendar_events (title, event_date, event_time, created_by, assigned_to, series_id, is_series_master, event_type) values ($1,$2,$3,$4,$4,$5,$6,$7) returning id', [title, date, time, m.by, m.series, m.first, m.type])).rows[0].id; };
  const rem = async (e, who, type, at, sent) => (await o.query('insert into public.scheduled_reminders (target_kind, target_id, target_user_id, remind_type, scheduled_for, sent_at) values ($1,$2,$3,$4,$5,$6) returning id', ['event', e, who, type, at, sent || null])).rows[0].id;
  // a daily review at 09:15 with its reminders worked out the old way (always two hours): right in winter, an hour late in summer
  const past = await ev('Review', '2026-06-01', '09:15', { series: SERIES, first: true });
  const old = await ev('Review', '2026-06-02', '09:15', { series: SERIES });
  const winter = await ev('Review', year + '-02-10', '09:15', { series: SERIES }), summer = await ev('Review', year + '-07-13', '09:15', { series: SERIES });
  const other = await ev('Loading plan', year + '-07-14', '16:00', { by: SAM }), day = await ev('Holiday', year + '-07-15', null);
  const rOld = await rem(old, DANA, '30min_before', '2026-06-02T06:45:00Z', '2026-06-02T06:45:10Z');
  const rWin = await rem(winter, DANA, '30min_before', year + '-02-10T06:45:00Z'), rSum = await rem(summer, DANA, '30min_before', year + '-07-13T06:45:00Z'), rSum2 = await rem(summer, SAM, '30min_before', year + '-07-13T06:45:00Z');
  const rDay = await rem(summer, DANA, 'day_before', year + '-07-12T16:00:00Z'), rOther = await rem(other, SAM, '30min_before', year + '-07-14T13:30:00Z');
  const at = async (r) => (await o.query('select scheduled_for from public.scheduled_reminders where id = $1', [r])).rows[0].scheduled_for.toISOString().slice(5, 16);
  const events = async () => JSON.stringify((await o.query('select id, title, event_date::text, event_time::text, created_by, assigned_to, status, series_id, is_series_master, event_type from public.calendar_events order by id')).rows);
  const e0 = await events();

  await o.query(SQL);
  assert.equal(await events(), e0); assert.equal((await o.query('select count(*)::int n from public.calendar_events where time_zone is not null')).rows[0].n, 0);
  ok('the script changes no entry, and writes no guess: every clock stays empty');
  assert.deepEqual([await at(rWin), await at(rSum), await at(rSum2), await at(rOther), await at(rDay), await at(rOld)], ['02-10T06:45', '07-13T05:45', '07-13T05:45', '07-14T12:30', '07-12T16:00', '06-02T06:45']);
  ok('waiting "30 minutes before" e-mails in summer move to the right hour; winter, day-before and sent ones stay');
  const print = async () => JSON.stringify([(await o.query('select * from public.calendar_events order by id')).rows, (await o.query('select * from public.scheduled_reminders order by id')).rows]);
  const p1 = await print(); await o.query(SQL); assert.equal(await print(), p1); ok('running it a second time changes nothing');

  await assert.rejects(o.query("update public.calendar_events set time_zone = 'Europe/Paris' where id = $1", [other]), /calendar_events_time_zone_check/); ok('no third clock can be written down');
  const b = await conn('authenticated'), a = await conn('anon'), s = await conn('service_role');
  for (const c of [b, a]) { await assert.rejects(c.query("select public.calendar_clock_set($1, 'Africa/Cairo')", [summer]), /permission denied/); }
  ok('a browser cannot call the function, signed in or not');
  await assert.rejects(s.query("select public.calendar_clock_set($1, 'UTC')", [summer]), /unknown clock/); await assert.rejects(s.query('select public.calendar_clock_set($1, null)', [summer]), /unknown clock/);
  assert.equal((await s.query("select public.calendar_clock_set($1, 'Africa/Cairo') n", [id(7)])).rows[0].n, 0); ok('an unknown clock is refused; an entry that is gone answers 0');

  const set = async (e, z) => (await s.query('select public.calendar_clock_set($1, $2) n', [e, z])).rows[0].n;
  const zone = async (e) => (await o.query('select time_zone from public.calendar_events where id = $1', [e])).rows[0].time_zone;
  assert.equal(await set(winter, 'America/New_York'), 3);
  assert.deepEqual([await zone(past), await zone(old), await zone(winter), await zone(summer), await zone(other), await zone(day)], ['America/New_York', null, 'America/New_York', 'America/New_York', null, null]);
  ok('one answer covers all days to come and the first entry (new days are made from it); past days and other meetings stay');
  assert.deepEqual([await at(rWin), await at(rSum), await at(rSum2), await at(rOther), await at(rDay), await at(rOld)], ['02-10T13:45', '07-13T12:45', '07-13T12:45', '07-14T12:30', '07-12T16:00', '06-02T06:45']);
  ok('its waiting e-mails move with it (9:15 AM New York, winter and summer); others and sent ones stay');
  const p2 = await print(); await set(summer, 'America/New_York'); assert.equal(await print(), p2); ok('the same answer again changes nothing');
  await set(summer, 'Africa/Cairo'); assert.deepEqual([await at(rWin), await at(rSum)], ['02-10T06:45', '07-13T05:45']); ok('a wrong answer can be put right');
  assert.equal(await set(other, 'America/New_York'), 1); assert.equal(await at(rOther), '07-14T19:30'); assert.equal(await zone(summer), 'Africa/Cairo'); ok('an entry that does not repeat: only that one');
  assert.equal(await set(day, 'America/New_York'), 1); ok('an entry with no time does no harm');
  // the same e-mail at the new hour is there already: nothing doubles and nothing breaks
  await rem(other, SAM, '30min_before', year + '-07-14T12:30:00Z'); await set(other, 'Africa/Cairo');
  const n = (await o.query("select count(*)::int n from public.scheduled_reminders where target_id = $1", [other])).rows[0].n; assert.equal(n, 2); ok('a reminder that is already there does not stop it');
  await Promise.all([o, b, a, s].map((c) => c.end()));
  console.log('\nsql-calendar-clock: ' + pass + ' passed, 0 failed');
} finally { await server.stop(); }
