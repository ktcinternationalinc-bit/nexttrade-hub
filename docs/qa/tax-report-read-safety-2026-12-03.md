# Tax Report Read Safety - December 3, 2026

## Scope

Request-local protection for the existing KTC `period_stats` report. No SQL,
source-data writes, imports, category changes or changes to other bill actions.
This is not completion of 2025/2026 tax reconciliation.

- Exact-count/page checks refuse truncated or changing source reads, including
  the existing 20,000-row limit; no partial totals are returned as complete.
- Stable row identity checks cover paged financial sources and the managed-sales RPC.
- Relevant cash, active period bills, and nonvoid period bill payments must have
  known USD currency. RTM payments use the evidence-adjusted payment date first.
  Older unrelated CAD bills and voided payments do not block the report.
- UI and exported CSVs explicitly warn that supplied Hub records do not prove
  historical account-period coverage. Categorization alone no longer claims
  completeness.

## Verification

- Focused actual-route/SDK/UI test: 16/16 PASS.
- Independent reviewer: same16 plus4 additional actual-route currency cases PASS.
  CAD250 bill/CAD100 payment refuses without totals; USD control unchanged;
  RTM proof dates moving a payment into/out of June obey the selected period.
- Combined regression run:69/70 Node tests initially passed. The failing legacy
  RTM fixture omitted its historical bill's currency; supplied explicitUSD
  without weakening assertions. Isolated rerun:38/38 checks PASS.
- Other regression suites passed: cash route48, PH7, PY4, XO50, XR43 and category
  detail. Final integrated build/release and live checks recorded separately.
- Production read-only compatibility query:422 active2025/2026 bills and150
  nonvoid2025/2026 payments are USD; no financial rows changed.
- Initial-page category/bill timeouts already return503, not financial totals;
  these were not falsely recorded as additional financial defects.

## Limits Still Open

Complete reads are not complete books. Independent account/month controls,
historical Wave bridge, missing dated payments, separate-company reconciliation,
tax-basis confirmation and year-end review remain required. Existing cross-company
bill summary scope is a separate pre-existing issue, not repaired by this patch.
Management estimates and internal include/exclude settings do not become tax
source records. 2026 remains year-to-date.
