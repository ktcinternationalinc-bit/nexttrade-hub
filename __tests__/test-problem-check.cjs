// v55.83-AKP — the Hub confirms that the original issue is gone (Max 26 Dec 2026: "You need to confirm that the problem was solved"; "All messages
// opened from checks will be able to be confirmed by automation. You are the one who flagged issue originally"; "Only when recipient checks
// solved then you will go and check. Otherwise every 3 hours"). Real rules, real server code and real screens with a pretend database.
// Invented people and orders only.   node __tests__/test-problem-check.cjs
const assert=require('node:assert/strict'), fs=require('fs'), path=require('path');
require('sucrase/register');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const ROOT=path.join(__dirname,'..'), rd=f=>fs.readFileSync(path.join(ROOT,f),'utf8').replace(/\r\n/g,'\n');
const P=require('../src/lib/chat-problem'), K=require('../src/lib/problem-check'), KS=require('../src/lib/problem-check-server'), CS=require('../src/lib/chats-server');
const {POINTS}=require('../src/lib/alert-point'), {orderMessage}=require('../src/lib/order-message'), {cleanLine}=require('../src/lib/chats');
const {problemFacts}=require('../src/lib/work-responses'), {onlyThanks,asksSomething}=require('../src/lib/work-responses');
const {ProblemChoice,ProblemStrip}=require('../src/components/ChatProblem'), {ChatListView}=require('../src/components/HubChats');
let n=0; const ok=async(name,fn)=>{ await fn(); n++; };
const BOSS='eeeeeeee-0000-4000-8000-00000000000e', SAM='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', LEE='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', MGR='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const C1='11111111-1111-4111-8111-111111111111', C2='22222222-2222-4222-8222-222222222222';
const NOW=Date.parse('2026-12-29T15:00:00Z'), env={};
const report={id:9001,release_number:'1002-9001',customer:'Test Buyer',country:'Nowhere',stage:'preload',stage_label:'Pre-load Ready',scheduled:'2026-12-03 09:00:00'};
const word=(key,late)=>orderMessage({report,point:key?{key,state:'open',say:POINTS[key].say,still:[{label:'Sailing Date'}]}:null,when:'It was due Thu, Dec 24, 10:00 AM.',load:'Dec 3, 2026 9:00 AM',late}).text;

