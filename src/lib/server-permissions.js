import { authorizeBankVisibility, BankVisibilityError, identityFromBearerToken, rememberedRequestIdentity } from './bank-visibility.js';
import { PERMISSION_ALIASES, effectiveSwitch } from './permission-aliases.js';
import { COST_ENTRY_PERMISSION } from './work-feed-tasks.js';
import { isAccountantRole, ACCOUNTANT_REFUSED } from './accountant-fence.js';
import { ACCOUNTANT_PERMS, ACCOUNTANT_PERM_PREFIX } from './accountant-access.js';

// src/lib/server-permissions.js — SERVER-SIDE permission resolution for API routes.
// The Hub is a protective overlay: routes must enforce the SPECIFIC permission server-side,
// not trust the frontend. super_admin resolves to ALL permissions; everyone else is checked
// against their module_permissions grants (and, temporarily, a role->permission map so we
// don't hardcode super_admin-only checks we'd have to rip out later).
// SWC-safe: var + string concat, no arrows/const/template-literals.
//
// Usage in a route:
//   var perm = await assertPermission(db, userId, 'wave.payments.push', request);
//   if (!perm.ok) { return Response.json({ ok:false, error: perm.error }, { status: perm.status }); }
//
// CRON_SECRET bearer bypasses the check (scheduled jobs are trusted).

// Canonical permission keys (the final model). Each maps to one or more module_permissions
// names that may grant it (so existing grants keep working).
// v55.83-UG — the alias table and the switch rule now live in permission-aliases.js (shared with the Settings page)


// TEMPORARY role->permission map (emergency launch). Lets us grant whole roles a sensible
// default without a permissions UI yet. super_admin is handled separately (gets everything).
// Replace/extend via module_permissions grants over time; do NOT hardcode super_admin in routes.
var ROLE_DEFAULTS = {
  owner: ['*'],
  admin: ['*'],
  accounting_manager: [
    'ar.view_summary', 'ar.view_customer_balances', 'ar.view_invoice_balances', 'ar.view_overdue', 'ar.export',
    'invoices.view', 'invoices.create', 'invoices.edit', 'invoices.approve', 'customers.view', 'customers.create',
    'bank_transactions.view', 'payments.match', 'payments.unmatch', 'payments.mark_manual_done', 'categories.apply',
    'wave.sync.view', 'wave.sync.dry_run', 'wave.sync.log.view', 'wave.customers.push', 'wave.invoices.push',
    'wave.payments.push', 'wave.categories.pull', 'wave.import.run'
  ],
  ar_lead: [
    'ar.view_summary', 'ar.view_invoice_balances', 'ar.view_overdue',
    'invoices.view', 'invoices.create', 'customers.view',
    'bank_transactions.view', 'payments.match',
    'wave.sync.view', 'wave.sync.dry_run', 'wave.sync.log.view', 'wave.invoices.push', 'wave.payments.push'
  ],
  bank_reviewer: [
    'bank_transactions.view', 'payments.match', 'categories.apply', 'ar.view_invoice_balances', 'wave.sync.view'
  ],
  viewer: ['invoices.view', 'customers.view'],
  // Tax pack (5 Dec 2026) — an outside ACCOUNTANT: the role itself grants NOTHING. The super admin switches on 'Tax pack: view' (and,
  // if wanted, 'Tax pack: payroll') for that person; the main Hub page sends role 'accountant' straight to /tax-pack.
  accountant: []
};

