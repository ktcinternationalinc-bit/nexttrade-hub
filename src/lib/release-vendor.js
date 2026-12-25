// Compare the substantive parts of the names. Punctuation and generic
// corporate/transport words alone cannot identify a vendor.
var generic = new Set(['the','llc','inc','ltd','corp','company','co','logistic','logistics','trucking','transport',
  'transportation','freight','shipping','services','service','international','intl','group','lines','line','express',
  'usa','us','incorporated','corporation','limited']);
function vendorWords(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/)
    .filter(function (word) { return word.length >= 2 && !generic.has(word); });
}
export function sameVendor(a, b) {
  var first = vendorWords(a);
  var words = vendorWords(b);
  var second = new Set(words);
  if (first.some(function (word) { return second.has(word); })) { return true; }
  // the same name written with and without a space: "Blue Sky" and "BLUESKY UNLIMITED INC"
  var x = first.join(''); var y = words.join('');
  return Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x));
}
