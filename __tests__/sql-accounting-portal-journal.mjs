// Accounting portal — Nextrade / RTM journal entries, ONE ENTRY PER SUBMISSION (all three companies), and who closed each KTC month
// (Max, 11-12 Dec 2026). NOT RUN on live yet.
// Runs the REAL sql/accounting-portal-journal.sql and sql/accounting-portal-journal-ROLLBACK.sql in a disposable Postgres
// (PGlite in memory, or a throwaway real Postgres 16 server), with the few tables they read made up here. Synthetic rows only.
// The functions are called the way the app calls them: as the service role, by argument NAME (as PostgREST does), and the
// argument names the server sends are read from src/lib/accounting-portal-server.js — a name mismatch with the server fails here.
// The KTC ledger's clickbooks_us_mj_create is a small stand-in made here (same signature and answer shape as sql/v55-83-SL).
// Two-connection (concurrency) checks run only on the real Postgres server (PGlite has one connection).
// RUN: node __tests__/sql-accounting-portal-journal.mjs        (PGlite from PGLITE_DIR, default D:/GITHUB/_test-tools/pglite)
// OR on a real Postgres 16 server: EMBEDDED_PG_DIR=D:/GITHUB/_test-tools/epg node __tests__/sql-accounting-portal-journal.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
const require = createRequire(path.join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (l, c, x) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ FAIL: ' + l + '  ' + JSON.stringify(x === undefined ? '' : x).slice(0, 600)); } };
const note = (l) => console.log('  · note (not a check): ' + l);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const EPG = process.env.EMBEDDED_PG_DIR || '';
console.log('Accounting portal journal entries + one entry per submission + month-end history: the real SQL in ' + (EPG ? 'a real Postgres server (embedded-postgres)' : 'PGlite'));

const MAIN = fs.readFileSync(path.join(root, 'sql/accounting-portal-journal.sql'), 'utf8');
const BACK = fs.readFileSync(path.join(root, 'sql/accounting-portal-journal-ROLLBACK.sql'), 'utf8');
const KTC_SQL = fs.readFileSync(path.join(root, 'sql/v55-83-SL-journal-entries.sql'), 'utf8');
const SERVER = fs.readFileSync(path.join(root, 'src/lib/accounting-portal-server.js'), 'utf8');
const COMPANIES_JS = fs.readFileSync(path.join(root, 'src/lib/companies.js'), 'utf8');

// ── the two engines, behind one small interface: query / transaction / run (whole file, with its notices) / extra connection / close ──
let epg = null; let epgDbs = 0;
async function epgServer() {
  if (epg) { return epg; }
  const req = createRequire(path.join(EPG, 'package.json'));
  const EmbeddedPostgres = (await import('file://' + req.resolve('embedded-postgres').split(String.fromCharCode(92)).join('/'))).default;
  const dataDir = path.join(EPG, 'data-portaljournal-' + Date.now());
  const port = 54000 + Math.floor(Math.random() * 900);
  const server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
  await server.initialise(); await server.start();
  epg = { server, dataDir, port, pg: req('pg') };
  return epg;
}
async function stopEpg() {
  if (!epg) { return; }
  try { await epg.server.stop(); } catch (e0) { /* */ }
  try { fs.rmSync(epg.dataDir, { recursive: true, force: true }); } catch (e1) { /* the throwaway test folder made above */ }
}
async function engine() {
  if (!EPG) {
    const db = new PGlite();
    return {
      query: (q, p) => db.query(q, p || []),
      transaction: (fn) => db.transaction(fn),
      run: async (sql) => { const notices = []; try { await db.exec(sql, { onNotice: (n) => notices.push(String(n.message)) }); return { error: null, notices }; } catch (e) { return { error: String(e.message || e), notices }; } },
      extra: null,
      close: async () => { try { await db.close(); } catch (e) { /* */ } },
    };
  }
  // one real server, a new empty database for each scenario
  const s = await epgServer();
  const name = 'cj_test_' + (++epgDbs);
  const conn = (database) => new s.pg.Client({ host: 'localhost', port: s.port, user: 'postgres', password: 'test-only', database });
  const admin = conn('postgres'); await admin.connect(); await admin.query('create database ' + name); await admin.end();
  const client = conn(name); await client.connect();
  let sink = null; client.on('notice', (m) => { if (sink) { sink.push(String(m.message)); } });
  const q = (sql, params) => client.query(sql, params || []);
  return {
    query: q,
    transaction: async (fn) => { await client.query('begin'); try { const out = await fn({ query: q }); await client.query('commit'); return out; } catch (e) { await client.query('rollback'); throw e; } },
    run: async (sql) => { const notices = []; sink = notices; try { await client.query(sql); return { error: null, notices }; } catch (e) { return { error: String(e.message || e), notices }; } finally { sink = null; } },
    // another connection to the same database (for the two-at-once checks)
    extra: async () => { const c = conn(name); await c.connect(); return { query: (sql, p) => c.query(sql, p || []), close: async () => { try { await c.end(); } catch (e) { /* */ } } }; },
    close: async () => { try { await client.end(); } catch (e) { /* */ } },
  };
}

const NT = 'NEXTRADE_BOOKS', RTM = 'RTM_BOOKS';
const KTC_ID = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const EGYPT_ID = 'KANDIL_EGYPT_BOOKS';
const WRITER = '11111111-1111-4111-8111-111111111111', APPROVER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333', GHOST = '44444444-4444-4444-8444-444444444444';
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const rid = () => randomUUID();

// the minimum the SQL reads: Supabase's roles and default grants, public.users, the Nextrade / RTM category lists
// (as sql/v55-83-TW-company-books.sql makes them) and the KTC ledger's event log (as clickbooks/p34/05_workflow_storage.sql)
async function fresh(o) {
  const db = await engine();
  let setup = `
    do $r$ begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
    end $r$;
    grant usage on schema public to anon, authenticated, service_role;
    -- as Supabase does: every new table, function and sequence in public is granted to the three API roles unless revoked
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    create table public.users (id uuid primary key, name text, email text, role text);
    insert into public.users (id, name, email, role) values
      ('${WRITER}', 'Test Writer', 'writer@example.test', 'accountant'),
      ('${APPROVER}', 'Test Approver', 'approver@example.test', 'super_admin'),
      ('${OTHER}', 'Other Person', 'other@example.test', 'accountant');
  `;
  if (o.categories) {
    setup += `
    create table public.company_categories (
      id uuid primary key default gen_random_uuid(),
      company_id text not null check (company_id in ('NEXTRADE_BOOKS','RTM_BOOKS')),
      key text not null, label text not null,
      kind text not null default 'expense' check (kind in ('income','cogs','expense','other_income','other_expense','transfer','not_pnl')),
      is_payroll boolean not null default false, active boolean not null default true, sort integer not null default 100,
      created_by uuid, created_at timestamptz not null default now(), updated_by uuid, updated_at timestamptz not null default now(),
      unique (company_id, key));
    insert into public.company_categories (company_id, key, label, kind, is_payroll, active) values
      ('NEXTRADE_BOOKS', 'money_from_ktc', 'Money from KTC (transfer in)', 'transfer', false, true),
      ('NEXTRADE_BOOKS', 'payroll',        'Payroll (Warehouse staff)',    'expense',  true,  true),
      ('NEXTRADE_BOOKS', 'other_expense',  'Other expense',                'expense',  false, true),
      ('NEXTRADE_BOOKS', 'office_rent',    'Office rent',                  'expense',  false, true),
      ('NEXTRADE_BOOKS', 'old_supplies',   'Old supplies (switched off)',  'expense',  false, false),
      ('RTM_BOOKS',      'rtm_rent',       'RTM rent',                     'expense',  false, true),
      ('RTM_BOOKS',      'other_expense',  'RTM other expense',            'expense',  false, true),
      ('RTM_BOOKS',      'rtm_only',       'RTM only category',            'income',   false, true);
    `;
  }
  if (o.ledger) {
    setup += `
    create schema clickbooks_us;
    create table clickbooks_us.workflow_events (id bigint generated always as identity primary key, kind text not null, object_id uuid,
      actor_id uuid, details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now());
    `;
  }
  const r = await db.run(setup);
  if (r.error) { throw new Error('test setup failed: ' + r.error); }
  return db;
}

// a stand-in for the KTC ledger's journal "write" (sql/v55-83-SL-journal-entries.sql): same signature, same answer shape {ok, id, total}
const KTC_STUB_TABLE = `create table clickbooks_us.stub_mj_requests (id uuid primary key default gen_random_uuid(), entry_date date, description text, lines jsonb,
  actor uuid, actor_name text, reverses uuid, created_at timestamptz not null default now());`;
const ktcStub = (answer) => `
  create or replace function public.clickbooks_us_mj_create(p_date date, p_description text, p_lines jsonb, p_actor uuid, p_actor_name text, p_reverses uuid default null) returns jsonb
  language plpgsql security definer set search_path = '' as $f$
  declare d bigint; c bigint; rid uuid;
  begin
    if p_actor is null then raise exception 'CB_VERIFIED_ACTOR_REQUIRED'; end if;
    if length(trim(coalesce(p_description, ''))) < 5 then raise exception 'Say what the entry is for (at least 5 characters).'; end if;
    if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then raise exception 'An entry needs at least two lines.'; end if;
    select sum(coalesce((x->>'debit_cents')::bigint, 0)), sum(coalesce((x->>'credit_cents')::bigint, 0)) into d, c from jsonb_array_elements(p_lines) x;
    if d <> c then raise exception 'The entry does not balance (KTC stand-in).'; end if;
    insert into clickbooks_us.stub_mj_requests(entry_date, description, lines, actor, actor_name, reverses) values (p_date, trim(p_description), p_lines, p_actor, p_actor_name, p_reverses) returning id into rid;
    return ${answer};
  end $f$;`;

const one = async (db, q, p) => (await db.query(q, p || [])).rows[0];
const all = async (db, q, p) => (await db.query(q, p || [])).rows;
const FN = {
  check: 'public.company_journal_check(text,date,jsonb)',
  inner: 'public.hub_company_journal_create(text,date,text,jsonb,uuid,text)',
  create: 'public.hub_portal_journal_create(text,uuid,date,text,jsonb,uuid,text)',
  submission: 'public.hub_portal_journal_submission(uuid,uuid)',
  decide: 'public.hub_company_journal_decide(text,uuid,boolean,text,uuid,text)',
  cancel: 'public.hub_company_journal_cancel(text,uuid,uuid)',
  list: 'public.hub_company_journal_list(text)',
  history: 'public.hub_portal_close_history()',
};
const JOURNAL_FNS = ['check', 'inner', 'create', 'submission', 'decide', 'cancel', 'list'];
const APP_FNS = ['create', 'submission', 'decide', 'cancel', 'list', 'history'];   // what the server (service role) runs
const DEFINER_FNS = ['inner', 'create', 'submission', 'decide', 'cancel', 'list', 'history'];
const TABLES = ['company_journal_requests', 'portal_journal_submissions'];
const fnExists = async (db, sig) => (await one(db, 'select to_regprocedure($1) is not null as e', [sig])).e === true;
const tableExists = async (db, t) => (await one(db, 'select to_regclass($1) is not null as e', ['public.' + (t || 'company_journal_requests')])).e === true;

// calls a function as the app does: one statement, as the service role (or as the owner: role 'owner'), arguments by NAME (PostgREST's way)
async function rpc(db, fn, args, role) {
  const keys = Object.keys(args || {});
  const sql = 'select public.' + fn + '(' + keys.map((k, i) => k + ' => $' + (i + 1)).join(', ') + ') as r';
  const vals = keys.map((k) => { const v = args[k]; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v; });
  try {
    const out = await db.transaction(async (tx) => { if (role !== 'owner') { await tx.query('set local role ' + (role || 'service_role')); } return (await tx.query(sql, vals)).rows[0].r; });
    return { ok: true, r: out };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
// a plain statement (as the superuser unless a role is given); null = it worked, else the error text
async function tryAs(db, role, q, p) {
  try { await db.transaction(async (tx) => { if (role) { await tx.query('set local role ' + role); } await tx.query(q, p || []); }); return null; } catch (e) { return String(e.message || e); }
}
// a line exactly as the server builds it (accounting-portal-server.js journalWrite): Nextrade / RTM by category, KTC by account
const L = (key, d, c, memo) => ({ category_key: key, debit_cents: d || 0, credit_cents: c || 0, memo: memo === undefined ? '' : memo });
const K = (acct, d, c) => ({ account_id: acct, debit_cents: d || 0, credit_cents: c || 0, memo: '' });
// the portal's write, with the server's argument names in the server's order; a new submission number unless one is given
const create = (db, o) => rpc(db, 'hub_portal_journal_create', { p_company: o.company === undefined ? 'nextrade' : o.company, p_request_id: o.rid === undefined ? rid() : o.rid,
  p_date: o.date === undefined ? '2026-11-15' : o.date, p_description: o.desc === undefined ? 'Synthetic accrual for testing' : o.desc, p_lines: o.lines,
  p_actor: o.actor === undefined ? WRITER : o.actor, p_actor_name: o.name === undefined ? 'Test Writer' : o.name }, o.role);
const inner = (db, o, role) => rpc(db, 'hub_company_journal_create', { p_company: o.company, p_date: o.date || '2026-11-15', p_description: o.desc || 'Direct inner call test',
  p_lines: o.lines, p_actor: o.actor === undefined ? WRITER : o.actor, p_actor_name: 'Test Writer' }, role || 'owner');
const decide = (db, o) => rpc(db, 'hub_company_journal_decide', { p_company: o.company === undefined ? NT : o.company, p_id: o.id, p_approve: o.approve,
  p_note: o.note === undefined ? '' : o.note, p_actor: o.actor === undefined ? APPROVER : o.actor, p_actor_name: o.name === undefined ? 'Test Approver' : o.name }, o.role);
const cancel = (db, o) => rpc(db, 'hub_company_journal_cancel', { p_company: o.company === undefined ? NT : o.company, p_id: o.id, p_actor: o.actor === undefined ? WRITER : o.actor }, o.role);
const list = (db, company, role) => rpc(db, 'hub_company_journal_list', { p_company: company }, role);
const submission = (db, requestId, actor, role) => rpc(db, 'hub_portal_journal_submission', { p_request_id: requestId, p_actor: actor }, role);
const rowOf = (db, id) => one(db, `select id, company_id, entry_date::text as entry_date, description, lines, total_cents::text as total_cents, status, created_by, created_by_name,
  decided_by, decided_by_name, decided_at, decide_note, seq::text as seq from public.company_journal_requests where id = $1`, [id]);
const subOf = (db, requestId) => one(db, 'select request_id, company, actor, payload_hash, entry_id, created_at from public.portal_journal_submissions where request_id = $1', [requestId]);
const countDesc = async (db, desc) => (await one(db, 'select count(*)::int c from public.company_journal_requests where description = $1', [desc])).c;
// every journal row AND every submission row, so "nothing saved / nothing changed" is checked on both tables at once
const snap = async (db) => {
  const e = (await tableExists(db, 'company_journal_requests')) ? await one(db, "select md5(coalesce(string_agg(to_jsonb(r)::text, '|' order by r.seq), '')) as h, count(*)::int as n from public.company_journal_requests r") : { h: 'TABLE MISSING', n: -1 };
  const s = (await tableExists(db, 'portal_journal_submissions')) ? await one(db, "select md5(coalesce(string_agg(to_jsonb(r)::text, '|' order by r.request_id), '')) as h, count(*)::int as n from public.portal_journal_submissions r") : { h: 'TABLE MISSING', n: -1 };
  return { h: e.h + '/' + s.h, n: e.n, subs: s.n };
};
const label = (company, seq) => (company === NT ? 'NT-JE-' : 'RTM-JE-') + String(seq).padStart(4, '0');
const strip = (s) => s.split('\n').map((x) => x.replace(/--.*$/, '')).join('\n');
const TRUNCATE_STMT = /\btruncate\s+(table\s+)?(only\s+)?[a-z_]+\.[a-z_]+/i;   // a TRUNCATE statement (not "BEFORE TRUNCATE ON …")

// ══ 0. the server and the SQL agree on names (PostgREST calls by argument name; a wrong or missing name = "function not found") ══
{
  const db = await fresh({ categories: true, ledger: true });
  const r = await db.run(MAIN);
  if (r.error) { console.log('  (install failed: ' + r.error + ')'); }
  const serverCalls = (fn) => {
    const re = new RegExp('\\.rpc\\(\\s*\'' + fn + '\'\\s*(?:,\\s*\\{([^}]*)\\})?\\s*\\)', 'g');
    const out = []; let m;
    while ((m = re.exec(SERVER))) { out.push(m[1] === undefined ? [] : (m[1].match(/[A-Za-z_]\w*\s*:/g) || []).map((s) => s.replace(/\s*:$/, ''))); }
    return out;
  };
  for (const k of APP_FNS) {
    const fn = FN[k].replace('public.', '').replace(/\(.*$/, '');
    const calls = serverCalls(fn);
    const p = await one(db, 'select proargnames as names, pronargdefaults::int as defs from pg_proc where oid = to_regprocedure($1)', [FN[k]]);
    const sqlNames = ((p && p.names) || []).slice().sort();
    check('server ↔ SQL: ' + fn + ' — every call in accounting-portal-server.js sends exactly the SQL argument names (' + (sqlNames.join(', ') || 'none') + ')',
      !!p && p.defs === 0 && calls.length > 0 && calls.every((x) => JSON.stringify(x.slice().sort()) === JSON.stringify(sqlNames)), { calls, sqlNames });
  }
  check('server ↔ SQL: the server never calls hub_company_journal_create itself (the service role may not run it; writes go through hub_portal_journal_create)',
    serverCalls('hub_company_journal_create').length === 0);
  check('server ↔ SQL: the server sends p_company = its company key, and the keys are ktc / nextrade / rtm — the three the SQL accepts',
    /\.rpc\('hub_portal_journal_create', \{ p_company: w\.company, /.test(SERVER) && /PORTAL_COMPANY_IDS = \{ ktc: US_WAVE_BUSINESS_ID, nextrade: NEXTRADE_COMPANY_ID, rtm: RTM_COMPANY_ID \}/.test(SERVER)
    && /p_company not in \('ktc', 'nextrade', 'rtm'\)/.test(MAIN));
  check('server ↔ SQL: decide / cancel / list get the company id; the ids are NEXTRADE_BOOKS / RTM_BOOKS — the two the SQL accepts',
    /NEXTRADE_COMPANY_ID = 'NEXTRADE_BOOKS'/.test(COMPANIES_JS) && /RTM_COMPANY_ID = 'RTM_BOOKS'/.test(COMPANIES_JS)
    && /rpc\('hub_company_journal_decide', \{ p_company: PORTAL_COMPANY_IDS\[w\.company\]/.test(SERVER) && /rpc\('hub_company_journal_cancel', \{ p_company: PORTAL_COMPANY_IDS\[w\.company\]/.test(SERVER)
    && /rpc\('hub_company_journal_list', \{ p_company: cid \}/.test(SERVER) && /var cid = PORTAL_COMPANY_IDS\[w\.company\]/.test(SERVER));
  check('server ↔ SQL: lines are { category_key, debit_cents, credit_cents, memo } for Nextrade / RTM and { account_id, … } for KTC — the keys each side reads',
    /\{ category_key: key, debit_cents: d, credit_cents: c, memo: memo \}/.test(SERVER) && /\{ account_id: key, debit_cents: d, credit_cents: c, memo: memo \}/.test(SERVER)
    && /x->>'category_key'/.test(MAIN) && /x->>'debit_cents'/.test(MAIN) && /x->>'credit_cents'/.test(MAIN) && /x->>'memo'/.test(MAIN) && /x->>'account_id'/.test(KTC_SQL));
  check('SQL ↔ KTC ledger: the signature hub_portal_journal_create looks for is the one sql/v55-83-SL makes, and that function answers with an id',
    /to_regprocedure\('public\.clickbooks_us_mj_create\(date,text,jsonb,uuid,text,uuid\)'\)/.test(MAIN)
    && /create or replace function public\.clickbooks_us_mj_create\(p_date date, p_description text, p_lines jsonb, p_actor uuid, p_actor_name text, p_reverses uuid default null\) returns jsonb/.test(KTC_SQL)
    && /return jsonb_build_object\('ok', true, 'id', rid/.test(KTC_SQL));
  await db.close();
}

// ══ 1. installs on a fresh database, runs again, and skips cleanly when what it needs is missing ══
{
  const db0 = await fresh({ categories: false, ledger: false });
  let r = await db0.run(MAIN);
  check('no Nextrade / RTM books (company_categories missing): the step runs without error', !r.error, r);
  check('… and says so in a notice ("not installed here — nothing was changed") and the month-end part says the KTC ledger is missing',
    r.notices.some((n) => /company_categories\) are not installed here — nothing was changed/.test(n)) && r.notices.some((n) => /KTC ledger is not installed here/.test(n)), r.notices);
  let made = false;
  for (const t of TABLES) { made = made || await tableExists(db0, t); }
  for (const k of Object.keys(FN)) { made = made || await fnExists(db0, FN[k]); }
  check('… and nothing was made: neither table, no functions', made === false);
  r = await db0.run(MAIN);
  check('… and it runs a second time there without error', !r.error, r);
  r = await db0.run(BACK);
  check('the ROLLBACK runs there too (the table was never made) and says so', !r.error && r.notices.some((n) => /the table was never made/.test(n)), r);
  await db0.close();

  const db1 = await fresh({ categories: true, ledger: false });
  r = await db1.run(MAIN);
  let jOk = (await tableExists(db1, 'company_journal_requests')) && (await tableExists(db1, 'portal_journal_submissions'));
  for (const k of JOURNAL_FNS) { jOk = jOk && await fnExists(db1, FN[k]); }
  check('books present, KTC ledger missing: no error, journal entries + submissions installed, month-end history skipped with a notice',
    !r.error && jOk && !(await fnExists(db1, FN.history)) && r.notices.some((n) => /month-end history was not added/.test(n)), r);
  await db1.close();
}

const db = await fresh({ categories: true, ledger: true });
{
  let r = await db.run(MAIN);
  check('the step installs on a fresh database with the books and the ledger', !r.error, r);
  check('… notices: journal entries + one-entry-per-submission installed, month-end history installed',
    r.notices.some((n) => /one-entry-per-submission are installed/.test(n)) && r.notices.some((n) => /month-end history is installed/.test(n)), r.notices);
  let allThere = (await tableExists(db, 'company_journal_requests')) && (await tableExists(db, 'portal_journal_submissions'));
  for (const k of Object.keys(FN)) { allThere = allThere && await fnExists(db, FN[k]); }
  check('… both tables and all eight functions exist', allThere);
  r = await db.run(MAIN);
  check('the step runs a SECOND time without error (re-runnable)', !r.error, r);
  const trg = await all(db, "select c.relname t, string_agg(g.tgname, ',' order by g.tgname) n, count(*)::int c from pg_trigger g join pg_class c on c.oid = g.tgrelid where c.relname in ('company_journal_requests', 'portal_journal_submissions') and not g.tgisinternal group by c.relname order by 1");
  const idx = await one(db, "select count(*)::int c from pg_indexes where schemaname = 'public' and tablename = 'company_journal_requests' and indexname = 'company_journal_requests_company'");
  check('… after two runs: each table has exactly its row guard + its TRUNCATE guard, and one company index (nothing doubled)',
    trg.length === 2 && trg[0].n === 'company_journal_guard,company_journal_no_truncate' && trg[1].n === 'portal_journal_submission_guard,portal_journal_submission_no_truncate' && idx.c === 1, { trg, idx });
  const drops = strip(MAIN).match(/\bdrop\b/gi) || []; const trigDrops = strip(MAIN).match(/\bdrop trigger if exists\b/gi) || [];
  check('the install file drops, deletes, truncates and renames nothing (its only DROPs re-create its own four triggers)',
    !/\b(drop\s+(table|function|schema|column|index)|delete\s+from|rename)\b/i.test(strip(MAIN)) && !TRUNCATE_STMT.test(strip(MAIN)) && drops.length === 4 && trigDrops.length === 4);
  check('the ROLLBACK file drops only the eight functions: no table, trigger or row is deleted',
    !/\b(drop\s+(table|trigger|schema|column|index)|delete\s+from|rename)\b/i.test(strip(BACK)) && !TRUNCATE_STMT.test(strip(BACK)) && (strip(BACK).match(/\bdrop\s+function\b/gi) || []).length === 8
    && (strip(BACK).match(/\bdrop\b/gi) || []).length === 8);
}

// ══ 2. write an entry (through the portal's write, as the server does) ══
let A, Bid;
{
  const r = await create(db, { lines: [L('office_rent', 125000, 0, '  December rent  '), Object.assign(L('money_from_ktc', 0, 125000, ''), { status: 'approved', decided_by: OTHER })], desc: '  Accrue December office rent  ' });
  check('a balanced 2-line Nextrade entry on Nextrade categories is saved: answer ok, "pending", total 1,250, replayed false', r.ok && r.r.ok === true && r.r.status === 'pending' && Number(r.r.total) === 1250 && r.r.replayed === false && isUuid(r.r.id), r);
  A = r.ok ? r.r.id : null;
  const a = A ? await rowOf(db, A) : null;
  check('… the row: Nextrade, pending, created_by = the actor, the writer\'s name, 125,000 cents, the date, the description trimmed, nothing decided',
    !!a && a.company_id === NT && a.status === 'pending' && a.created_by === WRITER && a.created_by_name === 'Test Writer' && a.total_cents === '125000' && a.entry_date === '2026-11-15'
    && a.description === 'Accrue December office rent' && a.decided_by === null && a.decided_by_name === null && a.decided_at === null && a.decide_note === null, a);
  const ln = a ? a.lines : [];
  check('… the lines are stored clean: category + whole cents + trimmed memo (an empty memo = none); extra keys sent in a line (status, decided_by) are dropped',
    Array.isArray(ln) && ln.length === 2 && ln.every((x) => JSON.stringify(Object.keys(x).sort()) === '["category_key","credit_cents","debit_cents","memo"]')
    && ln[0].category_key === 'office_rent' && ln[0].debit_cents === 125000 && ln[0].credit_cents === 0 && ln[0].memo === 'December rent'
    && ln[1].category_key === 'money_from_ktc' && ln[1].debit_cents === 0 && ln[1].credit_cents === 125000 && ln[1].memo === null, ln);
  const l = await list(db, NT);
  const e = l.ok ? l.r.find((x) => x.id === A) : null;
  check('… its label in the list is NT-JE- and the 4-digit number (' + (a ? label(NT, a.seq) : '?') + ')', !!e && !!a && e.label === label(NT, a.seq), e);

  const rb = await create(db, { company: 'rtm', lines: [L('rtm_rent', 5000, 0, 'Rent'), L('other_expense', 0, 5000)], desc: 'RTM rent correction' });
  Bid = rb.ok ? rb.r.id : null;
  const b = Bid ? await rowOf(db, Bid) : null;
  const lb = await list(db, RTM);
  const eb = lb.ok ? lb.r.find((x) => x.id === Bid) : null;
  check('an RTM entry ("rtm") on RTM categories is saved under RTM_BOOKS (pending, total 50) and labelled RTM-JE-…', rb.ok && rb.r.status === 'pending' && Number(rb.r.total) === 50 && !!b && b.company_id === RTM && !!eb && eb.label === label(RTM, b.seq) && /^RTM-JE-\d{4}$/.test(eb.label), { rb, eb });

  const forty = [];
  for (let i = 0; i < 20; i++) { forty.push(L('office_rent', 100, 0)); forty.push(L('money_from_ktc', 0, 100)); }
  const r40 = await create(db, { lines: forty, desc: 'Forty line entry test' });
  check('exactly 40 lines is accepted', r40.ok && Number(r40.r.total) === 20, r40);

  async function refusedCreate(lbl, o, re) {
    const before = await snap(db);
    const x = await create(db, o);
    const after = await snap(db);
    check(lbl + ' — refused, nothing saved (no entry, no submission)', !x.ok && re.test(x.error) && before.h === after.h && before.n === after.n && before.subs === after.subs, x);
  }
  const ok2 = [L('office_rent', 10000, 0), L('money_from_ktc', 0, 10000)];
  await refusedCreate('unbalanced (debits 100.00, credits 90.00)', { lines: [L('office_rent', 10000, 0), L('money_from_ktc', 0, 9000)] }, /does not balance: debits 100\.00 and credits 90\.00 differ by 10\.00/);
  await refusedCreate('one line only', { lines: [L('office_rent', 10000, 0)] }, /at least two lines/);
  await refusedCreate('no lines', { lines: [] }, /at least two lines/);
  await refusedCreate('lines that are not a list', { lines: { a: 1 } }, /at least two lines/);
  await refusedCreate('lines missing (null)', { lines: null }, /at least two lines/);
  const many = []; for (let i = 0; i < 41; i++) { many.push(L(i % 2 ? 'money_from_ktc' : 'office_rent', i % 2 ? 0 : 100, i % 2 ? 100 : 0)); }
  await refusedCreate('41 lines', { lines: many }, /At most 40 lines/);
  await refusedCreate('an unknown category', { lines: [L('no_such_key', 100, 0), L('money_from_ktc', 0, 100)] }, /Line 1: pick one of the company's categories that is in use/);
  await refusedCreate('a switched-off (inactive) category', { lines: [L('office_rent', 100, 0), L('old_supplies', 0, 100)] }, /Line 2: pick one of the company's categories that is in use/);
  await refusedCreate('a Nextrade entry on an RTM-only category (company fence)', { lines: [L('rtm_only', 100, 0), L('money_from_ktc', 0, 100)] }, /Line 1: pick one of the company's categories/);
  await refusedCreate('an RTM entry on a Nextrade-only category (company fence, other way)', { company: 'rtm', lines: [L('rtm_rent', 100, 0), L('office_rent', 0, 100)] }, /Line 2: pick one of the company's categories/);
  await refusedCreate('a line with both a debit and a credit', { lines: [L('office_rent', 100, 100), L('money_from_ktc', 0, 0)] }, /Line 1: enter an amount in debit OR in credit, not both and not zero/);
  await refusedCreate('zero total (every line 0)', { lines: [L('office_rent', 0, 0), L('money_from_ktc', 0, 0)] }, /Line 1: enter an amount in debit OR in credit, not both and not zero/);
  await refusedCreate('a negative amount', { lines: [L('office_rent', -100, 0), L('money_from_ktc', 0, -100)] }, /Line 1: amounts are whole cents/);
  await refusedCreate('a part-cent amount (12.5 cents)', { lines: [L('office_rent', 12.5, 0), L('money_from_ktc', 0, 12.5)] }, /Line 1: amounts are whole cents/);
  await refusedCreate('a description under 5 characters ("  abcd  ")', { lines: ok2, desc: '  abcd  ' }, /at least 5 characters/);
  await refusedCreate('an empty description', { lines: ok2, desc: '' }, /at least 5 characters/);
  await refusedCreate('no description (null)', { lines: ok2, desc: null }, /at least 5 characters/);
  for (const [nm, cid] of [['KTC\'s US Wave business id', KTC_ID], ['the internal id NEXTRADE_BOOKS (not a portal company key)', NT], ['an Egypt id', EGYPT_ID], ['an empty company', ''], ['no company (null)', null]]) {
    await refusedCreate('unknown company: ' + nm, { company: cid, lines: ok2 }, /Journal entries here are for KTC, Nextrade and RTM only/);
  }
  const tomorrow = (await one(db, 'select (current_date + 1)::text d')).d;
  await refusedCreate('a date in the future (' + tomorrow + ')', { date: tomorrow, lines: ok2 }, /cannot be in the future/);
  await refusedCreate('no date', { date: null, lines: ok2 }, /Pick the date of the entry/);
  await refusedCreate('no verified actor (null)', { actor: null, lines: ok2 }, /CJ_VERIFIED_ACTOR_REQUIRED/);
  await refusedCreate('no submission number (null request id)', { rid: null, lines: ok2 }, /PJ_REQUEST_ID_REQUIRED/);
  // the inner Nextrade / RTM write keeps its own company fence (called here as its owner — the service role may not run it)
  for (const [nm, cid] of [['KTC\'s id', KTC_ID], ['the portal key "nextrade"', 'nextrade'], ['an Egypt id', EGYPT_ID]]) {
    const before = await snap(db);
    const x = await inner(db, { company: cid, lines: ok2 });
    check('the inner hub_company_journal_create (as its owner) refuses ' + nm + ' — nothing saved', !x.ok && /Journal entries here are for Nextrade and RTM only/.test(x.error) && (await snap(db)).h === before.h, x);
  }
}

// ══ 2b. one entry per submission (Nextrade / RTM) ══
let R1, E1, H1;
{
  R1 = rid();
  const P1L = [L('office_rent', 45000, 0, 'Q4 accrual'), L('money_from_ktc', 0, 45000)];
  const DESC1 = 'Idempotency test entry one';
  const before = await snap(db);
  const first = await create(db, { rid: R1, lines: P1L, desc: DESC1, date: '2026-11-20' });
  E1 = first.ok ? first.r.id : null;
  // the answer of the first save is "lost": the same form saves again with the same submission number
  const again = await create(db, { rid: R1, lines: P1L, desc: DESC1, date: '2026-11-20' });
  const after = await snap(db);
  check('saved, answer lost, saved again with the same submission number: the first answer is "made" (replayed false) …', first.ok && first.r.replayed === false && isUuid(E1), first);
  check('… the retry answers ok with the SAME entry id and replayed: true', again.ok && again.r.ok === true && again.r.replayed === true && again.r.id === E1, again);
  check('… exactly ONE pending entry was made (one more entry, one more submission in total)', after.n === before.n + 1 && after.subs === before.subs + 1 && (await countDesc(db, DESC1)) === 1 && (await rowOf(db, E1)).status === 'pending', { before, after });
  const s1 = await subOf(db, R1);
  H1 = s1 ? s1.payload_hash : null;
  check('… the submission row: number, company "nextrade", the writer, a payload fingerprint, the entry id', !!s1 && s1.company === 'nextrade' && s1.actor === WRITER && /^[0-9a-f]{32}$/.test(s1.payload_hash) && s1.entry_id === E1, s1);
  const third = await create(db, { rid: R1, lines: P1L, desc: DESC1, date: '2026-11-20' });
  check('… a third Save (a double click) also replays the same entry; still one entry', third.ok && third.r.replayed === true && third.r.id === E1 && (await countDesc(db, DESC1)) === 1, third);

  const R2 = rid();
  const second = await create(db, { rid: R2, lines: P1L, desc: DESC1, date: '2026-11-20' });
  check('a genuine second entry (a NEW submission number, the same lines) is a second entry', second.ok && second.r.replayed === false && second.r.id !== E1 && (await countDesc(db, DESC1)) === 2, second);

  async function sameIdRefused(lbl, o) {
    const b0 = await snap(db);
    const x = await create(db, Object.assign({ rid: R1, lines: P1L, desc: DESC1, date: '2026-11-20' }, o));
    const b1 = await snap(db);
    check('the same submission number with ' + lbl + ' — refused PJ_SAME_ID_DIFFERENT, nothing saved, still one entry for it',
      !x.ok && /PJ_SAME_ID_DIFFERENT/.test(x.error) && b0.h === b1.h && (await subOf(db, R1)).entry_id === E1, x);
  }
  await sameIdRefused('a changed amount', { lines: [L('office_rent', 46000, 0, 'Q4 accrual'), L('money_from_ktc', 0, 46000)] });
  await sameIdRefused('a changed category', { lines: [L('other_expense', 45000, 0, 'Q4 accrual'), L('money_from_ktc', 0, 45000)] });
  await sameIdRefused('a changed memo', { lines: [L('office_rent', 45000, 0, 'Q4 accrual changed'), L('money_from_ktc', 0, 45000)] });
  await sameIdRefused('a changed description', { desc: 'Idempotency test entry ONE' });
  await sameIdRefused('a changed date', { date: '2026-11-21' });
  await sameIdRefused('another person (same lines)', { actor: OTHER, name: 'Other Person' });
  await sameIdRefused('another company (same lines, "rtm")', { company: 'rtm' });

  // a save that fails inside leaves no submission row: the same number can be used again once the lines are fixed
  const R3 = rid();
  const b0 = await snap(db);
  const bad = await create(db, { rid: R3, lines: [L('office_rent', 7000, 0), L('money_from_ktc', 0, 6000)], desc: 'Fixed after a refusal' });
  check('a save that fails inside (unbalanced) is refused, and leaves NO submission row and no entry', !bad.ok && /does not balance/.test(bad.error) && !(await subOf(db, R3)) && (await snap(db)).h === b0.h, bad);
  const look = await submission(db, R3, WRITER);
  check('… "was it saved?" for that number answers found: false', look.ok && look.r.found === false, look);
  const fixed = await create(db, { rid: R3, lines: [L('office_rent', 7000, 0), L('money_from_ktc', 0, 7000)], desc: 'Fixed after a refusal' });
  check('… the same number with the lines fixed then saves (made, not replayed) and is recorded', fixed.ok && fixed.r.replayed === false && (await subOf(db, R3)).entry_id === fixed.r.id && (await countDesc(db, 'Fixed after a refusal')) === 1, fixed);
  const R3b = rid();
  const badCat = await create(db, { rid: R3b, lines: [L('rtm_only', 700, 0), L('money_from_ktc', 0, 700)], desc: 'Wrong company category' });
  check('a save refused for another company\'s category also leaves no submission row', !badCat.ok && !(await subOf(db, R3b)), badCat);
  const Ru = rid();
  const badCo = await create(db, { rid: Ru, company: EGYPT_ID, lines: ok2Lines(), desc: 'Unknown company submission' });
  check('a save for an unknown company leaves no submission row', !badCo.ok && !(await subOf(db, Ru)), badCo);

  // RTM: the same rule
  const RR = rid();
  const rr1 = await create(db, { rid: RR, company: 'rtm', lines: [L('rtm_rent', 1200, 0), L('rtm_only', 0, 1200)], desc: 'RTM submission replay' });
  const rr2 = await create(db, { rid: RR, company: 'rtm', lines: [L('rtm_rent', 1200, 0), L('rtm_only', 0, 1200)], desc: 'RTM submission replay' });
  check('RTM: a retry with the same number replays the same entry; one RTM entry, submission company "rtm"',
    rr1.ok && rr2.ok && rr1.r.replayed === false && rr2.r.replayed === true && rr2.r.id === rr1.r.id && (await countDesc(db, 'RTM submission replay')) === 1 && (await subOf(db, RR)).company === 'rtm', { rr1, rr2 });

  // after the entry is approved, a late retry of the same submission still makes nothing new
  const d = await decide(db, { id: E1, approve: true });
  const late = await create(db, { rid: R1, lines: P1L, desc: DESC1, date: '2026-11-20' });
  check('a late retry after the entry was approved returns the same (approved) entry, replayed — no new entry', d.ok && late.ok && late.r.replayed === true && late.r.id === E1 && (await countDesc(db, DESC1)) === 2 && (await rowOf(db, E1)).status === 'approved', { d, late });
}
function ok2Lines() { return [L('office_rent', 10000, 0), L('money_from_ktc', 0, 10000)]; }

// ══ 2c. KTC: the portal's write goes to the KTC ledger's own journal entries ══
let RK, K1;
{
  const KL = [K('acct-cash', 5000, 0), K('acct-fees', 0, 5000)];
  RK = rid();
  let b0 = await snap(db);
  const miss = await create(db, { rid: RK, company: 'ktc', lines: KL, desc: 'KTC journal through the portal' });
  check('KTC with the ledger\'s journal function missing: refused PJ_KTC_LEDGER_MISSING, no submission row, nothing saved',
    !miss.ok && /PJ_KTC_LEDGER_MISSING/.test(miss.error) && !(await subOf(db, RK)) && (await snap(db)).h === b0.h, miss);
  const st = await db.run(KTC_STUB_TABLE + ktcStub("jsonb_build_object('ok', true, 'id', rid, 'total', d / 100.0)"));
  if (st.error) { console.log('  (KTC stand-in failed: ' + st.error + ')'); }
  const stubN = async () => (await one(db, 'select count(*)::int c from clickbooks_us.stub_mj_requests')).c;
  b0 = await snap(db);
  const k1 = await create(db, { rid: RK, company: 'ktc', lines: KL, desc: 'KTC journal through the portal' });
  K1 = k1.ok ? k1.r.id : null;
  const kr = K1 ? await one(db, 'select description, actor, actor_name, reverses, lines from clickbooks_us.stub_mj_requests where id = $1', [K1]) : null;
  check('with the ledger present, the SAME number now saves: the KTC ledger function made the entry (made, not replayed)', k1.ok && k1.r.ok === true && k1.r.replayed === false && isUuid(K1), k1);
  check('… the ledger got the date, description, KTC lines (account_id), the writer and name, and no "reverses"',
    !!kr && kr.description === 'KTC journal through the portal' && kr.actor === WRITER && kr.actor_name === 'Test Writer' && kr.reverses === null && kr.lines.length === 2 && kr.lines[0].account_id === 'acct-cash', kr);
  const after = await snap(db);
  check('… nothing was written to the Nextrade / RTM entries; one submission (company "ktc") points at the KTC entry',
    after.n === b0.n && after.subs === b0.subs + 1 && (await subOf(db, RK)).company === 'ktc' && (await subOf(db, RK)).entry_id === K1, { b0, after });
  const k2 = await create(db, { rid: RK, company: 'ktc', lines: KL, desc: 'KTC journal through the portal' });
  check('KTC retry with the same number: replayed, the same id, still ONE ledger entry', k2.ok && k2.r.replayed === true && k2.r.id === K1 && (await stubN()) === 1, k2);
  b0 = await snap(db);
  const k3 = await create(db, { rid: RK, company: 'nextrade', lines: KL, desc: 'KTC journal through the portal' });
  check('the KTC number sent again as Nextrade — refused PJ_SAME_ID_DIFFERENT, nothing saved', !k3.ok && /PJ_SAME_ID_DIFFERENT/.test(k3.error) && (await snap(db)).h === b0.h && (await stubN()) === 1, k3);
  const RK2 = rid();
  const k4 = await create(db, { rid: RK2, company: 'ktc', lines: [K('acct-cash', 5000, 0), K('acct-fees', 0, 4000)], desc: 'KTC unbalanced entry' });
  check('a KTC save the ledger refuses (unbalanced) leaves no submission row and no ledger entry', !k4.ok && /does not balance/.test(k4.error) && !(await subOf(db, RK2)) && (await stubN()) === 1, k4);
  // a ledger that answers without an id: refused, and the ledger's own row is undone with it
  await db.run(ktcStub("jsonb_build_object('ok', true)"));
  const RK3 = rid();
  b0 = await snap(db);
  const k5 = await create(db, { rid: RK3, company: 'ktc', lines: KL, desc: 'KTC answer without an id' });
  check('a ledger answer without an id — refused PJ_NO_ENTRY; no submission, and the ledger row is undone too', !k5.ok && /PJ_NO_ENTRY/.test(k5.error) && !(await subOf(db, RK3)) && (await stubN()) === 1 && (await snap(db)).h === b0.h, k5);
  await db.run(ktcStub("jsonb_build_object('ok', true, 'id', rid, 'total', d / 100.0)"));
}

// ══ 2d. "was submission N saved?" ══
{
  const own = await submission(db, R1, WRITER);
  check('"was it saved?" for the writer\'s own number: found, company "nextrade", the entry id, when', own.ok && own.r.found === true && own.r.company === 'nextrade' && own.r.entry_id === E1 && !!own.r.saved_at, own);
  const ktc = await submission(db, RK, WRITER);
  check('… for the KTC number: found, company "ktc", the KTC entry id', ktc.ok && ktc.r.found === true && ktc.r.company === 'ktc' && ktc.r.entry_id === K1, ktc);
  const other = await submission(db, R1, OTHER);
  check('… asked by another person: found false (only the writer\'s own submission is answered)', other.ok && other.r.found === false && Object.keys(other.r).length === 1, other);
  const unknown = await submission(db, rid(), WRITER);
  check('… an unknown number: found false', unknown.ok && unknown.r.found === false, unknown);
  const noActor = await submission(db, R1, null);
  check('… with no actor: found false', noActor.ok && noActor.r.found === false, noActor);
}

// ══ 2e. two saves of the same submission at the same moment (two connections; real Postgres only) ══
if (db.extra) {
  const c1 = await db.extra(); const c2 = await db.extra();
  const CL = [L('office_rent', 3300, 0), L('money_from_ktc', 0, 3300)];
  const pcall = (c, requestId, desc) => c.query('select public.hub_portal_journal_create(p_company => $1, p_request_id => $2, p_date => $3, p_description => $4, p_lines => $5, p_actor => $6, p_actor_name => $7) as r',
    ['nextrade', requestId, '2026-11-18', desc, JSON.stringify(CL), WRITER, 'Test Writer']);
  const inTx = async (c, fn) => { await c.query('begin'); await c.query('set local role service_role'); try { const r = await fn(); await c.query('commit'); return { ok: true, r }; } catch (e) { await c.query('rollback'); return { ok: false, error: String(e.message || e) }; } };
  // A: the first save is still running (its transaction open) when the retry arrives → the retry waits, then gets the same entry
  {
    const RA = rid(); const DA = 'Concurrent save A';
    await c1.query('begin'); await c1.query('set local role service_role');
    const firstA = (await pcall(c1, RA, DA)).rows[0].r;
    let done = false;
    const secondA = inTx(c2, async () => (await pcall(c2, RA, DA)).rows[0].r).finally(() => { done = true; });
    await sleep(700);
    const waited = done === false;
    await c1.query('commit');
    const sA = await secondA;
    check('real Postgres: the retry arrives while the first save is still open — it waits, then answers replayed with the SAME id',
      waited && firstA.replayed === false && sA.ok && sA.r.replayed === true && sA.r.id === firstA.id, { waited, firstA, sA });
    check('… exactly one entry and one submission for it', (await countDesc(db, DA)) === 1 && (await subOf(db, RA)).entry_id === firstA.id);
  }
  // B: the first save fails (rolled back) while the retry waits → the retry makes the entry itself
  {
    const RB = rid(); const DB = 'Concurrent save B';
    await c1.query('begin'); await c1.query('set local role service_role');
    const firstB = (await pcall(c1, RB, DB)).rows[0].r;
    let done = false;
    const secondB = inTx(c2, async () => (await pcall(c2, RB, DB)).rows[0].r).finally(() => { done = true; });
    await sleep(700);
    const waited = done === false;
    await c1.query('rollback');
    const sB = await secondB;
    check('real Postgres: the first save is rolled back while the retry waits — the retry makes the entry (one entry, its own id)',
      waited && sB.ok && sB.r.replayed === false && sB.r.id !== firstB.id && (await countDesc(db, DB)) === 1 && (await subOf(db, RB)).entry_id === sB.r.id, { waited, firstB, sB });
  }
  // C: two saves fired at the same moment
  {
    const RC = rid(); const DC = 'Concurrent save C';
    const [x, y] = await Promise.all([inTx(c1, async () => (await pcall(c1, RC, DC)).rows[0].r), inTx(c2, async () => (await pcall(c2, RC, DC)).rows[0].r)]);
    check('real Postgres: two saves of one submission at the same moment — one made, the other replayed, the same id, one entry',
      x.ok && y.ok && [x.r.replayed, y.r.replayed].sort().join() === 'false,true' && x.r.id === y.r.id && (await countDesc(db, DC)) === 1, { x, y });
  }
  await c1.close(); await c2.close();
} else {
  console.log('  (PGlite has one connection: the three two-connection checks run only on the real Postgres server)');
}

// ══ 3. approve / reject: always a second person ══
let P1, P2, P3, P4;
{
  const mk = async (o) => { const r = await create(db, o); return r.ok ? r.r.id : null; };
  P1 = await mk({ lines: [L('office_rent', 20000, 0, 'Jan'), L('money_from_ktc', 0, 20000)], desc: 'Entry P1 for approval' });
  P2 = await mk({ lines: [L('office_rent', 30000, 0), L('money_from_ktc', 0, 30000)], desc: 'Entry P2 for rejection' });
  P3 = await mk({ company: 'rtm', lines: [L('rtm_rent', 4000, 0), L('rtm_only', 0, 4000)], desc: 'RTM entry P3' });
  P4 = await mk({ lines: [L('other_expense', 7000, 0, 'Bank fee'), L('money_from_ktc', 0, 7000)], desc: 'Entry P4 bank fee' });
  check('(setup) four more entries written by the same writer', [P1, P2, P3, P4].every(isUuid));

  async function refusedDecide(lbl, o, re, id) {
    const before = await snap(db);
    const x = await decide(db, o);
    const after = await snap(db);
    const row = await rowOf(db, id || o.id);
    check(lbl + ' — refused, nothing changed', !x.ok && re.test(x.error) && before.h === after.h && (!row || row.status === (o.expectStatus || row.status)), x);
  }
  await refusedDecide('the writer approves their own entry', { id: P1, approve: true, actor: WRITER, name: 'Test Writer', expectStatus: 'pending' }, /A second person has to approve or reject it/);
  await refusedDecide('the writer rejects their own entry (with a note)', { id: P1, approve: false, note: 'I made a mistake here', actor: WRITER, name: 'Test Writer', expectStatus: 'pending' }, /A second person has to approve or reject it/);
  // the table itself refuses it too, even for the superuser writing the row directly (the guard trigger lets a pending row be decided)
  const s0 = await snap(db);
  const e1 = await tryAs(db, null, "update public.company_journal_requests set status = 'approved', decided_by = created_by, decided_by_name = 'Test Writer', decided_at = now() where id = $1", [P1]);
  const e2 = await tryAs(db, null, "update public.company_journal_requests set status = 'rejected', decided_by = created_by, decided_at = now(), decide_note = 'own reject' where id = $1", [P1]);
  const e3 = await tryAs(db, null, "update public.company_journal_requests set status = 'approved', decided_at = now() where id = $1", [P1]);
  const e4 = await tryAs(db, 'service_role', "update public.company_journal_requests set status = 'approved', decided_by = created_by, decided_at = now() where id = $1", [P1]);
  check('the table CHECK refuses a direct UPDATE (as superuser) that approves with decided_by = the writer', /violates check constraint/.test(e1 || ''), e1);
  check('the table CHECK refuses a direct UPDATE (as superuser) that rejects with decided_by = the writer', /violates check constraint/.test(e2 || ''), e2);
  check('the table CHECK refuses a direct UPDATE that approves with no decider at all', /violates check constraint/.test(e3 || ''), e3);
  check('the app key (service role) cannot write the row directly at all (no UPDATE right)', /permission denied/.test(e4 || ''), e4);
  check('… none of those direct updates changed anything', (await snap(db)).h === s0.h);

  await refusedDecide('reject with no note', { id: P1, approve: false, note: '', expectStatus: 'pending' }, /Say why it is rejected \(at least 5 characters\)/);
  await refusedDecide('reject with a note under 5 characters ("  abc  ")', { id: P1, approve: false, note: '  abc  ', expectStatus: 'pending' }, /Say why it is rejected/);
  await refusedDecide('reject with a null note', { id: P1, approve: false, note: null, expectStatus: 'pending' }, /Say why it is rejected/);
  await refusedDecide('deciding a Nextrade entry while passing RTM (company fence)', { id: P1, company: RTM, approve: true, expectStatus: 'pending' }, /That journal entry was not found/);
  await refusedDecide('deciding an RTM entry while passing Nextrade (company fence)', { id: P3, company: NT, approve: true, expectStatus: 'pending' }, /That journal entry was not found/);
  await refusedDecide('deciding with an unknown company (KTC)', { id: P1, company: KTC_ID, approve: true, expectStatus: 'pending' }, /That journal entry was not found/);
  await refusedDecide('deciding an id that does not exist', { id: '00000000-0000-4000-8000-000000000000', approve: true }, /That journal entry was not found/, P1);
  await refusedDecide('deciding with no verified actor', { id: P1, approve: true, actor: null, expectStatus: 'pending' }, /CJ_VERIFIED_ACTOR_REQUIRED/);

  let r = await decide(db, { id: P1, approve: true, note: '' });
  const p1 = await rowOf(db, P1);
  check('a different person approves → answer ok "approved"', r.ok && r.r.ok === true && r.r.status === 'approved', r);
  check('… row: approved, decided_by = the approver, decided_by_name, decided_at set, no note (empty note = none); lines and total untouched',
    p1.status === 'approved' && p1.decided_by === APPROVER && p1.decided_by_name === 'Test Approver' && p1.decided_at !== null && p1.decide_note === null && p1.total_cents === '20000' && p1.created_by === WRITER, p1);
  await refusedDecide('approving it a second time (another person)', { id: P1, approve: true, actor: OTHER, name: 'Other Person', expectStatus: 'approved' }, /This entry was already approved/);
  await refusedDecide('rejecting it after it was approved', { id: P1, approve: false, note: 'Too late to reject', actor: OTHER, name: 'Other Person', expectStatus: 'approved' }, /This entry was already approved/);

  r = await decide(db, { id: P2, approve: false, note: '  Wrong month, write it again  ' });
  const p2 = await rowOf(db, P2);
  check('a different person rejects with a reason → "rejected", decided_by / name / time set, the reason trimmed',
    r.ok && r.r.status === 'rejected' && p2.status === 'rejected' && p2.decided_by === APPROVER && p2.decided_by_name === 'Test Approver' && p2.decided_at !== null && p2.decide_note === 'Wrong month, write it again', { r, p2 });
  await refusedDecide('approving a rejected entry', { id: P2, approve: true, actor: OTHER, expectStatus: 'rejected' }, /This entry was already rejected/);

  r = await decide(db, { id: P3, company: RTM, approve: true, note: 'Checked against the lease' });
  const p3 = await rowOf(db, P3);
  check('an RTM entry is approved when RTM is passed; an approval note is kept', r.ok && p3.status === 'approved' && p3.decide_note === 'Checked against the lease' && p3.decided_by === APPROVER, { r, p3 });

  await db.query("update public.company_categories set active = false where company_id = 'NEXTRADE_BOOKS' and key = 'other_expense'");
  await refusedDecide('approving an entry whose category was switched off since it was written', { id: P4, approve: true, expectStatus: 'pending' }, /Line 1: pick one of the company's categories that is in use/);
  await db.query("update public.company_categories set active = true where company_id = 'NEXTRADE_BOOKS' and key = 'other_expense'");
}

// ══ 4. cancel: only the writer, only while waiting ══
let P5;
{
  const r0 = await create(db, { lines: [L('office_rent', 1500, 0), L('money_from_ktc', 0, 1500)], desc: 'Entry P5 to cancel' });
  P5 = r0.ok ? r0.r.id : null;
  async function refusedCancel(lbl, o, re, expectStatus) {
    const before = await snap(db);
    const x = await cancel(db, o);
    const after = await snap(db);
    const row = await rowOf(db, o.id);
    check(lbl + ' — refused, nothing changed', !x.ok && re.test(x.error) && before.h === after.h && (!expectStatus || row.status === expectStatus), x);
  }
  await refusedCancel('another person cancels the writer\'s entry', { id: P5, actor: OTHER }, /Only the person who wrote it can cancel it/, 'pending');
  await refusedCancel('the approver cancels it', { id: P5, actor: APPROVER }, /Only the person who wrote it can cancel it/, 'pending');
  await refusedCancel('the writer cancels it passing the other company', { id: P5, company: RTM }, /That journal entry was not found/, 'pending');
  await refusedCancel('cancel with no verified actor', { id: P5, actor: null }, /CJ_VERIFIED_ACTOR_REQUIRED/, 'pending');
  await refusedCancel('the writer cancels an APPROVED entry', { id: P1 }, /This entry was already approved/, 'approved');
  await refusedCancel('the writer cancels a REJECTED entry', { id: P2 }, /This entry was already rejected/, 'rejected');
  const r = await cancel(db, { id: P5 });
  const p5 = await rowOf(db, P5);
  check('the writer cancels their waiting entry → "cancelled" (time set, no decider)', r.ok && r.r.status === 'cancelled' && p5.status === 'cancelled' && p5.decided_at !== null && p5.decided_by === null, { r, p5 });
  await refusedCancel('cancelling it again', { id: P5 }, /This entry was already cancelled/, 'cancelled');
  const before = await snap(db);
  const d = await decide(db, { id: P5, approve: true });
  check('approving a cancelled entry — refused, nothing changed', !d.ok && /This entry was already cancelled/.test(d.error) && (await snap(db)).h === before.h, d);
}

// ══ 5. the entry guard: never deleted, never edited, frozen once decided ══
{
  const before = await snap(db);
  const t = async (lbl, role, q, id, re) => { const e = await tryAs(db, role, q, id === undefined ? [] : [id]); check(lbl, re.test(e || ''), e); };
  await t('DELETE of a waiting entry (superuser) is refused', null, 'delete from public.company_journal_requests where id = $1', P4, /CJ_APPEND_ONLY/);
  await t('DELETE of an approved entry (superuser) is refused', null, 'delete from public.company_journal_requests where id = $1', P1, /CJ_APPEND_ONLY/);
  await t('TRUNCATE of the entries (superuser) is refused', null, 'truncate public.company_journal_requests', undefined, /CJ_APPEND_ONLY/);
  await t('DELETE by the app key (service role) is refused (no DELETE right)', 'service_role', 'delete from public.company_journal_requests where id is not null or id = $1', P1, /permission denied/);
  await t('TRUNCATE by the app key (service role) is refused', 'service_role', 'truncate public.company_journal_requests', undefined, /permission denied|CJ_APPEND_ONLY/);
  await t('changing the lines of a waiting entry is refused', null, "update public.company_journal_requests set lines = '[]'::jsonb where id = $1", P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('changing the total of a waiting entry is refused', null, 'update public.company_journal_requests set total_cents = total_cents + 1 where id = $1', P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('moving a waiting entry to the other company is refused', null, "update public.company_journal_requests set company_id = 'RTM_BOOKS' where id = $1", P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('changing who wrote a waiting entry (created_by) is refused', null, "update public.company_journal_requests set created_by = '" + OTHER + "' where id = $1", P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('changing the date of a waiting entry is refused', null, 'update public.company_journal_requests set entry_date = entry_date - 1 where id = $1', P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('changing the description of a waiting entry is refused', null, "update public.company_journal_requests set description = 'Changed text here' where id = $1", P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('renumbering a waiting entry (seq = DEFAULT) is refused', null, 'update public.company_journal_requests set seq = default where id = $1', P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('changing when a waiting entry was written (created_at) is refused', null, "update public.company_journal_requests set created_at = created_at - interval '1 day' where id = $1", P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('changing the writer\'s name on a waiting entry is refused', null, "update public.company_journal_requests set created_by_name = 'Someone Else' where id = $1", P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('blanking the writer\'s name on a waiting entry is refused', null, 'update public.company_journal_requests set created_by_name = null where id = $1', P4, /CJ_IMMUTABLE: a journal entry cannot be edited/);
  await t('the app key (service role) changing the lines directly is refused (no UPDATE right)', 'service_role', "update public.company_journal_requests set lines = '[]'::jsonb where id = $1", P4, /permission denied/);
  await t('an approved entry: changing only its note is refused', null, "update public.company_journal_requests set decide_note = 'changed later' where id = $1", P1, /CJ_IMMUTABLE: this journal entry was already approved/);
  await t('an approved entry: putting it back to waiting is refused', null, "update public.company_journal_requests set status = 'pending', decided_by = null, decided_at = null where id = $1", P1, /CJ_IMMUTABLE: this journal entry was already approved/);
  await t('a rejected entry: turning it into approved is refused', null, "update public.company_journal_requests set status = 'approved', decided_by = '" + OTHER + "' where id = $1", P2, /CJ_IMMUTABLE: this journal entry was already rejected/);
  await t('a cancelled entry: reopening it is refused', null, "update public.company_journal_requests set status = 'pending' where id = $1", P5, /CJ_IMMUTABLE: this journal entry was already cancelled/);
  const after = await snap(db);
  check('… after all of those: every entry and submission exactly as before, none missing', after.h === before.h && after.n === before.n, { before, after });
}

// ══ 5b. the submission guard: kept for good; only the entry number is written, once ══
{
  const t = async (lbl, q, p, re) => { const e = await tryAs(db, null, q, p); check(lbl, re.test(e || ''), e); };
  const before = await snap(db);
  await t('DELETE of a submission (superuser) is refused', 'delete from public.portal_journal_submissions where request_id = $1', [R1], /PJ_APPEND_ONLY/);
  await t('TRUNCATE of the submissions (superuser) is refused', 'truncate public.portal_journal_submissions', [], /PJ_APPEND_ONLY/);
  await t('changing the entry number of a finished submission is refused', 'update public.portal_journal_submissions set entry_id = $2 where request_id = $1', [R1, P1], /PJ_IMMUTABLE/);
  await t('blanking the entry number of a finished submission is refused', 'update public.portal_journal_submissions set entry_id = null where request_id = $1', [R1], /PJ_IMMUTABLE/);
  await t('changing a submission\'s company is refused', "update public.portal_journal_submissions set company = 'rtm' where request_id = $1", [R1], /PJ_IMMUTABLE/);
  await t('changing a submission\'s person is refused', 'update public.portal_journal_submissions set actor = $2 where request_id = $1', [R1, OTHER], /PJ_IMMUTABLE/);
  await t('changing a submission\'s fingerprint is refused', "update public.portal_journal_submissions set payload_hash = 'x' where request_id = $1", [R1], /PJ_IMMUTABLE/);
  await t('changing when a submission was made is refused', "update public.portal_journal_submissions set created_at = created_at - interval '1 day' where request_id = $1", [R1], /PJ_IMMUTABLE/);
  await t('changing a submission\'s number is refused', 'update public.portal_journal_submissions set request_id = gen_random_uuid() where request_id = $1', [R1], /PJ_IMMUTABLE/);
  check('… none of those changed anything', (await snap(db)).h === before.h);
  for (const role of ['service_role', 'anon', 'authenticated']) {
    const ins = await tryAs(db, role, "insert into public.portal_journal_submissions (request_id, company, actor, payload_hash) values (gen_random_uuid(), 'nextrade', $1, 'x')", [WRITER]);
    const upd = await tryAs(db, role, "update public.portal_journal_submissions set entry_id = $2 where request_id = $1", [R1, P1]);
    const del = await tryAs(db, role, 'delete from public.portal_journal_submissions where request_id = $1', [R1]);
    const tru = await tryAs(db, role, 'truncate public.portal_journal_submissions');
    check('"' + role + '" cannot insert, update, delete or truncate submissions (permission denied)', [ins, upd, del, tru].every((e) => /permission denied/.test(e || '')), { ins, upd, del, tru });
  }
  // a submission whose first save never finished (an entry number never written — made by hand here): a retry is refused, not doubled
  const XS = rid();
  await db.query("insert into public.portal_journal_submissions (request_id, company, actor, payload_hash) values ($1, 'nextrade', $2, $3)", [XS, WRITER, H1]);
  const b0 = await snap(db);
  const nf = await create(db, { rid: XS, lines: [L('office_rent', 45000, 0, 'Q4 accrual'), L('money_from_ktc', 0, 45000)], desc: 'Idempotency test entry one', date: '2026-11-20' });
  check('a submission with no entry number yet: the retry is refused PJ_NOT_FINISHED, nothing saved', !nf.ok && /PJ_NOT_FINISHED/.test(nf.error) && (await snap(db)).h === b0.h, nf);
  const look = await submission(db, XS, WRITER);
  check('… and "was it saved?" answers found: false for it', look.ok && look.r.found === false, look);
  const setOnce = await tryAs(db, null, 'update public.portal_journal_submissions set entry_id = $2 where request_id = $1', [XS, E1]);
  const setTwice = await tryAs(db, null, 'update public.portal_journal_submissions set entry_id = $2 where request_id = $1', [XS, P1]);
  check('the entry number can be written ONCE (empty → a value) and never again', setOnce === null && /PJ_IMMUTABLE/.test(setTwice || '') && (await subOf(db, XS)).entry_id === E1, { setOnce, setTwice });
  const XS2 = rid();
  await db.query("insert into public.portal_journal_submissions (request_id, company, actor, payload_hash) values ($1, 'nextrade', $2, 'y')", [XS2, WRITER]);
  // the one change allowed (empty entry number → a value) may not carry any other change with it
  const s2before = await subOf(db, XS2);
  for (const [col, setSql, p3] of [['company', "company = 'rtm'", null], ['person', 'actor = $3', OTHER], ['fingerprint', "payload_hash = 'z'", null],
    ['time made', "created_at = created_at - interval '1 day'", null], ['number', 'request_id = gen_random_uuid()', null]]) {
    const e = await tryAs(db, null, 'update public.portal_journal_submissions set entry_id = $2, ' + setSql + ' where request_id = $1', p3 ? [XS2, E1, p3] : [XS2, E1]);
    check('writing the entry number while also changing the ' + col + ' is refused', /PJ_IMMUTABLE/.test(e || ''), e);
  }
  const s2after = await subOf(db, XS2);
  check('… that unfinished submission is exactly as it was (no entry number, same company, person, fingerprint, time)', !!s2after && s2after.entry_id === null && JSON.stringify(s2after) === JSON.stringify(s2before), s2after);
}

// ══ 6. the list ══
let PAY;
{
  const rp = await create(db, { lines: [L('payroll', 300000, 0, 'November wages'), L('money_from_ktc', 0, 300000)], desc: 'November payroll accrual' });
  PAY = rp.ok ? rp.r.id : null;
  const l = await list(db, NT);
  const got = l.ok && Array.isArray(l.r) ? l.r : [];
  const want = await all(db, "select r.id, r.status, r.seq::text as seq from public.company_journal_requests r where r.company_id = 'NEXTRADE_BOOKS' order by (r.status = 'pending') desc, r.seq desc");
  const nPend = want.filter((x) => x.status === 'pending').length;
  check('(setup) Nextrade has waiting AND decided entries to order (' + nPend + ' waiting, ' + (want.length - nPend) + ' decided)', nPend >= 3 && want.length - nPend >= 3);
  const firstDecided = got.findIndex((e) => e.status !== 'pending');
  check('Nextrade list: waiting entries first (newest first), then the rest newest first — every Nextrade row, in that order',
    got.length === want.length && got.every((e, i) => e.id === want[i].id) && got[0].id === PAY && firstDecided === nPend && got.slice(firstDecided).every((e) => e.status !== 'pending'),
    { got: got.map((e) => e.status + ' ' + e.label), want: want.map((x) => x.status + ' ' + x.seq) });
  check('Nextrade list: only Nextrade rows (no RTM entry, every row says NEXTRADE_BOOKS)', got.every((e) => e.company_id === NT) && !got.some((e) => e.id === Bid || e.id === P3));
  check('Nextrade list: every label is NT-JE-#### matching its number', got.every((e, i) => e.label === label(NT, want[i].seq)), got.map((e) => e.label));
  const ePay = got.find((e) => e.id === PAY);
  check('lines carry the category label and is_payroll: payroll line = "Payroll (Warehouse staff)", payroll true; the other line false',
    !!ePay && ePay.lines.length === 2 && ePay.lines[0].category_key === 'payroll' && ePay.lines[0].name === 'Payroll (Warehouse staff)' && ePay.lines[0].is_payroll === true
    && ePay.lines[1].name === 'Money from KTC (transfer in)' && ePay.lines[1].is_payroll === false, ePay && ePay.lines);
  check('lines carry amounts in dollars and the memo (3,000.00 debit, "November wages"; 3,000.00 credit, no memo); entry total 3,000',
    !!ePay && Number(ePay.lines[0].debit) === 3000 && Number(ePay.lines[0].credit) === 0 && ePay.lines[0].memo === 'November wages' && Number(ePay.lines[1].credit) === 3000 && ePay.lines[1].memo === null && Number(ePay.total) === 3000, ePay);
  const eP4 = got.find((e) => e.id === P4);
  const lr = await list(db, RTM);
  const gotR = lr.ok && Array.isArray(lr.r) ? lr.r : [];
  const eB = gotR.find((e) => e.id === Bid);
  check('the same key in both companies shows each company\'s own label ("Other expense" for Nextrade, "RTM other expense" for RTM)',
    !!eP4 && eP4.lines[0].name === 'Other expense' && !!eB && eB.lines[1].name === 'RTM other expense', { nt: eP4 && eP4.lines, rtm: eB && eB.lines });
  const eP1 = got.find((e) => e.id === P1);
  const eP2 = got.find((e) => e.id === P2);
  check('each entry carries what the portal reads: id, company, label, date, description, total, status, writer id + name, written at, decider name + time, note',
    !!eP1 && ['id', 'company_id', 'label', 'date', 'description', 'total', 'status', 'created_by', 'created_by_name', 'created_at', 'decided_by_name', 'decided_at', 'decide_note', 'lines'].every((k) => k in eP1)
    && eP1.status === 'approved' && eP1.created_by === WRITER && eP1.created_by_name === 'Test Writer' && eP1.decided_by_name === 'Test Approver' && eP1.date === '2026-11-15'
    && !!eP2 && eP2.decide_note === 'Wrong month, write it again', eP1);
  const wantR = await all(db, "select id, status from public.company_journal_requests where company_id = 'RTM_BOOKS' order by (status = 'pending') desc, seq desc");
  check('RTM list: only RTM rows, waiting first then the rest (the older waiting entry before the newer approved one), RTM-JE- labels',
    gotR.length === wantR.length && gotR.every((e, i) => e.id === wantR[i].id && e.company_id === RTM && /^RTM-JE-\d{4}$/.test(e.label)) && gotR.findIndex((e) => e.id === Bid) < gotR.findIndex((e) => e.id === P3),
    gotR.map((e) => [e.status, e.label]));
  for (const [nm, cid] of [['KTC', KTC_ID], ['an Egypt id', EGYPT_ID], ['the portal key "nextrade"', 'nextrade']]) {
    const x = await list(db, cid);
    check('the list for ' + nm + ' is empty (no other company\'s rows)', x.ok && Array.isArray(x.r) && x.r.length === 0, x);
  }
  // numbers above 9,999 keep every digit
  await db.query('alter table public.company_journal_requests alter column seq restart with 12345');
  const bigN = await create(db, { lines: [L('office_rent', 100, 0), L('money_from_ktc', 0, 100)], desc: 'Label width probe Nextrade' });
  const bigR = await create(db, { company: 'rtm', lines: [L('rtm_rent', 100, 0), L('rtm_only', 0, 100)], desc: 'Label width probe RTM' });
  const ln2 = await list(db, NT); const lr2 = await list(db, RTM);
  const eN = bigN.ok && ln2.ok ? ln2.r.find((e) => e.id === bigN.r.id) : null;
  const eR = bigR.ok && lr2.ok ? lr2.r.find((e) => e.id === bigR.r.id) : null;
  check('labels above 9,999 keep every digit: NT-JE-12345 and RTM-JE-12346 (smaller numbers stay 4 digits, e.g. ' + (got[got.length - 1] ? got[got.length - 1].label : '?') + ')',
    !!eN && eN.label === 'NT-JE-12345' && !!eR && eR.label === 'RTM-JE-12346' && /^NT-JE-\d{4}$/.test(got[got.length - 1].label), { eN: eN && eN.label, eR: eR && eR.label });
}

// ══ 7. who closed / reopened each KTC month ══
{
  let h = await rpc(db, 'hub_portal_close_history', {});
  const kinds0 = h.ok && Array.isArray(h.r) ? h.r.length : -1;
  check('month-end history with no close / reopen events = an empty list (the KTC stand-in\'s writes add none)', h.ok && kinds0 === 0, h);
  await db.query(`insert into clickbooks_us.workflow_events (kind, object_id, actor_id, details, created_at) values
    ('period_closed',   null, '${APPROVER}', '{"through":"2026-09-30","was":null,"bank_accounts":3}', '2026-10-05T10:00:00Z'),
    ('manual_journal_requested', gen_random_uuid(), '${WRITER}', '{"total":12.5}', '2026-10-06T10:00:00Z'),
    ('period_reopened', null, '${OTHER}', '{"to":"2026-08-31","was":"2026-09-30","reason":"Late bill found"}', '2026-10-20T10:00:00Z'),
    ('shadow_sync_completed', null, '${APPROVER}', '{}', '2026-11-01T10:00:00Z'),
    ('period_closed',   null, '${GHOST}', '{"through":"2026-10-31","was":"2026-08-31"}', '2026-11-03T09:00:00Z')`);
  h = await rpc(db, 'hub_portal_close_history', {});
  const ev = h.ok && Array.isArray(h.r) ? h.r : [];
  check('only "period closed" / "period reopened" events are returned (other ledger events left out)', ev.length === 3 && ev.every((e) => e.kind === 'period_closed' || e.kind === 'period_reopened'), ev);
  check('newest first: the November close, then the October reopen, then the October close', ev.length === 3 && Date.parse(ev[0].at) === Date.parse('2026-11-03T09:00:00Z') && ev[1].kind === 'period_reopened' && Date.parse(ev[2].at) === Date.parse('2026-10-05T10:00:00Z'), ev.map((e) => [e.kind, e.at]));
  check('each event carries the actor\'s name from public.users ("Test Approver", "Other Person"); an actor not in users has no name (the server says "Someone")',
    ev.length === 3 && ev[2].actor_id === APPROVER && ev[2].actor_name === 'Test Approver' && ev[1].actor_id === OTHER && ev[1].actor_name === 'Other Person' && ev[0].actor_id === GHOST && ev[0].actor_name === null, ev);
  check('the close says "through"; the reopen says "to", "was" and the reason', ev.length === 3 && ev[2].through === '2026-09-30' && ev[0].through === '2026-10-31' && ev[0].was === '2026-08-31'
    && ev[1].to === '2026-08-31' && ev[1].was === '2026-09-30' && ev[1].reason === 'Late bill found' && ev[2].reason === null, ev);
}

// ══ 8. who may run / read it ══
{
  const has = async (role, sig) => (await one(db, "select has_function_privilege($1, $2, 'EXECUTE') as e", [role, sig])).e === true;
  for (const k of Object.keys(FN)) {
    // no ACL at all would mean the default: PUBLIC may run it — so a missing ACL counts as PUBLIC execute
    const pub = await one(db, "select exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.oid = to_regprocedure($1)::oid and a.grantee = 0 and a.privilege_type = 'EXECUTE') as e", [FN[k]]);
    check('browser roles cannot run ' + FN[k].replace('public.', '') + ' (anon no, authenticated no, PUBLIC no)', !(await has('anon', FN[k])) && !(await has('authenticated', FN[k])) && pub.e === false);
  }
  let svc = true;
  for (const k of APP_FNS) { svc = svc && await has('service_role', FN[k]); }
  check('the app (service role) can run the portal write, "was it saved?", decide, cancel, list and month-end history', svc);
  const innerSvc = await inner(db, { company: NT, lines: [L('office_rent', 100, 0), L('money_from_ktc', 0, 100)] }, 'service_role');
  check('the app (service role) can NOT run hub_company_journal_create on its own (no right; calling it is refused)', !(await has('service_role', FN.inner)) && !innerSvc.ok && /permission denied/.test(innerSvc.error), innerSvc);
  const tp = async (role, t, priv) => (await one(db, 'select has_table_privilege($1, $2, $3) as e', [role, 'public.' + t, priv])).e === true;
  const WRITE_PRIVS = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
  for (const t of TABLES) {
    let browser = false;
    for (const role of ['anon', 'authenticated']) { for (const priv of ['SELECT'].concat(WRITE_PRIVS)) { browser = browser || await tp(role, t, priv); } }
    check(t + ': browser roles have no right at all — even with Supabase\'s default grants', browser === false);
    let svcWrite = false;
    for (const priv of WRITE_PRIVS) { svcWrite = svcWrite || await tp('service_role', t, priv); }
    check(t + ': the app (service role) may read it (SELECT) and nothing else (no insert, update, delete, truncate, references, trigger)', (await tp('service_role', t, 'SELECT')) && svcWrite === false);
    check(t + ': row level security is on', (await one(db, 'select coalesce((select relrowsecurity from pg_class where oid = to_regclass($1)), false) as r', ['public.' + t])).r === true);
  }
  const svcRead = await tryAs(db, 'service_role', 'select * from public.company_journal_requests where id = $1', [P1]);
  const svcRead2 = await tryAs(db, 'service_role', 'select * from public.portal_journal_submissions where request_id = $1', [R1]);
  const svcIns = await tryAs(db, 'service_role', "insert into public.company_journal_requests (company_id, entry_date, description, lines, total_cents, created_by) values ('NEXTRADE_BOOKS', '2026-11-01', 'Direct insert attempt', '[]', 100, $1)", [WRITER]);
  check('the app (service role) reads both tables, and a direct insert of an entry is refused (permission denied)', svcRead === null && svcRead2 === null && /permission denied/.test(svcIns || ''), { svcRead, svcRead2, svcIns });
  for (const role of ['anon', 'authenticated']) {
    const x = await list(db, NT, role);
    const y = await create(db, { role, lines: [L('office_rent', 100, 0), L('money_from_ktc', 0, 100)] });
    const s = await submission(db, R1, WRITER, role);
    const z = await rpc(db, 'hub_portal_close_history', {}, role);
    const w = await tryAs(db, role, 'select * from public.company_journal_requests where id = $1', [P1]);
    const w2 = await tryAs(db, role, 'select * from public.portal_journal_submissions where request_id = $1', [R1]);
    check('the browser role "' + role + '" is refused when it tries: list, write, "was it saved?", month-end history, reading either table',
      [x, y, s, z].every((v) => !v.ok && /permission denied/.test(v.error)) && /permission denied/.test(w || '') && /permission denied/.test(w2 || ''), { x, y, s, z, w, w2 });
  }
  const defs = [];
  for (const k of DEFINER_FNS) { const d = await one(db, "select p.proname, p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') as cfg from pg_proc p where p.oid = to_regprocedure($1)::oid", [FN[k]]); if (d) { defs.push(d); } }
  check('the seven functions run as their owner with an empty search_path (no search-path hijack)', defs.length === 7 && defs.every((d) => d.prosecdef === true && /search_path=""/.test(d.cfg)), defs);
}

// ══ 9. ROLLBACK, then install again ══
{
  const before = await snap(db);
  let r = await db.run(BACK);
  check('the ROLLBACK runs without error and says how many entries and submissions it kept',
    !r.error && r.notices.some((n) => new RegExp('kept with ' + before.n + ' entries').test(n)) && r.notices.some((n) => new RegExp('portal_journal_submissions kept with ' + before.subs + ' submissions').test(n)), r);
  let gone = true;
  for (const k of Object.keys(FN)) { gone = gone && !(await fnExists(db, FN[k])); }
  check('… all eight functions are gone', gone);
  const after = await snap(db);
  check('… both tables and every row are still there, unchanged (' + before.n + ' entries, ' + before.subs + ' submissions)',
    (await tableExists(db, 'company_journal_requests')) && (await tableExists(db, 'portal_journal_submissions')) && after.h === before.h && after.n === before.n && after.subs === before.subs, { before, after });
  const trg = await one(db, "select count(*)::int c from pg_trigger where tgrelid in (to_regclass('public.company_journal_requests'), to_regclass('public.portal_journal_submissions')) and not tgisinternal");
  check('… the four guard triggers (and their two functions) stay', trg.c === 4 && (await fnExists(db, 'public.company_journal_guard()')) && (await fnExists(db, 'public.portal_journal_submission_guard()')), trg);
  const eDel = await tryAs(db, null, 'delete from public.company_journal_requests where id = $1', [P4]);
  const eUpd = await tryAs(db, null, "update public.company_journal_requests set lines = '[]'::jsonb where id = $1", [P4]);
  const eTru = await tryAs(db, null, 'truncate public.company_journal_requests');
  const sDel = await tryAs(db, null, 'delete from public.portal_journal_submissions where request_id = $1', [R1]);
  const sTru = await tryAs(db, null, 'truncate public.portal_journal_submissions');
  check('… and still refuse a delete, an edit and a truncate of the kept entries and submissions',
    /CJ_APPEND_ONLY/.test(eDel || '') && /CJ_IMMUTABLE/.test(eUpd || '') && /CJ_APPEND_ONLY/.test(eTru || '') && /PJ_APPEND_ONLY/.test(sDel || '') && /PJ_APPEND_ONLY/.test(sTru || ''), { eDel, eUpd, eTru, sDel, sTru });
  let locked = true;
  for (const t of TABLES) {
    for (const role of ['anon', 'authenticated']) { locked = locked && /permission denied/.test(await tryAs(db, role, 'select * from public.' + t + ' limit 1') || ''); }
    locked = locked && /permission denied/.test(await tryAs(db, 'service_role', 'delete from public.' + t) || '');
  }
  check('… the browser roles still cannot read either table, and the app still cannot write to them', locked);
  const miss = await list(db, NT);
  const missW = await create(db, { lines: [L('office_rent', 100, 0), L('money_from_ktc', 0, 100)] });
  check('… the portal then sees "not installed" (list and write fail with "does not exist", which the server\'s isMissingDb reads as not installed)',
    !miss.ok && /does not exist|could not find the function/i.test(miss.error) && !missW.ok && /does not exist/i.test(missW.error), { miss, missW });
  r = await db.run(BACK);
  check('the ROLLBACK runs a second time without error', !r.error, r);

  r = await db.run(MAIN);
  let back = true;
  for (const k of Object.keys(FN)) { back = back && await fnExists(db, FN[k]); }
  check('installing again after the ROLLBACK: no error, all eight functions back', !r.error && back, r);
  const again = await snap(db);
  check('… no entry or submission lost or changed', again.h === before.h && again.n === before.n && again.subs === before.subs);
  const l = await list(db, NT);
  const want = await all(db, "select r.id, r.seq::text as seq from public.company_journal_requests r where r.company_id = 'NEXTRADE_BOOKS' order by (r.status = 'pending') desc, r.seq desc");
  check('… the list shows the kept entries again with the same labels', l.ok && l.r.length === want.length && l.r.every((e, i) => e.id === want[i].id && e.label === label(NT, want[i].seq)), l.ok ? l.r.length : l);
  const replay = await create(db, { rid: R1, lines: [L('office_rent', 45000, 0, 'Q4 accrual'), L('money_from_ktc', 0, 45000)], desc: 'Idempotency test entry one', date: '2026-11-20' });
  check('… a submission made BEFORE the rollback still replays its entry after the re-install (no second entry)',
    replay.ok && replay.r.replayed === true && replay.r.id === E1 && (await countDesc(db, 'Idempotency test entry one')) === 2, replay);
  const maxSeq = Number((await one(db, 'select max(seq)::text m from public.company_journal_requests')).m);
  const n1 = await create(db, { lines: [L('office_rent', 900, 0), L('money_from_ktc', 0, 900)], desc: 'After reinstall entry' });
  const n1row = n1.ok ? await rowOf(db, n1.r.id) : null;
  check('… a new entry can be written and gets the next number', n1.ok && !!n1row && Number(n1row.seq) > maxSeq, n1);
  const d1 = await decide(db, { id: n1.ok ? n1.r.id : null, approve: true, actor: WRITER, name: 'Test Writer' });
  check('… and the two-person rule is back with it (the writer cannot approve it)', !d1.ok && /A second person has to approve or reject it/.test(d1.error), d1);
  let g = true;
  for (const k of Object.keys(FN)) { g = g && !(await one(db, "select has_function_privilege('anon', $1, 'EXECUTE') as e", [FN[k]])).e && !(await one(db, "select has_function_privilege('authenticated', $1, 'EXECUTE') as e", [FN[k]])).e; }
  let gs = true;
  for (const k of APP_FNS) { gs = gs && (await one(db, "select has_function_privilege('service_role', $1, 'EXECUTE') as e", [FN[k]])).e === true; }
  const gi = (await one(db, "select has_function_privilege('service_role', $1, 'EXECUTE') as e", [FN.inner])).e;
  check('… and the grants are back as before (browser roles none; the app runs its six; not hub_company_journal_create)', g && gs && gi === false);
}

// ── observations printed for the reviewer (not checks; they do not change the result) ──
{
  const sq = await one(db, "select pg_get_serial_sequence('public.company_journal_requests', 'seq') s");
  const acl = sq && sq.s ? await all(db, "select case when a.grantee = 0 then 'PUBLIC' else a.grantee::regrole::text end as who, string_agg(a.privilege_type, '+' order by a.privilege_type) as p from pg_class c, aclexplode(c.relacl) a where c.oid = to_regclass($1) group by 1 order by 1", [sq.s]) : [];
  note('the entry-number sequence ' + (sq && sq.s) + ' keeps Supabase\'s default grants (not revoked by the SQL): ' + (acl.map((x) => x.who + ' ' + x.p).join('; ') || 'none')
    + ' — UPDATE allows setval(), which could reuse numbers (seq has no UNIQUE); only reachable with a direct SQL session as those roles');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
try { await db.close(); } catch (eClose) { /* */ }
await stopEpg();
process.exit(fail ? 1 : 0);
