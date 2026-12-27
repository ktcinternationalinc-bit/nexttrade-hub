// v55.83-AHH + AHN — why + suggested fix + the fix buttons + Reconcile accepting the 2025 archive months first, on the real statement panel with synthetic API/PDF boundaries (made-up data; no live records, no outside requests).
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..'), output = path.join(root, '.qa-statement-fixes');
const files = ['src/components/BankStatementsPortal.jsx', 'src/lib/statement-reconcile.js', 'src/lib/statement-report.js', 'src/lib/statement-multi.js', 'src/lib/statement-compare.js', 'src/lib/statement-additions.js'];
const modules = files.map(file => {
  let source = fs.readFileSync(path.join(root, file), 'utf8');
  if (file.endsWith('.jsx')) source += '\nexport { StatementPanel };';
  return JSON.stringify(file) + ':function(module,exports,require){var React=window.React;\n' + require('sucrase').transform(source, {transforms:['jsx','imports'], jsxRuntime:'classic', filePath:file}).code + '\n}';
}).join(',');
const pdf = Buffer.from('synthetic-statement'), digest = crypto.createHash('sha256').update(pdf).digest('hex');
const app = `
const modules={${modules}},cache={};
function load(file){if(cache[file])return cache[file].exports;const m={exports:{}};cache[file]=m;modules[file](m,m.exports,name=>{
if(name==='react')return React;
if(name==='./BankCompanyForm')return {default:()=>null};
if(name.endsWith('/et-time'))return {todayET:()=> '2026-02-01'};
if(name.endsWith('/supabase'))return {supabase:{}};
if(name.endsWith('/hub-fetch'))return {hubFetch:(...args)=>window.apiFetch(...args)};
if(name.endsWith('/statement-reader'))return {readStatement:()=>({accounts:[window.read]}),accountForLastFour:(r,n)=>r.accounts.find(a=>a.lastFour===n),lineWordsOff:r=>r&&r.lines?Object.assign({},r,{lines:r.lines.map(l=>({date:l.date,amount:l.amount}))}):r};
if(name.endsWith('/pdf-statement-browser'))return {readPdfPagesInBrowser:async()=>[]};
let parts=file.split('/');parts.pop();for(const p of name.split('/')){if(p==='..')parts.pop();else if(p!=='.')parts.push(p);}let target=parts.join('/');if(!/\\.(jsx|js)$/.test(target))target+='.js';return load(target);
});return m.exports;}
window.calls=[];window.dialogs=[];
window.hubAll=[
 {id:'w:1',date:'2026-01-01',amount:-10000,text:'Created Transfer: AUTOMATIC PAYMENT - THANK',category:'Transfer Clearing',source:'wave',ref:{wave_transaction_id:'CT1',wave_date:'2026-01-01'}},
 {id:'w:2',date:'2026-01-02',amount:-10000,text:'Fixture card payment',category:'Cost of goods sold',source:'wave',ref:{wave_transaction_id:'DL1',wave_date:'2026-01-02'}},
 {id:'w:3',date:'2026-01-10',amount:50000,text:'Fixture deposit',category:'Sales',source:'wave',ref:{wave_transaction_id:'D1',wave_date:'2026-01-10'}},
 {id:'w:4',date:'2026-01-20',amount:-5000,text:'Fixture fee',category:'Bank fees',source:'wave',ref:{wave_transaction_id:'E1',wave_date:'2026-01-20'}}];
window.out={};window.fixes=[];
window.cmp=()=>({ok:true,company:'ktc',source:'wave',wave_last_day:'2026-10-31',wave_accounts:['FIXTURE CHECKING (101)'],own_accounts:['FIXTURE CHECKING (101)','FIXTURE CARD (416)'],cross:[],cross_from:null,
 hub_opening:100000,hub_opening_words:'the Wave record up to 2025-12-31',hub:hubAll.filter(h=>!out[h.ref.wave_transaction_id]),neighbours:[],fixes:structuredClone(fixes),fix_sql:true,
 can_fix:d.statement.status==='open',can_reconcile_wave:d.statement.status==='open',can_note:d.statement.status==='open',fix_range:{from:'2026-01-01',to:'2026-10-31'},window:{from:'2025-12-22',to:'2026-02-10'}});
window.read={lastFour:'0101',kind:'bank',periodFrom:'2026-01-01',periodTo:'2026-01-31',checked:true,opening:100000,closing:135000,lines:[{date:'2026-01-02',amount:-10000,text:'FIXTURE CARD CO PAYMENT WORDS'},{date:'2026-01-10',amount:50000,text:'FIXTURE DEPOSIT WORDS'},{date:'2026-01-20',amount:-5000,text:'FIXTURE FEE WORDS'}]};
window.d={ok:true,company:'ktc',company_name:'Synthetic company',rights:{view:true,reconcile:true,payroll:true},can_open_pdf:true,can_reopen:false,
statement:{id:'st1',account_key:'acc101',status:'open',effective:'open',period_from:'2026-01-01',period_to:'2026-01-31',closing_minor:135000,revision:3,changed_lines:0},
account:{kind:'bank',last_four:'0101',bank_name:'Test Bank'},prior:{id:'st0',period_to:'2025-12-31',closing_minor:100000,status:'open',effective:'open'},prior_archive:{reconciled:true,check:{state:'agrees'}},first_statement:false,
sum:{opening:100000,closing:135000,cleared_in:0,cleared_out:0,cleared_count:0,book:100000,difference:35000},outstanding:{in:0,out:0,count:0},report:{},
too_many_lines:false,payroll_hidden_count:0,missing_lines:[],events:[],files:[{id:'pdf1',uploaded_at:'2026-02-01T00:00:00Z',original_name:'test.pdf',bytes:${pdf.length},uploaded_by_name:'Test user'}],lines:[]};
let fid=0;
window.acc=[{id:'stO',company:'ktc',account_key:'acc101',period_from:'2025-10-01',period_to:'2025-10-31',revision:1},{id:'stN',company:'ktc',account_key:'acc101',period_from:'2025-11-01',period_to:'2025-11-30',revision:1},{id:'st0',company:'ktc',account_key:'acc101',period_from:'2025-12-01',period_to:'2025-12-31',revision:1},{id:'stX',company:'ktc',account_key:'other',period_from:'2025-12-01',period_to:'2025-12-31',revision:1}];
window.accepted={};window.failAccept=null;
window.apiFetch=async(url,options)=>{let b=JSON.parse(options.body);calls.push(b);await new Promise(r=>setTimeout(r,15));let data;
if(b.action==='detail')data=structuredClone(d);
else if(b.action==='open_start')data={ok:true,parts:1,bytes:${pdf.length},sha256:'${digest}',ticket:'fixture',expires_at:0};
else if(b.action==='open_part')return new Response(new Uint8Array(${JSON.stringify([...pdf])}),{headers:{'content-type':'application/octet-stream'}});
else if(b.action==='compare_lines')data=cmp();
else if(b.action==='fix_exclude'){out[b.wave_transaction_id]=true;const h=hubAll.find(x=>x.ref.wave_transaction_id===b.wave_transaction_id);
 fixes.forEach(f=>{f.can_undo=false;});
 fixes.push({id:++fid,kind:'exclude',wave_transaction_id:b.wave_transaction_id,undo_of:null,reason:b.reason,fixed_by_name:'Test user',fixed_at:'2026-12-13T08:00:00Z',undone:false,can_undo:true,from:null,to:null,
  lines:[{account:'FIXTURE CHECKING (101)',type:'Cash and Bank',date:h.date,debit_minor:0,credit_minor:-h.amount,description:h.text}]});data={ok:true,fix_id:fid,lines:[]};}
else if(b.action==='fix_undo'){const f=fixes.find(x=>x.id===b.fix_id);delete out[f.wave_transaction_id];f.undone=true;f.can_undo=false;
 fixes.push({id:++fid,kind:'undo',wave_transaction_id:f.wave_transaction_id,undo_of:f.id,reason:b.reason,fixed_by_name:'Test user',fixed_at:'2026-12-13T08:05:00Z',undone:false,can_undo:false,lines:f.lines});data={ok:true,fix_id:fid,lines:[]};}
else if(b.action==='archive_accept'){if(b.statement_id===failAccept)data={ok:false,code:'archive_differs',error:'Fixture: the archive closing differs'};else if(accepted[b.statement_id])data={ok:false,error:'Fixture: already accepted'};else{accepted[b.statement_id]=true;data={ok:true};}}
else if(b.action==='reconcile_wave'&&!acc.filter(s=>s.account_key==='acc101').every(s=>accepted[s.id]))data={ok:false,code:'prior_open',error:'Reconcile the previous statement (ending 2025-12-31) first.'};
else if(b.action==='reconcile_wave'){d.statement.status=d.statement.effective='reconciled';d.statement.reconciled_basis='wave';d.statement.reconciled_at='2026-12-13T08:10:00Z';d.statement.reconciled_by_name='Test user';d.statement.revision++;data={ok:true,revision:d.statement.revision,basis:'wave'};}
else if(b.action==='reconcile_note')data={ok:false,error:'Fixture: not used'};
else throw Error('Unexpected action '+b.action);
return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});};
let reactRoot=ReactDOM.createRoot(document.getElementById('app')),key=0;
window.opened=[];
window.mount=()=>reactRoot.render(React.createElement(load('src/components/BankStatementsPortal.jsx').StatementPanel,{key:++key,id:'st1',acceptable:acc.filter(s=>!accepted[s.id]),readCache:{current:{}},onChanged:()=>{},onClose:()=>{},onOpen:sid=>opened.push(sid)}));mount();`;
async function main(){
fs.mkdirSync(output,{recursive:true});const assets={'/app.js':app,'/react.js':fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')),'umd/react.development.js')),'/react-dom.js':fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')),'umd/react-dom.development.js'))};
const server=http.createServer((req,res)=>{res.setHeader('content-type',(assets[req.url]?'text/javascript':'text/html')+'; charset=utf-8');res.end(assets[req.url]||'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#000;color:white;font-family:Arial}</style><main id="app"></main><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/app.js"></script>');});
let browser,count=0;const check=async(name,fn)=>{await fn();console.log('PASS '+(++count)+': '+name);};
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const pw=require(process.env.PLAYWRIGHT_MODULE_PATH||'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
 browser=await pw.chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const answers=[];const seen=[];
 page.on('dialog',async dg=>{seen.push({type:dg.type(),message:dg.message()});if(dg.type()==='prompt'){const a=answers.shift();if(a===null)await dg.dismiss();else await dg.accept(a===undefined?dg.defaultValue():a);}else await dg.accept();});
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.goto(origin);
 const box=page.locator('[data-compare="1"]');await page.getByText(/Hub entry without a matching PDF line: 2026-01-01/).first().waitFor();
 const item=box.locator('[data-diag="1"]').first();
 await check('the item says what differs, WHY (the same payment twice; the transfer is right) and the suggested fix',async()=>{const t=await item.innerText();
  assert.match(t,/Why: The Hub has this 100\.00 twice/);assert.match(t,/The transfer is the right one/);assert.match(t,/Cost of goods sold counts the same money a second time/);
  assert.match(t,/Suggested fix: Take out the 2026-01-02 copy booked to Cost of goods sold/);assert.match(t,/Cost of goods sold goes down by 100\.00/);});
 await check('buttons: Do the suggested fix, Fix it another way…, and Reconcile with a note while it differs',async()=>{
  assert(await item.getByRole('button',{name:'Do the suggested fix',exact:true}).isVisible());assert(await item.locator('select').isVisible());
  const opts=await item.locator('select option').allInnerTexts();assert.ok(opts.some(o=>/Change the Hub date of this line/.test(o))&&opts.some(o=>/Take this line out of the Hub/.test(o))&&opts.some(o=>/Reconcile with a note/.test(o)),opts);
  assert(await box.getByRole('button',{name:'Reconcile with a note',exact:true}).isVisible());});
 answers.push('too short');await box.getByRole('button',{name:'Reconcile with a note',exact:true}).click();await page.getByText('Write a note of at least 20 characters. Nothing was changed.').waitFor();
 await check('a note under 20 characters is refused here; nothing sent',async()=>assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='reconcile_note').length),0));
 for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]){
  await page.setViewportSize({width,height});await page.screenshot({path:path.join(output,name+'-before.png'),fullPage:true});
  await check(name+': the item and its buttons fit without sideways scrolling',async()=>{assert(await item.isVisible());assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));});
 }
 await page.setViewportSize({width:1440,height:900});
 const cmpBefore=await page.evaluate(()=>calls.filter(x=>x.action==='compare_lines').length);
 await item.getByRole('button',{name:'Do the suggested fix',exact:true}).click();await page.getByText(/^Done: the line was taken out of the Hub’s record/).waitFor();await page.getByText(/^Agrees:/).waitFor();
 await check('Do the suggested fix: one confirm saying what changes, then fix_exclude (take out DL1, keep CT1, the reason filled in)',async()=>{
  const c=seen.filter(x=>x.type==='confirm').pop();assert.match(c.message,/Take this line out of the Hub’s record\?/);assert.match(c.message,/Cost of goods sold goes down by 100\.00/);assert.match(c.message,/Wave itself is not changed/);
  const f=await page.evaluate(()=>calls.filter(x=>x.action==='fix_exclude'));assert.equal(f.length,1);assert.equal(f[0].wave_transaction_id,'DL1');assert.equal(f[0].keep_transaction_id,'CT1');
  assert.match(f[0].reason,/^Statement 2026-01-01 to 2026-01-31: Take out the 2026-01-02 copy/);assert.equal(f[0].statement_id,'st1');});
 await check('…then the comparison runs again and agrees; the fix is listed with Undo',async()=>{assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='compare_lines').length),cmpBefore+1);
  const t=await box.locator('[data-fixes="1"]').innerText();assert.match(t,/Fixes made from this statement \(1\)/);assert.match(t,/Taken out of the Hub’s record \(Fixture card payment 100\.00\)/);
  assert(await box.locator('[data-fixes="1"]').getByRole('button',{name:'Undo',exact:true}).isVisible());});
 await check('when it agrees: Reconcile (Wave record) is offered',async()=>assert(await box.getByRole('button',{name:'Reconcile (Wave record)',exact:true}).isVisible()));
 answers.push('Fixture: undo to test it again');await box.locator('[data-fixes="1"]').getByRole('button',{name:'Undo',exact:true}).click();await page.getByText(/^Done: the fix was undone/).waitFor();await page.getByText(/Hub entry without a matching PDF line: 2026-01-01/).first().waitFor();
 await check('Undo asks why (10+ characters), sends fix_undo, and the difference is back',async()=>{const u=await page.evaluate(()=>calls.filter(x=>x.action==='fix_undo'));assert.equal(u.length,1);assert.equal(u[0].fix_id,1);assert.equal(u[0].reason,'Fixture: undo to test it again');
  assert.match(await box.locator('[data-fixes="1"]').innerText(),/undone/);});
 answers.push('Fixture: the transfer copy is the wrong one here');
 await box.locator('[data-diag="1"]').first().locator('select').selectOption({label:'Take this line out of the Hub…'});await page.getByText(/^Done: the line was taken out of the Hub’s record/).waitFor();await page.getByText(/^Agrees:/).waitFor();
 await check('Fix it another way → Take this line out: asks why, then takes out THAT line (the transfer), nothing kept',async()=>{const f=await page.evaluate(()=>calls.filter(x=>x.action==='fix_exclude'));assert.equal(f.length,2);assert.equal(f[1].wave_transaction_id,'CT1');assert.equal(f[1].keep_transaction_id,null);assert.equal(f[1].reason,'Fixture: the transfer copy is the wrong one here');});
 await check('the header says Reconcile accepts Oct, Nov and Dec 2025 from the archive first (only this account)',async()=>{const t=await page.locator('[data-chain-note="1"]').innerText();assert.match(t,/first accepts Oct 2025, Nov 2025, Dec 2025 from the archive/);});
 await page.evaluate(()=>{failAccept='stN';});
 await box.getByRole('button',{name:'Reconcile (Wave record)',exact:true}).click();await page.getByText(/^Not done: Nov 2025 could not be accepted/).first().waitFor();
 await check('a month before that cannot be accepted: the answer is RED next to the button, nothing reconciled, and a button opens Nov',async()=>{
  const m=box.locator('[data-fix-msg="1"]');assert.match(await m.innerText(),/Not done: Nov 2025 could not be accepted from the 2025 archive — Fixture: the archive closing differs \(Oct 2025 were accepted\)\. This month is not reconciled yet/);
  assert.equal(await m.evaluate(e=>getComputedStyle(e).color),'rgb(252, 165, 165)');
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='reconcile_wave').length),0);
  assert.deepEqual(await page.evaluate(()=>calls.filter(x=>x.action==='archive_accept').map(x=>x.statement_id)),['stO','stN']);
  assert.match(seen.filter(x=>x.type==='confirm').pop().message,/First it accepts 3 earlier months Oct 2025, Nov 2025, Dec 2025 from the 2025 archive/);
  await m.getByRole('button',{name:'Open that statement',exact:true}).click();assert.deepEqual(await page.evaluate(()=>opened.slice(-1)),['stN']);
  assert.match(await page.locator('[data-panel-msg="1"]').innerText(),/^Not done: Nov 2025/);});
 await page.evaluate(()=>{failAccept=null;mount();});await page.getByText(/^Agrees:/).waitFor();
 await box.getByRole('button',{name:'Reconcile (Wave record)',exact:true}).click();await page.getByText(/^Done: Reconciled on KTC’s Wave record and locked\. Nov 2025, Dec 2025 accepted from the 2025 archive first\./).first().waitFor();
 await check('one click: accepts the months still open (Nov, Dec — Oct was done), oldest first, then reconciles; the answer is green next to the button',async()=>{
  assert.deepEqual(await page.evaluate(()=>calls.filter(x=>x.action==='archive_accept').map(x=>x.statement_id)),['stO','stN','stN','st0']);
  const order=await page.evaluate(()=>calls.map(x=>x.action).slice(-4));assert.deepEqual(order.slice(0,3),['archive_accept','detail','reconcile_wave']);
  assert.equal(await box.locator('[data-fix-msg="1"]').evaluate(e=>getComputedStyle(e).color),'rgb(134, 239, 172)');
  assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='archive_accept'&&x.statement_id==='stX').length),0);});
 await check('Reconcile (Wave record): confirm, then reconcile_wave with the revision; the header says on KTC’s Wave record',async()=>{const r=await page.evaluate(()=>calls.filter(x=>x.action==='reconcile_wave'));assert.equal(r.length,1);assert.equal(r[0].revision,3);
  assert.match(seen.filter(x=>x.type==='confirm').pop().message,/Reconcile and lock this statement on KTC’s Wave record\?/);await page.getByText(/on KTC’s Wave record/).first().waitFor();});
 await check('once reconciled no fix buttons are offered',async()=>{await page.waitForTimeout(200);assert.equal(await page.getByRole('button',{name:'Do the suggested fix',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Undo',exact:true}).count(),0);});
 await check('the PDF words never go to the Hub in any request',async()=>assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(calls)),/FIXTURE (CARD CO PAYMENT|DEPOSIT|FEE) WORDS/));
 await page.screenshot({path:path.join(output,'desktop-after.png'),fullPage:true});
 await check('phone: select two corrections, apply once, and leave a third unchanged',async()=>{
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(()=>{
    d.statement.status=d.statement.effective='open'; d.statement.reconciled_basis=null;
    d.prior.effective=d.prior.status='reconciled'; d.prior_archive=null;
    d.lines=read.lines.map((l,i)=>({...l,amount:l.amount-1,source:'feed',id:'line'+i,in_period:true}));
    window.cmp=()=>({ok:true,statement_id:'st1',source:'feed',company:'ktc',hub:structuredClone(d.lines),neighbours:[],fixes:[]});
    const original=window.apiFetch;
    window.apiFetch=async(url,opts)=>{
      const b=JSON.parse(opts.body);
      if(b.action!=='correct_line')return original(url,opts);
      const l=d.lines.find(x=>x.id===b.line_id);
      if(!l||b.revision!==d.statement.revision||b.expected_minor!==l.amount)throw Error('stale edit');
      calls.push(b);l.amount=b.minor;l.correction='edited';
      return Response.json({ok:true,revision:++d.statement.revision});
    };
    mount();
  });
  const fixes=page.getByRole('group',{name:'Apply suggested fixes together'});
  await fixes.waitFor({timeout:6000});
  const checks=fixes.getByRole('checkbox');
  assert.equal(await checks.count(),3);
  await checks.nth(0).check();await checks.nth(2).check();
  await fixes.getByRole('button',{name:/Confirm 2 selected fixes/}).click();
  await page.getByText(/Saved 2 of 2 selected fixes/).first().waitFor({timeout:6000});
  assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='correct_line').length),2);
  assert.equal(await page.evaluate(()=>d.lines.filter((l,i)=>l.amount!==read.lines[i].amount).length),1);
  assert.equal(await page.evaluate(()=>d.statement.status),'open');
 });
 assert.deepEqual(errors,[]);console.log(count+' browser checks passed; screenshots: '+output);
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
