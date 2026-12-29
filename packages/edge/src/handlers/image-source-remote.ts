import {
  allowedImageDestination,
  IMAGE_SOURCE_HEADERS,
  type ImagesConfig,
  isLocalAddress,
  redirectedSource,
} from '@stayingupwind/core/images';
import { isDeadlineError, releaseStream } from '@stayingupwind/core/util';
import { dnsSpelling, isUnderAnyDomain } from '@stayingupwind/host/domains';

import type { EdgeContext } from '../strategies/context.ts';
import {
  abandoned,
  accepted,
  HTTP_LOOP_DETECTED,
  refused,
  SOURCE_READ,
  SOURCE_REDIRECTED,
  SOURCE_REFUSED,
  sourceLimit,
  type SourceResult,
  timedOut,
  UPSTREAM_INVALID,
} from './image-source-result.ts';
import { imageWithin, releaseLateSource } from './image-stream.ts';

/** An image's source on the internet, fetched from another host than the site's. */

const HTTP_BAD_REQUEST = 400;

/** What a source of the internet is fetched with. */
interface RemoteContext {
  readonly edge: EdgeContext;
  readonly config: ImagesConfig;
  /** The URL the client asked at. */
  readonly url: string;
  /** The optimizer's caller: no source remains wanted after it leaves. */
  readonly signal: AbortSignal;
  /** When the source's budget is spent, every redirect's included. */
  readonly deadline: number;
}

/** What came before a source's URL was asked for. */
export interface Followed {
  /** How many redirects it may still lead through. */
  readonly hops: number;
  /** The requests made for the source already, which its result counts. */
  readonly earlier: number;
}

/**
 * A URL the optimizer will not fetch: off the web, at a local address the configuration does not
 * allow (as Next.js judges each hop), or in the edge's own host — every name under a domain it
 * answers on (`ownDomains`), each hostname it answers on (`ownHostnames`), and the hostname this
 * request came in on, which a site's own domain routes here as well. Each however it is spelled: a
 * fully qualified name is the host it names. On a machine of its own the edge is one port of it
 * alone, and another is a server beside it, as an application's is beside its preview.
 */
function destinationRefused(target: URL, { edge, config, url }: RemoteContext): boolean {
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return true;
  }
  if (!allowedImageDestination(config, target)) {
    return true;
  }
  if (isLocalAddress(target.hostname) && target.port !== new URL(url).port) {
    return false;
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
  { edge, signal, deadline }: RemoteContext,
  url: URL,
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

/**
 * A URL of the internet, its redirects followed as Next.js follows them: up to the configured
 * count, and without checking each hop against the patterns again — but never off the web, and
 * never back into this edge.
 */
export async function fetchRemote(
  remote: RemoteContext,
  href: string,
  followed: Followed,
): Promise<SourceResult> {
  const { config } = remote;
  let requests = followed.earlier;
  let url = new URL(href);
  // The same judgment a redirect gets, on the destination the caller named. The patterns say which
  // hosts an application meant to allow; they say nothing about where those hosts point, and what
  // is kept of a URL is kept for every project that names it, which no site's own answer may be. A
  // source at the site's own host is no URL of the internet by now (`atSite`).
  if (destinationRefused(url, remote)) {
    return refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID, requests);
  }
  for (let { hops } = followed; ; hops -= 1) {
    // `fetchHop` is given the count so far, and counts its own request once it has made it.
    const hop = await fetchHop(remote, url, requests);
    if (!(hop instanceof Response)) {
      return hop;
    }
    requests += 1;
    const location = redirectedSource(hop, url.href);
    if (location === undefined) {
      if (!hop.ok) {
        releaseStream(hop.body, SOURCE_REFUSED);
        return refused(hop.status, UPSTREAM_INVALID, requests);
      }
      return accepted(hop, sourceLimit(config), UPSTREAM_INVALID, requests);
    }
    releaseStream(hop.body, SOURCE_REDIRECTED);
    if (hops === 0) {
      return refused(HTTP_LOOP_DETECTED, UPSTREAM_INVALID, requests);
    }
    url = new URL(location, url);
    if (destinationRefused(url, remote)) {
      return refused(HTTP_BAD_REQUEST, UPSTREAM_INVALID, requests);
    }
  }
}
