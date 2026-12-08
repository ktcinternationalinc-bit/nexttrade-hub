// v55.83-AES (Max 8 Dec 2026: "need a clear button for each listing so I can confirm or remove ... and they can remain in a confirmed
// grouping") — My day · out of the ordinary: ✓ Confirm / ✕ Remove / ↩ Undo per line, saved by the watch route as audit rows.
require('sucrase/register');
var L = require('../src/lib/myday-super.js');
var fs = require('fs'); var path = require('path');
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
var f1 = { area: 'bill', severity: 'medium', kind: 'same_amount', title: 'Two bills, same amount', detail: 'x', who: 'Vendor A', ref: 'B-1', date: '2026-12-01', amount: 100, id: 11 };
var f2 = { area: 'bill', severity: 'medium', kind: 'same_amount', title: 'Two bills, same amount', detail: 'y', who: 'Vendor A', ref: 'B-2', date: '2026-12-02', amount: 100, id: 12 };
var f3 = { area: 'egypt_invoice', severity: 'low', kind: 'amount_high', title: 'High', detail: 'z', who: 'Cust', ref: 'E-1', date: '2026-12-03', amount: 5, id: 13 };
var k1 = L.findingKey(f1), k2 = L.findingKey(f2), k3 = L.findingKey(f3);
ok(k1 !== k2 && k1 === L.findingKey(Object.assign({}, f1)), 'one stable key per line');
var base = { findings: [f1, f2, f3], flagged_bills: [] };
var c0 = L.mydayCards(base, 'all', '2026-12-08');
ok(c0.US.length === 1 && c0.US[0].count === 2 && c0.sev.medium === 2 && c0.confirmed.US.length === 0, 'nothing decided: both lines open');
var dec = L.latestDecisions([
  { entity_id: k1, actor_id: 'u1', details: { decision: 'confirmed' }, created_at: '2026-12-08T10:00:00Z' },
  { entity_id: k3, actor_id: 'u1', details: { decision: 'removed' }, created_at: '2026-12-08T10:01:00Z' },
  { entity_id: k2, actor_id: 'u1', details: { decision: 'confirmed' }, created_at: '2026-12-08T10:02:00Z' },
  { entity_id: k2, actor_id: 'u1', details: { decision: 'undo' }, created_at: '2026-12-08T10:03:00Z' }
], { u1: 'Max' });
ok(dec[k1] && dec[k1].decision === 'confirmed' && dec[k1].by_name === 'Max', 'confirmed, with who');
ok(!dec[k2], 'undo puts a line back');
ok(dec[k3] && dec[k3].decision === 'removed', 'removed kept as a choice (never deleted)');
var c1 = L.mydayCards(Object.assign({}, base, { decisions: dec }), 'all', '2026-12-08');
ok(c1.US.length === 1 && c1.US[0].count === 1 && c1.US[0].items[0].ref === 'B-2', 'a confirmed line leaves its card; the card counts only open lines');
ok(c1.sev.medium === 1 && c1.sev.low === 0, 'severity blocks count only open lines');
ok(c1.confirmed.US.length === 1 && c1.confirmed.US[0].ref === 'B-1' && c1.confirmed.US[0]._dec.by_name === 'Max', 'it stays listed under ✓ Confirmed with who');
ok(c1.EG.length === 0 && c1.removed.EG.length === 1 && c1.removed.EG[0].ref === 'E-1', 'a removed line is hidden from cards and listed under Removed');
var sc = fs.readFileSync(path.join(__dirname, '..', 'src/components/MyDaySuperTab.jsx'), 'utf8');
ok(/decide\(f, 'confirmed'\)/.test(sc) && /decide\(f, 'removed'\)/.test(sc) && /decide\(f, 'undo'\)/.test(sc), 'screen: Confirm, Remove and Undo buttons');
ok(/if \(!\(j && j\.ok\)\) \{ setErr\(/.test(sc), 'a line only moves after the save worked');
ok(/DoneGroup\(\{ biz: p\.biz, which: 'confirmed'/.test(sc) && /DoneGroup\(\{ biz: p\.biz, which: 'removed'/.test(sc), 'Confirmed and Removed groups in each business (US / Egypt kept apart)');
var rt = fs.readFileSync(path.join(__dirname, '..', 'src/app/api/super-admin/watch/route.js'), 'utf8');
ok(/\['confirmed', 'removed', 'undo'\]\.indexOf\(decision\) < 0/.test(rt), 'route accepts only confirmed / removed / undo');
ok(/decisions: latestDecisions\(decided, userNames\)/.test(rt), 'load returns the saved choices');
console.log('AES watch confirm/remove: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
