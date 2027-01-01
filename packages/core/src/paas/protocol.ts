import { ENTRY_ID_PREFIX } from '../cache/keys.ts';
import { isId } from '../util/id.ts';
import { LOG_CORRELATION_HEADER } from './log-context.ts';

/**
 * The wire protocol between the edge and an application's runtime Function. Both sides import these
 * names; nothing else on the request carries platform intent.
 */

/** Run only the middleware and return its raw response (rewrite/redirect/next/set-cookie). */
export const MIDDLEWARE_ONLY_HEADER = 'x-arkor-middleware';
/** The edge already ran the middleware; the runtime must not run it again. */
export const MIDDLEWARE_DONE_HEADER = 'x-arkor-middleware-done';
/**
 * Beside `MIDDLEWARE_DONE_HEADER` on a conditional request: the middleware set the response
 * ETag. Next.js already puts that value on the forwarded request (`withAnswered`), but the
 * request's own ETag alone says nothing about the file a rewrite lands on.
 */
export const MIDDLEWARE_ETAG_HEADER = 'x-arkor-middleware-etag';
/**
 * The non-200 status of a middleware continuation (`next` or a same-origin rewrite). The runtime
 * answers the route under it just as when it ran the middleware itself (`withRewriteStatus`).
 *
 * The runtime reads this header only when it routes a request whole. A resume continues a document
 * whose status went out with the shell the edge served, and a regeneration is asked for a route the
 * edge serves from a shell or a record, so an edge with such a status to answer under hands the
 * request over whole.
 */
export const MIDDLEWARE_REWRITE_STATUS_HEADER = 'x-arkor-middleware-rewrite-status';
/**
 * Beside `MIDDLEWARE_DONE_HEADER`: the edge judged the header rules of `next.config` on the request
 * as the client sent it, before the middleware it ran, and lays them on the answer itself wherever
 * the answer says the runtime left them out (`HEADER_RULES_LEFT_HEADER`).
 *
 * Next.js judges those rules once, ahead of the middleware, on the request as it came
 * (`resolve-routes.ts`). The edge hands the request on as the middleware left it — rewritten, its
 * headers changed — and judged on that, the rules of the path the client asked for were lost, and
 * those of the path it was rewritten to, or of a header the middleware changed, were added. Sent
 * only where the edge holds every such rule; a request without it is routed as before.
 */
export const HEADER_RULES_JUDGED_HEADER = 'x-arkor-header-rules-judged';
/**
 * On the answer to a request that carried `HEADER_RULES_JUDGED_HEADER` beside
 * `MIDDLEWARE_DONE_HEADER`: the runtime laid none of the header rules ahead of the middleware on it,
 * for the edge to lay the ones it judged. A runtime from before it lays the rules as it judges them
 * and says nothing, and the edge lays none over them. Removed before anything reaches a client, as
 * every header of the platform's is.
 */
export const HEADER_RULES_LEFT_HEADER = 'x-arkor-header-rules-left';
/**
 * Names of the response fields set after the rules the edge judged, beside
 * `HEADER_RULES_LEFT_HEADER`. The edge keeps later routing fields and the Pages Router's own
 * ServerResponse fields above its earlier rules and middleware. The runtime replaces this marker
 * with the actual result, including an empty value, so an application's response cannot supply it.
 * Only names travel, not another copy of their values. Stripped before the answer reaches a client.
 */
export const HEADER_RULES_AFTER_HEADER = 'x-arkor-header-rules-after';
/**
 * How many cookies the later routing fields append to the Function's own cookies, beside
 * `HEADER_RULES_AFTER_HEADER`. The edge inserts the earlier rule and middleware cookies before
 * that final block, so distinct cookies survive and a later cookie of the same name wins. Values
 * are not copied into the protocol; the runtime owns even a zero count. Stripped before delivery.
 */
export const HEADER_RULES_AFTER_COOKIE_COUNT_HEADER = 'x-arkor-header-rules-after-cookies';
/**
 * On the answer to a request that carried `MIDDLEWARE_DONE_HEADER`: the answer is another origin's,
 * proxied for an external rewrite. `PROXIED_ANSWER_VALUE`, and after it, each behind a comma, the
 * names of the headers routing laid on it in the Function: any other is the origin's own. The edge
 * lays the header rules it judged and the middleware's headers on the answer too, and cannot tell
 * the two apart there: a header the origin names stands, as in Next.js, and a rule's gives way to
 * the middleware's. Cookies are not named: both sides' go out. Only the runtime's word: one an
 * application's answer carries is taken off before the edge reads it (`proxied-mark.ts`). Stripped
 * before the answer reaches a client.
 */
