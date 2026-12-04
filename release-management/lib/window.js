'use strict';
// Maintenance window for Warehouse database releases (Max, 4 Dec 2026).
// A super admin asks to OPEN the window for one approved database request; the office worker pauses the
// live Warehouse (Laravel maintenance mode) and writes the one-hour permit the release program checks.
// The release then runs on the worker's next poll and LEAVES the Warehouse paused. A super admin checks it
// and asks to CLOSE (reopen the Warehouse); the worker brings it back up and records the live checks.
// History is append-only (table release_windows). This file only reads it and builds the worker's steps.
var selection = require('./selection');

var APP = '/home/nextueoa/public_html';
var MAINT = '/home/nextueoa/code-backups/warehouse-maintenance';
var LOCK = '/home/nextueoa/code-backups/.release-lock';
var PERMIT_MINUTES = 55;                 // the release program refuses a permit longer than 60 minutes
var REQUEST_ACTIONS = ['open', 'close'];
var RESULT_FOR = { open: ['opened', 'open_failed'], close: ['closed', 'close_failed'] };

function num(v) { var n = Number(v); return Number.isSafeInteger(n) ? n : null; }

// The single current window, from the full history in id order.
// phase: idle | opening (asked, worker not done) | open (Warehouse paused) | closing (reopen asked)
function windowState(rows) {
  var list = (rows || []).filter(Boolean).slice().sort(function (a, b) { return Number(a.id) - Number(b.id); });
  var s = { phase: 'idle', openId: null, closeId: null, requestId: null, requestedAt: '', requestedBy: '', openedAt: '', expiresAt: '',
    closedAt: '', problem: '', lastClosed: null, head: 0 };
  for (var i = 0; i < list.length; i++) {
    var r = list[i]; var d = r.detail || {};
    s.head = Math.max(s.head, Number(r.id) || 0);
    if (r.action === 'open' && s.phase === 'idle') {
      s.phase = 'opening'; s.openId = num(r.id); s.closeId = null; s.requestId = num(r.request_id); s.requestedAt = String(r.created_at || '');
      s.requestedBy = String(r.signed_by_name || ''); s.openedAt = ''; s.expiresAt = ''; s.problem = '';
    } else if (r.action === 'opened' && s.phase === 'opening' && num(r.ref_id) === s.openId) {
      s.phase = 'open'; s.openedAt = String(r.created_at || ''); s.expiresAt = String(d.expiresAt || '');
    } else if (r.action === 'open_failed' && s.phase === 'opening' && num(r.ref_id) === s.openId) {
      s.problem = String(d.note || 'The maintenance window could not be opened.');
      // If the Warehouse could not be brought back up after a half-open, it stays "open" so the Reopen button shows.
      if (d.warehouseDown === true) { s.phase = 'open'; s.openedAt = String(r.created_at || ''); }
      else { s.lastClosed = { requestId: s.requestId, at: String(r.created_at || ''), note: s.problem, failed: true }; s.phase = 'idle'; s.openId = null; s.requestId = null; }
    } else if (r.action === 'close' && s.phase === 'open') {
      s.phase = 'closing'; s.closeId = num(r.id);
    } else if (r.action === 'closed' && s.phase === 'closing' && num(r.ref_id) === s.closeId) {
      s.lastClosed = { requestId: s.requestId, at: String(r.created_at || ''), note: String(d.note || ''), checks: d.checks || null };
      s.phase = 'idle'; s.openId = null; s.closeId = null; s.requestId = null; s.problem = '';
    } else if (r.action === 'close_failed' && s.phase === 'closing' && num(r.ref_id) === s.closeId) {
      s.phase = 'open'; s.closeId = null; s.problem = String(d.note || 'The Warehouse could not be reopened.');
    }
  }
  return s;
}

// What the worker must do now, if anything: { kind: 'open' | 'close', rowId, requestId } or null.
function pendingWork(state) {
  if (state.phase === 'opening') return { kind: 'open', rowId: state.openId, requestId: state.requestId };
  if (state.phase === 'closing') return { kind: 'close', rowId: state.closeId, requestId: state.requestId };
  return null;
}

