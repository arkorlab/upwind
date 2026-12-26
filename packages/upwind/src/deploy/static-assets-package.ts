import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  type BlobRef,
  type DeploymentBundle,
  type Prerender,
  prerenderResponseHeaders,
} from '@stayingupwind/core/bundle';
import { imageOptimizerNames } from '@stayingupwind/core/images';
import { escapedPathOf, requestPathOf, staticFileStatus } from '@stayingupwind/core/manifest';
import {
  COMPLETE_DOCUMENT_CACHE_CONTROL,
  filterStoredResponseHeaders,
  IMMUTABLE_CACHE_CONTROL,
  NEXT_DEPLOYMENT_ID_RESPONSE_HEADER,
  NEXT_DID_POSTPONE_HEADER,
  NEXT_IS_PRERENDER_HEADER,
  NEXT_PRELUDE_METADATA_HEADER,
  NEXT_STALE_TIME_HEADER,
  NO_STORE_CACHE_CONTROL,
  REVALIDATE_CACHE_CONTROL,
  RSC_CONTENT_TYPE,
  RSC_VARY,
} from '@stayingupwind/core/request';

import type { CloudflareAsset } from './cloudflare/static-assets.ts';
import { NOT_FOUND_FILE, type StaticPageOutputs, staticPages } from './static-assets-plan.ts';
import {
  HIDDEN_FILES,
  type StaticAnswer,
  type StaticBody,
  type StaticPage,
  type StaticTable,
  tableKey,
} from './workers/static-table.ts';

/**
 * What a build is on Cloudflare as a static site: the files, under the paths Cloudflare finds them
 * by, and the table its Worker answers from (`workers/static-table.ts`).
 *
 * A file goes out as itself wherever Cloudflare answers a request for it as Next.js does, which is
 * for every hashed file and nearly every one of `public/`. Everything else is kept out of a
 * visitor's reach and named by the table: a page's document, payload and parts, which share one path,
 * the build's error documents, which are never a `200`, and a file whose name a browser spells
 * otherwise than Cloudflare does (`spelledAsAsked`).
 */

const HTTP_OK = 200;
const FIRST_REDIRECT = 300;
const FIRST_ERROR = 400;
const MANIFEST_HASH_LENGTH = 32;
/** What Next.js's own files are under, which the build names as they are on disk. */
const OWN_FILES = '/_next/';
/** Those named by a hash of what is in them. */
const HASHED_FILES = '/_next/static/';
/**
 * Files Cloudflare's tools read as instructions rather than ship, where Next.js serves one of
 * `public/` like any other: never uploaded under their own names, so nothing takes them for the
 * site's.
 */
const INSTRUCTION_FILES = new Set(['/.assetsignore', '/_headers', '/_redirects']);

/** The largest file Cloudflare takes — 25 MiB, on every plan. */
const MAX_FILE_BYTES = 26_214_400;
/** How many files a version may have, on Workers Paid and on Workers Free. */
const MAX_FILES = 100_000;
const MAX_FILES_FREE = 20_000;

export interface PreparedStaticSite {
  readonly table: StaticTable;
  readonly files: readonly CloudflareAsset[];
  /** The rules Cloudflare applies to the files it answers with itself, as a `_headers` file. */
  readonly headers: string;
  readonly warnings: readonly string[];
}

/** What Cloudflare knows a file's bytes and type by: the same hash is the same file, sent once. */
function assetHash(blob: BlobRef): string {
  return createHash('sha256')
    .update(blob.sha256)
    .update('\0')
    .update(blob.contentType)
    .digest('hex')
    .slice(0, MANIFEST_HASH_LENGTH);
}

/**
 * The path a file of the build has on disk, which is how the upload names it: a file of `public/` is
 * recorded with every segment escaped, and one of Next.js's own as it is — `[slug]` and all.
 */
function diskPathOf(pathname: string): string {
  return pathname.startsWith(OWN_FILES)
    ? pathname
    : pathname
        .split('/')
        .map((segment) => decodeURIComponent(segment))
        .join('/');
}

