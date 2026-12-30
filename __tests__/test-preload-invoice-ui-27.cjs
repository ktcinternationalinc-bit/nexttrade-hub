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
const ready = { ...draft, revision: 3, header: { ...draft.header, shipping_terms: 'EXW' },
  items: [{ description: 'Stock', quantity: '2', unit_price: '20' }] };
const review = { ...ready, status: 'review', items: [{ ...ready.items[0], wave_product_id: 'old', wave_product_name: 'Historical product' }] };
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
    field: label => nodes(list.find(n => n.type === 'label' && text(n).startsWith(label))).find(n => n.type === 'input' || n.type === 'textarea')?.props,
    control: (field, index = 0) => list.filter(n => n.props.placeholder === field || n.props['aria-label'] === field)[index]?.props,
    component: name => list.find(n => n.type?.name === name)?.props,
    list
  };
}

function assertHubDraft(view) {
  assert.doesNotMatch(view.content, /wave|send for review|return to draft|review invoice|in review/i);
  for (const n of view.list) {
    for (const attr of ['title', 'placeholder', 'aria-label']) assert.doesNotMatch(n.props[attr] || '', /wave|for review/i);
  }
}

function setup({ row = draft, write = true, confirm = true, accept = true, response, business = us, register = [], person = {}, askResponse, payerMode = false } = {}) {
  const calls = [], states = [], refs = [], prompts = [], alerts = [], csv = [], prints = [], asks = [];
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
    if (url === endpoint + '?confirmed_order_id=' + row.order_id) {
      assert.equal(init.body, undefined);
      assert.equal(init.cache, 'no-store');
      return Response.json({ ok: true, draft: { ...row, status:'confirmed', invoice_id:'posted', already_confirmed:true } });
    }
    // Ask Max has its own route. It is never part of saving or confirming.
    if (url === endpoint + '/ask') {
      asks.push(JSON.parse(init.body));
      return askResponse ? askResponse() : Response.json({ ok: true, ask: {}, alerted: 1 });
    }
    assert.equal(url, endpoint);
    if (!init.body) {
      assert.equal(init.cache, 'no-store');
      return Response.json({ ok: true, drafts: [row, { ...row, order_id: 2, status: 'confirmed' }], canWrite: write, canConfirm: confirm, who_pays_ready: payerMode });
    }
    const body = JSON.parse(init.body);
    calls.push(body);
    if (response) return response(body);
    const status = { save: 'draft', confirm: 'confirmed' }[body.action];
    return Response.json({ ok: true, draft: { ...row, status, invoice_id: status === 'confirmed' ? 'posted' : null } });
  };
  const supabase = {
    from(name) {
      assert.ok(['accounting_invoice_items', 'accounting_invoice_payments'].includes(name));
      return { select() { return this; }, eq() { return this; }, order() { return Promise.resolve({ data: [] }); } };
    }
  };
  const stubs = {
    './CategoryPicker': { useAccountingRefresh() {} },
    react: hooks, '../lib/hub-fetch': { hubFetch: api }, '../lib/supabase': { supabase }, '../lib/fetch-all-rows': {},
    './CashOnHandPanel': { CashInvoiceReceipt: () => null },
    '../lib/wave-business': { scopeIfRegistered: rows => rows, getActiveWaveBusiness: () => business },
    '../lib/payment-matching': { roundMoney: n => Math.round(n * 100) / 100 },
    '../lib/profitability': { isTransportLine: require('../src/lib/profitability').isTransportLine }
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
      window: {
        confirm: text => { prompts.push(text); return accept; },
        open: () => ({ document: { open() {}, write: html => prints.push(html), close() {} } })
      }, reload: () => { reloads++; },
      require: dep => stubs[dep] || (dep.startsWith('./') ? () => null : local(dep)) });
    return exports;
  }
  const panel = stubs['./PreloadInvoicePanel'] = component('PreloadInvoicePanel');
  stubs['./CustomerDoesBox'] = component('CustomerDoesBox');
  stubs['./ShippingPartsBox'] = component('ShippingPartsBox');
  stubs['./InvoiceHistory'] = component('InvoiceHistory');
  stubs['./HubChats'] = { openNewMessage: () => true, chatsAreReady: () => false }; // the message button of the read-only window, tested in test-invoice-message-and-bank-line
  stubs['./InvoiceShippingBreakdown'] = { default: () => null, ReleaseNumbers: () => null, BreakdownButton: () => null, useInvoiceShipping: () => ({ releases: [], orders: {}, allowed: false, openAt: null, toggle() {} }) };
  stubs['./PreloadAskBox'] = component('PreloadAskBox');
  const form = component('AccountingInvoicesTab').default;
  function render(extra = {}) {
    pos = 0;
    const view = tree(form({ isSuperAdmin: true, userProfile: { id: 'admin' },
      toast: { success: s => alerts.push(s), error: s => alerts.push(s) }, ...person, ...extra }));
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
    assertHubDraft(list.panel);
    assert.ok(!list.panel.button('Review'));
    assert.ok(list.panel.button(label), 'Expected ' + label + ' in ' + list.panel.content);
    list.panel.button(label).onClick();
    const editor = render();
    assertHubDraft(editor);
    return editor;
  }
  return { render, show, open, calls, prompts, alerts, csv, prints, asks, reloads: () => reloads };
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
    if (view.component('InvoiceList')?.merged.payFilter === 'draft') assertHubDraft(view);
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

