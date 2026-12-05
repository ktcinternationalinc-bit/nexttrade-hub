export function settlementWarning(result) {
  if (!result) { return 'Bank transactions loaded, but pending reconciliation did not finish. Retry bank sync.'; }
  if (result.needs_sql) { return 'Pending reconciliation needs a database update. Ask the super admin to check Bank sync details.'; }
  if (result.errors) { return 'Bank transactions loaded, but pending reconciliation encountered an error. Retry bank sync.'; }
  if (result.incomplete) { return 'Bank transactions loaded; pending reconciliation has more records to check. Run bank sync again.'; }
  if (result.needs_person) { return 'Some pending records need review. Ask the super admin to open Review pending records in All Transactions.'; }
  return null;
}

// v55.83-ABL (Max, 3 Dec: "why isn't the sync new transactions working anymore") — a sync can succeed and bring nothing new because
// the BANK has not given the bank-link provider anything since its last delivery. This turns the provider's own status into plain
// facts for the screen: when the bank last delivered, how long ago, and whether the bank wants a new sign-in. Pure; var + concat.
export var BANK_QUIET_HOURS = 36; // banks deliver about once a day; a day and a half without one is worth saying
var LOGIN_CODES = { ITEM_LOGIN_REQUIRED: 1, PENDING_EXPIRATION: 1, PENDING_DISCONNECT: 1, ACCESS_NOT_GRANTED: 1, NO_ACCOUNTS: 1, ITEM_LOCKED: 1, USER_PERMISSION_REVOKED: 1 };
function easternText(iso) {
  try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET'; }
  catch (e) { return String(iso || ''); }
}
export function bankFreshness(info, now) {
  var o = info || {};
  var out = { last_update: o.last_update || null, last_update_text: null, last_failed: o.last_failed || null, hours_since: null, quiet: false, needs_login: false, item_error: o.item_error || null, consent_expires: o.consent_expires || null, note: null };
  var t = out.last_update ? new Date(out.last_update).getTime() : NaN;
  var n = now ? new Date(now).getTime() : Date.now();
  if (!isNaN(t)) { out.last_update_text = easternText(out.last_update); out.hours_since = Math.max(0, Math.round((n - t) / 360000) / 10); out.quiet = out.hours_since > BANK_QUIET_HOURS; }
  out.needs_login = !!(out.item_error && LOGIN_CODES[out.item_error]);
  if (out.needs_login) { out.note = 'The bank wants a new sign-in for this link (' + out.item_error + '). Re-connect this bank; your transactions and matches are kept.'; }
  else if (out.item_error) { out.note = 'The bank link reports a problem (' + out.item_error + (o.item_error_message ? ': ' + String(o.item_error_message).substring(0, 160) : '') + ').'; }
  else if (out.quiet) { out.note = 'The bank has not sent anything new since ' + out.last_update_text + ' (' + Math.round(out.hours_since) + ' hours). The Hub has everything the bank sent. If this goes on, re-connect this bank.'; }
  return out;
}

// v55.83-ACT (review, 4 Dec) — WHY a link went quiet, when the cause is known. Plaid's own documentation: for Chase (also PNC, Navy
// Federal, Schwab) "existing Items may be invalidated if an end user adds a second Item" — for Chase when the second link does not
// share exactly the same accounts. Seen live: the KTC Chase link stopped on 1 Dec, the RTM Chase link (same sign-in, one more
// account) was made on 2 Dec and has been updating since. `newer` = live links of the same bank made after this link last got
// anything ({ created_at }). Pure; returns the freshness with a plainer note, or the freshness unchanged.
// 5 Dec (Max: "one link per bank") — the note says what happened and what to do, in plain words, and never asks for "the super admin":
//   - a newer live link holds the same accounts (holds_same_accounts not false) → nothing to do, the newer link brings them in
//     (`replaced: true`; the words "has not sent anything new" are left out on purpose, so the wire screen does not warn about a link
//     the newer one has taken over);
//   - newer links exist but none holds these accounts → "Reconnect this bank".
export function explainQuiet(fresh, newer) {
  if (!fresh || !fresh.quiet || fresh.needs_login || fresh.item_error) { return fresh; }
  var list = (newer || []).filter(function (c) { return c && c.created_at && fresh.last_update && String(c.created_at) > String(fresh.last_update); });
  if (!list.length) { return fresh; }
  list.sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
  var holding = list.filter(function (c) { return c.holds_same_accounts !== false; });
  var first = holding.length ? holding[0] : list[0];
  var made = easternText(first.created_at);
  var out = Object.assign({}, fresh, { newer_link_at: first.created_at, likely_cause: 'second_link_same_login', replaced: holding.length > 0 });
  out.note = holding.length
    ? 'This bank’s sign-in was linked again on ' + made + ', so the bank stopped sending to this older link (last delivery ' + fresh.last_update_text + '). Nothing to do: the newer link brings in these accounts.'
    : 'This bank’s sign-in was linked again on ' + made + ', so the bank has not sent anything new to this link since ' + fresh.last_update_text + ', and the newer link does not carry these accounts. Reconnect this bank.';
  return out;
}
// the newer links annotated with whether each holds every account (last 4) of `connId` — accounts: [{ connection_id, mask }]
export function markNewerHolders(connId, newer, accounts) {
  var masksOf = function (id) { var m = {}; (accounts || []).forEach(function (a) { if (a && a.connection_id === id && a.mask) { m[String(a.mask)] = true; } }); return Object.keys(m); };
  var mine = masksOf(connId);
  return (newer || []).map(function (c) {
    var theirs = masksOf(c.id);
    return Object.assign({}, c, { holds_same_accounts: mine.length > 0 && mine.every(function (m) { return theirs.indexOf(m) >= 0; }) });
  });
}

// Only inspect connections represented by rows the caller is already allowed to see.
export async function visibleSyncWarning(db, transactions) {
  var ids = Array.from(new Set((transactions || []).map(function (t) { return t.account_id; }).filter(Boolean)));
  if (!ids.length) { return null; }
  try {
    var accounts = await db.from('plaid_accounts').select('connection_id').in('plaid_account_id', ids);
    if (accounts.error) { throw new Error('accounts'); }
    var connections = Array.from(new Set((accounts.data || []).map(function (a) { return a.connection_id; }).filter(Boolean)));
    if (!connections.length) { return null; }
    var states = await db.from('bank_connections').select('last_sync_status').in('id', connections);
    if (states.error) { throw new Error('connections'); }
    if ((states.data || []).some(function (s) { return s.last_sync_status === 'partial' || s.last_sync_status === 'error'; })) {
      return 'Bank sync needs attention for an account in this list. Check Bank sync details; some transactions may not be up to date.';
    }
    return null;
  } catch (e) { return 'Unable to verify bank sync status. Check Bank sync details.'; }
}
