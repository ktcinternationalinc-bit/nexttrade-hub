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
  var second = new Set(vendorWords(b));
  return first.some(function (word) { return second.has(word); });
}
