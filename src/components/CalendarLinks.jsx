'use client';
// v55.83-ALV — what each person chooses for the own calendar (Max 28 Dec 2026, calendar step 4): the language, the days of orders, and a link
// for the calendar of the own phone. US and Egypt are two businesses: two switches, and nobody sees a side here that they cannot open in the Hub.
// The link stands here only right after it was made: the Hub keeps its fingerprint, not the link.
import React, { useState } from 'react';
import { C, SANS, Btn, Wrong, Label, FIELD } from './chat-look';
import { Sheet } from './CalendarPeople';
import { HeadBtn, SMALL, TEXT } from './CalendarBits';
import { useSay } from './CalendarSay';
import { SIDE, changeMine } from '../lib/calendar-mine';

var ABOUT = { us: 'The day an order is loaded and the day it arrives, from the Order Monitor. The Hub reads the warehouse again every few hours.', egypt: 'The day a shipment arrives or is expected, from Inbound Shipments in Inventory.' };
var IPHONE = ['Press Copy above, on the iPhone itself.', 'Open the Calendar app and press Calendars at the bottom.', 'Press Add Calendar, then Add Subscription Calendar.', 'Paste the link and press Subscribe.'];
var ANDROID = ['This part needs a computer: the calendar app on the phone cannot take a link.', 'Make the link there, press Copy and open calendar.google.com with the Google account of your phone.', 'On the left, beside Other calendars, press + and then From URL.', 'Paste the link and press Add calendar. It then stands in the Google Calendar app on your phone too.'];

function Steps({ title, list, mark }) {
  var say = useSay();
  return say(<div data-calendar={mark} style={{ borderTop: '1px solid ' + C.line, padding: '10px 0' }}><div style={{ font: '700 15px/1.4 ' + SANS, color: C.text }}>{title}</div>
    {list.map(function (s, i) { return <div key={i} style={Object.assign({}, TEXT, { display: 'flex', gap: 8, marginTop: 4 })}><b style={{ color: C.gold, flex: '0 0 16px' }}>{i + 1}</b><span style={{ minWidth: 0 }}>{s}</span></div>; })}</div>);
}

