// ============================================================
// v55.33 — Calendar recurring fixes + Shipping currency fixes
// ============================================================
// Headline: recurring meetings now actually work (cancel / delete /
// restore each have their own scope picker; occurrences inherit
// attendees, description, location, link, all-day from the master;
// reminders fire for every attendee). Shipping rate views stop
// silently mixing currencies (USD chart no longer averages USD with
// EUR; summary cards group by primary currency; per-row Δ vs prev
// shows whether a vendor is raising or lowering rates over time).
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

var calTab     = fs.readFileSync(path.join(REPO, 'src/components/CalendarTab.jsx'), 'utf8');
var genOcc     = fs.readFileSync(path.join(REPO, 'src/app/api/events/generate-occurrences/route.js'), 'utf8');
var shipTab    = fs.readFileSync(path.join(REPO, 'src/components/ShippingRatesTab.jsx'), 'utf8');
var page       = fs.readFileSync(path.join(REPO, 'src/app/page.jsx'), 'utf8');

console.log('\n──────────────────────────────────────────────────');
console.log('V55.33 — CALENDAR RECURRING + SHIPPING CURRENCY');
console.log('──────────────────────────────────────────────────');

// ============================================================
// CALENDAR — SCOPE STATE + HELPERS
// ============================================================

// v55.83-ALQ — the checks that stood here looked for the words of the old edit, cancel, delete and decline code of the Calendar. That code is gone:
// everything goes through one door on the server now, and __tests__/test-calendar-repairs.cjs proves what it DOES. Taken out here: 19 checks.





// ============================================================
// CALENDAR — LIFECYCLE FUNCTIONS USE SCOPE HELPERS
// ============================================================





// ============================================================
// CALENDAR — UI WIRING
// ============================================================







// ============================================================
// GENERATE-OCCURRENCES — INHERIT FIELDS + ATTENDEE REMINDERS
// ============================================================





// ============================================================
// SHIPPING RATES — CURRENCY-AWARE
// ============================================================

test('Shipping: trend chart Y-axis tickFormatter uses chartSym (not hardcoded $)', function() {
  assert(/tickFormatter=\{function\(v\)\{ return chartSym \+ v; \}\}/.test(shipTab),
    'Y-axis tick uses dynamic chartSym');
  assert(!/tickFormatter=\{function\(v\)\{ return '\$' \+ v; \}\}/.test(shipTab),
    'old hardcoded $ tick is gone');
});

test('Shipping: mixed-currency warning banner present', function() {
  // Banner above chart when more than one currency on the route
  assert(/Mixed currencies on this route/.test(shipTab),
    'route_detail mixed-currency banner');
});

test('Shipping: summary cards filter by primary currency', function() {
  assert(/primaryCurrency/.test(shipTab),
    'primaryCurrency variable computed');
  assert(/primaryActive/.test(shipTab),
    'primaryActive used for "Best Active" card');
  assert(/primaryHistory/.test(shipTab),
    'primaryHistory used for Highest/Avg cards');
});

test('Shipping: "Best rate in period" filters to primary currency', function() {
  assert(/bestCurrency/.test(shipTab),
    'best-rate uses bestCurrency variable');
  assert(/filteredPrimary/.test(shipTab),
    'best-rate computed from filteredPrimary (currency-restricted)');
});

test('Shipping: period-over-period change banner present', function() {
  assert(/Period-over-period/.test(shipTab),
    'period-over-period comparison banner present');
  // v55.82-C — switched aggregation from avg to best (Math.min) per Max May 10 2026
  // spec ("best price of any freight forwarder as the key for any period").
  // Either pattern is fine — test allows old or new naming.
  assert((/priorAvg/.test(shipTab) && /currentAvg/.test(shipTab))
      || (/priorBest/.test(shipTab) && /currentBest/.test(shipTab)),
    'computes prior + current period summary (avg or best)');
});

test('Shipping: per-row "Δ vs prev" column in historical rates table', function() {
  assert(/Δ vs prev/.test(shipTab),
    'column header present');
  assert(/deltas\[r\.id\]/.test(shipTab),
    'delta lookup keyed by row id');
});

test('Shipping: executeImport uses per-row write loop (v55.82-L2 spec)', function() {
  // v55.82-L2 (Max May 11 2026): replaced bulk-insert with per-row writes.
  // Bulk-insert was the cause of Max's data wipe — when one row had a bad
  // date, Postgres rolled back the whole batch. Now each row runs in its
  // own try/catch with timeout, so one bad row never affects another.
  assert(/for \(var ri = 0; ri < validRows\.length; ri\+\+\)/.test(shipTab),
    'per-row write loop is now the design');
  assert(/withTimeout/.test(shipTab),
    'each row wrapped in a timeout to prevent hangs');
});

test('Shipping: executeImport has per-row error isolation (v55.82-L2)', function() {
  // v55.82-L2: each row's DB op is isolated with its own try/catch + the
  // missing-column retry runs per-row, not per-batch. The old runPerRow
  // helper is still defined for legacy callers but no longer the path.
  assert(/const runPerRow = async/.test(shipTab),
    'runPerRow helper still defined');
  assert(/catch \(rowErr\)/.test(shipTab),
    'per-row try/catch for failure isolation');
  // Check that executeImport itself does NOT call dbInsert (the single-rate
  // form on line 642 does, but that's the form save, not the import).
  var execMatch = shipTab.match(/const executeImport = async \(\) => \{[\s\S]+?\n  \};/);
  assert(execMatch && !/dbInsert\('shipping_rates'/.test(execMatch[0]),
    'executeImport function body never calls dbInsert per row (audit_log writes were the hang cause)');
});

// ============================================================
// BUILD STAMP
// ============================================================

test('Build stamp: header shows v55.33 or later', function() {
  var match = page.match(/>v55\.(\d+)(?:-[A-Z][0-9]*(?:\.\d+)*)?</);
  assert(match && Number(match[1]) >= 33,
    'page.jsx header build stamp shows v55.33+ (currently: ' + (match ? 'v55.' + match[1] : 'NOT FOUND') + ')');
});

test('Build stamp: in-app modal stamp present (any v55.x-LABEL format)', function() {
  // Original test asserted the exact v55.33 modal label. The modal label
  // updates per build. Just verify SOME BUILD label is present.
  assert(/BUILD v55\.\d+/.test(page),
    'in-app modal stamp present');
});

// ============================================================
// SUMMARY
// ============================================================

console.log('\n──────────────────────────────────────────────────');
console.log('Passed: ' + passed + '   Failed: ' + failed);
console.log('──────────────────────────────────────────────────\n');
process.exit(failed > 0 ? 1 : 0);
