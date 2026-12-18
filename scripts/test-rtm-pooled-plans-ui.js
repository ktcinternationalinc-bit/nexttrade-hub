// Render the real draft form against an isolated setup/create adapter. No bank or email connections.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');

function compile(file, extra = '') {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  return new Function('exports', 'require', babel.transformSync(src + extra, {
    babelrc: false, configFile: false,
    presets: [require('next/dist/compiled/babel/preset-react')],
    plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
  }).code);
}
const helper = {};
compile('src/lib/rtm-bank-reconciliation.js')(helper);
const load = compile('src/components/RtmWirePlans.jsx', '\nexport { NewWire };');
const bill = { id: 'bill-1', vendor_name: 'Fixture', bill_number: 'AB-1', open: 6500 };
const bills = [
  bill, { ...bill, id: 'bill-2', bill_number: 'AB-2', open: 4000 },
  { ...bill, id: 'reserved', bill_number: 'RESERVED', reserved: true },
  { ...bill, id: 'fully-paid', bill_number: 'SETTLED', open: 0 },
];
async function mount(setup) {
  const slots = [], calls = [], saved = [], mod = {};
  let mounted = false, index;
  function useState(initial) {
    const i = index++;
    if (!mounted) slots[i] = initial;
    return [slots[i], val => { slots[i] = typeof val === 'function' ? val(slots[i]) : val; }];
  }
  async function hubFetch(url, options) {
    assert.equal(url, '/api/accounting/rtm-wire-plans');
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.ok(['setup', 'create'].includes(body.action));
    const data = body.action === 'setup' ? { ok: true, bills, ...setup } : { ok: true, status: 'draft' };
    return { ok: true, json: async () => data };
  }
  const imports = {
    react: { __esModule: true, default: React, useState, useEffect: cb => { if (!mounted) cb(); } },
    'lucide-react': require('lucide-react'),
    '../lib/hub-fetch': { hubFetch }, '../lib/rtm-bank-reconciliation': helper,
    './WirePaidEmail': {}, './WirePackagesPanel': { ValidateInline: () => null },
  };
  load(mod, name => { assert.ok(imports[name], name); return imports[name]; });
  function render() {
    index = 0;
    const tree = mod.NewWire({ userId: 'fixture-user', onSaved: result => saved.push(result) });
    mounted = true;
    return tree;
  }
  render();
  await new Promise(resolve => setImmediate(resolve));
  function controls(type, label) {
    const result = [];
    function visit(el) {
      if (!React.isValidElement(el)) return;
      if (el.type === type && label.test(el.props['aria-label'] || renderToStaticMarkup(el))) result.push(el.props);
      React.Children.forEach(el.props.children, visit);
    }
    visit(render());
    return result;
  }
  const input = (label, value) => controls('input', label)[0].onChange({ target: { value } });
  return { calls, saved, controls, input, html: () => renderToStaticMarkup(render()),
    add: () => controls('button', / Add<\/button>/), save: () => controls('button', /Save — wait/)[0] };
}

async function main() {
  const ui = await mount({ pooled: true, funding: [] });
  assert.equal(ui.add().length, 2);
  assert.doesNotMatch(ui.html(), /KTC|funding|RESERVED|SETTLED/);
  const first = ui.add()[0];
  assert.equal(first.disabled, false);
  first.onClick();
  first.onClick();
  assert.equal(ui.controls('input', /^Amount /).length, 1);
  assert.equal(ui.controls('input', /^Amount 1$/)[0].value, '6500.00');
  ui.add()[0].onClick();
  assert.equal(ui.add().length, 0);
  assert.doesNotMatch(ui.html(), /<select|KTC|funding/);
  assert.equal(ui.save().disabled, true);
  ui.input(/maxlength="500"/i, '  Statement fixture  ');
  ui.input(/type="date"/, '2026-11-18');
  ui.input(/min="0"/, '0.01');
  ui.input(/^Amount 1$/, '0');
  assert.equal(ui.save().disabled, true);
  ui.input(/^Amount 1$/, '5999.99');
  assert.equal(ui.save().disabled, false);
  assert.match(ui.html(), /10,000.00/);
  await ui.save().onClick();
  assert.deepEqual(ui.calls.map(x => x.action), ['setup', 'create']);
  assert.deepEqual(ui.calls[1], {
    user_id: 'fixture-user', action: 'create', wire_date: '2026-11-18', bank_fee: '0.01', note: 'Statement fixture',
    allocations: [{ bill_id: bill.id, amount: '5999.99' }, { bill_id: 'bill-2', amount: '4000.00' }],
  });
  assert.deepEqual(ui.saved, [{ ok: true, status: 'draft' }]);

  const funding = [{ id: 'source-1', name: 'Legacy transfer', unallocated: 9000, date: '2026-05-01' }];
  const mixed = await mount({ pooled: true, funding });
  mixed.add()[0].onClick();
  assert.doesNotMatch(mixed.html(), /Legacy transfer|KTC|<select/);
  const legacy = await mount({ funding });
  legacy.add()[0].onClick();
  assert.match(legacy.html(), /Legacy transfer/);
  legacy.input(/maxlength="500"/i, 'Older wire');
  await legacy.save().onClick();
  assert.deepEqual(legacy.calls[1].allocations, [{ bill_id: bill.id, amount: '6500.00', funding_id: funding[0].id }]);
  console.log('PASS RTM draft UI, no transfer prompt, unique bills, exact amounts, reservations and legacy fallback.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
