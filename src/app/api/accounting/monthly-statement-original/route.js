import { NextResponse } from 'next/server';
import { authorizeMonthlyStatementAccount } from '../../../../lib/monthly-statement-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BYTES = 3 * 1024 * 1024 + 49;
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
const MAX_REQUEST = MAX_BASE64 + 2048;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TYPE = { list: [], get: ['id'], save: ['requestId', 'expectedCount', 'cipher_b64'] };
const BASE = ['action', 'company', 'month', 'accountId', 'statementVersion'];

function reply(data, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
function fail(message, status) { return reply({ ok: false, error: message }, status); }
function nonnegative(n) { return Number.isSafeInteger(n) && n >= 0 && n <= 2147483647; }

async function readRequest(req) {
  if (!req.body) return null;
  const reader = req.body.getReader();
  const parts = [];
  let length = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      length += next.value.length;
      if (length > MAX_REQUEST) { await reader.cancel(); return null; }
      parts.push(next.value);
    }
    return JSON.parse(Buffer.concat(parts, length).toString('utf8'));
  } finally { reader.releaseLock(); }
}

function validCipher(value) {
  if (typeof value !== 'string' || value.length < 72 || value.length > MAX_BASE64 || value.length % 4) return false;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length >= 54 && bytes.length <= MAX_BYTES && bytes.subarray(0, 5).equals(Buffer.from([77, 83, 84, 79, 1])) &&
    bytes.toString('base64') === value;
}
function metadata(row) {
  if (!row || typeof row.id !== 'string' || !UUID.test(row.id) || !nonnegative(row.version) || row.version < 1 ||
      !Number.isSafeInteger(row.stored_bytes) || row.stored_bytes < 54 || row.stored_bytes > MAX_BYTES ||
      typeof row.stored_at !== 'string' || !Number.isFinite(Date.parse(row.stored_at))) throw new Error('Invalid archive response');
  return { id: row.id, version: row.version, stored_bytes: row.stored_bytes, stored_at: new Date(row.stored_at).toISOString() };
}
function safeResult(action, result) {
  if (action === 'list') {
    if (!Array.isArray(result?.originals) || result.count !== result.originals.length) throw new Error('Invalid archive list');
    return { count: result.count, originals: result.originals.map(metadata) };
  }
  const row = metadata(result);
  if (action === 'get') {
    if (!validCipher(result.cipher_b64) || Buffer.byteLength(result.cipher_b64, 'base64') !== row.stored_bytes) throw new Error('Invalid original');
    return { ...row, cipher_b64: result.cipher_b64 };
  }
  if (!nonnegative(result.count) || result.count < row.version || typeof result.replayed !== 'boolean') throw new Error('Invalid archive receipt');
  return { ...row, count: result.count, replayed: result.replayed };
}
function validBody(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || !Object.hasOwn(TYPE, b.action)) return false;
  const fields = BASE.concat(TYPE[b.action]);
  return fields.every(k => Object.hasOwn(b, k)) && Object.keys(b).length === fields.length &&
    ['ktc', 'nextrade', 'rtm'].includes(b.company) && typeof b.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(b.month) &&
    typeof b.accountId === 'string' && UUID.test(b.accountId) && nonnegative(b.statementVersion) &&
    (b.action !== 'get' || (typeof b.id === 'string' && UUID.test(b.id))) &&
    (b.action !== 'save' || (typeof b.requestId === 'string' && UUID.test(b.requestId) && nonnegative(b.expectedCount) && validCipher(b.cipher_b64)));
}

export async function POST(req) {
  if (!req.headers.get('authorization')) return fail('Sign in to open the statement archive.', 401);
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')) return fail('Only encrypted archive requests are accepted.', 415);
  if (Number(req.headers.get('content-length')) > MAX_REQUEST) return fail('Choose a PDF up to 3 MiB.', 413);
  let body;
  try { body = await readRequest(req); } catch { return fail('The archive request could not be read.', 400); }
  if (!validBody(body)) return fail('The archive request was incomplete or invalid.', 400);
  try {
    const scope = await authorizeMonthlyStatementAccount(req, { company: body.company, month: body.month, accountId: body.accountId, write: body.action === 'save' });
    if (!scope.ok) return fail(scope.error, scope.status);
    const args = { p_company: scope.companyId, p_account: body.accountId, p_month: scope.monthStart,
      p_private: scope.privateAll, p_statement_version: body.statementVersion };
    if (body.action === 'get') args.p_id = body.id;
    if (body.action === 'save') Object.assign(args, { p_actor: scope.actor, p_request: body.requestId,
      p_expected_count: body.expectedCount, p_cipher_b64: body.cipher_b64 });
    const { data, error } = await scope.db.rpc('monthly_statement_original_' + body.action, args);
    if (error) {
      const status = { PT400: 400, PT403: 403, PT404: 404, PT409: 409 }[error.code] || 503;
      const message = { 400: 'Check the archive request.', 403: 'This statement is outside your current access.',
        404: 'The requested original is unavailable.', 409: 'The archive changed. Refresh the list before choosing another file.' };
      return fail(message[status] || 'The archive result could not be confirmed. Refresh or retry the same request.', status);
    }
    if (!data || typeof data !== 'object') return fail('The archive did not confirm the result.', 503);
    return reply({ ok: true, data: safeResult(body.action, data) });
  } catch { return fail('The archive result could not be confirmed. Refresh or retry the same request.', 503); }
}
