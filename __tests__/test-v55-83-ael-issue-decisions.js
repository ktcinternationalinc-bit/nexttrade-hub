// ═══════════════════════════════════════════════════════════════════════════
// v55.83-AEL — Max, 7 Dec 2026: "right below the issue that's there, you should have a validation, validated or disputed. And with
// the validation, you need to put exactly why ... when they're both validated, you don't need to enter that second [how box], but how
// was it looked at? That should go on the audit trail ... these items that you validate ... those are what happens with the warehouse
// check. It tells you exactly what the first signer did."
// The REAL bills route on an in-memory DB (no network, no SQL): one decision per issue; the server still refuses an unanswered
// issue, a short note, a disputed issue; a clean bill still needs the HOW note; the answers become the how-verified record and one
// audit line per issue; Disputed uses the existing dispute flow; the draft stamps who / when; the Warehouse check summary and the
// wire's "Settled at validation" read them back. Synthetic data only.
// Run: node __tests__/test-v55-83-ael-issue-decisions.js
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
delete process.env.ANTHROPIC_API_KEY;
global.fetch = function () { throw new Error('Network forbidden in this test'); };
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var db;
var origLoad = Module._load;
Module._load = function (name) {
  if (name === '@supabase/supabase-js') { return { createClient: function () { return db; } }; }
  if (/lib[\\/]verified-caller(\.js)?$/.test(name)) { return require('./helpers/stub-verified-caller'); }
  return origLoad.apply(this, arguments);
};
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var N = require(path.join(root, 'src/lib/price-issue-notes.js'));
var V = require(path.join(root, 'src/lib/validation-summary.js'));
var bills = require(path.join(root, 'src/app/api/accounting/bills/route.js'));
var R = function (p) { return fs.readFileSync(path.join(root, p), 'utf8'); };
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
async function call(user, body) { var res = await bills.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: user }, body)); }, headers: require('./helpers/test-sign-in').signedHeaders(user) }); var j = await res.json(); j.http = res.status; return j; }
function id(n) { return 'ae100000-0000-4000-8000-' + String(n).padStart(12, '0'); }
var CK = { matches_records: true, goods_received: true, charges_accurate: true };
function seed() {
  db = new MemDB({
    users: [{ id: 'u1', name: 'Clerk One', role: 'staff', active: true }, { id: 'u2', name: 'Clerk Two', role: 'staff', active: true }],
    module_permissions: ['u1', 'u2'].reduce(function (a, u) { return a.concat(['accounting.clickbooks.access', 'bills.manage', 'bills.view'].map(function (k) { return { user_id: u, module_name: k, has_access: true }; })); }, []),
    // A: lines add up to $90 but the bill says $100 → one issue (LINES_TOTAL). B: no lines, no rule → no issue.
    vendor_bills: [
      { id: id(1), vendor_name: 'Example Freight Co', bill_number: 'EF-1', bill_date: '2026-11-20', total_amount: 100, record_status: 'active', validation_status: 'pending', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: 'PO-1', wave_business_id: US },
      { id: id(2), vendor_name: 'Example Supply Co', bill_number: 'ES-2', bill_date: '2026-11-21', total_amount: 50, record_status: 'active', validation_status: 'pending', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: 'PO-2', wave_business_id: US }],
    vendor_bill_lines: [{ id: 'l1', bill_id: id(1), line_no: 1, description: 'Sample goods', qty: 1, unit_price: 90, amount: 90, line_kind: 'item' }],
    vendor_bill_payments: [], vendor_bill_events: [], hub_audit_log: [], wire_packages: [], wire_package_lines: [], expense_rules: [], paid_through_parties: [],
    bill_price_rules: [], bill_commission_rules: [], tickets: [],
  });
  db.rpcs = { hub_shipping_bill_guard_installed: function () { return true; } };
}
function bill(n) { return db.t.vendor_bills.filter(function (b) { return b.id === id(n); })[0]; }

