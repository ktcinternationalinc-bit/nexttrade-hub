// v55.83-AHH — the statement fixes and the Wave / note reconcile, on a real Postgres 16 (PGlite). Made-up accounts and amounts only.
// Runs the REAL sql/accounting-portal-statements.sql + sql/v55-83-AHD-statement-accept-archive.sql + the live Wave readers
// (sql/wave-history-account-refiles.sql) + sql/v55-83-AHH-statement-fixes.sql (twice) + its ROLLBACK. NOT RUN on live.
// The case: one card payment is in the Wave record twice — the transfer Wave made (1 Jan) and the bank download booked to Cost of goods
// sold (2 Jan) — so the bank statement differs by that amount. Taking out the download copy makes the Wave record agree, and the month
// reconciles on the Wave record; every fix is kept in the history, can be undone, and is refused where it must be.
// RUN: node __tests__/sql-v55-83-ahh-statement-fixes.mjs   (PGlite from PGLITE_DIR, default D:/GITHUB/_test-tools/pglite)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(path.join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (l, c, x) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ FAIL: ' + l + '  ' + JSON.stringify(x === undefined ? '' : x).slice(0, 700)); } };
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const U = (n) => '30000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ALICE = U(1), BOB = U(2);
const SERVER = read('src/lib/statement-portal-server.js');

console.log('v55.83-AHH statement fixes: the real SQL in PGlite');
const db = new PGlite();
const q = async (sql, p) => (await db.query(sql, p || [])).rows;
const one = async (sql, p) => (await q(sql, p))[0];
async function svc(sql, p) { await db.exec('set role service_role'); try { return await q(sql, p); } finally { await db.exec('reset role'); } }
async function call(fn, args) { return (await svc('select public.' + fn + ' as r', args))[0].r; }
async function refusedAs(role, sql) { await db.exec('set role ' + role); try { await db.query(sql); return false; } catch (e) { return /permission denied/i.test(String(e.message)); } finally { await db.exec('reset role'); } }

await db.exec(`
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
  create function public.tax_pack_archive_reconciliations(date, date) returns jsonb language sql as $$ select '[]'::jsonb $$;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  create schema wave_history; grant usage on schema wave_history, public to anon, authenticated, service_role;
  create table wave_history.imports (business_id text, month_start date, revision int, is_current boolean, currency text default 'USD', fingerprint text);
  create table wave_history.entries (business_id text, month_start date, revision int, source_row int, posted_date date, transaction_ref text, description text,
    account_key text, account_name text, account_type text, account_group text, other_accounts text, kind text, debit_minor bigint, credit_minor bigint);
  create table wave_history.entry_details (business_id text, month_start date, revision int, source_row int, wave_transaction_id text, line_description text,
    customer text, vendor text, invoice_number text, bill_number text, memo text);
  create table wave_history.cleanup_items (id bigint primary key);
  create table wave_history.date_overrides (business_id text not null, wave_transaction_id text not null, wave_date date not null, counts_on date not null,
    reason text not null, added_at timestamptz not null default now(), primary key (business_id, wave_transaction_id));
  create table wave_history.excluded_transactions (business_id text not null, wave_transaction_id text not null,
    cleanup_item_id bigint references wave_history.cleanup_items(id), reason text not null, excluded_at timestamptz not null default now(),
    primary key (business_id, wave_transaction_id));
`);
await db.exec(read('sql/accounting-portal-statements.sql'));
await db.exec(read('sql/v55-83-AHD-statement-accept-archive.sql'));
const rf = await db.exec(read('sql/wave-history-account-refiles.sql')).then(() => null, (e) => e.message);
check('the live Wave readers load', rf === null, rf);
await db.exec('grant select on all tables in schema wave_history to service_role');

