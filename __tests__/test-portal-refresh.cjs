// Deterministic clock, no network, no React renderer or real timers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transform } = require('sucrase');
const read = file => fs.readFileSync(path.join(__dirname, '../src/components/accounting-portal', file), 'utf8');
const hooks = [], effects = [], events = {}, timers = new Set();
let index = 0, time = 0, calls = 0, commits = 0, pending;
const react = {
  useRef(value) { const i = index++; return hooks[i] ||= { current: value }; },
  useState(value) {
    const i = index++;
    if (hooks[i] === undefined) hooks[i] = value;
    return [hooks[i], v => { hooks[i] = v; }];
  },
  useEffect(effect, deps) {
    const i = index++, previous = hooks[i];
    if (!previous || deps.some((d, j) => d !== previous.deps[j])) {
      effects.push(() => { previous?.cleanup?.(); hooks[i] = { cleanup: effect(), deps }; });
    }
  }
};
const browser = {
  navigator: { onLine: true }, visibilityState: 'visible',
  addEventListener: (key, f) => { events[key] = f; },
  removeEventListener: (key, f) => { if (events[key] === f) delete events[key]; },
  setInterval(f) { timers.add(f); return f; },
  clearInterval(f) { timers.delete(f); }
};
const context = { require: id => { assert.equal(id, 'react'); return react; }, exports: {}, Date: { now: () => time }, window: browser, document: browser };
vm.runInNewContext(transform(read('portal-refresh.js'), { transforms: ['imports'] }).code, context);
const { usePortalRefresh, IMPORT_CHECK_MS, RETURN_CHECK_MS } = context.exports;
const flush = () => new Promise(resolve => setImmediate(resolve));
const tick = async ms => { time += ms; timers.forEach(fn => fn()); await flush(); };
function render(scope, blocked = false, enabled = true) {
  index = 0;
  const refresh = usePortalRefresh(scope, enabled, blocked, async accept => {
    calls++;
    if (pending) await pending;
    if (accept()) commits++;
  });
  effects.splice(0).forEach(f => f());
  return refresh;
}
async function test() {
  let api = render('ktc');
  await tick(IMPORT_CHECK_MS - 1);
  assert.equal(calls, 0);
  await tick(1);
  assert.equal(commits, 1);
  browser.visibilityState = 'hidden';
  await tick(IMPORT_CHECK_MS);
  assert.equal(calls, 1);
  browser.visibilityState = 'visible';
  events.visibilitychange(); events.focus(); await flush();
  assert.equal(commits, 2);
  render('ktc', true).changed();
  await tick(RETURN_CHECK_MS);
  assert.equal(calls, 2);
  api = render('ktc'); await flush();
  assert.equal(commits, 3);
  let resolve;
  pending = new Promise(done => { resolve = done; });
  api.manual(); api.manual(); await flush();
  assert.equal(calls, 4);
  api = render('nextrade');
  resolve(); await flush();
  assert.equal(commits, 3, 'ignore late response from old company');
  api.changed(); await flush();
  assert.equal(commits, 4);
  api = render('rtm');
  pending = new Promise(done => { resolve = done; });
  api.changed(); await flush();
  render('rtm', true); resolve(); await flush();
  assert.equal(commits, 4, 'an edit started while waiting');
  render('rtm'); await flush();
  assert.equal(commits, 5, 'retry once editing ends');
  render('rtm', false, false);
  assert.equal(timers.size, 0);
  assert.deepEqual(events, {});
  const tx = read('PortalTransactions.jsx'), shell = read('AccountingPortal.jsx');
  assert(!tx.includes('tax record lines up to 31 Oct 2026'));
  assert(tx.includes('all selected dates') && tx.includes('view: viewAsk()'));
  assert(!shell.includes("useState('2025')"));
  for (const file of ['AccountingPortal.jsx', 'PortalIncomeExpenses.jsx', 'PortalTransactions.jsx']) {
    const src = read(file);
    assert(src.includes('usePortalRefresh(') && src.includes('refresh.manual') && src.includes('refresh.changed'));
    transform(src, { transforms: ['jsx', 'imports'] });
  }
  console.log('PASS visible and manual refresh, category updates, edit protection, stale replies, cleanup, date wording');
}
test().catch(err => { console.error(err); process.exitCode = 1; });
