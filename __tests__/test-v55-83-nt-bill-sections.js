// NexTrade bills in their own section of Bills, Category → Vendor (Max, 3 Dec 2026). Runs the REAL pure helpers
// (nextrade-bill-sections, wire-bill-tree presetPickMany) and source checks of the screen wiring (they do not prove behaviour in a browser).
// The vendor names below are every vendor name on a live Nextrade bill, read from the Hub database on 3 Dec 2026 (read-only).
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var S = require(path.join(root, 'src/lib/nextrade-bill-sections.js'));
var WT = require(path.join(root, 'src/lib/wire-bill-tree.js'));

console.log('── vendor folding (display only) on the live names');
function fam(n) { return S.vendorFamily(n).label; }
var intuit = ['INTUIT 34120526 TAX', 'INTUIT 09399173 TAX', 'INTUIT 85391311 TAX', 'INTUIT 45530268 TAX', 'INTUIT 36772455 TAX', 'INTUIT 04980343 PAYROLL', 'INTUIT 08003943 PAYROLL', 'INTUIT 06524138 PAYROLL', 'Intuit', 'QuickBooks Intuit Online', 'INTUIT *QBooks Online CL.INTUIT.COMCA'];
check('every Intuit tax / payroll / QuickBooks name is one vendor “Intuit” (Max: “you don’t need one grouping for each different number”)', intuit.every(function (n) { return fam(n) === 'Intuit'; }), intuit.map(fam));
var amazon = ['Amazon', 'Amazon Prime', 'AMAZON MKTPL*5A6XF8XX1 Amzn.com/billWA', 'AMAZON MKTPL*J942K0IT3 Amzn.com/billWA', 'AMAZON RETA* MW75777K3 WWW.AMAZON.COWA'];
check('every Amazon name is one vendor “Amazon”', amazon.every(function (n) { return fam(n) === 'Amazon'; }), amazon.map(fam));
check('Nationwide, CPS Energy, San Antonio Hauling, Circle K, NexTrade, Texas Workforce: each one group', fam('NMI*NATIONWIDE') === 'Nationwide' && fam('Nationwide') === 'Nationwide' && fam('CPSENERGY EZPAY WEB') === 'CPS Energy' && fam('CPS Energy') === 'CPS Energy' && fam('WCI*SAN ANTONIO HAULIN') === fam('WM - San Antonio Hauling') && fam('CIRCLEK #2740103') === 'Circle K' && fam('NEXTRADEINDUSTRI ACH TRANS') === 'NexTrade Industries' && fam('ORIG CO NAME:TXWORKFORCECOMM ORIG ID:2146000320 DESC DATE:260610 CO ENTRY DESCR:DEBIT SEC:CCD TRACE#:021000022181752 EED') === 'Texas Workforce Commission');
check('checks by number stay one group (Max: “Keep them grouped”), labelled as payee unknown, never as one vendor (Codex finding 3)', ['CHECK 9865', 'CHECK 9853', 'CHECK 9867', 'CHECK #9857'].every(function (n) { return fam(n) === 'Checks — payee not on the bank line'; }) && fam('CHECKPOINT SYSTEMS') === 'CHECKPOINT SYSTEMS');
// Codex finding 2: bounded aliases
check('look-alike names are NOT folded: Intuitive Logistics ≠ Intuit, Amazonas Freight ≠ Amazon, Spectrum Brands Supply ≠ Spectrum, Nationwide Movers LLC ≠ Nationwide, HEB Plumbing ≠ H-E-B', fam('Intuitive Logistics') === 'Intuitive Logistics' && fam('INTUITIVE LOGISTICS INC') === 'INTUITIVE LOGISTICS INC' && fam('Amazonas Freight') === 'Amazonas Freight' && fam('AMAZONAS FREIGHT LLC') === 'AMAZONAS FREIGHT LLC' && fam('Spectrum Brands Supply') !== 'Spectrum' && fam('Nationwide Movers LLC') !== 'Nationwide' && fam('HEB Plumbing') !== 'H-E-B', [fam('Intuitive Logistics'), fam('Amazonas Freight'), fam('Spectrum Brands Supply'), fam('Nationwide Movers LLC'), fam('HEB Plumbing')]);
// Codex finding 5: prototype names never throw or borrow Object's properties
var protoOk = true; var protoCats = null;
try { protoCats = S.groupNextradeSection([{ id: 'c1', category: 'constructor', vendor_name: 'constructor', record_status: 'active', open: 1, total_amount: 1 }, { id: 'c2', category: '__proto__', vendor_name: '__proto__', record_status: 'active', open: 2, total_amount: 2 }, { id: 'c3', category: 'toString', vendor_name: 'hasOwnProperty', record_status: 'active', open: 3, total_amount: 3 }], {}, ''); } catch (eP) { protoOk = false; }
check('categories / vendors named constructor, __proto__, toString, hasOwnProperty: no crash, each its own group with a text label and its own total', protoOk && protoCats.length === 3 && protoCats.every(function (c) { return typeof c.label === 'string' && c.vendors.length === 1 && typeof c.vendors[0].label === 'string' && c.count === 1; }) && protoCats.map(function (c) { return c.total_cents; }).sort().join() === '100,200,300', protoCats);
check('a wire line becomes “Wire to <account holder>”', fam('ONLINE DOMESTIC WIRE TRANSFER VIA: BK OF NYC/021000018 A/C: UNION PROPERTY OPERATIONS NRE VII RICHARDSON TX 75081 US REF') === 'Wire to Union Property Operations NRE VII Richardson' && fam('ONLINE DOMESTIC WIRE TRANSFER VIA: PNCBANK NJ/031207607 A/C: KTC INTERNATIONAL ENTERPRISES LLC 08540 NJ 08540 US REF: BA') === 'Wire to KTC International Enterprises LLC', [fam('ONLINE DOMESTIC WIRE TRANSFER VIA: PNCBANK NJ/031207607 A/C: KTC INTERNATIONAL ENTERPRISES LLC 08540 NJ 08540 US REF: BA')]);
// Codex 3 Dec: conservative — nothing outside the named aliases is merged by a guess
check('unrelated payees are NOT merged (no blind prefix / number stripping)', fam('SQ *JOES CAFE') !== fam('SQ *BOBS DINER') && fam('STORE 123 MAIN') !== fam('STORE 456 ELM') && fam('ANALYSIS FEES') !== fam('MAINTENANCE FEE') && fam('Office Depot') === 'Office Depot');
check('capitals and extra spaces alone do not split a vendor; an empty name is “(no vendor)”', S.vendorFamily('Office  Depot').key === S.vendorFamily('OFFICE DEPOT').key && fam('') === '(no vendor)' && fam(null) === '(no vendor)');

