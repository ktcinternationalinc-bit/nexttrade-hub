// Grade only dated evidence. The client receives minutes and generic labels, never message content or counterparties.
import { qualityStart, answersStart, answerLateHours, answerManager, problemsStart, problemManager, pointsBack, problemPoints, problemOpen, dayStart, etDay } from './work-quality';
import { problemsIn, managesPerson, isResponsible, PROBLEM_KINDS } from './chat-problem';
import { shift } from './supervisor-time';
import { teamMessageRecipients } from './phone-alerts';

export function responseScore(minutes,pending=false) {
  if(pending && minutes<=60) return null;
  if(minutes<=15) return 100;
  if(minutes<=60) return 100-(minutes-15)/3;
  return Math.max(0,85*(480-minutes)/420);
}

// Messages sent from answersStart on: one work hour to answer, then evenly down to zero at eight.
export function answerScore(minutes,pending=false) {
  if(minutes<=60) return pending ? null : 100;
  return Math.max(0,100*(480-minutes)/420);
}
// The words are looked at once, when they are read from the database, for these two questions. Nothing of them is kept.
const please=/[?؟]|(^|[^a-z])(please|pls|plz|kindly|can you|could you|need you to|let me know|confirm|advise|asap|urgent)(?![a-z])|من فضلك|لو سمحت|برجاء|رجاء|ممكن|محتاج|أكد|اكد/i;
const thanks=new Set(('thanks thank you thx ty so much very many a lot ok okay k noted got it understood great perfect good sure done yes no yep fine cool nice will do welcome '
  +'شكرا شكراً تمام تم حاضر اوك أوك ماشي نعم لا').split(' '));
export const asksSomething=text=>please.test(String(text||''));
export const onlyThanks=text=>{
  const words=String(text||'').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  return !!String(text||'').trim() && !asksSomething(text) && words.length<=8 && words.every(w=>thanks.has(w));
};

// Preserve each day's position so a later action cannot improve last week's report.
// qualityPeriod uses the last observation per line within the selected period.
// clock(person,date,from,to) = the minutes of that day in which this person could answer. Without it, or without its answer: the work hours of New York.
export function responseDays(person,start,done,now,works,scored=responseScore,clock=null) {
  if(!(start>=dayStart(qualityStart) && start<=now) || (done!=null && !(done>=start))) return [];
  const end=Math.min(done??now,now), rows=[];
  let elapsed=0;
  for(let date=etDay(start);date<=etDay(end);date=shift(date,1)) {
    const pending=done==null || done>now || date!==etDay(done);
    const midnight=dayStart(date);
    const minutes=clock?.(person,date,start,end)??(works(person,date) ? Math.max(0,Math.min(end,midnight+17*3600000)-Math.max(start,midnight+9*3600000))/60000 : 0);
    elapsed+=minutes;
    const score=scored(elapsed,pending);
    if(score!=null && (minutes || !pending)) rows.push({date,minutes:Math.round(elapsed),score,pending});
  }
  return rows;
}

const at=r=>Date.parse(r?.at);
function grouped(list,key) {
  const map=new Map();
  for(const r of list) {
    const k=key(r);
    if(!map.has(k)) map.set(k,[]);
    map.get(k).push(r);
  }
  return map;
}

