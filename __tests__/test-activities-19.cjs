const assert=require('node:assert/strict');
require('sucrase/register');
const React=global.React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {labels,workReport,teamActivities}=require('../src/lib/work-grades');
const Panel=require('../src/components/WorkGrades').default;
const person='p',date='2026-12-15',m={id:person,name:'Demo',score:{points:80}};
const extras=['ticket_created','ticket_action','ticket_closed','meeting_checkin','calendar_entry','crm_update','crm_followup','warehouse_match','bank_match','wire_prepared'];
const row=(kind,n=1)=>({person,date,kind,n,source:'hub'});
const work=extras.map(k=>row(k));
const records=[...work,row('shipping_timely_pass'),row('timely_fail'),row('shipping_timely_fail')];
const test=rows=>workReport({id:person,days:[]},m,rows,date,date,date,true);
assert.equal(Object.keys(labels).length,56);
assert.equal(test(records).total,10);
assert.equal(test(records).sample.productivity.credits,50);
assert.equal(test(records).scores.timely,100/3);
assert.equal(test([row('shipping_timely_fail')]).total,0);
assert.equal(test([row('shipping_timely_fail')]).scores.timely,0);
assert.equal(test([row('timely_pass')]).scores.timely,100);
assert.equal(test(work).scores.timely,null);
const members=[m],report=[{id:person,days:[]}];
function html(fullTeam) {
 const data={rows:records,scope:[person],hub:true,warehouse:true,fullTeam,incomplete:[],
  history:[{version:1,effective:date,ratings:{ticket_created:3},owners:fullTeam?{order_status:person}:undefined}]};
 const orig=React.useState;let i=0;
 React.useState=v=>{i++;return orig(i===1?person:i===3?true:v)};
 try{return renderToStaticMarkup(React.createElement(Panel,{data,report,members,from:date,to:date,today:date}))}
 finally{React.useState=orig}
}
const screen=html(true);
for(const [kind,label] of Object.entries(labels)){
  const escaped=label.replaceAll('&','&amp;');
  assert.ok(screen.includes(escaped+' difficulty'),escaped);
  assert.equal(screen.includes(escaped+' primary owner'),!teamActivities.includes(kind),escaped);
  if(teamActivities.includes(kind)) assert.ok(!screen.includes(escaped+' shared owner'),escaped);
}
for(const fragment of ['1 / 3 on time','Daily matching','1 bank · 1 Warehouse','1 on time · 1 late · verified loads','1 created · 1 actions · 1 closed','48 difficulty points'])
 assert.ok(screen.includes(fragment),fragment);
assert.ok(!html(false).includes('primary owner</span>'));
assert.ok(!html(false).includes('Rate activity difficulty'));
console.log('PASS 56 categories and owner selectors, ticket and shipping deadline evidence, visible daily matching, restricted controls');
