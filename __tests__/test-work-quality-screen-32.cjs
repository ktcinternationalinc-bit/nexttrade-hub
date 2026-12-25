// The new Quality columns, the owner's panels and the unchanged earlier periods. Invented people only.
const assert=require('node:assert/strict');
require('sucrase/register');
const React=global.React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const Panel=require('../src/components/WorkGrades').default;
const Quality=require('../src/components/QualityGrade').default;
const {TaskList,DayRating,Reopened,allowed}=require('../src/components/WorkTasks');
const {startingHistory,taskList,defaults}=require('../src/lib/work-tasks');
const {workReport}=require('../src/lib/work-grades');
const {dailyLines,individualCsv}=require('../src/lib/individual-attendance');

const people=[['a','Ada Reed'],['b','Ben Cole']].map(([id,name])=>({id,name,start:'2026-12-01',score:{points:80},days:[]}));
const facts={tickets:[['2026-12-24',60,[{ticket:'T-1',score:35,updated:false,silent:4,late:0,due:'2026-12-30'}]]],good:[['2026-12-24',9]],
  bad:[{date:'2026-12-24',kind:'invoice_reopened',label:'Invoice <7>'}],ratings:[{date:'2026-12-24',points:-20,note:'Left the truck waiting',version:1}],
  items:[{task:'orange',line:'orange|o41',name:'Orange boxes after shipping',label:'Order 1009-41',due:Date.parse('2026-12-24T15:00:00Z'),done:null,days:[['2026-12-24',82,0.7]]}]};
const tasks=taskList([],startingHistory([{version:1,effective:'2026-12-15',owners:{order_status:'a',bank_match:'b'}}],{ship_day:'a'}));
const data=x=>({scope:['a','b'],rows:[],incomplete:[],benchmarks:[],history:[],hub:true,warehouse:true,historyReady:true,fullTeam:true,
  quality:{people:{a:facts,b:{tickets:[],items:[],good:[],bad:[],ratings:[]}},tasks,events:[{event:'7',day:'2026-12-24',label:'Invoice 7',maker:'a',answer:'undecided',version:0}]},...x});
const show=(from,to,x)=>renderToStaticMarkup(React.createElement(Panel,{data:data(x),report:people,members:people,from,to,today:'2026-12-29'}));

const fresh=show('2026-12-23','2026-12-26');
assert.deepEqual([...fresh.matchAll(/<th[^>]*>(Attendance and activity|Productivity|Quality)<div[^>]*>(\d+%)<\/div>/g)].map(m=>m[1]+' '+m[2]),['Attendance and activity 35%','Productivity 30%','Quality 35%']);
for(const text of ['Quality<div','Quality · 35%','Tasks and rules','Rate the day','Reopened invoices','1 to answer','Tickets 60','Manager’s score −']) assert.ok(fresh.includes(text),text);
assert.ok(!/>Timeliness<div|>Quality &amp; Accuracy<div/.test(fresh)); assert.ok(!fresh.includes('waiting?') && !fresh.includes('Left the truck waiting'));
const old=show('2026-12-07','2026-12-12');
for(const html of [fresh,old]) assert.ok(!/efficiency/i.test(html),'Efficiency is on no screen');
assert.ok(old.includes('Timeliness<div') && old.includes('Quality &amp; Accuracy<div') && old.includes('Reviews count on the decision date'));
const before=show('2026-12-23','2026-12-26',{quality:undefined});
assert.ok(before.includes('Timeliness<div') && !before.includes('Tasks and rules'),'without the tables nothing changes');
assert.ok(show('2026-12-23','2026-12-26',{quality:undefined,qualityFailed:true}).includes('Nobody loses points for this'));
const manager=show('2026-12-23','2026-12-26',{fullTeam:false,quality:{people:{a:facts}}});
assert.ok(!manager.includes('Rate the day') && !manager.includes('Tasks and rules') && manager.includes('Quality<div'),'a manager sees the grade, not the owner tools');

