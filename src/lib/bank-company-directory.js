// Bank-only IDs never select a Wave business. The database assigns IDs and protects them against re-assignment.
export function bankCompanyId(id) { return typeof id === 'string' && /^bc_[0-9a-f]{32}$/.test(id); }
export function bankCompanyLabel(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f/\\|]/.test(value)) return null;
  var name = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 100 || !/[\p{L}\p{N}]/u.test(name) || /[/\\|]/.test(name) ||
      /^(?:KTC|Nextrade|RTM)$/i.test(name)) return null;
  return name;
}

export async function registeredBankCompany(db, id) {
  if (!bankCompanyId(id)) return false;
  var result = await db.from('acct_bank_companies').select('id').eq('id', id).maybeSingle();
  return !result.error && result.data?.id === id;
}
