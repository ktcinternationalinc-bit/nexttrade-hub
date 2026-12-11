// Help · New menu guide (Max 11 Dec 2026: "a help button ... right on the top ... that they can open it up and see exactly
// what's going on", view it or download it). The guide is one page made from the Hub's own menu code:
//   scripts/build-menu-guide.js  →  src/lib/menu-guide-data.json + src/lib/menu-guide-template.js
// These helpers only put the person's view into that page. Pure, no React, no database. SWC-safe (var + string concat).
import { destKey } from './hub-nav';

export var GUIDE_FILE_NAME = 'Hub-menu-guide.html';

// The page to show or save. viewer 'super' = the super admin: the whole map, nothing marked (never hidden from them).
// Anyone else = 'person': the whole map too, with the screens they can open marked (mine = destination keys).
export function guideHtml(template, data, viewer, mine) {
  var d = {};
  Object.keys(data || {}).forEach(function (k) { d[k] = data[k]; });
  d.viewer = viewer === 'super' ? 'super' : 'person';
  d.mine = d.viewer === 'person' && Array.isArray(mine) ? mine.slice() : null;
  // the data sits inside a <script> block: "<" is written as \u003c so no text in it can close that block
  var json = JSON.stringify(d).replace(/</g, '\\u003c')
    .split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');
  var parts = String(template || '').split('__DATA__');
  if (parts.length !== 2) { throw new Error('The menu guide page must hold __DATA__ exactly once.'); }
  return parts[0] + json + parts[1];
}

// The screens a person can open, from their menu (the same rules as the old menu): 'treasury', 'accounting:bills', ...
export function mineKeys(menu) {
  var seen = {}; var out = [];
  (menu || []).forEach(function (g) {
    (g.screens || []).forEach(function (sc) {
      (sc.tabs || []).forEach(function (tb) {
        var k = destKey(tb);
        if (k && !seen[k]) { seen[k] = true; out.push(k); }
      });
    });
  });
  return out.sort();
}
