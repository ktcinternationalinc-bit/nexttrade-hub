// One link per bank (Max, 5 Dec 2026). His rules: he sees ONE link per bank (behind the scenes there can be any number); a new link takes
// over from the old one and continues from the last date the Hub has; never duplicate lines (the matched / categorised copy always wins,
// the plain copy is hidden, never deleted); nothing categorised or matched is ever lost.
//
// Why this file exists: one Chase sign-in holds accounts of TWO companies (KTC …3774 …3932 …6337 …6338 …6353, RTM …9909). Chase stops
// feeding the OLDER Plaid link whenever the same sign-in is linked again. The KTC link of 17 Nov went silent on 1 Dec; the RTM link of
// 2 Dec carried all 6 accounts. Screens used to pick "the live link" by last_synced (a sync that brings nothing still stamps it) or by
// the connection's own company (the RTM link holds KTC accounts), so they picked the silent link.
//
// The rules here, used by the Duplicate-bank-links panel, the Bank tab and the new-link save:
//   - the same real account = same bank + same last 4 + same company of the ACCOUNT (not of the connection);
//   - the live link of a real account is the one that actually RECEIVES lines: its newest line (copies count — they prove the bank sent
//     them) or its last_successful_posted_date, whichever is later; a link whose last pull failed does not count as receiving;
//     ties: a link whose pull is working, then the most lines kept, then the most lines, then the older link;
//   - a NEW link's account that matches an account on an existing live link takes THAT account's company and is not excluded.
// Pure functions only (no database): the screens and the server both use them. Var + string joins (server code style).

export var BEHIND_DAYS = 7; // a bank card whose newest line (across all its accounts) is older than this says "Waiting for the bank"

export function day(x) { return x ? String(x).substring(0, 10) : ''; }
export function instKey(c) { return String((c && (c.institution_id || c.institution_name)) || '?').toLowerCase(); }
export function accountCompanyOf(a, c) { return (a && a.wave_business_id) || (c && c.wave_business_id) || ''; }
export function isExcludedAccount(a, c) { return !!(a && a.excluded_wave_business_id) && a.excluded_wave_business_id === accountCompanyOf(a, c); }
export function isLive(c) { return !!c && c.status !== 'archived' && c.status !== 'manual'; }
function laterDay(a, b) { return !a ? (b || '') : !b ? a : (a > b ? a : b); }

// newest day this link has delivered: its newest line (any status) or the day its last good pull reached
export function linkNewestDate(conn, lines) {
  var best = day(conn && conn.last_successful_posted_date);
  (lines || []).forEach(function (t) { best = laterDay(best, day(t && (t.posted_date || t.date))); });
  return best || null;
}
// { account id: newest day } from plain lines
export function newestByAccount(lines) {
  var out = {};
  (lines || []).forEach(function (t) { if (!t || !t.account_id) { return; } out[t.account_id] = laterDay(out[t.account_id] || '', day(t.posted_date || t.date)); });
  return out;
}
// the date that counts for "is it receiving": none when the last pull failed
export function freshKey(conn, newest) { return conn && String(conn.last_sync_status || '') !== 'error' && newest ? String(newest) : ''; }
// a, b: { conn, newest, syncing, kept, lines } → negative when a is the better live link
export function compareLive(a, b) {
  var fa = freshKey(a.conn, a.newest); var fb = freshKey(b.conn, b.newest);
  if (fa !== fb) { return fa < fb ? 1 : -1; }
  return ((b.syncing ? 1 : 0) - (a.syncing ? 1 : 0)) || ((Number(b.kept) || 0) - (Number(a.kept) || 0)) || ((Number(b.lines) || 0) - (Number(a.lines) || 0))
    || String((a.conn && a.conn.created_at) || '').localeCompare(String((b.conn && b.conn.created_at) || '')) || String((a.conn && a.conn.id) || '').localeCompare(String((b.conn && b.conn.id) || ''));
}

