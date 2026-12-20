// v55.83-AHZ — draws the Hub's app icon (black square, white KTC, gold bar, gold HUB) with no outside package and writes:
//   public/icon.svg, public/icon-192.png, public/icon-512.png, public/apple-touch-icon.png (180), public/icon-badge.png (96, white on clear)
// Run: node scripts/build-hub-icons.js   (the files are committed; run again only to change the drawing)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const FONT = {
  K: ['X...X', 'X..X.', 'X.X..', 'XX...', 'X.X..', 'X..X.', 'X...X'],
  T: ['XXXXX', '..X..', '..X..', '..X..', '..X..', '..X..', '..X..'],
  C: ['.XXXX', 'X....', 'X....', 'X....', 'X....', 'X....', '.XXXX'],
  H: ['X...X', 'X...X', 'X...X', 'XXXXX', 'X...X', 'X...X', 'X...X'],
  U: ['X...X', 'X...X', 'X...X', 'X...X', 'X...X', 'X...X', '.XXX.'],
  B: ['XXXX.', 'X...X', 'X...X', 'XXXX.', 'X...X', 'X...X', 'XXXX.'],
};
const WHITE = [255, 255, 255];
const GOLD = [245, 184, 0];

// the drawing as rectangles on a 512 x 512 board; everything sits inside the middle 80% so a round phone mask never cuts it
function word(text, cell, top, colour) {
  const out = [];
  const width = text.length * 5 * cell + (text.length - 1) * cell;
  const left = Math.round((512 - width) / 2);
  text.split('').forEach(function (ch, n) {
    FONT[ch].forEach(function (row, y) {
      row.split('').forEach(function (bit, x) {
        if (bit === 'X') { out.push({ x: left + n * 6 * cell + x * cell, y: top + y * cell, w: cell, h: cell, c: colour }); }
      });
    });
  });
  return out;
}
function shapes(badge) {
  if (badge) { return word('KTC', 24, 172, WHITE); }
  return word('KTC', 16, 150, WHITE).concat([{ x: 120, y: 286, w: 272, h: 8, c: GOLD }], word('HUB', 8, 318, GOLD));
}

function crc32(buf) {
  let c; let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) { c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function png(size, badge) {
  const S = 4; // draw 4 times larger, then average: clean edges at any size
  const big = size * S; const scale = big / 512;
  const px = new Uint8Array(big * big * 4); // clear black
  if (!badge) { for (let i = 0; i < big * big; i++) { px[i * 4 + 3] = 255; } }
  shapes(badge).forEach(function (r) {
    const x0 = Math.round(r.x * scale); const x1 = Math.round((r.x + r.w) * scale);
    const y0 = Math.round(r.y * scale); const y1 = Math.round((r.y + r.h) * scale);
    for (let y = y0; y < y1; y++) { for (let x = x0; x < x1; x++) { const i = (y * big + x) * 4; px[i] = r.c[0]; px[i + 1] = r.c[1]; px[i + 2] = r.c[2]; px[i + 3] = 255; } }
  });
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let dy = 0; dy < S; dy++) { for (let dx = 0; dx < S; dx++) { const i = ((y * S + dy) * big + (x * S + dx)) * 4; const al = px[i + 3]; r += px[i] * al; g += px[i + 1] * al; b += px[i + 2] * al; a += al; } }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = a ? Math.round(r / a) : 0; raw[o + 1] = a ? Math.round(g / a) : 0; raw[o + 2] = a ? Math.round(b / a) : 0; raw[o + 3] = Math.round(a / (S * S));
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function svg() {
  const hex = function (c) { return '#' + c.map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join(''); };
  const rects = shapes(false).map(function (r) { return '<rect x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '" fill="' + hex(r.c) + '"/>'; }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" shape-rendering="crispEdges"><title>KTC Hub</title><rect width="512" height="512" fill="#000000"/>' + rects + '</svg>\n';
}

const pub = path.join(__dirname, '..', 'public');
fs.writeFileSync(path.join(pub, 'icon.svg'), svg());
fs.writeFileSync(path.join(pub, 'icon-192.png'), png(192, false));
fs.writeFileSync(path.join(pub, 'icon-512.png'), png(512, false));
fs.writeFileSync(path.join(pub, 'apple-touch-icon.png'), png(180, false));
fs.writeFileSync(path.join(pub, 'icon-badge.png'), png(96, true));
console.log('icons written to ' + pub);
