'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

const MINUTE = 60_000;
const SHOW_AFTER = 5 * MINUTE;
const IDLE_AFTER = SHOW_AFTER;
const SIGN_OUT_AFTER = 45 * MINUTE;
const SYNC_INTERVAL = MINUTE;
const ACTIVITY_INTERVAL = 15_000;
const RETRY_INTERVAL = 5_000;
const ACTION_EVENTS = ['pointerdown', 'pointermove', 'click', 'keydown', 'wheel', 'input'];

export function getSessionActivityClock(lastActivity, expires, now) {
  const sinceAction = Math.max(0, now - lastActivity);
  if (sinceAction < SHOW_AFTER && now < expires) return null;
  return {
    idle: sinceAction >= IDLE_AFTER,
    elapsedSeconds: Math.floor(Math.max(0, sinceAction >= IDLE_AFTER ? sinceAction - IDLE_AFTER : sinceAction) / 1000),
    secondsUntilSignOut: Math.max(0, Math.ceil((expires - now) / 1000)),
  };
}

export function authSessionId(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { session_id: id, hub_role: hubRole, role } = JSON.parse(atob(payload));
    if (hubRole === 'accountant' || role === 'hub_accountant') return null;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export function useSessionActivity({ enabled, sessionKey, onActivity, onTimeout }) {
  const [clock, setClock] = useState(null);
  const controls = useRef(null);
  const bridgeAccount = useRef(null);
  const handlers = useRef({ onActivity, onTimeout });
  handlers.current = { onActivity, onTimeout };

  useEffect(() => {
    setClock(null);
    bridgeAccount.current = null;
    if (!enabled) return;

    let disposed = false;
    let closing = false;
    let sessionId;
    let channel;
    let pendingInput = null;
    let offset = 0;
    let confirmed = null;
    let meetingUntil = 0;
    let requestInProgress = false;
    let nextAttempt = 0;
    let nextActivity = 0;
    let nextStatus = 0;
    let nextBridgeSignal = 0;
    let nextMotion = 0;
    const openedAt = Date.now();
    let localLastInput = null;

    const serverNow = () => Date.now() + offset;

    function showClock() {
      const currentTime = Date.now();
      const localExpires = localLastInput == null ? -Infinity : localLastInput + SIGN_OUT_AFTER;
      const elapsedFrom = Math.max(localLastInput ?? -Infinity, confirmed ? confirmed.lastActivity - offset : openedAt);
      const expires = Math.max(localExpires, confirmed ? confirmed.expires - offset : openedAt + SIGN_OUT_AFTER);
      const next = getSessionActivityClock(elapsedFrom, expires, currentTime);
      if (next && meetingUntil>serverNow()) next.meeting=true;
      setClock(previous => previous?.meeting===next?.meeting && previous?.idle === next?.idle && previous?.elapsedSeconds === next?.elapsedSeconds &&
        previous?.secondsUntilSignOut === next?.secondsUntilSignOut ? previous : next);
      return currentTime >= expires;
    }

    function endLocally(reason) {
      if (disposed || closing) return;
      closing = true;
      setClock(null);
      handlers.current.onTimeout?.(reason, sessionKey);
    }

    function applyClock(data, fromServer) {
      if(fromServer && data.meetingUntil!==undefined) meetingUntil=Date.parse(data.meetingUntil)||0;
      const lastActivity = Date.parse(data.last_activity_at);
      const expires = Date.parse(data.expires_at);
      if (fromServer) {
        bridgeAccount.current = typeof data.bridge_account === 'string' ? data.bridge_account : null;
        const timestamp = Date.parse(data.server_at);
        if (Number.isFinite(timestamp)) offset = timestamp - Date.now();
        if (data.ended_at) {
          channel?.postMessage({ expired: true });
          endLocally(data.logout_reason || 'auto_timeout');
          return;
        }
      }
      if (!Number.isFinite(lastActivity) || !Number.isFinite(expires)) return;
      // Opening or refreshing a tab uses the original login's clock as soon as it is known.
      if (!confirmed || lastActivity >= confirmed.lastActivity) {
        confirmed = { lastActivity, expires };
      }
      showClock();
      if (fromServer) channel?.postMessage({ last_activity_at: data.last_activity_at, expires_at: data.expires_at });
    }

    async function send(action, input) {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      const id = authSessionId(token || '');
      if (disposed || !id || (sessionKey && sessionKey !== id) || (sessionId && sessionId !== id)) return null;
      if (!sessionId) {
        sessionId = id;
        if (typeof BroadcastChannel === 'function') {
          channel = new BroadcastChannel('ktc-session-activity:' + id);
          channel.onmessage = ({ data }) => {
            if (closing || !data) return;
            if (data.expired) {
              nextStatus = 0;
              pump();
            } else {
              applyClock(data, false);
            }
          };
        }
      }
      const body = { action };
      if (input != null) body.activity_at = new Date(input + offset).toISOString();
      const response = await fetch('/api/session-activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
        keepalive: true,
        signal: AbortSignal.timeout?.(7000),
      });
      const data = await response.json();
      if (!response.ok && !data.ended_at) throw new Error('Session activity is unavailable');
      return data;
    }

    function pump(flush = false) {
      if (disposed || closing) return;
      const expiredLocally = showClock();
      const now = Date.now();
      if (requestInProgress || now < nextAttempt) return;
      const hasFreshInput = pendingInput != null && now - pendingInput < 2 * MINUTE;
      const sendInput = confirmed && hasFreshInput && (flush || now >= nextActivity);
      if (!sendInput && confirmed && !expiredLocally && now < nextStatus) return;
      const input = sendInput ? pendingInput : null;
      if (sendInput) pendingInput = null;
      requestInProgress = true;
      const action = confirmed ? (sendInput ? 'activity' : 'status') : 'start';
      send(action, input).then(data => {
        if (disposed || closing) return;
        if (!data) {
          nextAttempt = Date.now() + RETRY_INTERVAL;
          if (showClock()) endLocally('auto_timeout');
          return;
        }
        applyClock(data, true);
        nextStatus = Date.now() + SYNC_INTERVAL;
        if (sendInput) nextActivity = Date.now() + ACTIVITY_INTERVAL;
        // Check the server clock even when the browser clock was waiting on a stale tab.
        if (!closing && confirmed && serverNow() >= confirmed.expires) endLocally('auto_timeout');
      }).catch(() => {
        if (disposed || closing) return;
        if (input != null) pendingInput = Math.max(pendingInput ?? input, input);
        nextAttempt = Date.now() + RETRY_INTERVAL;
        if (showClock()) endLocally('auto_timeout');
      }).finally(() => { requestInProgress = false; });
    }

    function recordActivity(source = 'warehouse') {
      if (disposed || closing || document.visibilityState === 'hidden') return false;
      if (showClock()) {
        pump();
        return false;
      }
      const now = Date.now();
      localLastInput = now;
      pendingInput = now;
      if (source === 'hub' && now >= nextBridgeSignal) {
        nextBridgeSignal = now + 1000;
        handlers.current.onActivity?.(sessionKey);
      }
      pump();
      return true;
    }

    function onInput(event) {
      if (!event.isTrusted || document.visibilityState === 'hidden') return;
      if (event.type === 'pointermove') {
        if ((!event.movementX && !event.movementY) || Date.now() < nextMotion) return;
        nextMotion = Date.now() + 500;
      }
      const accept = event.repeat ? !closing && !showClock() : recordActivity('hub');
      if (accept) return;
      if (event.type !== 'wheel' && event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
      pump();
    }

    function onVisible() {
      if (document.visibilityState === 'hidden') {
        if (pendingInput != null) pump(true);
      } else {
        nextStatus = 0;
        pump();
      }
    }

    async function endSession() {
      if (closing || disposed) return;
      closing = true;
      setClock(null);
      try {
        const data = await send('logout');
        if (data?.ended_at) channel?.postMessage({ expired: true });
      } catch { /* Manual browser logout still proceeds. */ }
    }

    const flush = () => { if (pendingInput != null) pump(true); };
    controls.current = { recordActivity, endSession };
    for (const event of ACTION_EVENTS) {
      window.addEventListener(event, onInput, { passive: event === 'wheel', capture: true });
    }
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', flush);
    const timer = window.setInterval(pump, 1000);
    pump();

    return () => {
      disposed = true;
      controls.current = null;
      window.clearInterval(timer);
      for (const event of ACTION_EVENTS) window.removeEventListener(event, onInput, true);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', flush);
      channel?.close();
    };
  }, [enabled, sessionKey]);

  const recordActivity = useCallback(() => controls.current?.recordActivity(), []);
  const endSession = useCallback(() => controls.current?.endSession(), []);
  const getBridgeAccount = useCallback(() => bridgeAccount.current, []);
  return { clock, recordActivity, endSession, getBridgeAccount };
}
