import { describe, expect, it } from 'vitest';

import { edgeServedRewrites } from '../src/bundle/build-serving.ts';
import type { DeploymentBundle } from '../src/bundle/schema.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/** Too large to travel with the Function, so only the edge can answer a rewrite to it. */
const LARGE = 100_000_000;

function firstOf<T>(outputs: readonly T[]): T {
  const [first] = outputs;
  if (first === undefined) {
    throw new Error('the fixture has one');
  }
  return first;
}

function bundleOf(rules: DeploymentBundle['routing']['afterFiles']): DeploymentBundle {
  const bundle = fixtureBundle();
  const blob = { ...firstOf(bundle.staticFiles).blob, byteLength: LARGE };
  bundle.staticFiles = ['/icon%402x.png', '/taken%402x.png'].map((pathname) => {
    return {
      pathname,
      blob,
      immutable: false,
      public: true,
    };
  });
  bundle.routing.beforeMiddleware = [];
  bundle.routing.beforeFiles = [];
  bundle.routing.afterFiles = rules;
  return bundle;
}

function rule(
  source: string,
  destination: string,
): Record<'source' | 'sourceRegex' | 'destination', string> {
  return { source, sourceRegex: `^${source}$`, destination };
}

describe('the rewrites the edge serves as files', () => {
  it('finds a file its destination names unescaped, as the rule is written', () => {
    const served = edgeServedRewrites(bundleOf([rule('/icon', '/icon@2x.png')]));

    expect(served.map(({ pathname, file }) => [pathname, file.pathname])).toStrictEqual([
      ['/icon', '/icon%402x.png'],
    ]);
  });

  it('leaves a destination a later beforeFiles rule rewrites on to the router', () => {
    const bundle = bundleOf([]);
    const icon = rule('/icon', '/icon@2x.png');
    bundle.routing.beforeFiles = [icon];

    expect(edgeServedRewrites(bundle)).toHaveLength(1);

    bundle.routing.beforeFiles = [icon, rule('/icon@2x.png', '/elsewhere')];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('leaves a source a file already answers to that file', () => {
    const bundle = bundleOf([rule('/taken@2x.png', '/icon@2x.png')]);

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('leaves a source a page of its own answers to that page, as Next.js finds one escaped', () => {
    const bundle = bundleOf([rule('/about@us', '/icon@2x.png')]);
    const page = firstOf(bundle.entrypoints);
    bundle.entrypoints = [...bundle.entrypoints, { ...page, pathname: '/about%40us' }];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('serves a source that is a member’s name only once escaped, which Next.js finds no member by', () => {
    const bundle = bundleOf([rule('/post/a@b', '/icon@2x.png')]);
    const member = firstOf(bundle.prerenders);
    bundle.prerenders = [{ ...member, pathname: '/post/a%40b', route: '/post/[slug]' }];

    expect(edgeServedRewrites(bundle).map(({ pathname }) => pathname)).toStrictEqual(['/post/a@b']);
  });

  it('finds no page by a destination that writes its name another way, as Next.js answers it 404', () => {
    const bundle = bundleOf([
      rule('/own', '/about%40us'),
      rule('/unescaped', '/about@us'),
      rule('/escaped', '/about%2540us'),
      rule('/html', '/about@us.html'),
      rule('/decoded', '/ab%6Fut.html'),
    ]);
    const { blob } = firstOf(bundle.staticFiles);
    // Pages, where nothing but where they are from says so.
    bundle.staticFiles = ['/about%40us', '/about%40us.html', '/about.html'].map((pathname) => {
      return {
        pathname,
        blob,
        immutable: false,
      };
    });

    expect(edgeServedRewrites(bundle).map(({ pathname }) => pathname)).toStrictEqual(['/own']);
  });

  it('finds what the build put under `_next` by its name decoded, and by no name unescaped', () => {
    const bundle = bundleOf([
      rule('/chunk', '/base/_next/static/%5Bslug%5D.js'),
      rule('/escape', '/base/_next/static/a@b.js'),
    ]);
    const { blob } = firstOf(bundle.staticFiles);
    bundle.config.basePath = '/base';
    bundle.staticFiles = ['[slug].js', 'a%40b.js'].map((name) => {
      return {
        pathname: `/base/_next/static/${name}`,
        blob,
        immutable: true,
      };
    });

    expect(edgeServedRewrites(bundle).map(({ pathname }) => pathname)).toStrictEqual(['/chunk']);
  });

  it('finds the file its destination names decoded ahead of the one it names escaped', () => {
    const bundle = bundleOf([rule('/@app/file', '/@app/a%2520b.txt')]);
    const file = firstOf(bundle.staticFiles);
    const decoded = { ...file, pathname: '/@app/a%20b.txt' };
    const escaped = { ...file, pathname: '/@app/a%252520b.txt' };
    bundle.config.basePath = '/@app';
    bundle.staticFiles = [escaped, decoded];

    expect(edgeServedRewrites(bundle).map((served) => served.file.pathname)).toStrictEqual([
      '/@app/a%20b.txt',
    ]);

    // One the Function carries is the router's to answer, and no reason to serve the other.
    bundle.staticFiles = [escaped, { ...decoded, blob: { ...file.blob, byteLength: 5 } }];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('decodes no base path its destination writes escaped', () => {
    const bundle = bundleOf([rule('/base/file', '/b%61se/icon.png')]);
    const file = firstOf(bundle.staticFiles);
    bundle.config.basePath = '/base';
    bundle.staticFiles = [{ ...file, pathname: '/base/icon.png' }];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('serves a source outside the base path that only escaping it writes under it', () => {
    const bundle = bundleOf([rule('/@app/taken.png', '/%40app/icon.png')]);
    const file = firstOf(bundle.staticFiles);
    bundle.config.basePath = '/%40app';
    bundle.staticFiles = [
      { ...file, pathname: '/%40app/icon.png' },
      { ...file, pathname: '/%40app/taken.png' },
    ];

    expect(edgeServedRewrites(bundle).map(({ pathname }) => pathname)).toStrictEqual([
      '/@app/taken.png',
    ]);
  });

  it('escapes no base path its destination writes unescaped', () => {
    const bundle = bundleOf([rule('/%40app/file', '/@app/icon.png')]);
    const file = firstOf(bundle.staticFiles);
    bundle.config.basePath = '/%40app';
    bundle.staticFiles = [{ ...file, pathname: '/%40app/icon.png' }];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('leaves a source that is a file’s or a page’s name once decoded to that file or page', () => {
    const bundle = bundleOf([
      rule('/manual%2Epdf', '/icon%402x.png'),
      rule('/ab%6Fut', '/icon%402x.png'),
      rule('/post/%61bc', '/icon%402x.png'),
    ]);
    const file = firstOf(bundle.staticFiles);
    const page = firstOf(bundle.entrypoints);
    const member = firstOf(bundle.prerenders);
    bundle.staticFiles = [...bundle.staticFiles, { ...file, pathname: '/manual.pdf' }];
    bundle.entrypoints = [...bundle.entrypoints, { ...page, pathname: '/about' }];
    bundle.prerenders = [{ ...member, pathname: '/post/abc', route: '/post/[slug]' }];

    expect(edgeServedRewrites(bundle).map(({ pathname }) => pathname)).toStrictEqual([
      '/post/%61bc',
    ]);
  });

  it.each([
    ['past ASCII', '/写真.png', '/%E5%86%99%E7%9C%9F.png'],
    ['past ASCII, and escaped', '/%E5%86%99%E7%9C%9F.png', '/%E5%86%99%E7%9C%9F.png'],
    ['with a character a URL escapes', '/a^b.png', '/a%5Eb.png'],
    ['behind segments a URL resolves', '/dir/%2e%2e/a%5Eb.png', '/a%5Eb.png'],
    ['unescaped, behind segments a URL resolves', '/dir@/../icon@2x.png', '/icon%402x.png'],
  ])('finds the file its destination names %s, as the router sets it on the URL', (_, to, name) => {
    const bundle = bundleOf([rule('/to', to)]);
    const file = firstOf(bundle.staticFiles);
    bundle.staticFiles = [{ ...file, pathname: name }];

    expect(edgeServedRewrites(bundle).map((served) => served.file.pathname)).toStrictEqual([name]);
  });

  it('asks a later beforeFiles rule of the path its destination is set as', () => {
    const bundle = bundleOf([]);
    const file = firstOf(bundle.staticFiles);
    bundle.staticFiles = [{ ...file, pathname: '/%E5%86%99.png' }];
    bundle.routing.beforeFiles = [rule('/to', '/写.png'), rule('/%E5%86%99.png', '/elsewhere')];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });

  it('finds no file by a segment of its destination a URL resolves away', () => {
    const bundle = bundleOf([rule('/dots', '/dir@/%2e%2e/icon.png')]);
    const file = firstOf(bundle.staticFiles);
    bundle.staticFiles = [{ ...file, pathname: '/dir%40/%252e%252e/icon.png' }];

    expect(edgeServedRewrites(bundle)).toStrictEqual([]);
  });
});
