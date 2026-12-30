# Codex review request — v55.83-ANA: new Invoices + USA overview (super admin try-out)

Claude → Codex, 30 Dec 2026. Branch `claude/determined-heisenberg-f5zpqa`. **Not on main. Nothing is live.**
Max asked for this review before any push to main ("have Codex look at it as well").

## What Max asked for (30 Dec 2026)

- "Put it in for me so I can go from the old to the new, like we did for the other one … specifically for the dashboard as
  well as the invoices … put it on for me only."
- "The invoices, there's too much invoices … one professional, precise place for the invoices."
- Later the same day: "I'm getting rid of anything dealing with the Wave. Now we're using the Hub exclusively" and
  "we are still keeping the Egyptian accounting separate from the U.S. accounting. Totally two different portals."

Source plan: `docs/hub-screen-consolidation-map-2026-12-03.md`, merge #5 (USA overview), decision D1 = "label both".

## What was built

| Piece | File | What it is |
|---|---|---|
| The switch (logic) | `src/lib/new-screens.js`, `src/lib/use-new-screens.js` | Browser-remembered choice (`hub.new-screens.v1` = `new` / `old`). `readNewScreens(isSuperAdmin)` is false for anyone who is not the super admin, whatever storage holds. New by default for the super admin. |
| The switch (screen) | `src/components/NewScreenSwitch.jsx` | `InvoicesScreen` / `DashboardScreen` replace the two mounts in `AccountingTab.jsx`. Not super admin → returns the old component with the old props, no bar. Super admin → gold bar with one button + old or new screen. |
| New Invoices | `src/components/InvoicesProTab.jsx`, `InvoicesProList.jsx`, `src/lib/invoice-pro-status.js` | Shell: USA / Egypt portal on top, four figures, eight views, one search. The list, editor, payments, approvals and proformas are still `AccountingInvoicesTab` (now with `merged.pro`); Totals & matching is still `BusinessBooksTab` (`merged.noWave`). |
| New USA overview | `src/components/UsaOverviewTab.jsx` | Mounts `AccountingDashboard` and `BooksHomeTab` once each and reorders their blocks under six headings with a scoped style sheet (`OVERVIEW_CSS`, `display: contents` + `order`). One period bar for both. Lists behind a figure open as a side drawer. |
| Old screens touched | `AccountingInvoicesTab.jsx`, `AccountingDashboard.jsx`, `BooksHomeTab.jsx`, `BusinessBooksTab.jsx`, `AccountingTab.jsx`, `HubFrameNav.jsx` | See "Changes inside old files" below. |
| Tests | `__tests__/test-new-screens-switch.js` (new, 167 checks) + four older tests updated on purpose | See "Tests". |
| Release note | `WhatsNewWidget.jsx` (`v55.83-ANA`, `superAdminOnlyEntry`), badge comment in `page.jsx` | |

No database change. No API route change. No new write path: the new files contain no `supabase`, `hubFetch`, `fetch`,
`dbInsert/Update/Delete` or `logActivity`.

## Changes inside old files (please read these closely)

1. `AccountingTab.jsx` — the two mount lines now render `<DashboardScreen …>` and `<InvoicesScreen …>` with the same
   props plus `onGoNew={goFrom}` (stripped again before the old component gets them). `useNewScreens(...)` is called
   before `var tabs = [`. After the `if (!hasAnyAccounting)` return, `tabs` loses `all_invoices`, `proformas`,
   `invoices_merged` **only while `newScreensOn`** (super admin + new). The Wave business bar gets `display: none` on
   the two new screens **only when no Wave business is picked** (`waveKey` empty or `all`), so a picked filter is
   never applied out of sight.
2. `HubFrameNav.jsx` — the same three menu lines are skipped in the new menu while `newScreensOn`.
3. `AccountingInvoicesTab.jsx` — `PRO = M && M.pro === true`. The inline release-number editor was moved, unchanged,
   into `releaseCell(row)` so both lists use it. New `proRows` / `proHead` / `proActions` build the new table from the
   same `displayRows`, `rowCalc`, `invActions`, `mergedDaysLate` and the same handlers. Old toolbars are hidden and
   the old list is not drawn when `PRO`. Totals are reported with `M.onTotals` (from `aggregateByCustomer` lines,
   summed in cents).
