// Ask Max server route on an in-memory database. No network, no live reads or writes, made-up data only.
const assert = require('node:assert/strict');
const Module = require('node:module');
require('sucrase/register');
const lib = '../src/lib/';
function fake(mod, exports) {
  const id = require.resolve(mod), stub = new Module(id);
  stub.loaded = true; stub.exports = exports; require.cache[id] = stub;
}

const US = require('../src/lib/business-of').US_WAVE_BUSINESS_ID;
const CUSTOMER = 'Example Buyer LLC', AMOUNT = '4321.55', QUESTION = 'Is 4321.55 right for Example Buyer LLC?';
const maker = 'maker-1', owner = 'owner-1', owner2 = 'owner-2', viewerOnly = 'viewer-1';
const tables = {};
let missing = false, nextId = 1;
function reset() {
  nextId = 1; missing = false;
  tables.preload_invoice_asks_1 = [];
  tables.preload_invoice_drafts_27 = [
    { order_id: 10, revision: 1, status: 'draft', invoice_number: 'AMERICA 1890', release_number: '1002-1111',
      warehouse_customer: CUSTOMER, header: { invoice_date: '2026-12-16', total: AMOUNT }, created_at: '2026-12-16T10:00:00Z', invoice_id: null },
    { order_id: 11, revision: 4, status: 'confirmed', invoice_number: 'AMERICA 1891', release_number: '1002-1112',
      warehouse_customer: CUSTOMER, header: { invoice_date: '2026-12-16' }, created_at: '2026-12-16T10:00:00Z',
      invoice_id: '11111111-1111-4111-8111-111111111111' }
  ];
  tables.accounting_invoices = [
    { id: '11111111-1111-4111-8111-111111111111', invoice_date: '2026-12-16', wave_business_id: US, currency: 'USD' },
    { id: '22222222-2222-4222-8222-222222222222', invoice_date: '2026-12-16', wave_business_id: US, currency: 'USD' },
    { id: '33333333-3333-4333-8333-333333333333', invoice_date: '2026-12-16', wave_business_id: 'other', currency: 'EGP' }
  ];
  tables.users = [
    { id: maker, name: 'Maker Person', role: 'team', active: true }, { id: owner, name: 'Owner Person', role: 'super_admin', active: true },
    { id: owner2, name: 'Owner Two', role: 'super_admin', active: true }, { id: 'gone', name: 'Old Owner', role: 'super_admin', active: false },
    { id: viewerOnly, name: 'Viewer', role: 'team', active: true }
  ];
  tables.notifications = [];
}
// A small stand-in for the query builder the route uses.
function from(name) {
  const filters = [];
  let op = 'select', payload = null, single = false, limit = null, order = null;
  const api = {
    select() { return api; },
    eq(col, value) { filters.push(row => String(row[col]) === String(value)); return api; },
    is(col, value) { filters.push(row => (row[col] === undefined ? null : row[col]) === value); return api; },
    in(col, list) { filters.push(row => list.map(String).includes(String(row[col]))); return api; },
    order(col, how) { order = [col, how && how.ascending === false]; return api; },
    limit(n) { limit = n; return api; },
    insert(value) { op = 'insert'; payload = value; return api; },
    update(value) { op = 'update'; payload = value; return api; },
    maybeSingle() { single = true; return api; },
    then(resolve, reject) {
      return Promise.resolve().then(run).catch(error => {
        if (error && error.unique) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        throw error;
      }).then(resolve, reject);
    }
  };
  function run() {
    if (name === 'preload_invoice_asks_1' && missing) {
      return { data: null, error: { code: 'PGRST205', message: 'Could not find the table public.preload_invoice_asks_1 in the schema cache' } };
    }
    const table = tables[name];
    assert.ok(table, 'unexpected table ' + name);
    let found;
    if (op === 'insert') {
      found = (Array.isArray(payload) ? payload : [payload]).map(value => {
        const row = { ...value };
        if (name === 'preload_invoice_asks_1') {
          if (table.some(old => old.order_id === row.order_id && old.answer == null && old.closed_at == null)) {
            throw Object.assign(new Error('duplicate'), { unique: true });
          }
          Object.assign(row, { id: nextId++, asked_at: '2026-12-19T15:00:00Z', answer: null, answer_note: null, answered_revision: null,
            answered_by: null, answered_by_name: null, answered_at: null, closed_at: null, closed_reason: null, ...value });
        }
        table.push(row);
        return row;
      });
    } else {
      found = table.filter(row => filters.every(test => test(row)));
      if (op === 'update') found.forEach(row => Object.assign(row, payload));
      if (order) found = [...found].sort((a, b) => (a[order[0]] > b[order[0]] ? 1 : -1) * (order[1] ? -1 : 1));
      if (limit != null) found = found.slice(0, limit);
    }
    if (single) return found.length > 1 ? { data: null, error: { code: 'PGRST116', message: 'multiple rows' } } : { data: found[0] || null, error: null };
    return { data: found, error: null };
  }
  return api;
}
const db = { from };

