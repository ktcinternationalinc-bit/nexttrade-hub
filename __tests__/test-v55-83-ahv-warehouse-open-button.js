// v55.83-AHV — NT Warehouse: the way out of a blank frame is a button with words (English + Arabic), not an icon alone.
// Renders the real component; the warehouse itself is never contacted.
const fs = require('fs'); const path = require('path'); const Module = require('module');
const root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
const css = fs.readFileSync(path.join(root, 'src/components/NTWarehousePanel.module.css'), 'utf8');
require.extensions['.css'] = function (m) { m.exports = new Proxy({}, { get: (t, k) => (k === '__esModule' ? false : String(k)) }); };
const load = Module._load;
Module._load = function (name) { return /SessionActivityProvider$/.test(name) ? { useActivitySession: () => null } : load.apply(this, arguments); };
global.React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const Panel = require(path.join(root, 'src/components/NTWarehousePanel.jsx')).default;
let pass = 0, fail = 0;
function check(label, good) { if (good) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ ' + label); } }
function rule(sel) { const m = css.split(/\r?\n/).find(l => l.trim().startsWith(sel + ' {')); return m || ''; }
function lum(hex) { const v = [1, 3, 5].map(i => parseInt(hex.substr(i, 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; }

[[false, 'https://nextradeindustries.com/admin', 'LIVE'], [true, 'https://fix.nextrade-staging.com/admin', 'STAGING / TEST']].forEach(([staging, url, badge]) => {
  const html = renderToStaticMarkup(React.createElement(Panel, { staging }));
  const links = html.match(/<a [\s\S]*?<\/a>/g) || [];
  check(badge + ': one way out, and it goes to the same warehouse copy as the frame', links.length === 1 && links[0].includes('href="' + url + '"') && html.includes('<iframe src="' + url + '"') && html.includes('>' + badge + '<'));
  check(badge + ': it opens a new tab safely', /target="_blank"/.test(links[0]) && /rel="noopener noreferrer"/.test(links[0]));
  check(badge + ': blank screen and 419 help in English and Arabic', links[0].includes('Blank or 419? Open in its own window') && /lang="ar" dir="rtl">[\u0600-\u06FF ]+419[\u0600-\u06FF ]+</.test(links[0]));
  check(badge + ': a screen reader hears it, not the icon', /aria-label="Blank or 419\? Open warehouse in its own window"/.test(links[0]) && /<svg[^>]*aria-hidden="true"/.test(links[0]));
  check(badge + ': it is always there, above the frame (the Hub cannot read a blocked frame)', html.indexOf('data-warehouse-open-out') > 0 && html.indexOf('data-warehouse-open-out') < html.indexOf('<iframe') && !/hidden[^>]*data-warehouse-open-out/.test(html));
  check(badge + ': the Expand button is still there', html.includes('aria-label="Expand warehouse view"'));
});
const out = rule('.actions .openOut'); const bg = (/background: (#[0-9a-f]{6})/.exec(out) || [])[1]; const fg = (/[; ]color: (#[0-9a-f]{6})/.exec(out.replace(/border-color[^;]*;|background[^;]*;/g, '')) || [])[1];
const ratio = bg && fg ? (Math.max(lum(bg), lum(fg)) + 0.05) / (Math.min(lum(bg), lum(fg)) + 0.05) : 0;
check('dark words on solid yellow, contrast at least 7 to 1 (' + ratio.toFixed(1) + ')', ratio >= 7);
check('on a phone the buttons go on their own line', /@media \(max-width: 560px\) \{\s*\.toolbar \{ flex-wrap: wrap; \}/.test(css));
console.log('\nAHV: ' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
