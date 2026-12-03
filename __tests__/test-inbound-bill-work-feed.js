// Preserve Claude's 26 checks from 8ff64908, with explicit complete-search fixtures.
// Additional regressions use real engine output; all evidence is synthetic.
var path = require('node:path'); var fs = require('node:fs'); var assert = require('node:assert/strict');
var root = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  PASS ' : '  FAIL ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
var src = fs.readFileSync(path.join(root, 'src/lib/inbound-bill-work-feed.js'), 'utf8');
function load(source) { return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64')); }

async function main() {
console.log('Missing inbound bill on the Work Feed');
var M = await load(src);
var engine = await load(fs.readFileSync(path.join(root, 'src/lib/profitability-inbound-costs.js'), 'utf8'));

function share(id, lb, kind, o) {
  return Object.assign({ key: 'pallet|s|r|' + id, log_id: String(id), source_scanned_weight_lb: lb, disposition: kind, exempt: false,
    release_number: kind === 'sold' ? '1002-1159' : null, remaining_estimate_weight_lb: lb, remaining_estimate_cents: Math.round(lb * 2), covered_weight_lb: 0, flags: [] }, o || {});
}
function row(id, shares, o) {
  var lb = 0, c = 0, cov = 0; shares.forEach(function (s) { lb += s.remaining_estimate_weight_lb || 0; c += s.remaining_estimate_cents || 0; cov += s.covered_weight_lb || 0; });
  return Object.assign({ key: 'receipt|nextrade-live|' + id, source: 'nextrade-live', receipt_id: String(id), state: 'present', read_complete: true, weight_complete: true, shares: shares, flags: [], allocations: [],
    remaining_estimate_weight_lb: lb, remaining_estimate_cents: c, covered_weight_lb: cov }, o || {});
}
// This fixture deliberately attests to a whole-load, authorized search, including
// an explicit empty result. Production callers must establish it themselves.
function searched(result, extra) {
  var candidates = {}, candidateSearch = {};
  result.receipts.forEach(function (r) {
    var key = r.source + '|' + r.receipt_id;
    candidates[key] = []; candidateSearch[key] = { complete: true, authorized: true };
  });
  return Object.assign({ candidates: candidates, candidate_search: candidateSearch }, extra || {});
}
var facts = { 'nextrade-live|2063': { date: '2026-06-02 17:52:37', bonded: false, reference: '80209397' }, 'nextrade-live|2067': { date: '2026-06-04', bonded: true },
  'nextrade-live|2055': { date: '2026-05-28', bonded: true }, 'nextrade-live|2070': { date: '2026-06-09', bonded: false }, 'nextrade-live|2071': { date: '2026-06-10', bonded: false },
  'nextrade-live|2072': { date: '2026-06-11', bonded: false }, 'nextrade-live|2073': { date: '2026-06-12', bonded: false } };
var result = { receipts: [
  row(2063, [share(1, 1000, 'sold'), share(2, 500, 'inventory')]),
  row(2067, [share(3, 4000, 'inventory')]),
  row(2055, [share(4, 900, 'sold')]), // pre-June sold stock belongs in backfill
  row(2070, [share(5, 800, 'sold', { remaining_estimate_weight_lb: 0, remaining_estimate_cents: 0, covered_weight_lb: 800 })]),
  row(2071, [share(6, 1000, 'sold', { remaining_estimate_weight_lb: 400, remaining_estimate_cents: 800, covered_weight_lb: 600 })]),
  row(2072, [share(7, 700, 'sold', { exempt: true, remaining_estimate_weight_lb: 0, remaining_estimate_cents: 0, release_number: '1001-1337' })]),
  row(2073, [share(8, 600, 'sold')], { read_complete: false, weight_complete: false, remaining_estimate_weight_lb: null, remaining_estimate_cents: null, flags: ['incomplete_receipt_read'] })
] };
var options = searched(result, { facts: facts });
var before = JSON.stringify({ result: result, options: options });
var out = M.inboundBillWorkItems(result, options);
var ids = out.items.map(function (x) { return x.receipt.id; });

check('a load with no bill becomes one feed item', ids.indexOf('2063') >= 0 && ids.indexOf('2067') >= 0, ids);
check('a load whose bill covers only part is listed, with only the uncovered pounds', out.items.some(function (x) { return x.receipt.id === '2071' && x.weight_lb === 400 && x.estimate_cents === 800 && /covers only part/.test(x.title); }), out.items);
check('a fully covered load is NOT listed', ids.indexOf('2070') < 0, ids);
check('a load from before 1 June 2026 is NOT in the daily feed', ids.indexOf('2055') < 0, ids);
check('but because it feeds a shipped order it is kept on the separate backfill list, not dropped', out.backfill.length === 1 && out.backfill[0].receipt.id === '2055' && out.backfill[0].group === M.INBOUND_BILL_BACKFILL && out.backfill[0].sold_estimate_cents === 1800, out.backfill);
check('a pre-June load with nothing shipped is on neither list', (function () { var input = { receipts: [row(2050, [share(40, 900, 'inventory')])] }; var r = M.inboundBillWorkItems(input, searched(input, { facts: { 'nextrade-live|2050': { date: '2026-05-20' } } })); return r.items.length === 0 && r.backfill.length === 0; })());
check('exempt pounds (Canada / 1001- / 1003-) are NOT listed', ids.indexOf('2072') < 0, ids);
check('a load the engine could not read is skipped with its reason, never called a missing bill', ids.indexOf('2073') < 0 && out.skipped.length === 1 && out.skipped[0].reason === 'incomplete_receipt_read' && out.skipped[0].state === 'cannot_assess', out.skipped);
check('exactly three items', out.items.length === 3, ids);
check('money already inside shipped orders goes first: 2063 before 2071 before 2067', ids.join(',') === '2063,2071,2067', ids);
var a = out.items[0];
check('the item says the load, date, bonded or not, pounds, estimate and the shipped order', /Load 2063 \(ref 80209397\)/.test(a.issue) && /received 2026-06-02/.test(a.issue) && /non-bonded/.test(a.issue) && /1,500 lb has no trucking bill linked/.test(a.issue) && /No bill for it was found/.test(a.issue) && /\$30\.00/.test(a.issue) && /\$20\.00 of the estimate is already inside shipped order 1002-1159/.test(a.issue), a.issue);
check('shipped money marks the item stuck with its chip; none shipped does not', a.stuck === true && a.chip === 'in shipped orders' && out.items[2].stuck === false && out.items[2].chip === null && /None of it has shipped yet/.test(out.items[2].issue));
check('each item has what the feed needs (key, title, issue, steps, todo, detail, amount, target)', out.items.every(function (x) { return x.group === M.INBOUND_BILL_TASK && x.key.indexOf(M.INBOUND_BILL_TASK + ':nextrade-live:') === 0 && x.title && x.issue && x.steps.length === 3 && x.todo && x.detail && x.amount && x.target && x.target.kind === 'acct' && x.target.sub === 'bills'; }));
check('totals add up: 3 loads, 5,900 lb, $118.00 estimate, $28.00 of it in shipped orders', out.totals.loads === 3 && out.totals.weight_lb === 5900 && out.totals.estimate_cents === 11800 && out.totals.sold_estimate_cents === 2800 && out.totals.sold_weight_lb === 1400, out.totals);
check('no start date (from: "") lists the May load in the feed itself', (function () { var r = M.inboundBillWorkItems(result, searched(result, { facts: facts, from: '' })); return r.items.length === 4 && r.backfill.length === 0; })());
var candidateOptions = searched(result, { facts: facts });
candidateOptions.candidates['nextrade-live|2067'] = [{ bill_id: 'b-1', bill_number: 'KR-5501', vendor: 'Kronos' }];
candidateOptions.candidates['nextrade-live|2070'] = [{ bill_id: 'b-2', bill_number: 'KR-5502' }];
var withCand = M.inboundBillWorkItems(result, candidateOptions);
var c67 = withCand.items.filter(function (x) { return x.receipt.id === '2067'; })[0];
check('with a complete authorized search and no candidate bill the state is bill_missing', out.items.every(function (x) { return x.state === 'bill_missing'; }) && out.totals.missing === 3 && out.totals.not_linked === 0);
check('a load with an entered-but-unlinked bill says so and names it: state bill_not_linked', !!c67 && c67.state === 'bill_not_linked' && /bill not linked to this load/.test(c67.title) && /KR-5501 \(Kronos\)/.test(c67.issue) && !/No bill for it was found/.test(c67.issue) && c67.candidate_bills.length === 1 && withCand.totals.not_linked === 1 && withCand.totals.missing === 2, c67);
check('a candidate bill never becomes coverage: pounds and estimate are unchanged', c67.weight_lb === 4000 && c67.estimate_cents === 8000 && withCand.totals.estimate_cents === out.totals.estimate_cents);
check('a candidate on a fully covered load adds nothing', withCand.items.length === 3 && withCand.items.every(function (x) { return x.receipt.id !== '2070'; }));
check('one item per load, with a key that does not change from one run to the next', (function () { var k = {}; var again = M.inboundBillWorkItems(result, options); return out.items.every(function (x) { var dup = k[x.key]; k[x.key] = 1; return !dup; }) && JSON.stringify(again.items.map(function (x) { return x.key; })) === JSON.stringify(out.items.map(function (x) { return x.key; })); })());
check('priority is high where stock is already inside a shipped order', out.items[0].priority === 'high' && out.items[1].priority === 'high' && out.items[2].priority === 'normal');
check('a load with no stored date is still listed and says so', (function () { var input = { receipts: [row(3001, [share(9, 100, 'inventory')])] }; var r = M.inboundBillWorkItems(input, searched(input)); return r.items.length === 1 && /receipt date not known/.test(r.items[0].issue); })());
check('nothing in -> nothing out, no error', (function () { var r = M.inboundBillWorkItems(null); return r.items.length === 0 && r.backfill.length === 0 && r.skipped.length === 0 && r.totals.loads === 0; })());
check('the input is not changed', JSON.stringify({ result: result, options: options }) === before);
check('the feed task row is for the people who manage bills', M.INBOUND_BILL_FEED_TASK.key === 'inbound_bill_missing' && M.INBOUND_BILL_FEED_TASK.job === 'Bills' && JSON.stringify(M.INBOUND_BILL_FEED_TASK.needs[1]) === '["bills.manage"]');
check('pure: no import, no fetch, no database, no write', !/\bimport\b|require\(|fetch\(|supabase|(?<!Array)\.from\(|\.insert\(|\.update\(|\.delete\(/.test(src));

function regression(label, fn) {
  try { fn(); check(label, true); } catch (error) { check(label, false, error.stack); }
}
function stock(id, weight, extra) { return Object.assign({ id: id, weight: weight, unit: 'W', is_scan_out: 0, out_count: 0 }, extra || {}); }
function sold(id, weight, extra) { return stock(id, weight, Object.assign({ is_scan_out: 1, out_count: 1, out_order_id: 'o-1', out_release_number: '1002-1159',
  out_status: 'shipped', out_shipped_date: '2026-06-20', out_in_house: 0, out_draft: 0 }, extra || {})); }
function receipt(logs, extra) { return Object.assign({ id: 'r-1', source: 'nextrade-live', state: 'present', read_complete: true, is_draf: 0, warehouse: { name: 'USA' }, logs: logs }, extra || {}); }
function allocation(extra) { return Object.assign({ id: 'a-1', source: 'nextrade-live', receipt_id: 'r-1', bill_id: 'b-1', bill_line_id: 'l-1',
  component: 'inbound_trucking', currency: 'USD', amount_cents: 2500, covered_weight_lb: 1000,
  coverage_kind: 'full_receipt', approved: true, bill_status: 'validated' }, extra || {}); }
function compute(r, allocations, extra) { return engine.buildProfitabilityInboundCosts(Object.assign({ receipts: [r], allocations: allocations || [] }, extra || {})); }
function cannotAssess(output, reason) {
  assert.equal(output.items.length, 0); assert.equal(output.backfill.length, 0); assert.equal(output.totals.loads, 0);
  assert.equal(output.totals.missing, 0); assert.equal(output.totals.estimate_cents, 0);
  assert.equal(output.skipped.length, 1); assert.equal(output.skipped[0].state, 'cannot_assess');
  if (reason) { assert.equal(output.skipped[0].reason, reason); }
}

[
  ['draft receipt with numeric estimates', { is_draf: 1 }, 'draft_or_unknown_receipt'],
  ['unknown draft flag with numeric estimates', { is_draf: null }, 'draft_or_unknown_receipt'],
  ['absent draft flag with numeric estimates', { is_draf: undefined }, 'draft_or_unknown_receipt'],
  ['non-present receipt with numeric estimates', { state: 'missing' }, 'receipt_not_present'],
  ['unknown receipt state with numeric estimates', { state: 'unknown' }, 'receipt_not_present'],
  ['incomplete receipt read', { read_complete: false }, 'incomplete_receipt_read']
].forEach(function (test) {
  regression('engine: ' + test[0] + ' is cannot_assess', function () {
    var input = compute(receipt([sold('p-1', 1000)], test[1]));
    if (test[1].read_complete !== false) { assert.equal(input.receipts[0].remaining_estimate_cents, 2000); }
    cannotAssess(M.inboundBillWorkItems(input, searched(input)), test[2]);
  });
});
regression('engine: missing logs and unknown scan weights are cannot_assess', function () {
  [[], [stock('p-1', null)], [stock('p-1', 0)], [stock('p-1', 'unknown')]].forEach(function (logs) {
    var input = compute(receipt(logs)); cannotAssess(M.inboundBillWorkItems(input, searched(input)));
  });
});
regression('synthetic: omitted weight completeness and undefined estimates fail closed', function () {
  [{ weight_complete: undefined }, { weight_complete: false }, { remaining_estimate_cents: undefined }, { remaining_estimate_weight_lb: NaN }, { state: undefined }].forEach(function (extra) {
    var input = { receipts: [row('r-1', [share('p-1', 1000, 'sold')], extra)] };
    cannotAssess(M.inboundBillWorkItems(input, searched(input)));
  });
});
regression('synthetic: unknown share evidence is not converted to zero', function () {
  [{ remaining_estimate_cents: null }, { remaining_estimate_weight_lb: undefined }, { source_scanned_weight_lb: null }, { exempt: undefined }].forEach(function (extra) {
    var input = { receipts: [row('r-1', [share('p-1', 1000, 'sold', extra)])] };
    cannotAssess(M.inboundBillWorkItems(input, searched(input)), 'incomplete_receipt_evidence');
  });
});
regression('engine: stripped flags or allocation evidence cannot establish bill absence', function () {
  ['flags', 'allocations'].forEach(function (field) {
    var input = compute(receipt([sold('p-1', 1000)]));
    delete input.receipts[0][field];
    cannotAssess(M.inboundBillWorkItems(input, searched(input)), 'incomplete_receipt_evidence');
  });
  var input = compute(receipt([sold('p-1', 1000)]));
  delete input.receipts[0].shares[0].flags;
  cannotAssess(M.inboundBillWorkItems(input, searched(input)), 'incomplete_receipt_evidence');
});
regression('engine: conflicting receipt or scan identities cannot establish bill absence', function () {
  var conflicts = [
    [receipt([stock('p-1', 1000)]), receipt([stock('p-1', 2000)])],
    [receipt([stock('p-1', 1000), stock('p-1', 1000, { out_count: 1 })])]
  ];
  conflicts.forEach(function (receipts) {
    var input = engine.buildProfitabilityInboundCosts({ receipts: receipts });
    cannotAssess(M.inboundBillWorkItems(input, searched(input)));
  });
});
regression('engine: pre-June unknown evidence remains cannot_assess instead of disappearing', function () {
  var input = compute(receipt([sold('p-1', 1000)], { is_draf: 1 }));
  cannotAssess(M.inboundBillWorkItems(input, searched(input, { facts: { 'nextrade-live|r-1': { date: '2026-05-20' } } })), 'draft_or_unknown_receipt');
});
var valid = compute(receipt([sold('p-1', 1000)]));
[
  ['no candidate input', {}, 'candidate_search_not_authorized'],
  ['empty candidates alone', { candidates: { 'nextrade-live|r-1': [] } }, 'candidate_search_not_authorized'],
  ['complete but unauthorized search', { candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': { complete: true, authorized: false } } }, 'candidate_search_not_authorized'],
  ['missing explicit result array', { candidate_search: { 'nextrade-live|r-1': { complete: true, authorized: true } } }, 'candidate_search_not_supplied'],
  ['other-source attestation', { candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'other-source|r-1': { complete: true, authorized: true } } }, 'candidate_search_not_authorized'],
  ['malformed candidates are not absence', { candidates: { 'nextrade-live|r-1': [{ vendor: 'Trucker' }] }, candidate_search: { 'nextrade-live|r-1': { complete: true, authorized: true } } }, 'invalid_candidate_evidence'],
  ['unauthorized positive candidate', { candidates: { 'nextrade-live|r-1': [{ bill_id: 'b-1' }] }, candidate_search: { 'nextrade-live|r-1': { complete: true, authorized: false } } }, 'candidate_search_not_authorized']
].forEach(function (test) {
  regression(test[0] + ' is cannot_assess', function () { cannotAssess(M.inboundBillWorkItems(valid, test[1]), test[2]); });
});
regression('engine: complete authorized empty search proves bill_missing', function () {
  var output = M.inboundBillWorkItems(valid, searched(valid));
  assert.equal(output.items.length, 1); assert.equal(output.items[0].state, 'bill_missing');
  assert.match(output.items[0].issue, /complete authorized candidate search/);
});
regression('engine: authorized candidates need not be exhaustive and never become coverage', function () {
  var options = searched(valid);
  options.candidates['nextrade-live|r-1'] = [{ bill_id: 'b-2', bill_number: 'B-2', vendor: 'Trucker' }];
  options.candidate_search['nextrade-live|r-1'].complete = false;
  var output = M.inboundBillWorkItems(valid, options);
  assert.equal(output.items[0].state, 'bill_not_linked'); assert.equal(output.items[0].weight_lb, 1000);
  assert.equal(output.items[0].estimate_cents, 2000); assert.equal(output.totals.missing, 0);
});
regression('engine: full unreviewed coverage is Bills review, never a missing bill or estimate', function () {
  var input = compute(receipt([sold('p-1', 1000)]), [allocation({ bill_status: 'unreviewed' })]);
  assert.equal(input.receipts[0].remaining_estimate_cents, 0); assert.equal(input.receipts[0].unreviewed_cents, 2500);
  assert(input.receipts[0].flags.includes('unreviewed_bill'));
  var output = M.inboundBillWorkItems(input);
  assert.equal(output.items.length, 0); assert.equal(output.backfill.length, 0); assert.equal(output.skipped.length, 0);
  assert.equal(output.totals.missing, 0); assert.equal(output.totals.weight_lb, 0);
});
regression('engine: partial unreviewed coverage only exposes truly uncovered pounds', function () {
  var input = compute(receipt([sold('p-1', 1000)]), [allocation({ bill_status: 'unreviewed', covered_weight_lb: 600, coverage_kind: 'partial_weight' })]);
  var output = M.inboundBillWorkItems(input, searched(input));
  assert.equal(output.items[0].weight_lb, 400); assert.equal(output.items[0].estimate_cents, 800);
  assert.equal(output.items[0].state, 'bill_missing'); assert.match(output.items[0].title, /covers only part/);
});
regression('engine: rejected or unapproved bill evidence requires review, never bill_missing', function () {
  [{ approved: false }, { bill_status: 'pending' }, { bill_status: 'disputed' }, { covered_weight_lb: 2000 }].forEach(function (extra) {
    var input = compute(receipt([sold('p-1', 1000)]), [allocation(extra)]);
    cannotAssess(M.inboundBillWorkItems(input, searched(input)));
  });
});
regression('engine: unknown outbound disposition does not imply an unreadable receipt', function () {
  var input = compute(receipt([stock('p-1', 1000, { out_count: null })]));
  var output = M.inboundBillWorkItems(input, searched(input));
  assert.equal(output.items.length, 1); assert.equal(output.items[0].sold_weight_lb, 0);
  assert.equal(output.items[0].state, 'bill_missing');
});
regression('engine: Canada and 1001/1003 pounds never enter daily totals or backfill', function () {
  var input = engine.buildProfitabilityInboundCosts({ receipts: [
    receipt([sold('p-1', 1000)], { id: 'ca', warehouse: { country: 'Canada' } }),
    receipt([sold('p-2', 500, { out_release_number: '1001-1' }), sold('p-3', 700, { out_release_number: '1003-1' }), sold('p-4', 300)], { id: 'mixed' })
  ] });
  var output = M.inboundBillWorkItems(input, searched(input));
  assert.equal(output.items.length, 1); assert.equal(output.items[0].receipt.id, 'mixed');
  assert.equal(output.totals.weight_lb, 300); assert.equal(output.totals.sold_weight_lb, 300); assert.equal(output.totals.estimate_cents, 600);
  assert.deepEqual(output.items[0].releases, ['1002-1159']);
  var old = M.inboundBillWorkItems(input, searched(input, { facts: { 'nextrade-live|ca': { date: '2026-05-01' }, 'nextrade-live|mixed': { date: '2026-05-01' } } }));
  assert.equal(old.items.length, 0); assert.equal(old.backfill.length, 1); assert.equal(old.backfill[0].weight_lb, 300);
  assert.equal(old.totals.weight_lb, 0);
});
regression('engine: partial-load description excludes exempt pounds from its denominator', function () {
  var input = compute(receipt([sold('p-1', 1000), sold('p-2', 1000, { out_release_number: '1001-1' })]),
    [allocation({ covered_weight_lb: 1000, coverage_kind: 'partial_weight' })]);
  var output = M.inboundBillWorkItems(input, searched(input));
  assert.equal(output.items[0].weight_lb, 500); assert.match(output.items[0].issue, /500 lb of 1,000 lb/);
});
regression('engine: pre-June sold stock is backfilled even when cents round to zero', function () {
  var input = compute(receipt([sold('p-1', 0.001)]));
  var output = M.inboundBillWorkItems(input, searched(input, { facts: { 'nextrade-live|r-1': { date: '2026-05-01' } } }));
  assert.equal(output.items.length, 0); assert.equal(output.backfill.length, 1);
  assert.equal(output.backfill[0].sold_weight_lb, 0.001); assert.equal(output.backfill[0].sold_estimate_cents, 0);
});
regression('engine: duplicate loads emit one item and conflicting copies fail closed', function () {
  var input = { receipts: [valid.receipts[0], JSON.parse(JSON.stringify(valid.receipts[0]))] };
  var output = M.inboundBillWorkItems(input, searched(input));
  assert.equal(output.items.length, 1); assert.equal(output.totals.weight_lb, 1000);
  input.receipts[1].state = 'unknown';
  cannotAssess(M.inboundBillWorkItems(input, searched(input)), 'conflicting_receipt_identity');
});
regression('engine: source namespaces stay distinct and shuffled input keeps ordering', function () {
  var other = compute(receipt([sold('p-1', 1000)], { source: 'other-source' }));
  var input = { receipts: [valid.receipts[0], other.receipts[0]] };
  var options = searched(input); var output = M.inboundBillWorkItems(input, options);
  assert.equal(output.items.length, 2); assert.notEqual(output.items[0].key, output.items[1].key);
  assert.deepEqual(M.inboundBillWorkItems({ receipts: input.receipts.slice().reverse() }, options), output);
});
regression('engine: frozen evidence and caller target remain unchanged', function () {
  function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
  var input = freeze(compute(receipt([sold('p-1', 1000)])));
  var options = freeze(searched(input, { target: { kind: 'acct', sub: 'review' } }));
  var before = JSON.stringify({ input: input, options: options });
  var output = M.inboundBillWorkItems(input, options);
  assert.equal(JSON.stringify({ input: input, options: options }), before);
  assert.deepEqual(output.items[0].target, { kind: 'acct', sub: 'review' });
});
// Follow-up to 6281c663: a readable load with uncovered pounds and no reference-matched bill is a named review task.
[
  ['authorized but incomplete search', { complete: false, authorized: true }],
  ['authorized but unknown completeness', { authorized: true }],
  ['truthy completeness is not attestation', { complete: 'true', authorized: true }]
].forEach(function (test) {
  regression('review: ' + test[0] + ' gives a named bill_review task, never bill_missing', function () {
    var output = M.inboundBillWorkItems(valid, { candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': test[1] },
      facts: { 'nextrade-live|r-1': { date: '2026-06-20', reference: 'REF-77', bonded: false } } });
    assert.equal(output.skipped.length, 0); assert.equal(output.items.length, 1);
    var item = output.items[0];
    assert.equal(item.state, 'bill_review'); assert.equal(item.priority, 'high'); assert.equal(item.stuck, true);
    assert.equal(item.title, 'Load r-1 (ref REF-77) - no trucking bill linked');
    assert.deepEqual(item.candidate_bills, []);
    assert.deepEqual(output.totals, { loads: 1, weight_lb: 1000, estimate_cents: 2000, sold_weight_lb: 1000, sold_estimate_cents: 2000, missing: 0, not_linked: 0, review: 1 });
    assert.match(item.issue, /^Load r-1 \(ref REF-77\) - received 2026-06-20, non-bonded: 1,000 lb has no trucking bill linked\. Profit is using the estimate \(\$20\.00\) instead\./);
    assert.match(item.issue, /No bill carrying this load's references was found among the entered bills\. That is not proof that none exists/);
    assert.match(item.issue, /\$20\.00 of the estimate is already inside shipped order 1002-1159\.$/);
    assert(!/complete authorized candidate search|no bill exists|is missing/i.test(item.issue + item.issue_plain + item.title + item.steps.join(' ') + item.todo));
    assert.equal(item.todo, 'Find or enter the trucking bill for load r-1 (reference REF-77).');
    assert.equal(item.steps.length, 4); assert.match(item.steps[1], /reference REF-77/);
  });
});
regression('review: issue_plain carries no dollars and no release number, in every state', function () {
  var facts = { 'nextrade-live|r-1': { date: '2026-06-20', reference: 'REF-77' } };
  [{ candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } },
    { candidates: { 'nextrade-live|r-1': [{ bill_id: 'b-9', bill_number: 'TRK-9', vendor: 'Trucker' }] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } },
    searched(valid)].forEach(function (o) {
    var item = M.inboundBillWorkItems(valid, Object.assign({ facts: facts }, o)).items[0];
    assert.equal(typeof item.issue_plain, 'string'); assert(item.issue_plain.length > 40);
    assert(!/\$|estimate|1002-1159|profit/i.test(item.issue_plain), item.issue_plain);
    assert.match(item.issue_plain, /1,000 lb has no trucking bill linked\./); assert.match(item.issue_plain, /Some of it has already shipped to customers\.$/);
    assert(!/\$|1002-1159/.test(item.title + item.detail + item.todo + item.steps.join(' ')));
  });
  var unsold = compute(receipt([stock('p-1', 1000)]));
  var plain = M.inboundBillWorkItems(unsold, { facts: facts, candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } }).items[0];
  assert.equal(plain.priority, 'normal'); assert.equal(plain.stuck, false); assert.match(plain.issue_plain, /None of it has shipped yet\.$/);
});
regression('review: unreadable, draft, exempt and fully covered loads still never become review tasks', function () {
  var open = function (input, facts) { return M.inboundBillWorkItems(input, { facts: facts || {}, candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } }); };
  var draft = open(compute(receipt([sold('p-1', 1000)], { is_draf: 1 })));
  assert.equal(draft.items.length + draft.backfill.length, 0); assert.equal(draft.skipped[0].state, 'cannot_assess');
  var unread = open(compute(receipt([sold('p-1', 1000)], { read_complete: false })));
  assert.equal(unread.items.length, 0); assert.equal(unread.skipped[0].reason, 'incomplete_receipt_read');
  var canada = open(compute(receipt([sold('p-1', 1000)], { warehouse: { name: 'Canada' } })));
  assert.equal(canada.items.length + canada.backfill.length + canada.skipped.length, 0);
  var exempt = open(compute(receipt([sold('p-1', 1000, { out_release_number: '1003-22' })])));
  assert.equal(exempt.items.length + exempt.backfill.length + exempt.skipped.length, 0);
  var covered = open(compute(receipt([sold('p-1', 1000)]), [allocation()]));
  assert.equal(covered.items.length + covered.backfill.length, 0);
});
regression('review: an older load with sold stock goes to backfill, an older unsold load is left out, and totals count daily work only', function () {
  var old = { 'nextrade-live|r-1': { date: '2026-05-20' } };
  var o = { facts: old, candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } };
  var soldOld = M.inboundBillWorkItems(valid, o);
  assert.equal(soldOld.items.length, 0); assert.equal(soldOld.backfill.length, 1); assert.equal(soldOld.backfill[0].state, 'bill_review');
  assert.equal(soldOld.backfill[0].key, 'inbound_bill_backfill:nextrade-live:r-1'); assert.equal(soldOld.totals.review, 0); assert.equal(soldOld.totals.loads, 0);
  var unsoldOld = M.inboundBillWorkItems(compute(receipt([stock('p-1', 1000)])), o);
  assert.equal(unsoldOld.items.length + unsoldOld.backfill.length + unsoldOld.skipped.length, 0);
});
regression('review: a candidate still wins over review, and partial cover says so without claiming a bill is missing', function () {
  var o = { candidates: { 'nextrade-live|r-1': [{ bill_id: 'b-9', bill_number: 'TRK-9' }] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } };
  assert.equal(M.inboundBillWorkItems(valid, o).items[0].state, 'bill_not_linked');
  var part = compute(receipt([sold('p-1', 1000)]), [allocation({ covered_weight_lb: 600, amount_cents: 7500, coverage_kind: 'partial_weight' })]);
  var out = M.inboundBillWorkItems(part, { candidates: { 'nextrade-live|r-1': [] }, candidate_search: { 'nextrade-live|r-1': { authorized: true } } });
  if (out.items.length) { assert.equal(out.items[0].state, 'bill_review'); assert.equal(out.items[0].title, 'Load r-1 - bill covers only part'); assert.equal(out.items[0].weight_lb, 400); }
  else { assert.equal(out.skipped.length, 1); }
});
regression('review: plain words exist for every cannot-assess reason the server sends', function () {
  ['receipt_not_ready', 'receipt_hash_unverified', 'receipt_identity_unverified', 'receipt_date_unverified', 'coverage_evidence_unavailable',
    'coverage_evidence_unverified', 'incomplete_candidate_search', 'something_new'].forEach(function (reason) {
    var words = M.cannotAssessWords(reason); assert.equal(typeof words, 'string'); assert(words.length > 10); assert(!/_/.test(words));
  });
});
console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exitCode = 1; }
}
main().catch(function (error) { console.error(error); process.exitCode = 1; });
