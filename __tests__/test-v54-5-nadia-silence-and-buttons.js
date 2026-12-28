// ============================================================
// v54.5 — Nadia silence-pause commit + Calendar always-visible buttons
// ============================================================
//
// Bugs from v54.x:
//   1. After "Hey Nadia" → "I'm here" → user speaks → silence
//      Root cause: Web Speech's `isFinal` is unreliable. Engine collected
//      command tokens but never committed them when the user paused.
//      Fix: silence-pause timer (1.5s) + onend force-commit using a new
//      engine.commitPending() method.
//
//   2. "Where's the cancel/delete button?"
//      Root cause: buttons were gated behind permission checks; if a
//      check returned false (or user wasn't matched as creator/admin),
//      NO button appeared. User had no signal anything was missing.
//      Fix: always render Cancel + Delete buttons; permissions enforced
//      in click handlers with a clear toast.
//
//   3. "I clicked the event but no edit/cancel modal opened"
//      Root cause: only the tiny ✏️ pencil icon opened the edit modal.
//      Fix: clicking the event title/body itself now opens edit modal.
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
var vc       = fs.readFileSync(path.join(REPO, 'src/components/VoiceController.jsx'), 'utf8');
var engine   = fs.readFileSync(path.join(REPO, 'src/lib/voice/wake-word.js'), 'utf8');

// ===== ENGINE: commitPending =====

test('E1 wake engine exposes commitPending() method', function() {
  assert(/function commitPending\(\)/.test(engine),
    'commitPending defined');
  // v55.78: getActiveAgent added. Accept return with or without it.
  assert(/return \{ process: process, reset: reset, isCollecting: isCollecting, commitPending: commitPending(?:, getActiveAgent: getActiveAgent)? \}/.test(engine),
    'exported in factory return');
});

test('E2 commitPending returns null when not collecting', function() {
  assert(/if \(state\.activeCommand === null\) return null/.test(engine),
    'guard against no-op call');
});

test('E3 commitPending returns trimmed command when meaningful', function() {
  var m = engine.match(/function commitPending\(\) \{[\s\S]*?\n  \}/);
  assert(m, 'commitPending body');
  assert(/var cmd = state\.activeCommand\.trim\(\)/.test(m[0]),
    'trims');
  assert(/if \(cmd\.length < MIN_COMMAND_CHARS\) return null/.test(m[0]),
    'rejects too-short fragments');
  assert(/return cmd/.test(m[0]),
    'returns the command');
});

test('E4 commitPending clears state so next "Hey Nadia" starts fresh', function() {
  var m = engine.match(/function commitPending\(\) \{[\s\S]*?\n  \}/);
  assert(m, 'body');
  assert(/state\.activeCommand = null/.test(m[0]),
    'clears active command');
  assert(/state\.lastTriggeredAt = Date\.now\(\)/.test(m[0]),
    'updates debounce timestamp');
});

// ===== VOICE CONTROLLER: silence timer + onend force-commit =====

test('V1 SILENCE_PAUSE_MS = 1500 and silenceTimerRef declared', function() {
  assert(/var silenceTimerRef = useRef\(null\)/.test(vc),
    'silence timer ref declared');
  assert(/var SILENCE_PAUSE_MS = 1500/.test(vc),
    '1.5-second pause threshold');
});

test('V2 During collection, every transcript chunk restarts the silence timer', function() {
  var block = vc.match(/if \(engineRef\.current\.isCollecting\(\)\) \{[\s\S]*?silenceTimerRef\.current = setTimeout/);
  assert(block, 'collection-mode silence-timer block');
  assert(/if \(silenceTimerRef\.current\) clearTimeout\(silenceTimerRef\.current\)/.test(block[0]),
    'clears previous timer before restarting');
});

test('V3 Silence timer fires commitPending after pause and dispatches command', function() {
  var m = vc.match(/silenceTimerRef\.current = setTimeout\(function\(\) \{[\s\S]*?\}, SILENCE_PAUSE_MS\);/);
  assert(m, 'silence-timer callback');
  assert(/engineRef\.current\.commitPending\(\)/.test(m[0]),
    'calls commitPending');
  assert(/window\.dispatchEvent\(new CustomEvent\('hey-bob-command'/.test(m[0]),
    'dispatches command on commit');
});

test('V4 onend force-commits any pending command before restarting recognizer', function() {
  var m = vc.match(/rec\.onend = function\(\) \{[\s\S]*?\};/);
  assert(m, 'onend handler');
  assert(/if \(engineRef\.current && engineRef\.current\.isCollecting\(\)\)/.test(m[0]),
    'checks for pending collection');
  assert(/var pending = engineRef\.current\.commitPending\(\)/.test(m[0]),
    'forces commit');
  assert(/window\.dispatchEvent\(new CustomEvent\('hey-bob-command'/.test(m[0]),
    'dispatches command on force-commit');
});

test('V5 stop() clears silence timer along with restart timer', function() {
  var m = vc.match(/var stop = useCallback\(function\(\) \{[\s\S]*?\}, \[clearFollowUp\]\);/);
  assert(m, 'stop function');
  assert(/if \(silenceTimerRef\.current\) \{ clearTimeout\(silenceTimerRef\.current\); silenceTimerRef\.current = null; \}/.test(m[0]),
    'silence timer cleared on stop (no leaks)');
});

test('V6 onresult clears silence timer when full command commits via engine', function() {
  // When out.trigger fires (engine got isFinal), the silence path is
  // redundant — clear the timer to avoid double-fire.
  var m = vc.match(/if \(out\.trigger && out\.command\) \{[\s\S]*?\}\s*\};/);
  assert(m, 'trigger block');
  assert(/clearTimeout\(silenceTimerRef\.current\)/.test(m[0]),
    'cancels pending silence-commit when engine trigger fires first');
});

// ===== CALENDAR: always-visible Cancel + Delete buttons =====

// v55.83-ALQ — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 8 checks.





// ===== CALENDAR: clickable event opens edit modal =====

test('CL1 Day-detail event title is clickable to open edit modal', function() {
  // v55.83-ALT — a line of the day is one button (CalendarBits.jsx EventLine); a ticket opens its ticket, everything else the box of the entry.
  var bits = fs.readFileSync(path.join(REPO, 'src/components/CalendarBits.jsx'), 'utf8');
  assert(/onClick=\{function \(\) \{ onOpen\(ev\); \}\}[\s\S]{0,1800}\{ev\.title\}/.test(bits), 'event body clickable in day-detail view');
  assert(/const openAny = [^\n]*else openEditEvent\(ev\)/.test(calendar) && /onOpen: openAny/.test(calendar), 'the press opens the box of the entry');
});



// ===== MODAL SCROLLABILITY (preserved from v54.4) =====


console.log('');
console.log('──────────────────────────────────────────────────');
console.log('V54.5 — NADIA SILENCE-PAUSE + ALWAYS-VISIBLE CANCEL/DELETE');
console.log('──────────────────────────────────────────────────');
console.log('Passed: ' + passed);
console.log('Failed: ' + failed);
if (failed > 0) { console.log('\n❌ FAILURES'); process.exit(1); }
else console.log('\n✅ All v54.5 tests passed');
