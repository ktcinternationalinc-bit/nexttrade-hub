// Accountant fence (Max 5 Dec: "allow people to log in and see the accounting ... like my accountant, without seeing anything else
// on the hub"). A person whose Hub role is 'accountant' may use TWO server routes: the Tax pack and the accountant route
// (bank lines, categories and one-line category changes, each only for the companies switched on — accountant-access.js). Every other Hub API refuses them,
// whatever switches they hold. The fence sits in the places that turn a sign-in token into a Hub person:
//   • bank-visibility.js identityFromBearerToken — behind authorizeBankIdentity / authorizeBankVisibility / verifiedCaller /
//     waveCaller / notifySender / ledgerly and assertPermission (the check almost every route uses);
//   • phone-auth.js requireUser (phone, WhatsApp, Ask, image / social / SEO helpers);
//   • the two routes with their own sign-in check (transcribe, tts).
// And, second line, server-permissions.js userHasPermission: role 'accountant' counts ONLY tax_pack.* switches.
// Server-safe, no imports. SWC-safe: var + concatenation.

export var ACCOUNTANT_ROLE = 'accountant';
// the only server routes an accountant sign-in opens (exact paths)
// + the archived books (Wave / QuickBooks transaction history, Max 6 Dec: "also available for ... accountant permission") — that route
// opens only the books whose Tax pack company switch is on, payroll only with "Tax pack: payroll".
export var ACCOUNTANT_ALLOWED_API = ['/api/accounting/tax-pack', '/api/accounting/accountant', '/api/accounting/ktc-wave-archive', '/api/accounting/monthly-statement-original', '/api/accounting/statements'];
export var ACCOUNTANT_REFUSED = 'This sign-in opens the accountant pages only (Tax pack, bank lines, categories, transaction history) — nothing else in the Hub is shown to it.';

export function requestPath(request) {
  try { return (request && request.url) ? (new URL(request.url).pathname || '') : ''; } catch (e) { return ''; }
}
// true when an accountant may use this request's route (unknown route → false)
export function accountantMayUse(request) {
  var p = requestPath(request).replace(/\/+$/, '');
  for (var i = 0; i < ACCOUNTANT_ALLOWED_API.length; i++) { if (p === ACCOUNTANT_ALLOWED_API[i]) { return true; } }
  return false;
}
export function isAccountantRole(role) { return String(role || '') === ACCOUNTANT_ROLE; }

// The fence for a role that is already known (no database read): the same answer fenceProfile gives once it has read the role.
export function fenceRole(role, request) {
  var known = String(role || '');
  if (isAccountantRole(known) && !accountantMayUse(request)) { return { ok: false, status: 403, error: ACCOUNTANT_REFUSED, role: known }; }
  return { ok: true, role: known };
}

// db: a service-role client. → { ok: true, role } | { ok: false, status, error }
// A role that cannot be read refuses (fail closed): nothing is shown when we cannot tell who this is.
export async function fenceProfile(db, profileId, request) {
  var role = '';
  try {
    var r = await db.from('users').select('role').eq('id', profileId).maybeSingle();
    if (!r || r.error) { return { ok: false, status: 503, error: 'Your Hub role could not be checked right now — nothing was shown or changed. Try again.' }; }
    role = (r.data && r.data.role) || '';
  } catch (e) { return { ok: false, status: 503, error: 'Your Hub role could not be checked right now — nothing was shown or changed. Try again.' }; }
  return fenceRole(role, request);
}

// For checks that only know the Supabase sign-in (auth user id): maps it to the Hub person with the same RPC the money routes use.
// No Hub person → nothing to fence (today's behaviour for that check is kept); a failed lookup refuses.
export async function fenceAuthUser(db, authUserId, request) {
  var mapped;
  try { mapped = await db.rpc('bank_visibility_profile_for_identity', { p_auth_user_id: authUserId }); }
  catch (e) { return { ok: false, status: 503, error: 'Your Hub role could not be checked right now — nothing was shown or changed. Try again.' }; }
  if (!mapped || mapped.error) { return { ok: false, status: 503, error: 'Your Hub role could not be checked right now — nothing was shown or changed. Try again.' }; }
  var rows = Array.isArray(mapped.data) ? mapped.data : [];
  var last = { ok: true, role: '' };
  for (var i = 0; i < rows.length && i < 5; i++) { // more than one match: refused if ANY of them is an accountant
    if (!rows[i] || !rows[i].profile_id) { continue; }
    last = await fenceProfile(db, rows[i].profile_id, request);
    if (!last.ok) { return last; }
  }
  return last;
}

// The same, building the service-role client itself (for the checks that only hold the anon client). No server key → refused.
export async function fenceSignIn(createClient, env, authUserId, request) {
  if (!env || !env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) { return { ok: false, status: 503, error: 'Your Hub role could not be checked right now — nothing was shown or changed. Try again.' }; }
  var db;
  try { db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }); }
  catch (e) { return { ok: false, status: 503, error: 'Your Hub role could not be checked right now — nothing was shown or changed. Try again.' }; }
  return fenceAuthUser(db, authUserId, request);
}
