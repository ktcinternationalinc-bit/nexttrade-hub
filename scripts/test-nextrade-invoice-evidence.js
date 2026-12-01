// Synthetic invoices only. SQL is exercised in disposable in-memory PostgreSQL;
// no application credentials, remote database, browser, or original invoice data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const { transform } = require('sucrase');
const root = path.resolve(__dirname, '..');
const helper = {};
new Function('exports', transform(fs.readFileSync(path.join(root, 'src/lib/nextrade-invoice-evidence.js'), 'utf8'),
  { transforms: ['imports'] }).code)(helper);
const { prepareNextradeInvoiceEvidence: prepare, enrichNextradeInvoiceForCosts: enrich,
  saveNextradeInvoiceEvidence: save, loadNextradeInvoiceForCosts: load, loadNextradeInvoicesForCosts: batchLoad } = helper;
const actor = '11111111-1111-4111-8111-111111111111';
const invoiceId = '22222222-2222-4222-8222-222222222222';
const evidenceId = '33333333-3333-4333-8333-333333333333';
const business = helper.NEXTRADE_EVIDENCE_BUSINESS;
const clone = value => structuredClone(value);
function fixture() {
  const invoice = { id: invoiceId, company_id: 'NEXTRADE_BOOKS', source_business_id: business,
    source_key: 'wave:' + business + ':invoice:synthetic-1', source_hash: 'a'.repeat(64),
    invoice_number: 'SYNTHETIC-1', invoice_date: '2026-06-01', customer: 'Synthetic Customer', currency: 'USD',
    status: 'SENT', subtotal: 100, tax: 5, total: 105, included: true, revision: 2,
    line_items: [{ id: 'journal-line', description: 'Original accounting journal', amount: 100, quantity: null, unit_price: null }] };
  const first = 'Product A | quantity 2 lb | unit price 30 | amount 60';
  const second = 'Product B | quantity 4 case | unit price 10 | amount 40 | Net weight 12 lb';
  const observed = { source_key: invoice.source_key, invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date, customer: invoice.customer, currency: 'USD', subtotal: 100, tax: 5, total: 105,
    observed_url: 'https://next.waveapps.com/' + business + '/invoices/synthetic-original', observed_at: '2026-06-02T12:00:00Z',
    original_text: 'SYNTHETIC-1\nSynthetic Customer\n2026-06-01\nUSD\n' + first + '\n' + second + '\nSubtotal 100 Tax 5 Total 105',
    lines: [{ description: 'Product A', line_kind: 'product', quantity: 2, unit_price: 30, amount: 60, source_text: first, unit: 'lb', unit_evidence: 'quantity 2 lb' },
      { description: 'Product B', line_kind: 'product', quantity: 4, unit_price: 10, amount: 40, source_text: second, unit: 'case', unit_evidence: 'quantity 4 case',
        weight: { value: 12, unit: 'lb', scope: 'line_total', evidence: 'Net weight 12 lb' } }] };
  return { invoice, observed };
}
const payload = () => { const f = fixture(); return prepare(f.invoice, f.observed, { actor }); };
const evidence = () => ({ ...payload(), id: evidenceId, evidence_hash: 'b'.repeat(64) });
function tableFixture() {
  const { invoice, observed } = fixture();
  const rows = [['PRODUCT-LB\nSynthetic product', 2, 30, 60], ['PRODUCT-YARD\nSynthetic product', 3, 10, 30],
    ['Rewinding service', 1, 10, 10]];
  delete observed.original_text; delete observed.observed_at;
  Object.assign(observed, { source_kind: 'wave_rendered_table', observed_date: '2026-12-01',
    original_table: { invoice_number: invoice.invoice_number, wave_invoice_id: 'synthetic-original',
      columns: ['description', 'quantity', 'unit_price', 'amount'], rows },
    lines: rows.map((row, index) => ({ description: row[0], quantity: row[1], unit_price: row[2], amount: row[3],
      line_kind: index === 2 ? 'service' : 'product', unit: index === 2 ? null : index === 1 ? 'yard' : 'lb',
      ...(index === 2 ? {} : { unit_provenance: { kind: 'user_confirmation', actor_id: actor, confirmed_date: '2026-12-01',
        statement: index === 1 ? 'User confirms this product quantity is yards, not pounds.' : 'User confirms this product quantity is pounds.',
        reference: 'Synthetic user confirmation in chat' } }) })) });
  return { invoice, observed };
}

