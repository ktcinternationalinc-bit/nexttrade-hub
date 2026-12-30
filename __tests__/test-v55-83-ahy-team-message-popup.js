// v55.83-AHY — a team message that must be acknowledged pops up on EVERY screen.
// Max 19 Dec 2026: "you send a notification to the hub ... and they have to acknowledge it"; "It comes as a pop-up on the dashboard".
// PROVES (pure rules, the REAL pop-up rendered to HTML, and the text of page.jsx; no network, no live data, no SQL; invented people):
//   1. who has to acknowledge what: the SAME rule the old Home block and the alarm use, urgent first then oldest first;
//   2. who acknowledged / who has not, for the sender;
//   3. the pop-up: title, text, sender, level block, Acknowledge with the Arabic line, "1 OF n", the short wait before the button
//      answers, Saving, the red line + "Close for now" only after a failed save, the sender's own view, nothing when nothing is open;
//   4. page.jsx: the pop-up is imported and mounted once, outside the Home tab and outside the folded old Home; it saves the same
//      acknowledgement row; the old block, the alarm, the 60-second check and the send form are still there, unchanged;
//   5. the look: inline dark colours only, square corners; What's New names the build;
//   6. the who-acknowledged list: the messages still waiting first (urgent, important, then oldest), then acknowledged by all, then archived;
//      names, times, read only; opened from the new Home for the people who can send a team message.
//   node __tests__/test-v55-83-ahy-team-message-popup.js
var fs = require('fs');
var path = require('path');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function rd(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }

// v55.83-AJA: the list also asks the Hub how far the phone alerts got; here nothing is asked of a network
var hfPath = require.resolve('../src/lib/hub-fetch');
require.cache[hfPath] = { id: hfPath, filename: hfPath, loaded: true, exports: { hubFetch: function () { return Promise.reject(new Error('no network in this test')); } } };
var TM = require('../src/lib/team-messages');
var POP = require('../src/components/TeamMessagePopup');
var BOARD = require('../src/components/TeamMessageBoard');
var React = require('react');
var RDS = require('react-dom/server');

var id = function (n) { return '40000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'); };
var OWNER = id(1), ANA = id(2), BEN = id(3), GONE = id(4);
var USERS = [
  { id: OWNER, name: 'Olive Owner', active: true },
  { id: ANA, name: 'Ana Sample', active: true },
  { id: BEN, name: 'Ben Sample', active: true },
  { id: GONE, name: 'Gone Sample', active: false },
];
var MSGS = [
  { id: 'm-new-info', title: 'Holiday hours', body: 'Closed on Friday.', priority: 'info', active: true, target_user: null, posted_by: OWNER, created_at: '2026-12-20T15:00:00Z' },
  { id: 'm-old-warn', title: 'Count the yard', body: 'Line one\nLine two', priority: 'warning', active: true, target_user: null, posted_by: OWNER, created_at: '2026-12-18T15:00:00Z' },
  { id: 'm-urgent', title: 'Call the trucker now', body: '', priority: 'urgent', active: true, target_user: ANA, posted_by: OWNER, created_at: '2026-12-19T15:00:00Z' },
  { id: 'm-other', title: 'Only for Ben', body: 'x', priority: 'urgent', active: true, target_user: BEN, posted_by: OWNER, created_at: '2026-12-19T16:00:00Z' },
  { id: 'm-archived', title: 'Old one', body: 'x', priority: 'urgent', active: false, target_user: null, posted_by: OWNER, created_at: '2026-12-01T15:00:00Z' },
  { id: 'm-done', title: 'Already read', body: 'x', priority: 'info', active: true, target_user: null, posted_by: OWNER, created_at: '2026-12-17T15:00:00Z' },
];
var ACKS = [
  { announcement_id: 'm-done', user_id: ANA, acked_at: '2026-12-17T16:00:00Z' },
  { announcement_id: 'm-old-warn', user_id: BEN, acked_at: '2026-12-18T16:00:00Z' },
  { announcement_id: 'm-old-warn', user_id: GONE, acked_at: '2026-12-18T17:00:00Z' },
];
// the rule exactly as the old Home block in page.jsx has it
function oldRule(announcements, acks, myId) {
  var active = announcements.filter(function (a) { return a.active !== false && (!a.target_user || a.target_user === myId); });
  var myAcks = new Set(acks.filter(function (a) { return a.user_id === myId; }).map(function (a) { return a.announcement_id; }));
  return active.filter(function (a) { return !myAcks.has(a.id); });
}
var ids = function (list) { return list.map(function (a) { return a.id; }); };

