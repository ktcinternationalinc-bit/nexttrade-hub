// Exercise the real JSX and event handlers with in-memory hook state and a local API stub.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');

function compile(file) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { code } = babel.transformSync(source, {
    babelrc: false, configFile: false,
    presets: [require('next/dist/compiled/babel/preset-react')],
    plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
  });
  const load = new Function('exports', 'require', code);
  return (imports = {}) => {
    const target = {};
    load(target, name => imports[name] || require(name));
    return target;
  };
}
const helper = compile('src/lib/rtm-bank-reconciliation.js')();
const loadDialog = compile('src/components/RtmBankReconciliation.jsx');
const bill = { id: 'new', vendor_name: 'Fixture', bill_number: 'AB-1', open: 6000 };
const paid = { ...bill, id: 'paid', bill_number: 'AB-2', open: 0 };
const payment = { id: 'p1', bill_id: paid.id, amount: '4000.00', paid_date: '2026-11-18' };
const detail = {
  ok: true, canManage: true, bank: { amount_abs: 10000, name: 'Fixture wire' },
  snapshot: { date: '2026-11-18', currency: 'USD' }, bills: [bill, paid], payments: [payment],
};

async function mount(data, pending) {
  const slots = [], calls = [], saved = [];
  let index, mounted = false;
  function useState(initial) {
    const key = index++;
    if (!mounted) slots[key] = initial;
    return [slots[key], value => { slots[key] = typeof value === 'function' ? value(slots[key]) : value; }];
  }
  async function hubFetch(url, options) {
    const body = JSON.parse(options.body);
    calls.push(body);
    const response = body.action === 'detail' ? data : pending == null ? { ok: true } : { ok: true, funding_pending: pending };
    return { ok: true, json: async () => response };
  }
  const Dialog = loadDialog({
    react: { __esModule: true, default: React, useState, useRef: value => useState({ current: value })[0],
      useEffect: callback => { if (!mounted) callback(); } },
    '../lib/hub-fetch': { hubFetch },
    '../lib/rtm-bank-reconciliation': helper,
  }).default;
  function render() {
    index = 0;
    const tree = Dialog({ bankId: 'wire', userId: 'fixture-user', onSaved: action => saved.push(action) });
    mounted = true;
    return tree;
  }
  render();
  await new Promise(resolve => setImmediate(resolve));
  function control(type, label) {
    const hits = [];
    function visit(node) {
      if (!React.isValidElement(node)) return;
      if (node.type === type && label.test(node.props['aria-label'] || (type === 'input' && node.props.type) || renderToStaticMarkup(node))) hits.push(node.props);
      React.Children.forEach(node.props.children, visit);
    }
    visit(render());
    assert.equal(hits.length, 1, type + ' ' + label);
    return hits[0];
  }
  return { html: () => renderToStaticMarkup(render()), calls, saved, control };
}

