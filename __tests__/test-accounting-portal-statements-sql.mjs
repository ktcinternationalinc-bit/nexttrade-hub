// Accounting portal Build 1 — the database step (sql/accounting-portal-statements.sql) on a real Postgres 16 (PGlite).
// Run: PGLITE_DIR=D:/GITHUB/_test-tools/pglite node __tests__/test-accounting-portal-statements-sql.mjs
// Made-up companies' lines, accounts and amounts only. Proves: re-runnable install, private bucket closed to the browser, relinked
// copies are one account, private accounts hidden, file rows append-only, duplicate / overlapping statements refused, the first
// opening needs a second person (or the super admin), ticks are all-or-nothing and one statement per line, reconcile does the sum
// in the database (bank and card), the lock, Recheck after a cleared line changes, the opening chain, the grid in one call, open
// logging, and the rollback keeps every record.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const fixture = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create table public.users (id uuid primary key, name text);
  create table public.bank_connections (id uuid primary key, institution_name text);
  create table public.plaid_accounts (id uuid primary key, connection_id uuid, plaid_account_id text, name text, mask text, type text,
    iso_currency text, wave_business_id text, is_private boolean, excluded_wave_business_id text, hide_unlinked_transactions boolean);
  create table public.bank_transactions (id uuid primary key, wave_business_id text, account_id text, date date, posted_date date,
    amount_abs numeric(14,2), direction text, pending boolean, review_status text, iso_currency text, name text, merchant_name text,
    category text, hub_category text, company_category text, classification text, wave_category_name text);
  create function public.tax_pack_archive_reconciliations(date, date) returns jsonb language sql as
    $$ select '[{"account_mask":"0101","month":"2025-01-01","status":"reconciled","matched_count":3,"difference_cents":0}]'::jsonb $$;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
