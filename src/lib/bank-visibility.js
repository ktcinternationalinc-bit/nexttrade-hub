// Independent server-only dashboard and bank balance authorities. Operational transactions, invoice payments,
// bills and categorization retain their own permissions. Neither a legacy role
// nor a writable module_permissions row can grant account balances.
import { effectiveSwitch } from './permission-aliases.js'; // v55.83-XK — the researcher check (no import of server-permissions: no cycle)
import { fenceProfile, fenceRole } from './accountant-fence.js'; // Tax pack accountant: one route only (Max 5 Dec)
export class BankVisibilityError extends Error {
  constructor(message, status) { super(message); this.name = 'BankVisibilityError'; this.status = status; }
}
function reject(message, status) { throw new BankVisibilityError(message, status); }
var UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
var OPTIONS = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', Pragma: 'no-cache', Vary: 'Authorization, Origin', 'X-Content-Type-Options': 'nosniff' };

export var BANK_CONNECTION_METADATA_COLUMNS = 'id,institution_id,institution_name,status,last_synced,created_at,wave_business_id,last_sync_status,last_sync_error,initial_backfill_start_date,last_successful_posted_date,last_successful_plaid_sync_at';
export var PLAID_ACCOUNT_METADATA_COLUMNS = 'id,connection_id,business_id,plaid_account_id,name,official_name,mask,type,subtype,iso_currency,is_read_only,updated_at,wave_business_id';

export function bankSuperAdminIds(env) {
  var value = String(env.HUB_SUPER_ADMIN_AUTH_USER_IDS || '').trim();
  var ids = value ? value.split(',').map(function (id) { return id.trim().toLowerCase(); }) : [];
  if (!ids.length || ids.length > 50 || ids.some(function (id) { return !UUID.test(id); }))
    reject('Bank balance access needs HUB_SUPER_ADMIN_AUTH_USER_IDS configured with verified Supabase Auth user IDs.', 503);
  return Array.from(new Set(ids));
}

export function requireBankSameOrigin(request, writes) {
  var origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || (writes && !origin) || request.headers.get('sec-fetch-site') === 'cross-site')
    reject('Cross-site bank requests are not allowed.', 403);
  if (writes && !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''))
    reject('Send bank changes as JSON.', 415);
}

// perm-identity (GM job, 4 Dec) — the identity found for a request is remembered for THAT request only, so the permission
// check (server-permissions.js assertPermission) can use the verified person without checking the token a second time.
var IDENTITY_BY_REQUEST = typeof WeakMap === 'function' ? new WeakMap() : null;
function rememberIdentity(request, identity) {
  try { if (IDENTITY_BY_REQUEST && request && typeof request === 'object') IDENTITY_BY_REQUEST.set(request, { authUserId: identity.authUserId, profileId: identity.profileId }); } catch (_) { /* not a request object */ }
}
// → { authUserId, profileId } when this exact request was already verified, else null
export function rememberedRequestIdentity(request) {
  try { return (IDENTITY_BY_REQUEST && request && typeof request === 'object' && IDENTITY_BY_REQUEST.get(request)) || null; } catch (_) { return null; }
}

// This identity-only helper intentionally does not require a balance grant or
// configured super-admin list. Operational bank work can continue without it.
export async function authorizeBankIdentity(request, createClient, env) {
  requireBankSameOrigin(request, !['GET', 'HEAD'].includes(request.method));
  var match = /^Bearer ([^\s]{1,8192})$/.exec(request.headers.get('authorization') || '');
  if (!match) reject('Sign in to use bank data.', 401);
  var identity = await identityFromBearerToken(match[1], createClient, env, request);
  rememberIdentity(request, identity);
  return identity;
}

