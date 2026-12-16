const assert = require('node:assert/strict');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'fixture';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
require('sucrase/register');
const MemDB = require('./helpers/memdb-wires');
const { US_WAVE_BUSINESS_ID: company } = require('../src/lib/business-of');
const { applyExpenseRules, applyRuleToAll, readAutoRules } = require('../src/lib/expense-rules-server');

async function run() {
  const rule = { id: 'last', classification: 'travel', match_text: 'acme, tickets', match_mode: 'all_keywords',
    account_id: 'master', direction: 'out', auto_from: '2026-12-16T12:00:00Z', amount_min: 10, amount_max: 80,
    active: true, auto_apply: true, hit_count: 0 };
  const filler = Array.from({length:1000}, (_,i)=>({...rule,id:String(i),match_text:'nothing, here'}));
  const samples = [{}, {account_id:'additional'}, {created_at:'2026-12-16T11:59:59Z'},
    {created_at:null}, {review_status:'duplicate'}, {transfer_group_id:'linked'}, {classification:'manual'},
    {pending:true}, {direction:'in'}, {category_source:'cleared'}, {category_verified:true}, {amount_abs:81},
    {name:'ACME JETS'}, {wave_business_id:'OTHER'}, {amount_abs:9}, {}];
  const lines = samples.map((patch,i)=>({id:String(i),wave_business_id:company,account_id:'master',
    name:'ACME CITY TICKETS',bank_source:'American Express',date:'2026-12-16',created_at:rule.auto_from,
    classification:null,transfer_group_id:null,direction:'out',amount_abs:10,pending:false,...patch}));
  const db = new MemDB({bank_transactions:lines,us_expense_rules:[...filler,rule],
    expense_categories:[{key:'travel',kind:'expense'}],bank_transaction_splits:[{bank_transaction_id:'15'}]});
  assert.equal((await readAutoRules(db)).data.length,1001);
  assert.equal((await applyExpenseRules(db)).applied,1);
  assert.equal(lines[0].classification,'travel');
  assert.equal(lines[6].classification,'manual');
  assert.ok(lines.slice(1).every(t=>t.classification!=='travel'));
  assert.equal(rule.hit_count,1);
  assert.equal((await applyRuleToAll(db,rule,{})).applied,0);
  assert.equal((await applyExpenseRules(db)).applied,0);
  assert.equal(lines[1].classification,null);
  console.log('PASS paged keyword rules retain the original account, date, amount and direction filters and protect existing work.');
}
run().catch(e=>{console.error(e);process.exitCode=1});
