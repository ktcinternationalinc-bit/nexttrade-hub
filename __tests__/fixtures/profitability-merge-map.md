# Merge map: every item on both screens and its new home

Generated from INVENTORY-profitability.md (Profitability · product · customer · invoice) and INVENTORY-cashflow.md (Profitability & Cash Flow). Nothing is removed; each item keeps its function in the new tab named.

## Count by new home (main tab)

| New home | Items |
|---|---|
| Company result | 151 |
| Containers & trucking | 113 |
| Whole screen | 112 |
| Every tab: drill-down under each number | 49 |
| Set-up | 40 |
| Products / Customers / Invoices | 36 |
| Cash | 20 |
| Customers | 10 |
| Invoices | 10 |
| Products | 2 |

Unmapped items: none.

## From Profitability (product · customer · invoice) (269 items)

| # | Area today | Item | New home |
|---|---|---|---|
| 1 | Menu | 📊 Profitability (product · customer · invoice) | Whole screen (header, filters, access) |
| 2 | Permission | (who sees the menu entry) | Whole screen (header, filters, access) |
| 3 | Permission | (fallback) | Whole screen (header, filters, access) |
| 4 | Permission | (server) | Whole screen (header, filters, access) |
| 5 | Permission | (editing) | Whole screen (header, filters, access) |
| 6 | Permission | (profit / margin) | Whole screen (header, filters, access) |
| 7 | Permission | (revenue — "researcher") | Whole screen (header, filters, access) |
| 8 | Permission | (history window) | Whole screen (header, filters, access) |
| 9 | Permission | (payroll) | Whole screen (header, filters, access) |
| 10 | Permission | (super admin only items) | Whole screen (header, filters, access) |
| 11 | Permission | (category pickers) | Whole screen (header, filters, access) |
| 12 | Deep link | (cost-group jump from NextTrade) | Whole screen (header, filters, access) |
| 13 | Deep link | (Work Feed task) | Whole screen (header, filters, access) |
| 14 | Header | 📊 Profitability — by product, customer and invoice | Whole screen (header, filters, access) |
| 15 | Header | 🔒 Sales, revenue, profit and margin are hidden for you (“P&L: See sales & revenue” is off). Costs, pounds, releases and the list of what remains open are all here. | Whole screen (header, filters, access) |
| 16 | Header | 🔒 Profit, margin and goods revenue are hidden. Your super admin can enable Show profit & margin in Settings → Banking & Accounting Access. | Whole screen (header, filters, access) |
| 17 | Header | From date (date input) | Whole screen (header, filters, access) |
| 18 | Header | To date (date input) | Whole screen (header, filters, access) |
| 19 | Header | Apply | Whole screen (header, filters, access) |
| 20 | Header | Working… | Whole screen (header, filters, access) |
| 21 | Header | Profit view — sales margins by invoice date. Operating expenses in P&L by period follow recorded payment dates. | Whole screen (header, filters, access) |
| 22 | Header | About this report / Hide details | Whole screen (header, filters, access) |
| 23 | Header | One-time setup before this report can run (5 steps: Supabase → SQL Editor → run sql/v55-83-SY-profitability.sql → Apply) | Whole screen (header, filters, access) |
| 24 | Header | Building the report… | Whole screen (header, filters, access) |
| 25 | Summary boxes | Goods revenue | Whole screen (header, filters, access) (top boxes) |
| 26 | Summary boxes | Transport charged | Whole screen (header, filters, access) (top boxes) |
| 27 | Summary boxes | Goods cost | Whole screen (header, filters, access) (top boxes) |
| 28 | Summary boxes | Commission | Whole screen (header, filters, access) (top boxes) |
| 29 | Summary boxes | Inbound allowance | Whole screen (header, filters, access) (top boxes) |
| 30 | Summary boxes | Outbound transport | Whole screen (header, filters, access) (top boxes) |
| 31 | Summary boxes | Profit (goods + transport) / Profit (known lines only) | Whole screen (header, filters, access) (top boxes) |
| 32 | Summary line | {pounds} lb · {n} invoice(s) · bonded / brokerage $X (standard $200 per Houston shipment) | Whole screen (header, filters, access) (top boxes) |
| 33 | Summary line | Actual bonded bills dated in this period: $X (n) — for comparison only, not added. | Whole screen (header, filters, access) (top boxes) |
| 34 | Summary line | ✓ the three views add up to the same totals / ⛔ the views do NOT add up — tell the developer | Whole screen (header, filters, access) (top boxes) |
| 35 | Summary line | N invoice(s) outside these dates share a release and were used for the cost split only | Whole screen (header, filters, access) (top boxes) |
| 36 | Warnings | ⚠ Pending adjustment — NOT final: N vendor credit(s) applied to bills in these dates (…) are not taken off the costs here yet… | Whole screen (header, filters, access) |
| 37 | Warnings | ⚠ N of M line(s) are incomplete. A margin is not called complete while something it needs is missing. | Whole screen (header, filters, access) |
| 38 | Warnings | show what is missing / hide | Whole screen (header, filters, access) |
| 39 | Warnings | (bills note) | Whole screen (header, filters, access) |
| 40 | Warnings | Amounts NOT yet placed on any product (they are not lost, and not in the profit above): | Whole screen (header, filters, access) |
| 41 | Warnings | Shipping-check flags list (red) | Whole screen (header, filters, access) |
| 42 | Warnings | Bill-problem flags list | Whole screen (header, filters, access) |
| 43 | Footer | Goods profit = invoiced goods − included CNF shipping − goods cost − commission − inbound allowance − bonded/brokerage… Bonded / brokerage … is $200 per Houston container (release 1002-), none on paper / foil containers or Canada (1001-)… | Whole screen (header, filters, access) |
| 44 | Global | Undo bar: "Category set to … for “…”. Undo puts back this line, the look-alike lines it filled and the rule it made. Offered for N hours." + ↶ Undo / ✕ | Whole screen (header, filters, access) |
| 45 | Global | Amber dot / amber dash (—) | Whole screen (header, filters, access) |
| 46 | Switcher | REPORTS group | Whole screen (header, filters, access) (tabs) |
| 47 | Switcher | 📅 P&L by period (goods · transport) / 📅 Costs by period (goods · transport) | Company result |
| 48 | Switcher | By product | Whole screen (header, filters, access) (tabs) |
| 49 | Switcher | By customer | Customers |
| 50 | Switcher | By invoice | Invoices |
| 51 | Switcher | SHIPPING group | Whole screen (header, filters, access) (tabs) |
| 52 | Switcher | 🚢 Containers (shipping cost) | Containers & trucking |
| 53 | Switcher | ⚖ Estimate vs Final (shipping) | Containers & trucking |
| 54 | Switcher | 🚚 Inbound trucking (Kronos) | Containers & trucking |
| 55 | Switcher | ⚙ Set-up: names, units and supplier links | Set-up |
| 56 | Switcher | Click a product to see the names that make it up. Click a name to see its shipments. | Whole screen (header, filters, access) (tabs) |
| 57 | Switcher | 🔎 Search invoice, customer, release, product… | Customers |
| 58 | Switcher | ← Back to the fix list / ← Back to “How … is worked out” + "Fixing: … What to do here: …" | Whole screen (header, filters, access) (tabs) |
| 59 | Table tools | ⤢ Full screen / ✕ Exit full screen | Whole screen (header, filters, access) |
| 60 | Table tools | Drag the bar below to move left / right · hover, tap or Tab to an amber dot for details | Whole screen (header, filters, access) |
| 61 | Table | Product / Customer / Invoice (first column, sticky) | Customers |
| 62 | Table | 🧾 view invoice | Invoices |
| 63 | Table | Held · owed today | Customers |
| 64 | Table | Pounds | Products / Customers / Invoices (shared table) |
| 65 | Table | Goods revenue | Products / Customers / Invoices (shared table) |
| 66 | Table | Avg $ / lb | Products / Customers / Invoices (shared table) |
| 67 | Table | Transport charged | Products / Customers / Invoices (shared table) |
| 68 | Table | Goods cost | Products / Customers / Invoices (shared table) |
| 69 | Table | Avg cost / lb | Products / Customers / Invoices (shared table) |
| 70 | Table | Avg cost all / lb | Products / Customers / Invoices (shared table) |
| 71 | Table | Commission | Products / Customers / Invoices (shared table) |
| 72 | Table | Inbound allowance | Containers & trucking |
| 73 | Table | Bonded / brokerage | Containers & trucking |
| 74 | Table | Total cost | Products / Customers / Invoices (shared table) |
| 75 | Table | Goods profit | Products / Customers / Invoices (shared table) |
| 76 | Table | Trucking | Containers & trucking |
| 77 | Table | Freight | Containers & trucking |
| 78 | Table | Transport profit | Products / Customers / Invoices (shared table) |
| 79 | Table | Total profit | Products / Customers / Invoices (shared table) |
| 80 | Table | (status column, no header) COMPLETE / ESTIMATE / INCOMPLETE / INCOMPLETE | Products / Customers / Invoices (shared table) |
| 81 | Table | No invoices in this period. | Company result |
| 82 | Drill-down L1 | Click a merged product row | Products |
| 83 | Drill-down L2 | Click a description / customer / invoice row | Products |
| 84 | Customer drill | {customer}’s usual pricing basis: EXW / CNF / Trucking included | Customers |
| 85 | Invoice drill | For the report only — the invoice the customer received is not changed. Every change is recorded with your name. | Invoices |
| 86 | Invoice drill | Pricing basis: EXW / CNF / Trucking included + hints ("Using …’s usual", "The invoice wording suggests …", "Nothing on the invoice says which…") | Invoices |
| 87 | Invoice drill | Save pricing basis | Invoices |
| 88 | Invoice drill | This invoice is on N releases (…). Enter the POUNDS of each line on each release: + inputs + save | Invoices |
| 89 | Invoice drill | Outbound for {release}: ESTIMATE from Nextrade “Shipping In Progress”… / no bill in the Hub and no figure… | Invoices |
| 90 | Sale lines | Invoice (+date, "view invoice" button) | Products / Customers / Invoices (line drill) |
| 91 | Sale lines | Customer | Products / Customers / Invoices (line drill) |
| 92 | Sale lines | Release | Products / Customers / Invoices (line drill) |
| 93 | Sale lines | Original description | Products / Customers / Invoices (line drill) |
| 94 | Sale lines | Original qty | Products / Customers / Invoices (line drill) |
| 95 | Sale lines | Pounds | Products / Customers / Invoices (line drill) |
| 96 | Sale lines | Goods revenue | Products / Customers / Invoices (line drill) |
| 97 | Sale lines | $ / lb | Products / Customers / Invoices (line drill) |
| 98 | Sale lines | Transport charged | Products / Customers / Invoices (line drill) |
| 99 | Sale lines | Goods cost | Products / Customers / Invoices (line drill) |
| 100 | Sale lines | Cost from | Products / Customers / Invoices (line drill) |
| 101 | Sale lines | $ cost / lb (or cost / yd) + comm. / lb + save | Products / Customers / Invoices (line drill) |
| 102 | Sale lines | Commission | Products / Customers / Invoices (line drill) |
| 103 | Sale lines | Inbound | Products / Customers / Invoices (line drill) |
| 104 | Sale lines | Bonded / brokerage | Products / Customers / Invoices (line drill) |
| 105 | Sale lines | Goods profit | Products / Customers / Invoices (line drill) |
| 106 | Sale lines | Trucking (our cost) | Products / Customers / Invoices (line drill) |
| 107 | Sale lines | $ release total + save (trucking) | Products / Customers / Invoices (line drill) |
| 108 | Sale lines | Freight / shipping (our cost) | Products / Customers / Invoices (line drill) |
| 109 | Sale lines | Transport profit | Products / Customers / Invoices (line drill) |
| 110 | Sale lines | Total profit | Products / Customers / Invoices (line drill) |
| 111 | Sale lines | Needs attention | Products / Customers / Invoices (line drill) |
| 112 | Sale lines | line unit: as the description / this line: pounds / kilograms / tons / yards / linear metres | Products / Customers / Invoices (line drill) |
| 113 | Period | Dates: This week / This month / This quarter / This year | Company result |
| 114 | Period | or Custom: set the two dates at the top and press Apply · showing {from} → {to} | Company result |
| 115 | Period | Group by: Week / Month / Quarter / Year | Company result |
| 116 | Period | Releases: All / 1001- (Canada) / 1002- (Houston) / 1003- / Other / none | Company result |
| 117 | Period | ⬇ CSV | Company result |
| 118 | Period | ⤢ Full screen / ✕ Exit full screen | Company result |
| 119 | Period | Click a period to open its breakdown · drag the bar below to move left / right | Company result |
| 120 | Period | (expenses off reason) | Company result |
| 121 | Period | Expenses: N of M periods loaded · loading · failed · not open to you | Company result |
| 122 | Period | Load expenses for N period(s) | Company result |
| 123 | Period | Try again (N failed) | Company result |
| 124 | Period | Sales and payments (PeriodPaidComparison panel) | Company result |
| 125 | Period table | Header bands: PROFIT ON SALES / EXPENSES (paid in the period) / BOTTOM LINE / GOODS — how the goods profit is made / TRANSPORTATION — how the transport profit is made | Company result |
| 126 | Period table | Period | Company result |
| 127 | Period table | Pounds | Company result |
| 128 | Period table | Goods profit | Company result |
| 129 | Period table | Transport profit | Company result |
| 130 | Period table | Total profit | Company result |
| 131 | Period table | A · Warehouse / Office | Company result |
| 132 | Period table | C · Partner fee | Company result |
| 133 | Period table | D · Payroll | Company result |
| 134 | Period table | E · Taxes | Company result |
| 135 | Period table | Uncategorized expenses | Company result |
| 136 | Period table | FINAL P&L | Company result |
| 137 | Period table | ƒ how? | Company result |
| 138 | Period table | Goods revenue | Company result |
| 139 | Period table | Goods cost | Company result |
| 140 | Period table | Margin | Company result |
| 141 | Period table | Avg profit / lb | Company result |
| 142 | Period table | Transport charged | Company result |
| 143 | Period table | Trucking (our cost) | Company result |
| 144 | Period table | Freight (our cost) | Company result |
| 145 | Period table | Lines | Company result |
| 146 | Period table | Total row | Company result |
| 147 | Period table | No sales in these dates for these releases. | Company result |
| 148 | Period footer | Dated by invoice date. Goods cost = … bonded ($200 per Houston container; brokerage is the same thing and is not added twice)… | Company result |
| 149 | Period drill (click row) | {Period} — breakdown · N line(s) · N lb (+ yd) · total profit $X (goods $Y + transport $Z) | Company result |
| 150 | Period drill | GOODS side table: + Goods sold, − Included CNF shipping (allocated by weight), − Cost of the goods (suppliers), − Commission, − Inbound allowance, − Brokerage, − Bonded, = GOODS PROFIT | Company result |
| 151 | Period drill | TRANSPORTATION side table: + Transport charged to customers, − Trucking (our cost), − Freight / shipping (our cost), − Other shipping costs (typed on the invoice), − Shipping kept as one combined amount (not divided), + CNF shipping already deducted from products, = TRANSPORT PROFIT | Company result |
| 152 | Period drill | By product (N) | Company result |
| 153 | Period drill | By customer (N) | Company result |
| 154 | Period drill | Invoices in {period} (N) — Open shows the invoice on top of this page: Invoice, Date, Customer, Release, Lines, Sold for, Total profit, Open ↗ | Company result |
| 155 | Period drill | EXPENSES paid {from} → {to} (from the Income Statement, real-cost look) | Company result |
| 156 | Period drill | ▸ {expense category} (click) | Company result |
| 157 | Period drill | Paid through RTM / NextTrade this period: $X … of which $Y funding transfer not linked… Information only | Company result |
| 158 | Period drill | The commission taken off above is the per-pound commission inside goods profit… FINAL P&L = total profit − A − C − D − E… | Company result |
| 159 | Period drill | (neutral) N release(s) use a combined transportation cost; breakdown not separated (…). It is used in the profit as it is — nothing to fix. | Company result |
| 160 | Sales & payments | Sales and payments / Period (select) | Company result (bank rows also on Cash) |
| 161 | Sales & payments | KTC Bank & Card Activity / Expenses Paid This Period / Bills & Charges Incurred | Company result (bank rows also on Cash) |
| 162 | Sales & payments | Why bank and card activity differs from expenses paid | Company result (bank rows also on Cash) |
| 163 | Sales & payments | $X total goods invoiced − $Y awaiting supplier costs = $Z of goods revenue used to calculate margin | Company result (bank rows also on Cash) |
| 164 | Sales & payments | Goods invoiced less payments / Goods invoiced less bills dated this period (panel) with "Goods invoiced" list | Company result (bank rows also on Cash) |
| 165 | Sales & payments | Bank receipts less payments / Cash received less payments with "Cash receipts from the bank / for KTC" by category | Company result (bank rows also on Cash) |
| 166 | Sales & payments | NextTrade-managed sales balance (opening, sales received, remitted, bills paid, reversals, held at period end) | Company result (bank rows also on Cash) |
| 167 | Sales & payments | KTC bank receipts only | Company result (bank rows also on Cash) |
| 168 | Sales & payments | {expense basis} · by category (Taxes split into General / Payroll Taxes; per-category records; transfer → "Payments this transfer funded"; FundingSummary "Transfers … − linked bills … = … unallocated") | Company result (bank rows also on Cash) |
| 169 | Sales & payments | KTC transactions by account · N records + link "Daily Work → All Transactions" | Company result (bank rows also on Cash) |
| 170 | Sales & payments | KTC bank payments awaiting an expense category | Company result (bank rows also on Cash) |
| 171 | Sales & payments | Other payments to reconcile | Company result (bank rows also on Cash) |
| 172 | Sales & payments | Partner fee billed / expected / Partner fee | Company result (bank rows also on Cash) |
| 173 | Sales & payments | Reimbursements of NextTrade charges | Company result (bank rows also on Cash) |
| 174 | Sales & payments | Deposits to identify | Company result (bank rows also on Cash) |
| 175 | Sales & payments | Other categorized deposits | Company result (bank rows also on Cash) |
| 176 | Sales & payments | Profit & Loss: "{period} P&L · $X · Provisional ↗" | Company result (bank rows also on Cash) |
| 177 | Sales & payments | Goods profit + transport profit − … = P&L line; Goods profit / Transport billed / Transport profit; "Fix missing costs" | Company result (bank rows also on Cash) |
| 178 | Sales & payments | NextTrade charges incurred for KTC · reference | Company result (bank rows also on Cash) |
| 179 | Fix list | ⚠ Lines to fix — N of M sale lines in {period} are missing a cost, so their profit is not counted yet. | Company result (fix list, jumps to Set-up / Containers) |
| 180 | Fix list | What remains open in {period}: N thing(s) to fix, covering N sale line(s). Fix one and it leaves this list. | Company result (fix list, jumps to Set-up / Containers) |
| 181 | Fix list | Fix button per task (e.g. "Set its unit →", "Set their units →", "Open invoice … →", "Open the units in Set-up →", "Open its row in By invoice →", "Link its supplier bill →", "Put it under a product →") | Company result (fix list, jumps to Set-up / Containers) |
| 182 | Fix list | ✓ Yes, {kilos/pounds…} | Company result (fix list, jumps to Set-up / Containers) |
| 183 | Fix list | pick here: / or pick: + "pick the unit…" select | Company result (fix list, jumps to Set-up / Containers) |
| 184 | Fix list | or type it here: $ {trucking/freight} cost + Save | Company result (fix list, jumps to Set-up / Containers) |
| 185 | Fix list | or type the cost here: $ cost per lb/yd + Save | Company result (fix list, jumps to Set-up / Containers) |
| 186 | Fix list | A figure that is already there — a bill, a typed figure or an estimate, also 0 — counts as known… | Company result (fix list, jumps to Set-up / Containers) |
| 187 | Fix list | Lines table: Invoice, Date, Customer, Product, Release, Sold for, What is missing (FixChips "… → fix #N"), Open this invoice →, its row in By invoice | Company result (fix list, jumps to Set-up / Containers) |
| 188 | Fix list | ✓ Fixed: … — it has left the list. / ⚠ Still open: … / Checking the list again… / ⚠ The list could not be checked again… + Try again / OK | Company result (fix list, jumps to Set-up / Containers) |
| 189 | Fix list | ← Back to “How {period} is worked out” | Company result (fix list, jumps to Set-up / Containers) |
| 190 | Formula pop-up | How {period} is worked out | Company result |
| 191 | Formula pop-up | FundsSent panels (RTM / NextTrade): transfers, linked bills, "Link the bills it paid", "Confirm: sent to …", held/provisional fee lines | Company result |
| 192 | Category picker | Bank category / Bill category / NextTrade category select (+ "Remove category", "Retry categories", "Saving category…", "Edit split in NextTrade → Transactions") | Company result + Set-up |
| 193 | Bill pop-up | Bill {no} — {vendor}: Vendor, Bill number, Bill date, Release, Bill total, Category (editable), Paid from … funds / Report amount, Paid on, From the transfer of; Open the bill’s document ↗; Go to Bills; Close | Every tab: drill-down under each number |
| 194 | Customer balances | Customer balances today: invoices owed and credits (separate from P&L) | Customers |
| 195 | Customer balances | Held for customers / Still owed by customers (part paid · not paid at all) / Customer not identified / N invoice(s) to check / Credits already put on invoices / Credits to restore | Customers |
| 196 | Customer balances | ▸ {customer} (held / owed) | Customers |
| 197 | Customer balances | Put on invoice (invoice select + amount) | Customers |
| 198 | Customer balances | Undo / Restore credit | Customers |
| 199 | Containers | 🚢 Shipping costs from the Nextrade warehouse + SOURCE: {host} badge | Containers & trucking |
| 200 | Containers | ↻ Sync Shipping Costs | Containers & trucking |
| 201 | Containers | Open Orders — Last 2 Years (N) | Containers & trucking |
| 202 | Containers | Shipped since {date} (N) | Containers & trucking |
| 203 | Containers | Review queue (N) | Containers & trucking |
| 204 | Containers | Last successful check… Runs automatically every 3 hours / LAST CHECK FAILED… / totals by currency / explanation / "✓ Used automatically in the P&L as the ESTIMATE until the trucking / shipping bill is in the Hub…" | Containers & trucking |
| 205 | Containers | find release, container, customer, invoice / Sort: oldest outstanding first / newest first / largest shipping expense / release number / only shipped orders waiting to be closed (blue rows) | Containers & trucking |
| 206 | Containers | Warehouse table: Release, Container number, Customer, Hub invoice(s), Ordered, Shipped, Warehouse status, Age (days), Freight, Trucking, Shipping expense, Final / provisional, Needs attention, Warehouse (order link) | Containers & trucking |
| 207 | Containers | history | Containers & trucking |
| 208 | Containers | What each container cost us to ship (outbound trucking / shipping bills with the same release number)… N of M container(s) have no shipping cost yet. | Containers & trucking |
| 209 | Containers | Release | Containers & trucking |
| 210 | Containers | Container number | Containers & trucking |
| 211 | Containers | From | Containers & trucking |
| 212 | Containers | Customer(s) / Invoice(s) | Containers & trucking |
| 213 | Containers | Pounds | Containers & trucking |
| 214 | Containers | Shipping cost used | Containers & trucking |
| 215 | Containers | Freight / shipping (estimate → bill) | Containers & trucking |
| 216 | Containers | Trucking (estimate → bill) | Containers & trucking |
| 217 | Containers | Where it comes from | Containers & trucking |
| 218 | Containers | Warehouse (Nextrade) order | Containers & trucking |
| 219 | Containers | Estimate while the bill is missing | Containers & trucking |
| 220 | Containers | No invoice in this period has a release number. | Containers & trucking |
| 221 | Containers | Run sql/v55-83-TL-trucking-freight.sql in Supabase to type it here. | Containers & trucking |
| 222 | Est vs Final | Each shipment’s first ESTIMATE against the BILLED amount… | Containers & trucking |
| 223 | Est vs Final | Only shipments with a difference (checkbox, default on) | Containers & trucking |
| 224 | Est vs Final | N of M shipment(s) | Containers & trucking |
| 225 | Est vs Final | Billed vs estimated — freight $X vs $Y (±), trucking $X vs $Y (±) | Containers & trucking |
| 226 | Est vs Final | ⬇ Download (CSV) | Containers & trucking |
| 227 | Est vs Final | Container (release), Customer(s), Invoice(s), Freight / shipping, Trucking, Total (est./billed/⚠ diff), Status (FINAL — both billed / PART BILLED — rest is estimate / ESTIMATE — no bill yet) | Containers & trucking |
| 228 | Est vs Final | No differences between estimates and bills in this period. / No shipments with an estimate or a bill in this period. | Containers & trucking |
| 229 | Inbound | Tracking only. Goods profit still uses the standard $0.02 per pound for inbound trucking… | Containers & trucking |
| 230 | Inbound | Real cost — all matched loads (per lb · loads · $ · lb · standard on same pounds · difference) | Containers & trucking |
| 231 | Inbound | Regular loads | Containers & trucking |
| 232 | Inbound | Bonded loads | Containers & trucking |
| 233 | Inbound | Not in the average (loads without pounds · lines without load number · All Kronos freight tracked) | Containers & trucking |
| 234 | Inbound | Bills dated … Pounds come from the supplier bills with the same load number; yards are counted at 2.5 lb (headliner 1.25, foam 3). Click a load to see its bills. | Containers & trucking |
| 235 | Inbound | Load number, Bill date, Kind, Kronos freight, Pounds received, Real cost per lb, Standard ($0.02), Status | Containers & trucking |
| 236 | Inbound | Click a load | Containers & trucking |
| 237 | Inbound | Kronos lines without a load number ($) — not in the average | Containers & trucking |
| 238 | Inbound | Kronos invoices also charged on a supplier bill: … | Containers & trucking |
| 239 | Inbound | Loading the Kronos bills… / error + Try again | Containers & trucking |
| 240 | Set-up §1 | 1 · Weights (how many pounds in one unit) + explanation | Set-up |
| 241 | Set-up §1 | 1 kilogram = 2.20462 lb (fixed) / 1 ton = 1,000 kg = 2,204.62 lb (fixed) | Set-up |
| 242 | Set-up §1 | 1 yard = [__] lb / 1 linear metre = [__] lb + save | Set-up |
| 243 | Set-up §2 | 2 · What we call things when we SELL — set the unit, and put the same product under one name | Set-up |
| 244 | Set-up §2 | find a description… / N ticked | Set-up |
| 245 | Set-up §2 | Set ticked to: pounds / kilograms / tons / yards / linear metres | Set-up |
| 246 | Set-up §2 | keep in yards… / convert to pounds… | Set-up |
| 247 | Set-up §2 | 🚚 shipping charge | Set-up |
| 248 | Set-up §2 | Group ticked as: [name] + Save group | Set-up |
| 249 | Set-up §2 | or add ticked to: [an existing group…] + Add | Set-up |
| 250 | Set-up §2 | Counted as SHIPPING CHARGED TO THE CUSTOMER… list (name · $ · marked by you / recognised by its name) + ✕ it is a product | Set-up |
| 251 | Set-up §2 | Table: (tick), Description on the invoices, Lines, Quantity, Invoiced, Sold in, Yard goods: convert or keep, Reported as | Set-up |
| 252 | Set-up §2 | Sold in select: ⚠ not set / pounds / kilograms / tons / yards / linear metres / 🚚 not a product — a shipping charge | Set-up |
| 253 | Set-up §2 | convert to pounds / keep in yards (radio) / "kept in yards — headliner rule" | Set-up |
| 254 | Set-up §2 | Reported as: {group} / its own name | Set-up |
| 255 | Set-up §3 | 3 · Product groups — the name shown, and the SUPPLIER BILL descriptions that are its cost + cost-method explanation (same release → 90 days before → last purchase) | Set-up |
| 256 | Set-up §3 | No groups yet. Tick descriptions in section 2 and save a group. | Set-up |
| 257 | Set-up §3 | Group name input + save name | Set-up |
| 258 | Set-up §3 | 🔗 Link supplier bill descriptions / close | Set-up |
| 259 | Set-up §3 | un-group → "Un-group these names?" yes / no | Set-up |
| 260 | Set-up §3 | Sold as: {description chips} ✕ | Set-up |
| 261 | Set-up §3 | When no supplier bill gives a cost, use: $ [cost] per lb / per yard (goods kept in yards) + commission $ [..] per lb + save | Set-up |
| 262 | Set-up §3 | Link stats: "N supplier bill line(s) can be used for cost; the earliest is dated …" / "⚠ … have no unit…" / "⚠ No supplier bill in the Hub has a line with these descriptions yet." | Set-up |
| 263 | Set-up §3 | Cost comes from supplier bill lines called: {chips · N line(s) · ⚠ no unit} ✕ / "No supplier bill descriptions linked" | Set-up |
| 264 | Set-up §3 link picker | find a supplier description or vendor… / Link ticked / N different descriptions on supplier bills | Set-up |
| 265 | Set-up §3 link picker | Candidate table: tick, description, vendors, lines, qty + units, cost, last date (max 200) | Set-up |
| 266 | Set-up §3 | No supplier bill has its product lines stored yet… | Set-up |
| 267 | Invoice pop-up | Invoice {no} + Release badge, customer, Dated / Due / currency / Wave-Hub / status; Original / Paid / Balance; line table (Line, Qty, Unit, Total); Payments; Notes; linked proforma box | Invoices + Every tab: drill-down under each number |
| 268 | Invoice pop-up | ✏ Edit invoice / Open in Invoices | Invoices + Every tab: drill-down under each number |
| 269 | Invoice pop-up | ✕ close | Invoices + Every tab: drill-down under each number |

