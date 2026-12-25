// After a bank pull: the second copy of an additional card's charge is marked as a duplicate by itself (the rule is in
// lib/card-copies). It is the same mark, on the same side, as the clean-up of 16 December 2026: review_status 'duplicate' on
// the line in the MAIN card's feed; the charge stays under the additional card. Nothing is deleted. Every mark leaves a line
// in the history with the values from before, so it can be taken back exactly.
// Never throws and never stops the pull. When anything cannot be read, nothing is marked and the next pull tries again.
// var + concatenation only.
import { extraCardPairs, cardCopies, CARD_COPY_ACTION, CARD_COPY_LEFT_ACTION } from './card-copies';

var ACCOUNT_COLS = 'plaid_account_id, connection_id, name, official_name, mask, type, wave_business_id, is_private, excluded_wave_business_id';
var LINE_COLS = 'id, plaid_transaction_id, pending_transaction_id, account_id, wave_business_id, date, authorized_date, posted_date, amount_abs, direction, iso_currency, name, pending, ' +
  'review_status, reviewed_by, reviewed_at, classification, category_source, category_verified, company_category, company_category_source, third_party_payer, advance_flag, notes, ' +
  'matched_invoice_id, transfer_group_id, linked_id, customer_id, accounting_customer_id, card_owner:raw->>account_owner';
var LOOK_BACK_DAYS = 60;
var BLOCK = 100;

// Everything that can hang on a bank line. A line found in one of these stays as it is (cancelled / voided rows do not count).
// Only tables this server may read: a refused table stops the marking. bank_remainder_credit_requests is closed to it on
// purpose, and every request there also writes a row in customer_credits, which is read here.
export var WORK_TABLES = [
  ['payment_matches', 'bank_transaction_id', 'it has a payment match'],
  ['accounting_invoice_payments', 'bank_transaction_id', 'an invoice payment was recorded from it'],
  ['bank_transaction_splits', 'bank_transaction_id', 'it is split into lines'],
  ['unapplied_deposits', 'bank_transaction_id', 'it is held as unapplied money'],
  ['customer_credits', 'source_transaction_id', 'a customer credit came from it'],
  ['invoice_overpaid_to_credit', 'bank_transaction_id', 'a customer credit came from it'],
  ['order_deposit_links', 'bank_transaction_id', 'it is the deposit of an order'],
  ['vendor_bill_payments', 'bank_transaction_id', 'a bill was paid from it'],
  ['vendor_credit_applications', 'bank_transaction_id', 'it belongs to a vendor credit'],
  ['company_bill_links', 'source_bank_transaction_id', 'it is linked to a bill'],
  ['nextrade_bill_category_splits', 'transaction_id', 'it is split over categories'],
  ['nextrade_ktc_pnl_exclusions', 'transaction_id', 'a person took it out of a report'],
  ['wire_packages', 'bank_transaction_id', 'a wire is attached to it'],
  ['rtm_wire_plans', 'bank_transaction_id', 'a wire is attached to it'],
  ['rtm_bank_reconciliations', 'bank_transaction_id', 'it is reconciled'],
  ['party_reconciliations', 'bank_transaction_id', 'it is reconciled'],
  ['party_funding_transfers', 'bank_transaction_id', 'it is linked as a transfer'],
  ['party_money_entries', 'bank_transaction_id', 'it is money between the companies'],
  ['party_money_entries', 'source_bank_transaction_id', 'it is money between the companies'],
  ['cash_entries', 'bank_transaction_id', 'it is linked to the cash box'],
  ['cash_entries', 'deposit_bank_transaction_id', 'it is linked to the cash box'],
  ['acct_stmt_cleared', 'bank_transaction_id', 'it is cleared on a statement'],
  ['treasury', 'matched_bank_txn_id', 'it is matched in the treasury'],
];

function fail(what, r) { throw new Error(what + ': ' + ((r && r.error && r.error.message) || 'no answer')); }
function tableMissing(e) { return !!e && (e.code === '42P01' || e.code === 'PGRST205'); }
function rowsOf(what, r) { if (!r || r.error || !Array.isArray(r.data)) { fail(what, r); } return r.data; }
function inBlocks(list) { var out = []; for (var i = 0; i < list.length; i += BLOCK) { out.push(list.slice(i, i + BLOCK)); } return out; }