const MAIN = read('sql/v55-83-AHH-statement-fixes.sql');
const r1 = await db.exec(MAIN).then(() => null, (e) => e.message);
const r2 = await db.exec(MAIN).then(() => null, (e) => e.message);
check('the AHH SQL runs, and runs again (re-runnable)', r1 === null && r2 === null, [r1, r2]);

// ---- 1. who may call what
console.log('1. rights');
check('the browser roles cannot call a fix', await refusedAs('authenticated', `select public.wave_stmt_fix_exclude('${U(99)}','T','',null,'${ALICE}',false,null)`));
check('…nor reconcile on the Wave record', await refusedAs('anon', `select public.acct_stmt_reconcile_wave('${U(99)}',1,'${ALICE}',false,array['x'])`));
check('the server role cannot call the internal checks itself', await refusedAs('service_role', `select wave_history.stmt_fix_check('${U(99)}','T',false,null,null)`));
check('…nor read or write the fix history table directly', await refusedAs('service_role', 'select * from wave_history.statement_fixes'));

// ---- 2. made-up accounts, statements and Wave record
console.log('2. made-up data');
const CONN = U(3), CONN_CARD = U(4);
await q(`insert into public.users values ($1,'Alice Reviewer'),($2,'Bob Approver')`, [ALICE, BOB]);
await q(`insert into public.bank_connections values ($1,'Fixture Bank'),($2,'Fixture Card Co')`, [CONN, CONN_CARD]);
await q(`insert into public.plaid_accounts values
  ($1,$4,'feed-b','Checking','7338','depository','USD',$6,false,null,false),
  ($2,$5,'feed-c','Card','9416','credit','USD',$6,false,null,false),
  ($3,$4,'feed-o','Other','5555','depository','USD',$6,false,null,false)`, [U(11), U(12), U(13), CONN, CONN_CARD, KTC]);
const BANK = 'bank:7338:fixturebank', CARD = 'card:9416:fixturecardco';
const keys = (await svc(`select account_key from public.acct_stmt_account_list(array['${KTC}'], false)`)).map((r) => r.account_key).sort();
check('the made-up accounts are listed', keys.includes(BANK) && keys.includes(CARD), keys);

const W = { bank: ['bank338', 'FIXTURE CHECKING (338)', 'Cash and Bank', 'Assets', 'asset'], bankOld: ['bank7338', 'FIXTURE CHECKING ...7338', 'Cash and Bank', 'Assets', 'asset'],
  card: ['card416', 'FIXTURE CARD (416)', 'Credit Card', 'Liabilities', 'liability'], other: ['bank555', 'OTHER BANK (555)', 'Cash and Bank', 'Assets', 'asset'],
  tc: ['tc', 'Transfer Clearing', 'Transfers', 'Assets', 'asset'], cogs: ['cogs', 'Cost of goods sold', 'Cost of Goods Sold', 'Expenses', 'expense'],
  sales: ['sales', 'Sales', 'Income', 'Income', 'income'], fees: ['fees', 'Bank fees', 'Operating Expense', 'Expenses', 'expense'] };
