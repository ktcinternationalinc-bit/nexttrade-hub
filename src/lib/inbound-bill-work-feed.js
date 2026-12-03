// Adapted from Claude's pure helper in 8ff64908c90412587dab8148832f05f400b3d99b.
// One work item per warehouse load, never per pallet or day. Costs and coverage
// come only from buildProfitabilityInboundCosts; candidates never become coverage.
// No IO, bill validation, linking, permissions lookup, or feed registration here.
// Fully covered unreviewed bills belong to existing Bills review, not this queue.
// Pre-June loads with sold uncovered stock go to backfill, outside daily totals.
// Exempt pounds (Canada warehouse, 1001/1003 releases) never count.
// Follow-up to 6281c663 (Max, 3 Dec: "if a bill is missing then you need to put it
// high on the feed for that person"): a readable load with uncovered pounds and no
// reference-matched bill is a named bill_review task. It never claims that no bill
// exists; bill_missing stays reserved for an attested complete search.

export var INBOUND_BILL_TASK = 'inbound_bill_missing';
export var INBOUND_BILL_BACKFILL = 'inbound_bill_backfill';
export var INBOUND_BILL_FROM = '2026-06-01';
export var INBOUND_BILL_FEED_TASK = { key: INBOUND_BILL_TASK, label: 'Warehouse loads with no trucking bill', job: 'Bills', live: true,
  needs: [['accounting.clickbooks.access', 'accounting.view'], ['bills.manage']], needsWords: 'Bills: Manage' };

