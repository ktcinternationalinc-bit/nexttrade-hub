'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const statuses = [
  { id: 'active', label: 'Logged in · متصل', color: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200' },
  { id: 'idle', label: 'Idle · خامل', color: 'border-amber-500/50 bg-amber-500/10 text-amber-200' },
  { id: 'signed_out', label: 'Logged out · غير متصل', color: 'border-slate-500 bg-slate-700/50 text-slate-100' },
];

export function useTeamPresence() {
  const [snapshot, setSnapshot] = useState(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let currentRequest;
    let registered = false;
    async function refresh() {
      currentRequest?.abort();
      const request = new AbortController();
      currentRequest = request;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || request.signal.aborted) return;
        if (!registered) {
          // Idempotent start never renews an existing session. Wait for it
          // before the first snapshot so first sign-in cannot appear offline.
          const registration = await fetch('/api/session-activity', {
            method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'start' }), signal: request.signal,
          });
          if (!registration.ok || (await registration.json()).ended_at) throw new Error('Session not active');
          registered = true;
        }
        const response = await fetch('/api/session-activity?presence=1', {
          headers: { Authorization: 'Bearer ' + session.access_token },
          signal: request.signal,
        });
        if (!response.ok) throw new Error('Presence unavailable');
        const next = await response.json();
        if (request.signal.aborted) return;
        setSnapshot(next.team);
        setUnavailable(false);
      } catch {
        if (!request.signal.aborted) setUnavailable(true);
      }
    }
    function refreshIfVisible() {
      if (document.visibilityState === 'visible') refresh();
    }
    refresh();
    const poll = setInterval(refreshIfVisible, 15_000);
    document.addEventListener('visibilitychange', refreshIfVisible);
    return () => {
      currentRequest?.abort();
      clearInterval(poll);
      document.removeEventListener('visibilitychange', refreshIfVisible);
    };
  }, []);

  return { snapshot, unavailable };
}

export default function TeamPresence({ onOpenHistory }) {
  const { snapshot, unavailable } = useTeamPresence();
  const [selected, setSelected] = useState(null);
  const team = snapshot || [];
  const rows = selected ? team.filter((member) => member.status === selected) : team;
  const counts = Object.fromEntries(statuses.map(({ id }) => [
    id, team.filter((member) => member.status === id).length,
  ]));

  return (
    <section aria-labelledby="team-presence-title" className="mb-4 rounded-xl border border-slate-700 bg-slate-900 p-3 text-slate-100 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="team-presence-title" className="text-base font-semibold">Team Presence <span className="text-sm text-slate-300">· حالة الفريق</span></h2>
        {onOpenHistory && <button type="button" onClick={onOpenHistory} className="text-sm font-medium text-amber-200 underline">Login &amp; idle history</button>}
      </div>
      {unavailable && (
        <p role="status" className="mb-3 text-sm text-amber-200">
          {snapshot ? 'Live status could not refresh. Showing the latest available activity. / تعذّر تحديث حالة الفريق.' : 'Team presence is unavailable. / حالة الفريق غير متاحة.'}
        </p>
      )}
      {snapshot ? (
        <>
          <div className="mb-3 grid grid-cols-3 gap-2" aria-label="Filter team by status">
            {statuses.map(({ id, label, color }) => (
              <button key={id} type="button" aria-pressed={selected === id}
                onClick={() => setSelected((previous) => previous === id ? null : id)}
                className={`rounded-lg border px-2 py-2 text-left text-xs font-medium ${color} ${selected === id ? 'ring-2 ring-current' : ''}`}>
                <span className="mb-0.5 block text-lg font-bold tabular-nums">{counts[id]}</span>{label}
              </button>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="border-b border-slate-700 text-xs text-slate-300">
                <tr>
                  <th scope="col" className="px-2 py-2">Team member</th>
                  <th scope="col" className="px-2 py-2">Current status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((member) => {
                  const status = statuses.find(({ id }) => id === member.status);
                  return (
                    <tr key={member.id} className="border-b border-slate-800 last:border-0">
                      <th scope="row" className="px-2 py-2 font-medium">{member.name}</th>
                      <td className="px-2 py-2">
                        <span className={`inline-block rounded border px-1.5 py-0.5 text-xs font-semibold ${status.color}`}>{status.label}</span>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <tr><td colSpan={2} className="px-2 py-2 text-slate-300">No team members in this view. / لا يوجد أعضاء في هذا العرض.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      ) : !unavailable && <p role="status" className="text-sm text-slate-300">Loading team presence… / جارٍ تحميل حالة الفريق…</p>}
    </section>
  );
}
