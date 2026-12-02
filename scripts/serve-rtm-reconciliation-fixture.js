// Isolated visual/interaction fixture. All requests stay on localhost; no credentials.
const fs = require('fs'), path = require('path'), http = require('http');
const babel = require('next/dist/compiled/babel/core');
const read = p => fs.readFileSync(p,'utf8');
const compile = p => babel.transformSync(read(p), { babelrc:false,configFile:false,presets:[require('next/dist/compiled/babel/preset-react')],plugins:[require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
async function main() {
  const file = 'src/components/RtmBankReconciliation.jsx';
  const tree=require('postcss').parse(read('src/app/globals.css')); tree.walkAtRules('import',r=>r.remove());
  const css=(await require('postcss')([require('tailwindcss')({content:[{raw:read(file),extension:'jsx'}],theme:{extend:{}},plugins:[]})]).process(tree,{from:undefined})).css;
  const helper=compile('src/lib/rtm-bank-reconciliation.js');
  const assets={
    '/react.js':fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')),'umd/react.development.js')),
    '/react-dom.js':fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')),'umd/react-dom.development.js')),
    '/lucide.js':fs.readFileSync(path.join(path.dirname(require.resolve('lucide-react/package.json')),'dist/umd/lucide-react.js')),
    '/style.css':css+'\nbody{font-family:Arial,sans-serif;background:#111;color:#eee}dialog::backdrop{background:#0008}dialog{overflow:auto}button:disabled{cursor:not-allowed}',
    '/app.js':`const mods={}; function require(n){if(n==='react')return React;if(n==='lucide-react')return LucideReact;if(n==='../lib/hub-fetch')return{hubFetch:fetch};return mods[n];}function define(n,f){const e={};f(e,require);mods[n]=e;}define('../lib/rtm-bank-reconciliation',function(exports,require){${helper}});define('component',function(exports,require){${compile(file)}});function App(){const [open,setOpen]=React.useState(true),[bill,setBill]=React.useState(null);return React.createElement('div',null,React.createElement('h1',null,'RTM isolated QA fixture - no production data'),React.createElement('button',{onClick:()=>setOpen(true)},'Open fixture reconciliation'),bill&&React.createElement('p',{role:'status'},'Opened bill '+bill.id+' / '+bill.title),open&&React.createElement(mods.component.default,{bankId:'fixture-bank',userId:'fixture-user',onClose:()=>setOpen(false),onOpenBill:b=>{setBill(b);setOpen(false);}}));}ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`
  };
  const bills=[{id:'bill1',vendor_name:'Skeen Fixture',bill_number:'5132',bill_date:'2026-06-01',total_amount:1000,open:600,release_number:'1002-QA',currency:'USD',reserved:false},{id:'bill2',vendor_name:'Freight Fixture',bill_number:'F-5',bill_date:'2026-06-10',total_amount:1000,open:1000,reserved:false}];
  const funding=[{id:'fund1',date:'2026-06-12',name:'KTC to RTM test transfer',amount_abs:2000,unallocated:1600,state:'needs_reconciliation'}];
  let payments=[{id:'pay1',bill_id:'bill1',amount:400,paid_date:'2026-06-14',bank_transaction_id:'fund1'}], current=null, detailCount=0, writes=0;
  const server=http.createServer(async(req,res)=>{
    if(assets[req.url]){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(assets[req.url]);return;}
    if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="app"></div><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script>');return;}
    res.setHeader('Content-Type','application/json');
    if(req.url==='/stats'){res.end(JSON.stringify({detailCount,writes,paymentCount:payments.length,current}));return;}
    if(req.url!=='/api/accounting/rtm-bank-reconciliation'){res.statusCode=404;res.end('{}');return;}
    let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
    if(body.action==='approve'){
      writes++;const used=body.allocations.map((a,i)=>a.payment_id?payments.find(p=>p.id===a.payment_id):{id:'new'+i,bill_id:a.bill_id,bank_transaction_id:a.funding_id,amount:Number(a.amount),paid_date:'2026-06-15'});
      if(used.reduce((s,p)=>s+p.amount,0)+Number(body.bank_fee)!==1000){res.statusCode=409;res.end(JSON.stringify({ok:false,error:'Out of balance'}));return;}
      payments=[...payments,...used.filter(p=>!payments.some(x=>x.id===p.id))];
      current={id:'fixture-approved',reason:body.reason,bank_fee:body.bank_fee,evidence:used.map(p=>({payment_id:p.id,created_payment:p.id!=='pay1',payment:p,bill:bills.find(b=>b.id===p.bill_id),funding:funding[0]}))};
    } else if(body.action==='reverse'){writes++;current=null;}else{detailCount++;}
    res.end(JSON.stringify(body.action==='detail'?{ok:true,bank:{amount_abs:1000,name:'RTM fixture vendor payment'},snapshot:{date:'2026-06-15',currency:'USD'},canManage:true,bills,payments,funding,current,reversed_count:writes&&!current?1:0}:{ok:true}));
  });
  server.listen(0,'127.0.0.1',()=>console.log('RTM_FIXTURE_URL=http://127.0.0.1:'+server.address().port));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
