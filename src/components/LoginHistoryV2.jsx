// v55.83-A.6.13 (Max May 14 2026) — Login History 2.0
//
// Replaces the old AdminTab "Logins" section. Addresses every complaint:
//   - Three duplicate-looking Abdelrahman sessions on the same day were
//     OVERLAPPING events. Now: merged into a single "workday" record.
//   - Old "Logins (range)" column showed lifetime sessions ignoring filter.
//     Now: every count is bucket-explicit. Quick view = 4 standard buckets.
//     Detail view = custom date range that actually filters everything.
//   - Old single-page layout forced summary OFF when drilling into a user.
//     Now: side panel keeps summary visible while showing one user's detail.
//   - HR needs accurate stats. Now exposes:
//       * Workdays active (distinct ET days with login)
//       * Logged-in, active, and idle time, including tracked daily averages
//       * Longest workday
//       * Earliest typical login (median first-login-of-day across workdays)
//       * Auto-timeout rate (% of sessions ended by timeout vs manual logout)
//   - Bilingual EN + AR throughout per Max's rule.
//   - Inactive users (0 logins in range) shown at 50% opacity.

import React, { useEffect, useState, useMemo } from 'react';
import { fmtET, todayET } from '../lib/et-time';
import { supabase } from '../lib/supabase';
import { useTeamPresence } from './TeamPresence';
import SupervisorTime from './SupervisorTime';
import { inTurn } from '../lib/steady-read';

function TeamStatus({ snapshot, id }) {
  const member = snapshot?.find(person => person.id === id);
  if (!member) return <span>—</span>;
  if (member.status === 'active') return <strong className="text-emerald-700">Logged in</strong>;
  if (member.status === 'idle') return <strong className="text-amber-700">Idle</strong>;
  return <span>Logged out</span>;
}

// Merge overlapping or back-to-back sessions for one user on one ET day.
// Two sessions count as "overlapping" if either of these is true:
//   1. The intervals actually overlap (A starts before B ends, B starts before A ends)
//   2. Gap between A's end and B's start is < MERGE_GAP_MINUTES (default 15)
//      — covers refresh / tab-reopen / brief disconnect scenarios.
// Returns array of merged session intervals, each shaped like:
//   { start: Date, end: Date, mergedCount: number, autoTimeout: boolean, originals: [...] }
const MERGE_GAP_MINUTES = 15;
export function mergeOverlappingSessions(sessions) {
  if (!sessions || sessions.length === 0) return [];
  // Sort by start time
  var sorted = sessions.slice().filter(function (s) { return s.login_at; }).sort(function (a, b) {
    return new Date(a.login_at) - new Date(b.login_at);
  });
  var merged = [];
  for (var i = 0; i < sorted.length; i++) {
    var s = sorted[i];
    var startMs = new Date(s.login_at).getTime();
    // End time: explicit logout_at if present, else login_at + a heuristic
    // (use 1 minute "active" by default for sessions with no end recorded,
    // so an in-progress session shows as a tiny marker until heartbeat).
    var endMs = s.logout_at ? new Date(s.logout_at).getTime() : startMs + 60 * 1000;
    if (endMs < startMs) endMs = startMs;
    if (merged.length === 0) {
      merged.push({ start: startMs, end: endMs, mergedCount: 1, autoTimeout: s.logout_reason === 'auto_timeout', originals: [s] });
      continue;
    }
    var last = merged[merged.length - 1];
    var gap = (startMs - last.end) / 60000; // minutes
    if (gap <= MERGE_GAP_MINUTES) {
      // Merge: extend last interval if this one ends later
      if (endMs > last.end) last.end = endMs;
      last.mergedCount += 1;
      last.originals.push(s);
      // Keep auto_timeout flag if ANY merged piece was auto-timeout
      // (the user-perceived "what closed this workday" is whichever
      // was last; we approximate by 'any' so HR doesn't miss timeouts)
      if (s.logout_reason === 'auto_timeout') last.autoTimeout = true;
    } else {
      merged.push({ start: startMs, end: endMs, mergedCount: 1, autoTimeout: s.logout_reason === 'auto_timeout', originals: [s] });
    }
  }
  return merged;
}

