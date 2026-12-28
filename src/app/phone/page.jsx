'use client';
// hub.ktcus.com/phone — "Get the KTC Hub on your phone" (v55.83-AKG, Max 25 Dec 2026: "A button so they can download it").
// Open to everybody: no sign-in, no business data, no call to the Hub. The drawing is components/GetPhoneApp.jsx.
import React, { useEffect, useRef, useState } from 'react';
import { PhonePage, PHONE_PAGE } from '../../components/GetPhoneApp';
import { phoneKind } from '../../lib/get-app';
import { isPhoneInDesktopMode } from '../../lib/desktop-mode'; // v55.83-AMA

// Chrome on Android offers the install question once, sometimes before this page has started: this keeps it until the button is pressed
var KEEP = "window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__hubInstall=e;window.dispatchEvent(new Event('hub-install'));});";

export default function GetTheHubOnYourPhone() {
  var [kind, setKind] = useState('');
  var [inApp, setInApp] = useState(false);
  var [canInstall, setCanInstall] = useState(false);
  var [installed, setInstalled] = useState(false);
  var [pressed, setPressed] = useState(false);
  var [copied, setCopied] = useState(false);
  var ask = useRef(null);

  useEffect(function () {
    setKind(phoneKind(navigator.userAgent, navigator.maxTouchPoints, isPhoneInDesktopMode(window)));
    try { setInApp(navigator.standalone === true || !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)); } catch (e) { /* an old browser: not the app */ }
    var take = function () { if (window.__hubInstall) { ask.current = window.__hubInstall; setCanInstall(true); setPressed(false); } };
    var done = function () { ask.current = null; window.__hubInstall = null; setCanInstall(false); setInstalled(true); };
    take();
    window.addEventListener('hub-install', take);
    window.addEventListener('appinstalled', done);
    return function () { window.removeEventListener('hub-install', take); window.removeEventListener('appinstalled', done); };
  }, []);

  var install = function () {
    var ev = ask.current;
    if (!ev || !ev.prompt) { setPressed(true); return; }
    ask.current = null; window.__hubInstall = null; setCanInstall(false); // Chrome lets one question be asked once
    try { Promise.resolve(ev.prompt()).catch(function () { setPressed(true); }); } catch (e) { setPressed(true); }
  };
  var copy = function () {
    var ok = function () { setCopied(true); };
    var byHand = function () {
      try {
        var t = document.createElement('textarea'); t.value = PHONE_PAGE; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
        document.body.appendChild(t); t.select(); t.setSelectionRange(0, PHONE_PAGE.length);
        if (document.execCommand('copy')) { ok(); }
        document.body.removeChild(t);
      } catch (e) { /* the address is written on the page */ }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(PHONE_PAGE).then(ok, byHand); } else { byHand(); }
  };

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: KEEP }} />
      <PhonePage kind={kind} inApp={inApp} canInstall={canInstall} installed={installed} pressed={pressed} copied={copied} onInstall={install} onCopy={copy} />
    </>
  );
}
