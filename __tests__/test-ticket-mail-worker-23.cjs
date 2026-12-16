// Run with node __tests__/test-ticket-mail-worker-23.cjs. All mail and recipients are simulated.
'use strict'
const assert = require('node:assert/strict')
const { test, after } = require('node:test')
require('sucrase/register')

const originalFetch = globalThis.fetch
let unexpectedCalls = 0
globalThis.fetch = async () => {
  unexpectedCalls++
  throw new Error('Network access is disabled for these tests')
}
after(() => {
  globalThis.fetch = originalFetch
  assert.equal(unexpectedCalls, 0, 'The worker must use its injected transport')
})

const { buildTicketMail, sendTicketMail, readTicketReceipt } = require('../src/lib/ticket-notifications.js')
const env = {
  RESEND_API_KEY: 'test-only-fake-key',
  NOTIFICATION_FROM_EMAIL: 'Hub Test <notify@example.test>',
}
const job = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'avery@example.test',
  name: 'Avery Tester',
  items: [
    { number: 'TKT-9001', title: 'Verify test order', status: 'open', restricted: false },
    { number: 'TKT-9002', title: 'Review sample label', status: 'in_progress', restricted: false },
  ],
}

function recipients(mail) {
  assert.ok(!mail.cc && !mail.bcc, 'No copy recipients')
  return [mail.to].flat()
}

async function attempt(reply, input = job, config = env) {
  const calls = []
  const result = await sendTicketMail(input, config, async (url, options) => {
    calls.push({ url, options })
    return reply()
  })
  return { calls, result }
}

test('one greeting and both reassigned tickets go only to the incoming owner', () => {
  const mail = buildTicketMail(job, env.NOTIFICATION_FROM_EMAIL)
  assert.equal(mail.from, env.NOTIFICATION_FROM_EMAIL)
  assert.deepEqual(recipients(mail), [job.email])
  assert.match(mail.subject, /ticket/i)
  assert.doesNotMatch(mail.subject, /[\r\n]/)
  for (const body of [mail.text, mail.html]) {
    assert.match(body, /Avery/)
    for (const item of job.items) {
      assert.ok(body.includes(item.number), 'Missing ticket number')
      assert.ok(body.includes(item.title), 'Missing ticket title')
    }
  }
})

test('single-ticket subjects use a safe ticket number and omit user-entered titles', () => {
  const ticket = job.items[0]
  const single = item => buildTicketMail({ ...job, items: [item] }, env.NOTIFICATION_FROM_EMAIL)
  const mail = single(ticket)
  assert.ok(mail.subject.includes(ticket.number))
  assert.ok(!mail.subject.includes(ticket.title))
  assert.match(mail.subject, /reassigned/i)
  const unsafe = single({ ...ticket, number: ticket.number + '\r\nBcc: test@example.test' })
  assert.doesNotMatch(unsafe.subject, /[\r\n]|Bcc|@/i)
  assert.throws(() => buildTicketMail({ ...job, items: [] }, env.NOTIFICATION_FROM_EMAIL))
})

test('HTML escapes names and ticket titles and the text version remains readable', () => {
  const input = {
    ...job, name: 'Avery<script>Test</script>',
    items: [{ ...job.items[0], title: 'A & B <img src=x onerror=alert(1)>' }],
  }
  const mail = buildTicketMail(input, env.NOTIFICATION_FROM_EMAIL)
  assert.doesNotMatch(mail.html, /<(?:script|img)\b/i)
  assert.match(mail.html, /A &amp; B &lt;img/)
  assert.ok(mail.text.includes(input.items[0].title))
})

test('restricted details never leak into either a mixed or a fully restricted email', () => {
  const hidden = { number: 'TKT-9876', title: 'Private sample record', status: 'private_status', restricted: true }
  for (const items of [[job.items[0], hidden], [hidden]]) {
    const mail = buildTicketMail({ ...job, items }, env.NOTIFICATION_FROM_EMAIL)
    for (const field of [mail.subject, mail.text, mail.html]) {
      assert.doesNotMatch(field, /9876|Private sample record|private_status/i)
    }
    if (items.length === 2) assert.ok(mail.text.includes(job.items[0].title))
  }
})

test('missing, multiple or injected recipients are rejected before any provider call', async () => {
  for (const email of ['', 'invalid', 'a@example.test,b@example.test', 'a@example.test;b@example.test',
    'a@example.test\r\nBcc: b@example.test']) {
    const input = { ...job, email }
    assert.throws(() => buildTicketMail(input, env.NOTIFICATION_FROM_EMAIL))
    const { calls, result } = await attempt(() => new Response('{}'), input)
    assert.equal(calls.length, 0)
    assert.equal(result.outcome, 'failed')
  }
})

