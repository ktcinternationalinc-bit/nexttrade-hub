'use client';
// Inbound trucking bills (Max 20 Dec 2026): what the warehouse check found for the load, shown in the validation panel (step 1).
// Display only — the parent runs the check (bills route action inbound_check). A light box: every colour is set inline and dark
// (the dark skin turns a white box grey otherwise; never near-white text on white).
import React from 'react';

function money(n) { var v = Number(n); return isFinite(v) ? '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'; }
function bondWords(b) { return b === true ? 'Bonded' : b === false ? 'Not bonded' : 'Not said'; }

var CELL = { padding: '3px 8px', borderBottom: '1px solid #e2e8f0', verticalAlign: 'top', color: '#0f172a', fontSize: 12 };
var HEAD = Object.assign({}, CELL, { color: '#334155', fontWeight: 700, whiteSpace: 'nowrap', width: 190 });

export default function InboundLoadBox(p) {
  var check = p.check || {};
  var ib = check.inbound || null;
  var load = ib && ib.load;
  var loads = (ib && ib.loads) || [];
  var refs = (ib && ib.references) || [];
  var flags = (check.flags || []).filter(function (f) { return String((f && f.code) || '').indexOf('shipment_inbound_') === 0; });
  var cmp = (ib && ib.comparisons && ib.comparisons[0]) || null;
  var amountOff = flags.some(function (f) { return f.code === 'shipment_inbound_amount_differs'; });
  var bondOff = flags.some(function (f) { return f.code === 'shipment_inbound_bond_differs'; });
  var rows = [];
  if (ib) {
    rows.push(['Load number on the bill', refs.length ? refs.join(', ') : 'None — type it in “Load number” above, then press the button', refs.length ? '#0f172a' : '#92400e']);
    if (load) {
      rows.push(['Warehouse receipt', '✓ Found — receipt ' + load.receipt_id + (load.reference ? ' (' + load.reference + ')' : ''), '#065f46']);
      rows.push(['Supplier', load.supplier || '—', '#0f172a']);
      rows.push(['Date received', (load.received || '—') + (load.complete ? '' : ' — not read whole by the Hub'), '#0f172a']);
      rows.push(['In the warehouse', bondWords(load.bonded), bondOff ? '#991b1b' : '#0f172a']);
      rows.push(['Scanned in', load.rows ? load.rows + ' line' + (load.rows === 1 ? '' : 's') : load.items ? load.items + ' item' + (load.items === 1 ? '' : 's') : '—', '#0f172a']);
    } else if (loads.length > 1) {
      rows.push(['Warehouse receipt', '⚠ ' + loads.length + ' receipts match: ' + loads.map(function (r) { return r.receipt_id + (r.received ? ' (' + r.received + ')' : ''); }).join(', '), '#92400e']);
    } else if (loads.length === 1) {
      rows.push(['Warehouse receipt', '⚠ Receipt ' + loads[0].receipt_id + ' — not ready: ' + (loads[0].draft ? 'still a draft in the warehouse' : loads[0].complete === false ? 'not read completely by the Hub' : loads[0].rows === 0 ? 'nothing scanned in yet' : 'not finished'), '#92400e']);
    } else if (!ib.unavailable && refs.length) {
      var nf = flags.filter(function (f) { return f.code === 'shipment_inbound_load_not_found'; })[0];
      if (nf && nf.missing === 'warehouse_has_none') { rows.push(['Warehouse receipt', '✕ The warehouse had no receipt with exactly this number when last asked', '#991b1b']); }
      else { rows.push(['Warehouse receipt', '⚠ Not read by the Hub yet — press the button to ask the warehouse', '#92400e']); }
    }
    rows.push(['Bond charged on the bill', ib.bonded_on_bill === true ? 'Yes' : ib.bonded_on_bill === false ? 'No' : 'No lines yet', bondOff ? '#991b1b' : '#0f172a']);
    if (cmp) { rows.push(['Usual amount', money(cmp.expected) + ' (' + cmp.source + ') · billed ' + money(cmp.actual) + (amountOff ? ' — different' : ' — same'), amountOff ? '#991b1b' : '#065f46']); }
    var vbs = ib.vendor_bills || [];
    if (vbs.length) { rows.push(['Vendor bill for the goods', '✓ ' + vbs.map(function (v) { return (v.vendor || 'Vendor') + ' bill ' + (v.bill_number || '(no number)') + (v.total == null ? '' : ' · ' + money(v.total)) + (v.validation_status === 'validated' ? ' · validated' : '') + (v.disputed ? ' · disputed' : ''); }).join('; '), '#065f46']); }
    else if (flags.some(function (f) { return f.code === 'shipment_inbound_no_vendor_bill'; })) { rows.push(['Vendor bill for the goods', '✕ None in the Hub for this load', '#991b1b']); }
  }
  return <div data-testid="inbound-load-box" className="mt-1 rounded-lg p-3" style={{ background: '#f8fafc', border: '1px solid #e2e8f0', color: '#0f172a', fontSize: 12 }}>
    <div className="flex flex-wrap items-center gap-2">
      <strong style={{ color: '#0f172a', fontSize: 13 }}>Warehouse load (inbound trucking)</strong>
      {p.canRun && p.onReference && <input className="nt-light" value={p.reference || ''} onChange={function (e) { p.onReference(e.target.value); }} placeholder="Load number (from the bill)" aria-label="Load number" style={{ width: 190, padding: '3px 6px', border: '1px solid #94a3b8', borderRadius: 6, background: '#ffffff', color: '#0f172a', fontSize: 12 }} />}
      {p.canRun && <button type="button" disabled={!!p.busy} onClick={function () { p.onCheck(true); }} className="rounded-lg px-2 py-1 font-bold disabled:opacity-50" style={{ background: '#ffffff', color: '#1e293b', border: '1px solid #94a3b8' }}>{ib ? '↻ Find the load again & compare' : '🔎 Find the load in the warehouse & compare'}</button>}
    </div>
    {ib && ib.marked_outbound && <div style={{ marginTop: 6, color: '#92400e', fontSize: 12, fontWeight: 700 }}>This bill is marked Outbound, but the warehouse received this load. Pick Inbound in step 2.</div>}
    {ib && ib.assumed && <div style={{ marginTop: 6, color: '#92400e', fontSize: 12, fontWeight: 700 }}>Checked as an inbound truck: this vendor has usual inbound-load amounts under Price rules. Pick Trucking and Inbound in step 2.</div>}
    {!ib && <div style={{ marginTop: 6, color: '#475569', fontSize: 12 }}>Not checked yet.{p.canRun ? ' Press the button: the Hub asks the warehouse for the load number on the bill and compares the bill with what was received.' : ''}</div>}
    {ib && ib.not_set_up && <div style={{ marginTop: 6, color: '#92400e', fontSize: 12, fontWeight: 700 }}>The warehouse receipts are not set up in the Hub, so this bill was not compared with the warehouse.</div>}
    {ib && ib.unavailable && <div style={{ marginTop: 6, color: '#991b1b', fontSize: 12, fontWeight: 700 }}>The warehouse receipts could not be read, so nothing was compared. Press the button again.</div>}
    {rows.length > 0 && <table className="mt-2" style={{ borderCollapse: 'collapse', width: '100%', background: '#ffffff', border: '1px solid #e2e8f0' }}><tbody>
      {rows.map(function (r) { return <tr key={r[0]}><td style={HEAD}>{r[0]}</td><td style={Object.assign({}, CELL, { color: r[2], fontWeight: r[2] === '#0f172a' ? 400 : 700 })}>{r[1]}</td></tr>; })}
    </tbody></table>}
    {ib && !ib.not_set_up && (ib.notes || []).length > 0 && <ul className="mt-2" style={{ margin: '6px 0 0 16px', padding: 0, color: '#475569', fontSize: 11 }}>
      {(ib.notes || []).filter(function (n) { return n && n.code !== 'INBOUND_ASSUMED'; }).map(function (n, i) { return <li key={i} style={{ color: '#475569' }}>{n.text}</li>; })}
    </ul>}
    {flags.length > 0 && <div style={{ marginTop: 6, color: '#92400e', fontSize: 12, fontWeight: 700 }}>{flags.length} issue{flags.length === 1 ? '' : 's'} found — answer each one below (✓ Validated or ✗ Disputed, and why).</div>}
    <details className="mt-2" style={{ fontSize: 11, color: '#475569' }}><summary style={{ cursor: 'pointer', fontWeight: 700, color: '#334155' }}>What does this check do?</summary>
      <ol style={{ margin: '4px 0 0 16px', padding: 0, color: '#475569' }}>
        <li style={{ color: '#475569' }}><b style={{ color: '#334155' }}>Load found</b> — is the load number on the bill in the warehouse, received, finished and scanned in? No number on the bill: type it in “Load number” and press the button.</li>
        <li style={{ color: '#475569' }}><b style={{ color: '#334155' }}>Bonded</b> — does the bond charge on the bill match bonded / not bonded in the warehouse?</li>
        <li style={{ color: '#475569' }}><b style={{ color: '#334155' }}>Amount</b> — is the bill total the vendor’s usual amount for one load of that kind? The usual amounts are price rules in 💸 Bills → Price rules: words INBOUND BONDED LOAD or INBOUND NOT BONDED LOAD, the vendor, and the amount for the whole load. Each charge on the bill is also checked against its own price rule, as on every bill.</li>
        <li style={{ color: '#475569' }}><b style={{ color: '#334155' }}>Billed twice</b> — does another bill, or a line on a monthly freight bill, name the same load or this bill’s invoice number?</li>
        <li style={{ color: '#475569' }}><b style={{ color: '#334155' }}>Vendor bill</b> — is the supplier’s bill for the goods on this load in the Hub (same load number, or linked to the same warehouse receipt)?</li>
      </ol>
      <p className="mt-1" style={{ fontSize: 11, color: '#64748b' }}>The button reads the warehouse only (nothing changes there) and keeps what it found in the Hub’s copy of the warehouse receipts. It changes nothing on the bill except the list of issues below.</p>
    </details>
  </div>;
}
