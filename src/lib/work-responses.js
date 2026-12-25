// Grade only dated evidence. The client receives minutes and generic labels, never message content or counterparties.
import { qualityStart, dayStart, etDay } from './work-quality';
import { shift } from './supervisor-time';
import { teamMessageRecipients } from './phone-alerts';

export function responseScore(minutes,pending=false) {
  if(pending && minutes<=60) return null;
  if(minutes<=15) return 100;
  if(minutes<=60) return 100-(minutes-15)/3;
  return Math.max(0,85*(480-minutes)/420);
}

// Preserve each day's position so a later action cannot improve last week's report.
// qualityPeriod uses the last observation per line within the selected period.
export function responseDays(person,start,done,now,works) {
  if(!(start>=dayStart(qualityStart) && start<=now) || (done!=null && !(done>=start))) return [];
  const end=Math.min(done??now,now), rows=[];
  let elapsed=0;
  for(let date=etDay(start);date<=etDay(end);date=shift(date,1)) {
    const pending=done==null || done>now || date!==etDay(done);
    const midnight=dayStart(date);
    const minutes=works(person,date) ? Math.max(0,Math.min(end,midnight+17*3600000)-Math.max(start,midnight+9*3600000))/60000 : 0;
    elapsed+=minutes;
    const score=responseScore(elapsed,pending);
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

export function responseFacts({events,lines,members,asks=[],messages=[],acks=[],users=[]},{now,works,counts}) {
  const out=new Map(), marks=grouped(events,e=>e.person_id+'/'+e.subject);
  const add=(person,part,line,label,start,done,closed=null)=>{
    if(!counts(line)) return;
    for(const day of responseDays(person,start,done,closed==null ? now : Math.min(now,closed),works)) {
      if(!out.has(person)) out.set(person,[]);
      out.get(person).push({line,part,label,...day,...(closed==null ? {} : {pending:false})});
    }
  };
  const chats=grouped(lines,l=>l.chat_id);
  for(const [chat,pair] of grouped(members,m=>m.chat_id)) {
    if(pair.length!==2) continue;
    // One read per turn, including messages acknowledged separately. Closing a chat never marks it read.
    let previous=null;
    for(const l of chats.get(chat)||[]) {
      if(l.kind==='closed') { previous=null; continue; }
      if(l.kind!=='text' || !pair.some(m=>m.person_id===l.person_id)) continue;
      const recipient=pair.find(m=>m.person_id!==l.person_id);
      if(!recipient) continue;
      const person=recipient.person_id, id=Number(l.id), start=at(l);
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
      add(person,'messages','team|'+m.id+'|'+person,'Team message acknowledged',Math.max(Date.parse(m.created_at),joined||0),acked.get(person)??null);
    }
  }
  return out;
}