const report=workReport(people[0],people[0],[],'2026-12-23','2026-12-26','2026-12-29',true,[],{quality:facts});
const card=renderToStaticMarkup(React.createElement(Quality,{p:report}));
for(const text of ['Order 1009-41','Orange boxes after shipping','70%','Still open','no update for 4 workdays','Invoice &lt;7&gt;','counts as 10','Left the truck waiting','1 of 10','Manager’s score','The whole grade moves from ']) assert.ok(card.includes(text),text);
const names=new Map(people.map(p=>[p.id,p.name]));
const list=renderToStaticMarkup(React.createElement(TaskList,{tasks,members:people,names,onSaved(){}}));
for(const rule of Object.values(defaults)) assert.ok(list.includes(rule.name),rule.name);
assert.ok(list.includes('Choose a person') && list.includes('Ada Reed 100%') && list.includes('48 hours after shipping') && list.includes('12 hours, and by the loading hour'));
assert.ok(!list.includes('cannot see the orange boxes'));
for(const rule of ['All quality rules','Closure deadlines','Before the loading day','Egypt accounting','Egypt tasks','Direct','15 minutes','+ Add a task'])
  assert.ok(list.toLowerCase().includes(rule.toLowerCase()),rule);
const seen=tasks.map(t=>t.task==='orange'?{...t,rule:{...t.rule,on:true}}:t);
assert.ok(renderToStaticMarkup(React.createElement(TaskList,{tasks:seen,members:people,names,hidden:3,onSaved(){}})).includes('cannot see the orange boxes of 3 shipped orders'));
assert.equal(allowed({starts:'weekly',when:2}),'Every Tuesday');
const rateDay=renderToStaticMarkup(React.createElement(DayRating,{people:{a:facts},members:people,today:'2026-12-24',onSaved(){}})), pressed=rateDay.match(/<button[^>]*aria-pressed="true"[^>]*>/g);
assert.ok(rateDay.includes('Left the truck waiting') && rateDay.includes('Takes up to 100 points off the whole grade of this day, up to 16.7 for a six-day week and up to 3.8 for a 26-workday month.')); assert.equal(rateDay.match(/aria-label="\d+ of 10"/g).length,22,'0 to 10 for two people');
for(const [points,said] of [[-25,'Takes up to 100 points off the whole grade of this day, up to 20.8 for a six-day week and up to 4.8 for a 26-workday month.'],[10,'Adds up to 50 points to the whole grade of this day, up to 8.3 for a six-day week and up to 1.9 for a 26-workday month.']])
  assert.ok(renderToStaticMarkup(React.createElement(DayRating,{people:{a:{...facts,ratings:[{...facts.ratings[0],points}]}},members:people,today:'2026-12-24',onSaved(){}})).includes(said),said);
assert.equal(pressed.length,1); assert.ok(pressed[0].includes('"1 of 10"')); assert.ok(rateDay.includes('No score yet. That counts as 5.'),'nobody has a score until the owner gives one');
assert.ok(report.scores.quality===report.sample.quality.score && report.beforeRating>report.overall); assert.ok(card.includes(Math.round(report.sample.quality.score*10)/10+' out of 100'),'Quality is the work itself');
assert.ok(renderToStaticMarkup(React.createElement(Reopened,{events:data().quality.events,names,onSaved(){}})).includes('Waiting for your answer'));

const day=(date)=>({date,score:{points:80},row:null,excused:null});
const lines=dailyLines({days:[day('2026-12-24'),day('2026-12-12')]},{...report,days:[{date:'2026-12-24',counts:{},ratings:{},checks:{},metrics:{productivity:{}}},
  {date:'2026-12-12',counts:{},ratings:{},checks:{timely_pass:3,timely_fail:1},metrics:{productivity:{}}}]},'2026-12-29').map(l=>l.line);
