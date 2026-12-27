import { compareCodeUnits } from '../util/bytes.ts';

/**
 * Which of the cookies an answer sets the client is not sent already, by the middleware that ran
 * ahead of it.
 *
 * What a middleware set goes out by itself, and is handed to the render as well, for `cookies()` to
 * read as the request's own (`x-middleware-set-cookie`). Next.js's request store merges those into
 * the render's mutable cookies, and writes them back as `Set-Cookie` when the render touches them
 * (`server/async-storage/request-store.ts`, `mergeMiddlewareCookies`) — so an application can answer
 * with the very cookie the middleware set. Asked in two places:
 * - of a resume. The shell's headers go out before the render begins, so a cookie the resumed part
 *   sets cannot reach the client (`host/src/splice/splice.ts`). Repeating one the shell's headers
 *   carried sets nothing the client does not have.
 * - of a whole answer, whose own cookies go out behind the middleware's (`unsentCookies`), where the
 *   render's copy of one is not its own to say.
 *
 * Two are the same cookie when a browser would store the same thing: the name and value as written
 * but for the spaces and tabs about each, the attributes in any order and any case, the last of one
 * written twice, and `Expires` left out beside a valid `Max-Age` — which a browser prefers
 * (RFC 6265, section 5.3), and which Next.js recomputes from `Max-Age` each time it sets a cookie
 * again (`normalizeCookie`), a second or more after the middleware did. An answer's cookie may also
 * be the one the middleware set as Next.js writes it back (`echoOf`), which is not always as it was
 * written: that is the render's copy of a cookie the client has, not one it was meant to be given.
 * Only of a cookie the render was handed, though (`handedCookies`): one the middleware wrote on its
 * response alone — a `Set-Cookie` of its own, appended after `cookies.set` — the render never saw,
 * and an answer that sets it as Next.js would write it back sets a cookie of its own, which the
 * client may not have.
 *
 * And only where the copy is stored as the cookie it copies was. A cookie that names no path of its
 * own is stored under the directory of the path the client asked for (RFC 6265, sections 5.1.4 and
 * 5.2.4), and Next.js writes it back with `Path=/`; one that names a path is read decoded, and
 * written back so, `/a%2Fb` as `/a/b`. Anywhere but where the client keeps the original, the copy
 * is another cookie, which a whole render would send beside it, and the client does not have.
 */

const EXPIRES = 'expires';
const MAX_AGE = 'max-age';
/** The one attribute whose value is case-sensitive: a path is matched as written. */
const PATH = 'path';
/** A `Max-Age` a browser takes; any other it ignores, and `Expires` stands (RFC 6265, 5.2.2). */
const DELTA_SECONDS = /^-?\d+$/u;
/**
 * The attributes a browser keeps of a cookie: RFC 6265's, and those browsers have taken on since —
 * `SameSite`, `Partitioned`, and `Priority`, which some of them keep. Any other a browser ignores
 * (section 5.2), so a cookie written with one is the cookie written without it.
 */
const KEPT_ATTRIBUTES = new Set([
  'domain',
  EXPIRES,
  'httponly',
  MAX_AGE,
  'partitioned',
  PATH,
  'priority',
  'samesite',
  'secure',
]);
/** The attributes a browser keeps as there or not, whatever value one is written with (5.2.5). */
const FLAGS = new Set(['httponly', 'partitioned', 'secure']);
/** What a cookie with no name is reported as: it ends the splice as any other would. */
const NAMELESS = '(nameless)';
/** What a browser takes off either end of a cookie's name and value, and of an attribute's. */
const WHITESPACE: ReadonlySet<string> = new Set([' ', '\t']);

interface Attribute {
  readonly name: string;
  readonly value: string;
}

/**
 * `written` less the spaces and tabs at either end, which are all a browser takes off (RFC 6265,
 * section 5.2): `trim` would take a no-break space as well, which a browser keeps, and read two
 * cookies it stores apart as one.
 */
function trimmed(written: string): string {
  let start = 0;
  let end = written.length;
  while (start < end && WHITESPACE.has(written.charAt(start))) {
    start += 1;
  }
  while (end > start && WHITESPACE.has(written.charAt(end - 1))) {
    end -= 1;
  }
  return written.slice(start, end);
}

function attributeOf(written: string): Attribute {
  const at = written.indexOf('=');
  const name = trimmed(at === -1 ? written : written.slice(0, at)).toLowerCase();
  const value = at === -1 ? '' : trimmed(written.slice(at + 1));
  return { name, value: name === PATH ? value : value.toLowerCase() };
}

/**
 * A cookie's name and value as a browser stores them: parted at the first `=`, and each trimmed
 * (RFC 6265, section 5.2), so `a = b` is `a=b`. A pair with no `=` is kept whole, trimmed: browsers
 * do not agree on what it sets.
 */