export const PROXIED_ANSWER_HEADER = 'x-arkor-proxied-answer';
export const PROXIED_ANSWER_VALUE = '1';
/** Resume this prerender: render only what its postponed state left out. */
export const RESUME_PRERENDER_HEADER = 'x-arkor-prerender';
/** The same, escaped where a header cannot carry it as it is (`pathHeaders`). */
export const RESUME_PRERENDER_ESCAPED_HEADER = 'x-arkor-prerender-escaped';
/** The URL the client asked for, when the request path is a rewrite of it. */
export const ORIGINAL_URL_HEADER = 'x-arkor-original-url';
/**
 * The resume state of a generation made at runtime travels as the request body, since the runtime's
 * bundle does not hold it: `body` says so, and the length header says how much to read.
 */
export const RESUME_STATE_HEADER = 'x-arkor-resume-state';
export const RESUME_STATE_BODY = 'body';
export const RESUME_STATE_LENGTH_HEADER = 'x-arkor-resume-state-length';
/**
 * Regenerate the entry the request names. `background`: after the response, in `waitUntil`.
 * `foreground`: no valid generation exists, so the render is the response and the commit follows.
 * `detached`: answer at once and regenerate in `waitUntil` (a page nothing resumes).
 */
export const REGENERATE_HEADER = 'x-arkor-regenerate';
export const REGENERATE_MODES = ['background', 'foreground', 'detached'] as const;
export type RegenerateMode = (typeof REGENERATE_MODES)[number];
/**
 * Render the page the request names as a regeneration renders it — statically, handed nothing of
 * the visitor's — and answer with what the render made (`CaptureAnswer`) in place of the page,
 * keeping none of it: no lease, no upload, no record, no value of the data cache, no invalidation.
 * `1` asks for one. The request is a `GET` of the page's own path, which is what is rendered, its
 * query left out as a regeneration leaves it out; and it names the page's route up front
 * (`CACHE_ROUTE_HEADER`), as a resume or a regeneration does. Whatever of the request the
 * application reads for itself is the request's own, though Next.js is handed none of it.
 *
 * A request that cannot be captured — not a `GET`, a route the Function renders no App Router page
 * for, a page Next.js answered dynamically rather than handing its render over, a render that
 * answered other than 2xx — is answered `422`, and a render whose outputs come to more than the
 * largest body a delivery record carries `413`, each with a line of plain text that says why.
 */
export const CAPTURE_HEADER = 'x-arkor-capture';
/** What a capture is answered with: `CaptureAnswer`, as JSON. */
export const CAPTURE_CONTENT_TYPE = 'application/vnd.upwind.capture+json';
/** The version of `CaptureAnswer` this protocol writes, which every answer carries as `v`. */
export const CAPTURE_VERSION = 1;
/**
 * A capture's answer (`CAPTURE_HEADER`): the status the page is answered with, and of its headers
 * those a shell may replay, by their lower-case names, as a generation of the page keeps them
 * (`generationResponseHeaders`); its document, and the state that resumes it where the render left
 * anything to a resume; its RSC payload and the segments of it a prefetch asks for, by key, in
 * base64; and the lifetime Next.js gave the render — `revalidate` `false` for none, and `expire`
 * `null` where it set none.
 */
export interface CaptureAnswer {
  readonly v: typeof CAPTURE_VERSION;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly html: string;
  readonly postponed: string | null;
  readonly rsc: string | null;
  readonly segments: readonly (readonly [key: string, base64: string])[];
  readonly cacheControl: {
    readonly revalidate: number | false;
    readonly expire: number | null;
  };
}
/** The cache scope and entry the request concerns, when it concerns one. */
export const CACHE_SCOPE_REQUEST_HEADER = 'x-arkor-cache-scope';
export const CACHE_ENTRY_HEADER = 'x-arkor-cache-entry';
export const CACHE_ROUTE_HEADER = 'x-arkor-cache-route';
/** The same, escaped where a header cannot carry it as it is (`pathHeaders`). */
export const CACHE_ROUTE_ESCAPED_HEADER = 'x-arkor-cache-route-escaped';
/**
 * The entry the request names is a member's own, not the class shell's that answers the member
 * (`runtimeCache.concreteUpgrade`): the runtime regenerates the concrete pathname, where it would
 * regenerate the class.
 */
