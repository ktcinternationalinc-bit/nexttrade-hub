// Warehouse check shows the FIRST validation — who, when, every note — before the person gives their own answer (Max, 7 Dec 2026).
// Synthetic data only. Run: node __tests__/test-warehouse-check-shows-validation.js
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
function check(name, ok) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }
const mods = new Map();
function load(f) {
  f = path.resolve(ROOT, f); if (mods.has(f)) return mods.get(f).exports;
  const code = transform(fs.readFileSync(f, 'utf8'), { transforms: ['imports'] }).code; const m = { exports: {} }; mods.set(f, m);
  new Function('require', 'module', 'exports', code)(n => n.startsWith('.') ? load(path.resolve(path.dirname(f), n.endsWith('.js') ? n : n + '.js')) : require(n), m, m.exports);
  return m.exports;
}
const V = load('src/lib/validation-summary.js');
const bill = { validation_status: 'validated', validated_by: 'u1', validated_at: '2026-12-05T15:00:00Z', validation_notes: 'Checked against the release and the POD',
  price_resolved_note: '• Rate above contract → fuel surcharge agreed', price_resolved_by: 'u2', warehouse_reference: '80210000', total_amount: 1200, original_total_amount: 1453.33,
  agreed_reduction_reason: 'Dropped demurrage', agreed_reduction_contact: 'Dispatcher by email' };
const events = [
  { kind: 'validation_reopened', actor_id: 'u2', created_at: '2026-12-04T10:00:00Z', details: { reason: 'Wrong type' } },
  { kind: 'validated', actor_id: 'u1', created_at: '2026-12-05T15:00:00Z', details: { notes: 'Checked against the release and the POD', issue_notes: { 'a:1': 'Old release, no order in the warehouse' }, order_override: ['Verify the Warehouse order for 1002-1'] } },
  { kind: 'agreed_reduction', actor_id: 'u1', created_at: '2026-12-05T14:59:00Z', details: { to: 1200, contact: 'Dispatcher by email', reason: 'Dropped demurrage' } },
];
const s = V.summarizeValidation(bill, events, { u1: 'Person One', u2: 'Person Two' });
check('who + when', s.validated && s.by_name === 'Person One' && s.at === '2026-12-05T15:00:00Z');
check('how it was verified', s.notes === 'Checked against the release and the POD');
check('the note for each issue', s.issue_notes.length === 1 && /Old release/.test(s.issue_notes[0]));
check('the price-check resolution and who wrote it', /fuel surcharge/.test(s.price_resolution) && s.price_resolved_by_name === 'Person Two');
check('validated without the warehouse order is shown', s.order_override.length === 1);
check('a lowered amount is shown', /Invoiced \$1,453\.33 · Agreed \$1,200\.00/.test(s.agreed) && s.agreed_contact === 'Dispatcher by email');
check('history newest first, every step', s.history.length === 3 && s.history[0].kind === 'validated' && /reopened the validation: Wrong type/.test(s.history[2].text));
const p = V.summarizeValidation({ validation_status: 'pending' }, [], {});
check('a bill not validated yet says so', p.validated === false && p.notes === '' && p.history.length === 0);
const route = read('src/app/api/accounting/weight-check/route.js');
check('the warehouse check answer carries the validation', /var validation = await loadValidationSummary\(db, billId\);/.test(route) && /bill: billPublic\(bq\.data\), validation: validation,/.test(route));
const box = read('src/components/WarehouseCheckBox.jsx');
check('the box shows it above the items', /data\.ok && data\.validation \? <FirstValidation v=\{data\.validation\} \/>/.test(box) && box.indexOf('<FirstValidation') < box.indexOf('(data.items || []).map'));
check('read only (no writes in the summary)', !/\.insert\(|\.update\(|\.delete\(/.test(read('src/lib/validation-summary.js')));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