test('rendered tables preserve exact arrays, user provenance, yards, product code and service exclusions', () => {
  const { invoice, observed } = tableFixture(), raw = clone(observed.original_table);
  const p = prepare(invoice, observed, { actor });
  assert.deepEqual(p.original_table, raw);
  assert.equal(p.original_text, null); assert.equal(p.observed_at, null);
  assert.equal(p.header_origin, 'imported_invoice'); assert.equal(p.source_kind, 'wave_rendered_table');
  const result = enrich(invoice, { ...p, id: evidenceId, evidence_hash: 'b'.repeat(64) });
  assert.equal(result.applied, true, result.reason);
  assert.equal(result.invoice.line_items[0].product_code, 'PRODUCT-LB');
  assert.equal(result.invoice.line_items[0].unit_provenance.kind, 'user_confirmation');
  assert.equal(result.invoice.line_items[0].weight, null);
  assert.equal(result.invoice.line_items[1].quantity, '3');
  assert.equal(result.invoice.line_items[1].unit, 'yard');
  assert.equal(result.invoice.line_items[2].quantity, null);
  assert.equal(result.invoice.line_items[2].observed_quantity, '1');
  assert.equal(result.invoice.line_items[2].product_code, null);
  assert.equal(result.invoice.line_items[2].amount, 10);
  assert.equal(result.invoice.line_items.reduce((sum, line) => sum + line.amount, 0), 100);
  for (const change of [o => { o.lines[0].quantity = 3; }, o => { o.original_table.wave_invoice_id = 'unrelated'; },
    o => { o.lines[0].unit_provenance.reference = ''; }, o => { o.lines[0].line_kind = 'service'; },
    o => { o.observed_url = o.observed_url.replace(business, actor); }]) {
    const changed = clone(observed); change(changed);
    assert.throws(() => prepare(invoice, changed, { actor }), /NT_EVIDENCE_/);
  }
});

test('two original lines reconcile tax-exclusive revenue without mutating journal lines or selection', () => {
  const { invoice, observed } = fixture(), before = clone(invoice);
  const p = prepare(invoice, observed, { actor });
  assert.equal(p.lines.length, 2);
  assert.equal(p.lines.reduce((n, line) => n + line.amount, 0), 100);
  assert.equal(p.total, 105);
  const result = enrich(invoice, evidence());
  assert.equal(result.applied, true);
  assert.equal(result.invoice.line_items[0].quantity, '2');
  assert.equal(result.invoice.line_items[1].quantity, '4', 'Documented weight is never substituted for case quantity');
  assert.deepEqual(result.invoice.line_items[1].weight, { value: '12', unit: 'lb', scope: 'line_total', evidence: 'Net weight 12 lb' });
  assert.equal(result.invoice.included, true);
  assert.equal(result.invoice.revision, 2);
  assert.equal(result.invoice.line_items[0].invoice_id, undefined, 'No internal KTC invoice identity is fabricated');
  assert.deepEqual(invoice, before);
});

