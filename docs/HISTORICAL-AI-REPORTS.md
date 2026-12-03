# Historical AI Reports release

In **AI Assistant → Reports**, a super admin can run a template or ask a plain-language question. Both paths use the same report calculations and show coverage, source rows, and CSV downloads. Try “Who paid the most each year since 2021?” or run **NexTrade operating expenses by category** across May and June 2026.

## NexTrade expense source

The Wave cash-ledger export reconciles to all 73 account-section debit and credit totals across 11,646 dated transactions. The private release snapshot contains 1,409 qualifying USD operating-expense entries. It includes expense credits and excludes product cost and management fees. The original CSV and transaction descriptions stay outside the release.

The Hub reads that snapshot through May 31, 2026 and uses NexTrade bank activity starting June 1, 2026. This date boundary prevents older Hub bank copies from counting twice. The earliest and latest posted expense entries in the snapshot are April 26, 2021 and May 29, 2026.

The Hub's Supabase project already has the checksum-verified snapshot. Its table grants the server read and insert access and denies direct access to browser roles. For a fresh environment, install `sql/historical-report-sources.sql`, run `node scripts/connect-nextrade-ledger.mjs "<Wave CSV>"`, and check `matchesRelease` before using the same command with `--upload <Supabase project ref>` and that environment's service credentials. The importer reads the stored snapshot back and verifies its checksum.

## Warehouse coverage

- The Hub's Canadian receipt archive ends January 16, 2024. December 2023 has no recorded received weight. Its separate outbound archive runs through April 30, 2024.
- The November 14, 2026 production warehouse backup has finalized Canadian receipt rows in every month from November 2023 to November 2026. It has 11,951 Canadian scan logs with positive weight and 59 with blank weight. Texas warehouse locations have 30,452 positive-weight scan logs from June 2021 to November 2026. These are backup coverage checks. The report still needs the live grade feed for post-archive inbound coverage.
- On December 3, the Warehouse production grade-flow endpoint returned `404`, staging returned `401` without credentials, and the production receipt lookup returned `401`. That receipt lookup takes explicit IDs or references and cannot enumerate full history. When grade flow is released, verify a live authenticated response, compare the overlapping Canadian months, and check a Texas period. Keep the current coverage notice visible until that passes.
- The customer shipment report uses dated Hub releases and the Canadian outbound archive. The warehouse backup has Texas release headers dated as early as June 25, 2021. Early Texas scan-out records still need a connected source and reconciliation against the Hub. The payments report uses dated, linked USD Hub invoice payments.

## Release checks

- Run `node __tests__/test-historical-ai-reports.js`, `node __tests__/test-v55-83-nl-ai-reports.js`, and `node __tests__/test-v55-83-yh-canada-history.js`.
- Run `node __tests__/test-historical-report-sources.mjs` with `PGLITE_DIR` pointing to the local PGlite test installation.
- Run `npm run build`. At release, sign in as a super admin and run the same date range through a template and a plain-language question. Open a row and compare its detail total, then check coverage messages for a month outside the warehouse feed.
