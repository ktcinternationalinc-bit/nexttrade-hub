// NextTrade-only product groups (Max 4 Dec 2026). Synthetic fixtures and a disposable PGlite database only; no live reads or writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
require('sucrase/register');
const own = require('../src/lib/nextrade-own-groups');
const ownServer = require('../src/lib/nextrade-own-groups-server');
const mappingServer = require('../src/lib/nextrade-cost-mapping-server');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const { prepareNextradeInvoiceEvidence } = require('../src/lib/nextrade-invoice-evidence');

let count = 0;
async function test(name, fn) { await fn(); count++; console.log('PASS ' + name); }
const actor = '11111111-1111-4111-8111-111111111111';
const NT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', NT2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ntGroup = extra => ({ id: NT, display_name: 'Roofing (Canada)', cost_source: 'estimate', active: true, revision: 1, created_at: '2026-12-04T10:00:00Z', ...extra });

// ---------- pure helpers ----------
async function pureTests() {
  await test('estimate pick: latest date in force wins, same date → newest entry, unit and currency must match, old one hidden by the window', () => {
    const rows = [
      { id: 'e1', unit: 'lb', currency: 'USD', cost_per_unit: 0.1, effective_from: '2026-06-01', created_at: '2026-12-01' },
      { id: 'e2', unit: 'lb', currency: 'USD', cost_per_unit: 0.2, effective_from: '2026-08-01', created_at: '2026-12-01' },
      { id: 'e3', unit: 'lb', currency: 'USD', cost_per_unit: 0.3, effective_from: '2026-08-01', created_at: '2026-12-02' },
      { id: 'y1', unit: 'yd', currency: 'USD', cost_per_unit: 9, effective_from: '2026-06-01', created_at: '2026-12-01' }];
    assert.equal(own.pickNtEstimate(rows, { unit: 'lb', currency: 'USD', date: '2026-07-15' }).id, 'e1');
    assert.equal(own.pickNtEstimate(rows, { unit: 'lbs', currency: 'USD', date: '2026-08-01' }).id, 'e3');
    assert.equal(own.pickNtEstimate(rows, { unit: 'lb', currency: 'CAD', date: '2026-08-01' }), null);
    assert.equal(own.pickNtEstimate(rows, { unit: 'kg', currency: 'USD', date: '2026-08-01' }), null);
    assert.equal(own.pickNtEstimate(rows, { unit: 'lb', currency: 'USD', date: '2026-05-31' }), null);
    const hidden = own.pickNtEstimate(rows, { unit: 'lb', currency: 'USD', date: '2026-07-15', floor: '2026-07-01' });
    assert.deepEqual(hidden, { id: null, rate: 0.1, unit: 'lb', currency: 'USD', effective_from: null, history_hidden: true });
  });
  await test('injection: only active supplier-bill groups, prefixed name, KTC names never taken, removed names ignored', () => {
    const index = own.ntGroupIndex({ groups: [ntGroup({ cost_source: 'supplier_bills' }), ntGroup({ id: NT2, display_name: 'Typed', cost_source: 'estimate' }),
      ntGroup({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', display_name: 'Off', cost_source: 'supplier_bills', active: false }), { id: 'bad' }],
      billNames: [{ group_id: NT, raw_name: 'Cambridge Roofing (LBS)', active: true }, { group_id: NT, raw_name: 'Texas paper', active: true },
        { group_id: NT, raw_name: 'Cambridge Gone', active: false }], estimates: [] });
    const out = own.ntGroupInjection(index, new Set(['texas paper']));
    assert.deepEqual(out.groups.map(g => [g.id, g.display_name]), [[NT, 'NextTrade only: Roofing (Canada)']]);
    assert.deepEqual(out.groupNames.map(n => n.name_key), ['cambridge roofing lbs']);
    assert.deepEqual(out.skipped, [{ group_id: NT, raw_name: 'Texas paper' }]);
  });
  await test('unmapped list: every code since the cut-off, mapped (KTC or NT) and payroll/private lines left out, unknown quantity stays unknown', () => {
    const invoices = [
      { id: 'i1', invoice_number: '1001-50', invoice_date: '2026-07-01', included: true, line_items: [
        { line_kind: 'product', product_code: 'ROOFING', unit: 'lb', quantity: 100, description: 'Roofing' },
        { line_kind: 'product', product_code: 'AF2C', unit: 'lb', quantity: 5 },
        { line_kind: 'product', product_code: 'SECRET', unit: 'lb', quantity: 5, payroll: true },
        { line_kind: 'service', product_code: 'FREIGHT', unit: 'lb', quantity: 1 }] },
      { id: 'i2', invoice_number: '1002-9', invoice_date: '2026-09-01', included: false, line_items: [
        { line_kind: 'product', product_code: 'ROOFING', unit: 'lbs', quantity: null },
        { line_kind: 'product', product_code: 'NTMAPPED', unit: 'lb', quantity: 3 },
        { line_kind: 'product', product_code: 'NOUNIT', quantity: 3 }] },
      { id: 'i0', invoice_number: '1001-1', invoice_date: '2026-05-01', included: true, line_items: [{ line_kind: 'product', product_code: 'OLD', unit: 'lb', quantity: 1 }] }];
    const rows = own.unmappedProducts(invoices, [{ product_code: 'AF2C', unit: 'lb', group_id: 'g' }, { product_code: 'NTMAPPED', unit: 'lb', group_id: null, nt_group_id: NT },
      { product_code: 'ROOFING', unit: 'lb', group_id: null, nt_group_id: null }], { from: '2026-06-01', to: '2026-12-04' });
    assert.deepEqual(rows.map(r => r.product_code + '/' + r.unit), ['NOUNIT/null', 'ROOFING/lb']);
    const roof = rows.find(r => r.product_code === 'ROOFING');
    assert.equal(roof.first_seen, '2026-07-01'); assert.equal(roof.last_seen, '2026-09-01');
    assert.equal(roof.line_count, 2); assert.equal(roof.included_line_count, 1); assert.equal(roof.invoice_count, 2);
    assert.equal(roof.quantity, null); assert.deepEqual(roof.origins, ['1001', '1002']);
    assert.equal(rows.find(r => r.product_code === 'NOUNIT').unit_known, false);
  });
  await test('suggestions: same code in another unit, then one NT group, then one KTC group, then one free same-warehouse bill name; never more than a suggestion', () => {
    const product = { product_code: 'ROOFING', unit: 'lb', description_examples: ['Roofing membrane'], origins: ['1001'] };
    assert.deepEqual(own.suggestNtMapping(product, { mappings: [{ product_code: 'ROOFING', unit: 'yd', group_id: 'k1' }] }).group_id, 'k1');
    assert.equal(own.suggestNtMapping(product, { ntGroups: [ntGroup()], ktcGroups: [{ id: 'k2', display_name: 'Roofing' }] }).nt_group_id, NT);
    assert.equal(own.suggestNtMapping(product, { ktcGroups: [{ id: 'k2', display_name: 'Roofing scrap' }] }).group_id, 'k2');
    assert.equal(own.suggestNtMapping(product, { ktcGroups: [{ id: 'k2', display_name: 'Roofing a' }, { id: 'k3', display_name: 'Roofing b' }] }), null);
    const free = own.suggestNtMapping(product, { billNames: [{ raw_name: 'Cambridge Roofing (LBS)', origin: 'CANADA' }, { raw_name: 'Texas Roofing', origin: 'HOUSTON' },
      { raw_name: 'Cambridge seconds', origin: 'CANADA' }] });
    assert.deepEqual(free, { kind: 'new_nt', name: 'Roofing (Canada)', bill_name: 'Cambridge Roofing (LBS)', why: 'Supplier bills "Cambridge Roofing (LBS)" belong to no KTC group' });
    assert.equal(own.suggestNtMapping(product, { billNames: [{ raw_name: 'Cambridge Roofing (LBS)', origin: 'CANADA', ktc_group: 'Stock' }] }), null);
  });
}

// ---------- costing ----------
const invoice = (id, line, extra = {}) => ({ id, source_key: 'wave:invoice:' + id, revision: 1, company_id: 'NEXTRADE_BOOKS',
  source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: id, invoice_date: '2026-06-10', customer: 'Customer',
  currency: 'USD', status: 'POSTED', included: true, subtotal: 100, tax: 0, total: 100,
  line_items: [{ id: id + '-line', line_kind: 'product', quantity: 40, unit_price: 2.5, amount: 100, unit: 'lb', release_number: '1002-test', ...line }], ...extra });
const setup = () => ({ groups: [{ id: 'paper', display_name: 'Paper', active: true }],
  groupNames: [{ group_id: 'paper', source: 'bill', name_key: 'texas paper', raw_name: 'Texas paper' }],
  nameUnits: [],
  bills: [{ id: 'supplier', bill_number: 'B-1', vendor_name: 'NexPac', bill_date: '2026-06-01', total_amount: 100, record_status: 'active', release_number: '1002-test', bill_type: 'supplier' },
    { id: 'supplier-ca', bill_number: 'B-2', vendor_name: 'NexPac', bill_date: '2026-06-01', total_amount: 30, record_status: 'active', release_number: '1001-test', bill_type: 'supplier' }],
  billLines: [{ id: 'paper-line', bill_id: 'supplier', line_kind: 'item', description: 'Texas paper', qty: 100, unit: 'lb', amount: 100, cost_amount: 100, commission_amount: 0 },
    { id: 'roof-line', bill_id: 'supplier-ca', line_kind: 'item', description: 'Cambridge Roofing (LBS)', qty: 100, unit: 'lb', amount: 30, cost_amount: 30, commission_amount: 0 }] });
const map = (code, extra) => ({ product_code: code, unit: 'lb', group_id: null, revision: 1, ...extra });
const cost = (invoices, ntGroups, mappings, data = setup()) => buildNexttradeProductCosts(invoices, data, [],
  { billReviews: new Map([['supplier', 'validated'], ['supplier-ca', 'validated']]), nexttradeMappings: mappings, ...(ntGroups === undefined ? {} : { ntGroups }) });
async function costingTests() {
  const paper = invoice('nt-paper', { product_code: 'PAPER', description: 'PAPER' });
  const roof = invoice('nt-roof', { product_code: 'ROOF', description: 'ROOF', release_number: '1001-test' }); // Canada roofing on a Canada release
  const ktcOnly = [map('PAPER', { group_id: 'paper' })];
  await test('no NextTrade-only groups → output identical to before (undefined, empty, not installed, failed read)', () => {
    const before = cost([paper, roof], undefined, ktcOnly);
    for (const ntGroups of [{ groups: [], billNames: [], estimates: [] }, { installed: false, groups: [], billNames: [], estimates: [] },
      { installed: false, failed: true, groups: [], billNames: [], estimates: [] }]) assert.deepEqual(cost([paper, roof], ntGroups, ktcOnly), before);
    assert.equal(before[0].cost_cents, 4000);
    assert.equal(Object.hasOwn(before[0].nexttrade_mapping, 'nt_group_id'), false);
    assert.match(before[1].reason, /Explicit NextTrade product code and unit mapping is required/);
  });
  await test('ESTIMATE group: quantity × estimate in force, always marked ESTIMATE; no estimate → cost unknown with a plain reason', () => {
    const groups = { groups: [ntGroup()], billNames: [], estimates: [{ id: 'est-1', group_id: NT, unit: 'lb', currency: 'USD', cost_per_unit: 0.125, effective_from: '2026-06-01', created_at: '2026-12-04' }] };
    const out = cost([paper, roof], groups, [...ktcOnly, map('ROOF', { nt_group_id: NT })]);
    assert.equal(out[1].cost_cents, 500);
    assert.equal(out[1].cost_evidence.method, 'nextrade_group_estimate'); assert.equal(out[1].cost_evidence.estimate, true);
    assert.equal(out[1].cost_evidence.estimate_id, 'est-1'); assert.equal(out[1].nexttrade_mapping.nt_group_id, NT);
    assert.deepEqual(out[0], cost([paper, roof], undefined, ktcOnly)[0], 'the KTC-mapped line is unchanged');
    const none = cost([roof], { ...groups, estimates: [] }, [map('ROOF', { nt_group_id: NT })]);
    assert.equal(none[0].cost_cents, null); assert.match(none[0].reason, /has no estimate per lb in force/);
    const off = cost([roof], { ...groups, groups: [ntGroup({ active: false })] }, [map('ROOF', { nt_group_id: NT })]);
    assert.equal(off[0].cost_cents, null); assert.match(off[0].reason, /cleared or its cost group is unavailable/);
  });
  await test('supplier-bills group costs from its own bill name only; KTC lines and KTC numbers unchanged', () => {
    const groups = { groups: [ntGroup({ cost_source: 'supplier_bills' })], billNames: [{ group_id: NT, raw_name: 'Cambridge Roofing (LBS)', active: true }], estimates: [] };
    const out = cost([paper, roof], groups, [...ktcOnly, map('ROOF', { nt_group_id: NT })]);
    const before = cost([paper, roof], undefined, ktcOnly);
    assert.deepEqual(out[0], before[0], 'the KTC paper line is identical');
    assert.equal(out[1].cost_cents, 1200, 'ROOF: 40 lb × $0.30 from the Cambridge Roofing line');
    assert(JSON.stringify(out[1].cost_evidence).includes('roof-line'));
    assert(!JSON.stringify(out[1].cost_evidence).includes('paper-line'));
  });
  await test('a KTC bill name put on an NT group is ignored for costing (database refuses it too)', () => {
    const groups = { groups: [ntGroup({ cost_source: 'supplier_bills' })], billNames: [{ group_id: NT, raw_name: 'Texas paper', active: true }], estimates: [] };
    const out = cost([paper, roof], groups, [...ktcOnly, map('ROOF', { nt_group_id: NT })]);
    assert.deepEqual(out[0], cost([paper, roof], undefined, ktcOnly)[0]);
    assert.equal(out[1].cost_cents, null);
  });
  await test('an NT group with the same name as a KTC group never merges into it (prefixed)', () => {
    const groups = { groups: [ntGroup({ display_name: 'Paper', cost_source: 'supplier_bills' })], billNames: [{ group_id: NT, raw_name: 'Cambridge Roofing (LBS)', active: true }], estimates: [] };
    const out = cost([paper, roof], groups, [...ktcOnly, map('ROOF', { nt_group_id: NT })]);
    assert.deepEqual(out[0], cost([paper, roof], undefined, ktcOnly)[0]);
    assert.equal(out[1].cost_cents, 1200);
  });
}

// ---------- screen payloads ----------
function loadComponent(file, allowed = {}, react = require('react')) {
  const source = fs.readFileSync(path.join(__dirname, '../src/components', file), 'utf8');
  const compiled = require('sucrase').transform(source, { transforms: ['jsx', 'imports'] }).code;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(name => {
    if (name === 'react') return react;
    if (name === 'lucide-react') return require(name);
    if (name.endsWith('.module.css')) return {};
    if (allowed[name]) return allowed[name]();
    throw new Error('Unexpected dependency ' + name);
  }, module, module.exports);
  return module.exports;
}
async function screenTests() {
  const groupsUi = loadComponent('NextradeOwnGroupsPanel.jsx');
  const ui = loadComponent('NextradeCostMappingPanel.jsx', { './NextradeOwnGroupsPanel': () => groupsUi, '../lib/nextrade-own-groups': () => own });
  const range = { from: '2026-06-01', to: '2026-12-04' };
  await test('mapping payload: a KTC target or clear is byte-for-byte what it was; NT target and leaving NT use nt_group_id', () => {
    const plain = { product_code: 'AFOC', unit: 'lb', mapping: { group_id: 'g', revision: 2 } };
    assert.deepEqual(ui.mappingSavePayload(plain, 'g2', range), { action: 'set', ...range, product_code: 'AFOC', unit: 'lb', group_id: 'g2', revision: 2 });
    assert.deepEqual(ui.mappingSavePayload(plain, '', range), { action: 'set', ...range, product_code: 'AFOC', unit: 'lb', group_id: null, revision: 2 });
    assert.deepEqual(ui.mappingSavePayload({ ...plain, mapping: null }, 'nt:' + NT, range),
      { action: 'set', ...range, product_code: 'AFOC', unit: 'lb', group_id: null, nt_group_id: NT, revision: 0 });
    const onNt = { product_code: 'AFOC', unit: 'lb', mapping: { group_id: null, nt_group_id: NT, revision: 3 } };
    assert.equal(ui.mappingTargetValue(onNt.mapping), 'nt:' + NT);
    assert.deepEqual(ui.mappingSavePayload(onNt, 'g', range), { action: 'set', ...range, product_code: 'AFOC', unit: 'lb', group_id: 'g', nt_group_id: null, revision: 3 });
    assert.deepEqual(ui.mappingSavePayload(onNt, '', range), { action: 'set', ...range, product_code: 'AFOC', unit: 'lb', group_id: null, nt_group_id: null, revision: 3 });
    const payload = ui.mappingSavePayload(onNt, 'g', range);
    assert.throws(() => ui.confirmedMappingRow({ ok: true, row: { product_code: 'AFOC', unit: 'lb', group_id: 'g', nt_group_id: NT, revision: 4 } }, payload), /could not be confirmed/);
    assert.equal(ui.confirmedMappingRow({ ok: true, row: { product_code: 'AFOC', unit: 'lb', group_id: 'g', nt_group_id: null, revision: 4 } }, payload).revision, 4);
    assert.equal(ui.suggestionValue({ kind: 'nt', nt_group_id: NT }), 'nt:' + NT);
    assert.equal(ui.suggestionValue({ kind: 'new_nt', name: 'x' }), '');
  });
  await test('group and estimate forms refuse bad input before sending', () => {
    assert.deepEqual(groupsUi.groupSavePayload({ display_name: '  Roofing   (Canada) ', cost_source: 'estimate' }),
      { action: 'group_save', id: null, revision: 0, display_name: 'Roofing (Canada)', cost_source: 'estimate', active: true });
    assert.throws(() => groupsUi.groupSavePayload({ display_name: 'x', cost_source: 'estimate' }), /2 to 120/);
    assert.throws(() => groupsUi.groupSavePayload({ display_name: 'Roof', cost_source: 'guess' }), /where the cost/);
    const g = { id: NT };
    assert.equal(groupsUi.estimatePayload(g, { unit: 'lb', cost_per_unit: '0.125', effective_from: '2026-06-01' }).cost_per_unit, '0.125');
    for (const bad of [{ cost_per_unit: '0' }, { cost_per_unit: '-1' }, { cost_per_unit: '1.1234567' }, { cost_per_unit: 'abc' }, { unit: 'box' }, { effective_from: '2026-05-31' }])
      assert.throws(() => groupsUi.estimatePayload(g, { unit: 'lb', cost_per_unit: '1', effective_from: '2026-06-01', ...bad }));
    assert.throws(() => groupsUi.estimatePayload(g, { unit: 'lb', cost_per_unit: '1', effective_from: '2026-06-01' }, '2026-07-01'), /permitted dates/);
    assert.deepEqual(groupsUi.freeBillNames([{ raw_name: 'a' }, { raw_name: 'b', ktc_group: 'K' }, { raw_name: 'c', nt_group_id: NT }]).map(b => b.raw_name), ['a']);
  });
  await test('"+ New product group" on a row (AFOC like 1001-1617): form opens for that code, the new group comes back pre-selected, Save maps it', async () => {
    const React = require('react');
    const slots = []; let index = 0, dirty = true, props, tree;
    const hooks = { ...React,
      useState(initial) { const at = index++; if (!slots[at]) slots[at] = { value: initial, set: v => { const next = typeof v === 'function' ? v(slots[at].value) : v; if (!Object.is(next, slots[at].value)) { slots[at].value = next; dirty = true; } } }; return [slots[at].value, slots[at].set]; },
      useRef(initial) { const at = index++; if (!slots[at]) slots[at] = { current: initial }; return slots[at]; },
      useEffect(effect, deps) { const at = index++, old = slots[at]; if (!old || !deps.every((v, i) => Object.is(v, old.deps[i]))) { slots[at] = { deps }; pendingEffects.push(effect); } } };
    let pendingEffects = [];
    const Panel = loadComponent('NextradeCostMappingPanel.jsx', { './NextradeOwnGroupsPanel': () => groupsUi, '../lib/nextrade-own-groups': () => own }, hooks).default;
    const flush = () => { let n = 0; while (dirty) { assert(++n < 25); index = 0; dirty = false; pendingEffects = []; tree = Panel(props); pendingEffects.forEach(e => e()); } return tree; };
    const nodes = (node = flush(), out = []) => { if (Array.isArray(node)) node.forEach(c => nodes(c, out)); else if (React.isValidElement(node)) { out.push(node); if (node.props.children !== undefined) nodes(node.props.children, out); } return out; };
    const find = label => nodes().find(n => n.props['aria-label'] === label);
    const settle = async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); flush(); } };
    let ntGroups = [];
    const calls = [];
    const request = async payload => { calls.push(payload);
      if (payload.action === 'list') return { ok: true, can_manage: true, groups: [{ id: KTC_GROUP, display_name: 'Grade A Seconds' }], nt_installed: true, nt_groups: ntGroups, nt_notes: [],
        products: [{ product_code: 'AFOC', unit: 'lb', line_count: 1, invoice_count: 1, description_examples: ['AFOC'], mapping: null }] };
      if (payload.action === 'group_bill_names') return { ok: true, bill_names: [] };
      return { ok: true, row: { product_code: payload.product_code, unit: payload.unit, group_id: payload.group_id, nt_group_id: payload.nt_group_id ?? null, revision: payload.revision + 1 } }; };
    props = { request, from: '2026-08-01', to: '2026-08-31', canManage: true, active: true, scopeKey: 'owner' };
    flush(); await settle();
    const button = find('New product group for AFOC (lb)');
    assert(button, 'the button is on the AFOC row');
    button.props.onClick(); flush();
    const child = () => nodes().find(n => n.type === groupsUi.default);
    assert.equal(child().props.prefill.product_code, 'AFOC'); assert.equal(child().props.prefill.for_key, JSON.stringify(['AFOC', 'lb']));
    // the group form saves (screen-side) and reports back; the list reloads with the new group
    ntGroups = [{ id: NT, display_name: 'AFOC foam (Canada)', cost_source: 'supplier_bills', active: true, revision: 1, bill_names: [], estimates: [] }];
    child().props.onCreated({ id: NT }, { for_key: JSON.stringify(['AFOC', 'lb']), box: 'main' });
    child().props.onChanged(); await settle();
    assert.equal(find('Cost group for AFOC (lb)').props.value, 'nt:' + NT, 'new group pre-selected, not saved yet');
    assert.equal(calls.filter(c => c.action === 'set').length, 0);
    await find('Save AFOC (lb) mapping').props.onClick(); await settle();
    assert.deepEqual(calls.filter(c => c.action === 'set'), [{ action: 'set', from: '2026-08-01', to: '2026-08-31', product_code: 'AFOC', unit: 'lb', group_id: null, nt_group_id: NT, revision: 0 }]);
  });
}

