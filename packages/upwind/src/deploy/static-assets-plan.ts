import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  appFunctions,
  type DeploymentBundle,
  documentPrerenders,
  isNodeContainerFunction,
  type Prerender,
  primaryPrerenders,
  type Route,
  standsForClass,
} from '@stayingupwind/core/bundle';
import {
  BYPASS_COOKIE_NAMES,
  NEXT_DEPLOYMENT_ID_RESPONSE_HEADER,
} from '@stayingupwind/core/request';

/**
 * Whether a build can be served from files alone, which is all `upwind deploy --static-assets` puts
 * on an account: judged from the build's own bundle, before anything reaches Cloudflare.
 *
 * What is refused is whatever a request could ask that no file of the build answers. A page rendered
 * on demand is the plain case; the others are quieter — a dynamic route whose parameters the build
 * listed only in part, a rule of `next.config` nothing would apply, a Server Action with nothing to
 * run it — and each of those would deploy, and answer wrongly for as long as the site was up. So
 * everything of the build is accounted for: a page is complete, or it is named here.
 *
 * Nothing is read from the build directory, whose place is the project's to choose (`distDir`): the
 * bundle holds the routing, the prerenders and the files, and the manifests a Function carries.
 */

/** A page the build finished: its document, and what a router is answered with in its place. */
export interface StaticPageOutputs {
  readonly document: Prerender;
  readonly payload: Prerender;
  /** The parts a router prefetches, by the name it asks for each by. */
  readonly segments: ReadonlyMap<string, Prerender>;
}

const PERMANENT_REDIRECT = 308;
const HEX = 16;
/** The first byte of the id of a function `use cache` made starts here: its top bit is set. */
const CACHED_FUNCTION = 0x80;
/** The document every path with nothing at it is answered with, as the build names the file of it. */
export const NOT_FOUND_FILE = '/404';
/** The route of the application's `not-found`, which a build finishes as that file and no page. */
const NOT_FOUND_ROUTE = '/_not-found';
/** The build's own rule for its hashed files, whose headers Cloudflare is given (`_headers`). */
const BUILD_FILES_RULE = '/_next/static/';
/** What closes a dynamic route to every parameter the build has no page of. */
const TO_CLOSE = 'Set dynamicParams = false and return every one from generateStaticParams';
/** And what is said where nothing does: `next build` refuses `dynamicParams` beside the option. */
const OPEN_FOR_GOOD = 'cacheComponents closes no dynamic route, so each needs a runtime';
/** What a Function carries that lists every function a client may call by its id. */
const REFERENCES_MANIFEST = '/server/server-reference-manifest.json';

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** A list of what is in the way, each named once. */
function named(found: Iterable<string>): string {
  return [...new Set(found)].join(', ');
}

/** What the configuration asks for that nothing here does. */
function configurationProblems(bundle: DeploymentBundle): string[] {
  const { config, functions } = bundle;
  const settings = [
    config.basePath !== '' && 'basePath',
    (config.assetPrefix !== undefined || config.assetOrigin !== undefined) && 'assetPrefix',
    config.trailingSlash && 'trailingSlash',
    config.skipTrailingSlashRedirect && 'skipTrailingSlashRedirect',
    config.i18n !== undefined && config.i18n !== null && 'i18n',
  ].filter((name) => name !== false);
  const runtime = [
    (bundle.middleware !== undefined || functions.middleware !== undefined) && 'a middleware',
    (bundle.crons?.length ?? 0) > 0 && 'cron jobs',
    bundle.workflow !== undefined && 'workflows',
    bundle.cloudflareWorkflows !== undefined && 'Cloudflare Workflows',
    bundle.durableObjects !== undefined && 'Durable Objects',
    bundle.gates !== undefined && 'route gates',
  ].filter((name) => name !== false);
  return [
    ...(settings.length > 0
      ? [
          `Static Assets supports the default URL settings only, and next.config sets ${settings.join(', ')}`,
        ]
      : []),
    ...(runtime.length > 0 ? [`the build has ${runtime.join(', ')}, which need a runtime`] : []),
  ];
}

/** The redirect of a path's trailing slash, which every build has and the site's Worker makes. */
function isSlashRedirect(rule: Route): boolean {
  return (
    rule.source === '/:path+/' &&
    rule.status === PERMANENT_REDIRECT &&
    rule.has === undefined &&
    rule.missing === undefined &&
    record(rule.headers)?.['Location'] === '/$1'
  );
}

/** The headers a build gives its own answers: how long a hashed file is kept, and whose a payload is. */
function isOwnHeaderRule(rule: Route): boolean {
  const names = Object.keys(rule.headers ?? {}).map((name) => name.toLowerCase());
  return names.every((name) => {
    return (
      name === NEXT_DEPLOYMENT_ID_RESPONSE_HEADER ||
      (name === 'cache-control' && rule.sourceRegex.startsWith(BUILD_FILES_RULE))
    );
  });
}

