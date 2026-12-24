// Offline rendering of the Ask Max box and the owner's waiting list. No network, made-up data only.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const { transform } = require('sucrase');
const React = require('react');

const file = require.resolve('../src/components/PreloadAskBox.jsx');
const source = fs.readFileSync(file, 'utf8');
const code = transform(source, { transforms: ['imports', 'jsx'] }).code;
const settle = () => new Promise(resolve => setImmediate(resolve));

function tree(root) {
  function nodes(n) { return Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children), ...nodes(n.props.answering)] : []; }
  function text(n) {
    return Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) + text(n.props.answering)
      : typeof n === 'string' || typeof n === 'number' ? String(n) : '';
  }
  const list = nodes(root);
  return { content: text(root), list, button: label => list.find(n => n.type === 'button' && text(n) === label)?.props,
    areas: list.filter(n => n.type === 'textarea').map(n => n.props) };
}

// states: data, error, reload, comment, sending (the order the box declares them).
function mount(states = []) {
  const calls = [];
  let pos = 0, answer = () => Response.json({ ok: true, ask: {}, alerted: 1 });
  const hooks = { ...React,
    useState(initial) {
      const id = pos++;
      if (!(id in states)) states[id] = initial;
      return [states[id], value => { states[id] = typeof value === 'function' ? value(states[id]) : value; }];
    },
    useEffect() {}
  };
  const hubFetch = async (url, init) => { calls.push([url, init.body ? JSON.parse(init.body) : null]); return answer(); };
  const exports = {};
  vm.runInNewContext(code, { React, exports, AbortController, Intl, Date, Number, JSON, encodeURIComponent,
    require: dep => dep === 'react' ? hooks : dep === '../lib/hub-fetch' ? { hubFetch }
      : dep === './AlertTicks' ? { default: ({ about }) => 'phone ticks for ' + about } : assert.fail('unexpected import ' + dep) });
  // Expand the box and each question line into plain elements.
  function expand(node) {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    if (typeof node.type === 'function') return expand(node.type(node.props));
    const props = { ...node.props, children: expand(node.props.children) };
    return { ...node, props };
  }
  return { calls, exports, states,
    box(props) { pos = 0; const out = exports.default(props); return out ? tree(expand(out)) : null; },
    strip(props) { pos = 0; const out = exports.PreloadAsksStrip(props); return out ? tree(expand(out)) : null; },
    respond(fn) { answer = fn; } };
}

const waiting = { id: '7', revision: 3, asked_by_name: 'Maker', asked_at: '2026-12-19T15:00:00Z', note: 'Is the price right?',
  state: 'waiting', stale: false, posted: false, answer_note: '', answered_by_name: '', answered_at: null, answered_revision: null };
const good = { ...waiting, id: '6', revision: 2, state: 'looks_good', answer_note: 'Fine by me', answered_by_name: 'Owner',
  answered_at: '2026-12-19T16:00:00Z', answered_revision: 2 };

test('before the database part is installed, and when there is nothing to read, the box shows nothing', () => {
  assert.equal(mount([false]).box({ orderId: 10 }), null);
  assert.equal(mount([{ asks: [], revision: 3, canAsk: false, canAnswer: false }]).box({ orderId: 10 }), null);
  assert.equal(mount([{ asks: [], revision: 3, canAsk: true, canAnswer: false }]).box({ orderId: 10 }), null, 'no way to type: read-only');
  assert.equal(mount([{ asks: [waiting] }]).box({}), null);
});

test('the maker sees an optional question field, and a note that Confirm does not wait', () => {
  const h = mount([{ asks: [], revision: 3, canAsk: true, canAnswer: false }]);
  let typed = null;
  const view = h.box({ orderId: 10, revision: 3, note: 'draft text', onNote: value => { typed = value; } });
  assert.match(view.content, /Ask Max \(optional\)/);
  assert.match(view.content, /Not required\. The invoice can be confirmed with or without an answer, and an answer is advice only\./);
  assert.equal(view.areas.length, 1);
  assert.equal(view.areas[0].value, 'draft text');
  view.areas[0].onChange({ target: { value: 'new text' } });
  assert.equal(typed, 'new text');
  assert.ok(!view.button('Looks good') && !view.button('Request changes'), 'the maker cannot answer');
  // Once asked about this revision, a plain status says so. The field stays: after a change to the draft the
  // maker can type a new question (QA 19 Dec: it used to disappear, so a second question went out empty).
  const asked = mount([{ asks: [waiting], revision: 3, canAsk: true, canAnswer: false }]).box({ orderId: 10, revision: 3, onNote() {} });
  assert.match(asked.content, /Waiting for Max\. Not required: the invoice can be confirmed now\./);
  assert.match(asked.content, /Max has been asked about this revision/);
  assert.equal(asked.areas.length, 1);
  assert.match(asked.content, /Question for Max about the changed draft \(optional\)\./);
  // After an edit the maker may ask about the new revision.
  const edited = mount([{ asks: [waiting], revision: 4, canAsk: true, canAnswer: false }]).box({ orderId: 10, revision: 4, onNote() {} });
  assert.equal(edited.areas.length, 1);
});