// ---------- server ----------
function fakeDb(tables, { failSelect = null, rpc = null } = {}) {
  const calls = [];
  return { calls, from(table) {
    const filters = [], q = {}; let columns = '';
    for (const method of ['select', 'eq', 'gte', 'lte', 'in', 'order']) q[method] = (...args) => {
      if (method === 'select') columns = args[0];
      if (['eq', 'gte', 'lte', 'in'].includes(method)) filters.push([method, ...args]);
      return q;
    };
    q.range = async (start, end) => {
      calls.push([table, columns]);
      const failure = failSelect?.(table, columns); if (failure) return { error: failure };
      if (!(table in tables)) return { error: { code: '42P01', message: 'relation does not exist' } };
      const rows = tables[table].filter(row => filters.every(([m, k, v]) => m === 'eq' ? row[k] === v : m === 'gte' ? row[k] >= v : m === 'lte' ? row[k] <= v : v.includes(row[k])));
      return { data: rows.slice(start, end + 1) };
    };
    return q;
  }, async rpc(name, args) { calls.push(['rpc', name, args]); return rpc ? rpc(name, args) : { error: { code: '42883', message: 'function ' + name + ' does not exist' } }; } };
}
async function serverTests() {
  await test('before the SQL is run: groups read as not installed, mappings read without nt_group_id, saves say "not switched on yet"', async () => {
    const db = fakeDb({ nextrade_cost_mappings: [{ company_id: 'NEXTRADE_BOOKS', product_code: 'AF2C', unit: 'lb', group_id: '22222222-2222-4222-8222-222222222222', revision: 1, created_at: 'x', updated_at: 'x' }] },
      { failSelect: (table, columns) => table === 'nextrade_cost_mappings' && columns.includes('nt_group_id') ? { code: '42703', message: 'column nextrade_cost_mappings.nt_group_id does not exist' } : null });
    assert.deepEqual(await ownServer.loadNextradeOwnGroups(db), { installed: false, groups: [], billNames: [], estimates: [] });
    assert.deepEqual(await mappingServer.safeOwnGroups(db), { installed: false, groups: [], billNames: [], estimates: [] });
    const rows = await mappingServer.loadNextradeCostMappings(db, { productCodes: ['AF2C'] });
    assert.equal(rows.length, 1); assert.equal(Object.hasOwn(rows[0], 'nt_group_id'), false);
    await assert.rejects(() => ownServer.saveNtGroup(db, { display_name: 'Roofing', cost_source: 'estimate', active: true, revision: 0, id: null }, actor), { status: 503, message: /not switched on yet/ });
  });
  // GM 4 Dec (changed on purpose): a broken table now fails closed, like the exact-cost and typed line-cost reads;
  // only a table that does not exist yet reads as not installed.
  await test('only a missing table is soft: a missing column, permission, timeout or connection error fails closed', async () => {
    for (const code of ['PGRST205', '42P01']) {
      const db = fakeDb({}, { failSelect: table => table === 'nextrade_product_groups' ? { code, message: 'missing' } : null });
      assert.deepEqual(await mappingServer.safeOwnGroups(db), { installed: false, groups: [], billNames: [], estimates: [] });
    }
    for (const table of ['nextrade_product_groups', 'nextrade_product_group_bill_names', 'nextrade_product_group_estimates']) {
      for (const code of ['57014', '42501', '42703', 'PGRST204', undefined]) {
        const db = fakeDb({ nextrade_product_groups: [], nextrade_product_group_bill_names: [], nextrade_product_group_estimates: [] },
          { failSelect: t => t === table ? { code, message: 'broken' } : null });
        await assert.rejects(() => ownServer.loadNextradeOwnGroups(db), { status: 503 }, table + ' ' + code);
        await assert.rejects(() => mappingServer.safeOwnGroups(db), { status: 503 }, table + ' ' + code);
      }
    }
  });
  await test('database refusals come back in plain words; KTC bill names are refused before the database', async () => {
    const db = fakeDb({}, { rpc: () => ({ error: { message: 'NT_GROUP_NAME_KTC' } }) });
    await assert.rejects(() => ownServer.saveNtGroup(db, { display_name: 'Paper', cost_source: 'estimate', active: true, revision: 0, id: null }, actor), /KTC product group already uses that name/);
    const candidates = [{ name_key: 'texas paper', raw_name: 'Texas paper', ktc_group: 'Paper' }, { name_key: 'cambridge roofing lbs', raw_name: 'Cambridge Roofing (LBS)', ktc_group: null }];
    const before = db.calls.length;
    await assert.rejects(() => ownServer.setNtGroupBillName(db, null, { group_id: NT, bill_action: 'add', raw_name: 'Texas  Paper' }, actor, null, candidates), /KTC product group/);
    await assert.rejects(() => ownServer.setNtGroupBillName(db, null, { group_id: NT, bill_action: 'add', raw_name: 'Unknown thing' }, actor, null, candidates), /No supplier goods line/);
    assert.equal(db.calls.length, before, 'nothing reached the database');
    await assert.rejects(() => ownServer.setNtGroupBillName(db, null, { group_id: NT, bill_action: 'remove', raw_name: 'x', reason: 'no' }, actor, null, []), /Say why/);
    await assert.rejects(() => ownServer.addNtGroupEstimate(db, { group_id: NT, unit: 'lb', cost_per_unit: '1', effective_from: '2026-05-31' }, actor, null), /1 June 2026/);
    await assert.rejects(() => ownServer.addNtGroupEstimate(db, { group_id: NT, unit: 'lb', cost_per_unit: '1', effective_from: '2026-06-02' }, actor, '2026-07-01'), /permitted dates/);
  });
  await test('bill name list: payroll-scoped reader, KTC-used names marked, disputed / other-books / non-goods lines left out', async () => {
    const us = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
    const db = fakeDb({ vendor_bills: [
      { id: 'b1', vendor_name: 'NexPac', bill_date: '2026-07-01', record_status: 'active', disputed: false, wave_business_id: us },
      { id: 'b2', vendor_name: 'NexPac', bill_date: '2026-07-02', record_status: 'active', disputed: true, wave_business_id: us },
      { id: 'b3', vendor_name: 'Other', bill_date: '2026-07-03', record_status: 'active', disputed: false, wave_business_id: 'OTHER' }],
    vendor_bill_lines: [
      { id: 'l1', bill_id: 'b1', line_kind: 'item', description: 'Cambridge Roofing (LBS)', qty: 100, unit: 'lb' },
      { id: 'l2', bill_id: 'b1', line_kind: 'item', description: 'Texas paper', qty: 10, unit: 'lb' },
      { id: 'l3', bill_id: 'b2', line_kind: 'item', description: 'Cambridge Pool', qty: 10, unit: 'lb' },
      { id: 'l4', bill_id: 'b3', line_kind: 'item', description: 'Cambridge Pool', qty: 10, unit: 'lb' }] });
    const rows = await ownServer.listBillNameCandidates(db, null, { ktcBillNames: [{ name_key: 'texas paper', group_name: 'Paper' }],
      ntBillNames: [{ raw_name: 'Cambridge Roofing (LBS)', group_id: NT, active: true }] });
    assert.deepEqual(rows.map(r => [r.raw_name, r.ktc_group, r.nt_group_id, r.origin]), [['Cambridge Roofing (LBS)', null, NT, 'CANADA'], ['Texas paper', 'Paper', null, 'HOUSTON']]);
  });
}

