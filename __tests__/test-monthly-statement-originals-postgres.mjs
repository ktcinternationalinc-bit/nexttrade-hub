// Synthetic rows in a newly initialized loopback database. EMBEDDED_PG_DIR points
// at a local installation of pg and embedded-postgres; PG_BIN can select native binaries.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { upstreamFixture } from './test-monthly-bank-statements-postgres.mjs';

const packageRoot = path.resolve(process.env.EMBEDDED_PG_DIR || '.');
const requires = createRequire(path.join(packageRoot, 'package.json'));
const { Client } = requires('pg');
const binaryDir = process.env.PG_BIN || path.join(packageRoot, 'node_modules', '@embedded-postgres',
  (process.platform === 'win32' ? 'windows' : process.platform) + '-' + process.arch, 'native', 'bin');
const exe = name => path.join(binaryDir, name + (process.platform === 'win32' ? '.exe' : ''));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-original-'));
const data = path.join(dir, 'data'), pwfile = path.join(dir, 'init-password');
const password = randomBytes(24).toString('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const socket = net.createServer();
await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const client = () => new Client({ host:'127.0.0.1', port, user:'postgres', database:'postgres', password, connectionTimeoutMillis:1500 });
const options = {windowsHide:true, timeout:30000, stdio:'pipe'};
let processHandle, admin, service, second, started = false, passed = 0;
const check = async (name, fn) => { await fn(); console.log('PASS ' + name); passed++; };
const refused = (fn, code) => assert.rejects(fn, error => error.code === code);
const migration = name => fs.readFileSync(new URL('../sql/' + name, import.meta.url), 'utf8');
const value = async (db, call, params) => (await db.query('select public.' + call + ' as result', params)).rows[0].result;
const scope = {company:'RTM_BOOKS', account:randomUUID(), month:'2025-03-01', private:false, sv:0};
const actor = randomUUID();
const args = s => [s.company,s.account,s.month,s.private,s.sv];
const list = (s=scope) => value(service,'monthly_statement_original_list($1,$2,$3,$4,$5)',args(s));
const get = (s,id) => value(service,'monthly_statement_original_get($1,$2,$3,$4,$5,$6)',[...args(s),id]);
const save = (s, req, count, b64, who=actor, db=service) => value(db,
  'monthly_statement_original_save($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...args(s),who,req,count,b64]);
const fragment = n => Buffer.concat([Buffer.from('4d53544f01','hex'),randomBytes(n+44)]).toString('base64');
try {
  fs.writeFileSync(pwfile,password,{mode:0o600});
  execFileSync(exe('initdb'),['-D',data,'-U','postgres','--auth=scram-sha-256','--pwfile='+pwfile,'--encoding=UTF8','--locale=C'],options);
  fs.unlinkSync(pwfile);
  const log = fs.openSync(path.join(dir, 'postgres.log'), 'a');
  try {
    processHandle = spawn(exe('postgres'),['-D',data,'-h','127.0.0.1','-p',String(port),'-c','fsync=off'],
      {windowsHide:true,stdio:['ignore',log,log]});
  } finally { fs.closeSync(log); }
  for (let attempt=0; attempt<100; attempt++) {
    if (processHandle.exitCode !== null) throw Error('Fixture PostgreSQL stopped during startup');
    admin = client(); try { await admin.connect(); started=true; break; } catch { await sleep(100); }
  }
  assert(started,'Local PostgreSQL started');
  await admin.query(upstreamFixture);
  await admin.query(migration('monthly-bank-statements.sql'));
  await admin.query(migration('monthly-statement-originals.sql'));
  await admin.query(migration('monthly-statement-originals.sql'));
  service = client(); second = client();
  for (const c of [service,second]) { await c.connect(); await c.query("set role service_role; set statement_timeout='12s'"); }
  const register = (s,priv=false) => value(service,'monthly_bank_register_archive_account($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [s.company,s.account,s.month,'0017','USD',priv,true,actor,'pnc']);
  assert.equal(await register(scope),'ok');
  const protectedScope = {...scope,account:randomUUID(),private:true};
  assert.equal(await register(protectedScope,true),'ok');
  const otherCompany = {...scope,company:'NEXTRADE_BOOKS',account:randomUUID()};
  assert.equal(await register(otherCompany),'ok');
  const cipher = fragment(120), request = randomUUID();
  let first, added;
  await check('account/month filing before any checked copy, ledger or checkpoint exists', async () => {
    assert.deepEqual(await list(),{count:0,originals:[]});
    first=await save(scope,request,0,cipher);
    assert.equal(first.count,1); assert.equal(first.version,1); assert.equal(first.replayed,false);
    assert.equal(first.stored_bytes,169);
    assert.equal((await get(scope,first.id)).cipher_b64,cipher);
    const { originals, count }=await list(); assert.equal(count,1);
    assert.deepEqual(Object.keys(originals[0]).sort(),['id','stored_at','stored_bytes','version']);
    const syntheticCounts=await admin.query('select (select count(*)::int from monthly_bank_statement_versions) as versions,(select count(*)::int from monthly_bank_ledger_checkpoints) as checkpoints');
    assert.deepEqual(syntheticCounts.rows[0],{versions:0,checkpoints:0});
  });
  await check('same request retries exactly; changed content, actor or expected count never append', async () => {
    assert.deepEqual(await save(scope,request,0,cipher),{...first,replayed:true});
    await refused(()=>save(scope,request,0,fragment(120)),'PT409');
    await refused(()=>save(scope,request,0,cipher,randomUUID()),'PT409');
    await refused(()=>save(scope,request,1,cipher),'PT409');
    const nextReq=randomUUID(), nextCipher=fragment(121);
    const attempts=await Promise.all([save(scope,nextReq,1,nextCipher),save(scope,nextReq,1,nextCipher,actor,second)]);
    assert.equal(attempts.filter(x=>!x.replayed).length,1);
    assert.equal(attempts[0].id,attempts[1].id);
    added=attempts[0]; assert.equal(added.count,2);
    assert.equal((await save(scope,request,0,cipher)).count,2);
  });
  await check('competing different requests at the same confirmed count append precisely one original',async () => {
    const results = await Promise.allSettled([save(scope,randomUUID(),2,fragment(12)),save(scope,randomUUID(),2,fragment(13),actor,second)]);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(results.find(x=>x.status==='rejected').reason.code,'PT409');
    const collection=await list(); assert.deepEqual(collection.originals.map(x=>x.version),[3,2,1]);
  });
  await check('company, lifecycle, private scope, opaque ID and typed-version isolation', async () => {
    await refused(()=>list({...scope,month:'2025-02-01'}),'PT403');
    await refused(()=>list({...scope,month:'2099-01-01'}),'PT400');
    await refused(()=>list({...scope,company:'NEXTRADE_BOOKS'}),'PT403');
    await refused(()=>get(otherCompany,first.id),'PT404');
    await refused(()=>list({...protectedScope,private:false}),'PT403');
    assert.deepEqual(await list(protectedScope),{count:0,originals:[]});
    await refused(()=>list({...scope,sv:1}),'PT403');
    const doc = {month:'2025-03',currency:'USD',lastFour:'0017',issuer:'pnc',from:'2025-03-01',to:'2025-03-31',opening:0,closing:0,count:0,lines:[]};
    assert.equal(await value(service,'monthly_bank_statement_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [scope.company,scope.account,scope.month,false,0,1,JSON.stringify(doc),'{}',actor,'upload','{}']),true);
    assert.deepEqual(await list({...scope,sv:1}),{count:0,originals:[]});
    const typed=await save({...scope,sv:1},randomUUID(),0,fragment(5)); assert.equal(typed.version,1);
    await refused(()=>get({...scope,sv:1},first.id),'PT404');
    await refused(()=>get(scope,typed.id),'PT404');
    assert.equal((await get(scope,first.id)).cipher_b64,cipher);
    assert.equal((await list()).count,3);
  });
  await check('canonical envelope format and inclusive byte limits', async () => {
    const invalid=[fragment(4),fragment(3*1024*1024+1),cipher+'\n',Buffer.from('wrong magic'.repeat(6)).toString('base64'), ' '.repeat(80)];
    for(const b64 of invalid) await refused(()=>save(otherCompany,randomUUID(),0,b64),'PT400');
    const largest=fragment(3*1024*1024);
    const stored=await save(otherCompany,randomUUID(),0,largest);
    assert.equal(stored.stored_bytes,3145777);
    assert.equal((await get(otherCompany,stored.id)).cipher_b64,largest);
  });
  await check('private schema, narrow effective grants, immutable rows and capture-free install', async () => {
    const rights=(await admin.query(`select r,has_schema_privilege(r,'statement_archive_private','usage') as schema_access,
      has_table_privilege(r,'statement_archive_private.originals','select,insert,update,delete,truncate') as table_access
      from unnest(array['anon','authenticated','service_role']) r`)).rows;
    assert(rights.every(r=>!r.schema_access&&!r.table_access));
    const functions=(await admin.query(`select p.proname,has_function_privilege('anon',p.oid,'execute') as anon,
      has_function_privilege('authenticated',p.oid,'execute') as client,has_function_privilege('service_role',p.oid,'execute') as service
      from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('monthly_statement_original_list','monthly_statement_original_save','monthly_statement_original_get')`)).rows;
    assert.equal(functions.length,3); assert(functions.every(r=>!r.anon&&!r.client&&r.service));
    await refused(()=>admin.query('update statement_archive_private.originals set version=version where id=$1',[added.id]),'PT409');
    await refused(()=>admin.query('delete from statement_archive_private.originals where id=$1',[added.id]),'PT409');
    await refused(()=>admin.query('truncate statement_archive_private.originals'),'PT409');
    assert.equal((await list()).count,3);
  });
  console.log(passed+' native PostgreSQL groups passed; loopback synthetic data only.');
} finally {
  for (const connection of [service,second,admin]) if (connection) await connection.end().catch(()=>{});
  if (started) execFileSync(exe('pg_ctl'),['-D',data,'-m','fast','-w','stop'],options);
  else if (processHandle && processHandle.exitCode===null) processHandle.kill();
  if (fs.existsSync(pwfile)) fs.unlinkSync(pwfile);
}