test('provider accepts one JSON message and returns a receipt for the job', async () => {
  const { calls, result } = await attempt(() => Response.json({ id: 'fake-receipt' }))
  assert.equal(calls.length, 1)
  const { url, options } = calls[0]
  assert.equal(String(url), 'https://api.resend.com/emails')
  assert.equal(options.method, 'POST')
  const headers = new Headers(options.headers)
  assert.equal(headers.get('authorization'), 'Bearer ' + env.RESEND_API_KEY)
  assert.match(headers.get('content-type'), /application\/json/i)
  assert.equal(headers.get('idempotency-key'), 'ticket-reassigned/' + job.id)
  const mail = JSON.parse(options.body)
  assert.deepEqual(recipients(mail), [job.email])
  assert.deepEqual(mail, buildTicketMail(job, env.NOTIFICATION_FROM_EMAIL))
  assert.equal(result.outcome, 'sent')
  assert.equal(result.provider_id, 'fake-receipt')
})

test('transient failures return control to the queue after one attempt and keep the same retry key', async () => {
  const keys = []
  for (const reply of [
    () => { throw new Error('simulated network failure') },
    () => new Response('slow down', { status: 429 }),
    () => new Response('temporarily unavailable', { status: 503 }),
  ]) {
    const { calls, result } = await attempt(reply)
    assert.equal(calls.length, 1)
    assert.equal(result.outcome, 'retry')
    assert.ok(!result.provider_id)
    keys.push(new Headers(calls[0].options.headers).get('idempotency-key'))
  }
  assert.deepEqual(keys, Array(3).fill('ticket-reassigned/' + job.id))
  const next = { ...job, id: '22222222-2222-4222-8222-222222222222' }
  const sent = await attempt(() => Response.json({ id: 'next-receipt' }), next)
  assert.equal(new Headers(sent.calls[0].options.headers).get('idempotency-key'), 'ticket-reassigned/' + next.id)
})

test('permanent provider rejection is not recorded as a delivery', async () => {
  const { calls, result } = await attempt(() => Response.json({ message: 'Invalid email' }, { status: 422 }))
  assert.equal(calls.length, 1)
  assert.equal(result.outcome, 'failed')
  assert.ok(!result.provider_id)
})

test('an empty or malformed success without a usable provider receipt never marks a job sent', async () => {
  for (const reply of [
    () => new Response(null, { status: 204 }),
    () => new Response('not JSON'),
    () => Response.json({}),
    () => Response.json({ id: '' }),
    () => Response.json({ id: { bad: true } }),
  ]) {
    const { calls, result } = await attempt(reply)
    assert.equal(calls.length, 1)
    assert.ok(['retry', 'failed'].includes(result.outcome))
    assert.ok(!result.provider_id)
  }
})

test('an absent API key never causes a send or a successful result', async () => {
  const { calls, result } = await attempt(() => Response.json({ id: 'never' }), job, { ...env, RESEND_API_KEY: '' })
  assert.equal(calls.length, 0)
  assert.ok(['retry', 'failed'].includes(result.outcome))
})

test('receipt checks use GET only, and require matching identifiers and known events', async () => {
  const id = 'fake-receipt'
  for (const [reply, expected] of [
    [Response.json({ id, last_event: 'delivered' }), 'delivered'],
    [Response.json({ id, last_event: 'bounced' }), 'bounced'],
    [Response.json({ id, last_event: 'queued' }), 'queued'],
    [Response.json({ id: 'other', last_event: 'delivered' }), null],
    [Response.json({ id, last_event: 'not-an-event' }), null],
    [new Response('cannot read', { status: 403 }), 'unavailable'],
    [new Response('no receipt', { status: 404 }), null],
    [new Response('not JSON'), null],
  ]) {
    const calls = []
    const value = await readTicketReceipt(id, env, async (url, options) => {
      calls.push({ url, options })
      return reply
    })
    assert.equal(value, expected)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://api.resend.com/emails/' + id)
    assert.equal(calls[0].options.method, 'GET')
    assert.equal(calls[0].options.body, undefined)
  }
})

test('invalid receipt paths never reach the provider', async () => {
  let calls = 0
  const value = await readTicketReceipt('../fake', env, async () => { calls++ })
  assert.equal(value, 'unavailable')
  assert.equal(calls, 0)
})
