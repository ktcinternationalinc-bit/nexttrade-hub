// v55.83-ALT — asking for days off from the calendar. It is the same request as in Jenna's HR desk (MyHRDesk.jsx, "Vacation / Time off"): one line in
// hr_requests, read in Admin → HR Inbox, and a message to the manager of the person and to the super admin. A request is no day off yet: it is one
// when a super admin set it (calendar-hours-server.js). SWC-safe: var + string concatenation only.
import { supabase } from './supabase';
import { hubFetch } from './hub-fetch';
import { isActiveUser } from './active-users';
import { daysWords } from './calendar-time';

// who gets it: the manager, when there is one, and the super admin; never oneself
export function whoDecides(users, me) {
  var list = (users || []).filter(isActiveUser); var by = function (f) { return list.filter(f)[0] || null; }; var mine = by(function (u) { return u.id === me; });
  var boss = mine && mine.reports_to ? by(function (u) { return u.id === mine.reports_to; }) : null; var top = by(function (u) { return u.role === 'super_admin'; });
  return [boss, top].filter(function (u, i, a) { return u && u.id !== me && a.indexOf(u) === i; }).map(function (u) { return { id: u.id, name: u.name, boss: !!boss && u.id === boss.id }; });
}
export function whoWords(list) { return list.map(function (u) { return u.name + (u.boss ? ' (your manager)' : ''); }).join(' and '); }

// { ok, number, same, told } or { ok: false, error }
export async function askForDays(users, me, from, to) {
  var last = to || from; var who = whoDecides(users, me); var when = daysWords(from, last); var name = ((users || []).filter(function (u) { return u.id === me; })[0] || {}).name || 'A teammate';
  if (!who.length) { return { ok: false, error: 'The Hub does not know who decides about it. Please tell your manager.' }; }
  try {
    var old = await supabase.from('hr_requests').select('id, request_number').eq('submitted_by', me).eq('category', 'vacation').eq('starts_on', from).eq('ends_on', last).eq('status', 'submitted').limit(1);
    if (old.error) { return { ok: false, error: 'It could not be sent. Please try again.' }; }
    if ((old.data || []).length) { return { ok: true, same: true, number: old.data[0].request_number || '', told: true }; }
    var title = 'Days off: ' + when;
    var w = await supabase.from('hr_requests').insert({ submitted_by: me, category: 'vacation', title: title, description: null, priority: 'normal', starts_on: from, ends_on: last, visibility: 'admin', status: 'submitted' }).select().maybeSingle();
    if (w.error) { return { ok: false, error: 'It could not be sent. Please try again.' }; }
    var number = (w.data && w.data.request_number) || ''; var told = false;
    try {
      var r = await hubFetch('/api/notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'hr_request', recipientIds: who.map(function (u) { return u.id; }), subject: '📝 HR Request: ' + title, triggeredBy: me,
        body: name + ' asks for days off in the calendar.\n\nTopic: Vacation / Time off\nReference: ' + (number || 'submitted') + '\nPriority: normal\nDates: ' + from + (last !== from ? ' to ' + last : '') + '\n\nReview it in KTC Hub → Admin → HR Inbox. A super admin sets the days in Calendar → Hours and days off.' }) });
      told = !!(r && r.ok);
    } catch (e) { told = false; }
    return { ok: true, number: number, told: told };
  } catch (e) { return { ok: false, error: 'It could not be sent. Please check your connection and try again.' }; }
}
