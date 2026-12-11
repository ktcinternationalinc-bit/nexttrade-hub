'use client';
// Consolidation #6 (Max 5 Dec plan, GO 11 Dec): Tickets + System tickets on one screen — super admin try-out.
// A switch at the top picks Work tickets or Hub problems. Each side is the EXISTING screen, mounted by page.jsx with exactly the props
// its own tab uses (TicketsTab / SystemTicketsPanel are not changed), so every form, comment, attachment, priority board, status,
// "Mark fixed in build" and "Retest" works as before. The Excel export of the old Tickets screen sits in page.jsx's top line, so the
// same export (same columns, same file name) is handed in as onExportWork. Nothing here reads or saves anything itself.
// The old Tickets and System tickets screens stay as they are for everyone; the bell, calendar and dashboard links still open them.
import React, { useState } from 'react';

var GOLD = '#f5b800';
var INK = '#1a1203';
var LINE = '#303a46';
var DIM = '#b0b8c4';

export var TICKET_VIEWS = [
  ['work', 'Work tickets', 'Customer and team tickets: assign, priority, due date, comments, attachments'],
  ['hub', 'Hub problems', 'Problems with the Hub itself (System tickets): report, Mark fixed in build, Retest']
];

function Btn(p) {
  return <button type="button" onClick={p.onClick} title={p.title} aria-pressed={p.on === true}
    style={{ border: '1px solid ' + (p.on ? GOLD : LINE), background: p.on ? GOLD : 'transparent', color: p.on ? INK : 'inherit', padding: '5px 12px', fontSize: 13, fontWeight: 700, borderRadius: 2, cursor: 'pointer' }}>{p.children}</button>;
}

export default function TicketsMergedTab(props) {
  var [view, setView] = useState('work');
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', borderBottom: '2px solid currentColor', paddingBottom: 8, marginBottom: 10 }}>
        <div style={{ fontSize: 20, fontWeight: 700 }}>Tickets</div>
        <span style={{ fontSize: 10, fontWeight: 800, background: GOLD, color: INK, padding: '2px 6px', borderRadius: 2 }}>TRY-OUT · SUPER ADMIN</span>
        <span style={{ fontSize: 11, color: DIM }}>Work tickets and Hub problems in one place. Same tickets, same buttons — the old screens are unchanged.</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {TICKET_VIEWS.map(function (v) { return <Btn key={v[0]} on={view === v[0]} title={v[2]} onClick={function () { setView(v[0]); }}>{v[1]}</Btn>; })}
        <span style={{ flex: 1 }} />
        {view === 'work' && props.onExportWork && <Btn onClick={props.onExportWork} title="The same Excel export as the Tickets screen">📊 Export Excel</Btn>}
      </div>
      {view === 'work' && props.work}
      {view === 'hub' && props.hub}
    </div>
  );
}
