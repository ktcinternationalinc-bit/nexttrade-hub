// Route guards (Max 5 Dec: "Yes, close them now" — the API routes that answered with no sign-in). Server-only. SWC-safe: var + concat.
//   requireSignedIn(req)        → the VERIFIED Hub person behind the Bearer sign-in token (the same check every money route uses:
//                                 bank-visibility identityFromBearerToken, so the Tax pack accountant fence applies here too).
//                                 A user id sent in the body / query is never trusted — compare it with sameCaller().
//   requirePermission(req, p)   → the same, plus one Hub permission switch (assertPermission; the super admin always passes).
//   isCronCall(req)             → the scheduled-job secret: Authorization: Bearer CRON_SECRET (what Vercel's timer sends), compared in
//                                 constant time, the same rule as the ledgerly / backup timers (secret 16–8192 characters, one line).
//   guardFail(r)                → the refusal as a JSON answer.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { identityFromBearerToken } from './bank-visibility';
import { assertPermission } from './server-permissions';

var NO_SIGN_IN = 'Sign in to the Hub first — this needs your sign-in, and none came with the request. Nothing was shown or changed.';

export function bearerOf(req) {
  var h = '';
  try { h = (req && req.headers && req.headers.get && req.headers.get('authorization')) || ''; } catch (e) { h = ''; }
  var m = /^Bearer ([^\s]{1,8192})$/.exec(h);
  return m ? m[1] : '';
}

export function isCronCall(req, env) {
  var e = env || process.env;
  var secret = String(e.CRON_SECRET || '');
  if (secret.length < 16 || secret.length > 8192 || /[\r\n]/.test(secret)) { return false; }
  var h = '';
  try { h = (req && req.headers && req.headers.get && req.headers.get('authorization')) || ''; } catch (e2) { h = ''; }
  if (!h || h.length > 8200) { return false; }
  var a = createHash('sha256').update(h).digest();
  var b = createHash('sha256').update('Bearer ' + secret).digest();
  return timingSafeEqual(a, b);
}

// → { userId (Hub profile id), authUserId, role, db (service client) } | { error, status }
export async function requireSignedIn(req) {
  var token = bearerOf(req);
  if (!token || token === String(process.env.CRON_SECRET || '\n')) { return { error: NO_SIGN_IN, status: 401 }; }
  try {
    var who = await identityFromBearerToken(token, createClient, process.env, req);
    return { userId: who.profileId, authUserId: who.authUserId, role: who.role || '', db: who.db };
  } catch (e) {
    var st = (e && e.status) || 401;
    var msg = (e && e.message) || '';
    return { error: st === 401 ? 'Sign in again — your sign-in could not be verified.' : (msg || 'Your sign-in could not be checked right now.'), status: st };
  }
}

// → the person (as requireSignedIn) with ctx | { error, status }
export async function requirePermission(req, perm) {
  var who = await requireSignedIn(req);
  if (who.error) { return who; }
  var p = await assertPermission(who.db, who.userId, perm, req);
  if (!p.ok) { return { error: p.error || ('You do not have permission for this ("' + perm + '").'), status: p.status || 403 }; }
  return Object.assign({}, who, { ctx: p.ctx || null, superAdmin: p.via === 'super_admin' || who.role === 'super_admin' });
}

// a user id the screen sent (body / query) belongs to the signed-in person? (either their Hub id or their sign-in id; empty = yes)
export function sameCaller(who, claimedId) {
  if (!claimedId) { return true; }
  var c = String(claimedId).toLowerCase();
  return c === String(who.userId || '').toLowerCase() || c === String(who.authUserId || '').toLowerCase();
}
export function isAdminRole(role) { return role === 'super_admin' || role === 'admin'; }

export function guardFail(r, extra) {
  return Response.json(Object.assign({ ok: false, error: r.error }, extra || {}), { status: r.status || 401, headers: { 'Cache-Control': 'private, no-store' } });
}
