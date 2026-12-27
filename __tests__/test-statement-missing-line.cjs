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
const {statementAdditions,selectedAdditions}=require('../src/lib/statement-additions');
const {statementGroupRecords,statementImportRecord}=require('../src/lib/statement-import-record');
const {exactStatementFix}=require('../src/lib/statement-reconcile');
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
function mixedFixes() {
  const deposit={date:'2026-01-19',amount:59000,text:'Customer deposit'};
  const extra={date:'2026-01-27',amount:33500,text:'Other deposit'};
  const read={...pdf,fileId:'file',lines:[fee,deposit,extra],closing:pdf.closing+92500};
  const now={...d,statement:{...statement,closing_minor:read.closing},lines:[
    {...bank,amount:-1199,in_period:true},
    {...deposit,id:'deposit',source:'feed',date:'2026-01-25',in_period:true}
  ]};
  const view=()=>({ok:true,statement_id:'m',source:'feed',can_add_line:true,hub:structuredClone(now.lines)});
  const cm={...ui.statementComparison(now,read,view()),file:'file',read};
  const shown=structuredClone(now);
  const choices=ui.statementFixChoices(shown,cm);
  const writes=[];
  async function ask(b) {
    if(b.action==='detail')return structuredClone(now);
    if(b.action==='compare_lines')return view();
    assert.equal(b.statement_id,'m');assert.equal(b.revision,now.statement.revision);
    writes.push(b);
    if(b.action==='correct_line'){
      const l=now.lines.find(l=>l.id===b.line_id);
      assert.equal(l.amount,b.expected_minor);assert.equal(l.date,b.expected_day);
      Object.assign(l,{amount:b.minor,date:b.day,correction:'edited'});
      return {ok:true,revision:++now.statement.revision};
    }
    if(b.action==='add_statement_lines'){
      assert.equal(b.selected.length,1);assert.equal(b.selected[0].amount,extra.amount);
      now.lines.push({...extra,id:'new',source:'feed',in_period:true});
      return {ok:true,imported:1};
    }
    if(b.action==='auto_reconcile'){now.statement.status='reconciled';return {ok:true,count:3};}
    throw Error('Unexpected write '+b.action);
  }
  const run=(list=choices,call=ask)=>ui.applyStatementFixes(shown,cm,list,call,async()=>read);
  return {run,now,choices,ask,writes};
}
test('one selection applies amount and date suggestions, leaving an unchecked addition alone',async()=>{
  const h=mixedFixes();
  assert.equal(h.choices.length,3,JSON.stringify(h.choices));
  const React=require('react');
  const html=require('react-dom/server').renderToStaticMarkup(React.createElement(ui.FixChecklist,{choices:h.choices}));
  assert.equal((html.match(/type="checkbox"/g)||[]).length,3);
  const r=await h.run(h.choices.filter(c=>c.body));
  assert.equal(r.ok,true,r.text);assert.deepEqual(h.writes.map(b=>b.revision),[1,2]);
  assert.equal(h.now.lines[0].amount,-1200);assert.equal(h.now.lines[1].date,'2026-01-19');
  assert.equal(h.now.statement.status,'open');
});
test('one confirmation applies the selected corrections, imports the missing entry, then verifies the month',async()=>{
  const h=mixedFixes();
  const r=await h.run();
  assert.equal(r.ok,true,r.text);
  assert.deepEqual(h.writes.map(b=>b.action),['correct_line','correct_line','add_statement_lines','auto_reconcile']);
});
test('a stale selection, locked period or permission change stops the batch and reports earlier saves',async()=>{
  for(const change of [h=>h.now.statement.revision++,h=>h.now.statement.status='reconciled',
    h=>h.now.lines[0].amount=-1200,h=>h.now.rights={...h.now.rights,reconcile:false}]){
    const h=mixedFixes();change(h);
    assert.equal((await h.run()).ok,false);assert.equal(h.writes.length,0);
  }
  const h=mixedFixes();
  const result=await h.run(h.choices,async b=>{
    const r=await h.ask(b);if(b.action==='correct_line')h.now.statement.revision++;return r;
  });
  assert.equal(result.ok,false);assert.match(result.text,/1 of 3/);assert.equal(h.writes.length,1);
});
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

