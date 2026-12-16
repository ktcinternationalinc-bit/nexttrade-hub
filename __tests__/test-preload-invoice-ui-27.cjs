// Offline rendering of the invoice editor and Preload panel. No live reads or writes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { transform } = require('sucrase');
require('sucrase/register');
const React = require('react');
const { US_WAVE_BUSINESS_ID: us } = require('../src/lib/business-of');
const { draftDetails } = require('../src/lib/preload-draft-27');
const buyer = { id: '11111111-1111-4111-8111-111111111111', wave_business_id: us, company_name: 'Buyer LLC', status: 'active', record_status: 'active' };
const alternate = '22222222-2222-4222-8222-222222222222';
const customers = [buyer, { ...buyer, id: alternate }, { ...buyer, id: 'no', status: 'inactive' },
  { ...buyer, id: 'merged', merged_into: buyer.id }, { ...buyer, id: 'foreign', wave_business_id: 'Egypt' },
  { ...buyer, id: 'archived', record_status: 'archived' }];
const draft = { order_id: 123, invoice_number: 'AMERICA 1884', release_number: '1001-1698', status: 'draft',
  revision: 2, warehouse_customer: 'Warehouse LLC', header: { accounting_customer_id: buyer.id, invoice_date: '2026-12-16' }, items: [] };
const review = { ...draft, revision: 3, status: 'review', header: { ...draft.header, shipping_terms: 'EXW' },
  items: [{ description: 'Stock', quantity: '2', unit_price: '20' }] };
const endpoint = '/api/accounting/preload-invoices';
const legacy = { id: 'posted-old', invoice_number: 'LEGACY 20', release_number: '1001-1620',
  wave_business_id: us, accounting_customer_id: buyer.id, total_amount: 100, invoice_date: '2026-12-01',
  approval_status: 'draft', record_status: 'active', wave_status: 'DRAFT', hub_invoice_status: 'confirmed',
  hub_confirmed_at: '2026-12-16T12:00:00Z', source: 'wave_import' };
const compiled = new Map();
const settle = () => new Promise(resolve => setImmediate(resolve));

function tree(root) {
  function nodes(n) { return Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : []; }
  function text(n) { return Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : typeof n === 'string' ? n : ''; }
  const list = nodes(root);
  return {
    content: text(root),
    button: label => list.find(n => n.type === 'button' && text(n) === label)?.props,
    field: label => nodes(list.find(n => n.type === 'label' && text(n).startsWith(label))).find(n => n.type === 'input')?.props,
    control: field => list.find(n => n.props.placeholder === field || n.props['aria-label'] === field)?.props,
    component: name => list.find(n => n.type?.name === name)?.props,
    list
  };
}

