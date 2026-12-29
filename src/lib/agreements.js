// v55.83-AKF — agreements in Messages: the rules, with no browser and no database in them (shared by the screen and the server).
// Max 25 Dec 2026: "This is what we use for agreements, all that stuff"; to the plan and its pictures: "3: all of it".
// An agreement has exact words. Whoever writes it agrees to it by writing it; each person asked answers once: I agree, or I do not agree.
// The words and the answers are never changed and never deleted (the database refuses it). Changing something = a new version.
// SWC-safe: var + string concatenation only.

export var AGREE_TABLE = 'hub_agreements';
export var AGREE_ANSWERS = 'hub_agreement_answers';
export var AGREE_SUBJECT_MAX = 120;
export var AGREE_WORDS_MAX = 4000;
export var AGREE_BELONGS_MAX = 80;
export var AGREE_NOTE_MAX = 1000;
export var AGREE_PAGE = 100;       // agreements in one answer; "Show more" brings the older ones

function low(v) { return String(v === undefined || v === null ? '' : v).toLowerCase(); }
function has(list, id) { return (list || []).some(function (x) { return low(x) === low(id); }); }

// The words as typed, with their line ends; only what cannot be seen is taken out. Never cut: too long is refused (tooLong).
export function cleanWords(text) {
  if (typeof text !== 'string') { return ''; }
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
}
export function tooLong(text, max) { return Array.from(String(text || '')).length > max; }

// The line in the conversation, and in the small lines under it: "Agreement 14: Container price, January to March"
// v55.83-AKL (Max 26 Dec 2026: "Agreement should have title. Not just generic name. Like Agreement- (title)"): its name, everywhere. The number
// stays small on its paper and in the list: a new version often has the same title.
export function agreementLine(subject) { return 'Agreement - ' + String(subject || ''); }

// v55.83-AKQ (Max 26 Dec 2026: the same agreement was sent to him three times, and each copy asked again): the same words, for the same people,
// in the same conversation = one agreement. Who wrote it does not matter. inside = b only has to be for some of the people of a.
// v55.83-AKS: and the same things attached (att = attachKey, agreement-extras.js; missing = nothing attached).
export function sameAgreement(a, b, inside) {
  var key = function (x) { return JSON.stringify([low(x.chat_id || x.chat), String(x.subject || '').trim(), cleanWords(x.words), String(x.belongs_to || x.belongs || '').trim(), x.att || '']); };
  var covers = function (x, y) { return (y.people || []).every(function (q) { return has(x.people, q); }); };
  return !!a && !!b && key(a) === key(b) && covers(a, b) && (!!inside || covers(b, a));
}

// Where an agreement stands. people = everybody named in it; answers = [{ person_id, answer }]; newer = the number of a new version of it
// that everybody agreed to, or nothing. Answers { state, by, waiting }: waiting | agreed | not_agreed | withdrawn | replaced;
// by = who did not agree; waiting = who has not answered (only while it waits).
export function agreementState(people, answers, newer) {
  var list = answers || [];
  if (list.some(function (a) { return a && a.answer === 'withdrawn'; })) { return { state: 'withdrawn', by: null, waiting: [] }; }
  var no = list.filter(function (a) { return a && a.answer === 'not_agreed'; })[0];
  if (no) { return { state: 'not_agreed', by: low(no.person_id), waiting: [] }; }
  var left = (people || []).filter(function (p) { return !list.some(function (a) { return a && a.answer === 'agreed' && low(a.person_id) === low(p); }); }).map(low);
  if (left.length) { return { state: 'waiting', by: null, waiting: left }; }
  return { state: newer ? 'replaced' : 'agreed', by: null, waiting: [] };
}

