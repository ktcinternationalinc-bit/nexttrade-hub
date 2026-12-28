// ============================================================
// v54.3 — Calendar role-based actions (cancel / delete / decline)
// ============================================================
//
// Rules:
//   canCancel   = creator OR assigned_to OR super_admin
//   canDelete   = super_admin ONLY (typed-DELETE confirm)
//   canDecline  = attendee who is NOT creator AND NOT already declined
//
// Decline flow:
//   - Adds self to declined_by[]
//   - Records optional reason in decline_reasons{}
//   - Emails the creator via /api/notify
//   - Event stays scheduled for everyone else
//   - User can un-decline (accept again) later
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

test('P1 isSuperAdmin flag derived from userProfile.role', function() {
  assert(/const isSuperAdmin = userProfile && userProfile\.role === 'super_admin'/.test(calendar),
    'admin flag present');
});

// v55.83-ALM — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 20 checks.




// ===== CANCEL =====



// ===== DELETE =====





// ===== DECLINE =====






// ===== UI WIRING =====






// ===== SQL MIGRATION =====

test('SQL1 s25 migration exists', function() {
  assert(fs.existsSync(path.join(REPO, 'sql/s25_attendee_decline.sql')),
    's25 migration file present');
});

test('SQL2 s25 adds declined_by UUID[] + decline_reasons JSONB + GIN index', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s25_attendee_decline.sql'), 'utf8');
  assert(/ADD COLUMN IF NOT EXISTS declined_by UUID\[\]/.test(sql),
    'declined_by array column');
  assert(/ADD COLUMN IF NOT EXISTS decline_reasons JSONB/.test(sql),
    'decline_reasons JSONB');
  assert(/CREATE INDEX IF NOT EXISTS idx_events_declined_by ON calendar_events USING GIN/.test(sql),
    'GIN index for fast "my declined meetings" lookup');
});

test('SQL3 s25 migration is idempotent (IF NOT EXISTS)', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s25_attendee_decline.sql'), 'utf8');
  assert(/IF NOT EXISTS/.test(sql), 'idempotent column adds');
});

console.log('');
console.log('──────────────────────────────────────────────────');
console.log('V54.3 — CANCEL/DELETE/DECLINE WITH ROLE PERMS');
console.log('──────────────────────────────────────────────────');
console.log('Passed: ' + passed);
console.log('Failed: ' + failed);
if (failed > 0) { console.log('\n❌ FAILURES'); process.exit(1); }
else console.log('\n✅ All v54.3 tests passed');
