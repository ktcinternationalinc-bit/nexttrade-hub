// Daily output must earn credit even on the first day of a unique job.
const assert=require('node:assert/strict');
require('sucrase/register');
const {workReport,teamMeans,ratingsOn,productivityScore,productivityWeights,evidence}=require('../src/lib/work-grades');
const {shift}=require('../src/lib/supervisor-time');
const today='2027-04-01', id='direct', scope=new Set([id]), H=3600;
const date=(offset=0)=>shift(today,offset);
const clock=(offset,logged=4*H)=>({date:date(offset),logged,active:logged});
const hub=(n,offset=0,person=id,kind='bill_created')=>({person,date:date(offset),source:'hub',kind,n});
const wh=(n,offset=0,person=id)=>({person,date:date(offset),source:'warehouse',kind:'obsolete_scan_out',n});
const peer=(offset=0)=>({person:id,date:date(offset),kind:'bill_created',base:4,peers:3,days:5});
const history=[
  {version:3,effective:date(1),ratings:{bill_created:10}},
  {version:2,effective:date(),ratings:{bill_created:2,obsolete_scan_out:8}},
  {version:1,effective:date(-60),ratings:{bill_created:1,obsolete_scan_out:3}}
];
const near=(x,y)=>assert.ok(Number.isFinite(x) && Math.abs(x-y)<1e-9,x+' vs '+y);
function report(rows,{days=[],first=0,last=0,complete=true,bench=[],settings={}}={}) {
  return workReport({id,days},{score:{}},rows,date(first),date(last),today,complete,bench,settings);
}
const metric=p=>p.days[0].metrics.productivity;
assert.deepEqual(productivityWeights,{output:50,workload:35,peers:15});
assert.deepEqual(productivityScore({}),{weight:0,points:null});
assert.deepEqual(productivityScore({output:0,workload:null,peers:NaN}),{weight:50,points:0});
assert.deepEqual(productivityScore({output:80,workload:60,peers:40}),{weight:100,points:67});
near(productivityScore({output:80,workload:60}).points,6100/85);
near(productivityScore({output:80,peers:40}).points,4600/65);

const specialist=report([wh(2),hub(99,0,'outside'),hub(99,1)]);
assert.deepEqual([specialist.total,specialist.warehouse,specialist.hub,specialist.sample.productivity.credits],[2,2,0,10]);
assert.deepEqual([specialist.scores.productivity,specialist.overall,specialist.coverage],[50,50,30]);
assert.deepEqual([metric(specialist).weight,metric(specialist).workload,metric(specialist).peers],[50,null,null]);
assert.ok(specialist.provisional);
assert.equal(specialist.sample.productivity.parts.output.influence,100);
near(report([hub(1)]).scores.productivity,100/3);
near(report([wh(1)],{settings:{history}}).scores.productivity,800/18);
near(report([hub(1)],{settings:{history}}).scores.productivity,200/12);
for(const row of [wh(1),hub(1)]) {
  const partial=report([row],{complete:false,settings:{means:{[today]:300}},days:[clock(0)],bench:[peer()]});
  near(partial.scores.productivity,100/3);
  assert.equal(metric(partial).weight,50);
  assert.ok(partial.provisional);
}
const proof=[...evidence].map(k=>hub(4,0,id,k));
assert.equal(report(proof).scores.productivity,null);
assert.equal(report([...proof,wh(2)]).scores.productivity,50);
assert.equal(report([hub(4,0,id,'unknown')]).sample.productivity.credits,0);
assert.equal(report([]).overall,null);

// A team mean needs four distinct complete contributors and an in-scope person.
const rows=[hub(2),wh(1),hub(3,0,'b'),wh(2,0,'c'),hub(7,0,'d'),...proof];
const means=teamMeans(rows,[],history,scope);
assert.deepEqual(means,{[today]:12}); // (4 + 8 + 6 + 16 + 14) / 4
assert.deepEqual(teamMeans(rows,['d'],history,scope),{});
assert.deepEqual(teamMeans(rows,[],history,new Set(['unrelated'])),{});
assert.deepEqual(teamMeans([...rows.slice(0,4),hub(1,0,'d','bill_files')],[],history,scope),{});
assert.deepEqual(teamMeans([...rows,hub(100,0,'f')],['f'],history,scope),means);
const output=report(rows,{settings:{history,means}});
near(metric(output).team,85);
near(metric(output).direct,1200/22);
near(output.scores.productivity,(85+1200/22)/2);
assert.equal(output.total,3);
assert.equal(report([hub(3)],{settings:{history,means}}).days[0].metrics.productivity.team,42.5);
assert.equal(metric(report([wh(3)],{settings:{history,means}})).team,100);
assert.deepEqual(ratingsOn(history,date(-61)),{});
assert.deepEqual(ratingsOn(history,date(-1)),history[2].ratings);
assert.deepEqual(ratingsOn(history,today),history[1].ratings);

// Previous days have 1,2,3,4,10 bills. With today's price 2 the median is 6.
// Keep their old price 1 when reporting the days on which they were completed.
const prior=[-60,-5,-4,-3,-2];
const work=[...prior.map((offset,i)=>hub([1,2,3,4,10][i],offset)),hub(80,-61),hub(90,-8),hub(3)];
const days=[clock(-61),clock(-8,5*H+1),clock(-7),...prior.map(t=>clock(t)),clock(0)];
const common={days,settings:{history}};
const all=report(work,{...common,bench:[peer()]});
assert.deepEqual([metric(all).prior,metric(all).usual,metric(all).workload,metric(all).peers],[5,6,85,63.75]);
near(all.scores.productivity,0.5*37.5+0.35*85+0.15*63.75);
assert.equal(metric(all).weight,100);
assert.equal(report(work,{...common,first:-2,last:-2}).sample.productivity.credits,10);
const unpaired=report(work,common);
near(unpaired.scores.productivity,(50*37.5+35*85)/85);
assert.equal(metric(unpaired).weight,85);
const short=report(work.filter(r=>r.date!==date(-2)),common);
assert.deepEqual([metric(short).prior,metric(short).usual,metric(short).weight],[4,null,50]);
assert.equal(short.scores.productivity,37.5);
const estimated=report(work,{...common,days:days.map(d=>d.date===date(-2)?{...d,active:null}:d)});
assert.ok(metric(estimated).estimated);
const brief=report(work,{...common,days:[...days.slice(0,-1),clock(0,H-1)],bench:[peer()]});
assert.equal(metric(brief).weight,50);

// Peer eligibility is local to one day. Unmatched work elsewhere must earn
// output credit and cannot disqualify a valid comparison on a different day.
const two=report([hub(2,-1),wh(2,-1),hub(1),wh(9)],{
  first:-1,days:[clock(0),clock(-1)],bench:[peer(-1),peer()]
});
const priorDay=(50*(2000/30)+15*42.5)/65;
assert.equal(two.days[1].metrics.productivity.peers,42.5);
assert.equal(metric(two).peers,null);
assert.equal(two.sample.productivity.n,2);
assert.equal(two.sample.productivity.parts.peers.days,1);
near(two.scores.productivity,(priorDay+5000/60)/2);
near(two.sample.productivity.parts.output.influence+two.sample.productivity.parts.peers.influence,100);
assert.equal(two.sample.productivity.credits,70);
console.log('PASS specialist credit, Hub and Warehouse, scope, daily means, difficulty versions, baseline repricing, peer eligibility and 50/35/15 weights');
