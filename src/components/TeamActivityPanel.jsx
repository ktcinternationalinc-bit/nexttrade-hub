'use client';
// Admin → Team activity (Max 6 Dec 2026): pick a person under you → their clock-in / clock-out times per day with hours, and what
// they did in the Hub and in the NT warehouse, in one timeline. Everything comes from /api/admin/team-activity, which decides on the
// server who may see whom (super admin: everyone; a manager: only the people under them, never themselves). Read-only.
import { useEffect, useMemo, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';

function nyToday() {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()); } catch (e) { return new Date().toISOString().substring(0, 10); }
}
function shiftDay(iso, n) { var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().substring(0, 10); }
function duration(seconds) {
  if (seconds == null) return '—';
  return Math.floor(seconds / 3600) + 'h ' + String(Math.floor(seconds / 60) % 60).padStart(2, '0') + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
}
function tm(iso) { if (!iso) return '—'; try { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return iso; } }
function dt(iso) { if (!iso) return ''; try { return new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }); } catch (e) { return iso; } }
function dayLabel(d) { try { return new Date(d + 'T12:00:00Z').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); } catch (e) { return d; } }
var OUT_WORDS = { signed_out: 'signed out', timed_out: 'idle timeout', unknown: 'unavailable', open: 'still signed in', continues: 'continues overnight' };
var SOURCE_STYLE = { Clock: 'bg-emerald-100 text-emerald-800', Hub: 'bg-blue-100 text-blue-800', 'NT warehouse': 'bg-amber-100 text-amber-900' };