export const CACHE_UPGRADE_HEADER = 'x-arkor-cache-upgrade';
/** The generation the edge served, and its sequence number: the base a regeneration replaces. */
export const GENERATION_HEADER = 'x-arkor-generation';
export const GENERATION_SEQ_HEADER = 'x-arkor-generation-seq';
/** What the edge observed when it asked for a regeneration: `<generationId>;colo=<colo>;at=<ms>`. */
export const SERVED_GENERATION_HEADER = 'x-arkor-served';
/** Present only under a test binding: the clock the runtime's cache handlers use for this request. */
export const TEST_CLOCK_HEADER = 'x-arkor-test-clock';
/**
 * A request an app Function was handed for a route another of the deployment's app Functions holds,
 * routed already (`MISDIRECTED_STATUS`): what the routing came to, for the Function that holds the
 * route to answer from without routing it again. Opaque to the edge, which copies it from the
 * answer it got onto the request it sends on; the runtime writes and reads it (`handoff.ts`).
 */
export const ROUTED_HEADER = 'x-arkor-routed';
/**
 * The revision the scope's tags stood at when the edge last heard of them, and when the latest of
 * its invalidations was recorded (unix ms; `-` for none): `<revision>;<invalidatedAt>`. Sent where
 * the edge hears of a scope's invalidations sooner than the Function's own reads of them would, so a
 * Function whose view of the tags is behind brings it up before it judges anything
 * (`scopeRevisionValue`, `parseScopeRevision`).
 */
export const SCOPE_REVISION_HEADER = 'x-arkor-scope-revision';
/**
 * The edge withheld the document it would have served this request: one that went out without its
 * metadata (`x-next-prelude-metadata: 0`), from a visitor the application's `htmlLimitedBots`
 * names, on a deployment whose build leaves those visitors to the stored document
 * (`htmlLimitedBotPrerenders`). The document the edge judged may be one the Function would never
 * select for the request itself — a member's own record beside its class's shell, or a partial
 * fallback's completed one — so the Function renders the page whole for such a visitor, where
 * Next.js would take it for one too, whatever it would have answered from. Set only on that
 * handoff; a client's own is dropped with every header under `PLATFORM_HEADER_PREFIX`.
 */
export const METADATA_WITHHELD_HEADER = 'x-arkor-metadata-withheld';
/** The headers that tell the runtime what to do; stripped before the application sees a request. */
export const PLATFORM_REQUEST_HEADERS: readonly string[] = [
  LOG_CORRELATION_HEADER,
  MIDDLEWARE_ONLY_HEADER,
  MIDDLEWARE_DONE_HEADER,
  MIDDLEWARE_ETAG_HEADER,
  MIDDLEWARE_REWRITE_STATUS_HEADER,
  HEADER_RULES_JUDGED_HEADER,
  RESUME_PRERENDER_HEADER,
  RESUME_PRERENDER_ESCAPED_HEADER,
  ORIGINAL_URL_HEADER,
  RESUME_STATE_HEADER,
  RESUME_STATE_LENGTH_HEADER,
  REGENERATE_HEADER,
  CAPTURE_HEADER,
  CACHE_SCOPE_REQUEST_HEADER,
  CACHE_ENTRY_HEADER,
  CACHE_ROUTE_HEADER,
  CACHE_ROUTE_ESCAPED_HEADER,
  CACHE_UPGRADE_HEADER,
  GENERATION_HEADER,
  GENERATION_SEQ_HEADER,
  SERVED_GENERATION_HEADER,
  TEST_CLOCK_HEADER,
  ROUTED_HEADER,
  SCOPE_REVISION_HEADER,
  METADATA_WITHHELD_HEADER,
];
/**
 * What the runtime says about the regeneration a request asked for, on its response: for the
 * edge's metrics only, and removed before anything reaches a client.
 */
export const CACHE_OUTCOME_HEADER = 'x-arkor-cache-outcome';
/**
 * On the Function's answer from a generation kept past its expiry, where the regeneration that was
 * to replace it failed: the Function answers it `private, no-store`, and the edge keeps it so once
 * it has laid everything else on it — the header rules it judged for a request it ran the
 * middleware for (`HEADER_RULES_LEFT_HEADER`) among them — so that no cache holds the page past the
 * regeneration that replaces it. `KEPT_GENERATION_VALUE` alone says so. An application that sets the
 * header only keeps its own answer from caches; an edge from before it lays its rules as it did.
 * Removed before anything reaches a client, as every header of the platform's is.
 */
