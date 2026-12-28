const assert=require('node:assert/strict');
require('sucrase/register');
const {combineKtcSources}=require('../src/lib/ktc-cash-reconciliation');
const {bankCash,archiveCash}=require('../src/lib/ktc-cash');
const accounts={labels:{a:'Account 8311',b:'Account 6338',c:'Account 4248',d:'Account 5952',e:'Account 3774'},private:{c:true,d:true},cards:{e:true},payroll:{}};
const archive=(id,account_name,posted_date,value,description='payment')=>[
 {wave_transaction_id:id,posted_date,description,account_name,account_type:'Cash and Bank',debit_minor:Math.max(0,value),credit_minor:Math.max(0,-value)},
 {wave_transaction_id:id,posted_date,description,account_name:'Sales',account_type:'Income',credit_minor:Math.max(0,value),debit_minor:Math.max(0,-value)}
];
const bank=(id,account_id,date,amount,name='payment')=>({id,account_id,date,direction:amount>0?'in':'out',amount_abs:Math.abs(amount)/100,name});
const run=(a,b,all=true)=>combineKtcSources(a,b,accounts,all,'2026-10-31');
const old=archive('1','M&T Tailored Business Checking (8311)','2026-04-15',1234);
const dep=bank(1,'a','2026-04-15',1234);
const independent=bank(3,'a','2026-05-15',1234);
let r=run(old,[dep,{...dep,id:2},independent]);
assert.equal(r.archive.length,2);assert.equal(r.bank.length,2);assert.equal(r.matched,1);
r=run(old,[{...dep,category_verified:true}]);assert.equal(r.bank.length,1);assert.equal(r.archive.length,0);
const near=archive('2','Premium Business Money Market (952)','2026-01-01',500);
const d=bank(4,'d','2025-12-31',500);
assert.equal(run(near,[d]).bank.length,0);assert.equal(run(near,[d],false).archive.length,0);
const saved=archive('3','Premium Business Money Market (952)','2026-11-04',580);
assert.equal(run(saved,[]).archive.length,2);
assert.equal(run(saved,[bank(5,'d','2026-11-03',580)]).archive.length,0);
assert.equal(run(archive('4','Premium Business Money Market (952)','2026-11-18',-1500,'ONLINE TRANSFER TO XXXXX4248'),[]).archive.length,0);
const sent=bank(6,'c','2026-08-01',-5020,'DOMESTIC ASSIST WIRE KTC BEN:KTC INTERNATIONAL YRREF:TESTREF999');
const rec=bank(7,'b','2026-08-01',5020,'BOOK TRANSFER CREDIT B/O: PNC KTC INTL PNCBANK/REF/TESTREF999 TRN');
r=run(archive('5','PLAT BUS CHECKING (338)','2026-08-01',5020),[sent,rec]);
assert.equal(r.wires,1);assert.equal(r.archive.length+r.bank.length,0);
assert.equal(run([],[sent,{...rec,name:rec.name.replace('TESTREF999','TESTREF998')}]).bank.length,2);
assert.equal(bankCash([bank(8,'e','2026-09-01',252,'AUTOMATIC PAYMENT - THANK'),bank(9,'e','2026-09-02',-252,'Returned Payment'),bank(10,'e','2026-09-02',-23,'RETURN PAYMENT FEE')],accounts,[]).rows.length,1);
assert.equal(archiveCash([{account_type:'Cost of Goods Sold',posted_date:'2026-02-14',debit_minor:2400,description:'ORIG CO NAME:CHASE CREDIT CRD ORIG ID:1 CO ENTRY DESCR:AUTOPAYBUSSEC'}]).rows.length,0);
const csv={...bank(11,'d','2026-10-09',-1100),bank_source:'[CSV] PNC',linked_type:'invoice'};
const online={...bank(12,'d','2026-10-10',-1100),bank_source:'PNC'};
assert.deepEqual(run([],[csv,online]).bank,[csv]);
assert.equal(run([],[csv,online,{...online,id:13}]).bank.length,2);
assert.equal(run([],[csv,online],false).bank.length,0);
assert.equal(run([],[online]).bank.length,1);
for (const last of ['1094','1107','4213','4221','4205','4301','8097']) {
  const name=last==='8097'?'Visa Signature BusinessOptions (8097)':'Business Checking ('+last.slice(-3)+')';
  const ledger=archive('fee',name,'2026-01-01',-1500);
  const fee={...bank('fee-id',last,'2025-12-31',-1500),bank_source:'[PDF] PNC',classification:'bank_charges'};
  const check=combineKtcSources(ledger,[fee],{labels:{[last]:'PNC '+last}},true,'2026-10-31');
  assert.equal(check.matched,1);assert.deepEqual(check.archive,[]);assert.deepEqual(check.bank,[fee]);
  const internal=combineKtcSources(ledger,[{...fee,classification:'transfer'}],{labels:{[last]:'PNC '+last}},true,'2026-10-31');
  assert.deepEqual(internal.archive,[]);assert.deepEqual(internal.bank,[]);
}
// Equal debits on the same day must not trade journals because of row order.
const when='2026-06-30', checking='PLAT BUS CHECKING (338)';
const work=archive('work',checking,when,-7300,'Zelle  Fixture');
Object.assign(work[1],{account_name:'Uncategorized Expense',account_type:'Uncategorized Expense',account_group:'Expense'});
const loan=archive('loan',checking,when,-7300,'SBA interest');
Object.assign(loan[1],{account_name:'Interest',account_type:'Expense',account_group:'Expense'});
const zelle={...bank('z','b',when,-7300,'ZELLE fixture'),classification:'services',category_source:'classification'};
const sba={...bank('s','b',when,-7300,'SBA interest'),classification:'interest',category_source:'rule'};
const merge=(a,b)=>combineKtcSources(a,b,accounts,true,'2026-10-31',new Set(),null,new Set(['services']));
for(const journals of [[...loan,...work],[...work,...loan]]) {
  for(const pick of [zelle,{...zelle,category_verified:true}]) {
    for(const feed of [[pick,sba],[sba,pick]]) {
      const result=merge(journals,feed);
      assert.deepEqual(result.bank,[pick]);assert.deepEqual(result.archive,loan);
      assert.equal(result.matched,2);
    }
  }
}
for(const change of [{name:'Other'}, {category_source:'rule'}, {cashPick:false},
    {classification:'inactive'}, {date:'2026-07-01'}, {linked_type:'invoice'}, {matched_invoice_id:'123'},
    {hasAllocations:true}]){
  assert.deepEqual(merge(work,[{...zelle,...change}]).archive,work);
}
assert.deepEqual(merge(work,[zelle,{...zelle,id:'same'}]).archive,work);
const taxMemo='ORIG CO NAME:IRS ORIG ID:TEST DESCR:USATAXPYMTSEC:CCD';
const taxCase=(name,change={})=>combineKtcSources([{...work[0],description:name},work[1]],
  [{...zelle,name,category_source:'rule',classification:'taxes',...change}],accounts,true,
  '2026-10-31',new Set(),null,new Set(['taxes','returned_checks']));
assert.equal(taxCase(taxMemo).bank.length,1);
assert.equal(taxCase(taxMemo,{linked_id:'test'}).bank.length,0);
assert.equal(taxCase(taxMemo,{classification:'returned_checks',category_source:'classification'}).bank.length,0);
assert.equal(taxCase('ORIG CO NAME:IRS DESCR:OTHER').bank.length,0);
assert.deepEqual(merge([...work,{...work[1]}],[zelle]).bank,[]);
assert.deepEqual(merge(loan,[{...zelle,name:'SBA interest'}]).bank,[]);
assert.deepEqual(merge(work,[{...zelle,transfer_group_id:'pair'}]).archive,[]);
assert.deepEqual(merge(work,[{...zelle,transfer_group_id:'pair'}]).bank,[]);
assert.deepEqual(merge(work,[{...zelle,classification:null,category_source:'cleared'}]).archive,[]);
console.log('PASS saved history, KTC feed-only entries, occurrence matching, approvals, private history, transfers, date shifts and refunds');

