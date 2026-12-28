const assert=require('node:assert/strict'),fs=require('node:fs'),{test}=require('node:test'),vm=require('node:vm');
const read=file=>fs.readFileSync(require('node:path').join(__dirname,'..',file),'utf8');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const event=id(10),owner=id(1),participant=id(2),creator=id(3);
const claims={sub:id(9),session_id:id(8)};

test('only verified active Hub accounts can record their own check-in',async()=>{
  const calls=[],profile={id:participant,role:'team',active:true};
  let valid=true;
  const db={
    auth:{getUser:async()=>({data:{user:{id:claims.sub}},error:!valid})},
    rpc:async(name,args)=>{
      if(name==='session_activity_profile') return {data:[profile]};
      assert.equal(name,'meeting_checkin_31');
      calls.push(args);
      return {data:args.p_event_id===event?{participants:[participant],finished:false,completed:true,grade:98}:null};
    }
  };
  const source=read('src/app/api/meeting-checkin/route.js').replace(/^import .*$/gm,'').replace(/^export /gm,'');
  const post=vm.runInNewContext(source+'\nPOST',{process:{env:{}},createClient:()=>db,Response,Buffer});
  const request=(body,token=claims)=>post(new Request('https://site.invalid/api/meeting-checkin',{
    method:'POST',body:JSON.stringify(body),headers:token?{Authorization:'Bearer test.'+Buffer.from(JSON.stringify(token)).toString('base64url')+'.sig'}:{}
  }));
  const body={eventId:event,action:'checkin',person:owner,checked_at:'2000-02-01'};
  for(const bad of [null,{...claims,sub:owner},{...claims,session_id:'bad'},{...claims,hub_role:'accountant'},{...claims,role:'hub_accountant'}])
    assert.equal((await request(body,bad)).status,401);
  valid=false;
  assert.equal((await request(body)).status,401);
  valid=true;
  assert.equal((await request({...body,eventId:'bad'})).status,400);
  assert.equal((await request({...body,action:'other'})).status,400);
  profile.active=false;
  assert.equal((await request(body)).status,403);
  profile.active=true;profile.role='accountant';
  assert.equal((await request(body)).status,403);
  assert.equal(calls.length,0);
  profile.role='team';
  const r=await request(body);
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.deepEqual(await r.json(),{participants:[participant],finished:false,completed:true});
  assert.deepEqual({...calls[0]},{p_event_id:event,p_person:participant,p_action:'checkin',p_minutes:60});
  await request({...body,action:'status'});
  assert.equal(calls[1].p_action,'status');
  for(const minutes of [0,481,-1,3.5,'90']) assert.equal((await request({...body,minutes})).status,400);
  await request({...body,minutes:45});
  assert.equal(calls[2].p_minutes,45);
  await request({...body,action:'leave'});
  assert.equal(calls[3].p_action,'leave');
  assert.equal(calls[3].p_person,participant);
  assert.equal((await request({...body,eventId:id(44)})).status,403);
});

test('participants can check in when the shared event is complete',()=>{
  const source=read('src/components/CalendarTab.jsx');
  require('sucrase').transform(source,{transforms:['jsx','imports']});
  const helpers=source.slice(source.indexOf('const eligibleMeeting ='),source.indexOf('const meetingRequest ='));
  const check=(ev,checkins={})=>vm.runInNewContext(helpers+'\nneedsCheckIn(ev)',{ev,checkins,myId:participant,todayStr:'2026-12-15',checksIn:e=>e?.event_type==='meeting'});
  const ev={id:event,event_type:'meeting',attendees:[owner,participant],completed:true,checked_in_by:owner,checked_in_at:'2026-12-15T11:00:00Z',event_date:'2026-12-15'};
  assert.ok(check(ev));
  assert.ok(!check(ev,{[event]:[participant]}));
  for(const changes of [{event_date:'2026-12-16'},{event_status:'postponed'},{status:'cancelled'},{declined_by:[participant]},{checked_in_by:participant},{attendees:[]}])
    assert.ok(!check({...ev,...changes}));
  // v55.83-ALQ: the reminder e-mails see by themselves that it is done (test-calendar-repairs.cjs, 8); nothing is taken out of their list any more
  assert.doesNotMatch(source,/cancelEventReminders/);
});

let PGlite;
try { ({PGlite}=require('@electric-sql/pglite')); } catch {}
test('database check-in is authorized and idempotent per person per occurrence',
  {skip:!PGlite && 'Install @electric-sql/pglite for local PostgreSQL tests'},async()=>{
  const db=new PGlite();
  const first=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
  const arrive=(person,record=true)=>first('select public.meeting_checkin_21($1,$2,$3)',[event,person,record]);
  try {
    await db.exec([
      'create role anon; create role authenticated; create role service_role bypassrls',
      'create table users(id uuid primary key, active boolean, role text)',
      'create table calendar_events(id uuid primary key,event_type text,event_date date,cancelled_at timestamptz,status text,event_status text,assigned_to uuid,created_by uuid,attendees uuid[],declined_by uuid[],completed boolean,checked_in_by uuid,checked_in_at timestamptz)',
      'grant select on users to service_role; grant select,update on calendar_events to service_role'
    ].join(';'));
    for (const user of [owner,participant,creator,id(4)])
      await db.query("insert into users values ($1,true,'team')",[user]);
    await db.query("insert into calendar_events(id,event_type,event_date,assigned_to,created_by,attendees,completed) values ($1,'meeting',(now() at time zone 'America/New_York')::date,$2,$3,array[$4]::uuid[],false)",[event,owner,creator,participant]);
    await db.exec(read('supabase/meeting-checkins-21.sql'));
    for(const role of ['anon','authenticated']) {
      assert.equal(await first("select has_function_privilege($1,'public.meeting_checkin_21(uuid,uuid,boolean)','execute')",[role]),false);
      assert.equal(await first("select has_table_privilege($1,'public.meeting_checkins_21','select, insert')",[role]),false);
    }
    for (const state of ["event_type='call'","event_date=event_date+1","event_status='postponed'","status='cancelled'",
      "cancelled_at=now()","declined_by=array['"+participant+"']::uuid[]","attendees=null"]) {
      await db.exec('begin; update calendar_events set '+state);
      assert.equal(await arrive(participant),null);
      await db.exec('rollback');
    }
    for (const state of ["role='accountant'","active=false"]) {
      await db.exec('begin; update users set '+state);
      assert.equal(await arrive(participant),null);
      await db.exec('rollback');
    }
    await db.exec('set role service_role');
    assert.equal(await arrive(id(4)),null);
    assert.deepEqual((await arrive(participant,false)).participants,[]);
    assert.equal((await arrive(participant)).finished,false);
    assert.equal(await first('select completed from calendar_events'),false);
    const stamp=await first('select checked_at::text from meeting_checkins_21');
    assert.equal((await arrive(owner)).finished,true);
    assert.equal((await arrive(creator)).finished,false);
    assert.equal((await arrive(participant)).participants.length,3);
    assert.equal(await first('select checked_in_by from calendar_events'),owner);
    assert.equal(await first('select count(*)::int from meeting_checkins_21'),3);
    assert.equal(await first('select checked_at::text from meeting_checkins_21 where person=$1',[participant]),stamp);
  } finally { await db.close(); }
});
