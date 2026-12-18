// Real route with isolated permission and database adapters. No network or writes.
const fs=require('fs'),assert=require('assert/strict'),babel=require('next/dist/compiled/babel/core');
const compile=f=>babel.transformSync(fs.readFileSync(f,'utf8'),{babelrc:false,configFile:false,plugins:[require('next/dist/compiled/babel/plugin-transform-modules-commonjs')]}).code;
const helper={};new Function('exports',compile('src/lib/rtm-bank-reconciliation.js'))(helper);
const provider={};new Function('exports',compile('src/lib/rtm-provider-pays.js'))(provider);
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const KTC='ktc-fixture';
let pooled=false, openingVisible=true, plansError=false, privateFunding=false; let lastRpc;
let superAdmin=false, createdPayment=true, priorLines=[], priorPayments=[], otherLinks=[];
const account={plaid_account_id:'rtm',wave_business_id:'RTM_BOOKS',mask:'4821',type:'depository',is_private:false};
const ktcAccount={plaid_account_id:'ktc',wave_business_id:KTC,mask:'3333',type:'depository',is_private:false};
const opening = { id:id(72), party:'RTM Capital', request_id:'rtm-8181-opening-20260601', as_of:'2026-06-01', amount:250.25 };
let waitingPlans=[];let rtmWires=false;let deny=new Set(),signed=true,privateBank=false,hiddenPayment=false,writeCalls=[], current=false, credited=0;
const bank={id:id(1),date:'2026-06-15',amount_abs:100,iso_currency:'USD',name:'RTM outgoing',account_id:'rtm',wave_business_id:'RTM_BOOKS',direction:'out',pending:false};
const fund={...bank,id:id(2),date:'2026-06-01',amount_abs:1000,account_id:'ktc',wave_business_id:KTC,third_party_payer:'RTM Capital'};
const unmarked = { ...fund, id:id(73), third_party_payer:null, name:'Online Transfer to CHK ...4821' };
const bill={id:id(3),vendor_name:'Test vendor',bill_number:'T1',total_amount:100,currency:'USD',wave_business_id:KTC,record_status:'active',validation_status:'validated',paid_via:'RTM Capital'};
const pay={id:id(4),bill_id:bill.id,amount:100,paid_date:'2026-06-15',bank_transaction_id:fund.id,voided:false};
const tables=()=>({
  plaid_accounts:pooled?[account,ktcAccount]:[],
  party_opening_balances:[{...opening,visible_to_staff:openingVisible}],
  company_categories:[{key:'payroll',company_id:'RTM_BOOKS',is_payroll:true}],
  bank_transactions:[bank,fund,unmarked,...priorLines],vendor_bills:[bill],vendor_bill_payments:[pay,...priorPayments],
  company_bill_links:[],wire_package_lines:[],
  rtm_bank_reconciliations:current?[{id:id(5),bank_transaction_id:bank.id,created_at:'2026-06-15',reversed_at:null}]:[],
  rtm_bank_payment_links:current?[{id:id(6),payment_id:pay.id,reconciliation_id:id(5),created_payment:createdPayment,reversed_at:null},...otherLinks]:[],
});
function connection(filtered=false) {
  return {
    from(table) {
      let data=tables()[table]||[], single=false, columns;
      if(filtered&&hiddenPayment&&table==='vendor_bill_payments')data=[];
      const q={
        select(names){columns=names && names!=='*' ? names.split(',').map(s=>s.trim()) : null;return q;},
        eq(k,v){data=data.filter(x=>x[k]===v);return q;},
        ilike(k,v){const re=new RegExp(v.replace(/%/g,'.*').replace(/_/g,'.'),'i');data=data.filter(x=>re.test(x[k]));return q;},
        in(k,vs){data=data.filter(x=>vs.includes(x[k]));return q;},
        is(k,v){data=data.filter(x=>(x[k]??null)===v);return q;},
        order(k,options){data.sort((a,b)=>String(a[k]).localeCompare(String(b[k]))*(options?.ascending===false?-1:1));return q;},
        range(a,b){data=data.slice(a,b+1);return q;},
        maybeSingle(){single=true;return q;},
        then(a,b){
          // Return exactly the requested columns. A missing field in the real query should fail here too.
          const rows=data.map(row=>columns?Object.fromEntries(columns.map(k=>[k,row[k]])):{...row});
          return Promise.resolve({data:single?rows[0]||null:rows,error:null}).then(a,b);
        },
      };
      return q;
    },
    async rpc(name,params){
      if(name==='hub_party_transfer_state')return{data:{status:'needs_reconciliation',held:900,reserved:0}};
      lastRpc=name;writeCalls.push(params);
      const result={ok:true,id:id(5)};
      if(name==='hub_rtm_bank_reconcile_pool')result.funding_pending=12.25;
      return {data:result};
    },
  };
}
const moduleExports={};
const sources={};
function fakeImport(name){
 if(name.endsWith('rtm-funding-server'))return sources;
 if(name==='@supabase/supabase-js')return{createClient:()=>connection()};
 if(name.endsWith('verified-caller'))return{verifiedCaller:async()=>signed?{userId:id(9)}:{error:'Sign in',status:401}};
 if(name.endsWith('server-permissions'))return{loadUserPermissions:async()=>({isSuperAdmin:superAdmin}),userHasPermission:(_,p)=>p==='company.rtm.wires'?rtmWires:!deny.has(p)};
 if(name.endsWith('private-accounts-server'))return{privateScope:async()=>({}),isPrivateRow:b=>(privateBank&&b.id===bank.id)||(privateFunding&&b.account_id===fund.account_id)};
 if(name.endsWith('payroll-bills'))return{payrollBillScope:async()=>({}),payrollFilteredDb:()=>connection(true)};
 if(name.endsWith('business-of'))return{US_WAVE_BUSINESS_ID:KTC};
 if(name.endsWith('vendor-credits-server'))return{loadBillCredits:async()=>({byBill:{[bill.id]:credited}})};
 if(name.endsWith('rtm-bank-reconciliation'))return helper;
 if(name.endsWith('rtm-provider-pays'))return provider;
 // Max 6 Dec — RTM wires set up before the bank line: their bills are kept for them, their funding not offered twice
 if(name.endsWith('rtm-wire-plan-server'))return{loadWaitingPlans:async()=>({plans:waitingPlans,error:plansError}),waitingPortions:ps=>{const b={},f={};ps.forEach(x=>x.allocations.forEach(a=>{const c=Math.round(Number(a.amount)*100);b[a.bill_id]=(b[a.bill_id]||0)+c;f[a.funding_id]=(f[a.funding_id]||0)+c;}));return{byBill:b,byFunding:f};}};
 throw Error(name);
}
new Function('exports','require',compile('src/lib/rtm-funding-server.js'))(sources,fakeImport);
new Function('exports','require',compile('src/app/api/accounting/rtm-bank-reconciliation/route.js'))(moduleExports,fakeImport);
const call=body=>moduleExports.POST(new Request('http://fixture/api',{method:'POST',body:JSON.stringify({bank_transaction_id:bank.id,action:'detail',...body})}));
async function success(body={}) {
  const response=await call(body), result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  assert.equal(result.ok,true);
  return result;
}
function staffResponse(result) {
  assert.doesNotMatch(JSON.stringify(result),/"(?:funding_pending|funding_review|request_id|party_opening_id|bank_transaction_id|prior_usage|eligible_funding_ids)"\s*:/);
}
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
 // Pooled account selection and source scope belong to the server.
 pooled=true; credited=0; bill.total_amount=200;
 bank.posted_date='2024-12-31';
 assert.equal((await success()).pooled,false);
 bank.posted_date='2026-05-21';
 assert.equal((await success()).pooled,true);
 bank.posted_date='2026-06-01';
 assert.equal((await success()).pooled,true);
 delete bank.posted_date;
 account.mask='8181';assert.equal((await success()).pooled,true);
 account.mask='4821';
 for (const [key,invalid] of [['type','credit'],['wave_business_id',KTC],['is_private',true]]) {
   const original=account[key];
   account[key]=invalid;
   assert.equal((await success()).pooled,false,key);
   account[key]=original;
 }
 bank.iso_currency='CAD';assert.equal((await success()).pooled,false);bank.iso_currency='USD';
 const pooledDetail=await success();
 assert.equal(pooledDetail.pooled,true);
 assert.deepEqual(pooledDetail.funding,[]);
 assert.deepEqual(pooledDetail.payments,[{id:pay.id,bill_id:bill.id,amount:100,paid_date:bank.date}]);
 staffResponse(pooledDetail);
 const match={...approval,allocations:[{bill_id:bill.id,amount:'100.00'}],eligible_funding_ids:[id(90)],actor:id(80),
   isSuperAdmin:true,prior_usage:[{date:'2026-02-18',amount:999}],pool:false};
 assert.equal((await call({...match,allocations:[{...match.allocations[0],funding_id:fund.id}]})).status,409);
 assert.equal((await call({...match,allocations:[{...match.allocations[0],opening_id:opening.id}]})).status,409);
 staffResponse(await success(match));
 assert.equal(lastRpc,'hub_rtm_bank_reconcile_pool');
 const saved=writeCalls.at(-1).p;
 assert.equal(saved.actor,id(9)); assert.equal(saved.pool,true);
 assert.deepEqual(saved.eligible_funding_ids,[fund.id,unmarked.id]);
 assert.deepEqual(saved.prior_usage,[]);
 assert.deepEqual(saved.allocations,match.allocations);
 superAdmin=true;
 assert.equal((await success(match)).funding_pending,12.25);
 superAdmin=false;
 privateFunding=true;
 assert.equal((await call(match)).status,200);
 assert.deepEqual(writeCalls.at(-1).p.eligible_funding_ids,[]);
 privateFunding=false;
 plansError=true;
 assert.equal((await call(match)).status,503);
 plansError=false;

 // The real provider helper filters own transfers and non-spending before subtracting
 // bills already charged to a pre-June transfer. Only the remaining usage counts.
 const oldFund={...fund,id:id(200),date:'2026-05-01'};
 const providerLine={...bank,id:id(201),date:'2026-05-21',amount_abs:140.55,company_category:'vendor_payment'};
 priorLines=[oldFund,providerLine,...[
   {posted_date:'2025-12-31'}, {posted_date:'2026-06-01'}, {pending:true}, {review_status:'duplicate'},
   {company_category:'refund'}, {company_category:null}, {name:'Online transfer to CHK ...3333'},
   {account_id:'outside-pool'}, {iso_currency:'CAD'}, {transfer_group_id:id(92)},
 ].map((override,i)=>({...providerLine,id:id(202+i),...override}))];
 const priorBill={...pay,id:id(220),bill_id:id(221),bank_transaction_id:oldFund.id,paid_date:'2026-05-21',amount:40.55};
 priorPayments=[priorBill,{...priorBill,id:id(222),voided:true},{...priorBill,id:id(223),paid_date:'2025-12-31'}];
 staffResponse(await success(match));
 assert.deepEqual(writeCalls.at(-1).p.prior_usage,[{date:'2026-05-21',amount:100}]);
 staffResponse(await success(approval));
 assert.deepEqual(writeCalls.at(-1).p.prior_usage,[],'linking existing evidence needs no new funding');
 bank.posted_date='2027-01-02';
 await success({...match,bank_snapshot:helper.bankSnapshot(bank)});
 assert.deepEqual(writeCalls.at(-1).p.prior_usage,[],'pre-June usage stays in 2026');
 delete bank.posted_date;
 priorLines=[]; priorPayments=[];

 // The owner can review dates and amounts grouped by the original transfer.
 current=true;superAdmin=true;
 assert.deepEqual((await success()).current.funding_review,[{kind:'earlier',amount:100,date:fund.date}]);
 createdPayment=false;
 assert.deepEqual((await success()).current.funding_review,[{kind:'existing',amount:100,date:fund.date}]);
 createdPayment=true;
 fund.posted_date='2026-06-08';
 pay.amount=60.01;
 priorPayments=[{...pay,id:id(224),amount:39.99}];
 otherLinks=[{payment_id:id(224),reconciliation_id:id(5),created_payment:true,reversed_at:null}];
 assert.deepEqual((await success()).current.funding_review,[{kind:'week',amount:100,date:fund.posted_date}]);
 pay.amount=100;priorPayments=[];otherLinks=[];
 fund.posted_date='2026-12-29';bank.posted_date='2027-01-02';pay.paid_date=bank.posted_date;
 assert.deepEqual((await success()).current.funding_review,[{kind:'boundary',amount:100,date:fund.posted_date}]);
 delete bank.posted_date;delete fund.posted_date;pay.paid_date=bank.date;
 superAdmin=false;
 staffResponse(await success({isSuperAdmin:true}));
 privateFunding=true;assert.equal((await call({})).status,403);privateFunding=false;

 current=true; pay.bank_transaction_id=null; pay.party_opening_id=opening.id;
 const evidence=await success();
 staffResponse(evidence);
 assert.equal(evidence.current.evidence[0].payment.id,pay.id);
 assert.equal(evidence.current.evidence[0].funding,undefined);
 openingVisible=false;
 assert.equal((await call({})).status,403);
 pay.party_opening_id=null;pay.method='rtm';pay.request_id='rtm-review:'+bank.id+':1';
 staffResponse(await success());
 superAdmin=true;
 const pending=(await success()).current;
 assert.equal(pending.funding_pending,100);
 assert.deepEqual(pending.funding_review,[{date:null,kind:'pending',amount:100}]);
 superAdmin=false;
 for (const [key,invalid] of [['request_id','rtm-review:'+id(99)+':1'],['request_id',null],
   ['method','unrelated'],['paid_date','2026-06-14'],['party_opening_id',id(99)]]) {
   const original=pay[key];
   pay[key]=invalid;
   assert.equal((await call({})).status,403,key);
   pay[key]=original;
 }
 console.log('PASS pooled RTM accounts, staff privacy, owner review, historical offsets, opening and pending evidence.');
 console.log('PASS RTM route: authentication, totals/company/bill/funds permissions, private/payroll evidence, read-only loading, exact balancing and authenticated actor.');
})().catch(e=>{console.error(e);process.exitCode=1;});
