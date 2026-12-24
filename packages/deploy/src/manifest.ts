import { type EncodedShellRef, sha256HexOfText } from '@stayingupwind/core/artifact';
import {
  BuildPatternBudget,
  BuildPatternBudgetExceededError,
  type BuildPatternMatcher,
  type DeploymentBundle,
  type DocumentRewriteHint,
  dynamicRouting,
  edgeServablePrerenders,
  foldedHeaderRulesOf,
  gatedPathnamesOf,
  headerRulesOf,
  placedRoutes,
  type Prerender,
  resumablePrerenders,
  routePagesData,
  routePayloads,
  type ServableOptions,
  spelledPrefixOf,
  staticFileAssetPrefixOf,
  staticFileLocalesOf,
  staticPagesMembersOf,
  staticFallbackPagesOf,
} from '@stayingupwind/core/bundle';
import { KEY_SCHEMA_VERSION } from '@stayingupwind/core/cache';
import type { DeploymentFingerprint } from '@stayingupwind/core/deployment';
import {
  type AppRuntime,
  type BuildProjectManifestInput,
  buildProjectManifest,
  compactManifestForStorage,
  documentRewriteEntry,
  literalDocumentPath,
  literalDocumentRequestPath,
  type ProjectManifest,
  type RouteEntry,
  serializeManifest,
  spellsPrefixOf,
  type StaticFileEntry,
} from '@stayingupwind/core/manifest';
import { localeDomainsOf } from '@stayingupwind/core/paas';
import { BuildTagBudget } from '@stayingupwind/host/bundle';
import {
  nextSupportOf,
  nextVersionSupported,
  SUPPORTED_NEXT_RANGE,
} from '@stayingupwind/host/next-support';

import { oversizedManifest } from './manifest-size.ts';
import { type PublishedManifestViews, requestManifestFields } from './manifest-views.ts';
import { routeBodiesOf } from './route-bodies.ts';
import {
  documentHeaderRule,
  type ManifestContext,
  maySetPreloadPolicy,
  middlewareMatchersOf,
  routeArtifactsOf,
  routeCachesOf,
  routeEntryOf,
  routePrerendersOf,
  routeSegmentsOf,
} from './routes.ts';
import {
  type FileHeadersOutcome,
  staticFileRequestKeysOf,
  staticFilesWithHeadersOf,
} from './static-files.ts';
import { pagesFallbacksOf, staticPagesOf } from './static-pages.ts';

export { oversizedManifest } from './manifest-size.ts';
export {
  encodePublishedDocumentView,
  preferNonceDocument,
  type PublishedManifestViews,
} from './manifest-views.ts';

/**
 * The manifest a deployment publishes, assembled from its build: everything the edge answers a
 * hosted route with, and nothing read or written on the way — what it is assembled from is handed
 * in, and storing it is the caller's.
 */

/**
 * Build membership is an optional improvement, never a reason to reject a previously publishable
 * deployment. Where it exceeds either the wire or parsed-memory budget, omit each complete list
 * before the final admission check. Unknown membership preserves the older reader's behavior.
 */
function withoutBuildTags(manifest: ProjectManifest): ProjectManifest {
  let changed = false;
  const routes: ProjectManifest['routes'] = {};
  for (const [pathname, route] of Object.entries(manifest.routes)) {
    if (route.cache?.buildTags === undefined) {
      routes[pathname] = route;
      continue;
    }
    const cache = { ...route.cache };
    delete cache.buildTags;
    changed = true;
    routes[pathname] = { ...route, cache };
  }
  const fitted = changed ? { ...manifest, routes } : manifest;
  return fitted;
}

/** Check optional aggregation without first cloning or serializing its tag objects. */
function boundedBuildTags(manifest: ProjectManifest): ProjectManifest {
  const budget = new BuildTagBudget();
  for (const route of Object.values(manifest.routes)) {
    if (route.cache !== undefined && budget.fit(route.cache) !== route.cache) {
      return withoutBuildTags(manifest);
    }
  }
  return manifest;
}

