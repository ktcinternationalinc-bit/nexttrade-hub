// ============================================================
// v55.83-AEK — Max 7 Dec 2026: "you can't see the font because it's too light on light blue background.
// I don't know why you make the same mistakes over and over again."
//
// Root cause (the repeat): globals.css (dark skin) forces `color: var(--text-primary)` — a LIGHT colour — onto
// every Tailwind bg-*-50 tint. On a WHITE panel (Warehouse check, wire sign-off) the tint shows light blue and the
// forced text is near-white -> unreadable.
// Rule: a white panel (or the tinted box itself) carries `hub-light`; globals.css then keeps the tint light and
// makes the text dark. This test fails if a tint on these white panels loses `hub-light`, or the CSS rule goes.
// Also: the sign-off "problem(s) were OVERRIDDEN" box was rendered twice (merge slip) — must be once.
// ============================================================
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..');
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var failures = [];
function ok(label, cond, hint) {
  if (cond) { console.log('✓ ' + label); }
  else { failures.push(label + (hint ? ' — ' + hint : '')); console.log('✗ ' + label + (hint ? ' — ' + hint : '')); }
}

var css = read('src/app/globals.css');
var TINTS = ['blue', 'sky', 'cyan', 'emerald', 'green', 'teal', 'lime', 'amber', 'yellow', 'orange', 'red', 'rose', 'pink', 'purple', 'indigo', 'violet', 'fuchsia'];
var darkRule = css.indexOf('.bg-blue-50, .bg-emerald-50');
TINTS.forEach(function (t) {
  var re = new RegExp('\\.hub-light \\.bg-' + t + '-50, \\.hub-light\\.bg-' + t + '-50 \\{[^}]*color: #0f172a !important');
  var m = re.exec(css);
  ok('globals.css: .hub-light keeps bg-' + t + '-50 light with DARK text', !!m);
  ok('globals.css: the bg-' + t + '-50 light rule comes after the dark-skin tint rule', m && darkRule >= 0 && m.index > darkRule);
});

var TINT_RE = /\bbg-(blue|sky|cyan|emerald|green|teal|lime|amber|yellow|orange|red|rose|pink|purple|indigo|violet|fuchsia)-50\b/;

// Warehouse check: the whole panel is white -> its root carries hub-light
var wc = read('src/components/WeightCheckInvoices.jsx');
ok('Warehouse check root carries hub-light', /return <div className="hub-light" style=\{\{ color: INK, fontSize: 13 \}\}>/.test(wc));

// Wire sign-off panel: every tinted box carries hub-light itself
var wp = read('src/components/WirePackagesPanel.jsx');
var bad = [];
(wp.match(/className="[^"]*"/g) || []).forEach(function (c) { if (TINT_RE.test(c) && c.indexOf('hub-light') < 0) { bad.push(c); } });
ok('WirePackagesPanel: every bg-*-50 box carries hub-light', bad.length === 0, bad.slice(0, 3).join(' | '));

// AEM: RTM Wires screens are white panels too
['src/components/RtmWirePlans.jsx', 'src/components/RtmBankReconciliation.jsx'].forEach(function (p) {
  var src = read(p), badR = [];
  (src.match(/className=("[^"]*"|`[^`]*`)/g) || []).forEach(function (c) { if (TINT_RE.test(c) && c.indexOf('hub-light') < 0) { badR.push(c); } });
  ok(p + ': every bg-*-50 box carries hub-light', badR.length === 0, badR.slice(0, 3).join(' | '));
});

// the overridden box once, not twice
ok('sign-off: "problem(s) were OVERRIDDEN" box rendered once', (wp.match(/problem\(s\) were OVERRIDDEN — read before signing/g) || []).length === 1);
ok('sign-off: ovrd declared once in the 2nd-signature branch', (wp.match(/var ovrd = \(det\.checks\.checks \|\| \[\]\)\.filter/g) || []).length === 1);

if (failures.length) { console.log('\n' + failures.length + ' FAILED'); process.exit(1); }
console.log('\nAll passed');
