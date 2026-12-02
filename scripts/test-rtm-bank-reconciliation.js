// Real new PostgreSQL function in an isolated database. Legacy writer/state fixtures
// reproduce their payment and deferred request guard contract; no live data is used.
const fs = require('fs'), path = require('path'), assert = require('assert/strict');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');
const babel = require('next/dist/compiled/babel/core');
const helper = {};
new Function('exports', babel.transformSync(fs.readFileSync('src/lib/rtm-bank-reconciliation.js', 'utf8'), { babelrc: false, configFile: false, plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code)(helper);
assert.equal(helper.moneyCents('1.23'), 123);
for (const value of ['1.234', '-1', '', null, 'NaN', Infinity]) assert.equal(helper.moneyCents(value), null);
assert.equal(helper.allocationSummary([{ payment_id: 'p' }, { payment_id: 'p' }], [{ id: 'p', amount: 50 }], 100, 0).error, 'The same recorded payment is selected twice.');
assert.equal(helper.allocationSummary([{ bill_id: 'b', funding_id: 'f', amount: '99.90' }], [], 100, '0.10').balanced, true);
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
async function main() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table bank_transactions(id uuid primary key,date date,posted_date date,amount_abs numeric,iso_currency text,name text,account_id text,wave_business_id text,direction text,pending bool,review_status text,transfer_group_id uuid,matched_invoice_id uuid,third_party_payer text);
    create table vendor_bills(id uuid primary key,wave_business_id text,total_amount numeric,record_status text,validation_status text,disputed bool,currency text,paid_via text);
    create table vendor_bill_payments(id uuid primary key default gen_random_uuid(),bill_id uuid,bank_transaction_id uuid,amount numeric,paid_date date,voided bool default false,party_opening_id uuid,request_id text);
    create table company_bill_links(id uuid, bill_id uuid,company_id text,status text);
    create table plaid_accounts(plaid_account_id text,type text);
    create table wire_packages(id uuid,bank_transaction_id uuid,status text);
    create table wire_package_lines(id uuid,bill_id uuid,is_open bool);
    create table hub_audit_log(actor_id uuid,action text,entity text,entity_id text,details jsonb);
    create function public.hub_party_transfer_state(t uuid,e uuid) returns jsonb language sql set search_path=public as $$select jsonb_build_object('status','needs_reconciliation','held',b.amount_abs-coalesce((select sum(amount) from vendor_bill_payments p where p.bank_transaction_id=t and not p.voided),0),'reserved',0) from bank_transactions b where id=t$$;
    create function public.hub_party_record_paid(p jsonb) returns jsonb language plpgsql set search_path=public as $$declare pid uuid; begin
      perform set_config('hub.party_reconcile',p->>'request_id',true);
      insert into vendor_bill_payments(bill_id,bank_transaction_id,amount,paid_date,request_id) values ((p->'bills'->0->>'bill_id')::uuid,(p->>'bank_transaction_id')::uuid,(p->'bills'->0->>'amount')::numeric,(p->>'paid_date')::date,p->>'request_id') returning id into pid;
      return jsonb_build_object('payments',jsonb_build_array(pid)); end$$;
    create function public.fixture_route_guard() returns trigger language plpgsql as $$begin if new.request_id is not null and new.request_id is distinct from current_setting('hub.party_reconcile',true) then raise exception 'wrong request setting'; end if; return new; end$$;
    create constraint trigger hub_party_payment_route after insert on vendor_bill_payments deferrable initially deferred for each row execute function fixture_route_guard();
  `);
  await db.exec(fs.readFileSync(path.join('sql', 'rtm-bank-reconciliation.sql'), 'utf8'));
  await db.query(`insert into bank_transactions(id,date,amount_abs,iso_currency,name,account_id,wave_business_id,direction,pending,third_party_payer)
    values ($1,'2026-06-15',1000,'USD','RTM wire','rtm','RTM_BOOKS','out',false,null),($2,'2026-06-10',2000,'USD','KTC funding','ktc',$4,'out',false,'RTM Capital'),($3,'2026-06-12',2000,'USD','KTC funding 2','ktc',$4,'out',false,'RTM Capital')`, [id(1),id(2),id(3),KTC]);
  for (const n of [4,5]) await db.query("insert into vendor_bills values ($1,$2,2000,'active','validated',false,'USD','RTM Capital')", [id(n),KTC]);
  const snapshot = { date: '2026-06-15', amount: 1000, currency: 'USD', account_id: 'rtm', name: 'RTM wire' };
  let count = 0;
  const base = { action: 'approve', actor: id(9), bank_transaction_id: id(1), request_id: 'rtm-test-1', reason: 'Statement verified', bank_fee: 0, already_paid: true, bank_snapshot: snapshot,
    allocations: [{ bill_id: id(4), funding_id: id(2), amount: 400 }, { bill_id: id(4), funding_id: id(3), amount: 600 }] };
  const call = p => db.query('select public.hub_rtm_bank_reconcile($1::jsonb) as result',[JSON.stringify(p)]).then(r=>r.rows[0].result);
  async function rejected(p, pattern) { await assert.rejects(call(p), pattern); count++; assert.equal((await db.query('select count(*)::int as n from vendor_bill_payments')).rows[0].n,0, 'failed request rolls back all payments'); }
  await rejected({ ...base, bank_snapshot: {...snapshot,amount:999} }, /bank record changed/);
  await rejected({ ...base, bank_fee: 1 }, /must equal/);
  await rejected({ ...base, allocations: [{bill_id:id(4),funding_id:id(2),amount:2001}] }, /insufficient/);
  await db.query("update vendor_bills set validation_status='pending' where id=$1",[id(4)]);
  await rejected(base,/validated/);
  await db.query("update vendor_bills set validation_status='validated',currency='CAD' where id=$1",[id(4)]);
  await rejected(base,/currency/);
  await db.query("update vendor_bills set currency='USD' where id=$1",[id(4)]);
  await db.query('insert into wire_package_lines values ($1,$2,true)',[id(20),id(4)]);
  await rejected(base,/reserved/);
  await db.query('update wire_package_lines set is_open=false');
  const first = await call(base); assert.equal(first.ok,true); count++;
  assert.equal((await call(base)).repeat,true); count++;
  await assert.rejects(call({...base,reason:'Changed'}),/changed/); count++;
  await assert.rejects(call({...base,request_id:'new-click'}),/already reconciled/); count++;
  assert.equal((await db.query('select sum(amount)::int as amount,count(*)::int as n from vendor_bill_payments')).rows[0].amount,1000);
  const payments=(await db.query('select id from vendor_bill_payments order by amount')).rows;
  await call({...base,action:'reverse',reconciliation_id:first.id,request_id:'rtm-reverse',reason:'Wrong evidence'}); count++;
  assert.equal((await db.query('select count(*)::int as n from vendor_bill_payments where not voided')).rows[0].n,2);
  const reused = {...base,request_id:'rtm-test-reuse',allocations:payments.map(p=>({payment_id:p.id}))};
  const second = await call(reused); assert.equal(second.ok,true); count++;
  assert.equal((await db.query('select count(*)::int as n from vendor_bill_payments')).rows[0].n,2,'reuse never adds payment');
  await call({...base,action:'reverse',reconciliation_id:second.id,request_id:'rtm-reverse-two',reason:'Review evidence'});
  await assert.rejects(call({...reused,request_id:'duplicate-pay',allocations:[{payment_id:payments[0].id},{payment_id:payments[0].id}]}),/duplicate key/); count++;
  assert.equal((await db.query('select count(*)::int as n from rtm_bank_reconciliations where reversed_at is null')).rows[0].n,0);
  const acl = await db.query("select has_function_privilege('anon','public.hub_rtm_bank_reconcile(jsonb)','EXECUTE') a,has_function_privilege('authenticated','public.hub_rtm_bank_reconcile(jsonb)','EXECUTE') b,has_table_privilege('anon','rtm_bank_reconciliations','SELECT') c");
  assert.deepEqual(acl.rows[0],{a:false,b:false,c:false}); count++;
  await db.close();
  console.log(`PASS ${count} isolated SQL cases plus decimal/allocation helpers. No production data touched.`);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
