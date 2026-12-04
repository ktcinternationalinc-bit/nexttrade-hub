// Actual panel in a local browser. Synthetic API boundary; no external requests or credentials.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const repo=path.resolve(__dirname,'..'), entry='src/components/ReportingPeriodPanel.jsx';
const babel=require('next/dist/compiled/babel/core');
const code=babel.transformSync(fs.readFileSync(path.join(repo,entry),'utf8'),{babelrc:false,configFile:false,
  presets:[require('next/dist/compiled/babel/preset-react')],plugins:[require('next/dist/compiled/babel/plugin-transform-modules-commonjs')]}).code;
const output=fs.mkdtempSync(path.join(os.tmpdir(),'reporting-period-ui-'));
const app=`const module={exports:{}};const exports=module.exports;
function require(name){if(name==='react')return React;if(name==='lucide-react')return LucideReact;
if(name.endsWith('/supabase'))return {supabase:{}};if(name.endsWith('/bank-visibility-client'))return {bankSessionHeaders:async()=>({'content-type':'application/json'})};throw Error(name);}
${code}
window.calls=[];window.events=[];window.rejectNext=false;window.liveSales=10000;
function doc(month){return {kind:'management_reporting_freeze',company:'KTC',currency:'USD',period:{month},
 report:{profitability:{totals:{sales_cents:window.liveSales,cost_cents:null},rows:[{id:'synthetic-invoice',cost_cents:null}]},selection_preferences:[{source_id:'synthetic-bill',choice:'exclude',revision:2}]},
 assurance:{reconciled_close:false,tax_ready:false,gaps:['missing_cost','historical_coverage_unverified']}};}
window.fetch=async(url,options)=>{const body=JSON.parse(options.body);window.calls.push(body);await new Promise(r=>setTimeout(r,20));
const events=window.events.filter(e=>e.month===body.month),current=events.at(-1);let data;
if(body.action==='status')data={state:current?.action==='freeze'?'frozen':'open',revision:current?.revision||0,current,events:[...events].reverse(),next_before_revision:null};
if(body.action==='preview')data={document:doc(body.month),preview_hash:'a'.repeat(64),expected_revision:current?.revision||0};
if(body.action==='detail')data={event:events.find(e=>e.revision===body.revision)};
if(['freeze','reopen'].includes(body.action)){if(window.rejectNext){window.rejectNext=false;return {ok:false,json:async()=>({ok:false,error:'Report changed after preview.'})};}
const event={...body,revision:events.length+1,recorded_at:'2026-12-03T19:00:00Z',actor_auth_id:'synthetic-verified-actor',document:body.action==='freeze'?doc(body.month):null};window.events.push(event);data={event};}
return {ok:true,json:async()=>({ok:true,...data})};};
ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(module.exports.default));`;
async function main(){
 const tree=require('postcss').parse(fs.readFileSync(path.join(repo,'src/app/globals.css'),'utf8'));tree.walkAtRules('import',r=>r.remove());
 const css=(await require('postcss')([require('tailwindcss')({content:[{raw:fs.readFileSync(path.join(repo,entry),'utf8'),extension:'jsx'}],theme:{extend:{}},plugins:[]})]).process(tree,{from:undefined})).css;
 const assets={'/app.js':app,'/style.css':css+'\nbody{margin:0;font-family:Arial,sans-serif}',
 '/react.js':fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')),'umd/react.development.js')),
 '/react-dom.js':fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')),'umd/react-dom.development.js')),
 '/lucide.js':fs.readFileSync(path.join(path.dirname(require.resolve('lucide-react/package.json')),'dist/umd/lucide-react.js'))};
 const server=http.createServer((req,res)=>{if(assets[req.url]){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');return res.end(assets[req.url]);}
 res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><main id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script>');});
 let browser;let count=0;const check=async(name,fn)=>{await fn();console.log('PASS '+(++count)+': '+name);};
 try {await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const bundled='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright';
 const playwright=require(process.env.PLAYWRIGHT_MODULE_PATH || (fs.existsSync(bundled)?bundled:'playwright'));
 browser=await playwright.chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 await page.goto(origin);await page.getByText('Open reporting period',{exact:true}).waitFor();
 await check('mount only reads status; preview is manual',async()=>assert.deepEqual(await page.evaluate(()=>calls.map(x=>x.action)),['status']));
 await page.getByRole('button',{name:'Preview current report'}).click();await page.getByText('Current as-of preview (not saved)').waitFor();
 await check('unknown costs and unverified scope remain visible; short reason disables freeze',async()=>{
 assert(await page.getByText('Unknown',{exact:true}).isVisible());assert(await page.getByRole('button',{name:'Freeze unverified management report'}).isDisabled());
 assert((await page.locator('body').innerText()).includes('not reconciled books or a tax-ready close'));
 });
 await page.getByLabel('Audit reason').fill('Monthly management review');
 await page.getByRole('button',{name:'Freeze unverified management report'}).dblclick();await page.getByText('Frozen management report',{exact:true}).waitFor();
 await check('double click appends exactly one freeze',async()=>assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='freeze').length),1));
 await page.evaluate(()=>{liveSales=999999;});await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByText('Frozen management report',{exact:true}).waitFor();
 await check('refresh shows immutable saved amounts, not changed live source',async()=>{assert(await page.getByText('$100.00',{exact:true}).isVisible());assert.equal(await page.getByText('$9,999.99',{exact:true}).count(),0);});
 for(const [name,width,height] of [['desktop',1440,900],['mobile',390,844]]) {
 await page.setViewportSize({width,height});await page.screenshot({path:path.join(output,name+'.png'),fullPage:true});
 await check(name+' layout has no page overflow',async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)));
 }
 await page.getByLabel('Audit reason').fill('Missing bill requires a new review');await page.getByRole('button',{name:'Reopen reporting period'}).click();await page.getByText('Open reporting period',{exact:true}).waitFor();
 await page.getByRole('button',{name:'View revision 1'}).click();await page.getByText('Immutable saved revision 1').waitFor();
 await check('reopen preserves prior report and audited reason',async()=>{assert(await page.getByText('$100.00',{exact:true}).isVisible());assert.equal(await page.evaluate(()=>events.length),2);});
 await page.getByRole('button',{name:'Preview current report'}).click();await page.getByText('Current as-of preview (not saved)').waitFor();
 await page.getByLabel('Audit reason').fill('Attempt changed-source freeze');await page.evaluate(()=>{rejectNext=true;});
 await page.getByRole('button',{name:'Freeze unverified management report'}).click();await page.getByRole('alert').waitFor();
 await check('failed write never automatically retries and requires manual refresh',async()=>{await page.waitForTimeout(120);assert.equal(await page.evaluate(()=>calls.filter(c=>c.action==='freeze').length),2);assert.equal(await page.evaluate(()=>events.length),2);assert.equal(await page.getByRole('button',{name:'Freeze unverified management report'}).count(),0);});
 assert.deepEqual(errors,[]);console.log(count+' browser checks passed. Screenshots: '+output);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
