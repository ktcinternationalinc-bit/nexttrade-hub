// Run in the isolated database built by test-preload-invoice-db-27.cjs.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const read=file=>fs.readFileSync(path.join(__dirname,'../../sql',file),'utf8');

module.exports=async function testHistory({db,query,one,count,mirror,warehouse,write,id,us,h,items}) {
  const table='preload_invoice_history_1';
  const latest=()=>one('select * from preload_invoice_history_1 order by id desc limit 1');
  const history=read('invoice-change-history.sql');
  const mapping=read('bank-balance-visibility.sql').match(/create or replace function public\.bank_visibility_identity_map\(\)[\s\S]*?\$\$;/i)[0];
  await db.exec(`
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
    $$;
    alter table public.users add column email text;
    update public.users set email='editor@example.test' where id='${id(1)}';
    insert into auth.users(id,email,email_confirmed_at) values ('${id(300)}','EDITOR@example.test',now());
    ${mapping}
    alter table accounting_invoices add column updated_at timestamptz default now(),add column archived_by uuid,add column secret text;
    alter table pl_release_part_estimates add column note text,add column updated_by text,add column updated_at timestamptz;
    alter table pl_invoice_terms add column updated_at timestamptz;
    grant select,insert,update,delete on accounting_invoice_items to authenticated,service_role;
    grant select,insert,update,delete on pl_invoice_terms,pl_release_part_estimates to service_role;
  `);
  const start=await count(table);
  await db.exec(history);await db.exec(history);
  assert.equal(await count(table),start,'install and reapply must not backfill');

  await mirror(230,'1002-1500');
  await warehouse(230,'1002-1500',2490);
  const created=await latest();
  assert.equal(created.action,'preload_invoice_created');
  assert.equal(created.actor_name,'Warehouse');
  assert.equal(created.revision,1);
  assert.equal(created.order_id,230);
  assert.deepEqual(created.details.before,{});
  assert.equal(created.details.after.status,'draft');
  assert.equal(created.details.after.header.accounting_customer_id,id(20));
  assert.equal((await one('select created_at from preload_invoice_drafts_27 where order_id=230')).created_at.getTime(),created.at.getTime());

  await db.exec('set role service_role');
  await query("insert into pl_release_part_estimates(release_key,part,amount,updated_by) values ('unrelated','bond',10,$1)",[id(1)]);
  assert.equal(await count(table),start+1);
  await query("insert into pl_release_part_estimates(release_key,part,amount,note,updated_by) values ('10021500','bond',10,'quote',$1)",[id(1)]);
  const pendingCost=await latest();
  assert.equal(pendingCost.order_id,230);
  assert.equal(pendingCost.invoice_id,null);
  assert.equal(pendingCost.revision,null);
  assert.equal(pendingCost.action,'invoice_cost_insert');
  assert.equal(pendingCost.actor_id,id(1));
  assert.deepEqual(pendingCost.details.after,{part:'bond',amount:10,note:'quote'});
  const posted=await write(230,1,'confirm',h,items,2);
  assert.equal(await count(table),start+3,'confirmation must include header, items and terms exactly once');
  const invoice=posted.invoice_id;
  assert.equal((await latest()).action,'preload_invoice_confirm');
  await query("update pl_release_part_estimates set amount=15,note='revised',updated_at=now() where release_key='10021500'");
  const cost=await latest();
  assert.equal(cost.invoice_id,invoice);
  assert.equal(cost.actor_name,'Editor');
  assert.equal(cost.action,'invoice_cost_update');
  assert.deepEqual(cost.details.before,pendingCost.details.after);
  assert.deepEqual(cost.details.after,{part:'bond',amount:15,note:'revised'});
  await query("delete from pl_release_part_estimates where release_key='10021500'");
  assert.equal((await latest()).action,'invoice_cost_delete');
  await query("update pl_invoice_terms set customer_does_freight=true,updated_by=$1 where invoice_id=$2",[id(1),invoice]);
  const terms=await latest();
  assert.equal(terms.action,'invoice_terms_update');
  assert.equal(terms.actor_id,id(1));
  assert.deepEqual(terms.details.before,{customer_does_freight:false});
  assert.deepEqual(terms.details.after,{customer_does_freight:true});
  await db.exec('reset role');

  // The authenticated browser's UUID differs from its Hub profile. A forged
  // updated_by must not override the verified sign-in, nor can it read audit rows.
  await db.exec(`set role authenticated; set request.jwt.claim.sub='${id(300)}'`);
  await query("update accounting_invoices set notes='New note',updated_by=$1,secret='private field' where id=$2",[id(2),invoice]);
  await assert.rejects(latest(),/permission denied/);
  const lineId=id(401);
  await db.exec(`begin;
    delete from accounting_invoice_items where invoice_id='${invoice}' and sort_order=0;
    insert into accounting_invoice_items(id,invoice_id,description,quantity,unit_price,sort_order)
      values('${lineId}','${invoice}','Replaced',2,23,0);
    commit;
    reset role; reset request.jwt.claim.sub;`);
  const [inserted,removed,edited]=await query('select * from preload_invoice_history_1 order by id desc limit 3');
  assert.equal(edited.action,'invoice_update');
  assert.deepEqual(edited.details.before,{notes:h.notes});
  assert.deepEqual(edited.details.after,{notes:'New note'});
  assert.equal(removed.action,'invoice_item_delete');
  assert.equal(inserted.action,'invoice_item_insert');
  assert.equal(inserted.details.item_id,lineId);
  assert.equal(removed.details.line,0);
  assert.equal(inserted.details.line,0);
  assert.equal(removed.details.before.description,'Material');
  assert.equal(inserted.details.after.description,'Replaced');
  assert.equal(typeof inserted.details.transaction_id,'string');
  assert.equal(inserted.details.transaction_id,removed.details.transaction_id);
  for(const event of [inserted,removed,edited]) {
    assert.equal(event.actor_id,id(1));assert.equal(event.actor_name,'Editor');
    assert.equal(event.details.actor_source,'verified_user');
  }
  const prior=await count(table);
  await query("update accounting_invoices set notes=notes,secret='other secret' where id=$1",[invoice]);
  assert.equal(await count(table),prior,'ignore unchanged values and private columns');

  // The server editor changes the lines before setting the current actor on
  // the invoice. A stale editor from a previous transaction is never used.
  await db.exec(`set role service_role; begin;
    update accounting_invoice_items set unit_price=24 where id='${lineId}';
    update accounting_invoices set updated_by='${id(1)}',updated_at=now() where id='${invoice}';
    commit;`);
  const line=await latest();
  assert.equal(line.action,'invoice_item_update');
  assert.equal(line.actor_id,id(1));
  assert.equal(line.details.actor_source,'same_transaction_invoice');
  assert.deepEqual(line.details.before,{unit_price:23,sort_order:0});
  assert.deepEqual(line.details.after,{unit_price:24,sort_order:0});
  await query('update accounting_invoice_items set unit_price=25 where id=$1',[lineId]);
  assert.equal((await latest()).actor_id,null);
  await query("update accounting_invoices set approval_status='internal_review',updated_by=$1 where id=$2",[id(1),invoice]);
  assert.equal((await latest()).actor_id,id(1),'reopening by the same person still needs attribution');
  await query("update accounting_invoices set record_status='archived',archived_by=$1 where id=$2",[id(2),invoice]);
  assert.equal((await latest()).actor_id,id(2));
  await db.exec(`set role authenticated;set request.jwt.claim.sub='${id(311)}'`);
  await query("update accounting_invoices set notes='Unknown author',updated_by=$1 where id=$2",[id(1),invoice]);
  await db.exec('reset role;reset request.jwt.claim.sub');
  assert.equal((await latest()).actor_id,null,'an unmapped browser cannot impersonate an editor');
  await query("update accounting_invoices set record_status='void' where id=$1",[invoice]);
  assert.equal((await latest()).details.after.record_status,'void');
  const beforeBlockedDelete=await count(table);
  await assert.rejects(query("delete from accounting_invoices where id=$1",[invoice]),/Void or archive/);
  assert.equal(await count(table),beforeBlockedDelete);
  assert.equal((await one('select invoice_id from preload_invoice_drafts_27 where order_id=230')).invoice_id,invoice);
  assert.equal((await one('select record_status from accounting_invoices where id=$1',[invoice])).record_status,'void');
  const amount=await count(table);
  await query("insert into accounting_invoices(id,wave_business_id,currency) values ($1,'foreign','USD'),($2,$3,'EGP')",[id(501),id(502),us]);
  await query("insert into accounting_invoice_items(invoice_id,description) values ($1,'Foreign'),($2,'Egypt')",[id(501),id(502)]);
  assert.equal(await count(table),amount,'only KTC US invoices are in scope');
  await query("insert into accounting_invoices(id,wave_business_id,currency,notes) values ($1,$2,'USD','Manual')",[id(503),us]);
  assert.equal((await latest()).action,'invoice_insert');
  await query("insert into pl_invoice_terms(invoice_id,basis) values ($1,'EXW')",[id(503)]);
  assert.equal((await latest()).action,'invoice_terms_insert');
  await db.exec(`begin;
    delete from pl_invoice_terms where invoice_id='${id(503)}';
    delete from accounting_invoices where id='${id(503)}';commit;`);
  assert.deepEqual((await query('select action from preload_invoice_history_1 where invoice_id=$1 order by id',[id(503)])).map(e=>e.action),
    ['invoice_insert','invoice_terms_insert','invoice_delete','invoice_terms_delete']);
  console.log('PASS invoice history creation, private snapshots, verified actors, scoped line edits, costs and deletion');
};