let sr = 0;
async function line(month, txn, acc, debit, credit, date, desc) {
  sr++;
  await q(`insert into wave_history.entries values ('ktc',$1,1,$2,$3,'ref',$4,$5,$6,$7,$8,'',$9,$10,$11)`, [month, sr, date, desc || 'Fixture line', W[acc][0], W[acc][1], W[acc][2], W[acc][3], W[acc][4], debit, credit]);
  await q(`insert into wave_history.entry_details values ('ktc',$1,1,$2,$3,'','','','','','')`, [month, sr, txn]);
}
await q(`insert into wave_history.imports values ('ktc','2025-11-01',1,true,'USD','a'),('ktc','2025-12-01',1,true,'USD','b'),('ktc','2026-01-01',1,true,'USD','c')`);
await line('2025-11-01', 'O0', 'bankOld', 40000, 0, '2025-11-20', 'Opening deposit (old account name)'); await line('2025-11-01', 'O0', 'sales', 0, 40000, '2025-11-20');
await line('2025-12-01', 'O1', 'bank', 60000, 0, '2025-12-05', 'December deposit'); await line('2025-12-01', 'O1', 'sales', 0, 60000, '2025-12-05');
// January: the card payment twice (the transfer Wave made + the bank download booked to Cost of goods sold), a deposit, a fee
await line('2026-01-01', 'CP1', 'card', 10000, 0, '2026-01-01', 'AUTOMATIC PAYMENT - THANK'); await line('2026-01-01', 'CP1', 'tc', 0, 10000, '2026-01-01');
await line('2026-01-01', 'CT1', 'bank', 0, 10000, '2026-01-01', 'Created Transfer: AUTOMATIC PAYMENT - THANK'); await line('2026-01-01', 'CT1', 'tc', 10000, 0, '2026-01-01');
await line('2026-01-01', 'DL1', 'bank', 0, 10000, '2026-01-02', 'FIXTURE CARD CO PAYMENT'); await line('2026-01-01', 'DL1', 'cogs', 10000, 0, '2026-01-02');
await line('2026-01-01', 'D1', 'bank', 50000, 0, '2026-01-10', 'Customer deposit'); await line('2026-01-01', 'D1', 'sales', 0, 50000, '2026-01-10');
await line('2026-01-01', 'E1', 'bank', 0, 5000, '2026-01-20', 'Bank fee'); await line('2026-01-01', 'E1', 'fees', 5000, 0, '2026-01-20');
await line('2026-01-01', 'X1', 'other', 0, 700, '2026-01-12', 'Another bank'); await line('2026-01-01', 'X1', 'fees', 700, 0, '2026-01-12');
// statements: December reconciled (opening 400.00 typed and approved, closing 1,000.00 — no ticks needed: made up as reconciled by the owner),
// January open with the statement's own closing 1,000 + 500 − 100 − 50 = 1,350.00; the card's January statement open
const DEC = U(21), JAN = U(22), CJAN = U(23);
await q(`insert into public.acct_stmt_statements (id, company_id, account_key, period_from, period_to, opening_minor, opening_source, opening_by, opening_at,
    opening_approved_by, opening_approved_at, closing_minor, closing_source, closing_by, closing_at, status, reconciled_by, reconciled_at, reconciled_signature, revision, created_by)
  values ($1,$4,$5,'2025-12-01','2025-12-31',40000,'typed',$6,now(),$7,now(),100000,'read',$6,now(),'reconciled',$6,now(),repeat('a',64),3,$6),
         ($2,$4,$5,'2026-01-01','2026-01-30',null,null,null,null,null,null,135000,'read',$6,now(),'open',null,null,null,1,$6),
         ($3,$4,$8,'2026-01-01','2026-01-31',null,null,null,null,null,null,0,'read',$6,now(),'open',null,null,null,1,$6)`,
  [DEC, JAN, CJAN, KTC, BANK, ALICE, BOB, CARD]);
await db.exec('grant select on all tables in schema wave_history to service_role; revoke all on wave_history.statement_fixes from service_role;');
const rev = async (id) => Number((await one('select revision from public.acct_stmt_statements where id = $1', [id])).revision);
const NAMES = ['FIXTURE CHECKING (338)', 'FIXTURE CHECKING ...7338'];
const bankJan = async () => { const t = (await svc(`select public.wave_history_ledger_totals('ktc','2026-01-01','2026-01-30') as t`))[0].t; const b = t.find((a) => a.account_key === 'bank338') || {}; const c = t.find((a) => a.account_key === 'cogs') || {}; return { out: Number(b.credit_minor || 0), cogs: Number(c.debit_minor || 0) }; };

