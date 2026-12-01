// Invoked by test-profitability-sales-selection.js. Actual component handlers with
// a minimal hook scheduler; not a DOM/browser test or a mocked save implementation.
const assert = require('node:assert/strict');
const React = require('react');

module.exports = async function runSalesSelectionStateTests({ compile, componentFile, helpers, fixture, document, ntId }) {
  const componentCode = compile(componentFile);
  function hookHarness(fetch, initialProps) {
    let slots = [], cursor = 0, dirty = true, effects = [], tree, props = initialProps, alive = true, key;
    const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
    const hooks = { ...React,
      useState(initial) {
        const index = cursor++;
        if (!slots[index]) {
          const slot = { value: typeof initial === 'function' ? initial() : initial };
          slot.set = update => { assert(alive, 'No state update after unmount');
            const next = typeof update === 'function' ? update(slot.value) : update;
            if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; }
          };
          slots[index] = slot;
        }
        return [slots[index].value, slots[index].set];
      },
      useRef(initial) { const index = cursor++; if (!slots[index]) slots[index] = { current: initial }; return slots[index]; },
      useMemo(factory, deps) { const index = cursor++; if (!slots[index] || !same(slots[index].deps, deps)) slots[index] = { deps, value: factory() }; return slots[index].value; },
      useEffect(effect, deps) {
        const index = cursor++;
        if (!slots[index] || !same(slots[index].deps, deps)) {
          const old = slots[index], slot = { deps, cleanup: old?.cleanup, effect: true };
          slots[index] = slot;
          effects.push(() => { old?.cleanup?.(); slot.cleanup = effect(); });
        }
      },
    };
    const component = {};
    new Function('exports', 'require', componentCode)(component, name => {
      if (name === 'react') return hooks;
      if (name === '../lib/hub-fetch') return { hubFetch: fetch };
      if (name === '../lib/profitability-report-selections') return helpers;
      if (name === 'lucide-react') return { FileText: () => null };
      if (name.endsWith('.module.css')) return {};
      throw new Error('Unexpected dependency: ' + name);
    });
    const cleanup = () => { for (const slot of slots) if (slot.effect) slot.cleanup?.(); };
    function flush() {
      let renders = 0;
      while (dirty && alive) {
        assert(++renders < 30, 'No render loop'); dirty = false; effects = []; cursor = 0;
        const child = component.default(props);
        if (!child || key !== child.key) { cleanup(); slots = []; key = child?.key; }
        tree = child ? child.type(child.props) : null;
        for (const effect of effects) effect();
      }
      return tree;
    }
    function nodes(node = flush(), result = []) {
      if (Array.isArray(node)) node.forEach(child => nodes(child, result));
      else if (React.isValidElement(node)) { result.push(node); nodes(node.props.children, result); }
      return result;
    }
    return { flush, nodes,
      find(label) { const matches = nodes().filter(node => node.props['aria-label'] === label); assert.equal(matches.length, 1, label); return matches[0]; },
      update(next) { props = { ...props, ...next }; dirty = true; flush(); },
      unmount() { cleanup(); alive = false; },
    };
  }
  const label = (company, ref) => `Report choice for ${company} invoice ${ref}`;
  function scenario(overrides = {}) {
    let report = fixture(), stored = structuredClone(document), harness;
    const calls = [], published = [], changed = [], busy = [], control = { hold: null, failure: '' }, revisions = new Map([[ntId(1), 1], [ntId(2), 1]]);
    const fetch = async (url, options) => {
      assert.equal(options.method, 'POST');
      const body = JSON.parse(options.body); calls.push({ url, body });
      assert.equal(body.user_id, 'fixture-user');
      if (control.hold) await control.hold;
      if (control.failure === 'network') throw new Error('Network failure');
      if (['conflict', 'denied'].includes(control.failure)) return { ok: false, status: control.failure === 'conflict' ? 409 : 403, json: async () => ({ ok: false, error: 'Save refused' }) };
      let row;
      if (url === '/api/accounting/nextrade-invoices') {
        assert.equal(body.action, 'selection'); assert.equal(body.revision, revisions.get(body.id));
        assert.deepEqual(Object.keys(body).sort(), ['action', 'id', 'included', 'revision', 'user_id']);
        revisions.set(body.id, body.revision + 1);
        row = { id: body.id, included: body.included, revision: body.revision + 1 };
      } else {
        assert.equal(url, '/api/accounting/profitability-report-selections', 'Never fetch report or write source accounting');
        assert.equal(body.action, 'set'); assert.equal(body.kind, 'item'); assert.equal(body.basis, 'profitability');
        assert.equal(body.month, '2026-11'); assert.equal(body.currency, 'USD'); assert.equal(body.revision, stored.revision);
        assert.match(body.key, /^sales:invoice:ktc-/);
        stored = { ...stored, revision: stored.revision + 1, decisions: { ...stored.decisions, items: { ...stored.decisions.items, [body.key]: { included: body.included, revision: stored.revision + 1 } } } };
        row = structuredClone(stored);
      }
      if (control.failure === 'unconfirmed') row.revision--;
      if (control.failure === 'wrong-scope') row.month = '2026-09';
      return { ok: true, status: 200, json: async () => ({ ok: true, row }) };
    };
    harness = hookHarness(fetch, { report, userId: 'fixture-user', active: true, externalStale: false,
      onChanged: date => { changed.push(date); harness.update({ stale: true }); },
      onBusyChange: value => { busy.push(value); },
      onSavedDocument: value => {
        published.push(value);
        if (value) { report = { ...report, selection_preferences: [value] }; harness.update({ report }); }
      }, ...overrides });
    harness.flush();
    return { h: harness, calls, published, changed, busy, control,
      get report() { return report; },
      mergeOtherEditor() {
        stored = { ...stored, revision: stored.revision + 1, decisions: { ...stored.decisions, items: { ...stored.decisions.items, 'expense:other-editor': { included: false, revision: stored.revision + 1 } } } };
        report = { ...report, selection_preferences: [stored] }; harness.update({ report, stale: false });
      },
      async change(company, ref, included) {
        const promise = harness.find(label(company, ref)).props.onChange({ target: { value: included ? 'include' : 'exclude' } });
        harness.flush(); await promise; harness.flush();
      },
    };
  }
  let count = 0;
  async function test(name, run) { await run(); count++; console.log('PASS ' + name); }
  await test('hooks: Include/Exclude selects, scope changes and details make no requests', () => {
    const f = scenario(), control = f.h.find(label('NextTrade', 'NT-1'));
    assert.equal(control.type, 'select'); assert.equal(control.props.value, 'exclude');
    assert.deepEqual(React.Children.toArray(control.props.children).map(option => option.props.children), ['Include', 'Exclude']);
    f.h.find('Sales company').props.onChange({ target: { value: 'NextTrade' } }); f.h.flush();
    f.h.update({ focus: { company: 'KTC', month: '2026-11', token: 1 } });
    assert.equal(f.h.find('Sales company').props.value, 'KTC'); assert.equal(f.h.find('Sales month').props.value, '2026-11');
    assert.equal(f.calls.length, 0); f.h.unmount();
  });
  await test('hooks: NextTrade saves only internal choice and advances invoice revision without report mutation', async () => {
    const f = scenario(), before = JSON.stringify(f.report);
    await f.change('NextTrade', 'NT-1', true); await f.change('NextTrade', 'NT-1', false);
    assert.deepEqual(f.calls.map(call => call.body.revision), [1, 2]);
    assert.equal(f.h.find(label('NextTrade', 'NT-1')).props.value, 'exclude');
    assert.deepEqual(f.published, [null, null]); assert.deepEqual(f.changed, ['2026-11-10', '2026-11-10']);
    assert.deepEqual(f.busy, [true, false, true, false]); assert.equal(JSON.stringify(f.report), before); f.h.unmount();
  });
  await test('hooks: KTC sequential CAS consumes shared expense-editor revisions and preserves totals/source snapshot', async () => {
    const f = scenario(), totals = f.report.profitability.totals, rows = f.report.profitability.rows, revision = f.report.revision;
    await f.change('KTC', 'KTC-1', false); await f.change('KTC', 'KTC-2', false);
    f.mergeOtherEditor(); await f.change('KTC', 'KTC-1', true);
    assert.deepEqual(f.calls.map(call => call.body.revision), [4, 5, 7]);
    assert.equal(f.published.length, 3); assert.equal(f.h.find(label('KTC', 'KTC-1')).props.value, 'include');
    assert.deepEqual(f.published.at(-1).decisions.items['bill:untouched'], document.decisions.items['bill:untouched']);
    assert.equal(f.report.profitability.totals, totals); assert.equal(f.report.profitability.rows, rows); assert.equal(f.report.revision, revision); f.h.unmount();
  });
  await test('hooks: confirmed NextTrade save signals own edit without replacing shared documents; failure signals nothing', async () => {
    const f = scenario(), preferences = f.report.selection_preferences;
    await f.change('NextTrade', 'NT-1', true);
    assert.deepEqual(f.published, [null]);
    assert.equal(f.report.selection_preferences, preferences);
    await f.change('KTC', 'KTC-1', false);
    assert.equal(f.calls.at(-1).body.revision, 4);
    assert.equal(f.published.at(-1).revision, 5);
    f.control.failure = 'conflict';
    await f.change('NextTrade', 'NT-1', false);
    assert.equal(f.published.length, 2);
    assert.equal(f.h.find(label('KTC', 'KTC-2')).props.disabled, true);
    f.h.unmount();
  });
  await test('hooks: in-flight guard rejects repeated handlers and never shows optimistic success', async () => {
    const f = scenario(); let release;
    f.control.hold = new Promise(resolve => { release = resolve; });
    const handler = f.h.find(label('NextTrade', 'NT-1')).props.onChange;
    const pending = handler({ target: { value: 'include' } }); f.h.flush();
    await handler({ target: { value: 'include' } });
    assert.equal(f.calls.length, 1); assert.equal(f.h.find(label('NextTrade', 'NT-1')).props.value, 'exclude');
    assert.equal(f.h.find(label('KTC', 'KTC-1')).props.disabled, true);
    release(); await pending; f.h.flush(); assert.equal(f.h.find(label('NextTrade', 'NT-1')).props.value, 'include'); f.h.unmount();
  });
  await test('hooks: conflict, denial, network failure and unconfirmed replies lock edits and invalidate without false success', async () => {
    for (const company of ['KTC', 'NextTrade']) for (const failure of ['conflict', 'denied', 'network', 'unconfirmed', ...(company === 'KTC' ? ['wrong-scope'] : [])]) {
      const f = scenario(); f.control.failure = failure;
      await f.change(company, company === 'KTC' ? 'KTC-1' : 'NT-1', company !== 'KTC');
      assert.equal(f.published.length, 0); assert.equal(f.changed.length, 1); assert.deepEqual(f.busy, [true, false]);
      assert.equal(f.h.find(label('NextTrade', 'NT-1')).props.value, 'exclude');
      assert.equal(f.h.find(label('KTC', 'KTC-1')).props.value, 'include');
      assert.equal(f.h.find(label('NextTrade', 'NT-2')).props.disabled, true);
      assert(f.h.nodes().some(node => node.props.role === 'alert')); f.h.unmount();
    }
  });
  await test('hooks: permissions, stale data, source eligibility and external changes block handlers', async () => {
    for (const overrides of [{ userId: null }, { busy: true }, { stale: true }, { externalStale: true }, { report: { ...fixture(), can_manage_selections: false, can_manage_nexttrade_invoices: false } }]) {
      const f = scenario(overrides);
      await f.change('KTC', 'KTC-1', false); await f.change('NextTrade', 'NT-1', true);
      assert.equal(f.calls.length, 0); f.h.unmount();
    }
    const f = scenario();
    for (const ref of ['NT-3', 'NT-4', 'NT-5']) await f.change('NextTrade', ref, true);
    await f.change('KTC', 'KTC-4', true); assert.equal(f.calls.length, 0);
    await f.change('KTC', 'KTC-1', false); f.h.update({ externalStale: true });
    await f.change('KTC', 'KTC-2', false); assert.equal(f.calls.length, 1); f.h.unmount();
  });
  await test('hooks: late save after unmount releases busy once, invalidates, and cannot publish old state', async () => {
    const f = scenario(); let release;
    f.control.hold = new Promise(resolve => { release = resolve; });
    const pending = f.h.find(label('KTC', 'KTC-1')).props.onChange({ target: { value: 'exclude' } }); f.h.flush();
    f.h.unmount(); release(); await pending;
    assert.equal(f.published.length, 0); assert.deepEqual(f.busy, [true, false]); assert.equal(f.changed.length, 1);
  });
  await test('hooks: refreshed snapshot or permission change remounts and ignores obsolete response', async () => {
    const f = scenario(); let release;
    f.control.hold = new Promise(resolve => { release = resolve; });
    const pending = f.h.find(label('NextTrade', 'NT-1')).props.onChange({ target: { value: 'include' } }); f.h.flush();
    f.h.update({ report: { ...fixture(), revision: 'new', can_manage_nexttrade_invoices: false } });
    release(); await pending; f.h.flush();
    assert.equal(f.h.find(label('NextTrade', 'NT-1')).props.value, 'exclude');
    assert.equal(f.h.find(label('NextTrade', 'NT-1')).props.disabled, true); assert.deepEqual(f.busy, [true, false]); f.h.unmount();
  });
  return count;
};
