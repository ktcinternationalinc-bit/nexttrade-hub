// Offline PostgreSQL integration test. Synthetic rows and local roles only.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');

const sql = fs.readFileSync(path.join(__dirname,'../supabase/preload-confirmed-32.sql'),'utf8');
const cutoff = '2026-12-16 14:04:34.563287+00';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const register = 'public.hub_invoice_register_32';
const snapshot = 'public.legacy_invoice_confirmations_32';

(async () => {
  const db = new PGlite();
  const query = async (s, args=[]) => (await db.query(s,args)).rows;
  const first = async (s,args) => (await query(s,args))[0];
  const read = table => query('select * from ' + table + ' order by 1');
  const apply = () => db.transaction(tx => tx.exec(sql));
  const grants = () => query(`
    select table_name,grantee,privilege_type from information_schema.role_table_grants
    where table_schema='public' and table_name in ('accounting_invoices','preload_invoice_drafts_27','hub_audit_log')
    order by table_name,grantee,privilege_type`);
  const invoice = n => first('select * from '+register+' where id=$1',[id(n)]);
  const forbidden = p => assert.rejects(p,e=>e.code==='42501');
  const deniedWrites = async () => {
    for (const t of [snapshot,register]) {
      for (const grant of ['INSERT','DELETE','UPDATE','TRUNCATE']) {
        const check = await first('select has_table_privilege(current_user,$1,$2) as permitted',[t,grant]);
        assert.equal(check.permitted,false,t+' should not grant '+grant);
      }
    }
    await forbidden(query('delete from '+snapshot));
    await forbidden(query('insert into '+snapshot+'(invoice_id,rollout_at) values ($1,now())',[id(200)]));
  };

  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table accounting_invoices(
        id uuid primary key,invoice_number text unique,created_at timestamptz not null,updated_at timestamptz default now(),
        invoice_date date,record_status text,approval_status text,approved_at timestamptz,approved_by uuid,
        wave_business_id text not null,source text default 'hub',wave_status text,wave_invoice_id text,
        ready_for_wave boolean default false,wave_sync_status text default 'not_synced',
        payment_status text,total_amount numeric(14,2),amount_paid numeric(14,2),balance_due numeric(14,2),
        currency text default 'USD',settled_at timestamptz);
      create table preload_invoice_drafts_27(
        order_id bigint primary key, invoice_number text unique, created_at timestamptz, status text, invoice_id uuid unique);
      create table hub_audit_log(
        actor_id uuid, action text not null,entity text,entity_id text,details jsonb);
      alter table accounting_invoices enable row level security;
      create policy invoices_visible on accounting_invoices for select to authenticated
        using (wave_business_id=current_setting('app.company',true));
      grant select on accounting_invoices to authenticated,service_role;
      grant select on preload_invoice_drafts_27,hub_audit_log to service_role;
      -- Simulate broad project defaults. The new relations must narrow them.
      alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
      insert into preload_invoice_drafts_27 values
        (1718,'AMERICA 1884','${cutoff}','draft',null),
        (1752,'AMERICA 1885','${cutoff}','review',null),
        (1810,'AMERICA 1900','${cutoff}'::timestamptz+interval '1 hour','draft',null);
      insert into accounting_invoices
        (id,invoice_number,created_at,invoice_date,wave_business_id,record_status,approval_status,payment_status,
         total_amount,amount_paid,balance_due)
      values
        ('${id(1)}','A1','${cutoff}'::timestamptz-interval '1 microsecond','2027-01-01','US','active','draft','unpaid',850,0,850),
        ('${id(2)}','A2','2026-09-03','2026-09-02','US','active','internal_review','partial',670,320,350),
        ('${id(3)}','A3','2026-08-22','2026-08-22','US','active','approved','paid',99,99,0),
        ('${id(4)}','A4','2026-07-01','2026-07-01','US','active','draft','unpaid',152,0,152),
        ('${id(5)}','B1','2026-07-10','2026-07-10','EG','active','draft','unpaid',408,0,408),
        ('${id(6)}','A6','2026-06-12','2026-06-10','US','archived','approved','paid',100,100,0),
        ('${id(7)}','A7','2026-06-01','2026-06-01','US','void','approved','unpaid',47,0,47),
        ('${id(8)}','A8','2026-05-20','2026-05-20','US','cancelled','draft','unpaid',75,0,75),
        ('${id(9)}','A9','2026-05-20','2026-05-20','US','deleted','approved','paid',15,15,0),
        ('${id(10)}','A10','${cutoff}','2021-01-01','US','active','draft','unpaid',45,0,45),
        ('${id(11)}','A11','${cutoff}'::timestamptz+interval '1 microsecond','2020-01-01','US','active','internal_review','unpaid',29,0,29);
      update accounting_invoices set source='wave_import',wave_status='DRAFT',wave_invoice_id='W4',wave_sync_status='synced'
        where id='${id(4)}';
      update accounting_invoices set approved_at='2026-09-22',approved_by='${id(99)}',ready_for_wave=true,
        settled_at='2026-09-29' where id='${id(3)}';
      update accounting_invoices set currency='EGP' where wave_business_id='EG';
      -- A migration that tries to update booked invoices, even to the same values, must fail.
      create function reject_writes() returns trigger language plpgsql as $$ begin raise exception 'Unexpected write'; end $$;
      create trigger no_accounting_writes before insert or update or delete on accounting_invoices
        for each statement execute function reject_writes();
    `);

    const prior = await read('accounting_invoices');
    const beforeGrants = await grants();
    // Incorrect rollout evidence and a failed audit must each abort the whole transaction.
    await db.exec("update preload_invoice_drafts_27 set created_at=created_at+interval '1 second' where order_id=1718");
    await assert.rejects(apply(),/Unexpected Preload rollout time/);
    assert.equal((await first("select to_regclass($1) as t",[snapshot])).t,null);
    await db.exec(`update preload_invoice_drafts_27 set created_at='${cutoff}' where order_id=1718;
      alter table hub_audit_log add constraint no_audit_migration check (action<>'legacy_invoice_confirmation');`);
    await assert.rejects(apply(),/no_audit_migration/);
    assert.equal((await first("select to_regclass($1) as t",[snapshot])).t,null);
    await db.exec('alter table hub_audit_log drop constraint no_audit_migration');
    const drafts = await read('preload_invoice_drafts_27');
    await apply();

    assert.deepEqual(await grants(),beforeGrants);
    assert.deepEqual(await read('accounting_invoices'),prior);
    assert.deepEqual(await read('preload_invoice_drafts_27'),drafts);
    const registered = await read(register);
    const legacy = await read(snapshot);
    assert.deepEqual(legacy.map(c=>c.invoice_id),[1,2,3,4,5].map(id));
    assert.equal(registered.length,prior.length);
    assert.deepEqual(registered.map(({hub_invoice_status,hub_confirmed_at,...row})=>row),prior);
    assert.equal(registered.some(i=>i.invoice_number.startsWith('AMERICA ')),false);
    for (const row of registered.slice(0,5)) {
      assert.equal(row.hub_invoice_status,'confirmed');
      assert.ok(row.hub_confirmed_at);
    }
    assert.deepEqual(registered.slice(5).map(i=>i.hub_invoice_status),
      ['archived','void','cancelled','deleted','pending_approval','pending_approval']);
    assert.ok(registered.slice(5).every(i=>i.hub_confirmed_at===null));
    const audit = await read('hub_audit_log');
    assert.equal(audit.length,1);
    assert.equal(audit[0].action,'legacy_invoice_confirmation');
    assert.equal(audit[0].entity,'accounting_invoices');
    assert.equal(audit[0].details.confirmed,legacy.length);
    assert.equal(audit[0].details.wave_and_payments_changed,false);
    assert.ok((await first(`select (details->>'created_before')::timestamptz=$1::timestamptz as exact from hub_audit_log`,[cutoff])).exact);

    await db.exec('set role anon');
    await forbidden(read(register));
    await forbidden(read(snapshot));
    await deniedWrites();
    await db.exec("reset role; set role authenticated");
    assert.deepEqual(await read(register),[]);
    assert.deepEqual(await read(snapshot),[]);
    await db.exec("set app.company='US'");
    assert.deepEqual((await read(register)).map(i=>i.id),prior.filter(i=>i.wave_business_id==='US').map(i=>i.id));
    assert.deepEqual((await read(snapshot)).map(c=>c.invoice_id),[1,2,3,4].map(id));
    await deniedWrites();
    await forbidden(read('preload_invoice_drafts_27'));
    await forbidden(read('hub_audit_log'));
    await db.exec("set app.company='EG'");
    assert.deepEqual((await read(register)).map(i=>i.id),[id(5)]);
    assert.deepEqual((await read(snapshot)).map(c=>c.invoice_id),[id(5)]);
    await db.exec("reset role; set role service_role");
    assert.deepEqual(await read(register),registered);
    assert.deepEqual(await read(snapshot),legacy);
    await deniedWrites();
    await db.exec('reset role; drop trigger no_accounting_writes on accounting_invoices');

    // A later approved Preload item appears exactly once. A later manually
    // backdated invoice stays pending and cannot enter the frozen confirmation set.
    await db.exec(`
      insert into accounting_invoices(id,invoice_number,created_at,invoice_date,wave_business_id,record_status,approval_status,approved_at)
      values ('${id(12)}','AMERICA 1884','2026-12-16 14:13:30+00','2026-12-16','US','active','approved','2026-12-16 14:13:30+00'),
             ('${id(13)}','A13','2026-12-16 14:15:00+00','2019-01-01','US','active','draft',null);
      update preload_invoice_drafts_27 set invoice_id='${id(12)}',status='confirmed' where order_id=1718;
      update accounting_invoices set invoice_date='2022-01-01',payment_status='paid',balance_due=0,amount_paid=850 where id='${id(1)}';
      update accounting_invoices set record_status='void' where id='${id(2)}';
    `);
    assert.equal((await invoice(1)).hub_invoice_status,'confirmed');
    assert.equal((await invoice(2)).hub_invoice_status,'void');
    assert.equal((await invoice(2)).hub_confirmed_at,null);
    const posted = await invoice(12);
    assert.equal(posted.hub_invoice_status,'confirmed');
    assert.deepEqual(posted.hub_confirmed_at,posted.approved_at);
    assert.equal((await invoice(13)).hub_invoice_status,'pending_approval');
    const rows = await read(register);
    assert.equal(rows.filter(i=>i.invoice_number==='AMERICA 1884').length,1);
    assert.equal(rows.length,prior.length+2);
    assert.equal(new Set(rows.map(i=>i.id)).size,rows.length);
    assert.deepEqual(await read(snapshot),legacy);
    assert.deepEqual(await read('hub_audit_log'),audit);
    console.log('PASS AHS.32 PostgreSQL — exact cutoff, rollback, immutable financial fields, audit, invoker RLS, restricted grants, pending drafts, later approvals and backdating.');
  } finally { await db.close(); }
})().catch(e=>{console.error(e.message,e.where||e.stack);process.exitCode=1;});
