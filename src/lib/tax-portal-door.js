// v55.83-AGV — the Tax portal item at the top of the Hub's left menu. Pure, no React, no database. SWC-safe (var + string concat).
import { accountantScope } from './accountant-access';

// v55.83-AGV — the Tax portal item at the top of the left menu (Max 12 Dec 2026: "You need to have a specific item on the left-hand menu,
// specific for tax reporting or something, tax portal ... That has everything in there. One-stop shop"). It opens /tax-pack, the
// Accounting portal. Drawn for the super admin and for anyone with at least one portal switch on; the portal page itself still
// decides what each person sees (server-side), so this only decides whether the item is drawn.
export var TAX_PORTAL_HREF = '/tax-pack';
export function mayOpenTaxPortal(isSuper, modulePerms) {
  if (isSuper === true) { return true; }
  var mp = modulePerms || {};
  var has = function (k) { return !!k && mp[k] === true; };
  var sc = accountantScope(false, has, has('tax_pack.view'));
  return Object.keys(sc).some(function (c) { var a = sc[c] || {}; return Object.keys(a).some(function (k) { return a[k] === true; }); });
}
