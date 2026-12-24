// Sale release or inbound load? The small rules shared by the screen and the server (no server code in here).
//
// Max, 24 Dec 2026 (two reports from the team): an inbound trucking bill was told its load "is not in the Warehouse orders", which is
// the OUTBOUND check. Cause: typing any number in "Release #" picked Outbound by itself, also a warehouse load number. KTC's own sale
// releases are 100x-… (every Warehouse order the Hub holds is one, or IH-100x-… for an in-house order); a load number is not.
// SWC-safe: var + string concatenation.

function text(v) { return v == null ? '' : String(v).trim(); }

// "REF 1002-123", "Release 1001 456", "IH-1002-1" → the sale release behind the label, else ''. The 100x and the number must be apart (dash or
// space): "10012345" may just as well be a load number. Every sale release on the live bills is written this way (checked 24 Dec 2026).
export function saleReleaseOf(raw) {
  var bare = text(raw).replace(/^(no\.?|number|ref\.?|reference|release|rel\.?|#)\s*[:#.]?\s*/i, '');
  return /^(IH[\s-]*)?100\d[\s\u2013\u2014-]+\d/i.test(bare) ? bare : '';
}

// true = the text may name a sale release in any spelling: 1002-123, "1002 123", 1002123, IH-1002-1, with any dash, a dot, a slash or an
// underscore, also after other words or right behind letters (KTC1002-123). Wide on purpose: the outbound check is only ever left out for a
// bill on which NO number can be a sale release. Only a digit in front rules it out (70100101 is a load number).
export function mayNameSaleRelease(raw) { return /(^|[^0-9])100\d[\s._/\u2010-\u2015\u2212\uFF0D-]*\d/.test(text(raw)); }

// a release number on the bill = an OUTBOUND bill (Max, Nov 9 2026), but only a sale release; for anything else nothing is guessed
export function directionForRelease(raw) { return saleReleaseOf(raw) ? 'outbound' : null; }

// the vendor's usual direction (Price rules), for a bill that has none. When its number may be a sale release (KTC 1002-900, 1002.900) only
// Outbound may be filled in by itself; else the direction stays open for the validator, never Inbound.
export function usualDirection(vendorDefault, releaseNumber) { return vendorDefault && (vendorDefault === 'outbound' || !mayNameSaleRelease(releaseNumber)) ? vendorDefault : null; }

// typing in "Release #" on the bill form: what changes on the bill besides the number. A direction a person picked is never touched;
// an Outbound that the form picked by itself is taken back when the number is not a sale release after all.
export function directionWhileTyping(bill, raw) {
  var b = bill || {}; var auto = directionForRelease(raw);
  if (!b.shipment_direction) { return auto ? { shipment_direction: auto, direction_source: 'release_number' } : {}; }
  if (b.shipment_direction === 'outbound' && b.direction_source === 'release_number' && !auto && text(raw)) { return { shipment_direction: null, direction_source: null }; }
  return {};
}

function clock(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }

// "🔎 Check warehouse" found nothing: the reason in plain words. answer = the route's match_reference answer; dir = the direction picked
export function nothingFoundWords(reference, answer, dir) {
  var a = answer || {}; var asked = a.receipts_asked || {}; var last = a.receipts_searched || {}; var ref = text(reference);
  if (dir === 'outbound' || dir === 'operational') { return 'No warehouse record matches ' + ref + '.'; }
  if (asked.why === 'no_answer') { return 'The warehouse did not answer just now, and the Hub has not read load ' + ref + ' before. Try again in two minutes.'; }
  if (asked.why === 'asking_now') { return 'The Hub is asking the warehouse for ' + ref + ' right now. Press the button again in a few seconds.'; }
  if (asked.read === true || asked.why === 'asked_recently') {
    var when = asked.read === true ? 'asked just now' : 'asked' + (clock(asked.at) ? ' at ' + clock(asked.at) : ' a moment ago');
    // "none" only when a complete search recorded 0, and it looks for the exact number only (a longer Reference No is not found by it)
    if (asked.complete !== true) { return 'The answer of the warehouse was not complete (' + when + '), so the Hub cannot say whether ' + ref + ' is there. Try again in a minute, or look on the warehouse Scan In screen.'; }
    if (Number(last.found) === 0) { return 'The warehouse has no receipt with exactly this number: ' + ref + ' (' + when + '). Check the number on the bill. On the warehouse Scan In screen the Reference No may have more words in it.'; }
  }
  return 'No warehouse record matches ' + ref + '.';
}