test('no weight or unit is inferred from quantity, price, descriptions or configured costing', () => {
  const { invoice, observed } = fixture();
  observed.lines[0].unit = null; observed.lines[0].unit_evidence = null;
  observed.lines[1].weight = null;
  const row = { ...prepare(invoice, observed, { actor }), id: evidenceId, evidence_hash: 'b'.repeat(64) };
  assert.equal(row.lines[0].quantity, '2');
  const result = enrich(invoice, row);
  assert.equal(result.applied, true);
  assert.equal(result.invoice.line_items[0].observed_quantity, '2');
  assert.equal(result.invoice.line_items[0].quantity, null, 'Prevent fallback setup from assuming an undocumented quantity unit');
  assert.equal(result.invoice.line_items[0].unit, null);
  assert.equal(result.invoice.line_items[1].weight, null);
});

test('June-inclusive cutoff, current inclusion, history, company and blocked statuses are checked', () => {
  const { invoice, observed } = fixture();
  for (const patch of [{ included: false }, { invoice_date: '2026-05-31' }, { company_id: 'KTC' },
    { source_business_id: actor }, { status: 'VOID' }, { status: 'DELETED' }, { status: 'CANCELLED' }, { status: 'SAVED' }]) {
    assert.throws(() => prepare({ ...invoice, ...patch }, observed, { actor }), /NT_EVIDENCE_/);
    assert.equal(enrich({ ...invoice, ...patch }, evidence()).applied, false);
  }
  assert.throws(() => prepare(invoice, observed, { actor, floor: '2026-07-01' }), /NOT_ELIGIBLE/);
  assert.equal(prepare(invoice, observed, { actor, floor: '2026-06-01' }).invoice_date, '2026-06-01');
  assert.equal(enrich({ ...invoice, status: 'DRAFT' }, evidence()).invoice.original_invoice_evidence.provisional, true);
});

test('matching selection revisions can reuse evidence but reimport fingerprints cannot', () => {
  const { invoice } = fixture();
  assert.equal(enrich({ ...invoice, revision: 4 }, evidence()).applied, true);
  assert.equal(enrich({ ...invoice, source_hash: 'c'.repeat(64) }, evidence()).reason, 'NT_EVIDENCE_STALE');
  assert.equal(enrich(invoice, { ...evidence(), invoice_id: actor }).applied, false);
  assert.equal(enrich(invoice, { ...evidence(), company_id: 'KTC' }).applied, false);
  assert.equal(enrich(invoice, null).reason, 'NT_EVIDENCE_UNAVAILABLE');
});

test('cross-currency and invoice header mismatches never enrich or convert amounts', () => {
  const { invoice, observed } = fixture();
  for (const patch of [{ customer: 'Different' }, { invoice_number: 'Different' }, { invoice_date: '2026-06-02' },
    { currency: 'CAD' }, { total: 100 }, { subtotal: 105, tax: 0 }, { source_key: 'different' }]) {
    assert.throws(() => prepare(invoice, { ...observed, ...patch }, { actor }), /HEADER_MISMATCH/);
  }
  for (const currency of ['USD', 'CAD', 'EUR']) {
    const row = prepare({ ...invoice, currency }, { ...observed, currency }, { actor });
    assert.equal(row.currency, currency); assert.equal(row.subtotal, 100);
  }
});

test('source quotes, documented weight/unit, subtotal and quantity-price reconciliation fail closed', () => {
  const { invoice, observed } = fixture();
  const changes = [o => { o.original_text = 'unrelated'; }, o => { o.lines[0].source_text = 'invented'; },
    o => { o.lines[0].quantity = 3; }, o => { o.lines[0].unit_price = 10; }, o => { o.lines[0].amount = 40; },
    o => { o.lines[0].unit = 'kg'; }, o => { o.lines[1].weight.value = 13; },
    o => { o.lines[1].weight.evidence = 'inferred from cases'; }, o => { o.lines = []; },
    o => { o.lines[0].quantity = ''; }, o => { o.lines[0].unit_price = NaN; }];
  for (const change of changes) { const o = clone(observed); change(o); assert.throws(() => prepare(invoice, o, { actor }), /NT_EVIDENCE_/); }
  const o = clone(observed); o.lines.pop();
  assert.throws(() => prepare(invoice, o, { actor }), /SUBTOTAL_MISMATCH/);
});

