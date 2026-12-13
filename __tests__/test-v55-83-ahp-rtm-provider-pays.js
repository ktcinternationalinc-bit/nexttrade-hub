// v55.83-AHP — Max 13 Dec 2026: "Any payment that RTM makes, it's going to be deducted from ... the professional fees directly ... prior to
// June 1st 2026 ... But if they do ... connect the wires to the actual bills, then that takes precedent" · "we don't double count anywhere".
// RTM's own payments before 1 June 2026 become KTC's costs by the category on RTM's line, in the Internal view AND Profitability (one shared
// calculation); bills linked to RTM win; own accounts, refunds and uncategorised lines are never counted; NextTrade = a vendor (Max:
// "They are vendor payments. That's it."). Made-up data only.
var fs = require('fs');
var path = require('path');
require('../node_modules/sucrase/register');
var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
var RP = require('../src/lib/rtm-provider-pays.js');
var PT = require('../src/lib/paid-through-blocks.js');
var TR = require('../src/lib/tax-pack-reports.js');
function r2(x) { return Math.round(x * 100) / 100; }
function L(id, date, amount, cat, name, extra) { return Object.assign({ id: id, date: date, posted_date: date, amount_abs: amount, direction: 'out', name: name || 'FIXTURE WIRE A/C: FIXTURE PAYEE ' + id, merchant_name: null, pending: false, review_status: 'unreviewed', company_category: cat, transfer_group_id: null }, extra || {}); }
var LINES = [
  L('r1', '2025-03-11', 1200, 'trucking', 'FIXTURE WIRE A/C: FIXTURE TRUCKER'),
  L('r2', '2025-03-05', 5000, 'vendor_payment', 'FIXTURE WIRE A/C: FIXTURE MILLS'),
  L('r3', '2025-03-06', 700, 'freight_forwarder'),
  L('r4', '2025-03-07', 2000, 'vendor_payment', 'ONLINE TRANSFER TO *0001'),
  L('r5', '2025-03-07', 300, 'vendor_payment', 'TRANSFER TO XXXXX5111'),
  L('r6', '2025-03-08', 900, 'vendor_payment', 'FIXTURE WIRE A/C: NEXTRADE INDUSTRIES, LLC'),
  L('r6b', '2025-03-08', 90, 'vendor_payment', 'ONLINE TRANSFER TO *0002'),
  L('r7', '2025-03-08', 100, 'refund'),
  L('r8', '2025-03-09', 50, null),
  L('r9', '2026-06-02', 400, 'trucking'),
  L('r10', '2025-03-09', 999, 'vendor_payment', null, { direction: 'in' }),
  L('r11', '2025-03-09', 77, 'vendor_payment', null, { pending: true }),
  L('r12', '2025-03-10', 25, 'maintenance', 'MONTHLY SERVICE FEE'),
  L('r13', '2025-02-20', 600, 'vendor_payment'),
  L('r14', '2025-03-12', 40, 'own_transfer', 'Payment to Fixture card ending in 9999'),
  L('r15', '2025-03-12', 60, 'vendor_payment', 'ONLINE TRANSFER TO FIXTURE KTC INTERNATIONAL ENTERPRISES LLC'),
  L('r16', '2025-03-13', 30, 'vendor_payment', null, { transfer_group_id: 'g1' }),
  L('r17', '2025-03-13', 11, 'vendor_payment', null, { review_status: 'duplicate' })
];
var OWN = ['0001', '111'];

