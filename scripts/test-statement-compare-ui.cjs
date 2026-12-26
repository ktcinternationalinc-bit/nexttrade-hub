// v55.83-AHG — the statement compared with the Hub, on the real statement panel with synthetic API/PDF boundaries (made-up data; no live records, no outside requests).
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..'), output = path.join(root, '.qa-statement-compare');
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
if(name.endsWith('/hub-fetch'))return {hubFetch:window.apiFetch};
if(name.endsWith('/statement-reader'))return {readStatement:()=>({accounts:[window.read]}),accountForLastFour:(r,n)=>r.accounts.find(a=>a.lastFour===n),lineWordsOff:r=>r&&r.lines?Object.assign({},r,{lines:r.lines.map(l=>({date:l.date,amount:l.amount}))}):r};
if(name.endsWith('/pdf-statement-browser'))return {readPdfPagesInBrowser:async()=>[]};
let parts=file.split('/');parts.pop();for(const p of name.split('/')){if(p==='..')parts.pop();else if(p!=='.')parts.push(p);}let target=parts.join('/');if(!/\\.(jsx|js)$/.test(target))target+='.js';return load(target);
});return m.exports;}
window.cmp={ok:true,company:'ktc',source:'wave',wave_last_day:'2026-10-31',wave_accounts:['FIXTURE CHECKING (101)'],cross:[],cross_from:'2026-01-15',hub_opening:100000,hub_opening_words:'the Wave record up to 2025-12-31',hub:[{id:'w:1',date:'2026-01-06',amount:10000,text:'Fixture receipt',category:'Sales',source:'wave',ref:{wave_date:'2026-01-06'}},{id:'w:2',date:'2026-01-21',amount:-4000,text:'Fixture expense',category:'Supplies',source:'wave',ref:{wave_date:'2026-01-19'}},{id:'w:3',date:'2026-01-12',amount:-900,text:'Fixture extra',category:'Fees',source:'wave',ref:{}},{id:'w:4',date:'2026-02-05',amount:-2500,text:'Fixture check late',category:'Rent',source:'wave',ref:{}}]};window.calls=[];window.failNext=false;window.lostNext=false;
window.read={lastFour:'0101',kind:'bank',periodFrom:'2026-01-01',periodTo:'2026-01-31',checked:true,opening:100000,closing:106000,lines:[{date:'2026-01-05',amount:10000,text:'FIXTURE DEPOSIT WORDS'},{date:'2026-01-20',amount:-4000,text:'FIXTURE CARD WORDS'},{date:'2026-01-25',amount:2500,text:'FIXTURE MISSING WORDS'},{date:'2026-01-28',amount:-2500,text:'FIXTURE CHECK WORDS'}]};
window.d={ok:true,company_name:'Synthetic company',rights:{view:true,reconcile:true,payroll:true},can_open_pdf:true,can_reopen:false,
statement:{id:'st1',status:'open',effective:'open',period_from:'2026-01-01',period_to:'2026-01-31',closing_minor:106000,revision:3,changed_lines:0},
account:{kind:'bank',last_four:'0101',bank_name:'Test Bank'},prior:{period_to:'2025-12-31',closing_minor:100000,status:'reconciled',effective:'reconciled'},first_statement:false,
sum:{opening:100000,closing:106000,cleared_in:0,cleared_out:0,cleared_count:0,book:100000,difference:6000},outstanding:{in:10000,out:4000,count:2},report:{},
too_many_lines:false,payroll_hidden_count:0,missing_lines:[],events:[],files:[{id:'pdf1',uploaded_at:'2026-02-01T00:00:00Z',original_name:'test.pdf',bytes:${pdf.length},uploaded_by_name:'Test user'}],
lines:[{id:'h1',date:'2026-01-06',amount:10000,in_period:true,text:'Synthetic receipt'},{id:'h2',date:'2026-01-21',amount:-4000,in_period:true,text:'Synthetic expense'},{id:'h5',date:'2026-01-25',amount:2500,in_period:true,text:'Synthetic receipt 2'},{id:'h6',date:'2026-01-28',amount:-2500,in_period:true,text:'Synthetic check'}]};
window.apiFetch=async(url,options)=>{let b=JSON.parse(options.body);calls.push(b);await new Promise(r=>setTimeout(r,15));let data;
if(b.action==='detail')data=structuredClone(d);
else if(b.action==='open_start')data={ok:true,parts:1,bytes:${pdf.length},sha256:'${digest}',ticket:'fixture',expires_at:0};
else if(b.action==='open_part')return new Response(new Uint8Array(${JSON.stringify([...pdf])}),{headers:{'content-type':'application/octet-stream'}});
else if(b.action==='correct_line'){
 const row=d.lines.find(l=>l.id===b.line_id);
 if(!row||b.revision!==d.statement.revision||row.date!==b.expected_day||row.amount!==b.expected_minor)throw Error('stale edit');
 if(b.mode==='edit')Object.assign(row,{date:b.day,amount:b.minor,correction:'edited'});
 if(b.mode==='remove')Object.assign(row,{duplicate:true,correction:'removed'});
 cmp.bank_lines=d.lines.filter(l=>!l.duplicate);d.statement.revision++;data={ok:true};
}
else if(b.action==='add_statement_line'){
 const added={date:b.date,amount:b.amount,id:'new',text:b.description,source:'feed',in_period:true,ref:{}};
 d.lines.push(added);cmp.bank_lines.push(added);data={ok:true};
}
else if(b.action==='auto_reconcile'){
 if(failNext){failNext=false;data={ok:false,error:'Source line changed. Refresh and recheck.'};}
 else {d.statement.status=d.statement.effective='reconciled';d.statement.revision++;data=lostNext?{ok:false,lost:true,error:'Lost response'}:{ok:true,revision:d.statement.revision};}
} else if(b.action==='compare_lines')data=structuredClone(window.cmp);
else throw Error('Unexpected action '+b.action);
return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});};
let reactRoot=ReactDOM.createRoot(document.getElementById('app')),key=0;
window.mount=()=>reactRoot.render(React.createElement(load('src/components/BankStatementsPortal.jsx').StatementPanel,{key:++key,id:'st1',readCache:{current:{}},onChanged:()=>{},onClose:()=>{}}));mount();`;
async function main(){
fs.mkdirSync(output,{recursive:true});const assets={'/app.js':app,'/react.js':fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')),'umd/react.development.js')),'/react-dom.js':fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')),'umd/react-dom.development.js'))};
const server=http.createServer((req,res)=>{res.setHeader('content-type',(assets[req.url]?'text/javascript':'text/html')+'; charset=utf-8');res.end(assets[req.url]||'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:#000;color:white;font-family:Arial}</style><main id="app"></main><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/app.js"></script>');});
let browser,count=0;const check=async(name,fn)=>{await fn();console.log('PASS '+(++count)+': '+name);};
try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const pw=require(process.env.PLAYWRIGHT_MODULE_PATH||'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1209-1414-0_26.1209.1414.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
 browser=await pw.chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await page.goto(origin);
 const box=page.locator('[data-compare="1"]');await page.getByText(/2 lines match\. To look at:/).waitFor();
 await check('the comparison runs by itself on opening: detail, the PDF, the Hub lines; nothing written',async()=>{const a=await page.evaluate(()=>calls.map(x=>x.action));assert.ok(a.includes('compare_lines')&&a.includes('open_start'));assert.deepEqual(a.filter(x=>['detail','compare_lines','open_start','open_part','other_side'].indexOf(x)<0),[]);});
 await check('headline names what to look at and the difference',async()=>{const t=await box.innerText();assert.match(t,/1 on the statement but not in the Hub; 1 in the Hub but not on the statement; 1 close but different/);assert.match(t,/difference 9\.00/);});
 await check('the Hub side is named: KTC Wave record with the account',async()=>assert.match(await box.innerText(),/KTC’s Wave record kept in the Hub \(FIXTURE CHECKING \(101\)\)/));
 await check('summary: opening agrees with the Hub balance, net change differs by 9.00',async()=>{const t=await box.locator('table').innerText();assert.match(t,/Opening\s+1,000\.00\s+1,000\.00\s+0\.00/);assert.match(t,/Net change\s+60\.00\s+51\.00\s+9\.00/);});
 await check('groups: missing, extra, close shown with the PDF words (in this browser only)',async()=>{const t=await box.innerText();assert.match(t,/On the statement, not in the Hub \(1\)/);assert.match(t,/Hub entries without a matching PDF line \(1\)/);assert.match(t,/Close but different \(1\)/);assert.match(t,/FIXTURE MISSING WORDS/);assert.match(t,/same amount, dates apart/);});
 await check('matches are folded until Show; a Hub date changed from Wave is pointed out',async()=>{assert.doesNotMatch(await box.innerText(),/FIXTURE DEPOSIT WORDS/);await box.getByRole('button',{name:'Show',exact:true}).click();const t=await box.innerText();assert.match(t,/FIXTURE DEPOSIT WORDS/);assert.match(t,/its date was changed in the Hub \(Wave: 2026-01-19\)/);});
 await check('to-look-at list: differences first, biggest first',async()=>{const t=await box.innerText();assert.ok(t.indexOf('On the statement, not in the Hub: 2026-01-25')<t.indexOf('Hub entry without a matching PDF line: 2026-01-12'));});
 const before=await page.evaluate(()=>calls.filter(x=>x.action==='compare_lines').length);
 await page.evaluate(()=>{cmp.hub.push({id:'w:5',date:'2026-01-25',amount:2500,text:'Fixture fixed',source:'wave',ref:{}});cmp.hub.splice(2,2);cmp.hub.push({id:'w:6',date:'2026-01-28',amount:-2500,text:'Fixture check',source:'wave',ref:{}});});
 await box.getByRole('button',{name:'Check again',exact:true}).click();await page.getByText(/^Agrees: all 4 statement lines match/).waitFor();
 await check('Check again reads the PDF and the Hub again and turns green when everything matches',async()=>{assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='compare_lines').length),before+1);});
 await check('the PDF words never go to the Hub in any request',async()=>assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(calls)),/FIXTURE (DEPOSIT|CARD|MISSING|CHECK) WORDS/));
 for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]){
 await page.setViewportSize({width,height});await page.screenshot({path:path.join(output,name+'.png'),fullPage:true});
 await check(name+': the comparison fits without sideways scrolling',async()=>{assert(await box.isVisible());assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));});
 }
 await page.getByRole('button',{name:'Reconcile automatically',exact:true}).click();await page.getByText(/Reconciled automatically/).waitFor();
 await check('Reconcile automatically sends the read lines without their words',async()=>{const r=await page.evaluate(()=>calls.filter(x=>x.action==='auto_reconcile')[0].read);assert.equal(r.lines.length,4);assert.ok(r.lines.every(l=>Object.keys(l).join()==='date,amount'));});
 await page.evaluate(()=>{
   d.statement.status=d.statement.effective='open';
   d.lines=[{date:'2026-01-05',amount:10000,id:'h1',text:'Receipt',in_period:true,source:'feed',ref:{}}];
   read.lines=read.lines.slice(0,2);
   cmp={ok:true,company:'ktc',source:'wave',wave_last_day:'2026-10-31',wave_accounts:['Testing'],cross_from:'2026-01-01',
     can_add_line:true,hub_opening:100000,hub:d.lines.slice(),bank_lines:d.lines.slice(),cross:[]};
   mount();
 });
 const addButton=page.getByRole('button',{name:'Confirm: add this line',exact:true});
 await check('switch to the bank without note permissions before adding',async()=>{
   const useBank=page.getByRole('button',{name:'Use bank transactions',exact:true});
   await useBank.waitFor({timeout:8000});assert.equal(await addButton.count(),0);await useBank.click();
   await addButton.waitFor({timeout:8000});
 });
 await check('v55.83-ALA: one press on Confirm sends one missing fee, asks no second question, checks the refreshed ledger and locks the month at 0.00',async()=>{
   let asked=0;const count1=()=>{asked++;};page.on('dialog',count1);await addButton.click();
   await page.getByText(/^Agrees: all 2 statement lines match/).waitFor({timeout:8000});
   const result=await page.evaluate(()=>({adds:calls.filter(x=>x.action==='add_statement_line'),status:d.statement.status}));
   assert.equal(result.adds.length,1);const b=result.adds[0];assert.equal(b.amount,-4000);assert.equal(b.file_id,'pdf1');
   assert.equal(b.bank_view,true);assert.equal(b.description,'FIXTURE CARD WORDS');assert.equal(b.confirmed,true);page.off('dialog',count1);assert.equal(asked,0);assert.equal(result.status,'reconciled');
   assert.ok(b.read.lines.every(l=>Object.keys(l).join()==='date,amount'));assert.equal(await addButton.count(),0);
 });
 await page.evaluate(()=>{
   d.statement.status=d.statement.effective='open';cmp.bank_available=true;
   d.lines[1].amount=-3960;cmp.bank_lines=d.lines.slice();mount();
 });
 const apply=page.getByRole('button',{name:'Apply suggestion',exact:true});
 await apply.waitFor({timeout:8000});
 await check('Hub is primary and the suggested amount applies only to its exact bank line',async()=>{
   page.once('dialog',dg=>dg.accept());await apply.click();
   await page.getByText(/^Agrees: all 2 statement lines match/).waitFor({timeout:8000});
   const b=await page.evaluate(()=>calls.filter(x=>x.action==='correct_line').at(-1));
   assert.equal(b.mode,'edit');assert.equal(b.line_id,'new');assert.equal(b.minor,-4000);assert.equal(b.expected_minor,-3960);
 });
 await page.evaluate(()=>{d.lines.push({...d.lines[1],id:'copy',date:'2026-01-21',correction:null});cmp.bank_lines=d.lines.slice();mount()});
 await apply.waitFor({timeout:8000});
 await check('duplicate preview names both records and removes just the approved copy',async()=>{
   let msg;page.once('dialog',dg=>{msg=dg.message();return dg.accept()});await apply.click();
   await page.getByText(/^Agrees: all 2 statement lines match/).waitFor({timeout:8000});
   assert.match(msg,/copy/);assert.match(msg,/Keep .*new/);
   const b=await page.evaluate(()=>calls.filter(x=>x.action==='correct_line').at(-1));
   assert.equal(b.mode,'remove');assert.equal(b.line_id,'copy');
 });
 assert.deepEqual(errors,[]);console.log(count+' browser checks passed; screenshots: '+output);
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