test('history is scoped to the draft or invoice, and stays off the actual customer printout', async () => {
  const h = setup({ register: [{ ...legacy, notes: 'Customer note', terms: 'Customer clause',
    history: 'Internal staff note', markup_override_note: 'Internal freight exception' }] });
  assert.ok(!h.render().component('InvoiceHistory'));
  h.render().button('View').onClick();
  await settle();
  const detail = h.render();
  assert.equal(detail.component('InvoiceHistory').invoiceId, legacy.id);
  detail.button('Print / Save PDF').onClick();
  await settle();
  assert.equal(h.prints.length, 1);
  assert.match(h.prints[0], /LEGACY 20/);
  assert.match(h.prints[0], /Customer note/);
  assert.match(h.prints[0], /Customer clause/);
  assert.doesNotMatch(h.prints[0], /History|Internal staff note|Internal freight exception|Invoice confirmed/i);
  const editor = await setup().open('Edit draft');
  assert.equal(editor.component('InvoiceHistory').orderId, draft.order_id);
  assert.equal(editor.component('InvoiceHistory').invoiceId, undefined);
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

test('an editor can save an unfinished draft without posting it or changing the references', async () => {
  const h = setup({ confirm: false });
  const view = await h.open('Edit draft');
  const picker = view.control('Search customer…');
  assert.deepEqual(Array.from(picker.items, c => c.id), [buyer.id, alternate]);
  assert.notEqual(picker.getLabel(picker.items[0]), picker.getLabel(picker.items[1]));
  assert.match(view.content, /Warehouse LLC/);
  for (const field of ['Invoice #', 'Release #']) assert.equal(view.field(field).disabled, true);
  for (const action of ['Save', 'Approve', 'Delete', 'Confirm invoice']) assert.ok(!view.button(action));
  picker.onPick(alternate);
  const save = h.render().button('Save draft').onClick;
  await Promise.all([save(), save()]);
  assert.equal(h.calls.length, 1);
  const body = h.calls[0];
  assert.deepEqual(Object.keys(body).sort(), ['action', 'header', 'items', 'order_id', 'revision']);
  assert.equal(body.action, 'save');
  assert.equal(body.order_id, draft.order_id);
  assert.equal(body.revision, draft.revision);
  assert.deepEqual(body.items, []);
  assert.ok(!('invoice_number' in body.header || 'release_number' in body.header));
  assert.equal(draftDetails(body.header, body.items, false).header.accounting_customer_id, alternate);
  assert.equal(h.prompts.length, 0);
  assert.equal(h.reloads(), 0);
  assert.ok(!h.render().button('Save draft'));
});

test('Confirm invoice is present immediately, but missing details and a nonpositive total cannot post', async () => {
  const h = setup();
  const editor = await h.open('Edit draft');
  assert.ok(editor.button('Save draft') && editor.button('Confirm invoice'));
  await editor.button('Confirm invoice').onClick();
  editor.control('Line description').onChange({ target: { value: 'Widgets' } });
  h.render().control('Unit price').onChange({ target: { value: '55' } });
  await h.render().button('Confirm invoice').onClick();
  h.render().field('EXW').onChange();
  h.render().control('Unit price').onChange({ target: { value: '-55' } });
  await h.render().button('Confirm invoice').onClick();
  h.render().control('Unit price').onChange({ target: { value: '55' } });
  h.render().control('Search customer…').onPick('archived');
  await h.render().button('Confirm invoice').onClick();
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.prompts, []);
  assert.ok(h.render().button('Save draft'));
});

test('payer-enabled drafts can be incomplete, but invoice confirmation requires both payers and positive combined CNF', async () => {
  const row = { ...ready, header: { ...ready.header, shipping_terms: 'CNF_INCLUDED', customer_does_trucking: true,
    customer_does_freight: false, shipping_cost_estimate: 500 } };
  const incomplete = setup({ row, payerMode: true });
  const first = await incomplete.open('Edit draft');
  assert.ok(!first.component('CustomerShippingOptions'));
  assert.ok(first.list.find(n => n.props.name === 'who_pays_trucking' && n.props.value === 'customer').props.checked);
  assert.ok(!first.list.some(n => n.props.name === 'who_pays_freight' && n.props.checked));
  await first.button('Save draft').onClick();
  assert.equal(incomplete.calls.length, 1);
  assert.equal(incomplete.calls[0].action, 'save');
  const h = setup({ row, payerMode: true });
  const editor = await h.open('Edit draft');
  await editor.button('Confirm invoice').onClick();
  assert.equal(h.calls.length, 0);
  editor.list.find(n => n.props.name === 'who_pays_freight' && n.props.value === 'ktc').props.onChange();
  h.render().control('Shipping (ocean freight) estimate in USD').onChange({ target: { value: '0' } });
  await h.render().button('Confirm invoice').onClick();
  assert.equal(h.calls.length, 0);
  h.render().control('Shipping (ocean freight) estimate in USD').onChange({ target: { value: '79.50' } });
  await h.render().button('Confirm invoice').onClick();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].header.customer_does_freight, false);
  assert.equal(h.calls[0].header.customer_does_freight_answered, true);
  assert.equal(h.calls[0].header.shipping_cost_estimate, '79.5');
});