test('only original Wave HTTPS invoice URLs without credentials or tokens are accepted', () => {
  const { invoice, observed } = fixture();
  for (const url of ['http://next.waveapps.com/invoices/1', 'https://evil.invalid/invoices/1',
    'https://next.waveapps.com.evil.invalid/invoices/1', 'https://user:pass@next.waveapps.com/invoices/1',
    'https://next.waveapps.com/invoices/1?token=private', 'https://next.waveapps.com/invoices/1#secret',
    'https://next.waveapps.com/' + actor + '/invoices/' + business,
    'https://next.waveapps.com/dashboard']) {
    assert.throws(() => prepare(invoice, { ...observed, observed_url: url }, { actor }), /INVALID_URL/);
  }
});

test('real Wave view paths retain exact business and invoice identity checks', () => {
  const { invoice, observed } = tableFixture();
  observed.original_table.wave_invoice_id = '1234567890123456789';
  const base = 'https://next.waveapps.com/' + business + '/invoices/1234567890123456789';
  for (const suffix of ['', '/', '/view', '/view/']) {
    assert.equal(prepare(invoice, { ...observed, observed_url: base + suffix }, { actor }).observed_url, base + suffix);
  }
  for (const url of [base + '/edit', base + '/view/extra', base + '/view?token=secret',
    base.replace(business, actor) + '/view', base.replace('1234567890123456789', '1234567890123456780') + '/view']) {
    assert.throws(() => prepare(invoice, { ...observed, observed_url: url }, { actor }), /NT_EVIDENCE_/);
  }
  assert.throws(() => prepare(invoice, { ...observed, observed_url: base + '/view',
    original_table: { ...observed.original_table, wave_invoice_id: 'view' } }, { actor }), /SOURCE_REQUIRED/);
});

test('decimal quantity-price arithmetic uses exact cents, not binary floating point', () => {
  const { invoice, observed } = fixture();
  const source = 'Product A quantity 3 ea price 0.335 amount 1.01';
  Object.assign(invoice, { subtotal: 1.01, tax: 0, total: 1.01 });
  Object.assign(observed, { subtotal: 1.01, tax: 0, total: 1.01, original_text: 'SYNTHETIC-1 Synthetic Customer ' + source,
    lines: [{ description: 'Product A', quantity: '3', unit_price: '0.335', amount: '1.01', source_text: source, unit: 'ea', unit_evidence: '3 ea' }] });
  assert.equal(prepare(invoice, observed, { actor }).lines[0].amount, 1.01);
  observed.lines[0].amount = 1;
  observed.lines[0].source_text = source.replace('amount 1.01', 'amount 1');
  observed.original_text = 'SYNTHETIC-1 Synthetic Customer ' + observed.lines[0].source_text;
  assert.throws(() => prepare(invoice, observed, { actor }), /LINE_AMOUNT_MISMATCH/);
});

function fakeDb(current = fixture().invoice, rpcResult = { row: evidence(), changed: true }) {
  const calls = [];
  return { calls, from(table) {
    calls.push(['from', table]); const q = {};
    for (const method of ['select', 'eq']) q[method] = (...args) => { calls.push([method, ...args]); return q; };
    q.maybeSingle = async () => ({ data: table === 'nextrade_sales_invoices' ? current : evidence(), error: null });
    return q;
  }, async rpc(name, args) { calls.push(['rpc', name, args]); return { data: rpcResult, error: null }; } };
}

