'use strict';
// Office worker: open or close the Warehouse maintenance window a super admin asked for on the Change Schedule
// (Max, 4 Dec 2026). Opening = Laravel maintenance mode + the one-hour permit the database release checks.
// Closing = maintenance off, permit retired (moved aside, never deleted), then live checks recorded.
// Every outcome is written back as its own history row; a failure never leaves the screen guessing.
const win = require('../lib/window');
const { schemaWindow } = require('./schema-worker');

function run(runner, cmd) { const r = runner.run(cmd) || {}; return { code: typeof r.code === 'number' ? r.code : 1, out: String(r.out || '').trim() }; }
function short(text) { return String(text || '').replace(/\s+/g, ' ').slice(0, 300); }

async function record(db, refId, action, detail) {
  const r = await db.windowResult(refId, action, detail);
  if (r && r.error) throw new Error('The window result was not saved: ' + r.error.message);
  return { kind: action === 'opened' || action === 'open_failed' ? 'open' : 'close', action };
}

function bringBackUp(runner, cmds) {
  run(runner, cmds.up);
  return run(runner, "test ! -e '/home/nextueoa/public_html/storage/framework/down'").code === 0;
}

async function openWindow(db, config, runner, work, info) {
  const history = await db.history();
  const request = history.find(row => Number(row.id) === Number(work.requestId));
  const problem = win.requestProblem(request, history);
  if (problem) return record(db, work.rowId, 'open_failed', { note: problem + ' The Warehouse was not paused.', warehouseDown: false });
  if (info.paused) return record(db, work.rowId, 'open_failed', { note: 'Warehouse releases are stopped (stop switch). The Warehouse was not paused.', warehouseDown: false });
  if (info.running) return record(db, work.rowId, 'open_failed', { note: 'Another release is running. The Warehouse was not paused; ask again when it finishes.', warehouseDown: false });
  const cmds = win.openCommands(request, new Date());
  const check = run(runner, cmds.check);
  if (check.code !== 0) return record(db, work.rowId, 'open_failed', { note: 'The live server has a release lock in place or the app folder could not be found. The Warehouse was not paused.', warehouseDown: false });
  const down = run(runner, cmds.down);
  if (down.code !== 0) {
    const up = bringBackUp(runner, cmds);
    return record(db, work.rowId, 'open_failed', { note: 'The Warehouse could not be put into maintenance mode: ' + short(down.out), warehouseDown: !up });
  }
  const write = run(runner, cmds.write);
  const permitOk = write.code === 0 && schemaWindow(request.detail.candidate, Number(request.id), config, runner);
  if (!permitOk) {
    const up = bringBackUp(runner, cmds);
    return record(db, work.rowId, 'open_failed', { note: 'The maintenance permit could not be written or did not pass the release program check. ' +
      (up ? 'The Warehouse was reopened.' : 'The Warehouse is STILL PAUSED: press Reopen warehouse.'), warehouseDown: !up });
  }
  return record(db, work.rowId, 'opened', { expiresAt: cmds.permit.expiresAt, build: cmds.permit.build,
    note: 'Warehouse paused (maintenance mode). Permit for request ' + request.id + ' valid until ' + cmds.permit.expiresAt + '. The release starts on the worker\'s next check.' });
}

async function closeWindow(db, config, runner, work, info) {
  if (info.running) return { kind: 'close', action: 'waiting', note: 'A release is still running; the Warehouse is reopened after it finishes.' };
  const cmds = win.closeCommands(work.requestId, new Date());
  const check = run(runner, cmds.check);
  if (check.code !== 0) return record(db, work.rowId, 'close_failed', { note: 'The live server has a release lock in place (or the app folder is missing). The Warehouse stays paused until a person checks the server.' });
  const up = run(runner, cmds.up);
  if (up.code !== 0 || run(runner, cmds.isUp).code !== 0) return record(db, work.rowId, 'close_failed', { note: 'The Warehouse could not be taken out of maintenance mode: ' + short(up.out) });
  const retire = run(runner, cmds.retire);
  const verify = run(runner, cmds.verify);
  let http = 0;
  try { http = Number(runner.status(config.live.checkUrl)) || 0; } catch { http = 0; }
  const pass = /ALL \d+ FILES MATCH/.test(verify.out);
  return record(db, work.rowId, 'closed', {
    note: 'Warehouse reopened. Build check: ' + (pass ? 'all files match' : 'NEEDS A LOOK') + '; site answered ' + (http || 'nothing') + '.' +
      (retire.code === 0 ? '' : ' The permit file could not be moved aside; a person should check the maintenance folder.'),
    checks: { verify: short(verify.out), http, buildMatches: pass }
  });
}

// One step per poll at most. Returns null when there is nothing to do (or the window table is not installed).
async function handleWindow(db, config, runner) {
  let info;
  try { info = await db.windows(); } catch (err) { return { kind: 'none', action: 'unavailable', note: err.message }; }
  if (!info || info.installed === false) return null;
  const work = win.pendingWork(win.windowState(info.rows));
  if (!work) return null;
  return work.kind === 'open' ? openWindow(db, config, runner, work, info) : closeWindow(db, config, runner, work, info);
}

module.exports = { handleWindow, openWindow, closeWindow };
