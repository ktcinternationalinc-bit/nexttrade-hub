// Offline PostgreSQL and actual shared reader. No network, credentials, or company records.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
require('sucrase/register');
const { teamAttendance } = require('../src/lib/team-attendance');
const { workdays, timeline } = require('../src/lib/team-activity-server');
const { personLines } = require('../src/lib/ask-activity');

const id = n => '20000000-0000-4000-8000-' + String(n).padStart(12,'0');
const manager = {id:id(1),name:'Manager',role:'team',active:true};
const staff = {id:id(2),name:'Employee',role:'team',active:true,reports_to:manager.id};
const other = {id:id(3),name:'Outside',role:'team',active:true};
const boss = {id:id(4),name:'Owner',role:'super_admin',active:true};
const users = [manager,staff,other,boss];
const now = '2026-12-24T23:00:00Z';
const range = {from:'2026-12-19',to:'2026-12-20'};
async function run() {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role;
    create table users(id uuid primary key,name text,role text,email text,active boolean,reports_to uuid,created_at timestamptz default now());
    create table user_sessions(id serial,user_id uuid,date date,login_at timestamptz,last_active timestamptz,last_seen timestamptz,logout_at timestamptz,logout_reason text);
    insert into users(id,name,role,active,reports_to) values ('${staff.id}','Employee','team',true,'${manager.id}');`);
    for(const name of ['session-activity','session-supervisor-summary','attendance-calendar-30']) {
      await pg.exec(fs.readFileSync('supabase/'+name+'.sql','utf8'));
    }
    // Freeze the test fixture's instant to keep the examples deterministic
    // when a development machine has a date earlier than the example.
    const stamp = new Date().getUTCFullYear();
    const delta = Math.min(0,stamp-2027);
    const day = s=>s.replaceAll('2026-',(2026+delta)+'-');
    const old = day('2026-12-19'), date=day('2026-12-20');
    await pg.exec(`insert into user_sessions(user_id,date,login_at,last_seen) values
      ('${staff.id}','${old}','${old} 14:00Z','${old} 15:00Z'),
      ('${staff.id}','${date}','${date} 13:00Z','${date} 13:02Z');
    insert into session_activity_sessions(source,id,user_id,started_at,last_activity_at,ended_at,logout_reason) values
      ('hub','${id(10)}','${staff.id}','${date} 13:00Z','${date} 13:52Z','${date} 13:57Z','manual'),
      ('warehouse','${id(11)}','${staff.id}','${date} 13:20Z','${date} 13:20Z',null,null),
      ('hub','${id(12)}','${staff.id}','${date} 13:52Z','${date} 13:52Z','${date} 14:06Z','manual'),
      ('warehouse','${id(13)}','${staff.id}','${date} 15:00Z','${date} 15:00Z',null,null);
    insert into session_activity_windows(source,session_id,started_at,last_activity_at) values
      ('hub','${id(10)}','${date} 13:00Z','${date} 13:00Z'),
      ('hub','${id(10)}','${date} 13:52Z','${date} 13:52Z'),
      ('warehouse','${id(11)}','${date} 13:20Z','${date} 13:20Z'),
      ('hub','${id(12)}','${date} 13:52Z','${date} 13:52Z'),
      ('warehouse','${id(13)}','${date} 15:00Z','${date} 15:00Z');`);
    const query = async sql => (await pg.query(sql)).rows;
    const oldRecords = await query('select * from user_sessions');
    const logs=await query(`select * from session_activity_log('${old}','${date}','${manager.id}')`);
    for(const r of [...oldRecords,...logs]) {
      for(const c of ['date','login_at','logout_at','last_seen']) if(r[c] instanceof Date) r[c]=r[c].toISOString().slice(0,c==='date'?10:24);
    }
    const before=workdays(oldRecords);
    assert.equal(before[0].minutes,2);
    const members=await query(`select id,days from session_supervisor_summary_30('${manager.id}')`);
    const calls=[];
    function read(name,args) {
      calls.push([name,args]);
      const data=({user_sessions:oldRecords,session_supervisor_summary_30:members,session_activity_log:logs})[name];
      assert.ok(data,name);
      let result = data;
      return { select(){return this}, eq(k,v){assert.equal(v,staff.id);result=result.filter(r=>r[k]===v);return this;},
        gte(){return this;},lte(){return this;},order(){return this;},range(a,b){return {data:result.slice(a,b+1)};},
        then(ok){ok({data:result});} };
    }
    const db={rpc:read,from:read};
    const load=(who,r)=>teamAttendance(db,users,who,staff.id,r,day(now));
    for(const denied of [other,staff]) await assert.rejects(load(denied,range),/restricted/);
    assert.equal(calls.length,0);
    const [current,legacy]=await load(manager,{from:old,to:date});
    assert.equal(calls[0][1].p_reporter,manager.id);
    assert.equal(calls[1][1].p_reporter,manager.id);
    // 66 continuous minutes plus 45 minutes. Warehouse time covers the second five-minute interval.
    // Idle is 15 + 27 + 9 + 40. The 14:05 Warehouse expiry overlaps the Hub until 14:06.
    assert.equal(current.logged_seconds,111*60);
    assert.equal(current.active_seconds,20*60);
    assert.equal(current.idle_seconds,(15+27+9+40)*60);
    assert.equal(current.last_out, date+'T15:45:00.000Z');
    assert.equal(current.last_out_kind,'timed_out');
    assert.equal(current.sessions.length,4);
    assert.equal(current.idle_logouts,1);
    assert.equal(legacy.logged_seconds,3600);
    assert.equal(legacy.idle_seconds,null);
    assert.equal(legacy.last_out,null);
    const context=personLines(staff,[current,legacy],[],[date,old],[]).join(' ');
    assert.match(context,/1 h 51 min signed in across Hub and Warehouse, active 0 h 20 min, idle 1 h 31 min, idle logouts 1/);
    assert.match(context,/active and idle time unmeasured/);
    assert.match(personLines(staff,[],[],[date],['attendance']).join(' '),/attendance unavailable/);
    calls.length=0;
    const single=await load(boss,{from:date,to:date});
    assert.equal(single.length,1);
    assert.equal(calls[0][1].p_reporter,staff.id);
    assert.equal(calls[1][1].p_reporter,staff.id);
    assert.equal(calls.length,2);
    assert.equal(timeline(single,[{source:'Hub',at:date+'T15:01Z'}],[{source:'NT warehouse',at:date+'T15:02Z'}]).length,10);
    // A device can time out before another ends. An open session hides a prior exit.
    logs[0].logout_at=null;logs[0].logout_reason=null;
    const [continuing]=await load(boss,{from:date,to:date});
    assert.equal(continuing.last_out,null);assert.equal(continuing.last_out_kind,'continues');
    const [open]=await teamAttendance(db,users,boss,staff.id,{from:date,to:date},date+'T16:00:00Z');
    assert.equal(open.last_out,null);assert.equal(open.last_out_kind,'open');
    console.log('PASS shared reader, SQL, 5/45, combined login and idle, selected days, roles, incomplete history, source events.');
  } finally { await pg.close(); }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
