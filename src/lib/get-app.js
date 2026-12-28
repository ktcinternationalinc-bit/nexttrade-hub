// v55.83-AKG — the Hub on your phone: the one link, its code to scan, and who is still asked to get it.
// Max 25 Dec 2026: "Please send a message to those who have not download the phone app. A button so they can download it", and, the
// same day: "there should be a link there showing all the time until they'll download it themselves".
// Pure: no screen, no database. The screens are in components/GetPhoneApp.jsx and app/phone/page.jsx.
export var PHONE_PAGE = 'https://hub.ktcus.com/phone';
export var PHONE_PAGE_WORDS = 'hub.ktcus.com/phone';

// The code for the camera, drawn once and kept as text (the Hub needs no extra package for it). It says exactly PHONE_PAGE: the test
// draws it back into squares and reads it. Changing PHONE_PAGE means drawing a new code.
export var QR_SIZE = 29;
export var QR_PATH = 'M0 0h7v1h-7zM9 0h1v1h-1zM14 0h1v1h-1zM19 0h1v1h-1zM22 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM8 1h1v1h-1zM10 1h2v1h-2zM13 1h1v1h-1zM17 1h1v1h-1zM19 1h2v1h-2zM22 1h1v1h-1zM28 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM9 2h3v1h-3zM15 2h1v1h-1zM18 2h2v1h-2zM22 2h1v1h-1zM24 2h3v1h-3zM28 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM10 3h1v1h-1zM13 3h1v1h-1zM16 3h1v1h-1zM18 3h1v1h-1zM22 3h1v1h-1zM24 3h3v1h-3zM28 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h1v1h-1zM10 4h4v1h-4zM16 4h5v1h-5zM22 4h1v1h-1zM24 4h3v1h-3zM28 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM12 5h1v1h-1zM14 5h4v1h-4zM19 5h2v1h-2zM22 5h1v1h-1zM28 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h7v1h-7zM9 7h1v1h-1zM11 7h2v1h-2zM15 7h1v1h-1zM17 7h1v1h-1zM19 7h2v1h-2zM0 8h1v1h-1zM2 8h1v1h-1zM4 8h1v1h-1zM6 8h1v1h-1zM10 8h1v1h-1zM16 8h2v1h-2zM19 8h2v1h-2zM24 8h1v1h-1zM27 8h1v1h-1zM1 9h1v1h-1zM3 9h2v1h-2zM10 9h2v1h-2zM13 9h1v1h-1zM15 9h2v1h-2zM20 9h3v1h-3zM25 9h1v1h-1zM28 9h1v1h-1zM0 10h4v1h-4zM5 10h2v1h-2zM8 10h1v1h-1zM11 10h2v1h-2zM14 10h4v1h-4zM26 10h3v1h-3zM4 11h2v1h-2zM7 11h1v1h-1zM10 11h5v1h-5zM16 11h3v1h-3zM20 11h1v1h-1zM22 11h1v1h-1zM24 11h1v1h-1zM27 11h1v1h-1zM1 12h1v1h-1zM4 12h6v1h-6zM14 12h2v1h-2zM17 12h1v1h-1zM19 12h4v1h-4zM25 12h1v1h-1zM27 12h2v1h-2zM2 13h4v1h-4zM8 13h2v1h-2zM12 13h1v1h-1zM14 13h2v1h-2zM20 13h1v1h-1zM22 13h2v1h-2zM25 13h1v1h-1zM28 13h1v1h-1zM2 14h2v1h-2zM6 14h1v1h-1zM8 14h1v1h-1zM13 14h1v1h-1zM17 14h1v1h-1zM21 14h2v1h-2zM25 14h1v1h-1zM27 14h2v1h-2zM0 15h1v1h-1zM3 15h2v1h-2zM7 15h4v1h-4zM12 15h1v1h-1zM15 15h1v1h-1zM17 15h1v1h-1zM21 15h1v1h-1zM23 15h1v1h-1zM25 15h1v1h-1zM27 15h1v1h-1zM0 16h2v1h-2zM3 16h6v1h-6zM11 16h1v1h-1zM16 16h2v1h-2zM20 16h3v1h-3zM25 16h1v1h-1zM27 16h2v1h-2zM1 17h2v1h-2zM4 17h2v1h-2zM8 17h1v1h-1zM11 17h3v1h-3zM15 17h3v1h-3zM20 17h3v1h-3zM25 17h2v1h-2zM28 17h1v1h-1zM0 18h1v1h-1zM2 18h5v1h-5zM9 18h1v1h-1zM12 18h1v1h-1zM14 18h3v1h-3zM20 18h1v1h-1zM22 18h3v1h-3zM27 18h2v1h-2zM1 19h2v1h-2zM12 19h3v1h-3zM16 19h3v1h-3zM20 19h1v1h-1zM22 19h1v1h-1zM25 19h1v1h-1zM27 19h1v1h-1zM0 20h1v1h-1zM3 20h7v1h-7zM14 20h2v1h-2zM18 20h7v1h-7zM8 21h1v1h-1zM10 21h1v1h-1zM12 21h1v1h-1zM14 21h2v1h-2zM19 21h2v1h-2zM24 21h1v1h-1zM26 21h3v1h-3zM0 22h7v1h-7zM9 22h2v1h-2zM12 22h2v1h-2zM17 22h1v1h-1zM19 22h2v1h-2zM22 22h1v1h-1zM24 22h2v1h-2zM27 22h2v1h-2zM0 23h1v1h-1zM6 23h1v1h-1zM9 23h3v1h-3zM15 23h1v1h-1zM19 23h2v1h-2zM24 23h2v1h-2zM28 23h1v1h-1zM0 24h1v1h-1zM2 24h3v1h-3zM6 24h1v1h-1zM8 24h2v1h-2zM16 24h1v1h-1zM20 24h5v1h-5zM0 25h1v1h-1zM2 25h3v1h-3zM6 25h1v1h-1zM10 25h3v1h-3zM15 25h3v1h-3zM20 25h1v1h-1zM24 25h1v1h-1zM26 25h1v1h-1zM0 26h1v1h-1zM2 26h3v1h-3zM6 26h1v1h-1zM8 26h2v1h-2zM12 26h1v1h-1zM14 26h3v1h-3zM18 26h1v1h-1zM20 26h2v1h-2zM23 26h3v1h-3zM28 26h1v1h-1zM0 27h1v1h-1zM6 27h1v1h-1zM9 27h1v1h-1zM11 27h1v1h-1zM13 27h2v1h-2zM16 27h3v1h-3zM20 27h1v1h-1zM23 27h1v1h-1zM27 27h1v1h-1zM0 28h7v1h-7zM8 28h1v1h-1zM14 28h2v1h-2zM18 28h5v1h-5zM27 28h2v1h-2z';

