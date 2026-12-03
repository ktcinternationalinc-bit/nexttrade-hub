# Core Profitability Release ABO

## Candidate

- Base: tested6281c663 on productionABN9c4df337.
- Release-only changes: badge and What's New; calculation source unchanged.
- Excluded: snapshot work, Work Feed96140f0b follow-up, NT bill groupinge3c8ceae,
  unrelated bank edits and the queued Hub visual rebuild.
- Receipt automatic cost replacement remains OFF. No environment changes.

## Accepted Evidence

- Frozen core37/37 suites, unchanged source fingerprint and117-page build.
- Claude independently ran the37-suite gate successfully on a clean copy.
- A later native-Postgres process-start failure was not a SQL assertion failure;
  unchanged native concurrency tests passed4/4 on independent rerun.
- Actual-component synthetic browser tests: mapping32, order proof43,
  drilldown20, NT matching12, Work Feed baseline30, history notice7.
- Follow-up Work Feed business coverage is NOT accepted by these baseline tests.

## Approved Database Installations

Installed December3 after Max's explicit approval and connector confirmation:

- `pnl_inbound_cost_mappings_reviewed_6281c663`
  Source SHA256:
  `1f4c665ef3491a3c47662ccb9d61fc570f2df669fdfeee7b6b1590b1403172e1`
- `nextrade_exact_cost_matches_reviewed_6281c663`
  Source SHA256:
  `9aebdb5edf0c2311bd80cb4feee1293f05be25442e71365185755802bd5ec110`

Verified four new tables with RLS and service-only access. Guarded functions
are SECURITY INVOKER with fixed search paths and no anonymous/authenticated
EXECUTE. Inbound history is INSERT/SELECT-only for service role with mutation
guards. NT removal retains the match row and records removal audit fields.
Before/after aggregate fingerprints match for all six source tables checked:
bills, bill lines, receipt versions, NT invoices, bill payments and bank lines.
No source financial rows changed during installation.

Security advisors: four expected INFO notices for RLS tables without client
policies, consistent with the service-only design; no additional WARN/ERROR
findings versus preflight. Existing unrelated advisories remain outside this
release and are not represented as fixed.

## Release Gates Still Pending At This Record

- Release-badge build PASS: exit0,117pages; unchanged existing metadata and
  Browserslist warnings. Initial sandboxEPERM was resolved by permitted native
  build access, without source or dependency changes. Fresh main stillABN.
- Fast-forward push and Vercel READY remain to be observed.
- Authenticated live route/screen acceptance and production error review.
- Warehouse order_ids installation and HTTPS acceptance are separate;
  automatic receipt-cost activation remains off until those gates pass.
- Snapshot SQL is not installed. This release is not a tax-readiness claim.
