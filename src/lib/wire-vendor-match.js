// v55.83-ABK — Max, 3 Dec: "for the wire paying vendor directly -- no need to enter the copy of the wire. you could verify it
//  directly from the ktc feeds...you will match the wire amount and the vendor and automatically close and mark as sent."
// Does a bank line NAME the vendor? Pure (no database): used by the server matcher and by its tests.
// It errs on the side of "not named": a line that does not clearly show the vendor is left for a person to confirm with one click.

// words that say nothing about WHO was paid
var STOP = { LLC: 1, INC: 1, CO: 1, CORP: 1, CORPORATION: 1, COMPANY: 1, LTD: 1, LIMITED: 1, LP: 1, LLP: 1, PLC: 1, THE: 1, AND: 1, OF: 1,
  SA: 1, SAE: 1, SRL: 1, GMBH: 1, BV: 1, PTE: 1, PVT: 1, USA: 1, US: 1 };

function clean(s) { return String(s == null ? '' : s).toUpperCase().replace(/&/g, ' AND ').replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(); }

// the words of a vendor's name that identify it (company endings and filler words left out)
export function vendorWords(name) {
  var all = clean(name).split(' ').filter(function (w) { return !!w; });
  var keep = all.filter(function (w) { return !STOP[w]; });
  return keep.length ? keep : all;
}

// true only when the bank line shows the vendor: the first words of the vendor's name (up to 3) all appear in the line as whole
// words, or the name written without spaces appears in the line written without spaces ("A M B TRANSPORT" = "AMB TRANSPORT").
// A name too short to be told apart (under 4 letters / digits in all) never matches by itself.
export function bankLineNamesVendor(vendorName, bankText) {
  var need = vendorWords(vendorName).slice(0, 3);
  var joined = need.join('');
  if (joined.length < 4) { return false; }
  var hay = clean(bankText);
  if (!hay) { return false; }
  var padded = ' ' + hay + ' ';
  var all = true;
  for (var i = 0; i < need.length; i++) { if (padded.indexOf(' ' + need[i] + ' ') < 0) { all = false; break; } }
  if (all) { return true; }
  return joined.length >= 6 && hay.replace(/ /g, '').indexOf(joined) >= 0;
}

// any of the names (the wire's payee, the vendors on its bills) shown in the bank line
export function bankLineNamesAny(names, bankText) {
  var list = names || [];
  for (var i = 0; i < list.length; i++) { if (list[i] && bankLineNamesVendor(list[i], bankText)) { return true; } }
  return false;
}
