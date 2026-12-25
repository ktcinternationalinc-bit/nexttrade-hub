// An additional card's charge comes in twice: with its own feed and with the main card's feed. After a bank pull the Hub marks
// the second copy by itself (Max, 25 Dec 2026). Here: the real rule and the real marking step on a stand-in database, with
// made-up cards. Nothing here touches a database, and no real card, name or amount is used.
var path = require('path'); var fs = require('fs'); var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var C = require(path.join(root, 'src/lib/card-copies.js'));
var S = require(path.join(root, 'src/lib/card-copies-server.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).slice(0, 600))); }
function same(label, got, want) { check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want }); }
console.log('An additional card’s charge counts once');

var CO = 'sample-company'; var TODAY = '2026-12-25';
var LINKS = [{ id: 'link-main', institution_name: 'Sample Card Company' }, { id: 'link-extra', institution_name: 'Sample Card Company' }, { id: 'link-other', institution_name: 'North Sample Bank' }];
function card(id, link, name, mask, o) { return Object.assign({ plaid_account_id: id, connection_id: link, name: name, official_name: name, mask: mask, type: 'credit', wave_business_id: CO, is_private: false, excluded_wave_business_id: null }, o || {}); }
var MAIN = card('main', 'link-main', 'Sample Gold Card®', '3333'); var EXTRA = card('extra', 'link-extra', 'Additional Sample Gold Card', '4444');
function named(list) { return list.map(function (a) { return Object.assign({ institution_name: (LINKS.filter(function (l) { return l.id === a.connection_id; })[0] || {}).institution_name || '' }, a); }); }
function line(id, account, o) {
  return Object.assign({ id: id, plaid_transaction_id: 'p-' + id, pending_transaction_id: null, account_id: account, wave_business_id: CO, date: '2026-12-20', authorized_date: '2026-12-19', posted_date: '2026-12-20',
    amount_abs: 12.34, direction: 'out', iso_currency: 'USD', name: 'SAMPLE SHOP', pending: false, review_status: 'unreviewed', reviewed_by: null, reviewed_at: null, classification: null, category_source: null,
    category_verified: false, company_category: null, company_category_source: null, third_party_payer: null, advance_flag: false, notes: null, matched_invoice_id: null, transfer_group_id: null, linked_id: null,
    customer_id: null, accounting_customer_id: null, card_owner: 'sample-4444' }, o || {});
}
function pairOf(list) { return C.extraCardPairs(named(list)); }
var PAIR = pairOf([MAIN, EXTRA])[0];
function run(rows, held) { var r = C.cardCopies(PAIR, rows, held); return { mark: r.mark.map(function (m) { return m.copy.id + '>' + m.kept.id; }), left: r.left.map(function (l) { return l.copy.id; }), waiting: r.waiting }; }

console.log('which cards');
same('the additional card is tied to its main card', pairOf([MAIN, EXTRA]), [{ extra: { mask: '4444', ids: ['extra'] }, main: { mask: '3333', ids: ['main'] } }]);
same('a card linked twice is one card', pairOf([MAIN, EXTRA, card('main2', 'link-main', 'Sample Gold Card', '3333')])[0].main.ids, ['main', 'main2']);
same('two ordinary cards are never a pair', pairOf([MAIN, card('x', 'link-extra', 'Sample Gold Card', '4444')]), []);
same('another product is not its main card', pairOf([EXTRA, card('m', 'link-main', 'Sample Blue Card', '3333')]), []);
same('another bank is not its main card', pairOf([EXTRA, card('m', 'link-other', 'Sample Gold Card', '3333')]), []);
same('a bank without a name makes no pair', C.extraCardPairs([MAIN, EXTRA]), []);
same('another company is not its main card', pairOf([EXTRA, card('m', 'link-main', 'Sample Gold Card', '3333', { wave_business_id: 'other' })]), []);
same('one private and one not: left alone', pairOf([MAIN, card('extra', 'link-extra', 'Additional Sample Gold Card', '4444', { is_private: true })]), []);
same('an unlinked additional card: left alone', pairOf([MAIN, card('extra', 'link-extra', 'Additional Sample Gold Card', '4444', { excluded_wave_business_id: CO })]), []);
same('a bank account with such a name is not a card', pairOf([MAIN, card('extra', 'link-extra', 'Additional Sample Gold Card', '4444', { type: 'depository' })]), []);

