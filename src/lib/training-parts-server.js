// One Training Library item can span many private objects. v1 fixes their width and
// order so any byte range can be read without loading a manifest or the entire file.
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { TRAINING_BUCKET, TRAINING_PART_BYTES as PART_BYTES, opensInline } from './training-library';
import { OPEN_LINK_SECONDS, readFileBytes, safeFileName, signedUploadTarget } from './private-files-server';

var SIGN_BATCH = 8;
// Training videos (Max, 30 Dec 2026: videos must play to the end, paused or not). A player keeps asking for the next piece while
// it plays, so a link that dies after 10 minutes stopped every longer video. A link made for ONE person now lasts PLAY_LINK_SECONDS,
// and EVERY piece re-checks on the server that this person may still see the library and the item is not archived. One answer
// carries at most RANGE_PIECE_PARTS parts (12 MB), so no single answer runs into the server's time limit.
export var PLAY_LINK_SECONDS = 4 * 60 * 60;
export var RANGE_PIECE_PARTS = 2;
var PREFIX = 'parts-v1/';
var PARTS_PATH = /^parts-v1\/([a-f0-9-]{36})\/[a-f0-9-]{36}\/([1-9][0-9]*)$/i;

export function isTrainingParts(path) { return String(path || '').startsWith(PREFIX); }
function partsSize(path, profileId) {
  var match = PARTS_PATH.exec(path);
  if (!match || (profileId && match[1] !== profileId)) { return 0; }
  var size = Number(match[2]);
  return Number.isSafeInteger(size) ? size : 0;
}
function partName(i) { return String(i).padStart(12, '0'); }
function partSize(size, i) { return Math.min(size - i * PART_BYTES, PART_BYTES); }

// The browser gets only a small batch of short-lived, write-once targets at a time.
// A different prefix keeps parts out of the legacy single-object registration path.
export async function signTrainingParts(db, profileId, body) {
  var size = body.size_bytes;
  var offset = body.offset;
  if (!Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(offset) || offset < 0 || offset >= Math.ceil(size / PART_BYTES)) {
    return { error: 'Invalid upload position.', status: 400 };
  }
  var path = body.path || (offset === 0 && PREFIX + profileId + '/' + randomUUID() + '/' + size);
  if (typeof path !== 'string' || partsSize(path, profileId) !== size) { return { error: 'That upload does not belong to you.', status: 403 }; }
  var batch = [];
  for (var i = offset; i < Math.min(offset + SIGN_BATCH, Math.ceil(size / PART_BYTES)); i++) {
    batch.push(signedUploadTarget(db, TRAINING_BUCKET, path + '/' + partName(i)));
  }
  var targets = await Promise.all(batch);
  var failed = targets.find(function (t) { return !t.ok; });
  if (failed) { return { error: failed.error, status: 503 }; }
  return { ok: true, path: path, part_bytes: PART_BYTES, targets: targets };
}

// Publish only after verifying every immutable object in order, including the last partial one.
export async function trainingPartsInfo(db, profileId, path) {
  var size = partsSize(path, profileId);
  if (!size) { return { error: 'That upload does not belong to you.', status: 403 }; }
  var count = Math.ceil(size / PART_BYTES);
  for (var offset = 0; offset < count;) {
    var result = await db.storage.from(TRAINING_BUCKET).list(path, {
      limit: Math.min(500, count - offset), offset: offset, sortBy: { column: 'name', order: 'asc' }
    });
    if (result.error) { return { error: 'The file store could not verify the upload. Try again.', status: 503 }; }
    var rows = result.data || [];
    if (!rows.length || rows.some(function (row, j) {
      var meta = row.metadata || {};
      return row.name !== partName(offset + j) || Number(meta.size || meta.contentLength) !== partSize(size, offset + j);
    })) { return { error: 'Some of the file did not arrive. Retry the upload.', status: 409 }; }
    offset += rows.length;
  }
  return { ok: true, size: size };
}

async function readPart(db, path, size, index) {
  var got = await readFileBytes(db, TRAINING_BUCKET, path + '/' + partName(index), PART_BYTES);
  if (!got.ok || got.buffer.length !== partSize(size, index)) { throw new Error('The training file could not be read.'); }
  return got.buffer;
}

// AI reading limits are independent of upload limits.
export async function readTrainingPartsForAI(db, path, limit) {
  var size = partsSize(path);
  if (!size || size > limit) { return { ok: false, tooBig: true }; }
  var chunks = [];
  try {
    for (var i = 0; i < Math.ceil(size / PART_BYTES); i++) { chunks.push(await readPart(db, path, size, i)); }
    return { ok: true, buffer: Buffer.concat(chunks) };
  } catch (e) { return { ok: false }; }
}

