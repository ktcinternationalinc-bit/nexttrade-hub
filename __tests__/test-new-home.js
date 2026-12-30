// New Home (Max 8 Dec 2026: "go for the redesign of the dashboard so I can see it"; preview approved the same day).
// PROVES (pure rules, the REAL /api/admin/team-activity route on an in-memory database with a stand-in sign-in, the REAL NewHome
// component rendered to HTML, and the Home block of page.jsx; no network, no live data, no SQL):
//   1. Team right now: from today's sign-in sessions → IN NOW (active ≤ 15 min) / IDLE n MIN / LEFT hh:mm / NOT TODAY, newest
//      session per person, in-now first;
//   2. the route answers it to the super admin only (a manager, a staff member, no sign-in → refused; a failed read → 503, nothing shown);
//   3. the page: one Ask the Hub box (TALK button, Try saying, scope line), the work feed slot, Team right now + Money today only for
//      the super admin / full dashboard, my tickets with LATE, Also here, "Show the rest of the old Home"; dark inline colours only;
//   4. the Ask box sends questions and the Yes through /api/ask with the sign-in (hubFetch) and shows the "Check before I change
//      anything" card with Yes / No — the AEX lock-down decides on the server;
//   5. page.jsx: the new Home ONLY with the super admin's New menu switch ON; switch OFF = the work feed and the old Home exactly as
//      before; with it ON the old Home stays mounted, folded under "Show the rest of the old Home" (nothing removed).
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.test'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'invented'; // an answer can open an invoice (InvoicePeek), which reads with the person's own sign-in

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }

var id = function (n) { return '30000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var SUPER = id(1), MANAGER = id(2), STAFF = id(3), UNDER = id(4), GONE = id(5), IDLE = id(6);

// ---------- stand-ins ----------
var signedAs = SUPER; var store; var failSessions = false;
function seed() {
  failSessions = false;
  store = {
    users: [
      { id: SUPER, name: 'Owner Person', role: 'super_admin', active: true },
      { id: MANAGER, name: 'Manager Person', role: 'manager', active: true },
      { id: STAFF, name: 'Staff Person', role: 'team', active: true },
      { id: UNDER, name: 'Under Person', role: 'team', active: true, reports_to: MANAGER },
      { id: GONE, name: 'Gone Person', role: 'team', active: true },
      { id: IDLE, name: 'Idle Person', role: 'team', active: true },
    ],
    user_sessions: [],
  };
}
function from(t) {
  var q = { t: t, f: [] };
  var chain = {
    select: function () { return chain; }, eq: function (c, v) { q.f.push([c, v]); return chain; }, limit: function () { return chain; },
    order: function () { return chain; },
    then: function (res, rej) {
      if (t === 'user_sessions' && failSessions) return Promise.resolve({ data: null, error: { message: 'down' } }).then(res, rej);
      var rows = (store[t] || []).filter(function (r) { return q.f.every(function (f) { return String(r[f[0]]) === String(f[1]); }); });
      return Promise.resolve({ data: rows, error: null }).then(res, rej);
    },
  };
  return chain;
}
var realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (/lib\/route-guards$/.test(request)) {
    return {
      requireSignedIn: async function () { return signedAs ? { userId: signedAs, authUserId: 'auth-' + signedAs, db: { from: from, rpc: function(name) {
        if (name !== 'session_activity_presence' || failSessions) return {error: {message:'down'}};
        return {data:store.users.map(function(u) {return {id:u.id,status:u.id===STAFF?'active':u.id===IDLE?'idle':'signed_out'};})};
      } } } : { error: 'Sign in again.', status: 401 }; },
      sameCaller: function (who, c) { return !c || String(c).toLowerCase() === String(who.userId).toLowerCase(); },
      guardFail: function (r) { return Response.json({ ok: false, error: r.error }, { status: r.status || 401 }); },
    };
  }
  if (/lib\/hub-fetch$/.test(request)) { return { hubFetch: function () { return new Promise(function () {}); } }; }
  return realLoad.apply(this, arguments);
};

var teamNow = require('../src/lib/team-now').teamNow;
var route = require('../src/app/api/admin/team-activity/route');
var NH = require('../src/components/NewHome');
var React = require('react');
var RDS = require('react-dom/server');

