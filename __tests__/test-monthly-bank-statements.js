const assert = require('node:assert/strict');
require('sucrase/register');

const {
  parseMaskedStatement, readMaskedStatementFile, verifyMaskedStatement, downloadText, reconciliation, statementToday,
} = require('../src/lib/monthly-bank-statement');
const { monthlyStatementRequest } = require('../src/lib/monthly-bank-statement-server');
const { projectIssuedStatement, archiveStatementPdf } = require('../src/lib/monthly-issued-statement');

function word(str, x, y) { return { str, x, y, w: str.length * 5 }; }
function right(str, x, y) { return word(str, x - str.length * 5, y); }
const printed = [word('PNC Bank', 50, 520), word('Currency: USD',50,500), word('Account number: XXXX0007',50,480),
  word('Statement period: 01/01/2025 to 01/31/2025',50,460),
  word('Posting Date',50,430), word('Transaction Description',115,430), right('Other Credits (+)',439,430), right('Other Debits (-)',598,430), right('Balance',749,430),
  word('Beginning Balance',115,405), right('100.00',749,405),
  word('01/12/2025',50,380), word('Synthetic confidential memo',115,380), right('5.50',439,380), right('105.50',749,380),
  word('Ending Balance',115,360), right('105.50',749,360)];
const typed = projectIssuedStatement([printed]);
assert.deepEqual(typed.lines, [['2025-01-12',550]]);
assert.equal(typed.issuer, 'pnc'); assert.equal(typed.opening,10000); assert.equal(typed.closing,10550);
assert.doesNotMatch(JSON.stringify(typed) + archiveStatementPdf(typed), /confidential memo|EmbeddedFile|\/Image/i);
assert.throws(() => projectIssuedStatement([[...printed,word('Account number: XXXX0008',50,540)]]));
assert.throws(() => projectIssuedStatement([[...printed,word('Routing provided',50,540)]]));
assert.throws(() => projectIssuedStatement([[...printed,word('TD Bank',50,540)]]));
assert.throws(() => projectIssuedStatement([printed.filter(item => !item.str.startsWith('Statement period'))]));

const accountId = '10000000-0000-4000-8000-000000000001';
const actor = '10000000-0000-4000-8000-000000000002';
const one = '10000000-0000-4000-8000-000000000003';
const two = '10000000-0000-4000-8000-000000000004';
const account = {
  id: accountId, last_four: '0007', currency: 'USD', confirmed_period: true,
  period_from: '2025-01-01', period_to: '2025-01-31',
};
const csv = 'month,currency,last_four,from,to,opening,closing,count\n2025-01,USD,0007,2025-01-01,2025-01-31,200.00,208.25,2\ndate,amount\n2025-01-09,10.00\n2025-01-26,-1.75\n';
const copy = parseMaskedStatement(csv);
const lines = [
  { id: one, date: '2025-01-09', amount: 1000 },
  { id: two, date: '2025-01-26', amount: -175 },
];
const ledger = { opening: 20000, complete: true, lines };
const period = { from: account.period_from, to: account.period_to };
const today = '2025-02-01';

assert.equal(downloadText(copy), csv);
for (const invalid of [
  csv.replace('0007', '123456789'),
  csv.replace('0007', '••••0007'),
  csv.replace('10.00', '10.00,extra'),
  csv.replace('10.00', '123456789'),
  csv.replace('USD', '=USD'),
  csv.replace('2025-01-09', '2025-01-32'),
  csv + '\u0000',
  '%PDF-1.7\n' + csv,
]) assert.throws(() => parseMaskedStatement(invalid), /masked statement/);
assert.throws(() => verifyMaskedStatement({ ...copy, originalName: 'example.pdf' }), /masked statement/);
assert.equal(statementToday(new Date('2025-02-01T03:30:00Z')), '2025-01-31');
assert.equal(reconciliation(copy, ledger, period, [], today).balanced, true);
assert.equal(reconciliation(copy, ledger, period, [], '2025-01-31').balanced, false);
assert.equal(reconciliation({ ...copy, count: 3 }, ledger, period, [], today).balanced, false);
assert.equal(reconciliation(copy, { ...ledger, opening: null }, period, [], today).balanced, false);
const wrong = reconciliation(copy, { ...ledger, opening: 20500 }, period, [], today);
assert.equal(wrong.openingDifference, '-500');
assert.equal(wrong.closingDifference, '-500');
const duplicates = { ...ledger, lines: [...lines, { id: actor, date: lines[0].date, amount: lines[0].amount }] };
assert.deepEqual(reconciliation(copy, duplicates, period, [], today).ambiguous, [0]);
const late = { ...ledger, lines: [{ ...lines[0], date: '2025-01-11' }, lines[1]] };
assert.equal(reconciliation(copy, late, period, [], today).balanced, false);
assert.equal(reconciliation(copy, late, period, [{ index: 0, id: one, reason: 'posting_date' }], today).balanced, true);