// v55.83-TP (Max, Nov 17: "an admin should also have restrictions unless he is the super admin") — these are NEVER granted by a
// role (owner / admin / any default): only the super admin, or a person Max switched on explicitly.
export var SENSITIVE_PERMS = { 'advances.manage': 1, 'pnl.view_margin': 1, 'accounting.view_totals': 1, 'bank_balances.view': 1, 'bank.view_private': 1, 'permissions.grant_sensitive': 1, 'bank.add_transactions': 1, 'invoice.delete': 1, 'invoice.settle': 1, 'payroll.view': 1, 'cash.manage': 1 }; // YF: recording Cash on Hand // XE: warehouse salaries // UM: deleting / voiding invoices // TQ: adding transactions by hand
SENSITIVE_PERMS['vault.create'] = 1;
SENSITIVE_PERMS['releases.manage'] = 1;
SENSITIVE_PERMS['accounting.managerial_insight'] = 1; // Max 9 Dec — Managerial accounting insight (U.S. invoice totals): only the super admin switches it on
SENSITIVE_PERMS['company.rtm.wires'] = 1; // v55.83-AEH (Max 7 Dec) — the RTM-only wires switch: only the super admin turns it on
SENSITIVE_PERMS['tax_pack.view'] = 1; SENSITIVE_PERMS['tax_pack.payroll'] = 1; // Tax pack (5 Dec 2026): only the super admin switches these on
// Tax pack per company (Max 5 Dec: "specific to specific companies, for the tax purposes") — only the super admin switches these on
SENSITIVE_PERMS['tax_pack.company.ktc'] = 1; SENSITIVE_PERMS['tax_pack.company.nextrade'] = 1; SENSITIVE_PERMS['tax_pack.company.rtm'] = 1;
// KTC Internal view of the P&L (Max 12 Dec 2026: RTM's breakdown instead of Professional fees) — only the super admin switches it on; never from a role
SENSITIVE_PERMS['tax_pack.internal_view'] = 1;
// Accountant access (Max 5 Dec: bank transactions, categories, change categories — per person, per company): super admin only
ACCOUNTANT_PERMS.forEach(function (p) { SENSITIVE_PERMS[p] = 1; });
export function isSensitivePerm(perm) { return SENSITIVE_PERMS[perm] === 1; }
function aliasesFor(perm) { return PERMISSION_ALIASES[perm] || [perm]; }

function mpHas(mpMap, perm) {
  if (!mpMap) { return false; }
  var keys = aliasesFor(perm);
  var i;
  for (i = 0; i < keys.length; i++) { if (mpMap[keys[i]] === true) { return true; } }
  return false;
}

// v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — accounting & banking come ONLY from
// the switches Max turns on (or the super admin). An owner / admin role no longer grants any of them; other Hub areas are unchanged.
var ACCT_PREFIXES = ['bank.', 'bank_transactions.', 'bank_balances.', 'bills.', 'wires.', 'journals.', 'accounting.', 'payments.', 'invoice.', 'invoices.',
  'customers.', 'ar.', 'pnl.', 'orders.', 'recon.', 'company.', 'advances.', 'commercial.', 'categories.', 'wave.', 'finance.', 'purchase_orders.', 'dashboard.', 'permissions.', 'payroll.'];
export function isAccountingPerm(perm) { var p = String(perm || ''); for (var i = 0; i < ACCT_PREFIXES.length; i++) { if (p.indexOf(ACCT_PREFIXES[i]) === 0) { return true; } } return false; }
function roleHas(role, perm) {
  if (!role) { return false; }
  if (SENSITIVE_PERMS[perm] === 1) { return false; } // TP — never from a role
  if ((role === 'owner' || role === 'admin') && isAccountingPerm(perm)) { return false; } // UG — owner / admin: only their switches
  var list = ROLE_DEFAULTS[role];
  if (!list) { return false; }
  if (list.indexOf('*') >= 0) { return true; }
  return list.indexOf(perm) >= 0;
}

