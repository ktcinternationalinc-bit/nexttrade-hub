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
console.log('PASS saved history, KTC feed-only entries, occurrence matching, approvals, private history, transfers, date shifts and refunds');

