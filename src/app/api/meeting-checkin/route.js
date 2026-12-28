import { createClient } from '@supabase/supabase-js';

export const dynamic='force-dynamic';
const uuid=/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function POST(request) {
  try {
    const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    const denied=()=>reply({error:'Sign in required.'},401);
    if(!token) return denied();
    const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await db.auth.getUser(token);
    if(error || !data?.user) return denied();
    // Validate the signed Hub session before resolving the user's Hub identity.
    let claims;
    try { claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')); }
    catch { return denied(); }
    if(claims?.sub!==data.user.id || !uuid.test(claims.session_id) ||
        claims.hub_role==='accountant' || claims.role==='hub_accountant') return denied();
    const body=await request.json().catch(()=>null);
    if(typeof body?.eventId!=='string' || !uuid.test(body.eventId) || !['status','checkin','leave'].includes(body.action) ||
        (body.action==='checkin' && body.minutes!==undefined && (!Number.isInteger(body.minutes) || body.minutes<1 || body.minutes>480)))
      return reply({error:'Invalid check-in request.'},400);
    const profile=await db.rpc('session_activity_profile',{p_auth_id:data.user.id,p_email:data.user.email??null});
    if(profile.error) throw profile.error;
    const person=profile.data?.[0];
    if(person?.active!==true || !person.role || person.role==='accountant' || !uuid.test(person.id))
      return reply({error:'Active team account required.'},403);
    const result=await db.rpc('meeting_checkin_31',{
      p_event_id:body.eventId,p_person:person.id,p_action:body.action,p_minutes:body.action==='checkin' ? body.minutes??60 : 60
    });
    if(result.error) throw result.error;
    if(!result.data) return reply({error:'Check-in is unavailable for this meeting.'},403);
    const {participants,finished,completed,meetingUntil}=result.data;
    // v55.83-ALQ: a follow-up of a customer that was a meeting is done with it (the same number on both). If this fails, attendance still stands.
    if(completed===true && body.action!=='status') {
      try { await db.from('follow_ups').update({completed:true,completed_at:new Date().toISOString()}).eq('id',body.eventId).eq('completed',false); } catch { /* it can be ticked on the customer */ }
    }
    return reply({participants,finished,completed,meetingUntil});
  } catch {
    return reply({error:'Unable to confirm attendance. Please retry.'},503);
  }
}
