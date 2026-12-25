'use client';
// v55.83-AAA — 📋 My work feed (Max, 27 Nov): FIRST on the home screen, one list per person of what needs updating or correcting.
// Max: "professional work feed - sharp and clear and user friendly with EXACT issues. How to resolve section and button that takes you
// there to resolve and then when resolved it goes to resolved grouping. User friendly is the KEY".
// Each item = THE ISSUE (one exact sentence) + HOW TO RESOLVE (numbered steps) + ONE "Go resolve →" button to the exact place, where a
// Back button returns here. What leaves the feed moves to the ✓ Resolved group. Build 1 = what the Hub already computes:
// 🔔 Waiting for me (bills + wires) and invoices awaiting bank confirmation. READ-ONLY: it calls the same requests those screens call,
// with the person's own sign-in, so the server's existing permission / visibility-window / payroll checks decide what comes back.
// A section is only asked for when the person's switches would open that screen. Look: the approved sharp black style (25 Nov).
import React, { useEffect, useRef, useState } from 'react';
import { waitingFor } from '../lib/waiting-list';
import { buildFeed, compareFeed, addResolved, tally, inboundFeedState, INBOUND_FEED_KEYS } from '../lib/work-feed';
import { acctAccess, screenHub } from '../lib/accounting-access';
import { hubFetch } from '../lib/hub-fetch';
import { egyptAccess } from '../lib/egypt-access';
import WorkAssignmentsPanel from './WorkAssignmentsPanel'; // v55.83-AAH — admin / super admin pick who owns each task
import { canAssign, COST_ENTRY_PERMISSION, INVOICE_WHO_PAYS_TASK, SHIPPING_QUOTE_PERMISSIONS, SHIPPING_QUOTE_TASK, INBOUND_FEED_PERMISSIONS, INBOUND_INTAKE_FEED_PERMISSIONS, ORDER_FEED_KEYS, orderFeedKey, orderFeedKeys, reviewsVendorPayments, taskOf, FEED_TASKS, BILL_FILE_TASK, asksWhoEntered } from '../lib/work-feed-tasks';
import { effectiveSwitch } from '../lib/permission-aliases';
import { COST_FEED_KEYS } from '../lib/profitability-work-feed';
import CostEntryForm from './CostEntryForm';
import BillEstimateWarnings from './BillEstimateWarnings';
import WorkFeedActivity from './WorkFeedActivity';
import { feedWork } from '../lib/work-feed-activity';
import InboundCostMappingsPanel from './InboundCostMappingsPanel';
import { notifyKtcExpensesChanged } from '../lib/expense-report-events';
// Work feed tidy-up (Max, 5 Dec: "drill downs as drill downs ... I don't have to see 1,000 things ... Clear it up"): display and wording only
import { groupPlain, groupTone, groupSteps, itemHelp, rowFact, ownerWords, TILE_HINTS, costEntryIntro, inboundIntro, PALLET_LINKS_INTRO, BACK_TO_FEED } from '../lib/work-feed-plain';
// v55.83 (Max 10 Dec: "a button that will take me to the exact place ... and a confirm button that it was corrected")
import { applyCorrected, correctedBy } from '../lib/work-feed-corrected';

// Kept only in this open page (never stored): the feed as it was when the person pressed a button (so Back can tell Resolved / Still
// open), and the Resolved group of this person while the page is open.
var lastJump = null; // { before, key, y, backN } | null
var resolvedMem = { user: null, list: [] };
// Which groups this person opened (every group starts closed). Kept while the page is open, so Back and Refresh keep them open.
var openMem = { user: null, groups: {} };
// ✓ Corrected items the Hub then confirmed fixed (for the note on Resolved). Kept while the page is open, per person.
var correctedMem = { user: null, confirmed: {} };

export function feedAccess(isSuper, mp, role) {
  var m = mp || {}; var boss = isSuper === true;
  var v = acctAccess(boss, m, role);
  function hubOk(k) { var h = screenHub(k); return h === 'ktc' ? v.ktc : h === 'wave' ? v.wave : v.access; }
  var revenueOk = boss || m['pnl.view_revenue'] !== false; // v55.83-XK — a researcher sees only Profitability / P&L
  var perms = { bills: boss || m['bills.manage'] === true, prepare: boss || m['wires.prepare'] === true, signoff: boss || m['wires.signoff'] === true, send: boss || m['wires.send'] === true };
  var canBills = revenueOk && hubOk('bills') && (boss || m['bills.view'] === true || m['bills.manage'] === true);
  var canWires = revenueOk && hubOk('wires') && (boss || m['wires.view'] === true || perms.prepare || perms.signoff || perms.send);
  if (!canBills) { perms.bills = false; }
  if (!canWires) { perms.prepare = false; perms.signoff = false; perms.send = false; }
  // same gate as the home screen's "awaiting bank confirmation" card (PendingBankConfirmationsWidget).
  // Max 9 Dec: nothing from the Egyptian business without the Egyptian Treasury switch (View Financial Reports alone no longer opens it).
  var canInvoices = egyptAccess(boss, m);
  var canCosts = boss || m[COST_ENTRY_PERMISSION] === true;
  var canShipping = boss || (revenueOk && SHIPPING_QUOTE_PERMISSIONS.every(group => group.some(permission => m[permission] === true)));
  // Two levels (the server decides again on every read): all eight switches = the estimate and the cost mapping editor;
  // Bills: Manage + Warehouse check: View = the same loads with no dollars, opening Bills.
  // Revenue is ON by default with P&L: View and only an explicit OFF removes it: the server's rule (userHasPermission), so a missing row is not a refusal.
  var canInboundMapping = v.ktc && (boss || INBOUND_FEED_PERMISSIONS.every(permission => permission === 'pnl.view_revenue' ? m[permission] !== false : m[permission] === true));
  var canInbound = canInboundMapping || (v.ktc && canBills && INBOUND_INTAKE_FEED_PERMISSIONS.every(permission => m[permission] === true));
  const denied = Object.fromEntries(Object.keys(m).filter(key => m[key] === false).map(key => [key, true]));
  const orderKeys = revenueOk ? orderFeedKeys(permission => {
    if (boss) return true;
    const access = effectiveSwitch(m, denied, permission);
    if (access !== null) return access;
    return (role === 'accounting_manager' || role === 'ar_lead') && permission === 'invoices.create'
      || role === 'accounting_manager' && permission === 'invoices.edit';
  }) : [];
  // v55.83-AHT — invoices that do not say who pays the trucking and the shipping: KTC access + Invoices: Create or Edit (the server decides again)
  const canWhoPays = revenueOk && v.ktc && (boss || effectiveSwitch(m, denied, 'invoices.create') === true || effectiveSwitch(m, denied, 'invoices.edit') === true);
  return { perms: perms, canBills: canBills, canWires: canWires, canInvoices: canInvoices, canCosts: canCosts, canShipping: canShipping, canInbound, canInboundMapping, canWhoPays, orderKeys,
    any: canBills || canWires || canInvoices || canCosts || canShipping || canInbound || canWhoPays || orderKeys.length > 0 };
}

function orderGroups(tasks) {
  return ORDER_FEED_KEYS.flatMap(key => {
    const items = tasks.filter(item => orderFeedKey(item.key) === key);
    return items.length ? [{ key, lane: 'main', area: 'Orders', title: taskOf(key).label, items }] : [];
  });
}

const paymentFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
function paymentAmount(cents) { return paymentFormat.format(cents / 100); }

var BG = '#000000'; var PANEL = '#0b0b0b'; var LINE = '#2a2a2a'; var INK = '#fafafa'; var SUB = '#a3a3a3'; var GREEN = '#22c55e'; var RED = '#dc2626'; var AMBER = '#f59e0b';
var LABEL = { fontSize: 10, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: SUB };

export default function WorkFeed(props) {
  return <WorkFeedPicker key={props.userProfile?.id || ''} {...props} />;
}

function WorkFeedPicker(props) {
  const viewerId = props.userProfile?.id;
  const [people, setPeople] = useState([]);
  const [selected, setSelected] = useState('');
  const [rosterError, setRosterError] = useState('');
  const [inboundEditorOpen, setInboundEditorOpen] = useState(false);
  useEffect(() => {
    if (!viewerId) return;
    const controller = new AbortController();
    hubFetch('/api/work-feed/team', { signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.people)) throw new Error();
        if (!controller.signal.aborted) setPeople(result.people);
      })
      .catch(() => {
        if (!controller.signal.aborted && (props.isSuperAdmin || ['admin', 'manager'].includes(props.userProfile?.role))) {
          setRosterError('Could not load team members. Reload the page to try again.');
        }
      });
    return () => controller.abort();
  }, [viewerId, props.isSuperAdmin, props.userProfile?.role]);

  const subject = people.find(person => person.id === selected);
  return <>
    {(people.length > 0 || rosterError) && <div className="mb-2 flex flex-wrap items-center gap-2 border border-neutral-700 bg-black px-4 py-2 text-sm text-white">
      {people.length > 0 && <label className="flex flex-wrap items-center gap-2 font-semibold">
        View work feed for
        <select className="max-w-full border border-neutral-500 bg-neutral-900 px-2 py-1 text-white" value={selected}
          disabled={inboundEditorOpen} title={inboundEditorOpen ? 'Close inbound cost mappings before changing work feeds' : undefined}
          onChange={event => { if (!inboundEditorOpen) setSelected(event.target.value); }}>
          <option value="">Me</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </label>}
      {rosterError && <span role="status">{rosterError}</span>}
    </div>}
    <WorkFeedView key={subject?.id || 'self'} {...props} subject={subject} onInboundEditorChange={setInboundEditorOpen} />
  </>;
}

