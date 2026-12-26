// v55.83-AKM — a message from the page of an order, Acknowledge inside a conversation, and shipments in a wrong status.
// Max 26 Dec 2026: "I should have option to open a message. With title of this shipment as subject that I can update. But the message has the
// issues stated in body automatically ... Should start with Please advise on this matter" · "Out of ordinary should include when shipments are
// in wrong status and take me to the page that shows order stage and what is missing" · "Make sure I continue to see the other matters in out
// of ordinary exactly like before". REAL code, invented orders and people, no network.   node __tests__/test-order-message.js
var path = require('path'), fs = require('fs'); var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register')); require.extensions['.css'] = function (m) { m.exports = {}; };
var pass = 0, bad = 0; function check(n, ok, i) { if (ok) { pass++; } else { bad++; } console.log((ok ? '  ✓ ' : '  ✗ ') + n + (ok ? '' : '  → ' + JSON.stringify(i === undefined ? '' : i).slice(0, 600))); }
function rd(f) { return fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'); }
var OM = require('../src/lib/order-message'), CH = require('../src/lib/chats'), SW = require('../src/lib/order-status-watch'), OP = require('../src/lib/order-point'), AP = require('../src/lib/alert-point'), MD = require('../src/lib/myday-super');

console.log('1. the message of an order');
var R = { id: 9301, release_number: '1002-9301', customer: 'Example Customer', country: 'Ghana', stage: 'preload', stage_label: 'Pre-load Ready', scheduled: '2026-12-03 08:00:00', outstanding: ['Deposit'], next_action: 'Collect the deposit' };
var point = { key: 'in_process', say: 'This order has a load date, but it is not in Shipping In Process.', state: 'open', still: [{ label: 'Sailing Date' }, { label: 'Trucker Name' }], steps: [], parts: [] };
var m = OM.orderMessage({ report: R, point: point, when: 'It was due Thu, Dec 24, 10:00 AM.', load: SW.loadWords(R.scheduled), late: true });
check('the words, exactly', m.text === 'Please advise on this matter.\n\nOrder 1002-9301 · Example Customer · Ghana\nStatus now: Pre-load Ready. Load date: Dec 3, 2026 8:00 AM.\n\nThe load date has passed, but the order is not marked Shipped.\nThis order has a load date, but it is not in Shipping In Process. It was due Thu, Dec 24, 10:00 AM.\n\nStill missing (2):\n- Sailing Date\n- Trucker Name\n\nOpen the order: https://hub.ktcus.com/?order=9301', m.text);
check('the shipment is the subject, and it is kept apart from any other new conversation', m.subject === 'Order 1002-9301 · Example Customer' && m.slot === 'order:9301', m);
check('without an alert: what the order itself still needs', /Next step: Collect the deposit\.\n\nStill missing \(1\):\n- Deposit\n/.test(OM.orderMessage({ report: R }).text));
check('an alert that is finished leaves no issue in it', !/Still missing|not in Shipping/.test(OM.orderMessage({ report: R, point: Object.assign({}, point, { state: 'done' }) }).text));
check('"not marked Shipped" is said once', (OM.orderMessage({ report: R, point: Object.assign({}, point, { key: 'shipped', say: 'It is not marked Shipped.' }), late: true }).text.match(/not marked Shipped/g) || []).length === 1);
var long = OM.orderMessage({ report: Object.assign({}, R, { customer: 'Very long name '.repeat(20) }), point: Object.assign({}, point, { still: Array.from({ length: 80 }, function (_, i) { return { label: 'A box with quite a long name, number ' + i }; }) }) });
check('a very long list: it fits, there is room to add words, and the link is whole', long.text.length <= CH.CHAT_LINE_MAX - 300 && /- and \d+ more, on the order itself/.test(long.text) && /\?order=9301$/.test(long.text) && long.subject.length <= CH.CHAT_SUBJECT_MAX, [long.text.length, long.subject]);

console.log('2. the link inside a message');
check('the words and the door', JSON.stringify(CH.linkParts('Look\nOpen the order: https://hub.ktcus.com/?order=9301')) === '[{"text":"Look\\n"},{"order":"9301"}]');
check('no link: the words as they are', JSON.stringify(CH.linkParts('Order 9301')) === '[{"text":"Order 9301"}]' && CH.linkParts('').length === 1);
check('another site, another kind of link, something behind the number: only words', ['https://hub.ktcus.com.evil.test/?order=9301', 'https://evil.test/?order=9301', 'http://hub.ktcus.com/?order=9301', 'https://hub.ktcus.com/?wire=9301', 'https://hub.ktcus.com/?order=9301&x=1', 'https://hub.ktcus.com/?order=0'].every(function (u) { return CH.linkParts(u).every(function (x) { return !x.order; }); }));

console.log('3. Acknowledge inside the conversation');
var ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; var l = function (id, who, kind) { return { id: id, person_id: who, kind: kind || 'text', body: 'x' }; };
check('the newest message I did not answer; none after my own words', CH.toAck([l(1, SAM), l(2, SAM)], [], ME).line.id === 2 && CH.toAck([l(1, SAM), l(2, ME)], [], ME) === null && CH.toAck([l(1, SAM), l(2, ME), l(3, SAM)], [], ME).line.id === 3 && CH.toAck([l(1, SAM), l(2, ME, 'agreed')], [], ME) === null && CH.toAck([], [], ME) === null);
var mark = function (who, n) { return { kind: 'acked', person_id: who, line: n, at: '2026-12-28T15:00:00Z' }; };
check('acknowledged: it says so, with the time; a newer message asks again; somebody else\'s mark is not mine', CH.toAck([l(1, SAM)], [mark(ME, 1)], ME).acked === true && CH.toAck([l(1, SAM), l(2, SAM)], [mark(ME, 1)], ME).acked === false && CH.toAck([l(1, SAM)], [mark(SAM, 1)], ME).acked === false);

console.log('4. shipments in a wrong status');
var now = Date.parse('2026-12-26T15:00:00Z'); var row = function (id, stage, sch, x) { return Object.assign({ id: id, stage: stage, stage_label: stage, scheduled: sch, release_number: '1002-' + id, customer: 'C' + id, outstanding: [] }, x); };
var rows = [row(1, 'preload', '2026-12-03 08:00:00'), row(2, 'shipping_in_process', '2026-12-26 09:00:00'), row(3, 'shipping_in_process', '2026-12-26 11:00:00'), row(4, 'pending', '2026-12-28 09:00:00'), row(5, 'shipping_in_process', ''), row(6, 'pending', ''), row(7, 'shipped', '2026-12-01 09:00:00'), row(8, 'closed', '2026-12-01 09:00:00'), row(9, 'cancelled', '2026-12-01 09:00:00'), row(10, 'shipping_in_process', '2026-12-26 00:00:00'), row(11, 'shipping_in_process', '2026-12-25')];
var w = SW.wrongStatus(rows, now, 'nextrade-live'); var by = {}; w.forEach(function (x) { by[x.id] = x.kind + ':' + x.point; });
check('late by the hour, late by the day, not in process, no load date; what ships today, waits without a date, shipped or was cancelled is left out', JSON.stringify(by) === JSON.stringify({ 1: 'late_not_shipped:in_process', 2: 'late_not_shipped:shipped', 4: 'not_in_process:in_process', 5: 'no_load_date:load_date', 11: 'late_not_shipped:shipped' }), by);
check('every line can be opened: its point is one the order page knows', w.every(function (x) { return OP.pointNow(x.point, Object.assign({ next_move: null }, rows[x.id - 1])) && AP.pointHow(x.point); }));
check('the load date is typed now, or the order moved on: that page says it is done', OP.pointNow('load_date', row(5, 'shipping_in_process', '2026-12-29 09:00:00')).state === 'done' && OP.pointNow('load_date', row(5, 'shipped', '')).state === 'done' && OP.pointNow('load_date', row(5, 'shipping_in_process', '')).state === 'open');

console.log('5. the other matters stay exactly as they were');
var lib = rd('src/lib/myday-super.js'), scr = rd('src/components/MyDaySuperTab.jsx');
check('bills and invoices are grouped from the watch answer alone; shipments are grouped on their own', scr.indexOf('var cards = data ? mydayCards(data, period, todayStr()) : null;') > 0 && scr.indexOf("mydayCards({ findings: wrongStatus(ships.rows, ships.at, ships.source), decisions: data.decisions }, 'all', todayStr())") > 0 && scr.indexOf('{cards && Section({ biz: \'US\' })}\n      {cards && Section({ biz: \'EG\' })}') > 0 && !/order/.test(lib.slice(lib.indexOf('export function mydayCards')).replace(/var order = \[\]|order\.(push|forEach)|ordered/g, '')));
var watch = { findings: [{ area: 'bill', severity: 'high', kind: 'overpaid', id: 'b', who: 'V', ref: 'T', date: '2026-12-20', amount: 5, title: 't', detail: 'd' }], flagged_bills: [], decisions: {} };
var ship = MD.mydayCards({ findings: w }, 'all', '2026-12-26');
check('the counts of the one do not touch the other', MD.mydayCards(watch, '30', '2026-12-26').sev.high === 1 && ship.sev.high === 3 && ship.US.map(function (c) { return c.count; }).join() === '3,1,1' && ship.US[0].title === '3 shipments are past the load date, but not marked Shipped', ship.US.map(function (c) { return c.title; }));
var key = MD.findingKey(w[0]); var dec = {}; dec[key] = { decision: 'confirmed' };
check('Confirm takes a line off; a new load date brings the shipment back', MD.mydayCards({ findings: w, decisions: dec }, 'all', '2026-12-26').confirmed.US.length === 1 && MD.findingKey(Object.assign({}, w[0], { date: '2026-12-20 08:00:00' })) !== key);

console.log('6. the wiring');
var tab = rd('src/components/OrderMonitorTab.jsx'), hc = rd('src/components/HubChats.jsx'), page = rd('src/app/page.jsx');
check('no comparison of the warehouse copy before the first list is here (the false "another warehouse copy")', tab.indexOf('if (st.stop || st.running || st.source === null) { return; }') > 0);
check('the button is on the page of the order, and nothing is sent by it', tab.indexOf('data-order-alone="message" onClick={p.onMessage}') > 0 && tab.indexOf('openNewMessage(orderMessage({ report: r, point: point,') > 0 && !/openNewMessage[\s\S]{0,500}action: '/.test(hc.slice(hc.indexOf('export function openNewMessage'))));
check('Messages opens the order through the page; Back returns to Out of the ordinary', page.indexOf("onOrder={(id) => openRecordAlert('order', id)}") > 0 && page.indexOf("setAcctReturn({ tab: info?.back?.tab || 'dashboard', y: y0, label: info?.back?.label || 'your work feed',") > 0);
console.log(pass + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
