// Render the real history markup with deferred, offline Hub responses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transform } = require('sucrase');
const code = transform(fs.readFileSync(require.resolve('../src/components/InvoiceHistory.jsx'), 'utf8'),
  { transforms: ['imports', 'jsx'] }).code;
const url = '/api/accounting/invoice-history?';
const first = { action: 'Invoice confirmed', actor: 'Alex', at: '2026-12-19T15:05:00Z',
  changes: [{ field: 'Freight', before: 0, after: '$225' }, { field: 'Customer trucking', before: false, after: true }],
  reason: '<script>untrusted</script>' };

function setup() {
  const requests = [];
  let root, page, deps, cleanup;
  const hooks = {
    ...React, useId: () => 'invoice-history-test',
    useState(initial) {
      if (page === undefined) page = initial;
      return [page, value => { page = typeof value === 'function' ? value(page) : value; }];
    },
    useEffect(fn, next) {
      if (!deps || next.some((value, i) => value !== deps[i])) {
        cleanup?.();
        deps = next;
        cleanup = fn();
      }
    }
  };
  const hubFetch = (path, init) => new Promise((resolve, reject) => requests.push({ path, init, resolve, reject }));
  const exports = {};
  vm.runInNewContext(code, { exports, AbortController, require(name) {
    if (name === 'react') return hooks;
    assert.equal(name, '../lib/hub-fetch');
    return { hubFetch };
  } });

  function render() {
    if (!root) return { html: '' };
    const panel = root.type(root.props);
    function buttons(node) {
      if (Array.isArray(node)) return node.flatMap(buttons);
      if (!node?.props) return [];
      return node.type === 'button' ? [node] : buttons(node.props.children);
    }
    return { html: renderToStaticMarkup(panel), buttons: buttons(panel) };
  }
  function mount(props) {
    const next = exports.default(props);
    if (root?.key !== next?.key) {
      cleanup?.();
      cleanup = deps = page = undefined;
    }
    root = next;
    return render().html;
  }
  function click(label) {
    const button = render().buttons.find(node => renderToStaticMarkup(node).includes('>' + label + '<'));
    assert.equal(button?.props.type, 'button', 'Expected a non-submitting ' + label + ' button');
    button.props.onClick();
    return render().html;
  }
  async function respond(index, body, status = 200) {
    if (body instanceof Error) requests[index].reject(body);
    else requests[index].resolve(Response.json(body, { status }));
    await new Promise(resolve => setImmediate(resolve));
    return render().html;
  }
  return { mount, click, respond, requests };
}

test('History is lazy, escapes text and shows before and after values, author and Eastern time', async () => {
  const h = setup();
  assert.equal(h.mount({}), '');
  const closed = h.mount({ invoiceId: 'INV/12', orderId: 5 });
  assert.match(closed, /aria-expanded="false"/);
  assert.match(closed, /print:hidden/);
  assert.equal(h.requests.length, 0);
  assert.match(h.click('History'), /Loading history/);
  assert.equal(h.requests[0].path, url + 'invoice_id=INV%2F12');
  assert.equal(h.requests[0].init.method, 'GET');
  assert.equal(h.requests[0].init.cache, 'no-store');
  const html = await h.respond(0, { ok: true, events: [first], nextCursor: null });
  for (const word of ['Invoice confirmed', 'Alex', 'Dec 19, 2026', '10:05 AM EST', 'Before', 'After', '→',
    '>0<', '$225', 'No', 'Yes', 'Reason', '&lt;script&gt;']) assert.ok(html.includes(word), word);
  assert.doesNotMatch(html, /<script>|Load older|Retry/);
});

test('Older pages use the draft order and an encoded cursor, preserving newer events on retry', async () => {
  const h = setup();
  h.mount({ orderId: 123 });
  h.click('History');
  assert.equal(h.requests[0].path, url + 'order_id=123');
  await h.respond(0, { ok: true, events: [first], nextCursor: 'a+b/c=' });
  assert.match(h.click('Load older'), /Invoice confirmed/);
  assert.equal(h.requests[1].path, url + 'order_id=123&cursor=a%2Bb%2Fc%3D');
  const error = await h.respond(1, { ok: false, error: 'Try later' }, 503);
  assert.match(error, /Invoice confirmed.*Try later.*Retry/);
  h.click('Retry');
  assert.equal(h.requests[2].path, h.requests[1].path);
  const html = await h.respond(2, { ok: true, events: [{ action: 'Draft created', actor: 'Sam', at: '2026-07-01T14:20:00Z' }] });
  assert.match(html, /Invoice confirmed.*Draft created.*10:20 AM EDT/);
  assert.doesNotMatch(html, /Try later|Retry|Load older/);
});

test('an error can be retried and is distinct from an empty history', async () => {
  const h = setup();
  h.mount({ invoiceId: 'invoice' });
  h.click('History');
  assert.match(await h.respond(0, new Error('offline')), /role="alert".*Retry/);
  h.click('Retry');
  assert.match(await h.respond(1, { ok: true }), /role="alert".*Retry/);
  h.click('Retry');
  assert.match(await h.respond(2, { ok: true, events: [{ ...first, changes: [null] }] }), /role="alert".*Retry/);
  h.click('Retry');
  const empty = await h.respond(3, { ok: true, events: [] });
  assert.match(empty, /No changes recorded yet/);
  assert.doesNotMatch(empty, /Retry|Loading history/);
});

test('closing the accordion and switching invoices abort pending requests and ignore late replies', async () => {
  const h = setup();
  h.mount({ orderId: 123 });
  h.click('History');
  h.click('History');
  assert.ok(h.requests[0].init.signal.aborted);
  h.click('History');
  assert.match(h.mount({ invoiceId: 'other' }), /aria-expanded="false"/);
  assert.ok(h.requests[1].init.signal.aborted);
  h.click('History');
  await h.respond(2, { ok: true, events: [] });
  for (const i of [1, 0]) {
    const html = await h.respond(i, { ok: true, events: [first] });
    assert.doesNotMatch(html, /Alex/);
    assert.match(html, /No changes recorded yet/);
  }
});
