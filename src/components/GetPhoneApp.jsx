'use client';
// v55.83-AKG — "Get the KTC Hub on your phone" (Max 25 Dec 2026: "Please send a message to those who have not download the phone app.
// A button so they can download it").
//   • On a computer, for a person whose phone does not ring yet: a message in the middle of the screen once a day, with the code to
//     scan, and a gold tab on the right edge of every screen that stays until a phone of that person rings. Then both are gone.
//   • On the phone: the page hub.ktcus.com/phone (app/phone/page.jsx), open to everybody, no sign-in and nothing to read there.
// Android phones install it with one press. Apple gives web apps no install button, so an iPhone gets the three taps, spelled out.
// Look: the approved sharp black — true black, square corners, one gold accent. Every colour is set inline.
import React, { useEffect, useState } from 'react';
import { PHONE_PAGE, PHONE_PAGE_WORDS, QR_SIZE, QR_PATH, CHROME_LINK, ASKED_KEY } from '../lib/get-app';

var C = { bg: '#000000', line: '#303a46', text: '#ffffff', body: '#e8edf2', sub: '#c9d2dc', gold: '#f5b800', amber: '#ffb020', green: '#3ddc97' };
var SANS = 'Inter, "Segoe UI", system-ui, sans-serif';
var AR = 'Tahoma, "Segoe UI", Arial, sans-serif';
var LBL = { font: '700 10.5px ' + SANS, letterSpacing: '.14em', textTransform: 'uppercase' };

// When did this browser last show the message by itself? Only that time is kept here; whether the phone rings is always asked from the Hub.
// A browser that keeps nothing counts as "just shown": the person gets the tab, not a message at every page.
export function lastAsked() { try { return Number(window.localStorage.getItem(ASKED_KEY)) || 0; } catch (e) { return Date.now(); } }
export function noteAsked() { try { window.localStorage.setItem(ASKED_KEY, String(Date.now())); } catch (e) { /* it may open again: no harm */ } }

export function PhoneCode({ size }) {
  var quiet = 4; var box = QR_SIZE + quiet * 2;
  return (
    <svg data-get-app="code" role="img" aria-label={'Code for the phone camera: ' + PHONE_PAGE_WORDS} width={size || 196} height={size || 196} viewBox={'0 0 ' + box + ' ' + box} shapeRendering="crispEdges" style={{ display: 'block', background: '#ffffff', flex: '0 0 auto' }}>
      <rect width={box} height={box} fill="#ffffff" />
      <path transform={'translate(' + quiet + ' ' + quiet + ')'} d={QR_PATH} fill="#000000" />
    </svg>
  );
}

function Step({ n, children, ar, big }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', marginTop: big ? 14 : 10 }}>
      <span style={{ background: C.gold, color: '#000000', font: '700 ' + (big ? 16 : 13) + 'px ' + SANS, minWidth: big ? 30 : 24, height: big ? 30 : 24, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 2 }}>{n}</span>
      <span style={{ minWidth: 0, flex: '1 1 auto' }}>
        <span style={{ display: 'block', font: '600 ' + (big ? 17 : 14) + 'px/1.45 ' + SANS, color: C.text }}>{children}</span>
        {ar ? <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 ' + (big ? 15 : 13) + 'px/1.6 ' + AR, color: C.gold, marginTop: 2 }}>{ar}</span> : null}
      </span>
    </div>
  );
}
function Btn({ mark, onClick, href, gold, children, ar, wide, big }) {
  var look = { display: wide ? 'block' : 'inline-block', width: wide ? '100%' : 'auto', boxSizing: 'border-box', background: gold ? C.gold : '#000000', color: gold ? '#000000' : C.text, border: '1px solid ' + (gold ? C.gold : C.sub), borderRadius: 2,
    padding: big ? '16px 18px' : '11px 16px', minHeight: big ? 62 : 46, font: '700 ' + (big ? 18 : 14) + 'px/1.25 ' + SANS, textAlign: 'center', textDecoration: 'none', cursor: 'pointer' };
  var inside = <>{children}{ar ? <span dir="rtl" lang="ar" style={{ display: 'block', font: '600 ' + (big ? 14 : 12) + 'px ' + AR, marginTop: 3 }}>{ar}</span> : null}</>;
  return href ? <a data-get-app={mark} href={href} style={look}>{inside}</a> : <button type="button" data-get-app={mark} onClick={onClick} style={look}>{inside}</button>;
}

// v55.83-AKH — one small store for the page: PhoneAlerts.jsx knows whether a phone of this person rings, the line on Home shows it.
var want = { link: '', openers: [], listeners: [] };
export function sayPhoneLink(link) {
  var v = link || '';
  if (want.link === v) { return; }
  want.link = v; want.listeners.forEach(function (fn) { fn(); });
}
export function onOpenGetPhone(fn) { want.openers.push(fn); return function () { want.openers = want.openers.filter(function (x) { return x !== fn; }); }; }
export function openGetPhone() { want.openers.forEach(function (fn) { fn(); }); }