let actor = null, floor = null;
const people = {
  [maker]: { role: 'team', perms: ['invoices.view', 'invoices.create'] },
  [viewerOnly]: { role: 'team', perms: ['invoices.view'] },
  [owner]: { role: 'super_admin', isSuperAdmin: true, perms: [] },
  'no-view': { role: 'team', perms: ['invoices.create'] },
  'tax': { role: 'accountant', perms: ['invoices.view', 'invoices.create'] }
};
fake('@supabase/supabase-js', { createClient: () => db });
fake(lib + 'verified-caller', { verifiedCaller: async () => (actor ? { userId: actor } : { error: 'Sign in again.', status: 401 }) });
fake(lib + 'server-permissions', {
  loadUserPermissions: async (_, userId) => people[userId] || { role: null },
  userHasPermission: (ctx, key) => ctx.isSuperAdmin === true || (ctx.perms || []).includes(key)
});
fake(lib + 'visibility-window-server', { windowFloorFor: async () => ({ floor }) });
const { GET, POST } = require('../src/app/api/accounting/preload-invoices/ask/route');
const { closeAsksOnConfirm, askAlert, answerAlert } = require('../src/lib/preload-ask');

const get = async (query, code = 200) => {
  const response = await GET(new Request('https://example.test/api?' + query)), body = await response.json();
  assert.equal(response.status, code, query + ' ' + JSON.stringify(body));
  return body;
};
const post = async (body, code = 200) => {
  const response = await POST(new Request('https://example.test/api', { method: 'POST', body: JSON.stringify(body) })), data = await response.json();
  assert.equal(response.status, code, JSON.stringify(body) + ' ' + JSON.stringify(data));
  return data;
};
const quiet = text => {
  for (const secret of [CUSTOMER, AMOUNT, QUESTION, 'Example', '4321', 'cheaper']) assert.ok(!text.includes(secret), 'alert text leaked: ' + secret + ' in ' + text);
};

