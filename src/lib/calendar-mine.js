// v55.83-ALV — on the screen: what I chose for my own calendar, and the days of orders (Max 28 Dec 2026, calendar step 4). The server decides
// (calendar-person-server.js, calendar-orders-server.js). Until sql/calendar-links.sql was run it answers ready = false and nothing of it is shown.
import { hubFetch } from './hub-fetch';

var LOST = 'It could not be saved. Please check your connection and try again.'; var DOOR = '/api/calendar/mine';
export function readMine() { return hubFetch(DOOR).then(function (r) { return r.json(); }).then(function (j) { return j && j.ok ? j : null; }).catch(function () { return null; }); }
export function changeMine(b) {
  return hubFetch(DOOR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
    .then(function (r) { return r.json(); }).then(function (j) { return j && typeof j === 'object' ? j : { ok: false, error: LOST }; }).catch(function () { return { ok: false, error: LOST }; });
}
// { us: null | { list, read_at } | { error }, egypt: the same }, or null when it could not be read
export function readOrderDays() { return hubFetch('/api/calendar/orders').then(function (r) { return r.json(); }).then(function (j) { return j && j.ok ? { us: j.us || null, egypt: j.egypt || null } : null; }).catch(function () { return null; }); }

// The days of orders as whole-day marks. They only look like entries: they are saved nowhere, make nobody busy, ring nobody, and one press opens
// the order or the shipment itself. Each says which of the two businesses it is of. tr = the words in the language of the calendar.
export var SIDE = { us: { word: 'US', long: 'US order', color: '#ffffff' }, egypt: { word: 'Egypt', long: 'Egypt shipment', color: '#45d6c8' } };
var WHAT = { load: 'Loading', arrive: 'Arrival', expected: 'Expected' };
export function markWords(ev) { return ev._what === 'load' ? (ev._done ? 'It was loaded' : 'It is loaded that day') : ev._what === 'expected' ? 'It is expected that day' : ev._side === 'egypt' ? 'It arrived' : 'It arrives that day'; }
export function orderMarks(days, tr) {
  var out = []; var say = tr || function (s) { return s; };
  var num = say(SIDE.us.word) === SIDE.us.word ? function (n) { return n; } : function (n) { return '\u2066' + n + '\u2069'; }; // between Arabic words 1002-77 would be drawn as 77-1002: the two marks keep it as it is
  ['us', 'egypt'].forEach(function (side) {
    var d = days && days[side]; if (!d || !Array.isArray(d.list)) { return; }
    d.list.forEach(function (x) {
      out.push({ id: 'ord-' + x.id, _order: true, _side: side, _open: side === 'us' ? String(x.order) : x.receipt, _what: x.what, _done: !!x.done, _color: SIDE[side].color, title: say(SIDE[side].word) + ' · ' + say(WHAT[x.what] || 'Arrival') + ' ' + num(x.number),
        event_date: x.date, event_time: null, event_type: 'task', completed: false, _sort_key: 'zzy' + side + x.number + x.what });
    });
  });
  return out;
}

// ---- the language of the calendar: English until somebody chooses Arabic ----
var KEY = 'hub-calendar-lang'; export var LANG_EVENT = 'hub-calendar-lang';
export function langHere() { try { return typeof window !== 'undefined' && window.localStorage.getItem(KEY) === 'ar' ? 'ar' : 'en'; } catch (e) { return 'en'; } }
export function langChosen() { try { return typeof window !== 'undefined' && !!window.localStorage.getItem(KEY); } catch (e) { return false; } }
export function keepLang(l) { try { window.localStorage.setItem(KEY, l === 'ar' ? 'ar' : 'en'); } catch (e) { /* it holds until the page is closed */ } }
// the language button at the top of the Hub sets the calendar too
export function sayLang(l) { keepLang(l); try { window.dispatchEvent(new CustomEvent(LANG_EVENT, { detail: l === 'ar' ? 'ar' : 'en' })); } catch (e) { /* the calendar reads it when it opens */ } }
