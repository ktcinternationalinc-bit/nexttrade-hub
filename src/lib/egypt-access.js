// Max 9 Dec: "They shouldn't see anything dealing with the Egyptian business if they don't have the Egyptian treasury link on their
// dashboard ... If they don't have a permissioning, they don't get to see it." and "the AR and overdue invoices on the top part ...
// only for someone who has super admin or has the specific Egyptian accounting".
// ONE rule for the Home screen and the work feed: the super admin, or the Treasury switch ON (the switch that puts the Egypt
// Treasury link on the person's menu). It only ever HIDES: every other switch a block already asks for is still asked for.
// Server-safe (no imports), var + concatenation.
export var EGYPT_SWITCH = 'Treasury';
export function egyptAccess(isSuper, mp) { return isSuper === true || !!(mp && mp[EGYPT_SWITCH] === true); }

// Max 9 Dec ("a tremendous amount of security gaps ... for anyone who doesn't have permissions for the Egyptian accounting"):
// the Egypt money lists are no longer sent to every signed-in browser. WHAT IS LOADED follows the screens a person holds:
//   money lists (treasury, checks, debts, Egypt bank lines) — only with a switch whose screen reads them;
//   invoices and invoice lines — the same people, plus the screens that list invoices (CRM, Warehouse order picker, Import).
// Home stays stricter than this (egyptAccess above): holding CRM loads invoices for the CRM screen, never puts them on Home.
export var EGYPT_MONEY_SWITCHES = ['Treasury', 'Sales', 'Debts', 'Egypt Bank', 'Reports', 'Customers'];
export var EGYPT_INVOICE_SWITCHES = EGYPT_MONEY_SWITCHES.concat(['CRM', 'Warehouse', 'Import']);
function anyOn(mp, list) { if (!mp) { return false; } for (var i = 0; i < list.length; i++) { if (mp[list[i]] === true) { return true; } } return false; }
export function egyptMoneyData(isSuper, mp) { return isSuper === true || anyOn(mp, EGYPT_MONEY_SWITCHES); }
export function egyptInvoiceData(isSuper, mp) { return isSuper === true || anyOn(mp, EGYPT_INVOICE_SWITCHES); }
// What one load may fetch. known:false = the person could not be read, so nothing new is loaded and nothing is wiped.
export function egyptLoadGate(role, mp, known) {
  if (known !== true) { return { known: false, money: false, inv: false }; }
  var sup = role === 'super_admin';
  return { known: true, money: egyptMoneyData(sup, mp), inv: egyptInvoiceData(sup, mp) };
}

// Server side (assistant, reports and watch routes): the same Home rule from loadUserPermissions(db, id) → { isSuperAdmin, mp, deny,
// readError }. A failed read refuses (fail closed). Written in the Dashboard session (branch claude/feed-mine-egypt-gate), reused here.
export function egyptAllowedCtx(ctx) {
  if (!ctx) { return false; }
  if (ctx.isSuperAdmin === true) { return true; }
  if (ctx.readError) { return false; }
  return !!(ctx.mp && ctx.mp[EGYPT_SWITCH] === true) && !(ctx.deny && ctx.deny[EGYPT_SWITCH] === true);
}
export var EGYPT_REFUSED = 'This is Egypt business data. It is shown only to the super admin and to people with the Egypt Treasury permission. Nothing was shown.';
