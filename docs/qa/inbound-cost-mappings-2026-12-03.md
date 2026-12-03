# Receipt Costing, RTM And NextTrade Candidate QA

## Current Candidate - December 3, 16:01 UTC

Final local gate: **37/37 suites PASS, source unchanged throughout**. Fingerprint:
`490c72f79cd10c20d5a154b523bd2b6acacfce3d353cc69985005a89253041b0`.
Command: `D:/NODE.JS/node.exe scripts/test-pnl-receipt-release.cjs`.
Artifacts: `C:/Users/KTCIN/AppData/Local/Temp/pnl-receipt-release-We9VLe`.
The exact candidate production build exited0,117pages. Existing metadata and
Browserslist warnings remain; no dependency churn was introduced to hide them.

Work Feed is now integrated and locally accepted: actual server26/route27,
helper60, client30, lifecycle38, team regression PASS. Independent reviewer
reran113 server/route/helper checks,30client,30actual-browser and3 extra
route-to-client reproductions. All three review blockers are closed: scope
invalidation clears old evidence/editor/resolutions; incomplete reads cannot
resolve; the team selector cannot discard an open allocation draft. Ordinary
same-scope outages retain stale permitted work, not a false resolved status.

Actual-component browser results (synthetic fixtures, not live acceptance):
mapping32, order-evidence43, receipt-cost drilldown20, NT exact matching12,
Work Feed30 and limited-history report7 all passed at applicable desktop/mobile
sizes. Parent reran the20 drilldown checks after the final freeze, inspected
the320px mapping layout, and observed no external requests/runtime errors.
Latest artifacts: `Temp/inbound-drilldown-ui-DdP0Nx`,
`Temp/work-feed-inbound-ui-ACyQJD` and independent `work-feed-inbound-ui-wvxJsT`.

The preceding combined run36/37 failed only because the cash-route harness
mock omitted new real exports from profitability-window. The harness now uses
the real module and wraps only its projectForWindow spy;48/48 route tests pass.
Do not use the failed run (`pnl-receipt-release-at5rRU`) as release evidence.

Real PostgreSQL16.13 concurrent-writer tests4/4 also pass in the final37-suite
run. Fresh localhost cluster only, stopped after execution; no hosted writes.
Claude's revised warehouse PHP/MariaDB checks and71standalone tests PASS within
read-only CLI scope. Hub refresh selects at most5orders and calls warehouse once
per order; failures/truncation remain explicitly unconfirmed. The actual HTTPS
route and web resource limits still require approved staging installation.

**Remaining activation gates:** named new mapping/NT schema installation;
warehouse order_ids fix-staging install/HTTPS acceptance and separately approved
live installation; installed/live Hub acceptance of saved mappings and both
reports. Receipt costing remains OFF. No production release is claimed.
True original/as-of estimates remain a separate package; the visible baseline
is reconstructed, not an original snapshot. The older open-gate list below is
retained as history and is superseded by this status.

### Prior Candidate Record - 15:39 UTC

History-policy correction: the previously proposed full-history costing with
redacted bill details is NOT approved. Claude cited Max's final KB instruction:
limited users' numbers must use only their permitted window. Preserve the new
receipt loader's strict floor and add a visible limited-history notice; the
362.50/400.00 difference is intentional under that policy. Do not ship a hidden
full-history bypass without Max's explicit exception. Prior test results below
predate this correction and the in-progress Work Feed/request-sizing changes.

Local isolated implementation on ABN `9c4df337`. **Not deployed, no hosted SQL
installed, no warehouse extension installed, no financial records changed.**
The receipt-report flag `PNL_INBOUND_RECEIPT_COSTS` remains OFF unless explicitly
set to `yes`; no environment settings were changed. GitHub main and Vercel READY
production independently rechecked at15:28 UTC: still ABN.

### Implemented Locally

- Append-only, authorized bill-line/receipt mappings with global capacity and
  revision checks; current evidence is rechecked before use.
- Manual mapping editor and explicit order-evidence refresh, invoice/bill links,
  partial coverage, stale/failed saves, payroll and history boundaries.
- Complete order discovery and saved proof replay, rejecting ambiguous links,
  omitted reverse membership, stale or conflicting snapshots and changed orders.
- Shared receipt-cost projection in both reports before invoice-date filtering.
  Original scan-in pounds determine costs; invoice pounds only split the fixed
  order cost between product lines. Bills replace covered estimates.
- Sold/stock/RTM conservation, including unpaid and provisional bills, multiple
  receipts, cross-month sales and saved exclusions. Costing never grants payment
  permission; validated-only new wires remain enforced.
- Drilldowns show validated, unreviewed and estimated parts, formulas and exact
  bill links. The old baseline is labelled reconstructed under current rules,
  not a frozen original estimate.
- NextTrade exact bill-line matching integrated from Claude's isolated candidate,
  correcting screen/report eligibility disagreement, disputed matches leaving
  the action queue, payroll mutation scope and overly broad missing-table errors.
  Unrelated bank provenance changes were not imported.
