import { readFile } from 'node:fs/promises';

import { sha256Hex } from '@stayingupwind/core/artifact';

import { COMPATIBILITY_DATE, MAIN_MODULE } from '../uploads.ts';
import { HIDDEN_FILES, TABLE_MODULE, type StaticTable } from '../workers/static-table.ts';
import {
  CloudflareApiError,
  createCloudflareClient,
  type CloudflareClient,
  UPLOAD_TIMEOUT_MS,
} from './client.ts';
import { type WorkerMetadata, workerForm } from './form.ts';
import type { AccountScope } from './workers.ts';

/**
 * How a static site is put on an account: Cloudflare is told every file by its path and hash, asks
 * for the ones it has not, and gives a token for the set, which the upload of the Worker names.
 * Until that upload is made, and its version deployed, nothing a visitor reaches has changed.
 */

/** What the Worker of a static site is tagged with, and nothing else on an account is. */
export const STATIC_ASSETS_TAG = 'upwind-static-assets';
const WORKER_NOT_FOUND = 10_007;

/** The Worker of a static site's name, as the account has it. */
export interface StaticSiteWorker {
  /** Cloudflare's own for the Worker: one deleted and made again under the name has another. */
  readonly id: string;
  /** Whether it is a site a deploy made, by the tag a deploy gives its own; or somebody else's. */
  readonly ours: boolean;
}

/**
 * The Worker of a static site's name, or nothing where there is none. It is read as the Worker, not
 * as its script: one a deploy made and did not publish has no script yet.
 *
 * A name is all else there is to know it by, and anybody may have used the name first: a deploy may
 * not replace such a Worker, nor a destroy delete it. So one whose tags cannot be read as tags is
 * somebody else's, and only Cloudflare saying there is no such Worker makes it nobody's — a 404
 * without that code may be about the account, or the route.
 */
export async function readStaticSite(
  scope: AccountScope,
  name: string,
): Promise<StaticSiteWorker | undefined> {
  const path = `/accounts/${encodeURIComponent(scope.accountId)}/workers/workers/${encodeURIComponent(name)}`;
  let worker: { readonly id?: unknown; readonly tags?: unknown } | null;
  try {
    ({ result: worker } = await scope.client.request<typeof worker>('GET', path));
  } catch (error) {
    if (noSuchWorker(error)) {
      return undefined;
    }
    throw error;
  }
  const id = worker?.id;
  const tags = worker?.tags;
  const readable =
    Array.isArray(tags) &&
    tags.every((tag: unknown) => typeof tag === 'string' && tag.trim() !== '');
  return typeof id === 'string' && id !== ''
    ? { id, ours: readable && tags.includes(STATIC_ASSETS_TAG) }
    : { id: '', ours: false };
}

export interface CloudflareAsset {
  readonly pathname: string;
  readonly file: string;
  readonly hash: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly contentType: string;
}

interface UploadSession {
  readonly jwt: string;
  readonly buckets: readonly (readonly string[])[];
}

interface Completion {
  readonly jwt?: string;
}

export interface StaticFilesUpload {
  readonly scope: AccountScope;
  readonly name: string;
  readonly files: readonly CloudflareAsset[];
  readonly uploadClient?: ((token: string) => CloudflareClient) | undefined;
}

function checkSession(session: UploadSession, known: ReadonlyMap<string, CloudflareAsset>): void {
  if (typeof session.jwt !== 'string' || session.jwt === '' || !Array.isArray(session.buckets)) {
    throw new Error('Cloudflare did not return a usable Static Assets upload session');
  }
  const buckets: readonly unknown[] = session.buckets;
  for (const bucket of buckets) {
    if (!Array.isArray(bucket)) throw new TypeError('Cloudflare returned a malformed asset bucket');
    if (bucket.some((hash: unknown) => typeof hash !== 'string' || !known.has(hash))) {
      throw new Error('Cloudflare requested an asset that is not in the local package');
    }
  }
}

