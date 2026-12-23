// node __tests__/test-phone-dtmf.cjs
// The real PhoneWidget and React in an offline browser. No server, SDK, microphone or database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { transform } = require('sucrase');
const runtime = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
const { chromium } = require(require.resolve('playwright', { paths: [__dirname, runtime] }));

function mount(widget) {
  const calls = [];
  class Events {
    constructor() { this.handlers = {}; }
    on(event, handler) { (this.handlers[event] ||= []).push(handler); return this; }
    emit(event, ...args) { for (const fn of this.handlers[event] || []) fn(...args); }
  }
  class Call extends Events {
    constructor(params) {
      super();
      this.parameters = params;
      this.state = 'pending';
      this.sent = '';
      this.nextTone = 0;
      calls.push(this);
    }
    status() { return this.state; }
    ring() { this.state = 'ringing'; this.emit('ringing'); }
    accept() { this.state = 'open'; this.emit('accept', this); }
    disconnect() {
      if (this.state === 'closed') return;
      this.state = 'closed';
      this.atHangup = this.sent;
      this.emit('disconnect', this);
    }
    sendDigits(digits) {
      // Twilio uses insertDTMF with 160 ms tones, 70 ms between them. A subsequent
      // insert can overwrite a pending sequence. Allow 15 ms of timer jitter.
      const now = performance.now();
      if (now + 15 < this.nextTone) this.overlap = true;
      if (this.state !== 'open') this.outOfCall = true;
      this.sent += digits;
      this.nextTone = now + 230 * digits.length;
    }
  }
  class Device extends Events {
    async register() { window.device = this; this.emit('registered'); }
    async connect({ params }) {
      const call = new Call(params);
      if (this.delayNext) {
        this.delayNext = false;
        await new Promise((resolve, reject) => { this.finish = resolve; this.fail = reject; });
      }
      return call;
    }
    incoming() { this.emit('incoming', new Call({ From: '+12025550119' })); }
    destroy() {}
  }
  const supabase = {
    auth: { async getSession() { return { data: { session: { access_token: 'offline' } } }; } },
    from() {
      return { data: [], select() { return this; }, eq() { return this; }, order() { return this; }, limit() { return this; } };
    }
  };
  window.calls = calls;
  window.fetch = async url => {
    if (url !== '/api/phone/token') throw new Error('Unexpected request in offline test');
    return Response.json({ token: 'offline' });
  };
  const mocks = { react: React, '../lib/supabase': { supabase }, '../lib/et-time': {}, '@twilio/voice-sdk': { Device } };
  const exports = {};
  widget(exports, name => {
    if (!Object.hasOwn(mocks, name)) throw new Error('Unmocked dependency ' + name);
    return mocks[name];
  });
  ReactDOM.createRoot(document.getElementById('root')).render(
    React.createElement(exports.default, { userProfile: { id: 'tester' }, users: [], customers: [] })
  );
}

