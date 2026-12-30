// Ask the Hub — the question-and-look-up loop (Max 30 Dec 2026). The assistant asks for look-ups, the server runs them (ask-usa-server.js),
// several rounds, until it can answer. It never gets a tool that changes anything.
//  • the whole conversation is only ever added to: system, tools and earlier messages stay exactly as sent (the newest models refuse an
//    edited history), and an assistant turn goes back complete;
//  • one failed model → the next in the chain, with the same conversation; there is a time limit, after it the assistant must answer with
//    what it has;
//  • every figure in the answer must stand in a record that was read, in the question or in the lists it was given. A figure that does
//    not is sent back once to be corrected; if it stays, the answer says so.
// The caller gives fetchImpl, so this is tested without a network. SWC-safe: var + string concatenation.
import { TOOLS, stepWords, strangeNumbers } from './ask-usa-tools';

export var ASK_MODELS = ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-4-6'];
export var MAX_ROUNDS = 9; var MAX_TOKENS = 12000; var MAX_RESULT = 60000;
var API = 'https://api.anthropic.com/v1/messages';

export function modelsFrom(env) { var t = String((env && env.ASK_MODEL_CHAIN) || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); return t.length ? t : ASK_MODELS; }
function newest(model) { return /^claude-opus-5(-|$)/.test(model); }

// is this really what the tool asks for? → '' or what is wrong
export function badInput(name, input) {
  var t = TOOLS.filter(function (x) { return x.name === name; })[0]; if (!t) { return 'There is no tool named ' + String(name).slice(0, 40) + '.'; }
  if (!input || typeof input !== 'object' || Array.isArray(input)) { return 'The input must be an object.'; }
  var s = t.input_schema; var miss = s.required.filter(function (k) { return input[k] === undefined || input[k] === null || String(input[k]).trim() === ''; }); if (miss.length) { return 'Missing: ' + miss.join(', ') + '.'; }
  var wrong = Object.keys(input).filter(function (k) {
    var p = s.properties[k]; var v = input[k]; if (!p) { return true; } if (v === null || v === undefined) { return false; }
    if (p.enum) { return p.enum.indexOf(v) < 0; } if (p.type === 'string') { return typeof v !== 'string' || v.length > 300 || (p.description === 'YYYY-MM-DD' && v !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(v)); }
    if (p.type === 'integer' || p.type === 'number') { return typeof v !== 'number' || !isFinite(v); } return p.type === 'boolean' ? typeof v !== 'boolean' : false;
  });
  return wrong.length ? 'Not usable: ' + wrong.join(', ').slice(0, 120) + '.' : '';
}
// what goes back of an assistant turn: everything, except when a second model took over in the middle (then what the first one had begun
// — its thinking and its tool calls — is left out, as the API asks)
export function echoOf(content) {
  var list = Array.isArray(content) ? content : []; var at = -1; list.forEach(function (b, i) { if (b && b.type === 'fallback') { at = i; } });
  return at < 0 ? list : list.filter(function (b, i) { return i >= at || b.type === 'text' || b.type === 'fallback'; });
}
export function textOf(content) { return echoOf(content).filter(function (b) { return b && b.type === 'text' && b.text; }).map(function (b) { return b.text; }).join('\n').trim(); }
function withMark(messages) { // the cache mark sits on the last block of the last message; the messages themselves are not touched
  var last = messages[messages.length - 1]; var blocks = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content; if (!blocks.length || last.role !== 'user') { return messages; }
  var end = Object.assign({}, blocks[blocks.length - 1], { cache_control: { type: 'ephemeral' } }); return messages.slice(0, -1).concat([{ role: 'user', content: blocks.slice(0, -1).concat([end]) }]);
}

