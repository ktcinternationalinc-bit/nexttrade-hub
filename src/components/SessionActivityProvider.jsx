'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { supabase } from '../lib/supabase';
import { authSessionId, useSessionActivity } from '../lib/use-session-activity';
import SessionActivityBanner from './SessionActivityBanner';

const ActivityContext = createContext(null);
const incomingType = 'nt-warehouse-session-activity';
const outgoingType = 'ktc-hub-session-activity';

export function useActivitySession() {
  return useContext(ActivityContext);
}

export default function SessionActivityProvider({ children }) {
  const [sessionKey, setSessionKey] = useState(null);
  const currentKey = useRef(null);
  const pathname = usePathname();
  const frames = useRef(new Map());
  const bridgeAccount = useRef(() => null);

  useEffect(() => {
    let current = true;
    let authEventSeen = false;
    const updateSession = (session) => {
      if (!current) return;
      const next = session ? authSessionId(session.access_token) : null;
      if (next === currentKey.current) return;
      currentKey.current = next;
      bridgeAccount.current = () => null;
      setSessionKey(next);
    };
    supabase.auth.getSession().then(({ data }) => {
      if (!authEventSeen) updateSession(data?.session);
    }).catch(() => {});
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventSeen = true;
      updateSession(session);
    });
    return () => {
      current = false;
      data?.subscription?.unsubscribe();
    };
  }, []);

  const sendToWarehouse = useCallback((event) => {
    const account = bridgeAccount.current();
    if (!account) return;
    for (const [target, origin] of frames.current) {
      target.postMessage({ type: outgoingType, event, account }, origin);
    }
  }, []);

  const signOutLocal = useCallback(async (expectedSession) => {
    if (expectedSession !== currentKey.current) return;
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } finally {
      if (!currentKey.current || currentKey.current === expectedSession) {
        try { window.localStorage.removeItem('sb-ktc-auth'); } catch { /* Browser storage may be disabled. */ }
        window.location.replace('/login');
      }
    }
  }, []);

  const { clock, recordActivity, endSession, getBridgeAccount } = useSessionActivity({
    enabled: Boolean(sessionKey) && !pathname?.startsWith('/login'),
    sessionKey,
    onActivity: (sourceSession) => {
      if (sourceSession === currentKey.current) sendToWarehouse('activity');
    },
    onTimeout: (_reason, sourceSession) => {
      if (sourceSession !== currentKey.current) return;
      sendToWarehouse('logout');
      void signOutLocal(sourceSession).catch(() => {});
    },
  });
  bridgeAccount.current = () => currentKey.current === sessionKey ? getBridgeAccount() : null;

  useEffect(() => {
    if (!sessionKey) return;
    const onMessage = (message) => {
      if (message.data?.type !== incomingType || frames.current.get(message.source) !== message.origin) return;
      const account = bridgeAccount.current();
      if (!account || message.data.account !== account) return;
      if (message.data.event === 'activity') recordActivity();
      if (message.data.event === 'logout') void endSession().finally(() => signOutLocal(sessionKey)).catch(() => {});
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [sessionKey, recordActivity, endSession, getBridgeAccount, signOutLocal]);

  const registerWarehouse = useCallback((target, origin) => {
    if (!target) return () => {};
    frames.current.set(target, origin);
    return () => frames.current.delete(target);
  }, []);

  const recordSignOut = useCallback(async () => {
    sendToWarehouse('logout');
    await endSession();
  }, [sendToWarehouse, endSession]);

  const context = useMemo(() => ({ registerWarehouse, recordSignOut }), [registerWarehouse, recordSignOut]);
  return (
    <ActivityContext.Provider value={context}>
      <SessionActivityBanner clock={clock} />
      {children}
    </ActivityContext.Provider>
  );
}
