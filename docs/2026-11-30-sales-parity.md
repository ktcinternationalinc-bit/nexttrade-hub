# Sales-only profitability correction

Status: sales-only production deployment authorized by Max on November 30. Release v55.83-AAM prepared on production base 2491f6b7; live verification pending. No database mutations.

## Scope

- Use the legacy P&L's shared invoice loader and sales assembler. Active invoices are not suppressed solely because approval_status is draft or wave_status is DRAFT. Do not change those stored statuses.
- Show Goods sales and Shipping charged separately in the new tab's totals and monthly table; keep the combined revenue field internally for the existing profit calculation and CSV compatibility.
- Preserve existing line rounding, company/currency scope, invoice dates, cancellations, and goods/shipping classification. Missing supplier costs do not remove sales.
- The legacy CNF revenue split can use container bills. Compute that split with the same inputs as the old report, independently from the new report's validated/undisputed cost gate. Pass only the sales amounts and stable cell identities to the new calculation.
- No changes to cost confirmation, expense rules, cash movement, invoices, bills, inventory, bank matching, or either company's books. Adding previously excluded sales also restores their associated cost rows; this does not certify or redesign the cost calculations.

## Root Cause

The new source adapter applied approval/Wave draft filters that the old P&L did not. June's 17 active invoices were reduced to six, producing $143,551.93 of combined line revenue. Eleven active invoices were omitted. The visible new Sales metric also combined goods and shipping, whereas the old Goods invoiced metric excluded shipping. Comparing June-November with June compounded the discrepancy.

## Database Reconciliation

Read-only SQL snapshot captured November 30, 2026, through the connected database tool. Both actual loaders/assemblers replayed against the same snapshot; no synthetic totals substituted. Compared invoice identities, individual invoice-line/release amounts, and goods/shipping totals month by month, then checked the complete six-month total against the monthly sum.

| Month | Invoices in both | Goods sales in both | Shipping charged in both | Combined revenue | Result |
| --- | ---: | ---: | ---: | ---: | --- |
| 2026-06 | 17 | $336,148.51 | $64,774.25 | $400,922.76 | PASS |
| 2026-07 | 14 | $229,636.35 | $31,948.34 | $261,584.69 | PASS |
| 2026-08 | 16 | $287,908.21 | $62,727.00 | $350,635.21 | PASS |
| 2026-09 | 18 | $350,305.35 | $69,370.58 | $419,675.93 | PASS |
| 2026-10 | 23 | $432,528.54 | $75,212.42 | $507,740.96 | PASS |
| 2026-11 | 16 | $319,729.95 | $59,104.00 | $378,833.95 | PASS |

Snapshot is local only, excluded from Git: `D:/GITHUB/nexttrade-hub/qa/profitability-sales-2026-11-30/snapshot.json`.
SHA256: `4CFA20551CB471FA999CE3619C02E6CCED8823B9808AF36C646B47E39CEEAE7F`.

## Verification

- `node scripts/test-profitability-cash-flow.js`: 48 passed, including separate revenue totals, monthly sums, expense-toggle independence, duplicate identities, missing costs, and redaction.
- `node --test scripts/test-profitability-cash-route.js`: 28 passed, including actual loader/assembler integration, approval-draft invoices, non-USD/cancelled exclusions, embedded shipping, and unchanged bill validation gates.
- `node scripts/test-profitability-cash-coverage.js`: 22 passed.
- `node scripts/test-profitability-cash-ui.js`: browser suite passed at desktop/mobile sizes with synthetic responses; separate cards/columns, no overlapping totals, CSV fields, stale/error behavior, refresh, and bill navigation checked.
- `node scripts/verify-profitability-sales-live.js --snapshot D:/GITHUB/nexttrade-hub/qa/profitability-sales-2026-11-30/snapshot.json`: all six months and aggregate sums passed with actual database records.
- Existing legacy engine suite: 123 passed, one existing UI-copy assertion failed (`A11`, `__tests__/test-v55-83-sy-profitability-engine.js:315`). The legacy UI and engine files are unchanged; do not treat this suite as fully green or expand this sales fix to rewrite its UI.
- `npm run build`: PASS after rerunning outside the Windows sandbox file restriction, using placeholder credentials. Existing Browserslist and metadata/viewport warnings remain. No deployment performed.

## Release Boundary

Local checks above are not an authenticated production-screen verification. The local environment contains placeholder connection settings; database verification used the connected read-only export instead. Production base verified against Vercel and origin/main before release; three newer Warehouse release-screen commits are retained. Deploy only this sales fix, its tests, and the required build badge/release notes. Then test the deployed report under the same dates and user scope as the old P&L. Existing costs, missing-cost policies, cash reporting, and tax readiness are separate follow-up reviews.
