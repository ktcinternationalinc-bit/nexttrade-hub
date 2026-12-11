'use client';
import React, { useEffect, useState } from 'react';

export default function DashboardToolbarTotals({ userId, activity, children }) {
  // The parent keys this component by signed-in user. Wait for that user's
  // preference before rendering amounts, including on the first hydrated frame.
  const [visible, setVisible] = useState(null);
  const storageKey = userId ? 'hub.dashboard.toolbarTotals.' + userId : null;

  useEffect(() => {
    if (!storageKey) return;
    function readPreference() {
      try {
        setVisible(window.localStorage.getItem(storageKey) !== 'hidden');
      } catch {
        setVisible(true);
      }
    }
    function onStorage(event) {
      if (event.key === storageKey || event.key === null) readPreference();
    }
    readPreference();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageKey]);

  function toggleTotals() {
    const next = !visible;
    setVisible(next);
    try {
      window.localStorage.setItem(storageKey, next ? 'visible' : 'hidden');
    } catch { /* The control still works on this page if storage is unavailable. */ }
  }

  return <>
    <button type="button" aria-controls="dashboard-toolbar-totals" aria-expanded={visible === true}
      disabled={visible === null} onClick={toggleTotals}
      className="shrink-0 px-2 py-1 rounded border border-zinc-600 text-zinc-200 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400">
      {visible ? 'Hide toolbar totals' : 'Show toolbar totals'}
    </button>
    <div className="min-w-0 flex items-center gap-6 overflow-x-auto">
      <div id="dashboard-toolbar-totals" hidden={!visible} className={visible ? 'flex shrink-0 items-center gap-6' : undefined}>
        {visible && children}
      </div>
      {visible && <span aria-hidden="true" className="text-zinc-700">│</span>}
      {activity}
    </div>
  </>;
}
