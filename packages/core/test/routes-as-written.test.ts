import { describe, expect, it } from 'vitest';

import type { ArtifactRef } from '../src/artifact/artifact.ts';
import { gatedPathnamesOf } from '../src/bundle/gates.ts';
import {
  type DeploymentBundle,
  deploymentBundleSchema,
  type Prerender,
  type Route,
} from '../src/bundle/schema.ts';
import { dynamicRouting } from '../src/bundle/serving.ts';
import { isExactPathname, matchDynamicRoute } from '../src/manifest/dynamic.ts';
import { functionFor } from '../src/manifest/functions.ts';
import { gateFor } from '../src/manifest/gates.ts';
import {
  buildProjectManifest,
  findRouteEntry,
  parseProjectManifest,
  routeRequestPathOf,
} from '../src/manifest/manifest.ts';
import type { ProjectManifest, RouteEntry } from '../src/manifest/schema.ts';
import { fixtureBundle } from './fixtures/bundle.ts';

/**
 * A deployment whose Functions read a path as Next.js's own router does (`routesAsWritten`): a page
 * of its own at the one path a URL writes its name as, a dynamic route's pattern matched with case.
 * The edge decides by the same reading which class a request is of, which Function it goes to and
 * which gate it is asked at, and a build is held to what its rewrites reach by it. One an earlier
 * adapter built is read as its Functions still read it, and left to them where those of two adapters
 * read it each their own way.
 */

const GENERATED_AT = '2026-12-24T00:00:00.000Z';
const HOST = 'https://app.example';
const POST = '/posts/[slug]';
const NEW_POST = '/posts/new';
const FILED = '/[category]/[slug]';
const SHELL: ArtifactRef = {
  sha256: 'a'.repeat(64),
  byteLength: 10,
  contentType: 'text/html',
  encoding: 'identity',
};

function routeOf(source: string, pattern: string): Route {
  const names = [...source.matchAll(/\[(\w+)\]/gu)].map(([, name = '']) => `nxtP${name}`);
  const query = names.map((name) => `${name}=$${name}`).join('&');
  return {
    source,
    sourceRegex: `^${pattern}(?:/)?$`,
    destination: names.length === 0 ? source : `${source}?${query}`,
  };
}

const POST_ENTRY = routeOf(POST, '/posts/(?<nxtPslug>[^/]+?)');
const FILED_ENTRY = routeOf(FILED, '/(?<nxtPcategory>[^/]+?)/(?<nxtPslug>[^/]+?)');

/** A member of the class of posts, prerendered. */
const DEMO: Prerender = {
  id: 'demo',
  pathname: '/posts/demo',
  route: POST,
  parentOutputId: 'demo',
  groupId: 1,
};

/** A build of posts, a page of its own beside them, and a class of any two segments behind both. */
function bundleOf(extra: Partial<DeploymentBundle> = {}): DeploymentBundle {
  const bundle = fixtureBundle();
  return {
    ...bundle,
    routesAsWritten: 1,
    config: { ...bundle.config, images: undefined },
    routing: {
      ...bundle.routing,
      beforeMiddleware: [],
      beforeFiles: [],
      afterFiles: [],
      fallback: [],
      dynamicRoutes: [POST_ENTRY, FILED_ENTRY],
    },
    entrypoints: [NEW_POST, '/private', POST, FILED].map((pathname) => {
      return {
        id: pathname,
        kind: 'app-page' as const,
        pathname,
      };
    }),
    prerenders: [DEMO],
    staticFiles: [],
    ...extra,
  };
}

/** The same build as an adapter wrote it whose Functions read a path decoded, in any case. */
function before(bundle: DeploymentBundle): DeploymentBundle {
  return { ...bundle, routesAsWritten: undefined };
}

/** `bundle` with a rewrite of `/latest` to `destination`. */
function rewritten(bundle: DeploymentBundle, destination: string): DeploymentBundle {
  const rule = { source: '/latest', sourceRegex: '^/latest(?:/)?$', destination };
  return { ...bundle, routing: { ...bundle.routing, afterFiles: [rule] } };
}

/** The gated routes the schema says a rewrite of the bundle reaches. */
function reached(bundle: DeploymentBundle): string[] {
  const parsed = deploymentBundleSchema.safeParse(bundle);
  const said = parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
  return said.map(
    (message) => /^gates names (?<route>\S+), /u.exec(message)?.groups?.['route'] ?? message,
  );
}

function entryOf(pathname: string): RouteEntry {
  return { pathname, status: 200, shell: SHELL, headers: {}, prerenderId: pathname };
}

