// Plain text out of Word (.docx) and PowerPoint (.pptx) files, so the Training Library's AI and search can read them
// (Claude reads PDFs and pictures directly, but not Office files). No extra package: a .docx / .pptx is a zip of XML files;
// this reads the zip's central directory, inflates only the parts that hold text, and keeps the words.
// Server-only (node zlib). Never throws: a file it cannot read gives ''. SWC-safe: var + concat.
import zlib from 'zlib';

var MAX_PART_BYTES = 30 * 1024 * 1024; // never inflate one part bigger than this

// → [{ name, method, compSize, size, offset }]
export function zipEntries(buf) {
  var out = [];
  if (!buf || buf.length < 22) { return out; }
  var eocd = -1;
  var stop = Math.max(0, buf.length - 65557);
  for (var i = buf.length - 22; i >= stop; i--) { if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) { return out; }
  var count = buf.readUInt16LE(eocd + 10);
  var cd = buf.readUInt32LE(eocd + 16);
  var p = cd;
  for (var n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) { break; }
    var method = buf.readUInt16LE(p + 10);
    var compSize = buf.readUInt32LE(p + 20);
    var size = buf.readUInt32LE(p + 24);
    var nameLen = buf.readUInt16LE(p + 28);
    var extraLen = buf.readUInt16LE(p + 30);
    var commentLen = buf.readUInt16LE(p + 32);
    var offset = buf.readUInt32LE(p + 42);
    var name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.push({ name: name, method: method, compSize: compSize, size: size, offset: offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export function zipRead(buf, entry) {
  try {
    if (!entry || entry.size > MAX_PART_BYTES) { return null; }
    var h = entry.offset;
    if (buf.readUInt32LE(h) !== 0x04034b50) { return null; }
    var start = h + 30 + buf.readUInt16LE(h + 26) + buf.readUInt16LE(h + 28);
    var data = buf.subarray(start, start + entry.compSize);
    if (entry.method === 0) { return Buffer.from(data); }
    if (entry.method === 8) { return zlib.inflateRawSync(data); }
    return null;
  } catch (e) { return null; }
}

function decodeXmlText(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (m, d) { try { return String.fromCodePoint(Number(d)); } catch (e) { return ' '; } })
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ' '; } })
    .replace(/&amp;/g, '&');
}

// Word / PowerPoint XML → text: paragraph ends become new lines, tabs and breaks become spaces, all other tags go.
export function xmlToText(xml) {
  var s = String(xml || '');
  s = s.replace(/<w:tab\/>|<a:tab\/>|<w:br\/>|<a:br\/>/g, ' ');
  s = s.replace(/<\/w:p>|<\/a:p>/g, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeXmlText(s);
  return s.split('\n').map(function (l) { return l.replace(/[ \t ]+/g, ' ').trim(); }).filter(Boolean).join('\n');
}

function slideNumber(name) { var m = /(\d+)\.xml$/.exec(name); return m ? Number(m[1]) : 0; }

// kind: 'docx' | 'pptx'. → text ('' when it cannot be read). maxChars caps the result.
export function officeText(buf, kind, maxChars) {
  try {
    var entries = zipEntries(buf);
    var parts;
    if (kind === 'docx') {
      parts = entries.filter(function (e) { return /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(e.name); });
      parts.sort(function (a, b) { return (a.name === 'word/document.xml' ? 0 : 1) - (b.name === 'word/document.xml' ? 0 : 1); });
    } else if (kind === 'pptx') {
      parts = entries.filter(function (e) { return /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/.test(e.name); });
      parts.sort(function (a, b) {
        var sa = a.name.indexOf('notes') >= 0 ? 1 : 0; var sb = b.name.indexOf('notes') >= 0 ? 1 : 0;
        return slideNumber(a.name) - slideNumber(b.name) || sa - sb;
      });
    } else { return ''; }
    var out = [];
    var total = 0;
    var cap = maxChars || 200000;
    for (var i = 0; i < parts.length && total < cap; i++) {
      var raw = zipRead(buf, parts[i]);
      if (!raw) { continue; }
      var t = xmlToText(raw.toString('utf8'));
      if (!t) { continue; }
      if (kind === 'pptx') { t = (parts[i].name.indexOf('notes') >= 0 ? '[Notes ' : '[Slide ') + slideNumber(parts[i].name) + '] ' + t; }
      out.push(t);
      total += t.length + 1;
    }
    var all = out.join('\n');
    return all.length > cap ? all.substring(0, cap) : all;
  } catch (e) { return ''; }
}
