// ============================================================
// v55.32 — Calendar + Voicemail audit re-apply
// ============================================================
// SCOPE: Re-applies 11 audit fixes (3 voicemail security, 8 calendar
// correctness/UX) plus 1 lower-priority calendar fix (Bug 14: multi-
// attendee notes). The fixes were authored in a prior session and
// passed tests there, but the code was lost when the working zip was
// rebuilt for WhatsApp work. This test file is the regression guard:
// any future session that loses these patches will see this file fail
// loudly instead of the bugs silently coming back.
//
// Each test maps to a specific audit finding.
// ============================================================

var fs = require('fs');
var path = require('path');
var REPO = path.resolve(__dirname, '..');

var passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log('✓ ' + name); passed++; }
  catch (e) { console.log('✗ ' + name + ' — ' + e.message); failed++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

var calTab = fs.readFileSync(path.join(REPO, 'src/components/CalendarTab.jsx'), 'utf8');
var recordingStream = fs.readFileSync(path.join(REPO, 'src/app/api/phone/recording-stream/route.js'), 'utf8');
var transcribeAsync = fs.readFileSync(path.join(REPO, 'src/app/api/phone/transcribe-async/route.js'), 'utf8');
var transcribeCron = fs.readFileSync(path.join(REPO, 'src/app/api/phone/transcribe-cron/route.js'), 'utf8');
var page = fs.readFileSync(path.join(REPO, 'src/app/page.jsx'), 'utf8');

console.log('\n──────────────────────────────────────────────────');
console.log('V55.32 — CALENDAR + VOICEMAIL AUDIT FIXES');
console.log('──────────────────────────────────────────────────');

// ============================================================
// VOICEMAIL SECURITY FIXES
// ============================================================

test('VM Bug 7: recording-stream imports requireUser', function() {
  assert(/import \{ requireUser \} from/.test(recordingStream),
    'requireUser import present');
});

test('VM Bug 7: recording-stream calls requireUser at start', function() {
  assert(/var auth = await requireUser\(req\)/.test(recordingStream),
    'requireUser actually called');
  assert(/return new Response\('Authentication required', \{ status: 401 \}\)/.test(recordingStream),
    'returns 401 when no auth');
});

test('VM Bug 7: recording-stream enforces ownership (not just auth)', function() {
  assert(/Not authorized to listen to this recording/.test(recordingStream),
    'returns 403 for non-owner non-admin');
  // Voicemails own through assigned_to
  assert(/ownerId = lookup\.data\.assigned_to/.test(recordingStream),
    'voicemails: assigned_to is the owner');
  // Recordings own through parent call's user_id
  assert(/from\('phone_calls'\)[\s\S]{0,200}\.eq\('id', lookup\.data\.call_id\)/.test(recordingStream),
    'recordings: lookup parent call.user_id');
});

test('VM Bug 7: admins/super_admins bypass ownership check', function() {
  assert(/isAdmin\([^)]+\)/.test(recordingStream),
    'isAdmin helper invoked');
  assert(/role === 'admin' \|\| role === 'super_admin'/.test(recordingStream),
    'admin OR super_admin bypass logic');
});

test('VM Bug 4: transcribe-async no longer accepts spoofable Origin/Referer', function() {
  // The vulnerable check was: host header indexOf'd against origin/referer.
  // Both Origin and Referer are user-controllable, so any HTTP client
  // could set them and pass the check. Removed entirely.
  assert(!/origin\.indexOf\(host\)/.test(transcribeAsync),
    'old same-origin check is GONE');
  assert(!/req\.headers\.get\('referer'\)/.test(transcribeAsync),
    'no longer reads Referer header for auth');
});

test('VM Bug 4: transcribe-async only accepts INTERNAL_SECRET or Vercel cron', function() {
  assert(/INTERNAL_SECRET/.test(transcribeAsync),
    'INTERNAL_SECRET path present');
  assert(/CRON_SECRET/.test(transcribeAsync),
    'Vercel cron secret path present');
});

