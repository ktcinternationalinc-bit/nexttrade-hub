// Offline tests. No Supabase connection, browser session, or Warehouse request.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const vm=require('node:vm');
const {transform}=require('sucrase');
require('sucrase/register');
const {US_WAVE_BUSINESS_ID:us}=require('../src/lib/business-of');
const {applyCanadian,applyReference,changeInvoiceField,referenceNote,referenceRelease,referenceProblem,watchReference}=require('../src/lib/invoice-reference-ui-25');
const release='1001-9001', other='1001-9002';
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
    React,exports,require:name=>stubs[name] || (name.startsWith('./')?new Proxy(()=>null,{get:(t,k)=>k in t?t[k]:()=>null}):local(name))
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

const canada={release_number:release,invoice_number:release,used:null};

test('a ticked Canadian order without an America number carries the order number, and nothing typed is lost',()=>{
  const blank={invoice_number:'',release_number:release};
  assert.equal(applyCanadian(blank,canada,true).invoice_number,release);
  assert.equal(changeInvoiceField(applyCanadian(blank,canada,true),'release_number',other).invoice_number,'');
  const typed={invoice_number:'AMERICA 1893',release_number:release};
  assert.equal(applyCanadian(typed,canada,true),typed);
  assert.equal(applyCanadian(typed,canada,false).invoice_number,release);
  assert.equal(applyCanadian(blank,{...canada,used:'AMERICA 1874'},true),blank);
  const result={reference:null,canada};
  assert.match(referenceProblem(release,result,'AMERICA 1893'),/Use the order number 1001-9001/);
  assert.match(referenceProblem(release,result,''),/Use the order number 1001-9001/);
  assert.equal(referenceProblem(release,result,release),'');
  assert.equal(referenceProblem(release,result,'1711'),'');
  assert.match(referenceProblem(release,{reference:null,canada:{...canada,used:release}},release),/already has invoice 1001-9001/);
  assert.match(referenceNote(release,result,release).en,/The invoice number is the order number, 1001-9001/);
  assert.match(referenceNote(release,{reference:null,canada:{...canada,used:'AMERICA 1874'}},'').en,/already has invoice AMERICA 1874/);
});

const LATE=['shipped','post_loading_documentation','end_stage','closed'];
const none=(stage,used)=>({reference:null,no_number:true,stage,...(LATE.includes(stage)?{used:used||null}:{})});

test('an order that is not ticked keeps the America rule, and its order number is refused as the invoice number',()=>{
  for(const result of [{reference:null,no_number:true},...['pending','preload','shipping_in_process',...LATE].map(s=>none(s))]) {
    assert.match(referenceProblem(release,result,'AMERICA 1893'),/AMERICA 1893 cannot be used here: the Warehouse did not give it to this order/);
    assert.equal(referenceProblem(release,result,'AMERICA 1880'),'');
    assert.equal(referenceProblem(release,result,'1711'),'');
    assert.match(referenceProblem(release,result,release),/^1001-9001 cannot be the invoice number\. /);
    for(const typed of ['','1711','AMERICA 1893',release]) assert.equal(referenceNote(release,result,typed).use,'','no button for an order that is not ticked');
  }
  assert.equal(referenceNote('1002-1200',{reference:null,no_number:true},''),null);
  assert.equal(referenceProblem('1002-1200',{reference:null,no_number:true,stage:'shipped'},'1002-1200'),'','another warehouse: as before');
  assert.equal(referenceProblem('1002-1200',{reference:null,no_number:true,stage:'pending'},'1002-1200'),'');
  assert.equal(referenceNote(release,{reference:match},''),null);
  assert.equal(referenceNote(release,{...none('shipped'),reference:match},''),null,'an America number always wins');
  assert.equal(referenceNote(release,null,''),null);
  assert.equal(referenceNote('',none('shipped'),''),null);
});

