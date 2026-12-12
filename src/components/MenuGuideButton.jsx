'use client';
// Help · New menu guide — the "? HELP" button in the Hub's top bar, for everyone signed in, in the old menu and the new one.
// Max 11 Dec 2026: "a help button ... right on the top thing, that they can open it up and see exactly what's going on",
// and "a button that they can download it or they can view it".
// The guide shows where every screen is: old menu group → new menu group, a search by screen or job, both click paths and who
// can open it. It is made from the Hub's own menu code (scripts/build-menu-guide.js); test-menu-guide-fresh.js fails when it is
// out of date. It is drawn in a closed-off frame (scripts only: no access to the Hub page, the sign-in or the data).
// The super admin sees the whole map. Anyone else sees the whole map too, with the screens they can open marked ✓.
// It reads nothing and writes nothing: the marks come from the same rules as the menu itself.
// v55.83-AGV (Max 12 Dec 2026: "the helping screen ... in a place that people can see right away, and if they click on it, it becomes a pop
// up ... they could do a search for a certain screen, and it'll show you where it is now"): the button is the gold "Where is my screen?"
// (with Arabic), and the pop-up opens on the search box. Arabic menu names are searchable too.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useHubFrameMenu } from './HubFrameNav';
import { GUIDE_FILE_NAME, guideHtml, mineKeys } from '../lib/menu-guide';

var GOLD = '#f5b800'; var INK2 = '#c9d2dc';
var MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';

// the guide is ~130 KB: it loads on the first open only, then stays for the rest of the visit
var loaded = null;
function loadGuide() {
  if (!loaded) {
    loaded = Promise.all([import('../lib/menu-guide-data.json'), import('../lib/menu-guide-template')]).then(function (m) {
      return { data: m[0].default || m[0], template: m[1].MENU_GUIDE_TEMPLATE };
    });
    loaded.catch(function () { loaded = null; }); // a failed load is tried again on the next open
  }
  return loaded;
}

