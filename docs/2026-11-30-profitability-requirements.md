# Profitability requirements - approved November 30, 2026

## Scope and safety

Apply the same shipment rules to the legacy Profitability/P&L and the separate
Profitability & Cash Flow tab. Do not move the new tab into another section until
Max approves. Do not rewrite invoices, historical categories, payments or bills.
These are internal management reports, not certification that the 2025/2026 tax
books or imports are complete. Preserve both years and company/currency boundaries.

## Revenue and CNF product profit

1. Customer revenue comes from customer invoice lines, never a supplier shipping
   bill, shipping estimate, or historical embedded-transport entry.
2. Shipping, trucking, freight and surcharge invoice lines are customer charges.
   Retain established explicit category overrides. Bonded fees are not newly
   classified as freight just because their descriptions contain service wording.
3. Keep gross invoiced goods sales unchanged. Show included CNF shipping as an
   explicit cost deduction, followed by "Products after CNF shipping".
4. Product profit = invoiced goods - included CNF shipping - product cost -
   commission - inbound allowance - bonded/brokerage costs.
5. CNF-included shipping starts at zero shipping profit. Additional customer
   shipping charges are shipping profit because included costs were deducted from
   products already. Do not deduct those costs again.
6. For EXW or explicitly separate CNF freight, product profit excludes outbound
   freight; shipping profit = separately billed shipping - our shipping costs.
7. Total shipment profit = product profit + shipping profit = total invoice
   revenue - all shipment costs once. Operating overhead is separate.

## Allocation

- Allocate customer shipping charges and our shipping costs separately by actual
  product shipping pounds. Convert recognized units using existing conversions.
- Share a release cost over ALL products and invoices on that release before
  applying report dates, product filters, or customer filters.
- Keep the original shipping lines and linked bill references traceable. Sum all
  valid shipping lines; do not multiply the same total by the number of products.
- A specifically linked release is the boundary. Never spread its costs onto an
  unrelated shipment. Round allocated dollars cent-exactly to the source total.
- Missing weights or incomplete shipping costs remain unresolved/provisional;
  never invent zero cost or label an incomplete margin final.

## Estimate, bill, validation lifecycle

1. Start with existing saved manual/estimated costs and the established source
   priority. Preserve them so the bill can be compared to the prior estimate.
2. Existing linked active unreviewed bills MAY supply provisional costs in the
   new report. Do not omit their costs solely because validation is pending.
3. A bill replaces the corresponding estimate/covered portion. It is never added
   on top of that same estimate. For a combined estimate with only one known bill
   component, retain only the unexplained remainder, explicitly provisional.
4. On validation, re-read the bill, release, amount, weight allocation and cost
   source. Same amount means same profit, with a changed review label. A corrected
   amount changes the affected cost and profit once. Reopening removes confirmation.
5. Distinguish estimates, unreviewed bills, disputed provisional bills and
   validated bills. A disputed bill must not disappear and artificially increase
   management profit; it remains visibly provisional until resolved. This does
   not authorize paying or validating it.
6. Show estimate/bill differences where comparable. Do not present a whole
   combined estimate as the estimate of one component when its split is unknown.
7. Voided/deleted, unauthorized-company, wrong-currency or ambiguous allocations
   must not silently become valid confirmed costs.

## View and interaction

- Show goods billed, shipping billed, included CNF shipping, product amount after
  that shipping, product profit, shipping profit, total costs and total profit.
- Show monthly comparison and open any supported total into grouped source rows.
  Rows must identify invoice/order, product-line description, weight and cost state.
- Show unreviewed bill costs as a subset of shipment costs, not an extra deduction.
- Drilldowns/grouping do not reload the whole report. Preserve the current view
  and show a source-change/update notice rather than repeatedly refreshing it.
- Bill saves/validation should invalidate the affected cached report. Recalculate
  on update/return. No claim of background cross-device synchronization without
  a verified mechanism.
- Retain the requested KTC/NextTrade switches. Source-category editing is available
  with existing permissions and stale-record checks. Saved monthly group/item
  exclusions remain separate unfinished work; do not represent them as complete.

## Elite Paper acceptance example

AMERICA 1758, June 30: goods 6,431.60; surcharge 150.00; total invoice 6,581.60.
Included shipping 1,450.00; products after shipping 4,981.60.
Product cost 2,687.30; commission 214.97; inbound allowance 1,012.80.
Product profit 1,066.53; shipping profit 150.00; total profit 1,216.53.
All shipment costs 5,365.07. This snapshot remains provisional: shipping is typed,
supplier costs use a purchase-period average, some source bills are disputed, and
inbound is an allowance. Do not call it fully confirmed.

## Required QA and release gates

- Test all CNF/included invoices in the saved snapshot, not only Elite.
- Test multiple products, multiple shipping lines, shared releases, cent rounding,
  CNF separate freight, missing weights, unknown costs and partial coverage.
- Test estimate -> unreviewed bill -> validated unchanged -> corrected bill ->
  reopened/voided. Check totals and source revision; no duplicate costs.
