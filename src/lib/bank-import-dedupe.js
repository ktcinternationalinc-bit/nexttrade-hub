import { pairAcrossDays, markAnswered, onePerPayment, dayOf } from './bank-same-line'; // v55.83-AIV
// Pending holds cannot stand in for posted money. Nor may a removed copy suppress it.
export function countsAsImported(row) {
  return row.pending !== true && row.review_status !== 'duplicate';
}

function isStatementId(id) { return /^manual-/.test(String(id || '')); }
function isHandId(id) { return /^manual-hand-/.test(String(id || '')); } // typed by a person: not printed by the bank

// opts.oneDay (v55.83-AIV): a statement line of the day before or after can be the same payment (lib/bank-same-line.js).
// opts.coverFrom: the first day this pull asked the bank for. A statement line before it may belong to a bank line this pull does
//   not show, so it is never used to leave a line out; the line comes in and is counted for a person to check.
export function dedupeImportedRows(rows, seen, aliases, existingIds, opts) {
  var counts = {}; var skipped = 0;
  var holdCounts = {};
  function holdKey(row) {
    var text = String(row.name || row.merchant_name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!text || !row.wave_business_id) { return null; }
    return key(row) + '|' + row.wave_business_id + '|' + (row.iso_currency || 'USD') + '|' + text;
  }
  function key(row) {
    return (row.wave_business_id || '') + '|' + ((aliases || {})[row.account_id] || row.account_id) + '|' + (row.posted_date || row.date) + '|' +
      (Math.round((Number(row.amount_abs) || 0) * 100) / 100).toFixed(2) + '|' + row.direction + '|' + (row.iso_currency || 'USD');
  }
  var postedByAccount = {};
  (seen || []).filter(countsAsImported).forEach(function (row) {
    var k = key(row), bucket = postedByAccount[k] || (postedByAccount[k] = {});
    bucket[row.account_id] = (bucket[row.account_id] || 0) + 1;
    counts[k] = Math.max(counts[k] || 0, bucket[row.account_id]);
  });
  // Count per source account, then take the maximum: three connections are not three payments.
  var byAccount = {};
  (seen || []).forEach(function (row) {
    if (row.review_status === 'duplicate' || !(aliases || {})[row.account_id] || aliases[row.account_id] === row.account_id) { return; }
    var k = holdKey(row); if (!k) { return; }
    var bucket = byAccount[k] || (byAccount[k] = {});
    bucket[row.account_id] = (bucket[row.account_id] || 0) + 1;
    holdCounts[k] = Math.max(holdCounts[k] || 0, bucket[row.account_id]);
  });
  var dropped = [];
  var kept = (rows || []).filter(function (row) {
    var k = key(row); var slot = (counts[k] || 0) > 0;
    if (row.pending === true) {
      var hk = holdKey(row); var holdSlot = hk && (holdCounts[hk] || 0) > 0;
      if ((existingIds || {})[row.plaid_transaction_id]) { return true; }
      if (holdSlot) { holdCounts[hk]--; skipped++; return false; }
      return true;
    }
    // A known id needs its bank fields refreshed, and an explicit replacement must reach settlement.
    if ((existingIds || {})[row.plaid_transaction_id] || (!row.pending && row.pending_transaction_id)) {
      // A refreshed ID is already on this link and must not consume a
      // separate imported copy's slot when Plaid changes its return order.
      return true;
    }
    if (slot && !row.pending) { counts[k]--; skipped++; dropped.push(row); return false; }
    return true;
  });
  if (!opts || opts.oneDay !== true) { return { rows: kept, skipped: skipped, one_day: 0, to_check: 0 }; }

  function moneyKey(row) { var p = key(row).split('|'); p.splice(p.length - 4, 1); return p.join('|'); } // the same key without the day
  function item(row, i, near) { return { id: 'n' + i, key: moneyKey(row), day: dayOf(row.posted_date || row.date), row: row, near: near }; }
  function isKnown(row) { return !!(existingIds || {})[row.plaid_transaction_id]; }
  var known = (rows || []).filter(function (r) { return r.pending !== true && isKnown(r); }).map(function (r, i) { return item(r, i, false); });
  var stored = onePerPayment((seen || []).filter(countsAsImported).map(function (r, i) {
    var near = isStatementId(r.plaid_transaction_id) ? true : false;
    if (near && (isHandId(r.plaid_transaction_id) || (opts.coverFrom && dayOf(r.posted_date || r.date) < opts.coverFrom))) { near = 'ask'; }
    return item(r, i, near);
  }), function (x) { return isStatementId(x.row.plaid_transaction_id); });
  markAnswered(stored, known);
  var start = {}, used = {};
  var gone = dropped.map(function (r, i) { return item(r, i, false); });
  gone.forEach(function (x) { // the answers of the day-by-day rule above stay as they are
    var s = stored.filter(function (y) { return !used[y.id] && y.key === x.key && y.day === x.day; })[0];
    if (s) { used[s.id] = true; start[x.id] = s.id; }
  });
  var fresh = kept.map(function (r, i) { return item(r, dropped.length + i, false); }).filter(function (x) {
    return x.row.pending !== true && !isKnown(x.row) && !x.row.pending_transaction_id;
  });
  var found = pairAcrossDays(gone.concat(fresh), stored, start, 'link');
  var leave = {}, oneDay = 0, toCheck = 0;
  fresh.forEach(function (x) {
    var f = found[x.id];
    if (!f) { return; }
    if (f.verdict === 'same') { leave[x.row.plaid_transaction_id] = true; oneDay++; } else { toCheck++; }
  });
  return { rows: kept.filter(function (r) { return !leave[r.plaid_transaction_id]; }), skipped: skipped + oneDay, one_day: oneDay, to_check: toCheck };
}
