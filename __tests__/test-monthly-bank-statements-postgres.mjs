import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const upstreamFixture = `
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create function public.hub_caller_is_super_admin() returns boolean language sql stable as
      $$ select coalesce(current_setting('test.archive_admin',true),'') = 'yes' $$;
    create table public.module_permissions (id uuid primary key default gen_random_uuid(), user_id uuid, module_name text not null, has_access boolean, unique(user_id,module_name));
    grant select, insert, update on public.module_permissions to authenticated,service_role;
    create schema wave_history;
    create schema clickbooks_us;
    create table public.bank_connections (id uuid primary key, institution_name text);
    create table public.plaid_accounts (
      id uuid, mask text, iso_currency text, wave_business_id text, type text, is_private boolean,
      plaid_account_id text, excluded_wave_business_id text, hide_unlinked_transactions boolean, connection_id uuid
    );
    create table public.bank_transactions (
      id uuid, wave_business_id text, account_id text, posted_date date, date date,
      amount_abs numeric(14,2), direction text, pending boolean, review_status text, iso_currency text
    );
    create table wave_history.imports (business_id text, month_start date, revision int, currency text, is_current bool);
    create table wave_history.entries (
      business_id text, month_start date, revision int, source_row int, posted_date date,
      account_key text, debit_minor bigint, credit_minor bigint
    );
    create table wave_history.entry_details (business_id text, month_start date, revision int, source_row int, wave_transaction_id text);
    create table wave_history.date_overrides (business_id text, wave_transaction_id text, counts_on date);
    create table wave_history.account_refiles (business_id text, from_account_key text, to_account_key text, wave_transaction_id text);
    create table wave_history.excluded_transactions (business_id text, wave_transaction_id text);
    create table wave_history.cash_imports (id bigint, company text, basis text, currency text);
    create table wave_history.cash_entries (import_id bigint, source_row int, posted_date date, account_key text, debit_minor bigint, credit_minor bigint);
    create table wave_history.ktc_bank_month_reconciliations (
      account_mask text, month_start date, opening_cents bigint, closing_cents bigint, source_count int,
      deposits_cents bigint, withdrawals_cents bigint, verified_at timestamptz
    );
    create function public.tax_pack_archive_reconciliations(date,date) returns jsonb language sql as
      $$ select '[]'::jsonb $$;
    create table clickbooks_us.books (id uuid, wave_business_id text, currency text);
    create table clickbooks_us.accounts (id uuid, book_id uuid, account_type text, is_bank_sensitive bool, needs_review bool);
    create table clickbooks_us.bank_ledger_map (book_id uuid, account_id uuid, provider_account_id text, reviewed bool);
    create table clickbooks_us.journal_lines (book_id uuid, journal_id uuid, account_id uuid, debit_cents bigint, credit_cents bigint);
    create table clickbooks_us.journals (id uuid, book_id uuid, status text, entry_date date, source_kind text);
    -- Exercise the hosted defaults for newly created public tables; the migration must narrow them.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
`;

