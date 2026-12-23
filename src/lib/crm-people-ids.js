// v55.83-CRMWHO — who made a CRM change.
// customer_history.changed_by is the SIGN-IN id (auth.uid()); for some people that is not their Hub person id. The server route
// /api/crm/people-ids sends { sign-in id: Hub person id } for those people, and the panel reads every "who" through hubPersonId().
// Plain helpers, no imports: safe in the browser and on the server. SWC-safe: var + string concatenation only.

var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// rows of bank_visibility_identity_map() -> { signInId: hubPersonId } (only where the two differ)
export function signInIdMap(rows) {
  var map = {}; var seen = {};
  (rows || []).forEach(function (m) {
    var a = String((m && m.auth_user_id) || '').toLowerCase();
    var p = String((m && m.profile_id) || '').toLowerCase();
    if (!UUID.test(a) || !UUID.test(p)) { return; }
    // The RPC already checks uniqueness. Never choose a winner if that changes.
    if (seen[a] && seen[a] !== p) { delete map[a]; seen[a] = 'ambiguous'; return; }
    seen[a] = p;
    if (a !== p) { map[a] = p; }
  });
  return map;
}

// any id (Hub person id or sign-in id) -> the Hub person id; unknown ids come back unchanged
export function hubPersonId(map, id) {
  if (!id) { return id; }
  var k = String(id).toLowerCase();
  return (map && Object.prototype.hasOwnProperty.call(map, k)) ? map[k] : (UUID.test(k) ? k : id);
}

// Only use the Hub's existing roster. A missing author is not evidence of an automated change.
export function crmAuthorName(users, map, id) {
  if (!id) { return 'Author not recorded'; }
  var pid = hubPersonId(map, id);
  var user = (users || []).find(function (x) { return x.id === pid; });
  return (user && user.name) || 'Unknown author';
}