/**
 * Whether a browser asks for the file by the one spelling Cloudflare answers it at. Cloudflare
 * escapes what `encodeURIComponent` escapes, and sends any other spelling there with a redirect; a
 * browser leaves `@`, `+`, `,` and their like as they are, so `/icon@2x.png` would be answered with a
 * `307` to `/icon%402x.png`, where Next.js answers with the file at either.
 */
function spelledAsAsked(diskPath: string): boolean {
  const asked = escapedPathOf(diskPath);
  return asked !== undefined && new URL(asked, 'https://site.invalid').pathname === tableKey(asked);
}

/** A file's path as the table spells it (`tableKey`), from the one it has on disk. */
function encodedPath(diskPath: string): string {
  return diskPath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/** Refuses a path that is no file's: one that climbs, or that a file could not be uploaded under. */
function assertFilePath(diskPath: string): void {
  const segments = diskPath.split('/').slice(1);
  const usable =
    diskPath.startsWith('/') &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
  if (!usable || diskPath.includes('\\')) {
    throw new Error(`unsupported Static Assets path: ${diskPath}`);
  }
  if (`${diskPath}/`.startsWith(HIDDEN_FILES)) {
    throw new Error(`reserved Static Assets path: ${diskPath}`);
  }
}

/** The files and the table as they are gathered, each answer and each file once. */
class SiteFiles {
  readonly #places = new Map<string, number>();
  readonly #answers: StaticAnswer[] = [];
  readonly blobs = new Map<string, BlobRef>();

  /** A body only the Worker answers with, and what it answers with it. */
  body(blob: BlobRef, status: number, headers: Readonly<Record<string, string>>): StaticBody {
    const hash = assetHash(blob);
    this.blobs.set(`${HIDDEN_FILES}${hash}`, blob);
    const answer = { status, headers: { 'content-type': blob.contentType, ...headers } };
    const key = JSON.stringify(answer);
    let place = this.#places.get(key);
    if (place === undefined) {
      place = this.#answers.length;
      this.#places.set(key, place);
      this.#answers.push(answer);
    }
    return [place, hash];
  }

  /** The body of an output of the build, which is complete (`staticPages`) and so has one. */
  page(output: Prerender, status: number, headers: Readonly<Record<string, string>>): StaticBody {
    if (output.body === undefined) {
      throw new Error(`${output.pathname} has no body to serve`);
    }
    return this.body(output.body, status, headers);
  }

  get answers(): readonly StaticAnswer[] {
    return this.#answers;
  }
}

/** What Next.js says of an answer that was rendered ahead of the request, whichever of a page's. */
function prerenderedHeaders(output: Prerender): Record<string, string> {
  const staleTime = output.initialHeaders?.[NEXT_STALE_TIME_HEADER];
  return {
    'cache-control': COMPLETE_DOCUMENT_CACHE_CONTROL,
    vary: RSC_VARY,
    'x-nextjs-cache': 'HIT',
    [NEXT_IS_PRERENDER_HEADER]: '1',
    ...(typeof staleTime === 'string' && { [NEXT_STALE_TIME_HEADER]: staleTime }),
  };
}

/** Recorded headers, less the ones named. */
function without(
  headers: Readonly<Record<string, string>>,
  names: readonly string[],
): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !names.includes(name)));
}

/** What a page's payload and parts go out under: what was recorded, less what is a document's own. */
function routerHeaders(bundle: DeploymentBundle, output: Prerender): Record<string, string> {
  const recorded = filterStoredResponseHeaders(prerenderResponseHeaders(bundle, output));
  return {
    ...without(recorded, ['link', NEXT_PRELUDE_METADATA_HEADER]),
    ...prerenderedHeaders(output),
    'content-type': RSC_CONTENT_TYPE,
    [NEXT_DEPLOYMENT_ID_RESPONSE_HEADER]: bundle.deploymentId,
  };
}

/**
 * What a prefetched part goes out under. It is marked as Next.js marks one, without which the
 * router takes it for the whole page and throws it away; and a redirect is the page's to make, not
 * a part's.
 */
function segmentHeaders(bundle: DeploymentBundle, segment: Prerender): Record<string, string> {
  return {
    ...without(routerHeaders(bundle, segment), ['location']),
    [NEXT_DID_POSTPONE_HEADER]: '2',
  };
}

