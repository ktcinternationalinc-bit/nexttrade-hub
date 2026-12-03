# Hub screen consolidation map

December 3, 2026. Baseline v55.83-ABT (59bb31b7), including the ABP menu and ABS Work Feed. Proposed homes are for area-by-area acceptance.

## Function register

The [current screen register](../__tests__/fixtures/hub-screen-register.json) inventories 71 screens across 760 rows. It supersedes the November 25 inventory of 70 screens and 563 items inside those screens. Use each current register row as the source record for its action, view, dialog or export. Its existing home is **Keep** unless an explicit move, merge, shared detail or decision appears below. Use the destination key and action name together to track a function through a move. Count the global header and the Accounting return bar separately from the 71 destinations.

The [navigation registry](../src/lib/hub-nav-registry.json) is the machine-readable screen map. The [parity test](../__tests__/test-v55-83-abg-nothing-lost.js) matches the registry against live source tabs and the action register. A hidden menu entry needs a known entry point such as a dialog, search result, alert, Work Feed or an approved deep link before anybody calls it unreachable.

## Destinations by workflow

Each set of keys below names the current destinations that a proposed home must preserve. Accounting keys use the `accounting:` prefix.

| Current destinations | Proposed home and disposition | Acceptance evidence |
| --- | --- | --- |
| `dashboard`, `accounting:waiting`, `calendar` | **Keep** My day. Home and Work Feed, Waiting for me, and Calendar each keep their own entry. | Personal/team permissions, alert navigation and Back, Calendar filters, daily tasks, signed-off actions. |
| `accounting:invoices`, `accounting:all_invoices`, `accounting:proformas` | **Merge** the three lists into Invoices with preserved document views. **Shared detail** for the same invoice reached from records, reconciliations and Work Feed. | See invoice acceptance below. |
| `accounting:customers`, `accounting:customers_overview`, `accounting:balances`, `accounting:ledger`, `accounting:arhistory`, `accounting:arrival_reminders` | **Move** directory, balances, ledger and history to Customers & collections. Arrivals & payments keeps a first-level entry. **Shared detail** for the customer’s balances, invoices and collection actions. | See customer and collection acceptance below. |
| `accounting:books_home`, `bank`, `accounting:review`, `accounting:all_txns`, `accounting:categories` | **Move** links into Banking. Keep views for bank accounts, matching, transaction review, and categories. | Private and payroll scope, date floor, connection/company separation, duplicates, split totals, partial allocations, unmatch, category history and export. |
| `accounting:bills`, `accounting:purchaseorders`, `accounting:wires`, `accounting:rtm_wires`, `accounting:cash`, `accounting:nextrade`, `accounting:rtm` | **Keep** distinct operations. **Shared detail** for Bill evidence reached from Wires and Warehouse Check. | Collapsed bill evidence, one wire’s own bills and partial shares, validation before new wire, proof/signer history, vendor ledger and company scopes. |
| `accounting:orders`, `accounting:recon`, `ntwarehouse`, `ntwarehouse-staging`, `customs`, `shipping` | **Keep** Orders, Reconciliation, Live Warehouse, Warehouse test copy, Customs and Shipping rates. **Shared detail** for order evidence reached from Work Feed. | Known release and source, return to the correct checklist, archive and reminders, distinct staging entry and tester access, no warehouse writes from navigation. |
| `accounting:dashboard`, `accounting:pnl`, `accounting:profitability_cash_flow`, `accounting:period_stats`, `accounting:forecast`, `accounting:profitability`, `accounting:sales_report`, `accounting:clickbooks_reports`, `accounting:journals`, `accounting:monthend`, `canadahistory`, `accounting:wavehistory` | **Move** report links into Reports & closing. **Keep** each calculation, journal workflow, history and close entry. | Compare company, period, basis, currency, source and freshness on the same data snapshot. Preserve exports, filters, privileges and drill-downs. |
| `openaccounts` | **Decision needed** on the long-term home. Keep the current entry during invoice and collections consolidation. | Reconcile manual entries, multicurrency statements, mini-invoices, attachments and overlapping customer balances before moving. |
| `sales`, `quotes`, `customers`, `treasury`, `egyptbank`, `checks`, `debts`, `reports`, `warehouse`, `inventory` | **Keep** the ten Egypt destinations in the new menu. **Decision needed** on shared ownership of Customers, Reports, Warehouse and Inventory. | Each destination opens with the switch on and off. Confirm EGP and business scope, bilingual controls, view/edit rights, import preview, attachments, printing and exports. |
| `tickets`, `comms`, `dailylog`, `crm`, `sourcing` | **Keep** current Team entries. **Decision needed** on a shared customer activity surface once timeline ownership is accepted. | Tickets and private attachments, communication history, CRM access and sourcing approvals. |
| `settings`, `admin`, `import`, `accounting:company`, `accounting:wavehub`, `accounting:clickbooks_admin`, `accounting:audit`, `releases`, `systemtickets`, `ai`, `social`, `brand`, `seo` | **Keep** Set-up and tools with their existing authority. Accounting set-up stays in the Accounting styling pass. | Role controls, audits, recovery, import history and settings remain visible only to authorized people. Exercise release status and super-admin tools with their real guards. |

