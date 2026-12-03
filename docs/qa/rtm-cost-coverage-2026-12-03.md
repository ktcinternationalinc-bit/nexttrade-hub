# RTM Cost Coverage - Package 2 Candidate QA

Status: implemented and independently verified locally; live acceptance pending.
No deployment, migration, bill validation, payment or other financial-data write.

## December 3 Review Corrections

Claude correctly identified two pre-release defects. Funded unsold supplier goods
must not be Professional Fees. Separate `inventory_funding_cents` now reserves
the verified remaining purchase portions once, outside sold order costs and
operating expenses. Source quantities/line IDs come from the valid KTC or selected
NT cost allocation, with mixed/conflicting/hidden evidence kept unresolved.
An explicitly goods-only bill without quantities can establish goods funding,
but is labeled `goods_classification_review`, never proof of physical stock.
Bare vendor/release matches and purchase-average references do not establish stock.
The real source tests now assert this rule; their prior contrary assertions were
wrong and have been corrected, not discarded. Cash and sold order costs are unchanged.

Funding reservations now consume budgets by bank posting date (transaction date
fallback), then source ID for same-day ties. Changing the IDs cannot move a fee
between June and July. Dedicated tests pin separate/combined period results.
Focused results after corrections: source 27/27; overlap 21/21; route 47/47.
The two route expectations corrected after Claude's review concern a purchase of
1,000 lb and sale of 800 lb, not the separate itemized-fee fixture. They now assert
$200 of remaining stock funding explicitly. The separate $200 inspection-fee
test retains its existing pending/validated expectations and passes unchanged.
An independent read-only review also passed partial payments ($250/$700 against
$1,000 purchased/$400 sold), NT shared-line allocation and funding-order/privacy
checks. No files or live data were changed by that reviewer.

Max clarified that only validated bills may be payable in new wires. Pending
allocation handling in this report is a historical safety net, not permission to
pay. Unvalidated linked bills now raise a review warning and a visible blocked-for-new-wire
notice. UI/server payment-gate changes passed the targeted checks below.

### Validated-only new wires

The picker now displays pending bills with an Unvalidated label and disabled
selection/amount entry. Group selection, amount-fill, presets and old reopened
selections cannot bypass this rule. The server checks the bill again before
saving a payable draft, signing and marking sent; bank-feed auto-send reloads the
package and checks validation again. NextTrade ownership does not exempt a new
payment. Historical sent-wire fingerprints and intentional super-admin recording
of an already-paid wire remain unchanged. Direct bank `record_payment` is outside
this change and awaits the separately raised business decision.

Worker verification: 469 checks across 12 targeted suites passed, including 46
new real-route/helper/render checks, 81 NextTrade cases, 36 package cases and 70
vendor-auto-close cases. No production payment, validation or SQL was used.
Final reads are application guards, not an atomic database lock: a concurrent
reopen after the last check and direct database RPC enforcement remain separate
database hardening work. This release does not claim to establish that SQL guard.

Worktree: `.codex-pnl-receipt-costing`, branch `codex/pnl-receipt-costing`.
Integrated base: `51ea63914513915fb22d71704415c79a588f0a2b` (ABM).
Package 2 `8bab7077` rebased without conflicts to `dcddab10`;
companion foundation `d5f91f70` rebased to `6e29985e`.
ABN is reserved in the shared production-move ledger. Max authorized coordinated
passed/agreed releases. His latest direction permits proceeding after ten minutes
without a Claude response using independent QA; silence is not a Claude PASS.
Unresolved failures still block release; integrated retest and live acceptance remain gates.

## What Changed

- Server-derived coverage identifies the bill portions actually used in selected
  trucking, freight and bonded costs. Supplier bill-line identities survive the
  assembler so represented product and commission portions can also be traced.
- Linked pending bills no longer withhold otherwise eligible order costs solely
  because they await validation. Proven overlap reduces provisional RTM fees
  without validating the bill or manufacturing payment evidence.
- Partial coverage is conserved across multiple sales and funding transfers.
  The unmatched fee, separately classified goods funding and unfunded bill balance remain distinct.
  Duplicate/conflicting identities, disputed sources and unavailable history
  cannot create new coverage.
