import type { ImageRequestParams, ImageSourceAddress } from '@stayingupwind/core/images';
import { dnsSpelling } from '@stayingupwind/host/domains';

import type { EdgeHost } from '../edge-host.ts';
import type { EdgeContext } from '../strategies/context.ts';

/**
 * An image's source named by a URL of the site itself, as an application writes one that builds its
 * URLs on its public address.
 *
 * `next start` fetches such a source as it fetches any other the configuration allows, over the
 * network. The edge has no way to itself there: a Worker's request to a hostname it is routed goes
 * past it, to an origin a site served from here has none of, or comes in as one more visitor's. It
 * needs none either: the URL is a path of the application, looked up, gated and routed as the path
 * alone is.
 */

/**
 * The site's hostname `url` names, or `undefined` where it is no address of the site's: the one the
 * request came in on (`asked`), or another the host says is the site's (`siteHostnames`), at the
 * port the request came in on or its scheme's own — another port may be another server. Nor is a
 * path that opens with two slashes one of the site's: read as a path alone, it names a host.
 */
export function siteHostnameOf(host: EdgeHost, url: URL, asked: URL): string | undefined {
  if ((url.port !== '' && url.port !== asked.port) || url.pathname.startsWith('//')) {
    return undefined;
  }
  const named = dnsSpelling(url.hostname);
  return [asked.hostname, ...(host.siteHostnames ?? [])].find((own) => dnsSpelling(own) === named);
}

/** What a source is asked for with: the edge at the hostname it is asked at, and what names it. */
export interface SiteSource<Named extends ImageSourceAddress = ImageRequestParams> {
  readonly sourceEdge: EdgeContext;
  readonly params: Named;
}

/**
 * The source as the edge asks for it: one named by a URL of the site as the path it is, at the
 * hostname the URL names, since a middleware or a rule may tell the site's hostnames apart, and the
 * answer is kept under the one it was given at (`imageSourceId`). Any other as it was named.
 */
export function atSite<Named extends ImageSourceAddress>(
  edge: EdgeContext,
  params: Named,
  asked: URL,
): SiteSource<Named> {
  if (!params.isAbsolute) {
    return { sourceEdge: edge, params };
  }
  const url = new URL(params.href);
  const previewHost = siteHostnameOf(edge.host, url, asked);
  if (previewHost === undefined) {
    return { sourceEdge: edge, params };
  }
  return {
    sourceEdge: { ...edge, forwarding: { ...edge.forwarding, previewHost } },
    params: { ...params, href: `${url.pathname}${url.search}`, isAbsolute: false },
  };
}
