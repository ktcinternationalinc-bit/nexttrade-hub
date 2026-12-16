const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
require('sucrase/register');
const React=global.React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {updateDifficulty,readDifficulty}=require('../src/lib/work-difficulty');
const {ratingsOn,labels,workReport,rounded}=require('../src/lib/work-grades');
const Panel=require('../src/components/WorkGrades').default;
const day='2026-12-15',id='efeb6059-9011-46bb-8c9b-c4daa049e698';
const who={id,active:true,role:'super_admin'},rows=[];
let effective=day,conflict=false;
const db={
  from(name){
    if(name==='users') return {select(){return this},eq(){return this},in(){return {data:[{id},{id:'efeb6059-9011-46bb-8c9b-c4daa049e690'}]}}};
    assert.equal(name,'work_difficulty_versions');
    return {
      select(cols){assert.equal(cols,'version,effective,ratings,owners,co_owners');return this},
      order(){return this},lte(){return this},range(a,b){return {data:rows.slice(a,b+1)}},
      insert({version,ratings,owners,co_owners,changed_by}){assert.equal(changed_by,id);this.newRow={version,ratings,effective,owners,co_owners};return this},
      single(){if(conflict) return {error:{code:'23505'}};rows.unshift(this.newRow);return {data:this.newRow}}
    }
  }
};
function render(admin,history){
 const data={warehouse:true,hub:true,fullTeam:admin,history,scope:[id],incomplete:[],rows:[{person:id,date:day,n:3,kind:'scan_out',source:'warehouse'}]};
 return renderToStaticMarkup(React.createElement(Panel,{data,report:[{id,days:[]}],members:[{id,score:{points:60}}],today:day,from:day,to:day}));
}
async function main(){
 const initial={version:'0',ratings:{scan_out:10,wire_sent:1}};
 for(const profile of [null,{...who,role:'team'},{...who,role:'admin'},{...who,active:false}])
   assert.equal((await updateDifficulty(db,profile,initial)).status,403);
 for(const bad of [[],null,0,11,2.5,'3',true,undefined]) assert.equal((await updateDifficulty(db,who,{version:'0',ratings:{scan_out:bad}})).status,400);
 for(const ratings of [[],null,{anything:5},{accuracy_fail:1},{constructor:2}]) assert.equal((await updateDifficulty(db,who,{version:'0',ratings})).status,400);
 assert.equal(rows.length,0);
 for(const badOwner of [{ticket_action:'inactive'},{not_real:id},{order_status:'00000000-0000-0000-0000-000000000000'},null,[]]) {
   assert.equal((await updateDifficulty(db,who,{...initial,owners:badOwner})).status,400);
 }
 const other='efeb6059-9011-46bb-8c9b-c4daa049e690';
 for(const key of ['ticket_created','ticket_action','ticket_closed','work_feed_closed','approval']){
   for(const request of [{owners:{[key]:id}},{coOwners:{[key]:other}}]){
     const result=await updateDifficulty(db,who,{...initial,...request});
     assert.equal(result.status,400);
     assert.match(result.error,/whole team/);
   }
 }
 assert.equal(rows.length,0);
 for(const pair of [{owners:{},coOwners:{bill_validated:id}},
   {owners:{bill_validated:id},coOwners:{bill_validated:id}},
   {owners:{order_status:id},coOwners:{order_status:other}}]) {
   assert.equal((await updateDifficulty(db,who,{...initial,...pair})).status,400);
 }
 const saved=await updateDifficulty(db,who,{...initial,owners:{order_status:id,bill_validated:id},coOwners:{bill_validated:other}});
 assert.equal(saved.history[0].co_owners.bill_validated,other);
 assert.equal(saved.status,200);
 assert.deepEqual(ratingsOn(saved.history,day),initial.ratings);
 assert.deepEqual(ratingsOn(saved.history,'2026-12-14'),{});
 assert.equal((await updateDifficulty(db,who,initial)).status,409);
 conflict=true;
 assert.equal((await updateDifficulty(db,who,{...initial,version:'1'})).status,409);
 conflict=false;
 assert.equal(rows.length,1);
 const person={score:{points:60}},subject={id,days:[]};
 const lone=workReport(subject,person,[{person:id,date:day,n:3,kind:'scan_out',source:'warehouse'}],day,day,day,true,[],{history:saved.history});
 assert.deepEqual([lone.scores.productivity,lone.overall,lone.coverage],[75,66.9,65]);
 const dates=Array.from({length:6},(_,i)=>'2026-12-'+(10+i));
 const contrib=workReport({id,days:dates.map(date=>({date,logged:28800,active:27000}))},person,
    dates.map(date=>({date,person:id,n:10,kind:'category',source:'hub'})),day,day,day,true,
    [{date:day,person:id,kind:'category',base:10,peers:3,days:5}],{means:{[day]:37.5}});
 assert.equal(rounded(contrib.scores.productivity),85.8);
 const markup=render(true,saved.history);
 for(const value of ['Rate activity difficulty','30 difficulty points','75 so far','65% coverage','completed work only'])assert.ok(markup.includes(value),value);
 assert.ok(!render(false,saved.history).includes('Rate activity difficulty'));
 const same=await updateDifficulty(db,who,{version:'1',ratings:{scan_out:7}});
 assert.equal(same.history.length,1);assert.equal(same.history[0].owners.order_status,id);assert.equal(same.history[0].co_owners.bill_validated,other);
 effective='2026-12-16';
 const reset=await updateDifficulty(db,who,{version:'2',ratings:{},owners:{},coOwners:{}});
 assert.deepEqual(reset.history[0].owners,{});
 assert.deepEqual(reset.history,await readDifficulty(db));
 assert.equal(rows.length,3);
 assert.deepEqual(ratingsOn(reset.history,day),{scan_out:7});
 assert.deepEqual(ratingsOn(reset.history,effective),{});
 // Render the open checklist. Each kind must appear once with all ten scores and a reset option.
 const Checklist=require('../src/components/ActivityDifficulty').default;
 const orig=React.useState;let first=true;
 React.useState=v=>{const use=first;first=false;return orig(use?true:v)};
 let html;
 try{html=renderToStaticMarkup(React.createElement(Checklist,{ratings:initial.ratings,version:'1',counts:{}}))}finally{React.useState=orig}
 assert.equal((html.match(/<select /g)||[]).length,Object.keys(labels).length);
 assert.equal((html.match(/<option /g)||[]).length,Object.keys(labels).length*11);
 assert.ok(html.includes('Save ratings'));
 const source=fs.readFileSync('src/app/api/session-activity/route.js','utf8').replace(/^import .*\r?\n/gm,'').replace(/^export /gm,'');
 db.auth={getUser:async()=>({data:{user:{id,email:'example@example.com'}}})};
 let profile=who;
 db.rpc=async(name)=>{assert.equal(name,'session_activity_profile');return {data:[profile]}};
 const patch=vm.runInNewContext(source+'\nPATCH',{createClient:()=>db,updateDifficulty,Buffer,Request,Response,URL,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'url',SUPABASE_SERVICE_ROLE_KEY:'test'}}});
 const request=auth=>patch(new Request('https://example.com/api/session-activity?work=1',{method:'PATCH',headers:auth?{Authorization:'Bearer test.'+Buffer.from(JSON.stringify({sub:id,session_id:id})).toString('base64url')+'.test'}:{},body:JSON.stringify({...initial,version:'3'})}));
 assert.equal((await request(false)).status,401);
 profile={...who,role:'admin'};assert.equal((await request(true)).status,403);
 profile={...who,active:false};assert.equal((await request(true)).status,403);
 profile=who;assert.equal((await request(true)).status,200);
 assert.equal((await request(true)).status,409);
 console.log('PASS ratings and ownership editor, 56 activities, 1–10, authenticated super-admin writes, conflicts, history, specialist display');
}
main().catch(e=>{console.error(e);process.exitCode=1});