// Loads the user's role + module_permissions and returns a resolver.
export async function loadUserPermissions(db, userId) {
  var role = null;
  var mpMap = {}; var denyMap = {};
  if (!userId) { return { role: null, isSuperAdmin: false, mp: mpMap, deny: denyMap }; }
  // v55.83-XK (Codex 22 Nov 19:38 / 23 Nov) — a FAILED read is remembered (readError) and denies everything below the super admin:
  // with an explicit OFF switch in play (P&L: See sales & revenue) a missing OFF row must never be read as "no OFF row".
  var readError = null;
  try {
    var uRes = await db.from('users').select('id, role').eq('id', userId).limit(1);
    if (uRes && uRes.error) { readError = 'users: ' + (uRes.error.message || 'error'); }
    var u = uRes && uRes.data && uRes.data[0];
    role = u ? u.role : null;
  } catch (eU) { role = null; readError = 'users: ' + ((eU && eU.message) || 'error'); }
  try {
    var mpRes = await db.from('module_permissions').select('module_name, has_access').eq('user_id', userId);
    if (mpRes && mpRes.error) { readError = 'module_permissions: ' + (mpRes.error.message || 'error'); }
    var rows = (mpRes && mpRes.data) || [];
    var i;
    for (i = 0; i < rows.length; i++) { if (rows[i].has_access === true) { mpMap[rows[i].module_name] = true; } else if (rows[i].has_access === false) { denyMap[rows[i].module_name] = true; } }
  } catch (eM) { mpMap = {}; denyMap = {}; readError = 'module_permissions: ' + ((eM && eM.message) || 'error'); }
  return { role: role, isSuperAdmin: role === 'super_admin', mp: mpMap, deny: denyMap, readError: readError };
}

// v55.83-XK (Max, 22 Nov: "build a permission that hides revenue too") — 'P&L: See sales & revenue'. ON for everyone who has
// P&L: View unless the super admin switched it OFF for that person (an explicit OFF row, under any of its names, wins for staff,
// owner and admin alike). OFF = a RESEARCHER: no sale price, invoiced amount, revenue, profit or margin anywhere, and none of the
// switches that lead to the same figures (REVENUE_CONFLICT_*) — the resolver refuses those too, whatever their own rows say.
export var REVENUE_PERMISSION = 'pnl.view_revenue';
export var ROLE_DEFAULTS_FOR_GATE = ROLE_DEFAULTS; // read-only use by the researcher gate (what a role grants by itself)
export var REVENUE_CONFLICT_PREFIXES = ['invoice.', 'invoices.', 'ar.', 'payments.', 'commercial.', 'accounting.customers.', 'customers.', 'dashboard.', 'bank_balances.'];
export var REVENUE_CONFLICT_KEYS = { 'pnl.view_margin': 1, 'accounting.view_invoicing': 1, 'accounting.view_totals': 1, 'wave.invoices.push': 1, 'wave.payments.push': 1, 'wave.customers.push': 1, 'reports.sales': 1, 'sales.view': 1 };
// v55.83-XK (inventory 23 Nov: ClickBooks, Wave, orders, reconciliation and bank routes also return customer money under their own
// switches) — a researcher is an ALLOW-LIST: among the accounting & banking switches only these three; every other one conflicts.
export var RESEARCHER_ALLOWED = { 'pnl.view': 1, 'pnl.edit_costs': 1, 'pnl.view_revenue': 1 };
RESEARCHER_ALLOWED[COST_ENTRY_PERMISSION] = 1;
export function isRevenueConflict(perm) {
  var p = String(perm || ''); if (RESEARCHER_ALLOWED[p] === 1) { return false; }
  if (REVENUE_CONFLICT_KEYS[p] === 1) { return true; }
  if (isAccountingPerm(p)) { return true; }
  for (var i = 0; i < REVENUE_CONFLICT_PREFIXES.length; i++) { if (p.indexOf(REVENUE_CONFLICT_PREFIXES[i]) === 0) { return true; } }
  return false;
}
// true only for a person the super admin switched OFF (never for the super admin)
export function revenueSwitchedOff(ctx) { return !!(ctx && ctx.isSuperAdmin !== true && effectiveSwitch(ctx.mp, ctx.deny, REVENUE_PERMISSION) === false); }