## First acceptance area

The functions below are the first proposed moves. Accept each row as a workflow, including the denied-role case. Current guards follow the actual action as well as its menu visibility.

| Function | Current entry and proposed home | Scope and check |
| --- | --- | --- |
| Browse and find invoices | `Invoices` and `All Invoices` → Invoices, with All/Open/Paid/Draft and archive views | Compare record IDs and invoice totals for the same company, currency, date range and history floor. Preserve search, sorting, view filters and CSV. |
| Browse and find proformas | `Proformas` → Invoices › Proformas | Preserve distinct numbering and draft previews. Confirm a proforma has no invoice-balance side effects. |
| Create or edit invoice | Invoice list, customer entry, Orders and direct edit link → shared Invoice editor | Exercise create/edit switches separately. Save and reopen the same document, with correct identity, prices, discounts, currency, terms, shipping and audit trail. |
| Approval, reopening, void and credit | Invoice details and permissioned actions → same Invoice detail | Exercise allowed and denied users, existing restrictions on payment matches and approval, and history on old records. Confirm Back retains list filters. |
| Print and PDF | Invoice and proforma document actions → same document preview | Render with embedded logo, language, addresses, page breaks, invoice identity and original amounts. |
| Proforma links and signed uploads | Proformas and a linked invoice → Invoice detail › Related documents | Test link and unlink both ways, history and version retention. Signed-file acceptance uses an authorized staging fixture. |
| Customs invoice | Parent invoice action → Invoice detail › Customs documents | Verify every version belongs to the parent and remains excluded from balances and reminders. |
| Shipment detail | Invoice and Order detail → shared shipment view linked by release | Verify multiple releases, exact invoice lines, release/container references and freight/trucking visibility. Keep late and disputed evidence distinct. |
| Customer directory and duplicate review | Customers, customer search and duplicate review → Customers › Directory | Preserve contact and language data, company and customer scope, access to merging/review, and list filters. |
| Customer balance and overview | Customers Overview and Open Balances → Customers › Balances | Keep invoice amount, customer net, amount due and overdue separate. Confirm payment allocations, credits, opening balances and currency boundaries. |
| Statements and AR history | Customer Ledger, AR History and statement exports → Customers › Statements & history | Match filters, events, opening balances, dates, source and exports. Test redaction and forbidden date ranges. |
| Collection and arrival reminders | Arrival & final-payment reminders and invoice/customer links → Arrivals & payments | Keep per-release stage, due dates, recipient, language, office copy, attachments and send history. On staging confirm paid or unverified shipments stay out of automatic reminders. |
| Search, notifications and Work Feed | Existing exact record jumps → same canonical record detail | Test spreadsheet-free origin and Back for invoice, proforma, customer, bill, wire and order. Test browser Back, refresh and expired or unauthorized targets. |

## Sign-off

Max accepts the proposed Invoices and Customers homes. The release reviewer then uses the register to test each moved action with matching before-and-after fixtures, including every reachable legacy entry, a narrower role, a staff history window, desktop and mobile. Record each signed-off disposition in the register before removing an old entry. The separate accounting migration uses its own reconciliation, accountant review and cutover approval.
