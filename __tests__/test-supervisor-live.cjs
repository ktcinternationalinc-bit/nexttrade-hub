const assert = require('node:assert/strict');
const React = require('react');
global.React=React;
const { renderToStaticMarkup } = require('react-dom/server');
const { transform } = require('sucrase');
require('sucrase/register');
const { todayET } = require('../src/lib/et-time');
const { shift,periodRange } = require('../src/lib/supervisor-time');
const today = todayET();
const members = [2525,0,null,undefined].map((idle,i)=>({
  id:String(i),name:'Member '+i,since:shift(today,-11),
  days:idle===undefined ? [] : [
    {date:today,logged:3900,active:idle===null?null:3900-idle,idle,timeouts:0},
    {date:shift(today,-1),logged:1800,active:1200,idle:600,timeouts:0}
  ]
}));
const code = require('node:fs').readFileSync('src/components/SupervisorTime.jsx','utf8');
const mod = {};
new Function('require','exports',transform(code,{transforms:['jsx','imports'],jsxRuntime:'automatic'}).code)(
  name=>name==='../lib/supabase'?{}:name.startsWith('./')?require('../src/components/'+name.slice(2)):name.startsWith('../lib')?require('../src/'+name.slice(3)):require(name),mod);
function render(period) {
  const original=React.useState;
  let i=0;
  const [from,to]=periodRange(period||'today',today);
  React.useState=v=>original([period,'0',0,{params:'report=1&from='+(from||'2000-01-01')+'&to='+to,members,at:new Date()}][i++] ?? v);
  try {
    return renderToStaticMarkup(React.createElement(mod.default,{snapshot:[{id:'0',status:'idle'}]}));
  } finally { React.useState=original; }
}
const {dailyLines,individualCsv}=require('../src/lib/individual-attendance');
const {memberTime}=require('../src/lib/supervisor-time');
const {workReport}=require('../src/lib/work-grades');
const from='2026-12-15',to='2026-12-17',now='2026-12-18';
const raw={name:'Example',id:'demo',since:from,calendar:{vacation:{[to]:true}},days:[
  {date:from,logged:28800,active:25200,idle:3600,timeouts:0,times:{first:Date.parse(from+'T14:30Z'),final:Date.parse(from+'T22:30Z')}}]};
const member=memberTime(raw,{from,to},now,new Set([from,'2026-12-16']));
const work=workReport(raw,member,[{person:'demo',n:2,source:'hub',kind:'tax_category',date:from}],from,to,now,true,[]);
const lines=dailyLines(member,work,now);
assert.equal(lines.length,3);
assert.equal(lines[0].line.Status,'Vacation');
assert.equal(lines[1].line.Status,'No-show');
assert.equal(lines[1].line['Attendance and activity /100'],0);
const line=lines[2].line;
assert.equal(line['First login ET'],'9:30:00 AM');
assert.equal(line['Final logout ET'],'5:30:00 PM');
assert.equal(line['Late by'],'00:30:00');
assert.equal(line['Idle deduction'],0,'idle time counts once');
assert.equal(line['Attendance and activity /100'],91.5);
assert.deepEqual([lines[1].line.Productivity,lines[1].line['Quality & accuracy'],lines[1].line['Personal grade']],[0,null,0],'no login: nothing earned');
assert.equal(line['Tax points'],10);
assert.equal(line.Productivity,50);
assert.ok(!Object.keys(line).some(k=>/Efficiency|comparison/.test(k)),'Efficiency left the export');
assert.equal(individualCsv('=x',lines).split('\r\n').length,4);
assert.ok(individualCsv('=x',lines).includes("'=x"));
const table=renderToStaticMarkup(React.createElement(mod.IndividualReport,{members:[member],workRows:[work],selected:'demo',today:now,from,to}));
for(const term of ['Download CSV','9:30:00 AM','5:30:00 PM','00:30:00','No-show','Vacation','91.5','Tax Portal','Work grade '+work.overall,'no login on 1 of 2 workdays']) assert.ok(table.includes(term),term);
const page=render();
assert.match(page,/First login/);
assert.match(page,/Final logout/);
members[0].days[0].times={first:Date.parse('2026-12-16T13:20:00Z'),final:Date.parse('2026-12-16T22:35:00Z'),automatic:true};
members[1].days[0].times={open:true};
const clocks=render();
for(const term of ['8:20 AM ET','5:35 PM ET','Still signed in','Automatic timeout','Not recorded']) assert.ok(clocks.includes(term),term);
assert.ok(clocks.includes('Early login · +0.67 pt'));
assert.ok(clocks.includes('Stayed late · +0.58 pt'));
members[0].days[0].times={first:Date.parse('2026-12-16T14:30:00Z'),final:Date.parse('2026-12-16T21:45:00Z')};
const losses=render();
assert.ok(losses.includes('Late login · −1.5 pt'));
assert.ok(losses.includes('Left early · −1.25 pt'));
assert.match(render('7'),/First login/);
assert.ok(page.includes('/100 so far'));
assert.ok(!page.includes('/100 · F'));
for (const s of ['Idle now','Total idle','42 min 05s','0 min 00s','Not tracked','No login','Daily breakdown','Refreshes every 30 seconds']) assert.ok(page.includes(s),s);
assert.ok(!page.includes('10 min 00s'));
const previous=render('7');
assert.ok(previous.includes('10 min 00s') && previous.includes('Completed days only'));
assert.ok(render('all').includes('52 min 05s'));