async function readAccounts(db) {
  var got = await Promise.all([db.from('plaid_accounts').select(ACCOUNT_COLS).eq('type', 'credit'), db.from('bank_connections').select('id, institution_name')]);
  var names = {}; rowsOf('bank links', got[1]).forEach(function (c) { names[c.id] = c.institution_name || ''; });
  return rowsOf('cards', got[0]).map(function (a) { return Object.assign({}, a, { institution_name: names[a.connection_id] || '' }); });
}

// every line of these accounts since that day. All of it or nothing: with half of the lines the pairs could come out wrong.
async function readLines(db, accountIds, since) {
  var out = []; var last = null;
  for (var page = 0; page < 40; page++) {
    var q = db.from('bank_transactions').select(LINE_COLS).in('account_id', accountIds).gte('date', since);
    if (last) { q = q.gt('id', last); }
    var got = rowsOf('bank lines', await q.order('id', { ascending: true }).limit(1000));
    out = out.concat(got);
    if (got.length < 1000) { return out; }
    last = got[got.length - 1].id;
  }
  throw new Error('bank lines: too many to read in one go');
}

// → { line id: why it must stay }. A check that cannot be made stops everything (nothing is marked then).
async function readWork(db, ids) {
  var held = {};
  function put(id, why) { if (id && !held[id]) { held[id] = why; } }
  for (var part of inBlocks(ids)) {
    var asked = WORK_TABLES.map(function (w) { return db.from(w[0]).select('*').in(w[1], part); });
    asked.push(db.from('hub_audit_log').select('entity_id').in('action', [CARD_COPY_ACTION, 'ktc_amex_mirror']).in('entity_id', part));
    var got = await Promise.all(asked);
    // marked before and not marked now: a person took the mark off, and that decision stands
    rowsOf('history', got[got.length - 1]).forEach(function (x) { put(x.entity_id, 'a person took the duplicate mark off'); });
    WORK_TABLES.forEach(function (w, i) {
      if (got[i] && tableMissing(got[i].error)) { return; }
      rowsOf(w[0], got[i]).forEach(function (x) { if (x.voided !== true && !/^(cancelled|canceled|void|voided)$/i.test(String(x.status || ''))) { put(x[w[1]], w[2]); } });
    });
  }
  return held;
}

// Mark these lines, but only where the line is still as it was read. → ids that were really marked
async function markLines(db, ids) {
  function ask(list) {
    return db.from('bank_transactions').update({ review_status: 'duplicate' }).in('id', list)
      .not('pending', 'is', true).not('category_verified', 'is', true).is('matched_invoice_id', null).is('transfer_group_id', null).is('linked_id', null).is('reviewed_by', null)
      .or('review_status.is.null,review_status.in.(unreviewed,new)').or('classification.is.null,category_source.eq.rule').select('id');
  }
  var done = []; var refused = 0;
  for (var part of inBlocks(ids)) {
    var r = await ask(part);
    if (!r.error) { done = done.concat((r.data || []).map(function (x) { return x.id; })); continue; }
    for (var one of part) { // one line the database refuses must not hold up the others
      var r1 = await ask([one]);
      if (r1.error) { refused++; } else { done = done.concat((r1.data || []).map(function (x) { return x.id; })); }
    }
  }
  return { ids: done, refused: refused };
}
async function takeBack(db, picks) {
  for (var p of picks) {
    var back = db.from('bank_transactions').update({ review_status: p.copy.review_status || null }).eq('id', p.copy.id).eq('review_status', 'duplicate');
    var r = await back.select('id');
    if (r.error) { fail('taking a mark back', r); }
  }
}

function money(t) { return Math.round(Number(t.amount_abs) * 100) / 100; }
function before(t) { return { review_status: t.review_status || null, classification: t.classification || null, category_source: t.category_source || null, reviewed_by: t.reviewed_by || null, reviewed_at: t.reviewed_at || null }; }