// Max 26 Dec 2026: "only for the Canada ticked numbers". The person is told where the tick is, and that the locked box is not the way.
test('a shipped 1001- order that is not ticked: where to tick it, and no order number until then',()=>{
  for(const stage of LATE.filter(s=>s!=='closed')) for(const typed of ['','1711','AMERICA 1893',release]) {
    const note=referenceNote(release,none(stage),typed);
    assert.equal(note.tone,typed==='AMERICA 1893'||typed===release?'stop':'wait');
    assert.match(note.en,/not marked for domestic inland delivery and has no America number/);
    assert.match(note.en,/Customer in Canada: open the order in the Warehouse, turn on “Canada domestic inland order” at the top and press Check again/);
    assert.match(note.en,/The America number box there stays locked/);
    assert.match(note.en,/Another country: ask your manager/);
    assert.equal(note.use,''); assert.equal(note.again,true);
  }
  // the Warehouse does not let anybody change the tick of a closed order
  const closed=referenceNote(release,none('closed'),'');
  assert.match(closed.en,/closed, so nobody can tick it any more\. Ask your manager which invoice number to use/);
  assert.deepEqual([closed.tone,closed.use,closed.again],['wait','',false]);
  assert.equal(referenceNote(release,none('closed'),release).tone,'stop');
});

test('an order that is not shipped yet waits for its America number and never offers the order number',()=>{
  const pending=referenceNote(release,none('pending'),'');
  assert.match(pending.en,/no America number yet.*by itself at Pre-Load Ready.*locked on purpose/);
  for(const stage of ['preload','shipping_in_process']) {
    assert.match(referenceNote(release,none(stage),'').en,/no America number yet.*by itself when Shipping In Process is saved.*locked on purpose/);
  }
  for(const stage of ['pending','preload','shipping_in_process']) for(const typed of ['','AMERICA 1893','1711']) {
    const note=referenceNote(release,none(stage),typed);
    assert.equal(note.use,'');
    assert.equal(note.again,true);
    assert.equal(note.tone,typed==='AMERICA 1893'?'stop':'wait');
  }
  assert.match(referenceNote('1002-1200',{reference:null,no_number:true,stage:'pending'},'').en,/by itself at Pre-Load Ready/);
  const houston={reference:null,no_number:true,stage:'shipped'};
  assert.equal(referenceNote('1002-1200',houston,''),null);
  assert.match(referenceNote('1002-1200',houston,'AMERICA 1893').en,/cannot be used here.*Ask your manager which invoice number to use/);
  assert.equal(referenceNote('1002-1200',houston,'AMERICA 1893').use,'');
});

test('a second invoice for the same order is refused with the number of the first one, and gets no button',()=>{
  for(const result of [none('shipped','AMERICA 1874'),{reference:null,canada:{...canada,used:'AMERICA 1874'}}]) {
    for(const typed of ['',release,'AMERICA 1874','AMERICA 1893']) {
      const note=referenceNote(release,result,typed);
      assert.equal(note.tone,'stop',typed);
      assert.equal(note.use,'');
      assert.match(referenceProblem(release,result,typed),/This order already has invoice AMERICA 1874\. Open that invoice instead of making a second one/);
    }
    // a number typed on purpose (a split load) stays possible, as before, with the first invoice named
    assert.equal(referenceProblem(release,result,'1711'),'');
    assert.match(referenceNote(release,result,'1711').en,/already has invoice AMERICA 1874/);
  }
  assert.match(referenceProblem(release,none('shipped','without a number'),''),/already has an invoice without a number/);
});

test('every message is in English and Egyptian Arabic, and a number stays the right way round inside the Arabic',()=>{
  const all=[];
  for(const result of [none('pending'),none('preload'),none('shipped'),none('shipped','AMERICA 1874'),none('closed','without a number'),
    {reference:null,no_number:true},{reference:null,canada},{reference:null,canada:{...canada,used:'AMERICA 1874'}}]) {
    for(const typed of ['','AMERICA 1893','1711',release]) all.push(referenceNote(release,result,typed));
  }
  all.push(referenceNote('1002-1200',{reference:null,no_number:true,stage:'shipped'},'AMERICA 1893'));
  for(const note of all) {
    assert.match(note.ar,/[\u0600-\u06ff]{3}/);
    // a bare 1001-9001 is drawn as 9001-1001 in an Arabic line, so each number sits between two invisible marks
    assert.doesNotMatch(note.ar.replace(/\u2066[^\u2069]*\u2069/g,''),/\d/);
    for(const n of note.en.match(/AMERICA \d+|1001-\d+/g)||[]) assert.ok(note.ar.includes('\u2066'+n+'\u2069'),note.ar);
  }
});

