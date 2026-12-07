// Real route with isolated permission and database adapters. No network or writes.
const fs=require('fs'),assert=require('assert/strict'),babel=require('next/dist/compiled/babel/core');
const compile=f=>babel.transformSync(fs.readFileSync(f,'utf8'),{babelrc:false,configFile:false,plugins:[require('next/dist/compiled/babel/plugin-transform-modules-commonjs')]}).code;
const helper={};new Function('exports',compile('src/lib/rtm-bank-reconciliation.js'))(helper);
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const KTC='ktc-fixture';
let waitingPlans=[];let rtmWires=false;let deny=new Set(),signed=true,privateBank=false,hiddenPayment=false,writeCalls=[], current=false, credited=0;
const bank={id:id(1),date:'2026-06-15',amount_abs:100,iso_currency:'USD',name:'RTM outgoing',account_id:'rtm',wave_business_id:'RTM_BOOKS',direction:'out',pending:false};
const fund={...bank,id:id(2),date:'2026-06-01',amount_abs:1000,account_id:'ktc',wave_business_id:KTC,third_party_payer:'RTM Capital'};
const bill={id:id(3),vendor_name:'Test vendor',bill_number:'T1',total_amount:100,currency:'USD',wave_business_id:KTC,record_status:'active',validation_status:'validated',paid_via:'RTM Capital'};
const pay={id:id(4),bill_id:bill.id,amount:100,paid_date:'2026-06-15',bank_transaction_id:fund.id,voided:false};
const tables=()=>({company_categories:[{key:'payroll',company_id:'RTM_BOOKS',is_payroll:true}],bank_transactions:[bank,fund],vendor_bills:[bill],vendor_bill_payments:[pay],company_bill_links:[],wire_package_lines:[],rtm_bank_reconciliations:current?[{id:id(5),bank_transaction_id:bank.id,created_at:'2026-06-15',reversed_at:null}]:[],rtm_bank_payment_links:current?[{id:id(6),payment_id:pay.id,reconciliation_id:id(5),reversed_at:null}]:[]});
function connection(filtered=false){return {from(table){let data=tables()[table]||[];if(filtered&&hiddenPayment&&table==='vendor_bill_payments')data=[];let single=false;const q={select(){return q;},eq(k,v){data=data.filter(x=>x[k]===v);return q;},in(k,vs){data=data.filter(x=>vs.includes(x[k]));return q;},is(k,v){data=data.filter(x=>(x[k]??null)===v);return q;},order(){return q;},range(a,b){data=data.slice(a,b+1);return q;},maybeSingle(){single=true;return q;},then(a,b){return Promise.resolve({data:single?data[0]||null:data,error:null}).then(a,b);}};return q;},async rpc(name,params){if(name==='hub_party_transfer_state')return{data:{status:'needs_reconciliation',held:900,reserved:0}};writeCalls.push(params);return{data:{ok:true,id:id(5)}};}};}
const moduleExports={};
new Function('exports','require',compile('src/app/api/accounting/rtm-bank-reconciliation/route.js'))(moduleExports,name=>{
 if(name==='@supabase/supabase-js')return{createClient:()=>connection()};
 if(name.endsWith('verified-caller'))return{verifiedCaller:async()=>signed?{userId:id(9)}:{error:'Sign in',status:401}};
 if(name.endsWith('server-permissions'))return{loadUserPermissions:async()=>({}),userHasPermission:(_,p)=>p==='company.rtm.wires'?rtmWires:!deny.has(p)};
 if(name.endsWith('private-accounts-server'))return{privateScope:async()=>({}),isPrivateRow:b=>privateBank&&b.id===bank.id};
 if(name.endsWith('payroll-bills'))return{payrollBillScope:async()=>({}),payrollFilteredDb:()=>connection(true)};
 if(name.endsWith('business-of'))return{US_WAVE_BUSINESS_ID:KTC};
 if(name.endsWith('vendor-credits-server'))return{loadBillCredits:async()=>({byBill:{[bill.id]:credited}})};
 if(name.endsWith('rtm-bank-reconciliation'))return helper;
 // Max 6 Dec — RTM wires set up before the bank line: their bills are kept for them, their funding not offered twice
 if(name.endsWith('rtm-wire-plan-server'))return{loadWaitingPlans:async()=>({plans:waitingPlans}),waitingPortions:ps=>{const b={},f={};ps.forEach(x=>x.allocations.forEach(a=>{const c=Math.round(Number(a.amount)*100);b[a.bill_id]=(b[a.bill_id]||0)+c;f[a.funding_id]=(f[a.funding_id]||0)+c;}));return{byBill:b,byFunding:f};}};
 throw Error(name);
});
const call=body=>moduleExports.POST(new Request('http://fixture/api',{method:'POST',body:JSON.stringify({bank_transaction_id:bank.id,action:'detail',...body})}));
(async()=>{
 assert.equal((await call({bank_transaction_id:'bad'})).status,400);
 signed=false;assert.equal((await call({})).status,401);signed=true;
 for(const perm of ['accounting.view','accounting.view_totals']){deny=new Set([perm]);assert.equal((await call({})).status,403);}
 deny=new Set(['company.rtm.view','company.rtm.manage']);assert.equal((await call({})).status,403);
 deny=new Set(['bills.view','bills.manage']);assert.equal((await call({})).status,403);
 deny=new Set(['advances.manage']);assert.equal((await call({action:'approve'})).status,403);
// v55.83-AEH — the RTM-only switch stands in for financial totals + Advances on this screen only (RTM + Bills still needed)
rtmWires=true;deny=new Set(['accounting.view','accounting.view_totals','advances.manage']);assert.equal((await call({})).status,200);assert.notEqual((await call({action:'approve'})).status,403);
deny=new Set(['company.rtm.view','company.rtm.manage']);assert.equal((await call({})).status,403);deny=new Set(['bills.view','bills.manage']);assert.equal((await call({})).status,403);rtmWires=false;
 deny=new Set();privateBank=true;assert.equal((await call({})).status,404);privateBank=false;
 bank.company_category='payroll';assert.equal((await call({})).status,404);bank.company_category=null;
 const detail=await (await call({})).json();assert.equal(detail.ok,true);assert.equal(detail.payments.length,1);assert.equal(detail.funding[0].unallocated,900);assert.equal(writeCalls.length,0);
 waitingPlans=[{id:id(60),status:'waiting',allocations:[{bill_id:bill.id,funding_id:fund.id,amount:'50.00'}]}];
 {const d2=await (await call({})).json();assert.equal(d2.funding[0].unallocated,850);assert.equal(d2.bills.find(b=>b.id===bill.id).reserved,true);}
 waitingPlans=[];
 const approval={action:'approve',allocations:[{payment_id:pay.id}],bank_fee:0,already_paid:true,bank_snapshot:helper.bankSnapshot(bank),reason:'Test',request_id:'test-request'};
 assert.equal((await call({...approval,allocations:[{payment_id:id(50)}]})).status,409);
 hiddenPayment=true;assert.equal((await call(approval)).status,409);
 current=true;assert.equal((await call({})).status,403);assert.equal((await call({action:'reverse',reconciliation_id:id(5)})).status,403);assert.equal(writeCalls.length,0);
 current=false;hiddenPayment=false;
 assert.equal((await call({...approval,allocations:[null]})).status,400);
 assert.equal((await call({...approval,bank_fee:1})).status,400);
 assert.equal((await call(approval)).status,200);assert.equal(writeCalls.length,1);assert.equal(writeCalls[0].p.actor,id(9));
 const reduction={action:'reduce_bill',bill_id:bill.id,amount:'25.00',reason:'Vendor agreed to deduct freight',request_id:id(70)};
 for(const invalid of [{amount:'-25.00'},{amount:0},{amount:'1.005'},{reason:'   '},{bill_id:'bad'}]) {
   assert.equal((await call({...reduction,...invalid})).status,400);
 }
 assert.equal((await call({...reduction,bill_id:id(71)})).status,409);
 deny=new Set(['bills.manage']);assert.equal((await call(reduction)).status,403);deny=new Set();
 assert.equal(writeCalls.length,1);
 assert.equal((await call({...reduction,actor:id(80)})).status,200);
 assert.deepEqual(writeCalls[1].p,{...Object.fromEntries(Object.entries(reduction).filter(([key])=>key!=='action')),bank_transaction_id:bank.id,actor:id(9)});
 bill.total_amount=160;credited=25;
 const reducedDetail=await (await call({})).json();
 assert.equal(reducedDetail.bills[0].credited,25);assert.equal(reducedDetail.bills[0].open,35);
 console.log('PASS RTM route: authentication, totals/company/bill/funds permissions, private/payroll evidence, read-only loading, exact balancing and authenticated actor.');
})().catch(e=>{console.error(e);process.exitCode=1;});
