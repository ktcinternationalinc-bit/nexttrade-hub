// v55.83-AIJ — who gets which automatic alert, server side: reading the saved rules, checking who may be on a list, saving a change,
// and the one check that the caller is the owner. Server only. The rules themselves are in alert-rules.js.
// Nothing here can stop work or an alert: what cannot be read means "as it goes today". Every read is small (one line per alert).
// SWC-safe: var + string concatenation only.
import { OWNER_TABLE, RULES_TABLE, RULES_NOW, RULE_COLS, ALERT_ROWS, startRule, alertRow, alertIsOn, idList, isPersonId, ruleOf, whoGets, checkChange, nextLine, changeWords } from './alert-rules';
import { loadUserPermissions, userHasPermission } from './server-permissions';
import { ASSIGNMENTS_KEY, cleanAssignments } from './work-feed-tasks';
import { egyptAllowedCtx } from './egypt-access';

async function ask(q) { try { var r = await q; return r || { error: { message: 'no answer' } }; } catch (e) { return { error: e || { message: 'error' } }; } }
// the tables of sql/v55-83-AIJ-alert-rules.sql are not there yet
export function rulesMissing(error) {
  var code = String((error && error.code) || ''); var msg = String((error && error.message) || '');
  return code === '42P01' || code === 'PGRST205' || /hub_(owner|alert_)/.test(msg) && /does not exist|could not find|schema cache/i.test(msg);
}

// THE CHECK. Is this verified person the owner, whose own sign-in opens "Alerts & messages"? Asked on every call. Both must be true
// at this moment: the person is an active super admin, and is the one person named in hub_owner. There are more super admins than
// one, so the role alone opens nothing. Anything that cannot be read, or is not there yet, is a "no".
export async function ownerCheck(db, userId) {
  if (!db || !isPersonId(userId)) { return { ok: false, why: 'not_owner' }; }
  var both = await Promise.all([
    ask(db.from(OWNER_TABLE).select('person_id').limit(2)),
    ask(db.from('users').select('id, name, role, active').eq('id', userId).limit(1)),
  ]);
  if (both[0].error) { return { ok: false, why: rulesMissing(both[0].error) ? 'not_ready' : 'read' }; }
  if (both[1].error) { return { ok: false, why: 'read' }; }
  var named = both[0].data || []; var me = (both[1].data || [])[0];
  if (named.length !== 1 || !me || me.id !== userId || me.active === false || me.role !== 'super_admin') { return { ok: false, why: 'not_owner' }; }
  if (String(named[0].person_id || '').toLowerCase() !== String(userId).toLowerCase()) { return { ok: false, why: 'not_owner' }; }
  return { ok: true, why: '' };
}
// the owner's id for the server's own use (a new alert whose list has nobody left goes to the owner), or ''
export async function ownerId(db) {
  var r = await ask(db.from(OWNER_TABLE).select('person_id').limit(2));
  var rows = (r && !r.error && r.data) || [];
  return rows.length === 1 && isPersonId(rows[0].person_id) ? String(rows[0].person_id).toLowerCase() : '';
}

// The saved rule of one alert: { known, rule }. known false = it could not be read (or the table is not there): as today.
export async function readRule(db, kind) {
  var r = await ask(db.from(RULES_NOW).select(RULE_COLS).eq('kind', kind).limit(1));
  if (r.error || !Array.isArray(r.data)) { return { known: false, rule: null }; }
  var row = r.data[0];
  return { known: true, rule: row && row.kind === kind ? ruleOf(row) : null };
}
// Every saved rule: { known, missing, rules: { kind: rule } }.
export async function readRules(db) {
  var r = await ask(db.from(RULES_NOW).select(RULE_COLS).limit(50));
  if (r.error || !Array.isArray(r.data)) { return { known: false, missing: rulesMissing(r.error), rules: {} }; }
  var out = {};
  r.data.forEach(function (row) { var x = ruleOf(row); if (x) { out[x.kind] = x; } });
  return { known: true, missing: false, rules: out };
}