// mine = the answer of api/calendar/mine; onMine(answer) = it changed; onLang('en' | 'ar'); fmtWhen(iso)
export default function CalendarLinks({ mine, lang, onLang, onMine, fmtWhen, trouble, onClose }) {
  var say = useSay(); var [busy, setBusy] = useState(''); var [wrong, setWrong] = useState(''); var [path, setPath] = useState(''); var [sure, setSure] = useState(''); var [copied, setCopied] = useState('');
  var may = (mine && mine.may) || {}; var on = (mine && mine.on) || {}; var link = (mine && mine.link) || {}; var sides = ['us', 'egypt'].filter(function (s) { return may[s]; });
  var address = path && typeof window !== 'undefined' ? window.location.origin + path : '';
  var send = function (what, b) {
    if (busy) { return; } setBusy(what); setWrong(''); setCopied('');
    changeMine(b).then(function (r) { setBusy(''); setSure(''); if (!r.ok) { setWrong(r.error || 'It could not be saved. Please try again.'); return; } setPath(r.path || ''); onMine(r); });
  };
  var copy = function () {
    var ok = function () { setCopied('yes'); }; var not = function () { setCopied('no'); };
    try { navigator.clipboard.writeText(address).then(ok, not); } catch (e) { not(); }
  };
  var part = { marginTop: 22, borderTop: '1px solid ' + C.line, paddingTop: 16 };
  return say(
    <Sheet mark="links" title="My calendar" ar="تقويمي" onClose={onClose}>
      <Wrong mark="links-wrong">{wrong}</Wrong>
      <Label ar="اللغة">Language</Label>
      <div style={{ display: 'flex', gap: 8 }}><HeadBtn mark="lang-en" wide on={lang !== 'ar'} onClick={function () { onLang('en'); }}><bdi>English</bdi></HeadBtn><HeadBtn mark="lang-ar" wide on={lang === 'ar'} onClick={function () { onLang('ar'); }}><bdi>عربي</bdi></HeadBtn></div>

      {mine && mine.ready && sides.length ? (
        <div style={part}><Label ar="أيام الأوردرات">The days of orders</Label>
          <div style={SMALL}>Only you see them in your calendar, and they ring nobody. Press one and the order opens.</div>
          {sides.map(function (s) {
            return <div key={s} data-calendar={'orders-' + s} style={{ borderBottom: '1px solid ' + C.line, padding: '12px 0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ minWidth: 0, flex: '1 1 0' }}><b style={{ display: 'block', font: '700 16px/1.35 ' + SANS, color: C.text }}><span style={{ display: 'inline-block', width: 12, height: 12, border: '2px solid ' + SIDE[s].color, marginRight: 8 }} />{s === 'us' ? 'US orders' : 'Egypt shipments'}</b><span style={Object.assign({ display: 'block', marginTop: 2 }, SMALL)}>{ABOUT[s]}</span>
                {on[s] && trouble && trouble[s] ? <span style={{ display: 'block', font: '700 13.5px/1.45 ' + SANS, color: C.red, marginTop: 4 }}>They could not be read now. The Hub tries again in a few minutes.</span> : null}</span>
              <button type="button" role="switch" aria-checked={!!on[s]} aria-label={s === 'us' ? 'US orders' : 'Egypt shipments'} data-calendar={'switch-' + s} disabled={!!busy} onClick={function () { send(s, { action: 'orders', side: s, on: !on[s] }); }}
                style={{ flex: '0 0 auto', minWidth: 76, minHeight: 44, borderRadius: 2, cursor: 'pointer', background: on[s] ? C.green : '#000000', color: on[s] ? '#000000' : C.text, border: '1px solid ' + (on[s] ? C.green : C.sub), font: '700 14px ' + SANS }}>{busy === s ? '…' : on[s] ? 'On' : 'Off'}</button></div>;
          })}</div>
      ) : null}

      {mine && mine.ready ? (
        <div style={part}><Label ar="التقويم بتاع تليفونك">In the calendar of your phone</Label>
          <div style={TEXT}>With a link of your own, your entries also stand in the calendar of your phone. There you can only look at them; you change them here.</div>
          <div data-calendar="link-warning" style={{ border: '1px solid ' + C.amber, background: '#1a1200', borderRadius: 2, padding: 10, marginTop: 10, font: '600 14px/1.5 ' + SANS, color: C.text }}>Whoever has the link can read the titles and the times of your entries, without a password. Do not send it to anybody.</div>
          {link.on ? <div data-calendar="link-state" style={Object.assign({}, SMALL, { marginTop: 10, color: C.text })}>Your link was made on {fmtWhen(link.made_at)}.{link.read_at ? ' It was last read on ' + fmtWhen(link.read_at) + '.' : ' Nothing has read it yet.'}</div> : null}
          {address ? (
            <div data-calendar="link-new" style={{ border: '1px solid ' + C.green, borderRadius: 2, padding: 12, marginTop: 12 }}>
              <div style={Object.assign({}, TEXT, { fontWeight: 700, color: C.text, marginBottom: 8 })}>This is your link. It is shown only now.</div>
              <input readOnly dir="ltr" data-calendar="link-address" aria-label="Your link" value={address} onFocus={function (e) { e.target.select(); }} style={Object.assign({}, FIELD, { fontSize: 14 })} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}><Btn mark="link-copy" gold flex="0 1 160px" onClick={copy} ar="انسخ">Copy</Btn>{copied ? <span role="status" style={Object.assign({}, SMALL, { color: C.text })}>{copied === 'yes' ? 'It is copied.' : 'Press the link above, hold it and choose Copy.'}</span> : null}</div>
              <div style={{ marginTop: 12 }}><Steps mark="link-iphone" title="iPhone" list={IPHONE} /><Steps mark="link-android" title="Android" list={ANDROID} /></div>
              <div style={SMALL}>The phone reads it again by itself: an iPhone about every hour, Google often only a few times a day. What is very new stands in the Hub first. A meeting that you also took from an e-mail stands there twice.</div>
            </div>) : null}
          {sure ? (
            <div data-calendar="link-sure" style={{ marginTop: 12 }}><div style={Object.assign({}, TEXT, { color: C.text, fontWeight: 700, marginBottom: 8 })}>{sure === 'new' ? 'The old link stops at once. Your phone needs the new one.' : 'The link stops at once. Your entries stay in the Hub.'}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Btn mark="link-sure-yes" red flex="1 1 150px" disabled={!!busy} onClick={function () { send('link', { action: sure === 'new' ? 'link_new' : 'link_off' }); }} ar="أيوه">{busy === 'link' ? 'Saving…' : sure === 'new' ? 'Yes, a new link' : 'Yes, switch it off'}</Btn><Btn mark="link-sure-no" flex="0 1 110px" disabled={!!busy} onClick={function () { setSure(''); }}>Back</Btn></div></div>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              {link.on ? <React.Fragment><Btn mark="link-again" flex="1 1 170px" disabled={!!busy} onClick={function () { setSure('new'); }} ar="لينك جديد">Make a new link</Btn><Btn mark="link-off" flex="1 1 150px" disabled={!!busy} onClick={function () { setSure('off'); }} ar="اقفله">Switch it off</Btn></React.Fragment>
                : <Btn mark="link-make" gold flex="1 1 100%" disabled={!!busy} onClick={function () { send('link', { action: 'link_new' }); }} ar="اعمل اللينك">{busy === 'link' ? 'Saving…' : 'Make my link'}</Btn>}</div>)}
          {link.on && !address && !sure ? <div style={Object.assign({}, SMALL, { marginTop: 8 })}>The link itself is not kept in the Hub. If you lost it, make a new one.</div> : null}
        </div>
      ) : null}
    </Sheet>
  );
}
