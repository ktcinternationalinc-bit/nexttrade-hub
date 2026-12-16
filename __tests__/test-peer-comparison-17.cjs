const assert = require('node:assert/strict');
require('sucrase/register');
const {peerBenchmarks} = require('../src/lib/work-grades');
const {shift} = require('../src/lib/supervisor-time');

// The 60-day window crosses the US spring daylight-saving change.
const date = '2027-04-01';
const H = 3600;
const kind = 'bill_created';
const target = {person:'a', date, kind, base:14, peers:3, days:5};
const baseline = [
  ['a', 0, 4*H, 32],
  ['b', -60, 3*H, 4], ['b', -1, 5*H, 8],
  ['c', -5, 4*H, 20], ['c', -3, 4*H, 22], ['d', -2, 4*H, 14],
];
function run(inputs, incomplete=[], allowed=['a']) {
  const users = new Map(), rows = [];
  for (const [person,offset,logged,n,task=kind,additional={}] of inputs) {
    const day = shift(date,offset);
    if (!users.has(person)) users.set(person,{id:person,days:[]});
    users.get(person).days.push({date:day,logged,active:logged});
    for (const [key,count] of Object.entries({[task]:n,...additional})) {
      rows.push({person,date:day,kind:key,n:count,source:key==='scan_in'?'warehouse':'hub'});
    }
  }
  return peerBenchmarks([...users.values()],rows,incomplete,new Set(allowed));
}
function change(index, values) {
  return baseline.map((row,i)=>i===index ? Object.assign([...row],values) : row);
}

// Median of (median(4,8), median(20,22), 14) = 14.
assert.deepEqual(run(baseline),[target]);
assert.deepEqual(run([...baseline].reverse()),[target]);
assert.deepEqual(run(baseline,[],[]),[],'no unauthorized results');
assert.deepEqual(run(baseline,['a']),[],'incomplete subject');
assert.deepEqual(run(baseline,['b']),[],'incomplete peer');
assert.deepEqual(run(baseline.slice(0,-1)),[],'four peer-days');
assert.deepEqual(run(baseline.map(([id,...rest])=>[id==='c'||id==='d'?'b':id,...rest])),[],'five days from one peer');
assert.deepEqual(run(change(5,{0:'c'})),[],'two peers are insufficient even with five days');
assert.deepEqual(run([...baseline,['e',-8,4*H,10]]),[{...target,base:12,peers:4,days:6}]);
assert.deepEqual(run([...baseline,['e',-8,4*H,999]],['e']),[target]);
assert.deepEqual(run([...baseline,['b',-8,4*H,5],['b',-6,4*H,6],['b',-7,4*H,6]]),[{...target,days:8}],'many days from one person cannot dominate');

for (const [offset,logged] of [[-61,4*H],[0,4*H],[1,4*H],[-2,3*H-1],[-2,5*H+1]]) {
  assert.deepEqual(run(change(1,{1:offset,2:logged})),[],'reject outside date or duration bounds');
}
assert.deepEqual(run(baseline.map(row=>Object.assign([...row],{2:H}))),[target]);
for (const i of [0,1]) {
  const short=baseline.map((row,j)=>Object.assign([...row],{2:i===j?H-1:H}));
  assert.deepEqual(run(short),[],'one hour required for subject and peers');
}
assert.deepEqual(run(change(1,{4:'bill_validated'})),[],'wrong activity');
assert.deepEqual(run(change(1,{5:{ticket_closed:4}})),[target],'one more activity type is comparable');
for (const i of [0,1]) {
  assert.deepEqual(run(change(i,{5:{ticket_closed:1,approval:1}})),[],'two extra activity types are dissimilar');
}
const evidence={order_fields:45,obsolete_order_fields:6,work_feed_already_counted:2,
  accuracy_pass:11,quality_fail:1,timely_pass:5,bill_files:40,statement_months:69};
assert.deepEqual(run(change(1,{5:evidence})),[target],'evidence must not increase task variety');
assert.deepEqual(run(baseline.map(row=>[...row,kind,evidence])),[target],'no evidence benchmarks');
assert.deepEqual(run(baseline.map(row=>[...row,'scan_in'])),[{...target,kind:'scan_in'}]);
function reference(testDate,estimated=false){
  const days=baseline.map(([id,offset,logged,n])=>({id,date:shift(testDate,offset),logged,n}));
  const people=[...new Set(days.map(d=>d.id))].map(id=>({id,days:days.filter(d=>d.id===id)
    .map(d=>({...d,active:estimated && id==='c'?null:d.logged}))}));
  return peerBenchmarks(people,days.map(d=>({...d,person:d.id,kind})),[],new Set(['a']));
}
assert.deepEqual(reference('2026-12-16'),[],'rollout cannot act as a full reference day');
assert.deepEqual(reference(date,true),[{...target,estimated:true}],'estimated hours are flagged');
const self=run([...baseline,['a',-1,4*H,900]]);
assert.deepEqual(self.filter(r=>r.date===date),[target],'exclude prior personal work');
assert.ok(self.every(r=>r.person==='a'));
console.log('PASS peer benchmark medians, eligibility, boundaries, evidence, scope and Warehouse work');
