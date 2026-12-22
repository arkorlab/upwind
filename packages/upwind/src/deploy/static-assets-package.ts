import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { sha256Hex } from '@stayingupwind/core/artifact';
import {
  type BlobRef,
  completePrerenders,
  type DeploymentBundle,
  prefetchSegments,
  routePayloads,
} from '@stayingupwind/core/bundle';
import { imageOptimizerNames } from '@stayingupwind/core/images';
import { requestPathOf, staticFileStatus } from '@stayingupwind/core/manifest';

import type { CloudflareAsset } from './cloudflare/static-assets.ts';
import { SERVE_COMPLETE } from './static-assets-plan.ts';

interface PageFiles {
  readonly html: string;
  readonly payload: string;
  readonly segments: Record<string, string>;
}

const HTTP_OK = 200;
const MANIFEST_HASH_LENGTH = 32;
const ASSET_PREFIX = '/__upwind_static/';

function safeAssetPath(name: string): boolean {
  return (
    name.startsWith('/') &&
    name
      .slice(1)
      .split('/')
      .every((part) => part.length > 0 && part !== '.' && part !== '..' && !/[\\%?#]/u.test(part))
  );
}

function assetsHash(contents: string | Uint8Array, mediaType: string): string {
  return createHash('sha256')
    .update(contents)
    .update('\0')
    .update(mediaType)
    .digest('hex')
    .slice(0, MANIFEST_HASH_LENGTH);
}

function routerSource(pages: ReadonlyMap<string, PageFiles>, bundle: DeploymentBundle): string {
  const errors = new Map<string, number>();
  for (const { pathname } of bundle.staticFiles) {
    const status = staticFileStatus(pathname, bundle.config.basePath);
    if (status !== HTTP_OK) errors.set(pathname, status);
  }
  return `const errors = new Map(${JSON.stringify([...errors])});
const pages = new Map(${JSON.stringify([...pages])});
export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    const url = new URL(request.url);
    let key;
    try {
      key = url.pathname.split('/').map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
    } catch {
      return new Response(null, { status: 404 });
    }
    if (key === '/404.html' || key.startsWith('${ASSET_PREFIX}')) return new Response(null, { status: 404 });
    if (url.pathname !== '/' && url.pathname.endsWith('/') && pages.has(key.slice(0,-1))) {
      url.pathname = url.pathname.slice(0,-1);
      return Response.redirect(url, 308);
    }
    const page = pages.get(key);
    if (!page) {
      if (key.includes('%2F') || key.includes('%5C')) return new Response(null, { status: 404 });
      const asset = await env.ASSETS.fetch(request);
      const status = errors.get(key);
      if (status === undefined || asset.status !== 200) return asset;
      return new Response(asset.body, { status, headers: asset.headers });
    }
    const flight = request.headers.get('RSC') === '1';
    const segment = request.headers.get('Next-Router-Segment-Prefetch');
    const target = flight
      ? (segment === null ? page.payload : (Object.hasOwn(page.segments, segment) ? page.segments[segment] : undefined))
      : page.html;
    if (!target) return new Response(null, { status: 404 });
    url.pathname = target;
    url.search = '';
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const headers = new Headers(asset.headers);
    if (flight) {
      headers.set('Content-Type', 'text/x-component');
      headers.set('x-nextjs-deployment-id', ${JSON.stringify(bundle.deploymentId)});
    }
    headers.set('Vary', 'RSC, Next-Router-State-Tree, Next-Router-Prefetch, Next-Router-Segment-Prefetch');
    headers.set('Cache-Control', 'no-store');
    return new Response(asset.body, { status: asset.status, headers });
  },
};
`;
}

function packageFiles(bundle: DeploymentBundle): {
  readonly files: ReadonlyMap<string, BlobRef>;
  readonly pages: ReadonlyMap<string, PageFiles>;
} {
  const files = new Map<string, BlobRef>();
  const add = (name: string, body: BlobRef): string => {
    if (!safeAssetPath(name) || files.has(name))
      throw new Error(`conflicting or unsupported Static Assets path: ${name}`);
    files.set(name, body);
    return name;
  };
  for (const file of bundle.staticFiles) {
    if (file.pathname.startsWith(ASSET_PREFIX) || file.pathname === '/404.html') {
      throw new Error(`reserved Static Assets path: ${file.pathname}`);
    }
    add(file.pathname, file.blob);
  }
  const docs = new Map(completePrerenders(bundle).map((doc) => [doc.id, doc]));
  const pages = new Map<string, PageFiles>();
  const byId = new Map<string, PageFiles>();
  for (const { document, prerender } of routePayloads(bundle, SERVE_COMPLETE)) {
    const html = docs.get(document.id)?.body;
    if (html === undefined || prerender.body === undefined) continue;
    const requestPath = requestPathOf(document.pathname);
    if (requestPath === undefined)
      throw new Error(`unsupported Static Assets route: ${document.pathname}`);
    const key = requestPath
      .split('/')
      .map((part) => encodeURIComponent(decodeURIComponent(part)))
      .join('/');
    if (key === '/404.html' || key.startsWith(ASSET_PREFIX)) {
      throw new Error(`reserved Static Assets path: ${document.pathname}`);
    }
    if (pages.has(key) || files.has(document.pathname)) {
      throw new Error(`conflicting Static Assets route: ${document.pathname}`);
    }
    const prefix = `${ASSET_PREFIX}${pages.size}`;
    const page = {
      html: add(`${prefix}/index.html`, html),
      payload: add(`${prefix}/page.rsc`, prerender.body),
      segments: Object.create(null) as Record<string, string>,
    };
    pages.set(key, page);
    byId.set(document.id, page);
  }
  for (const { document, prerender, segmentPath } of prefetchSegments(bundle, SERVE_COMPLETE)) {
    const page = byId.get(document.id);
    if (page === undefined || prerender.body === undefined) continue;
    const key = Object.keys(page.segments).length;
    page.segments[segmentPath] = add(`${page.payload}.segments/${key}.rsc`, prerender.body);
  }
  return { files, pages };
}

export async function prepareStaticAssets(
  bundle: DeploymentBundle,
  bundleDir: string,
  notFoundHtml: string,
): Promise<{ readonly worker: Uint8Array; readonly uploadFiles: readonly CloudflareAsset[] }> {
  const { files, pages } = packageFiles(bundle);
  const optimizers = imageOptimizerNames(bundle.config);
  const routes = new Map([...pages].map(([route, page]) => [page.html, route]));
  const checkImages = (html: string, name: string) => {
    for (const [, src] of html.matchAll(/\s(?:src|srcset|imagesrcset)="([^"?]+)\?url=/giu)) {
      if (src !== undefined && optimizers.includes(src)) {
        throw new Error(
          `Static Assets cannot optimize next/image at ${name}. Use the unoptimized prop or images.unoptimized: true`,
        );
      }
    }
  };
  const uploadFiles: CloudflareAsset[] = [];
  for (const [pathname, blob] of files) {
    const file = path.join(bundleDir, 'blobs', blob.sha256);
    const info = await stat(file);
    if (!info.isFile() || info.size !== blob.byteLength) {
      throw new Error(`missing or incomplete Static Assets file: ${pathname}`);
    }
    const route = routes.get(pathname);
    if (route !== undefined && optimizers.length > 0) {
      checkImages(await readFile(file, 'utf8'), route);
    }
    uploadFiles.push({
      pathname,
      file,
      sha256: blob.sha256,
      hash: assetsHash(blob.sha256, blob.contentType),
      bytes: blob.byteLength,
      contentType: blob.contentType,
    });
  }
  const notFound = await readFile(notFoundHtml);
  checkImages(notFound.toString('utf8'), '/404.html');
  const sha256 = await sha256Hex(notFound);
  const contentType = 'text/html; charset=utf-8';
  uploadFiles.push({
    pathname: '/404.html',
    file: notFoundHtml,
    sha256,
    hash: assetsHash(sha256, contentType),
    bytes: notFound.length,
    contentType,
  });
  return {
    worker: new TextEncoder().encode(routerSource(pages, bundle)),
    uploadFiles,
  };
}
