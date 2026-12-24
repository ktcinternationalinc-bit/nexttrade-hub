// Offline only. Use the portal's real comparison, reconciliation and one-line write logic.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const sucrase = require('sucrase');
require('sucrase/register');
function compile(relative, stub, extra = '') {
  const file = path.resolve(__dirname, '..', relative);
  const mod = new Module(file);
  mod.filename = file;
  const local = Module.createRequire(file);
  mod.require = key => stub[key] || local(key);
  mod._compile(sucrase.transform(fs.readFileSync(file,'utf8') + extra,
    { transforms:['jsx','imports'], jsxRuntime:'automatic', filePath:file }).code, file);
  return mod.exports;
}
const ui = compile('src/components/BankStatementsPortal.jsx', {
  '../lib/supabase': {}, '../lib/hub-fetch': {hubFetch(){ throw Error('offline'); }}
});
const {diagnose,blocksStatementAdd,canAddOnDate} = require('../src/lib/statement-compare');
test('PNC empty month needs explicit zero totals on a complete PDF', () => {
  const {readStatement} = require('../src/lib/statement-reader');
  const page = rows => rows.flatMap((s,i)=>s.split('|').map((str,j)=>({str,x:20+j*125,y:730-i*15,w:str.length*4})));
  const read = (flow,second) => readStatement([page(['PNC Bank','Business Checking','Primary account number: XXXX-4567',
    'Page 1 of 2','For the period 08/21/2025 to 08/29/2025','Balance Summary',
    'Beginning|Deposits and|Checks and other|Ending','balance|other additions|deductions|balance',
    '0.00|'+flow+'|'+flow+'|0.00']),page(second)]).accounts[0];
  const zeros = ['Page 2 of 2','Total|0|0.00|Total|0|0.00'];
  assert.equal(read('0.00',zeros).verifiedNoActivity,true);
  assert.ok(!read('0.00',[])?.verifiedNoActivity);
  assert.ok(!read('5,000.00',['Page 2 of 2','Total|1|5,000.00|Total|1|5,000.00'])?.verifiedNoActivity);
});
const statement = {id:'m',account_key:'bank:4213:pnc',period_from:'2026-01-01',period_to:'2026-01-30',status:'open',
  effective:'open',revision:1,closing_minor:46741,closing_source:'read',opening_minor:null};
const d = {ok:true,company:'ktc',statement,account:{last_four:'4213',kind:'bank'},
  files:[{id:'file'}],can_open_pdf:true,rights:{payroll:true,upload:true,manage:true,approve:true,reconcile:true},
  prior:{effective:'reconciled',closing_minor:47941,period_to:'2025-12-31'},sum:{opening:47941},
  lines:[],missing_lines:[]};
const fee = {date:'2026-01-02',amount:-1200,text:'Service charge'};
const pdf = {periodFrom:statement.period_from,periodTo:statement.period_to,kind:'bank',lastFour:'4213',
  opening:47941,closing:46741,checked:true,unread:0,lines:[fee]};
const bank = {...fee,source:'feed',id:'fee'};
const ledger = {company:'ktc',source:'wave',hub:[],hub_opening:87941,bank_lines:[bank],
  cross:[bank],cross_from:'2025-11-03',can_reconcile_wave:true,can_fix:true};
