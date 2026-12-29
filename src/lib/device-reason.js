// v55.83-AMJ — why a phone or a computer of a person gets no alerts (Max 29 Dec 2026: "who has not downloaded the hb alerts on computer and phone....",
// and "Yes, build it" to the question whether the Hub should show the reason). Until now the reason was known only to the device itself: the owner saw
// "Not set up yet" and nobody knew whether Turn on was never pressed, the phone blocks alerts, or something went wrong.
//
// The device says one of a few fixed words when it is not on: never a text a person typed, no address, no key, no name. It is a line in the Hub's add-only
// record (subject DEV:<person>, kind device_state), so nothing new is needed in the database.
// Pure: no database, no browser. SWC-safe: var + string concatenation only.

export var DEVICE_KIND = 'device_state';
export function deviceSubject(personId) { return 'DEV:' + String(personId || '').toLowerCase(); }

var PLACES = ['phone', 'computer'];
var STATES = ['off', 'blocked', 'ios_install', 'unsupported', 'failed'];
var WHYS = ['', 'app', 'browser', 'closed', 'removed', 'switched_off', 'not_saved', 'no_address'];
var ERROR_NAME = /^[A-Za-z]{2,30}Error$/; // the browser's own name for what went wrong, such as AbortError

// Max 29 Dec 2026, about a phone whose settings showed every switch on: “he is not getting aleres on phone. yet it seems it was turned on”.
// With the Hub installed on an Android phone, Chrome keeps its own copy of the answer and reads the switch of the phone again only when the Hub is
// started from its icon. While that copy says “blocked”, no page may ask again: Turn on cannot bring the question back, and the switch is on already.
export var ANDROID_WAY_OUT = ['1. Close the KTC Hub completely (swipe it away) and open it from its icon.',
  '2. Still blocked: hold the KTC Hub icon, press Uninstall, open hub.ktcus.com/phone in Chrome and install it again. Sign in, press Turn on, then Allow.'];

export function whyOf(e) { var n = String((e && e.name) || ''); return ERROR_NAME.test(n) && n !== 'TypeError' ? n : 'no_address'; }

// what this device should say, or null (it is on, it is not known yet, or another phone of this person rings already).
//   d = the facts PhoneAlerts.jsx has · state = alertState(d) · trouble = { why } of the last try that failed · off = why the Hub's record says off
export function deviceReport(d, state, trouble, off) {
  var x = d || {}; var place = x.isIos || x.isAndroid ? 'phone' : 'computer';
  if (STATES.indexOf(state) === -1) { return null; }
  if (state === 'blocked') { return { place: place, state: state, why: x.isAndroid ? (x.standalone ? 'app' : 'browser') : '' }; } // Android: opened from the icon of the KTC Hub, or in Chrome
  if (state !== 'off') { return { place: place, state: state, why: '' }; }
  if (off === 'removed_by_owner' || off === 'turned_off') { return { place: place, state: 'off', why: off === 'turned_off' ? 'switched_off' : 'removed' }; }
  if (trouble && trouble.why === 'closed') { return { place: place, state: 'off', why: 'closed' }; }
  if (x.permission === 'granted') { return trouble && trouble.why ? { place: place, state: 'failed', why: trouble.why } : null; } // allowed, and still on its way: nothing is known yet
  return { place: place, state: 'off', why: '' };
}
export function reportKey(r) { return r ? r.place + '|' + r.state + '|' + r.why : ''; }

// what the Hub accepts from a screen: these words and nothing else
export function cleanReport(b) {
  var x = b || {}; var place = String(x.place || ''), state = String(x.state || ''), why = String(x.why || '');
  if (PLACES.indexOf(place) === -1 || STATES.indexOf(state) === -1) { return null; }
  if (WHYS.indexOf(why) === -1 && !ERROR_NAME.test(why)) { return null; }
  return { place: place, state: state, why: why };
}

