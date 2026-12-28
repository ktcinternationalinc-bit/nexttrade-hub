// v55.83-ALT — one line becomes an entry (Max 28 Dec 2026, calendar step 2): "call Dana tomorrow 3pm", "اجتماع مع دانا بكرة الساعة 3 العصر".
// readLine(text, ctx) answers what it understood and what it did not: never a guess. What can be read in two ways is asked (asks), with the
// possible answers as buttons; the screen saves only when nothing is left to ask and somebody presses Save.
//   ctx  = { now (ms), zone (the clock of the reader), me, users: [{ id, name, name_ar }], customers: [{ id, name, name_ar, name_en }], long (can a length be saved) }
//   → { any, type, title, date, time, allDay, clock, clockSaid, people, customer, length, repeat, link, asks: [{ k, words, ar, options: [{ label, set }] }], notes: [words] }
// Everything is read word by word (tokens): a word that was used for the day, the time or a person does not stay in the title.
// Pure: no browser, no database. SWC-safe: var + string concatenation only.
import { CAIRO, NEW_YORK, clockTime, dayWords, momentOf, onClock } from './meeting-clock';
import { plain, cleanLength, weekDay } from './calendar-time';
import { KINDS, KIND_WORD } from './calendar-rules';
import { addDays, addMonthsClamp } from './recurrence';

var KIND_OF = { meeting: 'meeting', meet: 'meeting', اجتماع: 'meeting', الاجتماع: 'meeting', ميتنج: 'meeting', ميتينج: 'meeting', مقابله: 'meeting', نقابل: 'meeting', call: 'call', phone: 'call', مكالمه: 'call', اتصال: 'call', كلم: 'call', اكلم: 'call', نكلم: 'call', اتصل: 'call', visit: 'visit', زياره: 'visit', زور: 'visit', ازور: 'visit', نزور: 'visit',
  task: 'task', todo: 'task', مهمه: 'task', remind: 'reminder', reminder: 'reminder', فكرني: 'reminder', تذكير: 'reminder', افتكر: 'reminder', deadline: 'deadline' };
var DAY_OF = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
  الاحد: 0, الحد: 0, الاثنين: 1, الاتنين: 1, الثلاثاء: 2, التلات: 2, الثلاث: 2, التلاتاء: 2, الاربعاء: 3, الاربع: 3, الخميس: 4, الجمعه: 5, السبت: 6 };
var BARE_DAY = { احد: 0, حد: 0, اثنين: 1, اتنين: 1, ثلاثاء: 2, تلات: 2, اربعاء: 3, اربع: 3, خميس: 4, جمعه: 5, سبت: 6 }; // only after "يوم" or "كل": "اتنين" alone is a number
var MONTH_OF = { january: 1, jan: 1, يناير: 1, february: 2, feb: 2, فبراير: 2, march: 3, mar: 3, مارس: 3, april: 4, apr: 4, ابريل: 4, may: 5, مايو: 5, june: 6, jun: 6, يونيو: 6, يونيه: 6, july: 7, jul: 7, يوليو: 7, يوليه: 7, august: 8, aug: 8, اغسطس: 8, september: 9, sep: 9, sept: 9, سبتمبر: 9,
  october: 10, oct: 10, اكتوبر: 10, november: 11, nov: 11, نوفمبر: 11, december: 12, dec: 12, ديسمبر: 12 };
var TODAY = ['today', 'اليوم', 'النهارده', 'انهارده', 'النهارضه', 'انهارضه']; var TOMORROW = ['tomorrow', 'tmrw', 'tmr', 'tomorow', 'بكره', 'بكرا', 'غدا'];
var AM = ['am', 'a.m', 'ص', 'صباحا', 'الصبح', 'صباح', 'الصباح', 'morning', 'الفجر']; var PM = ['pm', 'p.m', 'م', 'مساء', 'المساء', 'العصر', 'المغرب', 'العشا', 'العشاء', 'afternoon', 'evening']; var NOON = ['الظهر', 'الضهر', 'ظهرا', 'noon', 'midday']; var NIGHT = ['night', 'tonight', 'بالليل', 'بليل', 'ليلا', 'الليل', 'الليله', 'midnight'];
var AT = ['at', '@', 'الساعه', 'ساعه']; var NEXT = ['next', 'الجاي', 'الجايه', 'القادم', 'القادمه', 'المقبل']; var WITH = ['with', 'مع']; var AND = ['and', '&', 'و', '+'];
var NUMBER = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5, واحده: 1, اتنين: 2, اثنين: 2, تلاته: 3, ثلاثه: 3, تلات: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تسعه: 9, عشره: 10, عشر: 10, حداشر: 11, اتناشر: 12 };
var CLOCK_OF = { cairo: CAIRO, egypt: CAIRO, القاهره: CAIRO, مصر: CAIRO, ny: NEW_YORK, nyc: NEW_YORK, est: NEW_YORK, edt: NEW_YORK, et: NEW_YORK, eastern: NEW_YORK, نيويورك: NEW_YORK, امريكا: NEW_YORK };
var FIRM = /^(llc|inc|co|corp|company|ltd|limited|corporation|group|trading|international|industries|شركه|the|for)$/;