// The line on top of the work feed on Home. It stays until a phone of this person rings.
export function PhoneFeedLine({ link, onOpen }) {
  if (link !== 'box' && link !== 'page') { return null; }
  return (
    <div data-get-app="feed-line" data-link={link} role="region" aria-label="Get the KTC Hub on your phone"
      style={{ background: C.bg, border: '1px solid ' + C.gold, borderLeft: '5px solid ' + C.gold, borderRadius: 2, marginBottom: 12, padding: '12px 14px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', fontFamily: SANS }}>
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ font: '700 15px/1.35 ' + SANS, color: C.text }}>Get the KTC Hub on your phone</div>
        <div dir="rtl" lang="ar" style={{ font: '600 13px/1.6 ' + AR, color: C.gold, textAlign: 'left' }}>نزّل تطبيق KTC Hub على موبايلك</div>
        <div style={{ font: '400 13px/1.45 ' + SANS, color: C.sub, marginTop: 2 }}>Your phone is not connected yet. This line stays here until it is.</div>
      </div>
      <Btn mark="feed-get" gold onClick={onOpen} ar="نزّل التطبيق">Get the phone app</Btn>
    </div>
  );
}
export function GetPhoneFeedLine() {
  var [link, setLink] = useState('');
  useEffect(function () {
    var fn = function () { setLink(want.link); };
    want.listeners.push(fn); fn();
    return function () { want.listeners = want.listeners.filter(function (x) { return x !== fn; }); };
  }, []);
  return <PhoneFeedLine link={link} onOpen={openGetPhone} />;
}

// The tab on the right edge of every screen, right above MESSAGES. It stays until a phone of this person rings.
export function GetPhoneTab({ onClick }) {
  return (
    <button type="button" data-get-app="tab" onClick={onClick} title="Get the KTC Hub on your phone" aria-label="Get the KTC Hub on your phone"
      style={{ position: 'fixed', right: 0, bottom: 'calc(58% + 8px)', zIndex: 44, background: C.gold, color: '#000000', border: '1px solid ' + C.gold, borderRight: 0, borderRadius: 0, padding: '12px 6px', cursor: 'pointer', fontFamily: SANS }}>
      <span style={{ writingMode: 'vertical-rl', font: '800 11px ' + SANS, letterSpacing: '.16em', color: '#000000' }}>GET THE PHONE APP</span>
    </button>
  );
}

