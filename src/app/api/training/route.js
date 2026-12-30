// Training Library API (Max, 6 Dec 2026: "a training library ... organize it through AI ... upload ... organized in the library").
// GET  ?view=library [&q=&category=&audience=&level=&archived=1]  → categories + items (search: title, summary, tags, who-for, content)
// GET  ?view=record [&user=<id>|all]                              → training record: who opened which item, when
// GET  ?view=history&id=<item>                                     → everything that happened to one item
// GET  ?view=file&ticket=...                                       → signed stream for a multipart file
// POST { action, ... }: upload_start, upload_parts, upload_finish, add_link, analyze, save, archive, restore, open,
//                       category_create, category_rename, category_move, category_archive, category_restore
// Who: the VERIFIED signed-in person (never an id from the browser). training.view is ON for everyone unless switched OFF;
// training.upload adds material and edits one's own; training.manage does categories, moves / edits / archives anything and sees
// everyone's record. The super admin has all three. Files open only through signed links (10 minutes; a video's play link 4 hours, checked again for every piece). Nothing is ever deleted:
// archive / restore only. Every change and every open is written to training_events. SWC-safe: var + concat.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { authorizeBankVisibility } from '../../../lib/bank-visibility';
import { trainingCaller, fileWithAI, trainingViewerStillAllowed, TRAINING_AI_MODEL } from '../../../lib/training-library-server';
import { isTrainingParts, signTrainingParts, trainingPartsInfo, trainingPartsLink, streamTrainingParts } from '../../../lib/training-parts-server';
import { signedUploadTarget, signedOpenLink, fileInfo, safeStoragePath, pathIsUnder, OPEN_LINK_SECONDS } from '../../../lib/private-files-server';
import { TRAINING_BUCKET, validateFiling, validCategoryName, validUrl, cleanText, searchWords, makeSnippet, buildSearchText,
  liveCategories, categoryPath, categoryCounts, opensInline } from '../../../lib/training-library';

export const dynamic = 'force-dynamic';
export const maxDuration = 300; // the AI may take a minute or two on a long PDF
var HEADERS = { 'Cache-Control': 'private, no-store, max-age=0' };
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var ITEM_COLS = 'id, kind, title, summary, category_id, subcategory_id, tags, audience, level, storage_bucket, storage_path, file_name, mime_type, size_bytes, link_url, note, ai_status, ai_suggestion, ai_model, ai_error, reviewed_at, reviewed_by, created_at, created_by, updated_at, updated_by, archived_at, archived_by, archive_reason';
var NOT_INSTALLED = 'The Training Library is not installed yet (its database update is waiting for the super admin).';

