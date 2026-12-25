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

// "🔎 Check warehouse": what the number on the bill is matched to. Max, 24 Dec 2026: an inbound trucker's bill is matched to what came IN, an
// outbound bill to what goes OUT, never the other way round. side = the direction picked, else the suggested one; when neither is known both
// sides are read, and a number found on both says so. A number that only the OTHER side has is never a match: it is said, so the person can
// correct the number or the direction. answer = the route's match_reference answer → { hits, none }
export function warehouseMatch(reference, answer, side) {
  var a = answer || {};
  var out = (a.warehouse_orders || []).map(function (o) { return 'order ' + o.release_number + ' (' + (o.customer_name || '?') + ', ' + (o.order_date || '?') + ')'; });
  var came = (a.receipts || []).map(function (r) { return { arrived: true, words: 'warehouse receipt ' + r.receipt_id + ' (' + [r.reference, r.supplier, r.received ? 'received ' + r.received : '', r.bonded === true ? 'bonded' : r.bonded === false ? 'not bonded' : '', r.rows ? r.rows + ' lines scanned in' : r.items ? r.items + ' items' : '', r.ready ? '' : 'not finished'].filter(Boolean).join(', ') + ')' }; })
    .concat((a.shipments || []).map(function (sh) { var arrived = !!sh.received_date || /^(received|arrived|complete|completed)$/i.test(text(sh.status)); return { arrived: arrived, words: 'shipment ' + sh.shipment_ref + ' (' + [sh.supplier_name || '?', sh.received_date ? 'received ' + sh.received_date : text(sh.status), arrived ? '' : 'not received yet'].filter(Boolean).join(', ') + ')' }; }));
  var cameWords = came.map(function (c) { return c.words; });
  if (side === 'inbound' || side === 'outbound') {
    var mine = side === 'inbound' ? cameWords : out; var other = side === 'inbound' ? out : cameWords;
    if (mine.length) { return { hits: mine.slice(0, 5), none: '' }; }
    return { hits: [], none: nothingFoundWords(reference, a, side) + (other.length ? (side === 'inbound' ? ' An order going OUT has it: ' : came[0].arrived ? ' A load that came IN has it: ' : ' An inbound shipment has it: ') + other[0] + '.' + (sideRead(a, side) ? ' Check the number, or the direction in step 2.' : '') : '') };
  }
  var both = side === 'operational' ? '. This bill is marked Operational (not for a shipment): check the direction in step 2.' : '. Pick the direction in step 2.';
  if (out.length && came.length) { return { hits: ['going OUT: ' + out[0] + (came[0].arrived ? '. Came IN: ' : '. Inbound: ') + cameWords[0] + both].concat(out.slice(1), cameWords.slice(1)).slice(0, 5), none: '' }; }
  var all = out.concat(cameWords);
  // one side found, the other could not be read: that is said with it
  if (all.length && (out.length ? a.receipts_error : a.orders_error)) { all[0] += '. ' + (!out.length ? 'The Warehouse orders could not be read just now' : /not set up/i.test(text(a.receipts_error)) ? 'The warehouse receipts are not set up in the Hub' : 'What came IN could not be read just now') + ', so only this side was checked'; }
  return { hits: all.slice(0, 5), none: all.length ? '' : nothingFoundWords(reference, a, side) };
}

// was the bill's own side really read? If not, “check the number” would be the wrong advice
function sideRead(a, side) {
  if (side === 'outbound') { return !a.orders_error; }
  var asked = a.receipts_asked || {};
  return !a.receipts_error && ['no_answer', 'asking_now', 'not_set_up'].indexOf(asked.why) < 0 && !((asked.read === true || asked.why === 'asked_recently') && asked.complete !== true);
}

// "🔎 Check warehouse" found nothing: the reason in plain words. answer = the route's match_reference answer; dir = the direction picked
export function nothingFoundWords(reference, answer, dir) {
  var a = answer || {}; var asked = a.receipts_asked || {}; var last = a.receipts_searched || {}; var ref = text(reference);
  // what could not be read is never “not there” (second reader, 24 Dec)
  var unread = function (what) { return what + ' could not be read just now, so the Hub cannot say whether ' + ref + ' is there. Try again in a minute.'; };
  if (a.orders_error && dir !== 'inbound') { return unread('The Warehouse orders'); }
  if (dir === 'outbound') { return 'No order going OUT has this number: ' + ref + '.'; }
  if (asked.why === 'not_set_up' || /not set up/i.test(text(a.receipts_error))) { return 'The warehouse receipts are not set up in the Hub, so ' + ref + ' was not looked up there.'; }
  if (a.receipts_error) { return unread('The warehouse receipts'); }
  if (dir === 'operational') { return 'No warehouse record matches ' + ref + '.'; }
  if (asked.why === 'no_answer') { return 'The warehouse did not answer just now, and the Hub has not read load ' + ref + ' before. Try again in two minutes.'; }
  if (asked.why === 'asking_now') { return 'The Hub is asking the warehouse for ' + ref + ' right now. Press the button again in a few seconds.'; }
  if (asked.read === true || asked.why === 'asked_recently') {
    var when = asked.read === true ? 'asked just now' : 'asked' + (clock(asked.at) ? ' at ' + clock(asked.at) : ' a moment ago');
    // "none" only when a complete search recorded 0, and it looks for the exact number only (a longer Reference No is not found by it)
    if (asked.complete !== true) { return 'The answer of the warehouse was not complete (' + when + '), so the Hub cannot say whether ' + ref + ' is there. Try again in a minute, or look on the warehouse Scan In screen.'; }
    if (Number(last.found) === 0) { return 'The warehouse has no receipt with exactly this number: ' + ref + ' (' + when + '). Check the number on the bill. On the warehouse Scan In screen the Reference No may have more words in it.'; }
  }
  // the Hub's own copy has no such receipt, and the warehouse did not say “none”: only that much is said
  var held = dir === 'inbound' ? 'The Hub has no warehouse receipt with this number: ' + ref + '.' : 'No warehouse record in the Hub matches ' + ref + '.';
  if (asked.why === 'no_number' && !saleReleaseOf(ref)) { return held + ' The warehouse was not asked: a load number has 6 or more characters, with digits in it.'; }
  if (Number(last.found) > 0) { return held + ' The warehouse did find a receipt for it. Look for it on the warehouse Scan In screen.'; }
  return held;
}