// ---- 3. the Wave record differs → no reconcile; the database says by how much
console.log('3. reconcile on the Wave record is refused while it differs');
let r = await call('acct_stmt_reconcile_wave($1,$2,$3,false,$4)', [JAN, await rev(JAN), ALICE, NAMES]);
check('refused with the numbers: opening 1,000.00 both, closing statement 1,350.00 vs Wave 1,250.00', r.error === 'wave_difference' && Number(r.opening) === 100000 && Number(r.wave_opening) === 100000 && Number(r.closing) === 135000 && Number(r.wave_closing) === 125000, r);
r = await call('acct_stmt_reconcile_wave($1,$2,$3,false,$4)', [JAN, await rev(JAN), ALICE, ['FIXTURE CHECKING (338)']]);
check('refused when a Wave account of this account is left out (the old name ...7338)', r.error === 'wave_account', r);
r = await call('acct_stmt_reconcile_wave($1,$2,$3,false,$4)', [JAN, await rev(JAN), ALICE, NAMES.concat(['OTHER BANK (555)'])]);
check('refused when another account is slipped in', r.error === 'wave_account', r);

// ---- 4. take out the duplicate (keep the transfer)
console.log('4. take out the duplicate');
const fixEx = (stmt, txn, keep, why, who, notBefore) => call('wave_stmt_fix_exclude(p_statement => $1, p_wave_transaction => $2, p_keep_transaction => $3, p_reason => $4, p_actor => $5, p_private => false, p_not_before => $6)', [stmt, txn, keep, why, who || ALICE, notBefore || null]);
r = await fixEx(JAN, 'DL1', 'CT1', 'too short');
check('a reason under 10 characters is refused', r.error === 'reason', r);
r = await fixEx(JAN, 'CP1', null, 'The card side is not on this bank account');
check('a transaction with no line on this statement’s account is refused', r.error === 'other_account', r);
r = await fixEx(JAN, 'X1', null, 'Another bank account entirely');
check('…another bank account’s line too', r.error === 'other_account', r);
r = await fixEx(JAN, 'DL1', 'DL1', 'Keeps itself, which makes no sense');
check('the kept transaction must be another one that exists', r.error === 'keep', r);
r = await fixEx(JAN, 'O1', null, 'A December 2025 line stays on the archive');
check('a 2025 line is refused (the year stays on its reconciled archive)', r.error === 'dates', r);
r = await fixEx(JAN, 'DL1', 'CT1', 'Same card payment as the 1 Jan transfer', ALICE, '2026-01-05');
check('a line before the person’s history window is refused', r.error === 'window', r);
const before = await bankJan();
r = await fixEx(JAN, 'DL1', 'CT1', 'Same card payment as the 1 Jan transfer to the card');
check('taken out: the 2 Jan download copy booked to Cost of goods sold', r.ok === true && Array.isArray(r.lines) && r.lines.length === 2, r);
const after = await bankJan();
check('the bank’s January money out drops 100.00 and Cost of goods sold drops 100.00; the transfer stays', before.out - after.out === 10000 && before.cogs - after.cogs === 10000 && after.cogs === 0, [before, after]);
const ex = await one(`select reason from wave_history.excluded_transactions where business_id='ktc' and wave_transaction_id='DL1'`);
check('the exclusion row says it is a statement fix, with the reason', ex && /^Statement fix: Same card payment/.test(ex.reason), ex);
const h1 = await one(`select * from wave_history.statement_fixes where wave_transaction_id='DL1'`);
check('the history keeps the lines as they were, who, why, and which transaction was kept', h1 && h1.kind === 'exclude' && h1.fixed_by === ALICE && h1.after.kept === 'CT1' && h1.lines.length === 2 && h1.lines.some((l) => l.account === 'Cost of goods sold'), h1);
const ev1 = await one(`select action, after from public.acct_stmt_events where statement_id=$1 and action='line_fix' order by created_at desc limit 1`, [JAN]).catch(() => null)
  || await one(`select action, after from public.acct_stmt_events where statement_id=$1 and action='line_fix' limit 1`, [JAN]);