/** The manifest a deployment of `bundle` publishes, with `functions` beside its first where it is split. */
function manifestOf(
  bundle: DeploymentBundle,
  routes: readonly RouteEntry[] = [],
  functions?: Record<string, string>,
): ProjectManifest {
  const stored = new Set(routes.map((route) => route.pathname));
  return buildProjectManifest({
    projectId: 'p',
    runId: 'r',
    generatedAt: GENERATED_AT,
    originHost: 'app.example',
    deployment: { dplId: bundle.deploymentId, assetSetHash: 'h', observedAt: GENERATED_AT },
    routes: [...routes],
    app: { deploymentId: bundle.deploymentId, scriptName: 'app', ...(functions && { functions }) },
    ...dynamicRouting(bundle, stored),
    routesAsWritten: bundle.routesAsWritten === 1,
    gates: bundle.gates,
    gatedPathnames: gatedPathnamesOf(bundle),
  });
}

describe('the manifest of a deployment that reads a path as written', () => {
  it('says so, and one of an earlier build nothing', () => {
    const said = manifestOf(bundleOf());
    const read = parseProjectManifest(JSON.stringify(said));
    const earlier = manifestOf(before(bundleOf()));

    expect(said.routesAsWritten).toBe(true);
    expect(read.routesAsWritten).toBe(true);
    expect(earlier).not.toHaveProperty('routesAsWritten');
  });
});

/** The class `manifest` finds a request for `path` in. */
function dynamicRouteAt(manifest: ProjectManifest, path: string): string | undefined {
  const url = new URL(path, HOST);
  return matchDynamicRoute(manifest, url, new Headers())?.pathname;
}

/** `manifest` with a Function for each class: `app-1` for the first of its dynamic routes. */
function splitByClass(manifest: ProjectManifest): ProjectManifest {
  const dynamicRoutes = manifest.dynamicRoutes?.map((route, index) => {
    return {
      ...route,
      function: index === 0 ? 'app-1' : 'app-2',
    };
  });
  const app = { ...manifest.app, functions: ['app-1', 'app-2'] };
  return { ...manifest, app, dynamicRoutes } as unknown as ProjectManifest;
}

/** The route whose gate a request for `path` is asked of. */
function gateAt(manifest: ProjectManifest, path: string): string | undefined {
  const gate = gateFor(manifest, new URL(path, HOST), new Headers());
  return gate !== undefined && 'route' in gate ? gate.route : undefined;
}

/**
 * `/Posts/a` is a member of `/[category]/[slug]` to Next.js, and none of `/posts/[slug]`. To a router
 * that matches in any case it is the first class's, and the edge serves it neither class's shell.
 */
describe('the class of a path in another case', () => {
  const shells = [entryOf(POST), entryOf(FILED)];

  it('is the one whose pattern matches it as written', () => {
    const manifest = manifestOf(bundleOf(), shells);

    expect(dynamicRouteAt(manifest, '/posts/a')).toBe(POST);
    expect(dynamicRouteAt(manifest, '/Posts/a')).toBe(FILED);
  });

  it('is none for a deployment that matches it as another', () => {
    const manifest = manifestOf(before(bundleOf()), shells);

    expect(dynamicRouteAt(manifest, '/posts/a')).toBe(POST);
    expect(dynamicRouteAt(manifest, '/Posts/a')).toBeUndefined();
  });

  it('names the Function the request goes to', () => {
    const url = new URL('/Posts/a', HOST);
    const [written, earlier] = [bundleOf(), before(bundleOf())]
      .map((bundle) => manifestOf(bundle))
      .map((manifest) => functionFor(splitByClass(manifest), url, new Headers()));

    expect(written).toBe('app-2');
    expect(earlier).toBeUndefined();
  });
});

/**
 * `/posts/n%65w` is the page `/posts/new` to the Functions of 0.9.0, and the member `new` of the class
 * beside it to those of 0.10.0 and 0.11.0, as to Next.js. A manifest does not say which of the two it
 * is of, and the shell of either served for the other is another page's.
 */
