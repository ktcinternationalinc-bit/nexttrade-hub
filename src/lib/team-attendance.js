// One reader for Admin > Team Activity and Ask the Hub. Keep the same daily
// seconds and person-level idle exits as Admin > Logins. Device sign-ins
// explain those totals, but must never be summed or counted as person exits.
import { activityAccess, nyDay } from './team-activity-server';

const pageSize = 1000;
async function pages(build, id) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1);
    if (error || !Array.isArray(data)) throw Error('Sign-in details unavailable');
    for (const row of data) {
      if (row.user_id !== id) throw Error('Unexpected sign-in record');
      if (row.logout_reason !== 'presence_duplicate') rows.push(row);
    }
    if (data.length < pageSize) return rows;
  }
}

function dayWithDetails(day, rows, today) {
  const legacy = day.idle == null;
  const sessions = [];
  for (const row of rows) {
    const start = nyDay(row.login_at);
    const end = row.logout_at ? nyDay(row.logout_at) : null;
    if (!start || start > day.date || (end && end < day.date) || (legacy && day.date !== row.date)) continue;
    // A continuing session is not a new login at midnight. Show each real
    // clock event only on its own ET date, even for a one-day selection.
    const begins = start === day.date;
    const ends = end === day.date;
    const kind = ends ? (row.logout_reason === 'auto_timeout' ? 'timed_out' : 'signed_out')
      : legacy ? 'unknown' : end || day.date < today ? 'continues' : 'open';
    sessions.push({
      source: legacy ? 'Hub (older log)' : row.source === 'warehouse' ? 'Warehouse' : 'Hub',
      in_at: begins ? row.login_at : null, out_at: ends ? row.logout_at : null, out_kind: kind
    });
  }
  sessions.sort((a,b) => (Date.parse(a.in_at) || 0) - (Date.parse(b.in_at) || 0));
  const unfinished = sessions.find(s => !s.out_at);
  const last = unfinished || sessions.reduce((a,b) => !a || Date.parse(b.out_at) > Date.parse(a.out_at) ? b : a, null);
  return {
    date: day.date, sessions, legacy,
    first_in: sessions[0]?.in_at ?? null, overnight: !!sessions.length && !sessions[0].in_at,
    last_out: last?.out_at ?? null, last_out_kind: last?.out_kind ?? 'unknown',
    logged_seconds: day.logged, minutes: day.logged == null ? null : day.logged / 60,
    active_seconds: day.active, idle_seconds: day.idle, idle_logouts: day.timeouts
  };
}

export async function teamAttendance(db, users, viewer, personId, range, nowIso = new Date().toISOString()) {
  const gate = activityAccess(users, viewer, personId);
  if (!personId || !gate.ok) throw Error('Team activity is restricted');
  const person = users.find(u => u.id === personId);
  if (!person) throw Error('Team member unavailable');
  // The existing Team Activity grant includes indirect reports. The SQL scope
  // is one level deep. Narrow an authorized indirect lookup to the selected
  // person as the scope root, then filter every read by that exact ID.
  const reporter = gate.superAdmin ? null : person.reports_to === viewer.id ? viewer.id : personId;
  const result = await db.rpc('session_supervisor_summary_30', { p_reporter: reporter })
    .select('id,days').eq('id', personId);
  const member = result.data?.[0];
  if (result.error || member?.id !== personId || !Array.isArray(member.days)) throw Error('Attendance unavailable');
  const days = member.days.filter(d => d.date >= range.from && d.date <= range.to)
    .sort((a,b) => b.date.localeCompare(a.date));
  const args = { p_reporter: reporter, p_from: range.from, p_to: range.to };
  const columns = 'user_id,date,login_at,logout_at,logout_reason';
  const [tracked, older] = await Promise.all([
    days.some(d => d.idle != null)
      ? pages(() => db.rpc('session_activity_log', args).select(columns + ',source').eq('user_id', personId), personId) : [],
    days.some(d => d.idle == null)
      ? pages(() => db.from('user_sessions').select(columns).eq('user_id', personId)
        .gte('date', range.from).lte('date', range.to).order('id'), personId) : []
  ]);
  const today = nyDay(nowIso);
  return days.map(d => dayWithDetails(d,d.idle == null ? older : tracked,today));
}