console.log('1. which RTM payments are KTC’s costs (before 1 June 2026)');
var hub = RP.rtmProviderPays(LINES, { own: OWN, names: 'hub', catLabels: { trucking: 'Trucking', vendor_payment: 'Vendor payment', shipping: 'Shipping' } });
var ids = hub.pays.map(function (p) { return p.id; }).sort();
check('counted: vendors (NextTrade too), trucker, forwarder, maintenance (and the Feb vendor) — nothing else', JSON.stringify(ids) === JSON.stringify(['r1', 'r12', 'r13', 'r2', 'r3', 'r6', 'r6b']), ids);
var byId = {}; hub.pays.forEach(function (p) { byId[p.id] = p; });
check('RTM’s categories → the Hub’s: freight forwarder = Shipping, maintenance = its own key', byId.r3.key === 'shipping' && byId.r3.label === 'Shipping' && byId.r12.key === 'rtm_maintenance' && byId.r12.label === 'Repairs & Maintenance', [byId.r3, byId.r12]);
check('vendor payment is a cost of goods', byId.r2.key === 'vendor_payment' && byId.r2.kind === 'cogs');
check('KTC’s / RTM’s own account (by its ending, 4 or 3 digits, or by name) is never a cost', hub.left.own.count === 3 && r2(hub.left.own.total) === 2360, hub.left);
check('RTM’s payments to NextTrade are vendor payments (Max 13 Dec)', byId.r6.key === 'vendor_payment' && byId.r6b.key === 'vendor_payment' && !hub.left.related, [byId.r6, hub.left]);
check('refunds and own transfers are not spending', hub.left.not_spending.count === 2 && r2(hub.left.not_spending.total) === 140, hub.left);
check('a line with no category stays Professional fees', hub.left.no_category.count === 1 && hub.left.no_category.total === 50, hub.left);
check('from 1 June 2026 on, RTM’s payments are not used (bills only)', !byId.r9 && RP.RTM_PROVIDER_PAYS_UNTIL === '2026-06-01');
check('money in, pending, a duplicate and an own-transfer pair are never counted', !byId.r10 && !byId.r11 && !byId.r17 && !byId.r16);
var ktc = RP.rtmProviderPays(LINES, { own: OWN, names: 'ktc' });
var kb = {}; ktc.pays.forEach(function (p) { kb[p.id] = p; });
check('the Internal view uses KTC’s own account names', kb.r2.label === 'COST OF GOODS SOLD' && kb.r3.label === 'Shipping Freight Forwarder' && kb.r1.label === 'Trucking' && kb.r12.label === 'Repairs & Maintenance' && kb.r2.key === 'rtmpay:COST OF GOODS SOLD', [kb.r2, kb.r3]);
check('bank charges and bank fees go to the same KTC account', RP.RTM_PAY_MAP.bank_charges.ktc === RP.RTM_PAY_MAP.bank_fees.ktc && RP.RTM_PAY_MAP.consulting_workers.ktc === 'Consulting Expense');
check('the not-counted totals can be limited to the dates asked', RP.rtmProviderPays(LINES, { own: OWN, from: '2025-04-01', to: '2025-04-30' }).left.own.count === 0);
check('account endings are read from bank texts', JSON.stringify(RP.accountEndingsOf('TO *1234 and XXXXX5678 and CHK ...9012 and card ending in 3456')) === JSON.stringify(['1234', '5678', '9012', '3456']));
check('KTC’s Wave bank and card names give their endings', JSON.stringify(RP.endingsOfAccountNames([{ account_name: 'FIXTURE CHECKING (101)', account_type: 'Cash and Bank' }, { account_name: 'FIXTURE CHECKING ...2345', account_type: 'Cash and Bank' }, { account_name: 'FIXTURE VISA (6789)', account_type: 'Credit Card' }, { account_name: 'Sales (111)', account_type: 'Income' }])) === JSON.stringify(['101', '2345', '6789']));

console.log('2. bills win — never counted twice');
var m = RP.rtmPaysAfterBills([{ id: 'p1', amount: 1200, date: '2025-03-10', key: 'trucking' }], hub.pays);
check('a bill of the same amount within 20 days stands for that RTM payment: the payment is not counted', m.matched.r1 === 'p1' && m.use.r1 === 0, m);
var far = RP.rtmPaysAfterBills([{ id: 'p1', amount: 1200, date: '2025-05-10', key: 'trucking' }], hub.pays);
check('a bill too far away matches nothing: it is taken off RTM’s payments of its category instead (never both)', !far.matched.r1 && far.offset.r1 === 1200 && far.use.r1 === 0, far);
var off = RP.rtmPaysAfterBills([{ id: 'p2', amount: 450, date: '2025-02-25', key: 'vendor_payment' }], hub.pays);
check('an unmatched bill comes off the nearest RTM payment of its category, never below zero', off.offset.r13 === 450 && off.use.r13 === 150 && off.use.r2 === 5000, off);
var big = RP.rtmPaysAfterBills([{ id: 'p3', amount: 99999, date: '2025-03-05', key: 'vendor_payment' }], hub.pays);
check('a bill bigger than all of RTM’s payments takes them all to zero — no minus', Object.keys(big.use).every(function (k) { return big.use[k] === 0; }), big.use);
var after = RP.rtmPaysAfterBills([{ id: 'p4', amount: 1200, date: '2026-06-05', key: 'trucking' }], hub.pays);
check('bills from 1 June 2026 do not touch RTM’s earlier payments', after.use.r1 === 1200 && !after.matched.r1);

