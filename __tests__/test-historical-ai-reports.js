const assert = require('node:assert/strict');
const path = require('node:path');
require('sucrase/register');
const { FakeDb } = require('./fake-supabase');
const { normaliseGradeFlow } = require('../src/lib/canada-history-feed-server');
const { historicalDigest, normalizeNextradeLedger, verifyNextradeLedger } = require('../src/lib/nextrade-historical-ledger.mjs');

function mock(relative, value) {
  const id = require.resolve(path.join(__dirname, '..', relative));
  require.cache[id] = { id, filename: id, loaded: true, exports: value };
}

const db = new FakeDb();
let caller = { userId: 'verified' };
let isSuper = true;
let modelInput;
let completedTool;
const today = '2026-12-03';
const archive = {
  ok: true, loaded: true, decisions: [],
  shipments: [
    { release_no: '1001-10', ship_date: '2023-01-15', customer: 'MAA KIRPA', weight_lb: 100 },
    { release_no: '1001-10', ship_date: '2023-01-15', customer: 'FZG', weight_lb: 50 },
    { release_no: '1001-30', ship_date: '2023-01-15', customer: 'Abu Fasif', weight_lb: 1500 },
  ],
  receipts: [
    { entry_kind: 'opening', entry_date: '2023-08-01', goods_name: 'Paper', weight_lb: 999 },
    { entry_kind: 'received', entry_date: '2023-12-31', goods_name: 'Seconds', weight_lb: 100 },
    { entry_kind: 'received', entry_date: '2024-01-15', goods_name: 'Seconds', weight_lb: 33 },
  ],
};
const flow = {
  state: 'ok', source: 'nextrade-live', first_in: '2023-11-14',
  rows_in: [{ type: 'Seconds', grade: 'Seconds Canada', warehouse: 'Canada', ym: '2024-01', lb: 150 }],
  texas_rows_in: [{ grade: 'Thirds', warehouse: 'Houston', ym: '2024-01', lb: 50 }],
};
mock('src/lib/canada-history-server.js', { readArchive: async () => archive });
mock('src/lib/canada-history-feed-server.js', { readGradeFlow: async () => flow });
mock('src/lib/verified-caller.js', { verifiedCaller: async () => caller });
mock('src/lib/payroll-bills.js', {
  payrollBillScope: async () => ({ isSuper }), payrollFilteredDb: source => source, requestNamesPayroll: () => false,
});
mock('src/lib/revenue-visibility.js', { revenueScope: async () => ({ canSee: true }) });
mock('src/lib/et-time.js', { todayET: () => today });
const supabaseModule = require.resolve('@supabase/supabase-js');
require.cache[supabaseModule] = { id: supabaseModule, filename: supabaseModule, loaded: true, exports: { createClient: () => db } };

const { runHistoricalReport } = require('../src/lib/historical-report-server');
const { POST } = require('../src/app/api/ai/reports/route');
function call(body) {
  return POST(new Request('http://fixture/api/ai/reports', { method: 'POST', body: JSON.stringify(body) }));
}
function run(template, filters = {}) {
  return runHistoricalReport(db, { template, ...filters }, today);
}

const ntCompany = 'NEXTRADE_BOOKS';
db.t.nexttrade_orders = [
  { id: 'order1', release_number: '1001-10', shipped_date: '2023-01-15', customer_name: 'FZG', qty_seconds: 10000 },
  { id: 'order2', release_number: '1002-20', shipped_date: '2024-04-10', customer_name: 'FZG', qty_seconds: 250, qty_thirds: 0, qty_paper: 0 },
  { id: 'order3', release_number: '1002-21', shipped_date: '2024-04-20', customer_name: 'Elite', qty_seconds: 0, qty_thirds: 0, qty_paper: 0 },
];
db.t.accounting_invoices = [
  { id: 'usd', accounting_customer_id: 'customer', currency: 'USD', record_status: 'active', wave_business_id: 'ktc', invoice_number: 'A' },
  { id: 'other', accounting_customer_id: 'customer', currency: 'CAD', record_status: 'active', wave_business_id: 'ktc', invoice_number: 'B' },
];
db.t.accounting_customers = [{ id: 'customer', company_name: 'FZG' }];
db.t.accounting_invoice_payments = [
  { id: 'pa', accounting_invoice_id: 'usd', payment_date: '2024-07-01', amount: 10.52, wave_payment_id: 'wave-one', voided: false },
  { id: 'pb', accounting_invoice_id: 'usd', payment_date: '2024-07-01', amount: 10.52, wave_payment_id: 'wave-one', voided: false },
  { id: 'pc', accounting_invoice_id: 'usd', payment_date: '2024-07-02', amount: 100, voided: true },
  { id: 'pd', accounting_invoice_id: 'other', payment_date: '2024-07-03', amount: 100, voided: false },
];
db.t.company_categories = [
  { id: 'rent', company_id: ntCompany, key: 'rent', label: 'Rent', kind: 'expense' },
  { id: 'fees', company_id: ntCompany, key: 'management_fees', label: 'Management fees', kind: 'expense' },
  { id: 'returned', company_id: ntCompany, key: 'returned_checks', label: 'Returned Checks', kind: 'expense' },
];
db.t.bank_transactions = [
  { id: 'bank-old', wave_business_id: ntCompany, date: '2026-05-31', direction: 'out', amount_abs: 100, iso_currency: 'USD', company_category: 'rent' },
  { id: 'bank-one', wave_business_id: ntCompany, date: '2026-06-01', direction: 'out', amount_abs: 100, iso_currency: 'USD', company_category: 'rent', name: 'Fixture expense' },
  { id: 'bank-two', wave_business_id: ntCompany, date: '2026-06-02', direction: 'out', amount_abs: 40, iso_currency: 'USD', company_category: 'rent', transfer_group_id: 'transfer' },
  { id: 'bank-return', wave_business_id: ntCompany, date: '2026-06-01', direction: 'out', amount_abs: 500, iso_currency: 'USD', company_category: 'returned_checks' },
];
db.t.company_bill_links = [{ id: 'link', company_id: ntCompany, source_bank_transaction_id: 'bank-one', status: 'active', bill_id: 'bill' }];
db.t.nextrade_bill_category_splits = [{ transaction_id: 'bank-one', bill_id: 'bill', allocations: [{ category: 'rent', cents: 6000 }, { category: 'management_fees', cents: 4000 }] }];

