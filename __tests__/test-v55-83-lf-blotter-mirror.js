// ============================================================
// v55.83-LF — Max (urgent): the blotter must MIRROR Wave — previously-categorized transactions show with
// where the category came from, and deposits show the invoice they're linked to + sync direction. This is
// the keystone VIEW (uses data that already exists: wave_account_name, category_source, matched_invoice_id,
// accounting_invoices status, accounting_invoice_payments.wave_payment_id). Step 0 adds the missing
// wave_transaction_id column so the categorized-txn badge can read it reliably.
// ============================================================
var fs = require('fs');
var path = require('path');
var failures = [];
function ok(label, cond, hint) {
  if (cond) console.log('✓ ' + label);
  else { failures.push(label + (hint ? ' — ' + hint : '')); console.log('✗ ' + label + (hint ? ' — ' + hint : '')); }
}
function rd(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
function exists(p) { try { fs.accessSync(path.join(__dirname, '..', p)); return true; } catch (e) { return false; } }
var br = rd('src/components/BankReviewTab.jsx');
var sync = rd('src/lib/payment-sync-display.js');

ok('1: migration adds bank_transactions.wave_transaction_id (+ index) so the mirror can read the Wave txn id',
  exists('sql/v55-83-LF-bank-txn-wave-id.sql') &&
  /ADD COLUMN IF NOT EXISTS wave_transaction_id text/.test(rd('sql/v55-83-LF-bank-txn-wave-id.sql')) &&
  /CREATE INDEX IF NOT EXISTS ix_bt_wave_txn_id/.test(rd('sql/v55-83-LF-bank-txn-wave-id.sql')));
ok('2: Classification cell uses the owning Hub category. The separate origin chip identifies only imported categories',
  br.includes('ktcCatLabel(t.classification)') && br.includes('t.company_category ? labelize(t.company_category)') &&
  /\(t\.category_source === 'wave_csv' \|\| t\.category_source === 'wave_import'\)/.test(br) &&
  !/\(t\.category_source === 'wave' \|\| t\.category_source === 'wave_csv'\)/.test(br) &&
  /⇐ from Wave/.test(br) &&
  /Hub only/.test(br));
ok('3: the Wave badge is SPLIT-AWARE — a matched deposit shows it syncs as a PAYMENT with the linked INV# + status (invoice resolved from match OR matched_invoice_id)',
  br.includes("var ids = ms.length ? ms.map(function (m) { return m.invoice_id; }) : [t.matched_invoice_id];") &&
  br.includes("depositSyncRows(paysByTxn[t.id] || [], ids, invoiceById)") &&
  br.includes("var rows = syncRowsForDeposit(t)") && br.includes("var inv = row.invoice;") &&
  br.includes("'INV ' + (inv.invoice_number || inv.id)") &&
  br.includes("row.label + ' · ' + invTxt") && sync.includes("invoiceById.get(id)"));
ok('4: "⇐ from Wave" means MIRRORED IN (wave_csv/wave_import) only — a Hub-picked Wave category is NOT labeled inbound (Codex LG)',
  /var fromWave = \(t\.category_source === 'wave_csv' \|\| t\.category_source === 'wave_import'\);/.test(br) &&
  /\(fromWave && cs === 'synced'\) \? '⇐ from Wave'/.test(br));
ok('5: payment sync state reads the real payment rows (wave_payment_id / synced / manual_done), not just review status',
  sync.includes("if (isPaymentVoid(payment)) continue;") &&
  sync.includes("payment.wave_payment_id || payment.sync_status === 'synced' || payment.sync_status === 'manual_done'") &&
  sync.includes("if (isHubPreload(invoice)) return 'Hub only';"));
ok('6: preflight-schema now checks bank_transactions.wave_transaction_id (Codex) so a missing migration is caught',
  /wave_transaction_id/.test(rd('src/app/api/wave/preflight-schema/route.js')) &&
  /'category_status', 'wave_transaction_id'\]/.test(rd('src/app/api/wave/preflight-schema/route.js')));

console.log('');
if (failures.length === 0) { console.log('✅ All v55.83-LF blotter-mirror tests passed'); process.exit(0); }
else { console.log('❌ ' + failures.length + ' FAILED:'); failures.forEach(function (f) { console.log('   - ' + f); }); process.exit(1); }
