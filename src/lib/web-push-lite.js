// v55.83-AHZ — phone alerts. The smallest possible Web Push sender, on Node's own crypto (no new package):
//   1. the alert text is locked so that only that one phone can read it (RFC 8291 / RFC 8188, "aes128gcm");
//   2. the Hub proves to Apple / Google that the alert comes from the Hub (RFC 8292, "VAPID").
// Server side only (API routes). SWC-safe: var + string concatenation only.
import crypto from 'crypto';

export function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64u(s) {
  return Buffer.from(String(s || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

var NUL = Buffer.from([0]);
function info(text) { return Buffer.concat([Buffer.from(text, 'ascii'), NUL]); }
function hkdf(ikm, salt, inf, len) { return Buffer.from(crypto.hkdfSync('sha256', ikm, salt, inf, len)); }

// the public half that belongs to a private key (used to check the two Vercel settings are a pair; never returns the private key)
export function publicKeyFromPrivate(privateB64u) {
  var ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(fromB64u(privateB64u));
  return b64u(ecdh.getPublicKey());
}

// "Authorization: vapid t=<signed note>, k=<public key>" for one push service address
export function vapidHeader(endpoint, subject, publicB64u, privateB64u, nowMs) {
  var aud = new URL(endpoint).origin;
  var head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  var exp = Math.floor((nowMs || Date.now()) / 1000) + 12 * 60 * 60;
  var claims = b64u(Buffer.from(JSON.stringify({ aud: aud, exp: exp, sub: subject })));
  var pub = fromB64u(publicB64u);
  var key = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: b64u(fromB64u(privateB64u)), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  });
  var sig = crypto.sign('sha256', Buffer.from(head + '.' + claims), { key: key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + head + '.' + claims + '.' + b64u(sig) + ', k=' + b64u(pub);
}

// the locked body for one phone. fixed = { asPrivate, salt } is for the tests only (the published example needs fixed values).
export function encryptPayload(plain, p256dhB64u, authB64u, fixed) {
  var uaPublic = fromB64u(p256dhB64u);
  var authSecret = fromB64u(authB64u);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) { throw new Error('This phone\'s key is not valid.'); }
  if (authSecret.length !== 16) { throw new Error('This phone\'s secret is not valid.'); }
  var data = Buffer.from(plain);
  if (data.length > 3000) { throw new Error('The alert text is too long.'); }
  var ecdh = crypto.createECDH('prime256v1');
  if (fixed && fixed.asPrivate) { ecdh.setPrivateKey(fixed.asPrivate); } else { ecdh.generateKeys(); }
  var asPublic = ecdh.getPublicKey();
  var shared = ecdh.computeSecret(uaPublic);
  var salt = (fixed && fixed.salt) || crypto.randomBytes(16);
  var ikm = hkdf(shared, authSecret, Buffer.concat([info('WebPush: info'), uaPublic, asPublic]), 32);
  var cek = hkdf(ikm, salt, info('Content-Encoding: aes128gcm'), 16);
  var nonce = hkdf(ikm, salt, info('Content-Encoding: nonce'), 12);
  var cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  var locked = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  var rs = Buffer.alloc(4); rs.writeUInt32BE(4096, 0);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, locked]);
}

// send one alert to one phone. → { ok, status, gone } ; gone = the phone removed the Hub app or switched alerts off for good
export async function sendWebPush(sub, payloadText, cfg) {
  var c = cfg || {};
  var body; var auth;
  try {
    body = encryptPayload(Buffer.from(String(payloadText || ''), 'utf8'), sub.p256dh, sub.auth);
    auth = vapidHeader(sub.endpoint, c.subject, c.publicKey, c.privateKey);
  } catch (eK) { return { ok: false, status: 0, gone: false, error: 'key' }; }
  var doFetch = c.fetchImpl || fetch;
  var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { try { ctl.abort(); } catch (eA) { /* already done */ } }, c.timeoutMs || 8000) : null;
  try {
    var res = await doFetch(sub.endpoint, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(c.ttl || 86400), Urgency: c.urgent === false ? 'normal' : 'high' },
      body: body,
      signal: ctl ? ctl.signal : undefined,
    });
    var st = res ? res.status : 0;
    return { ok: st >= 200 && st < 300, status: st, gone: st === 404 || st === 410 };
  } catch (eF) {
    return { ok: false, status: 0, gone: false, error: 'network' };
  } finally {
    if (timer) { clearTimeout(timer); }
  }
}
