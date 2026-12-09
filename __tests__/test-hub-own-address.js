// Hub's own address (Max 9 Dec: "we need this" — hub.ktcus.com). The order-alert email link and both notification email
// "Open NextTrade Hub" links follow NEXT_PUBLIC_APP_URL (set in Vercel to https://hub.ktcus.com), and fall back to the old
// https://nexttrade-hub.vercel.app address (which keeps working) when it is not set. Reads the real route files.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 300))); }
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }
console.log('Hub own address — links follow NEXT_PUBLIC_APP_URL, old address as fallback');

var EXPR = "String(process.env.NEXT_PUBLIC_APP_URL || 'https://nexttrade-hub.vercel.app').replace(/\\/+$/, '')";
var om = read('src/app/api/accounting/order-monitor/route.js');
check('order monitor: HUB_URL comes from NEXT_PUBLIC_APP_URL with the old address as fallback', om.indexOf('var HUB_URL = ' + EXPR + ';') >= 0);
check('order monitor: no fixed vercel.app address left besides the fallback', (om.match(/nexttrade-hub\.vercel\.app/g) || []).length === 1);
check('order monitor: the Hub link still uses HUB_URL', om.indexOf("hub: HUB_URL + '/?order=' + o.id") >= 0);

var nt = read('src/app/api/notify/route.js');
check('notify email: Open NextTrade Hub link follows the address setting', nt.indexOf('<a href="${' + EXPR + '}" style="color: #3b82f6;">Open NextTrade Hub</a>') >= 0);
check('notify email: no fixed vercel.app link left', nt.indexOf('href="https://nexttrade-hub.vercel.app"') < 0);
var tt = read('src/app/api/notify/test/route.js');
check('test email: Open NextTrade Hub link follows the address setting', tt.indexOf("<a href=\"' + " + EXPR + " + '\" style=\"color:#3b82f6;\">Open NextTrade Hub</a>") >= 0);
check('test email: no fixed vercel.app link left', tt.indexOf('href="https://nexttrade-hub.vercel.app"') < 0);

// the expression itself: set → new address (trailing slash trimmed); not set → old address
function resolve(v) { var process = { env: { NEXT_PUBLIC_APP_URL: v } }; return eval(EXPR); }
check('set to https://hub.ktcus.com → https://hub.ktcus.com', resolve('https://hub.ktcus.com') === 'https://hub.ktcus.com');
check('trailing slash trimmed', resolve('https://hub.ktcus.com/') === 'https://hub.ktcus.com');
check('not set → old address still used', resolve(undefined) === 'https://nexttrade-hub.vercel.app');
check('empty → old address still used', resolve('') === 'https://nexttrade-hub.vercel.app');

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);
