// v55.83-ABM — Max, 3 Dec: "if I want to delete duplicate bank [links] it should tell me which links do not have any matching -- and
//  if they do to remove all the links except for the ones that have transactions that are matching". Asked whether the Hub should
//  move the matched lines of the duplicate link onto the main link so the duplicate can be removed: "Yes, move them".
//
// Two links to the SAME bank accounts (same bank, same company, same account ending) are duplicates of each other. This file
//   1. counts, per link, what it holds: every line, the lines that are only copies (already marked duplicate), the lines that are
//      KEPT on this link, and of those how many carry matched work (invoices, bills, wires, transfers, splits…) or a category;
//   2. names the link to KEEP — the live link that holds the most kept lines;
//   3. cleans a duplicate link: the link is removed first (archived, exactly as "delete bank link" does — nothing is deleted, its
//      history stays), then every line kept on it is MOVED to the same account on the kept link.
// HOW a line is moved: the line keeps its own record. Only "which bank link / which account it sits on" changes. Every invoice
// match, bill payment, wire, split and category points at the line itself, so none of them is touched or re-made.
// The link is removed BEFORE its lines move, so a bank sync can never pull a moved line back to the removed link.
// The copies (lines marked duplicate) stay on the removed link. No line and no link is ever deleted.
// Counts only leave this file — never a line's text or amount (some lines are restricted, e.g. payroll).
import { audit } from './audit-server';

// every place another record points at a bank line. `voided` = rows with voided true do not count.
export var WORK_TABLES = [
  { t: 'vendor_bill_payments', c: 'bank_transaction_id', voided: true },
  { t: 'accounting_invoice_payments', c: 'bank_transaction_id', voided: true },
  { t: 'payment_matches', c: 'bank_transaction_id', voided: true },
  { t: 'wire_packages', c: 'bank_transaction_id' },
  { t: 'wire_packages', c: 'funding_txn_id' },
  { t: 'bank_transaction_splits', c: 'bank_transaction_id' },
  { t: 'unapplied_deposits', c: 'bank_transaction_id' },
  { t: 'customer_credits', c: 'source_transaction_id' },
  { t: 'party_funding_transfers', c: 'bank_transaction_id' },
  { t: 'party_money_entries', c: 'bank_transaction_id' },
  { t: 'party_money_entries', c: 'source_bank_transaction_id' },
  { t: 'rtm_bank_reconciliations', c: 'bank_transaction_id' },
  { t: 'cash_entries', c: 'bank_transaction_id' },
  { t: 'cash_entries', c: 'deposit_bank_transaction_id' },
  { t: 'order_deposit_links', c: 'bank_transaction_id' },
  { t: 'vendor_credit_applications', c: 'bank_transaction_id' },
  { t: 'company_bill_links', c: 'source_bank_transaction_id' }
];
export var TXN_COLS = 'id, connection_id, account_id, wave_business_id, review_status, classification, company_category, wave_account_id, category_verified, matched_at, matched_invoice_id, transfer_group_id, linked_id';
var CHUNK = 150;

export function isLiveLink(c) { return !!c && c.status !== 'archived' && c.status !== 'manual'; }
export function isPlaidLink(c) { return !!c && c.status !== 'manual'; }
function instOf(c) { return String((c && (c.institution_id || c.institution_name)) || '?').toLowerCase(); }
function companyOf(a, c) { return (a && a.wave_business_id) || (c && c.wave_business_id) || ''; }
export function isCopy(t) { return String((t && t.review_status) || '') === 'duplicate'; }
// the line itself says it is matched (an invoice, a transfer pair, a linked record)
export function rowIsMatched(t) { return !!(t && (t.matched_at || t.matched_invoice_id || t.transfer_group_id || t.linked_id)); }
// a person (or a rule) put a category on it or reviewed it
export function rowHasCategory(t) {
  return !!(t && (t.classification || t.company_category || t.wave_account_id || t.category_verified === true || t.review_status === 'reviewed' || t.review_status === 'approved'));
}