check('the statement’s own history shows the fix', ev1 && ev1.action === 'line_fix' && ev1.after.kind === 'exclude', ev1);
r = await fixEx(JAN, 'DL1', 'CT1', 'Same card payment as the 1 Jan transfer');
check('taking it out twice is refused', r.error === 'already_out', r);

// ---- 5. change a date (and change it again), the date set by an approved SQL fix is never changed here
console.log('5. dates');
const fixDate = (stmt, txn, d, why, notBefore) => call('wave_stmt_fix_date(p_statement => $1, p_wave_transaction => $2, p_counts_on => $3, p_reason => $4, p_actor => $5, p_private => false, p_not_before => $6)', [stmt, txn, d, why, BOB, notBefore || null]);
r = await fixDate(JAN, 'E1', '2026-01-21', 'The bank shows the fee on 21 Jan');
check('the fee moves from 20 Jan to 21 Jan', r.ok === true && r.from === '2026-01-20' && r.to === '2026-01-21', r);
let ln = (await svc(`select public.wave_history_ledger_lines('ktc','2026-01-01','2026-01-31',null,null,1000) as l`))[0].l.filter((x) => x.wave_transaction_id === 'E1');
check('both sides of that transaction now count on 21 Jan, and Wave’s own date (20 Jan) is still shown', ln.length === 2 && ln.every((x) => x.posted_date === '2026-01-21' && x.wave_posted_date === '2026-01-20'), ln);
r = await fixDate(JAN, 'E1', '2026-01-22', 'Changed again: the bank shows 22 Jan');
check('a date set from a statement can be changed again', r.ok === true && r.from === '2026-01-21' && r.to === '2026-01-22', r);
const h2 = await one(`select before, after from wave_history.statement_fixes where wave_transaction_id='E1' order by id desc limit 1`);
check('…and the history keeps the earlier date row as it was', h2.before && h2.before.counts_on === '2026-01-21' && h2.after.counts_on === '2026-01-22', h2);
r = await fixDate(JAN, 'E1', '2026-01-22', 'The same date as it already has');
check('the same date again is refused', r.error === 'same_date', r);
r = await fixDate(JAN, 'E1', '2025-12-30', 'Into 2025, which is closed');
check('a new date in 2025 is refused', r.error === 'dates', r);
r = await fixDate(JAN, 'E1', '2026-04-30', 'Far into April by mistake');
check('a new date more than 62 days away is refused', r.error === 'too_far', r);
await q(`insert into wave_history.date_overrides values ('ktc','D1','2026-01-10','2026-01-09','Approved SQL fix (made up)', now())`);
r = await fixDate(JAN, 'D1', '2026-01-11', 'Trying to change an approved date');
check('a date set by an approved SQL fix is never changed here', r.error === 'set_earlier', r);
await q(`delete from wave_history.date_overrides where wave_transaction_id='D1'`);

