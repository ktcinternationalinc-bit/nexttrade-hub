// Accounting portal — the look (Max: sharp black, square edges, solid status blocks, readable 14px; no near-white text on white).
// One colour object for every section (the Data build's sections get it as props.theme). Plain JS, safe in the browser and in tests.
// v55.83-AGW (Max 12 Dec 2026: "I want this portal to look very sharp and professional and modern, better than anything on the market"):
// the same sharp black, with the Hub's gold as the one accent — the brand, the item you are on, the chosen buttons, totals, the side panel.
export var THEME = { bg: '#000', panel: '#0b0b0b', line: '#262626', text: '#f5f5f5', dim: '#a3a3a3', gap: '#dc2626', check: '#ca8a04', ok: '#16a34a', blue: '#2563eb', gold: '#c9a640' };
var C = THEME;
// a colour per book (the SOURCES tags)
export var SRC_COLOR = { wave_ktc: '#7c3aed', clickbooks: '#2563eb', wave_cash: '#9333ea', hub_bank: '#0891b2', hub_invoices: '#2563eb', hub_bills: '#2563eb', ktc_wave_to_rtm: '#b45309', via_rtm: '#92400e' }; // via_rtm: KTC Internal view only (bills paid via RTM)
export var FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
export var cell = { padding: '6px 10px', borderBottom: '1px solid ' + C.line, verticalAlign: 'top', fontSize: 14 };
export var num = Object.assign({}, cell, { textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
export var head = Object.assign({}, cell, { color: C.dim, fontWeight: 700, textAlign: 'left', position: 'sticky', top: 0, background: C.panel, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.3, zIndex: 1 });
export var headNum = Object.assign({}, head, { textAlign: 'right' });
export var ctl = { background: '#111', color: C.text, border: '1px solid ' + C.line, padding: '7px 10px', fontSize: 14, borderRadius: 0, fontFamily: 'inherit', cursor: 'pointer' };
export var on = { background: C.gold, color: '#000', fontWeight: 800, borderColor: C.gold };
export var panel = { background: C.panel, border: '1px solid ' + C.line, padding: '12px 14px' };
// the text colour that reads on a solid block (black on yellow and green, white on red, blue and purple)
export function inkOn(color) { return color === C.check || color === C.ok ? '#000' : '#fff'; }
export function block(color) { return { display: 'inline-block', background: color, color: inkOn(color), padding: '2px 7px', fontSize: 12, fontWeight: 700, marginRight: 6, lineHeight: '16px' }; }
export function money(m) { var x = Number(m || 0) / 100; return (x < 0 ? '-$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
export function pct(v) { return v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + v.toFixed(1) + '%'; }
// a clickable amount (opens the lines behind it): looks like a number, underlined on hover, keyboard-reachable
export var amountLink = { background: 'transparent', border: 0, color: 'inherit', font: 'inherit', padding: 0, cursor: 'pointer', textDecoration: 'underline', textDecorationColor: '#525252', textUnderlineOffset: 3, fontVariantNumeric: 'tabular-nums' };
// the portal's own stylesheet: layout, iPad, print (only the report is printed, with page numbers)
export var PORTAL_CSS = [
  '.tp-shell{display:grid;grid-template-columns:240px minmax(0,1fr);min-height:100vh}',
  '.tp-nav{border-right:1px solid ' + C.line + ';background:' + C.panel + ';position:sticky;top:0;height:100vh;overflow-y:auto}',
  '.tp-nav button.tp-item{display:block;width:100%;text-align:left;background:transparent;color:' + C.text + ';border:0;border-left:3px solid transparent;padding:8px 14px 8px 22px;font-size:14px;cursor:pointer;font-family:inherit}',
  '.tp-nav button.tp-item:hover{background:#141414;border-left-color:#5c4d22}',
  '.tp-nav button.tp-item[aria-current="page"]{background:#1a1405;color:#fff;font-weight:800;border-left-color:' + C.gold + '}',
  '.tp-nav .tp-group{color:#a08a4f;font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;padding:16px 14px 4px}',
  '#tp-app{border-top:3px solid ' + C.gold + '}',
  '.tp-brand{display:flex;align-items:center;gap:8px}.tp-brand .tp-mark{background:' + C.gold + ';color:#000;font-weight:900;font-size:12px;padding:2px 6px;letter-spacing:.5px}',
  '.tp-main{min-width:0;display:flex;flex-direction:column}',
  '.tp-top{position:sticky;top:0;z-index:5;background:' + C.bg + ';border-bottom:1px solid ' + C.line + ';padding:10px 18px;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center}',
  '.tp-body{padding:16px 20px 40px}',
  '.tp-menu-toggle{display:none}',
  '.tp-amount:hover{text-decoration-color:' + C.text + ' !important}',
  '.tp-amount:focus-visible,.tp-nav button:focus-visible,.tp-top button:focus-visible{outline:2px solid ' + C.gold + ';outline-offset:1px}',
  'tr.tp-open>td{background:#1a1405}',
  '[data-portal="income-expenses"] tbody tr[tabindex]:hover>td{background:#121212}',
  '@media (max-width: 900px){.tp-shell{grid-template-columns:1fr}.tp-nav{position:static;height:auto;border-right:0;border-bottom:1px solid ' + C.line + ';display:none}.tp-nav.tp-nav-open{display:block}.tp-menu-toggle{display:inline-block}.tp-top{position:static}.tp-body{padding:12px}}',
  '@media screen{#tp-print{display:none}}',
  '@media print{#tp-app{display:none !important}#tp-print{display:block !important}html,body{background:#fff !important;color:#000 !important}' +
    '@page{size:landscape;margin:12mm 10mm 14mm 10mm;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:9px Arial,sans-serif;color:#333}}}',
  '#tp-print{font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff;font-size:10px}',
  '#tp-print h1{font-size:16px;margin:0 0 4px}#tp-print .tp-meta{margin:1px 0;color:#222}#tp-print .tp-note{margin:1px 0;color:#444}',
  '#tp-print table{border-collapse:collapse;width:100%;margin-top:10px}#tp-print thead{display:table-header-group}#tp-print tr{page-break-inside:avoid}',
  '#tp-print td,#tp-print th{border-bottom:1px solid #bbb;padding:2px 5px;vertical-align:top;text-align:left}#tp-print td.n,#tp-print th.n{text-align:right;white-space:nowrap}',
  '#tp-print tr.h td{font-weight:bold;background:#eee}#tp-print th{background:#ddd}#tp-print .tp-foot{margin-top:8px;color:#444}',
].join('\n');
