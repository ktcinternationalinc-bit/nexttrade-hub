// 13 Dec 2026 (Max: "the change management on the hub for the NT warehouse system ... is just stale" — "Yes, build it").
// The Change Schedule now reads each warehouse copy's OWN version history (build-info.php, through the read-only
// GET /api/hub-feed/versions of that copy) and works out three lists by itself:
//   • On live now      — the live copy's current build and its history;
//   • Moved to live    — fix-staging builds that reached live, with the day they went;
//   • Waiting on staging — fix-staging builds that are not on live, grouped by name (bonded-obsoletes, order-stages, …).
// Pure functions only (no network, no 'use client'); the server half is warehouse-builds-server.js. SWC-safe: var + concat.
//
// How a staging build counts as "on live" (first rule that fits wins; the reason is shown on screen):
//   1. live has the same build name (a bare letter name like 2026.12.03-e also needs the same commit text);
//   2. a bare letter name whose commit text equals a live build's commit text (same change, other name);
//   3. a live build's note names it ("cbp-grand-total + cbp-grand-total-b + cbp-finalize-a");
//   4. live has a later letter of the same name (live grade-trends-c holds staging grade-trends and grade-trends-b);
//   5. the hand list foldedInto says which live build carried it (only for moves neither side's note names).

var LIMITS = { build: 120, title: 300, commit: 300, add: 600, adds: 20, versions: 500 };
var DAY = /^\d{4}-\d{2}-\d{2}$/;

function str(v, max) { if (v === null || v === undefined) { return ''; } var s = String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim(); return s.length > max ? s.substring(0, max) : s; }

// one copy's answer -> { ok, versions } or { ok:false, error }. expectSource: 'nextrade-live' / 'nextrade-staging'.
export function normaliseVersions(ans, expectSource) {
  if (!ans || typeof ans !== 'object' || ans.ok !== true || !Array.isArray(ans.versions)) { return { ok: false, error: 'The warehouse answered, but not with a version list.' }; }
  var src = typeof ans.source === 'string' ? ans.source.trim() : '';
  if (!src) { return { ok: false, error: 'The warehouse did not say which copy it is — refused.' }; }
  if (expectSource && src !== expectSource) { return { ok: false, error: 'The answer says it is ' + src + ', the Hub expected ' + expectSource + ' — refused.' }; }
  var out = [];
  ans.versions.slice(0, LIMITS.versions).forEach(function (v) {
    if (!v || typeof v !== 'object') { return; }
    var build = str(v.build, LIMITS.build); if (!build) { return; }
    var date = str(v.date, 10); if (!DAY.test(date)) { date = ''; }
    var adds = Array.isArray(v.adds) ? v.adds.slice(0, LIMITS.adds).map(function (a) { return str(a, LIMITS.add); }).filter(Boolean) : [];
    out.push({ build: build, date: date, title: str(v.title, LIMITS.title), commit: str(v.commit, LIMITS.commit), adds: adds });
  });
  if (!out.length) { return { ok: false, error: 'The warehouse version list is empty.' }; }
  return { ok: true, source: src, versions: out };
}

// "2026.12.13-cbp-as-of-b" -> { short: 'cbp-as-of-b', family: 'cbp-as-of', letter: 'b', generic: false }
export function parseBuild(build) {
  var b = String(build || '').trim();
  var m = /^\d{4}\.\d{2}\.\d{2}-(.+)$/.exec(b);
  var short = (m ? m[1] : b).toLowerCase();
  var generic = /^[a-z]\d{0,2}$/.test(short);
  var family = short; var letter = '';
  if (!generic) { var f = /^(.+)-([a-z]\d{0,2})$/.exec(short); if (f) { family = f[1]; letter = f[2]; } }
  return { build: b, short: short, family: generic ? '' : family, letter: generic ? short : letter, generic: generic };
}