// Can this person get this alert at all? The same switches the record itself asks for, so an alert never leads to a closed door.
export var OUTSIDE = ['accountant', 'client', 'customer', 'vendor'];
export function canGet(needs, ctx) {
  if (!ctx || !ctx.role || OUTSIDE.indexOf(ctx.role) !== -1) { return false; }
  if (ctx.readError && ctx.isSuperAdmin !== true) { return false; }
  if (needs === 'sign') { return userHasPermission(ctx, 'accounting.clickbooks.access') && userHasPermission(ctx, 'wires.signoff'); } // the rule of record-alerts-server wireSigners
  if (needs === 'invoice') { return userHasPermission(ctx, 'invoices.view'); }                                                         // the door of Ask Max
  if (needs === 'bills') { return userHasPermission(ctx, 'accounting.view') && userHasPermission(ctx, 'bills.manage'); }               // the door of "validate a bill"
  if (needs === 'ticket') { return ctx.isSuperAdmin === true || !(ctx.deny && ctx.deny.Tickets === true); }
  if (needs === 'egypt') { return egyptAllowedCtx(ctx); }                                                                              // v55.83-AKZ: the Egypt Treasury switch
  if (needs === 'work') { return true; }                                                                                               // a task of Tasks and rules: anybody on the team
  if (needs === 'orders') { return userHasPermission(ctx, 'accounting.view') && userHasPermission(ctx, 'orders.monitor'); } // the door of the Order Monitor ("Orders: Manage" alone does not open it)
  return false;
}
// Which of these people can get this alert now: { id: true }, or null when that could not be read.
export async function mayGet(db, kind, ids) { var row = alertRow(kind); return row ? mayHave(db, row.needs, ids) : null; }
// v55.83-AIP — the same for the owner's own alerts: needs = what the alert opens (see canGet).
export async function mayHave(db, needs, ids) {
  var list = idList(ids);
  if (!list.length) { return {}; }
  var u = await ask(db.from('users').select('id, active').in('id', list).limit(100));
  if (u.error || !Array.isArray(u.data)) { return null; }
  var active = u.data.filter(function (x) { return x && x.id && x.active === true; }).map(function (x) { return x.id; });
  var ctxs = await Promise.all(active.map(function (id) { return loadUserPermissions(db, id).then(function (c) { return { id: id, ctx: c }; }, function () { return { id: id, ctx: null }; }); }));
  if (ctxs.some(function (x) { return !x.ctx || (x.ctx.readError && x.ctx.isSuperAdmin !== true); })) { return null; }
  var out = {};
  ctxs.forEach(function (x) { if (canGet(needs, x.ctx)) { out[x.id] = true; } });
  return out;
}

// WHO GETS THIS ALERT NOW. today = the people the Hub picks by itself (exactly who it goes to without this screen).
// f = { may: [ids who can get it] when the caller already knows, skip: [ids that never get this one] }.
// Answers { on, people, from } and never throws: anything that goes wrong = today's people.
export async function alertPeople(db, kind, today, f) {
  var base = (today || []).filter(function (id) { return !!id; });
  try {
    var x = f || {};
    var got = await readRule(db, kind);
    if (!got.known || !got.rule || got.rule.on !== true || got.rule.people === null) { return whoGets(kind, got.rule, base, {}); }
    var may = null;
    if (Array.isArray(x.may)) { may = {}; x.may.forEach(function (id) { may[id] = true; }); } else { may = await mayGet(db, kind, got.rule.people); }
    return whoGets(kind, got.rule, base, { may: may, skip: x.skip || [] });
  } catch (e) { return { on: true, people: base, from: 'today' }; }
}

// The names added to a ticket alert: { on, people }. The people on the ticket get it anyway; these are the others.
// A private or a confidential ticket is only for the people on it: nobody is added to those.
export async function ticketCopies(db, kind, ticket, actorId, own) {
  try {
    var t = ticket || {};
    var got = await alertPeople(db, kind, own || [], { skip: [actorId] });
    if (!got.on) { return { on: false, people: [] }; }
    if (t.is_private === true || t.is_confidential === true) { return { on: true, people: [] }; }
    return { on: true, people: got.people.filter(function (id) { return (own || []).indexOf(id) === -1; }) };
  } catch (e) { return { on: true, people: [] }; }
}

