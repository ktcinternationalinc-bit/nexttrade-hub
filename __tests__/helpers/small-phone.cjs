// A small calendar app that reads .ics files by the rules of RFC 5545 and 5546, written apart from the code of the Hub (src/lib/calendar-ics.js), so that a
// test can ask: what stands in the phone after these e-mails? It takes the clock changes from the file itself (VTIMEZONE), never from the computer.
// Whatever is not written as the rules want it, it refuses with an error instead of guessing.
function unfold(text) {
  if (!/\r\n$/.test(text) || /[^\r]\n/.test(text)) { throw new Error('lines must end with CR LF'); }
  text.split('\r\n').forEach(function (l) { if (Buffer.byteLength(l, 'utf8') > 75) { throw new Error('a line is longer than 75 bytes: ' + l); } if (/\uFFFD/.test(l)) { throw new Error('a letter was cut in the middle: ' + l); } });
  return text.replace(/\r\n[ \t]/g, '').split('\r\n').filter(Boolean);
}
function line(l) { var m = l.match(/^([A-Z0-9-]+)((?:;[A-Z0-9-]+=(?:"[^"]*"|[^;:"]*))*):(.*)$/); if (!m) { throw new Error('not a line of a calendar file: ' + l); } var p = {}; (m[2].match(/;[A-Z0-9-]+=(?:"[^"]*"|[^;:"]*)/g) || []).forEach(function (x) { var i = x.indexOf('='); p[x.slice(1, i)] = x.slice(i + 1).replace(/^"|"$/g, ''); }); return { name: m[1], p: p, v: m[3] }; }
function words(v) { return v.replace(/\\([\\;,nN])/g, function (_, c) { return c === 'n' || c === 'N' ? '\n' : c; }); }
function read(text) {
  var root = { kids: [], at: {} }; var stack = [root];
  unfold(text).forEach(function (l) {
    var x = line(l); var top = stack[stack.length - 1];
    if (x.name === 'BEGIN') { var k = { type: x.v, kids: [], at: {} }; top.kids.push(k); stack.push(k); return; }
    if (x.name === 'END') { if (top.type !== x.v) { throw new Error('END:' + x.v + ' closes ' + top.type); } stack.pop(); return; }
    (top.at[x.name] = top.at[x.name] || []).push(x);
  });
  if (stack.length !== 1 || root.kids.length !== 1 || root.kids[0].type !== 'VCALENDAR') { throw new Error('one VCALENDAR, closed'); } return root.kids[0];
}
var one = function (c, n) { var l = c.at[n] || []; if (l.length > 1) { throw new Error(n + ' stands there twice'); } return l[0]; };
function utc(v) { var m = v.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z?$/); if (!m) { throw new Error('not a time: ' + v); } return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]); }
function dayOf(v) { if (!/^\d{8}$/.test(v)) { throw new Error('not a day: ' + v); } return v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6); }
function ahead(s) { var m = s.match(/^([+-])(\d\d)(\d\d)$/); if (!m) { throw new Error('not an offset: ' + s); } return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60000; }
function zones(cal) { var out = {}; cal.kids.filter(function (k) { return k.type === 'VTIMEZONE'; }).forEach(function (z) { var id = one(z, 'TZID').v; if (out[id]) { throw new Error('the clock ' + id + ' stands there twice'); } out[id] = z.kids.map(function (k) { return { at: utc(one(k, 'DTSTART').v), from: ahead(one(k, 'TZOFFSETFROM').v), to: ahead(one(k, 'TZOFFSETTO').v) }; }).sort(function (a, b) { return a.at - b.at; }); if (!out[id].length) { throw new Error('a clock without times'); } }); return out; }
function moment(local, z) { var use = z[0].from; z.forEach(function (x) { if (local >= x.at) { use = x.to; } }); return local - use; }
// a day or a time → { day } | { ms, local, zone }
function when(x, v, z) { if (x.p.VALUE === 'DATE') { return { day: dayOf(v) }; } if (/Z$/.test(v)) { if (x.p.TZID) { throw new Error('UTC and a clock'); } return { ms: utc(v), local: utc(v) }; } if (!x.p.TZID) { throw new Error('a time without a clock: ' + v); } if (!z[x.p.TZID]) { throw new Error('the clock ' + x.p.TZID + ' is not in the file'); } return { ms: moment(utc(v), z[x.p.TZID]), local: utc(v), zone: x.p.TZID }; }
function key(w) { return w.day || String(w.ms); }
function add(d, n) { return new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
function monthDays(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function ruleDays(rule, first, last) { // first and last = days on the clock of the entry
  if (first > last) { return { days: [] }; } var r = {}; rule.split(';').forEach(function (x) { var i = x.indexOf('='); if (r[x.slice(0, i)]) { throw new Error('twice in the rule'); } r[x.slice(0, i)] = x.slice(i + 1); }); var n = Number(r.INTERVAL || 1); var out = []; var bad = Object.keys(r).filter(function (k) { return ['FREQ', 'INTERVAL', 'UNTIL', 'BYMONTHDAY', 'BYSETPOS'].indexOf(k) === -1; }); if (bad.length || !(n >= 1)) { throw new Error('rule: ' + rule); }
  if (r.FREQ === 'DAILY' || r.FREQ === 'WEEKLY') { for (var d = first; d <= last; d = add(d, n * (r.FREQ === 'DAILY' ? 1 : 7))) { out.push(d); } }
  else if (r.FREQ === 'MONTHLY') { var y = +first.slice(0, 4), m = +first.slice(5, 7); for (;;) { var days = r.BYMONTHDAY.split(',').map(Number).filter(function (x) { return x <= monthDays(y, m); }); if (r.BYSETPOS) { if (r.BYSETPOS !== '-1') { throw new Error('rule: ' + rule); } days = days.slice(-1); } var ym = y + '-' + ('0' + m).slice(-2); if (ym + '-01' > last) { break; } days.forEach(function (x) { var q = ym + '-' + ('0' + x).slice(-2); if (q >= first && q <= last) { out.push(q); } }); m += n; while (m > 12) { m -= 12; y += 1; } } }
  else { throw new Error('rule: ' + rule); } if (out[0] !== first) { throw new Error('the first day ' + first + ' is not a day of its own rule: ' + rule); } return { days: out, until: r.UNTIL };
}
function phone() {
  var has = {}; var me = { has: has, odd: [] };
  me.take = function (text) {
    var cal = read(text); var method = one(cal, 'METHOD').v; var z = zones(cal); var evs = cal.kids.filter(function (k) { return k.type === 'VEVENT'; }); if (!evs.length || one(cal, 'VERSION').v !== '2.0' || !one(cal, 'PRODID')) { throw new Error('not a whole file'); }
    var ids = {}; evs.forEach(function (e) { ids[one(e, 'UID').v] = 1; }); if (method !== 'PUBLISH' && Object.keys(ids).length !== 1) { throw new Error('one e-mail holds one entry'); }
    var got = evs.map(function (e) {
      var s = one(e, 'DTSTART'), rid = one(e, 'RECURRENCE-ID'), rule = one(e, 'RRULE'), len = one(e, 'DURATION'), seq = one(e, 'SEQUENCE'); if (!one(e, 'DTSTAMP') || !/Z$/.test(one(e, 'DTSTAMP').v)) { throw new Error('no DTSTAMP'); } var a = when(s, s.v, z);
      var many = function (n) { return [].concat.apply([], (e.at[n] || []).map(function (x) { return x.v.split(',').map(function (v) { return when(x, v, z); }); })); }; var m = len ? len.v.match(/^PT(\d+)M$/) : null; if (len && !m) { throw new Error('how long: ' + len.v); }
      if ((method === 'CANCEL') !== (one(e, 'STATUS').v === 'CANCELLED')) { throw new Error('METHOD and STATUS do not say the same'); }
      return { uid: one(e, 'UID').v, seq: seq ? Number(seq.v) : 0, at: a, len: m ? Number(m[1]) : 0, title: words(one(e, 'SUMMARY').v), rid: rid ? when(rid, rid.v, z) : null, rule: rule ? rule.v : '', gone: many('EXDATE'), more: many('RDATE'), z: a.zone ? z[a.zone] : null, busy: one(e, 'TRANSP').v === 'OPAQUE', raw: e };
    });
    var main = got.filter(function (g) { return !g.rid; }); if (method === 'PUBLISH') { Object.keys(has).forEach(function (k) { delete has[k]; }); main.forEach(function (g) { has[g.uid] = { main: g, own: {}, off: {} }; }); return { method: method, got: got }; }
    if (main.length > 1) { throw new Error('two entries of one name'); } var uid = got[0].uid; var old = has[uid];
    if (old && got[0].seq < old.seq) { me.odd.push('an older number: thrown away'); return { method: method, got: got }; }
    if (main.length) { if (method === 'CANCEL') { delete has[uid]; return { method: method, got: got }; } has[uid] = { seq: main[0].seq, main: main[0], own: {}, off: {} }; got.filter(function (g) { return g.rid; }).forEach(function (g) { has[uid].own[key(g.rid)] = g; }); return { method: method, got: got }; }
    if (!old) { if (method === 'CANCEL') { return { method: method, got: got }; } old = has[uid] = { main: null, own: {}, off: {} }; } old.seq = got[0].seq;
    got.forEach(function (g) { var k = key(g.rid); if (method === 'CANCEL') { old.off[k] = true; delete old.own[k]; } else { old.own[k] = g; delete old.off[k]; } }); return { method: method, got: got };
  };
  // everything that stands there up to a day: [{ start: day or ms, len, title }]
  me.shows = function (last) {
    var out = [];
    Object.keys(has).forEach(function (uid) {
      var h = has[uid]; var used = {}; var show = function (g, at) { out.push({ start: at.day || at.ms, len: g.len, title: g.title }); };
      if (h.main) {
        var g = h.main; var first = g.at.day || new Date(g.at.local).toISOString().slice(0, 10); var time = g.at.day ? 0 : g.at.local - Date.parse(first + 'T00:00:00Z'); var list = [g.at];
        if (g.rule) { var r = ruleDays(g.rule, first, last); list = r.days.map(function (d) { if (g.at.day) { return { day: d }; } var local = Date.parse(d + 'T00:00:00Z') + time; return { local: local, ms: g.z ? moment(local, g.z) : local }; });
          if (r.until) { if (/T/.test(r.until) === !!g.at.day) { throw new Error('UNTIL is not of the same kind as the first day'); } list = list.filter(function (w) { return w.day ? w.day <= dayOf(r.until) : w.ms <= utc(r.until); }); } }
        var there = {}; list.forEach(function (w) { there[key(w)] = 1; }); g.gone.forEach(function (w) { if (!there[key(w)] && (w.day || new Date(w.ms).toISOString()) <= last) { me.odd.push('taken out, but it was not there: ' + key(w)); } }); var gone = {}; g.gone.forEach(function (w) { gone[key(w)] = 1; }); list = list.filter(function (w) { return !gone[key(w)]; }).concat(g.more);
        list.forEach(function (w) { var k = key(w); if (h.off[k]) { used[k] = 1; return; } if (h.own[k]) { used[k] = 1; show(h.own[k], h.own[k].at); return; } show(g, w); });
      }
      Object.keys(h.own).concat(Object.keys(h.off)).forEach(function (k) { if (used[k]) { return; } if (h.main && (/^\d+$/.test(k) ? new Date(Number(k)).toISOString() : k) <= last) { me.odd.push('changed alone, but that day is not in the entry: ' + k + ' ' + last); } if (h.own[k]) { show(h.own[k], h.own[k].at); } });
    });
    return out.sort(function (a, b) { return String(a.start) + a.title < String(b.start) + b.title ? -1 : 1; });
  };
  return me;
}
module.exports = { phone: phone, read: read, one: one, words: words };