test('an answer reads as advice in an outlined note, and is marked out of date after an edit', () => {
  const current = mount([{ asks: [good], revision: 2, canAsk: true, canAnswer: false }]).box({ orderId: 10, revision: 2, onNote() {} });
  assert.match(current.content, /Max: looks good \(advice, revision 2\)/);
  assert.match(current.content, /Fine by me/);
  assert.doesNotMatch(current.content, /answer was for revision/);
  const note = current.list.find(n => n.type === 'div' && n.props.style && n.props.style.border);
  // Advice is outlined, never a solid block that could be read as "posted" or "approved".
  assert.equal(note.props.style.background, 'transparent');
  assert.doesNotMatch(note.props.className, /bg-(emerald|green)/);
  assert.doesNotMatch(current.content, /approved|posted by/i);

  const stale = mount([{ asks: [{ ...good, stale: true }], revision: 3, canAsk: true, canAnswer: false }]).box({ orderId: 10, revision: 3, onNote() {} });
  assert.match(stale.content, /Max’s answer was for revision 2\. This is revision 3\./);
  const changes = mount([{ asks: [{ ...good, state: 'changes', answer_note: 'Lower the freight' }], revision: 2 }]).box({ orderId: 10 });
  assert.match(changes.content, /Max asks for changes \(revision 2\)/);
  assert.match(changes.content, /Lower the freight/);
  const closed = mount([{ asks: [{ ...waiting, state: 'closed', posted: true }, { ...waiting, id: '5', state: 'superseded' }], revision: 5 }]).box({ invoiceId: 'x' });
  assert.match(closed.content, /Closed without an answer: the invoice was confirmed\./);
  assert.match(closed.content, /Replaced by a newer question\./);
  assert.equal(closed.areas.length, 0);
  assert.ok(!closed.button('Looks good'));
});

test('only the owner gets the two answer buttons, under the signed-in name, and neither posts the invoice', async () => {
  const data = { asks: [waiting, good], revision: 3, canAsk: true, canAnswer: true };
  const toasts = [];
  const h = mount([data]);
  const props = { orderId: 10, revision: 3, viewerName: 'Owner Person', toast: { success: text => toasts.push(text) } };
  let view = h.box(props);
  assert.match(view.content, /Answering as Owner Person/);
  assert.match(view.content, /Not you\? Sign out first\./);
  assert.match(view.content, /Neither button posts the invoice\. Only Confirm invoice does\./);
  assert.ok(view.button('Looks good') && view.button('Request changes'));
  assert.equal(view.list.filter(n => n.type === 'button').length, 2, 'buttons only on the waiting question');
  // Request changes has to say what.
  view.button('Request changes').onClick();
  await settle();
  assert.equal(h.calls.length, 0);
  assert.equal(h.states[1], 'Say what to change.');
  view.areas[0].onChange({ target: { value: 'Lower the freight' } });
  h.box(props).button('Request changes').onClick();
  await settle();
  assert.deepEqual(h.calls, [['/api/accounting/preload-invoices/ask',
    { action: 'answer', ask_id: '7', revision: 3, answer: 'changes', note: 'Lower the freight' }]]);
  assert.match(toasts[0], /Your answer went to Maker\. Only Confirm invoice posts it\./);
  assert.equal(h.states[3], '', 'the comment is cleared');
  // Looks good needs no comment; a refusal from the server is shown, not hidden.
  const g = mount([data]);
  g.respond(() => Response.json({ ok: false, error: 'This draft changed. Look at it again before answering.' }, { status: 409 }));
  g.box(props).button('Looks good').onClick();
  await settle();
  assert.deepEqual(g.calls[0][1], { action: 'answer', ask_id: '7', revision: 3, answer: 'looks_good', note: '' });
  assert.equal(g.states[1], 'This draft changed. Look at it again before answering.');
  assert.match(g.box(props).content, /This draft changed\. Look at it again before answering\./);
});