function repeated() {
  const lines=[100000,100000,100000,50000,50000].map(amount=>({date:'2026-01-10',amount,text:'Remote Online Deposit 3'}));
  const read={...pdf,lines,closing:pdf.opening+400000};
  const hub=[lines[0],lines[3]].map((l,i)=>({...l,text:'REMOTE ONLINE DEPOSIT #   3',id:'t'+i,in_period:true}));
  const detail={...d,files:[{id:'file',sha256:'hash'}],lines:hub,statement:{...statement,closing_minor:read.closing}};
  const view={can_add_line:true,source:'feed',hub};
  const groups=statementAdditions(detail,read,view);
  return {read,detail,view,groups};
}
test('statement counts and additions remain separate, including after a partial selection',()=>{
  const {read,detail,view,groups}=repeated();
  assert.deepEqual(groups.map(g=>[g.count,g.ids.length,g.missing]),[[3,1,2],[2,1,1]]);
  const React=require('react');
  const html=require('react-dom/server').renderToStaticMarkup(React.createElement(ui.SuggestedAdditions,{groups}));
  assert.match(html,/Confirm: add 3 lines/);assert.match(html,/2,500.00/);
  assert.equal((html.match(/type="checkbox"/g)||[]).length,2);
  assert.equal(selectedAdditions(groups,[groups[1]])[0].missing,1);
  assert.equal(selectedAdditions(groups,[groups[1],groups[1]]),null);
  for(const patch of [{missing:5},{ids:['wrong']},{amount:-100000},{text:'Other'}])
    assert.equal(selectedAdditions(groups,[{...groups[0],...patch}]),null);
  const records=statementGroupRecords({groups,company:'test',target:'acct',accountKey:'checking',evidence:{file_id:'file'}},{},{},'user');
  assert.deepEqual(records.map(r=>r.amount),[-1000,-1000,-500]);
  assert.deepEqual(records.map(r=>r.raw.statement_line.occurrence),[2,3,2]);
  assert.equal(new Set(records.map(r=>r.plaid_transaction_id)).size,3);
  const all=read.lines.map((l,i)=>({...l,in_period:true,id:'a'+i}));
  const some=all.slice(0,4);
  const left=statementAdditions({...detail,lines:some},read,{...view,hub:some});
  assert.deepEqual(left.map(g=>g.missing),[1]);
  assert.deepEqual(statementAdditions({...detail,lines:all},read,{...view,hub:all}),[]);
  assert.equal(exactStatementFix(read,{...detail,lines:all}).lines.length,5);
  assert.equal(exactStatementFix(read,{...detail,lines:all.map(l=>({...l,id:'same'}))}),null);
  assert.equal(exactStatementFix(read,{...detail,lines:some}),null);
  assert.equal(exactStatementFix(read,{...detail,lines:all.map((l,i)=>i?l:{...l,date:'2026-01-11'})}),null);
});
test('no grouped import for changed evidence, ambiguous neighbouring lines, or unsafe access',()=>{
  const {read,detail,view}=repeated();
  for(const patch of [{gap:true},{chain_break:true},{archive:{reconciled:true}},{can_open_pdf:false},
    {rights:{...detail.rights,upload:false}},{statement:{...detail.statement,status:'reconciled'}},
    {lines:detail.lines.map(l=>({...l,pending:true}))}])
    assert.deepEqual(statementAdditions({...detail,...patch},read,view),[]);
  for(const patch of [{checked:false},{unread:1},{lastFour:'9999'},{opening:0},{closing:0}])
    assert.deepEqual(statementAdditions(detail,{...read,...patch},view),[]);
  for(const patch of [{source:'wave'},{can_add_line:false},{hub:view.hub.map(l=>({...l,text:'Other'}))}])
    assert.deepEqual(statementAdditions(detail,read,{...view,...patch}),[]);
  const near={...view.hub[0],date:'2025-12-31',id:'other'};
  assert.deepEqual(statementAdditions(detail,read,{...view,hub:[...view.hub,near]}).map(g=>g.amount),[50000]);
});
test('first occurrence shares the single-line id, retries collide and withdrawals keep their sign',()=>{
  const plan={accountKey:'test',target:'manual',company:'a',groups:[{date:fee.date,amount:fee.amount,text:fee.text,count:2,ids:[],missing:2}]};
  const single=statementImportRecord(plan,{},{},{date:fee.date,direction:'out',amount_abs:12,name:fee.text},'test');
  const records=statementGroupRecords(plan,{},{},'test');
  assert.equal(records[0].plaid_transaction_id,single.plaid_transaction_id);
  assert.equal(records[0].amount,12);
  assert.deepEqual(records.map(r=>r.plaid_transaction_id),statementGroupRecords(plan,{},{},'other').map(r=>r.plaid_transaction_id));
});

