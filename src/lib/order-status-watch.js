// v55.83-AKM — shipments in a wrong status, for "Out of the ordinary". Max 26 Dec 2026: "Out of ordinary should include when shipments are
// in wrong status and take me to the page that shows order stage and what is missing".
// wrongStatus(rows, nowMs) reads the rows the Orders screen itself shows (order-monitor, action 'report': archived, closed and cancelled
// orders are not in them) and gives one line for each order whose status does not fit its load date. It is about how things stand NOW, so
// the period of that screen never hides one. Each line knows which question the order page puts on top (point, see alert-point.js).
// Pure: no network, no clock of its own. SWC-safe: var + string concatenation only.
import { canadaDomestic, stageRank } from './order-lifecycle';

var WALL = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function parts(v) { return String(v || '').replace(/[ T]00:00(:00)?$/, '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/); } // midnight = no hour was typed
export function loadWords(v) { var m = parts(v); return m ? MON[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1] + (m[4] ? ' ' + ((+m[4] % 12) || 12) + ':' + m[5] + (+m[4] < 12 ? ' AM' : ' PM') : '') : ''; }

// A load date without an hour is over when its day is over.
export function loadPassed(scheduled, nowMs) {
  var m = parts(scheduled); if (!m) { return false; }
  var now = WALL.format(nowMs); var day = m[1] + '-' + m[2] + '-' + m[3];
  return m[4] ? day + ' ' + m[4] + ':' + m[5] < now : day < now.substring(0, 10);
}

export function notShippedInTime(r, nowMs) { var rank = stageRank(r && r.stage); return !canadaDomestic(r) && rank >= 0 && rank < stageRank('shipped') && loadPassed(r.scheduled, nowMs); }

export var STATUS_TITLES = {
  late_not_shipped: 'The load date passed, but it is not marked Shipped',
  not_in_process: 'It has a load date, but it is not in Shipping In Process',
  no_load_date: 'It is in Shipping In Process, but it has no load date'
};
var LEVEL = { late_not_shipped: 'high', not_in_process: 'medium', no_load_date: 'low' };

function missing(list) {
  var all = Array.isArray(list) ? list : [];
  return all.length ? ' Still missing: ' + all.slice(0, 5).join(', ') + (all.length > 5 ? ' and ' + (all.length - 5) + ' more' : '') + '.' : '';
}

export function wrongStatus(rows, nowMs, source) {
  var ship = stageRank('shipped'); var sip = stageRank('shipping_in_process');
  return (rows || []).map(function (r) {
    if (!r || !r.id || canadaDomestic(r)) { return null; }
    var rank = stageRank(r.stage);
    if (rank < 0 || rank >= ship) { return null; }
    var passed = notShippedInTime(r, nowMs);
    var kind = passed ? 'late_not_shipped' : r.scheduled ? (rank < sip ? 'not_in_process' : null) : rank === sip ? 'no_load_date' : null;
    if (!kind) { return null; }
    var when = passed ? 'The load date was ' + loadWords(r.scheduled) + ', and it is not marked Shipped.' : r.scheduled ? 'Load date ' + loadWords(r.scheduled) + '.' : 'No load date is typed.';
    return { area: 'order', severity: LEVEL[kind], kind: kind, id: r.id, who: r.customer || '', ref: String(r.release_number || '').trim(), date: r.scheduled || '', amount: null,
      title: STATUS_TITLES[kind], detail: (passed ? 'The load date was ' + loadWords(r.scheduled) + '.' : when) + ' Status now: ' + (r.stage_label || r.stage) + '.' + (r.shipped_date ? ' It has a shipped date: ' + loadWords(r.shipped_date) + '.' : '') + missing(r.outstanding),
      source: source || null, when: when, point: kind === 'late_not_shipped' ? (rank < sip ? 'in_process' : 'shipped') : kind === 'not_in_process' ? 'in_process' : 'load_date' };
  }).filter(Boolean);
}
