// The actual ticker disclosure: server render, preference read, click, remount and profile change.
require('sucrase/register');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const Totals = require('../src/components/DashboardToolbarTotals.jsx').default;
const h = React.createElement;
const amounts = h('span', { title: 'EGP 12345' }, 'EGP 12345');
const counts = h('span', null, 'USERS 4');
const props = userId => ({ userId, activity: counts, children: amounts });

const initialHtml = renderToStaticMarkup(h(Totals, props('presenter')));
assert.doesNotMatch(initialHtml, /12345/);
assert.match(initialHtml, /USERS 4/);
assert.match(initialHtml, /aria-expanded="false"/);

const storage = new Map();
const browserEvents = new EventTarget();
global.window = {
  localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
  addEventListener: browserEvents.addEventListener.bind(browserEvents),
  removeEventListener: browserEvents.removeEventListener.bind(browserEvents),
};
const actualState = React.useState;
const actualEffect = React.useEffect;
function mount(userId) {
  let visible = null;
  let effect;
  React.useState = () => [visible, next => { visible = next; }];
  React.useEffect = callback => { effect = callback; };
  const render = () => Totals(props(userId));
  const html = () => renderToStaticMarkup(render());
  const click = () => React.Children.toArray(render().props.children)[0].props.onClick();
  assert.doesNotMatch(html(), /12345/);
  const unmount = effect();
  return { html, click, unmount };
}
try {
  const first = mount('presenter');
  assert.match(first.html(), /Hide toolbar totals/);
  assert.match(first.html(), /title="EGP 12345"/);
  first.click();
  assert.match(first.html(), /Show toolbar totals/);
  assert.doesNotMatch(first.html(), /12345/);
  assert.match(first.html(), /USERS 4/);
  first.unmount();
  const refresh = mount('presenter');
  assert.doesNotMatch(refresh.html(), /12345/);
  refresh.unmount();
  const other = mount('colleague');
  assert.match(other.html(), /EGP 12345/);
  other.unmount();
  const back = mount('presenter');
  assert.doesNotMatch(back.html(), /12345/);
  back.click();
  assert.match(back.html(), /aria-expanded="true"/);
  back.unmount();
  const restored = mount('presenter');
  assert.match(restored.html(), /EGP 12345/);
  restored.unmount();
  const unidentified = mount(undefined);
  assert.doesNotMatch(unidentified.html(), /12345/);
  assert.match(unidentified.html(), /disabled/);
} finally {
  React.useState = actualState;
  React.useEffect = actualEffect;
  delete global.window;
}
console.log('Dashboard toolbar totals passed first paint, default visibility, hiding, persistence, profile isolation and restore.');
