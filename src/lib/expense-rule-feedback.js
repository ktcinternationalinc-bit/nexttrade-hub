// batchSet counts failed batches. Some may be shorter than 200 or contain
// protected rows, so the number of failed transactions cannot be inferred.
export function publicRuleApplication(result) {
  if (!result) return null;
  if (result.error) return { error: 'Could not confirm the rule update. Review the matching transactions before retrying.' };
  var out = {};
  ['applied', 'matches', 'flagged', 'problems', 'already_right', 'left_people', 'verified_untouched',
    'overwrote_people', 'filled_blank', 'retargeted', 'scanned'].forEach(function (key) {
    out[key] = Number.isSafeInteger(result[key]) && result[key] > 0 ? result[key] : 0;
  });
  if (result.flag_error) out.flag_error = 'Could not confirm all company marks.';
  if (result.skipped === 'transfer') out.error = 'Transfer rules require manual pairing. Review these transactions.';
  out.partial = !!((out.problems || out.flag_error) && (out.applied || out.flagged));
  return out;
}

export function ruleApplicationFeedback(result, saved) {
  var start = saved ? saved + ' ' : '';
  if (!result) return { warning: false, text: saved || '' };
  if (result.error) return { warning: true, text: start + 'Could not confirm the update. Review the matching transactions before retrying.' };
  var human = result.skipped_human || result.left_people;
  var verified = result.skipped_verified || result.verified_untouched;
  var words = [];
  if (result.problems) words.push(result.problems + ' update batch' + (result.problems === 1 ? '' : 'es') + ' failed.');
  if (result.flag_error) words.push('Could not confirm all company marks.');
  var warning = words.length > 0;
  if (result.applied || !result.flagged) words.push('Categorized ' + result.applied + ' of ' + result.matches + ' matching ' + (result.matches === 1 ? 'line.' : 'lines.'));
  if (result.flagged) words.push('Marked ' + result.flagged + ' outgoing payment' + (result.flagged === 1 ? '' : 's') + ' for the company.');
  if (warning) {
    words.push('Review the matching transactions before retrying.');
  } else {
    if (result.already_right) words.push(result.already_right + ' already had this category.');
    if (human) words.push(human + ' manual ' + (human === 1 ? 'pick' : 'picks') + ' kept.');
    if (verified) words.push(verified + ' verified ' + (verified === 1 ? 'line' : 'lines') + ' unchanged.');
  }
  return { warning: warning, text: start + words.join(' ') };
}
