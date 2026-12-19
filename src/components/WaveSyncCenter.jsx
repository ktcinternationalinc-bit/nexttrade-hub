import React, { useState, useEffect, useMemo } from 'react';
import { supabase, dbUpdate } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetch-all-rows';
import { isPaymentVoid } from '../lib/payment-matching';
import { getActiveWaveBusiness, setActiveWaveBusiness, scopeIfRegistered, isPlaceholderWaveBusiness } from '../lib/wave-business';
import { dryRunRecord, isHubPreload } from '../lib/wave-sync-eligibility';
import SiloBanner from './SiloBanner';
import { hubFetch } from '../lib/hub-fetch'; // v55.83-WQ — every accounting call carries the signed-in person's token

// v55.83-EM — pull the human-readable Wave error out of a response payload.
function waveErrText(rp) {
  if (!rp) { return ''; }
  try {
    var parts = [];
    var roots = [rp];
    if (rp.wave) { roots.push(rp.wave); }
    var r;
    for (r = 0; r < roots.length; r++) {
      var root = roots[r];
      if (!root) { continue; }
      if (root.errors && root.errors.length) {
        root.errors.forEach(function (e) { parts.push(e.message || JSON.stringify(e)); });
      }
      var d = root.data || {};
      var keys = Object.keys(d);
      keys.forEach(function (k) {
        var node = d[k];
        if (node && node.inputErrors && node.inputErrors.length) {
          node.inputErrors.forEach(function (ie) {
            parts.push((ie.message || 'error') + (ie.path ? (' [field: ' + (Array.isArray(ie.path) ? ie.path.join('.') : ie.path) + ']') : '') + (ie.code ? (' (' + ie.code + ')') : ''));
          });
        }
      });
    }
    if (rp.stage) { parts.unshift('(stage: ' + rp.stage + ')'); }
    return parts.join('\n');
  } catch (e) { return ''; }
}

// Turns a wave_sync_log row into a human, accounting-readable label + detail line. Reads the
// rich context saved from v55.83-FU forward (nested response_payload, or flat request_payload);
// old rows lack it, so it falls back to entity/action and never renders blank.
function syncLogParts(l) {
  var rp = (l && l.response_payload) || {};
  var rq = (l && l.request_payload) || {};
  var pmt = rp.payment || {};
  var bank = rp.bank_transaction || rq.bank_transaction || {};
  var inv = rp.invoice || {};
  var cust = rp.customer || {};
  var wv = rp.wave || {};
  var customerName = cust.customer_name || rq.customer_name || null;
  var invoiceNumber = inv.invoice_number || rq.invoice_number || null;
  var amount = (pmt.amount != null) ? pmt.amount : ((rq.amount != null) ? rq.amount : null);
  var paymentDate = pmt.payment_date || rq.payment_date || null;
  var wavePaymentId = wv.wave_payment_id || rp.wave_payment_id || null;
  var bankTxn = pmt.bank_transaction_id || rq.bank_transaction_id || null;
  var bankTxnId = bank.id || bankTxn || ((l && l.entity_type === 'bank_transaction' && l.hub_record_id) ? l.hub_record_id : null);
  var bankDesc = bank.description || bank.name || rq.description || null;
  var bankAmount = (bank.amount != null) ? bank.amount : (rq.anchor && rq.anchor.amount != null ? rq.anchor.amount : null);
  var bankDate = bank.date || rq.date || null;
  var bankDirection = bank.direction || (rq.anchor && rq.anchor.direction) || null;
  var bankCategory = bank.category_name || rq.category_name || null;
  var matchId = pmt.payment_match_id || rq.payment_match_id || null;
  var acctName = wv.payment_account_name || rq.payment_account_name || null;
  var et = (l && l.entity_type) || 'record';
  var hasCtx = !!(customerName || invoiceNumber || amount != null);

  var primary;
  if (et === 'payment' && hasCtx) {
    var pb = ['Payment'];
    if (customerName) { pb.push(customerName); }
    if (invoiceNumber) { pb.push('Invoice ' + invoiceNumber); }
    if (amount != null) { pb.push(Number(amount).toLocaleString()); }
    if (paymentDate) { pb.push(paymentDate); }
    primary = pb.join(' · ');
  } else if (et === 'invoice' && hasCtx) {
    var ib = ['Invoice'];
    if (invoiceNumber) { ib.push(invoiceNumber); }
    if (customerName) { ib.push(customerName); }
    if (amount != null) { ib.push(Number(amount).toLocaleString()); }
    primary = ib.join(' · ');
  } else if (et === 'customer' && customerName) {
    primary = 'Customer · ' + customerName;
  } else if (et === 'bank_transaction' && (bankDesc || bankAmount != null || bankDate)) {
    var bb = ['Bank transaction'];
    if (bankDesc) { bb.push(bankDesc); }
    if (bankAmount != null) { bb.push(Number(bankAmount).toLocaleString()); }
    if (bankDate) { bb.push(bankDate); }
    primary = bb.join(' · ');
  } else {
    // Old row / no context — fall back so it is never just "payment · push · error".
    primary = (et.charAt(0).toUpperCase() + et.slice(1)) + ' · ' + ((l && l.action) || '') + ((l && l.hub_record_id) ? (' · ' + String(l.hub_record_id).substring(0, 8)) : '');
  }

  var detail = [];
  if (et === 'payment') {
    if (wavePaymentId) { detail.push('Wave payment: ' + wavePaymentId); }
    if (bankTxn) { detail.push('Bank txn: ' + String(bankTxn).substring(0, 8)); }
    if (matchId) { detail.push('Match: ' + String(matchId).substring(0, 8)); }
    if (acctName) { detail.push('Account: ' + acctName); }
  } else if (et === 'bank_transaction') {
    if (bankTxnId) { detail.push('Bank txn: ' + String(bankTxnId).substring(0, 8)); }
    if (bankDirection) { detail.push('Direction: ' + bankDirection); }
    if (bankCategory) { detail.push('Category: ' + bankCategory); }
  }
  return { primary: primary, detail: detail.join(' · ') };
}

function sortSyncLogRows(rows) {
  return (rows || []).slice().sort(function (a, b) {
    var at = Date.parse((a && a.attempted_at) || '') || 0;
    var bt = Date.parse((b && b.attempted_at) || '') || 0;
    if (bt !== at) { return bt - at; }
    return (Number((b && b.id) || 0) || 0) - (Number((a && a.id) || 0) || 0);
  });
}

function orderedSyncLogQuery(q, limit) {
  return q.order('attempted_at', { ascending: false }).order('id', { ascending: false }).limit(limit);
}

function loadSyncLogRows(activeBiz) {
  if (!activeBiz) {
    return orderedSyncLogQuery(supabase.from('wave_sync_log').select('*'), 300);
  }
  // v55.83-MK - load the active silo first. A global latest-100 slice can hide
  // the exact payment-push failure when other silos/admin jobs have newer logs.
  return Promise.all([
    orderedSyncLogQuery(supabase.from('wave_sync_log').select('*').eq('wave_business_id', activeBiz), 250),
    orderedSyncLogQuery(supabase.from('wave_sync_log').select('*').eq('wave_record_id', activeBiz), 100),
    orderedSyncLogQuery(supabase.from('wave_sync_log').select('*').is('wave_business_id', null), 100)
  ]).then(function (parts) {
    var seen = {};
    var rows = [];
    parts.forEach(function (part) {
      if (part && part.error) { throw part.error; }
      ((part && part.data) || []).forEach(function (row) {
        var key = row && row.id != null ? ('id:' + row.id) : JSON.stringify(row || {});
        if (!seen[key]) { seen[key] = true; rows.push(row); }
      });
    });
    return { data: sortSyncLogRows(rows).slice(0, 300) };
  }).catch(function () {
    return orderedSyncLogQuery(supabase.from('wave_sync_log').select('*'), 500);
  });
}

