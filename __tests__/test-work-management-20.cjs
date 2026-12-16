const assert=require('node:assert/strict');
require('sucrase/register');
const {addManagement}=require('../src/lib/work-management');
const {workReport}=require('../src/lib/work-grades');

const manager=(overall=90,coverage=100)=>({id:'lead',overall,coverage,complete:true,provisional:false,
  scores:{attendance:100,productivity:100,timely:100}});
const member=(id,attendance,productivity,timely,extra={})=>Object.freeze({
  id,complete:true,provisional:false,overall:100,scores:Object.freeze({attendance,productivity,timely}),...extra
});
const config={id:'lead',team:['a','b','a','lead']};
const a=member('a',80,70,100,{sample:{timely:{n:50}}});
const b=member('b',60,90,20,{sample:{timely:{n:5}},management:{score:99}});
const excluded=member('excluded',0,0,0);
const lead=manager();
const rows=[a,lead,b,excluded,a];
const untouched=JSON.stringify(rows);
for(const invalid of [undefined,null,{}, {id:'missing',team:['a']},{id:'lead',team:null}]) {
  addManagement(rows,invalid);
  assert.equal(JSON.stringify(rows),untouched);
}
const originals=lead.scores;
assert.equal(addManagement(rows,config),rows);
assert.equal(lead.scores,originals);
assert.deepEqual(lead.management,{
  score:71,personal:90,adjustment:-3.8,teamCount:2,contributors:2,coverage:100,provisional:false,
  parts:{attendance:{score:70,count:2,weight:40},productivity:{score:80,count:2,weight:35},
    timely:{score:60,count:2,weight:25}}
});
assert.equal(lead.overall,86.2);
assert.equal(lead.provisional,false);
assert.equal(lead.coverage,100);
const once=JSON.stringify(rows);
addManagement(rows,config);
assert.equal(JSON.stringify(rows),once,'repeated application does not blend the manager twice');

// Partial evidence. Missing grades are excluded separately from each average.
// Each person counts once regardless of number of tasks, late events or logins.
const partial=manager(40,35);
addManagement([partial,member('a',0,60,null),member('b',null,100,NaN)],config);
const p=partial.management;
assert.equal(p.coverage,75);
assert.equal(p.contributors,2);
assert.deepEqual(p.parts.attendance,{score:0,count:1,weight:40});
assert.deepEqual(p.parts.productivity,{score:80,count:2,weight:35});
assert.deepEqual(p.parts.timely,{score:null,count:0,weight:25});
assert.equal(p.score,37.3);
assert.equal(partial.overall,39.5);
assert.equal(p.adjustment,-0.5);
assert.equal(partial.coverage,35);
assert.ok(partial.provisional && p.provisional);

for(const other of [null,member('b',null,null,undefined),member('b',80,80,80,{complete:false}),
    member('b',80,80,80,{provisional:true}),member('b',80,null,80)]) {
  const row=manager(0);
  addManagement(other ? [row,a,other] : [row,a],config);
  assert.equal(row.management.teamCount,2);
  assert.equal(row.management.coverage,100);
  assert.ok(row.management.provisional && row.provisional);
  assert.ok(row.overall>0 && row.overall<=20,'a measured zero personal score still has weight');
}
const alone=manager(70);
addManagement([alone,member('a',null,null,0)],{id:'lead',team:['a']});
assert.equal(alone.management.contributors,1);
assert.equal(alone.management.score,0);
assert.equal(alone.overall,56);
assert.ok(alone.provisional && alone.management.provisional);
const missing=manager(87.4);
addManagement([missing,member('a',NaN,Infinity,null)],config);
assert.equal(missing.overall,87.4);
assert.equal(missing.management.score,null);
assert.equal(missing.management.contributors,0);
assert.equal(missing.management.coverage,0);
assert.equal(missing.management.adjustment,null);
assert.equal(missing.provisional,false,'no team evidence leaves personal grade unchanged');
const solo=manager();
addManagement([solo],{id:'lead',team:['lead']});
assert.equal(solo.management.teamCount,0);
assert.equal(solo.overall,90);

const teamOnly=manager(null,0);
addManagement([a,b,teamOnly],config);
assert.equal(teamOnly.overall,71);
assert.equal(teamOnly.management.adjustment,null);
assert.equal(teamOnly.coverage,0);
assert.ok(teamOnly.provisional);
const bonus=manager(100);
addManagement([bonus,member('a',105,100,100),member('b',0,100,100)],config);
assert.equal(bonus.management.parts.attendance.score,50);
assert.equal(bonus.overall,96);
const decimals=manager(80);
addManagement([decimals,member('a',85.04,80.04,80.14),member('b',85.04,80.04,80.14)],config);
assert.equal(decimals.management.score,82.1,'retain decimals until after weighting');
assert.equal(decimals.overall,80.4);

// Exercise actual workReport inputs with a specialist and a verified deadline.
const day='2027-01-12';
function report(id,points,kind,n) {
  return workReport({id,days:[]},{score:{points}},[{date:day,source:'hub',person:id,kind,n}],
    day,day,'2027-01-13');
}
const real=report('lead',80,'ticket_created',2);
const before=real.overall, coverage=real.coverage;
addManagement([real,report('a',null,'bill_created',2),report('b',80,'timely_fail',1)],config);
assert.equal(real.management.personal,before);
assert.equal(real.coverage,coverage);
assert.equal(real.management.score,49.5);
assert.equal(real.management.contributors,2);
assert.ok(real.provisional);
console.log('PASS management blend, equal member means, zero vs missing, scope, overtime, provisional coverage and real work reports');
