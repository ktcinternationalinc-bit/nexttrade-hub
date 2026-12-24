// Synthetic detail, PDF and API. No storage, network or database access.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
require('sucrase/register');
const file = path.resolve(__dirname, '../src/components/BankStatementsPortal.jsx');
const panel = new Module(file);
panel.filename = file;
panel.require = name => {
  if (name === '../lib/supabase') return {};
  if (name === '../lib/hub-fetch') return { hubFetch() { throw Error('offline'); } };
  return Module.createRequire(file)(name);
};
panel._compile(require('sucrase').transform(fs.readFileSync(file, 'utf8'), {
  transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', filePath: file
}).code, file);
const { startStatementMonth, statementComparison, reconcileAccountStatements } = panel.exports;

function fixture(opening = 0, lines = []) {
  const closing = opening + lines.reduce((sum, l) => sum + l.amount, 0);
  const pdf = { checked: true, verifiedNoActivity: !lines.length, unread: 0, fileId: 'pdf', lines,
    kind: 'bank', lastFour: '9876', opening, closing, periodFrom: '2026-02-01', periodTo: '2026-02-28' };
  const statement = { id: 's', revision: 4, status: 'open', effective: 'open', opening_minor: null,
    closing_minor: closing, closing_source: 'read', period_from: pdf.periodFrom, period_to: pdf.periodTo };
  const d = { ok: true, company: 'ktc', account: { kind: 'bank', bank_name: 'PNC', last_four: '9876' },
    statement, first_statement: true, prior: null, can_open_pdf: true, files: [{ id: 'pdf' }],
    rights: { manage: true, approve: true, reconcile: true, payroll: true },
    sum: { opening: null, difference: null }, missing_lines: [],
    lines: lines.map((line, i) => ({ ...line, id: 'bank' + i, in_period: true })) };
  const ledger = { ok: true, company: 'ktc', bank_available: true, source: 'wave', bank_lines: [],
    hub: lines.map((line, i) => ({ ...line, id: 'wave' + i, source: 'wave' })), hub_opening: opening,
    cross: [], cross_from: '2026-03-01', wave_last_day: '2026-10-31', can_reconcile_wave: true };
  const writes = [];
  async function ask(b) {
    if (b.action === 'detail') return structuredClone(d);
    if (b.action === 'compare_lines') return ledger;
    assert.equal(b.statement_id, statement.id);
    assert.equal(b.revision, statement.revision);
    writes.push(b.action);
    if (b.action === 'set_opening') {
      assert.equal(b.minor, opening);
      statement.opening_minor = d.sum.opening = b.minor;
      statement.opening_source = 'typed';
    } else if (b.action === 'approve_opening') statement.opening_approved_by_name = 'Test';
    else assert.ok(['auto_reconcile', 'reconcile_wave'].includes(b.action));
    return { ok: true, revision: ++statement.revision, count: lines.length };
  }
  return { d, pdf, ledger, writes, ask, start: () => startStatementMonth(d, pdf, 'pdf', ask, async () => pdf) };
}
const deposit = { date: '2026-02-05', amount: 5000 };
const charge = { date: '2026-02-09', amount: -200 };

test('one explicit action verifies, saves, approves and matches zero, nonzero and active openings', async () => {
  for (const f of [fixture(), fixture(8750), fixture(0, [deposit, charge])]) {
    assert.deepEqual(f.writes, []);
    assert.equal((await f.start()).kind, 'reconciled');
    assert.deepEqual(f.writes, ['set_opening', 'approve_opening', 'auto_reconcile']);
  }
});

test('no write for unauthorized, ambiguous, unverified or existing openings', async () => {
  for (const mutate of [
    d => d.rights.manage = false, d => d.rights.approve = false, d => d.rights.reconcile = false,
    d => d.can_open_pdf = false, d => d.first_statement = false, d => d.prior = {},
    d => d.statement.opening_minor = 0, d => d.statement.reopened = true,
    d => d.statement.closing_source = 'typed', d => d.archive = { reconciled: true },
    d => d.statement.status = 'reconciled', d => d.files.push({ id: 'other' }),
    (_, p) => p.checked = false, (_, p) => p.unread = 1, (_, p) => p.verifiedNoActivity = false,
    (_, p) => p.lastFour = '1234', (_, p) => p.periodTo = '2026-02-27', (_, p) => p.closing = 1
  ]) {
    const f = fixture();
    mutate(f.d, f.pdf);
    await assert.rejects(f.start(), /changed/);
    assert.deepEqual(f.writes, []);
  }
});

test('fresh permissions, revision, file and exact displayed opening are required on click', async () => {
  for (const change of [
    (d) => d.rights.manage = false, (d) => d.statement.revision++, (d) => d.files[0].id = 'other',
    (_, p) => p.fileId = 'other', (_, p) => p.opening++, (_, p) => p.unread = 1
  ]) {
    const f = fixture(), preview = structuredClone(f.pdf), original = structuredClone(f.d);
    change(f.d, f.pdf);
    await assert.rejects(startStatementMonth(original, preview, 'pdf', f.ask, async () => f.pdf), /changed/);
    assert.deepEqual(f.writes, []);
  }
});

test('approval refusal and conflicting saved revision both stop before reconciliation', async () => {
  for (const failure of ['set_opening', 'approve_opening']) {
    const f = fixture(), calls = [];
    await assert.rejects(startStatementMonth(f.d, f.pdf, 'pdf', async b => {
      calls.push(b.action);
      if (b.action === failure) return failure === 'set_opening' ? {ok:true,revision:9} : {ok:false,error:'Denied'};
      return f.ask(b);
    }, async () => f.pdf), /Denied|verify/);
    assert.equal(calls.at(-1), failure);
  }
});

test('approved opening alone cannot lock a mismatched month', async () => {
  const f = fixture(0, [deposit]);
  f.d.lines = [];
  f.ledger.can_reconcile_wave = false;
  assert.equal((await f.start()).kind, 'recheck');
  assert.deepEqual(f.writes, ['set_opening', 'approve_opening']);
});

test('before bank coverage default to saved Wave history with the bank view still selectable', () => {
  const { d, pdf, ledger } = fixture(0, [deposit]);
  const before = statementComparison(d, pdf, ledger);
  assert.equal(before.j.source, 'wave');
  assert.equal(before.c.status, 'agrees');
  assert.equal(before.alternate.j.bank_view, true);
  assert.equal(statementComparison(d, pdf, ledger, 'feed').j.bank_view, true);
  for (const cross_from of [null, '2026-02-28', '2026-01-01']) {
    assert.equal(statementComparison(d, pdf, { ...ledger, cross_from }).j.bank_view, true);
  }
});

test('bulk falls back to Wave only before coverage when allowed and the balances and lines agree', async () => {
  for (const state of ['before', 'same-day', 'unknown', 'forbidden', 'other opening', 'missing line']) {
    const f = fixture(0, [deposit]);
    f.d.lines = [];
    if (state === 'same-day') f.ledger.cross_from = f.pdf.periodTo;
    if (state === 'unknown') f.ledger.cross_from = null;
    if (state === 'forbidden') f.ledger.can_reconcile_wave = false;
    if (state === 'other opening') f.ledger.hub_opening++;
    if (state === 'missing line') f.ledger.hub = [];
    const [out] = await reconcileAccountStatements([f.d.statement], () => {}, f.ask, async () => f.pdf);
    assert.equal(out.kind, state === 'before' ? 'reconciled' : 'recheck', state);
    assert.deepEqual(f.writes.slice(2), state === 'before' ? ['reconcile_wave'] : []);
  }
});
