// v55.83-AGW — Tax portal → Income & expenses: moving ONE archived Wave line (KTC Wave ledger / Nextrade Wave cash history).
// Runs the REAL sql/v55-83-AGW-portal-line-moves.sql (and its ROLLBACK) in PGlite (Postgres in memory), on top of the REAL live readers
// sql/wave-history-account-refiles.sql, with the few archive tables they read made up here. Synthetic rows only. NOT RUN on live.
// The functions are called the way the app calls them: as the service role, by argument NAME (as PostgREST does) — and the names are read
// from the accountant route, so a name mismatch with the server fails here.
// RUN: node __tests__/sql-portal-line-moves.mjs   (PGlite from PGLITE_DIR, default D:/GITHUB/_test-tools/pglite)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(path.join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const check = (l, c, x) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ FAIL: ' + l + '  ' + JSON.stringify(x === undefined ? '' : x).slice(0, 600)); } };
console.log('Tax portal line moves: the real SQL in PGlite');

const MAIN = fs.readFileSync(path.join(root, 'sql/v55-83-AGW-portal-line-moves.sql'), 'utf8');
const BACK = fs.readFileSync(path.join(root, 'sql/v55-83-AGW-portal-line-moves-ROLLBACK.sql'), 'utf8');
const REFILES = fs.readFileSync(path.join(root, 'sql/wave-history-account-refiles.sql'), 'utf8');
const ROUTE = fs.readFileSync(path.join(root, 'src/app/api/accounting/accountant/route.js'), 'utf8');

// the argument names the accountant route sends to each function
function argNames(fn) {
  const at = ROUTE.indexOf("rpc('" + fn + "', {"); if (at < 0) { return null; }
  const body = ROUTE.substring(at, ROUTE.indexOf('});', at));
  return (body.match(/\bp_[a-z_]+(?=:)/g) || []).sort();
}
const KTC_ARGS = argNames('wave_history_move_line');
const CASH_ARGS = argNames('tax_pack_cash_move_line');
check('the route calls wave_history_move_line with the 9 names the SQL takes (incl. how many lines the person confirmed)', JSON.stringify(KTC_ARGS) === JSON.stringify(['p_allow_payroll', 'p_by', 'p_expected_account', 'p_expected_lines', 'p_month', 'p_not_before', 'p_reason', 'p_row', 'p_to_account_key']), KTC_ARGS);
check('the route calls tax_pack_cash_move_line with the 9 names the SQL takes', JSON.stringify(CASH_ARGS) === JSON.stringify(['p_allow_payroll', 'p_by', 'p_expected_account', 'p_import', 'p_not_before', 'p_pnl_keys', 'p_reason', 'p_row', 'p_to_account_key']), CASH_ARGS);

const db = new PGlite();
const q = async (sql, p) => (await db.query(sql, p || [])).rows;
async function asService(sql, p) { await db.exec('set role service_role'); try { return await q(sql, p); } finally { await db.exec('reset role'); } }
async function refused(role, sql) { await db.exec('set role ' + role); try { await db.query(sql); return false; } catch (e) { return /permission denied/i.test(String(e.message)); } finally { await db.exec('reset role'); } }

await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema wave_history; grant usage on schema wave_history, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  create table wave_history.imports (business_id text, month_start date, revision int, is_current boolean, currency text default 'USD', fingerprint text);
  create table wave_history.entries (business_id text, month_start date, revision int, source_row int, posted_date date, transaction_ref text, description text,
    account_key text, account_name text, account_type text, account_group text, other_accounts text, kind text, debit_minor bigint, credit_minor bigint);
  create table wave_history.entry_details (business_id text, month_start date, revision int, source_row int, wave_transaction_id text, line_description text,
    customer text, vendor text, invoice_number text, bill_number text, memo text);
  create table wave_history.date_overrides (business_id text, wave_transaction_id text, counts_on date, wave_date date);
  create table wave_history.excluded_transactions (business_id text, wave_transaction_id text);
  create table wave_history.cash_imports (id bigint primary key, company text, basis text, currency text);
  create table wave_history.cash_entries (import_id bigint, source_row int, posted_date date, account_key text, account_name text, description text,
    debit_minor bigint, credit_minor bigint, primary key (import_id, source_row));
  create table wave_history.cash_mappings (account_key text primary key, kind text);
  grant select on all tables in schema wave_history to service_role;
