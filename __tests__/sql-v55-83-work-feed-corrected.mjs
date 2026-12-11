// v55.83 — REAL Postgres 16 proof of sql/v55-83-work-feed-corrected.sql (Work feed "✓ Corrected", Max 10 Dec 2026).
// Proves: one transaction, adds one table + guard and changes nothing else, runs twice cleanly, the same click twice = one row,
// task must match the item key, the ONLY change allowed is filling confirmed_at once, rows are never deleted, signed-in browsers
// (anon / authenticated) can neither read nor write it, only the Hub server (service role) can. Needs EMBEDDED_PG_DIR.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
var here = path.dirname(fileURLToPath(import.meta.url)); var root = path.join(here, '..');
var dir = process.env.EMBEDDED_PG_DIR;
if (!dir) { console.log('SKIPPED — set EMBEDDED_PG_DIR. Nothing was checked.'); process.exit(2); }
var req = createRequire(path.join(dir, 'package.json'));
var EmbeddedPostgres = (await import('file://' + req.resolve('embedded-postgres').replace(/\\/g, '/'))).default;
var pg = req('pg');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 500))); }
console.log('Work feed ✓ Corrected — the table and its guard (real Postgres 16)');
var SQL = fs.readFileSync(path.join(root, 'sql/v55-83-work-feed-corrected.sql'), 'utf8');
var body = SQL.split('\n').filter(function (l) { return !/^\s*--/.test(l); }).join('\n');
check('01: one transaction', /^BEGIN;/m.test(SQL) && /^COMMIT;/m.test(SQL) && SQL.indexOf('BEGIN;') < SQL.indexOf('CREATE TABLE') && SQL.indexOf('COMMIT;') > SQL.indexOf('CREATE TRIGGER'));
check('02: removes nothing and changes no existing table (no DELETE / TRUNCATE / DROP TABLE / DROP COLUMN / ALTER … ADD|DROP|ALTER; no UPDATE / INSERT)',
  !/\bDELETE\s+FROM|\bTRUNCATE\b|DROP\s+TABLE|DROP\s+COLUMN|ALTER\s+TABLE[^;]*\b(ADD|DROP|ALTER|RENAME)\b|\bUPDATE\s+public\.|\bINSERT\s+INTO/i.test(body));
check('03: the only ALTER is switching on row-level security of the NEW table', (body.match(/ALTER\s+TABLE/gi) || []).length === 1 && /ALTER TABLE public\.work_feed_corrections ENABLE ROW LEVEL SECURITY;/.test(body));

