'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { fmtET } from '../lib/et-time';

const DIAL_KEYS = [['1','2','3'],['4','5','6'],['7','8','9'],['*','0','#']];

// v55.24 — Robust error-to-string formatter.
//
// JavaScript "errors" come in many shapes:
//   • Real Error objects       (have .message)
//   • DOM Event objects        (no .message — what caused the original
//                               "[object Event]" bug; thrown by script
//                               tag onerror, fetch network errors, etc.)
//   • Plain strings            ("oops")
//   • Plain objects            ({code:'X',reason:'Y'})
//   • Twilio errors            (have .code, .message, .twilioError)
//   • undefined / null         (when something throws nothing)
//
// String(e) on an Event yields "[object Event]" with zero info. This
// helper extracts whatever's actually useful and falls back to a
// concrete message rather than leaking the type-coercion garbage.
function formatErr(e) {
  if (e == null) return 'unknown error (no error value)';
  if (typeof e === 'string') return e;
  if (e instanceof Error) {
    // Twilio errors have a .code in addition to .message; show both
    if (e.code !== undefined) {
      var base = '[' + e.code + '] ' + e.message;
      // v55.83-A.6.27.12 — add actionable hints for the codes we keep
      // hitting in production so the operator knows what to do next.
      if (e.code === 20101 || e.code === '20101') {
        return base + '\n→ Action: Twilio access token is invalid or expired. Refresh the page; if that fails, ask the admin to verify TWILIO_API_KEY/SECRET in Vercel env vars.';
      }
      if (e.code === 31005 || e.code === '31005') {
        return base + '\n→ Action: WebSocket connection lost. Check network and reload.';
      }
      if (e.code === 31201 || e.code === '31201') {
        return base + '\n→ Action: Microphone permission denied. Click the 🔒/🎙 icon in the browser address bar and allow microphone.';
      }
      return base;
    }
    return e.message || 'Error (no message)';
  }
  // DOM Event — try to get the source URL or type
  if (typeof Event !== 'undefined' && e instanceof Event) {
    var t = e.target;
    var src = t && (t.src || t.href || t.tagName) ? (t.src || t.href || t.tagName) : '';
    return 'Resource load error (' + (e.type || 'event') + ')' + (src ? ' for: ' + src : '');
  }
  // Object with a .message — common shape for non-Error errors
  if (typeof e === 'object' && e !== null) {
    if (e.message) return String(e.message);
    if (e.error) return String(e.error);
    if (e.code) return 'Code ' + String(e.code);
    try {
      var s = JSON.stringify(e);
      if (s && s !== '{}') return s;
    } catch (_) {}
  }
  return String(e);
}

