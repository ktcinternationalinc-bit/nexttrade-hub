// v55.83-AHY — "Message the team": the rules behind the pop-up, in one place (Max 19 Dec 2026: "you send a notification ... and
// they have to acknowledge it"; "It comes as a pop-up on the dashboard").
// Pure: no screen, no database. unackedTeamMessages is the SAME rule the old Home block and the alarm in page.jsx already use:
//   a message is mine when it is active and was sent to everyone or to me; it stays open until I acknowledged it.
import { filterActiveUsers } from './active-users';

// The messages this person still has to acknowledge. Urgent first, then the oldest first, so nothing waits behind newer ones.
export function unackedTeamMessages(announcements, acks, myId) {
  if (!myId || !Array.isArray(announcements)) return [];
  var mine = {};
  (Array.isArray(acks) ? acks : []).forEach(function (k) { if (k && k.user_id === myId) mine[k.announcement_id] = true; });
  var open = announcements.filter(function (a) {
    return !!a && a.active !== false && (!a.target_user || a.target_user === myId) && !mine[a.id];
  });
  return open.slice().sort(function (a, b) {
    var ua = a.priority === 'urgent' ? 0 : 1;
    var ub = b.priority === 'urgent' ? 0 : 1;
    if (ua !== ub) return ua - ub;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

// Who a message went to, who acknowledged and who has not. A message to everyone counts the people who are active today
// (somebody who left can never acknowledge), plus anyone who did acknowledge. The sender is not waited for.
export function teamMessageProgress(a, acks, teamUsers) {
  var users = Array.isArray(teamUsers) ? teamUsers : [];
  var mineAcks = (Array.isArray(acks) ? acks : []).filter(function (k) { return k && a && k.announcement_id === a.id; });
  var ackedIds = {};
  mineAcks.forEach(function (k) { ackedIds[k.user_id] = true; });
  var people;
  if (a && a.target_user) {
    people = users.filter(function (u) { return u && u.id === a.target_user; });
  } else {
    var active = filterActiveUsers(users);
    var activeIds = {};
    active.forEach(function (u) { activeIds[u.id] = true; });
    people = active.concat(users.filter(function (u) { return u && !activeIds[u.id] && ackedIds[u.id]; }))
      .filter(function (u) { return !a || u.id !== a.posted_by; });
  }
  var nameOf = function (u) { return String((u && u.name) || 'Someone'); };
  var acked = people.filter(function (u) { return ackedIds[u.id]; }).map(nameOf);
  var waiting = people.filter(function (u) { return !ackedIds[u.id]; }).map(nameOf);
  return { total: people.length, acked: acked, waiting: waiting };
}

// The solid block that says how important a message is (same three levels as the send form).
export function teamMessageLevel(priority) {
  if (priority === 'urgent') return { label: 'URGENT', ar: 'عاجل', bg: '#ff5d5d' };
  if (priority === 'warning') return { label: 'IMPORTANT', ar: 'مهم', bg: '#ffb020' };
  return { label: 'INFO', ar: 'معلومة', bg: '#6fb1ff' };
}
