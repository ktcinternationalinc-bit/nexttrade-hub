// The days of everybody since the first sign-in. Several screens need the same list within a few seconds: the attendance table, the work counts and the grades.
// It is read once and shared. Two readings of the same list never run at the same time on one server.
const keptFor=15000, kept=new Map();
async function read(db,reporter) {
  const {data,error}=await db.rpc('session_supervisor_summary_30',{p_reporter:reporter});
  if(error || !Array.isArray(data)) throw error || Error('Attendance unavailable');
  return data;
}
// since = somebody saved something or pressed Refresh at that moment: only a reading that started later counts.
export async function attendanceSummary(db,reporter=null,{since=0,env=process.env.VERCEL_ENV}={}) {
  if(!env) return read(db,reporter);
  const key=reporter||'everybody', good=t=>t && t.from>=since && (t.running || Date.now()-t.until<keptFor);
  let turn=kept.get(key);
  while(turn?.running && !good(turn)) { await turn.answer.catch(()=>{}); turn=kept.get(key); }
  if(!good(turn)) {
    turn={from:Date.now(),running:true};
    turn.answer=read(db,reporter).finally(()=>{ turn.running=false; turn.until=Date.now(); });
    kept.set(key,turn);
    turn.answer.catch(()=>{ if(kept.get(key)===turn) kept.delete(key); });   // a failed reading is tried again at once
  }
  // Every screen writes its own times and marks into the days, so each one gets its own copy.
  return structuredClone(await turn.answer);
}
// The page says how many milliseconds ago the button was pressed. Nothing, or nonsense = no wish.
export function pressedAt(ago,now=Date.now()) {
  if(ago==null || !/^\d{1,6}$/.test(ago)) return 0;
  return now-Math.min(Number(ago),120000);
}
