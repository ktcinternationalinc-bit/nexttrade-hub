'use client';
import { useAccountingRefresh } from './CategoryPicker';
import { useState, useEffect, useCallback } from 'react';
import DuplicateCheckPanel from './DuplicateCheckPanel'; // v55.83-SO
import BankLinkCleanup from './BankLinkCleanup'; // v55.83-ABM — which duplicate bank link holds what; move the kept lines, then remove it
import { fmtET, etDateStr, todayET } from '../lib/et-time';
import { getActiveWaveBusiness, setActiveWaveBusiness, scopeIfRegistered } from '../lib/wave-business';
import SiloBanner from './SiloBanner';
import { fetchAllRows } from '../lib/fetch-all-rows';
import { showOldLinkLines } from '../lib/bank-old-link-lines'; // GM 4 Dec — show (never move) lines still on a removed link
import { US_WAVE_BUSINESS_ID } from '../lib/business-of';
import { ktcAmexDisplayCopies, ktcAmexLineLabel } from '../lib/ktc-amex-display';
import { floorDateFor, labelForWindow } from '../lib/visibility-window';
import { useBankVisibility } from '../lib/use-bank-visibility';
import BankCompanyForm from './BankCompanyForm';
import { bankCompanyId } from '../lib/bank-company-directory';
import { bankSessionHeaders } from '../lib/bank-visibility-client';
import {useTransactionPages} from './TransactionPages';
import BankAccountHistory from './BankAccountHistory';
import StatementImport from './StatementImport'; // v55.83-QC — CSV import when Plaid can't get the history
import { signInCards, linkStatus, newerLinkHolding, quietOlderLinkText, syncShortLine, isLive, accountLinkTag, linkNewestDate } from '../lib/bank-one-link'; // 5 Dec — one card per bank sign-in
import { bankKeys, sectionsByBank, sortAccounts, isClosedAccount, linesComeFrom, CASH_KEY } from '../lib/bank-sections'; // v55.83-AIV — one section per bank
import { hubFetch } from '../lib/hub-fetch'; // 5 Dec 2026 — these calls now need the sign-in (Max: "Yes, close them now")

// These operational projections deliberately omit provider tokens and balances.
const CONNECTION_FIELDS = 'id,institution_id,institution_name,status,last_synced,created_at,wave_business_id,last_sync_status,last_sync_error,initial_backfill_start_date,last_successful_posted_date,last_successful_plaid_sync_at';
const ACCOUNT_FIELDS = 'id,connection_id,business_id,plaid_account_id,name,official_name,mask,type,subtype,iso_currency,is_read_only,updated_at,wave_business_id';
const accountCompany = (account, connection) => account?.wave_business_id || (connection?.status==='manual'?connection.wave_business_id:null) || null;
const accountIsUnlinked = (account, connection) =>
  !!account.excluded_wave_business_id && account.excluded_wave_business_id === accountCompany(account, connection);