console.log('── KTC / NexTrade split and Category → Vendor groups');
var bills = [
  { id: 'k1', vendor_name: 'Road Trucker', category: 'freight', total_amount: 100, paid: 0, open: 100, record_status: 'active' },
  { id: 'n1', nextrade_bill: true, vendor_name: 'INTUIT 34120526 TAX', category: 'taxes', total_amount: 504.81, paid: 0, open: 504.81, due_date: '2026-10-31', record_status: 'active', validation_status: 'validated' },
  { id: 'n2', nextrade_bill: true, vendor_name: 'INTUIT 04980343 PAYROLL', category: 'taxes', total_amount: 2959.27, paid: 959.27, open: 2000, due_date: '2026-12-31', record_status: 'active' },
  { id: 'n3', nextrade_bill: true, vendor_name: 'CHECK 9865', category: 'taxes', total_amount: 3028.78, paid: 3028.78, open: 0, record_status: 'active' },
  { id: 'n4', nextrade_bill: true, vendor_name: 'AMAZON MKTPL*5A6XF8XX1 Amzn.com/billWA', category: 'office_supplies', total_amount: 99.78, paid: 0, open: 99.78, record_status: 'active', validation_status: 'validated' },
  { id: 'n5', nextrade_bill: true, vendor_name: 'Amazon', category: 'office_supplies', total_amount: 50, paid: 0, open: 50, record_status: 'void' },
  { id: 'n6', nextrade_bill: true, vendor_name: 'H-E-B', category: 'office_supplies', total_amount: 20, paid: 0, open: 20, record_status: 'active', disputed: true },
  { id: 'n7', nextrade_bill: true, vendor_name: 'Spectrum', category: '', total_amount: 193.8, paid: 0, open: 193.8, record_status: 'active' },
  { id: 'n8', nextrade_bill: true, vendor_name: 'Warehouse staff (Nextrade payroll)', category: 'payroll', payroll_reasons: ['Nextrade payroll line'], total_amount: 2000, paid: 0, open: 2000, record_status: 'active' },
  { id: 'n9', nextrade_bill: true, vendor_name: 'SAT ASIAN SEAFOOD', category: 'food_entertainment', total_amount: 59.96, paid: 0, open: 59.96, record_status: 'active' }
];
var sp = S.splitKtcNextrade(bills);
check('split: KTC = bills without the server mark; NexTrade = nextrade_bill true (only true counts)', sp.ktc.map(function (b) { return b.id; }).join() === 'k1' && sp.nextrade.length === 9 && S.splitKtcNextrade([{ id: 'x', nextrade_bill: 'yes' }]).ktc.length === 1);
var labels = { taxes: 'Taxes', office_supplies: 'Office supplies', food_entertainment: 'Food & entertainment', payroll: 'Payroll' };
var cats = S.groupNextradeSection(sp.nextrade, labels, '2026-11-15');
check('categories: Payroll first, then A → Z by label, Uncategorized last', cats.map(function (c) { return c.label; }).join(' | ') === 'Payroll | Food & entertainment | Office supplies | Taxes | Uncategorized', cats.map(function (c) { return c.label; }));
var tax = cats.filter(function (c) { return c.key === 'taxes'; })[0];
check('Taxes → vendors Checks, Intuit (two Intuit names in one sub-group, both names kept for display)', tax.vendors.map(function (v) { return v.label; }).join() === 'Checks — payee not on the bank line,Intuit' && tax.vendors[1].names.length === 2 && tax.vendors[1].count === 2);
check('Taxes totals in cents: total 6492.86, paid 3988.05, open 2504.81, 2 open, 1 late (due 10-31 < 11-15)', tax.total_cents === 649286 && tax.paid_cents === 398805 && tax.open_cents === 250481 && tax.open_count === 2 && tax.late === 1, tax);
var off = cats.filter(function (c) { return c.key === 'office_supplies'; })[0];
var amz = off.vendors.filter(function (v) { return v.label === 'Amazon'; })[0];
check('a voided bill is listed but adds nothing (Amazon: 2 bills, open only the active 99.78)', amz.count === 2 && amz.open_cents === 9978 && amz.total_cents === 9978);
check('a bill with no category goes to “Uncategorized”', cats[cats.length - 1].key === S.NO_CATEGORY_KEY && cats[cats.length - 1].bills[0].id === 'n7');
check('payroll bills (server-marked, super admin only) are one Payroll category', cats[0].key === S.PAYROLL_KEY && cats[0].payroll === true && cats[0].bills[0].id === 'n8');
check('an unknown category key shows as words', S.groupNextradeSection([{ id: 'z', category: 'bank_charges', vendor_name: 'X', record_status: 'active', open: 1, total_amount: 1 }], {}, '')[0].label === 'Bank Charges');

