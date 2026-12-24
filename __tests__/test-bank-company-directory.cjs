const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
require('sucrase/register');
const { bankCompanyLabel } = require('../src/lib/bank-company-directory');
const { accountTwins } = require('../src/lib/account-twins-server');
const { sourceDays } = require('../src/lib/statement-compare');
const { mapPlaidTransaction } = require('../src/lib/bank-ingest');
const key = 'bc_' + '2'.repeat(32);
const other = 'bc_' + '3'.repeat(32);

test('labels normalize whitespace, preserve company display and reject reserved names or paths', () => {
  assert.equal(bankCompanyLabel('  786   Ventures LLC  '), '786 Ventures LLC');
  assert.equal(bankCompanyLabel('Premier Executive Consulting LLC'), 'Premier Executive Consulting LLC');
  for (const bad of [' KTC ', 'RTM', 'NeXtRaDe','../private', 'A\\B', 'A|B', 'a', '']) assert.equal(bankCompanyLabel(bad), null);
});

test('same bank and mask do not inherit cross-company activity or Wave history', async () => {
  const accounts = [key, other, 'RTM_BOOKS', key].map((company, i) => ({
    connection_id: i, plaid_account_id: String(i), wave_business_id: company, mask: '1221'
  }));
  accounts.forEach(a => a.connection_id++);
  const db = { from(table) { return { select() { return { in(field, ids) {
    return { data: table === 'plaid_accounts' ? accounts.filter(a => ids.includes(a[field])) :
      ids.map(id => ({ id, institution_name: 'Example Bank' })) };
  } }; } }; } };
  assert.deepEqual((await accountTwins(db, ['0']))['0'], ['0','3']);
  assert.equal(sourceDays(key,'2025-01-01','2025-01-31','2026-10-31').wave,null);
  assert.equal(mapPlaidTransaction({ account_id: '0', date: '2025-01-03', transaction_id: 'demo', amount: 3 },
    { id: 1, wave_business_id: key }, {}, {}).wave_business_id, key);
});

test('verified super admin creation records the signed-in actor and ignores client IDs', async () => {
  const { statementsRequest } = require('../src/lib/statement-portal-server');
  const actor = '11111111-1111-4111-8111-111111111111';
  let inserted;
  const db = { from(table) {
    assert.equal(table, 'acct_bank_companies');
    return { select() { return this; }, order() { return { data: [] }; },
      insert(row) { inserted = row; return this; }, single() { return { data: { ...inserted, id: key } }; } };
  }};
  const req = new Request('https://local.test/api/accounting/statements', { method:'POST', headers:{ 'content-type':'application/json' },
    body:JSON.stringify({action:'add_company',name:'  Example LLC  ',id:other,created_by:'spoof'}) });
  const response = await statementsRequest(req,{ db, profileId: actor, isVerifiedSuperAdmin:true });
  assert.equal(response.status,200);
  assert.deepEqual(inserted,{label:'Example LLC',created_by:actor});
  assert.deepEqual((await response.json()).company,{key,name:'Example LLC'});
});

test('unauthorized or unregistered company fails before Plaid, approved link stamps private accounts', async () => {
  const file = path.resolve(__dirname,'../src/app/api/plaid/exchange/route.js');
  const src = fs.readFileSync(file,'utf8');
  const mod = new Module(file);
  const state = { superAdmin:false, registered:false, contacted:0 };
  const db = { from(table) {
    return { select(){return this;},eq(){return this;},maybeSingle(){return {data:state.registered ? {id:key} : null};},
      upsert(data){state[table]=data;return this;},single(){return {data:{id:'link',wave_business_id:key}};},
      update(){return this;},is(){return {error:null};} };
  } };
  const deps = {
    '../_auth': { authorizePlaidOperation: async () => ({ db, isVerifiedSuperAdmin:state.superAdmin }),
      plaidJson: (body,init) => Response.json(body,init), plaidError: err => { throw err; } },
    '../../../../lib/bank-visibility': { readBankJson: req => req },
    '../../../../lib/bank-one-link-server': { inheritCompaniesForNewLink: async () => { state.inherited=true; } },
    '../../../../lib/bank-private-copies': { keepCopiesPrivate: async () => { state.copies=true; } }, // 23 Dec (AIV): never asked for a bank-only link, whose accounts are all private
    '../../../../lib/bank-company-directory': require('../src/lib/bank-company-directory')
  };
  mod.require = name => { assert.ok(deps[name]); return deps[name]; };
  mod.fake = async url => { state.contacted++;
    return Response.json(url.endsWith('/exchange') ? {item_id:'test',access_token:'fake'} :
      { accounts:[{account_id:'bank-only',type:'depository',mask:'1221'}] });
  };
  mod._compile('const fetch=module.fake;\n' + require('sucrase').transform(src,{transforms:['imports']}).code,file);
  const body = { wave_business_id:key, public_token:'mock' };
  assert.equal((await mod.exports.POST(body)).status,403);
  state.superAdmin=true;
  assert.equal((await mod.exports.POST(body)).status,403);
  assert.equal(state.contacted,0);
  state.registered=true;
  assert.equal((await mod.exports.POST(body)).status,200);
  assert.equal(state.contacted,2);
  assert.equal(state.inherited,undefined);
  assert.equal(state.copies,undefined);
  assert.equal(state.bank_connections.wave_business_id,key);
  assert.equal(state.plaid_accounts[0].wave_business_id,key);
  assert.equal(state.plaid_accounts[0].is_private,true);
});
