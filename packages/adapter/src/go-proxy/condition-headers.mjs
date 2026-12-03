const hopHeaders = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export function connectionHeaderNames(headers) {
  return (
    headers
      .get('connection')
      ?.toLowerCase()
      .split(',')
      .map((name) => name.trim()) ?? []
  );
}

export function excludedGoProxyHeader(name, nominated) {
  return hopHeaders.has(name) || name.startsWith('x-next-internal-') || nominated.includes(name);
}

// Workers fold physical fields with commas. Reject ambiguous condition fields before a
// routing decision can disagree with Go's Header.Get or Cookie on the original request.
export function goProxyConditionHeadersValid(headers, conditionHeaders, conditionCookies) {
  const nominated = connectionHeaderNames(headers);
  for (const name of conditionHeaders) {
    const value = headers.get(name);
    if (value !== null && (value.includes(',') || excludedGoProxyHeader(name, nominated))) {
      return false;
    }
  }
  const cookie = headers.get('cookie');
  if (cookie === null || conditionCookies.length === 0) return true;
  if (cookie.includes(',') || excludedGoProxyHeader('cookie', nominated)) return false;
  const seen = new Set();
  for (const pair of cookie.split(';')) {
    const name = pair.split('=', 1)[0].trim();
    if (!conditionCookies.includes(name)) continue;
    if (seen.has(name)) return false;
    seen.add(name);
  }
  return true;
}
