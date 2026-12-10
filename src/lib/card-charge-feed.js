// Receipt reconciliation feed (Max 10 Dec 2026: "pulling out any charges from the credit cards").
// The NexTrade warehouse Receipt Reconciliation screen asks the Hub for the company credit-card lines of the cards
// it holds. Read only: credit-card accounts only (never a checking account), lines the Hub marked as duplicates left
// out, a few fields only (date, amount, merchant, bank text, pending). One shared secret: RECEIPT_FEED_TOKEN.
// SWC-safe style: var + string concatenation only.
import { createHash, timingSafeEqual } from 'node:crypto';

export var MAX_MASKS = 20;
export var EARLIEST = '2024-01-01';
export var PAGE = 1000;
export var MAX_ROWS = 20000;

function digest(s) { return createHash('sha256').update(String(s), 'utf8').digest(); }

// True only when the request carries "Bearer <secret>" and the secret is set up (32+ characters, one line).
export function tokenOk(header, secret) {
  header = String(header || '');
  secret = String(secret || '');
  if (secret.length < 32 || secret.length > 4096 || /[\r\n]/.test(secret)) { return false; }
  if (header.length > 4200) { return false; }
  return timingSafeEqual(digest(header), digest('Bearer ' + secret));
}

// masks: "1111,2222" -> ['1111','2222'] (4 digits each, at most MAX_MASKS). since: YYYY-MM-DD, not before EARLIEST.
export function parseQuery(masksText, sinceText, today) {
  var parts = String(masksText || '').split(',');
  var masks = [];
  for (var i = 0; i < parts.length; i++) {
    var m = parts[i].trim();
    if (m === '') { continue; }
    if (!/^\d{4}$/.test(m)) { return { error: 'Each card must be its last 4 digits.' }; }
    if (masks.indexOf(m) === -1) { masks.push(m); }
  }
  if (masks.length === 0) { return { error: 'Name at least one card (masks=1111,2222).' }; }
  if (masks.length > MAX_MASKS) { return { error: 'At most ' + MAX_MASKS + ' cards per call.' }; }
  var since = String(sinceText || '').trim();
  if (since === '') { since = EARLIEST; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || isNaN(Date.parse(since + 'T00:00:00Z'))) { return { error: 'since must be a date like 2026-11-01.' }; }
  if (since < EARLIEST) { since = EARLIEST; }
  if (today && since > today) { return { error: 'since is in the future.' }; }
  return { masks: masks, since: since };
}

// One feed line. Positive amount = charge, negative = payment or refund (the bank's own sign).
export function toFeedLine(row, mask) {
  var amount = Number(row.amount);
  return {
    ref: String(row.id),
    account_mask: String(mask),
    date: String(row.date || '').substring(0, 10),
    amount: Math.round(amount * 100) / 100,
    merchant: String(row.merchant_name || row.name || '').substring(0, 255),
    bank_text: String(row.name || '').substring(0, 255),
    pending: row.pending === true
  };
}

// Reads the lines from the database (service role). Returns { charges, truncated }.
export async function loadCardCharges(db, masks, since) {
  var acc = await db.from('plaid_accounts').select('plaid_account_id, mask, type').in('mask', masks).eq('type', 'credit');
  if (acc.error) { throw new Error('accounts: ' + acc.error.message); }
  var maskOf = {};
  var ids = [];
  (acc.data || []).forEach(function (a) {
    if (a.plaid_account_id && masks.indexOf(String(a.mask)) !== -1) { maskOf[a.plaid_account_id] = String(a.mask); ids.push(a.plaid_account_id); }
  });
  if (ids.length === 0) { return { charges: [], truncated: false }; }
  var charges = [];
  var from = 0;
  var truncated = false;
  while (true) {
    var r = await db.from('bank_transactions')
      .select('id, account_id, date, amount, merchant_name, name, pending, review_status')
      .in('account_id', ids).gte('date', since)
      .order('date', { ascending: true }).order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (r.error) { throw new Error('lines: ' + r.error.message); }
    var rows = r.data || [];
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].review_status === 'duplicate') { continue; }
      charges.push(toFeedLine(rows[i], maskOf[rows[i].account_id]));
    }
    if (rows.length < PAGE) { break; }
    from += PAGE;
    if (from >= MAX_ROWS) { truncated = true; break; }
  }
  return { charges: charges, truncated: truncated };
}
