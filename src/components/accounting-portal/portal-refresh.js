'use client';
import { useEffect, useRef, useState } from 'react';

// A bank import need not generate a category change. Only the visible section
// re-reads its current scope. Coalesce changes while editing or reading.
export const IMPORT_CHECK_MS = 180000;
export const RETURN_CHECK_MS = 30000;

// Re-read the same authorized list without re-running the scope-change
// handler, which clears section-specific selections and forms.
export function usePortalListRefresh(body, enabled, paused, requestNo, call, setData, setError) {
  const canRead = !!(enabled && body.company && body.from && body.to);
  const refresh = usePortalRefresh(JSON.stringify(body), canRead, !!paused, accept => {
    const id = requestNo.current;
    return call(body).then(answer => {
      if (!accept() || requestNo.current !== id) return;
      if (!answer?.ok) {
        setData(null);
        setError(answer?.error || 'Could not refresh this list.');
        return;
      }
      setData(answer);
      setError('');
    });
  });
  return { ...refresh, disabled: !canRead || !!paused || refresh.refreshing };
}

export function usePortalRefresh(scope, enabled, paused, read) {
  const latest = useRef(null);
  const current = useRef(null);
  const [refreshing, setRefreshing] = useState(false);
  latest.current = { scope, enabled, paused, read };
  useEffect(function () {
    setRefreshing(false);
    if (!enabled || typeof window === 'undefined') return;
    let last = Date.now(), running = false, queued = false;
    const visible = () => document.visibilityState !== 'hidden' && window.navigator?.onLine !== false;
    const live = () => current.current === request && latest.current.scope === scope && latest.current.enabled;
    function request(reason) {
      if (!live()) return;
      const elapsed = Date.now() - last;
      const due = reason === 'return' ? RETURN_CHECK_MS : IMPORT_CHECK_MS;
      if (reason === 'change') queued = true;
      if (reason !== 'manual' && !queued && elapsed < due) return;
      if (running || latest.current.paused || (!visible() && reason !== 'manual')) return;
      running = true;
      queued = false;
      last = Date.now();
      setRefreshing(true);
      const accept = () => {
        if (!live()) return false;
        if (latest.current.paused) { queued = true; return false; }
        return true;
      };
      Promise.resolve().then(() => accept() && latest.current.read(accept)).catch(() => {
        // Network errors are normally returned as failed reads by the portal.
        // A rejected request must not stop subsequent refreshes.
      }).finally(() => {
        running = false;
        if (!live()) return;
        setRefreshing(false);
        if (queued && !latest.current.paused) request('change');
      });
    }
    current.current = request;
    const wake = () => request('return');
    const timer = window.setInterval(() => request('timer'), RETURN_CHECK_MS);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return function () {
      current.current = null;
      window.clearInterval(timer);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [scope, enabled]);
  useEffect(function () {
    if (!paused && current.current) current.current('resume');
  }, [paused]);
  return {
    refreshing,
    manual: () => current.current && current.current('manual'),
    changed: () => current.current && current.current('change')
  };
}