- All authorized RTM funding shares one coverage budget before the display period
  is applied. June plus July therefore reconciles with a June-July report instead
  of reusing the same bill coverage in each month. Off-month itemized bill fees
  remain available as coverage evidence without becoming another period expense.
- Specifically linked off-month bills are read under the existing company,
  payroll and history guards. They explain the original funding period without
  moving the bill expense into that period or creating another cash withdrawal.
- RTM breakdowns show original funding, already represented cost, pending and
  validated reductions, payments, approved-but-unpaid allocations, recorded fees,
  returns, remaining provisional fees and the bill's unfunded amount. Evidence
  includes source component, invoice/customer/release and the existing bill and
  invoice links; opaque source IDs are behind a separate disclosure.
- Wire and bill change notifications mark the report stale, without loading a
  replacement snapshot or collapsing the user's work. Explicit report refresh
  and the existing user-initiated category-save behavior remain available.

## Financial Boundaries

Coverage is not payment and is not validation. A signature is not bank settlement.
Only the proven represented portion reduces pending RTM fees. For example, a
$10,000 transfer linked to $6,000 already represented freight and a $2,000
recognized office bill leaves $2,000 provisional fees, not another $8,000 expense.
The bank outflow remains $10,000.

Manual estimates without explicit bill coverage do not become actual costs by
matching a vendor or release name. The pre-existing validated-bill classification
fallback is retained and now emits `rtm_classification_without_cost_coverage`
when it lacks proven cost coverage. Its reduction must not be represented as an
independently established order-cost allocation.

Skeen's $13,447.25 estimate, $13,447.36 payments and $13,447.46 bill remain distinct.
This change does not resolve its missing supplier document or create a historical
allocation. The wider RTM backlog is not assumed to be duplicated cost.

The existing itemized Cambridge inspection/rewinding fee review rule is retained:
it requires an attached, validated and reconciled itemized bill. Ordinary eligible
unvalidated overhead still counts provisionally. For that specialized fee, validation
can move its known contribution from provisional funding to the bill month; the
combined-period amount is conserved. This exception is not a claim that all pending
bill categories have identical recognition rules and must be reviewed explicitly
before changing the broader fee policy.

The companion receipt helper/feed work in this branch is separate Package 3
work. It is not yet persistent allocation evidence or a live inbound-cost switch.
The no-bill baseline is reconstructed from current inputs, not a frozen original.

## Executed Checks

Commands below run with `D:/NODE.JS/node.exe` from this isolated worktree.
All financial examples are isolated fixtures, not production writes.

| Command | Result |
| --- | --- |
| `node scripts/test-profitability-rtm-source.js` | 27/27, real loader/assembler/engine with synthetic DB input |
| `node scripts/test-profitability-rtm-overlap.js` | 21/21 |
| `node scripts/test-profitability-cash-flow.js` | 56/56 |
| `node scripts/test-profitability-cash-route.js` | 47/47, including five new cross-month/privacy cases |
| `node scripts/test-profitability-order-costs.js` | 23/23; two earlier baseline failures resolved |
| `node scripts/test-profitability-report-selections.js` | 21/21 |
| `node scripts/test-profitability-nexttrade-product-costs.js` | 37/37 |
| `node scripts/test-profitability-ktc-priority.js` | 17/17 |
| `node scripts/test-cnf-invoice-revenue.js` | 11/11 |
| `node scripts/test-profitability-rtm-wire-render.js` | PASS |
| `node scripts/test-profitability-shipment-render.js` | PASS |
| `node scripts/test-rtm-bank-reconciliation.js` | 14 isolated SQL cases and helpers PASS |
| `node scripts/test-rtm-bank-route.js` | PASS |
| `git diff --check` | PASS |

One aggregate invocation used the nonexistent filename
`test-profitability-cnf-invoice-revenue.js`; it was corrected to the command above,
which passed. No assertion was removed to conceal that command error.

