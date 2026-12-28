// ============================================================
// v54.1 — Priority Board contrast + Calendar cancel + multi-attendee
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

var board    = fs.readFileSync(path.join(REPO, 'src/components/PriorityBoard.jsx'), 'utf8');
var calendar = fs.readFileSync(path.join(REPO, 'src/components/CalendarTab.jsx'), 'utf8');

// ===== PRIORITY BOARD — TICKET NUMBER + CONTRAST =====

test('PB1 Ticket card shows ticket_number', function() {
  assert(/\{t\.ticket_number && \(/.test(board),
    'conditional render of ticket_number');
  assert(/\{t\.ticket_number\}/.test(board),
    'actually outputs t.ticket_number');
});

test('PB2 Starred cards use stronger amber for visibility', function() {
  // Was from-amber-50 to-white (nearly invisible). Now from-amber-200 to-amber-100.
  assert(/from-amber-200 to-amber-100/.test(board),
    'stronger amber gradient');
  assert(/border-amber-500 border-2/.test(board),
    'bold border');
  assert(/shadow-amber-300/.test(board),
    'stronger shadow');
});

test('PB3 Starred cards use darker text for readability', function() {
  // v55.26 — Title used to use class `text-slate-900`, but globals.css forces
  // `.text-slate-900` to var(--text-primary) (near-white) for the dark theme.
  // On the amber starred-card background that made the title invisible.
  // The fix is an inline style on the starred branch that beats the global
  // !important rule. The ticket number above the title uses text-amber-900,
  // which globals.css does NOT override, so that one keeps the class form.
  assert(/style=\{isStarred \? \{ color: '#0f172a' \}/.test(board),
    'title uses inline near-black on starred (beats globals.css text-slate-900 override)');
  assert(/isStarred \? 'text-amber-900' : 'text-slate-500'/.test(board),
    'ticket number uses amber-900 (not globally overridden)');
});

test('PB4 Due date + "+N others" also have contrast-adjusted colors on starred', function() {
  // v55.26 — Due date stays amber-900 (not overridden). The "+N others"
  // count was using text-amber-800, which globals.css forces to a light
  // yellow (#fde68a) — invisible on the amber card. Switched to inline
  // style with dark amber (#78350f) on the starred branch.
  assert(/isStarred \? 'text-amber-900 font-semibold' : 'text-slate-500'/.test(board),
    'due date readable on amber');
  assert(/style=\{isStarred \? \{ color: '#78350f'/.test(board),
    'other-assignees count uses inline dark-amber on starred (beats globals.css text-amber-800 override)');
});

// ===== CALENDAR — CANCEL MEETING =====

// v55.83-ALM — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 12 checks.








// ===== CALENDAR — MULTI-ATTENDEE =====





test('MA5 visibleEvents (My calendar) includes events where user is in attendees', function() {
  // v55.36 — `myId` reference renamed to `focusUserId` to support admin
  // focus-mode (super admin can view a specific team member's calendar).
  // The attendees-membership and OR-with-attendees logic still applies.
  var m = calendar.match(/const visibleEvents = useMemo[\s\S]*?\n  \},\s*\[[^\]]+\]\);/);
  assert(m, 'visibleEvents memo');
  assert(/var inAttendees = Array\.isArray\(e\.attendees\) && e\.attendees\.indexOf\((?:myId|focusUserId)\) !== -1/.test(m[0]),
    'checks attendees membership (against myId or focusUserId)');
  assert(/(?:e\.assigned_to === (?:myId|focusUserId)).*\|\|.*(?:e\.created_by === (?:myId|focusUserId)).*\|\|.*inAttendees/.test(m[0]),
    'OR condition includes attendees');
});

// ===== SQL MIGRATION =====

test('SQL1 Migration file exists', function() {
  assert(fs.existsSync(path.join(REPO, 'sql/s24_calendar_cancel_and_attendees.sql')),
    's24 migration present');
});

test('SQL2 Migration adds status column with CHECK constraint', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s24_calendar_cancel_and_attendees.sql'), 'utf8');
  assert(/ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'scheduled'/.test(sql),
    'status column');
  assert(/CHECK \(status IN \('scheduled', 'cancelled', 'completed'\)\)/.test(sql),
    'status enum');
});

test('SQL3 Migration adds cancellation audit fields', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s24_calendar_cancel_and_attendees.sql'), 'utf8');
  assert(/ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ/.test(sql), 'cancelled_at');
  assert(/ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users\(id\)/.test(sql), 'cancelled_by FK');
  assert(/ADD COLUMN IF NOT EXISTS cancellation_reason TEXT/.test(sql), 'reason field');
});

test('SQL4 Migration adds attendees array column with GIN index', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s24_calendar_cancel_and_attendees.sql'), 'utf8');
  assert(/ADD COLUMN IF NOT EXISTS attendees UUID\[\] DEFAULT '\{\}'/.test(sql), 'attendees array col');
  assert(/CREATE INDEX IF NOT EXISTS idx_events_attendees ON calendar_events USING GIN \(attendees\)/.test(sql),
    'GIN index for fast attendees @> lookup');
});

test('SQL5 Migration backfills legacy rows (attendees = [assigned_to])', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s24_calendar_cancel_and_attendees.sql'), 'utf8');
  assert(/SET attendees = ARRAY\[assigned_to\][\s\S]{0,100}assigned_to IS NOT NULL/.test(sql),
    'backfill so existing events have at least one attendee');
});

test('SQL6 Migration is idempotent (safe to re-run)', function() {
  var sql = fs.readFileSync(path.join(REPO, 'sql/s24_calendar_cancel_and_attendees.sql'), 'utf8');
  assert(/IF NOT EXISTS/.test(sql), 'IF NOT EXISTS usage');
  assert(/EXCEPTION WHEN duplicate_table/.test(sql), 'duplicate_table guard on backup');
});

console.log('');
console.log('──────────────────────────────────────────────────');
console.log('V54.1 — CONTRAST + CANCEL MEETING + MULTI-ATTENDEE');
console.log('──────────────────────────────────────────────────');
console.log('Passed: ' + passed);
console.log('Failed: ' + failed);
if (failed > 0) { console.log('\n❌ FAILURES'); process.exit(1); }
else console.log('\n✅ All v54.1 tests passed');
