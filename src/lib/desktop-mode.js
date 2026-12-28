// v55.83-AMA — an Android phone whose browser has "Desktop site" on. It then calls itself a Linux computer ("X11; Linux x86_64") and leaves
// the word Android out, so the Hub took the phone for a computer: the wrong box, and a reminder every day to set up a phone that was set up.
// An iPad that calls itself a Mac is known by its touch screen alone. Here that is not enough: a Linux laptop can have a touch screen too.
// Pure but for the last function, which asks the browser. SWC-safe: var + string concatenation only.

export var DESK_SCREEN_FROM = 1000; // the short side of a screen from which it is a desk screen: phones are about 400, the largest tablets about 930

// the words a phone uses for itself in that mode. A Chromebook says CrOS instead of Linux, and "X11; Ubuntu" is a real computer.
export function saysLinuxComputer(ua) {
  var s = String(ua || '');
  return /X11; Linux/i.test(s) && !/Android|CrOS|Windows|Macintosh/i.test(s);
}

// THE RULE: it says Linux, has a touch screen, no desk screen, and the FINGER is its main pointer. A phone always names the finger first, a laptop with
// a touch screen its touchpad or mouse, so it stays a computer. Hover is not asked: many Samsung phones wrongly have it. Not known = a computer, as before.
export function phoneInDesktopMode(d) {
  var x = d || {};
  return saysLinuxComputer(x.ua) && Number(x.touchPoints) > 1 && x.finger === true && Number(x.shortSide) > 0 && Number(x.shortSide) < DESK_SCREEN_FROM;
}

// the same, asked from this browser
export function isPhoneInDesktopMode(win) {
  try {
    return phoneInDesktopMode({ ua: win.navigator.userAgent, touchPoints: win.navigator.maxTouchPoints,
      finger: win.matchMedia('(pointer: coarse)').matches === true, shortSide: Math.min(Number(win.screen.width), Number(win.screen.height)) });
  } catch (e) { return false; }
}