function setup({ row = draft, write = true, confirm = true, response, business = us, register = [] } = {}) {
  const calls = [], states = [], refs = [], prompts = [], alerts = [], csv = [];
  let pos = 0, effect, reloads = 0;
  const hooks = {
    useState(initial) {
      const id = pos++;
      if (!(id in states)) states[id] = initial === true ? false : initial;
      return [states[id], value => { states[id] = typeof value === 'function' ? value(states[id]) : value; }];
    },
    useRef(value) { const id = pos++; return refs[id] ||= { current: value }; },
    useEffect(fn) {
      if (fn.toString().includes('controller.abort')) effect = fn;
      if (fn.toString().includes('.onCounts(')) fn();
    }
  };
  const api = async (url, init) => {
    assert.equal(url, endpoint);
    if (!init.body) {
      assert.equal(init.cache, 'no-store');
      return Response.json({ ok: true, drafts: [row, { ...row, order_id: 2, status: 'confirmed' }], canWrite: write, canConfirm: confirm });
    }
    const body = JSON.parse(init.body);
    calls.push(body);
    if (response) return response(body);
    const status = { save: 'draft', review: 'review', reopen: 'draft', confirm: 'confirmed' }[body.action];
    return Response.json({ ok: true, draft: { ...row, status, invoice_id: status === 'confirmed' ? 'posted' : null } });
  };
  const supabase = {
    from(name) {
      assert.ok(['accounting_invoice_items', 'accounting_invoice_payments'].includes(name));
      return { select() { return this; }, eq() { return this; }, order() { return Promise.resolve({ data: [] }); } };
    }
  };
  const stubs = {
    react: hooks, '../lib/hub-fetch': { hubFetch: api }, '../lib/supabase': { supabase }, '../lib/fetch-all-rows': {},
    './CashOnHandPanel': { CashInvoiceReceipt: () => null },
    '../lib/wave-business': { scopeIfRegistered: rows => rows, getActiveWaveBusiness: () => business },
    '../lib/payment-matching': { roundMoney: n => Math.round(n * 100) / 100 },
    '../lib/profitability': { isTransportLine: () => false }
  };
  function component(name) {
    const file = require.resolve('../src/components/' + name + '.jsx');
    const local = require('node:module').createRequire(file);
    if (!compiled.has(name)) {
      const code = fs.readFileSync(file, 'utf8').replace(/\r/g, '')
        .replace('[customers, setCustomers] = useState([])', '[customers, setCustomers] = useState(customersFixture)')
        .replace('[invoices, setInvoices] = useState([])', '[invoices, setInvoices] = useState(registerFixture)')
        .replace('async function load() {\n    setLoading(true);', 'async function load() { return reload();');
      compiled.set(name, transform(code, { transforms: ['imports', 'jsx'] }).code);
    }
    const exports = {};
    vm.runInNewContext(compiled.get(name), { React, exports, customersFixture: customers, registerFixture: register, AbortController,
      document: { createElement: () => ({ click() {} }) }, Blob,
      URL: { createObjectURL(blob) { csv.push(blob); return 'blob:offline'; } },
      window: { confirm: text => { prompts.push(text); return true; } }, reload: () => { reloads++; },
      require: dep => stubs[dep] || (dep.startsWith('./') ? () => null : local(dep)) });
    return exports;
  }
  const panel = stubs['./PreloadInvoicePanel'] = component('PreloadInvoicePanel');
  const form = component('AccountingInvoicesTab').default;
  function render(extra = {}) {
    pos = 0;
    const view = tree(form({ isSuperAdmin: true, userProfile: { id: 'admin' },
      toast: { success: s => alerts.push(s), error: s => alerts.push(s) }, ...extra }));
    const props = view.component('PreloadInvoicePanel');
    if (props) view.panel = tree(panel.default(props));
    return view;
  }
  async function show() {
    render();
    effect();
    await settle();
    assert.ok(!render().panel.content);
    render().button('Drafts (1)').onClick();
    return render();
  }
  async function open(label) {
    const list = await show();
    list.panel.button(label).onClick();
    return render();
  }
  return { render, show, open, calls, prompts, alerts, csv, reloads: () => reloads };
}

test('invoice register reads preserve the visibility floor and approval writes still target real invoices', () => {
  const source = fs.readFileSync(require.resolve('../src/components/AccountingInvoicesTab.jsx'), 'utf8');
  assert.ok(source.includes("fetchAllRows('hub_invoice_register_32', '*', 'created_at', false, _invFloor)"));
  assert.ok(source.includes("supabase.from('hub_invoice_register_32').select('*').eq('id', id)"));
  assert.ok(source.includes("var tbl = isInvoice() ? 'accounting_invoices' : 'accounting_proformas'"));
  assert.equal((source.match(/hub_invoice_register_32/g) || []).length, 2);
});

test('merged navigation isolates Drafts by business and clears draft searches on confirmation', () => {
  const file = require.resolve('../src/components/InvoicesMergedTab.jsx');
  const source = fs.readFileSync(file, 'utf8');
  const state = [], exports = {};
  let pos = 0;
  function useState(initial) {
    const i = pos++;
    if (!(i in state)) state[i] = initial;
    return [state[i], value => { state[i] = value; }];
  }
  function InvoiceList() {}
  vm.runInNewContext(transform(source, { transforms: ['imports', 'jsx'] }).code,
    { exports, React, require: dep => dep === 'react' ? { ...React, useState } : InvoiceList });
  function nav() {
    pos = 0;
    const view = tree(exports.default({}));
    const tab = text => view.list.find(element => element.type?.name === 'Btn' && element.props.children === text)?.props;
    return { tab, list: view.component('InvoiceList'), search: view.list.find(el => el.props.placeholder)?.props };
  }
  nav().tab('Drafts').onClick();
  assert.equal(nav().list.merged.payFilter, 'draft');
  nav().search.onChange({ target: { value: 'warehouse' } });
  nav().list.onGo('invoices');
  assert.equal(nav().list.merged.payFilter, 'all');
  assert.equal(nav().list.merged.search, '');
  nav().tab('Drafts').onClick();
  nav().tab('🇪🇬 Egypt · EGP').onClick();
  assert.equal(nav().list.merged.payFilter, 'all');
  assert.equal(nav().tab('Drafts'), undefined);
});

