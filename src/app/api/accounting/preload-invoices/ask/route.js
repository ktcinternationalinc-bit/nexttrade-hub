// Ask Max: an optional second look at a Preload draft invoice.
//   GET  ?order_id=N | ?invoice_id=uuid  -> the questions and answers on that draft (staff with invoice access)
//   GET  ?open=1                         -> the unanswered questions, for the owner's sign-in only
//   GET  ?ticks=1&order_id=N             -> how far MY phone alert about the draft's current question (or my answer to it) got (v55.83-AJA)
//   POST { action:'ask', order_id, revision, note }                -> the maker asks (needs invoice create or edit)
//   POST { action:'answer', ask_id, revision, answer, note }       -> only the owner's own sign-in answers
// The answer is advice: it never posts an invoice and Confirm never waits for it.
// The alert text carries no customer, no amount and nothing a person typed.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifiedCaller } from '../../../../../lib/verified-caller';
import { loadUserPermissions, userHasPermission } from '../../../../../lib/server-permissions';
import { windowFloorFor } from '../../../../../lib/visibility-window-server';
import { US_WAVE_BUSINESS_ID } from '../../../../../lib/business-of';
import { visibleDraft } from '../../../../../lib/preload-draft-27';
import { ASK_TABLE, DRAFT_TABLE, ASK_ANSWERS, ASK_NOTE_MAX, ANSWER_NOTE_MAX, CHANGES_NOTE_MIN, OPEN_STATUSES,
  cleanNote, askNotSetUp, askView, askAlert, answerAlert, askPush, answerPush } from '../../../../../lib/preload-ask';
import { ringPeople } from '../../../../../lib/phone-alerts-server'; // v55.83-AIA: the same people also get the alert on their phone
import { askTicksFor } from '../../../../../lib/alert-receipts-server'; // v55.83-AJA
import { alertPeople } from '../../../../../lib/alert-rules-server'; // v55.83-AIJ: who gets the question is Max's own list; with no list saved, the owners as before

export const dynamic = 'force-dynamic';
export const maxDuration = 30; // v55.83-AIA: room for the phone alert, which waits at most 8 seconds per phone

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const wholeNumber = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
const draftColumns = 'order_id,revision,status,invoice_number,release_number,header,created_at,invoice_id';
const askColumns = 'id,order_id,revision,asked_by,asked_by_name,asked_at,note,answer,answer_note,answered_revision,' +
  'answered_by,answered_by_name,answered_at,closed_at,closed_reason';

class Stop extends Error {
  constructor(message, status, more) { super(message); this.status = status || 400; this.more = more || null; }
}
function reply(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}
function failure(error) {
  if (error instanceof Stop) return reply({ ok: false, error: error.message, ...(error.more || {}) }, error.status);
  return reply({ ok: false, error: 'Ask Max is unavailable right now. Please try again.' }, 503);
}
function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
}
// A failed read stops here. A table that is not there yet is reported as "not switched on".
function rows(result) {
  if (result && result.error) {
    if (askNotSetUp(result.error)) throw new Stop('Ask Max is not switched on yet.', 503, { setup: false });
    throw new Stop('Ask Max is unavailable right now. Please try again.', 503);
  }
  return (result && result.data) || null;
}

async function access(req, body) {
  const who = await verifiedCaller(req, body, createClient);
  if (who.error || !who.userId) throw new Stop(who.error || 'Sign in again.', who.status || 401);
  const db = admin();
  const ctx = await loadUserPermissions(db, who.userId);
  if (!ctx?.role || (ctx.readError && !ctx.isSuperAdmin)) throw new Stop('Unable to verify invoice access.', 503);
  const has = key => userHasPermission(ctx, key);
  if (['accountant', 'client', 'customer', 'vendor'].includes(ctx.role) || !has('invoices.view')) {
    throw new Stop('Invoice viewing access is required.', 403);
  }
  const win = await windowFloorFor(db, ctx);
  if (win.error) throw new Stop('Unable to verify the invoice history window.', 503);
  return { db, actor: who.userId, floor: win.floor,
    canAsk: has('invoices.create') || has('invoices.edit'),
    // Only the owner's own sign-in answers. No switch grants this.
    canAnswer: ctx.isSuperAdmin === true };
}

