// v55.83-AND — Max 31 Dec 2026: only he sees scores. The HR Report shows a manager what each person did, without the older score from 0 to 100.
const fs=require('fs'), path=require('path'), Module=require('module'), root=path.join(__dirname,'..');
require('sucrase/register');
let bad=0; const ok=(name,yes)=>{ console.log((yes?'PASS ':'FAIL ')+name); if(!yes) bad++; };

(async()=>{
  // The written review: the words that go to the writer hold no score, whoever asks for it but a super admin.
  let superAdmin=false, sent='';
  const load=Module._load;
  Module._load=function(name,...rest){
    if(/route-guards$/.test(name)) return {requirePermission:async()=>({userId:'u1',superAdmin}),guardFail:()=>Response.json({},{status:403})};
    return load.call(this,name,...rest);
  };
  const before=[global.fetch,process.env.ANTHROPIC_API_KEY]; process.env.ANTHROPIC_API_KEY='test';
  global.fetch=async(u,o)=>{ sent=JSON.stringify(JSON.parse(o.body)); return Response.json({content:[{type:'text',text:'SUMMARY'}]}); };
  try {
    const {POST}=require(path.join(root,'src/app/api/hr-report/review/route.js'));
    const ask=()=>POST(new Request('http://hub.test/api/hr-report/review',{method:'POST',body:JSON.stringify({name:'Dana',period:'30d',metrics:{ticketsClosed:4,ticketsCreated:2,avgHoursPerDay:7.35,presentDays:21,workingDays:25},deltas:{},
      score:{score:8641,activity:8642,timeliness:8643,presence:8644,quality:8645,reliability:8646,productivity:8647},teamAverage:{ticketsClosed:3,score:8648,productivity:8649,timeliness:8650,engagement:8651}})}));
    await ask();
    ok('manager: the review is written from the counts',/Closed: 4/.test(sent) && /TICKET ACTIVITY/.test(sent));
    ok('manager: no score reaches the review, even when the browser sends one',!/86[45]\d/.test(sent) && !/SCORES/.test(sent) && !/Overall:/.test(sent));
    ok('manager: no hours of anybody in the review',!/7\.35/.test(sent) && !/PRESENCE/.test(sent) && /CALENDAR/.test(sent));
    superAdmin=true; await ask();
    ok('super admin: the review still has the hours',/7\.35/.test(sent) && /PRESENCE/.test(sent));
    ok('super admin: the review still has the scores',/8641/.test(sent) && /8648/.test(sent) && /SCORES/.test(sent));
  } finally { Module._load=load; global.fetch=before[0]; if(before[1]===undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY=before[1]; }

  // The screen: every place with a score hangs on the same word.
  const s=fs.readFileSync(path.join(root,'src/components/HRReport.jsx'),'utf8').split('\r\n').join('\n');
  ok('screen: only a super admin has scores',/const scored = isSuperAdmin;/.test(s));
  ok('screen: no score is worked out for anybody else',/scored \? calcScore\(r\.current, currentMetrics\) : null/.test(s) && s.split('calcScore(').length===2);
  ok('screen: the sorting by score and the team averages are left out',/\{scored && <div className="flex flex-wrap gap-2 mb-4 items-center">/.test(s) && /\{scored && teamAvg && \(/.test(s));
  ok('screen: the big number and “Why this score?” are left out',/\{scored && <div className=\{'text-3xl/.test(s) && /scored \? '▾ Why this score\?' : '▾ Show more'/.test(s));
  ok('screen: no hours for a manager here',/\{scored && m\.presenceRatePct/.test(s) && /\{scored && m\.avgHoursPerDay/.test(s) && /title="Presence" rows=\{!scored \? \[\] : \[/.test(s));
  ok('screen: a manager has the people by name',/sort === 'name' \|\| !scored/.test(s));
  console.log(bad ? bad+' failed' : 'ALL PASS'); process.exitCode=bad ? 1 : 0;
})();
