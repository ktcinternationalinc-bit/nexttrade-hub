// Run with PGLITE_DIR set to a directory with @electric-sql/pglite installed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const requirePglite = createRequire(resolve(process.env.PGLITE_DIR || '.', 'package.json'));
const { PGlite } = await import(pathToFileURL(requirePglite.resolve('@electric-sql/pglite')).href);
const db = new PGlite();
const us = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const invoice = '00000000-0000-0000-0000-000000000001';
const actor = '00000000-0000-0000-0000-000000000002';
const freight = '00000000-0000-0000-0000-000000000003';
const customer = '00000000-0000-0000-0000-000000000004';
const otherCustomer = '00000000-0000-0000-0000-000000000005';
const revision = '2026-06-18T00:00:00Z';
const items = [
  { id: freight, description: 'SHIPPING COSTS', quantity: 1, unit_price: 5426.50, wave_product_id: 'freight' },
  { description: 'PVC LEATHER BY TON', quantity: 25948, unit_price: 1 },
];

async function first(sql, params = []) {
  return (await db.query(sql, params)).rows[0];
}

async function save(expected, original, lines, details) {
  await db.query('select hub_edit_us_invoice($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [
    invoice, actor, expected, '2026-06-01', '2026-06-28', 'Revised notes', 'Revised terms', 'Corrected shipping price',
    JSON.stringify(lines), JSON.stringify(original), JSON.stringify(details),
  ]);
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table accounting_invoices (
      id uuid primary key, business_id uuid, wave_business_id text, currency text, record_status text,
      approval_status text, invoice_date date, updated_at timestamptz, updated_by uuid,
      invoice_number text, release_number text, accounting_customer_id uuid, due_date date, notes text, terms text,
      total_amount numeric, amount_paid numeric, balance_due numeric, payment_status text, ready_for_wave boolean,
      wave_imported_paid numeric, wave_invoice_id text, wave_sync_status text
    );
    create table accounting_customers (id uuid primary key, business_id uuid, wave_business_id text);
    create table accounting_invoice_items (
      id uuid primary key default gen_random_uuid(), business_id uuid, invoice_id uuid, description text,
      quantity numeric(14,3), unit_price numeric(14,2), line_total numeric(14,2), sort_order integer,
      wave_product_id text, wave_product_name text, wave_product_source text
    );
    create table accounting_invoice_payments (accounting_invoice_id uuid, amount numeric, voided boolean, sync_status text);
    create table wave_products (wave_business_id text, wave_product_id text, name text, is_archived boolean);
    create table pl_invoice_terms (
      invoice_id uuid primary key, basis text, shipping_terms text, shipping_cost_estimate numeric,
      embedded_transport numeric, updated_by text, updated_at timestamptz not null
    );
    create table hub_audit_log (actor_id uuid, action text, entity text, entity_id text, details jsonb);
  `);
  await db.exec(await readFile(new URL('../sql/us-invoice-edit.sql', import.meta.url), 'utf8'));
  const signature = 'hub_edit_us_invoice(uuid,uuid,timestamptz,date,date,text,text,text,jsonb,jsonb,jsonb)';
  const acl = await first("select has_function_privilege('authenticated', $1, 'execute') as staff, has_function_privilege('service_role', $1, 'execute') as server", [signature]);
  assert.deepEqual(acl, { staff: false, server: true });
  await db.query(`insert into accounting_invoices
    (id, wave_business_id, currency, invoice_date, approval_status, ready_for_wave, wave_invoice_id, updated_at, total_amount)
    values ($1, $2, 'USD', '2026-06-18', 'approved', true, 'wave-invoice', $3, 5400)`, [invoice, us, revision]);
  await db.query(`insert into accounting_invoice_items (id, invoice_id, description, quantity, unit_price, line_total, sort_order)
    values ($1, $2, 'SHIPPING COSTS', 1, 5400, 5400, 0)`, [freight, invoice]);
  await db.query("insert into accounting_customers values ($1, null, $3), ($2, null, 'other-business')", [customer, otherCustomer, us]);
  await db.query("insert into wave_products values ($1, 'freight', 'Freight', false), ('other-business', 'foreign', 'Foreign', false)", [us]);

  const snapshot = async () => (await db.query(`select id, description, quantity::float8, unit_price::float8,
    wave_product_id, wave_product_name, wave_product_source, sort_order from accounting_invoice_items where invoice_id = $1`, [invoice])).rows;
  const before = await snapshot();
  await assert.rejects(save(revision, before, items, { accounting_customer_id: otherCustomer }), /U\.S\. business/);
  await assert.rejects(save(revision, before, items, { invoice_date: '2026-05-31' }), /invoice history/);
  await assert.rejects(save(revision, before, [{ ...items[0], wave_product_id: 'foreign' }], {}), /active Wave product/);
  await assert.rejects(save(revision, before, items, { shipping_expected: revision }), /shipping terms changed/);
  assert.deepEqual(await snapshot(), before);

  await save(revision, before, items, {
    accounting_customer_id: customer, invoice_number: 'AMERICA 1752', invoice_date: '2026-06-19', release_number: '1001-1587',
    shipping_expected: null, shipping: { shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: 5100 },
    shipping_override: { reason: 'Price agreed before the freight increase' },
  });
  const saved = await first(`select invoice_number, release_number, invoice_date::text, due_date::text, accounting_customer_id,
    total_amount::float8, balance_due::float8, approval_status, ready_for_wave, wave_sync_status, updated_at::text
    from accounting_invoices where id = $1`, [invoice]);
  const { updated_at: updated, ...savedFields } = saved;
  assert.deepEqual(savedFields, {
    invoice_number: 'AMERICA 1752', release_number: '1001-1587', invoice_date: '2026-06-19', due_date: '2026-06-28',
    accounting_customer_id: customer, total_amount: 31374.5, balance_due: 31374.5,
    approval_status: 'internal_review', ready_for_wave: false, wave_sync_status: 'pending_sync',
  });
  const line = await first('select unit_price::float8, wave_product_name, wave_product_source from accounting_invoice_items where id = $1', [freight]);
  assert.deepEqual(line, { unit_price: 5426.5, wave_product_name: 'Freight', wave_product_source: 'selected' });
  const terms = await first('select shipping_terms, shipping_cost_estimate::float8 from pl_invoice_terms where invoice_id = $1', [invoice]);
  assert.deepEqual(terms, { shipping_terms: 'CNF_SEPARATE', shipping_cost_estimate: 5100 });
  assert.equal((await first("select count(*)::int as count from hub_audit_log where action in ('us_invoice_edit', 'shipping_markup_override')")).count, 2);

  const updatedItems = await snapshot();
  await db.query('insert into accounting_invoice_payments values ($1, 30000, false, null)', [invoice]);
  await assert.rejects(save(updated, updatedItems, [updatedItems.find((item) => item.id !== freight)], {}), /below the amount already paid/);
  await assert.rejects(save(updated, updatedItems, updatedItems, { accounting_customer_id: otherCustomer }), /has payments/);
  assert.deepEqual(await snapshot(), updatedItems);
  console.log('U.S. invoice edits, totals, payment safeguards and rollback passed in Postgres');
} finally {
  await db.close();
}
