import type { Prerender } from '@stayingupwind/core/bundle';
import {
  hostTagOf,
  IMPLICIT_TAG_PREFIX,
  MAX_TAG_LENGTH,
  sharedShellTagOf,
} from '@stayingupwind/core/cache';
import { describe, expect, it } from 'vitest';

import type { CapturedRender } from '../src/cache/capture.ts';
import { generationClassShell, generationTagValues } from '../src/cache/generation-tags.ts';

const ENTRY_ID = 'entry-bracket-member';
const ROUTE = '/blog/[slug]';

function selected(fields: Partial<Prerender> = {}): Prerender {
  return {
    id: 'prerender-bracket',
    parentOutputId: 'output-bracket',
    groupId: 0,
    pathname: ROUTE,
    route: ROUTE,
    ...fields,
  };
}

function rendered(tags?: string): CapturedRender {
  return {
    html: new Uint8Array(),
    postponed: undefined,
    rscData: undefined,
    segments: new Map(),
    headers: tags === undefined ? {} : { 'x-next-cache-tags': tags },
    status: 200,
    cacheControl: { revalidate: 60, expire: 600 },
    data: undefined,
  };
}

describe('the implicit identities a regeneration supplies beside captured tags', () => {
  it.each([
    { kind: 'app-page', leaf: 'page' },
    { kind: 'app-route', leaf: 'route' },
  ] as const)('keeps the recorded group of a regenerated $kind', ({ kind, leaf }) => {
    const route = '/products/[id]';
    const pathname = '/products/faq';
    const tags = generationTagValues(
      { kind, route, pathname },
      rendered(`help,_N_T_/(help)/products/layout,_N_T_/(help)/products/[id]/${leaf}`),
      ENTRY_ID,
    );

    expect(tags).toContain('help');
    expect(tags).toContain('_N_T_/products/faq');
    expect(tags).toContain('_N_T_/(help)/products/layout');
    expect(tags).not.toContain('_N_T_/products/layout');
    expect(tags).not.toContain(`_N_T_/products/[id]/${leaf}`);
  });

  it('does not invent the public layout for a page owned by a parallel slot', () => {
    const tags = generationTagValues(
      { kind: 'app-page', route: ROUTE, pathname: '/blog/hello' },
      rendered('_N_T_/@latest/blog/[slug]/page'),
      ENTRY_ID,
    );
    expect(tags).toContain('_N_T_/@latest/blog/layout');
    expect(tags).toContain('_N_T_/blog/hello');
    expect(tags).not.toContain('_N_T_/blog/layout');
  });

  it.each([
    { route: ROUTE, pathname: '/blog/[literal]' },
    { route: ROUTE, pathname: '/en/blog/[literal]' },
    { route: '/[category]/[slug]', pathname: '/news/[category]' },
    { route: '/static[bracket]', pathname: '/static[bracket]' },
  ])('keeps the exact identity of concrete $pathname', ({ route, pathname }) => {
    const tags = generationTagValues({ kind: 'app-page', route, pathname }, rendered(), ENTRY_ID);

    expect(tags.has(`${IMPLICIT_TAG_PREFIX}${pathname}`)).toBe(true);
    expect(tags.has(sharedShellTagOf(ENTRY_ID))).toBe(false);
  });

  it.each([ROUTE, '/en/blog/[slug]'])(
    'leaves the unresolved shell %s without an exact identity',
    (pathname) => {
      const tags = generationTagValues(
        { kind: 'app-page', route: ROUTE, pathname },
        rendered(),
        ENTRY_ID,
      );

      expect(tags.has(`${IMPLICIT_TAG_PREFIX}${pathname}`)).toBe(false);
      expect(tags.has(sharedShellTagOf(ENTRY_ID))).toBe(true);
    },
  );

  it('unions recorded tags, including an exact native tag, without duplicating them', () => {
    const pathname = '/blog/[literal]';
    const exact = `${IMPLICIT_TAG_PREFIX}${pathname}`;
    const tags = generationTagValues(
      { kind: 'app-page', route: ROUTE, pathname },
      rendered(`product-1,${exact},product-1`),
      ENTRY_ID,
    );

    expect(tags.has('product-1')).toBe(true);
    expect([...tags].filter((tag) => tag === exact)).toHaveLength(1);
  });

  it('names a tag longer than a host takes by its digest, a path’s and a recorded one alike', async () => {
    const pathname = `/blog/${'a'.repeat(MAX_TAG_LENGTH)}`;
    const recorded = 't'.repeat(MAX_TAG_LENGTH + 1);
    const tags = generationTagValues(
      { kind: 'app-page', route: ROUTE, pathname },
      rendered(`product-1,${IMPLICIT_TAG_PREFIX}${pathname},${recorded}`),
      ENTRY_ID,
    );

    expect([...tags]).toStrictEqual([
      'product-1',
      await hostTagOf(`${IMPLICIT_TAG_PREFIX}${pathname}`),
      await hostTagOf(recorded),
      '_N_T_/layout',
      '_N_T_/blog/layout',
      '_N_T_/blog/[slug]/layout',
      '_N_T_/blog/[slug]/page',
    ]);
  });

  it('keeps the existing implicit-tag behavior of Pages Router entries', () => {
    const tags = generationTagValues(
      { kind: 'pages', route: ROUTE, pathname: '/blog/[literal]' },
      rendered('recorded-page'),
      ENTRY_ID,
    );

    expect([...tags]).toStrictEqual(['recorded-page']);
  });

  it.each([null, false, true, 'blocking'])(
    'keeps a member spelled as its placeholder when its parent fallback is %s',
    (parentFallbackMode) => {
      const descriptor = { kind: 'app-page' as const, route: ROUTE, pathname: ROUTE };
      const isClass = generationClassShell(
        descriptor,
        selected({
          routeType: 'page',
          parentFallbackMode,
        }),
      );
      const tags = generationTagValues(descriptor, rendered(), ENTRY_ID, isClass);

      expect(isClass).toBe(false);
      expect(tags.has(`${IMPLICIT_TAG_PREFIX}${ROUTE}`)).toBe(true);
      expect(tags.has(sharedShellTagOf(ENTRY_ID))).toBe(false);
    },
  );

  it.each(['shell', 'fallback'] as const)(
    'uses explicit %s metadata for the same selected entry',
    (routeType) => {
      const pathname = '/blog/member';
      const descriptor = { kind: 'app-page' as const, route: ROUTE, pathname };
      const isClass = generationClassShell(descriptor, selected({ pathname, routeType }));
      const tags = generationTagValues(descriptor, rendered(), ENTRY_ID, isClass);

      expect(isClass).toBe(true);
      expect(tags.has(`${IMPLICIT_TAG_PREFIX}${pathname}`)).toBe(false);
      expect(tags.has(sharedShellTagOf(ENTRY_ID))).toBe(true);
    },
  );

  it.each([
    { label: 'missing', shell: undefined },
    { label: 'legacy', shell: selected() },
    { label: 'another route', shell: selected({ route: '/another', parentFallbackMode: false }) },
    {
      label: 'another pathname',
      shell: selected({ pathname: '/blog/other', parentFallbackMode: false }),
    },
  ])('uses the route-aware fallback for $label metadata', ({ shell }) => {
    const descriptor = { kind: 'app-page' as const, route: ROUTE, pathname: ROUTE };
    const isClass = generationClassShell(descriptor, shell);
    const tags = generationTagValues(descriptor, rendered(), ENTRY_ID, isClass);

    expect(isClass).toBe(true);
    expect(tags.has(`${IMPLICIT_TAG_PREFIX}${ROUTE}`)).toBe(false);
    expect(tags.has(sharedShellTagOf(ENTRY_ID))).toBe(true);
  });
});
