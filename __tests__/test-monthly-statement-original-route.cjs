// Exercise the real route and response objects. The scoped identity and database are fixtures.
require('sucrase/register');
const assert = require('node:assert/strict');
const accessPath = require.resolve('../src/lib/monthly-statement-access');
const actor = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const base = { company: 'ktc', month: '2025-01', accountId: '00000000-0000-4000-8000-000000000001', statementVersion: 0 };
const cipher = Buffer.concat([Buffer.from('MSTO'), Buffer.from([1]), Buffer.alloc(60, 31)]).toString('base64');
const row = { id, stored_at: '2026-12-11T10:00:00Z', version: 1, stored_bytes: Buffer.from(cipher, 'base64').length };
let allow = true, calls = [], checked = [], result;
const db = { rpc: async (name, args) => { calls.push([name,args]); return result; } };
require.cache[accessPath] = { exports: { authorizeMonthlyStatementAccount: async (_req, ctx) => {
  checked.push(ctx);
  return allow ? { ok:true, db, actor, companyId:'fixture-company', monthStart:'2025-01-01', privateAll:false }
    : { ok:false, status:403, error:'Outside current scope.' };
} } };
const { POST } = require('../src/app/api/accounting/monthly-statement-original/route');
async function post(body, headers = {}) {
  const response = await POST(new Request('https://example.invalid/api/accounting/monthly-statement-original', {
    method:'POST', headers:{authorization:'Bearer fixture', 'content-type':'application/json', ...headers}, body: JSON.stringify(body)
  }));
  assert.match(response.headers.get('cache-control'), /no-store/);
  return {status:response.status, body:await response.json()};
}
(async () => {
  result = {data:{count:1, originals:[{...row, cipher_b64:cipher, source_name:'unwanted'}]}};
  let r = await post({...base,action:'list'});
  assert.equal(r.status,200);
  assert.deepEqual(Object.keys(r.body.data.originals[0]).sort(),['id','stored_at','stored_bytes','version']);
  assert.equal(checked[0].write,false); assert.equal(calls[0][1].p_statement_version,0);
  assert.equal(calls[0][1].p_private,false);
  result = {data:{...row, cipher_b64:cipher, unexpected:'omitted'}};
  r = await post({...base,action:'get',id});
  assert.equal(r.body.data.cipher_b64,cipher); assert.equal(r.body.data.unexpected,undefined);
  const save = {...base,action:'save',requestId:id,expectedCount:0,cipher_b64:cipher};
  result = {data:{...row,count:1,replayed:false}};
  r = await post(save);
  assert.equal(r.status,200); assert.equal(checked.at(-1).write,true);
  assert.equal(calls.at(-1)[1].p_actor,actor); assert.equal(calls.at(-1)[1].p_request,id);
  allow=false;
  const before=calls.length;
  assert.equal((await post(save)).status,403);
  assert.equal((await post({...base,action:'get',id})).status,403);
  assert.equal(calls.length,before);
  allow=true;
  for (const extra of [{passphrase:'never-submit'}, {filename:'source.pdf'}, {accountNumber:'synthetic'}, {user_id:actor}]) {
    assert.equal((await post({...save,...extra})).status,400);
  }
  for (const invalid of ['', 'JVBERi0xLjQ=', cipher+' ', Buffer.alloc(65).toString('base64')]) {
    assert.equal((await post({...save,cipher_b64:invalid})).status,400);
  }
  assert.equal((await post(save,{authorization:''})).status,401);
  assert.equal((await post(save,{'content-type':'application/pdf'})).status,415);
  assert.equal((await post(save,{'content-length':'8000000'})).status,413);
  assert.equal(calls.length,before);
  result={error:{code:'PT409',message:'private SQL detail'}}; r=await post(save);
  assert.equal(r.status,409); assert.doesNotMatch(JSON.stringify(r.body),/private SQL detail/);
  result={data:{...row,cipher_b64:'invalid'}}; assert.equal((await post({...base,action:'get',id})).status,503);
  console.log('Original statement route passed scoped reads/writes, positive and zero-version access, strict encrypted transport, sanitized results and failure handling.');
})().catch(error=>{console.error(error);process.exitCode=1;});