// ── The screen's first box.
// Everybody active with what they can be put on: { ok, people: [{ id, name, can: { sign, invoice, bills, ticket } }] } (names sorted).
export async function teamWithRights(db) {
  var u = await ask(db.from('users').select('id, name, role, active').limit(500));
  if (u.error || !Array.isArray(u.data)) { return { ok: false, people: [], all: {} }; }
  var all = {}; u.data.forEach(function (x) { if (x && x.id) { all[x.id] = { name: String(x.name || '').trim() || 'No name', active: x.active !== false, role: x.role }; } });
  var active = u.data.filter(function (x) { return x && x.id && x.active === true && OUTSIDE.indexOf(x.role) === -1; }).slice(0, 100);
  var ctxs = await Promise.all(active.map(function (x) { return loadUserPermissions(db, x.id).then(function (c) { return c; }, function () { return null; }); }));
  if (ctxs.some(function (c) { return !c || (c.readError && c.isSuperAdmin !== true); })) { return { ok: false, people: [], all: all }; }
  var people = active.map(function (x, i) {
    return { id: x.id, name: all[x.id].name, can: { sign: canGet('sign', ctxs[i]), invoice: canGet('invoice', ctxs[i]), bills: canGet('bills', ctxs[i]), ticket: canGet('ticket', ctxs[i]), work: canGet('work', ctxs[i]), egypt: canGet('egypt', ctxs[i]), orders: canGet('orders', ctxs[i]) }, top: x.role === 'super_admin' };
  });
  people.sort(function (a, b) { return a.name.localeCompare(b.name); });
  return { ok: true, people: people, all: all };
}
function mayMap(team, needs) { var m = {}; team.people.forEach(function (p) { if (p.can[needs]) { m[p.id] = true; } }); return m; }
// v55.83-AKZ — whose job is what: the main person of each task in Work assignments (Home → work feed). { task: person id }, or null = not known.
export async function assignedJobs(db) {
  var r = await ask(db.from('app_settings').select('*').eq('key', ASSIGNMENTS_KEY).limit(1));
  if (r.error || !Array.isArray(r.data)) { return null; }
  var row = r.data[0] || {}; var saved = row.value;
  if (!saved && row.setting_value) { try { saved = JSON.parse(row.setting_value); } catch (e) { return null; } }
  var tasks = cleanAssignments(saved); var out = {};
  Object.keys(tasks).forEach(function (k) { if (tasks[k].primary) { out[k] = tasks[k].primary.toLowerCase(); } });
  return out;
}
// the people the Hub picks by itself for a 'list' alert (what the row shows while nothing is saved)
function todayFor(team, row, jobs) {
  if (row.job) { var who = jobs && jobs[row.job]; return who && mayMap(team, row.needs)[who] ? [who] : []; }
  if (row.kind === 'wire_sign_1' || row.kind === 'wire_sign_2') { return Object.keys(mayMap(team, 'sign')); }
  if (row.kind === 'preload_ask') { return team.people.filter(function (p) { return p.top; }).map(function (p) { return p.id; }); }
  return [];
}
export async function rulesView(db) {
  var both = await Promise.all([teamWithRights(db), readRules(db), assignedJobs(db)]);
  var team = both[0]; var saved = both[1]; var jobs = both[2];
  if (!team.ok || !saved.known) { return { ok: false, why: saved.missing ? 'not_ready' : 'read' }; }
  var gone = {}; // names of people on a list who are not among the ones who can be picked any more
  var rows = ALERT_ROWS.map(function (row) {
    var rule = saved.rules[row.kind] || null;
    var may = mayMap(team, row.needs);
    var chosen = rule && rule.people !== null ? rule.people : null;
    var starts = rule ? null : startRule(row.kind, saved.rules); // v55.83-AJG
    var next = rule ? rule.next : starts ? starts.next : [];
    (chosen || []).concat(next).forEach(function (id) { if (!team.people.some(function (p) { return p.id === id; })) { gone[id] = (team.all[id] && team.all[id].name) || 'Somebody who left'; } });
    var left = chosen ? chosen.filter(function (id) { return may[id]; }) : null;
    var warn = '';
    if (row.mode === 'list' && chosen && !left.length) { warn = row.kind === 'bill_check' ? 'nobody_owner' : 'nobody_today'; }
    else if (row.job && !chosen && !todayFor(team, row, jobs).length) { warn = jobs ? 'no_job' : 'job_unread'; } // v55.83-AKZ: nobody gets it
    else if (row.mode === 'list' && row.kind === 'wire_sign_2' && left && left.length === 1) { warn = 'one_signer'; }
    return { kind: row.kind, on: alertIsOn(row.kind, rule), saved: !!rule, id: rule ? rule.id : 0, people: chosen, today: todayFor(team, row, jobs), next: next,
      cannot: (chosen || []).concat(next).filter(function (id, i, a) { return !may[id] && a.indexOf(id) === i; }), may: Object.keys(may), warn: warn,
      changed_at: rule ? rule.changed_at : null, changed_by: rule ? rule.changed_by : null };
  });
  var names = {}; Object.keys(team.all).forEach(function (id) { names[id] = team.all[id].name; });
  return { ok: true, rows: rows, people: team.people.map(function (p) { return { id: p.id, name: p.name, top: p.top }; }), gone: gone, names: names };
}

