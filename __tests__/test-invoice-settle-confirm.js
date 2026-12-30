// "Settled — stop looking for this money" waits for the super admin. Max, 30 Dec 2026: "If something, she clicks that settled ... it needs to send
// me, the super admin, a message that I need to confirm it. And then there should be a super admin confirmation, like a button there ... it should
// be there until I complete it", "it should not be taken into consideration until you get that second approval from the super admin".
// 1. the REAL /api/accounting/invoice-settle: asked, confirmed, sent back, taken back  2. the alert: who gets it, what it says, when it closes
// 3. My open items: it stays there however old the alert is  4. the box with the Confirm button, and the doors that open it.
// In-memory database, no network; every name, number and amount is made up.   node __tests__/test-invoice-settle-confirm.js
var fs = require('fs'); var path = require('path'); var crypto = require('crypto');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x.test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'x'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x';
var ROOT = path.join(__dirname, '..'); require('sucrase/register');
var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0; var fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
var state = { db: null, who: null };
function stub(rel, what) { var p = require.resolve(rel, { paths: [ROOT] }); require.cache[p] = { id: p, filename: p, loaded: true, exports: what }; }
stub(path.join(ROOT, 'src/lib/verified-caller.js'), { verifiedCaller: function () { return Promise.resolve(state.who); } });
stub('@supabase/supabase-js', { createClient: function () { return state.db; } });
var WP = require('../src/lib/web-push-lite'); var kp = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
process.env.HUB_PUSH_PRIVATE_KEY = kp.d; process.env.HUB_PUSH_PUBLIC_KEY = WP.b64u(Buffer.concat([Buffer.from([4]), WP.fromB64u(kp.x), WP.fromB64u(kp.y)]));
global.fetch = async function () { throw new Error('no network in this test'); };

var U = function (n) { return '00000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); };
var OWNER = U(1); var SECOND = U(2); var HANA = U(3); var OTHER = U(4); var STAFF = U(5); var A = U(101); var PAID = U(102);
var USW = require('../src/lib/business-of').US_WAVE_BUSINESS_ID;
function inv(id, no, total) { return { id: id, invoice_number: no, invoice_date: '2026-10-01', accounting_customer_id: 'c', total_amount: total, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', wave_business_id: USW, settled_at: null }; }
function fresh() {
  var db = new FakeDb({}); state.db = db;
  db.t.users = [{ id: OWNER, role: 'super_admin', name: 'Olga Owner', active: true }, { id: SECOND, role: 'super_admin', name: 'Sven Second', active: true }, { id: HANA, role: 'staff', name: 'Hana Holder', active: true }, { id: OTHER, role: 'staff', name: 'Omar Other', active: true }, { id: STAFF, role: 'staff', name: 'Sam Staff', active: true }];
  db.t.module_permissions = [HANA, OTHER].map(function (u) { return { user_id: u, module_name: 'invoice.settle', has_access: true }; });
  db.t.app_settings = []; db.t.accounting_customers = [{ id: 'c', company_name: 'Sample Buyer' }]; db.t.hub_owner = [{ person_id: OWNER }];
  db.t.accounting_invoices = [inv(A, 'DEMO 7001', 4200), inv(PAID, 'DEMO 7002', 900)]; db.t.accounting_invoice_payments = [];
  return db;
}
var POST = require('../src/app/api/accounting/invoice-settle/route.js').POST;
function call(who, body) { state.who = { userId: who }; return POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })).then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); }); }
function one(id) { return state.db.t.accounting_invoices.filter(function (r) { return r.id === id; })[0]; }
function rows(id) { return (state.db.t.accounting_invoice_settlements || []).filter(function (h) { return h.invoice_id === id; }); }
function rang() { return (state.db.t.hub_loop_events || []).filter(function (e) { return e.kind === 'rang'; }); }
var S = require('../src/lib/invoice-settled'); var PA = require('../src/lib/phone-alerts'); var SRV = require('../src/lib/phone-alerts-server'); var SA = require('../src/lib/settle-alert-server');
var ONE = require('../src/lib/one-list'); var AP = require('../src/lib/alert-point'); var AR = require('../src/lib/alert-rules');

