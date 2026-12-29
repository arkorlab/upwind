import { artifactRefSchema, sha256HexSchema, shellEncodingsSchema } from '../artifact/artifact.ts';
import {
  documentRewriteHintSchema,
  documentRewriteHintsSchema,
  exclusiveRewriteHints,
  rewriteHintConflict,
  rootRewriteHintSchema,
  routeGatesSchema,
  routeHasSchema,
  routerReferencesSchema,
  splitFunctionNameSchema,
} from '../bundle/carried.ts';
import { KEY_SCHEMA_VERSION, MAX_TAGS_PER_ENTRY } from '../cache/keys.ts';
import { generationTagSchema } from '../cache/tag-schema.ts';
import { deploymentFingerprintSchema } from '../deployment/fingerprint.ts';
import { imagesConfigSchema } from '../images/config.ts';
import type { LocaleRouting } from '../request/locale-routing.ts';
import * as z from '../schema/index.ts';
const PAGES_FALLBACK_PRIVACY = 3;

/**
 * Bumped when a manifest starts to mean something an older reader would get wrong. An edge that
 * does not know the version refuses the manifest and proxies the project, which is the safe side.
 * Not bumped for a field an older reader drops and serves no worse without than it did before
 * the field existed: for the window of a rolling deployment of the edge, what such a reader
 * loses is the field's improvement, where a version it does not know would lose it every route
 * of the project.
 *
 * Nor is what a version accepts ever narrowed: a reader of a version takes every manifest a
 * writer of it wrote, so that a rollout of the edge never refuses a manifest it served the day
 * before. What a manifest may not carry is refused where it is written — at the build and at
 * the upload — not where it is read. One thing is looked at where it is read as well, since a digest
 * vouches for the bytes and not for what answering with them does: a header, a content type or a
 * status no response can carry (`checkManifestContentTypes` in `@stayingupwind/edge`). A manifest
 * with one would throw for each request it answers, and is read as none instead. The bundle's own
 * schema refuses such a header and such a content type at the build (`bundle/schema.ts`,
 * `bundle/blob.ts`), so no manifest a writer wrote is lost to it.
 *
 * 4: a build with a `basePath` is routed at the edge, its dynamic routes and its rules with it, and
 * a rule of `next.config` is matched without regard to case, as Next.js's router matches it. A
 * reader of 3 matched rules by case: given such a build, it would serve a class's shell where a
 * rule spelled in another case claims the path (`/Shop/:slug` for `/docs/shop/x`).
 *
 * 5: a header's `$` references are filled the way the deployment's Functions fill them, which is in
 * one pass where the manifest says `routerReferences: 'one-pass'`. A reader of 4 drops the field
 * and fills every header in turn: given such a deployment, it would answer a `$10` against one
 * capture with the capture and a `0`, where the deployment's Function answers `$10`.
 *
 * 6: a stored manifest may name a route's headers, conditions and preloads by their place in its
 * `tables` (`stored.ts`). A reader of 4 or 5 would take those places for the values themselves.
 *
 * 7: `staticFileRequestKeys` names actual file request URLs. A reader of 6 would reinterpret a
 * missing request through the asset-prefix rewrite and could serve another file. Writers keep
 * version 6 when that field is absent, so ordinary deployments keep their stored bytes.
 *
 * 8: `pagesFallbacks` loading shells also appear in the route table. A reader that drops their
 * fallback authority could serve a loading shell without generating its concrete member. Version-3
 * `staticPages` members require the same reader even without a loading table. Ordinary manifests
 * keep 6 or 7; earlier readers refuse the unsupported version.
 *
 * 9: the stored tables may also hold build tags and segment descriptors. Their references need
 * a version-9 reader. The optional writer keeps the build's earlier format when it saves no bytes.
 *
 * 10: a split build can store exact path membership and Function ownership together.
 *
 * 11: `localeRouting` says which path the rules of a build with `i18n` are matched on, and the
 * manifest carries them all: a reader of 10 would match them on the path as it came, and serve the
 * file or the page a redirect claims, without the headers a rule sets on it. A manifest of any other
 * build keeps the version it had.
 */
/** The unchanged writer version for manifests that use canonical static-file keys. */
export const MANIFEST_SCHEMA_VERSION = 6;
/** The first format whose static-file keys can name actual request URLs. */
export const REQUEST_FILE_KEYS_SCHEMA_VERSION = 7;
/** Paired Pages members and loading classes require a reader that understands version three. */
export const PAGES_FALLBACK_SCHEMA_VERSION = 8;
export const COMPACT_TABLES_SCHEMA_VERSION = 9;
export const EXACT_ROUTING_SCHEMA_VERSION = 10;
export const LOCALE_ROUTING_SCHEMA_VERSION = 11;
/** The first version a manifest may store what its routes repeat in `tables` at (above). */
export const TABLES_SCHEMA_VERSION = 6;
/** The version before, which `routerReferences` was first published at. */
const ONE_PASS_REFERENCES_VERSION = 5;
/** The version before that, which every manifest published until 5 was. */
const PREVIOUS_MANIFEST_SCHEMA_VERSION = 4;
/** The version before that, which every manifest published until 4 was, and some still are. */
const EARLIEST_READ_MANIFEST_SCHEMA_VERSION = 3;
/**
 * Every version a manifest is read at: this one, and each one before it that a writer published
 * and a reader has accepted since, whose manifests are still served (above).
 */
const CANONICAL_FILE_SCHEMA_VERSIONS = [
  EARLIEST_READ_MANIFEST_SCHEMA_VERSION,
  PREVIOUS_MANIFEST_SCHEMA_VERSION,
  ONE_PASS_REFERENCES_VERSION,
  MANIFEST_SCHEMA_VERSION,
] as const;
export const READ_MANIFEST_SCHEMA_VERSIONS = [
  ...CANONICAL_FILE_SCHEMA_VERSIONS,
  REQUEST_FILE_KEYS_SCHEMA_VERSION,
  PAGES_FALLBACK_SCHEMA_VERSION,
  COMPACT_TABLES_SCHEMA_VERSION,
  EXACT_ROUTING_SCHEMA_VERSION,
  LOCALE_ROUTING_SCHEMA_VERSION,
] as const;
const HTTP_OK = 200;