export default function WaveSyncCenter(props) {
  var toast = props.toast || { success: function () {}, error: function () {} };
  var userProfile = props.userProfile || null;
  var isSuperAdmin = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  // v55.83-GC — per-action permission flags (super_admin has all). The UI hides/disables
  // restricted actions; the server routes still enforce each permission independently.
  var _mp = props.modulePerms || {};
  function _can(p) { return isSuperAdmin || _mp[p] === true; }
  var canDryRun = _can('wave.sync.dry_run');
  var canViewLog = _can('wave.sync.log.view');
  var canManageSettings = _can('wave.settings.manage');
  var canPullCats = _can('wave.categories.pull');
  var canPushCustomer = _can('wave.customers.push');
  var canPushInvoice = _can('wave.invoices.push');
  var canPushPayment = _can('wave.payments.push');
  var canPushAny = canPushCustomer || canPushInvoice || canPushPayment;
  var canMarkManualDone = _can('payments.mark_manual_done');

  var [tab, setTab] = useState('pending');
  var [loading, setLoading] = useState(true);
  var [registry, setRegistry] = useState([]);
  var [customers, setCustomers] = useState([]);
  var [invoices, setInvoices] = useState([]);
  var [payments, setPayments] = useState([]);
  var [bankTxns, setBankTxns] = useState([]);
  var [splitTxns, setSplitTxns] = useState([]);   // v55.83-HE — split lines with a pending Wave category
  var [syncLog, setSyncLog] = useState([]);
  // v55.83-MC/MN — per-account feed owner (Hub vs Wave's own bank feed), now informational for txn pushes.
  var [feedOwners, setFeedOwners] = useState(null);
  var [feedOwnerMig, setFeedOwnerMig] = useState(true);
  var [feedOwnerBusy, setFeedOwnerBusy] = useState(false);
  var [feedOwnerMsg, setFeedOwnerMsg] = useState('');
  var lo = useState(null); var openLog = lo[0]; var setOpenLog = lo[1];
  var ps0 = useState(null); var prodSetup = ps0[0]; var setProdSetup = ps0[1];
  var ps1 = useState(false); var prodBusy = ps1[0]; var setProdBusy = ps1[1];
  var ps2 = useState(''); var prodMsg = ps2[0]; var setProdMsg = ps2[1];
  var ps3 = useState(null); var prodList = ps3[0]; var setProdList = ps3[1];
  var ps4 = useState(null); var prodDetails = ps4[0]; var setProdDetails = ps4[1];
  // v55.83-MS (Codex Round-3) — catalog-first Default Invoice Product picker: the cached Wave product list
  // (from the wave_products mirror) + a Refresh-from-Wave busy flag.
  var ps5 = useState([]); var prodOptions = ps5[0]; var setProdOptions = ps5[1];
  var ps6 = useState(false); var prodRefreshing = ps6[0]; var setProdRefreshing = ps6[1];
  // v55.83-LY (Codex #1) — push results get their OWN message state, rendered in Pending Sync. Previously
  // pushSelected wrote into prodMsg, so a bank-transaction push failure showed inside "Default Invoice
  // Product" — wrong box, very confusing.
  var psPush = useState(''); var pushMsg = psPush[0]; var setPushMsg = psPush[1];
  var pa0 = useState(false); var payBusy = pa0[0]; var setPayBusy = pa0[1];
  var pa1 = useState(''); var payMsg = pa1[0]; var setPayMsg = pa1[1];
  var pa2 = useState(null); var payList = pa2[0]; var setPayList = pa2[1];
  var pa3 = useState(false); var payShowAll = pa3[0]; var setPayShowAll = pa3[1]; // v55.83-LU — reveal all accounts so a missed bank/cash account can be overridden
  var ca0 = useState(false); var catBusy = ca0[0]; var setCatBusy = ca0[1];
  var ca1 = useState(''); var catMsg = ca1[0]; var setCatMsg = ca1[1];
  var ca2 = useState(0); var catCount = ca2[0]; var setCatCount = ca2[1];
  var cn0 = useState(false); var connecting = cn0[0]; var setConnecting = cn0[1]; // v55.83-KT one-click connect-to-Wave
  var cn1 = useState(''); var connectMsg = cn1[0]; var setConnectMsg = cn1[1];
  var cn2 = useState(null); var connectChoices = cn2[0]; var setConnectChoices = cn2[1];
  var sp0 = useState(false); var schemaBusy = sp0[0]; var setSchemaBusy = sp0[1];
  var sp1 = useState(null); var schemaResult = sp1[0]; var setSchemaResult = sp1[1];
  var bk0 = useState([]); var bankAccts = bk0[0]; var setBankAccts = bk0[1];
  var bk1 = useState(''); var bankSel = bk1[0]; var setBankSel = bk1[1];
  var bk2 = useState(false); var bankBusy = bk2[0]; var setBankBusy = bk2[1];
  var bk3 = useState(''); var bankMsg = bk3[0]; var setBankMsg = bk3[1];
  var [sel, setSel] = useState({});
  var [busy, setBusy] = useState(false);
  var [savingFlags, setSavingFlags] = useState(false);
  var [flagStatus, setFlagStatus] = useState(null); // v55.83-JN — persistent inline save status for the production unlock

  var active = getActiveWaveBusiness();
  var reg = registry.find(function (r) { return r.wave_business_id === active; });
  var isProd = !!(reg && reg.is_production !== false);
  // v55.83-HI — super-admin master switch to allow REAL production Wave pushes for this business.
  // Default OFF (column absent/false → locked, exactly as before). Flipped only by a super admin
  // after testing on the test silo. Server routes enforce the same flag independently.
  var productionUnlocked = !!(reg && reg.production_push_unlocked === true);

  function load() {
    setLoading(true);
    var activeNow = getActiveWaveBusiness();
    Promise.all([
      fetchAllRows('wave_business_registry', '*'),
      fetchAllRows('accounting_customers', '*', 'company_name', true),
      fetchAllRows('accounting_invoices', '*', 'created_at', false),
      loadSyncLogRows(activeNow),
      fetchAllRows('accounting_invoice_payments', '*', 'payment_date', false),
      fetchAllRows('bank_transactions', 'id, amount_abs, name, merchant_name, posted_date, date, direction, classification, wave_business_id, wave_account_id, wave_account_name, category_status, pending'), // v55.83-XT — pending read so it is never queued
      // v55.83-HE — split lines categorized to a Wave account. Resilient: if the table is missing
      // the Wave columns (migration not yet run), default to [] so the Sync Center still loads.
      supabase.from('bank_transaction_splits').select('id, bank_transaction_id, split_amount, wave_business_id, wave_account_name, category_status').then(function (x) { return x; }).catch(function () { return { data: [] }; })
    ]).then(function (res) {
      var rg = (res[0] && res[0].data) || [];
      setRegistry(rg);
      setCustomers(scopeIfRegistered((res[1] && res[1].data) || [], getActiveWaveBusiness(), rg, true));
      // Attach the originating bank deposit amount onto each payment row (for split/duplicate
      // detection in the queue) without changing what is stored.
      var btMap = {};
      ((res[5] && res[5].data) || []).forEach(function (bt) { if (bt && bt.id) { btMap[bt.id] = bt; } });
      var pays = ((res[4] && res[4].data) || []).map(function (p) {
        var bt = p && p.bank_transaction_id ? btMap[p.bank_transaction_id] : null;
        var orphanBank = !!(p && p.bank_transaction_id && !bt); // points to a missing bank txn
        return Object.assign({}, p, { _bank_amount: bt ? (Number(bt.amount_abs) || null) : null, _bank_name: bt ? (bt.name || null) : null, _orphan_bank: orphanBank });
      });
      setPayments(scopeIfRegistered(pays, getActiveWaveBusiness(), rg, true));
      setBankTxns(scopeIfRegistered((res[5] && res[5].data) || [], getActiveWaveBusiness(), rg, true));
      setSplitTxns(scopeIfRegistered((res[6] && res[6].data) || [], getActiveWaveBusiness(), rg, true));
      setInvoices(scopeIfRegistered((res[2] && res[2].data) || [], getActiveWaveBusiness(), rg, true));
      // v55.83-IM (QA fix) — wave_business_id didn't exist on wave_sync_log until this build, so the
      // old `=== active` filter matched undefined and HID every audit row (push rows AND import rows,
      // which scope via wave_record_id/business_id). Show rows for the active silo PLUS any row not
      // tagged with a wave_business_id, so the audit trail is visible instead of silently blank.
      setSyncLog(((res[3] && res[3].data) || []).filter(function (l) { return !activeNow || l.wave_business_id === activeNow || l.wave_record_id === activeNow || l.wave_business_id == null; }).map(function (l) {
        if (!l || l.entity_type !== 'bank_transaction' || !l.hub_record_id || !btMap[l.hub_record_id]) { return l; }
        var bt = btMap[l.hub_record_id];
        var bankCtx = {
          id: bt.id || null,
          description: bt.name || bt.merchant_name || 'Bank transaction',
          amount: bt.amount_abs != null ? bt.amount_abs : null,
          date: String(bt.posted_date || bt.date || '').slice(0, 10) || null,
          direction: bt.direction || null,
          category_name: bt.wave_account_name || null,
          category_id: bt.wave_account_id || null
        };
        var rp = Object.assign({}, l.response_payload || {});
        if (!rp.bank_transaction) { rp.bank_transaction = bankCtx; }
        return Object.assign({}, l, { response_payload: rp });
      }));
    }).catch(function (e) { console.error('[wave-sync] load', e); toast.error('Failed to load sync data'); })
      .finally(function () { setLoading(false); });
  }
  useEffect(function () { load(); }, [active]);

  function loadProdSetup() {
    if (!active) { setProdSetup(null); return; }
    supabase.from('wave_business_settings').select('*').eq('wave_business_id', active).then(function (r) {
      setProdSetup((r && r.data && r.data.length) ? r.data[0] : null);
    }).catch(function () { setProdSetup(null); });
  }
  useEffect(function () { loadProdSetup(); }, [active]);
  // v55.83-MS (Codex Round-3) — load the cached Wave product list for the Default Invoice Product picker.
  useEffect(function () { loadProdOptions(); }, [active]);

  // v55.83-GD — per-silo default bank account. The account list is sourced from THIS silo's bank
  // transactions (the same account_id Bank Review filters on), labelled via plaid_accounts.
  function loadBankAccts() {
    if (!active) { setBankAccts([]); return; }
    Promise.all([
      supabase.from('bank_transactions').select('account_id, name').eq('wave_business_id', active).limit(3000),
      supabase.from('plaid_accounts').select('plaid_account_id, name, mask')
    ]).then(function (res) {
      var pa = {}; ((res[1] && res[1].data) || []).forEach(function (a) { if (a && a.plaid_account_id) { pa[a.plaid_account_id] = a; } });
      var seen = {}; var list = [];
      ((res[0] && res[0].data) || []).forEach(function (t) {
        if (!t.account_id || seen[t.account_id]) { return; }
        seen[t.account_id] = true;
        var a = pa[t.account_id];
        var label = a ? ((a.name || 'Account') + (a.mask ? (' ··' + a.mask) : '')) : (t.name || ('Account ··' + String(t.account_id).slice(-4)));
        list.push({ account_id: t.account_id, label: label });
      });
      setBankAccts(list);
    }).catch(function () { setBankAccts([]); });
  }
  useEffect(function () { loadBankAccts(); setBankSel(''); setBankMsg(''); }, [active]);

  function saveDefaultBank(accId) {
    var chosen = null; bankAccts.forEach(function (a) { if (a.account_id === accId) { chosen = a; } });
    setBankBusy(true); setBankMsg('');
    hubFetch('/api/wave/default-bank-account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, user_id: (userProfile && userProfile.id) || null, default_plaid_account_id: accId || null, default_plaid_account_name: chosen ? chosen.label : null }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.saved) { setBankMsg(accId ? ('Default bank account set: ' + (d.default_plaid_account_name || d.default_plaid_account_id)) : 'Default bank account cleared.'); loadProdSetup(); toast.success('Default bank account saved'); }
        else if (d && d.db_error) { setBankMsg('Database save FAILED: ' + d.db_error + '\n\nIf this mentions a missing column, run the silo migration (adds default_plaid_account_id / default_plaid_account_name / default_bank_connection_id to wave_business_settings).'); toast.error('Save failed — see message'); }
        else if (d && d.error) { setBankMsg('Error: ' + d.error); toast.error('Save failed'); }
        else { setBankMsg(JSON.stringify(d, null, 2)); }
      })
      .catch(function (e) { setBankMsg('Request failed: ' + ((e && e.message) || String(e))); })
      .finally(function () { setBankBusy(false); });
  }

  function runProductSetup(mode, productId, productName) {
    setProdBusy(true); setProdMsg(''); setProdDetails(null); if (mode !== 'select') { setProdList(null); }
    var payload = { wave_business_id: active, mode: mode, user_id: (userProfile && userProfile.id) || null };
    if (productId) { payload.product_id = productId; payload.product_name = productName; }
    if (mode === 'select') { payload.mode = 'select'; }
    hubFetch('/api/wave/product-setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.products) { setProdList(d.products); setProdMsg('Found ' + d.products.length + ' products. Pick one to use as the default invoice product.'); setProdDetails(null); }
        else if (d && d.saved) { setProdMsg('Saved. Default invoice product set to ' + (d.default_invoice_product_name || d.default_invoice_product_id) + '. (source: ' + (d.source || '') + ')'); setProdDetails(null); loadProdSetup(); setProdList(null); toast.success('Default invoice product configured'); }
        else if (d && d.db_error) { setProdMsg('Database save FAILED: ' + d.db_error + '\n\nIf this mentions a missing column (e.g. "source"), run:\nALTER TABLE wave_business_settings ADD COLUMN IF NOT EXISTS source text;'); toast.error('Save failed — see message'); }
        else if (d && d.error) { setProdMsg('Error: ' + d.error + (d.wave_error_summary ? ('\n' + d.wave_error_summary) : '')); setProdDetails(d.response || d); toast.error('Product setup failed'); }
        else { setProdMsg('Product setup returned an unexpected response. Open details below.'); setProdDetails(d); }
      })
      .catch(function (e) { setProdMsg('Request failed: ' + ((e && e.message) || String(e))); })
      .finally(function () { setProdBusy(false); });
  }

  // v55.83-MS (Codex Round-3) — load the silo's cached Wave products (picker dropdown source) from the
  // wave_products mirror via product-setup mode:'cached' (RLS-proof, all pages — not a live page-1 query).
  function loadProdOptions() {
    if (!active) { setProdOptions([]); return; }
    hubFetch('/api/wave/product-setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, mode: 'cached', user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.json(); })
      .then(function (d) { setProdOptions((d && d.products) || []); })
      .catch(function () { setProdOptions([]); });
  }

  // Pull the latest products FROM Wave into the mirror, then reload the dropdown. ONE button replaces Find/List.
  function refreshProductsFromWave() {
    if (!active) { return; }
    setProdRefreshing(true); setProdMsg('');
    hubFetch('/api/wave/sync-products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var res0 = d && d.results && d.results.length ? d.results[0] : null;
        // v55.83-MS (gap-finder #6) — distinguish a genuine empty pull from an unbound/placeholder silo.
        if (d && d.ok) {
          var pulled = (res0 && res0.pulled) || 0;
          setProdMsg('Pulled ' + pulled + ' products from Wave.' + (pulled === 0 ? ' (If you expected products, confirm this silo is bound to its real Wave business in Accounting → Wave Connection.)' : ''));
          loadProdOptions();
        } else { setProdMsg('Refresh failed: ' + ((res0 && res0.error) || (d && d.error) || (d && d.placeholder ? 'this silo is a placeholder — bind it to a real Wave business first' : 'unknown error'))); }
      })
      .catch(function (e) { setProdMsg('Refresh failed: ' + ((e && e.message) || String(e))); })
      .finally(function () { setProdRefreshing(false); });
  }

  function runPaymentAccountSetup(mode, accountId, accountName, allowAny) {
    setPayBusy(true); setPayMsg(''); if (mode !== 'select') { setPayList(null); }
    var payload = { wave_business_id: active, mode: mode, user_id: (userProfile && userProfile.id) || null };
    if (accountId) { payload.account_id = accountId; payload.account_name = accountName; }
    if (allowAny) { payload.allow_any = true; } // v55.83-LU — explicit override for a bank/cash account my auto-detect missed
    hubFetch('/api/wave/payment-account-setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.accounts) { setPayList(d.accounts); var _cap = d.accounts.filter(function (ac) { return ac.payment_capable; }).length; setPayMsg('Found ' + d.accounts.length + ' accounts (' + _cap + ' usable bank/cash). Pick the bank/cash account where Wave should record invoice payments.' + (_cap === 0 ? ' If 0, your Wave business may have no Cash & Bank account yet — create a "Cash on Hand" in Wave, then refresh.' : '')); }
        else if (d && d.saved) { setPayMsg('Saved. Payment account set to ' + (d.default_payment_account_name || d.default_payment_account_id) + '.'); loadProdSetup(); setPayList(null); toast.success('Wave payment account configured'); }
        else if (d && d.db_error) { setPayMsg('Database save FAILED: ' + d.db_error + '\n\nIf this mentions a missing column, run:\nALTER TABLE wave_business_settings ADD COLUMN IF NOT EXISTS default_payment_account_name text;'); toast.error('Save failed — see message'); }
        else if (d && d.error) { setPayMsg('Error: ' + d.error); }
        else { setPayMsg(JSON.stringify(d, null, 2)); }
      })
      .catch(function (e) { setPayMsg('Request failed: ' + ((e && e.message) || String(e))); })
      .finally(function () { setPayBusy(false); });
  }

  function loadCatCount() {
    if (!active) { setCatCount(0); return; }
    supabase.from('wave_categories').select('id', { count: 'exact', head: true }).eq('wave_business_id', active)
      .then(function (r) { setCatCount((r && r.count) || 0); })
      .catch(function () { setCatCount(0); });
  }
  useEffect(function () { loadCatCount(); }, [active]);
  // v55.83-MC/MN — load/set the per-account feed owner (Hub vs Wave feed).
  function loadFeedOwners() {
    if (!active || isPlaceholderWaveBusiness(active)) { setFeedOwners(null); return; }
    hubFetch('/api/wave/account-feed-owner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'list', wave_business_id: active, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.ok) { setFeedOwners(d.accounts || []); setFeedOwnerMig(d.migration_applied !== false); } else { setFeedOwners([]); } })
      .catch(function () { setFeedOwners([]); });
  }
  useEffect(function () { loadFeedOwners(); }, [active]);
  function setFeedOwner(acctId, owner, acctIds) {
    setFeedOwnerBusy(true); setFeedOwnerMsg('');
    hubFetch('/api/wave/account-feed-owner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set', wave_business_id: active, wave_account_id: acctId, wave_account_ids: acctIds || null, wave_feed_owner: owner, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.saved) { setFeedOwnerMsg('Saved.'); loadFeedOwners(); toast.success('Account feed owner updated'); }
        else if (d && d.db_error) { setFeedOwnerMsg('Save failed: ' + d.db_error); toast.error('Save failed — see message'); }
        else { setFeedOwnerMsg((d && d.error) || 'Save failed.'); }
      })
      .catch(function (e) { setFeedOwnerMsg('Request failed: ' + ((e && e.message) || String(e))); })
      .then(function () { setFeedOwnerBusy(false); });
  }

  // v55.83-KT — ONE-CLICK CONNECT. Stop telling the user to go hunt the bind tool. This: (1) asks the
  // server what Wave businesses the configured token can actually access, (2) finds the one that matches
  // this silo (by name), (3) binds it via the hardened, all-or-nothing bind route. If the token can't see
  // a match, it says EXACTLY that (the one real blocker: the token doesn't have access to that Wave account).
  function normName(s) { return String(s || '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, ''); }
  function doBind(toId, toName) {
    var body = { from_wave_business_id: active, to_wave_business_id: toId, to_label: toName || null, user_id: (userProfile && userProfile.id) || null };
    setConnectMsg('Connecting "' + ((reg && reg.label) || active) + '" → "' + (toName || toId) + '"…');
    hubFetch('/api/wave/bind-business', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({}, body, { dry_run: true })) })
      .then(function (r) { return r.json(); })
      .then(function (dry) {
        if (!dry || dry.ok === false) { setConnecting(false); setConnectMsg('✕ ' + ((dry && dry.error) || 'Could not preview the connection.')); return null; }
        if (!window.confirm('Connect "' + ((reg && reg.label) || active) + '" to your Wave business "' + (toName || toId) + '"?\n\n' + dry.message)) { setConnecting(false); setConnectMsg('Cancelled — nothing changed.'); return null; }
        return hubFetch('/api/wave/bind-business', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({}, body, { dry_run: false })) }).then(function (r2) { return r2.json(); });
      })
      .then(function (res) {
        if (!res) { return; }
        setConnecting(false);
        setConnectMsg((res.ok ? '✓ ' : '✕ ') + (res.message || res.error || 'done'));
        if (res.ok) {
          setConnectChoices(null);
          /* v55.83-KW (Codex) — point the browser at the NEW real GUID before reload, else the page stays on the placeholder and still looks unconnected. */
          var newGuid = res.to_wave_business_id || toId;
          try { setActiveWaveBusiness(newGuid); } catch (eS) {}
          /* v55.83-LE (workflow P3) — a freshly-bound real GUID has NO Wave categories yet (the placeholder
             had none to carry over), so the categorize dropdown would be empty until a manual pull. Auto-pull
             the chart of accounts now (production needs includeProduction:true), THEN reload. */
          setConnectMsg('✓ Connected. Pulling this business’s Wave chart of accounts…');
          hubFetch('/api/wave/sync-categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: newGuid, includeProduction: true, user_id: (userProfile && userProfile.id) || null }) })
            .then(function (rc) { return rc.json(); }).catch(function () { return null; })
            .then(function () { setTimeout(function () { if (typeof window !== 'undefined') { window.location.reload(); } }, 1200); });
        }
      })
      .catch(function (e) { setConnecting(false); setConnectMsg('✕ Connect failed: ' + ((e && e.message) || 'network error')); });
  }
  function connectToWave() {
    setConnecting(true); setConnectChoices(null); setConnectMsg('Checking what your Wave token can access…');
    hubFetch('/api/wave/check').then(function (r) { return r.json(); })
      .then(function (chk) {
        if (!chk || chk.connected === false) { setConnecting(false); setConnectMsg('✕ ' + ((chk && chk.error) || 'Your Wave token is not connected. Add WAVE_ACCESS_TOKEN in Vercel, then redeploy.')); return; }
        var bizs = (chk.businesses || []).filter(function (b) { return b && !b.isPersonal; });
        if (!bizs.length) { setConnecting(false); setConnectMsg('✕ Your Wave token can\'t see ANY Wave businesses. It needs access to the Wave account that owns this silo\'s books — add/replace WAVE_ACCESS_TOKEN in Vercel with a token for that account.'); return; }
        // v55.83-KU — match the silo to a business the token can see. STRONG = substring either way;
        // otherwise a shared DISTINCTIVE word (len>=3, minus generic terms like production/test/inc) — so
        // "Real KTC (Production)" auto-matches a Wave business named e.g. "KTC International". Exactly one
        // candidate -> auto-connect; more than one -> show a pick-list (safe; bind is dry-run-confirmed).
        var STOP = { production: 1, prod: 1, test: 1, the: 1, and: 1, inc: 1, llc: 1, ltd: 1, co: 1, company: 1, corp: 1 };
        var tokensOf = function (s) { return String(s || '').toLowerCase().replace(/\(.*?\)/g, '').split(/[^a-z0-9]+/).filter(function (t) { return t && t.length >= 3 && !STOP[t]; }); };
        var labelCore = normName((reg && reg.label) || active);
        var labelToks = tokensOf((reg && reg.label) || active);
        var cands = [];
        bizs.forEach(function (b) {
          var n = normName(b.name);
          if (n && labelCore && (n.indexOf(labelCore) >= 0 || labelCore.indexOf(n) >= 0)) { cands.push(b); return; }
          var bt = tokensOf(b.name);
          for (var ti = 0; ti < labelToks.length; ti++) { if (bt.indexOf(labelToks[ti]) >= 0) { cands.push(b); return; } }
        });
        // v55.83-KW (Codex) — auto-connect ONLY a confident NAME match. Never auto-bind a single business
        // that doesn't match the silo (it might be the wrong company's real books) — force an explicit pick.
        var match = (cands.length === 1) ? cands[0] : null;
        if (match) { doBind(match.id, match.name); return; }
        // ambiguous (or no clear match) — let the user pick from what the token can see (one click each)
        setConnecting(false);
        setConnectChoices(cands.length > 1 ? cands : bizs);
        setConnectMsg(cands.length > 1
          ? ('More than one of your Wave businesses could be "' + ((reg && reg.label) || active) + '". Pick the right one:')
          : ('Your Wave token sees ' + bizs.length + ' business(es) but none clearly matches "' + ((reg && reg.label) || active) + '". Pick the right one:'));
      })
      .catch(function (e) { setConnecting(false); setConnectMsg('✕ Could not reach Wave: ' + ((e && e.message) || 'network error')); });
  }

  function runSchemaCheck() {
    setSchemaBusy(true); setSchemaResult(null);
    hubFetch('/api/wave/preflight-schema', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.text().then(function (t) { var ct = (r.headers && r.headers.get && r.headers.get('content-type')) || ''; if (!r.ok || ct.indexOf('application/json') < 0) { throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 200)); } return JSON.parse(t); }); })
      .then(function (d) { setSchemaResult(d); if (d && d.all_green) { toast.success('Database setup looks complete'); } else { toast.error('Some database columns are missing — see list'); } })
      .catch(function (e) { setSchemaResult({ ok: false, error: (e && e.message) || String(e) }); })
      .finally(function () { setSchemaBusy(false); });
  }

  // v55.83-LP — guided prefill Step 1: import customers then invoices for the active silo (so invoices
  // exist in the Hub before the link prefill runs). Reuses the existing import routes (WaveImportTab uses
  // the same ones); customers first because invoices link to them.
  var [impBusy, setImpBusy] = useState(false);
  var [impResult, setImpResult] = useState(null);
  function runImportInvoicesCustomers() {
    if (!active) { toast.error('Select a Wave business first.'); return; }
    setImpBusy(true); setImpResult(null);
    var uid = (userProfile && userProfile.id) || null;
    hubFetch('/api/wave/import-customers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessId: active, userId: uid }) })
      .then(function (r) { return r.json(); })
      .then(function (cust) {
        return hubFetch('/api/wave/import-invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessId: active, userId: uid }) })
          .then(function (r2) { return r2.json(); })
          .then(function (inv) { return { cust: cust, inv: inv }; });
      })
      .then(function (res) {
        setImpResult(res); setImpBusy(false);
        var custOk = res.cust && res.cust.ok; var invOk = res.inv && res.inv.ok;
        if (custOk && invOk) { toast.success('Imported customers + invoices from Wave.'); load(); }
        else { toast.error('Import issue: ' + ((res.cust && res.cust.error) || (res.inv && res.inv.error) || 'see details below')); }
      })
      .catch(function (e) { setImpBusy(false); toast.error((e && e.message) || 'Import failed.'); });
  }

  function runCategoryPull() {
    if (!active) { toast.error('Select a Wave business first.'); return; }
    setCatBusy(true); setCatMsg('Pulling Wave Chart of Accounts…');
    hubFetch('/api/wave/sync-categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.text().then(function (t) { var ct = (r.headers && r.headers.get && r.headers.get('content-type')) || ''; if (!r.ok || ct.indexOf('application/json') < 0) { throw new Error('Got HTTP ' + r.status + ': ' + t.slice(0, 200)); } return JSON.parse(t); }); })
      .then(function (d) {
        // v55.83-JO — the pull is per-business and can FAIL or return 0 accounts for THIS silo even
        // when the overall request is ok:true (e.g. the single Wave token can't access Real KTC's
        // business). The old code showed "Done. 0 new" + a success toast and hid that — exactly why
        // Real KTC looked "pulled" but had no categories. Surface the real per-business result.
        if (d && d.results && d.results.length) {
          var res0 = d.results[0];
          var sum = res0.summary || res0;
          if (res0.ok === false) {
            setCatMsg('⛔ ' + (res0.business || 'This silo') + ': Wave returned an error — ' + (res0.error || (res0.errors && res0.errors.join('; ')) || 'unknown') + '. The Wave token likely cannot access this business, or it has no Chart of Accounts. No categories were pulled.');
            toast.error('Category pull failed for this silo'); loadCatCount(); return;
          }
          var totalAcc = (res0.total != null) ? res0.total : ((sum.created || 0) + (sum.updated || 0) + (sum.skipped || 0));
          if (!totalAcc) {
            setCatMsg('⚠ ' + (res0.business || 'This silo') + ': Wave returned 0 accounts. Either the Wave token has no access to this business, or this business has no Chart of Accounts yet. Nothing to categorize with until this returns accounts.');
            toast.error('No Wave accounts returned for this silo'); loadCatCount(); return;
          }
          setCatMsg('✅ ' + (res0.business || 'Done') + ': ' + totalAcc + ' Wave accounts (' + (sum.created || 0) + ' new, ' + (sum.updated || 0) + ' updated, ' + (sum.skipped || 0) + ' unchanged).');
          toast.success('Wave categories synced'); loadCatCount();
        } else if (d && (d.created != null || d.updated != null)) {
          setCatMsg('Done. ' + (d.created || 0) + ' new, ' + (d.updated || 0) + ' updated, ' + (d.skipped || 0) + ' unchanged.');
          toast.success('Wave categories synced'); loadCatCount();
        } else if (d && d.message) { setCatMsg('⚠ ' + d.message); toast.error('No categories pulled — see message'); loadCatCount(); }
        else if (d && d.error) { setCatMsg('⛔ Error: ' + d.error); toast.error('Category sync failed'); }
        else { setCatMsg(JSON.stringify(d).slice(0, 300)); loadCatCount(); }
      })
      .catch(function (e) { setCatMsg('Request failed: ' + ((e && e.message) || String(e))); toast.error('Category sync failed'); })
      .finally(function () { setCatBusy(false); });
  }

  // Eligible (pushable) Hub records for the active silo — STRICT same-silo match only.
  // v55.83-EJ — a record is pushable only if its wave_business_id EXACTLY equals the active
  // silo. No legacy/null inclusion here (that is fine for viewing, not for pushing), and
  // never offer placeholder-silo rows (REAL_KTC_WAVE_BUSINESS_ID / TEST_WAVE_BUSINESS_ID).
  var queue = useMemo(function () {
    var rows = [];
    var bad = { 'REAL_KTC_WAVE_BUSINESS_ID': 1, 'TEST_WAVE_BUSINESS_ID': 1 };
    // Known contaminated customers (wrong/unregistered Wave silo) — never push their records.
    // Invoices 01/02/56666/5656 link to these; kept here so payments show a clear blocked reason.
    var contaminatedCust = {
      'e17b9405-275a-45ec-b5f3-8461a2f5d2c0': 1,
      '46bfbd33-47e0-442b-9a51-98ba19b3ed3d': 1,
      'f00a1fff-23bc-4899-9472-576e0f214dbc': 1
    };
    customers.forEach(function (c) {
      if (c.wave_business_id !== active) { return; }
      if (bad[c.wave_business_id]) { return; }
      if (!c.wave_customer_id && c.source !== 'wave_import' && (c.company_name || c.name)) {
        rows.push({ key: 'customer:' + c.id, action: 'customer', id: c.id, label: c.company_name || c.name, amount: null, record: c });
      }
    });
    // v55.83-MS — build customer lookup + the pending-payment set BEFORE the invoice loop so invoice rows can
    // show the customer name (Feature A) and an UNAPPROVED invoice that has a pending payment can be surfaced as
    // a "Needs approval" prerequisite row (Feature B) instead of being invisible while its payment is blocked.
    var custById = {};
    customers.forEach(function (c) { custById[c.id] = c; });
    var ACTIONABLE = { 'pending_wave_sync': 1, 'manual_wave_action_required': 1, 'payment_schema_pending': 1, 'sync_failed': 1, 'failed': 1, 'syncing': 1 };
    function invCustName(inv) {
      var c = custById[inv.accounting_customer_id] || custById[inv.customer_id];
      return c ? (c.company_name || c.contact_name || c.name || '') : (inv.customer_name || inv.customer_company_name || '');
    }
    invoices.forEach(function (inv) {
      if (inv.wave_business_id !== active) { return; }
      if (bad[inv.wave_business_id]) { return; }
      if (isHubPreload(inv)) { return; }
      var invCust = invCustName(inv);
      // Feature A — label shows customer + invoice number, matching payment rows.
      var invLabel = 'Invoice · ' + (invCust ? (invCust + ' · ') : '') + inv.invoice_number;
      // STRICT (v55.83-FY): only an exactly-approved invoice is pushable. Blank/null/'draft'/'review' is not.
      if (!inv.wave_invoice_id && inv.source !== 'wave_import' && inv.is_historical !== true && inv.approval_status === 'approved') {
        rows.push({ key: 'invoice:' + inv.id, action: 'invoice', id: inv.id, label: invLabel, amount: inv.total_amount, record: inv });
      }
      // v55.83-MT (Codex Round 4) — the old Feature-B "invneedsapproval:" row was REMOVED: it duplicated the
      // payment row for the SAME invoice/payment pair (both rendered the invoice + the same "Approve & Push
      // invoice" button via prereqInvoiceId), so a blocked pair showed TWO rows. The payment row already
      // surfaces the invoice identity + the one-click Approve & Push + the dependency-chain reason, so it is the
      // single actionable row. (invoiceIdsWithPendingPayment is no longer needed here.)
      // DRAFT REPAIR (v55.83-FY): an approved invoice already in Wave but stuck as DRAFT must be surfaced
      // (not hidden just because it has a wave_invoice_id) — payments to it are refused until it is saved/approved.
      if (inv.wave_invoice_id && inv.approval_status === 'approved' && (inv.wave_status === 'DRAFT' || inv.wave_sync_status === 'pushed_draft')) {
        rows.push({ key: 'invrepair:' + inv.id, action: 'invoice', id: inv.id, label: invLabel + ' · needs Wave status repair', amount: inv.total_amount, sub: '⛔ Wave invoice is DRAFT — open/save (approve) it in Wave, then run Wave Import/Reconcile so the Hub records it as SAVED.', blocked: 'Wave invoice is DRAFT — save/approve it in Wave first.', record: inv });
      }
    });
    // Pending PAYMENT rows: a matched payment is its own Wave action (invoicePaymentCreateManual),
    // even when the invoice is already in Wave. Without this, a payment matched to an
    // already-synced invoice (e.g. Adel Saeed / invoice 6) would never appear here.
    var invById = {};
    invoices.forEach(function (i) { invById[i.id] = i; });
    // custById + ACTIONABLE already built above (before the invoice loop, for Feature A/B).
    // Pre-pass: group actionable payments by bank_transaction_id to detect a single bank
    // deposit allocated to multiple invoices (split) vs the SAME deposit duplicated (error).
    var byBankTxn = {};
    payments.forEach(function (p) {
      if (!p || p.wave_business_id !== active || bad[p.wave_business_id]) { return; }
      if (isPaymentVoid(p) || p.wave_payment_id) { return; }
      if (!ACTIONABLE[p.sync_status]) { return; }
      if (!p.bank_transaction_id) { return; }
      if (!byBankTxn[p.bank_transaction_id]) { byBankTxn[p.bank_transaction_id] = { count: 0, total: 0, bankAmount: null }; }
      byBankTxn[p.bank_transaction_id].count += 1;
      byBankTxn[p.bank_transaction_id].total = Math.round((byBankTxn[p.bank_transaction_id].total + (Number(p.amount) || 0)) * 100) / 100;
      if (p._bank_amount != null) { byBankTxn[p.bank_transaction_id].bankAmount = Number(p._bank_amount); }
    });
    // v55.83-IN — every bank txn that has ANY non-void payment (pending OR already synced) is
    // "matched" and must not also appear in the Hub-only categorize list.
    var matchedTxnIds = {};
    payments.forEach(function (p) {
      if (!p || isPaymentVoid(p) || !p.bank_transaction_id) { return; }
      matchedTxnIds[p.bank_transaction_id] = true;
    });
    payments.forEach(function (p) {
      if (!p) { return; }
      if (p.wave_business_id !== active) { return; }
      if (bad[p.wave_business_id]) { return; }
      if (isPaymentVoid(p)) { return; }
      if (p.wave_payment_id) { return; } // already pushed to Wave
      // Show every payment that still needs action — not only pending_wave_sync. Otherwise a
      // payment that a push attempt moved to manual_wave_action_required would vanish.
      if (!ACTIONABLE[p.sync_status]) { return; } // synced / manual_done / void excluded
      if (!(Number(p.amount) > 0)) { return; }
      if (!p.payment_date) { return; }
      var inv = invById[p.accounting_invoice_id];
      // The deposit stays matched above even when this payment is Hub-only.
      if (isHubPreload(inv)) { return; }
      var cust = custById[p.accounting_customer_id];
      var invWaveId = p.wave_invoice_id || (inv && inv.wave_invoice_id) || null;
      var custWaveId = p.wave_customer_id || (cust && cust.wave_customer_id) || null;
      var invNo = inv ? (inv.invoice_number || inv.id) : (p.accounting_invoice_id || '?');
      var custName = cust ? (cust.company_name || cust.contact_name || cust.name || '(customer)') : '(customer)';
      // Bank-transaction sharing: is this deposit linked to more than one payment row?
      var grp = p.bank_transaction_id ? byBankTxn[p.bank_transaction_id] : null;
      var shareNote = null;
      var dupBlock = null;
      if (grp && grp.count > 1) {
        var bankAmt = grp.bankAmount;
        if (bankAmt != null && grp.total > bankAmt + 0.0001) {
          dupBlock = 'Same bank deposit over-allocated (' + grp.total + ' across ' + grp.count + ' invoices > deposit ' + bankAmt + ') — review before syncing';
        } else {
          shareNote = 'Split: same bank deposit on ' + grp.count + ' invoices (total ' + grp.total + (bankAmt != null ? ' / deposit ' + bankAmt : '') + ')';
        }
      }
      // v55.83-MS (Codex) — classify the invoice prerequisite for the dependency-chain wording + Approve&Push.
      var prereqInvoiceId = inv ? inv.id : null;
      var prereqNeedsApproval = !!(inv && !inv.wave_invoice_id && inv.source !== 'wave_import' && inv.is_historical !== true && inv.approval_status !== 'approved');
      var prereqNeedsPush = !!(inv && !inv.wave_invoice_id && inv.approval_status === 'approved' && inv.source !== 'wave_import' && inv.is_historical !== true);
      var blocked = null;
      // Orphaned payment guard: the row references a bank transaction that no longer exists
      // (deleted or replaced by a Plaid re-sync). Never push these to Wave.
      var orphanBank = p._orphan_bank === true;
      if (orphanBank) { blocked = 'Bank deposit not found (stale/deleted match) — review or void'; }
      else if (contaminatedCust[p.accounting_customer_id]) { blocked = 'Invoice/customer belongs to a wrong or unregistered Wave silo — do not push'; }
      else if (!invWaveId) {
        // Full dependency chain so the user knows the exact next step (not just "Invoice not yet in Wave").
        if (!inv) { blocked = 'Linked invoice not found in this silo'; }
        else if (inv.source === 'wave_import' || inv.is_historical === true) { blocked = 'Invoice ' + invNo + ' is historical/imported — reconcile its Wave id (not pushable)'; }
        else if (prereqNeedsApproval) { blocked = 'Approve invoice ' + invNo + ' first → push invoice to Wave → then push payment'; }
        else { blocked = 'Push invoice ' + invNo + ' to Wave first → then push payment'; }
      }
      else if (!custWaveId) { blocked = 'Customer not yet in Wave'; }
      else if (inv && (inv.wave_status === 'DRAFT' || inv.wave_sync_status === 'pushed_draft')) { blocked = 'Wave invoice is DRAFT — approve/repair it (use "Approve in Wave") before pushing this payment. Retrying the payment will hit the same Wave error.'; }
      else if (dupBlock) { blocked = dupBlock; }
      else if (p.sync_status === 'syncing') { blocked = 'Currently syncing to Wave…'; }
      // A push that FAILED is retryable — it is NOT a hard data block. Only the real guards above
      // (orphan, contaminated/wrong silo, missing Wave invoice/customer id, over-allocated deposit,
      // currently syncing) prevent a push. A sync_failed/failed row with none of those stays
      // selectable so it can be retried (e.g. after a code fix deploys), instead of being lumped in
      // with truly blocked/contaminated records.
      var retryFail = null;
      if (!blocked && (p.sync_status === 'sync_failed' || p.sync_status === 'failed')) {
        retryFail = p.sync_error || 'Previous push failed';
      }
      var subBits = [];
      if (p.payment_date) { subBits.push(p.payment_date); }
      subBits.push('status: ' + (p.sync_status || '?'));
      if (p.bank_transaction_id) { subBits.push('bank txn ' + String(p.bank_transaction_id).substring(0, 8)); }
      if (p.payment_match_id) { subBits.push('match ' + String(p.payment_match_id).substring(0, 8)); }
      if (shareNote) { subBits.push('⚠ ' + shareNote); }
      if (blocked) { subBits.push('⛔ ' + blocked); }
      else if (retryFail) { subBits.push('↻ Failed (retryable): ' + retryFail); }
      rows.push({
        key: 'payment:' + p.id, action: 'payment', id: p.id,
        label: 'Payment · ' + custName + ' · Invoice ' + invNo,
        amount: Number(p.amount) || 0,
        sub: subBits.join(' · '),
        blocked: blocked,
        retryable: !!retryFail,
        draftBlockedInvoiceId: (inv && (inv.wave_status === 'DRAFT' || inv.wave_sync_status === 'pushed_draft')) ? inv.id : null,
        // v55.83-MS — when the payment is blocked because its invoice isn't in Wave, expose the invoice + what
        // it needs so the row can show a one-click "Approve & Push invoice" / "Push invoice" action.
        prereqInvoiceId: (!invWaveId && (prereqNeedsApproval || prereqNeedsPush)) ? prereqInvoiceId : null,
        prereqNeedsApproval: prereqNeedsApproval,
        prereqNeedsPush: prereqNeedsPush,
        record: Object.assign({}, p, { wave_invoice_id: invWaveId, wave_customer_id: custWaveId, _invoice_number: invNo, _customer_name: custName })
      });
    });
    // v55.83-GS — bank transactions categorized/classified for Wave must STILL appear here
    // (truthful), not silently vanish because they aren't a customer/invoice/payment. There is no
    // generic Wave transaction push route yet, so they are shown BLOCKED ("Hub-only — not
    // implemented yet") — visible and never pushed. category_status is the bank-txn sync flag.
    // v55.83-MA (Codex P0 #2) — a Wave-rejected push sets category_status='sync_failed', which used to drop
    // the row out of Pending entirely (the user saw "nothing", only a Sync Log line). Keep failed rows here,
    // RETRYABLE, with their exact last error inline. Build a hub_record_id -> last failed error_message map.
    var lastFailErr = {};
    (syncLog || []).forEach(function (l) {
      if (!l || l.success !== false || l.entity_type !== 'bank_transaction' || !l.hub_record_id) { return; }
      if (!(l.hub_record_id in lastFailErr)) { lastFailErr[l.hub_record_id] = l.error_message || 'failed'; } // syncLog is newest-first
    });
    bankTxns.forEach(function (bt) {
      if (!bt || bt.wave_business_id !== active) { return; }
      if (bt.pending === true) { return; } // v55.83-XT — a pending line never goes to Wave
      var btStatus = String(bt.category_status || '');
      if (btStatus !== 'pending_wave_sync' && btStatus !== 'sync_failed' && btStatus !== 'failed') { return; }
      var btFailed = (btStatus === 'sync_failed' || btStatus === 'failed');
      // v55.83-IN (core fix) — if this transaction has been MATCHED to an invoice, it already
      // produced a payment row (the actual Wave-bound item, shown in the payments section above).
      // Do NOT also list it here as a "Hub-only" categorization — that made a matched deposit look
      // blocked/stuck when its payment is really what pushes to Wave.
      if (matchedTxnIds[bt.id] || bt.matched_invoice_id || bt.linked_id) { return; }
      // v55.83-KZ — Wave DOES accept categorized transactions (moneyTransactionCreate, verified live).
      // A categorized bank txn is now a real PUSH; an uncategorized one stays Hub-only until classified.
      var hasCat = !!bt.wave_account_id;
      // v55.83-LZ — the SERVER now resolves the bank-side anchor PER-ACCOUNT (matches this txn's bank to its
      // Wave bank account by mask; falls back to the silo default) and returns a precise reason if it can't.
      // So a categorized txn is pushable here; we no longer client-block on a missing GLOBAL deposit account
      // (that wrongly blocked multi-account silos that resolve per-account). Dry Run shows the exact anchor.
      var bb = [];
      if (bt.posted_date || bt.date) { bb.push(String(bt.posted_date || bt.date).substring(0, 10)); }
      if (bt.classification) { bb.push('class: ' + bt.classification); }
      if (bt.wave_account_name) { bb.push('→ ' + bt.wave_account_name); }
      if (btFailed) { bb.push('⚠ last push FAILED — fix & retry: ' + (lastFailErr[bt.id] || 'see Sync Log')); }
      else if (hasCat) { bb.push('posts to Wave as a money transaction (bank side auto-resolved — Dry Run shows which Wave account)'); }
      else { bb.push('ℹ Pick a Wave Category for this transaction in Bank Review, then it can post to Wave.'); }
      rows.push({
        key: 'banktxn:' + bt.id, action: 'transaction', id: bt.id,
        label: (btFailed ? '↻ ' : '') + 'Bank txn · ' + (bt.name || ('#' + String(bt.id).substring(0, 8))) + (bt.wave_account_name ? (' · ' + bt.wave_account_name) : ''),
        amount: Number(bt.amount_abs) || 0,
        sub: bb.join(' · '),
        retryable: btFailed,
        blocked: hasCat ? null : 'Pick a Wave category first (Bank Review).',
        hubOnly: !hasCat,
        record: bt
      });
    });
    // v55.83-HE (Codex QA FAIL fix) — split lines that picked a Wave category must ALSO appear
    // here (truthful), not vanish because the parent txn was split. Same Hub-only blocked status
    // as bank txns until a generic Wave category push exists.
    splitTxns.forEach(function (sp) {
      if (!sp || sp.wave_business_id !== active) { return; }
      if (sp.category_status !== 'pending_wave_sync') { return; }
      var sb = [];
      if (sp.wave_account_name) { sb.push('→ ' + sp.wave_account_name); }
      sb.push('ℹ Split-line transaction push to Wave is the next step; for now the split stays in the Hub. (Single-category bank transactions DO push now.)');
      rows.push({
        key: 'split:' + sp.id, action: 'bank_transaction_split', id: sp.id,
        label: 'Split line · ' + (sp.wave_account_name || 'Wave category'),
        amount: Number(sp.split_amount) || 0,
        sub: sb.join(' · '),
        blocked: 'Split-line Wave push coming next — stays in the Hub for now.',
        hubOnly: true,
        record: sp
      });
    });
    return rows;
  }, [customers, invoices, payments, bankTxns, splitTxns, active, prodSetup, syncLog]);

  // v55.83-IN (Codex) — separate actionable Wave pushes (customers/invoices/payments) from
  // Hub-only bank categorizations that Wave's API cannot accept. They must NOT inflate the main
  // pending count or sit in the push list as if they were pushable.
  var actionableQueue = queue.filter(function (q) { return !q.hubOnly; });
  var hubOnlyQueue = queue.filter(function (q) { return q.hubOnly; });

  function toggle(key) { setSel(function (p) { var n = Object.assign({}, p); if (n[key]) { delete n[key]; } else { n[key] = true; } return n; }); }

  // Mark a queued payment as entered-in-Wave-manually (clears it from the pending queue
  // without faking a wave_payment_id). Logged to audit_log via dbUpdate.
  function markManualDone(paymentId) {
    if (!paymentId) { return; }
    if (!isSuperAdmin && !canMarkManualDone) { toast.error('You do not have the Payments: Mark Manual Done permission.'); return; }
    var ref = window.prompt('Enter the Wave reference / receipt # for the payment you recorded in Wave (required). This is logged. Leave blank to cancel.');
    if (ref == null) { return; }
    ref = String(ref).trim();
    if (!ref) { toast.error('A Wave reference is required to mark a payment as manually done.'); return; }
    dbUpdate('accounting_invoice_payments', paymentId, { sync_status: 'manual_done', last_synced_at: new Date().toISOString(), sync_error: 'MANUAL WAVE ENTRY by ' + ((userProfile && (userProfile.full_name || userProfile.email || userProfile.id)) || 'super_admin') + ' - Wave ref: ' + ref }, (userProfile && userProfile.id))
      .then(function () {
        try { supabase.from('wave_sync_log').insert({ wave_business_id: active, entity_type: 'payment', hub_record_id: paymentId, action: 'manual_done', dry_run: false, success: true, response_payload: { wave_reference: ref, by: (userProfile && userProfile.id) || null }, error_message: null, attempted_at: new Date().toISOString() }); } catch (eLog) {}
        toast.success('Marked as entered in Wave manually (ref: ' + ref + ')'); load();
      })
      .catch(function (e) { toast.error('Could not update: ' + ((e && e.message) || 'error')); });
  }

  // v55.83-IN — one-click approve a DRAFT invoice in Wave (DRAFT -> SAVED) so it accepts payments,
  // instead of telling the user to open Wave and approve by hand + re-import.
  function approveInWave(invoiceId) {
    if (!invoiceId) { return; }
    if (!canPushInvoice) { toast.error('You do not have the Wave: Invoice push permission.'); return; }
    setBusy(true);
    hubFetch('/api/wave/approve-invoice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, hub_record_id: invoiceId, user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.success) { toast.success('Invoice approved in Wave (' + (j.wave_status || 'SAVED') + ') — it can now accept payments.'); load(); }
        else if (j && j.approved_in_wave) { toast.success('Approved in Wave — run Wave Import to refresh the status.'); load(); }
        else { toast.error('Approve failed: ' + ((j && j.error) || 'see Sync Log for the exact Wave reason')); }
      })
      .catch(function (e) { toast.error('Approve failed: ' + ((e && e.message) || 'network error')); })
      .finally(function () { setBusy(false); });
  }

  // v55.83-MS (Codex Round-3) — combined "Approve & Push invoice" with PREFLIGHT. One action: approve the Hub
  // invoice (service-role, RLS-proof), then push it to Wave. Each step's result is surfaced — if the push is
  // stopped by a prerequisite (no product mapping/default, customer not in Wave, production locked), the EXACT
  // next action is shown (not a silent fail). Idempotent: re-approving an already-approved invoice is harmless,
  // so the same handler serves both "needs approval" and "approved-but-not-pushed" rows. The payment stays a
  // separate push — we never claim it posted until its invoice exists in Wave.
  function approveAndPushInvoice(invoiceId) {
    if (!invoiceId) { return; }
    if (isProd && !productionUnlocked) { toast.error('Production push is locked. A super admin must enable real production push in Settings first.'); return; }
    if (!canPushInvoice) { toast.error('You do not have the Wave: Invoice push permission.'); return; }
    setBusy(true);
    hubFetch('/api/accounting/invoice-write', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set_approval', invoice_id: invoiceId, status: 'approved', user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.json(); })
      .then(function (aj) {
        if (!aj || !aj.ok) { throw new Error('Could not approve the invoice: ' + ((aj && aj.error) || 'unknown error')); }
        toast.success('Invoice approved — pushing to Wave…');
        return hubFetch('/api/wave/push-invoice-v2', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, hub_record_id: invoiceId, dry_run: false, user_id: (userProfile && userProfile.id) || null }) }).then(function (r) { return r.json(); });
      })
      .then(function (pj) {
        // v55.83-MS (gap-finder HIGH) — honor the server's explicit failure shapes. A DRAFT-stuck push returns
        // success:true + needs_approval:true (NOT payment-ready); a currency mismatch returns success:false with
        // a wave_invoice_id present. Never treat a bare wave_invoice_id as success.
        var draftStuck = !!(pj && (pj.needs_approval === true || pj.wave_status === 'DRAFT' || pj.wave_sync_status === 'pushed_draft'));
        var currencyBad = !!(pj && pj.currency_mismatch === true);
        var pushed = !!(pj && (pj.success === true || pj.ok === true) && !draftStuck && !currencyBad);
        if (pushed) { toast.success('Invoice pushed to Wave. The payment can now post — push it next.'); }
        else if (draftStuck) { toast.error('Invoice created in Wave but is still DRAFT — use "Approve in Wave" before pushing the payment. ' + ((pj && pj.warning) || '')); }
        else if (currencyBad) { toast.error('Invoice created but its currency does not match Wave: ' + ((pj && pj.error) || 'fix the customer currency in Wave')); }
        else if (pj && pj.blocked) { toast.error('Invoice approved, but the push needs one more step: ' + ((pj && pj.error) || 'see Sync Log')); }
        else { toast.error('Invoice approved, but the Wave push failed: ' + ((pj && pj.error) || 'see Sync Log for the exact reason')); }
        load();
      })
      .catch(function (e) { toast.error((e && e.message) || 'Approve & push failed'); load(); })
      .finally(function () { setBusy(false); });
  }
  var selectedRows = queue.filter(function (q) { return sel[q.key] && !q.blocked; });

  function runDryRun() {
    if (isProd && !productionUnlocked) { toast.error('Production push is locked. A super admin must enable real production push in Settings first.'); return; }
    if (selectedRows.length === 0) { toast.error('Select at least one record.'); return; }
    // v55.83-LC (Codex) — transaction rows dry-run against the SERVER so the preview shows the exact Wave
    // anchor (bank-side) account + direction, and surfaces a block reason (e.g. multi-account silo, no
    // deposit account). Other entity types keep the client-side dryRunRecord preview.
    // v55.83-MK also sends payment dry-runs through /api/wave/push-payment, so
    // the preview and the real push share the same account/firewall blockers.
    var seq = Promise.resolve(); var results = [];
    selectedRows.forEach(function (q) {
      seq = seq.then(function () {
        // v55.83-MS (Codex QA #2) — invoice dry-run goes through the SERVER push route too, so it shares the
        // real product/customer preflight (not a client-only dryRunRecord that can say OK when push would block).
        if (q.action !== 'transaction' && q.action !== 'payment' && q.action !== 'invoice') {
          var v = dryRunRecord({ action: q.action, record: q.record, waveBusinessId: active, registry: registry });
          results.push({ label: q.label, verdict: v.verdict, message: v.message, wouldDo: v.wouldDo });
          return null;
        }
        var route = q.action === 'payment' ? '/api/wave/push-payment' : (q.action === 'invoice' ? '/api/wave/push-invoice-v2' : '/api/wave/push-transaction');
        return hubFetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, hub_record_id: q.id, dry_run: true, user_id: userProfile && userProfile.id }) })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.ok && d.dry_run) {
              if (q.action === 'payment') {
                var ps = d.would_send || {};
                var pmsg = 'Wave invoice: ' + (ps.invoiceId || '?') + ' · Payment account: ' + (ps.paymentAccountId || '?') + ' · Amount: ' + (ps.amount || '?') + ' · Date: ' + (ps.paymentDate || '?');
                results.push({ label: q.label, verdict: 'WOULD POST', message: pmsg, wouldDo: d.would_send });
                return;
              }
              if (q.action === 'invoice') {
                var wc = d.would_create || {};
                results.push({ label: q.label, verdict: 'WOULD POST', message: 'Invoice ' + (wc.invoice_number || '?') + ' · ' + (wc.line_items || 0) + ' line(s) · total ' + (wc.total || '?') + (wc.default_product ? ' · default product set' : ' · per-line products') + (wc.note ? (' · ' + wc.note) : ''), wouldDo: wc });
                return;
              }
              var jrn = '';
              if (d.debit && d.credit) { jrn = '  ·  DEBIT ' + (d.debit.accountId === d.category_account_id ? (d.category_name || 'category') : (d.anchor_account || 'bank')) + ' / CREDIT ' + (d.credit.accountId === d.category_account_id ? (d.category_name || 'category') : (d.anchor_account || 'bank')) + ' = ' + d.amount; }
              results.push({ label: q.label, verdict: 'WOULD POST', message: 'Bank side (anchor): ' + (d.anchor_account || '?') + (d.anchor_via ? (' [' + d.anchor_via + ']') : '') + ' · ' + d.direction + ' ' + d.amount + ' → category: ' + (d.category_name || d.category_account_id) + jrn, wouldDo: d.would_send });
            }
            else { results.push({ label: q.label, verdict: 'BLOCKED', message: (d && d.error) || 'blocked', wouldDo: null }); }
          })
          .catch(function (e) { results.push({ label: q.label, verdict: 'ERROR', message: (e && e.message) || 'error', wouldDo: null }); });
      });
    });
    seq.then(function () { setDryResults(results); setTab('dryrun'); });
  }
  var [dryResults, setDryResults] = useState([]);
  // v55.83-LD — CSV import: pull Wave-UI categorizations the API can't read (see WAVE_API_TRANSACTION_EVIDENCE.md).
  var [csvText, setCsvText] = useState('');
  var [csvBusy, setCsvBusy] = useState(false);
  var [csvResult, setCsvResult] = useState(null);
  var [csvOverride, setCsvOverride] = useState(true); // v55.83-MN — Wave export refreshes Hub category state by default
  function runCsvImport(apply) {
    if (!csvText.trim()) { toast.error('Paste the CSV you exported from Wave first.'); return; }
    setCsvBusy(true); setCsvResult(null);
    hubFetch('/api/wave/import-transaction-csv', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, csv: csvText, dry_run: !apply, override_conflicts: csvOverride, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        setCsvResult(d); setCsvBusy(false);
        if (!d || !d.ok) { toast.error((d && d.error) || 'Import failed.'); return; }
        if (d.dry_run) { toast.success('Preview: ' + d.matched_count + ' will apply · ' + (d.ambiguous_count || 0) + ' ambiguous · ' + (d.conflict_count || 0) + ' conflicts · ' + d.unmatched_count + ' unmatched.'); }
        else { toast.success('Applied ' + d.applied + ' (' + (d.applied_unresolved_local_only || 0) + ' as label-only/unresolved).'); load(); }
      })
      .catch(function (e) { setCsvBusy(false); toast.error((e && e.message) || 'Import failed.'); });
  }
  // v55.83-LG — READ-ONLY probe of Wave's invoice PAYMENTS (these are API-readable, unlike money txns).
  // Confirms, on the live books, that Wave-native payments + the bank account they hit are visible — the
  // gate before auto-linking them to Hub deposits.
  var [probeBusy, setProbeBusy] = useState(false);
  var [probeResult, setProbeResult] = useState(null);
  function runPaymentReadback() {
    setProbeBusy(true); setProbeResult(null);
    hubFetch('/api/wave/payment-readback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (d) { setProbeResult(d); setProbeBusy(false); if (!d || (!d.ok && !d.payments_found)) { toast.error((d && d.error) || 'Read-back failed.'); } else { toast.success('Wave shows ' + (d.payments_found || 0) + ' payment(s) across ' + (d.invoices_scanned || 0) + ' invoice(s).'); } })
      .catch(function (e) { setProbeBusy(false); toast.error((e && e.message) || 'Read-back failed.'); });
  }
  // v55.83-LM — PREFILL deposit→invoice links from Wave's invoice payments (display-link only; never
  // changes a paid/balance amount). Dry-run preview first, then apply.
  var [prefillBusy, setPrefillBusy] = useState(false);
  var [prefillResult, setPrefillResult] = useState(null);
  function runPrefillLinks(apply) {
    setPrefillBusy(true); setPrefillResult(null);
    hubFetch('/api/wave/prefill-payment-links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, dry_run: !apply, user_id: userProfile && userProfile.id }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        setPrefillResult(d); setPrefillBusy(false);
        if (!d || (!d.ok && !(d.counts && d.counts.payments_found))) { toast.error((d && d.error) || 'Prefill failed.'); return; }
        var c = d.counts || {};
        if (d.dry_run) { toast.success('Preview: ' + (c.would_link || 0) + ' deposit→invoice links · ' + (c.ambiguous || 0) + ' ambiguous · ' + (c.no_candidate || 0) + ' no match.'); }
        else { toast.success('Linked ' + (c.applied || 0) + ' deposits to their Wave invoices.'); load(); }
      })
      .catch(function (e) { setPrefillBusy(false); toast.error((e && e.message) || 'Prefill failed.'); });
  }

  function pushSelected() {
    // v55.83-MT (Codex Round 4) — EVERY early return surfaces a VISIBLE inline pushMsg, never a toast-only
    // "nothing happened".
    if (isProd && !productionUnlocked) { setPushMsg('⛔ Production writes are locked. A super admin must enable real production push in Settings first.'); return; }
    if (selectedRows.length === 0) { setPushMsg('⛔ Select at least one record first (only rows that are not blocked can be pushed).'); return; }
    // v55.83-GC — per-action permission gate (defense alongside the server route checks).
    var lacksPerm = selectedRows.some(function (q) {
      if (q.action === 'customer') { return !canPushCustomer; }
      if (q.action === 'invoice') { return !canPushInvoice; }
      if (q.action === 'payment') { return !canPushPayment; }
      if (q.action === 'transaction') { return !canPushPayment; } // v55.83-KZ — same write-to-books permission
      return false;
    });
    if (lacksPerm) { setPushMsg('⛔ You do not have permission to push one or more of the selected record types.'); return; }
    // v55.83-MT (Codex Round 4) — the launch one-at-a-time money limit is LIFTED (the first live pushes are
    // confirmed). Money still pushes SEQUENTIALLY (never in parallel — the promise chain below) and in
    // DEPENDENCY-SAFE order (customer -> invoice -> payment -> transaction) so a payment never races ahead of
    // the invoice/customer it needs. Each row reports its own pass/fail; failed rows stay selected to retry.
    var ORDER = { customer: 0, invoice: 1, payment: 2, transaction: 3 };
    var ordered = selectedRows.slice().sort(function (a, b) { return (ORDER[a.action] == null ? 9 : ORDER[a.action]) - (ORDER[b.action] == null ? 9 : ORDER[b.action]); });
    setBusy(true); setPushMsg('Pushing ' + ordered.length + ' record(s) to Wave…');
    var seq = Promise.resolve();
    var done = 0, failed = 0; var errs = []; var failedKeys = {};
    ordered.forEach(function (q) {
      seq = seq.then(function () {
        var route = q.action === 'customer' ? '/api/wave/push-customer' : (q.action === 'invoice' ? '/api/wave/push-invoice-v2' : (q.action === 'transaction' ? '/api/wave/push-transaction' : '/api/wave/push-payment'));
        return hubFetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ wave_business_id: active, hub_record_id: q.id, dry_run: false, user_id: userProfile && userProfile.id }) })
          .then(function (r) { return r.json().then(function (d) { return { http: r.status, d: d }; }); })
          .then(function (x) { var d = x.d || {}; if (d.success || d.ok) { done++; } else { failed++; failedKeys[q.key] = true; errs.push((q.label || q.action) + ': ' + (d.error || ('HTTP ' + x.http))); } })
          .catch(function (e) { failed++; failedKeys[q.key] = true; errs.push((q.label || q.action) + ': ' + ((e && e.message) || 'network error')); });
      });
    });
    seq.then(function () {
      setBusy(false);
      if (failed > 0) { setPushMsg('Push: ' + done + ' pushed, ' + failed + ' failed (the failed rows stay selected so you can retry):\n' + errs.join('\n')); toast.error('Push: ' + done + ' pushed, ' + failed + ' failed — see the message above.'); }
      else { setPushMsg('✓ Push finished — ' + done + ' pushed to Wave.'); toast.success('Push finished — ' + done + ' pushed to Wave.'); }
      // Keep ONLY the failed rows selected so they are immediately retryable; clear the succeeded ones.
      setSel(failed > 0 ? failedKeys : {});
      load();
    });
  }

  function setFlag(field, val) {
    if (!reg) { return; }
    // v55.83-HI — production_push_unlocked is the super-admin master switch; only a super admin
    // may set it, and it can be set even on a production business (that is the whole point). Every
    // OTHER Wave flag stays locked on a production business until it has been unlocked. Test
    // businesses (is_production === false) are unaffected.
    if (field === 'production_push_unlocked') {
      if (!isSuperAdmin) { toast.error('Only a super admin can enable real production push.'); return; }
    } else if (isProd && !productionUnlocked) {
      toast.error('Unlock real production push first (super-admin switch in Settings).'); return;
    }
    setSavingFlags(true);
    setFlagStatus({ field: field, pending: true, msg: 'Saving ' + field + '…' });
    // v55.83-IZ/JN — save through the SERVICE-ROLE route. The old direct client update was silently
    // filtered by RLS (email-auth) and ignored the error/0-row result, so the unlock never persisted.
    // JN: treat success ONLY when the route confirms the readback equals what we asked for, merge the
    // returned row into registry immediately (so the checkbox reflects the server truth before load()),
    // and keep a persistent inline status so a failure no longer just silently snaps the toggle off.
    hubFetch('/api/wave/registry-flags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ waveBusinessId: active, field: field, value: val, user_id: (userProfile && userProfile.id) || null }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var readback = j && (typeof j.value !== 'undefined' ? j.value : (j.row ? j.row[field] : undefined));
        var saved = j && j.ok === true && readback === val;
        if (!saved) {
          var emsg = (j && j.error) || ('Save did not confirm (requested ' + JSON.stringify(val) + ', got ' + JSON.stringify(readback) + ')');
          toast.error('Could not save "' + field + '": ' + emsg);
          setFlagStatus({ field: field, ok: false, msg: emsg, requested: val, saved: readback, rowId: (j && j.registry_row_id) || null, label: (j && j.registry_label) || null });
        } else {
          // Merge the verified server row into the local registry so the toggle reflects truth now.
          if (j.row) {
            setRegistry(function (prev) { return (prev || []).map(function (rr) { return (rr && rr.wave_business_id === active) ? Object.assign({}, rr, j.row) : rr; }); });
          }
          toast.success((val ? 'Enabled' : 'Disabled') + ': ' + field + (j.registry_label ? ' on ' + j.registry_label : ''));
          setFlagStatus({ field: field, ok: true, msg: (val ? 'Enabled' : 'Disabled') + ' ' + field + ' (confirmed saved' + (j.registry_label ? ' on ' + j.registry_label : '') + ')', rowId: j.registry_row_id || null, label: j.registry_label || null });
        }
        load();
      })
      .catch(function (e) { var em = (e && e.message) || String(e); toast.error('Could not save: ' + em); setFlagStatus({ field: field, ok: false, msg: em }); })
      .finally(function () { setSavingFlags(false); });
  }

  if (loading) { return <div className="p-4 text-slate-400 italic">Loading Wave Sync Center…</div>; }

  var tabs = [['pending', 'Pending Sync'], ['dryrun', 'Dry Run'], ['synced', 'Synced'], ['failed', 'Failed'], ['log', 'Sync Log'], ['settings', 'Settings']].filter(function (t) {
    if (t[0] === 'log') { return canViewLog; }
    if (t[0] === 'settings') { return canManageSettings; }
    return true;
  });

  return (
    <div className="p-4 text-slate-100">
      <div className="text-lg font-extrabold mb-3">🔄 Wave Sync Center</div>
      <SiloBanner registered={!!reg} isTest={!!(reg && reg.is_production === false)} canWrite={!!(reg && reg.writes_enabled === true)} notConnected={isPlaceholderWaveBusiness(active)} label={reg ? (reg.label || active) : (active || 'No business selected')} />

      {/* v55.83-KT — when the silo is on a placeholder id this is the ONLY thing that matters: it's not
          connected to Wave, so every toggle/readiness below is moot. Show ONE clear call-to-action and
          SUPPRESS the contradictory "production push ENABLED / LOCKED" banners (they imply it's working). */}
      {isPlaceholderWaveBusiness(active) ? (
        <div className="mb-3 rounded-lg px-4 py-3" style={{ background: '#7f1d1d', color: '#fff' }}>
          <div className="font-extrabold mb-1 text-base">⚠ This silo is NOT connected to a real Wave business yet</div>
          <div className="text-xs font-medium mb-2">Its Wave ID is a placeholder (<code>{active}</code>), not a real Wave business — so the toggles and setup below do nothing yet, and categories/products/pushes are all blocked. Click below and I&apos;ll connect it:</div>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={connectToWave} disabled={connecting} className="px-4 py-2 bg-white text-rose-800 rounded-lg text-sm font-extrabold hover:bg-rose-50 disabled:opacity-60">{connecting ? 'Connecting…' : '🔗 Connect this silo to Wave now'}</button>
            {props.onGoToWaveConnection && <button onClick={function () { props.onGoToWaveConnection(); }} className="px-3 py-1.5 bg-rose-950/40 text-white rounded-lg text-xs font-bold hover:bg-rose-950/60">or open Wave Connection</button>}
          </div>
          {connectMsg && <div className="text-xs mt-2 bg-rose-950/50 rounded px-2 py-1 whitespace-pre-wrap">{connectMsg}</div>}
          {connectChoices && connectChoices.length > 0 && (
            <div className="mt-2 flex flex-col gap-1">
              {connectChoices.map(function (b, i) {
                return <button key={i} onClick={function () { setConnecting(true); doBind(b.id, b.name); }} disabled={connecting} className="text-left px-2 py-1 bg-white text-rose-900 rounded text-xs font-bold hover:bg-rose-50 disabled:opacity-60">Connect to: {b.name}{b.isClassicInvoicing ? ' (⚠ classic invoicing)' : ''}</button>;
              })}
            </div>
          )}
        </div>
      ) : (
        <div>
          {isProd && !productionUnlocked && (
            <div className="mb-3 rounded-lg px-3 py-2 text-sm font-bold" style={{ background: '#7f1d1d', color: '#fff' }}>
              🔒 Production Wave pushes are LOCKED for this business. A super admin can enable them in Settings after testing on the test silo.
            </div>
          )}
          {isProd && productionUnlocked && (
            <div className="mb-3 rounded-lg px-3 py-2 text-sm font-bold" style={{ background: '#b45309', color: '#fff' }}>
              ⚠ REAL PRODUCTION Wave push is ENABLED for this business — pushes will write to your real Wave books. Disable in Settings when not actively syncing.
            </div>
          )}
        </div>
      )}

      <div className="flex gap-1 mb-3 flex-wrap">
        {tabs.map(function (t) {
          return <button key={t[0]} onClick={function () { setTab(t[0]); }} className={'px-3 py-1.5 rounded text-xs font-bold ' + (tab === t[0] ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700')}>{t[1]}</button>;
        })}
      </div>

      {tab === 'pending' && (
        <div className="border border-slate-700 rounded overflow-hidden">
          {queue.some(function (q) { return q.hubOnly; }) && (
            <div className="bg-slate-800/40 border-b border-slate-700 px-3 py-2 text-[11px] text-slate-300">
              ℹ <span className="font-bold">What\'s "Hub-only" below:</span> a bank transaction can post to Wave once it has a Wave Category — those now appear as pushable above. The ones listed as Hub-only are either <span className="font-semibold">not categorized yet</span> (pick a category in Bank Review) or <span className="font-semibold">split lines</span> (split-line push is the next step). Customer-invoice payments still reach Wave by matching the deposit to its invoice in Bank Review.
            </div>
          )}
          <div className="bg-slate-800/70 px-3 py-2 flex items-center justify-between">
            <div className="text-xs font-bold">Pending in this silo: {actionableQueue.length}<span className="ml-2 font-normal text-slate-400">({actionableQueue.filter(function (q) { return q.action === 'customer'; }).length} customers · {actionableQueue.filter(function (q) { return q.action === 'invoice'; }).length} invoices · {actionableQueue.filter(function (q) { return q.action === 'payment'; }).length} payments · {actionableQueue.filter(function (q) { return q.action === 'transaction'; }).length} transactions)</span></div>
            <div className="flex gap-2">
              <button onClick={runDryRun} disabled={(isProd && !productionUnlocked) || selectedRows.length === 0 || !canDryRun} title={!canDryRun ? 'Requires the Wave: Dry Run permission' : ''} className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold rounded">Dry Run Selected ({selectedRows.length})</button>
              <button onClick={pushSelected} disabled={(isProd && !productionUnlocked) || busy || selectedRows.length === 0 || !canPushAny} title={!canPushAny ? 'Requires a Wave push permission (customers / invoices / payments)' : ''} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded">{busy ? 'Pushing…' : 'Push Selected'}</button>
            </div>
          </div>
          {/* v55.83-LY (Codex #1) — push RESULTS render HERE (Pending Sync), not in the Invoice Product box. */}
          {pushMsg && <div className="px-3 py-2 text-[11px] whitespace-pre-wrap bg-slate-900 border-t border-slate-700 text-slate-100">{pushMsg} <button onClick={function () { setPushMsg(''); }} className="ml-2 text-slate-400 underline">dismiss</button></div>}
          {actionableQueue.length === 0 ? <div className="p-4 text-slate-400 italic text-sm">Nothing pending — no Hub customers, invoices, or payments in this silo are waiting to go to Wave.</div> : (
            <div>
              {actionableQueue.map(function (q) {
                return (
                  <div key={q.key} className="flex items-center gap-2 px-3 py-2 border-t border-slate-800 text-sm">
                    <input type="checkbox" checked={!!sel[q.key]} disabled={!!q.blocked} onChange={function () { toggle(q.key); }} className="w-4 h-4" />
                    <span className={'px-1.5 py-0.5 rounded text-[10px] font-bold ' + (q.action === 'payment' ? 'bg-emerald-700 text-white' : (q.action === 'invoice' ? 'bg-sky-700 text-white' : 'bg-slate-700 text-white'))}>{q.action}</span>
                    <span className="flex-1">{q.label}{q.sub ? <span className="block text-[10px] text-slate-400">{q.sub}</span> : null}</span>
                    {q.amount != null && <span className="font-mono text-slate-300">{Number(q.amount).toLocaleString()}</span>}
                    {q.action === 'payment' && (isSuperAdmin || canMarkManualDone) && <button onClick={function () { markManualDone(q.id); }} className="text-[10px] bg-slate-600 hover:bg-slate-500 text-white rounded px-1.5 py-0.5 font-bold" title="I entered this payment in Wave by hand">Mark manual done</button>}
                    {String(q.key).indexOf('invrepair:') === 0 && canPushInvoice && <button onClick={function () { approveInWave(q.id); }} disabled={busy} className="text-[10px] bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white rounded px-1.5 py-0.5 font-bold" title="Approve this invoice in Wave (DRAFT → SAVED) so it accepts payments — no need to open Wave">{busy ? '…' : '✅ Approve in Wave'}</button>}
                    {q.action === 'payment' && q.draftBlockedInvoiceId && canPushInvoice && <button onClick={function () { approveInWave(q.draftBlockedInvoiceId); }} disabled={busy} className="text-[10px] bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white rounded px-1.5 py-0.5 font-bold" title="This payment's invoice is DRAFT in Wave. Approve it (DRAFT → SAVED) so the payment can post — then push the payment.">{busy ? '…' : '✅ Approve invoice in Wave'}</button>}
                    {q.action === 'payment' && q.prereqInvoiceId && canPushInvoice && <button onClick={function () { approveAndPushInvoice(q.prereqInvoiceId); }} disabled={busy} className="text-[10px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded px-1.5 py-0.5 font-bold" title="This payment is blocked until its invoice is in Wave. Approve and push the invoice in one step (it stops with the exact next step if a prerequisite is missing), then push the payment.">{busy ? '…' : (q.prereqNeedsApproval ? '✅ Approve & Push invoice' : '⬆ Push invoice')}</button>}
                    <span className={'text-[10px] ' + (q.hubOnly ? 'text-slate-400 font-semibold' : (q.blocked ? 'text-amber-400 font-bold' : (q.retryable ? 'text-rose-400 font-bold' : 'text-slate-500')))} title={q.hubOnly ? 'Pick a Wave Category in Bank Review, then this can post to Wave.' : ''}>{q.hubOnly ? 'ℹ Needs category' : (q.blocked ? 'blocked' : (q.retryable ? 'failed · retry' : 'not synced'))}</span>
                  </div>
                );
              })}
            </div>
          )}
          {hubOnlyQueue.length > 0 && (
            <div className="border-t border-slate-700">
              <div className="bg-slate-900/60 px-3 py-2 text-[11px] font-bold text-slate-300">
                Not ready to push ({hubOnlyQueue.length}) <span className="font-normal text-slate-500">· these need a Wave Category first (pick one in Bank Review) — categorized transactions DO post to Wave; split lines aren't supported yet. Customer payments reach Wave by matching the deposit to its invoice.</span>
              </div>
              {hubOnlyQueue.map(function (q) {
                return (
                  <div key={q.key} className="flex items-center gap-2 px-3 py-2 border-t border-slate-800/60 text-sm opacity-80">
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-700 text-slate-200">{q.action === 'bank_transaction_split' ? 'split' : 'bank txn'}</span>
                    <span className="flex-1">{q.label}{q.sub ? <span className="block text-[10px] text-slate-400">{q.sub}</span> : null}</span>
                    {q.amount != null && <span className="font-mono text-slate-400">{Number(q.amount).toLocaleString()}</span>}
                    <span className="text-[10px] text-slate-400 font-semibold" title={q.action === 'bank_transaction_split' ? 'Split-line push is not built yet — this stays in the Hub for now.' : 'Pick a Wave Category in Bank Review, then this can post to Wave.'}>{q.action === 'bank_transaction_split' ? 'ℹ Split — not built yet' : 'ℹ Needs category'}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'dryrun' && (
        <div className="border border-slate-700 rounded overflow-hidden">
          {dryResults.length === 0 ? <div className="p-4 text-slate-400 italic text-sm">No dry run yet. Select records under Pending Sync and click Dry Run Selected.</div> : dryResults.map(function (r, i) {
            var color = r.verdict === 'dry_run_ok' ? 'text-emerald-300' : (r.verdict === 'unsupported' ? 'text-amber-300' : 'text-red-300');
            return (
              <div key={i} className="px-3 py-2 border-t border-slate-800 text-sm">
                <div className="font-bold">{r.label}</div>
                <div className={'text-xs ' + color}>{r.verdict} — {r.message}</div>
                {r.targetBusinessId && <div className="text-[10px] text-cyan-300 font-mono mt-0.5">Target: {r.targetBusinessName || ''} · {r.targetBusinessId}</div>}
                {r.wouldDo && <div className="text-[11px] text-slate-400 font-mono whitespace-pre-wrap break-all">Would: {typeof r.wouldDo === 'string' ? r.wouldDo : JSON.stringify(r.wouldDo, null, 2)}</div>}
              </div>
            );
          })}
        </div>
      )}

      {tab === 'synced' && (
        <div className="text-sm text-slate-300">
          Customers in Wave: {customers.filter(function (c) { return c.wave_customer_id; }).length} · Invoices in Wave: {invoices.filter(function (i) { return i.wave_invoice_id; }).length}
        </div>
      )}

      {tab === 'failed' && (
        <div className="border border-slate-700 rounded overflow-hidden">
          {syncLog.filter(function (l) { return l.success === false; }).length === 0 ? <div className="p-4 text-slate-400 italic text-sm">No failures logged for this silo.</div> :
            syncLog.filter(function (l) { return l.success === false; }).map(function (l) {
              var fp = syncLogParts(l);
              return (
                <div key={l.id} className="px-3 py-2 border-t border-slate-800 text-xs">
                  <div className="font-bold text-slate-100">{fp.primary}</div>
                  {fp.detail ? <div className="text-[10px] text-slate-400">{fp.detail}</div> : null}
                  <div className="text-[10px] text-red-300 mt-0.5">{l.error_message || 'failed'}</div>
                </div>
              );
            })}
        </div>
      )}

      {tab === 'log' && canViewLog && (
        <div className="border border-slate-700 rounded overflow-hidden">
          {syncLog.length === 0 ? <div className="p-4 text-slate-400 italic text-sm">No sync log entries for this silo yet.</div> :
            syncLog.map(function (l, idx) {
              var mk = (l.response_payload && l.response_payload.api_build_marker) || (l.request_payload && l.request_payload.api_build_marker) || null;
              var rt = (l.request_payload && l.request_payload.route) || (l.response_payload && l.response_payload.route) || null;
              var parts = syncLogParts(l);
              // v55.83-MT (Codex Round 4) — surface the returned Wave id on success (prefer wave_record_id, then
              // the response payload's invoice/payment/transaction id) so the chip says what landed in Wave.
              var _rp = l.response_payload || {};
              var waveId = l.wave_record_id || _rp.wave_invoice_id || _rp.wave_payment_id || (_rp.transaction && _rp.transaction.id) || (_rp.data && _rp.data.invoiceCreate && _rp.data.invoiceCreate.invoice && _rp.data.invoiceCreate.invoice.id) || null;
              return (
                <div key={l.id} className="px-3 py-2 border-t border-slate-800 text-xs">
                  <div className="font-bold text-slate-100">{parts.primary}</div>
                  {parts.detail ? <div className="text-[10px] text-slate-400">{parts.detail}</div> : null}
                  <div className="flex gap-2 flex-wrap items-center mt-0.5">
                    {idx === 0 && <span className="text-[9px] bg-emerald-700 text-white rounded px-1.5 py-0.5 font-bold">NEWEST</span>}
                    <span className="text-[10px] text-slate-500 font-mono">#{syncLog.length - idx}</span>
                    <span className="text-[10px] text-slate-400 font-mono">{l.attempted_at ? String(l.attempted_at).replace('T', ' ').substring(0, 19) : ''}</span>
                    <span className="text-[10px] text-slate-500">{l.entity_type} · {l.action}{l.dry_run ? ' (dry run)' : ''}</span>
                    {l.success
                      ? <span className="text-[10px] rounded px-1.5 py-0.5 font-bold bg-emerald-700 text-white">{l.dry_run ? '✓ preview ok' : ('✓ pushed to Wave' + (waveId ? ' · ' + String(waveId).substring(0, 16) : ''))}</span>
                      : <span className="text-[10px] rounded px-1.5 py-0.5 font-bold bg-rose-700 text-white">⛔ blocked / failed</span>}
                    {mk && <span className="text-[9px] text-cyan-300 font-mono">{mk}</span>}
                    {rt && <span className="text-[9px] text-violet-300 font-mono">{rt}</span>}
                    {!l.success && l.error_message && <span className="text-rose-300 font-medium">{l.error_message}</span>}
                    {(l.response_payload || l.request_payload) && <button onClick={function () { setOpenLog(openLog === l.id ? null : l.id); }} className="text-[10px] bg-slate-700 hover:bg-slate-600 text-white rounded px-1.5 py-0.5 font-bold">{openLog === l.id ? 'Hide details' : 'View details'}</button>}
                  </div>
                  {openLog === l.id && (
                    <div className="mt-1 space-y-1">
                      {waveErrText(l.response_payload) && <div className="bg-rose-950 border border-rose-700 rounded p-2 text-rose-200 font-mono text-[10px] whitespace-pre-wrap">Wave error: {waveErrText(l.response_payload)}</div>}
                      <details className="bg-slate-950 border border-slate-700 rounded p-2"><summary className="cursor-pointer text-slate-300 text-[10px]">Full request/response payload</summary>
                        {l.request_payload && <pre className="text-[9px] text-cyan-200 whitespace-pre-wrap overflow-auto mt-1">REQUEST: {JSON.stringify(l.request_payload, null, 2)}</pre>}
                        {l.response_payload && <pre className="text-[9px] text-amber-200 whitespace-pre-wrap overflow-auto mt-1">RESPONSE: {JSON.stringify(l.response_payload, null, 2)}</pre>}
                      </details>
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {tab === 'import' && canManageSettings && !isPlaceholderWaveBusiness(active) && (
        <div className="bg-slate-900/40 border border-slate-700 rounded-lg p-4 text-slate-100 space-y-3">
          {/* v55.83-LV — dark, high-contrast theme to match the rest of the app (the old bg-white/indigo-50
              light panels rendered washed-out/illegible on the dark UI). */}
          <div className="border border-indigo-500/50 bg-indigo-950/40 rounded-lg p-3 space-y-2">
            <div className="text-base font-extrabold text-indigo-200">Prefill from Wave — run these in order</div>
            <div className="text-xs text-slate-300">Brings your existing Wave data into the Hub: invoices &amp; customers, then the categories you set in Wave, then the deposit→invoice links. Nothing is written back to Wave. Safe to re-run.</div>
            <div className="border border-slate-700 bg-slate-800/70 rounded p-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs text-slate-100"><b className="text-sm">Step 1 — Import invoices &amp; customers</b><div className="text-[11px] text-slate-400 mt-0.5">Pulls every Wave invoice (with paid/balance/status) + its customer into the Hub, so the links in Step 3 have invoices to attach to.</div></div>
                <button onClick={runImportInvoicesCustomers} disabled={impBusy} className="bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white rounded px-3 py-1.5 text-xs font-bold whitespace-nowrap">{impBusy ? 'Importing…' : (impResult ? 'Re-import' : 'Import invoices & customers')}</button>
              </div>
              {impResult && (
                <div className="mt-1 text-[11px] text-slate-200">
                  {impResult.cust && impResult.cust.report ? <span className="mr-3">Customers: {impResult.cust.report.created || 0} new · {impResult.cust.report.updated || 0} updated</span> : (impResult.cust && impResult.cust.error ? <span className="text-rose-300 mr-3">Customers: {impResult.cust.error}</span> : null)}
                  {impResult.inv && impResult.inv.report ? <span className="text-emerald-300">Invoices: {impResult.inv.report.created || 0} new · {impResult.inv.report.updated || 0} updated · {impResult.inv.report.total || 0} total</span> : (impResult.inv && impResult.inv.error ? <span className="text-rose-300">Invoices: {impResult.inv.error}</span> : null)}
                </div>
              )}
            </div>
            <div className="text-[11px] text-slate-300">↓ <b>Step 2</b> (categories) and <b>Step 3</b> (invoice links) are below.</div>
          </div>
          <div>
            <div className="text-sm font-bold text-slate-100">Step 2 — Import existing categorizations from Wave (CSV)</div>
            <div className="text-xs text-slate-300 mt-1">Wave's API can't read transactions back, so to reflect categories you set <b>directly in Wave</b>, export them: in Wave go to <b>Accounting → Transactions → Export</b>, then paste the CSV here. The Hub matches each row to a bank transaction by date + amount + description and refreshes the Hub category from Wave. Nothing is written to Wave.</div>
          </div>
          {/* v55.83-LG — invoice PAYMENTS are API-readable (unlike money transactions). This probe shows
              what Wave reports so payments recorded directly in Wave can be mirrored + linked to deposits. */}
          <div className="border border-emerald-700/50 bg-emerald-950/40 rounded p-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs text-slate-200"><b>Invoice payments mirror (read-only):</b> check what Wave already has — payments recorded in Wave, and the bank account each hit, are readable and can be linked to your deposits.</div>
              <button onClick={runPaymentReadback} disabled={probeBusy} className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded px-3 py-1.5 text-xs font-bold whitespace-nowrap">{probeBusy ? 'Checking…' : 'Check Wave payments'}</button>
            </div>
            {probeResult && (
              <div className="mt-2 text-[11px] text-slate-200">
                {probeResult.error && !probeResult.payments_found ? <div className="text-rose-300">Could not read: {probeResult.error}</div> : (
                  <div className="space-y-1">
                    <div className="font-bold text-emerald-200">{probeResult.payments_found} payment(s) across {probeResult.invoices_scanned} invoice(s) · {probeResult.payments_with_bank_account} carry a bank account{probeResult.error ? ' (partial: ' + probeResult.error + ')' : ''}.</div>
                    <div className="text-slate-300">Link key: <b className="text-slate-100">{probeResult.recommended_link_key || 'account+amount+date'}</b>{probeResult.link_fields_supported ? (' · Wave txn-id fields present on ' + (probeResult.payments_with_transaction_id || 0) + '/' + (probeResult.payments_with_accounting_transaction_id || 0) + ' payments') : ' · Wave does not expose payment txn-ids (will match on account+amount+date)'}</div>
                    {probeResult.distinct_bank_accounts && probeResult.distinct_bank_accounts.length > 0 && <div className="text-slate-300">Wave bank/cash accounts seen: {probeResult.distinct_bank_accounts.map(function (a) { return a.name; }).join(', ')}</div>}
                    {probeResult.samples && probeResult.samples.length > 0 && (
                      <details><summary className="cursor-pointer text-slate-300">Sample payments</summary>
                        <div className="mt-1 max-h-48 overflow-auto">{probeResult.samples.map(function (s, i) { return <div key={i} className="border-t border-emerald-800/50 py-0.5 text-slate-200">{s.date} · {s.amount} · INV {s.invoice} · {s.account_name || 'no bank account'}{s.method ? (' · ' + s.method) : ''}</div>; })}</div>
                      </details>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          {/* v55.83-LM — PREFILL deposit→invoice links from Wave's existing invoice payments. Display-link
              only: it never changes a paid/balance amount (those already reflect Wave). Dry-run first. */}
          <div className="border border-indigo-700/50 bg-indigo-950/40 rounded p-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-xs text-slate-200"><b>Step 3 — Prefill invoice links:</b> link your existing bank deposits to the invoices Wave already shows them paying (by amount + date). <b>Preview first</b> (dry run, writes nothing); it only links a deposit when there's exactly one match, and never changes any balance. Run Step 1 first so the invoices exist.</div>
              <div className="flex gap-2">
                <button onClick={function () { runPrefillLinks(false); }} disabled={prefillBusy} className="bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white rounded px-3 py-1.5 text-xs font-bold whitespace-nowrap">{prefillBusy ? 'Working…' : 'Preview links (dry run)'}</button>
                <button onClick={function () { runPrefillLinks(true); }} disabled={prefillBusy || !prefillResult || !prefillResult.dry_run || !(prefillResult.counts && prefillResult.counts.would_link)} className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded px-3 py-1.5 text-xs font-bold whitespace-nowrap">Apply {prefillResult && prefillResult.dry_run && prefillResult.counts ? '(' + (prefillResult.counts.would_link || 0) + ')' : ''}</button>
              </div>
            </div>
            {prefillResult && prefillResult.counts && (
              <div className="mt-2 text-[11px] text-slate-200 space-y-1">
                <div className="flex gap-3 flex-wrap font-bold">
                  <span className="text-indigo-300">{prefillResult.dry_run ? (prefillResult.counts.would_link + ' would link') : (prefillResult.counts.applied + ' linked')}</span>
                  {prefillResult.counts.ambiguous ? <span className="text-orange-300">{prefillResult.counts.ambiguous} ambiguous (manual)</span> : null}
                  {prefillResult.counts.no_candidate ? <span className="text-amber-300">{prefillResult.counts.no_candidate} no matching deposit</span> : null}
                  {prefillResult.counts.account_mismatch ? <span className="text-orange-300">{prefillResult.counts.account_mismatch} different bank account (skipped)</span> : null}
                  {prefillResult.counts.already_materialized ? <span className="text-slate-400">{prefillResult.counts.already_materialized} already linked</span> : null}
                  {prefillResult.counts.invoice_not_imported ? <span className="text-rose-300">{prefillResult.counts.invoice_not_imported} invoice not imported yet</span> : null}
                </div>
                {prefillResult.plan && prefillResult.plan.length > 0 && (
                  <details><summary className="cursor-pointer text-slate-300">Plan</summary>
                    <div className="mt-1 max-h-48 overflow-auto">{prefillResult.plan.map(function (p, i) { return <div key={i} className="border-t border-indigo-800/50 py-0.5 text-slate-200">{p.date || ''} · {p.amount} · INV {p.invoice} · <b>{p.action}</b>{p.deposit_name ? (' → ' + p.deposit_name) : ''}{p.candidate_count ? (' (' + p.candidate_count + ' candidates)') : ''}</div>; })}</div>
                  </details>
                )}
                {prefillResult.counts.invoice_not_imported ? <div className="text-[10px] text-slate-400">Tip: run "Import invoices from Wave" first so every invoice exists in the Hub, then prefill.</div> : null}
              </div>
            )}
          </div>
          <textarea value={csvText} onChange={function (e) { setCsvText(e.target.value); }} placeholder="Paste the exported CSV here (including the header row)…" rows={6} className="w-full bg-slate-800 border border-slate-600 rounded p-2 text-xs font-mono text-slate-100 placeholder-slate-500" />
          <div className="flex gap-2 items-center flex-wrap">
            <button onClick={function () { runCsvImport(false); }} disabled={csvBusy} className="bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white rounded px-3 py-1.5 text-xs font-bold">{csvBusy ? 'Working…' : 'Preview match (dry run)'}</button>
            <button onClick={function () { runCsvImport(true); }} disabled={csvBusy || !csvResult || !csvResult.dry_run || !csvResult.matched_count} className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded px-3 py-1.5 text-xs font-bold">Apply {csvResult && csvResult.dry_run ? '(' + csvResult.matched_count + ')' : ''}</button>
            <label className="text-[11px] text-slate-300 inline-flex items-center gap-1"><input type="checkbox" checked={csvOverride} onChange={function (e) { setCsvOverride(e.target.checked); }} /> replace Hub category with Wave export when different</label>
          </div>
          {csvResult && csvResult.ok && (
            <div className="border border-slate-700 rounded p-3 text-xs text-slate-200 space-y-2">
              {csvResult.detected_columns && <div className="text-[11px] text-slate-300">Detected columns — date: <b>{String(csvResult.detected_columns.date)}</b>, amount: <b>{String(csvResult.detected_columns.amount)}</b>, category: <b>{String(csvResult.detected_columns.category)}</b>, description: <b>{String(csvResult.detected_columns.description)}</b></div>}
              <div className="flex gap-4 flex-wrap font-bold">
                <span className="text-emerald-300">{csvResult.dry_run ? csvResult.matched_count + ' would apply' : csvResult.applied + ' applied'}</span>
                {csvResult.ambiguous_count ? <span className="text-orange-300">{csvResult.ambiguous_count} ambiguous (manual)</span> : null}
                {csvResult.conflict_count ? <span className="text-rose-300">{csvResult.conflict_count} conflict{csvResult.conflict_count === 1 ? '' : 's'} (need override)</span> : null}
                {csvResult.needs_manual_invoice_link_count ? <span className="text-indigo-300">{csvResult.needs_manual_invoice_link_count} invoice-linked → use payment sync</span> : null}
                <span className="text-amber-300">{csvResult.unmatched_count} unmatched</span>
                {csvResult.category_unresolved_count ? <span className="text-sky-300">{csvResult.category_unresolved_count} unresolved → saved label-only (not synced)</span> : null}
                {csvResult.hub_candidate_count != null ? <span className="text-slate-400">{csvResult.hub_candidate_count} Hub candidates</span> : null}
              </div>
              {csvResult.matched && csvResult.matched.length > 0 && (
                <details><summary className="cursor-pointer text-slate-700">Matched rows</summary>
                  <div className="mt-1 max-h-48 overflow-auto">{csvResult.matched.map(function (m) { return <div key={m.row} className="border-t border-slate-100 py-0.5">{m.hub_date} · {m.amount} · {m.hub_name} → <b>{m.csv_category}</b>{m.category_resolved ? '' : ' (name not in Wave chart — saved as label only)'}</div>; })}</div>
                </details>
              )}
              {csvResult.ambiguous && csvResult.ambiguous.length > 0 && (
                <details><summary className="cursor-pointer text-orange-700">Ambiguous rows (matched more than one deposit — not applied)</summary>
                  <div className="mt-1 max-h-48 overflow-auto">{csvResult.ambiguous.map(function (a, i) { return <div key={i} className="border-t border-orange-100 py-0.5">{a.date} · {a.amount} · {a.direction} · {a.category || ''} — {a.reason}</div>; })}</div>
                </details>
              )}
              {csvResult.conflicts && csvResult.conflicts.length > 0 && (
                <details><summary className="cursor-pointer text-rose-700">Conflicts (Hub already has a different category — turn on “override” to replace)</summary>
                  <div className="mt-1 max-h-48 overflow-auto">{csvResult.conflicts.map(function (c, i) { return <div key={i} className="border-t border-rose-100 py-0.5">{c.hub_name} · {c.amount} — existing <b>{c.existing_category}</b> vs CSV <b>{c.csv_category}</b></div>; })}</div>
                </details>
              )}
              {/* v55.83-LK (Codex) — show WHICH rows were deferred as invoice/payment, not just a count, so
                  the operator can reconcile them via the payment path and confirm nothing vanished. */}
              {csvResult.needs_manual_invoice_link && csvResult.needs_manual_invoice_link.length > 0 && (
                <details><summary className="cursor-pointer text-indigo-700">Invoice/payment rows deferred (reconcile via payment sync, not category import)</summary>
                  <div className="mt-1 max-h-48 overflow-auto">{csvResult.needs_manual_invoice_link.map(function (n, i) { return <div key={i} className="border-t border-indigo-100 py-0.5">{n.date} · {n.amount} · INV <b>{n.invoice}</b>{n.customer ? (' · ' + n.customer) : ''}{n.category ? (' · ' + n.category) : ''} — {n.reason}</div>; })}</div>
                </details>
              )}
              {csvResult.unmatched && csvResult.unmatched.length > 0 && (
                <details><summary className="cursor-pointer text-amber-700">Unmatched CSV rows</summary>
                  <div className="mt-1 max-h-48 overflow-auto">{csvResult.unmatched.map(function (u, i) { return <div key={i} className="border-t border-slate-100 py-0.5">{u.date} · {u.amount} · {u.category || ''} — {u.reason}</div>; })}</div>
                </details>
              )}
              {csvResult.apply_errors && csvResult.apply_errors.length > 0 && <div className="text-rose-700">Apply errors: {csvResult.apply_errors.length}</div>}
            </div>
          )}
        </div>
      )}

      {tab === 'settings' && canManageSettings && isPlaceholderWaveBusiness(active) && (
        <div className="bg-white rounded-lg p-4 text-slate-900">
          <div className="text-sm font-bold text-slate-900 mb-1">Connect this silo to Wave first</div>
          <div className="text-xs text-slate-600 mb-3">All the setup (deposit account, invoice product, categories, push toggles) only works once this silo is bound to a real Wave business — Wave rejects every call for a placeholder id. Click below to connect it (same one-click action as the red banner above):</div>
          {/* v55.83-KV — put the actual Connect button HERE too, so it's wherever the user is looking. */}
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={connectToWave} disabled={connecting} className="px-4 py-2 bg-rose-700 hover:bg-rose-600 text-white rounded-lg text-sm font-extrabold disabled:opacity-60">{connecting ? 'Connecting…' : '🔗 Connect this silo to Wave now'}</button>
            {props.onGoToWaveConnection && <button onClick={function () { props.onGoToWaveConnection(); }} className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg text-xs font-bold">or open Wave Connection</button>}
          </div>
          {connectMsg && <div className="text-xs mt-2 bg-slate-900 text-slate-100 rounded px-2 py-1 whitespace-pre-wrap">{connectMsg}</div>}
          {connectChoices && connectChoices.length > 0 && (
            <div className="mt-2 flex flex-col gap-1">
              {connectChoices.map(function (b, i) {
                return <button key={i} onClick={function () { setConnecting(true); doBind(b.id, b.name); }} disabled={connecting} className="text-left px-2 py-1 bg-rose-100 text-rose-900 rounded text-xs font-bold hover:bg-rose-200 disabled:opacity-60">Connect to: {b.name}{b.isClassicInvoicing ? ' (⚠ classic invoicing)' : ''}</button>;
              })}
            </div>
          )}
        </div>
      )}
      {tab === 'settings' && canManageSettings && !isPlaceholderWaveBusiness(active) && (
        <div className="bg-white rounded-lg p-4 text-slate-900">
          {/* v55.83-MN — feed-owner remains an operator duplicate-risk note, but transaction category pushes
              no longer block on it. */}
          <div className="mb-4 rounded-lg p-3 bg-slate-900 border border-slate-700 text-slate-100">
            <div className="font-extrabold text-sm mb-1">🏦 Who feeds each bank account? <span className="font-normal text-slate-400 text-[11px]">— duplicate-risk note, not a transaction category push blocker</span></div>
            <div className="text-[11px] text-slate-300 mb-2">Pick ONE source per account when you want the duplicate-risk note recorded. <b className="text-emerald-300">Hub feeds it</b> = Wave's own auto-import is OFF for that account, and the Hub posts each transaction to Wave already categorized. <b className="text-sky-300">Wave feeds it</b> = Wave pulls it directly; Hub category pushes are still allowed when you choose to send them.</div>
            {!feedOwnerMig && <div className="text-[11px] bg-amber-950/60 border border-amber-700/60 text-amber-100 rounded px-2 py-1 mb-2">⚠ One-time database step needed first: a super admin must run <span className="font-mono">sql/v55-83-MC-wave-feed-owner.sql</span>. Saving is disabled until then.</div>}
            {feedOwners === null ? <div className="text-[11px] text-slate-400 italic">Loading accounts…</div>
              : feedOwners.length === 0 ? <div className="text-[11px] text-slate-400 italic">No Wave Cash/Bank accounts found for this silo yet. Pull Wave categories first (below).</div>
              : feedOwners.map(function (a) {
                var acctIds = a.wave_account_ids && a.wave_account_ids.length ? a.wave_account_ids : [a.wave_account_id];
                var mixedOwner = a.wave_feed_owner === 'MIXED';
                return <div key={a.wave_account_id} className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-800 last:border-0">
                  <span className="text-xs font-semibold flex-1">{a.wave_account_name}{a.duplicate_count > 1 ? <span className="ml-2 text-[10px] text-slate-400 font-normal">grouped {a.duplicate_count} duplicate Wave accounts</span> : null}{(!a.wave_feed_owner || mixedOwner) ? <span className="ml-2 text-[10px] text-amber-300 font-bold">{mixedOwner ? 'mixed owner - choose one' : 'owner not set'}</span> : null}</span>
                  <span className="flex gap-1">
                    <button onClick={function () { setFeedOwner(a.wave_account_id, 'HUB', acctIds); }} disabled={feedOwnerBusy} className={'text-[10px] rounded px-2 py-1 font-bold disabled:opacity-50 ' + (a.wave_feed_owner === 'HUB' ? 'bg-emerald-600 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600')}>Hub feeds it</button>
                    <button onClick={function () { setFeedOwner(a.wave_account_id, 'WAVE_FEED', acctIds); }} disabled={feedOwnerBusy} className={'text-[10px] rounded px-2 py-1 font-bold disabled:opacity-50 ' + (a.wave_feed_owner === 'WAVE_FEED' ? 'bg-sky-600 text-white' : 'bg-slate-700 text-slate-200 hover:bg-slate-600')}>Wave feeds it</button>
                  </span>
                </div>;
              })}
            <div className="text-[10px] text-slate-400 mt-2">To set an account to <b>Hub feeds it</b>: in Wave open <b>Banking → Connected Accounts</b>, find that account, and turn OFF <b>"Automatically import transactions into account"</b> — do NOT click the trashcan (that deletes every account under the bank). Then choose "Hub feeds it" here. <span className="text-slate-500">(Steps from Wave's official help docs — confirm the exact toggle wording on your screen.)</span></div>
            {feedOwnerMsg ? <div className="text-[11px] mt-1 text-slate-200 whitespace-pre-wrap">{feedOwnerMsg}</div> : null}
          </div>
          {/* v55.83-KP (Codex) — ONE-GLANCE status summary so the user never has to infer readiness from
              five scattered checkboxes/red lines. Each red item names the exact next action. */}
          {(function () {
            var ph = isPlaceholderWaveBusiness(active);
            var canOperate = !isProd || productionUnlocked;
            var canWrite = !!(reg && (reg.is_production === false || reg.writes_enabled === true));
            var hasPayAcct = !!(prodSetup && prodSetup.default_payment_account_id);
            var hasInvProd = !!(prodSetup && prodSetup.default_invoice_product_id);
            var payReady = !ph && canOperate && canWrite && !!(reg && reg.allow_payment_push === true) && hasPayAcct;
            // v55.83-MS (Codex QA #3) — invoice readiness no longer hard-requires a Default Invoice Product:
            // a line satisfies Wave's product requirement with its OWN per-line product OR the fallback default,
            // so the default is only needed for UNMAPPED lines. The real per-line product check is enforced by
            // the push/dry-run preflight per invoice; the silo-level gates here are bind/unlock/writes/allow.
            var invReady = !ph && canOperate && canWrite && !!(reg && reg.allow_invoice_push === true);
            var catReady = !ph && catCount > 0;
            function payNext() { if (ph) return 'Bind this silo (Wave Connection)'; if (!canOperate) return 'Unlock production push (below)'; if (!canWrite) return 'Enable writes (below)'; if (!(reg && reg.allow_payment_push === true)) return 'Enable payment push (below)'; if (!hasPayAcct) return 'Set the payment deposit account (below)'; return ''; }
            function invNext() { if (ph) return 'Bind this silo (Wave Connection)'; if (!canOperate) return 'Unlock production push (below)'; if (!canWrite) return 'Enable writes (below)'; if (!(reg && reg.allow_invoice_push === true)) return 'Enable invoice push (below)'; return ''; }
            function catNext() { if (ph) return 'Bind this silo (Wave Connection)'; return 'Pull Wave categories (below) / check token access'; }
            function Row(label, ready, nextAction, okText) {
              return <div className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 last:border-0">
                <span className="text-xs font-semibold text-slate-700">{label}</span>
                <span className="flex items-center gap-2">
                  <span className={'text-[10px] font-bold px-1.5 py-0.5 rounded ' + (ready ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white')}>{ready ? (okText || 'READY') : 'BLOCKED'}</span>
                  {!ready && nextAction ? <span className="text-[10px] text-rose-700 font-semibold">→ {nextAction}</span> : null}
                </span>
              </div>;
            }
            return <div className="mb-4 border-2 border-slate-300 rounded-lg p-3 bg-white">
              <div className="font-extrabold text-slate-900 mb-1 text-sm">Wave setup status — {reg ? (reg.label || active) : 'no silo selected'}</div>
              {ph && <div className="text-[11px] text-rose-700 font-bold mb-1">⚠ This silo is not connected to a real Wave business (placeholder id) — bind it in Accounting → Wave Connection. Everything below stays BLOCKED until then.</div>}
              {Row(isProd ? 'Production writes' : 'Test silo writes', isProd ? (reg && reg.writes_enabled === true) : true, isProd ? 'Enable writes (below)' : '', isProd ? 'ON' : 'ON (test)')}
              {Row('Payment push', payReady, payNext())}
              {Row('Invoice push', invReady, invNext())}
              {Row('Category dropdown', catReady, catNext(), catCount + ' loaded')}
            </div>;
          })()}
          <details className="mb-4 border border-slate-300 bg-slate-50 rounded-lg text-slate-900">
            <summary className="cursor-pointer px-3 py-2 font-bold text-slate-800 text-sm select-none">⚙ Database setup check (super-admin diagnostic)</summary>
            <div className="px-3 pb-3">
            <div className="text-xs text-slate-700 mb-2">Confirms the database has every column the Wave payment, settings, and category features need. Run this first if anything fails to save with a "column not found" error.</div>
            <button onClick={runSchemaCheck} disabled={schemaBusy} className="text-xs bg-slate-700 hover:bg-slate-800 text-white rounded px-2 py-1 font-bold disabled:opacity-50">{schemaBusy ? 'Checking…' : 'Check database setup'}</button>
            {schemaResult && schemaResult.results && (
              <div className="mt-2 space-y-1">
                {schemaResult.all_green
                  ? <div className="text-xs bg-emerald-100 text-emerald-950 rounded px-2 py-1 font-medium">✓ All required database columns are present.</div>
                  : <div className="text-xs bg-amber-100 text-amber-950 rounded px-2 py-1 font-medium">Some columns are missing — run the migration pack, then re-check.</div>}
                {schemaResult.results.map(function (r) {
                  return <div key={r.table} className="flex items-start gap-2 text-xs text-slate-900">
                    <span className={r.ok ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>{r.ok ? '✓' : '✗'}</span>
                    <span className="font-mono text-slate-700">{r.table}</span>
                    {!r.ok && <span className="text-rose-700">missing: {r.missing.join(', ')}</span>}
                  </div>;
                })}
              </div>
            )}
            {schemaResult && schemaResult.error && <div className="text-xs mt-2 bg-rose-100 text-rose-950 rounded px-2 py-1 font-medium">{schemaResult.error}</div>}
            </div>
          </details>
          {/* v55.83-MS (Codex Round-3) — catalog-first Default Invoice Product picker: Refresh from Wave +
              pick an EXISTING product from the dropdown (auto-links). No find/create-one-at-a-time. */}
          <div className="mb-4 border border-slate-700 bg-slate-900/40 rounded-lg p-3 text-slate-100">
            <div className="font-bold text-slate-100 mb-1">Default Invoice Product (Wave)</div>
            <div className="text-xs text-slate-300 mb-2">Wave requires every invoice line to point at a product (an accounting carrier) — your Hub line descriptions and amounts still push exactly as entered. Pick one of your existing Wave products as the fallback; any line that picks its own product on the invoice overrides it.</div>
            {prodSetup && prodSetup.default_invoice_product_id ? (
              <div className="text-xs bg-emerald-100 text-emerald-950 rounded px-2 py-1 mb-2 font-medium">Configured product: {prodSetup.default_invoice_product_name || prodSetup.default_invoice_product_id} ({String(prodSetup.default_invoice_product_id).substring(0, 18)}…)</div>
            ) : <div className="text-xs bg-amber-100 text-amber-950 rounded px-2 py-1 mb-2 font-medium">No default product set — invoice push is blocked only for lines that do not pick their own product.</div>}
            <div className="flex gap-2 flex-wrap items-center">
              <button onClick={refreshProductsFromWave} disabled={prodRefreshing || prodBusy} className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded px-2 py-1 font-bold disabled:opacity-50">{prodRefreshing ? 'Refreshing…' : 'Refresh from Wave'}</button>
              <select value={(prodSetup && prodSetup.default_invoice_product_id) || ''} disabled={prodBusy || prodRefreshing} onChange={function (e) { var pid = e.target.value; if (!pid) { return; } var opt = null; var oi; for (oi = 0; oi < prodOptions.length; oi++) { if (prodOptions[oi].id === pid) { opt = prodOptions[oi]; } } runProductSetup('select', pid, opt ? opt.name : ''); }} className="text-xs border border-slate-300 rounded px-2 py-1 bg-white text-slate-900 max-w-xs">
                <option value="">{prodOptions.length ? 'Choose a Wave product…' : 'No products cached — click Refresh from Wave'}</option>
                {/* v55.83-MS (gap-finder #5) — if the configured default isn't in the cached options (e.g. before
                    a Refresh), keep a matching option so the controlled <select> doesn't warn / blank out. */}
                {prodSetup && prodSetup.default_invoice_product_id && !prodOptions.some(function (p) { return p.id === prodSetup.default_invoice_product_id && p.isArchived !== true; }) && <option value={prodSetup.default_invoice_product_id}>{(prodSetup.default_invoice_product_name || prodSetup.default_invoice_product_id) + ' (current — click Refresh from Wave to verify)'}</option>}
                {/* (gap-finder #1) — not-sold options are disabled so the user can't pick one and hit the
                    select-mode rejection; the push itself never needs a sold product (hideName carrier). */}
                {prodOptions.filter(function (p) { return p.isArchived !== true; }).map(function (p) { return <option key={p.id} value={p.id} disabled={p.isSold === false}>{p.name}{p.isSold === false ? ' (not sold — not selectable)' : ''}</option>; })}
              </select>
            </div>
            <details className="mt-2 text-[11px] text-slate-300">
              <summary className="cursor-pointer">No products in Wave yet?</summary>
              <button onClick={function () { runProductSetup('create'); }} disabled={prodBusy} className="mt-1 text-xs bg-slate-700 hover:bg-slate-600 text-slate-100 rounded px-2 py-1 font-bold disabled:opacity-50">Create a generic &quot;NextTrade Hub Item&quot; in Wave</button>
            </details>
            {prodMsg && <div className="text-xs mt-2 whitespace-pre-wrap text-slate-100 bg-slate-800 border border-slate-600 rounded p-2 font-mono">{prodMsg}</div>}
            {prodDetails && <details className="mt-2 text-xs border border-slate-300 rounded bg-slate-100 text-slate-900">
              <summary className="cursor-pointer px-2 py-1 font-bold">Technical details</summary>
              <pre className="p-2 max-h-56 overflow-auto whitespace-pre-wrap text-[11px]">{JSON.stringify(prodDetails, null, 2)}</pre>
            </details>}
          </div>
          <div className="mb-4 border border-teal-200 bg-teal-50 rounded-lg p-3">
            <div className="font-bold text-slate-900 mb-1">🟢 Wave Deposit Account — REQUIRED for pushing to Wave</div>
            <div className="text-xs text-slate-700 mb-2">The <b>Wave</b> bank/cash account where Wave records the money side of a pushed payment or transaction. <b>This is the one the transaction/payment push needs</b> — until it's set, pushes are blocked. Pick a Wave bank/cash account (e.g. <b>Cash on Hand</b> or your real bank). Not Accounts Receivable.</div>
            {prodSetup && prodSetup.default_payment_account_id ? (
              <div className="text-xs bg-emerald-100 text-emerald-950 rounded px-2 py-1 mb-2 font-medium">Configured payment account: {prodSetup.default_payment_account_name || prodSetup.default_payment_account_id}</div>
            ) : <div className="text-xs bg-amber-100 text-amber-950 rounded px-2 py-1 mb-2 font-medium">No payment account configured yet — payment push will be blocked until you set one.</div>}
            <div className="flex gap-2 flex-wrap">
              <button onClick={function () { runPaymentAccountSetup('list'); }} disabled={payBusy} className="text-xs bg-teal-600 hover:bg-teal-700 text-white rounded px-2 py-1 font-bold disabled:opacity-50">List bank/cash accounts</button>
            </div>
            {payMsg && <div className="text-xs mt-2 whitespace-pre-wrap text-slate-800 bg-white border border-slate-200 rounded p-2 font-mono">{payMsg}</div>}
            {/* v55.83-LS — show ONLY usable bank/cash accounts. A flooded chart (e.g. 1800+ accounts, mostly
                Accounts Payable) made the picker a wall of "can't use" rows; now we hide those entirely and
                show just the accounts you can pick — or one clear message if there are none. */}
            {payList && (function () {
              var capable = payList.filter(function (ac) { return ac.payment_capable === true; });
              var rows = payShowAll ? payList : capable;
              return <div className="mt-2 space-y-1">
                {capable.length === 0 && !payShowAll && (
                  <div className="px-2 py-2 text-xs bg-amber-100 text-amber-950 rounded font-medium">No bank/cash account auto-detected among {payList.length} Wave accounts. If your bank/cash account IS in Wave but isn't showing, click <b>"Show all accounts"</b> below and use <b>"Use anyway"</b> on it. Otherwise create one in Wave: <b>Accounting → Chart of Accounts → Add account → type "Cash &amp; Bank"</b>.</div>
                )}
                {rows.length > 0 && (
                  <div className="border border-slate-200 rounded">
                    <div className="px-2 py-1 text-[10px] text-slate-600 bg-slate-50 border-b border-slate-100">{payShowAll ? ('All ' + payList.length + ' accounts (' + capable.length + ' auto-detected as bank/cash)') : (capable.length + ' usable bank/cash account' + (capable.length === 1 ? '' : 's'))} — pick the one your deposits land in:</div>
                    <div className="max-h-48 overflow-auto">{rows.map(function (ac) {
                      var cap = ac.payment_capable === true; var arap = ac.ar_ap === true;
                      return <div key={ac.id} className="flex items-center justify-between px-2 py-1 text-xs border-b border-slate-100">
                        <span className={arap ? 'text-slate-400' : 'text-slate-900'}>{ac.name}{ac.subtype ? <span className="text-slate-500"> · {ac.subtype}</span> : null}{arap ? <span className="text-amber-700"> — A/R or A/P, can't be a deposit account</span> : (cap ? null : <span className="text-slate-400"> — not auto-detected</span>)}</span>
                        {arap ? <span className="text-slate-300 text-[10px] px-2">can't use</span>
                          : cap ? <button onClick={function () { runPaymentAccountSetup('select', ac.id, ac.name); }} className="bg-teal-600 hover:bg-teal-700 text-white rounded px-2 py-0.5 font-bold">Use this</button>
                          : <button onClick={function () { if (typeof window !== 'undefined' && window.confirm('Use "' + ac.name + '" as the deposit (bank) account? It was NOT auto-detected as bank/cash — only confirm if you know this is your bank/cash account.')) { runPaymentAccountSetup('select', ac.id, ac.name, true); } }} className="bg-amber-600 hover:bg-amber-500 text-white rounded px-2 py-0.5 font-bold">Use anyway</button>}
                      </div>;
                    })}</div>
                  </div>
                )}
                <button onClick={function () { setPayShowAll(!payShowAll); }} className="text-[11px] text-sky-700 underline">{payShowAll ? 'Show only bank/cash accounts' : 'Show all accounts (if my bank/cash account isn’t listed)'}</button>
              </div>;
            })()}
          </div>
          <div className="mb-4 border border-sky-200 bg-sky-50 rounded-lg p-3">
            <div className="font-bold text-slate-900 mb-1">⚪ Bank Review default account — display only (NOT sent to Wave)</div>
            <div className="text-xs text-slate-700 mb-2">A convenience setting that only controls which <b>local bank account</b> auto-loads on the <b>Bank Review</b> screen. It is <b>NOT</b> the Wave Deposit Account above and is <b>never sent to Wave</b> — it has nothing to do with pushing. You do not need to set this to push.</div>
            {prodSetup && prodSetup.default_plaid_account_id
              ? <div className="text-xs bg-emerald-100 text-emerald-950 rounded px-2 py-1 mb-2 font-medium">Default bank account: {prodSetup.default_plaid_account_name || prodSetup.default_plaid_account_id}</div>
              : <div className="text-xs bg-amber-100 text-amber-950 rounded px-2 py-1 mb-2 font-medium">No default bank account set for this silo — Bank Review shows all of this silo&#39;s accounts.</div>}
            <div className="flex gap-2 flex-wrap items-center">
              <select value={bankSel} onChange={function (e) { setBankSel(e.target.value); }} className="text-xs bg-white border border-slate-300 text-slate-900 rounded px-2 py-1 min-w-[220px]">
                <option value="">{bankAccts.length ? '— choose an account —' : 'No bank accounts found for this silo'}</option>
                {bankAccts.map(function (a) { return <option key={a.account_id} value={a.account_id}>{a.label}</option>; })}
              </select>
              <button onClick={function () { saveDefaultBank(bankSel); }} disabled={bankBusy || !bankSel} className="text-xs bg-sky-600 hover:bg-sky-700 text-white rounded px-2 py-1 font-bold disabled:opacity-50">{bankBusy ? 'Saving…' : 'Set default'}</button>
              {prodSetup && prodSetup.default_plaid_account_id && <button onClick={function () { saveDefaultBank(''); }} disabled={bankBusy} className="text-xs bg-slate-500 hover:bg-slate-600 text-white rounded px-2 py-1 font-bold disabled:opacity-50">Clear</button>}
            </div>
            {bankMsg && <div className="text-xs mt-2 whitespace-pre-wrap text-slate-800 bg-white border border-slate-200 rounded p-2 font-mono">{bankMsg}</div>}
          </div>
          <div className="mb-4 border border-violet-200 bg-violet-50 rounded-lg p-3">
            <div className="font-bold text-slate-900 mb-1">Wave Categories (Chart of Accounts)</div>
            <div className="text-xs text-slate-700 mb-2">Pull your Wave categories into Hub so bank transactions can be categorized with the exact same names Wave uses. This only reads from Wave — it never changes anything in Wave.</div>
            <div className="text-xs bg-white border border-violet-200 text-slate-900 rounded px-2 py-1 mb-2 font-medium">{catCount > 0 ? (catCount + ' Wave categories loaded for this business.') : 'No Wave categories loaded yet for this business.'}</div>
            <div className="flex gap-2 flex-wrap">
              <button onClick={runCategoryPull} disabled={catBusy || !canPullCats} title={!canPullCats ? 'Requires the Wave: Pull Categories permission' : ''} className="text-xs bg-violet-600 hover:bg-violet-700 text-white rounded px-2 py-1 font-bold disabled:opacity-50">{catBusy ? 'Pulling…' : 'Pull Wave categories'}</button>
            </div>
            {catMsg && <div className="text-xs mt-2 whitespace-pre-wrap text-slate-800 bg-white border border-slate-200 rounded p-2 font-mono">{catMsg}</div>}
          </div>
          {/* v55.83-MF — the densest admin block (push-permission checklists + production write toggles) is
              collapsed by default so the Settings tab reads clean for a normal operator; one click reveals it. */}
          <details className="mb-3 border border-slate-300 rounded-lg bg-slate-50 text-slate-900">
            <summary className="cursor-pointer px-3 py-2 font-bold text-slate-800 text-sm select-none">⚙ Advanced — push permissions &amp; production write controls (super-admin; you usually don&apos;t need this)</summary>
            <div className="px-3 pb-3">
          <div className="font-bold mb-2">Push permissions for: {reg ? (reg.label || active) : 'No business selected'}</div>
          {reg && (!isProd || productionUnlocked) && (function () {
            // v55.83-KO (audit) — PAYMENT push and INVOICE push have DIFFERENT requirements; conflating
            // them made the checklist lie. Verified against the routes:
            //   • push-payment needs: writes_enabled + allow_payment_push + a deposit account, AND the
            //     invoice must ALREADY be in Wave (it does NOT read any product or category).
            //   • push-invoice needs: writes_enabled + allow_invoice_push + a default invoice product,
            //     AND the customer pushed to Wave first.
            // So we show TWO panels; neither lists categories (those only label expenses).
            function Panel(title, checks, doneMsg, blockedMsg, note) {
              return <div className="mb-3 border border-slate-300 rounded-lg p-3 bg-white">
                <div className="font-bold text-slate-900 mb-2 text-sm">{title}</div>
                <div className="space-y-1">
                  {checks.map(function (c) {
                    return <div key={c[0]} className="flex items-center gap-2 text-xs text-slate-900">
                      <span className={c[1] ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>{c[1] ? '✓' : '✗'}</span>
                      <span className={c[1] ? 'text-slate-700' : 'text-rose-700 font-semibold'}>{c[0]}</span>
                    </div>;
                  })}
                </div>
                {checks.every(function (c) { return c[1]; })
                  ? <div className="mt-2 text-xs bg-emerald-100 text-emerald-950 rounded px-2 py-1 font-medium">{doneMsg}</div>
                  : <div className="mt-2 text-xs bg-amber-100 text-amber-950 rounded px-2 py-1 font-medium">{blockedMsg}</div>}
                {note ? <div className="mt-2 text-[11px] text-slate-500 border-t border-slate-200 pt-1">{note}</div> : null}
              </div>;
            }
            var payChecks = [
              ['Writes enabled (super-admin toggle)', reg.writes_enabled === true],
              ['Payment push enabled (super-admin toggle)', reg.allow_payment_push === true],
              ['Payment deposit account set (one-time setup below)', !!(prodSetup && prodSetup.default_payment_account_id)]
            ];
            // v55.83-MS (Codex QA #3 follow-up) — the Default Invoice Product is OPTIONAL (per-line product OR
            // fallback satisfies Wave), so it is NOT a blocking check here (Panel uses checks.every()). Its
            // status is shown as non-blocking info in the note below; the real per-line requirement is enforced
            // by the push/dry-run preflight per invoice.
            var invChecks = [
              ['Writes enabled (super-admin toggle)', reg.writes_enabled === true],
              ['Invoice push enabled (super-admin toggle)', reg.allow_invoice_push === true]
            ];
            return <div>
              {Panel('Payment push readiness',
                payChecks,
                'Setup complete — you can push payments for invoices that are already in Wave.',
                'Finish the red items before pushing payments. (The toggles are super-admin switches; the deposit account is set in the box above.)',
                <span>Each payment also requires its <b>invoice to already be in Wave</b> — match the deposit in Bank Review; if the invoice isn’t in Wave yet, push it first. Wave categories are <b>not</b> needed for payments ({catCount > 0 ? (catCount + ' loaded') : 'none loaded'} — categories only label expenses/transfers).</span>)}
              {Panel('Invoice push readiness',
                invChecks,
                'Setup complete — you can push Hub invoices to Wave.',
                'Finish the red items (super-admin toggles) before pushing invoices.',
                <span>Each invoice’s <b>customer must be in Wave first</b> (push the customer). A <b>Default Invoice Product is optional</b> — {prodSetup && prodSetup.default_invoice_product_id ? 'one is set' : 'none set'}; lines with no per-line product use it, and the push/dry-run tells you if a line still needs one. Invoice-imported-from-Wave records are already there.</span>)}
            </div>;
          })()}
          {!reg ? <div className="text-sm text-slate-500">Select a registered Wave business first.</div> : (
            <div className="space-y-2 text-sm">
              {/* v55.83-HI — super-admin master switch: enable REAL production Wave pushes for this
                  business. Default OFF. Other push flags only become editable once this is ON. */}
              {isProd && (
                <div className="border border-rose-400 bg-rose-50 rounded p-2 mb-1">
                  <label className="flex items-center gap-2 text-rose-900 font-bold">
                    <input type="checkbox" checked={productionUnlocked} disabled={savingFlags || !isSuperAdmin} onChange={function (e) { if (e.target.checked && !window.confirm('Enable REAL production Wave pushes for ' + (reg.label || active) + '?\n\nThis lets the Hub WRITE to your real Wave books. Only do this after fully testing on the test silo. You can turn it off again here.')) { return; } setFlag('production_push_unlocked', e.target.checked); }} />
                    ⚠ Enable REAL production Wave push (super-admin only)
                  </label>
                  <div className="text-[11px] text-rose-700 mt-1">Default OFF. When ON, this business can write to real Wave — test on the test silo first, and turn OFF when not actively syncing.{!isSuperAdmin ? ' (Super admin required.)' : ''}</div>
                  {/* v55.83-JN — persistent inline save status so a failed unlock no longer silently snaps back OFF. */}
                  {flagStatus && flagStatus.field === 'production_push_unlocked' && (
                    <div className={'text-[11px] mt-1 rounded px-2 py-1 font-semibold ' + (flagStatus.pending ? 'bg-slate-100 text-slate-700' : (flagStatus.ok ? 'bg-emerald-100 text-emerald-900' : 'bg-rose-200 text-rose-900'))}>
                      {flagStatus.pending ? '⏳ ' : (flagStatus.ok ? '✅ ' : '⛔ ')}{flagStatus.msg}
                      {!flagStatus.ok && !flagStatus.pending && flagStatus.rowId ? <span className="block text-[10px] font-normal">row {String(flagStatus.rowId).substring(0, 8)}{flagStatus.label ? ' · ' + flagStatus.label : ''}</span> : null}
                      {!flagStatus.ok && !flagStatus.pending ? <span className="block text-[10px] font-normal">If this keeps failing: the DB likely has a trigger/RLS on wave_business_registry blocking the write — screenshot this for Claude.</span> : null}
                    </div>
                  )}
                </div>
              )}
              {(!isProd || productionUnlocked) ? [['writes_enabled', 'Writes enabled (master switch)'], ['allow_customer_push', 'Allow customer push'], ['allow_invoice_push', 'Allow invoice push'], ['allow_payment_push', 'Allow payment push (records payments in Wave)'], ['allow_auto_push', 'Allow auto-push (keep OFF)']].map(function (f) {
                var disabled = savingFlags || f[0] === 'allow_auto_push';
                return (
                  <label key={f[0]} className="flex items-center gap-2">
                    <input type="checkbox" checked={reg[f[0]] === true} disabled={disabled} onChange={function (e) { setFlag(f[0], e.target.checked); }} />
                    <span className={disabled && f[0] === 'allow_auto_push' ? 'text-slate-400' : ''}>{f[1]}</span>
                  </label>
                );
              }) : <div className="text-xs text-rose-700 font-semibold">Other push flags unlock once you enable real production push above.</div>}
            </div>
          )}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