// the whole picture, from plain rows. workIds = { bank line id: true } for lines another record points at.
export function buildPicture(conns, accounts, txns, workIds) {
  var work = workIds || {};
  var links = (conns || []).filter(isPlaidLink);
  var byId = {}; links.forEach(function (c) { byId[c.id] = c; });
  var acctsOf = {}; var acctById = {};
  (accounts || []).forEach(function (a) { if (!byId[a.connection_id]) { return; } (acctsOf[a.connection_id] = acctsOf[a.connection_id] || []).push(a); acctById[a.connection_id + '|' + a.plaid_account_id] = a; });
  var stat = {};
  links.forEach(function (c) { stat[c.id] = { lines: 0, copies: 0, kept: 0, matched: 0, categorised: 0, plain: 0, copies_with_work: 0, keptRows: [] }; });
  (txns || []).forEach(function (t) {
    var s = stat[t.connection_id]; if (!s) { return; }
    s.lines++;
    var m = work[t.id] === true || rowIsMatched(t);
    if (isCopy(t)) { s.copies++; if (m) { s.copies_with_work++; } return; }
    s.kept++; s.keptRows.push(t);
    if (m) { s.matched++; } else if (rowHasCategory(t)) { s.categorised++; } else { s.plain++; }
  });
  // links to the same bank for the same company that share at least one account ending
  var groupsBy = {};
  links.forEach(function (c) { var k = instOf(c) + '|' + (c.wave_business_id || ''); (groupsBy[k] = groupsBy[k] || []).push(c); });
  var groups = [];
  Object.keys(groupsBy).sort().forEach(function (k) {
    var all = groupsBy[k];
    var maskCount = {};
    all.forEach(function (c) { var seen = {}; (acctsOf[c.id] || []).forEach(function (a) { var m = String(a.mask || ''); if (m && !seen[m]) { seen[m] = true; maskCount[m] = (maskCount[m] || 0) + 1; } }); });
    var members = all.filter(function (c) { return (acctsOf[c.id] || []).some(function (a) { return maskCount[String(a.mask || '')] > 1; }); });
    if (members.length < 2) { return; }
    var live = members.filter(isLiveLink);
    var keeper = live.slice().sort(function (a, b) {
      return (stat[b.id].kept - stat[a.id].kept) || (stat[b.id].lines - stat[a.id].lines) || String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id));
    })[0] || null;
    // the kept link's account for each company + account ending (only when exactly one — never a guess)
    var keepAcct = {};
    if (keeper) {
      (acctsOf[keeper.id] || []).forEach(function (a) { var m = String(a.mask || ''); if (!m) { return; } var kk = companyOf(a, keeper) + '|' + m; keepAcct[kk] = keepAcct[kk] === undefined ? a.plaid_account_id : null; });
    }
    var out = members.slice().sort(function (a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)); }).map(function (c) {
      var s = stat[c.id]; var isKeeper = !!keeper && keeper.id === c.id; var moves = []; var stuck = 0;
      if (keeper && !isKeeper) {
        s.keptRows.forEach(function (t) {
          var a = acctById[c.id + '|' + t.account_id];
          var to = a && a.mask ? keepAcct[companyOf(a, c) + '|' + String(a.mask)] : null;
          if (to) { moves.push({ id: t.id, from_account: t.account_id, to_account: to }); } else { stuck++; }
        });
      }
      var liveL = isLiveLink(c);
      var verdict = isKeeper ? 'keep' : !liveL ? 'removed' : !keeper ? 'no_keeper' : s.kept === 0 ? 'remove' : 'move_then_remove';
      return { id: c.id, institution_name: c.institution_name || 'Bank', company: c.wave_business_id || null, status: c.status || null, live: liveL, keeper: isKeeper,
        created_at: c.created_at || null, last_synced: c.last_synced || null, last_sync_status: c.last_sync_status || null,
        masks: (acctsOf[c.id] || []).map(function (a) { return String(a.mask || ''); }).filter(Boolean).sort(),
        lines: s.lines, copies: s.copies, kept: s.kept, matched: s.matched, categorised: s.categorised, plain: s.plain, copies_with_work: s.copies_with_work,
        movable: moves.length, stuck: stuck, verdict: verdict, moves: moves };
    });
    groups.push({ key: k, institution_name: (keeper || members[0]).institution_name || 'Bank', company: (keeper || members[0]).wave_business_id || null,
      keeper_id: keeper ? keeper.id : null, live_duplicates: out.filter(function (l) { return l.live && !l.keeper; }).length, links: out });
  });
  return { groups: groups, live_duplicates: groups.reduce(function (n, g) { return n + g.live_duplicates; }, 0) };
}