// Who owed an answer in one conversation, and when it came. Every person a message was sent to answers it, in a group as well: a reply,
// Acknowledge, their yes or no to an agreement, or closing the conversation themselves. Opening it is not an answer.
//   - several messages in a row are one result, timed from the first; Acknowledge on a message covers it and the ones before it;
//   - a reply needs an answer only when it asks something, and then only from the people it replied to; a plain thank you or OK needs none;
//   - somebody else closed the conversation: the clock stops there and earns nothing.
// emit(person, first message, answered at or null, closed at or null). Answers a Map: person -> all messages that still wait for that person now,
// { id, at, from }, from whatever day (the alert after 48 hours: answer-late-server.js).
const TURN=3600000;
export function answersOwed(lines,people,acks,emit) {
  const owes=new Map(people.map(p=>[p,{open:[],heard:new Set()}]));
  const finish=(person,upTo,answered,closed)=>{
    const o=owes.get(person), over=o.open.filter(m=>m.id<=upTo);
    o.open=o.open.filter(m=>m.id>upTo);
    const first=over.find(m=>etDay(m.at)>=answersStart);
    if(first) emit(person,first,answered,closed);
  };
  const steps=[...lines.map(l=>({at:at(l),line:l,id:Number(l.id)})),...acks.map(e=>({at:at(e),ack:e.person_id,id:Number(e.line)}))]
    .filter(s=>Number.isFinite(s.at)).sort((a,b)=>a.at-b.at || !!a.ack-!!b.ack || a.id-b.id);
  let turn=null;
  for(const {at:when,line,ack,id} of steps) {
    if(ack) { if(owes.has(ack)) finish(ack,id,when,null); continue; }
    const from=line.person_id;
    if(line.kind==='closed') {
      for(const p of people) { finish(p,Infinity,p===from ? when : null,p===from ? null : when); owes.get(p).heard.clear(); }
      turn=null;
      continue;
    }
    if(!owes.has(from) || !['text','agreed','not_agreed'].includes(line.kind)) continue;
    const mine=owes.get(from), again=turn?.from===from && when-turn.at<=TURN;
    // The people this answers: those who asked, also in a second line right after the first.
    const to=mine.heard.size ? new Set(mine.heard) : again ? turn.to : null;
    finish(from,Infinity,when,null);
    mine.heard.clear();
    if(line.kind!=='text') { turn=null; continue; }
    turn={from,at:when,to};
    if(!line.agreement_id && (line.small || (to && !line.asks))) continue;
    for(const p of people) if(p!==from && (line.agreement_id || !to || to.has(p))) {
      owes.get(p).open.push({id,at:when,from});
      owes.get(p).heard.add(from);
    }
  }
  const waiting=new Map(people.map(p=>[p,[...owes.get(p).open]]));
  for(const p of people) finish(p,Infinity,null,null);
  return waiting;
}

// One problem the owner or a manager had to write about, day by day: the day it was sent (or the next workday), and then what each further workday added
// to it, by the work minutes since then, 9 AM to 5 PM Eastern (problemOpen). A day in which nobody could work on it costs nothing.
// v55.83-AME: sure = it was confirmed, or the Hub saw it. Then it costs problemPoints, and what was taken above that on the first day comes back.
export function problemDays(person,start,solved,now,works,sure=false) {
  if(!(start>=dayStart(problemsStart) && start<=now)) return [];
  const end=Math.min(solved??now,now), rows=[];
  let elapsed=0, lost=0;
  for(let date=etDay(start), guard=0;guard<400;date=shift(date,1), guard++) {
    if(date>etDay(now) || (rows.length && date>etDay(end))) break;
    if(!works(person,date)) continue;
    const midnight=dayStart(date);
    elapsed+=Math.max(0,Math.min(end,midnight+17*3600000)-Math.max(start,midnight+9*3600000))/60000;
    const all=problemOpen(elapsed);
    if(all>lost) { rows.push({date,cost:all-lost,first:!rows.length}); lost=all; }
  }
  // Something comes back only while the first day is all that was taken, so it is always that day's.
  const back=sure && solved!=null && rows.length ? lost-problemPoints(elapsed) : 0;
  if(back>0) Object.assign(rows[0],{cost:rows[0].cost-back,back,...(pointsBack(elapsed) ? {within:pointsBack(elapsed)[0]} : {after:Math.ceil(elapsed/6)/10})});
  return rows;
}
// Several people responsible, one manager: a quarter of what the one who lost most had lost until each day. So the manager follows the same line, once.
function mostOf(lists) {
  if(lists.length===1) return lists[0];
  const out=[], sums=lists.map(()=>0);
  let had=0;
  for(const date of [...new Set(lists.flat().map(d=>d.date))].sort()) {
    const now=lists.map((days,i)=>{ const d=days.find(x=>x.date===date); sums[i]+=d?.cost??0; return d; }), i=sums.indexOf(Math.max(...sums));
    if(sums[i]-had>1e-9) out.push({...(out.length ? {} : now[i]),date,cost:sums[i]-had,first:!out.length});
    had=Math.max(had,sums[i]);
  }
  return out;
}
// events = the lines of the Hub's record about conversations. Answers a Map: person -> the days they lose points. Nothing of a message is read.
export function problemFacts({events,users=[]},{now,works,counts}) {
  const out=new Map(), add=(person,row)=>{ if(!out.has(person)) out.set(person,[]); out.get(person).push(row); };
  for(const list of grouped(events.filter(e=>PROBLEM_KINDS.includes(e.kind)),e=>e.subject).values()) {
    for(const p of problemsIn(list)) {
      const solved=p.solved ? Date.parse(p.solved.at) : null, waits=p.solved?.how==='waiting', state={solved:solved!=null,...(waits ? {waits} : {})};
      const writer=users.find(u=>u.id===p.by), by=writer && writer.role!=='super_admin' ? 'The manager' : 'The owner';
      const what=d=>d.first ? by+' had to write about a problem' : 'That problem was still not solved', back=(d,part)=>d.back ? {back:d.back*part,...(d.within ? {within:d.within} : {after:d.after})} : {};
      const shares=new Map();                                                // manager -> the days of each responsible person of that manager
      // Everybody who is responsible loses the full points, from the time that person was added.
      for(const r of p.people) {
        if(!counts(r.line)) continue;
        const days=problemDays(r.person,Date.parse(r.from),solved,now,works,solved!=null && !waits);
        for(const d of days) add(r.person,{line:r.line,date:d.date,cost:d.cost,label:what(d),...state,...back(d,1)});
        // The manager of these people pays a part of it, once a day and not once per person: never the owner, never the one who wrote about it,
        // and not when that manager is responsible too.
        for(const m of users.filter(u=>u.role!=='super_admin' && u.id!==p.by && !isResponsible(p,u.id) && managesPerson(u,users.find(x=>x.id===r.person)??{id:r.person}))) {
          if(!shares.has(m.id)) shares.set(m.id,[]);
          shares.get(m.id).push(days);
        }
      }
      for(const [m,lists] of shares) {
        // one person responsible: one line for both, as before. Several: the manager has an own line, so that it can be taken off by itself (and stays off)
        const own='problem|'+p.id+'|'+m, line=p.people.length>1 ? own : p.people[0].line;
        if(counts(line) && counts(own)) for(const d of mostOf(lists)) if(works(m,d.date)) add(m,{line,date:d.date,cost:d.cost*problemManager,label:what(d)+' (as the manager)',...state,...back(d,problemManager)});
      }
    }
  }
  return out;
}