// ── 1. who has to acknowledge what ──
console.log('1. Who has to acknowledge what');
var forAna = TM.unackedTeamMessages(MSGS, ACKS, ANA);
check('same messages as the old Home rule, for each person', [OWNER, ANA, BEN, GONE].every(function (u) {
  return ids(TM.unackedTeamMessages(MSGS, ACKS, u)).slice().sort().join() === ids(oldRule(MSGS, ACKS, u)).slice().sort().join();
}));
check('urgent first, then the oldest first', ids(forAna).join() === 'm-urgent,m-old-warn,m-new-info', ids(forAna));
check('a message sent to somebody else is not mine', ids(forAna).indexOf('m-other') < 0);
check('an archived message does not pop up', ids(forAna).indexOf('m-archived') < 0);
check('a message I acknowledged does not pop up again', ids(forAna).indexOf('m-done') < 0);
check('somebody else acknowledging does not close it for me', ids(forAna).indexOf('m-old-warn') >= 0);
check('nobody signed in yet → nothing', TM.unackedTeamMessages(MSGS, ACKS, null).length === 0 && TM.unackedTeamMessages(null, null, ANA).length === 0);
check('the list given in is not reordered', MSGS[0].id === 'm-new-info');

// ── 2. who acknowledged ──
console.log('2. Who acknowledged, for the sender');
var prog = TM.teamMessageProgress(MSGS[1], ACKS, USERS);
check('to everyone: the people active today, plus a person who left but did acknowledge; the sender is not waited for', prog.total === 3 && prog.acked.join() === 'Ben Sample,Gone Sample' && prog.waiting.join() === 'Ana Sample', prog);
var prog0 = TM.teamMessageProgress(MSGS[0], ACKS, USERS);
check('a person who left and never acknowledged is not waited for', prog0.total === 2 && prog0.waiting.join() === 'Ana Sample,Ben Sample', prog0);
var prog1 = TM.teamMessageProgress(MSGS[2], ACKS, USERS);
check('to one person: only that person', prog1.total === 1 && prog1.waiting.join() === 'Ana Sample', prog1);
check('three levels, as in the send form', TM.teamMessageLevel('urgent').label === 'URGENT' && TM.teamMessageLevel('warning').label === 'IMPORTANT' && TM.teamMessageLevel('info').label === 'INFO' && TM.teamMessageLevel(undefined).label === 'INFO');

