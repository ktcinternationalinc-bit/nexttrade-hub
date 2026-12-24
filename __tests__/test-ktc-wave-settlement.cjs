// Synthetic only. No network, DB writes, user details or actual amounts.
const assert = require('node:assert/strict');
const { test } = require('node:test');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
global.fetch = async () => { throw Error('Offline'); };
require('sucrase/register');
const { archiveCash, bankCash, cashDetails, cashSummary, RECEIPTS } = require('../src/lib/ktc-cash');
const { combineKtcSources } = require('../src/lib/ktc-cash-reconciliation');
const { mergePnl } = require('../src/lib/tax-pack-reports');
const { mergeIncomeExpenses } = require('../src/lib/portal-income-expenses');
const { US_WAVE_BUSINESS_ID } = require('../src/lib/business-of');
const AP = 'System Payable Bill', AR = 'System Receivable Invoice';
const from = '2025-02-01', to = '2025-02-28', prior = '2024-12-19';
const bill = {bill_number:'B1',vendor:'Vendor A'};
const invoice = {invoice_number:'I1',customer:'Customer A'};
function line(id,type,name,amount,doc={},date=from) {
  return { wave_transaction_id:id, posted_date:date, account_type:type, account_name:name,
    account_group:type === AP ? 'Liability' : [AR,'Cash and Bank'].includes(type) ? 'Asset' :
      ['Income','Other Income'].includes(type) ? 'Income' : 'Expense',
    debit_minor:Math.max(amount,0),credit_minor:Math.max(-amount,0),...doc };
}
function issued(id,type,doc,items) {
  const sum=items.reduce((s,p)=>s+p[2],0);
  return [line(id,type,'Document',-sum,doc,prior),...items.map(([t,n,v])=>line(id,t,n,v,doc,prior))];
}
function payment(id,type,doc,v) {
  return [line(id,type,'Settlement',v,doc),line(id,'Cash and Bank','Business Checking (094)',-v)];
}
const payroll = issued('a',AP,bill,[['Payroll Expense','Protected staff cost',6789]]);
const paid = payment('b',AP,bill,6789);
const original = issued('c',AR,invoice,[['Income','Product sales',-900],['Other Income','Handling',-100]]);
const receipt = payment('d',AR,invoice,-1000);
function net(rows) {
  const parts=[{source:'wave_ktc',rows:cashSummary(rows,'wave_ktc')}];
  const result=mergePnl(parts).net_minor;
  assert.equal(mergeIncomeExpenses(parts).net_minor,result);
  return result;
}
test('paid payroll retains sensitivity across summary, detail, export and party collisions',()=>{
  const entries = [...payroll,...paid], before=JSON.stringify(entries);
  const { rows } = archiveCash(entries);
  assert.equal(rows.length,1); assert.equal(rows[0].account,'Protected staff cost');
  assert.equal(rows[0].payroll,true); assert.equal(net(rows),-6789);
  assert.equal(cashSummary(rows,'wave_ktc')[0].payroll,true);
  assert.equal(cashDetails({rows,archive:entries},'wave_ktc',()=>true,{payroll:false}).rows.length,0);
  const allowed=cashDetails({rows,archive:entries},'wave_ktc',()=>true,{payroll:true}).rows[0];
  assert.equal(allowed.date,from); assert.equal(allowed.debit_minor,6789);
  assert.equal(JSON.stringify(entries),before);
  const sameNumber=issued('e',AP,{...bill,vendor:'Vendor B'},[['Expense','Supplies',6789]]);
  assert.equal(archiveCash([...entries,...sameNumber]).rows[0].account,'Protected staff cost');
});
test('full invoice split is exact, partial split stays whole, single partial and returns use category',()=>{
  const {rows,totals} = archiveCash([...original,...receipt]);
  assert.deepEqual(rows.map(r=>[r.account,r.line.credit_minor]),[['Product sales',900],['Handling',100]]);
  assert.equal(net(rows),1000);assert.equal(totals.collected,1000);
  const partial = archiveCash([...original,...payment('h',AR,invoice,-333)]).rows;
  assert.equal(partial[0].account,RECEIPTS);assert.equal(net(partial),333);
  const one=issued('i',AP,bill,[['Cost of Goods Sold','Freight',5000]]);
  const out=archiveCash([...one,...payment('j',AP,bill,2000),...payment('k',AP,bill,-300)]).rows;
  assert.deepEqual(out.map(r=>r.group),['cogs','cogs']);assert.equal(net(out),-1700);
});
test('missing, ambiguous or mismatched originals stay restricted with no invented category',()=>{
  const other=issued('z',AP,bill,[['Expense','Supplies',6789]]);
  for(const docs of [[],[...other,...payroll],issued('g',AP,{...bill,vendor:'Other'},[['Expense','Supplies',6789]])]){
    const entries=[...docs,...paid],{rows}=archiveCash(entries);
    assert.equal(rows[0].account,'Vendor bills paid');assert.equal(rows[0].restricted,true);
    assert.equal(net(rows),-6789);
    assert.equal(cashDetails({rows,archive:entries},'wave_ktc',()=>true,{payroll:false}).rows.length,0);
  }
});
test('a bank copy replacing a restricted journal retains protection',()=>{
  const entry={id:'abc',account_id:'q',date:from,amount_abs:67.89,direction:'out',category_verified:true};
  const result=combineKtcSources(paid,[entry],{labels:{q:'Account 1094'}},true,to,new Set(['b']));
  assert.equal(result.bank[0].waveRestricted,true);assert.equal(entry.waveRestricted,undefined);
});
const who={companies:['ktc'],payroll:false,privateAll:false,superAdmin:false};
let ledger=[],bank=[],failLookup=false;
const db={
  async rpc(name,args){
    if(name!=='wave_history_ledger_lines')return {data:[]};
    if(failLookup && args.p_from<prior)return {error:{message:'blocked'}};
    return {data:ledger.filter(l=>l.posted_date>=args.p_from&&l.posted_date<=args.p_to)};
  },
  from(table){
    let data=({bank_transactions:bank,plaid_accounts:[{wave_business_id:US_WAVE_BUSINESS_ID,mask:'1094',plaid_account_id:'q'}],
      expense_categories:[{key:'general',label:'General',kind:'expense'}]})[table]||[];
    const q={then(a,b){return Promise.resolve({data}).then(a,b)}};
    for(const k of ['eq','select','not','gte','lte','order','limit','range','or','in'])q[k]=()=>q;
    return q;
  }
};
const identity=require.resolve('../src/lib/tax-pack-identity');
require.cache[identity]={loaded:true,exports:{taxPackIdentity:async()=>({...who,db})}};
const route=require('../src/app/api/accounting/tax-pack/route');
async function report(report,extra={}){
  const req=new Request('https://hub.test/api/accounting/tax-pack',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({company:'ktc',from,to,basis:'cash',report,...extra})});
  const res=await route.POST(req);return {status:res.status,body:await res.json()};
}
test('actual KTC cash route checks before summaries, monthly views, detail, download data and notes',async()=>{
  ledger=[...payroll,...paid];
  for(const name of ['profit_loss','ie_categories','pnl_months','drill','ie_lines']){
    const deny=await report(name,{account:'Vendor bills paid'});
    assert.equal(deny.status,403,JSON.stringify(deny.body));
    assert(!JSON.stringify(deny.body).match(/6789|Protected staff cost|Vendor A/));
  }
  who.payroll=true;
  for(const name of ['profit_loss','ie_categories','pnl_months']){
    const ok=await report(name);assert.equal(ok.status,200);assert.equal(ok.body.data.net_minor,-6789);
  }
  for(const name of ['drill','ie_lines']){
    const ok=await report(name,{account:'Protected staff cost'});assert.equal(ok.status,200);
    assert.equal(ok.body.data.debit_minor,6789);
  }
  who.payroll=false;
  ledger=[...original,...receipt];
  const ok=await report('profit_loss');assert.equal(ok.status,200);assert.equal(ok.body.data.net_minor,1000);
  assert.match(JSON.stringify(ok.body),/Product sales/);
  ledger=paid;assert.equal((await report('profit_loss')).status,403);
  ledger=[...payroll,...paid];
  bank=[{id:'abc',account_id:'q',date:from,posted_date:from,bank_source:'PNC',direction:'out',amount_abs:67.89,
    wave_business_id:US_WAVE_BUSINESS_ID,category_verified:true,classification:'general',iso_currency:'USD',pending:false}];
  assert.equal((await report('profit_loss')).status,403);
  who.payroll=true;assert.equal((await report('profit_loss')).body.data.net_minor,-6789);
  failLookup=true;assert.equal((await report('profit_loss')).status,503);
});
test('payroll named only on the vendor or customer protects a generic settlement',async()=>{
  who.payroll=false; failLookup=false; bank=[];
  for(const [type,doc,value] of [[AP,{...bill,vendor:'Payroll Services'},6789],
    [AR,{...invoice,customer:'Payroll Services'},-6789]]) {
    ledger=[...issued('doc',type,doc,[[type===AP?'Expense':'Income','General',value]]),
      ...payment('paid',type,doc,value)];
    for(const key of ['profit_loss','ie_categories','pnl_months','drill','ie_lines']) {
      const res=await report(key,{account:'General'});
      assert.equal(res.status,403);
      assert.doesNotMatch(JSON.stringify(res.body),/6789|67\.89|Payroll Services/);
    }
  }
});
test('generic bank labels cannot override payroll descriptions, merchants or category keys',async()=>{
  ledger=[]; who.payroll=false; failLookup=false;
  const base={id:'abc',account_id:'q',date:from,posted_date:from,bank_source:'PNC',direction:'out',amount_abs:67.89,
    wave_business_id:US_WAVE_BUSINESS_ID,category_verified:true,classification:'general',iso_currency:'USD',pending:false};
  for(const detail of [{name:'PAYROLL EXPENSE'},{merchant_name:'Wages Provider'},{classification:'staff_payroll_tax'}]){
    bank=[{...base,...detail}];
    assert.equal((await report('profit_loss')).status,403);
    for(const key of ['drill','ie_lines']) {
      const res=await report(key,{account:detail.classification?'Uncategorized Expense':'General'});
      assert.ok([200,403].includes(res.status));
      assert.doesNotMatch(JSON.stringify(res.body),/6789|67\.89|PAYROLL EXPENSE|Wages Provider/);
    }
  }
  const split=bankCash([{...base,parts:[{category:'general',minor:6788},{category:'payroll_tax',minor:1}]}],
    {labels:{q:'Test'},cards:{},payroll:{}},[{key:'general',label:'General',kind:'expense'}]);
  assert.equal(split.rows.length,2); assert.ok(split.rows.every(r=>r.payroll));
  assert.equal(cashDetails({...split,archive:[]},'wave_ktc',()=>true,who).rows.length,0);
  who.payroll=true;
  assert.equal((await report('profit_loss')).body.data.net_minor,-6789);
});
test('a retained Wave journal inherits payroll from the bank copy it replaces',async()=>{
  who.payroll=false; failLookup=false;
  ledger=[...issued('doc',AP,bill,[['Expense','General',6789]]),...paid];
  bank=[{id:'abc',account_id:'q',date:from,posted_date:from,bank_source:'PNC',direction:'out',amount_abs:67.89,
    wave_business_id:US_WAVE_BUSINESS_ID,category_verified:false,name:'PAYROLL',classification:'general',iso_currency:'USD',pending:false}];
  for(const key of ['profit_loss','ie_categories','pnl_months','drill','ie_lines']) {
    const res=await report(key,{account:'General'});
    assert.equal(res.status,403);
    assert.doesNotMatch(JSON.stringify(res.body),/6789|67\.89|Vendor A/);
  }
  assert.ok(ledger.every(l=>!l.bankPayroll));
  who.payroll=true;
  assert.equal((await report('profit_loss')).body.data.net_minor,-6789);
});
test('source notes withhold amounts on noncash payroll and excluded payroll card payments',async()=>{
  bank=[]; failLookup=false;
  ledger=[...issued('doc',AR,{...invoice,customer:'Payroll Services'},[['Income','General',-6789]])
    .map(l=>({...l,posted_date:from})),
    line('excluded','Expense','General',3456,{description:'AMERICAN EXPRESS ACH PMT',vendor:'Payroll Services'})];
  for(const key of ['profit_loss','drill','ie_lines']) {
    who.payroll=false;
    const restricted=await report(key,{account:'General'});
    assert.equal(restricted.status,200);
    assert.doesNotMatch(JSON.stringify(restricted.body),/6789|67\.89|3456|34\.56|Payroll Services/);
    who.payroll=true;
    const allowed=await report(key,{account:'General'});
    assert.equal(allowed.status,200);
    assert.match(JSON.stringify(allowed.body),/67\.89/);
    assert.match(JSON.stringify(allowed.body),/34\.56/);
  }
});
