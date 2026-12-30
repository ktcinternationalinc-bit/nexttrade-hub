// Training Library — the rules, with no database and no network, used by the server route AND the screen (Max, 6 Dec 2026:
// "a training library ... organized very well ... organize it through AI ... upload ... have it organized in the library").
// Client-safe: no imports. SWC-safe: var + concat.

export var TRAINING_BUCKET = 'training-library';
// Object size for parts-v1. This is the width of one transfer, independent of total file size.
export var TRAINING_PART_BYTES = 6 * 1024 * 1024;
export var LEVELS = ['beginner', 'intermediate', 'advanced'];
export var LEVEL_LABEL = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };
// Who a training item is for. The AI picks from these (it may add one more when none fits); people can type their own.
export var AUDIENCES = ['All staff', 'Management', 'Accounting & finance', 'Warehouse', 'Logistics & shipping', 'Customs & brokerage',
  'Sales & customer service', 'Purchasing & sourcing', 'Admin & HR', 'Egypt team', 'New starters'];
// How much the AI is given to read (bigger files are filed from their name and the uploader's note only, and the screen says so)
export var AI_READ_LIMITS = { pdf: 20 * 1024 * 1024, image: 5 * 1024 * 1024, docx: 40 * 1024 * 1024, pptx: 60 * 1024 * 1024, text: 2 * 1024 * 1024 };
export var MAX_CONTENT_CHARS = 200000; // text kept for search
export var MAX_TAGS = 12;

export var TRAINING_PERMS = {
  hidden: 'training.hidden', // the library is open to every signed-in person; ticking this HIDES it from that one person
  upload: 'training.upload', // add material (OFF until switched on)
  manage: 'training.manage'  // categories, move / edit / archive anything, see everyone's training record (OFF until switched on)
};

// isSuperAdmin: verified super admin. readError: permissions could not be read. switchOf(perm) → true / false / null (not set).
// → { view, upload, manage }
export function trainingAccessFrom(a) {
  var x = a || {};
  if (x.isSuperAdmin === true) { return { view: true, upload: true, manage: true }; }
  if (x.readError || x.isAccountant === true || typeof x.switchOf !== 'function') { return { view: false, upload: false, manage: false }; }
  var manage = x.switchOf(TRAINING_PERMS.manage) === true;
  var view = manage || x.switchOf(TRAINING_PERMS.hidden) !== true;
  var upload = view && (manage || x.switchOf(TRAINING_PERMS.upload) === true);
  return { view: view, upload: upload, manage: manage };
}

// 'pdf' | 'image' | 'docx' | 'pptx' | 'text' | 'video' | 'audio' | 'office_old' | 'other'
export function fileKindOf(mime, name) {
  var m = String(mime || '').toLowerCase();
  var n = String(name || '').toLowerCase();
  var ext = n.lastIndexOf('.') >= 0 ? n.substring(n.lastIndexOf('.') + 1) : '';
  if (m === 'application/pdf' || ext === 'pdf') { return 'pdf'; }
  if (/^image\/(png|jpe?g|gif|webp)$/.test(m) || /^(png|jpe?g|gif|webp)$/.test(ext)) { return 'image'; }
  if (m.indexOf('wordprocessingml') >= 0 || ext === 'docx') { return 'docx'; }
  if (m.indexOf('presentationml') >= 0 || ext === 'pptx') { return 'pptx'; }
  if (/^(doc|ppt|xls|xlsx)$/.test(ext) || m === 'application/msword' || m.indexOf('ms-powerpoint') >= 0 || m.indexOf('ms-excel') >= 0 || m.indexOf('spreadsheetml') >= 0) { return 'office_old'; }
  if (/^text\//.test(m) || /^(txt|md|csv)$/.test(ext)) { return 'text'; }
  if (/^video\//.test(m) || /^(mp4|mov|m4v|webm|avi|mkv)$/.test(ext)) { return 'video'; }
  if (/^audio\//.test(m) || /^(mp3|m4a|wav|ogg|aac)$/.test(ext)) { return 'audio'; }
  return 'other';
}
// Only these open inside the Hub / a tab; every other type (HTML, SVG, Office, unknown) is always downloaded (same rule as the Vault)
export var INLINE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg'];
export function opensInline(mime) { return INLINE_TYPES.indexOf(String(mime || '').toLowerCase().split(';')[0].trim()) >= 0; }
export var KIND_ICON = { pdf: '📄', image: '🖼️', docx: '📝', pptx: '📊', text: '📃', video: '🎬', audio: '🎧', office_old: '📁', other: '📁', link: '🔗' };

export function cleanText(s, max) {
  var t = String(s == null ? '' : s).replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim();
  return max && t.length > max ? t.substring(0, max).trim() : t;
}

// trim, drop empties, drop repeats (case-insensitive), cap count and length
export function cleanList(arr, maxItems, maxLen) {
  var list = Array.isArray(arr) ? arr : (typeof arr === 'string' ? arr.split(/[,;\n]/) : []);
  var out = []; var seen = {};
  for (var i = 0; i < list.length && out.length < (maxItems || 20); i++) {
    var v = cleanText(list[i], maxLen || 60).replace(/^#/, '');
    var k = v.toLowerCase();
    if (!v || seen[k]) { continue; }
    seen[k] = 1; out.push(v);
  }
  return out;
}

export function validUrl(u) {
  var s = cleanText(u, 2000);
  if (!/^https?:\/\/[^\s]+$/i.test(s)) { return null; }
  try { var x = new URL(s); return (x.protocol === 'http:' || x.protocol === 'https:') && x.hostname ? x.href : null; } catch (e) { return null; }
}

function sameName(a, b) { return cleanText(a).toLowerCase() === cleanText(b).toLowerCase(); }
export function liveCategories(categories) { return (categories || []).filter(function (c) { return c && !c.archived_at; }); }
export function topCategories(categories) {
  return liveCategories(categories).filter(function (c) { return !c.parent_id; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name)); });
}
export function childCategories(categories, parentId) {
  return liveCategories(categories).filter(function (c) { return c.parent_id === parentId; })
    .sort(function (a, b) { return (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name)); });
}
export function categoryPath(categories, categoryId, subcategoryId) {
  var byId = {}; (categories || []).forEach(function (c) { byId[c.id] = c; });
  var parts = [];
  if (categoryId && byId[categoryId]) { parts.push(byId[categoryId].name); }
  if (subcategoryId && byId[subcategoryId]) { parts.push(byId[subcategoryId].name); }
  return parts.join(' › ');
}

// The JSON the AI must return (structured output; every field required, nothing extra)
export var SUGGESTION_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Clear title a staff member would search for, max ~90 characters' },
    summary: { type: 'string', description: '2-4 plain sentences: what this teaches and when to use it' },
    category: { type: 'string', description: 'Exact name of an existing top-level category, or a short new one if none fits' },
    category_is_new: { type: 'boolean' },
    subcategory: { type: 'string', description: 'Existing subcategory name under that category, a short new one, or empty string' },
    tags: { type: 'array', items: { type: 'string' }, description: '4-10 short search tags' },
    audience: { type: 'array', items: { type: 'string' }, description: 'Who it is for, from the given list where possible' },
    level: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
    search_digest: { type: 'string', description: 'Up to ~400 words: the key topics, steps, terms, product names, forms and rules in the material, for search' },
    could_read_content: { type: 'boolean', description: 'true if the actual material was readable, false if only the name/note was available' }
  },
  required: ['title', 'summary', 'category', 'category_is_new', 'subcategory', 'tags', 'audience', 'level', 'search_digest', 'could_read_content'],
  additionalProperties: false
};

export var FILING_SYSTEM = 'You file training material for the staff training library of KTC International, a trading company that imports, stores '
  + 'and ships industrial goods (PVC, automotive leather, textiles, flooring, paper) through warehouses in Houston and Canada, '
  + 'with customs brokerage, logistics, accounting and an Egypt team. You read one piece of material and suggest how to file it. '
  + 'Rules: use an EXISTING category whenever one reasonably fits (match its name exactly); propose a new category only when none fits, '
  + 'and keep it short and general. Prefer an existing subcategory; a new subcategory is fine when it groups similar material; '
  + 'leave subcategory empty when the category alone is clear. Never invent facts that are not in the material. If you could not read '
  + 'the material itself (a video, a link, an unreadable file), say so with could_read_content=false and file it from the name and the note only. '
  + 'Write in plain English that a non-technical employee understands.';

