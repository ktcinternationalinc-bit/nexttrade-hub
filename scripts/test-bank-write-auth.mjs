import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { authorizeBankIdentity, bankSuperAdminIds, readBankJson, BankVisibilityError, bankVisibilityErrorResponse } from '../src/lib/bank-visibility.js';
import { assertPermission } from '../src/lib/server-permissions.js';
import * as matching from '../src/lib/payment-matching.js';
import { mapPlaidTransaction, supersededPendingIds } from '../src/lib/bank-ingest.js';

var SUPER = '11111111-1111-4111-8111-111111111111';
var STAFF = '22222222-2222-4222-8222-222222222222';
var PROFILE = '33333333-3333-4333-8333-333333333333';
var TXN = '44444444-4444-4444-8444-444444444444';
var ENV = { NEXT_PUBLIC_SUPABASE_URL: 'https://build-only.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon', SUPABASE_SERVICE_ROLE_KEY: 'test-service', HUB_SUPER_ADMIN_AUTH_USER_IDS: SUPER };
for (var key of Object.keys(ENV)) process.env[key] = ENV[key];

// Execute the real route with its imported dependencies injected. This avoids
// Next's server runtime and all live provider/database calls while preserving
// the route's actual authorization, action selection and write branches.
var source = readFileSync(new URL('../src/app/api/accounting/bank-write/route.js', import.meta.url), 'utf8')
  .replace(/^import .*\r?\n/gm, '')
  .replace(/export async function /g, 'async function ');
var build = new Function('NextResponse', 'createClient', 'assertPermission', 'authorizeBankIdentity', 'bankSuperAdminIds', 'readBankJson', 'BankVisibilityError', 'bankVisibilityErrorResponse',
  'classifyApplication', 'roundMoney', 'isPaymentVoid', 'bankAllocationStatus', 'summarizeBankAllocation', 'audit',
  'payrollBillScope', 'requestNamesPayroll', 'payrollFilteredDb', 'refusePending', source + '\nreturn {POST,GET};');

