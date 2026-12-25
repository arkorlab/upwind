import { testWithin } from '../request/pattern-budget.ts';
import { IMAGE_FLAGS, unsafeSourcePatternReason } from '../request/pattern-shape.ts';
import type { ImageLocalPattern, ImageRemotePattern, ImagesConfig } from './config.ts';
import { isLocalAddress, normalizeImageHostname } from './local-address.ts';
import { negotiateImageFormat } from './negotiate.ts';
import { withoutTrailingDotSource } from './trailing-dot-pattern.ts';

/**
 * `/_next/image?url=…&w=…&q=…`, checked the way Next.js's own optimizer checks it
 * (`ImageOptimizerCache.validateParams`): the same rules in the same order, and the same message
 * for each refusal, so an application behaves here as it does under `next start`.
 */

export interface ImageRequestParams {
  /** The source: a pathname of the application, or an absolute URL. */
  readonly href: string;
  readonly isAbsolute: boolean;
  /** A build-hashed file under `_next/static/media`: immutable, cached for ten years. */
  readonly isStatic: boolean;
  readonly width: number;
  readonly quality: number;
  /** The format the client negotiated, or `''` to keep the source's own. */
  readonly mimeType: string;
}

export type ImageRequestResult =
  | { readonly kind: 'ok'; readonly params: ImageRequestParams }
  | { readonly kind: 'invalid'; readonly errorMessage: string };

const MAX_URL_LENGTH = 3072;
const NOT_ALLOWED = '"url" parameter is not allowed';
const INVALID_URL = '"url" parameter is invalid';
const RECURSIVE = '"url" parameter cannot be recursive';
const MAX_QUALITY = 100;
/** Where the optimizer lives by default; Next.js refuses this as a source wherever it appears. */
const RECURSIVE_IMAGE_PATH = /\/_next\/image(?:$|\/)/u;
const DIGITS = /^\d+$/u;

interface Invalid {
  readonly kind: 'invalid';
  readonly errorMessage: string;
}

function invalid(errorMessage: string): Invalid {
  return { kind: 'invalid', errorMessage };
}

/**
 * The build compiles each pattern to a regular expression source; compiled here once per pattern
 * object, on the first image request rather than when the manifest is parsed, so a manifest with
 * images costs a document request nothing.
 */
interface CompiledRemotePattern {
  readonly hostname: RegExp;
  readonly pathname: RegExp;
  withoutTrailingDot?: RegExp | false;
}

const remoteRegExps = new WeakMap<ImageRemotePattern, CompiledRemotePattern>();
const localRegExps = new WeakMap<ImageLocalPattern, RegExp>();

function compile(source: string): RegExp {
  // As Next.js compiled it for its own router, without the unicode flag.
  // eslint-disable-next-line security/detect-non-literal-regexp, require-unicode-regexp
  return new RegExp(source);
}

function remoteRegExpsOf(pattern: ImageRemotePattern): CompiledRemotePattern {
  let regexps = remoteRegExps.get(pattern);
  if (regexps === undefined) {
    regexps = { hostname: compile(pattern.hostname), pathname: compile(pattern.pathname) };
    remoteRegExps.set(pattern, regexps);
  }
  return regexps;
}

function trailingDotRegExpOf(
  regexps: CompiledRemotePattern,
  pattern: ImageRemotePattern,
): RegExp | false {
  if (regexps.withoutTrailingDot === undefined) {
    const rewritten = withoutTrailingDotSource(pattern.hostname);
    if (
      rewritten === undefined ||
      unsafeSourcePatternReason(rewritten, IMAGE_FLAGS) !== undefined
    ) {
      regexps.withoutTrailingDot = false;
    } else {
      try {
        regexps.withoutTrailingDot = compile(rewritten);
      } catch {
        regexps.withoutTrailingDot = false;
      }
    }
  }
  return regexps.withoutTrailingDot;
}

function localRegExpOf(pattern: ImageLocalPattern): RegExp {
  let regexp = localRegExps.get(pattern);
  if (regexp === undefined) {
    regexp = compile(pattern.pathname);
    localRegExps.set(pattern, regexp);
  }
  return regexp;
}

function matchesTrailingDotHostname(
  regexps: CompiledRemotePattern,
  pattern: ImageRemotePattern,
  url: URL,
  normalizedHostname: string,
): boolean {
  if (normalizedHostname === '' || !url.hostname.endsWith('.')) {
    return false;
  }
  const withoutTrailingDot = trailingDotRegExpOf(regexps, pattern);
  return (
    withoutTrailingDot !== false &&
    testWithin(regexps.hostname, `${normalizedHostname}.`) &&
    testWithin(withoutTrailingDot, normalizedHostname)
  );
}