// 5 Dec — the approved "sharp black" Hub look (25 Nov: true black, square edges, solid status blocks, one gold accent) for the bank
// accounts area, with explicit colours (the same palette as hub-look.css and the Profitability screen).
const BK = { bg: '#000000', panel: '#0b0d10', panel2: '#14181d', line: '#303a46', line2: '#4a5868', ink: '#ffffff', ink2: '#c9d2dc', ink3: '#8b97a6', gold: '#f5b800', goldInk: '#1a1203', green: '#3ddc97', amber: '#ffb020', red: '#ff5d5d' };
const BK_GOLD = { background: BK.gold, color: BK.goldInk, border: '1px solid ' + BK.gold, borderRadius: 2, padding: '7px 12px', font: '800 12px Inter, system-ui, sans-serif', cursor: 'pointer' };
const BK_SELECT = { background: BK.panel2, color: BK.ink, border: '1px solid ' + BK.line2, borderRadius: 2, padding: '5px 8px', fontSize: 12, fontWeight: 600 };
const BK_SUMMARY = { cursor: 'pointer', color: BK.ink2, fontWeight: 700, fontSize: 12 };
const BK_SUMMARY_BTN = { background: 'none', border: 0, color: BK.ink2, fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0 };
const BK_STATUS = {
  green: { background: BK.green, color: '#00170d', borderRadius: 2, padding: '3px 8px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' },
  amber: { background: BK.amber, color: '#1a1203', borderRadius: 2, padding: '3px 8px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' },
  red: { background: BK.red, color: '#1a0000', borderRadius: 2, padding: '3px 8px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' },
  muted: { background: BK.line2, color: '#ffffff', borderRadius: 2, padding: '3px 8px', fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em' },
};
const BK_TAG = {
  company: { marginLeft: 8, border: '1px solid ' + BK.line2, color: BK.ink2, borderRadius: 2, padding: '1px 6px', fontSize: 11, fontWeight: 700 },
  red: { marginLeft: 6, background: BK.red, color: '#1a0000', borderRadius: 2, padding: '1px 6px', fontSize: 11, fontWeight: 800 },
  amber: { background: BK.amber, color: '#1a1203', borderRadius: 2, padding: '2px 6px', fontSize: 11, fontWeight: 800 },
  amberBtn: { background: 'none', border: '1px solid ' + BK.amber, color: BK.amber, borderRadius: 2, padding: '1px 6px', fontSize: 11, fontWeight: 800, cursor: 'pointer' },
};
const BK_BTN = {
  plain: { background: BK.panel2, color: BK.ink, border: '1px solid ' + BK.line2, borderRadius: 2, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: 'pointer' },
  red: { background: BK.red, color: '#1a0000', border: '1px solid ' + BK.red, borderRadius: 2, padding: '6px 10px', fontSize: 12, fontWeight: 800, cursor: 'pointer' },
  amber: { background: BK.amber, color: '#1a1203', border: '1px solid ' + BK.amber, borderRadius: 2, padding: '4px 9px', fontSize: 11, fontWeight: 800, cursor: 'pointer' },
};
const BK_DANGER = { background: '#3a1114', color: '#ffd7d7', border: '1px solid ' + BK.red, borderRadius: 2, padding: '4px 9px', fontSize: 11, fontWeight: 700, cursor: 'pointer' };
const BK_MSG = {
  red: { marginTop: 8, background: '#3a1114', color: '#ffd7d7', border: '1px solid ' + BK.red, borderRadius: 2, padding: '7px 10px', fontSize: 12, fontWeight: 700 },
  amber: { marginTop: 8, background: '#3a2806', color: '#ffe7b3', border: '1px solid ' + BK.amber, borderRadius: 2, padding: '7px 10px', fontSize: 12, fontWeight: 700 },
  green: { marginTop: 8, background: '#0c2f22', color: '#d4ffe9', border: '1px solid ' + BK.green, borderRadius: 2, padding: '7px 10px', fontSize: 12, fontWeight: 700 },
};
// 5 Dec (Max): one look, Sync all, everything else under Housekeeping
const BK_LINE = { background: BK.panel, border: '1px solid ' + BK.line, borderRadius: 2, padding: '7px 10px', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 8 };
const BK_LINK = { background: 'none', border: 0, color: BK.ink3, fontSize: 11, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', padding: 0 };
const BK_TILE = { background: BK.panel, border: '1px solid ' + BK.line, borderRadius: 2, padding: '10px 12px', flex: '1 1 0', minWidth: 140 };
const BK_TILE_LABEL = { fontSize: 11, fontWeight: 800, color: BK.ink3, textTransform: 'uppercase', letterSpacing: '0.06em' };
const BK_TH = { textAlign: 'left', padding: '7px 8px', fontSize: 11, fontWeight: 800, color: BK.ink3, textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid ' + BK.line2, whiteSpace: 'nowrap' };
const BK_TD = { padding: '6px 8px', fontSize: 12, color: BK.ink, borderBottom: '1px solid ' + BK.line, verticalAlign: 'top' };
const BK_TOPIC = { width: '100%', textAlign: 'left', background: 'none', border: 0, color: BK.ink, padding: '9px 2px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 };
const BK_TAB = (on, tone) => ({ background: on ? (tone === 'amber' ? BK.amber : BK.ink) : BK.panel2, color: on ? '#000000' : (tone === 'amber' ? BK.amber : BK.ink2), border: '1px solid ' + (on ? (tone === 'amber' ? BK.amber : BK.ink) : BK.line2), borderRadius: 2, padding: '5px 11px', fontSize: 12, fontWeight: 800, cursor: 'pointer' });
const BK_SYNC = { background: 'none', color: BK.gold, border: '1px solid ' + BK.gold, borderRadius: 2, padding: '6px 11px', font: '800 12px Inter, system-ui, sans-serif', cursor: 'pointer' };
// v55.83-AIV (Max, 23 Dec: one section per bank, aligned columns; on the phone two lines per account) — the same cells, two layouts
const BK_ROWS_CSS = '.bkb-row{display:grid;grid-template-columns:minmax(150px,1.5fr) 64px 168px minmax(140px,1fr) 58px 92px 84px;column-gap:14px;align-items:center;padding:7px 12px;border-top:1px solid #303a46;font-size:13px;color:#fff}'
  + '.bkb-head{padding:5px 12px;font-size:11px;font-weight:800;color:#8b97a6;text-transform:uppercase;letter-spacing:.05em}.bkb-r{text-align:right;font-variant-numeric:tabular-nums}.bkb-ph{display:none}.bkb-wide{grid-column:1 / -1;padding:8px 0 4px}'
  + '@media(max-width:760px){.bkb-head{display:none}.bkb-row{grid-template-columns:56px minmax(0,1fr) auto;grid-template-areas:"m n d" "m s c" "m t g";column-gap:10px;row-gap:3px;padding:10px 12px;align-items:start}'
  + '.bkb-n{grid-area:n}.bkb-m{grid-area:m;font-size:15px}.bkb-t{grid-area:t}.bkb-s{grid-area:s}.bkb-c{grid-area:c}.bkb-d{grid-area:d}.bkb-g{grid-area:g}.bkb-ph{display:inline}.bkb-t:empty,.bkb-g:empty{display:none}}';
// "today 9:02 AM ET" for today, otherwise the ET date and time
const lastPullWords = (iso) => {
  if (!iso) { return 'never'; }
  try { if (etDateStr(new Date(iso)) === todayET()) { return 'today ' + fmtET(iso, 'time'); } } catch (e) {}
  return fmtET(iso, 'datetime');
};

export default function BankTab({ user, supabase, modulePerms, userProfile, onGoToBankReview }) {
  const { canViewBankBalances: seeBankBalances } = useBankVisibility();
  const [allConnections, setConnections] = useState([]);
  const connections = allConnections.filter(c => !bankCompanyId(c.wave_business_id));
  const [archivedConns, setArchivedConns] = useState([]); // GM 4 Dec — removed links, only so their kept lines can be SHOWN (tagged "old link")
  const [allAccounts, setPlaidAccts] = useState([]);
  const plaidAccts = allAccounts.filter(a => !bankCompanyId(a.wave_business_id));
  const [transactions, setTransactions] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  // v55.83-SG (Max Nov 12 10:09, screenshot: clicked Sync, saw nothing) — the answer was printed at the TOP of the page, far above
  // the button. It is now shown on the bank that was synced, right under the button.
  const [syncConn, setSyncConn] = useState(null);
  // 5 Dec (Max: "make it user friendly and clean and sharp") — a sync answer is ONE short line on the bank; the long explanation sits behind Details
  const [syncShort, setSyncShort] = useState('');
  // 5 Dec (Max: "I don't know how to sync anything") — ONE "Sync all banks" button; its answer is one line under the header
  const [syncAll, setSyncAll] = useState(null); // { busy, at, n, ok, text, sec } — sec: the one bank section it was pressed on (its answer shows there)
  const [bankFold, setBankFold] = useState({}); // v55.83-AIV — { section key: true } = folded
  const [mngOpen, setMngOpen] = useState({}); // v55.83-AIV — { account id: true } = its Manage row is open
  // 5 Dec (Max: "Put it under one heading ... where I can drill down") — Housekeeping and its topics start closed
  const [hkOpen, setHkOpen] = useState(false);
  const [hkTopic, setHkTopic] = useState({});
  const [dupInfo, setDupInfo] = useState(function noDupCountYet() { return null; });          // counts from the duplicate check (read)
  const [linkDupInfo, setLinkDupInfo] = useState(function noLinkDupCountYet() { return null; }); // counts from the duplicate-links picture (read)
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
  const [registryLoaded,setRegistryLoaded]=useState(false);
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
    var on = privateState(a) !== 'all'; // v55.83-AIV — the server marks every copy of the account (its statements and its bank link)
    if (!window.confirm(on ? 'Make account ··' + (a.mask || a.plaid_account_id) + ' PRIVATE? Its transactions will be hidden from everyone except you and people you give "Bank: See private accounts".' : 'Make account ··' + (a.mask || a.plaid_account_id) + ' visible to the team again?')) { return; }
    privCall({ action: 'set', plaid_account_id: a.plaid_account_id, private: on }).then(function (j) {
      if (j && j.ok) { setPrivAcc(function (p) { var n = Object.assign({}, p); [a.plaid_account_id].concat(j.copies || []).forEach(function (id) { n[id] = on; }); return n; }); putPrivMsg(a.plaid_account_id, { ok: true, text: on ? '✓ Now private — the team no longer sees its transactions.' : '✓ Visible to the team again.' }); }
      else { putPrivMsg(a.plaid_account_id, { ok: false, text: '⛔ Not changed: ' + ((j && j.error) || 'the server refused.') }); }
    }).catch(function (e) { putPrivMsg(a.plaid_account_id, { ok: false, text: '⛔ Not changed: ' + ((e && e.message) || 'could not reach the server.') }); });
    putPrivMsg(a.plaid_account_id, { ok: true, text: 'saving…' });
  };
  const canViewAllAccounts = isSuperAdmin || !!(modulePerms && modulePerms['bank.view_all_accounts'] === true); /* v55.83-UG (Max, Nov 18: "the admin should not just have access, i need to give him access") — only the super admin bypasses; admins/owners use their switches */
  const [privateLinks, setPrivateLinks] = useState([]);
  const [privateAccounts, setPrivateAccounts] = useState([]);
  const [extraCompanies, setExtraCompanies] = useState([]);
  const bankOnly = bankCompanyId(siloSel);
  const bankCompanies = bizRegistry.concat(extraCompanies);
  const extraLinks = bankOnly ? privateLinks.filter(c => c.wave_business_id === siloSel) : [];
  const companyCall = async (body) => {
    const res = await fetch('/api/accounting/statements', { method: 'POST', headers: await bankSessionHeaders(supabase, true), body: JSON.stringify(body) });
    return res.json();
  };
  useEffect(() => {
    let current = true;
    if (isSuperAdmin && !loading) companyCall({ action: 'private_bank_links' }).then(data => {
      if (!current) return;
      if (!data.ok) throw new Error();
      setPrivateLinks(data.links);
      setPrivateAccounts(data.accounts);
      setExtraCompanies(data.companies.filter(c => bankCompanyId(c.key)).map(c => ({ wave_business_id: c.key, label: c.name, is_production: true })));
    }).catch(() => { if (current) setError('The private bank company list could not be loaded. Refresh before adding a company.'); });
    else if (!isSuperAdmin) { setExtraCompanies([]); setPrivateLinks([]); setPrivateAccounts([]); }
    return () => { current = false; };
  }, [isSuperAdmin, loading]); // eslint-disable-line
  const bizLabel = (id) => { if (!id) return 'Unassigned'; const e = bankCompanies.find(b => b.wave_business_id === id); return e ? (e.label || id) : id; };
  const canManageLinks = isSuperAdmin || modulePerms?.['bank.connections'] === true;
  const [cardReport,setCardReport] = useState(null);
  const [checkingCards,setCheckingCards] = useState(false);
  const [cardError,setCardError] = useState('');
  async function checkCards(run) {
    if (!isSuperAdmin || checkingCards) return;
    setCheckingCards(true);
    setCardError('');
    try {
      const response = await fetch('/api/plaid/card-history', {
        method: run ? 'POST' : 'GET', headers: await bankSessionHeaders(supabase,true), cache: 'no-store'
      });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.cards)) throw new Error(data.error || 'Card history unavailable.');
      setCardReport(data.cards);
      if (run) await loadData();
    } catch (err) { setCardError(err.message || 'Could not check history. Try again.'); }
    finally { setCheckingCards(false); }
  }
  // v55.83-JX — connection-level assign via the service-role route (RLS-proof + schema-safe; the old
  // browser write tried assigned_at/assigned_by columns that don't exist on the live table → "Assign failed").
  const assignConnection = async (conn) => {
    const bizId = assignSel[conn.id];
    if (!bizId) { setError('Choose an accounting silo to assign this bank connection to.'); return; }
    setAssigning(true); setError(''); setSyncShort(''); setSyncConn(null);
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
  const deleteLinkButton = (conn) => canManageLinks && !isSharedLink(conn) && (
    <button type="button" onClick={() => removeBankLink(conn)} disabled={assigning || syncing}
      className="disabled:opacity-50" style={BK_DANGER}>
      Delete bank link
    </button>
  );
  const unlinkAccountButton = (account, conn) => canManageLinks && accountCompany(account, conn) && (
    accountCompany(account,conn)===activeBiz && <button type="button" onClick={() => accountCompany(account, conn) === 'RTM_BOOKS'
      ? setHistoryChoice({ conn, account }) : removeBankLink(conn, account)} disabled={assigning || syncing}
      aria-label={'Remove ' + (account.mask ? 'account ending in ' + account.mask : account.name || 'account') + ' from ' + bizLabel(accountCompany(account, conn))}
      className="disabled:opacity-50" style={BK_DANGER}>
      Remove from {bizLabel(accountCompany(account, conn))}
    </button>
  );
  // v55.83-IV — ACCOUNT-LEVEL assignment + repair via the service-role route (RLS-proof). Sets the
  // per-account silo AND restamps existing transactions for that account so 6338/6353 land correctly.
  const assignAccount = async (a) => {
    const bizId = acctAssignSel[a.plaid_account_id] || a.wave_business_id;
    if (!bizId) { setError('Choose a silo for this account.'); return; }
    setAssigning(true); setError(''); setSyncShort(''); setSyncConn(null);
    try {
      const res = await fetch('/api/accounting/bank-write', { method: 'POST', headers: await bankSessionHeaders(supabase, true), body: JSON.stringify({ action: 'assign_account_silo', connection_id:a.connection_id, initial_assignment:!a.wave_business_id, plaid_account_id: a.plaid_account_id, wave_business_id: bizId, user_id: (userProfile && userProfile.id) || null }) });
      const j = await res.json();
      // v55.83-AIV — the same account kept from statements moves with it (one row on the screen, one company)
      if (j && j.ok && a.wave_business_id) {
        for (const id of statementCopies(a)) {
          const copy = acctById[id];
          const res2 = await fetch('/api/accounting/bank-write', { method: 'POST', headers: await bankSessionHeaders(supabase, true), body: JSON.stringify({ action: 'assign_account_silo', connection_id: copy.connection_id, initial_assignment: false, plaid_account_id: id, wave_business_id: bizId, user_id: (userProfile && userProfile.id) || null }) });
          const j2 = await res2.json();
          if (!j2 || !j2.ok) { throw new Error('the bank link moved, but its statement lines did not: ' + ((j2 && j2.error) || 'unknown') + '. Press the button again.'); }
          j.restamped = (j.restamped || 0) + (j2.restamped || 0);
        }
      }
      if (!j || !j.ok) { setError('Account assign failed: ' + ((j && j.error) || 'unknown')); }
      else { setNotice('Account ··' + (a.mask || a.plaid_account_id) + ' assigned to ' + bizLabel(bizId) + (j.assigned ? '. The next history check will import available dates.' : ' — ' + (j.restamped || 0) + ' transaction(s) restamped.')); await loadData(); }
    } catch (e) { setError('Account assign failed: ' + ((e && e.message) || e)); }
    setAssigning(false);
  };
  useEffect(() => { fetchAllRows('wave_business_registry', '*').then((r) => setBizRegistry((r && r.data) || [])).catch(() => {}).finally(()=>setRegistryLoaded(true)); }, []);
  // v55.83-BU — know which Plaid environment is live (sandbox vs production) and
  // whether the keys are configured, so the UI tells the truth instead of a
  // hardcoded "Sandbox mode" label.
  const [plaidEnv, setPlaidEnv] = useState('');
  const [plaidStatus, setPlaidStatus] = useState(null);

  useEffect(() => {
    let alive = true;
    hubFetch('/api/plaid/env').then((r) => r.json()).then((d) => {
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
        // Older statement months can fall outside the newest 500 rows of the company.
        const allPages = _activeBizScope === 'RTM_BOOKS' || _activeBizScope === US_WAVE_BUSINESS_ID || _activeBizScope === 'NEXTRADE_BOOKS';
        const page = await (allPages ? _txq.range(offset, offset + 499) : _txq.limit(500));
        if (page.error) throw page.error;
        const rows = page.data || [];
        txns.push(...rows);
        if (!allPages || rows.length < 500) break;
      }
      // Use the same signed-in Supabase client as the existing list. Restrict
      // the lookup to named KTC categories already used on these Amex rows.
      if (_activeBizScope === US_WAVE_BUSINESS_ID) {
        const amexRows = txns.filter(t => t.wave_business_id === US_WAVE_BUSINESS_ID && t.bank_source === 'American Express' && t.classification);
        const keys = [...new Set(amexRows.map(t => t.classification))];
        if (keys.length) {
          try {
            const result = await supabase.from('expense_categories').select('key,label').in('key', keys);
            const names = new Map((result.data || []).map(c => [c.key, c.label]));
            amexRows.forEach(t => { t._ktcLabel = names.get(t.classification); });
          } catch { /* A missing label falls back to the saved category key. */ }
        }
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
  useAccountingRefresh(loadData, registryLoaded && !loading && !syncing);
  useEffect(() => { if(registryLoaded) loadData(); }, [loadData,registryLoaded]);

  // v55.83-KG (Max — "where is the toggle to go from one silo to the next") — keep the page-level silo
  // switcher in sync with the active accounting silo, and switching it re-scopes the whole Bank page.
  useEffect(() => {
    const company = getActiveWaveBusiness() || '';
    setSiloSel(company);
    if (company === 'RTM_BOOKS') setBackfillWin('all');
  }, []);
  function switchSilo(id) {
    if (importRunning) return;
    setImportOpen(false);
    if (bankCompanyId(id)) {
      setSiloSel(id);
      setBackfillWin('all');
      setShowOtherSilos(false);
      return;
    }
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
          if (bankCompanyId(chosenBiz) || bankOnly) switchSilo(chosenBiz);
          // v55.83-JT/JY — surface a backfill-date-not-saved OR account-not-assigned problem immediately.
          if (exData.backfill_saved === false && _bfStart) {
            setNotice('Bank connected, but the backfill start date (' + _bfStart + ') could not be saved — run sql/v55-83-JR-plaid-incremental-sync.sql, then use “Re-pull history” to backfill.');
          } else if (exData.accounts_assigned === false) {
            setError('Bank connected, but its accounts could not be auto-assigned to ' + bizLabel(chosenBiz) + (exData.account_assignment_error ? (' (' + exData.account_assignment_error + ')') : '') + '. Use “Manage” → “Move account to this company” on each account below to assign them.');
          }
          await loadData();
          // Auto-sync after connecting: a first connect should pull the full chosen backfill window.
          // TT — 'continue' sends NO start date, so the server starts from the last date already in the Hub (or, for an account
          // the Hub has never seen, from the window saved at connect). 'period' pulls exactly the requested period.
          if(exData.awaiting_assignment){setNotice('Bank connected. Confirm a company for each new account below. Existing owners are unchanged.');return;}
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

  // 5 Dec (Max: "one link per bank") — RECONNECT repairs the SAME bank link (the bank's own "update" sign-in). No second link is made,
  // so the bank never stops feeding an older one; the same accounts and lines carry on. After it, a normal sync runs.
  const reconnectBank = async (conn) => {
    setError(''); setNotice(''); setSyncShort(''); setSyncConn(conn.id);
    try {
      const linkRes = await fetch('/api/plaid/link', {
        method: 'POST',
        headers: await bankSessionHeaders(supabase, true),
        body: JSON.stringify({ user_id: user?.id || 'default', connection_id: conn.id }),
      });
      const linkData = await linkRes.json();
      if (linkData.error) { setError(linkData.error); return; }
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
        onSuccess: async () => { await syncTransactions(conn.id); },
        onExit: (err) => {
          if (err && (err.display_message || err.error_message)) { setError('The bank was not reconnected: ' + (err.display_message || err.error_message)); }
          else { setError('You closed the bank window before finishing. Nothing was changed.'); }
        },
      });
      handler.open();
    } catch (e) { setError('The bank was not reconnected: ' + ((e && e.message) || 'try again.')); }
  };

  // Sync transactions from Plaid
  // 5 Dec — it now also answers what happened ({ ok, data } / { error } / { pending }) so "Sync all banks" can say it in one line;
  // fromAll: no automatic retry while Plaid prepares (Sync all reports it instead). The request itself is unchanged.
  const syncTransactions = async (connId, attempt, deepPull, fromAll) => {
    attempt = attempt || 0;
    let answer = null;
    setSyncing(true); setSyncConn(connId); setSyncShort('');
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
        if (fromAll) { return { pending: true, message: data.message || 'Plaid is still preparing the transactions.' }; }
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
          setError('This bank needs a new sign-in before it will sync again. Press “Reconnect” on this bank: the same link is repaired and your existing transactions and matches are kept. (Bank says: ' + data.error + ')');
        } else {
          setError('Sync failed (Plaid: ' + data.error + ').');
        }
        setSyncing(false); return { error: data.needs_relink ? 'needs a new sign-in (press Reconnect on its card)' : String(data.error) };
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
      if (Number(data.card_copies_marked) > 0) { msg += ' ' + data.card_copies_marked + ' charge(s) of an additional card came in with the main card too: the second copy was marked as a duplicate, so each charge counts once.'; } // v55.83-AJV
      if (Number(data.card_copies_left) > 0) { msg += ' 🔍 ' + data.card_copies_left + ' charge(s) of an additional card are in the Hub twice, and somebody already worked on the second copy, so it was left as it is. Look at it in Bank Review.'; }
      if (Number(data.manual_deduped) > 0) { msg += ' 🚩 ' + data.manual_deduped + ' duplicate(s) already on the Hub (CSV import or the earlier bank link) — ignored, nothing doubled.'; }
      // v55.83-AIV — the statement and the bank link date the same payment one day apart
      if (Number(data.one_day_apart) > 0) { msg += ' ' + data.one_day_apart + ' of them stood one day earlier or later on an uploaded statement.'; }
      if (Number(data.same_amount_to_check) > 0) { msg += ' 🔍 ' + data.same_amount_to_check + ' new line(s) have the same amount as a statement line one day away, but other words. They were added; look at them under Housekeeping → Duplicate bank lines.'; }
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
      setSyncShort(syncShortLine(data));
      answer = { ok: true, data: data };
    } catch (e) { setError(e.message); answer = { error: (e && e.message) || 'could not reach the server' }; }
    setSyncing(false);
    return answer;
  };

  // 5 Dec (Max: "I don't know how to sync anything") — Sync all banks: the same Sync as each card, for every live bank card of this company,
  // one after another; then ONE plain line: how many new lines, per bank, or the first problem. The per-card Sync buttons stay.
  const syncAllBanks = async (targets, sec) => {
    if (!targets || !targets.length || syncing || (syncAll && syncAll.busy)) { return; }
    const perBank = {}; const order = []; let total = 0; let okN = 0; let firstErr = ''; let waiting = '';
    for (let i = 0; i < targets.length; i++) {
      const c = targets[i]; const name = c.institution_name || 'Bank';
      setSyncAll({ sec: sec || null, busy: true, at: i + 1, n: targets.length, text: 'Syncing ' + name + ' (' + (i + 1) + ' of ' + targets.length + ')…' });
      const r = await syncTransactions(c.id, 0, false, true);
      if (perBank[name] == null) { perBank[name] = 0; order.push(name); }
      if (r && r.ok) { okN++; const nl = r.data && r.data.new_lines != null ? Number(r.data.new_lines) || 0 : 0; perBank[name] += nl; total += nl; }
      else if (r && r.pending) { if (!waiting) { waiting = name + ': the bank is still preparing its lines — press Sync all banks again in a few minutes.'; } }
      else if (!firstErr) { firstErr = name + ': ' + ((r && r.error) || 'the sync did not finish'); }
    }
    setSyncConn(null); setSyncShort(''); setNotice(''); setError('');
    const parts = order.filter(n => perBank[n] > 0).map(n => n + ' ' + perBank[n]);
    let text = !okN ? '' : total > 0 ? 'Done — ' + total + ' new line' + (total === 1 ? '' : 's') + ': ' + parts.join(', ') + '.' : 'Done — nothing new from the banks.';
    if (waiting) { text += ' ' + waiting; }
    if (firstErr) { text += (text ? ' ' : '') + 'Not synced — ' + firstErr; }
    text = text.trim();
    setSyncAll({ sec: sec || null, busy: false, ok: !firstErr, text: text });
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
  // v55.83-AIV — a bank is its NAME (a link's bank id is read through the names seen with it): PNC's link and PNC's statements are one bank
  const bankKeyOf = bankKeys(connections.concat(archivedConns));
  const instOf = (c) => bankKeyOf(c);
  const acctKey = (a) => JSON.stringify([accountCompany(a, connById[a.connection_id]), instOf(connById[a.connection_id]), a.mask || a.plaid_account_id]);
  const excludedAccountIds = new Set(plaidAccts.filter(a => accountIsUnlinked(a, connById[a.connection_id])).map(a => a.plaid_account_id));
  const keptRtmAccountIds = new Set(plaidAccts.filter(a =>
    siloSel === 'RTM_BOOKS' && a.excluded_wave_business_id === siloSel && !a.hide_unlinked_transactions
  ).map(a => a.plaid_account_id));
  const hiddenRtmAccountIds = new Set(plaidAccts.filter(a =>
    siloSel === 'RTM_BOOKS' && a.excluded_wave_business_id === siloSel && a.hide_unlinked_transactions
  ).map(a => a.plaid_account_id));
  const waitingAccounts=plaidAccts.filter(a=>connById[a.connection_id]?.status==='active' && !a.wave_business_id && !a.excluded_wave_business_id);
  const linkedAccounts = plaidAccts.filter(a => !excludedAccountIds.has(a.plaid_account_id) && !waitingAccounts.includes(a));
  const canonicalByKey = {}; const supersededAcctIds = {}; const aliasIdsByKey = {};
  // 5 Dec (Max: "one link per bank") — the live copy of each real account is the one that RECEIVES lines (its newest line, or the
  // day its last good pull reached; a failed pull does not count — lib/bank-one-link signInCards), never the latest "last synced"
  // stamp: a pull that brings nothing still stamps that, which is how the silent KTC Chase link of 17 Nov kept being picked.
  const oneLink = signInCards(connections, linkedAccounts, transactions);
  // v55.83-AIV — the row of an account that has both stands on the bank link; its statement copy is the second one
  const keptByHand = (a) => connById[a.connection_id]?.status === 'manual';
  linkedAccounts.filter(a => activeConnIds[a.connection_id]).sort((a, b) => (keptByHand(a) ? 1 : 0) - (keptByHand(b) ? 1 : 0)).sort((a, b) => (oneLink.canonical[b.plaid_account_id] ? 1 : 0) - (oneLink.canonical[a.plaid_account_id] ? 1 : 0)).forEach(a => {
    const k = acctKey(a);
    if (!aliasIdsByKey[k]) { aliasIdsByKey[k] = []; }
    aliasIdsByKey[k].push(a.plaid_account_id);
    if (canonicalByKey[k]) { supersededAcctIds[a.plaid_account_id] = true; } else { canonicalByKey[k] = a.plaid_account_id; }
  });
  // v55.83-AIV — a statement copy of an account whose row stands on the bank link: { copy id: the row's id }. All its lines stay in view.
  const stmtTwinOf = {}; linkedAccounts.forEach(a => { if (supersededAcctIds[a.plaid_account_id] && keptByHand(a)) { stmtTwinOf[a.plaid_account_id] = canonicalByKey[acctKey(a)]; } });
  const statementCopies = (a) => Object.keys(stmtTwinOf).filter(id => stmtTwinOf[id] === a.plaid_account_id);
  const privateState = (a) => { const ids = aliasIdsByKey[acctKey(a)] || [a.plaid_account_id]; const n = ids.filter(id => privAcc[id]).length; return !n ? '' : n === ids.length ? 'all' : 'some'; };
  const connHasCanonical = {}; linkedAccounts.forEach(a => { if (!supersededAcctIds[a.plaid_account_id]) { connHasCanonical[a.connection_id] = true; } });
  const supersededConnIds = {}; connections.forEach(c => { const has = linkedAccounts.some(a => a.connection_id === c.id); if (has && !connHasCanonical[c.id]) { supersededConnIds[c.id] = true; } });
  // newest posted date across ALL aliases of a real account (so the canonical row tells the true freshness).
  const newestForKey = (k) => { let nd = ''; const ids = aliasIdsByKey[k] || []; transactions.forEach(t => { if (ids.indexOf(t.account_id) >= 0) { const d = String(t.posted_date || t.date || '').slice(0, 10); if (d > nd) { nd = d; } } }); return nd; };
  // if the user had a now-superseded (old alias) OR archived-connection account selected, fall back to All
  // so they see the fresh data (v55.83-KM — an archived link's account must never stay selected/listed).
  const effAcctFilter = (function () {
    if (acctFilter === 'all') { return 'all'; }
    if (keptRtmAccountIds.has(acctFilter)) { return acctFilter; }
    if (stmtTwinOf[acctFilter]) { return stmtTwinOf[acctFilter]; } // v55.83-AIV — picked by its statement copy: the one row holds both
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
    if (stmtTwinOf[t.account_id]) { return Object.assign({}, t, { account_id: stmtTwinOf[t.account_id] }); } // v55.83-AIV — statement lines: always shown, under the one row
    var dup = !!canonFp[txnFp(t)];
    if (dup && !t.matched_invoice_id) { reconHiddenDup++; return null; } // clean re-pulled duplicate → drop
    if (t.matched_invoice_id) { reconKeptMatched++; } else { reconKeptUnique++; }
    return Object.assign({}, t, { account_id: canonAcctOf(t.account_id) }); // keep; show under the canonical account
  }).filter(Boolean);
  const reconKeptOld = reconKeptUnique + reconKeptMatched;
  const amexCopies = ktcAmexDisplayCopies(
    reconciledTxns.filter(t => !excludedAccountIds.has(t.account_id) &&
      (t._oldLink || !t.connection_id || activeConnIds[t.connection_id])),
    id => acctById[id]?.mask, US_WAVE_BUSINESS_ID
  );
  const scopedTxns = reconciledTxns.filter(t => {
    if (amexCopies.has(t)) return false;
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
  const ledgerPage=useTransactionPages([siloSel,view,acctFilter,viewRange])(filtered.length);
  const oldLinkInScope = scopedTxns.filter(t => t._oldLink).length;

  // Pending lines and marked duplicates never count in these totals.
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

  // 5 Dec (Max: bank clean) — the company split and the cards, worked out once for the header (Sync all banks, Last pull) and the cards
  // v55.83-JY / KF — each ACCOUNT shows under its own company (one sign-in can hold two companies' accounts). The active company
  // is the main area; other companies' accounts sit in a collapsed area so nobody syncs or repairs the wrong company's bank.
  var activeBiz = getActiveWaveBusiness();
  var effSilo = accountCompany;
  var acctsByConn = function (c) { return linkedAccounts.filter(function (a) { return a.connection_id === c.id; }); };
  var hasKnownAccounts = c => plaidAccts.some(a => a.connection_id === c.id);
  var isSharedLink = c => new Set(plaidAccts.filter(a => a.connection_id === c.id).map(a => effSilo(a, c))).size > 1;
  var acctActive = function (a, c) { var s = effSilo(a, c); return activeBiz === 'RTM_BOOKS' ? s === activeBiz : !s || s === activeBiz; };
  var acctOther = function (a, c) { var s = effSilo(a, c); return s && s !== activeBiz; };
  var connHasActive = function (c) { var x = acctsByConn(c); if (!x.length) { return !hasKnownAccounts(c) && (c.wave_business_id === activeBiz || (!c.wave_business_id && activeBiz !== 'RTM_BOOKS')); } return x.some(function (a) { return acctActive(a, c); }); };
  var connHasOther = function (c) { var x = acctsByConn(c); if (!x.length) { return !hasKnownAccounts(c) && c.wave_business_id && c.wave_business_id !== activeBiz; } return x.some(function (a) { return acctOther(a, c); }); };
  // v55.83-KK — a link whose accounts are ALL older copies of a newer link's accounts is "fully superseded": it is no card of its
  // own any more; it sits under its card's ▸ Older links with all its buttons.
  var thisSilo = connections.filter(function (c) { return connHasActive(c) && !supersededConnIds[c.id]; });
  var otherSilo = connections.filter(function (c) { return connHasOther(c) && !supersededConnIds[c.id]; });
  var dupConns = connections.filter(function (c) { return supersededConnIds[c.id] && connHasActive(c); });
  var cardOf = {}; oneLink.cards.forEach(function (card) { card.links.forEach(function (l) { cardOf[l.id] = card; }); });
  var cardsFor = function (list) { var seen = {}; var out = []; list.forEach(function (c) { var card = cardOf[c.id]; if (card && !seen[card.key]) { seen[card.key] = true; out.push(card); } }); return out; };
  var activeCards = cardsFor(thisSilo.concat(dupConns));
  var otherCards = cardsFor(otherSilo);
  // v55.83-AIV (Max, 23 Dec: "why arent these going under their respective banks in separate sections") — one section per bank
  var bankSections = sectionsByBank(activeCards, bankKeyOf);

  // the live links "Sync all banks" pulls: the live link of each bank card of this company (never an older, removed or statement-only link)
  const syncTargets = bankOnly ? extraLinks.filter(isLive) : activeCards.map(function (card) { return card.primary; }).filter(function (c) { return c && isLive(c) && !supersededConnIds[c.id] && (!!c.wave_business_id || acctsByConn(c).length > 0); });
  // "Last pull": the newest last_synced across this company's live links
  let lastPullIso = ''; (bankOnly ? extraLinks : thisSilo).forEach(function (c) { if (isLive(c) && c.last_synced && String(c.last_synced) > lastPullIso) { lastPullIso = String(c.last_synced); } });
  // Housekeeping: everything that is not the banks or the lines sits under one closed heading, one drill-down per topic
  const unassigned = siloSel === 'RTM_BOOKS' ? [] : connections.filter(function (c) { return !c.wave_business_id; });
  const plaidProblem = !!plaidStatus && (plaidEnv !== 'production' || plaidStatus.hasKeys === false); // normal (production, keys set) needs no message
  const siloReg = (function () { var r = null; bizRegistry.forEach(function (b) { if (b.wave_business_id === activeBiz) r = b; }); return r; })();
  const siloWarn = activeBiz !== 'RTM_BOOKS' && (!siloReg || siloReg.is_production === false || siloReg.writes_enabled !== true); // Test, unregistered or writes off
  const oldLinesNote = reconHiddenDup > 0 || reconKeptOld > 0 || oldLinkShown > 0 || oldLinkCopiesHidden > 0 || oldLinkDupHidden > 0;
  const [importOpen, setImportOpen] = useState(false);
  const [importRunning, setImportRunning] = useState(false);
  const openImporter = () => {
    setImportOpen(true);
    requestAnimationFrame(() => document.getElementById('bank-import-transactions')?.scrollIntoView({ block: 'center' }));
  };
  const canImportStatement = isSuperAdmin || !!(modulePerms && modulePerms['bank.connections'] === true);
  const dupShown = siloSel !== 'RTM_BOOKS' && dupInfo; // the duplicate-lines check is not on the RTM view (as before), so its count is not either
  const dupNeeds = dupShown && dupInfo.groups ? dupInfo.groups : 0;
  const parkedNeeds = dupShown && dupInfo.parked ? 1 : 0;
  const linkNeeds = linkDupInfo && linkDupInfo.needs ? linkDupInfo.needs : 0;
  const needN = dupNeeds + parkedNeeds + linkNeeds + unassigned.length + (plaidProblem ? 1 : 0);
  const hkChecking = siloSel !== 'RTM_BOOKS' && !dupInfo;
  const renderTopic = function (key, title, count, needs, body, hidden) {
    var open = hkTopic[key] === true;
    return (
      <div key={key} data-topic={key} style={{ borderTop: '1px solid ' + BK.line, display: hidden ? 'none' : 'block' }}>
        <button type="button" aria-expanded={open} onClick={function () { setHkTopic(function (p) { var n = Object.assign({}, p); n[key] = !open; return n; }); }} style={BK_TOPIC}>
          <span style={{ fontWeight: 800, width: 12 }}>{open ? '▾' : '▸'}</span>
          <span style={{ fontWeight: 700 }}>{title}</span>
          {needs && <span style={BK_STATUS.amber}>Needs a look</span>}
        </button>
        <div style={{ display: open ? 'block' : 'none', padding: '2px 0 12px 22px', fontSize: 12, color: BK.ink2 }}>{body}</div>
      </div>
    );
  };

  return (
    <div data-testid="bank-screen" style={{ background: BK.bg, color: BK.ink, border: '1px solid ' + BK.line, borderRadius: 2, padding: 14, fontFamily: 'Inter, system-ui, sans-serif' }}>
      {/* 1. HEADER: title · company · Sync all banks · + Connect bank, and one grey line that says how syncing works */}
      <div className="flex items-center gap-2 flex-wrap" style={{ borderBottom: '1px solid ' + BK.line2, paddingBottom: 10 }}>
        <h2 style={{ font: '800 20px Inter, system-ui, sans-serif', color: BK.ink, margin: 0, letterSpacing: '-0.01em' }}>Bank</h2>
        <span style={{ flex: 1 }} />
        <label style={{ fontSize: 11, fontWeight: 700, color: BK.ink3 }}>Company</label>
        <select value={siloSel} disabled={importRunning} onChange={function (e) { switchSilo(e.target.value); }} style={BK_SELECT} title="Switch company. The bank accounts below change to that company's.">
          {bankCompanies.length === 0 ? <option value="">(loading companies…)</option> : null}
          {bankCompanies.map(function (b) { return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' · Test' : '')}</option>; })}
        </select>
        {isSuperAdmin && <BankCompanyForm submit={companyCall} onCreated={c => {
          setExtraCompanies(list => list.concat({ wave_business_id: c.key, label: c.name, is_production: true }));
          switchSilo(c.key);
        }} />}
        <button type="button" onClick={function () { syncAllBanks(syncTargets); }} disabled={syncing || assigning || syncTargets.length === 0 || !!(syncAll && syncAll.busy)}
          title={syncTargets.length ? 'Pull new lines now for every bank of this company, one after another.' : 'No live bank link for this company yet.'}
          className="disabled:opacity-50" style={{ ...BK_GOLD, padding: '9px 18px', fontSize: 14 }}>
          {syncAll && syncAll.busy ? 'Syncing ' + syncAll.at + ' of ' + syncAll.n + '…' : 'Sync all banks'}
        </button>
        <button type="button" onClick={function () { setError(''); setConnectBizSel(siloSel || getActiveWaveBusiness() || ''); setConnectModalOpen(true); }} style={{ ...BK_BTN.plain, padding: '8px 12px', fontSize: 12 }}>
          + Connect bank
        </button>
        {canImportStatement && !bankOnly && <button type="button" onClick={openImporter}
          aria-expanded={importOpen} style={{ ...BK_GOLD, padding: '9px 14px' }}>Import transactions</button>}
      </div>
      {canImportStatement && !bankOnly && importOpen && <div id="bank-import-transactions" style={{ colorScheme: 'light' }}>
        <StatementImport key={siloSel} companyId={siloSel || undefined} userProfile={userProfile} canUse={canImportStatement}
          defaultOpen onRunningChange={setImportRunning} onClose={() => setImportOpen(false)} onImported={() => loadData()} onViewTransactions={viewAccountHistory} />
      </div>}
      <div data-testid="bank-sync-line" style={{ marginTop: 8, fontSize: 12, color: BK.ink3 }}>
        The Hub pulls new bank lines by itself every 2 hours. Last pull: <b style={{ color: BK.ink2 }}>{lastPullWords(lastPullIso || null)}</b>. Press Sync all banks to pull now.
      </div>
      {!bankOnly && canManageLinks && waitingAccounts.length>0 && <section style={{...BK_MSG.amber,marginTop:10}}>
        <b>Choose a company for each new account ({waitingAccounts.length})</b>
        <p>New imports wait here until you confirm. Other accounts stay connected. Check each number against your bank.</p>
        {waitingAccounts.map(a=>{
          const c=connById[a.connection_id];
          const picked=acctAssignSel[a.plaid_account_id];
          const possible=[...new Set(plaidAccts.filter(x=>a.mask && x.mask===a.mask && x.wave_business_id && x.type===a.type && x.subtype===a.subtype &&
            !x.excluded_wave_business_id && connById[x.connection_id]?.institution_name===c.institution_name).map(x=>bizLabel(x.wave_business_id)))];
          return <div key={a.plaid_account_id} className="flex gap-2 items-center flex-wrap py-2">
            <b>{c.institution_name} · {a.name||a.subtype} ··{a.mask||'unknown'}</b>
            {possible.length>0 && <span>Same ending in {possible.join(' / ')} · verify ownership</span>}
            <select style={BK_SELECT} aria-label={'Owner of account ending '+a.mask} value={picked||''}
              onChange={e=>{const value=e.target.value;setAcctAssignSel(prev=>({...prev,[a.plaid_account_id]:value}));}}>
              <option value="">Select company</option>
              {bizRegistry.map(b=><option key={b.wave_business_id} value={b.wave_business_id}>{b.label}</option>)}
            </select>
            <button type="button" style={BK_BTN.plain} disabled={!picked||assigning||syncing}
              onClick={()=>{if(window.confirm('Assign only '+c.institution_name+' ··'+a.mask+' to '+bizLabel(picked)+' for future imports?'))assignAccount(a);}}>Confirm owner</button>
          </div>;
        })}
      </section>}
      {!bankOnly && isSuperAdmin && connections.some(isSharedLink) && <details style={{marginTop:12,color:BK.ink,fontSize:13}}>
        <summary style={{...BK_SUMMARY,fontWeight:750}}>Shared bank logins · Account owners</summary>
        <p style={{margin:'7px 0'}}>Each account syncs to its own company. Keep the other accounts selected at the bank.</p>
        {connections.filter(isSharedLink).map(c=><div key={c.id}>
          <strong>{c.institution_name}</strong>
          {acctsByConn(c).map(a=><div key={a.plaid_account_id} style={{padding:5,borderBottom:'1px solid '+BK.line}}>
            {a.name||a.subtype} ··{a.mask} → <b style={{color:BK.green}}>{bizLabel(a.wave_business_id)}</b>
          </div>)}
        </div>)}
      </details>}
      {isSuperAdmin && <BankAccountHistory supabase={supabase} companyName={bizLabel} syncing={syncing} onSync={loadData} />}
      {isSuperAdmin && <details style={{marginTop:10,fontSize:13}} onToggle={e=>{if(e.currentTarget.open && !cardReport) checkCards(false);}}>
        <summary style={{...BK_SUMMARY,fontWeight:700}}>Credit card history · All available dates</summary>
        <p style={{margin:'8px 0'}}>History checks run automatically. The dates below cover posted transactions available from each bank. Months count distinct months with activity.</p>
        <button type="button" disabled={checkingCards || syncing} style={BK_BTN.plain} onClick={()=>checkCards(true)}>
          {checkingCards?'Checking card history…':'Check all credit cards now'}
        </button>
        <span style={{marginLeft:8}}>All companies · skips existing entries</span>
        {cardError && <div role="alert" style={{color:BK.red}}>{cardError}</div>}
        {cardReport && <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',marginTop:8}}>
          <thead><tr>{['Card','Company','Posted dates','Months','Posted entries','Already in Hub','Added','Last check (ET)','Plaid history','Hub check'].map(h=><th key={h} style={{padding:6}}>{h}</th>)}</tr></thead>
          <tbody>{cardReport.map((row,i)=>{
            const words={scheduled:'Scheduled',checking:'Checking…',preparing:'Bank preparing history · retries automatically',verified:'Available entries verified',available_only:'Shorter history returned · check earlier statements',review:'Review '+row.held+' unmatched entries',reconnect:'Reconnect this card',check_card:'Check card assignment',unconfirmed:'Awaiting bank confirmation'};
            return <tr key={i} style={{borderTop:'1px solid '+BK.line}}>
              {[row.bank+' ••'+row.mask,bizLabel(row.company),row.oldest?row.oldest+' – '+row.newest:'—',row.months??'—',row.posted??'—',row.matched??'—',row.added??'—',
                row.checked?new Date(row.checked).toLocaleString('en-US',{timeZone:'America/New_York',dateStyle:'short',timeStyle:'short'}):'—',
                row.provider==='HISTORICAL_UPDATE_COMPLETE'?'Ready':row.state==='preparing'?'Preparing':'Unconfirmed',words[row.state]||'Retry scheduled'].map((v,j)=>
                <td key={j} style={{padding:6,color:j===9?(row.state==='verified'?BK.green:BK.ink2):BK.ink}}>{v}</td>)}
            </tr>;
          })}</tbody></table>{cardReport.length===0 && <p>No connected credit cards.</p>}</div>}
      </details>}
      {syncAll && !syncAll.sec && (syncAll.busy || syncAll.text) && (
        <div role="status" style={{ ...BK_LINE, borderColor: syncAll.busy ? BK.line2 : syncAll.ok ? BK.green : BK.red, color: syncAll.busy ? BK.ink2 : syncAll.ok ? BK.green : BK.red }}>
          <span style={{ flex: 1 }}>{syncAll.text}</span>
          {!syncAll.busy && <button type="button" onClick={() => setSyncAll(null)} style={BK_LINK}>dismiss</button>}
        </div>
      )}

      {/* SiloBanner only when something is off: a Test company, an unregistered one, or writes switched off */}
      {!bankOnly && siloWarn && (
        <div style={{ marginTop: 10 }}>
          <SiloBanner
            registered={!!siloReg}
            isTest={!!(siloReg && siloReg.is_production === false)}
            canWrite={!!(siloReg && siloReg.writes_enabled === true)}
            label={siloReg ? (siloReg.label || activeBiz) : (activeBiz ? ('Business ' + String(activeBiz).slice(0, 8)) : 'No business selected')}
          />
        </div>
      )}

      {/* one slim line for an error or a message, dismissable */}
      {error && (
        <div role="alert" style={{ ...BK_LINE, borderColor: BK.red, color: BK.red }}>
          <span style={{ flex: 1 }}>{error}</span> <button onClick={() => setError('')} style={BK_LINK}>dismiss</button>
        </div>
      )}
      {notice && !(syncShort && syncConn) && (
        <div style={{ ...BK_LINE, color: BK.ink }}>
          <span style={{ flex: 1 }}>{notice}</span> <button onClick={() => setNotice('')} style={BK_LINK}>dismiss</button>
        </div>
      )}

      {historyChoice && (
        <div className="fixed inset-0 z-[210] flex items-start justify-center p-4" style={{ background: 'rgba(0,0,0,0.7)' }}>
          <div role="dialog" aria-modal="true" aria-labelledby="unlink-history-title" className="max-w-md w-full p-4" style={{ background: BK.panel, color: BK.ink, border: '1px solid ' + BK.line2, borderRadius: 2 }}>
            <h3 id="unlink-history-title" className="font-bold">Remove {historyChoice.account.mask ? '••' + historyChoice.account.mask : historyChoice.account.name || 'account'} from RTM</h3>
            <p className="text-sm mt-2" style={{ color: BK.ink2 }}>Choose whether past transactions should appear in RTM Transactions and its totals. You can change this later.</p>
            <div className="flex flex-wrap gap-2 mt-4">
              {[false, true].map(hide => (
                <button key={String(hide)} type="button" style={{ ...BK_BTN.plain, padding: '6px 12px', fontSize: 13 }}
                  onClick={() => { setHistoryChoice(null); removeBankLink(historyChoice.conn, historyChoice.account, hide); }}>
                  {hide ? 'Hide past transactions' : 'Keep past transactions'}
                </button>
              ))}
              <button type="button" style={{ ...BK_LINK, fontSize: 13 }} onClick={() => setHistoryChoice(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {connectModalOpen && (
        <div className="fixed inset-0 z-[210] flex items-start justify-center" style={{ padding: 16, background: 'rgba(0,0,0,0.75)' }} onClick={function () { setConnectModalOpen(false); }}>
          <div onClick={function (e) { e.stopPropagation(); }} style={{ maxWidth: 480, width: '100%', background: BK.panel, color: BK.ink, border: '1px solid ' + BK.line2, borderRadius: 2 }}>
            <div className="flex justify-between items-center" style={{ borderBottom: '1px solid ' + BK.line2, padding: '14px 20px' }}>
              <div className="text-base font-extrabold">Which company are you connecting?</div>
              <button onClick={function () { setConnectModalOpen(false); }} className="text-xl font-bold" style={{ width: 32, height: 32, background: 'none', border: 0, color: BK.ink, cursor: 'pointer' }}>✕</button>
            </div>
            <div className="p-4">
              <p className="text-xs mb-3" style={{ color: BK.ink2 }}>One sign-in can cover KTC, RTM and Nextrade. Keep existing bank permissions in place. After connecting, confirm the company for each new account in the Hub.</p>
              {bankCompanies.length === 0 ? (
                <div className="p-3 text-sm font-semibold" style={{ ...BK_MSG.amber, marginTop: 0 }}>No Wave businesses are registered yet. Register one in Accounting → Wave Import before connecting a bank.</div>
              ) : (
                <div className="space-y-2">
                  {bankCompanies.map(function (b) {
                    var sel = connectBizSel === b.wave_business_id;
                    var isTest = b.is_production === false;
                    return (
                      <button key={b.wave_business_id} onClick={function () { setConnectBizSel(b.wave_business_id); }}
                        className="w-full text-left px-3 py-2 flex items-center justify-between"
                        style={{ background: sel ? BK.panel2 : BK.bg, border: '2px solid ' + (sel ? BK.gold : BK.line), borderRadius: 2, color: BK.ink, cursor: 'pointer' }}>
                        <span className="font-bold text-sm">{b.label || b.wave_business_id}</span>
                        <span style={isTest ? BK_STATUS.amber : BK_STATUS.green}>{isTest ? 'TEST' : 'PRODUCTION'}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {bankCompanyId(connectBizSel) && <p style={BK_MSG.amber}>Select only accounts belonging to {bizLabel(connectBizSel)} in Plaid. Use a separate connection for each company.</p>}
              {/* v55.83-JT — explicit BACKFILL window chosen BEFORE opening Plaid Link. */}
              <div className="mt-3 pt-3" style={{ borderTop: '1px solid ' + BK.line }}>
                <label className="block text-[12px] font-bold mb-1" style={{ color: BK.ink }}>Which transactions to bring in</label>
                <label className="flex items-start gap-2 text-[12px] mb-1 cursor-pointer" style={{ color: BK.ink2 }}>
                  <input type="radio" name="connectFrom" checked={connectFrom === 'continue'} onChange={function () { setConnectFrom('continue'); }} className="mt-0.5" />
                  <span><b>Continue from the last date already in the Hub</b> (recommended) — for an account the Hub already has, only transactions from its newest date onward come in (a week of overlap; anything already there is ignored, never doubled).</span>
                </label>
                <label className="flex items-start gap-2 text-[12px] mb-2 cursor-pointer" style={{ color: BK.ink2 }}>
                  <input type="radio" name="connectFrom" checked={connectFrom === 'period'} onChange={function () { setConnectFrom('period'); }} className="mt-0.5" />
                  <span><b>Pull a period I choose</b> — brings in exactly the period below, even if older lines are already in the Hub (duplicates are still ignored).</span>
                </label>
                <div className="text-[11px] font-bold mb-1" style={{ color: BK.ink3 }}>{connectFrom === 'continue' ? 'For an account the Hub has never had, start from:' : 'Period to pull:'}</div>
                <select value={backfillWin} onChange={function (e) { setBackfillWin(e.target.value); }} className="w-full" style={{ ...BK_SELECT, padding: '7px 8px', fontSize: 13 }}>
                  <option value="30">Last 1 month</option>
                  <option value="90">Last 3 months</option>
                  <option value="180">Last 6 months</option>
                  <option value="365">Last 1 year</option>
                  <option value="cy">Current year (Jan 1 →)</option>
                  <option value="all">All available (~2 years)</option>
                  <option value="custom">Custom start date…</option>
                </select>
                {backfillWin === 'custom' && (
                  <input type="date" value={backfillCustom} onChange={function (e) { setBackfillCustom(e.target.value); }} className="mt-2" style={BK_SELECT} />
                )}
                <div className="text-[11px] mt-1" style={{ color: BK.ink3 }}>{connectFrom === 'continue' ? <span>Accounts already in the Hub: from their <b>last date</b> to today. New accounts: from <b>{backfillStartDate()}</b> to today. After connecting, the message shows the date it continued from.</span> : <span>Will pull transactions from <b>{backfillStartDate()}</b> to today.</span>} You can pull more later with “Deep re-pull history”. Normal Sync afterward is incremental (pulls forward automatically).</div>
              </div>
            </div>
            <div className="flex justify-end gap-2 p-3" style={{ borderTop: '1px solid ' + BK.line }}>
              <button onClick={function () { setConnectModalOpen(false); }} style={{ ...BK_BTN.plain, padding: '8px 14px', fontSize: 13 }}>Cancel</button>
              <button onClick={function () { var biz = connectBizSel; setConnectModalOpen(false); connectBank(biz); }} disabled={!connectBizSel} className="disabled:opacity-50" style={{ ...BK_GOLD, padding: '8px 14px', fontSize: 13 }}>Continue to Plaid (backfill {backfillLabel()}) →</button>
            </div>
          </div>
        </div>
      )}

      {bankOnly ? <section aria-label="Company bank accounts" style={{ marginTop: 16 }}>
        {syncShort && <div role="status">{syncShort}</div>}
        <h3 style={{ fontWeight: 700 }}>{bizLabel(siloSel)} · Private bank accounts</h3>
        <p>Use Bank reconciliation &amp; statements in the Tax portal to open statements and reconcile this company.</p>
        {!extraLinks.length && <p>No bank connected. Choose + Connect bank and select only this company’s accounts.</p>}
        {extraLinks.map(c => <div key={c.id} style={{ marginTop: 10, padding: 12, border: '1px solid ' + BK.line }}>
          <b>{c.institution_name}</b> · {c.status} · Last sync {c.last_synced ? fmtET(c.last_synced, 'date') : 'never'}
          <button type="button" style={{ ...BK_BTN.plain, marginLeft: 8 }} disabled={syncing || !!syncAll?.busy} onClick={() => syncTransactions(c.id)}>Sync</button>
          {privateAccounts.filter(a => a.connection_id === c.id && a.wave_business_id === siloSel).map((a, i) =>
            <div key={i} style={{ marginTop: 6 }}>{a.name || a.type} ··{a.mask} · {a.iso_currency}</div>)}
        </div>)}
      </section> : <>
      {/* 2. BANKS — v55.83-AIV (Max, 23 Dec: "why arent these going under their respective banks in separate sections"). ONE section per
          bank: its sign-ins and the accounts kept from statements together, every account once, in aligned columns (lib/bank-sections).
          Inside, as since 5 Dec, links of the same bank whose accounts share a last 4 are one sign-in, and each account is shown from the
          link that really receives its lines (lib/bank-one-link signInCards). Heading: bank, accounts, one status word, newest line, Sync. Everything long (sync details, link notes, duplicate accounts, older links) sits behind a small ▸,
          collapsed. Display only: every line stays where it is, and every button is still there, one click deeper. */}
      <div data-testid="bank-sign-ins" style={{ marginTop: 12, color: BK.ink }}>
        <style dangerouslySetInnerHTML={{ __html: BK_ROWS_CSS }} />

        {connections.length === 0 ? (
          <div className="text-center py-6" style={{ color: BK.ink3 }}>
            <p className="text-xs">No banks connected yet. Press “+ Connect bank” at the top to link one.</p>
            {plaidEnv === 'sandbox' && (
              <p className="text-[10px] mt-1">Test mode: log in with user_good / pass_good (not a real bank)</p>
            )}
          </div>
        ) : (() => {
          var nowMs = Date.now();
          var fmtDay = function (x) { return x ? fmtET(x, 'date') : 'date unknown'; };
          // what a link holds for this area: its accounts of this company, those shown as the live copy, and the older copies
          var linkScope = function (c, mode) {
            var allAccts = acctsByConn(c);
            var companyAccounts = allAccts.filter(a => mode === 'other' ? acctOther(a, c) : acctActive(a, c));
            var accts = companyAccounts.filter(a => !supersededAcctIds[a.plaid_account_id]);
            var duplicateAccounts = companyAccounts.filter(a => supersededAcctIds[a.plaid_account_id]);
            return { allAccts, companyAccounts, accts, duplicateAccounts };
          };
          // the answer of a sync / the link's own notes, on the link they belong to (long sentences: inside ▸ Details)
          var linkNotes = function (c, replacedBy) {
            return (
              <>
                {/* v55.83-SG — why this bank is not updating, ON the bank */}
                {c.last_sync_status === 'error' && c.last_sync_error && !(syncConn === c.id && (error || syncing)) && (
                  <div style={BK_MSG.red}>
                    ⛔ The last sync of this bank failed: {c.last_sync_error}{/login|expir|credential/i.test(c.last_sync_error) ? ' Press “Reconnect” and sign in to this bank again (your transactions and matches are kept).' : ''}</div>
                )}
                {/* v55.83-ABL — the sync worked, with something to know (5 Dec: a link a newer link has taken over gets the plain words instead) */}
                {c.last_sync_status === 'ok' && c.last_sync_error && !(syncConn === c.id && (error || syncing)) && (
                  <div style={BK_MSG.amber}>
                    ⚠ {replacedBy ? quietOlderLinkText(replacedBy, fmtDay) : c.last_sync_error}</div>
                )}
                {/* 4 Dec (review a04ea90f) — a sync that ended 'partial' (pending lines it could not settle) said nothing on the bank */}
                {c.last_sync_status === 'partial' && !(syncConn === c.id && (error || syncing)) && (
                  <div style={BK_MSG.amber}>
                    ⚠ The last sync of this bank finished, but some pending lines need a person to look at them{c.last_sync_error ? (': ' + c.last_sync_error) : '.'}</div>
                )}
              </>
            );
          };
          // the short answer of the sync just run on this link (one line); the full text sits behind ▸ Details
          var syncAnswer = function (c) {
            return (
              <>
                {syncConn === c.id && !syncing && error && (
                  <div style={BK_MSG.red}>⛔ {error}</div>
                )}
                {syncConn === c.id && !syncing && !error && notice && (
                  <div style={BK_MSG.green}>
                    <span style={{ fontWeight: 800 }}>{syncShort || '✓ Done'}</span>
                    <details style={{ marginTop: 4 }}><summary style={BK_SUMMARY}>Details</summary><div style={{ fontWeight: 500, marginTop: 4 }}>{notice}</div></details>
                  </div>
                )}
              </>
            );
          };
          // v55.83-AIV — one account, one row, the same columns in every bank. a = the copy the row stands on (the bank link when there is one)
          var accountRow = function (a, c, mode) {
            var nm = a.name || a.official_name || (a.subtype ? (String(a.subtype).charAt(0).toUpperCase() + String(a.subtype).slice(1)) : 'Account');
            var cnt = reconciledTxns.filter(function (t) { return t.account_id === a.plaid_account_id; }).length;
            var oldCnt = reconciledTxns.filter(function (t) { return t._oldLink && t.account_id === a.plaid_account_id; }).length; // GM 4 Dec — included in cnt, shown apart
            var newestD = newestForKey(acctKey(a)); // v55.83-KK — newest across all aliases of this real account
            // 5 Dec (GM: Max read "Behind 26 days" as out of sync) — a quiet account is not a broken one: the row shows its last line in plain
            // grey; a warning tag shows only when the LINK itself is not pulling, failed, or needs a new sign-in (lib/bank-one-link accountLinkTag)
            var linkTag = accountLinkTag(c, { now: Date.now(), fmtDate: function (x) { return fmtET(x, 'date'); }, linkNewest: linkNewestDate(c, transactions.filter(function (t) { return t.connection_id === c.id; })) });
            var from = linesComeFrom(aliasIdsByKey[acctKey(a)] || [a.plaid_account_id], isLive(c), transactions);
            var priv = privateState(a);
            var closed = isClosedAccount(a);
            if (closed) { nm = nm.replace(/\s*[([]?\bclosed\b[)\]]?\s*/i, ' ').trim() || nm; } // the tag says it
            var cash = instOf(c) === CASH_KEY;
            var mayManage = canManageLinks && effSilo(a, c) === activeBiz;
            var open = mayManage && mngOpen[a.plaid_account_id] === true;
            return (
              <div key={a.plaid_account_id} data-account-row={a.mask || ''} className="bkb-row" style={closed ? { color: BK.ink2 } : undefined}>
                <span className="bkb-n" style={{ fontWeight: 700 }}>{nm}{mode === 'other' && <span style={BK_TAG.company}>{bizLabel(effSilo(a, c))}</span>}</span>
                <span className="bkb-m" style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 700, color: BK.ink }}>{a.mask && !cash ? '··' + a.mask : '—'}</span>
                <span className="bkb-t">{(priv || closed || linkTag || oldCnt > 0) ? <span className="flex items-center gap-1 flex-wrap">
                  {priv === 'all' && <span style={{ ...BK_TAG.red, marginLeft: 0 }}>Private</span>}
                  {priv === 'some' && <span style={BK_TAG.amber} title="This account is in the Hub twice (its statements and its bank link) and only one of the two is private. Press Manage, then Make private: it covers both.">Partly private</span>}
                  {closed && <span style={{ ...BK_STATUS.muted, padding: '1px 6px' }}>Closed</span>}
                  {linkTag && <span data-link-tag={linkTag.tone} style={linkTag.tone === 'red' ? { ...BK_TAG.red, marginLeft: 0 } : BK_TAG.amber} title={linkTag.title}>{linkTag.text}</span>}
                  {oldCnt > 0 && <button type="button" onClick={function () { setAcctFilter(a.plaid_account_id); setView('oldlink'); }} title="These lines still sit on a removed bank link for this account. They already count in the reports. Click to list them." style={BK_TAG.amberBtn}>{oldCnt} on an old link</button>}
                </span> : null}</span>
                <span className="bkb-s" style={{ fontSize: 12, color: BK.ink2 }}>{cash ? 'Typed by hand' : from}</span>
                <span className="bkb-c bkb-r" style={{ fontSize: 12, color: BK.ink2 }}>{cnt}<span className="bkb-ph">{cnt === 1 ? ' line' : ' lines'}</span></span>
                <span className="bkb-d bkb-r" style={{ fontSize: 12, color: BK.ink }}>{newestD || 'no lines yet'}</span>
                <span className="bkb-g bkb-r">{mayManage ? <button type="button" aria-expanded={open} onClick={function () { setMngOpen(function (p) { var n = Object.assign({}, p); n[a.plaid_account_id] = !open; return n; }); }} style={BK_SUMMARY_BTN}>{'Manage ' + (open ? '▾' : '▸')}</button> : null}</span>
                {privMsg[a.plaid_account_id] && <div className="bkb-wide" style={{ fontSize: 12, fontWeight: 700, color: privMsg[a.plaid_account_id].ok ? BK.green : BK.red }}>{privMsg[a.plaid_account_id].text}</div>}
                {open && <div className="bkb-wide flex items-center gap-1 flex-wrap">
                  <button type="button" onClick={function () { viewAccountHistory(a.plaid_account_id); }} style={BK_BTN.plain}>Show its lines</button>
                  {isSuperAdmin && <button type="button" onClick={function () { togglePrivate(a); }} title={privNote || 'Only you (and people you give “Bank: See private accounts”) see a private account’s transactions'} style={priv === 'all' ? BK_BTN.red : BK_BTN.plain}>{priv === 'all' ? '🔒 Private' : 'Make private'}</button>}
                  <select value={acctAssignSel[a.plaid_account_id] || a.wave_business_id || ''} onChange={function (e) { var v = e.target.value; setAcctAssignSel(function (p) { var n = Object.assign({}, p); n[a.plaid_account_id] = v; return n; }); }} style={BK_SELECT} title="Move this account and its transactions to another company">
                    <option value="">— company —</option>
                    {bankCompanies.map(function (b) { return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' (Test)' : '')}</option>; })}
                  </select>
                  <button onClick={function () { var bizId = acctAssignSel[a.plaid_account_id] || a.wave_business_id; if (!bizId) { setError('Choose a company for this account.'); return; } if (window.confirm('Move account ··' + (a.mask || a.plaid_account_id) + ' to ' + bizLabel(bizId) + ' and re-tag its ' + cnt + ' transaction(s)?')) { assignAccount(a); } }} disabled={assigning} style={BK_BTN.amber} title="Move this account to the chosen company and re-tag its existing transactions">{assigning ? '…' : 'Move account to this company'}</button>
                  {unlinkAccountButton(a, c)}
                </div>}
              </div>
            );
          };
          // what one sign-in (card) holds for this area: its rows, its older copies, its newest line and its status word
          var signIn = function (card, mode) {
            var c = card.primary;
            var scopes = card.links.map(function (l) { return { l: l, s: linkScope(l, mode) }; });
            var rows = []; var dupRows = [];
            scopes.forEach(function (x) { x.s.accts.forEach(function (a) { rows.push({ a: a, c: x.l }); }); x.s.duplicateAccounts.forEach(function (a) { dupRows.push({ a: a, c: x.l }); }); });
            var cardNewest = ''; rows.forEach(function (r) { var d = newestForKey(acctKey(r.a)); if (d > cardNewest) { cardNewest = d; } });
            if (!cardNewest && c.last_successful_posted_date) { cardNewest = String(c.last_successful_posted_date).slice(0, 10); }
            var st = linkStatus(c, cardNewest || null, { now: nowMs });
            return { card: card, c: c, rows: rows, dupRows: dupRows, newest: cardNewest, st: st,
              older: card.older.filter(function (o) { return mode === 'other' ? connHasOther(o) : connHasActive(o); }),
              anyCompanyAccounts: scopes.some(function (x) { return x.s.companyAccounts.length > 0; }), shared: scopes.some(function (x) { return isSharedLink(x.l); }) };
          };
          var WORSE = { reconnect: 0, failed: 1, partial: 2, waiting: 3 };
          // the long part of one sign-in: its own dates and notes, Reconnect, Re-pull, Delete, duplicate accounts, older links
          var signInDetails = function (si, several, mode) {
            var c = si.c, st = si.st, older = si.older, dupRows = si.dupRows;
            return (
              <div key={si.card.key} style={several ? { borderTop: '1px solid ' + BK.line, padding: '8px 0' } : { padding: '4px 0' }}>
                {several && <div className="flex items-center gap-2 flex-wrap" style={{ marginBottom: 4 }}><b style={{ color: BK.ink }}>{'Sign-in of ' + (si.rows.map(function (r) { return '··' + (r.a.mask || '?'); }).join(' ') || 'this bank')}</b><span style={BK_STATUS[st.tone] || BK_STATUS.muted}>{st.word}</span></div>}
                <div>{'Connected ' + fmtDay(c.created_at) + ' · last pull ' + (c.last_synced ? fmtET(c.last_synced, 'datetime') : 'never') + ' · link ' + (c.status || 'unknown')}</div>
                {linkNotes(c, null)}
                <div className="flex items-center gap-1 flex-wrap" style={{ marginTop: 6 }}>
                  {several && <button type="button" onClick={() => syncTransactions(c.id)} disabled={syncing || assigning} style={BK_BTN.plain}>{syncing && syncConn === c.id ? '⏳ Syncing…' : '🔄 Sync this sign-in'}</button>}
                  {canManageLinks && (several || (st.key !== 'reconnect' && st.key !== 'failed')) && <button type="button" onClick={() => reconnectBank(c)} disabled={syncing || assigning} title="Sign in to this bank again. The same link is repaired: no new link, nothing moved." style={BK_BTN.plain}>Reconnect</button>}
                  {canViewAllAccounts && (
                    <button onClick={() => { var s = backfillStartDate(); var e = new Date().toISOString().split('T')[0]; if (window.confirm('Re-pull history for ' + (c.institution_name || 'this bank') + '?\n\nBrings in lines from ' + s + ' to ' + e + ' (window: ' + backfillLabel() + ', change it under Housekeeping → Re-pull older history).\n\nSafe to repeat: existing lines and matches are kept, nothing is doubled.')) { syncTransactions(c.id, 0, true); } }} disabled={syncing} title="Bring in older history from the window chosen under Housekeeping → Re-pull older history. Safe to repeat." style={BK_BTN.plain}>
                      ⏬ Re-pull history
                    </button>
                  )}
                  {!isSharedLink(c) && deleteLinkButton(c)}
                </div>
                {canManageLinks && dupRows.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div style={{ fontWeight: 700, color: BK.ink }}>Duplicate accounts ({dupRows.length})</div>
                    <div style={{ color: BK.ink3 }}>Older copies of the accounts above, on an older link. Their lines are already shown above, never twice.</div>
                    {dupRows.map(r => <div key={r.a.plaid_account_id} className="flex items-center justify-between gap-2 py-1">
                      <span>{(r.a.name || 'Account') + (r.a.mask ? ' ··' + r.a.mask : '') + ' · link connected ' + fmtDay(r.c.created_at)}</span>
                      {unlinkAccountButton(r.a, r.c)}
                    </div>)}
                  </div>
                )}
                {older.length > 0 && (
                  <details style={{ fontSize: 12, color: BK.ink2, marginTop: 8 }}>
                    <summary style={BK_SUMMARY}>{'Older links (' + older.length + ')'}</summary>
                    <div style={{ marginTop: 6 }}>
                      {older.map(function (o) {
                        var replacedBy = newerLinkHolding(o, connections, linkedAccounts);
                        var os = linkScope(o, mode);
                        var ost = linkStatus(o, null, { now: nowMs, replacedBy: replacedBy });
                        return (
                          <div key={o.id} style={{ borderTop: '1px solid ' + BK.line, padding: '7px 0' }}>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span style={{ fontWeight: 700, color: BK.ink }}>{'Connected ' + fmtDay(o.created_at)}</span>
                              <span style={BK_STATUS[ost.tone] || BK_STATUS.muted}>{ost.word}</span>
                              <span>{'last pull ' + (o.last_synced ? fmtET(o.last_synced, 'datetime') : 'never') + (os.companyAccounts.length ? ' · accounts ··' + os.companyAccounts.map(a => a.mask || '?').join(' ··') : '')}</span>
                            </div>
                            {replacedBy && <div style={{ marginTop: 4, color: BK.ink2 }}>{quietOlderLinkText(replacedBy, fmtDay)}</div>}
                            {linkNotes(o, replacedBy)}
                            {syncAnswer(o)}
                            <div className="flex items-center gap-1 flex-wrap" style={{ marginTop: 4 }}>
                              <button onClick={() => syncTransactions(o.id)} disabled={syncing || assigning} style={BK_BTN.plain}>{syncing && syncConn === o.id ? '⏳ Syncing…' : '🔄 Sync this link'}</button>
                              {canManageLinks && !replacedBy && <button type="button" onClick={() => reconnectBank(o)} disabled={syncing || assigning} style={BK_BTN.plain}>Reconnect</button>}
                              {!isSharedLink(o) && deleteLinkButton(o)}
                              {os.companyAccounts.map(a => <span key={a.plaid_account_id} className="flex items-center gap-1">{unlinkAccountButton(a, o)}</span>)}
                            </div>
                          </div>
                        );
                      })}
                      <div style={{ marginTop: 4, color: BK.ink3 }}>Removing an older link safely (its matched lines moved first) is done under Housekeeping → “Duplicate bank links”.</div>
                    </div>
                  </details>
                )}
              </div>
            );
          };
          // ONE section per bank: its sign-ins and its accounts kept from statements
          var renderBankSection = function (sec, dimmed, mode) {
            var live = sec.live.map(function (card) { return signIn(card, mode); });
            var kept = sec.kept.map(function (card) { return signIn(card, mode); });
            var rows = []; live.concat(kept).forEach(function (si) { rows = rows.concat(si.rows); });
            var newest = ''; live.concat(kept).forEach(function (si) { if (si.newest > newest) { newest = si.newest; } });
            var worst = live.slice().sort(function (x, y) { return (WORSE[x.st.key] === undefined ? 9 : WORSE[x.st.key]) - (WORSE[y.st.key] === undefined ? 9 : WORSE[y.st.key]); })[0];
            var st = worst ? worst.st : { key: 'kept', word: 'Kept by hand', tone: 'muted' };
            var broken = live.filter(function (si) { return si.st.key === 'reconnect' || si.st.key === 'failed'; });
            var c = live.length ? live[0].c : null;
            var foldKey = mode + '|' + sec.key; var folded = bankFold[foldKey] === true;
            var several = live.length > 1;
            var pending = live.filter(function (si) { return !si.anyCompanyAccounts; });
            return (
              <section key={foldKey} data-bank-section={sec.key} aria-label={sec.label} style={{ background: dimmed ? BK.panel2 : BK.panel, border: '1px solid ' + BK.line2, borderRadius: 2 }}>
                <div className="flex items-center gap-2 flex-wrap" style={{ padding: '10px 12px', background: BK.panel2, borderBottom: '1px solid ' + BK.line2 }}>
                  <button type="button" aria-expanded={!folded} onClick={function () { setBankFold(function (p) { var n = Object.assign({}, p); n[foldKey] = !folded; return n; }); }} title={folded ? 'Show the accounts of this bank' : 'Hide the accounts of this bank'}
                    style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: BK.ink, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 800, width: 12 }}>{folded ? '▸' : '▾'}</span>
                    <span style={{ font: '800 16px Inter, system-ui, sans-serif', color: BK.ink }}>{sec.label}</span>
                  </button>
                  <span style={{ fontSize: 12, fontWeight: 700, color: BK.ink2 }}>{rows.length + ' account' + (rows.length === 1 ? '' : 's')}</span>
                  <span style={BK_STATUS[st.tone] || BK_STATUS.muted}>{st.word}</span>
                  <span style={{ fontSize: 12, color: BK.ink2 }}>Newest line: <b style={{ color: BK.ink }}>{newest || 'none yet'}</b></span>
                  <span style={{ flex: 1 }} />
                  {canManageLinks && broken.map(function (si) { return (
                    <button key={si.c.id} type="button" onClick={() => reconnectBank(si.c)} disabled={syncing || assigning} title="Sign in to this bank again. The same link is repaired: no new link, nothing moved." style={BK_BTN.red}>{'Reconnect' + (several ? ' ' + si.rows.map(function (r) { return '··' + (r.a.mask || '?'); }).join(' ') : '')}</button>
                  ); })}
                  {live.length > 0 && <button onClick={() => { if (several) { syncAllBanks(live.map(function (si) { return si.c; }), foldKey); } else { syncTransactions(c.id); } }} disabled={syncing || assigning || !!(syncAll && syncAll.busy)} title="Bring in new lines for this bank (forward from the last date the Hub has)." style={BK_SYNC}>
                    {syncing ? '⏳ Syncing…' : '🔄 Sync new transactions'}
                  </button>}
                </div>
                {live.some(function (si) { return si.shared; }) && <div style={{...BK_MSG.amber,margin:'8px 12px'}}>Shared login · Each account stays with its assigned company. Keep other companies’ accounts selected at the bank.</div>}
                {syncAll && syncAll.sec === foldKey && (syncAll.busy || syncAll.text) && <div role="status" style={{ ...(syncAll.busy || syncAll.ok ? BK_MSG.green : BK_MSG.red), margin: '8px 12px' }}>{syncAll.text}</div>}
                <div style={{ padding: '0 12px' }}>{live.map(function (si) { return <div key={si.c.id}>{syncAnswer(si.c)}</div>; })}</div>
                {pending.map(function (si) { return <div key={si.c.id} style={{ ...BK_MSG.amber, margin: '8px 12px' }}>Account details pending — click “Sync new transactions” to pull account names &amp; masks.</div>; })}
                {!folded && <>
                  {rows.length > 0 && <div className="bkb-row bkb-head" style={{ borderTop: 0 }}>
                    <span>Account</span><span>Ends in</span><span /><span>Lines come from</span><span className="bkb-r">Lines</span><span className="bkb-r">Last line</span><span />
                  </div>}
                  {sortAccounts(rows).map(function (r) { return accountRow(r.a, r.c, mode); })}
                  {(live.length > 0 || canManageLinks) && <details style={{ fontSize: 12, color: BK.ink2, padding: '8px 12px', borderTop: '1px solid ' + BK.line }}>
                    <summary style={BK_SUMMARY}>Details</summary>
                    <div style={{ marginTop: 4 }}>
                      {live.map(function (si) { return signInDetails(si, several, mode); })}
                      {kept.length > 0 && <div style={{ marginTop: 6 }}>
                        <div style={{ fontWeight: 700, color: BK.ink }}>{(sec.cash ? 'Kept by hand' : 'Accounts kept from statements') + ' (' + kept.length + ')'}</div>
                        {kept.map(function (si) { return si.rows.concat(si.dupRows).map(function (r) { return (
                          <div key={r.a.plaid_account_id} className="flex items-center justify-between gap-2 flex-wrap" style={{ borderTop: '1px solid ' + BK.line, padding: '5px 0' }}>
                            <span>{(r.a.name || 'Account') + (r.a.mask && !sec.cash ? ' ··' + r.a.mask : '') + ' · added ' + fmtDay(r.c.created_at) + (stmtTwinOf[r.a.plaid_account_id] ? ' · shown above in one row with the bank link' : '')}</span>
                            {!isSharedLink(r.c) && deleteLinkButton(r.c)}
                          </div>
                        ); }); })}
                      </div>}
                    </div>
                  </details>}
                </>}
              </section>
            );
          };
          var nAccounts = 0; activeCards.forEach(function (card) { nAccounts += signIn(card, 'active').rows.length; });
          var howMany = ' · ' + bankSections.length + ' bank' + (bankSections.length === 1 ? '' : 's') + ' · ' + nAccounts + ' account' + (nAccounts === 1 ? '' : 's');
          return (
            <div className="space-y-3">
              <h3 style={{ font: '800 12px Inter, system-ui, sans-serif', color: BK.ink2, margin: 0, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{activeBiz === 'RTM_BOOKS' ? 'RTM bank accounts' : <>Bank accounts for {bizLabel(activeBiz)}</>}{activeCards.length > 0 && howMany}</h3>
              {activeCards.length === 0 ? <div style={{ fontSize: 12, color: BK.ink3 }}>No bank accounts for this company yet. Press “+ Connect bank” at the top (choose this company), or use “Manage” on an account of another company.</div> : bankSections.map(function (sec) { return renderBankSection(sec, false, 'active'); })}
              {activeBiz !== 'RTM_BOOKS' && canViewAllAccounts && otherSilo.length > 0 && (
                <div style={{ borderTop: '1px solid ' + BK.line, paddingTop: 8 }}>
                  <button onClick={() => setShowOtherSilos(!showOtherSilos)} style={BK_SUMMARY_BTN}>
                    {showOtherSilos ? '▾' : '▸'} Other companies ({otherCards.length} bank{otherCards.length === 1 ? '' : 's'} with accounts not in {bizLabel(activeBiz)})
                  </button>
                  {showOtherSilos && (
                    <div className="space-y-3 mt-2">
                      <div style={{ fontSize: 11, color: BK.ink3 }}>These accounts belong to other companies. Check the company name on each account before you change anything.</div>
                      {sectionsByBank(otherCards, bankKeyOf).map(function (sec) { return renderBankSection(sec, true, 'other'); })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* 3. HOUSEKEEPING — 5 Dec (Max: "those messages on top ... remove, duplicate, keep, remove ... Put it under one heading ... where I can
          drill down"). ONE closed heading with a count of what needs a person; inside, one closed drill-down per topic with its count.
          Nothing about duplicates, removed lines or old links sits outside it. The panels inside are mounted while closed (hidden), so
          their real counts load (the duplicate check and the duplicate-links picture are reads). */}
      <div data-testid="bank-housekeeping" style={{ marginTop: 12, background: BK.panel, border: '1px solid ' + BK.line, borderRadius: 2, padding: '0 12px' }}>
        <button type="button" aria-expanded={hkOpen} onClick={() => setHkOpen(!hkOpen)} style={{ ...BK_TOPIC, padding: '11px 2px' }}>
          <span style={{ font: '800 15px Inter, system-ui, sans-serif' }}>Housekeeping</span>
          <span style={{ color: BK.ink3 }}>·</span>
          {needN > 0
            ? <span style={BK_STATUS.amber}>{needN + ' need' + (needN === 1 ? 's' : '') + ' a look'}</span>
            : <span style={{ fontSize: 12, color: BK.ink3, fontWeight: 700 }}>{hkChecking ? 'checking…' : 'nothing needs a look'}</span>}
          <span style={{ flex: 1 }} />
          <span style={{ fontWeight: 800 }}>{hkOpen ? '▾' : '▸'}</span>
        </button>
        <div style={{ display: hkOpen ? 'block' : 'none', paddingBottom: 4 }}>
          {/* v55.83-BU — the bank-connection service, only when something is wrong (normal production needs no message) */}
          {plaidProblem && renderTopic('plaid', plaidEnv !== 'production' ? 'Bank connection service is in test mode' : 'Bank connection keys are missing', 1, true, (
            <div>
              {plaidEnv !== 'production' && <div>Sandbox mode (testing). Real banks will NOT connect here. Pick any bank in the Plaid window, then log in with username user_good and password pass_good. To connect real KTC accounts you need Production keys from Plaid.</div>}
              {plaidStatus.hasKeys === false && (
                <div style={{ ...BK_MSG.red }}>⚠ Plaid keys are not fully set in Vercel{plaidStatus.hasClientId === false ? ' — missing Client ID' : ''}{plaidStatus.hasSecret === false ? ' — missing Secret' : ''}. Connect Bank will fail until they're added and the app is redeployed.</div>
              )}
            </div>
          ))}
          {/* v55.83-SO — the same bank line recorded twice: pairs with Keep / Remove, the batch, and the removed list with Restore (two topics) */}
          {siloSel !== 'RTM_BOOKS' && <DuplicateCheckPanel userProfile={userProfile} embedded tone="dark" renderTopic={renderTopic} onCount={setDupInfo} onChanged={loadData} />}
          {/* v55.83-ABM (Max, 3 Dec) — says what each duplicate link holds and removes it safely (kept lines are moved first); 5 Dec: one line per bank */}
          {canManageLinks && renderTopic('dup_links', 'Duplicate bank links' + (linkDupInfo ? ' (' + linkDupInfo.banks + ')' : ''), linkDupInfo ? linkDupInfo.banks : null, linkNeeds > 0,
            <BankLinkCleanup key={activeBiz} canManage={canManageLinks} companyId={activeBiz} onDone={loadData} reloadKey={connections.length} embedded onCount={setLinkDupInfo} />,
            !linkDupInfo || (linkDupInfo.banks === 0 && !linkDupInfo.error))}
          {/* the long notes about reconnected and removed links */}
          {oldLinesNote && renderTopic('old_lines', 'Lines on older links (' + (oldLinkShown + reconKeptOld) + ')', oldLinkShown + reconKeptOld, false, (
            <div>
              {/* v55.83-KL — never silently drop: report exactly how a reconnected link was reconciled. */}
              {(reconHiddenDup > 0 || reconKeptOld > 0) && (
                <div style={{ marginTop: 2 }}>
                  Reconnected link reconciled: {reconHiddenDup} duplicate transaction{reconHiddenDup === 1 ? '' : 's'} hidden (already on the current link){reconKeptOld > 0 ? (', ' + reconKeptOld + ' kept from the old link (' + reconKeptUnique + ' unique' + (reconKeptMatched > 0 ? ', ' + reconKeptMatched + ' matched' : '') + ')') : ''}. Nothing was dropped from totals.
                </div>
              )}
              {/* GM 4 Dec — never silently hide: lines still on a removed (archived) link are listed, tagged, and counted here */}
              {(oldLinkShown > 0 || oldLinkCopiesHidden > 0 || oldLinkDupHidden > 0) && (
                <div style={{ marginTop: 6 }}>
                  {oldLinkShown} line{oldLinkShown === 1 ? '' : 's'} for {bizLabel(activeBiz)} still sit{oldLinkShown === 1 ? 's' : ''} on a removed (archived) bank link{oldLinkWithWork > 0 ? (' — ' + oldLinkWithWork + ' of them matched, linked or categorised') : ''}. They are shown in the list tagged OLD LINK (button “On an old link”) and they already count in the P&amp;L, cash P&amp;L, tax view and Bank Review. Nothing has been moved.
                  {(oldLinkCopiesHidden > 0 || oldLinkDupHidden > 0) && <span className="block mt-0.5">Not listed: {oldLinkCopiesHidden} untouched {oldLinkCopiesHidden === 1 ? 'copy' : 'copies'} of a line already on the live link{oldLinkDupHidden > 0 ? (' and ' + oldLinkDupHidden + ' line' + (oldLinkDupHidden === 1 ? '' : 's') + ' already marked duplicate') : ''}.</span>}
                </div>
              )}
              {oldLinkInScope > 0 && <button type="button" onClick={() => setView('oldlink')} style={{ ...BK_BTN.plain, marginTop: 6 }}>List them</button>}
            </div>
          ))}
          {unlinkedRtmAccounts.length > 0 && renderTopic('unlinked_rtm', 'Unlinked RTM accounts (' + unlinkedRtmAccounts.length + ')', unlinkedRtmAccounts.length, false, (
            <div>
              {unlinkedRtmAccounts.map(a => (
                <div key={a.plaid_account_id} className="flex flex-wrap gap-2 items-center justify-between" style={{ borderTop: '1px solid ' + BK.line, padding: '6px 0', color: BK.ink }}>
                  <span>{a.name || a.official_name || 'Bank account'}{a.mask ? ' ••' + a.mask : ''} · {a.hide_unlinked_transactions ? 'Past transactions hidden' : 'Past transactions kept'}</span>
                  <div className="flex flex-wrap gap-2">
                    {!a.hide_unlinked_transactions && <button type="button" style={BK_BTN.plain} onClick={() => viewAccountHistory(a.plaid_account_id)}>View history</button>}
                    <button type="button" disabled={assigning || syncing} className="disabled:opacity-50" style={BK_BTN.plain}
                      onClick={() => removeBankLink({ id: a.connection_id }, a, !a.hide_unlinked_transactions, true)}>
                      {a.hide_unlinked_transactions ? 'Show past transactions' : 'Hide past transactions'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
          {unassigned.length > 0 && renderTopic('no_company', 'Bank data with no company (' + unassigned.length + ')', unassigned.length, true, (
            <div>
              <div style={{ marginBottom: 6 }}>These bank connections are not assigned to an accounting silo. Their transactions are hidden from normal Bank Review and cannot be synced until assigned. Assign each to a registered Wave business.</div>
              {unassigned.map(function (c) {
                return (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: '1px solid ' + BK.line, padding: '6px 0' }}>
                    <div style={{ color: BK.ink }}>
                      <div style={{ fontWeight: 700 }}>{c.institution_name || 'Unknown Bank'}</div>
                      <div style={{ fontSize: 11, color: BK.ink3 }}>Connected {c.created_at ? fmtET(c.created_at, 'date') : '—'} · last sync {c.last_synced ? fmtET(c.last_synced, 'date') : 'never'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select value={assignSel[c.id] || ''} onChange={function (e) { var v = e.target.value; setAssignSel(function (p) { var n = Object.assign({}, p); n[c.id] = v; return n; }); }} style={BK_SELECT}>
                        <option value="">— assign to silo —</option>
                        {bankCompanies.map(function (b) { return <option key={b.wave_business_id} value={b.wave_business_id}>{(b.label || b.wave_business_id) + (b.is_production === false ? ' (Test)' : ' (Production)')}</option>; })}
                      </select>
                      <button onClick={function () { assignConnection(c); }} disabled={assigning || !assignSel[c.id]} className="disabled:opacity-50" style={BK_BTN.amber}>{assigning ? 'Assigning…' : 'Assign'}</button>
                      {deleteLinkButton(c)}
                    </div>
                  </div>
                );
              })}
              {bizRegistry.length === 0 && <div style={{ marginTop: 6, color: BK.amber }}>No Wave businesses are registered yet — register one in Accounting → Wave Import before assigning.</div>}
            </div>
          ))}
          {/* v55.83-QC (Max): manual statement import — the guaranteed route when a bank (M&T) won't give Plaid its history. bank.connections
              permission; super admins always. */}
          {canImportStatement && !bankOnly && renderTopic('import', 'Import a bank statement (PDF or CSV)', null, false, (
            <button type="button" style={BK_GOLD} onClick={openImporter}>Import transactions (PDFs or CSV)</button>
          ))}
          {/* v55.83-JT — the BACKFILL window: how far back "Re-pull history" (each card ▸ Details) and Connect bank reach */}
          {renderTopic('backfill', 'Re-pull older history', null, false, (
            <div className="flex items-center gap-2 flex-wrap">
              <label style={{ fontSize: 11, fontWeight: 800, color: BK.ink3, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Backfill window</label>
              <select value={backfillWin} onChange={e => setBackfillWin(e.target.value)} style={BK_SELECT} title="How far back 'Deep re-pull history' (and Connect Bank) will backfill. Normal 'Sync (incremental)' ignores this and pulls forward from the last synced date.">
                <option value="30">1 month</option>
                <option value="90">3 months</option>
                <option value="180">6 months</option>
                <option value="365">1 year</option>
                <option value="cy">Current year</option>
                <option value="all">All (~2 yr)</option>
                <option value="custom">Custom date…</option>
              </select>
              {backfillWin === 'custom' && <input type="date" value={backfillCustom} onChange={e => setBackfillCustom(e.target.value)} style={BK_SELECT} />}
              <span style={{ width: '100%', color: BK.ink3 }}>Pick the window here, then press “⏬ Re-pull history” on the bank card (▸ Details). Safe to repeat: existing lines and matches are kept, nothing is doubled.</span>
            </div>
          ))}
        </div>
      </div>

      {/* 4. TOTALS — four black tiles; money in / out only for people allowed to see bank balances */}
      {transactions.length > 0 && (
        <div data-testid="bank-totals" className="flex gap-2 flex-wrap" style={{ marginTop: 12 }}>
          {seeBankBalances && <>
          <div style={BK_TILE}>
            <div style={BK_TILE_LABEL}>Money in</div>
            <div style={{ font: '800 20px Inter, system-ui, sans-serif', color: BK.green, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(totalIn)}</div>
          </div>
          <div style={BK_TILE}>
            <div style={BK_TILE_LABEL}>Money out</div>
            <div style={{ font: '800 20px Inter, system-ui, sans-serif', color: BK.red, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(totalOut)}</div>
          </div>
          </>}
          <div style={BK_TILE}>
            <div style={BK_TILE_LABEL}>Matched</div>
            <div style={{ font: '800 20px Inter, system-ui, sans-serif', color: BK.ink, fontVariantNumeric: 'tabular-nums' }}>{matchedCount}</div>
          </div>
          <div style={BK_TILE}>
            <div style={BK_TILE_LABEL}>Unmatched</div>
            <div style={{ font: '800 20px Inter, system-ui, sans-serif', color: BK.amber, fontVariantNumeric: 'tabular-nums' }}>{unmatchedCount}</div>
          </div>
        </div>
      )}

      {/* 5. FILTERS (they change only what you see, never what is pulled) */}
      {transactions.length > 0 && (
        <div id="bank-transaction-filters" className="flex items-center gap-2 flex-wrap" style={{ marginTop: 12, background: BK.panel, border: '1px solid ' + BK.line, borderRadius: 2, padding: '8px 10px' }}>
          <select value={effAcctFilter} onChange={e => setAcctFilter(e.target.value)} style={BK_SELECT} title="Show only transactions for one bank account">
            {canViewAllAccounts && <option value="all">All accounts</option>}
            {(function () {
              // v55.83-GI — only list accounts present in THIS silo's (already-scoped) transactions,
              // not every Plaid account, so staff don't see other silos' accounts.
              var seen = {}; var opts = []; var paMap = {};
              plaidAccts.forEach(function (a) { if (a && a.plaid_account_id) { paMap[a.plaid_account_id] = a; } });
              reconciledTxns.forEach(function (t) { // v55.83-KL — reconciled set: superseded aliases are re-stamped to canonical
                if (amexCopies.has(t)) return;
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
          <select value={viewRange} onChange={e => setViewRange(e.target.value)} style={BK_SELECT} title="Filter the visible list by date (does not re-sync)">
            <option value="all">All dates</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="60">Last 60 days</option>
            <option value="90">Last 90 days</option>
          </select>
          {(() => {
            const f = floorDateFor({ window: visCfg.window, customDays: visCfg.customDays, customFrom: visCfg.customFrom, isSuperAdmin }, new Date());
            const lbl = isSuperAdmin ? 'All history (super-admin)' : labelForWindow(visCfg.window, visCfg.customDays);
            return <span style={{ fontSize: 11, color: BK.ink3 }} title="Org history-visibility window (super admin sets it in Settings → Accounting Visibility).">Visibility: <b style={{ color: BK.ink2 }}>{lbl}</b>{f ? ` (from ${f})` : ''}</span>;
          })()}
          <span style={{ flex: 1 }} />
          {['all', 'unmatched', 'matched'].map(v => (
            <button key={v} onClick={() => setView(v)} style={BK_TAB(view === v)}>
              {v === 'all' ? `All (${scopedTxns.length})` : v === 'unmatched' ? `Unmatched (${unmatchedCount})` : `Matched (${matchedCount})`}
            </button>
          ))}
          {(oldLinkInScope > 0 || view === 'oldlink') && (
            <button onClick={() => setView('oldlink')} title="Lines that still sit on a removed (archived) bank link. They already count in the reports; nothing has been moved."
              style={BK_TAB(view === 'oldlink', 'amber')}>
              On an old link ({oldLinkInScope})
            </button>
          )}
        </div>
      )}

      {/* 6. TRANSACTIONS — one tight ledger table */}
      {loading ? (
        <div style={{ textAlign: 'center', padding: '28px 0', color: BK.ink3, fontSize: 13 }}>Loading...</div>
      ) : filtered.length > 0 ? (
        <div style={{ marginTop: 8, overflowX: 'auto', border: '1px solid ' + BK.line, borderRadius: 2 }}>
          {ledgerPage.controls}
          <table data-testid="bank-ledger" style={{ width: '100%', borderCollapse: 'collapse', background: BK.bg }}>
            <thead>
              <tr>
                <th style={BK_TH}>Date</th>
                <th style={BK_TH}>Description</th>
                <th style={BK_TH}>Category</th>
                <th style={BK_TH}>Account</th>
                <th style={{ ...BK_TH, textAlign: 'right' }}>Amount</th>
                <th style={BK_TH}>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(ledgerPage.start,ledgerPage.end).map(t => {
                const isInflow = t.amount < 0; // Plaid: negative = money in
                const matchedInv = t.matched_invoice_id ? invoices.find(i => i.id === t.matched_invoice_id) : null;
                const acct = acctById[t.account_id];
                const categoryLabel = ktcAmexLineLabel(t, acct?.mask, US_WAVE_BUSINESS_ID, t._ktcLabel);
                const acctConn = acct ? (connById[acct.connection_id] || archivedConnById[acct.connection_id]) : null;
                const last4 = acct && acct.mask ? acct.mask : (t.account_id ? String(t.account_id).slice(-4) : '');
                return (
                  <tr key={t.id}>
                    <td style={{ ...BK_TD, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: BK.ink2 }}>{t.date}</td>
                    <td style={{ ...BK_TD, maxWidth: 380 }}><div title={t.name} style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</div></td>
                    <td style={{ ...BK_TD, color: categoryLabel ? BK.ink2 : BK.ink3 }}>{categoryLabel || 'Uncategorized'}</td>
                    <td style={{ ...BK_TD, whiteSpace: 'nowrap', color: BK.ink2 }}>{(acctConn && acctConn.institution_name ? acctConn.institution_name + ' ' : '') + (last4 ? '··' + last4 : '—')}</td>
                    <td style={{ ...BK_TD, textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: isInflow ? BK.green : BK.red }}>
                      {isInflow ? '+' : '-'}{fmtMoney(t.amount)}
                    </td>
                    <td style={{ ...BK_TD, whiteSpace: 'nowrap' }}>
                      <span className="flex items-center gap-1 flex-wrap">
                        {t.pending && <span style={BK_TAG.amber}>PENDING</span>}
                        {t._oldLink && <span style={BK_TAG.amber} title="This line still sits on a removed (archived) bank link. It already counts in the reports. Housekeeping → Duplicate bank links can move it onto the live link; nothing is moved until someone presses that.">OLD LINK</span>}
                        {matchedInv && (
                          <>
                            <span style={{ color: BK.green, fontWeight: 700 }}>Matched → {matchedInv.customer || matchedInv.invoice_number || 'Invoice'}</span>
                            <button onClick={() => unmatch(t.id)} style={BK_LINK} title="Unmatch moved to Accounting → Bank Review & Matching (accounting-safe)">unmatch in Bank Review →</button>
                          </>
                        )}
                        {t.matched_invoice_id && !matchedInv && <span style={{ color: BK.green, fontWeight: 700 }}>Matched</span>}
                        {!t.matched_invoice_id && (
                          <button
                            onClick={() => {
                              // v55.83-IN — actually NAVIGATE to Accounting → Bank Review & Matching and
                              // deep-link this transaction, instead of just showing a notice that felt dead.
                              if (onGoToBankReview) { onGoToBankReview(t.id); }
                              else { setNotice('To match this transaction to an invoice, go to Accounting → Bank Review & Matching.'); }
                            }}
                            style={{ background: 'none', border: 0, padding: 0, color: BK.gold, fontSize: 12, fontWeight: 800, cursor: 'pointer' }}
                            title="Open this transaction in Accounting → Bank Review & Matching">
                            Match in Bank Review →
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : connections.length > 0 ? (
        <div style={{ textAlign: 'center', padding: '28px 0', color: BK.ink3, fontSize: 13 }}>
          No transactions yet. Click Sync to pull from your bank.
        </div>
      ) : null}

      </>}
      {/* v55.83-GX — The legacy in-tab Match Modal was REMOVED. It posted to the
          accounting-bypassing /api/plaid/match route (now 410 Gone). Matching and
          unmatching live only in Accounting → Bank Review & Matching. The Match /
          unmatch buttons here now route the user there via a notice. */}
    </div>
  );
}