/** Try the smaller format only for publishers whose serving and rollback readers understand it. */
function storedForPublication(
  manifest: ProjectManifest,
  compactManifestTables: boolean,
  compactExactPaths: boolean,
) {
  if (compactExactPaths) {
    const exact = compactManifestForStorage(manifest, true);
    if (exact !== undefined && oversizedManifest(exact.manifest, exact.serialized) === undefined) {
      return exact;
    }
  }
  if (compactManifestTables) {
    const compact = compactManifestForStorage(manifest);
    if (
      compact !== undefined &&
      oversizedManifest(compact.manifest, compact.serialized) === undefined
    ) {
      return compact;
    }
  }
  return { manifest, serialized: serializeManifest(manifest) };
}

export function fitBuildTags(
  manifest: ProjectManifest,
  compactManifestTables = false,
  compactExactPaths = false,
): {
  readonly manifest: ProjectManifest;
  readonly serialized: string;
} {
  const bounded = boundedBuildTags(manifest);
  const stored = storedForPublication(bounded, compactManifestTables, compactExactPaths);
  if (oversizedManifest(stored.manifest, stored.serialized) === undefined) {
    return stored;
  }
  const fitted = withoutBuildTags(bounded);
  return fitted === bounded
    ? stored
    : storedForPublication(fitted, compactManifestTables, compactExactPaths);
}

/** A manifest as it is published, and whether its files' headers were left out to fit it. */
interface FittedManifest {
  readonly manifest: ProjectManifest;
  readonly serialized: string;
  readonly leftOut: boolean;
}

/**
 * What the files of the manifest published come to, and what became of their headers: the ones the
 * build stored, unless fitting the manifest left them out (`fitFileHeaders`), which is said too.
 */
function filesAsPublished(
  fitted: FittedManifest,
  staticFiles: Readonly<Record<string, StaticFileEntry>>,
  fileHeaders: FileHeadersOutcome,
): Pick<Extract<AssembledManifest, { readonly kind: 'assembled' }>, 'fileHeaders' | 'staticFiles'> {
  return fitted.leftOut
    ? {
        staticFiles: fitted.manifest.staticFiles ?? {},
        fileHeaders: { kind: 'left-out', reason: 'size' },
      }
    : { staticFiles, fileHeaders };
}

/** The manifest with no file storing headers, nor saying any does (`staticFileHeaders`). */
function withoutFileHeaders(manifest: ProjectManifest): ProjectManifest {
  const staticFiles: Record<string, StaticFileEntry> = {};
  const files = Object.entries(manifest.staticFiles ?? {});
  for (const [pathname, file] of files) {
    if (file.headers === undefined && file.assetPrefixHeaders === undefined) {
      staticFiles[pathname] = file;
      continue;
    }
    const plain = { ...file };
    delete plain.headers;
    delete plain.assetPrefixHeaders;
    staticFiles[pathname] = plain;
  }
  const unsaid = { ...manifest, staticFiles };
  delete unsaid.staticFileHeaders;
  return unsaid;
}

/**
 * The manifest as it is published (`fitBuildTags`), with the headers its files store where they fit:
 * what those take — their sets once each, and a place on every file that names one — is an
 * improvement the edge serves without, as it served every file of such a build before them, so it
 * is never what refuses a deployment. One they would take past either budget is published as it
 * would have been without them, build tags and all, and says so (`leftOut`).
 */
export function fitFileHeaders(
  built: ProjectManifest,
  compactManifestTables = false,
  compactExactPaths = false,
): FittedManifest {
  if (built.staticFileHeaders !== true) {
    return { ...fitBuildTags(built, compactManifestTables, compactExactPaths), leftOut: false };
  }
  const bounded = boundedBuildTags(built);
  const stored = storedForPublication(bounded, compactManifestTables, compactExactPaths);
  return oversizedManifest(stored.manifest, stored.serialized) === undefined
    ? { ...stored, leftOut: false }
    : {
        ...fitBuildTags(withoutFileHeaders(built), compactManifestTables, compactExactPaths),
        leftOut: true,
      };
}

