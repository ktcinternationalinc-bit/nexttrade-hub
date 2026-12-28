// v55.83-ALQ.2 — Max 28 Dec 2026: "The same issue happened again. You just fixed it and it happened again."
// The live Hub was repaired; the phone brought the old program back from its memory. So a stopped or old copy must open the newest Hub by itself.
//   1  it knows an old copy from the newest one, and says nothing when it cannot know
//   2  a stopped Hub heals: at once, when the person comes back, every 30 seconds, and on Retry; without a newer Hub Retry works as before
//   3  never in circles: two tries for one version, then it stops; a newer version gets its own two tries
//   4  when the Hub opens: only while the loading screen is up. While somebody works nothing reloads
const assert = require('node:assert/strict'); const fs = require('node:fs'); const path = require('node:path');
require('sucrase/register');
const React = global.React = require('react'); const { renderToStaticMarkup } = require('react-dom/server');
let n = 0; const ok = (v, why) => { assert.ok(v, why); n += 1; };
const OLD = '/_next/static/chunks/app/page-0ld0000000000001.js'; const NEW = '/_next/static/chunks/app/page-new0000000000002.js'; const NEXT = '/_next/static/chunks/app/page-next000000000003.js';
const w = { live: NEW, mine: OLD, status: 200, down: false, loading: false, seen: 'visible', reloads: 0, went: [], asked: [], timers: [], docOn: {}, winOn: {} };
const store = {};
global.window = global; // the browser, as far as this needs it
Object.assign(global, {
  sessionStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  location: { href: 'https://hub.example.com/?open=TEST-9001', reload: () => { w.reloads += 1; }, replace: u => { w.went.push(u); } },
  addEventListener: (k, f) => { w.winOn[k] = f; }, removeEventListener: k => { delete w.winOn[k]; },
  document: { get visibilityState() { return w.seen; }, addEventListener: (k, f) => { w.docOn[k] = f; }, removeEventListener: k => { delete w.docOn[k]; },
    querySelectorAll: () => (w.mine ? [{ getAttribute: () => 'https://hub.example.com' + w.mine }] : []), querySelector: q => (w.loading && q === '[data-hub-loading="on"]' ? {} : null) },
  fetch: (u, o) => { w.asked.push([u, o]); return w.down ? Promise.reject(new Error('no connection')) : Promise.resolve({ ok: w.status === 200, text: () => Promise.resolve('<html><script src="' + w.live + '" async></script></html>') }); },
  setInterval: (f, ms) => { w.timers.push([f, ms]); return w.timers.length; }, clearInterval: i => { w.timers[i - 1] = null; },
});
const fresh = require('../src/lib/hub-fresh'); const Box = require('../src/components/ErrorBoundary').default;
const reset = x => { Object.keys(store).forEach(k => delete store[k]); Object.assign(w, { live: NEW, mine: OLD, status: 200, down: false, loading: false, seen: 'visible', reloads: 0, went: [], asked: [], timers: [], docOn: {}, winOn: {} }, x); };
const rest = () => new Promise(r => setTimeout(r, 5));
const quiet = console.error; const stopped = whole => { const b = new Box({ label: 'KTC Hub encountered an error', showDetails: true, whole }); b.setState = x => { Object.assign(b.state, x); }; Object.assign(b.state, Box.getDerivedStateFromError(new Error('gone')));
  console.error = () => {}; b.componentDidCatch(new Error('gone'), { componentStack: '' }); console.error = quiet; return b; };
(async () => {
  // 1
  ok(await fresh.newerHub() === NEW, 'an old copy is seen'); ok(w.asked[0][0] === '/' && w.asked[0][1].cache === 'no-store', 'it asks the live page, not a saved one');
  for (const [x, why] of [[{ live: OLD }, 'the newest one'], [{ down: true }, 'no connection'], [{ status: 500 }, 'the server is ill'], [{ live: '/other.js' }, 'a page that says nothing'], [{ mine: '' }, 'a page that is not the Hub']]) { reset(x); ok(await fresh.newerHub() === '', why + ' = not old'); }
  // 2
  reset(); let b = stopped(true); await rest();
  ok(w.reloads === 1 && b.state.opening, 'a stopped old copy opens the repaired Hub at once, with nothing pressed');
  ok(renderToStaticMarkup(b.render()).includes('Opening it now'), 'and says so');
  reset({ live: OLD }); b = stopped(true); await rest();
  ok(w.reloads === 0 && renderToStaticMarkup(b.render()).includes('looks for a repaired version by itself'), 'no repair yet: it says that it keeps looking');
  ok(w.timers[0][1] === 30000 && w.docOn.visibilitychange && w.winOn.pageshow, 'every 30 seconds, and when the person comes back');
  w.live = NEW; w.seen = 'hidden'; w.timers[0][0](); await rest(); ok(w.reloads === 0, 'not while nobody looks at it');
  w.seen = 'visible'; w.docOn.visibilitychange(); await rest(); ok(w.reloads === 1, 'the repair goes live, the person comes back: the Hub opens by itself');
  reset({ live: OLD }); b = stopped(true); await rest(); await b.retry(); ok(!b.state.hasError && !w.timers[0] && !w.docOn.visibilitychange && w.reloads === 0, 'Retry without a newer Hub draws the page again and stops looking');
  reset(); b = stopped(false); await rest(); ok(w.reloads === 0 && !w.timers.length && !renderToStaticMarkup(b.render()).includes('data-hub-heals'), 'one part of a page never reloads the Hub by itself');
  await b.retry(); ok(w.reloads === 1 && b.state.hasError, 'but its Retry never starts the old program again');
  // 3
  reset(); ok(fresh.openNewer(NEW) && w.reloads === 1, 'first try: reload'); ok(fresh.openNewer(NEW) && /[?&]open=TEST-9001&_v=\d+$/.test(w.went[0]), 'second try: past every saved copy, at the same place');
  ok(!fresh.openNewer(NEW) && w.reloads === 1 && w.went.length === 1, 'no third try'); ok(fresh.openNewer(NEXT) && w.reloads === 2, 'the next version has its own tries');
  b = stopped(true); await rest(); await b.retry(); ok(!b.state.hasError, 'both tries used: Retry still draws the page again');
  // 4
  reset({ loading: true }); ok(await fresh.freshAtStart() && w.reloads === 1, 'an old copy that is just opening: the newest Hub instead');
  reset(); ok(!(await fresh.freshAtStart()) && w.reloads === 0, 'the Hub is already open: nothing reloads');
  reset({ loading: true, live: OLD }); ok(!(await fresh.freshAtStart()) && w.reloads === 0, 'the newest one: nothing reloads');
  const page = fs.readFileSync(path.join(__dirname, '../src/app/page.jsx'), 'utf8');
  ok(page.includes('<ErrorBoundary label="KTC Hub encountered an error" showDetails whole>') && (page.match(/ whole>/g) || []).length === 1, 'only the box of the whole Hub heals by itself');
  ok((page.match(/freshAtStart\(\)/g) || []).length === 1, 'asked once when the Hub opens');
  console.log(n + ' passed, 0 failed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
