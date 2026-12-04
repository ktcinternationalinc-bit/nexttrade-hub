// Disposable loopback PostgreSQL only. No hosted URL or existing cluster is accepted.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const { randomUUID, randomBytes } = require('node:crypto');
const { Client } = require('D:/GITHUB/_test-tools/epg/node_modules/pg');
require('sucrase/register');
const { canonicalPeriod, periodHash } = require('../src/lib/reporting-periods');
const bin = 'D:/GITHUB/_test-tools/epg/node_modules/@embedded-postgres/windows-x64/native/bin';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reporting-periods-pg-'));
const log = data => fs.appendFileSync(path.join(dir, 'postgres.log'), String(data));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function command(name,args) { return new Promise((resolve,reject) => {
  const child=spawn(path.join(bin,name+'.exe'),args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',log);child.stderr.on('data',log);child.once('error',reject);
  child.once('exit',code=>code===0?resolve():reject(new Error(name+' exit '+code)));
}); }
async function main() {
  const socket=net.createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  const data=path.join(dir,'data'), password=randomBytes(24).toString('hex'), pw=path.join(dir,'password');
  fs.writeFileSync(pw,password,{mode:0o600});
  const config={host:'127.0.0.1',port,database:'postgres',user:'postgres',password,connectionTimeoutMillis:1000};
  let server, admin, one, two;let passed=0;
  const connect=async()=>{const c=new Client(config);await c.connect();return c;};
  const check=async(name,fn)=>{await fn();console.log('PASS '+(++passed)+': '+name);};
  const run=async(c,p)=>(await c.query('select public.hub_reporting_period_transition($1::jsonb) result',[JSON.stringify(p)])).rows[0].result;
  function intent(month='2025-01',extra={}) {
    const document={schema_version:1,kind:'management_reporting_freeze',company:'KTC',currency:'USD',
      period:{month,from:month+'-01',to:new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10)},
      assurance:{reconciled_close:false,tax_ready:false,history_complete:false},report:{amount:null,source_ids:['synthetic-line']},reconciliation:{installed:false}};
    return {month,action:'freeze',request_id:randomUUID(),actor_auth_id:'11111111-1111-4111-8111-111111111111',
      expected_revision:0,reason:'Synthetic monthly management review',preview_hash:periodHash(document),
      document_text:canonicalPeriod({...document,capture_context:{atomic:false}}),...extra};
  }
  try {
    await command('initdb',['-D',data,'-U','postgres','--auth=scram-sha-256','--pwfile='+pw,'--encoding=UTF8','--locale=C']);
    server=spawn(path.join(bin,'postgres.exe'),['-D',data,'-h','127.0.0.1','-p',String(port)],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    server.stdout.on('data',log);server.stderr.on('data',log);
    for(let i=0;i<100&&!admin;i++){try{admin=await connect();}catch{await wait(100);}}
    assert(admin,'Native PostgreSQL did not start');console.log((await admin.query('select version()')).rows[0].version);
    await admin.query('create role anon; create role authenticated; create role service_role bypassrls; create table public.financial_sentinel(id int primary key, amount numeric); insert into public.financial_sentinel values(1,123.45)');
    const sql=fs.readFileSync(path.join(__dirname,'../sql/reporting-period-freeze.sql'),'utf8');
    await admin.query(sql);await admin.query(sql);
    one=await connect();two=await connect();for(const c of [one,two])await c.query("set role service_role;set statement_timeout='10s'");
    const original=intent(), frozen=await run(one,original);
    await check('freeze stores exact document, server timestamp and actor',async()=>{
      assert.equal(frozen.event.revision,1);assert.equal(frozen.event.document.report.amount,null);assert.equal(frozen.event.content_hash,periodHash(JSON.parse(original.document_text)));
      assert.equal(frozen.event.actor_auth_id,original.actor_auth_id);assert(frozen.event.recorded_at);
    });
    await check('exact request replay preserves immutable event',async()=>assert.deepEqual((await run(one,original)).event,frozen.event));
    await check('changed actor cannot replay another capture',async()=>await assert.rejects(run(one,{...original,actor_auth_id:randomUUID()}),e=>e.code==='PT409'));
    await check('freeze cannot overwrite a currently frozen period',async()=>await assert.rejects(run(one,intent('2025-01',{expected_revision:1})),e=>e.code==='PT409'));
    await check('short reopen reason rejected',async()=>await assert.rejects(run(one,intent('2025-01',{action:'reopen',expected_revision:1,reason:'oops',document_text:null,preview_hash:null})),e=>e.code==='PT400'));
    const reopen=intent('2025-01',{action:'reopen',expected_revision:1,reason:'New source evidence needs review',document_text:null,preview_hash:null});
    await check('reopen appends a linked event without changing the saved document',async()=>{
      const r=await run(one,reopen);assert.equal(r.event.freeze_revision,1);assert.equal(r.event.document,null);
      assert.deepEqual((await one.query('select document from public.reporting_period_events where month=$1 and revision=1',['2025-01'])).rows[0].document,frozen.event.document);
    });
    await check('exact reopen retry does not append twice',async()=>assert.equal((await run(one,reopen)).replayed,true));
    await check('refreeze creates revision3, retaining both prior events',async()=>{
      assert.equal((await run(one,intent('2025-01',{expected_revision:2}))).event.revision,3);
      assert.equal((await one.query("select count(*)::int n from public.reporting_period_events where month='2025-01'")).rows[0].n,3);
    });
    await check('stale revision rejected',async()=>await assert.rejects(run(one,intent('2025-01',{expected_revision:2})),e=>e.code==='PT409'));
    await check('false reconciled/tax-ready claims rejected by database',async()=>{
      for(const key of ['reconciled_close','tax_ready','history_complete']) {
        const p=intent('2025-02'),d=JSON.parse(p.document_text);d.assurance[key]=true;p.document_text=canonicalPeriod(d);
        await assert.rejects(run(one,p),e=>e.code==='PT400');
      }
    });
    await check('future, non-month and alternate-company documents refused',async()=>{
      await assert.rejects(run(one,intent('2099-01')),e=>e.code==='PT400');
      const p=intent('2025-02'),d=JSON.parse(p.document_text);d.company='NEXTRADE';p.document_text=canonicalPeriod(d);
      await assert.rejects(run(one,p),e=>e.code==='PT400');await assert.rejects(run(one,{...p,month:'2025-02-15'}),e=>e.code==='PT400');
    });
    await check('append-only evidence resists direct owner UPDATE and DELETE',async()=>{
      for(const sql of ["update public.reporting_period_events set reason='overwritten reason'",'delete from public.reporting_period_events']) await assert.rejects(admin.query(sql),/append-only/);
    });
    await check('service role cannot INSERT directly',async()=>await assert.rejects(one.query('insert into public.reporting_period_events select * from public.reporting_period_events'),e=>e.code==='42501'));
    await check('anonymous/authenticated roles cannot read or transition',async()=>{
      for(const role of ['anon','authenticated']) {await admin.query('set role '+role);
        await assert.rejects(admin.query('select * from public.reporting_period_events'),e=>e.code==='42501');
        await assert.rejects(run(admin,intent('2025-03')),e=>e.code==='42501');await admin.query('reset role');
      }
    });
    await check('two native concurrent connections: one freeze wins, stale contender refuses',async()=>{
      await one.query('begin');await run(one,intent('2025-04'));
      let settled=false;const pending=run(two,intent('2025-04')).then(value=>({value}),error=>({error})).finally(()=>{settled=true;});
      await wait(100);assert.equal(settled,false);await one.query('commit');assert.equal((await pending).error.code,'PT409');
    });
    await check('concurrent exact retry returns one event',async()=>{
      const p=intent('2025-05');await one.query('begin');const first=await run(one,p);
      const pending=run(two,p);await wait(100);await one.query('commit');assert.deepEqual((await pending).event,first.event);
    });
    await check('failed transaction leaves no ghost revision',async()=>{
      const p=intent('2025-06');await one.query('begin');await run(one,p);await one.query('rollback');assert.equal((await run(two,p)).event.revision,1);
    });
    await check('source financial sentinel is unchanged',async()=>assert.deepEqual((await admin.query('select * from public.financial_sentinel')).rows,[{id:1,amount:'123.45'}]));
    console.log(passed+' native PostgreSQL checks passed. Evidence: '+dir);
  } finally {
    for(const c of [one,two,admin])if(c)await c.end().catch(()=>{});
    if(server)await command('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