test('the answer of the server is only taken for the same order',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const attempt=async data=>{
    let got; const stop=watchReference(async()=>Response.json({ok:true,reference:null,...data}),release,null,r=>{got=r;});
    t.mock.timers.tick(350); await settle(); stop(); return got;
  };
  assert.deepEqual(await attempt({canada}),{reference:null,canada});
  assert.deepEqual(await attempt({no_number:true}),{reference:null,no_number:true});
  assert.deepEqual(await attempt({no_number:true,stage:'pending'}),{reference:null,no_number:true,stage:'pending'});
  assert.deepEqual(await attempt(none('shipped')),none('shipped'));
  assert.deepEqual(await attempt(none('shipped','AMERICA 1874')),none('shipped','AMERICA 1874'));
  // an answer from before this rule: its order number is not taken
  assert.deepEqual(await attempt({no_number:true,stage:'shipped',order_number:canada}),{reference:null,no_number:true,stage:'shipped'});
  assert.deepEqual(await attempt({...none('shipped'),reference:match}),{reference:match});
  assert.ok((await attempt({canada:{...canada,release_number:other}})).error);
  assert.ok((await attempt({canada:{...canada,invoice_number:'AMERICA 1893'}})).error);
  assert.deepEqual(await attempt({reference:match,canada}),{reference:match});
});

test('the real form fills the order number for a Canadian order, refuses a typed AMERICA number and fixes it with one press',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let answer={ok:true,reference:null,canada};
  const render=form(async()=>Response.json(answer));
  render().button('+ New invoice').onClick();
  const type=(field,value)=>render().input(field).onChange({target:{value}});
  const wait=async()=>{render();t.mock.timers.tick(350);await settle();};
  type('Release #',release); await wait();
  assert.equal(render().input('Invoice #').value,release);
  assert.ok(render().content.includes('Canadian order, no America number'));
  assert.ok(!render().button('Save').disabled);
  type('Invoice #','AMERICA 1893');
  assert.ok(render().button('Save').disabled);
  render().button('Use '+release+' as the invoice number').onClick();
  assert.equal(render().input('Invoice #').value,release);
  assert.ok(!render().button('Save').disabled);
  type('Invoice #',''); type('Release #',other); 
  answer={ok:true,reference:null,no_number:true,stage:'pending'}; await wait();
  assert.equal(render().input('Invoice #').value,'');
  assert.ok(render().content.includes('by itself at Pre-Load Ready'));
  answer={ok:true,reference:null,canada:{...canada,release_number:other,invoice_number:other}};
  render().button('Check again').onClick(); await wait();
  assert.equal(render().input('Invoice #').value,other);
});

test('the real form: a shipped order that is not ticked waits for the tick, then the order number comes by itself',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let answer={ok:true,...none('shipped')};
  const render=form(async()=>Response.json(answer));
  render().button('+ New invoice').onClick();
  const type=(field,value)=>render().input(field).onChange({target:{value}});
  const wait=async()=>{render();t.mock.timers.tick(350);await settle();};
  const use='Use '+release+' as the invoice number';
  type('Release #',release); await wait();
  assert.ok(render().content.includes('turn on “Canada domestic inland order” at the top'));
  assert.ok(render().content.includes('شغّل “Canada domestic inland order” من فوق'),'the Arabic instructions name the same switch');
  assert.equal(render().input('Invoice #').value||'','');
  assert.ok(!render().button(use),'no button before the tick');
  // typed by hand it is refused as well, and so is an AMERICA number that was never given
  type('Invoice #',release);
  assert.ok(render().button('Save').disabled);
  assert.ok(render().content.includes('1001-9001 cannot be the invoice number'));
  type('Invoice #','AMERICA 1893');
  assert.ok(render().button('Save').disabled);
  assert.ok(render().content.includes('AMERICA 1893 cannot be used here'));
  assert.ok(!render().button(use));
  // somebody ticks the order in the Warehouse and presses Check again
  type('Invoice #','');
  answer={ok:true,reference:null,canada};
  render().button('Check again').onClick(); await wait();
  assert.equal(render().input('Invoice #').value,release);
  assert.ok(!render().button('Save').disabled);
  // the order already has an invoice
  type('Invoice #',''); type('Release #','');
  answer={ok:true,...none('shipped','AMERICA 1874')};
  type('Release #',release); await wait();
  type('Invoice #',release);
  assert.ok(render().button('Save').disabled);
  assert.ok(render().content.includes('already has invoice AMERICA 1874'));
  // an America number always wins over everything above
  type('Invoice #',''); type('Release #','');
  answer={ok:true,...none('shipped'),reference:match};
  type('Release #',release); await wait();
  assert.equal(render().input('Invoice #').value,match.invoice_number);
  assert.ok(!render().button(use));
});
