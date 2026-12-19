// Ask Max database part, run in a local isolated PostgreSQL (PGlite). No network, no business data.
// Run with NODE_PATH pointing at a folder that holds @electric-sql/pglite.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const sql = fs.readFileSync(path.join(__dirname, '../sql/preload-ask-max.sql'), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

(async () => {
  const db = new PGlite();
  const rows = async (text, args = []) => (await db.query(text, args)).rows;
  const refused = async (text, pattern, args = []) => {
    await assert.rejects(db.query(text, args), pattern, text);
  };
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    // The file is add-only and safe to run again.
    await db.exec(sql);
    await db.exec(sql);

    const ask = async (order, revision, by = 1, note = null) => (await rows(
      'insert into public.preload_invoice_asks_1(order_id,revision,asked_by,asked_by_name,note) values($1,$2,$3,$4,$5) returning *',
      [order, revision, id(by), 'Maker', note]))[0];
    const first = await ask(10, 1, 1, 'Is the price right?');
    assert.equal(first.answer, null);
    assert.equal(first.closed_at, null);

    // One open question per draft; another draft is separate.
    await refused('insert into public.preload_invoice_asks_1(order_id,revision,asked_by) values(10,2,$1)', /one_open|duplicate/i, [id(1)]);
    await ask(11, 1);

    // Checks on what can be stored.
    await refused('insert into public.preload_invoice_asks_1(order_id,revision,asked_by) values(12,0,$1)', /check/i, [id(1)]);
    await refused('insert into public.preload_invoice_asks_1(order_id,revision,asked_by,note) values(12,1,$1,$2)', /check/i, [id(1), 'x'.repeat(501)]);
    await refused("insert into public.preload_invoice_asks_1(order_id,revision,asked_by,answer) values(12,1,$1,'looks_good')", /answer_whole/i, [id(1)]);

    // The question itself never changes, and nothing is deleted.
    await refused("update public.preload_invoice_asks_1 set note='other' where id=$1", /cannot be changed/, [first.id]);
    await refused('update public.preload_invoice_asks_1 set revision=5 where id=$1', /cannot be changed/, [first.id]);
    await refused('update public.preload_invoice_asks_1 set asked_by=$2 where id=$1', /cannot be changed/, [first.id, id(9)]);
    await refused('delete from public.preload_invoice_asks_1 where id=$1', /Nothing is deleted/, [first.id]);

    // "Request changes" has to say what; an unknown answer is refused.
    await refused(`update public.preload_invoice_asks_1 set answer='changes',answered_revision=1,answered_by=$2,answered_at=now()
      where id=$1`, /changes_say_what/i, [first.id, id(2)]);
    await refused(`update public.preload_invoice_asks_1 set answer='approved',answered_revision=1,answered_by=$2,answered_at=now()
      where id=$1`, /check/i, [first.id, id(2)]);

    // Answered once, then fixed.
    await rows(`update public.preload_invoice_asks_1 set answer='looks_good',answer_note='Fine',answered_revision=1,
      answered_by=$2,answered_by_name='Owner',answered_at=now() where id=$1`, [first.id, id(2)]);
    await refused("update public.preload_invoice_asks_1 set answer='changes',answer_note='No, change it' where id=$1",
      /already answered/, [first.id]);
    await refused("update public.preload_invoice_asks_1 set answer_note='Edited' where id=$1", /already answered/, [first.id]);

    // After an answer the maker may ask again; posting closes every question, answered or not.
    const second = await ask(10, 2);
    await rows("update public.preload_invoice_asks_1 set closed_at=now(),closed_reason='confirmed' where order_id=10 and closed_at is null");
    const closed = await rows('select answer,closed_reason from public.preload_invoice_asks_1 where order_id=10 order by id');
    assert.deepEqual(closed, [{ answer: 'looks_good', closed_reason: 'confirmed' }, { answer: null, closed_reason: 'confirmed' }]);
    await refused("update public.preload_invoice_asks_1 set closed_reason='superseded' where id=$1", /already closed/, [second.id]);
    await refused(`update public.preload_invoice_asks_1 set answer='looks_good',answered_revision=2,answered_by=$2,answered_at=now()
      where id=$1`, /is closed/, [second.id, id(2)]);
    await refused("update public.preload_invoice_asks_1 set closed_at=now() where order_id=11", /close_whole/i);

    // Only the Hub server reads or writes. Browsers (anon, signed-in) get nothing, and nobody may delete.
    const may = async (role, privilege) => (await rows(
      "select has_table_privilege($1,'public.preload_invoice_asks_1',$2) as ok", [role, privilege]))[0].ok;
    for (const role of ['anon', 'authenticated']) {
      for (const privilege of ['select', 'insert', 'update', 'delete']) assert.equal(await may(role, privilege), false, role + ' ' + privilege);
    }
    for (const privilege of ['select', 'insert', 'update']) assert.equal(await may('service_role', privilege), true, privilege);
    assert.equal(await may('service_role', 'delete'), false);
    assert.equal(await may('service_role', 'truncate'), false);
    const secured = (await rows("select relrowsecurity from pg_class where oid='public.preload_invoice_asks_1'::regclass"))[0];
    assert.equal(secured.relrowsecurity, true);
    assert.equal((await rows("select count(*)::int as n from pg_policies where tablename='preload_invoice_asks_1'"))[0].n, 0);
    await db.exec('set role authenticated');
    await refused('select * from public.preload_invoice_asks_1', /permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal((await rows('select count(*)::int as n from public.preload_invoice_asks_1'))[0].n, 3);
    await refused('delete from public.preload_invoice_asks_1', /permission denied/);
    await db.exec('reset role');

    console.log('PASS Ask Max database: one open question per draft, fixed question, single answer, closing, no deletes, server-only access, safe to re-run.');
  } finally {
    await db.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
