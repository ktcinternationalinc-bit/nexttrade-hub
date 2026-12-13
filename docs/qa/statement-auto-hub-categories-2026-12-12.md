# AHE: Statement Automation and Hub Category Review

Owner: Codex. Authorized by Max on 12 December: implement automatic statement reconciliation, use the latest build without waiting for Claude, and deploy tonight.

## Scope

- Baseline: AHD `5285026bcec63cc22d90d3e7c919cd3bffa485fd`. Preserve AHC's existing RTM paid-through rule.
- Automatic matching and reconciliation now use one atomic, service-role-only database function. Source rows are locked and compared with the server's matched snapshot. A failed final reconciliation rolls back ticks, statement revisions and audit events.
- Matching refuses a missing/wrong PDF account, different account type or statement dates, unread/invalid PDF lines, balance mismatch, gaps, ambiguous matches, restricted lines and stale revisions.
- Already-uploaded PDFs can be retried with Reconcile automatically. Unknown responses trigger read-back, not a compensating write or blind retry.
- AHD's prior archive reconciliation preservation remains unchanged. Uploading a PDF does not erase prior reconciliation.
- Readiness category/payroll actions open Hub Income & expenses in the tax year being reviewed. Missing payroll classification is a Check, not proof of nonpayment. Confirmed or uncertain bank category saves invalidate cached report answers.
- No category backfill, bank-history merge, financial amount change, RTM redesign, inventory or bond change.

## Verification

- Focused reconciliation checks: 159 passed, including actual PGlite execution, failed-final-balance rollback, changed source amounts, duplicate IDs, stale revisions, permission denial and all twelve irregular 2025 statement periods.
- Browser fixture: 6 passed on the real statement panel, synthetic API/PDF boundaries. Wrong account and rejected match cannot reconcile; a committed reconciliation with a lost response is read back as locked, without undo or duplicate writes. Desktop and mobile controls remain visible with no page overflow.
- Full regression initially 463/465, then 464/465. The two failures were exact-prop assertions for the intentionally added category navigation callbacks. Assertions were updated to require those callbacks while retaining the original company, period, scope and permission checks. Focused accounting portal rerun: 107/107. Final full rerun recorded below before release.
- Production build passed after supplying the exact SDK version already listed in package-lock from an isolated build-dependency folder. Existing metadata/font and named-export fallback warnings remain; no dependency version or lockfile changed.
- `git diff --check` passed.

## Database Install

Migration: `statement_auto_reconcile_atomic`; source `sql/statement-auto-atomic.sql`.

Installed and read back on production. New function body MD5 `23e1a111d4726c93b2acfe81139e6ed3`. Anonymous and authenticated roles cannot execute it; service role can. Existing function bodies remained unchanged:

- accept archive: `6c43e520067d99a2f13dd06d0bb25b79`
- reconcile: `2d50357cf90b2ee4ca722cad388c9e3a`
- tick: `c3a12bbc8266980b77299002da6d5f74`

Before/after statement inventory: 19 open records. No business records changed during installation or QA. Synthetic data stayed local.

## Still Open, Not Claimed Complete

- Signed-in acceptance of this exact release, and actual reconciliation of existing user statements, are separate from synthetic testing.
- Recheck reasons appear in the current upload/detail result. Durable automatic-attempt history beyond existing reconciliation events is not added here.
- One-to-one identity mapping between imported history and separately edited bank-feed copies is not built. This release sends category review to the authoritative Hub editor; it does not falsely claim two-way synchronization or infer links from amount/date alone.
- Complete 2025/2026 tax coverage and accountant decisions are not certified by this release.
- Warehouse compact layout is already live as `2026.12.12-order-compact-a`; do not reinstall old files. Safe CBP auto-load/direct upload remains unfinished because the current report path rebuilds bond tracking. Do not test that path on live.

## Release Evidence

Final full regression: 465/465 required tests passed; the runner's one previously documented stale test remains excluded. Final production build exited 0. Browser fixture 6/6; focused reconciliation 159/159; accounting portal 107/107. All 12 Chase 6338 archive months for 2025 were independently read back as reconciled with zero difference after the SQL install.

Signed-in Hub access was confirmed read-only. Before navigation could start, Windows locked; a screenshot confirmed the lock screen. The user was asked asynchronously to unlock. No browser credential or session extraction was attempted. Signed-in acceptance remains pending, not represented as passed.

Exact release commit/deployment will be recorded in the shared release board after Vercel confirms production readiness.
