import { labels, teamActivities } from './work-grades';

function personalOwners(owners) {
  return Object.fromEntries(Object.entries(owners||{}).filter(([key])=>!teamActivities.includes(key)));
}

function validRatings(ratings) {
  return ratings && typeof ratings==='object' && !Array.isArray(ratings) &&
    Object.entries(ratings).every(([k,v])=>Object.hasOwn(labels,k) && Number.isInteger(v) && v>=1 && v<=10);
}

// Only the last snapshot per Eastern day is used. Do not return editor IDs.
export async function readDifficulty(db,includeOwners=true) {
  const days=new Map();
  let top;
  for(let i=0;;i+=500) {
    let q=db.from('work_difficulty_versions').select(includeOwners?'version,effective,ratings,owners,co_owners':'version,effective,ratings').order('version',{ascending:false});
    if(top) q=q.lte('version',top);
    const {data,error}=await q.range(i,i+499);
    if(error || !Array.isArray(data)) throw Error('Rating history unavailable');
    for(const item of data) {
      if(!validRatings(item.ratings)) throw Error('Invalid ratings');
      if(!top) top=item.version;
      if(!days.has(item.effective)) days.set(item.effective,includeOwners ?
        {...item,owners:personalOwners(item.owners),co_owners:personalOwners(item.co_owners)} : item);
    }
    if(data.length<500) return [...days.values()];
  }
}

export async function updateDifficulty(db,profile,body) {
  if(profile?.role!=='super_admin' || profile.active!==true) return {status:403,error:'Super admin access required.'};
  if(typeof body?.version!=='string' || !/^(0|[1-9]\d{0,8})$/.test(body.version) || !validRatings(body.ratings))
    return {status:400,error:'Choose a whole number from 1 to 10 for each rated activity.'};
  const version=Number(body.version);
  const current=await readDifficulty(db);
  const stale={status:409,error:'The ratings changed. Reload the latest list before saving.'};
  if((current[0]?.version??0)!==version) return {...stale,history:current};
  // Older open tabs that can only edit ratings must preserve assignment choices.
  const owners=body.owners===undefined ? (current[0]?.owners??{}) : body.owners;
  if(teamActivities.some(k=>Object.hasOwn(owners??{},k) || Object.hasOwn(body.coOwners??{},k)))
    return {status:400,error:'Tickets, tasks and approvals belong to the whole team. Refresh the checklist to save difficulty ratings.'};
  if(!owners || typeof owners!=='object' || Array.isArray(owners) ||
    !Object.entries(owners).every(([key,id])=>Object.hasOwn(labels,key) && typeof id==='string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))
    return {status:400,error:'Select a team member or leave the owner blank.'};
  const joint=body.coOwners===undefined ? (current[0]?.co_owners??{}) : body.coOwners;
  if(!joint || typeof joint!=='object' || Array.isArray(joint) ||
    !Object.entries(joint).every(([key,id])=>Object.hasOwn(labels,key) && key!=='order_status' && owners[key] &&
      owners[key]!==id && typeof id==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)))
    return {status:400,error:'Choose two different people to share an activity. Order stages has one owner.'};
  const changed=[...Object.entries(owners).filter(([k,id])=>current[0]?.owners?.[k]!==id),
    ...Object.entries(joint).filter(([k,id])=>current[0]?.co_owners?.[k]!==id)].map(([,id])=>id);
  if(changed.length) {
    const {data,error}=await db.from('users').select('id').eq('active',true).in('id',[...new Set(changed)]);
    if(error || !data) throw Error('Team unavailable');
    if(changed.some(id=>!data.some(u=>u.id===id))) return {status:400,error:'Choose an active team member.'};
  }
  // Two editors using the same version contend for the same primary key.
  const {data,error}=await db.from('work_difficulty_versions')
    .insert({version:version+1,ratings:body.ratings,owners,co_owners:joint,changed_by:profile.id})
    .select('version,effective,ratings,owners,co_owners').single();
  if(error?.code==='23505') return {...stale,history:await readDifficulty(db)};
  if(error || !data) throw Error('Unable to save difficulty');
  return {status:200,history:[data,...current.filter(h=>h.effective!==data.effective)]};
}