test('a linked open account starts on the bank side even when the archive looks closer',()=>{
  const v=ui.statementComparison(d,pdf,{...ledger,hub:[bank],hub_opening:47941,bank_available:true,bank_lines:[]});
  assert.equal(v.j.bank_view,true);
  assert.equal(v.alternate.c.status,'agrees');
  assert.equal(v.c.counts.missing,1);
});
test('specific edits require bank evidence and an unchanged editable target',()=>{
  const choices=[{amount:-1199},{date:'2026-01-09'},{amount:1200}];
  for (const changes of choices){
    const line={...bank,...changes,in_period:true};
    const cm={...ui.statementComparison(d,pdf,{source:'feed',hub:[line]}),read:pdf};
    const map=new Map([[line.id,line]]);
    const items=diagnose(cm.c,{source:'feed'});
    const x=items.find(i=>i.directionCheck||['date_off','amount_off'].includes(i.kind));
    assert.ok(x,JSON.stringify(changes));
    const offer=ui.statementOffer(x,d,cm,map,false);
    assert.equal(offer.body.minor,fee.amount);assert.equal(offer.body.day,fee.date);
    assert.equal(offer.body.expected_minor,line.amount);
    assert.equal(ui.statementOffer(x,d,cm,new Map(),false),null);
    assert.equal(ui.statementOffer(x,d,{...cm,read:{...pdf,unread:1}},map,false),null);
    assert.equal(ui.statementOffer(x,{...d,statement:{...statement,status:'reconciled'}},cm,map,false),null);
    assert.equal(ui.statementOffer(x,{...d,lines:[{...bank,id:'other'}]},cm,map,false),null);
  }
});
test('never select the first of several possible opposite-direction corrections',()=>{
  const refunds=[{...bank,amount:1200},{...bank,id:'second',amount:1200}];
  for (const [lines,hub] of [[[fee],refunds],[[fee,fee],refunds.slice(0,1)]]) {
    const c=ui.statementComparison(d,{...pdf,lines,closing:pdf.opening-1200*lines.length},{source:'feed',hub}).c;
    const missing=diagnose(c,{source:'feed',canAdd:true}).filter(x=>x.kind==='missing');
    assert.equal(missing.length,lines.length);
    for(const x of missing){
      assert.equal(x.editTarget,undefined);assert.equal(x.directionCheck,undefined);
      assert.equal(x.suggest.action,'none');assert.match(x.why,/More than one/);
    }
  }
});
test('a duplicate removal requires a retained entry on the actual statement date',()=>{
  for (const day of ['09','02']) {
    const rows=[{...bank,date:'2026-01-'+day,in_period:true},{...bank,id:'second',date:day==='02'?'2026-01-03':'2026-01-10',in_period:true}];
    const detail={...d,lines:rows};
    const cm={...ui.statementComparison(detail,pdf,{source:'feed',hub:rows}),read:pdf};
    const offers=diagnose(cm.c,{source:'feed'}).map(x=>ui.statementOffer(x,detail,cm,new Map(rows.map(r=>[r.id,r])),false)).filter(Boolean);
    assert.equal(offers.length,day==='02'?1:0);
    if(offers.length)assert.equal(offers[0].body.line_id,'second');
  }
});
test('bank side wins when it matches. Preserve the $412 Wave discrepancy separately',()=>{
  const v=ui.statementComparison(d,pdf,ledger);
  assert.equal(v.c.status,'agrees');
  assert.equal(v.c.hub.opening,47941);
  assert.equal(v.c.hub.closing,46741);
  assert.equal(v.j.can_reconcile_wave,false);
  assert.equal(v.alternate.c.hub.closing,87941);
  const other=diagnose(v.alternate.c,{source:'wave',canAdd:true,alternate:v.j.hub});
  assert.equal(other.find(i=>i.kind==='missing').suggest.action,'bank_view');
  assert.equal(ui.statementComparison(d,pdf,{...ledger,bank_lines:[]}).j.source,'wave');
});
test('one-day posting shift, both directions of shift, and two legitimate identical expenses',()=>{
  for(const date of ['2026-01-01','2026-01-03']){
    let v=ui.statementComparison(d,pdf,{...ledger,bank_lines:[{...bank,date}]});
    assert.equal(v.c.status,'agrees');
    assert.equal(v.c.counts.match,1);
  }
  let doubled={...pdf,opening:49141,lines:[fee,fee]};
  let view=ui.statementComparison({...d,prior:{...d.prior,closing_minor:49141}},doubled,
    {...ledger,bank_lines:[bank,{...bank,id:'second'}]});
  assert.equal(view.c.counts.match,2);
  assert.equal(view.c.hub.money_out,2400);
  let single=ui.statementComparison({...d,prior:{...d.prior,closing_minor:49141}},doubled,{source:'feed',hub:[bank]});
  assert.equal(single.c.counts.missing,1);
  assert.ok(!diagnose(single.c,{source:'feed',canAdd:true}).some(i=>i.suggest.action==='add_line'));
});
test('zero activity requires verified totals. Zero and nonzero mid-year opening use the PDF exactly once',async()=>{
  for(const opening of [0,87941]){
    let s={...statement,period_from:'2025-08-01',period_to:'2025-08-29',closing_minor:opening};
    let first={...d,statement:s,prior:null,first_statement:true,sum:{opening:null}};
    let read={...pdf,periodFrom:s.period_from,periodTo:s.period_to,opening,closing:opening,lines:[],verifiedNoActivity:true};
    assert.equal(ui.statementComparison(first,read,{source:'feed',hub:[]}).c.status,'agrees');
    assert.equal(ui.statementComparison(first,{...read,checked:false},{source:'feed',hub:[]}).c.status,'unreadable');
    let writes=[];
    const unverified={...read,verifiedNoActivity:false};
    const {autoReconcilePlan}=require('../src/lib/statement-reconcile');
    const next={...d,account:{...d.account,bank_name:'PNC'},statement:s,sum:{opening},
      prior:{...d.prior,period_to:'2025-07-31',closing_minor:opening}};
    assert.ok(autoReconcilePlan(unverified,next).reasons.some(r=>r.includes('zero deposits')));
    assert.equal(autoReconcilePlan(read,next).ok,true);
    assert.equal(ui.statementComparison(first,unverified,{source:'feed',hub:[]}).c.status,'unreadable');
    const [blocked]=await ui.reconcileAccountStatements([s],()=>{},async b=>{
      if(b.action!=='detail') writes.push(b.action);
      return structuredClone(first);
    },()=>unverified);
    assert.equal(blocked.kind,'recheck');
    assert.deepEqual(writes,[]);
    const [result]=await ui.reconcileAccountStatements([s],()=>{},async b=>{
      if(b.action==='detail')return structuredClone(first);
      writes.push(b.action);
      if(b.action==='set_opening'){assert.equal(b.minor,opening);s.opening_minor=opening;s.opening_source='typed';first.sum.opening=opening;}
      if(b.action==='approve_opening')s.opening_approved_by_name='Admin';
      return {ok:true,revision:++s.revision,count:0};
    },()=>read);
    assert.deepEqual(writes,['set_opening','approve_opening','auto_reconcile']);
    assert.equal(result.kind,'reconciled');
  }
});
test('a Wave-only gap cannot backdate or duplicate the bank feed',()=>{
  const v={source:'wave',wave_last_day:'2026-10-31',can_add_line:true,cross_from:'2026-01-01'};
  assert.equal(canAddOnDate(v,'2025-12-31',true),false);
  assert.equal(canAddOnDate(v,'2026-01-02',false),false);
  assert.equal(canAddOnDate(v,'2026-01-02',true),true);
  assert.equal(canAddOnDate({...v,cross_from:null},'2026-01-02',true),false);
  assert.equal(canAddOnDate(v,'2026-11-01',false),true);
});
test('only a missing line with import permission gets an Add button',()=>{
  const v=ui.statementComparison(d,pdf,{source:'feed',hub:[]});
  for (const canAdd of [true,false]){
    const item=diagnose(v.c,{source:'feed',canAdd}).find(i=>i.kind==='missing');
    assert.equal(item.suggest.action,canAdd?'add_line':'none');
  }
});