(async () => {
  const rawWarehouse = {
    ok: true, source: 'nextrade-live', generated_at: '2024-02-01T00:00:00Z',
    grades: [{ id: 1, grade_name: 'Seconds Canada' }, { id: 2, grade_name: 'Thirds' }],
    warehouses: [{ id: 1, name: 'Canada' }, { id: 2, name: 'San Antonio' }],
    inbound: [{ cgt_id: 1, warehouse_id: 1, ym: '2024-01', lb: 150 }, { cgt_id: 2, warehouse_id: 2, ym: '2024-01', lb: 50 }],
    outbound: [], bounds: { first_in: '2023-11-14', last_in: '2024-01-31', first_out: '2023-11-14', last_out: '2024-01-31' },
  };
  const liveConfig = { source: 'nextrade-live', host: 'nextradeindustries.com' };
  assert.equal(normaliseGradeFlow(rawWarehouse, liveConfig).texas_rows_in, undefined);
  assert.equal(normaliseGradeFlow(rawWarehouse, liveConfig, { includeTexas: true }).texas_rows_in[0].lb, 50);
  const weight = await run('customers_weight', { period: 'overall' });
  assert.deepEqual(weight.rows.map(row => [row.label, row.amount, row.items.length]), [['MAA KIRPA / FZG', 400, 2]]);
  const shipments = await run('customers_shipments', { period: 'overall', warehouse: 'Texas' });
  assert.equal(shipments.rows.length, 2);
  assert.equal(shipments.rows.every(row => row.amount === 1), true);
  assert.equal((await run('customers_shipments', { group_filter: 'FZG' })).rows.every(row => row.label === 'MAA KIRPA / FZG'), true);
  const paid = await run('customers_paid', { period: 'month' });
  assert.deepEqual(paid.rows.map(row => [row.period, row.amount]), [['2024-07', 10.52]]);

  const inbound = await run('inbound_products', { date_to: '2024-12-31' });
  assert.deepEqual(inbound.rows.map(row => [row.warehouse, row.amount, row.yearChange]), [['Canada', 100, null], ['Canada', 150, 50], ['Texas', 50, null]]);
  flow.rows_in.push({ type: 'Seconds', grade: 'Seconds Canada', warehouse: 'Canada', ym: '2023-11', lb: 20 });
  const archiveGap = await run('inbound_products', { date_from: '2023-11-01', date_to: '2023-11-30' });
  assert.equal(archiveGap.rows[0].amount, 20);
  flow.rows_in.pop();
  const partial = await run('inbound_products', { date_from: '2024-01-10', date_to: '2024-01-20' });
  assert.deepEqual(partial.rows.map(row => row.amount), [33]);
  assert.equal(inbound.familyRows[1].combined, 150);
  const expenses = await run('nextrade_expenses');
  assert.deepEqual(expenses.rows.map(row => [row.label, row.amount, row.items[0].source]), [['Rent', 60, 'NexTrade bank allocation']]);
  assert.match(expenses.notes.join(' '), /coverage before June 1, 2026 is unavailable/);
  const csv = Buffer.from([
    'Account Transactions', 'Nextrade LLC', 'Date Range: 2021-01-01 to 2026-06-01', 'Report Type: Cash Basis (Paid)',
    'ACCOUNT NUMBER,DATE,DESCRIPTION,DEBIT (In Business Currency),CREDIT (In Business Currency),BALANCE (In Business Currency)',
    ',Rent Expense,,,,', 'Starting Balance,,,,,0.00', ',2026-05-30,"rent, part 1\nwith newline",100.00,,100.00',
    ',2026-05-31,Refund,,20.00,80.00', ',2026-06-01,Rent,40.00,,120.00',
    'Totals and Ending Balance,,,140.00,20.00,120.00', 'Balance Change,,,120.00,,',
    ',KTC Management Fees,,,,', 'Starting Balance,,,,,0.00', ',2026-05-29,Fee,50.00,,50.00',
    'Totals and Ending Balance,,,50.00,0.00,50.00', 'Balance Change,,,50.00,,',
  ].join('\r\n'));
  const normalized = normalizeNextradeLedger(csv);
  assert.deepEqual(normalized.entries.map(entry => entry.cents), [10000, -2000]);
  assert.throws(() => normalizeNextradeLedger(Buffer.from(csv.toString().replace('140.00', '141.00'))), /do not reconcile/);
  assert.throws(() => normalizeNextradeLedger(Buffer.from(csv.toString().replace('Nextrade LLC', 'Other company'))), /Choose the NexTrade/);
  const snapshot = Buffer.from(JSON.stringify(normalized));
  const pin = historicalDigest(snapshot);
  assert.throws(() => verifyNextradeLedger(snapshot, '0'.repeat(64)), /checksum/);
  process.env.NEXTRADE_LEDGER_SHA256 = pin;
  db.t.hub_historical_report_sources = [{ kind: 'nextrade_wave_cash_basis', sha256: pin, payload: snapshot.toString('utf8') }];
  const combined = await run('nextrade_expenses', { date_from: '2026-05-30', date_to: '2026-06-01' });
  assert.deepEqual(combined.rows.map(row => [row.amount, row.items.map(item => item.date)]), [[80, ['2026-05-30', '2026-05-31']], [60, ['2026-06-01']]]);
  const byCategory = await run('nextrade_expenses', { date_from: '2026-05-30', date_to: '2026-06-01', period: 'overall' });
  assert.deepEqual(byCategory.rows.map(row => [row.label, row.amount]), [['Rent', 140]]);
  const bridged = await (await call({ historical_report: { template: 'nextrade_expenses', date_from: '2026-05-30', date_to: '2026-06-01' } })).json();
  assert.deepEqual(bridged.historical_reports[0], combined);
  assert.match((await run('customers_weight', { date_from: '2024-02-30' })).error, /valid date range/);
  assert.match((await run('customers_paid', { warehouse: 'Texas' })).error, /Warehouse filtering/);
  db.fail.accounting_invoice_payments = { select: 'offline' };
  await assert.rejects(() => run('customers_paid'), /could not be read/);
  delete db.fail.accounting_invoice_payments;

  const templateBody = { historical_report: { template: 'customers_paid' } };
  caller = { error: 'Sign in', status: 401 };
  assert.equal((await call(templateBody)).status, 401);
  caller = { userId: 'verified' };
  isSuper = false;
  assert.equal((await call({ ...templateBody, user_id: 'pretend-admin' })).status, 403);
  isSuper = true;
  delete process.env.ANTHROPIC_API_KEY;
  const direct = await (await call(templateBody)).json();
  assert.equal(direct.historical_reports[0].rows[0].amount, 10.52);

  process.env.ANTHROPIC_API_KEY = 'fixture-key';
  let toolInput = templateBody.historical_report;
  global.fetch = async (url, request) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    const data = JSON.parse(request.body);
    if (data.messages.length === 1) {
      modelInput = data.tools;
      return Response.json({ content: [{ type: 'tool_use', id: 'tool', name: 'historical_report', input: toolInput }] });
    }
    completedTool = JSON.parse(data.messages.at(-1).content[0].content);
    return Response.json({ content: [{ type: 'text', text: 'Fixture answer' }] });
  };
  const chat = await (await call({ question: 'Who paid the most each year?' })).json();
  assert.equal(modelInput.some(tool => tool.name === 'historical_report'), true);
  assert.equal(completedTool.rows[0].amount, 10.52);
  assert.equal('items' in completedTool.rows[0], false);
  assert.deepEqual(chat.historical_reports, direct.historical_reports);
  toolInput = { template: 'nextrade_expenses', date_from: '2026-05-30', date_to: '2026-06-01' };
  const expenseChat = await (await call({ question: 'Show my NexTrade expenses spanning May and June' })).json();
  assert.deepEqual(expenseChat.historical_reports, bridged.historical_reports);
  assert.deepEqual(completedTool.rows.map(row => row.amount), [80, 60]);
  isSuper = false;
  const denied = await (await call({ question: 'Show a historical report' })).json();
  assert.equal(modelInput.some(tool => tool.name === 'historical_report'), false);
  assert.equal(completedTool.permission_denied, true);
  assert.deepEqual(denied.historical_reports, []);
  console.log('Historical report fixture checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
