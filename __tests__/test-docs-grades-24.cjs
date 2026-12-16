const assert=require('node:assert/strict');
require('sucrase/register');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {workReport,weights,evidence,labels}=require('../src/lib/work-grades');
const {addManagement}=require('../src/lib/work-management');
const Panel=require('../src/components/WorkGrades').default;

const from='2026-12-17',to='2026-12-18',today='2026-12-19';
const person=id=>({id,name:id,score:{points:88}});
const member=id=>({id,days:[]});
const row=(id,kind,n=1,date=from)=>({person:id,date,kind,n,source:'hub'});
const score=(id,rows,first=from,last=to)=>workReport(member(id),person(id),rows,first,last,today);

assert.deepEqual(weights,{attendance:35,productivity:30,efficiency:20,quality:5,timely:10});
for(const key of ['ship_day','client_docs']) {
  for(const verdict of ['pass','fail']) {
    const kind=key+'_'+verdict;
    assert.ok(evidence.has(kind));
    assert.ok(!Object.hasOwn(labels,kind));
    const report=score('a',[row('a',kind)]);
    assert.equal(report.scores.timely,verdict==='pass'?100:0);
    assert.equal(report.scores.attendance,88);
    assert.equal(report.scores.productivity,null);
    assert.equal(report.scores.efficiency,null);
    assert.equal(report.total,0);
    assert.equal(report.sample.productivity.credits,0);
    assert.equal(report.coverage,45);
    assert.ok(report.provisional);
  }
}
const rows=[
  row('shipping','shipping_timely_pass',2),
  row('shipping','ship_day_fail'),
  row('shipping','ship_day_pass',2,to),
  row('paperwork','client_docs_fail',2),
  row('paperwork','client_docs_pass',3,to),
  row('shipping','client_docs_pass',6,'2026-12-16'),
  row('paperwork','ship_day_fail',7,today)
];
const shipping=score('shipping',rows);
const paperwork=score('paperwork',rows);
assert.deepEqual(shipping.checks,{shipping_timely_pass:2,ship_day_fail:1,ship_day_pass:2});
assert.deepEqual(paperwork.checks,{client_docs_fail:2,client_docs_pass:3});
assert.deepEqual(shipping.sample.timely,{pass:4,n:5});
assert.deepEqual(paperwork.sample.timely,{pass:3,n:5});
assert.equal(shipping.scores.timely,80);
assert.equal(paperwork.scores.timely,60);
assert.equal(score('shipping',rows,from,from).scores.timely,200/3);
assert.equal(score('paperwork',rows,to,to).scores.timely,100);
assert.equal(score('manager',rows).scores.timely,null);
assert.equal(shipping.provisional,false);
assert.equal(paperwork.days[0].checks.client_docs_pass,3);
assert.equal(paperwork.days[1].checks.client_docs_fail,2);

const mgr=score('manager',rows);
addManagement([mgr,shipping,paperwork],{id:'manager',team:['manager','shipping','paperwork']});
assert.deepEqual(mgr.management.parts.timely,{score:70,count:2,weight:25});
assert.equal(mgr.management.personal,88);
assert.equal(mgr.scores.timely,null);

const previous=['timely_pass','ticket_due_pass','ticket_update_fail','wire_timely_pass',
  'shipping_timely_fail','order_status'].map(kind=>row('a',kind));
const mixed=score('a',[...previous,row('a','ship_day_pass'),row('a','client_docs_fail')]);
assert.deepEqual(mixed.sample.timely,{pass:4,n:7});
assert.equal(mixed.scores.timely,400/7);
assert.equal(mixed.total,1);
assert.deepEqual(mixed.sample.productivity,score('a',previous).sample.productivity);

// Open a person's breakdown during server rendering without making an API request.
function screen(id) {
  const data={rows:rows.filter(r=>r.person===id),scope:[id],hub:true,warehouse:true,incomplete:[]};
  const initial=React.useState;
  let first=true;
  React.useState=value=>{
    const state=initial(first?id:value);
    first=false;
    return state;
  };
  try {
    const html=renderToStaticMarkup(React.createElement(Panel,{
      data,report:[member(id)],members:[person(id)],from,to,today
    }));
    return html.replace(/<[^>]+>/g,'').replace(/\s+/g,' ');
  } finally {React.useState=initial;}
}
const statusView=screen('shipping');
const docsView=screen('paperwork');
for(const line of [
  'Shipping In Process · 2 on time · 0 late',
  'At least 30 hours before scheduled loading',
  'Shipped · 2 on time · 1 late',
  'On the recorded load day (ET)',
  'Shipped · 2 on time · 0 late',
  'Shipped · 0 on time · 1 late',
  'Client documents · No verified checks',
]) assert.ok(statusView.includes(line),line);
for(const line of [
  'Client documents · 3 on time · 2 late',
  'Client documents · 3 on time · 0 late',
  'Client documents · 0 on time · 2 late',
  'Marked sent in Post-loading within 48 elapsed hours of the recorded shipment',
  'does not confirm delivery to the client’s inbox',
  'Shipped · No verified checks',
]) assert.ok(docsView.includes(line),line);
console.log('PASS shipping and client document checks, owner and period isolation, manager weighting, daily and period views');
