export function cashReportRequest(body, today) {
  function date(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Choose a report period.');
  if (body.action && body.action !== 'report') throw new Error('This endpoint only reads reports.');
  const from = body.date_from || today.slice(0, 7) + '-01';
  const to = body.date_to || today;
  if (!date(from) || !date(to) || from > to) throw new Error('Choose a valid start and end date.');
  if (from < '2019-01-01' || (Date.parse(to) - Date.parse(from)) / 86400000 > 3660) throw new Error('Choose a period from 2019 onward, no longer than ten years.');
  const currency = body.currency || 'USD';
  if (currency !== 'USD') throw new Error('Shipment profitability is currently available in USD. Other currencies remain separate in coverage.');
  const toggle = (key, fallback) => {
    if (body[key] !== undefined && typeof body[key] !== 'boolean') throw new Error('Invalid report option: ' + key);
    return body[key] === undefined ? fallback : body[key];
  };
  return { from, to, currency, includeKtc: toggle('include_ktc', true), includeNexttrade: toggle('include_nexttrade', false), includeNexttradeSales: toggle('include_nexttrade_sales', false), exclude1003: toggle('exclude_1003', false) };
}

// Each subrequest fixes its read action; client fields cannot select a writer.
export function reportReadRequest(request, path, body) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const name of ['authorization', 'cookie', 'origin', 'sec-fetch-site']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Request(new URL(path, request.url), { method: 'POST', headers, body: JSON.stringify(body), signal: request.signal });
}

export async function readReportResponse(handler, request, label) {
  const response = await handler(request);
  let data;
  try { data = await response.json(); } catch (_) { throw new Error(label + ' returned an unreadable response.'); }
  if (!response.ok || !data || data.ok === false || data.error) {
    const error = new Error(data?.error || label + ' could not be read.');
    error.status = response.status >= 400 ? response.status : 503;
    throw error;
  }
  return data;
}
