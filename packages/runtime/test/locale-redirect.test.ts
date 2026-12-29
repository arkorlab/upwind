import { type DeploymentBundle, localeRoutingOf } from '@stayingupwind/core/bundle';
import { localeRedirectOf } from '@stayingupwind/core/request';
import { detectDomainLocale } from 'next/dist/shared/lib/i18n/detect-domain-locale.js';
import { getLocaleRedirect } from 'next/dist/shared/lib/i18n/get-locale-redirect.js';
import { getNextPathnameInfo } from 'next/dist/shared/lib/router/utils/get-next-pathname-info.js';
import { parseUrl } from 'next/dist/shared/lib/router/utils/parse-url.js';
import { removePathPrefix } from 'next/dist/shared/lib/router/utils/remove-path-prefix.js';
import { describe, expect, it } from 'vitest';

/**
 * Where a visitor of the root of an application with `i18n` is sent for the locale they prefer, held
 * to Next.js's own functions, called as its server calls them (`server/lib/router-server.ts`).
 */

type Config = Pick<DeploymentBundle['config'], 'basePath' | 'i18n' | 'trailingSlash'>;
type I18n = NonNullable<Config['i18n']>;

const PLAIN: I18n = { defaultLocale: 'en', locales: ['en', 'ja', 'pt-BR', 'zh-Hant-TW', 'fr'] };
const DOMAINS: I18n = {
  ...PLAIN,
  domains: [
    { domain: 'example.jp', defaultLocale: 'ja', http: true },
    { domain: 'example.br:8080', defaultLocale: 'pt-BR', locales: ['fr'] },
    { domain: 'example.com', defaultLocale: 'en' },
  ],
};

interface Asked {
  readonly url: string;
  readonly host?: string;
  readonly language?: string;
  readonly cookie?: string;
}

/** What `next start` answers, as its server goes about it. */
function sentByNext(config: Config, { url, host = 'app.test', language, cookie }: Asked) {
  const { basePath } = config;
  const i18n = config.i18n!;
  const nextConfig = { basePath, i18n, trailingSlash: config.trailingSlash } as never;
  const [path = ''] = url.split('?', 1);
  const bare = basePath === '' ? path : removePathPrefix(path, basePath);
  const { locale } = getNextPathnameInfo(bare, { nextConfig });
  const domainLocale = detectDomainLocale(i18n.domains as never, host);
  return getLocaleRedirect({
    defaultLocale: domainLocale?.defaultLocale ?? i18n.defaultLocale,
    ...(domainLocale !== undefined && { domainLocale }),
    ...(locale !== undefined && { pathLocale: locale }),
    headers: {
      ...(language !== undefined && { 'accept-language': language }),
      ...(cookie !== undefined && { cookie }),
    },
    nextConfig,
    urlParsed: { ...parseUrl(url), pathname: locale === undefined ? bare : `/${locale}${bare}` },
  });
}

/** What the edge and the Function answer, by what a build says of itself. */
function sentHere(config: Config, { url, host = 'app.test', language, cookie }: Asked) {
  const headers = new Headers();
  if (language !== undefined) headers.set('accept-language', language);
  if (cookie !== undefined) headers.set('cookie', cookie);
  const routing = localeRoutingOf({ config } as never);
  // The slash of the application's pages, whatever a build says of the paths it routes.
  const { trailingSlash } = config;
  return routing === undefined
    ? undefined
    : localeRedirectOf({ ...routing, trailingSlash }, new URL(`https://${host}${url}`), headers);
}

/** Each request to the root of `config`, and what each side sends it to. */
function compared(config: Config, asked: readonly Asked[]) {
  const answers = asked.map((each) => {
    const [next, here] = [sentByNext(config, each), sentHere(config, each)];
    return { ...each, next, here };
  });
  return {
    different: answers.filter(({ next, here }) => next !== here),
    sent: answers.filter(({ next }) => next !== undefined).length,
  };
}