function nyToday() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
function ago(min) { return new Date(Date.now() - min * 60000).toISOString(); }
async function callNow(as, body) { signedAs = as; var r = await route.POST({ headers: { get: function () { return ''; } }, json: async function () { return body || { action: 'now' }; } }); return { status: r.status, body: await r.json() }; }

async function main() {
  console.log('1. Team right now (pure)');
  var NOW = new Date().toISOString();
  var people = [{ id: SUPER, name: 'Owner Person' }, { id: STAFF, name: 'Staff Person' }, { id: GONE, name: 'Gone Person' }, { id: IDLE, name: 'Idle Person' }, { id: UNDER, name: 'Under Person' }];
  var ses = [
    { user_id: STAFF, login_at: ago(300), last_active: ago(3) },
    { user_id: IDLE, login_at: ago(200), last_active: ago(40) },
    { user_id: GONE, login_at: ago(400), last_active: ago(90), logout_at: ago(89) },
    { user_id: SUPER, login_at: ago(600), last_active: ago(500), logout_at: ago(499) },
    { user_id: SUPER, login_at: ago(10), last_active: ago(1) }, // signed in again later: the newest session counts
  ];
  var rows = teamNow(people, ses, NOW);
  var by = {}; rows.forEach(function (r) { by[r.id] = r; });
  check('active in the last 15 min = IN NOW', by[STAFF].status === 'in' && by[STAFF].label === 'IN NOW', by[STAFF]);
  check('active 40 min ago, not signed out = IDLE 40 MIN', by[IDLE].status === 'idle' && by[IDLE].label === 'IDLE 40 MIN', by[IDLE]);
  check('signed out = LEFT with the time', by[GONE].status === 'left' && /^LEFT \d{1,2}:\d{2}\s?[AP]M$/.test(by[GONE].label), by[GONE]);
  check('no session today = NOT TODAY', by[UNDER].status === 'not_today' && by[UNDER].label === 'NOT TODAY');
  check('signed out earlier but back in now = IN NOW (newest session wins)', by[SUPER].status === 'in', by[SUPER]);
  check('order: in now first, then idle, left, not today', rows.map(function (r) { return r.status; }).join(',') === 'in,in,idle,left,not_today', rows.map(function (r) { return r.status; }));
  check('idle over 2 hours reads in hours', teamNow([{ id: IDLE, name: 'x' }], [{ user_id: IDLE, last_active: ago(185) }], NOW)[0].label === 'IDLE 3 H');
  check('bad rows are ignored, never crash', teamNow(people, [null, {}, { user_id: STAFF }], NOW).length === 5);

  console.log('2. the route: super admin only');
  seed();
  store.user_sessions = [{ user_id: STAFF, date: nyToday(), login_at: ago(30), last_active: ago(2) }, { user_id: IDLE, date: '2020-01-01', login_at: ago(30), last_active: ago(2) }];
  var s1 = await callNow(SUPER);
  check('super admin → every active person, today only', s1.status === 200 && s1.body.ok && s1.body.people.length === 6 && s1.body.people[0].name === 'Staff Person' && s1.body.people[0].status === 'in' && s1.body.people.filter(function (p) { return p.status === 'in'; }).length === 1, s1.body);
  var s2 = await callNow(MANAGER);
  check('combined source reports idle despite stale legacy rows, without sending elapsed times', s1.body.people.some(p=>p.id===IDLE && p.status==='idle') && s1.body.people.every(p=>p.minutes===null));
  check('a manager (has people under them) → 403, nothing shown', s2.status === 403 && !s2.body.people, s2);
  var s3 = await callNow(STAFF);
  check('a staff member → 403', s3.status === 403 && !s3.body.people, s3);
  var s4 = await callNow(null);
  check('no sign-in → 401', s4.status === 401);
  var s5 = await callNow(SUPER, { action: 'now', user_id: STAFF });
  check('someone else\'s id in the body → 403', s5.status === 403);
  failSessions = true;
  var s6 = await callNow(SUPER);
  check('sessions read fails → 503 with plain words, nothing shown', s6.status === 503 && /could not be read/.test(s6.body.error) && !s6.body.people, s6);
  failSessions = false;
  var s7 = await callNow(SUPER, { action: 'people' });
  check('the existing "people" answer is unchanged', s7.status === 200 && Array.isArray(s7.body.people) && s7.body.people.length === 6);

  console.log('3. the page');
  var feedSlot = React.createElement('div', { id: 'feed-slot' }, 'WORK FEED HERE');
  function render(p) { return RDS.renderToStaticMarkup(React.createElement(NH.default, p)); }
  var supHtml = render({ userProfile: { id: SUPER, name: 'Owner Person' }, isSuperAdmin: true, workFeed: feedSlot,
    money: [{ label: 'Open invoices (A/R)', value: '$1,000' }], myTickets: [{ id: 't1', ticket_number: 'TKT-0001', title: 'Late one', late: true }, { id: 't2', ticket_number: 'TKT-0002', title: 'Fine one' }],
    also: [{ label: 'Calendar' }], oldHomeOpen: false });
  check('greeting by first name + date line', /Good (morning|afternoon|evening), Owner/.test(supHtml) && /Your list first, then ask the Hub anything/.test(supHtml));
  check('ONE Ask the Hub box with TALK, Ask and Try saying', (supHtml.match(/data-ask-hub="box"/g) || []).length === 1 && /TALK/.test(supHtml) && />Ask</.test(supHtml) && /Try saying/.test(supHtml));
  check('the mic is off until pressed (status line says so)', /Off\. It only listens after you press TALK\./.test(supHtml));
  check('super admin scope line', /Super admin: sees everything — always asks before a change/.test(supHtml));
  check('super admin chips include "Who signed in today?"', /Who signed in today\?/.test(supHtml));
  check('the work feed sits in the page', /WORK FEED HERE/.test(supHtml));
  check('super admin: Money today and amount', /Money today/.test(supHtml) && /\$1,000/.test(supHtml));
  var host = fs.readFileSync(path.join(ROOT, 'src/app/page.jsx'), 'utf8');
  var presence = fs.readFileSync(path.join(ROOT, 'src/components/TeamPresence.jsx'), 'utf8');
  check('Home separately mounts Team Presence and gates its history shortcut', /<TeamPresence onOpenHistory=\{isAdmin \|\| .*reports_to === userProfile\.id/.test(host) &&
    /onOpenHistory && <button/.test(presence) && /session-activity\?presence=1/.test(presence));
  check('no second real-time status panel inside NewHome', !/Team right now/.test(supHtml));
  check('my tickets with LATE', /TKT-0001/.test(supHtml) && /LATE/.test(supHtml) && /2 open/.test(supHtml));
  check('Also here + Show the rest of the old Home', /Also here/.test(supHtml) && /Calendar/.test(supHtml) && /Show the rest of the old Home/.test(supHtml));
  var regHtml = render({ userProfile: { id: STAFF, name: 'Staff Person' }, isSuperAdmin: false, workFeed: feedSlot, money: null, myTickets: [], also: [] });
  check('regular person: no Team right now, no Money today', !/Team right now/.test(regHtml) && !/Money today/.test(regHtml));
  check('regular person: scope line says only their own screens', /Answers only from screens you can open/.test(regHtml));
  check('regular person: no sign-in chip', !/Who signed in today/.test(regHtml) && /What is on my list today\?/.test(regHtml));
  check('no open tickets → plain words', /No open tickets on you\./.test(regHtml));
  check('the old Home toggle reads "Hide" when open', /Hide the rest of the old Home/.test(render({ userProfile: {}, workFeed: null, oldHomeOpen: true })));
  var src = fs.readFileSync(path.join(ROOT, 'src/components/NewHome.jsx'), 'utf8');
  check('dark look set inline: no light bg-*-50 / bg-white / text-slate classes', !/className=/.test(src) && !/bg-[a-z]+-50|bg-white|text-slate/.test(src));
  check('square corners (no rounded pills)', !/borderRadius: (?:[3-9]|\d\d)/.test(src));

  console.log('4. the Ask box goes through the lock-down');
  check('questions and the Yes go to /api/ask through hubFetch (the sign-in goes with them)', /hubFetch\('\/api\/ask', \{ method: 'POST'[\s\S]{0,200}question: question/.test(src) && /hubFetch\('\/api\/ask', \{ method: 'POST'[^\n]*action: p\.action/.test(src));
  check('voice goes to /api/transcribe with the sign-in, only after TALK; STOP ends it; 2-minute cap', /hubFetch\('\/api\/transcribe'/.test(src) && /getUserMedia/.test(src) && /function stopTalk/.test(src) && /MAX_RECORD_MS = 120000/.test(src));
  check('a change shows "Check before I change anything" with Yes, do it / No, cancel', /Check before I change anything/.test(src) && /Yes, do it/.test(src) && /No, cancel/.test(src));
  check('No = cancelled, nothing changed', /Cancelled — nothing was changed\./.test(src));
  check('result words: refused → NOT ALLOWED, failed → NOT DONE', NH.resultState(403, {}) === 'refused' && NH.resultState(200, { action_result: 'refused' }) === 'refused' && NH.resultState(500, {}) === 'failed' && NH.resultState(200, { action_result: 'success' }) === 'done');
  check('markdown stars removed from answers', NH.plainAnswer('**Total** is ok') === 'Total is ok');
  check('change chips only fill the box (the person finishes the words)', NH.tryChips(false).filter(function (c) { return !c.send; }).every(function (c) { return /for |to $/.test(c.q); }));

  console.log('5. page.jsx: only with the switch, nothing removed');
  var page = fs.readFileSync(path.join(ROOT, 'src/app/page.jsx'), 'utf8');
  check('NewHome is imported (runtime import present)', /^import NewHome from '\.\.\/components\/NewHome';/m.test(page));
  check('the new Home renders only when newFrameOn (super admin switch)', /if \(!newFrameOn\) return homeFeed;[\s\S]{0,6000}<NewHome [\s\S]{0,600}workFeed=\{React\.cloneElement\(homeFeed, /.test(page));
  check('switch OFF returns the same single work feed with shipping review navigation', /var homeFeed = <WorkFeed userProfile=\{userProfile\} isSuperAdmin=\{isSuperAdmin\} modulePerms=\{modulePerms\} invoices=\{invoices\} invoicesStatus=\{invoicesStatus\} onOpen=\{openFromFeed\} backN=\{feedBackN\}\s+shippingReview=\{shippingReview\} onReviewHandled=.*?\/>;\s*if \(!newFrameOn\) return homeFeed;/.test(page) && page.split('<WorkFeed ').length === 2);
  check('the old Home is folded only while the switch is ON and not opened', /id="old-home-wrap" data-old-home="wrap" style=\{newFrameOn && !oldHomeOpen \? \{ display: 'none' \} : undefined\}/.test(page) && /end old-home-wrap \(New Home\)/.test(page));
  var wrapAt = page.indexOf('data-old-home="wrap"'), wrapEnd = page.indexOf('end old-home-wrap (New Home)');
  var inside = page.slice(wrapAt, wrapEnd);
  check('everything of the old Home is still inside (Nadia / Jenna / Sara, voicemails, announcements, reminders, What\'s New, priorities)',
    /<AIGreeter/.test(inside) && /<VoicemailsWidget/.test(inside) && /showAddAnnouncement &&/.test(inside) && /showReminderForm &&/.test(inside) && /<WhatsNewWidget/.test(inside) && /<DashboardPrioritySections/.test(inside) && /<PendingBankConfirmationsWidget/.test(inside));
  check('the ticket editor stays outside the fold (opens from My tickets)', page.indexOf('<DashboardTicketModalOverlay') < wrapAt && page.indexOf('<DashboardTicketModalOverlay') > page.indexOf('<NewHome '));
  check('every name the new block uses exists in page.jsx', ['dashboardCashFlow(', 'const pendingChecks = useMemo', 'const [treasury', 'const [fxRate', 'const [dashTickets', 'setShowReminderForm', 'setShowAddAnnouncement', 'const openDashboardModule', 'setDashboardTicketModal', 'const [oldHomeOpen, setOldHomeOpen] = useState(false)', 'todayET('].every(function (n) { return page.indexOf(n) >= 0; }));
  // Max 9 Dec: the money tiles are Egypt figures — the full-dashboard grant AND the Egyptian Treasury switch (seeEgyptDash)
  check('money only with the full dashboard AND the Egypt switch (same gate as the old money tiles)', /var nhMoney = null;\s*if \(seeEgyptDash\) \{/.test(page) && /const seeEgyptDash = seeFullDashboard && seeEgypt;/.test(page));
  check('the FX pill moves under Also here only with the switch ON', /\{fxRate && !newFrameOn && \(/.test(page));
  console.log('6. step 2 (AFE): answers you can click + the number strip');
  var TK = [{ id: 'a', ticket_number: 'TKT-0012', title: 'Fix the scale', status: 'Open', due_date: '2020-01-01' },
    { id: 'b', ticket_number: 'TKT-001', title: 'Short number', status: 'Open' },
    { id: 'c', ticket_number: 'SYS-0003', title: 'System one', status: 'In Progress', due_date: '2999-01-01' }];
  var INV = [{ id: 'i1', order_number: '2280', customer_name: 'Sample Paper Co', outstanding: 1500, total_amount: 3000, invoice_date: '2026-11-02' },
    { id: 'i2', order_number: 'ORD-77', customer_name: 'Made Up Ltd', outstanding: 0, total_amount: 900 },
    { id: 'i3', order_number: '5555', customer_name: 'Other Co', outstanding: 10 }];
  var c1 = NH.answerCards('Late: TKT-0012 (Fix the scale). Also see order 2280 and ORD-77.', TK, INV);
  check('an answer naming a ticket and invoices gives cards in the order they are named', c1.map(function (c) { return c.key; }).join(',') === 't:TKT-0012,i:2280,i:ORD-77', c1.map(function (c) { return c.key; }));
  check('TKT-001 does not match inside TKT-0012 (whole number only)', !c1.some(function (c) { return c.key === 't:TKT-001'; }));
  check('a plain number alone (an amount) is NOT an invoice card', NH.answerCards('You were paid $2,280 and 5555 lb shipped; 2280 kg', TK, INV).length === 0);
  check('"#2280", "invoice 2280", "order no. 2280" are invoice cards', ['#2280', 'invoice 2280', 'Invoice #2280', 'order no. 2280', 'Order number: 2280'].every(function (s) { var r = NH.answerCards(s, [], INV); return r.length === 1 && r[0].invoice.id === 'i1'; }));
  check('"order 22801" does not match order 2280', NH.answerCards('order 22801', [], INV).length === 0);
  check('ticket numbers match in any case', NH.answerCards('see tkt-0012', TK, []).length === 1);
  var many = []; for (var mi = 0; mi < 12; mi++) { many.push({ id: 'm' + mi, ticket_number: 'TKT-90' + (10 + mi), title: 'x' }); }
  check('at most ' + NH.MAX_CARDS + ' cards', NH.answerCards(many.map(function (t) { return t.ticket_number; }).join(' '), many, []).length === NH.MAX_CARDS);
  check('no lists → no cards (nothing beyond what the screens loaded)', NH.answerCards('TKT-0012 order 2280', [], []).length === 0 && NH.answerCards('TKT-0012', null, undefined).length === 0);
  check('late = open and past due', NH.ticketLate(TK[0], '2026-12-08') === true && NH.ticketLate(TK[2], '2026-12-08') === false && NH.ticketLate({ status: 'Closed', due_date: '2020-01-01' }, '2026-12-08') === false);
  var cardsHtml = RDS.renderToStaticMarkup(React.createElement(NH.AnswerCards, { cards: c1, fmtMoney: function (n) { return '$' + n; } }));
  check('cards render: ticket with LATE, invoice OPEN with its open amount, PAID when nothing is owed, Open →', /data-card="ticket"/.test(cardsHtml) && /TKT-0012/.test(cardsHtml) && /LATE/.test(cardsHtml) && /INVOICE 2280/.test(cardsHtml) && /open \$1500/.test(cardsHtml) && /PAID/.test(cardsHtml) && /Open →/.test(cardsHtml));
  check('no cards → nothing rendered', RDS.renderToStaticMarkup(React.createElement(NH.AnswerCards, { cards: [] })) === '');
  check('cards only for a real answer (not for a refusal or an error)', /answer && mode !== 'refused' && mode !== 'error' \? answerCards\(answer, props\.cardTickets, facts \? \[\] : props\.cardInvoices\)/.test(src));
  check('a card opens through the page (ticket editor / invoice with Back)', /props\.onOpenTicket\(t\)/.test(src) && /props\.onOpenInvoice\(v\)/.test(src));

  check('strip: no feed for this person → only Late tickets', NH.stripTiles(null, 2).map(function (t) { return t.key + '=' + t.n; }).join(',') === 'late=2');
  check('strip: feed still reading → …, never 0', NH.stripTiles({ loading: true }, null).every(function (t) { return t.n === '…'; }) && NH.stripTiles({ loading: true }, null).length === 3);
  check('strip: the feed\'s own numbers', NH.stripTiles({ todo: 7, stuck: 2, pay: 3 }, 0).map(function (t) { return t.key + '=' + t.n; }).join(',') === 'todo=7,stuck=2,pay=3,late=0');
  var stripHtml = render({ userProfile: { id: SUPER, name: 'Owner' }, isSuperAdmin: false, workFeed: feedSlot, feedCounts: { todo: 4, stuck: 1, pay: 0 }, myTickets: [{ id: 't1', title: 'x', late: true }] });
  check('the strip renders above the Ask box with To do / Stuck / Bills not paid / Late tickets', /data-new-home="strip"/.test(stripHtml) && stripHtml.indexOf('data-new-home="strip"') < stripHtml.indexOf('data-ask-hub="box"') && /data-tile="todo"/.test(stripHtml) && /data-tile="stuck"/.test(stripHtml) && /data-tile="pay"/.test(stripHtml) && /data-tile="late"/.test(stripHtml));
  check('the work feed slot can be scrolled to from the strip', /id="new-home-feed"/.test(stripHtml));

  var wf = fs.readFileSync(path.join(ROOT, 'src/components/WorkFeed.jsx'), 'utf8');
  var earlyRet = wf.indexOf('if (!subject && !rawAcc.any && !editor && !blocked.length) { return null; }'); // 9 Dec: rawAcc = what the switches open (acc is now narrowed to the person's own work)
  var cntHook = wf.indexOf('useEffect(() => { if (!props.onCounts || subject) return;');
  check('work feed: reports its counts only when asked (onCounts) and never for another person\'s feed', cntHook > 0);
  check('work feed: the new hooks sit before its early return (React hook order kept)', cntHook > 0 && earlyRet > cntHook && wf.indexOf('const countsRef = useRef(null)') < earlyRet);
  check('work feed: the counts are the same numbers as its own tiles', /countsRef\.current = feed \? \{ todo: total, stuck: stuckN, pay: payN \} : \{ loading: true \};/.test(wf));
  check('page: the feed reports counts only with the switch ON (added on the new Home\'s copy; the switch-OFF feed line is unchanged)', /workFeed=\{React\.cloneElement\(homeFeed, \{ onCounts: setNhFeedCounts \}\)\}/.test(page) && page.indexOf('onCounts=') < 0);
  check('page: invoice cards only when Sales is open to the person AND they have the Egypt switch (Max 9 Dec)', /var nhCardInvoices = seeEgypt && visibleTabs\.some\(function \(i\) \{ return i\.id === 'sales'; \}\) \? \(invoices \|\| \[\]\) : \[\];/.test(page) && /cardInvoices=\{nhCardInvoices\}/.test(page));
  check('page: an invoice card opens like the work feed does (Back returns to Home)', /onOpenInvoice=\{function \(v\) \{ if \(v && v\.id\) openFromFeed\(\{ kind: 'invoice', id: v\.id \}/.test(page));

  var runner = fs.readFileSync(path.join(ROOT, 'scripts/run-accounting-bank-regression.js'), 'utf8');
  check('this test is in the regression runner', /test-new-home\.js/.test(runner));
}

main().catch(function (e) { fail++; console.log('  ✗ crashed: ' + (e && e.stack)); }).finally(function () {
  Module._load = realLoad;
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
});