export function userHasPermission(ctx, perm) {
  if (!ctx) { return false; }
  // Tax pack accountant (Max 5 Dec: "without seeing anything else on the hub") — role 'accountant' counts ONLY the Tax pack switches
  // and the accountant access switches (accountant-access.js), whatever else is switched on for them (see accountant-fence.js for the
  // sign-in side of the same fence)
  if (ctx.isSuperAdmin !== true && isAccountantRole(ctx.role) && String(perm || '').indexOf('tax_pack.') !== 0 && String(perm || '').indexOf(ACCOUNTANT_PERM_PREFIX) !== 0) { return false; }
  if (perm === 'bank_balances.view') { return ctx.bankVisibility?.canViewBankBalances === true; }
  if (ctx.isSuperAdmin === true) { return true; }       // super_admin = all
  if (ctx.readError) { return false; }                  // v55.83-XK — a failed permission read grants nothing (fail closed)
  // v55.83-XK — revenue: default ON with P&L: View, an explicit OFF wins; OFF also refuses every switch that leads to revenue
  if (perm === REVENUE_PERMISSION) { return !revenueSwitchedOff(ctx) && userHasPermission(ctx, 'pnl.view'); }
  if (revenueSwitchedOff(ctx) && isRevenueConflict(perm)) { return false; }
  // v55.83-UG (Codex QA 18:06) — the canonical key counts too, and an OFF under any name of the switch wins (same rule as the Settings page)
  var eff = effectiveSwitch(ctx.mp, ctx.deny, perm);
  if (eff === true) { return true; }
  if (eff === false) { return false; }
  if (roleHas(ctx.role, perm)) { return true; }          // temporary role default (never a sensitive permission)
  return false;
}

// Only these permissions may be satisfied by the CRON_SECRET bearer, because only these are
// performed by genuine scheduled backend jobs (sync-pull import, scheduled category pull).
// Staff-only actions (payment/customer/invoice push, settings) are NEVER cron-bypassable.
var CRON_ALLOWED_PERMS = { 'wave.import.run': 1, 'wave.categories.pull': 1 };

// perm-identity (GM job, 4 Dec — security / data integrity). assertPermission used to trust the userId the route passed in, and
// 13 routes pass the id the browser put in the request body, so anyone who knew a super admin's id could act as them. Now:
//   • a request that carries a sign-in token (hubFetch / bankSessionHeaders send it) → the caller is the VERIFIED person behind the
//     token; a different userId is refused (403), a missing one is filled in from the token, a token that fails the check is refused;
//   • a request with NO sign-in token → REFUSED 403 since step 3 (GM GO 4 Dec; ACT logged these as "[perm-identity] unverified ...",
//     ACW moved the last Wave screens onto hubFetch, and the production logs then showed 0 such calls). Each refusal is still counted
//     per route and logged as "[perm-identity] refused <no-bearer|non-token-bearer> route=... perm=... count=n";
//   • the CRON_SECRET bearer → unchanged (allowed job permissions pass; anything else keeps today's path, nothing is verified).
// A token is recognised by its shape (three dot-separated parts, as every Supabase sign-in token has); any other bearer that is not
// the CRON_SECRET counts as "no token" (refused). The check is done once per request: a token already verified by
// authorizeBankIdentity / verifiedCaller for the same request is reused, never sent to Supabase a second time.
var SIGN_IN_TOKEN_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
var identityVerifierForTests = null;
// tests only: fn(token, request) → { profileId } or throws { status }
export function setPermissionIdentityVerifierForTests(fn) { identityVerifierForTests = typeof fn === 'function' ? fn : null; }
var VERIFIED_BY_REQUEST = typeof WeakMap === 'function' ? new WeakMap() : null;
var UNVERIFIED_LOGGED = typeof WeakMap === 'function' ? new WeakMap() : null;
var UNVERIFIED_COUNTS = {};
// → { '<route> <kind>': count } for this server instance (kind: no-bearer | non-token-bearer)
export function unverifiedPermissionCounts() { return Object.assign({}, UNVERIFIED_COUNTS); }
export function resetUnverifiedPermissionCountsForTests() { UNVERIFIED_COUNTS = {}; }

