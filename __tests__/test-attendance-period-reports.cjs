const assert = require('node:assert/strict');
const React = global.React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');
require('sucrase/register');
const {memberTime, periodRange, trackedDates} = require('../src/lib/supervisor-time');
const {loadLastInput} = require('../src/lib/attendance-input');
const {addSessionTimes} = require('../src/lib/attendance-times');
const {dailyLines, individualCsv, attendanceCsv} = require('../src/lib/individual-attendance');
const {comparison, comparisonLines, teamDays} = require('../src/lib/attendance-comparison');
const Component = require('../src/components/AttendanceComparison').default;
const day='2026-12-17', today='2026-12-18', from='2026-12-16';
const period={from,to:day};
const session = (login,end,reason) => ({login_at:day+'T'+login+'Z',logout_at:day+'T'+end+'Z',logout_reason:reason,user_id:'A'});
const people = [
  {id:'A',name:'=Anonymous',since:from,days:[
    {date:day,logged:28800,active:26400,idle:2400,timeouts:1},
    {date:from,logged:1800,active:null,idle:null,timeouts:null}]},
  {id:'B',name:'Another',since:from,days:[
    {date:day,logged:3600,active:0,idle:3600,timeouts:0,times:{open:true}}]},
  {id:'C',name:'Third',since:from,days:[]}
];
async function run() {
  assert.deepEqual(periodRange('week','2027-01-01'),['2026-12-28','2027-01-01']);
  assert.deepEqual(periodRange('last-week','2027-03-15'),['2027-03-08','2027-03-14']);
  assert.deepEqual(periodRange('month','2027-04-01'),['2027-04-01','2027-04-01']);
  assert.deepEqual(periodRange('last-month','2028-03-30'),['2028-02-01','2028-02-29']);
  assert.deepEqual(periodRange('last-month','2027-01-01'),['2026-12-01','2026-12-31']);
  const input={user_id:'A',date:day,last_input_at:day+'T21:15:00Z'};
  const database = fail => ({
    rpc(name,args) {
      assert.equal(name,'attendance_last_input');
      assert.deepEqual(args,{p_from:from,p_to:day,p_reporter:'manager'});
      return {order(){return this},range(offset) {
        if (!offset) return {data:Array(1000).fill(input)};
        assert.equal(offset,1000);
        return fail ? {error:true} : {data:[{...input,user_id:'outside'},
          {...input,user_id:'B',last_input_at:today+'T16:00Z'},{...input,date:from,last_input_at:from+'T15:00Z'}]};
      }};
    }
  });
  const originalReport=JSON.stringify(people);
  assert.equal(await loadLastInput(database(true),people,'manager',from,day),false);
  assert.equal(people[0].days[0].lastInput,undefined);
  assert.equal(JSON.stringify(people),originalReport,'Missing last activity leaves the complete attendance report usable');
  assert.equal(await loadLastInput(database(false),people,'manager',from,day),true);
  assert.equal(people[0].days[1].lastInput,undefined);
  assert.equal(people[1].days[0].lastInput,undefined);
  addSessionTimes(people,[session('15:00','22:00','auto_timeout'),session('14:00','21:10','manual')],from,day,false,new Date(today+'T21:00Z'));
  const members=people.map(p=>memberTime(p,period,today,trackedDates(people)));
  const lines=dailyLines(members[0],null,today);
  assert.deepEqual(['First login ET','Last activity ET','Final logout ET','Logout type'].map(k=>lines[0].line[k]),
    ['9:00:00 AM','4:15:00 PM','5:00:00 PM','Automatic timeout']);
  assert.equal(lines[1].line['Last activity ET'],null);
  assert.match(individualCsv(people[0].name,lines),/4:15:00 PM/);
  const days=teamDays(members,[],today);
  assert.equal(days.length,6);
  assert.equal(days.filter(r=>r.line['Last activity ET']).length,1);
  assert.equal(days.find(r=>r.id==='B'&&r.day.date===day).line['Final logout ET'],'Still signed in');
  const {rows,total}=comparison(members,[]);
  assert.equal(total.logged,34200);
  assert.equal(total.active,26400);
  assert.equal(total.idle,6000);
  assert.equal(total.activePct,81.48);
  assert.equal(total.combined,null);
  assert.equal(rows[1].active,0);
  assert.equal(rows[2].active,null);
  assert.equal(total.activity,Math.round((rows[0].activity+rows[1].activity)*50)/100);
  assert.equal(comparisonLines([total],from,day)[0]['Logged hours'],9.5);
  const csv=attendanceCsv(days.map(d=>d.line));
  assert.equal(csv.split('\r\n').length,7);
  assert.ok(csv.includes("'=Anonymous"));
  const original=React.useState;
  for (const daily of [false,true]) {
    React.useState=v=>original(v===false?daily:v);
    try {
      const html=renderToStaticMarkup(React.createElement(Component,{members,workRows:[],today,from,to:day}));
      for (const value of daily?['9:00:00 AM','4:15:00 PM','5:00:00 PM','Automatic timeout']:['9h 30m','81.48%','Summary CSV','Daily CSV']) assert.ok(html.includes(value),value);
    } finally { React.useState=original; }
  }
  console.log('PASS calendar boundaries, input paging, partial read, timeout, screen, hours, grades and CSV');
}
run().catch(e=>{console.error(e);process.exitCode=1});
