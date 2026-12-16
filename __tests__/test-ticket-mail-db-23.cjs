// Local only. NODE_PATH may point at ../grade-21-qa/node_modules.
// Uses an in-memory PostgreSQL instance and invented users with .test addresses.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const db = new PGlite();
const migration = fs.readFileSync(path.join(__dirname, '../supabase/ticket-reassignment-notifications-23.sql'), 'utf8');
const mail = 'ticket_reassignment_mail_23';
const users = ['a', 'b', 'c', 'd'].map(ch => ch.repeat(8) + '-0000-4000-8000-000000000000');
const [a, b, c, actor] = users;
const rows = async (sql, ...args) => (await db.query(sql, args)).rows;
const scalar = async (sql, ...args) => Object.values((await rows(sql, ...args))[0])[0];
const count = (table, where = 'true') => scalar('select count(*)::int from ' + table + ' where ' + where);
const assign = (id, number = 'T-1') => rows('update tickets set assigned_to=$1 where ticket_number=$2', id, number);
const expire = () => db.exec("update " + mail + " set next_try=now()-interval '1 second'");
async function under(role, work) {
  await db.exec('set role ' + role);
  try { return await work(); } finally { await db.exec('reset role'); }
}
const claim = () => under('service_role', () => scalar('select claim_ticket_mail_23()'));
const finish = (job, outcome, provider = null, error = null) => under('service_role', () =>
  scalar('select finish_ticket_mail_23($1,$2,$3,$4,$5)', job.id, job.token, outcome, provider, error));
