// ═══════════════════════════════════════════════════════════════════════════
// v55.83-QH — The WIDE duplicate radar (Max, Nov 7 12:26: "duplicates can be
// anything similar that need to be flagged such as same date or reference or
// release number or container number etc") + token-in-URL so Mailgun/
// SendGrid can actually deliver to the bills inbound address.
// ═══════════════════════════════════════════════════════════════════════════
var fs = require('fs');
var path = require('path');
var R = function (p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); };
var pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
}
console.log('QH — wide duplicate radar');

// FUNCTIONAL: run refTokens for real
var src = R('src/lib/bill-dup-server.js');
var names = [];
var cjs = src.replace(/^import [^\n]*$/gm, '')
  .replace(/export async function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'async function ' + n; })
  .replace(/export function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'function ' + n; });
cjs += '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};';
var mod = { exports: {} };
new Function('module', 'exports', cjs)(mod, mod.exports);
var refTokens = mod.exports.refTokens;

var toks = refTokens('Invoice INV-20261107 release AMERICA-1746 container MSKU1234567 freight total USD');
ok('1a: reference tokens — invoice refs, release numbers, container numbers all caught; plain WORDS never match (digit required, ≥5 chars)',
  toks.indexOf('INV-20261107') >= 0 && toks.indexOf('AMERICA-1746') >= 0 && toks.indexOf('MSKU1234567') >= 0 &&
  toks.indexOf('FREIGHT') < 0 && toks.indexOf('TOTAL') < 0 && toks.indexOf('USD') < 0);
ok('1b: capped at 6 tokens, deduped',
  refTokens('A1234 A1234 B1234 C1234 D1234 E1234 F1234 G1234 H1234').length === 6);

ok('2: imports keep exact-number rejection and use the Bills review logic with paid status',
  /out\.skip = 'Duplicate of an existing active bill/.test(src) &&
  /checkOne\(candidate, bills\)/.test(src) &&
  /refTokens\(String\(b\.bill_number/.test(src) &&
  /Already paid: /.test(src));
ok('3: fail-soft and bounded — lookup errors allow imports; payment details and comparison text are capped',
  /fail-soft: fewer flags, never a blocked import/.test(src) &&
  /slice\(0, 3\)/.test(src) && /slice\(0, 350\)/.test(src));
ok('4: ONE lib serves BOTH entry paths (file import + email inbound) — no duplicated radar logic left in either route',
  /billDupVerdict/.test(R('src/app/api/accounting/bills/route.js')) &&
  /billDupVerdict/.test(R('src/app/api/accounting/bills/inbound/route.js')) &&
  !/POSSIBLE DUPLICATE of/.test(R('src/app/api/accounting/bills/route.js')) &&
  !/POSSIBLE DUPLICATE of/.test(R('src/app/api/accounting/bills/inbound/route.js')));
ok('5: inbound accepts the token in the URL too (?token=) — Mailgun routes / SendGrid Parse cannot send custom headers; header path unchanged',
  /searchParams\.get\('token'\)/.test(R('src/app/api/accounting/bills/inbound/route.js')));

console.log('');
console.log('QH: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);
