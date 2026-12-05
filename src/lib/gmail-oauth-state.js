// Gmail connect (5 Dec 2026, Max: "Yes, close them now"). The Google consent popup cannot carry the Hub sign-in, so the signed-in
// screen first asks /api/gmail/connect-start for a SIGNED, short-lived "state": who is connecting + when, sealed with a server secret.
// /api/gmail/connect and /api/gmail/callback accept only a state this server signed in the last 15 minutes, and the mailbox is saved
// for THAT person — never for a user id typed into the address. Pure + server-only (node:crypto). SWC-safe: var + concat.
import { createHmac, timingSafeEqual } from 'node:crypto';

export var STATE_TTL_MS = 15 * 60 * 1000;
var ID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function b64url(s) { return Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64url(s) { return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
function mac(secret, payload) { return createHmac('sha256', 'gmail-connect:' + secret).update(payload).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

export function stateSecret(env) { var s = String((env || process.env).GOOGLE_CLIENT_SECRET || ''); return s.length >= 8 ? s : ''; }

// id: the signed-in person's sign-in id. → 'payload.signature' | '' (no secret)
export function signState(id, secret, nowMs) {
  if (!secret || !ID_RE.test(String(id || ''))) { return ''; }
  var payload = b64url(String(id).toLowerCase() + '.' + String(nowMs || Date.now()));
  return payload + '.' + mac(secret, payload);
}

// → the id when the state is ours, untouched and fresh; else null
export function readState(state, secret, nowMs) {
  if (!secret || typeof state !== 'string' || state.length > 400) { return null; }
  var parts = state.split('.');
  if (parts.length !== 2) { return null; }
  var want = Buffer.from(mac(secret, parts[0])); var got = Buffer.from(parts[1]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) { return null; }
  var inner = unb64url(parts[0]).split('.');
  if (inner.length !== 2 || !ID_RE.test(inner[0])) { return null; }
  var t = Number(inner[1]); var now = nowMs || Date.now();
  if (!isFinite(t) || t > now + 60000 || now - t > STATE_TTL_MS) { return null; }
  return inner[0];
}