// ── Bank tab: ONE card per bank sign-in ────────────────────────────────────────────────────────────────────────────────────────────
// conns: live links. accounts: their accounts (excluded ones already left out). lines: the lines the screen has (for newest dates).
// Links of the same bank whose accounts share a last 4 are one card. Each real account (bank + company + last 4) is shown once, from
// its live link. → { cards: [{ key, institution_name, primary, links, older }], canonical: { account id: true }, superseded: { id: canonical id },
//                    newest: { account id: newest day across every copy of that real account } }
export function signInCards(conns, accounts, lines) {
  var live = (conns || []).filter(function (c) { return !!c && c.status !== 'archived'; });   // a manual (statement-only) bank is a card too
  var cardInst = function (c) { return String((c && (c.institution_id || c.institution_name || c.id)) || '?').toLowerCase(); };
  var byId = {}; live.forEach(function (c) { byId[c.id] = c; });
  var accts = (accounts || []).filter(function (a) { return a && byId[a.connection_id]; });
  var nb = newestByAccount(lines);
  var lineCount = {}; (lines || []).forEach(function (t) { if (t && t.account_id) { lineCount[t.account_id] = (lineCount[t.account_id] || 0) + 1; } });
  // cluster links: same bank + a shared last 4
  var parent = {}; live.forEach(function (c) { parent[c.id] = c.id; });
  function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
  var firstByMask = {};
  accts.forEach(function (a) {
    if (!a.mask) { return; }
    var k = cardInst(byId[a.connection_id]) + '|' + String(a.mask);
    if (firstByMask[k] === undefined) { firstByMask[k] = a.connection_id; } else { var r1 = find(firstByMask[k]); var r2 = find(a.connection_id); if (r1 !== r2) { parent[r2] = r1; } }
  });
  // the live copy of each real account
  var realKey = function (a) { var c = byId[a.connection_id]; return cardInst(c) + '|' + accountCompanyOf(a, c) + '|' + String(a.mask || a.plaid_account_id); };
  var groupsOfReal = {};
  accts.forEach(function (a) { var k = realKey(a); (groupsOfReal[k] = groupsOfReal[k] || []).push(a); });
  var canonical = {}; var superseded = {}; var newest = {};
  Object.keys(groupsOfReal).forEach(function (k) {
    var list = groupsOfReal[k];
    var ranked = list.map(function (a) {
      var c = byId[a.connection_id];
      return { a: a, conn: c, newest: laterDay(nb[a.plaid_account_id] || '', day(c.last_successful_posted_date)), syncing: false, kept: lineCount[a.plaid_account_id] || 0, lines: lineCount[a.plaid_account_id] || 0 };
    }).sort(compareLive);
    var best = ranked[0].a.plaid_account_id;
    var nd = ''; list.forEach(function (a) { nd = laterDay(nd, nb[a.plaid_account_id] || ''); });
    canonical[best] = true;
    list.forEach(function (a) { newest[a.plaid_account_id] = nd || null; if (a.plaid_account_id !== best) { superseded[a.plaid_account_id] = best; } });
  });
  // the cards
  var members = {}; live.forEach(function (c) { var r = find(c.id); (members[r] = members[r] || []).push(c); });
  var cards = Object.keys(members).map(function (r) {
    var list = members[r];
    var owns = {}; accts.forEach(function (a) { if (canonical[a.plaid_account_id]) { owns[a.connection_id] = (owns[a.connection_id] || 0) + 1; } });
    var ranked = list.map(function (c) {
      var own = accts.filter(function (a) { return a.connection_id === c.id; });
      var ln = 0; var nd = day(c.last_successful_posted_date);
      own.forEach(function (a) { ln += lineCount[a.plaid_account_id] || 0; nd = laterDay(nd, nb[a.plaid_account_id] || ''); });
      return { conn: c, newest: nd, syncing: false, kept: owns[c.id] || 0, lines: ln };
    }).sort(compareLive);
    var primary = ranked[0].conn;
    return { key: 'card:' + primary.id, institution_name: primary.institution_name || 'Bank', primary: primary, links: ranked.map(function (x) { return x.conn; }), older: ranked.slice(1).map(function (x) { return x.conn; }) };
  }).sort(function (a, b) { return String(a.institution_name).localeCompare(String(b.institution_name)) || String(a.primary.created_at || '').localeCompare(String(b.primary.created_at || '')); });
  return { cards: cards, canonical: canonical, superseded: superseded, newest: newest };
}