test('one direct confirmation uses unsaved edits, discounts, notes, terms and the correct shipping charges', async () => {
  const h = setup();
  const editor = await h.open('Edit draft');
  assert.ok(!editor.component('CustomerDoesBox'));
  assert.equal(editor.list.filter(n => n.props.name === 'ship_terms').length, 3);
  const parts = editor.component('ShippingPartsBox');
  assert.equal(parts.releaseText, draft.release_number);
  assert.ok(!parts.disabled);
  const options = editor.component('CustomerShippingOptions');
  assert.ok(!options.disabled);
  options.onChange('trucking', true);
  assert.equal(h.render().component('CustomerShippingOptions').trucking, true);
  h.render().field('Notes').onChange({ target: { value: 'Custom note' } });
  h.render().field('Terms').onChange({ target: { value: 'Customer clause' } });
  h.render().control('Line description').onChange({ target: { value: 'Widgets' } });
  h.render().control('Quantity').onChange({ target: { value: '2' } });
  h.render().control('Unit price').onChange({ target: { value: '55' } });
  h.render().field('CNF — shipping by us, charged').onChange();
  h.render().field('Our shipping cost').onChange({ target: { value: '30' } });
  h.render().field('Our shipping cost').onBlur({ target: { value: '30' } });
  assert.equal(h.render().control('Unit price', 1).value, '30');
  h.render().control('Unit price', 1).onChange({ target: { value: '40' } });
  h.render().button('− add discount line').onClick();
  h.render().control('Unit price', 2).onChange({ target: { value: '-5' } });
  assert.equal(h.calls.length, 0);
  const post = h.render().button('Confirm invoice').onClick;
  await Promise.all([post(), post()]);
  assert.equal(h.prompts.length, 1);
  assert.match(h.prompts[0], /AMERICA 1884.*Buyer LLC.*\nRelease 1001-1698.*145\.00/);
  assert.equal(h.calls.length, 1);
  const body = h.calls[0];
  assert.equal(body.action, 'confirm');
  assert.equal(body.order_id, draft.order_id);
  assert.equal(body.revision, draft.revision);
  assert.doesNotMatch(JSON.stringify(body), /wave_|invoice_number|release_number|approval_status/i);
  const { header, items } = draftDetails(body.header, body.items, true);
  assert.equal(header.customer_does_trucking, true);
  assert.equal(header.customer_does_freight, false);
  assert.equal(header.shipping_terms, 'CNF_SEPARATE');
  assert.equal(header.shipping_cost_estimate, 30);
  assert.equal(header.notes, 'Custom note');
  assert.equal(header.terms, 'Customer clause');
  assert.equal(items[0].description, 'Widgets');
  assert.equal(items[0].quantity, 2);
  assert.deepEqual(items.map(it => it.unit_price), [55, 40, -5]);
  assert.equal(h.reloads(), 1);
  assert.ok(!h.render().panel.content);
});

