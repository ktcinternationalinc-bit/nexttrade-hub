# Nextrade Cost Mapping Actions QA - 2026-12-01

## Release

- Production version: v55.83-ABB.
- Application commit: 2e3c5ea1.
- Vercel deployment: dpl_6VnfQyPpvbeCL1NpnayzvWN8KVcF; build READY and promoted to nexttrade-hub.vercel.app.
- Scope: actionable existing cost-group navigation, cost-availability evidence, and sold-unit manual costing for yard invoice lines. No migrations, financial data edits, or invoice-selection edits performed during verification.

## Live Checks

- PASS: Accounting > Nextrade > Invoices > Product Cost Mapping loads actual included-invoice cost evidence.
- PASS: AF2C (lb) Set or review cost opens the canonical Grade A Seconds group directly, with the rate field and linked supplier descriptions visible.
- PASS: Back to Nextrade preserves invoice list, dates, and selections. Reopening the group works. Cost check refresh is explicit.
- CAUTION: Grade A Seconds fallback cost per lb is blank. AF2C reports 0 of 20 included lines costed; linked descriptions alone do not establish an applicable cost. No rate was invented or saved. Profit for these lines still needs usable cost evidence.
- CAUTION: This is the existing shared product-cost group. Changing its rate can affect other reports using that group; it is not a Nextrade-only override or a ledger edit.
- PASS: Invoice-selection database fingerprint before and after is identical: 5ca4a474ee044c86552f7af79f87a6f0. Population remains 79 invoices, 63 included, included subtotal 139562.62.

## Automated Checks

All commands below passed:

| Command (node scripts/...) | Assertions |
| --- | ---: |
| test-nextrade-cost-mapping.js | 18 |
| test-nextrade-cost-availability.js | 12 |
| test-nextrade-cost-group-navigation.js | 9 |
| test-profitability-nexttrade-product-costs.js | 37 |
| test-profitability-cash-flow.js | 53 |
| test-profitability-ktc-priority.js | 17 |
| test-profitability-origin-costs.js | 12 |
| test-profitability-cash-route.js | 40 |
| test-profitability-order-costs.js | 20 |

218 focused assertions total. These are not a claim that every accounting workflow was audited.

- PASS: test-nextrade-cost-actions-ui.js in Edge: saved-group navigation, confirmed save before navigation, conflict prevention, yard preservation, permission checks, explicit refresh, return state, desktop/mobile layout and no JavaScript errors.
- PASS: test-profitability-cash-ui.js in Edge: report drilldowns, invoice/bill navigation, include/exclude controls, persistence, duplicate-submit guards, desktop/mobile layout and no JavaScript errors. Test bridge fixture updated for the new cost-group navigation setter.
- PASS: Production Next.js build.

## User Workflow

1. Open Accounting > Nextrade > Invoices > Product Cost Mapping.
2. Select an existing group and choose Save & set cost. For an already saved group, choose Set or review cost.
3. Review the exact group's supplier descriptions and applicable cost. If using an estimate, enter the genuine shared rate in When no supplier bill gives a cost, use, confirm its unit, and save.
4. Return to Nextrade and explicitly refresh the cost check/report. Estimated costs must remain labelled estimates; a group selection alone must not imply a confirmed supplier bill cost.

Yard lines retain yards. The added sold-unit fallback does not convert yards to pounds or allocate supplier bills a second time.