// ── a quiet older link: is there a NEWER live link of the same bank that holds every one of its accounts? ───────────────────────────
// conn: the quiet link; others: links ({ id, created_at, status, institution_id, institution_name }); accounts: plain accounts of all.
export function newerLinkHolding(conn, others, accounts) {
  if (!conn) { return null; }
  var masksOf = function (id) { var m = {}; (accounts || []).forEach(function (a) { if (a && a.connection_id === id && a.mask) { m[String(a.mask)] = true; } }); return Object.keys(m); };
  var mine = masksOf(conn.id);
  var list = (others || []).filter(function (c) {
    if (!c || c.id === conn.id || !isLive(c) || instKey(c) !== instKey(conn)) { return false; }
    if (!c.created_at || String(c.created_at) <= String(conn.created_at || '')) { return false; }
    var theirs = masksOf(c.id);
    return mine.length > 0 && mine.every(function (m) { return theirs.indexOf(m) >= 0; });
  });
  list.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
  return list[0] || null;
}

// ── a NEW link: which company each of its accounts takes ─────────────────────────────────────────────────────────────────────────
// newAccounts: [{ plaid_account_id, mask }] from the bank. existing: accounts on OTHER live links of the same bank
// ([{ plaid_account_id, mask, wave_business_id, excluded_wave_business_id, connection_id }]); existingConns: those links.
// → { plaid account id: company } only for accounts whose last 4 matches exactly ONE company on the existing links (never a guess).
// An existing account excluded from its company does not count (it is not that company's account any more).
export function inheritedCompanies(newAccounts, existing, existingConns) {
  var connById = {}; (existingConns || []).forEach(function (c) { if (c && c.id) { connById[c.id] = c; } });
  var byMask = {};
  (existing || []).forEach(function (a) {
    if (!a || !a.mask) { return; }
    var c = connById[a.connection_id];
    if (!c || !isLive(c)) { return; }
    var co = accountCompanyOf(a, c);
    if (!co || isExcludedAccount(a, c)) { return; }
    var m = String(a.mask); byMask[m] = byMask[m] || {}; byMask[m][co] = true;
  });
  var out = {};
  (newAccounts || []).forEach(function (a) {
    if (!a || !a.mask || !a.plaid_account_id) { return; }
    var cos = Object.keys(byMask[String(a.mask)] || {});
    if (cos.length === 1) { out[a.plaid_account_id] = cos[0]; }
  });
  return out;
}

