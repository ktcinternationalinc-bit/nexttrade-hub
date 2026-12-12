// The Accounting portal (12 Dec 2026): /tax-pack is now a thin page that mounts src/components/accounting-portal/AccountingPortal.jsx.
// The older static checks read "the Tax pack screen" as one file; this gives them the screen's whole source (the page + the portal
// shell files) and loads one portal file in node with its relative imports compiled the same way (sucrase) and the browser-only
// imports stubbed. The Data build's sections (PortalTransactions … PortalDocuments) are NOT part of the shell's source.
var path = require('path'); var fs = require('fs'); var Module = require('module');

var SHELL_FILES = ['AccountingPortal.jsx', 'PortalReports.jsx', 'PortalHome.jsx', 'PortalTax.jsx', 'PortalHistory.jsx', 'portal-export.js', 'portal-menu.js', 'portal-theme.js'];
var DATA_FILES = ['PortalTransactions.jsx', 'PortalSales.jsx', 'PortalPurchases.jsx', 'PortalJournal.jsx', 'PortalClose.jsx', 'PortalDocuments.jsx'];

function portalDir(root) { return path.join(root, 'src/components/accounting-portal'); }
// the page and the portal shell, one text (what the old checks called the Tax pack page)
function portalSource(root) {
  return [fs.readFileSync(path.join(root, 'src/app/tax-pack/page.jsx'), 'utf8')].concat(SHELL_FILES.map(function (f) { return fs.readFileSync(path.join(portalDir(root), f), 'utf8'); })).join('\n');
}
// load one portal file; stubs: { 'import specifier as written': moduleExports }
function loadPortal(root, file, stubs) {
  var dir = portalDir(root); var cache = {}; var sucrase = require(path.join(root, 'node_modules/sucrase'));
  function load(full) {
    if (cache[full]) { return cache[full].exports; }
    var m = new Module(full, module); m.filename = full; m.paths = Module._nodeModulePaths(path.dirname(full)); cache[full] = m;
    m.require = function (name) {
      if (stubs && Object.prototype.hasOwnProperty.call(stubs, name)) { return stubs[name]; }
      if (name.charAt(0) === '.') {
        var target = path.resolve(path.dirname(full), name);
        var hit = ['', '.jsx', '.js'].map(function (e) { return target + e; }).filter(function (p) { return fs.existsSync(p) && fs.statSync(p).isFile(); })[0];
        if (hit && hit.indexOf(dir) === 0) { return load(hit); }
        return require(hit || target);
      }
      return require(require.resolve(name, { paths: [root] }));
    };
    var code = sucrase.transform(fs.readFileSync(full, 'utf8'), { transforms: ['jsx', 'imports'], jsxRuntime: 'automatic', production: true, filePath: full }).code;
    m._compile(code, full);
    return m.exports;
  }
  return load(path.join(dir, file));
}
// the browser-only imports every portal file may name
function browserStubs(extra) {
  return Object.assign({ '../../lib/supabase': { supabase: {} }, '../../lib/hub-fetch': { hubFetch: function () { return Promise.reject(new Error('no network in tests')); } },
    '../AccountantPanels': { AccountantBank: function () { return null; }, AccountantCategories: function () { return null; }, accountantCall: function () { return Promise.resolve({ ok: false }); } },
    '../KtcWaveArchivePanel': { __esModule: true, default: function () { return null; }, archiveScope: function () { return Promise.resolve([]); } },
    '../MonthlyBankStatements': { __esModule: true, default: function () { return null; } },
    '../BankStatementsPortal': { __esModule: true, default: function () { return null; } } }, extra || {});
}

module.exports = { SHELL_FILES: SHELL_FILES, DATA_FILES: DATA_FILES, portalDir: portalDir, portalSource: portalSource, loadPortal: loadPortal, browserStubs: browserStubs };
