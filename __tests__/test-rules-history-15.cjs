const assert=require('node:assert/strict');
require('sucrase/register');
const {saveRule}=require('../src/lib/category-rules-server');
const {applyExpenseRules}=require('../src/lib/expense-rules-server');
const {autoFillCompany}=require('../src/lib/company-rules-auto');
const {CATEGORY_COMPANY_IDS}=require('../src/lib/category-hub-server');
const MemDB=require('./helpers/memdb-wires');
const id=n=>'22222222-2222-4222-8222-'+String(n).padStart(12,'0');
async function run(company){
  const cid=CATEGORY_COMPANY_IDS[company];
  const field=company==='ktc'?'classification':'company_category';
  const tx=(n,opt={})=>({id:id(n),name:'ACME CITY POSTAGE',direction:'out',account_id:'public',amount_abs:40,category_verified:false,review_status:'unreviewed',
    wave_business_id:cid,date:'2025-01-05',created_at:'2025-01-05T00:00:00Z',pending:false,transfer_group_id:null,classification:null,category_source:null,
    company_category:null,company_category_source:null,...opt});
  const cat={key:'fees',company_id:cid,kind:'expense',label:'Fees',active:true,direction:'out',makes_ktc_bill:false};
  const db=new MemDB({expense_categories:[cat],company_categories:[cat],us_expense_rules:[],company_rules:[],plaid_accounts:[],hub_audit_log:[],
    company_ktc_bill_cutoff:[],bank_transactions:[
      tx(1),tx(2,{pending:true}),tx(3,{direction:'in'}),tx(4,{wave_business_id:'OTHER'}),
      tx(5,{transfer_group_id:id(99)}),tx(6,{review_status:'duplicate'}),tx(7,{account_id:'hidden'}),
      tx(8,{classification:'sales',category_source:'classification',company_category:'sales',company_category_source:'manual'}),
      tx(9,{category_verified:true,company_category_source:'manual'}),tx(10,{date:'2023-01-01'}),
      tx(11,{name:'OTHER POSTAGE'}),tx(12,{category_source:'cleared',company_category_source:'manual'})
    ]});
  db.rpc=async(name,args)=>{
    if(name.endsWith('_installed'))return {data:true};
    if(name==='hub_company_categorize_if_open'){
      const line=db.t.bank_transactions.find(l=>l.id===args.p.line_id);
      if(line.company_category||line.company_category_source)return {data:{ok:true,skipped:true}};
      line.company_category=args.p.category_key;line.company_category_source='rule';
      return {data:{ok:true}};
    }
    return {error:{code:'PGRST202',message:'Could not find the function'}};
  };
  const opts={by:id(333),visible:l=>l.account_id!=='hidden',floor:'2024-01-01'};
  const rule={keyword:'ACME, postage',match_mode:'all_keywords',direction:'out',category_key:'fees',apply_existing:true};
  const saved=await saveRule(db,company,{...opts,rule});
  assert.equal(saved.filled,1,company+JSON.stringify(saved));
  assert.deepEqual(db.t.bank_transactions.map(t=>t[field]),['fees',null,null,null,null,null,null,'sales',null,null,null,null]);
  assert.ok(db.t.hub_audit_log.some(x=>x.action==='category_change'));
  const existing=(company==='ktc'?db.t.us_expense_rules:db.t.company_rules)[0];
  existing.id=id(110);existing.auto_from='2026-12-01T00:00:00Z';
  db.t.bank_transactions.push(tx(13));
  const changed=await saveRule(db,company,{...opts,rule:{...rule,id:existing.id}});
  assert.equal(changed.filled,1,company+' edit '+JSON.stringify(changed));
  assert.equal(existing.auto_from,null);
  db.t.bank_transactions=[tx(20,{created_at:'2027-01-01T00:00:00Z'})];
  if(company==='ktc')await applyExpenseRules(db,500); else await autoFillCompany(db,company,{source:'timer'});
  assert.equal(db.t.bank_transactions[0][field],'fees',company+' future');
}
(async()=>{for(const c of ['ktc','rtm','nextrade'])await run(c);console.log('PASS existing, edited and future rules with account, visibility, transfer, manual and date protections');})().catch(e=>{console.error(e);process.exitCode=1});