async function draftByOrder(db, orderId, floor) {
  const draft = rows(await db.from(DRAFT_TABLE).select(draftColumns).eq('order_id', orderId).maybeSingle());
  if (!draft || !visibleDraft(draft, floor)) throw new Stop('Invoice or draft unavailable.', 404);
  return draft;
}
// Follow the real link from a confirmed invoice to its draft, never a number the browser sends.
async function draftByInvoice(db, invoiceId, floor) {
  const invoice = rows(await db.from('accounting_invoices').select('id,invoice_date,wave_business_id,currency')
    .eq('id', invoiceId).maybeSingle());
  if (!invoice || invoice.wave_business_id !== US_WAVE_BUSINESS_ID || invoice.currency === 'EGP' ||
      (floor && !(invoice.invoice_date >= floor))) throw new Stop('Invoice or draft unavailable.', 404);
  return rows(await db.from(DRAFT_TABLE).select(draftColumns).eq('invoice_id', invoiceId).eq('status', 'confirmed').maybeSingle());
}
async function nameOf(db, userId) {
  try {
    const person = await db.from('users').select('name').eq('id', userId).maybeSingle();
    return String((person && person.data && person.data.name) || '').trim().slice(0, 120) || null;
  } catch { return null; }
}
// The bell, and since v55.83-AIA the same people's phones (push). Best effort: a failed alert never undoes the question or the answer.
// The number returned is still the bell's. The phone alert is an extra on top and cannot change it.
// asker = who sent this alert, the person who asked or (v55.83-AJA) who answered: that person sees whether it reached the phone.
async function ring(db, userIds, alert, push, asker) {
  // v55.83-AIJ: only the question itself has a list (Set-up, Alerts & messages). Switched off there = nobody is alerted; it still waits on Home.
  const told = push && push.kind === 'preload_ask' ? (await alertPeople(db, 'preload_ask', userIds, { skip: [asker] })).people : userIds;
  const ids = [...new Set(told.filter(Boolean))];
  if (!ids.length) return 0;
  let rang = 0;
  try {
    const result = await db.from('notifications').insert(ids.map(id =>
      ({ user_id: id, type: alert.type, title: alert.title, body: alert.body, read: false })));
    rang = result && result.error ? 0 : ids.length;
  } catch { rang = 0; }
  if (push) { try { await ringPeople(db, ids, push, undefined, { actorId: asker }); } catch { /* the phone alert is an extra */ } }
  return rang;
}
async function owners(db) {
  try {
    const result = await db.from('users').select('id').eq('role', 'super_admin').eq('active', true);
    return ((result && result.data) || []).map(row => row.id);
  } catch { return []; }
}

export async function GET(req) {
  try {
    const { db, actor, floor, canAsk, canAnswer } = await access(req, {});
    const q = new URL(req.url).searchParams;
    if (q.get('ticks') === '1') {
      // The same doors as the questions themselves: invoice access now, the history window, and this draft.
      const about = q.get('order_id');
      if (!wholeNumber(about)) throw new Stop('Choose one invoice or draft.', 400);
      const seen = await draftByOrder(db, Number(about), floor);
      const asked = rows(await db.from(ASK_TABLE).select(askColumns).eq('order_id', seen.order_id)
        .order('id', { ascending: false }).limit(1)) || [];
      const told = await askTicksFor(db, { userId: actor }, Number(seen.order_id), asked);
      if (!told.ok) throw new Stop('This could not be read right now.', 503);
      return reply({ ok: true, ticks: told.ticks });
    }
    if (q.get('open') === '1') {
      // The owner's own list: questions still waiting on a draft that is still a draft.
      if (!canAnswer) return reply({ ok: true, asks: [] });
      const waiting = rows(await db.from(ASK_TABLE).select(askColumns).is('answer', null).is('closed_at', null)
        .order('id', { ascending: false }).limit(50)) || [];
      if (!waiting.length) return reply({ ok: true, asks: [] });
      const drafts = rows(await db.from(DRAFT_TABLE).select(draftColumns)
        .in('order_id', [...new Set(waiting.map(row => row.order_id))])) || [];
      const byOrder = new Map(drafts.map(row => [Number(row.order_id), row]));
      return reply({ ok: true, asks: waiting.map(row => ({ row, draft: byOrder.get(Number(row.order_id)) }))
        .filter(({ draft }) => draft && OPEN_STATUSES.includes(draft.status) && visibleDraft(draft, floor))
        .map(({ row, draft }) => ({ id: String(row.id), order_id: Number(row.order_id),
          invoice_number: draft.invoice_number, release_number: draft.release_number,
          asked_by_name: row.asked_by_name || 'Staff', asked_at: row.asked_at, note: row.note || '',
          revision: Number(row.revision), draft_revision: Number(draft.revision) })) });
    }
    const invoice = q.get('invoice_id'), order = q.get('order_id');
    if (q.getAll('invoice_id').length + q.getAll('order_id').length !== 1 ||
        (invoice !== null && !uuid.test(invoice)) || (order !== null && !wholeNumber(order))) {
      throw new Stop('Choose one invoice or draft.', 400);
    }
    const draft = invoice ? await draftByInvoice(db, invoice, floor) : await draftByOrder(db, Number(order), floor);
    // An invoice that never was a Preload draft has no questions.
    if (!draft) return reply({ ok: true, asks: [], revision: null, canAsk: false, canAnswer: false });
    const list = rows(await db.from(ASK_TABLE).select(askColumns).eq('order_id', draft.order_id)
      .order('id', { ascending: false }).limit(30)) || [];
    const open = OPEN_STATUSES.includes(draft.status);
    return reply({ ok: true, asks: list.map(row => askView(row, draft)), revision: Number(draft.revision),
      canAsk: canAsk && open, canAnswer: canAnswer && open });
  } catch (error) { return failure(error); }
}