export const KEPT_GENERATION_HEADER = 'x-arkor-kept';
export const KEPT_GENERATION_VALUE = '1';
/**
 * The tags a request invalidated at once — `updateTag`, or `revalidateTag` with no window — on its
 * response. An edge that holds what carries them would otherwise serve it on until it heard of the
 * invalidation the way it hears of any other, and Next.js has the next request read what the
 * invalidation wrote: a Server Action's caller reloading the page it changed. Removed before
 * anything reaches a client, as every header of the platform's is. Written by
 * `invalidatedTagsValue`, read by `invalidatedTagsMatcher`.
 */
export const INVALIDATED_TAGS_HEADER = 'x-arkor-invalidated-tags';
/**
 * Beside `INVALIDATED_TAGS_HEADER`, where the host keeps revisions: the revision of the scope it
 * recorded the latest of those invalidations at. A record the host wrote at that revision or after
 * was written after them, and is not touched. A header of its own, so that a reader of the tags
 * from before it reads them as it did.
 */
export const INVALIDATED_REVISION_HEADER = 'x-arkor-invalidated-revision';
/**
 * The tags a request invalidated with a window — `revalidateTag` with a profile, or with an
 * `expire` of its own — on its response. What carries them is not expired: Next.js serves it on,
 * stale, while it is made again behind the response. But an edge that holds such a record serves it
 * as the fresh one it read, and asks for no regeneration, until it hears of the invalidation the
 * way it hears of any other. Told here, it lets go of what it holds, and the next request reads
 * what the invalidation wrote and has it regenerated.
 *
 * A header of its own, and never `INVALIDATED_TAGS_HEADER`, which says expired: an edge has what
 * that one names rendered before it is served, and a window leaves the page to be served as it is.
 * An edge from before this header takes it off the answer unread, as it takes off every header of
 * the platform's before anything reaches a client, and hears of the window as it did. Written by
 * `invalidatedTagsValue` and read by `invalidatedTagsMatcher`, as that header is, and no longer
 * than it.
 */
export const WINDOWED_TAGS_HEADER = 'x-arkor-windowed-tags';
/**
 * Beside `WINDOWED_TAGS_HEADER`, where the host keeps revisions: the revision of the scope it
 * recorded the latest of those invalidations at. A record the host wrote at that revision or after
 * was written after them — its own rewrite of the one they reached, which says it is stale, or what
 * a regeneration made since — and is as fresh as it says. Without it the tags bound nothing: an
 * edge can only let go of what it holds that carries them.
 */
export const WINDOWED_REVISION_HEADER = 'x-arkor-windowed-revision';
/**
 * The entries of static GETs a Pages API published, each with the revision of its own new
 * record. No invalidation was made. Treating this as a scope invalidation would hold
 * unrelated requests for a pull of the tags (`catchUp`).
 */
export const PUBLISHED_ROUTES_HEADER = 'x-arkor-published-routes';

/** In a header of tags a request invalidated, for more tags than the header carries: every tag. */
const EVERY_TAG = '*';
/** The longest header of tags a request invalidated that a response carries; past it, `EVERY_TAG`. */
const INVALIDATED_TAGS_MAX_LENGTH = 8192;
// A GET receipt is bounded separately. The 8 KiB tag budget would discard every revision
// at about 300 publications. Even at 16 digits, a revision, colon, 25-byte id and comma
// fit in 43 bytes. All 1024 hints fit in 43 KiB of a Worker's 128 KiB response headers.
const MAX_PUBLISHED_ROUTES = 1024;
const BYTES_PER_PUBLICATION = 43;
const MAX_PUBLICATION_LENGTH = MAX_PUBLISHED_ROUTES * BYTES_PER_PUBLICATION;

/**
 * The status an app Function answers a request with when the route it is for is in another of the
 * deployment's app Functions — a deployment whose build split its routes across several
 * (`functions.split`). `421 Misdirected Request` says exactly that: this server is not the one to
 * produce the response.
 *
 * Only ever sent with `FUNCTION_HEADER`, naming the Function that holds the route, and with
 * `ROUTED_HEADER` where the request was routed on the way here. The body is the request's own, as
 * it arrived and unread, for the edge to send on. A 421 without `FUNCTION_HEADER` is the
 * application's own, and is no business of the edge's.
 */
export const MISDIRECTED_STATUS = 421;
/** On a `MISDIRECTED_STATUS` answer: the name of the app Function that holds the route. */
export const FUNCTION_HEADER = 'x-arkor-function';
/**
 * The visitor's country as the platform observed it. Left on the request for the application to
 * read, where a Vercel-hosted one read `x-vercel-ip-country`.
 */