/**
 * The pages a deployment's manifest routes, asked of the build as its servability is
 * (`ServableOptions`): every page the edge serves where the deployment has a runtime cache, and
 * only the pages the edge resumes where it has none. The edge tells a page the build finished from
 * one it resumes by the page's entry (`cache.delivery`), and without a runtime cache there is none:
 * it would resume a finished page and splice a render of the whole page behind it. Such a
 * deployment leaves those pages, and what the build wrote beside them, to its Function, which
 * serves them whole — and staging it imports none of their artifacts (`shellsOf`).
 */
export function routedPages(runtimeCache: boolean | undefined): ServableOptions {
  return { complete: runtimeCache !== false };
}

export interface AssembleManifestInput {
  /** Publish smaller manifests for individual request kinds alongside the canonical one. */
  readonly requestManifestViews?: boolean | undefined;
  /** Opt into schema 9 when smaller, after the host's serving and rollback readers support it. */
  readonly compactManifestTables?: boolean | undefined;
  /** Opt into schema 10 for split exact paths after serving and rollback readers support it. */
  readonly compactExactPaths?: boolean | undefined;
  readonly bundle: DeploymentBundle;
  /** The bundle of the deployment served just before this one, whose `_next/static` files stay. */
  readonly previous: DeploymentBundle | undefined;
  readonly projectId: string;
  readonly runId: string;
  readonly originHost: string;
  /** The deployment, which is also the cache scope its routes' entries were seeded under. */
  readonly deploymentId: string;
  readonly fingerprint: DeploymentFingerprint;
  readonly app: AppRuntime;
  /** When the manifest was generated: an ISO timestamp, the manifest's own. */
  readonly generatedAt: string;
  /** The renderings stored beside each shell and segment, by the digest of its identity bytes. */
  readonly encodings: ReadonlyMap<string, readonly EncodedShellRef[]>;
  /** What each shell's head names, by digest, as it was read when the shell was imported. */
  readonly preloads: Readonly<Record<string, readonly string[]>>;
  /** The CSP source that authorises the recovery script, added to every policy recorded here. */
  readonly recoverySource: string;
  /**
   * Whether the deployment has a runtime cache its routes are served from. `false` names none — no
   * entry on a route, no scope on the manifest — for a host that seeds none, whose edge then serves
   * each route from its shell alone, and routes no page the build finished: the edge tells one from
   * a page it resumes by its entry. Absent, it has one.
   */
  readonly runtimeCache?: boolean | undefined;
  /**
   * Whether the host judged the build's Next.js itself, when the deployment came in, and is
   * assembling one it already holds or serves. Absent, a build outside the versions deployed is
   * refused (`unsupportedNext`), as staging refuses it. Set, it is assembled whatever the range says
   * now: the range moves as the adapter's does, and a deployment admitted under the range of its own
   * day may be one it leaves out by the time it is assembled again.
   */
  readonly nextVersionJudged?: boolean | undefined;
}

export type AssembledManifest =
  | {
      readonly kind: 'assembled';
      readonly manifest: ProjectManifest;
      readonly manifestId: string;
      readonly manifestViews?: PublishedManifestViews | undefined;
      /** The manifest as it is stored, which its id is the digest of. */
      readonly serialized: string;
      readonly routes: readonly RouteEntry[];
      readonly staticFiles: Readonly<Record<string, StaticFileEntry>>;
      /** The rules the manifest publishes for the edge to route by (`dynamicRouting`). */
      readonly routing: ReturnType<typeof dynamicRouting>;
      /**
       * Whether the files store the headers the rules set on them (`FileHeadersOutcome`) — and,
       * where they were left out, why: what the deployer is told, the deployment published all the
       * same.
       */
      readonly fileHeaders: FileHeadersOutcome;
    }
  /**
   * Not to publish — too large (`oversizedManifest`), fingerprinted as another bundle, naming
   * another deployment's Functions, leaving out one the build places routes in, or built with a
   * Next.js outside the versions deployed (`unsupportedNext`) — and why.
   */
  | { readonly kind: 'refused'; readonly reason: string };

