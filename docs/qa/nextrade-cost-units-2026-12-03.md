# Nextrade Cost Unit Amendments

## Scope

Management-cost unit corrections are append-only annotations to captured invoice evidence. Original imports, invoice amounts, captured evidence, selections, bills and payments are not overwritten. Invoice readers, product mapping, exact supplier matching and report revision checks use the same effective unit.

## Storage Acceptance

- The approved production package was installed after the six backend suites passed on the frozen candidate. Existing function definitions were checked before replacement.
- Post-install checks confirmed RLS, service-only access, immutable history triggers and invoker functions. Browser roles cannot invoke the privileged functions or write amendments.
- Existing invoice/evidence counts and the evidence fingerprint were unchanged. No actual invoice corrections were inserted by the installation.

## Regression Commands

Run these from the integrated checkout, with repository test dependencies available:

```powershell
node --test --test-concurrency=1 scripts/test-nextrade-cost-unit-amendments.js scripts/test-nextrade-invoices-backend.js scripts/test-nextrade-cost-mapping.js scripts/test-nextrade-exact-cost-sql.js scripts/test-profitability-cash-route.js scripts/test-nextrade-invoice-evidence.js
```

The frozen backend candidate passed all 80 Node test entries. An integrated rerun completed 78 entries but hit machine V8 memory exhaustion in the mapping and amendment suites; that run is not a pass. Both affected suites subsequently passed individually with `--max-old-space-size=512 --v8-pool-size=1 --wasm-num-compilation-tasks=1` (mapping: 18 checks). The integrated review/record API passed 16 checks. The integrated manual-refresh browser fixture passed: a correction marks the report stale without changing displayed amounts or issuing a report request before Refresh. The invoice fixture passed on the permitted outside-sandbox Edge run, including desktop/mobile layouts, source conflicts, read-back, preserved amounts and selections. Live acceptance remains a separate release gate.

Independent review identified and fixed a pending-save navigation gap: aborting a request after server commit could lose cache invalidation. Deferred-save regressions passed for navigation and date changes, both late success and lost responses. Dispatched saves survive component unmount and invalidate once when settled; abandoned read-only reviews can abort without invalidation. No automatic report request is issued.

```powershell
node scripts/test-nextrade-invoices-ui.js
node scripts/test-profitability-cash-ui.js --unit-correction
```

Coverage includes exact source/revision pins, all-or-none writes, identical retries, allocation conflicts, wrong-unit matches, stale multi-page report snapshots, original evidence preservation, scope and access controls.

## Release Gate

Do not call the two real invoice corrections complete until the signed-in review screen is deployed, each reviewed original/current/proposed unit is verified, the confirmed save is reread, and original source hashes, amounts, selections and unrelated lines are checked unchanged. Keep real invoice details and identifiers in private working evidence, not this public repository.

After real amendments exist, retain the effective-unit readers in any recovery release. Rolling back to a reader that ignores amendments would reinterpret the unchanged original import units. Preserve the annotations and fix forward; never remove history to make an old application version appear compatible.
