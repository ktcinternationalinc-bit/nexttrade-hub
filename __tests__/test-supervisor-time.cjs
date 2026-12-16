const assert = require('node:assert/strict');
require('sucrase/register');
const {periodRange, memberTime, periods} = require('../src/lib/supervisor-time');
const today = '2026-12-15';
const person = { since: '2026-11-01', days: [
  {date: '2026-12-14', logged: 7200, active: 6000, idle: 1200, timeouts: 1},
  {date: '2026-12-13', logged: 3600, active: 3600, idle: 0, timeouts: 0},
  {date: '2026-12-12', logged: 1800, active: null, idle: null, timeouts: 1},
  {date: today, logged: 1000, active: 950, idle: 50, timeouts: 0}
] };
assert.deepEqual(periodRange('yesterday',today), ['2026-12-14','2026-12-14']);
const week = memberTime(person,'7',today);
assert.deepEqual([week.expected,week.attended,week.sundays,week.logins], [6,2,1,3]);
assert.deepEqual([week.logged,week.active,week.idle,week.timeouts],[12600,9600,1200,2]);
assert.deepEqual([week.average,week.idleAverage,week.longest.date],[4200,600,'2026-12-14']);
assert.deepEqual(periods.map(([p])=>memberTime(person,p,today).expected), [1,1,2,6,12,25,38]);
assert.equal(memberTime({...person,since:'2026-12-14'},'30',today).expected,1);
assert.equal(memberTime(person,'yesterday','2026-12-13').idle,null);
assert.equal(memberTime(person,'7','2026-03-10').expected,0);
assert.equal(memberTime({...person,since:'2025-01-01'},'7','2026-03-10').expected,6);
assert.equal(memberTime(person,'all',today).logged,13600);
console.log('PASS supervisor periods, Sundays, attendance, zero vs missing, duration averages, timeouts, longest day, join date and DST');