// Save one change of one row. change = { kind, on, people, next, was } — was = the id of the rule the screen shows (0 = none saved).
// Two windows cannot both win: the second one is told to look again. Answers { ok, error, stale } or { ok, id }.
export async function saveRule(db, me, change, nowMs) {
  var c = change || {};
  var row = alertRow(c.kind);
  var first = checkChange(c, null); // the shape first: no reading at all for something that makes no sense
  if (!row || !first.ok) { return { ok: false, status: 400, error: first.error || 'That is not one of the alerts.' }; }
  var got = await readRule(db, c.kind);
  if (!got.known) { return { ok: false, status: 503, error: 'The saved rule could not be read, so nothing was changed. Try again.' }; }
  var prev = got.rule;
  if ((prev ? prev.id : 0) !== (Number(c.was) || 0)) { return { ok: false, status: 409, stale: true, error: 'This alert was changed in another window. Look at it as it is now, then change it.' }; }
  // names that are new on this row must be able to get the alert; a name that was already there may stay (it is skipped, and the row says so)
  var old = prev ? (prev.people || []).concat(prev.next) : [];
  var fresh = first.unknown.filter(function (id) { return old.indexOf(id) === -1; });
  if (fresh.length) {
    var may = await mayGet(db, c.kind, fresh);
    if (!may) { return { ok: false, status: 503, error: 'The Hub could not check who may get this alert, so nothing was changed. Try again.' }; }
    if (fresh.some(function (id) { return may[id] !== true; })) { return { ok: false, status: 400, error: row.needs === 'sign' ? 'Only a person who may sign wires can be on this list.' : 'That person cannot open this in the Hub, so the alert would lead nowhere. Give them access first (Settings & access).' }; }
  }
  var line = nextLine(c.kind, prev, first.rule, me, new Date(Number(nowMs) || Date.now()).toISOString());
  var w = await ask(db.from(RULES_TABLE).insert(line).select('id'));
  if (w.error) {
    if (String(w.error.code || '') === '23505') { return { ok: false, status: 409, stale: true, error: 'This alert was changed in another window. Look at it as it is now, then change it.' }; }
    return { ok: false, status: 503, error: 'This could not be saved right now. Nothing was changed.' };
  }
  return { ok: true, id: Number(((w.data || [])[0] || {}).id) || 0 };
}

// The list of changes, newest first: who changed what, in words. { ok, list: [{ id, kind, at, by, words }], more }
export async function ruleChanges(db) {
  var both = await Promise.all([ask(db.from(RULES_TABLE).select(RULE_COLS).in('kind', ALERT_ROWS.map(function (x) { return x.kind; })).order('id', { ascending: false }).limit(200)), ask(db.from('users').select('id, name').limit(500))]);
  var r = both[0]; var names = {};
  if (r.error || !Array.isArray(r.data) || both[1].error) { return { ok: false, list: [] }; }
  (both[1].data || []).forEach(function (u) { if (u && u.id) { names[u.id] = String(u.name || '').trim() || 'No name'; } });
  var byId = {}; r.data.forEach(function (x) { byId[Number(x.id)] = x; });
  var nameOf = function (id) { return names[id] || 'somebody who left'; };
  var list = r.data.slice(0, 50).map(function (x) {
    var before = Number(x.replaces) ? byId[Number(x.replaces)] : null;
    var known = !Number(x.replaces) || !!before; // the line before it is older than what was read: say only what it says now
    var words = known ? changeWords(x.kind, ruleOf(before), ruleOf(x), nameOf) : (x.is_on ? 'ON' : 'OFF');
    return { id: Number(x.id), kind: x.kind, at: x.changed_at, by: nameOf(x.changed_by), words: words };
  });
  return { ok: true, list: list, more: r.data.length > 50 };
}