test('the owner answers the version on his screen: an older screen cannot answer, and the lists refresh after an answer', async () => {
  // The draft is at revision 4 in the database; the owner still has revision 3 open.
  const older = mount([{ asks: [{ ...waiting, revision: 4 }], revision: 4, canAsk: true, canAnswer: true }]);
  const props = { orderId: 10, revision: 3, viewerName: 'Owner Person', toast: { success() {} } };
  const view = older.box(props);
  assert.match(view.content, /This draft was changed after you opened it\. Close it and open it again to see the current version before you answer\./);
  assert.equal(view.button('Looks good').disabled, true);
  assert.equal(view.button('Request changes').disabled, true);
  view.button('Looks good').onClick();
  await settle();
  assert.equal(older.calls.length, 0, 'nothing is sent from an older screen');
  // The same question with the current revision open: the answer carries the revision on screen.
  let refreshed = 0;
  const current = mount([{ asks: [{ ...waiting, revision: 4 }], revision: 4, canAsk: true, canAnswer: true }]);
  const now = current.box({ ...props, revision: 4, onChanged: () => { refreshed++; } });
  assert.doesNotMatch(now.content, /changed after you opened it/);
  now.button('Looks good').onClick();
  await settle();
  assert.deepEqual(current.calls[0][1], { action: 'answer', ask_id: '7', revision: 4, answer: 'looks_good', note: '' });
  assert.equal(refreshed, 1, 'the waiting list and the drafts are read again');
  // A refusal refreshes too, so a draft changed meanwhile is shown as no longer current.
  const refused = mount([{ asks: [{ ...waiting, revision: 4 }], revision: 4, canAsk: true, canAnswer: true }]);
  refused.respond(() => Response.json({ ok: false, error: 'This draft changed. Look at it again before answering.' }, { status: 409 }));
  refused.box({ ...props, revision: 4, onChanged: () => { refreshed++; } }).button('Looks good').onClick();
  await settle();
  assert.equal(refreshed, 2);
  // Whether a question waits on the current revision (the editor uses it to send no second notice).
  const { waitingOnRevision } = current.exports;
  assert.equal(waitingOnRevision({ asks: [waiting], revision: 3 }), true);
  assert.equal(waitingOnRevision({ asks: [waiting], revision: 4 }), false, 'the draft moved on');
  assert.equal(waitingOnRevision({ asks: [good], revision: 2 }), false, 'answered');
  assert.equal(waitingOnRevision(null), false);
  assert.equal(waitingOnRevision(false), false);
});

test('the owner list opens the draft, shows no customer or amount, and is absent when nothing waits', () => {
  assert.equal(mount([[]]).strip({ onOpen() {} }), null);
  let opened = null;
  const view = mount([[{ id: '7', order_id: 10, invoice_number: 'AMERICA 1890', release_number: '1002-1111',
    asked_by_name: 'Maker', asked_at: '2026-12-19T15:00:00Z', note: '', revision: 3, draft_revision: 3 }]])
    .strip({ onOpen: id => { opened = id; } });
  assert.match(view.content, /Waiting for your answer \(1\)/);
  assert.match(view.content, /AMERICA 1890/);
  assert.match(view.content, /release 1002-1111/);
  assert.match(view.content, /They can be confirmed without you\./);
  view.button('Open draft').onClick();
  assert.equal(opened, 10);
});

test('asking posts the saved revision to its own route, and the box is never printed', async () => {
  const h = mount();
  await h.exports.sendAsk('10', '4', 'Check freight');
  assert.deepEqual(h.calls, [['/api/accounting/preload-invoices/ask', { action: 'ask', order_id: 10, revision: 4, note: 'Check freight' }]]);
  h.respond(() => Response.json({ ok: false, error: 'This draft changed. Reload before asking.' }, { status: 409 }));
  await assert.rejects(h.exports.sendAsk(10, 4, ''), /This draft changed\. Reload before asking\./);
  assert.match(source, /aria-label="Ask Max" className="[^"]*print:hidden/);
  // Staff screen only: no customer-facing or Wave wording, and no real names in the file.
  assert.doesNotMatch(source, /wave/i);
});
