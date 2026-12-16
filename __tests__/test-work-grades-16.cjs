const assert=require('node:assert/strict'),fs=require('fs'),crypto=require('crypto');
require('sucrase/register');
const React=global.React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
const {combine,relative,workReport,grade}=require('../src/lib/work-grades');
const {periods,shift,memberTime}=require('../src/lib/supervisor-time');
const {workDays}=require('../src/lib/work-grade-server');
const {default:Panel}=require('../src/components/WorkGrades');
const today='2027-01-15',id='worker',m={id,name:'Test',since:shift(today,-10),days:[]};
const rows=[];
function step(kind,n,date=today,source='hub'){return {kind,n,date,person:id,source};}
for(let i=5;i>=0;i--) {
  const date=shift(today,-i);
  m.days.push({date,logged:28800,active:i?22500:18000,idle:i?6300:10800,timeouts:0});
  rows.push(step('bill_created',15,date),step('order_updated',5,date,'warehouse'));
}
rows.push(step('accuracy_pass',9),step('accuracy_fail',1),step('quality_pass',4),step('quality_fail',1),
  step('timely_pass',8),step('timely_fail',2),{...step('order_update',1000),person:'outside'});
const person={id,score:{points:94}};
const bases=m.days.flatMap(({date})=>['bill_created','order_updated'].map(kind=>({person:id,date,kind,base:kind==='bill_created'?15:5,peers:3,days:6})));
const run=(r=rows,a=m,complete=true,bench=bases)=>workReport(a,person,r,today,today,today,complete,bench);
const p=run();
assert.equal(require('../src/lib/work-grades').rounded(89.85),89.9);
const feed=run([...rows,step('order_updated',1,today,'warehouse'),step('work_feed_already_counted',1),step('work_feed_closed',1),step('order_fields',8,today,'warehouse')]);
assert.equal(feed.total,22);assert.equal(feed.warehouse,6);assert.equal(feed.checks.order_fields,8);
assert.equal(combine({attendance:105,productivity:85}).overall,95.8);
const batches=run([...rows,step('statement_reconciled',9),step('statement_months',69),step('bill_imported',1),step('bill_files',50)]);
assert.equal(batches.total,30);assert.equal(batches.checks.statement_months,69);assert.equal(batches.checks.bill_files,50);
assert.deepEqual({...p.scores,productivity:p.scores.productivity.toFixed(3)},{attendance:94,productivity:'87.955',efficiency:85,quality:1300/15,timely:80});
assert.equal(p.total,20);assert.equal(p.overall,88.6);assert.equal(p.coverage,100);assert.equal(grade(p.overall),'B');
assert.deepEqual(combine({attendance:94,productivity:85}),{overall:89.8,coverage:65});
assert.equal(combine({attendance:105,productivity:100,efficiency:100}).overall,100);
assert.equal(combine({attendance:0,productivity:0}).overall,0);
assert.deepEqual(combine({attendance:105}),{overall:100,coverage:35});
assert.deepEqual(combine({attendance:23}),{overall:23,coverage:35});
assert.deepEqual(combine({attendance:0}),{overall:0,coverage:35});
assert.deepEqual(combine({attendance:null,productivity:72}),{overall:72,coverage:30});
assert.deepEqual(combine({quality:60}),{overall:60,coverage:5});
assert.deepEqual(combine({quality:60,timely:0}),{overall:20,coverage:15});
assert.deepEqual(combine({attendance:null,quality:null}),{overall:null,coverage:0});
assert.equal(run([],m,false).overall,94);
assert.equal(run(rows,m,true,[]).days[0].metrics.productivity.weight,85);
assert.equal(run(rows,m,true,bases.filter(b=>b.kind==='order_updated')).days[0].metrics.productivity.peers,null);
assert.equal(run(rows,m,true,bases.filter(b=>b.kind==='bill_created')).days[0].metrics.productivity.peers,85);
const volume=require('../src/lib/work-grades').volumeScore;
assert.deepEqual(combine({attendance:23,productivity:volume(12,8)}),{overall:55.1,coverage:65});
const mixedWeights=run([step('bill_created',16),step('order_updated',2,today,'warehouse')],m,true,
  bases.map(b=>({...b,base:b.kind==='bill_created'?16:1})));
assert.equal(mixedWeights.days[0].metrics.productivity.peers,88,'typical 16 and 1 give weights 4 and 1');
assert.equal(mixedWeights.days[0].matches.bill_created.weight,0.8);
const oneOff=run([step('bill_created',16),step('order_updated',1,today,'warehouse')],m,true,
  bases.map(b=>({...b,base:b.kind==='bill_created'?16:1})));