// Database load cut (Max, 7 Dec 2026 — the Hub database ran out of its disk allowance and stopped for 20 minutes). Every Hub action
// asked Supabase three things to learn who is calling (is the token good, which Hub person is it, what is their role): about
// 10,000 of each in one afternoon. A token that was JUST verified is now remembered by this server for a short time, so a screen
// that makes ten calls in a row is checked once, not ten times.
//   · only a fully verified answer is remembered, never a refusal;
//   · never past the token's own expiry, and never longer than IDENTITY_CACHE_MAX_SECONDS;
//   · the accountant fence is still applied to EVERY call (the role is remembered, the route is not);
//   · what a person may do (module_permissions switches, bank balance grants) is still read fresh on every call.
// Cost: a person who is signed out, banned, deactivated or made an accountant keeps their previous answer for up to that many seconds.
// On for the live Hub (Vercel sets VERCEL=1), 30 seconds. HUB_IDENTITY_CACHE_SECONDS sets another length; 0 switches it off.
var IDENTITY_CACHE = typeof Map === 'function' ? new Map() : null;
var IDENTITY_CACHE_MAX_ENTRIES = 500;
export var IDENTITY_CACHE_MAX_SECONDS = 120;
export var IDENTITY_CACHE_DEFAULT_SECONDS = 30;
export function identityCacheSeconds(env) {
  var raw = env ? env.HUB_IDENTITY_CACHE_SECONDS : undefined;
  if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
    var n = Number(raw);
    if (!(n > 0)) { return 0; }
    return Math.min(Math.floor(n), IDENTITY_CACHE_MAX_SECONDS);
  }
  return env && String(env.VERCEL || '') === '1' ? IDENTITY_CACHE_DEFAULT_SECONDS : 0;
}
export function clearIdentityCacheForTests() { try { if (IDENTITY_CACHE) { IDENTITY_CACHE.clear(); } } catch (_) { /* nothing kept */ } }
// → the moment the token itself expires (ms), 0 when it cannot be read (then nothing is remembered)
function tokenExpiryMs(token) {
  try {
    var parts = String(token).split('.');
    if (parts.length !== 3) { return 0; }
    var b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) { b64 += '='; }
    var json = typeof atob === 'function' ? atob(b64) : (typeof Buffer !== 'undefined' ? Buffer.from(b64, 'base64').toString('binary') : '');
    var exp = Number(JSON.parse(json).exp);
    return exp > 0 ? exp * 1000 : 0;
  } catch (_) { return 0; }
}
function rememberedIdentity(token, seconds) {
  if (!IDENTITY_CACHE || !(seconds > 0)) { return null; }
  var hit = IDENTITY_CACHE.get(token);
  if (!hit) { return null; }
  // the length in force now also applies to an answer kept earlier (a shorter setting takes effect at once)
  if (hit.until > Date.now() && hit.at + seconds * 1000 > Date.now()) { return hit; }
  IDENTITY_CACHE.delete(token);
  return null;
}
function keepIdentity(token, seconds, authUserId, profileId, role) {
  if (!IDENTITY_CACHE || !(seconds > 0)) { return; }
  var now = Date.now(); var exp = tokenExpiryMs(token);
  if (!(exp > now)) { return; } // expiry unknown or passed → not remembered
  if (IDENTITY_CACHE.size >= IDENTITY_CACHE_MAX_ENTRIES) {
    var oldest = IDENTITY_CACHE.keys().next();
    if (oldest && !oldest.done) { IDENTITY_CACHE.delete(oldest.value); }
  }
  IDENTITY_CACHE.set(token, { at: now, until: Math.min(now + seconds * 1000, exp), authUserId: authUserId, profileId: profileId, role: role });
}