// ── plain words for the screen ────────────────────────────────────────────────────────────────────────────────────────────────────
export function daysBehind(newest, now) {
  if (!newest) { return null; }
  var t = Date.parse(day(newest) + 'T00:00:00Z'); if (isNaN(t)) { return null; }
  var n = Number(now) || Date.now();
  return Math.max(0, Math.floor((n - t) / 86400000));
}
var LOGIN_RE = /login|log in|sign-in|sign in|expir|credential|ITEM_LOGIN_REQUIRED|PENDING_EXPIRATION|PENDING_DISCONNECT|USER_PERMISSION_REVOKED|ACCESS_NOT_GRANTED/i;
// one status word for a bank sign-in: 'ok' Up to date · 'waiting' Waiting for the bank · 'reconnect' Needs reconnect · 'failed' Sync failed
// opts: { now, replacedBy (a newer link holds its accounts) }
export function linkStatus(conn, newest, opts) {
  var o = opts || {};
  var st = String((conn && conn.last_sync_status) || '');
  var err = String((conn && conn.last_sync_error) || '');
  var behind = daysBehind(newest, o.now);
  if (o.replacedBy) { return { word: 'Replaced by the newer link', tone: 'muted', key: 'replaced' }; }
  if (st === 'error') { return LOGIN_RE.test(err) ? { word: 'Needs reconnect', tone: 'red', key: 'reconnect' } : { word: 'Sync failed', tone: 'red', key: 'failed' }; }
  if (LOGIN_RE.test(err)) { return { word: 'Needs reconnect', tone: 'red', key: 'reconnect' }; }
  if (/not sent anything new|stopped sending|has not sent/i.test(err) || (behind !== null && behind > BEHIND_DAYS)) { return { word: 'Waiting for the bank', tone: 'amber', key: 'waiting' }; }
  if (st === 'preparing') { return { word: 'Waiting for the bank', tone: 'amber', key: 'waiting' }; }
  return { word: 'Up to date', tone: 'green', key: 'ok' };
}
// 5 Dec (GM: Max read "Behind 26 days" as "out of sync") — the warning on an ACCOUNT row is about the LINK (the bank not sending, a pull
// that failed or has not run for 2+ days, a new sign-in needed), never about how old the account's last line is: a quiet account (no
// activity) is not a broken one. Returns null (no tag) or { tone: 'red' | 'amber', text, title }.
// opts: { now, linkNewest (newest line this link delivered), fmtDate }
export var LINK_PULL_STALE_DAYS = 2;
export function accountLinkTag(conn, opts) {
  var o = opts || {};
  if (!conn || conn.status === 'manual' || conn.status === 'archived') { return null; }
  var f = o.fmtDate || day;
  var st = linkStatus(conn, null, { now: o.now });
  var good = conn.last_successful_plaid_sync_at || null;
  if (st.key === 'reconnect') { return { tone: 'red', text: 'Bank needs a new sign-in', title: 'The bank wants a new sign-in for this link. Press Reconnect on the bank card: the same link is repaired.' }; }
  if (st.key === 'failed') { return { tone: 'red', text: 'Last pull failed' + (good ? ' · last good pull ' + f(good) : ''), title: String(conn.last_sync_error || 'The last pull of this link failed.') }; }
  if (/not sent anything new|stopped sending|has not sent/i.test(String(conn.last_sync_error || ''))) {
    return { tone: 'amber', text: 'Bank not sending since ' + (o.linkNewest ? f(o.linkNewest) : 'a while'), title: String(conn.last_sync_error || '') };
  }
  var pulled = good || conn.last_synced || null;
  var age = pulled ? daysBehind(pulled, o.now) : null;
  if (age !== null && age > LINK_PULL_STALE_DAYS) { return { tone: 'amber', text: 'No pull since ' + f(pulled), title: 'The Hub has not pulled this bank link for ' + age + ' days. Press Sync on the bank card.' }; }
  return null;
}
// what an older link that went quiet means, in plain words
export function quietOlderLinkText(replacedBy, fmtDate) {
  var f = fmtDate || function (x) { return day(x); };
  if (replacedBy) {
    return 'This bank’s sign-in was linked again on ' + f(replacedBy.created_at) + ', so the bank stopped sending to this older link. Nothing to do: the newer link brings in these accounts.';
  }
  return 'The bank stopped sending to this link. Reconnect this bank.';
}
// one short line for a sync answer (the long explanation goes behind Details)
export function syncShortLine(data) {
  var d = data || {};
  if (d.error) { return 'Sync failed — ' + String(d.error).substring(0, 140); }
  var n = d.new_lines != null ? Number(d.new_lines) || 0 : null;
  if (n === null) { var s = Number(d.synced) || 0; return s > 0 ? s + ' line' + (s === 1 ? '' : 's') + ' checked' : 'Up to date — nothing new from the bank'; }
  return n > 0 ? n + ' new line' + (n === 1 ? '' : 's') + ' added' : 'Up to date — nothing new from the bank';
}
// Duplicate-bank-links panel: the one-line summary of a bank
export function cleanupGroupSummary(g) {
  var links = (g && g.links) || [];
  var keeper = null; links.forEach(function (l) { if (l.keeper) { keeper = l; } });
  var older = links.filter(function (l) { return !l.keeper; });
  var toMove = older.reduce(function (n, l) { return n + ((l.verdict === 'finish_move' || l.verdict === 'move_then_remove') ? (Number(l.movable) || 0) : 0); }, 0);
  return { live_created_at: keeper ? keeper.created_at || null : null, live_newest: keeper ? keeper.newest || null : null, older_links: older.length, lines_to_move: toMove,
    live_duplicates: Number(g && g.live_duplicates) || 0, needs_work: toMove > 0 || (Number(g && g.live_duplicates) || 0) > 0 };
}