export function WorkFeedView(props) {
  var userProfile = props.userProfile; var me = (userProfile && userProfile.id) || null;
  const subject = props.subject;
  const feedUser = subject?.id || me;
  const [teamAccess, setTeamAccess] = useState(null);
  var isSuper = props.isSuperAdmin === true || (userProfile && userProfile.role === 'super_admin');
  var personalAccess = feedAccess(isSuper, props.modulePerms, userProfile && userProfile.role);
  const reviewPayments = !subject && (isSuper || reviewsVendorPayments(userProfile?.role, personalAccess.canShipping));
  var rawAcc = subject ? teamAccess || {} : personalAccess; // what the switches open
  if (resolvedMem.user !== me) { resolvedMem = { user: me, list: [] }; } // never show one person's Resolved to another
  if (openMem.user !== me) { openMem = { user: me, groups: {} }; }
  var s1 = useState(null); var feed = s1[0]; var setFeed = s1[1];
  var s2 = useState(false); var busy = s2[0]; var setBusy = s2[1];
  var s3 = useState([]); var errs = s3[0]; var setErrs = s3[1];
  var s4 = useState(''); var at = s4[0]; var setAt = s4[1];
  var s5 = useState(null); var since = s5[0]; var setSince = s5[1]; // { openedKey, openedStillOpen, openedTitle } after Back
  var s6 = useState(false); var shut = s6[0]; var setShut = s6[1];
  var s7 = useState(subject ? [] : resolvedMem.list); var resolved = s7[0]; var setResolved = s7[1];
  var s8 = useState('todo'); var view = s8[0]; var setView = s8[1];
  var s9 = useState(null); var asg = s9[0]; var setAsg = s9[1]; // v55.83-AAH — { tasks, names } from /api/work-feed/assignments (null = none / not readable)
  var s10 = useState(false); var asgOpen = s10[0]; var setAsgOpen = s10[1];
  // Max 9 Dec: "I should only see the stuff that's associated to me that I've become either a backup or I'm the main person" —
  // the feed shows, and asks the server for, ONLY the tasks this person owns. null = still reading who owns what; failed = could not read.
  var asgReady = !!(asg && asg.tasks);
  var mine = myAssignments(asg, feedUser); // { taskKey: 'primary' | 'backup' }
  // v55.83-AJH — bills with no file: with nobody picked for it, each person is asked for the bills they entered ('entered')
  if (asksWhoEntered(asg, !!rawAcc.canBills && !!rawAcc.perms?.bills)) mine[BILL_FILE_TASK] = 'entered';
  var acc = mineOnlyAccess(rawAcc, mine);
  var ownInbound = INBOUND_FEED_KEYS.some(function (k) { return !!mine[k]; });
  var [costTask, setCostTask] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [activityRefresh, setActivityRefresh] = useState(0);
  const [inboundTask, setInboundTask] = useState(null);
  const [orders, setOrders] = useState(null);
  const lastOrders = useRef(null);
  const orderRequest = useRef(null);
  var prevRef = useRef(null); // the feed now on screen (also read by the invoice watcher)
  var seqRef = useRef(0); var userRef = useRef(null); // which load is the newest; whose feed this is
  const notifyInboundEditor = props.onInboundEditorChange;
  useEffect(() => {
    notifyInboundEditor?.(!!inboundTask);
    return () => notifyInboundEditor?.(false);
  }, [!!inboundTask, notifyInboundEditor]);

  function post(url, payload, signal) {
    return hubFetch(url, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ user_id: me, feed_for: subject?.id }, payload)) })
      .then(async function (r) { return { ...await r.json().catch(function () { return { ok: false, unread: true, error: 'the server did not answer properly (HTTP ' + r.status + ')' }; }), status: r.status }; })
      .catch(function (e) { return { ok: false, error: 'could not reach the server (' + ((e && e.message) || 'network') + ')' }; });
  }
  async function loadOrders(keys, sequence) {
    const returned = !subject && lastJump?.user === me && Number(props.backN || 0) === lastJump.backN + 1 ? lastJump : null;
    const opened = orderFeedKey(returned?.key) ? returned : null;
    const previous = returned?.orders || lastOrders.current;
    const verdict = opened && { openedKey: opened.key, openedTitle: opened.title, unverified: true, order: true };
    if (!keys?.length && !reviewPayments) {
      lastOrders.current = null;
      setOrders(verdict ? { verdict } : null);
      return;
    }
    const controller = new AbortController();
    orderRequest.current = controller;
    const checks = previous?.groups.flatMap(group => group.items.map(item => item.key)) || [];
    if (opened) checks.unshift(opened.key);
    setOrders({ loading: true });
    const answer = await post('/api/accounting/order-monitor', { action: 'work_feed', checks: [...new Set(checks)].slice(0, 2000) }, controller.signal);
    if (sequence !== seqRef.current || controller.signal.aborted) return;
    if (!answer.ok || !Array.isArray(answer.tasks) || !Array.isArray(answer.resolved) || !Array.isArray(answer.taskKeys)) {
      lastOrders.current = [401, 403, 404].includes(answer.status) ? null : previous;
      setOrders({ error: 'Orders could not be verified. Press Refresh to try again.', verdict });
      afterCheck(true, [], [], undefined, false);
      return;
    }

    const taskKeys = keys.filter(key => answer.taskKeys.includes(key));
    const groups = orderGroups(answer.tasks.filter(item => taskKeys.includes(orderFeedKey(item.key))));
    const active = new Set(groups.flatMap(group => group.items.map(item => item.key)));
    const verified = new Set(previous?.source === answer.source ? answer.resolved : []);
    if (!subject) {
      const older = resolvedMem.list.filter(item => !orderFeedKey(item.key));
      const retained = resolvedMem.list.filter(item => taskKeys.includes(orderFeedKey(item.key)) && item.key.split(':')[1] === answer.source);
      const fixed = compareFeed(previous, { groups }).fixed.filter(({ item }) => verified.has(item.key));
      const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      resolvedMem.list = [...addResolved(retained, fixed, { groups }, stamp), ...older].slice(0, 50);
      setResolved(resolvedMem.list);
    }
    if (verdict && (active.has(opened.key) || verified.has(opened.key))) {
      verdict.unverified = false;
      verdict.openedStillOpen = active.has(opened.key);
    }
    const next = { groups, source: answer.source, taskKeys, verdict };
    lastOrders.current = next;
    // Warnings are personal. Keep them out of navigation history and assignment comparisons.
    setOrders({ ...next, paymentWarnings: reviewPayments && Array.isArray(answer.paymentWarnings) ? answer.paymentWarnings : [] });
    afterCheck(true, groups, subject ? [] : compareFeed(previous, { groups }).fixed.filter(({ item }) => verified.has(item.key)), undefined, true);
  }

  async function load(prev) {
    seqRef.current++; var mySeq = seqRef.current;
    orderRequest.current?.abort();
    setOrders(null);
    setBusy(true);
    let acc = personalAccess;
    let mineNow = mine; // who owns what, as known when this load started
    if (subject) {
      try {
        const response = await hubFetch('/api/work-feed/team?user=' + encodeURIComponent(subject.id));
        const result = await response.json();
        if (!response.ok || !result.access) throw new Error(result.error || 'Team access could not be verified.');
        if (seqRef.current !== mySeq) return;
        acc = result.access;
        setTeamAccess(acc);
      } catch (error) {
        if (seqRef.current !== mySeq) return;
        prevRef.current = null;
        setFeed(null);
        setTeamAccess(null);
        setErrs([error.message || 'The team work feed is unavailable.']);
        setBusy(false);
        return;
      }
    }
    if (asksWhoEntered(asg, !!acc.canBills && !!acc.perms?.bills)) mineNow = Object.assign({}, mineNow, { [BILL_FILE_TASK]: 'entered' }); // AJH: also right for a team view, whose switches were just read
    acc = mineOnlyAccess(acc, mineNow); // only the lists behind this person's own tasks are asked for
    loadOrders(acc.orderKeys, mySeq);
    // A team view asks with the viewer's own switches; the server answers at the lower level of the two, read only, or refuses.
    const wantInbound = INBOUND_FEED_KEYS.some(function (k) { return !!mineNow[k]; }) && (subject ? personalAccess.canInbound : acc.canInbound);
    Promise.all([acc.canBills ? post('/api/accounting/bills', { action: 'list' }) : Promise.resolve(null), acc.canWires ? post('/api/accounting/wire-packages', { action: 'list' }) : Promise.resolve(null), acc.canCosts ? post('/api/accounting/profitability', { action: 'cost_work_feed' }) : Promise.resolve(null), acc.canShipping ? post('/api/work-feed/shipping', {}) : Promise.resolve(null), wantInbound ? post('/api/work-feed/inbound-bills', { action: 'list' }) : Promise.resolve(null), acc.canWhoPays ? post('/api/work-feed/invoice-who-pays', {}) : Promise.resolve(null), acc.askFiles ? post('/api/accounting/bills', { action: 'missing_files', for_user: feedUser }) : Promise.resolve(null)]).then(function (r) {
      if (seqRef.current !== mySeq) { return; }
      var e = [];
      if (r[0] && !r[0].ok) { e.push('Bills: ' + (r[0].error || 'not loaded')); }
      if (r[1] && !r[1].ok) { e.push('Wires: ' + (r[1].error || 'not loaded')); }
      if (r[6] && !r[6].ok) { e.push('Bills with no file: ' + (r[6].error || 'not loaded')); }
      var othersOk = !e.length;
      var costsOk = !!(r[2] && r[2].ok && Array.isArray(r[2].tasks));
      if (acc.canCosts && !costsOk && !subject) { e.push('Cost entry: ' + (r[2]?.error || 'not loaded')); }
      const whoPaysOk = !!(r[5]?.ok && r[5].ready === true && Array.isArray(r[5].tasks));
      if (acc.canWhoPays && !whoPaysOk && r[5]?.ready !== false) { e.push('Invoices (who pays shipping and trucking): ' + (r[5]?.error || 'not loaded')); }
      const shippingLoaded = !!(r[3]?.ok && Array.isArray(r[3].tasks));
      const shippingOk = shippingLoaded && !r[3].stale;
      if (acc.canShipping && !shippingOk) e.push('Warehouse quotes: ' +
        (shippingLoaded ? 'last verified Warehouse list shown' : r[3]?.error || 'not loaded'));
      var w = (acc.canBills || acc.canWires) ? waitingFor({ bills: (r[0] && r[0].ok && r[0].bills) || [], wires: (r[1] && r[1].ok && r[1].packages) || [], funding: (r[1] && r[1].ok && r[1].funding_open) || [], perms: acc.perms, userId: feedUser, files: mineNow[BILL_FILE_TASK] && mineNow[BILL_FILE_TASK] !== 'entered' ? 'all' : null }) : null;
      // AJH: the bills this person entered with no file come from their own small question, never from the whole bills list
      var noFile = r[6]?.ok ? waitingFor({ bills: r[6].bills || [], perms: { bills: true }, files: 'mine', userId: feedUser }).sections.filter(function (s) { return s.key === BILL_FILE_TASK; }) : [];
      if (noFile.length) { w = Object.assign({}, w, { sections: ((w && w.sections) || []).concat(noFile) }); }
      // Codex AAA-02: the home screen's invoices count only when the page says they loaded (invoicesStatus.ok); otherwise the last good
      // invoice group is kept as it was and is left out of the Resolved comparison (an empty list after a failed load is not "resolved").
      var invOk = invoicesReady(props.invoicesStatus);
      // v55.83-AAG (Codex AAA-03): after a failed reload the page KEEPS its last good invoice list, so the tasks are rebuilt from it (also
      // after the feed was re-mounted by Back, when there is no on-screen copy); if the page has none, the copy taken when the person left the
      // feed (same person) or the on-screen copy is used. Either way the group is marked not-refreshed and is never compared.
      var invFailed = !!(props.invoicesStatus && props.invoicesStatus.ok === false);
      var jumpCopy = !subject && lastJump && lastJump.user === me ? lastJump.before : null;
      const lastGood = prevRef.current || jumpCopy;
      const teamHidden = !!subject && [403, 404].includes(r[4]?.status); // this person has no inbound list you may see: nothing shown, no error
      const inbound = wantInbound && !teamHidden ? inboundFeedState(r[4], subject ? null : lastGood?.inbound, me, subject?.id) : null;
      if (inbound && !inbound.ok) e.push('Trucking bills: ' + inbound.notice);
      if (inbound?.scopeInvalidated || inbound?.changedScope || inbound?.kept === false || !inbound || [401, 403].includes(r[4]?.status)) setInboundTask(null);
      setErrs(e);
      let shippingTasks = shippingLoaded ? r[3].tasks : [];
      if (!shippingLoaded && acc.canShipping && !subject && ![401, 403].includes(r[3]?.status)) {
        shippingTasks = lastGood?.groups.find(group => group.key === SHIPPING_QUOTE_TASK)?.items || [];
      }
      var f = buildFeed({ waiting: w, invoices: acc.canInvoices && (invOk || invFailed) ? (props.invoices || []) : null, costTasks: costsOk ? r[2].tasks : [], shippingTasks, shippingStale: !shippingOk, inbound, whoPaysTasks: whoPaysOk ? r[5].tasks : [] });
      if (acc.canInvoices && invFailed) { f = keepLastGoodInvoices(f, prevRef.current || jumpCopy); }
      if (acc.canCosts && !costsOk && !subject) {
        var keptCosts = ((prevRef.current || jumpCopy)?.groups || []).filter(function (g) { return COST_FEED_KEYS.includes(g.key); });
        f = tally(f.groups.concat(keptCosts.map(function (g) { return Object.assign({}, g, { stale: true }); })), f.inbound);
      }
      if (acc.canWhoPays && !whoPaysOk && !subject && ![401, 403].includes(r[5]?.status)) { // the last good list stays on screen, marked not refreshed (never compared, never resolved)
        var keptWho = ((prevRef.current || jumpCopy)?.groups || []).filter(function (g) { return g.key === INVOICE_WHO_PAYS_TASK; });
        f = tally(f.groups.concat(keptWho.map(function (g) { return Object.assign({}, g, { stale: true }); })), f.inbound);
      }
      var stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      // Which feed to compare with: the one from before the jump (only right after the Back button: backN moved on by one; a home
      // visit through the menu is a fresh start), else the one on screen when ↻ Refresh was pressed.
      var base = null; var openedKey = null; var openedTitle = '';
      if (!subject && lastJump) { var j = lastJump; lastJump = null; if (Number(props.backN || 0) === j.backN + 1) { base = j.before; openedKey = j.key; openedTitle = j.title || ''; setView(j.view || 'todo'); setTimeout(function () { try { window.scrollTo(0, j.y || 0); } catch (e1) {} }, 60); } }
      if (!base && prev && !subject) { base = prev; }
      if (base) base = tally(base.groups.filter(group => !orderFeedKey(group.key)), base.inbound);
      const lastShipping = base?.groups.find(group => group.key === SHIPPING_QUOTE_TASK);
      if (!acc.canShipping || (shippingOk && lastShipping?.items.some(item => !item.key.startsWith(SHIPPING_QUOTE_TASK + ':' + r[3].source + ':')))) {
        base = dropGroup(base, SHIPPING_QUOTE_TASK);
      }
      if (!acc.canWhoPays || !whoPaysOk) base = dropGroup(base, INVOICE_WHO_PAYS_TASK); // a failed or switched-off list resolves nothing
      // The Warehouse sync runs independently. Stale quotes cannot resolve or prevent verified accounting work from resolving.
      if (base && othersOk && (!acc.canCosts || costsOk)) {
        if (!shippingOk) base = dropGroup(base, SHIPPING_QUOTE_TASK);
        var c = compareFeed(invOk ? base : dropGroup(base, 'invoice_bank'), invOk ? f : dropGroup(f, 'invoice_bank'), null);
        var nextR = addResolved(resolvedMem.list, c.fixed, f, stamp);
        resolvedMem.list = nextR; setResolved(nextR);
      } else if (!subject) {
        var keepR = addResolved(resolvedMem.list, [], f, ''); resolvedMem.list = keepR; setResolved(keepR); // a reopened item leaves Resolved
      }
      if (base && !subject && inbound) {
        const inboundBefore = tally(base.groups.filter(group => INBOUND_FEED_KEYS.includes(group.key)), base.inbound);
        const changed = compareFeed(inboundBefore, f, null);
        const next = addResolved(resolvedMem.list, changed.fixed, f, stamp);
        resolvedMem.list = next; setResolved(next);
      }
      setSince(openedKey && !orderFeedKey(openedKey) ? backVerdict(openedKey, openedTitle, f, { invoicesOk: invOk, othersOk: othersOk, costsOk: costsOk, whoPaysOk }) : null);
      if (seqRef.current !== mySeq) { return; } // a newer load (other person / other switches) started meanwhile: drop this answer
      prevRef.current = f; setFeed(f);
      setAt(stamp);
      afterCheck(false, f.groups, c && c.fixed, shippingLoaded ? r[3].synced_at || null : undefined, othersOk);
    }).finally(function () { if (seqRef.current === mySeq) { setBusy(false); } });
  }
  // Codex AAA-01: on a normal sign-in the page shows before the person and their switches are known. Load when they are ready, and
  // again whenever the signed-in person or their effective access changes (a new person starts with an empty feed and no comparison).
  var accessKey = (feedUser || '') + '|' + [personalAccess.canBills, personalAccess.canWires, personalAccess.canInvoices, personalAccess.canCosts, personalAccess.canShipping, personalAccess.canWhoPays, personalAccess.canInbound, personalAccess.canInboundMapping, personalAccess.perms.bills, personalAccess.perms.prepare, personalAccess.perms.signoff, personalAccess.perms.send].map(function (b) { return b ? 1 : 0; }).join('') + '|' + personalAccess.orderKeys.join(',')
    + '|' + reviewPayments + '|' + (asgReady ? 'own:' + Object.keys(mine).sort().join(',') : asg ? 'own-unread' : 'own-wait');
  useEffect(function () {
    setCostTask(null);
    setInboundTask(null);
    if (!me || !asgReady || (!subject && !acc.any && !reviewPayments)) { seqRef.current++; prevRef.current = null; lastOrders.current = null; setOrders(null); setFeed(null); setErrs([]); setSince(null); setBusy(false); return; }
    if (userRef.current !== me) { userRef.current = me; prevRef.current = null; setFeed(null); setSince(null); if (lastJump && lastJump.user !== me) { lastJump = null; } }
    load(null);
    return () => { seqRef.current++; orderRequest.current?.abort(); };
  }, [accessKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // v55.83-AAH — who owns each task. Read for every signed-in person (names only). Since 9 Dec the feed shows only the person's own
  // tasks, so a failed read shows NOTHING and says so (never everybody's work).
  var assignmentRequest = useRef(0);
  function loadAssignments(saved) {
    var ticket = ++assignmentRequest.current;
    if (saved && saved.tasks && saved.names) { setAsg(saved); return; }
    if (!me) { setAsg(null); return; }
    hubFetch('/api/work-feed/assignments', { method: 'GET' }).then(function (r) { return r.json(); }).then(function (j) { if (ticket !== assignmentRequest.current) return; setAsg(j && j.ok ? { tasks: j.tasks || {}, names: j.names || {} } : { failed: true }); }).catch(function () { if (ticket === assignmentRequest.current) setAsg({ failed: true }); });
  }
  useEffect(function () { loadAssignments(); }, [me]); // eslint-disable-line react-hooks/exhaustive-deps
  // Codex AAA-02: the invoices on the home screen load and change on their own (a bank match changes an AMOUNT, not the count). Watch
  // their content; a change re-builds the invoice group and moves what left it to Resolved — only when the page says they loaded.
  var invSig = invoiceSignature(props.invoices, props.invoicesStatus);
  useEffect(function () {
    var f0 = prevRef.current; if (!f0 || !acc.canInvoices) { return; }
    // v55.83-AAG — a failed reload while the feed is open: keep the invoice tasks, mark them not refreshed, compare nothing
    if (props.invoicesStatus && props.invoicesStatus.ok === false) { var fs0 = keepLastGoodInvoices(f0, f0); prevRef.current = fs0; setFeed(fs0); return; }
    if (!invoicesReady(props.invoicesStatus)) { return; }
    var f1 = mergeInvoices(f0, props.invoices);
    if (!subject) {
      var c = compareFeed(onlyGroup(f0, 'invoice_bank'), onlyGroup(f1, 'invoice_bank'), null);
      var nr = addResolved(resolvedMem.list, c.fixed, f1, new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })); resolvedMem.list = nr; setResolved(nr);
    }
    prevRef.current = f1; setFeed(f1);
  }, [invSig]); // eslint-disable-line react-hooks/exhaustive-deps
  // Work feed tidy-up — what is open on screen. Added after every other hook so the hook order the tests drive stays the same.
  const [, setOpenGroups] = useState(openMem.groups);
  const [shown, setShown] = useState({}); // "How to fix" / "Details" folds: all closed until pressed
  function toggleGroup(key) { openMem.groups = { ...openMem.groups, [key]: !openMem.groups[key] }; setOpenGroups(openMem.groups); }
  function fold(id, label, body) {
    const on = !!shown[id];
    return <div className="mt-1">
      <button type="button" aria-expanded={on} data-feed-fold={id} onClick={() => setShown(value => ({ ...value, [id]: !value[id] }))}
        className="py-0.5 text-[12px] font-bold" style={{ background: 'transparent', color: '#fcd34d', border: 0, padding: 0, cursor: 'pointer' }}>{(on ? '▾ ' : '▸ ') + label}</button>
      {on && <div className="mt-1 px-3 py-2" style={{ background: '#000000', border: '1px solid ' + LINE }} data-feed-fold-body={id}>{body}</div>}
    </div>;
  }
  function stepList(steps) {
    return <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#e5e5e5', lineHeight: 1.5, listStyle: 'decimal' }}>
      {(steps || []).map(function (st, k) { return <li key={k}>{st}</li>; })}
    </ol>;
  }

  function openIt(item, place) {
    if (item.target?.kind === 'inbound_cost_mapping') {
      if (!subject && acc.canInboundMapping && !item.stale && !inboundTask) setInboundTask(item);
      return;
    }
    if (item.target?.kind === 'cost_entry') { setCostTask(item.key); return; }
    var y0 = 0; try { y0 = window.scrollY || 0; } catch (e0) {}
    lastJump = { user: me, before: feedAll || feed, orders: lastOrders.current, key: item.key, title: item.title, y: y0, backN: Number(props.backN || 0), view: view };
    if (props.onOpen) { props.onOpen(place || item.target, { title: item.title, todo: item.todo, workFeed: feedWork(item) }); }
  }
  // "Open the invoice →" (an order with one draft / in-approval KTC invoice): the invoice editor opens on it (as the Order report's ✏ Open invoice does)
  function openInvoiceFix(item) {
    try { if (item.fix.focus === 'shipping') { window.__ntInvoiceFocus = 'shipping'; } window.__ntOpenInvoiceEdit = item.fix.id; window.dispatchEvent(new CustomEvent('nt-open-invoice-edit', { detail: item.fix.id })); } catch (e0) {}
    openIt(item, { kind: 'acct', sub: 'invoices' });
  }

  // v55.83 new Home step 2 (Max 8 Dec): the new Home's number strip shows THESE counts (never a second count). Only the new Home
  // passes onCounts; the old Home passes none, so nothing changes there. null = no feed shown, so the strip leaves those tiles out; { loading } = still reading.
  const countsRef = useRef(null); const countsSent = useRef('');
  countsRef.current = null;
  useEffect(() => { if (!props.onCounts || subject) return; var c0 = countsRef.current; var k0 = c0 ? JSON.stringify(c0) : 'none'; if (k0 === countsSent.current) return; countsSent.current = k0; props.onCounts(c0); });
  // v55.83 (Max 10 Dec) — ✓ Corrected. claims: who said which item is corrected (from /api/work-feed/corrected); pending: pressed, the Hub is
  // checking again; ready: the table is installed (true) / not yet (false) / not known (null — no button is shown until the server says ready).
  const fixRef = useRef(null);
  if (!fixRef.current || fixRef.current.user !== me) { fixRef.current = { user: me, claims: {}, pending: {}, ready: null, shippingSyncedAt: null, saying: null, notice: null, seq: { f: 0, o: 0 } }; }
  const [, setFixTick] = useState(0);
  if (correctedMem.user !== me) { correctedMem = { user: me, confirmed: {} }; }
  function fixChanged() { setFixTick(function (n) { return n + 1; }); }
  function refreshClaims(keys, part) {
    var fx = fixRef.current; if (!fx || !me) { return; }
    var mySeq = ++fx.seq[part];
    if (!keys.length) { return; }
    post('/api/work-feed/corrected', { action: 'claims', keys: keys.slice(0, 2000) }).then(function (j) {
      if (fixRef.current !== fx || fx.seq[part] !== mySeq) { return; }
      if (!j || j.ok !== true || !j.claims || typeof j.claims !== 'object') { return; } // not readable: nothing marked, no button
      fx.ready = j.ready === true ? true : j.ready === false ? false : fx.ready;
      keys.forEach(function (k) { if (j.claims[k]) { fx.claims[k] = j.claims[k]; } else if (!fx.pending[k]) { delete fx.claims[k]; } });
      fixChanged();
    });
  }
  // a check finished (orders: isOrders; everything else: the rest). fixed = what the check verified as gone.
  function afterCheck(isOrders, groups, fixed, syncedAt, verifiedOk) {
    var fx = fixRef.current; if (!fx || fx.user !== me) { return; }
    if (!isOrders && syncedAt !== undefined) { fx.shippingSyncedAt = syncedAt; }
    var mine0 = function (k) { return !!orderFeedKey(k) === isOrders; };
    var wasPending = Object.keys(fx.pending).filter(mine0);
    wasPending.forEach(function (k) { delete fx.pending[k]; });
    var keys = []; var staleK = {}; (groups || []).forEach(function (g) { (g.items || []).forEach(function (x) { if (mine0(x.key)) { keys.push(x.key); if (g.stale || x.stale) { staleK[x.key] = true; } } }); });
    var gone = subject ? [] : (fixed || []).map(function (f0) { return f0 && f0.item && f0.item.key; }).filter(function (k) { return k && mine0(k) && fx.claims[k]; });
    if (gone.length) {
      gone.forEach(function (k) { correctedMem.confirmed[k] = fx.claims[k]; delete fx.claims[k]; });
      post('/api/work-feed/corrected', { action: 'confirmed', keys: gone });
    }
    var n0 = fx.notice;
    if (n0 && n0.key && mine0(n0.key) && wasPending.includes(n0.key)) {
      fx.notice = gone.includes(n0.key) ? { tone: 'ok', text: n0.title + ' — the Hub checked again: it is fixed. It moved to ✓ Resolved.' }
        : keys.includes(n0.key) && staleK[n0.key] ? { tone: 'warn', text: n0.title + ' — the Hub could not check it again (the last refresh of that list failed). It stays on your feed as “not yet verified”. Press ↻ Refresh in a moment.' }
        : keys.includes(n0.key) ? { tone: 'warn', text: n0.title + ' — the Hub checked again and still sees the problem. It stays on your feed, marked “still not fixed”.' }
        : { tone: 'warn', text: n0.title + ' — ' + (verifiedOk ? 'it left your feed, but the Hub could not confirm why.' : 'the Hub could not check it again.') + ' Press ↻ Refresh in a moment.' };
    }
    refreshClaims(keys, isOrders ? 'o' : 'f');
    fixChanged();
  }
  function sayCorrected(item) {
    var fx = fixRef.current; if (!fx || subject || fx.saying) { return; }
    fx.retry = fx.retry || {}; // a click whose answer was lost is sent again with the same click id, so the server never saves it twice
    var rid = fx.retry[item.key] || 'wfc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    var before = feedAll || feed; var title = item.title || 'This item';
    fx.saying = item.key; fx.notice = null; fixChanged();
    post('/api/work-feed/corrected', { action: 'say', key: item.key, request_id: rid }).then(function (j) {
      if (fixRef.current !== fx) { return; }
      fx.saying = null;
      // Codex 11 Dec 13:50: a lost or unclear answer is "not confirmed" (it may already be saved), never "nothing changed"; a clear refusal
      // shows the server's own words.
      var lost = !j || !j.status || j.unconfirmed === true || j.unread === true;
      if (!j || j.ok !== true || !j.claim) {
        if (lost) { fx.retry[item.key] = rid; } else { delete fx.retry[item.key]; }
        fx.notice = lost ? { tone: 'warn', text: title + ': not confirmed — the Hub did not answer clearly, so it may or may not be saved. Press ✓ Corrected again or ↻ Refresh to check.' }
          : { tone: 'bad', text: title + ': ' + ((j && j.error) || 'the Hub refused it.') };
        fixChanged(); return;
      }
      delete fx.retry[item.key];
      fx.claims[item.key] = j.claim; fx.pending[item.key] = true;
      fx.notice = { tone: 'info', key: item.key, title: title, text: title + ' — marked ✓ Corrected. The Hub is checking it again now…' };
      fixChanged();
      load(before);
    });
  }
  var editor = canAssign(userProfile && userProfile.role);
  var blocked = Object.keys(mine).filter(function (k) { return !feedShowsTask(rawAcc, k); }); // assigned to me, but my switches do not show it
  if (!subject && !rawAcc.any && !editor && !blocked.length) { return null; }
  // live tasks nobody owns: with "only my own work" they are on NO feed, so the people who assign work are told (names only, no records)
  var unowned = editor && !subject && asgReady ? noOwnerTasks(asg) : [];
  var sq = { borderRadius: 0 };
  var btnGhost = Object.assign({ background: 'transparent', color: INK, border: '1px solid #525252' }, sq);
  // Hide financial evidence on the permission-changing render, not after a new list returns.
  // A list read with the cost switches is dropped at once if those switches are gone, before the next read returns.
  var showInbound = ownInbound && !!(subject ? personalAccess.canInbound && feed?.inbound?.readOnly : acc.canInbound && !feed?.inbound?.readOnly)
    && !(feed?.inbound?.tier === 'mapping' && !personalAccess.canInboundMapping);
  if (!showInbound) {
    if (feed) feed = tally(feed.groups.filter(group => !INBOUND_FEED_KEYS.includes(group.key)));
    resolved = resolved.filter(item => !item.inbound_scope);
  }
  const orderKeys = (orders?.taskKeys || []).filter(key => personalAccess.orderKeys.includes(key) && acc.orderKeys?.includes(key));
  const visibleOrders = (orders?.groups || []).filter(group => orderKeys.includes(group.key));
  const paymentWarnings = reviewPayments && asgReady ? orders?.paymentWarnings || [] : [];
  if (visibleOrders.length) feed = tally([...(feed?.groups || []), ...visibleOrders], feed?.inbound);
  resolved = resolved.filter(item => !orderFeedKey(item.key) || orderKeys.includes(orderFeedKey(item.key)));
  since = orders?.verdict || since;
  // Only my own work (Max 9 Dec): whatever was read, a group this person is not the main person or backup for is never drawn,
  // counted or listed under Resolved. Nothing to read for this person = an empty feed, not a waiting one.
  if (feed) feed = tally(feed.groups.filter(function (g) { return !!mine[g.key]; }), feed.inbound);
  var feedAll = feed; // what the last check shows — the next check compares with THIS, so an item hidden below still counts as fixed when it goes
  var fx0 = fixRef.current || {};
  var fixView = feed ? applyCorrected(feed.groups, fx0.claims, { pending: fx0.pending, shippingSyncedAt: fx0.shippingSyncedAt }, me) : { groups: [], hidden: [], waiting: [] };
  if (feed) feed = tally(fixView.groups, feed.inbound);
  resolved = resolved.filter(function (r) { return !!mine[String(r.key || '').split(':', 1)[0]]; });
  if (!feed && !busy && asgReady && !subject && !acc.any) feed = tally([]);
  var ownedHere = Object.keys(mine).filter(function (k) { return mine[k] === 'entered' ? !!feed?.groups.some(function (g) { return g.key === k; }) : feedShowsTask(rawAcc, k) || (!!subject && INBOUND_FEED_KEYS.includes(k) && personalAccess.canInbound); });
  var total = feed ? feed.total : 0; var stuckN = feed ? feed.stuck : 0; var payN = feed ? (feed.payTotal || 0) : 0;
  countsRef.current = feed ? { todo: total, stuck: stuckN, pay: payN } : { loading: true };
  var lane = view === 'pay' ? 'pay' : view === 'backfill' ? 'backfill' : 'main';
  function stat(label, n, color, onClick, active, hint) {
    return <button onClick={onClick} title={hint || undefined} className="px-4 py-2 text-left" style={Object.assign({ background: active ? '#171717' : 'transparent', border: '1px solid ' + (active ? INK : LINE), minWidth: 110, maxWidth: 190, cursor: onClick ? 'pointer' : 'default' }, sq)}>
      <div style={LABEL}>{label}</div>
      <div className="tabular-nums" style={{ fontSize: 24, fontWeight: 900, lineHeight: 1.1, color: color }}>{n}</div>
      {hint && <div className="mt-0.5 text-[11px] leading-tight" style={{ color: '#d4d4d4' }} data-testid="feed-tile-hint">{hint}</div>}
    </button>;
  }
  return <div className="mb-3" style={Object.assign({ background: BG, border: '1px solid ' + LINE, color: INK }, sq)} data-testid="work-feed">
    {/* header */}
    <div className="flex items-center gap-3 flex-wrap px-4 py-3" style={{ borderBottom: '1px solid ' + LINE }}>
      <div>
        <div style={{ fontSize: 16, fontWeight: 900, letterSpacing: '0.08em' }}>{subject ? subject.name + '’s work feed' : '📋 MY WORK FEED'}</div>
        <div className="text-[11px]" style={{ color: SUB }}>{(subject ? 'Read-only · only the work this person is the main person or backup for' : 'Only the work you are the main person or backup for') + (at ? ' · updated ' + at : '')}</div>
      </div>
      <div className="flex-1" />
      {editor && <button onClick={function () { setAsgOpen(!asgOpen); }} className="px-3 py-1.5 text-[11px] font-extrabold" style={Object.assign({}, btnGhost, asgOpen ? { background: INK, color: '#000000' } : {})} data-testid="open-work-assignments">⚙ Work assignments</button>}
      <button onClick={function () { load(feedAll); loadAssignments(); setActivityRefresh(value => value + 1); }} disabled={busy} className="px-3 py-1.5 text-[11px] font-extrabold" style={btnGhost}>{busy ? 'Loading…' : '↻ Refresh'}</button>
      <button onClick={function () { setShut(!shut); }} disabled={!!inboundTask} title={inboundTask ? 'Close cost mappings first' : undefined} className="px-3 py-1.5 text-[11px] font-extrabold" style={btnGhost}>{shut ? '▼ Show' : '▲ Hide'}</button>
    </div>
    {!shut && <div className="px-4 py-3">
      {editor && asgOpen && <WorkAssignmentsPanel userProfile={userProfile} onSaved={loadAssignments} onClose={function () { setAsgOpen(false); }} />}
      {!subject && blocked.length > 0 && <div className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#1c1300', color: '#fde68a', border: '1px solid ' + AMBER }} data-testid="feed-assigned-not-visible">{'You are assigned: ' + blocked.map(function (k) { var t = taskOf(k); return t ? t.label + (t.live ? '' : ' (its feed items come in a later build)') : k; }).join(' · ') + '. ' + (blocked.some(function (k) { var t = taskOf(k); return t && t.live; }) ? 'Your account does not have the switch to see some of these (' + blocked.map(function (k) { var t = taskOf(k); return t && t.live ? t.needsWords : null; }).filter(Boolean).join(', ') + ') — ask the super admin. Being assigned does not open them.' : '')}</div>}
      {asg && asg.failed && <div role="status" className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#450a0a', color: '#fecaca', border: '1px solid ' + RED }} data-testid="feed-owners-unread">The Hub could not read who owns which work, so nothing is shown. Press ↻ Refresh to try again.</div>}
      {!subject && !rawAcc.any && <div className="text-[12px] mb-2" style={{ color: SUB }}>No feed items for your switches. Use ⚙ Work assignments to choose who owns each task.</div>}
      {asgReady && rawAcc.any && !ownedHere.length && !paymentWarnings.length && <div className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: PANEL, color: INK, border: '1px solid ' + LINE }} data-testid="feed-nothing-assigned">{subject ? 'No work is assigned to this person. The feed shows only work a person is the main person or backup for.' : 'No work is assigned to you. Your feed shows only work you are the main person or backup for — an admin or the super admin picks that in ⚙ Work assignments.'}</div>}
      {unowned.length > 0 && <div className="px-3 py-2 mb-2 flex flex-wrap items-center gap-2 text-[12px] font-bold" style={{ background: '#1c1300', color: '#fde68a', border: '1px solid ' + AMBER }} data-testid="feed-no-owner">
        <span style={{ flex: '1 1 320px', minWidth: 0 }}>{'Nobody owns: ' + unowned.map(function (t) { return t.label; }).join(' · ') + '. These are on no one’s work feed until a main person or backup is picked.'}</span>
        <button type="button" onClick={function () { setAsgOpen(true); }} className="px-3 py-1.5 text-[11px] font-extrabold" style={{ background: AMBER, color: '#000000', border: '1px solid ' + AMBER, borderRadius: 0 }}>Pick owners</button>
      </div>}
      {/* counts = the two groups */}
      <div className="flex gap-2 flex-wrap mb-3">
        {stat('To do', feed ? total : '…', total ? INK : GREEN, function () { setView('todo'); }, view === 'todo', TILE_HINTS.todo)}
        {stat('Stuck', feed ? stuckN : '…', stuckN ? RED : SUB, function () { setView('todo'); }, false, TILE_HINTS.stuck)}
        {stat('💸 Bills not paid', feed ? payN : '…', payN ? '#fbbf24' : SUB, function () { setView('pay'); }, view === 'pay', TILE_HINTS.pay)}
        {showInbound && stat('Older loads', feed ? feed.backfillTotal || 0 : '…', SUB, () => setView('backfill'), view === 'backfill', TILE_HINTS.backfill)}
        {!subject && stat('✓ Resolved', resolved.length, resolved.length ? GREEN : SUB, function () { setView('resolved'); }, view === 'resolved', TILE_HINTS.resolved)}
        <button type="button" onClick={() => setView('activity')} aria-pressed={view === 'activity'}
          className="px-4 py-2 text-[12px] font-extrabold" style={btnGhost}>Work activity</button>
      </div>
      {view === 'activity' && <WorkFeedActivity key={feedUser} subject={subject} refreshKey={activityRefresh} />}
      {view === 'todo' && orders?.loading && <p role="status" className="mb-2 text-sm" style={{ color: SUB }}>Checking Warehouse orders…</p>}
      {view === 'todo' && orders?.error && <p role="status" className="mb-2 text-sm" style={{ color: '#fecaca' }}>{orders.error}</p>}
      {view === 'todo' && orders?.source === 'nextrade-staging' && <p role="status" className="mb-2 text-sm" style={{ color: '#fde68a' }}>Orders are from the Warehouse test copy.</p>}
      {view === 'todo' && paymentWarnings.length > 0 && <section role="status" aria-label="Payment warnings" className="mb-3 px-3" style={{ background: '#1c1300', border: '1px solid ' + AMBER, color: '#fde68a' }}>
        {paymentWarnings.map(warning => <div key={warning.key} className="py-3 flex flex-wrap gap-3 items-center" data-testid="vendor-payment-warning">
          <div className="flex-1 text-sm" style={{ minWidth: 'min(100%, 230px)', overflowWrap: 'anywhere' }}>
            <strong>Release {warning.release} · {warning.lane} invoice {warning.invoice} · Recorded payments exceed the entered total by {paymentAmount(warning.excessCents)}</strong>
            <div className="mt-1 text-xs tabular-nums" style={{ color: INK }}>
              {warning.quoteCents ? 'Shipping estimate ' + paymentAmount(warning.quoteCents) + ' · ' : ''}
              Warehouse invoice entry {paymentAmount(warning.totalCents)} · Recorded payments {paymentAmount(warning.paidCents)}
            </div>
            <div className="mt-1 text-xs">Check the original bill in Hub Bills and confirm how much of the bank payment went to this invoice.</div>
          </div>
          <a href={warning.href} target="_blank" rel="noopener noreferrer" className="px-3 py-2 text-xs font-bold" style={{ background: AMBER, color: BG }}>Review payments ↗</a>
        </div>)}
      </section>}
      {view === 'todo' && !subject && reviewPayments && asgReady && <BillEstimateWarnings userId={me} isSuper={isSuper} refresh={activityRefresh}
        canOpenBills={personalAccess.canBills} onOpen={props.onOpen} shippingReview={props.shippingReview} onReviewHandled={props.onReviewHandled} />}
      {errs.map(function (e, ix) { return <div key={ix} role="status" className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#450a0a', color: '#fecaca', border: '1px solid ' + RED }}>{e + (subject ? ' Press Refresh to try again.' : ' Refresh to verify current work before it moves to Resolved.')}</div>; })}
      {showInbound && feed?.inbound?.notice && <p role="status" className="mb-2 text-sm" style={{ color: '#fde68a' }} data-testid="inbound-coverage-notice">{feed.inbound.notice}</p>}
      {showInbound && feed?.inbound?.coverageLine && <div className="mb-3">{fold('details:inbound-coverage', 'Details: which warehouse loads were checked',
        <p className="text-xs" style={{ color: '#d4d4d4', margin: 0 }} data-testid="inbound-coverage-line">{'Trucking bills: ' + feed.inbound.coverageLine}</p>)}</div>}
      {!subject && acc.canInboundMapping && inboundTask && <section className="mb-3" style={{ border: '2px solid ' + INK, background: BG }} data-testid="feed-panel-inbound" aria-label={inboundIntro(inboundTask).title}><InboundCostMappingsPanel userProfile={userProfile}
        from={(inboundTask.receipt?.date || '2026-06-01').slice(0, 4) + '-01-01'} to={new Date().toISOString().slice(0, 10)}
        intro={inboundIntro(inboundTask)} backLabel={BACK_TO_FEED} ordersIntro={PALLET_LINKS_INTRO}
        focusTarget={inboundTask.target} active={!shut} onClose={() => setInboundTask(null)}
        onOpenBill={bill => props.onOpen?.({ kind: 'bill', id: bill.id, bill_number: bill.bill_number || '', section: 'bill_validate' },
          { title: inboundTask.title, todo: 'Review the source bill for this inbound cost mapping.' })}
        onChanged={() => {
          const previous = prevRef.current;
          if (previous?.inbound) {
            const changed = inboundFeedState({ error: 'Mapping evidence changed. Refresh the work feed to verify coverage; nothing was marked resolved.' }, previous.inbound, me);
            const next = buildFeed({ inbound: changed });
            const updated = tally(next.groups.concat(previous.groups.filter(group => !INBOUND_FEED_KEYS.includes(group.key))), changed);
            prevRef.current = updated; setFeed(updated);
            const retained = addResolved(resolvedMem.list, [], updated, ''); resolvedMem.list = retained; setResolved(retained);
          }
          notifyKtcExpensesChanged();
        }} /></section>}
      {/* v55.83-AAA rev4 (Codex HOLD) — the home screen's invoice list failed to load: say so; the last good invoice tasks stay, nothing resolves */}
      {acc.canInvoices && props.invoicesStatus && props.invoicesStatus.ok === false && <div className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#450a0a', color: '#fecaca', border: '1px solid ' + RED }} data-testid="feed-invoices-unavailable">{'⛔ Invoices: unavailable — the invoice list could not be loaded. The invoice tasks shown are from the last good load, and none of them is marked resolved until the list loads again. Reload the page to try again.'}</div>}
      {/* v55.83 (Max 10 Dec) — ✓ Corrected: what the Hub saw when it checked again */}
      {!subject && fx0.notice && <div role="status" className="px-3 py-2 mb-2 text-[12px] font-bold" style={fx0.notice.tone === 'ok' ? { background: '#052e16', color: '#bbf7d0', border: '1px solid ' + GREEN } : fx0.notice.tone === 'info' ? { background: PANEL, color: INK, border: '1px solid #525252' } : fx0.notice.tone === 'bad' ? { background: '#450a0a', color: '#fecaca', border: '1px solid ' + RED } : { background: '#1c1300', color: '#fde68a', border: '1px solid ' + AMBER }} data-testid="feed-corrected-notice">{fx0.notice.text}</div>}
      {fixView.waiting.length > 0 && <div role="status" className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: PANEL, color: INK, border: '1px solid #525252' }} data-testid="feed-corrected-waiting">{fixView.waiting.length + ' Warehouse quote' + (fixView.waiting.length === 1 ? ' was' : 's were') + ' said corrected after the last Warehouse shipping sync (' + fixView.waiting.join(', ') + '). The Hub checks ' + (fixView.waiting.length === 1 ? 'it' : 'them') + ' at the next sync (about every 3 hours).'}</div>}
      {!subject && isSuper && fx0.ready === false && <div role="status" className="px-3 py-2 mb-2 text-[12px] font-bold" style={{ background: '#1c1300', color: '#fde68a', border: '1px solid ' + AMBER }} data-testid="feed-corrected-not-installed">✓ Corrected is not switched on yet — it needs its one-time database step (sql/v55-83-work-feed-corrected.sql in Supabase → SQL Editor). Until then there are no ✓ Corrected buttons, nothing is recorded, and the feed works as before.</div>}
      {/* what happened to the item just opened */}
      {since && since.openedKey && since.unverified && <div className="px-3 py-2 mb-3 flex items-center gap-2 flex-wrap" style={{ background: '#1c1300', border: '1px solid ' + AMBER }} data-testid="feed-back-unverified">
        <span className="px-2 py-0.5 text-[11px] font-extrabold" style={{ background: AMBER, color: '#000000' }}>COULD NOT VERIFY</span>
        <span className="text-[12px] font-bold" style={{ color: INK }}>{since.openedTitle + (since.order ? ': completion could not be confirmed. Check the Order report again.' : ': its list could not be loaded, so the Hub cannot tell whether it is done. It still needs review — it stays in To do until the list loads again.')}</span>
      </div>}
      {since && since.openedKey && !since.unverified && <div className="px-3 py-2 mb-3 flex items-center gap-2 flex-wrap" style={{ background: since.openedStillOpen ? '#1c1300' : '#052e16', border: '1px solid ' + (since.openedStillOpen ? AMBER : GREEN) }} data-testid={since.openedStillOpen ? 'feed-back-still-open' : 'feed-back-resolved'}>
        <span className="px-2 py-0.5 text-[11px] font-extrabold" style={{ background: since.openedStillOpen ? AMBER : GREEN, color: '#000000' }}>{since.openedStillOpen ? 'STILL OPEN' : '✓ RESOLVED'}</span>
        <span className="text-[12px] font-bold" style={{ color: INK }}>{since.openedStillOpen ? since.openedTitle + ' still needs something — its group is open below and the item is marked. Press ▸ How to fix for the steps.' : since.openedTitle + ' is done and moved to Resolved.'}</span>
      </div>}

      {(view === 'todo' || view === 'pay' || view === 'backfill') && <div>
        {view === 'backfill' && <p className="text-sm mb-3" style={{ color: SUB }}>Loads received before 1 June 2026 whose goods have shipped and that still have no trucking bill linked. Kept apart from daily work.</p>}
        {view === 'pay' && <div className="text-[12px] mb-2" style={{ color: SUB }}>Validated bills that are due within 7 days or already late and are not on any wire yet. Kept apart from your main feed — open this group when you are planning payments.</div>}
        {!feed && busy && <div className="text-[13px] py-4" style={{ color: SUB }}>Loading work feed…</div>}
        {feed && view === 'pay' && !payN && !errs.length && <div className="px-4 py-6 text-center" style={{ background: PANEL, border: '1px solid ' + LINE }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: GREEN }}>✓ No unpaid bills due</div>
          <div className="text-[12px] mt-1" style={{ color: SUB }}>Every validated bill due within 7 days is already on a wire.</div></div>}
        {feed && view === 'todo' && !total && !paymentWarnings.length && ownedHere.length > 0 && !errs.length && !feed.inbound?.notice && !orders?.loading && !orders?.error && <div className="px-4 py-6 text-center" style={{ background: PANEL, border: '1px solid ' + LINE }}>
          <div style={{ fontSize: 15, fontWeight: 900, color: GREEN }}>{subject ? 'No open work in this view' : '✓ You are all caught up'}</div>
          <div className="text-[12px] mt-1" style={{ color: SUB }}>{subject ? 'Nothing is open in this person’s own work that you may see.' : 'Nothing is waiting in the work assigned to you.'}</div></div>}
        {/* 9 Dec: every group here is the person's own, so "mine first" separates nothing — high priority, then anything stuck, then the rest */}
        {feed && sortFeedGroups(feed.groups.filter(function (g) { return (g.lane || 'main') === lane; }), {}).map(function (g) {
          var own = ownerLine(asg, g.key, me);
          const canExpand = (subject || g.key === SHIPPING_QUOTE_TASK || g.key === INVOICE_WHO_PAYS_TASK || INBOUND_FEED_KEYS.includes(g.key) || orderFeedKey(g.key)) && g.items.length > 15;
          const allItems = canExpand && expandedGroups[g.key];
          // Every group starts as ONE closed heading (Max 5 Dec). The group holding the item just returned to (Still open / Needs review)
          // opens by itself, so the mark the banner points at is on screen.
          const returnedHere = !!(since && since.openedKey && (since.openedStillOpen || since.unverified) && g.items.some(function (x) { return x.key === since.openedKey; }));
          const isOpen = !!openMem.groups[g.key] || returnedHere;
          const tone = groupTone(g);
          const toneColor = tone.tone === 'stuck' ? RED : tone.tone === 'waiting' ? AMBER : '#525252';
          const help = groupSteps(g);
          const owner = ownerWords(own);
          return <section key={g.key} className="mb-2" aria-labelledby={'work-feed-heading-' + g.key} data-feed-group={g.key}>
            <h3 id={'work-feed-heading-' + g.key} style={{ margin: 0 }}>
              <button type="button" onClick={function () { toggleGroup(g.key); }} aria-expanded={isOpen} data-feed-group-toggle={g.key}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left"
                style={Object.assign({ background: isOpen ? '#111111' : PANEL, border: '1px solid ' + (isOpen ? '#525252' : LINE), borderLeft: '4px solid ' + toneColor, color: INK, cursor: 'pointer' }, sq)}>
                <span aria-hidden="true" style={{ fontSize: 14, width: 14, display: 'inline-block' }}>{isOpen ? '▾' : '▸'}</span>
                <span className="px-2 py-0.5 text-[11px] font-extrabold tracking-wide" style={tone.tone === 'stuck' ? { background: RED, color: '#ffffff' } : tone.tone === 'waiting' ? { background: AMBER, color: '#000000' } : { background: '#262626', color: INK }} data-testid="feed-group-status">{tone.label}</span>
                <span className="min-w-0 break-words text-[15px] font-extrabold leading-tight">{g.title}</span>
                <span className="min-w-8 px-2 py-0.5 text-center text-[13px] font-extrabold tabular-nums" style={{ background: INK, color: '#000000' }}>{g.items.length}</span>
                {g.area && <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: SUB }}>{g.area}</span>}
                <span className="flex-1" />
                {mine[g.key] && <span className="px-2 py-0.5 text-[11px] font-extrabold tracking-wide" style={{ background: mine[g.key] === 'primary' ? '#dbeafe' : '#fde68a', color: '#111827' }} data-testid="feed-group-mine">{mine[g.key] === 'entered' ? (subject ? 'BILLS THEY ENTERED' : 'BILLS YOU ENTERED') : subject ? (mine[g.key] === 'primary' ? 'PRIMARY' : 'BACKUP') : mine[g.key] === 'primary' ? 'YOURS' : 'YOU ARE BACKUP'}</span>}
                {g.stale && <span className="px-2 py-0.5 text-[11px] font-extrabold" style={{ background: AMBER, color: '#000000' }} data-testid="feed-group-stale">NOT REFRESHED — last good list</span>}
                {owner && <span className="break-words text-[12px] font-semibold" style={{ color: '#d4d4d4' }} data-testid="feed-group-owner">{owner}</span>}
              </button>
            </h3>
            <p className="px-3 pt-1 pb-1 text-[12px] leading-snug" style={{ color: '#d4d4d4', margin: 0 }} data-testid="feed-group-plain">{groupPlain(g.key)}</p>
            {isOpen && <div className="pb-2 pl-3" data-testid="feed-group-body">
              {g.key === SHIPPING_QUOTE_TASK && <p className="mb-1 text-[12px]" style={{ color: SUB }}>Changes appear after the next Warehouse shipping sync.</p>}
              <div className="mb-2">{fold('group:' + g.key, 'How to fix (same for every item here)', <>
                <div style={Object.assign({}, LABEL, { color: '#fcd34d', marginBottom: 2 })}>How to resolve</div>
                {stepList(help.steps)}
                {!help.shared && <p className="mt-1 text-[11px]" style={{ color: SUB, margin: 0 }}>Some items need slightly different steps: their own How to fix says so.</p>}
              </>)}</div>
              {(allItems ? g.items : g.items.slice(0, 15)).map(function (x) {
                var opened = since && since.openedKey === x.key && (since.openedStillOpen || since.unverified);
                var edge = x.stuck ? RED : opened || x.corrected ? AMBER : '#525252';
                const fact = rowFact(x);
                const own1 = itemHelp(x, help);
                const intro = x.entry ? costEntryIntro(x) : null;
                return <div key={x.key} className="mb-1" style={{ background: opened ? '#140e00' : PANEL, border: '1px solid ' + (opened ? AMBER : LINE), borderLeft: '4px solid ' + edge }} data-feed-item={x.key}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    {x.stuck && <span className="px-1.5 py-0.5" style={{ fontSize: 10, fontWeight: 900, background: RED, color: '#ffffff' }}>STUCK</span>}
                    {opened && <span className="px-1.5 py-0.5" style={{ fontSize: 10, fontWeight: 900, background: AMBER, color: '#000000' }}>{since.unverified ? 'NEEDS REVIEW' : 'STILL OPEN'}</span>}
                    <span style={{ flex: '1 1 280px', minWidth: 0, fontSize: 13, fontWeight: 700, color: INK, lineHeight: 1.35 }} data-feed-fact={x.key}>{fact.text}</span>
                    <span style={{ fontSize: 11, color: SUB }}>{x.chip ? x.chip : (x.age == null ? '' : x.age === 0 ? 'since today' : 'waiting ' + x.age + ' day' + (x.age === 1 ? '' : 's'))}</span>
                    {x.amount && <span className="tabular-nums" style={{ fontSize: 14, fontWeight: 900, color: INK }}>{x.amount}</span>}
                    {!subject && x.target?.kind === 'warehouse_quote' && <a href={x.target.href} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 text-[12px] font-extrabold" style={{ background: INK, color: BG }}>Open release ↗</a>}
                    {!subject && x.fix?.kind === 'nextrade' && x.fix.href && <a href={x.fix.href} target="_blank" rel="noopener noreferrer" data-feed-fix={x.key} title="Opens the order in Nextrade (new tab) at this section — click the section heading to open it" className="px-3 py-1.5 text-[12px] font-extrabold" style={{ background: INK, color: '#000000', border: '1px solid ' + INK, whiteSpace: 'nowrap' }}>{'Fix in Nextrade → ' + x.fix.label + ' ↗'}</a>}
                    {!subject && x.fix?.kind === 'invoice' && <button type="button" onClick={function () { openInvoiceFix(x); }} data-feed-fix={x.key} title="Opens this invoice in the invoice editor" className="px-3 py-1.5 text-[12px] font-extrabold" style={Object.assign({ background: INK, color: '#000000', border: '1px solid ' + INK, whiteSpace: 'nowrap' }, sq)}>Open the invoice →</button>}
                    {!subject && x.target?.kind !== 'warehouse_quote' && <button onClick={function () { openIt(x); }} disabled={x.target?.kind === 'inbound_cost_mapping' && (!!inboundTask || x.stale || !acc.canInboundMapping)} title={x.entry ? 'Open entry form here' : x.fix ? 'Open the Hub’s Order report on this release (the full list of what is missing)' : 'Open the source records for this task'} className="px-3 py-1.5 text-[12px] font-extrabold" style={Object.assign(x.fix ? { background: 'transparent', color: INK, border: '1px solid #525252', whiteSpace: 'nowrap' } : { background: INK, color: '#000000', border: '1px solid ' + INK, whiteSpace: 'nowrap' }, sq)}>{x.target?.kind === 'inbound_cost_mapping' ? 'Review cost mapping' : x.entry ? 'Enter ' + (x.entry.kind === 'unit' ? 'unit' : x.entry.kind === 'release_split' ? 'weights' : 'cost') : x.fix ? 'Order report →' : 'Go resolve →'}</button>}
                    {!subject && fx0.ready === true && <button type="button" onClick={function () { sayCorrected(x); }} disabled={!!fx0.saying} data-feed-corrected={x.key} title="Press after you fixed it. The Hub checks again at once: fixed → Resolved; not fixed → it stays, marked." className="px-3 py-1.5 text-[12px] font-extrabold" style={Object.assign({ background: 'transparent', color: '#86efac', border: '1px solid ' + GREEN, whiteSpace: 'nowrap' }, sq)}>{fx0.saying === x.key ? 'Saving…' : '✓ Corrected'}</button>}
                  </div>
                  {x.corrected && x.corrected.state === 'unverified' && <p className="px-3 pb-1 text-[12px] font-bold" style={{ color: '#fde68a', margin: 0 }} data-feed-unverified={x.key}><span className="px-1.5 py-0.5 mr-2" style={{ fontSize: 10, fontWeight: 900, background: AMBER, color: '#000000' }}>NOT YET VERIFIED</span>{x.corrected.words.charAt(0).toUpperCase() + x.corrected.words.slice(1) + ' — the last refresh of this list failed, so the Hub has not checked it again yet. Press ↻ Refresh in a moment.'}</p>}
                  {x.corrected && x.corrected.state !== 'unverified' && <p className="px-3 pb-1 text-[12px] font-bold" style={{ color: '#fde68a', margin: 0 }} data-feed-still-open={x.key}><span className="px-1.5 py-0.5 mr-2" style={{ fontSize: 10, fontWeight: 900, background: AMBER, color: '#000000' }}>STILL NOT FIXED</span>{x.corrected.words.charAt(0).toUpperCase() + x.corrected.words.slice(1) + ' — the Hub checked again and still sees the problem.'}</p>}
                  {x.stale && <p role="status" className="px-3 pb-1 text-xs" style={{ color: '#fde68a', margin: 0 }}>Coverage not reverified. This item has not been resolved.</p>}
                  {own1 && <div className="px-3 pb-2">{fold('item:' + x.key, 'How to fix', <>
                    {own1.explanation && <p className="text-[12px]" style={{ color: INK, lineHeight: 1.45, margin: 0 }}>{own1.explanation}</p>}
                    {own1.steps.length > 0 && <div className={own1.explanation ? 'mt-2' : ''}>
                      <div style={Object.assign({}, LABEL, { color: '#fcd34d', marginBottom: 2 })}>How to resolve</div>
                      {stepList(own1.steps)}
                    </div>}
                  </>)}</div>}
                  {acc.canCosts && x.entry && costTask === x.key && <section className="mx-3 mb-3" style={{ border: '2px solid ' + INK, background: BG }} data-testid="feed-panel-cost-entry" aria-label={intro.title}>
                    <div className="flex flex-wrap items-start gap-3 px-3 py-2" style={{ borderBottom: '1px solid ' + LINE }}>
                      <button type="button" onClick={() => setCostTask(null)} data-testid="feed-panel-back" className="px-3 py-1.5 text-[12px] font-extrabold" style={Object.assign({ background: INK, color: '#000000', border: '1px solid ' + INK, whiteSpace: 'nowrap' }, sq)}>{'← ' + BACK_TO_FEED}</button>
                      <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                        <div style={{ fontSize: 15, fontWeight: 900, color: INK }}>{intro.title}</div>
                        <p className="mt-0.5 text-[12px]" style={{ color: '#d4d4d4', margin: 0 }}>{intro.text}</p>
                      </div>
                    </div>
                    <div className="p-3"><CostEntryForm key={x.key} task={x} userId={me} onCancel={() => setCostTask(null)} onSaved={() => { setCostTask(null); load(feed); }} /></div>
                  </section>}
                </div>;
              })}
              {canExpand && <button type="button" aria-expanded={!!allItems}
                className="px-3 py-2 text-[12px] font-bold" style={btnGhost}
                onClick={() => setExpandedGroups(groups => ({ ...groups, [g.key]: !allItems }))}>
                {allItems ? 'Show first 15' : 'Show all ' + g.items.length + ' items'}
              </button>}
              {!subject && !canExpand && g.key !== SHIPPING_QUOTE_TASK && g.items.length > 15 && <div className="px-3 py-2 text-[12px] font-bold" style={{ color: SUB }}>{'+ ' + (g.items.length - 15) + ' more of these — resolve the ones above and the next ones move up.'}</div>}
            </div>}
          </section>;
        })}
      </div>}

      {view === 'resolved' && <div>
        {!resolved.length && <div className="px-4 py-6 text-center" style={{ background: PANEL, border: '1px solid ' + LINE }}>
          <div style={{ fontSize: 14, fontWeight: 900, color: INK }}>Nothing resolved yet</div>
          <div className="text-[12px] mt-1" style={{ color: SUB }}>When you resolve an item it moves here. This list covers this visit (it starts empty when the Hub is reopened).</div></div>}
        {resolved.map(function (r) {
          return <div key={'r' + r.key} className="mb-2 px-3 py-2 flex items-center gap-3 flex-wrap" style={{ background: PANEL, border: '1px solid ' + LINE, borderLeft: '4px solid ' + GREEN }}>
            <span className="px-1.5 py-0.5" style={{ fontSize: 10, fontWeight: 900, background: GREEN, color: '#000000' }}>✓ RESOLVED</span>
            <div style={{ flex: '1 1 300px', minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: INK }}>{r.title}</div>
              <div style={{ fontSize: 11, color: SUB }}>{(r.area ? r.area + ' · ' : '') + r.groupTitle + (r.issue ? ' · was: ' + r.issue : '')}</div>
              {correctedMem.confirmed[r.key] && <div style={{ fontSize: 11, color: '#86efac', fontWeight: 700 }} data-feed-confirmed={r.key}>{'✓ ' + (function (w) { return w.charAt(0).toUpperCase() + w.slice(1); })(correctedBy(correctedMem.confirmed[r.key], me)) + ' — the Hub checked again and confirmed it is fixed.'}</div>}
            </div>
            {r.at && <span className="tabular-nums" style={{ fontSize: 11, color: SUB }}>{r.at}</span>}
          </div>;
        })}
      </div>}
    </div>}
  </div>;
}