// perm-identity — the token check on its own (no same-origin rule): Supabase verifies the sign-in token, then the service-role RPC maps
// it to exactly one active Hub profile. Same checks and messages as before; throws BankVisibilityError.
// request: the call being made — an 'accountant' Hub person is refused on every route but the Tax pack (accountant-fence.js).
export async function identityFromBearerToken(token, createClient, env, request) {
  var match = /^([^\s]{1,8192})$/.exec(typeof token === 'string' ? token : '');
  if (!match) reject('Sign in to use bank data.', 401);
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !env.SUPABASE_SERVICE_ROLE_KEY)
    reject('The hub server database connection needs configuration.', 503);
  // database load cut — a token this server verified moments ago: no new questions to Supabase, the accountant fence still applies
  var keepSeconds = identityCacheSeconds(env);
  var kept = rememberedIdentity(match[1], keepSeconds);
  if (kept) {
    var keptFence = fenceRole(kept.role, request);
    if (!keptFence.ok) reject(keptFence.error, keptFence.status);
    return { db: createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, OPTIONS), authUserId: kept.authUserId, profileId: kept.profileId, role: kept.role };
  }
  var authClient = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, OPTIONS);
  // Max, 7 Dec 2026 ("not sure why it is failing asking for sign in again"): the Supabase sign-in service itself timed out (504 at
  // 17:15 UTC) and that was shown as "sign in again". A slow / unreachable sign-in service is now tried once more, and if it is
  // still not answering the caller gets 503 "nothing was saved, press again" — a token Supabase REJECTS stays 401 "sign in again".
  var result = null, slow = false;
  for (var attempt = 0; attempt < 2; attempt++) {
    slow = false;
    try { result = await authClient.auth.getUser(match[1]); }
    catch (_) { result = null; slow = true; }
    var er = result && result.error;
    if (er && (Number(er.status) >= 500 || Number(er.status) === 0 || er.name === 'AuthRetryableFetchError')) { slow = true; }
    if (!slow) { break; }
    if (attempt === 0) { await new Promise(function (done) { setTimeout(done, 400); }); }
  }
  if (slow) reject('The sign-in check (Supabase) is not answering right now, so nothing was saved. Wait a moment and press again — you do not need to sign in again.', 503);
  var user = result && result.data && result.data.user;
  if (!result || result.error || !user || !UUID.test(user.id || '') || user.is_anonymous === true)
    reject('Your sign-in could not be verified. Sign in again.', 401);
  if (user.deleted_at || (user.banned_until && Date.parse(user.banned_until) > Date.now()))
    reject('This account is inactive.', 403);
  var db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, OPTIONS);
  // The RPC maps the actual Auth UUID to exactly one active Hub profile. It
  // reads confirmed email from auth.users itself, never a browser identity.
  var mapped = await db.rpc('bank_visibility_profile_for_identity', { p_auth_user_id: user.id });
  if (mapped.error) reject('Bank access needs the bank-balance-visibility database migration.', 503);
  if (!Array.isArray(mapped.data) || mapped.data.length !== 1 || !UUID.test(mapped.data[0].profile_id || ''))
    reject('Your verified sign-in does not resolve to one active hub profile.', 403);
  var fence = await fenceProfile(db, mapped.data[0].profile_id, request);
  if (!fence.ok) reject(fence.error, fence.status);
  keepIdentity(match[1], keepSeconds, user.id.toLowerCase(), mapped.data[0].profile_id, fence.role);
  return { db: db, authUserId: user.id.toLowerCase(), profileId: mapped.data[0].profile_id, role: fence.role };
}

// Call only after independently verifying the supplied Auth UUID. This helper
// does not accept public.users IDs or role/module permission values.
export async function readBankVisibilityForIdentity(db, authUserId, env) {
  if (!UUID.test(authUserId || '')) reject('A verified sign-in is required.', 401);
  var isSuper = bankSuperAdminIds(env).includes(authUserId.toLowerCase());
  if (isSuper) return { canViewFullDashboard: true, canViewBankBalances: true, isVerifiedSuperAdmin: true };
  var result = await db.from('financial_visibility_permissions').select('can_view_dashboard,can_view_bank_balances').eq('auth_user_id', authUserId).maybeSingle();
  if (result.error) reject('Financial visibility permissions need the bank-balance-visibility database migration.', 503);
  return { canViewFullDashboard: result.data?.can_view_dashboard === true, canViewBankBalances: result.data?.can_view_bank_balances === true, isVerifiedSuperAdmin: false };
}

export async function authorizeBankVisibility(request, createClient, env) {
  var access = await authorizeBankIdentity(request, createClient, env);
  var capabilities = await readBankVisibilityForIdentity(access.db, access.authUserId, env);
  // v55.83-TS (Max, Nov 17: "im a super admin why wouldn't i see it" — Month-end refused him) — the fixed id list in
  // HUB_SUPER_ADMIN_AUTH_USER_IDS did not hold his current sign-in. The profile here comes from the VERIFIED session
  // (never a browser-sent id), so its super_admin role counts the same as everywhere else in the Hub.
  if (!capabilities.isVerifiedSuperAdmin && access.profileId) {
    try {
      var pr = await access.db.from('users').select('role').eq('id', access.profileId).maybeSingle();
      if (pr && !pr.error && pr.data && pr.data.role === 'super_admin') { capabilities = { canViewFullDashboard: true, canViewBankBalances: true, isVerifiedSuperAdmin: true }; }
    } catch (_) { /* keep the narrower answer */ }
  }
  return Object.assign({}, access, capabilities);
}

