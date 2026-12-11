// v55.83-AGH — Wave cash history account types (Max 11 Dec 2026: "Yes, build it").
// The database check was widened live on 11 Dec (sql/v55-83-wave-cash-kinds.sql). This proves the Hub side: the save route accepts the
// same types, the screen offers them, and the Tax pack reads a saved type instead of guessing from the name.
// SYNTHETIC names and amounts only (the repo is public).
var assert = require('assert'); var fs = require('fs'); var path = require('path');
var root = path.join(__dirname, '..');
var transform = require(path.join(root, 'node_modules/sucrase')).transform;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
console.log('Wave cash account types');

// ---------- load the real route with stand-ins for sign-in and the database ----------
var calls = []; var manage = true;
var modules = new Map();
function load(file) {
  if (modules.has(file)) { return modules.get(file); }
  var m = { exports: {} }; modules.set(file, m.exports);
  function requireLocal(name) {
    if (name.endsWith('/wave-history-server')) {
      return { authorizeWaveHistory: async function () { return { db: {}, actor: 'actor', mayManage: manage, mayViewPayroll: true }; },
        waveHistoryRpc: async function (db, n, args) { calls.push({ name: n, args: args }); return { account_key: args.p_account, kind: args.p_kind, revision: 1 }; } };
    }
    if (name.startsWith('.')) { return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js')); }
    return require(name);
  }
  new Function('require', 'module', 'exports', transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports', 'jsx'] }).code)(requireLocal, m, m.exports);
  modules.set(file, m.exports); return m.exports;
}
var route = load(path.join(root, 'src/app/api/wave-history/cash/route.js'));
var K = load(path.join(root, 'src/lib/wave-cash-history.js'));
function json(body) { return new Request('https://example.invalid/api/wave-history/cash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }

(async function () {
  // 1. The list matches the database check exactly
  var sql = fs.readFileSync(path.join(root, 'sql/v55-83-wave-cash-kinds.sql'), 'utf8');
  var dbList = (sql.match(/array\[([\s\S]*?)\]::text\[\]/) || [])[1].match(/'([a-z_]+)'/g).map(function (s) { return s.slice(1, -1); });
  check('the screen / route list = the database check list', JSON.stringify(K.WAVE_CASH_KIND_KEYS.slice().sort()) === JSON.stringify(dbList.slice().sort()), { lib: K.WAVE_CASH_KIND_KEYS, db: dbList });
  check('old values stay allowed (expense, income, other, unclassified)', ['expense', 'income', 'other', 'unclassified'].every(function (k) { return K.WAVE_CASH_KIND_KEYS.indexOf(k) >= 0; }));
  check('the SQL is add-only (no delete / update / truncate of data)', !/\b(delete\s+from|update\s+wave_history|truncate)\b/i.test(sql));
  check('every type has a plain label', K.WAVE_CASH_KINDS.every(function (k) { return k.label && k.label.length > 3; }));
  check('label in the table: liability → "Liability", none → "Unclassified"', K.waveCashKindLabel('liability') === 'Liability' && K.waveCashKindLabel(null) === 'Unclassified');

  // 2. Save: every type reaches wave_cash_map; unknown or wrong case refused before the database
  for (var i = 0; i < K.WAVE_CASH_KIND_KEYS.length; i++) {
    var kind = K.WAVE_CASH_KIND_KEYS[i]; calls = [];
    var res = await route.POST(json({ action: 'mapping', account: '["","Synthetic ' + kind + '",1]', kind: kind, revision: 0, nextrade: null, ktc: null }));
    check('save "' + kind + '" → 200 and sent to wave_cash_map', res.status === 200 && calls.length === 1 && calls[0].name === 'wave_cash_map' && calls[0].args.p_kind === kind, { status: res.status, calls: calls });
  }
  calls = [];
  var bad = await route.POST(json({ action: 'mapping', account: 'x', kind: 'made-up', revision: 0, nextrade: null, ktc: null }));
  var caps = await route.POST(json({ action: 'mapping', account: 'x', kind: 'Liability', revision: 0, nextrade: null, ktc: null }));
  check('unknown type and wrong case refused, nothing sent', bad.status === 400 && caps.status === 400 && calls.length === 0);
  manage = false; calls = [];
  var noManage = await route.POST(json({ action: 'mapping', account: 'x', kind: 'asset', revision: 0, nextrade: null, ktc: null }));
  check('no manage access → refused, nothing sent', noManage.status === 403 && calls.length === 0, noManage.status); manage = true;

  // 3. Report: the Tax pack reads the saved type (the same helpers the Tax pack route calls)
  require(path.join(root, 'node_modules/sucrase/register'));
  var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));
  var expect = { income: ['income', null], other_income: ['other_income', null], cogs: ['cogs', null], expense: ['expense', null], other_expense: ['other_expense', null],
    asset: [null, 'Asset'], liability: [null, 'Liability'], equity: [null, 'Equity'], transfer: [null, 'Asset'] };
  Object.keys(expect).forEach(function (k) {
    var c = L.cashAccountClass('Some sales income account', k);
    check('saved "' + k + '" is used as-is (not guessed)', c.group === expect[k][0] && c.bs === expect[k][1] && c.guessed === false, c);
  });
  var u = L.cashAccountClass('Office rent', 'unclassified');
  check('"unclassified" falls back to the name guess, marked guessed', u.group === 'expense' && u.guessed === true, u);

  // 4. The four patterns seen in real data, rebuilt with synthetic names and amounts
  function rows(saved) {
    return [
      { account_key: 'k1', account_name: 'Sales', debit_minor: 0, credit_minor: 100000, mapped_kind: saved ? 'income' : null },
      { account_key: 'k2', account_name: 'Purchases – Stock', debit_minor: 40000, credit_minor: 0, mapped_kind: saved ? 'cogs' : null },
      { account_key: 'k3', account_name: 'Freight & Shipping Costs', debit_minor: 5000, credit_minor: 0, mapped_kind: saved ? 'cogs' : null },
      { account_key: 'k4', account_name: 'Rent Expense', debit_minor: 20000, credit_minor: 0, mapped_kind: saved ? 'expense' : null },
      { account_key: 'k5', account_name: 'RETURNED CHECKS', debit_minor: 3000, credit_minor: 1000, mapped_kind: saved ? 'liability' : null },
      { account_key: 'k6', account_name: 'bidding deposits', debit_minor: 7000, credit_minor: 0, mapped_kind: saved ? 'liability' : null },
      { account_key: 'k7', account_name: 'Texas Franchise Tax 2020', debit_minor: 10, credit_minor: 0, mapped_kind: saved ? 'liability' : null },
      { account_key: 'k8', account_name: 'Operating Checking (123)', debit_minor: 100000, credit_minor: 74010, mapped_kind: saved ? 'asset' : null }
    ];
  }
  function pnl(saved) { return L.mergePnl([{ source: 'wave_cash', rows: L.pnlRowsFromCash(rows(saved)) }]); }
  var before = pnl(false), after = pnl(true);
  check('pattern 1 before: a liability named like income is counted as income', before.income_minor === 98000, before.income_minor);
  check('pattern 1 after: saved as liability → not income', after.income_minor === 100000, after.income_minor);
  check('pattern 2 before: freight guessed as an expense', before.cogs_minor === 40000 && before.expense_minor === 25010, [before.cogs_minor, before.expense_minor]);
  check('pattern 2 after: freight saved as cost of goods sold → gross profit and expenses move, net does not', after.cogs_minor === 45000 && after.gross_profit_minor === 55000 && after.expense_minor === 20000, [after.cogs_minor, after.gross_profit_minor, after.expense_minor]);
  check('pattern 4 after: franchise tax saved as liability is not an expense', after.sections.filter(function (s) { return s.group === 'expense'; })[0].rows.every(function (r) { return !/Franchise/.test(r.account); }));
  check('net after = income − cogs − expenses only', after.net_minor === 100000 - 45000 - 20000, after.net_minor);
  var bsBefore = L.balanceSheetFromWave(L.cashToWaveShape(rows(false)), L.cashToWaveShape(rows(false)));
  var bsAfter = L.balanceSheetFromWave(L.cashToWaveShape(rows(true)), L.cashToWaveShape(rows(true)));
  var liab = function (b) { return b.liabilities.map(function (x) { return x.account; }).sort().join(','); };
  check('pattern 3 before: deposits guessed as an asset', bsBefore.assets.some(function (x) { return x.account === 'bidding deposits'; }));
  check('patterns 1, 3, 4 after: all three are liabilities on the balance sheet', liab(bsAfter) === 'RETURNED CHECKS,Texas Franchise Tax 2020,bidding deposits', liab(bsAfter));
  check('balance sheet still balances after', bsAfter.balanced === true, bsAfter);
  check('nothing left marked guessed when every type is saved', L.cashToWaveShape(rows(true)).every(function (a) { return a.guessed === false; }));

  // 5. Screen: the picker and the table use the shared list
  var jsx = fs.readFileSync(path.join(root, 'src/components/WaveCashHistory.jsx'), 'utf8');
  check('picker options come from WAVE_CASH_KINDS', /WAVE_CASH_KINDS\.map\(k => <option key=\{k\.kind\} value=\{k\.kind\}>/.test(jsx));
  check('the old 4-option list is gone', jsx.indexOf('<option value="other">') < 0);
  check('the Type column shows the plain label', jsx.indexOf('waveCashKindLabel(r.mapping?.kind)') >= 0);
  check('the costs tile counts cost of goods sold too', /\['costs', WAVE_CASH_COST_KINDS\]/.test(jsx) && K.WAVE_CASH_COST_KINDS.indexOf('cogs') >= 0);
  check('the dialog no longer says the type changes nothing', jsx.indexOf('Research mapping only.') < 0 && jsx.indexOf('Tax pack uses') >= 0);
  check('the screen imports the list from the client-safe module', /from '\.\.\/lib\/wave-cash-history'/.test(jsx) && !/wave-history-server/.test(jsx));

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})().catch(function (e) { console.error(e); process.exit(1); });