(async function () {
  console.log('1. Asked, confirmed, sent back, taken back');
  fresh();
  var ask = await call(HANA, { action: 'settle', invoice_id: A, amount: 0, note: 'The buyer closed' });
  check('a team member presses Settled: it is written down as a question, and the invoice is not marked', ask.ok && ask.waiting === true && ask.settled_at === null && one(A).settled_at === null && rows(A).length === 1 && rows(A)[0].actor_id === HANA, ask);
  check('nothing takes it into account: still owed on every screen, not in the Settle bucket', S.isInvoiceSettled(one(A)) === false && S.settledOpen(one(A), 4200) === 4200 && (await call(OWNER, { action: 'bucket' })).count === 0);
  var LS = require('../src/lib/invoice-list-status'); check('... still UNPAID in the invoice list, still late', LS.invoiceListStatus(one(A), 0) === 'unpaid' && require('../src/lib/invoice-sort-late').invoiceDaysLate(Object.assign({ due_date: '2026-10-31' }, one(A)), 4200, '2026-12-30') > 0);
  var g1 = await call(HANA, { action: 'get', invoice_id: A }); var g2 = await call(OWNER, { action: 'get', invoice_id: A }); var g3 = await call(STAFF, { action: 'get', invoice_id: A });
  check('the box of the person who asked: it waits, and only they may take it back; the super admin may confirm; anybody else gets nothing', g1.confirms === false && g1.waiting.mine === true && g2.confirms === true && g2.waiting.mine === false && g2.waiting.note === 'The buyer closed' && g2.waiting.amount === 0 && g3.can === false && !('waiting' in g3), [g1, g2, g3]);
  var again = await call(OTHER, { action: 'settle', invoice_id: A, amount: 1, note: 'me too' });
  check('asking twice is refused: it waits already', again._status === 409 && again.code === 'waiting' && rows(A).length === 1, again);
  var n1 = await call(HANA, { action: 'confirm', invoice_id: A, request_id: g1.waiting.id }); var n2 = await call(STAFF, { action: 'confirm', invoice_id: A, request_id: g1.waiting.id }); var n3 = await call(OTHER, { action: 'decline', invoice_id: A, request_id: g1.waiting.id, note: 'x' });
  check('nobody but a super admin can confirm, not the person who asked either; another team member cannot take it back', n1._status === 403 && n1.code === 'confirm' && n2._status === 403 && n3._status === 403 && one(A).settled_at === null && rows(A).length === 1, [n1, n2, n3]);
  var old = await call(OWNER, { action: 'confirm', invoice_id: A, request_id: 'another' });
  check('a request that changed while it was on the screen is not confirmed blindly', old._status === 409 && old.code === 'changed' && one(A).settled_at === null);
  var yes = await call(OWNER, { action: 'confirm', invoice_id: A, request_id: g2.waiting.id });
  check('the super admin confirms: now it is settled, with the amount and the note of the request, and both rows stay', yes.ok && !!one(A).settled_at && one(A).settled_at === yes.settled_at && rows(A).length === 2 && rows(A)[1].actor_id === OWNER && rows(A)[1].note === 'The buyer closed' && rows(A)[1].amount === 0, yes);
  var g4 = await call(OWNER, { action: 'get', invoice_id: A });
  check('the box says who asked and who confirmed', g4.waiting === null && g4.settled.asked_by === 'Hana Holder' && g4.settled.detail.actor_name === 'Olga Owner' && g4.history.map(function (h) { return h.kind; }).join() === 'asked,confirmed', g4);
  check('no money column of the invoice was touched', one(A).total_amount === 4200 && one(A).wave_imported_paid === 0 && state.db.t.accounting_invoice_payments.length === 0);
  var twice = await call(OWNER, { action: 'confirm', invoice_id: A, request_id: g2.waiting.id }); check('confirming twice is refused', twice._status === 409 && twice.code === 'already' && rows(A).length === 2);
  var log = state.db.t.hub_audit_log.map(function (a) { return a.action; }); check('the audit has both steps, without the amount or the note', log.join() === 'invoice_settle_asked,invoice_settled' && !/buyer closed/i.test(JSON.stringify(state.db.t.hub_audit_log)), log);

  fresh(); await call(HANA, { action: 'settle', invoice_id: A, amount: 100, note: 'Agreed' }); var w = (await call(OWNER, { action: 'get', invoice_id: A })).waiting;
  var bare = await call(OWNER, { action: 'decline', invoice_id: A, request_id: w.id, note: ' ' }); var back = await call(OWNER, { action: 'decline', invoice_id: A, request_id: w.id, note: 'Call them again' });
  var g5 = await call(HANA, { action: 'get', invoice_id: A });
  check('the super admin says no, with a reason: nothing waits any more, the invoice is still owed, the reason is in the history', bare.code === 'note' && back.ok && one(A).settled_at === null && g5.waiting === null && g5.history.map(function (h) { return h.kind; }).join() === 'asked,sent_back' && /Call them again/.test(g5.history[1].note), [bare, back, g5]);
  await call(HANA, { action: 'settle', invoice_id: A, amount: 50, note: 'They called back' }); var w2 = (await call(HANA, { action: 'get', invoice_id: A })).waiting; var took = await call(HANA, { action: 'decline', invoice_id: A, request_id: w2.id, note: 'My mistake' });
  check('it can be asked again, and the person who asked can take it back', w2 && w2.amount === 50 && took.ok && (await call(OWNER, { action: 'get', invoice_id: A })).waiting === null && (await call(OWNER, { action: 'get', invoice_id: A })).history.map(function (h) { return h.kind; }).join() === 'asked,sent_back,asked,taken_back');
  var self = await call(OWNER, { action: 'settle', invoice_id: PAID, amount: 0, note: 'I decided it' }); check('a super admin who marks it needs nobody else: settled at once, nobody is rung', self.ok && !self.waiting && !!one(PAID).settled_at && rang().every(function (e) { return e.subject !== 'SETL:' + PAID; }));
  fresh(); await call(HANA, { action: 'settle', invoice_id: PAID, amount: 0, note: 'n' }); state.db.t.accounting_invoice_payments.push({ accounting_invoice_id: PAID, amount: 900, voided: false, sync_status: 'synced' });
  check('the customer paid meanwhile: nothing waits any more', (await call(OWNER, { action: 'get', invoice_id: PAID })).waiting === null && (await S.settleRequestsNow(state.db, [PAID])).by[PAID].state === 'over');

  console.log('2. The alert');
  fresh(); await call(HANA, { action: 'settle', invoice_id: A, amount: 1234, note: 'Private reason' }); var r = rang();
  check('one alert, to the owner of the Hub only', r.length === 1 && r[0].person_id === OWNER && r[0].subject === 'SETL:' + A && r[0].data.what === 'settle_confirm', r);
  check('it says the invoice number and who asked: never the customer, the amount or the note', /Invoice DEMO 7001: is it settled\?/.test(r[0].data.title) && /Hana Holder says it is settled/.test(r[0].data.body) && !/Sample Buyer|1,?234|Private reason|4,?200/.test(JSON.stringify(r[0].data)), r[0].data);
  check('it opens that invoice', r[0].data.url === '/?inv=' + A && PA.alertOpens(r[0].data.url) === '/?inv=' + A && PA.alertOpens('/?inv=1') === '');
  check('What to do stands in the box', AP.boxWords({ what: 'settle_confirm', body: r[0].data.body }).how === 'Confirm it, or say no.', AP.boxWords({ what: 'settle_confirm', body: r[0].data.body }));
  state.db.t.hub_loop_events.push({ id: 900001, subject: 'SETL:' + A, kind: 'opened', person_id: OWNER, at: new Date().toISOString(), data: {} });
  state.db.t.hub_loop_events.forEach(function (e, i) { if (e.id !== 900001) { e.id = i + 1; } e.at = e.at || new Date().toISOString(); });
  var l1 = await SRV.myAlerts(state.db, OWNER, Date.now()); var a1 = l1.list.filter(function (a) { return a.what === 'settle_confirm'; })[0];
  check('opening it finishes nothing: it keeps waiting, and comes back at the next sign-in', a1 && !!a1.opened_at && !a1.done_at && PA.alertsAtLogin(l1.list).indexOf(a1.id) >= 0 && PA.alertWaitWords('settle_confirm') === 'It stays here until you confirm it or say no.', a1);
  await call(OWNER, { action: 'confirm', invoice_id: A, request_id: (await call(OWNER, { action: 'get', invoice_id: A })).waiting.id });
  var a2 = (await SRV.myAlerts(state.db, OWNER, Date.now())).list.filter(function (a) { return a.what === 'settle_confirm'; })[0]; check('confirmed: the alert is finished', !!a2.done_at && a2.done_how === 'Confirmed: the invoice is marked settled', a2);
  check('it cannot be read: it keeps waiting', !PA.settleAlerts([{ what: 'settle_confirm', subject: 'SETL:' + A, at: 'x' }], {})[0].done_at && !!PA.settleAlerts([{ what: 'settle_confirm', subject: 'SETL:' + A, at: 'x' }], { settles: { [A]: { state: 'back', at: 'y' } } })[0].done_at);
  fresh(); state.db.t.hub_owner = []; check('no owner is set: every active super admin', (await SA.settleConfirmers(state.db)).people.join() === [OWNER, SECOND].join());
  state.db.t.hub_alert_rules_now = [{ id: 1, kind: 'settle_confirm', is_on: false, people: null, next_people: [] }]; await call(HANA, { action: 'settle', invoice_id: A, amount: 1, note: 'n' });
  check('switched OFF in Alerts & messages: nothing rings, the question still waits', rang().length === 0 && (await S.settleRequestsNow(state.db, null)).by[A].state === 'open');
  check('it is one line of Alerts & messages, to the super admin, and no other name can be added', AR.alertRow('settle_confirm').alone === true && AR.alertRow('settle_confirm').starts === true && AR.checkChange({ kind: 'settle_confirm', on: true, people: [HANA], next: [] }, {}).ok === false);

  console.log('3. My open items');
  var base = { alerts: [], chats: [], agrees: [], today: [], tickets: { today: [], late: [], soon: [], nodate: [], open: {} }, others: {}, lists: {}, asks: {}, me: OWNER };
  var t1 = ONE.thingsOf(Object.assign({}, base, { settles: [{ id: A, no: 'DEMO 7001', who: 'Hana Holder', at: '2026-11-01T10:00:00Z' }] }), Date.now()); var x = t1.items[0];
  check('it stands under "Waiting for your signature or your answer" without any alert, so it is there after two weeks too, and counts as open', t1.items.length === 1 && x.kind === 'settle' && ONE.groupOf('settle').key === 'say' && x.title === 'Invoice DEMO 7001: is it settled?' && x.open.url === '/?inv=' + A && ONE.arrange(t1.items).n === 1 && ONE.goesWhenSeen('settle') === false, x);
  var al = { id: 7, what: 'settle_confirm', subject: 'SETL:' + A, title: 'KTC Hub · Invoice DEMO 7001: is it settled?', body: 'b', url: '/?inv=' + A, at: new Date().toISOString() };
  check('with its alert it is still one line; nothing waits: no line; not known now: the alert stays, said as not known', ONE.thingsOf(Object.assign({}, base, { alerts: [al], settles: [{ id: A, no: '1', who: '', at: null }] }), Date.now()).items.length === 1 && ONE.thingsOf(Object.assign({}, base, { alerts: [al], settles: [] }), Date.now()).items.length === 0
    && (function () { var y = ONE.thingsOf(Object.assign({}, base, { alerts: [al], settles: null }), Date.now()); return y.items.length === 1 && y.items[0].unsure === true && y.lost.join() === 'settles' && ONE.lostWords(['settles']).indexOf('the invoices to confirm') >= 0; })());
  var srv = rd('src/lib/one-list-server.js'); check('the list asks for them only for whoever confirms them', /if \(!ctx \|\| ctx\.isSuperAdmin !== true\) \{ return undefined; \}/.test(srv) && /settles: got\[9\]/.test(srv));

  console.log('4. The box and the doors');
  var React = require('react'); global.React = React; var RS = require('react-dom/server'); var useState = React.useState; var Box = require('../src/components/InvoiceSettleBox.jsx');
  function box(info) { var first = true; React.useState = function (v) { if (first && v === null) { first = false; return useState(info); } return useState(v); }; try { return RS.renderToStaticMarkup(React.createElement(Box.default, { invoice: inv(A, 'DEMO 7001', 4200), open: 4200 })); } finally { React.useState = useState; } }
  var waitRow = { id: 'q1', action: 'settle', amount: 100, note: 'Agreed', actor_name: 'Hana Holder', created_at: '2026-12-30T10:00:00Z' };
  var b1 = box({ ok: true, can: true, confirms: true, waiting: waitRow, history: [] }); var b2 = box({ ok: true, can: true, confirms: false, waiting: Object.assign({ mine: true }, waitRow), history: [] }); var b3 = box({ ok: true, can: true, confirms: false, waiting: waitRow, history: [] });
  check('the super admin sees who asked, the amount, why, and the Confirm button', /data-settle-confirm/.test(b1) && /Confirm: it is settled/.test(b1) && /No, keep looking for this money/.test(b1) && /Hana Holder/.test(b1) && /\$100\.00/.test(b1) && /Agreed/.test(b1), b1.slice(0, 900));
  check('the person who asked sees that it waits and still counts as money to collect, and can take it back; another one has no button', !/data-settle-confirm/.test(b2) && /Waiting for the super admin to confirm/.test(b2) && /still counts as money to collect/.test(b2) && /Take it back/.test(b2) && !/<button/.test(b3));
  check('a lost answer is read back truthfully: it waits', /it waits for the super admin to confirm it/.test(Box.readBackResult('lost', { ok: true, can: true, settled: null, waiting: waitRow }, false).text));
  var page = rd('src/app/page.jsx'); var peek = rd('src/components/InvoicePeek.jsx');
  check('the alert, the phone and the list open the same window: that invoice, the question on top, nothing over it', /match\(INVOICE_LINK\)/.test(page) && /\(tkt\|wire\|chat\|meet\|inv\)=/.test(page) && /\(tkt\|wire\|chat\|meet\|inv\)=/.test(rd('src/components/PhoneAlerts.jsx')) && /settleFirst onClose/.test(page) && /nowOpen\('invoice', invoiceAsked\)/.test(page) && /props\.settleFirst && <div/.test(peek) && /'setup', 'invoice'\]/.test(rd('src/components/OneList.jsx')));
  check('the invoice window behind the box does not call it settled while it waits', rd('src/components/AccountingInvoicesTab.jsx').indexOf('settled_at: (j && j.settled_at) || null') > 0);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); if (fail) { process.exitCode = 1; }
})().catch(function (e) { console.log('  ✗ crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
