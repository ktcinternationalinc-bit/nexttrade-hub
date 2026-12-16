const assert=require('node:assert/strict');
require('sucrase/register');
const {loadSessionTimes,addSessionTimes}=require('../src/lib/attendance-times');
const d='2026-12-16',next='2026-12-17',old='2026-12-12';
const login=(start,end,extra={})=>({user_id:'a',login_at:start,logout_at:end,...extra});
const hub=login(d+'T13:02:00Z',d+'T21:00:00Z');
const wh=login(d+'T15:00:00Z',d+'T22:30:00Z',{logout_reason:'auto_timeout'});
const open=login(d+'T14:00:00Z',null);
const both=[wh,hub,login(d+'T12:00:00Z',null,{user_id:'outside'})];
const make=()=>[{id:'a',days:[{date:d,idle:10},{date:next,idle:0},{date:old,idle:null}]}];
function summarize(rows,today=d) {
  const team=make();
  addSessionTimes(team,rows,d,next,false,new Date(today+"T23:00:00Z"));
  return team[0].days.map(day=>day.times);
}
assert.deepEqual(summarize(both)[0],{first:Date.parse(hub.login_at),final:Date.parse(wh.logout_at),automatic:true,today:true,asOfMinute:1080});
assert.deepEqual(summarize([open,...both])[0],{first:Date.parse(hub.login_at),open:true,today:true,asOfMinute:1080});
const night=login(next+'T03:50:00Z',next+'T06:30:00Z');
const [before,after]=summarize([night,hub],next);
assert.deepEqual(before,{first:Date.parse(hub.login_at),continues:true});
assert.deepEqual(after,{overnight:true,final:Date.parse(night.logout_at),automatic:false,today:true,asOfMinute:1080});
const oldSession=login(old+'T14:00:00Z',null,{date:old});
const legacy=make();
addSessionTimes(legacy,[oldSession,{...oldSession,login_at:old+'T12:00:00Z',logout_reason:'presence_duplicate'}],old,d,true,new Date(next+"T17:00:00Z"));
assert.deepEqual(legacy[0].days[2].times,{first:Date.parse(oldSession.login_at),unknown:true});
assert.equal(legacy[0].days[0].times,undefined);
(async()=>{
  const db={
    rpc(name,args){
      assert.equal(name,'session_activity_log');
      assert.equal(args.p_reporter,'boss');
      assert.equal(args.p_from,'2026-12-15');
      return {select(){return this},range(){return {data:both}}};
    },
    from(name){
      assert.equal(name,'user_sessions');
      return {select(){return this},in(col,ids){assert.equal(col,'user_id');assert.deepEqual(ids,['a']);return this},
        gte(){return this},lte(){return this},order(){return this},range(){return {data:[oldSession]}}};
    }
  };
  const team=make();
  assert.equal(await loadSessionTimes(db,team,'boss',old,d),true);
  assert.deepEqual(team[0].days.map(row=>row.times?.first),[Date.parse(hub.login_at),undefined,Date.parse(oldSession.login_at)]);
  assert.equal(await loadSessionTimes({...db,rpc(){throw Error('offline')}},make(),'boss',old,d),false);
  console.log('PASS first and final session times, overlapping sources, open, overnight, older records and supervisor scope');
})().catch(e=>{console.error(e);process.exitCode=1});
