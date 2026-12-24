const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');
function fake(path, exports) {
  const id = require.resolve(path);
  const stub = new Module(id);
  stub.loaded = true; stub.exports = exports; require.cache[id] = stub;
}
const log = ['accounting_invoice','accounting_invoice_item','accounting_invoices','preload_invoice','nextrade_invoice_evidence','category']
  .map((entity,i) => ({at:'2026-12-24T09:00:00Z',entity,entity_id:String(i),action:'invoice_update',
    details:entity==='category'?{ok:true}:{before:{unit_price:792.25},after:{note:'confidential'}}}));
const db = { from(table) {return {select(){return this},order(){return this},limit:async()=>({data:table==='hub_audit_log'?log:[]})};} };
let rights = ['invoices.view','audit.view'];
fake('@supabase/supabase-js',{createClient:()=>db});
fake('../src/lib/verified-caller',{verifiedCaller:async()=>({userId:'x'})});
fake('../src/lib/server-permissions',{assertPermission:async()=>({ok:true,ctx:{role:'staff'}}),
  userHasPermission:(_,key)=>rights.includes(key)});
fake('../src/lib/payroll-bills',{payrollBillScope:async()=>({}),requestNamesPayroll:()=>false,payrollFilteredDb:d=>d});
fake('../src/lib/audit-subjects-server',{auditContext:async()=>({}),addAuditSubjects:async(_,rows)=>{
  for (const r of rows) if (r.entity!=='category') r.subject='confidential description';
}});
const {POST}=require('../src/app/api/accounting/audit/route');
const {describeAudit}=require('../src/lib/audit-words');
async function read(q=''){
  const res=await POST(new Request('https://example.test/',{method:'POST',body:JSON.stringify({action:'list',q})}));
  assert.equal(res.status,200); return res.json();
}
(async()=>{
  const limited=await read();
  assert.equal(limited.count,6);
  assert.doesNotMatch(JSON.stringify(limited),/confidential|792/);
  assert.deepEqual(limited.rows.find(r=>r.entity==='category').details,{ok:true});
  assert.match(JSON.stringify(describeAudit(limited.rows[0])),/restricted/);
  assert.equal((await read('792.25')).count,0);
  rights.push('invoices.us.edit');
  assert.equal((await read('confidential')).count,0);
  rights.push('invoices.edit');
  assert.equal((await read('792.25')).count,5);
  console.log('PASS invoice audit raw details, subject, search, scoped editor and unrelated rows');
})().catch(e=>{console.error(e);process.exitCode=1});
