/**
 * What a followed link means, read from the page rather than wired into every link.
 *
 * A link's **placement** is the nearest region around it that says where it is
 * (`data-track-placement`, or a landing section's `data-track-section`): the header, the hero, the
 * sidebar, the pager. A link's **target**, when it leaves the site, is read from its URL. So a link
 * added to any of those regions is measured the day it is written, with nothing to remember.
 */

import type { LinkPlacement, OutboundTarget } from './events.ts';

const PLACEMENT_SELECTOR = '[data-track-placement], [data-track-section]';

/** The placement of an element, from the nearest region that names one. */
export function placementOf(element: Element): LinkPlacement {
  const region = element.closest(PLACEMENT_SELECTOR);
  const value =
    region?.getAttribute('data-track-placement') ?? region?.getAttribute('data-track-section');
  // The attribute is written by this site's own components, each from the `LinkPlacement` union.
  return (value ?? 'other') as LinkPlacement;
}

/** The repository this site is about, as its links spell it. */
const REPOSITORY_PATH = '/arkorlab/upwind';

/** Where a link that leaves the site goes, and the npm package it names, if it names one. */
export function classifyOutbound(url: URL): {
  readonly target: OutboundTarget;
  readonly packageName?: string;
} {
  const host = url.hostname.replace(/^www\./u, '');
  const path = url.pathname.replace(/\/+$/u, '');
  if (host === 'github.com') {
    if (path === REPOSITORY_PATH) {
      return { target: 'github_repository' };
    }
    if (!path.startsWith(`${REPOSITORY_PATH}/`)) {
      // One segment is an account: somebody on the community page. Which one is not said.
      return { target: /^\/[^/]+$/u.test(path) ? 'github_profile' : 'github_other' };
    }
    const rest = path.slice(REPOSITORY_PATH.length + 1);
    if (rest === 'issues' || rest.startsWith('issues/')) {
      return { target: 'github_issues' };
    }
    if (rest === 'pulls' || rest.startsWith('pull/')) {
      return { target: 'github_pull_requests' };
    }
    if (rest.endsWith('/CONTRIBUTING.md')) {
      return { target: 'github_contributing' };
    }
    if (/\/LICENSE[^/]*$/u.test(rest)) {
      return { target: 'github_license' };
    }
    if (rest.startsWith('edit/')) {
      return { target: 'github_edit' };
    }
    if (rest.startsWith('tree/') || rest.startsWith('blob/')) {
      return { target: 'github_source' };
    }
    return { target: 'github_other' };
  }
  if (host === 'npmjs.com') {
    const name = /^\/package\/((?:@[^/]+\/)?[^/]+)/u.exec(path)?.[1];
    return name === undefined
      ? { target: 'npm_other' }
      : { target: 'npm_package', packageName: decodeURIComponent(name) };
  }
  if (host === 'discord.gg' || host === 'discord.com') {
    return { target: 'discord' };
  }
  if (host === 'claude.ai') {
    return { target: 'claude' };
  }
  if (host === 'chatgpt.com') {
    return { target: 'chatgpt' };
  }
  return { target: 'other' };
}