/**
 * The answers of one page. Its status is its document's: `404` for one that called `notFound()`, a
 * redirect's for one that called `redirect()`, with the `Location` it recorded. A router is told the
 * same, but for a redirect: that is in the payload, for the router to follow, and an answer with the
 * redirect's status would have the browser follow it first.
 */
function pageOf(bundle: DeploymentBundle, files: SiteFiles, page: StaticPageOutputs): StaticPage {
  const { document, payload, segments } = page;
  const status = document.initialStatus ?? HTTP_OK;
  const redirects = status >= FIRST_REDIRECT && status < FIRST_ERROR;
  return {
    document: files.page(document, status, {
      ...filterStoredResponseHeaders(prerenderResponseHeaders(bundle, document)),
      ...prerenderedHeaders(document),
    }),
    payload: files.page(payload, redirects ? HTTP_OK : status, routerHeaders(bundle, payload)),
    segments: Object.fromEntries(
      [...segments].map(([name, part]) => {
        const headers = segmentHeaders(bundle, part);
        return [name, files.page(part, HTTP_OK, headers)];
      }),
    ),
  };
}

/** The table's place for each page, refused where a file or another page has it. */
function pagesOf(
  bundle: DeploymentBundle,
  files: SiteFiles,
  taken: ReadonlySet<string>,
): ReadonlyMap<string, StaticPage> {
  const pages = new Map<string, StaticPage>();
  for (const page of staticPages(bundle)) {
    const { pathname } = page.document;
    const asked = requestPathOf(pathname);
    const key = asked === undefined ? undefined : tableKey(asked);
    if (key === undefined) {
      throw new Error(`no request can name the page ${pathname}`);
    }
    if (`${key}/`.startsWith(HIDDEN_FILES)) {
      throw new Error(`reserved Static Assets path: ${pathname}`);
    }
    if (pages.has(key) || taken.has(key)) {
      throw new Error(`conflicting Static Assets route: ${pathname}`);
    }
    pages.set(key, pageOf(bundle, files, page));
  }
  return pages;
}

/** The files a visitor asks for by name: where Cloudflare finds each, or the table does. */
function filesOf(
  bundle: DeploymentBundle,
  files: SiteFiles,
): {
  readonly answered: ReadonlyMap<string, StaticBody>;
  readonly taken: ReadonlySet<string>;
} {
  const answered = new Map<string, StaticBody>();
  const taken = new Set<string>();
  for (const { pathname, blob } of bundle.staticFiles) {
    const diskPath = diskPathOf(pathname);
    assertFilePath(diskPath);
    const key = encodedPath(diskPath);
    if (taken.has(key)) {
      throw new Error(`conflicting Static Assets path: ${pathname}`);
    }
    taken.add(key);
    const status = staticFileStatus(pathname, bundle.config.basePath);
    if (status !== HTTP_OK) {
      answered.set(
        key,
        files.body(blob, status, { 'cache-control': NO_STORE_CACHE_CONTROL, vary: RSC_VARY }),
      );
    } else if (spelledAsAsked(diskPath) && !INSTRUCTION_FILES.has(diskPath)) {
      files.blobs.set(diskPath, blob);
    } else {
      const kept = pathname.startsWith(HASHED_FILES) && !pathname.startsWith(byBuildId(bundle));
      const cacheControl = kept ? IMMUTABLE_CACHE_CONTROL : REVALIDATE_CACHE_CONTROL;
      answered.set(key, files.body(blob, status, { 'cache-control': cacheControl }));
    }
  }
  return { answered, taken };
}

/**
 * The files the build names by its own id instead, which another build may share: Next.js keeps the
 * id for as long as nothing else sets it. They change under one name, so no browser may keep them.
 */
function byBuildId(bundle: DeploymentBundle): string {
  return `${HASHED_FILES}${encodeURIComponent(bundle.buildId)}/`;
}

/**
 * The `_headers` file of the site: what a browser may keep for good of the files Cloudflare answers
 * with itself. The second rule takes back what the first gave, since Cloudflare applies both.
 */
