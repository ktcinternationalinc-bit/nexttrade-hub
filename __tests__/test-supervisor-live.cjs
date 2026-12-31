// The older day lines and their file. The screen that showed them was replaced by the attendance table (v55.83-AND, test-attendance-table.cjs).
const assert = require('node:assert/strict');
require('sucrase/register');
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
console.log('PASS the older day lines');
