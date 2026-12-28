// v55.83-ALP — a small Hub for the tests: the real boxes, mounted by the page's OWN lines, and opened through the page's OWN doors. The lines
// are cut out of src/app/page.jsx as they stand there (nothing is copied by hand), so a door that forgets to say what is open fails here.
// Around them: four plain screens (Home, Tickets, Accounting, Sales) with the page's own ways back. pretendHub() answers like the Hub's
// server, with invented people. Used by test-open-stays-open.cjs and by the browser pages of the same check.
function source(page) {
  var p = page.split('\r\n').join('\n');
  var cut = function (from, to) {
    var a = p.indexOf(from); if (a < 0 || p.indexOf(from, a + 1) >= 0) { throw new Error('page.jsx: not there once: ' + from.slice(0, 70)); }
    var b = p.indexOf(to, a); if (b < 0) { throw new Error('page.jsx: no end: ' + to.slice(0, 70)); }
    return p.slice(a, b);
  };
  var closed = p.slice(p.indexOf('onTicketModalClosed={() => {') + 'onTicketModalClosed={'.length); closed = closed.slice(0, closed.indexOf('\n          }} />') + 12);
  var imports = p.split('\n').filter(function (l) { return /^import .*'\.\.\/(components\/(OneList|MeetingBox|ChatEvent|TeamMessagePopup|HubChats|TicketLists|OpenLists|WaitStrip|PhoneAlerts)|lib\/(hub-fetch|et-time|team-messages|ticket-reminders|open-lists|now-open))'/.test(l); }).join('\n').split("'../").join("'../src/");
  return "import React, { useState, useEffect, useRef } from 'react';\n" + imports + "\n" + [
    'const nothing = () => {};',
    'export default function SmallHub({ me, teamUsers, team, invoices, dbInsert }) {',
    "  const userProfile = me ? { id: me, role: 'user' } : null; const isSuperAdmin = false, alertsOwner = false, modulePerms = {}, newFrameOn = true;",
    "  const [tab, setTab] = useState('dashboard'); const [sidebarOpen, setSidebarOpen] = useState(false); const [acctDeepLink, setAcctDeepLink] = useState(null); const [acctReturn, setAcctReturn] = useState(null);",
    '  const [frameAcctSub, setFrameAcctSub] = useState(null); const [openTicketId, setOpenTicketId] = useState(null); const [selectedInvoice, setSelectedInvoice] = useState(null); const [returnToTabAfterTicket, setReturnToTabAfterTicket] = useState(null);',
    '  const [announcementAcks, setAnnouncementAcks] = useState([]); const announcements = team || []; const annPutOff = useRef({}); const toast = { success: nothing, error: nothing };',
    "  const visibleTabs = [{ id: 'calendar' }]; const accountingScreenVisible = () => false; const InvoicePeek = () => null; const showEveryMessage = nothing, setTabLoading = nothing, setQuery = nothing, setCustomerFilter = nothing, setSelectedCustomer = nothing, setSelectedDebtor = nothing, setDrillType = nothing, setTreasuryDrill = nothing, setSelectedMonth = nothing, setMode = nothing, setDf = nothing, setDt = nothing;",
    cut('  const [feedReturn, setFeedReturn] = useState(null);', '  // v55.83-A.6.13 (Max May 14 2026) — when user clicks a ticket from'),
    cut('  const navigate = (t, opts) => {', '  // Full dashboard is read access.'),
    cut('  const [askFrameSub, setAskFrameSub] = useState(null);', '  // v55.83-AIC.1 — the phone opened the Hub at a record link'),
    '  const ticketClosed = ' + closed + ';',
    "  const [ticket, setTicket] = useState(null); useEffect(() => { if (openTicketId) { setTicket(openTicketId); setOpenTicketId(null); } }, [openTicketId]);",
    '  return (<div data-small-hub={tab}>',
    '    <div data-top-bar="1" className="sticky top-0 z-[101] border-b border-zinc-800" style={{ background: \'#0a0a0a\' }}>',
    '      <div style={{ height: 56, display: \'flex\', alignItems: \'center\', padding: \'0 16px\', color: \'#e4e4e7\', fontWeight: 700 }}>NEXTTRADE HUB</div>',
    cut('        <WaitStrip place="page" />', '\n      </div>'),
    '    </div>',
    '    <main id="main" style={{ padding: 16, color: \'#e4e4e7\', fontFamily: "Inter, \'Segoe UI\', system-ui, sans-serif" }}>',
    "      {tab === 'dashboard' ? " + cut('<OneListHome ackCall', '</OneListHome>').replace(/<PhoneAlertsFeed[^\n]*/, '<p data-old-feed="1">Phone alerts</p>').replace(/\{\/\*[^\n]*\*\/\}/, '') + "</OneListHome> : null}",
    "      {tab === 'dashboard' ? <h1 data-screen=\"home\" style={{ fontSize: 21, fontWeight: 700 }}>Home</h1>",
    "        : tab === 'tickets' ? <div data-screen=\"ticket\" data-what={ticket || ''}><Back onClick={() => { setTicket(null); ticketClosed(); }}>← Back</Back><h1 style={{ fontSize: 21, fontWeight: 700 }}>{ticket ? 'Ticket T-0142' : 'Tickets'}</h1><Lines /></div>",
    "        : tab === 'accounting' ? <div data-screen=\"accounting\" data-what={JSON.stringify(acctDeepLink)}>{acctReturn ? <Back onClick={returnFromAccounting}>← Back to {acctReturn.label}</Back> : null}<h1 style={{ fontSize: 21, fontWeight: 700 }}>{acctDeepLink && acctDeepLink.sub === 'orders' ? 'Order 1899' : 'Accounting'}</h1><Lines /></div>",
    "        : <div data-screen={tab} data-what={selectedInvoice ? selectedInvoice.id : ''}>{feedReturn ? <Back onClick={returnToFeed}>← Back to the list</Back> : null}<h1 style={{ fontSize: 21, fontWeight: 700 }}>{selectedInvoice ? 'Invoice ' + selectedInvoice.order_number : tab}</h1><Lines /></div>}",
    "      <button data-do=\"menu-bills\" onClick={() => navigate('accounting')}>Menu: Bills</button> <button data-do=\"menu-customers\" onClick={() => navigate('customers')}>Menu: Customers</button> <button data-do=\"menu-home\" onClick={() => navigate('dashboard')}>Menu: Home</button>",
    '    </main>',
    cut('      <TeamMessagePopup\n', '      {/* v55.83-AHY — who acknowledged each team message (read only)'),
    '      ' + cut('<PhoneAlerts open={phoneAlertsOpen}', '\n\n      {/* Global Search Modal */}').replace('open={phoneAlertsOpen}', 'open={false}').replace('setPhoneAlertsOpen(false)', 'nothing()').replace('setPhoneAlertsOpen(true)', 'nothing()'),
    '  </div>);',
    '}',
    "function Back({ onClick, children }) { return <button data-do=\"back\" onClick={onClick} style={{ minHeight: 44, padding: '0 14px', margin: '0 0 12px', background: '#000', color: '#f5b800', border: '1px solid #f5b800', borderRadius: 2, fontWeight: 700 }}>{children}</button>; }",
    "function Lines() { return <div style={{ margin: '12px 0' }}>{[1, 2, 3, 4, 5, 6].map(i => <div key={i} style={{ borderTop: '1px solid #1c2530', padding: '12px 0', color: '#c9d2dc', fontSize: 14 }}>Line {i} of this record</div>)}</div>; }",
  ].join('\n') + '\n';
}