console.log('3. Profitability: the shared calculation (buildPaidThroughBlocks)');
var parties = [{ name: 'RTM Capital', kind: 'service_provider', remainder_label: 'RTM service fee (payments − covered bills)' }];
var sends = [{ id: 's1', date: '2025-03-01', amount: 10000, classification: 'professional_fees', payer: 'RTM Capital', marked: true, who: 'RTM ••0003' }];
var pays = [{ id: 'p1', bill_id: 'b1', amount: 1200, paid_date: '2025-03-10', method: 'rtm' }, { id: 'p2', bill_id: 'b2', amount: 450, paid_date: '2025-02-25', method: 'rtm' }];
var bills = { b1: { vendor_name: 'Fixture Trucker', bill_number: 'F-1', category: 'trucking', paid_via: 'RTM Capital' }, b2: { vendor_name: 'Fixture Mills', bill_number: 'F-2', category: 'vendor_payment', paid_via: 'RTM Capital' } };
var labels = { trucking: 'Trucking', vendor_payment: 'Vendor payment', shipping: 'Shipping', professional_fees: 'Professional fees' };
function blockOf(from, to, prov) {
  return PT.buildPaidThroughBlocks({ parties: parties, lines: sends, pays: pays, billById: bills, historicalPayerByPayment: {}, requests: [], catLabels: labels, kindOf: function (k) { return k === 'vendor_payment' ? 'cogs' : 'expense'; },
    from: from, to: to, splits: {}, refunds: {}, profKey: 'professional_fees', providerPays: prov })[0];
}
var before = blockOf('2025-03-01', '2025-03-31', []);
check('without RTM’s payments: exactly as before (the bill only)', before.allocations_total === 1200 && before.remainder_other === 8800 && !before.rtm_paid_total, before);
var mar = blockOf('2025-03-01', '2025-03-31', hub.pays);
var cat = {}; mar.allocations_by_cat.forEach(function (c) { cat[c.key] = c.total; });
check('March: the bill (1,200 trucking) + RTM’s own payments (5,990 vendor incl. NextTrade, 700 shipping, 25 maintenance); the matched RTM payment is not counted again',
  cat.trucking === 1200 && cat.vendor_payment === 5990 && cat.shipping === 700 && cat.rtm_maintenance === 25 && mar.allocations_total === 7915 && mar.rtm_paid_total === 6715 && mar.rtm_paid_matched === 1, mar.allocations_by_cat);
check('Professional fees = sent − everything put in a category (10,000 − 7,915)', mar.remainder_other === 2085 && PT.remainderRows(mar)[0].label === 'RTM — provisional Professional Fees' && PT.remainderRows(mar)[0].total === 2085, PT.remainderRows(mar));
check('every RTM payment counted has its own line (payee, “RTM payment”)', mar.rows.filter(function (r) { return r.rtm_line; }).length === 5 && mar.rows.some(function (r) { return r.rtm_line === 'r2' && r.ref === 'RTM payment' && /FIXTURE MILLS/.test(r.who); }), mar.rows);
var feb = blockOf('2025-02-01', '2025-02-28', hub.pays);
check('February: the 450 bill + the 150 left of RTM’s 600 payment (the bill comes off it): 600 in all, not 1,050', feb.allocations_total === 600 && feb.rtm_paid_total === 150 && feb.rtm_paid_offset === 450, feb);
check('more paid than sent in a month: “RTM paid ahead”, never a negative fee', PT.remainderRows(feb)[0].total === -600 && /RTM paid ahead/.test(PT.remainderRows(feb)[0].label), PT.remainderRows(feb));
var year = blockOf('2025-01-01', '2025-12-31', hub.pays);
check('the whole year: sent 10,000 = categories 8,515 + fees 1,485 — every dollar once', year.allocations_total === 8515 && year.remainder_other === 1485 && r2(year.allocations_total + year.remainder_other) === 10000, year);
var nx = PT.buildPaidThroughBlocks({ parties: [{ name: 'NextTrade Industries', kind: 'affiliate' }], lines: [], pays: [], billById: {}, requests: [], from: '2025-01-01', to: '2025-12-31', providerPays: hub.pays });
check('RTM’s payments never land on another company’s block', nx.every(function (b) { return !b.rtm_paid_total; }));

