// ═══════════════════════════════════════════════════════════════════════════
// v55.83-ACT — Max, 4 Dec 2026: "review that whole workflow..look for gaps and make sure there are no obvious bugs and showstoppers".
// Fixes from the independent review of the vendor-wire auto-close (ABK/ABL), the bank sync (ABL) and the Wires screen.
// REAL route + libs on the in-memory DB (the ABK harness).
// ═══════════════════════════════════════════════════════════════════════════
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
delete process.env.ANTHROPIC_API_KEY;
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var R = function (p) { return fs.readFileSync(path.join(root, p), 'utf8'); };
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var ET = require(path.join(root, 'src/lib/et-time.js'));
var TODAY = ET.todayET();
function dayAdd(iso, n) { return new Date(new Date(iso + 'T00:00:00Z').getTime() + n * 86400000).toISOString().substring(0, 10); }
function id(n) { return 'ab100000-0000-0000-0000-' + String(n).padStart(12, '0'); }
function nb(n, vendor, amt, extra) { return Object.assign({ id: id(n), vendor_name: vendor, bill_number: 'B' + n, bill_date: '2026-11-01', total_amount: amt, record_status: 'active', validation_status: 'validated', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: 'REF-' + n, paid_via: null }, extra || {}); }
var db = new MemDB({
  users: [{ id: 'u1', name: 'Preparer', role: 'staff', active: true }, { id: 'u2', name: 'Second Signer', role: 'staff', active: true }, { id: 'u3', name: 'Other Signer', role: 'staff', active: true }, { id: 'u4', name: 'Viewer', role: 'staff', active: true }, { id: 'u9', name: 'Max', role: 'super_admin', active: true }],
  module_permissions: [].concat(['accounting.clickbooks.access', 'wires.prepare', 'wires.signoff', 'wires.send', 'bills.manage', 'bills.view'].map(function (k) { return { user_id: 'u1', module_name: k, has_access: true }; }),
    ['accounting.clickbooks.access', 'wires.signoff'].map(function (k) { return { user_id: 'u2', module_name: k, has_access: true }; }),
    ['accounting.clickbooks.access', 'wires.signoff'].map(function (k) { return { user_id: 'u3', module_name: k, has_access: true }; }),
    ['accounting.clickbooks.access', 'wires.view'].map(function (k) { return { user_id: 'u4', module_name: k, has_access: true }; })),
  vendor_bills: [nb(1, 'Kronos Logistics LLC', 1000), nb(2, 'AMB Transport Inc', 2500), nb(3, 'Gamma Freight', 700), nb(4, 'Delta Freight', 600), nb(5, 'Epsilon Freight', 450), nb(6, 'Epsilon Freight', 450),
    nb(7, 'Zeta Freight', 300), nb(8, 'Eta Freight', 820), nb(9, 'Theta Freight', 910), nb(10, 'Iota Freight', 1234.56), nb(11, 'Kappa Freight', 555), nb(12, 'Lambda Freight', 640),
    nb(13, 'Omega Trucking', 400, { paid_via: 'RTM Capital' }), nb(14, 'Sigma Freight', 777), nb(15, 'Tau Freight', 888),
    nb(16, 'Nupak Corporation', 5000, { bill_date: '2026-09-09' }), nb(17, 'Nupak Corporation', 5000, { bill_date: '2026-09-30' }), nb(18, 'Nupak Corporation', 5000, { bill_date: '2026-06-30' }),
    nb(19, 'Nupak Corporation', 5000, { bill_date: '2026-10-15' }), nb(20, 'Rho Carriers', 640)],
  vendor_bill_lines: [], vendor_bill_payments: [], vendor_bill_events: [], hub_audit_log: [], expense_categories: [],
  wire_packages: [], wire_package_lines: [], wire_package_files: [], wire_package_overrides: [], wire_bill_reviews: [], expense_rules: [],
  paid_through_parties: [{ name: 'RTM Capital', kind: 'service_provider', active: true }], bank_transactions: [], bill_commission_rules: [], bill_price_rules: [],
});
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};');
var orig = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return mockPath; } if (/lib[\/]verified-caller(.js)?$/.test(req)) { return path.join(__dirname, 'helpers', 'stub-verified-caller.js'); } return orig.apply(this, arguments); };
global.__db = db;
var wires = require(path.join(root, 'src/app/api/accounting/wire-packages/route.js'));
var WA = require(path.join(root, 'src/lib/wire-auto-match.js'));
var VC = require(path.join(root, 'src/lib/wire-vendor-auto-close.js'));
var VM = require(path.join(root, 'src/lib/wire-vendor-match.js'));
var WL = require(path.join(root, 'src/lib/waiting-list.js'));
async function call(user, body) { var res = await wires.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user }, body)); }, headers: require('./helpers/test-sign-in').signedHeaders(user) }); return res.json(); }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra || '').substring(0, 700))); }
var pkg = function (i) { return db.t.wire_packages.filter(function (x) { return x.id === i; })[0]; };
var pays = function (n) { return db.t.vendor_bill_payments.filter(function (p) { return p.bill_id === id(n) && p.voided !== true; }); };
var sentRows = function (i) { return db.t.hub_audit_log.filter(function (h) { return h.action === 'wire_package_sent' && String(h.entity_id) === String(i); }); };
var seq = 0;
function bankLine(date, amt, name, extra) { seq++; var t = Object.assign({ id: 'b8100000-0000-0000-0000-' + String(seq).padStart(12, '0'), date: date, posted_date: date, amount_abs: amt, direction: 'out', pending: false, wave_business_id: US, review_status: null, name: name, merchant_name: null, third_party_payer: null }, extra || {}); db.t.bank_transactions.push(t); return t; }
// an APPROVED wire (both signatures) that nobody marked sent: first signer u1, second signer = who2 (default u2)
async function approved(n, vendor, amt, kind, who2) {
  var s = await call('u1', { action: 'save_draft', payee_kind: kind || 'vendor', payee_name: vendor, lines: [{ bill_id: id(n), amount: amt }] });
  if (!s.ok) { console.log('save_draft', JSON.stringify(s).substring(0, 300)); }
  var two = who2 || 'u2';
  await call('u1', { action: 'review_bill', id: s.id, bill_id: id(n) }); await call(two, { action: 'review_bill', id: s.id, bill_id: id(n) });
  var a1 = await call('u1', { action: 'signoff', id: s.id, note: 'checked every bill against the orders' });
  await require('./helpers/wire-signature-fixture').reviewForSignature(db, call, two, s.id); // v55.83-ACA — the second signer confirms the Warehouse Check first
  var a2 = await call(two, { action: 'signoff', id: s.id, note: 'second check — matches' });
  if (!a1.ok || !a2.ok) { console.log('signoff', JSON.stringify([a1, a2]).substring(0, 300)); }
  return s.id;
}
console.log('ACT — wire ↔ bank review (4 Dec): fixes from the independent review of auto-close, bank sync and the wire screen');
(async function () {
  var HS = require(path.join(root, 'src/lib/bank-sync-health.js'));
  var addBill = function (n, vendor, amt, date) { db.t.vendor_bills.push(nb(n, vendor, amt, { bill_date: date || '2026-11-01' })); };
  var auditOf = function (i, act) { return db.t.hub_audit_log.filter(function (h) { return h.action === act && String(h.entity_id) === String(i); }); };

  // ── 1. money cannot pay a bill that did not exist yet
  console.log(' 1 — a bank line dated before the wire’s newest bill');
  addBill(41, 'Pi Freight', 1000, '2026-11-01');
  var old1 = bankLine('2026-10-15', 1000, 'WIRE TRANSFER OUT PI FREIGHT REF 41');
  var W1 = await approved(41, 'Pi Freight', 1000);
  var r1 = await VC.autoCloseVendorWires(db, {});
  check('1a: the line that names the vendor but is dated before the bill is NOT taken by itself', pkg(W1).status === 'draft' && !r1.closed.some(function (x) { return x.id === W1; }), r1);
  check('1b: the wire simply waits — it is not put in front of a person as a problem', !r1.needs_person.some(function (x) { return x.id === W1; }), r1);
  var c1 = await call('u1', { action: 'bank_candidates', id: W1 });
  check('1c: the screen still lists the line, saying why it was not taken', c1.ok && c1.candidates.length === 1 && c1.candidates[0].id === old1.id && /before the newest bill/.test(c1.candidates[0].why_not_auto || ''), c1);
  var new1 = bankLine(dayAdd(TODAY, -1), 1000, 'WIRE TRANSFER OUT PI FREIGHT REF 41');
  var r1b = await VC.autoCloseVendorWires(db, {});
  check('1d: once the real line (after the bill) arrives, it closes by itself on that line', pkg(W1).status === 'attached' && pkg(W1).bank_transaction_id === new1.id && r1b.closed.some(function (x) { return x.id === W1; }), [pkg(W1), r1b]);

  // ── 2. a line already used by something else is never this wire
  console.log(' 2 — a line already used by a split / a transfer');
  addBill(42, 'Chi Freight', 700); addBill(43, 'Rho Logistics', 650);
  var sp = bankLine(dayAdd(TODAY, -2), 700, 'WIRE OUT CHI FREIGHT');
  db.t.bank_transaction_splits = [{ id: 'split-1', bank_transaction_id: sp.id, amount: 700 }];
  var tg = bankLine(dayAdd(TODAY, -2), 650, 'WIRE OUT RHO LOGISTICS', { transfer_group_id: 'tg-1' });
  var W2 = await approved(42, 'Chi Freight', 700); var W3 = await approved(43, 'Rho Logistics', 650);
  var r2 = await VC.autoCloseVendorWires(db, {});
  check('2a: a line a person already split is not taken', pkg(W2).status === 'draft' && !pkg(W2).bank_transaction_id, pkg(W2));
  check('2b: a line already part of a transfer is not taken', pkg(W3).status === 'draft' && !pkg(W3).bank_transaction_id, pkg(W3));
  var c2 = await call('u1', { action: 'bank_candidates', id: W2 });
  check('2c: …and neither is offered on the screen', c2.ok && c2.candidates.length === 0, c2);
  db.t.payment_matches = [{ id: 'pm-1', bank_transaction_id: 'x', voided: true }];
  check('2d: the used-elsewhere list is the clean-up’s full list (every table that points at a bank line)', /import \{ WORK_TABLES \} from '\.\/bank-link-cleanup'/.test(R('src/lib/wire-vendor-auto-close.js')) && /for \(var wt = 0; wt < WORK_TABLES\.length; wt\+\+\)/.test(R('src/lib/wire-vendor-auto-close.js')));

  // ── 3. one line that is another wire's to the cent
  console.log(' 3 — wires of $1,000 and $1,030 to one vendor, only the $1,030 line has arrived');
  addBill(44, 'Psi Freight', 1000); addBill(45, 'Psi Freight', 1030);
  var WA1 = await approved(44, 'Psi Freight', 1000); var WB1 = await approved(45, 'Psi Freight', 1030);
  var l1030 = bankLine(dayAdd(TODAY, -1), 1030, 'FEDWIRE DEBIT PSI FREIGHT');
  var r3 = await VC.autoCloseVendorWires(db, {});
  check('3a: the $1,030 line goes to the $1,030 wire (to the cent)', pkg(WB1).status === 'attached' && pkg(WB1).bank_transaction_id === l1030.id, [pkg(WB1), r3]);
  check('3b: the $1,000 wire does not take it as a “$30 extra charge” — it waits', pkg(WA1).status === 'draft' && !pkg(WA1).bank_transaction_id, pkg(WA1));

  // ── 4. two runs at once: the loser is put back, not left SENT with no line
  console.log(' 4 — the bank line could not be claimed after the Hub marked the wire sent');
  addBill(46, 'Upsilon Freight', 480);
  var W4 = await approved(46, 'Upsilon Freight', 480);
  var l4 = bankLine(dayAdd(TODAY, -1), 480, 'WIRE OUT UPSILON FREIGHT');
  var origFrom = db.from;
  db.from = function (n) {
    var q = origFrom.call(db, n);
    if (n === 'wire_packages') { var ou = q.update; q.update = function (obj) { if (obj && obj.bank_transaction_id) { var f = { eq: function () { return f; }, is: function () { return f; }, select: function () { return Promise.resolve({ data: [], error: null }); } }; return f; } return ou.call(q, obj); }; }
    return q;
  };
  var r4 = await VC.autoCloseVendorWires(db, {});
  db.from = origFrom;
  check('4a: the wire is approved and waiting again — not SENT with the wrong date and no line', pkg(W4).status === 'draft' && !pkg(W4).sent_date && !pkg(W4).bank_reference && !pkg(W4).bank_transaction_id, pkg(W4));
  check('4b: the history says the Hub took its own step back, with the reason', auditOf(W4, 'wire_package_send_undone').length === 1 && auditOf(W4, 'wire_package_send_undone')[0].details.bank_transaction_id === l4.id, auditOf(W4, 'wire_package_send_undone'));
  check('4c: no bill was recorded paid', pays(46).length === 0, pays(46));
  var r4b = await VC.autoCloseVendorWires(db, {});
  check('4d: the next round closes it normally', pkg(W4).status === 'attached' && pkg(W4).bank_transaction_id === l4.id && pays(46).length === 1, [pkg(W4), r4b]);

  // ── 5. the Wires screen and the full books
  console.log(' 5 — the Wires screen');
  var RT = R('src/app/api/accounting/wire-packages/route.js');
  check('5a: the Hub’s own matching runs on the FULL books (a line paying a payroll bill never looks free)', /var fullDbW = db;\s*\n\s*db = payrollFilteredDb\(db, payZD\);/.test(RT.replace(/\r/g, '')) && (RT.match(/autoCloseVendorWires\(fullDbW,/g) || []).length === 2 && /vendorWireCandidates\(fullDbW, P, \{ wide: true \}\)/.test(RT) && /sendVendorWireFromBank\(fullDbW, P, tA\.data, userId/.test(RT));
  check('5b: what goes back to the screen is cut to the wires this person can see; the full run is never sent', /auto_closed: \(autoV\.closed \|\| \[\]\)\.filter\(mineV\)/.test(RT) && /auto_needs_person: \(autoV\.needs_person \|\| \[\]\)\.filter\(mineV\)/.test(RT) && RT.indexOf('result: mv') < 0);
  var lst = await call('u1', { action: 'list' });
  check('5c: the list says when the Hub could not finish looking (it closed nothing) — false on a normal round', lst.ok && lst.auto_close_skipped === false, lst.auto_close_skipped);
  var PN = R('src/components/WirePackagesPanel.jsx');
  check('5d: the screen says it out loud (list and “Look in the bank now”)', PN.indexOf('if (j.auto_close_skipped) { toast.error(') > 0 && PN.indexOf("j.skipped ? 'The Hub could not finish looking through every approved wire this time") > 0);
  db.t.bank_connections = [{ id: 'k1', institution_name: 'Chase', status: 'active', wave_business_id: US, last_sync_status: 'ok', last_sync_error: 'The bank has not sent anything new to this link since Tue Dec 1 (70 hours).' }, { id: 'k2', institution_name: 'Wells', status: 'active', wave_business_id: US, last_sync_status: 'ok', last_sync_error: null }];
  addBill(47, 'Phi Freight', 333); var W5 = await approved(47, 'Phi Freight', 333);
  var c5 = await call('u1', { action: 'bank_candidates', id: W5 });
  check('5e: a waiting wire is told when KTC’s bank feed itself has gone quiet (only the quiet bank)', c5.ok && c5.bank_feed_quiet.length === 1 && c5.bank_feed_quiet[0].bank === 'Chase', c5.bank_feed_quiet);
  check('5f: the waiting box warns, and only promises “by itself” when a line could really be taken', PN.indexOf('quietW') > 0 && PN.indexOf('The Hub takes the nearest line that names the vendor by itself') > 0 && PN.indexOf('The Hub did not take') > 0);

  // ── 6. a quiet bank says WHY when the same login was linked again
  console.log(' 6 — the quiet-bank note');
  var fresh = { quiet: true, last_update: '2026-12-01T23:19:00Z', last_update_text: 'Tue Dec 1, 6:19 PM', hours_since: 70.4, note: 'plain' };
  var ex = HS.explainQuiet(fresh, [{ id: 'n', created_at: '2026-12-02T15:00:00Z' }, { id: 'o', created_at: '2026-11-01T00:00:00Z' }]);
  // CHANGED ON PURPOSE 5 Dec (Max: "one link per bank", plain words): the note used to tell him to "Ask the super admin to keep ONE
  // link". It now says what happened (the sign-in was linked again, so the bank stopped sending to the older link) and what to do:
  // nothing when the newer link holds the same accounts, "Reconnect this bank" when it does not. Same cause, same date, plainer words.
  check('6a: a link made after the bank went quiet is named as the likely cause, with what to do', ex.likely_cause === 'second_link_same_login' && ex.newer_link_at === '2026-12-02T15:00:00Z' && /linked again/.test(ex.note) && /stopped sending to this older link/.test(ex.note) && /Nothing to do: the newer link brings in these accounts/.test(ex.note) && !/super admin/.test(ex.note) && ex.replaced === true, ex);
  var exNo = HS.explainQuiet(fresh, [{ id: 'n', created_at: '2026-12-02T15:00:00Z', holds_same_accounts: false }]);
  check('6a2: (5 Dec) when the newer link does NOT hold these accounts the note says “Reconnect this bank” (and keeps the quiet words the wire screen warns on)', /Reconnect this bank/.test(exNo.note) && /has not sent anything new/.test(exNo.note) && exNo.replaced === false, exNo);
  check('6b: no newer link, a sign-in problem, or a bank that is not quiet → the note is left as it was', HS.explainQuiet(fresh, [{ created_at: '2026-11-01T00:00:00Z' }]) === fresh && HS.explainQuiet(Object.assign({}, fresh, { needs_login: true }), [{ created_at: '2026-12-02T15:00:00Z' }]).note === 'plain' && HS.explainQuiet(Object.assign({}, fresh, { quiet: false }), [{ created_at: '2026-12-02T15:00:00Z' }]).note === 'plain' && HS.explainQuiet(null, []) === null);
  var PT = R('src/app/api/plaid/transactions/route.js');
  check('6c: the sync looks for a newer link to the same bank (archived and manual links left out), fail-soft', /bankFresh = explainQuiet\(bankFresh, nr\.data \|\| \[\]\)/.test(PT) && /\.neq\('status', 'archived'\)\.neq\('status', 'manual'\)/.test(PT) && PT.indexOf('} catch (eNQ) {') > 0);

  // ── 7. one refused bank line no longer freezes a big pull
  console.log(' 7 — bank sync');
  check('7a: a refused pull is saved in blocks of 100; only a refused block goes line by line; no 600-line cut-off any more', PT.indexOf('if (rows.length > ONE_BY_ONE_MAX) { return') < 0 && /var blockN = Math\.max\(1, Math\.round\(ONE_BY_ONE_MAX \/ 6\)\);/.test(PT) && /for \(var bi = 0; bi < rows\.length; bi \+= blockN\)/.test(PT));
  check('7b: every note shows on the bank card (a settlement note no longer hides a refused line or a quiet bank)', PT.indexOf("[settlementIssue, refusedNote, freshNote].filter(function (x) { return !!x; }).join(' · ')") > 0);
  var added = PT.split('\n').concat(RT.split('\n'), R('src/lib/wire-vendor-auto-close.js').split('\n'), R('src/lib/bank-sync-health.js').split('\n')).filter(function (l) { return /ACT/.test(l) || /fullDbW|mineV|blockN|exactFor|before_bills|explainQuiet|WORK_TABLES|send_undone/.test(l); }).join('\n');
  check('7c: the added server code is var + concat (no let / const / arrow / template / ?.)', !/\blet\b|\bconst\b|=>|`|\?\./.test(added), added.match(/\blet\b|\bconst\b|=>|`|\?\./));

  // ── 8. version
  var WN = R('src/components/WhatsNewWidget.jsx'); var PG = R('src/app/page.jsx');
  // the letter is set at push time: find the What's New entry with this build's label; the badge must show that same version
  var mine = WN.replace(/\r/g, '').match(/version: '(v55\.83-[A-Z]+)',\s*date: '[^']*',\s*label: 'Wires and bank feed: safer automatic closing, clearer warnings'/);
  // A later build moves the badge on (4 Dec, ACW/ACX): the badge must show this build or one listed ABOVE it in What's New (newer), never an older one.
  var order = (WN.replace(/\r/g, '').match(/version: '(v55\.83-[A-Z]+)'/g) || []).map(function (v) { return v.slice(10, -1); });
  var badge = (PG.match(/>(v55\.83-[A-Z]+)<\/span>/) || [])[1];
  check('8a: What’s New carries this build and the badge shows it or a newer build', !!mine && !!badge && order.indexOf(badge) > -1 && order.indexOf(badge) <= order.indexOf(mine[1]), mine && (mine[1] + ' / badge ' + badge));

  console.log('ACT wire ↔ bank review: ' + pass + ' passed, ' + failN + ' failed');
  try { fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};'); } catch (eR) { /* keep */ }
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });
