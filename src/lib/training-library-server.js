// Training Library — server side: who is asking (verified sign-in + training.* switches) and the AI that reads a file and suggests
// its filing (Max, 6 Dec 2026). The AI is Claude (Anthropic SDK, model claude-opus-5-5, low effort, structured JSON answer, the
// server-side refusal fallback on). Its answer is only a SUGGESTION: a person accepts or changes it before it counts as reviewed.
// Server-only. SWC-safe: var + concat.
import Anthropic from '@anthropic-ai/sdk';
import { authorizeBankVisibility } from './bank-visibility';
import { loadUserPermissions } from './server-permissions';
import { effectiveSwitch } from './permission-aliases';
import { readFileBytes } from './private-files-server';
import { isTrainingParts, readTrainingPartsForAI } from './training-parts-server';
import { officeText } from './office-text';
import { trainingAccessFrom, fileKindOf, AI_READ_LIMITS, MAX_CONTENT_CHARS, SUGGESTION_SCHEMA, FILING_SYSTEM, buildFilingText,
  normalizeSuggestion, liveCategories } from './training-library';

export var TRAINING_AI_MODEL = 'claude-opus-5-5';
var AI_TEXT_CHARS = 150000; // the most Office / text characters handed to the AI in one go

// verify: the route's sign-in check (authorizeBankVisibility — the verified token, one active Hub profile, accountants fenced out).
// The route passes it in so the shared route-security test sees the check in the route itself.
// → { db, profileId, name, access:{view,upload,manage}, superAdmin } | { error, status }
export async function trainingCaller(req, createClient, verify) {
  var who;
  try { who = await (verify || authorizeBankVisibility)(req, createClient, process.env); }
  catch (e) { return { error: (e && e.status === 401) ? 'Sign in again.' : ((e && e.message) || 'Your sign-in could not be verified.'), status: (e && e.status) || 401 }; }
  if (!who || !who.db || !who.profileId) { return { error: 'Your sign-in could not be verified.', status: 401 }; }
  if (who.isVerifiedSuperAdmin === true) {
    return { db: who.db, profileId: who.profileId, superAdmin: true, access: trainingAccessFrom({ isSuperAdmin: true }) };
  }
  var ctx = await loadUserPermissions(who.db, who.profileId);
  var access = trainingAccessFrom({
    isSuperAdmin: ctx && ctx.isSuperAdmin === true,
    readError: !ctx || ctx.readError,
    isAccountant: ctx && String(ctx.role || '').toLowerCase() === 'accountant',
    switchOf: function (perm) { return effectiveSwitch(ctx.mp, ctx.deny, perm); }
  });
  if (ctx && ctx.readError) { return { error: 'Permissions could not be read right now — nothing was shown. Try again.', status: 503 }; }
  return { db: who.db, profileId: who.profileId, superAdmin: ctx && ctx.isSuperAdmin === true, access: access };
}

// Training videos (Max, 30 Dec 2026): asked for EVERY piece of a long-lived play link. True only while the person still has an
// active Hub profile, is not an accountant, still sees the library (training.* switches, same rule as trainingCaller), and the item
// is still the same file and not archived (an archived item: Training: Manage only, as in "open"). Any read error = false.
export async function trainingViewerStillAllowed(db, itemId, userId, path) {
  if (!itemId || !userId) { return false; }
  var ir = await db.from('training_items').select('id, storage_path, archived_at').eq('id', itemId).maybeSingle();
  if (!ir || ir.error || !ir.data || ir.data.storage_path !== path) { return false; }
  var ur = await db.from('users').select('id, active').eq('id', userId).maybeSingle();
  if (!ur || ur.error || !ur.data || ur.data.active === false) { return false; }
  var ctx = await loadUserPermissions(db, userId);
  if (!ctx || ctx.readError) { return false; }
  var access = trainingAccessFrom({
    isSuperAdmin: ctx.isSuperAdmin === true,
    isAccountant: String(ctx.role || '').toLowerCase() === 'accountant',
    switchOf: function (perm) { return effectiveSwitch(ctx.mp, ctx.deny, perm); }
  });
  if (!access.view) { return false; }
  if (ir.data.archived_at && !access.manage) { return false; }
  return true;
}

