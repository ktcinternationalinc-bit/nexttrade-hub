import { updateDifficulty } from '../../../lib/work-difficulty';
import { workDays } from '../../../lib/work-grade-server';
import { loadSessionTimes } from '../../../lib/attendance-times';
import { loadLastInput } from '../../../lib/attendance-input';
import { attendanceSummary, pressedAt } from '../../../lib/attendance-summary';
import { monday } from '../../../lib/supervisor-time';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

const actions = new Set(['start', 'activity', 'status', 'logout']);
const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Session activity service is unavailable');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function verifiedWarehouseTime(request, raw) {
  const secret = process.env.WAREHOUSE_ACTIVITY_KEY_V5?.trim() || process.env.WAREHOUSE_ACTIVITY_SECRET?.trim();
  const timestamp = request.headers.get('x-warehouse-timestamp');
  const signature = request.headers.get('x-warehouse-signature');
  if (!secret || !/^\d{10}$/.test(timestamp ?? '') || !/^[\da-f]{64}$/.test(signature ?? '')) return null;
  const time = Number(timestamp) * 1000;
  if (Math.abs(Date.now() - time) > 90_000) return null;
  const expected = createHmac('sha256', secret).update(timestamp + '.' + raw).digest();
  return timingSafeEqual(Buffer.from(signature, 'hex'), expected) ? time : null;
}

async function verifyHubUser(request, db) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return null;
  const { data: { user }, error } = await db.auth.getUser(token);
  if (error || !user) return null;
  // getUser verifies the access token before we read its immutable session claim.
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (claims.sub !== user.id || !uuidPattern.test(claims.session_id) ||
        claims.hub_role === 'accountant' || claims.role === 'hub_accountant') return null;
    return { user, sessionId: claims.session_id };
  } catch {
    return null;
  }
}

async function findProfile(db, authId, email) {
  const result = await db.rpc('session_activity_profile', { p_auth_id: authId, p_email: email ?? null });
  if (result.error) throw result.error;
  return result.data?.[0] ?? null;
}

async function canViewActivityHistory(db, profile) {
  if (profile.role === 'admin' || profile.role === 'super_admin') return true;
  const [permission, reports] = await Promise.all([
    db.from('module_permissions').select('user_id')
      .eq('user_id', profile.id).eq('module_name', 'Admin').eq('has_access', true).limit(1),
    db.from('users').select('id').eq('reports_to', profile.id).eq('active', true).limit(1),
  ]);
  if (permission.error || reports.error) throw permission.error || reports.error;
  return Boolean(permission.data?.length && reports.data?.length);
}

function calendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function POST(request) {
  try {
    const raw = await request.text();
    if (raw.length > 2048) return reply({ error: 'Request too large' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return reply({ error: 'Invalid request' }, 400); }
    if (!actions.has(body?.action)) return reply({ error: 'Invalid session action' }, 400);
    const db = database();
    const warehouse = request.headers.has('x-warehouse-signature');
    let sessionId;
    let profile;
    let requestTime = Date.now();
    if (warehouse) {
      const signedTime = verifiedWarehouseTime(request, raw);
      if (signedTime === null) return reply({ error: 'Invalid Warehouse authorization' }, 401);
      if (!uuidPattern.test(body.session_id) || typeof body.email !== 'string' || !body.email.trim() || body.email.length > 254) {
        return reply({ error: 'Warehouse session and account are required' }, 400);
      }
      sessionId = body.session_id;
      requestTime = signedTime;
      profile = await findProfile(db, null, body.email);
      if (profile?.active !== true) return reply({ error: 'Warehouse account is unlinked' }, 404);
    } else {
      const auth = await verifyHubUser(request, db);
      if (!auth) return reply({ error: 'Sign in required' }, 401);
      sessionId = auth.sessionId;
      profile = await findProfile(db, auth.user.id, auth.user.email);
      if (profile?.active !== true || profile.role === 'accountant') {
        return reply({ error: 'Active team account required' }, 403);
      }
    }
    const activityAt = body.action === 'activity'
      ? (body.activity_at == null ? requestTime : Date.parse(body.activity_at))
      : null;
    if (activityAt !== null && (!Number.isFinite(activityAt) || activityAt > requestTime + 30_000)) {
      return reply({ error: 'Invalid activity time' }, 400);
    }
    const bridgeSecret = process.env.WAREHOUSE_ACTIVITY_KEY_V5?.trim() || process.env.WAREHOUSE_ACTIVITY_SECRET?.trim();
    const bridgeAccount = bridgeSecret
      ? createHmac('sha256', bridgeSecret).update('session-activity-bridge:' + profile.id).digest('hex')
      : null;
    if (warehouse && body.expected_bridge_account != null && body.expected_bridge_account !== bridgeAccount) {
      return reply({ error: 'Warehouse account mapping changed' }, 403);
    }
    const result = await db.rpc('record_session_activity', {
      p_source: warehouse ? 'warehouse' : 'hub',
      p_id: sessionId,
      p_user_id: profile.id,
      p_action: body.action,
      p_activity_at: activityAt === null ? null : new Date(Math.min(activityAt, requestTime)).toISOString(),
    });
    if (result.error) throw result.error;
    if (!result.data?.length) return reply({ error: 'Session is not registered' }, 409);
    // Meeting coverage affects the attendance display only. Never extend authentication.
    let meetingUntil;
    if (!warehouse && body.action==='status') {
      const meeting=await db.rpc('current_meeting_31',{p_person:profile.id});
      if(!meeting.error) meetingUntil=meeting.data;
    }
    return reply({ ...result.data[0], bridge_account: bridgeAccount,meetingUntil });
  } catch (error) {
    console.error('Session activity request failed', error?.code ?? error?.name);
    return reply({ error: 'Session activity is unavailable' }, 503);
  }
}

export async function PATCH(request) {
  try {
    const db=database();
    const auth=await verifyHubUser(request,db);
    if(!auth) return reply({error:'Sign in required.'},401);
    const profile=await findProfile(db,auth.user.id,auth.user.email);
    if(profile?.active!==true || profile.role!=='super_admin') return reply({error:'Super admin access required.'},403);
    const body=await request.json().catch(()=>null);
    if(body?.action==='calendar') {
      const {person,day,kind,enabled}=body;
      if(typeof person!=='string' || !uuidPattern.test(person) || typeof day!=='string' ||
          !calendarDate(day) || day<'2000-01-01' || !['off','vacation'].includes(kind) ||
          typeof enabled!=='boolean' || (kind==='off' && !enabled))
        return reply({error:'Choose an employee and a valid date.'},400);
      const user=await db.from('users').select('id').eq('active',true).eq('id',person).maybeSingle();
      if(user.error) throw user.error;
      if(!user.data) return reply({error:'Choose an active employee.'},400);
      const period=kind==='off'?monday(day):day;
      const table=db.from('attendance_calendar_30');
      const result=enabled ? await table.upsert({person,day,kind,period,changed_by:profile.id,
        changed_at:new Date().toISOString()},{onConflict:'person,kind,period'}) :
        await table.delete().eq('person',person).eq('kind','vacation').eq('period',period);
      if(result.error) throw result.error;
      return reply({saved:true,person,kind,day,enabled});
    }
    const {status,...result}=await updateDifficulty(db,profile,body);
    return reply(result,status);
  } catch {
    return reply({error:'Unable to confirm the save. Refresh and check the report.'},503);
  }
}

export async function GET(request) {
  try {
    const db = database();
    const auth = await verifyHubUser(request, db);
    if (!auth) return reply({ error: 'Sign in required' }, 401);
    const profile = await findProfile(db, auth.user.id, auth.user.email);
    if (profile?.active !== true || profile.role === 'accountant') {
      return reply({ error: 'Active team account required' }, 403);
    }

    const params = new URL(request.url).searchParams;
    if (params.get('presence') === '1') {
      const presence = await db.rpc('session_activity_presence');
      if (presence.error) throw presence.error;
      return reply({
        team: presence.data.map(({ id, name, status }) => ({ id, name, status })),
      });
    }

    if (!(await canViewActivityHistory(db, profile))) {
      return reply({ error: 'Admin or manager access required' }, 403);
    }
    if (params.get('work') === '1') {
      const work=await workDays(db,profile,undefined,undefined,pressedAt(params.get('newer')));
      return work.scope.length ? reply(work) : reply({error:'Supervisor access required'},403);
    }
    if (params.get('report') === '1') {
      const from=params.get('from'),to=params.get('to');
      if((from!==null || to!==null) && (!calendarDate(from) || !calendarDate(to) || from>to))
        return reply({error:'Select a valid date range'},400);
      const reporter = profile.role === 'super_admin' ? null : profile.id;
      const team = await attendanceSummary(db, reporter, { since: pressedAt(params.get('newer')) });
      const prefs=await db.from('work_grade_profiles_20').select('person,overall_manager').limit(500);
      if(prefs.error || !Array.isArray(prefs.data)) throw Error('Schedule settings unavailable');
      const settings=new Map(prefs.data.map(p=>[p.person,p]));
      const [timesReady,inputReady] = from ? await Promise.all([
        loadSessionTimes(db,team,reporter,from,to),
        loadLastInput(db,team,reporter,from,to)
      ]) : [];
      return reply({ timesReady,inputReady,canEditCalendar:profile.role==='super_admin',members:team.map(m=>{
        const config=settings.get(m.id);
        return {...m,
          ...(config?.overall_manager && profile.role==='super_admin'?{overallManager:true}:{})};
      }) });
    }
    const from = params.get('from');
    const to = params.get('to');
    if (!calendarDate(from) || !calendarDate(to) || from > to) {
      return reply({ error: 'Select a valid date range' }, 400);
    }
    const args = { p_from: from, p_to: to, p_reporter: profile.role === 'super_admin' ? null : profile.id };
    const sessions = params.get('sessions') === '1';
    const days = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const result = await db.rpc(sessions ? 'session_activity_log' : 'session_activity_days', args).range(offset, offset + pageSize - 1);
      if (result.error) throw result.error;
      days.push(...result.data);
      if (result.data.length < pageSize) break;
    }
    if (sessions && from===to && params.get('combined')==='1') {
      const [detail,meetings] = await Promise.all([db.rpc('session_activity_day_details',args),db.rpc('meeting_audit_31',args)]);
      if (detail.error || meetings.error) throw detail.error || meetings.error;
      return reply({
        sessions: days.map(({user_id,source,login_at,logout_at,logout_reason}) =>
          ({user_id,source,login_at,logout_at,logout_reason})),
        meetings: meetings.data,
        combined: detail.data.map(({user_id,idle_periods})=>({user_id,idle_periods}))
      });
    }
    return reply(sessions ? { sessions: days } : { days });
  } catch (error) {
    console.error('Session activity report failed', error?.code ?? error?.name);
    return reply({ error: 'Session activity is unavailable' }, 503);
  }
}
