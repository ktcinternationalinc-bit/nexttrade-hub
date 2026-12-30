// v55.83-AHZ — phone alerts: the rules, with no browser and no database in them (so they can be tested and shared by the
// screen and the server route). An alert on the lock screen says only WHO sent a team message; the message itself is read in the Hub.
// SWC-safe: var + string concatenation only.
import { filterActiveUsers } from './active-users';
import { saysLinuxComputer } from './desktop-mode'; // v55.83-AMA
import { missingReasons } from './device-reason'; // v55.83-AMJ
import { CHAT_LINK, shownSubject, withTopic } from './chats'; // v55.83-AIH — <hub>/?chat=<conversation id> opens that conversation

export var PUSH_TABLE = 'hub_push_subscriptions';
export var PUSH_SUBJECT = 'https://hub.ktcus.com';
export var SEND_WINDOW_MS = 10 * 60 * 1000; // a team message can ring phones only in its first 10 minutes
export var MAX_DEVICES_PER_PERSON = 10;
export var ALERT_BODY_MAX = 300; // letters under the title (v55.83-ALH: 200 before the subject came on top); public/sw.js cuts at the same number

// the only places the Hub will ever send an alert to: Google (Android, Chrome), Apple (iPhone, iPad, Mac), Mozilla, Microsoft
var HOSTS = { 'fcm.googleapis.com': 1, 'updates.push.services.mozilla.com': 1 };
var HOST_ENDS = ['.push.apple.com', '.notify.windows.com', '.push.services.mozilla.com'];

export function pushEndpointOk(endpoint) {
  var s = String(endpoint || '');
  if (s.length < 20 || s.length > 2000) { return false; }
  var u;
  try { u = new URL(s); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) { return false; }
  var h = String(u.hostname || '').toLowerCase();
  if (HOSTS[h]) { return true; }
  for (var i = 0; i < HOST_ENDS.length; i++) {
    if (h.length > HOST_ENDS[i].length && h.lastIndexOf(HOST_ENDS[i]) === h.length - HOST_ENDS[i].length) { return true; }
  }
  return false;
}

// what the browser hands over when a person turns alerts on → { endpoint, p256dh, auth } or null when it is not a real one
export function cleanSubscription(raw) {
  if (!raw || typeof raw !== 'object') { return null; }
  var keys = raw.keys && typeof raw.keys === 'object' ? raw.keys : {};
  var endpoint = String(raw.endpoint || '');
  var p256dh = String(keys.p256dh || '').replace(/=+$/, '');
  var auth = String(keys.auth || '').replace(/=+$/, '');
  if (!pushEndpointOk(endpoint)) { return null; }
  if (!/^[A-Za-z0-9_-]{87}$/.test(p256dh) || p256dh.charAt(0) !== 'B') { return null; }
  if (!/^[A-Za-z0-9_-]{22}$/.test(auth)) { return null; }
  return { endpoint: endpoint, p256dh: p256dh, auth: auth };
}

// touch = the device itself says it is a touch device. An iPad in "desktop site" mode calls itself a Mac; with touch it is an iPad.
// v55.83-AMA: an Android phone in that mode calls itself a Linux computer. The device decides with desktop-mode.js before it says touch.
export function deviceLabel(ua, touch) {
  var s = String(ua || '');
  if (/iPhone/i.test(s)) { return 'iPhone'; }
  if (/iPad/i.test(s)) { return 'iPad'; }
  if (/Android/i.test(s)) { return /Mobile/i.test(s) ? 'Android phone' : 'Android tablet'; }
  if (/Windows/i.test(s)) { return 'Windows computer'; }
  if (/Macintosh|Mac OS X/i.test(s)) { return touch === true ? 'iPad' : 'Mac'; }
  if (touch === true && saysLinuxComputer(s)) { return 'Android phone'; }
  return 'Other device';
}

export function recentEnough(announcement, nowMs) {
  var t = announcement && announcement.created_at ? new Date(announcement.created_at).getTime() : NaN;
  if (!isFinite(t)) { return false; }
  var age = (nowMs || Date.now()) - t;
  return age > -60000 && age <= SEND_WINDOW_MS;
}

// whose phones ring for one team message: the one person it was sent to, or every active person except the sender
export function teamMessageRecipients(announcement, users) {
  if (!announcement || announcement.active === false) { return []; }
  if (announcement.target_user) { return [announcement.target_user]; }
  var out = [];
  var list = filterActiveUsers(users || []);
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].id && list[i].id !== announcement.posted_by) { out.push(list[i].id); }
  }
  return out;
}

// what the phone shows. Never the message itself: only who sent it.
export function teamMessagePush(announcement, senderName) {
  var a = announcement || {};
  var from = String(senderName || '').trim();
  var urgent = a.priority === 'urgent';
  return {
    kind: 'team_message',
    id: a.id || '',
    title: (urgent ? 'URGENT · ' : '') + 'KTC Hub · message' + (from ? ' from ' + from : ''),
    body: 'Open the Hub to read it and acknowledge.',
    tag: 'team-msg-' + (a.id || 'x'),
    urgent: urgent,
    url: '/',
  };
}

export function testPush() {
  return { kind: 'test', id: '', title: 'KTC Hub · test alert', body: 'Phone alerts work on this device.', tag: 'hub-test', urgent: false, url: '/' };
}

// ── v55.83-AIG — tickets and wires ring too. Max 20 Dec 2026, asked which other events should ring a phone and pop up on the screen:
// "1 and 2" (1 a ticket is assigned to someone or gets a reply, 2 a wire is waiting for a signature). The alert says the ticket or
// wire number and who did it: never the customer, an amount, the ticket's title or anything else a person typed.
export var UUID_TEXT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export var TICKET_LINK = new RegExp('^/\\?tkt=(' + UUID_TEXT + ')$', 'i'); // <hub>/?tkt=<ticket id> opens that ticket
export var WIRE_LINK = new RegExp('^/\\?wire=(' + UUID_TEXT + ')$', 'i'); // <hub>/?wire=<wire id> opens that wire
export var BILLS_LINK = /^\/\?bills=check$/i; // v55.83-AIJ — <hub>/?bills=check opens the bills that wait to be checked
export var ORDER_LINK = /^\/\?order=[1-9][0-9]{0,9}$/i; // a task alert: <hub>/?order=<number> opens that order in the Order Monitor
export var WORK_LINK = /^\/\?work=today$/i; // a task alert without an order: <hub>/?work=today opens My tasks
// v55.83-AJG — the four daily ticket lists (lib/ticket-reminders.js): <hub>/?tickets=late opens that list over any screen; of = the whole
// team, or the person whose list nobody opened. In the history: TKTS:<list>:<person or team>, one entry, always the newest.
export var TICKET_LISTS = { tickets_soon: 'soon', tickets_today: 'today', tickets_late: 'late', tickets_closed: 'closed' };
export var TICKETS_LINK = new RegExp('^/\\?tickets=(soon|today|late|closed)(?:&of=(team|' + UUID_TEXT + '))?$', 'i');
// v55.83-AKZ — the daily lists of work that is still open (lib/open-lists.js): <hub>/?list=egypt | bills | own_<the owner's own alert>.
// v55.83-ALI — and messages: the messages that wait for an answer of the person who opens it.
// In the history: DAILY:<list>, and OWN:<alert>:list for an own alert, one entry, always the newest.
// v55.83-AMQ — mine: everything that is open for the person who opens it, in one list (lib/one-list.js); bills_old: the older bills that are not validated.
export var OPEN_LISTS = { egypt_invoices: 'egypt', bills_new: 'bills', messages_wait: 'messages', my_items: 'mine' };
export var OPEN_LINK = /^\/\?list=(egypt|bills_old|bills|messages|mine|own_[a-z0-9]{6,12})$/i;
// v55.83-AKN — a person whose phone or computer does not get alerts yet (Max 26 Dec 2026: "gets alerts and instructions until he has
// downloaded in both places, and reminders to those who have not done in both places"): <hub>/?setup=both opens the steps.
export var SETUP_LINK = /^\/\?setup=both$/i;
export var MEET_LINK = new RegExp('^/\\?meet=(' + UUID_TEXT + ')$', 'i'); // v55.83-ALK — <hub>/?meet=<calendar entry id> opens that meeting alone
export var INVOICE_LINK = new RegExp('^/\\?inv=(' + UUID_TEXT + ')$', 'i'); // Max 30 Dec 2026 — <hub>/?inv=<invoice id> opens that invoice over any screen, its Settled question on top
export var CAL_LINK = /^\/\?cal=(hours|(?:off-)?\d{4}-\d{2}-\d{2})$/i; // v55.83-ALT — the calendar: the box of the hours, or a day (off- = my own days off)
export var TICKET_EVENT_MS = 10 * 60 * 1000; // a ticket rings only for something its sender did in the last 10 minutes
export var RING_AGAIN_MS = 2 * 60 * 1000; // the same alert about the same ticket rings the same person at most once in 2 minutes
export function isRecordId(v) { return new RegExp('^' + UUID_TEXT + '$', 'i').test(String(v || '')); }
export function personName(v) { return String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 40); }

