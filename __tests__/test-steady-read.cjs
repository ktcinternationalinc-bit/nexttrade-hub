// Attendance and grades: one reading at a time, the next one only after an answer, and the numbers stay on the screen when a reading fails.
// Invented people only. The clock is a pretended one, so nothing here really waits.
const assert=require('node:assert/strict');
const {mock}=require('node:test');
const fs=require('node:fs');
require('sucrase/register');
const {inTurn,keepReading,latestOf,againIn,LIVE,SLOW}=require('../src/lib/steady-read');
const {attendanceSummary,pressedAt}=require('../src/lib/attendance-summary');
let n=0; const same=(a,b,why)=>{ assert.deepEqual(a,b,why); n++; }, yes=(v,why)=>{ assert.ok(v,why); n++; };
const settle=async ()=>{ for(let i=0;i<30;i++) await Promise.resolve(); };
const pass=async ms=>{ for(let left=ms;left>0;left-=500) { mock.timers.tick(Math.min(500,left)); await settle(); } };
const slow=(ms,value,fail)=>new Promise((ok,no)=>setTimeout(()=>fail ? no(fail) : ok(value),ms));
const page=()=>({hidden:false,on:[],addEventListener(k,f){ this.on.push(f); },removeEventListener(k,f){ this.on=this.on.filter(x=>x!==f); },look(hidden){ this.hidden=hidden; this.on.forEach(f=>f()); }});

