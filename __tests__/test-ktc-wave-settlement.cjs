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
const { cashSegment } = require('../src/lib/ktc-cash-server');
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
test('missing, ambiguous or mismatched vendor bills stay restricted with no invented category',()=>{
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
// This bank and its journal fall on opposite sides of a year boundary.
// Only the matching routine needs the adjacent day's category evidence.
async function yearEdge(mode, period, access={}, reverse=false) {
  const dec='2025-12-31',jan='2026-01-01', day=reverse?jan:dec, posted=reverse?dec:jan;
  const number='edge-id', touched=[];
  const tx={id:number,account_id:'edge',date:day,posted_date:day,bank_source:'PNC',direction:'out',amount_abs:20.01,
    wave_business_id:US_WAVE_BUSINESS_ID,category_verified:false,classification:'general',category_source:'classification',
    iso_currency:'USD',pending:false,name:'Adjacent bank reference'};
  const journal=[line('edge-pay','Expense','Original',2001,{},posted),
    line('edge-pay','Cash and Bank','Business Checking (248)',-2001,{},posted)];
  const tables={
    bank_transactions:[tx],
    plaid_accounts:[{wave_business_id:US_WAVE_BUSINESS_ID,mask:'4248',plaid_account_id:'edge',is_private:mode==='private'}],
    hub_audit_log:mode==='pick'?[{entity_id:number,details:{company:'ktc',cash_pick:true,after:'general'}}]:[],
    bank_transaction_splits:['split','payroll','invalid'].includes(mode)?
      [{bank_transaction_id:number,category:'general',split_amount:10},
       {bank_transaction_id:number,category:mode==='payroll'?'staff_payroll':'general',split_amount:mode==='invalid'?1:10.01}]:[],
    expense_categories:[{key:'general',label:'General',kind:'expense'},{key:'staff_payroll',label:'Salaries',kind:'expense'}]
  };
  const mock={
    async rpc(name,args){return {data:name==='wave_history_ledger_lines'&&args.p_from<=posted&&posted<=args.p_to?journal:[]};},
    from(table){
      let data=tables[table]||[];
      const q={then(a,b){return Promise.resolve({data}).then(a,b);},
        in(k,ids){touched.push(table);data=data.filter(r=>ids.includes(r[k]));return q;}};
      for(const k of ['eq','select','not','gte','lte','order','limit','range','or'])q[k]=()=>q;
      return q;
    }
  };
  const s={from:period==='jan'?jan:'2025-01-01',to:period==='dec'?dec:'2026-12-31',source:'wave_ktc'};
  const out={notes:[]}, viewer={privateAll:false,payroll:true,...access};
  const result=await cashSegment(mock,viewer,s,out);
  assert.ok(!result.fail,result.fail);
  const detail=cashDetails(result,s.source,()=>true,viewer);
  return {sum:net(result.rows),out,detail,touched,source:s.evidence,rows:result.rows};
}
test('separate years agree with both years together for saved splits, audited picks and unedited history',async()=>{
  for(const mode of ['split','pick','plain']) for(const reverse of [false,true]) {
    const [dec,jan,both]=await Promise.all(['dec','jan','both'].map(p=>yearEdge(mode,p,{},reverse)));
    const [bankDay,journalDay]=reverse?[jan,dec]:[dec,jan];
    assert.deepEqual([bankDay.sum,journalDay.sum,both.sum],mode==='plain'?[0,-2001,-2001]:[-2001,0,-2001],mode);
    assert.equal(dec.sum+jan.sum,both.sum);
    assert.equal((mode==='plain'?bankDay:journalDay).detail.rows.length,0);
    assert.ok(!journalDay.out.private_left_out);assert.deepEqual(journalDay.out.notes,[]);
    assert.doesNotMatch(JSON.stringify(journalDay.detail),/Adjacent bank reference/);
  }
});
test('adjacent rows respect private accounts, history floors, payroll, counts and review notes',async()=>{
  const priv=await yearEdge('private','jan');
  assert.deepEqual(priv.touched,[]);assert.equal(priv.rows.length,0);assert.ok(!priv.out.private_left_out);
  assert.equal((await yearEdge('private','dec')).out.private_left_out,1);
  const limited=await yearEdge('pick','jan',{historyFloor:'2026-01-01'});
  assert.deepEqual(limited.touched,[]);assert.equal(limited.sum,-2001);
  const offPeriod=await yearEdge('payroll','jan',{payroll:false});
  assert.equal(offPeriod.rows.length,0);assert.deepEqual(offPeriod.out.notes,[]);
  assert.doesNotMatch(JSON.stringify(offPeriod),/2001|20\.01|Salaries|Adjacent bank reference/);
  const restricted=await yearEdge('payroll','dec',{payroll:false});
  assert.equal(restricted.detail.rows.length,0);
  assert.equal((await yearEdge('payroll','dec')).sum,-2001);
  assert.deepEqual((await yearEdge('invalid','jan')).out.notes,[]);
  assert.equal((await yearEdge('invalid','dec')).out.notes.length,1);
});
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
test('ordinary customer receipts stay visible with verified, missing, stale or taxed invoices',async()=>{
  who.payroll=false; failLookup=false; bank=[];
  const old=original.map(l=>({...l,posted_date:'2023-12-01'}));
  const taxed=original.map((l,i)=>i===2?{...l,account_type:'Sales Tax',account_group:'Liability'}:l);
  for(const [docs,account,credit] of [[original,'Product sales',900],[[],RECEIPTS,1000],
    [old,RECEIPTS,1000],[taxed,RECEIPTS,1000]]) {
    ledger=[...docs,...receipt];
    const {rows}=archiveCash(ledger);
    assert.equal(net(rows),1000);assert.ok(rows.every(r=>!r.restricted && !r.payroll));
    assert.ok(cashSummary(rows,'wave_ktc').every(r=>!r.payroll));
    for(const name of ['profit_loss','ie_categories','pnl_months']){
      const res=await report(name);assert.equal(res.status,200);assert.equal(res.body.data.net_minor,1000);
    }
    for(const name of ['drill','ie_lines']){
      const res=await report(name,{account});assert.equal(res.status,200);assert.equal(res.body.data.credit_minor,credit);
    }
  }
});
test('customer receipts with real payroll evidence remain protected regardless of invoice verification',async()=>{
  who.payroll=false; failLookup=false; bank=[];
  const sensitive=original.map((l,i)=>i===1?{...l,memo:'Payroll allocation'}:l);
  const invalid=sensitive.map((l,i)=>i===2?{...l,account_group:'Liability'}:l);
  for(const entries of [[...sensitive,...receipt],[...invalid,...receipt],
    receipt.map(l=>({...l,description:'Payroll allocation'}))]) {
    ledger=entries;
    const {rows}=archiveCash(ledger);
    assert.ok(rows.length && rows.every(r=>r.payroll));
    assert.equal(cashDetails({rows,archive:ledger},'wave_ktc',()=>true,who).rows.length,0);
    for(const name of ['profit_loss','ie_categories','pnl_months','drill','ie_lines']){
      const denied=await report(name,{account:rows[0].account});assert.equal(denied.status,403);
      assert.doesNotMatch(JSON.stringify(denied.body),/Payroll allocation|Customer A/);
    }
    who.payroll=true;assert.equal((await report('profit_loss')).body.data.net_minor,1000);who.payroll=false;
  }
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