/**
 * The runtime cache entry a route's document is the current generation of. Present for a route
 * whose build the cache was seeded from; the edge then reads the entry's delivery record, and
 * asks the deployment's Function to regenerate it.
 */
export const routeCacheSchema = z.object({
  entryId: z.string().min(1),
  kind: z.enum(['app-page', 'pages']),
  /** `resume`: the deployment's Function completes the document; `complete`: the document is whole. */
  delivery: z.enum(['resume', 'complete']),
  /**
   * The route the build filed a class shell under, which the runtime keys the class's entry by and a
   * member's own entry beside it (`concreteUpgrade`): `/[locale]/[orgSlug]` for `/en/[orgSlug]`.
   * Absent for a route that is no class, and in a manifest from before it was named, where the
   * class's pathname stands in for it.
   */
  route: z.string().startsWith('/').optional(),
  /**
   * The immutable build generation's tags, recorded by the host that seeded it. An acknowledged
   * immediate invalidation can then rule out the build shell even while a delivery-record lookup
   * still reports no entry. These are not the tags of a later generation, nor application response
   * headers. Absent in older manifests, where the build's tag membership is unknown.
   */
  buildTags: z.array(generationTagSchema).max(MAX_TAGS_PER_ENTRY).optional(),
});
export type RouteCache = z.infer<typeof routeCacheSchema>;

/**
 * A complete non-HTML response a host may read from its cache authority. Its current record,
 * never a response header from the application, supplies the body and its freshness. A reader
 * unaware of this separate table leaves these requests to the application's Function.
 */
export const routeBodyEntrySchema = z.object({
  pathname: z.string().startsWith('/'),
  route: z.string().startsWith('/'),
  entryId: z.string().min(1),
  bypassFor: z.array(routeHasSchema).optional(),
  function: splitFunctionNameSchema.optional(),
});
export type RouteBodyEntry = z.infer<typeof routeBodyEntrySchema>;

/** A separate exact Pages document authority, never inferred from application response headers. */
export const staticPageEntrySchema = z
  .object({
    /** Absent expects the original build-only proof; 2 requires an ISR-aware output proof. */
    staticPagePrivacy: z.literal([2, PAGES_FALLBACK_PRIVACY]).optional(),
    pathname: z.string().startsWith('/'),
    route: z.string().startsWith('/'),
    entryId: z.string().min(1),
    /** Version 3 binds the member and its paired props to this build-owned route. */
    parameters: z.record(z.string().min(1), z.string().min(1)).optional(),
    dataPathname: z.string().startsWith('/').optional(),
    bypassFor: z.array(routeHasSchema).optional(),
    function: splitFunctionNameSchema.optional(),
  })
  .refine(
    (entry) => {
      return (
        entry.staticPagePrivacy !== PAGES_FALLBACK_PRIVACY ||
        (entry.parameters !== undefined && entry.dataPathname !== undefined)
      );
    },
    { message: 'version 3 requires its parameters and paired data pathname' },
  );
export type StaticPageEntry = z.infer<typeof staticPageEntrySchema>;

/** Earlier manifest versions admit only the original build proof and fixed ISR proof. */
const fixedStaticPageEntrySchema = z.object({
  ...staticPageEntrySchema.shape,
  staticPagePrivacy: z.literal(2).optional(),
});
const fixedStaticPagesSchema = z
  .record(z.string().startsWith('/'), fixedStaticPageEntrySchema)
  .optional();

/** The scope a manifest's cache entries belong to: one deployment, under one key schema. */
export const manifestCacheSchema = z.object({
  keySchemaVersion: z.literal(KEY_SCHEMA_VERSION),
  scopeId: z.string().min(1),
});
export type ManifestCache = z.infer<typeof manifestCacheSchema>;

/**
 * How many of a shell's render-blocking resources are worth naming on the response, and how long
 * one of those names may be.
 *
 * A `Link` header is read by every hop between here and the browser, and Cloudflare's Early Hints
 * cache replays it before the Function runs; six values of a couple of hundred characters keep it a
 * header rather than a payload. A page with more render-blocking resources than that has a problem
 * this cannot fix.
 */
export const MAX_PRELOAD_LINKS = 6;
export const MAX_PRELOAD_LINK_LENGTH = 256;

/** `Link` values, as `<href>; rel=preload; as=…`; see `shellPreloadLinks`. */
export const preloadLinksSchema = z
  .array(z.string().min(1).max(MAX_PRELOAD_LINK_LENGTH))
  .min(1)
  .max(MAX_PRELOAD_LINKS);

/**
 * One prefetch segment a host holds: the bytes the build wrote for it, and the pre-compressed
 * renderings of those bytes where the run produced them — the same pair a route's own shell
 * travels as, for the same reason. A segment is an RSC payload, which is text, and compresses
 * like one.
 *
 * `segments` held a bare `ArtifactRef` between the field being added and this, and changing its
 * shape narrows nothing: **no writer ever set it.** The field was added ahead of the host that
 * would fill it, and this is that host's shape. What the rule on `MANIFEST_SCHEMA_VERSION` forbids
 * is refusing a manifest that was served the day before — and there is no such manifest to refuse.
 */
export const routeSegmentSchema = z.object({
  artifact: artifactRefSchema,
  encodings: shellEncodingsSchema.optional(),
});
export type RouteSegment = z.infer<typeof routeSegmentSchema>;

