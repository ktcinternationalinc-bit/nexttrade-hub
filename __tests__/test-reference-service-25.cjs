const assert=require('node:assert/strict');
require('sucrase/register');
const {US_WAVE_BUSINESS_ID:us}=require('../src/lib/business-of');
const {lookupAmericaReference,referenceBadges,referenceNumber}=require('../src/lib/america-reference-25');
const release='1001-1000';
const env={VERCEL_ENV:'production',NEXTRADE_FEED_URL:'https://nextradeindustries.com/api/hub-feed/shipping',
  NEXTRADE_FEED_TOKEN:'test',NEXTRADE_FEED_ALLOW_LIVE:'yes'};
function example(id,ref) {return {order:{id,release_number:release,status:'preload'},reference_row:{america_reference:ref}}}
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
  assert.deepEqual(await lookup(),{ok:true,reference:null,no_number:true});
  for(const tick of [0,'0',null,'no']) {body.orders[0].canada_domestic=tick;assert.equal((await lookup()).no_number,true);}
  assert.equal(wanted.length,0);
  for(const tick of [1,'1',true,'yes']) {body.orders[0].canada_domestic=tick;
    assert.deepEqual(await lookup(),{ok:true,reference:null,canada:{release_number:release,invoice_number:release,used:null}});}
  assert.ok(wanted.some(w=>w[0]==='eq' && w[1]==='wave_business_id' && w[2]===us) && wanted.some(w=>w[0]==='eq' && w[2]==='active'));
  had=[{id:'a',invoice_number:'AMERICA 1874'},{id:'b',invoice_number:release}];
  assert.equal((await lookup()).canada.used,release);
  had=[{id:'a',invoice_number:'AMERICA 1874'}];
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
  console.log('Verified reference-only lookups, refresh, normalized legacy numbers, conflicts and invoice evidence');
})().catch(e=>{console.error(e);process.exitCode=1});