test('save rereads included source and sends only the separate evidence RPC', async () => {
  const db = fakeDb(), { observed } = fixture();
  const result = await save(db, { invoiceId, expectedRevision: 2, observed }, { actor });
  assert.equal(result.changed, true);
  assert(db.calls.some(c => c[0] === 'eq' && c[1] === 'included' && c[2] === true));
  assert(db.calls.some(c => c[0] === 'eq' && c[1] === 'source_business_id' && c[2] === business));
  assert.equal(db.calls.filter(c => c[0] === 'rpc').length, 1);
  assert.equal(db.calls.find(c => c[0] === 'rpc')[1], 'hub_record_nextrade_invoice_evidence');
  const p = db.calls.find(c => c[0] === 'rpc')[2].p;
  assert.equal(p.included, undefined); assert.equal(p.line_items, undefined);
  assert.equal(p.invoice_revision, 2);
});

test('save refuses exclusion, stale revision, rejected race and unconfirmed responses', async () => {
  const { observed, invoice } = fixture();
  for (const current of [null, { ...invoice, included: false }, { ...invoice, revision: 3 }]) {
    const db = fakeDb(current);
    await assert.rejects(() => save(db, { invoiceId, expectedRevision: 2, observed }, { actor }), /NT_EVIDENCE_/);
    assert(!db.calls.some(c => c[0] === 'rpc'));
  }
  const db = fakeDb(); db.rpc = async () => ({ error: { message: 'NT_EVIDENCE_NOT_ELIGIBLE' } });
  await assert.rejects(() => save(db, { invoiceId, expectedRevision: 2, observed }, { actor }), /NOT_ELIGIBLE/);
  await assert.rejects(() => save(fakeDb(invoice, {}), { invoiceId, expectedRevision: 2, observed }, { actor }), /SAVE_UNCONFIRMED/);
});

test('calculation fresh-read loader refuses stale selection and propagates storage failure', async () => {
  const { invoice } = fixture();
  assert.equal((await load(fakeDb(), invoice)).applied, true);
  for (const current of [null, { ...invoice, revision: 3 }]) {
    const db = fakeDb(current);
    assert.equal((await load(db, invoice)).reason, 'NT_EVIDENCE_STALE_SNAPSHOT');
    assert(!db.calls.some(c => c[0] === 'from' && c[1] === 'nextrade_invoice_evidence'));
  }
  const db = { from() { const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ error: { code: '42P01' } }) }; return q; } };
  await assert.rejects(() => load(db, invoice), /STORAGE_UNAVAILABLE/);
});

function batchFixture(count = 1) {
  const invoices = [], evidenceRows = [];
  for (let index = 0; index < count; index++) {
    const { invoice, observed } = tableFixture();
    invoice.id = '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0');
    invoice.source_hash = String(index + 1).padStart(64, 'a');
    invoice.source_key += '-' + index; observed.source_key = invoice.source_key;
    invoices.push(invoice);
    evidenceRows.push({ ...prepare(invoice, observed, { actor }), id: invoice.id, evidence_hash: 'b'.repeat(64) });
  }
  const calls = [], state = { invoices: clone(invoices), evidenceRows, onRead: null };
  const db = { from(table) {
    assert(['nextrade_sales_invoices', 'nextrade_invoice_evidence'].includes(table));
    const call = { table, filters: [] }; calls.push(call);
    const q = { select() { return q; }, order() { return q; },
      eq(key, value) { call.filters.push(['eq', key, value]); return q; },
      in(key, values) { assert(values.length <= 100); call.filters.push(['in', key, values]); return q; },
      gte(key, value) { call.filters.push(['gte', key, value]); return q; },
      async range(start, end) {
        assert.equal(end - start + 1, 100); call.range = [start, end];
        const override = state.onRead?.(call); if (override) return override;
        let rows = clone(table === 'nextrade_sales_invoices' ? state.invoices : state.evidenceRows);
        for (const [op, key, value] of call.filters) rows = rows.filter(row => op === 'eq' ? row[key] === value
          : op === 'in' ? value.includes(row[key]) : row[key] >= value);
        return { data: rows.slice(start, end + 1), error: null };
      } };
    return q;
  } };
  return { db, state, calls, invoices };
}