test('legacy Wave drafts display as confirmed without changing approval actions, search or the detail fields', async () => {
  const h = setup({ register: [legacy] });
  const view = h.render();
  assert.match(view.content, /Confirmed/);
  assert.match(view.content, /Wave approval pending/);
  assert.ok(view.button('Submit') && !view.button('Approve'));
  const change = view.list.find(n => n.props.placeholder?.startsWith('Search invoices')).props.onChange;
  change({ target: { value: 'draft' } });
  assert.doesNotMatch(h.render().content, /LEGACY 20/);
  for (const value of ['confirmed', 'wave approval pending']) {
    change({ target: { value } });
    assert.match(h.render().content, /LEGACY 20/);
  }
  h.render().button('View').onClick();
  await settle();
  const fields = h.render().list.filter(n => n.type?.name === 'Field').map(n => n.props);
  assert.match(fields.find(f => f.label === 'Status').value, /^Confirmed/);
  assert.equal(fields.find(f => f.label === 'Hub approval').value, 'Approval pending');
  assert.equal(fields.find(f => f.label === 'Wave status').value, 'Wave approval pending');
});

test('merged Drafts count and list only Preload rows. Invoice export separates Hub and Wave status', async () => {
  const pending = { ...legacy, id: 'later', invoice_number: 'LATER 30', hub_invoice_status: 'pending_approval', wave_status: null };
  const h = setup({ register: [legacy, pending] });
  await h.show();
  let counts;
  const merged = { biz: 'US', payFilter: 'draft', onCounts: next => { counts = next; } };
  const view = h.render({ merged });
  assert.equal(counts.draft, 1);
  assert.equal(counts.all, 2);
  assert.equal(counts.open, 1);
  assert.doesNotMatch(view.content, /LEGACY 20|LATER 30/);
  assert.match(view.panel.content, /AMERICA 1884/);
  assert.ok(view.button('⬇ CSV').disabled);
  view.button('⬇ CSV').onClick();
  assert.equal(h.csv.length, 0);
  const all = h.render({ merged: { ...merged, payFilter: 'all' } });
  assert.match(all.content, /Confirmed/);
  assert.match(all.content, /Pending approval/);
  all.button('⬇ CSV').onClick();
  const data = await h.csv[0].text();
  assert.match(data, /hub_invoice_status,hub_confirmed_at,wave_status/);
  assert.match(data, /"confirmed","2026-12-16T12:00:00Z","DRAFT"/);
  assert.doesNotMatch(data, /AMERICA 1884/);
  assert.match(data, /"unpaid","draft","Wave"/);
  const bySearch = h.render({ merged: { ...merged, search: 'LEGACY' } });
  assert.equal(counts.draft, 0);
  assert.doesNotMatch(bySearch.content, /LEGACY 20/);
  assert.match(bySearch.panel.content, /No drafts match/);
});

test('separate Drafts tab searches by reference or warehouse customer and excludes confirmed rows', async () => {
  const h = setup();
  const view = await h.show();
  assert.match(view.panel.content, /Warehouse LLC/);
  assert.match(view.panel.content, /Buyer LLC/);
  assert.match(view.panel.content, /AMERICA 1884/);
  assert.equal(view.component('PreloadInvoicePanel').data.drafts.length, 1);
  assert.equal(view.panel.component('PreloadOrder').id, draft.order_id);
  assert.equal(view.button('+ New invoice'), undefined);
  const search = view.list.find(n => n.props.placeholder?.startsWith('Search invoices')).props.onChange;
  for (const value of ['1884', '1001-1698', 'warehouse llc', 'buyer']) {
    search({ target: { value } });
    assert.ok(h.render().panel.button('Edit draft'));
  }
  search({ target: { value: 'unrelated' } });
  assert.match(h.render().panel.content, /No drafts match/);
  assert.ok(!setup({ business: 'Egypt' }).render().panel);
  assert.ok(!setup().render({ defaultMode: 'proformas' }).panel);
  assert.ok(!setup().render({ isSuperAdmin: false, modulePerms: {} }).panel);
});

