const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const babel = require('next/dist/compiled/babel/core');
const source = fs.readFileSync(path.join(__dirname,'../src/lib/nextrade-invoice-import.js'),'utf8');
const compiled = babel.transformSync(source,{babelrc:false,configFile:false,plugins:[require('next/dist/compiled/babel/plugin-transform-modules-commonjs')]}).code;
const exportsObject={};
new Function('require','exports',compiled)(require,exportsObject);
const {parseNextradeInvoiceCsv:parse,NEXTRADE_WAVE_SOURCE}=exportsObject;
const opts={sourceBusinessId:NEXTRADE_WAVE_SOURCE,filename:'accounting.csv',ledgerCurrency:'USD'};
const header='Invoice Number,Invoice Date,Customer,Currency,Status,Subtotal,Tax,Total,Description,Line Amount,Line ID';
const row='NT 1,2026-06-01,Acme,USD,SENT,100,5,105,Paper,80,A\nNT 1,2026-06-01,Acme,USD,SENT,100,5,105,Shipping,20,B';
const csv=header+'\n'+row;
let count=0;
function test(name,fn){fn();console.log('PASS '+name);count++;}
test('two lines reconcile; sales exclude tax',()=>{const r=parse(csv,opts);assert.deepEqual(r.errors,[]);assert.equal(r.invoices.length,1);assert.equal(r.invoices[0].subtotal,100);assert.equal(r.invoices[0].total,105);assert.equal(r.invoices[0].line_items.length,2);});
test('stable source key and content hash across file rename',()=>{const a=parse(csv,opts).invoices[0],b=parse(csv,{...opts,filename:'again.csv'}).invoices[0];assert.equal(a.source_key,b.source_key);assert.equal(a.source_hash,b.source_hash);});
test('reordering invoice lines preserves content hash',()=>assert.equal(parse(csv,opts).invoices[0].source_hash,parse(header+'\n'+row.split('\n').reverse().join('\n'),opts).invoices[0].source_hash));
test('business must be confirmed NextTrade identity',()=>assert(parse(csv,{...opts,sourceBusinessId:'KTC'}).errors.length));
test('source date boundary is preserved',()=>assert.equal(parse(csv.replaceAll('2026-06-01','2026-05-31'),opts).invoices[0].invoice_date,'2026-05-31'));
test('bad dates rejected',()=>assert(parse(csv.replaceAll('2026-06-01','2026-02-30'),opts).errors.length));
test('missing tax does not silently become zero',()=>assert(parse(csv.replaceAll(',100,5,105,',',100,,105,'),opts).errors.length));
test('invoice total mismatch rejects entire import',()=>assert(parse(csv.replaceAll(',100,5,105,',',100,5,106,'),opts).errors.length));
test('different repeated headers rejected',()=>assert(parse(csv.replace('Shipping,20,B','Shipping,21,B'),opts).errors.length));
test('duplicate line ID rejected',()=>assert(parse(csv.replace('Shipping,20,B','Shipping,20,A'),opts).errors.length));
test('bank CSV is not invoice data',()=>assert(parse('Date,Description,Amount\n2026-06-01,Deposit,100',opts).errors.length));
test('quoted commas and multiline descriptions preserved',()=>{const r=parse(csv.replace('Paper,80,A','"Paper,\nblue",80,A'),opts);assert.deepEqual(r.errors,[]);assert.equal(r.invoices[0].line_items[0].description,'Paper,\nblue');});
const ledgerHeader='Transaction ID,Transaction Date,Account Name,Transaction Description,Transaction Line Description,Debit Amount (Two Column Approach),Credit Amount (Two Column Approach),Customer,Invoice Number,Account Group,Account Type';
const ledger=[ledgerHeader,
'1,2026-06-01,Sales,Acme invoice,Paper,,80,Acme,NT 1,Income,Income',
'1,2026-06-01,Sales,Acme invoice,Shipping,,20,Acme,NT 1,Income,Income',
'1,2026-06-01,Sales Tax Payable,Acme invoice,Tax,,5,Acme,NT 1,Liability,Sales Tax',
'1,2026-06-01,Accounts Receivable,Acme invoice,,105,,Acme,NT 1,Asset,System Receivable Invoice',
'2,2026-06-07,Accounts Receivable,Deposit,,,50,Acme,NT 1,Asset,System Receivable Invoice',
'2,2026-06-07,Bank,Deposit,,50,,Acme,,Asset,Cash and Bank'].join('\n');
test('ledger invoice selected once; later payment excluded',()=>{const r=parse(ledger,opts);assert.deepEqual(r.errors,[]);assert.equal(r.invoices.length,1);assert.equal(r.invoices[0].subtotal,100);assert.equal(r.invoices[0].tax,5);assert.equal(r.invoices[0].invoice_date,'2026-06-01');assert.equal(r.invoices[0].status,'POSTED');assert.equal(r.invoices[0].line_items.length,2);});
test('reordering journal rows preserves content hash',()=>assert.equal(parse(ledger,opts).invoices[0].source_hash,parse([ledgerHeader,...ledger.split('\n').slice(1).reverse()].join('\n'),opts).invoices[0].source_hash));
test('ledger currency must be explicitly supplied',()=>assert(parse(ledger,{...opts,ledgerCurrency:undefined}).errors.length));
test('unbalanced journal rejected',()=>assert(parse(ledger.replace(',105,,Acme',',104,,Acme'),opts).errors.length));
test('same source identity across journal and invoice export',()=>assert.equal(parse(ledger,opts).invoices[0].source_key,parse(csv,opts).invoices[0].source_key));
test('separate journals sharing invoice number block import',()=>{const extra=ledger.split('\n').slice(1,5).map(l=>l.replace(/^1,/, '3,')).join('\n');assert(parse(ledger+'\n'+extra,opts).errors.length);});
test('all-or-nothing parsing',()=>{const r=parse(csv+'\nBAD,2026-13-01,C,USD,SENT,5,0,5,X,5,A',opts);assert(r.errors.length);assert.equal(r.invoices.length,0);});
const scopedExports={};
new Function('require','exports',babel.transformSync(fs.readFileSync(path.join(__dirname,'../src/lib/nextrade-invoice-csv-scope.js'),'utf8'),{babelrc:false,configFile:false,plugins:[require('next/dist/compiled/babel/plugin-transform-modules-commonjs')]}).code)(require,scopedExports);
const scope=scopedExports.scopeNextradeInvoiceCsv;
test('file scope keeps whole invoice journal and removes receipts',()=>{const out=scope(ledger);assert.equal(out.keptRows,4);assert.equal(out.inputRows,6);assert.deepEqual(parse(out.csv,opts).errors,[]);assert.equal(parse(out.csv,opts).invoices[0].total,105);});
test('file scope respects June 1 and preserves balancing rows without invoice numbers',()=>{const withBlank=ledger.replace('105,,Acme,NT 1,Asset','105,,Acme,,Asset');assert.equal(parse(scope(withBlank).csv,opts).invoices[0].total,105);assert.equal(scope(ledger.replaceAll('2026-06-01','2026-05-31')).keptRows,0);});
test('invoice CSV passes through without losing lines',()=>assert.equal(scope(csv).csv,csv));
console.log(count+' parser checks passed');