function fixture(options = {}) {
  var writes = [], checks = [], authCalls = [];
  const connection = options.connection && { ...options.connection };
  const accounts = (options.accounts || []).map(account => ({ ...account }));
  var db = {
    async rpc(name, args) {
      assert.equal(name, 'bank_visibility_profile_for_identity'); assert.equal(args.p_auth_user_id, options.super ? SUPER : STAFF);
      return { data: [{ profile_id: PROFILE, auth_user_id: args.p_auth_user_id }], error: null };
    },
    from(table) {
      checks.push(table);
      var filters = {}, patch = null;
      var query = {
        // Tax pack access (5 Dec 2026): the sign-in check's own role read (users.role) is part of the identity look-up, not a permission
        // check — kept out of `checks` so the assertions below still list only the permission reads (changed on purpose).
        select(cols) { if (table === 'users' && cols === 'role') { checks.pop(); } return query; }, eq(key, value) { filters[key] = value; return query; }, limit() { return query; },
        is(key, value) { filters[key] = value; return query; }, order() { return query; }, gt() { return query; },
        in() { return query; }, or() { return query; }, maybeSingle() { return query; },
        update(value) { patch = value; return query; },
        then(resolve, reject) {
          var data;
          if (table === 'users') { assert.equal(filters.id, PROFILE); data = [{ id: PROFILE, role: 'viewer' }]; }
          else if (table === 'module_permissions') { assert.equal(filters.user_id, PROFILE); data = (options.permissions || []).map(function (p) { return { module_name: p, has_access: true }; }); }
          else if (table === 'bank_connections') {
            if (patch) {
              writes.push({ table, filters, patch });
              Object.assign(connection, patch);
            }
            data = patch ? [connection] : connection;
          }
          else if (table === 'plaid_accounts') {
            const account = accounts.find(row => row.plaid_account_id === filters.plaid_account_id);
            if (patch && account) {
              writes.push({ table, filters, patch });
              Object.assign(account, patch);
            }
            data = patch ? (account ? [account] : []) : filters.plaid_account_id ? account : accounts;
          }
          else if (table === 'bank_transactions') {
            if (patch) { writes.push({ table, filters, patch }); data = [{ id: TXN, ...patch }]; }
            else if (connection) data = options.transaction ? [options.transaction] : [];
            else data = [{ id: TXN, category_status: 'unreviewed', wave_transaction_id: null, wave_account_id: null }];
          } else if (connection && ['payment_matches', 'accounting_invoice_payments', 'bank_transaction_splits', 'unapplied_deposits', 'customer_credits', 'vendor_bill_payments', 'wire_packages', 'rtm_bank_reconciliations'].includes(table)) {
            data = options[table] || [];
          } else throw new Error('Unexpected table ' + table);
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  function createClient(url, key) {
    assert.equal(url, ENV.NEXT_PUBLIC_SUPABASE_URL);
    if (key === ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY) return { auth: { async getUser(token) {
      authCalls.push(token);
      return { data: { user: token === 'valid-session' ? { id: options.super ? SUPER : STAFF } : null }, error: token === 'valid-session' ? null : { message: 'invalid' } };
    } } };
    assert.equal(key, ENV.SUPABASE_SERVICE_ROLE_KEY); return db;
  }
  var route = build({ json: function (body, init) { return Response.json(body, init); } }, createClient, assertPermission, authorizeBankIdentity, bankSuperAdminIds, readBankJson,
    BankVisibilityError, bankVisibilityErrorResponse, matching.classifyApplication, matching.roundMoney, matching.isPaymentVoid, matching.bankAllocationStatus, matching.summarizeBankAllocation, async () => {},
    async () => ({ canSeeLines: true }), () => false, db => db, async () => ({ ok: true }));
  return { route, writes, checks, authCalls };
}
function request(body, headers = {}) {
  return new Request('https://hub.example/api/accounting/bank-write', { method: 'POST', headers: {
    Origin: 'https://hub.example', 'Content-Type': 'application/json', Authorization: 'Bearer valid-session', ...headers,
  }, body: JSON.stringify(body) });
}
function classify(actor = PROFILE) { return { action: 'classify', user_id: actor, bank_transaction_id: TXN, patch: { classification: 'other_expense' } }; }

test('bank writes reject an invalid login before reading or mutating banking records', async function () {
  var f = fixture({ permissions: ['bank.classify'] });
  assert.equal((await f.route.POST(request(classify(), { Authorization: 'Bearer forged' }))).status, 401);
  assert.deepEqual(f.checks, []); assert.deepEqual(f.writes, []);
});

test('a forged body actor is rejected before permission or transaction mutation', async function () {
  var f = fixture({ permissions: ['bank.classify'] });
  var response = await f.route.POST(request(classify(SUPER)));
  assert.equal(response.status, 403); assert.equal((await response.json()).ok, false);
  assert.deepEqual(f.writes, []); assert.deepEqual(f.checks, []);
});

test('valid non-balance staff can classify with the existing classification grant', async function () {
  var f = fixture({ permissions: ['bank.classify'] });
  var response = await f.route.POST(request(classify()));
  assert.equal(response.status, 200); assert.equal((await response.json()).row.classification, 'other_expense');
  assert.deepEqual(f.writes, [{ table: 'bank_transactions', filters: { id: TXN }, patch: { classification: 'other_expense', updated_by: PROFILE } }]);
  assert.equal(f.checks.some(function (t) { return /visibility|balance_permissions/.test(t); }), false);
});

test('matching permission remains sufficient for operational review status without balance access', async function () {
  var f = fixture({ permissions: ['payments.match'] });
  var response = await f.route.POST(request({ action: 'set_status', user_id: PROFILE, bank_transaction_id: TXN, status: 'ignored' }));
  assert.equal(response.status, 200); assert.equal((await response.json()).ok, true);
  assert.equal(f.writes[0].patch.review_status, 'ignored'); assert.equal(f.writes[0].patch.updated_by, PROFILE);
});

test('staff without the action permission cannot mutate, regardless of body identity', async function () {
  var f = fixture();
  assert.equal((await f.route.POST(request(classify()))).status, 403);
  assert.deepEqual(f.writes, []); assert.deepEqual(f.checks, ['users', 'module_permissions']);
});

test('verified super-admin Auth ID authorizes operations even with a legacy viewer role', async function () {
  var f = fixture({ super: true });
  assert.equal((await f.route.POST(request(classify()))).status, 200);
  assert.equal(f.writes[0].patch.updated_by, PROFILE);
  assert.equal(f.checks.includes('users'), false); assert.equal(f.checks.includes('module_permissions'), false);
});

test('the Auth UUID may be supplied by legacy clients but audit still uses the mapped profile', async function () {
  var f = fixture({ permissions: ['bank.classify'] });
  assert.equal((await f.route.POST(request(classify(STAFF)))).status, 200);
  assert.equal(f.writes[0].patch.updated_by, PROFILE);
});

test('cross-site writes are rejected before verification or mutation', async function () {
  var f = fixture({ permissions: ['bank.classify'] });
  assert.equal((await f.route.POST(request(classify(), { Origin: 'https://attacker.example' }))).status, 403);
  assert.deepEqual(f.authCalls, []); assert.deepEqual(f.writes, []);
});

const CONNECTION = { id: TXN, status: 'active', wave_business_id: 'company-a', institution_name: 'Test Bank' };
const removal = { action: 'archive_connection', connection_id: CONNECTION.id };

test('classification permission alone cannot inspect or delete bank links', async () => {
  const f = fixture({ permissions: ['bank.classify'], connection: CONNECTION });
  assert.equal((await f.route.POST(request(removal))).status, 403);
  assert.equal(f.checks.includes('bank_connections'), false);
});

test('a whole bank link shared by multiple companies cannot be deleted', async () => {
  const f = fixture({
    permissions: ['bank.connections'], connection: CONNECTION,
    accounts: [{ plaid_account_id: 'a' }, { plaid_account_id: 'b', wave_business_id: 'company-b' }]
  });
  const response = await f.route.POST(request(removal));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /multiple companies/);
  assert.deepEqual(f.writes, []);
});

test('removing account 6338 from RTM warns about its categorized activity and leaves KTC linked', async () => {
  const f = fixture({
    permissions: ['bank.connections'], connection: { ...CONNECTION, wave_business_id: 'rtm' },
    accounts: [
      { plaid_account_id: 'rtm-account', wave_business_id: 'rtm', mask: '6338' },
      { plaid_account_id: 'ktc-account', wave_business_id: 'ktc', mask: '6338' }
    ],
    transaction: { id: TXN, classification: 'freight' }
  });
  const unlink = { action: 'unlink_account_company', connection_id: CONNECTION.id, plaid_account_id: 'rtm-account', wave_business_id: 'rtm' };
  assert.equal((await f.route.POST(request({ ...unlink, plaid_account_id: 'ktc-account' }))).status, 409);
  const response = await f.route.POST(request(unlink));
  assert.equal(response.status, 409);
  const preview = await response.json();
  assert.equal(preview.has_activity, true);
  assert.equal(preview.mask, '6338');
  assert.deepEqual(preview.companies, ['rtm']);
  assert.deepEqual(f.writes, []);
  assert.equal((await f.route.POST(request({ ...unlink, confirmation: preview.confirmation }))).status, 200);
  assert.deepEqual(f.writes, [{
    table: 'plaid_accounts',
    filters: { connection_id: CONNECTION.id, plaid_account_id: 'rtm-account', wave_business_id: 'rtm' },
    patch: { excluded_wave_business_id: 'rtm' }
  }]);
});

test('deleting a company-specific bank link warns about categorized activity and preserves transaction rows', async () => {
  const f = fixture({
    permissions: ['bank.connections'],
    connection: CONNECTION,
    accounts: [{ plaid_account_id: 'a' }],
    transaction: { id: TXN, classification: 'freight' }
  });
  const response = await f.route.POST(request(removal));
  assert.equal(response.status, 409);
  const preview = await response.json();
  assert.equal(preview.has_activity, true);
  assert.deepEqual(preview.companies, ['company-a']);
  assert.deepEqual(f.writes, []);
  assert.equal((await f.route.POST(request({ ...removal, confirmation: preview.confirmation }))).status, 200);
  assert.deepEqual(f.writes, [{
    table: 'bank_connections',
    filters: { id: CONNECTION.id, status: 'active', wave_business_id: 'company-a' },
    patch: { status: 'archived' }
  }]);
});

test('new payment matches invalidate a previous bank link deletion confirmation', async () => {
  const payments = [];
  const f = fixture({
    permissions: ['bank.connections'], connection: CONNECTION,
    transaction: { id: TXN }, payment_matches: payments
  });
  const preview = await (await f.route.POST(request(removal))).json();
  assert.equal(preview.has_activity, false);
  payments.push({ bank_transaction_id: TXN, voided: false });
  const response = await f.route.POST(request({ ...removal, confirmation: preview.confirmation }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).has_activity, true);
  assert.deepEqual(f.writes, []);
});

test('Plaid sync skips the RTM copy of 6338 and still imports the KTC copy', async () => {
  const source = readFileSync(new URL('../src/app/api/plaid/transactions/route.js', import.meta.url), 'utf8')
    .replace(/^import .*\r?\n/gm, '')
    .replace(/^export /gm, '');
  const saved = [];
  let settledAccounts;
  const connection = { ...CONNECTION, wave_business_id: 'rtm' };
  const accounts = [
    { plaid_account_id: 'rtm-account', wave_business_id: 'rtm', excluded_wave_business_id: 'rtm' },
    { plaid_account_id: 'ktc-account', wave_business_id: 'ktc' }
  ];
  const db = {
    from(table) {
      const query = {
        select: () => query, eq: () => query, like: () => query, in: () => query,
        gte: () => query, lte: () => query, limit: () => query, update: () => query,
        single: () => ({ data: connection }),
        upsert(rows) {
          if (table === 'bank_transactions') saved.push(...rows);
          return { error: null };
        },
        then(resolve) {
          return Promise.resolve({ data: table === 'plaid_accounts' ? accounts : [], error: null }).then(resolve);
        }
      };
      return query;
    }
  };
  const fetch = async () => Response.json({
    total_transactions: 2,
    accounts: accounts.map(a => ({ account_id: a.plaid_account_id, mask: '6338' })),
    transactions: accounts.map(a => ({
      transaction_id: 'txn-' + a.plaid_account_id, account_id: a.plaid_account_id, date: '2026-11-04', amount: 100
    }))
  });
  const post = new Function(
    'authorizePlaidOperation', 'plaidJson', 'plaidError', 'readBankJson', 'projectPlaidAccountMetadata',
    'mapPlaidTransaction', 'supersededPendingIds', 'hubNewestForConnection', 'accountTwins',
    'autoTwinCheck', 'autoMatchSentWires', 'oldestPendingDate', 'settlePendingLines', 'settlementWarning',
    'runRulesAndRecord', 'fetch', source + '\nreturn POST;'
  )(
    async () => ({ db }), Response.json.bind(Response), error => { throw error; }, req => req.json(), () => [],
    mapPlaidTransaction, supersededPendingIds, async () => ({}), async () => ({}), async () => null, async () => null,
    async () => null, async (_db, options) => { settledAccounts = options.accountIds; return null; },
    () => null, async () => null, fetch
  );
  const response = await post(request({ connection_id: connection.id }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).synced, 1);
  assert.deepEqual(saved.map(row => [row.account_id, row.wave_business_id]), [['ktc-account', 'ktc']]);
  assert.deepEqual(settledAccounts, ['ktc-account']);
});

test('RTM history can be hidden and restored without changing the feed or transactions', async () => {
  const f = fixture({
    permissions: ['bank.connections'], connection: { ...CONNECTION, wave_business_id: 'RTM_BOOKS' },
    accounts: [{ plaid_account_id: 'a', wave_business_id: 'RTM_BOOKS', excluded_wave_business_id: 'RTM_BOOKS', hide_unlinked_transactions: false }],
    transaction: { id: TXN, company_category: 'freight' }
  });
  const scope = {
    action: 'unlinked_history_visibility', wave_business_id: 'RTM_BOOKS',
    connection_id: CONNECTION.id, plaid_account_id: 'a'
  };
  const hide = { ...scope, hide_transactions: true };
  const warning = await (await f.route.POST(request(hide))).json();
  assert.equal(warning.has_activity, true);
  assert.deepEqual(f.writes, []);
  assert.equal((await f.route.POST(request({ ...hide, confirmation: warning.confirmation }))).status, 200);
  const show = { ...scope, hide_transactions: false };
  const preview = await (await f.route.POST(request(show))).json();
  assert.equal((await f.route.POST(request({ ...show, confirmation: preview.confirmation }))).status, 200);
  assert.deepEqual(f.writes.map(write => [write.table, write.patch]), [
    ['plaid_accounts', { hide_unlinked_transactions: true }],
    ['plaid_accounts', { hide_unlinked_transactions: false }]
  ]);
});

test('RTM transaction paging filters hidden accounts before reading rows and preserves rows with no account', async () => {
  const source = readFileSync(new URL('../src/app/api/accounting/company-books/route.js', import.meta.url), 'utf8');
  const pageLines = new Function('LINE_COLS', 'NEXTRADE_COMPANY_ID',
    source.slice(source.indexOf('async function pageLines('), source.indexOf('async function loadCats(')) + '\nreturn pageLines;'
  )('id, account_id', 'NEXTRADE_BOOKS');
  const filters = [];
  const db = { from(table) {
    const query = {
      select: () => query, order: () => query, gte: () => query, lte: () => query,
      eq(key, value) { filters.push([table, key, value]); return query; },
      or(value) { filters.push([table, 'or', value]); return query; },
      range() {
        filters.push([table, 'range']);
        return { data: table === 'plaid_accounts' ? [{ plaid_account_id: 'old-rtm' }] : [] };
      }
    };
    return query;
  } };
  await pageLines(db, 'RTM_BOOKS', '2026-01-01', '2026-12-03', false);
  assert.deepEqual(filters, [
    ['plaid_accounts', 'excluded_wave_business_id', 'RTM_BOOKS'],
    ['plaid_accounts', 'hide_unlinked_transactions', true],
    ['plaid_accounts', 'range'],
    ['bank_transactions', 'wave_business_id', 'RTM_BOOKS'],
    ['bank_transactions', 'or', 'review_status.is.null,review_status.neq.duplicate'],
    ['bank_transactions', 'or', 'account_id.is.null,account_id.not.in.("old-rtm")'],
    ['bank_transactions', 'range']
  ]);
  filters.length = 0;
  await pageLines(db, 'NEXTRADE_BOOKS', '2026-01-01', '2026-12-03', false);
  assert.equal(filters.some(([table]) => table === 'plaid_accounts'), false);
});