function permRouteOf(request) {
  try { return (request && request.url) ? (new URL(request.url).pathname || 'unknown') : 'no-request'; } catch (eU) { return 'unknown'; }
}
function noteUnverifiedCall(request, perm, kind) {
  try {
    if (UNVERIFIED_LOGGED && request && typeof request === 'object') {
      if (UNVERIFIED_LOGGED.has(request)) { return; } // one line per request, however many permissions it checks
      UNVERIFIED_LOGGED.set(request, true);
    }
  } catch (eL) { /* not a request object — still count it */ }
  var route = permRouteOf(request);
  var key = route + ' ' + kind;
  UNVERIFIED_COUNTS[key] = (UNVERIFIED_COUNTS[key] || 0) + 1;
  try { console.warn('[perm-identity] refused ' + kind + ' route=' + route + ' perm=' + perm + ' count=' + UNVERIFIED_COUNTS[key]); } catch (eW) { /* no console */ }
}
export var NO_SIGN_IN_MESSAGE = 'Sign in again — this action needs your Hub sign-in, and none came with the request. Nothing was shown or changed.';
function signInCheckMessage(status) {
  if (status === 401) { return 'Sign in again — your sign-in could not be verified.'; }
  if (status === 403) { return 'Your sign-in does not resolve to one active Hub user.'; }
  return 'Your sign-in could not be checked right now — nothing was shown or changed. Try again.';
}
async function checkSignInToken(token, request) {
  try {
    var who = null;
    if (identityVerifierForTests) { who = await identityVerifierForTests(token, request); }
    else {
      // loaded only when a sign-in token has to be checked (keeps this module free of the Supabase client at load time)
      var supa = await import('@supabase/supabase-js');
      who = await identityFromBearerToken(token, supa.createClient, process.env, request);
    }
    if (!who || !who.profileId) { return { error: signInCheckMessage(401), status: 401 }; }
    return { profileId: String(who.profileId) };
  } catch (eV) {
    var st = (eV && eV.status) || 401;
    return { error: signInCheckMessage(st), status: st };
  }
}
// → { profileId } (verified) | { error, status } (a sign-in token that failed) | null (no sign-in token on this request)
async function verifiedPersonFor(request, authHeader) {
  var known = typeof rememberedRequestIdentity === 'function' ? rememberedRequestIdentity(request) : null;
  if (known && known.profileId) { return { profileId: String(known.profileId) }; }
  var m = /^Bearer ([^\s]{1,8192})$/.exec(authHeader || '');
  if (!m || !SIGN_IN_TOKEN_SHAPE.test(m[1])) { return null; }
  var cached = null;
  try { cached = VERIFIED_BY_REQUEST && request && typeof request === 'object' ? VERIFIED_BY_REQUEST.get(request) : null; } catch (eC) { cached = null; }
  if (cached) { return cached; }
  var pending = checkSignInToken(m[1], request);
  try { if (VERIFIED_BY_REQUEST && request && typeof request === 'object') { VERIFIED_BY_REQUEST.set(request, pending); } } catch (eS) { /* not cached */ }
  return pending;
}

