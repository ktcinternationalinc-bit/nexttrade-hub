'use client';

// The owner's tools for the tasks: who does what, the rules and people of each task, what waits for a yes. They stood above the older grade, which is no longer shown.
// The older grade itself, its data and its files stay where they are.
import { useRef, useState } from 'react';
import ActivityDifficulty from './ActivityDifficulty';
import WorkTasks from './WorkTasks';

export default function WorkTools({data:fresh,members,today,refresh}) {
  const [saved,setSaved]=useState([]);
  // One failed read keeps the last good list on the screen, and what the owner is typing.
  const good=useRef(null);
  if(fresh?.scope && !fresh.qualityFailed) good.current=fresh;
  const data=fresh.scope && !fresh.qualityFailed ? fresh : !fresh.refused && good.current || (fresh.scope ? fresh : null);
  if(!data?.fullTeam) return null;
  const last=(saved[0]?.version??0)>(data.history?.[0]?.version??0) ? saved[0] : data.history?.[0];
  async function saveOwners(ratings,version,owners,coOwners) {
    const {supabase}=await import('../lib/supabase');
    const {data:session}=await supabase.auth.getSession();
    if(!session?.session?.access_token) throw Error('Sign in again to save.');
    const res=await fetch('/api/session-activity?work=1',{method:'PATCH',headers:{Authorization:'Bearer '+session.session.access_token,'Content-Type':'application/json'},body:JSON.stringify({ratings,version,owners,coOwners}),cache:'no-store'});
    const result=await res.json();
    if(Array.isArray(result.history)) setSaved(result.history);
    if(!res.ok || !result.history?.length) throw Error(result.error||'The save could not be confirmed. Refresh and check the list.');
  }
  return <section aria-label="Tasks and rules" style={{margin:'16px 0 0'}}>
    <h4 style={{fontSize:17,fontWeight:750,margin:'0 0 4px'}}>Tasks and who does them</h4>
    <ActivityDifficulty effort={false} coOwners={last?.co_owners??{}} owners={last?.owners??{}} members={members} ratings={last?.ratings??{}} version={String(last?.version??0)} onSave={saveOwners}/>
    {data.quality?.tasks && <WorkTasks rate={false} quality={data.quality} members={members} today={today} refresh={refresh}/>}
  </section>;
}
