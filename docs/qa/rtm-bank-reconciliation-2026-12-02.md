# RTM Bank Reconciliation - ABH Release QA

## Scope and location

- User authorized deployment on December 2, 2026.
- Original session: Clarify professional fee deductions; thread 01a2370d-c20a-70b1-aa03-ee7d35107d5e.
- Isolated branch/worktree: codex/rtm-wire-reconciliation / .codex-rtm-wire-reconciliation.
- Legacy menu: Accounting > Buying > RTM Wires > After sending > Reconcile bills.
- New menu: USA Finance > Money out > Wires > RTM Wires.
- Prepare a new wire opens the existing Wires workflow, which is not replaced here.

## Financial behavior

RTM bank debits are settlement evidence, not a second KTC withdrawal or expense.
Already-recorded bill payments are reused. Missing payment history is recorded only
after the user selects validated bills, earlier same-currency KTC funding, exact
amounts, a reason, and confirms that RTM already paid. This does not send money.
The existing hub_party_record_paid writer remains responsible for funding and bill
balances. Funding remains linked to its original KTC transfer. Partial bill amounts
are supported. Bill allocations plus the RTM bank fee must equal the debit exactly.
Unlinking preserves payment records and funding allocations. Repeated requests are
idempotent; active bank/payment evidence links are unique. No automatic matching.

Existing profitability logic is retained: bill allocations reduce the unexplained
RTM professional-fee amount instead of being added to the full funding amount.
Unallocated funding remains provisional professional fees until reconciled.
This release adds evidence metadata; it does not recalculate historical source books.

## Passed before release

- node scripts/test-rtm-bank-reconciliation.js: 14 isolated PGlite SQL cases and
  decimal/allocation checks. Covers atomic rollback, insufficient funding, currency,
  validation, open-wire reservations, split funding, retries, duplicate prevention,
  unlink/rematch without duplicate payments, RLS and execution grants.
- node scripts/test-rtm-bank-route.js: authenticated identity, permission gates,
  private/payroll evidence, read-only loading, exact balancing, malformed input.
- node scripts/test-profitability-cash-flow.js: 56 synthetic accounting cases.
- node scripts/test-profitability-cash-ui.js --unit: bill bridge, drilldowns,
  KTC-first evidence, month/full-period controls and permission boundaries.
- node __tests__/test-v55-83-abg-frame-parity.js: 234774 assertions, zero failures.
- npm run build: passes with non-secret placeholder Supabase credentials in the
  isolated worktree. Vercel builds with its configured production environment.
  Existing viewport/themeColor and Browserslist warnings remain.
- Browser fixture with the actual React component: reuse 400, add 590, fee 10,
  balance to 1000; approve, reopen, open bill, unlink, retain both payments.
  Desktop and mobile layouts inspected. No real payments used in these write tests.
- Additive migration rtm_bank_reconciliation_evidence applied. New tables have RLS;
  anon has no read access, authenticated has no direct write access, server has access.

## Verification boundary

The isolated SQL suite uses fixture implementations of the existing payment writer
and funding state function, not a restored production database. Live writer and
schema contracts were inspected read-only. Live browser checks after deployment
must verify the real queue, eligible bills, funding and bill navigation. Do not
approve genuine payments merely to test the screen. Production reconciliation
requires the operator's evidence and deliberate approval.

## Deployment

Use the single existing process: Git main push -> Vercel Git integration. Do not
start a parallel CLI production deployment. Concurrent root-worktree edits are
outside this change and must not be reset or staged.