test('CNF included keeps the breakdown cost internal and saves the customer freight choice on the draft', async () => {
  const h = setup({ row: ready, confirm: false });
  const editor = await h.open('Edit draft');
  editor.field('CNF — shipping by us, included').onChange();
  const parts = h.render().component('ShippingPartsBox');
  assert.equal(parts.terms, 'CNF_INCLUDED');
  parts.onTotal(25, { fromSave: true });
  h.render().component('CustomerShippingOptions').onChange('freight', true);
  assert.equal(h.render().control('Unit price', 1), undefined);
  assert.ok(!h.render().button('Confirm invoice'));
  await h.render().button('Save draft').onClick();
  assert.equal(h.calls.length, 1);
  const { header, items } = draftDetails(h.calls[0].header, h.calls[0].items, true);
  assert.equal(header.shipping_terms, 'CNF_INCLUDED');
  assert.equal(header.shipping_cost_estimate, 25);
  assert.equal(header.customer_does_freight, true);
  assert.equal(items.length, 1);
  assert.equal(items[0].unit_price, 20);
});

test('an approver without edit rights confirms only the saved revision for drafts and prior review rows', async () => {
  for (const row of [ready, review]) {
    const h = setup({ row: { ...row, order_id: String(row.order_id), revision: String(row.revision) }, write: false });
    const editor = await h.open('Open draft');
    assert.equal(editor.control('Unit price').disabled, true);
    assert.equal(editor.control('Search customer…').disabled, true);
    assert.equal(editor.component('CustomerShippingOptions').disabled, true);
    assert.equal(editor.component('ShippingPartsBox').disabled, true);
    assert.ok(!editor.button('Save draft') && !editor.button('− add discount line'));
    await editor.button('Confirm invoice').onClick();
    assert.match(h.prompts[0], /Buyer LLC.*\nRelease 1001-1698.*40\.00/);
    assert.deepEqual(h.calls, [{ action: 'confirm', order_id: draft.order_id, revision: 3 }]);
    assert.equal(h.reloads(), 1);
    assert.ok(!h.render().panel.content);
  }
});

