import { readFile } from 'node:fs/promises';
import { historicalDigest, HISTORICAL_SOURCE_TABLE, NEXTRADE_SOURCE_KIND, NEXTRADE_LEDGER_RELEASE_SHA256, normalizeNextradeLedger, verifyNextradeLedger } from '../src/lib/nextrade-historical-ledger.mjs';

async function main() {
  const [file, upload, target, ...extra] = process.argv.slice(2);
  if (!file || extra.length || (upload && (upload !== '--upload' || !/^[a-z]{20}$/.test(target || '')))) {
    throw new Error('Usage: node scripts/connect-nextrade-ledger.mjs <Wave CSV> [--upload <Supabase project ref>]');
  }
  const snapshot = normalizeNextradeLedger(await readFile(file));
  const bytes = Buffer.from(JSON.stringify(snapshot));
  const digest = historicalDigest(bytes);
  verifyNextradeLedger(bytes, digest);
  console.log(JSON.stringify({ sectionsReconciled: snapshot.reconciled, sourceTransactions: snapshot.dateLines,
    expenseRows: snapshot.entries.length, sourceSha256: snapshot.sourceSha256,
    sha256: digest, matchesRelease: digest === NEXTRADE_LEDGER_RELEASE_SHA256 }, null, 2));
  if (!upload) return;

  const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '');
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url.origin !== `https://${target}.supabase.co` || url.pathname !== '/' || url.username || url.password || url.search || url.hash || !service) {
    throw new Error('The supplied Supabase credentials and requested project do not match.');
  }
  const { createClient } = await import('@supabase/supabase-js');
  const client = createClient(url.origin, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const write = await client.from(HISTORICAL_SOURCE_TABLE).insert({ kind: NEXTRADE_SOURCE_KIND, sha256: digest, payload: bytes.toString('utf8') });
  const read = await client.from(HISTORICAL_SOURCE_TABLE).select('payload').eq('kind', NEXTRADE_SOURCE_KIND).eq('sha256', digest).maybeSingle();
  if (read.error || typeof read.data?.payload !== 'string') throw new Error(write.error ? 'Upload failed and there is no verified snapshot at the expected checksum.' : 'The saved ledger could not be verified.');
  verifyNextradeLedger(Buffer.from(read.data.payload), digest);
  console.log(`Verified private ledger in Supabase project ${target}.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
