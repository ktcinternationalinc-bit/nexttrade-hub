import { etDateStr } from './et-time';
import { rolloutDate } from './supervisor-time';

// Keep clock evidence independent of schedule scoring, logouts and legacy
// last_seen heartbeats. An overnight login may have no input on its second day.
export async function loadLastInput(db, members, reporter, from, to) {
  const start = from < rolloutDate ? rolloutDate : from;
  const days = new Map();
  for (const person of members) {
    for (const day of person.days) {
      if (day.idle != null && day.date >= start && day.date <= to) {
        days.set(person.id + '/' + day.date, day);
      }
    }
  }
  if (!days.size) return true;
  const inputs = new Map();
  const args = { p_from: start, p_to: to, p_reporter: reporter };
  try {
    for (let offset = 0; ; offset += 1000) {
      const {data, error} = await db.rpc('attendance_last_input', args)
        .order('user_id').order('date').range(offset, offset + 999);
      if (error || !Array.isArray(data)) return false;
      for (const row of data) {
        const day = days.get(row.user_id + '/' + row.date);
        const stamp = Date.parse(row.last_input_at);
        if (day && Number.isFinite(stamp) && etDateStr(new Date(stamp)) === day.date) {
          inputs.set(day, stamp);
        }
      }
      if (data.length < 1000) break;
    }
  } catch {
    return false;
  }
  for (const [day, stamp] of inputs) day.lastInput = stamp;
  return true;
}
