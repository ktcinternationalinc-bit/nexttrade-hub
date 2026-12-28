'use client';
import { useState, useMemo, useEffect, useContext } from 'react';
import { filterActiveUsers } from '../lib/active-users';
import { supabase, dbInsert, logActivity } from '../lib/supabase';
import { addDays, addMonthsClamp } from '../lib/recurrence';
import { changeCalendar, savedWords, readHours } from '../lib/calendar-change'; // v55.83-ALQ: every change goes through one door on the server
import { NOTE_OUT, canBeOn, isHiddenDay, isCalledOff, isPostponed, isOn, mayChange, peopleOf } from '../lib/calendar-rules';
import CalendarEdit from './CalendarEdit';
// v55.83-ALT — the new screen (Max 28 Dec 2026, calendar step 2): week, day, month and list, an entry from one line, who is free, search
import CalendarNew from './CalendarNew';
import { WhoIsFree, HoursBox } from './CalendarPeople';
import { WeekView, DayStrip, DayView, MonthView, ListView, SearchBox, Legend, byDay, weekTitle, monthTitle, monthAr, longDay } from './CalendarViews';
import { Card, EventLine, HeadBtn, SMALL } from './CalendarBits';
import { MIN, busyList, clashMap, dayHere, firstFree, fromWords, bothOffices, searchEvents, timeWords } from '../lib/calendar-time';
import { C, SANS, Btn, MiniBtn, Block, TONE } from './chat-look';
import { ToastContext } from '../lib/toast-context';
import { fmtET, todayET } from '../lib/et-time';
import { bothTimes, dayWords, whenWords, clocksToSay, hereClock, onClock } from '../lib/meeting-clock'; // v55.83-ALK: every time on both clocks
import { ClockAsk } from './MeetingClock';
import { EventFrom } from './ChatEvent'; // the message an entry was made of (Max 27 Dec 2026)
import { hubFetch } from '../lib/hub-fetch'; // v55.83-ZM

