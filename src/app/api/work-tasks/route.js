// POST /api/work-tasks. The owner's Tasks and Rules, the daily rating, and the answer about a reopened invoice.
//   {action:'task', task, version, rule, from}                add or change one task (task:null adds a new one). from = its first day
//   {action:'rating', member, day, points, note, version}     rate one person for one day
//   {action:'mistake', event, answer, version}                was a reopened invoice our mistake?
//   {action:'excuse', line, name, counts, note, version}      this late line does not count (or counts again)
//   {action:'confirm', task, day, yes, note, version}         the answer to a pressed Done
//   {action:'cards'}                                          every report card that was sent, with the replies
//   {action:'card', card, note, version}                      send one report card
//   {action:'answer', reply, accepted, words}                 the answer to "I disagree with a line"
//   {action:'settings', ownView, version}                     may employees see their own list
// The person is always the one behind the sign-in token. Only the owner's own sign-in can save. Every save adds a line and changes none.
import { requireSignedIn } from '../../../lib/route-guards';
import { ownerCheck } from '../../../lib/alert-rules-server';
import { saveTask, saveRating, saveAnswer } from '../../../lib/work-quality-server';
import { allCards, answerReply, saveCard, saveConfirm, saveExcuse, saveSettings } from '../../../lib/work-cards-server';

export const dynamic='force-dynamic';
export const revalidate=0;
export const fetchCache='force-no-store';
export const runtime='nodejs';

const save={task:saveTask,rating:saveRating,mistake:saveAnswer,excuse:saveExcuse,settings:saveSettings,
  confirm:(db,person,body)=>saveConfirm(db,person,body,true),cards:db=>allCards(db),card:saveCard,answer:answerReply};
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store',Vary:'Authorization'}});

export async function POST(req) {
  try {
    const who=await requireSignedIn(req);
    if(who.error) return reply({error:who.error},who.status||401);
    if(!who.userId || who.role!=='super_admin') return reply({error:'Only the owner can open this.'},403);
    const owner=await ownerCheck(who.db,who.userId);
    if(!owner.ok) return reply({error:owner.why==='not_owner' ? 'Only the owner can open this.' : 'The Hub could not check whose sign-in this is. Try again in a minute.'},owner.why==='not_owner' ? 403 : 503);
    const raw=await req.text();
    if(raw.length>200000) return reply({error:'Too long.'},413);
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