function matchesRemotePattern(pattern: ImageRemotePattern, url: URL): boolean {
  if (pattern.protocol !== undefined && pattern.protocol !== url.protocol.replace(/:$/u, '')) {
    return false;
  }
  if (pattern.port !== undefined && pattern.port !== url.port) {
    return false;
  }
  const regexps = remoteRegExpsOf(pattern);
  const normalizedHostname = normalizeImageHostname(url.hostname);
  if (
    !testWithin(regexps.hostname, normalizedHostname) &&
    !matchesTrailingDotHostname(regexps, pattern, url, normalizedHostname)
  ) {
    return false;
  }
  if (pattern.search !== undefined && pattern.search !== url.search) {
    return false;
  }
  return testWithin(regexps.pathname, url.pathname);
}

function matchesLocalPattern(pattern: ImageLocalPattern, url: URL): boolean {
  if (pattern.search !== undefined && pattern.search !== url.search) {
    return false;
  }
  return testWithin(localRegExpOf(pattern), url.pathname);
}

/** A pathname parsed the way Next.js parses one: against a placeholder origin it never uses. */
const LOCAL_BASE = 'https://n';
const NON_ASCII_HOST = /\P{ASCII}/u;
const NOT_HOST_NAME = /[\s#%/:<>?@[\\\]^|]/u;

function normalizedConfiguredDomain(domain: string): string {
  if (NON_ASCII_HOST.test(domain) && !NOT_HOST_NAME.test(domain)) {
    const probe = `http://${domain}`;
    if (URL.canParse(probe)) {
      return normalizeImageHostname(new URL(probe).hostname);
    }
  }
  return normalizeImageHostname(domain);
}

function localAllowed(config: ImagesConfig, url: URL): boolean {
  return config.localPatterns.some((pattern) => matchesLocalPattern(pattern, url));
}

function remoteAllowed(config: ImagesConfig, url: URL): boolean {
  const hostname = normalizeImageHostname(url.hostname);
  return (
    config.domains.some((domain) => normalizedConfiguredDomain(domain) === hostname) ||
    config.remotePatterns.some((pattern) => matchesRemotePattern(pattern, url))
  );
}

function decodedPathname({ pathname }: URL): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

/** The path without the trailing slash `trailingSlash` gives it. */
function withoutTrailingSlash(path: string): string {
  let out = path;
  while (out.endsWith('/')) {
    out = out.slice(0, -1);
  }
  return out;
}

/**
 * A source that is the optimizer itself: `/_next/image`, as Next.js refuses it, and the path the
 * optimizer was configured to answer at when that is another — for which Next.js's own check
 * does not look, and which would otherwise have the optimizer ask itself, once per level the
 * URL nests. The path is compared without the trailing slash `trailingSlash` gives it.
 */
function isRecursive(config: ImagesConfig, url: URL): boolean {
  const pathname = decodedPathname(url);
  if (RECURSIVE_IMAGE_PATH.test(pathname)) {
    return true;
  }
  const optimizer = withoutTrailingSlash(config.path);
  return optimizer !== '' && (pathname === optimizer || pathname.startsWith(`${optimizer}/`));
}

/** Whether a URL is the application's own: at a host it answers on, whoever asks. */
export type IsOwnUrl = (url: URL) => boolean;

/** Where a source is: a path of the application, or an absolute URL. */
export type ImageSourceAddress = Pick<ImageRequestParams, 'href' | 'isAbsolute'>;

type Source = Invalid | (ImageSourceAddress & { readonly kind: 'ok' });

/** What an address is judged by, besides how it is spelled. */
interface Judgment {
  readonly isOwn: IsOwnUrl | undefined;
  /** Whether the configuration's patterns are asked: of a source a request names, not of a redirect. */
  readonly patterns: boolean;
}

/** A path of the application, as a source. */
function pathSource(config: ImagesConfig, path: string, patterns: boolean): Source {
  // Parsed once, as both checks below read it and the source is fetched by it. A path the parser
  // cannot read — `/\ [`, which it takes for a host after two slashes — is refused, as an absolute
  // URL that does not parse is (Sentry), where Next.js's own check would throw and answer 500.
  let local: URL;
  try {
    local = new URL(path, LOCAL_BASE);
  } catch {
    return invalid(INVALID_URL);
  }
  if (isRecursive(config, local)) {
    return invalid(RECURSIVE);
  }
  if (patterns && !localAllowed(config, local)) {
    return invalid(NOT_ALLOWED);
  }
  return { kind: 'ok', href: path, isAbsolute: false };
}

/** An absolute URL, as a source. */
function urlSource(config: ImagesConfig, url: string, { isOwn, patterns }: Judgment): Source {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return invalid(INVALID_URL);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return invalid(INVALID_URL);
  }
  const own = isOwn?.(parsed) === true;
  // A local address is refused as the optimizer refuses one it resolved, in the same words. Not
  // where the application redirects to itself by the address it is reached at, which may be one
  // behind a proxy: that is a path of its own by another name, asked of it and not of the network.
  const local = !config.dangerouslyAllowLocalIP && isLocalAddress(parsed.hostname);
  if (patterns ? local || !remoteAllowed(config, parsed) : local && !own) {
    return invalid(NOT_ALLOWED);
  }
  // Next.js has no recursion check for an absolute URL (`server/image-optimizer.js` tests the path
  // of a relative one only), and a path alone is the wrong thing to judge one by: an external image
  // service is free to answer at `/_next/image`. On a host of the application's own that path is
  // this optimizer, which would ask itself, once per level the URL nests.
  if (own && isRecursive(config, parsed)) {
    return invalid(RECURSIVE);
  }
  return { kind: 'ok', href: parsed.href, isAbsolute: true };
}

