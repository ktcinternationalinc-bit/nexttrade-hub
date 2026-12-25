const assert=require('node:assert/strict');
require('sucrase/register');
const {dailyScore,memberTime,periodScore}=require('../src/lib/supervisor-time');
const {workReport,weights}=require('../src/lib/work-grades');
const {addSessionTimes}=require('../src/lib/attendance-times');
const date='2026-12-16', tomorrow='2026-12-17';
const measured={date,logged:28800,active:28800,idle:0};
const times=(start,end,extra={})=>({first:Date.parse(date+'T'+start+'Z'),final:Date.parse(date+'T'+end+'Z'),...extra});
const score=(t,day=date)=>dailyScore({...measured,date:day,times:t});
const onTime=times('14:00:00','22:00:00');
const late=times('14:30:00','22:00:00');
const early=times('13:30:00','21:30:00');
assert.equal(score(onTime).points,100);
const full=score(onTime);
assert.deepEqual([full.signIn,full.punctuality,full.login,full.activity],[10,10,20,60]);
// Idle time counts once: 7.5 active points an hour are not earned, and nothing more is taken off.
for(const [minutes,points] of [[0,100],[12,98.5],[30,96.25],[60,92.5],[480,40]]) {
  const idle=minutes*60;
  const result=dailyScore({...measured,times:onTime,idle,active:28800-idle});
  assert.equal(result.deduction,0);
  assert.equal(result.points,points);
}
const half=dailyScore({...measured,logged:14400,active:14400,times:{...onTime,open:true,today:true,asOfMinute:780}});
assert.deepEqual([half.signIn,half.punctuality,half.login,half.activity,half.points],[10,5,10,30,55]);
assert.equal(score(onTime,'2026-12-14').login,25);
assert.equal(score(undefined).punctuality,10);
assert.equal(score(times('14:00:01','22:00:00')).points,99);
assert.equal(score(times('14:00:00','21:59:59')).points,99);
assert.equal(score(times('14:30:00','21:30:00')).checks.earned,7);
assert.equal(score(times('16:00:00','20:00:00')).checks.earned,5);
assert.equal(score(times('16:00:00','20:00:00')).checks.capped,true);
assert.equal(score(late).points,98.5);
assert.equal(score(early).points,99);
assert.equal(score(times('13:30:00','22:30:00')).points,101);
assert.equal(score(times('14:30:00','21:30:00')).points,97);
assert.equal(score(times('12:00:00','23:45:00')).points,102);
assert.equal(score(times('16:00:00','19:00:00')).points,95);
assert.equal(score(times('13:59:00','22:00:00')).points,100.02);
assert.equal(score(times('14:00:00','21:59:00')).points,98.98);
for(let i=-100;i<=100;i++){
  const t={first:onTime.first-i*60000,final:onTime.final+i*60000};
  const s=score(t);
  assert.equal(s.checks.start,i<0?-1+i/60:Math.min(1,i/60));
  assert.equal(s.checks.end,s.checks.start);
  assert.ok(Math.abs(s.raw-Math.max(95,100+2*s.checks.start))<1e-9);
}
assert.equal(score(late,'2026-12-15').points,98.5);
assert.equal(score(undefined).checks.missing,true);
assert.equal(score(undefined).points,100);
assert.equal(score({...early,today:true,asOfMinute:1019}).checks.end,null);
assert.equal(score({...early,today:true,asOfMinute:1020}).checks.end,-1.5);
const open={first:onTime.first,open:true,today:true};
assert.equal(score({...open,asOfMinute:1020}).checks.end,0);
assert.equal(score({...open,asOfMinute:1050}).checks.end,0.5);
assert.equal(score({...open,asOfMinute:1140}).checks.end,1);
assert.equal(score({first:onTime.first,continues:true}).points,101);
assert.equal(score({overnight:true,final:onTime.final}).points,101);
const summer='2027-07-01';
assert.equal(score({first:Date.parse(summer+'T12:45:00Z'),final:Date.parse(summer+'T21:30:00Z')},summer).points,100.75);
assert.equal(score({first:Date.parse(summer+'T13:15:00Z'),final:Date.parse(summer+'T20:30:00Z')},summer).points,97.25);
assert.equal(dailyScore({...measured,logged:36000,active:36000,overtime_active:7200,times:times('13:00:00','23:00:00')}).points,105);
const member={id:'a',since:date,days:[{...measured}]};
const session=(start,end)=>({user_id:'a',login_at:date+'T'+start+'Z',logout_at:date+'T'+end+'Z'});
addSessionTimes([member],[session('18:30','22:15'),session('13:30','17:30')],date,date,false,new Date(tomorrow+'T17:00:00Z'));
assert.equal(memberTime(member,'yesterday',tomorrow).score.punctuality,10.75);
member.days[0].times=late;
for(const weeklyTarget of [2,6]){
  const s=memberTime({...member,weeklyTarget},'yesterday',tomorrow).score;
  assert.equal(s.points,98.5);
  assert.equal(s.signIn,10);
  assert.equal(s.punctuality,8.5);
}
const report=(n,complete=true)=>workReport(member,{score:{points:100}},
  [['accuracy_pass',n],['quality_fail',2]].map(([kind,n])=>({kind,n,date,person:'a',source:'hub'})),date,date,tomorrow,complete);
assert.deepEqual(weights,{attendance:35,productivity:30,quality:5,timely:10});
assert.equal(report(2).scores.quality,null);
assert.equal(report(3).scores.quality,60);
assert.equal(report(3,false).scores.quality,null);
assert.equal(report(3).total,0);
assert.deepEqual(report(3).sample.quality,{pass:3,n:5});
console.log('PASS Eastern schedule cutoffs, overnight, split sessions, flexible days and pooled checks');