// The words for the owner: { says, todo }. label = what the device is ("Android phone").
export function reasonWords(r) {
  var x = r || {}; var phone = x.place === 'phone'; var ios = /iPhone|iPad/i.test(String(x.label || '')); var it = phone ? 'this phone' : 'this computer';
  var on = 'Open the Hub on ' + it + ', press Turn on, then Allow.';
  if (x.state === 'blocked' && (x.why === 'app' || x.why === 'browser')) {
    return { says: 'Chrome on this phone still holds an old “blocked” for the Hub' + (x.why === 'browser' ? ' (opened in Chrome, not from its icon)' : '') + ', also when every switch of the phone is on.', todo: ANDROID_WAY_OUT.join(' ') };
  }
  if (x.state === 'blocked') {
    return { says: 'Alerts are blocked on ' + it + '.', todo: ios ? 'On the iPhone: Settings, Notifications, KTC Hub, Allow Notifications. Then open the Hub again.'
      : 'In the browser: the sign left of the address, Permissions, Notifications, Allow. Then open the Hub again.' };
  }
  if (x.state === 'ios_install') { return { says: 'The Hub was opened in the browser. An iPhone shows alerts only from the Hub on its Home Screen.', todo: 'In Safari: Share, Add to Home Screen. Open the Hub from there, press Turn on, then Allow.' }; }
  if (x.state === 'unsupported') { return { says: 'The browser that was used cannot show alerts.', todo: phone ? 'Open hub.ktcus.com in Chrome, not from inside WhatsApp or another app.' : 'Open hub.ktcus.com in Chrome or Edge.' }; }
  if (x.state === 'failed' && x.why === 'not_saved') { return { says: 'Alerts are allowed on ' + it + ', but the Hub could not save it.', todo: 'Open the Hub there again. If it stays, tell Claude: “not saved”.' }; }
  if (x.state === 'failed') {
    return { says: 'Alerts are allowed on ' + it + ', but it did not get an address for alerts' + (x.why && x.why !== 'no_address' ? ' (' + x.why + ')' : '') + '.',
      todo: 'Update the browser, try once without VPN or on another network, and open the Hub again. If it stays, tell Claude the word in brackets.' };
  }
  if (x.why === 'closed') { return { says: 'Turn on was pressed, but the question of the browser was closed without Allow.', todo: on }; }
  if (x.why === 'removed') { return { says: 'It was removed in this list.', todo: 'It stays off until somebody presses Turn on there again.' }; }
  if (x.why === 'switched_off') { return { says: 'It was switched off there.', todo: 'It stays off until somebody presses Turn on there again.' }; }
  return { says: 'Turn on was not pressed yet on ' + it + '.', todo: on };
}

var DAY = 86400000;
export var OPENED_DAYS = 30;
// did this sign-in come from a phone (or tablet)? "X11; Linux" is a phone with "Desktop site" on, or a rare Linux computer: only said when nothing better is known
export function openedOn(ua) { var s = String(ua || ''); return !s ? '' : /iPhone|iPad|Android/i.test(s) ? 'phone' : /X11; Linux/i.test(s) && !/CrOS/i.test(s) ? 'maybe_phone' : 'computer'; }

// One reason for each place that is missing: { phone: { says, todo, at, label }, computer: … }.
//   missing = ['phone','computer'] · reports = this person's lines of the record, any order: { at, data } · ended = lines that went off: { label, reason, at, carried }
//   opened = this person's sign-ins: { at, ua }
export function missingReasons(missing, reports, ended, opened, nowMs) {
  var out = {}; var ms = function (v) { var t = Date.parse(v || ''); return isFinite(t) ? t : 0; };
  (missing || []).forEach(function (place) {
    var said = (reports || []).filter(function (r) { return r && r.data && r.data.place === place; }).sort(function (a, b) { return ms(b.at) - ms(a.at); })[0];
    var off = (ended || []).filter(function (e) { return e && e.carried === (place === 'phone'); }).sort(function (a, b) { return ms(b.at) - ms(a.at); })[0];
    var seen = (opened || []).filter(function (o) { var w = openedOn(o.ua); return place === 'phone' ? w === 'phone' || w === 'maybe_phone' : w === 'computer'; }).sort(function (a, b) { return ms(b.at) - ms(a.at); })[0];
    var clean = said ? cleanReport(said.data) : null; var label = said && said.data ? String(said.data.label || '').substring(0, 30) : '';
    if (clean && (!off || ms(said.at) >= ms(off.at))) { var w = reasonWords(Object.assign({ label: label }, clean)); out[place] = { says: w.says, todo: w.todo, at: said.at, label: label, known: true }; return; }
    if (off) {
      out[place] = { says: off.reason === 'gone' ? 'It was on, but the device no longer answers: the browser was removed, its data was cleared, or alerts were taken back.'
        : off.reason === 'signed_out' ? 'It was on. The person signed out there.' : off.reason === 'removed_by_owner' ? 'It was removed in this list.' : 'It was switched off there.',
      todo: off.reason === 'signed_out' ? 'Sign in there again. It comes back by itself.' : 'Open the Hub there, press Turn on, then Allow.', at: off.at, label: off.label || '', known: true };
      return;
    }
    if (seen && (nowMs || Date.now()) - ms(seen.at) < OPENED_DAYS * DAY) {
      var maybe = place === 'phone' && openedOn(seen.ua) === 'maybe_phone';
      out[place] = { says: 'The Hub was opened on ' + (place === 'computer' ? 'a computer' : maybe ? 'what looks like a phone with “Desktop site” on' : 'a phone') + ', but alerts are not on there.', todo: 'The reason shows here after the next time it is opened there.', at: seen.at, label: '', known: false };
      return;
    }
    out[place] = { says: 'The Hub was not opened on a ' + place + ' in the last ' + OPENED_DAYS + ' days.', todo: place === 'phone' ? 'Send the person to hub.ktcus.com/phone.' : 'Open hub.ktcus.com on the computer and sign in.', at: '', label: '', known: true };
  });
  return out;
}
