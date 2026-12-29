// v55.83 Profitability wide view (Max, 8 Dec 2026: "need to be able to pull the screen out to see the entire page").
// The Hub page is capped at 1280 px (max-w-7xl). On the Profitability screens the cap is lifted so the tables use the whole window.
// The choice is the person's own and is remembered in this browser; ON unless they switched it off. Pure helpers, no React, no
// 'use client' — page.jsx (the frame) and ProfitabilityTab.jsx (the button) both read them.

export var WIDE_VIEW_KEY = 'hub.profitability.wide';
export var WIDE_VIEW_EVENT = 'hub-wide-view';
// Accounting screens that may use the whole width (the old Profitability and the merged try-out)
export var WIDE_VIEW_SUBS = ['profitability', 'profitability_merged'];
// v55.83-AMC: Admin & HR always uses the whole window. Its tables (attendance, idle time, grades) were cut off on the right beside an empty strip.
export var ALWAYS_WIDE = ['admin'];

function store(storage) {
  if (storage) { return storage; }
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch (e) { return null; }
}

// ON unless this browser remembers '0' (blocked storage = ON, the default)
export function readWideView(storage) {
  try { var s = store(storage); return !s || s.getItem(WIDE_VIEW_KEY) !== '0'; } catch (e) { return true; }
}

export function writeWideView(on, storage) {
  try { var s = store(storage); if (s) { s.setItem(WIDE_VIEW_KEY, on ? '1' : '0'); } } catch (e) { /* storage blocked: the choice lasts this visit only */ }
  try { if (typeof window !== 'undefined') { window.dispatchEvent(new CustomEvent(WIDE_VIEW_EVENT, { detail: !!on })); } } catch (e2) { /* no window */ }
}

// The page frame drops its width cap on Admin & HR, and on a Profitability screen while Wide view is on
export function pageIsWide(tab, acctSub, wideOn) {
  return ALWAYS_WIDE.indexOf(tab) >= 0 || !!wideOn && tab === 'accounting' && WIDE_VIEW_SUBS.indexOf(acctSub) >= 0;
}