/** A build-owned loading response, never a concrete member or generation authority. */
export const pagesFallbackEntrySchema = z.object({
  staticPagePrivacy: z.literal(PAGES_FALLBACK_PRIVACY),
  route: z.string().startsWith('/'),
  dataPathname: z.string().startsWith('/'),
  shell: routeSegmentSchema,
  headers: z.record(z.string(), z.string()),
  function: splitFunctionNameSchema.optional(),
  bypassFor: z.array(routeHasSchema).optional(),
});
export type PagesFallbackEntry = z.infer<typeof pagesFallbackEntrySchema>;

/** The source route and parameter key of a shell completed behind a partial fallback response. */
export const partialFallbackUpgradeSchema = z.object({
  route: z.string().startsWith('/'),
  keyedBy: z.array(z.string().min(1)).min(1).optional(),
});
export type PartialFallbackUpgrade = z.infer<typeof partialFallbackUpgradeSchema>;

/** One route the build prerendered: its pathname, its shell artifact and its response headers. */
export const routeEntrySchema = z.object({
  pathname: z.string().startsWith('/'),
  status: z.literal(HTTP_OK),
  shell: artifactRefSchema,
  /**
   * Pre-compressed renderings of `shell`, when the run produced them. Optional so a manifest from
   * before compression existed still parses and simply serves identity.
   */
  shellEncodings: shellEncodingsSchema.optional(),
  /**
   * The route's prefetch segments, by the value of `next-router-segment-prefetch` each answers
   * (`prefetchSegments`). A host that holds these in its own storage names them here and answers a
   * prefetch itself; one that leaves prefetches to the deployment's Function carries none, and so
   * does a build that wrote none.
   *
   * A reader that does not know the field drops it and hands every prefetch to the Function, which
   * is what every reader did before the field existed — so no schema version turns on it.
   */
  segments: z.record(z.string().startsWith('/'), routeSegmentSchema).optional(),
  /**
   * The page's whole React Server Components payload, as the build wrote it beside a document it
   * finished (`routePayloads`): what a router's request for the page — `rsc: 1`, naming no part of
   * it — is answered with. Held, like `segments`, by a host that answers such a request itself.
   *
   * Absent for a page a resume completes, whose payload is rendered for the request, and on a
   * manifest from before the field: a reader that does not know it hands every such request to the
   * Function, as every reader did, so no schema version turns on it.
   */
  payload: routeSegmentSchema.optional(),
  /**
   * A Pages Router page's props, as the build wrote them beside a document it finished
   * (`routePagesData`): what a client navigation's `<basePath>/_next/data/<buildId>/<page>.json` is
   * answered with, at the manifest's `pagesDataPrefix`. Absent on every other route and on a
   * manifest from before the field, whose reader leaves every such request to the Function, as
   * before.
   */
  pagesData: routeSegmentSchema.optional(),
  headers: z.record(z.string(), z.string()),
  /**
   * The route's policy permits any inline script, which the nonce the edge mints stops it doing.
   *
   * Absent unless it is true, so the canonical JSON the manifest id is taken over skips it and no
   * deployment whose policies say nothing of the sort publishes a different manifest for it.
   */
  cspUnsafeInline: z.literal(true).optional(),
  /**
   * The build's prerender this shell came from. The runtime holds the postponed state under this
   * id, so a resume names it rather than carrying the state over the wire.
   */
  prerenderId: z.string().min(1).optional(),
  /** The runtime cache entry the route is served from, when the deployment has a cache. */
  cache: routeCacheSchema.optional(),
  /**
   * A built partial fallback whose completed shell is published behind its first response, under
   * the route and parameter key named here. Absent on ordinary shells and older manifests; a
   * reader unaware of this field keeps serving and resuming the build's fallback as before.
   */
  partialFallback: partialFallbackUpgradeSchema.optional(),
  /**
   * Conditions under which Next.js would not serve the prerender at all (a Server Action, a
   * multipart body): any one holding sends the request to the deployment's Function untouched.
   */
  bypassFor: z.array(routeHasSchema).optional(),
  /**
   * The render-blocking resources this shell's own head names, as `Link` values for the response.
   *
   * Read once from the build's bytes rather than per request: the shell is content-addressed, so
   * they cannot change without a new deployment, and parsing HTML in front of a first byte is the
   * one thing this path may not do. Absent when the head named none the build had not already
   * advertised, so the canonical JSON the manifest id is taken over is unchanged there.
   */
  preloads: preloadLinksSchema.optional(),
  /**
   * The app Function the route's code is in, when the build split the routes across more than one
   * (`AppRuntime.functions`): where its resume and its regeneration go. Absent for the first
   * Function's routes, which is every route of a deployment that was not split.
   */
  function: splitFunctionNameSchema.optional(),
});
export type RouteEntry = z.infer<typeof routeEntrySchema>;

/**
 * How long the edge waits on the resume that completes a shell. There is one way to obtain the
 * dynamic suffix — ask the deployment's own Function for what the postponed state left out — so
 * what travels here is the budget, not a choice of mechanism.
 */
export const continuationConfigSchema = z.object({
  firstByteTimeoutMs: z.number().int().positive(),
  totalTimeoutMs: z.number().int().positive(),
});
export type ContinuationConfig = z.infer<typeof continuationConfigSchema>;

export const assetPathClassSchema = z.enum([
  'immutable',
  'chunks',
  'css',
  'media',
  'runtime',
  'build-manifests',
]);
export type AssetPathClass = z.infer<typeof assetPathClassSchema>;

export const assetPolicySchema = z.object({
  pathClasses: z.array(assetPathClassSchema),
  /**
   * Largest asset the edge will hold. A subrequest carries no `Content-Length`, so this bounds a
   * read rather than a comparison against a declared size: an asset past it is delivered in full
   * and left to the caches after the edge.
   */
  maxBytes: z.number().int().positive(),
});
export type AssetPolicy = z.infer<typeof assetPolicySchema>;