// Is this worker result allowed for the current state? (Hub checks it before saving.)
function resultAllowed(state, refId, action) {
  var work = pendingWork(state);
  return !!(work && work.rowId === num(refId) && RESULT_FOR[work.kind].indexOf(action) >= 0);
}

// The request row (release_signoffs) the window is for must be the latest approved database release.
function requestProblem(requestRow, historyRows) {
  if (!requestRow || requestRow.action !== 'go' || requestRow.scope !== 'warehouse') return 'Only an approved Warehouse release can get a maintenance window.';
  if ((requestRow.detail || {}).execution !== 'warehouse-worker-v1') return 'This request is not handled by the office worker.';
  var item = (requestRow.detail || {}).candidate;
  if (!selection.isSchemaRelease(item)) return 'This change does not need a maintenance window.';
  if (!item.manifest || typeof item.manifest.sha !== 'string' || !/^[0-9a-f]{40}$/.test(item.manifest.sha)) return 'The approved build is unreadable.';
  var latest = (historyRows || []).filter(function (r) { return r && r.item_id === requestRow.item_id; })
    .reduce(function (m, r) { return Math.max(m, Number(r.id) || 0); }, 0);
  if (latest !== Number(requestRow.id)) return 'This request was replaced, withdrawn or already finished. Refresh the page.';
  return '';
}

function permitFor(requestRow, now) {
  var t = (now || new Date()).getTime();
  return { requestId: Number(requestRow.id), build: requestRow.detail.candidate.manifest.sha, phase: 'writers-paused',
    expiresAt: new Date(t + PERMIT_MINUTES * 60000).toISOString(), openedBy: 'office release worker' };
}

// Shell steps (run over the office SSH key on the live server). Fixed paths; the only variable parts are a
// request number and a base64 permit, both checked here.
function openCommands(requestRow, now) {
  var id = num(requestRow.id); if (!id || id < 1) throw new Error('Invalid request number.');
  var permit = permitFor(requestRow, now);
  var b64 = Buffer.from(JSON.stringify(permit)).toString('base64');
  if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Error('Invalid permit.');
  var file = MAINT + '/request-' + id + '.json';
  var stamp = new Date((now || new Date()).getTime()).toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return {
    permit: permit,
    check: "cd '" + APP + "' && test -f artisan && test ! -e '" + LOCK + "'",
    down: "cd '" + APP + "' && /usr/local/bin/php artisan down --retry=60",
    // an older permit for the same request is moved aside, never overwritten or deleted
    write: "umask 077 && mkdir -p '" + MAINT + "' && { if [ -e '" + file + "' ]; then mv '" + file + "' '" + MAINT + '/request-' + id + '.superseded-' + stamp + ".json'; fi; } && " +
      "printf '%s' '" + b64 + "' | base64 -d > '" + file + ".tmp' && chmod 600 '" + file + ".tmp' && mv '" + file + ".tmp' '" + file + "'",
    up: "cd '" + APP + "' && /usr/local/bin/php artisan up"
  };
}

function closeCommands(requestId, now) {
  var id = num(requestId); if (!id || id < 1) throw new Error('Invalid request number.');
  var file = MAINT + '/request-' + id + '.json';
  var stamp = new Date((now || new Date()).getTime()).toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return {
    check: "cd '" + APP + "' && test -f artisan && test ! -e '" + LOCK + "'",
    up: "cd '" + APP + "' && /usr/local/bin/php artisan up",
    isUp: "test ! -e '" + APP + "/storage/framework/down'",
    retire: "if [ -e '" + file + "' ]; then mv '" + file + "' '" + MAINT + '/request-' + id + '.completed-' + stamp + ".json'; fi",
    verify: "cd '" + APP + "' && /usr/local/bin/php tools/verify-build.php 2>&1 | head -4"
  };
}

module.exports = { windowState: windowState, pendingWork: pendingWork, resultAllowed: resultAllowed, requestProblem: requestProblem,
  permitFor: permitFor, openCommands: openCommands, closeCommands: closeCommands, PERMIT_MINUTES: PERMIT_MINUTES,
  REQUEST_ACTIONS: REQUEST_ACTIONS, RESULT_FOR: RESULT_FOR };