// The name of a person in an agreement: the one of that day, also when they left since.
export function nameIn(row, id, nameOf) {
  var names = (row && row.names) || {}; var v = low(id);
  var k = Object.keys(names).filter(function (x) { return low(x) === v; })[0];
  return (k && String(names[k] || '').trim()) || (nameOf && nameOf(v)) || 'Someone';
}
// "Dana, Lee, you": the writer first, me last
export function peopleIn(row, me, nameOf) {
  var by = low(row && row.by); var mine = low(me);
  var ids = ((row && row.people) || []).map(low).sort(function (a, b) { return (a === mine ? 1 : 0) - (b === mine ? 1 : 0) || (b === by ? 1 : 0) - (a === by ? 1 : 0); });
  var words = ids.map(function (id) { return id === mine ? 'you' : nameIn(row, id, nameOf); }).join(', ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// The block beside an agreement: { label, tone }.
export function stateWords(row, me, nameOf) {
  var s = (row && row.state) || '';
  if (s === 'agreed') { return { label: 'Agreed', tone: 'green' }; }
  if (s === 'not_agreed') { return { label: 'Not agreed', tone: 'red' }; }
  if (s === 'withdrawn') { return { label: 'Undone', tone: 'grey' }; }
  if (s === 'replaced') { return { label: 'Replaced by ' + row.newer, tone: 'grey' }; }
  if (has(row && row.waiting, me)) { return { label: 'Waiting for you', tone: 'red' }; }
  var w = (row && row.waiting) || [];
  return { label: w.length === 1 ? 'Waiting for ' + nameIn(row, w[0], nameOf) : 'Waiting for ' + w.length + ' people', tone: 'amber' };
}
// v55.83-AKL (Max 26 Dec 2026: "I should have an undo agreement button if I created the agreement. I put in wrong chat"): only whoever wrote it,
// until everybody agreed (the database refuses it after that). Then "Should be totally removed": no screen shows it any more, to anybody.
// Only a small note stays in the conversation, "like an audit": removedLine. The record itself stays locked in the database, as undone.
// a line written before ("Agreement 1: its title") reads the same as the ones written now
export function lineName(body) { return String(body || 'Agreement').replace(/^Agreement [0-9]+: /, 'Agreement - '); }
export var CHANGED = 'Changed: '; // v55.83-AKQ: the note says that it was edited, not that it is gone
export var REASON = '\nReason: '; // and why, when a super admin deleted it ("he'd have to put a reason why he deleted it")
export function removedLine(body, who) { var b = String(body || ''); var ch = b.indexOf(CHANGED) === 0; var cut = b.indexOf(REASON); var why = cut === -1 ? '' : b.substring(cut + REASON.length); if (cut !== -1) { b = b.substring(0, cut); } return lineName(ch ? b.substring(CHANGED.length) : b) + (ch ? ' · changed by ' : ' · removed by ') + (who === 'You' ? 'you' : who) + (why ? '. Reason: ' + why : ''); }
// v55.83-AKQ (Max 26 Dec 2026: "I can delete an agreement, or I can edit an agreement as long as no one has approved it. Once someone's approved it,
// you can't edit it. You can only delete it and send another one." and "once all the parties agree to it, you cannot delete it unless a super admin
// comes in and deletes it"). approved = how many others agreed; free = the database lets a super admin delete one that everybody agreed to
// (sql/v55-83-AKQ-delete-agreed.sql was run); boss = I am a super admin.
// v55.83-AKX (Max 26 Dec 2026: "What's the reason why I can't delete someone else's agreement?" and "Only the super admins can delete it"): only a
// super admin deletes, and any agreement, whoever wrote it and however far it is; with a reason, unless it is the super admin's own and somebody
// still has to answer. any = the database lets that (sql/v55-83-AKX-super-admin-deletes-any.sql was run). canUndo = the Delete button.
// canTakeBack = its writer may still change it or bring it to the right conversation: the old one goes when the new one is there. canMove = that
// button: only until somebody agreed.
export function bossDeletes(row) { return !!row && (row.state === 'agreed' ? row.free === true : (row.state === 'waiting' || row.state === 'not_agreed') && row.any === true); }
export function canTakeBack(row, me) { return !!row && (row.state === 'waiting' || row.state === 'not_agreed') && low(row.by) === low(me); }
export function canUndo(row, me, boss) { return boss === true && (canTakeBack(row, me) || bossDeletes(row)); }
export function canMove(row, me) { return canTakeBack(row, me) && row.approved === 0; }
export function needsReason(row, me) { return !!row && (row.state === 'agreed' || low(row.by) !== low(me)); }
// v55.83-AKS (Max 26 Dec 2026: "You can request the original person to reopen it and readjust it. And when they readjust it, anybody that's approved
// it, it gets removed, and they have to reapprove it again"): also after somebody agreed, once somebody in it asked for a change.
export function canEdit(row, me) { return !!row && (row.state === 'waiting' || row.state === 'not_agreed') && low(row.by) === low(me) && (row.approved === 0 || (row.changes || []).length > 0); }
export function waitsForMe(row, me) { return !!row && row.state === 'waiting' && has(row.waiting, me); }
export function waitsForOthers(row, me) { return !!row && row.state === 'waiting' && !has(row.waiting, me); }
// v55.83-AMB: nothing more to do in it: everybody agreed (also when a newer version took its place since). One that somebody did not agree to is not done.
export function agreementDone(row) { return !!row && (row.state === 'agreed' || row.state === 'replaced'); }

// Each person in an agreement and what they did: [{ id, name, what, tone, at, note }], the writer first. left = who cannot sign in any more.
export function answerRows(row, me, nameOf) {
  var by = low(row.by); var over = row.state === 'withdrawn' || row.state === 'not_agreed';
  return (row.people || []).map(low).sort(function (a, b) { return (b === by ? 1 : 0) - (a === by ? 1 : 0); }).map(function (id) {
    var a = (row.answers || []).filter(function (x) { return low(x.person_id) === id && x.answer !== 'withdrawn'; })[0] || null;
    var out = { id: id, name: nameIn(row, id, nameOf), me: id === low(me), at: a ? a.at : null, note: a ? String(a.note || '') : '' };
    if (a && a.answer === 'agreed') { out.what = id === by ? 'Wrote it, agreed' : 'Agreed'; out.label = 'Agreed'; out.tone = 'green'; }
    else if (a) { out.what = 'Did not agree'; out.label = 'Not agreed'; out.tone = 'red'; }
    else if (has(row.left, id)) { out.what = 'Left, cannot answer any more'; out.label = 'Left'; out.tone = 'grey'; }
    else { out.what = over ? 'Did not answer' : 'No answer yet'; out.label = over ? 'No answer' : 'Waiting'; out.tone = over ? 'grey' : 'amber'; }
    return out;
  });
}

// "Dec 22, 2026, 10:20 AM", New York time, as everywhere in the Hub
export function agreementTime(at) {
  var t = Date.parse(String(at || '')); if (!isFinite(t)) { return ''; }
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(t)).replace(/[\u202f\u00a0]/g, ' ');
}
export function agreementDay(at, nowMs) {
  var t = Date.parse(String(at || '')); if (!isFinite(t)) { return ''; }
  var year = function (ms) { return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date(ms)); };
  return new Intl.DateTimeFormat('en-US', year(t) === year(Number(nowMs) || Date.now()) ? { timeZone: 'America/New_York', month: 'short', day: 'numeric' } : { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(t));
}

var PAPER_STATE = { agreed: ['AGREED', '#0a7a3f'], waiting: ['WAITING', '#9a5b00'], not_agreed: ['NOT AGREED', '#b3261e'], withdrawn: ['UNDONE', '#444444'], replaced: ['REPLACED', '#444444'] };
export function paperState(row) { var p = PAPER_STATE[(row && row.state) || ''] || PAPER_STATE.waiting; return { label: row && row.state === 'replaced' ? 'REPLACED BY ' + row.newer : p[0], color: p[1] }; }
function safe(v) { return String(v === undefined || v === null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// The page to print or to save as a PDF: white paper, one agreement, everything typed by a person made harmless.
export function agreementPage(row, nameOf) {
  var st = paperState(row); var back = (row.answers || []).filter(function (a) { return a.answer === 'withdrawn'; })[0];
  var x = row.attached || {}; var attached = (x.files || []).map(function (f) { return 'File: ' + f.name; }).concat((x.links || []).map(function (l) { return 'Link: ' + l.url; }), (x.invoices || []).map(function (i) { return 'Invoice ' + i.number; })); // v55.83-AKS
  var line = function (r) { return '<tr><td class="who" dir="auto">' + safe(r.name) + '</td><td dir="auto">' + safe(r.what) + (r.note ? '<div class="note">' + safe(r.note) + '</div>' : '') + '</td><td class="at">' + safe(agreementTime(r.at)) + '</td></tr>'; };
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + safe(agreementLine(row.subject)) + '</title><style>'
    + ':root{color-scheme:light}html{background:#fff}body{margin:0;background:#fff;color:#111;font:15px/1.5 "Segoe UI",Tahoma,Arial,sans-serif}main{max-width:720px;margin:0 auto;padding:28px 24px}'
    + '.top{display:flex;justify-content:space-between;gap:16px;border-bottom:3px solid #111;padding-bottom:10px;font-size:20px;font-weight:700;margin-bottom:18px}.name{overflow-wrap:anywhere;min-width:0}.top span:last-child{text-align:right;flex:0 0 auto;max-width:45%}'
    + '.words{white-space:pre-wrap;overflow-wrap:anywhere}.more{color:#333;margin-top:12px}table{width:100%;border-collapse:collapse;margin-top:18px}td{border-top:1px solid #bbb;padding:9px 10px 9px 0;vertical-align:top;overflow-wrap:anywhere}'
    + 'tr:last-child td{border-bottom:1px solid #bbb}.who{font-weight:700}.at{text-align:right;white-space:nowrap;padding-right:0}.note{color:#333}.foot{color:#444;font-size:13px;margin-top:16px}'
    + 'button{font:700 15px "Segoe UI",Arial,sans-serif;background:#f5b800;border:0;padding:12px 20px;min-height:44px;cursor:pointer;margin-bottom:18px}@media print{button{display:none}main{padding:0}}'
    + '</style></head><body><main><button type="button" onclick="window.print()">Print or save as PDF</button>'
    + '<div class="top"><span class="name" dir="auto">' + safe(agreementLine(row.subject)) + '</span><span style="color:' + st.color + '">' + safe(st.label) + '</span></div>'
    + '<div class="words" dir="auto">' + safe(row.words) + '</div>'
    + (row.belongs || row.replaces ? '<div class="more">' + (row.belongs ? '<div dir="auto">Belongs to: ' + safe(row.belongs) + '</div>' : '') + (row.replaces ? '<div>New version of: Agreement ' + safe(row.replaces) + '</div>' : '') + '</div>' : '')
    + (attached.length ? '<div class="more"><b>Attached</b>' + attached.map(function (t) { return '<div dir="auto">' + safe(t) + '</div>'; }).join('') + '</div>' : '')
    + '<table>' + answerRows(row, null, nameOf).map(line).join('') + '</table>'
    + '<div class="foot">Agreement number ' + safe(row.number) + '. Times are Eastern. The words were locked on ' + safe(agreementTime(row.at)) + '.' + (back ? ' Undone by ' + safe(nameIn(row, row.by, nameOf)) + ' on ' + safe(agreementTime(back.at)) + '.' : '') + '</div></main></body></html>';
}
