import { GATE_ROUTE_HEADER, gateBinding } from '@stayingupwind/host/bindings';

import { encodedScopeId } from '../cache/scope-identity.ts';
import type { EdgeGates, EdgeHost } from '../edge-host.ts';
import { fetchedGateBodies } from '../handlers/gate-body-encoding.ts';
import type { StandaloneEnv } from './env.ts';
import { isFetcher } from './runtime.ts';

/**
 * The names a standalone edge keeps things under between requests (`EdgeHost.names`). Each keys
 * what a data center holds, so a site that keeps one keeps it as it is: a new name is a cold cache
 * in every data center at once.
 */
export const STANDALONE_NAMES = {
  /** Under `.invalid`, which no request is served on (RFC 6761): no request finds one of these. */
  cacheKeyHost: 'cache.upwind.invalid',
  assetCache: 'upwind-admitted-assets-v1',
  imageCache: 'upwind-images-v1',
  imageKeyOrigin: 'https://images.upwind.invalid',
  recordCache: 'upwind-generation-records-v1',
  signalCache: 'upwind-scope-signals-v1',
} as const;

/**
 * No domain is shared between sites, as one edge serves one site. A `Domain=` a Function sets on a
 * cookie is judged by the site's own hostname alone, which no hostname under `.invalid` is.
 */
const NO_SHARED_DOMAIN = 'invalid';

const hosts = new WeakMap<StandaloneEnv, EdgeHost>();

/**
 * The hostnames `HOSTNAMES` lists, as a request's URL writes a hostname: in lower case, and an
 * internationalized one in its ASCII form (`xn--…`), however the list spells it. One no URL could
 * name is left out, as no request comes in under it.
 */
function hostnamesOf(listed: string | undefined): string[] {
  if (listed === undefined) {
    return [];
  }
  return listed.split(',').flatMap((spelled) => {
    const hostname = spelled.trim();
    if (hostname === '') {
      return [];
    }
    try {
      return [new URL(`http://${hostname}`).hostname];
    } catch {
      return [];
    }
  });
}

/**
 * A gate a deployment's manifest names that this edge is not bound to: every request of its routes
 * is answered that the gate is unavailable (`handlers/gate.ts`), as for a gate that fails, and not
 * as one with no gate. The edge is deployed with the gates its routes name, so one missing now is
 * missing until the edge is deployed again.
 */
export class GateNotBoundError extends Error {
  constructor(name: string, options?: ErrorOptions) {
    super(`no gate is bound as ${gateBinding(name)}`, options);
    this.name = 'GateNotBoundError';
  }
}

/**
 * The gates a standalone edge is bound to, each over its service binding (`gateBinding`), handed
 * the request with the route it is of said on it (`GATE_ROUTE_HEADER`).
 */
function boundGates(env: StandaloneEnv): EdgeGates {
  return fetchedGateBodies({
    answer: async (name, request, route): Promise<Response> => {
      const gate: unknown = Reflect.get(env, gateBinding(name));
      if (!isFetcher(gate)) {
        throw new GateNotBoundError(name);
      }
      const headers = new Headers(request.headers);
      headers.set(GATE_ROUTE_HEADER, route);
      return gate.fetch(new Request(request, { headers }));
    },
  });
}

/** What a standalone edge records of what it observes (`EdgeHost.observer`): nothing. */
function unobserved(): void {
  // No host reads a standalone edge's measurements.
}

/**
 * What a standalone edge decides for itself, made once per `env`: its names; no domain shared with
 * another site; every hostname it is routed (`HOSTNAMES`) as one it answers on with its one site, so
 * that an image source there is the site's own and never fetched, whichever hostname a request came
 * in on; no credentials of its own to take off what it forwards; no Function that can be gone while
 * its pointer names it, since it is deployed with the ones it names; the gates it is bound to; and
 * nothing it reports.
 */
export function standaloneHost(env: StandaloneEnv): EdgeHost {
  const held = hosts.get(env);
  if (held !== undefined) {
    return held;
  }
  const signals = env.CACHE_SIGNALS;
  const currentRecord = signals?.currentRecord;
  const hostnames = hostnamesOf(env.HOSTNAMES);
  const host: EdgeHost = {
    names: STANDALONE_NAMES,
    sharedDomain: NO_SHARED_DOMAIN,
    ownDomains: [],
    ownHostnames: hostnames,
    siteHostnames: hostnames,
    credentials: { cookies: [], headers: [] },
    functionGone: () => false,
    observer: { metric: unobserved, recordServed: unobserved, imageTransformed: unobserved },
    gates: boundGates(env),
    // Where the cache it is bound to answers what moved in a scope: a standalone cache purges no
    // copy, so the edge asks it again every moment (`ScopeSignals.announced`).
    ...(signals !== undefined && {
      scopeSignals: {
        scopeSignals: (scopeId, since) => signals.scopeSignals(scopeId, since),
        cacheTagOf: (scopeId) => `upwind-scope-${encodedScopeId(scopeId)}`,
      },
    }),
    ...(currentRecord !== undefined && {
      currentRecord: (scopeId, entryId, afterRevision) =>
        Reflect.apply(currentRecord, signals, [scopeId, entryId, afterRevision]),
    }),
  };
  hosts.set(env, host);
  return host;
}
