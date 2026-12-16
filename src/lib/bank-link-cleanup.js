// v55.83-ABM — Max, 3 Dec: "if I want to delete duplicate bank [links] it should tell me which links do not have any matching -- and
//  if they do to remove all the links except for the ones that have transactions that are matching". Asked whether the Hub should
//  move the matched lines of the duplicate link onto the main link so the duplicate can be removed: "Yes, move them".
//
// Two links to the SAME bank accounts (same bank, same company, same account ending) are duplicates of each other. This file
//   1. counts, per link, what it holds: every line, the lines that are only copies (already marked duplicate), the lines that are
//      KEPT on this link, and of those how many carry matched work (invoices, bills, wires, transfers, splits…) or a category;
//   2. names the link to KEEP — a live link that is actually UPDATING first, then the one that holds the most kept lines;
//   3. cleans a duplicate link: the link is removed first (archived, exactly as "delete bank link" does — nothing is deleted, its
//      history stays), then every line kept on it is MOVED to the same account on the kept link.
// HOW a line is moved: the line keeps its own record. Only "which bank link / which account it sits on" changes. Every invoice
// match, bill payment, wire, split and category points at the line itself, so none of them is touched or re-made.
// The link is removed BEFORE its lines move, so a bank sync can never pull a moved line back to the removed link (and the sync
// itself re-checks the link and never moves a line that already sits on another link — plaid/transactions route).
// The copies (lines marked duplicate) stay on the removed link. No line and no link is ever deleted.
// Counts only leave this file — never a line's text or amount (some lines are restricted, e.g. payroll).
//
// Safety rev (Max 4 Dec: "data integrity is vital here ... preserving data and logic behind data"; review a04ea90f):
//   - the kept link is one that is UPDATING (last pull OK and recent) whenever there is one — the Hub never removes the only working
//     link; when the kept link is not updating the picture says so (keeper_syncing false);
//   - a removed link that still holds kept lines is NOT "done": it gets "finish moving" (retry after a half-done move, and the older
//     links removed before this tool existed). Until then the Bank screen shows those lines tagged "old link" (lib/bank-old-link-lines);
//   - a line whose twin (same company, account ending, date, amount, direction) is already on the kept link is a COPY: it never moves
//     (that would count the money twice) — it is counted and shown for review;
//   - a live link is not removed while it holds kept lines that have nowhere to go (an account the kept link does not have):
//     they would be left on a removed link for good;
//   - in a company view, a link that also holds another company's accounts or lines is shown, never removed from there.
// 5 Dec (Max: "one link per bank"): "updating" now means the link the bank sends the NEWEST lines to (its newest line or last good
// posted date; a failed pull does not count), and links are grouped by bank + account last 4 + the ACCOUNT's company — see buildPicture.
import { audit } from './audit-server';
import { compareLive, freshKey, linkNewestDate, isExcludedAccount } from './bank-one-link';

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
export var TXN_COLS = 'id, connection_id, account_id, wave_business_id, review_status, classification, company_category, wave_account_id, category_verified, matched_at, matched_invoice_id, transfer_group_id, linked_id, date, posted_date, amount_abs, direction';
// a link counts as UPDATING when its last pull worked and was no longer ago than this
export var SYNC_FRESH_DAYS = 3;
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
// is this link really updating? (last pull OK and recent). A removed link never is.
export function linkSyncing(c, now) {
  if (!isLiveLink(c) || String(c.last_sync_status || '') !== 'ok') { return false; }
  var t = Date.parse(c.last_synced || '');
  if (isNaN(t)) { return false; }
  return (Number(now) || Date.now()) - t <= SYNC_FRESH_DAYS * 86400000;
}
// the same money on the same real account: company, account ending, day, cents, direction. Unknown day / amount → no twin (never guessed).
function twinKey(t, a, c) {
  var day = String((t && (t.posted_date || t.date)) || '').substring(0, 10);
  var mask = String((a && a.mask) || '');
  if (!day || !mask || t.amount_abs === null || t.amount_abs === undefined || t.amount_abs === '' || isNaN(Number(t.amount_abs)) || !t.direction) { return null; }
  return companyOf(a, c) + '|' + mask + '|' + day + '|' + Math.round(Number(t.amount_abs) * 100) + '|' + t.direction;
}

