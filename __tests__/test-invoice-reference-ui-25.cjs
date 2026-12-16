// Offline tests. No Supabase connection, browser session, or Warehouse request.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const {transform}=require('sucrase');
require('sucrase/register');
const {US_WAVE_BUSINESS_ID:us}=require('../src/lib/business-of');
const {applyReference,changeInvoiceField,referenceRelease,referenceProblem,watchReference}=require('../src/lib/invoice-reference-ui-25');
const release='1001-1698', other='1001-1699';
const match={release_number:release,warehouse_reference:'1884',invoice_number:'AMERICA 1884'};
const invoice={id:'00000000-0000-4000-8000-000000000001',wave_business_id:us,release_number:other};
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('only a single full US release on a new or changed invoice triggers the lookup',()=>{
  for(const text of ['', '1698','1001-',release+', '+other,release+' / '+other,'unrelated']) {
    assert.equal(referenceRelease('new',us,text),'');
  }
  assert.equal(referenceRelease('new',us,' '+release+' '),release);
  assert.equal(referenceRelease('new','another-business',release),'');
  assert.equal(referenceRelease('new','',release),'');
  assert.equal(referenceRelease(invoice,us,other),'');
  assert.equal(referenceRelease(invoice,us,release),release);
  for(const row of [null,{...invoice,currency:'EGP'},{...invoice,wave_business_id:'other'},{...invoice,record_status:'archived'}]) {
    assert.equal(referenceRelease(row,us,release),'');
  }
});

test('applied and extracted numbers stay separate from the release and recover on release changes',()=>{
  const extracted={invoice_number:'Existing #',release_number:release,notes:'Original note'};
  assert.equal(applyReference(extracted,match,true),extracted);
  const applied=applyReference(extracted,match,false);
  assert.equal(applied.release_number,release);
  assert.equal(applied.invoice_number,'AMERICA 1884');
  assert.deepEqual(changeInvoiceField(applied,'release_number',other),{...extracted,release_number:other});
  const manual=changeInvoiceField(applied,'invoice_number','Hand entered');
  assert.equal(changeInvoiceField(manual,'release_number',other).invoice_number,'Hand entered');
  const changed={invoice_number:'',release_number:other};
  assert.equal(applyReference(changed,match,true),changed);
  assert.ok(referenceProblem(release,null,''));
  assert.ok(referenceProblem(release,{reference:match},'Wrong #'));
  assert.equal(referenceProblem(release,{reference:match},'AMERICA 1884'),'');
  assert.equal(referenceProblem(release,{reference:null},'Unrelated'),'');
});

test('request is debounced, authenticated through hubFetch, scoped to the invoice and cancellable',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const calls=[],updates=[];
  let finish;
  const fetchMock=(url,init)=>{calls.push({url,init});return new Promise(resolve=>{finish=resolve;});};
  const start=()=>watchReference(fetchMock,release,invoice.id,result=>updates.push(result));
  const cancel=start();
  t.mock.timers.tick(200);
  cancel();
  const cancelNext=start();
  t.mock.timers.tick(349);
  assert.equal(calls.length,0);
  t.mock.timers.tick(1);
  assert.equal(calls.length,1);
  const {url,init}=calls[0];
  assert.equal(url,'/api/accounting/invoice-write');
  assert.equal(init.method,'POST');
  assert.deepEqual(JSON.parse(init.body),{action:'america_reference',invoice_id:invoice.id,release_number:release});
  cancelNext();
  assert.equal(init.signal.aborted,true);
  finish(Response.json({ok:true,reference:match}));
  await settle();
  assert.deepEqual(updates,[]);
});

test('conflicts, unauthorized responses, bad data, timeouts and retry never silently allow a mismatch',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const results=[];
  const attempt=async send=>{
    const stop=watchReference(send,release,null,result=>results.push(result));
    t.mock.timers.tick(350);
    await settle();
    stop();
    return results.at(-1);
  };
  for(const status of [401,403,409]) {
    const result=await attempt(async()=>Response.json({ok:false,error:'Cannot verify release'},{status}));
    assert.equal(referenceProblem(release,result,''),'Cannot verify release');
  }
  for(const send of [
    async()=>Response.json({ok:true}),
    async()=>Response.json({ok:true,reference:{...match,release_number:other}}),
    async()=>Response.json({ok:true,reference:{...match,invoice_number:''}}),
    async()=>new Response('broken'),
    async()=>{throw Error('offline');}
  ]) assert.ok((await attempt(send)).error);
  const stop=watchReference(()=>new Promise(()=>{}),release,null,r=>results.push(r));
  t.mock.timers.tick(350);
  t.mock.timers.tick(15000);
  assert.equal(results.length,9);
  assert.ok(results.at(-1).error);
  stop();
  assert.deepEqual(await attempt(async()=>Response.json({ok:true,reference:null})),{reference:null});
  assert.deepEqual(await attempt(async()=>Response.json({ok:true,reference:match})),{reference:match});
});

