// WHAT A PERSON WROTE IS KEPT WHOLE (Max, 29 Dec 2026, on the history of a bill: "why am i not seeing the full history ...it is truncated"). The
// summary of a validation was cut at 1,000 characters when it was saved, an answer at 1,000, the price note at 4,000 and a dispute at 500, without a
// word. Part 1: the REAL bills route keeps it whole and refuses in words what is too long. Part 2: one answer given to five questions is one
// answer. Part 3: an older, cut summary is shown whole on the REAL card, in its History and in the warehouse check. Everything is invented.
// Run: node __tests__/test-bill-note-whole.js
var path = require('path'); var Module = require('module'); var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only'; delete process.env.ANTHROPIC_API_KEY;
global.fetch = function () { throw new Error('Network forbidden in this test'); };
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = new Proxy({}, { get: function (t, k) { return k === '__esModule' ? false : String(k); } }); };
var React = require('react'); global.React = React; var mount = require('./helpers/mini-react.js').mount; var MemDB = require('./helpers/memdb-wires.js');
var N = require(path.join(root, 'src/lib/price-issue-notes.js')); var V = require(path.join(root, 'src/lib/validation-summary.js'));
var fixture = require('./helpers/bill-why-fixture.js'); var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function times(text, part) { return String(text || '').split(part).length - 1; }
function long(n) { var s = 'The vendor explained the difference by phone and sent the papers. '; while (s.length < n) { s += s; } return s.substring(0, n - 4) + ' END'; }
function id(n) { return 'ae200000-0000-4000-8000-' + String(n).padStart(12, '0'); }
var CK = { matches_records: true, goods_received: true, charges_accurate: true };

