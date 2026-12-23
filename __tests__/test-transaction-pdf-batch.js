// Synthetic statement data only. No network or live bank accounts.
const assert = require('node:assert/strict');
require('../node_modules/sucrase/register');
const { readTransactionBatch, pdfState, importTransactionBatch } = require('../src/lib/transaction-pdf-batch');
const active = { plaid_account_id: 'manual-demo', mask: '6789' };
const never = () => false;
const tx = (date, name = 'Deposit') => ({ date, amount_abs: 1.23, direction: 'in', name });
const doc = (name, rows, accountMask = '6789') => ({ name, rows, accountMask });
const read = files => readTransactionBatch(files, file => file, () => {}, never);
const ok = body => ({ ok: true, imported: body.rows.length, skipped_existing: 0 });
async function test() {
  const first = doc('Jan.pdf', [tx('2026-01-02'), tx('2026-01-02')]);
  const feb = doc('Feb.pdf', [tx('2026-02-01')]);
  const docs = [feb, first, { ...first, name: 'copy.pdf' },
    doc('other.pdf', first.rows, '1234'), doc('blank.pdf', feb.rows, ''),
    { name: 'huge.pdf', size: 51 * 1024 * 1024 }, { name: 'bad.pdf', error: 'Bad closing balance' }];
  const files = await read(docs);
  const find = name => files.find(f => f.name === name);
  assert.equal(files[0].name, 'Jan.pdf');
  assert.equal(files[0].moneyIn, 246);
  assert.match(find('copy.pdf').error, /Same transactions/);
  assert.match(find('bad.pdf').error, /closing balance/);
  assert.match(find('huge.pdf').error, /50 MB/);
  assert.match(pdfState(find('other.pdf'), active), /Wrong account/);
  assert.equal(pdfState(find('blank.pdf'), active), 'Confirm account');
  assert.equal(pdfState(files[0], null), 'Select an account');
  assert.notEqual(pdfState(files[0], { ...active, connection_status: 'archived' }), 'Ready');
  const sent = [];
  const update = item => { files[files.findIndex(f => f.id === item.id)] = item; };
  await importTransactionBatch(files, active, async body => { sent.push(body); return ok(body); }, update, never);
  assert.deepEqual(sent.map(b => b.rows.length), [2, 1]);
  assert(sent.every(b => b.source_format === 'pdf' && b.action === 'import_rows' &&
    b.statement_account_last4 === '6789' && b.target_plaid_account_id === active.plaid_account_id));
  await importTransactionBatch(files, active, () => assert.fail('No repeat expected'), update, never);
  assert.equal(files[0].imported, 2);
  find('blank.pdf').confirmed = active.plaid_account_id;
  assert.equal(pdfState(find('blank.pdf'), active), 'Ready');
  assert.equal(pdfState(find('blank.pdf'), { ...active, plaid_account_id: 'different' }), 'Confirm account');
  find('blank.pdf').selected = false;
  assert.equal(pdfState(find('blank.pdf'), active), 'Excluded');

  const rows = Array(999).fill(tx('2026-04-12')).concat([tx('2026-04-13'), tx('2026-04-13')]);
  const [big, oversized] = await read([doc('long.pdf', rows), doc('oversized.pdf', Array(2001).fill(tx('2026-05-01')))]);
  assert.deepEqual(big.chunks.map(c => c.length), [999, 2]);
  assert.match(oversized.error, /2,000/);
  const parts = [big];
  const put = item => { parts[0] = item; };
  await importTransactionBatch(parts, active, async b => b.rows.length === 999 ? ok(b) : { ok: false, error: 'Confirm' }, put, never);
  assert.equal(parts[0].failure, 'Confirm');
  assert.equal(parts[0].next, 1);
  await importTransactionBatch(parts, active, async b => {
    assert.equal(b.rows.length, 2);
    return { ok: true, imported: 1, skipped_existing: 1 };
  }, put, never);
  assert.equal(parts[0].imported, 1000);
  assert.equal(parts[0].existing, 1);
  assert(parts[0].done);
  assert.equal(parts[0].failure, '');
  const cancelled = await read([first, feb]);
  let sends = 0;
  await importTransactionBatch(cancelled, active, b => { sends++; return ok(b); }, () => {}, () => sends > 0);
  assert.equal(sends, 1);
  console.log('Transaction batch checks passed for account selection, duplicate occurrences, exclusions, retries, chunking and cancellation.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