console.log('which lines');
var K = line('k1', 'extra'); var M = line('c1', 'main');
same('the copy under the main card is marked, the charge stays under the additional card', run([K, M]), { mark: ['c1>k1'], left: [], waiting: 0 });
same('the order the lines come in changes nothing', run([M, K]), { mark: ['c1>k1'], left: [], waiting: 0 });
same('the copy came first: it waits for its partner', run([M]), { mark: [], left: [], waiting: 1 });
same('only the additional card’s line: nothing to mark', run([K]), { mark: [], left: [], waiting: 0 });
same('the main card’s own charge is never touched', run([line('own', 'main', { card_owner: 'sample-3333' }), K]), { mark: [], left: [], waiting: 0 });
same('a line without an owner is never touched', run([line('no', 'main', { card_owner: null }), K]), { mark: [], left: [], waiting: 0 });
same('two real equal charges stay two', run([K, line('k2', 'extra'), M, line('c2', 'main')]), { mark: ['c1>k1', 'c2>k2'], left: [], waiting: 0 });
same('two copies, one partner so far: one is marked, one waits', run([K, M, line('c2', 'main')]), { mark: ['c1>k1'], left: [], waiting: 1 });
same('a copy marked before has used its partner', run([K, line('c1', 'main', { review_status: 'duplicate' }), line('c2', 'main')]), { mark: [], left: [], waiting: 1 });
same('a second run finds nothing new', run([K, line('c1', 'main', { review_status: 'duplicate' })]), { mark: [], left: [], waiting: 0 });
same('the line under the additional card is itself marked: the other one keeps counting', run([line('k1', 'extra', { review_status: 'duplicate' }), M]), { mark: [], left: [], waiting: 1 });
[['amount', { amount_abs: 12.35 }], ['day', { date: '2026-12-21' }], ['posted day', { posted_date: '2026-12-21' }], ['authorized day', { authorized_date: '2026-12-18' }], ['direction', { direction: 'in' }], ['currency', { iso_currency: 'CAD' }],
  ['words', { name: 'SAMPLE SHOP 2' }], ['company', { wave_business_id: 'other' }], ['owner', { card_owner: 'other-4444' }]].forEach(function (x) { same('another ' + x[0] + ' is another charge', run([K, line('c1', 'main', x[1])]).mark, []); });

console.log('pending');
same('two pending lines: nothing is marked', run([line('k1', 'extra', { pending: true }), line('c1', 'main', { pending: true })]), { mark: [], left: [], waiting: 0 });
same('settled on one side only: nothing is marked', run([line('k1', 'extra', { pending: true, posted_date: null }), M]), { mark: [], left: [], waiting: 1 });
var OLDP = line('c0', 'main', { pending: true, posted_date: null }); var SET = line('c1', 'main', { pending_transaction_id: 'p-c0' });
same('the pending line it replaces is still there: wait', run([K, OLDP, SET]), { mark: [], left: [], waiting: 1 });
same('once that pending line is gone: marked', run([K, SET]), { mark: ['c1>k1'], left: [], waiting: 0 });

console.log('work on the copy');
[['a match', { matched_invoice_id: 'i' }], ['a transfer', { transfer_group_id: 'g' }], ['a link', { linked_id: 'l' }], ['a category a person chose', { classification: 'travel', category_source: 'classification' }], ['a category with no source', { classification: 'travel' }],
  ['a category a person took off', { category_source: 'cleared' }], ['a confirmed category', { classification: 'travel', category_source: 'rule', category_verified: true }], ['a review', { review_status: 'reviewed' }], ['a reviewer', { reviewed_by: 'u' }],
  ['a company category', { company_category: 'x' }], ['a note', { notes: 'ask' }], ['an advance', { advance_flag: true }], ['a customer', { customer_id: 'c' }], ['paid for another company', { third_party_payer: 'sample' }]].forEach(function (x) {
  same(x[0] + ': left for a person', run([K, line('c1', 'main', x[1])]), { mark: [], left: ['c1'], waiting: 0 });
});
same('a category a rule wrote is not a person’s work', run([K, line('c1', 'main', { classification: 'travel', category_source: 'rule' })]).mark, ['c1>k1']);
same('something found in the database: left for a person', run([K, M], { c1: 'it is split into lines' }), { mark: [], left: ['c1'], waiting: 0 });
same('a copy with work takes its partner first', run([K, line('c1', 'main', { notes: 'x' }), line('c2', 'main')]), { mark: [], left: ['c1'], waiting: 1 });

