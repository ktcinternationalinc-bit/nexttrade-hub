// NEXTRADE BILLS IN THEIR OWN SECTION, CATEGORY → VENDOR (Max, 3 Dec 2026: "I need the next trade bills to be separated from all the
// other bills, so they're grouped in a separate section ... you'll have the KTC, and then there'll be a separate section for the next
// trade" · "There might be Intuit, and then there'll be several numbers, and then there's tax. I want them all grouped together" ·
// "group the stuff ... under food and entertainment, under taxes ... so we can see them all together, and we can make payments all at
// once, or we can make them as groups" · "groupings under category. And then when you click under the categories, you have them grouped
// by the individual types. Like office supplies, you'll have Amazon ... separate subgroupings underneath office supplies").
// Pure (browser + server, no imports, var only): it only ARRANGES the bills the screen already has. No amount and no vendor name is
// changed — the folded vendor ("Intuit" for "INTUIT 34120526 TAX") is a display group only; every bill row still shows its own name.
// Totals are plain sums in whole cents of ACTIVE bills (a voided bill is listed but adds nothing), the same as bill-groups.js.

function cents(x) { return Math.round((Number(x) || 0) * 100); }

// Bank-descriptor names folded into one vendor. Tested against every vendor name on a live Nextrade bill on 3 Dec 2026.
// Codex 3 Dec finding 2: every alias is BOUNDED to the descriptor's own shape (anchored at the start, followed by a space, "*", a reference
// or the end) — "Intuitive Logistics" is not Intuit and "Amazonas Freight" is not Amazon. Order matters: the first match wins.
var FAMILIES = [
  { key: 'intuit', label: 'Intuit', re: /^(intuit(\s|\*|$)|quick\s*books\s+intuit(\s|$))/i },
  { key: 'amazon', label: 'Amazon', re: /^(amazon(\s|\*|\.com|$)|amzn(\s|\*|\.|$))/i },
  { key: 'nationwide', label: 'Nationwide', re: /^(nmi\*\s*)?nationwide$/i },
  { key: 'cps energy', label: 'CPS Energy', re: /^cps\s*energy(\s|$)/i },
  { key: 'san antonio hauling', label: 'San Antonio Hauling (WM)', re: /^(wci\*\s*san antonio haulin|wm - san antonio hauling)/i },
  { key: 'spectrum', label: 'Spectrum', re: /^spectrum$/i },
  { key: 'circle k', label: 'Circle K', re: /^circle\s*k(\s*#\s*\d+)?$/i },
  { key: 'h-e-b', label: 'H-E-B', re: /^h-?e-?b$/i },
  { key: 'texas workforce commission', label: 'Texas Workforce Commission', re: /^orig co name:\s*txworkforcecomm\s/i },
  { key: 'nextrade industries', label: 'NexTrade Industries', re: /^(nextradeindustri\s|next\s*trade\s+industries(\s|$))/i },
  // Max 3 Dec: "Keep them grouped". Codex 3 Dec finding 3: the bank line does not say who a check paid, so the group says so — it is
  // not one vendor. Each check is still its own bill row (own number, own amount, ticked on its own).
  { key: 'checks', label: 'Checks — payee not on the bank line', re: /^check\s*#?\s*\d+$/i }
];

var KEEP_CAPS = /^(KTC|LLC|INC|LP|LTD|NA|USA|II|III|IV|VI|VII|VIII|IX|NRE)$/;
function titleWords(s) {
  return String(s).split(' ').map(function (w) {
    var bare = w.replace(/[^A-Za-z]/g, '');
    if (KEEP_CAPS.test(bare.toUpperCase())) { return w.toUpperCase(); }
    return w.toLowerCase().replace(/(^|[^a-z'])([a-z])/g, function (m, a, c) { return a + c.toUpperCase(); });
  }).join(' ');
}

// { key, label } of the vendor group a bill's vendor name belongs to.
export function vendorFamily(name) {
  var raw = String(name === null || name === undefined ? '' : name).replace(/\s+/g, ' ').trim();
  if (!raw) { return { key: '(no vendor)', label: '(no vendor)' }; }
  for (var i = 0; i < FAMILIES.length; i++) { if (FAMILIES[i].re.test(raw)) { return { key: FAMILIES[i].key, label: FAMILIES[i].label }; } }
  // Codex 3 Dec: conservative — only the named aliases above and two named bank formats below fold names together. Anything else is its
  // own group under its own name (only capitals / extra spaces are ignored), so unrelated payees are never merged by a guess.
  // ACH: "ORIG CO NAME:TXWORKFORCECOMM ORIG ID:2146000320 ..." → the originating company named in the line
  var ach = /^ORIG CO NAME:\s*(.+?)\s+ORIG ID:/i.exec(raw);
  if (ach) { return { key: 'ach ' + ach[1].toLowerCase(), label: ach[1] }; }
  // Wire: "ONLINE DOMESTIC WIRE TRANSFER VIA: ... A/C: UNION PROPERTY OPERATIONS NRE VII RICHARDSON TX 75081 US REF..." → the account holder
  var wire = /^ONLINE (DOMESTIC|INTERNATIONAL) WIRE TRANSFER\b/i.test(raw) ? /A\/C:\s*(.+)$/i.exec(raw) : null;
  if (wire) {
    var words = wire[1].split(' '); var keep = [];
    for (var w = 0; w < words.length; w++) { if (/\d/.test(words[w]) || /^(REF|US)\b/i.test(words[w])) { break; } keep.push(words[w]); }
    var to = keep.join(' ').replace(/\s+[A-Z]{2}$/, '').trim(); // drop a trailing state code (TX, NJ, …)
    if (to) { return { key: 'wire to ' + to.toLowerCase(), label: 'Wire to ' + titleWords(to) }; }
  }
  return { key: raw.toLowerCase(), label: raw };
}

export function isNextradeBill(b) { return !!b && b.nextrade_bill === true; }

// The Bills list in two: the KTC bills (everything else) and the Nextrade bills (server-marked nextrade_bill: true).
export function splitKtcNextrade(bills) {
  var ktc = []; var nt = [];
  (bills || []).forEach(function (b) { if (isNextradeBill(b)) { nt.push(b); } else { ktc.push(b); } });
  return { ktc: ktc, nextrade: nt };
}

function isPayroll(b) { return Array.isArray(b && b.payroll_reasons) && b.payroll_reasons.length > 0; }
function emptyTotals(o) { o.count = 0; o.total_cents = 0; o.paid_cents = 0; o.open_cents = 0; o.open_count = 0; o.late = 0; return o; }
function addBill(o, b, today) {
  o.count += 1;
  if (!b || b.record_status !== 'active') { return; }
  o.total_cents += cents(b.total_amount); o.paid_cents += cents(b.paid); o.open_cents += cents(b.open);
  if (Number(b.open) > 0.005) { o.open_count += 1; if (b.due_date && today && b.due_date < today) { o.late += 1; } }
}
export var NO_CATEGORY_KEY = '__none';
export var PAYROLL_KEY = '__payroll';

// Category → vendor groups for the Nextrade section. catLabelOf = { key: label } (the Bills screen's own labels).
// Payroll first (bills the server marked as payroll, super admin only), then categories A → Z by label, the no-category group last.
// Inside a category the vendor groups are A → Z; each keeps its bills in the order given (so sort first, then group).
// Each category / vendor: { key, label, bills, count, total_cents, paid_cents, open_cents, open_count, late }; a vendor also has
// names = the different vendor names on its bills (so "Intuit" shows it holds "INTUIT 34120526 TAX", …).
export function groupNextradeSection(bills, catLabelOf, today) {
  var labels = catLabelOf || {}; var cats = Object.create(null); var order = [];
  function labelOf(k) { return Object.prototype.hasOwnProperty.call(labels, k) && typeof labels[k] === 'string' ? labels[k] : null; }
  (bills || []).forEach(function (b) {
    var pay = isPayroll(b);
    var ck = pay ? PAYROLL_KEY : (String((b && b.category) || '').trim() || NO_CATEGORY_KEY);
    var c = cats[ck];
    if (!c) {
      c = cats[ck] = emptyTotals({ key: ck, label: pay ? 'Payroll' : ck === NO_CATEGORY_KEY ? 'Uncategorized' : (labelOf(ck) || titleWords(ck.replace(/_/g, ' '))), payroll: pay || undefined, bills: [], vendors: [], _v: Object.create(null) });
      order.push(ck);
    }
    c.bills.push(b); addBill(c, b, today);
    var fam = vendorFamily(b && b.vendor_name);
    var v = c._v[fam.key];
    if (!v) { v = c._v[fam.key] = emptyTotals({ key: ck + '|' + fam.key, label: fam.label, names: [], bills: [] }); c.vendors.push(v); }
    v.bills.push(b); addBill(v, b, today);
    var nm = String((b && b.vendor_name) || '').trim();
    if (nm && v.names.indexOf(nm) < 0) { v.names.push(nm); }
  });
  var out = order.map(function (k) { var c = cats[k]; delete c._v; c.vendors.sort(function (a, b) { var x = a.label.toLowerCase(); var y = b.label.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }); return c; });
  return out.sort(function (a, b) {
    if (a.key === PAYROLL_KEY) { return -1; } if (b.key === PAYROLL_KEY) { return 1; }
    if (a.key === NO_CATEGORY_KEY) { return 1; } if (b.key === NO_CATEGORY_KEY) { return -1; }
    var x = String(a.label).toLowerCase(); var y = String(b.label).toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

// An open bill of a group: active, not disputed, something still owed, amount not hidden.
function isOpenBill(b) { return !!b && !!b.id && b.record_status === 'active' && b.disputed !== true && !b.payroll_restricted && Number(b.open) > 0.005; }
// The bills of a group that "Pay ▸" can put on a NextTrade wire: open AND validated (Max 3 Dec: "Only validated bills are to be payable as
// wired"; v55.83-ABN — Nextrade bills included). The wire builder checks again; this only decides what is offered.
export function payableIds(bills) {
  var out = [];
  (bills || []).forEach(function (b) { if (isOpenBill(b) && b.validation_status === 'validated') { out.push(b.id); } });
  return out;
}
// How many open bills of a group are still waiting for validation (shown next to "Pay ▸", never ticked).
export function waitingValidation(bills) {
  var n = 0;
  (bills || []).forEach(function (b) { if (isOpenBill(b) && b.validation_status !== 'validated') { n += 1; } });
  return n;
}