export function GuideWindow(props) {
  var isSuper = props.isSuperAdmin === true || !!(props.userProfile && props.userProfile.role === 'super_admin');
  // the screens this person can open (not needed for the super admin, who sees everything)
  var menu = useHubFrameMenu({ enabled: !isSuper, visibleTabs: props.visibleTabs, user: props.user, userProfile: props.userProfile, modulePerms: props.modulePerms, isSuperAdmin: isSuper });
  var mine = useMemo(function () { return mineKeys(menu); }, [menu]);
  var mineText = mine.join('|');
  var mineRef = useRef(mine); mineRef.current = mine;
  var [guide, setGuide] = useState(null);
  var [failed, setFailed] = useState(false);
  var [tries, setTries] = useState(0);
  var frameRef = useRef(null);
  var closeRef = useRef(null);
  var closeFn = useRef(props.onClose); closeFn.current = props.onClose;
  function onClose() { closeFn.current(); }

  useEffect(function () {
    var on = true; setFailed(false);
    loadGuide().then(function (g) { if (on) { setGuide(g); } }).catch(function () { if (on) { setFailed(true); } });
    return function () { on = false; };
  }, [tries]);

  // the page is made once per opening; later changes to the marks are sent into it (one of them needs a server check first)
  var html = useMemo(function () {
    return guide ? guideHtml(guide.template, guide.data, isSuper ? 'super' : 'person', mineRef.current) : '';
  }, [guide, isSuper]);
  function sendMine() {
    var f = frameRef.current;
    if (!isSuper && f && f.contentWindow) { f.contentWindow.postMessage({ type: 'hub-guide-mine', keys: mineRef.current }, '*'); }
  }
  // when the guide has loaded: put the typing straight into its search box (the frame is focused first, then asked to focus the box)
  function onFrameLoad() {
    sendMine();
    var f = frameRef.current;
    if (f && f.contentWindow) { try { f.focus(); } catch (e) { /* no focus */ } f.contentWindow.postMessage({ type: 'hub-guide-find' }, '*'); }
  }
  useEffect(function () { sendMine(); }, [mineText]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes; the page behind does not scroll while the guide is open (set once per opening).
  // Esc pressed inside the guide frame never reaches this window: the guide asks to close instead, and only a request from our own
  // guide frame is taken (checked by the window it came from; the frame's origin is "null", so the origin cannot tell).
  useEffect(function () {
    function key(e) { if (e.key === 'Escape') { closeFn.current(); } }
    function msg(e) {
      var f = frameRef.current;
      if (f && e.source === f.contentWindow && e.data && e.data.type === 'hub-guide-close') { closeFn.current(); }
    }
    window.addEventListener('keydown', key);
    window.addEventListener('message', msg);
    var was = document.body.style.overflow; document.body.style.overflow = 'hidden';
    if (closeRef.current) { closeRef.current.focus(); }
    return function () { window.removeEventListener('keydown', key); window.removeEventListener('message', msg); document.body.style.overflow = was; };
  }, []);

  // Download: the same page as a file that opens in any browser, also without the Hub (Ctrl+P there saves it as a PDF)
  function download() {
    if (!guide) { return; }
    var file = guideHtml(guide.template, guide.data, isSuper ? 'super' : 'person', mineRef.current);
    var url = URL.createObjectURL(new Blob([file], { type: 'text/html;charset=utf-8' }));
    var a = document.createElement('a');
    a.href = url; a.download = GUIDE_FILE_NAME; a.style.display = 'none';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  var btn = { fontFamily: MONO, fontSize: 12, fontWeight: 800, letterSpacing: '0.06em', padding: '8px 14px', borderRadius: 0, cursor: 'pointer' };
  return (
    <div role="dialog" aria-modal="true" aria-label="Where is my screen? · Hub menu guide"
      style={{ position: 'fixed', inset: 0, zIndex: 400, background: '#000', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 16px', background: '#000', borderBottom: '2px solid ' + GOLD }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ fontFamily: MONO, fontSize: 14, fontWeight: 800, color: GOLD, letterSpacing: '0.08em' }}>? WHERE IS MY SCREEN? <span dir="rtl" lang="ar" style={{ fontFamily: 'Tahoma, "Segoe UI", Arial, sans-serif', fontWeight: 400, letterSpacing: 0, marginLeft: 8 }}>أين شاشتي؟</span></div>
          <div style={{ fontSize: 12, color: INK2, marginTop: 2 }}>
            Type a screen&apos;s name, old or new, English or Arabic: it shows where the screen is now, in the old menu and the new one.{isSuper ? '' : ' A ✓ marks the screens you can open.'}
          </div>
        </div>
        <button type="button" onClick={download} disabled={!guide}
          title={'Save the guide as one file (' + GUIDE_FILE_NAME + '). It opens in any browser.'}
          style={Object.assign({}, btn, { background: GOLD, color: '#000', border: '2px solid ' + GOLD, opacity: guide ? 1 : 0.5 })}>
          ⬇ DOWNLOAD
        </button>
        <button type="button" ref={closeRef} onClick={onClose} title="Close the guide (Esc)"
          style={Object.assign({}, btn, { background: '#000', color: '#fff', border: '2px solid #fff' })}>
          ✕ CLOSE
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, background: '#000', position: 'relative' }}>
        {html ? (
          <iframe ref={frameRef} title="Hub menu guide" srcDoc={html} sandbox="allow-scripts" onLoad={onFrameLoad}
            style={{ border: 0, width: '100%', height: '100%', display: 'block', background: '#000' }} />
        ) : (
          <div style={{ padding: 24, fontFamily: MONO, fontSize: 13, color: failed ? '#fca5a5' : INK2 }}>
            {failed ? (
              <span>
                The guide did not load. Check the connection, then{' '}
                <button type="button" onClick={function () { setTries(tries + 1); }}
                  style={Object.assign({}, btn, { background: '#000', color: GOLD, border: '2px solid ' + GOLD, padding: '4px 10px' })}>TRY AGAIN</button>
              </span>
            ) : 'Loading the guide…'}
          </div>
        )}
      </div>
    </div>
  );
}

// The top-bar button. props: visibleTabs, user, userProfile, modulePerms, isSuperAdmin (the same as the menu's).
export default function MenuGuideButton(props) {
  var [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={function () { setOpen(true); }}
        title="Where is my screen? Search any screen by its old or new name and see where it is now, in the old menu and the new one"
        aria-label="Where is my screen? Hub menu guide" data-hub-guide="button"
        className="px-2.5 py-1 text-[11px] font-extrabold rounded-sm flex items-center gap-1.5 shrink-0"
        style={{ background: GOLD, color: '#000000', border: '1px solid ' + GOLD }}>
        <span style={{ fontSize: 14, fontWeight: 900 }}>?</span>
        <span className="hidden sm:flex flex-col items-start leading-tight">
          <span>Where is my screen?</span>
          <span dir="rtl" lang="ar" className="text-[10px] font-normal">أين شاشتي؟</span>
        </span>
      </button>
      {open && <GuideWindow {...props} onClose={function () { setOpen(false); }} />}
    </>
  );
}
