// v55.83-AMO — Previous and Next in Messages. Max 30 Dec 2026: "If I go into messages and I'm reading messages, I can go to the back, next,
// or the previous one or the next one, based on which one I select, and I can go back and forth to the next message."
// The order is the order of the list the person came from: what waits for them first, then the other open conversations; the closed ones
// are a list of their own. It is kept as it stood when they opened the first one: a conversation that was read or closed on the way changes
// its place in the list, and Next must not jump because of that. What is new since then comes at the end, so Next reaches it too.
// Pure. SWC-safe: var + string concatenation only.
function low(v) { return String(v || '').toLowerCase(); }

// rows = my conversations as the list has them; waits = what still waits for me (null = not known)
export function walkOrder(rows, waits) {
  var by = {}; (rows || []).forEach(function (r) { if (r && r.id) { by[low(r.id)] = r; } });
  var open = []; var closed = [];
  var add = function (id) { var to = by[id] && !by[id].open ? closed : open; if (by[id] && to.indexOf(id) === -1) { to.push(id); } };
  (waits || []).forEach(function (w) { if (w && w.kind === 'chat') { add(low(w.chat)); } });
  (rows || []).forEach(function (r) { if (r && r.id) { add(low(r.id)); } });
  return { open: open, closed: closed };
}
// The order to walk in while the conversation `id` is on the screen: the one of before, or a new one when that conversation is not in it.
// { ids, open } or null, when it is not in the list (yet).
export function keepWalk(old, rows, waits, id) {
  var now = walkOrder(rows, waits); var me = low(id); var all = now.open.concat(now.closed);
  if (old && old.ids.indexOf(me) !== -1) {
    var stay = old.ids.filter(function (x) { return x === me || all.indexOf(x) !== -1; }); // one that was deleted is gone
    (old.open ? now.open : now.closed).forEach(function (x) { if (stay.indexOf(x) === -1) { stay.push(x); } });
    return { ids: stay, open: old.open };
  }
  if (now.open.indexOf(me) !== -1) { return { ids: now.open, open: true }; }
  if (now.closed.indexOf(me) !== -1) { return { ids: now.closed, open: false }; }
  return null;
}
// Where I am: { n, of, prev, next } (prev and next = the number of that conversation, or null at the end), or null.
export function walkAt(walk, id) {
  var i = walk ? walk.ids.indexOf(low(id)) : -1; if (i === -1) { return null; }
  return { n: i + 1, of: walk.ids.length, open: walk.open, prev: walk.ids[i - 1] || null, next: walk.ids[i + 1] || null };
}