test('batch pages over 1000 invoices, preserves order, product codes and service exclusions', async () => {
  const h = batchFixture(1001), before = clone(h.invoices);
  const result = await batchLoad(h.db, h.invoices);
  assert.equal(result.invoices.length, 1001); assert.equal(result.results.filter(row => row.applied).length, 1001);
  assert.deepEqual(result.invoices.map(row => row.id), h.invoices.map(row => row.id));
  assert.equal(result.invoices[1000].line_items[0].product_code, 'PRODUCT-LB');
  assert.equal(result.invoices[0].line_items[2].quantity, null);
  assert(h.calls.some(call => call.range[0] === 100));
  assert(h.calls.every(call => call.filters.some(([op, key, value]) => op === 'eq' && key === 'company_id' && value === 'NEXTRADE_BOOKS')));
  assert(h.calls.every(call => call.filters.some(([op, key, value]) => op === 'eq' && key === 'source_business_id' && value === business)));
  assert.deepEqual(h.invoices, before);
});

test('unselected revision-zero imports remain untouched and never read evidence', async () => {
  const h = batchFixture(); h.invoices[0].included = false; h.invoices[0].revision = 0;
  const result = await batchLoad(h.db, h.invoices);
  assert.deepEqual(result.invoices, h.invoices); assert.equal(result.results[0].reason, 'NT_EVIDENCE_NOT_SELECTED');
  assert.equal(h.calls.length, 0);
  h.invoices[0].included = true;
  await assert.rejects(() => batchLoad(h.db, h.invoices), /INVALID_BATCH/);
});

test('batch missing evidence is explicit and historical hashes cannot enrich another invoice', async () => {
  const h = batchFixture(2); h.state.evidenceRows[0].invoice_source_hash = h.invoices[1].source_hash;
  const result = await batchLoad(h.db, h.invoices);
  assert.equal(result.results[0].reason, 'NT_EVIDENCE_UNAVAILABLE'); assert.equal(result.results[1].applied, true);
  assert.deepEqual(result.invoices[0].line_items, h.invoices[0].line_items);
});

test('batch fails closed on stale snapshots, exclusions during evidence reads and duplicate evidence', async () => {
  for (const change of [row => { row.included = false; }, row => { row.revision++; }, row => { row.source_hash = 'c'.repeat(64); }]) {
    const h = batchFixture();
    h.state.onRead = call => { if (call.table === 'nextrade_invoice_evidence') change(h.state.invoices[0]); };
    await assert.rejects(() => batchLoad(h.db, h.invoices), /STALE_SNAPSHOT/);
  }
  const h = batchFixture(2); h.state.evidenceRows = [h.state.evidenceRows[0], clone(h.state.evidenceRows[0])];
  await assert.rejects(() => batchLoad(h.db, h.invoices), /CONFLICT/);
});

test('failed later evidence page never becomes partial batch success', async () => {
  const h = batchFixture(100);
  h.state.onRead = call => call.table === 'nextrade_invoice_evidence' && call.range[0] === 100 ? { data: null, error: { message: 'failed page' } } : null;
  await assert.rejects(() => batchLoad(h.db, h.invoices), /STORAGE_UNAVAILABLE/);
});

test('batch rejects wrong company, duplicate ids, missing hashes, excessive scope and history violations', async () => {
  const h = batchFixture();
  for (const input of [[{ ...h.invoices[0], company_id: 'KTC' }], [{ ...h.invoices[0], source_hash: undefined }],
    [h.invoices[0], h.invoices[0]], Array(10001).fill(h.invoices[0])]) await assert.rejects(() => batchLoad(h.db, input), /INVALID_BATCH/);
  await assert.rejects(() => batchLoad(h.db, h.invoices, { floor: '2026-07-01' }), /NOT_ELIGIBLE/);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(await batchLoad(h.db, []), { invoices: [], results: [] });
});