// Native media players and download links cannot set Hub Authorization headers.
// Issue the same time-limited capability as a single-object open, after the same permission checks.
function signature(payload) {
  return createHmac('sha256', process.env.SUPABASE_SERVICE_ROLE_KEY).update('training-parts-v1:' + payload).digest('base64url');
}
// viewerId: the verified person the link is made for. With it the link lasts PLAY_LINK_SECONDS and every piece is checked again
// (streamTrainingParts → stillAllowed); without it (old links) it lasts 10 minutes as before.
export function trainingPartsLink(item, inline, viewerId) {
  var size = partsSize(item.storage_path, item.created_by);
  if (item.storage_bucket !== TRAINING_BUCKET || !size || size !== Number(item.size_bytes)) {
    return { ok: false, error: 'The training file could not be opened.' };
  }
  var seconds = viewerId ? PLAY_LINK_SECONDS : OPEN_LINK_SECONDS;
  var ticket = { path: item.storage_path, name: item.file_name, mime: inline ? item.mime_type : null, expires: Date.now() + seconds * 1000 };
  if (viewerId) { ticket.id = item.id; ticket.uid = viewerId; }
  var payload = Buffer.from(JSON.stringify(ticket)).toString('base64url');
  return { ok: true, url: '/api/training?view=file&ticket=' + payload + '.' + signature(payload), expires_in: seconds };
}

function byteRange(header, size) {
  if (!header) { return { start: 0, end: size - 1 }; }
  var match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) { return null; }
  var start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  var end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start: start, end: end } : null;
}

// stillAllowed(db, itemId, userId, path) → true/false: asked for EVERY piece of a link made for one person (the route passes
// trainingViewerStillAllowed). A person switched off, made inactive or an accountant, or an item archived, stops at the next piece.
export async function streamTrainingParts(req, ticket, createClient, stillAllowed) {
  var pieces = String(ticket || '').split('.');
  var denied = new Response('Open this file again from the Training Library.', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  if (pieces.length !== 2 || !process.env.SUPABASE_SERVICE_ROLE_KEY) { return denied; }
  var expected = Buffer.from(signature(pieces[0]));
  var received = Buffer.from(pieces[1] || '');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) { return denied; }
  var file;
  try { file = JSON.parse(Buffer.from(pieces[0], 'base64url').toString()); } catch (e) { return denied; }
  var size = partsSize(file && file.path);
  if (!size || !(file.expires > Date.now())) { return denied; }
  var range = req.headers.get('range');
  var span = byteRange(range, size);
  if (!span) { return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size, 'Cache-Control': 'no-store' } }); }
  // a player's range answer stops at the end of the next part: short answers, each one checked again
  if (range) { span.end = Math.min(span.end, (Math.floor(span.start / PART_BYTES) + RANGE_PIECE_PARTS) * PART_BYTES - 1); }
  var db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
  if (file.uid) {
    var allowed = false;
    try { allowed = typeof stillAllowed === 'function' && (await stillAllowed(db, file.id, file.uid, file.path)) === true; } catch (e) { allowed = false; }
    if (!allowed) { return new Response('You can no longer open this training item. Open the Training Library again.', { status: 403, headers: { 'Cache-Control': 'no-store' } }); }
  }
  var inline = opensInline(file.mime);
  var name = file.name || 'training-file';
  var headers = {
    'Cache-Control': 'private, no-store, no-transform', 'Accept-Ranges': 'bytes',
    'Content-Type': inline ? file.mime.split(';')[0].toLowerCase().trim() : 'application/octet-stream',
    'Content-Disposition': (inline ? 'inline' : 'attachment') + '; filename="' + safeFileName(name) + '"; filename*=UTF-8\'\'' + encodeURIComponent(name).replace(/['()*]/g, function (c) { return '%' + c.charCodeAt(0).toString(16); }),
    'Content-Length': String(span.end - span.start + 1), 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; object-src 'self'; media-src 'self'; img-src 'self'; frame-ancestors 'self'", 'Referrer-Policy': 'no-referrer'
  };
  if (range) { headers['Content-Range'] = 'bytes ' + span.start + '-' + span.end + '/' + size; }
  var options = { status: range ? 206 : 200, headers: headers };
  if (req.method === 'HEAD') { return new Response(null, options); }
  var pos = span.start;
  var stream = new ReadableStream({
    pull: async function (controller) {
      var index = Math.floor(pos / PART_BYTES);
      var bytes = await readPart(db, file.path, size, index);
      var next = Math.min(span.end + 1, (index + 1) * PART_BYTES);
      controller.enqueue(bytes.subarray(pos - index * PART_BYTES, next - index * PART_BYTES));
      pos = next;
      if (pos > span.end) { controller.close(); }
    }
  });
  return new Response(stream, options);
}