The first browser pass exercised the actual React component with Hub styles,
mock report/bill endpoints and stub invoice viewer at 1440, 390 and 320 pixels.
RTM disclosure, navigation, Back restoration and layout checks passed. Its strict
wire-change regression failed: the old event handler automatically fetched a
report. That branch and its unused refs were removed. The unchanged strict full
suite then passed: 54 expected report requests, zero extra wire-change requests at
all three widths, zero browser errors and zero external requests. Evidence is in
`C:/Users/KTCIN/AppData/Local/Temp/profitability-cash-ui-C3Ljct/`: `results.json`,
`rtm-results.json`, `rtm-observations.json` and 27 screenshots (12 RTM captures).
Codex also inspected desktop/390/320 screenshots. All fixture servers and browsers
were closed. These browser fixtures are not live authenticated QA.

The corrected stock/date candidate repeated the complete browser suite successfully
at all three widths, with screenshots/results in
`C:/Users/KTCIN/AppData/Local/Temp/profitability-cash-ui-FdNeb1/`.
Desktop and 320px RTM disclosures were visually inspected; narrow tables retain
horizontal scrolling and all controls remain accessible. Fixture servers closed.

Independent review reproduced two financial errors before the final source fix:
separate monthly funding consumed $1,000 of the same $800 represented cost;
and a prior $200 supplier fee reappeared in a later funding month. The route now
loads all authorized funding reservations and the loader preserves authorized
historical itemized lines. The five new route cases prove separate-month and
combined-period equality, validation behavior and private/history exclusion.
In-memory replay of the pre-fix source fails both financial assertions; the fixed
source passes 47/47 route cases and 27/27 source integration cases.

The full Next production build passed with synthetic process-only Supabase
values after a first compile reached page collection and found missing local
configuration. The final build after the automatic-refresh and cross-month
corrections also passed, including all 116 static pages and build traces.
Synthetic values do not establish production credentials, connectivity or data
completeness. Existing Browserslist and metadata viewport/themeColor warnings
remain outside this patch.

Final integrated candidate: all 13 profitability/RTM suites passed, the new wire
payability suite independently reran 46/46, feed consumer 10/10, inactive receipt
engine 38/38, and the stable production build completed all 117 pages with exit 0.
The shared accounting/bank runner now registers the new payability suite. The
entire large accounting/bank manifest was not rerun; this is scoped release QA,
not a claim that every pre-existing legacy test or every Hub feature passes.

Additional legacy-suite cautions reproduced against pre-patch HEAD in memory:
`test-v55-83-rj-wire-end-to-end.js` remains 23 pass/4 fail: two expected-error-text
assertions meet newer payment/overpayment guards, and two assume a wire is still
unattached after the existing auto-match already attached it. No new regression.
`test-v55-83-th-wire-list-status.js` remains 6 pass/1 fail: its source slice includes
intervening bill-identity helpers and demands unrelated fields in the wire
fingerprint list; actual fingerprint parity and reopened-validation checks pass.
These tests were not deleted, relabeled or weakened to make the full runner green.

## Release Gate and Next Work

1. Local source, route, browser, build and independent-review corrections are done.
2. Give Claude the exact candidate diff/commit and evidence for the agreed review.
   Preserve current main. Claude's unfinished exact NT matching adapter is excluded
   from this release; it has separate QA and SQL gates.
3. Check current badge/history and use the single Git-main-to-Vercel release path
   after the named production gate. Do not start a parallel CLI deployment.
4. Live read-only acceptance: compare the same June snapshot and options, open
   the RTM wires and each bill/invoice link, reconcile fees and partial allocations,
   confirm cash is unchanged and source notifications do not refetch. No dummy
   production payments or validations for testing.
5. Continue Package 3 receipt/bill-line persistence and report integration, with
   explicit partial coverage, stock shares and source version checks. Preserve
   the original-estimate/history, close-policy, all-account/Wave and 2025/2026
   tax-acceptance work as open, separately gated items.

Rollback is a compatible code rollback only for this no-migration package. It
must preserve all selections, bill/payment history and intervening business data.
Keep the old report available; its final replacement remains Max's decision.
