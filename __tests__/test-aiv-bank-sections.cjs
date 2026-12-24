// v55.83-AIV (Max, 23 Dec 2026, about the Bank screen: "why arent these going under their respective banks in in a separate sections").
// The REAL Bank screen, rendered with invented accounts in the shape of the live ones: one bank reached by a link and by statement
// accounts, a bank with two separate sign-ins, a bank linked twice, cash kept by hand, and another company's accounts.
//   BANK_SECTIONS_PREVIEW=<file.html>  also writes the screen as a still page (for pictures).
'use strict';
const path = require('path'), fs = require('fs'), Module = require('module');
const root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder';
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = m => { m.exports = {}; };
let passed = 0, failed = 0;
function check(label, ok, extra) { if (ok) { passed++; } else { failed++; } console.log((ok ? '  ✓ ' : '  ✗ FAIL: ') + label + (ok ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).slice(0, 900))); }
function stub(file, exp) { const id = require.resolve(file); const m = new Module(id); m.filename = id; m.loaded = true; m.exports = exp; require.cache[id] = m; }

const KTC = 'KTC_BOOKS', RTM = 'RTM_BOOKS', NOW = Date.now();
const day = n => new Date(NOW - n * 86400000).toISOString().slice(0, 10);
const pull = new Date(NOW - 60000).toISOString();
const conn = (id, inst, name, status, extra) => Object.assign({ id, institution_id: inst, institution_name: name, status, wave_business_id: KTC, created_at: '2026-11-07T10:00:00Z', last_synced: status === 'manual' ? null : pull, last_sync_status: status === 'manual' ? null : 'ok', last_sync_error: null, last_successful_posted_date: status === 'manual' ? null : day(1), last_successful_plaid_sync_at: status === 'manual' ? null : pull }, extra || {});
const acct = (cid, id, mask, name, extra) => Object.assign({ connection_id: cid, plaid_account_id: id, mask, name, type: 'depository', wave_business_id: KTC, excluded_wave_business_id: null }, extra || {});
function seed() {
  const conns = [
    conn('pnc', 'ins_13', 'PNC', 'active'), conn('amex1', 'ins_10', 'American Express', 'active'), conn('amex2', 'ins_10', 'American Express', 'active', { last_sync_status: 'error', last_sync_error: 'ITEM_LOGIN_REQUIRED' }),
    conn('ch1', 'ins_56', 'Chase', 'active', { created_at: '2026-11-17T10:00:00Z', last_successful_posted_date: day(30), last_sync_error: 'The bank has not sent anything new to this link since a while.' }), conn('ch2', 'ins_56', 'Chase', 'active', { created_at: '2026-12-02T10:00:00Z' }),
    conn('mt', 'ins_27', 'M&T Bank', 'active'), conn('wf', 'ins_127991', 'Wells Fargo', 'active'), conn('cash', null, 'Cash on Hand', 'manual'),
    conn('rch', null, 'Chase', 'manual', { wave_business_id: RTM }), conn('rl', 'ins_56', 'Chase', 'active', { wave_business_id: RTM })];
  const accts = [
    acct('pnc', 'p1', '1076', 'BUSINESS CHECKING'), acct('pnc', 'p2', '1097', 'BUSINESS CHECKING PLUS'), acct('pnc', 'p3', '1248', 'SAMPLE PAYROLL'), acct('pnc', 'p4', '1704', 'SAMPLE DEPOSITS'),
    acct('amex1', 'a1', '2135', 'Business Gold Card', { type: 'credit' }), acct('amex2', 'a2', '2007', 'Business Platinum Card', { type: 'credit' }),
    acct('ch1', 'c1', '3874', 'CHASE CHECKING'), acct('ch2', 'c1n', '3874', 'CHASE CHECKING'), acct('ch2', 'c2n', '3353', 'CHASE SAVINGS'),
    acct('mt', 'm1', '5303', 'M&T BUSINESS CHECKING'), acct('wf', 'w1', '6229', 'INITIATE BUSINESS CHECKING'), acct('wf', 'w2', '6604', 'BUSINESS MARKET RATE'),
    acct('wf', 'w3', '6861', 'RTM ACCOUNT AT WELLS', { wave_business_id: RTM }), acct('cash', 'k1', 'CASH', 'Cash box'),
    acct('rl', 'r1', '9909', 'RTM OPERATING', { wave_business_id: RTM }), acct('rch', 'r2', '9308', 'RTM OLD CHECKING', { wave_business_id: RTM })];
  [['1187', 'Business Checking (closed)'], ['1194', 'Business Checking (closed)'], ['1213', 'Payroll account'], ['1248', 'Sample payroll'], ['1704', 'Sample deposits']].forEach((x, i) => { conns.push(conn('h' + i, null, i === 2 ? 'PNC Bank' : 'PNC', 'manual')); accts.push(acct('h' + i, 'hs' + i, x[0], x[1])); });
  let n = 0;
  const t = (cid, a, co, d, amt, name, pid) => { n++; return { id: 't' + n, connection_id: cid, account_id: a, wave_business_id: co, date: d, posted_date: d, amount: amt, name, category: null, pending: false, review_status: 'unreviewed', matched_invoice_id: null, plaid_transaction_id: pid || 'bank-' + n }; };
  const txns = [
    t('pnc', 'p1', KTC, day(1), 120, 'SAMPLE FEE'), t('pnc', 'p2', KTC, day(4), -900, 'DEPOSIT SAMPLE'), t('pnc', 'p4', KTC, day(2), -500, 'DEPOSIT *7936'), t('h4', 'hs4', KTC, day(3), -500, 'DEPOSIT xxxxx7936', 'manual-aa1'), t('h4', 'hs4', KTC, day(40), -700, 'DEPOSIT OLD SAMPLE', 'manual-aa2'),
    t('h3', 'hs3', KTC, day(5), 2400, 'PAYROLL SAMPLE', 'manual-aa3'), t('h0', 'hs0', KTC, day(200), 80, 'OLD FEE SAMPLE', 'manual-aa4'), t('h2', 'hs2', KTC, day(9), 60, 'FEE SAMPLE', 'manual-aa5'),
    t('amex1', 'a1', KTC, day(1), 45.2, 'CARD PURCHASE'), t('amex2', 'a2', KTC, day(12), 99, 'CARD PURCHASE TWO'), t('ch1', 'c1', KTC, day(33), 200, 'OLDER LINK LINE'), t('ch2', 'c1n', KTC, day(1), 300, 'RENT SAMPLE'), t('ch2', 'c2n', KTC, day(6), -1000, 'TRANSFER SAMPLE'),
    t('mt', 'm1', KTC, day(2), -2500, 'MOBILE DEPOSIT'), t('wf', 'w1', KTC, day(1), 75, 'CHECK 1042'), t('cash', 'k1', KTC, day(3), 40, 'PARKING SAMPLE', 'manual-hand-1'), t('rl', 'r1', RTM, day(1), 10, 'RTM FEE'), t('rch', 'r2', RTM, day(90), 11, 'RTM OLD', 'manual-bb1')];
  return { conns, accts, txns, registry: [{ wave_business_id: KTC, label: 'KTC', is_production: true, writes_enabled: true }, { wave_business_id: RTM, label: 'RTM', is_production: true, writes_enabled: true }] };
}