// categories: live rows {id,name,parent_id}. meta: { fileName, mime, sizeBytes, kind, note, url, readable, readNote }
export function buildFilingText(categories, meta) {
  var m = meta || {};
  var tops = topCategories(categories);
  var lines = [];
  lines.push('Existing categories (category › subcategories):');
  if (!tops.length) { lines.push('(none yet)'); }
  tops.forEach(function (c) {
    var kids = childCategories(categories, c.id).map(function (k) { return k.name; });
    lines.push('- ' + c.name + (kids.length ? ' › ' + kids.join(' | ') : ''));
  });
  lines.push('');
  lines.push('Audience choices: ' + AUDIENCES.join(', ') + '.');
  lines.push('');
  lines.push('The material:');
  if (m.url) { lines.push('Link: ' + m.url); }
  if (m.fileName) { lines.push('File name: ' + m.fileName); }
  if (m.kind) { lines.push('Type: ' + m.kind + (m.mime ? ' (' + m.mime + ')' : '')); }
  if (m.sizeBytes) { lines.push('Size: ' + Math.round(m.sizeBytes / 1024) + ' KB'); }
  if (m.note) { lines.push('Note from the person who uploaded it: ' + cleanText(m.note, 2000)); }
  if (m.readNote) { lines.push(m.readNote); }
  lines.push('');
  lines.push('Suggest the filing.');
  return lines.join('\n');
}

// The AI's answer → what the screen shows and the server stores. Category names are matched to existing ones (case-insensitive).
// → { title, summary, category_id, new_category_name, subcategory_id, new_subcategory_name, tags, audience, level, search_digest, could_read_content }
export function normalizeSuggestion(raw, categories, fallbackTitle) {
  var r = raw && typeof raw === 'object' ? raw : {};
  var out = {
    title: cleanText(r.title, 300) || cleanText(fallbackTitle, 300) || 'Untitled',
    summary: cleanText(r.summary, 2000),
    category_id: null, new_category_name: null, subcategory_id: null, new_subcategory_name: null,
    tags: cleanList(r.tags, MAX_TAGS, 40),
    audience: cleanList(r.audience, 6, 60),
    level: LEVELS.indexOf(String(r.level || '').toLowerCase()) >= 0 ? String(r.level).toLowerCase() : null,
    search_digest: cleanText(r.search_digest, 6000),
    could_read_content: r.could_read_content === true
  };
  var catName = cleanText(r.category, 120);
  var subName = cleanText(r.subcategory, 120);
  var top = catName ? topCategories(categories).filter(function (c) { return sameName(c.name, catName); })[0] : null;
  if (top) { out.category_id = top.id; } else if (catName) { out.new_category_name = catName; }
  if (subName && !(top && sameName(subName, top.name))) {
    var sub = top ? childCategories(categories, top.id).filter(function (c) { return sameName(c.name, subName); })[0] : null;
    if (sub) { out.subcategory_id = sub.id; } else { out.new_subcategory_name = subName; }
  }
  return out;
}

// A person's edit of an item's filing → cleaned fields or an error. categories: all rows.
// input: { title, summary, category_id, new_category_name, subcategory_id, new_subcategory_name, tags, audience, level }
export function validateFiling(input, categories) {
  var x = input || {};
  var title = cleanText(x.title, 300);
  if (!title) { return { ok: false, error: 'A title is needed.' }; }
  var live = liveCategories(categories);
  var byId = {}; live.forEach(function (c) { byId[c.id] = c; });
  var catId = x.category_id || null;
  var newCat = catId ? null : (cleanText(x.new_category_name, 120) || null);
  if (catId && (!byId[catId] || byId[catId].parent_id)) { return { ok: false, error: 'That category is not in the library (it may have been archived) — pick another.' }; }
  if (!catId && !newCat) { return { ok: false, error: 'Pick a category (or type a new one).' }; }
  var subId = x.subcategory_id || null;
  var newSub = subId ? null : (cleanText(x.new_subcategory_name, 120) || null);
  if (subId && (!byId[subId] || !catId || byId[subId].parent_id !== catId)) { return { ok: false, error: 'That subcategory does not belong to the chosen category — pick it again.' }; }
  var level = x.level ? String(x.level).toLowerCase() : null;
  if (level && LEVELS.indexOf(level) < 0) { return { ok: false, error: 'Level must be Beginner, Intermediate or Advanced.' }; }
  return { ok: true, fields: {
    title: title, summary: cleanText(x.summary, 4000) || null,
    category_id: catId, new_category_name: newCat, subcategory_id: subId, new_subcategory_name: newSub,
    tags: cleanList(x.tags, MAX_TAGS, 40), audience: cleanList(x.audience, 8, 60), level: level
  } };
}

