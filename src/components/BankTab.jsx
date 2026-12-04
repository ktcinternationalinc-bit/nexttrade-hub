'use client';
import { useState, useEffect, useCallback } from 'react';
import DuplicateCheckPanel from './DuplicateCheckPanel'; // v55.83-SO
import BankLinkCleanup from './BankLinkCleanup'; // v55.83-ABM — which duplicate bank link holds what; move the kept lines, then remove it
import { fmtET } from '../lib/et-time';
import { getActiveWaveBusiness, setActiveWaveBusiness, scopeIfRegistered } from '../lib/wave-business';
import SiloBanner from './SiloBanner';
import { fetchAllRows } from '../lib/fetch-all-rows';
import { showOldLinkLines } from '../lib/bank-old-link-lines'; // GM 4 Dec — show (never move) lines still on a removed link
import { floorDateFor, labelForWindow } from '../lib/visibility-window';
import { useBankVisibility } from '../lib/use-bank-visibility';
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import StatementImport from './StatementImport'; // v55.83-QC — CSV import when Plaid can't get the history

// These operational projections deliberately omit provider tokens and balances.
const CONNECTION_FIELDS = 'id,institution_id,institution_name,status,last_synced,created_at,wave_business_id,last_sync_status,last_sync_error,initial_backfill_start_date,last_successful_posted_date,last_successful_plaid_sync_at';
const ACCOUNT_FIELDS = 'id,connection_id,business_id,plaid_account_id,name,official_name,mask,type,subtype,iso_currency,is_read_only,updated_at,wave_business_id';
const accountCompany = (account, connection) => account?.wave_business_id || connection?.wave_business_id || null;
const accountIsUnlinked = (account, connection) =>
  !!account.excluded_wave_business_id && account.excluded_wave_business_id === accountCompany(account, connection);

