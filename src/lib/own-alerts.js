// v55.83-AIP — the owner's own alerts: the rules, with no browser and no database in them (shared by the screen and the server, and
// tested alone). Max 23 Dec 2026: "I should be able to create alerts and messages myself. The rules."
// One alert = WHEN something happens + what is STILL NOT DONE + how long to wait + who gets it + who gets it when nobody opens it.
// Or a reminder on the calendar, in the owner's own words. The clocks are the ones of Tasks and rules (work-quality.js): one system.
// SWC-safe: var + string concatenation only.
import { idList } from './alert-rules';

export var OWN_TABLE = 'hub_own_alerts';     // add-only: every save is a new version, the newest one is the alert
export var OWN_NOW = 'hub_own_alerts_now';   // the newest version of each
export var OWN_COLS = 'id, alert, version, is_on, put_away, rule, people, next_people, on_since, next_since, changed_by, changed_at';
export var OWN_MAX = 40;                     // alerts in use at the same time
export var OWN_OLD_MAX = 10;                 // "also ring for each of these alone": never more than this many at once
export var OWN_PEOPLE_MAX = 30;
export var OWN_NEXT_MAX = 10;
export var OWN_WORDS_MAX = 160;
var HOUR = 3600000;
export var OWN_PASS_WITHIN_MS = 72 * HOUR;   // passed on for three days at the latest (a Saturday evening alert goes on on Monday morning)

// When the clock starts. not = what can be asked about it. needs = what a person must be able to open to get it.
export var WHENS = [
  { key: 'load_date', group: 'order', needs: 'orders', name: 'An order has a load date', wait: 'after the load date is typed', not: ['in_process', 'queue', 'left_pending'] },
  { key: 'loading', group: 'order', needs: 'orders', name: 'The loading hour of an order comes', wait: 'after the loading hour', not: ['shipped', 'in_process', 'queue', 'deposit_answer'] },
  { key: 'shipped', group: 'order', needs: 'orders', name: 'An order ships', wait: 'after it shipped', not: ['boxes', 'te', 'docs', 'invoice'] },
  { key: 'bill_in', group: 'bill', needs: 'bills', name: 'A vendor bill is entered', wait: 'after the bill is entered', not: ['bill_validated'] },
  { key: 'workday', group: 'time', needs: 'work', name: 'Every day but Sunday' },
  { key: 'weekly', group: 'time', needs: 'work', name: 'One day every week' },
  { key: 'monthly', group: 'time', needs: 'work', name: 'One day every month' },
  { key: 'once', group: 'time', needs: 'work', name: 'One time' },
];
// What is still not done. name = the line of the form, say = the words of the alert itself.
export var NOTS = {
  in_process: { name: 'It is not in Shipping In Process', say: 'not in Shipping In Process' },
  queue: { name: 'Nothing is in the order queue', say: 'nothing in the order queue' },
  left_pending: { name: 'It is still Pending', say: 'still Pending' },
  shipped: { name: 'It is not marked Shipped', say: 'not marked Shipped' },
  deposit_answer: { name: 'The deposit box is not finished', note: 'It is empty, it says Yes without an amount, or it says No and the order left.', say: 'the deposit box is not finished' },
  boxes: { name: 'The T&E or an orange box is still open', say: 'the T&E or an orange box is still open' },
  te: { name: 'The 7512 T&E number is not filled in', say: 'the 7512 T&E is not entered' },
  docs: { name: 'The invoice and papers were not sent to the client', note: 'The order says so itself: the box “Customer Email and all paperwork completed” is not Yes.', say: 'invoice and papers not sent to the client' },
  invoice: { name: 'There is no invoice for it', say: 'there is no invoice for it' },
  bill_validated: { name: 'It is not validated', say: 'not validated' },
};
export var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export var OWN_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]; // alerts ring from 8 AM to 8 PM Eastern
export function hourWords(h) { return (h % 12 || 12) + ':00 ' + (h < 12 ? 'AM' : 'PM'); }
export function whenRow(key) { return WHENS.filter(function (w) { return w.key === key; })[0] || null; }
export function isOwnKind(kind) { return /^own_[a-z0-9]{6,12}$/.test(String(kind || '')); }
// a new alert's own name in the records: own_ and eight letters. pick() = a number from 0 to 1
export function newOwnKey(pick) { var s = ''; for (var i = 0; i < 8; i++) { s += 'abcdefghjkmnpqrstuvwxyz23456789'.charAt(Math.floor(pick() * 31) % 31); } return 'own_' + s; }