function pairOf(written: string): string {
  const at = written.indexOf('=');
  return at === -1
    ? trimmed(written)
    : `${trimmed(written.slice(0, at))}=${trimmed(written.slice(at + 1))}`;
}

/**
 * The cookies the render was handed, as Next.js splits the `x-middleware-set-cookie` it reads them
 * from (`splitCookiesString`, `mergeMiddlewareCookies`): at each comma a name and its `=` follow,
 * so the one inside an `Expires` parts nothing. Each is a `Set-Cookie` as `NextResponse` wrote it,
 * which is how it wrote the shell's as well.
 */
function handedCookies(handed: string): Set<string> {
  return new Set(
    handed
      .split(/,(?=[^=;,]*=)/u)
      .map((cookie) => cookie.trim())
      .filter((cookie) => cookie !== ''),
  );
}

/**
 * Where a browser keeps a cookie that names no path it takes: the path asked for, up to its last
 * `/`, and the root for one that does not begin with `/` or holds no other (RFC 6265, section
 * 5.1.4).
 */
function defaultPathOf(pathname: string): string {
  const last = pathname.lastIndexOf('/');
  return last === 0 || !pathname.startsWith('/') ? '/' : pathname.slice(0, last);
}

/** The path a `Set-Cookie` names last, which is the one a browser takes where it begins with `/`. */
function pathOf(setCookie: string): string | undefined {
  let path: string | undefined;
  for (const each of setCookie.split(';').slice(1)) {
    const attribute = attributeOf(each);
    if (attribute.name === PATH) {
      path = attribute.value;
    }
  }
  return path;
}

/** The path a browser stores a `Set-Cookie` under: its own, or else `defaultPath` (5.2.4). */
function storedPathOf(setCookie: string, defaultPath: string): string {
  const path = pathOf(setCookie);
  return path?.startsWith('/') === true ? path : defaultPath;
}

/**
 * A `Set-Cookie` as a browser stores it, under the path it is kept at; two that differ only in how
 * they are written agree. An attribute a browser does not keep is no part of it, and a flag is kept
 * as there, whatever value it was written with.
 */
function storedAs(setCookie: string, defaultPath: string): string {
  const [pair = '', ...written] = setCookie.split(';');
  const attributes = new Map<string, string>();
  for (const each of written) {
    const attribute = attributeOf(each);
    if (
      !KEPT_ATTRIBUTES.has(attribute.name) ||
      (attribute.name === MAX_AGE && !DELTA_SECONDS.test(attribute.value))
    ) {
      continue;
    }
    // The last of an attribute written twice is the one a browser keeps.
    attributes.delete(attribute.name);
    attributes.set(attribute.name, FLAGS.has(attribute.name) ? '' : attribute.value);
  }
  if (attributes.has(MAX_AGE)) {
    attributes.delete(EXPIRES);
  }
  attributes.set(PATH, storedPathOf(setCookie, defaultPath));
  const kept = [...attributes]
    .map(([name, value]) => `${name}=${value}`)
    .toSorted(compareCodeUnits);
  return [pairOf(pair), ...kept].join(';');
}

/**
 * The pairs of a cookie string as Next.js reads them (`parseCookie`, `@edge-runtime/cookies`):
 * split at `;` and the spaces after it, each value decoded once, a pair without `=` taken as
 * `true`, one whose value does not decode left out, and a name met again overwriting in place.
 */
function nextPairs(cookie: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const pair of cookie.split(/; */u)) {
    const at = pair.indexOf('=');
    if (pair === '') {
      continue;
    }
    if (at === -1) {
      pairs.set(pair, 'true');
      continue;
    }
    try {
      pairs.set(pair.slice(0, at), decodeURIComponent(pair.slice(at + 1)));
    } catch {
      // Left out, as Next.js leaves it out.
    }
  }
  return pairs;
}

const NEXT_SAME_SITE = new Set(['lax', 'none', 'strict']);
const NEXT_PRIORITY = new Set(['high', 'low', 'medium']);

/** Whether Next.js reads an attribute as there: read at all, and not read as nothing. */
function present(value: string | undefined): value is string {
  return value !== undefined && value !== '';
}

/** A date as Next.js writes it back: parsed, and written as `toUTCString` writes it. */
function expiresOf(value: string | undefined): string | undefined {
  // eslint-disable-next-line unicorn/prefer-temporal -- Temporal is not available in the Workers runtime.
  return present(value) ? `Expires=${new Date(value).toUTCString()}` : undefined;
}

/** What Next.js keeps of an attribute it knows the values of: one of those, lowercased. */
function known(
  name: string,
  value: string | undefined,
  values: ReadonlySet<string>,
): string | undefined {
  const lower = value?.toLowerCase();
  return lower !== undefined && values.has(lower) ? `${name}=${lower}` : undefined;
}

