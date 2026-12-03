// Pallet link (3 Dec 2026, Max: "add the pallet link to the warehouse feed"). The warehouse receipts feed may now say, for every
// scanned pallet, which order it left on. The Hub keeps those eight fields with the receipt; nothing else changes. Figures are made up.
// Rev 2 (Codex, 3 Dec): a pallet with several links is never reduced to one order: single-order fields empty, out_releases lists all.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
console.log('Pallet link in the warehouse receipts feed');
var FS = require(path.join(root, 'src/lib/weight-check-feed-server.js'));
var WS = require(path.join(root, 'src/lib/weight-check-server.js'));
var feedSrc = fs.readFileSync(path.join(root, 'src/lib/weight-check-feed-server.js'), 'utf8');
var cmpSrc = fs.readFileSync(path.join(root, 'src/lib/weight-check.js'), 'utf8');
var LINK = ['out_count', 'out_order_id', 'out_release_number', 'out_status', 'out_shipped_date', 'out_in_house', 'out_draft', 'out_releases'];
var cfg = { source: 'nextrade-live', host: 'nextradeindustries.com' };
function log(id, rid, o) { return Object.assign({ id: id, scan_in_inventory_id: rid, unit: 'W', skew_number: 'W.RU.RU.P.00.01.' + id, product_type: 2, cgt: 16, nt: 2, color: 2, rolls: '01', weight: '680', is_scan_out: 1, created_at: '2026-06-03 17:52:37', updated_at: '2026-06-12 14:45:22' }, o || {}); }
function answer(logs) {
  return { ok: true, source: 'nextrade-live', site: 'nextradeindustries.com', generated_at: '2026-12-03T10:00:00-05:00', mode: 'ids',
    receipts: [{ id: 2063, reference_number: '80209397', log_count: logs.length, item_count: 0, is_bonded_order: 0, receipt_date: '2026-06-02 17:52:37', supplier: { id: 1, name: 'CGT' }, warehouse: { id: 5, name: 'Non-Bonded USA' }, info: {} }],
    logs: logs, items: [], lookups: {}, not_found_ids: [], truncated: false, truncated_ids: [] };
}
var plain = [log(44142, 2063), log(44143, 2063, { is_scan_out: 0 })];
var withLink = [
  log(44142, 2063, { out_count: 1, out_order_id: 1510, out_release_number: '1002-1152', out_status: 'shipped', out_shipped_date: '2026-06-12', out_in_house: 0, out_draft: 0, out_releases: '1002-1152' }),
  log(44143, 2063, { is_scan_out: 0, out_count: 0, out_order_id: null, out_release_number: null, out_status: null, out_shipped_date: null, out_in_house: null, out_draft: null, out_releases: null }),
];

var listed = (/var LOG_FIELDS = \[([^\]]+)\]/.exec(feedSrc) || [, ''])[1];
check('the eight pallet-link fields are on the scan-row allow-list', LINK.every(function (k) { return listed.indexOf("'" + k + "'") >= 0; }), listed);

var a = FS.normaliseAnswer(answer(plain), cfg, 'ids', ['2063']);
var rA = a.receipts[0];
check('an older warehouse (no link sent): the receipt is read whole and no out_ field is invented', a.ok === true && rA.read_complete === true && rA.logs.length === 2 && rA.logs.every(function (l) { return LINK.every(function (k) { return !Object.prototype.hasOwnProperty.call(l, k); }); }), rA.logs);

var b = FS.normaliseAnswer(answer(withLink), cfg, 'ids', ['2063']);
var rB = b.receipts[0]; var l1 = rB.logs[0]; var l2 = rB.logs[1];
check('with the link: pallet 44142 left on release 1002-1152 (order 1510, shipped 2026-06-12, not in-house)', b.ok === true && rB.read_complete === true && l1.out_release_number === '1002-1152' && l1.out_order_id === 1510 && l1.out_status === 'shipped' && l1.out_shipped_date === '2026-06-12' && l1.out_in_house === 0 && l1.out_draft === 0 && l1.out_releases === '1002-1152' && l1.out_count === 1, l1);
check('…and pallet 44143 is still in stock: out_count 0 and the order fields empty', l2.out_count === 0 && l2.out_release_number === null && l2.out_order_id === null, l2);

var amb = FS.normaliseAnswer(answer([log(44142, 2063, { out_count: 2, out_order_id: null, out_release_number: null, out_status: null, out_shipped_date: null, out_in_house: null, out_draft: null, out_releases: '1002-1160 | 1002-1152' })]), cfg, 'ids', ['2063']);
var lA = amb.receipts[0].logs[0];
check('a pallet with two links arrives as ambiguous: out_count 2, no single release or order, both releases listed', lA.out_count === 2 && lA.out_release_number === null && lA.out_order_id === null && lA.out_shipped_date === null && lA.out_releases === '1002-1160 | 1002-1152', lA);

var bad = FS.normaliseAnswer(answer([log(44142, 2063, { out_count: 1, out_release_number: { evil: true }, out_order_id: [1] })]), cfg, 'ids', ['2063']);
check('a link field that arrives as an object or a list is stored empty (same rule as every other field)', bad.receipts[0].logs[0].out_release_number === null && bad.receipts[0].logs[0].out_order_id === null, bad.receipts[0].logs[0]);

var extra = FS.normaliseAnswer(answer([log(44142, 2063, { out_count: 1, out_release_number: '1002-1152', price: '9.99', cgt_price: '1.00', out_customer: 'X' })]), cfg, 'ids', ['2063']);
var keys = Object.keys(extra.receipts[0].logs[0]);
check('nothing beyond the allow-list is kept (a price or customer sent by mistake is dropped)', keys.indexOf('price') < 0 && keys.indexOf('cgt_price') < 0 && keys.indexOf('out_customer') < 0, keys);

var hPlain1 = WS.receiptHash(rA); var hPlain2 = WS.receiptHash(FS.normaliseAnswer(answer(plain), cfg, 'ids', ['2063']).receipts[0]); var hLink = WS.receiptHash(rB);
check('the stored fingerprint is steady without the link, and changes once when the link first arrives (one new version per receipt)', hPlain1 === hPlain2 && hLink !== hPlain1, [hPlain1, hLink]);
var hLink2 = WS.receiptHash(FS.normaliseAnswer(answer(withLink), cfg, 'ids', ['2063']).receipts[0]);
check('…and is steady again while the link stays the same', hLink === hLink2);

check('the weight comparison does not read the link (its fingerprint and every earlier decision are untouched)', !/out_(count|order_id|release_number|status|shipped_date|in_house|draft|releases)/.test(cmpSrc));

console.log('\npallet link feed: ' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
