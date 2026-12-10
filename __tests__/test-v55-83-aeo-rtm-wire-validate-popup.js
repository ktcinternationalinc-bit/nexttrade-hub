// v55.83-AEO (Max 7 Dec 2026: "make sure only validated bills show here and those that are not validated i can validate them on a
// popup that shows up here and updates in other locations .. and all matters are saved") — RTM Wires → Create a wire.
var fs = require('fs'); var path = require('path');
var R = function (p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); };
var pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
var srv = R('src/lib/rtm-wire-plan-server.js');
var route = R('src/app/api/accounting/rtm-wire-plans/route.js');
var ui = R('src/components/RtmWirePlans.jsx');
var wp = R('src/components/WirePackagesPanel.jsx');
// server: addable list still validated-only; the waiting list is everything else that RTM could pay
ok(/eligible = bills\.filter\(function \(b\) \{\s*return b\.validation_status === 'validated' && !b\.disputed/.test(srv), 'addable bills stay validated + not disputed only');
ok(/waitingValidation = bills\.filter\(function \(b\) \{\s*return b\.validation_status !== 'validated' && !b\.disputed && !nt\[b\.id\]/.test(srv), 'not-validated list = not validated, not disputed, not NextTrade');
ok(/return \{ bills: out, to_validate: toValidate, funding:/.test(srv), 'setup returns to_validate separately');
ok(/\.filter\(function \(b\) \{ return b\.open > 0; \}\)/.test(srv), 'only bills with money still open are listed to validate');
ok(/\(setup\.bills \|\| \[\]\)\.forEach/.test(srv) && srv.indexOf('setup.to_validate') < 0, 'creating a wire only accepts setup.bills — never a not-validated bill');
ok(/to_validate: s\.to_validate \|\| \[\]/.test(route), 'route passes to_validate to the screen');
ok(/shipment_direction,bill_type'\)/.test(srv), 'direction + type loaded so the pop-up starts pre-filled');
// screen: two lists, the same validation pop-up as the wire sign-off / Bills, reload afterwards
ok(/^export function ValidateInline\(p\)/m.test(wp), 'ValidateInline exported from WirePackagesPanel');
ok(/import \{ ValidateInline \} from '\.\/WirePackagesPanel';/.test(ui), 'RTM wire screen imports the same pop-up');
ok(/<ValidateInline billId=\{b\.id\}/.test(ui), 'each not-validated bill has the Validate now pop-up');
ok(/✓ Validated — ready to add/.test(ui), 'the addable list is labelled validated');
ok(/⛔ NOT VALIDATED \(\{waitingResults\.length\}\) — these cannot go on a wire/.test(ui), 'the not-validated list has its own heading'); // v55.83-AFX (Max 10 Dec: a really strong split) — solid red heading
ok(/onDone=\{\(\) => \{ setValidatedMsg\([\s\S]{0,200}reload\(\); \}\}/.test(ui), 'after validating, the lists load again (bill moves up)');
ok(/function reload\(\) \{ return call\(userId, \{ action: 'setup' \}\)\.then\(setSetup\)/.test(ui), 'reload keeps the picked rows (only setup reloads)');
var addBtn = ui.match(/results\.slice\(0, 30\)\.map[\s\S]{0,600}Add<\/button>/);
ok(!!addBtn && addBtn[0].indexOf('waitingResults') < 0, '+ Add only on the validated list');
ok(/data-testid="rtm-not-validated-list" className="hub-light mb-3"/.test(ui) /* AFX: solid red block, still hub-light */ && /hub-light p-2 mb-2 bg-emerald-50/.test(ui), 'light boxes use hub-light (AEK contrast rule)');
// the pop-up saves as you go (draft) and validates through the audited bills route
ok(/action: 'save_validation_progress'/.test(wp) && /action: 'validate_bill'/.test(wp), 'pop-up saves progress and validates via the audited bills route');
console.log('AEO RTM wire validate pop-up: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
