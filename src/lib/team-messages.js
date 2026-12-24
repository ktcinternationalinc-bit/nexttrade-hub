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
  var open = people.filter(function (u) { return !ackedIds[u.id]; });
  // waitingPeople (v55.83-AJA): the same people with their ids, so the list can say how far the alert on each phone got
  return { total: people.length, acked: acked, waiting: open.map(nameOf), waitingPeople: open.map(function (u) { return { id: u.id, name: nameOf(u) }; }) };
}

// The solid block that says how important a message is (same three levels as the send form).
export function teamMessageLevel(priority) {
  if (priority === 'urgent') return { label: 'URGENT', ar: 'عاجل', bg: '#ff5d5d' };
  if (priority === 'warning') return { label: 'IMPORTANT', ar: 'مهم', bg: '#ffb020' };
  return { label: 'INFO', ar: 'معلومة', bg: '#6fb1ff' };
}

// The tracking list (Max 19 Dec: "they're tracked somewhere"): the messages the Hub has loaded, each with who it went to, who
// acknowledged (and when) and who has not. Problems first: messages still waiting on somebody (urgent, important, then the oldest),
// then the ones everybody acknowledged, then the archived ones (newest first).
export function teamMessageBoardRows(announcements, acks, teamUsers) {
  var users = Array.isArray(teamUsers) ? teamUsers : [];
  var allAcks = Array.isArray(acks) ? acks : [];
  var byId = {};
  users.forEach(function (u) { if (u) byId[u.id] = u; });
  var nameFor = function (id, fallback) { return String((byId[id] && byId[id].name) || fallback); };
  var rows = (Array.isArray(announcements) ? announcements : []).filter(Boolean).map(function (a) {
    var p = teamMessageProgress(a, allAcks, users);
    var when = {};
    allAcks.forEach(function (k) { if (k && k.announcement_id === a.id) when[nameFor(k.user_id, 'Someone')] = k.acked_at || null; });
    return {
      id: a.id, message: a,
      to: a.target_user ? nameFor(a.target_user, 'One person') : 'Everyone',
      from: nameFor(a.posted_by, 'Admin'),
      state: a.active === false ? 'archived' : (p.waiting.length > 0 ? 'waiting' : 'done'),
      total: p.total,
      acked: p.acked.map(function (n) { return { name: n, at: when[n] || null }; }),
      waiting: p.waiting,
      waitingPeople: p.waitingPeople,
    };
  });
  var stateOrder = { waiting: 0, done: 1, archived: 2 };
  var levelOrder = function (r) { return r.message.priority === 'urgent' ? 0 : r.message.priority === 'warning' ? 1 : 2; };
  return rows.sort(function (x, y) {
    if (stateOrder[x.state] !== stateOrder[y.state]) return stateOrder[x.state] - stateOrder[y.state];
    if (x.state === 'waiting') {
      if (levelOrder(x) !== levelOrder(y)) return levelOrder(x) - levelOrder(y);
      return String(x.message.created_at || '').localeCompare(String(y.message.created_at || ''));
    }
    return String(y.message.created_at || '').localeCompare(String(x.message.created_at || ''));
  });
}
