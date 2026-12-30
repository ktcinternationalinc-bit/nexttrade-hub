'use client';
// v55.83-ABG — the NEW Hub menu (rebuild step 1; Max 2 Dec: "organized, that keeps everything that we do").
// 8 groups (the look Max approved 25 Nov: true black, gold, square corners). Every line opens a screen that already exists;
// the screen itself is untouched. Which lines a person sees is decided by the SAME rules as the old menu:
//   • a top screen shows when the old sidebar would list it (page.jsx visibleTabs)
//   • an Accounting screen shows when the old Accounting strip would list it (src/lib/accounting-nav-visibility.js)
// The old menu stays: the switch in the header goes back to it at any time.
import { useEffect, useMemo, useState } from 'react';
import registry from '../lib/hub-nav-registry.json';
import { buildFrameMenu, destKey, findHome } from '../lib/hub-nav';
import { accountingScreenVisible } from '../lib/accounting-nav-visibility';
import { useBankVisibility } from '../lib/use-bank-visibility';
import { fetchHistory } from './WaveHistoryTab';
import { useNewScreens } from '../lib/use-new-screens';
import { NEW_INVOICES_REPLACES } from '../lib/new-screens';

var GOLD = '#f5b800'; var LINE = '#303a46'; var INK2 = '#c9d2dc'; var INK3 = '#8b97a6'; var PANEL = '#0b0d10';
// v55.83-AGV (Max 12 Dec 2026: "put a little bit of Arabic on under it ... in a smaller font and in a lighter font under the English"):
// every group and line of the menu carries its Arabic name (hub-nav-registry.json "ar"), drawn under the English, smaller and lighter.
var AR_GOLD = '#c9a640'; var AR_ON_GOLD = '#3d2f00';
var AR_FONT = 'Tahoma, "Segoe UI", "Noto Naskh Arabic", "Noto Sans Arabic", Arial, sans-serif';
var MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';

// The menu for the signed-in person. opts = { enabled, visibleTabs, user, userProfile, modulePerms, isSuperAdmin }
export function useHubFrameMenu(opts) {
  var o = opts || {};
  var financial = useBankVisibility();
  var authUserId = o.user && o.user.id;
  var hasAccounting = (o.visibleTabs || []).some(function (t) { return t.id === 'accounting'; });
  // Wave History: the same question AccountingTab asks the server before it lists that screen
  var [waveAccess, setWaveAccess] = useState(null);
  useEffect(function () {
    var active = true;
    setWaveAccess(null);
    if (o.enabled && authUserId && hasAccounting) {
      fetchHistory({ action: 'access' }).then(function () { if (active) { setWaveAccess(authUserId); } }).catch(function () {});
    }
    return function () { active = false; };
  }, [o.enabled, authUserId, hasAccounting]);
  var isSuper = o.isSuperAdmin === true || !!(o.userProfile && o.userProfile.role === 'super_admin');
  var newScreensOn = useNewScreens(isSuper); // 30 Dec 2026 — only ever true for the super admin, while he has the new Invoices on
  return useMemo(function () {
    if (!o.enabled) { return []; }
    var top = {}; (o.visibleTabs || []).forEach(function (t) { top[t.id] = true; });
    var clickbooksEnabled = process.env.NEXT_PUBLIC_CLICKBOOKS_US_ENABLED === 'true';
    var ctx = {
      isSuper: isSuper, mp: o.modulePerms || {}, role: o.userProfile && o.userProfile.role,
      canViewFullDashboard: financial.canViewFullDashboard === true, isVerifiedSuperAdmin: financial.isVerifiedSuperAdmin === true,
      clickbooksEnabled: clickbooksEnabled, reportsEnabled: clickbooksEnabled && process.env.NEXT_PUBLIC_CLICKBOOKS_US_REPORTS_ENABLED === 'true',
      mayViewWaveHistory: !!waveAccess && waveAccess === authUserId,
    };
    return buildFrameMenu(registry, function (tb) {
      if (tb.only === 'super_admin' && !isSuper) { return false; }
      if (!top[tb.t]) { return false; }
      if (tb.s && newScreensOn && NEW_INVOICES_REPLACES.indexOf(tb.s) >= 0) { return false; } // all three are inside his new Invoices
      if (tb.s) { return accountingScreenVisible(tb.s, ctx); }
      return true;
    });
  }, [o.enabled, o.visibleTabs, o.modulePerms, o.userProfile, isSuper, financial.canViewFullDashboard, financial.isVerifiedSuperAdmin, waveAccess, authUserId, newScreensOn]); // eslint-disable-line react-hooks/exhaustive-deps
}

