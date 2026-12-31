// An attendance database in memory with invented people and invented sign-ins, for the tests about speed.
// The tables and readings have the same shape as in the Hub. Nothing here comes from a real person.
const fs=require('node:fs'), path=require('node:path');
const root=path.join(__dirname,'..','..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r/g,'');
const id=(kind,n)=>'0000000'+kind+'-0000-4000-8000-'+String(n).padStart(12,'0');
const PEOPLE=['Dana','Sam','Lee','Kim'].map((name,i)=>({name,id:id(1,i+1)}));

const TABLES=`create role anon; create role authenticated; create role service_role bypassrls;
  create schema hub_private; grant usage on schema hub_private to service_role;
  create table users(id uuid primary key,name text,role text,email text,active boolean,reports_to uuid,created_at timestamptz);
  create table user_sessions(id uuid primary key,user_id uuid not null,date date not null,login_at timestamptz not null,logout_at timestamptz,last_seen timestamptz,created_at timestamptz,logout_reason text,last_active timestamptz);
  create table session_activity_sessions(source text not null,id uuid not null,user_id uuid not null,started_at timestamptz not null,last_activity_at timestamptz not null,ended_at timestamptz,logout_reason text,primary key(source,id));
  create index session_activity_sessions_user_start on session_activity_sessions(user_id,started_at desc);
  create table session_activity_windows(source text not null,session_id uuid not null,started_at timestamptz not null,last_activity_at timestamptz not null,idle_after interval not null,primary key(source,session_id,started_at));
  create table hub_private.hub_input_windows(user_id uuid not null,presence_id uuid not null,session_id uuid not null,started_at timestamptz not null,last_activity_at timestamptz not null,primary key(user_id,presence_id,started_at));
  create table calendar_events(id uuid primary key,event_type text,event_date date,status text,event_status text,cancelled_at timestamptz,declined_by uuid[]);
  create table meeting_checkins_21(event_id uuid not null,person uuid not null,checked_at timestamptz not null,primary key(event_id,person));
  create table hub_private.meeting_duration_31(event_id uuid not null,person uuid not null,minutes integer not null,left_at timestamptz,primary key(event_id,person));`;
const VIEWS=`create view hub_private.attendance_sessions with (security_invoker=true) as
  with fallback as (
    select user_id,presence_id,session_id,min(started_at) started_at,max(last_activity_at) last_activity_at from hub_private.hub_input_windows group by user_id,presence_id,session_id
  ), bounded as (
    select f.user_id,f.presence_id,f.session_id,f.started_at,f.last_activity_at,
      least(case when l.logout_reason = any(array['manual','auto_timeout','presence_duplicate']) and l.logout_at>=f.last_activity_at then l.logout_at end,
        (select min(a.ended_at) from public.session_activity_sessions a where a.user_id=f.user_id and a.source='hub' and a.ended_at>=f.last_activity_at and a.logout_reason='manual')) stop_at,
      l.logout_at,l.logout_reason
    from fallback f left join public.user_sessions l on l.id=f.presence_id and l.user_id=f.user_id
  )
  select source,id,user_id,started_at,last_activity_at,ended_at,logout_reason from public.session_activity_sessions
  union all
  select 'hub',session_id,user_id,started_at,last_activity_at,case when stop_at<last_activity_at+interval '45 minutes' then stop_at end,
    case when stop_at<last_activity_at+interval '45 minutes' then case when stop_at=logout_at and logout_reason='auto_timeout' then 'auto_timeout' else 'manual' end end
  from bounded where logout_reason is distinct from 'presence_duplicate';
  create view hub_private.attendance_windows with (security_invoker=true) as
  select source,session_id,started_at,last_activity_at,idle_after from public.session_activity_windows
  union all select 'hub',session_id,started_at,last_activity_at,interval '5 minutes' from hub_private.hub_input_windows;
  create view hub_private.meeting_periods_31 as
  select c.person,c.event_id,c.checked_at,least(d.left_at,c.checked_at+make_interval(mins=>coalesce(d.minutes,60)),e.cancelled_at) ends_at
  from public.meeting_checkins_21 c join public.calendar_events e on e.id=c.event_id left join hub_private.meeting_duration_31 d using(event_id,person)
  where e.event_type in ('meeting','visit') and e.event_date>=date '2026-12-15' and (c.checked_at at time zone 'America/New_York')::date=e.event_date
    and lower(coalesce(e.status,'')) not in ('cancelled','canceled','postponed') and lower(coalesce(e.event_status,'')) not in ('cancelled','canceled','postponed')
    and e.cancelled_at is null and not coalesce(c.person=any(e.declined_by),false);`;

// The readings of before, taken out of the undo script, so they are exactly what the undo brings back.
const undo=()=>read('sql/attendance-speed-undo.sql'), speed=()=>read('sql/attendance-speed.sql');
const part=(sql,from,to)=>{ const a=sql.indexOf(from), b=sql.indexOf(to,a); if(a<0 || b<0) throw Error('Not in the script: '+from); return sql.slice(a,b+to.length); };
const viewOf=sql=>part(sql,'CREATE OR REPLACE VIEW hub_private.graded_windows_31','unnest(m.spans) span(span);');
const daysOf=sql=>part(sql,'CREATE OR REPLACE FUNCTION public.session_activity_day_details','$function$;');
const olderNames=sql=>sql.replaceAll('graded_windows_31','older_windows').replaceAll('session_activity_day_details','older_day_details').replaceAll('session_supervisor_summary','older_summary').replaceAll('session_activity_log','older_log');

async function open({PGlite}) {
  const db=new PGlite();
  await db.exec(TABLES); await db.exec(VIEWS);
  const before=undo();
  await db.exec(viewOf(before)); await db.exec(daysOf(before));
  await db.exec(read('supabase/session-supervisor-summary.sql')); await db.exec(read('supabase/attendance-calendar-30.sql'));
  const base=read('supabase/session-activity.sql'), log=base.slice(base.indexOf('CREATE OR REPLACE FUNCTION public.session_activity_log'),base.indexOf('REVOKE ALL ON FUNCTION public.session_activity_log'))
    .replaceAll('public.session_activity_sessions','hub_private.attendance_sessions').replaceAll('public.session_activity_windows','hub_private.graded_windows_31');
  await db.exec(log);
  // the same readings once more under other names: old and new are asked in ONE statement, so both look at the same second
  await db.exec(olderNames(viewOf(before))); await db.exec(olderNames(daysOf(before))); await db.exec(olderNames(log));
  const now=async name=>(await db.query("select pg_get_functiondef('public."+name+"(uuid)'::regprocedure) d")).rows[0].d;
  await db.exec(olderNames(await now('session_supervisor_summary'))); await db.exec(olderNames(await now('session_supervisor_summary_30')));
  return db;
}

// ── invented sign-ins ──
function dice(seed) { let s=seed>>>0||1; return ()=>{ s^=s<<13; s>>>=0; s^=s>>>17; s^=s<<5; s>>>=0; return s/4294967296; }; }
const MIN=60000, DAY=86400000;
// Times lie on a grid of 5 minutes, so that sign-ins often end in the very moment another one starts or ends. That is where the two ways could differ.
function world(seed,{days=8,now=Date.now(),people=PEOPLE,busy=3,meetings=2}={}) {
  const rnd=dice(seed*7919+13), pick=(a,b)=>a+Math.floor(rnd()*(b-a+1)), grid=t=>Math.floor(t/(5*MIN))*5*MIN, out={sessions:[],windows:[],inputs:[],older:[],events:[],checkins:[],lengths:[]};
  let n=0; const next=kind=>id(kind,seed*100000+(++n)), iso=t=>new Date(t).toISOString();
  for(let d=days;d>=0;d--) for(const p of people) {
    let at=grid(now-d*DAY-pick(0,20)*30*MIN);
    for(let k=pick(0,busy);k>0;k--) {
      const source=rnd()<.6 ? 'hub' : 'warehouse', start=at+(rnd()<.2 ? 123.456 : 0), spans=[];
      let t=start;
      for(let w=pick(1,4);w>0;w--) { const end=t+pick(0,8)*5*MIN; if(t<=now) spans.push([t,Math.min(end,now)]); t=end+pick(1,8)*5*MIN; }
      if(!spans.length) continue;
      const last=spans.at(-1)[1], kind=rnd(), closes=last+45*MIN, by=kind<.45 ? last+pick(0,8)*5*MIN : null, ended=by!=null && by<=now ? by : kind<.7 && closes<=now ? closes : null;
      if(rnd()<.7) {
        const sid=next(2);
        out.sessions.push([source,sid,p.id,iso(start),iso(last),ended==null ? null : iso(ended),ended==null ? null : ended===closes ? 'auto_timeout' : 'manual']);
        for(const [a,b] of spans) out.windows.push([source,sid,iso(a),iso(b),rnd()<.9 ? '5 minutes' : '10 minutes']);
        if(rnd()<.15) out.inputs.push([p.id,next(3),sid,iso(start),iso(last)]);   // the same sign-in seen in both ways
      } else {
        const presence=next(3), sid=next(4);
        for(const [a,b] of spans) out.inputs.push([p.id,presence,sid,iso(a),iso(b)]);
        out.older.push([presence,p.id,iso(start).slice(0,10),iso(start),ended==null ? null : iso(ended),iso(last),iso(start),ended==null ? null : ['manual','auto_timeout','presence_duplicate'][pick(0,2)],iso(last)]);
      }
      at=rnd()<.5 ? at+pick(0,6)*15*MIN : grid(last)+pick(0,24)*5*MIN;     // often at the same time as the one before
      if(at>now) break;
    }
    if(d>days-2) { const t=now-(d+30)*DAY; out.older.push([next(5),p.id,iso(t).slice(0,10),iso(t),iso(t+pick(1,9)*60*MIN),iso(t),iso(t),rnd()<.3 ? 'auto_timeout' : 'manual',null]); }
  }
  for(let k=0;k<meetings;k++) {
    const e=next(6), p=people[pick(0,people.length-1)], t=grid(now-pick(0,days)*DAY-pick(0,20)*30*MIN);
    out.events.push([e,rnd()<.7 ? 'meeting' : 'visit',new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(t),rnd()<.1 ? 'cancelled' : 'scheduled',null,null,null]);
    out.checkins.push([e,p.id,iso(t)]);
    if(rnd()<.6) out.lengths.push([e,p.id,pick(1,9)*15,rnd()<.4 ? iso(t+pick(1,20)*5*MIN) : null]);
  }
  return out;
}
const INTO={sessions:'session_activity_sessions',windows:'session_activity_windows',inputs:'hub_private.hub_input_windows',older:'user_sessions',events:'calendar_events',checkins:'meeting_checkins_21',lengths:'hub_private.meeting_duration_31'};
const text=v=>v==null ? 'null' : typeof v==='number' ? String(v) : "'"+String(v)+"'";
async function fill(db,data,people=PEOPLE) {
  await db.exec('truncate users,attendance_calendar_30,'+Object.values(INTO).join(','));
  // Dana leads Sam and Lee. Kim is alone.
  await db.exec('insert into users values '+people.map((p,i)=>'('+[p.id,p.name,'team',p.name.toLowerCase()+'@example.test',true,i===1 || i===2 ? people[0].id : null,'2026-11-01T12:00:00Z'].map(v=>v===true ? 'true' : text(v)).join()+')').join());
  for(const [key,table] of Object.entries(INTO)) for(let i=0;i<data[key].length;i+=500)
    await db.exec('insert into '+table+' values '+data[key].slice(i,i+500).map(r=>'('+r.map(text).join()+')').join()+' on conflict do nothing');
  await db.exec('analyze');
}
module.exports={PEOPLE,open,world,fill,speed,undo,viewOf,daysOf,read,id,DAY};
