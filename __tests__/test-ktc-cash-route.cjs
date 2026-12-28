const path = require('node:path'), assert = require('node:assert/strict');
global.fetch=async()=>{throw Error('No network')};
process.env.NEXT_PUBLIC_SUPABASE_URL='https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY='fake';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY='fake';
require('sucrase/register');
const root=path.resolve(__dirname,'../src');
const {US_WAVE_BUSINESS_ID:ktc}=require(root+'/lib/business-of');
const identity=require.resolve(root+'/lib/tax-pack-identity.js');
const fake={companies:['ktc'],payroll:true,privateAll:false,superAdmin:false};
require.cache[identity]={loaded:true,exports:{taxPackIdentity:async()=>({...fake,db})}};
const route=require(root+'/app/api/accounting/tax-pack/route.js');
const cats=[['office','Office Supplies','expense'],['travel','Travel','expense'],['sale','Sales','income'],['transfer','Transfer','transfer'],['staff','Payroll','expense']].map(([key,label,kind])=>({key,label,kind,active:true}));
const accounts=[['a','4007'],['b','2035'],['p','1122'],['c','4567']].map(([plaid_account_id,mask])=>({plaid_account_id,mask,wave_business_id:ktc,type:mask==='4567'?'depository':'credit',is_private:mask==='1122',name:'Account'}));
let wave=[],bank=[],splits=[];
function add(date,id,amount,fields={}) {
  bank.push({id,wave_business_id:ktc,date,posted_date:date,account_id:'a',direction:amount>0?'out':'in',amount_abs:Math.abs(amount),
    card_owner:'Test owner 2035',name:'Fixture',bank_source:'American Express',classification:'office',pending:false,iso_currency:'USD',...fields});
}
for(const y of [2025,2026]){
 const date=y+'-10-31',ar='System Receivable Invoice';
 for(const [id,type,group,amount,name] of [
  ['sales',ar,'Asset',25000],['sales','Income','Income',-25000],
  ['received',ar,'Asset',-10000],['received','Cash and Bank','Asset',10000],
  ['return',ar,'Asset',1000],['return','Cash and Bank','Asset',-1000],
  ['payment','Uncategorized Expense','Expense',8000,'AMERICAN EXPRESS ACH PMT']]) {
    wave.push({wave_transaction_id:id+y,account_type:type,account_group:group,account_name:type,posted_date:date,
      debit_minor:Math.max(amount,0),credit_minor:Math.max(-amount,0),description:name||'Test'});
 }
 add(date,'p1'+y,20);add(date,'p2'+y,20,{account_id:'b'});add(date,'pr'+y,-5,{account_id:'b'});
 add(date,'split'+y,3,{classification:null});splits.push({bank_transaction_id:'split'+y,category:'office',split_amount:1},{bank_transaction_id:'split'+y,category:'travel',split_amount:2});
 add(date,'blank'+y,7,{classification:null});
 add(date,'dup'+y,20,{review_status:'duplicate'});add(date,'pending'+y,20,{pending:true});
 add(date,'pmt'+y,-100,{name:'MOBILE PAYMENT - THANK YOU'});add(date,'back'+y,100,{name:'RETURNED AUTOPAY (NOOGATORY)'});
 add(date,'private'+y,77,{account_id:'p',name:'PRIVATE TEST'});add(date,'other'+y,80,{bank_source:'Chase',account_id:'c'});
}
add('2026-11-01','new1',-50,{classification:'sale',account_id:'c',bank_source:'Chase'});
add('2026-11-01','new2',40);add('2026-11-01','new3',-2);
add('2026-11-02','new4',55,{bank_source:'Chase',account_id:'c',name:'AMEX EPAYMENT ACH PMT'});
let fail=false;
const db={rpc:async(k,a)=>({data:k==='wave_history_ledger_lines'?wave.filter(l=>l.posted_date>=a.p_from&&l.posted_date<=a.p_to):[],error:null}),
 from:k=>{
  let rows=({bank_transactions:bank,plaid_accounts:accounts,expense_categories:cats,bank_transaction_splits:splits})[k]||[];
  const q={select(){return q},order(){return q},limit(){return q},range(a,b){rows=rows.slice(a,b+1);return q},
   eq(k,v){rows=rows.filter(r=>r[k]===v); return q},gte(k,v){rows=rows.filter(r=>r[k]>=v);return q},lte(k,v){rows=rows.filter(r=>r[k]<=v);return q},
   not(k,op,v){rows=rows.filter(r=>r[k]!==v);return q},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return q},
   or(s){if(s.includes('review_status.neq.duplicate'))rows=rows.filter(r=>r.review_status!=='duplicate');if(s.includes('posted_date.gte.')){const [a,b]=s.match(/\d{4}-\d{2}-\d{2}/g);rows=rows.filter(r=>(r.posted_date||r.date)>=a&&(r.posted_date||r.date)<=b)}return q},
   then(ok,bad){return Promise.resolve({data:rows,error:fail&&k==='bank_transaction_splits'?{message:'blocked'}:null}).then(ok,bad)}};
   return q;
 }};
