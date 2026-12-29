// /api/grades: the new work grade of one month, 0 to 10.
//   GET ?month=2027-01        the owner: everybody, best to worst. A manager: the own people. Everybody else: only themselves
//   GET ?month=2027-01&me=1   only my own grade
//   GET with the timer's key  closes the months whose 7 extra days are over (once a night)
//   POST {action}             'wrong' and 'waiting' about my own grade, 'ended' to go on. Only the owner: score, excuse, answer, settings, again
// The person is always the one behind the sign-in token. Every save adds a line and changes none.
import { requireSignedIn, isCronCall } from '../../../lib/route-guards';
import { ownerCheck } from '../../../lib/alert-rules-server';
import { gradesFor, closeMonths, closeAgain, saveScore5, saveExcuse5, saveSet5, saveNote5, endWaiting, answerNote } from '../../../lib/grade5-server';

export const dynamic='force-dynamic';
export const revalidate=0;
export const fetchCache='force-no-store';
export const runtime='nodejs';
export const maxDuration=60;

const outside=['accountant','client','customer','vendor'];
const forOwner={score:saveScore5,excuse:saveExcuse5,answer:answerNote,settings:saveSet5,again:(db,me,body)=>closeAgain(db,me,body)};
const forAll={wrong:(db,me,body)=>saveNote5(db,me,{...body,kind:'wrong'}),waiting:(db,me,body)=>saveNote5(db,me,{...body,kind:'waiting'})};
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});
async function person(req) {
  const who=await requireSignedIn(req);
  if(who.error) return {fail:reply({error:who.error},who.status||401)};
  if(!who.userId || outside.includes(who.role)) return {fail:reply({error:'This page is for the team.'},403)};
  // Only a super admin can be the owner. When it cannot be checked, nobody is.
  return {db:who.db,id:who.userId,owner:who.role==='super_admin' && (await ownerCheck(who.db,who.userId)).ok};
}

export async function GET(req) {
  try {
    if(isCronCall(req)) {
      const {createClient}=await import('@supabase/supabase-js');
      const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
      return reply({closed:await closeMonths(db)});
    }
    const who=await person(req);
    if(who.fail) return who.fail;
    const ask=new URL(req.url).searchParams;
    const {status,...page}=await gradesFor(who.db,who,{month:ask.get('month'),self:ask.get('me')==='1'});
    return reply(page,status);
  } catch(error) {
    console.error('Grades unavailable',error?.code ?? error?.name);
    return reply({error:'The grades could not be read right now. Try again in a minute.'},503);
  }
}
export async function POST(req) {
  try {
    const who=await person(req);
    if(who.fail) return who.fail;
    const raw=await req.text();
    if(raw.length>20000) return reply({error:'Too long.'},413);
    let body;
    try { body=JSON.parse(raw); } catch { body=null; }
    const action=body && typeof body==='object' ? body.action??'' : '';
    if(Object.hasOwn(forOwner,action) && !who.owner) return reply({error:'Only the owner can do this.'},403);
    const save=action==='ended' ? (db,me,b)=>endWaiting(db,me,b,{owner:who.owner}) : Object.hasOwn(forOwner,action) ? forOwner[action] : Object.hasOwn(forAll,action) ? forAll[action] : null;
    if(!save) return reply({error:'Unknown action.'},400);
    const {status,...result}=await save(who.db,who.id,body);
    return reply(result,status);
  } catch(error) {
    console.error('Grade save failed',error?.code ?? error?.name);
    return reply({error:'This could not be confirmed. Refresh the page and check before you try again.'},503);
  }
}
