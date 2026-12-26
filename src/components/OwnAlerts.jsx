'use client';
// v55.83-AIP — "Your own alerts", the first box of Alerts & messages (left menu → Set-up; only the owner's own sign-in). Max 23 Dec
// 2026: "I should be able to create alerts and messages myself. The rules." The form reads as one sentence from top to bottom: when
// this happens, and this is still not done, wait so long, send it to these people, and when nobody opens it, to these.
// The rules are in lib/own-alerts.js; the server checks everything again. Before Save the form shows what the alert would send now.
import React, { useEffect, useRef, useState } from 'react';
import { C, SANS, LBL, Block, Btn, Err, BOX, H2, SUB, ARL, Chip, Add } from './alerts-ui';
import { WHENS, NOTS, DAYS, OWN_HOURS, OWN_WORDS_MAX, OWN_OLD_MAX, whenRow, hourWords, nth, ownWords, sameClock, newOwnKey, checkOwn, checkOwnRule } from '../lib/own-alerts';

var FIELD = { background: '#000000', color: C.text, border: '1px solid ' + C.sub, borderRadius: 2, minHeight: 42, padding: '0 10px', font: '600 14.5px ' + SANS, maxWidth: '100%' };
var LINK = { background: 'transparent', color: C.gold, border: 0, padding: '6px 14px 6px 0', minHeight: 32, font: '600 13px ' + SANS, textDecoration: 'underline', cursor: 'pointer' };
var SMALL = { font: '400 13px/1.5 ' + SANS, color: C.sub };
var ROW = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };
var SEES = { queue: 'the order queue', boxes: 'the T&E and the orange boxes', te: 'the 7512 T&E' };

function Pick({ mark, label, value, onPick, list }) {
  return <select data-oa={mark} aria-label={label} value={String(value)} onChange={function (e) { onPick(e.target.value); }} style={FIELD}>{list.map(function (o) { return <option key={o[0]} value={String(o[0])} style={{ background: '#000000', color: '#ffffff' }}>{o[1]}</option>; })}</select>;
}
function Num({ mark, label, value, onType }) {
  return <input data-oa={mark} aria-label={label} inputMode="numeric" value={value} onChange={function (e) { onType(e.target.value.replace(/[^0-9]/g, '').substring(0, 3)); }} style={Object.assign({}, FIELD, { width: 74, textAlign: 'center', fontWeight: 700 })} />;
}
function Step({ n, title, note, children }) {
  return <div data-oa="step" style={{ marginTop: 16 }}><div style={Object.assign({}, LBL, { color: C.gold, fontSize: 12, marginBottom: 6 })}>{n} · {title}</div>{children}{note ? <div style={Object.assign({}, SMALL, { marginTop: 5 })}>{note}</div> : null}</div>;
}
function Tick({ mark, on, onChange, children }) {
  return <label style={{ display: 'flex', gap: 9, alignItems: 'center', marginTop: 4, font: '500 14px/1.45 ' + SANS, color: C.body, cursor: 'pointer' }}><input type="checkbox" data-oa={mark} checked={!!on} onChange={function (e) { onChange(e.target.checked); }} style={{ width: 20, height: 20, margin: 0, accentColor: C.gold, flex: '0 0 auto' }} /><span>{children}</span></label>;
}