// ── 3. the pop-up ──
console.log('3. The pop-up');
function card(p) { return RDS.renderToStaticMarkup(React.createElement(POP.TeamMessageCard, p)); }
var base = { message: forAna[0], count: forAna.length, acks: ACKS, teamUsers: USERS, myId: ANA, fmtWhen: function () { return 'Dec 19 10:00 AM'; }, armed: true, busy: false, error: '' };
var h = card(base);
check('title, sender and time', h.indexOf('Call the trucker now') >= 0 && h.indexOf('FROM OLIVE OWNER · Dec 19 10:00 AM') >= 0, h.slice(0, 400));
check('solid URGENT block', /data-team-popup="level"[^>]*background:#ff5d5d[^>]*color:#000000/.test(h) && h.indexOf('URGENT') >= 0);
check('says it was sent to this person directly', h.indexOf('Sent to you directly') >= 0);
check('Acknowledge button with the Arabic line', /data-team-popup="ack"/.test(h) && h.indexOf('Acknowledge') >= 0 && h.indexOf('تأكيد الاستلام') >= 0);
check('counts the messages: 1 OF 3, 2 more after this one', h.indexOf('1 OF 3') >= 0 && h.indexOf('2 more after this one.') >= 0);
check('says it stays until acknowledged', h.indexOf('It stays on every screen until you acknowledge it.') >= 0);
check('ready: the button can be pressed', !/data-team-popup="ack"[^>]*disabled/.test(h));
check('first moment on screen: the button does not answer yet', /<button[^>]*disabled=""[^>]*data-team-popup="ack"|<button[^>]*data-team-popup="ack"[^>]*disabled=""/.test(card(Object.assign({}, base, { armed: false }))));
var hBusy = card(Object.assign({}, base, { busy: true }));
check('while saving: Saving…, button off', hBusy.indexOf('Saving…') >= 0 && /<button[^>]*disabled=""/.test(hBusy));
check('no error → no red line and no Close for now', h.indexOf('data-team-popup="error"') < 0 && h.indexOf('Close for now') < 0);
var hErr = card(Object.assign({}, base, { error: POP.SAVE_FAILED }));
check('save failed → red line and Close for now, so nobody is stuck', /data-team-popup="error"[^>]*role="alert"|role="alert"[^>]*data-team-popup="error"/.test(hErr) && hErr.indexOf(POP.SAVE_FAILED) >= 0 && /data-team-popup="later"/.test(hErr) && hErr.indexOf('Close for now') >= 0);
var hBody = card(Object.assign({}, base, { message: forAna[1], count: 1 }));
check('the text keeps its lines; one message shows no count', /data-team-popup="body"[^>]*white-space:pre-wrap/.test(hBody) && hBody.indexOf('Line one\nLine two') >= 0 && hBody.indexOf(' OF ') < 0 && hBody.indexOf('more after this one') < 0);
check('IMPORTANT block is amber, not directly sent', /data-team-popup="level"[^>]*background:#ffb020/.test(hBody) && hBody.indexOf('Sent to you directly') < 0);
check('a message with no text shows no empty text box', h.indexOf('data-team-popup="body"') < 0);
check('text is escaped, never run as code', card(Object.assign({}, base, { message: Object.assign({}, forAna[1], { title: '<img src=x onerror=alert(1)>' }) })).indexOf('<img') < 0);
var forOwner = TM.unackedTeamMessages(MSGS, ACKS, OWNER);
var hOwn = card(Object.assign({}, base, { message: forOwner.filter(function (a) { return a.id === 'm-old-warn'; })[0], count: 1, myId: OWNER }));
check('the sender sees: Your message was sent, OK, and who acknowledged', hOwn.indexOf('Your message was sent') >= 0 && hOwn.indexOf('>OK<') >= 0 && hOwn.indexOf('Acknowledged 2 of 3') >= 0 && hOwn.indexOf('Ben Sample, Gone Sample') >= 0 && hOwn.indexOf('Waiting for: Ana Sample') >= 0 && hOwn.indexOf('موافق') >= 0 && hOwn.indexOf('تأكيد الاستلام') < 0, hOwn.slice(0, 300));
var hSelf = card(Object.assign({}, base, { message: { id: 'm-self', title: 'Trying it', body: '', priority: 'info', active: true, target_user: OWNER, posted_by: OWNER, created_at: '2026-12-20T15:00:00Z' }, count: 1, myId: OWNER }));
check('a message sent to yourself looks the way everybody else sees one', hSelf.indexOf('Message to acknowledge') >= 0 && hSelf.indexOf('Acknowledge') >= 0 && hSelf.indexOf('تأكيد الاستلام') >= 0 && hSelf.indexOf('Your message was sent') < 0 && hSelf.indexOf('data-team-popup="progress"') < 0);
check('other people do not see who acknowledged', h.indexOf('data-team-popup="progress"') < 0 && hBody.indexOf('data-team-popup="progress"') < 0);
check('a dialog over the whole screen', /data-team-popup="veil"[^>]*position:fixed/.test(h) && /role="dialog"/.test(h) && /aria-modal="true"/.test(h) && /z-index:1000/.test(h));
check('nothing open → nothing drawn', card(Object.assign({}, base, { message: null })) === ''
  && RDS.renderToStaticMarkup(React.createElement(POP.default, { messages: [], acks: [], teamUsers: USERS, myId: ANA })) === ''
  && RDS.renderToStaticMarkup(React.createElement(POP.default, { messages: null })) === '');
var hWhole = RDS.renderToStaticMarkup(React.createElement(POP.default, { messages: forAna, acks: ACKS, teamUsers: USERS, myId: ANA, onAcknowledge: function () {} }));
check('the whole pop-up starts with the first message and the button not answering yet', hWhole.indexOf('Call the trucker now') >= 0 && hWhole.indexOf('Count the yard') < 0 && /<button[^>]*disabled=""/.test(hWhole));
check('the wait is under a second; Close for now is 5 minutes', POP.ARM_MS > 300 && POP.ARM_MS < 1000 && POP.CLOSE_FOR_NOW_MS === 300000);

// ── 4. page.jsx ──
console.log('4. The main page');
var page = rd('src/app/page.jsx');
check('TeamMessagePopup is imported (runtime import present)', /^import TeamMessagePopup, \{ showTeamMessage \} from '\.\.\/components\/TeamMessagePopup';/m.test(page));
check('unackedTeamMessages is imported (runtime import present)', /^import \{ unackedTeamMessages \} from '\.\.\/lib\/team-messages';$/m.test(page));
var mountAt = page.indexOf('<TeamMessagePopup');
check('mounted exactly once', mountAt > 0 && page.indexOf('<TeamMessagePopup', mountAt + 1) < 0);
var searchAt = page.indexOf('{/* Global Search Modal */}');
var wrapAt = page.indexOf('id="old-home-wrap"');
var oldBlockAt = page.indexOf('PRIORITY: UNACKNOWLEDGED ANNOUNCEMENTS FIRST');
check('it sits with the windows that open on every screen, above the Global Search window', searchAt > mountAt && searchAt - mountAt < 5800 && page.slice(mountAt, searchAt).indexOf('old-home-wrap') < 0 && page.slice(mountAt, searchAt).indexOf('activeTab') < 0, searchAt - mountAt); // v55.83-AHZ: the Phone alerts box is mounted in the same place, so the distance grew (v55.83-AIH: and Messages; AKS: and an invoice that goes with an agreement; ALK: and one meeting alone); what matters is that nothing tab- or old-Home-bound sits in between AMW: and the invoice that waits for the super admin
check('it is outside the folded old Home', wrapAt > 0 && mountAt < wrapAt);
var mount = page.slice(mountAt, searchAt);
check('it gets the open messages of the signed-in person', mount.indexOf('messages={unackedTeamMessages(announcements, announcementAcks, userProfile?.id)}') >= 0);
check('Acknowledge saves the same row as the old block and updates the screen', mount.indexOf("await dbInsert('announcement_acks', { announcement_id: a.id, user_id: myId, acked_at: ackedAt }, myId);") >= 0
  && mount.indexOf('setAnnouncementAcks(prev => [...prev, { announcement_id: a.id, user_id: myId, acked_at: ackedAt }]);') >= 0);
check('the screen is updated only after the save worked', mount.indexOf('await dbInsert') < mount.indexOf('setAnnouncementAcks('));
check('the old Home block is still there, inside the old Home', oldBlockAt > wrapAt && page.indexOf('ACTION REQUIRED —', oldBlockAt) > 0 && page.indexOf("await dbInsert('announcement_acks', { announcement_id: a.id, user_id: myId, acked_at: new Date().toISOString() }, myId);", oldBlockAt) > 0);
check('the alarm is unchanged, but for a message that is not urgent it is quiet while the person is in something they opened (ALP)', page.indexOf('// Announcement alarm for unacknowledged messages — plays on new AND replays every poll') > 0 && page.indexOf("const hasUrgent = unacked.some(a => a.priority === 'urgent');\n      if (!hasUrgent && somethingOpen(Date.now())) return; // v55.83-ALP: its box waits until the person is finished with what they opened; so does its sound\n      if (!hasUrgent && isQuiet() && unacked.every(a => annRang.current[myId + '|' + a.id])) return;\n      unacked.forEach(a => { annRang.current[myId + '|' + a.id] = true; });\n      playAlarmSound(hasUrgent);") > 0);
check('the 60-second check is unchanged', /\/\/ Poll announcements every 60 seconds\n  useEffect\(\(\) => \{\n    const pollAnn = setInterval\(async \(\) => \{[\s\S]{0,700}\}, 60000\);/.test(page));
// v55.83-AIG: the form can also send to several chosen people, one saved message per person (nobody = everyone, as before)
check('the send form still saves a message for everyone or for the person it names', page.indexOf('📢 SEND NOW / أرسل الآن') > 0 && page.indexOf("const sendTo = target === 'all' ? [null] : target === 'pick' ? picked : [target];") > 0 && page.indexOf('target_user: oneTarget,') > 0);
check('Message the team is still on the new Home', page.indexOf("nhAlso.push({ label: 'Message the team'") > 0);

// ── 5. look + What's New ──
console.log('5. Look and What’s New');
var src = rd('src/components/TeamMessagePopup.jsx');
check("starts with 'use client'", src.indexOf("'use client';") === 0);
check('no className at all: every colour is inline, nothing the dark skin can wash out', src.indexOf('className') < 0);
check('square corners only', (src.match(/borderRadius: (\d+)/g) || []).every(function (m) { return m === 'borderRadius: 2'; }) && src.indexOf('borderRadius') > 0);
check('black text on the gold, red, amber and blue blocks', (src.match(/background: (C\.gold|C\.red|level\.bg), color: '#000000'/g) || []).length >= 4, src.match(/background: (C\.gold|C\.red|level\.bg), color: '#000000'/g));
check('no server-only import in the screen file', !/from '\.\.\/lib\/[^']*server[^']*'/.test(src) && !/supabase/.test(src));
var lib = rd('src/lib/team-messages.js');
check('the rules file is plain: no screen, no database', !/react|supabase|fetch\(/i.test(lib));
var wn = rd('src/components/WhatsNewWidget.jsx');
var top = wn.slice(wn.indexOf("{ version: 'v55.83-AHY'"), wn.indexOf("{ version: 'v55.83-AHX'")); // v55.83-AHZ: later builds sit above AHY, so read the AHY entry itself
check('What’s New: the AHY entry is there, right above AHX', /^\{ version: 'v55\.83-AHY', date: '2026-12-20', label: 'Team messages pop up on every screen'/.test(top) && top.indexOf("{ version: '", 5) < 0);
check('What’s New: plain words, an Arabic line, no backticks', top.indexOf('`') < 0 && /[؀-ۿ]/.test(top) && top.indexOf('superAdminOnly: true') > 0);

// ── 6. who acknowledged ──
console.log('6. The who-acknowledged list');
var rows = TM.teamMessageBoardRows(MSGS, ACKS, USERS);
check('waiting first (urgent, then important, then the oldest), then archived last', rows.map(function (r) { return r.id + ':' + r.state; }).join() === 'm-urgent:waiting,m-other:waiting,m-old-warn:waiting,m-done:waiting,m-new-info:waiting,m-archived:archived', rows.map(function (r) { return r.id + ':' + r.state; }));
var rowWarn = rows.filter(function (r) { return r.id === 'm-old-warn'; })[0];
check('a row names who it went to, who sent it, who acknowledged with the time, and who has not', rowWarn.to === 'Everyone' && rowWarn.from === 'Olive Owner' && rowWarn.total === 3 && rowWarn.acked.map(function (k) { return k.name + '@' + k.at; }).join() === 'Ben Sample@2026-12-18T16:00:00Z,Gone Sample@2026-12-18T17:00:00Z' && rowWarn.waiting.join() === 'Ana Sample', rowWarn);
check('a message to one person names that person', rows.filter(function (r) { return r.id === 'm-urgent'; })[0].to === 'Ana Sample' && rows.filter(function (r) { return r.id === 'm-urgent'; })[0].total === 1);
var allDone = TM.teamMessageBoardRows([MSGS[2]], [{ announcement_id: 'm-urgent', user_id: ANA, acked_at: '2026-12-19T16:00:00Z' }], USERS);
check('everybody acknowledged → done', allDone.length === 1 && allDone[0].state === 'done' && allDone[0].waiting.length === 0);
check('nothing loaded → an empty list, no crash', TM.teamMessageBoardRows(null, null, null).length === 0);
function board(p) { return RDS.renderToStaticMarkup(React.createElement(BOARD.TeamMessageBoardPanel, p)); }
var hb = board({ rows: rows, fmtWhen: function (iso) { return 'T' + String(iso).slice(8, 13); } });
check('the list says how many are still waiting', hb.indexOf('5 messages are still waiting on somebody.') >= 0 && hb.indexOf('The newest 6 messages, the ones still waiting first.') >= 0, hb.slice(0, 600));
check('solid blocks: Waiting for n (amber), Archived (grey)', /data-team-board="state"[^>]*background:#ffb020[^>]*color:#000000[^>]*>Waiting for 1</.test(hb) && /data-team-board="state"[^>]*background:#8b97a6[^>]*>Archived</.test(hb));
check('names and times of the people who acknowledged; names of the people who have not', hb.indexOf('Acknowledged: Ben Sample (T18T16), Gone Sample (T18T17)') >= 0 && hb.indexOf('Not acknowledged: Ana Sample') >= 0 && hb.indexOf('2 OF 3 ACKNOWLEDGED') >= 0);
check('all acknowledged shows green', /background:#3ddc97[^>]*>All acknowledged</.test(board({ rows: allDone })));
check('empty list has its own line', board({ rows: [] }).indexOf('No team message has been sent yet.') >= 0);
check('read only: one Close button, nothing that sends, changes or archives', (hb.match(/<button/g) || []).length === 1 && /data-team-board="close"/.test(hb) && hb.indexOf('This list only shows.') >= 0);
check('closed → nothing drawn; open → the list', RDS.renderToStaticMarkup(React.createElement(BOARD.default, { open: false, announcements: MSGS, acks: ACKS, teamUsers: USERS })) === ''
  && RDS.renderToStaticMarkup(React.createElement(BOARD.default, { open: true, announcements: MSGS, acks: ACKS, teamUsers: USERS })).indexOf('Team messages · who acknowledged') >= 0);
var bsrc = rd('src/components/TeamMessageBoard.jsx');
check('the list: inline colours only, square corners, under the acknowledge pop-up', bsrc.indexOf("'use client';") === 0 && bsrc.indexOf('className') < 0 && (bsrc.match(/borderRadius: (\d+)/g) || []).every(function (m) { return m === 'borderRadius: 2'; }) && /zIndex: 900/.test(bsrc) && !/supabase|dbInsert|dbUpdate|fetch\(/.test(bsrc));
check('TeamMessageBoard is imported (runtime import present)', /^import TeamMessageBoard from '\.\.\/components\/TeamMessageBoard';/m.test(page));
var boardAt = page.indexOf('<TeamMessageBoard ');
check('the list is mounted once, with the windows that open on every screen', boardAt > mountAt && boardAt < searchAt && page.indexOf('<TeamMessageBoard ', boardAt + 1) < 0 && page.slice(boardAt, searchAt).indexOf('open={teamBoardOpen} onClose={() => setTeamBoardOpen(false)}') >= 0);
check('it opens from the new Home, for the people who can send a team message', page.indexOf("if (isAdmin) nhAlso.push({ label: 'Team messages · who acknowledged', onClick: function () { setTeamBoardOpen(true); } });") > page.indexOf("nhAlso.push({ label: 'Message the team'"));
check('What’s New tells where the list is', top.indexOf('Team messages · who acknowledged') > 0);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