async function main() {
  const ui = await mount({ ...detail, pooled: true }, 527.25);
  assert.match(ui.html(), /Paid 2026-11-18/);
  assert.doesNotMatch(ui.html(), /<select|KTC|Add split|funding/i);
  const add = ui.control('button', /^Add bill /);
  assert.equal(add.disabled, false);
  add.onClick();
  add.onClick();
  ui.control('button', /Link payment/).onClick();
  const enter = amount => ui.control('input', /^Amount 1$/).onChange({ target: { value: amount } });
  const approve = () => ui.control('button', /Approve reconciliation/);
  enter('6000.01');
  assert.match(ui.html(), /0.01 USD over the wire total/);
  assert.match(ui.html(), /exceeds its open balance/);
  assert.equal(approve().disabled, true);
  enter('5999.99');
  assert.match(ui.html(), /0.01 USD left to match/);
  ui.control('input', /^number$/).onChange({ target: { value: '0.01' } });
  assert.match(ui.html(), /Bills and fee match the wire exactly/);
  assert.equal(approve().disabled, true);
  ui.control('input', /maxlength="500"/i).onChange({ target: { value: 'Statement checked' } });
  ui.control('input', /^checkbox$/).onChange({ target: { checked: true } });
  assert.equal(approve().disabled, false);
  await approve().onClick();
  assert.deepEqual(ui.calls[1].allocations, [{ bill_id: bill.id, amount: '5999.99' }, { payment_id: payment.id }]);
  assert.equal(ui.calls[1].bank_fee, '0.01');
  assert.deepEqual(ui.saved, []);
  assert.match(ui.html(), /Wire matched to the bills.*Finance needs to review funding for 527.25 USD/);
  assert.doesNotMatch(ui.html(), /Approve reconciliation/);
  ui.control('button', /Done/).onClick();
  assert.deepEqual(ui.saved, ['approve']);

  const history = await mount({ ...detail, current: {
    reason: 'Statement', bank_fee: 0, funding_pending: '12.75',
    evidence: [
      { bill: paid, payment, created_payment: false, payment_id: payment.id },
      ...['5012.23', '987.77'].map((amount, i) => ({
        bill, payment: { ...payment, amount, bill_id: bill.id }, created_payment: true, payment_id: 'new-' + i,
        funding: { name: 'Private source' },
      })),
      { payment_id: 'hidden', unavailable: true },
    ],
  } });
  const html = history.html();
  assert.equal(html.match(/AB-1/g).length, 1);
  assert.match(html, /6,000.00/);
  assert.match(html, /Existing payment reused/);
  assert.match(html, /no longer eligible or visible/);
  assert.match(html, /review funding for 12.75 USD/);
  assert.doesNotMatch(html, /Private source|KTC funding/);
  const mixed = await mount({ ...detail, pooled: true, current: {
    reason: 'Statement', bank_fee: 0,
    evidence: [
      { bill: paid, payment, created_payment: false, payment_id: payment.id },
      { bill: paid, payment: { ...payment, amount: '6000' }, created_payment: true, payment_id: 'p2' },
    ],
  } });
  const mixedHtml = mixed.html();
  assert.equal(mixedHtml.match(/AB-2/g).length, 1);
  assert.match(mixedHtml, /6,000.00 recorded here · 4,000.00 previously recorded/);
  assert.match(mixedHtml, /<td[^>]*>10,000.00<\/td>/);
  assert.doesNotMatch(mixedHtml, /Finance needs to review|KTC|funding/i);
  const owner = await mount({ ...detail, pooled: true, snapshot: { date: '2027-01-04', currency: 'USD' }, current: {
    reason: 'January statement', bank_fee: 0, funding_pending: 100,
    evidence: [{ bill, payment: { ...payment, amount: '10000', paid_date: '2027-01-04' }, created_payment: true, payment_id: 'p3' }],
    funding_review: [
      { kind: 'week', date: '2027-01-04', amount: 6500 },
      { kind: 'week', date: '2027-01-02', amount: 500 },
      { kind: 'week', date: '2027-01-01', amount: 1000 },
      { kind: 'boundary', date: '2026-12-28', amount: 1000 },
      { kind: 'existing', date: '2027-01-03', amount: 900 },
      { kind: 'pending', amount: 100 },
    ],
  } });
  const review = owner.html();
  assert.match(review, /<details[^>]*><summary[^>]*>KTC funding review · Payment year 2027/);
  assert.doesNotMatch(review, /<details[^>]* open/);
  assert.match(review, /100.00 USD pending/);
  assert.match(review, /2027-01-02.*500.00/);
  assert.match(review, /only within those seven days/);
  assert.match(review, /2026-12-28.*December funding applied in January/);
  assert.match(review, /Previously recorded payment/);
  assert.match(review, /Pending review/);
  const view = await mount({ ...detail, canManage: false });
  assert.equal(view.control('button', /^Add bill /).disabled, true);
  const funding = [
    { id: 'first', date: '2026-11-10', unallocated: 4500, name: 'Transfer 1' },
    { id: 'second', date: '2026-11-09', unallocated: 2500, name: 'Transfer 2' },
  ];
  const automatic = await mount({ ...detail, pooled: true, funding });
  automatic.control('button', /^Add bill /).onClick();
  assert.doesNotMatch(automatic.html(), /<select|Transfer 1|Add split|funding|KTC/i);
  automatic.control('input', /^Amount 1$/).onChange({ target: { value: '6000' } });
  automatic.control('button', /Link payment/).onClick();
  automatic.control('input', /maxlength="500"/i).onChange({ target: { value: 'Statement checked' } });
  automatic.control('input', /^checkbox$/).onChange({ target: { checked: true } });
  await automatic.control('button', /Approve reconciliation/).onClick();
  assert.deepEqual(automatic.saved, ['approve']);
  assert.equal(automatic.calls[1].bank_snapshot.date, '2026-11-18');
  assert.deepEqual(automatic.calls[1].allocations, [{ bill_id: bill.id, amount: '6000' }, { payment_id: payment.id }]);
  const legacy = await mount({ ...detail, funding });
  legacy.control('button', /^Add bill /).onClick();
  assert.equal(legacy.control('select', /^Funding 1$/).value, 'first');
  const manual = await mount({ ...detail, pooled: false, funding });
  manual.control('button', /^Add bill /).onClick();
  const setAmount = (index, value) => manual.control('input', new RegExp('^Amount ' + index + '$')).onChange({ target: { value } });
  setAmount(1, '6000');
  manual.control('input', /maxlength="500"/i).onChange({ target: { value: 'Statement checked' } });
  manual.control('input', /^checkbox$/).onChange({ target: { checked: true } });
  assert.equal(manual.control('select', /^Funding 1$/).value, 'first');
  assert.match(manual.html(), /4,500.00 USD available/);
  manual.control('button', /Add split/).onClick();
  assert.equal(manual.control('select', /^Funding 2$/).value, 'second');
  setAmount(1, '4200');
  setAmount(2, '1800');
  manual.control('button', /Link payment/).onClick();
  const save = manual.control('button', /Approve reconciliation/);
  assert.equal(save.disabled, false);
  await save.onClick();
  assert.deepEqual(manual.calls[1].allocations, [
    { bill_id: bill.id, amount: '4200', funding_id: 'first' },
    { bill_id: bill.id, amount: '1800', funding_id: 'second' },
    { payment_id: payment.id },
  ]);
  assert.deepEqual(manual.saved, ['approve']);
  console.log('PASS RTM paid date, staff wire matching, owner funding review, year boundary, exact balance, reuse, grouped evidence and legacy split');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
