# Monthly bank statements

Open **Tax Pack → Monthly bank statements**, choose the filing company and month, and select the account by its bank, currency and last four digits. Months start in January 2025. When two accounts have the same suffix, compare their internal account references. A super admin can register a statement-only account in its first known month, set its privacy and select its issuing bank. The Hub assigns an internal ID. Registering a separate account with an existing suffix requires confirmation.

## Archive and review

- **Add monthly statement** previews an already masked, text-based USD statement or a masked CSV made with the provided template. Supported PDF layouts show the issuer, a masked account ending, explicit statement period and currency, and a readable posting-date, credit, debit and balance table. The selected account must agree with the extracted suffix, currency and any verified issuer. The device sends the reviewed fields only.
- **Download statement PDF** creates a data copy with the period, issuer where available, masked suffix, currency, balances and dated amounts. The archive retains previous copies when a reviewer confirms a replacement.
- **Original statement** keeps an issued PDF, including a scanned PDF, as a separately encrypted original. The browser encrypts the exact file before transfer. Authorized staff can retrieve it and unlock it locally with its passphrase. The authorized custodian keeps the passphrase separately. The Hub cannot recover a lost passphrase. The archive can hold an original even before a typed statement is available. An encrypted document by itself does not establish any transaction or reconciled status.
- **Auto reconcile** compares the typed statement’s signed amounts and dates with the scoped ledger. It checks the opening balance, closing balance, statement arithmetic, completeness and ambiguous matches. Reviewers can match a line with the same signed amount and record a controlled reason, or mark an unresolved difference as an explained exception. The history records the reviewer, action, version and time. Reconciliation never posts a payment.
- A permitted reviewer can archive a document while ledger mapping or coverage is pending. A **Balanced** status requires verified coverage and passing checks. The source scope covers depository, checking and savings accounts. Card liabilities and investment holdings use different evidence.

## Activation

Install `sql/monthly-bank-statements.sql` first and `sql/monthly-statement-originals.sql` second. The migrations do not import bank files, grant review rights to existing users, register historical accounts or verify their opening balances.

Grant the intended accountant the filing company in Tax Pack and payroll access for full statements. To allow saving and reconciliation, a super admin also enables **Reconcile monthly statements** for that company. Existing history and private-account restrictions apply on each request. Granting statement review does not grant payment posting. Establish an authorized custodian for original-file passphrases before saving encrypted originals.

Current permitted feed accounts can be selected through their existing internal UUIDs. To reconcile historical periods, verify active dates, currency, privacy and identity against the accounting account register. Record an explicit internal ledger mapping and independently verified monthly opening/coverage in the scope and checkpoint tables. Resolve archive keys inside the database using the ledger’s existing internal key digest. A suffix, name, first observed transaction or bank connection alone cannot verify account identity or completeness.

KTC uses its Wave books before November 2026 and reviewed ClickBooks bank mappings afterward. NexTrade uses its own Wave cash import before June 2026 and Hub bank records from June. RTM uses its own bank ledger. Existing KTC 2025 archive evidence can appear for an unambiguous, permitted account. Archived evidence does not automatically establish every account or month as reconciled.
