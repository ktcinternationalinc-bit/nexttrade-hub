# ACF: Warehouse Order Evidence Date Contract

## Defect And Scope

The live order-membership feed sends `shipped_date` as a warehouse-local
timestamp. The parser retained that timestamp while the reporting proof table
requires a `YYYY-MM-DD` date. The normalized order was marked usable but the
success insert failed its proof constraint. The date-only shipping cache would
also reject the saved proof on reload.

Normalize valid source dates at the parser boundary using the same calendar-day
convention as the shipping cache. Normalize the outbound log date for comparison
only. Keep original receipt data, timestamps, weights and hashes unchanged.
Invalid dates and different shipping days still prevent cost eligibility.

No migration, activation flag, inventory edit, bill edit, payment edit, or source
book change is part of this release. Automatic inbound costing remains off.

## Verification

- RED: parser output using a synthetic warehouse-format timestamp failed the
  actual migration's `pnl_inbound_order_reads_proof_valid` CHECK with SQLSTATE
  `23514` under the service role.
- GREEN: 130 tests passed across the feed, authenticated route, and real SQL
  migration suites. The integration test inserts actual normalized feed output,
  not a hand-built date-only proof. Route tests also reload the stored proof
  against the date-only current shipping row.
- Existing original-weight, ambiguous membership, receipt hashing, permissions,
  immutable history, failed-read recovery and concurrent-read checks passed.
- A private captured-feed replay retained its order membership and original
  scan-in weight basis. No source data or financial evidence is in this file.
- Full build and signed-in production refresh/reload must be verified after
  deployment. Local tests alone do not establish production success.

Command:

```text
node --test scripts/test-profitability-inbound-order-feed.cjs scripts/test-profitability-inbound-order-sql.cjs scripts/test-profitability-inbound-order-route.cjs
```

ACF builds on ACE and preserves the RTM bill-reduction release. The unrelated
Nextrade group-creation UI remains local and is excluded from this commit.