- Reconcile source rows, invoice totals, monthly totals and product/shipping profit.
  Document any remaining differences in source eligibility instead of forcing parity.
- Browser-test real components and read-only snapshot examples; verify permissions
  and errors. A local browser test is not live-Hub verification.
- Release is explicitly authorized by Max after scoped QA. Live verification is
  still required after deployment; no production accounting records are changed
  by the test suite or this release.

## Release QA evidence

- Snapshot: 1,382 eligible invoices, including 698 CNF/included invoices; customer
  revenue and fully-known shipment profit reconcile across both report engines.
- Synthetic CNF checks: 11 passed; engine: 48; coverage: 22; actual report route: 28;
  source-category routes: 13. Bill lifecycle checks replace costs without doubling.
- Legacy component browser checks passed with full and restricted permissions.
  New report browser checks passed at desktop, 390px and 320px, including clicked
  totals, bill links, source descriptions, all eight scope-switch combinations,
  stale data and no reload when expanding/grouping records.
- NextTrade category edits reject an already-stale category at route read time;
  its existing database RPC does not compare the prior category atomically. A
  simultaneous category edit between the read and RPC remains a limitation.

## Production verification - November 30, 2026

- Deployed commit 6113309d6b1d3a7a7706e8d668b313e862e42144 as v55.83-AAO;
  production deployment dpl_7LjFZ3HGh7dKKHFugN2NK2AefHr5 reached READY.
- Signed-in production Hub displayed AAO and successfully loaded the new report.
  June 1-30 goods sales: 358,802.76; shipping billed: 42,120.00; included CNF
  shipping: 22,654.25. Goods drilldown subtotal reconciled to the headline.
- Live shipping breakdown showed AMERICA 1758 at 150.00. Product-profit breakdown
  showed its actual product description and goods amount of 6,431.60, with an
  invoice source link. June product profit: 134,164.82; shipping profit: 4,409.00.
- Source calculation stayed at 2:44 PM while drilldowns changed; expanding the
  view did not trigger a new report calculation in these observations.
- Live invoice-link activation and the legacy report's post-deployment browser
  walkthrough remain NOT VERIFIED: native browser automation rejected clicks
  with its user-input-detected guard. Do not equate automated/component parity
  coverage with completed live browser checks of both reports.
- Direct live database verification script stopped at its credential guard;
  no production database reads were made by that script. Snapshot tests and the
  signed-in live report checks above are the evidence available for this release.
- No accounting records were changed for QA. Unresolved source classifications
  and estimates remain provisional. Saved monthly exclusions remain unfinished.

## Order-first cost evidence - AAP

- Rename Shipment costs/profit to Total order costs/profit; distinguish Transport
  profit. Open these breakdowns by invoice and release before listing cost sources.
- Within each order show product, commission, inbound, bond/brokerage, trucking,
  freight and combined costs separately, then the order-profit equation.
- Expand a cost to show product description, weight, method, rate/purchase pool,
  allocation and named bill links. Supplier purchase averages are estimated order
  costs even when source bills are validated; source bill totals are not order costs.
- Preserve unknowns, history restrictions and disputed/unreviewed precedence.
  Mixed confirmed/estimated portions show both. No money calculation or record
  is changed by this presentation release.
- QA: 48 engine checks, 28 route checks, 16 order-evidence checks; June-November
  sales parity passes. Browser regression covers source links/permissions and no
  expansion reload. Saved-data Elite and AMERICA 1736 checks pass at 1440/390/320px.
- AMERICA 1736 saved-data acceptance: goods 32,303.60; separate shipping 0;
  product pool 52,625.26 / 206,499.075 lb; allocated product 12,963.81;
  all order costs 21,297.93; order profit 11,005.67. Live verification follows deploy.

## Follow-up requirements - manual refresh and supplier origin

- Load/recalculate this report only when Refresh report is clicked. Filter changes,
  bill edits, returning from Bills, focus, timers and local breakdown navigation
  must not issue report requests. Keep existing results until explicitly refreshed
  where the selected filters match; otherwise show that no report is loaded for
  the new filters. Permission changes must still discard unauthorized results.
- Costs awaiting bill review must explain the included cost allocations, invoice,
  release, product, previous estimate and supporting bills. Open each pending bill
  in the existing authorized review workflow. These costs already contribute to
  order costs; the review subtotal is never an extra expense.
- Product-cost pools must separate Texas (1002 releases) from Canada (1001).
  Never borrow supplier costs from the opposite location when the matching pool
  is missing. Identify the pool in the calculation and retain estimate/actual
  distinctions. Previous blended-pool acceptance amounts above are historical,
  not the expected results after this correction.
- AAP live requests hit the 60-second function timeout. Independent source reads
  now overlap after permission gates, with stage timing and a 180-second ceiling.
  This needs production timing verification; a larger timeout alone is not proof
  that the performance issue is resolved.

## NextTrade Wave invoice sales - requested November 30

