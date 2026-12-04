// ═══════════════════════════════════════════════════════════════════════════
// GM 4 Dec 2026 (Max: "data integrity is vital here"; review a04ea90f):
//  A bank sync pulls first and writes afterwards. If the link is removed in between (the duplicate-link clean-up archives it and
//  moves its kept lines to the kept link), the late write must NOT land on the removed link, and must NOT pull a moved line back.
//  The REAL guard (lib/bank-sync-write-guard.js) on the in-memory database. Reads only.
// ═══════════════════════════════════════════════════════════════════════════
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var G = require(path.join(root, 'src/lib/bank-sync-write-guard.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }

function seed(status) {
  return new MemDB({
    bank_connections: [{ id: 'old', status: status || 'active' }, { id: 'kept', status: 'active' }],
    bank_transactions: [
      { id: 'b1', plaid_transaction_id: 'p1', connection_id: 'kept', account_id: 'kA', matched_invoice_id: 'inv1' }, // moved to the kept link by the clean-up
      { id: 'b2', plaid_transaction_id: 'p2', connection_id: 'old', account_id: 'oA' }],                              // still on this link
  });
}
function rows() {
  return [
    { plaid_transaction_id: 'p1', connection_id: 'old', account_id: 'oA', amount_abs: 10 },
    { plaid_transaction_id: 'p2', connection_id: 'old', account_id: 'oA', amount_abs: 20 },
    { plaid_transaction_id: 'p3', connection_id: 'old', account_id: 'oA', amount_abs: 30 }];
}

(async function () {
  console.log('Bank sync write guard');
  var db = seed('active'); var before = JSON.stringify(db.t);
  var g = await G.guardRowsBeforeWrite(db, 'old', rows());
  var by = {}; (g.rows || []).forEach(function (r) { by[r.plaid_transaction_id] = r; });
  check('1a: live link → the write goes ahead with every line', g.stop === false && g.rows.length === 3, g);
  check('1b: a line the Hub already holds under ANOTHER link keeps that link and account (never pulled back)', by.p1.connection_id === 'kept' && by.p1.account_id === 'kA' && by.p1.amount_abs === 10 && g.kept_on_other_link === 1, by.p1);
  check('1c: a line already on this link, and a new line, are written as the bank sent them', by.p2.connection_id === 'old' && by.p3.connection_id === 'old' && by.p3.account_id === 'oA');
  check('1d: the guard only reads (database unchanged)', JSON.stringify(db.t) === before);

  var dbA = seed('archived');
  var gA = await G.guardRowsBeforeWrite(dbA, 'old', rows());
  check('2a: the link was removed during the pull → nothing is written (409, says why)', gA.stop === true && gA.archived === true && gA.status === 409 && /removed while it was syncing/.test(gA.error) && !gA.rows, gA);
  var gGone = await G.guardRowsBeforeWrite(seed('active'), 'nope', rows());
  check('2b: the link no longer exists → nothing is written', gGone.stop === true);

  var dbE = seed('active'); var orig = dbE.from.bind(dbE);
  dbE.from = function (name) { var q = orig(name); if (name === 'bank_transactions') { q.run = function () { return { data: null, error: { message: 'statement timeout' } }; }; } return q; };
  var gE = await G.guardRowsBeforeWrite(dbE, 'old', rows());
  check('3a: where the lines sit cannot be read → nothing is written (never decide on half a picture)', gE.stop === true && gE.status === 500 && /Nothing was saved/.test(gE.error), gE);
  var gEmpty = await G.guardRowsBeforeWrite(seed('active'), 'old', []);
  check('3b: no lines → nothing to check, nothing written', gEmpty.stop === false && gEmpty.rows.length === 0 && gEmpty.kept_on_other_link === 0);

  var code = fs.readFileSync(path.join(root, 'src/lib/bank-sync-write-guard.js'), 'utf8').replace(/\/\/[^\n]*/g, '');
  check('4a: the guard never writes or deletes', !/\.(update|upsert|insert|delete)\(/.test(code));
  check('4b: API code style (var + string joins only)', !/\b(let|const)\s/.test(code) && !/=>/.test(code) && code.indexOf('`') < 0 && !/\?\./.test(code));

  console.log('\nBank sync write guard: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack || e); process.exit(1); });