function whole(v, low, high) { return typeof v === 'number' && Number.isInteger(v) && v >= low && v <= high; }
export function cleanWords(v) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim() : ''; }
function realDay(v) { if (!/^20\d{2}-\d{2}-\d{2}$/.test(String(v || ''))) { return false; } var d = new Date(v + 'T12:00:00Z'); return isFinite(d.getTime()) && d.toISOString().substring(0, 10) === v; }

// One rule from the screen or the database, checked: { rule } or { error }. What does not belong to it is dropped.
export function checkOwnRule(raw) {
  var r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  var w = whenRow(r.when);
  if (!w) { return { error: 'Choose when the alert starts.' }; }
  if (!whole(r.pass, 1, 24)) { return { error: 'The hours before it goes to the next person must be a whole number from 1 to 24.' }; }
  var words = cleanWords(r.words);
  if (words.length > OWN_WORDS_MAX) { return { error: 'Your own words can have up to ' + OWN_WORDS_MAX + ' letters.' }; }
  var out = { when: w.key, pass: r.pass, words: words };
  if (w.group === 'time') {
    if (words.length < 3) { return { error: 'Write what the reminder says.' }; }
    if (OWN_HOURS.indexOf(r.hour) === -1) { return { error: 'Choose an hour from 8 AM to 7 PM.' }; }
    out.hour = r.hour;
    if (w.key === 'weekly') { if (!whole(r.day, 0, 6)) { return { error: 'Choose the day of the week.' }; } out.day = r.day; }
    if (w.key === 'monthly') { if (!whole(r.day, 1, 28)) { return { error: 'Choose a day of the month from 1 to 28.' }; } out.day = r.day; }
    if (w.key === 'once') { if (!realDay(r.date)) { return { error: 'Choose the date.' }; } out.date = r.date; }
    return { rule: out };
  }
  if (w.not.indexOf(r.not) === -1) { return { error: 'Choose what is still not done.' }; }
  if (!whole(r.hours, w.key === 'loading' ? 0 : 1, 720)) { return { error: 'The hours to wait must be a whole number' + (w.key === 'loading' ? ' from 0 to 720.' : ' from 1 to 720.') }; }
  out.not = r.not; out.hours = r.hours;
  if (r.sunday === true) { out.sunday = true; }
  if (w.key === 'load_date' && r.sooner === true) { out.sooner = true; }
  if (r.old === true) { out.old = true; }
  return { rule: out };
}
// The whole alert as the screen sends it: { ok, error } or { ok, on, away, rule, people, next }
export function checkOwn(raw) {
  var c = raw || {};
  var r = checkOwnRule(c.rule);
  if (r.error) { return { ok: false, error: r.error }; }
  if (typeof c.on !== 'boolean') { return { ok: false, error: 'Choose ON or OFF.' }; }
  if (!Array.isArray(c.people) || !Array.isArray(c.next)) { return { ok: false, error: 'The names did not arrive. Nothing was changed.' }; }
  var people = idList(c.people); var next = idList(c.next);
  if (people.length !== c.people.length || next.length !== c.next.length) { return { ok: false, error: 'One of these is not a person of the Hub, or is there twice. Nothing was changed.' }; }
  if (people.length > OWN_PEOPLE_MAX || next.length > OWN_NEXT_MAX) { return { ok: false, error: 'That is too many names.' }; }
  if (!people.length) { return { ok: false, error: 'Add at least one person to send it to.' }; }
  if (next.some(function (id) { return people.indexOf(id) !== -1; })) { return { ok: false, error: 'The next person must be somebody who did not get it already.' }; }
  if (c.away === true && c.on) { return { ok: false, error: 'Switch it OFF first.' }; }
  return { ok: true, on: c.on, away: c.away === true, rule: r.rule, people: people, next: next };
}
// One saved line as the code uses it, or null when it is not usable.
export function ownOf(row) {
  if (!row || !isOwnKind(row.alert) || typeof row.is_on !== 'boolean') { return null; }
  var r = checkOwnRule(row.rule);
  if (r.error) { return null; }
  return { alert: row.alert, version: Number(row.version) || 0, on: row.is_on && row.put_away !== true, away: row.put_away === true, rule: r.rule, people: idList(row.people), next: idList(row.next_people),
    on_since: row.on_since || null, next_since: row.next_since || null, changed_by: row.changed_by || null, changed_at: row.changed_at || null };
}
export function ownNeeds(rule) { return (whenRow(rule && rule.when) || { needs: 'work' }).needs; }
// The same question = the same alert going on. Another "when" or "not done" is a new question: it starts again from now.
export function sameQuestion(a, b) { return !!a && !!b && a.when === b.when && (a.not || '') === (b.not || ''); }
// The same clock too. Other hours move the moment every order is late, so those that are late by the new hours are asked about again.
export function sameClock(a, b) { return sameQuestion(a, b) && ['hours', 'sunday', 'sooner', 'hour', 'day', 'date'].every(function (k) { return (a[k] || 0) === (b[k] || 0); }); }
// The same alert, as the owner sees it: for a save that is sent twice because its answer was lost.
export function sameAlert(a, c) {
  var plain = function (r) { return JSON.stringify(Object.assign({}, r, { old: undefined })); };
  return !!a && a.on === c.on && a.away === (c.away === true) && plain(a.rule) === plain(c.rule) && a.people.join() === c.people.join() && a.next.join() === c.next.join();
}