(async ()=>{
  mock.timers.enable({apis:['setTimeout','Date'],now:Date.parse('2026-12-31T15:00:00Z')});

  // ── one after the other ──
  const log=[]; let now=0, most=0;
  const job=(name,ms=5200)=>async ()=>{ now++; most=Math.max(most,now); log.push(name); await slow(ms); now--; return name; };
  const all=[inTurn(job('work'),{rank:3}),inTurn(job('grades'),{rank:2}),inTurn(job('attendance'),{rank:1}),inTurn(job('nobody'),{rank:2,gone:()=>true})];
  await pass(17000);
  same(await Promise.all(all),['work','grades','attendance',undefined]); same(log,['attendance','grades','work'],'the attendance table first, then the grades, then the work counts. What nobody waits for is not asked'); same(most,1,'never two at the same time');
  const bad=inTurn(async ()=>{ throw Error('no'); }).catch(e=>e.message), after=inTurn(job('after a failure',10));
  await pass(1000); same([await bad,await after],['no','after a failure'],'a failure does not stop the line');
  const never=inTurn(()=>new Promise(()=>{})).catch(e=>e.message), behind=inTurn(job('behind it',10));
  await pass(62000); same([await never,await behind],['No answer','behind it'],'an answer that never comes lets the others go after a minute');

  // ── the next reading ──
  const run=async (answer,options={},time=0)=>{
    const p=page(), out={reads:0,open:0,most:0,data:0,fails:[]};
    out.stop=keepReading({page:p,...options,read:async ()=>{ out.reads++; out.open++; out.most=Math.max(out.most,out.open); try { return await answer(out.reads); } finally { out.open--; } },onData:()=>out.data++,onFail:(e,f)=>out.fails.push(f)});
    out.page=p; await settle(); await pass(time); return out;
  };
  const today=await run(()=>slow(8000,'x'),{every:LIVE},8000+30000+8000+29000);
  same([today.reads,today.most,today.data],[2,1,2],'a slow answer: the next reading starts 30 seconds after it, never beside it'); today.stop();
  const closed=await run(()=>slow(500,'x'),{every:null},3600000); same(closed.reads,1,'closed days are read once'); closed.page.look(true); closed.page.look(false); await pass(5000); same(closed.reads,1,'also when somebody comes back to the page'); closed.stop();
  const kept=await run(()=>slow(500,'x'),{every:null,at:Date.now()-600000},5000); same(kept.reads,0,'closed days that are already here are not read again'); kept.stop();
  const young=await run(()=>slow(500,'x'),{every:LIVE,at:Date.now()-10000},19000); same(young.reads,0); await pass(1500); same(young.reads,1,'today, read 10 seconds ago: again after the other 20'); young.stop();
  const hidden=await run(()=>slow(500,'x'),{every:LIVE},1000); hidden.page.look(true); await pass(600000); same(hidden.reads,1,'a page nobody looks at does not read'); hidden.page.look(false); await pass(1000); same(hidden.reads,2,'it reads as soon as somebody looks'); hidden.stop(); await pass(120000); same([hidden.reads,hidden.page.on.length],[2,0],'closed page: over');
  same([1,2,3,4,5,99].map(againIn),[5000,15000,30000,60000,60000,60000]);
  const broken=await run(k=>k<4 ? slow(100,null,Error('x')) : slow(100,'x'),{every:null},5100+15100+30100+4000); same([broken.reads,broken.fails,broken.data],[4,[1,2,3],1],'after a failure it tries again by itself, later each time, also for closed days'); await pass(300000); same(broken.reads,4); broken.stop();
  const refused=await run(()=>slow(100,null,Object.assign(Error('no'),{status:403})),{every:LIVE},600000); refused.page.look(false); await pass(1000); same(refused.reads,1,'no access: not asked again and again'); refused.stop();
  const left=await run(()=>slow(5000,'x'),{every:LIVE},1000); left.stop(); await pass(60000); same([left.reads,left.data],[1,0],'an answer for a page that is gone is thrown away');

  // ── what stays on the screen ──
  const good={params:'a',members:[1],at:new Date()};
  same(latestOf(good,'a',Error('x'),1),{...good,behind:true},'the numbers stay, marked as not the newest');
  same(latestOf({...good,behind:true},'a',Error('x'),2),{...good,behind:true}); same(latestOf(good,'b',Error('x'),2),{params:'b',failed:true,fails:2,refused:false,reason:'x'},'numbers of other days are not shown for these days');
  same(latestOf(null,'b',Object.assign(Error('x'),{status:403}),1).refused,true);
  for(const status of [401,403]) same(latestOf(good,'a',Object.assign(Error('no'),{status}),1),{params:'a',failed:true,fails:1,refused:true,reason:'no'},'the access is gone: the numbers leave the screen, also for the same days');

  // ── one reading for everybody on the server ──
  const people=()=>[{id:'dana',days:[{date:'2026-12-31',logged:60}]},{id:'sam',days:[]}];
  const db={reads:0,open:0,most:0,asked:[],fail:false,rpc(name,args) { this.reads++; this.open++; this.most=Math.max(this.most,this.open); this.asked.push([name,args.p_reporter]); const fail=this.fail; return slow(5200,fail ? {error:Error('stopped')} : {data:people()}).finally(()=>{ this.open--; }); }};
  const read=(o={},who=null)=>attendanceSummary(db,who,{env:'production',...o});
  const three=[read(),read(),read()]; await pass(5500); const [a,b]=await Promise.all(three);
  same([db.reads,db.asked[0]],[1,['session_supervisor_summary_30',null]],'the table, the grades and the work counts together: one reading'); same(a,people());
  a[0].days[0].times={first:1}; same(b,people(),'what one screen writes into its days does not reach the others'); same(await read(),people());
  await pass(14000); await read(); same(db.reads,1,'the same answer for 15 seconds'); await pass(2000); const again=read(); await pass(5500); await again; same(db.reads,2);
  const saved=read({since:Date.now()}); await pass(5500); await saved; same(db.reads,3,'after a save the kept answer does not count');
  await pass(20000); const running=read(); await pass(2000); const pressed=[read({since:Date.now()}),read({since:Date.now()})]; await pass(11000); await Promise.all([running,...pressed]); same([db.reads,db.most],[5,1],'saved while a reading is running: one more afterwards, for both, and never two at once');
  await pass(20000); db.fail=true; const no=[read(),read()].map(x=>x.catch(e=>e.message)); await pass(5500); same(await Promise.all(no),['stopped','stopped']); same(db.reads,6); db.fail=false; const ok=read(); await pass(5500); same(await ok,people(),'a failed reading is not kept'); same(db.reads,7);
  const other=read({},'dana'); await pass(5500); await other; same(db.asked.at(-1)[1],'dana','a manager gets the own people, not the kept list of everybody'); same(db.reads,8);
  await assert.rejects(attendanceSummary({rpc:async ()=>({data:null})},null,{env:''})); n++;
  same([pressedAt(null),pressedAt(''),pressedAt('-5'),pressedAt('x'),pressedAt('9999999')],[0,0,0,0,0]); same([pressedAt('1500',10000),pressedAt('0',10000),pressedAt('999999',1000000)],[8500,10000,880000]);
  mock.timers.reset();

  // ── the screens ──
  const React=global.React=require('react'), {renderToStaticMarkup}=require('react-dom/server'), {transform}=require('sucrase');
  const {todayET}=require('../src/lib/et-time'), day=todayET(), at=new Date('2026-12-31T15:05:00Z');
  const members=[{id:'dana',name:'Dana',since:'2026-12-15',calendar:{},judged:true,live:true,total:{days:1,owed:1,hours:28800,signed:3900,active:1300,activeOf:28800,visits:0,late:0,unmeasured:0,extra:0,extraDays:0},days:[{date:day,kind:'work',signed:3900,active:1300,visits:0,idle:2600,waited:0,first:null,move:null,out:null}]}], more={owner:true,from:day,to:day,last:day,today:day,blank:[]};
  const load=file=>{ const mod={}; new Function('require','exports',transform(fs.readFileSync('src/components/'+file+'.jsx','utf8'),{transforms:['jsx','imports'],jsxRuntime:'automatic'}).code)(name=>name==='../lib/supabase' ? {} : name.startsWith('./') ? require('../src/components/'+name.slice(2)) : name.startsWith('../lib') ? require('../src/'+name.slice(3)) : require(name),mod); return mod.default; };
  const draw=(what,props,states)=>{ const real=React.useState; let i=0; React.useState=v=>real(states[i++] ?? v); try { return renderToStaticMarkup(React.createElement(what,props)); } finally { React.useState=real; } };
  const Attendance=load('SupervisorTime'), params='report=1&from='+day+'&to='+day, screen=result=>draw(Attendance,{snapshot:[]},['today',0,result]);
  const older=screen({params,members,...more,at,behind:true}), plain=screen({params,members,...more,at});
  yes(older.includes('These numbers are from 10:05 AM ET. A newer reading did not come through. The Hub tries again by itself.') && older.includes('Dana') && older.includes('1h 5m of 8h'),'a failed refresh leaves the numbers and says since when');
  yes(!plain.includes('A newer reading')); yes(older.replace(/<p role="status"[^>]*>These numbers are from.*?<\/p>/,'')===plain,'nothing else on the page changes');
  const waits=fails=>screen({params,failed:true,fails,refused:false});
  yes(waits(1).includes('takes longer than usual') && !waits(1).includes('role="alert"'),'the first failure is no alarm'); yes(waits(3).includes('Nothing is lost. The Hub tries again every minute.')); const shut=screen({params,failed:true,fails:1,refused:true}); yes(shut.includes('can only be read by a supervisor') && !shut.includes('Dana'),'no access any more: no name and no number stays'); yes(screen(null).includes('Loading attendance'));
  const Grades=load('Grades5'), first=(error,data=null)=>draw(Grades,{},[data,error]);
  yes(first({text:'x',fails:1}).includes('The grades take longer than usual') && first({text:'x',fails:3}).includes('Nothing is lost') && first(null)===''); yes(first({text:'This page is for the team.',fails:1,refused:true}).includes('This page is for the team.'));
  yes(draw(Grades,{self:true},[null,{text:'x',fails:3}])==='','the own page stays quiet, as before');
  // no reading in these screens runs on a fixed clock any more, whatever the answer takes
  for(const f of ['SupervisorTime','Grades5','MyTasks']) yes(!/setInterval/.test(fs.readFileSync('src/components/'+f+'.jsx','utf8')),f);
  // every long reading of the days goes through the shared one. Team Activity asks for one person only
  for(const f of ['src/lib/attendance-table.js','src/lib/grade5-server.js','src/lib/work-cards-server.js','src/lib/work-grade-server.js']) { const code=fs.readFileSync(f,'utf8'); yes(!code.includes('session_supervisor_summary_30') && code.includes('attendanceSummary('),f); }
  same([LIVE,SLOW],[30000,60000]);
  console.log('PASS test-steady-read: '+n+' checks');
})().catch(e=>{ console.error('FAIL',e); process.exit(1); });
