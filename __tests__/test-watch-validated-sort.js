// Watch → Flagged bills: Validation filter (default Validated only) + click-to-sort columns (Max, 7 Dec 2026, "1 build it").
// Synthetic bills only (the repo is public). Run: node __tests__/test-watch-validated-sort.js
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');
const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
function check(name, ok) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }
const code = transform(read('src/lib/watch-bill-view.js'), { transforms: ['imports'] }).code;
const mod = { exports: {} }; new Function('require', 'module', 'exports', code)(require, mod, mod.exports);
const V = mod.exports;

const bills = [
  { id: 'a', vendor: 'Trucker Beta', bill_number: '200', bill_date: '2026-11-02', total: 900, paid: 900, last_paid: '2026-11-20', validation_status: 'validated', validated_by_name: 'Person Two', kinds: ['price_now'] },
  { id: 'b', vendor: 'Alpha Freight', bill_number: '100', bill_date: '2026-10-01', total: 1500, paid: 0, last_paid: null, validation_status: 'pending', validated_by_name: null, kinds: ['price_at_import', 'disputed'] },
  { id: 'c', vendor: 'Gamma Lines', bill_number: '300', bill_date: '2026-12-01', total: 50, paid: 50, last_paid: '2026-12-03', validation_status: 'validated', validated_by_name: 'Person One', kinds: [] },
];
console.log('\n1 · Validation filter');
check('Validated only keeps the 2 validated bills', bills.filter(b => V.passesValidation(b, 'validated')).map(b => b.id).join() === 'a,c');
check('Not validated keeps the other one', bills.filter(b => V.passesValidation(b, 'not_validated')).map(b => b.id).join() === 'b');
check('Validated or not keeps all', bills.filter(b => V.passesValidation(b, 'all')).length === 3);
check('three choices offered', Object.keys(V.VALIDATION_FILTERS).join() === 'validated,not_validated,all');

console.log('\n2 · Sorting');
const ids = s => V.sortWatchBills(bills, s).map(b => b.id).join();
check('no sort keeps the server order', ids(null) === 'a,b,c');
check('vendor A→Z', ids({ col: 'vendor', dir: 'asc' }) === 'b,c,a');
check('total largest first', ids({ col: 'total', dir: 'desc' }) === 'b,a,c');
check('last paid newest first, unpaid (empty) last', ids({ col: 'last_paid', dir: 'desc' }) === 'c,a,b');
check('last paid oldest first, empty still last', ids({ col: 'last_paid', dir: 'asc' }) === 'a,c,b');
check('validated by A→Z, nobody last', ids({ col: 'validated_by', dir: 'asc' }) === 'c,a,b');
check('flags: most flags first', ids({ col: 'flags', dir: 'desc' }) === 'b,a,c');
check('unknown column ignored', ids({ col: 'nope', dir: 'asc' }) === 'a,b,c');
check('first click on Total = largest first', JSON.stringify(V.nextSort(null, 'total')) === '{"col":"total","dir":"desc"}');
check('first click on Vendor = A→Z', JSON.stringify(V.nextSort(null, 'vendor')) === '{"col":"vendor","dir":"asc"}');
check('second click flips', JSON.stringify(V.nextSort({ col: 'vendor', dir: 'asc' }, 'vendor')) === '{"col":"vendor","dir":"desc"}');
check('sorting does not change the list it was given', V.sortWatchBills(bills, { col: 'vendor', dir: 'asc' }) !== bills && bills[0].id === 'a');

console.log('\n3 · Screen wiring');
const page = read('src/app/watch/page.jsx');
check('page imports the helpers', page.includes("from '../../lib/watch-bill-view'"));
check('default filter = Validated only', page.includes("useState('validated')"));
check('filter applied in the bill list', page.includes('passesValidation(b, valF)') && page.includes('[data, payF, kindF, q, from, valF]'));
check('table and CSV use the sorted list', page.includes('shownBills.map(function (b) {') && page.includes('concat(shownBills.map'));
check('every column header sorts', ['vendor', 'bill_number', 'bill_date', 'total', 'paid', 'last_paid', 'validated_by', 'flags'].every(c => page.includes("sortHead('" + c + "'")));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
