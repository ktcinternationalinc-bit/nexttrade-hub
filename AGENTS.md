# Hub releases

## Standing rule for Hub accounting

- The Hub is the source of truth for KTC, RTM and Nextrade. Use the owning company's transaction and its current, authorized category, matches, splits, reporting date and reconciliation decisions. Preserve source records and audit history. Never require a fresh Wave import or an external Wave write to make a Hub correction effective.
- Every editing path, including tax reporting, must write through the same Hub accounting services. A correction after reconciliation follows the same rule as the original edit. Reflect it in both directions across transaction lists, matches, invoice balances, reconciliation, company totals, profitability, tax reports, drill-downs and newly generated exports. Preserve each report's basis, period, company scope, access controls and payroll restrictions.
- Count a confirmed bank movement once. Keep duplicates recoverable and excluded from active calculations. Preserve the signed statement and flag changed reconciliation evidence for review. Respect closed periods. Never silently re-sign, rewrite an issued report or match ambiguous records.
- Test both edit directions and a post-reconciliation correction. Check detail against totals, undo, restored copies, permission boundaries and stale open views before release.

## Release notes

For each user-facing Hub release, advance the top-left build badge in `src/app/page.jsx` and prepend a matching entry to `BUILD_HISTORY` in `src/components/WhatsNewWidget.jsx`. Check the release lettering already in use before choosing the next version. Write the release notes in plain language.