// ── a stand-in database that answers like the real one ──
function cond(expr, r) {
  var m = /^(\w+)\.is\.null$/.exec(expr); if (m) { return r[m[1]] === null || r[m[1]] === undefined; }
  m = /^(\w+)\.eq\.(.+)$/.exec(expr); if (m) { return r[m[1]] === m[2]; }
  m = /^(\w+)\.in\.\((.+)\)$/.exec(expr); if (m) { return m[2].split(',').indexOf(r[m[1]]) >= 0; }
  throw Error('unknown condition ' + expr);
}
function fakeDb(tables, hooks) {
  var h = hooks || {}; var log = []; var n = 0;
  return { tables: tables, log: log, from: function (t) {
    var f = []; var act = 'select'; var body = null; var order = null; var max = null;
    var q = { select: function () { return q; }, update: function (b) { act = 'update'; body = b; return q; }, insert: function (b) { act = 'insert'; body = b; return q; },
      eq: function (c, v) { f.push(function (r) { return r[c] === v; }); return q; }, in: function (c, v) { f.push(function (r) { return v.indexOf(r[c]) >= 0; }); return q; },
      gte: function (c, v) { f.push(function (r) { return r[c] >= v; }); return q; }, gt: function (c, v) { f.push(function (r) { return r[c] > v; }); return q; },
      is: function (c, v) { f.push(function (r) { return (r[c] === undefined ? null : r[c]) === v; }); return q; }, not: function (c, op, v) { f.push(function (r) { return (r[c] === undefined ? null : r[c]) !== v; }); return q; },
      or: function (s) { var parts = s.split(/,(?![^(]*\))/); f.push(function (r) { return parts.some(function (p) { return cond(p, r); }); }); return q; },
      order: function (c) { order = c; return q; }, limit: function (x) { max = x; return q; },
      then: function (ok, bad) { return Promise.resolve().then(function () {
        n++; log.push(act + ' ' + t); if (h.before) { h.before(act, t, tables, body); }
        var e = h.error && h.error(act, t, body, n); if (e) { return { data: null, error: e }; }
        if (!tables[t]) { return { data: null, error: { code: 'PGRST205', message: 'no such table' } }; }
        if (act === 'insert') { [].concat(body).forEach(function (b) { tables[t].push(Object.assign({}, b)); }); return { data: null, error: null }; }
        var hit = tables[t].filter(function (r) { return f.every(function (g) { return g(r); }); });
        if (act === 'update') { hit.forEach(function (r) { Object.assign(r, body); }); return { data: hit.map(function (r) { return { id: r.id }; }), error: null }; }
        if (order) { hit = hit.slice().sort(function (a, b) { return a[order] < b[order] ? -1 : 1; }); }
        return { data: (max === null ? hit : hit.slice(0, max)).map(function (r) { return Object.assign({}, r); }), error: null };
      }).then(ok, bad); } };
    return q;
  } };
}
function world(lines, more) { var t = Object.assign({ plaid_accounts: [Object.assign({}, MAIN), Object.assign({}, EXTRA)], bank_connections: LINKS, bank_transactions: lines, hub_audit_log: [] }, more || {}); S.WORK_TABLES.forEach(function (w) { if (!t[w[0]]) { t[w[0]] = []; } }); return t; }
function st(db, id) { return db.tables.bank_transactions.filter(function (r) { return r.id === id; })[0]; }
var PULL = { connectionId: 'link-main', accountIds: ['main'], since: '2026-12-10', today: TODAY };
function marksOf(db) { return db.tables.hub_audit_log.filter(function (a) { return a.action === C.CARD_COPY_ACTION; }); }

