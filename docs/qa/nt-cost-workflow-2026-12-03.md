# Nextrade Cost Workflow

## Scope

ACB makes existing product-group/rate and exact supplier-bill mapping tools
available inside Profitability & Cash Flow. Original invoice evidence with a
strict 1001/1002 release header now supplies Canada/Texas origin when a supplier
bill does not repeat that release. It does not create a bill allocation or
change supplier records. Group and unit mappings remain explicit.

Inbound trucking allocations is a separate workflow using original warehouse
scan-in pounds. Its activation state comes from the server configuration, not
the user's request. No warehouse installation or automatic activation is part
of this release.

## Checks

- Product costing 38/38; new original-header fixture costs 975.5 lb at the
  existing Canada purchase rate of 0.26/lb = 253.63 estimated cost. Texas-only
  evidence, missing original evidence and unsupported headers stay unresolved.
- Navigation 13/13 and inbound mapping route 68/68, including successful-save
  notification, failed-save silence and manual-only retained-report refresh.
- Actual inbound mapping component/browser suite: 32/32, including desktop,
  390px and 320px layouts. Only the renamed-heading fixture needed updating.
- Receipt/RTM/NT integrated gate: 36/37, source stable. Sole failure was local
  PostgreSQL startup in the restricted environment. Isolated native rerun:
  4/4 concurrent-writer checks passed; temporary cluster stopped.
- Independent review: 148 existing and three supplemental checks passed;
  no origin-selection or duplicate-consumption blocker. Found missing stale
  notification after cost-group edits; successful mutations now emit the
  existing change event. Failed saves do not notify or refresh the report.

## Data And Limits

Read-only live checks found incomplete product mappings and bill allocations.
Unresolved codes need supported mapping decisions; this release does not infer
them. Original exclusions and pound/yard units
remain unchanged. Estimates are not confirmed supplier allocations or tax
reconciliation. Hosted financial records are not modified as QA fixtures.

## Production Baseline

Read-only pre-release comparison captured the report's date range, inclusion
options, source revision, and cost coverage. Live financial figures are not
included in public QA notes. Concurrent source edits must not be mistaken for
release effects. No source record was changed by this verification.

Final Next build PASS, 117/117 routes, exit 0; identical before/after source
fingerprint `85702006c76c9a4394051ebc4b1ed0fbe1d3807751dac0564f48e5e6c00c01b4`.
Existing worker-timeout retries recovered; existing metadata/Browserslist warnings
remain. Complete profitability/cash browser suite PASS, including RTM bill/Back,
manual refresh, category/item selection, permissions and 1440/390/320 layouts.
Artifacts: `Temp/profitability-cash-ui-4HUiNQ`. Pallet evidence component/browser
43/43 PASS (`Temp/inbound-order-ui-JWt1dh`). Existing bill-navigation fixture
state was brought into line with the current AccountingTab contract. No
application guard was weakened. Production deployment/live checks follow.

## Integration Gate

Integrated live ABT product corrections and ABW Bills/reminder changes without
reverting either release. ACB is reserved for this bounded workbench update;
RTM banking used ABX while this candidate was being tested and is preserved.
The concurrent ABY transaction-override release is also preserved. Its expense
selection engine regression passes on the integrated tree (22 checks).
The ABZ NextTrade transaction-split release is preserved. Its report route
regression passes all 49 cases on the integrated tree. The combined browser
run exposed an ABY read-only display bug: absent preference documents caused
an explicit saved choice to appear as Use default. The control now falls back
to the server-supplied selection metadata while remaining disabled. All 33
component-state checks pass, including saved include, exclude and inherited
choices without preference documents. No financial or permission guard changed.
The full combined browser suite passed after this fix (exit 0), artifacts
`Temp/profitability-cash-ui-vqL3w7`, including RTM drilldowns at all three widths.
The concurrent ACA Bills release is preserved; report engine and cost-workbench
files remain unchanged from that passing run. Accounting navigation is rechecked
after integration. No additional SQL is installed by this release.
On the merged tree, product costing 38/38, navigation 13/13 and the existing
line-cost correction regression pass. Product correction saves now mark the
retained report stale and require explicit Refresh; a stale repeat save is
refused before making another request. The browser suite includes this case.
The first integrated browser attempt was blocked at Edge launch by the Windows
sandbox, before any UI checks; the isolated elevated harness is the rerun.

Merged browser suite PASS (exit 0), artifacts
`Temp/profitability-cash-ui-5zf86G`: cost correction save/stale/repeat-save guard,
all expense/income selections, bill/Back, RTM once-only explanations and manual
refresh at 1440/390/320 widths. A first new-case run correctly refused its
synthetic empty required description; the fixture now supplies a description.
No application validation was removed. Production build will use the existing
single Git-to-Vercel pipeline after the final remote-head integration.

The pre-release comparison was refreshed at 15:56 EST. Source edits changed
KTC cost figures since the earlier baseline, independently of this release.

No database migration, product mapping, invoice inclusion, payment, category or
automatic inbound-cost activation is performed by this release. The separate
history owner handles approved estimate/freeze packages and the following 1003
release. The shipment-data owner handles remaining NT mappings,
original evidence and feed reconciliation. Tax-source controls and full 2025/
2026 reconciliation remain a separate open deliverable, not a tax-ready claim.