function makeDb() {
  const db={t:{hub_chats:[],hub_chat_members:[],hub_chat_lines:[],hub_loop_events:[],hub_push_subscriptions:[],users:[],work_order_looks_32:[],work_order_facts_32:[],work_delivery_24:[],warehouse_reference_index_24:[],accounting_invoices:[]},n:100,fail:{},now:Date.parse('2026-12-28T14:00:00Z')};
  db.from=table=>{ const q={f:[],lim:1e6,op:'select'}, get=(r,c)=>r[c]; let one;
    const run=()=>{ db.now+=1000; const all=db.t[table]||[]; if(db.fail[table+':'+q.op]) return {data:null,error:{message:'pretend fault'}};
      let hit=all.filter(r=>q.f.every(f=>f(r)));
      if(q.op==='insert'||q.op==='upsert') { const made=[]; for(const x of [].concat(q.p)) { const r={id:++db.n,at:new Date(db.now).toISOString(),...x};
          if(table==='hub_loop_events' && all.some(e=>e.token_hash===r.token_hash && e.kind===r.kind)) return {data:null,error:{code:'23505'}};
          if(table==='hub_chat_lines' && r.send_key && all.some(l=>l.send_key===r.send_key && l.chat_id===r.chat_id)) return {data:null,error:{code:'23505'}};
          if(table==='hub_chat_members') { if(all.some(m=>m.chat_id===r.chat_id && m.person_id===r.person_id)) continue; Object.assign(r,{read_line_id:0,rang_line_id:0,...x}); }
          if(table==='hub_chats') Object.assign(r,{id:C2,closed_at:null,last_line_id:0,...x}); all.push(r); made.push({...r}); } return {data:made,error:null}; }
      if(q.op==='update') { assert.ok(!['hub_loop_events','hub_chat_lines'].includes(table),table+' is add-only'); hit.forEach(r=>Object.assign(r,q.p)); return {data:hit.map(r=>({...r})),error:null}; }
      if(q.ord) hit=[...hit].sort((a,b)=>(a[q.ord]>b[q.ord]?1:-1)*(q.asc?1:-1));
      return {data:hit.slice(0,q.lim).map(r=>({...r})),error:null}; };
    const w=f=>{ q.f.push(f); return api; }, low=v=>v==null?v:String(v).toLowerCase();
    const api={select:()=>api,insert:p=>{q.op='insert';q.p=p;return api;},upsert:p=>{q.op='upsert';q.p=p;return api;},update:p=>{q.op='update';q.p=p;return api;},
      eq:(c,v)=>w(r=>low(get(r,c))===low(v)),neq:(c,v)=>w(r=>low(get(r,c))!==low(v)),in:(c,l)=>w(r=>l.map(low).includes(low(get(r,c)))),is:(c,v)=>w(r=>(get(r,c)??null)===v),not:(c,o,v)=>w(r=>(get(r,c)??null)!==v),
      lt:(c,v)=>w(r=>Number(get(r,c)||0)<Number(v)),gt:(c,v)=>w(r=>Number(get(r,c)||0)>Number(v)),gte:(c,v)=>w(r=>String(get(r,c))>=String(v)),contains:(c,l)=>w(r=>l.every(x=>(get(r,c)||[]).includes(x))),ilike:(c,v)=>w(r=>new RegExp(String(v).split('%').map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('.*'),'is').test(String(get(r,c)??''))),or:s=>w(r=>/ilike/.test(s) && s.split(',').some(x=>{ const [c,,v]=x.split('.'); return String(r[c]??'').includes(v.replace(/%/g,'')); })),
      order:(c,o)=>{q.ord=c;q.asc=o?.ascending!==false;return api;},limit:x=>{q.lim=x;return api;},maybeSingle:async()=>{const r=run();return {data:r.data?.[0]||null,error:r.error};},then:(a,b)=>Promise.resolve().then(run).then(a,b)};
    return api; };
  db.t.users=[[BOSS,'super_admin'],[SAM,'team'],[LEE,'team'],[MGR,'admin']].map(([i,role])=>({id:i,name:i.slice(0,3),role,active:true,reports_to:null}));
  db.t.hub_chats=[{id:C1,people:[BOSS,SAM,LEE].sort(),people_key:'k',started_by:BOSS,closed_at:null,last_line_id:50,subject:'Order 1002-9001'}];
  db.t.hub_chat_members=[BOSS,SAM,LEE].map(p=>({chat_id:C1,person_id:p,read_line_id:50,rang_line_id:0}));
  db.t.hub_chat_lines=[{id:50,chat_id:C1,person_id:BOSS,kind:'text',body:word('in_process',true),at:'2026-12-28T14:00:00Z'}];
  seen(db,'2026-12-28T13:45:00Z',{stage:'preload',load:'2026-12-03 09:00'});
  return db; }
function seen(db,at,facts,order=9001) { db.t.work_order_looks_32.push({seen_at:at}); for(const [fact,value] of Object.entries(facts)) db.t.work_order_facts_32.push({order_id:order,fact,value,seen_at:at}); }
const mark=(db,me,what,person,look)=>CS.markProblem(db,me,me===BOSS,C1,what,person,env,NOW,{waitMs:50,look});
const kinds=db=>db.t.hub_loop_events.filter(e=>P.PROBLEM_KINDS.includes(e.kind)).map(e=>e.kind);
const state=(key,o)=>K.issueNow(key,o,NOW).state;