async function run() {
  const source = fs.readFileSync(path.join(__dirname, '../src/components/PhoneWidget.jsx'), 'utf8');
  const { code } = transform(source, { transforms: ['jsx', 'imports'], jsxRuntime: 'classic' });
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH || (fs.existsSync(edge) ? edge : undefined),
    headless: true
  });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => { errors.push('Unexpected network request'); return route.abort(); });
    page.setDefaultTimeout(6500);
    await page.setContent('<div id="root"></div><input id="unrelated" />');
    for (const name of ['react', 'react-dom']) {
      const dir = path.dirname(require.resolve(name + '/package.json'));
      await page.addScriptTag({ path: path.join(dir, 'umd', name + '.development.js') });
    }
    await page.addScriptTag({ content: '(' + mount.toString() + ')(function(exports,require){\n' + code + '\n})' });
    const dial = page.getByPlaceholder('+1 (555) 123-4567');
    const digits = page.getByLabel('Extension or keypad digits', { exact: true });
    const toggle = page.locator('button[title^="Phone ("]');
    const key = k => page.locator('button:text-is("' + k + '")');
    const hangup = page.getByTitle('Hang up', { exact: true });
    const sent = i => page.evaluate(i => window.calls[i].sent, i);
    async function expectTones(i, expected) {
      await page.waitForFunction(([i, n]) => window.calls[i].sent.length >= n, [i, expected.length]);
      assert.equal(await sent(i), expected, 'each key must reach its own call once, in order');
    }

    await toggle.click();
    await page.getByTitle('Ready to receive calls', { exact: true }).waitFor({ state: 'attached' });
    await dial.fill('202555010');
    await key('8').click();
    await page.getByRole('button', { name: /Delete/ }).click();
    await key('0').click();
    assert.equal(await dial.inputValue(), '2025550100');
    await dial.press('Enter');
    await page.waitForFunction(() => window.calls[0]?.handlers.accept);
    assert.equal(await page.evaluate(() => window.calls[0].parameters.To), '+12025550100');
    await page.evaluate(() => window.calls[0].ring());
    await page.getByTitle('Cancel call').waitFor();
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.type('4');
    assert.equal(await sent(0), '');
    console.log('PASS idle edit, keypad, E.164 dialing, no tones while ringing');

    await page.evaluate(() => window.calls[0].accept());
    await digits.waitFor();
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('3');
    await digits.click();
    await page.keyboard.type('112*#0');
    await key('7').click();
    await key('*').click();
    await key('#').click();
    await expectTones(0, '3112*#07*#');
    assert.equal(await page.evaluate(() => window.calls[0].overlap), undefined, 'rapid keys overlapped a pending tone');
    console.log('PASS rapid physical keys including repeats, star and hash, plus on-screen buttons');

    await page.locator('#unrelated').fill('');
    await page.keyboard.type('934');
    assert.equal(await page.locator('#unrelated').inputValue(), '934');
    await toggle.click();
    await page.keyboard.type('56');
    await toggle.click();
    await digits.focus();
    await page.keyboard.insertText('45');
    await expectTones(0, '3112*#07*#45');
    console.log('PASS unrelated typing and hidden keypad stay private, input-only digits work');

    await page.keyboard.type('987654321');
    await hangup.click();
    await dial.waitFor();
    assert.equal(await dial.inputValue(), '2025550100', 'in-call digits changed the dialed number');
    await page.evaluate(() => window.device.incoming());
    await page.getByText('Incoming Call', { exact: true }).waitFor();
    await key('📞').click();
    await digits.click();
    await page.keyboard.type('203#');
    await expectTones(1, '203#');
    await page.keyboard.type('87654321');
    await page.evaluate(() => window.calls[1].disconnect());
    await dial.waitFor();
    await dial.fill('+12025550101');
    await page.getByRole('button', { name: '📞 Call', exact: true }).click();
    await page.waitForFunction(() => window.calls[2]?.handlers.accept);
    await page.evaluate(() => window.calls[2].accept());
    await digits.click();
    await page.keyboard.type('55#');
    await expectTones(2, '55#');
    await page.waitForTimeout(600);
    assert.equal(await sent(2), '55#');
    await hangup.click();
    assert.deepEqual(await page.evaluate(() => window.calls.map(c => [c.state, c.sent === c.atHangup, !c.outOfCall, !c.overlap])),
      Array.from({ length: 3 }, () => ['closed', true, true, true]));
    await dial.waitFor();
    await page.evaluate(() => { window.device.delayNext = true; });
    await dial.press('Enter');
    await page.getByTitle('Cancel call').click();
    await dial.press('Enter');
    await page.waitForFunction(() => window.calls[4]?.handlers.accept);
    await page.evaluate(() => { window.calls[4].accept(); window.device.finish(); });
    await page.waitForFunction(() => window.calls[3].state === 'closed');
    await digits.click();
    await page.keyboard.type('8#');
    await expectTones(4, '8#');
    assert.equal(await sent(3), '');
    await hangup.click();
    console.log('PASS cancelled pending calls cannot take over the next keypad');
    await page.evaluate(() => window.device.incoming());
    await key('📞').click();
    await digits.waitFor();
    await page.evaluate(() => window.calls[5].emit('error', new Error('Incoming audio interrupted')));
    await page.getByText('Incoming audio interrupted', { exact: false }).waitFor();
    await dial.waitFor();
    assert.equal(await page.evaluate(() => window.calls[5].state), 'closed');
    console.log('PASS incoming call errors disconnect the line and show the reason');
    assert.deepEqual(errors, []);
    console.log('PASS hang-up clears pending tones, inbound call receives its own digits, no cross-call leakage');
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
