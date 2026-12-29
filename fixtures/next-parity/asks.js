import { SETTINGS } from './settings.js';

/**
 * What the deployment and `next start` are both asked, under a setting. Each path is asked as a
 * command asks it and as a browser opens it, since the edge answers a stored page to a browser
 * alone; with a slash at its end and without; and behind each locale, where there are any.
 */
const PATHS = [
  // Pages, handlers and files by their own path, and what of the request they are handed.
  '/',
  '/about',
  '/about?lang=ja',
  '/app-page',
  '/app-seen?a=1&a=2',
  '/seen?a=1&a=2',
  '/article/first',
  `/article/${encodeURIComponent('最新')}`,
  '/article/not-built',
  '/initial',
  '/started/1',
  '/written/1',
  '/shown/a/b?x=1',
  '/item/first',
  '/item/another',
  '/app-handler',
  '/handled/1?x=1',
  '/made',
  '/api/hello',
  '/api/any/1?x=1',
  '/hello.txt',
  '/hello.txt?lang=ja',
  '/kept/file.txt',
  '/nothing',
  // A page answers the one path its name is written as, and no other case or spelling of it.
  '/ABOUT',
  '/%61bout',
  '/article%2Ffirst',
  // Rules that rewrite, ahead of the files and behind them, to each kind of thing there is.
  '/ahead.txt',
  '/company',
  '/find/term?page=2',
  '/find-app/term?page=2',
  '/health',
  '/health-app',
  '/readme',
  '/gone',
  '/anything/at/all',
  // Rules that redirect: ahead of the proxy, past ASCII, and with a parameter there and left out.
  '/old',
  '/latest',
  '/news',
  '/news/a/b?q=1',
  '/kept/about',
  '/only',
  // What the proxy rewrites onto a path that a redirect claims.
  '/open',
  '/open/about?q=1',
  '/open/props',
  '/open/static',
  '/open/app',
  '/open/handler',
  '/open/file.txt',
  '/open/nothing',
];

/** Pages by the name of their props, which a client navigation asks for. */
const PROPS = [
  'index',
  'about',
  'seen',
  'article/first',
  'article/not-built',
  'initial',
  'started/1',
  'written/1',
  'shown/a/b',
  'company',
  'find/term',
  'open/about',
  'open/props',
  'open/static',
  'open/nothing',
  'nothing',
];

/** What the answer to a path depends on besides it. */
const CONDITIONS = [
  { path: '/about', host: 'example.test' },
  { path: '/about', host: 'www.example.test' },
  { path: '/about?canonical=1', host: 'example.test' },
  { path: '/about?canonical=1', host: 'www.example.test' },
  { path: '/hello.txt', host: 'example.test' },
  { path: '/hello.txt', host: 'www.example.test' },
  { path: '/about', headers: { 'x-plan': 'beta' } },
  { path: '/about', headers: { 'x-plan': 'beta-2' } },
  { path: '/hello.txt', headers: { 'x-plan': 'beta-2' } },
  { path: '/about', headers: { 'x-closed': '1' } },
  { path: '/closed', headers: { 'x-closed': '1' } },
  { path: '/_next/static/parity/_buildManifest.js', headers: { 'x-closed': '1' } },
  { path: '/api/hello', headers: { cookie: 'token; a=1; b' } },
  { path: '/seen', headers: { cookie: 'token; a=1; b' } },
  { path: '/data.json.br', headers: { 'accept-encoding': 'br' } },
];

/** The root, as visitors who prefer a locale ask for it, or who chose one before. */
const PREFERRED = [
  { 'accept-language': 'ja' },
  { 'accept-language': 'ja;q=0.5,en-US' },
  { 'accept-language': 'en-US,en;q=0.9' },
  { cookie: 'NEXT_LOCALE=ja' },
  { cookie: 'NEXT_LOCALE=en', 'accept-language': 'ja' },
];

/** Methods that ask for no page. A page of the App Router takes a `POST` for a Server Action alone. */
const POSTED = ['/about', '/app-page', '/seen', '/article/first', '/app-handler', '/api/hello'];

/** An error page's own path answers its status; the ones with no page of their own are missing. */
const ERROR_PAGES = ['/404', '/500', '/_error', '/_not-found'];

function withSlash(path) {
  const [pathname, query] = path.split('?', 2);
  return `${pathname}/${query === undefined ? '' : `?${query}`}`;
}

/**
 * Whether the proxy can be compared on a path. Behind a base path, `next start` hands it a request
 * for another locale than the default one as `/en/docs/en/open`, for `/docs/en/open`
 * (`runMiddleware`, `server/next-server.ts`): it finds the name of nothing there that it opens.
 */
function isComparable(path, locale, { basePath, i18n }) {
  const isMisread = basePath !== undefined && locale !== '' && locale !== `/${i18n.defaultLocale}`;
  return !(isMisread && /^\/?open(?:\/|$|\?)/u.test(path));
}

/** Everything asked under the setting named, as `{ path, as, host?, method?, headers? }`. */
export function asksOf(setting) {
  const settings = SETTINGS[setting];
  const { basePath = '', i18n } = settings;
  const locales = ['', ...(i18n?.locales ?? []).map((locale) => `/${locale}`)];
  const asks = [];
  const both = (ask) => {
    asks.push({ ...ask, as: 'command' }, { ...ask, as: 'browser' });
  };
  for (const locale of locales) {
    for (const path of PATHS.filter((one) => isComparable(one, locale, settings))) {
      const named = `${basePath}${locale}${path === '/' && basePath + locale !== '' ? '' : path}`;
      both({ path: named });
      if (named !== '/') {
        both({ path: withSlash(named) });
      }
    }
    for (const page of PROPS.filter((one) => isComparable(one, locale, settings))) {
      const path = `${basePath}/_next/data/parity${locale}/${page}.json`;
      asks.push({ path, as: 'props', headers: { 'x-nextjs-data': '1' } });
    }
  }
  for (const ask of CONDITIONS) {
    both({ ...ask, path: `${basePath}${ask.path}` });
  }
  // A path outside the base path is the application's too, as far as its locales go.
  const roots = basePath === '' ? ['/', '/?q=1'] : [basePath, `${basePath}/?q=1`, '/'];
  for (const headers of PREFERRED) {
    for (const path of roots) {
      both({ path, headers });
    }
  }
  for (const path of ERROR_PAGES) {
    both({ path: `${basePath}${path}` });
  }
  for (const path of POSTED) {
    asks.push({ path: `${basePath}${path}`, as: 'command', method: 'POST' });
  }
  return asks;
}
