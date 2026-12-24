import path from 'node:path';

import type { BlobRef, DeploymentBundle, Prerender, Route } from '@stayingupwind/core/bundle';

import { BUNDLE_PATH } from '../../src/deploy/preflight.ts';
import {
  type PreparedStaticSite,
  prepareStaticAssets,
} from '../../src/deploy/static-assets-package.ts';
import { bundleOf, functionOf, moduleOf } from './bundle.ts';

/**
 * A build a static site can be made of, small enough to read: its pages as Next.js leaves them, each
 * a document, its payload and its parts, and the files beside them.
 */

const HTML = 'text/html; charset=utf-8';
const RSC = 'text/x-component';

/** The trailing slash redirect as every build with the default URL settings has it. */
export const SLASH_REDIRECT: Route = {
  source: '/:path+/',
  sourceRegex: '^(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))/$',
  status: 308,
  headers: { Location: '/$1' },
  priority: true,
};

/** A blob of the build with text in it, of a type. */
export function blobOf(dir: string, text: string, contentType: string): BlobRef {
  return { ...moduleOf(dir, text, 'text', text).blob, contentType };
}

export interface PageInput {
  /** The route it is a page of; itself where it is not a dynamic one. */
  readonly route?: string;
  readonly group?: number;
  readonly html?: string;
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A page's outputs: its document, its payload, and the part a router prefetches first. */
export function pageOutputs(dir: string, pathname: string, page: PageInput = {}): Prerender[] {
  const route = page.route ?? pathname;
  const shared = {
    parentOutputId: route,
    groupId: page.group ?? 0,
    routeType: 'page' as const,
    response: 'complete' as const,
    compute: 'static' as const,
    initialRevalidate: false as const,
    ...(page.status !== undefined && { initialStatus: page.status }),
  };
  const headers = { vary: 'rsc', 'x-nextjs-stale-time': '300', ...page.headers };
  return [
    {
      ...shared,
      id: pathname,
      pathname,
      route,
      body: blobOf(dir, page.html ?? `<h1>${pathname}</h1>`, HTML),
      initialHeaders: { ...headers, 'content-type': HTML },
    },
    {
      ...shared,
      id: `${pathname}.rsc`,
      pathname: `${pathname}.rsc`,
      route,
      body: blobOf(dir, `payload of ${pathname}`, RSC),
      initialHeaders: { ...headers, 'content-type': RSC },
    },
    {
      ...shared,
      id: `${pathname}.segments/_tree.segment.rsc`,
      pathname: `${pathname}.segments/_tree.segment.rsc`,
      route,
      segmentPath: '/_tree',
      body: blobOf(dir, `tree of ${pathname}`, RSC),
      initialHeaders: { ...headers, 'content-type': RSC },
    },
  ];
}

/** A file of `public/`, or one Next.js made, as the bundle names it. */
export function fileOf(
  dir: string,
  pathname: string,
  contentType = 'text/plain; charset=utf-8',
): DeploymentBundle['staticFiles'][number] {
  return { pathname, blob: blobOf(dir, `file ${pathname}`, contentType), immutable: false };
}

/** A build of `/about` and the application's `not-found`, with whatever the test changes. */
export function staticBundle(dir: string, extra: Partial<DeploymentBundle> = {}): DeploymentBundle {
  const manifest = JSON.stringify({ node: {}, edge: {} });
  const app = functionOf([
    moduleOf(dir, 'index.mjs', 'esm', 'export default {};'),
    moduleOf(dir, '.next/server/server-reference-manifest.json', 'json', manifest),
  ]);
  return bundleOf(app, {
    entrypoints: [{ id: 'about', kind: 'app-page', pathname: '/about' }],
    prerenders: pageOutputs(dir, '/about'),
    staticFiles: [fileOf(dir, '/404', HTML)],
    ...extra,
  });
}

/** Where a project's bundle and its blobs are. */
export function bundleDirOf(dir: string): string {
  return path.dirname(path.join(dir, BUNDLE_PATH));
}

/** That build packaged as a deploy packages it. */
export function packagedFrom(
  dir: string,
  extra: Partial<DeploymentBundle> = {},
): Promise<PreparedStaticSite> {
  return prepareStaticAssets(staticBundle(dir, extra), bundleDirOf(dir));
}