export function bankVisibilityJson(body, status) { return Response.json(body, { status: status || 200, headers: HEADERS }); }
export function bankVisibilityErrorResponse(error) {
  return bankVisibilityJson({ ok: false, error: error instanceof BankVisibilityError ? error.message : 'The bank request could not be completed. Refresh before retrying.' },
    error instanceof BankVisibilityError ? error.status : 500);
}

export async function readBankJson(request) {
  if (Number(request.headers.get('content-length') || 0) > 32768) reject('This bank request is too large.', 413);
  var text = await request.text();
  if (new TextEncoder().encode(text).byteLength > 32768) reject('This bank request is too large.', 413);
  try {
    var value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch (_) { reject('Provide a valid JSON object.', 400); }
}

// Never return provider accounts verbatim, including to privileged callers:
// the operation needs account labels, not balances. The same payload is safe
// when scheduled ingestion records it in wave_sync_log.
export function projectPlaidAccountMetadata(accounts) {
  return (Array.isArray(accounts) ? accounts : []).map(function (account) {
    var a = account || {};
    var value = {};
    ['account_id', 'name', 'official_name', 'mask', 'type', 'subtype'].forEach(function (key) {
      value[key] = typeof a[key] === 'string' ? a[key] : null;
    });
    value.iso_currency = typeof a.balances?.iso_currency_code === 'string' ? a.balances.iso_currency_code : null;
    return value;
  });
}

function capabilitiesOf(access) {
  return { canViewFullDashboard: access.canViewFullDashboard, canViewBankBalances: access.canViewBankBalances, isVerifiedSuperAdmin: access.isVerifiedSuperAdmin };
}
// v55.83-TS (Codex QA 17 Nov) — ONE rule for who is super admin everywhere in this file: the server Auth-ID allowlist, OR a
// verified profile whose Hub role is super_admin (the same rule authorizeBankVisibility uses), so the grants list never disagrees.
async function roleSuperProfileIds(db) {
  var out = {};
  try { var r = await db.from('users').select('id').eq('role', 'super_admin'); if (!r.error) { (r.data || []).forEach(function (u) { out[u.id] = true; }); } } catch (_) { /* allowlist only */ }
  return out;
}
async function listMappedProfiles(db) {
  var result = await db.rpc('bank_visibility_list_profiles');
  if (result.error || !Array.isArray(result.data)) reject('Verified bank permission targets could not be loaded. Check the database migration.', 503);
  if (result.data.length > 2000) reject('The permission target list is too large to display safely.', 503);
  return result.data;
}

// Dependency injection keeps the permission boundary testable without any
// live database or provider calls.
export function createBankVisibilityHandlers(createClient, env) {
  async function GET(request) {
    try {
      var access = await authorizeBankVisibility(request, createClient, env);
      var url = new URL(request.url);
      for (var key of url.searchParams.keys()) {
        if (key !== 'scope' || url.searchParams.getAll(key).length !== 1) reject('Invalid bank access query.', 400);
      }
      var scope = url.searchParams.get('scope');
      if (scope === null) return bankVisibilityJson({ ok: true, capabilities: capabilitiesOf(access) });
      if (scope !== 'grants') reject('Invalid bank access scope.', 400);
      if (!access.isVerifiedSuperAdmin) reject('Only a verified super admin can manage financial data access.', 403);
      var profiles = await listMappedProfiles(access.db);
      var result = await access.db.from('financial_visibility_permissions').select('auth_user_id,can_view_dashboard,can_view_bank_balances');
      if (result.error) reject('Financial visibility permissions could not be loaded.', 503);
      var granted = new Map((result.data || []).map(function (p) { return [p.auth_user_id.toLowerCase(), p]; }));
      var supers = bankSuperAdminIds(env); var roleSupers = await roleSuperProfileIds(access.db);
      var rows = profiles.map(function (profile) {
        var id = profile.auth_user_id.toLowerCase(), isSuper = supers.includes(id) || roleSupers[profile.profile_id] === true;
        var grant = granted.get(id);
        return { profileId: profile.profile_id, authUserId: id, name: profile.name || '', email: profile.email || '',
          canViewFullDashboard: isSuper || grant?.can_view_dashboard === true,
          canViewBankBalances: isSuper || grant?.can_view_bank_balances === true, isVerifiedSuperAdmin: isSuper };
      });
      return bankVisibilityJson({ ok: true, capabilities: capabilitiesOf(access), grants: rows });
    } catch (error) { return bankVisibilityErrorResponse(error); }
  }
  async function PUT(request) {
    try {
      var access = await authorizeBankVisibility(request, createClient, env);
      if (!access.isVerifiedSuperAdmin) reject('Only a verified super admin can manage financial data access.', 403);
      if (new URL(request.url).search) reject('Invalid bank access query.', 400);
      var body = await readBankJson(request);
      var hasDashboard = Object.hasOwn(body, 'canViewFullDashboard'), hasBank = Object.hasOwn(body, 'canViewBankBalances');
      if (!UUID.test(body.profileId || '') || (!hasDashboard && !hasBank) ||
          (hasDashboard && typeof body.canViewFullDashboard !== 'boolean') || (hasBank && typeof body.canViewBankBalances !== 'boolean') ||
          Object.keys(body).some(function (key) { return !['profileId', 'canViewFullDashboard', 'canViewBankBalances'].includes(key); }))
        reject('Choose a verified team profile and at least one explicit financial access setting.', 400);
      var profiles = await listMappedProfiles(access.db);
      var targets = profiles.filter(function (p) { return p.profile_id === body.profileId; });
      if (targets.length !== 1) reject('This profile does not resolve to one active, verified Auth identity.', 409);
      var target = targets[0];
      if (bankSuperAdminIds(env).includes(target.auth_user_id.toLowerCase()) || (await roleSuperProfileIds(access.db))[target.profile_id] === true)
        reject('A super admin always sees everything — their access is not changed here.', 409);
      // v55.83-XK (Codex 23 Nov) — a revenue researcher ("P&L: See sales & revenue" OFF) can never be given bank balances or the full
      // dashboard here either (both rebuild money received). Removing access is always allowed. Fails closed on a failed read.
      if ((hasDashboard && body.canViewFullDashboard === true) || (hasBank && body.canViewBankBalances === true)) {
        var mpX = await access.db.from('module_permissions').select('module_name, has_access').eq('user_id', target.profile_id);
        if (mpX.error) reject('The person’s switches could not be read — nothing was changed.', 503);
        var onX = {}, offX = {};
        (mpX.data || []).forEach(function (r) { if (r.has_access === true) onX[r.module_name] = true; else if (r.has_access === false) offX[r.module_name] = true; });
        if (effectiveSwitch(onX, offX, 'pnl.view_revenue') === false)
          reject('Not changed — this person has "P&L: See sales & revenue" switched OFF (a revenue researcher); bank balances and the full dashboard show customer money. Switch revenue ON first.', 409);
      }
      // One database transaction changes the grant and appends its audit event.
      // Re-resolve the profile within that transaction to reject changed targets.
      var saved = await access.db.rpc('bank_visibility_set_grant', {
        p_profile_id: body.profileId, p_auth_user_id: target.auth_user_id,
        p_actor_auth_user_id: access.authUserId,
        p_can_view_dashboard: hasDashboard ? body.canViewFullDashboard : null,
        p_can_view_bank_balances: hasBank ? body.canViewBankBalances : null,
      });
      if (saved.error || typeof saved.data?.can_view_dashboard !== 'boolean' || typeof saved.data?.can_view_bank_balances !== 'boolean')
        reject('The financial permission change was not saved. Refresh the target list and retry.', 409);
      return bankVisibilityJson({ ok: true, capabilities: capabilitiesOf(access),
        grant: { profileId: body.profileId, authUserId: target.auth_user_id,
          canViewFullDashboard: saved.data.can_view_dashboard, canViewBankBalances: saved.data.can_view_bank_balances, isVerifiedSuperAdmin: false } });
    } catch (error) { return bankVisibilityErrorResponse(error); }
  }
  return { GET: GET, PUT: PUT };
}