test('additive SQL persistence, service-only access, immutability and race guards', async t => {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  const rpc = async p => (await db.query('select public.hub_record_nextrade_invoice_evidence($1::jsonb) as result', [JSON.stringify(p)])).rows[0].result;
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;');
    await db.exec(fs.readFileSync(path.join(root, 'sql/nextrade-sales-invoices.sql'), 'utf8'));
    await db.exec(fs.readFileSync(path.join(root, 'sql/nextrade-invoice-evidence.sql'), 'utf8'));
    const { invoice } = fixture();
    await db.query(`insert into public.nextrade_sales_invoices (id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,
      customer,currency,status,subtotal,tax,total,line_items,source_file,included,revision,created_by,updated_by)
      select id,company_id,source_business_id,source_key,source_hash,invoice_number,invoice_date,customer,currency,status,subtotal,tax,total,
      line_items,'synthetic.csv',included,revision,$2::uuid,$2::uuid from jsonb_populate_record(null::public.nextrade_sales_invoices,$1::jsonb)`,
    [JSON.stringify(invoice), actor]);
    const snapshot = async () => (await db.query('select to_jsonb(i) as row from public.nextrade_sales_invoices i')).rows[0].row;
    const before = await snapshot();
    let saved;
    await t.test('real SQL capture and identical retry preserve source and first observation', async () => {
      await db.exec('set role service_role');
      saved = await rpc(payload());
      assert.equal(saved.changed, true); assert.match(saved.row.evidence_hash, /^[a-f0-9]{64}$/);
      const retry = await rpc({ ...payload(), observed_at: '2026-06-03T12:00:00Z', actor: evidenceId });
      assert.equal(retry.changed, false); assert.equal(retry.row.id, saved.row.id);
      assert.equal(retry.row.observed_at, saved.row.observed_at); assert.equal(retry.row.captured_by, actor);
      assert.deepEqual(await snapshot(), before);
      assert.equal((await db.query('select count(*)::int as n from public.nextrade_sales_invoice_events')).rows[0].n, 0);
      assert.equal(enrich(invoice, saved.row).applied, true, enrich(invoice, saved.row).reason);
      await db.exec('reset role');
    });
    await t.test('same-version conflicting original capture cannot overwrite immutable evidence', async () => {
      const p = payload(); p.original_text += '\nAnother observation';
      await assert.rejects(() => rpc(p), /NT_EVIDENCE_CONFLICT/);
      assert.equal((await db.query('select count(*)::int as n from public.nextrade_invoice_evidence')).rows[0].n, 1);
      assert.deepEqual(await snapshot(), before);
    });
    await t.test('table captures with user units compile and persist atomically without PDFs', async () => {
      // Roll back synthetic alternate evidence; no original source rows are changed.
      await db.exec('begin');
      try {
        const f = tableFixture(); f.observed.observed_url += '/view';
        const p = prepare(f.invoice, f.observed, { actor });
        await db.exec('alter table public.nextrade_invoice_evidence disable trigger nextrade_invoice_evidence_immutable');
        await db.exec('delete from public.nextrade_invoice_evidence');
        await db.exec('alter table public.nextrade_invoice_evidence enable trigger nextrade_invoice_evidence_immutable');
        const result = await rpc(p);
        assert.equal(result.changed, true);
        assert.deepEqual(result.row.original_table, p.original_table);
        assert.equal(result.row.original_text, null); assert.equal(result.row.observed_at, null);
        const enriched = enrich(f.invoice, result.row);
        assert.equal(enriched.applied, true, enriched.reason);
        assert.equal(enriched.invoice.line_items[1].unit, 'yard');
        assert.equal(enriched.invoice.line_items[2].quantity, null);
        assert.equal((await rpc(p)).changed, false);
        for (const change of [v => { v.observed_url = v.observed_url.replace(business, actor); },
          v => { v.original_table.rows[0][1] = 999; }, v => { v.lines[0].unit_provenance.reference = ''; },
          v => { v.lines[0].line_kind = 'service'; }]) {
          await db.exec('savepoint invalid_evidence');
          const invalid = clone(p); change(invalid);
          await assert.rejects(() => rpc(invalid), /NT_EVIDENCE_/);
          await db.exec('rollback to savepoint invalid_evidence');
        }
        assert.deepEqual(await snapshot(), before);
      } finally { await db.exec('rollback'); }
      assert.equal((await db.query('select count(*)::int as n from public.nextrade_invoice_evidence')).rows[0].n, 1);
    });
    await t.test('SQL independently validates scope, math, documented units/weights and dates', async () => {
      const changes = [p => { p.company_id = 'KTC'; }, p => { p.source_business_id = actor; },
        p => { p.invoice_source_hash = 'c'.repeat(64); }, p => { p.currency = 'CAD'; },
        p => { p.invoice_revision = 1; }, p => { p.floor = '2026-07-01'; },
        p => { p.observed_url = 'https://evil.invalid/invoices/1'; },
        p => { p.lines[0].quantity = '3'; }, p => { p.lines.pop(); },
        p => { p.lines[0].unit = 'kg'; }, p => { p.lines[1].weight.value = '13'; },
        p => { p.lines[1].weight.evidence = 'invented'; }, p => { p.original_text = 'invented'; }];
      for (const change of changes) { const p = payload(); change(p); await assert.rejects(() => rpc(p), /NT_EVIDENCE_/); }
      assert.deepEqual(await snapshot(), before);
    });
    await t.test('excluded current invoice blocks old successful retry; reselect permits unchanged evidence', async () => {
      await db.query('update public.nextrade_sales_invoices set included=false,revision=3 where id=$1', [invoiceId]);
      await assert.rejects(() => rpc(payload()), /NOT_ELIGIBLE/);
      await db.query('update public.nextrade_sales_invoices set included=true,revision=4 where id=$1', [invoiceId]);
      await assert.rejects(() => rpc(payload()), /REVISION_CONFLICT/);
      const retry = await rpc({ ...payload(), invoice_revision: 4 });
      assert.equal(retry.changed, false); assert.equal(retry.row.invoice_revision, 2);
      assert.equal(enrich({ ...invoice, revision: 4 }, retry.row).applied, true);
      await db.query('update public.nextrade_sales_invoices set revision=2 where id=$1', [invoiceId]);
    });
    await t.test('service role cannot mutate evidence and even owner UPDATE/DELETE/TRUNCATE is guarded', async () => {
      await db.exec('set role service_role');
      for (const sql of ['update public.nextrade_invoice_evidence set original_text=original_text',
        'delete from public.nextrade_invoice_evidence', 'truncate public.nextrade_invoice_evidence']) await assert.rejects(() => db.exec(sql), /permission denied/);
      await db.exec('reset role');
      for (const sql of ['update public.nextrade_invoice_evidence set original_text=original_text',
        'delete from public.nextrade_invoice_evidence', 'truncate public.nextrade_invoice_evidence']) await assert.rejects(() => db.exec(sql), /IMMUTABLE/);
    });
    await t.test('anon and authenticated cannot read, write or invoke evidence storage', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        await assert.rejects(() => db.query('select * from public.nextrade_invoice_evidence'), /permission denied/);
        await assert.rejects(() => rpc(payload()), /permission denied/);
        await assert.rejects(() => db.exec('insert into public.nextrade_invoice_evidence default values'), /permission denied/);
        await db.exec('reset role');
      }
      assert.equal((await db.query("select relrowsecurity as enabled from pg_class where oid='public.nextrade_invoice_evidence'::regclass")).rows[0].enabled, true);
      assert.deepEqual(await snapshot(), before);
    });
  } finally { await db.close(); }
});