export default function CalendarTab({ customers, user, userProfile, users, tickets, onOpenTicket, onReload, onRefresh: onRefreshProp, openEvent, onEventOpened, openAt, onAtOpened, onMessage }) {
  // v55.25 — Two long-standing bugs that made cancel/delete look broken:
  //
  //   (1) `toast` was referenced throughout this file but never declared
  //       or destructured. Every `if (toast) toast.error(...)` silently
  //       no-op'd, leaving the user with NO feedback when permission
  //       denied them or when an action succeeded. We now consume
  //       ToastContext properly so toasts actually fire.
  //
  //   (2) page.jsx passed `onReload`, but this file's code called
  //       `onRefresh`. Result: the cancel/delete DB write succeeded,
  //       but the calendar grid never re-fetched, so the cancelled
  //       event still appeared "live" on screen — looking exactly like
  //       "nothing happened." We accept either prop name and unify them.
  const toast = useContext(ToastContext);
  const onRefresh = onRefreshProp || onReload;
  const [events, setEvents] = useState([]);
  const [loaded, setLoaded] = useState(false);
  // the clock of the computer or phone somebody looks on: every entry stands on the day it falls on there, with the other clock beside it
  const zone = useMemo(() => hereClock(), []);
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
  const [view, setView] = useState(() => { // week | day | month | list. A phone opens on the day, a computer on what was chosen last
    if (typeof window !== 'undefined' && window.innerWidth < 768) return 'day';
    try { const v = window.localStorage.getItem('hub-calendar-view'); return ['week', 'day', 'month', 'list'].indexOf(v) !== -1 ? v : 'week'; } catch (e) { return 'week'; }
  });
  const [selDate, setSelDate] = useState(() => onClock(Date.now(), hereClock()).date);
  const [many, setMany] = useState(30); // how many days the list shows
  const [search, setSearch] = useState(null); // null = closed
  const [adding, setAdding] = useState(null); // the box of a new entry: what stands in it already
  const [asking, setAsking] = useState(null); // who is free: { people, date }
  const [hoursOpen, setHoursOpen] = useState(false);
  const [hours, setHours] = useState({ ready: false, read: false, hours: [], off: [], free: [] }); // ready = sql/calendar-screen.sql was run; until then nothing of it is shown
  const [now, setNow] = useState(() => Date.now());
  const [calView, setCalView] = useState('my');
  // v55.36 — Pick a specific team member to view their calendar.
  // null = current user (default for everyone). For super admin only,
  // the dropdown lets them pick any other team member to see THEIR
  // personal calendar and create events directly on it.
  const [calViewUser, setCalViewUser] = useState(null);
  const [notesEvent, setNotesEvent] = useState(null);
  const [meetingNotes, setMeetingNotes] = useState(''); // draft for new note being typed
  // Multi-note thread state. An array of note rows from meeting_notes table,
  // sorted oldest-first so the conversation reads top-to-bottom.
  const [notesThread, setNotesThread] = useState([]);
  const [notesThreadLoading, setNotesThreadLoading] = useState(false);
  const [notesPosting, setNotesPosting] = useState(false);
  const [checkins, setCheckins] = useState({});
  const [meetingMinutes,setMeetingMinutes]=useState('60');
  const [meetingEnds,setMeetingEnds]=useState({});
  const meetingEnd=meetingEnds[notesEvent?.id];
  useEffect(()=>{
    if(!meetingEnd) return;
    const id=notesEvent.id;
    const timer=setTimeout(()=>setMeetingEnds(prev=>prev[id]===meetingEnd ? {...prev,[id]:null} : prev),
      Math.max(0,Date.parse(meetingEnd)-Date.now()));
    return ()=>clearTimeout(timer);
  },[meetingEnd,notesEvent?.id]);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const [newNoteKind, setNewNoteKind] = useState('note'); // 'note' | 'action_item' | 'decision'
  // the entry whose box is open (CalendarEdit.jsx), and where in it: '' or 'postpone'
  const [editEvent, setEditEvent] = useState(null);
  const [editStart, setEditStart] = useState('');
  const [editTake, setEditTake] = useState(null); // a free time that was pressed for it
  const myId = userProfile?.id;
  // v55.52 — Active users only, for assignee dropdowns / picker buttons.
  // `users` (full list) remains for name lookups so historical event
  // assignees still resolve to their name even if deactivated.
  const activeUsers = filterActiveUsers(users).filter(canBeOn); // v55.62 — handles active=NULL; v55.83-ALQ: the outside accountant has no calendar
  // v54.6 — `lang` was referenced throughout this file (28+ times) but
  // never declared. ANY click that triggered a path using `lang === 'ar'`
  // crashed with "ReferenceError: lang is not defined". Reading it from
  // userProfile.preferred_language with safe fallback to English.
  const lang = (userProfile && userProfile.preferred_language === 'ar') ? 'ar' : 'en';

  const loadEvents = async () => {
    // v55.83-ALK — read a thousand at a time: the database gives at most a thousand lines in one answer, so with 1,115 entries the calendar
    // stopped at the beginning of April 2027
    let all = []; let bad = false;
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await supabase.from('calendar_events').select('*').order('event_date').order('id').range(from, from + 999);
      if (error || !data) { bad = true; break; }
      all = all.concat(data);
      if (data.length < 1000) break;
    }
    setEvents(was => (bad && was.length ? was : all)); // could not be read to the end: what is on the screen stays
    setLoaded(true);
  };

  // Load once on mount. Previously called inline `if (!loaded) loadEvents()` in the
  // render body — that fires on EVERY render until the async resolves and updates
  // `loaded`, producing a burst of redundant network calls. useEffect fires once.
  useEffect(() => { loadEvents(); }, []);
  const loadHours = () => readHours().then(h => { if (h) setHours({ ...h, read: true }); else setHours(was => ({ ...was, read: true })); });
  useEffect(() => { loadHours(); }, []);
  // "in 25 minutes" goes on by itself; what others changed is read again every five minutes while somebody looks
  useEffect(() => {
    const a = setInterval(() => setNow(Date.now()), 30000);
    const b = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) { loadEvents(); loadHours(); } }, 300000);
    const size = () => setNarrow(window.innerWidth < 768);
    window.addEventListener('resize', size);
    return () => { clearInterval(a); clearInterval(b); window.removeEventListener('resize', size); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (narrow && view === 'week') setView('day'); }, [narrow]); // eslint-disable-line react-hooks/exhaustive-deps

  // Client-side fallback for the reminder dispatcher. If Vercel cron tier throttles
  // to daily-only, the dispatcher still fires whenever ANY team member opens the
  // Calendar. Fire-and-forget. Runs at most once per mount.
  useEffect(() => {
    try {
      hubFetch('/api/reminders/dispatch', { method: 'GET' }).catch(() => {});
    } catch (e) { /* swallow — cosmetic */ }
  }, []);

  const todayStr = todayET(); // the check-in and the rules of the server go by the day in New York
  const today = onClock(now, zone).date; // the day of the person who looks

  // ============================================================
  // Ticket due-dates as calendar entries
  // ============================================================
  // Every ticket with a due_date AND non-terminal status gets rendered as
  // a pseudo-event on the calendar. We DON'T write these to calendar_events
  // — they stay synthesized at render time, so when someone edits the
  // ticket's due date, the calendar updates instantly without a sync job.
  //
  // The pseudo-event carries `_ticket: true` and the original ticket so the
  // UI can:
  //   1. style it differently (dashed border, priority color)
  //   2. disable event-only affordances (check-in, postpone, edit)
  //   3. make the card click jump to the ticket
  const ticketEvents = useMemo(() => {
    if (!Array.isArray(tickets)) return [];
    var priColor = { high: '#ef4444', medium: '#f59e0b', low: '#10b981' };
    return tickets
      .filter(function(t) {
        if (!t.due_date) return false;
        // Unassigned tickets don't render on calendars — avoids orphan chips
        // on team view. They still show in TicketsTab where they can be
        // assigned.
        if (!t.assigned_to) return false;
        // Skip done/closed tickets — due date is no longer actionable
        var terminal = ['Closed', 'Resolved', 'Fixed'];
        return terminal.indexOf(t.status) === -1;
      })
      .map(function(t) {
        return {
          // Render-compatible shape so existing event views don't branch
          id: 'tkt-' + t.id,
          _ticket: true,
          _ticket_id: t.id,
          title: (t.ticket_number ? '[' + t.ticket_number + '] ' : '') + (t.title || 'Ticket'),
          event_date: t.due_date,
          event_time: null,
          event_type: 'task',
          _ticket_priority: t.priority || 'medium',
          _ticket_color: priColor[t.priority] || priColor.medium,
          assigned_to: t.assigned_to || null,
          created_by: t.created_by || null,
          completed: false,
          notes_count: 0,
          // For sorting stability
          _sort_key: 'zzz' + t.id, // sort ticket pseudo-events AFTER real events on same day
        };
      });
  }, [tickets]);

  // Merge ticket pseudo-events into the main events stream. Kept as a
  // separate useMemo so downstream filters (visibleEvents) see a single
  // unified array.
  var allEvents = useMemo(function() {
    return (events || []).filter(function (e) { return !isHiddenDay(e); }).concat(ticketEvents); // v55.83-ALQ: a repeating entry that was called off is crossed out once, not on every day
  }, [events, ticketEvents]);

  // Filter events based on calView.
  // Real events: "my" = assigned OR created by me OR I'm an attendee
  //              MINUS events I've declined.
  // Ticket pseudo-events: "my" = assigned to me ONLY. A ticket creator who
  // handed the work off shouldn't see their own past tickets cluttering
  // their personal calendar — the assignee owns the due-date.
  //
  // v55.31 — additional cleanup:
  //   • Don't show events I've declined on my "My" view (used to clutter
  //     the calendar even after Decline)
  //   • Cancelled events stay in BOTH views (so people can see what was
  //     called off and reach the audit trail), but the render paths below
  //     give them strikethrough styling so they're visually distinct
  const visibleEvents = useMemo(() => {
    // v55.36 — When super admin picks a specific team member from the
    // calendar dropdown, filter events to that person's personal calendar
    // (events they're assigned, attending, or created). Falls back to the
    // current user when no one is picked.
    const focusUserId = calViewUser || myId;
    if (calView === 'my') {
      return allEvents.filter(function(e) {
        if (e._ticket) return e.assigned_to === focusUserId;
        // v54.1 — include multi-attendee meetings where the user is in
        // the attendees list. An event with attendees=[uid1, uid2, uid3]
        // shows on ALL three people's "My calendar" views.
        var inAttendees = Array.isArray(e.attendees) && e.attendees.indexOf(focusUserId) !== -1;
        var matches = e.assigned_to === focusUserId || e.created_by === focusUserId || inAttendees;
        if (!matches) return false;
        // v55.31 — hide events I declined. They can still be reviewed via
        // the "Team" calendar view if needed, but they don't pollute my
        // day-to-day calendar.
        // v55.36 — only hide declined events when viewing one's OWN calendar.
        // If super admin is looking at someone else's calendar, show their
        // declined events too (factual record of what they declined).
        if (focusUserId === myId) {
          var iDeclined = Array.isArray(e.declined_by) && e.declined_by.indexOf(myId) !== -1;
          if (iDeclined) return false;
        }
        return true;
      });
    }
    return allEvents; // team view shows all
  }, [allEvents, calView, user, myId, calViewUser]);

  // ---- v55.83-ALT: what the views need ----
  const days = useMemo(() => byDay(visibleEvents, zone), [visibleEvents, zone]);
  const busy = useMemo(() => busyList(events), [events]);
  const around = useMemo(() => ({ list: busy, hours: hours.hours, off: hours.off, free: hours.free, zone }), [busy, hours, zone]);
  // two entries of one person at the same time, among what is on the screen
  const clash = useMemo(() => { const on = {}; visibleEvents.forEach(e => { on[e.id] = true; }); return clashMap(busy.filter(x => on[x.ev.id])); }, [busy, visibleEvents]);
  const customerOf = (id) => (customers || []).find(c => c.id === id)?.name || '';
  const found = useMemo(() => (search && search.trim().length > 1 ? searchEvents(visibleEvents, search, id => (users || []).find(u => u.id === id)?.name || '', customerOf, today) : null), [search, visibleEvents, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (n) => setSelDate(d => (view === 'month' ? addMonthsClamp(d.slice(0, 7) + '-01', n) : addDays(d, view === 'week' ? 7 * n : n)));
  const chooseView = (v) => { setView(v); setSearch(null); if (!narrow) { try { window.localStorage.setItem('hub-calendar-view', v); } catch (e) { /* it opens on the week next time */ } } };
  const goDay = (d) => { setSelDate(d); setView('day'); setSearch(null); };
  // v55.36 — when looking at a teammate's calendar, that person stands on the new entry; otherwise I am on it myself (v55.83-ALQ)
  const presetUsers = calViewUser && calViewUser !== myId ? [calViewUser] : null;
  const openNew = (o) => setAdding(Object.assign(presetUsers ? { people: presetUsers } : {}, o || {}));
  const savedNew = (words, r) => {
    setAdding(null); if (toast) toast.success(words);
    if (r && r.event) setSelDate(dayHere(r.event, zone));
    loadEvents();
  };

  // v55.83-ALQ — it is done (a call, a visit, a task; a meeting has its check-in): on the server, together with the follow-up of the customer
  const doneEvent = async (id) => { const r = await changeCalendar({ id, action: 'done' }); if (!r.ok && !r.same) throw new Error(r.error); };

  // ============================================================
  // Meeting notes thread
  // ============================================================
  // Load all notes for an event, oldest first. Called when the modal opens.
  // We also re-fetch after each post/edit/delete to keep the thread honest
  // rather than relying on optimistic updates that could drift from DB.
  const loadNotesThread = async (eventId) => {
    if (!eventId) return;
    setNotesThreadLoading(true);
    try {
      const { data, error } = await supabase
        .from('meeting_notes')
        .select('id, event_id, author_id, note_text, note_kind, is_completed, completed_at, completed_by, created_at, updated_at')
        .eq('event_id', eventId)
        .order('created_at', { ascending: true });
      if (error) throw error;
      setNotesThread(data || []);
    } catch (err) {
      // Likely means the migration hasn't been run yet — fall back gracefully
      // to showing the legacy single note as a read-only pseudo-row.
      console.warn('meeting_notes table not reachable:', err.message);
      if (notesEvent && notesEvent.meeting_notes) {
        setNotesThread([{
          id: 'legacy', event_id: eventId, author_id: notesEvent.checked_in_by,
          note_text: notesEvent.meeting_notes, note_kind: 'note',
          is_completed: false, created_at: notesEvent.checked_in_at || notesEvent.updated_at || notesEvent.created_at,
          updated_at: notesEvent.updated_at, _legacy: true,
        }]);
      } else {
        setNotesThread([]);
      }
    }
    setNotesThreadLoading(false);
  };

  // When the modal opens on a new event, kick off the load.
  useEffect(() => {
    if (notesEvent && notesEvent.id) loadNotesThread(notesEvent.id);
    else setNotesThread([]);
  }, [notesEvent && notesEvent.id]);

  // Attendance is per participant. A completed calendar entry can still have
  // invitees who haven't checked in. The server rechecks eligibility on save.
  const eligibleMeeting = ev => ev?.event_type === 'meeting' && myId && ev.event_date <= todayStr &&
    !ev.cancelled_at && ![ev.status,ev.event_status].some(s=>['cancelled','canceled','postponed'].includes(s)) &&
    !ev.declined_by?.includes(myId) && (ev.assigned_to===myId || ev.created_by===myId || ev.attendees?.includes(myId));
  const needsCheckIn = ev => eligibleMeeting(ev) && !checkins[ev.id]?.includes(myId) &&
    !(ev.checked_in_by===myId && ev.checked_in_at);
  const meetingRequest = async (eventId,action) => {
    const minutes=action==='checkin' && notesEvent?.event_date===todayStr ? Number(meetingMinutes) : 60;
    if(!Number.isInteger(minutes)||minutes<1||minutes>480) throw Error('Choose 1 to 480 minutes.');
    const res=await hubFetch('/api/meeting-checkin',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({eventId,action,minutes})});
    const result=await res.json();
    if(!res.ok || !Array.isArray(result.participants)) throw Error(result.error || 'Unable to confirm attendance.');
    setMeetingEnds(prev=>({...prev,[eventId]:result.meetingUntil||null}));
    setCheckins(prev=>({...prev,[eventId]:[...new Set([...(prev[eventId]||[]),...result.participants])]}));
    if(action==='checkin') {
      setNotesEvent(prev=>prev?.id===eventId ? {...prev,completed:result.completed} : prev);
      loadEvents();
    }
  };
  useEffect(()=>{
    setMeetingMinutes('60');
    if(eligibleMeeting(notesEvent)) meetingRequest(notesEvent.id,'status').catch(()=>{});
  },[notesEvent?.id,myId]);

  // Only an explicit check-in (with or without a note) records attendance.
  const postNewNote = async () => {
    if (!notesEvent) return;
    const text = meetingNotes.trim();
    if (!text) return;
    if (notesPosting) return;
    setNotesPosting(true);
    try {
      const wasCompleted = !!notesEvent.completed;
      const meeting = notesEvent.event_type==='meeting';
      const checkingIn = meeting ? needsCheckIn(notesEvent) : !wasCompleted;
      if(meeting && checkingIn) await meetingRequest(notesEvent.id,'checkin');
      // Insert the new note row
      // v55.83-ALQ — on the server: the people on it are told that there is a new note
      const posted=await changeCalendar({ id: notesEvent.id, action: 'note', op: 'add', text: text, kind: newNoteKind || 'note' });
      if(!posted.ok) throw Error((meeting && checkingIn ? 'Checked in. Note was not saved. ' : '')+posted.error);
      if(posted.told && toast) toast.success(savedWords('The note is saved', posted));
      // First-time post also stamps attendance on the parent event —
      // BUT ONLY when the poster is the owner or creator. Side-attendees
      // posting their own notes shouldn't decide attendance for everyone.
      const isOwnerOrCreator = (notesEvent.assigned_to === myId) || (notesEvent.created_by === myId);
      if (!meeting && !wasCompleted && isOwnerOrCreator) {
        await doneEvent(notesEvent.id);
      }
      // Archive this specific note to the daily log (so Daily Log stays a full timeline)
      await dbInsert('daily_log', {
        user_id: myId,
        log_date: notesEvent.event_date || todayET(),
        entry_text: (wasCompleted ? '📋 Added to meeting notes — ' : '📋 Meeting notes — ') + notesEvent.title + ': ' + text,
        log_category: 'meeting',
        auto_generated: false,
      }, myId);
      await logActivity(myId, (checkingIn ? 'Checked in with note: ' : 'Added note: ') + notesEvent.title + ' — ' + text.substring(0, 100), 'calendar');
      // Reset local draft, refresh thread + list
      setMeetingNotes('');
      setNewNoteKind('note');
      await loadNotesThread(notesEvent.id);
      // Update the parent event object so its notes_count reflects immediately
      setNotesEvent(prev => prev?.id === notesEvent.id ? { ...prev, completed: meeting ? prev.completed : true, notes_count: (prev.notes_count || 0) + 1 } : prev);
      loadEvents();
    } catch (err) {
      alert('Error posting note: ' + (err.message || err));
    }
    setNotesPosting(false);
  };

  // v55.31 — only the author or an admin can edit/delete a note.
  //
  // Background: this used to be a wide-open path. Any logged-in user
  // could edit or delete anyone else's meeting note by simply having
  // the row in their thread view. With many people on a meeting that's
  // not a defensible default. Now: the note's author_id must match the
  // current user, OR the current user must be an admin/super_admin.
  const isAdmin = !!(userProfile && (userProfile.role === 'admin' || userProfile.role === 'super_admin'));
  const canModifyNote = (n) => {
    if (!n) return false;
    if (n._legacy) return isAdmin; // legacy single-column notes have no real author
    return n.author_id === myId || isAdmin;
  };

  // Edit your own note (or any, if admin). Does NOT create a new row.
  const saveEditedNote = async () => {
    if (!editingNoteId) return;
    const text = (editingNoteDraft || '').trim();
    if (!text) return;
    // Find the note in the thread to verify ownership before sending the update.
    var note = (notesThread || []).find(function (n) { return n.id === editingNoteId; });
    if (!canModifyNote(note)) {
      if (toast) toast.error(lang === 'ar' ? 'لا يمكنك تعديل ملاحظة شخص آخر' : "You can only edit your own notes");
      return;
    }
    try {
      const r = await changeCalendar({ id: notesEvent.id, action: 'note', op: 'edit', note: editingNoteId, text: text }); if (!r.ok) throw Error(r.error);
      setEditingNoteId(null); setEditingNoteDraft('');
      await loadNotesThread(notesEvent.id);
    } catch (err) { alert('Error: ' + err.message); }
  };

  const deleteNote = async (noteId) => {
    var note = (notesThread || []).find(function (n) { return n.id === noteId; });
    if (!canModifyNote(note)) {
      if (toast) toast.error(lang === 'ar' ? 'لا يمكنك حذف ملاحظة شخص آخر' : "You can only delete your own notes");
      return;
    }
    if (!confirm('Take this note out? The others will see that a note was taken out. / تشيل الملاحظة دي؟')) return;
    try {
      const r = await changeCalendar({ id: notesEvent.id, action: 'note', op: 'out', note: noteId }); if (!r.ok) throw Error(r.error); // v55.83-ALQ — never deleted: its words stay in the log
      await loadNotesThread(notesEvent.id);
      loadEvents();
    } catch (err) { alert('Error: ' + err.message); }
  };

  const toggleActionItem = async (note) => {
    if (note.note_kind !== 'action_item') return;
    try {
      const newCompleted = !note.is_completed;
      const r = await changeCalendar({ id: notesEvent.id, action: 'note', op: 'tick', note: note.id, done: newCompleted }); if (!r.ok) throw Error(r.error);
      await loadNotesThread(notesEvent.id);
    } catch (err) { alert('Error: ' + err.message); }
  };

  // Export the entire thread as plain text for copy-paste into email/WhatsApp.
  const exportNotesAsText = () => {
    if (!notesEvent || !notesThread.length) return;
    const authorName = (uid) => {
      const u = (users || []).find(x => x.id === uid);
      return u ? u.name : (uid === myId ? 'Me' : 'Unknown');
    };
    const lines = [];
    lines.push('MEETING: ' + notesEvent.title);
    lines.push('DATE: ' + notesEvent.event_date + (bothTimes(notesEvent) ? ' ' + bothTimes(notesEvent) : ''));
    lines.push('NOTES COUNT: ' + notesThread.length);
    lines.push('EXPORTED: ' + fmtET(new Date(), 'datetime'));
    lines.push('---');
    notesThread.forEach(n => {
      const kindLabel = n.note_kind === 'action_item' ? (n.is_completed ? '[✓] ACTION' : '[ ] ACTION') : n.note_kind === 'decision' ? 'DECISION' : 'NOTE';
      const when = fmtET(n.created_at, 'datetime');
      lines.push('[' + when + '] ' + authorName(n.author_id) + ' — ' + kindLabel);
      lines.push(n.note_text);
      lines.push('');
    });
    const txt = lines.join('\n');
    // Copy to clipboard AND download as .txt
    try { navigator.clipboard.writeText(txt).catch(() => {}); } catch (e) {} // a browser may refuse it: the file is saved all the same
    const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'meeting-notes-' + (notesEvent.title || 'event').replace(/[^a-z0-9]+/gi, '_').slice(0, 40) + '-' + notesEvent.event_date + '.txt';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  const checkInWithNotes = async () => {
    if (!notesEvent || notesPosting) return;
    if (notesEvent.event_type==='meeting') {
      setNotesPosting(true);
      try {
        await meetingRequest(notesEvent.id,'checkin');
        if(toast) toast.success('Your meeting check-in is saved.');
      } catch (err) { alert(err.message); }
      finally { setNotesPosting(false); }
      return;
    }
    // Back-compat shim — if user hits the old button with some text in the textarea,
    // treat it as posting a first note. New flow is postNewNote directly.
    if (meetingNotes.trim()) return postNewNote();
    // No text → just check in without a note
    try {
      if (!notesEvent.completed) {
        await doneEvent(notesEvent.id);
      }
      setNotesEvent(null); setMeetingNotes('');
      loadEvents();
    } catch (err) { alert('Error: ' + err.message); }
  };

  // v55.83-ALQ — the box of one entry; start = 'postpone' opens it where a new day is chosen
  const openEditEvent = (ev, start, take) => { setEditStart(start || ''); setEditTake(take || null); setEditEvent(ev); };
  const closeEditEvent = () => { setEditEvent(null); setEditStart(''); setEditTake(null); };
  const openAny = (ev) => { if (ev._ticket) { if (onOpenTicket) onOpenTicket(ev._ticket_id); } else openEditEvent(ev); };
  const openNotes = (ev) => { closeEditEvent(); setNotesEvent(ev); setMeetingNotes(''); setNewNoteKind('note'); };
  // v55.83-ALK — the clock was said on the server (for every day to come): read the calendar again, and put away the box it was said in
  const saidClock = (zone, n) => {
    if (toast) toast.success((zone === 'Africa/Cairo' ? 'Saved: Cairo time' : 'Saved: New York time') + (n > 1 ? ', for all days to come' : ''));
    closeEditEvent(); loadEvents(); if (onRefresh) onRefresh();
  };
  // an entry opened from somewhere else (its box, a message): its day, and the box where it can be changed
  useEffect(() => {
    if (!openEvent || !loaded) return;
    const ev = events.find(e => e.id === openEvent.id);
    if (ev) {
      setSelDate(dayHere(ev, zone)); setSearch(null); openEditEvent(ev);
    } else if (toast) toast.error('This entry is no longer in the calendar.');
    if (onEventOpened) onEventOpened();
  }, [openEvent, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-ALT — opened by an alert about hours or days off: the box of the hours, or that day
  useEffect(() => {
    if (!openAt || !loaded || !hours.read) return;
    if (openAt.at === 'hours') { if (hours.ready) setHoursOpen(true); } else { const d = openAt.at.slice(-10); if (addDays(d, 0) === d) goDay(d); }
    if (onAtOpened) onAtOpened();
  }, [openAt, loaded, hours.read]); // eslint-disable-line react-hooks/exhaustive-deps
  const isSuperAdmin = userProfile && userProfile.role === 'super_admin';

  const getUserName = (id) => users?.find(u => u.id === id)?.name || '';

  // ---- v55.83-ALT: the buttons of one entry ----
  // checking in and the notes: the same box as before
  const notesButton = (ev) => <MiniBtn key="notes" mark="line-notes" gold={ev.completed ? needsCheckIn(ev) : ev.event_type !== 'meeting' || needsCheckIn(ev)} onClick={() => openNotes(ev)}>
    {(ev.completed ? needsCheckIn(ev) : ev.event_type !== 'meeting' || needsCheckIn(ev)) ? '✓ Check in' : (ev.notes_count > 0 || ev.meeting_notes) ? 'Notes (' + (ev.notes_count || 1) + ')' : 'Add a note'}</MiniBtn>;
  const joinButton = (ev) => /^https?:\/\//i.test(ev.join_link || '') ? <a key="join" href={ev.join_link} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', background: C.gold, color: '#000000', borderRadius: 2, padding: '6px 14px', minHeight: 36, boxSizing: 'border-box', font: '700 12.5px ' + SANS, textDecoration: 'none' }}>Join</a> : null;
  const buttonsOf = (ev) => {
    if (ev._ticket || isCalledOff(ev)) return null;
    if (isPostponed(ev)) return mayChange(ev, myId, userProfile?.role) ? <MiniBtn mark="line-new-day" gold onClick={() => openEditEvent(ev, 'postpone')}>Give it a new day</MiniBtn> : null;
    return <>{joinButton(ev)}{notesButton(ev)}{!ev.completed && mayChange(ev, myId, userProfile?.role) ? <MiniBtn mark="line-postpone" onClick={() => openEditEvent(ev, 'postpone')}>Postpone</MiniBtn> : null}</>;
  };

  // ---- what stands beside the week ----
  const focus = calViewUser || myId;
  const nextOne = busy.find(x => x.from > now && isOn(x.ev, focus)) || null;
  const firstClash = (() => { // the next two of this person that surely lie over each other, both still to come
    const l = busy.filter(x => x.from > now && x.from < now + 14 * 1440 * MIN && x.people.indexOf(focus) !== -1);
    for (let i = 0; i < l.length; i++) for (let k = i + 1; k < l.length && l[k].from < l[i].least; k++) return [l[i], l[k]];
    return null;
  })();
  const clashCard = (() => {
    if (!firstClash) return null;
    const mine = firstClash.filter(x => mayChange(x.ev, myId, userProfile?.role)); const move = mine.find(x => !x.ev.series_id) || mine[0] || null; const who = move ? move.people : [focus];
    const free = move ? firstFree(around, who, move.from, Math.round((move.to - move.from) / MIN), now, move.ev, move.ev.time_zone || zone) : null; const w = free ? onClock(free, zone) : null;
    return (
      <Card tone={C.red} mark="clash-card">
        <Block color={TONE.red}>Clash</Block>
        <div style={{ font: '400 15px/1.55 ' + SANS, color: C.text, margin: '10px 0' }}>{dayWords(onClock(firstClash[1].from, zone).date)}, {fromWords(firstClash[1].from, zone)}: {focus === myId ? 'you have' : getUserName(focus) + ' has'} two things.</div>
        {firstClash.map(x => <div key={x.ev.id} style={{ marginBottom: 6 }}><button type="button" dir="auto" onClick={() => openEditEvent(x.ev)} style={{ background: 'transparent', border: 0, padding: '4px 0', minHeight: 32, textAlign: 'left', cursor: 'pointer', color: C.text, font: '700 15px/1.4 ' + SANS, textDecoration: 'underline', overflowWrap: 'anywhere' }}>{x.ev.title}</button><div style={SMALL}>{timeWords(x.ev)}</div></div>)}
        {move && free ? <><div style={{ ...SMALL, marginTop: 8 }}>First free time for {who.length === 1 ? (who[0] === myId ? 'you' : getUserName(who[0])) : 'everybody on it'}:</div><div style={{ font: '700 15px/1.5 ' + SANS, color: C.text, margin: '2px 0 10px' }}>{dayWords(w.date)} · {fromWords(free, zone)}</div>
          <div style={{ display: 'flex' }}><Btn mark="clash-move" gold flex="1 1 100%" onClick={() => openEditEvent(move.ev, 'postpone', { date: onClock(free, move.ev.time_zone || zone).date, time: onClock(free, move.ev.time_zone || zone).time, clock: move.ev.time_zone || zone })}>Move “{move.ev.title.length > 24 ? move.ev.title.slice(0, 23) + '…' : move.ev.title}”</Btn></div></> : null}
      </Card>
    );
  })();
  const waiting = visibleEvents.filter(e => !e._ticket && isPostponed(e) && !e.completed && (e.created_by === focus || peopleOf(e).indexOf(focus) !== -1)).slice(-6);
  const tools = <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}><Btn mark="open-free" flex="1 1 190px" onClick={() => setAsking({ people: focus === myId ? [myId] : [myId, focus], date: selDate < today ? today : selDate })} ar="مين فاضي">Who is free</Btn>{hours.ready ? <Btn mark="open-hours" flex="1 1 190px" onClick={() => setHoursOpen(true)} ar="المواعيد والأجازات">Hours and days off</Btn> : null}</div>;
  const waitCard = waiting.length ? <Card title="Needs a new day" ar="محتاج ميعاد" mark="waiting-card">{waiting.map(e => <div key={e.id} style={{ marginBottom: 10 }}><div dir="auto" style={{ font: '700 15px/1.4 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{e.title}</div><div style={{ ...SMALL, marginBottom: 6 }}>It was on {whenWords(e)}</div>{mayChange(e, myId, userProfile?.role) ? <MiniBtn mark="waiting-day" gold onClick={() => openEditEvent(e, 'postpone')}>Give it a new day</MiniBtn> : null}</div>)}</Card> : null;
  const both = view === 'week' && bothOffices(around, selDate, zone).length > 0;
  const title = view === 'week' ? weekTitle(selDate) : view === 'month' ? monthTitle(selDate) : view === 'list' ? 'from ' + dayWords(selDate) : longDay(selDate);
  const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['list', 'List']].filter(v => !(narrow && v[0] === 'week'));
  const common = { zone, today, now, me: myId, nameOf: getUserName, customerOf, clash, around, onOpen: openAny };

  return (
    <div data-calendar="screen" style={{ background: C.bg, color: C.text, fontFamily: SANS, padding: narrow ? '14px 10px 16px' : '18px 20px 24px', borderRadius: 2, boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: narrow ? 8 : 18, marginBottom: 14 }}>
        <div style={{ flex: narrow ? '1 1 100%' : '1 1 260px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 7 }}>
          {narrow ? <><h2 style={{ flex: '1 1 0', minWidth: 0, font: '700 23px/1.2 ' + SANS, margin: 0, color: C.text }}>{title}</h2><HeadBtn mark="before" label="Earlier" onClick={() => step(-1)}>←</HeadBtn><HeadBtn mark="after" label="Later" onClick={() => step(1)}>→</HeadBtn></>
            : <h2 style={{ font: '700 27px/1.2 ' + SANS, margin: 0, color: C.text }}>Calendar <span style={{ font: '400 18px/1.2 ' + SANS, color: C.sub, marginLeft: 8 }}>{title}{view === 'month' ? ' · ' : ''}{view === 'month' ? <span lang="ar" dir="rtl">{monthAr(selDate)}</span> : null}</span></h2>}
        </div>
        <div data-calendar="move" style={{ display: 'flex', gap: 7, flex: narrow ? '1 1 100%' : '0 0 auto' }}>
          {narrow ? null : <HeadBtn mark="before" label="Earlier" onClick={() => step(-1)}>←</HeadBtn>}<HeadBtn mark="today" wide={narrow} onClick={() => setSelDate(today)}>Today</HeadBtn>{narrow ? null : <HeadBtn mark="after" label="Later" onClick={() => step(1)}>→</HeadBtn>}
          {narrow ? VIEWS.map(v => <HeadBtn key={v[0]} mark={'view-' + v[0]} wide on={view === v[0]} onClick={() => chooseView(v[0])}>{v[1]}</HeadBtn>) : null}
        </div>
        {narrow ? null : <div style={{ display: 'flex', gap: 7 }}>{VIEWS.map(v => <HeadBtn key={v[0]} mark={'view-' + v[0]} on={view === v[0]} onClick={() => chooseView(v[0])}>{v[1]}</HeadBtn>)}</div>}
        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', flex: narrow ? '1 1 100%' : '0 0 auto' }}>
          <HeadBtn mark="who-me" wide={narrow} on={calView === 'my' && !calViewUser} onClick={() => { setCalView('my'); setCalViewUser(null); }}>Me</HeadBtn>
          <HeadBtn mark="who-team" wide={narrow} on={calView === 'team'} onClick={() => { setCalView('team'); setCalViewUser(null); }}>Everybody</HeadBtn>
          {/* v55.36 — the super admin can look at the calendar of one person; "New" then puts that person on the entry */}
          {isSuperAdmin && Array.isArray(users) && users.length > 1 && (
            <select value={calViewUser || ''} data-calendar="who-person" aria-label="Look at the calendar of one person" onChange={(e) => { const v = e.target.value || null; setCalViewUser(v); if (v) setCalView('my'); }}
              style={{ flex: narrow ? '1 1 110px' : '0 0 auto', maxWidth: 190, minHeight: 42, borderRadius: 2, padding: '8px 10px', background: calViewUser ? C.gold : '#000000', color: calViewUser ? '#000000' : C.text, border: '1px solid ' + (calViewUser ? C.gold : C.sub), font: '700 13px ' + SANS }}>
              <option value="">Person</option>
              {filterActiveUsers(users).filter(u => u.id !== myId).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          )}
          <HeadBtn mark="open-search" wide={narrow} on={search !== null} onClick={() => setSearch(search === null ? '' : null)}>Search</HeadBtn>
        </div>
      </div>

      {/* v55.36 — whose calendar this is, so that nothing is made for the wrong person */}
      {calViewUser && calViewUser !== myId && (
        <div data-calendar="viewing" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, border: '1px solid ' + C.gold, background: C.goldDark, borderRadius: 2, padding: '9px 12px', marginBottom: 14 }}>
          <span style={{ font: '700 14px/1.45 ' + SANS, color: C.text }}>This is {getUserName(calViewUser)}&apos;s calendar. A new entry you make here is for {getUserName(calViewUser)}.</span>
          <MiniBtn mark="viewing-back" onClick={() => setCalViewUser(null)}>Back to mine</MiniBtn>
        </div>
      )}

      {/* v55.83-ALK — my own entries from before that do not say their clock: one question for each, a repeating one counts once */}
      {(() => {
        const mine = clocksToSay(events, myId, todayStr);
        if (!mine.length) return null;
        return (
          <div data-meeting="clock-strip" style={{ border: '1px solid ' + C.gold, background: C.panel, borderRadius: 2, padding: 12, marginBottom: 14 }}>
            <div style={{ font: '700 15px/1.45 ' + SANS, color: C.text }}>{mine.length === 1 ? 'One of your entries does' : mine.length + ' of your entries do'} not say which clock the time is on</div>
            {mine.map(e => (
              <div key={e.id} style={{ marginTop: 10 }}>
                <div dir="auto" style={{ ...SMALL, color: C.text, marginBottom: 5 }}>{e.title} · from {whenWords(e)}{e.series_id ? ' · repeats' : ''}</div>
                <ClockAsk event={e} me={myId} role="" dark onSaid={saidClock} />
              </div>
            ))}
          </div>
        );
      })()}

      {search !== null ? <SearchBox value={search} onChange={setSearch} onClose={() => setSearch(null)} /> : null}
      {/* an entry from one line: on a computer always on top, on a phone behind the button at the bottom */}
      {!narrow && search === null ? <CalendarNew key={calViewUser || 'me'} inline me={myId} users={activeUsers} customers={customers} around={around} ready={hours.ready} zone={zone} today={today} preset={presetUsers ? { people: presetUsers } : null} onClose={() => {}} onSaved={savedNew} /> : null}

      {found ? (
        <div data-calendar="found">
          <div style={{ ...SMALL, color: C.text, marginBottom: 6 }}>{found.length ? (found.length === 1 ? 'One entry' : found.length + ' entries') + (calView === 'my' ? ', in ' + (calViewUser ? getUserName(calViewUser) + "'s" : 'your') + ' calendar' : '') : 'Nothing was found' + (calView === 'my' ? ' here. Press Everybody to look in all calendars.' : '.')}</div>
          <div style={{ borderTop: '1px solid ' + C.line }}>{found.slice(0, 100).map(e => <EventLine key={e.id} ev={e} {...common} clash={!!clash[e.id]} showDay />)}</div>
          {found.length > 100 ? <div style={{ ...SMALL, marginTop: 10 }}>The first 100 are shown. Type more words.</div> : null}
        </div>
      ) : !loaded ? <div style={{ ...SMALL, padding: '26px 0' }}>Loading…</div>
        : view === 'week' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 700px', minWidth: 0 }}><WeekView days={days} date={selDate} {...common} onDay={goDay} onHour={(date, time) => openNew({ date, time, clock: zone })} /><div style={{ marginTop: 10 }}><Legend both={both} clash /></div></div>
            <aside style={{ flex: '0 1 290px', minWidth: 0 }}>
              {nextOne ? <Card title="Next" ar="اللي جاي" tone={C.gold} mark="next-card"><button type="button" onClick={() => openEditEvent(nextOne.ev)} style={{ display: 'block', background: 'transparent', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', width: '100%' }}><span dir="auto" style={{ display: 'block', font: '700 17px/1.35 ' + SANS, color: C.text, overflowWrap: 'anywhere' }}>{nextOne.ev.title}</span><span style={{ display: 'block', font: '400 15px/1.55 ' + SANS, color: C.body }}>{dayWords(onClock(nextOne.from, zone).date)}<br />{fromWords(nextOne.from, zone)}</span></button><div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>{joinButton(nextOne.ev)}<MiniBtn mark="next-open" onClick={() => openEditEvent(nextOne.ev)}>Open it</MiniBtn></div></Card> : null}
              {clashCard}{waitCard}{tools}
            </aside>
          </div>
        ) : view === 'month' ? <><MonthView days={days} date={selDate} today={today} zone={zone} narrow={narrow} clash={clash} onDay={goDay} onOpen={openAny} /><div style={{ marginTop: 10 }}><Legend clash /></div></>
          : view === 'list' ? <ListView days={days} date={selDate} many={many} {...common} onMore={() => setMany(many + 30)} />
            : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 460px', minWidth: 0 }}><DayStrip date={selDate} today={today} days={days} onDay={setSelDate} /><DayView list={days[selDate] || []} date={selDate} {...common} buttonsOf={buttonsOf} cardButtons={buttonsOf} /></div>
                <aside style={{ flex: '1 1 260px', minWidth: 0, maxWidth: narrow ? 'none' : 420 }}>{clashCard}{waitCard}{tools}</aside>
              </div>
            )}
      {/* two round buttons of the Hub stand at the bottom, 16 to 64 px from the edges: the green phone on the left, the blue + on the right. The bar ends before both */}
      {narrow ? <div data-calendar="new-bar" style={{ position: 'sticky', bottom: 0, background: '#000000', padding: '10px 50px', zIndex: 5, display: 'flex' }}><Btn mark="open-new" gold flex="1 1 100%" onClick={() => openNew({})} ar="جديد">+ New</Btn></div> : null}

      {adding ? <CalendarNew me={myId} users={activeUsers} customers={customers} around={around} ready={hours.ready} zone={zone} today={today} preset={adding} onClose={() => setAdding(null)} onSaved={savedNew} /> : null}
      {asking ? <WhoIsFree around={around} users={activeUsers} me={myId} today={today} start={asking} now={now} ready={hours.ready} onClose={() => setAsking(null)} onTake={o => { setAsking(null); setAdding(o); }} /> : null}
      {hoursOpen ? <HoursBox around={around} users={activeUsers} me={myId} role={userProfile?.role} today={today} zone={zone} events={events} now={now} onClose={() => setHoursOpen(false)} onSaved={words => { if (toast) toast.success(words); loadHours(); }} /> : null}

      {/* Meeting Notes Thread Modal — multi-note, multi-author, append-only,
          always open-able even after the meeting is done. Exportable. */}
      {notesEvent && (() => {
        const canCheckIn = notesEvent.event_type==='meeting' ? needsCheckIn(notesEvent) : !notesEvent.completed;
        const closeModal = () => { setNotesEvent(null); setMeetingNotes(''); setNewNoteKind('note'); setEditingNoteId(null); setEditingNoteDraft(''); };
        const authorName = (uid) => {
          const u = (users || []).find(x => x.id === uid);
          return u ? u.name : (uid === myId ? 'Me' : '—');
        };
        const canEditNote = (n) => n && !n._legacy && n.note_text !== NOTE_OUT && (n.author_id === myId || !!userProfile?.is_admin);
        // Bottom-right phone widget sits at bottom-6 right-6 on z-50. Our modal
        // is a full-screen overlay so that's fine — but the backdrop clicks and
        // any fixed inner content need to stay above it. z-[60] does the trick.
        return (
        <div className="fixed inset-0 bg-black/60 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={closeModal}>
          <div className="bg-white w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl overflow-hidden flex flex-col" style={{ maxHeight: '88vh' }} onClick={e => e.stopPropagation()}>
            {/* Header — title reflects mode so user knows if they're Editing vs Adding vs first-time Check-In */}
            <div className="px-5 py-3 border-b border-slate-100 flex items-start justify-between">
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-bold truncate">
                  {canCheckIn
                    ? '✓ Check In / تسجيل الحضور'
                    : (notesThread.length > 0 || notesEvent.meeting_notes)
                      ? '📝 Meeting Notes / ملاحظات الاجتماع'
                      : '📝 Add Meeting Notes / إضافة ملاحظات'}
                </h3>
                <div className="text-xs text-slate-500 truncate">{notesEvent.title}</div>
                <div className="text-[10px] text-slate-500">{whenWords(notesEvent)} · {notesThread.length} note{notesThread.length === 1 ? '' : 's'}</div>
                {notesEvent.description && (
                  <div className="mt-2 px-2 py-1.5 rounded bg-blue-50 border border-blue-100 text-[11px] text-blue-900 whitespace-pre-wrap leading-snug">
                    <span className="font-semibold">📋 Agenda: </span>{notesEvent.description}
                  </div>
                )}
                {canCheckIn && notesEvent.event_type==='meeting' && notesEvent.event_date===todayStr &&
                  <label className="mt-2 block rounded bg-blue-50 p-2 text-xs text-blue-900">
                    Meeting duration in minutes
                    <input type="number" min="1" max="480" step="1" value={meetingMinutes} disabled={notesPosting}
                      onChange={e=>setMeetingMinutes(e.target.value)} className="ml-2 w-20 rounded border p-1" />
                    <span className="block mt-1">While signed in, meeting time counts as active from check-in. Automatic sign-out still applies after 45 minutes without input.</span>
                  </label>}
                {meetingEnd && Date.parse(meetingEnd)>Date.now() &&
                  <div className="mt-2 rounded bg-emerald-50 p-2 text-xs text-emerald-900">
                    Meeting time counts as active while signed in until {new Date(meetingEnd).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'})} ET.
                    <button type="button" className="ml-2 rounded bg-emerald-800 px-2 py-1 text-white" disabled={notesPosting}
                      onClick={async()=>{
                        setNotesPosting(true);
                        try { await meetingRequest(notesEvent.id,'leave'); }
                        catch(err) { alert(err.message); }
                        finally { setNotesPosting(false); }
                      }}>Leave meeting</button>
                  </div>}
                {/* For meetings, show verified check-ins separately from notes. */}
                {(function () {
                  var attendeeIds = {};
                  if (notesEvent.checked_in_by) attendeeIds[notesEvent.checked_in_by] = true;
                  if (notesEvent.event_type==='meeting') (checkins[notesEvent.id]||[]).forEach(uid=>{attendeeIds[uid]=true;});
                  else (notesThread || []).forEach(function (n) {
                    if (n.author_id) attendeeIds[n.author_id] = true;
                  });
                  var names = Object.keys(attendeeIds).map(function (uid) {
                    return getUserName ? (getUserName(uid) || 'someone') : 'someone';
                  });
                  if (names.length === 0) return null;
                  return (
                    <div className="mt-2 px-2 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 leading-snug">
                      <span className="font-semibold">✓ Attended: </span>{names.join(', ')}
                      {notesEvent.checked_in_at && (
                        <span className="text-emerald-700"> · first check-in {fmtET ? fmtET(notesEvent.checked_in_at, 'datetime') : notesEvent.checked_in_at}</span>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="flex gap-1 ml-2">
                {notesThread.length > 0 && (
                  <button onClick={exportNotesAsText}
                    title="Export all notes as .txt (also copied to clipboard)"
                    className="px-2 py-1 text-[10px] font-bold bg-slate-100 hover:bg-slate-200 rounded">
                    📥 Export
                  </button>
                )}
                <button onClick={closeModal} className="px-2 py-1 text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
              </div>
            </div>

            {/* Thread */}
            <div className="flex-1 overflow-y-auto px-4 py-3 bg-slate-50" style={{ minHeight: 120 }}>
              {notesThreadLoading && <div className="text-center text-xs text-slate-400 py-4">Loading thread...</div>}
              {!notesThreadLoading && notesThread.length === 0 && (
                <div className="text-center text-xs text-slate-400 py-6">
                  No notes yet. Be the first to add one below.<br />
                  <span className="text-[10px]">Notes stay with this meeting forever — you can keep adding to them later.</span>
                </div>
              )}
              {notesThread.map(n => {
                const isMe = n.author_id === myId;
                const kindStyle = n.note_kind === 'decision'
                  ? { bg: 'bg-amber-50', border: 'border-amber-200', label: '💡 DECISION', lbl: 'text-amber-900' }
                  : n.note_kind === 'action_item'
                  ? { bg: n.is_completed ? 'bg-emerald-50' : 'bg-blue-50', border: n.is_completed ? 'border-emerald-200' : 'border-blue-200', label: n.is_completed ? '✓ DONE' : '☐ ACTION', lbl: n.is_completed ? 'text-emerald-700' : 'text-blue-700' }
                  : { bg: 'bg-white', border: 'border-slate-200', label: null, lbl: '' };
                return (
                  <div key={n.id} className={'mb-2 rounded-xl border ' + kindStyle.bg + ' ' + kindStyle.border + ' p-3'}>
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-1.5 text-[10px]">
                        <span className="font-bold text-slate-700">{authorName(n.author_id)}</span>
                        <span className="text-slate-400">{fmtET(n.created_at, 'datetime')}</span>
                        {n.updated_at && n.updated_at !== n.created_at && <span className="text-slate-400 italic">(edited)</span>}
                        {kindStyle.label && <span className={'font-bold ' + kindStyle.lbl}>{kindStyle.label}</span>}
                        {n._legacy && <span className="font-bold text-slate-400">(legacy)</span>}
                      </div>
                      {canEditNote(n) && editingNoteId !== n.id && (
                        <div className="flex gap-1">
                          {n.note_kind === 'action_item' && (
                            <button onClick={() => toggleActionItem(n)} title={n.is_completed ? 'Reopen' : 'Mark done'}
                              className="text-[10px] px-1.5 py-0.5 rounded hover:bg-white/60">
                              {n.is_completed ? '↺' : '✓'}
                            </button>
                          )}
                          <button onClick={() => { setEditingNoteId(n.id); setEditingNoteDraft(n.note_text); }}
                            className="text-[10px] px-1.5 py-0.5 rounded hover:bg-white/60">✏️</button>
                          <button onClick={() => deleteNote(n.id)}
                            className="text-[10px] px-1.5 py-0.5 rounded hover:bg-red-100 text-red-700">🗑</button>
                        </div>
                      )}
                    </div>
                    {editingNoteId === n.id ? (
                      <div>
                        <textarea value={editingNoteDraft} onChange={e => setEditingNoteDraft(e.target.value)}
                          rows={3} className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded" />
                        <div className="flex gap-1 mt-1">
                          <button onClick={saveEditedNote} className="px-2 py-1 bg-emerald-500 text-white rounded text-[10px] font-bold">Save</button>
                          <button onClick={() => { setEditingNoteId(null); setEditingNoteDraft(''); }} className="px-2 py-1 bg-slate-200 rounded text-[10px]">Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <div dir="auto" className={'text-sm whitespace-pre-wrap break-words ' + (n.note_text === NOTE_OUT ? 'italic text-slate-500' : 'text-slate-800')}>{n.note_text}</div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Composer */}
            <div className="border-t-2 border-emerald-200 p-3 bg-white">
              {/* S18.5 — prominent "Add new note" banner so user knows the
                  bottom composer is for appending to the thread, not editing
                  the existing ones above. */}
              {notesThread.length > 0 && (
                <div className="flex items-center gap-2 mb-2 px-2 py-1 bg-emerald-50 border border-emerald-200 rounded text-[11px] text-emerald-800 font-semibold">
                  <span>➕</span>
                  <span>Add a new note — existing notes above stay untouched</span>
                </div>
              )}
              <div className="flex gap-1 mb-2">
                {[
                  ['note', '📝 Note'],
                  ['action_item', '☐ Action'],
                  ['decision', '💡 Decision'],
                ].map(([v, l]) => (
                  <button key={v} onClick={() => setNewNoteKind(v)}
                    className={'px-2 py-1 rounded text-[10px] font-bold ' + (newNoteKind === v ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600')}>
                    {l}
                  </button>
                ))}
              </div>
              <textarea value={meetingNotes} onChange={e => setMeetingNotes(e.target.value)}
                placeholder={newNoteKind === 'action_item' ? 'Describe the action item...' : newNoteKind === 'decision' ? 'What was decided?' : 'Add a note to the meeting...'}
                rows={3} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg mb-2" />
              <div className="flex gap-2">
                <button onClick={postNewNote} disabled={notesPosting || !meetingNotes.trim()}
                  className="flex-1 px-3 py-2 bg-emerald-500 text-white rounded-lg text-sm font-bold disabled:opacity-40">
                  {notesPosting ? 'Saving...' : canCheckIn ? '✓ Check In & Post Note' : '+ Add Note'}
                </button>
                {canCheckIn && (
                  <button onClick={checkInWithNotes} disabled={notesPosting}
                    className="px-3 py-2 border-2 border-emerald-500 text-emerald-600 rounded-lg text-sm font-bold"
                    title="Mark attended without adding a note">
                    ✓ Just Check In
                  </button>
                )}
              </div>
              <div className="text-[9px] text-slate-500 mt-1 text-center">All notes visible to team · Each post archived to Daily Log</div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* v55.83-ALQ — one box for everything about one entry (CalendarEdit.jsx): change, postpone, call off, put back, say no, and who changed what */}
      {editEvent && <CalendarEdit event={editEvent} start={editStart} me={myId} role={userProfile?.role} users={users} customers={customers} today={todayStr}
        fmtWhen={iso => fmtET(iso, 'datetime')} onClose={closeEditEvent} onSaid={saidClock} around={around} take={editTake}
        onDone={words => { if (toast) toast.success(words); closeEditEvent(); loadEvents(); if (onRefresh) onRefresh(); }}
        extra={<><EventFrom eventId={editEvent.id} me={myId} nameOf={id => (users || []).find(u => u.id === id)?.name} fmtWhen={iso => fmtET(iso, 'datetime')} onMessage={onMessage}
          call={b => hubFetch('/api/chats', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json())} />{isCalledOff(editEvent) || isPostponed(editEvent) ? null : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>{notesButton(editEvent)}</div>}</>} />}
    </div>
  );
}
