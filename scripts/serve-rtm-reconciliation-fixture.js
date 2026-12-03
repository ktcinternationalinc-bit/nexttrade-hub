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
    '/app.js':`
      const mods = {
        '../lib/hub-fetch': {hubFetch: fetch},
        '../lib/companies': {companyByKey: key => ({key})},
        '../lib/company-rule-learn': {lineShown: () => true},
        './WireVendorBalances': {default: () => React.createElement('p', null, 'Fixture vendor payment history'), __esModule: true},
      };
      function require(n) {
        if (n === 'react') return React;
        if (n === 'lucide-react') return LucideReact;
        return mods[n] || {};
      }
      function define(n, f) { const e = {}; f(e, require); mods[n] = e; }
      define('../lib/rtm-bank-reconciliation', function(exports, require) {${helper}});
      define('./RtmBankReconciliation', function(exports, require) {${compile(file)}});
      define('CompanyBooksTab', function(exports, require) {${compile('src/components/CompanyBooksTab.jsx')}});
      function App() {
        const [bill, setBill] = React.useState(null), [message, setMessage] = React.useState('');
        return React.createElement('div', null,
          React.createElement('h1', null, 'RTM isolated QA fixture - no production data'),
          message && React.createElement('p', {role: 'status'}, message),
          bill && React.createElement('p', {role: 'status'}, 'Opened bill ' + bill.id + ' / ' + bill.title),
          React.createElement(mods.CompanyBooksTab.default, {
            company: 'rtm', rtmWirePortal: true, canManage: true, userProfile: {id: 'fixture-user'},
            onOpenBill: setBill, toast: {success: setMessage, error: setMessage},
          }));
      }
      ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));
    `
  };
  const bills=[
    {id:'bill1',vendor_name:'Skeen Fixture',bill_number:'5132',bill_date:'2026-06-01',total_amount:1000,open:600,release_number:'1002-QA',currency:'USD',reserved:false},
    {id:'bill2',vendor_name:'Freight Fixture',bill_number:'F-5',bill_date:'2026-06-10',total_amount:1000,open:1000,reserved:false},
    {id:'bill3',vendor_name:'Vendor Fixture',bill_number:'V-730',release_number:'QA-630',open:250,reserved:false},
    {id:'paid',vendor_name:'Settled Fixture',bill_number:'P-700',open:0,reserved:false},
    {id:'reserved',vendor_name:'Reserved Fixture',bill_number:'R-450',open:150,reserved:true},
  ];
  const funding=[
    {id:'fund1',date:'2026-06-12',name:'KTC to RTM test transfer',amount_abs:2000,unallocated:1600,state:'needs_reconciliation'},
    {id:'fund2',date:'2026-06-11',name:'Earlier KTC to RTM test transfer',amount_abs:2000,unallocated:2000,state:'needs_reconciliation'},
  ];
  let payments=[{id:'pay1',bill_id:'bill1',amount:400,paid_date:'2026-06-14',bank_transaction_id:'fund1'}], current=null, detailCount=0, writes=0;
  const reductions = new Map();
  const server=http.createServer(async(req,res)=>{
    if(assets[req.url]){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(assets[req.url]);return;}
    if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="app"></div><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script>');return;}
    res.setHeader('Content-Type','application/json');
    if(req.url==='/stats'){res.end(JSON.stringify({detailCount,writes,paymentCount:payments.length,current}));return;}
    if(req.url==='/api/accounting/company-books'){
      let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
      const line={date:'2026-06-15',direction:'out',amount_abs:1000,account_label:'Fixture RTM account',pending:false};
      const lines=[
        {...line,id:'fixture-bank',name:'RTM fixture vendor wire',rtm_reconciled:body.rtm_wire_portal&&!!current},
        {...line,id:'old-wire',name:'Historic fixture vendor wire',rtm_reconciled:body.rtm_wire_portal},
      ];
      res.end(JSON.stringify({ok:true,lines,categories:[]}));return;
    }
    if(req.url!=='/api/accounting/rtm-bank-reconciliation'){res.statusCode=404;res.end('{}');return;}
    let raw='';for await(const part of req)raw+=part;const body=JSON.parse(raw);
    if(body.action==='reduce_bill'){
      const previous=reductions.get(body.request_id);
      if(previous){res.end(JSON.stringify({...previous,repeat:true}));return;}
      const bill=bills.find(entry=>entry.id===body.bill_id);
      const amount=Number(body.amount);
      if(current||!bill||bill.reserved||!(amount>0&&amount<=bill.open)||String(body.reason||'').trim().length<3){
        res.statusCode=409;res.end(JSON.stringify({ok:false,error:'Invalid bill reduction'}));return;
      }
      bill.open=Math.round((bill.open-amount)*100)/100;
      bill.credited=Math.round(((bill.credited||0)+amount)*100)/100;
      const result={ok:true,bill_left:bill.open,credited:bill.credited,amount};
      reductions.set(body.request_id,result);
      writes++;
      res.end(JSON.stringify(result));return;
    }
    if(body.action==='approve'){
      writes++;const used=body.allocations.map((a,i)=>a.payment_id?payments.find(p=>p.id===a.payment_id):{id:'new'+i,bill_id:a.bill_id,bank_transaction_id:a.funding_id,amount:Number(a.amount),paid_date:'2026-06-15'});
      if(used.reduce((s,p)=>s+p.amount,0)+Number(body.bank_fee)!==1000){res.statusCode=409;res.end(JSON.stringify({ok:false,error:'Out of balance'}));return;}
      payments=[...payments,...used.filter(p=>!payments.some(x=>x.id===p.id))];
      current={id:'fixture-approved',reason:body.reason,bank_fee:body.bank_fee,evidence:used.map(p=>({payment_id:p.id,created_payment:p.id!=='pay1',payment:p,bill:bills.find(b=>b.id===p.bill_id),funding:funding.find(f=>f.id===p.bank_transaction_id)}))};
    } else if(body.action==='reverse'){writes++;current=null;}else{detailCount++;}
    res.end(JSON.stringify(body.action==='detail'?{ok:true,bank:{amount_abs:1000,name:'RTM fixture vendor payment'},snapshot:{date:'2026-06-15',currency:'USD'},canManage:true,bills,payments,funding,current,reversed_count:writes&&!current?1:0}:{ok:true}));
  });
  server.listen(0,'127.0.0.1',()=>console.log('RTM_FIXTURE_URL=http://127.0.0.1:'+server.address().port));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