// what the person confirms: if anything about the link changed in between, the token no longer matches and nothing is written
export function confirmToken(group, link) {
  return JSON.stringify([link.id, group.keeper_id, link.status, link.lines, link.copies, link.kept, link.matched, link.movable, link.stuck]);
}
// the picture without the per-line move list (that list never leaves the server)
export function publicPicture(pic) {
  return { live_duplicates: pic.live_duplicates, limited: pic.limited === true, groups: pic.groups.map(function (g) {
    return { key: g.key, institution_name: g.institution_name, company: g.company, keeper_id: g.keeper_id, live_duplicates: g.live_duplicates,
      links: g.links.map(function (l) { var o = {}; Object.keys(l).forEach(function (k) { if (k !== 'moves') { o[k] = l[k]; } }); o.confirmation = confirmToken(g, l); return o; }) };
  }) };
}

async function allRows(q, pageSize) {
  var out = []; var from = 0; var n = pageSize || 1000;
  for (var guard = 0; guard < 200; guard++) {
    var r = await q().range(from, from + n - 1);
    if (r.error) { throw new Error(r.error.message || 'read failed'); }
    var rows = r.data || []; out = out.concat(rows);
    if (rows.length < n) { break; }
    from += n;
  }
  return out;
}
function missingTable(e) { return !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === '42703' || /does not exist|schema cache/i.test(String(e.message || ''))); }

// which of these bank lines does another record point at? A table this installation does not have is skipped; any other read
// error makes the picture "limited" (the screen says so and the clean-up is refused — never decide on half a count).
export async function loadWorkIds(db, ids) {
  var work = {}; var limited = false;
  var chunks = []; for (var i = 0; i < ids.length; i += CHUNK) { chunks.push(ids.slice(i, i + CHUNK)); }
  for (var w = 0; w < WORK_TABLES.length; w++) {
    var W = WORK_TABLES[w];
    var res = await Promise.all(chunks.map(function (part) { return db.from(W.t).select(W.voided ? W.c + ', voided' : W.c).in(W.c, part); }));
    for (var k = 0; k < res.length; k++) {
      var r = res[k];
      if (r && r.error) { if (!missingTable(r.error)) { limited = true; } continue; }
      ((r && r.data) || []).forEach(function (row) { if (W.voided && row.voided === true) { return; } if (row[W.c]) { work[row[W.c]] = true; } });
    }
  }
  return { work: work, limited: limited };
}

export async function loadPicture(db, company) {
  var query = db.from('bank_connections').select('id, institution_id, institution_name, status, wave_business_id, created_at, last_synced, last_sync_status');
  if (company) { query = query.eq('wave_business_id', company); }
  var cr = await query;
  if (cr.error) { throw new Error(cr.error.message); }
  var conns = (cr.data || []).filter(isPlaidLink);
  // only banks with more than one link for the same company can hold duplicates
  var count = {}; conns.forEach(function (c) { var k = instOf(c) + '|' + (c.wave_business_id || ''); count[k] = (count[k] || 0) + 1; });
  var cand = conns.filter(function (c) { return count[instOf(c) + '|' + (c.wave_business_id || '')] > 1; });
  if (!cand.length) { return { groups: [], live_duplicates: 0, limited: false }; }
  var ids = cand.map(function (c) { return c.id; });
  var ar = await db.from('plaid_accounts').select('connection_id, plaid_account_id, mask, name, wave_business_id').in('connection_id', ids);
  if (ar.error) { throw new Error(ar.error.message); }
  var txns = await allRows(function () { return db.from('bank_transactions').select(TXN_COLS).in('connection_id', ids).order('id', { ascending: true }); }, 1000);
  if (company) {
    var shared = new Set((ar.data || []).concat(txns)
      .filter(function (row) { return row.wave_business_id && row.wave_business_id !== company; })
      .map(function (row) { return row.connection_id; }));
    cand = cand.filter(function (c) { return !shared.has(c.id); });
    txns = txns.filter(function (row) { return !shared.has(row.connection_id); });
  }
  var wk = await loadWorkIds(db, txns.map(function (t) { return t.id; }));
  var pic = buildPicture(cand, ar.data || [], txns, wk.work);
  pic.limited = wk.limited;
  return pic;
}