- Import NextTrade customer invoices dated June 1, 2026 onward, using the selected
  report end date. Preserve source identity, invoice date/number, customer,
  currency, line descriptions and status; make totals traceable to invoice lines.
- Keep the records legally owned by NextTrade. Include NextTrade sales only under
  its explicit management-report switch, never by relabelling KTC invoices or
  treating deposits as earned sales. Do not double-count invoice and receipt.
- The existing API connection did not expose NextTrade. The signed-in Wave
  browser subsequently confirmed Nextrade LLC, business
  ab963999-2347-4d70-9c92-1795c39c6f21. Its CSV export was requested through
  Wave Settings / Data Export; Wave confirmed delivery of a download link to
  controller@ktcus.com. The export has not yet been downloaded or imported.
- Use file import under Other companies / Nextrade / Invoices, not a new sync
  connection. Preserve the original export. Confirm company and export currency,
  preview the parsed invoices, then explicitly import. Native accounting.csv
  imports balanced customer invoice journals only, never payments or bills.
  Journal exports do not establish original invoice quantities, foreign-currency
  amounts, drafts or payment status; display these limitations honestly.
- Store invoices, line evidence and selection history in dedicated NextTrade
  tables. All invoices start excluded; authorized users select individual invoices
  from June 1 onward. Choices persist across repeat imports. Changed selected
  invoices require deselection/review before reimport; no silent restatement.
  Do not alter KTC invoices, bank matches, bills, categories or journal entries.
- Selected pre-tax amounts appear only with Include NextTrade sales enabled in
  the management profitability report. Taxes are separate and invoice revenue
  never creates a cash receipt. Inclusion does not move legal ownership to KTC.
  Missing NextTrade cost coverage remains a qualification, not zero known cost.
- Validate repeat import, June boundary, selected/excluded totals, invoice lines,
  currency separation, sales-tax exclusion, permission/history enforcement and
  failure paths. Report source changes require manual Refresh report.
- Invoice-date cutoff is the current interpretation; do not use the Hub import
  timestamp to assign a sale to a reporting month.

## AAQ pre-release verification

- Parser: 22 checks passed, including complete journal scoping, tax, receipts,
  duplicate identity and unchanged reimports after row reordering.
- Backend/SQL: 26 checks passed using disposable PostgreSQL and real parser,
  including atomic import, selection conflicts, history limits and privileges.
- NextTrade report integration: 10 tests passed; cash engine: 48; route: 32;
  supplier origin: 14; order evidence: 16. Saved-data sales parity passed for
  all June-November months and 698 CNF/included invoices.
- Both report and invoice browser suites passed, including desktop/390px/320px,
  source links, selection/import errors and manual report refresh. Production
  build passed with existing metadata/Browserslist warnings.
- Additive dedicated-table migration applied. Live records remain zero; RLS is
  enabled, anon/authenticated table access denied, service role cannot delete.
  Advisor no-policy notices are intentional: access is server-only after API
  identity, company permission and history checks. No KTC accounting data changed.
- Actual downloaded NextTrade export compatibility and imported financial totals
  remain unverified until the emailed export is received. Synthetic browser data
  is not evidence of a successful real-data import or complete NextTrade sales.
- Live database rollback smoke passed all assertions: import, idempotence,
  selected-change atomic rollback, cutoff/history, provisional draft selection,
  audit and privilege denial. Follow-up counts confirmed zero invoices and events.
- Native signed-in browser verification is currently blocked: the Edge window
  returns a black screenshot and cannot be activated. Do not claim the deployed
  screen or production report timing was verified from these checks alone.

## AAQ deployment outcome

- Commit d0133146d5888143dc66714b76c976bb67c01362 deployed successfully to
  production as dpl_92em97LS1RFPhYvaKUwFqCLx7BMC; Vercel reports READY and aliases
  hub.ktcus.com and nexttrade-hub.vercel.app point to it.
- Production nexttrade-hub.vercel.app returned HTTP 200. The new invoice API
  rejected an unsigned list request with HTTP 403 and private/no-store caching.
- Final released invoice-screen fixture suite passed again. Signed-in live
  import/selection remains unverified because native browser activation failed;
  actual export file is still pending the controller@ktcus.com download link.
- No imported invoices or audit events remain after rollback QA. No KTC source
  accounting records were written by this feature or its tests.

## KTC monthly expense selection requirements

- Include KTC transactions covers every caller-authorized KTC bank and credit-card
  account with supplied activity, including historical/inactive connections. It
  must not be limited to the primary checking account or cards alone.
- Show KTC expense records by category or source account, with a selected month.
  Save whole-category and individual-expense choices separately for Profitability
  and Cash Movement and by native currency. Latest category/item decision wins.
  A later category decision resets older item exceptions; a later item decision
  overrides that category. Choices remain available for reversal and survive reload.
- Save management preferences only, with actor/time audit and conflict detection.
  Do not rewrite transactions, bills, ledger entries, payment matches, categories
  or either company's statutory books. Initially only the super admin saves these
  shared choices; permitted viewers see the resulting report without private keys.
