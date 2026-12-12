import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from './bank-visibility';
import { loadUserPermissions, userHasPermission } from './server-permissions';
import { effectiveSwitch } from './permission-aliases';
import { companiesAllowed, INTERNAL_VIEW_PERM } from './tax-pack-reports';
import { isAccountantRole } from './accountant-fence';
import { seesPayroll } from './accountant-access';

var TAX_PACK_VIEW = 'tax_pack.view';
var TAX_PACK_PAYROLL = 'tax_pack.payroll';
var NO_COMPANY = 'No company is switched on for you in the Tax pack yet — the super admin switches on KTC, Nextrade or RTM for each person. Nothing was shown.';

// Who is asking and what they may see. → { db, superAdmin, payroll, privateAll, companies, internalView, accountant } | { error, status }
// internalView (Max 12 Dec 2026): KTC's Internal view of the P&L — the super admin, or "Tax pack: Internal view"; NEVER an accountant (the
// accountant fence counts every tax_pack switch, so the role is checked here too). tax-pack-reports internalViewAllowed adds KTC + RTM.
export async function taxPackIdentity(req) {
  var access;
  try { access = await authorizeBankVisibility(req, createClient, process.env); } catch (e) { return { error: (e && e.status === 401) ? 'Sign in again.' : 'Your sign-in could not be verified.', status: (e && e.status) || 401 }; }
  if (!access || !access.db) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  if (access.isVerifiedSuperAdmin === true) { return { db: access.db, profileId: access.profileId, superAdmin: true, payroll: true, privateAll: true, insight: true, companies: companiesAllowed(true), internalView: true, accountant: false }; }
  var ctx = await loadUserPermissions(access.db, access.profileId);
  if (ctx.readError) { return { error: 'Permissions could not be read right now — nothing was shown. Try again.', status: 503 }; }
  if (!userHasPermission(ctx, TAX_PACK_VIEW)) { return { error: 'The Tax pack is for the super admin and the accountants the super admin names.', status: 403 }; }
  var companies = companiesAllowed(false, function (p) { return userHasPermission(ctx, p); });
  if (!companies.length) { return { error: NO_COMPANY, status: 403 }; }
  return { db: access.db, profileId: access.profileId, ctx: ctx, superAdmin: false, insight: !ctx.readError && effectiveSwitch(ctx.mp, ctx.deny, 'accounting.managerial_insight') === true, payroll: seesPayroll(ctx.role, userHasPermission(ctx, TAX_PACK_PAYROLL)), privateAll: userHasPermission(ctx, 'bank.view_private'), companies: companies,
    accountant: isAccountantRole(ctx.role), internalView: !isAccountantRole(ctx.role) && userHasPermission(ctx, INTERNAL_VIEW_PERM) === true };
}
