// v55.83-AKR — a message about a bill, ready to send, and the Hub's own look at the bill before it counts as solved. Invented data only.
require('sucrase/register');
const fs = require('fs'), path = require('path');
const M = require('../src/lib/bill-message'), CH = require('../src/lib/chats'), PC = require('../src/lib/problem-check'), PS = require('../src/lib/problem-check-server'), BR = require('../src/lib/bill-row');
let ok = 0, bad = 0; const check = (n, v, more) => { if (v) { ok++; } else { bad++; console.log('FAILED ' + n + (more === undefined ? '' : ' ' + JSON.stringify(more))); } };
const ID = '11111111-2222-4333-8444-555555555555', ID2 = '11111111-2222-4333-8444-666666666666';
const bill = { id: ID, vendor_name: 'Example Haulers', bill_number: 'TEST 9001', release_number: '1002-9001', bill_date: '2026-12-01', total_amount: 126500, open: 126500, record_status: 'active', validation_status: 'pending' };
(async () => {
  const m = M.billMessage({ bill, day: () => 'Dec 1, 2026', note: '$126,500.00 vs a usual $1,850.00 (median of 63 others).', issues: ['Trucking billed more than the warehouse estimate', 'The bill has no file.'], extra: { extraCents: 12465000, estimateCents: 185000 } });
  check('the words, exactly', m.text === 'Please advise on this matter.\n\nBill TEST 9001 · Example Haulers · release 1002-9001\nAmount: $126,500.00. Bill date: Dec 1, 2026. Not paid.\n\nWhat is wrong:\n- $126,500.00 vs a usual $1,850.00 (median of 63 others).\n- Trucking billed more than the warehouse estimate\n- The bill has no file.\n\n$124,650.00 above the estimate of $1,850.00. Nobody has said yet who paid the extra.\nThe bill is not validated yet.\n\nOpen the bill: https://hub.ktcus.com/?bill=' + ID, m.text);
  check('subject and slot', m.subject === 'Bill TEST 9001 · Example Haulers' && m.slot === 'bill:' + ID, m);
  check('paid, partly paid, void', /\. Paid\./.test(M.billMessage({ bill: { ...bill, open: 0 } }).text) && /Still open: \$100\.00\./.test(M.billMessage({ bill: { ...bill, open: 100 } }).text) && !/Not paid|not validated/.test(M.billMessage({ bill: { ...bill, record_status: 'void' } }).text));
  check('no number, no issue, valid bill', M.billMessage({ bill: { ...bill, bill_number: '', validation_status: 'validated' } }).text === 'Please advise on this matter.\n\nBill without a number · Example Haulers · release 1002-9001\nAmount: $126,500.00. Bill date: 2026-12-01. Not paid.\n\nOpen the bill: https://hub.ktcus.com/?bill=' + ID);
  const long = M.billMessage({ bill, issues: Array.from({ length: 40 }, (_, i) => i + ' ' + 'x'.repeat(900)) });
  check('a long one keeps its link', long.text.length <= CH.CHAT_LINE_MAX - 300 && long.text.endsWith('?bill=' + ID) && / more, on the bill itself/.test(long.text), long.text.length);
  // the door
  check('the link is a door', JSON.stringify(CH.linkParts('Look\nOpen the bill: https://hub.ktcus.com/?bill=' + ID.toUpperCase() + '\nand Open the order: https://hub.ktcus.com/?order=9301')) === JSON.stringify([{ text: 'Look\n' }, { bill: ID }, { text: '\nand ' }, { order: '9301' }]));
  check('another site, more behind it, not an id: only words', ['https://hub.ktcus.com.evil.test/?bill=' + ID, 'https://evil.test/?bill=' + ID, 'https://hub.ktcus.com/?bill=' + ID + 'a', 'https://hub.ktcus.com/?bill=' + ID + '-1', 'https://hub.ktcus.com/?bill=12'].every(t => { const p = CH.linkParts(t); return p.length === 1 && p[0].text === t; }));
  // the check
  const c = PC.issuesIn(m.text); check('the issues are read back', JSON.stringify(c) === JSON.stringify({ bill: ID, keys: ['bill_validated', 'bill_extra'] }), c);
  check('nothing left to check', PC.issuesIn(M.billMessage({ bill: { ...bill, validation_status: 'validated' } }).text) === null);
  check('clean', PC.cleanCheck({ bill: ID, keys: ['bill_validated'], line: 4 }).line === 4 && [{ bill: ID, keys: ['shipped'] }, { bill: ID, keys: [] }, { bill: 'x', keys: ['bill_validated'] }, { order: '1', keys: ['bill_validated'] }].every(x => PC.cleanCheck(x) === null));
  check('the words of the button', PC.mustWords(c) === 'the bill is validated, or taken out (void or deleted); and it is answered who paid the extra');
  const st = o => PC.checkState(c, o, 0).state;
  check('states', st({ status: 'active', validated: false, extra: 'asked' }) === 'open' && st({ status: 'active', validated: true, extra: 'asked' }) === 'open' && st({ status: 'active', validated: true, extra: 'answered' }) === 'done' && st({ status: 'active', validated: true, extra: 'none' }) === 'done' && st({ status: 'active', validated: true }) === 'unknown' && st({ status: 'void' }) === 'done' && st({ status: 'gone' }) === 'done' && st(null) === 'unknown');
  // read from the Hub: rows as the tables have them
  const world = { vendor_bills: [{ ...bill }, { ...bill, id: ID2, record_status: 'deleted' }], bill_extra_answers: [], pl_warehouse_settings: [], accounting_invoices: [] };
  const db = { fail: null, from(t) { let rows = world[t] || []; const q = { select: () => q, in: (k, v) => { rows = rows.filter(r => v.includes(r[k])); return q; }, eq: (k, v) => { rows = rows.filter(r => r[k] === v); return q; }, order: () => q, limit: () => q, range: () => q, maybeSingle: async () => ({ data: rows[0] || null, error: null }), then: (a, b) => Promise.resolve(db.fail === t ? { data: null, error: { message: 'down' } } : { data: rows, error: null }).then(a, b) }; return q; } };
  let s = await PS.billsSeen(db, [{ bill: ID, keys: ['bill_validated'] }, { bill: ID2, keys: ['bill_validated'] }]);
  check('seen: open, deleted', s[ID].status === 'active' && s[ID].validated === false && s[ID2].status === 'gone', s);
  s = await PS.billsSeen(db, [{ bill: ID, keys: ['bill_extra'] }]); check('no estimate any more: no extra', s[ID].extra === 'none', s);
  const press = (check_, now) => PS.checkOnPress(db, { check: { ...check_, line: 1 }, from: '2026-12-26T10:00:00Z' }, null, now || 0);
  check('press: still open, in words', JSON.stringify(await press({ bill: ID, keys: ['bill_validated'] })) === JSON.stringify({ state: 'open', words: ['The bill is still not validated.'] }));
  world.vendor_bills[0].validation_status = 'validated';
  check('press: validated', (await press({ bill: ID, keys: ['bill_validated'] })).state === 'done');
  db.fail = 'vendor_bills'; check('press: not readable = later, never solved', (await press({ bill: ID, keys: ['bill_validated'] })).state === 'later'); db.fail = null;
  db.fail = 'bill_extra_answers'; check('press: the answers not readable = later', (await press({ bill: ID, keys: ['bill_extra'] })).state === 'later'); db.fail = null;
  // the button
  const b = { ...bill, open: 5 };
  check('the button is there for whoever sees the bill', BR.billActions(b, { canManage: false, canWrite: true }).join() === 'history,message' && BR.billActions(b, { canManage: true }).indexOf('message') === -1 && BR.barActions(BR.billActions(b, { canManage: true, canWrite: true }), 'validate').left.includes('message'));
  const src = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const B = src('components/BillsTab.jsx'), P = src('app/page.jsx'), H = src('components/HubChats.jsx');
  check('the screen writes, never sends', /openNewMessage\(billMessage\(/.test(B) && /canWrite: chatsAreReady\(\)/.test(B) && /onBill=\{openBillHere\}/.test(P) && /\^\(order\|bill\):\/\.test\(next\)/.test(H) && /\^\(order\|bill\|meeting\):\|\^other\$/.test(H));
  check('the whole sentence of each check is in the message', m.text.includes(M.NOT_VALIDATED_SAY) && m.text.includes(M.EXTRA_SAY));
  console.log(ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FAILED', e); process.exit(1); });
