const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
require('sucrase/register');
const { FakeDb } = require('./fake-supabase');
const { US_WAVE_BUSINESS_ID } = require('../src/lib/business-of');
const { ruleApplicationFeedback, publicRuleApplication } = require('../src/lib/expense-rule-feedback');
const { ieRuleSavedWords } = require('../src/lib/portal-line-rules');

// Run the real route and matcher against two in-memory update batches.
const file = path.resolve(__dirname, '../src/app/api/accounting/expense-rules/route.js');
const local = Module.createRequire(file);
const code = require('sucrase').transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code;
const privateError = 'internal error on private-line';
async function run(action, failures, overrides = {}) {
  const db = new FakeDb();
  const rule = { id: 'example', match_text: 'sample', classification: 'office', active: true, auto_apply: true };
  db.t.us_expense_rules = [{ ...rule }];
  db.t.expense_categories = [{ key: rule.classification }];
  db.t.bank_transactions = Array.from({ length: 203 }, (_, i) => ({
    id: 'private-line-' + i, wave_business_id: US_WAVE_BUSINESS_ID, name: 'Sample', direction: 'out'
  }));
  let batch = 0;
  const from = db.from;
  db.from = table => {
    const query = from(table);
    const execute = query.exec;
    query.exec = function () {
      if (table === 'bank_transactions' && this.op === 'update' && failures.includes(++batch)) {
        return { error: { message: privateError }, data: null };
      }
      return execute.call(this);
    };
    return query;
  };
  const mod = new Module(file);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod.require = name => {
    if (name === 'next/server') return { NextResponse: Response };
    if (name === '@supabase/supabase-js') return { createClient: () => db };
    if (name.endsWith('/verified-caller')) return { verifiedCaller: async () => ({ userId: 'operator' }) };
    if (name.endsWith('/server-permissions')) return { assertPermission: async () => ({ ok: true }) };
    if (name.endsWith('/payroll-bills')) return {
      payrollBillScope: async () => ({}), requestNamesPayroll: () => false, payrollFilteredDb: d => d
    };
    if (name.endsWith('/audit-server')) return { audit: async () => {} };
    return local(name);
  };
  mod._compile(code, file);
  const response = await mod.exports.POST({ json: async () => ({ action, payload: { ...rule, ...overrides } }) });
  const body = await response.json();
  assert.doesNotMatch(JSON.stringify(body), /private-line|internal error|\"before\"|\"ids\"/);
  return { body, status: response.status, changed: db.t.bank_transactions.filter(t => t.classification).length };
}

test('Apply now reports successful updates with no warning', async () => {
  const { body, changed } = await run('apply_rule_now', []);
  assert.deepEqual([body.ok, body.partial, body.problems, body.applied, changed], [true, false, 0, 203, 203]);
  const view = ruleApplicationFeedback(body);
  assert.equal(view.warning, false);
  assert.match(view.text, /203 of 203/);
});
test('Apply now distinguishes a failed batch from individual lines', async () => {
  const { body, changed } = await run('apply_rule_now', [2]);
  assert.deepEqual([body.ok, body.partial, body.problems, body.applied, changed], [true, true, 1, 200, 200]);
  const view = ruleApplicationFeedback(body);
  assert.equal(view.warning, true);
  assert.match(view.text, /1 update batch failed.*200 of 203.*before retrying/);
});
test('Apply now reports failure when no update succeeded', async () => {
  const { status, body, changed } = await run('apply_rule_now', [1, 2]);
  assert.deepEqual([status, body.ok, body.partial, body.problems, body.applied, changed], [503, false, false, 2, 0, 0]);
  assert.match(body.error, /2 update batches failed.*0 of 203.*before retrying/);
});
test('save and edit distinguish a saved rule from problems applying it', async () => {
  for (const id of [undefined, 'example']) {
    const { body } = await run('save_rule', [2], { id });
    assert.equal(body.ok, true);
    assert.equal(body.applied_now.problems, 1);
    assert.equal(ruleApplicationFeedback(body.applied_now, 'Rule saved.').warning, true);
    assert.match(ieRuleSavedWords('ktc', body), /Rule saved.*1 update batch failed.*200 of 203/);
  }
  const failed = await run('save_rule', [1, 2]);
  assert.equal(failed.body.ok, true);
  assert.match(ieRuleSavedWords('ktc', failed.body), /Rule saved.*2 update batches failed.*0 of 203/);
});
test('the Rules tab shows one error toast for partial application, with no success toast', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../src/components/ExpenseRulesTab.jsx'), 'utf8');
  const fn = source.slice(source.indexOf('function showApplication('), source.indexOf('function saveUnconfirmed('));
  const messages = [];
  const toast = { error: text => messages.push(text), success: () => assert.fail('Misleading success toast') };
  const show = new Function('toast', 'ruleApplicationFeedback', fn + '\nreturn showApplication;')(toast, ruleApplicationFeedback);
  show({ problems: 1, applied: 3, matches: 203 }, 'Rule updated.');
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Rule updated.*1 update batch failed.*3 of 203/);
});
test('no raw company-mark or application errors reach the caller', () => {
  for (const raw of [{ error: privateError }, { flag_error: privateError, applied: 1, matches: 1 }]) {
    const result = publicRuleApplication(raw);
    assert.doesNotMatch(JSON.stringify(result), /private-line|internal error/);
    assert.equal(ruleApplicationFeedback(result).warning, true);
  }
});