function headersFile(bundle: DeploymentBundle): string {
  return [
    `${HASHED_FILES}*`,
    `  Cache-Control: ${IMMUTABLE_CACHE_CONTROL}`,
    `${byBuildId(bundle)}*`,
    '  ! Cache-Control',
    `  Cache-Control: ${REVALIDATE_CACHE_CONTROL}`,
    '',
  ].join('\n');
}

/** What Cloudflare will not take, and what only some of its plans do. */
function limitsOf(
  files: ReadonlyMap<string, BlobRef>,
  nameOf: (pathname: string) => string,
): readonly string[] {
  for (const [pathname, blob] of files) {
    if (blob.byteLength > MAX_FILE_BYTES) {
      throw new Error(
        `${nameOf(pathname)} is ${String(blob.byteLength)} bytes, and Cloudflare takes files of up to ${String(MAX_FILE_BYTES)} (25 MiB)`,
      );
    }
  }
  if (files.size > MAX_FILES) {
    throw new Error(
      `the site is ${String(files.size)} files, and Cloudflare takes up to ${String(MAX_FILES)}`,
    );
  }
  return files.size > MAX_FILES_FREE
    ? [
        `the site is ${String(files.size)} files, and Workers Free takes up to ${String(MAX_FILES_FREE)}: Cloudflare refuses the upload there`,
      ]
    : [];
}

/** Refuses a page that asks the image optimizer for an image: a static site has none. */
function assertNoOptimizedImages(html: string, name: string, optimizers: readonly string[]): void {
  for (const [, src] of html.matchAll(/\s(?:src|srcset|imagesrcset)="([^"?]+)\?url=/giu)) {
    if (src !== undefined && optimizers.includes(src)) {
      throw new Error(
        `Static Assets cannot optimize next/image at ${name}. Use the unoptimized prop or images.unoptimized: true`,
      );
    }
  }
}

/** Everything of a build a static site is made of, read and checked against what it was built as. */
export async function prepareStaticAssets(
  bundle: DeploymentBundle,
  bundleDir: string,
): Promise<PreparedStaticSite> {
  const gathered = new SiteFiles();
  const { answered, taken } = filesOf(bundle, gathered);
  const pages = pagesOf(bundle, gathered, taken);
  const notFound = answered.get(NOT_FOUND_FILE);
  if (notFound === undefined) {
    throw new Error('the build has no finished not-found page');
  }
  const documents = new Set([`${HIDDEN_FILES}${notFound[1]}`]);
  // What a person knows a hidden file by: the page or the file it answers for.
  const known = new Map<string, string>();
  for (const [key, body] of answered) {
    known.set(`${HIDDEN_FILES}${body[1]}`, key);
  }
  for (const [key, page] of pages) {
    documents.add(`${HIDDEN_FILES}${page.document[1]}`);
    for (const body of [page.document, page.payload, ...Object.values(page.segments)]) {
      known.set(`${HIDDEN_FILES}${body[1]}`, key);
    }
  }
  const nameOf = (pathname: string): string => known.get(pathname) ?? pathname;
  const warnings = limitsOf(gathered.blobs, nameOf);
  const optimizers = imageOptimizerNames(bundle.config);
  const files: CloudflareAsset[] = [];
  for (const [pathname, blob] of gathered.blobs) {
    const file = path.join(bundleDir, 'blobs', blob.sha256);
    const info = await stat(file);
    if (!info.isFile() || info.size !== blob.byteLength) {
      throw new Error(`missing or incomplete Static Assets file: ${nameOf(pathname)}`);
    }
    if (optimizers.length > 0 && documents.has(pathname)) {
      assertNoOptimizedImages(await readFile(file, 'utf8'), nameOf(pathname), optimizers);
    }
    files.push({
      pathname,
      file,
      sha256: blob.sha256,
      hash: assetHash(blob),
      bytes: blob.byteLength,
      contentType: blob.contentType,
    });
  }
  return {
    table: {
      answers: gathered.answers,
      files: Object.fromEntries(answered),
      pages: Object.fromEntries(pages),
      notFound,
    },
    files,
    headers: headersFile(bundle),
    warnings,
  };
}
