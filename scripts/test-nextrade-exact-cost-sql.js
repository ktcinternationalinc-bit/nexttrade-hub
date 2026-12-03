// NT exact cost matching — the exact-match SQL on a disposable in-memory PostgreSQL (PGlite). Synthetic data only; no live database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

(async () => {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  let passed = 0;
  const ok = name => { passed++; console.log('PASS ' + name); };
  const root = path.resolve(__dirname, '..');
  const mappingSql = fs.readFileSync(path.join(root, 'sql/nextrade-cost-mapping.sql'), 'utf8');
  const unitFn = mappingSql.match(/create or replace function public\.nextrade_cost_mapping_unit[\s\S]*?\$\$;/i)[0];

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.users (id uuid primary key, role text);
    create schema hub_private;
    create table public.test_payroll_bills (id uuid primary key);
    create function hub_private.bill_is_payroll(p_bill uuid) returns boolean language sql stable as
      'select exists (select 1 from public.test_payroll_bills where id = p_bill)';
    create table public.nextrade_sales_invoices (id uuid primary key, company_id text, source_business_id text, source_hash text,
      invoice_number text, invoice_date date, currency text, status text, included boolean);
    create table public.nextrade_invoice_evidence (id uuid primary key default gen_random_uuid(), invoice_id uuid, company_id text,
      invoice_source_hash text, lines jsonb);
    create table public.vendor_bills (id uuid primary key, vendor_name text, bill_number text, bill_date date, currency text,
      release_number text, record_status text, disputed boolean, wave_business_id text);
    create table public.vendor_bill_lines (id uuid primary key, bill_id uuid references public.vendor_bills(id), line_kind text,
      description text, qty numeric, unit text, amount numeric, cost_amount numeric);
    ${unitFn}
    create function public.nextrade_cost_unit_projection(public.nextrade_invoice_evidence) returns jsonb language sql as 'select null::jsonb';
  `);
  await db.exec(fs.readFileSync(path.join(root, 'sql/nextrade-exact-cost-matches.sql'), 'utf8'));
  ok('SQL installs on a clean database');
  await db.exec(fs.readFileSync(path.join(root, 'sql/nextrade-exact-cost-matches.sql'), 'utf8'));
  ok('SQL re-runs without error');

  const U = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const ACTOR = U(999), NT = 'ab963999-2347-4d70-9c92-1795c39c6f21';
  await db.query('insert into public.users values ($1,$2),($3,$4)', [ACTOR, 'staff', U(998), 'super_admin']);
  const line = (pos, extra = {}) => ({ position: pos, line_kind: 'product', description: 'ARPC', quantity: '9068', unit: 'lb', amount: 1450.88, ...extra });
  async function invoice(n, { number = '1001-1581', date = '2026-06-10', included = true, hash = 'h' + n, lines = [line(1)] } = {}) {
    await db.query('insert into public.nextrade_sales_invoices values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [U(n), 'NEXTRADE_BOOKS', NT, hash, number, date, 'USD', 'POSTED', included]);
    await db.query('insert into public.nextrade_invoice_evidence (invoice_id, company_id, invoice_source_hash, lines) values ($1,$2,$3,$4)', [U(n), 'NEXTRADE_BOOKS', hash, JSON.stringify(lines)]);
  }
  async function bill(n, { release = null, disputed = false, date = '2026-06-08', status = 'active' } = {}) {
    await db.query('insert into public.vendor_bills values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [U(n), 'NexPac Corporation', 'B' + n, date, 'USD', release, status, disputed, null]);
  }
  async function bline(n, b, description, qty, unit, amount) {
    await db.query('insert into public.vendor_bill_lines values ($1,$2,$3,$4,$5,$6,$7,$8)', [U(n), U(b), 'item', description, qty, unit, amount, null]);
  }
  const set = async (p) => (await db.query('select public.hub_set_nextrade_cost_match($1::jsonb) r', [JSON.stringify({ actor: ACTOR, ...p })])).rows[0].r;
  const remove = async (p) => (await db.query('select public.hub_remove_nextrade_cost_match($1::jsonb) r', [JSON.stringify({ actor: ACTOR, ...p })])).rows[0].r;
  const refused = async (promise, code) => { await assert.rejects(promise, e => new RegExp(code).test(e.message), code); };

  await invoice(1); await invoice(2, { number: '1001-1582' }); await invoice(3, { included: false, number: '1001-1583' });
  await invoice(4, { number: '1001-1584', lines: [line(1, { description: 'AFOC', quantity: '5630', unit: 'yard' }), { position: 2, line_kind: 'service', description: 'Rewinding', quantity: '1', amount: 178 }] });
  await bill(10); await bline(11, 10, 'Cambridge PVC (LBS)', 6000, 'LBS', 600);
  await bill(20); await bline(21, 20, 'Cambridge PVC (LBS)', 5000, 'LBS', 333.33);
  await bill(30); await bline(31, 30, 'Texas Paper (LBS)', 13192.5, 'LBS', 659.63);
  await bill(40); await bline(41, 40, 'Cambridge Obsoletes (YDS)', 10000, 'YDS', 12500);
  await bill(50, { release: '1001-1567' }); await bline(51, 50, 'Cambridge PVC (LBS)', 1000, 'LBS', 100);
  await bill(60, { disputed: true }); await bline(61, 60, 'Cambridge PVC (LBS)', 1000, 'LBS', 100);
  await bill(70); await bline(71, 70, 'Decking (CAM)', 1000, 'CAM', 110); await bline(72, 70, 'Cambridge Seconds (LBS)', 2000, '', 520);
  await bill(80); await bline(81, 80, 'Roll goods (LBS)', 1000, 'LBS', 100);
  await invoice(5, { number: '1001-1590' }); await bill(90, { release: '1001-1590' }); await bline(91, 90, 'Roll goods (LBS)', 500, 'LBS', 50);
  await invoice(6, { number: 'NT-77' });
  const base = { invoice_id: U(1), source_hash: 'h1', line_position: 1 };

  const first = await set({ ...base, bill_line_id: U(11), quantity: '6000' });
  assert.equal(first.state, 'active'); assert.equal(Number(first.quantity), 6000); assert.equal(first.unit, 'lb'); assert.equal(first.product_code, 'ARPC');
  assert.equal(Number(first.sold_quantity), 9068);
  assert.deepEqual([Number(first.bill_line_qty), Number(first.bill_line_cost), first.bill_line_unit, first.bill_line_description], [6000, 600, 'lb', 'Cambridge PVC (LBS)']);
  ok('a match is saved with the sale line, unit and code from the invoice evidence, and a copy of the bill line as it was');
  await refused(set({ invoice_id: U(5), source_hash: 'h5', line_position: 1, bill_line_id: U(81), quantity: '1' }), 'NT_MATCH_ORIGIN_UNKNOWN');
  const tied = await set({ invoice_id: U(5), source_hash: 'h5', line_position: 1, bill_line_id: U(91), quantity: '500' });
  assert.equal(Number(tied.quantity), 500);
  await refused(set({ invoice_id: U(6), source_hash: 'h6', line_position: 1, bill_line_id: U(72), quantity: '1' }), 'NT_MATCH_ORIGIN');
  ok('the warehouse must be proven: words on the line, or a bill tied to this release; an order with no 1001/1002 release is refused');
  await set({ ...base, bill_line_id: U(21), quantity: '3068' });
  await refused(set({ ...base, bill_line_id: U(72), quantity: '1' }), 'NT_MATCH_SALE_FULL');
  ok('never more matched than sold');
  await refused(set({ invoice_id: U(2), source_hash: 'h2', line_position: 1, bill_line_id: U(11), quantity: '1' }), 'NT_MATCH_BILL_LINE_FULL');
  const partial = await set({ invoice_id: U(2), source_hash: 'h2', line_position: 1, bill_line_id: U(21), quantity: '1932' });
  await refused(set({ invoice_id: U(2), source_hash: 'h2', line_position: 1, bill_line_id: U(21), quantity: '0.001' }), 'NT_MATCH_BILL_LINE_FULL');
  ok('a bill line is never used beyond what it holds, across orders');
  const two = { invoice_id: U(2), source_hash: 'h2', line_position: 1 };
  await refused(set({ ...two, bill_line_id: U(31), quantity: '1' }), 'NT_MATCH_ORIGIN');
  await refused(set({ ...two, bill_line_id: U(51), quantity: '1' }), 'NT_MATCH_RELEASE');
  await refused(set({ ...two, bill_line_id: U(61), quantity: '1' }), 'NT_MATCH_BILL');
  await refused(set({ ...two, bill_line_id: U(41), quantity: '1' }), 'NT_MATCH_UNIT');
  await refused(set({ ...two, bill_line_id: U(71), quantity: '1' }), 'NT_MATCH_UNIT');
  ok('Texas goods, another release, disputed bills, other units and unknown units are refused');
  await set({ ...two, bill_line_id: U(72), quantity: '2000' });
  ok('a bill line with an empty unit uses the unit in its description (LBS)');
  await refused(set({ ...two, source_hash: 'old', bill_line_id: U(72), quantity: '1' }), 'NT_MATCH_STALE');
  await refused(set({ invoice_id: U(3), source_hash: 'h3', line_position: 1, bill_line_id: U(72), quantity: '1' }), 'NT_MATCH_INVOICE');
  await refused(set({ ...two, bill_line_id: U(72), quantity: '0.0001' }), 'NT_MATCH_INVALID');
  await refused(set({ ...two, bill_line_id: U(72), quantity: '-1' }), 'NT_MATCH_INVALID');
  await refused(set({ ...two, bill_line_id: U(72), quantity: '1', floor: '2026-07-01' }), 'NT_MATCH_INVOICE');
  ok('stale invoices, unselected invoices, bad quantities and dates outside the window are refused');
  const yards = await set({ invoice_id: U(4), source_hash: 'h4', line_position: 1, bill_line_id: U(41), quantity: '5630' });
  assert.equal(yards.unit, 'yd');
  await refused(set({ invoice_id: U(4), source_hash: 'h4', line_position: 2, bill_line_id: U(41), quantity: '1' }), 'NT_MATCH_LINE');
  ok('yards match yards; service lines cannot be matched');

  await refused(remove({ match_id: partial.id, reason: 'x' }), 'NT_MATCH_INVALID');
  const gone = await remove({ match_id: partial.id, reason: 'wrong bill' });
  assert.equal(gone.state, 'removed'); assert.equal(gone.remove_reason, 'wrong bill');
  await refused(remove({ match_id: partial.id, reason: 'again please' }), 'NT_MATCH_ALREADY_REMOVED');
  const rows = (await db.query('select count(*)::int n from public.nextrade_cost_matches')).rows[0].n;
  assert.equal(rows, 6);
  ok('remove keeps the row (state removed, who/when/why) — nothing is deleted');
  await set({ ...two, bill_line_id: U(21), quantity: '1932' });
  ok('removing a match frees its pounds again');
  await assert.rejects(db.query("update public.nextrade_cost_matches set state = 'removed' where id = $1", [first.id]), /removed_audit/);
  ok('a removal without who/when/why is refused by the table itself');

  const priv = (await db.query(`select has_table_privilege('service_role','public.nextrade_cost_matches','DELETE') del,
    has_table_privilege('anon','public.nextrade_cost_matches','SELECT') anon_read, has_table_privilege('authenticated','public.nextrade_cost_matches','SELECT') auth_read,
    has_function_privilege('authenticated','public.hub_set_nextrade_cost_match(jsonb)','EXECUTE') auth_exec,
    (select relrowsecurity from pg_class where oid = 'public.nextrade_cost_matches'::regclass) rls`)).rows[0];
  assert.deepEqual(priv, { del: false, anon_read: false, auth_read: false, auth_exec: false, rls: true });
  ok('no DELETE grant, no browser access, row security on');

  await invoice(7, { number: '1001-1600' });
  await bill(100); await bline(101, 100, 'Cambridge PVC (LBS)', 100, 'LBS', 25);
  await db.query('insert into public.test_payroll_bills values ($1)', [U(100)]);
  const restricted = { invoice_id: U(7), source_hash: 'h7', line_position: 1, bill_line_id: U(101), quantity: '10' };
  const before = (await db.query('select count(*)::int n from public.nextrade_cost_matches')).rows[0].n;
  await refused(set(restricted), 'NT_MATCH_FORBIDDEN');
  await refused(set({ ...restricted, actor: U(997) }), 'NT_MATCH_FORBIDDEN');
  assert.equal((await db.query('select count(*)::int n from public.nextrade_cost_matches')).rows[0].n, before);
  ok('payroll save and unknown actors fail inside the SQL step without creating rows');
  const privateMatch = await set({ ...restricted, actor: U(998) });
  ok('verified super-admin can match payroll evidence');
  await refused(remove({ match_id: privateMatch.id, reason: 'wrong line' }), 'NT_MATCH_FORBIDDEN');
  assert.equal((await db.query('select state from public.nextrade_cost_matches where id=$1', [privateMatch.id])).rows[0].state, 'active');
  const privateGone = await remove({ match_id: privateMatch.id, reason: 'wrong line', actor: U(998) });
  assert.equal(privateGone.state, 'removed');
  ok('payroll removal is refused for staff, allowed and audited for super-admin');
  await db.query('insert into public.test_payroll_bills values ($1)', [U(10)]);
  await refused(remove({ match_id: first.id, reason: 'category changed' }), 'NT_MATCH_FORBIDDEN');
  assert.equal((await db.query('select state from public.nextrade_cost_matches where id=$1', [first.id])).rows[0].state, 'active');
  ok('bill reclassified as payroll after matching is protected at removal time');

  console.log(passed + ' SQL checks passed (PGlite, synthetic data).');
  await db.close();
})().catch(error => { console.error(error); process.exit(1); });