export const IP_COUNTRY_HEADER = 'x-arkor-ip-country';

/**
 * Where a scope's tags stand: the revision of its latest change a reader may judge by, and when its
 * latest invalidation was recorded (unix ms), `null` where none was.
 */
export interface ScopeRevision {
  readonly revision: number;
  readonly invalidatedAt: number | null;
}

/** In `SCOPE_REVISION_HEADER`, for a scope none of whose tags was ever invalidated. */
const NEVER_INVALIDATED = '-';

/**
 * `scope` as `SCOPE_REVISION_HEADER` carries it: whole numbers, as `parseScopeRevision` reads them,
 * so a moment kept to a fraction of a millisecond still reads as one.
 */
export function scopeRevisionValue(scope: ScopeRevision): string {
  const at =
    scope.invalidatedAt === null ? NEVER_INVALIDATED : String(Math.trunc(scope.invalidatedAt));
  return `${String(Math.trunc(scope.revision))};${at}`;
}

/** A whole number a header can carry, or `undefined` for anything else. */
function wholeNumber(value: string): number | undefined {
  if (!/^\d+$/u.test(value)) {
    return undefined;
  }
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** What `SCOPE_REVISION_HEADER` says; `undefined` for none, or for a value that does not read. */
export function parseScopeRevision(value: string | null): ScopeRevision | undefined {
  if (value === null) {
    return undefined;
  }
  const [revisionPart = '', atPart = '', ...rest] = value.split(';');
  const revision = wholeNumber(revisionPart);
  if (revision === undefined || rest.length > 0) {
    return undefined;
  }
  if (atPart === NEVER_INVALIDATED) {
    return { revision, invalidatedAt: null };
  }
  const invalidatedAt = wholeNumber(atPart);
  return invalidatedAt === undefined ? undefined : { revision, invalidatedAt };
}

export function isRegenerateMode(value: string | null): value is RegenerateMode {
  return value !== null && (REGENERATE_MODES as readonly string[]).includes(value);
}

/** Every character but visible ASCII, and `%`, which marks what was escaped. */
const UNSAFE_IN_HEADER = /[^\u{21}-\u{24}\u{26}-\u{7E}]/gu;

/**
 * A route or a prerender's id as a header carries it between the edge and the runtime
 * (`RESUME_PRERENDER_HEADER`, `CACHE_ROUTE_HEADER`). Next.js names what it builds by the characters
 * a path reads as — a Japanese slug stays Japanese — and a header value is bytes: `Headers` refuses
 * a character past U+00FF outright. So what a header cannot carry is escaped, `%` with it, and a
 * name in plain visible ASCII goes as it is.
 */
export function pathHeaderValue(name: string): string {
  return name.replaceAll(UNSAFE_IN_HEADER, (character) => encodeURIComponent(character));
}

/**
 * The name a header written by `pathHeaderValue` carries: `undefined` when there is no header, and
 * the value as it came in the one case it cannot be read back, an escape that is not one.
 */
export function pathFromHeader(value: string | null): string | undefined {
  if (value === null) {
    return undefined;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** What `Headers` takes as it is: bytes, with no NUL and no line break among them. */
const NOT_AS_IS_IN_HEADER = /[\0\n\r\u{100}-\u{10FFFF}]/u;

/**
 * The headers that name a route or a prerender to the runtime: `escapedName` with the name escaped
 * where a header cannot carry it (`pathHeaderValue`), and `name` with the name as it is, wherever a
 * header can carry it so. The edge and an application's Function are deployed apart, and a Function
 * built before the escape reads `name` as it comes: sent escaped there, a name with a space or an
 * accent in it (`/sticks & stones`, `/café`) was no name that Function knew. A name no header could
 * carry as it is was never sent to one that way.
 */
export function pathHeaders(
  name: string,
  escapedName: string,
  path: string,
): Record<string, string> {
  return {
    [escapedName]: pathHeaderValue(path),
    ...(!NOT_AS_IS_IN_HEADER.test(path) && { [name]: path }),
  };
}

/**
 * The name `pathHeaders` sent: the escaped header's, read back, else the other's as it came — what
 * an edge from before the escape sends. `undefined` when the request carries neither.
 */
export function pathFromHeaders(
  headers: Headers,
  name: string,
  escapedName: string,
): string | undefined {
  const escaped = headers.get(escapedName);
  return escaped === null ? (headers.get(name) ?? undefined) : pathFromHeader(escaped);
}

/** `tag` escaped as a URI component, `*` with it; `undefined` for one with half a surrogate pair. */
function escapedTag(tag: string): string | undefined {
  try {
    return encodeURIComponent(tag).replaceAll('*', '%2A');
  } catch {
    return undefined;
  }
}

/**
 * The value of `INVALIDATED_TAGS_HEADER`, or of `WINDOWED_TAGS_HEADER`, for `tags`: each escaped as
 * a URI component — a comma, a character no header carries, and `*`, which stands for every tag,
 * with it — and separated by commas. `EVERY_TAG` for a list longer than the header carries, and for
 * one with a tag no escape can say (half a surrogate pair).
 */
export function invalidatedTagsValue(tags: Iterable<string>): string {
  const escaped: string[] = [];
  for (const tag of tags) {
    const one = escapedTag(tag);
    if (one === undefined) {
      return EVERY_TAG;
    }
    escaped.push(one);
  }
  const value = escaped.join(',');
  return value.length > INVALIDATED_TAGS_MAX_LENGTH ? EVERY_TAG : value;
}

/** Keep the same recent revisions on the response as the edge can retain in its scope. */
export function rememberPublishedRoute(
  entries: Map<string, number>,
  entryId: string,
  revision: number,
): void {
  if ((entries.get(entryId) ?? -1) >= revision) return;
  entries.delete(entryId);
  entries.set(entryId, revision);
  if (entries.size > MAX_PUBLISHED_ROUTES) {
    const oldest = entries.keys().next();
    if (oldest.done !== true) entries.delete(oldest.value);
  }
}

/** A revision per entry, as a response can publish several GETs in succession. */
export function publishedRoutesValue(routes: ReadonlyMap<string, number>): string {
  const pairs: string[] = [];
  for (const [entryId, revision] of routes) {
    pairs.push(`${String(revision)}:${entryId}`);
  }
  return pairs.join(',');
}

/** A legacy wildcard or unreadable list can only tell the edge to drop its local copies. */
export function parsePublishedRoutes(value: string): ReadonlyMap<string, number> | undefined {
  if (value === EVERY_TAG || value.length > MAX_PUBLICATION_LENGTH) return undefined;
  const bounds = new Map<string, number>();
  for (const pair of value.split(',')) {
    const split = pair.indexOf(':');
    if (split < 1) return undefined;
    const revision = wholeNumber(pair.slice(0, split));
    const entryId = pair.slice(split + 1);
    if (revision === undefined || !isId(ENTRY_ID_PREFIX, entryId)) return undefined;
    rememberPublishedRoute(bounds, entryId, revision);
  }
  return bounds;
}

/** The tags a header `invalidatedTagsValue` wrote names; `undefined` for every tag. */
function namedTags(value: string): ReadonlySet<string> | undefined {
  if (value === EVERY_TAG) {
    return undefined;
  }
  try {
    return new Set(value.split(',').map((tag) => decodeURIComponent(tag)));
  } catch {
    // What it named cannot be told, so it may have named any.
    return undefined;
  }
}

/**
 * The revision an `INVALIDATED_REVISION_HEADER` or a `WINDOWED_REVISION_HEADER` names, or
 * `undefined` for none — and for one that cannot be read, which then bounds nothing.
 */
function namedRevision(value: string | null | undefined): number | undefined {
  if (value === null || value === undefined || !/^\d+$/u.test(value)) {
    return undefined;
  }
  const revision = Number(value);
  return Number.isSafeInteger(revision) ? revision : undefined;
}

/**
 * Whether what carries `tags`, written at `revision`, is touched by an `INVALIDATED_TAGS_HEADER` of
 * `value` and an `INVALIDATED_REVISION_HEADER` of `bound` — or by a `WINDOWED_TAGS_HEADER` and its
 * `WINDOWED_REVISION_HEADER`, which are written the same way: one of the tags is among those named —
 * any, where every tag is named or the list cannot be read — and, where the bound names a revision
 * and the record's is known, it was written before it.
 */
export function invalidatedTagsMatcher(
  value: string,
  bound?: string | null,
): (tags: readonly string[], revision?: number) => boolean {
  const named = namedTags(value);
  const below = namedRevision(bound);
  const before = (revision: number | undefined): boolean =>
    below === undefined || revision === undefined || revision < below;
  return named === undefined
    ? (tags, revision) => tags.length > 0 && before(revision)
    : (tags, revision) => before(revision) && tags.some((tag) => named.has(tag));
}
