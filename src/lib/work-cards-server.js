// Saving and reading for the report cards, the Done button, "this does not count" and the employees' own page. Server only.
// Every save adds a line and changes none. A person reads only their own card and their own list: never another name or grade.
import { addLine, dueDays, openWork, qualityFacts, readDone, readIn, readSettings, readTasks, refuse } from './work-quality-server';
import { etDay, qualityStart } from './work-quality';
import { doorOf, ruleOn } from './work-tasks';
import { canGet } from './alert-rules-server';
import { loadUserPermissions } from './server-permissions';
import { cardLines, cardPeriods, cleanCard } from './work-cards';
import { qualityRows } from './work-grade-server';
import { memberTime, shift, trackedDates } from './supervisor-time';
import { idleDays, labels } from './work-grades';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const busy='This was changed in another window. Refresh and try again.';
const text=(value,limit=2000)=>typeof value==='string' ? value.replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g,' ').replace(/ +/g,' ').trim().slice(0,limit) : '';
const isId=v=>Number.isSafeInteger(v) && v>0;
const missing=error=>['42P01','PGRST205'].includes(error?.code);
async function rows(query) {
  const {data,error}=await query;
  if(error || !Array.isArray(data)) throw error || Error('Unreadable');
  return data;
}

// ── the owner: this late line does not count (and the way back) ──
export async function saveExcuse(db,person,body) {
  const line=text(body.line,160), name=text(body.name,160), note=text(body.note,500);
  if(!/^[a-z][a-z0-9_]{1,47}\|.{1,110}$/.test(line) || line!==body.line || typeof body.counts!=='boolean') return refuse(400,'Choose a line from the list.');
  if(!body.counts && note.length<3) return refuse(400,'Write in a few words why it does not count.');
  const [last]=await rows(db.from('work_excused_32').select('version,counts').eq('line',line).order('version',{ascending:false}).limit(1));
  if((last?.version??0)!==(body.version??0)) return refuse(409,busy);
  if((last?.counts??true)===body.counts) return refuse(400,body.counts ? 'This line already counts.' : 'This line is already off the list.');
  const version=(last?.version??0)+1;
  return await addLine(db,'work_excused_32',{line,name:name||line,version,counts:body.counts,note,changed_by:person},busy) ??
    {status:200,excused:{line,name:name||line,version,counts:body.counts,note}};
}
export async function saveSettings(db,person,body) {
  if(typeof body.ownView!=='boolean') return refuse(400,'Choose On or Off.');
  const now=await readSettings(db);
  if(now.version!==(body.version??0)) return refuse(409,busy);
  return await addLine(db,'work_settings_32',{version:now.version+1,own_view:body.ownView,changed_by:person},busy) ??
    {status:200,settings:{version:now.version+1,ownView:body.ownView}};
}

// ── Done, for work the Hub cannot see ──
async function press(db,body) {
  const tasks=await readTasks(db), day=body.day;
  if(!tasks || typeof body.task!=='string' || !/^\d{4}-\d\d-\d\d$/.test(day??'')) return {fail:refuse(400,'Choose a task from the list.')};
  const task=tasks.find(t=>t.task===body.task), rule=task && ruleOn(task,day);
  if(!rule?.on || rule.done!=='pressed') return {fail:refuse(404,'This task is not in the list any more. Refresh the page.')};
  const last=(await readDone(db)).find(d=>d.task===body.task && d.day===day);
  if((last?.version??0)!==(body.version??0)) return {fail:refuse(409,busy)};
  // Whoever confirms this task today can answer, also for an earlier day.
  return {rule,last,checker:task.rule.checker};
}
export async function saveDone(db,person,body,now=Date.now()) {
  const {fail,rule,last}=await press(db,body);
  if(fail) return fail;
  const today=etDay(now), window=dueDays(rule,today).find(([,to])=>to===body.day);
  if(!rule.people.some(p=>p.id===person)) return refuse(403,'This task belongs to somebody else.');
  if(!window || today<window[0] || today>window[1]) return refuse(400,'Done can be pressed up to the end of its day.');
  const done=last?.state==='done' || last?.state==='confirmed';
  if(body.undo===true ? last?.state!=='done' || last.person!==person : done) return refuse(409,body.undo===true ? 'This cannot be taken back any more.' : 'Done was already pressed.');
  const state=body.undo===true ? 'undone' : 'done', version=(last?.version??0)+1;
  return await addLine(db,'work_done_32',{task:body.task,day:body.day,version,state,person,note:text(body.note,500),changed_by:person},busy) ?? {status:200,state,version};
}
export async function saveConfirm(db,person,body,owner=false) {
  const {fail,last,checker}=await press(db,body);
  if(fail) return fail;
  if(typeof body.yes!=='boolean') return refuse(400,'Choose Yes or No.');
  if(last?.state!=='done') return refuse(409,'Nobody is waiting for this answer any more. Refresh the page.');
  if(last.person===person) return refuse(403,'Nobody can confirm their own work.');
  if(!owner && checker!==person) return refuse(403,'This one is confirmed by somebody else.');
  const note=text(body.note,500), state=body.yes ? 'confirmed' : 'refused';
  if(!body.yes && note.length<3) return refuse(400,'Write in a few words what is missing.');
  return await addLine(db,'work_done_32',{task:body.task,day:body.day,version:last.version+1,state,person:last.person,note,changed_by:person},busy) ?? {status:200,state};
}

