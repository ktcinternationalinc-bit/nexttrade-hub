// Ask the Hub — how an answer from the records is read and laid out on the screen (Max 30 Dec 2026). PURE, no React, no supabase.
// The server sends the short answer with marks ([[T1]]) where a table of records stands, the tables themselves, and which numbers open
// a record. SWC-safe: var + string concatenation.

// ---------- reading the answer: lines with progress, or one JSON as before ----------
export async function readAnswer(res, onStep) {
  var type = ''; try { type = String(res.headers.get('content-type') || ''); } catch (e) { type = ''; }
  if (type.indexOf('ndjson') < 0) {
    var one = null; try { one = await res.json(); } catch (eJ) { one = null; }
    return { status: res.status, ok: res.ok, data: one || {} };
  }
  var rest = ''; var last = null;
  function take(line) {
    var o = null; try { o = JSON.parse(line); } catch (e) { o = null; }
    if (!o) { return; }
    if (o.type === 'step' && onStep && o.text) { onStep(String(o.text)); }
    if (o.type === 'done') { last = o; }
  }
  // an older browser cannot read the lines one by one: it gets them all at the end
  var reader = res.body && res.body.getReader ? res.body.getReader() : null; var dec = reader ? new TextDecoder() : null;
  if (!reader) { rest = await res.text(); rest.split('\n').forEach(take); rest = ''; }
  while (reader) {
    var part = await reader.read();
    rest += part.value ? dec.decode(part.value, { stream: !part.done }) : '';
    var lines = rest.split('\n'); rest = lines.pop();
    lines.forEach(take);
    if (part.done) { break; }
  }
  if (rest.trim()) { take(rest); }
  if (!last) { return { status: 0, ok: false, data: { answer: 'The connection was cut before the answer was ready. Nothing was changed. Please ask again.' } }; }
  return { status: last.status, ok: last.status >= 200 && last.status < 300, data: last.data || {} };
}

// ---------- the text: lines, bold, numbers that open a record, and where a table stands ----------
function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// one line → [{ t, b?, open? }]
export function lineParts(line, links) {
  var keys = Object.keys(links || {}).filter(function (k) { return k.length >= 4; }).sort(function (a, b) { return b.length - a.length; });
  var re = keys.length ? new RegExp('(^|[^A-Za-z0-9-])(' + keys.map(escRe).join('|') + ')(?![A-Za-z0-9]|-[A-Za-z0-9])', 'g') : null;
  var out = [];
  function put(t, b, open) { if (t) { out.push(open ? { t: t, b: b, open: open } : { t: t, b: b }); } }
  String(line || '').split(/(\*\*[^*]+\*\*)/).forEach(function (chunk) {
    if (!chunk) { return; }
    var bold = /^\*\*[^*]+\*\*$/.test(chunk); var text = bold ? chunk.slice(2, -2) : chunk; var at = 0;
    if (re) {
      re.lastIndex = 0; var m = re.exec(text);
      while (m) { put(text.slice(at, m.index + m[1].length), bold); put(m[2], bold, links[m[2]]); at = m.index + m[0].length; re.lastIndex = at; m = re.exec(text); }
    }
    put(text.slice(at), bold);
  });
  return out;
}
// the whole answer → [{ table: 'T1' } | { lines: [parts] }]
export function answerBlocks(text, links) {
  var out = []; var cur = null;
  String(text || '').replace(/^#+\s*/gm, '').split(/(\[\[\s*T\d+\s*\]\])/).forEach(function (bit) {
    var m = /^\[\[\s*(T\d+)\s*\]\]$/.exec(bit);
    if (m) { cur = null; out.push({ table: m[1] }); return; }
    bit.trim().split('\n').forEach(function (line) {
      if (!line.trim()) { cur = null; return; }
      if (!cur) { cur = { lines: [] }; out.push(cur); }
      cur.lines.push(lineParts(line.trim(), links));
    });
    cur = null;
  });
  return out;
}

// ---------- the tables ----------
export var FIRST_ROWS = 8;
export function isFigure(col) { return col.t === 'money' || col.t === 'num'; }
export function cellText(col, v) {
  if (v === null || v === undefined || v === '') { return ''; }
  if (typeof v === 'number' && isFigure(col)) { return v.toLocaleString('en-US', col.t === 'money' ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 }); }
  return String(v);
}
// good = done, bad = late or refused, wait = everything still open
export function tagTone(v) {
  var s = String(v || '').toLowerCase();
  if (/overdue|late|cancel|refus|void|bounced|reject/.test(s)) { return 'bad'; }
  if (/\bnot\b|\bno\b|unpaid|part|open|pending|process|draft|wait/.test(s)) { return 'wait'; }
  if (/paid|shipped|closed|checked|delivered|arrived|completed|settled|posted|loading_doc|cleared|collected/.test(s)) { return 'good'; }
  return 'plain';
}

// ---------- the last answer stays when the person opens a record and comes back ----------
// Kept in the open page only (never on the device, never on the server), per person, for half an hour. An answer with a waiting Yes / No
// is not kept: a change must never be offered a second time.
var KEEP_MS = 30 * 60000; var kept = {};
export function keepAnswer(userId, answer, now) { if (userId) { kept[userId] = Object.assign({}, answer, { at: now || Date.now() }); } }
export function dropAnswer(userId) { delete kept[userId]; }
export function keptAnswer(userId, now) {
  var k = userId ? kept[userId] : null; if (!k) { return null; }
  if ((now || Date.now()) - k.at > KEEP_MS) { delete kept[userId]; return null; }
  return k;
}