// what the form starts with, and what it sends: hours are typed as text, so they are turned into numbers here
var FIRST = { when: 'load_date', not: 'in_process', hours: '12', sooner: true, sunday: false, pass: '2', words: '', hour: 9, day: 1, date: '', people: [], next: [] };
export function toForm(r) { return Object.assign({}, FIRST, r.rule, { hours: String(r.rule.hours === undefined ? 12 : r.rule.hours), pass: String(r.rule.pass), sooner: r.rule.sooner === true, sunday: r.rule.sunday === true, people: r.people, next: r.next }); }
export function toRule(f) {
  var w = whenRow(f.when) || {}; var r = { when: f.when, pass: f.pass === '' ? NaN : Number(f.pass), words: f.words };
  if (w.group === 'time') { r.hour = Number(f.hour); if (f.when === 'weekly' || f.when === 'monthly') { r.day = Number(f.day); } if (f.when === 'once') { r.date = f.date; } return r; }
  r.not = f.not; r.hours = f.hours === '' ? NaN : Number(f.hours); r.sunday = f.sunday === true;
  if (f.when === 'load_date') { r.sooner = f.sooner === true; }
  return r;
}
// The orders or bills an alert finds right now, by name.
function Found({ now, when, words }) {
  return <span><b style={{ color: C.gold }}>{words}</b> {now.list.map(function (x, i) { return <React.Fragment key={i}>{i ? ', ' : ''}<a href={x.url} target="_blank" rel="noreferrer" style={{ color: C.text, fontWeight: 600 }}>{x.label}</a> <span style={{ color: C.sub }}>(since {when(x.by)})</span></React.Fragment>; })}{now.n > now.list.length ? ' and ' + (now.n - now.list.length) + ' more' : ''}.</span>;
}