- Inclusion cannot override source eligibility: pending/duplicate transfers,
  unclear categories, shipment overlap, missing amounts, currencies, private-account
  and payroll permissions retain their existing protections. Unknown is not zero.
- Cash exclusions adjust only the filtered internal result. Actual money in/out
  and net bank movement stay unchanged. RTM and bank split details explain the
  existing payment once; they cannot create a second cash expense. Card purchases
  remain distinct from bank repayments and are not a second cash withdrawal.
- Saving marks the report stale but does not rerun it. Only Refresh report loads
  new totals; changing grouping or expanding records must not fetch the report.
- Coverage is not a completeness claim: November 30 database inspection found
  June-November activity for checking, money-market and card account connections,
  with no unmapped account rows in that period. The main card data starts October
  18, and registered M&T/Cash-on-Hand accounts have no supplied transactions.
  Full Wave-history import and statement reconciliation remain unverified.

## AAR release verification

- Passed: 14 preference/engine/drilldown scenarios, 18 backend/SQL checks,
  35 report-route cases, 48 existing cash/profitability regressions and 10
  NextTrade invoice tests. Coverage includes multiple bank/card accounts,
  category/item precedence, refunds, payment links, RTM/splits and reinclusion.
- Existing sales parity passed for June-November snapshot replay; 11 CNF cases
  plus 698 included-freight invoices, 14 origin-cost tests and 16 order-cost
  tests passed. These replays are not a statement-reconciliation certification.
- Full browser fixture suite passed at 1440px, 390px and 320px. Category/account
  grouping and expansion do not fetch; groups render their rows only when opened.
  Saves persist monthly choices without refreshing totals, errors require a
  refresh before retry, and actual bank totals remain separate.
- Production build passed with existing metadata/Browserslist warnings.
- Dedicated live preference tables installed; production transaction-rollback
  smoke passed. Follow-up counts: zero preference documents and zero audit
  events. No KTC or NextTrade accounting source rows were changed.
- Security advisor reports no-policy notices for the two new tables: intentional
  service-only storage, verified denied to anon/authenticated. Service role cannot
  delete preferences or mutate/delete audit events.
- Signed-in live UI verification remains blocked by native Edge activation
  failure. Browser fixture checks and live database checks do not certify the
  complete signed-in production flow; no such claim is made.

### AAR deployment outcome

- Commit 8f40e293b594ab00368c0ff7dc3f57a7ff90631f is production READY as
  dpl_EKyLa436knX6BgcEj7AGmigQd6sb. Both hub.ktcus.com and
  nexttrade-hub.vercel.app are assigned to that deployment.
- Live page and deployed page bundle returned HTTP 200. The bundle contains the
  AAR badge, KTC expense review and the new selection API path. An unsigned
  selection-list POST returned HTTP 401 with private/no-store caching.
- Final independent frozen-commit review found no blocking P1/P2 issues; its
  67 engine/backend/route checks passed. Final desktop/mobile fixture suite also
  passed. Native signed-in production UI remains unverified as noted above.

## AAS owner requirements (supersede earlier RTM remainder wording)

- Total sales is KTC invoice goods plus separately billed shipping plus selected
  imported Nextrade invoice subtotals. Show the Nextrade portion immediately below
  the total, for both the full period and each invoice month. Keep source-owner
  and profit formulas separate: the combined sales total is not added to profit again.
- Customer names accompany invoice/release grouping headings, source lines and
  order-cost headings. Missing names say unavailable; do not guess the customer.
- KTC and Nextrade expenses are separate category groups in one review area.
  Category and individual choices persist by month, currency and reporting basis.
  Nextrade keys are namespaced within the existing internal-report preference
  document; KTC category decisions cannot affect Nextrade or vice versa.
- Exact bill links to order costs prevent a second overhead deduction, even if
  the bill is incorrectly categorized as overhead. Full single-bill allocations
  say already included and add zero here. Purchase pools or partial allocations
  remain review items; never claim the entire bill was absorbed without evidence.
- RTM bill allocations remain visible as Professional Fees payment explanations,
  with original expense category, bill link and available order/customer references.
  They add zero to profitability because the bill/order is the expense source.
- Latest owner decision: unallocated RTM remainder is a provisional Professional
  Fees expense in the original wire month, not uncategorized. Explicit wire fees
  count once too. Later allocations reduce the original month's provisional fee
  and recognize the bill/order in its own period; latest lifetime allocations
  explain historical wires. Conflicting payment links withhold the fee total.
- Cash counts the wire once, with allocations/fees replacing the parent in category
  breakdowns. No invoice import creates cash. Group/item exclusions affect the
  internal management view, not actual KTC bank money in/out or source books.
- Only Refresh report recalculates. Selection saves and source changes mark the
  displayed report stale. No automatic refresh or optimistic financial totals.

### Imported invoices and owner selections

- Imported 79 invoices from June 1 through November 2026, USD subtotal $375,933.26.
  All were initially included at the owner's request. Subsequent live exclusions
  (10 June, 4 July when checked) are preserved, not reset during this release.