test('previous review rows can be edited and either saved or confirmed without an extra step or Wave mapping', async () => {
  const search = setup({ row: review });
  const field = (await search.show()).list.find(n => n.props.placeholder?.startsWith('Search invoices')).props;
  field.onChange({ target: { value: 'draft' } });
  assert.ok(search.render().panel.button('Edit draft'));
  field.onChange({ target: { value: 'review' } });
  assert.match(search.render().panel.content, /No drafts match/);
  for (const action of ['save', 'confirm']) {
    const h = setup({ row: review });
    const editor = await h.open('Edit draft');
    assert.ok(!editor.control('Unit price').disabled);
    assert.doesNotMatch(editor.content, /Historical product/);
    editor.control('Unit price').onChange({ target: { value: '35' } });
    await h.render().button(action === 'save' ? 'Save draft' : 'Confirm invoice').onClick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].action, action);
    assert.equal(h.calls[0].revision, review.revision);
    assert.equal(h.calls[0].items[0].unit_price, '35');
    assert.doesNotMatch(JSON.stringify(h.calls[0]), /wave_|Historical product/i);
    assert.equal(h.prompts.length, action === 'save' ? 0 : 1);
  }
});

test('cancelling the prompt preserves unsaved edits and sends nothing', async () => {
  const h = setup({ row: ready, accept: false });
  const editor = await h.open('Edit draft');
  editor.control('Unit price').onChange({ target: { value: '22' } });
  await h.render().button('Confirm invoice').onClick();
  assert.equal(h.prompts.length, 1);
  assert.match(h.prompts[0], /44\.00/);
  assert.equal(h.render().control('Unit price').value, '22');
  assert.ok(h.render().button('Save draft'));
  assert.deepEqual(h.calls, []);
  assert.equal(h.reloads(), 0);
});

test('lost confirmation is checked without a second write, and retains unsaved text for review', async () => {
  for (const retry of [true,false]) {
    const h = setup({ row: ready, response: () => {
      if (!retry) throw Error('lost response');
      return Response.json({ ok:true, draft:{ ...ready, status:'confirmed', invoice_id:'posted', already_confirmed:true } });
    } });
    const editor = await h.open('Edit draft');
    editor.control('Unit price').onChange({target:{value:'31'}});
    await h.render().button('Confirm invoice').onClick();
    if (!retry) {
      const props=h.render().component('PreloadInvoicePanel');
      props.onData({ ...props.data,drafts:[] });
      await h.render().button('Check confirmed invoice').onClick();
    }
    const shown=h.render();
    assert.match(shown.content,/already confirmed/);
    assert.equal(shown.control('Unit price').value,'31');
    assert.ok(!shown.button('Confirm invoice') && !shown.button('Save draft'));
    assert.equal(h.calls.length,1);
    shown.button('Open confirmed invoice').onClick();
    assert.equal(h.reloads(),1);
  }
});
test('a newer draft preserves independent changes and requires a choice for conflicts before posting', async () => {
  for (const [choice,price] of [['Combine and review','31'],['Keep mine for conflicts','31'],['Use saved for conflicts','49']]) {
    const h=setup({row:ready});
    const editor=await h.open('Edit draft');
    editor.control('Unit price').onChange({target:{value:'31'}});
    const props=editor.component('PreloadInvoicePanel');
    props.onData({...props.data,drafts:[{...ready,revision:4,header:{...ready.header,notes:'Other person'},
      items:choice==='Combine and review'?ready.items:[{...ready.items[0],unit_price:'49'}]}]});
    const stale=h.render();
    assert.ok(!stale.button('Save draft'));
    stale.button(choice).onClick();
    assert.equal(h.calls.length,0);
    assert.equal(h.render().control('Unit price').value,price);
    await h.render().button('Save draft').onClick();
    assert.equal(h.calls[0].revision,4);
    assert.equal(h.calls[0].header.notes,'Other person');
    assert.equal(h.calls[0].items[0].unit_price,price);
  }
});
test('view-only, blocked and stale drafts cannot be saved or confirmed', async () => {
  for (const opts of [{ write: false, confirm: false }, { row: { ...review, blocked_reason: 'Unavailable order' } }]) {
    const h = setup(opts);
    const editor = await h.open('View');
    assert.ok(!editor.button('Confirm invoice') && !editor.button('Save draft'));
    assert.equal(editor.control('Unit price').disabled, true);
    assert.equal(editor.component('CustomerShippingOptions').disabled, true);
    assert.equal(editor.component('ShippingPartsBox').disabled, true);
    if (opts.row) assert.match(editor.content, /Unavailable order/);
    assert.deepEqual(h.calls, []);
  }
  const h = setup({ row: ready });
  const props = (await h.open('Edit draft')).component('PreloadInvoicePanel');
  props.onData({ ...props.data, drafts: [{ ...ready, revision: 4 }] });
  const stale = h.render();
  assert.ok(!stale.button('Confirm invoice') && !stale.button('Save draft'));
  assert.match(stale.content, /no longer current/i);
  assert.equal(stale.control('Unit price').disabled, true);
  assert.deepEqual(h.calls, []);
});

