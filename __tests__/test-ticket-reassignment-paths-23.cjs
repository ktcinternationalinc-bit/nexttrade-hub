// Offline regression test. No database, web service, or email credentials needed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transform } = require('sucrase');
const { FakeDb } = require('./fake-supabase.js');
const src = file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');

const tab = src('components/TicketsTab.jsx');
const board = src('components/PriorityBoard.jsx');
const ask = src('app/api/ask/route.js');
assert.doesNotMatch(tab + board + ask, /notifyTicketReassigned|['"]ticket_reassigned['"]/);
assert.match(tab, /notifyTicketAssigned\(allToNotify, ticketNum/);
assert.match(ask, /notifyTicketAssignedServer\(\[a\.assigned_to\], tn/);
assert.ok(ask.includes('if (up.assigned_to) up.updated_by = userId;'));
assert.equal((tab.match(/notifyTicketAssigned\(/g) || []).length, 2);
assert.equal((ask.match(/notifyTicketAssignedServer\(/g) || []).length, 1);
assert.match(tab, /const primary = sel\.assigned_to \|\| newId;/);
assert.match(tab, /if \(newId !== primary\) notifyTicketAssigned\(\[newId\], sel\.title, myId\);/);

const db = new FakeDb({});
const ids = ['owner', 'former', 'creator'];
db.t.users = ids.map(id => ({ id, email: id + '@hub.test', active: true }));
db.t.notifications = [];
db.t.notification_log = [];
db.t.notification_settings = [];
const mail = [];
const route = {};
const stubs = {
  '@supabase/supabase-js': { createClient: () => db },
  '../../../lib/notify-auth': {
    notifySender: async req => req.authorized ? { userId: 'creator' } : { status: 401, error: 'Sign in' },
    recipientProblem: () => null,
  },
};
vm.runInNewContext(transform(src('app/api/notify/route.js'), { transforms: ['imports'] }).code, {
  exports: route, require: name => stubs[name], Response, process: { env: { RESEND_API_KEY: 'fake' } },
  fetch: async (_url, options) => {
    mail.push(JSON.parse(options.body).to);
    return Response.json({ id: 'fake' });
  },
});
function post(type, id, title, authorized = true) {
  return route.POST({ authorized, json: async () => ({
    type, recipientIds: [id], subject: 'Ticket Assigned: ' + title,
    body: '<p>You have been assigned to ticket: <strong>' + title + '</strong></p>',
  }) });
}

(async () => {
  assert.equal((await post('ticket_reassigned', 'owner', 'Ship', false)).status, 401);
  for (const recipient of ids) {
    const r = await post('ticket_reassigned', recipient, 'Ship');
    assert.equal(r.status, 200);
    assert.equal((await r.json()).sent, 0);
  }
  assert.deepEqual(mail, []);
  assert.equal(db.t.notifications.length, 0);
  assert.equal(db.t.notification_log.length, 0);
  // New ticket followed by an additional helper. Both use ticket_assigned.
  for (const [recipient, title] of [['owner', 'T-123 Ship'], ['former', 'Ship']]) {
    const r = await post('ticket_assigned', recipient, title);
    assert.equal((await r.json()).sent, 1);
  }
  assert.deepEqual(mail, ['owner@hub.test', 'former@hub.test']);
  assert.deepEqual(Array.from(db.t.notifications, n => n.user_id), ['owner', 'former']);
  assert.equal(db.t.notification_log.length, 2);
  console.log('PASS — authenticated legacy suppression, owner changes, creation and helper notices');
})().catch(error => { console.error(error); process.exitCode = 1; });
