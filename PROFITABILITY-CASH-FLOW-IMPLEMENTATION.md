# Profitability & Cash Flow implementation

## Scope

Additive KTC accounting tab `profitability_cash_flow`; existing accounting,
profitability, books, payments, categories and source data are not replaced.
This release does not import, post, recategorize, pay, delete or migrate records.
The endpoint accepts read-only report requests, using verified identity and the
existing company, financial, payroll, private-account and history permissions.

## Reporting contract

- Profitability is invoice-date management reporting, not certified accrual tax
  accounting. It includes shipping revenue and shipment costs, preserving
  estimates until validated, undisputed USD bill evidence covers those costs.
- Partial supplier evidence consumes only covered quantities. Remaining manual
  estimates stay visible; missing or ambiguous evidence is unknown, not zero.
- KTC operating bills and unlinked bank/card overhead are optional. Exact payment
  links prevent a bill and its payment from becoming two expenses.
- Cash movement uses posted bank transactions. Pending activity is excluded;
  transaction-date fallbacks are labelled. Card activity is separate from bank
  repayments. Transfers remain traceable without being treated as profit.
- RTM wires count once. Bill allocations, explicit fees, refunds and residual
  uncategorized funding explain that amount, not additional withdrawals.
- NextTrade expenses and sales/receipts have independent internal-only switches.
  Existing canonical exclusions, splits and June 1, 2026 eligibility are retained.
  Linked reimbursements/remittances do not create duplicate internal expenses or
  receipts. NextTrade's books are unchanged.
- Independent switches per view, monthly comparison, source drilldowns and CSV
  exports are available. The original category is preserved alongside Hub data.
- Active visible tabs recalculate every 60 seconds, on focus and expense-change
  events. Every report request reads current sources without a stored report cache.
  No nightly job or background import is claimed. Reopening catches up; validated
  bills affect the next successful refresh. Failures preserve an explicitly stale
  result; lost authorization clears it.

## Verification

- `node scripts/test-profitability-cash-flow.js`: 45 synthetic scenario tests.
- `node scripts/test-profitability-cash-route.js`: 27 route/scope tests, including
  hidden starting balances, payroll redaction and failed paginated reads.
- `node scripts/test-profitability-cash-coverage.js`: 22 coverage tests.
- `node scripts/test-profitability-cash-ui.js`: 21 Playwright interaction checks,
  including 1440px desktop and 390px/320px mobile, CSV, refresh and stale/401 states.
  Requires installed Playwright via `PLAYWRIGHT_MODULE_PATH`; browser executable
  can be set with `PLAYWRIGHT_EXECUTABLE_PATH`. Fixture data only; no database writes.
- Existing `node scripts/run-accounting-bank-regression.js`: 296/347 passed on
  both feature and untouched baseline `4eacc8a257b50ca4cd5cba412acf75a026804da2`.
  Each has 51 failures. Those failures are not represented as passing or repaired.

## Source completeness and limits

Read-only source inspection found only 24 KTC bank-register rows dated in 2025.
The large imported Wave cash archive inspected belongs to NextTrade, not KTC.
Neither that archive nor a historical-data-ready setting proves complete KTC
2025/2026 bank history. The tab reports supplied authorized data and marks
account-period coverage unverified until independent evidence exists.

Reconciled opening/closing cash, complete Wave history, ambiguous supplier units,
unproven RTM shipment overlaps and accountant sign-off remain outstanding data or
business-validation work. Missing amounts and restricted evidence cannot be
silently reconstructed. Do not use the new tab alone to certify either year's tax
return. Existing tax reporting and original records remain intact.

NextTrade managed cash receipts are available, but the inspected source paths do
not supply an authorized invoice-date NextTrade sales register with KTC overlap
links. Selecting NextTrade sales in Profitability therefore shows unavailable,
not a fabricated sales figure based on deposits. This remains a source-integration
gap, separate from the working cash-receipts overlay.

## Release boundary

Only the new endpoint/helpers/component/tests and two additive navigation changes
belong in this release. Test-generated helper path changes must not be included.
No schema migration is required. Do not retire any old screen without Max's later
instruction. Production deployment and authenticated live checks are recorded
separately after completion; this document alone is not proof of a live release.