function Form({ start, view, go, nameOf, when, busy, error, onSave, onClose }) {
  var [f, setF] = useState(start.form);
  var [tried, setTried] = useState(null);   // null | 'busy' | { error } | { now, blind }
  var [old, setOld] = useState(false);
  var [own, setOwn] = useState('');         // what is wrong, before it is sent
  var asked = useRef(0);
  var w = whenRow(f.when); var time = w.group === 'time';
  var set = function (c) { setOwn(''); setF(function (o) { return Object.assign({}, o, c); }); };
  var rule = toRule(f); var may = view.may[w.needs] || [];
  var pick = function (has) { return view.people.filter(function (p) { return may.indexOf(p.id) !== -1 && has.indexOf(p.id) === -1; }); };
  var drop = function (l, id) { return l.filter(function (x) { return x !== id; }); };
  var chips = function (key, mark) { return f[key].map(function (id) { return <Chip key={id} mark={mark} name={nameOf(id)} bad={may.indexOf(id) === -1} onOff={function () { var c = {}; c[key] = drop(f[key], id); set(c); }} />; }); };
  var cannot = f.people.concat(f.next).filter(function (id) { return may.indexOf(id) === -1; });
  var starts = !(start.on && start.rule && sameClock(start.rule, rule)); // switched on now, or it asks something else or waits another time now
  // what it would find: asked again a moment after the last change of the question, never while a number is half typed
  var ask = time || checkOwnRule(Object.assign({}, rule, { words: '' })).error ? '' : JSON.stringify([rule.when, rule.not, rule.hours, rule.sunday, rule.sooner]);
  useEffect(function () {
    var mine = ++asked.current; setOld(false);
    if (!ask) { setTried(null); return undefined; }
    setTried('busy');
    var t = setTimeout(function () { go({ action: 'own_try', alert: start.alert, rule: Object.assign({}, rule, { words: '' }) }).then(function (j) { if (mine === asked.current) { setTried(j.ok ? j : { error: j.error }); } }); }, 700);
    return function () { clearTimeout(t); asked.current++; };
  }, [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  var got = tried && tried.now ? tried : null; var n = got ? got.now.n : 0; var left = got ? n - (got.now.rang || 0) : 0; // left = did not ring yet
  function save(on) {
    var c = { alert: start.alert, key: start.key, was: start.version, on: on, away: false, rule: Object.assign({}, rule, on && starts && old && left > 0 && left <= OWN_OLD_MAX ? { old: true } : {}), people: f.people, next: f.next, look: got ? got.look : view.look };
    var bad = checkOwn(c);
    if (!bad.ok) { setOwn(bad.error); return; }
    onSave(c);
  }
  return (
    <div data-oa="form" style={{ border: '1px solid ' + C.gold, borderRadius: 2, padding: '14px 16px', marginTop: 14 }}>
      <h3 style={{ font: '700 16.5px/1.3 ' + SANS, color: C.text, margin: 0 }}>{start.alert ? 'Change this alert' : 'New alert'}</h3>
      <p style={SUB}>Fill it in from top to bottom.</p>
      <Step n={1} title="When">
        <Pick mark="when" label="When" value={f.when} list={WHENS.map(function (x) { return [x.key, x.name]; })} onPick={function (v) { var x = whenRow(v); set(Object.assign({ when: v }, x.not ? { not: x.not[0] } : {})); }} />
      </Step>
      {time ? (
        <Step n={2} title="At what time" note={f.when === 'monthly' ? 'When that day is a Sunday, it comes on Monday.' : 'Eastern time.'}>
          <div style={ROW}>
            {f.when === 'weekly' ? <Pick mark="day" label="Day of the week" value={f.day} list={DAYS.map(function (d, i) { return [i, d]; })} onPick={function (v) { set({ day: Number(v) }); }} /> : null}
            {f.when === 'monthly' ? <Pick mark="day" label="Day of the month" value={f.day} list={Array.from({ length: 28 }, function (x, i) { return [i + 1, 'the ' + nth(i + 1)]; })} onPick={function (v) { set({ day: Number(v) }); }} /> : null}
            {f.when === 'once' ? <input type="date" data-oa="date" aria-label="Date" value={f.date} onChange={function (e) { set({ date: e.target.value }); }} style={Object.assign({}, FIELD, { colorScheme: 'dark' })} /> : null}
            <Pick mark="hour" label="Hour" value={f.hour} list={OWN_HOURS.map(function (h) { return [h, hourWords(h)]; })} onPick={function (v) { set({ hour: Number(v) }); }} />
          </div>
        </Step>
      ) : (
        <div>
          <Step n={2} title="And this is still not done" note={(NOTS[f.not] || {}).note}>
            <Pick mark="not" label="Still not done" value={f.not} list={w.not.map(function (k) { return [k, NOTS[k].name]; })} onPick={function (v) { set({ not: v }); }} />
          </Step>
          <Step n={3} title="How long to wait">
            <div style={ROW}><Num mark="hours" label="Hours to wait" value={f.hours} onType={function (v) { set({ hours: v }); }} /><span style={{ font: '600 14.5px ' + SANS }}>hours {w.wait}</span></div>
            {f.when === 'load_date' ? <Tick mark="sooner" on={f.sooner} onChange={function (v) { set({ sooner: v }); }}>Or at the loading hour, if that comes first</Tick> : null}
            <Tick mark="sunday" on={f.sunday} onChange={function (v) { set({ sunday: v }); }}>Sundays count too</Tick>
          </Step>
        </div>
      )}
      <Step n={time ? 3 : 4} title="Send it to"><div style={ROW}>{chips('people', 'form-who')}<Add mark="form-add-who" people={pick(f.people.concat(f.next))} onPick={function (id) { set({ people: f.people.concat([id]) }); }} /></div></Step>
      <Step n={time ? 4 : 5} title="If nobody opens it">
        <div style={ROW}><span style={{ font: '600 14.5px ' + SANS }}>after</span><Num mark="pass" label="Hours before the next person" value={f.pass} onType={function (v) { set({ pass: v }); }} /><span style={{ font: '600 14.5px ' + SANS }}>hours, send it to</span>{f.next.length ? chips('next', 'form-next') : <Chip mark="form-nobody" name="nobody" />}<Add mark="form-add-next" people={pick(f.people.concat(f.next))} onPick={function (id) { set({ next: f.next.concat([id]) }); }} /></div>
      </Step>
      {cannot.length ? <div data-oa="form-cannot" style={{ font: '600 13px/1.45 ' + SANS, color: C.red, marginTop: 8 }}>{cannot.map(nameOf).join(', ')} cannot open {w.needs === 'bills' ? 'bills' : 'orders'} in the Hub, so the alert would lead nowhere. Take the name off, or give access first.</div> : null}
      <Step n={time ? 5 : 6} title={time ? 'What the reminder says' : 'Your own words (you can leave this empty)'} note="They read your words in the Hub. The phone itself does not show them, because anybody can see a locked screen.">
        <textarea data-oa="words" aria-label="Your own words" dir="auto" rows={2} maxLength={OWN_WORDS_MAX} value={f.words} onChange={function (e) { set({ words: e.target.value }); }} style={Object.assign({}, FIELD, { width: '100%', padding: '9px 11px', font: '500 14.5px/1.45 ' + SANS, resize: 'vertical' })} />
      </Step>
      {ask ? (
        <div data-oa="try" style={{ border: '1px solid ' + C.gold, borderRadius: 2, padding: '11px 13px', marginTop: 16, font: '500 14px/1.55 ' + SANS, color: C.body }}>
          {tried === 'busy' ? 'Looking at the orders…' : null}
          {tried && tried.error ? tried.error : null}
          {got && got.blind ? <span><b style={{ color: C.amber }}>It cannot find anything yet.</b> The Warehouse does not tell the Hub about {SEES[rule.not]}. You can save it now; it starts by itself when the Warehouse sends it.</span> : null}
          {got && !got.blind && !n ? <span><b style={{ color: C.green }}>Nothing is late right now.</b> It sends the next one that is.</span> : null}
          {got && !got.blind && n ? <span><Found now={got.now} when={when} words={'Late right now: ' + n + '.'} />{starts ? <span style={{ display: 'block', marginTop: 6 }}>{n === 1 ? 'It goes out in a list, today and every morning until it is done.' : 'They go out together in one list, today and every morning until they are done.'}{left < n ? (left ? ' ' + (n - left) + ' of them rang already.' : n === 1 ? ' It rang already.' : ' They rang already.') : ''}</span> : null}{starts && left && left <= OWN_OLD_MAX ? <Tick mark="old" on={old} onChange={setOld}>{left === 1 ? (left < n ? 'Also ring for the other one alone, now' : 'Also ring for this one alone, now') : 'Also ring for each of the ' + left + ' alone, now'}</Tick> : null}</span> : null}
        </div>
      ) : null}
      <Err text={own || error} />
      <div style={Object.assign({}, ROW, { marginTop: 16 })}>
        {start.on ? <Btn mark="own-save" on disabled={busy} onClick={function () { save(true); }}>Save</Btn> : <Btn mark="own-save-on" on disabled={busy} onClick={function () { save(true); }}>Save and switch ON</Btn>}
        {start.on ? null : <Btn mark="own-save-off" disabled={busy} onClick={function () { save(false); }}>Save, keep it OFF</Btn>}
        <Btn mark="own-cancel" disabled={busy} onClick={onClose}>Cancel</Btn>
      </div>
    </div>
  );
}

// One alert in the list.
function Item({ r, view, nameOf, when, busy, error, asking, onSwitch, onAnswer, onChange, onAway }) {
  var w = ownWords(r.rule); var time = whenRow(r.rule.when).group === 'time'; var blind = view.blind.indexOf(r.rule.not) !== -1; var n = r.now ? r.now.n : 0; var left = n - ((r.now && r.now.rang) || 0); var held = (r.now && r.now.held) || 0;
  var names = function (l, mark) { return l.map(function (id) { return <Chip key={id} mark={mark} name={nameOf(id)} bad={r.cannot.indexOf(id) !== -1} />; }); };
  return (
    <div data-oa="own" data-alert={r.alert} data-on={r.on ? '1' : '0'} style={{ borderTop: '1px solid ' + C.line, padding: '13px 0' }}>
      <div data-am="grid">
        <div>
          <div dir="auto" style={{ font: '700 14.5px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{w.title}</div>
          <div style={Object.assign({}, SMALL, { marginTop: 2 })}>{w.under}</div>
          {!time && r.rule.words ? <div dir="auto" data-oa="own-words" style={Object.assign({}, SMALL, { color: C.body, marginTop: 2, overflowWrap: 'anywhere' })}>“{r.rule.words}”</div> : null}
        </div>
        <div><div data-am="small" style={Object.assign({}, LBL, { color: C.gold, marginBottom: 4 })}>It goes to</div><div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{names(r.people, 'own-who')}</div></div>
        <div><div style={Object.assign({}, SMALL, { marginBottom: 4 })}>{r.next.length ? 'Not opened in ' + r.rule.pass + (r.rule.pass === 1 ? ' hour:' : ' hours:') : <span data-am="small">If nobody opens it</span>}</div><div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{r.next.length ? names(r.next, 'own-next') : <Chip mark="own-nobody" name="nobody" />}</div></div>
        <div>
          <button type="button" data-oa="own-switch" role="switch" aria-checked={r.on} aria-label={w.title} disabled={!!busy} onClick={onSwitch}
            style={Object.assign({}, LBL, { background: r.on ? C.green : C.grey, color: '#000000', border: 0, borderRadius: 2, minHeight: 34, minWidth: 58, padding: '0 12px', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 })}>{r.on ? 'On' : 'Off'}</button>
        </div>
      </div>
      {blind ? <div data-oa="own-blind" style={{ font: '600 13px/1.45 ' + SANS, color: C.amber, marginTop: 8 }}>Waits for the Warehouse: it does not tell the Hub about {SEES[r.rule.not]} yet. {r.on ? 'It starts by itself when it does.' : ''}</div> : null}
      {r.cannot.length ? <div data-oa="own-cannot" style={{ font: '600 13px/1.45 ' + SANS, color: C.red, marginTop: 8 }}>Skipped, because they cannot open this in the Hub any more: {r.cannot.map(nameOf).join(', ')}.</div> : null}
      {!blind && !time && r.now ? <div data-oa="own-now" style={{ font: '400 13px/1.55 ' + SANS, color: C.body, marginTop: 8 }}>{n ? <Found now={r.now} when={when} words={'Late right now: ' + n + '.'} /> : 'Nothing is late right now.'}{held ? <span data-oa="own-held" style={{ color: C.amber }}> {held === 1 ? 'One was' : held + ' were'} not sent alone, because too many came at once. {held === 1 ? 'It is' : 'They are'} in the list of every morning.</span> : null}</div> : null}
      {asking ? (
        <div data-oa="own-ask" style={{ border: '1px solid ' + C.gold, borderRadius: 2, padding: '11px 13px', marginTop: 10, font: '600 14px/1.5 ' + SANS }}>
          {left === 1 ? 'One is late already. It goes out in a list, today and every morning until it is done.' : left + ' are late already. They go out together in one list, today and every morning until they are done.'}
          <div style={Object.assign({}, ROW, { marginTop: 10 })}><Btn mark="own-new-only" on disabled={busy} onClick={function () { onAnswer(false); }}>Switch it ON</Btn>{left <= OWN_OLD_MAX ? <Btn mark="own-with-old" disabled={busy} onClick={function () { onAnswer(true); }}>ON, and ring for {left === 1 ? 'this one' : 'each of the ' + left} alone now</Btn> : null}<Btn mark="own-ask-cancel" disabled={busy} onClick={function () { onAnswer(null); }}>Leave it OFF</Btn></div>
        </div>
      ) : null}
      <Err text={error} />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
        <button type="button" data-oa="own-change" disabled={!!busy} onClick={onChange} style={LINK}>Change</button>
        {r.on ? null : <button type="button" data-oa="own-away" disabled={!!busy} onClick={onAway} style={LINK}>Take it out of the list</button>}
        {r.changed_at ? <span style={{ font: '400 12px/1.45 ' + SANS, color: C.grey }}>Last changed {when(r.changed_at)}</span> : null}
      </div>
    </div>
  );
}

// go = the page's call; take = names for nameOf; turn = Refresh was pressed
export default function OwnAlerts({ go, nameOf, take, when, turn }) {
  var [view, setView] = useState(null); var [error, setError] = useState(''); var [notReady, setNotReady] = useState(false);
  var [form, setForm] = useState(null);          // null = closed
  var [asking, setAsking] = useState('');        // the alert that is being switched on while something is late already
  var [busy, setBusy] = useState(false); var [errs, setErrs] = useState({}); var [saved, setSaved] = useState('');
  var [away, setAway] = useState(false); var [changes, setChanges] = useState(null);
  var alive = useRef(true); var saving = useRef(false);
  useEffect(function () { alive.current = true; return function () { alive.current = false; }; }, []);
  function got(j) { take(j); setView(j); setError(''); setNotReady(false); }
  function load() { return go({ action: 'own' }).then(function (j) { if (!alive.current) { return; } if (j.ok) { got(j); } else { setNotReady(j.not_ready === true); setError(j.not_ready ? '' : j.error || ''); } }); }
  useEffect(function () { setErrs({}); setSaved(''); setChanges(null); setAsking(''); load(); }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps
  // fromForm = the Save of the open form. Anything else (ON, OFF, take out) leaves a half-written form alone.
  function send(c, key, words, fromForm) {
    if (saving.current) { return; }
    saving.current = true; setBusy(true); setErrs({}); setSaved('');
    go(Object.assign({ action: 'own_save' }, c)).then(function (j) {
      saving.current = false; if (!alive.current) { return; }
      setBusy(false);
      if (j.ok) { got(j); if (fromForm) { setForm(null); } setAsking(''); setChanges(null); setSaved(words); return; }
      if (j.saved || (j.stale && c.alert)) { if (fromForm) { setForm(null); } setAsking(''); } // stale: the row shows it as it is now, with the reason
      var e = {}; e[j.saved ? '' : key] = j.error; setErrs(e);
      if (j.stale || j.saved) { load(); }
    });
  }
  function flip(r, on, old) { send({ alert: r.alert, was: r.version, on: on, away: false, rule: Object.assign({}, r.rule, { old: old === true }), people: r.people, next: r.next, look: view.look }, r.alert, on ? 'It is ON.' : 'It is OFF.'); }
  function press(r) { if (r.on) { flip(r, false); return; } if (r.now && r.now.n > (r.now.rang || 0) && view.blind.indexOf(r.rule.not) === -1) { setAsking(r.alert); return; } flip(r, true); }
  function put(r, out) { send({ alert: r.alert, was: r.version, on: false, away: out, rule: Object.assign({}, r.rule, { old: false }), people: r.people, next: r.next }, r.alert, out ? 'It is out of the list. Nothing was deleted: “Show the ones you took out” brings it back.' : 'It is back in the list, and OFF.'); }
  function open(r) { setErrs({}); setSaved(''); setAsking(''); setForm(r ? { alert: r.alert, version: r.version, on: r.on, rule: r.rule, form: toForm(r) } : { alert: '', key: newOwnKey(Math.random), version: 0, on: false, rule: null, form: FIRST }); }
  function showChanges() {
    if (changes) { setChanges(null); return; }
    setChanges('busy'); go({ action: 'own_changes' }).then(function (j) { if (alive.current) { setChanges(j.ok ? { list: j.list } : { error: j.error }); } });
  }
  var rows = view ? view.rows.filter(function (r) { return !r.away; }) : []; var gone = view ? view.rows.filter(function (r) { return r.away; }) : [];
  var formFor = function (key) { return <Form key={form.alert + '/' + form.version} start={form} view={view} go={go} nameOf={nameOf} when={when} busy={busy} error={errs[key]} onSave={function (c) { send(c, key, c.on ? 'Saved, and it is ON.' : 'Saved. It is OFF.', true); }} onClose={function () { setForm(null); setErrs({}); }} />; };
  return (
    <section data-oa="box" style={BOX}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <div>
          <h2 style={H2}>1 · Your own alerts</h2>
          <p style={SUB}>Make an alert yourself: when something happens and something is still not done, it goes to the people you choose.</p>
          <p style={SUB}>Your alerts ring from 8 AM to 8 PM Eastern, once for each order or bill. What is still open comes back in one list every morning until it is done, also what was late before you switched the alert on.</p>
          <p dir="rtl" lang="ar" style={Object.assign({}, ARL, { textAlign: 'left' })}>اعمل التنبيه بنفسك: إيه اللي حصل، وإيه اللي لسه متعملش، ويوصل لمين.</p>
        </div>
        {view && !form ? <Btn mark="own-new" on disabled={busy} onClick={function () { open(null); }}>+ New alert</Btn> : null}
      </div>
      <Err text={error || errs['']} />
      {notReady ? <p data-oa="not-ready" style={SUB}>Your own alerts are not switched on yet: the list for them still has to be made in the database.</p> : null}
      {!view && !error && !notReady ? <p style={SUB}>Loading…</p> : null}
      {saved ? <div data-oa="saved" role="status" style={{ font: '600 13.5px/1.45 ' + SANS, color: C.green, marginTop: 10 }}>{saved}</div> : null}
      {view && form && !form.alert ? formFor('new') : null}
      {view ? (
        <div style={{ marginTop: 14 }}>
          {view.looked !== null && view.looked !== undefined ? <p data-oa="looked" style={Object.assign({}, SUB, { color: C.amber, marginBottom: 8 })}>{view.looked ? 'The Hub last saw the orders ' + when(view.looked) + '.' : 'The Hub has not looked at the orders yet.'} No order alert goes out until it sees them again.</p> : null}
          {view.unread ? <p data-oa="unread" style={Object.assign({}, SUB, { color: C.amber, marginBottom: 8 })}>Not everything could be read right now, so what is late may be missing here. Your alerts are not changed.</p> : null}
          {rows.length ? <div data-am="grid" data-head="1" style={{ paddingBottom: 8 }}>{['When this happens', 'It goes to', 'If nobody opens it', 'Alert'].map(function (h) { return <div key={h} style={Object.assign({}, LBL, { color: C.gold })}>{h}</div>; })}</div> : form ? null : <p data-oa="none" style={SUB}>You have no alert of your own yet. Press + New alert.</p>}
          {rows.map(function (r) {
            return form && form.alert === r.alert ? <div key={r.alert} style={{ paddingBottom: 14 }}>{formFor(r.alert)}</div>
              : <Item key={r.alert} r={r} view={view} nameOf={nameOf} when={when} busy={busy} error={errs[r.alert]} asking={asking === r.alert} onSwitch={function () { press(r); }} onAnswer={function (old) { if (old === null) { setAsking(''); } else { flip(r, true, old); } }} onChange={function () { open(r); }} onAway={function () { put(r, true); }} />;
          })}
          <div style={Object.assign({}, ROW, { borderTop: '1px solid ' + C.line, paddingTop: 12 })}>
            {view.rows.length ? <Btn small mark="own-changes" onClick={showChanges}>{changes ? 'Hide the changes' : 'Show the changes'}</Btn> : null}
            {gone.length ? <Btn small mark="own-gone" onClick={function () { setAway(!away); }}>{away ? 'Hide the ones you took out' : 'Show the ones you took out (' + gone.length + ')'}</Btn> : null}
          </div>
          {away ? gone.map(function (r) { return <div key={r.alert} data-oa="gone" style={{ borderTop: '1px solid ' + C.line, padding: '9px 0', marginTop: 9, font: '400 13px/1.5 ' + SANS, color: C.body }}><b dir="auto" style={{ color: C.text }}>{ownWords(r.rule).title}</b> · {ownWords(r.rule).under} <button type="button" data-oa="own-back" disabled={busy} onClick={function () { put(r, false); }} style={LINK}>Put it back in the list</button><Err text={errs[r.alert]} /></div>; }) : null}
          {changes === 'busy' ? <p style={SUB}>Loading…</p> : null}
          {changes && changes.error ? <Err text={changes.error} /> : null}
          {changes && changes.list ? <div data-oa="own-changes-list" style={{ marginTop: 8 }}>{changes.list.map(function (c) { return <div key={c.id} data-oa="own-changed" style={{ borderTop: '1px solid ' + C.line, padding: '8px 0', font: '400 13px/1.5 ' + SANS, color: C.body, overflowWrap: 'anywhere' }}><b dir="auto" style={{ color: C.text }}>{c.title}</b>: {c.words}<span style={{ color: C.sub }}> · {c.by} · {when(c.at)}</span></div>; })}</div> : null}
        </div>
      ) : null}
    </section>
  );
}
