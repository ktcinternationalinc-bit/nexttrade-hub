// A small stand-in for the browser, for tests that WORK a screen: it runs the real component with React's own hook names, keeps the state
// of every nested component by its place and key (as React does), runs effects after each render, and lets the test press and type.
// No page is drawn; host tags are plain objects { type, props, children }.
var React = require('react');
var internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;

function mount(element) {
  var kept = new Map(), seen, now, effects, dirty = false, tree = null, gone = false;
  function changed(a, b) { return !a || !b || a.length !== b.length || a.some(function (x, i) { return !Object.is(x, b[i]); }); }
  function slot(make) { var i = now.i++; if (i >= now.hooks.length) { now.hooks.push(make()); } return now.hooks[i]; }
  function effect(run, deps) {
    var h = slot(function () { return { effect: true }; });
    if (!h.ran || changed(h.deps, deps)) { h.ran = true; h.deps = deps; effects.push(function () { if (h.clean) { h.clean(); } h.clean = run() || null; }); }
  }
  function memo(make, deps) { var h = slot(function () { return {}; }); if (changed(h.deps, deps)) { h.deps = deps; h.value = make(); } return h.value; }
  var hooks = {
    useState: function (first) {
      var h = slot(function () { var s = { value: typeof first === 'function' ? first() : first }; s.set = function (v) { var next = typeof v === 'function' ? v(s.value) : v; if (!Object.is(next, s.value)) { s.value = next; dirty = true; } }; return s; });
      return [h.value, h.set];
    },
    useRef: function (first) { return slot(function () { return { current: first }; }); },
    useEffect: effect, useLayoutEffect: effect, useMemo: memo, useCallback: function (f, deps) { return memo(function () { return f; }, deps); },
    useContext: function (c) { return c._currentValue; }
  };
  function draw(node, place) {
    if (node === null || node === undefined || typeof node === 'boolean') { return []; }
    if (typeof node !== 'object') { return [String(node)]; }
    if (Array.isArray(node)) { return node.reduce(function (out, x, i) { return out.concat(draw(x, place + '/' + (x && x.key != null ? '$' + x.key : i))); }, []); }
    if (typeof node.type === 'function') {
      var at = place + '<' + node.type.name + '>'; seen.add(at);
      if (!kept.has(at)) { kept.set(at, []); }
      var before = now; now = { hooks: kept.get(at), i: 0 }; internals.ReactCurrentDispatcher.current = hooks;
      var mine = now, list = kept.get(at), out; try { out = node.type(node.props); } finally { now = before; }
      // React stops the whole screen when a component runs more or fewer hooks than the time before (a hook below an early return)
      if (list.ran !== undefined && list.ran !== mine.i) { throw new Error(node.type.name + ' ran ' + mine.i + ' hooks, and ' + list.ran + ' the time before: React would stop the screen'); }
      list.ran = mine.i;
      return draw(out, at);
    }
    if (node.$$typeof === Symbol.for('react.portal')) { return draw(node.children, place + '/portal'); } // a box that is hung on the page itself
    // <Some.Provider value={...}>: what is inside reads that value
    if (node.type && node.type._context && 'value' in node.props) { var ctx = node.type._context, was = ctx._currentValue; ctx._currentValue = node.props.value; try { return draw(node.props.children, place); } finally { ctx._currentValue = was; } }
    var kids = draw(node.props.children, place + (typeof node.type === 'string' ? '<' + node.type + '>' : ''));
    if (typeof node.type !== 'string') { return kids; }
    var host = { type: node.type, props: node.props, children: kids };
    if (node.ref && typeof node.ref === 'object') { node.ref.current = api.box; }
    return [host];
  }
  function render() {
    var rounds = 0;
    do {
      if (++rounds > 50) { throw new Error('the screen never stops drawing itself'); }
      dirty = false; seen = new Set(); effects = []; var old = internals.ReactCurrentDispatcher.current;
      try { tree = draw(element, ''); } finally { internals.ReactCurrentDispatcher.current = old; }
      Array.from(kept.keys()).forEach(function (k) { if (!seen.has(k)) { kept.get(k).forEach(function (h) { if (h.effect && h.clean) { h.clean(); } }); kept.delete(k); } });
      effects.forEach(function (f) { f(); });
    } while (dirty);
  }
  function words(n) { return typeof n === 'string' ? n : n.children.map(words).join(n.type === 'span' || n.type === 'b' ? '' : ' '); }
  function all(test, from) {
    var out = [];
    (function walk(list) { list.forEach(function (n) { if (typeof n === 'string') { return; } if (test(n)) { out.push(n); } walk(n.children); }); })(from ? from.children : tree);
    return out;
  }
  var api = {
    box: { getClientRects: function () { return [1]; } },
    text: function (n) { return (n ? words(n) : tree.map(words).join(' ')).replace(/\s+/g, ' ').trim(); },
    all: all,
    button: function (label, from) { return all(function (n) { return n.type === 'button' && (label instanceof RegExp ? label.test(words(n)) : words(n) === label); }, from)[0]; },
    press: function (n) { if (!n) { throw new Error('no such button'); } if (n.props.disabled) { throw new Error('the button is greyed out: ' + words(n)); } n.props.onClick({}); render(); },
    type: function (n, value) { if (!n) { throw new Error('no such box'); } n.props.onChange({ target: { value: value } }); render(); },
    // let answers come in, drawing after each
    settle: async function (n) { for (var i = 0; i < (n || 40); i++) { await new Promise(function (r) { setImmediate(r); }); if (dirty && !gone) { render(); } } },
    close: function () { gone = true; kept.forEach(function (list) { list.forEach(function (h) { if (h.effect && h.clean) { h.clean(); } }); }); kept.clear(); }
  };
  render();
  return api;
}
module.exports = { mount: mount };
