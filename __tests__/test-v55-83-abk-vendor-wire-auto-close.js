// ═══════════════════════════════════════════════════════════════════════════
// v55.83-ABK — Max, 3 Dec 2026:
//  "for the wire paying vendor directly -- no need to enter the copy of the wire. you could verify it directly from the ktc
//   feeds...you will match the wire amount and the vendor and automatically close and mark as sent. If you are unable to find it
//   you will keep it open and give the option for user to manually enter the proof.. Otherwise it is fully automated."
//  "the wires thru RTM has changed as we have created a new workflow thru RTM Wires. Also the 2nd signer can also send the wire
//   click on that button. So we can remove the RTM wire from that selection i think ....otherwise build it"
//  "2nd signer or anyone else after the seond signature has come it"
// REAL route + libs on the in-memory DB (the same harness as the SB matcher test).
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
    ['accounting.clickbooks.access', 'wires.signoff', 'bills.view', 'bills.weight_check.view'].map(function (k) { return { user_id: 'u2', module_name: k, has_access: true }; }),
    ['accounting.clickbooks.access', 'wires.signoff', 'bills.view', 'bills.weight_check.view'].map(function (k) { return { user_id: 'u3', module_name: k, has_access: true }; }),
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
// v55.83-ACA (101bf4f1, "verify second wire signatures"): the second signer confirms each goods bill in Warehouse Check.
// Setup as in test-wire-warehouse-second-signature.js: every vendor in the Warehouse Check scope, a passing comparison per bill.
var WCV = require(path.join(root, 'src/lib/weight-check.js'));
var wcVendors = db.t.vendor_bills.map(function (b) { return b.vendor_name; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
db.t.wc_vendor_scope = [{ version: 1, vendor_keys: wcVendors.map(WCV.vendorKey), vendor_names: wcVendors }];
db.t.wc_decisions = [];
db.hooks = Object.assign(db.hooks || {}, { wc_decisions: { insert: function (row) { if (db.t.wc_decisions.some(function (x) { return x.id === row.id; })) { return { code: '23505' }; } row.at = new Date().toISOString(); } } });
var WCS = require(path.join(root, 'src/lib/weight-check-server.js'));
WCS.assemble = async function (_db, ids) { return { items: ids.map(function (b) { return { bill_ids: [b], bill_lines: [{ bill_id: b }], item_key: 'wh-' + b, kind: 'product', comparison_fp: 'fp-1', outcome: 'equal', last_verified_at: '2026-11-28T11:00:00.000Z', state: 'unreviewed' }; }) }; };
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
async function warehouseConfirm(user, wid) { // ACA: the second signer's Warehouse Check confirmation of every bill on the wire
  var st = await call(user, { action: 'warehouse_review_status', id: wid });
  for (var b of (st.bills || [])) { await call(user, { action: 'confirm_warehouse_bill', id: wid, bill_id: b.bill_id, comparisons: b.service ? [] : ['wh-' + b.bill_id + ':fp-1'] }); }
}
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
  await warehouseConfirm(two, s.id);
  var a2 = await call(two, { action: 'signoff', id: s.id, note: 'second check — matches' });
  if (!a1.ok || !a2.ok) { console.log('signoff', JSON.stringify([a1, a2]).substring(0, 300)); }
  return s.id;
}
console.log('ABK — a wire straight to a vendor is closed from KTC’s bank feed: amount + vendor, no copy of the wire');
(async function () {
  // ── 0. does a bank line NAME the vendor?
  check('0a: the vendor’s name inside a real wire description counts', VM.bankLineNamesVendor('Kronos Logistics LLC', 'ONLINE DOMESTIC WIRE TRANSFER VIA: WELLS FARGO NA A/C: KRONOS LOGISTICS LLC HOUSTON TX REF: 1002-55'));
  check('0b: company endings and punctuation do not matter (Inc / LLC / commas / &)', VM.bankLineNamesVendor('AMB Transport, Inc.', 'FEDWIRE DEBIT AMB TRANSPORT') && VM.bankLineNamesVendor('Smith & Sons Trucking', 'WIRE OUT SMITH AND SONS TRUCKING CO'));
  check('0c: a name the bank writes with spaces still counts (A M B TRANSPORT)', VM.bankLineNamesVendor('AMB Transport Inc', 'WT FED A M B TRANSPORT'));
  check('0d: a line that does not show the vendor does NOT count', !VM.bankLineNamesVendor('Kronos Logistics LLC', 'FEDWIRE OUT 20261203 REF 998877') && !VM.bankLineNamesVendor('Kronos Logistics LLC', 'KRONOS FOODS MARKET'));
  check('0e: a name too short to tell apart is never enough, and one matching word out of two is not the vendor', !VM.bankLineNamesVendor('AMB', 'WIRE OUT AMB') && !VM.bankLineNamesVendor('Gamma Freight', 'WIRE OUT GAMMA RAY LABS') && !VM.bankLineNamesVendor('Delta Freight', 'DELTA AIR LINES'));
  check('0f: empty names / empty lines never match', !VM.bankLineNamesVendor('', 'WIRE OUT') && !VM.bankLineNamesVendor('Kronos Logistics', '') && !VM.bankLineNamesAny([], 'WIRE OUT KRONOS LOGISTICS'));

  // ── 1. approved, nothing in the bank yet → it stays open and waits; nothing to fill in
  var W1 = await approved(1, 'Kronos Logistics LLC', 1000);
  var g1 = await call('u1', { action: 'get', id: W1 });
  check('1a: after both signatures a vendor wire is “ready” and marked as one the bank feed closes', g1.ok && g1.package.status === 'ready_to_send' && g1.package.bank_auto === true && g1.package.sent === null, g1.package);
  var r1 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('1b: no bank line yet → nothing is closed, the wire stays open (waiting)', r1.closed.length === 0 && r1.waiting === 1 && pkg(W1).status === 'draft', r1);
  var c1 = await call('u1', { action: 'bank_candidates', id: W1 });
  check('1c: the screen is told it waits for the bank, with no lines to show', c1.ok && c1.waiting_for_bank === true && c1.candidates.length === 0 && !!c1.searched_from, c1);

  // ── 2. the bank shows it: same amount + the vendor → sent, paid, closed. Nobody typed anything.
  var l2 = bankLine(TODAY, 1000, 'ONLINE DOMESTIC WIRE TRANSFER A/C: KRONOS LOGISTICS LLC HOUSTON TX');
  bankLine(TODAY, 1000, 'DEPOSIT KRONOS LOGISTICS LLC', { direction: 'in' });           // money IN — never a wire
  bankLine(TODAY, 1000, 'WIRE OUT KRONOS LOGISTICS LLC PENDING', { pending: true });  // still pending — not yet
  var r2 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('2a: found by itself → the wire is closed', r2.closed.length === 1 && r2.closed[0].id === W1 && r2.closed[0].bills_paid === 1, r2);
  check('2b: marked SENT on the bank line’s date, its bank line attached, matched by the Hub', pkg(W1).status === 'attached' && pkg(W1).sent_date === TODAY && pkg(W1).bank_transaction_id === l2.id && pkg(W1).matched_auto === true && Number(pkg(W1).approved_total) === 1000, pkg(W1));
  check('2c: the bill is recorded PAID on that bank line', pays(1).length === 1 && Number(pays(1)[0].amount) === 1000 && pays(1)[0].bank_transaction_id === l2.id, pays(1));
  check('2d: no copy of the wire was needed (no file), the reference says it came from the bank feed', db.t.wire_package_files.filter(function (f) { return f.package_id === W1; }).length === 0 && String(pkg(W1).bank_reference).indexOf('bank feed') === 0, pkg(W1).bank_reference);
  check('2e: the history row says the Hub did it from the bank feed (no person acted); “sent by” holds the second signer', sentRows(W1).length === 1 && sentRows(W1)[0].actor_id == null && sentRows(W1)[0].details.from_bank_feed === true && sentRows(W1)[0].details.matched === 'automatically by the Hub' && sentRows(W1)[0].details.vendor_named === true && pkg(W1).sent_by === 'u2', sentRows(W1)[0]);
  var g2 = await call('u1', { action: 'get', id: W1 });
  check('2f: the opened wire reads complete, sent “by the Hub (found in the bank feed)”', g2.ok && g2.package.status === 'complete' && g2.package.sent.from_bank === true && g2.package.sent.auto === true && /the Hub/.test(g2.package.sent.by), g2.package.sent);
  var r2b = await VC.autoCloseVendorWires(db, { actorId: null });
  check('2g: running it again changes nothing (one payment, one history row)', r2b.closed.length === 0 && pays(1).length === 1 && sentRows(W1).length === 1, r2b);

  // ── 3. the amount fits but the bank line does not show the vendor → kept open; one click by a person
  var W3 = await approved(3, 'Gamma Freight', 700);
  var l3 = bankLine(TODAY, 700, 'FEDWIRE OUT 20261203 REF 445566');
  var r3 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('3a: not closed by itself — the reason is said', r3.closed.length === 0 && pkg(W3).status === 'draft' && r3.needs_person.some(function (x) { return x.id === W3 && /does not show the vendor/.test(x.why); }), r3);
  var c3 = await call('u1', { action: 'bank_candidates', id: W3 });
  check('3b: the line is offered with “vendor name not shown”', c3.ok && c3.candidates.length === 1 && c3.candidates[0].id === l3.id && c3.candidates[0].names_vendor === false && c3.candidates[0].exact === true, c3);
  var m3 = await call('u1', { action: 'match_now', id: W3 });
  check('3c: “Look in the bank now” does not take it either, and says why', m3.ok && m3.matched === false && m3.from_bank === true && /does not show the vendor/.test(m3.why || ''), m3);
  var a3 = await call('u1', { action: 'attach', id: W3, bank_transaction_id: l3.id, names_vendor: false });
  check('3d: a person presses “This is it” → sent + paid in one step, on record as confirmed by that person', a3.ok && a3.from_bank === true && a3.bills_paid === 1 && pkg(W3).status === 'attached' && pkg(W3).sent_by === 'u1' && pkg(W3).matched_auto !== true && pays(3).length === 1 && sentRows(W3)[0].actor_id === 'u1' && sentRows(W3)[0].details.matched === 'confirmed by a person' && sentRows(W3)[0].details.vendor_named === false, [a3, sentRows(W3)[0]]);
  var g3 = await call('u1', { action: 'get', id: W3 });
  check('3e: …and it reads as confirmed by a person, not by the Hub', g3.package.status === 'complete' && g3.package.sent.from_bank === true && g3.package.sent.auto === false && g3.package.sent.by === 'Preparer', g3.package.sent);

  // ── 4. two approved wires to the SAME vendor for the SAME amount, one bank line → one wire gets it, the other waits (ABL)
  var W5 = await approved(5, 'Epsilon Freight', 450); var W6 = await approved(6, 'Epsilon Freight', 450);
  var l5 = bankLine(TODAY, 450, 'WIRE OUT EPSILON FREIGHT');
  var r5 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('4a: the line goes to ONE wire (same bills date → the earlier wire); the other stays open and waits — it is not a problem for a person', r5.closed.length === 1 && r5.closed[0].id === W5 && pkg(W5).bank_transaction_id === l5.id && pkg(W6).status === 'draft' && !r5.needs_person.some(function (x) { return x.id === W6; }) && r5.waiting >= 1, r5);
  var a5 = await call('u1', { action: 'attach', id: W6, bank_transaction_id: l5.id, names_vendor: true });
  check('4b: the used line cannot be taken again for the other wire', a5.ok === false && pkg(W6).status === 'draft' && pays(6).length === 0 && pays(5).length === 1, a5);
  var l5b = bankLine(TODAY, 450, 'WIRE OUT EPSILON FREIGHT 2');
  var r5b = await VC.autoCloseVendorWires(db, { actorId: null });
  check('4c: the next line closes the waiting wire by itself', r5b.closed.length === 1 && r5b.closed[0].id === W6 && pkg(W6).bank_transaction_id === l5b.id && pays(6).length === 1, r5b);

  // ── 5. the extra-charge rule is unchanged: up to $100 over closes by itself; more than that is not this wire
  var W4 = await approved(4, 'Delta Freight', 600);
  bankLine(TODAY, 760, 'WIRE OUT DELTA FREIGHT');           // $160 over — not within the rule
  var r4 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('5a: a line $160 over the wire is not taken', r4.closed.length === 0 && pkg(W4).status === 'draft', r4);
  var l4 = bankLine(TODAY, 630, 'WIRE OUT DELTA FREIGHT INTL');
  var r4b = await VC.autoCloseVendorWires(db, { actorId: null });
  check('5b: a line $30 over that names the vendor closes it; the $30 is kept as the extra charge', r4b.closed.length === 1 && pkg(W4).status === 'attached' && pkg(W4).bank_transaction_id === l4.id && Number(pkg(W4).bank_fee) === 30 && Number(pkg(W4).approved_total) === 600, pkg(W4));

  // ── 6. a line a person already verified, and a line dated before the approval → never taken by itself
  var W7 = await approved(7, 'Zeta Freight', 300);
  var l7 = bankLine(TODAY, 300, 'WIRE OUT ZETA FREIGHT', { category_verified: true });
  var r7 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('6a: a bank line whose category a person verified is left for a person', r7.closed.length === 0 && pkg(W7).status === 'draft' && r7.needs_person.some(function (x) { return x.id === W7 && /already verified/.test(x.why); }), r7);
  var a7 = await call('u1', { action: 'attach', id: W7, bank_transaction_id: l7.id, names_vendor: true });
  check('6b: …who confirms it with one click', a7.ok && pkg(W7).status === 'attached', a7);
  var W8 = await approved(8, 'Eta Freight', 820);
  var l8 = bankLine(dayAdd(TODAY, -3), 820, 'WIRE OUT ETA FREIGHT');
  var r8 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('6c: (ABL) money that left 3 days BEFORE the second signature IS taken — the wire is dated the day the money left', r8.closed.length === 1 && r8.closed[0].id === W8 && pkg(W8).status === 'attached' && pkg(W8).bank_transaction_id === l8.id && pkg(W8).sent_date === dayAdd(TODAY, -3) && pays(8).length === 1, r8);
  var h8 = sentRows(W8)[0];
  check('6d: the history says the Hub took the nearest bank line, and how far from the wire’s date', !!h8 && h8.details && h8.details.matched === 'automatically by the Hub' && /nearest bank line to the wire date .* \(3 days apart\)/.test(String(h8.details.note || '')), h8);

  // ── 7. only an APPROVED wire straight to a vendor is touched
  var s9 = await call('u1', { action: 'save_draft', payee_kind: 'vendor', payee_name: 'Theta Freight', lines: [{ bill_id: id(9), amount: 910 }] });
  await call('u1', { action: 'review_bill', id: s9.id, bill_id: id(9) }); await call('u1', { action: 'signoff', id: s9.id, note: 'first signature only' });
  bankLine(TODAY, 910, 'WIRE OUT THETA FREIGHT');
  var r9 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('7a: one signature is not approval — a matching bank line changes nothing', r9.closed.length === 0 && pkg(s9.id).status === 'draft' && pays(9).length === 0, r9);
  var a9 = await call('u1', { action: 'attach', id: s9.id, bank_transaction_id: db.t.bank_transactions[db.t.bank_transactions.length - 1].id });
  check('7b: …and a person cannot confirm a line on it either', a9.ok === false && pays(9).length === 0, a9);
  var WR = await approved(13, 'RTM Capital', 400, 'service_provider');
  bankLine(TODAY, 400, 'WIRE OUT RTM CAPITAL');
  var rR = await VC.autoCloseVendorWires(db, { actorId: null });
  var gR = await call('u1', { action: 'get', id: WR });
  check('7c: a wire to RTM Capital that already exists is untouched — it still waits to be marked sent with the confirmation', rR.closed.length === 0 && pkg(WR).status === 'draft' && gR.package.bank_auto === false && gR.package.status === 'ready_to_send', [rR, gR.package.status]);
  check('7d: helpers: only kind “vendor” with no transfer behind it counts', VC.isVendorBankWire({ payee_kind: 'vendor' }) && !VC.isVendorBankWire({ payee_kind: 'vendor', funding_txn_id: 'x' }) && !VC.isVendorBankWire({ payee_kind: 'affiliate' }) && !VC.isVendorBankWire({ payee_kind: 'service_provider' }));

  // ── 8. not found → the proof can still be entered by hand, exactly as before
  var W10 = await approved(10, 'Iota Freight', 1234.56);
  var m10 = await call('u1', { action: 'mark_sent', id: W10, sent_date: TODAY, bank_reference: 'FED-10', proof_path: 'pv/wire-' + W10 + '-conf.pdf', proof_name: 'conf.pdf' });
  check('8a: “Enter the proof by hand” (date + reference + confirmation) still marks it sent', m10.ok && pkg(W10).status === 'sent' && pkg(W10).bank_reference === 'FED-10' && pkg(W10).sent_by === 'u1' && db.t.wire_package_files.filter(function (f) { return f.package_id === W10 && f.kind === 'bank_confirmation'; }).length === 1, m10);
  var g10 = await call('u1', { action: 'get', id: W10 });
  check('8b: …and it is NOT shown as proven by the bank feed', g10.package.sent.from_bank === false && g10.package.sent.auto === false && g10.package.sent.by === 'Preparer', g10.package.sent);
  var W11 = await approved(11, 'Kappa Freight', 555);
  var bad10 = await call('u1', { action: 'mark_sent', id: W11, sent_date: TODAY, bank_reference: 'FED-11' });
  check('8c: by hand still requires the bank confirmation', bad10.ok === false && /confirmation/i.test(bad10.error || ''), bad10);
  bankLine(TODAY, 1234.56, 'FEDWIRE OUT IOTA');
  var mm = await WA.autoMatchSentWires(db, { actorId: null });
  check('8d: a wire marked sent by hand is matched to its bank line by the existing matcher, unchanged', mm.matched.some(function (x) { return x.id === W10; }) && pkg(W10).status === 'attached', mm);

  // ── 9. a wire already marked SENT could also be this line → the Hub does not choose between them
  var W14 = await approved(14, 'Sigma Freight', 777);
  await call('u1', { action: 'mark_sent', id: W14, sent_date: TODAY, bank_reference: 'FED-14', proof_path: 'pv/wire-' + W14 + '-conf.pdf', proof_name: 'conf.pdf' });
  var W15 = await approved(15, 'Tau Freight', 888);
  db.t.wire_packages.filter(function (x) { return x.id === W14; })[0].approved_total = 888; // a sent wire of the same amount, still waiting for its line
  var l15 = bankLine(TODAY, 888, 'WIRE OUT TAU FREIGHT');
  var r15 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('9a: an approved vendor wire and a sent wire of the same amount, one line → a person decides', r15.closed.length === 0 && pkg(W15).status === 'draft' && r15.needs_person.some(function (x) { return x.id === W15 && /already marked sent/.test(x.why); }), r15);
  db.t.wire_packages.filter(function (x) { return x.id === W14; })[0].approved_total = 777;

  // ── 10. after the SECOND signature, the 2nd signer or anyone else with Wires access may do the send step (Max, 3 Dec)
  var gU2 = await call('u2', { action: 'get', id: W15 }); var gU3 = await call('u3', { action: 'get', id: W15 }); var gOne = await call('u3', { action: 'get', id: s9.id });
  check('10a: both signatures in → the second signer AND another person without “Wires: Send” may send; with ONE signature that person may not', gU2.ok && gU2.package.can_send === true && gU3.ok && gU3.package.can_send === true && gOne.ok && gOne.package.can_send === false, [gU2.package && gU2.package.can_send, gU3.package && gU3.package.can_send, gOne.package && gOne.package.can_send]);
  var one9 = await call('u3', { action: 'mark_sent', id: s9.id, sent_date: TODAY, bank_reference: 'FED-9', proof_path: 'pv/wire-' + s9.id + '-conf.pdf', proof_name: 'conf.pdf' });
  check('10b: before the second signature, someone without “Wires: Send” is refused (says both signatures are needed) — nothing written', one9.ok === false && /both signatures/.test(one9.error || '') && pkg(s9.id).status === 'draft', one9);
  var one9b = await call('u1', { action: 'mark_sent', id: s9.id, sent_date: TODAY, bank_reference: 'FED-9', proof_path: 'pv/wire-' + s9.id + '-conf.pdf', proof_name: 'conf.pdf' });
  check('10c: …and even WITH “Wires: Send” a wire with one signature cannot be sent (unchanged)', one9b.ok === false && pkg(s9.id).status === 'draft', one9b);
  var gView = await call('u4', { action: 'get', id: W15 }); var aView = await call('u4', { action: 'attach', id: W15, bank_transaction_id: l15.id, names_vendor: true });
  check('10c2: someone with only “Wires: View” still only views — even after both signatures', gView.ok && gView.package.can_send === false && aView.ok === false && pkg(W15).status === 'draft', [gView.package && gView.package.can_send, aView]);
  var a15 = await call('u3', { action: 'attach', id: W15, bank_transaction_id: l15.id, names_vendor: true });
  check('10d: a person who signed nothing and has no “Wires: Send” confirms the bank line of an approved wire → sent + paid, on record under their name', a15.ok && pkg(W15).status === 'attached' && pkg(W15).sent_by === 'u3' && pays(15).length === 1 && sentRows(W15)[0].actor_id === 'u3', a15);
  var W12 = await approved(12, 'Lambda Freight', 640, 'vendor', 'u3');
  var m12 = await call('u2', { action: 'mark_sent', id: W12, sent_date: TODAY, bank_reference: 'FED-12', proof_path: 'pv/wire-' + W12 + '-conf.pdf', proof_name: 'conf.pdf' });
  check('10e: …and may enter the proof by hand on an approved wire', m12.ok && pkg(W12).status === 'sent' && pkg(W12).sent_by === 'u2', m12);
  var noW = await call('u7', { action: 'get', id: W12 });
  check('10f: someone with no Wires access at all still sees and does nothing', noW.ok === false, noW);

  // ── 11. the lists
  var L = await call('u1', { action: 'list' });
  var rowK = (L.packages || []).filter(function (p) { return p.id === W11; })[0];
  check('11a: the wires list marks an approved vendor wire as one the bank closes, with its approval time', L.ok && rowK && rowK.bank_auto === true && !!rowK.approved_at && Array.isArray(L.auto_closed) && Array.isArray(L.auto_needs_person), rowK);
  var wf = WL.waitingFor({ userId: 'u1', perms: { send: true }, bills: [], wires: L.packages, funding: [], today: dayAdd(TODAY, 8) });
  var secS = ((wf && wf.sections) || wf || []).filter(function (s) { return s.key === 'wire_send'; })[0];
  var itK = secS && (secS.items || []).filter(function (x) { return x.id === W11; })[0];
  check('11b: “Waiting for me” says it waits for the bank, and marks it stuck a week after the approval', !!itK && /waiting for the bank/.test(itK.detail) && itK.stuck === true, secS || wf);

  // ── 12. the screen and the wiring (source)
  var panel = R('src/components/WirePackagesPanel.jsx'); var route = R('src/app/api/accounting/wire-packages/route.js');
  check('12a: the bank sync and the statement import both run the auto-close after the sent-wire matcher', /autoCloseVendorWires\(supabase, \{ actorId: null/.test(R('src/app/api/plaid/transactions/route.js')) && /autoCloseVendorWires\(d, \{ actorId: null/.test(R('src/app/api/accounting/statement-import/route.js')));
  check('12b: the screen imports nothing new it does not define (static-test trap) and shows the three new pieces', /Approved — waiting for the bank/.test(panel) && /Enter the proof by hand/.test(panel) && /🔗 This is it/.test(panel) && /var manualProof = a24\[0\]/.test(panel) && /var canSend = perms\.send \|\| P\.can_send === true/.test(panel));
  check('12c: RTM Capital is no longer offered for a new wire or a past wire; NextTrade and “A vendor directly” stay', /function movedToRtmWires\(x\) \{ return !!x && x\.kind !== 'affiliate'; \}/.test(panel) && (panel.match(/movedToRtmWires\(/g) || []).length >= 3 && /\.filter\(movedToRtmWires\)/.test(panel) && /Open RTM Wires →/.test(panel) && /🧾 A vendor directly/.test(panel));
  check('12d: a wire to RTM that already exists can still be opened and changed (its button stays while it is being changed)', /!movedToRtmWires\(p\) \|\| \(ed\.kind === 'service_provider' && ed\.payee === p\.name\)/.test(panel));
  check('12e: the send step asks canSendWire (Wires: Send, or — once both signatures are in — Prepare / Sign Off) in mark sent / attach / sent date / reading', (route.match(/await canSendWire\(db, userId, req, pkg\)/g) || []).length === 5 && /if \(!\(pkg && pkg\.signoff1_by && pkg\.signoff2_by && userId\)\) \{ return false; \}/.test(route) && /perm\(db, userId, \['wires\.prepare', 'wires\.signoff'\], req\)/.test(route));
  var wfSigner = WL.waitingFor({ userId: 'u3', perms: { signoff: true }, bills: [], wires: L.packages, funding: [], today: TODAY });
  check('12h: “Waiting for me” shows approved wires to someone who only signs (they may send now); the proof list stays with “Wires: Send”', ((wfSigner && wfSigner.sections) || wfSigner || []).some(function (s) { return s.key === 'wire_send'; }) && !((wfSigner && wfSigner.sections) || wfSigner || []).some(function (s) { return s.key === 'wire_proof'; }), wfSigner);
  var WF = require(path.join(root, 'src/lib/work-feed.js'));
  check('12i: the work feed has its own words for a vendor wire that waits for the bank (no “attach the confirmation”)', /Nothing to enter/.test(WF.todoFor('wire_wait_bank')) && WF.stepsFor('wire_wait_bank').length === 3 && !/attach the bank confirmation/.test(WF.stepsFor('wire_wait_bank').join(' ')) && /Mark as sent/.test(WF.todoFor('wire_send')));
  ['src/lib/wire-vendor-auto-close.js', 'src/lib/wire-vendor-match.js', 'src/lib/wire-package-load.js'].forEach(function (f) {
    var src = R(f).replace(/\/\/[^\n]*/g, '');
    check('12f: ' + f + ' keeps the API code style (var + string joins only)', !/\b(let|const)\s/.test(src) && !/=>/.test(src) && src.indexOf('`') < 0 && !/\?\./.test(src), f);
  });
  check('12g: the package loader lives in ONE place (the route imports it, defines none)', /import \{ loadPackage \} from '..\/..\/..\/..\/lib\/wire-package-load'/.test(route) && !/async function loadPackage/.test(route) && /export async function loadPackage/.test(R('src/lib/wire-package-load.js')));

  // ── 13. v55.83-ABL (Max, 3 Dec): "always look to find the closest match from date of wire but can go as far back as 4 months".
  //        Wires written up weeks after the bank sent them; several to one vendor for one amount.
  check('13a: four calendar months back', VC.LOOK_BACK_MONTHS === 4 && VC.monthsBack('2026-11-30', 4) === '2026-07-30' && VC.monthsBack('2026-07-31', 1) === '2026-06-30' && VC.monthsBack('2026-02-15', 4) === '2025-10-15', [VC.monthsBack('2026-11-30', 4), VC.monthsBack('2026-07-31', 1), VC.monthsBack('2026-02-15', 4)]);
  var NU = 'ONLINE INTERNATIONAL WIRE TRANSFER VIA: BANK OF AMERICA, N.A./0959 A/C: TORONTO-DOMINION BANK TORONTO BEN: NUPAK CORPORATION CAMBRIDGE REF: INVOICE PAYMENT';
  var n13 = bankLine(dayAdd(TODAY, -13), 5000, NU); var n27 = bankLine(dayAdd(TODAY, -27), 5000, NU); var n110 = bankLine(dayAdd(TODAY, -110), 5000, NU);
  var n130 = bankLine(dayAdd(TODAY, -130), 5000, NU);                                    // more than four months before today
  var WX = await approved(16, 'Nupak Corporation', 5000);                               // bills up to 9 Sep  (written first)
  var WY = await approved(17, 'Nupak Corporation', 5000);                               // bills up to 30 Sep
  var WZ = await approved(18, 'Nupak Corporation', 5000);                               // gets a typed wire date
  var cY = await call('u1', { action: 'bank_candidates', id: WY });
  check('13b: the screen lists the lines of the last four months, nearest the wire’s date first, with the days apart', cY.ok && cY.candidates.map(function (x) { return x.id; }).join() === [n13.id, n27.id, n110.id].join() && cY.candidates.map(function (x) { return x.days_off; }).join() === '13,27,110' && cY.searched_from === VC.monthsBack(TODAY, 4) && cY.has_wire_date === false
    // v55.83-ACT (review 4 Dec, written here on purpose): the 110-days-back line is dated BEFORE this wire's newest bill (30 Sep) — money cannot
    // have paid a bill that did not exist yet, so it is still listed but never taken by itself (it was: "every line may be taken by itself").
    && !cY.candidates[0].why_not_auto && !cY.candidates[1].why_not_auto && /before the newest bill/.test(cY.candidates[2].why_not_auto || ''), cY);
  var swd = await call('u1', { action: 'set_wire_date', id: WZ, wire_date: dayAdd(TODAY, -110), reason: 'the day the bank sent it' });
  var cZ = await call('u1', { action: 'bank_candidates', id: WZ });
  check('13c: a typed wire date moves the search: four months before THAT date, nearest it first', swd.ok && cZ.ok && cZ.has_wire_date === true && cZ.wire_day === dayAdd(TODAY, -110) && cZ.candidates[0].id === n110.id && cZ.candidates[0].days_off === 0 && cZ.candidates.some(function (x) { return x.id === n130.id; }) && cZ.searched_from === VC.monthsBack(dayAdd(TODAY, -110), 4), cZ);
  var r13 = await VC.autoCloseVendorWires(db, { actorId: null });
  check('13d: all three are closed by the Hub, each on its OWN line', r13.closed.length === 3 && [WX, WY, WZ].every(function (w) { return pkg(w).status === 'attached'; }) && [n13.id, n27.id, n110.id].sort().join() === [pkg(WX).bank_transaction_id, pkg(WY).bank_transaction_id, pkg(WZ).bank_transaction_id].sort().join(), r13);
  check('13e: the wire with the typed wire date took the line of that day', pkg(WZ).bank_transaction_id === n110.id && pkg(WZ).sent_date === dayAdd(TODAY, -110), pkg(WZ));
  check('13f: of the other two, the wire with the OLDER bills took the OLDER bank line (not simply the first wire the nearest line)', pkg(WX).bank_transaction_id === n27.id && pkg(WY).bank_transaction_id === n13.id && pkg(WX).sent_date === dayAdd(TODAY, -27) && pkg(WY).sent_date === dayAdd(TODAY, -13), [pkg(WX).bank_transaction_id, pkg(WY).bank_transaction_id]);
  check('13g: every bill is recorded paid once, on its wire’s own bank line', [16, 17, 18].every(function (n) { return pays(n).length === 1; }) && pays(16)[0].bank_transaction_id === n27.id && pays(17)[0].bank_transaction_id === n13.id && pays(18)[0].bank_transaction_id === n110.id, [pays(16), pays(17), pays(18)]);
  var WQ = await approved(19, 'Nupak Corporation', 5000);
  var rQ = await VC.autoCloseVendorWires(db, { actorId: null });
  var cQ = await call('u1', { action: 'bank_candidates', id: WQ });
  check('13h: a fourth wire finds only a line older than four months → not taken, it waits for the bank', rQ.closed.length === 0 && pkg(WQ).status === 'draft' && cQ.ok && cQ.candidates.length === 0 && cQ.waiting_for_bank === true && db.t.wire_packages.filter(function (x) { return x.bank_transaction_id === n130.id; }).length === 0, [rQ, cQ]);
  var rhoFar = bankLine(dayAdd(TODAY, -40), 640, 'WIRE OUT RHO CARRIERS'); var rhoNear = bankLine(dayAdd(TODAY, -5), 640, 'WIRE OUT RHO CARRIERS');
  var WRho = await approved(20, 'Rho Carriers', 640);
  var rRho = await VC.autoCloseVendorWires(db, { actorId: null });
  check('13i: one wire, two fitting lines → the NEAREST one is taken; the other is left free', rRho.closed.length === 1 && rRho.closed[0].id === WRho && pkg(WRho).bank_transaction_id === rhoNear.id && db.t.wire_packages.filter(function (x) { return x.bank_transaction_id === rhoFar.id; }).length === 0, rRho);
  var libV = R('src/lib/wire-vendor-auto-close.js');
  check('13j: when an approved wire cannot be read, nothing is closed that round (two wires never race for one line)', /if \(P\.error\) \{ out\.partial = true; continue; \}/.test(libV) && /if \(c\.error\) \{ out\.partial = true; continue; \}/.test(libV) && /if \(out\.partial\) \{ return out; \}/.test(libV) && libV.indexOf('if (out.partial) { return out; }') < libV.indexOf('var closeStart = Date.now();'), 'partial guard');
  check('13k: the old one-week / “before the second signature” refusals are gone from the engine', !/LOOK_BACK_DAYS/.test(libV) && !/return 'the bank line is dated before the second signature'/.test(libV) && !/x\.contested/.test(libV), 'engine');

  console.log('\nABK vendor-wire auto-close: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack || e); process.exit(1); });