export async function POST(req) {
  try {
    if (Number(req.headers.get('content-length')) > 20000) throw new Stop('This message is too long.', 413);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Stop('Choose a valid action.', 400);
    const { db, actor, floor, canAsk, canAnswer } = await access(req, body);
    const revision = body.revision;
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Stop('Choose a valid draft.', 400);

    if (body.action === 'ask') {
      if (!canAsk) throw new Stop('Asking needs invoice create or edit access.', 403);
      if (!Number.isSafeInteger(body.order_id) || body.order_id <= 0) throw new Stop('Choose a valid draft.', 400);
      const note = cleanNote(body.note, ASK_NOTE_MAX);
      if (note === null) throw new Stop('Keep the question under ' + ASK_NOTE_MAX + ' characters.', 400);
      const draft = await draftByOrder(db, body.order_id, floor);
      if (!OPEN_STATUSES.includes(draft.status)) throw new Stop('This invoice is already confirmed.', 409);
      if (revision !== Number(draft.revision)) throw new Stop('This draft changed. Reload before asking.', 409);
      const waiting = rows(await db.from(ASK_TABLE).select(askColumns).eq('order_id', draft.order_id)
        .is('answer', null).is('closed_at', null).maybeSingle());
      // Pressing twice on the same revision is one question and one alert.
      if (waiting && Number(waiting.revision) === revision) return reply({ ok: true, ask: askView(waiting, draft), alerted: 0 });
      if (waiting) {
        rows(await db.from(ASK_TABLE).update({ closed_at: new Date().toISOString(), closed_reason: 'superseded' })
          .eq('id', waiting.id).is('answer', null).is('closed_at', null).select('id'));
      }
      const askerName = await nameOf(db, actor);
      const added = await db.from(ASK_TABLE).insert({ order_id: draft.order_id, revision, asked_by: actor,
        asked_by_name: askerName, note: note || null }).select(askColumns).maybeSingle();
      if (added && added.error && added.error.code === '23505') {
        // Two people asked at the same moment: the first question stands.
        const first = rows(await db.from(ASK_TABLE).select(askColumns).eq('order_id', draft.order_id)
          .is('answer', null).is('closed_at', null).maybeSingle());
        if (first) return reply({ ok: true, ask: askView(first, draft), alerted: 0 });
      }
      const ask = rows(added);
      if (!ask) throw new Stop('The question could not be saved. Please try again.', 503);
      const alerted = await ring(db, (await owners(db)).filter(id => id !== actor), askAlert(draft, askerName), askPush(draft, askerName), actor);
      return reply({ ok: true, ask: askView(ask, draft), alerted });
    }

    if (body.action === 'answer') {
      if (!canAnswer) throw new Stop('Only the owner can answer, from their own sign-in.', 403);
      if (!wholeNumber(body.ask_id)) throw new Stop('Choose a valid question.', 400);
      if (!ASK_ANSWERS.includes(body.answer)) throw new Stop('Choose Looks good or Request changes.', 400);
      const note = cleanNote(body.note, ANSWER_NOTE_MAX);
      if (note === null) throw new Stop('Keep the comment under ' + ANSWER_NOTE_MAX + ' characters.', 400);
      if (body.answer === 'changes' && note.length < CHANGES_NOTE_MIN) throw new Stop('Say what to change.', 400);
      const asked = rows(await db.from(ASK_TABLE).select(askColumns).eq('id', Number(body.ask_id)).maybeSingle());
      if (!asked) throw new Stop('That question is unavailable.', 404);
      const draft = await draftByOrder(db, Number(asked.order_id), floor);
      if (!OPEN_STATUSES.includes(draft.status)) throw new Stop('This invoice is already confirmed. The question is closed.', 409);
      if (revision !== Number(draft.revision)) throw new Stop('This draft changed. Look at it again before answering.', 409);
      const saved = rows(await db.from(ASK_TABLE).update({ answer: body.answer, answer_note: note || null,
        answered_revision: revision, answered_by: actor, answered_by_name: await nameOf(db, actor),
        answered_at: new Date().toISOString() })
        .eq('id', asked.id).is('answer', null).is('closed_at', null).select(askColumns));
      if (!Array.isArray(saved) || saved.length !== 1) throw new Stop('This question was already answered or closed.', 409);
      const alerted = await ring(db, [asked.asked_by].filter(id => id !== actor), answerAlert(draft, body.answer), answerPush(draft, body.answer), actor);
      return reply({ ok: true, ask: askView(saved[0], draft), alerted });
    }

    throw new Stop('Choose a valid action.', 400);
  } catch (error) { return failure(error); }
}
