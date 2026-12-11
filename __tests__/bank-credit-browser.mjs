// Headless Bank Review against synthetic rows and the actual local credit SQL.
// Launches a fresh browser profile. Its only allowed application origin is loopback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { setup, installer, tx, customer, actor } from './fixtures/bank-credit-db.mjs';
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const {
  transform
} = require('sucrase');
require('sucrase/register');
const {
  requestRemainderCredit
} = require('../src/lib/bank-remainder-credit-server');
const {
  PGlite
} = createRequire(path.join(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite');
const stubs = {
  supabase: `const read=table=>fetch('/tables/'+table).then(r=>r.json()); exports.supabase={rpc:async()=>({data:true}),from:table=>{const q={}; for(const k of ['eq','select','gte','order','range'])q[k]=()=>q; q.then=(resolve,reject)=>read(table).then(resolve,reject);return q;}};`,
  'fetch-all-rows': "exports.fetchAllRows=table=>fetch('/tables/'+table).then(r=>r.json());",
  'bank-visibility-client': "exports.bankSessionHeaders=async()=>({'Content-Type':'application/json'});",
  'wave-business': "exports.getActiveWaveBusiness=()=> 'A';exports.scopeIfRegistered=rows=>rows;",
  'hub-fetch': "exports.hubFetch=window.fetch.bind(window);"
};
const modules = new Map();
function pack(file) {
  if (modules.has(file)) return;
  let source = transform(fs.readFileSync(path.join(root, file), 'utf8'), {
    transforms: ['jsx', 'imports'],
    production: true
  }).code;
  source = source.replace(/require\((['"])([^'"]+)\1\)/g, (original, q, name) => {
    if (!name.startsWith('.')) return original;
    const stub = path.posix.basename(name);
    if (stubs[stub]) {
      modules.set(stub, stubs[stub]);
      return 'require(' + JSON.stringify(stub) + ')';
    }
    let mod = path.posix.join(path.posix.dirname(file), name);
    mod = [mod, mod + '.js', mod + '.jsx'].find(p => fs.existsSync(path.join(root, p)));
    if (!mod) throw Error('Missing module ' + name);
    pack(mod);
    return 'require(' + JSON.stringify(mod) + ')';
  });
  modules.set(file, source);
}
const entry = 'src/components/BankReviewTab.jsx';
pack(entry);
const script = 'const modules={' + [...modules].map(([name, js]) => JSON.stringify(name) + ':function(module,exports,require){' + js + '\n}').join(',') + '};const cache={};function require(n){if(n==="react")return React;if(!cache[n]){const m={exports:{}};cache[n]=m;modules[n](m,m.exports,require)}return cache[n].exports;}' + 'const message=text=>document.getElementById("msg").textContent=text;window.confirm=()=>true;ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(require(' + JSON.stringify(entry) + ').default,' + JSON.stringify({
  isSuperAdmin: true,
  userProfile: {
    id: actor,
    role: 'super_admin'
  },
  deepLink: {
    txnId: tx
  }
}).slice(0, -1) + ',toast:{info:message,warn:message,error:message,success:message}}));';
const staticAssets = {
  '/': ['text/html; charset=utf-8', '<!doctype html><div id="app"></div><aside id="msg"></aside><script src="/react.js"></script><script src="/dom.js"></script><script src="/app.js"></script>'],
  '/react.js': ['application/javascript', fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')), 'umd/react.development.js'))],
  '/dom.js': ['application/javascript', fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.development.js'))],
  '/app.js': ['application/javascript', script]
};
const pg = await PGlite.create();
const requests = [],
  errors = [];
let outcome = 'normal',
  browser,
  socket,
  server;
async function rows(table) {
  const allowed = ['bank_transactions', 'accounting_customers', 'accounting_invoice_payments', 'bank_transaction_splits', 'customer_credits', 'unapplied_deposits'];
  if (table === 'wave_business_registry') return [{
    wave_business_id: 'A',
    label: 'Test company'
  }];
  if (table === 'users') return [{
    id: actor,
    role: 'super_admin'
  }];
  if (!allowed.includes(table)) return [];
  const data = (await pg.query('select * from public.' + table)).rows;
  return data.map(r => table === 'bank_transactions' ? {
    ...r,
    name: 'Synthetic deposit',
    accounting_customer_id: customer
  } : table === 'accounting_customers' ? {
    ...r,
    company_name: 'Synthetic customer'
  } : r);
}
const db = {
  from(table) {
    const builder = {};
    for (const key of ['select', 'eq', 'or', 'limit']) builder[key] = () => builder;
    builder.maybeSingle = async () => ({
      data: (await rows(table))[0]
    });
    builder.then = (resolve, reject) => rows(table).then(data => resolve({
      data
    }), reject);
    return builder;
  },
  async rpc(name, args) {
    assert.equal(name, 'hub_remainder_to_credit');
    try {
      const query = await pg.query('select hub_remainder_to_credit($1,$2,$3,$4,$5,$6,$7,$8) r', [args.p_request, args.p_actor, args.p_tx, args.p_customer, args.p_amount, args.p_account, args.p_floor, args.p_check_only]);
      return {
        data: query.rows[0].r
      };
    } catch (e) {
      return {
        error: {
          message: e.message,
          code: e.code
        }
      };
    }
  }
};
async function handle(req, res) {
  const url = req.url.split('?')[0];
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
  if (staticAssets[url]) {
    res.setHeader('Content-Type', staticAssets[url][0]);
    return res.end(staticAssets[url][1]);
  }
  res.setHeader('Content-Type', 'application/json');
  if (url.startsWith('/tables/')) return res.end(JSON.stringify({
    data: await rows(url.slice(8))
  }));
  if (url === '/api/accounting/bank-write') {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    assert.equal(body.action, 'remainder_to_credit');
    requests.push(body);
    if (outcome === 'drop-before') {
      outcome = 'normal';
      res.statusCode = 504;
      return res.end('Gateway response unavailable');
    }
    const result = await requestRemainderCredit(db, actor, body, {
      isSuperAdmin: true
    });
    if (outcome === 'drop-after') {
      outcome = 'normal';
      return res.end('{"ok":');
    } // truncated confirmed reply
    res.statusCode = result.status;
    return res.end(JSON.stringify(result.body));
  }
  return res.end(JSON.stringify({
    ok: true,
    data: [],
    categories: []
  }));
}
async function startBrowser(url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'credit-browser-'));
  const exe = process.env.BROWSER_EXE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  browser = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank'], {
    windowsHide: true,
    stdio: 'ignore'
  });
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let tries = 0; !fs.existsSync(portFile) && tries < 100; tries++) await delay(120);
  if (!fs.existsSync(portFile)) throw Error('The synthetic browser did not start. Set BROWSER_EXE to an installed Chromium binary.');
  const port = fs.readFileSync(portFile, 'utf8').split(/\s/)[0];
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => {
    socket.onopen = r;
    socket.onerror = j;
  });
  let sequence = 0;
  const pending = new Map();
  socket.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    const callback = pending.get(m.id);
    if (callback) {
      pending.delete(m.id);
      m.error ? callback.reject(m.error) : callback.resolve(m.result);
    }
  };
  function cmd(method, params = {}) {
    return new Promise((resolve, reject) => {
      pending.set(++sequence, {
        resolve,
        reject
      });
      socket.send(JSON.stringify({
        id: sequence,
        method,
        params
      }));
    });
  }
  await cmd('Runtime.enable');
  await cmd('Page.navigate', {
    url
  });
  async function evaluate(expression) {
    const r = await cmd('Runtime.evaluate', {
      expression,
      returnByValue: true
    });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  return {
    evaluate,
    navigate: () => cmd('Page.navigate', {
      url
    }),
    close: () => cmd('Browser.close')
  };
}
try {
  await pg.exec(setup);
  await pg.exec(installer);
  await pg.query("update unapplied_deposits set wave_business_id='previous company'");
  server = http.createServer((req, res) => handle(req, res).catch(e => {
    errors.push(e.message);
    res.statusCode = 500;
    res.end();
  }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const driver = await startBrowser('http://127.0.0.1:' + server.address().port + '/');
  const button = t => 'Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()===' + JSON.stringify(t) + ')';
  const message = t => 'document.querySelector("#msg")?.textContent.includes(' + JSON.stringify(t) + ')';
  async function wait(expression) {
    for (let i = 0; i < 60; i++) {
      if (await driver.evaluate('!!(' + expression + ')')) return;
      await delay(150);
    }
    throw Error('Missing: ' + expression + '; ' + (await driver.evaluate('document.body.innerText')).slice(-1000) + '; ' + errors.join(';'));
  }
  async function click(t) {
    await wait(button(t) + ' && !' + button(t) + '.disabled');
    await driver.evaluate(button(t) + '.click()');
  }
  async function input(value) {
    await wait('document.querySelector("input[placeholder=Amount]")');
    await driver.evaluate('var field=document.querySelector("input[placeholder=Amount]"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,' + JSON.stringify(value) + '); field.dispatchEvent(new Event("input",{bubbles:true}));');
  }
  // A restamped deposit has $10 genuinely free. Its $25 parked under the former
  // company remains allocated and is absent from Bank Review's credit offer.
  await wait('document.querySelector("input[placeholder=Amount]")?.value==="10"');
  await input('10.01');await click('Move to customer credit');await wait(message('exact cents available'));
  assert.equal(requests.length,0);
  await pg.query("update unapplied_deposits set wave_business_id='A'");
  await driver.navigate();
  await wait('document.querySelector("input[placeholder=Amount]")?.value==="35"');

  // Withhold new submissions when a previous instruction cannot be read.
  await input('3');
  await driver.evaluate('window.originalGet=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(String(k).startsWith("bank-credit-request:"))throw Error("fixture read unavailable");return originalGet.call(this,k)};');
  await input('3.01');
  await wait('document.body.innerText.includes("Browser storage is unavailable")');
  assert.equal(await driver.evaluate('!!(' + button('Move to customer credit') + ')'), false);
  assert.equal(requests.length, 0);
  await driver.navigate();
  // Failure to retain an instruction cannot dispatch a financial operation.
  await input('0.01');
  await driver.evaluate('window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw Error("fixture storage unavailable")}');
  await click('Move to customer credit');
  await wait(message('could not be retained'));
  assert.equal(requests.length, 0);
  await driver.evaluate('Storage.prototype.setItem=window.originalSet');
  outcome = 'drop-after';
  await click('Move to customer credit');
  await wait(message('unconfirmed'));
  const first = requests[0];
  assert.equal(first.amount, 0.01);
  assert.equal((await rows('customer_credits')).length, 1);
  await driver.navigate();
  await click('Check request');
  await wait(message('0.01 was recorded'));
  assert.equal(requests[1].request_id, first.request_id);
  assert.equal(requests[1].check_only, true);
  assert.equal((await rows('customer_credits')).length, 1);
  outcome = 'drop-before';
  await input('1.00');
  await click('Move to customer credit');
  await wait(message('unconfirmed'));
  await click('Check request');
  await wait(message('No completed credit'));
  await click('Retry same request');
  await wait(message('1.00 was recorded'));
  assert.equal(new Set(requests.slice(2).map(r => r.request_id)).size, 1);
  assert.equal((await rows('customer_credits')).length, 2);
  await input('10.00');
  await driver.evaluate('window.originalRemove=Storage.prototype.removeItem;Storage.prototype.removeItem=function(){throw Error("fixture clear unavailable")}');
  await click('Move to customer credit');
  await wait(message('10.00 was recorded'));
  await wait(message('could not clear'));
  await driver.evaluate('Storage.prototype.removeItem=window.originalRemove');
  await click('Check request');
  await wait('!(' + button('Check request') + ')');
  await wait(message('10.00 was recorded'));
  assert.equal((await rows('customer_credits')).length, 3);
  assert.equal((await pg.query("select sum(amount)::text amount from unapplied_deposits where status='open'")).rows[0].amount, '23.99');
  outcome = 'drop-after';
  await input('23.99');
  await click('Move to customer credit');
  await wait(message('unconfirmed'));
  assert.equal(Number((await pg.query("select count(*) n from unapplied_deposits where status='open'")).rows[0].n), 0);
  await driver.navigate();
  await click('Check request');
  await wait(message('23.99 was recorded'));
  assert.equal((await rows('customer_credits')).length, 4);
  assert.equal(requests.at(-1).request_id, requests.at(-2).request_id);
  assert.equal(requests.at(-1).check_only, true);
  assert.deepEqual(errors, []);
  console.log('PASS Bank Review browser with the actual credit handler and local PostgreSQL: one-cent and full-remainder credits, lost replies before and after commit, zero-balance reload, status and retry, storage read/write/cleanup failures and exact parked change.');
  await driver.close().catch(() => {});
} finally {
  socket?.close();
  browser?.kill();
  server?.closeAllConnections();
  server?.close();
  await pg.close();
}