export default function PhoneWidget({ user, userProfile, users, customers }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('dial'); // dial | log | settings
  const [number, setNumber] = useState('');
  const [callState, setCallState] = useState('idle'); // idle | connecting | active | incoming | ringing
  const [callDuration, setCallDuration] = useState(0);
  const [incomingCaller, setIncomingCaller] = useState(null);
  const [logs, setLogs] = useState([]);
  const [phoneNumbers, setPhoneNumbers] = useState([]);
  const [myNumber, setMyNumber] = useState(null);
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);

  const deviceRef = useRef(null);
  const connectionRef = useRef(null);
  const connectingRef = useRef(null);
  const timerRef = useRef(null);
  // v55.40 — deviceReady = true once Twilio registers us as a Client.
  // Used to render a green "ready" dot on the floating phone button so
  // team members can see at a glance whether the system can actually
  // route inbound calls to them right now.
  const [deviceReady, setDeviceReady] = useState(false);
  // endCall is defined further down (it depends on state setters), but it
  // gets referenced from inside Twilio event callbacks set up earlier.
  // We hold it in a ref so the callbacks always reach the latest version
  // without any source-order dependency or stale-closure bugs.
  const endCallRef = useRef(() => {});
  const myId = userProfile?.id || user?.id;
  const padRef = useRef(null);
  const toneQueue = useRef({ pending: '', timer: null });
  const [tonesSent, setTonesSent] = useState(0);
  const clearTones = useCallback(() => {
    clearTimeout(toneQueue.current.timer);
    toneQueue.current = { pending: '', timer: null };
    setTonesSent(0);
  }, []);

  // A second insertDTMF can replace unsent tones. Space each key beyond
  // the SDK's tone + gap, and never carry queued input to a different call.
  const sendTones = useCallback((keys) => {
    const call = connectionRef.current;
    if (callState !== 'active' || !call || !/^[0-9*#]+$/.test(keys)) return;
    const queue = toneQueue.current;
    if (queue.pending.length + keys.length > 64) {
      setError('Too many digits at once. Wait for the keypad and try again.');
      return;
    }
    queue.pending += keys;
    if (queue.timer !== null) return;
    function next() {
      if (toneQueue.current !== queue || connectionRef.current !== call) return;
      queue.timer = null;
      if (!queue.pending) return;
      try {
        if (typeof call.status === 'function' && call.status() !== 'open') throw new Error();
        call.sendDigits(queue.pending[0]);
        queue.pending = queue.pending.slice(1);
        setTonesSent(n => n + 1);
        queue.timer = setTimeout(next, 275);
      } catch {
        clearTones();
        setError('Could not send keypad tones. Check the call and try again.');
      }
    }
    next();
  }, [callState, clearTones]);

  useEffect(() => {
    if (!open || tab !== 'dial' || callState !== 'active') return;
    const onKey = e => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || !/^[0-9*#]$/.test(e.key)) return;
      if (e.target !== document.body && !padRef.current?.contains(e.target)) return;
      e.preventDefault();
      if (!e.repeat) sendTones(e.key);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, tab, callState, sendTones]);

  const activateCall = useCallback(call => {
    if (connectionRef.current !== call) return;
    setTab('dial');
    setOpen(true);
    setCallState('active');
    setCallDuration(0);
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => setCallDuration(prev => prev + 1), 1000);
  }, []);

  // Load call logs and phone numbers
  const loadData = useCallback(async () => {
    try {
      const [{ data: l }, { data: n }] = await Promise.all([
        supabase.from('phone_calls').select('*').eq('user_id', myId).order('started_at', { ascending: false }).limit(50),
        supabase.from('phone_numbers').select('*').order('created_at'),
      ]);
      setLogs(l || []);
      setPhoneNumbers(n || []);
      const mine = (n || []).find(p => p.assigned_to === myId);
      setMyNumber(mine?.phone_number || null);
    } catch (e) {}
  }, [myId]);

  useEffect(() => { loadData(); }, [loadData]);

  // Initialize Twilio Voice SDK v2 Device.
  //
  // Major changes vs v1 (which we used previously):
  //   • Different URL — /js/voice/releases/2.x.x/ not /js/client/...
  //   • Device is created with a Token, then call .register()
  //   • Token expiry handled via 'tokenWillExpire' event
  //   • Incoming call object is named 'Call' not 'Connection' but the event
  //     is still 'incoming'
  //
  // We always init when there's a logged-in user — even if they have no
  // assigned phone number. They might still need to receive incoming calls
  // through their browser if someone <Dial><Client>uuid</Client></Dial>'s them.
  const initDevice = useCallback(async () => {
    if (deviceRef.current) return;
    if (typeof window === 'undefined') return;
    if (!myId) return;

    try {
      // 1. Load the Twilio Voice SDK v2.
      //
      // v55.25 — REWRITTEN. We now import the SDK from the npm package
      // `@twilio/voice-sdk` bundled with the app, instead of loading
      // it from sdk.twilio.com via a script tag.
      //
      // Why: Max's network repeatedly failed to fetch the script from
      // sdk.twilio.com. Common causes that we cannot fix at our end:
      //   • Corporate / hotel / cafe firewalls blocking *.twilio.com
      //   • Ad blockers categorizing twilio.com as a tracker
      //   • Browser privacy extensions blocking external scripts
      //   • Country-level filtering (some Mideast/EG ISPs)
      //
      // By bundling the SDK with our app, the SDK code is served from
      // OUR Vercel domain (the same origin that already loaded the
      // dashboard), so any network that can reach the dashboard can
      // also reach the SDK. Ad blockers and firewalls don't see
      // "sdk.twilio.com" anywhere — they just see the dashboard's
      // own JavaScript.
      //
      // We use a dynamic import() so the SDK only downloads when
      // someone actually opens the phone widget, not on every page
      // load. This keeps the initial dashboard bundle lean.
      var DeviceClass;
      try {
        var mod = await import('@twilio/voice-sdk');
        DeviceClass = mod.Device || (mod.default && mod.default.Device);
        if (!DeviceClass) {
          throw new Error('Voice SDK loaded but Device class not found in module exports.');
        }
      } catch (importErr) {
        throw new Error(
          'Could not load the phone software. ' +
          'This usually means the deploy is missing the @twilio/voice-sdk package. ' +
          'Original: ' + (importErr && importErr.message ? importErr.message : String(importErr))
        );
      }

      // 2. Get an access token from our backend.
      //    We pass the Supabase session token in the Authorization header
      //    so the backend can verify which user is requesting the token
      //    and reject anonymous or impersonation attempts.
      const sessionRes = await supabase.auth.getSession();
      const accessToken = sessionRes?.data?.session?.access_token || '';
      const res = await fetch('/api/phone/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': accessToken ? 'Bearer ' + accessToken : '',
        },
        body: JSON.stringify({ user_id: myId }),
      });
      // Read the response defensively. If the backend returned non-JSON
      // (e.g. a 500 HTML error page from Vercel), .json() throws and we
      // want a real error message instead of the cryptic [object Event].
      var data;
      try {
        data = await res.json();
      } catch (parseErr) {
        var bodyText = '';
        try { bodyText = (await res.clone().text()).slice(0, 200); } catch (_) {}
        throw new Error('Token endpoint returned non-JSON (HTTP ' + res.status + '): ' + (bodyText || 'no body'));
      }
      if (!res.ok) {
        // Backend returned an error JSON — surface its message
        throw new Error(data.error || ('Token endpoint returned HTTP ' + res.status));
      }
      if (data.error) {
        throw new Error(data.error);
      }
      if (!data.token) {
        throw new Error('Token endpoint returned no token.');
      }

      // 3. Create the Device with the imported class
      const device = new DeviceClass(data.token, {
        codecPreferences: ['opus', 'pcmu'],
        // Sound options
        sounds: {
          incoming: undefined, // use default ringtone
        },
        // Allow incoming when device registers
        allowIncomingWhileBusy: false,
        logLevel: 1, // 1 = errors only; bump higher for debugging
      });

      // 4. Wire up events. v2 uses 'registered' / 'unregistered' / 'tokenWillExpire'
      device.on('registered', () => {
        console.warn('📞 Twilio Device registered — ready to receive calls');
        setDeviceReady(true);
      });
      device.on('unregistered', () => {
        console.warn('📞 Twilio Device unregistered');
        setDeviceReady(false);
      });
      device.on('error', (err) => {
        // err in v2 is a TwilioError with .code and .message — but it's
        // sometimes a plain Error or DOM Event depending on what failed.
        // Format defensively so "[object Event]" can never appear again.
        var msg = formatErr(err);
        setError('Phone error: ' + msg);
        console.error('📞 Twilio Device error:', err);
      });

      // Token will expire in 5 min — refresh it. Critical for keeping the
      // device alive past the 1-hour token TTL.
      device.on('tokenWillExpire', async () => {
        try {
          const sessionRes2 = await supabase.auth.getSession();
          const accessToken2 = sessionRes2?.data?.session?.access_token || '';
          const r2 = await fetch('/api/phone/token', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': accessToken2 ? 'Bearer ' + accessToken2 : '',
            },
            body: JSON.stringify({ user_id: myId }),
          });
          const d2 = await r2.json();
          if (d2.token) {
            device.updateToken(d2.token);
            console.warn('📞 Token refreshed');
          }
        } catch (e) {
          console.error('📞 Token refresh failed:', e);
        }
      });

      // Incoming call — in v2 it's a Call object not a Connection
      device.on('incoming', (call) => {
        if (connectionRef.current || connectingRef.current) { call.ignore?.(); return; }
        clearTones();
        connectionRef.current = call;
        const from = (call.parameters && call.parameters.From) || 'Unknown';
        // Try to match caller to customer by last 10 digits
        const digitsOnly = String(from).replace(/\D/g, '').slice(-10);
        const customer = (customers || []).find(c => c.phone && String(c.phone).replace(/\D/g, '').includes(digitsOnly));
        setIncomingCaller({ number: from, name: customer?.customer || customer?.name || null });
        setCallState('incoming');
        setOpen(true);

        call.on('accept', () => activateCall(call));
        const finish = () => { if (connectionRef.current === call) endCallRef.current(false); };
        for (const event of ['disconnect', 'cancel', 'reject']) call.on(event, finish);
        call.on('error', err => {
          if (connectionRef.current !== call) return;
          setError(formatErr(err));
          endCallRef.current();
        });
      });

      // 5. Register so we can RECEIVE calls. (Without this, only outbound works.)
      await device.register();

      deviceRef.current = device;
    } catch (e) {
      // v55.24 — robust error formatter. Was: `e.message || String(e)`.
      // That returned "[object Event]" if `e` was a DOM Event (e.g. from
      // a script-tag onerror). Now we extract whatever's most useful.
      setError('Phone init failed: ' + formatErr(e));
      console.error('Phone init error:', e);
    }
  }, [myId, customers, activateCall, clearTones]);

  // Init when the user actually opens the widget. We deliberately do NOT
  // auto-init on page load anymore. Reasons:
  //
  //   1. device.register() can throw if microphone is blocked, Twilio env
  //      vars aren't configured, or the access token can't be obtained.
  //      An unhandled throw on every page load would take down the whole
  //      dashboard (logout button, sidebar, everything) for users who
  //      can't or don't want to use the phone system.
  //
  //   2. The microphone permission prompt is jarring as a side-effect of
  //      opening the dashboard. Users should only see it after they've
  //      explicitly chosen to use the phone (e.g. clicked the phone icon).
  //
  // Trade-off: incoming calls won't ring in the browser until the user
  // opens the widget at least once per session. For now that's acceptable —
  // cell forwarding still rings their phone. We can revisit once browser
  // dialing is fully validated.
  useEffect(() => {
    // Cleanup on unmount or user change. We don't init here.
    return () => {
      connectingRef.current = null;
      connectionRef.current = null;
      clearTones();
      clearInterval(timerRef.current);
      setCallState('idle');
      setIncomingCaller(null);
      setMuted(false);
      try {
        if (deviceRef.current) {
          deviceRef.current.destroy();
          deviceRef.current = null;
          setDeviceReady(false);
        }
      } catch (e) { /* ignore */ }
    };
  }, [myId, clearTones]);

  // Init lazily when the user opens the widget for the first time.
  // initDevice itself is idempotent (early-returns if deviceRef is set)
  // so calling it multiple times is safe.
  useEffect(() => {
    if (open && myId && !deviceRef.current) {
      initDevice();
    }
  }, [open, myId, initDevice]);

  // v55.40 — AUTO-REGISTER on app load when it's safe to do so.
  //
  // The original lazy-init policy (only register when the user opens the
  // phone widget) had an unintended consequence: nobody's browser was
  // ever registered, so EVERY inbound call went to voicemail. Customers
  // calling KTC would never reach a live person.
  //
  // The fix: try to auto-register, but ONLY when all of the following are
  // true. Skipping any of these makes the silent attempt impossible:
  //
  //   1. The browser supports the Permissions API for 'microphone'
  //      (Chromium, Firefox, modern Safari).
  //   2. Mic permission is already 'granted' (i.e. the user has used
  //      the phone widget or another mic feature like Nadia previously
  //      and said yes). If state is 'prompt', registering would force a
  //      jarring browser dialog the user didn't ask for. If 'denied',
  //      registering would just throw.
  //   3. The user's `phone_routing` is NOT 'cell' (browser disabled).
  //   4. The user is not in vacation mode.
  //
  // When all conditions hold, we silently call initDevice() in the
  // background. The Twilio Device's 'registered' event flips deviceReady
  // to true, which lights up the green dot on the floating phone button.
  // No prompts, no UI takeover. Inbound calls now find a live browser.
  //
  // If any condition isn't met, we fall back to the original lazy behavior:
  // user has to open the widget once per session to enable inbound.
  useEffect(() => {
    if (!myId) return;
    if (deviceRef.current) return;
    if (typeof window === 'undefined') return;

    var cancelled = false;

    var tryAutoRegister = async function () {
      try {
        // Step 1+2 — check Permissions API. If unavailable or not granted,
        // bail silently.
        if (!navigator.permissions || !navigator.permissions.query) return;
        var perm;
        try {
          perm = await navigator.permissions.query({ name: 'microphone' });
        } catch (_e) {
          return;
        }
        if (!perm || perm.state !== 'granted') return;

        if (cancelled) return;

        // Step 3+4 — check the user's routing prefs. If they explicitly
        // chose 'cell only' or are on vacation, skip auto-register
        // (registering would still work, but it'd be wasted setup).
        try {
          var routing = await supabase
            .from('users')
            .select('phone_routing, phone_vacation_mode')
            .eq('id', myId)
            .maybeSingle();
          if (routing && routing.data) {
            if (routing.data.phone_vacation_mode) return;
            if (routing.data.phone_routing === 'cell') return;
          }
        } catch (_e) {
          // Column may not exist yet (s31 not run) — fall through.
        }

        if (cancelled) return;
        if (deviceRef.current) return;

        console.warn('📞 [auto-register] mic pre-granted; registering for inbound calls');
        // initDevice has its own try/catch — failures here are silent
        // by design (we don't want a background attempt to spam errors
        // at the user). When they open the widget, any persistent issue
        // surfaces in the existing error UI.
        await initDevice();
      } catch (e) {
        console.warn('[auto-register] skipped:', e && e.message ? e.message : e);
      }
    };

    // Tiny delay so we don't race the auth handshake on initial app load.
    var t = setTimeout(tryAutoRegister, 1200);
    return function () { cancelled = true; clearTimeout(t); };
  }, [myId, initDevice]);

  // v55.29 — toE164(): auto-format whatever the user typed into a proper
  // E.164 number (the "+1..." format Twilio requires).
  //
  // The dial-pad UI strips the + when typing numerics, so users typing on
  // the keypad always end up with no plus sign. Twilio's outbound endpoint
  // strictly requires E.164 ("Destination must be in E.164 format starting
  // with plus sign") so without this normalization, every dialed call from
  // the on-screen keypad would be rejected.
  //
  // Rules:
  //   • If the input already starts with +, treat it as fully-qualified —
  //     just strip non-digits after the + and trust the caller knows what
  //     country code they want.
  //   • If it's 10 digits (NXXNXXXXXX), assume US/Canada and prepend +1.
  //   • If it's 11 digits and starts with 1, assume US/Canada with the
  //     country code already typed, just prepend +.
  //   • Anything else (7-9 digits, 12+ digits without +) is ambiguous —
  //     return null so we surface a clear error to the user instead of
  //     silently calling the wrong country.
  const toE164 = (raw) => {
    var s = String(raw || '').trim();
    if (!s) return null;
    // Already E.164
    if (s.startsWith('+')) {
      var afterPlus = s.slice(1).replace(/\D/g, '');
      if (afterPlus.length < 7 || afterPlus.length > 15) return null;
      return '+' + afterPlus;
    }
    // No plus — strip non-digits and decide
    var digits = s.replace(/\D/g, '');
    if (digits.length === 10) return '+1' + digits;          // US/Canada local
    if (digits.length === 11 && digits.charAt(0) === '1') return '+' + digits; // US/Canada with country code
    return null; // ambiguous — let the caller show an error
  };

  // Make outbound call. SDK v2 differences from v1:
  //   • device.connect() returns a Promise<Call>, not a Connection directly
  //   • params go in { params: { To, From } } not directly
  //   • Call uses 'accept' not 'accept' (same name actually) but the
  //     event firing pattern is slightly different
  const makeCall = async (phoneNum) => {
    if (callState !== 'idle' || connectingRef.current || connectionRef.current) return;
    if (!deviceRef.current) {
      setError('Phone not connected. Wait for "registered" or check microphone permissions.');
      return;
    }
    var raw = phoneNum || number;
    var num = toE164(raw);
    if (!num) {
      setError(
        'Could not understand "' + raw + '" as a phone number. ' +
        'Either type a 10-digit US/Canada number (the system will add +1) ' +
        'or include the full international format starting with + and country code.'
      );
      return;
    }

    const attempt = {};
    connectingRef.current = attempt;
    setCallState('connecting');
    try {
      // v2 connect() takes an options object and returns a Promise
      const call = await deviceRef.current.connect({
        params: {
          To: num,
          // CallerId comes from outbound TwiML lookup, no need to pass here
        },
      });
      // Cancel may have been pressed before the SDK returned the call.
      if (connectingRef.current !== attempt) { call.disconnect(); return; }
      connectionRef.current = call;
      call.on('ringing', () => { if (connectionRef.current === call) setCallState('ringing'); });
      call.on('accept', () => activateCall(call));
      call.on('disconnect', () => { if (connectionRef.current === call) endCallRef.current(false); });
      call.on('error', (err) => {
        if (connectionRef.current !== call) return;
        // v55.24 — same robust formatter so call errors never show
        // "[object Event]" either.
        setError(formatErr(err));
        endCallRef.current();
      });
    } catch (e) {
      if (connectingRef.current !== attempt) return;
      setError('Call failed: ' + formatErr(e));
      endCallRef.current();
    } finally {
      if (connectingRef.current === attempt) connectingRef.current = null;
    }
  };

  // Answer incoming call (v2 — same `accept()` method)
  const answerCall = () => {
    if (connectionRef.current) {
      connectionRef.current.accept();
    }
  };

  // Reject incoming
  const rejectCall = () => {
    clearTones();
    if (connectionRef.current) {
      try { connectionRef.current.reject(); } catch (e) { /* might already be rejected */ }
    }
    setCallState('idle');
    setIncomingCaller(null);
    connectionRef.current = null;
  };

  // End call (works for both incoming and outgoing in v2).
  // We also write this to endCallRef so async Twilio callbacks set up
  // earlier (e.g. inside initDevice) can reach the latest version
  // without depending on JavaScript declaration order.
  const endCall = (disconnect = true) => {
    connectingRef.current = null;
    const call = connectionRef.current;
    connectionRef.current = null;
    clearTones();
    if (call && disconnect) {
      try { call.disconnect(); } catch (e) { console.warn('disconnect error:', e); }
    }
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }

    setCallState('idle');
    setCallDuration(0);
    setIncomingCaller(null);
    setMuted(false);
    loadData();
  };
  // Keep the ref pointing at the freshest endCall every render so the
  // callbacks set up inside Twilio Device events always see the latest
  // state (e.g. so loadData closes over the current myId).
  endCallRef.current = endCall;

  // Toggle mute (v2 — same `mute()` method)
  const toggleMute = () => {
    if (connectionRef.current) {
      try {
        connectionRef.current.mute(!muted);
        setMuted(!muted);
      } catch (e) { /* call may have ended */ }
    }
  };

  const fmtDuration = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const fmtPhone = (n) => n || '';
  const getContactName = (phone) => {
    const c = (customers || []).find(c => c.phone && phone && phone.includes(c.phone.replace(/\D/g, '').slice(-10)));
    return c?.customer || c?.name || null;
  };
  const getUserName = (id) => (users || []).find(u => u.id === id)?.name || '';

  // Incoming call overlay
  if (callState === 'incoming' && incomingCaller) {
    return (
      <div className="fixed inset-0 bg-black/70 z-[100] flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl p-8 w-full max-w-sm text-center shadow-2xl">
          <div className="text-5xl mb-4 animate-pulse">📞</div>
          <div className="text-lg font-black">Incoming Call</div>
          {incomingCaller.name && <div className="text-xl font-bold text-blue-600 mt-1">{incomingCaller.name}</div>}
          <div className="text-sm text-slate-500 mt-1">{incomingCaller.number}</div>
          <div className="flex gap-4 justify-center mt-6">
            <button onClick={rejectCall} className="w-16 h-16 rounded-full bg-red-500 text-white text-2xl flex items-center justify-center shadow-lg">✕</button>
            <button onClick={answerCall} className="w-16 h-16 rounded-full bg-green-500 text-white text-2xl flex items-center justify-center shadow-lg animate-bounce">📞</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* v55.58 — Floating phone button moved to bottom-left corner.
          Previously at left-20 (80px in) which put it weirdly between
          the voice pill (at left-4) and the rest of the screen. Now
          at left-4 like every other corner anchor. The voice pill
          gets pushed UP (bottom-24 on mobile) to make room — see
          VoiceController.jsx. */}
      <button onClick={() => setOpen(!open)}
        className="fixed bottom-4 left-4 w-12 h-12 rounded-full bg-green-500 text-white text-xl shadow-xl z-50 flex items-center justify-center hover:bg-green-600 transition"
        style={{ boxShadow: '0 4px 20px rgba(34,197,94,0.4)' }}
        title={deviceReady
          ? 'Phone (ready to receive calls)'
          : 'Phone (open to enable inbound calls)'}>
        📞
        {/* v55.40 — Active call indicator (red, pulsing). Highest priority. */}
        {callState === 'active' && <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 rounded-full animate-pulse" />}
        {/* v55.40 — Ready-for-inbound indicator (green dot). Only shown when
            no active call is in progress and the Twilio Device is registered.
            Tells team members at a glance that customers calling them right
            now WILL ring this browser. */}
        {callState !== 'active' && deviceReady && (
          <span
            className="absolute -top-1 -right-1 w-3 h-3 bg-emerald-400 rounded-full border-2 border-white"
            style={{ boxShadow: '0 0 6px rgba(52,211,153,0.7)' }}
            title="Ready to receive calls"
          />
        )}
      </button>

      {/* Phone panel — anchored to the left now, matching the button */}
      {open && (
        // v55.83-ZJ (Max 25 Nov, photo of Aman's screen) — was overflow-hidden:
        // on a short screen the keypad filled the 70vh panel and the Call button
        // was clipped with no way to scroll. Now the panel scrolls, and the
        // Delete / Call row sits ABOVE the keypad so it is always visible.
        <div className="fixed bottom-20 left-4 w-80 bg-white rounded-2xl shadow-2xl z-50 overflow-y-auto border" style={{ maxHeight: 'calc(100vh - 6rem)' }}>
          {/* Header */}
          <div className="bg-slate-900 text-white p-4">
            <div className="flex justify-between items-center">
              <div>
                <div className="font-bold text-sm">📞 KTC Phone</div>
                <div className="text-[10px] text-slate-500">{myNumber || 'No number assigned'}</div>
              </div>
              <button onClick={() => setOpen(false)} className="text-slate-400 text-lg">✕</button>
            </div>
            {/* Active call bar */}
            {callState === 'active' && (
              <div className="mt-2 bg-green-600 rounded-lg p-2 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold">On Call</div>
                  <div className="text-lg font-black">{fmtDuration(callDuration)}</div>
                </div>
                <div className="flex gap-2">
                  <button onClick={toggleMute} className={'w-8 h-8 rounded-full text-sm flex items-center justify-center ' + (muted ? 'bg-red-500' : 'bg-white/20')}>{muted ? '🔇' : '🎤'}</button>
                  <button onClick={endCall} title="Hang up" className="w-8 h-8 rounded-full bg-red-500 text-sm flex items-center justify-center">📵</button>
                </div>
              </div>
            )}
            {/* v55.83-A.6.27.12 (Max May 15 2026) — hang-up button for
                connecting/ringing states. Was missing entirely, so on a
                stuck connection (AccessTokenInvalid, slow Twilio, network
                glitch) user had no way to cancel. */}
            {(callState === 'connecting' || callState === 'ringing') && (
              <div className="mt-2 bg-slate-800 rounded-lg p-2 flex items-center justify-between">
                <div className="text-xs">
                  {callState === 'connecting' ? (
                    <span className="text-amber-400 animate-pulse font-bold">📞 Connecting…</span>
                  ) : (
                    <span className="text-blue-400 animate-pulse font-bold">📞 Ringing…</span>
                  )}
                </div>
                <button onClick={endCall} title="Cancel call"
                  className="px-3 py-1 rounded-lg bg-red-500 hover:bg-red-600 text-white text-xs font-bold">
                  📵 Cancel
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="bg-red-50 text-red-900 text-[11px] p-2 border border-red-200 font-semibold" style={{ whiteSpace: 'pre-line' }}>{error} <button onClick={() => setError('')} className="underline ml-1">dismiss</button></div>
          )}

          {/* Tabs */}
          <div className="flex border-b">
            {[['dial', '⌨️ Dial'], ['log', '📋 Log']].map(([v, l]) => (
              <button key={v} onClick={() => setTab(v)} className={'flex-1 py-2 text-xs font-semibold ' + (tab === v ? 'border-b-2 border-blue-500 text-blue-600' : 'text-slate-400')}>{l}</button>
            ))}
          </div>

          {/* Dial pad */}
          {tab === 'dial' && (
            <div className="p-4" ref={padRef}>
              {callState === 'active' ? (
                <div className="mb-3 text-center">
                  <input autoFocus type="tel" inputMode="tel" autoComplete="off"
                    aria-label="Extension or keypad digits" placeholder="Enter extension or menu digits"
                    value="" onChange={e => sendTones(e.target.value)}
                    className="w-full text-center border-b-2 border-slate-200 pb-2 mb-1 outline-none" />
                  <div role="status" className="text-xs text-emerald-700">
                    {tonesSent ? 'Keypad tones sent: ' + tonesSent : 'Tap or type 0–9, * or #'}
                  </div>
                </div>
              ) : (<>
              <input value={number} onChange={e => setNumber(e.target.value)} placeholder="+1 (555) 123-4567"
                onKeyDown={e => { if (e.key === 'Enter' && number && toE164(number) && callState === 'idle') { e.preventDefault(); makeCall(); } }}
                className="w-full text-center text-xl font-bold border-b-2 border-slate-200 pb-2 mb-1 outline-none" />
              {/* v55.29 — live E.164 preview. Shows the user exactly what number
                  will be dialed. If they type just 10 digits, this confirms
                  +1 will be added. If their input is ambiguous, it warns them. */}
              <div className="text-[10px] text-center mb-3 min-h-[14px]">
                {number ? (
                  toE164(number) ? (
                    <span className="text-emerald-600">Will dial: {toE164(number)}</span>
                  ) : (
                    <span className="text-amber-600">Add country code (e.g. +1 for US, +20 for Egypt)</span>
                  )
                ) : null}
              </div>
              {/* v55.83-ZJ — Delete / Call row moved ABOVE the keypad so it can never be pushed off a short screen. */}
              <div className="flex gap-2 mb-3">
                <button onClick={() => setNumber(n => n.slice(0, -1))} className="flex-1 py-3 rounded-lg bg-slate-100 text-sm font-semibold">⌫ Delete</button>
                {/* v55.29 — disable Call if the typed number can't be normalized.
                    Better to grey out the button than send to /outbound and get
                    the "must be in E.164" rejection. */}
                <button onClick={() => makeCall()} disabled={!number || !toE164(number) || callState !== 'idle'}
                  className="flex-1 py-3 rounded-lg bg-green-500 text-white font-bold text-sm disabled:opacity-50">📞 Call</button>
              </div>
              </>)}
              <div className="grid grid-cols-3 gap-2">
                {DIAL_KEYS.flat().map(k => (
                  <button key={k} disabled={callState !== 'idle' && callState !== 'active'}
                    onClick={() => callState === 'active' ? sendTones(k) : setNumber(n => n + k)}
                    className="py-3 rounded-lg bg-slate-50 text-lg font-bold hover:bg-slate-100 transition">{k}</button>
                ))}
              </div>
            </div>
          )}

          {/* Call log */}
          {tab === 'log' && (
            <div className="max-h-[400px] overflow-auto">
              {logs.length === 0 ? (
                <div className="text-center py-8 text-slate-400 text-xs">No calls yet</div>
              ) : logs.map(l => {
                const contactName = getContactName(l.customer_number);
                return (
                  <div key={l.id} className="flex items-center justify-between p-3 border-b hover:bg-slate-50 cursor-pointer" onClick={() => { setNumber(l.customer_number); setTab('dial'); }}>
                    <div className="flex items-center gap-2">
                      <span className={l.direction === 'inbound' ? 'text-blue-500' : 'text-green-500'}>{l.direction === 'inbound' ? '📥' : '📤'}</span>
                      <div>
                        <div className="text-xs font-semibold">{contactName || fmtPhone(l.customer_number)}</div>
                        {contactName && <div className="text-[10px] text-slate-500">{fmtPhone(l.customer_number)}</div>}
                        <div className="text-[10px] text-slate-500">{fmtET(l.started_at, 'datetime')}{l.duration_seconds ? ` • ${fmtDuration(l.duration_seconds)}` : ''}</div>
                      </div>
                    </div>
                    <button disabled={callState !== 'idle'} onClick={(e) => { e.stopPropagation(); setNumber(l.customer_number); makeCall(l.customer_number); }}
                      className="text-green-500 text-sm">📞</button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}
