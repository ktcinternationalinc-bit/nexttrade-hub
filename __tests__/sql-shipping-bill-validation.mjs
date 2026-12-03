import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packagePath = process.env.PGLITE_DIR
  ? pathToFileURL(resolve(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist/index.js'))
  : '@electric-sql/pglite';
const { PGlite } = await import(packagePath);

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role;
  CREATE TABLE public.vendor_bills (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), record_status text DEFAULT 'active',
    validation_status text DEFAULT 'pending', bill_type text, shipment_direction text DEFAULT 'outbound',
    disputed boolean DEFAULT false, price_check jsonb
  );
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.vendor_bills TO service_role;
`);
const migration = readFileSync(new URL('../sql/v55-83-ABF-shipping-bill-validation.sql', import.meta.url), 'utf8');
await db.exec(migration);
await db.exec(migration);
await db.exec('SET ROLE service_role');
const create = async type => (await db.query('INSERT INTO public.vendor_bills (bill_type) VALUES ($1) RETURNING id', [type])).rows[0].id;
const markValidated = (id, ...keys) => db.query("UPDATE public.vendor_bills SET validation_status = 'validated', price_check = $2 WHERE id = $1", [id, JSON.stringify({ shipment_releases: keys.map(key => ({ key })) })]);
const first = await create('shipping');
const second = await create('shipping');
const truck = await create('trucking');
assert.equal((await db.query('SELECT public.hub_shipping_bill_guard_installed() AS ready')).rows[0].ready, true);
await assert.rejects(markValidated(first), /Match this bill to a Warehouse order/);
await markValidated(first, '10021226');
await markValidated(truck, '10021226');
await assert.rejects(markValidated(second, '10021225', '10021226'), /Another validated shipping bill/);
assert.equal((await db.query('SELECT count(*)::int AS claims FROM public.hub_shipping_bill_claims')).rows[0].claims, 2);
assert.equal((await db.query('SELECT validation_status FROM public.vendor_bills WHERE id = $1', [second])).rows[0].validation_status, 'pending');
await db.query("UPDATE public.vendor_bills SET validation_status = 'pending' WHERE id = $1", [first]);
await markValidated(second, '10021225', '10021226');
await db.query("UPDATE public.vendor_bills SET record_status = 'void' WHERE id = $1", [second]);
await markValidated(first, '10021226');
await db.close();
console.log('PostgreSQL release claims passed for duplicate rejection, rollback, reopen, and void.');
