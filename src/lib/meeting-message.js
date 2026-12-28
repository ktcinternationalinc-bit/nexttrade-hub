// v55.83-ALY — a message about an entry of the calendar. Max 28 Dec 2026: "if I go into the calendar, into a meeting, I should have a message where I can
// message about this meeting and send it to someone ... So it'll reference that meeting from the calendar."
// meetingMessage(ev, me) = { slot, subject, text, tail, first, word } for New conversation in Messages (openNewMessage in HubChats.jsx).
// tail = what goes with the message by itself: which meeting, when, and the door to it. It stands beside the box where the person types and not in it:
// a word typed right behind an address would break the door. first = the people on it: they stand on top of the list, nobody is ticked by itself.
// Pure. SWC-safe: var + string concatenation only.
import { cleanSubject, meetLinkLine } from './chats';
import { KIND_WORD, isCalledOff, isPostponed, peopleOf } from './calendar-rules';
import { dayWords, bothTimes } from './meeting-clock';
import { lengthOf, timeWords } from './calendar-time';

export function meetingWord(ev) { return String((ev && KIND_WORD[ev.event_type]) || 'Entry').toLowerCase(); }
export function meetingMessage(ev, me) {
  var e = ev || {}; var word = meetingWord(e); var kind = word.charAt(0).toUpperCase() + word.slice(1); var title = String(e.title || '').replace(/\s+/g, ' ').trim();
  var name = !title ? kind : title.toLowerCase().indexOf(word) === 0 ? title : kind + ': ' + title; // "Meeting with Dana" does not become "Meeting: Meeting with Dana"
  var time = lengthOf(e) ? timeWords(e) : bothTimes(e); var when = [dayWords(e.event_date), time].filter(Boolean).join(' · ');
  var state = isCalledOff(e) ? 'It is called off.' : isPostponed(e) ? 'It is postponed, no new day yet.' : '';
  var first = peopleOf(e).concat([e.created_by]).map(function (p) { return String(p || '').toLowerCase(); }).filter(function (p, i, l) { return p && p !== String(me || '').toLowerCase() && l.indexOf(p) === i; });
  return { slot: 'meeting:' + String(e.id || ''), subject: cleanSubject(name), text: '', tail: [name, when, state, meetLinkLine(e.id, word)].filter(Boolean).join('\n'), first: first, word: word };
}