const React = require(path.join(root, 'node_modules/react')), RS = require(path.join(root, 'node_modules/react-dom/server'));
global.React = React;
stub('@supabase/supabase-js', { createClient: () => ({ from: () => ({ select() { return this; }, range: () => Promise.resolve({ data: [] }) }), auth: {} }) });
stub(path.join(root, 'src/lib/use-bank-visibility.js'), { useBankVisibility: () => ({ canViewBankBalances: true }), refreshBankVisibility() {} });
let company = KTC;
global.window = { localStorage: { getItem: () => company, setItem() {} }, addEventListener() {}, removeEventListener() {}, fetch: () => Promise.resolve({ json: () => ({}) }), dispatchEvent() {} };
const BankTab = require(path.join(root, 'src/components/BankTab.jsx')).default;
const S = require(path.join(root, 'src/lib/bank-sections.js'));
const code = fs.readFileSync(path.join(root, 'src/components/BankTab.jsx'), 'utf8');
const names = []; { const body = code.slice(code.indexOf('export default function BankTab')); const re = /const \[(\w+),\s*set\w+\]\s*=\s*useState\(/g; let m; while ((m = re.exec(body))) { names.push(m[1]); } }
function render(o) {
  o = o || {}; company = o.company || KTC; const D = seed(); if (o.change) { o.change(D); }
  const put = Object.assign({ allConnections: D.conns, allAccounts: D.accts, transactions: D.txns.filter(t => t.wave_business_id === company), invoices: [], bizRegistry: D.registry, siloSel: company, plaidEnv: 'production', plaidStatus: { env: 'production', hasKeys: true }, dupInfo: { loaded: true, groups: 0, parked: 0, removed: 0 }, linkDupInfo: { banks: 0, needs: 0, error: null } }, o.state || {});
  const real = React.useState; let i = 0;
  React.useState = init => { const caller = String(new Error().stack.split('\n')[2] || ''); if (/BankTab/.test(caller)) { const nm = names[i++]; if (nm && Object.prototype.hasOwnProperty.call(put, nm)) { return real(put[nm]); } } return real(init); };
  try { return RS.renderToStaticMarkup(React.createElement(BankTab, { user: { id: 'u' }, supabase: { from: () => ({}) }, modulePerms: o.perms || { 'bank.connections': true, 'bank.view_all_accounts': true }, userProfile: { id: 'u', role: o.role || 'super_admin' }, onGoToBankReview() {} })); }
  catch (e) { return 'CRASH ' + (e && e.stack || e); } finally { React.useState = real; }
}
function part(html, marker) { const i = html.indexOf(marker); if (i < 0) { return ''; } const at = html.lastIndexOf('<', i); const tag = /^<(\w+)/.exec(html.slice(at))[1]; const re = new RegExp('<' + tag + '\\b|</' + tag + '>', 'g'); re.lastIndex = at; let depth = 0, m; while ((m = re.exec(html))) { if (m[0][1] === '/') { if (--depth === 0) { return html.slice(at, m.index + m[0].length); } } else { depth++; } } return html.slice(at); }
const text = h => h.replace(/<style[^]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const sections = h => [...h.matchAll(/data-bank-section="([^"]+)"/g)].map(m => m[1]);
const row = (sec, mask) => part(sec, 'data-account-row="' + mask + '"');

console.log('AIV: one section per bank');
const html = render();
check('1: the real screen renders', !html.startsWith('CRASH') && /data-testid="bank-sign-ins"/.test(html), html.slice(0, 900));
const area = part(html, 'data-testid="bank-sign-ins"');
const heads = [...area.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map(m => m[1].replace('&amp;', '&'));
check('2: one section per bank, A to Z, Cash on Hand last', heads.join(' | ') === 'American Express | Chase | M&T Bank | PNC | Wells Fargo | Cash on Hand', heads);
check('3: the heading counts banks and accounts', /Bank accounts for KTC · 6 banks · 15 accounts/.test(text(area)), text(area).slice(0, 200));
const pnc = part(area, 'aria-label="PNC"');
check('4: PNC holds its link and its statement accounts: 7 accounts, each last four once', /7 accounts/.test(text(pnc)) && ['1076', '1097', '1248', '1704', '1213', '1187', '1194'].every(m => (pnc.match(new RegExp('data-account-row="' + m + '"', 'g')) || []).length === 1), text(pnc).slice(0, 400));
const order = [...pnc.matchAll(/data-account-row="(\d+)"/g)].map(m => m[1]);
check('5: open accounts by last four, closed ones at the bottom with a CLOSED tag', order.join() === '1076,1097,1213,1248,1704,1187,1194' && />Closed</.test(row(pnc, '1187')) && !/\(closed\)/i.test(row(pnc, '1187')) && !/>Closed</.test(row(pnc, '1076')), order);
const c1704 = text(row(pnc, '1704'));
check('6: an account with a link and statements is one row: "Bank link + statements", its 3 lines together, the newest date of both', c1704.includes('Bank link + statements 3 lines ' + day(2)), c1704);
check('7: where the lines come from is said in words', / Bank link 1 line /.test(text(row(pnc, '1076'))) && / Statements 1 line /.test(text(row(pnc, '1213'))) && /no lines yet/.test(row(pnc, '1194')));
const cashS = part(area, 'aria-label="Cash on Hand"');
check('8: cash is kept by hand: no Sync button, no last four', /Kept by hand/.test(text(cashS)) && !/Sync new/.test(cashS) && /Typed by hand/.test(text(cashS)) && !/··CASH/.test(cashS), text(cashS));
check('9: a bank with a link has one Sync button in its heading', heads.slice(0, 5).every(h => (part(area, 'aria-label="' + h.replace('&', '&amp;') + '"').match(/Sync new transactions</g) || []).length === 1));
const amex = part(area, 'aria-label="American Express"');
check('10: two separate sign-ins of one bank are one section; the broken one is named, with its own Reconnect button and Sync', /2 accounts/.test(text(amex)) && /Needs reconnect/.test(text(amex)) && /Reconnect ··2007<\/button>/.test(amex) && (amex.match(/Sync this sign-in/g) || []).length === 2, text(amex));
const chase = part(area, 'aria-label="Chase"');
check('11: a bank linked twice: the account once, the older link under Details', /2 accounts/.test(text(chase)) && (chase.match(/data-account-row="3874"/g) || []).length === 1 && /Older links \(1\)/.test(chase) && /Duplicate accounts \(1\)/.test(chase), text(chase));
check('12: nothing got lost: all 16 lines of the company are still in the list below, the two copies of the 1704 payment included (they are cleaned up apart)', /All \(16\)/.test(text(html)), (/All \(\d+\)/.exec(text(html)) || [])[0]);
const twice = render({ change: D => { ['p4', 'hs4'].forEach((a, i) => D.txns.push(Object.assign({}, D.txns[2], { id: 'eq' + i, account_id: a, connection_id: i ? 'h4' : 'pnc', plaid_transaction_id: i ? 'manual-eq' : 'bank-eq', date: day(20), posted_date: day(20), name: 'SAME WORDS SAMPLE', amount: -300 }))); } });
check('12b: a statement line is never hidden from this screen by itself, also when the bank link has the very same line: removing a double is a separate, confirmed step', /All \(18\)/.test(text(twice)), (/All \(\d+\)/.exec(text(twice)) || [])[0]);
const wf = part(area, 'aria-label="Wells Fargo"');
check('13: another company’s account on a shared sign-in is not in this company’s section', !/6861/.test(wf) && /Shared login/.test(wf) && !/6861/.test(pnc));
const other = render({ state: { showOtherSilos: true } });
check('14: other companies keep their own area, by bank, with the company on each account', /Other companies \(\d+ banks? with accounts not in KTC\)/.test(text(other)) && /RTM ACCOUNT AT WELLS ?RTM/.test(text(other)) && /RTM OLD CHECKING/.test(other), text(other).slice(0, 300));
const rtm = render({ company: RTM });
check('15: RTM’s view: Chase once, with the link and the statement account', !rtm.startsWith('CRASH') && /RTM bank accounts · 2 banks · 3 accounts/.test(text(rtm)) && (rtm.match(/aria-label="Chase"/g) || []).length === 1, text(part(rtm, 'data-testid="bank-sign-ins"')).slice(0, 300));
// folding, Manage, private
const folded = render({ state: { bankFold: { 'active|pnc': true } } });
check('16: a folded bank keeps its heading and Sync button and hides its accounts', /aria-label="PNC"/.test(folded) && !/data-account-row="1076"/.test(folded) && /data-account-row="3874"/.test(folded));
const mng = part(render({ state: { mngOpen: { p4: true } } }), 'aria-label="PNC"');
const box = row(mng, '1704');
check('17: Manage opens the same actions as before, on the account', ['Show its lines', 'Make private', 'Move account to this company', 'Remove from'].every(w => box.includes(w)) && !/Make private/.test(row(mng, '1076')), text(box));
const half = render({ state: { privAcc: { hs4: true }, mngOpen: { p4: true } } });
check('18: only one of the two copies private is said plainly, and one button covers both', /Partly private/.test(row(half, '1704')) && />Make private</.test(row(half, '1704')) && !/>Private</.test(row(half, '1704')));
const full = render({ state: { privAcc: { hs4: true, p4: true } } });
check('19: every copy private: PRIVATE', />Private</.test(row(full, '1704')) && !/Partly/.test(row(full, '1704')));
const staff = render({ role: 'staff', perms: {} });
check('20: without the bank rights there is no Manage, no Reconnect, no Delete, no other companies', !staff.startsWith('CRASH') && !/Manage ▸|>Reconnect(<| ··)|Delete bank link|Other companies \(/.test(staff) && /aria-label="PNC"/.test(staff), (/.{60}(Manage ▸|>Reconnect|Delete bank link|Other companies \().{60}/.exec(staff) || [])[0]);
const picked = render({ state: { acctFilter: 'hs4' } });
check('21: the account list below offers the account once, and picking either copy shows the lines of both', (picked.match(/<option value="p4"/g) || []).length === 1 && !/<option value="hs4"/.test(picked) && /All \(3\)/.test(text(picked)), (/All \(\d+\)/.exec(text(picked)) || [])[0]);
// the rules behind it
const K = S.bankKeys([{ id: 1, institution_id: 'ins_13', institution_name: 'PNC' }, { id: 2, institution_name: 'PNC Bank, N.A.' }, { id: 3, institution_id: 'ins_13' }, { id: 4, institution_name: 'Bank of America' }, { id: 5, institution_name: 'Bank of New York' }, { id: 6 }]);
check('22: a bank is its name, however it is written; two "Bank of …" stay apart; a record without a name stands alone', K({ institution_name: 'pnc' }) === K({ id: 3, institution_id: 'ins_13' }) && K({ institution_name: 'PNC Bank, N.A.' }) === 'pnc' && K({ institution_name: 'Bank of America' }) !== K({ institution_name: 'Bank of New York' }) && K({ id: 6 }) === 'record:6' && S.bankNameKey('M&T Bank') === S.bankNameKey('M and T'));
check('23: columns are fixed, so they line up in every bank, and on a phone each account takes two lines', /grid-template-columns:minmax\(150px,1\.5fr\) 64px 168px minmax\(140px,1fr\) 58px 92px 84px;/.test(html) && /@media\(max-width:760px\)/.test(html));
check('24: moving an account to another company moves its statement copy with it', /for \(const id of statementCopies\(a\)\)/.test(code) && /action: 'assign_account_silo', connection_id: copy\.connection_id/.test(code));

if (process.env.BANK_SECTIONS_PREVIEW) {
  const css = 'body{margin:0;background:#000;color:#fff;font-family:Inter,system-ui,sans-serif}.wrap{max-width:1180px;margin:0 auto;padding:16px}button,select,input{font-family:inherit}*{box-sizing:border-box}.flex{display:flex}.grid{display:grid}.items-center{align-items:center}.items-start{align-items:flex-start}.justify-between{justify-content:space-between}.flex-wrap{flex-wrap:wrap}.gap-1{gap:4px}.gap-2{gap:8px}.gap-3{gap:12px}.gap-4{gap:16px}.space-y-2>*+*{margin-top:8px}.space-y-3>*+*{margin-top:12px}.py-1{padding-top:4px;padding-bottom:4px}.w-full{width:100%}h2,h3{margin:0}';
  const shots = { full: render({ state: { mngOpen: { p4: true }, privAcc: { hs3: true, p3: true, hs4: true } } }) };
  const page = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>' + css + '</style></head><body><div class="wrap">' + part(shots.full, 'data-testid="bank-sign-ins"') + '</div></body></html>';
  fs.writeFileSync(process.env.BANK_SECTIONS_PREVIEW, page); console.log('  still page written');
}
console.log('\nAIV bank sections: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
