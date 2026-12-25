import { getCookieValue } from './cookies.ts';
import { domainOn, type LocaleRouting, withoutPathPrefix } from './locale-routing.ts';

/**
 * Where Next.js sends a visitor of the root of an application with `i18n` who prefers another locale
 * than the one it is in: by their `NEXT_LOCALE` cookie, or else their `Accept-Language`
 * (`getLocaleRedirect`, `shared/lib/i18n/get-locale-redirect.ts`).
 *
 * Its server answers this first of all (`server/lib/router-server.ts`): no rule of `next.config` is
 * asked, and no middleware run. `@next/routing` picks a locale as well, but only once the middleware
 * has run, and sends every visitor to the locale with a slash after it: where the application keeps
 * none, that is a second redirect before the first page.
 */

const LOCALE_COOKIE = 'NEXT_LOCALE';
/** The names Next.js reads as the root (`denormalizePagePath`). */
const ROOT_NAMES: ReadonlySet<string> = new Set(['/', '/index', '/index/']);
const BLANK = /[\t ]/gu;
const ANY_LANGUAGE = '*';
/** The least a language can be worth and be asked for (RFC 9110, section 12.4.2). */
const LEAST_WORTH = 0.001;

/** A language an `Accept-Language` names, and what it is worth there. */
interface Wanted {
  readonly language: string;
  readonly worth: number;
}

/** A locale of the application's, by one of the languages that ask for it, and how early it comes. */
interface Offered {
  readonly locale: string;
  readonly place: number;
}

/**
 * The languages the locales answer to: each its own name, and the wider ones it is a part of
 * (`pt-BR` is also a `pt`), unless a locale before it was.
 */
function offeredBy(locales: readonly string[]): ReadonlyMap<string, Offered> {
  const offered = new Map<string, Offered>();
  let place = 0;
  for (const locale of locales) {
    const parts = locale.toLowerCase().split('-');
    offered.set(parts.join('-'), { locale, place });
    place += 1;
    for (let length = parts.length - 1; length > 0; length -= 1) {
      const wider = parts.slice(0, length).join('-');
      if (!offered.has(wider)) {
        offered.set(wider, { locale, place });
        place += 1;
      }
    }
  }
  return offered;
}

/** One entry of an `Accept-Language`; `undefined` for one that makes Next.js leave the header unread. */
function wantedOf(entry: string): Wanted | undefined {
  const [language = '', weight, ...rest] = entry.split(';');
  if (language === '' || rest.length > 0) {
    return undefined;
  }
  if (weight === undefined) {
    return { language, worth: 1 };
  }
  const [key, value = ''] = weight.split('=', 2);
  if (value === '' || key !== 'q') {
    return undefined;
  }
  const worth = Number.parseFloat(value);
  // A weight that is none counts as the whole of one, as it does there.
  const isWeight = worth === 0 || (worth >= LEAST_WORTH && worth <= 1);
  return { language, worth: isWeight ? worth : 1 };
}

/** The locale an `Accept-Language` asks for before any other (`acceptLanguage`, `server/accept-header.ts`). */
function preferredLocale(header: string | null, locales: readonly string[]): string | undefined {
  const written = (header ?? '').toLowerCase().replaceAll(BLANK, '').split(',');
  const entries = written.filter((entry) => entry !== '');
  const wanted: Wanted[] = [];
  for (const entry of entries) {
    const read = wantedOf(entry);
    if (read === undefined) {
      return undefined;
    }
    wanted.push(read);
  }
  const offered = offeredBy(locales);
  const placeOf = ({ language }: Wanted) => offered.get(language)?.place ?? offered.size;
  const named = new Set(wanted.map(({ language }) => language));
  const asked = wanted
    .filter(({ worth }) => worth > 0)
    .toSorted((a, b) => b.worth - a.worth || placeOf(a) - placeOf(b));
  for (const { language } of asked) {
    const found =
      language === ANY_LANGUAGE
        ? [...offered].find(([each]) => !named.has(each))?.[1]
        : offered.get(language);
    if (found !== undefined) {
      return found.locale;
    }
  }
  return undefined;
}

/** A cookie's value with its escapes undone, or as it was sent where they are none. */
function unescaped(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The locale a visitor picked before, by the cookie an application keeps it in, quoted or not. */
function pickedLocale(header: string | null, locales: readonly string[]): string | undefined {
  const sent = getCookieValue(header, LOCALE_COOKIE)?.trim() ?? '';
  const picked = unescaped(sent.startsWith('"') ? sent.slice(1, -1) : sent).toLowerCase();
  return locales.find((locale) => locale.toLowerCase() === picked);
}

/**
 * The domain a visitor on one of `i18n.domains` is sent to: the first that has the locale their
 * browser prefers, unless that is the domain they are on and the locale its own.
 */
function preferredDomain(
  domains: LocaleRouting['domains'],
  on: string,
  preferred: string | undefined,
): string | undefined {
  const of = domains?.find(({ defaultLocale, locales = [] }) => {
    return [defaultLocale, ...locales].some(
      (locale) => locale.toLowerCase() === preferred?.toLowerCase(),
    );
  });
  const isItsOwn = of?.defaultLocale === preferred;
  if (of === undefined || (isItsOwn && of.domain === on)) {
    return undefined;
  }
  const scheme = of.http === true ? 'http' : 'https';
  const path = isItsOwn ? '' : (preferred ?? '');
  return `${scheme}://${of.domain}/${path}`;
}

/**
 * Where a request is redirected for the locale its visitor prefers, with a 307; `undefined` for one
 * that is not, as is any but the root's.
 *
 * On a domain of `i18n.domains` the domain's own locale stands, whatever the cookie says, and a
 * visitor whose browser prefers a locale of another domain's is sent to that one. The slash after the
 * locale is `trailingSlash`'s, which `routing` says for a path the router writes anew: a caller that
 * sends the visitor there gives the configuration's own.
 */
export function localeRedirectOf(
  routing: LocaleRouting,
  url: Pick<URL, 'hostname' | 'pathname' | 'search'>,
  headers: Headers,
): string | undefined {
  const { basePath, defaultLocale, detectsLocale, domains, locales, trailingSlash } = routing;
  if (detectsLocale !== true || !ROOT_NAMES.has(withoutPathPrefix(url.pathname, basePath))) {
    return undefined;
  }
  const preferred = preferredLocale(headers.get('accept-language'), locales);
  const domain = domainOn(routing, url.hostname);
  if (domain !== undefined) {
    return preferredDomain(domains, domain.domain, preferred);
  }
  const locale = pickedLocale(headers.get('cookie'), locales) ?? preferred ?? defaultLocale;
  if (locale.toLowerCase() === defaultLocale.toLowerCase()) {
    return undefined;
  }
  const slash = trailingSlash === true ? '/' : '';
  return `${basePath}/${locale}${slash}${url.search}`;
}
