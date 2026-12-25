// v55.83-AEV (Max 8 Dec 2026)
// 1. "make sure the fonts are darker than the background. You do this all the time" — inside a white panel
//    (.hub-light or .nt-paper) the dark skin's light text colours are turned back to dark.
// 2. "RTM wires should be under WIRES in new menu" — RTM Wires sits right under Wires in USA · Money out.
// 3. "Why is this shipping bills to review on the warehouse check validation part?" — the box shows only on the
//    plain Bills list, not when a tool (Warehouse check, Reports, …) is open.
var fs = require('fs'), path = require('path');
var root = path.join(__dirname, '..');
function R(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } }

var css = R('src/app/globals.css');
['text-slate-700', 'text-slate-600', 'text-blue-800', 'text-emerald-800', 'text-amber-800', 'text-red-800'].forEach(function (c) {
  ok(css.indexOf('.hub-light .' + c) >= 0 && css.indexOf('.nt-paper .' + c) >= 0, 'white panel keeps ' + c + ' dark');
});
var block = css.slice(css.indexOf('v55.83-AEV'));
ok(/#0f172a !important/.test(block) && /#334155 !important/.test(block) && /#1e3a8a !important/.test(block) && /#065f46 !important/.test(block), 'dark colours used (slate 900/700, blue 900, emerald 800)');

var reg = JSON.parse(R('src/lib/hub-nav-registry.json'));
function screens(id) { var g = reg.groups ? reg.groups : reg; var list = Array.isArray(g) ? g : (g.groups || []); var out = null; list.forEach(function (x) { if (x.id === id) out = x.screens.map(function (s) { return s.id; }); }); return out; }
var out = screens('usa_out'), bank = screens('bank');
ok(out && out.indexOf('wires') >= 0 && out.indexOf('bank_rtm_wires') === out.indexOf('wires') + 1, 'RTM Wires right under Wires in USA · Money out');
ok(bank && bank.indexOf('bank_rtm_wires') < 0, 'RTM Wires no longer under Bank');

var rw = R('src/components/RtmWirePlans.jsx');
ok(/aria-label="RTM wires set up before the bank line" className="hub-light /.test(rw), 'RTM wires section is a .hub-light white panel');

var bills = R('src/components/BillsTab.jsx');
ok(bills.indexOf('{canView && ' + "panel !== 'weightcheck'" + ' && shippingReviewBills.length > 0 && <div data-testid="shipping-review"') >= 0 /* moved by the one-line bill (24 Dec 2026) */, 'Shipping bills to review only on the plain Bills list (not on Warehouse check)');

var F = "panel !== 'weightcheck'";
ok(bills.indexOf('{' + F + ' && <>') >= 0 && bills.indexOf('<div className={tableStyles.searchBar}>') > bills.indexOf('{' + F + ' && <>'), 'Warehouse check open: search + filter bars hidden');
ok(bills.indexOf('{canView && ' + F + ' && <AdvancesPanel') >= 0 && bills.indexOf('{canView && ' + F + ' && <FundsHeldPanel') >= 0, 'Warehouse check open: Advances held + Funds with RTM / NexTrade hidden');
ok(bills.indexOf('{' + F + ' && <div className={tableStyles.drawer + ' + "' '" + ' + tableStyles.dueLookup} id="nt-bills-box-owe"') >= 0 && bills.indexOf("(panel !== 'weightcheck' || x.key === 'tools' || x.key === 'mailbox')") >= 0 /* moved by the one-line bill (24 Dec 2026) */, 'Warehouse check open: due-by lookup hidden');
ok(bills.indexOf('{' + F + ' && (!oneBill || oneRow) && <BillsTableViewport') >= 0 /* AKE: also not shown while the one bill that was pressed is still being read */ && bills.indexOf('</BillsTableViewport>}') >= 0, 'Warehouse check open: the bills list hidden');
ok(bills.indexOf("{panel === 'weightcheck' && canWeightCheck && <>") >= 0, 'the Warehouse check itself still opens');
var page = R('src/app/page.jsx');
ok(/>v55\.83-A(E[V-Z]|[F-Z][A-Z])</.test(page), 'badge AEV or later');
ok(R('src/components/WhatsNewWidget.jsx').indexOf("version: 'v55.83-AEW'") >= 0, "What's New AEW entry (built as AEV, relabelled at push: the tax build took AEV)");

console.log((fail ? '✗' : '✓') + ' AEV dark text / RTM Wires menu / shipping review: ' + pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
