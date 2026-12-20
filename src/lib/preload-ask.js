// Ask Max: an optional second look at a Preload draft invoice. Server-safe (no browser code).
// The answer is advice. It never posts an invoice and Confirm never waits for it.
// A fuller messenger will take this over later, so it stays small: one table, one route.

export const ASK_TABLE = 'preload_invoice_asks_1';
export const DRAFT_TABLE = 'preload_invoice_drafts_27';
export const ASK_ANSWERS = ['looks_good', 'changes'];
export const ASK_NOTE_MAX = 500;
export const ANSWER_NOTE_MAX = 1000;
export const CHANGES_NOTE_MIN = 3;
export const OPEN_STATUSES = ['draft', 'review'];

// '' for nothing typed, null when it is not text or is too long.
export function cleanNote(value, max) {
  if (value == null) return '';
  if (typeof value !== 'string') return null;
  const text = value.split('\r\n').join('\n').split('\r').join('\n').trim();
  return text.length > max ? null : text;
}

// The table is added by sql/preload-ask-max.sql. Until that is run the box simply stays hidden.
export function askNotSetUp(error) {
  if (!error) return false;
  const text = String(error.message || '');
  return ['42P01', 'PGRST205', 'PGRST204'].includes(error.code) ||
    (text.includes(ASK_TABLE) && /does not exist|could not find|schema cache/i.test(text));
}

// One question as the screen shows it. draft = the Preload draft as it is now.
export function askView(row, draft) {
  const posted = !draft || !OPEN_STATUSES.includes(draft.status);
  const answered = ASK_ANSWERS.includes(row.answer);
  let state = answered ? row.answer : 'waiting';
  if (!answered && row.closed_reason === 'superseded') state = 'superseded';
  else if (!answered && (row.closed_at || posted)) state = 'closed';
  return {
    id: String(row.id), revision: Number(row.revision), asked_by_name: row.asked_by_name || 'Staff',
    asked_at: row.asked_at, note: row.note || '', state,
    // An answer speaks for the revision it was given on. After an edit it is out of date.
    stale: answered && !posted && Number(row.answered_revision) !== Number(draft.revision),
    posted,
    answer_note: answered ? row.answer_note || '' : '',
    answered_by_name: answered ? row.answered_by_name || 'Max' : '',
    answered_at: answered ? row.answered_at : null,
    answered_revision: answered ? Number(row.answered_revision) : null
  };
}

// Alert text for the bell. Deliberately no customer, no amount and nothing a person typed:
// an alert can show on a locked phone. The invoice and release numbers say which draft it is.
function which(draft) {
  return 'Invoice ' + String(draft.invoice_number || '') + ' · release ' + String(draft.release_number || '');
}
export function askAlert(draft, askerName) {
  return {
    type: 'invoice',
    title: 'Draft invoice: a second look is asked (optional)',
    body: which(draft) + '. Asked by ' + String(askerName || 'staff') +
      '. Open the Hub, then USA · Money in, then Invoices: it is at the top under Waiting for your answer. The invoice can be confirmed without your answer.'
  };
}
export function answerAlert(draft, answer) {
  return {
    type: 'invoice',
    title: answer === 'looks_good' ? 'Max: looks good (advice)' : 'Max asks for changes',
    body: which(draft) + '. To read the answer open Invoices, then Drafts, then Edit draft.' +
      (answer === 'looks_good' ? ' Only Confirm invoice posts it.' : '')
  };
}
// The same two alerts for a phone (v55.83-AIA). Same rule: no customer, no amount and nothing a person typed.
// A tap opens that draft itself: <hub>/?ask=<order number> lands on the draft, where the question and the answer buttons are.
export function askLink(draft) {
  return '/?ask=' + encodeURIComponent(String(Number(draft.order_id)));
}
export function askPush(draft, askerName) {
  return {
    kind: 'preload_ask',
    title: 'KTC Hub · ' + String(askerName || 'Staff').slice(0, 60) + ' asks about a draft invoice',
    body: which(draft) + '. Tap to open it and answer. It can be confirmed without your answer.',
    tag: 'preload-ask-' + String(Number(draft.order_id)), urgent: false, url: askLink(draft)
  };
}
export function answerPush(draft, answer) {
  return {
    kind: 'preload_answer',
    title: 'KTC Hub · ' + (answer === 'looks_good' ? 'Max: looks good (advice)' : 'Max asks for changes'),
    body: which(draft) + '. Tap to open the draft.' + (answer === 'looks_good' ? ' Only Confirm invoice posts it.' : ''),
    tag: 'preload-ask-' + String(Number(draft.order_id)), urgent: false, url: askLink(draft)
  };
}
// Called after an invoice is confirmed: every question on that draft is closed. Never throws,
// and a missing table changes nothing: Confirm does not depend on Ask Max.
export async function closeAsksOnConfirm(db, orderId) {
  try {
    const result = await db.from(ASK_TABLE).update({ closed_at: new Date().toISOString(), closed_reason: 'confirmed' })
      .eq('order_id', orderId).is('closed_at', null).select('id');
    return result && !result.error && Array.isArray(result.data) ? result.data.length : 0;
  } catch {
    return 0;
  }
}
