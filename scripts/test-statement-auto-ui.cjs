// Actual statement panel with synthetic API/PDF boundaries; no live records or external requests.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..'), output = path.join(root, '.qa-statement-auto');
const files = ['src/components/BankStatementsPortal.jsx', 'src/lib/statement-reconcile.js', 'src/lib/statement-report.js', 'src/lib/statement-multi.js', 'src/lib/statement-compare.js'];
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
if(name.endsWith('/supabase'))return {supabase:{}};
if(name.endsWith('/hub-fetch'))return {hubFetch:window.apiFetch};
if(name.endsWith('/statement-reader'))return {readStatement:()=>({accounts:[window.read]}),accountForLastFour:(r,n)=>r.accounts.find(a=>a.lastFour===n),lineWordsOff:r=>r&&r.lines?Object.assign({},r,{lines:r.lines.map(l=>({date:l.date,amount:l.amount}))}):r};
if(name.endsWith('/pdf-statement-browser'))return {readPdfPagesInBrowser:async()=>[]};
let parts=file.split('/');parts.pop();for(const p of name.split('/')){if(p==='..')parts.pop();else if(p!=='.')parts.push(p);}let target=parts.join('/');if(!/\\.(jsx|js)$/.test(target))target+='.js';return load(target);
});return m.exports;}
window.calls=[];window.failNext=false;window.lostNext=false;
window.read={lastFour:'0101',kind:'bank',periodFrom:'2026-01-01',periodTo:'2026-01-31',checked:true,opening:100000,closing:106000,lines:[{date:'2026-01-05',amount:10000},{date:'2026-01-20',amount:-4000}]};
window.d={ok:true,company_name:'Synthetic company',rights:{view:true,reconcile:true,payroll:true},can_open_pdf:true,can_reopen:false,
statement:{id:'st1',status:'open',effective:'open',period_from:'2026-01-01',period_to:'2026-01-31',closing_minor:106000,revision:3,changed_lines:0},
account:{kind:'bank',last_four:'0101',bank_name:'Test Bank'},prior:{period_to:'2025-12-31',closing_minor:100000,status:'reconciled',effective:'reconciled'},first_statement:false,
sum:{opening:100000,closing:106000,cleared_in:0,cleared_out:0,cleared_count:0,book:100000,difference:6000},outstanding:{in:10000,out:4000,count:2},report:{},
too_many_lines:false,payroll_hidden_count:0,missing_lines:[],events:[],files:[{id:'pdf1',uploaded_at:'2026-02-01T00:00:00Z',original_name:'test.pdf',bytes:${pdf.length},uploaded_by_name:'Test user'}],
lines:[{id:'h1',date:'2026-01-06',amount:10000,in_period:true,text:'Synthetic receipt'},{id:'h2',date:'2026-01-21',amount:-4000,in_period:true,text:'Synthetic expense'}]};
window.apiFetch=async(url,options)=>{let b=JSON.parse(options.body);calls.push(b);await new Promise(r=>setTimeout(r,15));let data;
if(b.action==='detail')data=structuredClone(d);
else if(b.action==='open_start')data={ok:true,parts:1,bytes:${pdf.length},sha256:'${digest}',ticket:'fixture',expires_at:0};
else if(b.action==='open_part')return new Response(new Uint8Array(${JSON.stringify([...pdf])}),{headers:{'content-type':'application/octet-stream'}});
else if(b.action==='auto_reconcile'){
 if(failNext){failNext=false;data={ok:false,error:'Source line changed. Refresh and recheck.'};}
 else {d.statement.status=d.statement.effective='reconciled';d.statement.revision++;data=lostNext?{ok:false,lost:true,error:'Lost response'}:{ok:true,revision:d.statement.revision};}
} else if(b.action==='compare_lines')data={ok:true,source:'feed',company:'x',wave_accounts:[],hub:d.lines.map(l=>({id:l.id,date:l.date,amount:l.amount,text:l.text,source:'feed'})),cross:[],cross_from:null,hub_opening:null};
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
 const auto=page.getByRole('button',{name:'Reconcile automatically',exact:true});await auto.waitFor();
 await check('opening the saved statement only reads (detail, the comparison, the PDF); no reconciliation write',async()=>{const a=await page.evaluate(()=>calls.map(x=>x.action));assert.equal(a[0],'detail');assert.deepEqual(a.filter(x=>['detail','compare_lines','open_start','open_part'].indexOf(x)<0),[]);});
 await page.evaluate(()=>{read.lastFour='9999';});await auto.click();await page.getByText(/PDF could not be read here/).waitFor();
 await check('wrong account cannot reconcile or tick anything',async()=>assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='auto_reconcile'||x.action==='tick').length),0));
 await page.evaluate(()=>{read.lastFour='0101';failNext=true;});await auto.click();await page.getByText('Recheck: Source line changed. Refresh and recheck.',{exact:true}).waitFor();
 await check('a rejected match remains open and sends no compensating write',async()=>assert.equal(await page.evaluate(()=>d.statement.status),'open'));
 for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]){
 await page.setViewportSize({width,height});await page.screenshot({path:path.join(output,name+'.png'),fullPage:true});
 await check(name+' action remains visible without page overflow',async()=>{assert(await auto.isVisible());assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));});
 }
 await page.evaluate(()=>{lostNext=true;});await auto.dblclick();await page.getByText('Verified from the saved statement: reconciled and locked.',{exact:true}).waitFor();
 await check('lost successful response is read back as locked, without undo or duplicate request',async()=>{
 assert.equal(await auto.count(),0);assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='auto_reconcile').length),2);assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==='tick').length),0);
 });
 assert.deepEqual(errors,[]);console.log(count+' browser checks passed; screenshots: '+output);
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