- Current selected June sales observed in the live Hub: $40,064.52. November:
  $27,714.09. Those are management selections, not changes to either company's books.

### AAS pre-release QA

- Passed: NextTrade invoices 11, selections/RTM 20, cash-flow engine 48,
  selection backend 18, report route 35, order costs 15, origin costs 12.
- Desktop/mobile component-browser suite passed, including KTC/NextTrade category
  and individual choice isolation, persistence, source links, stale/error handling,
  and manual-only refresh. These are isolated fixtures, not live certification.
- Independent review found and then verified fixes for missing RTM evidence
  becoming zero, explicit cost-allocation bills counted twice, and Nextrade rows
  entering KTC-only cash expense drilldowns. No blockers remained in reviewed scope.
- Canonical RTM Capital and recognized RTM bank destinations use the shared funding
  identity rule. Missing allocation evidence stays unknown; an explicitly empty
  allocation list makes the remaining payment a provisional fee. Pending, duplicate,
  card and other-currency sources cannot create a provisional RTM bank fee.
- Cross-month fixture: November $10,000 wire initially creates $10,000 provisional
  fees. A later $8,000 December bill allocation leaves $2,000 in November and
  $8,000 bill expense in December; cash remains one $10,000 withdrawal.
- Local app compilation passed. Windows Vercel output packaging failed on an
  existing Plaid route; hosted production build and live verification still required.

### Shipment presentation (December 1)

- Shipment and KTC invoice drilldowns start with the customer, release, date and
  immediately accessible invoice. Internal record IDs are expandable technical
  references, not the primary label.
- Gross product P&L = goods billed - supplier product cost - included CNF transport.
  Shipment expenses = commission + inbound allowance + bond + brokerage.
  Transport P&L = separately billed shipping - transport costs not already deducted
  for CNF. Net shipment P&L = gross product P&L - shipment expenses + transport P&L.
- Company-wide overhead is not silently allocated to shipments. These figures
  remain management estimates where costs are not confirmed, and unknown costs
  remain unknown. Calculations explain existing order totals; no book entries change.
- Primary report groups: period result, sales/transport, profit/cost review and
  operating expenses. Monthly comparison starts with six essential totals, with
  an optional full-column view. RTM wire explanations appear in both report bases.
- December 1 QA: all 95 focused engine/selection/order/invoice tests passed (11 +
  20 + 48 + 16). Full isolated browser suite passed, including mixed shipment
  source groups, invoice/bill actions, expense choices and manual refresh. Saved
  Elite/AMERICA 1736 snapshot replay passed at 1440/390/320 pixels using the
  Texas-only supplier pool. This is not a claim of authenticated live verification.

### AAS deployment and remaining live check

- December 1: main advanced to 86a6d3f5; hosted production build
  dpl_EqW3pxqTM3WvfYQVLUyLskQLkXry passed and was promoted. Resolving
  nexttrade-hub.vercel.app returned that deployment. Login returned HTTP 200;
  the report API rejected unauthenticated same-origin access with HTTP 401.
- All 160 focused regression tests passed, plus isolated browser tests. Live
  GET-only database reconciliation matched old/new invoice populations and sales
  line amounts for June through November. November shipping remains unknown in
  both reports; the full-period check now preserves null rather than summing an
  unknown month as zero. No source records were changed.
- December 1 signed-in live QA: June loaded successfully. Total sales $441,069.28
  includes $40,064.52 selected Nextrade sales. KTC order costs $255,466.11 and
  order profit $145,538.65 matched the drilldown. Costs remain estimated.
- Elite AMERICA 1758: invoice opened with $6,431.60 goods + $150 surcharge.
  Gross product P&L $2,558.65 - shipment expenses $1,251.46 + transport P&L
  $150 = net shipment P&L $1,457.19. AMERICA 1736/HANCO: invoice opened with
  $32,303.60 goods and CNF notes; $20,608.96 order costs yield $11,694.64 profit.
  Its product pool is Texas-only, $15,032.12 / 61,910.075 lb; allocated product
  cost is $12,351.38. All seven supporting bill links opened the correct records:
  14363, 14360, 14618, 14614, 14368, 14371, 14372.
- June RTM reconciliation visibly showed $76,000 sent, $13,447.36 allocated,
  $62,552.64 provisional fees, no explicit fees/refunds. Allocations are explanation
  rows, not additional expenses/withdrawals. Linked Skeen bill 5132 opened at
  $13,447.46, paid $13,447.36, $0.10 remaining, PENDING validation, no attached file.
  No payments, source categories, invoice selections or bill validation changed.
- Live QA caught cached results disappearing after a permissions refresh while
  returning from a bill. Same permissions arriving in a different key order
  changed accessKey; fix must canonicalize ordering but still clear financial data
  on real permission, user or role changes. Other bill returns and switching
  cash/profit views retained the successful report timestamp without recalculation.