// The pretend server. now() = the clock of the check. Everything that waits for "me" (Sam), of every kind.
function pretendHub(now) {
  var u = function (n) { return '00000000-0000-4000-8000-0000000000' + n; };
  var ME = u('01'), DANA = u('02'), LEE = u('03'), KIM = u('04'), C1 = u('11'), C2 = u('12'), C3 = u('13'), AG = u('21'), TKT = u('31'), MEET = u('41');
  var iso = function (ms) { return new Date(ms).toISOString(); }; var t0 = now(); var ago = function (min) { return iso(t0 - min * 60000); };
  var calls = [];
  var alert = function (id, what, subject, title, body, url, min) { return { id: id, what: what, subject: subject, title: 'KTC Hub · ' + title, body: body, url: url, at: ago(min), times: 1, devices: 2, delivered: 2, on: ['iPhone', 'computer'], opened_at: null, done_at: null, done_how: '' }; };
  var hub = {
    ME: ME, DANA: DANA, LEE: LEE, C1: C1, C2: C2, C3: C3, AG: AG, TKT: TKT, MEET: MEET, calls: calls, alert: alert, ago: ago,
    users: [{ id: ME, name: 'Sam', active: true }, { id: DANA, name: 'Dana', active: true }, { id: LEE, name: 'Lee', active: true }, { id: KIM, name: 'Kim', active: true }],
    team: [{ id: 'm1', title: 'New holiday calendar', body: 'Please look at the days for January.', priority: 'normal', posted_by: DANA, target_user: null, active: true, created_at: ago(200) }],
    chats: [{ id: C1, people: [ME, DANA], subject: 'Release 1002-9001, count' }, { id: C2, people: [ME, LEE, DANA], subject: 'Truck list for Friday' }, { id: C3, people: [ME, KIM], subject: 'Office keys' }],
    boxes: [{ id: 33, chat: C2, from: LEE, at: ago(50), start: 'Please check the truck list before Friday.' }, { id: 32, chat: C1, from: DANA, at: ago(20), start: 'Can you call me about it?' }, { id: 31, chat: C1, from: DANA, at: ago(30), start: '12 pallets are missing on the floor count.' }],
    alerts: [alert(9, 'order_released', 'ORDER:1899', 'Order 1899 was released', 'Ask the trucker for a pick-up day.', '/?order=1899', 15), alert(8, 'tickets_late', 'DAILY:late', '2 of your tickets are late', 'The oldest is 6 days late.', '/?tickets=late', 100),
      alert(7, 'open_list', 'DAILY:egypt', '1 Egypt invoice has no transaction', 'Attach the transaction.', '/?list=egypt', 101), alert(6, 'ticket_assigned', 'TKT:' + TKT, 'A ticket is assigned to you', 'T-0142 · from Dana', '/?tkt=' + TKT, 102)],
    asks: [{ id: AG, number: 15, chat: C2, by: LEE, at: ago(120), subject: 'Holiday cover for the office', words: 'Lee covers December 28 and 29. Sam covers December 30.', belongs: '', people: [LEE, ME], state: 'waiting', waiting: [ME], newer: null, newerId: null, replaces: null, replacesId: null, answers: [{ person_id: LEE, answer: 'agreed', note: '', at: ago(120) }], left: [], names: {} }],
    event: { id: MEET, title: 'Year-end call with the warehouse', event_type: 'meeting', event_date: '2026-12-28', event_time: '10:20:00', end_time: '10:50:00', attendees: [ME, DANA], created_by: DANA, declined_by: [], description: '' },
  };
  hub.users.forEach(function (x) { hub.asks[0].names[x.id] = x.name; });
  var chatOf = function (id) { return hub.chats.filter(function (c) { return c.id === id; })[0]; };
  var lineOf = function (b) { return { id: b.id, chat_id: b.chat, person_id: b.from, kind: 'text', body: b.start, at: b.at }; };
  hub.read = {}; hub.lines = hub.boxes.map(lineOf);
  hub.say = function (id, chat, from, words) { var b = { id: id, chat: chat, from: from, at: iso(now()), start: words }; hub.boxes = [b].concat(hub.boxes); hub.lines.push(lineOf(b)); };
  var due = function () { return hub.boxes.filter(function (b) { return !(hub.read[b.chat] >= b.id); }); };
  // v55.83-ALX — /api/one-list: off for everybody, unless the check gives hub.facts (what thingsOf of one-list.js wants); hub.list = the switch
  hub.list = { state: 'off', later: 0 };
  var oneList = function (b) {
    if (b.action === 'old' || b.action === 'new') { hub.list.state = b.action === 'old' ? 'may' : 'on'; return { ok: true, state: hub.list.state }; }
    if (b.action === 'later') { hub.list.later = now() + 1800000; return { ok: true, later: hub.list.later, now: now() }; }
    if (b.action === 'people' || b.action === 'give') { if (b.action === 'give') { hub.given = (hub.given || {}); hub.given[b.person] = b.on; } return { ok: true, people: hub.users.map(function (u) { return { id: u.id, name: u.name, state: (hub.given || {})[u.id] ? 'on' : 'off' }; }) }; }
    var j = { ok: true, state: hub.list.state, later: hub.list.later, now: now() };
    if (b.action === 'list' && j.state === 'on') { if (hub.listFault) { return { ok: false, error: 'This could not be read right now. Try again.' }; } var t = require('../../src/lib/one-list.js').thingsOf(hub.facts(), now()); j.things = t.items; j.asleep = t.asleep; j.lost = t.lost; }
    return j;
  };
  hub.answer = function (url, b) {
    if (url === '/api/one-list') { calls.push(Object.assign({ url: url }, b)); return oneList(b); }
    calls.push(Object.assign({ url: url }, b)); var action = b && b.action;
    if (url === '/api/phone-alerts') { if (action === 'alert_opened') { hub.alerts = hub.alerts.map(function (a) { return a.id === b.id ? Object.assign({}, a, { opened_at: iso(now()), done_at: iso(now()), done_how: 'Opened in the Hub' }) : a; }); } return action === 'my_alerts' ? { ok: true, now: now(), list: hub.alerts } : { ok: true }; }
    if (url === '/api/ticket-lists') { return { ok: true, list: b.list, who: '', today: '2026-12-28', rows: hub.tickets !== undefined ? hub.tickets : [{ id: TKT, number: 'T-0142', title: 'Call the trucker about the pick-up', due: '2026-12-22', days: 6 }, { id: u('32'), number: 'T-0139', title: 'Send the packing list', due: '2026-12-26', days: 2 }] }; }
    if (url === '/api/open-lists') { return { ok: true, list: b.list, title: '1 Egypt invoice has no transaction', rows: [{ id: 'r1', kind: 'invoice', open: 'inv1', number: 'INV 9001', title: 'Invoice 9001', what: 'Attach the transaction', at: ago(4000) }] }; }
    if (url === '/api/meeting-checkin') { return { ok: true, participants: b.action === 'checkin' ? [ME] : [] }; }
    if (action === 'event_from') { return { ok: true, from: null }; }
    var c = chatOf(b.id); var rows = due();
    if (action === 'list') { return { ok: true, ready: true, more: true, now: now(), waiting: rows.length, asks: hub.asks, boxes: rows.map(function (x) { var k = chatOf(x.chat); return Object.assign({ cut: false, group: k.people.length > 2, subject: k.subject }, x); }),
      list: hub.chats.map(function (k) { var n = rows.filter(function (x) { return x.chat === k.id; }); var l = hub.lines.filter(function (x) { return x.chat_id === k.id; }).pop(); return { id: k.id, open: true, people: k.people, about: false, subject: k.subject, started_by: DANA, closed_at: null, last_line_at: l ? l.at : ago(3000), last: l ? { person_id: l.person_id, kind: 'text', text: l.body, at: l.at } : null, fresh: n.length, read_line_id: 0, news: n.length ? { n: n.length, top: n[0].id } : null, fate: null }; }) }; }
    if (action === 'open' || action === 'look') { if (action === 'open' || b.read) { hub.read[b.id] = 9999; } return { ok: true, chat: Object.assign({ started_by: DANA, closed_at: null }, c), members: c.people.map(function (p) { return { chat_id: c.id, person_id: p, read_line_id: 0, read_at: null }; }), lines: hub.lines.filter(function (l) { return l.chat_id === c.id && l.id > (b.after || 0); }).sort(function (x, y) { return x.id - y.id; }), more: false, about: null, marks: [] }; }
    if (action === 'ack') { hub.boxes = hub.boxes.filter(function (x) { return x.id !== b.line; }); return { ok: true, already: false }; }
    if (action === 'agree' || action === 'answer' || action === 'agree_answer') { hub.asks = []; return { ok: true, agreement: null }; }
    if (action === 'agreements') { return { ok: true, list: hub.asks, more: false }; }
    return { ok: true };
  };
  return hub;
}
module.exports = { source: source, pretendHub: pretendHub };
