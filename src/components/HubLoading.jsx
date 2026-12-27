'use client';
// The ONE loading screen of the Hub (Max 27 Dec 2026: "WHEN YOU FIRST LOGIN ... IT BRINGS UP THE OLD DASHBOARD WITH THE 3 PICTURES FOR
// ABOUT 5 SECONDS ... FIX THAT LOADING SCREEN ... NEEDS TO BE SMOOTH PROFESSIONAL AND PRECISE").
// The sign-in page shows it as soon as the password is accepted; the main page shows it from its very first paint until it is known who
// is signed in and which Home that person gets. Both draw it in the same place at the same size, so the change of page cannot be seen.
//   • Look: the approved sharp black (25 Nov): true black, square corners, the KTC HUB mark of the app icon, one gold accent.
//   • The lettering is drawn here as shapes: no picture and no font to wait for, so nothing changes size while it loads.
//   • Every line has its own fixed height: a longer text or the button never moves the mark.
//   • After 12 seconds "taking longer than usual" + Try again appears. That is done by CSS alone, so it also works when the program
//     itself never arrived (no connection). failed = the Hub said no: plain words, Try again, Sign in again.
//   • prefers-reduced-motion: the bar stands still.
// Drawn on the server too: no clock, no random number, nothing read from the browser in here.
import React from 'react';

export var SLOW_AFTER_SECONDS = 12;
var BLOCKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
var CSS = '.hub-ld{position:fixed;top:0;left:0;width:100vw;height:100vh;height:100dvh;z-index:2147483000;background:#000;color:#fff;display:flex;align-items:center;justify-content:center;direction:ltr;'
  + 'font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}'
  + '.hub-ld *{box-sizing:border-box}html:has(.hub-ld){overflow:hidden}'
  + '.hub-ld-in{width:320px;max-width:calc(100vw - 32px);text-align:center}'
  + '.hub-ld-mark{display:block;width:184px;height:128px;margin:0 auto 32px}'
  + '.hub-ld-bar{display:flex;gap:4px;width:236px;height:6px;margin:0 auto 24px}'
  + '.hub-ld-bar i{flex:1 1 0;height:6px;background:#2b333d;animation:hubLd 1.5s linear infinite}'
  + BLOCKS.map(function (n) { return '.hub-ld-bar i:nth-child(' + (n + 1) + '){animation-delay:' + (n * 0.1).toFixed(1) + 's}'; }).join('')
  + '@keyframes hubLd{0%{background:#2b333d}10%{background:#f5b800}40%{background:#f5b800}60%{background:#2b333d}100%{background:#2b333d}}'
  + '.hub-ld-1{height:26px;line-height:26px;font-size:17px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
  + '.hub-ld-2{height:24px;margin-top:6px;line-height:24px;font-size:14px;color:#c9d2dc;white-space:nowrap}'
  + '.hub-ld-tag{display:inline-block;height:22px;line-height:22px;padding:0 9px;margin-right:9px;background:#3ddc97;color:#000;font-size:11.5px;font-weight:800;letter-spacing:.08em;vertical-align:top}'
  + '.hub-ld-more{min-height:132px;margin-top:22px;font-size:14px;line-height:1.5;color:#c9d2dc}'
  + '.hub-ld-slow{visibility:hidden;animation:hubLdShow .01s linear ' + SLOW_AFTER_SECONDS + 's forwards}'
  + '@keyframes hubLdShow{to{visibility:visible}}'
  + '.hub-ld-btns{display:flex;gap:10px;justify-content:center;margin-top:14px;flex-wrap:wrap}'
  + '.hub-ld a.hub-ld-go,.hub-ld a.hub-ld-alt{display:inline-block;min-height:44px;line-height:24px;padding:10px 18px;border-radius:0;font-size:13px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;text-decoration:none}'
  + '.hub-ld a.hub-ld-go{background:#f5b800;color:#000}'
  + '.hub-ld a.hub-ld-alt{background:#000;color:#fff;box-shadow:inset 0 0 0 1px #8b97a6}'
  + '.hub-ld a:focus-visible{outline:3px solid #fff;outline-offset:2px}'
  + '.hub-ld-stop{display:block;background:#ff5d5d;color:#000;font-size:14px;font-weight:800;line-height:26px;height:26px}'
  + '@media (prefers-reduced-motion:reduce){.hub-ld-bar i{animation:none;background:#f5b800}}';

