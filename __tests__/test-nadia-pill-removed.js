// v55.83-AJI — the "Wake Nadia" button at the bottom of every page is removed
// (Max 24 Dec 2026: "Please remove the Wake Nadia that's available on the bottom of every page.
// There's no need for it anymore.").
// What must hold:
//   - the floating pill is not loaded and not shown on any screen;
//   - the two Treasury buttons that only brought the pill up are gone (they would do nothing);
//   - nothing else of the assistant is touched: the old Home's box, the action bridge, the file itself.
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
var pass = 0, failed = [];
function ok(label, cond) { if (cond) { pass++; console.log('✓ ' + label); } else { failed.push(label); console.log('✗ ' + label); } }

var pg = rd('src/app/page.jsx');
// the code without its notes ({/* ... */} in the screen part and whole lines that start with //): a note may still say the old words
var code = pg.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('\nA. The pill is gone from every screen');
ok('A1: the page no longer loads the floating pill (no import of NadiaFloatingOverlay)',
  !/import\s+NadiaFloatingOverlay\b/.test(pg) && !/from\s+['"][^'"]*NadiaFloatingOverlay['"]/.test(code));
ok('A2: the page no longer shows it (no <NadiaFloatingOverlay ...>)', !/<NadiaFloatingOverlay\b/.test(code));

// nobody else shows it either
function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    var p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p, out); } else if (/\.(jsx?|tsx?)$/.test(e.name)) { out.push(p); }
  });
  return out;
}
var users = walk(path.join(ROOT, 'src'), []).filter(function (f) {
  if (/NadiaFloatingOverlay\.jsx$/.test(f) || /WhatsNewWidget\.jsx$/.test(f)) { return false; }
  var s = fs.readFileSync(f, 'utf8');
  return /<NadiaFloatingOverlay\b/.test(s) || /import[^\n]*NadiaFloatingOverlay/.test(s);
});
ok('A3: no other screen shows or loads it (' + (users.length ? users.map(function (f) { return path.relative(ROOT, f); }).join(', ') : 'none') + ')', users.length === 0);
ok('A4: the words on the pill are in no running code of the page ("Wake Nadia")', !/Wake Nadia/.test(code));

console.log('\nB. Treasury: the two buttons that only brought the pill up are gone');
ok('B1: no "Wake Nadia" button and no "Sleep Nadia" button', !/Wake Nadia|Sleep Nadia/.test(code));
ok('B2: nothing sets the Treasury wake mark any more', !/setNadiaWokenInTab\([^\n]*treasury:\s*true/.test(code));
ok('B3: the Export button beside them is still there', /📥 Export/.test(code));

console.log('\nC. Nothing else of the assistant is touched');
ok('C1: the pill file is still on disk (nothing deleted)', fs.existsSync(path.join(ROOT, 'src/components/NadiaFloatingOverlay.jsx')));
ok('C2: the old Home keeps its assistant box and its own wake button',
  /import AIGreeter\b/.test(pg) && /<AIGreeter\b/.test(code) && /Wake \{activePersonaName\}/.test(code) &&
  /greeterSettings\.enabled && nadiaWokenInTab\.dashboard\) \? \(/.test(code));
ok('C3: the action bridge is still mounted once', (code.match(/<NadiaActionBridge\b/g) || []).length === 1);
ok('C4: leaving Home still puts the Home box back to sleep', /tab !== 'dashboard' && nadiaWokenInTab\.dashboard/.test(code));

console.log('\nD. The lists people read say the same');
var wn = rd('src/components/WhatsNewWidget.jsx');
ok('D1: What\'s New tells people the button is gone', /version: 'v55\.83-AJI'[^\n]*Wake Nadia button removed/.test(wn));
var reg = JSON.parse(rd('__tests__/fixtures/hub-screen-register.json')).rows;
ok('D2: the screen register no longer lists the Treasury buttons',
  reg.filter(function (r) { return r.d === 'treasury' && /Wake Nadia|Sleep Nadia/.test(r.nm); }).length === 0);
var guide = rd('src/lib/menu-guide-data.json');
ok('D3: the Help menu guide no longer lists them', !/Wake Nadia|Sleep Nadia/.test(guide));

console.log('\nE. The page still reads as code');
var parser = null;
try { parser = require('@babel/parser'); } catch (e) { parser = null; }
if (parser) {
  var err = '';
  try { parser.parse(pg, { sourceType: 'module', plugins: ['jsx'], errorRecovery: false }); } catch (e2) { err = String(e2 && e2.message); }
  ok('E1: page.jsx has no broken bracket or tag' + (err ? ' (' + err + ')' : ''), !err);
} else {
  console.log('  (E1 skipped: the code reader is not installed here)');
}

console.log('\nv55.83-AJI Wake Nadia removed: ' + pass + ' passed, ' + failed.length + ' failed');
if (failed.length) { failed.forEach(function (x) { console.log('  - ' + x); }); process.exit(1); }
