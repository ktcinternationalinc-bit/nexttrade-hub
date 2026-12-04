// GM 4 Dec (Max: "more data shown, not less") — lines that still sit on a REMOVED (archived) bank link.
// The Bank tab used to hide them although every report (P&L, cash P&L, tax view, Bank Review) already
// counts them (reports read bank lines by company, not by link). This helper decides, for DISPLAY ONLY,
// which of those lines the Bank tab shows (tagged "old link"). It never changes data.
//   - a line already marked duplicate stays hidden (it never counts anywhere);
//   - an untouched line (no match, link, transfer pair, category or review) that is a same-fingerprint copy
//     of a line on a live link is a re-pulled copy and stays hidden (same rule as v55.83-KL);
//   - every other line is shown, tagged _oldLink, under the matching live account when there is one.
// "Work" uses the same meaning as bank-link-cleanup.js (rowIsMatched + rowHasCategory) so both screens agree.

export function lineHasWork(t) {
  if (!t) { return false; }
  if (t.matched_at || t.matched_invoice_id || t.transfer_group_id || t.linked_id) { return true; }
  return !!(t.classification || t.company_category || t.hub_category || t.wave_account_id || t.category_verified === true || t.review_status === 'reviewed' || t.review_status === 'approved');
}

// rows: bank_transactions rows. opts:
//   archivedConnIds   {id: true} of archived bank_connections
//   keepAsIs(t)       true when other rules already decide this line (RTM kept history, unlinked account)
//   liveFp            {fingerprint: true} built from lines on live links (not marked duplicate)
//   fp(t)             the fingerprint function
//   liveAccountFor(t) the live account id for this line's account, or null
export function showOldLinkLines(rows, opts) {
  var o = opts || {};
  var archived = o.archivedConnIds || {};
  var liveFp = o.liveFp || {};
  var out = { rows: [], shown: 0, withWork: 0, copiesHidden: 0, dupHidden: 0 };
  (rows || []).forEach(function (t) {
    if (!t || !t.connection_id || !archived[t.connection_id]) { out.rows.push(t); return; }
    if (o.keepAsIs && o.keepAsIs(t)) { out.rows.push(t); return; }
    if (t.review_status === 'duplicate') { out.dupHidden++; out.rows.push(t); return; }
    if (!lineHasWork(t) && o.fp && liveFp[o.fp(t)]) { out.copiesHidden++; out.rows.push(t); return; }
    out.shown++;
    if (lineHasWork(t)) { out.withWork++; }
    var liveId = o.liveAccountFor ? o.liveAccountFor(t) : null;
    out.rows.push(Object.assign({}, t, { _oldLink: true, _oldLinkAccountId: t.account_id, account_id: liveId || t.account_id }));
  });
  return out;
}