/** The Functions a deployment runs as. */
export const appRuntimeSchema = z.object({
  deploymentId: z.string().min(1),
  /** The user Function in the applications namespace that serves every request the edge does not. */
  scriptName: z.string().min(1),
  /** A small Function holding only the middleware, dispatched before a shell is served. */
  middlewareScriptName: z.string().min(1).optional(),
  /**
   * The app Functions after the first, by the name the bundle gives each (`app-2`, …), with the
   * name each is reached by — `scriptName` being the first's. Present only for a deployment whose
   * build split its routes across them (`functions.split`): each route is answered by the Function
   * its entrypoint is placed in, and a request no table places goes to the first, which answers it
   * or names the Function that does.
   *
   * An edge that does not know the field drops it and sends every request to the first Function,
   * which then names another for the routes it does not hold — an answer only an edge that knows
   * the field can act on. No schema version turns on it, because none would help: an edge that
   * refused the manifest would send everything to the first Function all the same. What keeps such
   * an edge from serving a split deployment is the order a host rolls out in.
   */
  functions: z.record(splitFunctionNameSchema, z.string().min(1)).optional(),
});
export type AppRuntime = z.infer<typeof appRuntimeSchema>;

/** The bytes of a static file, as storage holds them under the hash. */
const staticFileBytesSchema = z.object({
  sha256: sha256HexSchema,
  byteLength: z.number().int().nonnegative(),
  contentType: z.string().min(1),
});

/**
 * A file the edge serves from storage without asking anyone: `_next/static`, `public/`, 404 pages.
 *
 * `deploymentId` and `previous` are what the manifest keeps of the deployment served just before,
 * for the documents of that deployment still open in browsers, which ask for their own files by
 * their own `dpl`. An edge that does not know the fields drops them and answers such a request as
 * it did before they existed — with the Function's 404 — which is why they are not a schema version
 * (see `MANIFEST_SCHEMA_VERSION`).
 */
export const staticFileEntrySchema = staticFileBytesSchema
  .extend({
    /**
     * Content-addressed by the build: cacheable forever, shared across deployments, and the same
     * bytes whichever deployment asks for the name.
     */
    immutable: z.boolean(),
    /**
     * The status the file is answered with, when it is not 200: an error document's, which the
     * host reads off the file's name under the build's `basePath` — a name the edge, which does not
     * know the `basePath`, cannot tell from a `public/` file's.
     */
    status: z.number().int().positive().optional(),
    /**
     * That the file is a page Next.js wrote as one (`isPageFile`), where the name it is held under
     * does not say so: a rewrite's source, which may lead to a page or to HTML of `public/`
     * (`isPageEntry`). A reader that does not know the field serves the page as it did before the
     * field existed, with no nonce of the project's in it, which is why it is no schema version.
     */
    page: z.literal(true).optional(),
    /** The deployment that built the file, when it is not the manifest's own. */
    deploymentId: z.string().min(1).optional(),
    /**
     * A kept build (`deploymentId`) that answers only a request whose `dpl` names its deployment,
     * set by whoever keeps it. Its name is one the manifest's own deployment answers itself: a file
     * under a build id both builds have — Next.js gives every build with a `deploymentId` the same
     * build id (`getBuildId`) — at a path this deployment ships nothing at, such as under a
     * `basePath` the deployment before had. A request naming no deployment is the manifest's own
     * deployment's, and its routing answers it (`staticFileBuildWithoutDpl`). A reader that does
     * not know the field answers every request with the kept build, as before the field existed.
     */
    dplOnly: z.literal(true).optional(),
    /**
     * The same name as the deployment before built it, when the name is not a content hash — a
     * build manifest under a build id that stays the same from build to build. Its documents ask
     * for the name by their deployment, and get the bytes that deployment gave it.
     */
    previous: staticFileBytesSchema.extend({ deploymentId: z.string().min(1) }).optional(),
    /**
     * What the rules of `next.config` with no condition set on the file, in a manifest of a build
     * with `i18n` from before `localeRouting`, whose rules the edge could not judge on each request:
     * judged against the path Next.js's router matches when the manifest was written, each name
     * lowercased, and laid on the file's answer as a rule the edge judges itself is — over its own
     * lifetime and its type, never over what describes its bytes on the wire
     * (`SHIPPED_FILE_ENTITY_HEADERS`). Present on any file only beside `staticFileHeaders`; read,
     * and no longer written.
     *
     * A reader that does not know the field drops it, and serves the file without them, as every
     * file of such a build was served before the field existed — which is why it is no schema
     * version (see `MANIFEST_SCHEMA_VERSION`). Stored by its place in the manifest's `tables`, as a
     * route's headers are (`stored.ts`).
     */
    headers: z.record(z.string(), z.string()).optional(),
    /**
     * The same, for the file asked for under the application's asset prefix
     * (`staticFileAssetPrefix`), which is how its pages ask for every file of its `_next`: the
     * rules are judged on the path asked for, and one written for `/assets/_next/static/:path*` or
     * for `/_next/static/:path*` sets its headers on that spelling alone. Present only where the
     * two spellings are set different headers — an empty record where the prefixed one is set none
     * — and absent where they agree, which a rule over every path leaves them doing.
     */
    assetPrefixHeaders: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((entry, ctx) => {
    // On the manifest's own build, `dplOnly` would name no deployment to answer, and a reader that
    // finds no kept build answers every request with the file.
    if (entry.dplOnly === true && entry.deploymentId === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: '`dplOnly` is said of a kept build, which names its `deploymentId`',
        path: ['dplOnly'],
      });
    }
  });
export type StaticFileEntry = z.infer<typeof staticFileEntrySchema>;

/**
 * A pattern as Next.js compiled it, read as the upload that checked it to compile wrote it (see
 * `MANIFEST_SCHEMA_VERSION` on why it is not checked again here).
 */
const patternSchema = z.string().min(1);

export const middlewareMatcherSchema = z.object({
  sourceRegex: patternSchema,
  has: z.array(routeHasSchema).optional(),
  missing: z.array(routeHasSchema).optional(),
});
export type MiddlewareMatcher = z.infer<typeof middlewareMatcherSchema>;
/**
 * A rule `next build` wrote itself, which Next.js's router matches with the default locale taken out
 * of the path again (`rulePathname`). Said only beside `localeRouting`: elsewhere there is one path.
 */