// Builds what the AI reads for one item. → { blocks:[content blocks], meta, contentText }
export async function materialForAI(db, item) {
  var kind = item.kind === 'link' ? 'link' : fileKindOf(item.mime_type, item.file_name);
  var meta = { fileName: item.file_name || null, mime: item.mime_type || null, sizeBytes: item.size_bytes || null, kind: kind,
    note: item.note || null, url: item.link_url || null, readNote: null };
  var blocks = [];
  var contentText = '';
  var limit = AI_READ_LIMITS[kind];
  if (item.kind === 'link') {
    meta.readNote = 'Only the link and the note are available (the page itself was not opened).';
  } else if (!limit) {
    meta.readNote = kind === 'video' || kind === 'audio'
      ? 'This is a ' + kind + ' file: it cannot be read here, so file it from its name and the note.'
      : 'This file type cannot be read here, so file it from its name and the note.';
  } else if (item.size_bytes && item.size_bytes > limit) {
    meta.readNote = 'The file is too big to read here, so file it from its name and the note.';
  } else {
    var got = isTrainingParts(item.storage_path)
      ? await readTrainingPartsForAI(db, item.storage_path, limit)
      : await readFileBytes(db, item.storage_bucket, item.storage_path, limit);
    if (!got.ok) {
      meta.readNote = got.tooBig ? 'The file is too big to read here, so file it from its name and the note.' : 'The file could not be read, so file it from its name and the note.';
    } else if (kind === 'pdf') {
      blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: got.buffer.toString('base64') }, title: item.file_name || 'Training file' });
    } else if (kind === 'image') {
      var mt = /^image\/(png|jpeg|gif|webp)$/.test(String(item.mime_type || '').toLowerCase()) ? String(item.mime_type).toLowerCase()
        : (/\.png$/i.test(item.file_name || '') ? 'image/png' : /\.gif$/i.test(item.file_name || '') ? 'image/gif' : /\.webp$/i.test(item.file_name || '') ? 'image/webp' : 'image/jpeg');
      blocks.push({ type: 'image', source: { type: 'base64', media_type: mt, data: got.buffer.toString('base64') } });
    } else {
      contentText = kind === 'text' ? got.buffer.toString('utf8').replace(/\u0000/g, '') : officeText(got.buffer, kind, MAX_CONTENT_CHARS);
      if (contentText.length > MAX_CONTENT_CHARS) { contentText = contentText.substring(0, MAX_CONTENT_CHARS); }
      if (contentText.trim()) {
        blocks.push({ type: 'text', text: 'Text of the file' + (contentText.length > AI_TEXT_CHARS ? ' (first part)' : '') + ':\n\n' + contentText.substring(0, AI_TEXT_CHARS) });
      } else {
        meta.readNote = 'No text could be taken out of this file, so file it from its name and the note.';
      }
    }
  }
  return { blocks: blocks, meta: meta, contentText: contentText };
}

function parseAnswer(resp) {
  var text = '';
  (resp && resp.content || []).forEach(function (b) { if (b && b.type === 'text' && b.text) { text += b.text; } });
  try { return JSON.parse(text); } catch (e) {
    var a = text.indexOf('{'); var z = text.lastIndexOf('}');
    if (a >= 0 && z > a) { try { return JSON.parse(text.substring(a, z + 1)); } catch (e2) { /* fall through */ } }
  }
  return null;
}

// test hook: fn(request) → response shaped like the API's
var callForTests = null;
export function setTrainingAICallForTests(fn) { callForTests = typeof fn === 'function' ? fn : null; }

async function askClaude(request) {
  if (callForTests) { return callForTests(request); }
  var client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 240000, maxRetries: 1 });
  try {
    // server-side fallback: if the model declines on a safety check, the API retries on a fallback model in the same call
    return await client.beta.messages.create(Object.assign({}, request, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }));
  } catch (e) {
    // an account without the fallback beta answers 400 — ask again without it (the same request otherwise)
    if (e instanceof Anthropic.BadRequestError && /fallback/i.test(String(e.message || ''))) { return client.messages.create(request); }
    throw e;
  }
}

// → { ok:true, suggestion, model, contentText, couldRead } | { ok:false, error }
export async function fileWithAI(db, item, categories) {
  if (!callForTests && !process.env.ANTHROPIC_API_KEY) { return { ok: false, error: 'The AI is not set up on the server (no Anthropic key) — fill the filing in by hand.' }; }
  var m = await materialForAI(db, item);
  var content = m.blocks.concat([{ type: 'text', text: buildFilingText(liveCategories(categories), m.meta) }]);
  var request = {
    model: TRAINING_AI_MODEL,
    max_tokens: 8000,
    system: FILING_SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SUGGESTION_SCHEMA } },
    messages: [{ role: 'user', content: content }]
  };
  var resp;
  try { resp = await askClaude(request); }
  catch (e) {
    var msg = (e && e.status === 429) ? 'The AI is busy right now — try again in a minute.'
      : (e && e.status === 413) ? 'The file is too big for the AI — fill the filing in by hand.'
      : 'The AI could not be reached (' + ((e && e.status) || (e && e.name) || 'error') + ') — try again or fill it in by hand.';
    return { ok: false, error: msg };
  }
  if (!resp || resp.stop_reason === 'refusal') { return { ok: false, error: 'The AI declined to read this file — fill the filing in by hand.' }; }
  if (resp.stop_reason === 'max_tokens') { return { ok: false, error: 'The AI answer was cut short — try again.' }; }
  var raw = parseAnswer(resp);
  if (!raw) { return { ok: false, error: 'The AI answer could not be read — try again or fill it in by hand.' }; }
  var suggestion = normalizeSuggestion(raw, categories, item.file_name || item.link_url);
  var digest = suggestion.search_digest || '';
  var contentText = m.contentText ? (m.contentText + (digest ? '\n\n' + digest : '')) : digest;
  return { ok: true, suggestion: suggestion, model: resp.model || TRAINING_AI_MODEL, contentText: contentText.substring(0, MAX_CONTENT_CHARS), couldRead: suggestion.could_read_content, raw: raw };
}