// ---------- SQL ----------
const company = 'NEXTRADE_BOOKS', business = 'ab963999-2347-4d70-9c92-1795c39c6f21';
const KTC_GROUP = '22222222-2222-4222-8222-222222222222';
const sqlInvoice = { id: '44444444-4444-4444-8444-444444444444', company_id: company, source_business_id: business, invoice_number: 'NT-1',
  source_key: 'wave:' + business + ':invoice:NT-1', source_hash: 'a'.repeat(64), revision: 1, customer: 'Original customer',
  status: 'POSTED', subtotal: 40, tax: 0, total: 40, invoice_date: '2026-06-10', currency: 'USD', included: true,
  line_items: [{ product_code: 'ROOFING', line_kind: 'product', description: 'Roofing', unit: 'lbs', quantity: 20, amount: 40 }] };
function sqlEvidence() {
  const lines = [{ description: 'ROOFING\nRoofing', quantity: 20, unit_price: 2, amount: 40, unit: 'lbs', line_kind: 'product' }];
  const observed = { ...sqlInvoice, observed_url: 'https://next.waveapps.com/' + business + '/invoices/native-original', observed_date: '2026-12-01',
    source_kind: 'wave_rendered_table', original_table: { invoice_number: 'NT-1', wave_invoice_id: 'native-original',
      columns: ['description', 'quantity', 'unit_price', 'amount'], rows: lines.map(l => [l.description, l.quantity, l.unit_price, l.amount]) },
    lines: lines.map(l => ({ ...l, unit_provenance: { kind: 'user_confirmation', actor_id: actor, confirmed_date: '2026-12-01', statement: 'Confirmed', reference: 'Synthetic' } })) };
  return { ...prepareNextradeInvoiceEvidence(sqlInvoice, observed, { actor }), id: '55555555-5555-4555-8555-555555555555', evidence_hash: 'b'.repeat(64) };
}
async function sqlTests() {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  const call = async (fn, p) => (await query(`select public.${fn}($1::jsonb) result`, [JSON.stringify(p)]))[0].result.row;
  const us = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role;
      create table public.pl_product_groups(id uuid primary key,display_name text,active boolean);
      create table public.pl_group_names(id serial primary key,group_id uuid,name_key text,raw_name text,source text,active boolean);
      create table public.vendor_bills(id text primary key,vendor_name text,bill_date date,record_status text,disputed boolean,wave_business_id text);
      create table public.vendor_bill_lines(id text primary key,bill_id text,line_kind text,description text,qty numeric,unit text);
      create table public.nextrade_sales_invoices(id uuid primary key,company_id text,source_business_id uuid,invoice_date date,included boolean,line_items jsonb,
        source_key text,source_hash text,invoice_number text,customer text,currency text,subtotal numeric,tax numeric,total numeric,status text,revision integer);
      create table public.nextrade_invoice_evidence(invoice_id uuid,company_id text,source_business_id uuid,invoice_source_hash text,
        source_key text,invoice_number text,invoice_date date,customer text,currency text,subtotal numeric,tax numeric,total numeric,lines jsonb);
      create function public.nextrade_cost_unit_projection(public.nextrade_invoice_evidence) returns jsonb language sql as 'select null::jsonb';
      grant select on public.pl_product_groups,public.pl_group_names,public.vendor_bills,public.vendor_bill_lines,public.nextrade_sales_invoices,public.nextrade_invoice_evidence to service_role;
      insert into public.pl_product_groups values('${KTC_GROUP}','Stock Paper',true);
      insert into public.pl_group_names(group_id,name_key,raw_name,source,active) values('${KTC_GROUP}','cambridge paper lbs','Cambridge Paper (LBS)','bill',true);
      insert into public.vendor_bills values('b1','NexPac','2026-07-01','active',false,'${us}'),('b2','NexPac','2026-07-01','active',true,'${us}'),('b3','Other','2026-07-01','active',false,'OTHER');
      insert into public.vendor_bill_lines values('l1','b1','item','Cambridge Roofing (LBS)',100,'lb'),('l2','b1','item','Cambridge Paper (LBS)',100,'lb'),
        ('l3','b2','item','Cambridge Pool',1,'lb'),('l4','b3','item','Cambridge DryLam (LBS)',1,'lb'),('l5','b1','freight','Cambridge Decking (LBS)',1,'lb');`);
    await query('insert into public.nextrade_sales_invoices select * from jsonb_populate_record(null::public.nextrade_sales_invoices,$1::jsonb)', [JSON.stringify(sqlInvoice)]);
    await query('insert into public.nextrade_invoice_evidence select * from jsonb_populate_record(null::public.nextrade_invoice_evidence,$1::jsonb)', [JSON.stringify(sqlEvidence())]);
    await db.exec(fs.readFileSync(path.join(__dirname, '../sql/nextrade-cost-mapping.sql'), 'utf8'));
    // an existing live-style KTC mapping, saved with the ORIGINAL function before the new SQL
    await db.exec('set role service_role');
    const scope = { company_id: company, actor, floor: null, from: '2026-06-01', to: '2026-12-04' };
    await call('hub_set_nextrade_cost_mapping', { ...scope, product_code: 'ROOFING', unit: 'lb', group_id: KTC_GROUP, revision: 0 });
    await db.exec('reset role');
    const before = await query('select * from public.nextrade_cost_mappings');
    const own = fs.readFileSync(path.join(__dirname, '../sql/nextrade-own-product-groups.sql'), 'utf8');
    await test('SQL: add-only install, replays cleanly, existing mapping rows keep every value (nt_group_id null)', async () => {
      await db.exec(own); await db.exec(own);
      const after = await query('select * from public.nextrade_cost_mappings');
      assert.equal(after.length, 1); assert.equal(after[0].nt_group_id, null);
      const { nt_group_id, ...rest } = after[0]; assert.deepEqual(rest, before[0]);
      assert.deepEqual((await query('select count(*)::int n from public.pl_group_names'))[0].n, 1);
    });
    await db.exec('set role service_role');
    let group;
    await test('SQL groups: create / CAS update / KTC name refused / duplicate refused / switch off always possible', async () => {
      const make = extra => call('hub_save_nextrade_product_group', { actor, id: null, revision: 0, display_name: 'Roofing (Canada)', cost_source: 'supplier_bills', active: true, ...extra });
      await assert.rejects(() => make({ display_name: 'stock  PAPER' }), /NT_GROUP_NAME_KTC/);
      group = await make(); assert.equal(group.revision, 1); assert.equal(group.name_key, 'roofing canada');
      await assert.rejects(() => make({ display_name: 'roofing - canada' }), /NT_GROUP_NAME_TAKEN/);
      await assert.rejects(() => make({ revision: 1 }), /NT_GROUP_CONFLICT/);
      await assert.rejects(() => make({ cost_per_unit: 1, cost_source: 'guess' }), /NT_GROUP_INVALID/);
      await assert.rejects(() => make({ id: group.id, revision: 0 }), /NT_GROUP_CONFLICT/);
      await db.exec(`reset role; insert into public.pl_product_groups values(gen_random_uuid(),'Roofing (Canada)',true); set role service_role`);
      const off = await make({ id: group.id, revision: 1, active: false }); assert.equal(off.active, false); assert.equal(off.revision, 2);
      await assert.rejects(() => make({ id: group.id, revision: 2, display_name: 'Stock Paper' }), /NT_GROUP_NAME_KTC/);
      group = await make({ id: group.id, revision: 2, active: true });
      assert.equal((await query('select count(*)::int n from public.nextrade_product_group_events'))[0].n, 3);
    });
    await test('SQL bill names: KTC names, unknown / disputed / other books / non-goods / outside the window refused; remove keeps the row with why', async () => {
      const set = extra => call('hub_set_nextrade_group_bill_name', { actor, group_id: group.id, action: 'add', raw_name: 'Cambridge Roofing (LBS)', floor: null, ...extra });
      await assert.rejects(() => set({ raw_name: 'cambridge paper (lbs)' }), /NT_GROUP_NAME_KTC/);
      for (const raw_name of ['Nothing like this', 'Cambridge Pool', 'Cambridge DryLam (LBS)', 'Cambridge Decking (LBS)']) await assert.rejects(() => set({ raw_name }), /NT_GROUP_NAME_UNKNOWN/);
      await assert.rejects(() => set({ floor: '2026-07-02' }), /NT_GROUP_NAME_UNKNOWN/);
      const added = await set(); assert.equal(added.name_key, 'cambridge roofing lbs');
      await assert.rejects(() => set({ raw_name: 'CAMBRIDGE roofing lbs' }), /NT_GROUP_NAME_TAKEN/);
      await assert.rejects(() => set({ action: 'remove', reason: 'no' }), /NT_GROUP_INVALID/);
      const removed = await set({ action: 'remove', reason: 'wrong supplier name' });
      assert.equal(removed.active, false); assert.equal(removed.remove_reason, 'wrong supplier name');
      assert.equal((await query('select count(*)::int n from public.nextrade_product_group_bill_names'))[0].n, 1, 'removed row kept');
      await set();
      assert.equal((await query('select count(*)::int n from public.nextrade_product_group_bill_names'))[0].n, 2);
    });
    await test('SQL estimates: append-only, text rate, not before 1 June 2026 or the window, not on a switched-off group', async () => {
      const add = extra => call('hub_add_nextrade_group_estimate', { actor, group_id: group.id, unit: 'lb', cost_per_unit: '0.125', effective_from: '2026-06-01', floor: null, note: null, ...extra });
      for (const bad of [{ cost_per_unit: 0.125 }, { cost_per_unit: '0' }, { cost_per_unit: '1.1234567' }, { unit: 'box' }, { effective_from: '2026-05-31' }, { floor: '2026-07-01' }, { effective_from: '2026-13-01' }])
        await assert.rejects(() => add(bad), /NT_GROUP_INVALID/);
      assert.equal(Number((await add()).cost_per_unit), 0.125); await add({ cost_per_unit: '0.15', effective_from: '2026-09-01', note: 'Canada quote' });
      assert.equal((await query('select count(*)::int n from public.nextrade_product_group_estimates'))[0].n, 2);
      await assert.rejects(() => db.exec('update public.nextrade_product_group_estimates set cost_per_unit=1'), /permission denied/);
      await assert.rejects(() => db.exec('delete from public.nextrade_product_group_estimates'), /permission denied/);
    });
    await test('SQL mapping target: one target only, same evidence check, audit kept; the original function is untouched and cannot set two targets', async () => {
      const set = extra => call('hub_set_nextrade_cost_mapping_target', { ...scope, product_code: 'ROOFING', unit: 'lb', group_id: null, nt_group_id: group.id, revision: 1, ...extra });
      await assert.rejects(() => set({ group_id: KTC_GROUP }), /NT_MAPPING_INVALID/);
      await assert.rejects(() => set({ product_code: 'OTHER', revision: 0 }), /NT_MAPPING_EVIDENCE/);
      await assert.rejects(() => set({ nt_group_id: '99999999-9999-4999-8999-999999999999' }), /NT_MAPPING_GROUP/);
      await assert.rejects(() => set({ revision: 0 }), /NT_MAPPING_CONFLICT/);
      const nt = await set(); assert.equal(nt.group_id, null); assert.equal(nt.nt_group_id, group.id); assert.equal(nt.revision, 2);
      await assert.rejects(() => call('hub_set_nextrade_cost_mapping', { ...scope, product_code: 'ROOFING', unit: 'lb', group_id: KTC_GROUP, revision: 2 }), /one_target|check constraint/);
      const back = await set({ group_id: KTC_GROUP, nt_group_id: null, revision: 2 }); assert.equal(back.group_id, KTC_GROUP); assert.equal(back.nt_group_id, null);
      const events = await query('select revision, before_row, after_row from public.nextrade_cost_mapping_events order by revision');
      assert.deepEqual(events.map(e => e.revision), [1, 2, 3]); assert.equal(events[1].after_row.nt_group_id, group.id);
      assert.equal((await call('hub_set_nextrade_cost_mapping', { ...scope, product_code: 'ROOFING', unit: 'lb', group_id: null, revision: 3 })).revision, 4, 'original still works');
      await db.exec(`reset role; update public.nextrade_product_groups set active=false; set role service_role`);
      await assert.rejects(() => set({ revision: 4 }), /NT_MAPPING_GROUP/);
    });
    await test('SQL privileges: anon / signed-in users see nothing; service role cannot delete history', async () => {
      await assert.rejects(() => db.exec('delete from public.nextrade_product_groups'), /permission denied/);
      await assert.rejects(() => db.exec('delete from public.nextrade_product_group_bill_names'), /permission denied/);
      await assert.rejects(() => db.exec('update public.nextrade_product_group_events set kind=$$group$$'), /permission denied/);
      for (const role of ['anon', 'authenticated']) {
        await db.exec('reset role; set role ' + role);
        for (const table of ['nextrade_product_groups', 'nextrade_product_group_bill_names', 'nextrade_product_group_estimates', 'nextrade_product_group_events'])
          await assert.rejects(() => db.exec('select * from public.' + table), /permission denied/);
        await assert.rejects(() => query("select public.hub_save_nextrade_product_group('{}'::jsonb)"), /permission denied/);
      }
      await db.exec('reset role');
    });
  } finally { await db.close(); }
}

(async () => {
  await pureTests(); await costingTests(); await screenTests(); await serverTests(); await sqlTests();
  console.log(`\n${count} NextTrade-only group checks passed; synthetic and disposable only.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