// Aggregate a user's sessions into HR-grade per-user stats.
// dateFromStr / dateToStr (YYYY-MM-DD, inclusive) restrict to a date range.
// Returns: { workdaysActive, totalMinutes, avgMinutesPerDay, longestMinutes,
//            earliestTypicalLogin, autoTimeoutRate, mergedSessionCount,
//            firstLoginByDay, lastActivityByDay, durationsByDay }
export function computeUserStats(sessions, dateFromStr, dateToStr) {
  if (!sessions || sessions.length === 0) {
    return { workdaysActive: 0, totalMinutes: 0, avgMinutesPerDay: 0,
             longestMinutes: 0, earliestTypicalLogin: null,
             autoTimeoutRate: 0, mergedSessionCount: 0,
             firstLoginByDay: {}, lastActivityByDay: {}, durationsByDay: {} };
  }
  // Filter to range
  var inRange = sessions.filter(function (s) {
    if (!s.date) return false;
    if (dateFromStr && s.date < dateFromStr) return false;
    if (dateToStr && s.date > dateToStr) return false;
    return true;
  });
  // Group by ET day
  var byDay = {};
  inRange.forEach(function (s) {
    var d = s.date;
    if (!byDay[d]) byDay[d] = [];
    byDay[d].push(s);
  });
  var days = Object.keys(byDay).sort();
  var totalMinutes = 0;
  var longestMinutes = 0;
  var firstLoginByDay = {};
  var lastActivityByDay = {};
  var durationsByDay = {};
  var firstLoginHourMinutes = []; // for median "earliest typical login"
  var totalMergedSessions = 0;
  var totalAutoTimeouts = 0;

  days.forEach(function (d) {
    var dayMerged = mergeOverlappingSessions(byDay[d]);
    totalMergedSessions += dayMerged.length;
    var dayMin = 0;
    dayMerged.forEach(function (m) {
      dayMin += (m.end - m.start) / 60000;
      if (m.autoTimeout) totalAutoTimeouts += 1;
    });
    durationsByDay[d] = Math.round(dayMin);
    totalMinutes += dayMin;
    if (dayMin > longestMinutes) longestMinutes = dayMin;
    if (dayMerged.length > 0) {
      var first = dayMerged[0];
      var firstDate = new Date(first.start);
      firstLoginByDay[d] = firstDate;
      // Hour-of-day in ET for median
      var etHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(firstDate));
      var etMin = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', minute: 'numeric' }).format(firstDate));
      firstLoginHourMinutes.push(etHour * 60 + etMin);
      lastActivityByDay[d] = new Date(dayMerged[dayMerged.length - 1].end);
    }
  });
  var workdaysActive = days.length;
  var avgMinutesPerDay = workdaysActive > 0 ? Math.round(totalMinutes / workdaysActive) : 0;
  // Median earliest login (ET minutes since midnight)
  var earliestTypicalLogin = null;
  if (firstLoginHourMinutes.length > 0) {
    var sortedMins = firstLoginHourMinutes.slice().sort(function (a, b) { return a - b; });
    var medMin = sortedMins[Math.floor(sortedMins.length / 2)];
    var hh = Math.floor(medMin / 60);
    var mm = medMin % 60;
    var ampm = hh >= 12 ? 'PM' : 'AM';
    var hh12 = hh % 12 === 0 ? 12 : hh % 12;
    earliestTypicalLogin = hh12 + ':' + (mm < 10 ? '0' : '') + mm + ' ' + ampm;
  }
  var autoTimeoutRate = totalMergedSessions > 0 ? Math.round((totalAutoTimeouts / totalMergedSessions) * 100) : 0;
  return {
    workdaysActive: workdaysActive,
    totalMinutes: Math.round(totalMinutes),
    avgMinutesPerDay: avgMinutesPerDay,
    longestMinutes: Math.round(longestMinutes),
    earliestTypicalLogin: earliestTypicalLogin,
    autoTimeoutRate: autoTimeoutRate,
    mergedSessionCount: totalMergedSessions,
    firstLoginByDay: firstLoginByDay,
    lastActivityByDay: lastActivityByDay,
    durationsByDay: durationsByDay,
  };
}

// Format minutes → "Xh Ym" friendly
function fmtMin(minutes) {
  if (!minutes || minutes === 0) return '0m';
  var h = Math.floor(minutes / 60);
  var m = Math.round(minutes % 60);
  if (h === 0) return m + 'm';
  if (m === 0) return h + 'h';
  return h + 'h ' + m + 'm';
}

function fmtSeconds(seconds) {
  if (seconds == null) return '—';
  if (seconds > 0 && seconds < 60) return '<1m';
  return fmtMin(Math.round(seconds / 60));
}

function shiftETDate(date, days) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

const EMPTY_ACTIVITY_DAYS = [];

