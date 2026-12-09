// v55.83-AFI — Max 9 Dec 2026: "They shouldn't see anything dealing with the Egyptian business if they don't have the Egyptian treasury
// link on their dashboard. They don't have the permission ... If they don't have a permissioning, they don't get to see it."
// ONE rule for the Egypt business, used by the screens (page.jsx menu + dashboard money), the work feed and the assistants' server
// route: the super admin, or a person whose Treasury switch is ON. Every Egypt screen ALSO keeps its own switch (Sales, Checks, …).
// Not Egypt (Max 9 Dec): Open Accounts — shared by both businesses, open to anyone with accounting in either.
// Pure, no 'use client': safe in the browser and in server routes.
export var EGYPT_TABS = ['treasury', 'egyptbank', 'checks', 'debts', 'sales'];
export var EGYPT_SWITCH = 'Treasury';
export function egyptAllowed(isSuperAdmin, modulePerms) {
  return isSuperAdmin === true || !!(modulePerms && modulePerms[EGYPT_SWITCH] === true);
}
// Server side: the same rule from loadUserPermissions(db, id) → { isSuperAdmin, mp, deny, readError }. A failed read refuses (fail closed).
export function egyptAllowedCtx(ctx) {
  if (!ctx) { return false; }
  if (ctx.isSuperAdmin === true) { return true; }
  if (ctx.readError) { return false; }
  return !!(ctx.mp && ctx.mp[EGYPT_SWITCH] === true) && !(ctx.deny && ctx.deny[EGYPT_SWITCH] === true);
}
export var EGYPT_REFUSED = 'This is Egypt business data. It is shown only to the super admin and to people with the Egypt Treasury permission. Nothing was shown.';