- Fix 92c1dd4b deployed READY at dpl_7xcwKeXPhq8t7U2uPKXsyDBJxMFr on the
  production hostname. Seven permission-key regressions passed, plus rerun
  engine 48, order 16, RTM/selection 20, route 35, imported-invoice 11, origin 12,
  backend 18 and drilldown/bridge unit checks. After reload, live June totals and
  AMERICA 1736 -> Bill 14618 -> Back retained the report and expanded cost evidence.
  Rechecked after more than two minutes: Last successful remained 06:26:16 ET,
  totals and shipment drilldown remained loaded, with no manual recalculation.
- Post-deploy live expense drill: RTM provisional fees contribute $62,552.64 once.
  Professional fees total $72,802.64 also contains two separately categorized
  bank expenses ($10,000 and $250); their classification was not certified or edited.
  Skeen 5132 appears under Not counted with Added to operating expenses here: $0.00
  and Possible order cost overlap; not added to expenses until allocation is verified.
  Do not relabel this pending evidence as confirmed matching. Original wire rows,
  allocation explanations and supplier bills must never become three deductions.
- Financial completeness is NOT certified: account coverage remains unverified,
  pending bills make the full operating result unknown, and November still has
  unresolved shipping/unit inputs. These are not zero amounts.

### Nextrade order profit clarification (December 1, owner decision)

- Add a distinct Nextrade order profit metric and include it in Total order profit.
  Below the combined total, show a smaller Included Nextrade profit figure.
- Latest clarification: the EXISTING product-cost setup is the reference for
  Nextrade P&L, not a separate new cost-entry system or ad hoc invoice/bill match.
  Map each imported product to that established product identity, then resolve
  its rate using the existing applicable cost rules, date, location and unit.
  Relevant existing surfaces: ProfitabilityTab.jsx product Set-up and supplier
  description links; PnLTab.jsx dated Product costs. Do not silently interchange
  their precedence: disclose the selected source and reuse the established resolver.
- Nextrade order profit = selected Nextrade invoice sales minus ONLY the product
  cost allocated to those sales through that setup, with NexPac product bills as
  underlying evidence where configured. Show quantity x applicable rate, unit,
  source/effective date, estimate/review state and a link to the existing cost setup.
  Do not use all monthly Nextrade expenses as that product cost. Freight, trucking,
  commissions and general overhead remain separately classified; do not silently
  absorb non-product lines of a supplier bill into product cost.
- Invoice-month recognition: the allocated product cost follows the sale month,
  not the supplier payment month. Retain original dates and bill references.
- Expense review must still show the allocated source portion, marked Already
  included in Nextrade product cost, contributing zero a second time. Partial
  allocations suppress only the allocated portion, not the whole supplier bill.
- A bill/order/transaction identity must connect the allocation and expense record;
  vendor-name matching alone is insufficient. Avoid overlap with product costs
  already used by KTC orders. Shared bills require explicit portions and conserved
  totals; each cost portion may contribute once across the included report.
- Invoice exclusion must remove that sale and its order-profit contribution;
  expense treatment must be recalculated from included allocations, not stale flags.
  Product cost is required even when the general Include NextTrade expenses switch
  is off. That switch controls additional expenses, not whether margin has costs.
- Missing/ambiguous product mappings or costs show Cost needs linking and unknown profit,
  never sales-as-profit or a fabricated zero cost. Display known subtotal separately.
  Current sales-only import does not prove those mappings; implementing this metric
  requires reusing the product-cost setup and retaining allocation evidence before
  publishing reliable totals. An estimated product rate alone is not evidence
  that an entire supplier bill was consumed; expense suppression must remain tied
  to the identified portion so unrelated costs are not removed.
- Acceptance: one invoice/one bill, multiple invoices sharing a bill, partial bill
  allocation, sale/bill in different months, excluded invoice, included KTC/NT
  overlap, missing cost, and cash view (payment counted once, independently of
  profitability reclassification). No source-company book entries are rewritten.

### Invoice-level P&L drilldowns (December 1)

- Every shipment's Gross product P&L, Shipment expenses, Transport P&L and Net
  shipment P&L amount opens its own calculation beneath the summary. Scope is the
  exact invoice, release and currency, not all bills sharing a customer or month.
- Gross shows goods less supplier cost and included CNF transport; expenses shows
  commission, inbound, bond and brokerage; transport shows billed shipping less
  transport not already deducted as CNF; net shows goods plus billed shipping less
  total order costs. Each expands only its relevant cost evidence and bill links.
- Customer invoice descriptions remain available. Purchase-average allocations
  remain estimated even when source bills are validated. Missing costs do not
  become zero. No new calculation fetch, accounting mutation or duplicate expense
  is triggered by opening/closing a drilldown.
- Pre-release: 20 order/helper cases, server-render checks for all four controls
  and panels, and existing bridge/drilldown unit checks pass. Live clicks required
  after deployment; Nextrade product-cost integration remains a separate change.