// ── report cards ──
const cardFields='id,person,first_day,last_day,version,card,note,created_at';
const repliesOf=(db,ids)=>readIn(ids,part=>db.from('work_card_replies_32').select('id,card,kind,line,words,answers,accepted,created_at').in('card',part).order('id'));
const shape=(c,replies,newest)=>({id:c.id,from:c.first_day,to:c.last_day,version:c.version,card:c.card,note:c.note,at:c.created_at,newest,
  replies:replies.filter(r=>r.card===c.id).map(({id,kind,line,words,answers,accepted,created_at})=>({id,kind,line,words,answers,accepted,at:created_at}))});
function withReplies(cards,replies) {
  const top=new Map();
  for(const c of cards) { const key=c.person+c.first_day+c.last_day; if(!(top.get(key)>c.version)) top.set(key,c.version); }
  return cards.map(c=>({...shape(c,replies,top.get(c.person+c.first_day+c.last_day)===c.version),person:c.person}));
}
export async function allCards(db) {
  const cards=await rows(db.from('work_report_cards_32').select(cardFields).order('id',{ascending:false}).limit(400));
  return {status:200,cards:withReplies(cards,await repliesOf(db,cards.map(c=>c.id)))};
}
export async function saveCard(db,owner,body,now=Date.now()) {
  const card=cleanCard(body.card), note=text(body.note,1500), today=etDay(now);
  if(!card || !uuid.test(card.person)) return refuse(400,'This report card is not complete. Refresh the page.');
  const period=cardPeriods(today).find(p=>p.kind===card.kind && p.from===card.from && p.to===card.to);
  if(!period) return refuse(400,'Choose a month or a quarter from the list.');
  if(today<period.ready) return refuse(400,'This period is not finished. The card can go out from '+period.ready+'.');
  const [user]=await rows(db.from('users').select('id,name,role').eq('active',true).eq('id',card.person).limit(1));
  if(!user || user.role==='accountant' || user.role==='super_admin') return refuse(400,'Choose an active team member.');
  const [last]=await rows(db.from('work_report_cards_32').select('version').eq('person',card.person).eq('first_day',card.from).eq('last_day',card.to).order('version',{ascending:false}).limit(1));
  if((last?.version??0)!==(body.version??0)) return refuse(409,busy);
  const version=(last?.version??0)+1;
  return await addLine(db,'work_report_cards_32',{person:card.person,first_day:card.from,last_day:card.to,version,card,note,changed_by:owner},busy) ?? {status:200,version};
}
async function oneCard(db,id) { return isId(id) ? (await rows(db.from('work_report_cards_32').select(cardFields).eq('id',id).limit(1)))[0] : null; }
export async function saveReply(db,person,body) {
  const card=await oneCard(db,body.card);
  if(!card || card.person!==person) return refuse(404,'This report card is not in your list. Refresh the page.');
  const before=await repliesOf(db,[card.id]);
  if(body.kind==='read') {
    if(!before.some(r=>r.kind==='read')) await rows(db.from('work_card_replies_32').insert({card:card.id,kind:'read',changed_by:person}).select('id'));
    return {status:200};
  }
  const said=text(body.words,1000);
  if(body.kind!=='disagree' || !cardLines(card.card).some(l=>l.sentence===body.line)) return refuse(400,'Choose the line you disagree with.');
  if(said.length<5) return refuse(400,'Write in a few words why you disagree.');
  if(before.some(r=>r.kind==='disagree' && r.line===body.line)) return refuse(409,'You already wrote about this line.');
  if(before.filter(r=>r.kind==='disagree').length>=60) return refuse(400,'That is too many lines for one card.');
  await rows(db.from('work_card_replies_32').insert({card:card.id,kind:'disagree',line:body.line,words:said,changed_by:person}).select('id'));
  return {status:200};
}
export async function answerReply(db,owner,body) {
  if(!isId(body.reply) || typeof body.accepted!=='boolean') return refuse(400,'Choose an answer.');
  const [reply]=await rows(db.from('work_card_replies_32').select('id,card,kind,line').eq('id',body.reply).limit(1));
  if(reply?.kind!=='disagree') return refuse(404,'This message is not in the list. Refresh the page.');
  return await addLine(db,'work_card_replies_32',{card:reply.card,kind:'answer',line:reply.line,words:text(body.words,1000),answers:reply.id,accepted:body.accepted,changed_by:owner},
    'This was already answered. Refresh the page.') ?? {status:200};
}