// the whole picture, from plain rows. workIds = { bank line id: true } for lines another record points at.
// opts: { now (ms, for "is it updating"), shared: { link id: true } — links that also hold another company's accounts or lines,
//         company: only this company's banks }
// 5 Dec (Max: "one link per bank") — links are grouped by bank + the company of each ACCOUNT (not the company of the connection), so
// one sign-in holding two companies' accounts takes part in each company's group with that company's accounts and lines only; such a
// link is "shared" and never removed from one company's group (that would stop the other company's feed too). The kept link is the
// one that actually RECEIVES lines (lib/bank-one-link compareLive: newest line or last good posted date, failed pulls do not count),
// never the one with the latest "last synced" stamp — a sync that brings nothing still stamps that.
export function buildPicture(conns, accounts, txns, workIds, opts) {
  var work = workIds || {}; var o = opts || {}; var now = Number(o.now) || Date.now(); var sharedIn = o.shared || {}; var only = o.company || null;
  var links = (conns || []).filter(isPlaidLink);
  var byId = {}; links.forEach(function (c) { byId[c.id] = c; });
  var acctById = {}; var acctsOfLC = {}; var companiesOf = {};
  (accounts || []).forEach(function (a) {
    var c = byId[a.connection_id]; if (!c) { return; }
    acctById[a.connection_id + '|' + a.plaid_account_id] = a;
    if (isExcludedAccount(a, c)) { return; }   // an account taken out of its company is not that company's account any more
    var co = companyOf(a, c);
    (acctsOfLC[a.connection_id + '|' + co] = acctsOfLC[a.connection_id + '|' + co] || []).push(a);
    (companiesOf[a.connection_id] = companiesOf[a.connection_id] || {})[co] = true;
  });
  var lineCo = function (t) { var c = byId[t.connection_id]; return (t && t.wave_business_id) || companyOf(acctById[t.connection_id + '|' + t.account_id], c); };
  var linesOf = {}; var otherCoLines = {};
  (txns || []).forEach(function (t) { if (!byId[t.connection_id]) { return; } var k = t.connection_id + '|' + lineCo(t); (linesOf[k] = linesOf[k] || []).push(t); });
  // bank + company → its links (a link with no account details joins its own company)
  var groupsBy = {};
  links.forEach(function (c) {
    var cos = Object.keys(companiesOf[c.id] || {});
    if (!cos.length) { cos = [c.wave_business_id || '']; }
    cos.forEach(function (co) { var k = instOf(c) + '|' + co; (groupsBy[k] = groupsBy[k] || []).push(c); });
  });
  Object.keys(linesOf).forEach(function (k) { var id = k.split('|')[0]; var co = k.substring(id.length + 1); var cos = companiesOf[id] || {}; if (Object.keys(cos).length && !cos[co]) { otherCoLines[id] = true; } });
  var groups = [];
  Object.keys(groupsBy).sort().forEach(function (k) {
    var all = groupsBy[k];
    var co = k.substring(k.indexOf('|') + 1);
    if (only && co !== only) { return; }
    var accOf = function (c) { return acctsOfLC[c.id + '|' + co] || []; };
    var maskCount = {};
    all.forEach(function (c) { var seen = {}; accOf(c).forEach(function (a) { var m = String(a.mask || ''); if (m && !seen[m]) { seen[m] = true; maskCount[m] = (maskCount[m] || 0) + 1; } }); });
    var members = all.filter(function (c) { return accOf(c).some(function (a) { return maskCount[String(a.mask || '')] > 1; }); });
    if (members.length < 2) { return; }
    // what each link holds for THIS company
    var stat = {}; var newest = {};
    members.forEach(function (c) {
      var s = { lines: 0, copies: 0, kept: 0, matched: 0, categorised: 0, plain: 0, copies_with_work: 0, keptRows: [] };
      var rows = linesOf[c.id + '|' + co] || [];
      rows.forEach(function (t) {
        s.lines++;
        var m = work[t.id] === true || rowIsMatched(t);
        if (isCopy(t)) { s.copies++; if (m) { s.copies_with_work++; } return; }
        s.kept++; s.keptRows.push({ t: t, m: m });
        if (m) { s.matched++; } else if (rowHasCategory(t)) { s.categorised++; } else { s.plain++; }
      });
      stat[c.id] = s;
      newest[c.id] = linkNewestDate(c, rows);   // copies count: they prove the bank sent the line to this link
    });
    var live = members.filter(isLiveLink);
    var pull = {}; members.forEach(function (c) { pull[c.id] = linkSyncing(c, now); });
    // the live link that RECEIVES lines first (never remove the only working link), then a working pull, the most kept lines, the most lines, the oldest
    var keeper = live.map(function (c) { return { conn: c, newest: newest[c.id], syncing: pull[c.id], kept: stat[c.id].kept, lines: stat[c.id].lines }; }).sort(compareLive)[0];
    keeper = keeper ? keeper.conn : null;
    var groupNewest = ''; live.forEach(function (c) { var f = freshKey(c, newest[c.id]); if (f > groupNewest) { groupNewest = f; } });
    // "updating" = its pull works AND it has the newest lines of this bank (a link the bank stopped feeding is not updating, even when
    // its empty pulls still say ok)
    var sync = {}; members.forEach(function (c) { sync[c.id] = pull[c.id] === true && freshKey(c, newest[c.id]) === groupNewest; });
    var shared = {}; members.forEach(function (c) { if (sharedIn[c.id] === true || Object.keys(companiesOf[c.id] || {}).length > 1 || otherCoLines[c.id]) { shared[c.id] = true; } });
    // the kept link's account for each company + account ending (only when exactly one — never a guess)
    var keepAcct = {}; var keepTwins = {};
    if (keeper) {
      accOf(keeper).forEach(function (a) { var m = String(a.mask || ''); if (!m) { return; } var kk = companyOf(a, keeper) + '|' + m; keepAcct[kk] = keepAcct[kk] === undefined ? a.plaid_account_id : null; });
      stat[keeper.id].keptRows.forEach(function (x) { var tk = twinKey(x.t, acctById[keeper.id + '|' + x.t.account_id], keeper); if (tk) { keepTwins[tk] = (keepTwins[tk] || 0) + 1; } });
    }
    var out = members.slice().sort(function (a, b) { return String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.id).localeCompare(String(b.id)); }).map(function (c) {
      var s = stat[c.id]; var isKeeper = !!keeper && keeper.id === c.id; var moves = [];
      var stuck = 0; var stuckMatched = 0; var twins = 0; var twinsMatched = 0; var movMatched = 0; var movCategorised = 0;
      if (keeper && !isKeeper) {
        var left = Object.assign({}, keepTwins);
        s.keptRows.forEach(function (x) {
          var t = x.t; var a = acctById[c.id + '|' + t.account_id];
          var tk = twinKey(t, a, c);
          if (tk && left[tk] > 0) { left[tk]--; twins++; if (x.m) { twinsMatched++; } return; }   // already on the kept link: a copy, never moved
          var to = a && a.mask ? keepAcct[companyOf(a, c) + '|' + String(a.mask)] : null;
          if (to) { moves.push({ id: t.id, from_account: t.account_id, to_account: to }); if (x.m) { movMatched++; } else if (rowHasCategory(t)) { movCategorised++; } }
          else { stuck++; if (x.m) { stuckMatched++; } }
        });
      }
      var liveL = isLiveLink(c); var isShared = shared[c.id] === true;
      var verdict = isKeeper ? 'keep'
        : isShared ? 'shared'
        : !keeper ? (liveL ? 'no_keeper' : (s.kept > 0 ? 'removed_no_keeper' : 'removed'))
        : !liveL ? (moves.length > 0 ? 'finish_move' : 'removed')
        : stuck > 0 ? 'blocked_stuck'
        : s.kept === 0 ? 'remove' : 'move_then_remove';
      return { id: c.id, institution_name: c.institution_name || 'Bank', company: co || null, link_company: c.wave_business_id || null, status: c.status || null, live: liveL, keeper: isKeeper,
        syncing: sync[c.id] === true, shared: isShared, newest: newest[c.id] || null,
        created_at: c.created_at || null, last_synced: c.last_synced || null, last_sync_status: c.last_sync_status || null,
        masks: accOf(c).map(function (a) { return String(a.mask || ''); }).filter(Boolean).sort(),
        lines: s.lines, copies: s.copies, kept: s.kept, matched: s.matched, categorised: s.categorised, plain: s.plain, copies_with_work: s.copies_with_work,
        movable: moves.length, movable_matched: movMatched, movable_categorised: movCategorised, stuck: stuck, stuck_matched: stuckMatched,
        twins: twins, twins_matched: twinsMatched, verdict: verdict, moves: moves };
    });
    groups.push({ key: k, institution_name: (keeper || members[0]).institution_name || 'Bank', company: co || null,
      keeper_id: keeper ? keeper.id : null, keeper_syncing: keeper ? sync[keeper.id] === true : false, keeper_newest: keeper ? newest[keeper.id] || null : null,
      keeper_last_synced: keeper ? keeper.last_synced || null : null, keeper_last_sync_status: keeper ? keeper.last_sync_status || null : null,
      live_duplicates: out.filter(function (l) { return l.live && !l.keeper; }).length,
      pending_moves: out.filter(function (l) { return l.verdict === 'finish_move'; }).reduce(function (n, l) { return n + l.movable; }, 0),
      hidden_lines: out.filter(function (l) { return !l.live; }).reduce(function (n, l) { return n + l.kept; }, 0),
      links: out });
  });
  return { groups: groups, live_duplicates: groups.reduce(function (n, g) { return n + g.live_duplicates; }, 0),
    pending_moves: groups.reduce(function (n, g) { return n + g.pending_moves; }, 0) };
}

