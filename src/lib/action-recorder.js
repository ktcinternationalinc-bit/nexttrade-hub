// Audit coverage (Max 9 Dec 2026: "does it keep track of anything that's entered ... What doesn't it keep track of, the audit?").
// Downloads, exports and prints left no trace anywhere. This records them — who, when, which screen, which file — as one
// hub_audit_log line per action, written by the server from the verified sign-in (/api/audit/event). Client-side only.
//
// ONE hook for the whole Hub, no change to the ~55 export / print buttons:
//   • a file saved through a link with a download name (CSV, Excel via SheetJS writeFile, PDF blobs, …): every such link is clicked
//     with HTMLAnchorElement.prototype.click (programmatic) or by the person (a real click) — both are seen here;
//   • a print (window.print() from any screen, or Ctrl+P): the browser's 'beforeprint' event.
// Nothing is blocked or changed: the download / print goes ahead exactly as before; the record is sent in the background
// (keepalive), and a failed record is only a console warning. The same file twice within 3 seconds is recorded once.
// SWC-safe: var + string concatenation only.

var DEDUPE_MS = 3000;

function clip(s, n) { var t = String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.substring(0, n) : t; }

// the file name from a link: its download name, else the last part of its address (blob: / data: addresses have none)
export function fileFromLink(download, href) {
  var d = clip(download, 120);
  if (d) { return d; }
  var h = String(href || '');
  if (!h || /^(blob:|data:|javascript:)/i.test(h)) { return ''; }
  try { var u = new URL(h, 'https://hub.invalid/'); var last = u.pathname.split('/').filter(Boolean).pop() || ''; return clip(decodeURIComponent(last), 120); } catch (e) { return ''; }
}
export function formatOf(file) {
  var m = /\.([a-z0-9]{1,6})$/i.exec(String(file || ''));
  return m ? m[1].toLowerCase() : '';
}
// a download link? (an <a> with a download attribute, or an address the Hub serves files from)
export function isDownloadLink(a) {
  if (!a || String(a.tagName || '').toUpperCase() !== 'A') { return false; }
  if (a.hasAttribute ? a.hasAttribute('download') : (a.download !== undefined && a.download !== null && a.download !== '')) { return true; }
  return false;
}
// what one action is → the body sent to /api/audit/event (pure)
export function describeAction(kind, info) {
  var i = info || {};
  var k = kind === 'print' ? 'print' : 'download';
  var file = k === 'download' ? fileFromLink(i.download, i.href) : '';
  return {
    kind: k,
    file: file,
    format: k === 'download' ? formatOf(file) : '',
    screen: clip(i.screen, 60),
    page: clip(i.page, 80),
    title: clip(i.title, 120),
  };
}
export function dedupeKey(body) { return body.kind + '|' + body.file + '|' + body.screen + '|' + body.page; }

// the screen the person is on: the main Hub tells us its open tab (window.__hubScreen); other pages are named by their address
export function screenNow(win) {
  try { return clip((win && win.__hubScreen) || '', 60); } catch (e) { return ''; }
}

// install once per window. send(body) delivers the record (default: POST /api/audit/event with the sign-in token).
export function installActionRecorder(win, send) {
  if (!win || !win.document || win.__hubActionRecorder) { return false; }
  win.__hubActionRecorder = true;
  var last = {};
  function record(kind, info) {
    try {
      var body = describeAction(kind, Object.assign({ screen: screenNow(win), page: (win.location && win.location.pathname) || '', title: win.document.title || '' }, info || {}));
      var key = dedupeKey(body);
      var now = Date.now();
      if (last[key] && now - last[key] < DEDUPE_MS) { return; }
      last[key] = now;
      Promise.resolve().then(function () { return send(body); }).catch(function (e) { try { console.warn('[action-recorder] not recorded:', (e && e.message) || e); } catch (e2) { /* none */ } });
    } catch (e) { /* recording must never break the download or the print */ }
  }
  // 1. links clicked from code (SheetJS writeFile, CSV / PDF helpers: a.download = …; a.click())
  try {
    var Anchor = win.HTMLAnchorElement;
    if (Anchor && Anchor.prototype && typeof Anchor.prototype.click === 'function' && !Anchor.prototype.click.__hubRecorded) {
      var original = Anchor.prototype.click;
      var wrapped = function () {
        try { if (isDownloadLink(this)) { record('download', { download: this.getAttribute ? this.getAttribute('download') : this.download, href: this.href }); } } catch (e) { /* never block */ }
        return original.apply(this, arguments);
      };
      wrapped.__hubRecorded = true;
      Anchor.prototype.click = wrapped;
    }
  } catch (e) { /* older browser: real clicks below still recorded */ }
  // 2. download links the person clicks
  try {
    win.document.addEventListener('click', function (ev) {
      try {
        var el = ev && ev.target;
        while (el && el !== win.document && String(el.tagName || '').toUpperCase() !== 'A') { el = el.parentNode; }
        if (el && isDownloadLink(el)) { record('download', { download: el.getAttribute('download'), href: el.href }); }
      } catch (e) { /* never block */ }
    }, true);
  } catch (e) { /* none */ }
  // 3. prints (window.print() or Ctrl+P)
  try { win.addEventListener('beforeprint', function () { record('print', {}); }); } catch (e) { /* none */ }
  return true;
}
