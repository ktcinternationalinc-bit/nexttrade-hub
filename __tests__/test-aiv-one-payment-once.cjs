// v55.83-AIV (Max, 23 Dec 2026): "if there's anything previously to that, it should update it, and it should not have any duplicates.
// Always check for duplicates and filter out the duplicates."
// The REAL statement import route and the real check of the bank sync, on an in-memory database with invented names and amounts.
//   1 the rule itself        2 a statement after the bank link       3 the bank link after a statement
//   4 the walls (company, account, money, cheque)                    5 lines a person must answer
//   6 the duplicate list and what the Hub may remove by itself       7 private accounts, every copy        8 the statement finds its account
//   9 a quiet month, and the first printed opening balance              10 whose statement is it: the heading decides, not who was paid
'use strict';
const path = require('path'); const Module = require('module');
const root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
require(path.join(root, 'node_modules/sucrase/register'));
const MemDB = require('./helpers/memdb-wires.js');
let passed = 0, failed = 0;
function check(label, ok, extra) { if (ok) { passed++; } else { failed++; } console.log((ok ? '  ✓ ' : '  ✗ FAIL: ') + label + (ok ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).slice(0, 700))); }
function stub(file, exp) { const id = require.resolve(file); const m = new Module(id); m.filename = id; m.loaded = true; m.exports = exp; require.cache[id] = m; }

let db = null;
stub('@supabase/supabase-js', { createClient: () => db });
stub(path.join(root, 'src/lib/verified-caller.js'), { verifiedCaller: async () => ({ userId: 'person-1' }) });
stub(path.join(root, 'src/lib/server-permissions.js'), { assertPermission: async () => ({ ok: true }), loadUserPermissions: async () => ({ isSuperAdmin: true }) });
stub(path.join(root, 'src/lib/duplicates-server.js'), { autoTwinCheck: async () => ({ removed: 0, to_review: 0 }) });
stub(path.join(root, 'src/lib/wire-auto-match.js'), { autoMatchSentWires: async () => null });
stub(path.join(root, 'src/lib/wire-vendor-auto-close.js'), { autoCloseVendorWires: async () => null });
stub(path.join(root, 'src/lib/rtm-wire-plan-server.js'), { autoLinkRtmWirePlans: async () => null });
const route = require(path.join(root, 'src/app/api/accounting/statement-import/route.js'));
const privateRoute = require(path.join(root, 'src/app/api/accounting/private-accounts/route.js'));
const { compareLines, pairAcrossDays, shiftDay, dayGap } = require(path.join(root, 'src/lib/bank-same-line.js'));
const { dedupeImportedRows } = require(path.join(root, 'src/lib/bank-import-dedupe.js'));
const { findDuplicates, twinAutoPicks, realAccounts } = require(path.join(root, 'src/lib/duplicate-detect.js'));
const { keepCopiesPrivate } = require(path.join(root, 'src/lib/bank-private-copies.js'));
const { COMPANIES } = require(path.join(root, 'src/lib/companies.js'));
const KTC = COMPANIES.ktc.id, RTM = COMPANIES.rtm.id;

