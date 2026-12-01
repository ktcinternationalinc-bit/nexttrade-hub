import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve(process.env.PGLITE_DIR || '.', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const db = new PGlite();
const sql = (name) => readFileSync(new URL('../sql/' + name, import.meta.url), 'utf8');
const migration = sql('v55-83-AAZ-nextrade-bill-auto-validation.sql');
const billId = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const transactionId = (n) => billId(n + 100);

async function createBill(n, status = 'active', validation = 'pending') {
  await db.query('INSERT INTO vendor_bills (id, record_status, validation_status) VALUES ($1, $2, $3)', [billId(n), status, validation]);
}
async function link(n, mode = 'created', status = 'active', company = 'NEXTRADE_BOOKS') {
  await db.query('INSERT INTO company_bill_links VALUES ($1, $2, $3, $4, $5)', [transactionId(n), company, billId(n), mode, status]);
}
async function bill(n) {
  return (await db.query('SELECT * FROM vendor_bills WHERE id = $1', [billId(n)])).rows[0];
}

try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE TABLE vendor_bills (
      id uuid PRIMARY KEY, record_status text, validation_status text, validated_by uuid,
      validated_at timestamptz, validation_notes text, updated_at timestamptz,
      bill_type text, bill_type_source text, shipment_direction text, direction_source text,
      price_check_status text, price_resolved_note text, price_resolved_by text, price_resolved_at timestamptz
    );
    CREATE TABLE company_bill_links (
      source_bank_transaction_id uuid PRIMARY KEY, company_id text, bill_id uuid REFERENCES vendor_bills,
      mode text, status text
    );
    CREATE TABLE hub_audit_log (actor_id uuid, action text, entity text, entity_id text, details jsonb);
  `);
  await db.exec(sql('v55-83-ZY-other-services-operational.sql'));
  await db.exec(`
    CREATE TRIGGER trg_vendor_bills_validation_needs_type BEFORE UPDATE OF validation_status ON vendor_bills
    FOR EACH ROW EXECUTE FUNCTION vendor_bills_validation_needs_type();
  `);
  const priceSql = sql('v55-83-RQ-bill-lines-price-rules.sql');
  const start = priceSql.indexOf('CREATE OR REPLACE FUNCTION public.vendor_bills_validation_needs_price_ok');
  const end = priceSql.indexOf('FOR EACH ROW EXECUTE FUNCTION public.vendor_bills_validation_needs_price_ok();', start);
  assert.ok(start >= 0 && end > start);
  await db.exec(priceSql.slice(start, end) + 'FOR EACH ROW EXECUTE FUNCTION public.vendor_bills_validation_needs_price_ok();');

  for (const n of [1, 2, 3, 4, 5, 6]) await createBill(n, n === 3 ? 'void' : 'active', n === 5 ? 'validated' : 'pending');
  await db.query("UPDATE vendor_bills SET bill_type = 'supplier', shipment_direction = 'inbound', price_check_status = 'flagged' WHERE id = $1", [billId(1)]);
  await db.query("UPDATE vendor_bills SET validation_notes = 'Checked manually' WHERE id = $1", [billId(5)]);
  await link(1);
  await link(2, 'attached');
  await link(3, 'created', 'void');
  await link(4, 'created', 'active', 'ANOTHER_BOOK');
  await link(5);

  await db.exec(migration);
  const historical = await bill(1);
  assert.equal(historical.validation_status, 'validated');
  assert.equal(historical.bill_type, 'supplier');
  assert.equal(historical.shipment_direction, 'inbound');
  assert.ok(historical.validated_at && historical.price_resolved_at);
  assert.equal(historical.validated_by, null);
  for (const n of [2, 3, 4, 6]) assert.equal((await bill(n)).validation_status, 'pending');
  assert.equal((await bill(5)).validation_notes, 'Checked manually');

  await link(6);
  const generated = await bill(6);
  assert.equal(generated.validation_status, 'validated');
  assert.equal(generated.bill_type, 'other_services');
  assert.equal(generated.shipment_direction, 'operational');
  await db.query("UPDATE vendor_bills SET record_status = 'active' WHERE id = $1", [billId(3)]);
  await db.query("UPDATE company_bill_links SET status = 'active' WHERE bill_id = $1", [billId(3)]);
  assert.equal((await bill(3)).validation_status, 'validated');

  await db.exec(migration);
  const audit = (await db.query('SELECT actor_id, action, entity_id, details FROM hub_audit_log ORDER BY entity_id')).rows;
  assert.deepEqual(audit.map((row) => row.entity_id), [1, 3, 6].map(billId));
  for (const row of audit) {
    assert.equal(row.actor_id, null);
    assert.equal(row.action, 'bill_auto_validated_nextrade');
    assert.equal(row.details.by, 'system');
  }
  assert.equal((await db.query("SELECT has_function_privilege('authenticated', 'hub_validate_generated_nextrade_bill(uuid,uuid)', 'EXECUTE') AS allowed")).rows[0].allowed, false);
  console.log('Nextrade bill auto-validation passed for historical bills, new bills, restored bills, and repeat installs.');
} finally {
  await db.close();
}