function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function known(v) { return typeof v === 'number' && isFinite(v) && v >= 0; }
function lbWords(n) { return (Math.round(num(n) * 10) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' lb'; }
function usd(cents) { return '$' + (Math.round(num(cents)) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function day(v) { var s = String(v || ''); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.substring(0, 10) : ''; }

// Plain words for a load that could not be checked (shown beside the load id).
var CANNOT_ASSESS_WORDS = {
  receipt_not_ready: 'the stored warehouse load is a draft or is incomplete',
  draft_or_unknown_receipt: 'the stored warehouse load is a draft or is incomplete',
  receipt_not_present: 'the stored warehouse load is a draft or is incomplete',
  incomplete_receipt_read: 'the stored warehouse load is a draft or is incomplete',
  receipt_hash_unverified: 'the stored copy of the load could not be verified',
  receipt_identity_unverified: 'the stored copy of the load could not be verified',
  receipt_date_unverified: 'the load has no usable receipt date',
  coverage_evidence_unavailable: 'a bill linked to this load is outside what you may see',
  coverage_evidence_unverified: 'the bill link on this load needs review in cost mapping',
  incomplete_candidate_search: 'the search for its bill could not be completed'
};
export function cannotAssessWords(reason) { return CANNOT_ASSESS_WORDS[reason] || 'its stored evidence is incomplete'; }

// Receipt readiness is not implied by numeric estimates. In particular, the
// engine preserves known scan weights on draft/non-present receipts for review.
var unreadableFlags = ['conflicting_receipt_identity', 'receipt_not_present', 'incomplete_receipt_read',
  'draft_or_unknown_receipt', 'missing_receipt_logs', 'receipt_weight_incomplete', 'receipt_not_ready',
  'missing_log_identity', 'conflicting_log_identity', 'missing_or_invalid_scan_weight', 'zero_scan_weight',
  'reused_scan_identity', 'coverage_exceeds_receipt_weight', 'full_receipt_weight_mismatch'];

function unreadableReason(row, shares) {
  if (row.state !== 'present') { return 'receipt_not_present'; }
  if (row.read_complete !== true) { return 'incomplete_receipt_read'; }
  if (!Array.isArray(row.flags) || !Array.isArray(row.allocations)) { return 'incomplete_receipt_evidence'; }
  var flags = row.flags.concat(shares.reduce(function (all, s) {
    return all.concat(s && Array.isArray(s.flags) ? s.flags : []);
  }, []));
  var reason = flags.filter(function (flag) { return unreadableFlags.indexOf(flag) >= 0; })[0];
  if (reason) { return reason; }
  if (!shares.length) { return 'missing_receipt_logs'; }
  if (row.weight_complete !== true) { return 'receipt_weight_incomplete'; }
  if (!known(row.remaining_estimate_weight_lb) || !known(row.remaining_estimate_cents)
      || shares.some(function (s) { return !s || !known(s.source_scanned_weight_lb) || !(s.source_scanned_weight_lb > 0)
        || !known(s.remaining_estimate_weight_lb) || !known(s.remaining_estimate_cents) || typeof s.exempt !== 'boolean' || !Array.isArray(s.flags); })) {
    return 'incomplete_receipt_evidence';
  }
  // Rejected mappings are evidence of a bill requiring review, not its absence.
  var rejected = row.allocations.filter(function (a) { return !a || a.applied !== true; });
  if (rejected.length) { return (rejected[0] && rejected[0].flags && rejected[0].flags[0]) || 'bill_mapping_needs_review'; }
  return null;
}

// result: the complete engine output, with receipt state/read_complete/weight_complete,
// flags, shares and allocations intact. Authorize all inputs before calling.
// facts: { '<source>|<receipt id>': { date, bonded: true | false | null, reference } }
// candidates: { '<source>|<receipt id>': [{ bill_id, bill_number, vendor }] }
// candidate_search: { '<source>|<receipt id>': { complete: true, authorized: true } }
// Each search entry attests to an exhaustive, successful, authorized search for
// that entire load, not a filtered page, date window, failed read or denied scope.
// An explicit candidates[key] array is required, including [] for no matches.
// Authorized positive candidates allow bill_not_linked even in a partial search.
// An authorized search that found nothing gives bill_review (a named task that
// does not claim absence); bill_missing needs complete === true as well.
// A search that is not authorized, not supplied or malformed stays cannot_assess.
// options also supports from (default INBOUND_BILL_FROM; '' = all dates) and target.
// Returns { items, backfill, skipped, totals }. items/backfill states are
// bill_review / bill_not_linked / bill_missing; skipped states are cannot_assess
// with a reason. issue carries the estimate dollars and release numbers;
// issue_plain carries neither (for people without the cost switches).
// Unknown evidence stays in skipped even before the cutoff; it cannot establish
// whether a historic load feeds sold stock. Only daily items contribute to totals.
export function inboundBillWorkItems(result, options) {
  var o = options || {}; var facts = o.facts || {}; var cand = o.candidates || {}; var searches = o.candidate_search || {};
  var from = o.from === undefined ? INBOUND_BILL_FROM : String(o.from || '');
  var target = o.target || { kind: 'acct', sub: 'bills' };
  var items = []; var backfill = []; var skipped = [];
  var totals = { loads: 0, weight_lb: 0, estimate_cents: 0, sold_weight_lb: 0, sold_estimate_cents: 0, missing: 0, not_linked: 0, review: 0 };
  var receipts = new Map();
  ((result && result.receipts) || []).forEach(function (row) {
    if (!row || !row.receipt_id) { return; }
    var id = JSON.stringify([row.source || '', String(row.receipt_id)]);
    var previous = receipts.get(id);
    if (!previous) { receipts.set(id, { row: row, conflict: false }); }
    else if (JSON.stringify(previous.row) !== JSON.stringify(row)) { previous.conflict = true; }
  });
  receipts.forEach(function (entry) {
    var row = entry.row;
    var fkey = String(row.source || '') + '|' + String(row.receipt_id);
    var fact = facts[fkey] || {};
    var date = day(fact.date);
    var old = !!(from && date && date < from);
    var shares = Array.isArray(row.shares) ? row.shares : [];
    function skip(reason) { skipped.push({ key: row.key, source: String(row.source || ''), receipt_id: String(row.receipt_id), state: 'cannot_assess', reason: reason }); }
    var reason = entry.conflict ? 'conflicting_receipt_identity' : !row.source ? 'missing_receipt_identity' : unreadableReason(row, shares);
    if (reason) { skip(reason); return; }
    var lb = 0, cents = 0, soldLb = 0, soldCents = 0, total = 0; var releases = new Set();
    shares.forEach(function (s) {
      if (s.exempt) { return; }
      total += s.source_scanned_weight_lb;
      var w = s.remaining_estimate_weight_lb; var c = s.remaining_estimate_cents;
      if (!(w > 0)) { return; }
      lb += w; cents += c;
      if (s.disposition === 'sold') { soldLb += w; soldCents += c; if (s.release_number) { releases.add(s.release_number); } }
    });
    if (!(lb > 0.0001)) { return; }
    if (old && !(soldLb > 0)) { return; }
    var search = searches[fkey] || {};
    if (search.authorized !== true) { skip('candidate_search_not_authorized'); return; }
    if (!Array.isArray(cand[fkey])) { skip('candidate_search_not_supplied'); return; }
    if (cand[fkey].some(function (b) { return !b || !String(b.bill_id || '').trim(); })) { skip('invalid_candidate_evidence'); return; }
    var maybe = cand[fkey];
    var state = maybe.length ? 'bill_not_linked' : search.complete === true ? 'bill_missing' : 'bill_review';
    var part = shares.some(function (s) { return !s.exempt && num(s.covered_weight_lb) > 0; });
    var name = 'Load ' + row.receipt_id + (fact.reference ? ' (ref ' + fact.reference + ')' : '');
    var kind = fact.bonded === true ? 'bonded' : fact.bonded === false ? 'non-bonded' : '';
    var rel = Array.from(releases).sort();
    var where = [date ? 'received ' + date : 'receipt date not known', kind].filter(function (x) { return !!x; }).join(', ');
    var maybeWords = maybe.slice(0, 4).map(function (b) { return String(b.bill_number || b.bill_id) + (b.vendor ? ' (' + b.vendor + ')' : ''); }).join(', ') + (maybe.length > 4 ? ' and ' + (maybe.length - 4) + ' more' : '');
    var head = name + ' - ' + where + ': ' + lbWords(lb) + (part ? ' of ' + lbWords(total) + ' is not covered by the bill on it' : ' has no trucking bill linked') + '.';
    var found = state === 'bill_not_linked' ? ' ' + (maybe.length === 1 ? 'A bill that may be for this load is entered but not linked: ' : maybe.length + ' bills that may be for this load are entered but not linked: ') + maybeWords + '.'
      : state === 'bill_missing' ? ' No bill for it was found in the complete authorized candidate search.'
      : ' No ' + (part ? 'other ' : '') + "bill carrying this load's references was found among the entered bills. That is not proof that none exists: it may be entered under another reference.";
    var issue = head + ' Profit is using the estimate (' + usd(cents) + ') instead.' + found
      + (soldLb > 0 ? ' ' + usd(soldCents) + ' of the estimate is already inside shipped order' + (rel.length === 1 ? ' ' : 's ') + rel.slice(0, 6).join(', ') + (rel.length > 6 ? ' and ' + (rel.length - 6) + ' more' : '') + '.' : ' None of it has shipped yet.');
    var issuePlain = head + found + (soldLb > 0 ? ' Some of it has already shipped to customers.' : ' None of it has shipped yet.');
    var refWords = fact.reference ? ' (reference ' + fact.reference + ')' : '';
    var item = { group: old ? INBOUND_BILL_BACKFILL : INBOUND_BILL_TASK, key: (old ? INBOUND_BILL_BACKFILL : INBOUND_BILL_TASK) + ':' + String(row.source || '') + ':' + row.receipt_id,
      state: state, priority: soldLb > 0 ? 'high' : 'normal',
      title: name + (state === 'bill_not_linked' ? ' - bill not linked to this load' : part ? ' - bill covers only part' : state === 'bill_review' ? ' - no trucking bill linked' : ' - no trucking bill'),
      issue: issue, issue_plain: issuePlain,
      steps: state === 'bill_not_linked'
        ? ['Press Go resolve - Bills opens.', 'Open the bill named here and check it is for this load.', 'Link it to load ' + row.receipt_id + '. When the whole load is covered it leaves this list.']
        : state === 'bill_review'
        ? ['Press Go resolve - Bills opens.', "Search Bills for the trucker's bill for this load" + refWords + '. If it is entered under another reference, correct the reference on the bill.',
          "If it is not entered, enter it now with this load's reference.", 'When the bill is linked to load ' + row.receipt_id + ' and covers all of it, the load leaves this list.']
        : ['Press Go resolve - Bills opens.', "Enter the trucker's bill for this load.", 'Link the bill to load ' + row.receipt_id + '. When the whole load is covered it leaves this list.'],
      todo: (state === 'bill_not_linked' ? 'Link the trucking bill to load ' : state === 'bill_review' ? 'Find or enter the trucking bill for load ' : 'Enter and link the trucking bill for load ') + row.receipt_id + (state === 'bill_review' ? refWords : '') + '.',
      detail: [where, lbWords(lb) + ' without a bill'].join(' / '), amount: usd(cents) + ' estimate',
      age: null, chip: soldLb > 0 ? 'in shipped orders' : null, stuck: soldLb > 0, target: target,
      receipt: { source: String(row.source || ''), id: String(row.receipt_id), date: date || null, bonded: fact.bonded === undefined ? null : fact.bonded, reference: fact.reference ? String(fact.reference) : null },
      candidate_bills: maybe.map(function (b) { return { bill_id: b.bill_id, bill_number: b.bill_number || null, vendor: b.vendor || null }; }),
      weight_lb: lb, estimate_cents: cents, sold_weight_lb: soldLb, sold_estimate_cents: soldCents, releases: rel };
    if (old) { backfill.push(item); return; }
    items.push(item);
    totals.loads++; totals.weight_lb += lb; totals.estimate_cents += cents; totals.sold_weight_lb += soldLb; totals.sold_estimate_cents += soldCents;
    if (state === 'bill_missing') { totals.missing++; } else if (state === 'bill_review') { totals.review++; } else { totals.not_linked++; }
  });
  var order = function (a, b) {
    return (b.sold_estimate_cents - a.sold_estimate_cents) || (b.estimate_cents - a.estimate_cents)
      || String(a.receipt.date || '9999').localeCompare(String(b.receipt.date || '9999')) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  };
  items.sort(order); backfill.sort(order);
  skipped.sort(function (a, b) { return JSON.stringify([a.source, a.receipt_id]).localeCompare(JSON.stringify([b.source, b.receipt_id])); });
  return { items: items, backfill: backfill, skipped: skipped, totals: totals };
}
