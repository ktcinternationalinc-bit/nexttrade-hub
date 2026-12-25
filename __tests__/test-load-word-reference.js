// "LOAD 9900112" on a bill is the same load as 9900112 in the warehouse (24 Dec 2026). normRef in lib/weight-check.js reads both sides.
// All numbers and names are made up.
var path = require('path');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var W = require(path.join(root, 'src/lib/weight-check.js'));
var I = require(path.join(root, 'src/lib/inbound-bill-check.js'));
var S = require(path.join(root, 'src/lib/bill-shipment-details.js'));
var bad = 0;
function check(label, ok, extra) { if (!ok) { bad++; } console.log((ok ? '  ✓ ' : '  ✗ FAIL: ') + label + (ok ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 400))); }
function bill(x) { return Object.assign({ id: 'b-1', vendor_name: 'Harbor Haul Logistics LLC', bill_number: 'HH-101', bill_type: 'trucking', shipment_direction: 'inbound', other_reference: null, release_number: null, warehouse_reference: null, record_status: 'active' }, x); }
function receipt(ref, x) { return Object.assign({ id: '501', source: 'nextrade', state: 'present', reference_number: ref, nexpac_bill: null, info: { cgt_reference: null } }, x || {}); }

console.log('A load number written with the word before it');
['LOAD 9900112', 'Load 9900112', 'load: 9900112', 'LOAD# 9900112', 'LOAD NO 9900112', 'Load No. 9900112', 'LOAD NUMBER 9900112', 'LOAD-9900112', 'LOAD9900112', ' load #9900112 '].forEach(function (raw) {
  check('"' + raw + '" reads as 9900112', W.normRef(raw) === '9900112', W.normRef(raw));
  check('"' + raw + '" finds the receipt', W.proposeLinks(bill({ other_reference: raw }), [receipt('9900112')]).candidates.length === 1);
});
check('the receipt may carry the word too', W.proposeLinks(bill({ other_reference: '9900112' }), [receipt('LOAD 9900112')]).candidates.length === 1);
check('both sides with the word, written differently', W.proposeLinks(bill({ other_reference: 'LOAD9900112' }), [receipt('Load # 9900112')]).candidates.length === 1);
check('the bill check asks for the bare number, once', JSON.stringify(I.billLoadReferences(bill({ other_reference: 'LOAD 9900112', release_number: '9900112' })).map(function (r) { return r.norm; })) === '["9900112"]', I.billLoadReferences(bill({ other_reference: 'LOAD 9900112', release_number: '9900112' })));
check('the text the person typed stays as typed', I.billLoadReferences(bill({ other_reference: 'LOAD 9900112' }))[0].raw === 'LOAD 9900112');
check('the Bills list does not show the same load twice', S.shownReference(bill({ other_reference: 'LOAD 9900112', release_number: '9900112' })) === 'LOAD 9900112', S.shownReference(bill({ other_reference: 'LOAD 9900112', release_number: '9900112' })));

console.log('What must not match');
['LOAD 9900112 / 9900113', 'LOAD 9900112 and 9900113', 'LOAD 9900112, 9900113', 'LOAD 2 OF 3 9900112'].forEach(function (raw) {
  check('two numbers "' + raw + '" pick neither load', W.proposeLinks(bill({ other_reference: raw }), [receipt('9900112'), receipt('9900113', { id: '502' })]).candidates.length === 0, W.normRef(raw));
});
['LOAD 1002-9112', 'LOAD 1001 - 9112', 'Load #1003/9112'].forEach(function (raw) {
  check('our own sale release "' + raw + '" stays as it was and never reads as a load', /^LOAD/.test(W.normRef(raw)) && W.proposeLinks(bill({ other_reference: raw }), [receipt(raw.replace(/^load\s*#?/i, ''))]).candidates.length === 0, W.normRef(raw));
});
check('a load number that only begins with the same four digits still counts', W.normRef('LOAD 10029112') === '10029112');
check('an outbound bill is still not an inbound trucking bill', !I.isInboundTruckingBill(bill({ shipment_direction: 'outbound', other_reference: 'LOAD 9900112' })));
check('a short number keeps the word (LOAD 5, LOAD 123)', W.normRef('LOAD 5') === 'LOAD5' && W.normRef('LOAD 123') === 'LOAD123');
check('names that begin with the letters stay whole', W.normRef('LOADSTAR 9900112') === 'LOADSTAR9900112' && W.normRef('LOADING 9900112') === 'LOADING9900112' && W.normRef('LOADER') === 'LOADER');
check('the word alone, or with other words, names nothing new', W.normRef('LOAD') === 'LOAD' && W.normRef('LOAD OCT') === 'LOADOCT' && W.normRef('LOAD NORTH 9900112') === 'LOADNORTH9900112', [W.normRef('LOAD'), W.normRef('LOAD OCT'), W.normRef('LOAD NORTH 9900112')]);

console.log('Every other reference reads as before');
[['9900112', '9900112'], ['Ref 9900112', '9900112'], ['No. 9900112', '9900112'], ['# 9900112', '9900112'], ['ABCU1234567', 'ABCU1234567'], ['abc-12 / 34.5', 'ABC12345'], ['1002-9112', '10029112'], ['', ''], [null, '']].forEach(function (p) { check(JSON.stringify(p[0]) + ' → ' + JSON.stringify(p[1]), W.normRef(p[0]) === p[1], W.normRef(p[0])); });

console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);