// opts: { connectionId, accountIds: the accounts this pull brought, since: 'YYYY-MM-DD' the first day of this pull, today }
// → { ran, marked, left, waiting, error }
export async function markCardCopies(db, opts) {
  var o = opts || {}; var res = { ran: false, marked: 0, left: 0, waiting: 0, refused: 0, error: null };
  try {
    var accounts = await readAccounts(db);
    var brought = {}; (o.accountIds || []).forEach(function (id) { if (id) { brought[id] = true; } });
    accounts.forEach(function (a) { if (o.connectionId && a.connection_id === o.connectionId) { brought[a.plaid_account_id] = true; } });
    var pairs = extraCardPairs(accounts).filter(function (p) { return p.extra.ids.concat(p.main.ids).some(function (id) { return brought[id] === true; }); });
    if (!pairs.length) { return res; }
    var back = new Date(Date.parse((o.today || new Date().toISOString().substring(0, 10)) + 'T00:00:00Z') - LOOK_BACK_DAYS * 86400000).toISOString().substring(0, 10);
    var since = o.since && String(o.since).substring(0, 10) < back ? String(o.since).substring(0, 10) : back;
    res.ran = true;
    for (var pair of pairs) {
      var lines = await readLines(db, pair.extra.ids.concat(pair.main.ids), since);
      var first = cardCopies(pair, lines, {});
      var held = first.mark.length ? await readWork(db, first.mark.map(function (m) { return m.copy.id; })) : {};
      var found = cardCopies(pair, lines, held);
      res.waiting += found.waiting; res.left += found.left.length;
      if (found.mark.length) { await markPicks(db, pair, found.mark, res); }
      if (found.left.length) { await tellLeft(db, pair, found.left); }
    }
  } catch (e) { res.error = String((e && e.message) || 'failed').substring(0, 200); }
  return res;
}

async function markPicks(db, pair, picks, res) {
  // a category that a rule wrote only on the copy goes to the line that stays, when that line has none. First this, then the
  // mark: whatever happens in between, the category is never lost.
  for (var p of picks) {
    if (!p.copy.classification || p.kept.classification || p.kept.category_source) { continue; }
    var c = await db.from('bank_transactions').update({ classification: p.copy.classification, category_source: 'rule' }).eq('id', p.kept.id)
      .is('classification', null).is('category_source', null).is('transfer_group_id', null).select('id');
    if (c.error) { fail('category', c); }
    p.carried = (c.data || []).length === 1;
  }
  var did = await markLines(db, picks.map(function (x) { return x.copy.id; }));
  res.refused += did.refused;
  var now = picks.filter(function (x) { return did.ids.indexOf(x.copy.id) >= 0; });
  if (!now.length) { return; }
  // the line that stays must still be there and still count: otherwise the charge would be gone from both
  var stay = {}; var readErr = null;
  try {
    for (var part of inBlocks(now.map(function (x) { return x.kept.id; }))) {
      rowsOf('the lines that stay', await db.from('bank_transactions').select('id, review_status').in('id', part)).forEach(function (k) { if (k.review_status !== 'duplicate') { stay[k.id] = true; } });
    }
  } catch (e) { readErr = e; stay = {}; }
  var good = now.filter(function (x) { return stay[x.kept.id] === true; });
  await takeBack(db, now.filter(function (x) { return stay[x.kept.id] !== true; }));
  if (readErr) { throw readErr; }
  for (var some of inBlocks(good)) {
    var h = await db.from('hub_audit_log').insert(some.map(function (x) {
      return { actor_id: null, action: CARD_COPY_ACTION, entity: 'bank_transaction', entity_id: x.copy.id, details: {
        by: 'automatic, after a bank pull', reason: 'The same charge came in with the feed of the additional card and with the feed of the main card.',
        kept_id: x.kept.id, kept_mask: pair.extra.mask, from_mask: pair.main.mask, date: x.copy.date, amount: money(x.copy), direction: x.copy.direction,
        before: before(x.copy), kept_before: before(x.kept), category_carried: x.carried === true ? x.copy.classification : null, can_restore: true } };
    }));
    if (h.error) { await takeBack(db, good.slice(good.indexOf(some[0]))); fail('history', h); } // no mark without its line in the history
    res.marked += some.length;
  }
}

// a copy with work on it: written down once, for a person. It is counted on every pull until somebody decides.
async function tellLeft(db, pair, left) {
  for (var part of inBlocks(left)) {
    var had = {};
    rowsOf('history', await db.from('hub_audit_log').select('entity_id').eq('action', CARD_COPY_LEFT_ACTION).in('entity_id', part.map(function (x) { return x.copy.id; }))).forEach(function (x) { had[x.entity_id] = true; });
    var fresh = part.filter(function (x) { return !had[x.copy.id]; });
    if (!fresh.length) { continue; }
    var h = await db.from('hub_audit_log').insert(fresh.map(function (x) {
      return { actor_id: null, action: CARD_COPY_LEFT_ACTION, entity: 'bank_transaction', entity_id: x.copy.id, details: {
        by: 'automatic, after a bank pull', reason: 'This charge is in the Hub twice, but this copy was not marked: ' + x.why + '.',
        kept_mask: pair.extra.mask, from_mask: pair.main.mask, date: x.copy.date, amount: money(x.copy), direction: x.copy.direction } };
    }));
    if (h.error) { fail('history', h); }
  }
}