const LANGUAGES = [
  undefined,
  '',
  'ja',
  'JA',
  'en',
  'en-US,en;q=0.9',
  'ja,en;q=0.8',
  'en;q=0.8,ja',
  'en;q=0.5,ja;q=0.9',
  'ja;q=0.5,fr;q=0.5',
  'fr;q=0.5,ja;q=0.5',
  'de,ja',
  'de',
  'de;q=1,*;q=0.5',
  '*',
  '*;q=0.1,ja;q=0.01',
  'en;q=0,*',
  'en,*;q=0.5',
  'pt',
  'pt-br',
  'pt-PT',
  'zh-TW',
  'zh',
  'zh-Hant',
  'zh-hant-tw',
  'ja;q=0',
  'ja;q=0,fr',
  'ja;q=0.0001',
  'ja;q=2',
  'ja;q=x',
  'ja;Q=0.4,fr;q=0.5',
  'ja;q=0.5;level=1',
  'ja;level=1',
  'ja;q=',
  'ja;',
  ';q=1,ja',
  ',ja',
  'ja,,fr',
  ' ja ; q=0.9 , fr ; q=1 ',
  'ja\t;q=0.9',
  'ja;q=0.9=1',
  'ja-JP',
  'ja, ja;q=0.1, fr;q=0.5',
];
const COOKIES = [
  undefined,
  'NEXT_LOCALE=ja',
  'NEXT_LOCALE=JA',
  'NEXT_LOCALE=en',
  'NEXT_LOCALE="ja"',
  'NEXT_LOCALE=pt-br',
  'NEXT_LOCALE=pt%2DBR',
  'NEXT_LOCALE=%E3%81',
  'NEXT_LOCALE=de',
  'NEXT_LOCALE=',
  'NEXT_LOCALE',
  'a=1; NEXT_LOCALE=fr; b=2',
  'NEXT_LOCALE = fr ;a=1',
  'NEXT_LOCALE=fr; NEXT_LOCALE=ja',
  'next_locale=ja',
  'XNEXT_LOCALE=ja',
];
/** Each way there is to name a locale in a request, and to name none. */
const NAMED: readonly Pick<Asked, 'cookie' | 'language'>[] = LANGUAGES.flatMap((language) =>
  COOKIES.map((cookie) => asSent({ language, cookie })),
);
/** The root, and what is not. */
const PATHS = ['/', '/?q=1&r=%20', '/index', '/index/', '/index/index', '//', '/en', '/ja/', '/a'];

describe('the redirect of the root to the locale a visitor prefers', () => {
  it.each([
    ['', false],
    ['', true],
    ['/docs', false],
    ['/docs', true],
  ])('is the one Next.js sends, under the base path %j and trailingSlash %j', (base, slash) => {
    const config = { basePath: base, trailingSlash: slash, i18n: PLAIN };
    const under = base === '' ? [] : PATHS.map((path) => `${base}${path === '/' ? '' : path}`);
    const { different, sent } = compared(
      config,
      [...PATHS, ...under].flatMap((url) => NAMED.map((named) => ({ url, ...named }))),
    );

    expect(different).toStrictEqual([]);
    expect(sent).toBeGreaterThan(500);
  });

  it('is the one Next.js sends on each domain of its own, and on another host', () => {
    const config = { basePath: '', trailingSlash: false, i18n: DOMAINS };
    const hosts = ['example.jp', 'example.br', 'example.com', 'app.test'];
    const { different, sent } = compared(
      config,
      hosts.flatMap((host) => NAMED.map((named) => ({ url: '/?q=1', host, ...named }))),
    );

    expect(different).toStrictEqual([]);
    expect(sent).toBeGreaterThan(500);
  });

  it('is none where the application asks for no detection', () => {
    const config = {
      basePath: '',
      trailingSlash: false,
      i18n: { ...PLAIN, localeDetection: false as const },
    };
    const { different, sent } = compared(config, [
      { url: '/', language: 'ja' },
      { url: '/', cookie: 'NEXT_LOCALE=ja' },
    ]);

    expect(different).toStrictEqual([]);
    expect(sent).toBe(0);
  });
});

/** The headers a request sends, of those it names. */
function asSent({
  language,
  cookie,
}: {
  readonly language: string | undefined;
  readonly cookie: string | undefined;
}): Pick<Asked, 'cookie' | 'language'> {
  return {
    ...(language !== undefined && { language }),
    ...(cookie !== undefined && { cookie }),
  };
}