assert.equal(oneOff.days[0].metrics.productivity.peers,85);
assert.equal(volume(4,8),42.5);assert.equal(volume(8,8),85);assert.equal(volume(12,8),92.5);assert.equal(volume(16,8),100);
assert.equal(run(rows.slice(0,12)).scores.quality,null);
assert.equal(run(rows.filter(r=>r.kind!=='quality_pass')).scores.quality,900/11);
assert.equal(run(rows,{...m,days:m.days.slice(1)}).sample.efficiency.weight,40);
assert.equal(run(rows,{...m,days:m.days.map(d=>({...d,active:null}))}).scores.efficiency,null);
assert.equal(run(rows,{...m,days:m.days.map(d=>({...d,active:3599}))}).scores.efficiency,85);
assert.equal(run(rows,{...m,days:m.days.map(d=>({...d,logged:3599,active:3599}))}).scores.efficiency,null);
assert.equal(run(rows,{...m,days:m.days.map(d=>({...d,logged:3599,active:3599}))}).days[0].metrics.productivity.weight,50);
assert.equal(run(rows.filter(r=>r.date!==today)).scores.productivity,null);
assert.equal(run(rows.filter(r=>r.date===today)).days[0].metrics.productivity.peers,85);
assert.equal(run(rows,{...m,days:m.days.map((d,i)=>i===0?{...d,date:shift(today,-61)}:d)}).sample.efficiency.parts.personal.score,null);
assert.equal(relative(1,2),42.5);assert.equal(relative(1.1,1),91);assert.equal(relative(10,1),100);
const old={...m,days:[{...m.days[0],date:shift(today,-6)},...m.days]};
const period=workReport(old,person,[...rows,step('rate_entered',20,shift(today,-6))],null,today,today,true,bases);
assert.equal(period.sample.productivity.n,7);assert.equal(period.days[0].metrics.efficiency.used,undefined);assert.equal(period.days[1].metrics.efficiency.used,true);
const unfinished=workReport(m,person,[...rows,step('rate_entered',900)],null,today,today,true,bases);
assert.equal(unfinished.sample.productivity.credits,5100);
assert.equal(unfinished.sample.productivity.parts.peers.days,5);
assert.equal(unfinished.days[0].metrics.productivity.peers,null);
assert.ok(unfinished.scores.productivity>0);
const thin=workReport(m,person,[...rows,step('rate_entered',900,shift(today,-1))],null,today,today,true,bases);
assert.equal(thin.days[1].metrics.productivity.peers,null,'a small comparable fraction must not determine an entire workday');
assert.equal(thin.sample.productivity.parts.peers.days,5);
const launchDays=m.days.map((d,i)=>({...d,date:shift('2026-12-15',i)}));
const launchRows=launchDays.flatMap(d=>[step('bill_created',15,d.date)]);
const launch=workReport({...m,days:launchDays},person,launchRows,'2026-12-20','2026-12-20','2026-12-21',true,[]);
assert.equal(launch.sample.efficiency.latest.n,5);
assert.equal(launch.sample.efficiency.parts.personal.score,85,'December 15 starts the history');
assert.equal(launch.scores.efficiency,68,'target and five prior days');
const estimate=workReport(m,person,rows,null,shift(today,-1),today,true,bases.map(b=>({...b,estimated:true})));
assert.equal(estimate.provisional,true);
const sparse=renderToStaticMarkup(React.createElement(Panel,{data:{rows:[],scope:[id],incomplete:[id],warehouse:false},report:[m],members:[person],from:today,to:today,today}));
for(const term of ['94','35% coverage','Provisional','Attendance &amp; activity only','so far']) assert.ok(sparse.includes(term),term);
for(const v of [...periods.map(p=>p[0]),{from:today,to:today}]){
 const member=memberTime(m,v,today);
 const html=renderToStaticMarkup(React.createElement(Panel,{data:{rows,scope:[id],incomplete:[],warehouse:true},report:[m],members:[member],from:member.start,to:member.days[0]?.date,today}));
 for(const title of ['Work grades','Coverage','Productivity','Accuracy','Efficiency','Quality','Timeliness','Warehouse','Combined']) assert.ok(html.includes(title),title);
}
console.log('PASS independent cases 88.6, 89.8, pending, ceilings, samples, dates, logged hours, SSR');
(async()=>{
 const env={VERCEL_ENV:'production',NEXTRADE_FEED_TOKEN:'test',NEXTRADE_FEED_URL:'https://nextradeindustries.com/api/hub-feed/shipping',NEXTRADE_FEED_ALLOW_LIVE:'yes'};
 const people=[{id,email:' A@example.org ',reports_to:'manager'},{id:'outside',email:'other@example.org'},{id:'manager',email:'mgr@example.org'}];
 const auth={id:'manager',role:'admin'};
 const db={from:name=>name==='work_difficulty_versions'?{select(){return this},order(){return this},range(){return {data:[]}}}:({select:()=>({eq:()=>({data:people})})}),rpc(name,args){
    if(name==='session_supervisor_summary_30') return {data:[]};
    assert.deepEqual(args.p_users,people.map(u=>u.id));return {order(){return this},range(a,b){return {data:[{person:'outside',day:'2026-06-15',kind:'bill_validated',n:9},{person:id,day:'2026-06-15',kind:'bill_validated',n:1}]}}};
 }};
 const hash=email=>crypto.createHash('sha256').update(email).digest('hex');
 const body={version:'16',source:'nextrade-live',ok:true,skipped:[],ambiguous:[],days:['a','other','mgr'].map(w=>({emailHash:hash(w+'@example.org'),kind:'order_status',date:'2026-06-15',n:5}))};
 const get=(b=body,env2=env)=>workDays(db,auth,env2,async(url,init)=>{
   assert.equal(url.origin,'https://nextradeindustries.com');assert.equal(init.redirect,'error');
   return {ok:true,json:()=>b};
 });
 const output=await get();assert.deepEqual(output.scope,[id]);assert.equal(output.rows.length,2);
 assert.equal(output.rows[1].n,5);assert.ok(!/email|@|manager|outside/.test(JSON.stringify(output)));
 for(const b of [{...body,skipped:['change_events']},{...body,source:'nextrade-staging'},{...body,ambiguous:[hash('a@example.org')]}]) {
    const r=await get(b);assert.equal(r.rows.length,1);assert.deepEqual(r.incomplete,[id]);
 }
 assert.equal((await get(body,{...env,NEXTRADE_FEED_URL:'https://example.org/'})).warehouse,false);
 assert.deepEqual((await workDays(db,{role:'team',id:'outside'},env)).scope,[]);
 await assert.rejects(get({...body,days:[body.days[0],body.days[0]]}));
 console.log('PASS supervisor scoping, masked IDs, source verification, failed feed suppression, duplicate rejection');
})().catch(e=>{console.error(e);process.exitCode=1});
