// WHY A BILL WAS ACCEPTED, in a real browser (computer 1366 and 1900, phone 390): the REAL Orders and Bills screens and the REAL routes on
// invented records, no network. The way Max went on 29 Dec 2026: the order says "say on the bill who paid the extra" → Open bill → the answer.
// Run: PLAYWRIGHT_MODULE_PATH=<playwright> node scripts/test-bill-why-ui.cjs     (WHY_UI_OUTPUT = where the pictures go, WHY_UI_SIZE = one width only)
const path = require('node:path'), os = require('node:os'), fs = require('node:fs'), assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '..');
const { start, state } = require('./test-open-exact-bill-ui.cjs');
const why = require(path.join(repo, '__tests__/helpers/bill-why-fixture.js')), N = why.N;
const sizes = [[1366, 768], [1900, 950], [390, 844]].filter(s => !process.env.WHY_UI_SIZE || String(s[0]) === process.env.WHY_UI_SIZE);
const output = process.env.WHY_UI_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'bill-why-ui-'));

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const { page, origin, errors, external, stop } = await start(); let passed = 0; const failures = [];
  // Messages is another screen: here it is on, and what the button hands to it is kept
  const app = await (await fetch(origin + '/app.js')).text();
  const patched = app.replace('definitions[name](m,m.exports);return m.exports;', "definitions[name](m,m.exports);if(name==='src/components/HubChats.jsx'){m.exports.chatsAreReady=()=>true;m.exports.openNewMessage=f=>{window.message=f;return true;};}return m.exports;");
  assert.notEqual(patched, app); await page.route('**/app.js', route => route.fulfill({ contentType: 'text/javascript', body: patched }));
  const card = () => page.getByTestId('bill-card'), block = () => page.getByTestId('why-accepted');
  const fresh = async () => { state.data = why.records(repo); state.viewer = why.viewer(); state.fail = null; await page.goto(origin + '/?door=orders'); };
  const open = async (order, bill) => { await page.locator('tr', { hasText: order }).getByRole('button', { name: 'Open report' }).click(); await page.getByTestId('order-costs').waitFor();
    await page.getByRole('button', { name: new RegExp('Open bill ' + bill) }).first().click(); await card().waitFor(); await block().getByText('Ticked').waitFor(); await page.waitForTimeout(600); };
  const shot = (name, where) => (where || page).screenshot({ path: path.join(output, name + '.png') });
  const test = async (name, fn) => { try { await fn(); passed++; console.log('PASS ' + name); } catch (e) { failures.push(name); console.error('FAIL ' + name + ': ' + String(e.message).split('\n').slice(0, 4).join(' ')); await shot('failure-' + failures.length).catch(() => {}); } };
  const fits = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is wider than the screen');
  try {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await test(width + ': from the order to the bill: the reasons, the extra and the question are there', async () => {
        await fresh(); await page.locator('tr', { hasText: '1002-9301' }).getByRole('button', { name: 'Open report' }).click(); await page.getByTestId('order-costs').waitFor();
        assert.match(await page.getByTestId('order-costs').innerText(), /Say who paid the extra/); await shot(width + '-1-order', page.getByTestId('order-costs'));
        await fresh(); await open('1002-9301', 'TEST 9001'); await fits(); await shot(width + '-2-bill'); await shot(width + '-3-card', card());
        const text = await block().innerText();
        for (const words of [/Why it was accepted/, /Clerk One/, /The invoice was reviewed and is correct\./, /Matches our records · Goods or services received · Charges are accurate/, /Detention \$120\.00 · Chassis \$80\.00 · Storage \$60\.00/, /The note does not say why the extra was accepted\./]) assert.match(text, words);
        const b = await block().boundingBox(), ask = await page.getByTestId('extra-ask').boundingBox(); assert(ask.y >= b.y + b.height - 1, 'the question stands above the reasons');
      });
      await test(width + ': the message button hands over the bill and the sentence', async () => {
        await block().getByRole('button', { name: /Send a message about this/ }).click(); const m = await page.evaluate(() => window.message);
        assert.match(m.subject, /TEST 9001/); assert.match(m.text, /The note does not say why the extra was accepted\. Clerk One accepted it on/); if (width === 1366) console.log('   message: ' + JSON.stringify(m));
      });
      await test(width + ': the answer is saved here, and the order asks no more', async () => {
        await page.getByRole('button', { name: 'KTC paid it', exact: true }).click(); await page.getByTestId('extra-ask').locator('textarea').fill('Agreed with sales'); await shot(width + '-4-answering', page.getByTestId('extra-ask'));
        await page.getByRole('button', { name: 'Save the answer' }).click(); await card().getByText(/KTC paid the extra \$260\.00/).first().waitFor(); assert.equal(await page.getByTestId('note-gap').count(), 0); assert.equal(await page.getByText('What to do here:').count(), 0); await page.waitForTimeout(500);
        await shot(width + '-5-answered', card()); await page.getByRole('button', { name: /^← Back to order/ }).click(); const back = Date.now(); await page.getByTestId('order-costs').getByText('KTC paid').first().waitFor({ timeout: 12000 });
        assert.doesNotMatch(await page.getByTestId('order-costs').innerText(), /Say who paid the extra|Say on the bill who paid/); console.log('   the order asked no more after ' + (Date.now() - back) + ' ms'); await shot(width + '-7-order-after', page.getByTestId('order-costs'));
      });
      for (const [order, bill, name, words] of [['1002-9306', 'TEST 9006', 'changed', /Storage \(2 days\)|Storage \$100\.00/], ['1002-9304', 'TEST 9004', 'two-orders', /Two orders on one bill/], ['1002-9307', 'TEST 9007', 'rest', /unpaid rest of a bill of \$9,600\.00/]])
        await test(width + ': ' + name, async () => { await fresh(); await open(order, bill); await fits(); assert.match(await block().innerText(), words); await shot(width + '-6-' + name, card()); });
      await test(width + ': one answer to five questions, written before its summary was kept whole', async () => {
        await fresh(); why.fiveAnswers(state.data, N.container); await page.goto(origin + '/?door=orders'); await open('1002-9301', 'TEST 9001'); await fits(); const said = await card().innerText();
        assert.match(said, /5 questions, one answer/); assert.match(said, /How it was checked:/); assert.equal(said.split('END OF THE ANSWER').length, 3, 'once in the block and once in the History'); await shot(width + '-8-five-questions', card());
      });
    }
    await test('nothing broke and nothing left the machine', async () => { assert.deepEqual(errors, []); assert.deepEqual(external, []); });
  } finally { await stop(); }
  console.log('\n' + passed + ' passed, ' + failures.length + ' failed. Pictures: ' + output); process.exitCode = failures.length ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
