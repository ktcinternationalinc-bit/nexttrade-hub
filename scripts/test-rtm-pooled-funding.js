// In-memory PostgreSQL only. Exercise the real reconciliation and undo migrations
// against small fixtures for the pre-existing Funds writers and their guards.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
const migration = name => fs.readFileSync(path.join(__dirname, '..', 'sql', name + '.sql'), 'utf8');
const snapshot = { date: '2026-10-18', amount: 10000, currency: 'USD', account_id: 'rtm', name: 'RTM wire' };
const portion = (bill, amount) => ({ bill_id: id(bill), amount });
const base = {
  action: 'approve', actor: id(9), request_id: 'pooled-test-1', reason: 'Statement verified',
  bank_transaction_id: id(1), bank_snapshot: snapshot, bank_fee: 0, already_paid: true,
  pool: true, eligible_funding_ids: [id(3), id(2)], prior_usage: [], allocations: [portion(4, 10000)],
};

async function install(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table plaid_accounts(plaid_account_id text primary key, type text, mask text, wave_business_id text, is_private boolean default false);
    create table bank_transactions(id uuid primary key, date date, posted_date date, amount_abs numeric, iso_currency text default 'USD',
      name text, merchant_name text, account_id text, wave_business_id text, direction text default 'out', pending boolean default false,
      review_status text, transfer_group_id uuid, matched_invoice_id uuid, third_party_payer text, linked_type text, company_category text,
      fixture_status text default 'needs_reconciliation', fixture_reserved numeric default 0);
    create table vendor_bills(id uuid primary key, wave_business_id text, total_amount numeric, record_status text default 'active',
      validation_status text default 'validated', disputed boolean default false, currency text default 'USD', paid_via text);
    create table party_opening_balances(id uuid primary key default gen_random_uuid(), party text, as_of date, amount numeric,
      corrects_id uuid, visible_to_staff boolean, request_id text unique, reason text, created_by uuid, created_at timestamptz default now());
    create table vendor_bill_payments(id uuid primary key default gen_random_uuid(), bill_id uuid references vendor_bills(id),
      bank_transaction_id uuid references bank_transactions(id), amount numeric check(amount>0), paid_date date, voided boolean default false,
      party_opening_id uuid references party_opening_balances(id), request_id text, method text, created_by uuid,
      check(bank_transaction_id is null or party_opening_id is null));
    create table company_bill_links(id uuid, bill_id uuid, company_id text, status text);
    create table wire_packages(id uuid, bank_transaction_id uuid, status text);
    create table wire_package_lines(id uuid, bill_id uuid, is_open boolean, payment_id uuid);
    create table rtm_wire_plans(id uuid primary key default gen_random_uuid(), allocations jsonb, status text, bank_transaction_id uuid,
      wire_date date, currency text default 'USD', bills_total numeric, bank_fee numeric default 0, created_by uuid,
      reconciliation_id uuid, cancelled_at timestamptz, cancelled_by uuid, cancel_reason text, updated_at timestamptz);
    create table hub_audit_log(actor_id uuid, action text, entity text, entity_id text, details jsonb);
    create function public.clickbooks_us_payables_status() returns jsonb language sql as $$
      select jsonb_build_object('locked_through',nullif(current_setting('fixture.locked_through',true),''),'installed',true) $$;
    create function public.hub_bill_credits(b uuid) returns numeric language sql as $$ select 0::numeric $$;
    create function public.hub_party_transfer_state(t uuid, e uuid) returns jsonb language sql set search_path=public as $$
      select jsonb_build_object('status',case when b.third_party_payer is null then 'not_a_company_transfer' else b.fixture_status end,
        'held',b.amount_abs-coalesce(
        (select sum(amount) from vendor_bill_payments p where p.bank_transaction_id=t and not p.voided),0), 'reserved',b.fixture_reserved)
      from bank_transactions b where id=t $$;
    create function public.hub_party_record_paid(p jsonb) returns jsonb language plpgsql set search_path=public as $$
    declare pid uuid;
    begin
      if not exists (select 1 from bank_transactions where id=(p->>'bank_transaction_id')::uuid and third_party_payer=p->>'party') then
        raise exception 'funding must be marked for this company before use';
      end if;
      perform set_config('hub.party_reconcile',p->>'request_id',true);
      insert into vendor_bill_payments(bill_id,bank_transaction_id,amount,paid_date,request_id,method,created_by)
      values ((p->'bills'->0->>'bill_id')::uuid,(p->>'bank_transaction_id')::uuid,(p->'bills'->0->>'amount')::numeric,
        (p->>'paid_date')::date,p->>'request_id','historical_reconciliation',(p->>'actor')::uuid) returning id into pid;
      return jsonb_build_object('payments',jsonb_build_array(pid));
    end $$;
    create function public.hub_party_opening_state(t uuid) returns jsonb language sql set search_path=public as $$
      select jsonb_build_object('found',true,'party',o.party,'id',o.id,'as_of',o.as_of,'visible_to_staff',o.visible_to_staff,
        'held',o.amount+coalesce((select sum(amount) from party_opening_balances where corrects_id=t),0)
          -coalesce((select sum(amount) from vendor_bill_payments where party_opening_id=t and not voided),0))
      from party_opening_balances o where id=t $$;
    create function public.hub_party_opening_pay(p jsonb) returns jsonb language plpgsql set search_path=public as $$
    declare pid uuid; s jsonb := hub_party_opening_state((p->>'opening_id')::uuid); b uuid := (p->'bills'->0->>'bill_id')::uuid;
    begin
      if s is null or s->>'party' is distinct from p->>'party' or (s->>'held')::numeric < (p->'bills'->0->>'amount')::numeric
         or (p->>'paid_date')::date < (s->>'as_of')::date then raise exception 'invalid opening use'; end if;
      update vendor_bills set paid_via=p->>'party' where id=b and paid_via is null;
      insert into vendor_bill_payments(bill_id,party_opening_id,amount,paid_date,request_id,method,created_by)
      values (b,(p->>'opening_id')::uuid,(p->'bills'->0->>'amount')::numeric,(p->>'paid_date')::date,
        p->>'request_id','rtm',(p->>'actor')::uuid) returning id into pid;
      return jsonb_build_object('payments',jsonb_build_array(pid));
    end $$;
    create function public.fixture_route_guard() returns trigger language plpgsql as $$
    begin
      if new.bank_transaction_id is not null and new.request_id is not null
        and new.request_id is distinct from current_setting('hub.party_reconcile',true) then raise exception 'wrong request setting'; end if;
      return new;
    end $$;
    create constraint trigger hub_party_payment_route after insert on vendor_bill_payments
      deferrable initially deferred for each row execute function fixture_route_guard();
  `);
  await db.exec(migration('rtm-bank-reconciliation'));
  await db.exec(migration('rtm-wire-send-and-undo'));
  await db.exec(migration('rtm-pooled-funding'));
}

async function seed(db) {
  await db.exec(`
    truncate table rtm_bank_payment_links, rtm_bank_reconciliations, vendor_bill_payments, vendor_bills, bank_transactions,
      plaid_accounts, party_opening_balances, wire_package_lines, wire_packages, rtm_wire_plans, hub_audit_log, company_bill_links;
    insert into plaid_accounts(plaid_account_id,type,mask,wave_business_id)
      values ('rtm','depository','8181','RTM_BOOKS'), ('rtm2','depository','8282','RTM_BOOKS'), ('ktc','depository','1234','${KTC}');
    insert into bank_transactions(id,date,amount_abs,name,account_id,wave_business_id,third_party_payer) values
      ('${id(1)}','2026-10-18',10000,'RTM wire','rtm','RTM_BOOKS',null),
      ('${id(2)}','2026-06-01',4000,'Online transfer to CHK ...8181 transaction#: 1234567890','ktc','${KTC}','RTM Capital'),
      ('${id(3)}','2026-10-18',6000,'Online transfer to CHK ...8181 transaction#: 2234567890','ktc','${KTC}','RTM Capital');
    insert into vendor_bills(id,wave_business_id,total_amount) values
      ('${id(4)}','${KTC}',10000), ('${id(5)}','${KTC}',10000), ('${id(6)}','${KTC}',10000);
    insert into party_opening_balances(id,party,as_of,amount,visible_to_staff,request_id) values
      ('${id(7)}','RTM Capital','2026-06-01',250.25,true,'rtm-8181-opening-20260601'),
      ('${id(8)}','RTM Capital','2026-06-01',50000,true,'another-opening');
  `);
}

async function suite(db) {
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const first = async (...args) => (await rows(...args))[0];
  const rpc = async (name, args) => (await first(`select public.${name}($1::jsonb) as result`, [JSON.stringify(args)])).result;
  const pool = patch => rpc('hub_rtm_bank_reconcile_pool', { ...base, ...patch });
  const legacy = patch => rpc('hub_rtm_bank_reconcile', { ...base, pool: false, ...patch });
  const payments = () => rows(`select bill_id,bank_transaction_id,party_opening_id,method,amount::float8 as amount
    from vendor_bill_payments where not voided order by bill_id,party_opening_id nulls last,bank_transaction_id nulls last`);
  const from = (bill, source, amount) => ({
    bill_id: id(bill), bank_transaction_id: source && source !== 7 ? id(source) : null,
    party_opening_id: source === 7 ? id(7) : null,
    method: source && source !== 7 ? 'historical_reconciliation' : 'rtm', amount,
  });
  const counts = () => first(`select (select count(*)::int from rtm_bank_reconciliations) recs,
    (select count(*)::int from rtm_bank_payment_links) links, (select count(*)::int from vendor_bill_payments) payments,
    (select count(*)::int from hub_audit_log) events, (select count(*)::int from vendor_bills where paid_via is not null) marked`);
  const rejects = async (patch, pattern = /HUB_GUARD:/) => {
    const before = await counts();
    await assert.rejects(pool(patch), pattern);
    assert.deepEqual(await counts(), before, 'a failed approval must not leave a partial reconciliation');
  };
  let count = 0;
  async function test(name, run) {
    await seed(db);
    try { await run(); count++; }
    catch (e) { console.error(`Failed: ${name}`); throw e; }
  }

  await test('historical and new settlements share the funding date rules, including the first week in January', async () => {
    for (const [paid, sent, expected] of [
      ['2026-05-21', '2026-05-21', 'week'],
      ['2026-05-21', '2026-05-14', 'week'],
      ['2026-05-21', '2026-05-13', 'earlier'],
      ['2026-05-21', '2026-01-01', 'earlier'],
      ['2026-05-21', '2026-05-22', null],
      ['2026-05-21', '2025-12-31', null],
      ['2026-01-01', '2025-12-25', 'boundary'],
      ['2026-01-07', '2025-12-31', 'boundary'],
      ['2026-01-07', '2025-12-30', null],
      ['2026-01-08', '2025-12-31', null],
      ['2025-01-01', '2024-12-31', null],
      ['2024-12-31', '2024-12-31', null],
    ]) {
      const result = await first('select public.hub_rtm_funding_window($1::date,$2::date) as category', [paid, sent]);
      assert.equal(result.category, expected, `${sent} funding for ${paid} payment`);
    }
  });

  await test('historical usage takes the closest prior source and leaves newer money for October', async () => {
    await db.exec(`
      update bank_transactions set date='2026-05-01' where id='${id(2)}';
      insert into bank_transactions(id,date,amount_abs,name,account_id,wave_business_id,third_party_payer) values
        ('${id(12)}','2026-05-20',2000,'Online transfer to CHK ...8181 transaction#: 3334567890','ktc','${KTC}','RTM Capital'),
        ('${id(14)}','2026-05-22',500,'Online transfer to CHK ...8181 transaction#: 4434567890','ktc','${KTC}','RTM Capital')`);
    const result = await pool({ eligible_funding_ids: [id(2), id(3), id(12), id(14)],
      prior_usage: [{ date: '2026-05-21', amount: 1000 }] });
    assert.equal(result.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 2, 2500), from(4, 3, 6000), from(4, 12, 1000), from(4, 14, 500)]);
  });

  await test('same day first, then remaining funds in the same year, excluding opening cash', async () => {
    const result = await pool({ allocations: [portion(4, 4250), portion(5, 5750)] });
    assert.equal(result.ok, true);
    assert.equal(result.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 3, 4250), from(5, 2, 4000), from(5, 3, 1750)]);
    const proof = await first(`select count(*)::int as n, bool_and(l.created_payment and p.created_by=$1 and p.paid_date='2026-10-18'
      and b.paid_via='RTM Capital') as valid, count(distinct p.request_id)::int as requests
      from rtm_bank_payment_links l join vendor_bill_payments p on p.id=l.payment_id join vendor_bills b on b.id=p.bill_id
      where l.reconciliation_id=$2 and l.reversed_at is null`, [id(9), result.id]);
    assert.deepEqual(proof, { n: 3, valid: true, requests: 3 });
  });

  await test('October 18 wire uses $9,000 on the day and $1,000 from October 12 ahead of older funds', async () => {
    await db.exec(`
      update bank_transactions set amount_abs=14500 where id='${id(3)}';
      insert into vendor_bill_payments(id,bill_id,bank_transaction_id,amount,paid_date,method)
        values ('${id(43)}','${id(6)}','${id(3)}',5500,'2026-10-25','historical_reconciliation');
      insert into bank_transactions(id,date,amount_abs,name,account_id,wave_business_id,third_party_payer) values
        ('${id(12)}','2026-10-12',20000,'Online transfer to CHK ...8181 transaction#: 3334567890','ktc','${KTC}','RTM Capital')`);
    const rec = await pool({ eligible_funding_ids: [id(2), id(12), id(3)] });
    assert.equal(rec.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 3, 9000), from(4, 12, 1000), from(6, 3, 5500)]);
  });

  await test('two October 12 transfers of $9,000 and $1,000 cover the October 18 wire', async () => {
    await db.exec(`update bank_transactions set date='2026-10-12',amount_abs=case when id='${id(2)}' then 9000 else 1000 end
      where account_id='ktc'`);
    assert.equal((await pool()).funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 2, 9000), from(4, 3, 1000)]);
  });

  await test('newest posting wins within the wider same-year fallback', async () => {
    await db.exec(`update bank_transactions set date='2026-10-10', posted_date='2026-10-01' where id='${id(3)}';
      update bank_transactions set date='2026-09-30', posted_date='2026-10-09' where id='${id(2)}'`);
    await pool({ allocations: [portion(4, 3000), portion(5, 7000)] });
    assert.deepEqual(await payments(), [from(4, 2, 3000), from(5, 2, 1000), from(5, 3, 6000)]);
  });

  for (const [paid, earlier, allow] of [
    ['2027-01-01', '2026-12-25', true],
    ['2027-01-07', '2026-12-31', true],
    ['2027-01-07', '2026-12-30', false],
    ['2027-01-08', '2026-12-31', false],
    ['2027-02-01', '2026-12-31', false],
    ['2027-01-01', '2026-06-01', false],
  ]) {
    await test(`payment ${paid} ${allow ? 'allows' : 'excludes'} prior funding on ${earlier}`, async () => {
      await db.query("update bank_transactions set date=$1 where account_id='rtm'", [paid]);
      await db.query('update bank_transactions set date=$1 where id=$2', [earlier, id(2)]);
      await db.query("update bank_transactions set date='2027-01-01' where id=$1", [id(3)]);
      const rec = await pool({ bank_snapshot: { ...snapshot, date: paid }, allocations: [portion(4, 5000), portion(5, 5000)] });
      assert.equal(rec.funding_pending, allow ? 0 : 4000);
      assert.equal((await first("select (details->>'december_to_january')::float8 as amount from hub_audit_log where action='rtm_bank_reconciled'")).amount,
        allow ? 4000 : 0);
      assert.deepEqual(await payments(), allow
        ? [from(4, 3, 5000), from(5, 2, 4000), from(5, 3, 1000)]
        : [from(4, 3, 5000), from(5, 3, 1000), from(5, null, 4000)]);
    });
  }

  await test('a funded RTM payment can leave another owned RTM depository account', async () => {
    await db.query("update bank_transactions set account_id='rtm2' where id=$1", [id(1)]);
    const rec = await pool({ bank_snapshot: { ...snapshot, account_id: 'rtm2' } });
    assert.equal(rec.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 2, 4000), from(4, 3, 6000)]);
  });

  await test('tie break by transfer ID, bank fee within debit', async () => {
    await db.exec(`update bank_transactions set date='2026-06-01' where id='${id(3)}'`);
    await pool({ allocations: [portion(4, '9999.99')], bank_fee: '0.01' });
    assert.deepEqual(await payments(), [from(4, 2, 4000), from(4, 3, 5999.99)]);
  });

  await test('wire reservations and outstanding plans count once, cancelled plans ignored', async () => {
    await db.exec(`update bank_transactions set fixture_reserved=125.50 where id='${id(2)}'`);
    for (const status of ['draft', 'to_sign', 'waiting', 'cancelled', 'linked']) {
      const entry = { ...portion(6, '100.01'), funding_id: id(2) };
      await db.query('insert into rtm_wire_plans(status,allocations) values($1,$2::jsonb)', [status, JSON.stringify([entry])]);
    }
    const result = await pool();
    assert.equal(result.funding_pending, 425.53);
    assert.deepEqual(await payments(), [from(4, 2, 3574.47), from(4, 3, 6000), from(4, null, 425.53)]);
    assert.deepEqual(await first('select count(*)::int as n from bank_transactions'), { n: 3 });
  });

  await test('bank starting cash never covers a new payment even when an opening has unused funds', async () => {
    await db.exec(`
      insert into party_opening_balances(party,as_of,amount,corrects_id,visible_to_staff,request_id)
        values('RTM Capital','2026-06-01',-10.16,'${id(7)}',true,'adjust-opening');
      insert into vendor_bill_payments(bill_id,party_opening_id,amount,paid_date,method,voided)
        values ('${id(6)}','${id(7)}',100,'2026-10-17','rtm',false), ('${id(6)}','${id(7)}',40,'2026-10-16','rtm',true)`);
    const result = await pool({ eligible_funding_ids: [] });
    assert.equal(result.funding_pending, 10000);
    assert.deepEqual(await payments(), [from(4, null, 10000), from(6, 7, 100)]);
    const review = await first('select request_id from vendor_bill_payments where bill_id=$1', [id(4)]);
    assert.ok(review.request_id.startsWith(`rtm-review:${id(1)}:${result.id}:`));
  });

  await test('reusing a recorded opening payment still consumes its value exactly once', async () => {
    await db.exec(`update vendor_bills set paid_via='RTM Capital' where id='${id(6)}';
      insert into vendor_bill_payments(id,bill_id,party_opening_id,amount,paid_date,method)
      values ('${id(13)}','${id(6)}','${id(7)}',250.25,'2026-10-18','rtm')`);
    const result = await pool({ allocations: [{ payment_id: id(13) }, portion(4, 9749.75)] });
    assert.equal(result.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 2, 3749.75), from(4, 3, 6000), from(6, 7, 250.25)]);
    const undone = await rpc('hub_rtm_bank_undo_matching', { actor: id(9), reason: 'Wrong evidence', reconciliation_id: result.id });
    assert.equal(undone.payments_unlinked, 1);
    assert.deepEqual(await payments(), [from(6, 7, 250.25)]);
  });

  await test('private sources leave actual settlements pending without inventing funding', async () => {
    await db.exec("update party_opening_balances set visible_to_staff=false; update plaid_accounts set is_private=true where plaid_account_id='ktc'");
    const result = await pool({ allocations: [portion(4, '1234.56'), portion(5, '8765.44')] });
    assert.equal(result.funding_pending, 10000);
    assert.deepEqual(await payments(), [from(4, null, 1234.56), from(5, null, 8765.44)]);
    assert.deepEqual(await first("select count(*)::int as n from vendor_bills where paid_via='RTM Capital'"), { n: 2 });
    assert.equal((await first("select (details->>'funding_pending')::float8 as pending from hub_audit_log where action='rtm_bank_reconciled'")).pending, 10000);
  });

  // KTC may not have marked the transfer when it was imported. Use the
  // incoming RTM leg to verify its identity without creating extra cash.
  const untag = () => db.query('update bank_transactions set third_party_payer=null where id=$1', [id(2)]);
  const payer = async () => (await first('select third_party_payer from bank_transactions where id=$1', [id(2)])).third_party_payer;
  const receipt = async () => (await first('select public.hub_rtm_funding_receipt($1) as id', [id(2)])).id;
  const addReceipt = (n = 20) => db.query(`insert into bank_transactions
    (id,date,amount_abs,name,account_id,wave_business_id,direction,company_category) values
    ($1,'2026-06-01',4000,'Online Transfer from CHK ...1234 transaction#: 1234567890','rtm','RTM_BOOKS','in','professional_fee_payment')`, [id(n)]);
  await test('a receipt lost before tagging skips to the next transfer without stopping the match', async () => {
    await untag();
    await addReceipt();
    await db.exec(`
      insert into bank_transactions(id,date,amount_abs,name,account_id,wave_business_id,third_party_payer)
        values ('${id(12)}','2026-05-31',5000,'KTC transfer','ktc','${KTC}','RTM Capital');
      create function public.fixture_stale_receipt() returns trigger language plpgsql as $stale$
        begin update public.bank_transactions set pending=true where id='${id(20)}'; return new; end $stale$;
      create trigger stale_receipt after insert on public.rtm_bank_reconciliations for each row execute function public.fixture_stale_receipt();
    `);
    try {
      const result = await pool({eligible_funding_ids:[id(2),id(3),id(12)]});
      assert.equal(result.funding_pending,0);
      assert.equal(await payer(),null);
      assert.deepEqual(await payments(),[from(4,3,6000),from(4,12,4000)]);
    } finally {
      await db.exec('drop trigger stale_receipt on public.rtm_bank_reconciliations; drop function public.fixture_stale_receipt();');
    }
  });

  await test('a single matched receipt allows only the consumed transfer to be marked', async () => {
    await untag();
    await addReceipt();
    assert.equal(await receipt(), id(20));
    assert.equal(await payer(), null, 'receipt lookup is read-only');
    const args = { allocations: [portion(4, 8000), portion(5, 2000)] };
    const rec = await pool(args);
    assert.equal(rec.funding_pending, 0);
    assert.equal(await payer(), 'RTM Capital');
    assert.deepEqual(await payments(), [from(4, 2, 2000), from(4, 3, 6000), from(5, 2, 2000)]);
    assert.deepEqual(await rows(`select actor_id,entity_id,details->>'receipt' as receipt,details->>'reconciliation_id' as rec
      from hub_audit_log where action='rtm_payment_flagged'`),
    [{ actor_id: id(9), entity_id: id(2), receipt: id(20), rec: rec.id }], 'tag once even if two bills split the transfer');
    const before = await counts();
    assert.equal((await pool(args)).repeat, true);
    assert.deepEqual(await counts(), before);
    assert.deepEqual(await first(`select count(*)::int as n,
      count(*) filter (where id=$1 and direction='in' and third_party_payer is null and company_category='professional_fee_payment')::int as unchanged
      from bank_transactions`, [id(20)]), { n: 4, unchanged: 1 });
  });

  await test('an incoming transfer to a second owned RTM account is eligible', async () => {
    await untag();
    await addReceipt();
    await db.query("update bank_transactions set name='Online Transfer to CHK ...8282 transaction#: 1234567890' where id=$1", [id(2)]);
    await db.query("update bank_transactions set account_id='rtm2' where id=$1", [id(20)]);
    assert.equal(await receipt(), id(20));
    assert.equal((await pool()).funding_pending, 0);
    assert.equal(await payer(), 'RTM Capital');
    assert.deepEqual(await payments(), [from(4, 2, 4000), from(4, 3, 6000)]);
  });

  await test('posted history verifies an owned account with no feed in the transfer year', async () => {
    await untag();
    await db.query("update bank_transactions set name='Online Transfer to CHK ...8282 transaction#: 1234567890' where id=$1", [id(2)]);
    const destination = async () => (await first('select public.hub_rtm_funding_destination($1) as account', [id(2)])).account;
    assert.equal(await destination(), null, 'an account with no history does not qualify');
    await db.query(`insert into bank_transactions(id,date,posted_date,amount_abs,name,account_id,wave_business_id,direction)
      values($1,'2025-11-30','2025-11-30',125,'Posted activity','rtm2','RTM_BOOKS','in')`, [id(20)]);
    assert.equal(await receipt(), null);
    assert.equal(await destination(), 'rtm2');
    assert.equal((await pool()).funding_pending, 0);
    assert.equal(await payer(), 'RTM Capital');
    assert.deepEqual(await payments(), [from(4, 2, 4000), from(4, 3, 6000)]);
  });

  for (const [label, change] of [
    ['missing', null],
    ['ambiguous', 'duplicate'],
    ['amount mismatch', 'amount_abs=4000.01'],
    ['date mismatch', "date='2026-07-01'"],
    ['different bank reference', "name='Online Transfer from CHK ...1234 transaction#: 1234567891'"],
    ['different KTC account', "name='Online Transfer from CHK ...5678 transaction#: 1234567890'"],
    ['wrong payment category', "company_category='other_income'"],
    ['pending receipt', 'pending=true'],
  ]) {
    await test('untagged funding excluded for ' + label, async () => {
      await untag();
      if (change) await addReceipt();
      if (change === 'duplicate') await addReceipt(21);
      else if (change) await db.query(`update bank_transactions set ${change} where id=$1`, [id(20)]);
      assert.equal(await receipt(), null);
      assert.equal((await pool()).funding_pending, 4000);
      assert.equal(await payer(), null);
      assert.deepEqual(await payments(), [from(4, 3, 6000), from(4, null, 4000)]);
    });
  }

  await test('a matched transfer outside the caller’s visible sources is never tagged', async () => {
    await untag();
    await addReceipt();
    assert.equal((await pool({ eligible_funding_ids: [id(3)] })).funding_pending, 4000);
    assert.equal(await payer(), null);
  });

  await test('one receipt cannot verify two possible KTC outflows', async () => {
    await untag();
    await addReceipt();
    await db.query(`insert into bank_transactions(id,date,amount_abs,name,account_id,wave_business_id)
      select $1,date,amount_abs,name,account_id,wave_business_id from bank_transactions where id=$2`, [id(22), id(2)]);
    assert.equal(await receipt(), null);
    assert.equal((await pool()).funding_pending, 4000);
    assert.equal(await payer(), null);
  });

  await test('a private source cannot be tagged even if the allowlist names it', async () => {
    await untag();
    await addReceipt();
    await db.exec("update plaid_accounts set is_private=true where plaid_account_id='ktc'");
    assert.equal(await receipt(), null);
    assert.equal((await pool()).funding_pending, 10000);
    assert.equal(await payer(), null);
  });

  await test('recent transfer covers payment, leaving a verified older transfer untouched', async () => {
    await untag();
    await addReceipt();
    await db.query('update bank_transactions set amount_abs=300 where id=$1', [id(1)]);
    const rec = await pool({ bank_snapshot: { ...snapshot, amount: 300 }, allocations: [portion(4, 300)] });
    assert.equal(rec.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 3, 300)]);
    assert.equal(await payer(), null);
  });

  await test('failed approval rolls back the transfer tag and all written payments', async () => {
    await untag();
    await addReceipt();
    await rejects({ bank_fee: 1 }, /must equal/);
    assert.equal(await payer(), null);
    assert.deepEqual(await payments(), []);
  });

  for (const [label, change] of [
    ['non-RTM account', "name='Online transfer to CHK ...9876 transaction#: 1234567890'"],
    ['outside the payment year', "date='2025-12-31'"],
    ['posted after the debit', "posted_date='2026-10-19'"],
    ['pending transfer', 'pending=true'],
    ['confirmed transfer', "fixture_status='confirmed'"],
    ['other currency', "iso_currency='CAD'"],
    ['duplicate transfer', "review_status='duplicate'"],
  ]) {
    await test('exclude ' + label, async () => {
      await db.exec(`update bank_transactions set ${change} where id='${id(2)}'`);
      assert.equal((await pool()).funding_pending, 4000);
      assert.deepEqual(await payments(), [from(4, 3, 6000), from(4, null, 4000)]);
    });
  }

  await test('excluded source, retry, unlink and reuse each source kind without new payments', async () => {
    const args = { eligible_funding_ids: [id(2)] };
    const rec = await pool(args);
    assert.equal(rec.funding_pending, 6000);
    const initial = await payments();
    assert.deepEqual(initial, [from(4, 2, 4000), from(4, null, 6000)]);
    const again = await pool(args);
    assert.equal(again.id, rec.id);
    assert.equal(again.repeat, true);
    assert.equal(again.funding_pending, rec.funding_pending);
    await rejects({ ...args, reason: 'Edited reference' });
    await rejects({ ...args, request_id: 'another-attempt' });
    const reversed = await legacy({ action: 'reverse', request_id: 'reverse-click', reconciliation_id: rec.id });
    assert.equal(reversed.payments_preserved, true);
    await rejects(args);
    await rejects({ ...args, request_id: 'duplicate-on-same-date' });
    const reuse = await rows('select id as payment_id from vendor_bill_payments order by id');
    assert.equal(reuse.length, 2);
    await db.query(`insert into bank_transactions(id,date,amount_abs,name,account_id,wave_business_id)
      select $1,date,amount_abs,name,account_id,wave_business_id from bank_transactions where id=$2`, [id(33), id(1)]);
    await rejects({ ...args, request_id: 'different-wire', bank_transaction_id: id(33), allocations: reuse });
    const rematched = await pool({ ...args, request_id: 'relink-click', allocations: reuse });
    assert.equal(rematched.ok, true);
    assert.equal(rematched.funding_pending, rec.funding_pending);
    assert.deepEqual(await payments(), initial);
    const undone = await rpc('hub_rtm_bank_undo_matching', { actor: id(9), reason: 'Undo rematch', reconciliation_id: rematched.id });
    assert.equal(undone.payments_voided, 0);
    assert.equal(undone.payments_unlinked, 2);
    assert.deepEqual(await payments(), initial);
  });

  await test('undo frees created payment portions, preserving history and validation', async () => {
    const rec = await pool({ eligible_funding_ids: [id(2)] });
    const args = { actor: id(9), reason: 'Correct matching', reconciliation_id: rec.id };
    const undone = await rpc('hub_rtm_bank_undo_matching', args);
    assert.equal(undone.payments_voided, 2);
    assert.equal(undone.amount_voided, 10000);
    assert.equal((await rpc('hub_rtm_bank_undo_matching', args)).repeat, true);
    assert.deepEqual(await payments(), []);
    assert.equal((await counts()).payments, 2);
    assert.equal((await pool({ request_id: 'corrected-approval' })).funding_pending, 0);
  });

  await test('invalid evidence, incorrect totals and unavailable bills roll back', async () => {
    await rejects({ bank_snapshot: { ...snapshot, amount: 9999 } });
    await rejects({ already_paid: false });
    await rejects({ eligible_funding_ids: null });
    await rejects({ allocations: [{ ...portion(4, 10000), funding_id: id(2) }] });
    await rejects({ allocations: [{ ...portion(4, 10000), opening_id: id(8) }] });
    await rejects({ allocations: [portion(4, '10000.001')] });
    await rejects({ allocations: [portion(4, 9000)], bank_fee: 0 });
    await rejects({ allocations: [portion(4, 6000), portion(5, 4000)], bank_fee: 1 });
    const two = { allocations: [portion(4, 6000), portion(5, 4000)] };
    await db.exec(`update vendor_bills set validation_status='pending' where id='${id(5)}'`);
    await rejects(two);
    await db.exec(`update vendor_bills set validation_status='validated', disputed=true where id='${id(5)}'`);
    await rejects(two);
    await db.exec(`update vendor_bills set disputed=false, total_amount=3999.99 where id='${id(5)}'`);
    await rejects(two);
    await db.exec(`update vendor_bills set total_amount=4000 where id='${id(5)}';
      insert into wire_package_lines(bill_id,is_open) values ('${id(5)}',true)`);
    await rejects(two);
    await db.exec('update wire_package_lines set is_open=false');
    await db.query("insert into rtm_wire_plans(status,allocations) values('waiting',$1::jsonb)",
      [JSON.stringify([{ ...portion(5, '10.00'), funding_id: id(2) }])]);
    await rejects(two, /reserved/);
    await db.exec(`update rtm_wire_plans set status='cancelled';
      insert into company_bill_links(bill_id,company_id,status) values ('${id(5)}','NEXTRADE_BOOKS','active')`);
    await rejects(two);
  });

  await test('May 21 uses the closest KTC amount and works back through earlier dates', async () => {
    await db.exec(`
      update bank_transactions set date='2026-05-21' where id='${id(1)}';
      update bank_transactions set date='2026-05-20' where id='${id(2)}';
      update bank_transactions set date='2026-05-10' where id='${id(3)}'`);
    const res = await pool({ bank_snapshot:{...snapshot,date:'2026-05-21'},prior_usage:[{date:'2026-05-19',amount:375.22}] });
    assert.equal(res.funding_pending,375.22);
    assert.deepEqual(await payments(),[from(4,2,4000),from(4,3,5624.78),from(4,null,375.22)]);
  });
  await test('December usage stays in that year and only the unspent week can carry into January', async () => {
    await db.exec(`
      update bank_transactions set date='2026-01-03' where id='${id(1)}';
      update bank_transactions set date='2025-12-28' where id='${id(2)}';
      update bank_transactions set date='2025-12-10' where id='${id(3)}'`);
    const res = await pool({ bank_snapshot:{...snapshot,date:'2026-01-03'},prior_usage:[{date:'2025-12-29',amount:500}] });
    assert.equal(res.funding_pending,6500);
    assert.deepEqual(await payments(),[from(4,2,3500),from(4,null,6500)]);
  });

  await test('account and closed-period rules apply even without a KTC transfer', async () => {
    await db.exec("update bank_transactions set date='2024-12-31' where account_id='rtm'");
    await rejects({ bank_snapshot: { ...snapshot, date: '2024-12-31' } });
    await db.exec("update bank_transactions set date='2026-10-18',iso_currency='CAD' where account_id='rtm'; update vendor_bills set currency='CAD'");
    await rejects({ bank_snapshot: { ...snapshot, currency: 'CAD' } });
    await db.exec("update bank_transactions set iso_currency='USD'; update vendor_bills set currency='USD'");
    await db.exec("update plaid_accounts set is_private=true where plaid_account_id='rtm'");
    await rejects({ eligible_funding_ids: [] });
    await db.exec("update plaid_accounts set is_private=false where plaid_account_id='rtm'");
    await db.exec("update plaid_accounts set wave_business_id='OTHER_BOOKS' where plaid_account_id='rtm'");
    await rejects({ eligible_funding_ids: [] });
    await db.exec("update plaid_accounts set wave_business_id='RTM_BOOKS',type='credit' where plaid_account_id='rtm'");
    await rejects({ eligible_funding_ids: [] });
    await db.exec("update plaid_accounts set type='depository' where plaid_account_id='rtm'; set fixture.locked_through='2026-10-30'");
    await rejects({ eligible_funding_ids: [] }, /closed/);
    await rejects({ eligible_funding_ids: [], allocations: [{ ...portion(4, 10000), payment_id: '' }] });
    await db.exec('reset fixture.locked_through');
  });

  await test('existing payment and new bill can be reconciled and undone together', async () => {
    await db.exec(`insert into vendor_bill_payments(id,bill_id,bank_transaction_id,amount,paid_date,method)
      values ('${id(11)}','${id(4)}','${id(2)}',2500,'2026-10-18','historical_reconciliation')`);
    const rec = await pool({ allocations: [{ payment_id: id(11) }, portion(5, 7500)] });
    assert.equal(rec.funding_pending, 0);
    assert.deepEqual(await payments(), [from(4, 2, 2500), from(5, 2, 1500), from(5, 3, 6000)]);
    const undone = await rpc('hub_rtm_bank_undo_matching', { actor: id(9), reason: 'Undo mixed payment', reconciliation_id: rec.id });
    assert.equal(undone.payments_voided, 2);
    assert.equal(undone.payments_unlinked, 1);
    assert.deepEqual(await payments(), [from(4, 2, 2500)]);
  });

  // Plan matching claims the bank transaction before the RPC. Old plans may
  // split a bill over several transfers, but the approved totals per bill stand.
  const planId = id(70);
  const planBills = [portion(4, '4750.25'), portion(5, '5249.75')];
  const oldPlanBills = [
    { ...portion(4, '4000.00'), funding_id: id(2) },
    { ...portion(4, '750.25'), funding_id: id(3) },
    { ...portion(5, '5249.75'), funding_id: id(3) },
  ];
  const claimed = { plan_id: planId, request_id: `rtmplan:${planId}:${id(1)}`, allocations: planBills };
  const claimPlan = (allocations = planBills) => db.query(`
    insert into rtm_wire_plans(id,allocations,status,bank_transaction_id,wire_date,bills_total,created_by,sent_by,signoff_by,sent_at,signoff_at)
      values($1,$2::jsonb,'waiting',$3,'2026-10-17',10000,$4,$4,$5,'2026-10-17','2026-10-17')`,
    [planId, JSON.stringify(allocations), id(1), id(9), id(10)]);

  for (const [name, allocations] of [['new', planBills], ['legacy split', oldPlanBills]]) {
    await test(`${name} plan settles without available KTC funding and preserves signed bill totals`, async () => {
      await claimPlan(allocations);
      const args = { ...claimed, eligible_funding_ids: [] };
      const rec = await pool(args);
      assert.equal(rec.funding_pending, 10000);
      assert.deepEqual(await payments(), [from(4, null, 4750.25), from(5, null, 5249.75)]);
      assert.deepEqual((await first('select allocations from rtm_wire_plans where id=$1', [planId])).allocations, allocations);
      const before = await counts();
      const repeat = await pool(args);
      assert.equal(repeat.id, rec.id);
      assert.equal(repeat.repeat, true);
      assert.equal(repeat.funding_pending, 10000);
      assert.deepEqual(await counts(), before);
    });
  }

  await test('claimed plan releases only its own transfer reservation', async () => {
    await claimPlan(oldPlanBills);
    await db.query("insert into rtm_wire_plans(id,status,allocations) values($1,'to_sign',$2::jsonb)",
      [id(71), JSON.stringify([{ ...portion(6, 500), funding_id: id(2) }])]);
    const rec = await pool(claimed);
    assert.equal(rec.funding_pending, 500);
    assert.deepEqual(await payments(), [
      from(4, 3, 4750.25), from(5, 2, 3500), from(5, 3, 1249.75), from(5, null, 500),
    ]);
  });

  await test('a failed funding lookup preserves the signed payment for owner review', async () => {
    await claimPlan();
    const rec = await pool({ ...claimed, funding_lookup_failed: true });
    assert.equal(rec.funding_pending, 10000);
    assert.deepEqual(await payments(), [from(4, null, 4750.25), from(5, null, 5249.75)]);
    const { details } = await first("select details from hub_audit_log where action='rtm_bank_reconciled'");
    assert.equal(details.funding_lookup_failed, true);
    assert.equal(details.plan_id, planId);
  });

  await test('another plan reserving the same bill blocks even a claimed plan', async () => {
    await claimPlan();
    await db.query("insert into rtm_wire_plans(id,status,allocations) values($1,'draft',$2::jsonb)",
      [id(71), JSON.stringify([portion(5, 50)])]);
    await rejects(claimed, /reserved/);
  });

  await test('plan matching rejects changed allocations even if the debit total still balances', async () => {
    await claimPlan(oldPlanBills);
    await rejects({ ...claimed, allocations: [portion(4, 4750.26), portion(5, 5249.74)] });
    await rejects({ ...claimed, allocations: [portion(4, 4750.25), portion(6, 5249.75)] });
    await rejects({ ...claimed, allocations: [portion(4, 10000)] });
    await rejects({ allocations: planBills }, /waiting RTM wire/);
  });

  await test('a wire plan must be waiting and claimed by this bank transaction', async () => {
    await rejects(claimed);
    await claimPlan();
    await db.query('update rtm_wire_plans set bank_transaction_id=$1', [id(72)]);
    await rejects(claimed);
    await db.exec('update rtm_wire_plans set bank_transaction_id=null');
    await rejects(claimed);
    for (const status of ['draft', 'to_sign', 'linked', 'cancelled']) {
      await db.query('update rtm_wire_plans set bank_transaction_id=$1,status=$2', [id(1), status]);
      await rejects(claimed);
    }
  });

  await test('legacy plan keeps explicit splits and existing insufficient-funds guard', async () => {
    const split = (fund, amount) => ({ ...portion(4, amount), funding_id: id(fund) });
    await assert.rejects(legacy({ allocations: [split(2, 10000)] }), /insufficient unallocated KTC funding/);
    assert.deepEqual(await payments(), []);
    assert.equal((await legacy({ allocations: [split(2, 4000), split(3, 6000)] })).ok, true);
    assert.deepEqual(await payments(), [from(4, 2, 4000), from(4, 3, 6000)]);
  });

  const grants = await rows(`select p.proname,has_function_privilege('anon',p.oid,'EXECUTE') a,
    has_function_privilege('authenticated',p.oid,'EXECUTE') b,has_function_privilege('service_role',p.oid,'EXECUTE') c
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname ~ '^hub_rtm_'`);
  for (const fn of ['hub_rtm_bank_reconcile', 'hub_rtm_bank_undo_matching', 'hub_rtm_bank_reconcile_pool',
    'hub_rtm_funding_receipt', 'hub_rtm_funding_window', 'hub_rtm_funding_destination', 'hub_rtm_funding_evidence']) {
    assert.ok(grants.some(row => row.proname === fn), fn);
  }
  for (const { proname, ...roles } of grants) assert.deepEqual(roles, { a: false, b: false, c: true }, proname);
  console.log(`PASS ${count} isolated RTM funding scenarios and ${grants.length} RPC grant checks.`);
}

async function main() {
  const db = new PGlite();
  // PGlite reads Date.now() for the PostgreSQL clock. Pin the test process so
  // January 2027 cases can exercise the real future-date guard unmodified.
  const realTime = Date.now;
  try {
    await install(db);
    Date.now = () => Date.parse('2027-02-15T12:00:00Z');
    await suite(db);
  } finally {
    Date.now = realTime;
    await db.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
