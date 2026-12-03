# Grouped Nextrade Bills and Inbound Work Feed

## Release Scope

Integrated Claude's NT grouping candidate through `65f23df2` and Work Feed
candidate through `71a36775`, on top of ABR. No SQL, imported records, bill
validation, bank allocations or payments are changed by this release.

Nextrade bills have a separate Bills section with category, vendor and bill
levels. Group totals retain original bills; vendor aliases are presentation
only. Check numbers remain visible in the grouped unknown-payee section.
Group selection includes only eligible validated bills and never submits a
payment. Unvalidated bills remain visible and cannot be selected for a new wire.

## Corrections During Review

- The candidate put `billsSeq` inside `ValidateInline`, while the wire editor
  used it out of scope. Moved the ref to `WirePackagesPanel`.
- Group expansion state uses an own-property-safe dictionary.
- Existing XX test 64 assumed adjacent JSX props and failed on ABQ's added
  bill-navigation props. It now parses the actual JSX attributes while retaining
  every preset, return-navigation and RTM-link requirement.

## Verification

- Final native production build: 117/117 pages, exit 0. Existing metadata and
  Browserslist warnings only; no dependency changes.
- NT grouping helpers: 35/35. Wire review: 23/23. Nextrade bill/wire route flow:
  81/81, including validated-only new wires and preserved historical treatment.
- Combined tax-read, grouping, wire-review and vendor-balance runner: 19/19 Node
  tests, no failures/skips. Existing ABR report guards retained.
- Work Feed: independent server32/32, route36/36, state39/39 and actual-route
  browser6/6. Payroll reclassification and permission downgrade clear retained
  restricted details; ordinary same-scope outages do not falsely resolve tasks.
- Integrated receipt/RTM/NT gate: 36/37 with stable source. The only failure was
  local initdb startup timeout before SQL assertions. Isolated native PostgreSQL
  rerun: all4 concurrent-writer checks PASS; cluster stopped. Claude independently
  ran the unchanged Work Feed candidate's full37/37 gate.
- Actual React wire editor behavioral test: 9/9, no page errors or write/external
  requests. New-wire opening, partial/comma amounts, group expansion, same-payee
  races, payee-switch cleanup and unvalidated-disabled selection verified.
  Negative control against `65f23df2` fails with the original ReferenceError.
  The synthetic screenshots do not include full production styles and are not
  claimed as production visual acceptance. Live visual checks follow deployment.

## Safety And Limits

Local UI fixtures never save or send a wire. Production verification expands
groups and reads totals without making a payment. The existing Wires list has
automatic bank-matching behavior, so synthetic testing is used for wire-editor
actions rather than deliberately triggering production payment processing.
Warehouse live installation and automatic receipt-cost activation are separate.
This release does not certify historical tax coverage or resolve missing costs.