async function run() {
const require = createRequire(path.resolve(process.env.PGLITE_DIR || '.', 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const db = new PGlite();
const id = '10000000-0000-4000-8000-000000000001';
const historical = '10000000-0000-4000-8000-000000000002';
const privateId = '10000000-0000-4000-8000-000000000003';
const actor = '10000000-0000-4000-8000-000000000004';
const ktc = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const transaction = '10000000-0000-4000-8000-000000000005';
const archiveId = '10000000-0000-4000-8000-000000000006';
const statementOnly = '10000000-0000-4000-8000-000000000008';
const repeatedMask = '10000000-0000-4000-8000-000000000009';
const clearedFeedMask = '10000000-0000-4000-8000-000000000010';

try {
  await db.exec(upstreamFixture);
  const migration = fs.readFileSync('sql/monthly-bank-statements.sql', 'utf8');
  await db.exec(migration);
  await db.exec(migration);
  const rows = async (statement, params) => (await db.query(statement, params)).rows;
  await db.query('insert into public.bank_connections values ($1, $2)', [id, 'PNC Bank']);
  await db.query(`insert into public.plaid_accounts (id,mask,iso_currency,wave_business_id,type,is_private,plaid_account_id)
    values ($1,'0007','USD','RTM_BOOKS','depository',false,'feed-one'),
           ($2,'0007','USD','RTM_BOOKS','depository',true,'feed-two'),
           ($3,'123456789','USD','RTM_BOOKS','depository',false,'feed-invalid'),
           ($4,'0010','USD',$5,'depository',false,'cb-feed')`, [id, privateId, actor, transaction, ktc]);
  await db.query('update public.plaid_accounts set connection_id=$1 where id=$1', [id]);
  await db.query(`insert into monthly_bank_account_scope
    values ($1,'RTM_BOOKS','USD','0009',false,'2025-01-15','2025-02-08','feed',
      encode(sha256(convert_to('retired-feed','UTF8')),'hex'))`, [historical]);
  const list = (month, priv) => rows('select id,last_four,issuer,source,period_from::text,period_to::text,archive_eligible,confirmed_period from monthly_bank_accounts($1,$2,$3)', ['RTM_BOOKS', month, priv]);
  const jan = await list('2025-01-01', false);
  assert(jan.some(row => row.id === historical && row.period_from === '2025-01-15'));
  assert(!jan.some(row => row.id === privateId));
  assert.equal(jan.find(row => row.id === id).archive_eligible, false);
  assert.equal(jan.find(row => row.id === id).issuer, 'pnc');
  assert.equal(jan.find(row => row.id === actor).last_four, null);
  assert((await list('2025-02-01', true)).some(row => row.id === historical && row.period_to === '2025-02-08'));
  assert(!(await list('2025-03-01', true)).some(row => row.id === historical));
  assert((await list('2025-03-01', true)).some(row => row.id === privateId));

  await db.query(`insert into bank_transactions values
    ($1,'RTM_BOOKS','feed-one','2025-01-02','2025-01-01',12.34,'in',false,null,'USD'),
    ($2,'NEXTRADE_BOOKS','feed-one','2025-01-03','2025-01-03',99.99,'in',false,null,'USD'),
    ($3,'RTM_BOOKS','feed-two','2025-01-03','2025-01-03',99.99,'in',false,null,'USD'),
    ($4,'RTM_BOOKS','feed-one','2025-01-02','2025-01-01',12.34,'in',false,'duplicate','USD')`, [transaction, actor, privateId, historical]);
  await db.query(`insert into monthly_bank_ledger_checkpoints values
    ($1,'RTM_BOOKS','2025-01-01','USD','2025-01-01','2025-01-31',10000)`, [id]);
  await db.query(`insert into bank_transactions values
    ($1,'RTM_BOOKS','retired-feed','2025-01-18','2025-01-18',1.23,'out',false,null,'USD')`, [archiveId]);
  await db.query(`insert into monthly_bank_account_scope
    values ($1,'NEXTRADE_BOOKS','USD','0011',false,'2025-01-01','2026-05-31','nextrade_wave',
      encode(sha256(convert_to('synthetic-archive-key','UTF8')),'hex'))`, [archiveId]);
  await db.exec(`
    insert into wave_history.cash_imports values (1,'Nextrade LLC','cash','USD');
    insert into wave_history.cash_entries values (1,1,'2025-01-09','synthetic-archive-key',1200,0),
      (1,2,'2025-01-09','other-synthetic-key',800,0);
  `);
  await db.query(`insert into clickbooks_us.books values ($1,$2,'USD')`, [id, ktc]);
  await db.query(`insert into clickbooks_us.accounts values ($1,$2,'asset',true,false)`, [privateId, id]);
  await db.query(`insert into clickbooks_us.bank_ledger_map values ($1,$2,'cb-feed',true)`, [id, privateId]);
  await db.query(`insert into clickbooks_us.journals values
    ($1,$2,'posted','2026-11-01','opening_balance'), ($3,$2,'posted','2026-11-02','bank_transaction'),
    ($4,$2,'draft','2026-11-03','bank_transaction')`, [historical, id, actor, transaction]);
  await db.query(`insert into clickbooks_us.journal_lines values
    ($1,$2,$3,7400,0),($1,$4,$3,0,100),($1,$5,$3,900,0)`, [id, historical, privateId, actor, transaction]);
  await db.query(`insert into monthly_bank_ledger_checkpoints values
    ($1,$2,'2026-11-01','USD','2026-11-01','2026-11-30',7400)`, [transaction, ktc]);
  await db.exec('set role service_role');
  const readLedger = async account => (await rows('select monthly_bank_ledger($1,$2,false,$3) as value', ['RTM_BOOKS', '2025-01-01', account]))[0].value;
  assert.deepEqual(await readLedger(id), {
    opening: 10000, complete: true, excludedDuplicates: 1, lines: [{ id: transaction, date: '2025-01-02', amount: 1234 }],
  });
  assert.equal(await readLedger(privateId), null);
  assert.deepEqual((await readLedger(historical)).lines, [{ id: archiveId, date: '2025-01-18', amount: -123 }]);
  await db.exec('reset role');
  await db.exec(`insert into plaid_accounts (id,mask,iso_currency,wave_business_id,type,is_private,plaid_account_id)
    values ('10000000-0000-4000-8000-000000000007','0009','USD','RTM_BOOKS','depository',true,'retired-feed')`);
  await db.exec('set role service_role');
  assert.equal(await readLedger(historical), null);
  const nextrade = (await rows('select monthly_bank_ledger($1,$2,false,$3) as value', ['NEXTRADE_BOOKS', '2025-01-01', archiveId]))[0].value;
  assert.deepEqual(nextrade.lines, [{ id: 'n-1-1', date: '2025-01-09', amount: 1200 }]);
  assert.equal(nextrade.complete, false);
  const clickbooks = (await rows('select monthly_bank_ledger($1,$2,false,$3) as value', [ktc, '2026-11-01', transaction]))[0].value;
  assert.equal(clickbooks.opening, 7400);
  assert.equal(clickbooks.complete, true);
  assert.deepEqual(clickbooks.lines, [{ id: actor, date: '2026-11-02', amount: -100 }]);
  async function register(account, suffix, options = {}) {
    const {company = 'RTM_BOOKS', priv = false, separate = false, issuer = 'chase'} = options;
    const result = await rows('select monthly_bank_register_archive_account($1,$2,$3,$4,$5,$6,$7,$8,$9) as result',
      [company, account, '2025-01-01', suffix, 'USD', priv, separate, actor, issuer]);
    return result[0].result;
  }
  assert.equal(await register(statementOnly, '0007'), 'confirm_separate');
  assert.equal(await register(statementOnly, '0007', {separate:true}), 'ok');
  assert.equal(await register(statementOnly, '0007', {separate:true}), 'ok');
  assert.equal(await register(statementOnly, '0007', {company:'NEXTRADE_BOOKS', separate:true}), 'invalid');
  assert.equal(await register(id, '0007', {separate:true}), 'invalid');
  assert.equal(await register(repeatedMask, '0007', {priv:true, separate:true}), 'ok');
  assert.equal((await list('2025-01-01', false)).some(a => a.id === repeatedMask), false);
  assert.equal((await list('2025-01-01', true)).some(a => a.id === repeatedMask), true);
  const archiveAccount = (await list('2025-01-01', false)).find(a => a.id === statementOnly);
  assert.equal(archiveAccount.source, 'unmapped');
  assert.equal(archiveAccount.issuer, 'chase');
  assert.equal(archiveAccount.archive_eligible, false);
  assert.equal(archiveAccount.confirmed_period, false);
  assert.equal((await list('2024-12-01', true)).some(a => a.id === statementOnly), false);
  const archiveLedger = await readLedger(statementOnly);
  assert.deepEqual(archiveLedger, { opening:null, complete:false, excludedDuplicates:0, lines:[] });

  const fixtureCopy = {
    lastFour: '0007', currency: 'USD', month: '2025-01', from: '2025-01-01', to: '2025-01-31',
    opening: 10000, closing: 11234, count: 1, lines: [['2025-01-02', 1234]],
  };
  async function save(account, expected, action, options = {}) {
    const { company = 'RTM_BOOKS', copy = fixtureCopy, version = 1, review = {}, detail = {} } = options;
    return (await rows('select monthly_bank_statement_save($1,$2,$3,false,$4,$5,$6,$7,$8,$9,$10) as saved',
      [company, account, '2025-01-01', expected, version, JSON.stringify(copy), JSON.stringify(review), actor, action, JSON.stringify(detail)]))[0].saved;
  }
  const versionRows = account => rows('select statement_version,statement,actor from monthly_bank_statement_versions where account_id=$1 order by statement_version', [account]);
  assert.equal(await save(privateId, 0, 'upload'), false);
  assert.equal(await save(id, 0, 'upload', {copy:{...fixtureCopy,lastFour:'9999'}}), false);
  assert.equal(await save(id, 0, 'upload', {company:'NEXTRADE_BOOKS'}), false);
  assert.equal(await save(id, 0, 'upload', {copy:{...fixtureCopy,issuer:'chase'}}), false);
  assert.equal(await save(statementOnly, 0, 'upload', {copy:{...fixtureCopy,issuer:'pnc'}}), false);
  const archiveCopy = {...fixtureCopy, issuer:'chase'};
  assert.equal(await save(statementOnly, 0, 'upload', {copy:archiveCopy}), true);
  assert.deepEqual((await versionRows(statementOnly)).map(x=>x.statement), [archiveCopy]);
  assert.equal(await save(id, 0, 'upload'), true);
  assert.equal(await save(id, 0, 'upload'), false);
  assert.equal(await save(id, 1, 'auto'), true);
  assert.equal(await save(id, 2, 'replace', {version:2, copy:{...fixtureCopy, issuer:'pnc', filename:'synthetic.pdf'}}), false);
  assert.equal(await save(id, 2, 'replace', {version:2, copy:{...fixtureCopy, issuer:'unverified free text'}}), false);
  assert.equal(await save(id, 2, 'replace', {version:2, copy:{...fixtureCopy, issuer:'pnc', pages:[]}}), false);
  const replacement = {...fixtureCopy, issuer:'pnc', lines:[['2025-01-06', 1234]]};
  assert.equal(await save(id, 2, 'replace', {version:3, copy:replacement}), false);
  assert.equal(await save(id, 2, 'auto', {copy:replacement}), false);
  assert.equal(await save(id, 2, 'replace', {version:2, copy:replacement}), true);
  assert.equal(await save(id, 2, 'replace', {version:2, copy:replacement}), false);
  assert.deepEqual(await versionRows(id), [
    {statement_version:1,statement:fixtureCopy,actor},
    {statement_version:2,statement:replacement,actor},
  ]);
  const audit = await rows('select revision,action,statement_version from monthly_bank_statement_audit where account_id=$1 order by revision', [id]);
  assert.deepEqual(audit.map(x => [x.revision,x.action,x.statement_version]), [[1,'upload',1],[2,'auto',1],[3,'replace',2]]);
  assert.deepEqual((await rows('select revision,statement_version,statement from monthly_bank_statements where account_id=$1', [id]))[0],
    {revision:3,statement_version:2,statement:replacement});

  // Never claim verified coverage for an explicitly unmapped account, even if a checkpoint exists.
  await db.exec('reset role');
  await db.query("insert into monthly_bank_ledger_checkpoints values ($1,'RTM_BOOKS','2025-01-01','USD','2025-01-01','2025-01-31',10000)", [statementOnly]);
  // If the feed later changes its published suffix, retain the privacy of the registered UUID.
  await db.query("insert into plaid_accounts(id,mask,iso_currency,wave_business_id,type,is_private,plaid_account_id) values($1,'0021','USD','RTM_BOOKS','depository',false,'changed-mask')", [clearedFeedMask]);
  await db.query("insert into monthly_bank_account_scope(account_id,company_id,currency,last_four,is_private,active_from,source) values($1,'RTM_BOOKS','USD','0020',true,'2025-01-10','feed')", [clearedFeedMask]);
  await db.exec('set role service_role');
  assert.equal((await readLedger(statementOnly)).complete, false);
  assert.equal((await list('2025-01-01', false)).some(a => a.id === clearedFeedMask), false);
  for (const table of ['monthly_bank_account_scope','monthly_bank_ledger_checkpoints','monthly_bank_statements','monthly_bank_statement_audit','monthly_bank_statement_versions']) {
    const rights = (await rows("select has_table_privilege('service_role',$1,'select') as read, has_table_privilege('service_role',$1,'insert,update,delete,truncate') as write, has_table_privilege('authenticated',$1,'select') as client_read", [table]))[0];
    assert.deepEqual(rights, {read:true,write:false,client_read:false}, table);
  }
  const functionGrants = await rows(`select proname, has_function_privilege('anon',p.oid,'execute') as anon,
    has_function_privilege('authenticated',p.oid,'execute') as client, has_function_privilege('service_role',p.oid,'execute') as server
    from pg_proc p where p.pronamespace='public'::regnamespace and left(proname,13)='monthly_bank_' order by proname`);
  const rpcNames = ['monthly_bank_accounts','monthly_bank_ledger','monthly_bank_ktc_archive_statement','monthly_bank_register_archive_account','monthly_bank_statement_save'];
  for (const name of rpcNames) assert.deepEqual(functionGrants.find(row => row.proname === name), {proname:name,anon:false,client:false,server:true});
  await db.exec('set role authenticated');
  await assert.rejects(() => rows('select * from monthly_bank_statements'));
  await assert.rejects(() => rows("select monthly_bank_ledger('RTM_BOOKS','2025-01-01',true,$1)", [id]));
  const addGrant = name => db.query('insert into public.module_permissions(user_id,module_name,has_access) values ($1,$2,true)',[actor,name]);
  await addGrant('fixture.ordinary_permission');
  for (const name of ['accountant.statements.ktc','accountant.statements.nextrade','accountant.statements.rtm']) {
    await assert.rejects(() => addGrant(name));
  }
  await db.exec("set test.archive_admin='yes'");
  await addGrant('accountant.statements.rtm');
  assert.equal((await rows("select has_access from public.module_permissions where user_id=$1 and module_name='accountant.statements.rtm'",[actor]))[0].has_access,true);
  assert.equal((await rows("select to_regclass('public.monthly_bank_documents') as image_archive"))[0].image_archive, null);
  console.log('PostgreSQL passed monthly archive installation, masked registration, company and private scope, conflicting issuer, checkpoint coverage, strict version history, atomic audit and role grants.');
} finally {
  await db.close();
}

}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await run();