function useActivityDays(from, to, today, sessionsOnly) {
  const [result, setResult] = useState({ range: '', days: EMPTY_ACTIVITY_DAYS, error: false });
  const range = from && to && from <= to ? `${from}/${to}/${sessionsOnly ? 'sessions' : 'days'}` : '';

  useEffect(() => {
    if (!range) return;
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const { data } = await supabase.auth.getSession();
        if (controller.signal.aborted) return;
        const token = data?.session?.access_token;
        if (!token) throw new Error('Missing session');
        const params = new URLSearchParams({ from, to });
        if (sessionsOnly) params.set('sessions', '1');
        // A long reading: after the one that is running, never beside it.
        const response = await inTurn(() => fetch(`/api/session-activity?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }), { gone: () => controller.signal.aborted });
        if (controller.signal.aborted) return;
        if (!response.ok) throw Object.assign(new Error('Request failed'), { refused: [401, 403].includes(response.status) });
        const payload = await response.json();
        const days = sessionsOnly ? payload.sessions : payload.days;
        if (!Array.isArray(days)) throw new Error('Missing daily data');
        if (!controller.signal.aborted) setResult({ range, days, scope: payload.scope, error: false });
      } catch (error) {
        if (!controller.signal.aborted) {
          // A failed reading keeps the times on the screen. A refused one takes them away.
          setResult(previous => previous.range === range && !error?.refused ? { ...previous, error: true } : { range, days: EMPTY_ACTIVITY_DAYS, scope: error?.refused ? [] : undefined, error: true });
        }
      } finally {
        loading = false;
      }
    }
    load();
    const interval = from <= today && today <= to ? setInterval(load, 60000) : null;
    return () => {
      controller.abort();
      if (interval !== null) clearInterval(interval);
    };
  }, [range, from, to, today, sessionsOnly]);

  return result.range === range ? result : { days: EMPTY_ACTIVITY_DAYS, error: false, loading: Boolean(range) };
}

// The server has already merged overlapping Hub and Warehouse activity.
// A tracked day replaces the estimate for that day, avoiding double counting.
export function addActivityStats(legacy, activityDays, from, to) {
  const daily = {};
  let endedSessions = 0;
  let automaticSignOuts = 0;
  for (const [date, minutes] of Object.entries(legacy.durationsByDay)) {
    daily[date] = { loggedIn: minutes * 60, active: null, idle: null, lastActivity: null };
  }
  for (const day of activityDays) {
    if (day.date < from || day.date > to) continue;
    endedSessions += Number(day.signed_out_sessions || 0);
    automaticSignOuts += Number(day.automatic_sign_outs || 0);
    daily[day.date] = {
      loggedIn: Number(day.logged_in_seconds),
      active: Number(day.active_seconds),
      idle: Number(day.idle_seconds),
      automaticSignOuts: Number(day.automatic_sign_outs || 0),
      lastActivity: day.last_activity_at,
    };
  }

  const dates = Object.keys(daily).sort();
  let trackedDays = 0;
  let totalLoggedIn = 0;
  let longestDay = 0;
  let trackedLoggedIn = 0;
  let trackedActive = 0;
  let trackedIdle = 0;
  for (const day of Object.values(daily)) {
    totalLoggedIn += day.loggedIn;
    longestDay = Math.max(longestDay, day.loggedIn);
    if (day.active !== null) {
      trackedDays += 1;
      trackedLoggedIn += day.loggedIn;
      trackedActive += day.active;
      trackedIdle += day.idle;
    }
  }

  return {
    ...legacy,
    daily,
    dates,
    workdaysActive: dates.length,
    trackedDays,
    totalLoggedIn,
    longestDay,
    totalActive: trackedDays ? trackedActive : null,
    totalIdle: trackedDays ? trackedIdle : null,
    automaticSignOuts: trackedDays ? automaticSignOuts : null,
    displayAutoTimeoutRate: trackedDays
      ? endedSessions ? Math.round((automaticSignOuts / endedSessions) * 100) : null
      : legacy.mergedSessionCount ? legacy.autoTimeoutRate : null,
    avgLoggedIn: trackedDays ? trackedLoggedIn / trackedDays : null,
    avgActive: trackedDays ? trackedActive / trackedDays : null,
    avgIdle: trackedDays ? trackedIdle / trackedDays : null,
  };
}

function LoggedInDuration({ stats }) {
  if (!stats.workdaysActive) return '—';
  const estimated = stats.trackedDays < stats.workdaysActive;
  return estimated
    ? <span title="Includes older session estimates / يشمل تقديرات الجلسات السابقة">≈{fmtSeconds(stats.totalLoggedIn)}</span>
    : fmtSeconds(stats.totalLoggedIn);
}

function TimeBreakdown({ stats, showAverage }) {
  return (
    <span className="block text-[10px] leading-4 text-slate-600 whitespace-nowrap">
      <span className="block">
        Logged in / دخول <strong className="text-slate-900"><LoggedInDuration stats={stats} /></strong>
        {showAverage && stats.avgLoggedIn !== null && <span> · {fmtSeconds(stats.avgLoggedIn)}/day</span>}
        {showAverage && stats.avgLoggedIn === null && stats.workdaysActive > 0 && (
          <span> · ≈{fmtMin(stats.avgMinutesPerDay)}/day</span>
        )}
      </span>
      <span className="block text-emerald-700">
        Active / نشط <strong>{fmtSeconds(stats.totalActive)}</strong>
        {showAverage && stats.avgActive !== null && <span> · {fmtSeconds(stats.avgActive)}/day</span>}
      </span>
      <span className="block text-amber-800">
        Idle / خمول <strong>{fmtSeconds(stats.totalIdle)}</strong>
        {showAverage && stats.avgIdle !== null && <span> · {fmtSeconds(stats.avgIdle)}/day</span>}
      </span>
      {stats.automaticSignOuts != null && <span className="block">Automatic logouts <strong>{stats.automaticSignOuts}</strong></span>}
      {stats.trackedDays < stats.workdaysActive && (
        <span className="block">{stats.trackedDays}/{stats.workdaysActive} tracked / مسجل</span>
      )}
    </span>
  );
}

const QUICK_PERIOD_LABELS = {
  today: 'Today / اليوم',
  yesterday: 'Yesterday / أمس',
  sevenD: 'Last 7 Days / آخر 7 أيام',
  thirtyD: 'Last 30 Days / آخر 30 يوم',
};

export default function LoginHistoryV2({ users: listed, everybody, sessions, sessionsWide, loginSummary, loginSummaryWarning, dateFrom, dateTo, isSuperAdmin, onOpenLink }) {
  // v55.83-A.6.13 (Max May 13 2026) — three view modes:
  //   'quick'   = 4 fixed buckets (today / yesterday / 7d / 30d) for at-a-glance
  //   'detail'  = HR-grade per-user stats over the custom date range
  //   'sessions' = raw session log grouped by ET day (forensic / audit view)
  // Max requested both a Daily Summary and a Sessions Detail view as
  // separate tabs. 'quick' and 'detail' are both daily summaries (different
  // ranges); 'sessions' is the new forensic per-session view.
  var [viewMode, setViewMode] = useState('attendance');
  // Side panel: user selected for drill-down. null = no drill, show summary only.
  var [drillUserId, setDrillUserId] = useState(null);
  var [drillQuickPeriod, setDrillQuickPeriod] = useState('today');
  // For Detail view: sort by which column
  var [sortBy, setSortBy] = useState('totalLoggedIn');
  var [sortDir, setSortDir] = useState('desc');
  // For Sessions view: filter to a single user (null = everyone)
  var [sessionsUserFilter, setSessionsUserFilter] = useState('');
  const { snapshot } = useTeamPresence();

  var etToday = todayET();
  var etYesterday = shiftETDate(etToday, -1);
  var etSevenDaysAgo = shiftETDate(etToday, -6);
  var etThirtyDaysAgo = shiftETDate(etToday, -29);
  var quickPeriods = useMemo(() => ({
    today: [etToday, etToday],
    yesterday: [etYesterday, etYesterday],
    sevenD: [etSevenDaysAgo, etToday],
    thirtyD: [etThirtyDaysAgo, etToday],
  }), [etToday, etYesterday, etSevenDaysAgo, etThirtyDaysAgo]);
  var activity = useActivityDays(
    viewMode === 'attendance' ? null : viewMode === 'quick' ? etThirtyDaysAgo : dateFrom,
    viewMode === 'quick' ? etToday : dateTo,
    etToday, viewMode === 'sessions',
  );
  // The server says whose hours somebody who is no super admin may see. The list shows the same people as the attendance table.
  var users = useMemo(() => activity.scope ? (everybody || listed || []).filter(u => u && u.active && activity.scope.includes(u.id)) : listed, [activity.scope, everybody, listed]);
  var activityByUser = useMemo(() => {
    const grouped = new Map();
    for (const day of activity.days) {
      if (!grouped.has(day.user_id)) grouped.set(day.user_id, []);
      grouped.get(day.user_id).push(day);
    }
    return grouped;
  }, [activity.days]);

  // Per-user stats for each bucket (quick view) — uses sessionsWide so the
  // 4 buckets always have 30 days of data regardless of the user's current
  // date filter. Falls back to `sessions` if sessionsWide not provided.
  var quickSrc = sessionsWide && sessionsWide.length > 0 ? sessionsWide : sessions;
  var perUserQuick = useMemo(function () {
    if (viewMode !== 'quick') return [];
    return (users || []).map(function (u) {
      var uSess = quickSrc.filter(function (s) { return s.user_id === u.id; });
      var tracked = activityByUser.get(u.id) || EMPTY_ACTIVITY_DAYS;
      var periods = Object.fromEntries(Object.entries(quickPeriods).map(function ([name, [from, to]]) {
        return [name, addActivityStats(computeUserStats(uSess, from, to), tracked, from, to)];
      }));
      var lsRow = (loginSummary || []).find(function (l) { return l.id === u.id; }) || {};
      return {
        user: u,
        isOnline: !!lsRow.is_online,
        lastLoginAt: lsRow.last_login_at || (uSess[0] && uSess[0].login_at) || null,
        periods,
        anyLogin: periods.thirtyD.workdaysActive > 0,
      };
    });
  }, [users, quickSrc, loginSummary, quickPeriods, activityByUser, viewMode]);

  // Per-user stats for the custom date range (detail view)
  var perUserDetail = useMemo(function () {
    if (viewMode !== 'detail') return [];
    return (users || []).map(function (u) {
      var uSess = sessions.filter(function (s) { return s.user_id === u.id; });
      var tracked = activityByUser.get(u.id) || EMPTY_ACTIVITY_DAYS;
      var stats = addActivityStats(computeUserStats(uSess, dateFrom, dateTo), tracked, dateFrom, dateTo);
      var lsRow = (loginSummary || []).find(function (l) { return l.id === u.id; }) || {};
      return {
        user: u,
        isOnline: !!lsRow.is_online,
        lastLoginAt: lsRow.last_login_at || (uSess[0] && uSess[0].login_at) || null,
        stats: stats,
        anyLogin: stats.workdaysActive > 0,
      };
    }).sort(function (a, b) {
      var av = (a.stats && a.stats[sortBy]) != null ? a.stats[sortBy] : 0;
      var bv = (b.stats && b.stats[sortBy]) != null ? b.stats[sortBy] : 0;
      return sortDir === 'desc' ? bv - av : av - bv;
    });
  }, [users, sessions, loginSummary, dateFrom, dateTo, sortBy, sortDir, activityByUser, viewMode]);

  var drillUser = drillUserId ? (users || []).find(function (u) { return u.id === drillUserId; }) : null;
  var [drillFrom, drillTo] = viewMode === 'quick' ? quickPeriods[drillQuickPeriod] : [dateFrom, dateTo];
  var drillRow = (viewMode === 'quick' ? perUserQuick : perUserDetail).find(row => row.user.id === drillUserId);
  var drillStats = viewMode === 'quick' ? drillRow?.periods[drillQuickPeriod] : drillRow?.stats;

  function openQuickDrill(id, period) {
    setDrillUserId(drillUserId === id && drillQuickPeriod === period ? null : id);
    setDrillQuickPeriod(period);
  }

  function HeaderClick(props) {
    return (
      <th className="px-3 py-2 text-[10px] text-center cursor-pointer hover:bg-slate-100 select-none"
        onClick={function () {
          if (sortBy === props.field) setSortDir(sortDir === 'desc' ? 'asc' : 'desc');
          else { setSortBy(props.field); setSortDir('desc'); }
        }}
        title={props.title}>
        {props.label}
        {sortBy === props.field && <span className="ml-1">{sortDir === 'desc' ? '▼' : '▲'}</span>}
      </th>
    );
  }

  return (
    <div className="bg-white rounded-xl p-4 mb-3">
      {/* v55.83-A.6.13 — Warning banner if login_events table not set up.
          Previously lived in AdminTab; now travels with the component
          so the warning appears alongside the table that depends on it. */}
      {loginSummaryWarning && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-lg p-3 mb-3">
          <div className="font-bold text-amber-900 text-xs mb-1">
            ⚠️ Online status not working — database setup needed / حالة الاتصال لا تعمل
          </div>
          <div className="text-[11px] text-amber-900 mb-2">
            Everyone shows as "Offline" because the login-events table doesn't exist in Supabase yet.
            To fix: open Supabase → SQL Editor → paste the SQL from
            <code className="bg-amber-100 px-1 rounded mx-1">supabase/login-events.sql</code>
            in the project repo → Run. Then refresh.
          </div>
          <div className="text-[10px] font-mono bg-amber-100 text-amber-900 p-2 rounded border border-amber-200 break-all">
            Server returned: {loginSummaryWarning}
          </div>
        </div>
      )}
      <div className="flex justify-between items-center mb-3 flex-wrap gap-2">
        <h3 className="text-sm font-bold">👥 Login History / سجل تسجيل الدخول</h3>
        <div className="inline-flex flex-wrap rounded-lg overflow-hidden border border-slate-300 text-[11px] font-bold">
          <button type="button" onClick={() => { setViewMode('attendance'); setDrillUserId(null); }}
            className={'px-3 py-1 ' + (viewMode === 'attendance' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50')}>
            Attendance &amp; idle time / الحضور والخمول
          </button>
          <button onClick={function () { setViewMode('quick'); }}
            className={'px-3 py-1 ' + (viewMode === 'quick' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50')}>
            ⚡ Quick view / سريع
          </button>
          <button onClick={function () { setViewMode('detail'); }}
            className={'px-3 py-1 ' + (viewMode === 'detail' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50')}>
            📊 Detail (custom range) / تفصيلي
          </button>
          <button onClick={function () { setViewMode('sessions'); setDrillUserId(null); }}
            className={'px-3 py-1 ' + (viewMode === 'sessions' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50')}>
            🔬 Sessions / الجلسات
          </button>
        </div>
      </div>

      {viewMode === 'attendance' ? <SupervisorTime snapshot={snapshot} onOpenLink={onOpenLink} /> : <>
      {viewMode === 'detail' && (
        <div className="bg-slate-50 rounded p-2 mb-2 text-[10px] text-slate-600">
          Range: <span className="font-bold">{dateFrom}</span> → <span className="font-bold">{dateTo}</span>
          {' '}({(new Date(dateTo) - new Date(dateFrom)) / 86400000 + 1} days / يوم)
          {' '}— change the date filter above to update.
        </div>
      )}
      {activity.error && (
        <p role="status" className="mb-2 text-xs text-amber-800">
          Unable to refresh tracked session times. / تعذّر تحديث أوقات الجلسات المسجلة.
        </p>
      )}
      {activity.loading && (
        <p role="status" className="mb-2 text-xs text-slate-600">
          Loading active and idle time. / جارٍ تحميل وقت النشاط والخمول.
        </p>
      )}

      {/* Two-pane layout when a user is drilled: summary on left, detail on right */}
      <div className={drillUserId && viewMode !== 'sessions' ? 'grid grid-cols-1 lg:grid-cols-2 gap-3' : ''}>
        {/* LEFT / FULL: summary table or sessions list */}
        <div className="overflow-auto max-h-[600px] rounded-lg border border-slate-200">
          {viewMode === 'quick' ? (
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-[10px] text-left">Team Member / الموظف</th>
                  <th className="px-3 py-2 text-[10px] text-center">Team status</th>
                  {Object.entries(QUICK_PERIOD_LABELS).map(([key, label]) => (
                    <th key={key} className="px-3 py-2 text-[10px] text-center whitespace-nowrap">{label}</th>
                  ))}
                  <th className="px-3 py-2 text-[10px] text-left" title="Most recent login">Last Login / آخر دخول</th>
                </tr>
              </thead>
              <tbody>
                {perUserQuick.map(function (row) {
                  var u = row.user;
                  // Faded if zero logins anywhere
                  var faded = !row.anyLogin;
                  return (
                    <tr key={u.id}
                      className={'border-b border-slate-50 cursor-pointer ' + (faded ? 'opacity-50 ' : '') + (drillUserId === u.id ? 'bg-indigo-50 ' : 'hover:bg-blue-50')}
                      onClick={function () { openQuickDrill(u.id, 'today'); }}>
                      <td className="px-3 py-2 font-semibold">{u.name || u.email}</td>
                      <td className="px-3 py-2 text-center">
                        <TeamStatus snapshot={snapshot} id={u.id} />
                      </td>
                      {Object.entries(row.periods).map(([period, stats]) => (
                        <td key={period} className="px-2 py-1 align-top text-left">
                          {stats.workdaysActive > 0 ? (
                            <button
                              type="button"
                              className="w-full rounded p-1 text-left hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                              aria-expanded={drillUserId === u.id && drillQuickPeriod === period}
                              onClick={event => { event.stopPropagation(); openQuickDrill(u.id, period); }}
                            >
                              <span className="sr-only">{u.name || u.email}, {QUICK_PERIOD_LABELS[period]}, daily breakdown / تفصيل يومي</span>
                              <span className="block font-bold whitespace-nowrap">{stats.workdaysActive} days / أيام</span>
                              <TimeBreakdown stats={stats} showAverage={period === 'sevenD' || period === 'thirtyD'} />
                            </button>
                          ) : <span className="block p-1 text-center text-slate-500">—</span>}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-slate-500 text-[10px]">
                        {row.lastLoginAt ? fmtET(row.lastLoginAt, 'datetime') : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : viewMode === 'detail' ? (
            <table className="w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-[10px] text-left">Team Member / الموظف</th>
                  <th className="px-3 py-2 text-[10px] text-center">Team status</th>
                  <HeaderClick field="workdaysActive" label="Login Days / أيام الدخول" title="Eastern Time dates with a login session" />
                  <HeaderClick field="totalLoggedIn" label="Logged In / دخول" title="Total time signed in, including earlier session estimates where present" />
                  <HeaderClick field="totalActive" label="Active / نشط" title="Active total and average per tracked day" />
                  <HeaderClick field="totalIdle" label="Idle / خمول" title="Idle total and average per tracked day" />
                  <HeaderClick field="avgLoggedIn" label="Avg Login/Day / متوسط الدخول" title="Average time signed in per tracked day" />
                  <HeaderClick field="longestDay" label="Longest / أطول" title="Longest single login day in the range" />
                  <th className="px-3 py-2 text-[10px] text-center" title="Median first-login hour across active workdays (ET)">Typical Start / بداية</th>
                  <HeaderClick field="automaticSignOuts" label="Automatic logouts" title="Count and percentage of sign-outs caused by the last open session timing out" />
                </tr>
              </thead>
              <tbody>
                {perUserDetail.map(function (row) {
                  var u = row.user;
                  var faded = !row.anyLogin;
                  var s = row.stats;
                  return (
                    <tr key={u.id}
                      className={'border-b border-slate-50 cursor-pointer ' + (faded ? 'opacity-50 ' : '') + (drillUserId === u.id ? 'bg-indigo-50 ' : 'hover:bg-blue-50')}
                      onClick={function () { setDrillUserId(drillUserId === u.id ? null : u.id); }}>
                      <td className="px-3 py-2 font-semibold">
                        <button
                          type="button"
                          className="rounded text-left underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600"
                          aria-expanded={drillUserId === u.id}
                          onClick={event => { event.stopPropagation(); setDrillUserId(drillUserId === u.id ? null : u.id); }}
                        >
                          {u.name || u.email}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-center">
                        <TeamStatus snapshot={snapshot} id={u.id} />
                      </td>
                      <td className="px-3 py-2 text-center font-bold">
                        {s.workdaysActive}
                        {s.trackedDays < s.workdaysActive && <div className="text-[10px] font-normal text-slate-600">{s.trackedDays} tracked / مسجل</div>}
                      </td>
                      <td className="px-3 py-2 text-center font-bold text-blue-600"><LoggedInDuration stats={s} /></td>
                      <td className="px-3 py-2 text-center whitespace-nowrap text-emerald-700">
                        <strong>{fmtSeconds(s.totalActive)}</strong>
                        {s.avgActive !== null && <div className="text-[10px]">{fmtSeconds(s.avgActive)}/day</div>}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap text-amber-800">
                        <strong>{fmtSeconds(s.totalIdle)}</strong>
                        {s.avgIdle !== null && <div className="text-[10px]">{fmtSeconds(s.avgIdle)}/day</div>}
                      </td>
                      <td className="px-3 py-2 text-center">{s.avgLoggedIn !== null ? fmtSeconds(s.avgLoggedIn) : s.workdaysActive ? `≈${fmtMin(s.avgMinutesPerDay)}` : '—'}</td>
                      <td className="px-3 py-2 text-center">{s.workdaysActive > 0 ? fmtSeconds(s.longestDay) : '—'}</td>
                      <td className="px-3 py-2 text-center text-slate-600">{s.earliestTypicalLogin || '—'}</td>
                      <td className="px-3 py-2 text-center">
                        {s.automaticSignOuts != null && <strong className="block">{s.automaticSignOuts}</strong>}
                        {s.displayAutoTimeoutRate != null ? (
                          <span className={s.displayAutoTimeoutRate >= 80 ? 'text-red-600 font-bold' : s.displayAutoTimeoutRate >= 50 ? 'text-amber-600 font-bold' : 'text-slate-500'}>
                            {s.displayAutoTimeoutRate}%
                          </span>
                        ) : <span className="text-slate-300">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            /* SESSIONS VIEW — raw per-day session log (forensic). */
            <SessionsView
              users={users}
              sessions={sessions} tracked={activity.days}
              dateFrom={dateFrom}
              dateTo={dateTo}
              filterUserId={sessionsUserFilter}
              setFilterUserId={setSessionsUserFilter}
            />
          )}
        </div>

        {/* RIGHT: drill-down panel when a user is selected */}
        {drillUserId && drillUser && drillStats && (
          <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 max-h-[420px] overflow-auto">
            <div className="flex justify-between items-center mb-2">
              <h4 className="text-sm font-bold">{drillUser.name || drillUser.email}</h4>
              <button onClick={function () { setDrillUserId(null); }}
                className="px-2 py-0.5 rounded text-[11px] bg-slate-200 hover:bg-slate-300">
                ✕ Close / إغلاق
              </button>
            </div>
            <div className="text-[10px] text-slate-500 mb-3">
              {drillFrom} → {drillTo}
            </div>

            <div className="grid grid-cols-2 gap-2 mb-3 text-[11px]">
              <div className="bg-white rounded p-2 border border-slate-200">
                <div className="text-[9px] text-slate-500 uppercase">Login Days / أيام الدخول</div>
                <div className="text-lg font-extrabold">{drillStats.workdaysActive}</div>
                {drillStats.trackedDays < drillStats.workdaysActive && (
                  <div className="text-slate-600">{drillStats.trackedDays} tracked / مسجل</div>
                )}
              </div>
              <div className="bg-white rounded p-2 border border-slate-200">
                <TimeBreakdown stats={drillStats} showAverage />
              </div>
              <div className="bg-white rounded p-2 border border-slate-200">
                <div className="text-[9px] text-slate-500 uppercase">Longest login day / أطول يوم</div>
                <div className="text-lg font-extrabold">{drillStats.workdaysActive > 0 ? fmtSeconds(drillStats.longestDay) : '—'}</div>
              </div>
              <div className="bg-white rounded p-2 border border-slate-200">
                <div className="text-[9px] text-slate-500 uppercase">Typical start time / موعد الدخول المعتاد</div>
                <div className="text-base font-bold">{drillStats.earliestTypicalLogin || '—'}</div>
              </div>
            </div>

            <div className="text-[11px] font-bold mb-2">Daily breakdown / تفصيل يومي</div>
            <div className="space-y-1">
              {drillStats.dates.slice().reverse().map(function (date) {
                var day = drillStats.daily[date];
                var first = drillStats.firstLoginByDay[date];
                var last = drillStats.lastActivityByDay[date];
                return (
                  <div key={date} className="bg-white rounded p-2 border border-slate-200 text-[10px] flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <span className="block font-bold">{date}</span>
                      {day.lastActivity && (
                        <span className="text-slate-600">Last action / آخر نشاط {fmtET(day.lastActivity, 'time')}</span>
                      )}
                      {day.active === null && first && last && (
                        <span className="text-slate-600">{fmtET(first, 'time')} → {fmtET(last, 'time')}</span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      <span className="text-blue-700">Logged in / دخول <strong>{day.active === null && '≈'}{fmtSeconds(day.loggedIn)}</strong></span>
                      <span className="text-emerald-700">Active / نشط <strong>{fmtSeconds(day.active)}</strong></span>
                      <span className="text-amber-800">Idle / خمول <strong>{day.idle == null ? '—' : Math.floor(day.idle / 60) + ' min ' + (day.idle % 60) + ' sec'}</strong></span>
                      <span>Idle logouts <strong>{day.automaticSignOuts ?? '—'}</strong></span>
                    </div>
                  </div>
                );
              })}
              {drillStats.dates.length === 0 && (
                <div className="text-[10px] text-slate-600 italic">No login activity in this date range / لا توجد بيانات في هذه الفترة</div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="text-[10px] text-slate-600 mt-2">
        Daily averages use tracked login days where available. ≈ marks earlier login estimates. A dash marks unavailable times. /
        المتوسط لكل يوم دخول مسجل عند توفر البيانات. ≈ تشير إلى تقديرات الدخول السابقة. الشرطة تعني أن الوقت غير متاح.
      </div>
      </>}
    </div>
  );
}

// =====================
// SESSIONS VIEW (v55.83-A.6.13)
// Raw per-day session log — forensic/audit view.
// Groups raw sessions by ET day, lists each as login → logout with badges
// for AUTO TIMEOUT / MANUAL. Optional per-user filter.
// =====================
function SessionsView({ users, sessions, tracked, dateFrom, dateTo, filterUserId, setFilterUserId }) {
  var covered = new Set(tracked.filter(s => s.source === 'hub').map(s => s.user_id + '/' + s.date));
  var rangeSessions = tracked.concat((sessions || []).filter(s => !covered.has(s.user_id + '/' + s.date))).filter(function (s) {
    var d = s.date || (s.login_at ? s.login_at.substring(0, 10) : '');
    if (!d) return false;
    if (dateFrom && d < dateFrom && !s.source) return false;
    if (dateTo && d > dateTo) return false;
    if (filterUserId && s.user_id !== filterUserId) return false;
    return true;
  });

  var byDate = {};
  rangeSessions.forEach(function (s) {
    var d = s.date || (s.login_at ? s.login_at.substring(0, 10) : 'unknown');
    if (!byDate[d]) byDate[d] = [];
    byDate[d].push(s);
  });
  var dates = Object.keys(byDate).sort(function (a, b) { return b.localeCompare(a); });

  function getUserName(uid) {
    var u = (users || []).find(function (x) { return x.id === uid; });
    return u ? (u.name || u.email || 'Unknown') : 'Unknown';
  }

  return (
    <div className="p-2">
      <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
        <p className="text-[10px] text-slate-500 m-0">
          Every raw session in the selected range. Use Daily Summary tabs for the de-duplicated workday view. /
          كل جلسة فردية. استخدم الملخصات اليومية للعرض المُدمج.
        </p>
        <select value={filterUserId} onChange={function (e) { setFilterUserId(e.target.value); }}
          className="px-2 py-1 rounded border border-slate-200 text-[11px]">
          <option value="">All team members / كل الفريق</option>
          {(users || []).map(function (u) {
            return <option key={u.id} value={u.id}>{u.name || u.email}</option>;
          })}
        </select>
      </div>

      {dates.length === 0 ? (
        <div className="text-center text-sm text-slate-500 py-6">
          No sessions in this date range / لا توجد جلسات في هذه الفترة
        </div>
      ) : (
        <div className="space-y-3">
          {dates.map(function (date) {
            var daySessions = byDate[date] || [];
            var autoCount = daySessions.filter(function (s) { return s.logout_reason === 'auto_timeout'; }).length;
            var manualCount = daySessions.filter(function (s) { return s.logout_reason === 'manual'; }).length;
            return (
              <div key={date} className="bg-slate-50 rounded-lg p-2 border border-slate-200">
                <div className="flex justify-between items-center mb-1 px-1 flex-wrap">
                  <div className="text-xs font-bold text-slate-700">
                    📅 {fmtET(date + 'T12:00:00Z', 'longdate') || date}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {daySessions.length} session{daySessions.length !== 1 ? 's' : ''}
                    {autoCount > 0 && <span className="ml-2 text-red-500">· {autoCount} auto-timeout{autoCount !== 1 ? 's' : ''}</span>}
                    {manualCount > 0 && <span className="ml-2 text-blue-500">· {manualCount} manual</span>}
                  </div>
                </div>
                <div className="space-y-1">
                  {daySessions.sort(function (a, b) { return (a.login_at || '').localeCompare(b.login_at || ''); }).map(function (s) {
                    var start = s.login_at ? fmtET(s.login_at, 'time') : '—';
                    var endStr;
                    if (s.logout_at) endStr = fmtET(s.logout_at, 'time');
                    else if (s.last_seen) endStr = fmtET(s.last_seen, 'time') + ' (last seen)';
                    else endStr = 'still on';
                    var duration = (s.login_at && s.logout_at) ? Math.round((new Date(s.logout_at) - new Date(s.login_at)) / 60000) : null;
                    var endIcon = s.logout_reason === 'auto_timeout' ? '⏰' : (s.logout_reason === 'manual' ? '🔴' : '🟢');
                    var endColor = s.logout_reason === 'auto_timeout' ? 'text-red-500' : 'text-slate-600';
                    return (
                      <div key={s.id || s.source + s.user_id + s.login_at} className="flex items-center text-[11px] py-1 px-2 bg-white rounded border border-slate-100 flex-wrap gap-1">
                        <b>{s.source === 'warehouse' ? 'Warehouse' : s.source === 'hub' ? 'Hub' : 'Earlier log'}</b>
                        <div className="flex-1 font-semibold text-slate-700 min-w-[100px]">{getUserName(s.user_id)}</div>
                        <div className="text-emerald-600 font-mono">🟢 {start}</div>
                        <span className="text-slate-400">→</span>
                        <div className={endColor + ' font-mono'}>
                          {endIcon} {endStr}
                        </div>
                        {duration !== null && (
                          <span className="text-slate-500 text-[10px]">({duration}m)</span>
                        )}
                        {s.logout_reason === 'auto_timeout' && (
                          <span className="px-1 py-0.5 rounded bg-red-50 text-red-700 text-[9px] font-bold">AUTO TIMEOUT / تلقائي</span>
                        )}
                        {(s.idle_periods || []).map((period, i) => (
                          <div key={i} className="basis-full pl-3 border-l-2 border-amber-400">
                            <b>This session only · Idle</b> {fmtET(period.idle_at, 'time')} · {fmtSeconds(period.seconds)}
                            {period.returned_at ? <span> · <b>Returned</b> {fmtET(period.returned_at, 'time')}</span>
                              : s.logout_at ? <span> · {s.logout_reason === 'auto_timeout' ? 'Automatic logout' : 'Signed out'} {endStr}</span> : ' · Session still idle'}
                          </div>
                        ))}
                        {s.logout_reason === 'manual' && (
                          <span className="px-1 py-0.5 rounded bg-blue-50 text-blue-700 text-[9px] font-bold">MANUAL / يدوي</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
