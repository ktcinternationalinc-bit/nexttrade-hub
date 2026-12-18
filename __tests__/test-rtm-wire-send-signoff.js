// RTM Wires (Max, 7 Dec 2026): "create it and then click on send ... the second sign off sends it out ... it looks for the wire for
// the next 7 days ... it looks for the vendor, it looks for the amount, and it matches up the closest one" + "cancel ... the matching
// of the bills to that wire ... all of those bills go back to where they were". Real matcher + server library; wiring checks on the
// routes, the screen and the SQL. Synthetic names only (the repo is public). Run: node __tests__/test-rtm-wire-send-signoff.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { transform } = require('sucrase');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
function loader(stubs) {
  const modules = new Map();
  function load(file) {
    file = path.resolve(ROOT, file);
    if (modules.has(file)) return modules.get(file).exports;
    const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code;
    const mod = { exports: {} }; modules.set(file, mod);
    function req(name) {
      const base = path.basename(name).replace(/\.js$/, '');
      if (stubs[base]) return stubs[base];
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
      throw new Error('unexpected import ' + name);
    }
    new Function('require', 'module', 'exports', code)(req, mod, mod.exports);
    return mod.exports;
  }
  return load;
}
const load = loader({
  'business-of': { US_WAVE_BUSINESS_ID: 'US-BOOKS' },
  'private-accounts-server': { privateScope: async () => ({}), isPrivateRow: () => false },
  'rtm-funding-server': { pooledFundingScope: async () => ({ eligible_funding_ids: [], prior_usage: [] }) },
  'vendor-credits-server': { loadBillCredits: async () => ({ byBill: {} }) },
  'audit-server': { audit: async () => {} },
});
const M = load('src/lib/rtm-wire-plan-match.js');
const S = load('src/lib/rtm-wire-plan-server.js');
const line = (id, date, amount, name) => ({ id, date, posted_date: date, amount_abs: amount, iso_currency: 'USD', name, merchant_name: '', direction: 'out', pending: false });
const sent = (id, wire_date, total, vendors, signoff) => ({ id, status: 'waiting', wire_date, currency: 'USD', bills_total: total, bank_fee: 0, vendors, signoff_at: signoff + 'T15:00:00Z' });

test('a SENT wire is looked for from the day before the sign-off to 7 days after', () => {
  const p = sent('p1', '2026-12-10', 5000, ['Northwind Carriers'], '2026-12-10');
  const lines = [line('early', '2026-12-05', 5000, 'NORTHWIND CARRIERS'), line('in', '2026-12-14', 5000, 'NORTHWIND CARRIERS'), line('late', '2026-12-18', 5000, 'NORTHWIND CARRIERS')];
  const c = M.planCandidates(p, lines, '2026-12-20', {});
  assert.deepEqual(c.map(x => x.id), ['in']);
  assert.equal(M.planCandidates(p, [line('dayBefore', '2026-12-09', 5000, 'x')], '2026-12-20', {}).length, 1);
  assert.equal(M.SENT_WINDOW_DAYS, 7);
});

test('the vendor first, then the CLOSEST amount, then the nearest date', () => {
  const p = sent('p1', '2026-12-10', 5000, ['Northwind Carriers'], '2026-12-10');
  const d = M.decideRtmWirePlans([p], [line('fee', '2026-12-10', 5040, 'NORTHWIND CARRIERS'), line('exact', '2026-12-15', 5000, 'NORTHWIND CARRIERS'), line('other', '2026-12-10', 5000, 'SOMEONE ELSE')], '2026-12-16', {});
  assert.equal(d[0].decision, 'auto'); assert.equal(d[0].line_id, 'exact');
});

test('two equally good lines → a person picks', () => {
  const p = sent('p1', '2026-12-10', 5000, ['Northwind Carriers'], '2026-12-10');
  const d = M.decideRtmWirePlans([p], [line('a', '2026-12-11', 5000, 'NORTHWIND CARRIERS'), line('b', '2026-12-09', 5000, 'NORTHWIND CARRIERS')], '2026-12-16', {});
  assert.equal(d[0].decision, 'person');
});

test('nothing found within the 7 days → says so; the screen then shows wider lines for a person', () => {
  const p = sent('p1', '2026-12-01', 5000, ['Northwind Carriers'], '2026-12-01');
  const d = M.decideRtmWirePlans([p], [line('late', '2026-12-12', 5000, 'NORTHWIND CARRIERS')], '2026-12-12', {});
  assert.equal(d[0].decision, 'none'); assert.equal(d[0].overdue, true); assert.match(d[0].why, /7 days after this wire was sent/);
  assert.equal(M.planCandidates(p, [line('late', '2026-12-12', 5000, 'x')], '2026-12-12', {}, { wide: true }).length, 1);
  assert.equal(M.sentOverdue(p, '2026-12-08'), false); assert.equal(M.sentOverdue(p, '2026-12-09'), true);
});