// the mark of the app icon (public/icon.svg), in straight clean shapes
function Mark() {
  return (
    <svg className="hub-ld-mark" viewBox="0 0 153 106.4" role="img" aria-label="KTC Hub">
      <g fill="#ffffff"><path d="M0 0h12v22L31 0h15L23 28l23 28H31L12 34v22H0z" /><path d="M55 0h44v12H83v44H71V12H55z" /><path d="M153 0h-44v56h44V44h-32V12h32z" /></g>
      <path fill="#f5b800" d="M0 67h153v5H0z" />
      <g fill="#f5b800" fillRule="evenodd"><path d="M40 83h6v8h8v-8h6v22h-6v-8h-8v8h-6z" /><path d="M66 83h6v16h8V83h6v22H66z" /><path d="M92 83h17l3 3v6l-2 2 2 2v6l-3 3H92zM98 88h8v4h-8zM98 97h8v4h-8z" /></g>
    </svg>
  );
}

function again(e) { if (e && e.preventDefault) { e.preventDefault(); } window.location.reload(); }

// props: clocked = { name, when } right after the password was accepted (sign-in page) · failed = the Hub could not read the person
export default function HubLoading(props) {
  var clocked = props.clocked || null; var failed = props.failed === true;
  return (
    <div className="hub-ld notranslate" translate="no" data-hub-loading={failed ? 'failed' : 'on'} role="status" aria-live="polite" aria-busy={!failed}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <div className="hub-ld-in">
        <Mark />
        {failed ? <div className="hub-ld-bar" style={{ display: 'block', height: 26, width: '100%', marginBottom: 14 }}><span className="hub-ld-stop">THE HUB DID NOT OPEN</span></div>
          : <div className="hub-ld-bar" aria-hidden="true">{BLOCKS.map(function (n) { return <i key={n} />; })}</div>}
        {failed ? null : <div className="hub-ld-1">{clocked ? 'Welcome, ' + clocked.name : 'Opening the Hub'}</div>}
        {failed ? null : clocked ? <div className="hub-ld-2"><span className="hub-ld-tag">CLOCKED IN</span>{clocked.when}</div>
          : <div className="hub-ld-2" lang="ar" dir="rtl">جارٍ فتح النظام</div>}
        {failed ? (
          <div className="hub-ld-more" style={{ marginTop: 0 }}>
            <div style={{ color: '#ffffff', fontWeight: 600 }}>Your profile could not be read.</div>
            <div>Check the internet connection, then try again.</div>
            <div lang="ar" dir="rtl">تعذّر فتح النظام. تأكد من الإنترنت ثم حاول مرة أخرى.</div>
            <div className="hub-ld-btns"><a className="hub-ld-go" href="" onClick={again}>Try again</a><a className="hub-ld-alt" href="/login">Sign in again</a></div>
          </div>
        ) : (
          <div className="hub-ld-more hub-ld-slow" data-hub-loading-slow="">
            <div style={{ color: '#ffffff', fontWeight: 600 }}>This is taking longer than usual.</div>
            <div>Check the internet connection, then try again.</div>
            <div className="hub-ld-btns"><a className="hub-ld-go" href="" onClick={again}>Try again</a></div>
          </div>
        )}
      </div>
    </div>
  );
}

// While the big lists (invoices, treasury, customers ...) are still being read, a screen that is made of them says so instead of showing 0.
// The menu and the top bar stay in place around it.
export function ListsLoading() {
  return (
    <div data-hub-loading-lists="" role="status" style={{ flex: '1 1 0', minWidth: 0, padding: '28px 20px', color: '#ffffff', fontSize: 16, fontWeight: 700 }}>
      Reading the lists…
      <div style={{ fontSize: 14, fontWeight: 400, color: '#c9d2dc', marginTop: 4 }}>This screen opens as soon as they are in. <span lang="ar" dir="rtl">جارٍ تحميل القوائم</span></div>
    </div>
  );
}
