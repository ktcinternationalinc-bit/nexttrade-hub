// v55.83-ABG — which Accounting screens a person may see in a MENU, as ONE pure function.
// It repeats, rule for rule, what AccountingTab.jsx decides when it draws its own button strip (the tabs list, the hub switches,
// the per-screen switches). The new Hub menu (HubFrameNav) asks this function, so a person sees exactly the same Accounting
// screens in the new menu as in the old strip. It grants nothing: AccountingTab still refuses a screen on its own, and every
// server route still checks again. __tests__/test-v55-83-abg-frame-parity.js runs this against the real AccountingTab rules.
// Pure, no database, no React. SWC-safe (var + function).
import { acctAccess, screenHub } from './accounting-access';
import { canOpenTypedPnl } from './margin-visibility';

// every Accounting screen key, in the order AccountingTab lists them
export var ACCOUNTING_KEYS = ['dashboard', 'books_home', 'waiting', 'nextrade', 'rtm', 'bills', 'wires', 'rtm_wires', 'forecast', 'journals', 'monthend', 'period_stats', 'categories', 'wave_cleanup', 'all_txns',
  'clickbooks_reports', 'clickbooks_admin', 'audit', 'company', 'arhistory', 'ledger', 'customers', 'invoices', 'orders', 'arrival_reminders', 'recon', 'customers_overview', 'balances', 'cash',
  'sales_report', 'profitability', 'profitability_cash_flow', 'profitability_merged', 'pnl', 'invoices_merged', 'all_invoices', 'proformas', 'purchaseorders', 'review', 'wavehub', 'wavehistory', 'archived_books'];


// ctx = { isSuper, mp, role, canViewFullDashboard, isVerifiedSuperAdmin, clickbooksEnabled, reportsEnabled, mayViewWaveHistory }
export function accountingScreenVisible(k, ctx) {
  var c = ctx || {}; var mp = c.mp || {}; var isSuper = c.isSuper === true; var bossA = isSuper;
  var acctV = acctAccess(isSuper, mp, c.role);
  if (!acctV.access) { return false; } // "Accounting is locked for your account"
  // ── does the screen exist for this person at all (AccountingTab's tabs list) ──
  if (k === 'wavehistory' && c.mayViewWaveHistory !== true) { return false; }
  if (k === 'cash' && !(isSuper || mp['bank.view_private'] === true)) { return false; }
  if (k === 'profitability' && !(isSuper || mp['pnl.view'] === true)) { return false; }
  if (k === 'profitability_cash_flow' && !(isSuper || (mp['pnl.view'] === true && mp['pnl.view_margin'] === true && mp['pnl.view_revenue'] !== false && mp['accounting.view_totals'] === true && mp['accounting.view_invoicing'] === true && mp['accounting.managerial_insight'] === true))) { return false; }
  if (k === 'pnl' && !canOpenTypedPnl(isSuper, mp)) { return false; }
  if (k === 'profitability_merged' && !isSuper) { return false; } // Profitability merge (4 Dec 2026): super admin try-out
  if (k === 'invoices_merged' && !isSuper) { return false; } // Invoices merge (5 Dec 2026): super admin try-out
  if (k === 'archived_books' && !isSuper) { return false; } // all-business history (Max 6 Dec 2026): super admin only

  // ── the hub switch of the screen (ClickBooks / Wave / either) ──
  var h = screenHub(k);
  if (!(h === 'ktc' ? acctV.ktc : h === 'wave' ? acctV.wave : acctV.access)) { return false; }
  // ── a researcher (revenue hidden) sees only Profitability and P&L ──
  if (!(isSuper || mp['pnl.view_revenue'] !== false || k === 'profitability' || k === 'pnl')) { return false; }
  // ── the per-screen switches ──
  var canClickbooks = c.canViewFullDashboard === true || c.isVerifiedSuperAdmin === true;
  if (k === 'clickbooks_reports') { return c.reportsEnabled === true && canClickbooks; }
  if (k === 'clickbooks_admin') { return c.clickbooksEnabled === true && c.isVerifiedSuperAdmin === true; }
  if (k === 'bills') { return bossA || mp['bills.view'] === true || mp['bills.manage'] === true; }
  if (k === 'journals') { return bossA || mp['journals.prepare'] === true || mp['journals.approve'] === true; }
  if (k === 'waiting') { return bossA || mp['bills.view'] === true || mp['bills.manage'] === true || mp['wires.view'] === true || mp['wires.prepare'] === true || mp['wires.signoff'] === true || mp['wires.send'] === true; }
  if (k === 'wires') { return isSuper || mp['wires.view'] === true || mp['wires.prepare'] === true || mp['wires.signoff'] === true || mp['wires.send'] === true; }
  if (k === 'categories' || k === 'all_txns') { return bossA || mp['bank.classify'] === true; }
  if (k === 'audit') { return bossA || mp['audit.view'] === true; }
  if (k === 'nextrade') { return isSuper || mp['company.nextrade.view'] === true || mp['company.nextrade.manage'] === true; }
  if (k === 'rtm') { return isSuper || mp['company.rtm.view'] === true || mp['company.rtm.manage'] === true; }
  if (k === 'rtm_wires') { return isSuper || ((mp['company.rtm.view'] === true || mp['company.rtm.manage'] === true) && (mp['accounting.view_totals'] === true || mp['company.rtm.wires'] === true) /* v55.83-AEH */ && (mp['bills.view'] === true || mp['bills.manage'] === true)); }
  if (k === 'orders') { return bossA || mp['orders.monitor'] === true || mp['orders.manage'] === true; }
  return true;
}

export function accountingVisibleKeys(ctx) {
  return ACCOUNTING_KEYS.filter(function (k) { return accountingScreenVisible(k, ctx); });
}
