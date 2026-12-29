// /api/my-work: one employee's own page, My tasks. The person is always the one behind the sign-in token, never a name sent by the page.
//   GET ?me=1   is there anything for me? (the menu line shows only then)
//   GET         my open tasks, what waits for my yes, my report cards and, when the owner allows it, my own Quality list
//   POST {action:'done'|'confirm'|'reply', ...}   every save adds a line and changes none
import { requireSignedIn } from '../../../lib/route-guards';
import { hasOwnPage, ownPage, saveConfirm, saveDone, saveReply } from '../../../lib/work-cards-server';
import { hasOwnGrade } from '../../../lib/grade5-server';

export const dynamic='force-dynamic';
export const revalidate=0;
export const fetchCache='force-no-store';
export const runtime='nodejs';

const outside=['accountant','client','customer','vendor'];
const save={done:(db,person,body)=>saveDone(db,person,body),confirm:(db,person,body)=>saveConfirm(db,person,body),reply:saveReply};
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});
async function person(req) {
  const who=await requireSignedIn(req);
  if(who.error) return {fail:reply({error:who.error},who.status||401)};
  if(!who.userId || outside.includes(who.role)) return {fail:reply({error:'This page is for the team.'},403)};
  return who;
}

export async function GET(req) {
  try {
    const who=await person(req);
    if(who.fail) return who.fail;
    if(new URL(req.url).searchParams.get('me')==='1') return reply({show:await hasOwnPage(who.db,who.userId,who.role) || await hasOwnGrade(who.db,who.userId)});
    const {status,...page}=await ownPage(who.db,who.userId);
    return reply(page,status);
  } catch(error) {
    console.error('My work unavailable',error?.code ?? error?.name);
    return reply({error:'Your page could not be read right now. Try again in a minute.'},503);
  }
}
export async function POST(req) {
  try {
    const who=await person(req);
    if(who.fail) return who.fail;
    const raw=await req.text();
    if(raw.length>8000) return reply({error:'Too long.'},413);
    let body;
    try { body=JSON.parse(raw); } catch { body=null; }
    if(!body || typeof body!=='object' || !Object.hasOwn(save,body.action??'')) return reply({error:'Unknown action.'},400);
    const {status,...result}=await save[body.action](who.db,who.userId,body);
    return reply(result,status);
  } catch(error) {
    console.error('My work save failed',error?.code ?? error?.name);
    return reply({error:'This could not be confirmed. Refresh the page and check before you try again.'},503);
  }
}