/**
 * Why a fingerprint is not this bundle's, or `undefined` for one that is. The edge holds every
 * request of the deployment to the one it names — a `dpl` its documents ask with, the build id its
 * continuations carry — so another bundle's would turn this one's own requests away, or take
 * another build's for them.
 */
function foreignFingerprint(
  bundle: DeploymentBundle,
  fingerprint: DeploymentFingerprint,
): string | undefined {
  if (fingerprint.dplId !== bundle.deploymentId) {
    return `the fingerprint names deployment ${fingerprint.dplId ?? '(none)'}, not ${bundle.deploymentId}`;
  }
  return fingerprint.buildId === undefined || fingerprint.buildId === bundle.buildId
    ? undefined
    : `the fingerprint names build ${fingerprint.buildId}, not ${bundle.buildId}`;
}

/**
 * Why the Functions a manifest would name are not those of the deployment it is assembled for, or
 * `undefined` for ones that are. The edge sends the deployment's requests to them, and tells them
 * where its scope stands under the id they carry (`AppRuntime.deploymentId`): the deployment the
 * routes' entries were seeded under (`deploymentId`). Another deployment's would answer this one's
 * requests, told of a scope this one's entries are not in.
 */
function foreignFunctions(input: AssembleManifestInput): string | undefined {
  const { app, deploymentId } = input;
  return app.deploymentId === deploymentId
    ? undefined
    : `the Functions handed in are ${app.deploymentId}'s, not ${deploymentId}'s`;
}

/**
 * The routes the build declares a gate for, and the pathnames Next.js resolves exactly that are of
 * each (`gatedPathnamesOf`): what the edge finds a request's gate by before it serves the request
 * anything; the dynamic routes that land on one name it themselves (`dynamicRouting`). Nothing for
 * a build that declares none.
 */
function gatesOf(
  bundle: DeploymentBundle,
): Pick<BuildProjectManifestInput, 'gates' | 'gatedPathnames'> {
  const { gates } = bundle;
  return gates === undefined ? {} : { gates, gatedPathnames: gatedPathnamesOf(bundle) };
}

/**
 * Why the Functions handed in leave out one the build places routes in (`placedRoutes`), or
 * `undefined` where they name each. The edge reaches a Function only by the name `app.functions`
 * gives it, whether the manifest sends a request there or the first Function answers that the route
 * is that one's (`MISDIRECTED_STATUS`): a route placed in a Function they leave out is answered by
 * none. A manifest naming such a Function is refused where it is built (`buildProjectManifest`),
 * and refused here before that, as an answer rather than an error.
 */
export function unreachableFunctions(
  input: Pick<AssembleManifestInput, 'app' | 'bundle'>,
): string | undefined {
  const reachable = input.app.functions ?? {};
  const placed = new Set(placedRoutes(input.bundle.entrypoints).values());
  const unreachable = [...placed].filter((name) => !Object.hasOwn(reachable, name));
  return unreachable.length === 0
    ? undefined
    : `the build places routes in ${unreachable.join(', ')}, which the Functions handed in give no name to reach by (app.functions)`;
}

/**
 * Why the build's Next.js is outside the versions deployed, or `undefined` for one within them, or
 * for a build the host judged itself (`nextVersionJudged`). A build outside the adapter's range gets
 * nothing of what a host serves (`NextSupport`); one with limited support is deployed as any is.
 */