// ---- 6. undo
console.log('6. undo');
const fixes = async () => (await call('wave_stmt_fix_list($1,false)', [JAN])).fixes;
let list = await fixes();
const fDl = list.find((f) => f.wave_transaction_id === 'DL1'); const fE = list.filter((f) => f.wave_transaction_id === 'E1').sort((a, b) => a.id - b.id);
check('the list shows the 3 fixes with who made them; the first date fix cannot be undone while the second is in place', list.length === 3 && fDl.fixed_by_name === 'Alice Reviewer' && fE[0].can_undo === false && fE[1].can_undo === true && fDl.can_undo === true, list);
const undo = (id, why) => call('wave_stmt_fix_undo(p_statement => $1, p_fix => $2, p_reason => $3, p_actor => $4, p_private => false, p_not_before => null)', [JAN, id, why, ALICE]);
r = await undo(fE[0].id, 'Undo the first date change');
check('undo of the first date change is refused while the later one is in place', r.error === 'not_newest', r);
r = await undo(fE[1].id, 'Undo the second date change');
check('undo of the second: back to 21 Jan', r.ok === true && (await one(`select counts_on::text c from wave_history.date_overrides where wave_transaction_id='E1'`)).c === '2026-01-21', r);
r = await undo(fE[1].id, 'Undo it again');
check('the same fix cannot be undone twice', r.error === 'undone', r);
r = await undo(fE[0].id, 'Undo the first date change too');
check('now the first can be undone: the date row moves into the history and the fee counts on 20 Jan again', r.ok === true && !(await one(`select 1 x from wave_history.date_overrides where wave_transaction_id='E1'`)), r);
const hUndo = await one(`select before from wave_history.statement_fixes where kind='undo' and undo_of=$1`, [fE[0].id]);
check('…the history holds the date row that was removed', hUndo && hUndo.before && hUndo.before.counts_on === '2026-01-21' && hUndo.before.wave_date === '2026-01-20', hUndo);
r = await undo(fDl.id, 'Put the download copy back to check again');
check('undo of the take-out puts the line back (the exclusion row moves into the history)', r.ok === true && (await bankJan()).cogs === 10000 && !(await one(`select 1 x from wave_history.excluded_transactions where wave_transaction_id='DL1'`)), r);
r = await fixEx(JAN, 'DL1', 'CT1', 'Same card payment as the 1 Jan transfer — again');
check('…and it can be taken out again', r.ok === true && (await bankJan()).cogs === 0, r);
await q(`update wave_history.excluded_transactions set reason = 'changed by hand' where wave_transaction_id='DL1'`);
list = await fixes();
r = await undo(list.find((f) => f.wave_transaction_id === 'DL1' && f.kind === 'exclude' && !f.undone).id, 'Undo after someone changed it');
check('undo is refused when the row was changed outside the statement fixes', r.error === 'changed_elsewhere', r);
await q(`update wave_history.excluded_transactions set reason = 'Statement fix: Same card payment as the 1 Jan transfer — again' where wave_transaction_id='DL1'`);
let ok2 = true; try { await q(`update wave_history.statement_fixes set reason = 'rewritten history' where id = 1`); ok2 = false; } catch (e) { ok2 = /kept for good/.test(e.message); }
let ok3 = true; try { await q(`delete from wave_history.statement_fixes where id = 1`); ok3 = false; } catch (e) { ok3 = /kept for good/.test(e.message); }
check('the fix history cannot be changed or deleted, even by the owner', ok2 && ok3, [ok2, ok3]);

