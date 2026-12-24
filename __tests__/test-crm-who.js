// CRM "Clients added & updated" — who made each change.
// 1. a change saved under a SIGN-IN id shows the Hub person (name + "Updated by <person>" filter);
// 2. every new CRM note saves who wrote it;
// 3. the new route is read only, signed-in only, fresh, and sends ids only.
var path = require('path');
var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var P = require(path.join(root, 'src/lib/crm-people-ids.js'));

var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var HUB = '3b5ef740-eb9f-4d06-af12-5e2d538eb956', SIGN = 'b8534ac2-bbf2-4738-b470-b8e3477c1bec', SAME = '5f269258-236e-4c20-9d35-873c2c5435b9';
var map = P.signInIdMap([
  { profile_id: HUB, auth_user_id: SIGN.toUpperCase() },
  { profile_id: SAME, auth_user_id: SAME },
  { profile_id: 'not-a-uuid', auth_user_id: SIGN },
  null,
]);
check('sign-in id that differs is mapped (case ignored)', map[SIGN] === HUB, map);
check('same id is not listed', !Object.prototype.hasOwnProperty.call(map, SAME), map);
check('bad rows ignored', Object.keys(map).length === 1, map);
check('sign-in id -> Hub person id', P.hubPersonId(map, SIGN) === HUB);
check('sign-in id in capitals -> Hub person id', P.hubPersonId(map, SIGN.toUpperCase()) === HUB);
check('Hub person id unchanged', P.hubPersonId(map, HUB) === HUB);
check('unknown id unchanged', P.hubPersonId(map, SAME) === SAME);
check('empty id stays empty', P.hubPersonId(map, null) === null && P.hubPersonId(map, '') === '');
check('no map: id unchanged', P.hubPersonId(null, SIGN) === SIGN);
var users = [{ id: HUB, name: 'Example author' }, { id: SAME, email: 'hidden@example.invalid' }];
check('both IDs resolve to the same profile name', [SIGN, HUB, SIGN.toUpperCase()].every(function (id) { return P.crmAuthorName(users, map, id) === 'Example author'; }));
check('missing authors stay unassigned', P.crmAuthorName(users, map, null) === 'Author not recorded');
check('unknown authors have no guessed name, email or ID', P.crmAuthorName(users, map, SAME) === 'Unknown author' && P.crmAuthorName(users, null, SIGN) === 'Unknown author');
check('conflicting profile matches are not guessed', !P.signInIdMap([{ auth_user_id: SIGN, profile_id: HUB }, { auth_user_id: SIGN, profile_id: SAME }])[SIGN]);

