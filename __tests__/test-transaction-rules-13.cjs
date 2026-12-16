const assert=require('node:assert/strict');
require('sucrase/register');
const {ruleExpression,expressionFor}=require('../src/lib/rule-expression');
const {ruleMatches}=require('../src/lib/expense-rules');
const {companyRuleFor}=require('../src/lib/company-rules-auto');
const {ruleFits}=require('../src/lib/category-rules');
const {saveRule}=require('../src/lib/category-rules-server');
const MemDB=require('./helpers/memdb-wires');
const future='2026-12-15T15:00:00Z';
const cats=[{key:'fees',active:true,direction:'out'}];
for(const [words,hit,miss] of [
 ['"UPS" "FedEx"','FEDEX 204','UPSTATE'],
 ['"Home Depot" "ACE Hardware"','ACH ACE Hardware NYC','ACH ACE AUTO'],
 ['ABC, XYZ','xyz service abc','xyz service'],
 ['A123 or ABC','fee A123','fee a124'],
 ['home depot','home depot purchase','depot home']
]){
 const match=ruleExpression(words);
 assert.ok(!match.error,match.error);
 const rule={...match,auto_from:future,category_key:'fees',direction:'out'};
 const line={name:hit,created_at:'2026-12-16T00:00:00Z',direction:'out'};
 assert.deepEqual(ruleExpression(expressionFor({...rule,keyword:match.match_text})),match);
 assert.ok(ruleMatches(rule,hit),words);
 assert.ok(!ruleMatches(rule,miss),words);
 assert.equal(companyRuleFor([rule],cats,line),rule);
 assert.ok(!companyRuleFor([rule],cats,{...line,name:miss}));
 assert.ok(!companyRuleFor([rule],cats,{...line,direction:'in'}));
 assert.ok(!ruleFits(rule,{...line,created_at:'2026-12-14T00:00:00Z'}));
 assert.ok(!ruleFits(rule,{...line,created_at:null}));
}
for(const invalid of ['"FedEx','a,','ABC OR','ABC, XYZ OR DEF','""'])assert.ok(ruleExpression(invalid).error,invalid);
(async()=>{
 const db=new MemDB({expense_categories:cats,company_categories:['RTM_BOOKS','NEXTRADE_BOOKS'].map(company_id=>({...cats[0],company_id})),bank_transactions:[{classification:null}],us_expense_rules:[],company_rules:[],hub_audit_log:[]});
 for(const company of ['ktc','rtm','nextrade']){
  const r=await saveRule(db,company,{by:'tester',rule:{keyword:'ups, fedex',match_mode:'any_keyword',direction:'out',category_key:'fees',future_only:true}});
  assert.ok(r.future_only,JSON.stringify(r));
 }
 assert.deepEqual(db.t.company_rules.map(r=>r.company_id),['RTM_BOOKS','NEXTRADE_BOOKS']);
 assert.ok(db.t.us_expense_rules[0].auto_from);
 assert.equal(db.t.bank_transactions[0].classification,null);
 console.log('PASS rule grammar and scoped future-only saves in all three companies');
})().catch(e=>{console.error(e);process.exitCode=1;});
