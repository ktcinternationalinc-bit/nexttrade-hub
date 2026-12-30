// The new Invoices and the new USA overview: a try-out that ONLY the super admin sees (Max 30 Dec 2026: "put it on for me only
// ... so I can go from the old to the new like we did for the other one").
// One switch for both screens. It is the person's own choice, remembered in this browser, like the old / new menu.
// NEW unless this browser remembers 'old'. Anyone who is not the super admin always gets the old screens: this file gives
// nobody a screen, a number or a right. Pure helpers, no React, no 'use client'.

export var NEW_SCREENS_KEY = 'hub.new-screens.v1';
export var NEW_SCREENS_EVENT = 'hub-new-screens';
// the Accounting screens the switch changes (the key of the old screen)
export var NEW_SCREEN_SUBS = ['invoices', 'dashboard'];
// while the new Invoices is on, these menu lines are left out for that person: all three are inside the new Invoices
export var NEW_INVOICES_REPLACES = ['all_invoices', 'proformas', 'invoices_merged'];

function store(storage) {
  if (storage) { return storage; }
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch (e) { return null; }
}

// true = the new screens. Only ever true for the super admin.
export function readNewScreens(isSuperAdmin, storage) {
  if (isSuperAdmin !== true) { return false; }
  try { var s = store(storage); return !s || s.getItem(NEW_SCREENS_KEY) !== 'old'; } catch (e) { return true; }
}

export function writeNewScreens(on, storage) {
  try { var s = store(storage); if (s) { s.setItem(NEW_SCREENS_KEY, on ? 'new' : 'old'); } } catch (e) { /* storage blocked: the choice lasts this visit only */ }
  try { if (typeof window !== 'undefined') { window.dispatchEvent(new CustomEvent(NEW_SCREENS_EVENT, { detail: !!on })); } } catch (e2) { /* no window */ }
}

// Which Accounting menu lines the new menu leaves out for this person right now.
export function hiddenByNewScreens(isSuperAdmin, on) {
  return isSuperAdmin === true && on === true ? NEW_INVOICES_REPLACES.slice() : [];
}
