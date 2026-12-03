# Egypt and Orders Work Feed release handoff

December 3, 2026. Candidate source starts from v55.83-ABT (59bb31b7). Vercel recorded ABP (806c4786) for the Team and Set-up look and ABS (c45114e1) for inbound Work Feed and grouped Bills. The later ABW production deployment (d8f2c6b4) is ready on both production addresses. The release chat holds the next production slot.

Deployment records for [ABP](https://vercel.com/ktcinternationalinc-bits-projects/nexttrade-hub/CUZLdF4J1MJirdraEy3iDgNjouj2), [ABS](https://vercel.com/ktcinternationalinc-bits-projects/nexttrade-hub/G4f5jASboW6vFXgZEwjPRjTC3t4e) and [ABW](https://vercel.com/ktcinternationalinc-bits-projects/nexttrade-hub/GXP3hFv2Kag13Dtk8Rnyty2gL9Wo).

## Changes for users

- The ten Egypt screens get the new look when the super-admin turns **New menu** on for the current browser. The switch retains its current role and device preference. Egypt header bands keep a dark backdrop with readable text, the main action keeps a gold fill, and the print view uses white paper.
- The Work Feed adds five Orders checks. They cover shipped orders awaiting an issued invoice, Warehouse paperwork still open, missing Pre-load requirements, the existing Shipping In Process deadline, and verified scan-out with a passed ship date and a missing Shipped status. Draft and in-approval invoices direct staff to the existing record. Warehouse’s customer-paperwork checkbox is described as a source status. It provides no evidence of delivery to an individual.
- The Orders feed loads independently of the other Work Feed groups. The personal card opens the exact Order report by source, ID and release. On return, a matching positive result moves the task to Resolved. A timeout, changed source, archived order or missing evidence gives an unverified result. The task projection uses the authorized viewer and subject intersection and the existing history window.
- The [screen consolidation map](../hub-screen-consolidation-map-2026-12-03.md) proposes homes and an acceptance matrix for Invoices, Customers and Collections. It accounts for the current 71 destinations and uses the existing 760-row register for action-level coverage.

## Business rules used

Pre-load checks include the existing Pre-load and Shipping In Process requirements. The existing 30-hour deadline supplies the load-stage flag. A date-only ship value counts as passed after that New York calendar date ends. Scan-out evidence must be present. Closed orders leave the open-work list. Archived rows, duplicate release matches and unsupported checklist fields are excluded from an asserted task or resolution where the source cannot establish it.

## Manager and activity verification

The signed-in fixtures exercise the real identity and permission helpers and the actual Orders, team, assignments and activity routes. An ordinary manager can list direct active reports. An unrelated or inactive person is refused. Orders task types require the viewer and direct report to both hold the relevant access. A manager role alone does not permit changes to Work assignments. The fixture includes a permission withdrawal during a Warehouse request and a failed history-window read.

Activity evidence checks the stored actor ID, restricted history and background actions. In this slice the Hub can verify the result of an Orders or Egypt read without crediting a staff member. NT Warehouse changes still need a verified link between the external actor and a Hub profile. The inspected Egypt confirmation path has no trusted Work Feed actor event. The production browser showed the super-admin session, so a production sign-in under an actual manager account remains unverified.

## Test evidence

| Scope | Result |
| --- | --- |
| Egypt styling | 316 scope assertions passed. The Chromium fixture passed the header and subline contrast, gold action, solid button and neutral row hover, orange note, mobile width and white-paper checks. |
| Navigation | 71 destination keys covered by the map. Nothing-lost and role-parity suites passed 1,234 and 234,774 assertions respectively. |
| Orders and manager routes | All 7 signed-in fixture scenarios passed, including missing and mismatched identity, report scoping, in-flight permission withdrawal, archive and draft invoice handling, positive completion, and activity attribution. |
| Work Feed browser | 35 real React checks passed using a local fixture API. Covered independent loading, exact Order target data, Back, outage recovery, records that disappear without proof, team read-only behavior, inbound coverage, and mobile layouts. |
| Existing related tests | 55 Work Feed checks, 38 lifecycle checks, 31 assignment checks, 65 inbound checks, 78 Orders lifecycle checks and 43 Warehouse feed checks passed. Team Work Feed and activity suites also passed. |
| Integration compatibility | JSX and server modules parsed, Git whitespace checks passed and the candidate patch applied cleanly in a temporary index based on ABW. |

The browser fixture shows the Work Feed’s navigation target and return behavior. The production Vercel build and a signed-in pass through the actual Order detail are release integration checks.

## Release integration

### ACD integrated acceptance

Integrated on ACB `73901040d2fc1bc105a04c9839e657235241b282`, retaining the concurrent Bills and bank-split releases. The New menu switch remains super-admin-only and browser-local. No database migration or financial mutation is part of this release.

Before publication, the RTM release `fb5b48f9a137068a00aea4c27d697a43f327f7ec` reached main as ACC. It is retained through a merge; only the release-note entry conflicted. This Work Feed/Egypt release is therefore ACD, with the RTM search and paid-history behavior preserved unchanged.

Post-merge Orders fixtures, RTM route authorization checks, and 14 isolated reconciliation SQL cases passed. The legacy company-books test banned all arrow functions; it now parses the actual route module and retains its no-database-deletes assertion. This does not modify RTM production behavior.

- Independent review found and fixed two Orders projection cases: a current invoice with blocking flags remains actionable until cleared; an explicitly not-applicable checklist requirement counts as complete.
- Orders route fixtures now pass 9 scenarios, including both additional cases. Work Feed, lifecycle, assignments, team, activity and Orders lifecycle suites passed on the integrated checkout.
- Integrated browser fixture: 35 passed at desktop and narrow mobile widths. Egypt visual fixture and 316 styling-scope assertions passed.
- Nothing-lost suite: 1,234 passed. Updated stale static checks for the existing collapsible Bills navigation and Warehouse Check wire target; neither change alters Accounting behavior. The browser fixture now uses the deployed Inbound trucking allocations heading.
- The earlier 234,774 role-parity result belongs to the candidate owner's run, not a new integrated run.
- Local full build was stopped during compilation because the shared PC had about 230 MB of free RAM with another build running; no compilation failure had been reported. The existing Git-to-Vercel production build is the full-build gate, and its result must be verified before calling ACD live. Production manager acceptance remains pending: there is no active literal Manager or Accounting Manager profile. An authorized supervisor walkthrough must not be reported as a different production role.

The deployment chat owns version allocation, the combined production build and domain checks. Suggested What’s New text is “Try the Egypt screens in New menu. Your Work Feed now points to Orders that need invoices, documents or a stage update.”

Use the frozen patch’s base and digest from the handoff bundle. Apply to the active release branch and rerun the targeted tests after integration. Pair the deployment smoke test with a read-only manager session and one active direct report. Verify scope, one exact Order link and return to the Work Feed, then check the ten Egypt destinations with New menu on and off as super-admin. Review roles on the deployed revision before claiming production manager acceptance.