// Whose phones ring for a ticket: the person it is assigned to and its helpers; for a reply also the person who opened it.
// Never the one who did it, and nobody for a private ticket (nobody else is on it). only = ring just these of them (a helper who
// was added now), when a list is given: an empty list then means nobody.
export function ticketPeople(ticket, actorId, what, only) {
  var t = ticket || {};
  if (t.is_private === true) { return []; }
  var out = [];
  var add = function (id) { if (typeof id === 'string' && isRecordId(id) && id !== actorId && out.indexOf(id) === -1) { out.push(id); } };
  add(t.assigned_to);
  var extra = [];
  try { extra = JSON.parse(t.additional_assignees || '[]'); } catch (e) { extra = []; }
  if (Array.isArray(extra)) { extra.forEach(add); }
  if (what === 'reply') { add(t.created_by); }
  if (Array.isArray(only)) { out = out.filter(function (id) { return only.indexOf(id) !== -1; }); }
  return out.slice(0, 30);
}

// what the phone shows for a ticket. what = 'assigned' | 'reply'
export function ticketPush(what, ticket, fromName) {
  var t = ticket || {};
  var id = String(t.id || '').toLowerCase();
  var num = /^TKT-[0-9]{1,8}$/.test(String(t.ticket_number || '')) ? String(t.ticket_number) : '';
  var from = personName(fromName);
  var reply = what === 'reply';
  return {
    kind: reply ? 'ticket_reply' : 'ticket_assigned',
    id: id,
    title: 'KTC Hub · ' + (num ? 'ticket ' + num : 'a ticket') + (reply ? ' has a new reply' : ' is assigned to you') + (from ? (reply ? ' from ' : ' by ') + from : ''),
    body: reply ? 'Open it to read the reply.' : 'Open it to read it and answer.',
    tag: 'tkt-' + (reply ? 'r-' : 'a-') + id,
    urgent: !reply && String(t.priority || '').toLowerCase() === 'critical', // only a Critical ticket is sent as urgent
    url: '/?tkt=' + id,
  };
}