export function responseFacts({events,lines,members,asks=[],messages=[],acks=[],users=[]},{now,works,counts,clock=null}) {
  const out=new Map(), marks=grouped(events,e=>e.person_id+'/'+e.subject);
  const add=(person,part,line,label,start,done,closed=null,scored=responseScore)=>{
    if(!counts(line)) return;
    let zero=false;
    for(const day of responseDays(person,start,done,closed==null ? now : Math.min(now,closed),works,scored,clock)) {
      // By the rule from answersStart on: down to zero, and then one more zero on every further workday on which it still waited.
      const again=scored===answerScore && zero && (closed==null ? day.pending : day.date!==etDay(closed));
      if(day.minutes>=480) zero=true;
      if(!out.has(person)) out.set(person,[]);
      out.get(person).push({line,part,label,...day,...(closed==null ? {} : {pending:false}),...(again ? {again} : {})});
    }
  };
  // 48 hours without an answer: the manager of that person loses too, when the message went to the manager as well. Once for a message, however
  // many of the manager's people did not answer it; on the workday the 48 hours were over, and on every further workday it still waited.
  // Never for somebody who loses nothing (on vacation, or answered within one work hour after days off).
  const managerToo=(person,pair,first,answered,closed)=>{
    const due=first.at+answerLateHours*3600000, ended=answered??closed, end=Math.min(ended??now,now);
    if(end<=due || !counts('answer|'+first.id+'|'+person)) return;
    if(!responseDays(person,first.at,answered,Math.min(closed??now,now),works,answerScore,clock).some(d=>d.score<100)) return;
    const who=users.find(u=>u.id===person)??{id:person};
    for(const m of users) {
      const line='answer48|'+first.id+'|'+m.id;
      if(m.role==='super_admin' || m.id===first.from || !pair.some(x=>x.person_id===m.id) || !managesPerson(m,who) || !counts(line)) continue;
      if(!out.has(m.id)) out.set(m.id,[]);
      const rows=out.get(m.id);
      let hit=false;
      for(let date=etDay(due);date<=etDay(now);date=shift(date,1)) {
        if(!works(m.id,date)) continue;
        if(hit && ended!=null && date>=etDay(ended)) break;
        const had=rows.find(r=>r.line===line && r.date===date);
        if(had) had.pending||=ended==null;
        else rows.push({line,part:'messages',label:'A message to your team not answered for '+answerLateHours+' hours (as the manager)',date,minutes:null,score:0,weight:answerManager,pending:ended==null,...(hit ? {again:true} : {})});
        hit=true;
      }
    }
  };
  const chats=grouped(lines,l=>l.chat_id);
  for(const [chat,pair] of grouped(members,m=>m.chat_id)) {
    const acked=pair.flatMap(m=>(marks.get(m.person_id+'/CHAT:'+chat)||[]).filter(e=>e.kind==='chat_acked'));
    answersOwed(chats.get(chat)||[],pair.map(m=>m.person_id),acked,(person,first,answered,closed)=>{
      managerToo(person,pair,first,answered,closed);
      add(person,'messages','answer|'+first.id+'|'+person,closed==null ? 'Message answered' : 'Conversation closed without an answer',first.at,answered,closed,answerScore);
    });
    // Sent before answersStart: opening it was enough, and only between two people.
    // One read per turn, including messages acknowledged separately. Closing a chat never marks it read.
    if(pair.length!==2) continue;
    let previous=null;
    for(const l of chats.get(chat)||[]) {
      if(l.kind==='closed') { previous=null; continue; }
      if(l.kind!=='text' || !pair.some(m=>m.person_id===l.person_id)) continue;
      const recipient=pair.find(m=>m.person_id!==l.person_id);
      if(!recipient) continue;
      const person=recipient.person_id, id=Number(l.id), start=at(l);
      if(etDay(start)>=answersStart) continue;
      if(previous?.sender===l.person_id && start<=previous.until) continue;
      const receipts=marks.get(person+'/CHAT:'+chat)||[];
      const seen=receipts.find(e=>at(e)>=start && (
        (e.kind==='chat_opened' && Number(e.from_line)<id && Number(e.line)>=id) ||
        (e.kind==='chat_acked' && Number(e.line)===id)));
      const read=Number(recipient.read_line_id??0);
      // A later read pointer alone cannot tell when an earlier line was read.
      if(!seen && read>id) { previous=null; continue; }
      const opened=seen ? at(seen) : read===id ? Date.parse(recipient.read_at) : null;
      if(opened!=null && !Number.isFinite(opened)) continue;
      add(person,'messages','read|'+id,'Message opened or acknowledged',start,opened);
      previous={sender:l.person_id,until:opened??Infinity};
    }
  }

  // The clock starts when it was sent, opened or not: no answer must never cost less than a late one (the owner's rule of 25 December 2026).
  // A draft question can only be answered by an owner. It runs for each of them until one answers, and then only for the one who did.
  // Closed without an answer: the clock stops there and never earns credit.
  const owners=users.filter(u=>u.role==='super_admin').map(u=>u.id);
  for(const a of asks) {
    const answered=a.answered_at ? Date.parse(a.answered_at) : null, closed=answered==null && a.closed_at ? Date.parse(a.closed_at) : null;
    for(const person of answered==null ? owners.filter(id=>id!==a.asked_by) : [a.answered_by])
      add(person,'alerts','ask|'+a.id+'|'+person,closed==null ? 'Draft question answered' : 'Draft question closed without an answer',Date.parse(a.asked_at),answered,closed);
  }
  // A message the owner took off the screen can no longer be acknowledged. Those who had acknowledged it keep their result.
  for(const m of messages) {
    const acked=new Map();
    for(const k of acks) if(k.announcement_id===m.id) acked.set(k.user_id,Math.min(acked.get(k.user_id)??Infinity,Date.parse(k.acked_at)));
    for(const person of teamMessageRecipients({...m,active:true},users)) {
      if(m.active===false && !acked.has(person)) continue;
      const joined=Date.parse(users.find(u=>u.id===person)?.created_at);
      const start=Math.max(Date.parse(m.created_at),joined||0);
      add(person,'messages','team|'+m.id+'|'+person,'Team message acknowledged',start,acked.get(person)??null,null,etDay(start)>=answersStart ? answerScore : responseScore);
    }
  }
  return out;
}