/**
 * A cookie a middleware set, as Next.js 16.3 writes it back on the render it was handed
 * (`mergeMiddlewareCookies`): read by `parseSetCookie`, which decodes the value a second time and
 * keeps only what is truthy — `Max-Age=0` goes, and a `SameSite` or `Priority` it does not know —
 * then set again, which puts `Path=/` where there was none and recomputes `Expires` beside a
 * `Max-Age` (which `storedAs` sets aside), and written out with the value encoded once. An answer's
 * cookie is weighed against this as against the cookie as it was sent: as a browser stores each
 * (`storedAs`). `undefined` for a cookie it could not have read.
 */
function echoOf(setCookie: string): string | undefined {
  const [first, ...rest] = nextPairs(setCookie);
  if (first === undefined) {
    return undefined;
  }
  const [name, once] = first;
  let value: string;
  try {
    value = decodeURIComponent(once);
  } catch {
    return undefined;
  }
  const attributes = new Map(
    rest.map(([key, attribute]) => [key.toLowerCase().replaceAll('-', ''), attribute]),
  );
  const path = attributes.get('path');
  const domain = attributes.get('domain');
  const maxAge = attributes.get('maxage');
  const seconds = maxAge === undefined ? 0 : Number(maxAge);
  const written = [
    `Path=${present(path) ? path : '/'}`,
    expiresOf(attributes.get('expires')),
    seconds === 0 || Number.isNaN(seconds) ? undefined : `Max-Age=${String(seconds)}`,
    present(domain) ? `Domain=${domain}` : undefined,
    present(attributes.get('secure')) ? 'Secure' : undefined,
    present(attributes.get('httponly')) ? 'HttpOnly' : undefined,
    known('SameSite', attributes.get('samesite'), NEXT_SAME_SITE),
    present(attributes.get('partitioned')) ? 'Partitioned' : undefined,
    known('Priority', attributes.get('priority'), NEXT_PRIORITY),
  ].filter((attribute) => attribute !== undefined);
  return [`${name}=${encodeURIComponent(value)}`, ...written].join('; ');
}

function nameOf(setCookie: string): string {
  const name = (setCookie.split(';', 1)[0] ?? '').split('=', 1)[0]?.trim() ?? '';
  return name === '' ? NAMELESS : name;
}

/**
 * The cookies among `set` that `sent` does not carry, either as it was written or — one the render
 * was `handed` as well — as Next.js writes it back where that is the same cookie. `sent` is what the
 * client is sent beside the answer that sets them, `handed` the `x-middleware-set-cookie` the render
 * was given, and `pathname` the path the client asked for, which a cookie naming no path of its own
 * is stored under. Nothing is compared while the answer sets no cookie at all.
 *
 * One that follows another of its name is never left out. Next.js writes a cookie back once, under
 * its name alone (`ResponseCookies`), so that one is the application's own and its last word: left
 * out as a copy, it would leave the client with the value written before it.
 */
export function unsentCookies(
  set: readonly string[],
  sent: readonly string[] = [],
  handed = '',
  pathname = '/',
): string[] {
  if (set.length === 0) {
    return [];
  }
  const defaultPath = defaultPathOf(pathname);
  const given = handedCookies(handed);
  const carried = new Set<string>();
  for (const setCookie of sent) {
    carried.add(storedAs(setCookie, defaultPath));
    const echo = given.has(setCookie.trim()) ? echoOf(setCookie) : undefined;
    if (echo !== undefined) {
      // Weighed where the client keeps the original, as stored: a copy Next.js writes anywhere
      // else — to the root, or to the path it decoded — is not this cookie, and does not match it.
      carried.add(storedAs(`${echo}; Path=${storedPathOf(setCookie, defaultPath)}`, defaultPath));
    }
  }
  const written = new Set<string>();
  return set.filter((setCookie) => {
    const name = nameOf(setCookie);
    if (!written.has(name) && carried.has(storedAs(setCookie, defaultPath))) {
      return false;
    }
    written.add(name);
    return true;
  });
}

/**
 * The cookies among `set` under no name the middleware set one by, as it `handed` those on: what is
 * left of the ones a rule of `next.config` sets, in whose place Next.js's router puts the
 * middleware's (`resolve-routes.ts`).
 */
export function unhandedCookies(set: readonly string[], handed: string): string[] {
  const names = new Set([...handedCookies(handed)].map((setCookie) => nameOf(setCookie)));
  return set.filter((setCookie) => !names.has(nameOf(setCookie)));
}

/** The names of the same (`unsentCookies`), for what a resume that set one is reported as. */
export function unsentCookieNames(...asked: Parameters<typeof unsentCookies>): string[] {
  return unsentCookies(...asked).map((setCookie) => nameOf(setCookie));
}