// The left rail: 8 groups, one line per screen. Opening a screen opens the tab you last used there (else its first one).
export default function HubFrameNav(props) {
  var menu = props.menu || []; var here = findHome(menu, props.current);
  var last = props.lastTab || {};
  function open(sc) {
    var want = null;
    sc.tabs.forEach(function (tb) { if (last[sc.id] && tb.id === last[sc.id]) { want = tb; } });
    props.onOpen(want || sc.tabs[0], sc);
  }
  if (!menu.length) { return <div className="px-3 py-4 text-[12px]" style={{ color: INK2 }}>Loading the menu…</div>; }
  return (
    <nav aria-label="New menu" data-hub-frame="rail" style={{ padding: '4px 8px 8px' }}>
      {menu.map(function (g) {
        return <div key={g.id} style={{ marginTop: 14 }}>
          <div style={{ padding: '0 8px 4px', marginBottom: 4, borderBottom: '1px solid ' + LINE }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.16em', textTransform: 'uppercase', color: GOLD }}>{g.label}</div>
            {g.ar ? <div dir="rtl" lang="ar" data-hub-frame="ar" style={{ fontFamily: AR_FONT, fontSize: 11, fontWeight: 400, lineHeight: 1.35, color: AR_GOLD }}>{g.ar}</div> : null}
          </div>
          {g.screens.map(function (sc) {
            var isHere = !!here && here.screen.id === sc.id;
            return <button key={sc.id} type="button" onClick={function () { open(sc); }} aria-current={isHere ? 'page' : undefined}
              className={isHere ? '' : 'hover:bg-zinc-900'}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', textAlign: 'left', border: 0, borderRadius: 2, padding: '6px 8px', fontSize: 13,
                background: isHere ? GOLD : 'transparent', color: isHere ? '#000000' : INK2, fontWeight: isHere ? 700 : 500 }}>
              <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sc.label}</span>
                {sc.ar ? <span dir="rtl" lang="ar" data-hub-frame="ar" style={{ display: 'block', fontFamily: AR_FONT, fontSize: 11, fontWeight: 400, lineHeight: 1.35, color: isHere ? AR_ON_GOLD : INK3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sc.ar}</span> : null}
              </span>
              {sc.tabs.length > 1 && <span style={{ fontFamily: MONO, fontSize: 10, fontWeight: 700, borderRadius: 2, padding: '0 5px', background: isHere ? '#000000' : '#14181d', color: isHere ? GOLD : INK3 }}>{sc.tabs.length}</span>}
            </button>;
          })}
        </div>;
      })}
    </nav>
  );
}

// Above the screen: where you are (group › screen) and the tabs of that screen.
export function HubFrameTabs(props) {
  var here = findHome(props.menu || [], props.current);
  if (!here) { return null; }
  var sc = here.screen;
  return (
    <div data-hub-frame="tabs" style={{ marginBottom: 12, borderBottom: '1px solid ' + LINE, background: '#000000', color: '#ffffff', padding: '10px 12px 0', borderRadius: 2 }}>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: '.14em', textTransform: 'uppercase', color: GOLD }}>{here.group.label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.15, margin: '2px 0 8px' }}>{sc.label}{sc.ar ? <span dir="rtl" lang="ar" data-hub-frame="ar" style={{ fontFamily: AR_FONT, fontSize: 15, fontWeight: 400, color: INK3, marginLeft: 12 }}>{sc.ar}</span> : null}</div>
      {sc.tabs.length > 1 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingBottom: 10 }}>
        {sc.tabs.map(function (tb) {
          var on = destKey(tb) === props.current;
          return <button key={tb.id} type="button" onClick={function () { props.onOpen(tb, sc); }} aria-pressed={on}
            style={{ border: '1px solid ' + (on ? GOLD : INK3), borderRadius: 2, padding: '5px 12px', fontSize: 11.5, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase',
              background: on ? GOLD : PANEL, color: on ? '#1a1203' : INK2 }}>{tb.label}</button>;
        })}
      </div>}
    </div>
  );
}
