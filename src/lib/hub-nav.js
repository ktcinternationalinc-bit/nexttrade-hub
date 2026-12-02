// v55.83-ABG — helpers for the NEW Hub menu (rebuild step 1). The menu itself is data: src/lib/hub-nav-registry.json.
// Every menu line points at a screen that already exists (t = a top tab id of page.jsx, s = an Accounting screen key).
// These helpers only decide what to DRAW; they give nobody access to anything. Pure, no React, no database. SWC-safe.

// the one name of a destination: 'treasury', 'accounting:bills', ...
export function destKey(tb) { return tb && tb.s ? 'accounting:' + tb.s : (tb ? tb.t : ''); }

// The menu for one person: the same groups, with only the screens / tabs that person may see (canSee(tab) → true/false).
// A screen with no visible tab disappears; a group with no visible screen disappears.
export function buildFrameMenu(registry, canSee) {
  var out = [];
  ((registry && registry.groups) || []).forEach(function (g) {
    var screens = [];
    (g.screens || []).forEach(function (sc) {
      var tabs = (sc.tabs || []).filter(function (tb) { return canSee(tb) === true; });
      if (tabs.length) { screens.push({ id: sc.id, label: sc.label, tabs: tabs }); }
    });
    if (screens.length) { out.push({ id: g.id, label: g.label, screens: screens }); }
  });
  return out;
}

// Where a destination lives in a menu: { group, screen, tab } or null.
export function findHome(menu, key) {
  var hit = null;
  (menu || []).forEach(function (g) {
    (g.screens || []).forEach(function (sc) {
      (sc.tabs || []).forEach(function (tb) { if (!hit && destKey(tb) === key) { hit = { group: g, screen: sc, tab: tb }; } });
    });
  });
  return hit;
}

// The destination the Hub is showing now.
export function currentDestKey(tab, acctSub) { return tab === 'accounting' ? 'accounting:' + (acctSub || 'dashboard') : String(tab || ''); }

// The old menu or the new one, remembered on this computer only. 'new' only when the person may use the switch.
export var FRAME_STORAGE_KEY = 'hub_frame_v1';
export function readFrameChoice(storage, mayUse) {
  if (!mayUse) { return 'old'; }
  try { return storage && storage.getItem(FRAME_STORAGE_KEY) === 'new' ? 'new' : 'old'; } catch (e) { return 'old'; }
}
export function writeFrameChoice(storage, v) { try { if (storage) { storage.setItem(FRAME_STORAGE_KEY, v === 'new' ? 'new' : 'old'); } } catch (e) {} }