// o = { system, messages, tools (only those this person can use), run(name, input) → { content, is_error }, apiKey, fetchImpl, models, onStep(text), budgetMs, clock() }
// → { ok, text, model, rounds, calls: [{ name, input, is_error }], unproven: [numbers], errors: [text] }
export async function runAskLoop(o) {
  var clock = o.clock || Date.now; var start = clock(); var budget = o.budgetMs || 200000; var models = (o.models || ASK_MODELS).slice(); var at = 0;
  var system = [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }]; var messages = o.messages.slice(); var evidence = o.system + '\n' + o.messages.map(function (m) { return typeof m.content === 'string' ? m.content : ''; }).join('\n');
  var tools = o.tools || TOOLS; var out = { ok: false, text: '', model: '', rounds: 0, calls: [], unproven: [], errors: [] }; var said = {}; var corrected = false;
  function step(t) { if (o.onStep && !said[t]) { said[t] = true; try { o.onStep(t); } catch (e) { /* showing the progress never stops the answer */ } } }
  async function send(mayLookUp) {
    while (at < models.length) {
      var left = start + budget - clock(); if (left < 5000) { out.errors.push('The time for this question was used up.'); return null; }
      var model = models[at]; var body = { model: model, max_tokens: MAX_TOKENS, system: system, messages: withMark(messages), output_config: { effort: 'medium' } };
      if (tools.length) { body.tools = tools; if (!mayLookUp) { body.tool_choice = { type: 'none' }; } } if (newest(model)) { body.fallbacks = 'default'; }
      var ctl = new AbortController(); var timer = setTimeout(function () { ctl.abort(); }, Math.min(left, 110000));
      try {
        var r = await o.fetchImpl(API, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', 'x-api-key': o.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'server-side-fallback-2026-07-01' }, body: JSON.stringify(body) });
        if (r.ok) { var d = await r.json(); clearTimeout(timer); if (d.stop_reason === 'refusal') { out.errors.push('The model ' + model + ' declined to answer.'); } else { out.model = d.model || model; return d; } }
        else { var why = ''; try { why = await r.text(); } catch (eT) { why = ''; } out.errors.push('HTTP ' + r.status + ' on ' + model + ': ' + why.substring(0, 500)); console.warn('[ask] model ' + model + ' failed (' + r.status + '): ' + why.substring(0, 1000)); }
      } catch (e) { out.errors.push((e && e.name === 'AbortError' ? 'No answer in time from ' : 'Could not reach ') + model + '.'); console.warn('[ask] model ' + model + ' threw: ' + (e && e.message)); }
      clearTimeout(timer); at++;
    }
    return null;
  }
  while (true) {
    var mayLook = out.rounds < MAX_ROUNDS && clock() - start < budget * 0.65; var d = await send(mayLook); if (!d) { return out; }
    var content = echoOf(d.content); var asks = d.stop_reason === 'tool_use' ? content.filter(function (b) { return b.type === 'tool_use'; }) : [];
    if (asks.length && mayLook) {
      out.rounds++; messages.push({ role: 'assistant', content: content }); asks.forEach(function (b) { step(stepWords(b.name, b.input)); });
      var results = await Promise.all(asks.map(async function (b) {
        var bad = badInput(b.name, b.input); var res = bad ? { content: JSON.stringify({ error: bad }), is_error: true } : await o.run(b.name, b.input); out.calls.push({ name: b.name, input: b.input, is_error: res.is_error === true });
        var text = String(res.content); if (text.length > MAX_RESULT) { text = JSON.stringify({ error: 'The answer of this look-up is too long. Ask for fewer rows or a shorter period.' }); res = { is_error: true }; }
        evidence += '\n' + text; var one = { type: 'tool_result', tool_use_id: b.id, content: text }; if (res.is_error) { one.is_error = true; } return one;
      }));
      messages.push({ role: 'user', content: results }); continue;
    }
    var text = textOf(d.content); if (!text) { out.errors.push('The assistant gave no answer (' + (d.stop_reason || 'empty') + ').'); return out; }
    var strange = out.calls.length ? strangeNumbers(text, evidence) : [];
    if (strange.length && !corrected && clock() - start < budget * 0.8) {
      corrected = true; step('Checking the figures against the records'); messages.push({ role: 'assistant', content: content });
      messages.push({ role: 'user', content: '[Automatic check by the Hub, not from the person] These figures stand in no record you read: ' + strange.slice(0, 12).join(', ') + '. Write the complete answer again, as if it were the first time. Use only figures that stand in the records, exactly as they stand there. If a sum or a difference is needed and no look-up gave it, look it up or leave it out. Do not mention this check.' });
      continue;
    }
    out.ok = true; out.text = text + (d.stop_reason === 'max_tokens' ? '\n\n(The answer was cut off here because it became too long.)' : ''); out.unproven = strange; return out;
  }
}