function fixture() {
  let saved = null;
  let activeLedger = structuredClone(ledger);
  let scope = [account];
  let events = [];
  const db = {
    async rpc(name, args) {
      if (name === 'monthly_bank_accounts') return { data: scope };
      if (name === 'monthly_bank_ledger') return { data: activeLedger };
      if (name === 'monthly_bank_statement_save') {
        if (args.p_expected !== (saved?.revision || 0)) return { data: false };
        saved = {
          account_id: args.p_account, revision: args.p_expected + 1, statement: structuredClone(args.p_copy),
          review: structuredClone(args.p_review), statement_version: args.p_version,
        };
        events.unshift({ revision: saved.revision, statement_version: args.p_version, actor: args.p_actor, action: args.p_action, detail: args.p_detail });
        return { data: true };
      }
      throw new Error('Unexpected RPC ' + name);
    },
    from(table) {
      const query = {
        select: () => query, eq: () => query, order: () => query, limit: () => query, in: () => query, or: () => query,
        maybeSingle: async () => ({ data: saved ? structuredClone(saved) : null }),
        then(resolve) {
          const data = table === 'monthly_bank_statement_audit' ? events :
            table === 'monthly_bank_statements' && saved ? [{ account_id: accountId, last_status: saved.review.lastStatus }] : [];
          return resolve({ data: structuredClone(data) });
        },
      };
      return query;
    },
  };
  const who = { db, profileId: actor, companies: ['nextrade'], superAdmin: true, payroll: true, privateAll: true };
  return {
    req(action, data, grants = {}) {
      return monthlyStatementRequest({ ...who, ...grants }, 'nextrade',
        { report: 'monthly_statements', company: 'nextrade', month: copy.month, action,
          ...(action === 'list' ? {} : { accountId }), ...data }, today);
    },
    changeLedger(value) { activeLedger = value; },
    hideAccount() { scope = []; },
    events: () => events,
  };
}

(async () => {
  assert.deepEqual(await readMaskedStatementFile(new Blob([csv], { type: 'text/csv' })), copy);
  assert.deepEqual(await readMaskedStatementFile(new Blob([csv.replaceAll('\n', '\r\n')])), copy);
  await assert.rejects(() => readMaskedStatementFile({
    type: 'application/pdf', size: 100, slice() { assert.fail('PDF header was read'); },
  }), /masked statement/);
  await assert.rejects(() => readMaskedStatementFile({
    type: '', size: 100, slice() { return new Blob(['%PDF-1.7']); }, arrayBuffer() { assert.fail('Disguised PDF body was read'); },
  }), /masked statement/);
  const f = fixture();
  assert.equal((await f.req('list')).body.accounts[0].status, 'Statement missing');
  assert.equal((await f.req('view', {}, { superAdmin: false, payroll: false })).status, 403);
  const noMatch = { superAdmin: false, ctx: { role: 'accountant', mp: { 'accountant.bank.nextrade': true, 'payments.match': true } } };
  assert.equal((await f.req('view', {}, noMatch)).body.canReview, false);
  assert.equal((await f.req('upload', { revision: 0, copy }, noMatch)).status, 403);
  const reviewer = { superAdmin: false, ctx: { role: 'accountant', mp: { 'accountant.statements.nextrade': true }, deny: {} } };
  assert.equal((await f.req('view', {}, reviewer)).body.canReview, true);
  const otherCompany = { superAdmin: false, ctx: { role: 'accountant', mp: { 'accountant.statements.ktc': true }, deny: {} } };
  const revoked = { superAdmin: false, ctx: { role: 'accountant', mp: { 'accountant.statements.nextrade': true }, deny: { 'accountant.statements.nextrade': true } } };
  assert.equal((await f.req('upload', { revision: 0, copy }, otherCompany)).status, 403);
  assert.equal((await f.req('upload', { revision: 0, copy }, revoked)).status, 403);
  assert.equal((await f.req('upload', { revision: 0, copy: { ...copy, lastFour: '4321' } })).status, 400);
  assert.equal((await f.req('upload', { revision: 0, copy }, reviewer)).body.revision, 1);
  assert.equal((await f.req('auto', { revision: 0 })).status, 409);
  assert.equal((await f.req('auto', { revision: 1 })).body.revision, 2);
  assert.equal((await f.req('view')).body.status, 'Balanced');
  assert.equal((await f.req('list')).body.accounts[0].status, 'Last review: Balanced');
  assert.equal((await f.req('auto', { revision: 2 })).body.unchanged, true);
  f.changeLedger(late);
  assert.equal((await f.req('view')).body.status, 'Recheck required');
  assert.equal((await f.req('match', { revision: 2, index: 0, ledgerId: one, reason: ['posting_date'] })).status, 400);
  assert.equal((await f.req('match', { revision: 2, index: 0, ledgerId: one, reason: 'posting_date' })).body.revision, 3);
  assert.equal((await f.req('view')).body.status, 'Balanced');
  assert.equal((await f.req('upload', { revision: 3, copy: { ...copy, count: 3 } })).body.revision, 4);
  assert.equal((await f.req('view')).body.status, 'Ready to reconcile');
  assert.equal((await f.req('exception', { revision: 4, reason: 'coverage_missing' })).body.revision, 5);
  const explained = (await f.req('view')).body;
  assert.equal(explained.status, 'Exception explained');
  assert.equal(explained.checks.balanced, false);
  assert.equal(explained.version, 2);
  assert.deepEqual(f.events().map(event => event.action), ['exception', 'replace', 'match', 'auto', 'upload']);
  assert(f.events().every(event => event.actor === actor));
  f.hideAccount();
  assert.equal((await f.req('view')).status, 403);
  assert.equal((await f.req('upload', { revision: 5, copy })).status, 403);
  console.log('Monthly statement validation, reconciliation and service workflow passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
