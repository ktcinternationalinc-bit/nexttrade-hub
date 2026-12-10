// Receipt reconciliation feed (Max 10 Dec 2026): the warehouse Receipt Reconciliation screen reads company
// credit-card lines from the Hub. Checks: secret, query limits, credit cards only, duplicates left out, field shape,
// paging, and the route reads only (no insert/update/delete/rpc anywhere).
var path = require('path');
var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var F = require(path.join(root, 'src/lib/card-charge-feed.js'));

var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }

// --- secret ---
var S = 'x'.repeat(40);
check('right secret passes', F.tokenOk('Bearer ' + S, S));
check('wrong secret refused', !F.tokenOk('Bearer ' + 'y'.repeat(40), S));
check('no header refused', !F.tokenOk(null, S));
check('short secret = switched off', !F.tokenOk('Bearer short', 'short'));
check('secret with a line break refused', !F.tokenOk('Bearer ' + S + '\n', S + '\n'));

// --- query ---
var q = F.parseQuery('1111, 2222,1111', '2026-11-01', '2026-12-10');
check('masks parsed, trimmed, no repeats', JSON.stringify(q.masks) === '["1111","2222"]' && q.since === '2026-11-01', q);
check('bad mask refused', !!F.parseQuery('39x2', '2026-11-01').error);
check('no mask refused', !!F.parseQuery('', '2026-11-01').error);
var many = []; for (var i = 0; i < 21; i++) { many.push(String(1000 + i)); }
check('more than 20 cards refused', !!F.parseQuery(many.join(','), '').error);
check('bad date refused', !!F.parseQuery('1111', '2026-13-45').error);
check('future date refused', !!F.parseQuery('1111', '2027-01-01', '2026-12-10').error);
check('very old date moved to 2024-01-01', F.parseQuery('1111', '2019-01-01', '2026-12-10').since === '2024-01-01');
check('no date = from 2024-01-01', F.parseQuery('1111', '', '2026-12-10').since === '2024-01-01');

// --- fake database ---
function fakeDb(accounts, lines, log) {
  function q(table) {
    var st = { table: table, filters: [], range: null };
    var api = {
      select: function () { log.push(table + ':select'); return api; },
      in: function (c, v) { st.filters.push(['in', c, v]); return api; },
      eq: function (c, v) { st.filters.push(['eq', c, v]); return api; },
      gte: function (c, v) { st.filters.push(['gte', c, v]); return api; },
      order: function () { return api; },
      range: function (a, b) { st.range = [a, b]; return api; },
      then: function (res, rej) {
        var rows = (table === 'plaid_accounts' ? accounts : lines).filter(function (r) {
          return st.filters.every(function (f) {
            if (f[0] === 'in') { return f[2].indexOf(r[f[1]]) !== -1; }
            if (f[0] === 'eq') { return r[f[1]] === f[2]; }
            if (f[0] === 'gte') { return String(r[f[1]]) >= f[2]; }
            return true;
          });
        });
        if (st.range) { rows = rows.slice(st.range[0], st.range[1] + 1); }
        return Promise.resolve({ data: rows, error: null }).then(res, rej);
      }
    };
    ['insert', 'update', 'upsert', 'delete', 'rpc'].forEach(function (w) { api[w] = function () { log.push('WRITE ' + table + ':' + w); return api; }; });
    return api;
  }
  return { from: q, rpc: function () { log.push('WRITE rpc'); } };
}
var accounts = [
  { plaid_account_id: 'A1', mask: '1111', type: 'credit' },
  { plaid_account_id: 'A2', mask: '1111', type: 'credit' },
  { plaid_account_id: 'B1', mask: '2222', type: 'credit' },
  { plaid_account_id: 'C1', mask: '1111', type: 'depository' } // a checking account with the same last 4
];
var lines = [
  { id: 'l1', account_id: 'A1', date: '2026-11-06', amount: 755.61, merchant_name: 'EVERON LLC', name: 'EVERON LLC', pending: false, review_status: 'reviewed' },
  { id: 'l2', account_id: 'A2', date: '2026-12-09', amount: 329.18, merchant_name: null, name: 'DRI*UPRINTING', pending: true, review_status: 'unreviewed' },
  { id: 'l3', account_id: 'A1', date: '2026-11-06', amount: 755.61, merchant_name: 'EVERON LLC', name: 'EVERON LLC', pending: false, review_status: 'duplicate' },
  { id: 'l4', account_id: 'C1', date: '2026-11-10', amount: 5000, merchant_name: 'Payroll', name: 'Payroll', pending: false, review_status: 'reviewed' },
  { id: 'l5', account_id: 'B1', date: '2026-10-30', amount: 12, merchant_name: 'Old', name: 'Old', pending: false },
  { id: 'l6', account_id: 'B1', date: '2026-11-20', amount: 193.8, merchant_name: 'Spectrum', name: 'Spectrum', pending: false },
  { id: 'l7', account_id: 'Z9', date: '2026-11-20', amount: 99, merchant_name: 'Other card', name: 'Other card', pending: false }
];

