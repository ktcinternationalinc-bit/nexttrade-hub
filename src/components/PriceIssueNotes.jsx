'use client';
// v55.83-AEF — Max, 7 Dec 2026: "give validation for every reason given to check .. needs clarity". One note box under EACH issue the
// Hub's check raised (price, shipping, extra charge, flagged for review), each saying what it needs. Used in 💸 Bills and on a wire.
import { issueKey, noteRule, issueTitle, ISSUE_NOTE_MIN, WAREHOUSE_FEED_WINDOW } from '../lib/price-issue-notes';

var RULE_WORDS = {
  note: 'Write how you checked this issue.',
  override: 'This stops validation. The Hub checks its own copy of the Warehouse orders, and the Warehouse sends it only ' + WAREHOUSE_FEED_WINDOW + ', so an older order can be real and still missing here. Validate only if you are sure: say how you checked the order in the Warehouse. Your note is kept and the bill shows on Watch.',
  fix: 'This must be corrected on the bill (release #, duplicate or conflicting order). A note cannot clear it.',
};

export default function PriceIssueNotes(p) {
  var flags = p.flags || []; var notes = p.notes || {};
  if (!flags.length) { return null; }
  return <div className="mt-2 rounded-lg p-2" style={{ background: '#ffffff', border: '1px solid #fca5a5' }}>
    <div className="text-[12px] font-extrabold mb-1" style={{ color: '#7f1d1d' }}>{'A note for each issue (' + flags.length + ') — every one must be answered before “Mark validated”'}</div>
    {flags.map(function (f, i) {
      var k = issueKey(f, i); var rule = noteRule(f); var v = String(notes[k] == null ? '' : notes[k]);
      var ok = rule !== 'fix' && v.trim().length >= ISSUE_NOTE_MIN;
      return <div key={k} className="py-1.5" style={{ borderTop: i ? '1px solid #fee2e2' : 'none' }}>
        <div className="text-[12px] font-bold" style={{ color: '#0f172a' }}>
          <span style={{ color: ok ? '#047857' : rule === 'fix' ? '#b91c1c' : '#b45309' }}>{ok ? '✓ ' : rule === 'fix' ? '⛔ ' : '○ '}</span>
          {(i + 1) + '. ' + issueTitle(f)}{f.code === 'shipment_manual' ? ' (flagged for review by a person)' : ''}</div>
        <div className="text-[11px] mb-1" style={{ color: rule === 'fix' ? '#b91c1c' : '#64748b' }}>{RULE_WORDS[rule]}</div>
        {rule !== 'fix' && <textarea rows={2} value={v} disabled={p.disabled}
          onChange={function (e) { p.onChange(k, e.target.value); }} onBlur={p.onBlur}
          placeholder={rule === 'override' ? 'Why it is right to validate without the Warehouse order (required)' : 'How this issue was checked / resolved (required — e.g. called the vendor, rate was a typo, credit note coming)'}
          className="w-full px-2 py-1 rounded border text-[12px] nt-light" style={{ color: '#0f172a', background: '#ffffff', borderColor: ok ? '#cbd5e1' : '#f87171' }} />}
      </div>;
    })}
  </div>;
}