- Released a82d6e4c, production deployment dpl_D2aXfwRen78dTV13Zxgoxp2eXv4a READY.
  Signed-in live verification opened all four metric panels for AMERICA 1736 and
  AMERICA 1758; formulas match their displayed amounts. Product evidence inside
  the new 1736 net-profit panel opened Bill 14363 and Back retained that panel.
  Elite invoice reopened correctly at $6,581.60. June report successful timestamp
  stayed 06:35:18 ET across these local drills. Desktop screenshot checked; 390px
  and 320px calculation panels had no horizontal overflow; viewport restored.
- Scope remains important: these are KTC shipment/invoice drilldowns. The newly
  clarified Nextrade product-cost/total-profit integration is specified above,
  not implemented or certified by this presentation-only release.

### December 1 follow-up: cost completeness and report selections

- Total order costs must include selected Nextrade goods costs even when additional
  Nextrade expenses are switched off. Total order profit includes Nextrade sales
  less those costs. Internal operating result must not add those sales a second time.
- Add accessible sales and expense selection controls in this report, not only in
  the source-company screen. Include excluded records so choices can be reversed.
  Each expense/category choice remains scoped to its displayed month and basis,
  including when reviewing all months. Preserve source books and bank movement.
- An invoice-level management exclusion removes its sales and associated order
  costs together. It must not reallocate its physical quantity to other invoices.
- A read-only database check found 26 June Nextrade invoices, 16 selected with
  sales of $40,064.52, and no imported lines with quantities. Their journal export
  is not sufficient to calculate per-product cost. Do not infer quantity from
  sales dollars or copy KTC costs based only on a similar release number.
- Unknown Nextrade product cost must propagate to total costs and profit, with
  separate known KTC amounts and actionable missing-evidence detail. An unknown
  cost is not zero. No existing invoice selections are reset by this upgrade.

### Next build only: release 1003 switch

- After the current release is deployed and verified, add a management-report
  switch to exclude releases whose number starts with 1003, their revenue, and
  their directly associated costs and expenses. Do not implement in this release.
- For shared bills, exclude only the allocation belonging to those releases.
  Preserve unrelated allocations, source books, and the no-double-counting rules.

### Current release selection acceptance

### December 1 active delivery ledger (later clarifications take precedence)

- PRODUCTION CONFIRMED: Vercel production alias is READY on commit 59e109a8,
  badge AAU, "edit bank split categories in both reports". Previous live shipment
  drills and invoice/bill navigation remain the baseline; this check is deployment
  evidence, not a fresh browser certification of AAU.
- LOCAL, NOT DEPLOYED: commit 5d0e5f18 adds explicit income/sales/expense choices,
  shared monthly selection revisions and Nextrade product cost/profit detail.
  Its cost strategy must be reconciled with the later KTC-pays-bills clarification
  before release. Do not blindly push this branch over the newer production commit.
- LOCAL, TESTED, NOT DEPLOYED: active eligible unvalidated bills now count as
  provisional operating expenses; total and category notices and row review notes
  explain their status. Saved exclusions and order-cost overlap guards remain.
  Engine 52 checks, report-selection 21 checks, selection-state 23 checks and
  cash UI unit drilldowns pass. Full build and live verification remain open.
- OPEN: with both company switches on, prefer the KTC representation of each
  linked expense; add only verified Nextrade portions not already counted.
  Current code instead reserves linked mirror bills for the Nextrade overlay.
  Reconcile exact identities/portions, not category names or coincident amounts.
  Document counted KTC, incremental Nextrade, duplicate/order-cost exclusions,
  user exclusions and unresolved allocations within each category drilldown.
- OPEN: total order profit = selected total sales (including Nextrade) minus
  total order costs. Existing product bills must move between cost/expense
  presentation without a second deduction. Remaining overhead is deducted only
  in internal operating result. Do not fabricate cost from missing quantities.
- OPEN: RTM linked bills, residual professional fees, cross-month reconciliation,
  estimate-to-bill replacement, CNF weight proration and invoice/bill links remain
  regression requirements alongside the new changes; none is dropped.
- OPEN ACCOUNT COVERAGE: read-only June-November query found 27 KTC account-feed
  identities representing these labels/masks: Business Premium Checking 8311;
  M&T Simple Checking 8303; PLAT BUS CHECKING 6338 and 6353; Money Market KTC 5952;
  PNC Checking 9704; M. KANDIL cards 3774, 3932 and 6337; Cash on Hand (private).
  Multiple feed identities are not additional physical accounts. Superadmin can
  see private accounts. No account-ID orphans found in the queried KTC bank rows.
  M&T 8303 and Cash on Hand have no bank_transactions in that window; that is not
  proof of no real activity. Credit-card activity is separate from bank cash.
  Sources found: Chase 772 rows (266 marked duplicates), PNC CSV 55, M&T PDF 5,
  M&T Bank 4 (3 duplicates). These are raw rows, not included financial totals.
  Historical Wave coverage and alternate cash-on-hand storage still need tracing.
