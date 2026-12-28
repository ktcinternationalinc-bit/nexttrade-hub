'use client';
// v55.83-ALI — under my own message in Messages: ONE short line that says how far it got, and a press on it opens who did what (Max
// 27 Dec 2026: "make the responses i made which shows who read or whatever as a drill down so it doesn't take so much space and i can see
// who didn't read if i drill it or maybe in light green if all have seen it"). What the line says: fatesLine in lib/chats.js. The rows that
// open are the ones that always stood here (v55.83-AJF): name, what that person did, when, and whether the alert reached a phone or computer.
// With one other person the line says it all; it only opens when there is something more to tell (why it was not opened).
import React, { useEffect, useRef, useState } from 'react';
import { lineFates, fatesLine, fateNote, FATE_WORDS } from '../lib/chats';
import { C, SANS, AR, TONE, Block } from './chat-look';

// a dark shade of the colour behind the line, so that green, amber and red also show while a person scrolls
var SHADE = { green: '#0e2a1f', amber: '#2b2005', red: '#331316', blue: '#10233a' };
var INK = Object.assign({}, TONE, { red: '#ff8585' }); // the red words a little lighter than the red blocks: easier to read on the dark red
// big enough for a finger on a phone or tablet, slim on a computer
export var RECEIPTS_CSS = '[data-hub-chats="fates-line"],[data-hub-chats="fates-plain"]{min-height:32px}@media (hover:hover){button[data-hub-chats="fates-line"]:hover{filter:brightness(1.25)}}'
  + 'button[data-hub-chats="fates-line"]:active{transform:none}button[data-hub-chats="fates-line"]:focus-visible{outline:2px solid ' + C.gold + ';outline-offset:-2px}'
  + '@media (pointer:coarse){button[data-hub-chats="fates-line"]{min-height:44px}}';

export function LineFates({ line, members, marks, lines, me, nameOf, fmtWhen }) {
  var [open, setOpen] = useState(false); // it belongs to this message: new messages and answers that come in leave it as it is
  var host = useRef(null);
  var all = lineFates(line, members, marks, lines, me);
  var sum = fatesLine(all, fmtWhen);
  var shown = !!sum && sum.more && open;
  // opened at the bottom of the screen, the names would lie under the box to type in: then the lines move up, no further than needed, and
  // the line that was pressed stays on the screen. Everywhere else nothing moves.
  useEffect(function () {
    if (!shown) { return; }
    try {
      var el = host.current; var area = el && el.closest ? el.closest('[data-hub-chats="lines"]') : null;
      if (!area) { return; }
      var a = area.getBoundingClientRect(); var b = el.getBoundingClientRect();
      var up = Math.min(b.bottom + 10 - a.bottom, b.top - a.top - 8);
      if (up > 0) { area.scrollTop += up; }
    } catch (e) { /* it is open, only not moved */ }
  }, [shown]);
  if (!sum) { return null; }
  var names = 'fates-of-' + String(line.id);
  var look = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', boxSizing: 'border-box', margin: 0, padding: '4px 10px 4px 8px', background: SHADE[sum.tone], color: C.body, border: 0, borderLeft: '4px solid ' + TONE[sum.tone], borderRadius: 0, textAlign: 'left', font: '600 13px/1.35 ' + SANS };
  var words = (<>
    {sum.more ? <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke={C.text} strokeWidth="2" style={{ flex: '0 0 auto', transform: shown ? 'rotate(90deg)' : 'none' }}><path d="M3 1l4 4-4 4" /></svg> : null}
    {/* no part is broken in two; the Arabic stands at the right end of the last row that has room */}
    <span style={{ display: 'flow-root', flex: '1 1 auto', minWidth: 0 }}>
      <span data-hub-chats="fates-words">{sum.parts.map(function (p, i) { return <React.Fragment key={i}>{i ? ' · ' : ''}<span style={{ color: p.tone ? INK[p.tone] : C.text, fontWeight: i ? 600 : 700, whiteSpace: 'nowrap' }}>{p.text}</span></React.Fragment>; })}</span>
      {' '}<span dir="rtl" lang="ar" style={{ float: 'right', font: '500 12px/17.5px ' + AR, color: C.body, marginLeft: 10 }}>{sum.ar}</span>
    </span>
  </>);
  return (
    <div ref={host} data-hub-chats="fates" data-tone={sum.tone} style={{ margin: '8px -10px -7px', borderTop: '1px solid ' + C.line }}>
      {sum.more ? <button type="button" data-hub-chats="fates-line" aria-expanded={shown} aria-controls={shown ? names : undefined} onClick={function () { setOpen(!shown); }} style={Object.assign({ cursor: 'pointer' }, look)}>{words}</button>
        : <div data-hub-chats="fates-plain" style={look}>{words}</div>}
      {shown ? (
        <div id={names} data-hub-chats="fates-open" style={{ padding: '0 10px 4px', background: C.panel }}>
          {all.map(function (f) {
            var w = FATE_WORDS[f.state];
            return (
              <div key={f.person_id} data-hub-chats="fate" data-state={f.state} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', padding: '6px 0', borderTop: '1px solid ' + C.line }}>
                <span dir="auto" style={{ font: '700 13px/1.3 ' + SANS, color: C.text, flex: '0 1 auto', minWidth: 64, overflowWrap: 'anywhere' }}>{nameOf(f.person_id) || 'Someone'}</span>
                <Block color={TONE[w.tone]} mark="fate-block">{w.label}</Block>
                <span dir="rtl" lang="ar" style={{ font: '500 12px/1.4 ' + AR, color: C.sub }}>{w.ar}</span>
                <span style={{ font: '400 12px/1.4 ' + SANS, color: C.sub, flex: '1 1 110px' }}>{fateNote(f, fmtWhen)}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
