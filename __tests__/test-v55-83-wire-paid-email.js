// Bills-paid email (Max 8 Dec 2026: "Yes, build it" — by hand, the vendor's email on file or typed in, all wires).
// 1. The draft lists every bill of that vendor (bill #, release #, date, amount) and the right total; one email per vendor.
// 2. Addresses are checked; the server refuses anything it should (no address, bad address, bills not on the wire, unknown wire).
// 3. Nothing is sent by itself: the only send is the person's ✉ Send button; the server sends only on action 'send'.
// 4. The server checks the bills really belong to that wire, follows the payroll rule, and writes each email on every bill.
// 5. The box is on all four wire screens: Wires (prepared, once sent), bank wire detail, the wire quick view, RTM Wires.
// 6. Readable: the box is a white hub-light panel with dark text (light-box contrast rule).
// Run: node __tests__/test-v55-83-wire-paid-email.js
var fs = require('fs'); var path = require('path');
var R = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
function loadEsm(src) {
  var names = [];
  var cjs = src.replace(/^import[^\n]*\n/gm, '')
    .replace(/export function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'function ' + n; })
    .replace(/export (?:var|const|let) ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'var ' + n; });
  cjs += '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};';
  var mod = { exports: {} }; new Function('module', 'exports', cjs)(mod, mod.exports); return mod.exports; // eslint-disable-line no-new-func
}
var E = loadEsm(R('src/lib/wire-paid-email.js'));
var B1 = '11111111-1111-4111-8111-111111111111', B2 = '22222222-2222-4222-8222-222222222222', B3 = '33333333-3333-4333-8333-333333333333';

// ── 1. grouping + the draft ──
var lines = [
  { bill_id: B1, vendor_name: 'Sample Trucking, LLC', bill_number: 'ST-100', release_number: '1002-000111', bill_date: '2026-11-02', amount: 1200.5 },
  { bill_id: B2, vendor_name: 'Other Freight Co', bill_number: 'OF-9', release_number: '', bill_date: '2026-11-05', amount: 300 },
  { bill_id: B3, vendor_name: 'sample trucking', bill_number: 'ST-101', release_number: '1002-000112', bill_date: '2026-11-03', amount: 99.5 },
];
var G = E.groupPaidLines(lines);
ok(G.length === 2, 'two vendors → two emails (got ' + G.length + ')');
ok(G[0].lines.length === 2 && G[0].total === 1300, '"Sample Trucking, LLC" and "sample trucking" are the same vendor: 2 bills, $1,300.00');
ok(G[1].vendor_name === 'Other Freight Co' && G[1].total === 300, 'second vendor alone, $300');
ok(E.groupPaidLines([{ vendor_name: 'X', amount: 5 }]).length === 0, 'a line without a bill id is never listed');
var M = E.buildPaidEmail({ date: '2026-12-01T10:00:00Z', reference: 'FW-777' }, G[0], 'KTC International');
ok(/Payment sent 2026-12-01 — \$1,300\.00 for 2 bills \(ref FW-777\)/.test(M.subject), 'subject: date, total, bill count, reference — ' + M.subject);
ok(M.body.indexOf('ST-100') >= 0 && M.body.indexOf('ST-101') >= 0 && M.body.indexOf('OF-9') < 0, 'body lists this vendor’s bills only');
ok(M.body.indexOf('1002-000111') >= 0 && M.body.indexOf('$1,200.50') >= 0 && M.body.indexOf('2026-11-02') >= 0, 'each bill: release #, date, amount paid');
ok(/Total paid: \$1,300\.00/.test(M.body), 'total paid line');
ok(/bank reference FW-777/.test(M.body) && /Thank you,\nKTC International$/.test(M.body), 'reference + signed KTC International');
var M2 = E.buildPaidEmail({ date: '', reference: '' }, G[1]);
ok(/for 1 bill$/.test(M2.subject) && M2.body.indexOf('—') >= 0, 'one bill, no date/reference/release still reads cleanly');

