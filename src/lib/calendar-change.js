// v55.83-ALQ — how a screen asks for a change of a calendar entry. Everything is checked and done on the server (calendar-change-server.js).
import { hubFetch } from './hub-fetch';

var LOST = 'It could not be saved. Please check your connection and try again.';
export function changeCalendar(b) {
  return hubFetch('/api/calendar/change', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
    .then(function (r) { return r.json(); }).then(function (j) { return j && typeof j === 'object' ? j : { ok: false, error: LOST }; }).catch(function () { return { ok: false, error: LOST }; });
}
export function calendarHistory(id) {
  return hubFetch('/api/calendar/change?id=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (j) { return j && j.ok ? j.list || [] : null; }).catch(function () { return null; });
}
// "Saved for 23 days. 2 people were told."
export function savedWords(said, r) {
  return said + (r.days > 1 ? ' for ' + r.days + ' days' : '') + '.' + (r.gone ? ' ' + r.gone + (r.gone === 1 ? ' day was' : ' days were') + ' taken away.' : '') + (r.told ? ' ' + (r.told === 1 ? '1 person was' : r.told + ' people were') + ' told.' : '');
}
// v55.83-ALU — "Other time" pressed in an alert: the entry opens with that question open. '' = forgotten again.
var timeOf = { id: '', at: 0 };
export function wantTime(id) { timeOf = { id: id, at: Date.now() }; }
export function wantsTime(id) { return !!id && timeOf.id === id && Date.now() - timeOf.at < 20000; }
// v55.83-ALT — working hours, days off and free days (calendar-hours-server.js). ready = false: the script was not run yet, and nothing of it is shown.
export function readHours() {
  return hubFetch('/api/calendar/hours').then(function (r) { return r.json(); }).then(function (j) { return j && j.ok ? { ready: !!j.ready, hours: j.hours || [], off: j.off || [], free: j.free || [] } : null; }).catch(function () { return null; });
}
export function saveHours(b) {
  return hubFetch('/api/calendar/hours', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
    .then(function (r) { return r.json(); }).then(function (j) { return j && typeof j === 'object' ? j : { ok: false, error: LOST }; }).catch(function () { return { ok: false, error: LOST }; });
}