function has(l, w) { return l.indexOf(w) !== -1; }
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
function num(w) { return /^\d+(\.\d+)?$/.test(w) ? Number(w) : own(NUMBER, w) || NaN; }
function two(n) { return (n < 10 ? '0' : '') + n; }
function hm(min) { return two(Math.floor(min / 60)) + ':' + two(min % 60); }

// "3pm-4pm" and "3-4pm" become three words; "3pm" stays one
function words(text) {
  return String(text || '').replace(/[،؛]/g, ' , ').replace(/(^|\s)(\d{1,2}(?::\d{2})?\s?(?:am|pm)?)\s?[-–—]\s?(\d{1,2}(?::\d{2})?\s?(?:am|pm)|\d{1,2}:\d{2})(?=\s|$|[,.])/gi, '$1$2 to $3').split(/\s+/).filter(Boolean).map(function (raw) {
    var n = plain(raw).replace(/^[("'“”«]+|[)"'“”»,.!?؟:;]+$/g, ''); return { raw: raw, n: n || raw, used: '' };
  });
}
// the names of a person or a customer as single words; the words that only say what kind of firm it is do not count
function nameWords(s) { return plain(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(function (x) { return x && !FIRM.test(x); }); }

export function readLine(text, ctx) {
  var t = words(text); var asks = []; var notes = [];
  var out = { any: t.length > 0, type: '', title: '', date: '', time: '', allDay: false, clock: ctx.zone, clockSaid: false, people: [ctx.me], customer: '', length: 0, repeat: '', link: '', asks: asks, notes: notes };
  if (!t.length) { return out; }
  var today = onClock(ctx.now, ctx.zone).date; var w = function (i) { return i >= 0 && i < t.length && !t[i].used ? t[i].n : ''; };
  var use = function (i, n) { for (var k = i; k < i + n; k++) { if (t[k]) { t[k].used = 'x'; } } };
  var each = function (f) { for (var i = 0; i < t.length; i++) { if (!t[i].used) { f(i, t[i].n); } } };
  var asked = function (k) { return asks.some(function (a) { return a.k === k; }); };
  var ask = function (k, says, ar, options) { if (!asked(k)) { asks.push({ k: k, words: says, ar: ar, options: options || [] }); } };

  // ---- a link ----
  each(function (i) { if (!out.link && /^https?:\/\/\S+$/i.test(t[i].raw)) { out.link = t[i].raw; use(i, 1); } });

  // ---- how it repeats: "every day", "every monday", "كل يوم" ----
  var dayName = function (x) { var d = own(DAY_OF, x); return d === undefined ? own(BARE_DAY, x) : d; };
  each(function (i, n) {
    if (n === 'daily' || n === 'يوميا') { out.repeat = 'daily'; if (n !== 'daily' || !w(i + 1) || own(KIND_OF, w(i + 1))) { use(i, 1); } return; } // "daily review" keeps its name
    if (n === 'weekly' || n === 'اسبوعيا') { out.repeat = 'weekly'; use(i, 1); return; } if (n === 'monthly' || n === 'شهريا') { out.repeat = 'monthly'; use(i, 1); return; }
    if (n !== 'every' && n !== 'each' && n !== 'كل') { return; } var a = w(i + 1); var d = dayName(a);
    if (a === 'يوم' && dayName(w(i + 2)) !== undefined) { out.repeat = 'weekly'; t[i + 2].day = dayName(w(i + 2)); use(i, 2); }
    else if (a === 'day' || a === 'يوم') { out.repeat = 'daily'; use(i, 2); }
    else if (a === 'week' || a === 'اسبوع') { out.repeat = 'weekly'; use(i, 2); } else if (a === 'month' || a === 'شهر') { out.repeat = 'monthly'; use(i, 2); }
    else if ((a === 'two' || a === '2') && /^weeks?$/.test(w(i + 2))) { out.repeat = 'biweekly'; use(i, 3); } else if (a === 'اسبوعين') { out.repeat = 'biweekly'; use(i, 2); }
    else if (d !== undefined) { out.repeat = 'weekly'; t[i + 1].day = d; use(i, 1); if (has(AND, w(i + 2)) && dayName(w(i + 3)) !== undefined) { notes.push('Two days of the week are two entries. Make them one after the other.'); use(i + 2, 2); } }
  });

  // ---- how long: "for 30 minutes", "for an hour", "نص ساعة"; and "in 2 hours" = from now ----
  var unit = function (n) { return /^(min|mins|minute|minutes|دقيقه|دقايق|دقائق)$/.test(n) ? 1 : /^(hour|hours|hr|hrs|ساعه|ساعات)$/.test(n) ? 60 : 0; };
  var half = function (k) { return w(k) === 'ونص' || w(k) === 'ونصف' ? 1 : w(k) === 'and' && w(k + 1) === 'a' && w(k + 2) === 'half' ? 3 : 0; };
  var span = function (i) { // → [minutes, how many words]
    var n = w(i); var m = n.match(/^(\d+(?:\.\d+)?)(min|mins|m|h|hr|hrs)$/); if (m) { return [m[2].charAt(0) === 'h' ? Number(m[1]) * 60 : Number(m[1]), 1]; }
    if (n === 'half' && has(['a', 'an'], w(i + 1)) && unit(w(i + 2)) === 60) { return [30, 3]; } if (has(['half', 'نص', 'نصف'], n) && unit(w(i + 1)) === 60) { return [30, 2]; } if (n === 'ربع' && unit(w(i + 1)) === 60) { return [15, 2]; }
    if (n === 'ساعتين') { return [half(i + 1) ? 150 : 120, 1 + half(i + 1)]; } if (n === 'ساعه') { return [half(i + 1) ? 90 : 60, 1 + half(i + 1)]; }
    var v = num(n); var u = isFinite(v) ? unit(w(i + 1)) : 0; if (!u) { return null; } var x = u === 60 ? half(i + 2) : 0; return [v * u + (x ? 30 : 0), 2 + x];
  };
  each(function (i, n) {
    var s; var atClock = function (k) { return w(k) === 'ساعه' && isFinite(num(w(k + 1))); }; // "ساعة 3" = at three
    if ((n === 'in' || n === 'بعد') && !out.date && !out.time) {
      s = atClock(i + 1) ? null : span(i + 1); if (s) { var c = onClock(Math.ceil((ctx.now + s[0] * 60000) / 300000) * 300000, ctx.zone); out.date = c.date; out.time = c.time; use(i, 1 + s[1]); }
      return;
    }
    if (out.length) { return; } var said = has(['for', 'لمده', 'مدته', 'مدتها'], n) ? 1 : 0; if (atClock(i + said)) { return; }
    s = span(i + said); if (s && cleanLength(s[0])) { out.length = s[0]; use(i, s[1] + said); }
  });

  // ---- the day ----
  var askDay = function (says, days) { ask('date', says, 'أنهي يوم؟', days.map(function (d) { return { label: dayWords(d), set: { date: d } }; })); };
  var coming = function (d) { return addDays(today, (d - weekDay(today) + 7) % 7); };
  var monthDay = function (m, d, y) { // the next time this day comes; '' = there is no such day
    var s = (y || today.slice(0, 4)) + '-' + two(m) + '-' + two(d); if (m < 1 || m > 12 || d < 1 || d > 31 || addDays(s, 0) !== s) { return ''; } return y || s >= today ? s : (Number(today.slice(0, 4)) + 1) + s.slice(4);
  };
  var ordinal = function (n) { var m = n.match(/^(\d{1,2})(?:st|nd|rd|th)$/); return m ? +m[1] : 0; }; var dayNumber = function (n) { return ordinal(n) || (/^\d{1,2}$/.test(n) && +n >= 1 && +n <= 31 ? +n : 0); };
  var year = function (i) { return /^20\d\d$/.test(w(i)) ? +w(i) : 0; }; var dayDone = !!out.date;
  var PART = AM.concat(PM, NOON, NIGHT); var time2 = function (i) { return has(PART, w(i)) || /^:\d\d/.test(w(i)); };
  each(function (i, n) {
    if (dayDone || asked('date')) { return; } var m; var d; var y; var front = has(['on', 'this', 'يوم', 'في', 'the'], w(i - 1)) ? (w(i - 1) === 'the' && w(i - 2) === 'on' ? 2 : 1) : 0;
    var take = function (k, day) { use(i - front, k + front); if (day) { out.date = day; dayDone = true; } };
    var none = function (k) { take(k, ''); ask('date', 'This day is not in the calendar. Which day?', 'اليوم ده مش موجود. أنهي يوم؟', []); };
    if (has(TODAY, n)) { take(1, today); return; }
    if (n === 'tonight' || n === 'الليله') { t[i].night = true; take(1, today); return; }
    if ((n === 'after' && w(i + 1) === 'tomorrow') || (n === 'بعد' && has(TOMORROW.concat(['غد']), w(i + 1)))) { if (w(i - 1) === 'day') { use(w(i - 2) === 'the' ? i - 2 : i - 1, 2); } take(2, addDays(today, 2)); return; }
    if (has(TOMORROW, n)) { take(1, addDays(today, 1)); return; }
    if (n === 'in' || n === 'بعد') { // "in 3 days", "بعد يومين"
      var one = w(i + 1); if (one === 'يومين') { take(2, addDays(today, 2)); return; } if (one === 'اسبوع') { take(2, addDays(today, 7)); return; } if (one === 'اسبوعين') { take(2, addDays(today, 14)); return; } if (one === 'شهر') { take(2, addMonthsClamp(today, 1)); return; }
      var v = num(one); var x = w(i + 2); if (v >= 1 && v === Math.floor(v) && v < 400) { if (/^(days?|ايام|يوم)$/.test(x)) { take(3, addDays(today, v)); } else if (/^(weeks?|اسابيع|اسبوع)$/.test(x)) { take(3, addDays(today, 7 * v)); } else if (/^months?$/.test(x)) { take(3, addMonthsClamp(today, v)); } }
      return;
    }
    var wk = n === 'next' ? w(i + 1) : has(NEXT, w(i + 1)) ? n : ''; // "next week", "الاسبوع الجاي"
    if (/^(week|الاسبوع)$/.test(wk)) { take(2, ''); var sun = addDays(coming(0), weekDay(today) === 0 ? 7 : 0); askDay('Which day next week?', [0, 1, 2, 3, 4, 5, 6].map(function (k) { return addDays(sun, k); })); return; }
    if (/^(month|الشهر)$/.test(wk)) { take(2, ''); ask('date', 'Which day next month?', 'أنهي يوم الشهر الجاي؟', []); return; }
    m = n.match(/^(20\d\d)-(\d{1,2})-(\d{1,2})$/); if (m) { d = monthDay(+m[2], +m[3], +m[1]); if (d) { take(1, d); } else { none(1); } return; }
    m = n.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|20\d\d))?$/); // 14/1 is clear, 5/1 is not
    if (m) {
      y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0; var both = [monthDay(+m[1], +m[2], y), monthDay(+m[2], +m[1], y)].filter(function (q, k, a) { return q && a.indexOf(q) === k; });
      if (!both.length) { none(1); } else if (both.length === 1) { take(1, both[0]); } else { take(1, ''); askDay('“' + n + '” can be two days. Which one?', both); } return;
    }
    var mo = own(MONTH_OF, n); var dn = mo ? dayNumber(w(i + 1)) : 0; // "jan 14", "14 january", "the 14th of january"
    if (dn && !time2(i + 2)) { y = year(i + 2); d = monthDay(mo, dn, y); if (d) { take(y ? 3 : 2, d); } else { none(y ? 3 : 2); } return; }
    dn = dayNumber(n); var of = has(['of', 'من'], w(i + 1)) ? 1 : 0; mo = dn ? own(MONTH_OF, w(i + 1 + of)) : 0;
    if (mo) { y = year(i + 2 + of); d = monthDay(mo, dn, y); if (d) { take(2 + of + (y ? 1 : 0), d); } else { none(2 + of); } return; }
    if (ordinal(n) || (dn && w(i - 1) === 'يوم' && !time2(i + 1))) { // "the 14th", "يوم 14": the next one
      for (var k = 0; k < 13; k++) { d = addMonthsClamp(today.slice(0, 7) + '-01', k).slice(0, 8) + two(dn); if (addDays(d, 0) === d && d >= today) { take(1, d); return; } } return;
    }
    var wd = t[i].day !== undefined ? t[i].day : own(DAY_OF, n); if (wd === undefined && w(i - 1) === 'يوم') { wd = own(BARE_DAY, n); } if (wd === undefined) { return; }
    d = coming(wd); var nb = has(NEXT, w(i - 1)); var na = has(NEXT, w(i + 1)); // "next friday" can be the one of this week or the one after it
    if (nb || na) { if (nb && w(i - 2) === 'on') { use(i - 2, 1); } if (nb) { use(i - 1, 1); } take(na ? 2 : 1, d === today ? addDays(d, 7) : ''); if (d !== today) { askDay('Which one do you mean?', [d, addDays(d, 7)]); } return; }
    if (d === today && !out.repeat) { take(1, ''); askDay('Today, or in a week?', [d, addDays(d, 7)]); } else { take(1, d); }
  });

  // ---- the time ----
  // The words beside a number say morning or afternoon ("9 in the morning"); a number that says nothing is asked.
  var part = ''; var night = t.some(function (x) { return x.night; });
  each(function (i, n) { var p = has(NOON, n) ? 'noon' : has(NIGHT, n) ? 'night' : has(AM, n) ? 'am' : has(PM, n) ? 'pm' : ''; if (p && !/^(م|ص|am|pm|a\.m|p\.m)$/.test(n)) { t[i].part = p; part = part || p; } }); if (!part && night) { part = 'night'; }
  var clockWord = function (i, sure) { // a number that is a time → { h, m, half: 'am' | 'pm' | '', n (words), clear }
    var n = w(i); var m = n.match(/^(\d{1,2})(?:[:.](\d{2}))?(am|pm|a|p|ص|م)?$/); var v;
    if (m) { v = { h: +m[1], m: +(m[2] || 0), half: /^(a|am|ص)$/.test(m[3] || '') ? 'am' : m[3] ? 'pm' : '', n: 1, clear: !!m[3] || (!!m[2] && n.indexOf(':') > 0) }; } else if (sure && own(NUMBER, n) >= 1) { v = { h: own(NUMBER, n), m: 0, half: '', n: 1, clear: false }; } else { return null; }
    var a = w(i + v.n); if (!v.m) { if (a === 'ونص' || a === 'ونصف') { v.m = 30; v.n++; } else if (a === 'وربع') { v.m = 15; v.n++; } else if (a === 'وتلت') { v.m = 20; v.n++; } else if (a === 'الا' && w(i + v.n + 1) === 'ربع') { v.m = -15; v.n += 2; } }
    a = w(i + v.n); if (!v.half && /^(am|a\.m|ص)$/.test(a)) { v.half = 'am'; v.n++; v.clear = true; } else if (!v.half && /^(pm|p\.m|م)$/.test(a)) { v.half = 'pm'; v.n++; v.clear = true; } else if (a === "o'clock" || a === 'oclock') { v.n++; v.clear = true; }
    var d = has(['in', 'at', 'في'], w(i + v.n)) ? 1 : 0; if (d && w(i + v.n + d) === 'the') { d++; } var p = w(i + v.n + d) ? t[i + v.n + d].part : ''; if (p) { v.clear = true; v.beside = p; v.n += d + 1; }
    return v.h > 23 || v.m > 59 || (!v.clear && !sure) ? null : v;
  };
  var minutes = function (v) { // of the day; NaN when it can be the morning or the afternoon
    if (v.h > 12 || v.h === 0) { return v.h * 60 + v.m; } var p = v.beside || part; var h2 = v.half || (p === 'am' || p === 'pm' ? p : p === 'noon' ? (v.h === 10 || v.h === 11 ? 'am' : 'pm') : p === 'night' && v.h >= 6 && v.h < 12 ? 'pm' : '');
    return h2 ? (v.h % 12 + (h2 === 'pm' ? 12 : 0)) * 60 + v.m : NaN;
  };
  var last = -1; var twelve = function (v) { return ((v.h % 12) * 60 + v.m + 720) % 720; };
  each(function (i, n) {
    if (out.time || last !== -1) { return; }
    var lead = has(AT, n) ? 1 : n === 'from' || n === 'من' ? (has(AT, w(i + 1)) ? 2 : 1) : 0; var from = lead > 0 && !has(AT, n);
    var v = clockWord(i + lead, lead > 0 || (/^\d/.test(n) && has(['to', 'till', 'until'], w(i + 1)) && !!clockWord(i + 2, false))); if (!v) { return; } var k = i + lead + v.n; var to = has(['to', 'till', 'until', 'ل', 'الي', 'لحد', 'لغايه'], w(k)) ? (has(AT, w(k + 1)) ? 2 : 1) : 0;
    if (!to && /^ل\d/.test(w(k))) { t[k].n = t[k].n.slice(1); to = 0; } else if (!to) { to = -1; } var e = to >= 0 ? clockWord(k + to, true) : null;
    if (from && !e && !v.clear) { return; } // "from 3 suppliers"
    var a = minutes(v); var b = e ? minutes(e) : NaN;
    if (e) { // "3 to 4pm": the first one is before the second one
      if (!v.half && !v.beside && v.h <= 12 && v.h > 0 && isFinite(b)) { a = twelve(v) + (twelve(v) + 720 < b ? 720 : 0); if (a >= b) { a = NaN; } }
      if (isFinite(a) && !isFinite(b)) { b = twelve(e); while (b <= a) { b += 720; } }
      out.length = out.length || cleanLength(isFinite(a) && isFinite(b) ? (b - a + 1440) % 1440 : (twelve(e) - twelve(v) + 720) % 720);
    }
    use(i, lead + v.n); if (e) { use(k, to + e.n); } last = e ? k + to + e.n : k;
    if (isFinite(a)) { out.time = hm((a + 1440) % 1440); return; }
    var o = [hm(twelve(v)), hm(twelve(v) + 720)]; if ((v.h >= 1 && v.h < 7) || v.h === 12) { o.reverse(); }
    ask('time', 'Morning or afternoon?', 'الصبح ولا بعد الضهر؟', o.map(function (q) { return { label: clockTime(q), set: { time: q } }; }));
  });
  if (!out.time && !asked('time')) { each(function (i, n) { if (!out.time && (n === 'noon' || n === 'midday')) { out.time = '12:00'; var b = has(AT, w(i - 1)) ? 1 : 0; use(i - b, 1 + b); last = i + 1; } }); }
  each(function (i, n) { if ((n === 'all' || n === 'whole') && w(i + 1) === 'day') { out.allDay = true; use(has(['the', 'for'], w(i - 1)) ? i - 1 : i, has(['the', 'for'], w(i - 1)) ? 3 : 2); } if (n === 'طول' && has(TODAY.concat(['يوم']), w(i + 1))) { out.allDay = true; use(i, 2); } });
  // the words that say the part of the day go with the time: "in the afternoon", "tomorrow morning"
  each(function (i) { if (!t[i].part) { return; } var b = w(i - 1) === 'the' ? 1 : 0; if (has(['in', 'at', 'في'], w(i - 1 - b))) { b++; } use(i - b, 1 + b); });

  if (out.repeat && !asked('date') && !asked('time')) { // the first one that is still to come
    var over = function (d) { return !!out.time && momentOf(d, out.time, out.clock) <= ctx.now; };
    if (out.repeat === 'daily' && !out.date) { out.date = over(today) ? addDays(today, 1) : today; } else if (out.repeat === 'weekly' && out.date === today && over(today)) { out.date = addDays(today, 7); }
  }

  // ---- on which clock: right after the time ("3pm cairo"), or said with "time" ("cairo time", "بتوقيت القاهرة") ----
  each(function (i, n) {
    if (out.clockSaid) { return; } var z = own(CLOCK_OF, n); var len = 1; if (n === 'new' && w(i + 1) === 'york') { z = NEW_YORK; len = 2; } if (!z) { return; }
    var after = w(i + len) === 'time' ? 1 : 0; var front = has(['بتوقيت', 'توقيت'], w(i - 1)) ? 1 : 0; if (!after && !front && i !== last) { return; }
    out.clock = z; out.clockSaid = true; use(i - front, len + after + front);
  });

  // ---- what it is ----
  each(function (i, n) {
    var k = out.type ? '' : own(KIND_OF, n); if (!k || (n === 'phone' && w(i + 1) !== 'call')) { return; }
    out.type = k; t[i].kind = true; if (has(['remind', 'فكرني', 'افتكر'], n)) { use(i, w(i + 1) === 'me' ? (has(['to', 'about', 'of'], w(i + 2)) ? 3 : 2) : 1); } if (n === 'phone') { t[i + 1].kind = true; }
  });

  // ---- who is on it ----
  var people = (ctx.users || []).map(function (u) { return { id: u.id, name: u.name, full: [nameWords(u.name), nameWords(u.name_ar)].filter(function (x) { return x.length; }) }; });
  var bare = function (n) { return /^[وبل]./.test(n) ? n.slice(1) : ''; }; // "ودانا" = and Dana
  var whoAt = function (i) { // → { hits, n }: a full name first, then a first name
    var best = { hits: [], n: 0 }; [w(i), bare(w(i))].forEach(function (one) {
      if (!one || best.hits.length) { return; }
      people.forEach(function (p) { p.full.forEach(function (f) { if (f[0] !== one) { return; } var k = 1; while (k < f.length && w(i + k) === f[k]) { k++; } if (k > best.n) { best = { hits: [p], n: k }; } else if (k === best.n && best.hits.indexOf(p) === -1) { best.hits.push(p); } }); });
    }); return best;
  };
  each(function (i, n) {
    if (t[i].kind || t[i].who) { return; } var r = whoAt(i); if (!r.hits.length) { return; } var lead = has(WITH, w(i - 1)) || t[i].after; // "with Dana, Sam and Lee"
    if (has(WITH, w(i - 1))) { t[i - 1].gone = true; } for (var k = i; k < i + r.n; k++) { t[k].who = true; if (lead) { t[k].gone = true; } }
    var nx = i + r.n; if (has(AND.concat([',']), w(nx))) { if (whoAt(nx + 1).hits.length && lead) { t[nx].gone = true; t[nx + 1].after = true; } } else if (lead && whoAt(nx).hits.length) { t[nx].after = true; }
    if (r.hits.length === 1) { if (out.people.indexOf(r.hits[0].id) === -1) { out.people.push(r.hits[0].id); } return; }
    var name = t[i].raw.replace(/[,.،]+$/, ''); ask('who:' + n, 'Which ' + name + '?', 'أنهي ' + name + '؟', r.hits.map(function (p) { return { label: p.name, set: { add: p.id } }; }));
  });

  // ---- the customer ----
  var best = null; var near = []; (ctx.customers || []).forEach(function (c) { [c.name, c.name_en, c.name_ar].forEach(function (nm) {
    var f = nameWords(nm); if (!f.length || f.join('').length < 3) { return; }
    each(function (i) { if (t[i].who || t[i].kind) { return; } var k = 0; while (k < f.length && w(i + k) && nameWords(w(i + k))[0] === f[k]) { k++; }
      if (k === 1 && !(t[i - 1] && (t[i - 1].kind || has(WITH.concat(['for', 'to', 'customer', 'client', 'العميل']), w(i - 1))))) { k = 0; } // one word alone is a customer only after "visit", "with" ...
      if (k === 1 && f.length > 1) { if (w(i).length > 3 && !near.some(function (q) { return q.id === c.id; })) { near.push(c); } k = 0; } if (!k) { return; } if (!best || k > best.k) { best = { k: k, at: i, list: [c] }; } else if (k === best.k && best.list.every(function (q) { return q.id !== c.id; })) { best.list.push(c); } });
  }); });

  var pick = function (l) { ask('customer', 'Which customer?', 'أنهي عميل؟', l.map(function (c) { return { label: c.name, set: { customer: c.id } }; }).concat([{ label: 'None of them', set: { customer: '' } }])); };
  if (best && best.list.length === 1) { out.customer = best.list[0].id; } else if (best && best.list.length < 9) { pick(best.list); } else if (!best && near.length && near.length < 9) { pick(near); }

  // ---- "with" somebody who is not in the Hub: asked ----
  each(function (i, n) {
    if (!has(WITH, n) || t[i].gone || !w(i + 1) || t[i + 1].who || asked('customer') || (best && best.at <= i + 1 && best.at + best.k > i + 1)) { return; } var name = t[i + 1].raw.replace(/[,.،]+$/, '');
    if (/^(the|a|an|our|my|their|all|everybody|everyone|كل|ال.*)$/.test(w(i + 1)) || /^\d/.test(name)) { return; }
    ask('stranger', '“' + name + '” is nobody in the Hub.', 'الاسم ده مش موجود في الـHub.', [{ label: 'Keep it in the title', set: { stranger: true } }]);
  });

  // ---- the title: what is left. "with Dana" goes, "call Dana" keeps the name; when nothing else is left, the names stay too ----
  var rest = function (drop) { return t.filter(function (x) { return !x.used && !(drop && x.gone); }).map(function (x) { return x.raw; }).join(' ').replace(/\s+([,،.])/g, '$1').replace(/^[\s,،.:-]+|[\s,،:-]+$/g, '').trim(); };
  var more = t.some(function (x) { return !x.used && !x.gone && !x.kind && !/^(a|an|the|,|and|و)$/.test(x.n); }); var s = rest(more);
  for (var c = 0; c < 2; c++) { s = s.replace(/\s+(on|at|with|in|for|by|and|يوم|في|مع|و|الساعه|الساعة)$/i, ''); } s = s.replace(/^(a|an|on|to)\s+/i, '');
  if (more) { s = s.replace(/^(meeting|task|deadline|reminder|اجتماع|مهمة|مهمه|تذكير)\s+(?!with\b|in\b|at\b|for\b|on\b|مع\b)(about\s+|for\s+)?(?=\S)/i, function (all, k, ab) { return ab ? all : ''; }); } // the kind stands in its own block: "meeting stock count" is "Stock count"
  out.title = s ? s.charAt(0).toUpperCase() + s.slice(1) : '';

  // ---- what is missing ----
  if (!out.type) { ask('type', 'What is it?', 'ده إيه؟', KINDS.map(function (k) { return { label: KIND_WORD[k], set: { type: k } }; })); }
  if (!out.date && !asked('date')) { ask('date', 'Which day?', 'أنهي يوم؟', [{ label: 'Today', set: { date: today } }, { label: 'Tomorrow', set: { date: addDays(today, 1) } }]); }
  if (!out.time && !out.allDay && !asked('time')) { ask('time', 'What time?', 'الساعة كام؟', []); }
  if (!out.title) { ask('title', 'What is it about?', 'عن إيه؟', []); }
  if (out.length && !ctx.long) { notes.push('How long it takes cannot be saved yet.'); out.length = 0; }
  if (out.allDay) { out.time = ''; out.length = 0; }
  return out;
}

// What was read, with what the person pressed or typed in the box on top of it. asks = what is still open.
export function withAnswers(read, over, nowMs) {
  var o = over || {}; var out = Object.assign({}, read); ['type', 'title', 'date', 'time', 'allDay', 'clock', 'customer', 'length', 'repeat', 'link', 'place', 'about', 'every', 'until'].forEach(function (k) { if (o[k] !== undefined) { out[k] = o[k]; } });
  var who = o.who || {}; out.people = o.people || read.people.concat(Object.keys(who).map(function (k) { return who[k]; })).filter(function (p, i, a) { return p && a.indexOf(p) === i; });
  if (out.allDay) { out.time = ''; out.length = 0; }
  out.asks = read.asks.filter(function (a) {
    if (a.k === 'time') { return !out.time && !out.allDay; } if (a.k === 'date') { return !out.date; } if (a.k === 'type') { return !out.type; } if (a.k === 'title') { return !String(out.title || '').trim(); }
    if (a.k === 'customer') { return o.customer === undefined; } if (a.k === 'stranger') { return !o.stranger && !o.people; } return !who[a.k] && !o.people;
  });
  if (!String(out.title || '').trim() && !out.asks.some(function (a) { return a.k === 'title'; })) { out.asks.push({ k: 'title', words: 'What is it about?', ar: 'عن إيه؟', options: [] }); }
  if (out.date && out.time && momentOf(out.date, out.time, out.clock) <= nowMs) { out.asks.push({ k: 'past', words: dayWords(out.date) + ', ' + clockTime(out.time) + ' has passed already. Choose another day or time.', ar: 'الميعاد ده عدّى', options: [] }); }
  return out;
}
