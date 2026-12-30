'use client';
// The React side of src/lib/new-screens.js: true while the new Invoices / USA overview are on for this person.
// Never true for anyone but the super admin. Follows the switch at once, on every part of the page that asks.
import { useEffect, useState } from 'react';
import { readNewScreens, NEW_SCREENS_EVENT } from './new-screens';

export function useNewScreens(isSuper) {
  var st = useState(function () { return readNewScreens(isSuper === true); }); var on = st[0]; var setOn = st[1];
  useEffect(function () {
    setOn(readNewScreens(isSuper === true));
    function heard(e) { setOn(isSuper === true && !!(e && e.detail)); }
    window.addEventListener(NEW_SCREENS_EVENT, heard);
    return function () { window.removeEventListener(NEW_SCREENS_EVENT, heard); };
  }, [isSuper]);
  return isSuper === true && on;
}