let n = 0;
const link = (day, amt, name, extra) => { n++; const out = amt > 0; return Object.assign({ id: 'l' + n, connection_id: 'c-link', account_id: 'pnc-link', wave_business_id: KTC, date: day, posted_date: day, amount: amt, amount_abs: Math.abs(amt), direction: out ? 'out' : 'in', name, iso_currency: 'USD', pending: false, review_status: 'unreviewed', plaid_transaction_id: 'bank-' + n, bank_source: 'PNC', check_number: null }, extra || {}); };
const stmt = (day, amt, name, extra) => link(day, amt, name, Object.assign({ id: 's' + (n + 1), connection_id: 'c-hand', account_id: 'manual-acct-1', plaid_transaction_id: 'manual-old-' + (n + 1), bank_source: '[PDF] PNC' }, extra || {}));
const row = (date, amt, name, extra) => Object.assign({ date, amount_abs: Math.abs(amt), direction: amt > 0 ? 'out' : 'in', name }, extra || {});
function base(lines) {
  return {
    bank_connections: [
      { id: 'c-link', institution_id: 'ins_13', institution_name: 'PNC', status: 'active', wave_business_id: KTC, created_at: '2026-11-01' },
      { id: 'c-hand', institution_id: null, institution_name: 'PNC', status: 'manual', wave_business_id: KTC, created_at: '2026-10-01' },
      { id: 'c-chase', institution_id: 'ins_56', institution_name: 'Chase', status: 'active', wave_business_id: KTC, created_at: '2026-10-01' },
      { id: 'c-rtm', institution_id: null, institution_name: 'PNC', status: 'manual', wave_business_id: RTM, created_at: '2026-10-01' }],
    plaid_accounts: [
      { plaid_account_id: 'pnc-link', connection_id: 'c-link', name: 'CHECKING', mask: '9001', wave_business_id: KTC, is_private: false },
      { plaid_account_id: 'manual-acct-1', connection_id: 'c-hand', name: 'Business Checking', mask: '9001', wave_business_id: KTC, is_private: false },
      { plaid_account_id: 'chase-1', connection_id: 'c-chase', name: 'CHASE CHECKING', mask: '9001', wave_business_id: KTC, is_private: false },
      { plaid_account_id: 'manual-acct-rtm', connection_id: 'c-rtm', name: 'RTM Checking', mask: '9001', wave_business_id: RTM, is_private: false },
      { plaid_account_id: 'pnc-2', connection_id: 'c-link', name: 'SAVINGS', mask: '9002', wave_business_id: KTC, is_private: false }],
    bank_transactions: lines || [], hub_audit_log: [], bank_duplicate_dismissals: [],
  };
}
function open(lines) { // the in-memory upsert gives no id; the real database does
  db = new MemDB(base(lines));
  const from = db.from.bind(db);
  db.from = t => { const q = from(t); const run = q.run.bind(q); q.run = () => { const r = run(); db.t[t].forEach((x, i) => { if (!x.id) { x.id = t + '-new-' + i; } }); return r; }; return q; };
  return db;
}
async function send(rows, extra) {
  const res = await route.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(Object.assign({ action: 'import_rows', target_plaid_account_id: 'manual-acct-1', source_format: 'pdf', statement_account_last4: '9001', rows }, extra || {})) }));
  return Object.assign({ http: res.status }, await res.json());
}
const lines = () => db.t.bank_transactions;
const older = () => link('2026-10-01', 3, 'OLD LINE SAMPLE'); // the bank link was already there before the statement's days
const seenBy = (rows, seen, opts) => dedupeImportedRows(rows, seen, { 'manual-acct-1': 'pnc-link' }, (opts && opts.known) || {}, Object.assign({ oneDay: true, coverFrom: '2026-01-01' }, opts || {}));
const mem = JSON.stringify;