(async () => {
  reset();
  // Who gets in at all.
  actor = null; await get('order_id=10', 401);
  actor = 'no-view'; await get('order_id=10', 403);
  actor = 'tax'; await get('order_id=10', 403);
  actor = 'stranger'; await get('order_id=10', 503);

  // Reading: a viewer sees the box but can neither ask nor answer.
  actor = viewerOnly;
  let box = await get('order_id=10');
  assert.deepEqual([box.asks.length, box.revision, box.canAsk, box.canAnswer], [0, 1, false, false]);
  await get('order_id=10&invoice_id=11111111-1111-4111-8111-111111111111', 400);
  await get('order_id=abc', 400); await get('', 400); await get('order_id=999', 404);
  await post({ action: 'ask', order_id: 10, revision: 1 }, 403);
  assert.equal(tables.preload_invoice_asks_1.length, 0);

  // Asking: the maker, on the current revision of an open draft.
  actor = maker;
  box = await get('order_id=10');
  assert.deepEqual([box.canAsk, box.canAnswer], [true, false]);
  await post({ action: 'ask', order_id: 10, revision: 2 }, 409);
  await post({ action: 'ask', order_id: 11, revision: 4 }, 409);
  await post({ action: 'ask', order_id: 10, revision: 1, note: 'x'.repeat(501) }, 400);
  await post({ action: 'ask', order_id: 10, revision: 1, note: 7 }, 400);
  await post({ action: 'ask', order_id: '10', revision: 1 }, 400);
  await post({ action: 'ask', order_id: 10 }, 400);
  await post({ action: 'approve', order_id: 10, revision: 1 }, 400);
  assert.equal(tables.preload_invoice_asks_1.length, 0);
  let asked = await post({ action: 'ask', order_id: 10, revision: 1, note: QUESTION, asked_by: owner, actor: owner });
  assert.equal(asked.alerted, 2);
  assert.equal(asked.ask.state, 'waiting');
  const stored = tables.preload_invoice_asks_1[0];
  // The person is the verified sign-in, never an id in the request.
  assert.deepEqual([stored.asked_by, stored.asked_by_name, stored.revision, stored.note], [maker, 'Maker Person', 1, QUESTION]);
  // The bell: every active owner sign-in, nobody else; no customer, no amount, not the typed question.
  assert.deepEqual(tables.notifications.map(n => n.user_id).sort(), [owner, owner2]);
  tables.notifications.forEach(n => { quiet(n.title + ' ' + n.body); assert.ok(n.body.includes('AMERICA 1890') && n.body.includes('1002-1111')); });
  assert.ok(/optional/i.test(tables.notifications[0].title) && /without your answer/.test(tables.notifications[0].body));

  // Pressing again on the same revision: still one question, no second alert.
  asked = await post({ action: 'ask', order_id: 10, revision: 1, note: 'again' });
  assert.deepEqual([asked.alerted, tables.preload_invoice_asks_1.length, tables.notifications.length], [0, 1, 2]);

  // Answering: only the owner's own sign-in.
  await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'looks_good' }, 403);
  actor = viewerOnly; await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'looks_good' }, 403);
  actor = owner;
  box = await get('order_id=10');
  assert.deepEqual([box.canAsk, box.canAnswer, box.asks[0].state, box.asks[0].note], [true, true, 'waiting', QUESTION]);
  let open = await get('open=1');
  assert.deepEqual(open.asks.map(a => [a.order_id, a.invoice_number, a.release_number, a.asked_by_name]), [[10, 'AMERICA 1890', '1002-1111', 'Maker Person']]);
  await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'approved' }, 400);
  await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'changes' }, 400);
  await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'changes', note: ' a ' }, 400);
  await post({ action: 'answer', ask_id: '1', revision: 2, answer: 'looks_good' }, 409);
  await post({ action: 'answer', ask_id: '99', revision: 1, answer: 'looks_good' }, 404);
  await post({ action: 'answer', ask_id: 'x', revision: 1, answer: 'looks_good' }, 400);
  assert.equal(stored.answer, null);
  const before = tables.notifications.length;
  let answered = await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'changes', note: 'Make it cheaper', answered_by: maker });
  assert.deepEqual([answered.ask.state, answered.ask.stale, answered.alerted], ['changes', false, 1]);
  assert.deepEqual([stored.answer, stored.answered_by, stored.answered_by_name, stored.answered_revision, stored.answer_note],
    ['changes', owner, 'Owner Person', 1, 'Make it cheaper']);
  // The maker hears about it on the bell, again without customer, amount or the comment itself.
  const told = tables.notifications.slice(before);
  assert.deepEqual(told.map(n => n.user_id), [maker]);
  quiet(told[0].title + ' ' + told[0].body);
  // Answered once.
  await post({ action: 'answer', ask_id: '1', revision: 1, answer: 'looks_good' }, 409);
  assert.equal(stored.answer, 'changes');
  assert.deepEqual((await get('open=1')).asks, []);
  // The answer never touched the draft: it is advice, nothing was posted.
  assert.deepEqual([tables.preload_invoice_drafts_27[0].status, tables.preload_invoice_drafts_27[0].invoice_id], ['draft', null]);

  // After an edit the answer is out of date; the maker may ask about the new revision.
  tables.preload_invoice_drafts_27[0].revision = 2;
  actor = maker;
  box = await get('order_id=10');
  assert.deepEqual([box.revision, box.asks[0].state, box.asks[0].stale, box.asks[0].answered_revision], [2, 'changes', true, 1]);
  asked = await post({ action: 'ask', order_id: 10, revision: 2 });
  assert.equal(asked.alerted, 2);
  // A later edit and a new question replace the open one: one open question per draft.
  tables.preload_invoice_drafts_27[0].revision = 3;
  await post({ action: 'ask', order_id: 10, revision: 3 });
  assert.deepEqual(tables.preload_invoice_asks_1.map(a => [a.revision, a.answer, a.closed_reason]),
    [[1, 'changes', null], [2, null, 'superseded'], [3, null, null]]);
  box = await get('order_id=10');
  assert.deepEqual(box.asks.map(a => a.state), ['waiting', 'superseded', 'changes']);
  // Only the owner's list shows waiting questions; staff get an empty list.
  assert.deepEqual((await get('open=1')).asks, []);
  actor = owner;
  open = await get('open=1');
  assert.deepEqual(open.asks.map(a => [a.id, a.revision, a.draft_revision]), [['3', 3, 3]]);

  // The owner answers "looks good": advice only.
  answered = await post({ action: 'answer', ask_id: '3', revision: 3, answer: 'looks_good' });
  assert.deepEqual([answered.ask.state, answered.ask.answered_revision], ['looks_good', 3]);
  assert.equal(tables.preload_invoice_drafts_27[0].status, 'draft');

  // The visibility window applies to the draft's questions too.
  actor = maker; floor = '2026-12-17';
  await get('order_id=10', 404); await post({ action: 'ask', order_id: 10, revision: 3 }, 404);
  floor = null;

  // Posting closes every question on the draft, and the box on the invoice is read-only.
  tables.preload_invoice_drafts_27[0].revision = 4;
  await post({ action: 'ask', order_id: 10, revision: 4 });
  Object.assign(tables.preload_invoice_drafts_27[0], { status: 'confirmed', revision: 5, invoice_id: '22222222-2222-4222-8222-222222222222' });
  // Three were still open on file (the replaced one was closed when it was replaced).
  assert.equal(await closeAsksOnConfirm(db, 10), 3);
  assert.ok(tables.preload_invoice_asks_1.every(a => a.closed_at && (a.closed_reason === 'confirmed' || a.closed_reason === 'superseded')));
  box = await get('invoice_id=22222222-2222-4222-8222-222222222222');
  assert.deepEqual([box.canAsk, box.canAnswer], [false, false]);
  assert.deepEqual(box.asks.map(a => [a.state, a.stale]), [['closed', false], ['looks_good', false], ['superseded', false], ['changes', false]]);
  await post({ action: 'ask', order_id: 10, revision: 5 }, 409);
  actor = owner;
  await post({ action: 'answer', ask_id: '4', revision: 5, answer: 'looks_good' }, 409);
  assert.deepEqual((await get('open=1')).asks, []);
  // An invoice that never was a Preload draft has no box; another business is not found.
  box = await get('invoice_id=44444444-4444-4444-8444-444444444444', 404);
  await get('invoice_id=33333333-3333-4333-8333-333333333333', 404);
  tables.accounting_invoices.push({ id: '55555555-5555-4555-8555-555555555555', invoice_date: '2026-12-16', wave_business_id: US, currency: 'USD' });
  box = await get('invoice_id=55555555-5555-4555-8555-555555555555');
  assert.deepEqual([box.asks.length, box.canAsk], [0, false]);

  // Two people asking at the same moment: the first question stands.
  reset();
  actor = maker;
  const realFrom = db.from;
  let raced = false;
  db.from = name => {
    const builder = realFrom(name);
    if (name === 'preload_invoice_asks_1' && !raced) {
      const insert = builder.insert;
      builder.insert = value => {
        raced = true;
        tables.preload_invoice_asks_1.push({ id: nextId++, order_id: 10, revision: 1, asked_by: 'someone', asked_by_name: 'Other', asked_at: 'now',
          note: null, answer: null, closed_at: null, closed_reason: null });
        return insert(value);
      };
    }
    return builder;
  };
  asked = await post({ action: 'ask', order_id: 10, revision: 1 });
  db.from = realFrom;
  assert.deepEqual([tables.preload_invoice_asks_1.length, asked.ask.asked_by_name, asked.alerted], [1, 'Other', 0]);

  // v55.83-AJA: how far the phone alert about the current question got. The same doors as the questions, asked again every time.
  reset(); actor = maker;
  await post({ action: 'ask', order_id: 10, revision: 1 });
  const askedAt = Date.parse(tables.preload_invoice_asks_1[0].asked_at), at = sec => new Date(askedAt + sec * 1000).toISOString();
  const rang = (id, by, person, sec) => ({ id, subject: 'ASK:10', kind: 'rang', actor_id: by, person_id: person, at: at(sec), data: { ring: id + '-a', started: askedAt + sec * 1000, devices: 0 } });
  tables.hub_loop_events = [rang(1, maker, owner, -600), rang(2, maker, owner, 1)];
  let ticks = await get('ticks=1&order_id=10');
  assert.deepEqual([ticks.ticks['ASK:10'].length, ticks.ticks['ASK:10'][0].name, ticks.ticks['ASK:10'][0].t.rang_at], [1, 'Owner Person', at(1)]);
  actor = viewerOnly; assert.deepEqual((await get('ticks=1&order_id=10')).ticks, {}); // did not ask
  actor = owner; assert.deepEqual((await get('ticks=1&order_id=10')).ticks, {}); // nothing answered yet
  actor = null; await get('ticks=1&order_id=10', 401);
  actor = 'no-view'; await get('ticks=1&order_id=10', 403);
  actor = 'tax'; await get('ticks=1&order_id=10', 403);
  actor = maker;
  await get('ticks=1', 400); await get('ticks=1&order_id=abc', 400); await get('ticks=1&order_id=999', 404);
  const had = people[maker].perms; people[maker].perms = ['invoices.create']; // invoice access taken away after asking
  await get('ticks=1&order_id=10', 403); people[maker].perms = had;
  floor = '2026-12-17'; await get('ticks=1&order_id=10', 404); floor = null; // the draft is outside this person's history window
  // Somebody else asks about a newer revision: from then on the first asker has no line, whatever is opened later.
  people['maker-2'] = { role: 'team', perms: ['invoices.view', 'invoices.create'] };
  tables.preload_invoice_drafts_27[0].revision = 2; actor = 'maker-2';
  await post({ action: 'ask', order_id: 10, revision: 2 });
  tables.preload_invoice_asks_1[1].asked_at = at(60);
  tables.hub_loop_events.push(rang(3, 'maker-2', owner, 61), { id: 4, subject: 'ASK:10', kind: 'opened', actor_id: owner, person_id: owner, at: at(90), data: {} });
  assert.equal((await get('ticks=1&order_id=10')).ticks['ASK:10'][0].t.state, 'opened');
  actor = maker; assert.deepEqual((await get('ticks=1&order_id=10')).ticks, {});
  tables.hub_loop_events = undefined; // the history cannot be read: said so, never shown as "nobody was alerted"
  actor = 'maker-2'; await get('ticks=1&order_id=10', 503);
  delete people['maker-2']; actor = maker;

  // Before the database part is installed: the box reports "not switched on", and Confirm is unaffected.
  reset(); missing = true;
  box = await get('order_id=10', 503);
  assert.equal(box.setup, false);
  assert.equal((await post({ action: 'ask', order_id: 10, revision: 1 }, 503)).setup, false);
  actor = owner; assert.equal((await get('open=1', 503)).setup, false);
  assert.equal(await closeAsksOnConfirm(db, 10), 0);
  assert.equal(await closeAsksOnConfirm({ from() { throw new Error('down'); } }, 10), 0);

  // The alert wording itself.
  const draft = { invoice_number: 'AMERICA 1890', release_number: '1002-1111', warehouse_customer: CUSTOMER };
  for (const alert of [askAlert(draft, 'Maker Person'), answerAlert(draft, 'looks_good'), answerAlert(draft, 'changes')]) {
    quiet(alert.title + ' ' + alert.body);
    assert.equal(alert.type, 'invoice');
  }
  assert.ok(/advice/.test(answerAlert(draft, 'looks_good').title) && /Only Confirm invoice posts it/.test(answerAlert(draft, 'looks_good').body));

  console.log('PASS Ask Max route: access, asking, one open question, owner-only answers, stale and closed states, quiet alerts, not-installed fallback.');
})().catch(error => { console.error(error); process.exit(1); });
