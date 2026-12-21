import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  completePrerenders,
  type DeploymentBundle,
  routePayloads,
} from '@stayingupwind/core/bundle';
import { UPWIND_UNSHIPPED_OUTPUTS_ENV } from '@stayingupwind/core/paas';

import { buildForDeploy } from './build.ts';
import { readBundle } from './preflight.ts';

export const SERVE_COMPLETE = { complete: true };
const INTERNAL_PAGES = new Set(['/_global-error', '/_not-found']);
const PERMANENT_REDIRECT = 308;

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function runtimeProblems(bundle: DeploymentBundle): readonly string[] {
  const problems: string[] = [];
  const config = bundle.config;
  if (
    config.basePath !== '' ||
    config.assetPrefix !== undefined ||
    config.trailingSlash ||
    config.skipTrailingSlashRedirect ||
    (config.i18n !== undefined && config.i18n !== null)
  ) {
    problems.push('Static Assets supports default App Router URL configuration only');
  }
  if (
    bundle.middleware !== undefined ||
    (bundle.crons?.length ?? 0) > 0 ||
    bundle.workflow !== undefined ||
    bundle.durableObjects !== undefined ||
    bundle.cloudflareWorkflows !== undefined ||
    bundle.gates !== undefined ||
    bundle.functions.middleware !== undefined
  ) {
    problems.push('middleware, route gates and background services require a runtime');
  }
  return problems;
}

function actionProblems(input: unknown): readonly string[] {
  const actions = record(input);
  const node = record(actions?.['node']);
  const edge = record(actions?.['edge']);
  if (node === undefined || edge === undefined) {
    return ['cannot verify the absence of Next.js Server Actions'];
  }
  return Object.keys(node).length > 0 || Object.keys(edge).length > 0
    ? ['Next.js Server Actions require a runtime']
    : [];
}

export function staticAssetsPlan(
  bundle: DeploymentBundle,
  actions: unknown,
  prerenderManifest?: unknown,
): readonly string[] {
  const problems = [...runtimeProblems(bundle), ...actionProblems(actions)];
  const isr = bundle.prerenders.find((page) => typeof page.initialRevalidate === 'number');
  if (isr !== undefined) problems.push(`ISR requires a runtime for ${isr.route}`);
  const docs = completePrerenders(bundle).filter(
    (page) => page.body !== undefined && typeof page.initialRevalidate !== 'number',
  );
  const payloads = routePayloads(bundle, SERVE_COMPLETE);
  const withPayload = new Set(payloads.map(({ document }) => document.id));
  const pages = new Map(
    docs.filter((doc) => withPayload.has(doc.id)).map((doc) => [doc.pathname, doc]),
  );
  const manifest = record(prerenderManifest);
  const dynamicRoutes = record(manifest?.['dynamicRoutes']);
  const generated = new Map<string, string[]>();
  const routes = record(manifest?.['routes']);
  if (routes !== undefined) {
    for (const [pathname, value] of Object.entries(routes)) {
      const source = record(value)?.['srcRoute'];
      if (typeof source !== 'string') continue;
      const paths = generated.get(source) ?? [];
      paths.push(pathname);
      generated.set(source, paths);
    }
  }
  const completeRoute = (route: string): boolean => {
    if (!route.includes('[')) return pages.get(route)?.route === route;
    const paths = generated.get(route) ?? [];
    return (
      record(dynamicRoutes?.[route])?.['fallback'] === false &&
      paths.length > 0 &&
      paths.every((pathname) => pages.get(pathname)?.route === route)
    );
  };
  for (const entry of bundle.entrypoints) {
    if (entry.kind !== 'app-page') {
      problems.push(`only App Router pages are supported: ${entry.pathname}`);
    } else if (!INTERNAL_PAGES.has(entry.pathname) && !completeRoute(entry.pathname)) {
      problems.push(`no complete static page and client payload found for ${entry.pathname}`);
    }
  }
  if (pages.size === 0) problems.push('no fully prerendered App Router pages found');
  return problems;
}

function staticRouteProblems(manifest: unknown): readonly string[] {
  const routes = record(manifest);
  const rewrites = record(routes?.['rewrites']);
  const redirects = routes?.['redirects'];
  const empty = (value: unknown) => Array.isArray(value) && value.length === 0;
  const rewriteGroups = [
    rewrites?.['beforeFiles'],
    rewrites?.['afterFiles'],
    rewrites?.['fallback'],
  ];
  if (
    !empty(routes?.['headers']) ||
    !(empty(routes?.['rewrites']) || rewriteGroups.every((group) => empty(group))) ||
    !Array.isArray(redirects) ||
    redirects.some((value: unknown) => {
      const rule = record(value);
      return (
        rule?.['internal'] !== true ||
        rule['source'] !== '/:path+/' ||
        rule['destination'] !== '/:path+' ||
        rule['statusCode'] !== PERMANENT_REDIRECT
      );
    })
  ) {
    return ['Static Assets does not support custom Next.js headers, redirects, or rewrites'];
  }
  return [];
}

export async function buildStaticAssetsPlan(projectDir: string): Promise<{
  readonly bundle: DeploymentBundle;
  readonly bundleDir: string;
  readonly notFoundHtml: string;
  readonly problems: readonly string[];
}> {
  // Static deployment cannot hand prefetches off to a separate app Worker.
  const built = await buildForDeploy(projectDir, { [UPWIND_UNSHIPPED_OUTPUTS_ENV]: '' });
  if ('exitCode' in built)
    throw new Error(`build for static assets failed (exit ${built.exitCode})`);
  const { bundle, bundleDir } = await readBundle(projectDir);
  const distDir = path.join(projectDir, '.next');
  const id = await readFile(path.join(distDir, 'BUILD_ID'), 'utf8');
  if (id.trim() !== bundle.buildId)
    throw new Error('the Next.js output in .next does not match the Upwind bundle');
  const actions: unknown = JSON.parse(
    await readFile(path.join(distDir, 'server/server-reference-manifest.json'), 'utf8'),
  );
  const routing: unknown = JSON.parse(
    await readFile(path.join(distDir, 'routes-manifest.json'), 'utf8'),
  );
  const prerenderManifest: unknown = JSON.parse(
    await readFile(path.join(distDir, 'prerender-manifest.json'), 'utf8'),
  );
  const problems = staticAssetsPlan(bundle, actions, prerenderManifest);
  return {
    bundle,
    bundleDir,
    notFoundHtml: path.join(distDir, 'server/pages/404.html'),
    problems: [...problems, ...staticRouteProblems(routing)],
  };
}
