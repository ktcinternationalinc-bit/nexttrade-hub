// v55.83 — Work feed "✓ Corrected" (Max, 10 Dec 2026: "The feeds — They need to have a button that will take me to the exact place where
// i can update or fix the issue. and a confirm button that it was corrected.").
// Pressing ✓ Corrected on an item records who said it was corrected and when (table work_feed_corrections, sql/v55-83-work-feed-corrected.sql).
// It does NOT close anything by itself: the feed checks again at once. Gone → it moves to Resolved ("the Hub confirmed it is fixed").
// Still there → it stays, marked "said corrected <when> by <who> — STILL NOT FIXED", until the Hub no longer sees the problem.
// Pure helpers shared by /api/work-feed/corrected and the feed screen. Server-safe (one import, no 'use client'); SWC-safe (var + concatenation).
import { FEED_TASKS } from './work-feed-tasks';

export var CORRECTED_TABLE = 'work_feed_corrections';
export var CORRECTED_DAYS = 45;       // an unconfirmed "said corrected" older than this is no longer shown (the item shows plain)
export var CORRECTED_MAX_KEYS = 2000; // one feed never shows more items than this
export var SHIPPING_TASK = 'shipping_quotes_missing'; // its list changes only when the Warehouse shipping sync runs

var LIVE = {}; FEED_TASKS.forEach(function (t) { if (t.live) { LIVE[t.key] = true; } });

// the feed task an item key belongs to ('order_paperwork:nextrade-live:12:1002-9148' → 'order_paperwork'), or null when the key is not a
// live feed item key (wrong shape, too long, control characters)
export function correctedTask(key) {
  if (typeof key !== 'string' || key.length < 3 || key.length > 400 || /[\u0000-\u001f\u007f]/.test(key)) { return null; }
  var i = key.indexOf(':'); if (i < 1 || i === key.length - 1) { return null; }
  var t = key.substring(0, i);
  return LIVE[t] === true ? t : null;
}

// the keys a request names: only well-formed, unique, at most CORRECTED_MAX_KEYS (null = not a list)
export function cleanKeys(keys) {
  if (!Array.isArray(keys)) { return null; }
  var seen = {}; var out = [];
  for (var i = 0; i < keys.length && out.length < CORRECTED_MAX_KEYS; i++) {
    var k = keys[i]; if (correctedTask(k) && !seen[k]) { seen[k] = true; out.push(k); }
  }
  return out;
}

// rows = work_feed_corrections rows for these keys (any order) → { key: { said_at, said_by, said_by_name } }: the LATEST row of each key, only
// while it is open (no confirmed_at) and said within CORRECTED_DAYS (and on or after floor, the person's history window, when given).
// A newer confirmed row means the item was fixed after that: older open rows of the key no longer count.
export function openClaims(rows, keys, nowMs, floor) {
  var want = {}; (keys || []).forEach(function (k) { want[k] = true; });
  var latest = {};
  (rows || []).forEach(function (r) {
    if (!r || !want[r.item_key]) { return; }
    var t = Date.parse(r.said_at || ''); if (!isFinite(t)) { return; }
    var cur = latest[r.item_key];
    if (!cur || t > cur.t || (t === cur.t && String(r.id || '') > String(cur.row.id || ''))) { latest[r.item_key] = { t: t, row: r }; }
  });
  var limit = (typeof nowMs === 'number' ? nowMs : Date.now()) - CORRECTED_DAYS * 86400000;
  var floorMs = floor ? Date.parse(String(floor).length === 10 ? floor + 'T00:00:00Z' : floor) : NaN;
  var out = {};
  Object.keys(latest).forEach(function (k) {
    var l = latest[k]; var r = l.row;
    if (r.confirmed_at || l.t < limit || (isFinite(floorMs) && l.t < floorMs)) { return; }
    out[k] = { said_at: r.said_at, said_by: r.said_by || null, said_by_name: r.said_by_name || null };
  });
  return out;
}

// What the feed does with one item:
//   'hide'       — ✓ Corrected was just pressed; the Hub has not looked again yet (it is looking now)
//   'wait_sync'  — a Warehouse shipping quote said corrected after the last Warehouse shipping sync: the Hub checks it at the next sync
//   'still_open' — the Hub looked again after it was said corrected and still sees the problem
//   'unverified' — said corrected, but what is on screen is the last good copy (the latest refresh of that list failed): the Hub has NOT
//                  checked again, so it is never called "still not fixed" (Codex 10 Dec 19:08)
//   null         — nobody said it is corrected
export function correctedState(item, claim, ctx, group) {
  if (!item || !item.key) { return null; }
  var c = ctx || {};
  if (c.pending && c.pending[item.key]) { return 'hide'; }
  if (!claim) { return null; }
  if (item.stale || (group && group.stale)) { return 'unverified'; }
  if (correctedTask(item.key) === SHIPPING_TASK) {
    var synced = Date.parse(c.shippingSyncedAt || ''); var said = Date.parse(claim.said_at || '');
    if (!isFinite(synced) || !isFinite(said) || said > synced) { return 'wait_sync'; }
  }
  return 'still_open';
}

// "10 Dec, 3:05 PM" (Eastern, as the Hub shows times)
export function correctedWhen(iso) {
  var t = Date.parse(iso || ''); if (!isFinite(t)) { return 'earlier'; }
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', day: 'numeric', month: 'short' }).format(new Date(t)) + ', '
      + new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(t));
  } catch (e) { return new Date(t).toISOString().substring(0, 16).replace('T', ' ') + ' UTC'; }
}

// "said corrected 10 Dec, 3:05 PM by Max" (by you, when it was the person looking)
export function correctedBy(claim, meId) {
  if (!claim) { return ''; }
  var who = claim.said_by && meId && claim.said_by === meId ? 'you' : (claim.said_by_name || 'a team member');
  return 'said corrected ' + correctedWhen(claim.said_at) + ' by ' + who;
}

// The feed as shown: items just said corrected (or waiting for the shipping sync) are left out, the others said corrected carry
// x.corrected = { state, words }. Returns { groups, hidden: [titles], waiting: [titles] }; the counts follow the groups (tally them).
export function applyCorrected(groups, claims, ctx, meId) {
  var hidden = []; var waiting = []; var out = [];
  (groups || []).forEach(function (g) {
    var items = [];
    (g.items || []).forEach(function (x) {
      var claim = claims ? claims[x.key] : null;
      var st = correctedState(x, claim, ctx, g);
      if (st === 'hide') { hidden.push(x.title || x.key); return; }
      if (st === 'wait_sync') { waiting.push(x.title || x.key); return; }
      if (st === 'still_open' || st === 'unverified') { items.push(Object.assign({}, x, { corrected: { state: st, words: correctedBy(claim, meId) } })); return; }
      items.push(x);
    });
    if (items.length) { out.push(items.length === (g.items || []).length && !items.some(function (x) { return x.corrected; }) ? g : Object.assign({}, g, { items: items })); }
  });
  return { groups: out, hidden: hidden, waiting: waiting };
}