const internalRule = { internal: z.literal(true).optional() };
const middlewareConfigSchema = z.object({ matchers: z.array(middlewareMatcherSchema) });
const staticFilesSchema = z.record(z.string().startsWith('/'), staticFileEntrySchema);

/**
 * What a host needs to serve a member of a dynamic route that has no class shell from the record a
 * runtime cache makes of it: the first request for the member is rendered by the deployment's
 * Function, which keeps the render — an App Router page whose unknown members block on their
 * render, or a Pages Router page with `fallback` — and every request after it may be answered from
 * that record without the Function.
 *
 * `route` and `kind` are what the record's entry is keyed by with the member's pathname
 * (`deriveEntry`): the route the build filed the class under, which is not always the template a
 * request matches (`/[locale]/blog/[slug]` for `/en/blog/[slug]`). `bypassFor` is the class's, as a
 * route's is (`routeEntrySchema`). `keyedBy` names the parameters the record is keyed by where they
 * are some of the route's and not all (Next.js 16.4, `keyedParameters`): every member that shares
 * them is answered from one record, keyed by the shell they complete to (`memberEntryPathname`).
 *
 * A reader that does not know the field drops it and sends every member to the Function, as every
 * reader did before the field existed — so no schema version turns on it. One that knows the field
 * but not `keyedBy` reads a member's own record where there is none, and sends the member on to the
 * Function as it would a member never rendered.
 */
export const memberRouteSchema = z.object({
  route: z.string().startsWith('/'),
  kind: z.enum(['app-page', 'pages']),
  bypassFor: z.array(routeHasSchema).optional(),
  keyedBy: z.array(z.string().min(1)).min(1).optional(),
});
export type MemberRoute = z.infer<typeof memberRouteSchema>;

/**
 * One of the application's dynamic route matchers, as Next.js compiled and ordered them. The
 * first whose pattern and conditions match a pathname is the route Next.js would serve; `route`
 * names the entry in `routes` holding that class's shell, when the build produced one, and
 * `members` what serves a member from its record when it did not.
 */
export const dynamicRouteSchema = z.object({
  sourceRegex: patternSchema,
  has: z.array(routeHasSchema).optional(),
  missing: z.array(routeHasSchema).optional(),
  route: z.string().startsWith('/').optional(),
  members: memberRouteSchema.optional(),
  /**
   * The app Function the route's code is in, when that is not the first (`AppRuntime.functions`):
   * where a request of the class goes when nothing ahead of the dynamic routes claims it.
   */
  function: splitFunctionNameSchema.optional(),
  /**
   * The route the build declared a gate for (`gates`) that a request this matches lands on, or
   * asks the data of: the request is that gate's to answer first. Absent on every other dynamic
   * route, and on every one of a deployment that declares no gate.
   */
  gated: z.string().startsWith('/').optional(),
});
export type DynamicRoute = z.infer<typeof dynamicRouteSchema>;
/**
 * A rule Next.js evaluates before its dynamic routes (a redirect, a rewrite); the edge stays out.
 * One evaluated before the filesystem as well — a redirect, a `beforeFiles` rewrite — claims a
 * shipped file's path too; an `afterFiles` rewrite does not.
 */
const reservedRouteSchema = middlewareMatcherSchema.extend({
  ...internalRule,
  beforeFiles: z.literal(true).optional(),
  /**
   * That Next.js judges the rule ahead of the middleware, once, on the request as the client sent it:
   * a redirect (`manifestAfterMiddleware`). Said only of a deployment that has a middleware, and
   * whose Functions know it (`reservedRoute` in the bundle): those of any other are told by the
   * `Location` they set (`redirectedAhead`). A reader that does not know the field drops it, and asks
   * the rule of what the middleware made of a request as well, as every reader did before the field
   * existed — so no schema version turns on it.
   */
  beforeMiddleware: z.literal(true).optional(),
  /** An internal afterFiles destination used only to select the first split Function to ask. */
  dispatchDestination: z.string().startsWith('/').optional(),
});
export type ReservedRoute = z.infer<typeof reservedRouteSchema>;
/** Pathnames Next.js resolves exactly, ahead of its dynamic routes, that hold no shell. */
const exactPathnamesSchema = z.record(z.string().startsWith('/'), z.literal(true));
/**
 * Of the pathnames Next.js resolves exactly — `exactPathnames`, and the members of a route the build
 * prerendered without a shell — the ones an app Function other than the first answers, with its
 * name. Present only for a deployment whose routes are split (`AppRuntime.functions`).
 */
const exactFunctionsSchema = z.record(z.string().startsWith('/'), splitFunctionNameSchema);
/**
 * The pages of their own — routes that are no template — that a dynamic route's pattern also
 * matches, under each spelling the router finds one by. Next.js finds such a page by its name, ahead
 * of that route (`getItem`), where a member of the route is found by the route itself; the pattern
 * alone cannot tell the two apart. Read only for a pathname that escapes something, where the
 * readings differ (`pageKeyOf`, `gateFor`): a page no dynamic route's pattern matches is one of its
 * own without being listed.
 *
 * Present, empty or not, on every manifest of a build whose routing the edge reproduces. A manifest
 * from before it was published has none, and its reader finds a page as spelled and then decoded
 * whole, as that build's Functions do — so no schema version turns on it.
 */
const filesystemPagesSchema = z.record(z.string().startsWith('/'), z.literal(true));
/**
 * A `next.config` header rule, as Next.js compiled it: judged on each request, in the order the
 * rules were declared, for a shell and for a shipped file alike.
 */
