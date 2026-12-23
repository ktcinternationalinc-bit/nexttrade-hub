// The new Quality columns, the owner's panels and the unchanged earlier periods. Invented people only.
const assert=require('node:assert/strict');
require('sucrase/register');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const Panel=require('../src/components/WorkGrades').default;
const Quality=require('../src/components/QualityGrade').default;
const {TaskList,DayRating,Reopened,allowed}=require('../src/components/WorkTasks');
const {startingRules,taskList,defaults}=require('../src/lib/work-tasks');
const {workReport}=require('../src/lib/work-grades');
const {dailyLines,individualCsv}=require('../src/lib/individual-attendance');

const people=[['a','Ada Reed'],['b','Ben Cole']].map(([id,name])=>({id,name,start:'2026-12-15',score:{points:80},days:[]}));
const facts={tickets:[['2026-12-24',60,[{ticket:'T-1',score:35,updated:false,silent:4,late:0,due:'2026-12-30'}]]],good:[['2026-12-24',9]],
  bad:[{date:'2026-12-24',kind:'invoice_reopened',label:'Invoice <7>'}],ratings:[{date:'2026-12-24',points:-20,note:'Left the truck waiting',version:1}],
  items:[{task:'orange',name:'Orange boxes after shipping',label:'Order 1009-41',due:Date.parse('2026-12-24T15:00:00Z'),done:null,days:[['2026-12-24',82,0.7]]}]};
const tasks=taskList([],startingRules({order_status:'a',bank_match:'b'},{ship_day:'a'}));
const data=x=>({scope:['a','b'],rows:[],incomplete:[],benchmarks:[],history:[],hub:true,warehouse:true,historyReady:true,fullTeam:true,
  quality:{people:{a:facts,b:{tickets:[],items:[],good:[],bad:[],ratings:[]}},tasks,events:[{event:'7',day:'2026-12-24',label:'Invoice 7',maker:'a',answer:'undecided',version:0}]},...x});
const show=(from,to,x)=>renderToStaticMarkup(React.createElement(Panel,{data:data(x),report:people,members:people,from,to,today:'2026-12-29'}));

const fresh=show('2026-12-23','2026-12-26');
for(const text of ['Quality<div','25%','10%','Tasks and rules','Rate the day','Reopened invoices','1 to answer','Tickets 60','Rating −']) assert.ok(fresh.includes(text),text);
assert.ok(!/>Timeliness<div|>Quality &amp; Accuracy<div/.test(fresh)); assert.ok(!fresh.includes('waiting?') && !fresh.includes('Left the truck waiting'));
const old=show('2026-12-15','2026-12-22');
assert.ok(old.includes('Timeliness<div') && old.includes('Quality &amp; Accuracy<div') && old.includes('Reviews count on the decision date'));
const before=show('2026-12-23','2026-12-26',{quality:undefined});
assert.ok(before.includes('Timeliness<div') && !before.includes('Tasks and rules'),'without the tables nothing changes');
assert.ok(show('2026-12-23','2026-12-26',{quality:undefined,qualityFailed:true}).includes('Nobody loses points for this'));
const manager=show('2026-12-23','2026-12-26',{fullTeam:false,quality:{people:{a:facts}}});
assert.ok(!manager.includes('Rate the day') && !manager.includes('Tasks and rules') && manager.includes('Quality<div'),'a manager sees the grade, not the owner tools');

const report=workReport(people[0],people[0],[],'2026-12-23','2026-12-26','2026-12-29',true,[],{quality:facts});
const card=renderToStaticMarkup(React.createElement(Quality,{p:report}));
for(const text of ['Order 1009-41','Orange boxes after shipping','70%','Still open','no update for 4 workdays','Invoice &lt;7&gt;','counts as 10','Left the truck waiting','−']) assert.ok(card.includes(text),text);
const names=new Map(people.map(p=>[p.id,p.name]));
const list=renderToStaticMarkup(React.createElement(TaskList,{tasks,members:people,names,onSaved(){}}));
for(const rule of Object.values(defaults)) assert.ok(list.includes(rule.name),rule.name);
assert.ok(list.includes('Choose a person') && list.includes('Ada Reed 100%') && list.includes('48 hours after shipping') && list.includes('12 hours, and by the loading hour'));
assert.ok(!list.includes('cannot see'));
const seen=tasks.map(t=>t.task==='orange'?{...t,rule:{...t.rule,on:true}}:t);
assert.ok(renderToStaticMarkup(React.createElement(TaskList,{tasks:seen,members:people,names,hidden:3,onSaved(){}})).includes('cannot see the orange boxes of 3 shipped orders'));
assert.equal(allowed({starts:'weekly',when:2}),'Every Tuesday');
assert.ok(renderToStaticMarkup(React.createElement(DayRating,{people:{a:facts},members:people,today:'2026-12-24',onSaved(){}})).includes('Left the truck waiting'));
assert.ok(renderToStaticMarkup(React.createElement(Reopened,{events:data().quality.events,names,onSaved(){}})).includes('Waiting for your answer'));

const day=(date)=>({date,score:{points:80},row:null,excused:null});
const lines=dailyLines({days:[day('2026-12-24'),day('2026-12-22')]},{...report,days:[{date:'2026-12-24',counts:{},ratings:{},checks:{},metrics:{productivity:{},efficiency:{parts:{}}}},
  {date:'2026-12-22',counts:{},ratings:{},checks:{timely_pass:3,timely_fail:1},metrics:{productivity:{},efficiency:{parts:{}}}}]},'2026-12-29').map(l=>l.line);
assert.equal(lines[0].Timeliness,null); assert.ok(lines[0]['Quality & accuracy']>0); assert.equal(lines[0]['Coverage %'],60);
assert.equal(lines[1].Timeliness,75); assert.equal(lines[1]['Quality & accuracy'],null); assert.equal(lines[1]['Coverage %'],45);
assert.ok(individualCsv('Ada',lines.map(line=>({line}))).startsWith('\uFEFF"Team member"'));
console.log('PASS new Quality column, owner panels, manager view, earlier periods and daily report');
