// RTM Wires — a wire set up BEFORE the bank line: which RTM bank line is it? (Max, 6 Dec 2026: "create the wire there and select
// the exact ones and the amount, and then you will look for those bank feeds, and you'll automatically connect it when the bank
// feed appears for it").
//
// Pure, no IO. The same rules as the other wires in the Hub:
//   • amount: the wire's total (bill portions + RTM fee) to the cent, or up to $100 more — the extra charge rule of Nov 12;
//   • date: the line dated NEAREST the wire date, from four months before it until today (Max 3 Dec, ABL);
//   • a line whose words name a vendor of the wire beats one that does not;
//   • it never guesses: two lines equally near, or a line another waiting RTM wire could also be → a person picks with one click.
// SWC-safe: var + string concatenation.

export var EXTRA_MAX_CENTS = 10000;   // $100
export var LOOK_BACK_DAYS = 120;      // four months
// Max 7 Dec 2026: "create it and then click on send ... the second sign off sends it out ... it looks for the wire for the next 7
// days ... it looks for the vendor, it looks for the amount, and it matches up the closest one". A wire signed off (sent) is looked
// for from the day before it was sent (or its wire date, if earlier) to 7 days after; the line naming the vendor wins, then the
// closest amount, then the nearest date. Wires from before this rule (no sign-off) keep the four-month look-back.
export var SENT_WINDOW_DAYS = 7;
export function sentDay(plan) { return plan && plan.signoff_at ? dayNum(String(plan.signoff_at).substring(0, 10)) : null; }
// sent more than 7 days ago and still no line → a person looks (the screen then shows wider candidates)
export function sentOverdue(plan, today) { var sd = sentDay(plan), td = dayNum(today); return sd != null && td != null && td > sd + SENT_WINDOW_DAYS; }

var GENERIC = { INC: 1, LLC: 1, LTD: 1, CORP: 1, CORPORATION: 1, COMPANY: 1, CO: 1, THE: 1, AND: 1, GROUP: 1, INTERNATIONAL: 1,
  TRADING: 1, LOGISTICS: 1, SERVICES: 1, SERVICE: 1, USA: 1, AMERICA: 1, BANK: 1, WIRE: 1, TRANSFER: 1, ONLINE: 1, DOMESTIC: 1 };

export function cents(v) { var n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : null; }

function dayNum(iso) { var t = Date.parse(String(iso || '').substring(0, 10) + 'T00:00:00Z'); return Number.isFinite(t) ? Math.round(t / 86400000) : null; }

export function lineDate(line) { return String((line && (line.posted_date || line.date)) || '').substring(0, 10); }

// the words of a vendor name that can identify it in a bank description (4+ letters, not a generic word)
export function vendorWords(name) {
  return (String(name || '').toUpperCase().match(/[A-Z]+/g) || []).filter(function (w) { return w.length >= 4 && !GENERIC[w]; });
}

export function lineNamesVendor(line, vendorNames) {
  var text = ' ' + (String((line && line.name) || '') + ' ' + String((line && line.merchant_name) || '')).toUpperCase().replace(/[^A-Z]+/g, ' ') + ' ';
  return (vendorNames || []).some(function (v) { return vendorWords(v).some(function (w) { return text.indexOf(' ' + w + ' ') >= 0; }); });
}

export function planWantCents(plan) { return (cents(plan.bills_total) || 0) + (cents(plan.bank_fee) || 0); }

// the RTM money-out lines that fit this wire (amount + date window), nearest first
export function planCandidates(plan, lines, today, taken, opts) {
  var want = planWantCents(plan);
  var wd = dayNum(plan.wire_date), td = dayNum(today);
  var cur = String(plan.currency || 'USD').toUpperCase();
  var used = taken || {};
  if (!want || wd == null || td == null) { return []; }
  var sd = opts && opts.wide ? null : sentDay(plan);
  var lo = sd != null ? Math.min(wd, sd) - 1 : wd - LOOK_BACK_DAYS;
  var hi = sd != null ? Math.min(td, sd + SENT_WINDOW_DAYS) : td;
  var ref = sd != null ? sd : wd;
  return (lines || []).filter(function (l) {
    if (!l || used[l.id] || l.pending === true || l.review_status === 'duplicate' || l.transfer_group_id || l.matched_invoice_id) { return false; }
    if (l.direction && l.direction !== 'out') { return false; }
    if (String(l.iso_currency || 'USD').toUpperCase() !== cur) { return false; }
    var c = cents(l.amount_abs), d = dayNum(lineDate(l));
    return c != null && d != null && c >= want && c <= want + EXTRA_MAX_CENTS && d >= lo && d <= hi;
  }).map(function (l) {
    return { id: l.id, date: lineDate(l), amount: Number(l.amount_abs), extra: (cents(l.amount_abs) - want) / 100,
      text: String(l.merchant_name || l.name || ''), names_vendor: lineNamesVendor(l, plan.vendors), away: Math.abs(dayNum(lineDate(l)) - ref) };
  }).sort(function (a, b) { return (b.names_vendor ? 1 : 0) - (a.names_vendor ? 1 : 0) || a.extra - b.extra || a.away - b.away || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0); });
}

// → for every waiting wire: { plan_id, decision: 'auto' | 'person' | 'none', line_id, extra, candidates, why }
export function decideRtmWirePlans(plans, lines, today, taken) {
  var waiting = (plans || []).filter(function (p) { return p && p.status === 'waiting'; });
  var cands = {}, fitsPlans = {};
  waiting.forEach(function (p) {
    cands[p.id] = planCandidates(p, lines, today, taken);
    cands[p.id].forEach(function (c) { (fitsPlans[c.id] = fitsPlans[c.id] || []).push(p.id); });
  });
  return waiting.map(function (p) {
    var list = cands[p.id];
    var out = { plan_id: p.id, decision: 'none', line_id: null, extra: 0, candidates: list, why: '' };
    if (!list.length) { out.why = sentOverdue(p, today) ? 'No RTM bank line in the 7 days after this wire was sent — check with the bank, or link its line by hand below.' : 'No RTM bank line for this amount yet.'; out.overdue = sentOverdue(p, today); return out; }
    var pool = list[0].names_vendor ? list.filter(function (c) { return c.names_vendor; }) : list;
    var best = pool[0];
    if (pool.length > 1 && pool[1].away === best.away && pool[1].extra === best.extra) { out.decision = 'person'; out.why = 'Two RTM bank lines fit equally well (same amount, equally near the date) — pick the right one.'; return out; }
    if ((fitsPlans[best.id] || []).length > 1) { out.decision = 'person'; out.why = 'Another waiting RTM wire is for the same amount — pick the right line for each.'; return out; }
    out.decision = 'auto'; out.line_id = best.id; out.extra = best.extra;
    out.why = best.extra > 0 ? 'Found in the RTM bank with an extra charge of $' + best.extra.toFixed(2) + '.' : 'Found in the RTM bank.';
    return out;
  });
}
