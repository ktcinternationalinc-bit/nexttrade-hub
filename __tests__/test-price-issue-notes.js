// v55.83-AEF — Max, 7 Dec 2026 (validating bill 18550): "give validation for every reason given to check .. needs clarity .. and what
// happens when i flag for review". One note per issue; a 'no Warehouse order for the named release' stop may be cleared by its note
// (kept, and shown on Watch); a duplicate / conflicting release never. RUN, not grep, for the rules. Synthetic data only.
// Run: node __tests__/test-price-issue-notes.js
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var N = require(path.join(root, 'src/lib/price-issue-notes.js'));
var W = require(path.join(root, 'src/lib/super-admin-watch.js'));
var S = require(path.join(root, 'src/lib/shipping-bill-check.js'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
console.log('AEF — a note for every issue; old-order override; Flag for review explained');

var price = { code: 'RATE_HIGH', rule_id: 'r1', text: 'Rate $2.10/lb is above the rule $2.00/lb', cols: { issue: 'RATE HIGH' } };
var extra = { code: 'shipment_extra_charge', rule_id: '10021226:Demurrage', line_no: 2, text: '1002-1226 · Demurrage (USD 200.00). Verify whether this charge was included in the estimate.' };
var manual = { code: 'shipment_manual', rule_id: 'Chassis fee not agreed', text: 'Chassis fee not agreed' };
var oldOrder = { code: 'shipment_order_required', rule_id: '1002796', text: 'Verify the Warehouse order for 1002-796 before validating.', blocking: true, overridable: true };
var noRelease = { code: 'shipment_order_required', text: 'No Warehouse order was matched. Enter the release, container, or an invoice number recorded for the order.', blocking: true };
var dup = { code: 'shipment_duplicate_bill', rule_id: '10021226:b1', text: '1002-1226 already has a freight bill (A1).', blocking: true };

check('a price issue needs a note', N.noteRule(price) === 'note');
check('"no Warehouse order for the named release" may be cleared by a note', N.noteRule(oldOrder) === 'override');
check('the older wording of that issue (no overridable mark yet) is treated the same', N.noteRule({ code: oldOrder.code, text: oldOrder.text, blocking: true }) === 'override');
check('no release at all → must be fixed (the database needs a release to claim)', N.noteRule(noRelease) === 'fix');
check('a duplicate bill for the release → must be fixed, never a note', N.noteRule(dup) === 'fix');
check('keys differ per issue', N.issueKey(price, 0) !== N.issueKey(extra, 1) && N.issueKey(extra, 1) === 'shipment_extra_charge:10021226:Demurrage');

var flags = [price, extra, manual];
var miss = N.missingIssueNotes(flags, {});
check('nothing written → every issue is listed as still needed', miss.length === 3, miss);
var notes = {}; notes[N.issueKey(price, 0)] = 'Called the vendor, rate agreed by email'; notes[N.issueKey(extra, 1)] = 'short';
miss = N.missingIssueNotes(flags, notes);
check('a note under 10 characters does not count; the issues still open are named', miss.length === 2 && miss[0].key === N.issueKey(extra, 1), miss);
notes[N.issueKey(extra, 1)] = 'Demurrage was in the quote'; notes[N.issueKey(manual, 2)] = 'Chassis fee confirmed by the trucker';
check('every issue answered → nothing missing', N.missingIssueNotes(flags, notes).length === 0);
var text = N.composeResolution(flags, notes);
check('the kept resolution lists every issue with its own note', text.split('\n').length === 3 && text.indexOf('Rate $2.10/lb is above the rule $2.00/lb → Called the vendor') >= 0 && text.indexOf('→ Demurrage was in the quote') >= 0, text);
check('a duplicate stays in the missing list even with a note', N.missingIssueNotes([dup], { 'shipment_duplicate_bill:10021226:b1': 'it is fine really' }).length === 1);
check('cleanIssueNotes keeps only these issues', Object.keys(N.cleanIssueNotes([price], Object.assign({ stray: 'x x x x x x x x' }, notes))).join() === N.issueKey(price, 0));

// the shipping check marks the named-release case as overridable
var unverified = S.compareShippingBill({ id: 'b', bill_type: 'trucking', shipment_direction: 'outbound', release_number: '1002-796', total_amount: 1453.33, currency: 'USD' }, [], { warehouse: [], estimates: [], previousBills: [] });
var f0 = unverified.flags.filter(function (f) { return f.code === 'shipment_order_required'; })[0];
check('shipping check: an old release not in the Warehouse copy → blocking but overridable', !!f0 && f0.blocking === true && f0.overridable === true, unverified.flags);

// Watch shows the override
var hist = W.billFlagHistory({ id: 'b' }, [{ bill_id: 'b', kind: 'validated', actor_id: 'u1', created_at: '2026-12-07T18:00:00Z', details: { order_override: [oldOrder.text], issue_notes: { k: 'Order from Jan 2024, before the Hub copy' } } }], []);
check('Watch lists "validated without the Warehouse order" with the note', hist.length === 1 && hist[0].kind === 'order_override' && hist[0].detail.indexOf('before the Hub copy') > 0, hist);
check('Watch has words for it', !!W.FLAG_KINDS.order_override);

// the route and screens use it
var R = fs.readFileSync(path.join(root, 'src/app/api/accounting/bills/route.js'), 'utf8');
check('route: a stop is skipped only for an override issue with notes sent', R.indexOf("vFlags.find(flag => flag.blocking && !(vIssueNotes && noteRule(flag) === 'override'))") > 0);
check('route: every issue needs its note, else 409 naming what is missing', R.indexOf('missingIssueNotes(vFlags, vIssueNotes)') > 0 && R.indexOf('missing_notes: vMiss') > 0);
check('route: an override is never accepted without the notes', R.indexOf('if (vOverride.length && !vKeptNotes)') > 0);
check('route: the override and the notes are kept on the validated event and the audit', (R.match(/order_override: vOverride\.length/g) || []).length === 2 && (R.match(/issue_notes: vKeptNotes/g) || []).length === 2);
check('route: the draft keeps the notes per issue', R.indexOf('price_notes: (function (pn)') > 0);
var BT = fs.readFileSync(path.join(root, 'src/components/BillsTab.jsx'), 'utf8');
check('Bills: what "Find the Warehouse order & compare costs" and "⚑ Flag for review" do is written on screen', BT.indexOf('It changes nothing on the bill except the list of issues below') > 0 && BT.indexOf('It does not dispute the bill, hold a wire or contact the vendor.') > 0);
check('Bills: the still-needed list is always shown', BT.indexOf('Still needed before “✓ Mark validated”') > 0);
check('Bills: price_notes are sent with validate_bill', BT.indexOf("vIssueOpen ? { price_notes: validating.price_notes || {} } : {}") > 0);
var WP = fs.readFileSync(path.join(root, 'src/components/WirePackagesPanel.jsx'), 'utf8');
// v55.83-AEL (Max 7 Dec) — the note per issue now sits in a ✓ Validated / ✗ Disputed row under each issue (IssueDecisions); the
// validated answers are still sent as price_notes, so the AEF server rules above run unchanged
check('Wire: inline validation has a note per issue and sends them', WP.indexOf('<IssueDecisions flags={issueFlags}') > 0 && WP.indexOf('Object.assign(issueOpen ? { price_notes: pn } : {}, {') > 0 && WP.indexOf('var pn = issueOpen ? decisionNotes(issueFlags, dec) : s11[0];') > 0);
check('Wire: the bill list can be expanded to full length', WP.indexOf("maxHeight: ed.bigList ? 'none' : 420") > 0 && WP.indexOf('⤢ Expand the list') > 0);

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }
