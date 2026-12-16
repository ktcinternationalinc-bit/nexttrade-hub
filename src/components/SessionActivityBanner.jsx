import React from 'react';

function duration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = (seconds % 60).toString().padStart(2, '0');
  return `${minutes}m ${remainder}s`;
}

export default function SessionActivityBanner({ clock }) {
  if (!clock) return null;

  return (
    <aside aria-label="Session activity" className="pointer-events-none fixed bottom-4 left-1/2 z-[10000] w-max max-w-[calc(100%_-_2rem)] -translate-x-1/2 rounded-lg border border-amber-600 bg-slate-900 px-4 py-2 text-sm text-amber-100 shadow-lg">
      <span aria-live="polite" className="font-semibold">{clock.meeting ? 'In meeting' : clock.idle ? 'Idle' : 'Time since last action'}</span>{' '}
      {!clock.meeting && <span className="tabular-nums">{duration(clock.elapsedSeconds)}</span>}
      <span className="ml-3">Automatic sign-out in <span className="font-semibold tabular-nums">{duration(clock.secondsUntilSignOut)}</span></span>
    </aside>
  );
}
