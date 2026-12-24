// v55.83-AJH — the REAL sql/v55-83-AJH-bill-extra-answers.sql on a throwaway real Postgres 16 server. Synthetic rows only. Not run on live.
// RUN: EMBEDDED_PG_DIR=D:/GITHUB/_test-tools/epg node __tests__/sql-bill-extra-answers.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const EPG = process.env.EMBEDDED_PG_DIR || 'D:/GITHUB/_test-tools/epg';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL = fs.readFileSync(path.join(root, 'sql/v55-83-AJH-bill-extra-answers.sql'), 'utf8');
const req = createRequire(path.join(EPG, 'package.json'));
const EmbeddedPostgres = (await import('file://' + req.resolve('embedded-postgres').split(String.fromCharCode(92)).join('/'))).default;
const dataDir = path.join(EPG, 'data-billextra-' + Date.now()); const port = 55100 + Math.floor(Math.random() * 800);
const server = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'test-only', port, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] });
let pass = 0; const ok = (l) => { pass++; console.log('  ✓ ' + l); };
await server.initialise(); await server.start();
const c = new (req('pg').Client)({ host: 'localhost', port, user: 'postgres', password: 'test-only', database: 'postgres' });
try {
  await c.connect();
  // as Supabase sets it up: the three roles, and new tables opened to them by default (so the revoke in the script is really tested)
  await c.query(`create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table public.vendor_bills (id uuid primary key default gen_random_uuid(), bill_number text, total_amount numeric);
    insert into public.vendor_bills (id, bill_number, total_amount) values ('be100000-0000-4000-8000-000000000001', 'T-1', 2000);`);
  const before = JSON.stringify((await c.query('select * from public.vendor_bills')).rows);
  await c.query(SQL); await c.query(SQL);
  ok('the script runs, and runs a second time with no error');
  const B = 'be100000-0000-4000-8000-000000000001', U = 'be100000-0000-4000-8000-0000000000aa', I = 'be100000-0000-4000-8000-0000000000bb';
  const base = { bill_id: B, bill_cents: 200000, estimate_cents: 180000, estimate_source: 'warehouse', extra_cents: 20000, answer: 'ktc', charged_cents: 0, invoice_id: null, invoice_number: null, note: 'Agreed with sales', answered_by: U, answered_by_name: 'Clerk One' };
  const add = (o) => { const r = { ...base, ...o }; const k = Object.keys(r); return c.query(`insert into public.bill_extra_answers (${k.join(',')}) values (${k.map((_, i) => '$' + (i + 1)).join(',')}) returning *`, k.map((x) => r[x])); };
  const refused = async (l, o, re) => { await assert.rejects(() => add(o), re, l); ok('refused: ' + l); };
  await c.query('set role service_role');
  const one = (await add({})).rows[0]; assert.equal(one.answer, 'ktc'); assert(one.answered_at);
  await add({ answer: 'customer', charged_cents: 15000, invoice_id: I, invoice_number: 'SAMPLE 1700' });
  assert.equal((await c.query('select count(*)::int n from public.bill_extra_answers')).rows[0].n, 2); ok('the server adds both kinds of answer; a second answer is a second row');
  const CK = /violates check constraint/;
  await refused('KTC paid it with an amount charged', { charged_cents: 5 }, CK);
  await refused('KTC paid it with an invoice', { invoice_id: I, invoice_number: '1' }, CK);
  await refused('charged to the customer with no invoice', { answer: 'customer', charged_cents: 100 }, CK);
  await refused('charged to the customer with a blank invoice number', { answer: 'customer', charged_cents: 100, invoice_id: I, invoice_number: '  ' }, CK);
  await refused('more charged than the extra', { answer: 'customer', charged_cents: 20001, invoice_id: I, invoice_number: '1' }, CK);
  await refused('nothing charged', { answer: 'customer', charged_cents: 0, invoice_id: I, invoice_number: '1' }, CK);
  await refused('an extra that is not bill minus estimate', { extra_cents: 1 }, CK);
  await refused('a bill that is not above the estimate', { bill_cents: 180000, extra_cents: 0 }, CK);
  await refused('another kind of answer', { answer: 'maybe' }, CK);
  await refused('another kind of estimate', { estimate_source: 'guess' }, CK);
  await refused('a note of spaces', { note: '     ' }, CK);
  await refused('a note over 500 characters', { note: 'x'.repeat(501) }, CK);
  await refused('a bill that does not exist', { bill_id: 'be100000-0000-4000-8000-000000000099' }, /foreign key/);
  await refused('no person', { answered_by: null }, /null value/);
  await assert.rejects(() => c.query("update public.bill_extra_answers set note = 'changed'"), /permission denied/);
  await assert.rejects(() => c.query('delete from public.bill_extra_answers'), /permission denied/);
  await assert.rejects(() => c.query('truncate public.bill_extra_answers'), /permission denied/); ok('nobody, not even the server, can change or delete an answer');
  for (const role of ['anon', 'authenticated']) {
    await c.query('reset role; set role ' + role);
    await assert.rejects(() => c.query('select * from public.bill_extra_answers'), /permission denied/);
    await assert.rejects(() => add({}), /permission denied/);
  }
  ok('a browser can neither read nor add an answer');
  await c.query('reset role');
  assert.equal((await c.query("select relrowsecurity r from pg_class where relname = 'bill_extra_answers'")).rows[0].r, true); ok('row security is on');
  assert.equal(JSON.stringify((await c.query('select * from public.vendor_bills')).rows), before); ok('the bills are exactly as they were');
  console.log('\n' + pass + ' passed, 0 failed');
} catch (e) { console.error('✗ FAIL', e); process.exitCode = 1; } finally {
  try { await c.end(); } catch (e0) { /* */ }
  try { await server.stop(); } catch (e1) { /* */ }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (e2) { /* the throwaway folder made above */ }
}