export default function TeamActivityPanel() {
  var [people, setPeople] = useState(null);
  var [peopleErr, setPeopleErr] = useState('');
  var [personId, setPersonId] = useState('');
  var [preset, setPreset] = useState('7d');
  var [from, setFrom] = useState(function () { return shiftDay(nyToday(), -6); });
  var [to, setTo] = useState(nyToday);
  var [report, setReport] = useState(null);
  var [loading, setLoading] = useState(false);
  var [err, setErr] = useState('');
  var [show, setShow] = useState('all');

  useEffect(function () {
    var live = true;
    hubFetch('/api/admin/team-activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'people' }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server answered HTTP ' + r.status + '.' }; }); })
      .then(function (j) { if (!live) return; if (j && j.ok) { setPeople(j.people || []); } else { setPeopleErr((j && j.error) || 'Could not load the team.'); setPeople([]); } })
      .catch(function () { if (live) { setPeopleErr('Could not reach the Hub.'); setPeople([]); } });
    return function () { live = false; };
  }, []);

  function pickPreset(p) {
    var t = nyToday();
    setPreset(p);
    if (p === 'today') { setFrom(t); setTo(t); }
    else if (p === 'yesterday') { setFrom(shiftDay(t, -1)); setTo(shiftDay(t, -1)); }
    else if (p === '7d') { setFrom(shiftDay(t, -6)); setTo(t); }
    else if (p === '30d') { setFrom(shiftDay(t, -29)); setTo(t); }
  }

  useEffect(function () {
    if (!personId) { setReport(null); return; }
    var live = true;
    setLoading(true); setErr('');
    hubFetch('/api/admin/team-activity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'report', person_id: personId, from: from, to: to }) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, error: 'The server answered HTTP ' + r.status + '.' }; }); })
      .then(function (j) { if (!live) return; if (j && j.ok) { setReport(j); } else { setReport(null); setErr((j && j.error) || 'Could not load this report.'); } })
      .catch(function () { if (live) { setReport(null); setErr('Could not reach the Hub.'); } })
      .finally(function () { if (live) setLoading(false); });
    return function () { live = false; };
  }, [personId, from, to]);

  var lines = useMemo(function () {
    var all = (report && report.timeline) || [];
    return show === 'all' ? all : all.filter(function (e) { return e.source === show; });
  }, [report, show]);

  if (people === null) return <div className="text-xs text-slate-500 p-3">Loading your team…</div>;
  if (peopleErr) {
    return <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-900">{peopleErr}</div>;
  }

  var tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { tz = ''; }
  var counts = { Clock: 0, Hub: 0, 'NT warehouse': 0 };
  ((report && report.timeline) || []).forEach(function (e) { counts[e.source] = (counts[e.source] || 0) + 1; });

  return (
    <div>
      <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 mb-3 text-[11px] text-slate-600">
        Clock-in / clock-out times and the work each person did in the Hub and the NT warehouse. You see only the people under you — never your own report. Read-only.
      </div>
      <div className="flex flex-wrap gap-2 items-center mb-3">
        <select value={personId} onChange={function (e) { setPersonId(e.target.value); }} className="text-xs border border-slate-300 rounded px-2 py-1.5 min-w-[220px]">
          <option value="">Pick a team member…</option>
          {people.map(function (p) { return <option key={p.id} value={p.id}>{p.name}{p.reports_to_name ? ' (under ' + p.reports_to_name + ')' : ''}</option>; })}
        </select>
        {[['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days']].map(function (x) {
          return <button key={x[0]} onClick={function () { pickPreset(x[0]); }} className={'px-2 py-1 rounded text-[11px] font-semibold ' + (preset === x[0] ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600')}>{x[1]}</button>;
        })}
        <input type="date" value={from} onChange={function (e) { setPreset('custom'); setFrom(e.target.value); }} className="text-[11px] border border-slate-300 rounded px-1 py-1" />
        <span className="text-[11px] text-slate-400">to</span>
        <input type="date" value={to} onChange={function (e) { setPreset('custom'); setTo(e.target.value); }} className="text-[11px] border border-slate-300 rounded px-1 py-1" />
      </div>

      {people.length === 0 && <div className="text-xs text-slate-500">Nobody to show.</div>}
      {!personId && people.length > 0 && <div className="text-xs text-slate-500">Pick a team member to see their activity.</div>}
      {loading && <div className="text-xs text-slate-500">Loading…</div>}
      {err && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-800 mb-3">{err}</div>}

      {report && !loading && (
        <div>
          <div className="flex flex-wrap gap-2 mb-3">
            <div className="border border-slate-200 rounded-lg px-3 py-2"><div className="text-[10px] text-slate-500">Days signed in</div><div className="text-lg font-bold">{report.sessions_problem ? '—' : report.days.length}</div></div>
            <div className="border border-slate-200 rounded-lg px-3 py-2"><div className="text-[10px] text-slate-500">Time signed in</div><div className="text-lg font-bold">{duration(report.total_minutes == null ? null : Math.round(report.total_minutes * 60))}</div></div>
            <div className="border border-slate-200 rounded-lg px-3 py-2"><div className="text-[10px] text-slate-500">Hub actions</div><div className="text-lg font-bold">{report.hub.count}</div></div>
            <div className="border border-slate-200 rounded-lg px-3 py-2"><div className="text-[10px] text-slate-500">NT warehouse actions</div><div className="text-lg font-bold">{report.warehouse.ok ? report.warehouse.count : '—'}</div></div>
          </div>

          {!report.warehouse.ok && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 text-xs text-amber-900">
              <strong>NT warehouse:</strong> {report.warehouse.error}
            </div>
          )}
          {report.warehouse.ok && report.warehouse.matched === false && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 text-xs text-amber-900">
              <strong>NT warehouse:</strong> no warehouse account has this person's e-mail, so no warehouse actions can be matched to them.
            </div>
          )}
          {report.sessions_problem && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 text-xs text-red-800">{report.sessions_problem}</div>}
          {report.hub.problems.length > 0 && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3 text-xs text-red-800">Some Hub records could not be read: {report.hub.problems.join('; ')}</div>}
          {(report.hub.truncated.length > 0 || (report.warehouse.ok && report.warehouse.truncated)) && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 text-xs text-amber-900">Very busy period — only the newest 500 records per source are shown. Pick fewer days to see everything.</div>
          )}

          <div className="text-xs font-bold text-slate-700 mb-1">Clock in / clock out</div>
          <div className="text-xs text-slate-600 mb-1">Times in your time zone{tz ? ' (' + tz + ')' : ''}. New York dates. Hub and Warehouse time counts once. Idle begins after 5 minutes without activity. Only a timeout of the last open session counts as an idle logout.</div>
          {report.days.some(d => d.legacy) && <div className="text-xs text-amber-800 mb-1">Older sign-in times are estimates when available. Active and idle time were not measured on those days.</div>}
          <div className="overflow-x-auto mb-4">
            <table className="w-full text-xs border border-slate-200">
              <thead className="bg-slate-100 text-slate-600"><tr>
                <th className="text-left px-2 py-1">Day</th><th className="text-left px-2 py-1">Clocked in</th><th className="text-left px-2 py-1">Clocked out</th><th className="text-right px-2 py-1">Logged in</th><th className="text-right px-2 py-1">Active</th><th className="text-right px-2 py-1">Idle</th><th className="text-right px-2 py-1">Idle logouts</th><th className="text-left px-2 py-1">Sessions</th>
              </tr></thead>
              <tbody>
                {report.days.length === 0 && <tr><td colSpan={8} className="px-2 py-2 text-slate-500">{report.sessions_problem ? 'Attendance unavailable.' : 'No sign-ins in these days.'}</td></tr>}
                {report.days.map(function (d) {
                  return (
                    <tr key={d.date} className="border-t border-slate-100 align-top">
                      <td className="px-2 py-1 font-semibold whitespace-nowrap">{dayLabel(d.date)}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{d.overnight ? 'Already signed in' : tm(d.first_in)}</td>
                      <td className="px-2 py-1 whitespace-nowrap">{d.last_out ? tm(d.last_out) : '—'}{d.last_out_kind && d.last_out_kind !== 'signed_out' ? <span className="text-[10px] text-amber-700 ml-1">({OUT_WORDS[d.last_out_kind]})</span> : null}</td>
                      <td className="px-2 py-1 text-right font-semibold whitespace-nowrap">{d.legacy && d.logged_seconds != null ? '≈ ' : ''}{duration(d.logged_seconds)}</td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">{d.legacy ? 'Unmeasured' : duration(d.active_seconds)}</td>
                      <td className="px-2 py-1 text-right whitespace-nowrap">{d.legacy ? 'Unmeasured' : duration(d.idle_seconds)}</td>
                      <td className="px-2 py-1 text-right">{d.idle_logouts ?? '—'}</td>
                      <td className="px-2 py-1 text-[10px] text-slate-600">
                        {d.sessions.map(function (s, i) {
                          return <div key={i}>{s.source} · {s.in_at ? tm(s.in_at) : 'Overnight'} → {s.out_at ? tm(s.out_at) : ''} <span className="text-slate-600">({OUT_WORDS[s.out_kind]})</span></div>;
                        })}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex items-center gap-2 mb-1">
            <div className="text-xs font-bold text-slate-700">Timeline</div>
            {[['all', 'All'], ['Clock', 'In / out'], ['Hub', 'Hub'], ['NT warehouse', 'NT warehouse']].map(function (x) {
              var n = x[0] === 'all' ? ((report.timeline || []).length) : (counts[x[0]] || 0);
              return <button key={x[0]} onClick={function () { setShow(x[0]); }} className={'px-2 py-0.5 rounded text-[10px] font-semibold ' + (show === x[0] ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600')}>{x[1]} ({n})</button>;
            })}
          </div>
          <div className="border border-slate-200 rounded max-h-[520px] overflow-y-auto">
            {lines.length === 0 && <div className="px-2 py-2 text-xs text-slate-500">Nothing in these days.</div>}
            {lines.map(function (e, i) {
              return (
                <div key={i} className="flex gap-2 px-2 py-1 border-b border-slate-100 text-xs items-start">
                  <span className="text-slate-500 whitespace-nowrap w-[110px] shrink-0">{dt(e.at)} {tm(e.at)}</span>
                  <span className={'text-[10px] font-semibold rounded px-1.5 py-0.5 whitespace-nowrap shrink-0 ' + (SOURCE_STYLE[e.source] || 'bg-slate-100 text-slate-700')}>{e.source === 'Clock' ? 'In / out' : e.source}</span>
                  <span className="text-slate-800">{e.text}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