console.log('4. Internal view (Tax portal): KTC’s own account names');
var moved = { wave: { accounts: { 'Professional Fees': { amount_minor: 1000000, lines: 1, debit_minor: 1000000, credit_minor: 0 } }, list: [{ date: '2025-03-01', amount_minor: 1000000, mask: '0003' }], sends: 1, sent_minor: 1000000 } };
var expCats = [{ key: 'trucking', label: 'Trucking', kind: 'expense' }, { key: 'vendor_payment', label: 'Vendor payment', kind: 'cogs' }, { key: 'professional_fees', label: 'Professional fees', kind: 'expense' }];
var blk = TR.internalBlock({ moved: moved, parties: parties, pays: pays, billById: bills, historicalPayerByPayment: {}, cats: expCats, from: '2025-03-01', to: '2025-03-31', providerPays: ktc.pays });
var parts = [{ source: 'wave', rows: [{ source: 'wave', account: 'COST OF GOODS SOLD', group: 'cogs', amount_minor: 5000000 }, { source: 'wave', account: 'Professional Fees', group: 'expense', amount_minor: 1000000 }] }];
var ip = TR.internalParts(parts, moved, blk);
var rows = ip.parts.filter(function (p) { return p.source === TR.INTERNAL_SOURCE; })[0].rows;
var acc = {}; rows.forEach(function (r) { acc[r.account] = r.amount_minor; });
check('RTM’s vendor payments go INTO KTC’s own “COST OF GOODS SOLD” line (same name: merged)', acc['COST OF GOODS SOLD'] === 599000, acc);
check('a KTC account that does not exist gets its own line', acc['Shipping Freight Forwarder (paid via RTM)'] === 70000 && acc['Repairs & Maintenance (paid via RTM)'] === 2500, acc);
check('Professional Fees left = sent − bills − RTM’s payments (10,000 − 7,915)', acc['RTM — provisional Professional Fees'] === 208500 && ip.sent_minor === 1000000 && ip.covered_minor + ip.remainder_minor === ip.sent_minor, [acc, ip.sent_minor, ip.covered_minor]);
check('bills and RTM’s payments are counted apart', ip.bills === 1 && ip.rtm_paid_count === 5 && ip.rtm_paid_minor === 671500 && ip.rtm_paid_matched === 1, ip);
var sm = TR.internalSummary(moved, ip);
check('the notes say RTM’s payments are used before 1 Jun 2026, that bills win, and the bridge adds up',
  sm.notes.some(function (n) { return /Before 1 Jun 2026, RTM’s own payments/.test(n); }) && sm.notes.some(function (n) { return /bills win/.test(n); }) && sm.notes.some(function (n) { return /paid by RTM \(bills and RTM’s own payments\)/.test(n); }), sm.notes);
check('the not-counted lines are named in one sentence', /own accounts: 3 lines, \$2,360\.00/.test(TR.rtmLeftWords(hub.left)) && !/NextTrade/.test(TR.rtmLeftWords(hub.left)) && /no category/.test(TR.rtmLeftWords(hub.left)) && TR.rtmLeftWords({}) === '');
var lines = TR.internalBillLines(blk, ip, true);
check('an RTM payment’s line says “Paid by RTM” with the payee — not a bill', lines.some(function (l) { return l.ref === 'RTM payment' && /Paid by RTM/.test(l.description) && l.bank === 'RTM' && !l.bill_number; }) && lines.some(function (l) { return l.ref === 'Bill F-1'; }), lines);

console.log('5. wired in: Tax portal + Profitability read the same lines, read-only');
var srv = read('src/lib/tax-pack-server.js'); var tp = read('src/app/api/accounting/tax-pack/route.js'); var br = read('src/app/api/accounting/bills/route.js');
check('one loader: RTM’s bank lines + own accounts from the Hub (no account numbers typed in the code)', /export async function rtmProviderPayInputs\(db, names, catLabels, from, to\)/.test(srv) && /bankLines\(db, 'rtm', '2000-01-01', '2026-05-31'\)/.test(srv) && !/related/.test(read('src/lib/rtm-provider-pays.js').replace(/^\/\/.*$/gm, '')));
check('the rule file has no real account numbers in it', !/'\d{4}'/.test(read('src/lib/rtm-provider-pays.js').replace(/'2026-06-01'/g, '')));
check('Internal view: KTC names, only when the dates start before 1 June 2026', /from < RTM_PROVIDER_PAYS_UNTIL \? await rtmProviderPayInputs\(db, 'ktc', null, from, to\)/.test(tp) && /providerPays: rp\.pays/.test(tp) && /rtmLeftWords\(br\.rp\.left\)/.test(tp));
check('Profitability: Hub categories, the same loader, given to the shared calculation', /rtmProviderPayInputs\(ptRawDb, 'hub', catLabels, pFrom, pTo\)/.test(br) && /nextradeBillIds: nextradeChargeBillIds, providerPays: ptProv\.pays \}\);/.test(br) && /total_out: totOut, rtm_paid_note: ptRtmPaidNote,/.test(br));
check('Profitability’s minus line also says “RTM paid ahead”', /RTM paid ahead — paid from money KTC sent earlier/.test(read('src/lib/pnl-expenses.js')));
var badge = (read('src/app/page.jsx').match(/v55\.83-[A-Z]+(?=<\/span>)/) || [''])[0];
check('badge AHP or later', /^v55\.83-AH[P-Z]$/.test(badge), badge);
check('What’s New explains it', /v55\.83-AHP/.test(read('src/components/WhatsNewWidget.jsx')));
console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
