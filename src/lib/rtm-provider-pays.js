// v55.83-AHP — RTM's own payments as KTC's real costs, before 1 June 2026 (Internal view + Profitability, one rule).
// Max 13 Dec 2026: "Any payment that RTM makes, it's going to be deducted from any of the professional fees directly ... prior to
// June 1st 2026 ... based on what RTM pays, not necessarily linked to the bills" · "when we do start connecting the wires ... to the
// bills, that takes precedence". RTM works only for KTC, so every payment RTM makes to an outside payee is a KTC cost, filed by the
// category put on RTM's bank line (Accounting → RTM → Transactions). Pure: the server reads the lines, this file decides.
//
// Never a cost: money RTM sends to an account of KTC or of RTM (found by the account ending in the bank text, or by name), and the
// categories that are not spending (refund, own transfer, …). A line with no category stays Professional fees until it gets one.
// Bills linked to RTM win: paid-through-blocks matches them first, and an RTM payment a bill stands for is not counted again.

export var RTM_PROVIDER_PAYS_UNTIL = '2026-06-01'; // lines dated BEFORE this day; from it on, bills only (as before)

// RTM's category → the Hub category (Profitability, Period Stats) and KTC's own account name (the Tax portal Internal view).
// Approved by Max 13 Dec 2026 ("Yes ... Then do it"). A category not listed here keeps RTM's own name.
export var RTM_PAY_MAP = {
  vendor_payment: { hub: 'vendor_payment', ktc: 'COST OF GOODS SOLD', label: 'Vendor payment', kind: 'cogs' },
  freight_forwarder: { hub: 'shipping', ktc: 'Shipping Freight Forwarder', label: 'Freight forwarder', kind: 'expense' },
  trucking: { hub: 'trucking', ktc: 'Trucking', label: 'Trucking', kind: 'expense' },
  consulting_workers: { hub: 'consulting', ktc: 'Consulting Expense', label: 'Consulting', kind: 'expense' },
  food_and_entertainment: { hub: 'food_entertainment', ktc: 'Meals and Entertainment', label: 'Food & Entertainment', kind: 'expense' },
  maintenance: { hub: 'rtm_maintenance', ktc: 'Repairs & Maintenance', label: 'Repairs & Maintenance', kind: 'expense' },
  bank_charges: { hub: 'bank_charges', ktc: 'Bank Service Charges', label: 'Bank Charges', kind: 'expense' },
  bank_fees: { hub: 'bank_fee', ktc: 'Bank Service Charges', label: 'Bank fee', kind: 'expense' },
  other_expense: { hub: 'other_expense', ktc: 'Other Expense', label: 'Other expense', kind: 'other_expense' }
};
export var RTM_NOT_SPENDING = { refund: 1, own_transfer: 1, transfer: 1, intercompany_transfer: 1, loan: 1, owner_contribution: 1, customer_payment: 1,
  other_income: 1, interest_income: 1, sales_discounts: 1 };
var OWN_NAMES = /\bKTC\s+INTERNATIONAL\b|\bRTM\s+CAPITAL\b/i;
// RTM's payments to NextTrade are vendor payments like any other (Max 13 Dec 2026: "They are vendor payments. That's it.")