// v55.83-AIJ — the same alert for a person who is not on the ticket but asked to be told (Set-up → Alerts & messages): it says who
// the ticket was given to instead of "is assigned to you". toName = the person who has the ticket.
export function ticketCopyPush(what, ticket, fromName, toName) {
  var p = ticketPush(what, ticket, fromName);
  if (what !== 'reply') {
    var from = personName(fromName); var to = personName(toName);
    p.title = p.title.replace(/ is assigned to you(?: by .*)?$/, '') + ' was given to ' + (to || 'someone') + (from ? ' by ' + from : '');
    p.body = 'Open it to read it.';
  }
  p.via = 'copy';
  return p;
}
// v55.83-AIJ — a ticket went past its due date. Only its number and the date.
export function ticketLatePush(ticket) {
  var p = ticketPush('assigned', ticket, '');
  var due = /^\d{4}-\d{2}-\d{2}/.test(String((ticket || {}).due_date || '')) ? String(ticket.due_date).substring(0, 10) : '';
  p.kind = 'ticket_late';
  p.title = p.title.replace(/ is assigned to you$/, '') + ' is past its due date';
  p.body = (due ? 'It was due on ' + due + '. ' : '') + 'Open it to answer or to set a new date.';
  p.tag = 'tkt-l-' + p.id; p.urgent = false;
  return p;
}
// v55.83-AIJ — bills wait to be checked: how many, never whose or how much.
export function billsPush(count) {
  var n = Math.max(1, Math.floor(Number(count) || 1));
  return { kind: 'bill_check', id: 'check', title: 'KTC Hub · ' + (n === 1 ? 'a new bill waits' : (n >= 200 ? '200 or more' : n) + ' new bills wait') + ' to be checked', body: 'Open the list to check ' + (n === 1 ? 'it.' : 'them.'), tag: 'bills-check', urgent: false, url: '/?bills=check' };
}
// A task of Tasks and rules: which order, payment or ticket number, which task, and until when. Never a customer or an amount.
// item = { task, line, label, name, start, by (ms) }; url = the record it opens, or My tasks; anything else = it is read on Home.
// It is named by the record and the moment its clock started, never by its words: two payments of one day are two alerts.
export function taskPush(kind, item, url, nowMs) {
  var x = item || {}; var by = Number(x.by) || 0; var late = kind === 'task_late';
  var when = by ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(by) : '';
  var what = personName(x.label) || 'A task'; var name = String(x.name || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().substring(0, 80);
  var task = String(x.task || 'task').substring(0, 36); var ref = String(x.line || '').split('|').slice(1).join('').toLowerCase().replace(/[^a-z0-9]+/g, '').substring(0, 33);
  var link = String(url || '');
  return { kind: kind, id: ref + ':' + (Number(x.start) || 0).toString(36) + ':' + task,
    title: 'KTC Hub · ' + what + (late ? ' is late' : kind === 'task_due_soon' ? ' is due soon' : ' has a new task'),
    body: name + (when ? (late ? '. It was due ' : '. Due ') + when + '.' : '.') + ' Open it to finish it.',
    tag: ('task-' + String(kind).substring(5, 7) + '-' + ref + '-' + task).substring(0, 60),
    urgent: false, url: ORDER_LINK.test(link) || TICKET_LINK.test(link) || BILLS_LINK.test(link) || WORK_LINK.test(link) ? link : '/' };
}
// v55.83-AIJ — nobody opened an alert in 2 hours: the same alert for the next person, and it says so (the alert was not opened; whether
// somebody saw the record by another road is not claimed).
export function passedPush(alert) {
  var a = alert || {}; var h = Number(a.hours) > 0 ? Number(a.hours) : 2; var why = 'Nobody opened this alert in ' + h + (h === 1 ? ' hour. ' : ' hours. ');
  var p = { kind: a.kind, id: a.id, title: String(a.title || 'KTC Hub').substring(0, 120), body: (why + String(a.body || '')).trim().substring(0, 200),
    tag: ('passed-' + String(a.kind || '') + '-' + String(a.id || '')).substring(0, 60), urgent: false, url: a.url || '/', via: 'passed' };
  if (Number(a.line) > 0) { p.line = Number(a.line); }
  if (a.inside) { p.inside = why + String(a.inside); }
  if (h !== 2) { p.hours = h; }
  return p;
}

// what the phone shows for a wire that waits for a signature. slot = 1 | 2; fromName = who signed first (slot 2)
export function wirePush(slot, pkg, fromName) {
  var p = pkg || {};
  var id = String(p.id || '').toLowerCase();
  var seq = Number(p.seq);
  var label = Number.isSafeInteger(seq) && seq > 0 ? 'wire WP-' + (seq < 10000 ? ('0000' + seq).slice(-4) : String(seq)) : 'a wire';
  var second = Number(slot) === 2;
  var from = personName(fromName);
  return {
    kind: second ? 'wire_sign_2' : 'wire_sign_1',
    id: id,
    title: 'KTC Hub · ' + label + ' waits for the ' + (second ? '2nd' : '1st') + ' signature',
    body: second ? 'Signed first' + (from ? ' by ' + from : '') + '. A different person signs second.' : 'It passed its check. Open it to check the bills and sign.',
    tag: 'wire-' + (second ? '2-' : '1-') + id,
    urgent: false,
    url: '/?wire=' + id,
  };
}

// which of the six screens the "Phone alerts" box shows on this device
//   not_ready  — the Hub side is not switched on yet        ios_install — iPhone / iPad: add the Hub to the Home Screen first
//   unsupported — this browser cannot show alerts            blocked     — the person blocked alerts for the Hub on this device
//   on / off   — alerts are on / off on this device
export function alertState(d) {
  var x = d || {};
  if (x.serverReady === false) { return 'not_ready'; }
  var can = !!x.hasSW && !!x.hasPush && !!x.hasNotification;
  // v55.83-AIC.2 (Max 20 Dec 2026: "It should know whether I have the app on my phone or not. That message keeps coming up, and I
  // already have it on my phone.") — phoneOn = the Hub's own record says a phone or tablet of this person already rings.
  if (x.isIos && !x.standalone && !can) { return x.phoneOn ? 'on_phone' : 'ios_install'; }
  if (x.isIos && !x.standalone && !x.subscribed) { return x.phoneOn ? 'on_phone' : 'ios_install'; }
  if (!can) { return x.phoneOn ? 'on_phone' : 'unsupported'; }
  if (x.permission === 'denied') { return 'blocked'; }
  if (x.permission === 'granted' && x.subscribed) { return 'on'; }
  return 'off';
}

// ---- Everyone reachable, always (Max 20 Dec 2026: "It shouldn't be a turn off" / "I don't think every alert goes out marked as urgent.
// It shouldn't.") ----
// Why a device line was switched off. Nothing is deleted: the line stays with its reason.
//   turned_off        the owner (super-admin) switched this device off        gone      the phone service says the address is dead
//   signed_out        the person pressed Sign out on that device               removed_by_owner   the owner removed it (a lost phone)
export var ENDED = { turnedOff: 'turned_off', gone: 'gone', signedOut: 'signed_out', removed: 'removed_by_owner' };
export var ENDED_WORDS = { turned_off: 'switched off', gone: 'no longer answers', signed_out: 'signed out', removed_by_owner: 'removed by the owner' };

// a device a person carries (a phone or a tablet), as opposed to a computer on a desk
export function isCarried(label) { return /iPhone|iPad|Android/i.test(String(label || '')); }

// v55.83-AKN — where alerts reach a person: on a phone (or tablet), on a computer. devices = the lines of that person that are on.
export function placesOn(devices) {
  var on = (devices || []).filter(function (s) { return s && s.active !== false; });
  return { phone: on.some(function (s) { return isCarried(s.device_label); }), computer: on.some(function (s) { return !isCarried(s.device_label); }) };
}
// the daily reminder: what is missing, and the steps behind it
export function setupPush(places) {
  var x = places || {}; // Max 26 Dec 2026: "Reminder should be in English and Arabic to download these alerts on phone and computer"
  var w = !x.phone && !x.computer ? ['Your phone and your computer do not get alerts yet', 'Download the KTC Hub on your phone, and turn on alerts on your computer.', 'نزّل KTC Hub على موبايلك، وشغّل التنبيهات على الكمبيوتر.']
    : !x.phone ? ['Your phone does not get alerts yet', 'Download the KTC Hub on your phone and turn on alerts there. Your computer is done.', 'نزّل KTC Hub على موبايلك وشغّل التنبيهات عليه. الكمبيوتر جاهز.']
      : ['Your computer does not get alerts yet', 'Turn on the KTC Hub alerts on your computer. Your phone is done.', 'شغّل تنبيهات KTC Hub على الكمبيوتر. الموبايل جاهز.'];
  return { kind: 'setup_both', title: 'KTC Hub · ' + w[0], body: w[1] + '\n' + w[2], tag: 'setup-both', urgent: false, url: '/?setup=both' };
}

// v55.83-AKO — a message nobody answered for 48 hours (answer-late-server.js): to the person who has to answer it, or (team) to that person's
// manager, who received it too. x = { id, chat, team, from, late, more, counts }. counts = the grade counts this message: only then it says so.
// Names, and the subject of the conversation (v55.83-ALH: x.subject, x.names, x.count, see topicLine in chats.js); never what was written.
export function answerLatePush(x) {
  var short = function (v) { return personName(v).substring(0, 20).trim(); };
  var from = short(x.from) || 'your team'; var late = (short(x.late) || 'Your team') + (x.more > 0 ? ' and ' + x.more + ' more' : '');
  var w = x.team ? ['Your team did not answer a message for 48 hours', late + ' did not answer a message from ' + from + '. You received it too.' + (x.counts ? ' It lowers your Quality grade.' : ''),
      'فريقك ما ردش على رسالة وصلتك كمان.' + (x.counts ? ' ده بيقلل درجة الجودة بتاعتك.' : '')]
    : ['You did not answer a message for 48 hours', 'A message from ' + from + ' still waits for your answer.' + (x.counts ? ' Until you answer, it lowers your Quality grade.' : ''),
      'فيه رسالة لسه مستنية ردك من 48 ساعة.' + (x.counts ? ' عدم الرد بيقلل درجة الجودة بتاعتك.' : '')];
  return withTopic({ kind: 'answer_late', id: x.id, title: 'KTC Hub · ' + w[0], body: w[1] + '\n' + w[2], tag: 'answer-' + x.id, urgent: false, url: '/?chat=' + String(x.chat).toLowerCase() }, short(x.from), x);
}

// Who can be reached. One line per active person, problems first:
//   reach 'none' (no device rings) → 'computer_only' (rings only on a desk) → 'phone' (a phone or tablet rings)
// devices = the lines that are on (never the address or the keys); lastEnded = the newest switched-off line, to say why nobody is reached.
export function reachList(users, subs, more) { // more (v55.83-AMJ) = { reports, opened, nowMs }: what the devices said, and the sign-ins, both by person
  var byUser = {};
  (subs || []).forEach(function (s) {
    if (!s || !s.user_id) { return; }
    if (!byUser[s.user_id]) { byUser[s.user_id] = []; }
    byUser[s.user_id].push(s);
  });
  var rank = { none: 0, computer_only: 1, phone: 2 };
  var out = filterActiveUsers(users || []).filter(function (u) { return u && u.id; }).map(function (u) {
    var lines = byUser[u.id] || [];
    var on = lines.filter(function (s) { return s.active === true; });
    var ended = lines.filter(function (s) { return s.active !== true && s.ended_at; })
      .sort(function (a, b) { return String(b.ended_at).localeCompare(String(a.ended_at)); })[0] || null;
    var carried = on.some(function (s) { return isCarried(s.device_label); });
    var row = {
      id: u.id, name: String(u.name || '').trim() || 'No name',
      reach: !on.length ? 'none' : (carried ? 'phone' : 'computer_only'),
      missing: (carried ? [] : ['phone']).concat(placesOn(on).computer ? [] : ['computer']), // v55.83-AKN: reminded every day until both are on
      devices: on.map(function (s) {
        return { id: s.id, label: s.device_label || 'Device', carried: isCarried(s.device_label), last_seen_at: s.last_seen_at || null, last_ok_at: s.last_ok_at || null, last_error_at: s.last_error_at || null };
      }).sort(function (a, b) { return String(b.last_seen_at || '').localeCompare(String(a.last_seen_at || '')); }),
      lastEnded: ended ? { label: ended.device_label || 'Device', reason: ended.ended_reason || '', at: ended.ended_at } : null,
    };
    if (more) {
      row.reasons = missingReasons(row.missing, (more.reports || {})[String(u.id).toLowerCase()], lines.filter(function (s) { return s.active !== true && s.ended_at; }).map(function (s) {
        return { label: s.device_label || '', reason: s.ended_reason || '', at: s.ended_at, carried: isCarried(s.device_label) };
      }), (more.opened || {})[String(u.id).toLowerCase()], more.nowMs);
    }
    return row;
  });
  out.sort(function (a, b) { return (rank[a.reach] - rank[b.reach]) || a.name.localeCompare(b.name); });
  return out;
}

export function reachCounts(list) {
  var c = { people: 0, phone: 0, computer_only: 0, none: 0 };
  (list || []).forEach(function (p) { c.people++; if (c[p.reach] !== undefined) { c[p.reach]++; } });
  return c;
}

// The bar that stays on a phone or tablet until alerts are on there ('none' = no bar). A computer never shows it: the Hub's own
// pop-up reaches a person at a desk. 'turn_on' is one tap; the others need steps, which the Phone alerts box shows.
export function gateState(d) {
  var x = d || {};
  if (!x.signedIn || !(x.isIos || x.isAndroid)) { return 'none'; }
  if (x.ownerOff) { return 'none'; } // the owner switched this device off: the bar does not ask the owner to undo it
  if (x.phoneOn) { return 'none'; } // v55.83-AIC.2: a phone of this person already rings, so the bar has nothing to ask for
  var s = alertState(x);
  if (s === 'on' || s === 'not_ready') { return 'none'; }
  return s === 'off' ? 'turn_on' : s;
}

// v55.83-AJK — the same demand on a computer. Max 24 Dec 2026: "specifically on the hub first, and then on the phone. But they have to
// do it on the hub. Requirement." gateState above asks only on a phone or tablet, and stops asking once a phone rings. A computer is
// asked for itself, whether a phone rings or not: 'none' | 'turn_on' (one press) | 'blocked' | 'unsupported'.
export var DESK_SLOW_MS = 8000; // the browser's own question did not come, or was not answered, this long after the press: "Later" is offered
export function deskGateState(d) {
  var x = d || {};
  if (!x.signedIn || x.isIos || x.isAndroid) { return 'none'; }
  if (x.ownerOff) { return 'none'; } // the owner switched this computer off: the box does not ask the owner to undo it
  var s = alertState(Object.assign({}, x, { phoneOn: false })); // this computer itself, whatever the phone does
  if (s === 'off') { return 'turn_on'; }
  return s === 'blocked' || s === 'unsupported' ? s : 'none'; // on, or the Hub cannot send alerts yet: nothing to ask
}

// may this person switch a device off? Only the owner. Everyone else: alerts stay on (signing out is the one thing that stops a device).
export function mayTurnOff(role) { return role === 'super_admin'; }

// v55.83-AIC.1 — the tapped alert's link, written down on the device by the alerts program (public/sw.js keepTap) and read by the Hub
// page. Max 20 Dec 2026, after tapping a real alert on his iPhone: "it took me just to the hub ... it should take me exactly to the
// information that I need". The two names below must stay the same as in public/sw.js.
export var TAP_STORE = 'ktc-hub-alert-tap-v1';
export var TAP_KEY = '/__ktc-hub-alert-tap';
export var TAP_GOOD_FOR_MS = 10 * 60 * 1000; // a tap is acted on for 10 minutes (time to sign in), never later
export var TAP_TWICE_MS = 15 * 1000; // the same link told twice within 15 seconds (the saved note and the message) opens once

// The Hub link inside a saved note, or '' when there is none worth opening: only a path of this Hub, only when the note is fresh.
export function tapLink(entry, nowMs) {
  if (!entry || typeof entry !== 'object') { return ''; }
  var url = entry.url; var at = Number(entry.at); var now = Number(nowMs);
  if (typeof url !== 'string' || url.length < 2 || url.length > 300 || url.charAt(0) !== '/' || url.charAt(1) === '/' || url.charAt(1) === String.fromCharCode(92)) { return ''; }
  if (!Number.isFinite(at) || !Number.isFinite(now)) { return ''; }
  var age = now - at;
  if (age < -60000 || age > TAP_GOOD_FOR_MS) { return ''; }
  return url;
}

// ── The iPhone opens the record by itself.
// An iPhone does not reliably tell the alerts program that an alert was tapped when the Hub is closed (a known fault of the phone),
// so nothing the alerts program does can be counted on there. Since iOS 18.4 an alert can instead SAY which page it opens: the phone
// shows it and opens that page by itself, with no program of ours in between. For an iPhone or iPad, an alert about a record carries
// that extra part. Nothing is taken out of the alert: every other device reads the same lines it always did.
export var HUB_ADDRESS = 'https://hub.ktcus.com'; // where the Hub lives: the page a record alert opens on an iPhone
export var PHONE_LINK_MARK = 8030; // the number the phone makers agreed on for "this alert says what to show and what to open"
export var TAP_LOCAL_KEY = 'ktc-hub-alert-tap-v1'; // the same note, kept by the Hub page itself when it is opened at a record link

// which saved device gets the extra part: an iPhone or iPad (the Hub on its Home Screen), reached through Apple
export function phoneOpensIt(sub) {
  if (!sub) { return false; }
  var host = '';
  try { host = String(new URL(String(sub.endpoint || '')).hostname || '').toLowerCase(); } catch (e) { host = ''; }
  var end = '.push.apple.com';
  if (!(host.length > end.length && host.lastIndexOf(end) === host.length - end.length)) { return false; }
  return /iPhone|iPad/i.test(String(sub.device_label || ''));
}

// the same alert with the part an iPhone reads by itself. An alert that is not about a record (its link is the front page) is
// returned as it is: tapping it just brings the Hub forward, as before.
export function withPhoneLink(payload) {
  if (!payload || typeof payload !== 'object') { return payload; }
  var title = String(payload.title || '').substring(0, 120);
  var link = tapLink({ url: payload.url, at: 0 }, 0);
  if (!title || !link) { return payload; }
  var x;
  try { x = new URL(link, HUB_ADDRESS); } catch (e) { return payload; }
  if (x.origin !== HUB_ADDRESS || (x.pathname + x.search) === '/') { return payload; }
  var note = { title: title, body: String(payload.body || 'Open the Hub.').substring(0, ALERT_BODY_MAX), navigate: HUB_ADDRESS + x.pathname + x.search };
  if (payload.tag) { note.tag = String(payload.tag).substring(0, 60); }
  var out = {};
  Object.keys(payload).forEach(function (k) { out[k] = payload[k]; });
  out.web_push = PHONE_LINK_MARK;
  out.notification = note;
  return out;
}

// of two saved notes (the alerts program's and the page's own), the one to act on: the newer one that is still good
export function newerTap(a, b, nowMs) {
  var okA = tapLink(a, nowMs) ? a : null; var okB = tapLink(b, nowMs) ? b : null;
  if (okA && okB) { return Number(okA.at) >= Number(okB.at) ? okA : okB; }
  return okA || okB || a || b || null; // a stale note is still handed on, so the taker clears it
}

// One taker per page. Every reason to look (the Hub opened, it came back to the front, the alerts program sent a message) calls take():
// the calls run one after another, the saved note is read and cleared, and the link is handed to open() once.
// io = { read(): the saved note or null, clear(): forget it, open(url), now(): ms }. take() never throws; it answers the link it opened or ''.
export function makeTapTaker(io) {
  var chain = Promise.resolve('');
  var last = { url: '', at: 0 };
  return function take(fromMessage) {
    chain = chain.then(function () {
      return Promise.resolve().then(function () { return io.read(); }).catch(function () { return null; }).then(function (entry) {
        var now = Number(io.now());
        var url = tapLink(entry, now);
        var forget = entry ? Promise.resolve().then(function () { return io.clear(); }).catch(function () { return null; }) : Promise.resolve(null);
        return forget.then(function () {
          var tapped = !!url && entry.tap === true; // v55.83-AKC: written by the alerts program, so it was a tap; the page's own note can also come from an email link
          if (!url && typeof fromMessage === 'string') { url = tapLink({ url: fromMessage, at: now }, now); tapped = !!url; }
          if (!url) { return ''; }
          if (last.url === url && now - last.at < TAP_TWICE_MS) { return ''; }
          last = { url: url, at: now };
          io.open(url, tapped);
          return url;
        });
      });
    }).catch(function () { return ''; });
    return chain;
  };
}

// ── v55.83-AIC.2 — the Hub itself knows which alerts it sent. Max 20 Dec 2026, after the retest on his iPhone: "Didn't work."
// What the records of that retest show: after the tap the iPhone started the Hub again at its front page, and the link of the alert
// was gone on the way, so nothing told the Hub which draft to open. From now on nothing depends on what the phone passes along:
// every alert is written on a line the Hub keeps (hub_loop_events: add-only, read and written by the Hub server only), the Hub page
// asks "which alerts were sent to me?" each time it opens or comes back to the front, opens the newest one that is not opened yet,
// and lists them on Home (Max 20 Dec: "all of these alerts should come under my work feed, a separate place that talks about phone
// alerts ... so I can find my phone alerts also on my dashboard").
export var ALERT_LOG = 'hub_loop_events';
export var ALERT_LOG_COLS = 'id, subject, kind, person_id, data, at';
export var ALERTS_DAYS = 14; // the list goes back two weeks
export var ALERTS_SHOWN = 30; // at most this many alerts in the list
export var ALERT_JUMP_START_MS = 30 * 60 * 1000; // the Hub was just opened on a phone: an unopened alert this fresh opens by itself
export var ALERT_JUMP_BACK_MS = 10 * 60 * 1000; // the Hub came back to the front on a phone: an alert that arrived meanwhile, this fresh

// What an alert is about, the way the history names it: ASK:<order> (Ask Max on a draft), MSG:<id> (a team message), TEST:alert.
// '' = this alert is not written down (nothing known to name it by).
export function alertSubject(payload) {
  var p = payload || {};
  var kind = String(p.kind || '');
  var s = '';
  if (kind === 'preload_ask' || kind === 'preload_answer') {
    var m = String(p.url || '').match(/^\/\?ask=([1-9][0-9]{0,14})$/);
    s = m ? 'ASK:' + m[1] : '';
  } else if (kind === 'canada_invoice') {
    s = ORDER_LINK.test(p.url) && p.url === '/?order=' + p.id ? 'CAINV:' + p.id : '';
  } else if (kind === 'team_message') {
    s = p.id !== undefined && p.id !== null && String(p.id) !== '' ? 'MSG:' + String(p.id).substring(0, 80) : '';
  } else if (kind === 'test') {
    s = 'TEST:alert';
  } else if (kind === 'ticket_assigned' || kind === 'ticket_reply' || kind === 'ticket_late') { // v55.83-AIG — TKT:<ticket id> (AIJ: + past its due date)
    var tk = String(p.url || '').match(TICKET_LINK);
    s = tk ? 'TKT:' + tk[1].toLowerCase() : '';
  } else if (TICKET_LISTS[kind]) { // v55.83-AJG — TKTS:<list>:<person or team>
    s = p.id ? 'TKTS:' + String(p.id) : '';
  } else if (OPEN_LISTS[kind]) { // v55.83-AKZ — DAILY:<list>
    s = 'DAILY:' + OPEN_LISTS[kind];
  } else if (kind === 'wire_sign_1' || kind === 'wire_sign_2') { // v55.83-AIG — WIRE:<wire id>
    var wr = String(p.url || '').match(WIRE_LINK);
    s = wr ? 'WIRE:' + wr[1].toLowerCase() : '';
  } else if (kind === 'settle_confirm') { // Max 30 Dec 2026 — SETL:<invoice id>
    var st = String(p.url || '').match(INVOICE_LINK);
    s = st ? 'SETL:' + st[1].toLowerCase() : '';
  } else if (kind === 'chat_line') { // v55.83-AIH — CHAT:<conversation id>
    var ch = String(p.url || '').match(CHAT_LINK);
    s = ch ? 'CHAT:' + ch[1].toLowerCase() : '';
  } else if (kind === 'setup_both') { // v55.83-AKN — one entry, always the newest
    s = 'SETUP:both';
  } else if (kind === 'meeting_soon' || kind === 'calendar_reminder') { // v55.83-ALK — MEET:<calendar entry>:<its start, in minutes>
    s = p.id ? 'MEET:' + String(p.id) : '';
  } else if (kind === 'meeting_change') { // v55.83-ALQ — CHNG:<calendar entry>: its newest change; hours, off-<first day>, away-<first day>-<person> (calendar-hours-server.js)
    s = p.id ? 'CHNG:' + String(p.id) : '';
  } else if (kind === 'answer_late') { // v55.83-AKO — ANSW:<conversation>:<message>, and :team for the manager's one
    s = p.id ? 'ANSW:' + String(p.id) : '';
  } else if (kind === 'bill_check') { // v55.83-AIJ — bills that wait to be checked: one entry, always the newest
    s = BILLS_LINK.test(String(p.url || '')) ? 'BILLS:check' : '';
  } else if (/^own_[a-z0-9]{6,12}$/.test(kind)) { // v55.83-AIP — OWN:<the owner's own alert>:<order, bill or day>
    s = p.id ? 'OWN:' + String(p.id) : '';
  } else if (kind === 'task_started' || kind === 'task_due_soon' || kind === 'task_late') { // TASK:<order, payment or ticket>:<when its clock started>:<task>
    s = p.id ? 'TASK:' + String(p.id) : '';
  }
  return /^[A-Z]{2,6}:.{1,80}$/.test(s) ? s : '';
}

// The link the Hub page can open by itself today (the record behind the alert), or '' when the alert is simply read on Home.
export function alertOpens(url) {
  var u = String(url || '');
  if (/^\/\?ask=[1-9][0-9]{0,14}$/.test(u)) { return u; }
  return TICKET_LINK.test(u) || WIRE_LINK.test(u) || CHAT_LINK.test(u) || BILLS_LINK.test(u) || ORDER_LINK.test(u) || WORK_LINK.test(u) || TICKETS_LINK.test(u) || SETUP_LINK.test(u) || OPEN_LINK.test(u) || MEET_LINK.test(u) || CAL_LINK.test(u) || INVOICE_LINK.test(u) ? u.toLowerCase() : ''; // v55.83-AIG — a ticket and a wire open too (v55.83-AIH: and a conversation)
}

// The history lines of one ring: for each person one "rang" line (what the alert said, which page it opens, how many of their
// devices took it), and one "sent" or "refused" line per device. people = the ids that were rung; per = [{ user_id, ok, label }],
// one per device tried; mark = a few random letters that name this ring. Every line has the same fields (they are added together).
// v55.83-AJA: per may also say tells: true = that device can report back that the alert arrived (lib/alert-receipts-server.js).
export function alertLines(payload, people, per, actorId, nowMs, mark) {
  var subject = alertSubject(payload);
  if (!subject) { return []; }
  var p = payload || {};
  var started = Number(nowMs) || 0;
  var ring = String(started) + '-' + String(mark || '0').substring(0, 24);
  var link = tapLink({ url: p.url, at: 0 }, 0) || '/';
  var ids = [];
  (people || []).forEach(function (id) { if (id && ids.indexOf(id) === -1) { ids.push(id); } });
  var rows = [];
  ids.forEach(function (id) {
    var tried = (per || []).filter(function (d) { return d && d.user_id === id; });
    var on = [];
    tried.forEach(function (d) { var l = String(d.label || 'Device').substring(0, 40); if (d.ok === true && on.indexOf(l) === -1 && on.length < 5) { on.push(l); } });
    var rang = { subject: subject, kind: 'rang', actor_id: actorId || null, person_id: id, data: {
      ring: ring, started: started, what: String(p.kind || '').substring(0, 40), title: String(p.title || 'KTC Hub').substring(0, 120),
      body: String(p.body || '').substring(0, ALERT_BODY_MAX), url: link.substring(0, 300), devices: tried.length,
      delivered: tried.filter(function (d) { return d.ok === true; }).length, on: on } };
    if (p.inlist === true) { rang.data.inlist = true; } // v55.83-AMQ: no phone rang for it, it stands in the list of the morning: it does not come up by itself
    // v55.83-AIH — an alert about a conversation also says which written line it rang for (it is completed once the person read that far)
    if (Number.isSafeInteger(Number(p.line)) && Number(p.line) > 0) { rang.data.line = Number(p.line); }
    if (p.event) { rang.data.event = String(p.event).substring(0, 40); } // v55.83-AIJ — rung in two parts (the people of a ticket, and the added names): the same event in both
    if (p.inside) { rang.data.push = rang.data.body; rang.data.body = String(p.inside).substring(0, 300); } // v55.83-AIP — the owner's own words are read in the Hub; the phone showed only `push`
    if (p.topic) { rang.data.topic = shownSubject(p.topic); } // v55.83-ALH — what the conversation is about, in full (the phone showed its own copy, in push)
    if (p.via === 'passed' && Number(p.hours) > 0) { rang.data.hours = Number(p.hours); }
    if (p.via === 'copy' || p.via === 'passed') { rang.data.via = p.via; } // v55.83-AIJ — to a person who asked to be told / to the next person after 2 hours
    rows.push(rang);
    tried.forEach(function (d) {
      // blind: that device cannot report back about this alert, so "sent" is all the Hub can say about it
      var dev = { ring: ring, device: String(d.label || 'Device').substring(0, 40) };
      if (d.tells !== true) { dev.blind = true; }
      rows.push({ subject: subject, kind: d.ok === true ? 'sent' : 'refused', actor_id: null, person_id: id, data: dev });
    });
  });
  return rows;
}

// One person's alerts, newest first, from their history lines ("rang" and "opened"). A thing that rang several times (a draft asked
// about again after a change) is one entry: its newest ring, with how many times it rang. It counts as opened once that person
// opened it in the Hub after that ring. Lines without an alert text (the Loop's own lines) are not alerts and are left out.
// v55.83-AIC.3: each entry also says whether it is completed (done_at, done_how) as far as the history alone can tell: a test at
// once, an alert that only has to be opened once it was opened. Questions and team messages are settled by settleAlerts below.
export function myAlertList(events, personId) {
  var num = function (e) { return Number(e && e.id) || 0; };
  var mine = (events || []).filter(function (e) { return e && e.person_id === personId && (e.kind === 'rang' || e.kind === 'opened' || e.kind === 'slept' || e.kind === 'slept_done'); });
  var groups = {}; var keys = [];
  mine.forEach(function (e) {
    var d = e.data || {};
    if (e.kind !== 'rang' || !String(d.title || '').trim()) { return; }
    var key = String(e.subject) + '|' + String(d.what || '');
    if (!groups[key]) { groups[key] = []; keys.push(key); }
    groups[key].push(e);
  });
  var out = keys.map(function (key) {
    var rings = groups[key].slice().sort(function (a, b) { return num(b) - num(a); });
    var top = rings[0]; var d = top.data || {};
    var opened = null;
    mine.forEach(function (e) {
      if (e.kind === 'opened' && e.subject === top.subject && num(e) > num(top) && (!opened || num(e) < num(opened))) { opened = e; }
    });
    // v55.83-AJK — put to sleep by this person: the same alert (the same piece of work, the same kind), also when it rang again afterwards
    // slept = the line that put it to sleep; woke = the Hub's line that closed it afterwards (the work is no longer open). An alert
    // that rings again after it was closed like that is a new one. One that rings again while it sleeps keeps sleeping.
    var slept = null; var woke = null;
    if (alertSleeps(d.what)) {
      var cur = null; var pair = null;
      mine.filter(function (e) { return (e.kind === 'slept' || e.kind === 'slept_done') && e.subject === top.subject && String((e.data || {}).what || '') === String(d.what || ''); })
        .sort(function (a, b) { return num(a) - num(b); })
        .forEach(function (e) {
          if (e.kind === 'slept') { if (!cur) { cur = e; } return; }
          if (cur) { pair = { slept: cur, woke: e }; cur = null; }
        });
      if (cur) { slept = cur; } else if (pair && num(pair.woke) > num(top)) { slept = pair.slept; woke = pair.woke; }
    }
    return Object.assign(Number.isSafeInteger(Number(d.line)) && Number(d.line) > 0 ? { line: Number(d.line) } : {}, slept ? { slept_at: slept.at } : {}, shownSubject(d.topic) ? { topic: shownSubject(d.topic) } : {}, { id: num(top), subject: String(top.subject), what: String(d.what || ''), title: String(d.title || '').substring(0, 120),
      body: String(d.body || '').substring(0, 300), url: alertOpens(d.url), at: top.at, times: rings.length,
      devices: Number(d.devices) || 0, delivered: Number(d.delivered) || 0,
      on: Array.isArray(d.on) ? d.on.slice(0, 5).map(function (l) { return String(l).substring(0, 40); }) : [],
      opened_at: opened ? opened.at : null, inlist: d.inlist === true || undefined,
      // v55.83-AJK: put to sleep, it is completed only by the Hub's own line (opening it from Home no longer completes it)
      done_at: alertCloses(d.what) === 'now' ? top.at : woke ? woke.at : (alertCloses(d.what) === 'open' && opened && !slept ? opened.at : null),
      done_how: alertCloses(d.what) === 'now' ? ALERT_DONE.test : woke ? ALERT_DONE.task_done : (alertCloses(d.what) === 'open' && opened && !slept ? ALERT_DONE.opened : '') });
  });
  out.sort(function (a, b) { return b.id - a.id; });
  return out.slice(0, ALERTS_SHOWN);
}

// Which alert the Hub opens by itself, or null. Only on a phone or tablet (carried); only an alert about a record, not opened yet.
//   start: the Hub was just opened (nothing on screen to lose): the newest such alert of the last 30 minutes.
//   back:  the Hub came back to the front: the newest such alert of the last 10 minutes that arrived while it was away
//          (awayFrom = the moment it went to the background). At a desk nothing opens by itself: the alert waits in the list.
// f = { carried, when: 'start' | 'back', nowMs, awayFrom, done: { id: true } } — all times on the Hub server's clock.
export function alertToOpen(list, f) {
  var x = f || {};
  if (!x.carried || (x.when !== 'start' && x.when !== 'back')) { return null; }
  var now = Number(x.nowMs);
  if (!Number.isFinite(now)) { return null; }
  var from = Number(x.awayFrom) || 0;
  if (x.when === 'back' && !from) { return null; }
  var limit = x.when === 'start' ? ALERT_JUMP_START_MS : ALERT_JUMP_BACK_MS;
  var done = x.done || {};
  var pick = null;
  (list || []).forEach(function (a) {
    if (!a || a.opened_at || a.slept_at || a.inlist === true || a.what === 'my_items' || !alertOpens(a.url) || done[a.id]) { return; }
    var at = new Date(a.at).getTime();
    if (!Number.isFinite(at)) { return; }
    var age = now - at;
    if (age < -60000 || age > limit) { return; }
    if (x.when === 'back' && at < from - 5000) { return; }
    if (!pick || Number(a.id) > Number(pick.id)) { pick = a; }
  });
  return pick;
}

// The list as words for one line under an alert: where it rang.
export function alertRangWords(a) {
  var x = a || {};
  var times = Number(x.times) > 1 ? ' · rang ' + Number(x.times) + ' times' : '';
  if (!Number(x.devices)) { return 'No phone rang: you had no device with alerts on' + times; }
  if (!Number(x.delivered)) { return 'Your phone could not be reached' + times; }
  var on = (x.on || []).join(', ');
  return 'Rang on your ' + (on || (Number(x.delivered) === 1 ? 'device' : Number(x.delivered) + ' devices')) + times;
}

// A phone can freeze the Hub in the background and wake it again without telling the page it was hidden or that it shows again.
// So the page also notes every few seconds that it is running (aliveAt). Since when was the Hub away? From the moment the phone
// said "hidden" (awayAt) when it said so; else from the last note, when the gap since then is longer than a frozen page explains.
// 0 = it was not away.
export var ALERT_BEAT_MS = 5000;
export var ALERT_FROZEN_MS = 20000;
export function awaySince(awayAt, aliveAt, nowMs) {
  var a = Number(awayAt); if (isFinite(a) && a > 0) { return a; }
  var l = Number(aliveAt); var n = Number(nowMs);
  if (!isFinite(l) || !isFinite(n) || l <= 0) { return 0; }
  return n - l > ALERT_FROZEN_MS ? l : 0;
}

// ── v55.83-AIC.3 — waiting or completed, and the pop-up. Max 20 Dec 2026, after the alert opened the invoice on his iPhone:
// "when I respond, that it also opens on their portal with a pop-up box ... wherever they are in the portal, a pop-up box shows up
// ... So they have to acknowledge, okay, that there's a message and go right there, or ... remind me later ... And remind me later
// will just close the pop-up box." and "The ones that are still not completed stay up in the feed, and the one that's completed,
// it'll go up into a filter that's completed."
export var ALERT_REMIND_MS = 30 * 60 * 1000; // "Remind me later": the box comes back after this long, while the alert still waits
export var ALERT_LOOK_MS = 30000; // while the Hub shows, it asks for new alerts this often
// v55.83-AIG (Max 20 Dec 2026: "whatever tab they might be on the hub. Or when they log back on. It should pop up at login") —
// at sign-in everything that still waits for the person pops up: what they have not opened (as before), and once more what they
// opened earlier and did not finish (an answer, a signature). The same when they come back to the Hub after this long.
export var ALERT_LOGIN_AGAIN_MS = 8 * 60 * 60 * 1000;
export var ALERT_DONE = { test: 'Test alert', opened: 'Acknowledged', looks_good: 'Answered: looks good', changes: 'Answered: changes asked',
  confirmed: 'Closed: the invoice was confirmed', closed: 'Closed', acked: 'Acknowledged',
  // v55.83-AIG — a wire that waited for a signature
  signed1: 'Signed: the 1st signature is on it', signed2: 'Signed: the 2nd signature is on it (approved)',
  wire_off: 'Closed: the wire no longer waits for a signature', wire_gone: 'Closed: the wire was removed',
  // v55.83-AIH — a new line in a conversation
  read: 'Read',
  // v55.83-AJK — an alert the owner put to sleep: the piece of work it was about is finished
  task_done: 'Closed: the task is no longer open',
  // v55.83-AKN
  both_on: 'Done: your phone and your computer both get alerts',
  // v55.83-AKO
  answered: 'Done: it no longer waits for an answer',
  // Max 30 Dec 2026 — an invoice that waited for the super admin's Yes
  settle_settled: 'Confirmed: the invoice is marked settled', settle_back: 'Closed: it is not settled, the money is still looked for',
  settle_over: 'Closed: nothing is owed on this invoice any more', settle_gone: 'Closed: the invoice is no longer there',
  // v55.83-AMF
  chat_gone: 'Closed: this conversation was removed', msg_gone: 'Closed: this message was removed' };

// v55.83-AJK — Sleep. Max 24 Dec 2026: "if I'm getting something as a super admin ... I can sleep, like a sleep button, so it doesn't
// come up again ... it remains on the open until the other person closes it. That's only for the super admin. So if I get a pop-up, I
// put it to sleep. I don't get that pop-up again. Okay, and it closes on its own when the other person closes it. Okay, for the tasks,
// if it's late."
// Only an alert about a piece of work that somebody else has to finish can be put to sleep, and only by the owner. A sleeping alert
// never pops up again, on any device and after any sign-in (one add-only history line, kind 'slept'). It keeps waiting in the list
// and is completed when that piece of work is no longer open: the Hub's 10-minute job writes a 'slept_done' line then. Put to sleep,
// opening it no longer completes it. Not put to sleep, Open it completes it at once, as before.
export var SLEEP_KINDS = ['task_started', 'task_due_soon', 'task_late'];
export var SLEPT = 'slept';
export var SLEPT_DONE = 'slept_done'; // written by the Hub's 10-minute job when the work behind a sleeping alert is no longer open
export function alertSleeps(what) { return SLEEP_KINDS.indexOf(String(what || '')) !== -1; }
export function maySleepAlerts(role) { return role === 'super_admin'; }
export var ALERT_SLEEP_WORDS = 'Sleeping. This box will not come back. It closes by itself when the task is finished.';

// What completes an alert.
//   answer — a question about a draft sent to the owners (preload_ask): when the question is answered or closed. The Hub's own
//            record of the question says so, whoever answered and wherever they did it.
//   ack    — a team message: when this person acknowledged it (the same acknowledgement the message box saves).
//   now    — a test alert: there is nothing to do.
//   sign   — a wire waiting for a signature (v55.83-AIG): when that signature is on the wire, whoever signed, or the wire is
//            cancelled, sent or removed. Opening it is not enough.
//   read   — a new line in a conversation (v55.83-AIH): when the person has read the conversation up to that line, wherever they
//            read it (the alert, the Messages tab, another device).
//   setup  — alerts are not on in both places (v55.83-AKN): when a phone AND a computer of this person get alerts. Opening it is not enough.
//   answered — a message without an answer for 48 hours (v55.83-AKO): when it no longer waits for this person (answered, acknowledged, or the
//            conversation is closed); the manager's one when the manager's people have answered. Opening it is not enough.
//   settle — an invoice marked settled that waits for the super admin (Max 30 Dec 2026: "it should be there until I complete it"): when it is
//            confirmed, sent back or taken back, or nothing is owed any more. Opening it is not enough.
//   open   — everything else (the answer to a question, a ticket, ...): when the person opened it in the Hub (Open it / Got it).
//            A meeting that starts soon (v55.83-ALK) also closes by itself: moved, called off, declined, or it started half an hour ago.
export function alertCloses(what) {
  var w = String(what || '');
  if (w === 'canada_invoice') { return 'invoice'; }
  if (w === 'settle_confirm') { return 'settle'; }
  if (w === 'preload_ask') { return 'answer'; }
  if (w === 'chat_line') { return 'read'; }
  if (w === 'wire_sign_1' || w === 'wire_sign_2') { return 'sign'; }
  if (w === 'team_message') { return 'ack'; }
  if (w === 'test') { return 'now'; }
  if (w === 'setup_both') { return 'setup'; }
  if (w === 'answer_late') { return 'answered'; }
  return 'open';
}

// The line under an alert this person opened but that still waits, or '' (v55.83-AIG: a wire says "signature").
export function alertWaitWords(what) {
  var c = alertCloses(what);
  if (c === 'invoice') { return 'This stays open until the Hub finds an invoice on this order.'; }
  if (c === 'settle') { return 'It stays here until you confirm it or say no.'; }
  if (c === 'answer') { return 'You opened it. It still waits for an answer.'; }
  if (c === 'sign') { return 'You opened it. It still waits for a signature.'; }
  if (c === 'read') { return 'You opened it. It still has lines you have not read.'; }
  if (c === 'setup') { return 'It stays until your phone and your computer both get alerts.'; }
  if (c === 'answered') { return 'It stays until the message is answered.'; }
  return '';
}

// Settle the alerts the history alone cannot settle, with what the Hub's own records say.
//   facts.asks = the questions on those drafts: [{ order_id, asked_at, answer, answered_at, closed_at, closed_reason }]
//   facts.acks = this person's acknowledgements of those team messages: [{ announcement_id, acked_at }]
//   facts.wires = those wires as they are now: [{ id, status, signoff1_at, signoff2_at, updated_at }] (v55.83-AIG)
//   facts.wires_asked = the wire ids that were looked for and read without a fault (one that is not among facts.wires is gone)
//   facts.places = where alerts reach this person now: { phone, computer } (v55.83-AKN)
//   facts.answered = the messages of those alerts that no longer wait: { '<conversation>:<message>': true } (v55.83-AKO)
//   facts.meetings = the alerts about a meeting that are over by themselves: { 'MEET:<id>:<start>': 'the words' } (v55.83-ALK)
//   facts.settles = the invoices of those alerts as they are now: { invoice id: { state, at } } (invoice-settled.js settleRequestsNow)
//   facts.chats = how far this person has read those conversations: [{ chat_id, read_line_id, read_at }] (v55.83-AIH)
// The newest question on a draft decides: answered or closed = completed; still open = it waits. Nothing known = it waits.
// A wire: a signature made after the alert rang completes it (a wire changed after signing is checked and asked about again).
export function settleAlerts(list, facts) {
  var f = facts || {};
  var stamp = function (v) { var t = new Date(v).getTime(); return isFinite(t) ? t : 0; };
  var newest = {};
  (f.asks || []).forEach(function (r) {
    if (!r) { return; }
    var k = String(Number(r.order_id));
    if (!newest[k] || stamp(r.asked_at) > stamp(newest[k].asked_at)) { newest[k] = r; }
  });
  var acked = {};
  (f.acks || []).forEach(function (r) { if (r && r.announcement_id !== undefined && r.announcement_id !== null) { acked[String(r.announcement_id)] = r.acked_at || ''; } });
  var wires = {}; var wiresAsked = {};
  (f.wires || []).forEach(function (r) { if (r && r.id) { wires[String(r.id).toLowerCase()] = r; } });
  (f.wires_asked || []).forEach(function (w) { wiresAsked[String(w).toLowerCase()] = true; });
  var chats = {};
  (f.chats || []).forEach(function (r) { if (r && r.chat_id) { chats[String(r.chat_id).toLowerCase()] = r; } });
  return (list || []).map(function (a) {
    if (!a || a.done_at) { return a; }
    if (a.slept_at && alertSleeps(a.what)) { return a; } // v55.83-AJK: a sleeping alert is closed only by the Hub's own line (myAlertList)
    var id = String(a.subject || '').replace(/^[A-Z]{2,6}:/, '');
    var closes = alertCloses(a.what);
    if (closes === 'invoice') {
      var completed = f.canadaInvoices && f.canadaInvoices[a.subject];
      return completed ? Object.assign({}, a, { done_at: completed.at,
        done_how: completed.invoiced ? 'Invoice created' : 'Canada invoice reminder no longer applies' }) : a;
    }
    if (closes === 'settle') {
      var sq = f.settles && f.settles[id.toLowerCase()];
      return sq && sq.state !== 'open' && ALERT_DONE['settle_' + sq.state] ? Object.assign({}, a, { done_at: sq.at || a.at, done_how: ALERT_DONE['settle_' + sq.state] }) : a;
    }
    if (closes === 'sign') {
      var wid = id.toLowerCase();
      var w = wires[wid];
      if (!w) { return wiresAsked[wid] ? Object.assign({}, a, { done_at: a.at, done_how: ALERT_DONE.wire_gone }) : a; }
      var second = a.what === 'wire_sign_2';
      var signedAt = second ? w.signoff2_at : w.signoff1_at;
      if (stamp(signedAt) && stamp(signedAt) >= stamp(a.at) - 5000) { return Object.assign({}, a, { done_at: signedAt, done_how: second ? ALERT_DONE.signed2 : ALERT_DONE.signed1 }); }
      if (String(w.status || '') !== 'draft') { return Object.assign({}, a, { done_at: w.updated_at || a.at, done_how: ALERT_DONE.wire_off }); }
      return a;
    }
    if (closes === 'setup') { return f.places && f.places.phone && f.places.computer ? Object.assign({}, a, { done_at: a.at, done_how: ALERT_DONE.both_on }) : a; }
    if (closes === 'answered') { return f.answered && f.answered[id] === true ? Object.assign({}, a, { done_at: a.at, done_how: ALERT_DONE.answered }) : a; }
    if (a.what === 'meeting_soon' || a.what === 'calendar_reminder') { var over = f.meetings && (f.meetings[a.subject] || f.meetings[a.id]); return over ? Object.assign({}, a, { done_at: a.at, done_how: over }) : a; }
    if (closes === 'read') { // v55.83-AIH — completed once the person has read the conversation up to the line the alert rang for
      var cm = chats[id.toLowerCase()];
      if (cm && Number(a.line) > 0 && Number(cm.read_line_id) >= Number(a.line)) { return Object.assign({}, a, { done_at: cm.read_at || a.at, done_how: ALERT_DONE.read }); }
      return a;
    }
    if (closes === 'answer') {
      var q = newest[String(Number(id))];
      if (!q) { return a; }
      if (q.answer === 'looks_good' || q.answer === 'changes') { return Object.assign({}, a, { done_at: q.answered_at || q.closed_at || a.at, done_how: ALERT_DONE[q.answer] }); }
      if (q.closed_at) { return Object.assign({}, a, { done_at: q.closed_at, done_how: q.closed_reason === 'confirmed' ? ALERT_DONE.confirmed : ALERT_DONE.closed }); }
      return a;
    }
    if (closes === 'ack' && Object.prototype.hasOwnProperty.call(acked, id)) { return Object.assign({}, a, { done_at: acked[id] || a.at, done_how: ALERT_DONE.acked }); }
    return a;
  });
}

// The alerts that still wait for this person, and the completed ones. Both newest first.
export function alertParts(list) {
  var rows = (list || []).filter(function (a) { return !!a; });
  return { waiting: rows.filter(function (a) { return !a.done_at; }), done: rows.filter(function (a) { return !!a.done_at; }) };
}

// The alerts that pop up on the screen now, newest first: waiting, not opened by this person yet, and not put off with "Remind me
// later". A team message is left out (it has its own pop-up with Acknowledge), and so is a test. f.chats (v55.83-AJF) = the messages of
// a conversation have their own boxes now (HubChats), so only THAT kind is left out too; every other alert pops up exactly as before.
// f = { nowMs: this device's clock, later: { id: the moment the box may come back }, again: { id: true } }
// again (v55.83-AIG) = the alerts that pop up once more although the person opened them: the reminder at sign-in (alertsAtLogin).
export function alertsToPop(list, f) {
  var x = f || {};
  var now = Number(x.nowMs) || 0;
  var later = x.later || {};
  var again = x.again || {};
  return (list || []).filter(function (a) {
    if (!a || a.done_at || a.slept_at || (a.opened_at && again[a.id] !== true)) { return false; } // v55.83-AJK: a sleeping alert never pops up
    var w = String(a.what || '');
    if (w === 'team_message' || w === 'test' || w === 'my_items' || a.inlist === true || (x.chats === true && w === 'chat_line')) { return false; } // v55.83-AMQ: the one list comes itself (OneList.jsx)
    return !(Number(later[a.id]) > now);
  }).sort(function (a, b) { return Number(b.id) - Number(a.id); });
}

// v55.83-AIG — the reminder at sign-in: the ids of the alerts this person opened earlier that still wait for them (an answer
// that was not given, a signature that is not on the wire). Never a completed one, a team message or a test.
export function alertsAtLogin(list) {
  return (list || []).filter(function (a) {
    if (!a || a.done_at || a.slept_at || !a.opened_at) { return false; }
    var w = String(a.what || '');
    return w !== 'team_message' && w !== 'test';
  }).map(function (a) { return a.id; });
}
// Is that reminder due? lastMs = when this browser window last showed it (0 = never: the person just signed in or opened the Hub).
// A note from the future (the clock was changed) counts as never.
export function loginReminderDue(lastMs, nowMs) {
  var last = Number(lastMs) || 0;
  var now = Number(nowMs) || 0;
  if (!(last > 0) || last > now + 60000) { return true; }
  return now - last >= ALERT_LOGIN_AGAIN_MS;
}

// When the next put-off box is due (this device's clock), or 0 when none is put off.
export function nextReminder(list, f) {
  var x = f || {};
  var now = Number(x.nowMs) || 0;
  var later = x.later || {};
  var again = x.again || {};
  var next = 0;
  (list || []).forEach(function (a) {
    if (!a || a.done_at || a.slept_at || (a.opened_at && again[a.id] !== true)) { return; }
    var until = Number(later[a.id]);
    if (until > now && (!next || until < next)) { next = until; }
  });
  return next;
}