(async()=>{
  await ok('the issue is read back from the message',()=>{
    for(const key of Object.keys(POINTS)) { const got=K.issuesIn(cleanLine(word(key,false))); assert.equal(got.order,'9001'); assert.ok(got.keys.includes(key==='docs'?'invoice_docs':key),key); }
    assert.deepEqual(K.issuesIn(word('in_process',true)).keys,['shipped','in_process']); assert.deepEqual(K.issuesIn(word(null,true)).keys,['shipped']);
    assert.equal(K.issuesIn(word(null,false)),null,'no check found anything'); assert.equal(K.issuesIn('Please advise on this matter.'),null); assert.equal(K.issuesIn(POINTS.in_process.say),null,'without the door to the order');
    assert.deepEqual(K.issuesIn('My own words first.\n\n'+word('shipped',false)+'\nand after').keys,['shipped']);
    for(const key of Object.keys(POINTS)) assert.ok(K.CHECKS[key]||key==='docs',key+' has a check');
    for(const bad of [null,{},{order:'x',keys:['shipped']},{order:'1',keys:[]},{order:'1',keys:['nonsense']},{order:'1',keys:'shipped'}]) assert.equal(K.cleanCheck(bad),null); });

  await ok('is it still there',()=>{
    const late={stage:'preload',load:'2026-12-03 09:00'};
    assert.equal(state('shipped',late),'open'); assert.equal(state('shipped',{...late,stage:'shipped'}),'done'); assert.equal(state('shipped',{...late,load:'2026-12-30 09:00'}),'done','a new load date'); assert.equal(state('shipped',{...late,load:''}),'open','taking the date out is no answer');
    assert.equal(state('in_process',late),'open'); assert.equal(state('in_process',{...late,stage:'shipping_in_process'}),'done'); assert.equal(state('left_pending',{stage:'pending',load:'2026-12-30'}),'open'); assert.equal(state('left_pending',late),'done');
    assert.equal(state('load_date',{stage:'shipping_in_process',load:''}),'open'); assert.equal(state('load_date',{stage:'shipping_in_process',load:'2026-12-30'}),'done');
    assert.deepEqual(['0','3','',undefined].map(queue=>state('queue',{stage:'preload',queue})),['open','done','unknown','unknown']);
    assert.deepEqual(['no','','amount','yes','na',undefined].map(deposit=>state('deposit',{stage:'preload',deposit})),['open','open','open','done','done','unknown']);
    assert.deepEqual(['4','0','x',''].map(orange=>state('boxes',{stage:'shipped',orange})),['open','done','unknown','unknown']); assert.deepEqual(['1','0','x'].map(te=>state('te',{stage:'closed',te})),['open','done','unknown']);
    assert.deepEqual([['no','yes'],['draft','yes'],['yes','no'],['yes','yes'],['yes',null],[undefined,'yes']].map(([invoice,docs])=>state('invoice_docs',{stage:'shipped',invoice,docs})),['open','open','open','done','unknown','unknown']);
    for(const key of Object.keys(K.CHECKS)) { assert.equal(state(key,{stage:'cancelled'}),'done'); assert.equal(state(key,undefined),'unknown',key+': an order the Hub never saw'); assert.equal(state(key,{}),'unknown'); }
    const two={keys:['shipped','in_process']}; assert.equal(K.checkState(two,{...late,load:'2026-12-30 09:00'},NOW).state,'open','one of two is not enough'); assert.equal(K.checkState(two,{...late,stage:'shipping_in_process'},NOW).state,'open'); assert.equal(K.checkState(two,{...late,stage:'shipped'},NOW).state,'done');
    assert.equal(K.checkState(null,late,NOW).state,'unknown'); });

  await ok('pressed, but not fixed: refused with what is wrong, nothing is written',async()=>{ const db=makeDb(); const on=await mark(db,BOSS,'on',SAM); assert.deepEqual(on.problem.check.keys,['shipped','in_process']); let looks=0;
    const r=await mark(db,SAM,'solved',null,async()=>{ looks++; seen(db,'2026-12-29T15:00:10Z',{}); return true; });
    assert.deepEqual([r.ok,r.why,looks],[false,'problem_still',1]); assert.match(r.still.join(' '),/not marked Shipped.*not in Shipping In Process/); assert.deepEqual(kinds(db),['chat_problem']); assert.equal(db.t.hub_chat_lines.length,1); });
  await ok('pressed right after it was fixed: the look of now counts, not the one of before',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM);
    const r=await mark(db,SAM,'solved',null,async()=>{ seen(db,'2026-12-29T15:00:10Z',{stage:'shipped'}); return true; });
    assert.deepEqual([r.ok,r.problem.solved.how,r.problem.solved.by],[true,'hub',SAM]); assert.match(r.line.body,/^✓ It is solved\. .*\nChecked by the Hub: The order is marked Shipped\./s); assert.ok(!asksSomething(r.line.body) && !onlyThanks(r.line.body)); });
  await ok('already seen as fixed: no second look',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM); seen(db,'2026-12-29T14:00:00Z',{stage:'shipped'}); const r=await mark(db,SAM,'solved',null,()=>{ throw Error('looked'); }); assert.equal(r.problem.solved.how,'hub'); });
  await ok('a look from before the message proves nothing',async()=>{ const db=makeDb(); db.t.work_order_facts_32=[]; db.t.work_order_looks_32=[]; seen(db,'2026-12-28T13:00:00Z',{stage:'shipped'}); await mark(db,BOSS,'on',SAM); assert.equal((await mark(db,SAM,'solved',null,async()=>false)).why,'problem_later'); assert.deepEqual(await KS.checkProblems(db,NOW),{open:1,solved:0}); });
  await ok('the Warehouse does not answer',async()=>{ for(const look of [async()=>false,async()=>{ throw Error('x'); },undefined]) { const db=makeDb(); await mark(db,BOSS,'on',SAM); const r=await mark(db,SAM,'solved',null,look); assert.equal(r.why,'problem_later'); assert.deepEqual(kinds(db),['chat_problem']); }
    for(const t of ['work_order_facts_32','work_order_looks_32']) { const db=makeDb(); await mark(db,BOSS,'on',SAM); db.fail[t+':select']=true; assert.equal((await mark(db,SAM,'solved',null,async()=>true)).why,'problem_later',t); }
    const late=makeDb(); await mark(late,BOSS,'on',SAM); seen(late,'2026-12-29T14:45:00Z',{}); assert.equal((await mark(late,SAM,'solved',null,async()=>false)).why,'problem_later','an old look says it is wrong, but it may be fixed since');
    const db=makeDb(); db.fail['hub_chat_lines:select']=true; assert.equal((await mark(db,BOSS,'on',SAM)).ok,false,'the message could not be read: the mark is pressed again'); assert.deepEqual(kinds(db),[]); });
  await ok('an order the Hub cannot see: the one who wrote it confirms',async()=>{ const db=makeDb(); db.t.work_order_facts_32=[]; await mark(db,BOSS,'on',SAM); const r=await mark(db,SAM,'solved',null,async()=>{ seen(db,'2026-12-29T15:00:10Z',{}); return true; }); assert.equal(r.problem.solved.how,'waiting'); });
  await ok('the owner decides without a check',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM); const r=await mark(db,BOSS,'solved',null,()=>{ throw Error('looked'); }); assert.equal(r.problem.solved.how,'writer'); });

  await ok('a message of his own: waits for his yes',async()=>{ const db=makeDb(); db.t.hub_chat_lines[0].body='The truck did not come.'; const on=await mark(db,BOSS,'on',SAM); assert.equal(on.problem.check,null);
    const r=await mark(db,SAM,'solved',null,()=>{ throw Error('looked'); }); assert.equal(r.problem.solved.how,'waiting'); assert.equal(r.line.body,P.SOLVED_WORDS);
    const badge=async me=>(await CS.myChats(db,me,true,NOW,[])).list[0].solved; assert.equal(await badge(BOSS),'confirm'); assert.equal(await badge(SAM),'');
    assert.equal((await mark(db,LEE,'confirm')).why,'problem_boss'); const lines=db.t.hub_chat_lines.length, yes=await mark(db,BOSS,'confirm'); assert.equal(yes.problem.solved.how,'writer'); assert.equal(yes.problem.solved.at,r.problem.solved.at,'the time of the press stays'); assert.equal(db.t.hub_chat_lines.length,lines,'nobody has to answer a yes');
    assert.equal(await badge(SAM),'yes'); assert.equal((await mark(db,BOSS,'confirm')).already,true); assert.equal((await mark(db,BOSS,'not_solved')).problem.solved,null); assert.equal((await mark(db,BOSS,'confirm')).why,'problem_none');
    const db2=makeDb(); db2.t.hub_chat_lines[0].body='The truck did not come.'; await mark(db2,BOSS,'on',SAM); await mark(db2,SAM,'solved'); await CS.closeChat(db2,BOSS,C1,NOW,true); assert.deepEqual(kinds(db2),['chat_problem','chat_solved','chat_confirmed'],'closing it is a yes'); });

  await ok('every 3 hours: solved without anybody pressing',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM); seen(db,'2026-12-29T14:45:00Z',{}); assert.deepEqual(await KS.checkProblems(db,NOW),{open:1,solved:0});
    seen(db,'2026-12-29T14:50:00Z',{stage:'shipped'}); assert.deepEqual(await KS.checkProblems(db,NOW),{open:1,solved:1}); const e=db.t.hub_loop_events.at(-1); assert.deepEqual([e.kind,e.person_id,e.actor_id,e.data.hub],['chat_solved',null,null,true]); assert.deepEqual(await KS.checkProblems(db,NOW),{open:0,solved:0},'once');
    const now=(await CS.openChat(db,LEE,C1)).problem; assert.deepEqual([now.solved.how,now.solved.by],['hub','']);
    await mark(db,BOSS,'not_solved'); assert.equal((await CS.openChat(db,LEE,C1)).problem.check,null); assert.deepEqual(await KS.checkProblems(db,NOW),{open:0,solved:0},'he said no: the Hub does not close it again'); assert.equal((await mark(db,SAM,'solved')).problem.solved.how,'waiting','from now on he confirms it');
    const none=makeDb(); assert.deepEqual(await KS.checkProblems(none,NOW),{open:0,solved:0}); none.fail['hub_loop_events:select']=true; assert.equal((await KS.checkProblems(none,NOW)).note,'read'); });
  await ok('the invoice and the papers',async()=>{ const db=makeDb(); db.t.hub_chat_lines[0].body=word('invoice_docs',false); await mark(db,BOSS,'on',SAM); seen(db,'2026-12-29T14:50:00Z',{stage:'shipped'}); db.t.warehouse_reference_index_24=[{order_id:9001,release:'1002-9001'}];
    const run=async()=>(await KS.checkProblems(db,NOW)).solved; const inv={release_number:'1002-9001',record_status:'active',approval_status:'draft'}; assert.equal(await run(),0); db.t.accounting_invoices=[{...inv,release_number:'1002-90011',approval_status:'approved'}]; db.t.work_delivery_24=[{order_id:9001,doc_value:'yes'}]; assert.equal(await run(),0,'the invoice of another order');
    db.t.accounting_invoices.push(inv); assert.equal(await run(),0,'a draft'); inv.approval_status='approved'; db.t.work_delivery_24=[{order_id:9001,doc_value:null,doc_state:'pending'}]; assert.equal(await run(),0); db.t.work_delivery_24=[{order_id:9001,doc_value:'yes'}]; assert.equal(await run(),1); });
  await ok('another person, and another issue later',async()=>{ const db=makeDb(); await mark(db,BOSS,'on',SAM); assert.equal((await mark(db,BOSS,'on',SAM)).already,true); const r=await mark(db,BOSS,'on',LEE); assert.deepEqual([r.problem.person,r.problem.check.keys.length],[LEE,2]);
    db.t.hub_chat_lines.push({id:90,chat_id:C1,person_id:BOSS,kind:'text',body:word('deposit',false),at:'2026-12-29T14:00:00Z'}); const again=await mark(db,BOSS,'on',LEE); assert.deepEqual([again.already,again.problem.check.keys],[false,['deposit']]); assert.equal(again.problem.from,r.problem.from,'the time goes on'); });

  await ok('the grade: time stops at the press, also while it waits for his yes',()=>{ const users=[{id:BOSS,role:'super_admin'},{id:SAM,role:'team'}]; let id=0; const ev=(kind,by,at,x)=>({id:++id,kind,person_id:by,at,subject:'CHAT:'+C1,...x});
    const cost=l=>problemFacts({events:l,users},{now:Date.parse('2026-12-31T20:00:00Z'),works:()=>true,counts:()=>true}).get(SAM).length; const a=ev('chat_problem',BOSS,'2026-12-28T14:00:00Z',{person:SAM});
    assert.equal(cost([a]),4); const s=ev('chat_solved',SAM,'2026-12-28T15:00:00Z'); assert.equal(cost([a,s]),1); assert.equal(cost([a,s,ev('chat_confirmed',BOSS,'2026-12-30T15:00:00Z')]),1); assert.equal(cost([a,s,ev('chat_not_solved',BOSS,'2026-12-30T15:00:00Z')]),4); assert.equal(cost([a,ev('chat_solved',null,'2026-12-29T20:00:00Z',{hub:true})]),2); });

  await ok('the screens',()=>{ const nameOf=x=>({[SAM]:'Sam',[LEE]:'Lee',[BOSS]:'Boss'})[x]||'', has=(h,m)=>h.includes('data-hub-chats="'+m+'"'); const people=[{id:SAM,name:'Sam'},{id:LEE,name:'Lee'}], check={order:'9001',keys:['shipped']};
    const strip=(problem,x={})=>renderToStaticMarkup(React.createElement(ProblemStrip,{problem,me:SAM,boss:false,nameOf,fmtWhen:()=>'Mon 10:00',people:[],busy:false,onMark(){},...x})); const open={id:1,person:SAM,by:BOSS,from:'x',check,solved:null}, by=(how,who=SAM)=>({...open,solved:{at:'x',by:who,how}});
    assert.match(strip(open),/It is solved when the order is marked Shipped, or it did not leave and has a new load date\. The Hub checks it when somebody presses the button, and by itself every 3 hours\./); assert.ok(!has(strip({...open,check:null}),'problem-check')); assert.match(strip(open,{busy:true}),/Checking the order/); assert.ok(!/Checking the order/.test(strip({...open,check:null},{busy:true})));
    assert.match(strip(by('hub')),/Problem solved.*You pressed &quot;It is solved&quot;, and the Hub checked it/s); assert.match(strip(by('hub','')),/The Hub checked it/);
    const w=strip(by('waiting')); assert.ok(has(w,'problem-waits') && !has(w,'problem-confirm') && /Waiting for Boss to confirm it/.test(w)); const b=strip(by('waiting'),{boss:true,me:BOSS}); assert.ok(has(b,'problem-confirm') && has(b,'problem-again') && /Is it solved\?/.test(b)); assert.ok(!has(strip(by('writer'),{boss:true,me:BOSS}),'problem-confirm'));
    const choice=c=>renderToStaticMarkup(React.createElement(ProblemChoice,{on:true,person:SAM,people,onChange(){},check:c})); assert.match(choice(check),/The Hub checks it by itself/); assert.match(choice(null),/you confirm it/);
    for(const html of [strip(open),w,b,choice(check)]) assert.ok(!/quality|grade|points/i.test(html),'no word about the grade here');
    const row=x=>renderToStaticMarkup(React.createElement(ChatListView,{rows:[{id:C1,open:true,people:[BOSS,SAM],subject:'Order 1002-9001',fresh:0,last:null,...x}],known:true,me:SAM,nameOf,fmtWhen:()=>'',onOpen(){},onNew(){}})); assert.match(row({solved:'confirm'}),/row-solved.*Confirm/s); assert.match(row({solved:'yes'}),/row-solved.*Solved/s); assert.ok(!row({problem:true,solved:''}).includes('row-solved')); });

  await ok('the wiring',()=>{ const route=rd('src/app/api/chats/route.js'), mon=rd('src/app/api/accounting/order-monitor/route.js'), crons=JSON.parse(rd('vercel.json')).crons;
    assert.ok(route.includes("look: lookAtOrders")); assert.ok(route.includes("order-monitor?job=look")); assert.ok(/problem_still/.test(route) && /maxDuration = 60/.test(route));
    const look=mon.slice(mon.indexOf("job === 'look'"),mon.indexOf("job === 'problems'")); assert.ok(look.includes('observeOrderFacts(db, now)')); assert.ok(!/runDeadline|sendAlertEmail|closeTracked/.test(look),'a look sends and closes nothing'); assert.ok(mon.indexOf('CRON_SECRET')<mon.indexOf("job === 'look'"),'only the Hub itself');
    assert.deepEqual(crons.filter(c=>/job=problems/.test(c.path)).map(c=>c.schedule),['20 */3 * * *']);
    assert.ok(rd('src/components/SupervisorTime.jsx').includes('${qualityWeights.attendance}% attendance')); assert.ok(rd('src/components/MyTasks.jsx').includes('range[1],within(data.quality.scheduled))')); assert.ok(rd('scripts/run-accounting-bank-regression.js').includes('test-problem-check.cjs')); });
  console.log(n+' groups passed, 0 failed');
})().catch(e=>{ console.error(e); process.exit(1); });