console.log('── Pay ▸ on a group');
check('payable = open AND validated (Max 3 Dec: only validated bills payable as wired; ABN covers Nextrade bills): not disputed, not void, amount not hidden', S.payableIds(off.bills).join() === 'n4' && S.payableIds(tax.bills).join() === 'n1' && S.payableIds([{ id: 'p', record_status: 'active', open: 5, payroll_restricted: true, validation_status: 'validated' }]).length === 0);
check('unvalidated open bills are counted as waiting, never payable (Taxes: n2; Office: none — the disputed and void ones do not count)', S.waitingValidation(tax.bills) === 1 && S.waitingValidation(off.bills) === 0 && S.payableIds(tax.bills).indexOf('n2') < 0);
var wireBills = [
  { id: 'n1', nextrade_bill: true, vendor_name: 'INTUIT 34120526 TAX', open: 504.81, validation_status: 'validated' },
  { id: 'n2', nextrade_bill: true, vendor_name: 'INTUIT 04980343 PAYROLL', open: 2000, validation_status: 'validated' },
  { id: 'n3', nextrade_bill: true, vendor_name: 'Amazon', open: 50, validation_status: 'pending' },
  { id: 'o1', vendor_name: 'Ordinary', open: 10, validation_status: 'pending' }
];
var pm = WT.presetPickMany({}, wireBills, ['n1', 'n2', 'n1', 'gone', 'o1', 'n3']);
check('presetPickMany ticks each Nextrade bill for its open amount, once', pm.picks.n1 === '504.81' && pm.picks.n2 === '2000' && pm.ticked.length === 2 && pm.total === 2504.81, pm);
check('bills it cannot tick are reported with the reason (not on the wire list; unvalidated — ordinary AND Nextrade, ABN), never ticked', pm.skipped.length === 3 && pm.picks.gone === undefined && pm.picks.o1 === undefined && pm.picks.n3 === undefined && /not in the list/.test(pm.skipped[0].why) && /validating/.test(pm.skipped[1].why) && /validating/.test(pm.skipped[2].why), pm.skipped);
check('existing picks are kept; nothing given → nothing ticked', WT.presetPickMany({ x: '5' }, wireBills, ['n1']).picks.x === '5' && WT.presetPickMany({}, wireBills, []).ticked.length === 0);
// Codex finding 4: a bill already ticked for part of its balance (5 of 80) keeps 5, and the message total says 5, not 80
var part = WT.presetPickMany({ n2: '5' }, [{ id: 'n2', nextrade_bill: true, vendor_name: 'Intuit', open: 80, validation_status: 'validated' }, { id: 'n1', nextrade_bill: true, vendor_name: 'Intuit', open: 20, validation_status: 'validated' }], ['n2', 'n1']);
check('the announced total is the sum of what is ACTUALLY selected: kept partial 5 + new 20 = 25 (not 80 + 20)', part.picks.n2 === '5' && part.picks.n1 === '20' && part.total === 25, part);
var commaPick = WT.presetPickMany({ n2: '1,000.00' }, [{ id: 'n2', nextrade_bill: true, vendor_name: 'Intuit', open: 2500, validation_status: 'validated' }, { id: 'n1', nextrade_bill: true, vendor_name: 'Intuit', open: 20, validation_status: 'validated' }], ['n2', 'n1']);
check('a kept amount typed with a comma (1,000.00) counts as 1000, like the wire screen totals: 1000 + 20 = 1020 (Codex 18:20)', commaPick.picks.n2 === '1,000.00' && commaPick.total === 1020 && WT.groupTotals([{ id: 'n2', open: 2500, validation_status: 'validated' }], { n2: '1,000.00' }).pay === 1000, commaPick);
// Codex finding 1: an older open_bills answer never fills a newer editor (same payee) or another payee's editor
var edNow = { kind: 'affiliate', payee: 'NextTrade Industries', presetBills: ['n1'] };
check('bills answer: only the newest request for the payee still open is accepted (older same-payee seq 1 < latest 2 → dropped; payee switched → dropped; no editor → dropped)', WT.isCurrentBillsReply(edNow, 'affiliate', 'NextTrade Industries', 2, 2) === true && WT.isCurrentBillsReply(edNow, 'affiliate', 'NextTrade Industries', 1, 2) === false && WT.isCurrentBillsReply({ kind: 'service_provider', payee: 'RTM Capital' }, 'affiliate', 'NextTrade Industries', 2, 2) === false && WT.isCurrentBillsReply(null, 'affiliate', 'NextTrade Industries', 1, 1) === false);
// the race Codex reproduced: old answer (bill open 40) arrives after the new one (open 80) → the editor keeps 80
(function () {
  var latest = 0; var ed = { kind: 'affiliate', payee: 'NextTrade Industries', picks: {}, presetBills: ['n9'] };
  function reply(seq, bills) { if (!WT.isCurrentBillsReply(ed, 'affiliate', 'NextTrade Industries', seq, latest)) { return; } var pm2 = WT.presetPickMany(ed.picks, bills, ed.presetBills || []); ed = Object.assign({}, ed, { bills: bills, picks: pm2.picks, presetBills: null }); }
  var s1 = ++latest; var s2 = ++latest; // request 1 (before the group Pay), then request 2 (the group Pay)
  reply(s2, [{ id: 'n9', nextrade_bill: true, open: 80, validation_status: 'validated' }]);
  reply(s1, [{ id: 'n9', nextrade_bill: true, open: 40, validation_status: 'validated' }]);
  check('reproduced race: the newer answer ticks 80; the older answer (40) arriving later changes nothing', ed.picks.n9 === '80' && ed.bills[0].open === 80, ed);
})();

