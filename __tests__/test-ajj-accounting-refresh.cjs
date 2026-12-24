// Synthetic transactions only. No live writes or third-party services.
const assert = require('node:assert/strict');
const test = require('node:test');
require('sucrase/register');
const MemDB = require('./helpers/memdb-wires');
const { categoryPulse, changedLines } = require('../src/lib/category-hub-server');
const { statementMatchDate, statementPairHints } = require('../src/lib/bank-ingest');
const { dedupeImportedRows } = require('../src/lib/bank-import-dedupe');
const { pairAcrossDays } = require('../src/lib/bank-same-line');
const since = '2026-09-25T12:00:00Z';
const later = '2026-09-26T01:30:00Z';
const id = 'd8ce11d5-c82b-403e-858b-626458d33860';

test('a post-reconciliation correction or archive needs more than a category patch', async () => {
  for (const action of ['match_reversed','deposit_matched_to_invoice','bank_duplicate_removed',
    'bank_duplicate_restored','rtm_bank_reconciled','rtm_bank_matching_undone','bank_reporting_date_change',
    'statement_rows_imported','bill_payment_voided','deposit_split_saved']) {
    const db = new MemDB({hub_audit_log:[{action,at:later,entity_id:id}]});
    assert.equal((await categoryPulse(db)).at,later,action);
    assert.equal((await changedLines(db,{since})).too_many,true,action);
  }
});
test('both statement histories advance the clock, just reading the file does not', async () => {
  for (const table of ['acct_stmt_events','monthly_bank_statement_audit']) {
    const db = new MemDB({[table]:[{action:'reconcile',at:since},{action:'open_file',at:later}]});
    assert.equal((await categoryPulse(db)).at,since);
    db.t[table].push({action:'line_fix',at:later});
    assert.equal((await categoryPulse(db)).at,later);
    assert.equal((await changedLines(db,{since})).too_many,true);
  }
});
test('a tax portal change returns the current Hub value to the owner only, and vice versa',async()=>{
  for(const [companyId,field] of [['ktc','classification'],['RTM_BOOKS','company_category']]) {
    for(const screen of ['portal_transactions','portal_income_expenses','all_transactions','company_books']) {
      const db=new MemDB({bank_transactions:[{id,wave_business_id:companyId,[field]:'freight'}],
        hub_audit_log:[{action:'category_change',entity_id:id,at:later,details:{screen}}]});
      assert.equal((await categoryPulse(db)).at,later);
      assert.equal((await changedLines(db,{since,companyId})).lines[0][field],'freight');
      assert.equal((await changedLines(db,{since,companyId:'different'})).lines.length,0);
      assert.equal((await changedLines(db,{since,companyId,visible:()=>false})).lines.length,0);
    }
  }
});
const statement={id:'csv',account_id:'m',bank_source:'[CSV] PNC',channel:'statement_import',
  plaid_transaction_id:'manual-1',direction:'in',amount_abs:10000,iso_currency:'USD',
  date:'2026-09-17',name:'2026-09-17',wave_business_id:'ktc'};
const feed={...statement,id:'feed',account_id:'p',bank_source:'PNC',account_type:'depository',
  channel:'other',plaid_transaction_id:'abc',date:'2026-09-18',name:'PNC MERCHANT DEPOSIT *1234',
  authorized_date:'2026-09-17',raw:{datetime:'2026-09-18T03:59:59Z'}};
test('PNC comparison preserves original dates, distinguishes directions and protects ambiguous pairs',()=>{
  const accounts={m:{mask:'1234'},p:{mask:'1234'}};
  assert.equal(statementPairHints([statement,feed],accounts).size,2);
  for (const change of [{direction:'out'},{wave_business_id:'other'},{pending:true},{review_status:'duplicate'},
    {amount_abs:9999},{iso_currency:'CAD'},{authorized_date:'2026-09-16'}]) {
    assert.equal(statementPairHints([statement,{...feed,...change}],accounts).size,0);
  }
  assert.equal(statementPairHints([statement,feed,{...feed,id:'another'}],accounts).size,0);
  assert.equal(statementMatchDate({...feed,date:'2027-01-01',authorized_date:'2026-12-31',bank_datetime:'2027-01-01T04:59:59Z'}),'2026-12-31');
  assert.equal(feed.date,'2026-09-18');
});
test('both import orders require corroboration if PNC supplies a timestamp for a date-only description',()=>{
  for (const [timestamp,expected] of [['2026-09-18T03:59:59Z','same'],['2026-09-18T16:00:00Z','check']]) {
    const row={...feed,raw:{datetime:timestamp}};
    const sync=dedupeImportedRows([row],[statement],{m:'p'},{},{oneDay:true});
    assert.equal(sync.skipped,expected==='same'?1:0);
    const result=pairAcrossDays([{id:'csv',key:'money',row:statement,day:statement.date}],
      [{id:'link',key:'money',row,day:row.date,near:true}],null,'statement');
    assert.equal(result.csv.verdict,expected);
  }
});
