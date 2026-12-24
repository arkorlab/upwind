import type { HeaderRule, ManifestI18n, ReservedRoute } from '@stayingupwind/core/manifest';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { createEdgeMemory } from '../src/memory/caches.ts';
import { handleStandalone, standaloneRuntime } from '../src/standalone/index.ts';
import { navigation, pprDocument, seedSite, type SiteOptions } from './helpers/site.ts';

/**
 * The rules of `next.config` in an application with `i18n`, on a page and a file the edge holds.
 * `next build` has a rule ask for a locale in front of the path it names, and Next.js's router puts
 * the default one there before it tries any (`routedPathsOf`). Tried on the path as it was asked
 * for, a redirect that guards a page claimed no request for it, and the page was served; and it went
 * out without the headers the application puts on it.
 */

const PAGE = '/members';
const FILE = '/report.txt';
const FRAMED = 'x-frame-options';
const I18N: ManifestI18n = { basePath: '', locales: ['en', 'fr'], defaultLocale: 'en' };

/** `source` as path-to-regexp escapes it, which `next build` compiles a rule with. */
function escaped(source: string): string {
  return source.replaceAll(/[./]/gu, String.raw`\$&`);
}

/** `source`, as Next.js 16.5 compiles it for an application with `i18n`. */
function localized(source: string): string {
  return String.raw`^(?:\/(en|fr))${escaped(source)}(?:\/)?$`;
}

/** The page's own path with no locale: a source with `locale: false`, or of a rule of `next build`. */
const LITERAL = String.raw`^${escaped(PAGE)}(?:\/)?$`;

type Rules = Pick<
  SiteOptions,
  'fileHeaders' | 'foldedHeaderRules' | 'headerRules' | 'i18n' | 'reservedRoutes'
>;

/**
 * What the edge answers a navigation to `path` with: what it holds — or, of a request it leaves to
 * the application's Function, the redirect the Function answers with.
 */
async function asked(rules: Rules, path: string, headers: Record<string, string> = {}) {
  const { pointer } = await seedSite({
    document: pprDocument(),
    pathname: PAGE,
    files: { [FILE]: 'the report' },
    i18n: I18N,
    ...rules,
  });
  const site = { ...env, POINTER: JSON.stringify(pointer) };
  const ctx = createExecutionContext();
  const runtime = standaloneRuntime(site, {
    memory: createEdgeMemory(() => Date.now()),
    dispatchApp: () =>
      Promise.resolve(new Response(null, { status: 307, headers: { location: '/login' } })),
  });
  const response = await handleStandalone(navigation(path, { headers }), site, ctx, runtime);
  const body = await response.text();
  await waitOnExecutionContext(ctx);
  return { status: response.status, headers: response.headers, body };
}

describe('a page a rule ahead of the filesystem claims', () => {
  const guard: ReservedRoute = {
    sourceRegex: localized(PAGE),
    missing: [{ type: 'cookie', key: 'session' }],
    beforeFiles: true,
  };

  it('is its Function’s to answer, asked for without a locale', async () => {
    await expect(asked({ reservedRoutes: [guard] }, PAGE)).resolves.toMatchObject({
      status: 307,
      body: '',
    });
  });

  it('is served where the rule’s condition leaves the request alone', async () => {
    const { body, status } = await asked({ reservedRoutes: [guard] }, PAGE, {
      cookie: 'session=1',
    });

    expect(status).toBe(200);
    expect(body).toContain('Loading…');
  });

  it('is served past a rule that names another path, or this one with `locale: false`', async () => {
    const others = [
      { ...guard, sourceRegex: localized('/account') },
      { ...guard, sourceRegex: LITERAL },
    ];

    await expect(asked({ reservedRoutes: others }, PAGE)).resolves.toMatchObject({ status: 200 });
  });

  /** One `next build` writes itself the router tries with the default locale taken out again. */
  it('is its Function’s where a rule next build wrote itself claims it as it is asked for', async () => {
    const own: ReservedRoute = { ...guard, sourceRegex: LITERAL, internal: true };

    await expect(asked({ reservedRoutes: [own] }, PAGE)).resolves.toMatchObject({ status: 307 });
  });

  /** The host's own default locale is the one the router puts in front of the path. */
  it('is judged behind the locale of the domain it is asked for on', async () => {
    const french = { ...guard, sourceRegex: String.raw`^\/fr\/members(?:\/)?$` };
    const domains = [{ domain: 'site.example', defaultLocale: 'fr' }];
    const reservedRoutes = [french];

    await expect(asked({ reservedRoutes }, PAGE)).resolves.toMatchObject({ status: 200 });
    await expect(
      asked({ reservedRoutes, i18n: { ...I18N, domains } }, PAGE),
    ).resolves.toMatchObject({ status: 307 });
  });
});

describe('the headers a rule sets', () => {
  const denied = { [FRAMED]: 'DENY' };
  const beta: HeaderRule['has'] = [{ type: 'cookie', key: 'beta' }];

  it.each([PAGE, FILE])('are laid on what the edge answers with: %s', async (path) => {
    const headerRules = [{ sourceRegex: localized(path), headers: denied }];

    const { headers, status } = await asked({ headerRules }, path);

    expect(status).toBe(200);
    expect(headers.get(FRAMED)).toBe('DENY');
  });

  it.each([PAGE, FILE])('are laid by the condition of the rule: %s', async (path) => {
    const headerRules = [{ sourceRegex: localized(path), has: beta, headers: denied }];

    const without = await asked({ headerRules }, path);
    const within = await asked({ headerRules }, path, { cookie: 'beta=1' });

    expect(without.headers.has(FRAMED)).toBe(false);
    expect(within.headers.get(FRAMED)).toBe('DENY');
  });

  /**
   * Its files store what the unconditional rules set, and its manifest those rules apart, for an edge
   * that does not judge them. This one does, so neither takes the place of a rule judged after them.
   */
  it.each([PAGE, FILE])(
    'are the rules’ last word, whatever is stored beside them: %s',
    async (path) => {
      const framed = { sourceRegex: localized(path), headers: { [FRAMED]: 'SAMEORIGIN' } };

      const { headers } = await asked(
        {
          headerRules: [framed, { sourceRegex: localized(path), has: beta, headers: denied }],
          foldedHeaderRules: [framed],
          fileHeaders: { [FILE]: framed.headers },
        },
        path,
        { cookie: 'beta=1' },
      );

      expect(headers.get(FRAMED)).toBe('DENY');
    },
  );
});
