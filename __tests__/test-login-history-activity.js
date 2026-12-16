const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('@babel/parser');

const source = readFileSync(join(__dirname, '..', 'src', 'components', 'LoginHistoryV2.jsx'), 'utf8');
const { program } = parse(source, { sourceType: 'module', plugins: ['jsx'] });
const helpers = ['mergeOverlappingSessions', 'computeUserStats', 'addActivityStats'].map(name => {
  const entry = program.body.find(node => node.declaration?.id?.name === name);
  assert.ok(entry, `Expected exported helper ${name}`);
  return source.slice(entry.declaration.start, entry.declaration.end);
});
const { computeUserStats, addActivityStats } = new Function(`
  const MERGE_GAP_MINUTES = 15;
  ${helpers.join('\n')}
  return { computeUserStats, addActivityStats };
`)();

const first = '2026-12-12';
const second = '2026-12-13';
const third = '2026-12-14';
const sessions = [first, second].map(date => ({
  date,
  login_at: `${date}T15:00:00Z`,
  logout_at: `${date}T16:00:00Z`,
}));
const recorded = [
  { date: second, logged_in_seconds: 1800, active_seconds: 1200, idle_seconds: 600, last_activity_at: `${second}T15:20:00Z` },
  { date: third, logged_in_seconds: 600, active_seconds: 600, idle_seconds: 0, last_activity_at: `${third}T15:00:00Z` },
];

const period = addActivityStats(computeUserStats(sessions, first, third), recorded, first, third);
assert.deepEqual(period.dates, [first, second, third], 'Legacy and Warehouse-only login dates count without duplicate days');
assert.equal(period.workdaysActive, 3);
assert.equal(period.trackedDays, 2);
assert.equal(period.totalLoggedIn, 6000, 'Tracked durations replace a same-day legacy estimate');
assert.equal(period.totalActive, 1800);
assert.equal(period.totalIdle, 600);
assert.equal(period.avgLoggedIn, 1200, 'Daily averages divide by tracked login days');
assert.equal(period.avgActive, 900);
assert.equal(period.avgIdle, 300);
assert.equal(period.daily[second].lastActivity, recorded[0].last_activity_at);

const historic = addActivityStats(computeUserStats(sessions, first, first), recorded, first, first);
assert.equal(historic.totalLoggedIn, 3600, 'A historical date retains its login estimate');
assert.equal(historic.totalActive, null, 'Historical activity is unavailable');
assert.equal(historic.totalIdle, null, 'Historical idle time is unavailable');
assert.equal(historic.avgLoggedIn, null, 'A tracked average is unavailable for historical dates');

const today = addActivityStats(computeUserStats(sessions, third, third), recorded, third, third);
assert.deepEqual(today.dates, [third], 'Today filters out other measured or historical days');
assert.equal(today.totalIdle, 0, 'Measured zero idle time is available');
assert.equal(today.daily[third].active, 600);

console.log('Login History reports historical and tracked dates, activity totals, and per-day averages.');
