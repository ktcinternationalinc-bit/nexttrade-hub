const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { transform } = require('sucrase');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.join(__dirname, '..');
const deps = process.env.TEST_DEPS || path.join(root, 'node_modules');
const code = transform(fs.readFileSync(path.join(root, 'src/components/ChangeScheduleTab.jsx'), 'utf8'), { transforms: ['jsx', 'imports'] }).code;
// Maintenance window buttons (Max, 4 Dec 2026) live in their own component file.
const windowCode = transform(fs.readFileSync(path.join(root, 'src/components/MaintenanceWindowBar.jsx'), 'utf8'), { transforms: ['jsx', 'imports'] }).code;
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const width of [1440, 390]) {
      for (const manager of [true, false]) {
        const page = await browser.newPage({ viewport: { width, height: 1000 } });
        const errors = []; page.on('pageerror', e => errors.push(e.message));
        await page.route('**/*', r => r.abort());
        await page.setContent('<div role="banner" aria-label="App header" style="height:66px;position:sticky;top:0"></div><div id="root"></div>');
        await page.addScriptTag({ path: path.join(deps, 'react/umd/react.development.js') });
        await page.addScriptTag({ path: path.join(deps, 'react-dom/umd/react-dom.development.js') });
        await page.evaluate(({ code, windowCode, manager }) => {
          const items = ['One', 'Two', 'Three', 'Blocked'].map((name, i) => ({ id: 'fix-' + i, title: name, needsMax: true, manifest: { sha: 'a'.repeat(40), files: [{ path: 'resources/views/' + name + '.blade.php' }] } }));
          items[1].dependsOn = ['fix-0'];
          items[1].manifest.files = items[0].manifest.files;
          items[2].dependsOn = ['fix-0'];
          const signoffs = Object.fromEntries(items.map((it, i) => [it.id, { head: 0, manifestDigest: 'b'.repeat(64), where: 'staging', canGo: manager && i < 3, canRollback: false, why: i === 3 ? 'Staging QA missing' : '' }]));
          items.push({ id: 'rolls', title: 'Rolls split', dataChange: true, dependsOn: ['fix-0'] });
          signoffs.rolls = { where: 'staging', canGo: false, verificationDependency: 'fix-0', why: 'Waiting for production verification of One.' };
          const data = { ok: true, items, signoffs, canSign: manager, workerOnline: false, worker: { enabled: false, last_seen: '2026-11-24T12:49:07Z' }, executionReady: true, history: [],
            warehouseVersion: { versions: [], reason: 'Production verification pending' } };
          window.releaseData = data;
          window.releaseReads = 0;
          window.delayNextReleaseRead = 0;
          window.posts = [];
          window.fetch = async (url, opts) => ({ json: async () => {
            if (opts?.method === 'POST') {
              const body = JSON.parse(opts.body);
              window.posts.push(body);
              if (url === '/api/releases/window') return { ok: true, note: 'Asked.' };
              if (url === '/api/releases/review') {
                const passed = body.item_ids.every(id => signoffs[id].canGo);
                const results = items.filter(it => body.item_ids.includes(it.id)).map(it => ({ id: it.id, sha: it.manifest.sha, files: it.manifest.files.map(file => file.path), steps: [], note: signoffs[it.id].why }));
                return { ok: true, passed, results, receipt: passed ? 'review-fixture' : null,
                  heads: Object.fromEntries(body.item_ids.map(id => [id, 0])),
                  builds: Object.fromEntries(body.item_ids.map(id => [id, 'a'.repeat(40)])),
                  digests: Object.fromEntries(body.item_ids.map(id => [id, 'b'.repeat(64)])) };
              }
              body.item_ids.forEach((id, i) => { Object.assign(signoffs[id], { kind: 'go', head: i + 1, requestId: i + 1,
                at: '2026-11-24T13:12:14Z', by: 'Max', sha: 'a'.repeat(40), canGo: false, canWithdraw: true }); });
              return { ok: true, requests: body.item_ids.map((id, i) => ({ id: i + 1, item_id: id })),
                note: 'Queued for execution, not yet deployed.' };
            }
            window.releaseReads++;
            const snapshot = structuredClone(data);
            const delay = window.delayNextReleaseRead;
            window.delayNextReleaseRead = 0;
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            return snapshot;
          } });
          const mod = { exports: {} };
          const fakeRequire = id => {
            if (id === 'react') return React;
            if (id === './ReleasePauseBar') return () => null;
            if (id === './MaintenanceWindowBar') { const m = { exports: {} }; new Function('require', 'module', 'exports', windowCode)(fakeRequire, m, m.exports); return m.exports; }
            return { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test' } } }) } } };
          };
          new Function('require', 'module', 'exports', code)(fakeRequire, mod, mod.exports);
          ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(mod.exports.default));
        }, { code, windowCode, manager });
        await page.getByRole('heading', { name: 'One', exact: true }).waitFor();
        if (manager) {
          const toolbar = page.getByRole('group', { name: 'Selected Warehouse changes' });
          const reviewButton = toolbar.getByRole('button', { name: 'Review selected deployments', exact: true });
          assert.equal(await page.getByRole('button', { name: 'Review deployment', exact: true }).count(), 0);
          assert.ok(await reviewButton.isDisabled());
          const one = page.getByRole('checkbox', { name: 'Select One', exact: true });
          const three = page.getByRole('checkbox', { name: 'Select Three', exact: true });
          assert.equal(await page.getByRole('checkbox', { name: 'Select Blocked', exact: true }).count(), 0);
          await page.getByText('Staging QA missing', { exact: true }).waitFor();
          const rolls = page.locator('#warehouse-change-rolls');
          await rolls.getByText('Not deployed', { exact: true }).waitFor();
          assert.ok(await rolls.getByRole('checkbox').isDisabled());
          await page.getByRole('region', { name: 'Blocked changes' }).getByRole('heading', { name: 'Rolls split' }).waitFor();
          const prerequisite = rolls.getByRole('button', { name: 'Review prerequisite deployment' });
          await prerequisite.click();
          const prerequisiteReview = page.getByRole('dialog');
          await prerequisiteReview.getByText('Review passed.', { exact: false }).waitFor();
          assert.deepEqual(await page.evaluate(() => window.posts), [{ item_ids: ['fix-0'] }]);
          assert.ok(await one.isChecked());
          assert.ok(await rolls.getByRole('checkbox').isDisabled());
          await prerequisiteReview.getByRole('button', { name: 'Close' }).click();
          await toolbar.getByRole('button', { name: 'Clear selection' }).click();
          await page.evaluate(() => { window.posts.length = 0; });
          assert.ok(await three.isDisabled());
          await page.getByText('Select One first.', { exact: true }).waitFor();
          await one.check();
          assert.ok(await page.getByRole('checkbox', { name: 'Select Two', exact: true }).isDisabled());
          await page.getByText('Waiting for One to reach production.', { exact: true }).waitFor();
          await three.check();
          await one.uncheck();
          assert.ok(await three.isDisabled());
          assert.ok(!(await three.isChecked()));
          assert.ok(await reviewButton.isDisabled());
          await one.check();
          assert.ok(!(await three.isChecked()));
          await three.check();
          await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
          await page.waitForFunction(() => {
            const bar = document.querySelector('[aria-label="Selected Warehouse changes"]');
            const top = bar.getBoundingClientRect().top;
            return top >= 65 && top <= 67 && scrollY > 100;
          });
          assert.ok(await toolbar.getByRole('button', { name: 'Refresh page', exact: true }).isVisible());
          await reviewButton.click();
          const dialog = page.getByRole('dialog');
          assert.ok((await dialog.innerText()).includes('One') && !(await dialog.innerText()).includes('Two'));
          assert.ok(await page.getByRole('checkbox', { name: 'Select One', exact: true }).isDisabled());
          await dialog.getByText('Review passed.', { exact: false }).waitFor();
          assert.equal(await page.evaluate(() => window.posts.length), 1);
          await dialog.getByRole('button', { name: 'Approve and queue deployment', exact: true }).click();
          await page.getByText('Requests #1, #2. Queued for execution, not yet deployed.', { exact: true }).waitFor();
          const posts = await page.evaluate(() => window.posts);
          assert.deepEqual(posts[0].item_ids, ['fix-0', 'fix-2']);
          assert.deepEqual(posts[1].item_ids, ['fix-0', 'fix-2']);
          assert.equal(posts[1].digests['fix-0'], 'b'.repeat(64));
          assert.equal(posts[1].review_receipt, 'review-fixture');
          const active = page.getByRole('region', { name: 'Active release requests' });
          const future = page.getByRole('region', { name: 'Upcoming Warehouse changes' });
          await active.getByRole('heading', { name: 'One', exact: true }).waitFor();
          await rolls.getByRole('link', { name: 'View prerequisite status' }).waitFor();
          assert.equal(await active.getByText('Approved - waiting for worker activation', { exact: false }).count(), 2);
          assert.equal(await active.getByText('Needs your go', { exact: true }).count(), 0);
          assert.equal(await active.getByRole('checkbox').count(), 0);
          assert.equal(await future.getByRole('heading', { name: 'One', exact: true }).count(), 0);
          assert.equal(await page.getByRole('checkbox', { name: 'Select One', exact: true }).count(), 0);
          assert.ok((await active.innerText()).includes('Request #1'));
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await active.getByRole('heading', { name: 'One', exact: true }).waitFor();
          assert.equal(await page.getByRole('checkbox', { name: 'Select One', exact: true }).count(), 0);
          await page.evaluate(() => { const d = window.releaseData; d.worker.enabled = true; d.workerOnline = true;
            d.signoffs['fix-0'].requiresMaintenanceWindow = true; });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await active.getByText('Approved - waiting for the maintenance window or worker pickup', { exact: false }).waitFor();
          await active.getByText('This database change starts when a super admin pauses the live Warehouse for it.').waitFor();
          // Maintenance window (Max, 4 Dec 2026): before the table is installed the button is explained, not shown.
          await active.getByText('The Pause Warehouse button appears once the maintenance window table is installed.').waitFor();
          await page.evaluate(() => { const d = window.releaseData;
            d.maintenanceWindow = { installed: true, canManage: true, paused: false, state: { phase: 'idle', head: 0 }, recent: [] };
            Object.assign(d.signoffs['fix-0'], { canOpenWindow: true }); });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await active.getByRole('button', { name: 'Pause Warehouse and start this release', exact: true }).click();
          const pauseNow = active.getByRole('button', { name: 'Pause Warehouse now', exact: true });
          assert.ok(await pauseNow.isDisabled());
          await active.getByLabel('Type PAUSE to confirm').fill('PAUSE');
          await pauseNow.click();
          await active.getByText('Asked.', { exact: true }).waitFor();
          const windowPost = await page.evaluate(() => window.posts[window.posts.length - 1]);
          assert.deepEqual(windowPost, { action: 'open', request_id: 1, head: 0, confirm: 'PAUSE' });
          await page.evaluate(() => { const d = window.releaseData;
            d.maintenanceWindow.state = { phase: 'open', requestId: 1, openedAt: '2026-12-04T10:00:00Z', expiresAt: '2026-12-04T10:55:00Z', head: 2 }; });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await page.getByText('LIVE WAREHOUSE PAUSED for request #1', { exact: false }).waitFor();
          await page.getByRole('button', { name: 'Reopen warehouse', exact: true }).click();
          await page.getByLabel('Type REOPEN to confirm').fill('REOPEN');
          await page.getByRole('button', { name: 'Reopen warehouse now', exact: true }).click();
          const reopenPost = await page.evaluate(() => window.posts[window.posts.length - 1]);
          assert.deepEqual(reopenPost, { action: 'close', request_id: 1, head: 2, confirm: 'REOPEN' });
          await page.evaluate(() => { delete window.releaseData.maintenanceWindow; });
          await page.evaluate(() => { const d = window.releaseData;
            Object.assign(d.signoffs['fix-0'], { executing: true, canWithdraw: false, execution: { request_id: 1, phase: 'running', started_at: '2026-11-24T13:15:00Z' } }); });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await active.getByRole('status').filter({ hasText: /^Running/ }).waitFor();
          await page.evaluate(() => { window.releaseData.workerOnline = false; });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await active.getByText('Started - worker contact lost; completion unconfirmed', { exact: false }).waitFor();
          await page.evaluate(() => { window.releaseData.signoffs['fix-0'].execution.phase = 'attention'; });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await active.getByText('Blocked - recovery check required', { exact: false }).waitFor();
          const staleRead = await page.evaluate(() => { window.delayNextReleaseRead = 350; return window.releaseReads + 1; });
          await page.getByRole('button', { name: 'Refresh page', exact: true }).click();
          await page.waitForFunction(reads => window.releaseReads >= reads, staleRead);
          await page.evaluate(() => {
            Object.assign(window.releaseData.signoffs['fix-0'], { kind: 'none', where: 'deployed', executing: false,
              execution: null, requestId: null, canCheck: true, canRollback: true, liveBuild: 'a'.repeat(40), liveBackup: 'fixture' });
            window.dispatchEvent(new Event('focus'));
          });
          await page.getByText('On production — not yet checked', { exact: true }).waitFor();
          await rolls.getByRole('link', { name: 'Go to production verification' }).click();
          assert.ok(await page.locator('#warehouse-change-fix-0').getByRole('button', { name: 'Record production verification' }).isVisible());
          const checkpointPanel = page.getByRole('region', { name: 'Last five verified code versions' });
          await checkpointPanel.getByText('No complete version has been verified yet.').waitFor();
          assert.equal(await checkpointPanel.getByRole('link', { name: 'One', exact: true }).getAttribute('href'), '#warehouse-change-fix-0');
          await page.evaluate(() => {
            Object.assign(window.releaseData.signoffs.rolls, { canGo: true, verificationDependency: undefined, why: '' });
            window.releaseData.signoffs['fix-0'].where = 'live';
            window.dispatchEvent(new Event('focus'));
          });
          await rolls.getByRole('checkbox').waitFor();
          assert.ok(await rolls.getByRole('checkbox').isEnabled());
          assert.ok(await page.getByRole('checkbox', { name: 'Select Two', exact: true }).isEnabled());
          const production = page.getByRole('region', { name: 'Already on production' });
          assert.equal(await production.getByRole('checkbox').count(), 0);
          assert.equal(await active.getByRole('heading', { name: 'One', exact: true }).count(), 0);
          assert.equal(await future.getByRole('heading', { name: 'One', exact: true }).count(), 0);
          await toolbar.getByRole('button', { name: 'Select code rollbacks', exact: true }).click();
          await production.getByRole('checkbox', { name: 'Select for rollback One', exact: true }).check();
          assert.equal(await future.getByRole('checkbox').count(), 0);
          assert.equal(await reviewButton.count(), 0);
          await toolbar.getByRole('button', { name: 'Review selected code rollbacks', exact: true }).click();
          await dialog.getByRole('heading', { name: 'Confirm selected code rollbacks' }).waitFor();
          assert.ok((await dialog.innerText()).includes('One'));
          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          await toolbar.getByRole('button', { name: 'Return to deployments', exact: true }).click();
          assert.equal(await production.getByRole('checkbox').count(), 0);
          assert.equal(await page.getByRole('checkbox', { name: 'Select Blocked', exact: true }).count(), 0);
          assert.ok(await reviewButton.isDisabled());
          await page.evaluate(() => {
            const d = window.releaseData;
            const lastVerified = { id: 12, at: '2026-11-24T13:15:00Z', by: 'Max', restore: { remaining: 1, itemId: 'fix-0', moveId: 1 } };
            d.signoffs['fix-1'].refreshedPlan = true;
            d.warehouseVersion = { versions: [lastVerified, { id: 10, at: lastVerified.at, reason: 'A later release changed data.', builds: [{ itemId: 'old', title: 'Previous Warehouse build', sha: 'abc1234' }] }] };
            window.dispatchEvent(new Event('focus'));
          });
          await future.getByText('Updated plan — ready for new approval', { exact: true }).waitFor();
          const version = page.getByRole('region', { name: 'Last five verified code versions' });
          assert.ok(await version.evaluate(el => Boolean(el.compareDocumentPosition(document.querySelector('[aria-label="Selected Warehouse changes"]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
          await version.getByText('A later release changed data.', { exact: true }).waitFor();
          assert.equal(await version.getByRole('button', { name: 'Review restore to version #10' }).count(), 0);
          await version.getByRole('button', { name: 'Review version #10' }).click();
          await dialog.getByText('A later release changed data.', { exact: true }).waitFor();
          await dialog.getByText('Previous Warehouse build · abc1234').waitFor();
          assert.equal(await dialog.getByRole('button', { name: 'Approve and queue code restore' }).count(), 0);
          await dialog.getByRole('button', { name: 'Close', exact: true }).click();
          await version.getByRole('button', { name: 'Review restore to version #12' }).click();
          await dialog.getByRole('heading', { name: 'Restore Warehouse version #12' }).waitFor();
          await dialog.getByRole('button', { name: 'Approve and queue code restore' }).click();
          await page.waitForFunction(() => window.posts.at(-1).version_checkpoint === 12);
          const restoration = await page.evaluate(() => window.posts.at(-1));
          assert.equal(restoration.action, 'rollback');
          assert.equal(restoration.version_move, 1);
          assert.deepEqual(restoration.item_ids, ['fix-0']);
          await page.evaluate(() => {
            window.releaseData.signoffsError = 'Fixture status unavailable';
            window.dispatchEvent(new Event('focus'));
          });
          await page.getByRole('alert').getByText('Live release status is unavailable.', { exact: false }).waitFor();
          assert.equal(await page.getByRole('checkbox').count(), 0);
          await page.evaluate(() => { delete window.releaseData.signoffsError; });
          await page.getByRole('group', { name: 'Change Schedule controls' }).getByRole('button', { name: 'Refresh page', exact: true }).click();
          await toolbar.getByRole('button', { name: 'Refresh page', exact: true }).waitFor();
          if (process.env.TEST_SCREENSHOT) await page.screenshot({ path: process.env.TEST_SCREENSHOT.replace('.png', '-' + width + '.png'), fullPage: true });
        } else {
          assert.equal(await page.getByRole('checkbox').count(), 0);
          assert.equal(await page.getByRole('button', { name: /Review selected|Run review/ }).count(), 0);
          assert.ok(await page.getByRole('group', { name: 'Change Schedule controls' }).getByRole('button', { name: 'Refresh page', exact: true }).isVisible());
        }
        assert.deepEqual(errors, []);
        const sizes = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: innerWidth }));
        assert.ok(sizes.scroll <= sizes.width, JSON.stringify(sizes));
        console.log('PASS browser ' + width + 'px ' + (manager ? 'selection, confirmation, blocked QA, exact payload' : 'view only'));
        await page.close();
      }
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
