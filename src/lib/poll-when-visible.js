// Database load cut (Max, 7 Dec 2026). A Hub tab left open in the background (or overnight) kept asking the server for its badge
// counts every 30–60 seconds, around the clock. This runs a refresh on a timer ONLY while the tab is on screen, and once straight
// away when the person comes back to it, so nothing they look at is out of date.
// Use it for things the person has to LOOK at (badges, lists). Not for anything that rings or alerts: those keep their own timer.
// Browser-only at run time; safe to import anywhere (every use of document is guarded). SWC-safe: var + concatenation.

export function tabHidden() {
  return typeof document !== 'undefined' && document.hidden === true;
}

// fn: the refresh · ms: how often while the tab is on screen → stop()
export function pollWhenVisible(fn, ms) {
  var timer = setInterval(function () { if (!tabHidden()) { fn(); } }, ms);
  var onShow = function () { if (!tabHidden()) { fn(); } };
  var listening = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
  if (listening) { document.addEventListener('visibilitychange', onShow); }
  return function stop() {
    clearInterval(timer);
    if (listening) { document.removeEventListener('visibilitychange', onShow); }
  };
}
