'use client';
// Audit coverage (Max 9 Dec 2026): records every download / export / print in the Hub (who, when, screen, file) — see
// src/lib/action-recorder.js. Mounted once in the root layout; renders nothing. A page with nobody signed in sends nothing.
import { useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { installActionRecorder } from '../lib/action-recorder';

export function sendActionRecord(body) {
  return supabase.auth.getSession().then(function (s) {
    var token = s && s.data && s.data.session ? s.data.session.access_token : '';
    if (!token) { return null; } // not signed in (sign-in page, public pages): nothing to name
    return fetch('/api/audit/event', {
      method: 'POST',
      keepalive: true, // the record still goes if the page moves on
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  });
}

export default function ActionRecorder() {
  useEffect(function () {
    if (typeof window === 'undefined') { return; }
    installActionRecorder(window, sendActionRecord);
  }, []);
  return null;
}
