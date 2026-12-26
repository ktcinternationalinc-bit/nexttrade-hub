// My day — "Out of the ordinary" for the super admin (try-out, 5 Dec 2026; Max: "My Day ... super admin ... show me things that
// are weird"). PURE: it only re-groups what /api/super-admin/watch already returns (its findings + its flagged bills) into
// plain-language cards. It reads nothing, saves nothing and decides nothing new — every line on a card IS a watch finding or a
// watch flagged bill, unchanged. US (bills + invoices, USD) and Egypt (Egypt invoices) are kept apart, never mixed or summed together.

export var MYDAY_PERIODS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']];

var SEV_RANK = { high: 0, medium: 1, low: 2 };

function txt(x) { return String(x == null ? '' : x).trim(); }
function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
function dayOf(s) { var m = /^(\d{4}-\d{2}-\d{2})/.exec(txt(s)); return m ? m[1] : ''; }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

// one plain sentence per kind of finding (n = how many). Unknown kinds fall back to the watch's own title.
var PLAIN = {
  // v55.83-AKM — shipments in a wrong status (order-status-watch.js), Max 26 Dec 2026
  'order:late_not_shipped': function (n) { return plural(n, 'shipment is', 'shipments are') + ' past the load date, but not marked Shipped'; },
  'order:not_in_process': function (n) { return plural(n, 'shipment has', 'shipments have') + ' a load date, but ' + (n === 1 ? 'is' : 'are') + ' not in Shipping In Process'; },
  'order:no_load_date': function (n) { return plural(n, 'shipment is', 'shipments are') + ' in Shipping In Process without a load date'; },
  'bill:overpaid': function (n) { return plural(n, 'bill was', 'bills were') + ' paid MORE than the bill total'; },
  'bill:paid_unvalidated': function (n) { return plural(n, 'bill was', 'bills were') + ' paid but never validated'; },
  'bill:new_vendor_big': function (n) { return plural(n, 'new vendor', 'new vendors') + ' got one big payment ($10,000 or more)'; },
  'bill:paid_before_bill': function (n) { return plural(n, 'bill was', 'bills were') + ' paid more than 45 days before the bill date'; },
  'bill:amount_high': function (n) { return plural(n, 'bill is', 'bills are') + ' far above that vendor\'s usual amount'; },
  'bill:amount_low': function (n) { return plural(n, 'bill is', 'bills are') + ' far below that vendor\'s usual amount'; },
  'bill:same_amount': function (n) { return plural(n, 'pair', 'pairs') + ' of bills from one vendor with the same amount, close together'; },
  'invoice:bank_details': function (n) { return plural(n, 'invoice prints', 'invoices print') + ' bank details seen almost nowhere else'; },
  'invoice:overpaid': function (n) { return plural(n, 'invoice was', 'invoices were') + ' paid more than the invoice total'; },
  'invoice:zero_total': function (n) { return plural(n, 'invoice has', 'invoices have') + ' a zero or negative total'; },
  'invoice:lines_vs_total': function (n) { return plural(n, 'invoice total does', 'invoice totals do') + ' not equal the lines'; },
  'invoice:qty_x_price': function (n) { return plural(n, 'invoice line has', 'invoice lines have') + ' quantity × price ≠ line total'; },
  'invoice:price_low': function (n) { return plural(n, 'invoice line is', 'invoice lines are') + ' priced well BELOW that customer\'s usual'; },
  'invoice:price_high': function (n) { return plural(n, 'invoice line is', 'invoice lines are') + ' priced well above that customer\'s usual'; },
  'invoice:amount_high': function (n) { return plural(n, 'invoice is', 'invoices are') + ' far above that customer\'s usual amount'; },
  'invoice:amount_low': function (n) { return plural(n, 'invoice is', 'invoices are') + ' far below that customer\'s usual amount'; },
  'invoice:same_amount': function (n) { return plural(n, 'pair', 'pairs') + ' of invoices for one customer with the same amount, close together'; },
  'invoice:no_release': function (n) { return plural(n, 'invoice has', 'invoices have') + ' no release # (that customer\'s usually do)'; },
  'egypt_invoice:overpaid': function (n) { return plural(n, 'Egypt invoice', 'Egypt invoices') + ' collected more than the invoice total'; },
  'egypt_invoice:amount_high': function (n) { return plural(n, 'Egypt invoice is', 'Egypt invoices are') + ' far above that customer\'s usual amount'; },
  'egypt_invoice:amount_low': function (n) { return plural(n, 'Egypt invoice is', 'Egypt invoices are') + ' far below that customer\'s usual amount'; },
  'egypt_invoice:same_amount': function (n) { return plural(n, 'pair', 'pairs') + ' of Egypt invoices for one customer with the same amount, close together'; }
};
export function plainTitle(area, kind, n, fallback) {
  var f = PLAIN[area + ':' + kind];
  return f ? f(n) : n + ' × ' + txt(fallback || kind);
}

// first day still inside the period ('' = no limit)
export function periodStart(period, today) {
  if (!period || period === 'all') { return ''; }
  var days = parseInt(period, 10); var t = Date.parse(dayOf(today));
  if (!isFinite(days) || !isFinite(t)) { return ''; }
  return new Date(t - days * 86400000).toISOString().slice(0, 10);
}
function inPeriod(date, start) { if (!start) { return true; } var d = dayOf(date); return !!d && d >= start; }

var FLAG_WORD = { price_at_import: 'price check at import', price_now: 'price check now', price_resolved: 'price problem resolved by a note', price_resolution_cleared: 'price note cleared',
  duplicate_warning: 'possible duplicate', duplicate_dismissed: 'duplicate warning dismissed', reader_problem: 'file reading trouble', disputed: 'disputed', validation_reopened: 'validation reopened', order_override: 'validated without the Warehouse order', agreed_reduction: 'amount lowered (vendor agreed)' };