- NEXT BUILD ONLY: the 1003 release/exact-associated-expense exclusion switch.
- No accounting records, source categories, paid states or validation states
  were changed by these read-only checks or local report changes.

### Selection controls

### December 1 original invoices and cost mapping

- Captured and separately saved 63 currently included original Wave invoices,
  83 lines and USD 139,562.62. All 79 imported invoices and 16 exclusions retain
  their prior source fingerprints and selection revisions. No KTC postings changed.
- Quantities: 364,705 lb of products; Bal Trading 1001-1617 AFOC is 5,630 yards
  by explicit owner confirmation. Thirteen service lines are not product weight.
  Retain source descriptions, unit prices, exact line amounts, original Wave URLs,
  and owner-confirmed unit provenance. Do not infer weight from sales dollars.
- PDF download permission was declined. No PDFs were downloaded and no alternate
  download route is authorized. Saved evidence is the previously read original
  rendered invoice tables, not a claimed PDF archive.
- Nextrade's own books must have a Product Cost Mapping section. Match exact
  product code plus unit to existing active product-cost groups, with explicit
  Save, revision conflict protection and audit history. Never change KTC aliases,
  imported invoice values, invoice exclusions or source accounting entries.
- Mappings are references, not a new manual cost ledger. Show missing mapping,
  unavailable rate, incompatible units and unresolved bill portions as unknown.
  Mapping a product does not itself confirm an actual supplier cost. Services
  remain outside goods-cost mapping; pounds and yards are never interchanged.
- Report and invoice details must expose the captured original quantities/units
  and links. Product costs use the existing cost setup; linked supplier portions
  already counted in order costs must not be deducted again as KTC, Nextrade or
  RTM expenses. Refresh reports manually after a mapping change.
- Production rechecked at AAX / d3e5aea8. Preserve AAV Work Feed activity, AAW
  freight/trucking deduplication and AAX missing-weight queue when releasing.
  Mapping/report integration remains local until build and live checks pass.

- December 1 clarification: eligible active KTC operating bills are included by
  default even before validation and regardless of payment status. Show an
  "Includes unvalidated bills" count and subtotal, plus a review note on each
  underlying bill. Validation changes evidence status, not a second deduction.
  Saved category/item exclusions remain authoritative. Disputed, inactive,
  duplicate/order-cost overlaps and non-expenses keep their separate safeguards.
  Cash movement still counts actual posted payments, never an unpaid bill.
- Read-only example checked: PEC-MGMT-2026-06, Premier Executive Consultants,
  dated June 1, 2026, USD 15,000, active, pending validation, not disputed; no
  vendor_bill_payments or company_bill_links rows found for this bill. Absence
  of a recorded payment is not independent proof that no payment occurred.

- Use explicit Include / Exclude dropdowns for sales invoices and income/expense
  rows; categories also allow group selection with a Mixed state. Keep excluded
  items available so the user can reverse the choice from the same report.
- Cash-income exclusions change filtered management movement, not actual bank
  movement or accrual sales. Refunds stay in expense selections. Transfers and
  unverified/ambiguous allocations cannot be forced into income or counted twice.
- Sales and expense editors share the latest saved monthly revision. Alternate
  edits without automatic report reloads or overwriting an earlier choice.
- The release 1003 switch above is explicitly deferred, not part of this release.

### December 1 cost-mapping verification update

- This entry supersedes older deployment statuses above. The mapping section and
  original invoice evidence have been deployed and exercised in the live Hub.
  AF2C / lb was saved against the existing Grade A Seconds / AF2C group and
  survived reload; its first revision and audit event were verified. Other
  mappings remain unset rather than guessed. Group choices show their existing
  product alias where display names repeat.
- Included/excluded invoice headers remain unchanged: 63 included, 16 excluded;
  selection/source fingerprint 5ca4a474ee044c86552f7af79f87a6f0. Evidence is
  separate from original books and does not rewrite imported invoice lines.
- June live report includes USD 40,064.52 of Nextrade sales in USD 441,069.28
  total sales. Incomplete Nextrade product costs withhold combined order profit,
  not silently value those costs at zero. Older report contracts lacking the
  Nextrade cost metrics must also display an explicit incomplete-cost notice.
- Merge the concurrent AAY expense selection improvements before final AAZ
  release. Retain the owner's KTC-first linked-expense rule, unvalidated-bill
  inclusion, explicit saved selections and manual refresh. Do not reintroduce
  the older blanket exclusion of a KTC mirror bill merely because an NT link
  exists. Linked records explain the counted portion; they are not extra costs.
- Focused mapping tests: 18 pass; original evidence tests: 27 pass; NT adapter,
  conservation and mapping UI checks: 33 pass; core profitability checks: 52
  pass. Repeat affected UI checks after merging concurrent expense controls.
- Broad accounting runner is NOT green: AAX d3e5aea8 and mapping b98559db each
  produce 292/347 passes and the same 55 normalized failures, with no new
  failures in that comparison. This is not certification of all accounting.
  Later merged changes still require their own focused checks and live QA.
