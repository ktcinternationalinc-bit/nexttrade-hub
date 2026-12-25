const assert=require('node:assert/strict');
require('sucrase/register');
const {memberTime,shift,periodRange}=require('../src/lib/supervisor-time');
const mon='2027-03-08',at=i=>shift(mon,i),week={from:mon,to:at(6)},initial=at(-7);
const coverage=new Set(Array.from({length:65},(_,i)=>at(i-28)));
const day=(offset,h=8,idle=0)=>({date:at(offset),logged:h*3600,active:(h-idle)*3600,idle:idle*3600,timeouts:0});
function score(days,period=week,today=at(7),covers=coverage,options={}) {
  return memberTime({id:'anon',weeklyTarget:2,since:initial,days:[day(-7),...days],...options},period,today,covers);
}
const full=score([day(0,3),day(3,8,2),day(6,8),day(4,8)]);
assert.deepEqual(full.days.filter(d=>d.flexSelected).map(d=>d.date),[at(6),at(4)]);
assert.deepEqual([full.attended,full.expected,full.logins,full.sundays,full.score.count,full.score.points],[2,2,4,1,2,100]);
assert.deepEqual([full.logged,full.idle,full.active,full.target,full.credited],[27,2,25,16,16].map(n=>3600*n));
// Eight hours logged, six active. Two hours idle already reduced activity by 15. No second deduction.
const extra=full.days.find(d=>d.date===at(3)).score;
assert.deepEqual([extra.signIn,extra.punctuality,extra.login,extra.activity,extra.deduction],[10,10,20,45,0]);
assert.equal(extra.points,85);
const one=score([day(6)]);
assert.deepEqual([one.attendancePct,one.targetPct,one.score.points,one.score.missed,one.days[0].flexMissed],[50,50,50,1,1]);
assert.equal(one.days[0].score.points,100,'weekly shortfall leaves the actual Sunday intact');
const never=memberTime({id:'u',since:at(-15),weeklyTarget:2,weeklySince:at(-10),days:[]},week,at(7),coverage);
assert.equal(never.score.points,0,'no login under a confirmed schedule still counts as a missed week');
const none=score([]);
assert.deepEqual([none.attended,none.expected,none.score.points,none.score.missed],[0,2,0,2]);
for(const i of [0,2,6]) {
  const open=score([day(0)],{from:mon,to:at(i)},at(i));
  assert.deepEqual([open.score.points,open.score.missed,open.score.provisional],[100,0,true]);
  assert.equal(open.weekProgress.present,1);
  assert.equal(open.weekProgress.closed,false);
}
assert.equal(score([],week,at(6)).score.points,undefined);
assert.equal(score([],week,at(7),new Set([at(2)])).score.points,undefined);
assert.equal(score([],week,at(7),coverage,{days:[]}).score.points,undefined);
assert.equal(score([],week,at(7),coverage,{days:[day(5)],since:at(5)}).score.missed,0);
const unmeasured=score([{...day(3),active:null,idle:null}]);
assert.deepEqual([unmeasured.score.missed,unmeasured.score.points,unmeasured.logged],[0,undefined,28800]);
const launch=score([],{from:'2026-12-14',to:'2026-12-20'},'2026-12-21',new Set(['2026-12-15','2026-12-16']),{since:'2026-12-01',days:[{...day(0),date:'2026-12-14'},{...day(0),date:'2026-12-15'}]});
assert.equal(launch.score.missed,0);
assert.equal(launch.score.count,1);
const cropped=score([day(0),day(1)],{from:at(2),to:at(6)});
assert.equal(cropped.score.missed,0);
assert.equal(cropped.logins,0);
assert.equal(cropped.weekProgress.present,2);
assert.equal(score([day(0)],{from:at(1),to:at(5)}).score.missed,0);
for(const key of ['7','14','30']) {
  const today=at(9);
  const [from,to]=periodRange(key,today);
  const cutoff=at(-42);
  const live=score([],key,today,coverage,{since:cutoff,days:[day(-42)]});
  const sundays=live.days.filter(d=>d.sunday);
  assert.equal(live.score.missed,2*sundays.length);
  assert.ok(live.days.every(d=>d.sunday || !d.flexMissed));
  const past=sundays.flatMap(d=>[0,1].map(i=>({...day(0),date:shift(d.date,i-6)})));
  const worked=score([],key,today,coverage,{since:cutoff,days:[day(-42),...past]});
  assert.equal(worked.score.missed,0,'attendance preceding a partial window counts');
  assert.equal(worked.logins,past.filter(d=>d.date>=from && d.date<=to).length);
}
const ordinary=score([day(6)],week,at(7),coverage,{weeklyTarget:undefined,name:'Amad'});
assert.deepEqual([ordinary.expected,ordinary.attended,ordinary.score.missed,ordinary.score.points],[6,0,6,0]);
console.log('PASS flexible two-day target, top days, Sunday, reporting boundaries, absences, prior records and standard schedule');
