import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8');
const {ktcAmexDisplayCopies, ktcAmexLineLabel} =
  await import('data:text/javascript;base64,' + Buffer.from(read('lib/ktc-amex-display.js').replace("import { pncStatementCopies } from './ktc-pnc-history';",read('lib/ktc-pnc-history.js'))).toString('base64'));
const masks = new Map([['a', '4007'], ['b', '2035'], ['c', '1011']]);
const owner = 'Test account 2035';
const pending = { wave_business_id:'ktc', bank_source:'American Express', direction:'out', iso_currency:'USD',
  name:'AplPay HOMESENSE #00PRINCETON', amount_abs:98.05, raw:{account_owner:owner},
  date:'2026-09-17', authorized_date:'2026-09-16', pending:true, account_id:'a', connection_id:'link1' };
const extra = {...pending, account_id:'b', connection_id:'link2', merchant_name:'HomeSense'};
const visible = rows => {
  const hidden = ktcAmexDisplayCopies(rows, id => masks.get(id), 'ktc');
  return rows.filter(r => !hidden.has(r));
};
const p2 = {...pending}, b2 = {...extra};
assert.deepEqual(visible([pending, extra]), [extra]);
assert.deepEqual(visible([pending, p2, extra]), [p2, extra]);
assert.deepEqual(visible([pending, extra, b2, p2]), [extra,b2]);
assert.deepEqual(visible([pending, p2]), [pending,p2]);
assert.deepEqual(visible([pending,extra].map(r=>({...r,raw:undefined,amex_display_owner:owner}))).map(r=>r.account_id), ['b']);
for(const patch of [{date:'2026-09-18'}, {authorized_date:null}, {name:'Other'}, {direction:'in'}, {iso_currency:'CAD'},
  {raw:null},{raw:{account_owner:'Test account 4007'}},{amount_abs:98.04},{wave_business_id:'rtm'}, {bank_source:'Other'},
  {transfer_group_id:'transfer'}, {account_id:'c'}, {pending:false}, {review_status:'duplicate'}]){
  assert.equal(visible([pending,{...extra,...patch}]).length,2,JSON.stringify(patch));
}
const posted = {...pending,pending:false}, retained = {...extra,pending:false,classification:'office_supplies'};
const marked = {...posted,review_status:'duplicate'};
assert.deepEqual(visible([posted,retained]),[retained]);
assert.equal(visible([posted,{...posted},retained]).length,2);
assert.equal(visible([{...posted,raw:{account_owner:'Primary 4007'}},retained]).length,2);
assert.deepEqual(visible([marked,retained]),[retained]);
assert.deepEqual(visible([marked]),[]);
assert.equal(visible([{...marked,wave_business_id:'rtm'}, {...marked,account_id:'c'}, {...marked,bank_source:'Other'}]).length,3);
assert.equal(ktcAmexLineLabel({...posted,category:'Furniture'},'4007','ktc'),null);
assert.equal(ktcAmexLineLabel(retained,'2035','ktc'),'Office Supplies');
assert.equal(ktcAmexLineLabel({...retained,direction:'in',amount_abs:1386.1},'2035','ktc','Office Supplies'),'Office Supplies');
assert.equal(ktcAmexLineLabel({...retained,category:'Furniture'},'1011','ktc'),'Furniture');
for(const name of ['ONLINE PAYMENT - THANK YOU','CUSTOMER SERVICE PAYMENT - THANK YOU','AUTOPAY PAYMENT - THANK YOU','MOBILE PAYMENT - THANK YOU','RETURNED AUTOPAY (NOOGATORY)','RETURNED CHECK/DECLI']){
  const direction = name.startsWith('RETURNED')?'out':'in';
  assert.equal(ktcAmexLineLabel({...posted,name,direction},'4007','ktc'),'Transfer');
}
assert.equal(ktcAmexLineLabel({...posted,name:'RETURN PAYMENT FEE',classification:'bank_fee'},'4007','ktc','Bank fee'),'Bank fee');
// Exercise the actual bank_lines display projection with a viewer denied access to one card.
const route = read('app/api/accounting/accountant/route.js');
const section = route.slice(route.indexOf('var privLeft = 0; var payLeft = 0;'),route.indexOf('// matched also ='));
const display = new Function('ktcAmexDisplayCopies','out','ac',`
  var COMPANY_IDS={ktc:'ktc'},company='ktc',US_WAVE_BUSINESS_ID='ktc',who={privateAll:false,payroll:true};
  var useFrom='2025-01-01';
  var label={office_supplies:'Office Supplies',transfer:'Transfer'};
  function categoryOfLine(c,l){return l.classification||null}
  ${section}
  return lines;`);
const accounts = {masks,labels:{a:'Amex 4007',b:'Amex 2035'},private:{},hidden:{}};
const result = display(ktcAmexDisplayCopies,[pending,extra,marked,retained,{...posted,name:'PAYMENT - THANK YOU',classification:'transfer'}],accounts);
assert.deepEqual(result.map(r=>[r.account_id,r.category]),[['b',null],['b','Office Supplies'],['a','Transfer']]);
assert.equal(JSON.stringify(result).includes(owner),false);
assert.deepEqual(display(ktcAmexDisplayCopies,[pending,extra],{...accounts,private:{b:true}}).map(r=>r.account_id),[]);
assert.deepEqual(display(ktcAmexDisplayCopies,[pending,extra],{...accounts,hidden:{b:true}}).map(r=>r.account_id),['a']);
const bank=read('components/BankTab.jsx');
assert.match(bank,/const scopedTxns = reconciledTxns\.filter\(t => \{\s*if \(amexCopies\.has\(t\)\) return false;/);
assert.match(bank,/const countedTxns = scopedTxns\.filter\(t => t.pending !== true && t.review_status !== 'duplicate'\)/);
assert.match(bank,/<DuplicateCheckPanel /);
console.log('KTC Amex display tests passed');
