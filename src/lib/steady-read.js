// How the attendance and grade screens ask for their numbers, so that they never pile up on the database.
//   inTurn        long readings of one window go one after the other, the most needed one first
//   keepReading   the next reading starts only after the last one was answered. A failed one is tried again by itself, later each time
//   latestOf      which numbers are on the screen, and since when, while a newer reading did not come through
export const LIVE=30000;                                             // a day that is still running
export const SLOW=60000;                                             // the work counts
const AGAIN=[5000,15000,30000,60000], PATIENCE=60000;
export const againIn=fails=>AGAIN[Math.min(Math.max(fails,1),AGAIN.length)-1];

const line=[];
let busy=false;
async function next() {
  if(busy || !line.length) return;
  busy=true;
  line.sort((a,b)=>a.rank-b.rank);
  const {task,gone,done,fail}=line.shift();
  let timer;
  // An answer that never comes must not keep everybody else waiting.
  const late=new Promise((_,no)=>{ timer=setTimeout(()=>no(Error('No answer')),PATIENCE); });
  try { done(gone?.() ? undefined : await Promise.race([task(),late])); } catch(error) { fail(error); }
  clearTimeout(timer);
  busy=false;
  next();
}
// gone() = true: nobody waits for this one any more, so it is not asked at all.
export const inTurn=(task,{rank=1,gone}={})=>new Promise((done,fail)=>{ line.push({task,rank,gone,done,fail}); setTimeout(next,0); });

// every = milliseconds between an answer and the next reading. null = closed days: read once, again only when somebody presses Refresh.
// A refusal (no sign-in, no access) is not tried again. A page nobody looks at does not read. It goes on when somebody looks again.
export function keepReading({read,every=null,at=0,onData,onFail,page=globalThis.document}) {
  let timer=null, reading=false, over=false, fails=0, refused=false;
  const wait=()=>refused ? null : fails ? againIn(fails) : at ? every : 0;
  const plan=ms=>{ clearTimeout(timer); timer=ms==null || over ? null : setTimeout(go,ms); };
  async function go() {
    if(reading || over || page?.hidden) return;
    reading=true; clearTimeout(timer);
    try {
      const data=await read(()=>over);
      if(!over) { fails=0; at=Date.now(); onData(data,at); }
    } catch(error) {
      if(!over) { fails++; refused=[401,403].includes(error?.status); onFail(error,fails); }
    }
    reading=false;
    plan(wait());
  }
  const looked=()=>{ if(!page.hidden && !reading && (fails ? !refused : !at || (every!=null && Date.now()-at>=every))) go(); };
  page?.addEventListener('visibilitychange',looked);
  if(!at || (every!=null && Date.now()-at>=every)) go(); else plan(every==null ? null : every-(Date.now()-at));
  return ()=>{ over=true; clearTimeout(timer); page?.removeEventListener('visibilitychange',looked); };
}

// What the screen holds after a reading failed: the numbers from before with the word that they are not the newest. Without any = failed.
// No sign-in or no access any more (401, 403): the numbers from before leave the screen.
export const refusedBy=error=>[401,403].includes(error?.status);
export const latestOf=(before,params,error,fails)=>before?.params===params && before.at && !refusedBy(error) ? {...before,behind:true} : {params,failed:true,fails,refused:refusedBy(error),reason:error?.message};