export function validCategoryName(name) {
  var n = cleanText(name, 200);
  if (!n) { return { ok: false, error: 'Type a name.' }; }
  if (n.length > 120) { return { ok: false, error: 'Keep the name under 120 characters.' }; }
  return { ok: true, name: n };
}

// lower-case text the server searches in (kept on the row)
export function buildSearchText(item, categories) {
  var it = item || {};
  var parts = [it.title, it.summary, (it.tags || []).join(' '), (it.audience || []).join(' '), it.level,
    categoryPath(categories, it.category_id, it.subcategory_id), it.file_name, it.link_url, it.note, it.content_text];
  var s = parts.filter(Boolean).join('\n').toLowerCase().replace(/\s+/g, ' ');
  return s.length > MAX_CONTENT_CHARS + 20000 ? s.substring(0, MAX_CONTENT_CHARS + 20000) : s;
}

// "Forklift  Safety" → ['forklift','safety'] (max 8 words, each 2+ characters; used as AND)
export function searchWords(q) {
  var words = String(q || '').toLowerCase().replace(/[%_\\,()"'*]/g, ' ').split(/\s+/).filter(function (w) { return w.length >= 2; });
  var out = []; words.forEach(function (w) { if (out.indexOf(w) < 0 && out.length < 8) { out.push(w); } });
  return out;
}
export function itemMatches(searchText, words) {
  var s = String(searchText || '');
  for (var i = 0; i < (words || []).length; i++) { if (s.indexOf(words[i]) < 0) { return false; } }
  return true;
}
// ~160 characters around the first word found in the content (shown under a search hit)
export function makeSnippet(content, words) {
  var c = String(content || ''); var lower = c.toLowerCase();
  for (var i = 0; i < (words || []).length; i++) {
    var at = lower.indexOf(words[i]);
    if (at >= 0) {
      var from = Math.max(0, at - 70); var to = Math.min(c.length, at + 90);
      return (from > 0 ? '…' : '') + c.substring(from, to).replace(/\s+/g, ' ').trim() + (to < c.length ? '…' : '');
    }
  }
  return '';
}

// counts per category / subcategory (live items only)
export function categoryCounts(items) {
  var out = { all: 0, none: 0 };
  (items || []).forEach(function (it) {
    if (it.archived_at) { return; }
    out.all++;
    if (!it.category_id) { out.none++; return; }
    out[it.category_id] = (out[it.category_id] || 0) + 1;
    if (it.subcategory_id) { out[it.subcategory_id] = (out[it.subcategory_id] || 0) + 1; }
  });
  return out;
}

export function formatBytes(n) {
  var b = Number(n || 0);
  if (!b) { return ''; }
  if (b < 1024 * 1024) { return Math.max(1, Math.round(b / 1024)) + ' KB'; }
  if (b < 1024 * 1024 * 1024) { return (b / 1024 / 1024).toFixed(1) + ' MB'; }
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// ---------- Training videos (Max, 30 Dec 2026: "videos ... sorted and filtered out and organized ... enough capacity") ----------
// All / Videos / Documents / Links. Audio counts with the videos (something to watch or listen to); every other file is a document.
export var KIND_FILTERS = [['all', 'All'], ['video', 'Videos'], ['doc', 'Documents'], ['link', 'Links']];
export function kindGroup(it) {
  if (!it) { return 'doc'; }
  if (it.kind === 'link') { return 'link'; }
  var k = fileKindOf(it.mime_type, it.file_name);
  return k === 'video' || k === 'audio' ? 'video' : 'doc';
}
export function kindCounts(items) {
  var out = { all: 0, video: 0, doc: 0, link: 0 };
  (items || []).forEach(function (it) { out.all++; out[kindGroup(it)]++; });
  return out;
}
export function byKind(items, kind) {
  if (!kind || kind === 'all') { return (items || []).slice(); }
  return (items || []).filter(function (it) { return kindGroup(it) === kind; });
}
export var SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['name', 'Name A to Z'], ['biggest', 'Biggest first']];
export function sortItems(items, how) {
  var list = (items || []).slice();
  function t(it) { var x = Date.parse(it.created_at || ''); return isFinite(x) ? x : 0; }
  function nm(it) { return String(it.title || it.file_name || '').toLowerCase(); }
  list.sort(function (a, b) {
    if (how === 'oldest') { return t(a) - t(b) || nm(a).localeCompare(nm(b)); }
    if (how === 'name') { return nm(a).localeCompare(nm(b)) || t(b) - t(a); }
    if (how === 'biggest') { return (Number(b.size_bytes) || 0) - (Number(a.size_bytes) || 0) || nm(a).localeCompare(nm(b)); }
    return t(b) - t(a) || nm(a).localeCompare(nm(b));
  });
  return list;
}
// The folder of an item = its subcategory, or its category when it has no subcategory. Unfiled items have none.
export function folderOf(it) {
  if (!it || !it.category_id) { return null; }
  return { category_id: it.category_id, subcategory_id: it.subcategory_id || null };
}
// The other live items in the same folder (a training file and its videos), videos first, then by name.
export function sameFolder(it, all) {
  var f = folderOf(it);
  if (!f) { return []; }
  var list = (all || []).filter(function (x) {
    return x && x.id !== it.id && x.category_id === f.category_id && (x.subcategory_id || null) === f.subcategory_id;
  });
  var rank = { video: 0, doc: 1, link: 2 };
  list.sort(function (a, b) { return rank[kindGroup(a)] - rank[kindGroup(b)] || String(a.title || '').toLowerCase().localeCompare(String(b.title || '').toLowerCase()); });
  return list;
}
// Before an upload: will this video play in a browser on Windows computers? probe = what the browser found when it tried
// ({ playable: true|false|null, seconds }), null = not tried. → a plain warning, or null when nothing is wrong.
export var VIDEO_FIX = 'Convert it to MP4 first (for example with the free HandBrake, preset "Fast 1080p30").';
export var IPHONE_FIX = 'Next time, on the iPhone: Settings → Camera → Formats → Most Compatible, and its videos play everywhere.';
export var STILL_UPLOAD = 'You can still upload it; whoever cannot play it can press Download.';
export function videoWarning(fileName, mime, probe) {
  var ext = (String(fileName || '').match(/\.([A-Za-z0-9]{1,5})$/) || [])[1];
  ext = ext ? ext.toLowerCase() : '';
  var m = String(mime || '').toLowerCase();
  if (fileKindOf(m, fileName) !== 'video') { return null; }
  if (/^(avi|mkv|wmv|flv|mpg|mpeg|3gp)$/.test(ext) || /x-msvideo|x-matroska|x-ms-wmv|x-flv/.test(m)) {
    return fileName + ' (' + ext.toUpperCase() + ') will not play inside the Hub on most computers and phones. ' + VIDEO_FIX + ' ' + STILL_UPLOAD;
  }
  if (probe && probe.playable === false) {
    var iphone = ext === 'mov' || ext === 'hevc';
    return fileName + (iphone ? ' looks like an iPhone video (HEVC), which' : ', which') + ' does not play in this browser — it will not play for many people on Windows computers either. ' + VIDEO_FIX + (iphone ? ' ' + IPHONE_FIX : '') + ' ' + STILL_UPLOAD;
  }
  return null;
}
export function minutesLabel(seconds) {
  var s = Number(seconds);
  if (!isFinite(s) || s <= 0) { return ''; }
  if (s < 60) { return Math.round(s) + ' sec'; }
  var m = Math.round(s / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}
// For the super admin: how much room the files take. storage = the server's numbers (null when they could not be read).
export function storageLine(storage) {
  if (!storage || storage.training_bytes == null) { return ''; }
  var gb = function (b) { return formatBytes(b) || '0 MB'; };
  var used = Number(storage.training_bytes || 0) + Number(storage.vault_bytes || 0);
  return 'Room for files: Training library ' + gb(storage.training_bytes) + ' (' + (storage.training_files || 0) + ' files)'
    + (storage.vault_bytes != null ? ' · Vault ' + gb(storage.vault_bytes) : '')
    + ' · together ' + gb(used) + ' of the ' + Math.round(Number(storage.plan_bytes || 0) / 1024 / 1024 / 1024) + ' GB your Supabase plan includes'
    + ' (bills, bank statements and ticket files come on top; Supabase → Usage shows the exact total).';
}
