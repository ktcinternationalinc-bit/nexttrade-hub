// POST /api/work-tasks. The owner's Tasks and Rules, the daily rating, and the answer about a reopened invoice.
//   {action:'task', task, version, rule}                      add or change one task (task:null adds a new one)
//   {action:'rating', member, day, points, note, version}     rate one person for one day
//   {action:'mistake', event, answer, version}                was a reopened invoice our mistake?
// The person is always the one behind the sign-in token. Only a super admin can save. Every save adds a line and changes none.
import { requireSignedIn } from '../../../lib/route-guards';
import { saveTask, saveRating, saveAnswer } from '../../../lib/work-quality-server';

export const dynamic='force-dynamic';
export const revalidate=0;
export const fetchCache='force-no-store';
export const runtime='nodejs';

const save={task:saveTask,rating:saveRating,mistake:saveAnswer};
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});

export async function POST(req) {
  try {
    const who=await requireSignedIn(req);
    if(who.error) return reply({error:who.error},who.status||401);
    if(!who.userId || who.role!=='super_admin') return reply({error:'Only the owner can change tasks, rules and ratings.'},403);
    const raw=await req.text();
    if(raw.length>12000) return reply({error:'Too long.'},413);
    let body;
    try { body=JSON.parse(raw); } catch { body=null; }
    if(!body || typeof body!=='object' || !Object.hasOwn(save,body.action??'')) return reply({error:'Unknown action.'},400);
    const {status,...result}=await save[body.action](who.db,who.userId,body);
    return reply(result,status);
  } catch(error) {
    console.error('Work tasks save failed',error?.code ?? error?.name);
    return reply({error:'This could not be confirmed. Refresh the page and check before you try again.'},503);
  }
}
