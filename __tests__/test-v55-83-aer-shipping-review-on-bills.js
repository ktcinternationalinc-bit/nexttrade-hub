// v55.83-AER (Max 8 Dec 2026: "is there a purpose to have these shipping bills to review on this page? ... would probably look better on
// the bills validation page") — the box moves from Warehouse check to the Bills list, readable (light box, dark text set inline).
var fs = require('fs'); var path = require('path');
var s = fs.readFileSync(path.join(__dirname, '..', 'src/components/BillsTab.jsx'), 'utf8');
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; console.log('  ✗ ' + m); } }
ok(/const shippingReviewBills = canView \? bills\.filter\(/.test(s), 'list is built for everyone who can see bills, not only inside Warehouse check');
// v55.83-AIB: inbound trucking issues (shipment_inbound_*) are left out of this outbound list; they show under the bill's own flags
ok(/validation_status !== 'validated' && !bill\.price_resolved_at && bill\.price_check\?\.flags\?\.some\(flag => flag\.code\?\.startsWith\('shipment_'\)( && !flag\.code\.startsWith\('shipment_inbound_'\))?\)/.test(s), 'still only NOT validated bills with an open shipping flag');
var wc = s.indexOf("{panel === 'weightcheck' && canWeightCheck && <>");
ok(wc > 0, 'Warehouse check panel still there');
ok(s.indexOf('data-testid="shipping-review"', wc) < 0 || s.indexOf('data-testid="shipping-review"', wc) > s.indexOf('<WeightCheckPanel', wc) + 400, 'the box is no longer inside Warehouse check');
var box = s.indexOf('data-testid="shipping-review"');
ok(box > 0 && box < wc, 'the box sits on the Bills list, above the panels');
// realigned at AEV (Max 8 Dec: "Why is this shipping bills to review on the warehouse check validation part?"): only on the plain Bills list, no tool open
// moved by the one-line bill (Max 24 Dec 2026: "This part, more than anything, needs to be cleaned up"): a box above the list says how many, a click opens it
ok(/\{canView && panel !== 'weightcheck' && shippingReviewBills\.length > 0 && <div data-testid="shipping-review"[^>]*id="nt-bills-box-review" hidden=\{box !== 'review'\}/.test(s), 'shown only when there is something to review and Warehouse check is not open');
ok(/shippingReviewBills\.length > 0 && \{ key: 'review', label: 'Shipping to review', line: shippingReviewBills\.length \+ [^\n]*' to check', ask: true \}/.test(s), 'its box says how many bills wait, with the yellow mark, without opening it');
var seg = s.substring(box, s.indexOf('id="nt-bills-box-extra"', box));
ok(/style=\{\{ background: '#ffffff', color: '#0f172a'/.test(seg), 'white box with dark text set inline (dark skin cannot grey it)');
ok(seg.indexOf('bg-white') < 0 && !/text-slate-\d/.test(seg) && seg.indexOf('border-slate') < 0, 'no bg-white / text-slate / border-slate classes the dark skin overrides');
ok(/openValidationFor\(bill\)/.test(seg) && /'Open validation' : 'Open bill'/.test(seg), 'Open validation link kept (Open bill without manage rights)');
console.log('AER shipping review on Bills: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { process.exit(1); }
