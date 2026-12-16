const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {transform} = require('sucrase');
require('sucrase/register');
const env = {VERCEL_ENV:'production',CRON_SECRET:'test-value-for-schedule',RESEND_API_KEY:'fake',SUPABASE_SERVICE_ROLE_KEY:'fake',NEXT_PUBLIC_SUPABASE_URL:'fake'};
const job = {id:'test',token:'token',email:'only@hub.test',items:[{number:'TKT-0000',title:'Review',status:'New'}]};
const calls = [];
const scheduled = JSON.parse(fs.readFileSync('vercel.json','utf8')).crons.filter(c=>c.path==='/api/ticket-notifications');
assert.equal(scheduled.length,1);
let queue = [job], update;
const db = {
  async rpc(name,args) {
    calls.push([name,args]);
    if (name==='claim_ticket_mail_23') return {data:queue.shift()};
    assert.equal(name,'finish_ticket_mail_23');
    assert.equal(args.p_id,job.id);
    assert.equal(args.p_token,job.token);
    return {data:true};
  },
  from(table){
    assert.equal(table,'ticket_reassignment_mail_23');
    return {eq(){return this},lt(){return this},lte(){return this},order(){return this},select(){return this},
      limit(){return {data:[{id:'old',provider_id:'abc',delivery_checks:1}]}},
      update(values){update=values; return this}};
  }
};
const fakeFetch = async (url,options) => {
  if(options.method==='GET') return Response.json({id:'abc',last_event:'delivered'});
  assert.equal(JSON.parse(options.body).to,job.email);
  return Response.json({id:'xyz'});
};
const route = {};
const stubs = {
  '../../../lib/route-guards':require('../src/lib/route-guards'),
  '../../../lib/no-store-db':{createNoStoreClient:()=>db},
  '../../../lib/ticket-notifications':{
    sendTicketMail:(job,env)=>require('../src/lib/ticket-notifications').sendTicketMail(job,env,fakeFetch),
    readTicketReceipt:(id,env)=>require('../src/lib/ticket-notifications').readTicketReceipt(id,env,fakeFetch)
  }
};
const source=fs.readFileSync('src/app/api/ticket-notifications/route.js','utf8');
vm.runInNewContext(transform(source,{transforms:['imports']}).code,{
  exports:route,require:name=>stubs[name],process:{env},Response,setTimeout:fn=>fn()
});
const request=auth=>new Request('https://hub.test/api/ticket-notifications?recipient=ignored@hub.test',{headers:{authorization:'Bearer '+auth}});
(async()=>{
  assert.equal((await route.GET(request('wrong'))).status,401);
  env.VERCEL_ENV='preview';
  assert.equal((await route.GET(request(env.CRON_SECRET))).status,403);
  assert.equal(calls.length,0);
  env.VERCEL_ENV='production';
  const response=await route.GET(request(env.CRON_SECRET));
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await response.json(),{ok:true,counts:{sent:1,retry:0,failed:0,checked:1}});
  assert.equal(calls.length,3);
  assert.equal(calls[1][1].p_provider,'xyz');
  assert.equal(calls[1][1].p_outcome,'sent');
  assert.equal(update.delivery,'delivered');
  assert.equal(update.delivery_checks,5);
  console.log('Worker authentication, schedule, recipient, receipt, redaction and acknowledgement OK');
})().catch(e=>{console.error(e);process.exitCode=1});