// '' < a < b < … < e < e2 < … < e11 < f
export function letterRank(letter) {
  var m = /^([a-z])(\d{0,2})$/.exec(String(letter || ''));
  if (!m) { return 0; }
  return (m[1].charCodeAt(0) - 96) * 100 + (m[2] ? Number(m[2]) : 0);
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// a name as a whole word: not glued to letters, digits or another "-word" on either side
function namesIt(text, name) {
  if (!text || !name) { return false; }
  return new RegExp('(^|[^a-z0-9-])' + escapeRe(name) + '($|[^a-z0-9-])', 'i').test(text) ||
    new RegExp('(^|[^a-z0-9.-])\\d{4}\\.\\d{2}\\.\\d{2}-' + escapeRe(name) + '($|[^a-z0-9-])', 'i').test(text);
}

function sameCommit(a, b) { var x = String(a || '').trim().toLowerCase(); return !!x && x === String(b || '').trim().toLowerCase(); }
// the builds a live note says it CARRIES are listed before the first "(" — "cbp-grand-total + cbp-grand-total-b + cbp-finalize-a (Claude, …
// InventoryController without the bonded-obsoletes blocks)": the words in brackets describe, they never count as carried.
export function carriedPart(commit) { var c = String(commit || ''); var i = c.indexOf('('); return (i >= 0 ? c.substring(0, i) : c).trim(); }
// a live note that says only part of the staging work moved
var PART = /(^|[^a-z])(only|without|except|minus|partial|part of)([^a-z]|$)/i;
export function movedInPart(liveCommit) { return PART.test(String(liveCommit || '')); }

// Where (if anywhere) a staging build is on live. liveOldestFirst: live versions, oldest first.
export function findOnLive(sv, liveOldestFirst, foldedInto) {
  var p = parseBuild(sv.build);
  var i, lv, lp;
  for (i = 0; i < liveOldestFirst.length; i++) {
    lv = liveOldestFirst[i];
    if (lv.build === sv.build && (!p.generic || sameCommit(lv.commit, sv.commit))) { return hitOf(lv, 'same build'); }
  }
  if (p.generic && sv.commit) {
    for (i = 0; i < liveOldestFirst.length; i++) { lv = liveOldestFirst[i]; if (sameCommit(lv.commit, sv.commit)) { return hitOf(lv, 'same change, named ' + lv.build + ' on live'); } }
  }
  if (!p.generic) {
    for (i = 0; i < liveOldestFirst.length; i++) { lv = liveOldestFirst[i]; if (lv.build !== sv.build && namesIt(carriedPart(lv.commit), p.short)) { return hitOf(lv, 'named in live build ' + lv.build); } }
    var rank = letterRank(p.letter);
    for (i = 0; i < liveOldestFirst.length; i++) {
      lv = liveOldestFirst[i]; lp = parseBuild(lv.build);
      if (!lp.generic && lp.family === p.family && letterRank(lp.letter) >= rank && lv.build !== sv.build) { return hitOf(lv, 'inside later live build ' + lv.build); }
    }
  }
  var hand = foldedInto && Object.prototype.hasOwnProperty.call(foldedInto, sv.build) ? String(foldedInto[sv.build] || '') : '';
  if (hand) {
    for (i = 0; i < liveOldestFirst.length; i++) { lv = liveOldestFirst[i]; if (lv.build === hand) { return hitOf(lv, 'inside live build ' + lv.build + ' (marked by hand)'); } }
  }
  return null;
}
function hitOf(lv, how) { return { live: lv, how: how, note: movedInPart(lv.commit) ? 'moved in part — live note: ' + lv.commit : '' }; }

// live, staging: normalised version lists (newest first, as each copy keeps them). opts: { compareFrom, foldedInto }
export function compareCopies(live, staging, opts) {
  var o = opts || {};
  var from = DAY.test(String(o.compareFrom || '')) ? o.compareFrom : '';
  var liveList = Array.isArray(live) ? live : [];
  var stagingList = Array.isArray(staging) ? staging : [];
  var liveOldest = liveList.slice().reverse();
  var moved = []; var waiting = []; var skipped = 0; var usedLive = {};
  stagingList.forEach(function (sv) {
    if (from && (!sv.date || sv.date < from)) { skipped++; return; }
    var hit = findOnLive(sv, liveOldest, o.foldedInto);
    if (hit) {
      usedLive[hit.live.build] = true;
      moved.push({ build: sv.build, date: sv.date, title: sv.title, liveBuild: hit.live.build, liveDate: hit.live.date, how: hit.how, note: hit.note });
    } else {
      waiting.push({ build: sv.build, date: sv.date, title: sv.title, commit: sv.commit });
    }
  });
  moved.sort(function (a, b) { return (b.liveDate || '').localeCompare(a.liveDate || '') || (b.date || '').localeCompare(a.date || ''); });
  // waiting, grouped by name (bonded-obsoletes-b … -e11 = one group), newest group first
  var groups = []; var byFamily = {};
  waiting.forEach(function (w) {
    var p = parseBuild(w.build); var key = p.generic ? w.build : p.family;
    if (!byFamily[key]) { byFamily[key] = { name: p.generic ? (w.title || w.build) : p.family, builds: [] }; groups.push(byFamily[key]); }
    byFamily[key].builds.push(w);
  });
  groups.forEach(function (g) {
    g.count = g.builds.length; g.newest = g.builds[0]; g.oldest = g.builds[g.builds.length - 1];
  });
  groups.sort(function (a, b) { return (b.newest.date || '').localeCompare(a.newest.date || ''); });
  // live builds fix staging does not have at all (changes made on live only)
  var stagingIds = {}; stagingList.forEach(function (sv) { stagingIds[sv.build] = sv; });
  var liveOnly = liveList.filter(function (lv) {
    if (from && (!lv.date || lv.date < from)) { return false; }
    if (usedLive[lv.build]) { return false; }
    var s = stagingIds[lv.build];
    if (s && (!parseBuild(lv.build).generic || sameCommit(s.commit, lv.commit))) { return false; }
    return true;
  }).map(function (lv) { return { build: lv.build, date: lv.date, title: lv.title }; });
  return { moved: moved, waiting: groups, waitingCount: waiting.length, liveOnly: liveOnly, skipped: skipped, compareFrom: from };
}

// "…/api/hub-feed/shipping" (or "…/api/hub-feed") -> "…/api/hub-feed/versions"
export function versionsUrl(feedUrl) {
  var u = new URL(feedUrl); u.search = ''; u.hash = '';
  u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/(shipping|grade-flow|receipts|versions)$/, '') + '/versions';
  return u.toString();
}