// What kind of screen opened the page?
//   iphone        Safari on an iPhone or iPad: the steps of Safari
//   iphone_other  another app on an iPhone (Chrome, or the browser inside Gmail or WhatsApp): the steps there, or open it in Safari
//   android       Chrome and its relatives on an Android phone: one press installs it
//   android_app   the browser inside another app on an Android phone: open it in Chrome first
//   computer      not a phone: show the code
// v55.83-AMA: asDesktop = an Android phone with "Desktop site" on (isPhoneInDesktopMode in desktop-mode.js); it does not say Android itself
export function phoneKind(ua, touchPoints, asDesktop) {
  var s = String(ua || '');
  var ios = /iPhone|iPad|iPod/i.test(s) || (/Macintosh/i.test(s) && Number(touchPoints) > 1);
  if (ios) { return /Version\/[\d.]+.*Safari\//i.test(s) && !/CriOS|FxiOS|EdgiOS|GSA|OPiOS|DuckDuckGo/i.test(s) ? 'iphone' : 'iphone_other'; }
  if (/Android/i.test(s)) { return /; wv\)|FBAN|FBAV|Instagram/i.test(s) ? 'android_app' : 'android'; }
  return asDesktop === true ? 'android' : 'computer';
}

// Android: this link opens the page in Chrome itself, whatever app the phone is in now
export var CHROME_LINK = 'intent://hub.ktcus.com/phone#Intent;scheme=https;package=com.android.chrome;end';

// On a computer: is this person still asked to get the Hub on the phone? Only when the Hub itself says that no phone or tablet of
// theirs rings. Not known (the Hub did not answer) = not asked. A phone has its own bar for this (gateState in phone-alerts.js).
export function askForPhone(d) {
  var x = d || {};
  if (!x.signedIn || x.serverReady !== true) { return false; }
  if (x.isIos || x.isAndroid) { return false; }
  return x.phoneOn === false;
}

// v55.83-AKH — the line on Home, on top of the work feed (Max 25 Dec 2026: "There should be a link about it somewhere ... on their feed").
// 'box' = a computer: the message with the code. 'page' = a phone, still in its browser: the download page itself. '' = no line: a phone
// of theirs rings, the Hub did not say, or this already is the app on the phone (its own bar asks for Turn on there).
export function feedLink(d) {
  var x = d || {};
  if (!x.signedIn || x.serverReady !== true || x.phoneOn !== false) { return ''; }
  if (x.isIos || x.isAndroid) { return x.standalone ? '' : 'page'; }
  return 'box';
}

// The message opens by itself once a day on a computer; the tab at the side stays all the time.
export var ASK_AGAIN_MS = 20 * 60 * 60 * 1000;
export var ASKED_KEY = 'ktc-hub-get-phone-app';
export function openByItself(lastMs, nowMs) {
  var last = Number(lastMs);
  if (!(last > 0) || last > nowMs) { return true; }
  return nowMs - last >= ASK_AGAIN_MS;
}

// v55.83-AKN — BOTH places. Max 26 Dec 2026: "gets alerts and instructions until he has downloaded in both places". Where this person
// gets alerts now, and which kind of screen this is: { phone, computer, here }. null = nothing to ask: both are on, the Hub did not say,
// or the owner switched this device off.
export function placesLeft(d) {
  var x = d || {};
  if (!x.signedIn || x.serverReady !== true || x.ownerOff || typeof x.phoneOn !== 'boolean' || typeof x.computerOn !== 'boolean') { return null; }
  var carried = !!(x.isIos || x.isAndroid);
  var p = { phone: x.phoneOn || (carried && x.subscribed === true), computer: x.computerOn || (!carried && x.subscribed === true), here: carried ? 'phone' : 'computer' };
  return p.phone && p.computer ? null : p;
}
