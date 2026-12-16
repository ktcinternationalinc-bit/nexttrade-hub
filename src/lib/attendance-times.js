import { etDateStr } from './et-time';
import { rolloutDate, shift, minuteET } from './supervisor-time';

// Only enrich dates and users already returned by the authorized attendance report.
// Never convert a last-seen ping, a midnight boundary or a duration into a logout.
export function addSessionTimes(members,sessions,from,to,legacy=false,now=new Date()) {
  const today=etDateStr(now);
  const index=new Map(members.map(m=>[m.id,new Map(m.days.filter(d=>(d.idle==null)===legacy &&
    d.date>=from && d.date<=to).map(d=>[d.date,d]))]));
  for(const s of sessions) {
    const days=index.get(s.user_id);
    if(!days || s.logout_reason==='presence_duplicate') continue;
    const start=Date.parse(s.login_at), end=Date.parse(s.logout_at);
    if(!Number.isFinite(start)) continue;
    const first=etDateStr(new Date(start));
    const closed=Number.isFinite(end) && end>=start;
    const last=closed?etDateStr(new Date(end)):legacy?first:today;
    for(let date=first<from?from:first;date<=last && date<=to;date=shift(date,1)) {
      const day=days.get(date);
      if(!day || (legacy && s.date!==date)) continue;
      const t=day.times??={};
      if(first<date) t.overnight=true;
      else if(t.first==null || start<t.first) t.first=start;
      if(date<last) t.continues=true;
      else if(!closed) {
        if(legacy) t.unknown=true;
        else t.open=true;
      } else if(t.final==null || end>t.final) {
        t.final=end;
        t.automatic=s.logout_reason==='auto_timeout';
      }
    }
  }
  for(const days of index.values()) for(const {times:t} of days.values()) {
    if(t && (t.open || t.unknown || t.continues)) {
      delete t.final;
      delete t.automatic;
    }
  }
  for(const days of index.values()) {
    const t=days.get(today)?.times;
    if(t) { t.today=true; t.asOfMinute=minuteET(now); }
  }
}

export async function loadSessionTimes(db,members,reporter,from,to) {
  async function read(legacy,ids) {
    if(!ids.length) return;
    const rows=[];
    for(let offset=0;;offset+=1000) {
      const query=legacy ? db.from('user_sessions')
        .select('user_id,date,login_at,logout_at,logout_reason').in('user_id',ids)
        .gte('date',from).lte('date',to).order('id') :
        db.rpc('session_activity_log',{p_from:from<rolloutDate?rolloutDate:from,p_to:to,p_reporter:reporter})
          .select('user_id,login_at,logout_at,logout_reason');
      const {data,error}=await query.range(offset,offset+999);
      if(error || !Array.isArray(data)) throw Error('Session times unavailable');
      rows.push(...data);
      if(data.length<1000) break;
    }
    addSessionTimes(members,rows,from,to,legacy);
  }
  const results=await Promise.allSettled([false,true].map(legacy=>{
    const ids=members.filter(m=>m.days.some(d=>d.date>=from && d.date<=to &&
      (d.idle==null)===legacy)).map(m=>m.id);
    return read(legacy,ids);
  }));
  return results.every(r=>r.status==='fulfilled');
}