async function assetForm(
  bucket: readonly string[],
  known: ReadonlyMap<string, CloudflareAsset>,
): Promise<FormData> {
  const form = new FormData();
  for (const hash of bucket) {
    const file = known.get(hash);
    if (file === undefined) throw new Error('missing local file for Static Assets upload');
    const bytes = await readFile(file.file);
    if (bytes.length !== file.bytes || (await sha256Hex(bytes)) !== file.sha256)
      throw new Error(`Static Assets file changed: ${file.pathname}`);
    form.set(hash, new Blob([bytes.toString('base64')], { type: file.contentType }), hash);
  }
  return form;
}

/** Send the files Cloudflare has not, and return its token for the whole set. */
export async function uploadStaticFiles(input: StaticFilesUpload): Promise<string> {
  const { scope, name, files, uploadClient } = input;
  const account = `/accounts/${encodeURIComponent(scope.accountId)}/workers`;
  const known = new Map(files.map((file) => [file.hash, file]));
  const manifest = Object.fromEntries(
    files.map((file) => [file.pathname, { hash: file.hash, size: file.bytes }]),
  );
  if (files.length === 0 || Object.keys(manifest).length !== files.length) {
    throw new Error('Static Assets upload requires unique file paths and at least one file');
  }
  const { result: session } = await scope.client.request<UploadSession>(
    'POST',
    `${account}/scripts/${encodeURIComponent(name)}/assets-upload-session`,
    { body: { manifest } },
  );
  checkSession(session, known);

  let completion: string | undefined = session.buckets.length === 0 ? session.jwt : undefined;
  const client = uploadClient?.(session.jwt) ?? createCloudflareClient({ apiToken: session.jwt });
  for (const bucket of session.buckets) {
    const { result } = await client.request<Completion>('POST', `${account}/assets/upload`, {
      query: { base64: true },
      body: await assetForm(bucket, known),
      timeoutMs: UPLOAD_TIMEOUT_MS,
      // A file is named by what is in it, so one sent twice is the same file.
      repeatable: true,
    });
    completion = result.jwt ?? completion;
  }
  if (completion === undefined || completion === '') {
    throw new Error('Cloudflare did not complete the Static Assets upload');
  }
  return completion;
}

/** The table as the module the Worker imports: parsed, which is quicker than evaluating a literal. */
export function tableModule(table: StaticTable): string {
  return `export const table = JSON.parse(${JSON.stringify(JSON.stringify(table))});\n`;
}

/** Whether Cloudflare refused something for there being no such Worker. */
export function noSuchWorker(error: unknown): boolean {
  return (
    error instanceof CloudflareApiError &&
    error.notFound &&
    error.codes.length === 1 &&
    error.codes[0] === WORKER_NOT_FOUND
  );
}

/** The upload of a site: its Worker, the Worker's table, and the token of its files. */
export function staticSiteForm(input: {
  readonly script: string;
  readonly table: StaticTable;
  readonly headers: string;
  readonly completion: string;
  /** Whether it is the Worker's first, which names its tag too: a tag is the Worker's, and no version's. */
  readonly first: boolean;
}): FormData {
  const metadata: WorkerMetadata & { readonly assets: unknown } = {
    main_module: MAIN_MODULE,
    compatibility_date: COMPATIBILITY_DATE,
    ...(input.first && { tags: [STATIC_ASSETS_TAG] }),
    bindings: [{ name: 'ASSETS', type: 'assets' }],
    assets: {
      jwt: input.completion,
      config: {
        // Both are the Worker's to answer: Next.js's redirects and `not-found` are not Cloudflare's.
        html_handling: 'none',
        not_found_handling: 'none',
        // A file is Cloudflare's to answer, without the Worker; a hidden one is no visitor's to ask for.
        run_worker_first: [`${HIDDEN_FILES}*`],
        _headers: input.headers,
      },
    },
  };
  const encoder = new TextEncoder();
  return workerForm(metadata, [
    { name: MAIN_MODULE, type: 'esm', bytes: encoder.encode(input.script) },
    { name: TABLE_MODULE, type: 'esm', bytes: encoder.encode(tableModule(input.table)) },
  ]);
}
