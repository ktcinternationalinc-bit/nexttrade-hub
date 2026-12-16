// Exercise the real disclosure and the shared date button without contacting the Hub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transform } = require('sucrase');
const src = fs.readFileSync(path.join(__dirname, '../src/components/AllTransactionsTab.jsx'), 'utf8');
const code = transform(src, { transforms: ['jsx', 'imports'] }).code;
const components = {};
let open = false;
const hooks = { ...React, useState: () => [open, next => { open = next; }] };
new Function('require', 'exports', code)(id => id === 'react' ? hooks : {}, components);
const accounts = [
  { account: 'Business Card 4007', lines: 363, first: '2024-12-27', last: '2025-12-31' },
  { account: 'International Business Operating Checking ••9999', lines: 1234, first: '2025-01-01', last: '2025-11-01' }
];
let clicks = 0;
const notice = props => components.OutsideDatesNotice({ accounts, onAllDates: () => clicks++, ...props });
const markup = props => renderToStaticMarkup(notice(props));
assert.equal(markup({ accounts: [] }), '');
assert.match(markup(), /1,597 transactions/);
assert.match(markup(), /Show 2 accounts/);
assert.doesNotMatch(markup(), /<table|Business Card/);
assert.match(markup({busy:true}), /disabled=""/);
assert.doesNotMatch(markup({locked:true}), /All dates/);
assert.match(markup({accounts:[{...accounts[0],lines:1}]}), /1 transaction<\/strong>/);
const controls = () => React.Children.toArray(notice().props.children[0].props.children).filter(el=>el.type==='button');
controls().find(el=>el.props.children==='All dates').props.onClick();
assert.equal(clicks,1);
const toggle = () => controls().find(el=>'aria-expanded' in el.props).props.onClick();
toggle();
const table = markup();
assert.match(table, /aria-expanded="true"/);
assert.equal((table.match(/scope="row"/g)||[]).length, 2);
for (const text of ['Account','Lines','Earliest','Latest','1,234','Dec 27, 2024', ...accounts.map(a=>a.account)])
  assert.ok(table.includes(text), text);
assert.match(table, /overflow-wrap:anywhere/);
assert.match(table, /overflow:auto/);
toggle();
assert.doesNotMatch(markup(), /<table/);
assert.match(src, /onAllDates=\{loadAllDates\}/);
assert.match(src, /load\('2000-01-01', today\)/);
console.log('PASS outside dates notice, disclosure, dates, long labels, busy state, permissions and All dates');

// Run the route against mocked user permissions and an in-memory bank feed.
require('sucrase/register');
const MemDB = require('./helpers/memdb-wires');
const { packRows, readRows } = require('../src/lib/transaction-display');
const { ktcAmexDisplayCopies } = require('../src/lib/ktc-amex-display');
const route = fs.readFileSync(path.join(__dirname, '../src/app/api/accounting/expense-rules/route.js'), 'utf8');
const bank = (id, issuer, status='active') => ({id, institution_name:issuer, status});
const account = (id, mask, name) => ({plaid_account_id:id, wave_business_id:'ktc', connection_id:id, mask, name});
const tx = (id, account_id, date, bank_source, fields={}) => ({
  id, account_id, date, posted_date:date, bank_source, wave_business_id:'ktc', amount_abs:2,
  direction:'out', iso_currency:'USD', name:'Shop', ...fields
});
const pending = {pending:true, amex_display_owner:'card 2035'};
const db = new MemDB({
  bank_connections:[bank('old','[CSV] PNC','manual'),bank('new','PNC'),bank('m','American Express'),
    bank('a','American Express'),bank('x','Other Bank')],
  plaid_accounts:[account('old','5952','Manual'),account('new','5952','Savings'),
    account('m','4007','Master'),account('a','2035','Additional'),account('x','5952','Savings')],
  bank_transactions:[
    tx('csv','old','2025-12-31','[CSV] PNC'),tx('copy','new','2026-01-01','PNC'),
    tx('direct','new','2025-12-09','PNC'),tx('now','new','2026-01-02','PNC'),
    tx('other','x','2025-12-15','Other Bank'),tx('hidden','x','2025-12-10','Other Bank',{review_status:'duplicate'}),
    tx('master','m','2025-11-02','American Express',pending),tx('additional','a','2025-11-02','American Express',pending),
    tx('foreign','x','2025-11-22','Other Bank',{wave_business_id:'rtm'}),
    ...Array.from({length:1001},(_,i)=>tx('row'+i,'m','2025-12-16','American Express'))
  ]
});
const api = {};
let locked=false, floor=null, hidden={};
const denied = (row,scope,key='account_id') => scope.hidden[row[key]];
const mocks = {
  get US_WAVE_BUSINESS_ID(){return 'ktc';}, ktcAmexDisplayCopies, packRows,
  NextResponse:{json:body=>body}, createClient:()=>db, verifiedCaller:()=>({userId:'fixture'}),
  payrollBillScope:()=>({}), requestNamesPayroll:()=>false, payrollFilteredDb:x=>x,
  assertPermission:(_,id,key)=>({ok:key!=='accounting.change_dates'||!locked,ctx:{}}),
  windowFloorFor:()=>({floor}), privateScope:()=>({hidden}), isPrivateRow:denied,
  dropPrivate:(rows,scope)=>rows.filter(r=>!denied(r,scope)), visibleSyncWarning:()=>null
};
new Function('require','exports',transform(route,{transforms:['imports']}).code)(()=>mocks,api);
async function get(from='2026-01-01', to='2026-01-05') {
  const j=readRows(await api.POST({json:()=>({action:'all_transactions',payload:{compact:true,from,to}})}));
  assert.equal(j.ok,true,j.error);
  return j;
}
async function testSummary(){
  const recent=await get();
  const all=await get('2000-01-01');
  assert.deepEqual(recent.transactions.map(r=>r.id),['now']);
  assert.equal(all.count,1006);
  assert.equal(all.outside_dates.length,0);
  assert.equal(recent.outside_dates.length,4);
  assert.equal(new Set(recent.outside_dates.map(r=>r.account)).size,4);
  assert.equal(recent.outside_dates.reduce((sum,r)=>sum+r.lines,0)+recent.count,all.count);
  assert.ok(recent.outside_dates.some(r=>r.account==='Savings •5952' && r.lines===2 && r.first==='2025-12-09' && r.last==='2025-12-31'));
  const prior=await get('2025-01-01','2025-12-31');
  assert.equal(prior.outside_dates.reduce((n,r)=>n+r.lines,0),1);
  hidden={old:true,a:true};
  const privateView=await get();
  assert.equal(privateView.count,0);
  assert.deepEqual(privateView.outside_dates.map(r=>r.lines).sort((a,b)=>a-b),[1,1001]);
  hidden={}; locked=true;
  assert.equal((await get()).date_filters_locked,true);
  assert.equal((await get('2000-01-01')).outside_dates.length,0);
  locked=false; floor='2026-01-02';
  assert.equal((await get('2000-01-01')).count,1);
  console.log('PASS paged All dates agrees with summary across PNC and Amex pairs, same-mask banks, permissions and private aliases');
}
testSummary().catch(e=>{console.error(e);process.exitCode=1});