`;
const U = n => '20000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ALICE = U(1), BOB = U(2), CONN = U(3), CONN2 = U(4), CONN_CARD = U(5);

const require = createRequire(path.resolve(process.env.PGLITE_DIR || '.', 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const db = new PGlite();
const rows = async (q, p) => (await db.query(q, p)).rows;
const one = async (q, p) => (await rows(q, p))[0];
const val = async (q, p) => Object.values(await one(q, p))[0];
let asService = false;
// the status helper is internal (owner only): read it as the owner, then go back to the role the test was in
async function eff(id) { const wasService = asService; await db.exec('reset role'); const v = await val('select public.acct_stmt_effective($1) as v', [id]); if (wasService) { await db.exec('set role service_role'); } return v; }
let checks = 0;
function ok(cond, label) { assert.ok(cond, label); checks++; console.log('  ✓ ' + label); }
async function refused(q, p, re, label) {
  let err = null;
  try { await db.query(q, p); } catch (e) { err = e; }
  ok(err && (!re || re.test(err.message)), label + (err ? '' : ' (was NOT refused)'));
}

const install = fs.readFileSync(new URL('../sql/accounting-portal-statements.sql', import.meta.url), 'utf8');
const rollback = fs.readFileSync(new URL('../sql/accounting-portal-statements-ROLLBACK.sql', import.meta.url), 'utf8');

try {
  await db.exec(fixture);
  console.log('1. install (twice) and the private bucket');
  await db.exec(install);
  await db.exec(install);
  ok(true, 'the install runs twice without an error');
  const b = await one(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'bank-statements'`);
  ok(b && b.public === false && Number(b.file_size_limit) === 52428800 && b.allowed_mime_types.join() === 'application/pdf', 'bucket is private, PDF only, 50 MB');
  const pol = await one(`select permissive, roles::text from pg_policies where schemaname = 'storage' and policyname = 'bank_statements_closed_to_browser'`);
  ok(pol && pol.permissive === 'RESTRICTIVE', 'a RESTRICTIVE rule keeps the bucket shut to the browser roles');
  const browserGrants = await val(`select count(*)::int from information_schema.role_table_grants where table_name like 'acct_stmt_%' and grantee in ('anon','authenticated')`);
  ok(browserGrants === 0, 'browser roles hold no right on any acct_stmt table');
  const writeGrants = await val(`select count(*)::int from information_schema.role_table_grants where table_name like 'acct_stmt_%' and grantee = 'service_role' and privilege_type <> 'SELECT'`);
  ok(writeGrants === 0, 'the service role may only READ the tables (every write goes through the functions)');
  const rls = await val(`select bool_and(relrowsecurity) from pg_class where relname like 'acct_stmt_%' and relkind = 'r'`);
  ok(rls === true, 'RLS is on for every acct_stmt table');

  console.log('2. accounts: one per real account, private hidden, cards included');
  await db.query(`insert into public.users values ($1,'Alice Reviewer'),($2,'Bob Approver')`, [ALICE, BOB]);
  await db.query(`insert into public.bank_connections values ($1,'First Test Bank'),($2,'First Test Bank'),($3,'Card Test Bank')`, [CONN, CONN2, CONN_CARD]);
  await db.query(`insert into public.plaid_accounts values
    ($1,$7,'feed-a1','Operating','0101','depository','USD',$10,false,null,false),
    ($2,$8,'feed-a2','Operating','0101','depository','USD',$10,false,null,false),
    ($3,$7,'feed-p','Owner reserve','0202','depository','USD',$10,true,null,false),
    ($4,$9,'feed-c','Business card','0303','credit','USD',$10,false,null,false),
    ($5,$7,'feed-x','Bad mask','123456789','depository','USD',$10,false,null,false),
    ($6,$7,'feed-e','Elsewhere','0404','depository','EGP','EGYPT_BOOKS',false,null,false)`,
    [U(11), U(12), U(13), U(14), U(15), U(16), CONN, CONN2, CONN_CARD, KTC]);
  const list = async priv => rows(`select account_key, kind, last_four, is_private, feed_ids from public.acct_stmt_account_list($1, $2)`, [[KTC, 'NEXTRADE_BOOKS', 'RTM_BOOKS', 'EGYPT_BOOKS'], priv]);
  const pub = await list(false);
  ok(pub.length === 2 && pub.some(a => a.account_key === 'bank:0101:firsttestbank' && a.feed_ids.length === 2) && pub.some(a => a.account_key === 'card:0303:cardtestbank' && a.kind === 'card'),
    'relinked copies are ONE account; the card is listed as a card; private, bad-mask and Egypt accounts are not');
  ok((await list(true)).some(a => a.account_key === 'bank:0202:firsttestbank' && a.is_private === true), 'with the private right the private account is listed');

  console.log('3. bank lines (made up)');
  const BANK = 'bank:0101:firsttestbank', CARD = 'card:0303:cardtestbank';
  await db.query(`insert into public.bank_transactions (id, wave_business_id, account_id, date, posted_date, amount_abs, direction, pending, review_status, iso_currency, name) values
    ($1,$9,'feed-a1','2025-01-03','2025-01-03',100.00,'in',false,null,'USD','Customer deposit'),
    ($2,$9,'feed-a2','2025-01-10','2025-01-11',40.00,'out',false,null,'USD','Supplier payment'),
    ($3,$9,'feed-a1','2025-01-29','2025-01-30',25.00,'out',false,null,'USD','Cheque 101'),
    ($4,$9,'feed-a1','2025-01-10','2025-01-11',40.00,'out',false,'duplicate','USD','Supplier payment'),
    ($5,$9,'feed-a1','2025-01-31',null,9.00,'out',true,null,'USD','Pending card'),
    ($6,$9,'feed-p','2025-01-05','2025-01-05',7.00,'out',false,null,'USD','Private line'),
    ($7,$9,'feed-c','2025-01-08','2025-01-08',30.00,'out',false,null,'USD','Card purchase'),
    ($8,$9,'feed-c','2025-01-20','2025-01-20',50.00,'in',false,null,'USD','Card payment')`,
    [U(21), U(22), U(23), U(24), U(25), U(26), U(27), U(28), KTC]);
  await db.query(`insert into public.bank_transactions (id, wave_business_id, account_id, date, posted_date, amount_abs, direction, pending, review_status, iso_currency, name) values
    ($1,$3,'feed-a1','2025-02-04','2025-02-04',60.00,'in',false,null,'USD','February deposit'),
    ($2,$3,'feed-a1','2025-02-14','2025-02-14',5.00,'out',false,null,'USD','Bank fee')`, [U(31), U(32), KTC]);

  await db.exec('set role service_role'); asService = true;
  const call = async (fn, args) => (await one('select public.' + fn + ' as r', args)).r;
  const sha = n => String(n).repeat(64).slice(0, 64);

  console.log('4. a file makes the statement; duplicates and overlaps are refused');
  const f1 = await call(`acct_stmt_file_add($1,$2,false,null,'2025-01-01','2025-01-31',13500,'read',$3,'ktc/'||$3::uuid::text||'.pdf',$4,2048,$5)`, [KTC, BANK, U(41), sha('a'), ALICE]);
  ok(f1.ok && f1.created, 'first upload creates the statement for 1–31 Jan with the closing read from the PDF');
  const JAN = f1.statement_id;
  const again = await call(`acct_stmt_file_add($1,$2,false,null,'2025-01-01','2025-01-31',null,null,$3,'ktc/'||$3::uuid::text||'.pdf',$4,2048,$5)`, [KTC, BANK, U(42), sha('a'), ALICE]);
  ok(again.error === 'duplicate', 'the very same PDF (same sha256) for the same account is refused');
  const second = await call(`acct_stmt_file_add($1,$2,false,null,'2025-01-01','2025-01-31',null,null,$3,'ktc/'||$3::uuid::text||'.pdf',$4,4096,$5)`, [KTC, BANK, U(43), sha('b'), BOB]);
  ok(second.ok && !second.created && second.statement_id === JAN, 'a second file with the same dates joins the same statement');
  const overlap = await call(`acct_stmt_file_add($1,$2,false,null,'2025-01-15','2025-02-14',null,null,$3,'ktc/'||$3::uuid::text||'.pdf',$4,100,$5)`, [KTC, BANK, U(44), sha('c'), ALICE]);
  ok(overlap.error === 'overlap', 'an overlapping period is refused');
  const hidden = await call(`acct_stmt_file_add($1,'bank:0202:firsttestbank',false,null,'2025-01-01','2025-01-31',null,null,$2,'ktc/'||$2::uuid::text||'.pdf',$3,100,$4)`, [KTC, U(45), sha('d'), ALICE]);
  ok(hidden.error === 'account', 'a private account is refused without the private right');
  await refused(`insert into public.acct_stmt_files values ($1,$2,$3,$4,'2025-01-01','2025-01-31','ktc/x.pdf',$5,10,$6,now())`, [U(46), JAN, KTC, BANK, sha('e'), ALICE], /permission denied/, 'the service role cannot write a file row by hand');
  await refused(`update public.acct_stmt_statements set closing_minor = 1 where id = $1`, [JAN], /permission denied/, 'nor change a statement by hand');

  console.log('5. the first opening is typed once and needs a second person');
  const rev = async id => Number(await val('select revision from public.acct_stmt_statements where id = $1', [id]));
  let r = await call(`acct_stmt_set_balance($1,$2,$3,false,'opening',1000,'typed')`, [JAN, await rev(JAN), ALICE]);
  ok(r.ok, 'Alice types the opening 10.00');
  r = await call(`acct_stmt_set_balance($1,$2,$3,false,'closing',1,'typed')`, [JAN, 1, ALICE]);
  ok(r.error === 'revision', 'a stale revision is refused');
  r = await call(`acct_stmt_approve_opening($1,$2,$3,false,false)`, [JAN, await rev(JAN), ALICE]);
  ok(r.error === 'same_person', 'Alice cannot approve her own opening');
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [JAN, await rev(JAN), ALICE]);
  ok(r.error === 'opening_not_approved', 'no reconcile before the opening is approved');
  r = await call(`acct_stmt_approve_opening($1,$2,$3,false,false)`, [JAN, await rev(JAN), BOB]);
  ok(r.ok, 'Bob approves it');

  console.log('6. ticking: all or nothing, one statement per line');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'auto')`, [JAN, await rev(JAN), ALICE, [U(21), U(24)]]);
  ok(r.error === 'line' && r.line === U(24), 'a line marked duplicate is refused, and so is the whole batch');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'manual')`, [JAN, await rev(JAN), ALICE, [U(25)]]);
  ok(r.error === 'line', 'a pending line is refused');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'manual')`, [JAN, await rev(JAN), ALICE, [U(27)]]);
  ok(r.error === 'line', 'a line of another account (the card) is refused');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'manual')`, [JAN, await rev(JAN), ALICE, [U(31)]]);
  ok(r.error === 'line', 'a line far outside the period window is refused');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'auto')`, [JAN, await rev(JAN), ALICE, [U(21), U(22)]]);
  ok(r.ok && r.added === 2, 'two real lines (one on a relinked copy) are ticked');
  ok(Number(await val(`select count(*) from public.acct_stmt_cleared where statement_id = $1 and removed_at is null`, [JAN])) === 2, 'two lines cleared');

  console.log('7. reconcile does the sum in the database');
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [JAN, await rev(JAN), ALICE]);
  ok(r.error === 'difference' && Number(r.difference) === 13500 - (1000 + 10000 - 4000), 'difference reported (closing 135.00 vs 10.00 + 100.00 − 40.00)');
  r = await call(`acct_stmt_set_balance($1,$2,$3,false,'closing',7000,'typed')`, [JAN, await rev(JAN), ALICE]);
  ok(r.ok, 'closing corrected to 70.00 by typing (the cheque of 25.00 is still outstanding)');
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [JAN, await rev(JAN), ALICE]);
  ok(r.ok && /^[0-9a-f]{64}$/.test(r.signature), 'difference 0 → Reconciled, with a lock signature');
  const janRow = await one(`select status, reconciled_by, opening_minor from public.acct_stmt_statements where id = $1`, [JAN]);
  ok(janRow.status === 'reconciled' && janRow.reconciled_by === ALICE && Number(janRow.opening_minor) === 1000 && await eff(JAN) === 'reconciled', 'who and when are kept; effective = reconciled');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'manual')`, [JAN, await rev(JAN), ALICE, [U(23)]]);
  ok(r.error === 'locked', 'a reconciled statement is locked against ticks');
  r = await call(`acct_stmt_set_balance($1,$2,$3,false,'closing',1,'typed')`, [JAN, await rev(JAN), ALICE]);
  ok(r.error === 'locked', 'and against balance changes');

  console.log('8. Recheck when a cleared line changes later');
  await db.exec('reset role'); asService = false;
  await db.query(`update public.bank_transactions set amount_abs = 41.00 where id = $1`, [U(22)]);
  ok(await eff(JAN) === 'recheck', 'amount changed → Recheck');
  await db.query(`update public.bank_transactions set amount_abs = 40.00 where id = $1`, [U(22)]);
  ok(await eff(JAN) === 'reconciled', 'changed back → Reconciled again');
  await db.query(`update public.bank_transactions set review_status = 'duplicate' where id = $1`, [U(21)]);
  ok(await eff(JAN) === 'recheck', 'marked duplicate → Recheck');
  await db.query(`update public.bank_transactions set review_status = null where id = $1`, [U(21)]);
  await db.query(`update public.bank_transactions set posted_date = '2025-01-04' where id = $1`, [U(21)]);
  ok(await eff(JAN) === 'recheck', 'date changed → Recheck');
  await db.query(`update public.bank_transactions set posted_date = '2025-01-03' where id = $1`, [U(21)]);
  const copy = await one('select * from public.bank_transactions where id = $1', [U(22)]);
  await db.query('delete from public.bank_transactions where id = $1', [U(22)]);
  const gone = (await one('select public.acct_stmt_detail($1, false, null) as r', [JAN])).r;
  ok(await eff(JAN) === 'recheck' && gone.missing_lines.length === 1 && gone.missing_lines[0].id === U(22) && Number(gone.missing_lines[0].amount) === -4000,
    'a ticked line deleted from the feed → Recheck, and listed as missing so it can be un-ticked');
  const cols = Object.keys(copy);
  await db.query('insert into public.bank_transactions (' + cols.join(',') + ') values (' + cols.map((c, i) => '$' + (i + 1)).join(',') + ')', cols.map(c => copy[c]));
  ok(await eff(JAN) === 'reconciled', 'back in the feed → Reconciled');
  const clearedLine = (await one('select public.acct_stmt_detail($1, false, null) as r', [JAN])).r.lines.find(l => l.id === U(22));
  ok(clearedLine.cleared === 'auto' && Number(clearedLine.cleared_amount) === -4000 && clearedLine.cleared_date === '2025-01-11', 'a ticked line carries the amount and date it was ticked with');
  await db.exec('set role service_role'); asService = true;

  console.log('9. the next statement carries the opening; the chain');
  const f2 = await call(`acct_stmt_file_add($1,$2,false,null,'2025-02-01','2025-02-28',10000,'read',$3,'ktc/'||$3::uuid::text||'.pdf',$4,3000,$5)`, [KTC, BANK, U(47), sha('f'), BOB]);
  const FEB = f2.statement_id;
  r = await call(`acct_stmt_set_balance($1,$2,$3,false,'opening',1,'typed')`, [FEB, await rev(FEB), BOB]);
  ok(r.error === 'has_prior', 'an opening cannot be typed when a previous statement exists (it is carried)');
  const detail = await call(`acct_stmt_detail($1,false,null)`, [FEB]);
  const ids = detail.lines.map(l => l.id);
  ok(detail.prior.id === JAN && Number(detail.prior.closing_minor) === 7000, 'detail names the previous statement and its closing (the opening)');
  ok(ids.includes(U(23)) && ids.includes(U(31)) && !ids.includes(U(21)) && !ids.includes(U(26)), 'detail lists the outstanding cheque from January and the February lines; not lines cleared earlier, not other accounts');
  ok(detail.lines.find(l => l.id === U(24)).duplicate === true && detail.lines.find(l => l.id === U(25)).pending === true, 'duplicate and pending lines are listed with their flag (shown beside, never counted)');
  r = await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'auto')`, [FEB, await rev(FEB), BOB, [U(23), U(31), U(32)]]);
  ok(r.ok, 'February ticks the January cheque and its own lines');
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [FEB, await rev(FEB), BOB]);
  ok(r.ok, 'February reconciles: 70.00 − 25.00 + 60.00 − 5.00 = 100.00');
  const janDetail = await call(`acct_stmt_detail($1,false,null)`, [JAN]);
  ok(janDetail.lines.find(l => l.id === U(23)).later_statement_to === '2025-02-28', 'January still shows the cheque as outstanding at 31 Jan (cleared on the statement ending 28 Feb)');
  // the super admin reopens January and corrects its closing: February's carried opening no longer matches → Recheck
  r = await call(`acct_stmt_reopen($1,$2,$3,false,'x')`, [JAN, await rev(JAN), ALICE]);
  ok(r.error === 'reason', 'reopen needs a reason');
  r = await call(`acct_stmt_reopen($1,$2,$3,false,'closing typed wrong')`, [JAN, await rev(JAN), ALICE]);
  ok(r.ok, 'reopened with a reason');
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [FEB, await rev(FEB), BOB]);
  ok(r.error === 'locked', 'February stays locked');
  ok(await eff(FEB) === 'reconciled', 'while January is reopened its closing is unchanged, February still matches');
  await call(`acct_stmt_tick($1,$2,$3,false,null,$4::uuid[],'manual')`, [JAN, await rev(JAN), ALICE, [U(22)]]);
  await call(`acct_stmt_set_balance($1,$2,$3,false,'closing',11000,'typed')`, [JAN, await rev(JAN), ALICE]);
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [JAN, await rev(JAN), ALICE]);
  ok(r.ok, 'January re-reconciled with a different cleared set and closing');
  ok(await eff(FEB) === 'recheck', 'February now shows Recheck: its opening ≠ January closing (chain break)');
  const unticked = await one(`select removed_by, removed_at is not null gone from public.acct_stmt_cleared where statement_id = $1 and bank_transaction_id = $2`, [JAN, U(22)]);
  ok(unticked && unticked.removed_by === ALICE && unticked.gone, 'un-ticking keeps the row, stamped with who and when');

  console.log('10. a credit card: opening + charges − payments = closing');
  const fc = await call(`acct_stmt_file_add($1,$2,false,null,'2025-01-01','2025-01-31',8000,'read',$3,'ktc/'||$3::uuid::text||'.pdf',$4,500,$5)`, [KTC, CARD, U(48), sha('9'), ALICE]);
  const CJ = fc.statement_id;
  await call(`acct_stmt_set_balance($1,$2,$3,false,'opening',10000,'typed')`, [CJ, await rev(CJ), ALICE]);
  r = await call(`acct_stmt_approve_opening($1,$2,$3,false,true)`, [CJ, await rev(CJ), ALICE]);
  ok(r.ok, 'the super admin may approve an opening (even one they typed)');
  await call(`acct_stmt_tick($1,$2,$3,false,$4::uuid[],null,'auto')`, [CJ, await rev(CJ), ALICE, [U(27), U(28)]]);
  r = await call(`acct_stmt_reconcile($1,$2,$3,false)`, [CJ, await rev(CJ), ALICE]);
  ok(r.ok, 'owed 100.00 + charge 30.00 − payment 50.00 = 80.00 reconciles');

  console.log('11. the grid in ONE call, and opening a file');
  const grid = await call(`acct_stmt_grid($1,false,'2025-01-01','2026-12-31',null)`, [[KTC, 'NEXTRADE_BOOKS', 'RTM_BOOKS']]);
  ok(grid.accounts.length === 2 && grid.statements.length === 3 && grid.archive.length === 1 && grid.archive[0].account_mask === '0101',
    'accounts, statements and the KTC 2025 archive come back together');
  ok(grid.statements.find(s => s.id === FEB).effective === 'recheck' && grid.statements.find(s => s.id === JAN).effective === 'reconciled', 'each statement carries its status');
  const floored = await call(`acct_stmt_grid($1,false,'2025-01-01','2026-12-31','2025-02-01')`, [[KTC]]);
  ok(floored.statements.length === 1 && floored.archive.length === 0, 'the visibility window hides statements and archive months before it');
  const fo = await call(`acct_stmt_file_for_open($1,false,null)`, [U(41)]);
  ok(fo && fo.storage_path === 'ktc/' + U(41) + '.pdf' && fo.company_id === KTC, 'a visible file can be opened');
  ok(await call(`acct_stmt_file_for_open($1,false,'2025-02-01')`, [U(41)]) === null, 'not when it is before the window');
  ok(await call(`acct_stmt_log_open($1,$2)`, [U(41), BOB]) === true, 'the open is logged');
  ok(Number(await val(`select count(*) from public.acct_stmt_file_opens where file_id = $1 and opened_by = $2`, [U(41), BOB])) === 1, 'one open row with who');

  console.log('12. history and the never-delete rules');
  const acts = (await rows(`select action from public.acct_stmt_events where statement_id = $1 order by id`, [JAN])).map(x => x.action);
  ok(['create', 'file', 'opening', 'approve_opening', 'tick', 'closing', 'reconcile', 'reopen', 'open_file'].every(a => acts.includes(a)), 'every step is in the history');
  const ev = await one(`select before, after from public.acct_stmt_events where statement_id = $1 and action = 'closing' order by id limit 1`, [JAN]);
  ok(Number(ev.before.closing_minor) === 13500 && Number(ev.after.closing_minor) === 7000, 'history keeps before and after');
  await db.exec('reset role'); asService = false;
  await refused(`update public.acct_stmt_files set bytes = 1`, [], /kept for good/, 'file rows cannot be changed, even by the owner');
  await refused(`delete from public.acct_stmt_events`, [], /kept for good/, 'history cannot be deleted');
  await refused(`delete from public.acct_stmt_statements where id = $1`, [JAN], /never deleted/, 'a statement cannot be deleted');
  await refused(`delete from public.acct_stmt_cleared`, [], /never deleted/, 'ticks cannot be deleted');
  await refused(`truncate public.acct_stmt_files cascade`, [], /kept for good/, 'file rows cannot be truncated');
  await db.exec('set role authenticated');
  await refused(`select public.acct_stmt_grid(array['RTM_BOOKS'],true,'2025-01-01','2025-12-31',null)`, [], /permission denied/, 'a signed-in browser cannot call the grid');
  await refused(`select * from public.acct_stmt_statements`, [], /permission denied/, 'nor read the tables');
  await db.exec('reset role'); asService = false;

  console.log('13. void and manual account');
  await db.exec('set role service_role'); asService = true;
  const fm = await call(`acct_stmt_add_manual_account($1,'RTM_BOOKS','bank','0505','Old Test Bank','USD',false,$2)`, [U(50), ALICE]);
  ok(fm.ok && fm.account_key === 'manual:' + U(50), 'an account that is not in the feed can be added (last 4 only)');
  ok((await call(`acct_stmt_add_manual_account($1,'RTM_BOOKS','bank','0505','Old Test Bank 2','USD',false,$2)`, [U(51), ALICE])).error === 'exists', 'not twice');
  ok((await call(`acct_stmt_add_manual_account($1,'RTM_BOOKS','bank','0606','Acct 123456789','USD',false,$2)`, [U(52), ALICE])).error === 'invalid', 'a long number in the name is refused');
  const fv = await call(`acct_stmt_file_add('RTM_BOOKS',$1,false,null,'2025-03-01','2025-03-31',null,null,$2,'rtm/'||$2::uuid::text||'.pdf',$3,200,$4)`, [fm.account_key, U(53), sha('7'), ALICE]);
  r = await call(`acct_stmt_void($1,$2,$3,false,'wrong account picked')`, [fv.statement_id, await rev(fv.statement_id), ALICE]);
  ok(r.ok && await val('select status from public.acct_stmt_statements where id = $1', [fv.statement_id]) === 'void', 'a statement can be voided with a reason (never deleted)');
  ok(Number(await val('select count(*) from public.acct_stmt_files where statement_id = $1', [fv.statement_id])) === 1, 'its file row stays');

  console.log('14. rollback keeps every record; install brings it back');
  await db.exec('reset role'); asService = false;
  const before = await val(`select count(*)::int from public.acct_stmt_files`);
  await db.exec(rollback);
  ok(Number(await val(`select count(*) from pg_proc where proname like 'acct_stmt_%'`)) === 2, 'only the two guard functions remain');
  ok(await val(`select count(*)::int from public.acct_stmt_files`) === before, 'every file row is kept');
  ok(Number(await val(`select count(*) from storage.buckets where id = 'bank-statements'`)) === 1, 'the bucket is kept');
  await db.exec(install);
  await db.exec('set role service_role'); asService = true;
  ok((await call(`acct_stmt_grid($1,false,'2025-01-01','2026-12-31',null)`, [[KTC]])).statements.length === 3, 'installing again shows the same statements');
  await db.exec('reset role'); asService = false;

  console.log('\n✅ accounting-portal statements SQL: ' + checks + ' checks passed');
} catch (e) {
  console.error('\n❌ FAILED after ' + checks + ' checks:', e && e.message ? e.message : e);
  process.exitCode = 1;
} finally {
  await db.close();
}