export const headerRuleSchema = z.object({
  sourceRegex: patternSchema,
  has: z.array(routeHasSchema).optional(),
  missing: z.array(routeHasSchema).optional(),
  ...internalRule,
  headers: z.record(z.string(), z.string()),
  /**
   * What a document the edge composes takes from the rule in place of `headers`: the policy the rule
   * sets with the edge's recovery script permitted, which such a document may carry and nothing else
   * the rule matches can. Absent where the rule sets no policy it widens.
   */
  documentHeaders: z.record(z.string(), z.string()).optional(),
  /**
   * Recovery sources for raw names whose enforcing policy is known only after interpolation.
   * Applied only to a document's resolved CSP, leaving other captured fields as configured.
   */
  documentRecoverySources: z.record(z.string(), z.string()).optional(),
  /**
   * The routing phase the rule came from (`headerPhases`), which says what Next.js judges it on:
   * one ahead of the middleware (`beforeMiddleware`) on the request as the client sent it, for
   * whatever answers it; one that runs on a match (`onMatch` — the year-long `Cache-Control` of a
   * build's own assets among them) on the request as it is finally matched, by what answers it.
   * What the edge judges for a Function to leave off is the first alone (`aheadOfMiddleware`).
   * Absent on every rule of a manifest from before it was published, of whose rules no phase can be
   * told; a reader that does not know the field drops it, so no schema version turns on it.
   */
  phase: z.enum(['beforeMiddleware', 'afterFiles', 'onMatch']).optional(),
});
export type HeaderRule = z.infer<typeof headerRuleSchema>;

const staticFileLocalesSchema = z.object({
  basePath: z.string(),
  locales: z.array(z.string().min(1)).min(1),
});
export type StaticFileLocales = z.infer<typeof staticFileLocalesSchema>;

const staticFileAssetPrefixSchema = z.object({
  basePath: z.string(),
  assetPrefix: z.string().min(1),
});
export type StaticFileAssetPrefix = z.infer<typeof staticFileAssetPrefixSchema>;

const spelledPrefixSchema = z.object({
  basePath: z.string(),
  locales: z.array(z.string().min(1)).min(1).optional(),
});
export type SpelledPrefix = z.infer<typeof spelledPrefixSchema>;

const localeDomainSchema = z.object({
  domain: z.string().min(1),
  defaultLocale: z.string().min(1),
  locales: z.array(z.string().min(1)).optional(),
  http: z.literal(true).optional(),
});

/**
 * What `rulePathnamesOf` reads the path a rule is matched on by, and `localeRedirectOf` whether the
 * root sends a visitor elsewhere (`LocaleRouting`).
 */
const localeRoutingSchema: z.Schema<LocaleRouting> = z.object({
  basePath: z.string(),
  assetPrefix: z.string().min(1).optional(),
  locales: z.array(z.string().min(1)).min(1),
  defaultLocale: z.string().min(1),
  domains: z.array(localeDomainSchema).min(1).optional(),
  trailingSlash: z.literal(true).optional(),
  detectsLocale: z.literal(true).optional(),
});

const manifestFields = {
  projectId: z.string().min(1),
  runId: z.string().min(1),
  generatedAt: z.iso.datetime(),
  /** Where the deployment is published: its own preview host, or a hostname in front of it. */
  origin: z.object({
    scheme: z.literal('https'),
    host: z.string().min(1),
  }),
  deployment: deploymentFingerprintSchema,
  continuation: continuationConfigSchema,
  routes: z.record(z.string().startsWith('/'), routeEntrySchema),
  assetPolicy: assetPolicySchema,
};

/**
 * The provider-agnostic contract between a host and any delivery topology.
 * Nothing in here refers to particular storage, keys or strategies.
 */