export default function BankTab({ user, supabase, modulePerms, userProfile, onGoToBankReview }) {
  const { canViewBankBalances: seeBankBalances } = useBankVisibility();
  const [connections, setConnections] = useState([]);
  const [archivedConns, setArchivedConns] = useState([]); // GM 4 Dec — removed links, only so their kept lines can be SHOWN (tagged "old link")
  const [plaidAccts, setPlaidAccts] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // v55.83-SG (Max Nov 12 10:09, screenshot: clicked Sync, saw nothing) — the answer was printed at the TOP of the page, far above
  // the button. It is now shown on the bank that was synced, right under the button.
  const [syncConn, setSyncConn] = useState(null);
  const [view, setView] = useState('all'); // all | unmatched | matched
  const [acctFilter, setAcctFilter] = useState('all');
  const [viewRange, setViewRange] = useState('all');
  // v55.83-JT — explicit Plaid BACKFILL window chosen in the Connect flow (and used by Deep re-pull).
  const [backfillWin, setBackfillWin] = useState('90');   // 30/90/180/365/cy/all/custom (days or 'cy'/'all')
  const [backfillCustom, setBackfillCustom] = useState(''); // explicit start date when backfillWin==='custom'
  // v55.83-TT (Max, Nov 17: "when linking accounts you should know the last date in the account and start from that going forward ...
  // there should be a selection to do this or for the period that is requested") — 'continue' (default): the first pull starts at the
  // newest transaction the Hub already has for the same real account (server: hubNewestForConnection, 7-day overlap, duplicates
  // ignored); the window below is used ONLY when the Hub has nothing for that account yet. 'period': pull exactly the chosen period.
  const [connectFrom, setConnectFrom] = useState('continue');
  const [showOtherSilos, setShowOtherSilos] = useState(false); // v55.83-JY — collapse cross-silo connections (admin diagnostics)
  const [siloSel, setSiloSel] = useState(''); // v55.83-KG — Bank-page silo switcher (mirrors the active accounting silo)
  const [visCfg, setVisCfg] = useState({ window: 'all', customDays: null, customFrom: null }); // v55.83-JE admin visibility window
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [bizRegistry, setBizRegistry] = useState([]);
  const [assignSel, setAssignSel] = useState({}); // { connId: wave_business_id }
  const [acctAssignSel, setAcctAssignSel] = useState({}); // v55.83-IV — { plaid_account_id: wave_business_id }
  const [assigning, setAssigning] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [connectBizSel, setConnectBizSel] = useState('');
  const [historyChoice, setHistoryChoice] = useState(null);
  // v55.83-GJ — without bank.view_all_accounts, staff are locked to the silo default account and
  // can't pick "All accounts" or see other silos' connections.
  const isSuperAdmin = !!(userProfile && userProfile.role === 'super_admin');
  // v55.83-TP (Max, Nov 17) — 🔒 PRIVATE accounts: only the super admin sees / changes the mark; the database hides the
  // account's transactions from everyone without "Bank: See private accounts".
  const [privAcc, setPrivAcc] = useState({}); const [privNote, setPrivNote] = useState('');
  // v55.83-TS (Max, Nov 17: "i get a popup but then nothing happens on the screen") — the answer used to land in the banner at the
  // TOP of the page, out of view. It now shows right next to the account's button.
  const [privMsg, setPrivMsg] = useState({});
  const putPrivMsg = (id, m) => { setPrivMsg(function (p) { var n = Object.assign({}, p); n[id] = m; return n; }); };
  const privCall = async (payload) => {
    const { supabase } = await import('../lib/supabase');
    const headers = await bankSessionHeaders(supabase, true);
    const r = await fetch('/api/accounting/private-accounts', { method: 'POST', headers: headers, body: JSON.stringify(payload) });
    return r.json().catch(function () { return { ok: false, error: 'HTTP ' + r.status }; });
  };
  useEffect(function () {
    if (!isSuperAdmin) { return; }
    privCall({ action: 'list' }).then(function (j) { if (j && j.ok) { var m = {}; (j.private || []).forEach(function (id) { m[id] = true; }); setPrivAcc(m); setPrivNote(j.setup_needed ? j.sql_hint : ''); } }).catch(function () {});
  }, [isSuperAdmin]); // eslint-disable-line
  const togglePrivate = (a) => {
    var on = !privAcc[a.plaid_account_id];
    if (!window.confirm(on ? 'Make account ··' + (a.mask || a.plaid_account_id) + ' PRIVATE? Its transactions will be hidden from everyone except you and people you give "Bank: See private accounts".' : 'Make account ··' + (a.mask || a.plaid_account_id) + ' visible to the team again?')) { return; }
    privCall({ action: 'set', plaid_account_id: a.plaid_account_id, private: on }).then(function (j) {
      if (j && j.ok) { setPrivAcc(function (p) { var n = Object.assign({}, p); n[a.plaid_account_id] = on; return n; }); putPrivMsg(a.plaid_account_id, { ok: true, text: on ? '✓ Now private — the team no longer sees its transactions.' : '✓ Visible to the team again.' }); }
      else { putPrivMsg(a.plaid_account_id, { ok: false, text: '⛔ Not changed: ' + ((j && j.error) || 'the server refused.') }); }
    }).catch(function (e) { putPrivMsg(a.plaid_account_id, { ok: false, text: '⛔ Not changed: ' + ((e && e.message) || 'could not reach the server.') }); });
    putPrivMsg(a.plaid_account_id, { ok: true, text: 'saving…' });
  };
  const canViewAllAccounts = isSuperAdmin || !!(modulePerms && modulePerms['bank.view_all_accounts'] === true); /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  const bizLabel = (id) => { if (!id) return 'Unassigned'; const e = bizRegistry.find(b => b.wave_business_id === id); return e ? (e.label || id) : id; };
  const canManageLinks = isSuperAdmin || modulePerms?.['bank.connections'] === true;
  // v55.83-JX — connection-level assign via the service-role route (RLS-proof + schema-safe; the old
  // browser write tried assigned_at/assigned_by columns that don't exist on the live table → "Assign failed").
  const assignConnection = async (conn) => {
    const bizId = assignSel[conn.id];
    if (!bizId) { setError('Choose an accounting silo to assign this bank connection to.'); return; }
    setAssigning(true); setError('');
    try {
      const res = await fetch('/api/accounting/bank-write', { method: 'POST', headers: await bankSessionHeaders(supabase, true), body: JSON.stringify({ action: 'assign_connection_silo', connection_id: conn.id, wave_business_id: bizId, user_id: (userProfile && userProfile.id) || null }) });
      const j = await res.json();
      if (!j || !j.ok) { setError('Assign failed: ' + ((j && j.error) || 'unknown')); }
      else { setNotice('Connection assigned to ' + bizLabel(bizId) + ' — ' + (j.restamped || 0) + ' transaction(s) restamped.'); await loadData(); }
    } catch (e) { console.error('[bank-assign]', e); setError('Assign failed: ' + ((e && e.message) || e)); }
    setAssigning(false);
  };
  const removeBankLink = async (conn, account, hideHistory = false, changeHistory = false) => {
    setAssigning(true);
    setSyncConn(null);
    setError('');
    setNotice('');
    try {
      const headers = await bankSessionHeaders(supabase, true);
      const action = account ? {
        action: changeHistory ? 'unlinked_history_visibility' : 'unlink_account_company', connection_id: conn.id,
        plaid_account_id: account.plaid_account_id,
        wave_business_id: changeHistory ? account.excluded_wave_business_id : accountCompany(account, conn),
        hide_transactions: hideHistory
      } : { action: 'archive_connection', connection_id: conn.id };
      let confirmation;
      while (true) {
        const res = await fetch('/api/accounting/bank-write', {
          method: 'POST', headers,
          body: JSON.stringify({ ...action, confirmation })
        });
        const result = await res.json();
        if (result.ok) {
          setNotice(changeHistory
            ? hideHistory ? 'Past transactions hidden from RTM Transactions and its totals.' : 'Past transactions restored to RTM Transactions and its totals.'
            : account
            ? 'Account removed from ' + bizLabel(action.wave_business_id) + (hideHistory ? '. Past transactions are hidden from RTM Transactions and its totals.' : '. Its accounting history was kept.')
            : 'Bank link deleted. Its accounting history was kept.');
          await loadData();
          return;
        }
        if (!result.confirmation) throw new Error(result.error || 'Could not check the bank link.');
        const bank = result.institution_name || 'this bank';
        const companies = result.companies.map(bizLabel).join(', ');
        const warning = result.has_activity
          ? 'Warning: This link has categorized, matched, or otherwise reviewed transactions.\n\n'
          : result.activity_check_limited ? 'Warning: Your permissions limit which accounting activity can be checked before removal.\n\n' : '';
        const changed = confirmation ? 'The link changed since your last confirmation.\n\n' : '';
        const historyEffect = hideHistory
          ? 'Past transactions will be hidden from RTM Transactions and its totals. Categories and matches stay on file.'
          : 'Existing transactions, categories, and matches stay on file.';
        const prompt = changeHistory
          ? (hideHistory ? 'Hide' : 'Show') + ' past transactions for ' + bank + (result.mask ? ' ··' + result.mask : ' account') +
            ' in RTM?\n\n' + warning + (hideHistory ? historyEffect : 'Past transactions will return to RTM Transactions and its totals.')
          : account
          ? 'Remove ' + bank + (result.mask ? ' ··' + result.mask : ' account') + ' from ' + companies + '?\n\n' + warning +
            'Future imports for this account into ' + companies + ' will stop. ' + historyEffect + ' Links in other companies stay connected.'
          : 'Delete the ' + bank + ' bank link?\n\n' + warning +
            'This removes the entire link for ' + companies + ' and stops future imports through it. Existing transactions, categories, and matches stay on file.';
        if (!window.confirm(changed + prompt)) return;
        confirmation = result.confirmation;
      }
    } catch (e) {
      setError('Could not remove bank ' + (account ? 'account. ' : 'link. ') + (e.message || e));
    } finally {
      setAssigning(false);
    }
  };
  const deleteLinkButton = (conn) => canManageLinks && (
    <button type="button" onClick={() => removeBankLink(conn)} disabled={assigning || syncing}
      className="px-2 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold disabled:opacity-50">
      Delete bank link
    </button>
  );
  const unlinkAccountButton = (account, conn) => canManageLinks && accountCompany(account, conn) && (
    <button type="button" onClick={() => accountCompany(account, conn) === 'RTM_BOOKS'
      ? setHistoryChoice({ conn, account }) : removeBankLink(conn, account)} disabled={assigning || syncing}
      aria-label={'Remove ' + (account.mask ? 'account ending in ' + account.mask : account.name || 'account') + ' from ' + bizLabel(accountCompany(account, conn))}
      className="px-2 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold disabled:opacity-50">
      Remove from {bizLabel(accountCompany(account, conn))}
    </button>
  );
  // v55.83-IV — ACCOUNT-LEVEL assignment + repair via the service-role route (RLS-proof). Sets the
  // per-account silo AND restamps existing transactions for that account so 6338/6353 land correctly.
  const assignAccount = async (a) => {
    const bizId = acctAssignSel[a.plaid_account_id] || a.wave_business_id;
    if (!bizId) { setError('Choose a silo for this account.'); return; }
    setAssigning(true); setError('');
    try {
      const res = await fetch('/api/accounting/bank-write', { method: 'POST', headers: await bankSessionHeaders(supabase, true), body: JSON.stringify({ action: 'assign_account_silo', plaid_account_id: a.plaid_account_id, wave_business_id: bizId, user_id: (userProfile && userProfile.id) || null }) });
      const j = await res.json();
      if (!j || !j.ok) { setError('Account assign failed: ' + ((j && j.error) || 'unknown')); }
      else { setNotice('Account ··' + (a.mask || a.plaid_account_id) + ' assigned to ' + bizLabel(bizId) + ' — ' + (j.restamped || 0) + ' transaction(s) restamped.'); await loadData(); }
    } catch (e) { setError('Account assign failed: ' + ((e && e.message) || e)); }
    setAssigning(false);
  };
  useEffect(() => { fetchAllRows('wave_business_registry', '*').then((r) => setBizRegistry((r && r.data) || [])).catch(() => {}); }, []);
  // v55.83-BU — know which Plaid environment is live (sandbox vs production) and
  // whether the keys are configured, so the UI tells the truth instead of a
  // hardcoded "Sandbox mode" label.
  const [plaidEnv, setPlaidEnv] = useState('');
  const [plaidStatus, setPlaidStatus] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/plaid/env').then((r) => r.json()).then((d) => {
      if (!alive) return;
      setPlaidStatus(d);
      if (d && d.env) setPlaidEnv(d.env);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Load connections and transactions from Supabase
  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: conns } = await supabase.from('bank_connections').select(CONNECTION_FIELDS).order('created_at', { ascending: false });
      // v55.83-JX — hide archived/duplicate connections from the active list.
      setConnections((conns || []).filter(c => c.status !== 'archived'));
      setArchivedConns((conns || []).filter(c => c.status === 'archived'));
      try {
        const unlinkFields = ACCOUNT_FIELDS + ',excluded_wave_business_id';
        let pa = await supabase.from('plaid_accounts').select(unlinkFields + ',hide_unlinked_transactions');
        if (pa.error?.code === '42703') pa = await supabase.from('plaid_accounts').select(unlinkFields);
        setPlaidAccts(pa.data || []);
      } catch (ePA) { setPlaidAccts([]); }

      // v55.83-IS (Codex FAIL) — scope by the active silo at the QUERY before the 500 limit, so a
      // silo's freshly-synced rows can't be truncated out by other silos' transactions.
      const _activeBizScope = getActiveWaveBusiness();
      // v55.83-IT (Codex FAIL) — order by posted_date (canonical date) to match Bank Review, so the
      // same silo/account shows the same newest transaction on both screens.
      // v55.83-JE — admin history-visibility window: clamp non-super-admins to the org policy.
      let _visFloor = null;
      try {
        const _vr = await fetch('/api/admin/visibility').then(r => r.json()).catch(() => null);
        if (_vr && _vr.value) { setVisCfg(_vr.value); _visFloor = floorDateFor({ window: _vr.value.window, customDays: _vr.value.customDays, customFrom: _vr.value.customFrom, isSuperAdmin }, new Date()); }
      } catch (eVis) {}
      const txns = [];
      for (let offset = 0; ; offset += 500) {
        let _txq = supabase.from('bank_transactions').select('*').order('posted_date', { ascending: false, nullsFirst: false }).order('id');
        if (_activeBizScope) { _txq = _txq.eq('wave_business_id', _activeBizScope); }
        if (_visFloor) { _txq = _txq.gte('posted_date', _visFloor); }
        const page = await (_activeBizScope === 'RTM_BOOKS' ? _txq.range(offset, offset + 499) : _txq.limit(500));
        if (page.error) throw page.error;
        const rows = page.data || [];
        txns.push(...rows);
        if (_activeBizScope !== 'RTM_BOOKS' || rows.length < 500) break;
      }
      setTransactions(scopeIfRegistered(txns || [], getActiveWaveBusiness(), bizRegistry, true));
      // v55.83-GG — auto-select this silo's default bank account (only while the filter is still
      // "all", so it never overrides a manual choice). Mirrors Bank Review's auto-load.
      try {
        const activeBizB = getActiveWaveBusiness();
        if (activeBizB) {
          const { data: bsRows } = await supabase.from('wave_business_settings').select('default_plaid_account_id').eq('wave_business_id', activeBizB);
          const defAcctB = (bsRows && bsRows[0] && bsRows[0].default_plaid_account_id) || null;
          const scopedB = scopeIfRegistered(txns || [], activeBizB, bizRegistry, true);
          var firstAcctB = null;
          for (var fi = 0; fi < scopedB.length; fi++) { if (scopedB[fi].account_id) { firstAcctB = scopedB[fi].account_id; break; } }
          var defOk = defAcctB && scopedB.some(t => t.account_id === defAcctB);
          // v55.83-GJ — prefer the silo default; users without view-all can't sit on "All accounts"
          // (fall back to the default, else the first silo account).
          setAcctFilter(function (cur) {
            if (cur !== 'all') return cur;
            if (defOk) return defAcctB;
            if (!canViewAllAccounts && firstAcctB) return firstAcctB;
            return cur;
          });
        }
      } catch (eDefB) {}

      const { data: invs } = await supabase.from('invoices').select('*').order('date', { ascending: false }).limit(200);
      setInvoices(invs || []);
    } catch (e) { console.error(e); setError('Could not load the bank transactions. Try again.'); }
    setLoading(false);
  }, [supabase, bizRegistry]);

  // v55.83-GI — re-runs when bizRegistry loads, so the first scope isn't computed against an empty
  // registry (which would briefly show all silos' transactions).
  useEffect(() => { loadData(); }, [loadData]);

  // v55.83-KG (Max — "where is the toggle to go from one silo to the next") — keep the page-level silo
  // switcher in sync with the active accounting silo, and switching it re-scopes the whole Bank page.
  useEffect(() => {
    const company = getActiveWaveBusiness() || '';
    setSiloSel(company);
    if (company === 'RTM_BOOKS') setBackfillWin('all');
  }, []);
  function switchSilo(id) {
    setActiveWaveBusiness(id || '');
    setSiloSel(id || '');
    setBackfillWin(id === 'RTM_BOOKS' ? 'all' : '90');
    try { if (typeof window !== 'undefined') window.dispatchEvent(new Event('wave-business-changed')); } catch (e) {}
    setShowOtherSilos(false);
    loadData();
  }

  // v55.83-JT — resolve the explicit backfill start date from the chosen window (used by connect +
  // Deep re-pull). Options: N days, 'cy' (Jan 1 this year), 'all' (~2yr Plaid default), 'custom' (date).
  const backfillStartDate = () => {
    if (backfillWin === 'all') return new Date(Date.now() - 730 * 86400000).toISOString().split('T')[0];
    if (backfillWin === 'cy') return new Date().getFullYear() + '-01-01';
    if (backfillWin === 'custom') return backfillCustom || new Date(Date.now() - 90 * 86400000).toISOString().split('T')[0];
    const days = parseInt(backfillWin, 10) || 90;
    return new Date(Date.now() - days * 86400000).toISOString().split('T')[0];
  };
  const backfillLabel = () => {
    if (backfillWin === 'all') return 'all available (~2 years)';
    if (backfillWin === 'cy') return 'current year';
    if (backfillWin === 'custom') return backfillCustom ? ('since ' + backfillCustom) : 'custom';
    const m = { '30': '1 month', '90': '3 months', '180': '6 months', '365': '1 year' };
    return m[backfillWin] || (backfillWin + ' days');
  };

  // Connect bank via Plaid Link
  const connectBank = async (chosenBiz) => {
    setError('');
    if (!chosenBiz) { setError('Choose which accounting silo this bank connection belongs to before connecting.'); return; }
    try {
      const linkRes = await fetch('/api/plaid/link', {
        method: 'POST',
        headers: await bankSessionHeaders(supabase, true),
        body: JSON.stringify({ user_id: user?.id || 'default' }),
      });
      const linkData = await linkRes.json();
      if (linkData.error) { setError(linkData.error); return; }
      const linkEnv = linkData.env || plaidEnv || 'sandbox';
      if (linkData.env) setPlaidEnv(linkData.env);

      // Load Plaid Link script dynamically
      if (!window.Plaid) {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
          s.onload = resolve;
          s.onerror = reject;
          document.head.appendChild(s);
        });
      }

      const handler = window.Plaid.create({
        token: linkData.link_token,
        onSuccess: async (public_token, metadata) => {
          try {
          // v55.83-JT — pass the admin's EXPLICIT backfill start date (chosen in the Connect modal) so
          // first connect / re-link pulls history back to here (bank_connections.initial_backfill_start_date).
          const _bfStart = backfillStartDate();
          const exRes = await fetch('/api/plaid/exchange', {
            method: 'POST',
            headers: await bankSessionHeaders(supabase, true),
            body: JSON.stringify({ public_token, metadata, wave_business_id: chosenBiz || null, initial_backfill_start_date: _bfStart }),
          });
          const exData = await exRes.json();
          if (exData.error) { setError(exData.error); return; }
          // v55.83-JT/JY — surface a backfill-date-not-saved OR account-not-assigned problem immediately.
          if (exData.backfill_saved === false && _bfStart) {
            setNotice('Bank connected, but the backfill start date (' + _bfStart + ') could not be saved — run sql/v55-83-JR-plaid-incremental-sync.sql, then use “Re-pull history” to backfill.');
          } else if (exData.accounts_assigned === false) {
            setError('Bank connected, but its accounts could not be auto-assigned to ' + bizLabel(chosenBiz) + (exData.account_assignment_error ? (' (' + exData.account_assignment_error + ')') : '') + '. Use “Move account to silo & repair” on each account below to assign them.');
          }
          await loadData();
          // Auto-sync after connecting: a first connect should pull the full chosen backfill window.
          // TT — 'continue' sends NO start date, so the server starts from the last date already in the Hub (or, for an account
          // the Hub has never seen, from the window saved at connect). 'period' pulls exactly the requested period.
          if (exData.connection?.id) await syncTransactions(exData.connection.id, 0, connectFrom === 'period');
          } catch (exchangeError) {
            setError(exchangeError && exchangeError.message || 'The bank connection could not be completed. Sign in and try again.');
          }
        },
        onExit: (err, metadata) => {
          // v55.83-BU — surface the REAL reason. Plaid's onExit gives an error
          // object (error_code / error_message / display_message) and metadata
          // (status, institution, request_id). Log it all, then show a clear,
          // sandbox-aware message instead of a blanket "Connection cancelled".
          try { console.log('[plaid] Link exit', { error: err, metadata: metadata }); } catch (e2) {}
          const status = metadata && metadata.status ? metadata.status : '';
          const inst = metadata && metadata.institution && metadata.institution.name ? metadata.institution.name : '';
          const reqId = metadata && metadata.request_id ? metadata.request_id : '';
          if (err && (err.error_code || err.error_message || err.display_message)) {
            const parts = [];
            if (err.display_message || err.error_message) parts.push(err.display_message || err.error_message);
            if (err.error_code) parts.push('(' + err.error_code + ')');
            if (inst) parts.push('· ' + inst);
            if (reqId) parts.push('· ref ' + reqId);
            let m = 'Plaid could not connect: ' + parts.join(' ');
            if (linkEnv === 'sandbox') m += ' — Sandbox only accepts Plaid test logins (user_good / pass_good); a real bank will not work here.';
            setError(m);
          } else {
            // Clean exit — user closed the window before finishing.
            let m = 'You closed the Plaid window before finishing — nothing was connected.';
            if (linkEnv === 'sandbox') m += ' This Hub is in Sandbox mode: pick any bank, then log in with user_good / pass_good. Real banks need Production keys.';
            if (status) m += ' [' + status + ']';
            setError(m);
          }
        },
      });
      handler.open();
    } catch (e) { setError(e.message); }
  };

  // Sync transactions from Plaid
  const syncTransactions = async (connId, attempt, deepPull) => {
    attempt = attempt || 0;
    setSyncing(true); setSyncConn(connId);
    setError('');
    setNotice('');
    try {
      // v55.83-JR — normal Sync is INCREMENTAL: send NO start_date so the server pulls FORWARD from the
      // connection's last successful posted date (with a 7-day overlap) and pages past 500. The screen's
      // visibility/date window no longer controls ingestion. A "deep re-pull" explicitly backfills from
      // the SYNC PULL window (used to recover history or fill a gap).
      const body = { connection_id: connId };
      if (deepPull) {
        body.start_date = backfillStartDate();
        body.end_date = new Date().toISOString().split('T')[0];
      }
      const res = await fetch('/api/plaid/transactions', {
        method: 'POST',
        headers: await bankSessionHeaders(supabase, true),
        body: JSON.stringify(body),
      });
      let data;
      try { data = await res.json(); }
      catch (eJson) { data = { error: 'the server did not answer properly (HTTP ' + res.status + ')' + (res.status === 504 ? ' — it ran out of time' : '') + '. Try again; if it repeats, tell the admin' }; }
      if (data.pending) {
        // First-connect: Plaid is still preparing history. Soft message + auto-retry.
        setSyncing(false);
        if (attempt < 3) {
          setNotice((data.message || 'Plaid is still preparing your transactions.') + ' Retrying automatically… (' + (attempt + 1) + '/3)');
          setTimeout(() => { syncTransactions(connId, attempt + 1, deepPull); }, 15000); // TT (Codex QA 17 Nov) — the retry keeps the chosen period
        } else {
          setNotice('Plaid is still preparing your transactions. This can take a few minutes on the first connection — click Sync again shortly.');
        }
        return;
      }
      if (data.error) {
        // v55.83-JO — a Plaid re-auth requirement is the usual reason a connection silently stops
        // pulling (stuck on an old date). Make it explicit + actionable instead of a generic error.
        if (data.needs_relink) {
          setError('⚠ This bank needs to be re-connected to Plaid before it will sync again (Plaid: ' + data.error + '). Click "+ Connect Bank" and re-authenticate this bank — your existing transactions and matches are kept. Until then it will stay frozen on the last successful sync date.');
        } else {
          setError('Sync failed (Plaid: ' + data.error + ').');
        }
        setSyncing(false); return;
      }
      await loadData();
      // v55.83-IR — never leave sync silent. Report exactly what Plaid returned so "nothing happened"
      // becomes actionable (0 new, scoped to another silo, or widen the date range).
      // v55.83-JR — report the incremental window, page count, and newest posted date so "stale" is
      // diagnosable at a glance.
      var procN = Number(data.synced) || 0;
      var totalN = (data.total != null) ? Number(data.total) : null;
      var win = data.window || {};
      var msg = '✅ Sync done — ' + procN + ' transaction(s) processed' + (totalN != null ? (' (Plaid total in window: ' + totalN + ')') : '') + (data.pages > 1 ? (' across ' + data.pages + ' pages') : '') + '.';
      // v55.83-ABL (Max, 3 Dec: "why isn't the sync new transactions working anymore") — say how many lines are NEW, and when the bank last delivered
      if (data.new_lines != null) { msg += Number(data.new_lines) > 0 ? (' 🆕 ' + data.new_lines + ' new line(s) added.') : ' Nothing new from the bank — every line it sent was already on the Hub.'; }
      var bfresh = data.bank_freshness || null;
      if (bfresh && bfresh.last_update_text) { msg += ' The bank last delivered: ' + bfresh.last_update_text + '.'; }
      if (bfresh && bfresh.note) { msg += ' ⚠ ' + bfresh.note; }
      if (Number(data.refused) > 0) { msg += ' ⚠ ' + data.refused + ' line(s) were refused by the database and left out (' + (((data.refused_lines || [])[0] || {}).reason || 'no reason given') + '). Everything else was saved; they are asked for again on the next sync.'; }
      if (win.start) { msg += ' Pulled ' + (win.incremental ? 'forward from ' : 'from ') + win.start + ' → ' + (win.end || 'today') + '.'; }
      if (data.continued_from) { msg += ' Continued from the last transaction already on the Hub (' + data.continued_from + ') — the full history was NOT pulled again. Use “Re-pull history” only if you want it all.'; }
      if (data.newest_posted_date) { msg += ' Newest posted: ' + data.newest_posted_date + '.'; }
      // v55.83-TU — what happened to the pending lines
      var ps = data.pending_settled || null;
      if (ps && (ps.posted_replaced || ps.dropped || ps.needs_person)) {
        msg += ' Pending lines: ' + (ps.posted_replaced ? ps.posted_replaced + ' posted (replaced by the final line' + (ps.carried ? ', category kept' : '') + ')' : '') +
          (ps.dropped ? (ps.posted_replaced ? ', ' : '') + ps.dropped + ' no longer listed by the bank (filed away, restorable)' : '') +
          (ps.needs_person ? ((ps.posted_replaced || ps.dropped) ? ', ' : '') + ps.needs_person + ' carry a match — check them in Bank Review' : '') + '.';
      }
      if (data.rules_filled > 0) { msg += ' Category rules filled ' + data.rules_filled + ' line(s).'; } // v55.83-UG
      if (ps && ps.needs_sql) { msg += ' ⚠ Pending lines were NOT settled (nothing changed): ' + (ps.sql_hint || 'a database step is missing.'); }
      if (data.settlement_warning && !(ps && ps.needs_sql)) { msg += ' Warning: ' + data.settlement_warning; }
      if (data.settlement_warning) { msg = msg.replace('✅ Sync done', 'Bank pull complete - reconciliation needs attention'); }
      // v55.83-SU — the duplicate check ran by itself
      if (Number(data.duplicates_removed) > 0) { msg += ' 🧹 ' + data.duplicates_removed + ' line(s) that arrived a second time through another connection of the same account were removed automatically (kept on file — “Check for duplicates” → removed list → Restore).'; }
      if (Number(data.duplicates_to_review) > 0) { msg += ' 🔍 ' + data.duplicates_to_review + ' possible duplicate(s) need a person — press “Check for duplicates”.'; }
      if (Number(data.manual_deduped) > 0) { msg += ' 🚩 ' + data.manual_deduped + ' duplicate(s) already on the Hub (CSV import or the earlier bank link) — ignored, nothing doubled.'; }
      // v55.83-QB (Max, Nov 7 11:40: "where is the rest of the history... something
      // is not right") — a DEEP re-pull that comes back with Plaid total 0 for the
      // whole window is NOT "no recent activity": right after a connect/reconnect
      // Plaid is still building the bank's 2-year history in the background.
      if (procN === 0 && totalN === 0 && win.start && win.incremental === false) {
        msg += ' ⏳ Plaid reported ZERO transactions for this ENTIRE window — after a connect/reconnect, Plaid builds the 2-year history in the background (usually minutes, up to ~an hour for some banks). Wait a bit and click “Re-pull history” again. If a duplicate-link warning shows above, Archive duplicate first — your earlier transactions live on the other link and nothing is lost.';
      } else if (procN === 0) { msg += ' No new transactions since the last sync — this account may have no recent activity (use “Deep re-pull history” to backfill older history).'; }
      // v55.83-JT — if the incremental markers didn't persist (JR SQL not run), warn LOUDLY: the next
      // sync would silently fall back to the legacy 30-day window (the stale/gap class we're fixing).
      if (data.markers_persisted === false) { msg += ' ⚠ Incremental markers could NOT be saved (run sql/v55-83-JR-plaid-incremental-sync.sql) — until then each sync falls back to ~30 days and can miss older gaps.'; }
      setNotice(msg);
    } catch (e) { setError(e.message); }
    setSyncing(false);
  };

  // v55.83-GU/GX — in-tab quick-match REMOVED. The old /api/plaid/match route only
  // stamped bank_transactions.matched_invoice_id; it never created payment_matches /
  // accounting_invoice_payments, never recomputed balances, never queued Wave — it
  // silently corrupted the books. The Match button now just routes the user (via a
  // notice) to Accounting → Bank Review & Matching, the accounting-safe flow. The old
  // match modal + matchToInvoice/matchableInvoices/searchInv/matchingTxn scaffolding
  // were deleted in GZ so nobody can wire them back to the dead route.

  // v55.83-GV — DISABLED. The old /api/plaid/match DELETE only cleared
  // bank_transactions.matched_invoice_id; it never voided
  // accounting_invoice_payments or payment_matches, never recomputed invoice
  // balances, never wrote audit, never reversed a Wave payment. Unmatching a
  // posted payment here would corrupt the books. Unmatch now lives only in
  // Accounting → Bank Review & Matching (accounting-safe reversal).
  const unmatch = async () => {
    setError('');
    setNotice('To unmatch a transaction, go to Accounting → Bank Review & Matching. Unmatching here was disabled because it did not reverse the posted payment, balances, or Wave sync.');
  };

  // Filter transactions: matched/unmatched view + selected account + display date range.
  const rangeCutoff = (function () {
    if (viewRange === 'all') return null;
    const d = new Date();
    d.setDate(d.getDate() - (parseInt(viewRange) || 0));
    return d;
  })();
  // Account + display-range scope (NOT matched/unmatched) — counts, cards, and tab badges
  // all derive from this so the whole screen reflects the selected account and date window.
  // v55.83-KH — exclude transactions that belong to an ARCHIVED (duplicate) connection so archiving a
  // duplicate bank link actually removes its re-imported rows from the list, counts and totals (no
  // double-count). Legacy rows with no connection_id are kept.
  const activeConnIds = {}; connections.forEach(c => { activeConnIds[c.id] = true; });
  // v55.83-KK (Codex: ONE LINE PER REAL ACCOUNT, not per bank) — canonical account identity is
  // (institution + mask). When you reconnect a bank, Plaid issues a new link with NEW account ids and
  // re-pulls the history; the OLD link's same-mask account is a stale ALIAS. The NEWEST link's instance
  // of each (institution+mask) is canonical; older aliases are superseded (hidden + their txns excluded).
  // A connection is only FULLY superseded when ALL its accounts are aliases of a newer link — so a
  // genuinely DIFFERENT account in an older link is never hidden (the KI/KH institution-level risk).
  const connById = {}; connections.forEach(c => { connById[c.id] = c; });
  const instOf = (c) => (c && (c.institution_id || c.institution_name || c.id)) || '?';
  const acctKey = (a) => JSON.stringify([accountCompany(a, connById[a.connection_id]), instOf(connById[a.connection_id]), a.mask || a.plaid_account_id]);
  const excludedAccountIds = new Set(plaidAccts.filter(a => accountIsUnlinked(a, connById[a.connection_id])).map(a => a.plaid_account_id));
  const keptRtmAccountIds = new Set(plaidAccts.filter(a =>
    siloSel === 'RTM_BOOKS' && a.excluded_wave_business_id === siloSel && !a.hide_unlinked_transactions
  ).map(a => a.plaid_account_id));
  const hiddenRtmAccountIds = new Set(plaidAccts.filter(a =>
    siloSel === 'RTM_BOOKS' && a.excluded_wave_business_id === siloSel && a.hide_unlinked_transactions
  ).map(a => a.plaid_account_id));
  const linkedAccounts = plaidAccts.filter(a => !excludedAccountIds.has(a.plaid_account_id));
  const canonicalByKey = {}; const supersededAcctIds = {}; const aliasIdsByKey = {};
  linkedAccounts.filter(a => activeConnIds[a.connection_id]).sort((a, b) => (((connById[b.connection_id] || {}).last_synced || '') < ((connById[a.connection_id] || {}).last_synced || '') ? -1 : 1)).forEach(a => {
    const k = acctKey(a);
    if (!aliasIdsByKey[k]) { aliasIdsByKey[k] = []; }
    aliasIdsByKey[k].push(a.plaid_account_id);
    if (canonicalByKey[k]) { supersededAcctIds[a.plaid_account_id] = true; } else { canonicalByKey[k] = a.plaid_account_id; }
  });
  const connHasCanonical = {}; linkedAccounts.forEach(a => { if (!supersededAcctIds[a.plaid_account_id]) { connHasCanonical[a.connection_id] = true; } });
  const supersededConnIds = {}; connections.forEach(c => { const has = linkedAccounts.some(a => a.connection_id === c.id); if (has && !connHasCanonical[c.id]) { supersededConnIds[c.id] = true; } });
  // newest posted date across ALL aliases of a real account (so the canonical row tells the true freshness).
  const newestForKey = (k) => { let nd = ''; const ids = aliasIdsByKey[k] || []; transactions.forEach(t => { if (ids.indexOf(t.account_id) >= 0) { const d = String(t.posted_date || t.date || '').slice(0, 10); if (d > nd) { nd = d; } } }); return nd; };
  // if the user had a now-superseded (old alias) OR archived-connection account selected, fall back to All
  // so they see the fresh data (v55.83-KM — an archived link's account must never stay selected/listed).
  const effAcctFilter = (function () {
    if (acctFilter === 'all') { return 'all'; }
    if (keptRtmAccountIds.has(acctFilter)) { return acctFilter; }
    if (supersededAcctIds[acctFilter]) { return 'all'; }
    if (excludedAccountIds.has(acctFilter) || hiddenRtmAccountIds.has(acctFilter)) { return 'all'; }
    var _a = null; plaidAccts.forEach(function (x) { if (x.plaid_account_id === acctFilter) { _a = x; } });
    if (_a && _a.connection_id && !activeConnIds[_a.connection_id]) { return 'all'; } // belongs to an archived link
    return acctFilter;
  })();
  // v55.83-KL (Codex money-truth) — RECONCILE alias transactions instead of blindly excluding them. A
  // relink re-pulls the same history under new ids; those are true DUPLICATES (drop). But an old link may
  // hold a transaction the fresh link did NOT return — that one is UNIQUE and must NOT be silently lost.
  // Rule: a superseded-alias txn is dropped ONLY if it's an unmatched, same-fingerprint duplicate of a
  // CANONICAL-account txn. Unique or matched alias txns are KEPT and re-stamped onto the canonical account
  // so the single account row + totals stay complete and consistent. Counts are surfaced (never silent).
  const acctById = {}; plaidAccts.forEach(a => { if (a && a.plaid_account_id) { acctById[a.plaid_account_id] = a; } });
  const canonAcctOf = (aid) => { const a = acctById[aid]; if (!a) { return aid; } return canonicalByKey[acctKey(a)] || aid; };
  const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
  const txnFp = (t) => String(t.posted_date || t.date || '').slice(0, 10) + '|' + Math.round(Number(t.amount || 0) * 100) + '|' + normName(t.name);
  const canonFp = {}; transactions.forEach(t => { if (t.account_id && !supersededAcctIds[t.account_id]) { canonFp[txnFp(t)] = true; } });
  let reconHiddenDup = 0; let reconKeptUnique = 0; let reconKeptMatched = 0;
  // GM 4 Dec (Max: "more data shown, not less") — lines that still sit on a REMOVED (archived) bank link
  // used to vanish from this screen although every report (P&L, cash P&L, tax view, Bank Review) already
  // counts them (they are read by company, not by link). Show them, tagged "old link", under the matching
  // live account when there is one. DISPLAY ONLY: nothing is moved, re-stamped or changed in the data.
  // Same rule as KL: an untouched line that is a same-fingerprint copy of a live-link line is a re-pulled
  // duplicate and stays hidden; a line already marked duplicate stays hidden (it never counts anyway).
  const archivedConnById = {}; archivedConns.forEach(c => { archivedConnById[c.id] = c; });
  const liveAcctByKey = {};
  linkedAccounts.forEach(a => { if (activeConnIds[a.connection_id] && !supersededAcctIds[a.plaid_account_id]) { liveAcctByKey[acctKey(a)] = a.plaid_account_id; } });
  const oldAcctKey = (a) => JSON.stringify([accountCompany(a, archivedConnById[a.connection_id]), instOf(archivedConnById[a.connection_id]), a.mask || a.plaid_account_id]);
  const liveFp = {}; transactions.forEach(t => { if (t.connection_id && activeConnIds[t.connection_id] && t.review_status !== 'duplicate') { liveFp[txnFp(t)] = true; } });
  const oldLinkView = showOldLinkLines(siloSel === 'RTM_BOOKS'
    ? transactions.filter(t => t.wave_business_id === siloSel && !hiddenRtmAccountIds.has(t.account_id))
    : transactions, {
    archivedConnIds: archivedConnById,
    keepAsIs: (t) => keptRtmAccountIds.has(t.account_id) || excludedAccountIds.has(t.account_id), // the existing rules decide these
    liveFp: liveFp,
    fp: txnFp,
    liveAccountFor: (t) => { const oa = acctById[t.account_id]; return oa ? (liveAcctByKey[oldAcctKey(oa)] || null) : null; },
  });
  const oldLinkShown = oldLinkView.shown; const oldLinkWithWork = oldLinkView.withWork;
  const oldLinkCopiesHidden = oldLinkView.copiesHidden; const oldLinkDupHidden = oldLinkView.dupHidden;
  const bankRows = oldLinkView.rows;
  const reconciledTxns = bankRows.map(t => {
    if (!t.account_id || !supersededAcctIds[t.account_id]) { return t; }
    var dup = !!canonFp[txnFp(t)];
    if (dup && !t.matched_invoice_id) { reconHiddenDup++; return null; } // clean re-pulled duplicate → drop
    if (t.matched_invoice_id) { reconKeptMatched++; } else { reconKeptUnique++; }
    return Object.assign({}, t, { account_id: canonAcctOf(t.account_id) }); // keep; show under the canonical account
  }).filter(Boolean);
  const reconKeptOld = reconKeptUnique + reconKeptMatched;
  const scopedTxns = reconciledTxns.filter(t => {
    if (siloSel === 'RTM_BOOKS') {
      if (t.wave_business_id !== 'RTM_BOOKS') return false;
      if (excludedAccountIds.has(t.account_id) && !keptRtmAccountIds.has(t.account_id)) return false;
      if (!t._oldLink && t.connection_id && !activeConnIds[t.connection_id] && !keptRtmAccountIds.has(t.account_id)) return false;
    } else {
      if (excludedAccountIds.has(t.account_id)) return false;
      if (!t._oldLink) { // GM 4 Dec — a kept line on a removed link is shown, tagged; copies and marked duplicates stay out
        if (t.connection_id && !activeConnIds[t.connection_id]) return false;
      }
    }
    if (effAcctFilter !== 'all' && t.account_id !== effAcctFilter) return false;
    if (rangeCutoff) {
      const td = t.date ? new Date(t.date) : null;
      if (!td || td < rangeCutoff) return false;
    }
    return true;
  });
  const filtered = scopedTxns.filter(t => {
    if (view === 'matched') return t.matched_invoice_id;
    if (view === 'unmatched') return !t.matched_invoice_id;
    if (view === 'oldlink') return !!t._oldLink;
    return true;
  });
  const oldLinkInScope = scopedTxns.filter(t => t._oldLink).length;

  // v55.83-XT — pending lines and marked duplicate copies never count in these totals (they still show in the list, labelled)
  const countedTxns = scopedTxns.filter(t => t.pending !== true && t.review_status !== 'duplicate');
  const matchedCount = countedTxns.filter(t => t.matched_invoice_id).length;
  const unmatchedCount = countedTxns.filter(t => !t.matched_invoice_id).length;
  const totalIn = seeBankBalances ? countedTxns.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0) : null;
  const totalOut = seeBankBalances ? countedTxns.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0) : null;

  const fmtMoney = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Math.abs(n || 0));
  const unlinkedRtmAccounts = getActiveWaveBusiness() === 'RTM_BOOKS' && canManageLinks
    ? plaidAccts.filter(a => a.excluded_wave_business_id === 'RTM_BOOKS') : [];
  const viewAccountHistory = (accountId) => {
    setAcctFilter(accountId);
    setView('all');
    setViewRange('all');
    requestAnimationFrame(() => document.getElementById('bank-transaction-filters')?.scrollIntoView({ block: 'start' }));
  };

  return (
    <div>
      <h2 className="text-xl font-extrabold mb-3">🏦 Bank / البنك</h2>
      {historyChoice && (
        <div className="fixed inset-0 z-[210] bg-black/60 flex items-start justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="unlink-history-title" className="max-w-md w-full bg-white text-slate-900 rounded-xl p-4 shadow-xl">
            <h3 id="unlink-history-title" className="font-bold">Remove {historyChoice.account.mask ? '••' + historyChoice.account.mask : historyChoice.account.name || 'account'} from RTM</h3>
            <p className="text-sm mt-2">Choose whether past transactions should appear in RTM Transactions and its totals. You can change this later.</p>
            <div className="flex flex-wrap gap-2 mt-4">
              {[false, true].map(hide => (
                <button key={String(hide)} type="button" className="border rounded px-3 py-1.5 text-sm font-semibold"
                  onClick={() => { setHistoryChoice(null); removeBankLink(historyChoice.conn, historyChoice.account, hide); }}>
                  {hide ? 'Hide past transactions' : 'Keep past transactions'}
                </button>
              ))}
              <button type="button" className="px-2 text-sm underline" onClick={() => setHistoryChoice(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {unlinkedRtmAccounts.length > 0 && (
        <details className="mb-3 rounded-lg border border-slate-200 bg-white p-3 text-slate-900">
          <summary className="cursor-pointer text-sm font-bold">Unlinked RTM accounts ({unlinkedRtmAccounts.length})</summary>
          {unlinkedRtmAccounts.map(a => (
            <div key={a.plaid_account_id} className="mt-2 flex flex-wrap gap-2 items-center justify-between text-sm">
              <span>{a.name || a.official_name || 'Bank account'}{a.mask ? ' ••' + a.mask : ''} · {a.hide_unlinked_transactions ? 'Past transactions hidden' : 'Past transactions kept'}</span>
              <div className="flex flex-wrap gap-2">
                {!a.hide_unlinked_transactions && <button type="button" className="rounded border px-2 py-1" onClick={() => viewAccountHistory(a.plaid_account_id)}>View history</button>}
                <button type="button" disabled={assigning || syncing} className="border rounded px-2 py-1 disabled:opacity-50"
                  onClick={() => removeBankLink({ id: a.connection_id }, a, !a.hide_unlinked_transactions, true)}>
                  {a.hide_unlinked_transactions ? 'Show past transactions' : 'Hide past transactions'}
                </button>
              </div>
            </div>
          ))}
        </details>
      )}

      {connectModalOpen && (
        <div className="fixed inset-0 z-[210] bg-black/70 backdrop-blur-sm flex items-start justify-center" style={{ padding: 16 }} onClick={function () { setConnectModalOpen(false); }}>
          <div className="bg-white rounded-2xl shadow-2xl" onClick={function (e) { e.stopPropagation(); }} style={{ maxWidth: 480, width: '100%' }}>
            <div className="rounded-t-2xl flex justify-between items-center" style={{ background: '#1d4ed8', padding: '14px 20px' }}>
              <div className="text-base font-extrabold text-white">Which accounting silo does this bank belong to?</div>
              <button onClick={function () { setConnectModalOpen(false); }} className="text-white text-xl font-bold" style={{ width: 32, height: 32 }}>✕</button>
            </div>
            <div className="p-4 text-slate-900">
              <p className="text-xs text-slate-600 mb-3">This bank connection — and every transaction it imports — will belong to the silo you pick here. Choose carefully: it keeps Test and Production separate.</p>
              {bizRegistry.length === 0 ? (
                <div className="bg-amber-100 text-amber-950 rounded-lg p-3 text-sm font-semibold">No Wave businesses are registered yet. Register one in Accounting → Wave Import before connecting a bank.</div>
              ) : (
                <div className="space-y-2">
                  {bizRegistry.map(function (b) {
                    var sel = connectBizSel === b.wave_business_id;
                    var isTest = b.is_production === false;
                    return (
                      <button key={b.wave_business_id} onClick={function () { setConnectBizSel(b.wave_business_id); }}
                        className={'w-full text-left rounded-lg border-2 px-3 py-2 flex items-center justify-between ' + (sel ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50')}>
                        <span className="font-bold text-sm text-slate-900">{b.label || b.wave_business_id}</span>
                        <span className={'px-2 py-0.5 rounded text-[10px] font-extrabold ' + (isTest ? 'bg-amber-600 text-white' : 'bg-emerald-700 text-white')}>{isTest ? 'TEST' : 'PRODUCTION'}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {/* v55.83-JT — explicit BACKFILL window chosen BEFORE opening Plaid Link. */}
              <div className="mt-3 border-t border-slate-200 pt-3">
                <label className="block text-[12px] font-bold text-slate-700 mb-1">Which transactions to bring in</label>
                <label className="flex items-start gap-2 text-[12px] text-slate-800 mb-1 cursor-pointer">
                  <input type="radio" name="connectFrom" checked={connectFrom === 'continue'} onChange={function () { setConnectFrom('continue'); }} className="mt-0.5" />
                  <span><b>Continue from the last date already in the Hub</b> (recommended) — for an account the Hub already has, only transactions from its newest date onward come in (a week of overlap; anything already there is ignored, never doubled).</span>
                </label>
                <label className="flex items-start gap-2 text-[12px] text-slate-800 mb-2 cursor-pointer">
                  <input type="radio" name="connectFrom" checked={connectFrom === 'period'} onChange={function () { setConnectFrom('period'); }} className="mt-0.5" />
                  <span><b>Pull a period I choose</b> — brings in exactly the period below, even if older lines are already in the Hub (duplicates are still ignored).</span>
                </label>
                <div className="text-[11px] font-bold text-slate-600 mb-1">{connectFrom === 'continue' ? 'For an account the Hub has never had, start from:' : 'Period to pull:'}</div>
                <select value={backfillWin} onChange={function (e) { setBackfillWin(e.target.value); }} className="w-full border border-slate-300 rounded px-2 py-2 text-sm">
                  <option value="30">Last 1 month</option>
                  <option value="90">Last 3 months</option>
                  <option value="180">Last 6 months</option>
                  <option value="365">Last 1 year</option>
                  <option value="cy">Current year (Jan 1 →)</option>
                  <option value="all">All available (~2 years)</option>
                  <option value="custom">Custom start date…</option>
                </select>
                {backfillWin === 'custom' && (
                  <input type="date" value={backfillCustom} onChange={function (e) { setBackfillCustom(e.target.value); }} className="mt-2 border border-slate-300 rounded px-2 py-1 text-sm" />
                )}
                <div className="text-[11px] text-slate-500 mt-1">{connectFrom === 'continue' ? <span>Accounts already in the Hub: from their <b>last date</b> to today. New accounts: from <b>{backfillStartDate()}</b> to today. After connecting, the message shows the date it continued from.</span> : <span>Will pull transactions from <b>{backfillStartDate()}</b> to today.</span>} You can pull more later with “Deep re-pull history”. Normal Sync afterward is incremental (pulls forward automatically).</div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 rounded-b-2xl p-3">
              <button onClick={function () { setConnectModalOpen(false); }} className="px-4 py-2 bg-slate-300 hover:bg-slate-400 text-slate-900 text-sm font-bold rounded-lg">Cancel</button>
              <button onClick={function () { var biz = connectBizSel; setConnectModalOpen(false); connectBank(biz); }} disabled={!connectBizSel} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-extrabold rounded-lg">Continue to Plaid (backfill {backfillLabel()}) →</button>
            </div>
          </div>
        </div>
      )}

      {(function () {
        var active = getActiveWaveBusiness();
        if (active === 'RTM_BOOKS') return null;
        var reg = null; bizRegistry.forEach(function (b) { if (b.wave_business_id === active) reg = b; });
        return (
          <SiloBanner
            registered={!!reg}
            isTest={!!(reg && reg.is_production === false)}
            canWrite={!!(reg && reg.writes_enabled === true)}
            label={reg ? (reg.label || active) : (active ? ('Business ' + String(active).slice(0, 8)) : 'No business selected')}
          />
        );
      })()}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-lg mb-3">
          {error} <button onClick={() => setError('')} className="ml-2 underline">dismiss</button>
        </div>
      )}

      {notice && (
        /* v55.83-PA — contrast rule: explicit hex (dark skin overrides amber utilities; "Sync done" banner was red-on-yellow) */
        <div className="text-xs p-3 rounded-lg mb-3 font-bold" style={{ background: '#fef3c7', border: '1px solid #f59e0b', color: '#431407' }}>
          ⏳ {notice} <button onClick={() => setNotice('')} className="ml-2 underline" style={{ color: '#7c2d12' }}>dismiss</button>
        </div>
      )}

      {plaidStatus && (siloSel !== 'RTM_BOOKS' || plaidEnv !== 'production' || plaidStatus.hasKeys === false) && (
        <div className={'text-[11px] font-bold p-2.5 rounded-lg mb-3 border ' + (plaidEnv === 'production' ? 'bg-emerald-100 border-emerald-300 text-emerald-950' : 'bg-amber-100 border-amber-300 text-amber-950')}>
          {plaidEnv === 'production'
            ? '🔒 Production mode — "Connect Bank" will link your real bank accounts.'
            : '🧪 Sandbox mode (testing). Real banks will NOT connect here. Pick any bank in the Plaid window, then log in with username user_good and password pass_good. To connect real KTC accounts you need Production keys from Plaid.'}
          {plaidStatus.hasKeys === false && (
            <span className="block mt-1 bg-red-100 text-red-950 rounded px-2 py-1">⚠ Plaid keys are not fully set in Vercel{plaidStatus.hasClientId === false ? ' — missing Client ID' : ''}{plaidStatus.hasSecret === false ? ' — missing Secret' : ''}. Connect Bank will fail until they're added and the app is redeployed.</span>
          )}
        </div>
      )}

      {/* Connected Banks */}
      <div className="bg-white rounded-xl p-4 mb-3 shadow-sm border">
        <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
          <h3 className="font-bold text-sm">{siloSel === 'RTM_BOOKS' ? 'RTM bank accounts' : 'Connected Accounts / حسابات متصلة'}</h3>
          <div className="flex items-center gap-2">
            {/* v55.83-KG — silo switcher: flip silos and see each one's accounts as the primary view. */}
            <label className="text-[11px] font-bold text-slate-500">Company</label>
            <select value={siloSel} onChange={function (e) { switchSilo(e.target.value); }} className="px-2 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 bg-white" title="Switch the accounting silo — the bank accounts below update to that silo">
              {bizRegistry.length === 0 ? <option value="">(loading silos…)</option> : null}
              {bizRegistry.map(function (b) { return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' · Test' : ' · Prod')}</option>; })}
            </select>
            <button onClick={function () { setError(''); setConnectBizSel(getActiveWaveBusiness() || ''); setConnectModalOpen(true); }} className="px-3 py-1.5 bg-blue-500 text-white rounded-lg text-xs font-semibold hover:bg-blue-600">
              + Connect Bank
            </button>
          </div>
        </div>

        {connections.length === 0 ? (
          <div className="text-center py-6 text-slate-400">
            <div className="text-3xl mb-2">🔗</div>
            <p className="text-xs">No banks connected yet. Click "Connect Bank" to link your account via Plaid.</p>
            {plaidEnv === 'sandbox' && (
              <p className="text-[10px] mt-1 text-slate-300">Sandbox mode — log in with user_good / pass_good (not a real bank)</p>
            )}
            {plaidEnv === 'production' && (
              <p className="text-[10px] mt-1 text-slate-300">Production mode — use your real bank login</p>
            )}
          </div>
        ) : (() => {
          // v55.83-JY (Codex BA review) — organize by ACCOUNTING SILO, not raw connections. The active
          // silo's banks are the primary operational area; OTHER silos' connections live in a collapsed
          // admin-diagnostics section so a user can't accidentally sync/repair the wrong silo's bank.
          var activeBiz = getActiveWaveBusiness();
          // v55.83-KF (Max P0) — group by each ACCOUNT'S EFFECTIVE SILO, not the parent connection's tag.
          // Moving 6353 → Kandil must surface it under KANDIL even though its Chase login stays tagged Real
          // KTC. A connection whose accounts span silos appears under EACH silo, showing ONLY that silo's
          // accounts — so the header above an account can never contradict the account's own silo.
          var effSilo = accountCompany;
          var acctsByConn = function (c) { return linkedAccounts.filter(function (a) { return a.connection_id === c.id; }); };
          var hasKnownAccounts = c => plaidAccts.some(a => a.connection_id === c.id);
          var isSharedLink = c => new Set(plaidAccts.filter(a => a.connection_id === c.id).map(a => effSilo(a, c))).size > 1;
          var acctActive = function (a, c) { var s = effSilo(a, c); return activeBiz === 'RTM_BOOKS' ? s === activeBiz : !s || s === activeBiz; };
          var acctOther = function (a, c) { var s = effSilo(a, c); return s && s !== activeBiz; };
          var connHasActive = function (c) { var x = acctsByConn(c); if (!x.length) { return !hasKnownAccounts(c) && (c.wave_business_id === activeBiz || (!c.wave_business_id && activeBiz !== 'RTM_BOOKS')); } return x.some(function (a) { return acctActive(a, c); }); };
          var connHasOther = function (c) { var x = acctsByConn(c); if (!x.length) { return !hasKnownAccounts(c) && c.wave_business_id && c.wave_business_id !== activeBiz; } return x.some(function (a) { return acctOther(a, c); }); };
          // v55.83-KK (Codex: ONE LINE PER REAL ACCOUNT) — render every connection that still owns a
          // CANONICAL account (account-level identity = institution+mask, computed above). A connection
          // whose accounts are ALL stale aliases of a newer relink is fully superseded → not rendered
          // (listed under Duplicate bank links). A genuinely different account in an older link stays.
          var thisSilo = connections.filter(function (c) { return connHasActive(c) && !supersededConnIds[c.id]; });
          var otherSilo = connections.filter(function (c) { return connHasOther(c) && !supersededConnIds[c.id]; });
          var dupConns = connections.filter(function (c) { return supersededConnIds[c.id] && connHasActive(c); });
          var renderConnCard = function (c, dimmed, mode) {
            var allAccts = acctsByConn(c);
            var companyAccounts = allAccts.filter(a => mode === 'other' ? acctOther(a, c) : acctActive(a, c));
            var accts = companyAccounts.filter(a => !supersededAcctIds[a.plaid_account_id]);
            var duplicateAccounts = companyAccounts.filter(a => supersededAcctIds[a.plaid_account_id]);
            var siloSet = {}; accts.forEach(function (a) { siloSet[effSilo(a, c) || '__un'] = true; });
            var siloKeys = Object.keys(siloSet);
            var siloName = allAccts.length === 0 ? bizLabel(c.wave_business_id) : (siloKeys.length === 1 ? bizLabel(siloKeys[0] === '__un' ? null : siloKeys[0]) : (siloKeys.length + ' silos'));
            return (
              <div key={c.id} className={'rounded-lg p-3 border ' + (dimmed ? 'bg-slate-100 border-slate-300 opacity-90' : 'bg-slate-50 border-slate-200')}>
                <div className="flex items-center justify-between mb-2 flex-wrap gap-1">
                  <div>
                    <div className="font-bold text-sm">{c.institution_name || 'Bank'} <span className="text-[10px] font-semibold text-slate-500">→ {siloName}</span></div>
                    <div className="text-[10px] text-slate-500">
                      Last synced: {c.last_synced ? fmtET(c.last_synced, 'datetime') : 'Never'}
                      <span className={`ml-2 px-1.5 py-0.5 rounded text-[9px] font-bold ${c.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{c.status}</span>
                    </div>
                  </div>
                  {/* v55.83-SG — why this bank is not updating, ON the bank */}
                  {c.last_sync_status === 'error' && c.last_sync_error && !(syncConn === c.id && (error || syncing)) && (
                    <div className="w-full rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: '#fef2f2', color: '#991b1b', border: '1px solid #fca5a5', order: 3 }}>
                      ⛔ The last sync of this bank failed: {c.last_sync_error}{/login|expir|credential/i.test(c.last_sync_error) ? ' — click “+ Connect Bank” and sign in to this bank again (your transactions and matches are kept).' : ''}</div>
                  )}
                  {/* v55.83-ABL — the sync worked, with something to know: the bank has gone quiet, wants a sign-in, or a line was refused */}
                  {c.last_sync_status === 'ok' && c.last_sync_error && !(syncConn === c.id && (error || syncing)) && (
                    <div className="w-full rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', order: 3 }}>
                      ⚠ {c.last_sync_error}</div>
                  )}
                  {/* 4 Dec (review a04ea90f) — a sync that ended 'partial' (pending lines it could not settle) said nothing on the bank */}
                  {c.last_sync_status === 'partial' && !(syncConn === c.id && (error || syncing)) && (
                    <div className="w-full rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', order: 3 }}>
                      ⚠ The last sync of this bank finished, but some pending lines need a person to look at them{c.last_sync_error ? (': ' + c.last_sync_error) : '.'}</div>
                  )}
                  {syncConn === c.id && !syncing && error && (
                    <div className="w-full rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: '#fef2f2', color: '#991b1b', border: '1px solid #fca5a5', order: 3 }}>⛔ {error}</div>
                  )}
                  {syncConn === c.id && !syncing && !error && notice && (
                    <div className="w-full rounded-lg px-3 py-2 text-[12px] font-bold" style={{ background: '#ecfdf5', color: '#065f46', border: '1px solid #6ee7b7', order: 3 }}>{notice}</div>
                  )}
                  <div className="flex items-center gap-1">
                    <button onClick={() => syncTransactions(c.id)} disabled={syncing || assigning} title="Pull new transactions for this bank (forward from the last synced date). The list date filter does not affect this." className="px-3 py-1.5 bg-emerald-500 text-white rounded-lg text-xs font-semibold hover:bg-emerald-600 disabled:opacity-50">
                      {syncing ? '⏳ Syncing…' : '🔄 Sync new transactions'}
                    </button>
                    {canViewAllAccounts && (
                      <button onClick={() => { var s = backfillStartDate(); var e = new Date().toISOString().split('T')[0]; if (window.confirm('Re-pull history for ' + (c.institution_name || 'this bank') + ' → ' + siloName + '?\n\nBackfills transactions from ' + s + ' to ' + e + ' (window: ' + backfillLabel() + ', change it in the BACKFILL selector below).\n\nIdempotent — existing transactions and matches are kept, nothing is duplicated.')) { syncTransactions(c.id, 0, true); } }} disabled={syncing} title="Admin: backfill older history from the BACKFILL window below. Idempotent. Normal Sync stays incremental." className="px-2 py-1.5 bg-slate-200 text-slate-700 rounded-lg text-[11px] font-semibold hover:bg-slate-300 disabled:opacity-50">
                        ⏬ Re-pull history
                      </button>
                    )}
                    {!isSharedLink(c) && deleteLinkButton(c)}
                  </div>
                </div>
                {companyAccounts.length === 0 ? (
                  <div className="text-[10px] text-amber-700 bg-amber-50 rounded px-2 py-1">Account details pending — click “Sync new transactions” to pull account names &amp; masks.</div>
                ) : (
                  <div className="space-y-1">
                    {accts.map(function (a) {
                      var nm = a.name || a.official_name || (a.subtype ? (String(a.subtype).charAt(0).toUpperCase() + String(a.subtype).slice(1)) : 'Account');
                      var cnt = reconciledTxns.filter(function (t) { return t.account_id === a.plaid_account_id; }).length;
                      var oldCnt = reconciledTxns.filter(function (t) { return t._oldLink && t.account_id === a.plaid_account_id; }).length; // GM 4 Dec — included in cnt, shown apart
                      var newestD = newestForKey(acctKey(a)); // v55.83-KK — newest across all aliases of this real account
                      var _agoDays = newestD ? Math.floor((new Date().getTime() - new Date(newestD + 'T00:00:00').getTime()) / 86400000) : null;
                      var _stale = _agoDays != null && _agoDays > 7;
                      return (
                        <div key={a.plaid_account_id} className="flex items-center justify-between bg-white rounded px-2 py-1.5 border border-slate-100 gap-2 flex-wrap">
                          <div className="text-xs text-slate-900">
                            <span className="font-semibold">{nm}</span>{a.mask ? <span className="font-mono text-slate-600"> ··{a.mask}</span> : null}
                            {a.subtype ? <span className="text-[10px] text-slate-400"> · {a.subtype}</span> : null}
                            {activeBiz !== 'RTM_BOOKS' && <span className="ml-2 text-[10px] text-slate-500">→ silo: <span className="font-semibold">{bizLabel(a.wave_business_id)}</span></span>}
                            {isSuperAdmin && <button type="button" onClick={function () { togglePrivate(a); }} title={privNote || 'Only you (and people you give “Bank: See private accounts”) see a private account’s transactions'} className="ml-2 text-[10px] font-bold px-1.5 py-0.5 rounded" style={privAcc[a.plaid_account_id] ? { background: '#7f1d1d', color: '#ffffff' } : { background: '#f1f5f9', color: '#334155' }}>{privAcc[a.plaid_account_id] ? '🔒 Private' : 'Make private'}</button>}
                            {privMsg[a.plaid_account_id] && <span className="ml-2 text-[10px] font-bold" style={{ color: privMsg[a.plaid_account_id].ok ? '#065f46' : '#991b1b' }}>{privMsg[a.plaid_account_id].text}</span>}
                          </div>
                          <div className="flex items-center gap-1">
                            {oldCnt > 0 && <button type="button" onClick={function () { setAcctFilter(a.plaid_account_id); setView('oldlink'); }} title="These lines still sit on a removed (archived) bank link for this account. They already count in the reports. Click to list them." className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">{oldCnt} on an old link</button>}
                            <span className={'text-[10px] ' + (_stale ? 'text-amber-700 font-bold' : 'text-slate-500')}>{cnt} txn{cnt === 1 ? '' : 's'}{newestD ? (' · newest ' + newestD + (_stale ? ' ⚠ ' + _agoDays + 'd ago — Sync or Reconnect' : '')) : ' · none yet'}</span>
                            {canManageLinks && <details className="text-[10px]">
                              <summary className="cursor-pointer px-2 py-1 font-semibold">Manage account</summary>
                            <select value={acctAssignSel[a.plaid_account_id] || a.wave_business_id || ''} onChange={function (e) { var v = e.target.value; setAcctAssignSel(function (p) { var n = Object.assign({}, p); n[a.plaid_account_id] = v; return n; }); }} className="px-1 py-0.5 border border-slate-300 rounded text-[10px] text-slate-900 bg-white" title="Move this account and its transactions to another company">
                              <option value="">— silo —</option>
                              {bizRegistry.map(function (b) { return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' (Test)' : ' (Prod)')}</option>; })}
                            </select>
                            <button onClick={function () { var bizId = acctAssignSel[a.plaid_account_id] || a.wave_business_id; if (!bizId) { setError('Choose a silo for this account.'); return; } if (window.confirm('Move account ··' + (a.mask || a.plaid_account_id) + ' to ' + bizLabel(bizId) + ' and re-tag its ' + cnt + ' transaction(s)?')) { assignAccount(a); } }} disabled={assigning} className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[10px] font-bold rounded" title="Move this account to the chosen silo + restamp its existing transactions">{assigning ? '…' : 'Move account to silo & repair'}</button>
                            {unlinkAccountButton(a, c)}
                            </details>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {canManageLinks && duplicateAccounts.length > 0 && (
                  <details className="mt-2 text-[11px]">
                    <summary className="cursor-pointer text-slate-600">Duplicate accounts</summary>
                    {duplicateAccounts.map(a => <div key={a.plaid_account_id} className="flex items-center justify-between gap-2 py-1">
                      <span>{a.name || 'Account'}{a.mask ? ' ··' + a.mask : ''}</span>
                      {unlinkAccountButton(a, c)}
                    </div>)}
                  </details>
                )}
              </div>
            );
          };
          return (
            <div className="space-y-3">
              {activeBiz !== 'RTM_BOOKS' && <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Bank accounts for {bizLabel(activeBiz)}</div>}
              {/* v55.83-KL — never silently drop: report exactly how a reconnected link was reconciled. */}
              {(reconHiddenDup > 0 || reconKeptOld > 0) && (
                <div className="text-[10px] text-slate-500 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                  ℹ Reconnected link reconciled: {reconHiddenDup} duplicate transaction{reconHiddenDup === 1 ? '' : 's'} hidden (already on the current link){reconKeptOld > 0 ? (', ' + reconKeptOld + ' kept from the old link (' + reconKeptUnique + ' unique' + (reconKeptMatched > 0 ? ', ' + reconKeptMatched + ' matched' : '') + ')') : ''}. Nothing was dropped from totals.
                </div>
              )}
              {/* GM 4 Dec — never silently hide: lines still on a removed (archived) link are listed, tagged, and counted here */}
              {(oldLinkShown > 0 || oldLinkCopiesHidden > 0 || oldLinkDupHidden > 0) && (
                <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-300 rounded px-2 py-1.5">
                  ⚠ {oldLinkShown} line{oldLinkShown === 1 ? '' : 's'} for {bizLabel(activeBiz)} still sit{oldLinkShown === 1 ? 's' : ''} on a removed (archived) bank link{oldLinkWithWork > 0 ? (' — ' + oldLinkWithWork + ' of them matched, linked or categorised') : ''}. They are shown in the list tagged OLD LINK (button “On an old link”) and they already count in the P&amp;L, cash P&amp;L, tax view and Bank Review. Nothing has been moved.
                  {(oldLinkCopiesHidden > 0 || oldLinkDupHidden > 0) && <span className="block text-[10px] text-amber-800 mt-0.5">Not listed: {oldLinkCopiesHidden} untouched {oldLinkCopiesHidden === 1 ? 'copy' : 'copies'} of a line already on the live link{oldLinkDupHidden > 0 ? (' and ' + oldLinkDupHidden + ' line' + (oldLinkDupHidden === 1 ? '' : 's') + ' already marked duplicate') : ''}.</span>}
                </div>
              )}
              {/* v55.83-ABM (Max, 3 Dec) — says what each duplicate link holds and removes it safely (kept lines are moved first) */}
              <BankLinkCleanup key={activeBiz} canManage={canManageLinks} companyId={activeBiz} onDone={loadData} reloadKey={connections.length} />
              {canManageLinks && dupConns.length > 0 && (
                <div className="space-y-1 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">
                  <div className="text-[11px] text-amber-900 font-semibold">Duplicate bank links</div>
                  <div className="text-[11px] text-amber-900">Use the 🧹 box above first — it says which link holds matched lines and moves them before a link is removed.</div>
                  {dupConns.map(c => (
                    <div key={c.id} className="flex items-center justify-between gap-2 text-xs">
                      <span>{c.institution_name || 'Bank'} · {bizLabel(c.wave_business_id)} · Connected {c.created_at ? fmtET(c.created_at, 'datetime') : 'date unavailable'}</span>
                      {!isSharedLink(c) && deleteLinkButton(c)}
                      {acctsByConn(c).filter(a => acctActive(a, c)).map(a => <div key={a.plaid_account_id} className="flex items-center gap-2">
                        <span>{a.mask ? '··' + a.mask : a.name || 'Account'}</span>
                        {unlinkAccountButton(a, c)}
                      </div>)}
                    </div>
                  ))}
                </div>
              )}
              {thisSilo.length === 0 ? <div className="text-[11px] text-slate-400 italic">No bank accounts assigned to this silo yet. Click “Connect Bank” above (choose this silo), or use “Move account to silo &amp; repair” on an account below.</div> : thisSilo.map(function (c) { return renderConnCard(c, false, 'active'); })}
              {activeBiz !== 'RTM_BOOKS' && canViewAllAccounts && otherSilo.length > 0 && (
                <div className="mt-2 border-t border-slate-200 pt-2">
                  <button onClick={() => setShowOtherSilos(!showOtherSilos)} className="text-[11px] font-bold text-slate-500 hover:text-slate-700">
                    {showOtherSilos ? '▾' : '▸'} Other silos / admin diagnostics ({otherSilo.length} bank{otherSilo.length === 1 ? '' : 's'} with accounts not in {bizLabel(activeBiz)})
                  </button>
                  {showOtherSilos && (
                    <div className="space-y-3 mt-2">
                      <div className="text-[10px] text-amber-700 bg-amber-50 rounded px-2 py-1">These accounts belong to other companies. Use the company name on each account to check where removal applies.</div>
                      {otherSilo.map(function (c) { return renderConnCard(c, true, 'other'); })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Summary Cards */}
      {(function () {
        var unassigned = siloSel === 'RTM_BOOKS' ? [] : connections.filter(function (c) { return !c.wave_business_id; });
        if (unassigned.length === 0) { return null; }
        return (
          <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
            <div className="text-sm font-extrabold text-amber-950 mb-1">⚠ Unassigned Bank Data ({unassigned.length})</div>
            <div className="text-[11px] text-amber-900 mb-2">These bank connections are not assigned to an accounting silo. Their transactions are hidden from normal Bank Review and cannot be synced until assigned. Assign each to a registered Wave business.</div>
            <div className="space-y-2">
              {unassigned.map(function (c) {
                return (
                  <div key={c.id} className="bg-white rounded-lg border border-amber-200 p-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-900">
                      <div className="font-bold">{c.institution_name || 'Unknown Bank'}</div>
                      <div className="text-[10px] text-slate-500">Connected {c.created_at ? fmtET(c.created_at, 'date') : '—'} · last sync {c.last_synced ? fmtET(c.last_synced, 'date') : 'never'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select value={assignSel[c.id] || ''} onChange={function (e) { var v = e.target.value; setAssignSel(function (p) { var n = Object.assign({}, p); n[c.id] = v; return n; }); }} className="px-2 py-1 border border-slate-300 rounded text-xs text-slate-900 bg-white">
                        <option value="">— assign to silo —</option>
                        {bizRegistry.map(function (b) { return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' (Test)' : ' (Production)')}</option>; })}
                      </select>
                      <button onClick={function () { assignConnection(c); }} disabled={assigning || !assignSel[c.id]} className="px-3 py-1 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold rounded">{assigning ? 'Assigning…' : 'Assign'}</button>
                      {deleteLinkButton(c)}
                    </div>
                  </div>
                );
              })}
            </div>
            {bizRegistry.length === 0 && <div className="mt-2 text-[10px] text-amber-800">No Wave businesses are registered yet — register one in Accounting → Wave Import before assigning.</div>}
          </div>
        );
      })()}
      {transactions.length > 0 && (
        <div className="grid grid-cols-2 gap-2 mb-3">
          {seeBankBalances && <>
          <div className="bg-green-50 rounded-xl p-3 border border-green-200">
            <div className="text-[10px] text-green-600 font-bold">Money In / وارد</div>
            <div className="text-lg font-black text-green-700">{fmtMoney(totalIn)}</div>
          </div>
          <div className="bg-red-50 rounded-xl p-3 border border-red-200">
            <div className="text-[10px] text-red-600 font-bold">Money Out / صادر</div>
            <div className="text-lg font-black text-red-700">{fmtMoney(totalOut)}</div>
          </div>
          </>}
          <div className="bg-blue-50 rounded-xl p-3 border border-blue-200">
            <div className="text-[10px] text-blue-600 font-bold">Matched / متطابق</div>
            <div className="text-lg font-black text-blue-700">{matchedCount}</div>
          </div>
          <div className="bg-amber-50 rounded-xl p-3 border border-amber-200">
            <div className="text-[10px] text-amber-600 font-bold">Unmatched / غير متطابق</div>
            <div className="text-lg font-black text-amber-900">{unmatchedCount}</div>
          </div>
        </div>
      )}

      {/* v55.83-QC (Max): manual CSV statement import — the guaranteed route
          when a bank (M&T) won't give Plaid its history. bank.connections
          permission; super admins always. */}
      {/* v55.83-SO — after a sync or a statement upload: look for the same bank line recorded twice */}
      {siloSel !== 'RTM_BOOKS' && <DuplicateCheckPanel userProfile={userProfile} />}
      <StatementImport key={siloSel} companyId={siloSel === 'RTM_BOOKS' ? siloSel : undefined} userProfile={userProfile} canUse={isSuperAdmin || !!(modulePerms && modulePerms['bank.connections'] === true)} />

      {/* Pull range (changes Plaid import) vs display filters (change only what you see) */}
      {transactions.length > 0 && (
        <div id="bank-transaction-filters" className="flex items-center gap-2 mb-3 flex-wrap">
          <div className="flex items-center gap-1 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
            <label className="text-[10px] text-amber-800 font-bold">⟳ BACKFILL</label>
            <select value={backfillWin} onChange={e => setBackfillWin(e.target.value)} className="text-xs bg-transparent border-0 focus:ring-0 text-amber-900 font-semibold" title="How far back 'Deep re-pull history' (and Connect Bank) will backfill. Normal 'Sync (incremental)' ignores this and pulls forward from the last synced date.">
              <option value="30">1 month</option>
              <option value="90">3 months</option>
              <option value="180">6 months</option>
              <option value="365">1 year</option>
              <option value="cy">Current year</option>
              <option value="all">All (~2 yr)</option>
              <option value="custom">Custom date…</option>
            </select>
            {backfillWin === 'custom' && <input type="date" value={backfillCustom} onChange={e => setBackfillCustom(e.target.value)} className="text-xs border border-amber-300 rounded px-1 text-amber-900" />}
          </div>
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
            <label className="text-[10px] text-slate-500 font-bold">👁 VIEW</label>
            <select value={acctFilter} onChange={e => setAcctFilter(e.target.value)} className="text-xs bg-transparent border-0 focus:ring-0 text-slate-700" title="Show only transactions for one bank account">
              {canViewAllAccounts && <option value="all">All accounts</option>}
              {(function () {
                // v55.83-GI — only list accounts present in THIS silo's (already-scoped) transactions,
                // not every Plaid account, so staff don't see other silos' accounts.
                var seen = {}; var opts = []; var paMap = {};
                plaidAccts.forEach(function (a) { if (a && a.plaid_account_id) { paMap[a.plaid_account_id] = a; } });
                reconciledTxns.forEach(function (t) { // v55.83-KL — reconciled set: superseded aliases are re-stamped to canonical
                  if (!t.account_id || seen[t.account_id]) { return; }
                  if (supersededAcctIds[t.account_id]) { return; }
                  if (siloSel === 'RTM_BOOKS' && t.wave_business_id !== siloSel) return;
                  if (!keptRtmAccountIds.has(t.account_id)) {
                    if (t.connection_id && !activeConnIds[t.connection_id]) { return; }
                    if (excludedAccountIds.has(t.account_id)) return;
                  }
                  seen[t.account_id] = true;
                  var a = paMap[t.account_id];
                  var label = a ? ((a.name || a.official_name || 'Account') + (a.mask ? (' ••' + a.mask) : '')) : ('Account ••' + String(t.account_id).slice(-4));
                  opts.push(<option key={t.account_id} value={t.account_id}>{label}{keptRtmAccountIds.has(t.account_id) ? ' · History only' : ''}</option>);
                });
                return opts;
              })()}
            </select>
            <span className="text-slate-300">·</span>
            <select value={viewRange} onChange={e => setViewRange(e.target.value)} className="text-xs bg-transparent border-0 focus:ring-0 text-slate-700" title="Filter the visible list by date (does not re-sync)">
              <option value="all">All dates</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="60">Last 60 days</option>
              <option value="90">Last 90 days</option>
            </select>
            {(() => {
              const f = floorDateFor({ window: visCfg.window, customDays: visCfg.customDays, customFrom: visCfg.customFrom, isSuperAdmin }, new Date());
              const lbl = isSuperAdmin ? 'All history (super-admin)' : labelForWindow(visCfg.window, visCfg.customDays);
              return <span className="text-[11px] text-slate-500 ml-1" title="Org history-visibility window (super admin sets it in Settings → Accounting Visibility).">· Visibility: <b className={f ? 'text-sky-600' : 'text-slate-700'}>{lbl}</b>{f ? ` (from ${f})` : ''}</span>;
            })()}
          </div>
          {['all', 'unmatched', 'matched'].map(v => (
            <button key={v} onClick={() => setView(v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${view === v ? 'bg-blue-500 text-white' : 'bg-slate-100 text-slate-600'}`}>
              {v === 'all' ? `All (${scopedTxns.length})` : v === 'unmatched' ? `Unmatched (${unmatchedCount})` : `Matched (${matchedCount})`}
            </button>
          ))}
          {(oldLinkInScope > 0 || view === 'oldlink') && (
            <button onClick={() => setView('oldlink')} title="Lines that still sit on a removed (archived) bank link. They already count in the reports; nothing has been moved."
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${view === 'oldlink' ? 'bg-amber-600 text-white' : 'bg-amber-100 text-amber-900'}`}>
              On an old link ({oldLinkInScope})
            </button>
          )}
        </div>
      )}

      {/* Transaction List */}
      {loading ? (
        <div className="text-center py-8 text-slate-400 text-sm">Loading...</div>
      ) : filtered.length > 0 ? (
        <div className="space-y-1.5">
          {filtered.map(t => {
            const isInflow = t.amount < 0; // Plaid: negative = money in
            const matchedInv = t.matched_invoice_id ? invoices.find(i => i.id === t.matched_invoice_id) : null;
            return (
              <div key={t.id} className="bg-white rounded-xl p-3 shadow-sm border">
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm truncate">{t.name}</div>
                    <div className="text-[10px] text-slate-500">
                      {t.date} • {t.category || 'Uncategorized'}
                      {t.pending && <span className="ml-1 text-amber-500 font-bold">PENDING</span>}
                      {t._oldLink && <span className="ml-1 px-1 rounded bg-amber-100 text-amber-900 font-bold" title="This line still sits on a removed (archived) bank link. It already counts in the reports. The 🧹 box can move it onto the live link; nothing is moved until someone presses that.">OLD LINK</span>}
                    </div>
                    {matchedInv && (
                      <div className="text-[10px] text-green-600 mt-0.5">
                        ✅ Matched → {matchedInv.customer || matchedInv.invoice_number || 'Invoice'}
                        <button onClick={() => unmatch(t.id)} className="ml-1 text-slate-400 underline" title="Unmatch moved to Accounting → Bank Review & Matching (accounting-safe)">unmatch in Bank Review →</button>
                      </div>
                    )}
                  </div>
                  <div className="text-right ml-2">
                    <div className={`font-bold text-sm ${isInflow ? 'text-green-600' : 'text-red-600'}`}>
                      {isInflow ? '+' : '-'}{fmtMoney(t.amount)}
                    </div>
                    {!t.matched_invoice_id && (
                      <button
                        onClick={() => {
                          // v55.83-IN — actually NAVIGATE to Accounting → Bank Review & Matching and
                          // deep-link this transaction, instead of just showing a notice that felt dead.
                          if (onGoToBankReview) { onGoToBankReview(t.id); }
                          else { setNotice('To match this transaction to an invoice, go to Accounting → Bank Review & Matching.'); }
                        }}
                        className="text-[10px] text-blue-400 hover:text-blue-300 font-bold mt-1 underline"
                        title="Open this transaction in Accounting → Bank Review & Matching">
                        🔗 Match in Bank Review →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : connections.length > 0 ? (
        <div className="text-center py-8 text-slate-400 text-sm">
          No transactions yet. Click Sync to pull from your bank.
        </div>
      ) : null}

      {/* v55.83-GX — The legacy in-tab Match Modal was REMOVED. It posted to the
          accounting-bypassing /api/plaid/match route (now 410 Gone). Matching and
          unmatching live only in Accounting → Bank Review & Matching. The Match /
          unmatch buttons here now route the user there via a notice. */}
    </div>
  );
}