// The next line of an alert. "ON since" stays while it stays on with the same clock, so one more name never makes the job forget what
// waits. The answer about the ones already late ("old") belongs to the moment it is switched on, and stays with it.
export function ownLine(alert, prev, c, me, nowIso) {
  var still = !!(prev && prev.on && c.on && prev.on_since && sameQuestion(prev.rule, c.rule));
  var goesOn = still && sameClock(prev.rule, c.rule);
  var rule = Object.assign({}, c.rule);
  if (goesOn) { delete rule.old; if (prev.rule.old) { rule.old = true; } }
  if (!c.on) { delete rule.old; }
  return { alert: alert, version: (prev ? prev.version : 0) + 1, is_on: c.on, put_away: c.away === true, rule: rule, people: c.people, next_people: c.next,
    on_since: c.on ? (goesOn ? prev.on_since : nowIso) : null,
    next_since: c.on && c.next.length ? (still && prev.next.length && prev.next_since ? prev.next_since : nowIso) : null, changed_by: me };
}

// ── words
function plural(n, one) { return n + ' ' + one + (n === 1 ? '' : 's'); }
export function nth(n) { return n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); }
var HEAD = { load_date: 'Load date', loading: 'Loading hour', shipped: 'Shipped', bill_in: 'Bill entered' };
// the two lines of an alert in the list: { title, under }
export function ownWords(rule) {
  var r = rule || {}; var w = whenRow(r.when);
  if (!w) { return { title: '', under: '' }; }
  if (w.group === 'time') {
    var day = r.when === 'workday' ? 'Every day but Sunday' : r.when === 'weekly' ? 'Every ' + DAYS[r.day] : r.when === 'monthly' ? 'Every month on the ' + nth(r.day) + ' (a Sunday moves to Monday)' : 'One time, ' + r.date;
    return { title: 'Reminder: “' + r.words + '”', under: day + ', ' + hourWords(r.hour) };
  }
  var time = r.hours ? plural(r.hours, 'hour') + ' ' + w.wait : w.key === 'loading' ? 'at the loading hour' : '';
  return { title: HEAD[r.when] + ', ' + NOTS[r.not].say, under: time + (r.sooner ? ', or at the loading hour if that comes first' : '') + (r.sunday ? '. Sundays count.' : '. Sundays do not count.') + (w.group === 'bill' ? ' Payroll bills are left out.' : '') };
}
function stamp(ms, withHour) {
  var o = { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' };
  if (withHour) { o.hour = 'numeric'; o.minute = '2-digit'; }
  return new Intl.DateTimeFormat('en-US', o).format(ms);
}
// v55.83-AMQ: "loads today at 10:00 AM", "loads tomorrow at 9:00 AM", "should have loaded on Tue, Dec 29 at 9:00 AM" (New York time)
export function loadsWords(loading, now) {
  var day = function (ms) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(ms); };
  var hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(loading).replace(/[\u202f\u00a0]/g, ' ');
  var d = day(loading); var word = d === day(now) ? 'today' : d === day(now + 86400000) ? 'tomorrow' : 'on ' + stamp(loading, false);
  return (loading < now ? 'should have loaded ' : 'loads ') + word + ' at ' + hour;
}
// What the alert says. The phone gets the order or bill number and what is not done: never a customer, an amount or anything typed by
// a person. The owner's own words are read inside the Hub only (inside). item = { ref, label, url, start, by, early }
// early = it was already so when the Hub first looked: the real beginning is not known.
// The number of an order or a bill is a box somebody types in: only the numbers at its start go to a phone ("1002-9001, 1002-9002-A"),
// never a word that stands beside or behind them.
function codes(v) {
  var out = []; var parts = String(v).split(/[\s,&+]+/);
  for (var i = 0; i < parts.length; i++) {
    var m = /^#?[A-Za-z]{0,3}[-.\/]?\d[\d.\/-]*(?:[A-Za-z]\d{0,3}(?![\dA-Za-z]))?/.exec(parts[i]);
    if (m) { out.push(m[0].replace(/[-.\/]+$/, '')); }
    if (!m || m[0] !== parts[i]) { break; }
  }
  return out.join(', ');
}
function safeLabel(group, label) {
  var m = group === 'bill' ? /^Bill for (.+) (entered \S+)$/.exec(label) : /^Order (.+)$/.exec(label);
  if (!m) { return label; }
  var c = codes(m[1]);
  return group === 'bill' ? 'Bill ' + (c ? 'for ' + c + ' ' : '') + m[2] : c ? 'Order ' + c : 'An order';
}
export function ownPush(alert, rule, item) {
  var r = rule || {}; var x = item || {}; var w = whenRow(r.when) || {};
  var id = alert + ':' + String(x.ref || '').toLowerCase().replace(/[^a-z0-9:_-]+/g, '-').substring(0, 50);
  var p = { kind: alert, id: id, tag: ('own-' + id).substring(0, 60), urgent: false };
  if (w.group === 'time') {
    p.title = 'KTC Hub · a reminder for you'; p.body = 'Open the Hub to read it.'; p.inside = r.words; p.url = '/';
    return p;
  }
  var label = safeLabel(w.group, String(x.label || 'An order').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 60));
  p.title = ('KTC Hub · ' + label + (x.loads ? ' ' + x.loads : '') + ': ' + NOTS[r.not].say).substring(0, 120);
  p.body = (r.when === 'load_date' ? (x.early ? 'Its load date was already in on ' : 'Its load date is in since ') + stamp(x.start, true) : r.when === 'loading' ? 'Its loading hour has passed'
    : r.when === 'shipped' ? 'It shipped ' + stamp(Number(x.start) - 1000, false) : 'It is in the Hub since ' + stamp(x.start, true)) + '. Open it to finish it.';
  if (x.loads) { p.body = 'It has no order queue, so there are no release notes for the warehouse. Open it and fill the order queue now.\nالطلبية قربت تتحمل ومفيش order queue. افتحها واملأها دلوقتي.'; }
  if (r.words) { p.inside = r.words + ' · ' + p.body; }
  p.url = x.url || '/';
  return p;
}
// names one thing it rang about, so it never rings twice: the alert, the question, the record and the moment its clock started (for a
// shipped order: the moment Shipped was pressed, because the shipping day can be corrected later). A reminder: its day and hour (that is its ref).
export function ownMark(alert, rule, item) { return ('own:' + alert + ':' + (rule.not || rule.when) + ':' + item.ref + (rule.not ? ':' + (item.mark || item.start) : '')).substring(0, 200); }
// written down instead of a ring when too many came at once: the screen shows them, and they never ring later all together. It counts for
// this time that the alert is ON (since): switched on again, it asks about them again.
export function heldMark(mark, since) { return ('held:' + (Date.parse(since) || 0) + ':' + mark).substring(0, 200); }

