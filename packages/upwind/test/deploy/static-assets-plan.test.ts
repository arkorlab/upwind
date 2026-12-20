import type { Prerender } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import { staticAssetsPlan } from '../../src/deploy/static-assets-plan.ts';
import { bundleOf, deployableFunction, projectDir } from './bundle.ts';

function page(pathname: string, contentType: string): Prerender {
  return {
    id: pathname,
    pathname,
    route: '/about',
    parentOutputId: 'about',
    groupId: 0,
    body: { sha256: 'a'.repeat(64), byteLength: 12, contentType },
    routeType: 'page',
    response: 'complete',
    compute: 'static',
    initialRevalidate: false,
  };
}

function fixture() {
  return bundleOf(deployableFunction(projectDir()), {
    entrypoints: [{ id: 'about', kind: 'app-page', pathname: '/about' }],
    prerenders: [page('/about', 'text/html'), page('/about.rsc', 'text/x-component')],
  });
}

const NO_ACTIONS = { node: {}, edge: {} };

describe('static assets plan', () => {
  it('accepts a complete page with its client payload', () => {
    expect(staticAssetsPlan(fixture(), NO_ACTIONS)).toMatchObject({
      problems: [],
      pages: 1,
      payloads: 1,
    });
  });

  it('refuses a page with no client payload', () => {
    const bundle = { ...fixture(), prerenders: [page('/about', 'text/html')] };

    expect(staticAssetsPlan(bundle, NO_ACTIONS).problems).toContain(
      'no complete static page and client payload found for /about',
    );
  });

  it('refuses ISR', () => {
    const bundle = fixture();
    bundle.prerenders[0] = { ...page('/about', 'text/html'), initialRevalidate: 60 };

    expect(staticAssetsPlan(bundle, NO_ACTIONS).problems).toContain(
      'ISR requires a runtime for /about',
    );
  });

  it('refuses Server Actions and unknown action metadata', () => {
    expect(staticAssetsPlan(fixture(), { node: { action: {} }, edge: {} }).problems).toContain(
      'Next.js Server Actions require a runtime',
    );
    expect(staticAssetsPlan(fixture(), {}).problems).toContain(
      'cannot verify the absence of Next.js Server Actions',
    );
  });

  it('refuses a route that needs on-demand rendering', () => {
    const bundle = fixture();
    bundle.entrypoints.push({ id: 'blog', kind: 'app-page', pathname: '/blog/[slug]' });

    expect(staticAssetsPlan(bundle, NO_ACTIONS).problems).toContain(
      'no complete static page and client payload found for /blog/[slug]',
    );
  });
});
