// Grade only dated evidence. The client receives minutes and generic labels, never message content or counterparties.
import { qualityStart, dayStart, etDay } from './work-quality';
import { shift } from './supervisor-time';
import { alertSubject, taskPush } from './phone-alerts';

export function responseScore(minutes,pending=false) {
  if(pending && minutes<=60) return null;
  if(minutes<=15) return 100;
  if(minutes<=60) return 100-(minutes-15)/3;
  return Math.max(0,85*(480-minutes)/420);
}

// Preserve each day's position so a later reply cannot improve last week's report.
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

export function responseFacts({events,lines,members,signatures=[],asks=[],acks=[]},{now,works,tickets,items,counts}) {
  const out=new Map(), marks=grouped(events,e=>e.person_id+'/'+e.subject);
  const add=(person,part,line,label,start,done)=>{
    if(!counts(line)) return;
    for(const day of responseDays(person,start,done,now,works)) {
      if(!out.has(person)) out.set(person,[]);
      out.get(person).push({line,part,label,...day});
    }
  };
  const chats=grouped(lines,l=>l.chat_id);
  for(const [chat,pair] of grouped(members,m=>m.chat_id)) {
    if(pair.length!==2) continue;
    // One reply opportunity per turn, even if the sender writes several consecutive lines.
    let first=null;
    const finish=reply=>{
      const recipient=pair.find(m=>m.person_id!==first.person_id);
      if(!recipient || !pair.some(m=>m.person_id===first.person_id)) return;
      const person=recipient.person_id, id=Number(first.id), start=at(first);
      const seen=(marks.get(person+'/CHAT:'+chat)||[]).find(e=>
        (e.kind==='chat_opened' && Number(e.from_line)<id && Number(e.line)>=id) ||
        (e.kind==='chat_acked' && Number(e.line)===id));
      const read=Number(recipient.read_line_id), opened=seen ? at(seen) : read===id ? Date.parse(recipient.read_at) : null;
      if(opened!=null || (!reply && read<id)) add(person,'messages','read|'+id,'Message opened or acknowledged',start,opened);
      add(person,'messages','reply|'+id,'Direct reply',start,reply ? at(reply) : null);
    };
    for(const l of chats.get(chat)||[]) {
      if(l.kind==='closed') { first=null; continue; }
      if(l.kind!=='text' || l.person_id===first?.person_id) continue;
      if(first) finish(l);
      first=l;
    }
    if(first) finish(null);
  }

  const taskMap=new Map();
  const hasTaskAlerts=events.some(e=>e.kind==='rang' && e.subject?.startsWith('TASK:'));
  if(hasTaskAlerts) for(const i of items) if(i.start!=null && counts(i.line)) {
    const subject=alertSubject(taskPush('task_late',i,'',0));
    taskMap.set(subject,i);
  }
  for(const group of marks.values()) {
    let through=-Infinity;
    for(const e of group) {
      if(e.kind!=='rang' || !e.subject || at(e)<=through) continue;
      const person=e.person_id, id=e.subject.split(':')[1], what=e.what;
      const opened=group.find(m=>m.kind==='opened' && Number(m.rang)===Number(e.id));
      const receipt=group.find(m=>m.ring && m.ring===e.ring && ['reached','tapped'].includes(m.kind));
      // The push service accepting a send does not prove the recipient got it.
      const start=Math.min(receipt ? at(receipt) : Infinity,opened ? at(opened) : Infinity);
      if(!Number.isFinite(start) || start>now) continue;
      let label,done=null;
      if(['ticket_reply','ticket_assigned'].includes(what)) {
        const t=tickets.get(id), state=t?.history.findLast(s=>s.at<=at(e));
        if(!state || state.owner!==person || state.phase==='closed' || !counts('ticket|'+t.number)) continue;
        const removed=t.history.find(s=>s.at>at(e) && (s.owner!==person || s.phase==='closed'));
        done=t.actions.filter(a=>a.person===person && a.at>=at(e)).sort((a,b)=>a.at-b.at)[0]?.at;
        if(removed && (done==null || done>removed.at+5000)) continue;
        label='Ticket update';
      } else if(['task_started','task_due_soon'].includes(what)) {
        const item=taskMap.get(e.subject);
        if(!item || !item.rule.people.some(p=>p.id===person)) continue;
        done=item.done;
        label='Assigned task completed';
      } else if(what==='wire_sign_1' || what==='wire_sign_2') {
        const wire=signatures.find(w=>w.id===id), field=what==='wire_sign_1'?'signoff1':'signoff2';
        if(!wire || wire.cancelled_at || wire.reversed_at || (wire[field+'_by'] && wire[field+'_by']!==person)) continue;
        if(wire[field+'_at']) done=Date.parse(wire[field+'_at']);
        label='Wire signed';
      } else if(what==='preload_ask') {
        const ask=asks.find(a=>String(a.order_id)===id && Date.parse(a.asked_at)<=at(e));
        if(!ask || (ask.closed_at && !ask.answered_at) || (ask.answered_by && ask.answered_by!==person)) continue;
        if(ask.answered_at) done=Date.parse(ask.answered_at);
        label='Draft question answered';
      } else if(what==='team_message') {
        const ack=acks.find(a=>a.announcement_id===id && a.user_id===person);
        if(ack) done=Date.parse(ack.acked_at);
        label='Team message acknowledged';
      } else continue; // tests, copies, list reminders and informational notices have no assigned action
      if(done!=null && !(done>=start)) continue;
      through=done??Infinity;
      add(person,what==='team_message'?'messages':'alerts','alert|'+e.id,label,start,done);
    }
  }
  return out;
}