test('partial draft saves use only the draft API, select US customers and never write identity fields', async () => {
  const h = setup();
  const view = await h.open('Edit draft');
  const picker = view.control('Search customer…');
  assert.deepEqual(Array.from(picker.items, c => c.id), [buyer.id, alternate]);
  assert.notEqual(picker.getLabel(picker.items[0]), picker.getLabel(picker.items[1]));
  assert.match(view.content, /Warehouse LLC/);
  for (const field of ['Invoice #', 'Release #']) assert.equal(view.field(field).disabled, true);
  for (const action of ['Save', 'Approve', 'Delete', 'Confirm invoice']) assert.ok(!view.button(action));
  await view.button('Send for review').onClick();
  assert.equal(h.calls.length, 0);
  picker.onPick(alternate);
  const save = h.render().button('Save draft').onClick;
  await Promise.all([save(), save()]);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0], { action: 'save', order_id: draft.order_id, revision: 2,
    header: { ...draft.header, accounting_customer_id: alternate }, items: [] });
  assert.equal(draftDetails(h.calls[0].header, h.calls[0].items, false).header.accounting_customer_id, alternate);
  assert.ok(!h.render().button('Save draft'));
});

test('review requires terms, positive total and active bill-to. Edits are scoped to this revision', async () => {
  const h = setup();
  const editor = await h.open('Edit draft');
  editor.control('Line description (sent to Wave)').onChange({ target: { value: 'Widgets' } });
  h.render().control('Unit price').onChange({ target: { value: '55' } });
  await h.render().button('Send for review').onClick();
  assert.equal(h.calls.length, 0);
  h.render().list.find(n => n.props.name === 'ship_terms' && n.props.type === 'radio').props.onChange();
  await h.render().button('Send for review').onClick();
  assert.equal(h.calls[0].action, 'review');
  assert.equal(h.calls[0].items[0].unit_price, '55');
  assert.equal(h.calls[0].items[0].description, 'Widgets');
  assert.equal(draftDetails(h.calls[0].header, h.calls[0].items, true).items[0].unit_price, 55);
});

test('only review can confirm, with an explicit prompt, no editable payload and a refreshed list', async () => {
  const h = setup({ row: { ...review, order_id: String(review.order_id), revision: String(review.revision) }, write: false });
  const editor = await h.open('Review');
  assert.equal(editor.control('Unit price').disabled, true);
  assert.equal(editor.control('Search customer…').disabled, true);
  assert.ok(!editor.button('Save draft') && !editor.button('Return to draft'));
  await editor.button('Confirm invoice').onClick();
  assert.match(h.prompts[0], /Buyer LLC.*\nRelease 1001-1698.*40.00/);
  assert.deepEqual(h.calls, [{ action: 'confirm', order_id: draft.order_id, revision: 3 }]);
  assert.equal(h.reloads(), 1);
  assert.ok(!h.render().panel.content);
});

test('view-only, blocked, stale and review-return states cannot post', async () => {
  for (const opts of [{ write: false, confirm: false }, { row: { ...review, blocked_reason: 'Unavailable order' } }]) {
    const editor = await setup(opts).open('View');
    assert.ok(!editor.button('Confirm invoice') && !editor.button('Save draft'));
  }
  const h = setup({ row: review, confirm: false, response: () => Response.json({ ok: false, error: 'Revision changed' }, { status: 409 }) });
  const editor = await h.open('Review');
  assert.ok(!editor.button('Confirm invoice'));
  await editor.button('Return to draft').onClick();
  assert.deepEqual(h.calls, [{ action: 'reopen', order_id: draft.order_id, revision: 3 }]);
  assert.match(h.render().content, /Revision changed/);
  const props = h.render().component('PreloadInvoicePanel');
  props.onData({ ...props.data, drafts: [{ ...review, revision: 4 }] });
  assert.ok(!h.render().button('Return to draft'));
});

test('normal new invoice cannot bypass a reserved release or invoice number', async () => {
  const h = setup();
  const view = await h.show();
  view.button('Invoices').onClick();
  h.render().button('+ New invoice').onClick();
  for (const [label, value] of [['Release #', draft.release_number], ['Invoice #', draft.invoice_number]]) {
    h.render().field(label).onChange({ target: { value } });
    assert.ok(h.render().button('Save').disabled);
    assert.match(h.render().content, /open the existing invoice in Drafts/);
    h.render().field(label).onChange({ target: { value: '' } });
  }
});
