// Server only. The Hub role alone does not identify the designated Vault administrator.
// Missing or ambiguous configuration must never grant blanket access.
export async function vaultAdminId(db) {
  var r = await db.from('module_permissions').select('user_id').eq('module_name', 'vault.admin').eq('has_access', true).maybeSingle();
  return (r && !r.error && r.data && r.data.user_id) || null;
}