// The message on a computer. done = the phone rings now (the Hub noticed it while the message was open).
// more (v55.83-AKH) = opened from "Get the phone app" by a person whose phone already rings: for a new or a second phone.
export function GetPhoneBox({ done, more, onClose }) {
  return (
    <div data-get-app="veil" style={{ position: 'fixed', inset: 0, zIndex: 870, background: 'rgba(0,0,0,0.84)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 16, overflow: 'auto' }}>
      <div data-get-app="box" data-state={done ? 'done' : 'ask'} role="dialog" aria-modal="true" aria-labelledby="get-app-title"
        style={{ background: C.bg, color: C.text, border: '1px solid ' + (done ? C.green : C.gold), borderRadius: 2, width: '100%', maxWidth: 640, margin: '48px 0', boxShadow: '0 24px 80px rgba(0,0,0,0.9)', fontFamily: SANS }}>
        <div style={{ background: done ? C.green : C.gold, color: '#000000', padding: '8px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={Object.assign({}, LBL, { color: '#000000' })}>{done ? 'Your phone is connected' : 'KTC Hub · phone app'}</span>
          <span dir="rtl" lang="ar" style={{ font: '600 12px ' + AR, color: '#000000' }}>{done ? 'موبايلك متوصل' : 'تطبيق الموبايل'}</span>
        </div>
        <div style={{ padding: '16px 18px 18px' }}>
          <h2 id="get-app-title" style={{ font: '700 21px/1.3 ' + SANS, color: C.text, margin: 0 }}>{done ? 'All set. Alerts reach your phone now.' : 'Get the KTC Hub on your phone'}</h2>
          <div dir="rtl" lang="ar" style={{ font: '600 14px/1.5 ' + AR, color: done ? C.green : C.gold, marginTop: 4 }}>{done ? 'تمام. التنبيهات هتوصلك على الموبايل.' : 'نزّل تطبيق KTC Hub على موبايلك'}</div>
          {done ? null : (
            <div>
              <div style={{ font: '400 14px/1.55 ' + SANS, color: C.sub, marginTop: 10 }}>
                {more ? 'A phone of yours is connected already. Use this for a new or a second phone.' : 'Your phone is not connected yet, so messages, tickets and late tasks cannot reach you when you are away from this computer. It takes two minutes.'}
              </div>
              <div data-get-app="scan" style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start', marginTop: 16 }}>
                <PhoneCode size={196} />
                <div style={{ flex: '1 1 280px', minWidth: 0, marginTop: -10 }}>
                  <Step n="1" ar="افتح كاميرا الموبايل على الكود ده واضغط على اللينك">Point the camera of your phone at this code and tap the link.</Step>
                  <Step n="2" ar="اضغط على الزرار الأصفر أو اعمل الخطوات اللي هتظهر">On the phone, press the yellow button, or follow the steps you see there.</Step>
                  <Step n="3" ar="افتح KTC Hub من الأيقونة الجديدة، سجّل دخول، اضغط Turn on وبعدين Allow">Open KTC Hub from its new icon, sign in, press Turn on at the bottom, then Allow.</Step>
                </div>
              </div>
              <div data-get-app="typed" style={{ font: '500 14px/1.5 ' + SANS, color: C.body, marginTop: 16, borderTop: '1px solid ' + C.line, paddingTop: 12 }}>
                The camera does not read it? On the phone, open <b style={{ color: C.gold }}>{PHONE_PAGE_WORDS}</b> in Safari (iPhone) or Chrome (Android).
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            <Btn mark="close" gold={!!done} onClick={onClose} ar={done || more ? 'إغلاق' : 'لاحقاً'}>{done || more ? 'Close' : 'Later'}</Btn>
          </div>
          {done || more ? null : <div style={{ font: '400 12.5px/1.45 ' + SANS, color: C.sub, marginTop: 10 }}>The yellow tab on the right edge of the screen, and the line on top of your work feed, open this again. Both go away by themselves when your phone is connected.</div>}
        </div>
      </div>
    </div>
  );
}

function AfterIcon({ from }) {
  return (
    <>
      <Step big n={from} ar="افتح KTC Hub من الأيقونة الجديدة وسجّل دخول">Open <b>KTC Hub</b> from its new icon and sign in.</Step>
      <Step big n={from + 1} ar="اضغط Turn on في الشريط الأسود تحت، وبعدين Allow">Press <b>Turn on</b> in the black bar at the bottom, then <b>Allow</b>. Your phone now rings for you.</Step>
    </>
  );
}

// The page hub.ktcus.com/phone. Everything it needs comes in, so the tests can draw every phone.
export function PhonePage({ kind, inApp, canInstall, installed, pressed, copied, onInstall, onCopy }) {
  var apple = kind === 'iphone' || kind === 'iphone_other';
  var android = kind === 'android' || kind === 'android_app';
  return (
    <main data-get-app="page" data-kind={kind || 'checking'} style={{ minHeight: '100vh', background: C.bg, color: C.text, fontFamily: SANS, padding: '0 0 40px', boxSizing: 'border-box' }}>
      <div style={{ background: C.gold, color: '#000000', padding: '10px 18px', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span style={Object.assign({}, LBL, { color: '#000000', fontSize: 12 })}>KTC Hub · phone app</span>
        <span dir="rtl" lang="ar" style={{ font: '600 13px ' + AR, color: '#000000' }}>تطبيق الموبايل</span>
      </div>
      <div style={{ maxWidth: 560, margin: '0 auto', padding: '22px 18px 0', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <img src="/icon-192.png" alt="" width={60} height={60} style={{ borderRadius: 12, border: '1px solid ' + C.line, flex: '0 0 auto' }} />
          <div style={{ minWidth: 0 }}>
            <h1 style={{ font: '700 24px/1.25 ' + SANS, color: C.text, margin: 0 }}>{installed ? 'KTC Hub is on your phone' : 'Get the KTC Hub on your phone'}</h1>
            <div dir="rtl" lang="ar" style={{ font: '600 16px/1.5 ' + AR, color: C.gold, marginTop: 2 }}>{installed ? 'التطبيق نزل على موبايلك' : 'نزّل التطبيق على موبايلك'}</div>
          </div>
        </div>

        {!kind ? <div data-get-app="checking" style={{ font: '500 16px/1.5 ' + SANS, color: C.sub, marginTop: 22 }}>One moment…</div> : null}

        {inApp ? (
          <div data-get-app="in-app" style={{ marginTop: 22 }}>
            <div style={{ font: '600 17px/1.5 ' + SANS, color: C.green }}>You already have it: this is the KTC Hub app.</div>
            <div style={{ marginTop: 16 }}><Btn mark="open-hub" href="/" gold big wide ar="افتح الهب">Open the Hub</Btn></div>
          </div>
        ) : null}

        {!inApp && android ? (
          <div data-get-app="android" style={{ marginTop: 22 }}>
            {installed ? null : kind === 'android_app' ? (
              <div>
                <div style={{ font: '600 16px/1.5 ' + SANS, color: C.amber, marginBottom: 12 }}>This page is open inside another app. Open it in Chrome first.</div>
                <Btn mark="open-chrome" href={CHROME_LINK} gold big wide ar="افتح في كروم">Open in Chrome</Btn>
              </div>
            ) : (
              <div>
                <Btn mark="install" onClick={onInstall} gold big wide ar="نزّل التطبيق">Download the KTC Hub app</Btn>
                {pressed && !canInstall ? (
                  <div data-get-app="not-ready" role="status" style={{ font: '600 15px/1.5 ' + SANS, color: C.amber, marginTop: 12 }}>
                    Chrome is not ready yet. Wait a few seconds and press it again, or do it by hand: tap the three dots <b>⋮</b> at the top right, then <b>Add to Home screen</b>, then <b>Install</b>.
                    <span dir="rtl" lang="ar" style={{ display: 'block', font: '500 15px/1.6 ' + AR, marginTop: 4 }}>استنى ثواني واضغط تاني، أو من التلات نقط ⋮ فوق على اليمين اختار Add to Home screen وبعدين Install</span>
                  </div>
                ) : null}
              </div>
            )}
            {installed ? null : <Step big n={1} ar="اضغط على الزرار الأصفر وبعدين Install">Press the yellow button above, then <b>{kind === 'android_app' ? 'Download the KTC Hub app' : 'Install'}</b>.</Step>}
            <AfterIcon from={installed ? 1 : 2} />
            {kind === 'android' && !installed ? (
              <div data-get-app="android-help" style={{ font: '400 14px/1.55 ' + SANS, color: C.sub, marginTop: 18, borderTop: '1px solid ' + C.line, paddingTop: 12 }}>
                Nothing happens? <a data-get-app="open-chrome" href={CHROME_LINK} style={{ color: C.gold, textDecoration: 'underline' }}>Open this page in Chrome</a>. If KTC Hub is already on your Home screen, just open it from there.
              </div>
            ) : null}
          </div>
        ) : null}

        {!inApp && apple ? (
          <div data-get-app="iphone" style={{ marginTop: 22 }}>
            {kind === 'iphone_other' ? (
              <div data-get-app="not-safari" style={{ border: '1px solid ' + C.amber, padding: '12px 14px', marginBottom: 6 }}>
                <div style={{ font: '600 16px/1.5 ' + SANS, color: C.amber }}>Open this page in Safari (the blue compass).</div>
                <div dir="rtl" lang="ar" style={{ font: '500 15px/1.6 ' + AR, color: C.amber }}>افتح الصفحة دي في سفاري</div>
                <div style={{ marginTop: 10 }}><Btn mark="copy" onClick={onCopy} gold big wide ar={copied ? 'اتنسخ. الصقه في سفاري' : 'انسخ اللينك'}>{copied ? 'Copied. Now paste it in Safari' : 'Copy the link'}</Btn></div>
              </div>
            ) : (
              <div style={{ font: '400 15px/1.5 ' + SANS, color: C.sub }}>Apple has no download button for this app. Do this once:</div>
            )}
            <Step big n={1} ar="اضغط على التلات نقط ••• تحت في سفاري، وبعدين Share">At the bottom of Safari tap the three dots <b>•••</b>, then <b>Share</b>. On an older iPhone tap the square with the arrow <b>↑</b>.</Step>
            <Step big n={2} ar="انزل تحت واختار Add to Home Screen وبعدين Add">Scroll down, tap <b>Add to Home Screen</b>, then <b>Add</b>.</Step>
            <AfterIcon from={3} />
            <div data-get-app="iphone-help" style={{ font: '400 14px/1.55 ' + SANS, color: C.sub, marginTop: 18, borderTop: '1px solid ' + C.line, paddingTop: 12 }}>
              No Add to Home Screen in the list? Open Safari itself and type <b style={{ color: C.gold }}>{PHONE_PAGE_WORDS}</b>. The iPhone needs iOS 16.4 or newer.
            </div>
          </div>
        ) : null}

        {!inApp && kind === 'computer' ? (
          <div data-get-app="computer" style={{ marginTop: 22 }}>
            <div style={{ font: '500 16px/1.5 ' + SANS, color: C.body }}>This is a computer. Point the camera of your phone at this code and tap the link:</div>
            <div dir="rtl" lang="ar" style={{ font: '500 15px/1.6 ' + AR, color: C.gold }}>ده كمبيوتر. افتح كاميرا الموبايل على الكود واضغط على اللينك</div>
            <div style={{ marginTop: 14 }}><PhoneCode size={240} /></div>
            <div style={{ font: '500 15px/1.5 ' + SANS, color: C.body, marginTop: 14 }}>Or open <b style={{ color: C.gold }}>{PHONE_PAGE_WORDS}</b> on the phone.</div>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export { PHONE_PAGE };