export function unsupportedNext(
  input: Pick<AssembleManifestInput, 'bundle' | 'nextVersionJudged'>,
): string | undefined {
  const { nextVersion } = input.bundle;
  if (input.nextVersionJudged === true || nextVersionSupported(nextVersion)) {
    return undefined;
  }
  const { min, max } = SUPPORTED_NEXT_RANGE;
  return `next ${nextVersion} is outside the versions deployed (>=${min.join('.')} <${max.join('.')})`;
}

/** Why a build cannot be represented by what this edge serves. */
function manifestRefusal(input: AssembleManifestInput): string | undefined {
  return (
    foreignFingerprint(input.bundle, input.fingerprint) ??
    foreignFunctions(input) ??
    unreachableFunctions(input) ??
    unsupportedNext(input)
  );
}

function manifestPrerendersOf(
  bundle: DeploymentBundle,
  servable: Parameters<typeof edgeServablePrerenders>[1],
  cached: boolean,
  patterns: BuildPatternMatcher,
): Prerender[] {
  const prerenders = new Set(edgeServablePrerenders(bundle, servable, patterns));
  if (cached) {
    for (const page of staticPagesMembersOf(bundle, patterns).keys()) prerenders.add(page);
    for (const page of staticFallbackPagesOf(bundle, patterns)) prerenders.add(page);
  }
  return [...prerenders];
}

/** Publish only a final served pathname whose build supplied a resumable shell. A concrete member
 * can qualify even when its source route is dynamic. */
function rootRewriteFor(
  pathname: string | undefined,
  routes: readonly RouteEntry[],
  resumable: ReadonlySet<string>,
): Pick<BuildProjectManifestInput, 'rootRewriteHint'> {
  if (pathname === undefined) return {};
  const id = routes.find((entry) => entry.pathname === pathname)?.prerenderId;
  return id !== undefined && resumable.has(id) ? { rootRewriteHint: pathname } : {};
}

/** Whether the configured prefix can lead to a concrete resumable document in the final table. */
function hasRewriteTarget(manifest: ProjectManifest, hint: DocumentRewriteHint): boolean {
  const target = decodeURIComponent(hint.toPrefix);
  const prefix = `${target}/`;
  const prefixSegments = hint.toPrefix.split('/').length;
  for (const route of Object.values(manifest.routes)) {
    if (route.cache?.delivery !== 'resume') continue;
    const spelling = literalDocumentRequestPath(route.pathname);
    if (spelling === undefined) continue;
    const name = decodeURIComponent(spelling);
    if (name !== target && !name.startsWith(prefix)) continue;
    // Keep the configured prefix as written. A decoded match alone would admit an escaped
    // base path or locale that the router requires the request to spell literally.
    const suffix = spelling.split('/').slice(prefixSegments);
    const requested = [hint.toPrefix, ...suffix].join('/');
    if (documentRewriteEntry(manifest, requested) !== undefined) return true;
    // An exact key may shadow this spelling while another spelling of the suffix reaches the
    // decoded member. Leave that choice to the request; the configured prefix stays fixed.
    if (
      name !== requested &&
      name === route.pathname &&
      name.length > prefix.length &&
      literalDocumentPath(requested) &&
      spellsPrefixOf(manifest.spelledPrefix, requested, name)
    )
      return true;
  }
  return false;
}

function checkDocumentRewriteHints(manifest: ProjectManifest): void {
  const { documentRewriteHint: hint, documentRewriteHints: hints } = manifest;
  if (hint !== undefined && !hasRewriteTarget(manifest, hint)) delete manifest.documentRewriteHint;
  if (hints === undefined) return;
  const usable = hints.filter((item) => hasRewriteTarget(manifest, item));
  if (usable.length === 0) delete manifest.documentRewriteHints;
  else manifest.documentRewriteHints = usable;
}

/**
 * Assemble the manifest from the build: one entry per edge-servable prerender.
 *
 * A build of a Next.js outside the versions deployed is refused here as staging refuses it, so a
 * host that assembles from the pure modules, and never stages, has the same check by default; one
 * that judged the version itself when the deployment came in says so (`nextVersionJudged`).
 */
