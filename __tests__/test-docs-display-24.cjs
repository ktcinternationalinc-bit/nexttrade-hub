// Server-render the actual order table and expanded report with locally seeded UI state.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { transform } = require('sucrase');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let initial;
function load(file, imports) {
  const source = fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
  const script = transform(source, {transforms:['imports', 'jsx'], production:true}).code;
  const exports = {};
  vm.runInNewContext(script, { exports, require: id => imports[id] });
  return exports;
}
const Monitor = load('components/OrderMonitorTab.jsx', {
  react: {...React, useState: value => React.useState(initial.length ? initial.shift() : value)},
  '../lib/order-sections': load('lib/order-sections.js', {}),
  '../lib/supabase': {},
  './CategoryPicker': { useAccountingRefresh() {} },
  './OrderBillsAndCosts': { __esModule: true, default: () => null }, // has its own tests: test-order-shipping-costs.js
}).default;
const shipped = '2027-03-13T15:00:00.000Z'; // 10 AM EST
const due = '2027-03-15T15:00:00.000Z'; // 11 AM EDT, 48 elapsed hours later
const link = 'https://warehouse.test/admin/orders/edit-order/12';
const base = {
  stage:'shipped', stage_label:'Shipped', readiness:{key:'prog',words:'In progress'}, deadline:{state:'shipped'},
  deposit:{status:'received'}, invoice:{state:'current'}, outstanding:[], shipped_date:'2027-03-13',
  closure:{}, groups:{shipping:{},documents:{}}, links:{nextrade:link},
};
const docs = { owner:'Yasmeen Mahmoud', shipped_at:shipped, due_at:due, state:'pending', value:null, marked_at:null };
const ship = { owner:'Mahmoud Aman', date:'2027-03-13', state:'on_time', marked_at:shipped };
const rows = ['on_time','pending','late','overdue','review','unverified','na',null].map((state, i) => ({
  ...base, id:i+1, release_number:'REL-' + (state || 'other'),
  client_docs:state ? {...docs,state} : null, ship_day:state ? ship : null,
}));
function render(filter = 'all', search = '', expanded = null) {
  // Initial component state through the selected row and its report. Effects
  // never run during server rendering, so no request leaves this process.
  initial = [{rows, source:'nextrade-staging', tables_ready:true},false,'',filter,search,
    expanded ? expanded.id : null, expanded ? {report:expanded,extra:{closures:[]}} : null];
  return renderToStaticMarkup(React.createElement(Monitor));
}
function details(d, s) {
  return render('all','',{...base,id:12,client_docs:d,ship_day:s}).split('id="nt-order-report"')[1];
}
const all = render();
assert.match(all, /Client documents due\/late · 3/);
assert.match(all, /Client docs · Overdue/);
assert.match(all, /Client docs · Check timing/);
assert.match(all, /Client docs · Shipment unverified/);
assert.match(all, /Shipped update · On time/);
assert.match(all, /Due Mar 15, 11:00 AM ET/);
assert.equal((all.match(/data-client-docs=/g) || []).length, 7);
assert.deepEqual(render('client_docs').match(/REL-\w+/g), ['REL-overdue','REL-pending','REL-late']);
assert.deepEqual(render('client_docs','pending').match(/REL-\w+/g), ['REL-pending']);
assert.match(render('client_docs','unverified'), /No order matches this filter/);
const done = details({...docs,state:'on_time',value:'yes',marked_at:'2027-03-14T17:05:00Z'},ship);
for (const text of ['Yasmeen Mahmoud','Mahmoud Aman','Customer Email and all paperwork completed',
  'Yes · marked sent','does not verify delivery','Recorded load day · Mar 13, 2027',
  'Recorded as Shipped · Mar 13, 2027, 10:00 AM EST',
  'Due 48 hours after the Shipped update · Mar 15, 2027, 11:00 AM EDT',
  'Confirmed by · Mar 14, 2027, 1:05 PM EDT',
  link+'#post_loading_documentation_status_submission', link+'#shipped_status_submission']) {
  assert.ok(done.includes(text), text);
}
const review = details({...docs,state:'review',value:'no'}, {...ship,state:'review',date:null});
assert.match(review, /timing is uncertain/);
assert.match(review, /Actual load day unavailable/);
assert.match(review, /Review only/);
assert.doesNotMatch(review, /Confirmed by/);
assert.match(details({...docs,state:'on_time',value:'yes',marked_at:'2027-03-16T14:00:00Z',proven_by:due},null),
  /Confirmed by · Mar 15, 2027, 11:00 AM EDT/);
const unknown = details({...docs,state:'unverified',shipped_at:null,due_at:null}, null);
assert.match(unknown, /48-hour check is unscored/);
assert.doesNotMatch(unknown, /Invalid Date|1970|Mahmoud Aman/);
assert.doesNotMatch(details({...docs,state:'na',value:'na'},null), /Due 48 hours/);
assert.doesNotMatch(details(null,null), /Client documents|Shipped update/);
console.log('PASS order list, client documents filter, expanded report, ET/DST, uncertain and absent timing');