// Render the real form with local state and no data-loading effects. Only the lookup effect runs.
function form(request) {
  let cursor=0, cleanup, key;
  const state=[];
  const hooks={
    useState(initial) {
      const index=cursor++;
      if(!(index in state)) state[index]=initial===true?false:initial;
      return [state[index],value=>{state[index]=typeof value==='function'?value(state[index]):value;}];
    },
    useRef(value){return {current:value};},
    useEffect(callback,deps){
      if(!callback.toString().includes('watchReference')) return;
      const next=JSON.stringify(deps);
      if(next===key) return;
      if(cleanup) cleanup();
      key=next;
      cleanup=callback();
    }
  };
  const React=require('react'), exports={};
  const stubs={
    react:hooks, '../lib/hub-fetch':{hubFetch:request}, '../lib/supabase':{},
    '../lib/wave-business':{scopeIfRegistered:rows=>rows,getActiveWaveBusiness:()=>us},
    '../lib/fetch-all-rows':{}, '../lib/payment-matching':{roundMoney:n=>Math.round(n*100)/100},
    '../lib/shipping-terms':{SHIPPING_TERMS:[],SHIPPING_TERMS_WORDS:{},minShippingCharge:()=>0},
    '../lib/profitability':{isTransportLine:()=>false}
  };
  const file=require.resolve('../src/components/AccountingInvoicesTab.jsx');
  const local=require('node:module').createRequire(file);
  const source=fs.readFileSync(file,'utf8');
  vm.runInNewContext(transform(source,{transforms:['imports','jsx']}).code,{
    React,exports,require:name=>stubs[name] || (name.startsWith('./')?()=>null:local(name))
  });
  function nodes(node) {
    if(Array.isArray(node)) return node.flatMap(nodes);
    return node?.props?[node,...nodes(node.props.children)]:[];
  }
  function text(node) {
    if(Array.isArray(node)) return node.map(text).join('');
    return node?.props?text(node.props.children):typeof node==='string'?node:'';
  }
  function render() {
    cursor=0;
    const root=exports.default({isSuperAdmin:true,userProfile:{id:'demo'}});
    const all=nodes(root);
    const field=label=>nodes(all.find(n=>n.type==='label' && text(n).startsWith(label))).find(n=>n.type==='input');
    return {button:label=>all.find(n=>n.type==='button' && text(n)===label)?.props,
      input:label=>field(label)?.props,content:text(root)};
  }
  return render;
}

test('new US draft fills only a blank Invoice #, invalidates on release change and offers explicit Apply',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const calls=[];
  const render=form(async(url,init)=>{
    calls.push(JSON.parse(init.body));
    return Response.json({ok:true,reference:match});
  });
  render().button('+ New invoice').onClick();
  const type=(field,value)=>render().input(field).onChange({target:{value}});
  type('Release #',release);
  assert.ok(render().button('Save').disabled);
  t.mock.timers.tick(350);
  await settle();
  assert.deepEqual(calls,[{action:'america_reference',invoice_id:null,release_number:release}]);
  assert.equal(render().input('Invoice #').value,match.invoice_number);
  assert.equal(render().input('Release #').value,release);
  assert.ok(render().content.includes('America Reference Number 1884'));
  assert.ok(!render().button('Save').disabled);
  type('Release #',other);
  assert.equal(render().input('Invoice #').value,'');
  assert.ok(!render().content.includes('America Reference Number 1884'));
  type('Invoice #','Manual value');
  type('Release #',release);
  render();
  t.mock.timers.tick(350);
  await settle();
  assert.equal(render().input('Invoice #').value,'Manual value');
  assert.ok(render().button('Save').disabled);
  render().button('Apply').onClick();
  assert.equal(render().input('Invoice #').value,match.invoice_number);
  assert.ok(!render().button('Save').disabled);
  assert.equal(calls.length,2);
});