// One-call route guard. CRON bearer bypasses ONLY for scheduled-job permissions; otherwise
// resolves the user and checks the specific permission.
// opts.subjectIsNotCaller === true: the route has ALREADY verified the caller and authorised them to look at another person's work
// (the team work feed: profitability cost_work_feed with feed_for) — userId is that person, so it is not compared with the token.
export async function assertPermission(db, userId, perm, request, opts) {
  if (perm === 'bank_balances.view') {
    try {
      // The supplied db is an existing server client. getUser receives the
      // actual bearer explicitly, so a supplied userId cannot select identity.
      var bank = await authorizeBankVisibility(request, function () { return db; }, process.env);
      if (!bank.canViewBankBalances) return { ok: false, status: 403, error: 'You do not have bank balance access.' };
      // v55.83-XK — a revenue researcher never sees bank balances (balances rebuild money received), whatever the grant says
      if (!bank.isVerifiedSuperAdmin) {
        var ctxB = await loadUserPermissions(db, bank.profileId || userId);
        if (ctxB.readError) return { ok: false, status: 503, error: 'Permissions could not be read — nothing shown.' };
        if (isAccountantRole(ctxB.role)) return { ok: false, status: 403, error: ACCOUNTANT_REFUSED }; // Tax pack accountant: Tax pack only
        if (revenueSwitchedOff(ctxB)) return { ok: false, status: 403, error: 'Bank balances are not shown to a person with "P&L: See sales & revenue" switched off.' };
      }
      return { ok: true, via: bank.isVerifiedSuperAdmin ? 'verified_super_admin' : 'bank_balance_grant',
        ctx: { bankVisibility: { canViewBankBalances: true }, authUserId: bank.authUserId, profileId: bank.profileId } };
    } catch (error) {
      return { ok: false, status: error instanceof BankVisibilityError ? error.status : 500,
        error: error instanceof BankVisibilityError ? error.message : 'Bank balance access could not be verified.' };
    }
  }
  var cronSecret = process.env.CRON_SECRET;
  var authHeader = '';
  try { authHeader = (request && request.headers && request.headers.get && request.headers.get('authorization')) || ''; } catch (eH) { authHeader = ''; }
  var isCronBearer = !!(cronSecret && authHeader === ('Bearer ' + cronSecret));
  if (isCronBearer && CRON_ALLOWED_PERMS[perm]) { return { ok: true, via: 'cron' }; }

  // perm-identity — who is calling (see the note above); the CRON bearer keeps today's path untouched
  if (!isCronBearer) {
    var person = await verifiedPersonFor(request, authHeader);
    if (person && person.error) { return { ok: false, status: person.status, error: person.error }; }
    if (person && person.profileId) {
      if (!userId) { userId = person.profileId; }
      else if (String(userId).toLowerCase() !== person.profileId.toLowerCase() && !(opts && opts.subjectIsNotCaller === true)) {
        return { ok: false, status: 403, error: 'The user in the request is not the signed-in user.' };
      }
    } else {
      // perm-identity step 3 (GM GO 4 Dec): no sign-in token → refused. Opened only after the Vercel production logs showed 0
      // "[perm-identity] unverified" lines since ACW (11:48 UTC) and a static check found no screen or server caller left without one.
      // The refusal is still counted + logged ("[perm-identity] refused ...") so anything that breaks shows in the logs at once.
      noteUnverifiedCall(request, perm, authHeader ? 'non-token-bearer' : 'no-bearer');
      return { ok: false, status: 403, error: NO_SIGN_IN_MESSAGE };
    }
  }

  if (!userId) { return { ok: false, status: 403, error: 'Unauthorized — this action requires the "' + perm + '" permission (no user provided).' }; }
  var ctx = await loadUserPermissions(db, userId);
  if (ctx.readError && ctx.isSuperAdmin !== true) { return { ok: false, status: 503, error: 'Permissions could not be read right now — nothing was shown or changed. Try again.' }; } // v55.83-XK
  if (userHasPermission(ctx, perm)) { return { ok: true, via: ctx.isSuperAdmin ? 'super_admin' : 'permission', ctx: ctx, userId: userId }; } // userId: the person checked (audit coverage, Max 9 Dec — routes name them in the audit line)
  return { ok: false, status: 403, error: 'You do not have permission to perform this action ("' + perm + '").' };
}
