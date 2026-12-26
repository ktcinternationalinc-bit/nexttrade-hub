const assert=require('node:assert/strict');
require('sucrase/register');
const {US_WAVE_BUSINESS_ID:us}=require('../src/lib/business-of');
const {lookupAmericaReference,referenceBadges,referenceNumber}=require('../src/lib/america-reference-25');
const release='1001-1000';
const env={VERCEL_ENV:'production',NEXTRADE_FEED_URL:'https://nextradeindustries.com/api/hub-feed/shipping',
  NEXTRADE_FEED_TOKEN:'test',NEXTRADE_FEED_ALLOW_LIVE:'yes'};
function example(id,ref) {return {order:{id,release_number:release,status:'preload'},reference_row:{america_reference:ref}}}
// A shipped 1001- order without an America number. Ticked "Canada domestic": the answer carries its order number. Not ticked: only that there is no
// number, and any invoice the order already has (Max 26 Dec 2026: "only for the Canada ticked numbers").
// The real door (invoice-write), a pretend database and a pretend Warehouse. Invented orders and people.
async function shippedWithoutNumber() {
  const {FakeDb}=require('./fake-supabase');
  const stub=(name,exports)=>{const id=require.resolve(name);require.cache[id]={id,filename:id,loaded:true,exports};};
  const db=new FakeDb();
  let who={userId:'dana'},order,ref,failInvoices=false;
  const reads=[];
  db.t={users:[{id:'dana',role:'team'},{id:'sam',role:'team'}],accounting_invoices:[],preload_invoice_drafts_27:[],
    module_permissions:['invoice.view','invoice.create'].map(module_name=>({user_id:'dana',module_name,has_access:true}))
      .concat({user_id:'sam',module_name:'invoice.view',has_access:true})};
  const from=db.from;
  db.from=name=>{const q=from(name);if(name==='accounting_invoices'){reads.push(name);if(failInvoices)q.exec=()=>({error:{message:'down'},data:null});}return q;};
  db.rpc=async name=>{assert.equal(name,'invoice_reference_lookup_25','nothing is written');return {data:{empty:true}};};
  stub('../src/lib/verified-caller',{verifiedCaller:async()=>who});
  stub('@supabase/supabase-js',{createClient:()=>db});
  Object.assign(process.env,env,{SUPABASE_SERVICE_ROLE_KEY:'test'});
  const {POST}=require('../src/app/api/accounting/invoice-write/route');
  const net=global.fetch;
  global.fetch=async()=>Response.json({source:'nextrade-live',ok:true,orders:[order],requirements:[{order_status:'shipping_in_process',order_id:77,america_reference:ref}]});
  const ask=async(release_number,extra)=>{const r=await POST(new Request('http://localhost/api/accounting/invoice-write',{method:'POST',
    body:JSON.stringify({action:'america_reference',release_number,...extra})}));return {status:r.status,...await r.json()};};
  const put=(release_number,status,more)=>{order={id:77,release_number,status,customer_name:'Example Upholstery',...more};ref=null;reads.length=0;};
  const row=(id,invoice_number,more)=>({id,invoice_number,wave_business_id:us,record_status:'active',release_number:null,po_so_number:null,...more});
  try {
    for(const status of ['shipped','post_loading_documentation','end_stage','closed']) {
      put('1001-9001',status);
      assert.deepEqual(await ask('1001-9001'),{status:200,ok:true,reference:null,no_number:true,stage:status,used:null});
      put('1001-9001',status,{canada_domestic:true});
      assert.deepEqual(await ask('1001-9001'),{status:200,ok:true,reference:null,canada:{release_number:'1001-9001',invoice_number:'1001-9001',used:null}});
    }
    // not shipped: no order number is offered, and the invoices are not even read
    for(const [status,stage] of [['pending','pending'],['','pending'],[null,'pending'],['preload','preload'],['shipping_in_process','shipping_in_process']]) {
      put('1001-9001',status);
      assert.deepEqual(await ask('1001-9001'),{status:200,ok:true,reference:null,no_number:true,stage});
      assert.equal(reads.length,0);
    }
    // Houston and other warehouses keep their own rule
    for(const other of ['1002-9001','1003-9001']) {
      put(other,'shipped');
      assert.deepEqual(await ask(other),{status:200,ok:true,reference:null,no_number:true,stage:'shipped'});
    }
    // the invoice this order already has: by its release, in a list of releases, or in the P.O. of an invoice that came from Wave
    put('1001-9001','shipped');
    for(const [mine,used] of [
      [row('a','AMERICA 1874',{release_number:'1001-9001'}),'AMERICA 1874'],
      [row('a','AMERICA 1874',{release_number:' 1001-9000, 1001-9001 '}),'AMERICA 1874'],
      [row('a','AMERICA 1874',{po_so_number:'1001-9001',source:'wave_import'}),'AMERICA 1874'],
      [row('a','1001-9001'),'1001-9001'],
      [row('a',null,{release_number:'1001-9001'}),'without a number'],
      [row('a','AMERICA 1874',{release_number:'1001-90012'}),null],
      [row('a','AMERICA 1874',{release_number:'1001-9001',record_status:'void'}),null],
      [row('a','AMERICA 1874',{release_number:'1001-9001',wave_business_id:'another-company'}),null],
    ]) {
      db.t.accounting_invoices=[row('z','AMERICA 1001',{release_number:'1001-8000'}),mine];
      {const got=await ask('1001-9001');assert.equal(got.used,used,JSON.stringify(mine));assert.ok(!('order_number' in got) && !('canada' in got));}
    }
    // a ticked Canada domestic order reads the same evidence
    db.t.accounting_invoices=[row('a','AMERICA 1874',{po_so_number:'1001-9001',source:'wave_import'})];
    put('1001-9001','shipped',{canada_domestic:true});
    assert.equal((await ask('1001-9001')).canada.used,'AMERICA 1874');
    // no answer about the invoices is never read as "none"
    db.t.accounting_invoices=[];
    put('1001-9001','shipped');failInvoices=true;
    assert.deepEqual([(await ask('1001-9001')).status,(await ask('1001-9001')).ok],[503,false]);
    failInvoices=false;
    // who may ask did not change
    who={userId:'sam'};assert.equal((await ask('1001-9001')).status,403);
    who={error:'Please sign in.',status:401};assert.equal((await ask('1001-9001')).status,401);
  } finally {global.fetch=net;}
}
(async()=>{
  assert.equal(referenceNumber('1001-1000-1881',release),1881);
  assert.equal(referenceNumber('1002-1000-1881',release),null);
  assert.equal(referenceNumber('NA',release),null);
  const bill={invoice_number:'AMERICA 1884',release_number:release,wave_business_id:us,currency:'USD',record_status:'active'};
  for(const [over,state] of [[{},'matched'],[{release_number:'different'},'review'],[{currency:'EGP'},'missing'],[{record_status:'archived'},'missing'],[{wave_business_id:'elsewhere'},'missing']]){
    const order=example(1,'1884');
    referenceBadges([order],[{...bill,...over}]);
    assert.equal(order.america_match.state,state);
  }
  const both=[example(1,'1884'),example(2,'1001-1000-1884')];
  referenceBadges(both,[bill]);
  assert.ok(both.every(x=>x.america_match.state==='duplicate'));
  const single=example(1,'1884');
  referenceBadges([single],[bill],both);
  assert.equal(single.america_match.state,'duplicate');
  const wave={...bill,release_number:null,po_so_number:release,source:'wave_import',wave_invoice_id:'abc'};
  for(const [override,state] of [[{},'matched'],[{release_number:'other'},'review'],[{source:'manual'},'review'],[{wave_invoice_id:' '},'review']]){
    referenceBadges([single],[{...wave,...override}]);
    assert.equal(single.america_match.state,state);
  }
  let cached={empty:true},refreshes=0,requests=0;
  const db={rpc:async(name,args)=>{
    if(name==='refresh_america_ref_25'){
      refreshes++;
      assert.equal(args.p_ref,'1884');assert.equal(args.p_id,123);
      cached={invoice_number:'AMERICA 1884',release_number:release,warehouse_reference:args.p_ref,observed_at:args.p_seen};
      return {};
    }
    assert.equal(name,'invoice_reference_lookup_25');assert.equal(args.p_release,release);return {data:cached};
  }};
  const body={source:'nextrade-live',ok:true,orders:[{id:123,release_number:release,status:'preload'}],
    requirements:[{order_status:'shipping_in_process',order_id:123,america_reference:'1884'}]};
  const read=async(url,options)=>{requests++;assert.equal(options.redirect,'error');assert.equal(options.cache,'no-store');return Response.json(body)};
  const lookup=()=>lookupAmericaReference(db,release,null,env,read);
  assert.equal((await lookup()).reference.invoice_number,'AMERICA 1884');
  assert.equal((await lookup()).reference.warehouse_reference,'1884');
  assert.deepEqual([requests,refreshes],[1,1]);
  cached={empty:true};
  body.orders.push({...body.orders[0],id:124});
  assert.equal((await lookup()).status,409);assert.equal(refreshes,1);
  // v55.83-AKI — no America number: only an order ticked "Canada domestic" gets its own number; an America number always wins
  body.orders.pop();
  const wanted=[];let had=[];
  db.from=name=>{assert.equal(name,'accounting_invoices');const q={};for(const k of ['select','eq','or'])q[k]=(...a)=>{wanted.push([k,...a]);return q;};q.limit=async()=>({data:had});return q;};
  body.requirements[0].america_reference=null;
  assert.deepEqual(await lookup(),{ok:true,reference:null,no_number:true,stage:'preload'});
  for(const tick of [0,'0',null,'no']) {body.orders[0].canada_domestic=tick;assert.equal((await lookup()).no_number,true);}
  assert.equal(wanted.length,0);
  for(const tick of [1,'1',true,'yes']) {body.orders[0].canada_domestic=tick;
    assert.deepEqual(await lookup(),{ok:true,reference:null,canada:{release_number:release,invoice_number:release,used:null}});}
  assert.ok(wanted.some(w=>w[0]==='eq' && w[1]==='wave_business_id' && w[2]===us) && wanted.some(w=>w[0]==='eq' && w[2]==='active'));
  assert.ok(wanted.filter(w=>w[0]==='or').every(w=>w[1]==='release_number.ilike.%'+release+'%,po_so_number.ilike.%'+release+'%,invoice_number.eq.'+release));
  had=[{id:'a',invoice_number:'AMERICA 1874',release_number:release},{id:'b',invoice_number:release,release_number:release}];
  assert.equal((await lookup()).canada.used,release);
  had=[{id:'a',invoice_number:'AMERICA 1874',release_number:release}];
  assert.equal((await lookup()).canada.used,'AMERICA 1874');
  assert.equal((await lookupAmericaReference(db,release,'a',env,read)).canada.used,null);
  body.requirements[0].america_reference='1884';
  assert.equal((await lookup()).reference.invoice_number,'AMERICA 1884');
  cached={empty:true};body.requirements=[];
  assert.equal((await lookup()).canada.invoice_number,release);
  body.orders[0].is_draft=1;assert.deepEqual(await lookup(),{ok:true,reference:null});body.orders[0].is_draft=0;
  body.requirements=[{order_status:'shipping_in_process',order_id:123,america_reference:'1884'}];
  const refreshed=refreshes;
  body.source='nextrade-staging';
  await assert.rejects(lookup);
  assert.equal(refreshes,refreshed);
  await shippedWithoutNumber();
  console.log('Verified reference-only lookups, refresh, normalized legacy numbers, conflicts and invoice evidence');
})().catch(e=>{console.error(e);process.exitCode=1});