// ── 2. address + request checks ──
ok(E.isEmail('ap@vendor.com') && !E.isEmail('ap@vendor') && !E.isEmail('a b@x.com') && !E.isEmail(''), 'isEmail');
ok(JSON.stringify(E.splitEmails('A@x.com, b@y.com; a@x.com  c@z.org')) === '["a@x.com","b@y.com","c@z.org"]', 'splitEmails: comma / semicolon / space, de-duplicated, lower-case');
var good = { to: ['ap@vendor.com'], cc: [], subject: 's', body: 'b', bill_ids: [B1], wire: { kind: 'package', id: B2 } };
ok(E.paidEmailProblem(good) === '', 'a complete email passes');
ok(/Type the email/.test(E.paidEmailProblem(Object.assign({}, good, { to: [] }))), 'no address → refused');
ok(/not an email/.test(E.paidEmailProblem(Object.assign({}, good, { to: ['nope'] }))), 'bad address → refused');
ok(/not an email/.test(E.paidEmailProblem(Object.assign({}, good, { cc: ['bad cc'] }))), 'bad copy address → refused');
ok(/subject/.test(E.paidEmailProblem(Object.assign({}, good, { subject: ' ' }))), 'empty subject → refused');
ok(/bills/.test(E.paidEmailProblem(Object.assign({}, good, { bill_ids: [] }))), 'no bills → refused');
ok(/Which wire/.test(E.paidEmailProblem(Object.assign({}, good, { wire: { kind: 'other', id: 'x' } }))), 'unknown wire kind → refused');
ok(E.paidEmailProblem(Object.assign({}, good, { wire: { kind: 'rtm', id: B3 } })) === '' && E.paidEmailProblem(Object.assign({}, good, { wire: { kind: 'bank', id: 'tx-1' } })) === '', 'all three wire kinds accepted (Max: all wires)');

