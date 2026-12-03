const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const playwright = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const samples = '<header class="bg-gradient-to-br from-blue-600 to-indigo-700 text-white p-4">' +
  '<strong>Egypt finance / الشؤون المالية</strong><p class="text-blue-100">Bank confirmations</p></header>' +
  '<button class="bg-gradient-to-br from-blue-500 to-purple-600 text-white p-2"><span>View report</span></button>' +
  '<button class="bg-emerald-600 text-white hover:bg-emerald-200 p-2"><span>Confirm</span></button>' +
  '<div class="bg-orange-100 text-orange-700 p-2">Review the source record</div>' +
  '<div class="bg-white text-slate-800 hover:bg-amber-300 p-2">Statement row</div>' +
  '<article class="nt-paper bg-white"><p class="text-amber-800 p-2">Printable invoice</p></article>';
const markup = '<main class="grid gap-4 sm:grid-cols-2 p-4">' +
  '<section id="old" class="grid gap-2">' + samples + '</section>' +
  '<section id="egypt" data-hub-look="black" class="grid gap-2">' + samples + '</section></main>';

function luminance(rgb) {
  const [red, green, blue, alpha = 1] = rgb.match(/\d+(?:\.\d+)?/g).map(Number);
  const parts = [red, green, blue].map(channel => channel * alpha / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return parts[0] * 0.2126 + parts[1] * 0.7152 + parts[2] * 0.0722;
}

function contrast(first, second) {
  const values = [luminance(first), luminance(second)].sort((left, right) => right - left);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

async function run() {
  const globals = postcss.parse(read('src/app/globals.css'));
  globals.walkAtRules('import', rule => rule.remove());
  const css = (await postcss([tailwind({ content: [{ raw: markup, extension: 'html' }], corePlugins: { preflight: true } })])
    .process(globals, { from: undefined })).css + read('src/app/hub-look.css');
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await playwright.chromium.launch({
    headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined),
  });
  const nodeErrors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1120, height: 640 } });
    page.on('pageerror', error => nodeErrors.push(error.message));
    await page.route('**/*', request => request.abort());
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<style>' + css + '</style>' + markup);
    const style = locator => locator.evaluate(element => {
      const computed = getComputedStyle(element);
      return { color: computed.color, background: computed.backgroundColor, image: computed.backgroundImage, shadow: computed.boxShadow };
    });
    const heading = page.locator('#egypt header');
    const header = await style(heading);
    const subline = await style(heading.locator('p'));
    assert.equal(header.image, 'none', 'The themed header is a solid band');
    assert.notEqual(header.shadow, 'none', 'A visible accent separates the header from its content');
    assert(contrast(header.color, header.background) >= 4.5);
    assert(contrast(subline.color, header.background) >= 4.5);
    assert.notEqual((await style(page.locator('#old header'))).image, 'none', 'The off-context keeps the original gradient');

    const gradient = await style(page.getByRole('button', { name: 'View report' }).last());
    assert(contrast(gradient.color, gradient.background) >= 4.5);
    assert(luminance(gradient.background) > 0.4, 'The primary action keeps its gold fill');
    const confirm = page.locator('#egypt').getByRole('button', { name: 'Confirm' });
    await confirm.hover();
    const buttonFill = (await style(confirm)).background;
    const buttonText = (await style(confirm.locator('span'))).color;
    assert(contrast(buttonText, buttonFill) >= 4.5, 'A filled button stays legible while hovered');
    const row = page.locator('#egypt').getByText('Statement row');
    await row.hover();
    const hovered = await style(row);
    assert(luminance(hovered.background) < 0.12 && contrast(hovered.color, hovered.background) >= 4.5);
    const note = await style(page.locator('#egypt').getByText('Review the source record'));
    assert(contrast(note.color, note.background) >= 4.5);

    const output = process.env.EGYPT_LOOK_QA_OUTPUT;
    if (output) {
      fs.mkdirSync(output, { recursive: true });
      await page.screenshot({ path: path.join(output, 'egypt-look-desktop.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 740 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (output) await page.screenshot({ path: path.join(output, 'egypt-look-mobile.png'), fullPage: true });

    await page.emulateMedia({ media: 'print' });
    const paper = (await style(page.locator('#egypt .nt-paper'))).background;
    const words = (await style(page.locator('#egypt .nt-paper p'))).color;
    assert(luminance(paper) > 0.8 && contrast(words, paper) >= 4.5, 'Print keeps dark words on white paper');
    assert.deepEqual(nodeErrors, []);
    console.log('PASS Egypt visual checks: switch off, header, subline, gold action, hover, notes, responsive width and print.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