describe('a path that decodes to the name of a page of its own', () => {
  const shells = [entryOf(POST), { ...entryOf(NEW_POST), function: 'app-2' as const }];
  const path = '/posts/n%65w';

  /** The route the edge serves a request for `asked` as, the way it classifies one (`entryFor`). */
  function servedAt(bundle: DeploymentBundle, asked: string): string | undefined {
    const manifest = manifestOf(bundle, shells, { 'app-2': 'site-posts' });
    const own = findRouteEntry(manifest, asked)?.pathname;
    return own ?? (isExactPathname(manifest, asked) ? undefined : dynamicRouteAt(manifest, asked));
  }

  it('is a member of the class beside it, read as written', () => {
    expect(servedAt(bundleOf(), path)).toBe(POST);
  });

  it('is served neither shell of a deployment that does not say how it reads it', () => {
    const earlier = before(bundleOf());

    expect(servedAt(earlier, path)).toBeUndefined();
    // Any other value spelled so is the class's to them all, and the page's own path the page's.
    expect(servedAt(earlier, '/posts/%61')).toBe(POST);
    expect(servedAt(earlier, NEW_POST)).toBe(NEW_POST);
  });

  /** Either may be asked it: one handed a route it does not hold names the Function that does. */
  it('is asked of the Function of the page there', () => {
    const earlier = manifestOf(before(bundleOf()), shells, { 'app-2': 'site-posts' });

    expect(functionFor(earlier, new URL(path, HOST), new Headers())).toBe('app-2');
    expect(functionFor(earlier, new URL('/posts/%61', HOST), new Headers())).toBe('app');
  });
});

describe('the gate of a route found as written', () => {
  it.each([
    // The route a request is answered by is one whose gate is asked, whatever another is: where a
    // path is spelled as no URL writes a page, each route any version of the runtime reads it as.
    { gated: POST, path: '/posts/a', written: POST, decoded: POST },
    { gated: POST, path: '/Posts/a', written: undefined, decoded: POST },
    { gated: FILED, path: '/Posts/a', written: FILED, decoded: undefined },
    { gated: POST, path: '/posts/n%65w', written: POST, decoded: POST },
    { gated: NEW_POST, path: '/posts/new', written: NEW_POST, decoded: NEW_POST },
    { gated: NEW_POST, path: '/posts/n%65w', written: NEW_POST, decoded: NEW_POST },
    { gated: '/private', path: '/%70rivate', written: '/private', decoded: '/private' },
  ])('of $gated is asked at $path as the page it is', ({ gated, path, written, decoded }) => {
    const bundle = bundleOf({ gates: { [gated]: 'checker' } });
    const asWritten = manifestOf(bundle);
    const earlier = manifestOf(before(bundle));

    expect(gateAt(asWritten, path)).toBe(written);
    expect(gateAt(earlier, path)).toBe(decoded);
  });

  /** A rewrite within the Function is asked no gate, so a build whose rewrites may reach one is refused. */
  it.each([
    {
      label: 'a page of its own, by its path',
      destination: '/posts/new',
      written: [],
      decoded: [],
    },
    {
      label: 'a path that spells a page of its own otherwise, which is a member of the class',
      destination: '/posts/n%65w',
      written: [POST],
      decoded: [POST],
    },
    {
      label: 'a member written in another case, which is the next class’s',
      destination: '/Posts/demo',
      written: [FILED],
      decoded: [POST],
    },
    {
      label: 'a member of the class',
      destination: '/posts/d%65mo',
      written: [POST],
      decoded: [POST],
    },
  ])('is what a rewrite reaches: $label', ({ destination, written, decoded }) => {
    const bundle = rewritten(
      bundleOf({ gates: { [POST]: 'checker', [FILED]: 'checker' } }),
      destination,
    );

    expect(reached(bundle)).toStrictEqual(written);
    expect(reached(before(bundle))).toStrictEqual(decoded);
  });

  it('is what a rewrite that puts a value in a path in another case may reach', () => {
    const bundle = bundleOf({ gates: { [POST]: 'checker' } });
    const rule = { source: '/p/:slug', sourceRegex: '^/p/([^/]+?)$', destination: '/POSTS/$1' };
    const routed = { ...bundle, routing: { ...bundle.routing, beforeFiles: [rule] } };

    expect(reached(routed)).toStrictEqual([]);
    expect(reached(before(routed))).toStrictEqual([POST]);
  });
});

/** The path a deploy reads a page back by: one the edge finds it at. */
describe('the path a page found as written is asked for by', () => {
  it.each([
    ['/about us', '/about%20us'],
    ['/a%2Fb', '/a%2Fb'],
    ['/50% off', '/50%25%20off'],
    ['/日本', '/%E6%97%A5%E6%9C%AC'],
  ])('writes %s as %s', (page, path) => {
    const manifest = {
      routes: { [page]: true },
      dynamicRoutes: [],
      filesystemPages: { [page]: true as const },
      routesAsWritten: true as const,
    };
    const asked = routeRequestPathOf(manifest, page);

    expect(asked).toBeDefined();
    expect(new URL(asked ?? '', HOST).pathname).toBe(path);
  });
});