## From Profitability & Cash Flow (274 items)

| # | Area today | Item | New home |
|---|---|---|---|
| 1 | Access | Menu entry "Profitability & Cash Flow" | Whole screen (header, filters, access) |
| 2 | Access | Menu visibility rule | Whole screen (header, filters, access) |
| 3 | Access | KTC-only screen | Whole screen (header, filters, access) |
| 4 | Access | Screen mount (kept alive) | Whole screen (header, filters, access) |
| 5 | Access | Server gate: "This report requires KTC accounting access, profitability, revenue, margin, financial totals and invoicing access." | Whole screen (header, filters, access) |
| 6 | Access | "NextTrade reporting access is required for this option." | Whole screen (header, filters, access) |
| 7 | Access | History-window clamp | Whole screen (header, filters, access) |
| 8 | Access | Date clamp without accounting.change_dates | Whole screen (header, filters, access) |
| 9 | Access | "This period is outside your permitted history window." | Whole screen (header, filters, access) |
| 10 | Access | Private bank accounts filtered | Whole screen (header, filters, access) |
| 11 | Access | Payroll bills filtered | Whole screen (header, filters, access) |
| 12 | Access | "The underlying financial records are restricted for this account." | Whole screen (header, filters, access) |
| 13 | Access | Report selections are super-admin only | Whole screen (header, filters, access) |
| 14 | Access | NextTrade invoice selection right | Whole screen (header, filters, access) |
| 15 | Access | Invoice buttons need accounting.view_invoicing | Whole screen (header, filters, access) |
| 16 | Access | Bill buttons need bills.view or bills.manage | Whole screen (header, filters, access) |
| 17 | Access | "Nextrade product costs" access | Whole screen (header, filters, access) |
| 18 | Access | "Inbound trucking allocations" access | Whole screen (header, filters, access) |
| 19 | Access | Category edit rights | Whole screen (header, filters, access) |
| 20 | Access | Product cost correction right | Whole screen (header, filters, access) |
| 21 | Access | NextTrade typed line cost right | Whole screen (header, filters, access) |
| 22 | Header | "Profitability & Cash Flow" / "KTC Internal management report" | Whole screen (header, filters, access) |
| 23 | Header | "Nextrade product costs" | Whole screen (header, filters, access) |
| 24 | Header | "Inbound trucking allocations" | Whole screen (header, filters, access) |
| 25 | Header | "Refresh report" / "Refreshing..." | Whole screen (header, filters, access) |
| 26 | Header | "Export CSV" (download icon) | Whole screen (header, filters, access) |
| 27 | Panel: Nextrade product costs | "Nextrade product costs" + date range + close X | Set-up |
| 28 | Panel: Nextrade product costs | "Product groups and rates" | Set-up |
| 29 | Panel: Nextrade product costs | "Exact supplier bill allocations" | Set-up |
| 30 | Panel: Inbound trucking | "Inbound trucking allocations" / "Bill lines / Original warehouse scan-in pounds" + close | Containers & trucking |
| 31 | Panel: Inbound trucking | "Report cost replacement: Active for supported allocations..." / "Not active. The report retains existing inbound estimates." | Containers & trucking |
| 32 | Panel: Inbound trucking | "Work feed receipt: ..." / "Candidate bills: N" / "Candidate bills only" | Containers & trucking |
| 33 | Panel: Inbound trucking | "Pallet-to-inbound links" | Containers & trucking |
| 34 | Panel: Inbound trucking | "Bill date from" / "Bill date to" / "Refresh mappings" | Containers & trucking |
| 35 | Panel: Inbound trucking | "Loaded bill dates", "Live/Staging warehouse source", "Stored receipts only; no fresh warehouse read", "Access begins ...", "Payroll restricted", "Read-only access" | Containers & trucking |
| 36 | Panel: Inbound trucking | "Find a bill line" search + "Status" (All / Unmapped / Needs review / Current) + "N of M bill lines" | Containers & trucking |
| 37 | Panel: Inbound trucking | Bill line list (bill #, status badge, vendor, description, date, amount, "Unvalidated cost evidence / Not payable") | Containers & trucking |
| 38 | Panel: Inbound trucking | "Bill" button, "Validated bill evidence" / "Unvalidated cost evidence / Not payable", "Saved mapping needs review: ..." | Containers & trucking |
| 39 | Panel: Inbound trucking | "Bill line" / "Allocated" / "Unallocated" | Containers & trucking |
| 40 | Panel: Inbound trucking | "Receipt allocations": "Receipt N", "Coverage" (Full receipt / Partial weight), "Covered lb", "Use X lb", "Allocated USD", remove, "Add receipt" | Containers & trucking |
| 41 | Panel: Inbound trucking | "Allocation issues" / "Proposed cost breakdown" (Sold / Stock / In-house / Unresolved; "Sold releases (N)") | Containers & trucking |
| 42 | Panel: Inbound trucking | "Reason for this version" (min 5 chars) / "Save allocation" / "Retire mapping" / "Unsaved changes" | Containers & trucking |
| 43 | Views | "Profitability" | Whole screen (header, filters, access) (tabs) |
| 44 | Views | "Cash Movement" | Whole screen (header, filters, access) (tabs) |
| 45 | Views | Arrow / Home / End keys on tabs | Whole screen (header, filters, access) (tabs) |
| 46 | Profitability | "Operating bills use their service or expense date when available, then the bill date. Shipment costs follow the related sale in sales margin." | Company result |
| 47 | Cash | "KTC cash follows the bank posting date. RTM bill payments explain how KTC funding was used." | Cash |
| 48 | Filters | "Period" (Month / Quarter / Year / Custom dates) | Whole screen (header, filters, access) |
| 49 | Filters | "From" | Whole screen (header, filters, access) |
| 50 | Filters | "To" | Whole screen (header, filters, access) |
| 51 | Filters | "Currency" (USD only, disabled) | Whole screen (header, filters, access) |
| 52 | Filters | "Group by" | Whole screen (header, filters, access) |
| 53 | Filters / Group by | "Category" | Every tab: drill-down under each number ("Show rows by", plain names) |
| 54 | Filters / Group by | "Shipment" | Every tab: drill-down under each number ("Show rows by", plain names) |
| 55 | Filters / Group by | "Invoice" | Every tab: drill-down under each number ("Show rows by", plain names) |
| 56 | Filters / Group by | "Counterparty" | Every tab: drill-down under each number ("Show rows by", plain names) |
| 57 | Filters / Group by | "Account" | Every tab: drill-down under each number ("Show rows by", plain names) |
| 58 | Filters / Group by | "Wire" | Every tab: drill-down under each number ("Show rows by", plain names) |
| 59 | Filters | "Include KTC transactions" | Whole screen (header, filters, access) |
| 60 | Filters | "Include NextTrade expenses" | Whole screen (header, filters, access) |
| 61 | Filters | "Include NextTrade sales" (Profitability) / "Include NextTrade receipts" (Cash) | Whole screen (header, filters, access) |
| 62 | Status | "Refreshing report..." / "Report loaded" / "No report loaded for these filters. Press Refresh report." + "Last successful: ..." | Whole screen (header, filters, access) |
| 63 | Status | "Source records changed. Displayed amounts have not been recalculated. Press Refresh report when ready." | Whole screen (header, filters, access) |
| 64 | Status | "This row is no longer available to edit in the refreshed report." | Whole screen (header, filters, access) |
| 65 | Status | "Enter a valid period with the end date on or after the start date." | Whole screen (header, filters, access) |
| 66 | Status | "Sign in to load authorized report data." | Whole screen (header, filters, access) |
| 67 | Status | "Stale report." + server error text (e.g. "Report request failed (HTTP n).", "The server returned an unsupported report format.") | Whole screen (header, filters, access) |
| 68 | Actions | "Include / exclude sales" | Whole screen (header, filters, access) |
| 69 | Actions | "Include / exclude income" | Whole screen (header, filters, access) |
| 70 | Actions | "Include / exclude expenses" | Whole screen (header, filters, access) |
| 71 | Scope strip | Report status ("partial" or "restricted") + " / Provisional" | Whole screen (header, filters, access) |
| 72 | Scope strip | Basis text: "Invoice-date management profitability; bill/service-date overhead; not tax-ready" / "Settled posting-date bank movement; card activity separate; not a reconciled bank balance" | Whole screen (header, filters, access) |
| 73 | Scope strip | "{from} to {to} / USD", "Revision: ...", "Source calculation: ..." | Whole screen (header, filters, access) |
| 74 | Notices | "History is limited to the authorized period." / "Private accounts are excluded from this authorized scope." | Whole screen (header, filters, access) |
| 75 | Notices | "Limited-history receipt costing. Receipt costs use only bill evidence within your authorized history window (from ...)..." | Whole screen (header, filters, access) |
| 76 | Notices (Cash) | "Bank movement is separate from filtered management movement. Opening and closing cash are not reconciled unless supported by the source coverage." | Cash |
| 77 | Notices (Profitability) | "Includes unvalidated bills: $X across N bills. These expenses are included provisionally, not confirmed." + "Review included expenses" | Company result |
| 78 | Notices (Profitability) | "Nextrade sales are included, but product-cost evidence is incomplete. Combined order profit is not yet available. N Nextrade orders without a product cost: ... (first 12, 'and N more')" | Company result |
| 79 | Notices (Profitability) | "Review missing Nextrade costs" / "Set Nextrade product costs" | Company result |
| 80 | Profit ladder | "From sales to profit" + "Each step starts from the line above it..." | Company result |
| 81 | Profit ladder / 1. Sales | "Goods sales (KTC)" | Company result |
| 82 | Profit ladder / 1. Sales | "Shipping charged (KTC)" | Company result |
| 83 | Profit ladder / 1. Sales | "NextTrade sales" | Company result |
| 84 | Profit ladder / 1. Sales | "= Total sales" + note "NextTrade sales are not included. Tick "Include NextTrade sales" above to add them." | Company result |
| 85 | Profit ladder / 2. KTC goods | "Goods sales" | Company result |
| 86 | Profit ladder / 2. KTC goods | "Shipping cost inside CNF prices" | Company result |
| 87 | Profit ladder / 2. KTC goods | "Products after CNF shipping" | Company result |
| 88 | Profit ladder / 2. KTC goods | "Product cost (goods, commission, inbound, brokerage, bond)" | Company result |
| 89 | Profit ladder / 2. KTC goods | "= Product profit" + note "The shipping cost inside CNF prices is taken away here, once..." | Company result |
| 90 | Profit ladder / 3. KTC transport | "Shipping charged" | Company result |
| 91 | Profit ladder / 3. KTC transport | "Transport costs (freight and trucking billed separately)" | Company result |
| 92 | Profit ladder / 3. KTC transport | "= Transport profit" | Company result |
| 93 | Profit ladder / 4. KTC order profit | "Product profit" + "Transport profit" = "KTC order profit" | Company result |
| 94 | Profit ladder / 5. NextTrade | "NextTrade sales" | Company result |
| 95 | Profit ladder / 5. NextTrade | "NextTrade sales still without a product cost (left out until a cost is set)" | Company result |
| 96 | Profit ladder / 5. NextTrade | "NextTrade product cost" -> "= NextTrade order profit" | Company result |
| 97 | Profit ladder / 5. NextTrade | "$X of NextTrade sales still have no product cost. Their profit is not counted yet..." + "See which NextTrade lines have no cost" + "Set NextTrade costs now" | Company result |
| 98 | Profit ladder / 6 | "6. Total order profit (KTC + NextTrade)": "KTC order profit" + "NextTrade order profit" = "Total order profit" | Company result |
| 99 | Profit ladder / 7 | "7. Overhead and internal operating result": "Total order profit" - "KTC operating expenses" - "NextTrade expenses" = "Internal operating result" | Company result |
| 100 | Profit ladder | "Not complete yet" / "Not supplied" / "Not available" / "known so far" | Company result |
| 101 | Profit ladder | "Some orders still miss a cost, so this step shows what is known so far." / "These known-so-far figures cover different orders, so they do not subtract exactly..." | Company result |
| 102 | Metric cards (Profitability) | Section "Period result" | Company result |
| 103 | Metric cards (Profitability) | Section "Sales and transport" | Company result |
| 104 | Metric cards (Profitability) | Section "Profit and cost review" | Company result |
| 105 | Metric cards (Profitability) | Section "Operating expenses" + "Click either expense total to review and select the expenses behind it." | Company result |
| 106 | Metric card | "Total sales" | Company result |
| 107 | Metric card | "Goods sales" | Company result |
| 108 | Metric card | "Shipping charged" | Company result |
| 109 | Metric card | "Shipping cost inside CNF prices" | Company result |
| 110 | Metric card | "Products after CNF shipping" | Company result |
| 111 | Metric card | "Product profit" | Company result |
| 112 | Metric card | "Transport profit" | Company result |
| 113 | Metric card | "Costs awaiting bill review" | Company result |
| 114 | Metric card | "Total order costs" | Company result |
| 115 | Metric card | "Total order profit" | Company result |
| 116 | Metric card | "KTC operating expenses" | Company result |
| 117 | Metric card | "NextTrade sales" | Company result |
| 118 | Metric card | "NextTrade expenses" | Company result |
| 119 | Metric card | "Nextrade product cost" | Company result |
| 120 | Metric card | "Nextrade order profit" | Company result |
| 121 | Metric card | "Internal operating result" | Company result |
| 122 | Metric card | "Estimated costs" | Company result |
| 123 | Metric value | "Known subtotal: $X" | Company result |
| 124 | Metric value | "Nextrade sales included", "Known Nextrade product costs", "Nextrade cost totals were not supplied by this report.", "Cost gap: incomplete evidence; total profit unavailable." | Company result |
| 125 | Metric value | "Not supplied / restricted" / "Not available" | Company result |
| 126 | Profitability | "Missing cost records: N" | Company result |
| 127 | Metric cards (Cash) | Section "Cash movement" | Cash |
| 128 | Metric card (Cash) | "KTC bank receipts" | Cash |
| 129 | Metric card (Cash) | "KTC bank payments" | Cash |
| 130 | Metric card (Cash) | "KTC bank net movement" | Cash |
| 131 | Metric card (Cash) | "Opening KTC cash" | Cash |
| 132 | Metric card (Cash) | "Closing KTC cash" | Cash |
| 133 | Metric card (Cash) | "Card activity" | Cash |
| 134 | Metric card (Cash) | "NextTrade receipts" | Cash |
| 135 | Metric card (Cash) | "NextTrade payments" | Cash |
| 136 | Metric card (Cash) | "Selected KTC expenses" | Cash |
| 137 | Metric card (Cash) | "Report-excluded expenses (adjustment)" | Cash |
| 138 | Metric card (Cash) | "Report-excluded income (adjustment)" | Cash |
| 139 | Metric card (Cash) | "Filtered management movement" | Cash |
| 140 | Breakdown components (Cash) | "Internal remittance eliminated" / "Internal reimbursement eliminated" | Cash |
| 141 | Monthly comparison | "Monthly comparison" table (Month + metric columns) | Company result + Cash |
| 142 | Monthly comparison | Default columns (Profitability): Total sales, Total order costs, Total order profit, KTC operating expenses, NextTrade expenses, Internal operating result | Company result + Cash |
| 143 | Monthly comparison | "All monthly columns" | Company result + Cash |
| 144 | Monthly comparison | "No monthly results returned." | Company result + Cash |
| 145 | Vendor bills (Profitability) | "Total vendor bills" | Company result |
| 146 | Vendor bills | "KTC bills visible to your account, grouped by bill date. Includes unpaid bills and bills for inventory on hand. Credit notes reduce these totals." | Company result |
| 147 | Vendor bills | Columns "Month" / "Bills" / "Billed amount" (+ "Amount or currency unavailable for N bills") | Company result |
| 148 | Breakdown | "{Metric} / {month or Full period}" + value + close X ("Close breakdown") | Every tab: drill-down under each number |
| 149 | Breakdown | "Breakdown month" (Full period / each month) | Every tab: drill-down under each number |
| 150 | Breakdown | "Breakdown grouping" (category, shipment, invoice, counterparty, account, wire) | Every tab: drill-down under each number |
| 151 | Breakdown | Notes: "This total is not supplied or is restricted." / "Result unavailable while required amounts remain unknown..." / "Source detail is incomplete or does not fully reconcile to the supplied total. The report total has not been replaced." / "These records explain the known subtotal only..." | Every tab: drill-down under each number |
| 152 | Breakdown | "Include / exclude this income" | Every tab: drill-down under each number |
| 153 | Breakdown | "Include / exclude these sales" | Every tab: drill-down under each number |
| 154 | Breakdown | "Include / exclude these expenses" | Every tab: drill-down under each number |
| 155 | Breakdown | Component lines "+ / - {metric}" with amount and "(KTC excluded)" | Every tab: drill-down under each number |
| 156 | Breakdown | Grouped record disclosures "{group} {N records / $X}" | Every tab: drill-down under each number |
| 157 | Breakdown | Red "No product cost" flag on a group | Every tab: drill-down under each number |
| 158 | Breakdown | Fix boxes under a group | Every tab: drill-down under each number |
| 159 | Breakdown | Per-shipment cards for sales grouped by Shipment/Invoice | Every tab: drill-down under each number |
| 160 | Breakdown | Order-cost cards for order metrics | Every tab: drill-down under each number |
| 161 | Breakdown | Nextrade sales less product cost section | Every tab: drill-down under each number |
| 162 | Breakdown | "Source subtotal: $X / Reconciles to the supplied total or known subtotal" or "Reconciliation incomplete" | Every tab: drill-down under each number |
| 163 | Breakdown | "Unknown amounts / incomplete profit lines {N records outside the known subtotal}" | Every tab: drill-down under each number |
| 164 | Breakdown | "Not counted {N records}" | Every tab: drill-down under each number |
| 165 | Breakdown | Which rows each metric lists | Every tab: drill-down under each number |
| 166 | Order cost cards | "{customer}" + "Release {n} / {date}" + "Invoice {ref}" | Containers & trucking |
| 167 | Order cost cards | "Total invoice amount" / "Goods sales" / "Shipping charged to customer" | Containers & trucking |
| 168 | Order cost cards | "{selected metric label}" amount | Containers & trucking |
| 169 | Order cost cards | "Gross product P&L" ("Goods less supplier cost and included CNF transport") | Containers & trucking |
| 170 | Order cost cards | "Shipment expenses" ("Commission, inbound, bond and brokerage") | Containers & trucking |
| 171 | Order cost cards | "Transport P&L" ("Shipping charged less separately deducted transport costs") | Containers & trucking |
| 172 | Order cost cards | "Net shipment P&L" ("Gross product P&L - shipment expenses + transport P&L") | Containers & trucking |
| 173 | Order cost cards | Metric calculation panel: "{label} / {ref} / {customer}", component lines, "= {label}", close "Close calculation" | Containers & trucking |
| 174 | Order cost cards | "This result is not available while required costs or profit evidence remain unknown. Missing amounts are not zero." | Containers & trucking |
| 175 | Order cost cards | "Customer invoice lines" | Containers & trucking |
| 176 | Order cost cards | One expander per cost row "{category} / {product} {amount / status}" | Containers & trucking |
| 177 | Order cost cards | "$X of CNF transport is already deducted in gross product P&L. It is not deducted here again." | Containers & trucking |
| 178 | Order cost cards | "These amounts are already in the shipment totals, not additional deductions. Company operating expenses remain separate." | Containers & trucking |
| 179 | Order cost cards | "Shipment costs only; company operating expenses remain separate. Costs may include estimates." | Containers & trucking |
| 180 | Order cost cards | "{ref} / Cost breakdown and supporting bills" | Containers & trucking |
| 181 | Order cost cards | Per cost category expander "{Product cost / Commission / Inbound allowance / Customs brokerage / Bonded warehouse costs / Trucking cost / Freight cost / Other shipping costs / Combined shipping allocation} {total / status}" | Containers & trucking |
| 182 | Order cost cards | "Total order costs" (+ "Known costs: $X") | Containers & trucking |
| 183 | Order cost cards | "Product profit" / "Transport profit ($ charged - $ separately deducted transport costs = $)" / "Total order profit ($ goods + $ shipping - $ costs = $)" | Containers & trucking |
| 184 | Order cost cards | "Trucking and freight within order costs: $X. Included once, not added again." | Containers & trucking |
| 185 | Order cost cards | "CNF: included transport costs reduce product profit..." | Containers & trucking |
| 186 | Source records + Shipment | Per-shipment cards above the list | Every tab: drill-down under each number |
| 187 | Order cost cards | "No included order records in this period." | Containers & trucking |
| 188 | Cost calculation | "{product}" + "Release: / customer / Weight: N lb" | Containers & trucking + Every tab: drill-down under each number |
| 189 | Cost calculation | Cost status text: "Missing cost", "Missing cost - disputed bill", "Validated bill + Unreviewed bill + Estimated remainder", "Manually corrected estimate", "Estimated - purchase average", "Bill amount - disputed", "Bill amount - awaiting validation", "Actual + estimated remainder", "Actual - confirmed allocation", "Actual - validated bill allocation", "Estimated / entered cost", "No cost applied", "Source amount - not confirmed" | Containers & trucking + Every tab: drill-down under each number |
| 190 | Cost calculation | "Supporting purchases establish a rate; they are not proof that these exact goods shipped on this order." | Containers & trucking + Every tab: drill-down under each number |
| 191 | Cost calculation | "Cost per unit: $X/{unit}" | Containers & trucking + Every tab: drill-down under each number |
| 192 | Cost calculation | "Edit product and cost" | Containers & trucking + Every tab: drill-down under each number |
| 193 | Cost calculation / editor | "Entered cost (USD/{unit})" + "Cost per unit now: ..." + preview "New product cost: N {unit} x $r = $X (now $Y)" | Set-up (also inline) |
| 194 | Cost calculation / editor | "Product description (change only if the name is wrong)" / "Save correction" / "Cancel" / "Correction saved." / "Reloading the report with the new cost…" | Set-up (also inline) |
| 195 | Cost calculation / editor | "Cost comes from linked purchases. Open the supporting bill to review it." | Set-up (also inline) |
| 196 | Cost calculation | "Method: quantity-weighted purchase average from the 90 days up to the invoice date." / "Method: most recent linked purchase before the invoice date." / "Method: assumed rate from the earliest recorded purchase window; not a shipment-matched cost." / "Method: linked purchase lines on this release, allocated to the product quantity." | Containers & trucking + Every tab: drill-down under each number |
| 197 | Cost calculation | "Source: ..." / "Supplier bill pool: Texas (1002) / Canada (1001)" | Containers & trucking + Every tab: drill-down under each number |
| 198 | Cost calculation (inbound receipt) | "Validated bills: $ + unreviewed bills: $ + estimated remainder: $ = $" / "Order receipt weight: N lb from the original warehouse scan-in..." / "This product line receives a / b lb of the fixed order cost of $X..." / "Warehouse evidence as of ... Unreviewed bills are provisional costs, not permission to pay a wire." | Containers & trucking |
| 199 | Cost calculation (inbound receipt) | Table "Receipt / Bill / Review / This line's cost" with bill buttons | Containers & trucking |
| 200 | Cost calculation | "Purchase cost pool: $X / N lb = $r/lb" and "N lb x $r/lb = $X allocated to this product line." | Containers & trucking + Every tab: drill-down under each number |
| 201 | Cost calculation | "Bill-covered amount: $ + estimated remainder: $ = $" ("Covered quantity / estimated quantity") | Containers & trucking + Every tab: drill-down under each number |
| 202 | Cost calculation | "N lb x $0.02/lb inbound allowance = $X" / "No inbound allowance applied." | Containers & trucking + Every tab: drill-down under each number |
| 203 | Cost calculation | "Amount allocated to this product line: $X" + "Release component total ... Product lines share release costs by weight..." | Containers & trucking + Every tab: drill-down under each number |
| 204 | Cost calculation | "Included CNF transport cost: deducted in product profit and total order costs once..." / "Before bill" or "Estimate under current rules (not a frozen original)": $ / Change: $ | Containers & trucking + Every tab: drill-down under each number |
| 205 | Cost calculation | "Supporting cost bills" table: "Bill / vendor", "Description", "Review" (Validated bill / Disputed bill / Awaiting validation, "Order allocation remains estimated"), "Source weight", amount column; "No supporting bill detail supplied..." / "Bill details restricted by history access." | Containers & trucking + Every tab: drill-down under each number |
| 206 | Costs awaiting bill review | "Already included in total order costs, not an additional expense..." | Containers & trucking |
| 207 | Costs awaiting bill review | Per row "{ref} / {release} / {customer} / {category}" + amount, description, "Disputed bill evidence"/"Awaiting bill validation", "Previous estimate: $ / Change: $" | Containers & trucking |
| 208 | Costs awaiting bill review | "Bill {n}" + "Open bill to review {n}" | Containers & trucking |
| 209 | Costs awaiting bill review | "Bill access is required to review the source records." / "Supporting bills are outside your permitted history." / "Supporting bill references are unavailable..." | Containers & trucking |
| 210 | Costs awaiting bill review | "Calculation and supporting evidence" + "Invoice {ref}" | Containers & trucking |
| 211 | Costs awaiting bill review | "No included costs awaiting bill review in this period." | Containers & trucking |
| 212 | Source records | "Source records {count}" | Every tab: drill-down under each number |
| 213 | Source records | "Category explanations replace their bank parents in this breakdown; bank totals are unchanged." | Every tab: drill-down under each number |
| 214 | Source records | "No source rows returned for this scope." | Every tab: drill-down under each number |
| 215 | Source table | Column "Include / date" or "Date / owner" | Every tab: drill-down under each number |
| 216 | Source table | Column "Source / invoice line" | Every tab: drill-down under each number |
| 217 | Source table | "Invoice" button | Every tab: drill-down under each number |
| 218 | Source table | "Bill" / "Bill 1", "Bill 2"... buttons | Every tab: drill-down under each number |
| 219 | Source table | "RTM wire" | Every tab: drill-down under each number |
| 220 | Source table | "Source details" (+ "· N order-cost references") | Every tab: drill-down under each number |
| 221 | Source table | "Represented cost evidence" | Every tab: drill-down under each number |
| 222 | Source table | Column "Reporting category / counterparty" | Every tab: drill-down under each number |
| 223 | Source table | Mapping notices: "KTC category mapping required for NextTrade: ...", "Review KTC category mapping. The linked NextTrade category maps to ...", "Edit the linked source in NextTrade Books." | Every tab: drill-down under each number |
| 224 | Source table | "Edit category" / "Set KTC category mapping" / "Refresh to edit category" | Every tab: drill-down under each number |
| 225 | Source table | Column "How the report uses it" / "Treatment at last refresh" | Every tab: drill-down under each number |
| 226 | Source table | Review treatments: "Inactive bill", "Disputed bill", "Covered within the linked RTM bill", "Linked bill leaves Professional Fees in place", "Linked bill / payment pending", "Linked bill payment", "Wire reconciliation", "Included by override / unvalidated bill", "Included by transaction override", "Included provisionally / unvalidated bill", "Counted / KTC preferred source", "Counted / incremental Nextrade", "Counted", "User excluded", "Duplicate source / KTC covered", "Order-cost overlap", "Requires review", "Duplicate source", "Possible order-cost overlap", "Report option off", "Other source exclusion" | Every tab: drill-down under each number |
| 227 | Source table | "$X within the $Y bill" / "Added to operating expenses here: $0.00" / status words / "Unallocated cash; not the provisional fee total" | Every tab: drill-down under each number |
| 228 | Source table | "Cost coverage: ...", "Validation: active, validated, undisputed bill link / no eligible validated bill link", "Unvalidated - blocked for new payable wires.", "Two signatures; payment pending. Signatures do not prove bank settlement.", "Posted payment allocation; bank settlement is separate evidence." | Every tab: drill-down under each number |
| 229 | Source table | Reason / "Source treatment: ..." / "KTC copy of a NextTrade expense" / linked-expense evidence lines | Every tab: drill-down under each number |
| 230 | Source table | Column "Original source amount" (+ "KTC-covered portion", "Allocated to product costs") | Every tab: drill-down under each number |
| 231 | Source table | Amount column: "Counted in expenses" / "Additional expense" / "Counted in loaded report" / "Source amount" / "Contribution to total" / "Amount" | Every tab: drill-down under each number |
| 232 | Source table | Wire funding sub-lines: "Represented cost within funding", "Pending-validation deduction", "Validated deduction", "Funding not represented by costs", "Goods funding outside sold costs (not an expense or fee)", "Remaining source purchase cost ...", "Goods-only bill classification; physical stock still needs reconciliation.", "Linked funding still unexplained", "Bill unfunded portion" | Every tab: drill-down under each number |
| 233 | Source table | Column "Signed source amount" | Every tab: drill-down under each number |
| 234 | NT order costs | "Nextrade sales less product cost" | Containers & trucking (NextTrade) |
| 235 | NT order costs | "N of M Nextrade orders have no product cost yet, so their profit is not counted." + order list + "Open Nextrade product costs" | Containers & trucking (NextTrade) |
| 236 | NT order costs | Per invoice "{ref} / {customer} {date / Profit: $ / No product cost yet: open to fix}" | Containers & trucking (NextTrade) |
| 237 | NT order costs | "Selected invoice sales, excluding tax" / "Less product cost" / "Nextrade order profit" / "Original invoice {ref}" link / "Product cost needs linking. Sales are not treated as profit." | Containers & trucking (NextTrade) |
| 238 | NT fix box | Kind "link": "{code} is not linked to a KTC product yet." + 4 steps + "Link {code} to a KTC product" | Set-up (also inline) |
| 239 | NT fix box | Kind "rate": "{code} is linked to {group}, but {group} has no cost per {unit} yet..." + steps + "Set the cost on {group}" (or "You cannot open Profitability, Set-up...") | Set-up (also inline) |
| 240 | NT fix box | Kind "other": "{code}: {reason}" + steps + "Open Nextrade product costs" | Set-up (also inline) |
| 241 | NT order costs | "Invoice copy stored in the Hub" table: "Line" / "Quantity" / "Sales" / "Product cost" ("Service, no cost entered", "(typed)", "Missing") | Containers & trucking (NextTrade) |
| 242 | NT order costs | Per line expander "{description} {Sales $ / Product cost $ (typed)}" + explanation ("Cost typed for this line.", "Last cost typed for ...", "Service line: no cost entered yet, so it counts as $0...") | Containers & trucking (NextTrade) |
| 243 | NT order costs | "Cost for {line}" box: "Typed for this line ..." / "Using the last cost typed for this item ..." / "No cost entered yet."; "Bills on release {n}: vendor #n / date / $ / validated..." + "Use this bill"; "Cost per {unit} (USD)"; preview "q x r = $"; "Save cost"; "Clear typed cost"; "Cost saved. The report is reloading." | Containers & trucking (NextTrade) |
| 244 | NT order costs | "Original quantity: N {unit} / {product code} / Linked to KTC product: {group}" | Containers & trucking (NextTrade) |
| 245 | NT order costs | "Quantity: / Rate: / Product cost:" + "Estimated product cost" or "Supplier-bill product allocation" + "Effective from ..." | Containers & trucking (NextTrade) |
| 246 | NT order costs | Bill rows "{vendor} / {description} {date / Validated bill / Awaiting bill validation}" + "Bill {n}" button; "Product portion already included in order cost: $X. No second expense deduction..."; "Some cost evidence is outside your permitted history." | Containers & trucking (NextTrade) |
| 247 | Category editor | Dialog "Edit source category" / "Set KTC category mapping" + close | Set-up (also inline) |
| 248 | Category editor | Notice: "This saves a category on the original bill / NextTrade transaction and its linked KTC bill / selected bank split / original bank transaction." or "Choose the KTC category for NextTrade's {X} category. This mapping also updates existing KTC bills that inherit it." | Set-up (also inline) |
| 249 | Category editor | "Category" select + "Retry categories" + "Save category" / "Save KTC mapping" + errors ("This category mapping changed. Refresh the report before editing it.", "No category change was confirmed. Refresh before trying again.", "Close this editor and refresh the report before making another category change.") | Set-up (also inline) |
| 250 | Sales selection (Profitability) | "KTC and NextTrade sales" | Company result |
| 251 | Sales selection | "Company" (KTC and NextTrade / KTC / NextTrade) + "Invoice month" (All months / each) | Company result |
| 252 | Sales selection | Messages: "Saving invoice selection...", "Selection saved. Report totals await manual refresh.", "Report is out of date. Manual refresh required.", "... Refresh report before retrying.", "No invoice records in this report scope." | Company result |
| 253 | Sales selection | Table "Report choice" (Include / Exclude + restriction or "Read-only") / "Company / invoice" (+ "Invoice" button) / "Customer" / "Date" / "Amount excl. tax" / "Status / detail" (+ "Outside report currency", "Line items (N)" with Goods sales / Shipping charged per line) | Company result |
| 254 | Sales selection | Restrictions: "Invoice date unavailable", "Unsupported native currency", "Not eligible for report selection", "Invoice identity or revision unavailable", "Before June 1, 2026", "Void, deleted or cancelled invoice", "Invoice needs review", "Invoice amounts require review" | Company result |
| 255 | Expense review (both views) | "Operating expense details and selections" (Profitability) / "KTC and Nextrade expense review" (Cash) + "Shared management selections / Source books unchanged" + "Use Include or Exclude on an individual transaction to override its category or report default." | Company result + Cash |
| 256 | Expense review | Filters "Company", "Selection month", "Expense grouping" (Category / Account), "Show" (Profitability: All records / Counted in report / Vendor and shipment costs / Covered by linked RTM bills / Excluded from report / Professional Fees awaiting bill review) | Company result |
| 257 | Expense review | Totals "KTC operating expenses" / "NextTrade expenses" + "Report selections are read-only." + save status + "Recalculate report totals" | Company result |
| 258 | Expense review | Group header "{company} / {month} / {category or account}" + "Original source amounts (before overlap adjustments)", "{X} counted in loaded report", "KTC-covered source portion", "Allocated to Nextrade product costs", "Includes N unvalidated bills / Counted provisionally", "Not counted: reason: n" + "N records / X of Y eligible selected" | Company result |
| 259 | Expense review | Category select "Include category" / "Exclude category" / "Mixed"; row select "Use default" / "Include" / "Exclude" + "Counted" / "Not counted" / "Not eligible" | Company result |
| 260 | Expense review | Professional Fees subgroups "Counted Professional Fees" / "Covered by linked RTM bills" / "Not counted as Professional Fees" + "Added to Professional Fees: $X" | Company result |
| 261 | Income review (Cash) | "KTC and Nextrade income review" with "Income month", "Income grouping", Include/Exclude per row ("Card activity; no cash movement effect") | Cash |
| 262 | RTM / wires (both views) | "RTM and wire reconciliation" + help text | Cash + Company result |
| 263 | Bank splits (both views) | "Bank split allocations" -> "{date} / {id} {$ / Allocated breakdown or Allocation needs review}" + "The parent bank amount remains in category totals; this allocation is not used." | Cash |
| 264 | Card activity (Cash) | "Card activity {N records}" + "Card activity is separate from bank cash payments." | Cash |
| 265 | Warnings (both) | "Unresolved items and warnings {count}" / "No warnings returned. Source coverage remains authoritative." | Whole screen (header, filters, access) |
| 266 | Coverage (both) | "Source coverage {status}" (open by default) | Whole screen (header, filters, access) |
| 267 | Coverage | "Accounts in scope" / "Account periods verified n / m" / "Periods without supplied activity" / "Native currencies" | Whole screen (header, filters, access) |
| 268 | Coverage | "Supplied account-period cash evidence verified; company-wide completeness is not established." / "Account coverage is not independently verified. No supplied activity does not establish a zero balance." | Whole screen (header, filters, access) |
| 269 | Coverage | Per account "{name} {currency / Verified-Not verified-Not supplied / N records}" + "Account: id / type / Active account or Inactive historical account" | Whole screen (header, filters, access) |
| 270 | Coverage | Monthly table "Month" / "Coverage" / "Records" (Pending, Unlinked) / "Credits" / "Debits" / "Original / Hub categories" (unknown, uncategorized) / "Evidence / exceptions" (reasons, source, missing posting date, invalid) | Whole screen (header, filters, access) |
| 271 | Coverage | "Activity dates" / "Linked records" / "Duplicates excluded" / "Conflicting records" / "No account coverage register returned." | Whole screen (header, filters, access) |
| 272 | Evidence dialogs | Invoice evidence dialog (InvoicePeek) / Bill evidence dialog (BillPeek) | Every tab: drill-down under each number |
| 273 | Behaviour | Auto-reload after saves | Whole screen (header, filters, access) |
| 274 | Behaviour | Cross-screen change events | Whole screen (header, filters, access) |