// what the person confirms: if anything about the link changed in between, the token no longer matches and nothing is written
export function confirmToken(group, link) {
  return JSON.stringify([link.id, group.keeper_id, group.keeper_syncing, link.status, link.verdict, link.lines, link.copies, link.kept, link.matched, link.movable, link.stuck, link.twins]);
}
// the picture without the per-line move list (that list never leaves the server)
export function publicPicture(pic) {
  return { live_duplicates: pic.live_duplicates, pending_moves: pic.pending_moves || 0, limited: pic.limited === true, groups: pic.groups.map(function (g) {
    var o = {}; Object.keys(g).forEach(function (k) { if (k !== 'links') { o[k] = g[k]; } });
    o.links = g.links.map(function (l) { var x = {}; Object.keys(l).forEach(function (k) { if (k !== 'moves') { x[k] = l[k]; } }); x.confirmation = confirmToken(g, l); return x; });
    return o;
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

/// opts: { now } (tests); company: the company the screen shows (null = every company)
// 5 Dec — a company's banks are found through its ACCOUNTS too: one sign-in linked under RTM can hold KTC's accounts, and that link
// belongs in KTC's picture (with KTC's accounts and lines only).
var CONN_COLS = 'id, institution_id, institution_name, status, wave_business_id, created_at, last_synced, last_sync_status';
async function readConns(q) {
  var r = await q(CONN_COLS + ', last_successful_posted_date');
  if (r.error && (r.error.code === '42703' || /last_successful_posted_date/.test(String(r.error.message || '')))) { r = await q(CONN_COLS); }
  if (r.error) { throw new Error(r.error.message); }
  return r.data || [];
}
export async function loadPicture(db, company, opts) {
  var conns = await readConns(function (cols) { var q = db.from('bank_connections').select(cols); return company ? q.eq('wave_business_id', company) : q; });
  if (company) {
    var pa = await db.from('plaid_accounts').select('connection_id').eq('wave_business_id', company);
    if (pa.error) { throw new Error(pa.error.message); }
    var have = {}; conns.forEach(function (c) { have[c.id] = true; });
    var extra = {}; (pa.data || []).forEach(function (a) { if (a.connection_id && !have[a.connection_id]) { extra[a.connection_id] = true; } });
    if (Object.keys(extra).length) { conns = conns.concat(await readConns(function (cols) { return db.from('bank_connections').select(cols).in('id', Object.keys(extra)); })); }
  }
  conns = conns.filter(function (c) { return isPlaidLink(c) && !/^bc_/.test(c.wave_business_id); });
  // only banks with more than one link can hold duplicates (the company of each account is sorted out in buildPicture)
  var count = {}; conns.forEach(function (c) { var k = instOf(c); count[k] = (count[k] || 0) + 1; });
  var cand = conns.filter(function (c) { return count[instOf(c)] > 1; });
  if (!cand.length) { return { groups: [], live_duplicates: 0, pending_moves: 0, limited: false }; }
  var ids = cand.map(function (c) { return c.id; });
  var ar = await db.from('plaid_accounts').select('connection_id, plaid_account_id, mask, name, wave_business_id, excluded_wave_business_id').in('connection_id', ids);
  if (ar.error && ar.error.code === '42703') { ar = await db.from('plaid_accounts').select('connection_id, plaid_account_id, mask, name, wave_business_id').in('connection_id', ids); }
  if (ar.error) { throw new Error(ar.error.message); }
  var accts = ar.data || [];
  var txns = await allRows(function () { return db.from('bank_transactions').select(TXN_COLS).in('connection_id', ids).order('id', { ascending: true }); }, 1000);
  var shared = {};
  if (company) {
    // a link that also holds another company's accounts or lines is SHOWN (with this company's lines only) but never removed from
    // this company's view: removing it would stop the other company's feed too
    accts.concat(txns).forEach(function (row) { if (row.wave_business_id && row.wave_business_id !== company) { shared[row.connection_id] = true; } });
    txns = txns.filter(function (t) { return !t.wave_business_id || t.wave_business_id === company; });
  }
  var wk = await loadWorkIds(db, txns.map(function (t) { return t.id; }));
  var pic = buildPicture(cand, accts, txns, wk.work, { now: opts && opts.now, shared: shared, company: company || null });
  pic.limited = wk.limited;
  return pic;
}

// remove one duplicate link: archive it, then move every line kept on it to the same account on the kept link.
// A link that is already removed but still holds kept lines (a half-done move, or one removed before this tool) only gets its lines
// moved ("finish moving") — the same move, the same history.
export async function cleanDuplicateLink(db, linkId, actor, confirmation, company, opts) {
  var pic = await loadPicture(db, company, opts);
  var group = null; var link = null;
  pic.groups.forEach(function (g) { g.links.forEach(function (l) { if (l.id === linkId) { group = g; link = l; } }); });
  if (!link) { return { ok: false, status: 404, error: 'That bank link is not a duplicate of another link (or it no longer exists).' }; }
  if (pic.limited) { return { ok: false, status: 409, error: 'The Hub could not read everything that points at these bank lines, so it will not decide. Nothing was changed — try again in a moment.' }; }
  if (link.keeper) { return { ok: false, status: 409, error: 'This is the link the Hub keeps' + (group.keeper_syncing ? ' — it is the one that is updating.' : ' — it holds the most lines.') + ' Remove the other one.' }; }
  if (link.shared) { return { ok: false, status: 409, error: 'This bank link also holds another company’s accounts, so it is not removed from this company’s screen (that would stop the other company’s feed too). Nothing was changed.' }; }
  if (!group.keeper_id) { return { ok: false, status: 409, error: 'There is no live link to keep for this bank. Nothing was changed.' }; }
  if (!link.live && link.movable === 0) { return { ok: false, status: 409, error: 'This bank link is already removed and has no lines left to move. Its history is kept.' }; }
  if (link.live && link.syncing && !group.keeper_syncing) { return { ok: false, status: 409, error: 'This link is the one that is updating — the Hub will not remove a working link. Nothing was changed.' }; }
  if (link.live && link.stuck > 0) {
    return { ok: false, status: 409, error: link.stuck + ' line' + (link.stuck === 1 ? '' : 's') + ' on this link belong' + (link.stuck === 1 ? 's' : '') + ' to an account the kept link does not have, so ' + (link.stuck === 1 ? 'it' : 'they') + ' would be left on a removed link with nowhere to go. This link stays. Nothing was changed.' };
  }
  var token = confirmToken(group, link);
  if (confirmation !== token) { return { ok: false, status: 409, needs_confirmation: true, confirmation: token, link: publicPicture({ groups: [Object.assign({}, group, { links: [link] })], live_duplicates: 0 }).groups[0].links[0] }; }

  var finishing = !link.live;
  if (!finishing) {
    // 1. remove the link first (archived — its lines and history stay); a sync can no longer run on it
    var up = db.from('bank_connections').update({ status: 'archived' }).eq('id', link.id);
    if (company) { up = up.eq('wave_business_id', company); }
    up = link.status == null ? up.is('status', null) : up.eq('status', link.status);
    var ur = await up.select('id');
    if (ur.error) { return { ok: false, status: 400, error: ur.error.message }; }
    if (!ur.data || !ur.data.length) { return { ok: false, status: 409, error: 'The bank link changed at the same moment — nothing was written. Look again.' }; }
    await audit(db, actor, 'bank_link_deleted', 'bank_connection', link.id, { companies: [link.company], had_accounting_activity: link.matched + link.categorised > 0, duplicate_of: group.keeper_id, cleanup: true });
  }

  // 2. move the kept lines, account by account (lines whose twin is already on the kept link stay where they are)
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
    finishing: finishing, stayed_on_removed_link: link.stuck, copies_of_kept_lines: link.twins, copies_with_work: link.twins_matched, matched: link.movable_matched, categorised: link.movable_categorised,
    error: failed, lines: moved });
  if (failed || moved.length < link.moves.length) {
    return { ok: false, status: failed ? 500 : 409, removed: true, finishing: finishing, moved: moved.length, asked: link.moves.length,
      error: (finishing ? '' : 'The link is removed and ') + moved.length + ' of ' + link.moves.length + ' lines were moved' + (failed ? ', then the database refused one: ' + failed : ' (the others changed at the same moment)') + '. The rest are NOT lost: press “Finish moving” on this link to move them.' };
  }
  return { ok: true, removed: true, finishing: finishing, moved: moved.length, asked: link.moves.length, stayed: link.stuck, twins: link.twins, twins_matched: link.twins_matched,
    matched: link.movable_matched, categorised: link.movable_categorised, kept_link: group.keeper_id };
}