// v55.83-AAA rev3 (Codex AAA-02) — the page says whether its invoice list loaded: { ok: true|false, n }. No status yet = not known yet.
export function invoicesReady(st) { return !!(st && st.ok === true); }
// what the feed needs to notice: each invoice with money waiting for bank confirmation, and its amount (not just how many invoices)
export function invoiceSignature(invoices, st) {
  var parts = []; (invoices || []).forEach(function (v) { if (v && v.id && Number(v.total_pending_bank || 0) > 0) { parts.push(v.id + ':' + Number(v.total_pending_bank)); } });
  return (st && st.ok === true ? 'ok' : st && st.ok === false ? 'failed' : 'unknown') + '|' + (st && st.n || 0) + '|' + parts.sort().join(',');
}
// v55.83-AAH — assignments in the feed. They only LABEL and ORDER what the person's switches already show; they never add a task.
export function myAssignments(asg, me) {
  var out = {}; if (!asg || !asg.tasks || !me) { return out; }
  Object.keys(asg.tasks).forEach(function (k) { var a = asg.tasks[k] || {}; if (a.primary === me) { out[k] = 'primary'; } else if (a.backup === me) { out[k] = 'backup'; } });
  return out;
}
// Max 9 Dec — only my own work. From what the switches open (acc) keep only what the person's own tasks need, so the lists behind
// other people's work are not even asked for. perms stay as they are (one list builds several tasks; the feed drops the groups that
// are not the person's). mine = myAssignments(): { taskKey: 'primary' | 'backup' }.
var WAITING_TASKS = ['bill_flags', 'bill_validate', BILL_FILE_TASK, 'bill_ready', 'wire_fix', 'transfer_unused', 'wire_sign', 'wire_send', 'wire_bank', 'wire_proof'];
export function mineOnlyAccess(acc, mine) {
  var a = acc || {}; var m = mine || {};
  function own(keys) { return keys.some(function (k) { return !!m[k] && m[k] !== 'entered'; }); } // 'entered' (AJH) has its own small question
  var waiting = own(WAITING_TASKS);
  var out = Object.assign({}, a, {
    perms: a.perms || {}, canBills: !!a.canBills && waiting, canWires: !!a.canWires && own(WAITING_TASKS.filter(function (k) { return k !== BILL_FILE_TASK; })),
    canInvoices: !!a.canInvoices && !!m.invoice_bank, canCosts: !!a.canCosts && own(COST_FEED_KEYS),
    canShipping: !!a.canShipping && !!m[SHIPPING_QUOTE_TASK], canInbound: !!a.canInbound && own(INBOUND_FEED_KEYS),
    canInboundMapping: !!a.canInboundMapping && own(INBOUND_FEED_KEYS),
    canWhoPays: !!a.canWhoPays && !!m[INVOICE_WHO_PAYS_TASK], askFiles: m[BILL_FILE_TASK] === 'entered',
    orderKeys: (a.orderKeys || []).filter(function (k) { return !!m[k]; })
  });
  out.any = out.canBills || out.canWires || out.canInvoices || out.canCosts || out.canShipping || out.canInbound || out.canWhoPays || out.askFiles || out.orderKeys.length > 0;
  return out;
}
// live task types with no main person and no backup (names only): with "only my own work" nobody's feed shows them
// (AJH: bills with no file are then on the feed of whoever entered them, so that one is never "nobody's")
export function noOwnerTasks(asg) {
  var t = (asg && asg.tasks) || {};
  return FEED_TASKS.filter(function (task) { var a = t[task.key]; return task.live && task.key !== BILL_FILE_TASK && !(a && (a.primary || a.backup)); });
}
// which task types this person's feed can show today (the same switches as feedAccess)
export function feedShowsTask(acc, key) {
  var p = (acc && acc.perms) || {};
  if (key === 'bill_flags' || key === 'bill_validate' || key === BILL_FILE_TASK) { return !!p.bills; }
  if (key === 'bill_ready' || key === 'wire_fix' || key === 'transfer_unused') { return !!p.prepare; }
  if (key === 'wire_sign') { return !!p.signoff; }
  if (key === 'wire_send' || key === 'wire_bank' || key === 'wire_proof') { return !!p.send; }
  if (key === 'invoice_bank') { return !!(acc && acc.canInvoices); }
  if (key === SHIPPING_QUOTE_TASK) { return !!acc?.canShipping; }
  if (key === INVOICE_WHO_PAYS_TASK) { return !!acc?.canWhoPays; }
  if (orderFeedKey(key)) { return !!acc?.orderKeys?.includes(key); }
  if (INBOUND_FEED_KEYS.includes(key)) { return !!acc?.canInbound; }
  if (COST_FEED_KEYS.includes(key)) { return !!acc?.canCosts; }
  return false; // a task whose feed items are not built yet
}
export function ownerLine(asg, key, me) {
  var a = asg && asg.tasks ? asg.tasks[key] : null; var nm = (asg && asg.names) || {};
  if (!a || (!a.primary && !a.backup)) { return asg && asg.tasks ? 'Owner: not assigned' : ''; }
  function who(id) { return id === me ? 'you' : (nm[id] || 'someone'); }
  return 'Owner: ' + (a.primary ? who(a.primary) : 'not assigned') + (a.backup ? ' · backup: ' + who(a.backup) : '');
}
// the person's own tasks first (owner, then backup), the rest in their usual order
export function sortMineFirst(groups, mine) {
  function rank(g) { return g.priority === 'high' ? -1 : mine[g.key] === 'primary' ? 0 : mine[g.key] === 'backup' ? 1 : 2; }
  return (groups || []).map(function (g, i) { return { g: g, i: i }; }).sort(function (a, b) { return rank(a.g) - rank(b.g) || a.i - b.i; }).map(function (x) { return x.g; });
}
// Work feed tidy-up (Max 5 Dec): the order of the closed headings = sortMineFirst (high-priority and the person's own groups first),
// then the groups with anything stuck, then the rest, each block in its usual order.
export function sortFeedGroups(groups, mine) {
  var m = mine || {};
  function tier(g) { return g.priority === 'high' || m[g.key] ? 0 : (g.items || []).some(function (x) { return x && x.stuck; }) ? 1 : 2; }
  return sortMineFirst(groups, m).map(function (g, i) { return { g: g, i: i }; }).sort(function (a, b) { return tier(a.g) - tier(b.g) || a.i - b.i; }).map(function (x) { return x.g; });
}
// v55.83-AAG (Codex AAA-03) — the invoice tasks after a failed reload: the page's retained list when it has tasks, else the last good copy
// (on screen, or taken when the person left the feed). Marked stale: shown, never compared, never resolved.
export function keepLastGoodInvoices(f, lastGood) {
  var have = (f.groups || []).filter(function (g) { return g.key === 'invoice_bank'; })[0];
  var copy = have || (lastGood ? (lastGood.groups || []).filter(function (g) { return g.key === 'invoice_bank'; })[0] : null);
  var others = (f.groups || []).filter(function (g) { return g.key !== 'invoice_bank'; });
  return tally(copy ? others.concat([Object.assign({}, copy, { stale: true })]) : others, f.inbound);
}
// v55.83-AAG (Codex AAA-03) — what Back says about the item the person opened. Only when that item's OWN list loaded can it say Resolved /
// Still open; otherwise: could not verify, still needs review.
export function backVerdict(openedKey, openedTitle, f, ok) {
  var isInvoice = String(openedKey || '').indexOf('invoice_bank:') === 0;
  var isCost = COST_FEED_KEYS.some(function (key) { return String(openedKey || '').startsWith(key + ':'); });
  var isPayerTask = String(openedKey || '').startsWith(INVOICE_WHO_PAYS_TASK + ':');
  var sourceOk = !!(isPayerTask ? ok?.whoPaysOk : isInvoice ? ok?.invoicesOk : isCost ? ok?.costsOk : ok?.othersOk);
  if (!sourceOk) { return { openedKey: openedKey, openedTitle: openedTitle || '', unverified: true, openedStillOpen: false }; }
  var there = false; ((f && f.groups) || []).forEach(function (g) { g.items.forEach(function (x) { if (x.key === openedKey) { there = true; } }); });
  return { openedKey: openedKey, openedTitle: openedTitle || '', unverified: false, openedStillOpen: there };
}
export function dropGroup(f, key) { return f ? tally(f.groups.filter(function (g) { return g.key !== key; }), f.inbound) : f; }
export function onlyGroup(f, key) { return f ? tally(f.groups.filter(function (g) { return g.key === key; }), f.inbound) : f; }

// Replace only the invoices group (the home screen's invoices load separately from the feed's own requests)
export function mergeInvoices(f0, invoices) {
  if (!f0) { return f0; }
  var fresh = buildFeed({ waiting: null, invoices: invoices || [] });
  return tally(f0.groups.filter(function (g) { return g.key !== 'invoice_bank'; }).concat(fresh.groups), f0.inbound);
}
