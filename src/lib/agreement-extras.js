// v55.83-AKS — what goes with an agreement: files and photos, links, invoices of the Hub; and asking its writer for a change.
// Max 26 Dec 2026: "I want you to be able to attach an invoice or attach a document as part of the agreement, a link or whatever the case is" and
// "you can request that the original owner opens it again ... and when they readjust it, anybody that's approved it, it gets removed, and they have
// to reapprove it again". Rules only: no browser and no database in here (shared by the screen and the server).
// SWC-safe: var + string concatenation only.
import { CHAT_FILES_MAX } from './chat-files';
import { agreementLinkLine } from './chats';

export var AGREE_LINKS_MAX = 10;
export var AGREE_LINK_MAX = 600;     // letters in one link
export var AGREE_INVOICES_MAX = 5;
export var CHANGE_ASK = 'agree_change';   // kinds in the Hub's add-only record (hub_loop_events), subject 'AGR:<agreement id>'
export var CHANGE_MADE = 'agree_edited';
export var CHANGE_QUIET_MS = 24 * 60 * 60 * 1000; // after I asked for a change its box stays away this long; then it asks again if nothing was done

// A link as it is kept and opened: a web address and nothing else, or ''. "example.com/x" is taken as https.
export function cleanLink(v) {
  var s = String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u0020\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
  if (!s || s.length > AGREE_LINK_MAX) { return ''; }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s) || /^[a-z0-9.-]+\.[a-z]{2,}:\d/i.test(s)) { s = 'https://' + s; }
  try {
    var u = new URL(s);
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !/\.[a-z0-9-]{2,}$/i.test(u.hostname)) { return ''; }
    return u.href.length <= AGREE_LINK_MAX ? u.href : '';
  } catch (e) { return ''; }
}
// what is shown for it: where it goes, never dressed up as something else
export function linkWords(url) { var s = String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, ''); return s.length > 70 ? s.substring(0, 69) + '…' : s; }
export function cleanInvoiceNo(v) { var s = String(v === undefined || v === null ? '' : v).replace(/^\s*(invoice|inv)?\s*[#.]?\s*/i, '').trim(); return /^[0-9A-Za-z][0-9A-Za-z._/-]{0,39}$/.test(s) ? s : ''; }

// the same things attached: files by name and size, links, invoices, in any order. '' = nothing attached.
export function attachKey(x) {
  var a = x || {}; var one = function (l, f) { return (l || []).map(f).sort(); };
  var f = one(a.files, function (y) { return String(y.name) + '|' + Number(y.size); }); var l = one(a.links, function (y) { return String(y.url); }); var i = one(a.invoices, function (y) { return String(y.id); });
  return f.length + l.length + i.length ? JSON.stringify([f, l, i]) : '';
}
export function attachCount(x) { var a = x || {}; return (a.files || []).length + (a.links || []).length + (a.invoices || []).length; }

// "Dana asks for a change in Agreement - its title" with the words under it: an ordinary message, so its box, its alert and its answer come with it
export function changeMessage(subject, note, id) { return 'Please change "Agreement - ' + String(subject || '') + '":\n' + String(note || '') + '\n\n' + agreementLinkLine(id); }
// May I ask for a change? Anybody in it who did not write it, until everybody agreed, once.
export function mayAskChange(row, me) {
  var low = function (v) { return String(v || '').toLowerCase(); };
  return !!row && row.state === 'waiting' && low(row.by) !== low(me) && (row.people || []).some(function (p) { return low(p) === low(me); }) && !(row.changes || []).some(function (c) { return low(c.person) === low(me); });
}

export var EXTRA_WORDS = {
  file_many: 'At most ' + CHAT_FILES_MAX + ' files with one agreement.',
  agree_link: 'That is not a web link the Hub can open. Copy the whole address, for example https://example.com/page.',
  agree_links: 'At most ' + AGREE_LINKS_MAX + ' links with one agreement.',
  agree_invoice: 'There is no such invoice in the Hub. Check the number.',
  agree_invoices: 'At most ' + AGREE_INVOICES_MAX + ' invoices with one agreement.',
};