test('VM Bug 5: transcribe-cron passes INTERNAL_SECRET on voicemail calls', function() {
  // After Bug 4 fix removed the same-origin escape hatch, the cron HAS to
  // present INTERNAL_SECRET or transcribe-async rejects everything.
  assert(/X-Internal-Trigger['"]\s*\]\s*=\s*process\.env\.INTERNAL_SECRET/.test(transcribeCron),
    'cron sets X-Internal-Trigger header');
  // And it must do so on BOTH the voicemail and recording paths
  assert((transcribeCron.match(/X-Internal-Trigger/g) || []).length >= 2,
    'header set on both voicemail and recording calls');
});

// ============================================================
// CALENDAR FIXES — UX
// ============================================================

test('Cal Bug 1/2: cancelled events get strikethrough + ❌ in month view', function() {
  // Month view render path
  assert(/isCancelled = isCalledOff\(ev\)/.test(calTab),
    'cancelled detection in render');
  assert(/isCancelled \? '❌ ' :/.test(calTab),
    '❌ prefix on cancelled events');
  // line-through opacity-50 should appear in the visualClasses logic
  assert(/(ev\.completed \|\| isCancelled)[\s\S]{0,80}line-through opacity-50/.test(calTab),
    'cancelled events get line-through styling');
});

test('Cal Bug 11: declined events filtered from "My" calendar view', function() {
  assert(/iDeclined = Array\.isArray\(e\.declined_by\) && e\.declined_by\.indexOf\(myId\) !== -1/.test(calTab),
    'declined detection in visibleEvents');
  assert(/if \(iDeclined\) return false/.test(calTab),
    'declined events excluded from My view');
});

// ============================================================
// CALENDAR FIXES — SECURITY
// ============================================================

test('Cal Bug 15/16: meeting note edit/delete requires ownership or admin', function() {
  assert(/canModifyNote = \(n\) =>/.test(calTab),
    'canModifyNote helper exists');
  assert(/n\.author_id === myId \|\| isAdmin/.test(calTab),
    'ownership = author OR admin');
  // saveEditedNote calls canModifyNote
  assert(/saveEditedNote[\s\S]{0,500}canModifyNote\(note\)/.test(calTab),
    'saveEditedNote enforces canModifyNote');
  // deleteNote calls canModifyNote
  assert(/deleteNote[\s\S]{0,300}canModifyNote\(note\)/.test(calTab),
    'deleteNote enforces canModifyNote');
});

// ============================================================
// CALENDAR FIXES — CORRECTNESS
// ============================================================

// v55.83-ALM — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 4 checks.




// ============================================================
// CALENDAR FIXES — LOWER-PRIORITY (Bug 14)
// ============================================================

test('Cal Bug 14: side-attendee posting note does NOT mark event completed', function() {
  // Posting a note used to stamp completed:true on the parent event for
  // the FIRST poster, regardless of who they were. So a side-attendee
  // adding a quick note marked the event "attended" for everyone before
  // the owner even joined. Now: only owner/creator posts trigger the
  // completion stamp.
  assert(/isOwnerOrCreator = \(notesEvent\.assigned_to === myId\) \|\| \(notesEvent\.created_by === myId\)/.test(calTab),
    'isOwnerOrCreator check in postNewNote');
  assert(/if \(!wasCompleted && isOwnerOrCreator\)/.test(calTab),
    'completion stamp gated by isOwnerOrCreator');
});

// ============================================================
// BUILD STAMP
// ============================================================

test('Build stamp bumped to v55.33 or later', function() {
  // Test was added at v55.33 to catch a missed stamp bump. Now we just
  // verify the stamp exists and is at least v55.33.
  var match = page.match(/>v55\.(\d+)(?:-[A-Z][0-9]*(?:\.\d+)*)?</);
  assert(match && Number(match[1]) >= 33,
    'page.jsx build stamp shows v55.33+ (currently: ' + (match ? 'v55.' + match[1] : 'NOT FOUND') + ')');
});

// ============================================================
// SUMMARY
// ============================================================

console.log('\n──────────────────────────────────────────────────');
console.log('Passed: ' + passed + '   Failed: ' + failed);
console.log('──────────────────────────────────────────────────\n');
process.exit(failed > 0 ? 1 : 0);