test('matched debit leaves the next-day refund available, ambiguous direction stays blocked',()=>{
  const debit={...bank,amount:-10000};
  const refund={...fee,date:'2026-01-03',amount:10000,text:'Refund'};
  const lines=[debit,refund];
  const view=ui.statementComparison({...d,prior:null},{...pdf,opening:pdf.closing,lines},{source:'feed',hub:[debit]});
  const issue=diagnose(view.c,{source:'feed',canAdd:true,bankCandidates:[debit]}).find(i=>i.kind==='missing');
  assert.equal(issue.suggest.action,'add_line');
  assert.equal(blocksStatementAdd(refund,[refund],[debit]),true);
  assert.equal(blocksStatementAdd(refund,lines,[debit]),false);
  assert.equal(blocksStatementAdd(refund,lines,[debit,{...debit,id:'extra'}]),true);
  assert.equal(blocksStatementAdd(refund,lines,[debit,{...refund,date:'2026-01-04'}]),true);
});
function writer() {
  const saved=[];
  let rows=[], allowed=true, open=true;
  const values={plaid_accounts:{mask:'4213',connection_id:'conn',wave_business_id:'company',iso_currency:'USD'},
    bank_connections:{institution_name:'PNC',wave_business_id:'company',status:'manual'}};
  let twinIds=[];
  const who={canImport:true,profileId:'owner',ids:{ktc:'company'},db:{from(table){
    const q={select(){return q},eq(){return q},gte(){return q},lte(){return q},in(k,ids){twinIds=ids;return q},
      maybeSingle(){return {data:values[table]}},limit(){return {data:rows}},
      insert(r){assert.equal(table,'bank_transactions');q.record=r;return q},single(){
        if(saved.some(v=>v.plaid_transaction_id===q.record.plaid_transaction_id))return {error:{code:'23505'}};
        saved.push(q.record);return {data:{id:'fresh'}};
      }};
    return q;
  }}};
  const stub={'./audit-server':{audit:async()=>{}},'./account-twins-server':{accountTwins:async()=>({manual:['manual','linked']})},
    './server-permissions':{assertPermission:async()=>({ok:allowed})}};
  const add=compile('src/lib/statement-portal-server.js',stub,`
    export function testWrite(w,b,open) {
      detailAction = async()=>json(w.detail);
      statementRow = async()=>({s:{revision:1,status:open?'open':'reconciled'}});
      compareLinesAction = async(_,__,t)=>{ t.id='manual';t.revision=1;return json({can_add_line:true,source:'feed',statement_id:'m',hub:[]}); };
      return addStatementLine(w,b,{});
    }`).testWrite;
  const body={statement_id:'m',revision:1,file_id:'file',date:fee.date,amount:fee.amount,description:fee.text,
    confirmed:true,read:pdf,company:'rtm',target_plaid_account_id:'wrong'};
  who.detail=d;
  return {saved,run:(patch={})=>add(who,{...body,...patch},open),block:()=>{allowed=false},
    close:()=>{open=false},rows:r=>{rows=r},twins:()=>twinIds};
}
test('confirmed addition stays in scope, keeps evidence and cannot overwrite a repeat',async()=>{
  const w=writer();
  for(const bad of [{confirmed:false},{file_id:'old'},{revision:2},{date:'2025-12-30'},{amount:1200},
    {read:{...pdf,lastFour:'1234'}},{read:{...pdf,closing:300}}]) assert.ok(!(await w.run(bad)).ok);
  assert.equal(w.saved.length,0);
  assert.equal((await w.run()).ok,true);
  assert.equal((await w.run()).status,409);
  assert.equal(w.saved.length,1);
  assert.deepEqual(w.twins(),['manual','linked']);
  const row=w.saved[0];
  assert.equal(row.account_id,'manual');assert.equal(row.wave_business_id,'company');
  assert.equal(row.amount,12);assert.equal(row.direction,'out');
  assert.equal(row.raw.statement_line.file_id,'file');
});
test('an altered opening cannot hide a changed amount. Concurrent descriptions collide on one key',async()=>{
  const w=writer();
  const fake={...pdf,opening:48941,lines:[{...fee,amount:-2200}]};
  assert.equal((await w.run({read:fake,amount:-2200})).status,409);
  assert.equal(w.saved.length,0);
  const responses=await Promise.all([w.run(),w.run({description:'Service-charge'})]);
  assert.deepEqual(responses.map(x=>x.status).sort(),[200,409]);
  assert.equal(w.saved.length,1);
});
test('save rechecks permission, active period and duplicates on the linked account',async()=>{
  const w=writer();
  w.rows([{id:'next-day'}]); assert.equal((await w.run()).status,409);
  w.rows([]);w.close();assert.equal((await w.run()).status,409);
  w.block();assert.equal((await w.run()).status,403);
  assert.equal(w.saved.length,0);
});