- Missing-bill helper now distinguishes cannot-assess from missing evidence.
  Work Feed server/UI integration is in progress, not accepted or live.

### Accepted Checks Before The History Correction

`D:/NODE.JS/node.exe scripts/test-pnl-receipt-release.cjs`: **31/31 suites PASS**,
source fingerprint stable: `17f50bdce871aa7f769557a26e14b0340650a7f59b5221a4b954157f29674f2b`.
Logs and exact command statuses: `C:/Users/KTCIN/AppData/Local/Temp/pnl-receipt-release-ewf85c`.
This is the pre-history-correction candidate, not certification of subsequent edits.

Key results: engine60; mapping evidence16; mapping route67; mapping SQL26;
mapping view12; order parser38; order server23; order route40; order SQL40;
projection27; activation loader14; actual assembler/source/engine integration25;
Work Feed helper60; cash route48; cash engine56; NT exact19/server29/SQL18;
existing CNF, sales selection, KTC-priority, RTM and order-cost suites all passed.

Actual-component browser checks at1440/390/320 pixels, fixtures only:

| Surface | Checks | Evidence directory in local Temp |
| --- | ---: | --- |
| Combined mapping editor |32/32|`inbound-mapping-ui-ufNcFb`|
| Order-evidence panel |32/32|`inbound-order-ui-0a55bf`|
| Receipt-cost drilldown |20/20|`inbound-drilldown-ui-N2vQ0A`|

Zero external requests and browser errors in these runs. Parent inspected the
320px mapping and cost-drilldown screenshots. NT matching UI also passed in the
isolated worker (`nt-exact-cost-ui-HmyynX`); final combined recheck remains required.
Production build exited0 with117 pages. Existing metadata/Browserslist warnings
remain; a build does not establish installed/live workflow acceptance.

### Findings Fixed During Integration

- A fully conserved inbound bill still left overhead unknown because the expense
  row retained an unresolved-remainder explanation. Only exact, nonconflicting
  receipt-backed sold plus stock coverage clears that reason. Extra bill lines,
  in-house removals, disputed sources and currency mismatches remain unresolved.
- Updated the source-detail explanations as well as the total; stale warnings
  must not contradict the arithmetic.
- An optional-table detector swallowed permission/time-out errors naming the
  table. Only actual missing-relation codes now allow the legacy fallback.
  Route fixtures explicitly cover installed/absent/denied/error cases.
- Saved warehouse proof replay now validates the full current receipt membership
  and hashes; stored usable flags alone are not trusted. Raw DB errors stay out
  of user responses. Order-proof SQL checks identities and service-only grants.

### Current Open Release Gates

1. **History policy:** a June sale using a May bill costs362.50 unrestricted but
   400.00 for a June-limited viewer. Preserve the strict restricted-evidence rule,
   add a limited-history notice and test that no older bill detail leaks. A
   same-total/full-history exception is NOT approved; only Max can change that.
2. Complete Work Feed route/editor integration, honest candidate coverage and
   resolution behavior. Failed/partial/skipped evidence cannot mean resolved.
3. Re-freeze source, rerun regression/build/browser acceptance after these edits.
4. Hosted SQL installation approval remains open. Actual local PostgreSQL16.13
   concurrent-writer checks now PASS4/4: same-revision rejection, cross-line
   receipt-capacity rejection, valid60/40 split, rollback without partial history.
   Source bills/receipts remain unchanged. Evidence in Temp:
   `pnl-inbound-concurrency-GY2PIY`; new synthetic localhost cluster stopped at
   exit. No paid test resource or hosted database used.
5. Claude owns read-only review of the optional warehouse `order_ids` extension
   in `.codex-warehouse-order-cost-feed`, then named staging-install approval and
   HTTPS acceptance. Claude's read-only PHP/MariaDB run and revised null-selector
   check pass; HTTP middleware/web limits remain unverified. The older
   eight-field pallet link is already live;
   this new discovery endpoint is not.
6. Single-queue release and signed-in live verification only after applicable
   installation gates. Frozen/as-of estimate history remains a separate missing
   deliverable. Never call this complete or tax-ready based on local tests.

## Earlier Foundation Record - Superseded Where Updated Above

December 3, 2026. Local Package 3 work on ABN `9c4df337`, in the isolated
`codex/pnl-receipt-costing` worktree. Not installed, committed or deployed.
ABN remains the last live-verified production release.

## Implemented

- Explicit bill-line splits conserve source cents across receipts. A missing,
  excluded or inaccessible receipt never transfers its reserved cost to another.
- The new server loader uses authorized bills and stored warehouse receipt
  versions. It does not claim those versions constitute a fresh warehouse read
  or complete receipt population.
- Allocation approvals preserve the original scan-in basis: pallet identity,
  scan-in pounds and warehouse. Normal subsequent scan-outs change attribution
  without invalidating that basis. Changed weights, membership, warehouse or bill
  evidence invalidate the relevant approval until reviewed again.
- Eligible pending bills provide provisional cost evidence. Validation changes
  the evidence status, not the amount or allocation approval. This grants no
  payment permission; ABN's validated-only new-wire rule stays intact.
