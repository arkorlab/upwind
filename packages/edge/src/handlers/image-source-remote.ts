import {
  allowedImageDestination,
  IMAGE_SOURCE_HEADERS,
  type ImagesConfig,
} from '@stayingupwind/core/images';
import { REDIRECT_STATUSES } from '@stayingupwind/core/request';
import { isDeadlineError, releaseStream } from '@stayingupwind/core/util';
import { dnsSpelling, isUnderAnyDomain } from '@stayingupwind/host/domains';

import type { EdgeContext } from '../strategies/context.ts';
import {
  abandoned,
  accepted,
  refused,
  SOURCE_FETCH_BUDGET_MS,
  SOURCE_READ,
  SOURCE_REFUSED,
  sourceLimit,
  type SourceResult,
  timedOut,
  UPSTREAM_INVALID,
} from './image-source-result.ts';
import { imageWithin, releaseLateSource } from './image-stream.ts';

/** An image's source on the internet, fetched from another host than the site's. */

const HTTP_BAD_REQUEST = 400;
const HTTP_LOOP_DETECTED = 508;

/** What a source of the internet is fetched with. */
interface RemoteContext {
  readonly edge: EdgeContext;
  readonly config: ImagesConfig;
  /** The optimizer's caller: no source remains wanted after it leaves. */
  readonly signal: AbortSignal;
}

/**
 * A URL the optimizer will not fetch: off the web, at a local address the configuration does not
 * allow (as Next.js judges each hop), or in the edge's own host — every name under a domain it
 * answers on (`ownDomains`), each hostname it answers on (`ownHostnames`), and the hostname this
 * request came in on, which a site's own domain routes here as well. Each however it is spelled: a
 * fully qualified name is the host it names.
 */
function destinationRefused(target: URL, edge: EdgeContext, config: ImagesConfig): boolean {
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return true;
  }
  if (!allowedImageDestination(config, target)) {
    return true;
  }
  const hostname = dnsSpelling(target.hostname);
  return (
    isUnderAnyDomain(hostname, edge.host.ownDomains) ||
    edge.host.ownHostnames?.some((own) => dnsSpelling(own) === hostname) === true ||
    hostname === dnsSpelling(edge.forwarding.previewHost)
  );
}

/**
 * One hop of a remote fetch: the response, or the refusal it amounts to. A budget the earlier
 * hops used up is a refusal before the request goes out, not a request sent and abandoned.
 */
async function fetchHop(
  { edge, signal }: RemoteContext,
  url: URL,
  deadline: number,
  requests: number,
): Promise<Response | SourceResult> {
  if (signal.aborted) {
    return abandoned(requests);
  }
  const remaining = deadline - edge.runtime.now();
  if (remaining <= 0) {
    return timedOut(requests);
  }
  // A hop past the budget is let go, not left holding a connection behind the refusal.
  const controller = new AbortController();
  let answer: Promise<Response> | undefined;
  try {
    answer = edge.runtime.fetchImpl(
      new Request(url.href, {
        headers: IMAGE_SOURCE_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.any([signal, controller.signal]),
      }),
    );
    return await imageWithin(answer, signal, remaining, SOURCE_READ);
  } catch (error) {
    controller.abort(error);
    if (answer !== undefined) {
      releaseLateSource(answer);
    }
    return isDeadlineError(error)
      ? timedOut(requests + 1)
      : refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID, requests + 1);
  }
}

/** Where a redirect points, when it is one the optimizer follows. */
function redirectTarget(response: Response, from: URL): URL | undefined {
  const location = response.headers.get('location');
  if (location === null || !REDIRECT_STATUSES.has(response.status)) {
    return undefined;
  }
  return URL.canParse(location, from.href) ? new URL(location, from) : undefined;
}

/**
 * A URL of the internet, its redirects followed as Next.js follows them: up to the configured
 * count, and without checking each hop against the patterns again — but never off the web, and
 * never back into this edge.
 */
export async function fetchRemote(remote: RemoteContext, href: string): Promise<SourceResult> {
  const { edge, config } = remote;
  const deadline = edge.runtime.now() + SOURCE_FETCH_BUDGET_MS;
  let url = new URL(href);
  // The same judgment a redirect gets, on the destination the caller named. The patterns say which
  // hosts an application meant to allow; they say nothing about where those hosts point, and what
  // is kept of a URL is kept for every project that names it, which no site's own answer may be. A
  // source at the site's own host is no URL of the internet by now (`atSite`).
  if (destinationRefused(url, edge, config)) {
    return refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID, 0);
  }
  let requests = 0;
  for (let hops = config.maximumRedirects; ; hops -= 1) {
    // `fetchHop` is given the count so far, and counts its own request once it has made it.
    const hop = await fetchHop(remote, url, deadline, requests);
    if (!(hop instanceof Response)) {
      return hop;
    }
    requests += 1;
    const target = redirectTarget(hop, url);
    if (target === undefined) {
      if (!hop.ok) {
        releaseStream(hop.body, SOURCE_REFUSED);
        return refused(hop.status, UPSTREAM_INVALID, requests);
      }
      return accepted(hop, sourceLimit(config), UPSTREAM_INVALID, requests);
    }
    releaseStream(hop.body, 'image source redirected');
    if (hops === 0) {
      return refused(HTTP_LOOP_DETECTED, UPSTREAM_INVALID, requests);
    }
    if (destinationRefused(target, edge, config)) {
      return refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID, requests);
    }
    url = target;
  }
}