test('a conflict or unverified confirmation keeps the draft visible without reporting success', async () => {
  for (const response of [
    () => Response.json({ ok: false, error: 'Revision changed' }, { status: 409 }),
    () => Response.json({ ok: true, draft: { ...ready, status: 'confirmed', invoice_id: null } })
  ]) {
    const h = setup({ row: ready, response });
    const editor = await h.open('Edit draft');
    await editor.button('Confirm invoice').onClick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.reloads(), 0);
    assert.match(h.render().content, /Revision changed|Could not verify/);
    assert.ok(h.render().button('Save draft'));
  }
});

test('normal new invoice cannot bypass a reserved release or invoice number', async () => {
  const h = setup();
  const view = await h.show();
  view.button('Invoices').onClick();
  h.render().button('+ New invoice').onClick();
  assert.ok(!h.render().component('InvoiceHistory'));
  for (const [label, value] of [['Release #', draft.release_number], ['Invoice #', draft.invoice_number]]) {
    h.render().field(label).onChange({ target: { value } });
    assert.ok(h.render().button('Save').disabled);
    assert.match(h.render().content, /open the existing invoice in Drafts/);
    h.render().field(label).onChange({ target: { value: '' } });
  }
});

// ---- Ask Max: an optional second look. It never stands between the maker and Confirm. ----
const makerProps = { isSuperAdmin: false, userProfile: { id: 'maker', role: 'team', name: 'Maker' },
  modulePerms: { 'invoice.view': true, 'invoice.create': true } };

test('Ask Max is optional: one press saves the draft and asks, and Confirm never waits for it', async () => {
  const h = setup({ row: ready, person: makerProps });
  let editor = await h.open('Edit draft');
  // Save and Confirm are there at once. The Ask button appears only when the Ask Max part reports it is switched on.
  assert.ok(editor.button('Save draft') && editor.button('Confirm invoice'));
  assert.ok(!editor.button('Ask Max (optional)'));
  assert.ok(!h.render().component('PreloadAsksStrip'), 'the waiting list is for the owner only');
  const box = editor.component('PreloadAskBox');
  assert.deepEqual([box.orderId, box.revision, box.invoiceId], [ready.order_id, ready.revision, undefined]);
  box.onReady(true);
  box.onNote('Please check the price');
  editor = h.render();
  assert.equal(editor.component('PreloadAskBox').note, 'Please check the price');
  assert.ok(!editor.button('Confirm invoice').disabled, 'Confirm stays available while a question is typed');
  editor.button('Ask Max (optional)').onClick();
  await settle();
  assert.deepEqual(h.calls.map(call => call.action), ['save']);
  assert.deepEqual(h.asks, [{ action: 'ask', order_id: ready.order_id, revision: ready.revision, note: 'Please check the price' }]);
  assert.match(h.alerts.at(-1), /saved and Max was asked\. You can confirm it without waiting\./);
  assert.equal(h.prompts.length, 0);
});