/** The rules the site's Worker would have to apply, and does not: anything but the build's own. */
function ruleProblems({ routing }: DeploymentBundle): string[] {
  const rules = [
    ...routing.beforeMiddleware.filter((rule) => !isSlashRedirect(rule)),
    ...routing.beforeFiles,
    ...routing.afterFiles,
    ...routing.fallback,
    ...routing.onMatch.filter((rule) => !isOwnHeaderRule(rule)),
  ];
  return rules.length === 0
    ? []
    : [
        `Static Assets applies no redirect, rewrite or header rule, whether next.config or an interception route makes it: ${named(rules.map((rule) => rule.source ?? rule.sourceRegex))}`,
      ];
}

/**
 * The classes of a dynamic route a request is rendered for where the build has no page of its
 * parameters.
 *
 * A route closed to any other parameter (`dynamicParams = false`) keeps its rule all the same, for a
 * visitor in Draft Mode, and the rule then holds only for a request with that mode's cookie. Every
 * class of a route has a rule of its own, so one route may be closed as a whole and open for some of
 * its parameters — `/shop/[team]/[item]` closed, `/shop/t1/[item]` rendered when it is asked for.
 * Its payload may have a rule beside the page's, and the parts of a page that `cacheComponents`
 * partly prerenders one each: every one is named by the page, once.
 */
function openClasses(bundle: DeploymentBundle): string[] {
  const forDraftMode = (rule: Route): boolean => {
    return (
      bundle.bypassToken !== undefined &&
      (rule.has ?? []).some((condition) => {
        return (
          condition.type === 'cookie' &&
          condition.key !== undefined &&
          BYPASS_COOKIE_NAMES.includes(condition.key) &&
          (condition.value === bundle.bypassToken || condition.value === `^${bundle.bypassToken}$`)
        );
      })
    );
  };
  const open = bundle.routing.dynamicRoutes
    .filter((rule) => !forDraftMode(rule))
    .map((rule) => (rule.source ?? rule.sourceRegex).replace(/\.rsc$/u, ''));
  return [...new Set(open)];
}

/** Whether an output is the whole of what it answers with, as the build left it and for good. */
function isComplete(output: Prerender): boolean {
  return (
    output.body !== undefined &&
    output.postponed === undefined &&
    (output.response === undefined || output.response === 'complete') &&
    (output.compute === undefined || output.compute === 'static') &&
    (output.allowQuery === undefined || output.allowQuery.length === 0)
  );
}

/** The documents the build rendered for one page each, complete or not. */
function pageDocuments(bundle: DeploymentBundle): readonly Prerender[] {
  const isDocument = documentPrerenders(bundle.prerenders, bundle.entrypoints);
  return bundle.prerenders.filter(
    (output) => output.segmentPath === undefined && isDocument(output) && !standsForClass(output),
  );
}

/**
 * The pages the build finished, each with everything it is answered with; one with no payload of
 * its own is no page a client's router could navigate to, and is left out.
 *
 * Whatever a page was rendered with is its answer, whichever status that is: a page that called
 * `notFound()` is a page, as is one that called `redirect()`.
 */
export function staticPages(bundle: DeploymentBundle): readonly StaticPageOutputs[] {
  const documentOf = primaryPrerenders(bundle.prerenders);
  const partsOf = new Map<string, Prerender[]>();
  for (const output of bundle.prerenders) {
    const id = documentOf.get(output.id)?.id;
    if (id !== undefined && id !== output.id && isComplete(output)) {
      partsOf.set(id, [...(partsOf.get(id) ?? []), output]);
    }
  }
  return pageDocuments(bundle)
    .filter((document) => isComplete(document))
    .flatMap((document) => {
      const parts = partsOf.get(document.id) ?? [];
      const payload = parts.find((part) => part.segmentPath === undefined);
      const segments = new Map(
        parts.flatMap((part) =>
          part.segmentPath === undefined ? [] : [[part.segmentPath, part] as const],
        ),
      );
      return payload === undefined ? [] : [{ document, payload, segments }];
    });
}