- The authorized list/save API checks profitability, bill and weight-check
  permissions, current payroll visibility, history floor and configured source.
  Save resolves supplied bill-line IDs again through the filtered connection.
  Hidden rows produce no save RPC. Responses identify their history/payroll scope.
- Saves append immutable replacement versions. Retirement appends an empty
  replacement; it never deletes an old mapping or any accounting/warehouse data.
- The local PostgreSQL function checks current bill snapshots, latest receipt
  versions/hashes, authoritative line cents and all-current-mapping weight capacity.
  A transaction lock serializes mapping writes; expected revision rejects stale
  editing screens. Source changes require retirement first.
- Partial reads and unverified save confirmations fail explicitly. An uncertain
  response does not automatically retry a possibly completed save.

## Exact Scope

- `src/lib/profitability-inbound-costs.js`
- `src/lib/profitability-inbound-mappings-server.js`
- `src/app/api/accounting/inbound-cost-mappings/route.js`
- `supabase/migrations/20261203133221_pnl_inbound_cost_mappings.sql`
- The four `scripts/test-profitability-inbound-*.cjs` files named below.

The Supabase CLI generated the migration locally. It also wrote an unrelated
`supabase/.temp/cli-latest` cache marker; exclude that marker from any commit.
No database was linked, pushed, migrated or contacted for these checks.

## Independently Rerun Tests

Commands run with `D:/NODE.JS/node.exe` from this worktree:

| Command | Result |
| --- | --- |
| `scripts/test-profitability-inbound-costs.cjs` | 60/60 |
| `scripts/test-profitability-inbound-mappings.cjs` | 16/16 |
| `scripts/test-profitability-inbound-mappings-route.cjs` | 67/67 |
| `scripts/test-profitability-inbound-mappings-sql.cjs` | 26/26 groups |
| `__tests__/test-pallet-link-feed.js` | 10/10 |
| `scripts/test-profitability-rtm-overlap.js` | 21/21 |

SQL tests execute the actual migration and functions in disposable, synthetic
PGlite. They exercise actual JS/SQL snapshot parity, CAS, source switching,
partial/cross-line capacity, retirement, failed-insert rollback, immutability,
browser/service grants, missing payroll prerequisites and forbidden source writes.
Route tests execute the actual handler and loader with synthetic dependencies,
including 251-row pagination and an interrupted second page. No real bill was
validated, paid, categorized or modified.

The first sandbox build encountered `EPERM` while creating a `.next` output
directory. Authorized local reruns compiled and generated all 117 pages using
synthetic process-only credentials. The final exact-source rebuild after the
last API response-scope change also passed (exit 0).
Existing Browserslist age and metadata viewport/themeColor warnings are not new
mapping failures. A build is not live workflow acceptance.

Reviewed source SHA-256 fingerprints:

| File | SHA-256 |
| --- | --- |
| `profitability-inbound-costs.js` | `0e9c2d42512036ab8dffa2ab63e800928b875e216994818f36211ecaf01abb25` |
| `profitability-inbound-mappings-server.js` | `e4dc7f404ec1e53e94cb635417e0d5998a4109fedeb820e896229d1ac2e85969` |
| `inbound-cost-mappings/route.js` | `1e98664a0250e6dde864870085fd3013435aa6ab8f2c00c9af565f168324ce09` |
| `20261203133221_pnl_inbound_cost_mappings.sql` | `e0134a37595982a60413a35ae9fd99f9b2e2af372dc7d0dd15d4f15864181175` |

## Remaining Release Gates

1. Build the mapping/review interface, bill/receipt links and manual refresh.
   Show provisional, current, stale, partial and unmapped states clearly.
2. Establish authorized receipt/bill search completeness. Stored receipt rows
   alone cannot establish that a bill is missing or a whole order is covered.
3. Integrate costs into both reports, retaining fallback estimates only for
   uncovered components and preserving stock, in-house and unresolved shares.
   Feed the same evidence into RTM/expense deduplication, not a second deduction.
4. Preserve genuine original estimate versions and label reconstructed older
   estimates honestly. No historical estimate snapshot exists merely because
   this mapping history exists.
5. Review the complete candidate and install only the specifically approved SQL
   on the designated test database first. Verify existing bill/receipt schema,
   users and `hub_private.bill_is_payroll` permissions. Do not run an unrelated
   pending migration queue. No production SQL approval is implied here.
6. Test actual concurrent database writers, report totals and UI navigation on
   that installed test environment, then use the single coordinated release queue
   and perform scoped live read-only acceptance.

The transaction lock covers this mapping function's writers, not the warehouse
importer. A later warehouse version can make saved evidence stale; the loader
must continue rechecking it. PGlite lock/CAS tests do not replace a real
multi-connection concurrency test. No UI, live database or production mapping
workflow has passed acceptance yet.

For a problematic rollout, disable the new integration and preserve all saved
history. Never drop the evidence tables or restore old financial data to undo a
reporting-only release. Unrelated NT exact-match and Work Feed candidates retain
the concrete holds in the canonical Claude feedback file.
