const assert = require('node:assert/strict');
require('sucrase/register');
const {readStatement} = require('../src/lib/statement-reader');
const {readTransactionStatement} = require('../src/lib/transaction-statement-reader');
function line(y, parts) {
  return parts.map(([x,str])=>({x,y:-y,str,w:str.length*4}));
}
const pdf=[
  [ ...line(45,[[60,'Costco Anywhere Visa'],[238,'Business Card by Citi']]),
    ...line(92,[[60,'Account number ending in: 4321']]),
    ...line(105,[[60,'Billing Period: 12/17/24-01/15/25']]),
    ...['Previous balance $80.00','Payments - $80.00','Credits - $0.00','Purchases +$80.00',
        'Cash advances +$0.00','Fees +$0.00','Interest +$0.00','New balance $80.00'].flatMap((s,i)=>line(220+12*i,[[390,s]])) ],
  [ ...line(90,[[310,'Card ending in 4321']]),...line(115,[[62,'BUSINESS ACCOUNT SUMMARY']]),
    ...line(140,[[62,'Payments, Credits and Adjustments']]),
    ...line(155,[[94,'01/13'],[128,'AUTOPAY 123456789'],[350,'-'],[355,'$80.00'],[430,'$125.00']]),
    ...line(210,[[62,'Standard Purchases']]),
    ...line(225,[[126,'Example shop']]),
    ...line(230,[[63,'12/16'],[94,'12/17'],[350,'$40.00'],[430,'$8.90']]),
    ...line(235,[[126,'town']]) ],
  [ ...line(80,[[63,"Standard Purchases, cont'd"]]),
    ...line(94,[[94,'01/05'],[126,'Example two']]),
    ...line(106,[[150,'190.00 FOREIGN'],[350,'$40.00']]),
    ...line(140,[[63,'TOTAL INTEREST FOR THIS PERIOD'],[350,'$0.00']]) ]
];
const a=readStatement(pdf).accounts[0], b=readTransactionStatement(pdf);
assert(a.checked);assert.equal(a.lastFour,'4321');assert.equal(b.bankName,'Citi');
assert.deepEqual(a.lines.map(l=>[l.date,l.amount]),[['2025-01-13',8000],['2024-12-17',-4000],['2025-01-05',-4000]]);
assert.equal(a.lines[1].text,'Example shop town');assert(!JSON.stringify(b).includes('123456789'));
assert.deepEqual(b.rows.map(r=>r.direction),['in','out','out']);
for(const changes of [pdf.slice(0,-1),pdf.map(p=>p.filter(i=>i.x!==350&&i.x!==355)),
    pdf.map(p=>p.filter(i=>i.str!=='12/17')),
    pdf.map(p=>p.filter(i=>i.str!=='01/13'&&i.str!=='01/05'&&i.str!=='12/17'&&i.str!=='12/16'&&i.x!==350&&i.x!==355)),
    pdf.map(p=>p.map(i=>i.str==='Card ending in 4321'?{...i,str:'Card ending in 1234'}:i)),
    pdf.map(p=>p.map(i=>i.str==='01/05'?{...i,str:'02/05'}:i)),
    pdf.map(p=>p.map(i=>i.str==='$40.00'?{...i,str:'$41.00'}:i))]){
  assert.equal(readStatement(changes).accounts.length,0);
  assert.equal(readTransactionStatement(changes).rows.length,0);
}
console.log('PASS Citi periods, amounts, rewards, wrapping, continuation, duplicate values and incomplete reads');
