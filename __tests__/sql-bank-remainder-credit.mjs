// Real installer in a disposable Postgres instance. No environment credentials.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tx, actor, customer, other, parked, setup, installer } from './fixtures/bank-credit-db.mjs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const require = createRequire(path.join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'));
const { PGlite } = require('@electric-sql/pglite');
async function startNative(dir) {
  const req = createRequire(path.join(dir, 'package.json'));
  const Embedded = (await import(pathToFileURL(req.resolve('embedded-postgres')).href)).default;
  const port = 55000 + Math.floor(Math.random()*3000);
  const server = new Embedded({ databaseDir:mkdtempSync(path.join(os.tmpdir(),'credit-regression-')),user:'postgres',password:'fixture',port,persistent:false,
    initdbFlags:['--encoding=UTF8','--locale=C'] });
  await server.initialise(); await server.start();
  async function connect() {
    const c = new (req('pg').Client)({host:'127.0.0.1',port,user:'postgres',password:'fixture',database:'postgres'});
    await c.connect(); return c;
  }
  const client=await connect();
  return { query:(...args)=>client.query(...args),exec:sql=>client.query(sql), connect,
    close:async()=>{try{await client.end();}finally{await server.stop();}} };
}
const pg = process.env.EMBEDDED_PG_DIR ? await startNative(process.env.EMBEDDED_PG_DIR) : await PGlite.create();
const req = randomUUID();
async function send(overrides = {}, connection = pg) {
  const args = Object.assign({ request:req, actor, tx, customer, amount:'15', account:'acct', floor:null, check:false },overrides);
  const {rows} = await connection.query('select hub_remainder_to_credit($1,$2,$3,$4,$5,$6,$7,$8) as result',
    [args.request,args.actor,args.tx,args.customer,args.amount,args.account,args.floor,args.check]);
  return rows[0].result;
}
async function snapshot() {
  const out = {};
  for (const table of ['bank_transactions','unapplied_deposits','customer_credits','bank_remainder_credit_requests','hub_audit_log','accounting_invoice_payments','bank_transaction_splits']) {
    const {rows} = await pg.query('select to_jsonb(t) as row from '+table+' t order by to_jsonb(t)::text');
    out[table] = rows.map(r=>r.row);
  }
  return out;
}
try {
  await pg.exec(setup); await pg.exec(installer); await pg.exec(installer);
  const permissions=await pg.query("select has_function_privilege('authenticated','hub_remainder_to_credit(uuid,uuid,uuid,uuid,numeric,text,date,boolean)','execute') allowed, has_table_privilege('authenticated','bank_remainder_credit_requests','select') readable");
  assert.deepEqual(permissions.rows[0],{allowed:false,readable:false});
  // Preserve the verified customer's Wave silo when only the internal business is on the deposit.
  await pg.exec('begin');
  const businessId=randomUUID();
  await pg.query('update bank_transactions set business_id=$1,wave_business_id=null where id=$2',[businessId,tx]);
  await pg.query('update accounting_customers set business_id=$1 where id=$2',[businessId,customer]);
  await pg.query('update unapplied_deposits set wave_business_id=$1 where id=$2',['old wave',parked]);
  await pg.exec('savepoint mismatched_fallback');
  await assert.rejects(send(),/exceeds the available amount/);
  await pg.exec('rollback to savepoint mismatched_fallback');
  await pg.query('update unapplied_deposits set wave_business_id=$1 where id=$2',['A',parked]);
  const fallback=await send();
  const identity=await pg.query('select business_id,wave_business_id from customer_credits where id=$1',[fallback.credit_id]);
  assert.deepEqual(identity.rows[0],{business_id:businessId,wave_business_id:'A'});
  await pg.exec('rollback');
  // All $25 of historical parks reduce free cash. A move to another company, a
  // different customer or an unresolved historical CRM owner must preserve those rows.
  for (const [column,value] of [['wave_business_id','previous wave'],['business_id',randomUUID()],['accounting_customer_id',other],['customer_id',randomUUID()]]) {
    await pg.exec('begin');
    await pg.query('update unapplied_deposits set '+column+'=$1 where id=$2',[value,parked]);
    const original=(await snapshot()).unapplied_deposits;
    await pg.exec('savepoint blocked');
    await assert.rejects(send({amount:'10.01'}),/exceeds the available amount/);
    await pg.exec('rollback to savepoint blocked');
    assert.deepEqual((await snapshot()).unapplied_deposits,original);
    const safeFree=await send({amount:null});
    assert.equal(safeFree.amount,10);
    assert.equal(safeFree.from_parked,0);
    assert.deepEqual((await snapshot()).unapplied_deposits,original);
    await pg.exec('rollback');
  }
  // Existing unstamped parks still belong to their source deposit. When a park
  // has a verified accounting owner too, its legacy CRM identity survives a split.
  for (const owner of [null,customer]) {
    await pg.exec('begin');
    const crm=owner ? randomUUID() : null;
    await pg.query('update unapplied_deposits set wave_business_id=null,customer_id=$1,accounting_customer_id=$2 where id=$3',[crm,owner,parked]);
    const legacy=await send({amount:'10.01'});
    assert.equal(legacy.from_parked,0.01);
    const remainder=await pg.query('select amount,customer_id,accounting_customer_id from unapplied_deposits where id=$1',[legacy.leftover_id]);
    assert.equal(Number(remainder.rows[0].amount),24.99);
    assert.equal(remainder.rows[0].customer_id,crm);
    assert.equal(remainder.rows[0].accounting_customer_id,owner);
    await pg.exec('rollback');
  }
  const before = await snapshot();
  assert.equal((await send({check:true})).recorded,false);
  for (const invalid of [{amount:'35.01'}, {amount:'15.001'}, {amount:-1}, {customer:other}, {account:'different'}, {floor:'2026-06-19'}]) {
    await assert.rejects(send(invalid),{code:'P0001'}); assert.deepEqual(await snapshot(),before);
  }
  for (const [column,value] of [['pending','true'],['review_status',"'approved'"],['review_status',"'duplicate'"],['direction',"'out'"],['iso_currency',"'EUR'"],['amount_abs','89.99']]) {
    await pg.exec('begin;update bank_transactions set '+column+'='+value+';savepoint guard');
    await assert.rejects(send(),{code:'P0001'}); await pg.exec('rollback');
  }
  await pg.exec("insert into exclusive_deposits values ('"+tx+"','cash deposit')");
  await assert.rejects(send(),/already allocated as a whole/); await pg.exec('truncate exclusive_deposits');
  await pg.exec('begin;truncate accounting_invoice_payments,bank_transaction_splits,unapplied_deposits;savepoint whole');
  await assert.rejects(send(),/no verified free allocation/); await pg.exec('rollback');
  // Fail AFTER the first writes at each remaining stage. PostgreSQL rolls
  // back the actual accounting rows, bank marking, receipt and audit together.
  await pg.exec("create function fail_credit_test() returns trigger language plpgsql as $$begin raise exception 'fixture failure';end$$");
  for (const [table,event] of [['unapplied_deposits','update'],['unapplied_deposits','insert'],['customer_credits','insert'],
    ['bank_transactions','update'],['bank_remainder_credit_requests','insert'],['hub_audit_log','insert']]) {
    await pg.exec('create trigger fixture_fail before '+event+' on '+table+' for each row execute function fail_credit_test()');
    await assert.rejects(send(),/fixture failure/);
    await pg.exec('drop trigger fixture_fail on '+table);
    assert.deepEqual(await snapshot(),before);
  }
  const saved = await send(); // simulate losing the response
  assert.equal(saved.amount,15); assert.equal(saved.from_parked,5); assert.equal(saved.leftover_parked,20);
  assert.equal(saved.allocation.remaining,0); assert.equal(saved.marked_reviewed,true);
  const after=await snapshot();
  assert.deepEqual(after.accounting_invoice_payments,before.accounting_invoice_payments);
  assert.deepEqual(after.bank_transaction_splits,before.bank_transaction_splits);
  assert.equal(after.unapplied_deposits.find(x=>x.id===parked).amount,25);
  assert.equal(after.unapplied_deposits.find(x=>x.id===parked).status,'moved_to_credit');
  assert.equal(after.hub_audit_log[0].details.credit_id,saved.credit_id);
  assert.equal((await send({check:true})).credit_id,saved.credit_id);
  assert.equal((await send()).replayed,true);
  for (const changes of [{amount:'15.01'}, {actor:randomUUID()}, {customer:other}]) await assert.rejects(send(changes));
  assert.deepEqual(await snapshot(),after);
  // An actual one cent of parked money is spendable; an extra cent is refused.
  const penny=await send({request:randomUUID(),amount:'0.01'});
  assert.equal(penny.from_parked,0.01); assert.equal(penny.leftover_parked,19.99); assert.equal(penny.allocation.remaining,0);
  await assert.rejects(send({request:randomUUID(),amount:'20'}));
  const rest=await send({request:randomUUID(),amount:null});
  assert.equal(rest.amount,19.99); assert.equal(rest.allocation.remaining,0);
  assert.equal((await send({request:rest.request_id,amount:null})).credit_id,rest.credit_id);
  const all=await snapshot(); assert.equal(all.customer_credits.length,3); assert.equal(all.hub_audit_log.length,3);
  console.log('PASS real SQL permissions, six rollback fault points, scope, exact cents, source history, recorded status and idempotent retries');
  if (pg.connect) {
    const concurrentTx=randomUUID(), instruction={request:randomUUID(),tx:concurrentTx,amount:'15'};
    await pg.query("insert into bank_transactions(id,account_id,date,wave_business_id,direction,iso_currency,review_status,amount_abs) values ($1,'acct','2026-06-18','A','in','USD','unreviewed',100)",[concurrentTx]);
    await pg.query("insert into accounting_invoice_payments(bank_transaction_id,amount) values ($1,80)",[concurrentTx]);
    const otherConnection=await pg.connect();
    try {
      await pg.exec('begin');
      const initial=await send(instruction);
      const competing=send(instruction,otherConnection);
      await pg.exec('commit');
      assert.equal((await competing).credit_id,initial.credit_id);
      const lastFive={...instruction,request:randomUUID(),amount:5};
      await pg.exec('begin'); await send(lastFive);
      const over=assert.rejects(send({...lastFive,request:randomUUID()},otherConnection),/exceeds the available amount/);
      await pg.exec('commit'); await over;
      const savedRows=await pg.query('select sum(amount) total,count(*) n from customer_credits where source_transaction_id=$1',[concurrentTx]);
      assert.equal(Number(savedRows.rows[0].total),20); assert.equal(Number(savedRows.rows[0].n),2);
      console.log('PASS two independent PostgreSQL connections, same-request replay and competing distinct requests');
    } finally { await otherConnection.end(); }
  }
} finally { await pg.close(); }