// a 1 of 10 takes 100 points off its own day, in the daily list too
assert.equal(lines[0]['Personal grade'],0); assert.ok(lines[1]['Personal grade']>50);
assert.equal(lines[0].Timeliness,null); assert.ok(lines[0]['Quality & accuracy']>0); assert.equal(lines[0]['Coverage %'],70);
assert.equal(lines[1].Timeliness,75); assert.equal(lines[1]['Quality & accuracy'],null); assert.equal(lines[1]['Coverage %'],45);
assert.ok(individualCsv('Ada',lines.map(line=>({line}))).startsWith('\uFEFF"Team member"'));
// the owner can take a line off a grade; an employee or a manager only reads
const mine=renderToStaticMarkup(React.createElement(Quality,{p:report,excuse:async()=>{}}));
assert.ok(mine.includes('Does not count') && !card.includes('Does not count'));
const {default:Card}=require('../src/components/ReportCard'), {periodRows,repliesOf}=require('../src/components/ReportCards'), {buildCard}=require('../src/lib/work-cards');
const period={kind:'month',name:'December 2026 (from 14 December)',from:'2026-12-14',to:'2026-12-31'}, all=periodRows({...data(),team:['a']},people,period,'2026-12-29',[],undefined);
assert.deepEqual(all.map(x=>x.p.id),['a'],'only the team'); const sheet=buildCard(all[0].p,all[0].person,{period,tasks});
const page=x=>renderToStaticMarkup(React.createElement(Card,{card:sheet,note:'Thank you.\nKeep going <b>',...x}));
for(const [rated,said] of [[-2.4,'This moved your grade by −2.4.'],[1,'This moved your grade by +1.0.'],[0,'This did not change your grade.']]) assert.ok(page({card:{...sheet,ratings:[{date:'2026-12-24',points:-20}],rated}}).includes('December 24, 1 of 10. 5 is normal. '+said),said);
for(const text of ['Ada Reed','December 14, 2026 to December 31, 2026','Points you earned','What lowered your grade','Order 1009-41','What to do next','Keep going &lt;b&gt;','Print or save as PDF']) assert.ok(page().includes(text),text);
assert.ok(!page().includes('I disagree') && !/Ben Cole|Left the truck waiting/.test(page()));
const {cardLines}=require('../src/lib/work-cards'), {line,sentence}=cardLines(sheet).find(l=>l.line), said=[{id:1,kind:'disagree',line:sentence,words:'No, it was ready'},{id:2,kind:'answer',answers:1,accepted:true,words:'Right'}];
assert.ok(page({disagree:{said:[],send(){}}}).includes('I disagree')); assert.ok(page({disagree:{said}}).includes('Accepted. It does not count any more.')); assert.ok(line==='ticket|T-1' && cardLines(sheet).some(l=>l.line==='orange|o41'));
const plain={...sheet,lowered:[{area:'Attendance',note:'',cost:3,examples:[{text:'Thu, Dec 24: 6.0 hours',cost:3}]}]}, about=renderToStaticMarkup(React.createElement(Card,{card:plain,disagree:{said:[{...said[0],line:'Attendance: Thu, Dec 24: 6.0 hours'},said[1]]}}));
assert.ok(about.includes('Accepted. “Right”') && !about.includes('does not count any more'),'attendance: the answer promises nothing that did not happen'); assert.ok(page({version:2}).includes('corrected, version 2'));
// A corrected card does not hide a question about the earlier one: it stays open until the owner answers it.
const sentCard=(version,replies)=>({version,newest:version===2,replies}), first=sentCard(1,said.slice(0,1)), second=sentCard(2,[{id:9,kind:'read',at:'2027-01-05T15:00:00Z'}]);
const both=repliesOf([second,first]); assert.deepEqual([both.open,both.asked.length,both.asked[0].on.version,both.read],[1,1,1,'2027-01-05T15:00:00Z']); assert.equal(repliesOf([second,sentCard(1,said)]).open,0); assert.deepEqual([repliesOf([]).open,repliesOf([]).read],[0,undefined]);
console.log('PASS new Quality column, owner panels, manager view, earlier periods and daily report');