function sourceOf(config: ImagesConfig, url: string, judgment: Judgment): Source {
  if (url.length > MAX_URL_LENGTH) {
    return invalid('"url" parameter is too long');
  }
  if (url.startsWith('//')) {
    return invalid('"url" parameter cannot be a protocol-relative URL (//)');
  }
  return url.startsWith('/')
    ? pathSource(config, url, judgment.patterns)
    : urlSource(config, url, judgment);
}

/**
 * Where a redirect of a source of the application's own leads, or the message Next.js answers 400
 * with: its `Location` is judged as the parameter is, but by the patterns, which it need not satisfy
 * (`validateUrlParam`, as `fetchInternalImage` calls it).
 */
export function parseImageRedirect(
  location: string,
  config: ImagesConfig,
  isOwn?: IsOwnUrl,
): Source {
  return sourceOf(config, location, { isOwn, patterns: false });
}

function isStaticSource(config: ImagesConfig, url: string): boolean {
  return (
    url.startsWith(`${config.basePath}/_next/static/media`) ||
    url.startsWith(`${config.basePath}/_next/static/immutable/media`)
  );
}

interface NumberErrors {
  readonly required: string;
  readonly array: string;
  readonly shape: string;
}

const WIDTH_ERRORS: NumberErrors = {
  required: '"w" parameter (width) is required',
  array: '"w" parameter (width) cannot be an array',
  shape: '"w" parameter (width) must be an integer greater than 0',
};

const QUALITY_ERRORS: NumberErrors = {
  required: '"q" parameter (quality) is required',
  array: '"q" parameter (quality) cannot be an array',
  shape: '"q" parameter (quality) must be an integer between 1 and 100',
};

type Digits = Invalid | { readonly kind: 'ok'; readonly value: string };

/** One numeric parameter as written: present once, digits only. */
function digitsOf(search: URLSearchParams, name: string, errors: NumberErrors): Digits {
  const values = search.getAll(name);
  const value = values[0];
  if (value === undefined || value === '') {
    return invalid(errors.required);
  }
  if (values.length > 1) {
    return invalid(errors.array);
  }
  if (!DIGITS.test(value)) {
    return invalid(errors.shape);
  }
  return { kind: 'ok', value };
}

/**
 * The request's parameters, or the message Next.js would answer 400 with. `isOwn` is the caller's
 * word on the hosts the application answers at, where it knows them.
 */
export function parseImageRequest(
  search: URLSearchParams,
  accept: string | null,
  config: ImagesConfig,
  isOwn?: IsOwnUrl,
): ImageRequestResult {
  const urls = search.getAll('url');
  const url = urls[0];
  if (url === undefined || url === '') {
    return invalid('"url" parameter is required');
  }
  if (urls.length > 1) {
    return invalid('"url" parameter cannot be an array');
  }
  const source = sourceOf(config, url, { isOwn, patterns: true });
  if (source.kind === 'invalid') {
    return source;
  }
  // Both raw values are checked for shape before either is checked for range, as Next.js does.
  const w = digitsOf(search, 'w', WIDTH_ERRORS);
  if (w.kind === 'invalid') {
    return w;
  }
  const q = digitsOf(search, 'q', QUALITY_ERRORS);
  if (q.kind === 'invalid') {
    return q;
  }
  const width = Number.parseInt(w.value, 10);
  if (width <= 0 || Number.isNaN(width)) {
    return invalid(WIDTH_ERRORS.shape);
  }
  if (!config.sizes.includes(width)) {
    return invalid(`"w" parameter (width) of ${width} is not allowed`);
  }
  const quality = Number.parseInt(q.value, 10);
  if (Number.isNaN(quality) || quality < 1 || quality > MAX_QUALITY) {
    return invalid(QUALITY_ERRORS.shape);
  }
  if (config.qualities !== undefined && !config.qualities.includes(quality)) {
    return invalid(`"q" parameter (quality) of ${q.value} is not allowed`);
  }
  return {
    kind: 'ok',
    params: {
      href: source.href,
      isAbsolute: source.isAbsolute,
      isStatic: isStaticSource(config, url),
      width,
      quality,
      mimeType: negotiateImageFormat(accept ?? '', config.formats),
    },
  };
}