test('batch endpoint recounts the stored PDF, rechecks linked accounts, and inserts once',async()=>{
  const {read,detail,view,groups}=repeated();
  const buf=Buffer.from('fixture');
  detail.files[0]={id:'file',bytes:buf.length,sha256:require('crypto').createHash('sha256').update(buf).digest('hex')};
  let allowed=true,open=true,logged=0,stored=read;
  const inserted=[];
  const nearby=view.hub.map(l=>({id:l.id,date:l.date,direction:'in',amount_abs:l.amount/100}));
  const who={canImport:true,profileId:'owner',ids:{ktc:'company'},db:{from(table){
    const q={eq(){return q},in(k,list){assert.deepEqual(list,['manual','linked']);return q},
      select(){return q},or(){return {data:nearby,count:nearby.length}},
      maybeSingle(){return {data:table==='plaid_accounts'?{mask:'4213',connection_id:'conn',wave_business_id:'company'}:
        {institution_name:'Bank',status:'manual'}}},
      insert(rows){
        assert.equal(table,'bank_transactions');
        if(rows.some(r=>inserted.some(l=>r.plaid_transaction_id===l.plaid_transaction_id)))return {select:()=>({error:{code:'23505'}})};
        inserted.push(...rows);q.data=rows.map((_,i)=>({id:'new'+i}));return q;
      }};
    return q;
  }}};
  const stub={'./audit-server':{audit:async()=>{logged++}},'./account-twins-server':{accountTwins:async()=>({manual:['manual','linked']})},
    './server-permissions':{assertPermission:async()=>({ok:allowed})},'./statement-reader':{readStatement:()=>({accounts:[stored]})},
    './pdf-statement-browser':{readPdfPagesInBrowser:async()=>[]},'pdfjs-dist/legacy/build/pdf.worker':{}};
  const write=compile('src/lib/statement-portal-server.js',stub,`
    export function testBatch(w,b,detail,view,buf,open) {
      detailAction=async()=>json(detail);
      fileForOpen=async()=>({f:{storage_path:'file'}});
      readObject=async()=>({buf});
      statementRow=async()=>({s:{revision:1,status:open?'open':'reconciled'}});
      compareLinesAction=async(_,__,t)=>{t.id='manual';t.revision=1;return json({...view,statement_id:'m'})};
      return addStatementLine(w,b,{});
    }`).testBatch;
  const run=(patch={})=>write(who,{action:'add_statement_lines',statement_id:'m',revision:1,file_id:'file',
    confirmed:true,selected:groups,read,company:'wrong',...patch},detail,view,buf,open);
  for(const patch of [{confirmed:false},{file_id:'other'},{revision:2},{selected:[{...groups[0],missing:3}]}])
    assert.equal((await run(patch)).status,409);
  allowed=false;assert.equal((await run()).status,403);allowed=true;
  stored={...read,lines:read.lines.slice(1)};assert.equal((await run()).status,409);
  stored=null;const unread=await run();assert.equal(unread.status,409);assert.equal((await unread.json()).code,'pdf_unread');stored=read;
  nearby.push({...nearby[0],id:'pending',pending:true});assert.equal((await run()).status,409);nearby.pop();
  open=false;assert.equal((await run()).status,409);open=true;
  assert.equal(inserted.length,0);
  const results=await Promise.all([run(),run()]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal(logged,1);
  assert.equal(inserted.length,3);
  assert.ok(inserted.every(l=>l.account_id==='manual' && l.wave_business_id==='company' && l.raw.imported_by==='owner'));
});
