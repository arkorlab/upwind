import { middlewareRuns } from '@stayingupwind/core/paas';
import { REDIRECT_STATUSES } from '@stayingupwind/core/request';
import { matchHas } from 'next/dist/shared/lib/router/utils/prepare-destination.js';

import {
  connectionHeaderNames,
  excludedGoProxyHeader,
  goProxyConditionHeadersValid,
} from './condition-headers.mjs';

const maxQueryBytes = 65_536;
const maxQueryFields = 4096;
// No field of it is inherited, so that no condition's key finds one the request does not carry.
const noQuery = Object.freeze(Object.create(null));

// The shared router selects candidate paths. This entry evaluates their original conditions.
// invoke may run the Go guest in this Worker or via a private Fetcher. readBy is what of the
// build the edge reads a matcher's path by (middlewareRuns): the case it minds, and with i18n
// the locale its router puts in front of a path that names none.
export function createGoProxyHandler(
  matchers,
  invoke,
  { conditionCookies = [], conditionHeaders = [], readBy = { routesAsWritten: true } } = {},
) {
  const rules = matchers.map((rule) =>
    prepareMatcher(rule, conditionHeaders, conditionCookies, readBy),
  );
  return async (request, context) => {
    const url = new URL(request.url);
    // As the shared edge selector and the Function read them: read otherwise here, a path they send
    // to the guard was let through unasked.
    const candidates = rules.filter(({ path }) => middlewareRuns(path, url, request.headers));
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
    const nextRequest = {
      headers: Object.assign(Object.create(null), Object.fromEntries(headers)),
    };
    if (candidates.every((rule) => !conditionsHold(rule, nextRequest, url.searchParams))) {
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

// A Proxy's matcher tests every value of a query key the request repeats, as Next.js does from
// 16.5.2 (GHSA-v3w4-h9c5-whmh): `has` holds where any of them meets the condition, and `missing`
// finds the key only where all of them do. The matchHas of an earlier release reads the last value
// alone, so the installed one is handed one value at a time, which every release judges alike.
function conditionsHold({ has = [], missing = [] }, request, search) {
  return (
    has.every((condition) =>
      queriesFor(condition, search).some((query) => matchHas(request, query, [condition])),
    ) &&
    missing.every((condition) =>
      queriesFor(condition, search).some((query) => matchHas(request, query, [], [condition])),
    )
  );
}

function continueRouting() {
  return new Response(undefined, { headers: { 'x-middleware-next': '1' } });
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

function prepareMatcher(rule, conditionHeaders, conditionCookies, readBy) {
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
    // Its path alone, as middlewareRuns takes one: the conditions are this entry's to judge.
    path: { ...readBy, middleware: { matchers: [{ sourceRegex: rule.sourceRegex }] } },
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

// A query for each value of the condition's key, or one without it: for a key the request does not
// carry, and for a condition on anything else.
function queriesFor({ key, type }, search) {
  const values = type === 'query' ? search.getAll(key) : [];
  return values.length === 0 ? [noQuery] : values.map((value) => ({ [key]: value }));
}