(async function () {
  var log = [];
  var out = await F.loadCardCharges(fakeDb(accounts, lines, log), ['1111', '2222'], '2026-11-01');
  var refs = out.charges.map(function (c) { return c.ref; }).sort().join(',');
  check('right lines: credit cards asked for, from the date, duplicates left out', refs === 'l1,l2,l6', refs);
  check('checking account with the same last 4 never sent', out.charges.every(function (c) { return c.ref !== 'l4'; }));
  var l2 = out.charges.filter(function (c) { return c.ref === 'l2'; })[0];
  check('line shape: mask, date, amount, merchant falls back to bank text, pending', l2 && l2.account_mask === '1111' && l2.date === '2026-12-09' && l2.amount === 329.18 && l2.merchant === 'DRI*UPRINTING' && l2.bank_text === 'DRI*UPRINTING' && l2.pending === true, l2);
  check('only the needed fields', Object.keys(out.charges[0]).sort().join(',') === 'account_mask,amount,bank_text,date,merchant,pending,ref', Object.keys(out.charges[0]));
  check('no writes at all', log.filter(function (x) { return x.indexOf('WRITE') === 0; }).length === 0, log);

  var big = []; for (var k = 0; k < 2500; k++) { big.push({ id: 'p' + String(k).padStart(5, '0'), account_id: 'B1', date: '2026-11-15', amount: 1, name: 'x', pending: false }); }
  var out2 = await F.loadCardCharges(fakeDb(accounts, big, []), ['2222'], '2026-11-01');
  check('paging: all 2,500 lines read in pages of 1,000', out2.charges.length === 2500 && out2.truncated === false, out2.charges.length);
  var none = await F.loadCardCharges(fakeDb(accounts, lines, []), ['9999'], '2026-11-01');
  check('unknown card = empty list', none.charges.length === 0);

  // --- route source: read only, secret checked first, no caching ---
  var src = fs.readFileSync(path.join(root, 'src/app/api/hub-feed/card-charges/route.js'), 'utf8');
  var lib = fs.readFileSync(path.join(root, 'src/lib/card-charge-feed.js'), 'utf8');
  check('route and lib never write (the one .update( is the sha256 hash)', !/\.(insert|update|upsert|delete|rpc)\(/.test((src + lib).replace("createHash('sha256').update(", '')));
  check('secret checked before any database work', src.indexOf('tokenOk(') < src.indexOf('createClient(process') && src.indexOf('no-store-db') !== -1);
  check('answers are never cached', src.indexOf("'Cache-Control': 'no-store, private'") !== -1 && src.indexOf("revalidate = 0") !== -1);
  check('only GET is offered', !/export async function (POST|PUT|PATCH|DELETE)/.test(src));
  check('SWC-safe lib: no let / template literals / arrow functions', !/\blet\s|`|=>/.test(lib) && !/\blet\s|`|=>/.test(src.replace(/^\/\/.*$/mg, '')));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();