const projectFields = {
  /** The Functions this deployment runs as: the application's, and its middleware's. */
  app: appRuntimeSchema,
  /** Files served straight from storage, by pathname. */
  staticFiles: staticFilesSchema.optional(),
  /**
   * Exact Node.js route-handler responses whose non-HTML generations a host may serve whole.
   * Separate from document routes: older readers keep forwarding them, as they did before this
   * field existed. Omitted when the host serves none, preserving existing manifests' bytes.
   */
  routeBodies: z.record(z.string().startsWith('/'), routeBodyEntrySchema).optional(),
  /** Exact static Pages authority, versioned per entry. Absent publications stay private. */
  staticPages: z.record(z.string().startsWith('/'), staticPageEntrySchema).optional(),
  /** Separate immutable loading shells for supported Pages fallback classes. */
  pagesFallbacks: z.record(z.string().startsWith('/'), pagesFallbackEntrySchema).optional(),
  /** The application's middleware matchers: a document these match is not served without it. */
  middleware: middlewareConfigSchema.optional(),
  /** A concrete, resumable document the build proved for a speculative root rewrite read. */
  rootRewriteHint: rootRewriteHintSchema.optional(),
  /** Optional segment prefixes for preparing a generated document while middleware runs. */
  documentRewriteHint: documentRewriteHintSchema.optional(),
  documentRewriteHints: documentRewriteHintsSchema.optional(),
  /**
   * The application's dynamic routes in Next.js's own order, so a pathname no exact route names
   * can still be served the shell of the class it belongs to — and only when Next.js itself
   * would have picked that class.
   */
  dynamicRoutes: z.array(dynamicRouteSchema).optional(),
  /**
   * The application keeps its pages behind a trailing slash (`trailingSlash`): a route is named by
   * the spelling a request asks for it by (`/about/`), and a member of a dynamic route's class is
   * asked for with the slash as well (`matchDynamicRoute`). Absent for any other application — and
   * on a manifest from before it was published, whose reader matches no member with the slash,
   * which leaves such a member to the Function as every one of its pages was left then.
   */
  trailingSlash: z.literal(true).optional(),
  reservedRoutes: z.array(reservedRouteSchema).optional(),
  exactPathnames: exactPathnamesSchema.optional(),
  exactFunctions: exactFunctionsSchema.optional(),
  filesystemPages: filesystemPagesSchema.optional(),
  headerRules: z.array(headerRuleSchema).optional(),
  /**
   * How the deployment's Functions fill a header's `$` references (`routerReferencesSchema`): the
   * edge fills a rule's headers the same way, so a response gets no value from the edge that the
   * Function would not have given it. Absent on a manifest of a deployment whose Functions route
   * with the router from before 16.4 — every manifest from before this was published among them —
   * whose headers the edge fills the way that router did.
   */
  routerReferences: routerReferencesSchema.optional(),
  /**
   * Whether the deployment's Functions read a path as Next.js's own router does
   * (`DeploymentBundle.routesAsWritten`): a page of its own found by the one path a URL writes its
   * name as (`pagePathOf`), a dynamic route and a middleware's matcher matched with case. The edge
   * then finds a page, its gate and its middleware so. Absent on a manifest of an earlier adapter's
   * deployment, whose Functions match without regard to case, as the edge then does: read otherwise,
   * it would judge a request by one page and hand it to a Function that answers with another. They
   * find a page decoded whole, but for those of 0.10.0 and 0.11.0, which find it by that one path, and
   * which of the two a manifest does not say: the edge answers with a page what both find it by, and
   * leaves any other path to them (`servedPageKey`). A reader that does not know the field drops it,
   * and reads every path as it did — so no schema version turns on it.
   */
  routesAsWritten: z.literal(true).optional(),
  /**
   * How the application's router puts a locale in front of the path a request is routed by, with
   * `i18n`: the path every rule and every matcher of the manifest is matched on
   * (`rulePathnamesOf`). Such a manifest carries every rule of `next.config` ahead of the
   * filesystem and every one that sets a header, as any other does, though not the application's
   * dynamic routes: a class of pages with a locale in front is still its Function's to pick.
   *
   * Written at a version of its own, which is refused without it (`LOCALE_ROUTING_SCHEMA_VERSION`).
   * On a manifest of a version before that, it is what 0.10.0 and 0.11.0 wrote as `i18n`, read by this
   * name (`fromStoredManifest`). Absent on one of any other build, and on one of a build with `i18n`
   * from before them all, which carries the rules `next build` writes itself alone and folded the rest
   * into its routes' headers (`foldedHeaderRules`) and its files' (`staticFileHeaders`).
   */
  localeRouting: localeRoutingSchema.optional(),
  /**
   * The unconditional header rules of a build whose rules the edge could not judge on a request, in
   * a manifest from before it could: one with `i18n`, published before `localeRouting`, and one with
   * a `basePath`, from before the edge routed it. Such a manifest has no `headerRules` but the ones
   * `next build` writes itself. These are judged against a route's own pathname, as the deployment
   * judged them when it folded them into the route's headers, and laid over the headers of a
   * generation the runtime cache answers with. No manifest is written with them any more.
   */
  foldedHeaderRules: z.array(headerRuleSchema).optional(),
  /**
   * Whether the headers held of a page — by its route here, by the cache's record of the build — are
   * those its render set, and none a rule of `next.config` did, which the edge judges on each
   * request. A `Link` among them is then the page's own, the preloads React named, and goes out
   * behind the one routing sets, as Next.js appends it (`app-page-runtime.ts`).
   *
   * Absent on a manifest from before, whose unconditional rules are in both: whose a `Link` is
   * cannot be told there, and a rule's goes out in its place. A reader that does not know the field
   * drops it and lays the rules it judges over the headers as it did, so no schema version turns
   * on it.
   */
  headersAsRendered: z.literal(true).optional(),
  /** The application's `next/image` configuration: the edge answers `/_next/image` with it. */
  images: imagesConfigSchema.optional(),
  /**
   * The user agents the application sends blocking metadata to, as the pattern Next.js tests them
   * with (`htmlLimitedBots`) — its own list, or Next.js's, which loading the config fills in where
   * the application names none: Next.js renders a partially prerendered page whole for them, so no
   * shell is served to them. Absent where the build recorded none, and Next.js's list applies.
   * Carried as the build recorded it, a pattern the edge will not run included: whether it runs
   * one is decided where it is read (`wantsBlockingMetadata`).
   *
   * A reader that does not know the field drops it and judges every visitor by the list it has, as
   * every reader did before the field existed — so no schema version turns on it.
   */
  htmlLimitedBots: z.string().optional(),
  /**
   * Whether the build's Next.js streams a partially prerendered page to the crawlers it sends no
   * blocking metadata to: from 16.3, which renders such a page whole only for the ones it does
   * (`shouldForceDynamicPPRRender`). Next.js 16.2 renders it whole for every crawler, the ones that
   * run scripts included (`shouldWaitOnAllReady`), and no shell is served to any crawler where this
   * is absent — on a manifest of such a build, and on one from before the field existed.
   */
  crawlersStreamed: z.literal(true).optional(),
  /**
   * Whether the build's routes leave the agents `htmlLimitedBots` names to the stored document
   * (`BundleConfig.htmlLimitedBotPrerenders`, Next.js 16.5): such a visitor is served the shell
   * like anyone else, and passed on only where the document it would be served went out without
   * its metadata (`x-next-prelude-metadata: 0`). A reader that does not know the field drops it,
   * and passes every such visitor on as before — which the build's Function still answers, by its
   * own bundle — so no schema version turns on it either.
   */
  htmlLimitedBotPrerenders: z.literal(true).optional(),
  /**
   * Where a shipped file is found as well, in an application with `i18n`: behind one of its
   * default locales — its own, and each domain's — under its base path (`findStaticFile`).
   */
  staticFileLocales: staticFileLocalesSchema.optional(),
  /**
   * Where a shipped file under `<basePath>/_next/` is found as well, in an application with an
   * `assetPrefix`: under `<assetPrefix>/_next/`, which `next build` rewrites to it before the
   * filesystem is checked (`findStaticFile`).
   */
  staticFileAssetPrefix: staticFileAssetPrefixSchema.optional(),
  /**
   * Where a shipped file whose last segment names no file is found as well, in an application with
   * `trailingSlash` or `skipTrailingSlashRedirect`: by its spelling with the slash (`/manual/` is
   * the file `/manual`), which the router finds it by whether or not the build writes the redirect
   * to the slash (`findStaticFile`). Absent for any other application, and on a manifest from
   * before it was published, whose reader leaves that spelling to the Function.
   */
  staticFileTrailingSlash: z.literal(true).optional(),
  /**
   * Some file stores the headers the rules set on it (`StaticFileEntry.headers`, and
   * `assetPrefixHeaders`), and a stored manifest names them by their place in its `tables`: what a
   * reader asks before it looks at any file, so that a manifest whose files store none — every one
   * but those of a build with `i18n` from before `localeRouting`, whose rules the edge now judges as
   * any other's — costs its reading and its charge nothing more than it did (`fromStoredManifest`,
   * `manifestCharge`). Written from the files by whatever builds the manifest
   * (`buildProjectManifest`).
   *
   * A reader that does not know the field drops it, as it drops the files' headers it stands for.
   */
  staticFileHeaders: z.literal(true).optional(),
  /**
   * What Next.js's router reads of a request's path as it is written, before it decodes anything:
   * the base path, and in an application with `i18n`, the locale behind it — every one of its
   * locales (`spellsPrefixOf`). A page or a file a reading that decodes the path finds is the
   * request's only where the path writes these as the router reads them: `/b%61se/about` names
   * nothing under the base path `/base`, nor `/%65n/about` the page `/en/about`. Present for a
   * build with a base path or `i18n`, absent for any other; a manifest from before it was published
   * is read as it was, every path decoded whole.
   */
  spelledPrefix: spelledPrefixSchema.optional(),
  /**
   * Where a Pages Router page's props are asked for: `<basePath>/_next/data/<buildId>`, the build's
   * own, as a request's URL spells it (`pagesDataPrefixOf`) — what a request's pathname is compared
   * with. Present where a route holds props (`RouteEntry.pagesData`), absent otherwise; a manifest
   * that names props and nowhere to ask for them is refused where it is built
   * (`buildProjectManifest`).
   */
  pagesDataPrefix: z.string().startsWith('/').optional(),
  /**
   * The base path those props are asked for under, as the build wrote it, which the page a request
   * asks the props of is named under (`pageOfPagesData`). The prefix is not taken apart for it: a
   * base path may hold `/_next/data/` itself. Present beside a prefix under a base path, absent for
   * none.
   */
  pagesDataBasePath: z.string().startsWith('/').optional(),
  /**
   * The routes the build declared a gate for, each with the name of its gate (`routeGatesSchema`):
   * a request of any method the edge finds to be of one (`gateFor`) is asked of the gate the host
   * binds under that name before the edge serves it anything or hands it on, and is served as though
   * there were no gate only where the gate says so. Absent for a deployment that declares none —
   * every one from before the field existed among them — which the edge serves as it always did.
   *
   * A reader that does not know the field drops it, and serves each such route as one with no gate.
   * No schema version turns on it, since none would keep such a reader from that: a manifest it
   * refused would send every request of the deployment to its Function, gated or not, past the gate
   * all the same. What keeps an edge that does not know the field from serving a deployment that
   * declares a gate is the order a host rolls out in: the edge before what publishes such a
   * manifest, and before the adapter whose Functions it is of, as a version of the runtime may read
   * an escaped path as another route than the version before it did.
   */
  gates: routeGatesSchema.optional(),
  /**
   * The pathnames Next.js resolves exactly that are of a gated route — the route's own, and every
   * one the build prerendered of it — each with that route, under each spelling the router finds
   * one by (`gatedPathnamesOf`): what the edge finds a gated route of a request whose pathname the
   * build named by, before it asks the dynamic routes (`DynamicRoute.gated`). Beside `gates`, and
   * never without it.
   */
  gatedPathnames: z.record(z.string().startsWith('/'), z.string().startsWith('/')).optional(),
  /** The runtime cache the routes' entries live in. */
  cache: manifestCacheSchema.optional(),
};

