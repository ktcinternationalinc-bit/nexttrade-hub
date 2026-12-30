// Render the real panel without a browser or any Warehouse requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transform } = require('sucrase');
const file = path.join(__dirname, '../src/components/NTWarehousePanel.jsx');
const source = fs.readFileSync(file, 'utf8');
const { code } = transform(source, { transforms: ['jsx', 'imports'], production: true });
function load(name) {
  if (name === './NTWarehousePanel.module.css') return { __esModule: true, default: {} };
  if (name === './SessionActivityProvider') return { useActivitySession: () => null };
  return require(name);
}
function draw(userAgent, maxTouchPoints, staging) {
  const panel = {};
  new Function('React', 'require', 'exports', 'navigator', code)(React, load, panel, { userAgent, maxTouchPoints });
  return renderToStaticMarkup(React.createElement(panel.default, { staging }));
}
assert.doesNotMatch(source, /window\.open\s*\(|location\.(?:href|assign|replace)|setOpenSeparately/);
const cases = [
  ['iPhone Safari', 'iPhone; CPU iPhone OS 18 Safari', 5, true],
  ['iPhone Chrome', 'iPhone; CPU iPhone OS 18 CriOS/125', 5, true],
  ['iPhone Firefox', 'iPhone; CPU iPhone OS 18 FxiOS/128', 5, true],
  ['iPhone Edge', 'iPhone; CPU iPhone OS 18 EdgiOS/121', 5, true],
  ['iPhone web view', 'iPhone; CPU iPhone OS 18 AppleWebKit Mobile', 5, true],
  ['iPad', 'iPad; CPU OS 17 like Mac OS X', 5, true],
  ['desktop-mode iPad', 'Macintosh; Intel Mac OS X 10_15 Safari', 5, true],
  ['desktop Mac', 'Macintosh; Intel Mac OS X 10_15 Safari', 0, false],
  ['touch Windows', 'Windows NT 10.0; Win64; x64', 10, false],
  ['Android Chrome', 'Linux; Android 15 Chrome Mobile', 5, false],
];
for (const staging of [false, true]) {
  const url = staging ? 'https://fix.nextrade-staging.com/admin' : 'https://nextradeindustries.com/admin';
  for (const [name, ua, touches, direct] of cases) {
    const html = draw(ua, touches, staging);
    const links = html.match(/<a [\s\S]*?<\/a>/g) || [];
    assert.equal(links.length, 1, name);
    assert.ok(links[0].includes('href="' + url + '" target="_blank" rel="noopener noreferrer"'), name);
    assert.ok(links[0].includes('lang="ar" dir="rtl"'), name);
    assert.ok(html.includes(staging ? '>STAGING / TEST<' : '>LIVE<'), name);
    if (direct) {
      assert.doesNotMatch(html, /<iframe|<button|Try inside the Hub|<form/, name);
      assert.ok(links[0].includes('in a new tab'), name);
    } else {
      assert.ok(html.includes('<iframe src="' + url + '"'), name);
      assert.ok(html.includes('Expand warehouse view') && html.includes('Blank or 419?'), name);
    }
  }
}
console.log('PASS ' + cases.length * 2 + ' offline Warehouse panel renders across live and staging');
