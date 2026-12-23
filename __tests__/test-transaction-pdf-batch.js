// Synthetic statement data only. No network or live bank accounts.
const assert = require('node:assert/strict');
require('../node_modules/sucrase/register');
const { readTransactionBatch, pdfState, importTransactionBatch } = require('../src/lib/transaction-pdf-batch');
const { readTransactionStatement } = require('../src/lib/transaction-statement-reader');
const active = { plaid_account_id: 'manual-demo', mask: '6789' };
const never = () => false;
const tx = (date, name = 'Deposit') => ({ date, amount_abs: 1.23, direction: 'in', name });
const doc = (name, rows, accountMask = '6789') => ({ name, rows, accountMask });
const read = files => readTransactionBatch(files, file => file, () => {}, never);
const ok = body => ({ ok: true, imported: body.rows.length, skipped_existing: 0 });
async function checkPnc() {
  const page = lines => lines.flatMap((line, index) => line.split('|').map((str, col) =>
    ({ str, x: 15 + col * 130, y: 720 - index * 16, w: str.length * 4 })));
  const preamble = page(['PNC Bank Business Checking', 'For the period 02/01/2025 to 02/28/2025', 'Primary account number: XX-XXXX-4567']);
  const sections = ['Balance Summary', 'Beginning|Deposits and|Checks and other|Ending',
    'balance|other additions|deductions|balance', '100.00|50.00|4.00|146.00',
    'Average ledger|Average collected', '120.00|120.00', 'Total|1|50.00|Total|1|4.00',
    'Daily Balance', 'Date|Ledger balance', '02/01|100.00', '02/06|146.00', 'Activity Detail',
    'Deposits and Other Additions', 'Date posted|Amount|Transaction description', '02/04|50.00|Deposit',
    'Checks and Other Deductions', 'Service Charges and Fees', 'Date|Transaction|Reference',
    'posted|Amount|description|number', '02/06|4.00|Service Charge Period Ending 01/31/2025'];
  const parse = lines => readTransactionStatement([preamble, page(lines), page(['Total For Services Used This Period 1.00'])]);
  const result = parse(sections);
  assert.equal(result.accountMask, '4567', result.error);
  assert.deepEqual(result.rows, [
    { date: '2025-02-04', name: 'Deposit', direction: 'in', amount_abs: 50 },
    { date: '2025-02-06', name: 'Service Charge Period Ending 01/31/2025', direction: 'out', amount_abs: 4 }
  ]);
  const flat = sections.slice();
  flat.splice(1, 2, 'Beginning balance|Deposits and other additions|Checks and other deductions|Ending balance');
  assert.deepEqual(parse(flat).rows, result.rows);
  // A verified quiet month has no Activity Detail. Its printed count, totals,
  // balances, account, period and pages must all be present and consistent.
  const quiet = ['PNC Bank', 'Business Checking', 'For the period 03/01/2025 to 03/31/2025',
    'Primary account number: XX-XXXX-4567', 'Page 1 of 2', ...sections.slice(0, 3),
    '146.00|0.00|0.00|146.00'];
  const end = ['Business Checking - continued|Page 2 of 2', 'Total|0|0.00|Total|0|0.00'];
  const empty = (a, b) => readTransactionStatement([page(a), page(b)]);
  const quietPdf = empty(quiet, end);
  assert.equal(quietPdf.noActivity, true, quietPdf.error);
  assert.equal(quietPdf.balanceCents, 14600);
  assert.equal(quietPdf.periodFrom, '2025-03-01');
  assert.equal(quietPdf.periodTo, '2025-03-31');
  assert.equal(quietPdf.rows.length, 0);
  for (const bad of [
    empty(quiet.slice(1), end), empty(quiet.filter(s => !s.startsWith('Primary')), end),
    empty(quiet.slice(0,-1).concat('146.00|3.00|3.00|146.00'), end),
    empty(quiet.slice(0,-1).concat('146.00|0.00|0.00|145.99'), end),
    empty(quiet, end.slice(0,1)), empty(quiet, end.concat('03/19|4.00|Withdrawal')),
    empty(quiet, [end[0], 'Total|1|0.00|Total|0|0.00']),
    empty(quiet, [end[0], 'Total|0|0.01|Total|0|0.00']),
    empty(quiet, ['Page 1 of 2', end[1]]), readTransactionStatement([page([...quiet, end[1]])])
  ]) assert.ok(bad.error && !bad.noActivity && !bad.rows.length);
  const account = { ...active, mask: '4567' };
  const queue = await read([{ ...quietPdf, name: 'March.pdf' }, { ...result, name: 'February.pdf' }]);
  assert.equal(pdfState(queue[1], null), 'No activity');
  assert.equal(pdfState(queue[1], account), 'No activity');
  assert.match(pdfState(queue[1], active), /Wrong account/);
  const sent = [];
  await importTransactionBatch(queue, account, b => { sent.push(b); return ok(b); }, () => {}, never);
  assert.deepEqual(sent.map(b => b.rows), [result.rows]);
  assert.equal(queue[1].chunks, undefined);
  for (const broken of [
    sections.slice(0, -1),
    sections.map(s => s.replace('100.00|50.00|4.00|146.00', '100.00|51.00|5.00|146.00')),
    sections.map(s => s.replace('Total|1|50.00', 'Total|2|50.00')),
    sections.map(s => s.replace('02/04|', '01/04/2025|')),
    sections.map(s => s.replace('4.00|146.00', '4.00|145.99')),
    sections.concat('Account number: XX-XXXX-4321')
  ]) assert.equal(parse(broken).rows.length, 0);
}
// Exercise the register's actual paged query, including its company and date restrictions.
async function checkHistory() {
  const source = require('node:fs').readFileSync(require.resolve('../src/components/BankTab.jsx'), 'utf8');
  const start = source.indexOf('const txns = [];', source.indexOf('const loadData = useCallback'));
  const end = source.indexOf('// Use the same signed-in Supabase client', start);
  assert.ok(start >= 0 && end > start);
  const load = new Function('supabase', '_activeBizScope', '_visFloor', 'US_WAVE_BUSINESS_ID',
    'return (async () => {' + source.slice(start, end) + 'return txns; })()');
  for (const company of ['KTC', 'NEXTRADE_BOOKS', 'RTM_BOOKS']) {
    const history = Array.from({ length: 1001 }, (_, i) => ({ id: i, account_id: i === 1000 ? 'new-account' : 'other' }));
    const supabase = { from(table) {
      assert.equal(table, 'bank_transactions');
      const filters = {};
      return {
        select() { return this; }, order() { return this; },
        eq(k, v) { filters[k] = v; return this; }, gte(k, v) { filters[k] = v; return this; },
        range(a, b) {
          assert.deepEqual(filters, { wave_business_id: company, posted_date: '2026-01-01' });
          return { data: history.slice(a, b + 1) };
        },
        limit(n) { return { data: history.slice(0, n) }; }
      };
    } };
    const loaded = await load(supabase, company, '2026-01-01', 'KTC');
    assert.equal(loaded.length, history.length, company);
    assert.equal(loaded.at(-1).account_id, 'new-account');
  }
}
async function test() {
  await checkPnc();
  const fs = require('node:fs');
  const news = fs.readFileSync(require.resolve('../src/components/WhatsNewWidget.jsx'), 'utf8');
  const page = fs.readFileSync(require.resolve('../src/app/page.jsx'), 'utf8');
  const history = news.slice(news.indexOf('export const BUILD_HISTORY = ['));
  const versions = [...history.matchAll(/^  \{ version: '([^']+)', date: '([^']+)'/gm)];
  assert.equal(versions[0][1], page.match(/\/\* (v55\.83-\S+) — newest build/)[1]);
  const ail = versions.findIndex(v => v[1] === 'v55.83-AIL');
  assert.ok(ail >= 0);
  assert.deepEqual(versions.slice(ail, ail + 2).map(v => v.slice(1)), [
    ['v55.83-AIL', '2026-12-23'], ['v55.83-AIH', '2026-12-23']
  ]);
  await checkHistory();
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
  const partial = await read([doc('long.pdf', rows)]);
  let halt = false;
  const putPart = item => { partial[0] = item; };
  await importTransactionBatch(partial, active, b => { halt = true; return ok(b); }, putPart, () => halt);
  assert.equal(partial[0].saving, false);
  assert.equal(partial[0].next, 1);
  assert.equal(partial[0].done, false);
  await importTransactionBatch(partial, active, b => { assert.equal(b.rows.length, 2); return ok(b); }, putPart, never);
  assert.equal(partial[0].imported, 1001);
  for (const [httpStatus, error, proceed] of [
    [409, 'Possible PDF/CSV overlap. Nothing saved.', true],
    [400, 'Every row failed validation. Check dates.', true],
    [409, 'Account removed', false], [401, 'Sign in', false], [500, 'Server error', false]
  ]) {
    const queue = await read([first, feb]);
    let count = 0;
    await importTransactionBatch(queue, active, b => ++count === 1 ? { ok: false, httpStatus, error } : ok(b),
      item => { queue[item.id] = item; }, never);
    assert.equal(count, proceed ? 2 : 1);
    assert.equal(queue[0].failure, error);
    assert.equal(!!queue[1].done, proceed);
  }
  console.log('Transaction batch checks passed for account selection, duplicate occurrences, exclusions, retries, chunking and cancellation.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