/**
 * Version selection keeps formerly unknown fields unknown to the versions that ignored them.
 * This is a discriminated schema: parse/safeParse remain public, rather than object-only helpers.
 */
export const projectManifestSchema = z
  .discriminatedUnion('schemaVersion', [
    z
      .object({
        ...manifestFields,
        schemaVersion: z.literal(CANONICAL_FILE_SCHEMA_VERSIONS),
        ...projectFields,
        staticPages: fixedStaticPagesSchema,
      })
      .refine((manifest) => manifest.pagesFallbacks === undefined, {
        message: 'Pages loading classes require manifest schema version 8',
        path: ['pagesFallbacks'],
      }),
    z
      .object({
        ...manifestFields,
        schemaVersion: z.literal(REQUEST_FILE_KEYS_SCHEMA_VERSION),
        ...projectFields,
        staticPages: fixedStaticPagesSchema,
        /** Actual request URL keys, including retained files of the previous build. */
        staticFileRequestKeys: z.literal(true).optional(),
      })
      .refine((manifest) => manifest.pagesFallbacks === undefined, {
        message: 'Pages loading classes require manifest schema version 8',
        path: ['pagesFallbacks'],
      }),
    z.object({
      ...manifestFields,
      schemaVersion: z.literal([
        PAGES_FALLBACK_SCHEMA_VERSION,
        COMPACT_TABLES_SCHEMA_VERSION,
        EXACT_ROUTING_SCHEMA_VERSION,
      ]),
      ...projectFields,
      staticFileRequestKeys: z.literal(true).optional(),
    }),
    z.object({
      ...manifestFields,
      schemaVersion: z.literal(LOCALE_ROUTING_SCHEMA_VERSION),
      ...projectFields,
      staticFileRequestKeys: z.literal(true).optional(),
      localeRouting: localeRoutingSchema,
    }),
  ])
  .refine(exclusiveRewriteHints, rewriteHintConflict);
export type ProjectManifest = z.infer<typeof projectManifestSchema> & {
  readonly staticFileRequestKeys?: true | undefined;
};
