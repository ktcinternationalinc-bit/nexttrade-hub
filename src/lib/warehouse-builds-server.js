// 13 Dec 2026 (Max: "Yes, build it") — server half of the Change Schedule's warehouse build lists. Reads each warehouse copy's
// version history from its read-only GET /api/hub-feed/versions (secret token, same address rules as every warehouse feed),
// falls back to the snapshot in release-management/warehouse-builds-snapshot.json when a copy cannot be read (and says so),
// then works out On live now / Moved to live / Waiting on staging with warehouse-builds.js. Reads only. SWC-safe: var + concat.
//
// Which copy is read with which Vercel setting:
//   live         NEXTRADE_FEED_URL + NEXTRADE_FEED_TOKEN (+ NEXTRADE_FEED_ALLOW_LIVE=yes) — the settings the Orders report already uses;
//   fix staging  NEXTRADE_STAGING_VERSIONS_URL + NEXTRADE_STAGING_VERSIONS_TOKEN — optional, only a nextrade-staging.com address.
// If NEXTRADE_FEED_URL points at staging (a preview build), that copy is shown as staging and live comes from the snapshot.
import { warehouseFeedConfig } from './warehouse-feed-config';
import { normaliseVersions, compareCopies, versionsUrl } from './warehouse-builds';
import snapshot from '../../release-management/warehouse-builds-snapshot.json';

var TIMEOUT_MS = 8000;

export function liveVersionsConfig(env) {
  var c = warehouseFeedConfig(env || {});
  if (c.error) { return { error: c.error }; }
  if (c.source !== 'nextrade-live') { return { error: 'The Hub’s warehouse feed points at fix staging, not live.', staging: c }; }
  return c;
}

export function stagingVersionsConfig(env) {
  var e = env || {};
  var url = String(e.NEXTRADE_STAGING_VERSIONS_URL || '').trim();
  var tok = String(e.NEXTRADE_STAGING_VERSIONS_TOKEN || '').trim();
  if (!url && !tok) { return { error: 'Fix staging is not connected yet (NEXTRADE_STAGING_VERSIONS_URL / NEXTRADE_STAGING_VERSIONS_TOKEN in Vercel).', off: true }; }
  if (!url || !tok) { return { error: 'NEXTRADE_STAGING_VERSIONS_URL and NEXTRADE_STAGING_VERSIONS_TOKEN must both be set — nothing was sent.' }; }
  var c = warehouseFeedConfig({ NEXTRADE_FEED_URL: url, NEXTRADE_FEED_TOKEN: tok });
  if (c.error) { return { error: c.error.replace(/NEXTRADE_FEED_URL/g, 'NEXTRADE_STAGING_VERSIONS_URL').replace(/NEXTRADE_FEED_TOKEN/g, 'NEXTRADE_STAGING_VERSIONS_TOKEN') }; }
  if (c.source !== 'nextrade-staging') { return { error: 'NEXTRADE_STAGING_VERSIONS_URL must be a fix-staging address (nextrade-staging.com) — nothing was sent.' }; }
  return c;
}

// one copy -> { ok, versions } or { ok:false, error }. fetchImpl is the test's stand-in for fetch.
export async function readCopy(cfg, expectSource, fetchImpl) {
  var f = fetchImpl || fetch;
  var url = '';
  try { url = versionsUrl(cfg.url); } catch (eU) { return { ok: false, error: 'The warehouse address is not a web address.' }; }
  var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : null;
  try {
    // redirect 'manual': the secret is never carried to another address
    var r = await f(url, { method: 'GET', cache: 'no-store', redirect: 'manual', headers: { 'X-Hub-Feed-Token': cfg.token, Accept: 'application/json' }, signal: ctl ? ctl.signal : undefined });
    if (r.status === 404) { return { ok: false, error: 'The versions feed is not installed on this copy yet.' }; }
    if (r.status === 401) { return { ok: false, error: 'The copy refused the Hub’s key (401).' }; }
    if (r.status !== 200) { return { ok: false, error: 'The copy answered ' + r.status + '.' }; }
    var j = null;
    try { j = await r.json(); } catch (eJ) { return { ok: false, error: 'The copy did not answer with JSON.' }; }
    return normaliseVersions(j, expectSource);
  } catch (e) {
    return { ok: false, error: (e && e.name === 'AbortError') ? 'The copy did not answer within ' + (TIMEOUT_MS / 1000) + ' seconds.' : 'The copy could not be reached.' };
  } finally { if (timer) { clearTimeout(timer); } }
}

function fromSnapshot(which, why) {
  var s = snapshot && snapshot[which];
  var versions = s && Array.isArray(s.versions) ? s.versions : [];
  return { from: 'snapshot', why: why, takenAt: (snapshot && snapshot.takenAt) || '', versions: versions };
}

function copyView(c) {
  var v = c.versions || [];
  return { from: c.from, why: c.why || '', takenAt: c.takenAt || '', current: v[0] ? v[0].build : '', installed: v[0] ? v[0].date : '', title: v[0] ? v[0].title : '', count: v.length };
}

export async function readWarehouseBuilds(env, fetchImpl) {
  var lc = liveVersionsConfig(env);
  var sc = stagingVersionsConfig(env);
  if (lc.error && lc.staging && sc.error) { sc = lc.staging; }
  var liveP = lc.error ? Promise.resolve({ ok: false, error: lc.error }) : readCopy(lc, 'nextrade-live', fetchImpl);
  var stagingP = sc.error ? Promise.resolve({ ok: false, error: sc.error }) : readCopy(sc, 'nextrade-staging', fetchImpl);
  var got = await Promise.all([liveP, stagingP]);
  var live = got[0].ok ? { from: 'feed', versions: got[0].versions } : fromSnapshot('live', got[0].error);
  var staging = got[1].ok ? { from: 'feed', versions: got[1].versions } : fromSnapshot('staging', got[1].error);
  var cmp = compareCopies(live.versions, staging.versions, { compareFrom: snapshot && snapshot.compareFrom, foldedInto: snapshot && snapshot.foldedInto });
  return {
    ok: true,
    live: copyView(live),
    staging: copyView(staging),
    liveHistory: live.versions.map(function (v) { return { build: v.build, date: v.date, title: v.title, commit: v.commit, adds: v.adds || [] }; }),
    moved: cmp.moved,
    waiting: cmp.waiting,
    waitingCount: cmp.waitingCount,
    liveOnly: cmp.liveOnly,
    skipped: cmp.skipped,
    compareFrom: cmp.compareFrom
  };
}