async function reset() {
  await db.exec('truncate tickets, notifications, notification_log, notification_prefs, notification_settings, ' + mail);
  await rows("update users set active=true,email=left(id::text,1)||'@hub.test'");
  await rows("insert into tickets (ticket_number,title,assigned_to,updated_by) select 'T-'||i,'Title '||i,$1,$2 from generate_series(1,5) i", a, actor);
}
let passed = 0;
async function test(name, run) {
  await reset();
  await run();
  console.log('PASS', name);
  passed++;
}
async function run() {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table users (id uuid primary key, name text, email text, active boolean);
    create table tickets (id uuid primary key default gen_random_uuid(), ticket_number text unique, title text, status text default 'New',
      assigned_to uuid references users, updated_by uuid references users, private_to uuid, is_private boolean, is_confidential boolean);
    create table notifications (user_id uuid references users, type text, title text, body text, read boolean);
    create table notification_prefs (user_id uuid references users, notif_type text, enabled boolean, unique(user_id,notif_type));
    create table notification_settings (notification_type text, enabled boolean default true, email_enabled boolean default true);
    create table notification_log (user_id uuid references users, notif_type text, subject text, sent boolean, triggered_by uuid references users);
    grant select,update on tickets to authenticated;
  `);
  for (const id of users) await rows("insert into users values($1,'Test',null,true)", id);
  await db.exec(migration);

  await test('Only service role can claim or finish. Staff changes can trigger an owner notice.', async () => {
    for (const role of ['anon','authenticated']) {
      await under(role, async () => {
        for (const sql of ['select * from ' + mail, 'update ' + mail + " set state='sent'",
          'select claim_ticket_mail_23()', "select finish_ticket_mail_23(null,null,'sent',null,null)"]) {
          await assert.rejects(rows(sql), { code: '42501' });
        }
      });
    }
    await under('authenticated', () => assign(b));
    await under('service_role', async () => {
      assert.equal(await count(mail), 1);
      await assert.rejects(rows('delete from ' + mail), { code: '42501' });
    });
    const job = await claim();
    assert.equal(job.email, 'b@hub.test');
    assert.equal(await finish(job, 'sent', 'receipt-1'), true);
  });

  await test('Inserts, no-op owner saves, unrelated edits and rolled back changes are silent', async () => {
    await assign(a);
    await db.exec("update tickets set status='In Progress'; begin; update tickets set assigned_to=null; rollback");
    await db.exec('begin');
    await assign(b);
    assert.equal(await count(mail), 1);
    await db.exec('rollback');
    assert.equal(await count(mail), 0);
    assert.equal(await count('notifications'), 0);
  });

  await test('Bulk changes notify each new primary owner once per ticket', async () => {
    await rows('update tickets set assigned_to=$1', b);
    await rows('update tickets set assigned_to=$1', b);
    assert.equal(await count(mail), 5);
    assert.equal(await scalar('select count(distinct ticket_ids[1])::int from ' + mail + ' where recipient=$1 and actor=$2', b, actor), 5);
    assert.equal(await count('notifications'), 5);
    assert.equal(await scalar("select count(*)::int from notifications where user_id=$1 and type='ticket_reassigned' and not read", b), 5);
  });

  await test('Unassign cancels pending mail, a former owner can be assigned again', async () => {
    await assign(b);
    await assign(null);
    assert.equal(await claim(), null);
    await assign(c);
    await assign(b);
    assert.equal(await count(mail, "state='superseded'"), 2);
    assert.equal(await count(mail, "state='pending'"), 1);
    assert.equal(await count('notifications'), 3);
    assert.equal((await claim()).email, 'b@hub.test');
    assert.equal(await claim(), null);
  });

  await test('Private tickets require visibility. Restricted tickets do not expose identifiers or titles.', async () => {
    await rows("update tickets set is_private=true,private_to=$1 where ticket_number='T-1'", c);
    await rows("update tickets set is_private=true where ticket_number='T-2'");
    await rows("update tickets set is_private=true,private_to=$1 where ticket_number='T-3'", b);
    await rows("update tickets set is_confidential=true where ticket_number='T-4'");
    await rows("update tickets set private_to=$1 where ticket_number='T-5'", c);
    await rows('update tickets set assigned_to=$1', b);
    assert.equal(await count(mail), 2);
    assert.equal(await count('notifications'), 2);
    assert.doesNotMatch(JSON.stringify(await rows('select title,body from notifications')), /Title \d|T-\d/);
    for (let i = 0; i < 2; i++) assert.deepEqual((await claim()).items, [{restricted:true}]);
  });

  await test('Inactive users, global disable, individual opt out and email-only disable', async () => {
    await rows('update users set active=false where id=$1', b);
    await assign(b);
    await rows("insert into notification_prefs values($1,'ticket_reassigned',false)", c);
    await assign(c);
    await rows("insert into notification_settings values('ticket_reassigned',false,true)");
    await assign(a);
    assert.equal(await count('notifications'), 0);
    await rows('update notification_settings set enabled=true,email_enabled=false');
    await assign(actor);
    assert.equal(await count('notifications'), 1);
    assert.equal(await count(mail), 0);
  });

  for (const [reason,sql] of [
    ['disabled',"insert into notification_prefs values($1,'ticket_reassigned',false)"],
    ['shared_mailbox',"update users set email=' B@hub.test ' where id<>$1"],
    ['no_active_mailbox','update users set active=false where id=$1'],
    ['ownership_or_access_changed','update tickets set is_private=true where assigned_to=$1'],
  ]) {
    await test('Recheck before claim — ' + reason, async () => {
      await assign(b);
      await rows(sql,b);
      assert.equal(await claim(), null);
      assert.equal(await scalar("select last_error from " + mail + " where state='skipped'"), reason);
    });
  }

  await test('Lease fencing, retry delay, identical retry payload, exactly one terminal log', async () => {
    await assign(b);
    const first = await claim();
    assert.deepEqual(first.items, [{number:'T-1', title:'Title 1', restricted:false, status:'New'}]);
    assert.equal(await claim(), null);
    await expire();
    const second = await claim();
    assert.notEqual(second.token, first.token);
    assert.deepEqual(second, {...first, token:second.token});
    assert.equal(await finish(first, 'sent', 'stale'), false);
    assert.equal(await finish(second, 'retry', null, 'provider_timeout'), true);
    assert.equal(await count('notification_log'), 0);
    assert.equal(await claim(), null);
    await expire();
    const third = await claim();
    assert.deepEqual(third, {...first, token:third.token});
    assert.equal(await finish(third, 'sent', 'receipt-3'), true);
    assert.equal(await finish(third, 'sent', 'receipt-3'), false);
    assert.equal(await count(mail, "state='sent' and attempts=3 and provider_id='receipt-3' and snapshot is null and lease_token is null"), 1);
    assert.deepEqual(await rows('select user_id,triggered_by,sent,notif_type from notification_log'),
      [{user_id:b,triggered_by:actor,sent:true,notif_type:'ticket_reassigned'}]);
  });

  await test('Retries end in a single failure log on the eighth attempt', async () => {
    await assign(b);
    for (let i = 0; i < 8; i++) {
      await expire();
      assert.equal(await finish(await claim(), 'retry', null, 'provider_busy'), true);
    }
    await expire();
    assert.equal(await claim(), null);
    assert.equal(await count(mail, "state='failed' and attempts=8 and snapshot is null"), 1);
    assert.equal(await count('notification_log', 'not sent'), 1);
  });

  await test('Retry refuses a changed address or a newly restricted ticket', async () => {
    for (const change of ["update users set email='moved@hub.test' where email='b@hub.test'", 'update tickets set is_confidential=true']) {
      await reset();
      await assign(b);
      await finish(await claim(), 'retry');
      await db.exec(change);
      await expire();
      assert.equal(await claim(), null);
      assert.equal(await count(mail, "state='skipped' and snapshot is null"), 1);
    }
  });

  // Simulate a one-off backfill by an operator. A service worker cannot insert directly.
  const seed = () => rows(`
    insert into ticket_reassignment_mail_23 (recipient,actor,ticket_ids,batch,summaries)
    select assigned_to,$1,array_agg(id),'backfill-'||assigned_to,
      jsonb_object_agg(ticket_number,'Summary '||ticket_number)
    from tickets group by assigned_to
    on conflict (batch) do nothing returning id
  `, actor);

  await test('Five historical assignments grouped once per owner and safe to replay', async () => {
    await db.exec('truncate tickets');
    await rows("insert into tickets (ticket_number,title,assigned_to) select 'T-'||i,'Title '||i,case when i<3 then $1::uuid else $2::uuid end from generate_series(1,5) i", a,b);
    assert.equal((await seed()).length, 2);
    assert.equal((await seed()).length, 0);
    assert.equal(await count('notifications'), 0);
    const groups = {};
    for (let i = 0; i < 2; i++) {
      const job = await claim();
      groups[job.email] = job.items.map(item => item.title);
      assert.equal(await finish(job, 'sent', 'backfill-' + i), true);
    }
    assert.deepEqual(groups, {
      'a@hub.test':['Summary T-1','Summary T-2'],
      'b@hub.test':['Summary T-3','Summary T-4','Summary T-5'],
    });
    assert.equal((await seed()).length, 0);
    assert.equal(await claim(), null);
    assert.equal(await count('notification_log', 'sent'), 2);
    assert.equal(await count(mail, "state='sent' and summaries is null and snapshot is null"), 2);
  });

  await test('A grouped retry cannot reuse visible text when two tickets swap privacy', async () => {
    await db.exec("update tickets set is_confidential=(ticket_number='T-1')");
    await seed();
    const job = await claim();
    assert.deepEqual(job.items[0], {restricted:true});
    assert.equal(job.items[1].title, 'Summary T-2');
    await finish(job, 'retry');
    await db.exec("update tickets set is_confidential=(ticket_number='T-2')");
    await expire();
    assert.equal(await claim(), null);
    assert.equal(await count(mail, "state='skipped' and last_error='recipient_or_access_changed' and snapshot is null"), 1);
  });
  console.log(passed + ' ticket mail database checks passed');
}

run().catch(error => {
  console.error(error.message, error.detail || '', error.where || '', error.stack);
  process.exitCode = 1;
}).finally(() => db.close());