function reply(body, status) { return NextResponse.json(body, { status: status || 200, headers: HEADERS }); }
function fail(msg, status) { return reply({ ok: false, error: msg }, status || 400); }
function missing(e) { return !!(e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202')); }
function dbFail(e, what) { return missing(e) ? fail(NOT_INSTALLED, 503) : fail((what || 'The library could not be read') + ' — nothing was changed. Try again.', 503); }
function nowIso() { return new Date().toISOString(); }

async function logEvent(db, ev) {
  try {
    var r = await db.from('training_events').insert(ev);
    if (r.error) { console.warn('[training] event not written: ' + r.error.message); }
  } catch (e) { console.warn('[training] event not written: ' + ((e && e.message) || e)); }
}
async function readCategories(db) {
  var r = await db.from('training_categories').select('id, name, parent_id, sort_order, archived_at, created_at').order('sort_order').order('name');
  return r;
}
async function readItem(db, id, withContent) {
  if (!UUID.test(String(id || ''))) { return { error: { message: 'bad id' }, bad: true }; }
  var r = await db.from('training_items').select(ITEM_COLS + (withContent ? ', content_text' : '')).eq('id', id).maybeSingle();
  if (r.error) { return { error: r.error }; }
  if (!r.data) { return { notFound: true }; }
  return { item: r.data };
}
async function namesFor(db, ids) {
  var list = ids.filter(function (v, i) { return v && UUID.test(v) && ids.indexOf(v) === i; });
  if (!list.length) { return {}; }
  var r = await db.from('users').select('id, name, email').in('id', list);
  var out = {}; (r.data || []).forEach(function (u) { out[u.id] = u.name || u.email || 'someone'; });
  return out;
}
function canEditItem(who, item) { return who.access.manage === true || (who.access.upload === true && item.created_by === who.profileId); }

// Training videos (Max 30 Dec): how much room the files take, for the super admin. Training items (live and archived) and the Vault's
// files; the Hub's other stores (bills, bank statements, ticket files) are small and are not counted here. Never fails the screen.
async function sumSizes(db, table, column) {
  var total = 0; var n = 0;
  for (var from = 0; from < 100000; from += 1000) {
    var r = await db.from(table).select(column).range(from, from + 999);
    if (r.error) { return null; }
    (r.data || []).forEach(function (row) { var v = Number(row[column]); if (isFinite(v) && v > 0) { total += v; n++; } });
    if (!r.data || r.data.length < 1000) { break; }
  }
  return { bytes: total, files: n };
}
async function storageUse(db) {
  try {
    var t = await sumSizes(db, 'training_items', 'size_bytes');
    var v = await sumSizes(db, 'vault_files', 'size_bytes');
    return { training_bytes: t ? t.bytes : null, training_files: t ? t.files : null, vault_bytes: v ? v.bytes : null, vault_files: v ? v.files : null, plan_bytes: 100 * 1024 * 1024 * 1024 };
  } catch (e) { return null; }
}

// Training videos (Max 30 Dec: "Add a video here"): the folder a person picked for a new upload or link. Must be a top-level
// category in use and, if given, one of its own subcategories in use. → { ok, none } | { ok, category_id, subcategory_id, cats } | { error }
async function pickedFolder(db, body) {
  var c = body.folder_category_id || null; var sc = body.folder_subcategory_id || null;
  if (!c && !sc) { return { ok: true, none: true }; }
  var bad = { error: 'That folder is not in the library any more. Close and try again.' };
  if (!UUID.test(String(c || '')) || (sc && !UUID.test(String(sc)))) { return bad; }
  var cats = await readCategories(db);
  if (cats.error) { return { error: 'The library could not be read — nothing was added. Try again.', dbError: cats.error }; }
  var byId = {}; (cats.data || []).forEach(function (k) { byId[k.id] = k; });
  var top = byId[c];
  if (!top || top.archived_at || top.parent_id) { return bad; }
  if (sc && (!byId[sc] || byId[sc].archived_at || byId[sc].parent_id !== c)) { return bad; }
  return { ok: true, category_id: c, subcategory_id: sc, cats: cats.data || [] };
}

// ---------- GET ----------
export async function GET(req) {
  var u = new URL(req.url);
  var view = u.searchParams.get('view') || 'library';
  // The authenticated open action signs exactly one file for native browser players and downloads.
  // Training videos (Max 30 Dec): a link made for one person is checked again for every piece the player asks for.
  if (view === 'file') { return streamTrainingParts(req, u.searchParams.get('ticket'), createClient, trainingViewerStillAllowed); }
  var who = await trainingCaller(req, createClient, authorizeBankVisibility);
  if (who.error) { return fail(who.error, who.status); }
  if (!who.access.view) { return fail('The Training Library is switched off for you — ask the super admin.', 403); }
  var db = who.db;
  if (view === 'library') {
    var cats = await readCategories(db);
    if (cats.error) { return dbFail(cats.error); }
    var categories = (cats.data || []).filter(function (c) { return who.access.manage || !c.archived_at; });
    var archived = u.searchParams.get('archived') === '1' && who.access.manage;
    var words = searchWords(u.searchParams.get('q'));
    var q = db.from('training_items').select(ITEM_COLS + (words.length ? ', content_text' : ''));
    q = archived ? q.not('archived_at', 'is', null) : q.is('archived_at', null);
    for (var i = 0; i < words.length; i++) { q = q.ilike('search_text', '%' + words[i] + '%'); }
    var cat = u.searchParams.get('category');
    if (cat === 'none') { q = q.is('category_id', null); }
    else if (cat && UUID.test(cat)) { q = q.or('category_id.eq.' + cat + ',subcategory_id.eq.' + cat); }
    var aud = cleanText(u.searchParams.get('audience'), 60);
    if (aud) { q = q.contains('audience', [aud]); }
    var lvl = u.searchParams.get('level');
    if (lvl && /^(beginner|intermediate|advanced)$/.test(lvl)) { q = q.eq('level', lvl); }
    var r = await q.order('created_at', { ascending: false }).limit(words.length ? 100 : 1000);
    if (r.error) { return dbFail(r.error); }
    var items = (r.data || []).map(function (it) {
      var out = Object.assign({}, it);
      if (words.length) { out.snippet = makeSnippet(it.content_text, words); delete out.content_text; }
      out.can_edit = canEditItem(who, it);
      out.category_path = categoryPath(cats.data || [], it.category_id, it.subcategory_id);
      return out;
    });
    var names = await namesFor(db, items.map(function (it) { return it.created_by; }));
    items.forEach(function (it) { it.created_by_name = names[it.created_by] || null; });
    // the full list of who-for values in use (for the filter)
    var audR = await db.from('training_items').select('id, kind, title, mime_type, file_name, size_bytes, created_at, audience, category_id, subcategory_id').is('archived_at', null).limit(5000);
    var counts = categoryCounts(audR.data || []);
    var audiences = [];
    (audR.data || []).forEach(function (row) { (row.audience || []).forEach(function (a) { if (audiences.indexOf(a) < 0) { audiences.push(a); } }); });
    audiences.sort();
    // Training videos (Max 30 Dec): every live item, light, so a card shows what else is in the same folder whatever the filters are
    var folderItems = (audR.data || []).filter(function (row) { return row.id && row.category_id; }).map(function (row) {
      return { id: row.id, kind: row.kind, title: row.title, mime_type: row.mime_type, file_name: row.file_name, size_bytes: row.size_bytes, created_at: row.created_at, category_id: row.category_id, subcategory_id: row.subcategory_id || null };
    });
    var storage = who.superAdmin ? await storageUse(db) : null;
    return reply({ ok: true, access: who.access, me: who.profileId, categories: categories, items: items, audiences: audiences, counts: counts, folder_items: folderItems, storage: storage, ai_model: TRAINING_AI_MODEL, searched: words });
  }

  if (view === 'record') {
    var userParam = u.searchParams.get('user') || who.profileId;
    if (userParam !== who.profileId && !who.access.manage) { return fail('Only people with "Training: Manage" see other people’s training record.', 403); }
    var er = db.from('training_events').select('id, item_id, user_id, at').eq('action', 'open');
    if (userParam !== 'all') {
      if (!UUID.test(userParam)) { return fail('Pick a person.'); }
      er = er.eq('user_id', userParam);
    }
    var ev = await er.order('at', { ascending: false }).limit(2000);
    if (ev.error) { return dbFail(ev.error); }
    var itemIds = []; (ev.data || []).forEach(function (e) { if (e.item_id && itemIds.indexOf(e.item_id) < 0) { itemIds.push(e.item_id); } });
    var titles = {};
    if (itemIds.length) {
      var ir = await db.from('training_items').select('id, title, category_id, subcategory_id, archived_at').in('id', itemIds.slice(0, 1000));
      var cr = await readCategories(db);
      (ir.data || []).forEach(function (it) { titles[it.id] = { title: it.title, archived: !!it.archived_at, path: categoryPath(cr.data || [], it.category_id, it.subcategory_id) }; });
    }
    var who2 = await namesFor(db, (ev.data || []).map(function (e) { return e.user_id; }));
    var rows = (ev.data || []).map(function (e) {
      var t = titles[e.item_id] || {};
      return { at: e.at, item_id: e.item_id, title: t.title || '(item not found)', path: t.path || '', archived: !!t.archived, user_id: e.user_id, user_name: who2[e.user_id] || null };
    });
    var people = [];
    if (who.access.manage) {
      var pr = await db.from('users').select('id, name, email, active').order('name');
      people = (pr.data || []).filter(function (p) { return p.active !== false; }).map(function (p) { return { id: p.id, name: p.name || p.email }; });
    }
    return reply({ ok: true, rows: rows, people: people, user: userParam });
  }

  if (view === 'history') {
    var got = await readItem(db, u.searchParams.get('id'));
    if (got.bad || got.notFound) { return fail('That item is not in the library.', 404); }
    if (got.error) { return dbFail(got.error); }
    if (!canEditItem(who, got.item)) { return fail('Only the person who added it and people with "Training: Manage" see its history.', 403); }
    var hr = await db.from('training_events').select('id, action, user_id, details, at').eq('item_id', got.item.id).neq('action', 'open').order('at', { ascending: false }).limit(200);
    if (hr.error) { return dbFail(hr.error); }
    var hn = await namesFor(db, (hr.data || []).map(function (e) { return e.user_id; }));
    return reply({ ok: true, rows: (hr.data || []).map(function (e) { return Object.assign({}, e, { user_name: hn[e.user_id] || null }); }) });
  }
  return fail('Unknown view.');
}

// ---------- POST ----------
async function ensureCategory(db, who, name, parentId) {
  var ok = validCategoryName(name);
  if (!ok.ok) { return { error: ok.error }; }
  var all = await readCategories(db);
  if (all.error) { return { dbError: all.error }; }
  var same = liveCategories(all.data || []).filter(function (c) { return (c.parent_id || null) === (parentId || null) && c.name.toLowerCase() === ok.name.toLowerCase(); })[0];
  if (same) { return { id: same.id, created: false }; }
  var ins = await db.from('training_categories').insert({ name: ok.name, parent_id: parentId || null, created_by: who.profileId, updated_by: who.profileId }).select('id').single();
  if (ins.error) {
    if (ins.error.code === '23505') { // made by someone else a moment ago
      var again = await readCategories(db);
      var hit = liveCategories(again.data || []).filter(function (c) { return (c.parent_id || null) === (parentId || null) && c.name.toLowerCase() === ok.name.toLowerCase(); })[0];
      if (hit) { return { id: hit.id, created: false }; }
    }
    return { dbError: ins.error };
  }
  await logEvent(db, { category_id: ins.data.id, user_id: who.profileId, action: 'category_create', details: { name: ok.name, parent_id: parentId || null, via: 'filing' } });
  return { id: ins.data.id, created: true };
}

async function runAI(db, who, item) {
  var cats = await readCategories(db);
  if (cats.error) { return { dbError: cats.error }; }
  var res = await fileWithAI(db, item, cats.data || []);
  var full = await readItem(db, item.id, true);
  var contentNow = full.item ? full.item.content_text : null;
  if (!res.ok) {
    await db.from('training_items').update({ ai_status: 'failed', ai_error: res.error, updated_at: nowIso() }).eq('id', item.id);
    await logEvent(db, { item_id: item.id, user_id: who.profileId, action: 'ai_failed', details: { error: res.error } });
    return { ok: false, error: res.error };
  }
  var aiAnswer = res.suggestion;
  // Training videos (Max 30 Dec): an item added with "Add a video here" was put in its folder by a person before the AI ever ran —
  // the AI fills in the rest but keeps that folder (its own pick is still in the ai_filed history line).
  if (item.category_id && item.ai_status !== 'done' && !item.reviewed_at) {
    res.suggestion = Object.assign({}, res.suggestion, { category_id: item.category_id, subcategory_id: item.subcategory_id || null,
      category_is_new: false, new_category_name: null, new_subcategory_name: null, kept_folder: true });
  }
  var patch = { ai_status: 'done', ai_error: null, ai_model: res.model, ai_suggestion: res.suggestion, updated_at: nowIso() };
  if (res.contentText && !contentNow) { patch.content_text = res.contentText; } else if (res.contentText && contentNow && contentNow.length < res.contentText.length) { patch.content_text = res.contentText; }
  var merged = Object.assign({}, item, patch);
  if (!item.reviewed_at) { // not filed by a person yet → the suggestion becomes the first filing (still "needs review")
    merged.title = res.suggestion.title || item.title;
    merged.summary = res.suggestion.summary || item.summary;
    merged.tags = res.suggestion.tags; merged.audience = res.suggestion.audience; merged.level = res.suggestion.level;
    if (res.suggestion.category_id) { merged.category_id = res.suggestion.category_id; merged.subcategory_id = res.suggestion.subcategory_id || null; }
    else if (res.suggestion.kept_folder) { merged.category_id = item.category_id; merged.subcategory_id = item.subcategory_id || null; }
    patch.title = merged.title; patch.summary = merged.summary; patch.tags = merged.tags; patch.audience = merged.audience; patch.level = merged.level;
    if (res.suggestion.category_id) { patch.category_id = merged.category_id; patch.subcategory_id = merged.subcategory_id; }
  }
  merged.content_text = patch.content_text || contentNow;
  patch.search_text = buildSearchText(merged, cats.data || []);
  var up = await db.from('training_items').update(patch).eq('id', item.id);
  if (up.error) { return { dbError: up.error }; }
  await logEvent(db, { item_id: item.id, user_id: who.profileId, action: 'ai_filed', details: { model: res.model, suggestion: aiAnswer, kept_folder: res.suggestion.kept_folder === true, could_read: res.couldRead } });
  return { ok: true, suggestion: res.suggestion, could_read: res.couldRead };
}

export async function POST(req) {
  var who = await trainingCaller(req, createClient, authorizeBankVisibility);
  if (who.error) { return fail(who.error, who.status); }
  if (!who.access.view) { return fail('The Training Library is switched off for you — ask the super admin.', 403); }
  var db = who.db;
  var body;
  try { body = await req.json(); } catch (e) { return fail('Send a JSON request.'); }
  if (!body || typeof body !== 'object') { return fail('Send a JSON request.'); }
  var action = String(body.action || '');
  var NEED_UPLOAD = 'Adding training material needs the "Training: Upload" switch — ask the super admin.';
  var NEED_MANAGE = 'This needs the "Training: Manage" switch — ask the super admin.';
  var got, r, item;

  if (action === 'upload_start') {
    if (!who.access.upload) { return fail(NEED_UPLOAD, 403); }
    var fname = cleanText(body.file_name, 300);
    if (!fname) { return fail('Pick a file.'); }
    var path = safeStoragePath('u/' + who.profileId, fname);
    var target = await signedUploadTarget(db, TRAINING_BUCKET, path);
    if (!target.ok) { return fail(target.error, 503); }
    return reply({ ok: true, bucket: target.bucket, path: target.path, token: target.token });
  }

  if (action === 'upload_parts') {
    if (!who.access.upload) { return fail(NEED_UPLOAD, 403); }
    var batch = await signTrainingParts(db, who.profileId, body);
    return batch.ok ? reply(batch) : fail(batch.error, batch.status);
  }

  if (action === 'upload_finish') {
    if (!who.access.upload) { return fail(NEED_UPLOAD, 403); }
    var p = String(body.path || '');
    var parts = isTrainingParts(p);
    if (!parts && !pathIsUnder(p, 'u/' + who.profileId)) { return fail('That upload does not belong to you.', 403); }
    var info = parts ? await trainingPartsInfo(db, who.profileId, p) : await fileInfo(db, TRAINING_BUCKET, p);
    if (parts && info.status === 409) { return reply({ ok: false, error: info.error, restart: true }, 409); }
    if (!info.ok) { return fail(info.error, info.status || 409); }
    if (parts && info.size !== body.size_bytes) { return fail('The upload size changed. Try again.', 409); }
    var folder = await pickedFolder(db, body);
    if (folder.error) { return folder.dbError ? dbFail(folder.dbError, 'The upload could not be saved') : fail(folder.error, 409); }
    var fileName = cleanText(body.file_name, 300) || p.substring(p.lastIndexOf('/') + 1);
    var title0 = fileName.replace(/\.[A-Za-z0-9]{1,6}$/, '').replace(/[_-]+/g, ' ').trim() || fileName;
    var row = { kind: 'file', title: title0, storage_bucket: TRAINING_BUCKET, storage_path: p, file_name: fileName,
      mime_type: cleanText(body.mime_type, 120) || info.mime || null, size_bytes: info.size || Number(body.size_bytes) || null,
      note: cleanText(body.note, 2000) || null, ai_status: 'pending', created_by: who.profileId, updated_by: who.profileId };
    if (!folder.none) { row.category_id = folder.category_id; row.subcategory_id = folder.subcategory_id; }
    row.search_text = buildSearchText(row, folder.cats || []);
    r = await db.from('training_items').insert(row).select(ITEM_COLS).single();
    if (parts && r.error && r.error.code === '23505') {
      // A lost response after successful registration must not require uploading again.
      var prior = await db.from('training_items').select(ITEM_COLS).eq('storage_bucket', TRAINING_BUCKET)
        .eq('storage_path', p).eq('created_by', who.profileId).is('archived_at', null).maybeSingle();
      if (prior.data) { return reply({ ok: true, item: prior.data }); }
    }
    if (r.error) { return r.error.code === '23505' ? fail('That upload is already in the library.', 409) : dbFail(r.error, 'The upload could not be saved'); }
    await logEvent(db, { item_id: r.data.id, user_id: who.profileId, action: 'upload', details: { file_name: fileName, size_bytes: row.size_bytes, mime_type: row.mime_type } });
    return reply({ ok: true, item: r.data });
  }

  if (action === 'add_link') {
    if (!who.access.upload) { return fail(NEED_UPLOAD, 403); }
    var url = validUrl(body.url);
    if (!url) { return fail('Paste a full web address that starts with https://'); }
    var lfolder = await pickedFolder(db, body);
    if (lfolder.error) { return lfolder.dbError ? dbFail(lfolder.dbError, 'The link could not be saved') : fail(lfolder.error, 409); }
    var lrow = { kind: 'link', title: cleanText(body.title, 300) || url, link_url: url, note: cleanText(body.note, 2000) || null,
      ai_status: 'pending', created_by: who.profileId, updated_by: who.profileId };
    if (!lfolder.none) { lrow.category_id = lfolder.category_id; lrow.subcategory_id = lfolder.subcategory_id; }
    lrow.search_text = buildSearchText(lrow, lfolder.cats || []);
    r = await db.from('training_items').insert(lrow).select(ITEM_COLS).single();
    if (r.error) { return dbFail(r.error, 'The link could not be saved'); }
    await logEvent(db, { item_id: r.data.id, user_id: who.profileId, action: 'upload', details: { link_url: url } });
    return reply({ ok: true, item: r.data });
  }

  if (action === 'analyze') {
    got = await readItem(db, body.id);
    if (got.bad || got.notFound) { return fail('That item is not in the library.', 404); }
    if (got.error) { return dbFail(got.error); }
    if (!canEditItem(who, got.item)) { return fail('Only the person who added it and people with "Training: Manage" can ask the AI to file it.', 403); }
    var ai = await runAI(db, who, got.item);
    if (ai.dbError) { return dbFail(ai.dbError, 'The AI filing could not be saved'); }
    if (!ai.ok) { return fail(ai.error, 502); }
    var fresh = await readItem(db, got.item.id);
    return reply({ ok: true, suggestion: ai.suggestion, could_read: ai.could_read, item: fresh.item || null });
  }

  if (action === 'save') {
    got = await readItem(db, body.id, true);
    if (got.bad || got.notFound) { return fail('That item is not in the library.', 404); }
    if (got.error) { return dbFail(got.error); }
    item = got.item;
    if (!canEditItem(who, item)) { return fail('Only the person who added it and people with "Training: Manage" can change its filing.', 403); }
    if (item.archived_at) { return fail('This item is archived — restore it first.'); }
    var cats0 = await readCategories(db);
    if (cats0.error) { return dbFail(cats0.error); }
    var v = validateFiling(body, cats0.data || []);
    if (!v.ok) { return fail(v.error); }
    var f = v.fields;
    if (f.new_category_name) {
      var nc = await ensureCategory(db, who, f.new_category_name, null);
      if (nc.error) { return fail(nc.error); } if (nc.dbError) { return dbFail(nc.dbError, 'The new category could not be made'); }
      f.category_id = nc.id;
    }
    if (f.new_subcategory_name) {
      var ns = await ensureCategory(db, who, f.new_subcategory_name, f.category_id);
      if (ns.error) { return fail(ns.error); } if (ns.dbError) { return dbFail(ns.dbError, 'The new subcategory could not be made'); }
      f.subcategory_id = ns.id;
    }
    var cats1 = await readCategories(db);
    var upd = { title: f.title, summary: f.summary, category_id: f.category_id, subcategory_id: f.subcategory_id || null, tags: f.tags,
      audience: f.audience, level: f.level, reviewed_at: nowIso(), reviewed_by: who.profileId, updated_at: nowIso(), updated_by: who.profileId };
    upd.search_text = buildSearchText(Object.assign({}, item, upd), cats1.data || []);
    var before = { title: item.title, summary: item.summary, category_id: item.category_id, subcategory_id: item.subcategory_id, tags: item.tags, audience: item.audience, level: item.level };
    r = await db.from('training_items').update(upd).eq('id', item.id).select(ITEM_COLS).single();
    if (r.error) { return dbFail(r.error, 'The filing could not be saved'); }
    var moved = (item.category_id || null) !== (upd.category_id || null) || (item.subcategory_id || null) !== (upd.subcategory_id || null);
    await logEvent(db, { item_id: item.id, user_id: who.profileId, action: moved ? 'move' : 'edit', details: { before: before, after: { title: upd.title, summary: upd.summary, category_id: upd.category_id, subcategory_id: upd.subcategory_id, tags: upd.tags, audience: upd.audience, level: upd.level }, first_review: !item.reviewed_at } });
    return reply({ ok: true, item: r.data });
  }

  if (action === 'archive' || action === 'restore') {
    got = await readItem(db, body.id);
    if (got.bad || got.notFound) { return fail('That item is not in the library.', 404); }
    if (got.error) { return dbFail(got.error); }
    item = got.item;
    if (action === 'archive' && !canEditItem(who, item)) { return fail('Only the person who added it and people with "Training: Manage" can archive it.', 403); }
    if (action === 'restore' && !who.access.manage) { return fail(NEED_MANAGE, 403); }
    var patchA = action === 'archive'
      ? { archived_at: nowIso(), archived_by: who.profileId, archive_reason: cleanText(body.reason, 500) || null, updated_at: nowIso(), updated_by: who.profileId }
      : { archived_at: null, archived_by: null, archive_reason: null, updated_at: nowIso(), updated_by: who.profileId };
    if ((action === 'archive') === !!item.archived_at) { return reply({ ok: true, item: item, unchanged: true }); }
    r = await db.from('training_items').update(patchA).eq('id', item.id).select(ITEM_COLS).single();
    if (r.error) { return dbFail(r.error, 'It could not be ' + (action === 'archive' ? 'archived' : 'restored')); }
    await logEvent(db, { item_id: item.id, user_id: who.profileId, action: action, details: action === 'archive' ? { reason: patchA.archive_reason } : null });
    return reply({ ok: true, item: r.data });
  }

  if (action === 'open') {
    got = await readItem(db, body.id);
    if (got.bad || got.notFound) { return fail('That item is not in the library.', 404); }
    if (got.error) { return dbFail(got.error); }
    item = got.item;
    if (item.archived_at && !who.access.manage) { return fail('This item was archived.', 410); }
    var link;
    if (item.kind === 'link') { link = { ok: true, url: item.link_url }; }
    else {
      // only types that are safe to show open in the tab; anything else (HTML, SVG, Office …) always comes as a download
      var inline = !body.download && opensInline(item.mime_type);
      // Training videos (Max 30 Dec): a long-lived link for this person, checked again for every piece the player asks for
      link = isTrainingParts(item.storage_path) ? trainingPartsLink(item, inline, who.profileId)
        : await signedOpenLink(db, item.storage_bucket, item.storage_path, OPEN_LINK_SECONDS, inline ? null : (item.file_name || 'training-file'));
    }
    if (!link.ok) { return fail(link.error, 503); }
    // resume = the player asked for a fresh link to carry on the same video (no new line in the training record)
    if (body.resume !== true) { await logEvent(db, { item_id: item.id, user_id: who.profileId, action: 'open', details: { download: !!body.download } }); }
    return reply({ ok: true, url: link.url, kind: item.kind, mime_type: item.mime_type, file_name: item.file_name, inline: item.kind === 'link' || (!body.download && opensInline(item.mime_type)), expires_in: item.kind === 'link' ? null : (link.expires_in || OPEN_LINK_SECONDS) });
  }

  if (action.indexOf('category_') === 0) {
    if (!who.access.manage) { return fail(NEED_MANAGE, 403); }
    var all = await readCategories(db);
    if (all.error) { return dbFail(all.error); }
    var rows = all.data || [];
    var byId = {}; rows.forEach(function (c) { byId[c.id] = c; });
    var parentId = body.parent_id && UUID.test(body.parent_id) ? body.parent_id : null;
    if (parentId && (!byId[parentId] || byId[parentId].parent_id || byId[parentId].archived_at)) { return fail('A subcategory can only go under a top-level category that is in use.'); }

    if (action === 'category_create') {
      var c = await ensureCategory(db, who, body.name, parentId);
      if (c.error) { return fail(c.error); } if (c.dbError) { return dbFail(c.dbError, 'The category could not be made'); }
      if (!c.created) { return fail('There is already a category with that name there.'); }
      return reply({ ok: true, id: c.id });
    }
    var cat = UUID.test(String(body.id || '')) ? byId[body.id] : null;
    if (!cat) { return fail('That category is not in the library.', 404); }
    var live = liveCategories(rows);
    var liveKids = live.filter(function (k) { return k.parent_id === cat.id; });

    if (action === 'category_rename') {
      var nm = validCategoryName(body.name);
      if (!nm.ok) { return fail(nm.error); }
      var clash = live.filter(function (k) { return k.id !== cat.id && (k.parent_id || null) === (cat.parent_id || null) && k.name.toLowerCase() === nm.name.toLowerCase(); })[0];
      if (clash) { return fail('There is already a category with that name there.'); }
      r = await db.from('training_categories').update({ name: nm.name, updated_at: nowIso(), updated_by: who.profileId }).eq('id', cat.id);
      if (r.error) { return dbFail(r.error, 'The category could not be renamed'); }
      await logEvent(db, { category_id: cat.id, user_id: who.profileId, action: 'category_rename', details: { before: cat.name, after: nm.name } });
      await refreshSearchTextFor(db, cat.id);
      return reply({ ok: true });
    }
    if (action === 'category_move') {
      if (parentId === cat.id) { return fail('A category cannot go under itself.'); }
      if (parentId && liveKids.length) { return fail('This category has its own subcategories — it can only stay at the top level.'); }
      if ((cat.parent_id || null) === parentId) { return reply({ ok: true, unchanged: true }); }
      var clash2 = live.filter(function (k) { return k.id !== cat.id && (k.parent_id || null) === parentId && k.name.toLowerCase() === cat.name.toLowerCase(); })[0];
      if (clash2) { return fail('There is already a category with that name there.'); }
      // items filed directly under it keep their place: becoming a subcategory moves them to (new parent › this); becoming top-level moves them to (this)
      var itemsIn = await db.from('training_items').select('id, category_id, subcategory_id').or('category_id.eq.' + cat.id + ',subcategory_id.eq.' + cat.id);
      if (itemsIn.error) { return dbFail(itemsIn.error); }
      r = await db.from('training_categories').update({ parent_id: parentId, updated_at: nowIso(), updated_by: who.profileId }).eq('id', cat.id);
      if (r.error) { return dbFail(r.error, 'The category could not be moved'); }
      for (var j = 0; j < (itemsIn.data || []).length; j++) {
        var itm = itemsIn.data[j];
        var np = parentId ? { category_id: parentId, subcategory_id: cat.id } : { category_id: cat.id, subcategory_id: null };
        await db.from('training_items').update(Object.assign({ updated_at: nowIso(), updated_by: who.profileId }, np)).eq('id', itm.id);
        await logEvent(db, { item_id: itm.id, user_id: who.profileId, action: 'move', details: { before: { category_id: itm.category_id, subcategory_id: itm.subcategory_id }, after: np, via: 'category_move' } });
      }
      await logEvent(db, { category_id: cat.id, user_id: who.profileId, action: 'category_move', details: { before: cat.parent_id || null, after: parentId, items_moved: (itemsIn.data || []).length } });
      await refreshSearchTextFor(db, cat.id);
      return reply({ ok: true, items_moved: (itemsIn.data || []).length });
    }
    if (action === 'category_archive') {
      if (cat.archived_at) { return reply({ ok: true, unchanged: true }); }
      if (liveKids.length) { return fail('Archive or move its ' + liveKids.length + ' subcategor' + (liveKids.length === 1 ? 'y' : 'ies') + ' first.'); }
      var inUse = await db.from('training_items').select('id', { count: 'exact', head: true }).is('archived_at', null).or('category_id.eq.' + cat.id + ',subcategory_id.eq.' + cat.id);
      if (inUse.error) { return dbFail(inUse.error); }
      if (inUse.count) { return fail('Move its ' + inUse.count + ' item' + (inUse.count === 1 ? '' : 's') + ' to another category first.'); }
      r = await db.from('training_categories').update({ archived_at: nowIso(), archived_by: who.profileId, updated_at: nowIso(), updated_by: who.profileId }).eq('id', cat.id);
      if (r.error) { return r.error.code === '23505' ? fail('There is already a category with that name.') : dbFail(r.error, 'The category could not be archived'); }
      await logEvent(db, { category_id: cat.id, user_id: who.profileId, action: 'category_archive', details: { name: cat.name } });
      return reply({ ok: true });
    }
    if (action === 'category_restore') {
      if (!cat.archived_at) { return reply({ ok: true, unchanged: true }); }
      if (cat.parent_id && (!byId[cat.parent_id] || byId[cat.parent_id].archived_at)) { return fail('Restore its main category first.'); }
      r = await db.from('training_categories').update({ archived_at: null, archived_by: null, updated_at: nowIso(), updated_by: who.profileId }).eq('id', cat.id);
      if (r.error) { return r.error.code === '23505' ? fail('A category in use already has that name — rename one of them first.') : dbFail(r.error, 'The category could not be restored'); }
      await logEvent(db, { category_id: cat.id, user_id: who.profileId, action: 'category_restore', details: { name: cat.name } });
      return reply({ ok: true });
    }
  }
  return fail('Unknown action.');
}

// a category's name is part of its items' search text — keep it in step after a rename / move
async function refreshSearchTextFor(db, categoryId) {
  try {
    var cats = await readCategories(db);
    var r = await db.from('training_items').select(ITEM_COLS + ', content_text').or('category_id.eq.' + categoryId + ',subcategory_id.eq.' + categoryId).limit(2000);
    for (var i = 0; i < (r.data || []).length; i++) {
      await db.from('training_items').update({ search_text: buildSearchText(r.data[i], cats.data || []) }).eq('id', r.data[i].id);
    }
  } catch (e) { console.warn('[training] search text not refreshed: ' + ((e && e.message) || e)); }
}