console.log('── screen wiring (source checks)');
var bt = read('src/components/BillsTab.jsx');
check('BillsTab: two sections (KTC bills / NexTrade bills), only once the Hub has a NexTrade bill', /sectionHead\('ktc', 'KTC bills'/.test(bt) && /sectionHead\('nt', 'NexTrade bills'/.test(bt) && /if \(!hasNt\) \{/.test(bt));
check('BillsTab: KTC vendor groups are built from the KTC bills only; NexTrade is Category → Vendor → the same billRow', /groupByVendor\(ktcShown,/.test(bt) && /groupNextradeSection\(splitNt\.nextrade, catLabelOf, TODAY\)/.test(bt) && /v\.bills\.forEach\(function \(b4\) \{ out\.push\(billRow\(b4\)\)/.test(bt));
check('BillsTab: group Pay ▸ sends bill_ids on the existing NextTrade wire event; never pays', /bill_ids: ids, selected_bills: selected, group_label: label/.test(bt) && /NEXTRADE_OPEN_WIRE_EVENT/.test(bt));
check('BillsTab: NexTrade bills use the normal validation cell (no “not required” wording since ABN); group Pay shows the unvalidated count, never ticks them', bt.indexOf('VALIDATION NOT REQUIRED') < 0 && bt.indexOf('var ids = payableIds(list); var waiting = waitingValidation(list);') > 0 && /awaiting validation/.test(bt));
var wp = read('src/components/WirePackagesPanel.jsx');
check('WirePackagesPanel: a preset ticks only eligible scoped bills and says which could not be ticked', wp.includes('presetPickMany(nx.picks, bills, e.scope)') && wp.includes('presetBills: scope') && wp.includes('result.skipped') && wp.includes('could not be ticked'));
check('WirePackagesPanel: every open_bills request gets a sequence number and the answer goes through isCurrentBillsReply; changing payee clears presetBills / presetLabel too (Codex finding 1)', wp.indexOf('var seq = ++billsSeq.current;') > 0 && wp.indexOf('if (!isCurrentBillsReply(e, kind, payee, seq, billsSeq.current))') > 0 && wp.indexOf('presetBill: null, presetBills: null, presetLabel: "", presetMsg: null') > 0);
var toggled = Object.assign(Object.create(null), {}); toggled['__proto__'] = true; toggled.constructor = true;
check('open/closed state is a null-prototype dictionary in BillsTab and the 🟦 panel, so a category or vendor key named __proto__ / constructor opens and closes like any other (Codex 18:42)', bt.indexOf('function nullDict() { return Object.create(null); }') > 0 && bt.indexOf('var sNo = useState(nullDict);') > 0 && bt.indexOf('var sSc = useState(nullDict);') > 0 && bt.indexOf('Object.assign(Object.create(null), openNt)') > 0 && bt.indexOf('Object.assign(Object.create(null), shutSec)') > 0 && read('src/components/NextradeBillsPanel.jsx').indexOf('Object.assign(Object.create(null), openG)') > 0 && Object.prototype.hasOwnProperty.call(toggled, '__proto__') && toggled['__proto__'] === true && toggled.constructor === true);
check('billsSeq is declared inside WirePackagesPanel (the component whose loadBills uses it), not inside ValidateInline (Codex 18:42 P1)', (function () { var w = read('src/components/WirePackagesPanel.jsx'); var d = w.indexOf('var billsSeq = useRef(0);'); var vi = w.indexOf('function ValidateInline('); var wp = w.indexOf('export default function WirePackagesPanel('); var next = w.indexOf('\nfunction ', wp + 10); return d > wp && (next < 0 || d < next) && !(d > vi && d < w.indexOf('\nfunction ', vi + 10)) && w.split('var billsSeq = useRef(0);').length === 2; })());
var at = read('src/components/AccountingTab.jsx');
check('AccountingTab: the wire event accepts bill_ids (one bill still works)', /bill_ids: ids\.length \? ids : null/.test(at) && /if \(!d\.bill_id && !ids\.length\) \{ return; \}/.test(at));
var np = read('src/components/NextradeBillsPanel.jsx');
check('🟦 Nextrade bills panel: vendor sub-groups inside each category, owed sums leave hidden payroll out', /vendorsOf\(g\)/.test(np) && /rowOwedCents\(r\)/.test(np) && /payroll_restricted\) \{ if \(st === 'owed'\) \{ v\.hidden/.test(np));
var lib = read('src/lib/nextrade-bill-sections.js');
check('lib is server-safe style: no let/const, arrows, template literals or optional chaining', !/\b(let|const)\s/.test(lib) && !/=>/.test(lib) && lib.indexOf('`') < 0 && !/\?\./.test(lib));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