(async function () {
  // the card first: its route is loaded with its own records
  var state = { data: fixture.records(root), viewer: fixture.viewer(), fail: null, missing: null }; var cardRoute = fixture.bills(root, state); var five = fixture.fiveAnswers(state.data, fixture.N.container);
  function send(body) { return cardRoute({ json: function () { return Promise.resolve(Object.assign({ user_id: 'manager' }, body)); }, headers: new Map() }).then(function (r) { return r.json(); }); }

  console.log('Part 1: kept whole, or refused in words');
  var db; var origLoad = Module._load;
  Module._load = function (name) {
    if (name === '@supabase/supabase-js') { return { createClient: function () { return db; } }; }
    if (/lib[\\/]verified-caller(\.js)?$/.test(name)) { return require('./helpers/stub-verified-caller'); }
    return origLoad.apply(this, arguments);
  };
  var routeFile = path.join(root, 'src/app/api/accounting/bills/route.js'); Object.keys(require.cache).forEach(function (k) { if (k === routeFile || /[\\/]src[\\/]lib[\\/](supabase|verified-caller)[^\\/]*\.js$/.test(k)) { delete require.cache[k]; } });
  var bills = require(routeFile);
  async function call(body) { var res = await bills.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: 'u1' }, body)); }, headers: require('./helpers/test-sign-in').signedHeaders('u1') }); var j = await res.json(); j.http = res.status; return j; }
  function seed() {
    db = new MemDB({
      users: [{ id: 'u1', name: 'Clerk One', role: 'staff', active: true }], module_permissions: ['accounting.clickbooks.access', 'bills.manage', 'bills.view'].map(function (k) { return { user_id: 'u1', module_name: k, has_access: true }; }),
      vendor_bills: [1, 2].map(function (n) { return { id: id(n), vendor_name: 'Example Supply Co', bill_number: 'TEST-' + n, bill_date: '2026-11-2' + n, total_amount: 100, record_status: 'active', validation_status: 'pending', bill_type: 'supplier', shipment_direction: 'inbound', other_reference: 'PO-' + n, wave_business_id: US }; }),
      vendor_bill_lines: [{ id: 'l1', bill_id: id(1), line_no: 1, description: 'Sample goods', qty: 1, unit_price: 90, amount: 90, line_kind: 'item' }],
      vendor_bill_payments: [], vendor_bill_events: [], hub_audit_log: [], wire_packages: [], wire_package_lines: [], expense_rules: [], paid_through_parties: [], bill_price_rules: [], bill_commission_rules: [], tickets: []
    });
    db.rpcs = { hub_shipping_bill_guard_installed: function () { return true; } };
  }
  function bill(n) { return db.t.vendor_bills.filter(function (b) { return b.id === id(n); })[0]; }
  function event(n, kind) { return db.t.vendor_bill_events.filter(function (e) { return e.bill_id === id(n) && e.kind === kind; })[0]; }
  function log(n, action) { return db.t.hub_audit_log.filter(function (e) { return e.entity_id === id(n) && e.action === action; })[0]; }
  function validate(n, extra) { return call(Object.assign({ action: 'validate_bill', id: id(n), checks: CK, notes: '', bill_type: 'supplier', shipment_direction: 'inbound' }, extra)); }
  seed(); var pc = await call({ action: 'price_check', id: id(1) }); var key = N.issueKey(pc.price_check.flags[0], 0); function answer(note) { var o = {}; o[key] = { decision: 'validated', note: note }; return o; }
  var r = await validate(1, { issue_decisions: answer(long(10001)) });
  check('1: an answer above 10,000 characters is refused, with its length and what to do', r.http === 400 && /An answer has 10,001 characters and the Hub keeps up to 10,000\. Make it shorter: nothing was saved\./.test(r.error), r);
  r = await validate(2, { notes: long(10001) });
  check('2: the same for a typed note', r.http === 400 && /^The note has 10,001 characters/.test(r.error), r);
  check('3: and really nothing was saved', bill(1).validation_status === 'pending' && bill(2).validation_status === 'pending' && !event(1, 'validated') && !event(2, 'validated') && !log(1, 'bill_validated') && !log(2, 'bill_validated'));
  var A = long(4500); r = await call({ action: 'save_validation_progress', id: id(1), draft: { checks: CK, notes: '', issue_decisions: answer(A) } });
  check('4: the draft keeps a long answer whole', r.ok && bill(1).validation_draft.issue_decisions[key].note === A, r);
  r = await call({ action: 'save_validation_progress', id: id(1), draft: { checks: CK, notes: '', issue_decisions: answer(long(10001)) } });
  check('5: a draft that is too long is refused in words, and the last good draft stays', r.http === 400 && /Make it shorter/.test(r.error) && bill(1).validation_draft.issue_decisions[key].note === A, r);
  r = await validate(1, { issue_decisions: answer(A) });
  check('6: a long answer is whole in the summary on the bill, in the event, in the log and in the price note', r.ok === true && [bill(1).validation_notes, event(1, 'validated').details.notes, event(1, 'validated').details.issue_decisions[0].note, log(1, 'bill_validated').details.notes, log(1, 'bill_issue_decision').details.note, bill(1).price_resolved_note].every(function (t) { return times(t, A) === 1; }), r);
  var B = long(10000); r = await validate(2, { notes: B });
  check('7: a typed note of exactly 10,000 characters is kept whole', r.ok === true && bill(2).validation_notes === B && event(2, 'validated').details.notes === B && log(2, 'bill_validated').details.notes === B, r);
  seed(); r = await call({ action: 'dispute_bill', id: id(1), reason: long(10001) });
  check('8: a dispute that is too long is refused before a ticket is opened', r.http === 400 && /^The reason has 10,001 characters/.test(r.error) && db.t.tickets.length === 0 && bill(1).disputed !== true, r);
  r = await call({ action: 'dispute_bill', id: id(1), reason: A, issue: { key: key, code: 'LINES_TOTAL', title: 'The bill lines do not add up to the total' } });
  check('9: the reason of a dispute is whole on the bill, in the event, in the log and on the ticket', r.ok === true && bill(1).dispute_reason === A && event(1, 'disputed').details.reason === A && log(1, 'bill_issue_decision').details.note === A && times(db.t.tickets[0].description, A) === 1, r);

  console.log('Part 2: the same answer once');
  var rows = five.rows; var g = N.sameAnswers(rows);
  check('10: five questions with one answer are one answer with its five questions, in their order', g.length === 1 && g[0].questions.length === 5 && g[0].questions[0] === rows[0] && g[0].questions[4] === rows[4], g);
  var other = [rows[0], Object.assign({}, rows[1], { note: 'The vendor sent the photo of the seal' }), rows[2], Object.assign({}, rows[3], { by: 'someone-else', by_name: 'Clerk Two' }), Object.assign({}, rows[4], { decision: 'disputed' })];
  check('11: other words, another person or another decision stay apart', N.sameAnswers(other).map(function (x) { return x.questions.length; }).join() === '2,1,1,1');
  check('12: two questions without an answer are not one answer', N.sameAnswers([{ issue: 'A', note: '' }, { issue: 'B', note: '' }]).length === 2);
  check('13: an extra charge is named, the release only when asked, any other question has its amounts', N.questionWords(rows[1]) === 'Extra charge: Chassis (1 day extra) After 2 day free, $80.00' && /, release 1002-9301$/.test(N.questionWords(rows[1], true)) && N.questionWords(rows[4]) === 'Trucking billed more than the warehouse estimate (billed $1,960.00 · expected $1,700.00 · +$260.00)', N.questionWords(rows[1]));
  var text = N.answersText(rows);
  check('14: the summary of the Hub has the five questions and the answer once', times(text, '\n• ') === 5 && times(text, fixture.LONG) === 1 && /END OF THE ANSWER$/.test(text), text);
  check('15: a cut summary is written again from the answers; typed words are never touched', five.cut.length === 1000 && N.wholeNote(five.cut, rows) === text && N.wholeNote('Checked with the port', rows) === 'Checked with the port' && N.wholeNote(five.cut, []) === five.cut);

  console.log('Part 3: an older, cut summary on the card, in the History and in the warehouse check');
  var id1 = fixture.N.container; var h = await send({ action: 'bill_history', id: id1 }); var v = (h.rows || []).filter(function (x) { return x.action === 'bill_validated'; });
  check('16: the History has one line for the validation, with every question and the whole answer once', v.length === 1 && times(v[0].details.notes, fixture.LONG) === 1 && times(v[0].details.notes, '\n• ') === 5 && !(h.rows || []).some(function (x) { return x.action === 'bill_issue_decision'; }), h.rows);
  var first = state.data.hub_audit_log.filter(function (x) { return x.id === 'h-' + id1 + '0'; })[0];
  state.data.hub_audit_log.push(Object.assign({}, first, { id: 'other-1', at: '2026-10-01T15:12:00Z' }), Object.assign({}, first, { id: 'other-2', details: Object.assign({}, first.details, { decision: 'disputed', with_validation: undefined }) }), Object.assign({}, first, { id: 'other-3', details: Object.assign({}, first.details, { note: 'Not in the event' }) }));
  h = await send({ action: 'bill_history', id: id1 });
  check('17: a line of another day, a dispute, and an answer the event does not have all stay', h.rows.filter(function (x) { return x.action === 'bill_issue_decision'; }).length === 3, h.rows.map(function (x) { return x.action; }));
  state.data.hub_audit_log = state.data.hub_audit_log.filter(function (x) { return !/^other-/.test(x.id); });
  var Card = require(path.join(root, 'src/components/BillCard.jsx')).default; var row = ((await send({ action: 'list' })).bills || []).filter(function (x) { return x.id === id1; })[0];
  var page = mount(React.createElement(Card, { bill: row, payments: [], api: send, toast: { success: function () {} }, canManage: true, extrasReady: true, onWrite: function () {}, onChanged: function () {}, onClose: function () {} })); await page.settle(12); var t = page.text();
  var top = t.slice(t.indexOf('Why it was accepted'), t.indexOf('What was charged')); var past = t.slice(t.indexOf('History'));
  check('18: the card: 5 questions, one answer, whole and once', /5 questions, one answer/.test(top) && times(top, 'END OF THE ANSWER') === 1 && /Extra charge: Storage \(1 day extra\) After 1 day free, \$60\.00/.test(top) && !/Checked issue by issue/.test(top), top);
  check('19: its History: whole and once', times(past, 'END OF THE ANSWER') === 1 && /How it was checked:/.test(past) && !/Accepted a question/.test(past), past);
  check('20: the note names the reason, so nothing is said to be missing', !/does not say why/.test(top));
  var s = await V.loadValidationSummary(fixture.db(state), id1);
  check('21: the warehouse check reads the whole answer too', times(s.notes, 'END OF THE ANSWER') === 1 && s.history.length === 1 && times(s.history[0].text, 'END OF THE ANSWER') === 1 && s.issue_decisions.length === 5, s);
  page.close(); check('22: nothing on file was changed by showing it', state.data.vendor_bills.filter(function (x) { return x.id === id1; })[0].validation_notes === five.cut);

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
