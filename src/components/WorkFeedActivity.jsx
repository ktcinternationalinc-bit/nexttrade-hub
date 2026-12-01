'use client';

import { useEffect, useState } from 'react';
import { hubFetch } from '../lib/hub-fetch';
import { taskOf } from '../lib/work-feed-tasks';

export default function WorkFeedActivity({ subject, refreshKey }) {
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const subjectId = subject?.id;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ offset: String(offset) });
    if (subjectId) query.set('user', subjectId);
    setData(null);
    setError('');
    hubFetch('/api/work-feed/activity?' + query, { signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Activity could not be loaded.');
      if (!controller.signal.aborted) setData(result);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure.message || 'Activity could not be loaded.');
    });
    return () => controller.abort();
  }, [subjectId, offset, refreshKey]);

  if (error) return <p role="alert" className="py-3 text-sm text-red-300">{error}</p>;
  if (!data) return <p role="status" className="py-3 text-sm text-neutral-300">Loading activity…</p>;
  const total = data.completed + data.updated;

  return <section aria-label={subject ? subject.name + '’s work activity' : 'My work activity'} className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <div className="min-w-28 border border-neutral-600 px-3 py-2"><strong className="block text-xl tabular-nums">{data.completed}</strong><span className="text-sm">Completed</span></div>
      <div className="min-w-28 border border-neutral-600 px-3 py-2"><strong className="block text-xl tabular-nums">{data.updated}</strong><span className="text-sm">Other updates</span></div>
    </div>
    <p className="text-xs text-neutral-300">Activity covers bill, wire, and cost work saved from the feed.</p>
    {total === 0 && <p className="border border-neutral-700 px-3 py-4 text-sm">No recorded Work Feed activity yet.</p>}
    {data.rows.length > 0 && <ul className="divide-y divide-neutral-700 border border-neutral-700">
      {data.rows.map(({ id, at, activity }) => <li key={id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
        <div>
          <div className="font-semibold">{activity.title}</div>
          <div className="text-neutral-300">{activity.change} · {taskOf(activity.task)?.label}</div>
        </div>
        <div className="text-xs text-neutral-300">
          <span className={activity.outcome === 'completed' ? 'font-semibold text-green-300' : 'font-semibold'}>{activity.outcome === 'completed' ? 'Completed' : 'Updated'}</span>
          {' · '}<time dateTime={at}>{new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
        </div>
      </li>)}
    </ul>}
    {(offset > 0 || offset + data.rows.length < total) && <div className="flex items-center gap-3 text-sm">
      <button type="button" className="border border-neutral-600 px-2 py-1 disabled:opacity-50" disabled={offset === 0}
        onClick={() => setOffset(previous => Math.max(0, previous - data.pageSize))}>Newer</button>
      <span className="text-neutral-300">{data.rows.length > 0 ? (offset + 1) + '–' + (offset + data.rows.length) + ' of ' + total : 'No entries on this page'}</span>
      <button type="button" className="border border-neutral-600 px-2 py-1 disabled:opacity-50" disabled={offset + data.rows.length >= total}
        onClick={() => setOffset(previous => previous + data.pageSize)}>Older</button>
    </div>}
  </section>;
}
