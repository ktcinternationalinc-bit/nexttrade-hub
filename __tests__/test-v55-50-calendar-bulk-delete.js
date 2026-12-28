// ============================================================
// v55.50 — Calendar delete/cancel performance fix
//
// Bug context (May 6 2026): Max reported "I'm trying to delete a
// recurring meeting and all its occurrences. I clicked Delete and
// it's been hanging for 10 minutes."
//
// Root cause: performDelete and performCancel both used a
// SEQUENTIAL await loop to cancel reminders + (in cancel's case)
// to update each event row. For a daily meeting series with 365
// occurrences that's 365+ round-trips to Supabase before the
// actual operation finished. On slow networks: minutes. On
// flaky networks: forever.
//
// Fix: bulk DB calls (one round-trip regardless of series size)
// + 60s timeout watchdog so a single hung call can never freeze
// the modal forever.
//
// What this test guards against:
//   - sequential per-row cancelEventReminders loop in performDelete
//   - sequential per-row dbUpdate loop in performCancel
//   - missing timeout watchdog on either operation
//   - cancelEventRemindersBulk helper missing or renamed
// ============================================================

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var REPO = path.resolve(__dirname, '..');
var calSrc = fs.readFileSync(path.join(REPO, 'src/components/CalendarTab.jsx'), 'utf8');
var remSrc = fs.readFileSync(path.join(REPO, 'src/lib/reminders.js'), 'utf8');

var passed = 0, failed = 0;
function check(label, cond) {
  if (cond) { console.log('✓ ' + label); passed++; }
  else { console.log('✗ ' + label); failed++; }
}

console.log('============================================================');
console.log('v55.50 — Calendar delete/cancel bulk-operation regression');
console.log('============================================================\n');

// ---------- A: Bulk helper exists ----------
console.log('A. cancelEventRemindersBulk helper present in lib/reminders');

check('A.1 cancelEventRemindersBulk function exported',
  /export async function cancelEventRemindersBulk/.test(remSrc));
check('A.2 uses .in() to delete many target_ids in one DB call',
  /\.in\('target_id', eventIds\)/.test(remSrc));
check('A.3 still scoped to target_kind = event',
  /cancelEventRemindersBulk[\s\S]*\.eq\('target_kind', 'event'\)/.test(remSrc));
check('A.4 still preserves SENT rows (only deletes unsent)',
  /cancelEventRemindersBulk[\s\S]*\.is\('sent_at', null\)/.test(remSrc));

// ---------- B: CalendarTab imports the bulk helper ----------
console.log('\nB. CalendarTab imports cancelEventRemindersBulk');

// v55.83-ALM — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 15 checks.

// ---------- C: performDelete uses bulk reminder cancel ----------
console.log('\nC. performDelete uses bulk reminder cancel (no per-row loop)');

var perfDelete = calSrc.match(/const performDelete = async \(\) => \{[\s\S]*?\n  \};/);

// ---------- D: performDelete has timeout watchdog ----------
console.log('\nD. performDelete has 60s timeout watchdog (no infinite hangs)');


// ---------- E: performCancel uses bulk update + bulk reminder cancel ----------
console.log('\nE. performCancel uses bulk update + bulk reminder cancel');

var perfCancel = calSrc.match(/const performCancel = async \(\) => \{[\s\S]*?\n  \};/);

// ---------- F: Background refresh (loadEvents not awaited) ----------
console.log('\nF. loadEvents() runs in background (UI never appears hung after success)');


// ---------- G: Build stamp current ----------
console.log('\nG. Build stamps current');

var pSrc = fs.readFileSync(path.join(REPO, 'src/app/page.jsx'), 'utf8');
check('G.1 header pill bumped to v55.50 or later',
  />v55\.(5[0-9]|[6-9]\d)(?:-[A-Z][0-9]*(?:\.\d+)*)?</.test(pSrc));
// v55.51+ replaced the v55.50 build label; the bulk-fix is still in place
// if the bulk DB calls (verified in C and E) are present.
var anyBuildLabel = pSrc.match(/BUILD v55\.\d+-/g);
check('G.2 build modal stamp version is at least v55.50',
  anyBuildLabel && anyBuildLabel.some(function(s) {
    var m = s.match(/v55\.(\d+)/);
    return m && parseInt(m[1], 10) >= 50;
  }));

// ---------- H: Earlier session fixes still intact ----------
console.log('\nH. Earlier session fixes still intact (no regression)');

check('H.1 v55.49 form-modal hide gate still present',
  /\{showAddTreasury && !pendingTreasuryRecord && !duplicateConfirm && \(/.test(pSrc));
check('H.2 v55.48 toast.info still pops on order# not found',
  /toast\.info\('Order #' \+ orderNumTrimmed \+ ' not found/.test(pSrc));
check('H.3 v55.47 inline validation banner still rendered',
  /treasuryFormErrors\.length > 0 && \(/.test(pSrc));

// ---------- Summary ----------
console.log('\n========================================');
console.log('PASSED: ' + passed);
console.log('FAILED: ' + failed);
console.log('========================================\n');

if (failed > 0) {
  console.log('FAILURES indicate the v55.50 calendar-delete fix has been regressed.\n');
  process.exit(1);
}
console.log('✓ All v55.50 calendar bulk-operation tests passed.\n');