console.log('AEL — Validated / Disputed under each issue; no double questions; the audit trail; the Warehouse check and the wire read it back');
(async function () {
  // ── 0. the plain words and the pure rules
  var amt = { code: 'shipment_amount_differs', rule_id: '10021219:Nextrade Warehouse estimate', text: '1002-1219 · trucking billed $2,450.00 vs Nextrade Warehouse estimate $1,850.00 (+$600.00).', expected: 1850, actual: 2450 };
  check('0a: shipment_amount_differs reads "Trucking billed more than the warehouse estimate"', N.issuePlainTitle(amt) === 'Trucking billed more than the warehouse estimate', N.issuePlainTitle(amt));
  check('0b: the figures are said plainly', N.issueFigures(amt) === 'billed $2,450.00 · expected $1,850.00 · +$600.00', N.issueFigures(amt));
  var codes = ['shipment_order_required', 'shipment_order_conflict', 'shipment_duplicate_bill', 'shipment_extra_charge', 'shipment_additional_service', 'shipment_currency', 'shipment_estimate_missing', 'shipment_manual', 'shipment_check_unavailable', 'shipment_combined_amount_differs', 'LINES_TOTAL', 'QTY_X_PRICE', 'UNIT_MISMATCH', 'PRICE_HIGH', 'PRICE_LOW', 'NO_UNIT_PRICE', 'COMMISSION_MISSING', 'COMMISSION_RATE'];
  check('0c: every issue code has plain words (no code, no underscore)', codes.every(function (c) { var t = N.issuePlainTitle({ code: c, text: 'x' }); return t && t.indexOf('_') < 0 && t !== 'An issue the Hub found'; }));
  var dup = { code: 'shipment_duplicate_bill', rule_id: 'r:x', text: 'Release already has a bill.', blocking: true };
  var dd = {}; dd[N.issueKey(dup, 0)] = { decision: 'validated', note: 'It is a different charge really' };
  check('0d: an issue that must be corrected can never be validated with a note', N.missingIssueDecisions([dup], dd).length === 1 && /must be corrected/.test(N.missingIssueDecisions([dup], dd)[0].why));
  var d2 = {}; d2[N.issueKey(amt, 0)] = { decision: 'disputed', note: 'Vendor billed the wrong lane' };
  check('0e: a disputed issue stops validation', /disputed/.test((N.missingIssueDecisions([amt], d2)[0] || {}).why || ''));
  var st1 = N.stampDecisions({}, d2, { by: 'u1', by_name: 'Clerk One', at: '2026-12-07T10:00:00Z' });
  var st2 = N.stampDecisions(st1, d2, { by: 'u2', by_name: 'Clerk Two', at: '2026-12-07T11:00:00Z' });
  var k0 = N.issueKey(amt, 0);
  check('0f: the draft stamps who / when; an unchanged answer keeps its first stamp', st1[k0].by_name === 'Clerk One' && st2[k0].by_name === 'Clerk One' && st2[k0].at === '2026-12-07T10:00:00Z');
  var d3 = {}; d3[k0] = { decision: 'disputed', note: 'Vendor billed the wrong lane, again' };
  check('0g: a changed answer is stamped again', N.stampDecisions(st1, d3, { by: 'u2', by_name: 'Clerk Two', at: 'T2' })[k0].by_name === 'Clerk Two');
  check('0h: junk in the draft is dropped', Object.keys(N.stampDecisions({}, { a: { decision: 'maybe', note: 'x' }, b: 'text' }, {})).length === 0);

  // ── 1. the server still refuses (the rules are not loosened)
  seed();
  var pcA = await call('u1', { action: 'price_check', id: id(1) });
  var flagsA = (pcA.price_check && pcA.price_check.flags) || [];
  check('1a: the bill with lines that do not add up has one issue', pcA.ok && flagsA.length === 1 && flagsA[0].code === 'LINES_TOTAL', pcA);
  var keyA = N.issueKey(flagsA[0], 0);
  var r = await call('u1', { action: 'validate_bill', id: id(1), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound' });
  check('1b: no answers and no HOW note → refused (400, the HOW words)', r.http === 400 && /HOW you verified/.test(r.error), r);
  var dShort = {}; dShort[keyA] = { decision: 'validated', note: 'ok fine' };
  r = await call('u1', { action: 'validate_bill', id: id(1), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound', issue_decisions: dShort });
  check('1c: a note under 10 characters → refused (409) and the issue is named', r.http === 409 && /exactly why/.test(r.error) && (r.missing_decisions || []).length === 1, r);
  var dWrong = { 'some_other:key': { decision: 'validated', note: 'This answers a different issue' } };
  r = await call('u1', { action: 'validate_bill', id: id(1), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound', issue_decisions: dWrong });
  check('1d: an issue left unanswered → refused (409)', r.http === 409 && /Validated or ✗ Disputed/.test(r.error), r);
  var dDisp = {}; dDisp[keyA] = { decision: 'disputed', note: 'Vendor added ten dollars with no line' };
  r = await call('u1', { action: 'validate_bill', id: id(1), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound', issue_decisions: dDisp });
  check('1e: a disputed issue → refused (409)', r.http === 409 && /disputed/.test(r.error), r);
  r = await call('u1', { action: 'validate_bill', id: id(1), checks: { matches_records: true, goods_received: true }, notes: '', bill_type: 'supplier', shipment_direction: 'inbound', issue_decisions: dShort });
  check('1f: the three checks are still required', r.http === 400 && /All three checks/.test(r.error), r);
  check('1g: nothing was validated or audited by the refusals', bill(1).validation_status === 'pending' && !db.t.hub_audit_log.some(function (a) { return a.action === 'bill_validated' || a.action === 'bill_issue_decision'; }) && !db.t.vendor_bill_events.some(function (e) { return e.kind === 'validated'; }));

  // ── 2. every issue answered Validated → validated WITHOUT the separate HOW box
  var dOk = {}; dOk[keyA] = { decision: 'validated', note: 'Vendor confirmed the $10 handling fee by email' };
  r = await call('u1', { action: 'validate_bill', id: id(1), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound', issue_decisions: dOk, price_notes: {} });
  check('2a: validated with no HOW note — the answers are the record', r.ok === true, r);
  check('2b: the how-verified record is written from the answers, one line per issue', /^Checked issue by issue:\n• The bill lines do not add up to the total \(billed \$90\.00 · expected \$100\.00 · −\$10\.00\) — Validated: Vendor confirmed the \$10 handling fee by email$/.test(bill(1).validation_notes || ''), bill(1).validation_notes);
  check('2c: the price issue is marked resolved with that note, by that person', /Vendor confirmed the \$10 handling fee/.test(bill(1).price_resolved_note || '') && bill(1).price_resolved_by === 'u1', bill(1));
  var evV = db.t.vendor_bill_events.filter(function (e) { return e.kind === 'validated' && e.bill_id === id(1); })[0];
  var row = evV && evV.details.issue_decisions && evV.details.issue_decisions[0];
  check('2d: the validated event keeps each answer: issue in plain words, decision, note, who, when', !!row && row.issue === 'The bill lines do not add up to the total' && row.decision === 'validated' && row.by === 'u1' && row.by_name === 'Clerk One' && !!row.at && row.code === 'LINES_TOTAL', evV && evV.details);
  check('2e: the AEF per-issue notes are kept too', evV && evV.details.issue_notes && evV.details.issue_notes[keyA] === 'Vendor confirmed the $10 handling fee by email');
  var auditLines = db.t.hub_audit_log.filter(function (a) { return a.action === 'bill_issue_decision' && a.entity_id === id(1); });
  check('2f: the audit trail has ONE line per issue: who, when, issue, decision, note', auditLines.length === 1 && auditLines[0].actor_id === 'u1' && auditLines[0].details.decided_by_name === 'Clerk One' && !!auditLines[0].details.decided_at
    && auditLines[0].details.issue === 'The bill lines do not add up to the total' && auditLines[0].details.decision === 'validated' && /handling fee/.test(auditLines[0].details.note), auditLines);
  check('2g: the bill_validated audit line is still written', db.t.hub_audit_log.some(function (a) { return a.action === 'bill_validated' && a.entity_id === id(1) && a.details.issue_decisions === 1; }));

  // ── 3. a bill with NO issue keeps the HOW box rule (answers cannot replace it)
  r = await call('u1', { action: 'validate_bill', id: id(2), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound', issue_decisions: { 'LINES_TOTAL:0': { decision: 'validated', note: 'Sneaking past the HOW box' } } });
  check('3a: no issue + answers sent + no HOW note → refused (400)', r.http === 400 && /HOW you verified/.test(r.error) && bill(2).validation_status === 'pending', r);
  r = await call('u1', { action: 'validate_bill', id: id(2), checks: CK, notes: 'short', bill_type: 'supplier', shipment_direction: 'inbound' });
  check('3b: a short HOW note → refused (400)', r.http === 400, r);
  r = await call('u1', { action: 'validate_bill', id: id(2), checks: CK, notes: 'Matched the PO and the delivery receipt', bill_type: 'supplier', shipment_direction: 'inbound' });
  check('3c: a clean bill with a real HOW note validates as before (no issue lines on the audit)', r.ok === true && bill(2).validation_notes === 'Matched the PO and the delivery receipt' && !db.t.hub_audit_log.some(function (a) { return a.action === 'bill_issue_decision' && a.entity_id === id(2); }), r);

  // ── 4. ✗ Disputed uses the EXISTING dispute flow (ticket, rules) and records which issue
  seed();
  var pcB = await call('u2', { action: 'price_check', id: id(1) });
  var kB = N.issueKey(pcB.price_check.flags[0], 0);
  r = await call('u2', { action: 'dispute_bill', id: id(1), reason: 'short', issue: { key: kB, code: 'LINES_TOTAL', title: 'The bill lines do not add up to the total' } });
  check('4a: the dispute rules hold (a short reason is refused)', r.http === 400 && bill(1).disputed !== true, r);
  r = await call('u2', { action: 'dispute_bill', id: id(1), reason: 'Ten dollars billed with no line (issue: The bill lines do not add up to the total)', issue: { key: kB, code: 'LINES_TOTAL', title: 'The bill lines do not add up to the total', text: 'The lines add up to $90.00 but the bill total is $100.00' } });
  var evD = db.t.vendor_bill_events.filter(function (e) { return e.kind === 'disputed'; })[0];
  check('4b: disputed → the bill is disputed with a ticket, the same as Dispute in Bills', r.ok && /^BILL-/.test(r.ticket_number) && bill(1).disputed === true && db.t.tickets.length === 1, r);
  check('4c: the dispute event names the issue; the audit trail has the issue line (decision disputed, note, who)', evD && evD.details.issue && evD.details.issue.key === kB
    && db.t.hub_audit_log.some(function (a) { return a.action === 'bill_issue_decision' && a.details.decision === 'disputed' && a.actor_id === 'u2' && /no line/.test(a.details.note) && a.details.ticket === r.ticket_number; }));
  r = await call('u2', { action: 'dispute_bill', id: id(1), reason: 'A second dispute on the same bill', issue: { key: kB } });
  check('4d: one dispute per bill, as before ("Already disputed")', r.http === 409 && /Already disputed/.test(r.error) && db.t.tickets.length === 1, r);

  // ── 5. the draft keeps each answer with who / when
  var dr1 = {}; dr1[kB] = { decision: 'disputed', note: 'Ten dollars billed with no line', by_name: 'Forged Name', at: '1999-01-01' };
  r = await call('u1', { action: 'save_validation_progress', id: id(1), draft: { checks: CK, notes: '', issue_decisions: dr1 } });
  var drA = bill(1).validation_draft && bill(1).validation_draft.issue_decisions && bill(1).validation_draft.issue_decisions[kB];
  check('5a: saved as you go, stamped by the SERVER with the signed-in person (a typed name is not trusted)', r.ok && drA && drA.by === 'u1' && drA.by_name === 'Clerk One' && drA.at !== '1999-01-01', drA);
  var at1 = drA.at;
  r = await call('u2', { action: 'save_validation_progress', id: id(1), draft: { checks: CK, notes: '', issue_decisions: dr1 } });
  check('5b: saving the same answer again keeps who / when', bill(1).validation_draft.issue_decisions[kB].by === 'u1' && bill(1).validation_draft.issue_decisions[kB].at === at1);

  // ── 6. the Warehouse check summary reads it back (first signer's answers + what they changed)
  seed();
  var pcC = await call('u1', { action: 'price_check', id: id(1) }); var kC = N.issueKey(pcC.price_check.flags[0], 0);
  db.t.hub_audit_log.push({ actor_id: 'u1', action: 'bill_release_set', entity: 'vendor_bill', entity_id: id(1), details: { from: null, to: '1002-9001', via: 'wires' }, at: '2000-01-01T00:00:00Z' });
  var dC = {}; dC[kC] = { decision: 'validated', note: 'Vendor confirmed the $10 handling fee by email' };
  r = await call('u1', { action: 'validate_bill', id: id(1), checks: CK, notes: '', bill_type: 'other_services', shipment_direction: 'inbound', issue_decisions: dC });
  check('6a: validated (type changed while validating)', r.ok === true, r);
  var S = await V.loadValidationSummary(db, id(1));
  check('6b: summary: each issue with Validated, the note, who', S && S.issue_decisions.length === 1 && S.issue_decisions[0].decision === 'validated' && S.issue_decisions[0].by_name === 'Clerk One' && /handling fee/.test(S.issue_decisions[0].note), S && S.issue_decisions);
  check('6c: summary: what was changed or updated (release # on the wire, type at validation)', S && S.changes.some(function (c) { return /release # set to 1002-9001/.test(c.text); }) && S.changes.some(function (c) { return /type supplier → other services \(at validation\)/.test(c.text); }), S && S.changes);
  var many = await V.loadValidationSummaries(db, [bill(1), bill(2)]);
  check('6d: several bills in one go (the wire); a bill never validated has no answers', many[id(1)].issue_decisions.length === 1 && many[id(2)].validated === false && many[id(2)].issue_decisions.length === 0);
  check('6e: the summary is read only', !/\.insert\(|\.update\(|\.delete\(/.test(R('src/lib/validation-summary.js')));
  var sm = V.summarizeValidation({ validation_status: 'pending' }, [{ kind: 'disputed', actor_id: 'u2', created_at: '2026-12-07T12:00:00Z', details: { reason: 'Wrong lane billed', ticket: 'BILL-1', issue: { issue: 'Trucking billed more than the warehouse estimate' } } }], { u2: 'Clerk Two' });
  check('6f: a disputed issue shows as ✗ Disputed with its note, who and the ticket', sm.issue_decisions.length === 1 && sm.issue_decisions[0].decision === 'disputed' && sm.issue_decisions[0].by_name === 'Clerk Two' && sm.issue_decisions[0].ticket === 'BILL-1' && /disputed the bill \(Trucking billed more/.test(sm.history[0].text));
  check('6g: changeWords says the AEJ lowered amount plainly', /amount lowered \$1453\.33 → \$1200\.00 \(vendor agreed, Dispatcher\): Dropped demurrage/.test(V.changeWords('bill_amount_lowered_vendor_agreed', { from: 1453.33, to: 1200, contact: 'Dispatcher', reason: 'Dropped demurrage' })));

  // ── 7. wiring that cannot be run here without a warehouse: read the code
  var WC = R('src/app/api/accounting/weight-check/route.js');
  check('7a: Warehouse check route: validation_summary is a VIEW action, checks the bill window, reads only', /validation_summary: 1/.test(WC) && WC.indexOf("if (action === 'validation_summary')") > 0 && /billAllowed\(vsB\.data, floor\)/.test(WC) && /var vsS = await loadValidationSummary\(db, vsId\);/.test(WC));
  var WPR = R('src/app/api/accounting/wire-packages/route.js');
  check('7b: wire route: each line carries what was settled at validation (fail-soft)', WPR.indexOf("import { loadValidationSummaries } from '../../../../lib/validation-summary'") > 0 && /settledG = await loadValidationSummaries\(db, P\.ctx\.lines/.test(WPR) && /catch \(eSt\) \{ settledG = \{\}; \}/.test(WPR) && /settled: sv \? \{ by_name: sv\.by_name/.test(WPR));
  var WP = R('src/components/WirePackagesPanel.jsx');
  check('7c: wire sign-off shows "Settled at validation — read before signing" per bill, next to the OVERRIDDEN box', WP.indexOf('<SettledAtValidation lines={det.lines} />') > WP.indexOf('problem(s) were OVERRIDDEN — read before signing') && R('src/components/IssueDecisions.jsx').indexOf('Settled at validation — read before signing') > 0);
  check('7d: wire pop-up: a decision under each issue; the HOW box only without issues; the answers ride on validate_bill', WP.indexOf('<IssueDecisions flags={issueFlags} decisions={dec}') > 0 && WP.indexOf('{!issueOpen && <input value={how}') > 0 && WP.indexOf("body && body.action === 'validate_bill' && issueOpen ? { issue_decisions: dec } : {}") > 0 && WP.indexOf("action: 'dispute_bill', id: p.billId") > 0);
  var BT = R('src/components/BillsTab.jsx');
  check('7e: Bills: a decision under each issue; the HOW box only without issues; Disputed goes through dispute_bill', BT.indexOf('<IssueDecisions flags={vIssueFlags} decisions={validating.issue_decisions || {}}') > 0 && BT.indexOf('{!vIssueOpen && <input className={inp}') > 0 && BT.indexOf("vIssueOpen ? { issue_decisions: validating.issue_decisions || {} } : {}") > 0 && BT.indexOf("action: 'dispute_bill', id: validating.bill.id") > 0 && BT.indexOf("notes: vIssueOpen ? '' : validating.notes") > 0);
  check('7f: imports exist for every new helper (a static test can pass while the page crashes)',
    /import IssueDecisions from '\.\/IssueDecisions';/.test(BT) && /import \{ composeResolution, missingIssueDecisions, decisionNotes, issueTitle, issuePlainTitle \} from '\.\.\/lib\/price-issue-notes';/.test(BT)
    && /import IssueDecisions, \{ SettledAtValidation \} from '\.\/IssueDecisions';/.test(WP) && /import \{ composeResolution, missingIssueDecisions, decisionNotes, issueTitle, issuePlainTitle \} from '\.\.\/lib\/price-issue-notes';/.test(WP)
    && /import \{ SettledList, hasSettled \} from '\.\/IssueDecisions';/.test(R('src/components/WarehouseCheckBox.jsx')) && /FirstValidationFor \} from '\.\/WarehouseCheckBox'/.test(R('src/components/WeightCheckInvoices.jsx'))
    && /missingIssueDecisions, decisionNotes, composeHowVerified, decisionRows, stampDecisions \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/price-issue-notes'/.test(R('src/app/api/accounting/bills/route.js')));
  check('7g: server routes import nothing from a "use client" module', ['src/lib/price-issue-notes.js', 'src/lib/validation-summary.js'].every(function (f) { return !/^\s*['"]use client['"]/.test(R(f)); }));
  // the house style for the added route code: var + concatenation only
  var added = R('src/app/api/accounting/bills/route.js').split('\n').filter(function (l) { return /AEL|vDec|\bvDi\b|\bvDr\b|vMeD|vNowD|dIssue|vpPrevDec|HOW_WORDS/.test(l); }).join('\n')
    + R('src/lib/validation-summary.js') + R('src/lib/price-issue-notes.js').substring(R('src/lib/price-issue-notes.js').indexOf('v55.83-AEL'));
  check('7h: added route / lib code: no template literals, const / let or arrow functions', !/`|\bconst\s|\blet\s|=>/.test(added), (added.match(/.*(`|\bconst\s|\blet\s|=>).*/) || [''])[0]);

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})().catch(function (e) { console.error(e); process.exit(1); });