async function run(y,report,extras={}){
 const res=await route.POST(new Request('https://hub.test/api/accounting/tax-pack',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({company:'ktc',basis:'cash',from:y+'-01-01',to:y+'-12-31',report,...extras})}));
 const j=await res.json(),d=j.data||{};console.log(y,report,extras.account||extras.group||'',res.status,d.net_minor,d.debit_minor,d.credit_minor,d.count,j.private_left_out,j.error||'');
 if(!fake.privateAll)assert(!JSON.stringify(j).includes('PRIVATE TEST'));
 assert(!JSON.stringify(j).includes('Test owner 2035'));
 return {status:res.status,d,j};
}
(async()=>{
 let bad=0;function check(ok,label){if(!ok){console.log('FAIL',label);bad++}}
 for(const y of [2025,2026]){
  for(const name of ['profit_loss','ie_categories','pnl_months']){
   const {d,status}=await run(y,name);
   check(status===200,name+' status');if(name!=='pnl_months')check(d.net_minor===(y===2025?-1500:-300),name+' net '+y);
   else check(d.net_minor===(y===2025?-1500:-300),'monthly matches annual');
  }
  for(const name of ['drill','ie_lines']){
   const {d,status}=await run(y,name,{account:'Office Supplies'});
   check(status===200&&d.debit_minor-d.credit_minor===(y===2025?9600:13400),name+' net '+y);
   const blank=await run(y,name,{account:'Uncategorized Expense'});check(blank.d.debit_minor===700,name+' blank');
   const receipt=await run(y,name,{account:'Customer payments received'});check(receipt.d.credit_minor===10000,name+' receipt');
  }
  await run(y,'drill',{group:'expense'});await run(y,'ie_lines',{review:true});
 }
 fake.privateAll=true;check((await run(2025,'profit_loss')).d.net_minor===-9200,'private access');
 fake.privateAll=false;fake.payroll=false;add('2026-10-31','pay',33,{classification:'staff'});
 check((await run(2026,'profit_loss')).status===403,'payroll denied');
 check((await run(2026,'ie_categories')).status===403,'payroll IE denied');fake.payroll=true;
 fail=true;check((await run(2025,'profit_loss')).status===503,'split read error');fail=false;
 fake.privateAll=false;
 bank=bank.filter(l=>l.id!=='pay');
 add('2026-06-08','receipt',-31000,{classification:'sale',account_id:'c',bank_source:'Chase'});
 for(const amount of [1514,29486,1514,29486])splits.push({bank_transaction_id:'receipt',category:'sale',split_amount:amount});
 accounts.push({plaid_account_id:'broker',mask:'6376',wave_business_id:ktc,type:'depository',is_private:false,name:'Cash'});
 add('2026-11-05','unconfirmed',4000,{classification:null,account_id:'broker',bank_source:'Wells Fargo',name:'Decrease from Brokerage activity'});
 accounts.push({plaid_account_id:'second',mask:'2229',wave_business_id:ktc,type:'depository',is_private:false,name:'Brokerage cash'});
 add('2026-11-30','unconfirmed2',-1000,{classification:null,account_id:'second',bank_source:'Wells Fargo',name:'Increase from Brokerage activity'});
 for(const k of ['profit_loss','ie_categories','pnl_months']){
   const res=await run(2026,k);
   check(res.status===200&&res.d.net_minor===3099700,k+' counts a receipt with repeated splits once and holds unclassified brokerage movements');
   if(k!=='pnl_months')check(res.j.notes.some(n=>n.includes('review the splits')),k+' split note');
 }
 // A single approved receipt, two invoice allocations, one missing category.
 bank=[];wave=[];splits=[];
 cats.push({key:'customer_payment',label:'Customer payment',kind:'income',active:true});
 add('2026-06-16','allocation',-75,{classification:'customer_payment',category_source:'classification',account_id:'c',bank_source:'Chase'});
 splits.push({bank_transaction_id:'allocation',category:'customer_payment',split_amount:30,linked_type:'invoice'},
             {bank_transaction_id:'allocation',category:null,split_amount:45,linked_type:'invoice'});
 for(const report of ['profit_loss','pnl_months','ie_categories'])assert.equal((await run(2026,report)).d.net_minor,7500);
 for(const report of ['drill','ie_lines']){
   const details=(await run(2026,report,{account:'Customer payment'})).d;
   assert.equal(details.credit_minor,7500);assert.equal(details.count,2);
 }
 assert.equal(splits[1].category,null);
 const blank=async()=>assert.equal((await run(2026,'ie_lines',{account:'Uncategorized Income'})).d.credit_minor,4500);
 splits[1].category_source='cleared';await blank();splits[1].category_source=null;
 splits[1].linked_type='other';await blank();splits[1].linked_type='invoice';
 bank[0].category_source='rule';await blank();
 bank[0].category_source='cleared';bank[0].classification=null;await blank();
 bank[0].category_source='classification';bank[0].classification='customer_payment';splits[0].category='sale';await blank();
 splits[0].category=null;
 assert.equal((await run(2026,'ie_lines',{account:'Customer payment'})).d.credit_minor,7500);
 const real='12121212-1234-4567-8910-112233445566';
 bank[0].id=real;splits.forEach(p=>p.bank_transaction_id=real);
 assert((await run(2026,'ie_lines',{account:'Customer payment'})).d.rows.every(l=>!l.move));
 bank=[];splits=[];
 add('2026-12-21',real,100,{classification:'office',account_id:'b'});
 const linesFor=async account=>(await run(2026,'ie_lines',{account})).d.rows;
 assert.deepEqual((await linesFor('Office Supplies'))[0].move,{book:'hub_bank',id:real,category_key:'office'});
 bank[0].classification='travel';
 assert.equal((await linesFor('Office Supplies')).length,0);
 assert.equal((await linesFor('Travel'))[0].move.category_key,'travel');
 bank[0].linked_type='invoice';assert.equal((await linesFor('Travel'))[0].move,null);
 console.log('Failed checks',bad);process.exitCode=bad?1:0;
})().catch(e=>{console.error(e);process.exitCode=1});
