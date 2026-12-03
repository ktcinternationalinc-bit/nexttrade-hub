import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { historicalDigest } from '../src/lib/nextrade-historical-ledger.mjs';

const packagePath = process.env.PGLITE_DIR
  ? pathToFileURL(resolve(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist/index.js'))
  : '@electric-sql/pglite';
const { PGlite } = await import(packagePath);
const db = new PGlite();
const fixture = '{"expense":"fixture"}';
const pin = historicalDigest(fixture);

try {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
  const migration = await readFile(new URL('../sql/historical-report-sources.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  await db.exec('SET ROLE service_role');
  await assert.rejects(() => db.query("INSERT INTO public.hub_historical_report_sources (kind, sha256, payload) VALUES ('nextrade_wave_cash_basis', $1, $2)", [pin, '{"wrong":true}']), /check constraint/);
  await db.query("INSERT INTO public.hub_historical_report_sources (kind, sha256, payload) VALUES ('nextrade_wave_cash_basis', $1, $2)", [pin, fixture]);
  const service = await db.query('SELECT payload FROM public.hub_historical_report_sources');
  assert.deepEqual(service.rows, [{ payload: fixture }]);
  await assert.rejects(() => db.exec('DELETE FROM public.hub_historical_report_sources'), /permission denied/);
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`RESET ROLE; SET ROLE ${role}`);
    await assert.rejects(() => db.query('SELECT payload FROM public.hub_historical_report_sources'), /permission denied/);
    await assert.rejects(() => db.query("INSERT INTO public.hub_historical_report_sources (kind, sha256, payload) VALUES ('nextrade_wave_cash_basis', $1, $2)", [pin, fixture]), /permission denied/);
  }
  await db.exec('RESET ROLE');
  const rls = await db.query("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.hub_historical_report_sources'::regclass");
  assert.deepEqual(rls.rows, [{ relrowsecurity: true }]);
  console.log('Private historical source migration passed');
} finally {
  await db.close();
}
