// v55.83-AKK — files and photos in Messages: the rules, with no browser and no database in them (shared by the screen and the server).
// Max 26 Dec 2026: "I need the ability to attach a file or a photo on these messages as well."
// A message with files is an ordinary line. Its words are followed by one line per file, "📎 name", so the list, the message box and the
// search say which file it is, also on a page that is older than this build. The file itself is opened only from the conversation.
// SWC-safe: var + string concatenation only.
import { cleanFileName, opensInline, sizeLabel } from './vault-access';

export var CHAT_FILES_MAX = 10;                      // files in one message
export var CHAT_FILE_BYTES = 25 * 1024 * 1024;       // one file
export var CHAT_FILE_LINK_SECONDS = 2 * 60 * 60;     // a link to a file works this long; then the conversation is read afresh
export var CHAT_FILE_SHRINK_FROM = 1.5 * 1024 * 1024; // a photo bigger than this is made smaller before it goes out
export var CHAT_FILE_SHRINK_TO = 2560;               // its longer side then, in dots: a photographed paper stays readable
var CLIP = '📎 ';
var NAME_MAX = 100;
// programs and scripts are not sent: opening one by mistake can harm a computer
var REFUSED = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|cpl|ps1|psm1|vbs|vbe|js|jse|mjs|wsf|wsh|hta|jar|reg|lnk|url|dll|sys|apk|ipa|app|dmg|pkg|command|sh|iso|img|chm|xll)$/i;
var PICTURE = { 'image/png': 1, 'image/jpeg': 1, 'image/gif': 1, 'image/webp': 1 };

// The name that is kept and shown: no path, no control or direction characters (they can hide what a file really is), at most 100
// letters with its ending kept. '' = no usable name.
export function chatFileName(v) {
  var s = cleanFileName(String(v === undefined || v === null ? '' : v).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').substring(0, 250));
  if (!s) { return ''; }
  var all = Array.from(s);
  if (all.length <= NAME_MAX) { return s; }
  var dot = s.lastIndexOf('.');
  var end = dot > 0 ? Array.from(s.substring(dot)) : [];
  if (end.length > 12) { end = []; }
  return all.slice(0, NAME_MAX - end.length - 1).join('').trim() + '…' + end.join('');
}
// '' = this file can be sent, else why not
export function chatFileRefused(name, size) {
  var n = chatFileName(name);
  if (!n) { return 'file_name'; }
  if (REFUSED.test(n.replace(/[\s.]+$/, ''))) { return 'file_kind'; }
  var b = Number(size);
  if (!isFinite(b) || b <= 0) { return 'file_empty'; }
  return b > CHAT_FILE_BYTES ? 'file_big' : '';
}
export var FILE_WORDS = {
  file_name: 'This file has no usable name. Give it a name and add it again.',
  file_kind: 'Programs and scripts cannot be sent here.',
  file_empty: 'This file is empty.',
  file_big: 'This file is bigger than 25 MB.',
  file_many: 'At most 10 files in one message.',
  file_gone: 'A file did not arrive. Remove it, add it again, and press Send.',
  file_failed: 'It could not be uploaded.',
};
export function isPicture(type) { return PICTURE[String(type || '').toLowerCase().split(';')[0].trim()] === 1; }
export function opensHere(type) { return opensInline(type); }
export function fileSize(n) { return sizeLabel(n); }

// what is written in the conversation: the words, then one line per file
function fileLines(files) { return (files || []).map(function (f) { return CLIP + f.name; }).join('\n'); }
export function bodyWithFiles(words, files) {
  var w = String(words || ''); var names = fileLines(files);
  return names ? (w ? w + '\n' : '') + names : w;
}
export function mayHaveFiles(body) { return String(body || '').indexOf(CLIP) !== -1; }
// the words alone, once the files are known (they are drawn as files then)
export function wordsOfLine(line) {
  var body = String((line && line.body) || ''); var names = fileLines(line && line.files);
  if (!names) { return body; }
  if (body === names) { return ''; }
  return body.length > names.length && body.substring(body.length - names.length - 1) === '\n' + names ? body.substring(0, body.length - names.length - 1) : body;
}

// An answer of the Hub just came: until when its links work, by the clock of THIS computer (it may be set wrong; the Hub only says how long).
export function linksCame(answer, nowMs) {
  var stamp = function (l) { ((l && l.files) || []).forEach(function (f) { f.until = Number(nowMs) + (Number(f.lasts) || 0) * 1000; }); };
  if (answer) { (Array.isArray(answer.lines) ? answer.lines : []).forEach(stamp); stamp(answer.line); }
  return answer;
}
// the files of a line are the very ones that were sent (a phone gives every photo the same name, so the names alone do not say it)
export function sameFiles(line, sizes) {
  if (!sizes || !sizes.length) { return true; }
  var files = (line && line.files) || [];
  return files.length === sizes.length && files.every(function (f, i) { return Number(f.size) === Number(sizes[i]); });
}

// A line that is read again comes with new links. A link that still works is kept, so a photo on the screen is not fetched twice.
export function keepLinks(known, lines, nowMs) {
  var by = {};
  (known || []).forEach(function (l) { if (l && l.files && l.files.length) { by[l.id] = l.files; } });
  return (lines || []).map(function (l) {
    var had = l && l.files && l.files.length ? by[l.id] : null;
    return had && had !== l.files && had.length === l.files.length && linksLast(had, nowMs) ? Object.assign({}, l, { files: had }) : l;
  });
}
var LAST_MS = 10 * 60 * 1000;
function linksLast(files, nowMs) { return files.every(function (f) { return Number(f.until) - Number(nowMs) > LAST_MS; }); }
// is there a file on the screen whose link soon stops working? Then the conversation is read afresh.
export function linksEnding(lines, nowMs) { return (lines || []).some(function (l) { return !!l && !!l.files && l.files.length > 0 && !linksLast(l.files, nowMs); }); }
