// CRM history can store auth.uid() instead of the Hub profile ID. Return only differing ID pairs.
import { createNoStoreClient } from '../../../../lib/no-store-db';
import { authorizeBankIdentity, bankVisibilityErrorResponse, bankVisibilityJson } from '../../../../lib/bank-visibility';
import { signInIdMap } from '../../../../lib/crm-people-ids';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const fetchCache = 'force-no-store';

export async function GET(request) {
  try {
    var who = await authorizeBankIdentity(request, createNoStoreClient, process.env);
    // Match the Hub's CRM tab: available by default unless switched off, with a super-admin override.
    if (who.role !== 'super_admin') {
      var access = await who.db.from('module_permissions').select('has_access').eq('user_id', who.profileId).eq('module_name', 'CRM');
      if (access.error || !Array.isArray(access.data)) { return bankVisibilityJson({ ok: false, error: 'Unable to verify CRM access.' }, 503); }
      if (access.data.some(function (row) { return row.has_access !== true; })) {
        return bankVisibilityJson({ ok: false, error: 'CRM access is required.' }, 403);
      }
    }
    var r = await who.db.rpc('bank_visibility_identity_map').select('auth_user_id,profile_id');
    if (r.error || !Array.isArray(r.data)) { return bankVisibilityJson({ ok: false, error: 'The people list could not be read just now.' }, 503); }
    return bankVisibilityJson({ ok: true, map: signInIdMap(r.data) });
  } catch (e) {
    return bankVisibilityErrorResponse(e);
  }
}
