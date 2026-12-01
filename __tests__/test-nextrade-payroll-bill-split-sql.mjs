import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.env.PGLITE_DIR || '.', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const db = new PGlite();
const admin = '11111111-1111-1111-1111-111111111111';
const staff = '22222222-2222-2222-2222-222222222222';
const transaction = '33333333-3333-3333-3333-333333333333';
const bill = '44444444-4444-4444-4444-444444444444';
const sql = readFileSync(new URL('../sql/nextrade-bill-category-splits.sql', import.meta.url), 'utf8');
const payrollSql = readFileSync(new URL('../sql/v55-83-ZD-payroll-bills.sql', import.meta.url), 'utf8');
const ordinary = [
  { category: 'rent', cents: 1800, include_ktc: true },
  { category: 'other', cents: 2400, include_ktc: false },
];
const mixed = [ordinary[0], { ...ordinary[1], category: 'warehouse_staff' }];
const save = async (actor, revision, allocations) => (await db.query(
  'select public.hub_save_nextrade_bill_category_split($1::jsonb) as result',
  [JSON.stringify({ actor, transaction_id: transaction, revision, allocations })],
)).rows[0].result;

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.users (id uuid primary key, role text);
    create table public.bank_transactions (id uuid primary key, amount_abs numeric, company_category text,
      direction text, pending boolean, transfer_group_id uuid, review_status text, iso_currency text, wave_business_id text);
    create table public.vendor_bills (id uuid primary key, total_amount numeric, record_status text, currency text,
      vendor_name text, category text, attachment_path text, validation_attachment_path text);
    create table public.company_bill_links (source_bank_transaction_id uuid, bill_id uuid, company_id text, status text, category_key text);
    create table public.company_categories (company_id text, key text, is_payroll boolean, active boolean, kind text, direction text);
    create table public.hub_audit_log (actor_id uuid, action text, entity text, entity_id text, details jsonb);
    create table public.expense_categories (key text, label text);
    create table public.vendor_bill_lines (bill_id uuid, description text);
    create table public.vendor_bill_payments (bill_id uuid);
    create table public.vendor_bill_events (bill_id uuid);
    create table public.recurring_bills (vendor_name text, category text);
    create table public.wire_packages (id uuid);
    create table public.wire_package_lines (package_id uuid, bill_id uuid);
    create table public.wire_package_files (package_id uuid, path text);
    create schema storage;
    create table storage.objects (bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function public.hub_caller_is_super_admin() returns boolean language sql stable
      as $$ select coalesce(current_setting('hub_test.super_admin', true), '') = 'true' $$;
    grant select, update on public.bank_transactions, public.vendor_bills to service_role;
    grant select on public.users, public.company_bill_links, public.company_categories to service_role;
    grant insert on public.hub_audit_log to service_role;
    insert into public.users values ('${admin}', 'super_admin'), ('${staff}', 'admin');
    insert into public.bank_transactions values ('${transaction}', 42, 'rent', 'out', false, null, 'reviewed', 'USD', 'NEXTRADE_BOOKS');
    insert into public.vendor_bills (id, total_amount, record_status, currency) values ('${bill}', 42, 'active', 'USD');
    insert into public.company_bill_links values ('${transaction}', '${bill}', 'NEXTRADE_BOOKS', 'active');
    insert into public.company_categories values
      ('NEXTRADE_BOOKS', 'rent', false, true, 'expense', 'out'),
      ('NEXTRADE_BOOKS', 'other', false, true, 'other_expense', 'out'),
      ('NEXTRADE_BOOKS', 'warehouse_staff', true, true, 'expense', 'out'),
      ('NEXTRADE_BOOKS', 'transfer', false, true, 'transfer', 'out');
  `);
  for (const table of ['vendor_bills', 'vendor_bill_lines', 'vendor_bill_payments', 'vendor_bill_events', 'company_bill_links',
    'recurring_bills', 'wire_packages', 'wire_package_lines', 'wire_package_files']) {
    await db.exec(`alter table public.${table} enable row level security`);
  }
  await db.exec(`
    grant select on public.vendor_bills to authenticated;
    create policy signed_in on public.vendor_bills for select to authenticated using (true);
  `);
  await db.exec(payrollSql);
  await db.exec('set role authenticated');
  assert.equal((await db.query('select id from public.vendor_bills')).rows.length, 1);
  await db.exec('reset role');
  await db.exec(sql);
  await db.exec(sql);
  assert.equal((await db.query("select has_function_privilege('authenticated', 'public.hub_save_nextrade_bill_category_split(jsonb)', 'execute') as allowed")).rows[0].allowed, false);
  await db.exec('set role service_role');
  assert.deepEqual(await save(staff, 0, ordinary), { revision: 1 });
  await assert.rejects(save(staff, 1, mixed), /Only the super admin/);
  await assert.rejects(save(admin, 1, [mixed[0], { ...mixed[1], category: 'transfer' }]), /eligible NextTrade categories/);
  assert.deepEqual(await save(admin, 1, mixed), { revision: 2 });
  await assert.rejects(save(staff, 2, []), /Only the super admin/);
  await assert.rejects(save(staff, 2, ordinary), /Only the super admin/);
  await db.exec('reset role');
  await db.exec('set role authenticated');
  assert.equal((await db.query('select id from public.vendor_bills')).rows.length, 0);
  await db.exec("set hub_test.super_admin = 'true'");
  assert.equal((await db.query('select id from public.vendor_bills')).rows.length, 1);
  await db.exec("set hub_test.super_admin = 'false'; reset role");
  assert.deepEqual((await db.query('select allocations from public.nextrade_bill_category_splits')).rows[0].allocations, mixed);
  assert.deepEqual(await save(admin, 2, []), { revision: 3 });
  assert.deepEqual(await save(staff, 3, ordinary), { revision: 4 });
  await db.exec('set role authenticated');
  assert.equal((await db.query('select id from public.vendor_bills')).rows.length, 1);
  await db.exec('reset role');
  const audit = await db.query("select details from public.hub_audit_log where details->>'includes_payroll' = 'true'");
  assert.equal(audit.rows.length, 2);
  assert(audit.rows.every(row => !('allocations' in row.details) && !('previous' in row.details)));
  console.log('NextTrade payroll split SQL passed.');
} finally {
  await db.close();
}
