const assert = require('node:assert/strict');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
require('sucrase/register');
const MemDB = require('./helpers/memdb-wires');
const { US_WAVE_BUSINESS_ID: company } = require('../src/lib/business-of');
const { applyExpenseRules, applyRuleToAll, readAutoRules } = require('../src/lib/expense-rules-server');
const { archiveCash, bankCash, cashDetails, cashSummary, RECEIPTS, RETURNS } = require('../src/lib/ktc-cash');
const { mergePnl } = require('../src/lib/tax-pack-reports');
const { mergeIncomeExpenses } = require('../src/lib/portal-income-expenses');
const cats = [{ key: 'supplies', label: 'Office Supplies', kind: 'expense', active: true },
  { key: 'transfer', kind: 'transfer' }, { key: 'sale', label: 'Sales', kind: 'income' }];
const accts = { labels: { a: 'Account 4007', b: 'Account 2035' }, payroll: {}, cards: { a: true, b: true } };
function tx(id, props) {
  return Object.assign({ id: String(id).padStart(6, '0'), wave_business_id: company, name: 'MACYS MENLO',
    date: '2026-12-01', bank_source: 'American Express', card_owner: 'Member 2035', account_id: 'a', merchant_name: "Macy's",
    direction: 'out', amount_abs: 50, pending: false, transfer_group_id: null, classification: null }, props);
}
const rules = [{ id: 'z', match_text: 'macy s', direction: 'out', active: true, auto_apply: true, classification: 'supplies' }];
async function run() {
  const many = Array.from({ length: 40001 }, (_, i) => tx(i, i === 40000 ? {} : { merchant_name: '', name: 'unrelated' }));
  const db = new MemDB({ bank_transactions: many, expense_categories: cats, us_expense_rules: rules });
  const save = await applyRuleToAll(db, rules[0], {});
  assert.equal(save.scanned, 40001);
  assert.equal(save.applied, 1);
  assert.equal(many[40000].classification, 'supplies');
  db.t.us_expense_rules = Array.from({length: 1000}, (_, i) => ({ ...rules[0], id: String(i), match_text: 'unrelated ' + i })).concat(rules);
  assert.equal((await readAutoRules(db)).data.length, 1001);
  db.t.us_expense_rules = rules;
  const feed = many.slice(0, 1200).concat([tx(2001), tx(2002, {direction:'in'}), tx(2003, {category_source:'cleared'}),
    tx(2004, {transfer_group_id:'transfer'}), tx(2005, {classification:'manual'}), tx(2006), tx(2007, {category_verified: true}),
    tx(2008, {review_status:'duplicate'}), tx(2009, {pending:true}), tx(2010, {wave_business_id:'RTM_BOOKS'})]);
  db.t.bank_transactions = feed;
  db.t.bank_transaction_splits = [{ bank_transaction_id: tx(2006).id }];
  const result = await applyExpenseRules(db);
  assert.equal(result.applied, 1, JSON.stringify(result));
  assert.equal(feed[1200].classification, 'supplies');
  assert.equal(feed[1204].classification, 'manual');
  assert.equal(feed.slice(1201).filter(r => r.classification === 'supplies').length, 0);
  assert.equal((await applyExpenseRules(db)).applied, 0);
  const cards = bankCash([tx(1), tx(2), tx(3, { account_id:'b', classification:'supplies' }),
    tx(4, {direction:'in', amount_abs:10, classification:'supplies'}), tx(5, {direction:'in', amount_abs:10, account_id:'b'}),
    tx(6, {direction:'in', name:'MOBILE PAYMENT - THANK YOU'}), tx(7, { name:'RETURNED AUTOPAY (NOOGATORY)' }),
    tx(8, {name:'RETURN PAYMENT FEE', amount_abs:39}), tx(9, {pending:true}),tx(10, {review_status:'duplicate'}),
    tx(11, {name:'AMEX EPAYMENT ACH PMT', account_id:'bank', bank_source:'Chase'}),
    tx(12, {account_id:'bank', bank_source:'Chase', direction:'in', classification:'sale', amount_abs:100}),
    tx(13, {account_id:'b', name:'Only on additional', amount_abs:20, parts:[{category:'supplies',minor:1000},{category:null,minor:1000}]})
  ], accts, cats);
  assert.equal(cards.copies, 2);
  assert.equal(cards.excluded, 3);
  const summary = cashSummary(cards.rows, 'clickbooks');
  const parts = [{ source:'clickbooks', rows:summary }];
  assert.equal(mergePnl(parts).net_minor, -4900);
  assert.equal(mergeIncomeExpenses(parts).net_minor, -4900);
  assert.equal(summary.find(r=>r.uncategorized).amount_minor, 9900);
  const details = cashDetails(cards, 'clickbooks', r=>r.uncategorized, { payroll:true });
  assert.equal(details.rows.reduce((a,l)=>a+l.debit_minor-l.credit_minor,0),9900);
  assert.ok(details.rows.every(l=>l.move === null));
  assert.throws(()=>bankCash([tx(14,{parts:[{minor:55}]})], accts, cats),/split/);
  function entry(id, type, group, amount, description) {
    return { wave_transaction_id:id, posted_date:'2025-12-01', account_type:type, account_group:group,
      account_name:type, debit_minor:Math.max(amount,0), credit_minor:Math.max(-amount,0), description };
  }
  const ar = 'System Receivable Invoice';
  const history = archiveCash([entry('sale','Income','Income',-100000),entry('sale',ar,'Asset',100000),
    entry('paid','Cash and Bank','Asset',70000),entry('paid',ar,'Asset',-70000),
    entry('reverse','Cash and Bank','Asset',-5000),entry('reverse',ar,'Asset',5000),
    entry('transfer','Uncategorized Expense','Expense',12000,'ORIG CO NAME:AMERICAN EXPRESS CO ENTRY DESCR:ACH PMT')]);
  assert.deepEqual(history.totals,{invoiced:100000,collected:70000,reversed:5000,payments:12000});
  assert.deepEqual(history.rows.map(r=>r.account),[RECEIPTS,RETURNS]);
  console.log('PASS KTC cash lines, additional card, refunds, splits, protected choices, 40,001 transactions and 1,001 rules');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