// ── 3 + 4. the server route ──
var api = R('src/app/api/accounting/wire-paid-email/route.js');
ok(/verifiedCaller\(req, body, createClient\)/.test(api), 'server: the verified signed-in person only');
ok(/\['suggest', 'send'\]\.indexOf\(body && body\.action\) < 0/.test(api), 'server: only suggest and send');
ok(/function billsOfWire/.test(api) && /wire_package_lines'\)\.select\('bill_id'\)\.eq\('package_id'/.test(api) && /vendor_bill_payments'\)\.select\('bill_id, voided'\)\.eq\('bank_transaction_id'/.test(api) && /rtm_wire_plans'\)\.select\('allocations/.test(api), 'server: reads the bills of the wire itself for all three kinds');
ok(/stray\.length\) \{ return fail\([^)]*not on this wire[^)]*, 409\)/.test(api.replace(/\n/g, ' ')),'server: a bill not on that wire → refused, nothing sent');
ok(/payrollFilteredDb\(raw, payroll\)/.test(api) && /bills\.length !== asked\.length\) \{ return fail\(/.test(api), 'server: payroll bills hidden from the person → refused');
ok(/wires\.view/.test(api) && /company\.rtm\.wires/.test(api) && /isSuperAdmin === true/.test(api), 'server: Wires rights (RTM Wires rights for an RTM wire), super admin always');
var sendAt = api.indexOf("api.resend.com/emails"); var suggestEnd = api.indexOf("return Response.json({ ok: true, suggestions");
ok(sendAt > suggestEnd && suggestEnd > 0, 'server: the email is sent only after the suggest branch has returned (suggest never sends)');
ok(/paidEmailProblem\(p\)/.test(api) && api.indexOf('paidEmailProblem(p)') < sendAt, 'server: checks the email before sending');
ok(/RESEND_API_KEY missing in Vercel\)\. Nothing was sent/.test(api), 'server: no email key → plain message, nothing sent');
ok(/if \(!res\.ok\) \{ return fail\('The email was NOT sent/.test(api) && api.indexOf("from('vendor_bill_events').insert(rows)") > api.indexOf('if (!res.ok)'), 'server: written on the bills only after the email service accepted it');
ok(/kind: 'wire_paid_email_sent', actor_id: who\.userId/.test(api), 'server: one history line per bill, by the signed-in person');
ok(/audit\(raw, who\.userId, 'wire_paid_email_sent'/.test(api), 'server: audit trail');
ok(!/\.delete\(/.test(api) && !/\.update\(/.test(api), 'server: deletes or changes nothing (add-only)');
ok(/vendor_contacts'\)\.select\('company_name, email, is_active'\)/.test(api) && /'email_ingested'/.test(api) && /Used for an earlier paid-email/.test(api), 'suggest: Vendor contacts + earlier paid-emails + the address a vendor emailed a bill from');
ok(/select\('id, name, email'\)/.test(api) && api.indexOf('full_name') < 0, 'users read by name/email (the real columns)');

// ── 3. the screen: only a person's click sends ──
var ui = R('src/components/WirePaidEmail.jsx');
ok((ui.match(/action: 'send'/g) || []).length === 1 && /function send\(\)/.test(ui) && /onClick=\{send\}/.test(ui), 'screen: one send call, only from the ✉ Send button');
ok(/useEffect\(load,/.test(ui) && /action: 'suggest'/.test(ui), 'screen: opening the wire only reads (suggest)');
ok(/Nothing is sent until you press Send/.test(ui) && /Cancel — send nothing/.test(ui), 'screen: says nothing is sent until Send');
ok(/No email on file for this vendor — type it in/.test(ui) && /On file:/.test(ui), 'screen: email on file to pick, or typed by hand');
ok(/Already sent/.test(ui), 'screen: shows what was already sent (who, when, to whom)');
ok(/className="hub-light rounded-xl p-3 mb-3" style=\{\{ background: '#ffffff'/.test(ui) && /color: INK/.test(ui), 'screen: white hub-light panel with dark text');
ok(/textarea value=\{draft\.body\}/.test(ui), 'screen: the text can be changed before sending');

// ── 5. on every wire screen ──
var pk = R('src/components/WirePackagesPanel.jsx');
ok(/import WirePaidEmail from '\.\/WirePaidEmail'/.test(pk) && /\{P\.sent && \(P\.raw_status === 'sent' \|\| P\.raw_status === 'attached'\) && <WirePaidEmail/.test(pk), 'Wires: prepared wire, once sent');
var wt = R('src/components/WiresTab.jsx');
ok(/import WirePaidEmail from '\.\/WirePaidEmail'/.test(wt) && /<WirePaidEmail userId=\{userProfile && userProfile\.id\} wire=\{\{ kind: 'bank'/.test(wt), 'Wires: money-out already in the bank');
var qv = R('src/components/WireQuickView.jsx');
ok(/import WirePaidEmail from '\.\/WirePaidEmail'/.test(qv) && /\(isPkg \? !!\(P && P\.sent\) : !!\(d && d\.wire\)\) && <WirePaidEmail/.test(qv), 'wire quick view (Bills, All Transactions, Wires)');
var rt = R('src/components/RtmWirePlans.jsx');
ok(/import WirePaidEmail from '\.\/WirePaidEmail'/.test(rt) && /\(p\.status === 'waiting' \|\| p\.status === 'linked'\) &&/.test(rt) && /kind: 'rtm', id: p\.id/.test(rt), 'RTM Wires: signed-off or linked wire');
ok(/bill_date: b \? b\.bill_date : ''/.test(R('src/lib/rtm-wire-plan-server.js')), 'RTM wire list carries the bill date');

// ── build ──
var page = R('src/app/page.jsx');
ok(/>v55\.83-A(E[X-Z]|[F-Z][A-Z])</.test(page), 'badge AEX or later');
ok(/version: 'v55\.83-A(E[X-Z]|[F-Z][A-Z])', date: '2026-12-08', title: 'Wires: email the vendor which bills a wire paid'/.test(R('src/components/WhatsNewWidget.jsx')), "What's New entry");
console.log((fail ? '✗' : '✓') + ' Bills-paid email on wires: ' + pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