/** The entrypoints no file of the build stands in for, by what each is. */
function entrypointProblems(
  bundle: DeploymentBundle,
  pages: readonly StaticPageOutputs[],
): string[] {
  const finished = new Set(pages.map(({ document }) => document.route));
  // A dynamic route is judged by its classes (`openClasses`): closed, it may well have no page at all.
  const classes = new Set(bundle.routing.dynamicRoutes.map((rule) => rule.source));
  const pathsOf = (matches: (kind: string) => boolean): string[] =>
    bundle.entrypoints.filter((entry) => matches(entry.kind)).map((entry) => entry.pathname);
  const handlers = pathsOf((kind) => kind === 'app-route');
  const others = pathsOf((kind) => kind !== 'app-route' && kind !== 'app-page');
  const unfinished = pathsOf((kind) => kind === 'app-page').filter(
    (route) => route !== NOT_FOUND_ROUTE && !classes.has(route) && !finished.has(route),
  );
  return [
    ...(handlers.length > 0
      ? [
          `route handlers and generated metadata images are not supported: ${named(handlers)}. Keep a finished file in public/ instead`,
        ]
      : []),
    ...(others.length > 0 ? [`only App Router pages are supported: ${named(others)}`] : []),
    ...unfinished.map((route) => `no complete static page and client payload found for ${route}`),
  ];
}

/** Whatever would be rendered, or rendered again, once the site is up. */
function renderingProblems(
  bundle: DeploymentBundle,
  pages: readonly StaticPageOutputs[],
): string[] {
  const finished = new Set(pages.map(({ document }) => document.id));
  const documents = pageDocuments(bundle);
  const again = documents.filter((page) => typeof page.initialRevalidate === 'number');
  const partial = documents.filter(
    (page) => page.pathname !== page.route && !finished.has(page.id),
  );
  const open = openClasses(bundle);
  return [
    ...(again.length > 0
      ? [`ISR requires a runtime for ${named(again.map((page) => page.route))}`]
      : []),
    ...(open.length > 0
      ? [
          `rendered on demand for parameters the build did not list: ${named(open)}. ${bundle.config.cacheComponents === true ? OPEN_FOR_GOOD : TO_CLOSE}`,
        ]
      : []),
    ...partial.map(
      (page) => `no complete static page and client payload found for ${page.pathname}`,
    ),
  ];
}

/** Whether an id of the manifest is a Server Action's: a cached function's says so in its first bit. */
function isServerAction(id: string): boolean {
  return Number.parseInt(id.slice(0, 2), HEX) < CACHED_FUNCTION;
}

/**
 * Whether a client could call a Server Action, by the manifests of what it may call. `use cache`
 * lists its functions there as well, and those ran when the build did.
 */
function actionProblems(manifests: readonly unknown[]): string[] {
  const listed = manifests.map((manifest) => {
    const node = record(record(manifest)?.['node']);
    const edge = record(record(manifest)?.['edge']);
    return node === undefined || edge === undefined
      ? undefined
      : [...Object.keys(node), ...Object.keys(edge)];
  });
  if (listed.length === 0 || listed.includes(undefined)) {
    return ['cannot verify the absence of Next.js Server Actions'];
  }
  return listed.flatMap((ids) => ids ?? []).some((id) => isServerAction(id))
    ? ['Next.js Server Actions require a runtime']
    : [];
}

/** Everything that keeps a build from being served from files alone; none where nothing does. */
export function staticAssetsPlan(
  bundle: DeploymentBundle,
  references: readonly unknown[],
): readonly string[] {
  // `output: 'export'` writes files and tells the adapter of no route: there is nothing to judge.
  if (bundle.entrypoints.length === 0) {
    return [
      "the build has no routes, which is what output: 'export' leaves. Take it out of next.config: a static site serves the same finished pages, and what a router asks for beside them",
    ];
  }
  const pages = staticPages(bundle);
  return [
    ...configurationProblems(bundle),
    ...ruleProblems(bundle),
    ...actionProblems(references),
    ...entrypointProblems(bundle, pages),
    ...renderingProblems(bundle, pages),
    ...(pages.length === 0 ? ['no fully prerendered App Router pages found'] : []),
    ...(bundle.staticFiles.some((file) => file.pathname === NOT_FOUND_FILE)
      ? []
      : [
          'the build has no finished not-found page to answer a path with nothing at it: app/not-found, or a layout around it, is rendered on demand',
        ]),
  ];
}

/** The manifests of what a client may call that the build's Functions carry, read once each. */
export async function serverReferences(
  bundle: DeploymentBundle,
  bundleDir: string,
): Promise<readonly unknown[]> {
  const blobs = appFunctions(bundle).flatMap(([, spec]) => {
    return isNodeContainerFunction(spec)
      ? []
      : spec.modules
          .filter((module) => module.name.endsWith(REFERENCES_MANIFEST))
          .map((module) => module.blob.sha256);
  });
  return Promise.all(
    [...new Set(blobs)].map(async (sha256): Promise<unknown> =>
      JSON.parse(await readFile(path.join(bundleDir, 'blobs', sha256), 'utf8')),
    ),
  );
}
