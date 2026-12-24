// /api/phone-receipt — v55.83-AJA. A phone reports that a Hub alert arrived, or was tapped, so that the person who sent it can see it
// (Max 20 Dec 2026: "The sender cannot see whether a message reached the phone or was open. That's important.").
//   POST { t: the one-time token that was inside that one alert, k: 'reached' | 'tapped' }  ->  204, always, with nothing in it
// NO SIGN-IN, on purpose: the alerts program on a phone has none. The token is the proof, and all it can do is add one line to the alert
// history (lib/alert-receipts-server.js). A token this Hub did not make is dropped before the database is touched; a true one counts once,
// for two weeks. The answer never says whether it counted, and nothing about anybody can be read here.
// SWC-safe: var + string concatenation only.
import { recordReceipt, receiptTokenOk, serviceDb, tokenHash } from '../../../lib/alert-receipts-server';

export var dynamic = 'force-dynamic';
export var runtime = 'nodejs';
export var maxDuration = 10;
var BODY_MAX = 200; // a real report is about 70 characters
// The same report again and again reaches the database three times at most (a first one may have met a busy database); after that it costs nothing.
var TRIES = {}; var KNOWN = 0;
function worthTrying(token, kind) {
  if (KNOWN >= 1000) { TRIES = {}; KNOWN = 0; }
  var key = tokenHash(token) + ':' + (kind === 'tapped' ? 't' : 'r');
  if (!TRIES[key]) { TRIES[key] = 0; KNOWN++; }
  TRIES[key]++;
  return TRIES[key] <= 3;
}

// Reads no more than BODY_MAX bytes, whatever the sender says about the length: the reading stops there and nothing is used.
async function smallBody(req) {
  if (!req.body || typeof req.body.getReader !== 'function') { var t = await req.text(); return Buffer.byteLength(t) <= BODY_MAX ? t : ''; }
  var reader = req.body.getReader(); var parts = []; var size = 0;
  for (;;) {
    var r = await reader.read();
    if (r.done) { return Buffer.concat(parts).toString('utf8'); }
    size += r.value.length;
    if (size > BODY_MAX) { try { await reader.cancel(); } catch (e) { /* closed already */ } return ''; }
    parts.push(Buffer.from(r.value));
  }
}

export async function POST(req) {
  try {
    var said = Number(req.headers.get('content-length'));
    if (!(said > BODY_MAX)) {
      var text = await smallBody(req);
      if (text) {
        var b = JSON.parse(text);
        if (b && (b.k === 'reached' || b.k === 'tapped') && receiptTokenOk(b.t, process.env) && worthTrying(b.t, b.k)) {
          var db = serviceDb(process.env);
          if (db) { await recordReceipt(db, b.t, b.k, process.env); }
        }
      }
    }
  } catch (e) { /* a tick is an extra */ }
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