test('a maker who never asks confirms directly, and a failed question still leaves the draft saved', async () => {
  const direct = setup({ row: ready, person: makerProps });
  const editor = await direct.open('Edit draft');
  editor.component('PreloadAskBox').onReady(true);
  direct.render().button('Confirm invoice').onClick();
  await settle();
  assert.deepEqual(direct.calls.map(call => call.action), ['confirm']);
  assert.equal(direct.asks.length, 0);

  const failed = setup({ row: ready, person: makerProps,
    askResponse: () => Response.json({ ok: false, error: 'Ask Max is unavailable right now.' }, { status: 503 }) });
  const open = await failed.open('Edit draft');
  open.component('PreloadAskBox').onReady(true);
  failed.render().button('Ask Max (optional)').onClick();
  await settle();
  assert.deepEqual(failed.calls.map(call => call.action), ['save']);
  assert.match(failed.alerts.at(-1), /The draft was saved, but Max was not asked: Ask Max is unavailable right now\./);
});

// QA 19 Dec: pressing Ask Max twice on an unchanged draft used to save a new revision and ring the bell again.
test('Max already asked and nothing changed: nothing is saved and no second notice goes out; a typed question asks again', async () => {
  const h = setup({ row: ready, person: makerProps });
  const editor = await h.open('Edit draft');
  const box = editor.component('PreloadAskBox');
  assert.equal(typeof box.onWaiting, 'function');
  assert.equal(typeof box.onChanged, 'function');
  box.onReady(true);
  box.onWaiting(true);
  h.render().button('Ask Max (optional)').onClick();
  await settle();
  assert.equal(h.calls.length, 0, 'nothing is saved');
  assert.equal(h.asks.length, 0, 'no second notice');
  assert.match(h.alerts.at(-1), /already asked about this version of the draft and nothing changed since/);
  assert.ok(!h.render().button('Confirm invoice').disabled, 'Confirm stays available');
  // A question typed for Max asks again, as before.
  h.render().component('PreloadAskBox').onNote('One more thing');
  h.render().button('Ask Max (optional)').onClick();
  await settle();
  assert.deepEqual(h.calls.map(call => call.action), ['save']);
  assert.deepEqual(h.asks.map(ask => ask.note), ['One more thing']);
});

test('the owner gets the waiting list and the answer box, not an Ask button, and can still just confirm', async () => {
  const h = setup({ row: ready });
  const list = await h.show();
  const strip = list.component('PreloadAsksStrip');
  assert.ok(strip, 'the owner sees questions waiting for an answer');
  strip.onOpen(ready.order_id);
  let editor = h.render();
  const box = editor.component('PreloadAskBox');
  assert.equal(box.orderId, ready.order_id);
  assert.equal(box.onNote, undefined, 'the owner does not ask himself');
  box.onReady(true);
  editor = h.render();
  assert.ok(!editor.button('Ask Max (optional)'));
  editor.button('Confirm invoice').onClick();
  await settle();
  assert.deepEqual(h.calls.map(call => call.action), ['confirm']);
  assert.equal(h.asks.length, 0);
  // A draft that left the list cannot be opened from the waiting list.
  const gone = setup({ row: ready });
  (await gone.show()).component('PreloadAsksStrip').onOpen(999);
  assert.match(gone.alerts.at(-1), /not in the list right now/);
});

test('without edit rights there is nothing to ask with, and the Ask Max source never gates Confirm', async () => {
  const h = setup({ row: ready, write: false, person: makerProps });
  const editor = await h.open('Open draft');
  const box = editor.component('PreloadAskBox');
  assert.equal(box.onNote, undefined);
  box.onReady(true);
  assert.ok(!h.render().button('Ask Max (optional)'));
  const source = fs.readFileSync(require.resolve('../src/components/AccountingInvoicesTab.jsx'), 'utf8');
  const confirmButton = source.split('\n').find(line => line.includes("postPreload('confirm')") && line.includes('<button'));
  assert.ok(confirmButton && !/ask/i.test(confirmButton), 'the Confirm button does not look at Ask Max');
  const confirmRule = source.split('\n').find(line => line.includes('const canConfirmDraft ='));
  assert.ok(confirmRule && !/ask/i.test(confirmRule));
});
