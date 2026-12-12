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
      if (tabs.length) { screens.push({ id: sc.id, label: sc.label, ar: sc.ar || '', tabs: tabs }); }
    });
    if (screens.length) { out.push({ id: g.id, label: g.label, ar: g.ar || '', screens: screens }); }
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
// v55.83-ABP — the new look is rolled out area by area. A screen gets it only when (1) the new menu is ON for this person and
// (2) its home in the new menu is in one of these groups. Add a group id here to roll the look out to that area.
export var HUB_LOOK_AREAS = ['team', 'setup', 'egypt'];
export function frameLookFor(menu, key, on) {
  if (!on) { return null; }
  // An Accounting screen keeps the old look until the Accounting pass: those screens carry their own white-paper panels and are
  // being edited by other work, so they are restyled together, later. (Set-up > Accounting set-up and Audit trail are the ones held.)
  if (String(key || '').indexOf('accounting:') === 0) { return null; }
  var h = findHome(menu, key);
  return h && h.group && HUB_LOOK_AREAS.indexOf(h.group.id) >= 0 ? 'black' : null;
}

// v55.83-AGV (Max 12 Dec 2026: "Turn on the new GUI for everyone ... default to the new with a button on top to bring back the old"):
// the new menu is the default for everyone; a person who pressed "Back to the old menu" keeps the old one on that computer.
// A new key, so every computer starts on the new menu once (the old key only ever held the super admin's try-out choice).
export var FRAME_STORAGE_KEY = 'hub_frame_v2';
export function readFrameChoice(storage, mayUse) {
  if (!mayUse) { return 'old'; }
  try { return storage && storage.getItem(FRAME_STORAGE_KEY) === 'old' ? 'old' : 'new'; } catch (e) { return 'new'; }
}
// the one-time gold strip that tells people about the new menu and the two top-bar buttons; closed once = never again on that computer
export var MENU_TIP_KEY = 'hub_newmenu_tip_v1';
export function writeFrameChoice(storage, v) { try { if (storage) { storage.setItem(FRAME_STORAGE_KEY, v === 'new' ? 'new' : 'old'); } } catch (e) {} }