// ---- 7. reconcile on the Wave record
console.log('7. reconcile on the Wave record');
r = await call('acct_stmt_reconcile_wave($1,$2,$3,false,$4)', [JAN, (await rev(JAN)) + 5, ALICE, NAMES]);
check('a stale revision is refused', r.error === 'revision', r);
r = await call('acct_stmt_reconcile_wave($1,$2,$3,false,$4)', [JAN, await rev(JAN), ALICE, NAMES]);
const sJan = await one('select status, reconciled_basis, opening_minor, opening_source from public.acct_stmt_statements where id=$1', [JAN]);
check('reconciled on the Wave record: opening carried from December, basis "wave"', r.ok === true && sJan.status === 'reconciled' && sJan.reconciled_basis === 'wave' && Number(sJan.opening_minor) === 100000 && sJan.opening_source === 'carried', [r, sJan]);
const evW = await one(`select after from public.acct_stmt_events where statement_id=$1 and action='wave_reconcile'`, [JAN]);
check('its history row holds what the database added up (Wave in 500.00, out 150.00)', evW && Number(evW.after.wave_debit_minor) === 50000 && Number(evW.after.wave_credit_minor) === 15000, evW);
r = await fixDate(JAN, 'E1', '2026-01-21', 'After reconciling: change a date');
check('no fix from a reconciled statement', r.error === 'locked', r);
r = await call('wave_stmt_fix_date(p_statement => $1, p_wave_transaction => $2, p_counts_on => $3, p_reason => $4, p_actor => $5, p_private => false, p_not_before => null)', [CJAN, 'CT1', '2026-01-03', 'From the card statement, on a bank line', ALICE]);
check('no fix that reaches into a month reconciled on another account the transaction touches', r.error === 'other_account' || r.error === 'month_reconciled', r);
r = await call('wave_stmt_fix_date(p_statement => $1, p_wave_transaction => $2, p_counts_on => $3, p_reason => $4, p_actor => $5, p_private => false, p_not_before => null)', [CJAN, 'CP1', '2026-01-02', 'Card payment date as on the card statement', ALICE]);
check('…a card fix whose other side (the transfer) is not on a bank account is fine on the open card statement', r.ok === true, r);
await q(`insert into wave_history.entries values ('ktc','2026-01-01',1,900,'2026-01-03','ref','Card payment shown on both','card416','FIXTURE CARD (416)','Credit Card','Liabilities','','liability',300,0),('ktc','2026-01-01',1,901,'2026-01-03','ref','Card payment shown on both','bank338','FIXTURE CHECKING (338)','Cash and Bank','Assets','','asset',0,300)`);
await q(`insert into wave_history.entry_details values ('ktc','2026-01-01',1,900,'BOTH','','','','','',''),('ktc','2026-01-01',1,901,'BOTH','','','','','','')`);
r = await call('wave_stmt_fix_date(p_statement => $1, p_wave_transaction => $2, p_counts_on => $3, p_reason => $4, p_actor => $5, p_private => false, p_not_before => null)', [CJAN, 'BOTH', '2026-01-04', 'Card statement date for a payment that also sits on the bank', ALICE]);
check('a card fix whose bank side is in the reconciled January bank statement is refused', r.error === 'month_reconciled' && r.last_four === '7338', r);

// ---- 8. reopen; reconcile with a note
console.log('8. reconcile with a note');
r = await call('acct_stmt_reopen($1,$2,$3,false,$4)', [JAN, await rev(JAN), BOB, 'Check the note path']);
check('reopen clears the Wave basis', r.ok === true && (await one('select reconciled_basis from public.acct_stmt_statements where id=$1', [JAN])).reconciled_basis === null, r);
r = await call('acct_stmt_reconcile_note($1,$2,$3,false,$4,$5,$6)', [JAN, await rev(JAN), BOB, 'too short note', 120000, 'wave']);
check('a note under 20 characters is refused', r.error === 'note', r);
r = await call('acct_stmt_reconcile_note($1,$2,$3,false,$4,$5,$6)', [JAN, await rev(JAN), BOB, 'Bank fee of 150.00 charged twice; refund asked from the bank (made up).', 120000, 'wave']);
const sN = await one('select status, reconciled_basis, reconciled_note from public.acct_stmt_statements where id=$1', [JAN]);
const evN = await one(`select after from public.acct_stmt_events where statement_id=$1 and action='note_reconcile'`, [JAN]);
check('reconciled with the note: basis "note", the note saved, the difference recorded (1,350.00 − 1,200.00)', r.ok === true && sN.reconciled_basis === 'note' && /refund asked/.test(sN.reconciled_note) && Number(evN.after.difference_minor) === 15000, [r, sN, evN]);
let bad = true; try { await q(`update public.acct_stmt_statements set reconciled_note = null where id = $1`, [JAN]); bad = false; } catch (e) { bad = /reconciled_note_check/.test(e.message); }
check('a note basis without its note is impossible (the check)', bad);
r = await call('acct_stmt_reopen($1,$2,$3,false,$4)', [JAN, await rev(JAN), BOB, 'Reopen the noted month']);
const evR = await one(`select before from public.acct_stmt_events where statement_id=$1 and action='reopen' order by created_at desc, id desc limit 1`, [JAN]).catch(async () => one(`select before from public.acct_stmt_events where statement_id=$1 and action='reopen' and before->>'basis'='note'`, [JAN]));
check('reopen clears the note; the reopen history row keeps it', r.ok === true && (await one('select reconciled_note from public.acct_stmt_statements where id=$1', [JAN])).reconciled_note === null && evR && /refund asked/.test(JSON.stringify(evR)), evR);