// --- panel ---
var panel = read('src/components/CrmActivityPanel.jsx');
check('panel loads the map from /api/crm/people-ids with the sign-in token', /hubFetch\('\/api\/crm\/people-ids'/.test(panel));
check('update lines read "who" through the map', /by: personId\(r\.changed_by\)/.test(panel));
check('note lines read "who" through the map', /by: personId\(n\.created_by\)/.test(panel));
check('the list and the one-client history share the lookup', (panel.match(/React\.useContext\(CrmPeopleContext\)/g) || []).length === 2);
check('no cross-profile cache, old responses dropped', /result\.viewerId === viewerId/.test(panel) && /alive = false/.test(panel) && !/PEOPLE_LOAD/.test(panel));

// --- notes ---
var crm = read('src/components/CRMTab.jsx');
var inserts = crm.match(/dbInsert\('client_notes', \{[^\n]*\}, myId\)/g) || [];
check('two CRM note inserts found', inserts.length === 2, inserts);
check('every CRM note insert saves created_by: myId', inserts.length > 0 && inserts.every(function (s) { return /created_by: myId \|\| null/.test(s); }), inserts);
check('myId is the Hub person id (client_notes.created_by points to users.id)', /const myId = userProfile\?\.id;/.test(crm));
check('cards and notes use the same attribution', /author\(lastNote\.created_by\)/.test(crm) && /author\(n\.created_by\)/.test(crm) && /author\(c\.created_by\)/.test(crm));
check('one identity lookup per open CRM profile', /usePeopleMap\(myId\)/.test(crm) && (crm.match(/<CrmPeopleContext.Provider value=\{people\}>/g) || []).length === 2);

// --- route ---
var route = read('src/app/api/crm/people-ids/route.js');
check('route: GET only', /export async function GET\(/.test(route) && !/export async function (POST|PUT|PATCH|DELETE)/.test(route));
check('route: signed-in check (authorizeBankIdentity)', /authorizeBankIdentity\(request, createNoStoreClient, process\.env\)/.test(route));
check('route: fresh reads (no-store client, revalidate 0, force-no-store)', /createNoStoreClient/.test(route) && /export const revalidate = 0;/.test(route) && /export const fetchCache = 'force-no-store';/.test(route));
check('route: reads only (no insert/update/delete/upsert)', !/\.(insert|update|delete|upsert)\(/.test(route));
check('route: only the identity map rpc', (route.match(/\.rpc\(/g) || []).length === 1 && /rpc\('bank_visibility_identity_map'\)/.test(route));
check('route: sends ids only (no names or emails)', /map: signInIdMap\(r\.data\)/.test(route) && !/email|name:/.test(route.replace(/^\/\/.*$/mg, '')));
check('route: SWC-safe (no let/const in the handler, no template strings)', !/\blet\b/.test(route) && !/`/.test(route) && !/^\s+const /m.test(route));

// Run the actual JSX and GET handler in memory with synthetic CRM data and no network.
function run(source, imports, env) {
  var code = require('sucrase').transform(source, { transforms: ['imports', 'jsx'], production: true }).code;
  var out = {};
  new Function('exports', 'require', 'process', code)(out, function (p) {
    var key = path.basename(p);
    if (!Object.prototype.hasOwnProperty.call(imports, key)) { throw new Error('Unexpected import: ' + p); }
    return imports[key];
  }, { env: env || {} });
  return out;
}
var React = require('react');
var render = require('react-dom/server').renderToStaticMarkup;
var state;
var components = run(panel, {
  react: Object.assign({}, React, { useState: function () { return [state.shift(), function () {}]; } }),
  'crm-history': require('../src/lib/crm-history'), 'crm-people-ids': P, 'active-users': require('../src/lib/active-users'),
  'et-time': { fmtET: function (s) { return s; } }, 'supabase': {}, 'hub-fetch': {}
});
var now = new Date().toISOString();
var customer = { id: 'visible', name: 'Example client', created_at: now, created_by: SIGN };
var history = [{ id: 'h', customer_id: 'visible', changed_by: SIGN, changed_at: now, action: 'updated', changes: { city: { from: 'hidden city', to: 'private city' } } }];
var notes = [
  { customer_id: 'visible', created_by: HUB, created_at: now, note_text: 'Known note' },
  { customer_id: 'visible', created_by: null, created_at: now, note_text: 'Unattributed note' },
  { customer_id: 'other', created_by: HUB, created_at: now, note_text: 'Restricted note' },
  { customer_id: 'visible', created_by: HUB, created_at: now, note_text: '📊 Pipeline stage changed: duplicate' }
];
function screen(view, who, lookup) {
  var detail = view === 'detail';
  state = detail ? [history, true, ''] : ['30d', view, who, true, history, notes, true, '', '', { rows: [], incomplete: false }, false, 0, 'desc'];
  var props = { customers: [customer], client: customer, users: users, canSeeContact: function () { return false; } };
  return render(React.createElement(components.CrmPeopleContext.Provider, { value: { map: lookup } },
    React.createElement(detail ? components.CrmClientHistory : components.default, props)));
}
var updated = screen('updated', HUB, map);
var all = screen('updated', 'all', map);
check('Updated by includes both profile note and sign-in update', updated.includes('2 updates') && updated.includes('Known note') && updated.includes('City changed') && !updated.includes('Unattributed note'));
check('Added by includes creators recorded with sign-in IDs', screen('added', HUB, map).includes('Example client'));
check('unattributed notes remain visible under anyone', all.includes('Author not recorded') && all.includes('Unattributed note'));
check('restricted notes, contacts and pipeline duplicates stay hidden', !/Restricted note|hidden city|private city|duplicate|hidden@example/.test(all));
check('one-client history resolves creator, last editor and history row', (screen('detail', 'all', map).match(/Example author/g) || []).length === 3);
check('a failed lookup warns about incomplete filters', screen('updated', HUB, null).includes('Person filters may be incomplete'));

async function testRoute() {
  var role = 'staff'; var access = []; var rpcCalls = 0;
  var db = {
    auth: { getUser: async function () { return { data: { user: { id: SIGN } } }; } },
    from: function (table) {
      if (table === 'users') { return { select: function () { return this; }, eq: function () { return this; }, maybeSingle: function () { return { data: { role: role } }; } }; }
      if (table !== 'module_permissions') { throw new Error(table); }
      return { select: function () { return this; }, eq: function (field, value) {
        if (field === 'user_id' && value === HUB) { return this; }
        if (field === 'module_name' && value === 'CRM') { return { data: access }; }
        throw new Error('Invalid permission lookup');
      } };
    },
    rpc: function (name) {
      if (name === 'bank_visibility_profile_for_identity') { return { data: [{ profile_id: HUB }] }; }
      if (name !== 'bank_visibility_identity_map') { throw new Error(name); }
      rpcCalls++;
      return { select: function () { return { data: [{ auth_user_id: SIGN, profile_id: HUB, name: 'Private', email: 'private@example.invalid' }] }; } };
    }
  };
  var api = run(route, {
    'crm-people-ids': P, 'bank-visibility': require('../src/lib/bank-visibility'),
    'no-store-db': { createNoStoreClient: function () { return db; } }
  }, { NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'mock', SUPABASE_SERVICE_ROLE_KEY: 'mock' });
  function get(headers) {
    return api.GET(new Request('https://example.invalid/api/crm/people-ids', { headers: headers || { authorization: 'Bearer mock' } }));
  }
  check('signed-out denied', (await get({})).status === 401);
  check('cross-origin denied', (await get({ origin: 'https://other.invalid', authorization: 'Bearer mock' })).status === 403);
  role = 'accountant';
  check('accountant fence applies', (await get()).status === 403);
  role = 'staff'; access = [{ has_access: false }];
  check('CRM explicitly off denies access', (await get()).status === 403);
  access = null;
  check('failed access lookup denies access without reading identities', (await get()).status === 503 && rpcCalls === 0);
  access = [];
  var response = await get();
  check('default CRM access returns only ID pairs and prevents caching', response.status === 200 && /no-store/.test(response.headers.get('cache-control')) &&
    JSON.stringify(await response.json()) === JSON.stringify({ ok: true, map: map }));
  access = [{ has_access: true }];
  check('explicit CRM permission works', (await get()).status === 200);
  role = 'super_admin'; access = [{ has_access: false }];
  check('super admin has the same access as in the Hub', (await get()).status === 200);
}
testRoute().then(function () {
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exitCode = failN ? 1 : 0;
}, function (error) { console.error(error); process.exitCode = 1; });