(async () => {
  console.log('AIV: one bank payment is in the Hub once');
  // ── 1 the rule ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const say = (a, b) => compareLines({ name: a }, { name: b });
  check('1a: the same words in another order, and masks written another way, are the same line',
    say('A9080 ACH PMT SAMPLECARD EPAYMENT', 'SAMPLECARD EPAYMENT ACH PMT ACH A9080') === 'same' && say('WITHDRAWAL *1922', 'WITHDRAWAL xxxxx1922') === 'same' && say('LOAN PAYMENT *0000 *7422', 'LOAN PAYMENT x0000 xxxxxxxxxxxx7422') === 'same');
  check('1b: a longer statement text (REF, BEN, a name cut off by the bank) is the same line', say('DOMESTIC ASSIST WIRE SAMPLE ENTE', 'DOMESTIC ASSIST WIRE SAMPLE ENTERPRISES REF:0814MMQ BEN:SAMPLE # YRREF:268EJ') === 'same');
  check('1c: other numbers or other names are not', say('DEPOSIT *1111', 'DEPOSIT *7936') === 'other' && say('ACME FREIGHT', 'BETA FREIGHT') === 'other');
  check('1d: two cheque numbers are two payments, in their own field or in the words', compareLines({ name: 'CHECK', check_number: '1001' }, { name: 'CHECK', check_number: '1002' }) === 'different' && say('CHECK 1234', 'CHECK 1235') === 'different');
  check('1e: a description that says nothing ("DEPOSIT", or a date from an old upload) is weak, never "the same"', say('DEPOSIT', 'DEPOSIT *7936') === 'weak' && say('SAMPLE MERCHANT DEPOSIT *3998', '2026-08-03') === 'weak');
  check('1f: days are counted over a month and a year end', shiftDay('2026-12-31', 1) === '2027-01-01' && shiftDay('2026-03-01', -1) === '2026-02-28' && dayGap('2027-01-01', '2026-12-31') === 1);

  // ── 2 a statement after the bank link ───────────────────────────────────────────────────────────────────────────────────────────
  open([older(), link('2026-11-04', -500, 'DEPOSIT *7936'), link('2026-11-06', 75.5, 'ACME FREIGHT ACH A9080')]);
  let r = await send([row('2026-11-03', -500, 'DEPOSIT xxxxx7936'), row('2026-11-05', 75.5, 'ACH A9080 ACME FREIGHT'), row('2026-11-10', 20, 'NEW FEE SAMPLE')]);
  check('2a: the statement dates each line one day before the bank link: both left out, only the new line is added', r.ok && r.imported === 1 && r.skipped_existing === 2 && r.skipped_one_day === 2 && lines().length === 4, r);
  r = await send([row('2026-11-03', -500, 'DEPOSIT xxxxx7936'), row('2026-11-05', 75.5, 'ACH A9080 ACME FREIGHT'), row('2026-11-10', 20, 'NEW FEE SAMPLE')]);
  check('2b: the same file again adds nothing', r.imported === 0 && r.skipped_existing === 3 && r.to_check.length === 0 && lines().length === 4, r);
  r = await send([row('2026-11-10', 20, 'NEW FEE SAMPLE'), row('2026-10-02', 11, 'OLDER LINE SAMPLE'), row('2026-11-12', 33, 'LATER LINE SAMPLE')]);
  check('2c: an overlapping statement brings only what is missing, older dates too', r.imported === 2 && r.skipped_existing === 1 && lines().length === 6, r);
  open([link('2026-11-04', 100, 'ACME FREIGHT')]);
  r = await send([row('2026-11-04', 100, 'ACME FREIGHT INVOICE 5'), row('2026-11-04', 100, 'ACME FREIGHT INVOICE 6')]);
  check('2d: two equal payments on one day, one of them already here: the other one is added', r.imported === 1 && r.skipped_existing === 1, r);
  open([]);
  r = await send([row('2026-11-04', 100, 'ACME FREIGHT'), row('2026-11-04', 100, 'ACME FREIGHT')]);
  check('2e: two equal lines of one day on the statement are two payments', r.imported === 2 && lines().length === 2, r);
  r = await send([row('2026-11-04', 100, 'ACME FREIGHT'), row('2026-11-04', 100, 'ACME FREIGHT')]);
  check('2f: and stay two when the file is sent again', r.imported === 0 && r.skipped_existing === 2 && lines().length === 2, r);
  open([]);
  r = await send([row('2026-11-03', 100, 'ACME FREIGHT'), row('2026-11-04', 100, 'ACME FREIGHT')]);
  check('2g: the same payment on two days in a row, both on the statement: two payments', r.imported === 2, r);
  open([older(), link('2026-11-04', 100, 'ACME FREIGHT'), link('2026-11-05', 100, 'ACME FREIGHT')]);
  r = await send([row('2026-11-03', 100, 'ACME FREIGHT'), row('2026-11-04', 100, 'ACME FREIGHT')]);
  check('2h: two days in a row on the statement and one day later on the link: both are already here, nothing is added or asked', r.imported === 0 && r.skipped_existing === 2 && r.to_check.length === 0, r);
  open([link('2026-11-04', 100, 'ACME FREIGHT')]);
  r = await send([row('2026-11-03', 100, 'ACME FREIGHT'), row('2026-11-04', 100, 'ACME FREIGHT')]);
  check('2i: one of the two is here: exactly one is added', r.imported === 1 && r.skipped_existing === 1, r);
  open([link('2026-11-05', 100, 'ACME FREIGHT')]);
  r = await send([row('2026-11-03', 100, 'ACME FREIGHT')]);
  check('2j: two days apart is another payment', r.imported === 1 && r.to_check.length === 0, r);
  open([older(), link('2026-11-04', -640, 'SAMPLE MERCHANT DEPOSIT *3998')]);
  const before = mem(lines()[1]);
  await send([row('2026-11-03', -640, 'MERCHANT DEPOSIT SAMPLE xx3998')]);
  check('2k: the line that was here is not touched (its category, match and review stay)', lines().length === 2 && mem(lines()[1]) === before);
  open([link('2026-11-01', 100, 'ACME FREIGHT')]);
  r = await send([row('2026-10-31', 100, 'ACME FREIGHT')]);
  check('2l: the bank link starts on 1 Nov; the statement line of 31 Oct may be a payment the link never saw: asked, not left out', r.imported === 0 && r.to_check.length === 1 && r.skipped_existing === 0, r);
  open([older(), link('2026-10-31', 100, 'ACME FREIGHT')]);
  r = await send([row('2026-11-01', 100, 'ACME FREIGHT')]);
  check('2m: a link line dated BEFORE the statement line is not how banks do it: asked, not left out', r.imported === 0 && r.to_check.length === 1 && r.skipped_existing === 0, r);
  open([older(), link('2026-11-04', 100, 'ACME FREIGHT'), stmt('2026-11-03', 100, 'ACME FREIGHT INV 7')]);
  r = await send([row('2026-11-03', 100, 'ACME FREIGHT INV 8')]);
  check('2n: a link line that already has its statement line is not used up a second time: asked', r.imported === 0 && r.to_check.length === 1, r);

  // ── 3 the bank link after a statement ───────────────────────────────────────────────────────────────────────────────────────────
  let d = seenBy([link('2026-11-04', -500, 'DEPOSIT *7936'), link('2026-11-10', 20, 'NEW FEE SAMPLE')], [stmt('2026-11-03', -500, 'DEPOSIT xxxxx7936')]);
  check('3a: a sync leaves out the line the statement brought in the day before', d.rows.length === 1 && d.one_day === 1 && d.skipped === 1 && d.to_check === 0, d);
  d = seenBy([link('2026-11-04', -500, 'SAMPLE MERCHANT DEPOSIT *3998')], [stmt('2026-11-03', -500, '2026-11-03')]);
  check('3b: also when an old upload stored only a date as the words, and there is one candidate on each side', d.one_day === 1 && d.rows.length === 0, d);
  d = seenBy([link('2026-11-04', -500, 'SAMPLE MERCHANT DEPOSIT *3998'), link('2026-11-02', -500, 'ACME CUSTOMER')], [stmt('2026-11-03', -500, '2026-11-03')]);
  check('3c: with two candidates nothing is dropped: both come in, and one is counted for a person', d.rows.length === 2 && d.one_day === 0 && d.to_check === 1, d);
  d = seenBy([link('2026-11-04', 100, 'ACME FREIGHT')], [stmt('2026-11-03', 100, 'BETA PLUMBING')]);
  check('3d: other words one day apart: the line comes in, counted for a person', d.rows.length === 1 && d.to_check === 1 && d.one_day === 0, d);
  d = seenBy([link('2026-11-04', 100, 'ACME FREIGHT')], [link('2026-11-03', 100, 'ACME FREIGHT')]);
  check('3e: two lines of the bank link on two days are two payments, always', d.rows.length === 1 && d.one_day === 0 && d.to_check === 0, d);
  d = seenBy([link('2026-11-04', 100, 'ACME FREIGHT'), link('2026-11-05', 100, 'ACME FREIGHT')], [stmt('2026-11-03', 100, 'ACME FREIGHT')]);
  check('3f: one statement line stands for one bank line only', d.rows.length === 1 && d.one_day === 1, d);
  d = seenBy([link('2026-11-01', 100, 'ACME FREIGHT')], [stmt('2026-10-31', 100, 'ACME FREIGHT')], { coverFrom: '2026-11-01' });
  check('3g: a statement line older than this pull may belong to a bank line the pull does not show: the new line comes in, for a person', d.rows.length === 1 && d.to_check === 1 && d.one_day === 0, d);
  const held = link('2026-11-04', 100, 'ACME FREIGHT');
  d = seenBy([held], [stmt('2026-11-03', 100, 'ACME FREIGHT')], { known: { [held.plaid_transaction_id]: true } });
  check('3h: a line the Hub already has from the link is refreshed, never dropped and never asked again', d.rows.length === 1 && d.skipped === 0 && d.to_check === 0, d);
  d = seenBy([link('2026-11-04', 100, 'ACME FREIGHT', { pending: true })], [stmt('2026-11-03', 100, 'ACME FREIGHT')]);
  check('3i: a pending line is never dropped this way', d.rows.length === 1 && d.one_day === 0, d);
  const plain = dedupeImportedRows([link('2026-11-04', 100, 'ACME FREIGHT')], [stmt('2026-11-03', 100, 'ACME FREIGHT')], { 'manual-acct-1': 'pnc-link' }, {});
  check('3j: callers that do not ask for the one-day look get the old answer', plain.rows.length === 1 && plain.skipped === 0, plain);

  d = seenBy([link('2026-11-03', 100, 'ACME FREIGHT')], [stmt('2026-11-04', 100, 'ACME FREIGHT')]);
  check('3k: a link line dated before the statement line comes in, counted for a person', d.rows.length === 1 && d.to_check === 1 && d.one_day === 0, d);
  d = seenBy([link('2026-11-04', 100, 'ACME FREIGHT')], [stmt('2026-11-03', 100, 'ACME FREIGHT', { plaid_transaction_id: 'manual-hand-77' })]);
  check('3l: a line somebody TYPED is not a bank statement: the bank line one day later comes in, counted for a person', d.rows.length === 1 && d.to_check === 1 && d.one_day === 0, d);

  // ── 4 the walls ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const wall = async (label, l) => { open([l]); const w = await send([row('2026-11-03', 100, 'ACME FREIGHT')]); check('4: ' + label, w.imported === 1 && w.skipped_existing === 0 && w.to_check.length === 0, w); };
  await wall('another company with the same bank and last four never answers', link('2026-11-04', 100, 'ACME FREIGHT', { account_id: 'manual-acct-rtm', wave_business_id: RTM }));
  await wall('another bank with the same last four never answers', link('2026-11-04', 100, 'ACME FREIGHT', { account_id: 'chase-1' }));
  await wall('another account of the same bank never answers', link('2026-11-04', 100, 'ACME FREIGHT', { account_id: 'pnc-2' }));
  await wall('one cent more never answers', link('2026-11-04', 100.01, 'ACME FREIGHT'));
  await wall('money in never answers for money out', link('2026-11-04', -100, 'ACME FREIGHT'));
  await wall('another currency never answers', link('2026-11-04', 100, 'ACME FREIGHT', { iso_currency: 'CAD' }));
  await wall('a pending line never answers', link('2026-11-04', 100, 'ACME FREIGHT', { pending: true }));
  await wall('a removed copy never answers', link('2026-11-04', 100, 'ACME FREIGHT', { review_status: 'duplicate' }));
  open([link('2026-11-04', 100, 'CHECK 1001')]);
  r = await send([row('2026-11-03', 100, 'CHECK 1002')]);
  check('4: another cheque number never answers and is not even asked', r.imported === 1 && r.to_check.length === 0, r);
  open([link('2026-11-03', 100, 'CHECK 1001')]);
  r = await send([row('2026-11-03', 100, 'CHECK 1002'), row('2026-11-03', 100, 'CHECK 1001')]);
  check('4: two cheques of the same amount on the same day: the one the Hub has is left out, the other one is saved', r.imported === 1 && r.skipped_existing === 1 && lines().some(t => t.name === 'CHECK 1002'), r);

  open([link('2026-11-03', 100, 'CHECK 1001')]);
  r = await send([row('2026-11-03', 100, 'CHECK 1002')]);
  check('4: a cheque alone on the statement is saved, also when the Hub has another cheque of that amount on that day', r.imported === 1 && r.skipped_existing === 0, r);

  // ── 5 lines a person must answer ────────────────────────────────────────────────────────────────────────────────────────────────
  open([link('2026-11-04', 100, 'ACME FREIGHT')]);
  const ask = [row('2026-11-03', 100, 'BETA PLUMBING'), row('2026-11-08', 7, 'SMALL FEE SAMPLE')];
  r = await send(ask);
  check('5a: same amount one day apart with other words: not saved, handed back with both lines; the rest of the statement is saved',
    r.imported === 1 && r.to_check.length === 1 && r.to_check[0].name === 'BETA PLUMBING' && r.to_check[0].hub_name === 'ACME FREIGHT' && r.to_check[0].hub_date === '2026-11-04' && lines().length === 2, r);
  const { markTwoPayments, chunksByDate } = require(path.join(root, 'src/lib/transaction-pdf-batch.js'));
  r = await send(markTwoPayments(ask, r.to_check[0]));
  check('5b: "Two payments": the same lines go again with that one marked, and only that one is added', r.imported === 1 && r.skipped_existing === 1 && r.to_check.length === 0 && lines().length === 3, r);
  check('5c: the answer is remembered, so the duplicate list does not ask again', db.t.bank_duplicate_dismissals.length === 1 && db.t.bank_duplicate_dismissals[0].dismissed_by === 'person-1', db.t.bank_duplicate_dismissals);
  r = await send(ask);
  check('5d: the same file a third time adds nothing and asks nothing', r.imported === 0 && r.skipped_existing === 2 && r.to_check.length === 0, r);
  const twice = [row('2026-11-03', 9, 'A'), row('2026-11-03', 9, 'A')];
  check('5e: marking one of two equal lines marks one', markTwoPayments(twice, twice[0]).filter(x => x.two_payments).length === 1 && !twice.some(x => x.two_payments));
  const day = chunksByDate([].concat(Array.from({ length: 999 }, (_, i) => row('2026-11-01', i + 1, 'X')), [row('2026-11-02', 5, 'SAME'), row('2026-11-02', 5, 'SAME')]));
  check('5f: a long CSV is never cut inside one day (the second of two equal payments looked like one the Hub had)', day.length === 2 && day[1].length === 2);

  // ── 6 the duplicate list ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const real = realAccounts([{ plaid_account_id: 'pnc-link', mask: '9001', institution_name: 'PNC', connection_status: 'active' }, { plaid_account_id: 'manual-acct-1', mask: '9001', institution_name: 'PNC', connection_status: 'manual' }]);
  const dup = (a, b) => { const L = [a, b]; const g = findDuplicates(L, { real }).groups; const by = {}; L.forEach(x => { by[x.id] = x; }); return { g, picks: twinAutoPicks(g, by) }; };
  let q = dup(link('2026-11-04', 100, 'DEPOSIT *7936'), stmt('2026-11-03', 100, 'DEPOSIT xxxxx7936', { review_status: 'reviewed' }));
  check('6a: an older double one day apart is listed as the same bank line, the copy with the work is the one to keep, and the Hub removes nothing by itself',
    q.g.length === 1 && q.g[0].kind === 'same_line' && /one day apart/.test(q.g[0].why[0]) && /^s/.test(q.g[0].suggest_keep_id) && q.picks.length === 0, q);
  q = dup(link('2026-11-03', 100, 'DEPOSIT *7936'), stmt('2026-11-03', 100, 'DEPOSIT xxxxx7936'));
  check('6b: words that only look alike are never removed automatically, even on the same day', q.g.length === 1 && q.picks.length === 0, q);
  q = dup(link('2026-11-03', 100, 'ACME FREIGHT'), link('2026-11-03', 100, 'ACME FREIGHT', { account_id: 'manual-acct-1' }));
  check('6c: what the Hub did remove by itself (same day, same words, two connections) it still does', q.picks.length === 1, q);
  q = dup(link('2026-11-04', 100, 'CHECK 1001'), stmt('2026-11-03', 100, 'CHECK 1002'));
  check('6d: two cheques are not offered', q.g.length === 0, q);
  q = dup(link('2026-11-04', 100, 'ACME FREIGHT'), stmt('2026-11-03', 100, 'BETA PLUMBING', { account_id: 'pnc-link' }));
  check('6e: a line the sync counted "for a person" is in the list, as possible', q.g.length === 1 && q.g[0].kind === 'possible', q);

  // ── 7 private accounts ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const priv = () => db.t.plaid_accounts.filter(a => a.is_private).map(a => a.plaid_account_id).sort().join(',');
  open([]); db.t.plaid_accounts[1].is_private = true;
  let k = await keepCopiesPrivate(db, ['pnc-link', 'pnc-2', 'chase-1']);
  check('7a: a bank link of an account that is private in the Hub starts private; other accounts and other banks do not', k.marked.join(',') === 'pnc-link' && priv() === 'manual-acct-1,pnc-link', [k, priv()]);
  open([]); db.t.plaid_accounts[1].is_private = true; db.t.bank_connections[1].status = 'archived';
  k = await keepCopiesPrivate(db, ['pnc-link']);
  check('7b: also when the private copy sits on a removed link', k.marked.join(',') === 'pnc-link');
  for (const table of ['plaid_accounts', 'bank_connections']) {
    open([]); db.t.plaid_accounts[1].is_private = true;
    const f0 = db.from; db.from = t => { const x = f0(t); if (t === table) { x.run = () => ({ data: null, error: { message: 'timeout' } }); } return x; };
    let threw = false; try { await keepCopiesPrivate(db, ['pnc-link']); } catch (e) { threw = true; }
    check('7c: when ' + table + ' cannot be read it stops the caller (no line is saved unprotected)', threw);
  }
  const setPrivate = async on => (await privateRoute.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify({ action: 'set', plaid_account_id: 'pnc-link', private: on }) }))).json();
  open([]); let p = await setPrivate(true);
  check('7d: Make private marks the bank link and its statements together, and says which', p.ok && p.copies.slice().sort().join(',').indexOf('manual-acct-1,') === 0 && p.copies.includes('pnc-link') && !db.t.plaid_accounts[2].is_private && !db.t.plaid_accounts[4].is_private, p);
  p = await setPrivate(false); check('7e: and opens them together', p.ok && priv() === '', priv());

  // ── 8 the statement finds its account ───────────────────────────────────────────────────────────────────────────────────────────
  const targets = async scope => (await (await route.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify({ action: 'targets', company_scope: scope }) }))).json()).accounts;
  const BS = require(path.join(root, 'src/lib/bank-sections.js'));
  open([]); let t = await targets(KTC);
  check('8a: an account with a bank link and statements is one choice (the link)', t.filter(a => a.mask === '9001').map(a => a.plaid_account_id).sort().join(',') === 'chase-1,pnc-link', t);
  check('8b: bank + last four picks it; the last four alone do not, when two banks have them', BS.targetForStatement(t, { mask: '9001', bank: 'PNC Bank' }).plaid_account_id === 'pnc-link' && BS.targetForStatement(t, { mask: '9001', bank: 'Chase' }).plaid_account_id === 'chase-1' && BS.targetForStatement(t, { mask: '9001', bank: '' }) === null && BS.targetForStatement(t, { mask: '9002', bank: '' }).plaid_account_id === 'pnc-2');
  open([]); db.t.plaid_accounts[1].is_private = true; t = await targets(KTC);
  check('8c: with a private copy the private one receives the lines, and the screen is not told which accounts are private', t.some(a => a.plaid_account_id === 'manual-acct-1') && !t.some(a => a.plaid_account_id === 'pnc-link') && !/private/.test(mem(t)), t);
  t = await targets(RTM); check('8d: another company’s account with the same bank and last four stays its own choice', t.length === 1 && t[0].plaid_account_id === 'manual-acct-rtm', t);
  open([]); r = await send([row('2026-11-03', 5, 'X FEE')], { statement_account_last4: '1234' });
  check('8e: the server still refuses a PDF whose last four are not the account’s', r.http === 409 && lines().length === 0, r);
  check('8f: the file name of a CSV picks the account only with a bank name and the last four of a known account', BS.accountInFileName('Chase9001_Activity20261101.CSV', t.concat([{ mask: '9001', institution: 'Chase' }])).bank === 'Chase' && BS.accountInFileName('Chase_2026.csv', [{ mask: '9001', institution: 'Chase' }]) === null && BS.accountInFileName('9001.csv', [{ mask: '9001', institution: 'Chase' }]) === null);

  console.log('9. A quiet month, and the first printed opening balance');
  const { readTransactionBatch, pdfState, importTransactionBatch } = require(path.join(root, 'src/lib/transaction-pdf-batch.js'));
  const { readTransactionStatement } = require(path.join(root, 'src/lib/transaction-statement-reader.js'));
  const page = l => l.flatMap((x, i) => x.split('|').map((str, c) => ({ str, x: 15 + c * 130, y: 720 - i * 16, w: str.length * 4 })));
  const sum = ['Balance Summary', 'Beginning|Deposits and|Checks and other|Ending', 'balance|other additions|deductions|balance'];
  const feb = readTransactionStatement([page(['PNC Bank Business Checking', 'For the period 02/01/2025 to 02/28/2025', 'Primary account number: XX-XXXX-9001']),
    page(sum.concat(['100.00|50.00|4.00|146.00', 'Average ledger|Average collected', '120.00|120.00', 'Total|1|50.00|Total|1|4.00', 'Daily Balance', 'Date|Ledger balance', '02/01|100.00', '02/06|146.00', 'Activity Detail',
      'Deposits and Other Additions', 'Date posted|Amount|Transaction description', '02/04|50.00|Deposit', 'Checks and Other Deductions', 'Service Charges and Fees', 'Date|Transaction|Reference', 'posted|Amount|description|number', '02/06|4.00|Service Charge'])),
    page(['Total For Services Used This Period 1.00'])]);
  const mar = readTransactionStatement([page(['PNC Bank', 'Business Checking', 'For the period 03/01/2025 to 03/31/2025', 'Primary account number: XX-XXXX-9001', 'Page 1 of 2'].concat(sum, ['146.00|0.00|0.00|146.00'])),
    page(['Business Checking - continued|Page 2 of 2', 'Total|0|0.00|Total|0|0.00'])]);
  check('9a: the first statement keeps its printed opening (100.00) and closing, next to the bank it names', feb.openingMinor === 10000 && feb.closingMinor === 14600 && feb.bankName === 'PNC Bank' && feb.rows.length === 2, feb);
  check('9b: a month without lines is a checked quiet month that opens where the last one closed', mar.noActivity === true && mar.openingMinor === 14600 && mar.closingMinor === 14600 && mar.bankName === 'PNC Bank', mar);
  open([]); const pnc = { plaid_account_id: 'pnc-link', mask: '9001' }; const asked = [];
  const post = async body => { asked.push(body); const res = await route.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) })); return res.json(); };
  const both = async () => { let q = await readTransactionBatch([Object.assign({ name: 'Feb.pdf' }, feb), Object.assign({ name: 'Mar.pdf' }, mar)], x => x, () => {}, () => false); const st = q.map(i => pdfState(i, pnc)); await importTransactionBatch(q, () => pnc, post, i => { q = q.map(o => (o.id === i.id ? i : o)); }, () => false); return { q, st }; };
  let b = await both();
  check('9c: February is saved, the quiet March sends nothing and is said to have no activity', b.st.sort().join() === 'No activity,Ready' && asked.length === 1 && lines().length === 2, { st: b.st, n: asked.length, l: lines().length });
  b = await both();
  check('9d: the same two files again: nothing is added', lines().length === 2 && asked.length === 2, lines().length);

  console.log('10. Whose statement is it: the heading decides, not who was paid');
  const { readStatement, bankOfStatement } = require(path.join(root, 'src/lib/statement-reader.js'));
  const pncHead = ['PNC Bank', 'Business Checking', 'Primary account number: XXXX-9001', 'Page 1 of 2', 'For the period 02/01/2025 to 02/28/2025'].concat(sum, ['0.00|25.00|7.00|18.00']);
  const pncWith = (inWords, outWords, head) => [page(head || pncHead), page(['Page 2 of 2', 'Total|1|25.00|Total|1|7.00', 'Activity Detail', 'Deposits and Other Additions', '02/04|25.00|' + inWords, 'Checks and Other Deductions', '02/10|7.00|' + outWords])];
  const plain10 = readStatement(pncWith('Deposit', 'Payment')).accounts[0];
  [['American Express refund', 'American Express payment'], ['Chase refund', 'Chase payment'], ['M&T Bank transfer', 'M&T Bank transfer']].forEach(w => {
    const p = pncWith(w[0], w[1]), got = readStatement(p), acc = got.accounts[0];
    check('10a: a PNC statement whose lines name "' + w[1] + '" is still PNC, with its balances checked', got.bank === 'pnc' && got.bankName === 'PNC Bank' && acc.checked === true && acc.opening === 0 && acc.closing === 1800 && acc.lines.length === plain10.lines.length && bankOfStatement(p) === 'PNC Bank', { bank: got.bank, checked: acc.checked, closing: acc.closing, name: bankOfStatement(p) });
  });
  const other10 = (head, rows) => [page(head.concat(rows))];
  const named = ['12/03|PNC BANK PAYMENT|25.00', '12/04|PNC BANK PAYMENT|26.00', '12/05|PNC BANK TRANSFER|27.00'];
  [['American Express', 'amex', ['American Express', 'Business Gold Card', 'Account Ending 9-01007', 'Statement period 12/01/2025 to 12/31/2025']],
    ['American Express', 'amex', ['Business Gold Card', 'www.americanexpress.com', 'Account ending in 1007', 'Statement period 12/01/2025 to 12/31/2025']],
    ['Chase', 'chase', ['JPMorgan Chase Bank, N.A.', 'Chase Business Checking', 'Account number: 000000009003', 'December 01, 2025 through December 31, 2025']],
    ['M&T Bank', 'mt', ['M&T Bank', 'Business Checking', 'Account number: 000000009004', 'Statement period 12/01/2025 to 12/31/2025']]].forEach(c => {
    const p = other10(c[2], ['TRANSACTION DETAIL', 'Date|Description|Amount'].concat(named));
    check('10b: a statement headed "' + c[2][0] + '" is ' + c[0] + ', also when three lines name PNC', bankOfStatement(p) === c[0] && readStatement(p).bank === c[1], { name: bankOfStatement(p), bank: readStatement(p).bank });
  });
  const noName = pncWith('American Express refund', 'American Express payment', ['Business Checking'].concat(pncHead.slice(1)));
  check('10c: a heading that names no bank: the importer is told nothing (a person picks), and the lines never make it an American Express statement', bankOfStatement(noName) === '' && readStatement(noName).bank === null, { name: bankOfStatement(noName), bank: readStatement(noName).bank });
  const two = other10(['PNC Bank', 'CHASE IMPORTS SAMPLE LLC', 'Primary account number: XXXX-9001'], ['Activity Detail'].concat(named));
  check('10d: a customer whose name sounds like a bank stands under the bank’s own name: the one printed first wins', bankOfStatement(two) === 'PNC Bank', bankOfStatement(two));

  console.log('\nAIV one payment once: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