// One change in words, for the list of changes. before may be null: that is the first version.
export function ownChangeWords(before, after, nameOf) {
  if (!after) { return ''; }
  var n = function (id) { return String((nameOf && nameOf(id)) || 'somebody'); };
  var minus = function (a, b) { return a.filter(function (id) { return b.indexOf(id) === -1; }); };
  if (!before) { return 'made, ' + (after.on ? 'ON' : 'OFF') + ' · goes to ' + after.people.map(n).join(', ') + (after.next.length ? ' · then to ' + after.next.map(n).join(', ') : ''); }
  var out = [];
  if (before.away !== after.away) { out.push(after.away ? 'put away' : 'brought back'); }
  if (before.on !== after.on) { out.push(after.on ? 'switched ON' : 'switched OFF'); }
  var a = ownWords(before.rule); var b = ownWords(after.rule);
  if (a.title !== b.title) { out.push('it was “' + a.title + '”'); }
  if (a.under !== b.under) { out.push(a.under.replace(/\. Sundays.*$/, '') === b.under.replace(/\. Sundays.*$/, '') ? (after.rule.sunday ? 'Sundays count now' : 'Sundays do not count now') : 'it was ' + a.under); }
  if (a.title === b.title && before.rule.words !== after.rule.words) { out.push(after.rule.words ? 'your words: “' + after.rule.words + '”' : 'took off your words'); }
  if (before.rule.pass !== after.rule.pass) { out.push('goes on after ' + plural(after.rule.pass, 'hour')); }
  [['people', 'added ', 'took off '], ['next', 'next person: added ', 'next person: took off ']].forEach(function (k) {
    var add = minus(after[k[0]], before[k[0]]); var off = minus(before[k[0]], after[k[0]]);
    if (add.length) { out.push(k[1] + add.map(n).join(', ')); }
    if (off.length) { out.push(k[2] + off.map(n).join(', ')); }
  });
  return out.length ? out.join(' · ') : 'saved with no change';
}