function r2(x) { return Math.round((Number(x) || 0) * 100) / 100; }
function pretty(k) { var s = String(k || '').replace(/_/g, ' ').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Uncategorized'; }

// the account endings a bank text names: "TO *1234", "XXXXX5678", "CHK ...9012", "#3456", "ending in 7890" (made-up examples)
export function accountEndingsOf(text) {
  var out = []; var re = /(?:\*|X{2,}|\.{3}|#|ending in\s+)\s*(\d{4})(?!\d)/gi; var m;
  while ((m = re.exec(String(text || ''))) !== null) { if (out.indexOf(m[1]) < 0) { out.push(m[1]); } }
  return out;
}
// own: endings of KTC's and RTM's own accounts — 4 digits (bank masks), or 3 / 4 digits from KTC's Wave account names "(338)"
export function isOwnAccountText(text, own) {
  if (OWN_NAMES.test(String(text || ''))) { return true; }
  var ends = accountEndingsOf(text); var list = own || [];
  return ends.some(function (e) { return list.some(function (s) { s = String(s || ''); return s.length >= 3 && s.length <= 4 && e.slice(-s.length) === s; }); });
}
// KTC's Wave bank and card account names → their endings ("FIXTURE CHECKING (101)" → "101", "FIXTURE VISA (2345)" → "2345", "FIXTURE CHECKING ...6789" → "6789")
export function endingsOfAccountNames(rows) {
  var out = [];
  (rows || []).forEach(function (a) {
    if (!a || (a.account_type !== 'Cash and Bank' && a.account_type !== 'Credit Card')) { return; }
    var m = /(?:\((\d{3,4})\)|\.{3}\s*(\d{4}))\s*$/.exec(String(a.account_name || '')); var e = m ? m[1] || m[2] : null; if (e && out.indexOf(e) < 0) { out.push(e); }
  });
  return out;
}

// lines: RTM's bank lines (bank_transactions of RTM). opts: { own: [endings], names: 'hub' | 'ktc', catLabels: { hubKey: label }, from, to }
// (from / to only limit the `left` counts; pays are every date, for matching bills)
// → { pays: [{ id, date, amount, key, hub_key, label, kind, who, rtm_category }], left: { own, not_spending, no_category } (count + total each)
export function rtmProviderPays(lines, opts) {
  var o = opts || {}; var ktc = o.names === 'ktc'; var labels = o.catLabels || {};
  var left = { own: { count: 0, total: 0 }, not_spending: { count: 0, total: 0 }, no_category: { count: 0, total: 0 } };
  function leave(k, a, d) { if ((o.from && d < o.from) || (o.to && d > o.to)) { return; } left[k].count++; left[k].total = r2(left[k].total + a); } // counted for the dates asked only
  var pays = [];
  (lines || []).forEach(function (l) {
    if (!l || l.direction !== 'out' || l.pending === true || l.review_status === 'duplicate' || l.transfer_group_id) { return; }
    var date = String(l.posted_date || l.date || '').substring(0, 10);
    if (!date || date >= RTM_PROVIDER_PAYS_UNTIL) { return; }
    var amount = r2(l.amount_abs); if (!(amount > 0)) { return; }
    var text = String(l.name || '') + ' ' + String(l.merchant_name || '');
    var cat = l.company_category ? String(l.company_category) : '';
    if (cat && RTM_NOT_SPENDING[cat]) { leave('not_spending', amount, date); return; }
    if (isOwnAccountText(text, o.own)) { leave('own', amount, date); return; }
    if (!cat) { leave('no_category', amount, date); return; }
    var m = RTM_PAY_MAP[cat]; var hubKey = m ? m.hub : 'rtm_' + cat;
    var label = ktc ? (m ? m.ktc : pretty(cat)) : (labels[hubKey] || (m ? m.label : pretty(cat)));
    pays.push({ id: l.id, date: date, amount: amount, key: ktc ? 'rtmpay:' + label : hubKey, hub_key: hubKey, label: label,
      kind: m ? m.kind : 'expense', who: String(l.merchant_name || l.name || '').trim().substring(0, 120), rtm_category: cat });
  });
  pays.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.id) < String(b.id) ? -1 : 1; });
  return { pays: pays, left: left };
}

function days(a, b) { return Math.abs((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000); }
// bills win. billPays: KTC's bill payments via RTM dated before 1 June 2026 [{ id, amount, date, key }] (every date, not one window);
// providerPays: rtmProviderPays().pays (every date). 1) a bill payment of exactly the same amount within 20 days of an RTM payment
// stands for it (nearest day first): that RTM payment is not counted. 2) a bill payment no RTM payment matches is taken off RTM's
// payments — the same category first, then Vendor payment, then any — nearest day first, never below zero, so nothing counts twice.
// → { use: { rtm line id: amount still counted }, matched: { rtm line id: bill payment id }, offset: { rtm line id: amount taken off } }
export function rtmPaysAfterBills(billPays, providerPays) {
  // A category offset is an accounting adjustment, not a funding link.
  // Never use an earlier year's expense to absorb a later year's payment.
  var sameYear = (p, b) => String(p.date).slice(0,4) === String(b.date).slice(0,4);
  var left = {}; var matched = {}; var offset = {};
  (providerPays || []).forEach(function (p) { left[p.id] = r2(p.amount); });
  var bills = (billPays || []).filter(function (b) { return b && r2(b.amount) > 0 && b.date && String(b.date) < RTM_PROVIDER_PAYS_UNTIL; })
    .slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  var rest = [];
  bills.forEach(function (b) {
    var best = null;
    (providerPays || []).forEach(function (p) {
      if (!sameYear(p,b) || matched[p.id] || Math.abs(r2(p.amount) - r2(b.amount)) > 0.005 || days(p.date, b.date) > 20) { return; }
      if (!best || days(p.date, b.date) < days(best.date, b.date)) { best = p; }
    });
    if (best) { matched[best.id] = b.id; left[best.id] = 0; } else { rest.push(b); }
  });
  rest.forEach(function (b) {
    var need = r2(b.amount);
    [function (p) { return p.hub_key === b.key; }, function (p) { return p.hub_key === 'vendor_payment'; }, function () { return true; }].forEach(function (fits) {
      if (need <= 0) { return; }
      (providerPays || []).filter(function (p) { return sameYear(p,b) && !matched[p.id] && left[p.id] > 0 && fits(p); })
        .sort(function (x, y) { return days(x.date, b.date) - days(y.date, b.date); })
        .forEach(function (p) { if (need <= 0) { return; } var t = r2(Math.min(left[p.id], need)); left[p.id] = r2(left[p.id] - t); need = r2(need - t); offset[p.id] = r2((offset[p.id] || 0) + t); });
    });
  });
  return { use: left, matched: matched, offset: offset };
}