export async function assembleManifest(input: AssembleManifestInput): Promise<AssembledManifest> {
  try {
    return await assembleWithin(input, new BuildPatternBudget());
  } catch (error) {
    if (error instanceof BuildPatternBudgetExceededError)
      return { kind: 'refused', reason: error.message };
    throw error;
  }
}

/** The middleware a manifest carries: its matchers, with what the edge reads some of them by. */
function middlewareFieldsOf(
  bundle: DeploymentBundle,
  matchers: ReturnType<typeof middlewareMatchersOf>,
): Pick<ProjectManifest, 'middleware'> {
  if (matchers === undefined) {
    return {};
  }
  const localeDomains = localeDomainsOf(bundle.config);
  return { middleware: { matchers, ...(localeDomains !== undefined && { localeDomains }) } };
}

async function assembleWithin(
  input: AssembleManifestInput,
  patterns: BuildPatternBudget,
): Promise<AssembledManifest> {
  const { bundle } = input;
  const refusal = manifestRefusal(input);
  if (refusal !== undefined) {
    return { kind: 'refused', reason: refusal };
  }
  // The scope is the deployment; the same derivation the seed used names each entry.
  const cached = input.runtimeCache !== false;
  const servable = routedPages(input.runtimeCache);
  const resumable = new Set(resumablePrerenders(bundle, patterns).map((prerender) => prerender.id));
  const prerenders = routePrerendersOf(manifestPrerendersOf(bundle, servable, cached, patterns), {
    bundle,
    patterns,
    resumable,
  });
  const caches = cached
    ? await routeCachesOf(bundle, input.deploymentId, prerenders, patterns)
    : new Map();
  const routeBodies = await routeBodiesOf(bundle, input.deploymentId, cached, patterns);
  const staticPages = await staticPagesOf(bundle, input.deploymentId, cached, patterns);
  const pagesFallbacks = pagesFallbacksOf(bundle, cached, input.encodings, patterns);
  const middlewareMatchers = middlewareMatchersOf(bundle);
  const rules = headerRulesOf(bundle);
  const context: ManifestContext = {
    bundle,
    patterns,
    placed: placedRoutes(bundle.entrypoints),
    encodings: input.encodings,
    preloads: input.preloads,
    caches,
    matchers: middlewareMatchers ?? [],
    policyRules: rules.filter(maySetPreloadPolicy),
    recoverySource: input.recoverySource,
    resumable,
    segments: routeSegmentsOf(bundle, input.encodings, servable, patterns),
    payloads: routeArtifactsOf(routePayloads(bundle, servable, patterns), input.encodings),
    pagesData: routeArtifactsOf(routePagesData(bundle, servable, patterns), input.encodings),
  };
  const routes = prerenders.flatMap((prerender) => {
    const entry = routeEntryOf(prerender, context);
    return entry === undefined ? [] : [entry];
  });
  const routeKeys = new Set(routes.map((route) => route.pathname));
  // The edge replays every rule that matches over a route's recorded headers, on each request
  // (`replayedDocumentHeaders`), so a policy a rule sets replaces the one recorded with the
  // recovery script permitted: the rule's has to permit it as well. Widened here, beside the
  // route's own, so that the serving path does no more than it did — and beside the rule's own
  // headers rather than over them: a file or an image the same rule matches carries no recovery
  // script, nor does a document the edge serves complete, and each keeps the policy the
  // application set.
  const headerRules = rules.map((rule) => documentHeaderRule(rule, context.recoverySource));
  // A build the edge does not route folds its unconditional rules into its routes' headers; they
  // travel apart as well, widened the same way, to be laid over a regenerated page's own headers.
  const foldedHeaderRules = foldedHeaderRulesOf(bundle)?.map((rule) =>
    documentHeaderRule(rule, context.recoverySource),
  );
  const { files: staticFiles, fileHeaders } = staticFilesWithHeadersOf(
    bundle,
    input.previous,
    patterns,
  );
  const staticFileLocales = staticFileLocalesOf(bundle);
  const staticFileAssetPrefix = staticFileAssetPrefixOf(bundle);
  // What the router reads of a path as written, which no page or file is found by decoding.
  const spelledPrefix = spelledPrefixOf(bundle);
  const routing = dynamicRouting(bundle, routeKeys, patterns);
  const built = buildProjectManifest({
    projectId: input.projectId,
    runId: input.runId,
    generatedAt: input.generatedAt,
    originHost: input.originHost,
    deployment: input.fingerprint,
    routes,
    routeBodies,
    staticPages,
    pagesFallbacks,
    app: input.app,
    staticFiles,
    ...middlewareFieldsOf(bundle, middlewareMatchers),
    ...routing,
    ...rootRewriteFor(bundle.rootRewriteHint, routes, resumable),
    documentRewriteHint: bundle.documentRewriteHint,
    documentRewriteHints: bundle.documentRewriteHints,
    ...(headerRules.length > 0 && { headerRules }),
    ...(foldedHeaderRules !== undefined && { foldedHeaderRules }),
    // How the deployment's Functions fill a header's `$` references, which is how the edge fills
    // them for it. A bundle an earlier adapter wrote says nothing, and is filled as it always was.
    ...(bundle.routerReferences !== undefined && { routerReferences: bundle.routerReferences }),
    ...(bundle.config.images !== undefined && { images: bundle.config.images }),
    // The agents the application sends blocking metadata to — its own list, or Next.js's where it
    // names none: Next.js renders their pages whole, so the edge serves them no shell.
    ...(bundle.config.htmlLimitedBots !== undefined && {
      htmlLimitedBots: bundle.config.htmlLimitedBots,
    }),
    // Next.js streams a partially prerendered page to the crawlers it lists not from 16.3, and
    // renders it whole for every crawler before: such a build's crawlers are served no shell.
    crawlersStreamed: nextSupportOf(bundle.nextVersion) === 'full',
    // Next.js 16.5 left the list's condition out of the routes' `bypassFor` for this build: the
    // edge serves the agents it names the stored document, and passes one on only where that went
    // out without its metadata. Written only where the bundle says so — an edge before the field
    // drops it and passes them all on, as the routes of a build without it still say to.
    htmlLimitedBotPrerenders: bundle.config.htmlLimitedBotPrerenders,
    ...(staticFileLocales !== undefined && { staticFileLocales }),
    ...(staticFileAssetPrefix !== undefined && { staticFileAssetPrefix }),
    ...(staticFileRequestKeysOf(bundle, input.previous) && { staticFileRequestKeys: true }),
    ...(spelledPrefix !== undefined && { spelledPrefix }),
    // Where a route holds a Pages Router page's props, what a client asks for them under.
    ...((context.pagesData.size > 0 || pagesFallbacks.length > 0) && {
      pagesDataUnder: { basePath: bundle.config.basePath, buildId: bundle.buildId },
    }),
    ...gatesOf(bundle),
    ...(cached && { cache: { keySchemaVersion: KEY_SCHEMA_VERSION, scopeId: input.deploymentId } }),
  });
  checkDocumentRewriteHints(built);
  const fitted = fitFileHeaders(built, input.compactManifestTables, input.compactExactPaths);
  const { manifest, serialized } = fitted;
  const refused = oversizedManifest(manifest, serialized);
  if (refused !== undefined) {
    return { kind: 'refused', reason: refused };
  }
  return {
    kind: 'assembled',
    ...(await requestManifestFields(manifest, serialized, input.requestManifestViews)),
    manifest,
    manifestId: await sha256HexOfText(serialized),
    serialized,
    routes: routes.map((route) => manifest.routes[route.pathname] ?? route),
    routing,
    ...filesAsPublished(fitted, staticFiles, fileHeaders),
  };
}