// remove one duplicate link: archive it, then move every line kept on it to the same account on the kept link.
export async function cleanDuplicateLink(db, linkId, actor, confirmation, company) {
  var pic = await loadPicture(db, company);
  var group = null; var link = null;
  pic.groups.forEach(function (g) { g.links.forEach(function (l) { if (l.id === linkId) { group = g; link = l; } }); });
  if (!link) { return { ok: false, status: 404, error: 'That bank link is not a duplicate of another link (or it no longer exists).' }; }
  if (pic.limited) { return { ok: false, status: 409, error: 'The Hub could not read everything that points at these bank lines, so it will not decide. Nothing was changed — try again in a moment.' }; }
  if (link.keeper) { return { ok: false, status: 409, error: 'This is the link the Hub keeps — it holds the most lines. Remove the other one.' }; }
  if (!link.live) { return { ok: false, status: 409, error: 'This bank link is already removed. Its history is kept.' }; }
  if (!group.keeper_id) { return { ok: false, status: 409, error: 'There is no live link to keep for this bank. Nothing was changed.' }; }
  var token = confirmToken(group, link);
  if (confirmation !== token) { return { ok: false, status: 409, needs_confirmation: true, confirmation: token, link: publicPicture({ groups: [{ key: group.key, institution_name: group.institution_name, company: group.company, keeper_id: group.keeper_id, live_duplicates: group.live_duplicates, links: [link] }], live_duplicates: 0 }).groups[0].links[0] }; }

  // 1. remove the link first (archived — its lines and history stay); a sync can no longer run on it
  var up = db.from('bank_connections').update({ status: 'archived' }).eq('id', link.id);
  if (company) { up = up.eq('wave_business_id', company); }
  up = link.status == null ? up.is('status', null) : up.eq('status', link.status);
  var ur = await up.select('id');
  if (ur.error) { return { ok: false, status: 400, error: ur.error.message }; }
  if (!ur.data || !ur.data.length) { return { ok: false, status: 409, error: 'The bank link changed at the same moment — nothing was written. Look again.' }; }
  await audit(db, actor, 'bank_link_deleted', 'bank_connection', link.id, { companies: [link.company], had_accounting_activity: link.matched + link.categorised > 0, duplicate_of: group.keeper_id, cleanup: true });

  // 2. move the kept lines, account by account
  var byAcct = {}; link.moves.forEach(function (m) { var k = m.from_account + '>' + m.to_account; (byAcct[k] = byAcct[k] || []).push(m); });
  var moved = []; var failed = null;
  var keys = Object.keys(byAcct);
  for (var i = 0; i < keys.length && !failed; i++) {
    var list = byAcct[keys[i]];
    for (var j = 0; j < list.length && !failed; j += 100) {
      var part = list.slice(j, j + 100);
      var mr = await db.from('bank_transactions').update({ connection_id: group.keeper_id, account_id: part[0].to_account })
        .in('id', part.map(function (m) { return m.id; })).eq('connection_id', link.id).eq('account_id', part[0].from_account).select('id');
      if (mr.error) { failed = mr.error.message || 'move failed'; break; }
      var got = {}; (mr.data || []).forEach(function (r) { got[r.id] = true; });
      part.forEach(function (m) { if (got[m.id]) { moved.push(m); } });
    }
  }
  // the full list of what moved (line, old account, new account) is kept so the move can be put back exactly
  await audit(db, actor, 'bank_link_lines_moved', 'bank_connection', link.id, { from_connection: link.id, to_connection: group.keeper_id, asked: link.moves.length, moved: moved.length,
    stayed_on_removed_link: link.stuck, matched: link.matched, categorised: link.categorised, error: failed, lines: moved });
  if (failed) {
    return { ok: false, status: 500, removed: true, moved: moved.length, asked: link.moves.length,
      error: 'The link is removed and ' + moved.length + ' of ' + link.moves.length + ' lines were moved, then the database refused one: ' + failed + '. The lines that did not move are still in the books under the removed link.' };
  }
  return { ok: true, removed: true, moved: moved.length, asked: link.moves.length, stayed: link.stuck, matched: link.matched, categorised: link.categorised, kept_link: group.keeper_id };
}