(async function () {
  console.log('after a bank pull');
  var db = fakeDb(world([line('k1', 'extra'), line('c1', 'main'), line('own', 'main', { card_owner: 'sample-3333' })]));
  var r = await S.markCardCopies(db, PULL);
  same('one marked, nothing left', [r.marked, r.left, r.error], [1, 0, null]);
  same('the mark sits on the main card’s copy only', [st(db, 'c1').review_status, st(db, 'k1').review_status, st(db, 'own').review_status], ['duplicate', 'unreviewed', 'unreviewed']);
  var a = marksOf(db)[0];
  same('the history says which line, which line stays, and the values from before', [a.entity_id, a.details.kept_id, a.details.before.review_status, a.details.amount], ['c1', 'k1', 'unreviewed', 12.34]);
  same('nothing is deleted', db.tables.bank_transactions.length, 3);
  r = await S.markCardCopies(db, PULL);
  same('the next pull does nothing more', [r.marked, marksOf(db).length], [0, 1]);

  st(db, 'c1').review_status = 'unreviewed';
  r = await S.markCardCopies(db, PULL);
  same('a person took the mark off: it stays off, and it is reported', [r.marked, r.left, st(db, 'c1').review_status], [0, 1, 'unreviewed']);
  await S.markCardCopies(db, PULL);
  same('reported once in the history, not on every pull', db.tables.hub_audit_log.filter(function (x) { return x.action === C.CARD_COPY_LEFT_ACTION; }).length, 1);

  db = fakeDb(world([line('c1', 'main')]));
  r = await S.markCardCopies(db, PULL); same('the main card came first: nothing yet', [r.marked, r.waiting], [0, 1]);
  db.tables.bank_transactions.push(line('k1', 'extra'));
  r = await S.markCardCopies(db, { connectionId: 'link-extra', accountIds: ['extra'], since: '2026-12-10', today: TODAY });
  same('the pull of the additional card finishes it', [r.marked, st(db, 'c1').review_status], [1, 'duplicate']);

  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')]));
  r = await S.markCardCopies(db, { connectionId: 'link-other', accountIds: ['checking'], since: '2026-12-10', today: TODAY });
  same('a pull of another bank reads no lines at all', [r.ran, db.log], [false, ['select plaid_accounts', 'select bank_connections']]);

  console.log('work found in the database');
  for (var w of S.WORK_TABLES) {
    var more = {}; var row = {}; row[w[1]] = 'c1'; more[w[0]] = [row];
    db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')], more)); r = await S.markCardCopies(db, PULL);
    same(w[0] + '.' + w[1] + ': left', [r.marked, r.left, st(db, 'c1').review_status], [0, 1, 'unreviewed']);
  }
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')], { payment_matches: [{ bank_transaction_id: 'c1', voided: true }], wire_packages: [{ bank_transaction_id: 'c1', status: 'cancelled' }] }));
  same('a voided match and a cancelled wire do not count', (await S.markCardCopies(db, PULL)).marked, 1);
  var t2 = world([line('k1', 'extra'), line('c1', 'main')]); delete t2.treasury; db = fakeDb(t2);
  same('a table that does not exist holds nothing up', (await S.markCardCopies(db, PULL)).marked, 1);

  console.log('when something goes wrong');
  for (var bad of ['plaid_accounts', 'bank_connections', 'bank_transactions', 'payment_matches', 'treasury', 'hub_audit_log']) {
    (function (tbl) { db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')]), { error: function (act, t) { return act === 'select' && t === tbl ? { code: '42501', message: 'refused' } : null; } }); })(bad);
    r = await S.markCardCopies(db, PULL);
    same('cannot read ' + bad + ': nothing is marked, the pull goes on', [r.marked, !!r.error, st(db, 'c1').review_status], [0, true, 'unreviewed']);
  }
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')]), { error: function (act, t) { return act === 'insert' && t === 'hub_audit_log' ? { message: 'full' } : null; } });
  r = await S.markCardCopies(db, PULL);
  same('the history cannot be written: the mark is taken back', [r.marked, !!r.error, st(db, 'c1').review_status], [0, true, 'unreviewed']);
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main', { review_status: null })]), { error: function (act, t) { return act === 'insert' && t === 'hub_audit_log' ? { message: 'full' } : null; } });
  await S.markCardCopies(db, PULL); same('taken back to exactly what it was (empty)', st(db, 'c1').review_status, null);
  function once(fn) { var did = false; return function (act, t, tables) { if (!did && act === 'update' && t === 'bank_transactions') { did = true; fn(tables.bank_transactions); } }; }
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')]), { before: once(function (rows) { rows[1].matched_invoice_id = 'i'; }) });
  r = await S.markCardCopies(db, PULL); same('somebody matched it in that second: not marked', [r.marked, st(db, 'c1').review_status], [0, 'unreviewed']);
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main')]), { before: once(function (rows) { rows[0].review_status = 'duplicate'; }) });
  r = await S.markCardCopies(db, PULL); same('the line that stays was marked in that second: the copy counts again, never none', [r.marked, st(db, 'c1').review_status], [0, 'unreviewed']);
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main'), line('k2', 'extra', { name: 'B' }), line('c2', 'main', { name: 'B' })]), { error: function (act, t, b, n) { return null; } });
  var plain = db.from; var refuse = 0;
  db.from = function (t) { var q = plain(t); if (t !== 'bank_transactions') { return q; } var up = q.update; q.update = function (b) { var u = up(b); var inn = u.in; u.in = function (c, v) { if (c === 'id' && v.indexOf('c2') >= 0) { refuse++; u.then = function (ok) { return Promise.resolve({ data: null, error: { message: 'locked line' } }).then(ok); }; return u; } return inn(c, v); }; return u; }; return q; };
  r = await S.markCardCopies(db, PULL); same('one line the database refuses does not hold up the other', [r.marked, r.refused, st(db, 'c1').review_status, st(db, 'c2').review_status, refuse], [1, 1, 'duplicate', 'unreviewed', 2]);

  console.log('two pulls at once, many lines, old days');
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main'), line('c2', 'main')]));
  var both = await Promise.all([S.markCardCopies(db, PULL), S.markCardCopies(db, { connectionId: 'link-extra', accountIds: ['extra'], since: '2026-12-10', today: TODAY })]);
  same('two pulls at once mark one copy once', [both[0].marked + both[1].marked, st(db, 'c1').review_status, st(db, 'c2').review_status, marksOf(db).length], [1, 'duplicate', 'unreviewed', 1]);
  var many = []; for (var i = 0; i < 1300; i++) { var id = ('0000' + i).slice(-5); many.push(line('a' + id, 'extra', { amount_abs: 1 + i / 100 }), line('b' + id, 'main', { amount_abs: 1 + i / 100 })); }
  db = fakeDb(world(many)); r = await S.markCardCopies(db, PULL);
  same('2,600 lines over several pages: every copy once', [r.marked, marksOf(db).length, many.filter(function (x) { return x.account_id === 'extra' && x.review_status !== 'unreviewed'; }).length], [1300, 1300, 0]);
  var OLD = { date: '2026-08-01', authorized_date: '2026-07-31', posted_date: '2026-08-01' };
  db = fakeDb(world([line('k1', 'extra', OLD), line('c1', 'main', OLD)]));
  same('older than 60 days: not looked at in a normal pull', (await S.markCardCopies(db, PULL)).marked, 0);
  same('a pull of the whole history looks at it', (await S.markCardCopies(db, Object.assign({}, PULL, { since: '2026-07-01' }))).marked, 1);

  console.log('the category');
  db = fakeDb(world([line('k1', 'extra'), line('c1', 'main', { classification: 'travel', category_source: 'rule' })])); r = await S.markCardCopies(db, PULL);
  same('a rule’s category only on the copy goes to the line that stays', [st(db, 'k1').classification, st(db, 'k1').category_source, marksOf(db)[0].details.category_carried, marksOf(db)[0].details.kept_before.classification], ['travel', 'rule', 'travel', null]);
  db = fakeDb(world([line('k1', 'extra', { category_source: 'cleared' }), line('c1', 'main', { classification: 'travel', category_source: 'rule' })])); await S.markCardCopies(db, PULL);
  same('a person took it off there: it stays off', [st(db, 'k1').classification, st(db, 'k1').category_source], [null, 'cleared']);
  db = fakeDb(world([line('k1', 'extra', { classification: 'meals', category_source: 'classification' }), line('c1', 'main', { classification: 'travel', category_source: 'rule' })])); await S.markCardCopies(db, PULL);
  same('a person’s category on the line that stays is never changed', [st(db, 'k1').classification, st(db, 'k1').category_source, st(db, 'c1').review_status], ['meals', 'classification', 'duplicate']);

  console.log('where it runs');
  var route = fs.readFileSync(path.join(root, 'src/app/api/plaid/transactions/route.js'), 'utf8');
  check('the bank pull imports it', /import \{ markCardCopies \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/card-copies-server'/.test(route));
  check('it runs after the pending lines are settled and after the category rules', route.indexOf('await settlePendingLines(') < route.indexOf('await markCardCopies(') && route.indexOf('await runRulesAndRecord(') < route.indexOf('await markCardCopies('));
  check('it runs only for the company books, and it can never stop the pull', /if \(synced > 0 && !bankOnly\) \{ try \{ cardCopy = await markCardCopies\(/.test(route) && /catch \(eCC\) \{ cardCopy = null; \}/.test(route));
  var code = fs.readFileSync(path.join(root, 'src/lib/card-copies-server.js'), 'utf8') + fs.readFileSync(path.join(root, 'src/lib/card-copies.js'), 'utf8');
  check('nothing is ever deleted', !/\.delete\(|bank_duplicate_remove/.test(code));
  console.log('\n' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('✗ FAIL: the test stopped: ' + (e && e.stack)); process.exit(1); });
