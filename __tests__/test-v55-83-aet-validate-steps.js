// v55.83-AET (Max 8 Dec 2026, bill 31546: "Still not clear how I'm supposed to validate this ... it has to be clear on what I need to do
// to complete this"; "this is what I should look at initially when I open it"; the pink "Price check — 3 issues need a person" box is
// "just not necessary"; the charges "should be right next to the invoice"). The validate panel = 4 numbered steps.
var fs = require('fs'); var path = require('path');
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
function src(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
var bt = src('src/components/BillsTab.jsx'); var vs = src('src/components/ValidateSteps.jsx'); var bl = src('src/components/BillLinesPanel.jsx');
var a = bt.indexOf('<ValidateStepBar'); var s1 = bt.indexOf('<VStepHead n={1}'); var cmp = bt.indexOf('<ShipmentCompareTable');
var iss = bt.indexOf('{vIssueOpen ? <IssueDecisions'); var bill = bt.indexOf('data-testid="validate-bill-and-charges"');
var s2 = bt.indexOf('<VStepHead n={2}'); var typ = bt.indexOf('BILL_TYPES.map(function (t) { var on = validating.btype === t;');
var s3 = bt.indexOf('<VStepHead n={3}'); var chk = bt.indexOf("['matches_records', 'The bill matches our system records");
var s4 = bt.indexOf('<VStepHead n={4}'); var btn = bt.indexOf('✓ Mark validated</button>');
ok(a > 0 && a < s1, 'a step bar sits at the top of the panel');
ok(s1 < cmp && cmp < iss && iss < bill && bill < s2, 'step 1 first: the Warehouse order compare, then the issues, then the bill and its charges');
ok(s2 < typ && typ < s3 && s3 < chk && chk < s4 && s4 < btn, 'then 2 type & direction, 3 the three checks, 4 Mark validated');
ok(/function loadValidationCheck\(b\)/.test(bt) && /loadValidationCheck\(b\); \}/.test(bt), 'opening the panel loads the bill\'s own check');
ok(/action: 'bill_lines', id: b\.id/.test(bt.slice(bt.indexOf('function loadValidationCheck'))) && /compared \|\| !shipType \|\| !canManage \|\| b\.validation_status === 'validated'/.test(bt), 'reads first; compares with the Warehouse once, only for a shipping-type bill never compared, only for a manager');
ok(bt.indexOf('(validating?.flags && validating.flags.length ? validating.flags : null)') > 0, 'an empty refusal list never hides the stored issues');
ok(/hideCheck=\{true\}/.test(bt) && /<BillDocViewer bill=\{validating\.bill\}/.test(bt), 'inside the panel: the bill beside its charges, no repeated issue box');
ok(/expanded === b\.id && !\(validating && validating\.bill\.id === b\.id\)/.test(bt), 'the row\'s own bill view does not repeat under the panel');
ok(!/Validation is not a formality/.test(bt), 'the long intro text is gone');
ok(/What do these buttons do\?/.test(bt), 'the long button explanations fold away');
ok(!/<PriceCheckBox check=\{d\.price_check\}/.test(bl) && /!p\.hideCheck && <IssueSummaryLine/.test(bl), 'bill details: the pink issue table is replaced by one plain line');
ok(/issue: issuePlainTitle\(f\)/.test(bl) && !/issue: f\.code/.test(bl), 'a raw issue code (shipment_extra_charge) never shows');
ok(/export function ValidateStepBar/.test(vs) && /export function ShipmentCompareTable/.test(vs) && /export function VStepHead/.test(vs), 'step bar, step heads, compare table');
ok(!/className="[^"]*\b(bg-white|text-slate-\d+)\b/.test(vs), 'contrast rule: no bg-white / text-slate-* classes (AEK)');
var page = src('src/app/page.jsx'); ok(require('./helpers/current-build-badge.cjs')(page, src('src/components/WhatsNewWidget.jsx'), 'AET'), 'badge follows the newest build and AET is in history');
console.log((fail ? '✗' : '✓') + ' AET validate steps: ' + pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
