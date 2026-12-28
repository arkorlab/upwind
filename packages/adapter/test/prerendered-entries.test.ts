import path from 'node:path';

import type { Prerender } from '@stayingupwind/core/bundle';
import { describe, expect, it } from 'vitest';

import type { RouteCode } from '../src/collect.ts';
import { prerenderedEntries } from '../src/prerendered-entries.ts';
import { type Project, projectWith } from './packages.ts';

const NEVER_AGAIN = { initialRevalidate: false } as const;

/** A page the build made of a route. */
function madeOf(route: string, more: Partial<Prerender> = NEVER_AGAIN): Prerender {
  return { id: route, pathname: route, route, parentOutputId: route, groupId: 1, ...more };
}

/** What is said of a route `id`, of which the build made `pages`. */
async function saidOf(
  { root }: Project,
  id: string,
  pages: readonly Prerender[],
): Promise<'open' | 'whole' | undefined> {
  const distDir = path.join(root, '.next');
  const module = { id, filePath: path.join(distDir, 'server/app', id, 'page.js') };
  const route: RouteCode = {
    id,
    kind: 'app-page',
    module,
    edge: undefined,
    chunks: [],
    wasm: [],
    assets: {},
  };
  const { whole, open } = await prerenderedEntries([route], pages, distDir);
  if (whole.has(id)) return 'whole';
  return open.has(id) ? 'open' : undefined;
}

describe('the entries whose pages were all made as the application was built', () => {
  it.each<[string, string, Prerender[]]>([
    ['a page', '/about', [madeOf('/about')]],
    [
      'one with parameters, which takes no others',
      '/blog/[slug]',
      [madeOf('/blog/[slug]', { ...NEVER_AGAIN, parentFallbackMode: false })],
    ],
  ])('are %s', async (_title, id, pages) => {
    await using project = await projectWith({});

    await expect(saidOf(project, id, pages)).resolves.toBe('whole');
  });

  it.each<[string, string, Prerender[]]>([
    [
      'with parameters the build was not given',
      '/blog/[slug]',
      [madeOf('/blog/[slug]', { ...NEVER_AGAIN, parentFallbackMode: null })],
    ],
    [
      'whose pages may each have a part made as it is asked for',
      '/about',
      [madeOf('/about', { ...NEVER_AGAIN, renderingMode: 'PARTIALLY_STATIC' })],
    ],
  ])('may be asked for a page of one %s', async (_title, id, pages) => {
    await using project = await projectWith({});

    await expect(saidOf(project, id, pages)).resolves.toBe('open');
  });

  it.each<[string, Prerender[]]>([
    ['none of whose pages was', []],
    ['whose page is made anew after a time', [madeOf('/about', { initialRevalidate: 60 })]],
    [
      'whose page is finished as it is asked for',
      [
        madeOf('/about', {
          ...NEVER_AGAIN,
          postponed: { sha256: 'a', byteLength: 1, contentType: 'text/plain' },
        }),
      ],
    ],
  ])('are not one %s', async (_title, pages) => {
    await using project = await projectWith({});

    await expect(saidOf(project, '/about', pages)).resolves.toBeUndefined();
  });

  it('are not one with a Server Action, which runs as a visitor asks', async () => {
    await using project = await projectWith({
      '.next/server/server-reference-manifest.json': JSON.stringify({
        node: { '00aa': { workers: { 'app/contact/page': {} } } },
        edge: {},
      }),
    });

    await expect(saidOf(project, '/contact', [madeOf('/contact')])).resolves.toBeUndefined();
    await expect(saidOf(project, '/about', [madeOf('/about')])).resolves.toBe('whole');
  });
});