var MONEY = function (x) { var n = Math.round(num(x) * 100) / 100; return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

// The /watch "3rd audit" default (flagged by a price check at any time AND money paid on it), as one card.
export function flaggedPaidItems(flaggedBills) {
  return (flaggedBills || []).filter(function (b) { return b && b.price_flag_ever === true && (b.pay_state === 'paid' || b.pay_state === 'part_paid'); })
    .map(function (b) {
      return { area: 'bill', severity: 'high', kind: 'flagged_paid', id: b.id, who: txt(b.vendor), ref: txt(b.bill_number), date: b.last_paid || b.bill_date || '', amount: num(b.paid),
        title: 'Flagged, then paid', detail: 'Paid ' + MONEY(b.paid) + ' of ' + MONEY(b.total) + '. Flags: ' + (b.kinds || []).map(function (k) { return FLAG_WORD[k] || k; }).join(', ') + '.' +
          (b.validated_by_name ? ' Validated by ' + b.validated_by_name + '.' : (b.validation_status === 'validated' ? '' : ' Not validated.')) };
    });
}

// Max 8 Dec 2026 ("need a clear button for each listing so I can confirm or remove ... and they can remain in a confirmed grouping"):
// one stable key per line; the super admin's choice (confirmed / removed) is kept by the watch route in hub_audit_log and comes back
// with the list as data.decisions = { key: { decision, at, by_name, note } }. A confirmed line leaves its card and is listed under
// ✓ Confirmed; a removed line is hidden (listed under Removed, never deleted). Undo puts it back.
export function findingKey(f) {
  var F = f || {};
  return [txt(F.area), txt(F.kind), F.id == null ? '' : String(F.id), txt(F.ref), dayOf(F.date), F.amount == null ? '' : num(F.amount).toFixed(2)].join('|').substring(0, 300);
}
// audit rows (oldest first) → the latest choice per key; 'undo' clears it
export function latestDecisions(rows, userNames) {
  var out = {}; var names = userNames || {};
  (rows || []).forEach(function (r) {
    var d = (r && r.details) || {}; var k = txt(r && r.entity_id);
    if (!k) { return; }
    if (d.decision === 'undo') { delete out[k]; return; }
    if (d.decision === 'confirmed' || d.decision === 'removed') { out[k] = { decision: d.decision, at: r.created_at || null, by_name: names[r.actor_id] || null, note: txt(d.note) }; }
  });
  return out;
}

// data = the /api/super-admin/watch answer; period = '7' | '30' | '90' | 'all'; today = 'YYYY-MM-DD'
// → { US: [card], EG: [card], sev: { high, medium, low } (lines still open), start, confirmed: { US: [line], EG: [line] }, removed: { US, EG } }
// card = { key, business, area, kind, severity, title, count, total, items }
export function mydayCards(data, period, today) {
  var start = periodStart(period, today);
  var D = data || {};
  var findings = (D.findings || []).filter(function (f) { return f && inPeriod(f.date, start); });
  var flagged = flaggedPaidItems(D.flagged_bills).filter(function (f) { return inPeriod(f.date, start); });
  var decisions = D.decisions || {};
  var done = { confirmed: { US: [], EG: [] }, removed: { US: [], EG: [] } };
  var groups = {}; var order = [];
  function add(f) {
    var k = findingKey(f); var dec = decisions[k];
    if (dec && (dec.decision === 'confirmed' || dec.decision === 'removed')) { done[dec.decision][f.area === 'egypt_invoice' ? 'EG' : 'US'].push(Object.assign({}, f, { _key: k, _dec: dec })); return; }
    f = Object.assign({}, f, { _key: k });
    var key = f.area + ':' + f.kind;
    if (!groups[key]) { groups[key] = { key: key, business: f.area === 'egypt_invoice' ? 'EG' : 'US', area: f.area, kind: f.kind, severity: f.severity, firstTitle: f.title, items: [] }; order.push(key); }
    var g = groups[key]; g.items.push(f);
    if (SEV_RANK[f.severity] < SEV_RANK[g.severity]) { g.severity = f.severity; }
  }
  flagged.forEach(add); findings.forEach(add);
  var out = { US: [], EG: [], sev: { high: 0, medium: 0, low: 0 }, start: start, confirmed: done.confirmed, removed: done.removed };
  ['confirmed', 'removed'].forEach(function (w) { ['US', 'EG'].forEach(function (b) { done[w][b].sort(function (x, y) { return String((y._dec && y._dec.at) || '').localeCompare(String((x._dec && x._dec.at) || '')); }); }); });
  order.forEach(function (key) {
    var g = groups[key]; var n = g.items.length;
    g.items.sort(function (a, b) { return (SEV_RANK[a.severity] - SEV_RANK[b.severity]) || dayOf(b.date).localeCompare(dayOf(a.date)); });
    g.items.forEach(function (f) { out.sev[f.severity] = (out.sev[f.severity] || 0) + 1; });
    var total = Math.round(g.items.reduce(function (s, f) { return s + num(f.amount); }, 0) * 100) / 100;
    var title = g.kind === 'flagged_paid' ? plural(n, 'bill', 'bills') + ' flagged by the Hub\'s price check ' + (n === 1 ? 'was' : 'were') + ' paid anyway' : plainTitle(g.area, g.kind, n, g.firstTitle);
    out[g.business].push({ key: key, business: g.business, area: g.area, kind: g.kind, severity: g.severity, title: title, count: n, total: total, items: g.items });
  });
  ['US', 'EG'].forEach(function (b) { out[b].sort(function (x, y) { return (SEV_RANK[x.severity] - SEV_RANK[y.severity]) || (y.count - x.count); }); });
  return out;
}