test('a wire set up before this rule (no sign-off) keeps the old four-month look-back', () => {
  const old = { id: 'o', status: 'waiting', wire_date: '2026-12-10', bills_total: 5000, bank_fee: 0, vendors: [] };
  assert.equal(M.planCandidates(old, [line('x', '2026-10-01', 5000, 'x')], '2026-12-12', {}).length, 1);
});

test('drafts and unsigned wires reserve bills, and only old plans reserve a particular transfer', () => {
  const w = S.waitingPortions([
    { id: 'd', status: 'draft', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '10' }] },
    { id: 's', status: 'to_sign', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '20' }] },
    { id: 'w', status: 'waiting', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '30' }] },
    { id: 'new', status: 'to_sign', allocations: [{ bill_id: 'b2', amount: '40' }] },
    { id: 'l', status: 'linked', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '999' }] },
    { id: 'c', status: 'cancelled', allocations: [{ bill_id: 'b1', funding_id: 'f1', amount: '999' }] },
  ]);
  assert.deepEqual(w.byBill, { b1: 6000, b2: 4000 });
  assert.deepEqual(w.byFunding, { f1: 6000 });
  assert.deepEqual(S.OPEN_STATUSES, ['draft', 'to_sign', 'waiting']);
});

test('before the SQL is run, wires are read without the sign-off columns (nothing breaks)', async () => {
  let calls = [];
  const r = await S.selectPlans(cols => { calls.push(cols); return Promise.resolve(cols.includes('signoff_at') ? { error: { code: '42703', message: 'column rtm_wire_plans.sent_by does not exist' } } : { data: [{ id: 'x' }] }); });
  assert.equal(calls.length, 2); assert.equal(r.send_sql_missing, true); assert.equal(r.data.length, 1);
});

test('route: draft on create, Send, second sign-off by ANOTHER person (super admin may do both), link only when sent', () => {
  const s = read('src/app/api/accounting/rtm-wire-plans/route.js');
  for (const a of ['send', 'signoff']) assert.ok(s.includes("'" + a + "'"), a);
  assert.match(s, /note: c\.note, status: 'draft' \}/);
  assert.doesNotMatch(s, /status: 'waiting' \}\)\.select/); // nothing is looked for before the sign-off
  assert.match(s, /if \(plan\.status !== 'draft'\)/);
  assert.match(s, /update\(\{ status: 'to_sign', sent_by: who\.userId, sent_at: nowIso/);
  assert.match(s, /if \(plan\.sent_by === who\.userId && permissions\.isSuperAdmin !== true\) return fail\('The second sign-off must be a different person/);
  assert.match(s, /update\(\{ status: 'waiting', signoff_by: who\.userId, signoff_at: nowIso/);
  assert.match(s, /\/\/ link — a person picks the line \(only a SENT wire\)\s+if \(plan\.status !== 'waiting'\)/);
  assert.match(s, /\.in\('status', OPEN_STATUSES\)\.is\('bank_transaction_id', null\)/);
  assert.doesNotMatch(s, /\.delete\(/);
});

test('undo a matching: route + screen + SQL (payments voided, never deleted; validation untouched)', () => {
  const r = read('src/app/api/accounting/rtm-bank-reconciliation/route.js');
  assert.match(r, /'undo_matching'/);
  assert.match(r, /raw\.rpc\('hub_rtm_bank_undo_matching', \{ p: \{ reconciliation_id: current\.id, actor: who\.userId/);
  assert.match(r, /body\.reconciliation_id !== current\.id\) return fail\('Reload the current matching/);
  const ui = read('src/components/RtmBankReconciliation.jsx');
  assert.match(ui, /save\('undo_matching'\)/); assert.match(ui, /Delete this matching — bills back to unpaid/); // AEM: renamed (Max 7 Dec 18:02)
  const plans = read('src/components/RtmWirePlans.jsx');
  assert.match(plans, /action: 'undo_matching', bank_transaction_id: p\.linked_line\.id, reconciliation_id: p\.reconciliation_id/);
  assert.match(plans, /action: 'send', plan_id: p\.id/); assert.match(plans, /action: 'signoff', plan_id: p\.id/);
  const sql = read('sql/rtm-wire-send-and-undo.sql');
  assert.match(sql, /update public\.vendor_bill_payments pay set voided = true/);
  assert.match(sql, /l\.created_payment is true/);
  assert.match(sql, /wire_package_lines w on w\.payment_id = l\.payment_id/);
  assert.match(sql, /'draft'::text, 'to_sign'::text, 'waiting'::text, 'linked'::text, 'cancelled'::text/);
  assert.match(sql, /grant execute on function public\.hub_rtm_bank_undo_matching\(jsonb\) to service_role/);
  assert.doesNotMatch(sql, /\bdelete\s+from\b/i); assert.doesNotMatch(sql, /validation_status/);
});
