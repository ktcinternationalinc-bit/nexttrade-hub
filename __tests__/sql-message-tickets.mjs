// A ticket made from a message (Max 27 Dec 2026): the REAL sql/message-tickets.sql on a throwaway real Postgres server, on top of the real
// scripts of Messages. Invented rows only. Not run on live.
// RUN: EMBEDDED_PG_DIR=D:/GITHUB/_test-tools/epg node __tests__/sql-message-tickets.mjs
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
const dataDir = path.join(EPG, 'data-msgtickets-' + Date.now()); const port = 55100 + Math.floor(Math.random() * 800);
const server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
let pass = 0; const ok = (l) => { pass++; console.log('  ✓ ' + l); };
await server.initialise(); await server.start();
const conn = async (role) => { const c = new (req('pg').Client)({ host: 'localhost', port, user: 'postgres', password: 'test-only', database: 'postgres' }); await c.connect(); if (role) { await c.query('set role ' + role); } return c; };
const id = (n) => [8, 4, 4, 4, 12].map((l, i) => (i === 2 ? '4' : i === 3 ? '8' : String(n)) + String(n).repeat(l - 1)).join('-');
const DANA = id(1), SAM = id(2), LEE = id(3), KIM = id(4), CHAT = id(9), OTHER = id(8);
try {
  const o = await conn();
  await o.query(`create schema extensions; create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public, extensions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant all on sequences to anon, authenticated, service_role; alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table public.users (id uuid primary key, name text, name_ar text, active boolean default true, created_at timestamptz default '2026-01-01');
    create table public.announcements (id uuid primary key default gen_random_uuid(), title text, body text, posted_by uuid, target_user uuid, active boolean default true, created_at timestamptz default now());
    -- the tickets table as it is live: the same columns, the same checks, the same open door for signed-in browsers
    create table public.tickets (id uuid primary key default gen_random_uuid(), title text not null, description text, customer_id uuid, order_number text, status text not null default 'New', priority text default 'medium' check (priority is null or priority in ('critical','urgent','high','medium','normal','low')),
      assigned_to uuid references public.users(id), due_date date, created_by uuid references public.users(id), closed_by uuid references public.users(id), closed_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(), client_name text, ticket_number text,
      updated_by uuid references public.users(id), additional_assignees text, is_private boolean not null default false, private_to uuid, is_confidential boolean not null default false);
    alter table public.tickets enable row level security; create policy all_tickets on public.tickets for all using (true) with check (true);
    -- the step for the work grades that live has on every ticket (shortened): it runs inside the new function too
    create table public.ticket_grade_states_22 (id bigint generated always as identity primary key, ticket uuid, owner_id uuid, due date, phase text);
    revoke all on public.ticket_grade_states_22 from anon, authenticated, service_role;
    create function public.capture_ticket_grade_22() returns trigger language plpgsql security definer set search_path = '' as $g$ begin
      if new.is_private or new.is_confidential then return new; end if;
      insert into public.ticket_grade_states_22 (ticket, owner_id, due, phase) values (new.id, new.assigned_to, new.due_date, case when new.status = 'Closed' then 'closed' else 'open' end); return new; end $g$;
    create trigger ticket_grade_state_22 after insert or update of status, assigned_to, due_date on public.tickets for each row execute function public.capture_ticket_grade_22();`);
  await o.query(sql('v55-83-AIH-conversations.sql')); await o.query(sql('v55-83-AKF-message-search-subject-agreements.sql'));
  await o.query("insert into public.users (id, name) values ($1,'Dana'),($2,'Sam'),($3,'Lee'),($4,'Kim')", [DANA, SAM, LEE, KIM]);
  await o.query("insert into public.hub_chats (id, started_by, people, people_key) values ($1,$2,$3,$4),($5,$2,$6,$7)", [CHAT, DANA, [DANA, SAM, LEE], 'a'.repeat(64), OTHER, [DANA, KIM], 'b'.repeat(64)]);
  const line = async (chat, who, body, kind) => Number((await o.query('insert into public.hub_chat_lines (chat_id, person_id, body, kind) values ($1,$2,$3,$4) returning id', [chat, who, body, kind || 'text'])).rows[0].id);
  const L1 = await line(CHAT, DANA, '12 pallets are missing.'), L2 = await line(CHAT, SAM, 'We count again.'), L3 = await line(CHAT, LEE, 'Fine.'), L4 = await line(OTHER, KIM, 'Another one.'), SUBJ = await line(CHAT, DANA, 'Count', 'subject');
  await o.query("insert into public.tickets (ticket_number, title, status) values ('TKT-0007','Old one','New'),('TKT-0007','Old one twice','Closed'),('BILL-20261201-555','A bill','New'),(null,'No number','New')");
  const print = async () => JSON.stringify([(await o.query('select * from public.tickets order by id')).rows, (await o.query('select * from public.hub_chat_lines order by id')).rows, (await o.query('select * from public.hub_chats order by id')).rows]);
  const before = await print();
  await o.query(sql('message-tickets.sql')); await o.query(sql('message-tickets.sql'));
  assert.equal(await print(), before); ok('the script runs twice with no error, and no ticket, message or conversation is changed');

  const s = await conn('service_role'), s2 = await conn('service_role'), b = await conn('authenticated');
  let n = 0; const key = () => 'press-' + String(++n).padStart(16, '0');
  const make = (c, p) => { const x = { me: DANA, chat: CHAT, line: L1, title: 'Count again', text: '12 pallets are missing.', who: SAM, due: '2026-12-29', level: 'high', only: false, files: false, key: key(), ...p }; return c.query('select * from public.hub_ticket_from_message($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [x.me, x.chat, x.line, x.title, x.text, x.who, x.due, x.level, x.only, x.files, x.key]).then((r) => r.rows[0]); };
  const small = async (c) => (await o.query("select person_id, kind, body from public.hub_chat_lines where chat_id = $1 and kind like 'ticket%' order by id", [c || CHAT])).rows;
  const link = async (t) => (await o.query('select * from public.hub_chat_tickets where ticket_id = $1', [t])).rows[0];
  const tix = async () => Number((await o.query('select count(*) n from public.tickets')).rows[0].n);

  const K = key(); const t1 = await make(s, { key: K });
  assert.equal(t1.ticket_number, 'TKT-0008'); assert.equal(t1.made, true);
  const row = (await o.query('select * from public.tickets where id = $1', [t1.ticket_id])).rows[0];
  assert.deepEqual([row.title, row.description, row.status, row.priority, row.assigned_to, row.created_by, row.is_confidential, row.is_private], ['Count again', '12 pallets are missing.', 'New', 'high', SAM, DANA, false, false]);
  assert.deepEqual(await small(), [{ person_id: DANA, kind: 'ticket_made', body: 'TKT-0008' }]); ok('one press makes the ticket, ties it to the message and writes one small line; the number is the next free one');
  const again = await make(s, { key: K }); assert.equal(again.ticket_id, t1.ticket_id); assert.equal(again.made, false); assert.equal(await tix(), 5); ok('the same press arriving twice makes one ticket');
  const second = await make(s, { me: SAM }); assert.equal(second.ticket_id, t1.ticket_id); assert.equal(second.made, false); assert.equal(await tix(), 5); ok('somebody else presses it later: they get the ticket that is there, no second one');
  await s.query('begin'); const first = await make(s, { line: L2 }); const late = make(s2, { line: L2, me: LEE }); let waits = true; await Promise.race([late.then(() => { waits = false; }), new Promise((r) => setTimeout(r, 300))]); await s.query('commit');
  assert.equal(waits, true); assert.deepEqual([(await late).ticket_id, (await late).made], [first.ticket_id, false]); assert.equal(first.ticket_number, 'TKT-0009'); ok('two people press it at the same moment: one ticket');
  await s.query('begin'); const a1 = await make(s, { line: L3 }); const a2p = make(s2, { chat: OTHER, line: L4, me: KIM }); await new Promise((r) => setTimeout(r, 200)); await s.query('commit'); assert.notEqual((await a2p).ticket_number, a1.ticket_number); ok('two tickets at the same moment in two conversations never get the same number');
  for (const [w, p, re] of [['somebody who is not in the conversation', { me: KIM }, /ticket_not_yours/], ['a message of another conversation', { line: L4 }, /ticket_line/], ['a small line that is no message', { line: SUBJ }, /ticket_line/], ['a priority the Hub does not know', { me: KIM, chat: OTHER, line: await line(OTHER, KIM, 'x'), level: 'soon' }, /check constraint/], ['a press without a proper key', { me: KIM, chat: OTHER, line: await line(OTHER, KIM, 'y'), key: 'short' }, /check constraint/]]) {
    const had = await tix(); await assert.rejects(() => make(s, p), re, w); assert.equal(await tix(), had); ok('refused, and no ticket is left behind: ' + w);
  }

  const grade = async (t) => (await o.query('select owner_id, due::text, phase from public.ticket_grade_states_22 where ticket = $1 order by id desc limit 1', [t])).rows[0];
  assert.deepEqual(await grade(t1.ticket_id), { owner_id: SAM, due: '2026-12-29', phase: 'open' }); ok('the work grades see it like every other ticket');

  // closing, from a signed-in browser as the Tickets screen does it, and in the other ways the Hub has
  const upd = (c, t, set) => { const k = Object.keys(set); return c.query('update public.tickets set ' + k.map((x, i) => x + ' = $' + (i + 2)).join(', ') + ' where id = $1', [t, ...k.map((x) => set[x])]); };
  const lastLine = async () => (await small()).pop(); const count = async () => (await small()).length; let had = await count();
  await upd(b, t1.ticket_id, { status: 'In Progress', updated_by: SAM }); await upd(b, t1.ticket_id, { title: 'Count it again', updated_by: SAM }); assert.equal(await count(), had); ok('working on the ticket writes nothing in the conversation');
  await upd(b, t1.ticket_id, { status: 'Closed', updated_by: SAM, closed_by: SAM, closed_at: new Date().toISOString() });
  assert.deepEqual(await lastLine(), { person_id: SAM, kind: 'ticket_closed', body: 'TKT-0008' }); let k = await link(t1.ticket_id); assert.deepEqual([k.done, k.done_by, !!k.done_at], ['closed', SAM, true]); ok('closed on the Tickets screen: the message knows, by whom and when');
  await upd(b, t1.ticket_id, { description: 'More words', updated_by: DANA }); await upd(b, t1.ticket_id, { status: 'Closed', updated_by: DANA }); assert.equal(await count(), had + 1); ok('changing a closed ticket, or closing it twice, says nothing twice');
  await upd(b, t1.ticket_id, { status: 'Reopened', updated_by: LEE }); assert.deepEqual(await lastLine(), { person_id: LEE, kind: 'ticket_reopened', body: 'TKT-0008' }); k = await link(t1.ticket_id); assert.deepEqual([k.done, k.done_by, k.done_at], [null, null, null]); ok('opened again: the message says so, and by whom');
  await upd(b, t1.ticket_id, { status: 'Closed', updated_by: DANA }); assert.deepEqual(await lastLine(), { person_id: DANA, kind: 'ticket_closed', body: 'TKT-0008' }); ok('many closed at once (only the status and who changed it): the right person, not the one who closed it the time before');
  await upd(s, t1.ticket_id, { status: 'Reopened', updated_by: DANA }); await upd(s, t1.ticket_id, { status: 'Resolved', closed_by: LEE, closed_at: new Date().toISOString() }); assert.deepEqual(await lastLine(), { person_id: LEE, kind: 'ticket_resolved', body: 'TKT-0008' }); assert.equal((await link(t1.ticket_id)).done, 'resolved'); ok('marked as resolved by the Hub itself: the message says resolved');
  await upd(b, t1.ticket_id, { status: 'Closed', updated_by: SAM, closed_by: SAM, closed_at: new Date(Date.now() + 1000).toISOString() }); assert.deepEqual(await lastLine(), { person_id: SAM, kind: 'ticket_closed', body: 'TKT-0008' }); ok('resolved first and closed later: both show');
  await upd(b, first.ticket_id, { status: 'Closed', updated_by: null }); assert.equal((await lastLine()).person_id, '00000000-0000-0000-0000-000000000000'); assert.equal((await link(first.ticket_id)).done_by, null); ok('nobody is named when nobody is known');
  had = await count(); const old = (await o.query("select id from public.tickets where title = 'Old one'")).rows[0].id; await upd(b, old, { status: 'Closed', updated_by: SAM }); assert.equal(await count(), had); ok('a ticket that was not made of a message writes nothing anywhere');
  await o.query('update public.hub_chats set closed_at = now(), closed_by = $2 where id = $1', [CHAT, DANA]); await upd(b, a1.ticket_id, { status: 'Closed', updated_by: SAM }); assert.equal(await count(), had + 1); assert.equal((await o.query('select closed_at is not null c from public.hub_chats where id = $1', [CHAT])).rows[0].c, true); ok('a closed conversation gets the line too, and stays closed');
  // the ticket is saved even when the message cannot be told
  const t5 = (await o.query("select ticket_id from public.hub_chat_tickets where chat_id = $1 limit 1", [OTHER])).rows[0].ticket_id;
  await o.query("alter table public.hub_chat_lines add constraint broken check (kind <> 'ticket_closed') not valid"); await upd(b, t5, { status: 'Closed', updated_by: KIM }); assert.equal((await o.query('select status from public.tickets where id = $1', [t5])).rows[0].status, 'Closed'); await o.query('alter table public.hub_chat_lines drop constraint broken'); ok('a ticket is closed even when the message could not be told');
  // deleting a ticket works as today; then the message may get a new one
  await b.query('delete from public.tickets where id = $1', [t1.ticket_id]); const fresh = await make(s, {}); assert.equal(fresh.made, true); assert.notEqual(fresh.ticket_id, t1.ticket_id); ok('a ticket can still be deleted, and its message can get a new one');
  await o.query("insert into public.tickets (ticket_number, title) values ('TKT-9999','x')"); const big = await make(s, { me: KIM, chat: OTHER, line: await line(OTHER, KIM, 'z'), only: true, files: true, due: null }); assert.equal(big.ticket_number, 'TKT-10000'); const bt = (await o.query('select is_confidential, due_date from public.tickets where id = $1', [big.ticket_id])).rows[0]; assert.deepEqual([bt.is_confidential, bt.due_date, (await link(big.ticket_id)).with_files], [true, null, true]); assert.equal(await grade(big.ticket_id), undefined); ok('number 10000 comes after 9999; only for its people, so not in the grades, without a day, with the files');

  for (const role of ['anon', 'authenticated']) {
    await b.query('reset role'); await b.query('set role ' + role);
    await assert.rejects(() => b.query('select * from public.hub_chat_tickets'), /permission denied/); await assert.rejects(() => make(b, {}), /permission denied/);
    await assert.rejects(() => b.query("insert into public.hub_chat_tickets (chat_id, line_id, ticket_id, ticket_number, made_by, send_key) values ('" + CHAT + "', " + L1 + ", gen_random_uuid(), 'x', '" + KIM + "', 'press-9999999999999999')"), /permission denied/);
  }
  ok('a browser can neither read the links, nor add one, nor make a ticket this way');
  await assert.rejects(() => s.query("update public.hub_chat_tickets set done = 'closed'"), /permission denied/); await assert.rejects(() => s.query('delete from public.hub_chat_tickets'), /permission denied/); await assert.rejects(() => s.query('truncate public.hub_chat_tickets'), /permission denied/); ok('not even the Hub server can change or delete a link');
  await assert.rejects(() => o.query('update public.hub_chat_lines set body = body'), /./); ok('messages stay locked as before');
  for (const c of [s, s2, b, o]) { await c.end(); }
  console.log(pass + ' passed, 0 failed');
} catch (e) { console.log(pass + ' passed, then FAILED: ' + (e && e.stack ? e.stack.split('\n').slice(0, 9).join('\n') : e)); process.exitCode = 1; }
await server.stop(); process.exit(process.exitCode || 0);
