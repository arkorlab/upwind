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

// A condition cannot safely select a resource where Go reads another value than the one the
// condition was judged on. A comma is no sign of that on Workers: the fields a client repeats
// arrive as one value, joined with commas, and `Header.Get` returns the same one. What is refused
// is a header Go is not handed, and a cookie that is there twice.
export function goProxyConditionHeadersValid(headers, conditionHeaders, conditionCookies) {
  const nominated = connectionHeaderNames(headers);
  const isWithheld = (name) => headers.has(name) && excludedGoProxyHeader(name, nominated);
  if (conditionHeaders.some((name) => isWithheld(name))) return false;
  const cookie = headers.get('cookie');
  if (cookie === null || conditionCookies.length === 0) return true;
  if (isWithheld('cookie')) return false;
  const seen = new Set();
  for (const pair of cookie.split(';')) {
    // Behind a comma, the name of a condition's cookie begins a second Cookie field. Both parsers
    // take it for a part of the value before it.
    const joined = pair.split(',').slice(1);
    if (joined.some((part) => part.includes('=') && conditionCookies.includes(cookieName(part)))) {
      return false;
    }
    const name = cookieName(pair);
    if (!conditionCookies.includes(name)) continue;
    if (seen.has(name)) return false;
    seen.add(name);
  }
  return true;
}

function cookieName(pair) {
  return pair.split('=', 1)[0].trim();
}
