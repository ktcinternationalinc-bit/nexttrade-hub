// GM 4 Dec 2026 (Max: "data integrity is vital here"; review a04ea90f) — re-checked RIGHT BEFORE a bank sync writes its lines.
// A sync pulls from the bank first (seconds to a minute) and writes afterwards. In between, someone may remove the link (the
// duplicate-link clean-up archives it and moves its kept lines to the kept link). Without this re-check the late write would:
//   - write lines onto a link that is already removed, and
//   - pull a line that was just moved back onto the removed link (the write carries this link's connection and account).
// So, right before the write:
//   1. the link is read again — removed (archived) or gone → nothing is written;
//   2. a line the Hub already holds under ANOTHER link keeps the link and account it sits on. The sync still refreshes the bank's
//      own fields of that line (date, amount, pending…); it never moves it. Matches, categories and reviews are never in the
//      write at all (lib/bank-ingest.js), so they are untouched either way.
// A read that fails stops the write (never decide on half a picture); the link's continue-date is then not moved, so the
// lines are asked for again on the next sync. Reads only — this file never writes.
// SWC-safe: var + string joins only.

var CHUNK = 200;

export async function guardRowsBeforeWrite(db, connectionId, rows) {
  var list = rows || [];
  var cr = await db.from('bank_connections').select('id, status').eq('id', connectionId).maybeSingle();
  if (cr.error) { return { stop: true, status: 500, error: 'Could not re-check the bank link before saving (' + (cr.error.message || 'read failed') + '). Nothing was saved; the next sync asks for these lines again.' }; }
  if (!cr.data || cr.data.status === 'archived') {
    return { stop: true, status: 409, archived: true, error: 'This bank link was removed while it was syncing, so nothing from this sync was saved on it. Its lines are kept; sync the link the Hub kept instead.' };
  }
  var where = {};
  for (var i = 0; i < list.length; i += CHUNK) {
    var ids = list.slice(i, i + CHUNK).map(function (r) { return r.plaid_transaction_id; }).filter(Boolean);
    if (!ids.length) { continue; }
    var q = await db.from('bank_transactions').select('plaid_transaction_id, connection_id, account_id, wave_business_id').in('plaid_transaction_id', ids);
    if (q.error) { return { stop: true, status: 500, error: 'Could not check where these bank lines already sit (' + (q.error.message || 'read failed') + '). Nothing was saved; the next sync asks for these lines again.' }; }
    (q.data || []).forEach(function (r) { where[r.plaid_transaction_id] = r; });
  }
  if(list.some(function(r){var w=where[r.plaid_transaction_id];return w && w.wave_business_id && w.wave_business_id!==r.wave_business_id;})) {
    return {stop:true,status:409,error:'A saved line belongs to a different company. Check account ownership before syncing.'};
  }
  var kept = 0;
  var out = list.map(function (r) {
    var w = where[r.plaid_transaction_id];
    if (w && w.connection_id && w.connection_id !== r.connection_id) {
      kept = kept + 1;
      return Object.assign({}, r, { connection_id: w.connection_id, account_id: w.account_id });
    }
    return r;
  });
  return { stop: false, rows: out, kept_on_other_link: kept };
}