var dataDir = path.join(dir, 'data-wfc-' + Date.now()); var port = 54000 + Math.floor(Math.random() * 900);
var server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port: port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
var db;
async function as(role, sql, args) {
  await db.query('BEGIN');
  try { await db.query('SET LOCAL ROLE ' + role); var r = await db.query(sql, args || []); await db.query('COMMIT'); return { ok: true, rows: r.rows, n: r.rowCount }; }
  catch (e) { await db.query('ROLLBACK'); return { ok: false, code: e.code, msg: e.message }; }
}
async function q(sql, args) { try { var r = await db.query(sql, args || []); return { ok: true, rows: r.rows, n: r.rowCount }; } catch (e) { return { ok: false, code: e.code, msg: e.message }; } }
var ME = '0a000000-0000-4000-8000-00000000000a';
var KEY = 'order_paperwork:nextrade-live:12:1002-9148';
try {
  await server.initialise(); await server.start();
  db = new pg.Client({ host: 'localhost', port: port, user: 'postgres', password: 'test-only', database: 'postgres' }); await db.connect();
  // Supabase's roles: browsers are anon / authenticated; the Hub server is service_role (bypasses row-level security)
  await db.query("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;");
  await db.query("CREATE TABLE public.something_else (id int PRIMARY KEY, v text); INSERT INTO public.something_else VALUES (1, 'kept');");
  // Supabase grants every new public table to these roles by default — the script must take that back
  await db.query("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;");
  await db.query("GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;");

  var run1 = await q(SQL); check('04: runs on a fresh database', run1.ok, run1.msg);
  var proof = run1.ok ? [].concat(run1.rows || []) : [];
  var run2 = await q(SQL); check('05: runs a second time cleanly (safe to run more than once)', run2.ok, run2.msg);
  var p2 = await q("SELECT 'table' AS what, table_name::text AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'work_feed_corrections' UNION ALL SELECT 'index', indexname::text FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'work_feed_corrections' UNION ALL SELECT 'guard', tgname::text FROM pg_trigger WHERE tgname = 'work_feed_corrections_guard' ORDER BY 1, 2");
  var names = (p2.rows || []).map(function (r) { return r.what + ':' + r.name; }).join(',');
  check('06: the proof query lists the table, its 4 indexes and the guard', names === 'guard:work_feed_corrections_guard,index:work_feed_corrections_key_time,index:work_feed_corrections_open,index:work_feed_corrections_pkey,index:work_feed_corrections_request_id_key,table:work_feed_corrections', names);
  var other = await q('SELECT v FROM public.something_else WHERE id = 1');
  check('07: nothing else in the database changed', other.ok && other.rows[0].v === 'kept');

  // browsers cannot read or write; the Hub server can
  await db.query('GRANT ALL ON public.work_feed_corrections TO service_role;'); // Supabase gives service_role every table; the script does not take it away
  var anonRead = await as('anon', 'SELECT count(*) FROM public.work_feed_corrections');
  var userRead = await as('authenticated', 'SELECT count(*) FROM public.work_feed_corrections');
  var userWrite = await as('authenticated', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, request_id) VALUES ($1, 'order_paperwork', $2, 'wfc-browser-1')", [KEY, ME]);
  check('08: a signed-in browser (authenticated) and an anonymous one (anon) can neither read nor write it', !anonRead.ok && !userRead.ok && !userWrite.ok && anonRead.code === '42501' && userWrite.code === '42501', [anonRead, userRead, userWrite]);
  var ins = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, said_by_name, request_id) VALUES ($1, 'order_paperwork', $2, 'Max', 'wfc-click-0001') RETURNING id, said_at, confirmed_at", [KEY, ME]);
  check('09: the Hub server records a ✓ Corrected (who, when; not confirmed yet)', ins.ok && ins.rows.length === 1 && !!ins.rows[0].said_at && ins.rows[0].confirmed_at === null, ins);
  var dup = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, request_id) VALUES ($1, 'order_paperwork', $2, 'wfc-click-0001')", [KEY, ME]);
  check('10: the same click sent twice is refused by the database (one row per click — request_id)', !dup.ok && dup.code === '23505', dup);
  var wrongTask = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, request_id) VALUES ($1, 'bill_validate', $2, 'wfc-click-0002')", [KEY, ME]);
  var badTask = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, request_id) VALUES ('Bad Task:1', 'Bad Task', $1, 'wfc-click-0003')", [ME]);
  var shortRid = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, request_id) VALUES ($1, 'order_paperwork', $2, 'x')", [KEY, ME]);
  var noWho = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, request_id) VALUES ($1, 'order_paperwork', 'wfc-click-0004')", [KEY]);
  check('11: refused: a task that does not match the item key, a malformed task, a too-short click id, no person', !wrongTask.ok && wrongTask.code === '23514' && !badTask.ok && !shortRid.ok && !noWho.ok && noWho.code === '23502', [wrongTask.code, badTask.code, shortRid.code, noWho.code]);

  var id = ins.rows[0].id;
  var edit = await as('service_role', "UPDATE public.work_feed_corrections SET said_by_name = 'Someone else' WHERE id = $1", [id]);
  var move = await as('service_role', "UPDATE public.work_feed_corrections SET item_key = 'order_paperwork:nextrade-live:13:1002-9149' WHERE id = $1", [id]);
  var nullConfirm = await as('service_role', "UPDATE public.work_feed_corrections SET confirmed_at = NULL WHERE id = $1", [id]);
  check('12: a Corrected row cannot be edited (who / which item), and "confirming" needs a time', !edit.ok && /HUB_GUARD/.test(edit.msg) && !move.ok && /HUB_GUARD/.test(move.msg) && !nullConfirm.ok && /HUB_GUARD/.test(nullConfirm.msg), [edit.msg, move.msg, nullConfirm.msg]);
  var del = await as('service_role', 'DELETE FROM public.work_feed_corrections WHERE id = $1', [id]);
  check('13: a Corrected row is never deleted (even by the Hub server)', !del.ok && /never deleted/.test(del.msg), del.msg);
  var conf = await as('service_role', 'UPDATE public.work_feed_corrections SET confirmed_at = now() WHERE id = $1 AND confirmed_at IS NULL RETURNING confirmed_at', [id]);
  check('14: the Hub server can confirm it once (confirmed_at filled)', conf.ok && conf.rows.length === 1 && !!conf.rows[0].confirmed_at, conf);
  var again = await as('service_role', 'UPDATE public.work_feed_corrections SET confirmed_at = now() WHERE id = $1', [id]);
  var againQuiet = await as('service_role', 'UPDATE public.work_feed_corrections SET confirmed_at = now() WHERE id = $1 AND confirmed_at IS NULL', [id]);
  check('15: a confirmed row cannot change again (the route only touches open rows, so its own retry changes 0 rows quietly)', !again.ok && /already confirmed/.test(again.msg) && againQuiet.ok && againQuiet.n === 0, [again.msg, againQuiet]);
  var rows = await q('SELECT item_key, said_by_name, confirmed_at IS NOT NULL AS c FROM public.work_feed_corrections');
  check('16: exactly the one row is there, unchanged apart from confirmed_at', rows.ok && rows.rows.length === 1 && rows.rows[0].item_key === KEY && rows.rows[0].said_by_name === 'Max' && rows.rows[0].c === true, rows.rows);
  var ins2 = await as('service_role', "INSERT INTO public.work_feed_corrections (item_key, task, said_by, request_id) VALUES ($1, 'order_paperwork', $2, 'wfc-click-0005') RETURNING id", [KEY, ME]);
  check('17: the same item can be said corrected again later (a new row; the old one stays as history)', ins2.ok && ins2.rows.length === 1);
} catch (e) {
  check('the real-Postgres run finished', false, e && e.message);
} finally {
  try { if (db) { await db.end(); } } catch (e1) {}
  try { await server.stop(); } catch (e2) {}
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e3) {}
}
console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
