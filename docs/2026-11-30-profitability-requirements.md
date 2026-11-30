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
