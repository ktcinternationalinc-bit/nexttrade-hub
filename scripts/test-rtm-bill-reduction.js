// Isolated verification of the RTM wrapper and the real vendor-credit writers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE_PATH || 'D:/GITHUB/_test-tools/pglite/node_modules/@electric-sql/pglite');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const ktc = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE bank_transactions(id uuid PRIMARY KEY,date date,posted_date date,amount_abs numeric,iso_currency text,account_id text,wave_business_id text,direction text,pending bool,review_status text,transfer_group_id uuid,matched_invoice_id uuid);
      CREATE TABLE vendor_bills(id uuid PRIMARY KEY,vendor_name text,bill_number text,wave_business_id text,total_amount numeric,record_status text,validation_status text,disputed bool,currency text,paid_via text);
      CREATE TABLE vendor_bill_payments(id uuid PRIMARY KEY,bill_id uuid,amount numeric,voided bool);
      CREATE TABLE company_bill_links(bill_id uuid,company_id text,status text);
      CREATE TABLE wire_package_lines(bill_id uuid,amount numeric,is_open bool);
      CREATE TABLE plaid_accounts(plaid_account_id text,type text);
      CREATE TABLE rtm_bank_reconciliations(bank_transaction_id uuid,reversed_at timestamptz);
      CREATE TABLE hub_audit_log(actor_id uuid,action text,entity text,entity_id text,details jsonb);
      CREATE FUNCTION hub_bill_number_key(vendor text, bill text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT lower(vendor) || '|' || lower(bill)$$;
    `);
    const credits = fs.readFileSync('sql/v55-83-YD-vendor-credits.sql', 'utf8');
    await db.exec(credits.split('-- 7. undo ONE application')[0]);
    const migrations = 'supabase/migrations';
    const migration = process.env.RTM_REDUCTION_SQL || path.join(migrations, fs.readdirSync(migrations).find(file => file.endsWith('_rtm_bill_reduction.sql')));
    await db.exec(fs.readFileSync(migration, 'utf8'));

    await db.query("INSERT INTO bank_transactions(id,date,amount_abs,iso_currency,wave_business_id,direction) VALUES ($1,'2026-11-25',1000,'USD','RTM_BOOKS','out'),($2,'2026-11-25',1000,'USD','RTM_BOOKS','out')", [id(1), id(2)]);
    await db.query("INSERT INTO rtm_bank_reconciliations VALUES ($1,null)", [id(2)]);
    for (const n of [3,4,5]) {
      await db.query("INSERT INTO vendor_bills VALUES ($1,'Fixture vendor','FV-1',$2,200,'active','validated',false,$3,'RTM Capital')", [id(n), ktc, n === 5 ? 'CAD' : 'USD']);
    }
    await db.query('INSERT INTO vendor_bill_payments VALUES ($1,$2,80,false)', [id(6), id(3)]);
    await db.query('INSERT INTO wire_package_lines VALUES ($1,15,true)', [id(4)]);
    const base = {bank_transaction_id:id(1),bill_id:id(3),actor:id(8),request_id:id(9),amount:'30.00',reason:'Vendor agreed to deduct freight'};
    const reduce = p => db.query('SELECT public.hub_rtm_reduce_bill($1::jsonb) AS result',[JSON.stringify(p)]).then(r=>r.rows[0].result);
    const first = await reduce(base);
    assert.equal(first.amount,30);
    assert.equal(first.bill_left,90);
    assert.equal(first.credited,30);
    assert.equal((await reduce({...base,amount:'30'})).repeat,true);
    await assert.rejects(reduce({...base,reason:'Changed reason'}),/different bill reduction/);
    await assert.rejects(reduce({...base,request_id:id(10),amount:90.01}),/left to credit/);
    await assert.rejects(reduce({...base,request_id:id(10),amount:-1}),/positive/);
    await assert.rejects(reduce({...base,request_id:id(10),amount:1.001}),/two decimals/);
    await assert.rejects(reduce({...base,request_id:id(10),reason:'  '}),/reason/);
    await assert.rejects(reduce({...base,request_id:id(10),bill_id:id(4)}),/reservation/);
    await assert.rejects(reduce({...base,request_id:id(10),bill_id:id(5)}),/currency/);
    await assert.rejects(reduce({...base,request_id:id(10),bank_transaction_id:id(2)}),/unreconciled/);
    const beforeFinal = await db.query("SELECT (SELECT count(*)::int FROM vendor_credits) credits, (SELECT count(*)::int FROM vendor_credit_applications) applications, (SELECT count(*)::int FROM vendor_bill_payments) payments");
    assert.deepEqual(beforeFinal.rows[0],{credits:1,applications:1,payments:1});
    const final = await reduce({...base,request_id:id(10),amount:'90.00'});
    assert.equal(final.bill_left,0);
    assert.equal(final.credited,120);
    const bill = await db.query("SELECT total_amount::int AS total, (SELECT sum(amount)::int FROM vendor_bill_payments WHERE bill_id=$1) paid FROM vendor_bills WHERE id=$1",[id(3)]);
    assert.deepEqual(bill.rows[0],{total:200,paid:80});
    const audit = await db.query("SELECT details->>'reason' AS reason, actor_id FROM hub_audit_log WHERE action='rtm_bill_reduced' ORDER BY (details->>'amount')::numeric");
    assert.deepEqual(audit.rows,[{reason:base.reason,actor_id:base.actor},{reason:base.reason,actor_id:base.actor}]);
    const acl = await db.query("SELECT has_function_privilege('anon','public.hub_rtm_reduce_bill(jsonb)','EXECUTE') AS anon, has_function_privilege('authenticated','public.hub_rtm_reduce_bill(jsonb)','EXECUTE') AS authenticated, has_function_privilege('service_role','public.hub_rtm_reduce_bill(jsonb)','EXECUTE') AS service");
    assert.deepEqual(acl.rows[0],{anon:false,authenticated:false,service:true});
    console.log('PASS RTM bill reductions: audited reason, exact decimal amounts, retry, atomic rollback, partial payments, zero balance, reservations, currency and grants.');
  } finally {
    await db.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