// ── the employees' own page ──
// With the owner's switch off, the page shows only what needs this person's own hand: a Done button, a yes to give, a report card.
// With the switch on it shows everything. The menu line follows the same rule.
const mine=(tasks,person)=>tasks.some(t=>t.rule.done==='pressed' && (t.rule.checker===person || (t.rule.on && t.rule.people.some(p=>p.id===person))));
const answers=(tasks,person)=>tasks.some(t=>t.rule.on && t.rule.people.some(p=>p.id===person));
export async function hasOwnPage(db,person,role) {
  try {
    const [settings,tasks,cards]=await Promise.all([readSettings(db),readTasks(db),rows(db.from('work_report_cards_32').select('id').eq('person',person).limit(1))]);
    return cards.length>0 || (!!tasks && mine(tasks,person)) || (settings.ownView && (role!=='super_admin' || (!!tasks && answers(tasks,person))));
  } catch(error) {
    if(missing(error)) return false;
    throw error;
  }
}
export async function ownPage(db,person,now=Date.now()) {
  const today=etDay(now), settings=await readSettings(db);
  const from=settings.ownView ? qualityStart : [shift(today,-40),qualityStart].sort().at(-1);
  const [{rows:counts,blind},summary,cards,rights]=await Promise.all([
    qualityRows(db,from,today),
    db.rpc('session_supervisor_summary_30',{p_reporter:null}),
    rows(db.from('work_report_cards_32').select(cardFields).eq('person',person).order('id',{ascending:false}).limit(60)),
    loadUserPermissions(db,person).catch(()=>null)
  ]);
  if(summary.error || !Array.isArray(summary.data)) throw summary.error || Error('Team unavailable');
  const facts=settings.ownView ? await qualityFacts(db,summary.data,counts,now,blind) : null;
  const work=facts ?? await openWork(db,summary.data,counts,now);
  const own=facts?.people[person];
  // The workdays without a login, with the same rule as the grade screen, so the person reads the same Quality number.
  const member=own && summary.data.find(m=>m.id===person), worked=new Set(counts.filter(r=>r.person===person && Object.hasOwn(labels,r.kind)).map(r=>r.date));
  const idle=member && idleDays(memberTime(member,{from:qualityStart,to:today},today,trackedDates(summary.data)),d=>worked.has(d),!blind.has(person));
  return {status:200,today,ownView:settings.ownView,
    open:(work?.open||[]).filter(i=>i.people.includes(person) && (settings.ownView || i.done==='pressed'))
      .map(({task,label,name,done,by,state,version,url,late})=>({task,label,name,done,by,state,version,url:canGet(doorOf(url),rights) ? url : undefined,late})),
    confirm:(work?.waiting||[]).filter(w=>w.checker===person && w.person!==person).map(({task,day,version,note,name})=>({task,day,version,note,name})),
    cards:withReplies(cards,await repliesOf(db,cards.map(c=>c.id))).map(({person:_,...c})=>c),
    quality:own ? {...own,ratings:[],...(idle ? {missed:idle.missed,scheduled:idle.scheduled} : {})} : null};
}
