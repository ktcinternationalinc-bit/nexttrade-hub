// ============================================================
// v54.3 — Meeting permissions + decline + hard delete
// ============================================================

var fs = require('fs');
var path = require('path');
var assert = require('assert');
var REPO = path.resolve(__dirname, '..');

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('✓ ' + name); passed++; }
  catch (e) { console.log('✗ ' + name + ' — ' + e.message); failed++; }
}

var calendar = fs.readFileSync(path.join(REPO, 'src/components/CalendarTab.jsx'), 'utf8');

// ===== PERMISSION HELPERS =====

test('P1 isSuperAdmin helper checks userProfile.role', function() {
  assert(/const isSuperAdmin = userProfile && userProfile\.role === 'super_admin'/.test(calendar),
    'super admin detection');
});

// v55.83-ALQ — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 22 checks.






// ===== HARD DELETE =====





// ===== DECLINE =====








// ===== MODAL UI =====






// ===== SQL MIGRATION =====

test('SQL1 s25 migration file exists', function() {
  assert(fs.existsSync(path.join(REPO, 'sql/s25_attendee_decline.sql')),
    's25 file present');
});

test('SQL2 Adds declined_by UUID[] column', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s25_attendee_decline.sql'), 'utf8');
  assert(/ADD COLUMN IF NOT EXISTS declined_by UUID\[\] DEFAULT '\{\}'/.test(sql),
    'declined_by array column');
});

test('SQL3 Adds decline_reasons JSONB column', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s25_attendee_decline.sql'), 'utf8');
  assert(/ADD COLUMN IF NOT EXISTS decline_reasons JSONB DEFAULT '\{\}'::jsonb/.test(sql),
    'decline_reasons jsonb');
});

test('SQL4 GIN index on declined_by for fast lookups', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s25_attendee_decline.sql'), 'utf8');
  assert(/CREATE INDEX IF NOT EXISTS idx_events_declined_by ON calendar_events USING GIN \(declined_by\)/.test(sql),
    'GIN index');
});

test('SQL5 Idempotent with duplicate_table guard on backup', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s25_attendee_decline.sql'), 'utf8');
  assert(/EXCEPTION WHEN duplicate_table/.test(sql), 'safe re-run');
  assert(/IF NOT EXISTS/.test(sql), 'IF NOT EXISTS on columns + index');
});

console.log('');
console.log('──────────────────────────────────────────────────');
console.log('V54.3 — PERMISSIONS + DECLINE + HARD DELETE');
console.log('──────────────────────────────────────────────────');
console.log('Passed: ' + passed);
console.log('Failed: ' + failed);
if (failed > 0) { console.log('\n❌ FAILURES'); process.exit(1); }
else console.log('\n✅ All v54.3 tests passed');