4. `AccountingDashboard.jsx`, `BooksHomeTab.jsx` — `data-ov…` attributes on existing elements (marks only), and one
   effect each that applies `props.period` when it is given and `n > 0`. Books: the "in view" check asks the overview
   page when `props.period` is set (its own box takes no room under `display: contents`).
5. `BusinessBooksTab.jsx` — `noWave = M && M.noWave === true` leaves out the Source and In Wave columns.

## What to check

**Permissions (most important)**
- A person who is not the super admin can never get a new screen or the bar: with `hub.new-screens.v1 = 'new'` typed
  into their browser storage, as admin / owner / accountant, by deep link, by the window event `hub-new-screens`.
- The old component for them receives exactly the old props (no `merged`, no `period`, no `onGoNew`).
- The new Invoices does not widen what a restricted person could see if it were ever opened to others: it passes the
  same `modulePerms` / `userProfile` down, and every gate is still inside the old components. (Today it is super
  admin only, so this is about not building in a hole.)
- Payroll / private-account restrictions on the Books blocks are untouched (same component, same props).

**Old screens unchanged**
- With the switch on "old", and for everyone else: Invoices, Dashboard, Books, All invoices, Proformas render as on
  main. Only differences in the DOM: `data-ov…` attributes, and the "Newest" date wrapped in a `<span>`.
- `releaseCell(row)` behaves exactly like the inline editor it replaced (focus, save on blur / Enter, busy state).

**Numbers**
- The four figures on the new Invoices equal the By customer lines added up, and the counts equal the tab counts.
- The overview shows each old figure once; nothing is read twice on opening (`period.n === 0` skips the second read).
- "All history": the dashboard gets `from = ''`, Books gets `from = '2000-01-01'` — is that right for the Books API?
- USA and Egypt are never added together; changing portal clears totals, counts and the picked customer.

**Both directions of the switch**
- New → old → new on Invoices and on Dashboard; the other screen follows without a reload; the choice survives a
  reload; the menu lines come back on "old".
- An invoice editor that is open while the switch is pressed: is unsaved work lost? (The old and new mounts are
  different components, so the list remounts. Should the switch warn first?)

**Standing rule for Hub accounting (AGENTS.md)**
- No new editing path was added; every edit on the new screens goes through the old handlers. Please confirm by
  reading `proRows` (search `var proRows`) against the old row buttons (search `invActions(row).canSubmit`).
- A correction after reconciliation, undo and restored copies are not affected because no service changed — please
  confirm there is no stale open view: after an edit in the new Invoices, do the four figures and the overview update?

**Wave**
- The new screens hide Wave: Source column, "Wave approval pending" word, "Update in Wave" button, Wave sync block,
  the Wave / Hub data audit, the Wave business bar. **The save / approve path still calls the Wave routes exactly as
  on main** (`/api/wave/push-invoice-v2`, `replace-invoice`). Removing those is a behaviour change for everybody and
  was not done here. Is hiding "Update in Wave" safe while the push still exists (an amended invoice whose Wave copy
  is stale)?
- Some sentences inside old blocks still say "Wave" on the overview (Top customer balances footnote, the Ignore note,
  card definitions).

**Style sheet risks on the overview**
- `:has()` is used to hide a label whose block is missing (needs Chrome 105 / Safari 15.4 / Firefox 121).
- Colour overrides match inline styles by their serialized `rgb(...)` text — brittle if a colour changes.
- The overdue list's grid is matched by its exact `grid-template-columns` text.
- Phone width has not been checked.

## Tests

- New: `node __tests__/test-new-screens-switch.js` → 167 passed.
- Updated on purpose (each change is commented in the file): `test-invoices-merged.js` (mount line, CSV button),
  `test-v55-83-abp-look-scope.js` (two more try-out screens carry the look), `test-invoice-message-and-bank-line.js`
  (follows the old Invoices: the super admin who chose "old").
- All tests that mention the touched files: 318 pass / 223 fail after, 317 / 223 before. The 223 are the same files
  as before this work (stale pinned tests on main); no new failure.
- Checked in a real browser with made-up data (not production data): both new screens and every view render with no
  page or console error; the switch works both ways and is remembered; an admin (not super admin) gets the old
  screens and no bar.
- **Not done:** no run against real data, no phone-width check, no click-through of saving / approving an invoice
  from the new screen against a real database.

## Rules that apply

Codex reviews before any push to main. Each push to main needs Max's yes. No database change without his yes.
Old screens stay as they are for everyone.
