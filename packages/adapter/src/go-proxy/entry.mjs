import { REDIRECT_STATUSES } from '@stayingupwind/core/request';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination.js';

import {
  connectionHeaderNames,
  excludedGoProxyHeader,
  goProxyConditionHeadersValid,
} from './condition-headers.mjs';

const maxQueryBytes = 65_536;
const maxQueryFields = 4096;

// The shared router selects candidate paths. This entry evaluates their original conditions.
// invoke may run the Go guest in this Worker or via a private Fetcher.
export function createGoProxyHandler(
  matchers,
  invoke,
  { conditionCookies = [], conditionHeaders = [] } = {},
) {
  const rules = matchers.map((rule) => prepareMatcher(rule, conditionHeaders, conditionCookies));
  return async (request, context) => {
    const url = new URL(request.url);
    const decoded = decodedPath(url.pathname);
    const candidates = rules.filter(
      ({ path }) => path.test(url.pathname) || (decoded !== url.pathname && path.test(decoded)),
    );
    if (candidates.length === 0) return continueRouting();
    if (request.url.includes('#')) return new Response('Not Found', { status: 404 });
    if (
      url.search.length > maxQueryBytes + 1 ||
      url.search.split('&', maxQueryFields + 1).length > maxQueryFields
    ) {
      return new Response('Request URI Too Long', { status: 414 });
    }
    // Check every candidate before a successful OR match or a condition-based skip.
    for (const rule of candidates) {
      if (!goProxyConditionHeadersValid(request.headers, rule.headers, rule.cookies)) {
        return new Response('Bad Request', { status: 400 });
      }
    }
    const headers = goHeaders(request, url);
    const query = queryValues(url.searchParams);
    const nextRequest = {
      headers: Object.assign(Object.create(null), Object.fromEntries(headers)),
    };
    if (candidates.every((rule) => !matchHas(nextRequest, query, rule.has, rule.missing))) {
      return continueRouting();
    }
    if (!goProxyConditionHeadersValid(request.headers, conditionHeaders, conditionCookies)) {
      return new Response('Bad Request', { status: 400 });
    }
    const signal = context?.signal
      ? AbortSignal.any([request.signal, context.signal])
      : request.signal;
    const forwarded = new Request(request, { headers, redirect: 'manual', signal });
    return proxyResponse(await invoke(forwarded, context), signal, context);
  };
}

function continueRouting() {
  return new Response(undefined, { headers: { 'x-middleware-next': '1' } });
}

function decodedPath(pathname) {
  if (!pathname.includes('%')) return pathname;
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

async function drainControl(body, signal) {
  try {
    await body.pipeTo(new WritableStream(), { signal });
  } catch {
    // A disconnected control response has no remaining body to consume.
  }
}

function goHeaders(request, url) {
  const headers = new Headers(request.headers);
  const nominated = connectionHeaderNames(headers);
  for (const name of request.headers.keys()) {
    if (excludedGoProxyHeader(name, nominated)) headers.delete(name);
  }
  headers.set('host', url.host);
  headers.set('x-forwarded-proto', url.protocol.slice(0, -1));
  return headers;
}

function prepareMatcher(rule, conditionHeaders, conditionCookies) {
  const headers = new Set();
  const cookies = new Set();
  const conditions = [rule.has ?? [], rule.missing ?? []].flat();
  for (const { key, type } of conditions) {
    if (type === 'cookie' && conditionCookies.includes(key)) cookies.add(key);
    if (type !== 'host' && type !== 'header') continue;
    const name = type === 'host' ? 'host' : key.toLowerCase();
    if (conditionHeaders.includes(name)) headers.add(name);
  }
  return {
    cookies: [...cookies],
    has: rule.has,
    headers: [...headers],
    missing: rule.missing,
    // Match the shared edge selector and @next/routing's default pathname flags.
    // eslint-disable-next-line security/detect-non-literal-regexp -- Next.js compiled this pathname matcher.
    path: new RegExp(rule.sourceRegex, 'i'),
  };
}

function proxyResponse(response, signal, context) {
  const { headers, status } = response;
  const isControl =
    headers.has('x-middleware-next') ||
    headers.has('x-middleware-rewrite') ||
    (REDIRECT_STATUSES.has(status) && headers.has('location'));
  if (!isControl) return response;
  // As in Next's native middleware transport, drain a control response so the Go
  // writer can finish. Its body is discarded, including net/http.Redirect's HTML.
  if (response.body !== null) {
    const drained = drainControl(response.body, signal);
    context?.waitUntil?.(drained);
  } else if (!headers.has('content-length') && !headers.has('content-encoding')) {
    return response;
  }
  const control = new Headers(headers);
  control.delete('content-length');
  control.delete('content-encoding');
  return new Response(undefined, { headers: control, status });
}

function queryValues(search) {
  // matchHas distinguishes an empty scalar from repeated empty values and tests a
  // value pattern against the last item of an array. Preserve the unparsed order.
  const entries = new Map();
  for (const [key, value] of search) {
    const previous = entries.get(key);
    if (previous === undefined) entries.set(key, value);
    else if (Array.isArray(previous)) previous.push(value);
    else entries.set(key, [previous, value]);
  }
  return Object.assign(Object.create(null), Object.fromEntries(entries));
}
