// Inbound trucking: does a bill line name a warehouse load whose reference is a NAME + DATE?
// Max, 6 Dec 2026 ("Yes, fix the matching"): load 2143 carries "Synergy El Paso - 7/16/2026" while NexPac's freight bill line
// says "Freight - Trinity Logistics Invoice # 9730024-1 - 07/16/26 - Synergy - El Paso". Same truck, but the words come in a
// different order and the date is written differently, so the whole-token rule (descriptionNamesReference) never matched it.
//
// This rule matches ONLY when ALL hold:
//   1. the load reference holds exactly one date (m/d/yy or m/d/yyyy, separators / - .) and at least one name word of 4+ letters
//      that is not a generic word (inbound, load, freight, missing, paperwork ...);
//   2. the bill line holds that same calendar date (07/16/26 = 7/16/2026);
//   3. every name word of the reference (generic words left out) is in the line as a whole word, in any order; two neighbouring
//      words may be run together on either side (ELPASO = EL PASO), or all the name words in one.
// A misspelt name (Shawnut / Shawmut) does NOT match: unsure = no link. Pure, no IO. SWC-safe: var + string concatenation.

var DATE = /(^|[^0-9])(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?![0-9])/g;
var GENERIC = { INBOUND: 1, OUTBOUND: 1, LOAD: 1, LOADS: 1, FREIGHT: 1, TRUCK: 1, TRUCKS: 1, TRUCKING: 1, MISSING: 1, PAPERWORK: 1,
  DELIVERY: 1, DELIVERED: 1, PICKUP: 1, SHIPMENT: 1, INVOICE: 1, BONDED: 1, NON: 1, THE: 1, AND: 1, FOR: 1, FROM: 1, TO: 1,
  OF: 1, REF: 1, NO: 1, PO: 1, BOL: 1, LTL: 1, FTL: 1 };

function pad(n) { return (n < 10 ? '0' : '') + n; }

// every valid calendar date written in the text, as YYYY-MM-DD
export function datesIn(textValue) {
  var s = typeof textValue === 'string' ? textValue : '';
  var out = [], m;
  DATE.lastIndex = 0;
  while ((m = DATE.exec(s)) !== null) {
    var mo = Number(m[2]), d = Number(m[3]), y = Number(m[4]);
    if (m[4].length === 2) { y = 2000 + y; }
    var probe = new Date(Date.UTC(y, mo - 1, d));
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d) {
      out.push(y + '-' + pad(mo) + '-' + pad(d));
    }
    DATE.lastIndex = m.index + m[0].length;
  }
  return out;
}

function letterWords(textValue) {
  return (String(textValue || '').toUpperCase().replace(DATE, ' ').match(/[A-Z]+/g) || []);
}

// The reference split into its one date and its name words, or null when it is not a name + date reference.
export function nameDateReference(ref) {
  var raw = typeof ref === 'string' || typeof ref === 'number' ? String(ref).trim() : '';
  if (!raw || raw.length > 160) { return null; }
  var dates = datesIn(raw);
  if (dates.length !== 1) { return null; }
  var words = letterWords(raw).filter(function (w) { return !GENERIC[w]; });
  if (!words.some(function (w) { return w.length >= 4; })) { return null; }
  var longest = words.slice().sort(function (a, b) { return b.length - a.length || (a < b ? -1 : a > b ? 1 : 0); })[0];
  return { raw: raw, date: dates[0], words: words, longest: longest };
}

// Does the bill line name this load by name + date? parsed comes from nameDateReference (or pass the raw reference).
export function descriptionNamesNameDate(description, parsed) {
  var p = parsed && parsed.words ? parsed : nameDateReference(parsed);
  if (!p || typeof description !== 'string') { return false; }
  if (datesIn(description).indexOf(p.date) < 0) { return false; }
  var tokens = letterWords(description), have = {};
  tokens.forEach(function (t, i) { have[t] = 1; if (i + 1 < tokens.length) { have[t + tokens[i + 1]] = 1; } });
  // the name words one by one; two neighbouring name words may be run together in the line (ELPASO for "El Paso"), or all of them
  var i = 0, w = p.words;
  while (i < w.length) {
    if (have[w[i]] === 1) { i++; continue; }
    if (i + 1 < w.length && have[w[i] + w[i + 1]] === 1) { i += 2; continue; }
    break;
  }
  return i >= w.length || (w.length > 1 && tokens.indexOf(w.join('')) >= 0);
}