`);
const r0 = await db.exec(REFILES).then(() => null, (e) => e.message);
check('the live readers (wave-history-account-refiles.sql) load', r0 === null, r0);
await db.exec('grant select on all tables in schema wave_history to service_role');

// KTC, March 2025 (import month 2025-03-01, revision 2 current; revision 1 is an old copy that must never count)
const A = { bank: ['bank', 'Chase 1234', 'Cash and Bank', 'Asset', 'asset'], meals: ['meals', 'Meals', 'Operating Expense', 'Expense', 'expense'],
  travel: ['travel', 'Travel', 'Operating Expense', 'Expense', 'expense'], sales: ['sales', 'Sales', 'Income', 'Income', 'income'],
  wages: ['wages', 'Wages', 'Payroll Expense', 'Expense', 'expense'], loan: ['loan', 'Loan from bank', 'Loan', 'Liability', 'liability'] };
let row = 0; const ktcRows = [];
function line(rev, txn, acc, debit, credit, date) { row++; ktcRows.push([rev, row, txn, A[acc], debit, credit, date || '2025-03-10']); return row; }
const R = {};
R.t1bank = line(2, 'T1', 'bank', 0, 10000); R.t1meals = line(2, 'T1', 'meals', 10000, 0);
R.t2meals = line(2, 'T2', 'meals', 5000, 0); R.t2bank = line(2, 'T2', 'bank', 0, 5000);
R.t3sales = line(2, 'T3', 'sales', 0, 50000); R.t3bank = line(2, 'T3', 'bank', 50000, 0);
R.t4wages = line(2, 'T4', 'wages', 30000, 0); R.t4bank = line(2, 'T4', 'bank', 0, 30000);
R.t5travel = line(2, 'T5', 'travel', 2000, 0); R.t5bank = line(2, 'T5', 'bank', 0, 2000);
R.t6meals = line(2, 'T6', 'meals', 700, 0); R.t6bank = line(2, 'T6', 'bank', 0, 700); // T6 is excluded (a duplicate)
R.t7meals_a = line(2, 'T7', 'meals', 300, 0); R.t7meals_b = line(2, 'T7', 'meals', 200, 0); R.t7bank = line(2, 'T7', 'bank', 0, 500); // two meals lines, one transaction
R.t8loan = line(2, 'T8', 'loan', 0, 100); R.t8bank = line(2, 'T8', 'bank', 100, 0);
// T9: two Meals lines of one transaction on different days (Codex 12 Dec: test a realistic two-line same-account transaction and a restricted window)
R.t9meals_a = line(2, 'T9', 'meals', 400, 0, '2025-04-15'); R.t9meals_b = line(2, 'T9', 'meals', 100, 0, '2025-03-20'); R.t9bank = line(2, 'T9', 'bank', 0, 500, '2025-04-15');
R.old = line(1, 'T1', 'travel', 999999, 0); // revision 1 (not current)
await q(`insert into wave_history.imports values ('ktc','2025-03-01',1,false,'USD','a'),('ktc','2025-03-01',2,true,'USD','b')`);
for (const [rev, sr, txn, a, d, c, dt] of ktcRows) {
  await q(`insert into wave_history.entries values ('ktc','2025-03-01',$1,$2,$3,'ref','desc',$4,$5,$6,$7,'',$8,$9,$10)`, [rev, sr, dt, a[0], a[1], a[2], a[3], a[4], d, c]);
  await q(`insert into wave_history.entry_details values ('ktc','2025-03-01',$1,$2,$3,'','','','','','')`, [rev, sr, txn]);
}
await q(`insert into wave_history.excluded_transactions values ('ktc','T6')`);
await q(`insert into wave_history.entries values ('ktc','2025-03-01',2,99,'2025-03-11','ref','no detail','meals','Meals','Operating Expense','Expense','','expense',100,0)`); // no entry_details row

await db.exec(MAIN).then(() => check('AGW SQL runs', true), (e) => check('AGW SQL runs', false, e.message));

const by = '11111111-1111-4111-8111-111111111111';
async function ktcMove(month, sr, to, expected, opts) {
  const o = Object.assign({ reason: 'test', by, payroll: false, notBefore: null, lines: 1 }, opts || {});
  const rows = await asService(`select public.wave_history_move_line(p_month => $1, p_row => $2, p_to_account_key => $3, p_expected_account => $4, p_reason => $5, p_by => $6, p_allow_payroll => $7, p_not_before => $8, p_expected_lines => $9) as r`,
    [month, sr, to, expected, o.reason, o.by, o.payroll, o.notBefore, o.lines]);
  return rows[0].r;
}
async function totals() { const rows = await asService(`select public.wave_history_ledger_totals('ktc','2025-01-01','2025-12-31') as t`); const m = {}; rows[0].t.forEach((a) => { m[a.account_key] = a; }); return m; }
async function lineName(sr) { const rows = await asService(`select public.wave_history_ledger_lines('ktc','2025-01-01','2025-12-31',null,null,1000) as l`); const x = rows[0].l.filter((l) => l.source_row === sr)[0]; return x ? x.account_name : null; }

const before = await totals();
check('before: Meals = 100 + 50 + 3 + 2 + 4 + 1 + 1 (the excluded duplicate and revision 1 never count)', Number(before.meals.debit_minor) === 16100, before.meals);
// the P&L and balance sheet of the same period around one move (Codex 12 Dec: review a category change against same-period P&L/BS totals)
const GROUP_OF = {}; Object.values(A).forEach((a) => { GROUP_OF[a[0]] = a[3]; });
const netOf = (m) => Object.values(m).reduce((s, a) => s + (GROUP_OF[a.account_key] === 'Income' ? Number(a.credit_minor) - Number(a.debit_minor) : GROUP_OF[a.account_key] === 'Expense' ? Number(a.credit_minor) - Number(a.debit_minor) : 0), 0);
const bsOf = (m) => Object.values(m).filter((a) => GROUP_OF[a.account_key] === 'Asset' || GROUP_OF[a.account_key] === 'Liability').map((a) => a.account_key + ':' + (Number(a.debit_minor) - Number(a.credit_minor))).sort().join('|');
{
  const r1 = await ktcMove('2025-03-01', R.t2meals, 'sales', 'Meals');
  const t1 = await totals();
  check('P&L/BS: an expense line moved into an income account — Meals down 50, Sales income down 50, net profit the same, every balance-sheet account the same',
    r1.ok === true && Number(t1.meals.debit_minor) === Number(before.meals.debit_minor) - 5000 && Number(t1.sales.debit_minor) === Number(before.sales.debit_minor) + 5000 && netOf(t1) === netOf(before) && bsOf(t1) === bsOf(before), [r1, netOf(t1), netOf(before)]);
  const r2 = await ktcMove('2025-03-01', R.t2meals, 'meals', 'Sales');
  check('P&L/BS: moved back, every total is as before', r2.ok === true && JSON.stringify(await totals()) === JSON.stringify(before), r2);
}
let r = await ktcMove('2025-03-01', R.t1meals, 'travel', 'Meals');
check('KTC: a Meals line moves to Travel', r.ok === true && r.account === 'Travel' && r.before === 'Meals' && r.lines_moved === 1, r);
let t = await totals();
check('KTC: Travel now 20 + 100, Meals down by 100 — the move shows in the P&L totals', Number(t.travel.debit_minor) === 12000 && Number(t.meals.debit_minor) === 6100, [t.travel, t.meals]);
check('KTC: the bank side of the same transaction is untouched', Number(t.bank.credit_minor) === Number(before.bank.credit_minor) && Number(t.bank.debit_minor) === Number(before.bank.debit_minor));
check('KTC: the line itself now reads Travel', (await lineName(R.t1meals)) === 'Travel');
check('KTC: nothing in the archive changed (the entry still says Meals)', (await q(`select account_name from wave_history.entries where revision = 2 and source_row = $1`, [R.t1meals]))[0].account_name === 'Meals');
r = await ktcMove('2025-03-01', R.t1meals, 'sales', 'Meals');
check('KTC: refused when the screen showed an old account (someone moved it meanwhile)', r.ok === false && r.code === 'changed' && r.account === 'Travel', r);
r = await ktcMove('2025-03-01', R.t1bank, 'travel', 'Chase 1234');
check('KTC: a bank line never moves', r.ok === false && r.code === 'not_income_expense', r);
r = await ktcMove('2025-03-01', R.t2meals, 'loan', 'Meals');
check('KTC: never into a loan / bank / owner account', r.ok === false && r.code === 'target_not_income_expense', r);
r = await ktcMove('2025-03-01', R.t2meals, 'nope', 'Meals');
check('KTC: an account that is not in the books is refused', r.ok === false && r.code === 'target_not_found', r);
r = await ktcMove('2025-03-01', R.t4wages, 'travel', 'Wages');
check('KTC: payroll out — refused unless the app allows payroll (super admin)', r.ok === false && r.code === 'payroll', r);
r = await ktcMove('2025-03-01', R.t2meals, 'wages', 'Meals');
check('KTC: payroll in — refused unless allowed', r.ok === false && r.code === 'payroll', r);
r = await ktcMove('2025-03-01', R.t4wages, 'travel', 'Wages', { payroll: true });
check('KTC: payroll moves when allowed', r.ok === true && r.account === 'Travel', r);
r = await ktcMove('2025-03-01', R.t6meals, 'travel', 'Meals');
check('KTC: a left-out (duplicate) transaction is refused', r.ok === false && r.code === 'excluded', r);
r = await ktcMove('2025-03-01', 99, 'travel', 'Meals');
check('KTC: a line with no Wave transaction number is refused', r.ok === false && r.code === 'no_transaction', r);
r = await ktcMove('2025-03-01', 5000, 'travel', 'Meals');
check('KTC: an unknown line is refused', r.ok === false && r.code === 'not_found', r);
r = await ktcMove('2025-03-01', R.old, 'meals', 'Travel');
check('KTC: a line of an old (not current) copy is not found', r.ok === false && r.code === 'not_found', r);
r = await ktcMove('2025-03-01', R.t2meals, 'travel', 'Meals', { notBefore: '2025-04-01' });
check('KTC: a line before the person’s history window is refused', r.ok === false && r.code === 'before_window', r);
r = await ktcMove('2025-03-01', R.t2meals, 'travel', 'Meals', { reason: '  ' });
check('KTC: a move needs a reason', r.ok === false && r.code === 'reason', r);
r = await ktcMove('2025-03-01', R.t2meals, 'travel', 'Meals', { by: null });
check('KTC: a move needs who', r.ok === false && r.code === 'who', r);
r = await ktcMove('2025-03-01', R.t2meals, 'meals', 'Meals');
check('KTC: moving to where it already is changes nothing', r.ok === true && r.unchanged === true, r);
const histT7 = Number((await q(`select count(*) n from wave_history.line_move_history`))[0].n);
r = await ktcMove('2025-03-01', R.t7meals_a, 'travel', 'Meals');
check('KTC: two Meals lines of ONE Wave transaction, the screen confirmed 1 — refused with BOTH lines listed, nothing written', r.ok === false && r.code === 'group' && r.lines_moved === 2 && r.account === 'Meals' &&
  Array.isArray(r.group_lines) && r.group_lines.length === 2 && r.group_lines.map((g) => g.row).join() === R.t7meals_a + ',' + R.t7meals_b && r.group_lines[1].debit_minor === 200 &&
  (await lineName(R.t7meals_a)) === 'Meals' && (await lineName(R.t7meals_b)) === 'Meals' && Number((await q(`select count(*) n from wave_history.line_move_history`))[0].n) === histT7, r);
r = await ktcMove('2025-03-01', R.t7meals_a, 'travel', 'Meals', { lines: 3 });
check('KTC: a wrong count (3 for 2) is refused too', r.ok === false && r.code === 'group' && r.lines_moved === 2, r);
r = await ktcMove('2025-03-01', R.t7meals_a, 'travel', 'Meals', { lines: 2 });
check('KTC: confirmed for 2 — both lines move together (and the answer says 2)', r.ok === true && r.lines_moved === 2 && (await lineName(R.t7meals_b)) === 'Travel', r);
const h7 = (await q(`select moved_lines from wave_history.line_move_history where wave_transaction_id = 'T7' order by id desc limit 1`))[0];
check('KTC: the history names every line that moved', h7 && Array.isArray(h7.moved_lines) && h7.moved_lines.length === 2 && h7.moved_lines.map((x) => x.row).join() === R.t7meals_a + ',' + R.t7meals_b, h7);
r = await ktcMove('2025-03-01', R.t9meals_a, 'travel', 'Meals', { lines: 2, notBefore: '2025-04-01' });
check('KTC: the picked line is inside the person’s window but its partner line is not — refused, nothing written', r.ok === false && r.code === 'before_window' && (await lineName(R.t9meals_a)) === 'Meals' && (await lineName(R.t9meals_b)) === 'Meals', r);
r = await ktcMove('2025-03-01', R.t9meals_a, 'travel', 'Meals', { lines: 2, notBefore: '2025-03-01' });
check('KTC: with both lines inside the window it moves (2 lines)', r.ok === true && r.lines_moved === 2, r);
r = await ktcMove('2025-03-01', R.t9meals_a, 'meals', 'Travel', { lines: 2 });
check('KTC: and back', r.ok === true && (await lineName(R.t9meals_b)) === 'Meals', r);
r = await ktcMove('2025-03-01', R.t1meals, 'meals', 'Travel');
check('KTC: moving it back works', r.ok === true && r.account === 'Meals' && (await lineName(R.t1meals)) === 'Meals', r);
const hist = await q(`select * from wave_history.line_move_history where book = 'ktc' and line_ref = $1 order by id`, ['2025-03-01#' + R.t1meals]);
check('KTC: both moves are in the history, the second keeps the row it replaced; each names its one line', hist.length === 2 && hist[0].replaced_row === null && hist[1].replaced_row && hist[1].replaced_row.to_account_key === 'travel' && hist[1].before_account_name === 'Travel' &&
  hist.every((h) => Array.isArray(h.moved_lines) && h.moved_lines.length === 1 && h.moved_lines[0].row === R.t1meals), hist);
check('KTC: the move row is updated, never deleted (one row for T1 / Meals)', Number((await q(`select count(*) n from wave_history.account_refiles where from_account_key = 'meals' and wave_transaction_id = 'T1'`))[0].n) === 1);
t = await totals();
const sum = (m, k) => Object.values(m).reduce((s, a) => s + Number(a[k]), 0);
check('KTC: total debits and credits of the books never change with moves', sum(t, 'debit_minor') === sum(before, 'debit_minor') && sum(t, 'credit_minor') === sum(before, 'credit_minor'));
check('KTC: the API roles cannot call the move (anon)', await refused('anon', `select public.wave_history_move_line('2025-03-01', 2, 'travel', 'Meals', 'x', '${by}')`));
check('KTC: the API roles cannot call the move (signed-in browser)', await refused('authenticated', `select public.wave_history_move_line('2025-03-01', 2, 'travel', 'Meals', 'x', '${by}')`));
check('KTC: the API roles cannot read the move history', await refused('authenticated', 'select * from wave_history.line_move_history'));

// Nextrade Wave cash history
await q(`insert into wave_history.cash_imports values (7, 'Nextrade LLC', 'cash', 'USD'), (8, 'Other Co', 'cash', 'USD')`);
await q(`insert into wave_history.cash_mappings values ('c_bank','asset'), ('c_office','expense'), ('c_freight','cogs'), ('c_loan','liability'), ('c_sales','income')`);
const cash = [[1, 'c_bank', 'Chase 9909', 0, 4000], [2, 'c_office', 'Office', 4000, 0], [3, 'c_supplies', 'Supplies', 1500, 0], [4, 'c_freight', 'Freight', 900, 0],
  [5, 'c_loan', 'Loan from bank', 0, 100], [6, 'c_sales', 'Sales', 0, 8000], [7, 'c_pay', 'Payroll', 2500, 0]];
for (const c of cash) { await q(`insert into wave_history.cash_entries values (7, $1, '2025-05-02', $2, $3, 'desc', $4, $5)`, c); }
await q(`insert into wave_history.cash_entries values (8, 1, '2025-05-02', 'c_office', 'Office', 'other company', 777, 0)`);
const KEYS = ['c_office', 'c_supplies', 'c_freight', 'c_sales', 'c_pay']; // what the app counts in the P&L (cashAccountClass)
async function cashMove(sr, to, expected, opts) {
  const o = Object.assign({ reason: 'test', by, payroll: false, notBefore: null, keys: KEYS, imp: 7 }, opts || {});
  const rows = await asService(`select public.tax_pack_cash_move_line(p_import => $1, p_row => $2, p_to_account_key => $3, p_expected_account => $4, p_pnl_keys => $5, p_reason => $6, p_by => $7, p_allow_payroll => $8, p_not_before => $9) as r`,
    [o.imp, sr, to, expected, o.keys, o.reason, o.by, o.payroll, o.notBefore]);
  return rows[0].r;
}
async function cashTotals() { const rows = await asService(`select public.tax_pack_cash_totals('2025-01-01','2025-12-31') as t`); const m = {}; rows[0].t.forEach((a) => { m[a.account_key] = a; }); return m; }
async function cashLine(sr) { const rows = await asService(`select public.tax_pack_cash_lines('2025-01-01','2025-12-31',null,null,1000) as l`); return rows[0].l.filter((l) => l.source_row === sr && l.import_id === 7)[0]; }
const cb = await cashTotals();
check('Nextrade: before — Office 40, Supplies 15, the other company’s import never counts', Number(cb.c_office.debit_minor) === 4000 && Number(cb.c_supplies.debit_minor) === 1500, cb.c_office);
r = await cashMove(2, 'c_supplies', 'Office');
check('Nextrade: an Office line moves to Supplies', r.ok === true && r.account === 'Supplies' && r.before === 'Office', r);
let ct = await cashTotals();
check('Nextrade: Supplies now 55, Office gone from the period (its only line moved)', Number(ct.c_supplies.debit_minor) === 5500 && Number(ct.c_supplies.moved_lines) === 1 && !ct.c_office, ct);
const cl = await cashLine(2);
check('Nextrade: the line reads Supplies and says it was Office', cl.account_name === 'Supplies' && cl.account_key === 'c_supplies' && cl.moved_from === 'Office' && cl.moved_from_key === 'c_office', cl);
check('Nextrade: an unmoved line has no moved_from', (await cashLine(3)).moved_from === null);
r = await cashMove(2, 'c_freight', 'Office');
check('Nextrade: refused when the screen showed an old account', r.ok === false && r.code === 'changed' && r.account === 'Supplies', r);
r = await cashMove(1, 'c_office', 'Chase 9909');
check('Nextrade: a bank line never moves', r.ok === false && r.code === 'not_income_expense', r);
r = await cashMove(3, 'c_loan', 'Supplies');
check('Nextrade: never into a loan account', r.ok === false && r.code === 'target_not_income_expense', r);
r = await cashMove(3, 'c_freight', 'Supplies', { keys: ['c_freight'] });
check('Nextrade: a line whose account the app does not count in the P&L is refused', r.ok === false && r.code === 'not_income_expense', r);
r = await cashMove(3, 'c_pay', 'Supplies');
check('Nextrade: payroll in — refused unless allowed', r.ok === false && r.code === 'payroll', r);
r = await cashMove(7, 'c_office', 'Payroll');
check('Nextrade: payroll out — refused unless allowed', r.ok === false && r.code === 'payroll', r);
r = await cashMove(3, 'c_freight', 'Supplies', { imp: 8 });
check('Nextrade: a line of another company’s import is not found', r.ok === false && r.code === 'not_found', r);
r = await cashMove(3, 'c_freight', 'Supplies', { notBefore: '2025-06-01' });
check('Nextrade: before the window is refused', r.ok === false && r.code === 'before_window', r);
r = await cashMove(3, 'c_office', 'Supplies', { keys: ['c_supplies', 'c_freight', 'c_sales'] });
check('Nextrade: a line never moves into an account the app does not list (Office not listed here)', r.ok === false && r.code === 'target_not_income_expense', r);
r = await cashMove(2, 'c_office', 'Supplies', { keys: ['c_supplies', 'c_freight', 'c_sales'] });
check('Nextrade: a moved line can always go back to where Wave filed it, even when that account is no longer listed', r.ok === true && r.account === 'Office', r);
ct = await cashTotals();
const csum = (m, k) => Object.values(m).reduce((s, a) => s + Number(a[k]), 0);
check('Nextrade: totals back to where they started', Number(ct.c_office.debit_minor) === 4000 && Number(ct.c_supplies.debit_minor) === 1500 && csum(ct, 'debit_minor') === csum(cb, 'debit_minor'));
const ch = await q(`select * from wave_history.line_move_history where book = 'nextrade_cash' order by id`);
check('Nextrade: both moves are in the history', ch.length === 2 && ch[1].replaced_row && ch[1].replaced_row.to_account_key === 'c_supplies', ch);
check('Nextrade: the API roles cannot call the move', await refused('authenticated', `select public.tax_pack_cash_move_line(7, 3, 'c_freight', 'Supplies', '{}', 'x', '${by}')`));
check('Nextrade: the API roles cannot read the move rows', await refused('anon', 'select * from wave_history.cash_line_refiles'));

// a second run of the file changes nothing (safe to run again)
const histBefore = Number((await q('select count(*) n from wave_history.line_move_history'))[0].n);
await db.exec(MAIN).then(() => check('AGW SQL runs a second time', true), (e) => check('AGW SQL runs a second time', false, e.message));
check('the second run kept every history row', Number((await q('select count(*) n from wave_history.line_move_history'))[0].n) === histBefore && histBefore >= 6, histBefore);

// undo: readers back as today, the move functions gone, every row kept
await q(`insert into wave_history.cash_line_refiles values (7, 3, 'c_freight', 'Freight', 'test', 'x', now())`);
await db.exec(BACK).then(() => check('ROLLBACK runs', true), (e) => check('ROLLBACK runs', false, e.message));
ct = await cashTotals();
check('after ROLLBACK the Nextrade readers ignore moves again (Supplies back to 15 with its moved line)', Number(ct.c_supplies.debit_minor) === 1500 && ct.c_supplies.moved_lines === undefined, ct.c_supplies);
check('after ROLLBACK the move functions are gone', Number((await q(`select count(*) n from pg_proc where proname in ('wave_history_move_line','tax_pack_cash_move_line')`))[0].n) === 0);
check('after ROLLBACK every history row and move row is kept', Number((await q('select count(*) n from wave_history.line_move_history'))[0].n) >= 6 && Number((await q('select count(*) n from wave_history.cash_line_refiles'))[0].n) === 2);

await db.close();
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