// ---- 9. an account that shares the last digits makes every fix and the Wave reconcile refuse
console.log('9. shared last digits');
await q(`insert into public.plaid_accounts values ($1,$2,'feed-z','Second','1338','depository','USD',$3,false,null,false)`, [U(14), CONN, KTC]);
r = await fixDate(JAN, 'E1', '2026-01-21', 'Shared digits: refused');
check('a fix is refused when another account also ends with 338', r.error === 'ambiguous', r);
r = await call('acct_stmt_reconcile_wave($1,$2,$3,false,$4)', [JAN, await rev(JAN), ALICE, NAMES]);
check('…and so is the Wave reconcile', r.error === 'wave_account', r);
await q(`delete from public.plaid_accounts where id = $1`, [U(14)]);

// ---- 10. the server calls the functions by the names they take
console.log('10. the server and the SQL agree on the names');
function argNames(fn) { const at = SERVER.indexOf("'" + fn + "', {"); if (at < 0) { return null; } const body = SERVER.substring(at, SERVER.indexOf('}', at)); return (body.match(/\bp_[a-z_]+(?=:)/g) || []).sort().join(); }
check('wave_stmt_fix_date', argNames('wave_stmt_fix_date') === 'p_actor,p_counts_on,p_not_before,p_private,p_reason,p_statement,p_wave_transaction', argNames('wave_stmt_fix_date'));
check('wave_stmt_fix_exclude', argNames('wave_stmt_fix_exclude') === 'p_actor,p_keep_transaction,p_not_before,p_private,p_reason,p_statement,p_wave_transaction', argNames('wave_stmt_fix_exclude'));
check('wave_stmt_fix_undo', argNames('wave_stmt_fix_undo') === 'p_actor,p_fix,p_not_before,p_private,p_reason,p_statement', argNames('wave_stmt_fix_undo'));
check('wave_stmt_fix_list', argNames('wave_stmt_fix_list') === 'p_private,p_statement', argNames('wave_stmt_fix_list'));
check('acct_stmt_reconcile_wave', argNames('acct_stmt_reconcile_wave') === 'p_actor,p_names,p_private,p_revision,p_statement', argNames('acct_stmt_reconcile_wave'));
check('acct_stmt_reconcile_note', argNames('acct_stmt_reconcile_note') === 'p_actor,p_hub_closing,p_note,p_private,p_revision,p_source,p_statement', argNames('acct_stmt_reconcile_note'));

// ---- 11. rollback keeps the history and every fix
console.log('11. rollback');
const nFix = Number((await one('select count(*) n from wave_history.statement_fixes')).n);
const rb = await db.exec(read('sql/v55-83-AHH-statement-fixes-ROLLBACK.sql')).then(() => null, (e) => e.message);
const gone = Number((await one(`select count(*) n from pg_proc where proname in ('wave_stmt_fix_date','wave_stmt_fix_exclude','wave_stmt_fix_undo','wave_stmt_fix_list','acct_stmt_reconcile_wave','acct_stmt_reconcile_note','stmt_fix_check')`)).n);
check('the rollback removes the functions and keeps the history rows and the take-out', rb === null && gone === 0 && Number((await one('select count(*) n from wave_history.statement_fixes')).n) === nFix && !!(await one(`select 1 x from wave_history.excluded_transactions where wave_transaction_id='DL1'`)), [rb, gone, nFix]);
const again = await db.exec(MAIN).then(() => null, (e) => e.message);
check('…and the file can be run again after the rollback', again === null, again);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
