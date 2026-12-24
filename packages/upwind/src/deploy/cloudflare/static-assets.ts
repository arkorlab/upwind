import { readFile } from 'node:fs/promises';

import { sha256Hex } from '@stayingupwind/core/artifact';

import {
  CloudflareApiError,
  createCloudflareClient,
  type CloudflareClient,
  UPLOAD_TIMEOUT_MS,
} from './client.ts';
import { type WorkerMetadata, workerForm } from './form.ts';
import { type AccountScope, putScript } from './workers.ts';

/** What the Worker of a static site is tagged with, and nothing else on an account is. */
export const STATIC_ASSETS_TAG = 'upwind-static-assets';
const WORKER_NOT_FOUND = 10_007;

/** Whose the Worker of a name is: a static site a deploy made, somebody else's, or nobody's. */
export type StaticSiteOwner = 'upwind' | 'other' | 'none';

/**
 * Whose the Worker of a static site's name is, by the tag a deploy gives its own.
 *
 * A name is all else there is to know it by, and anybody may have used the name first: a deploy may
 * not replace such a Worker, nor a destroy delete it. So one whose tags cannot be read as tags is
 * somebody else's, and only Cloudflare saying there is no such Worker makes it nobody's — a 404
 * without that code may be about the account, or the route.
 */
export async function staticSiteOwner(scope: AccountScope, name: string): Promise<StaticSiteOwner> {
  const path = `/accounts/${encodeURIComponent(scope.accountId)}/workers/scripts/${encodeURIComponent(name)}/script-settings`;
  try {
    const { result } = await scope.client.request<{ readonly tags?: unknown } | null>('GET', path);
    const tags = result?.tags;
    const readable =
      Array.isArray(tags) &&
      tags.every((tag: unknown) => typeof tag === 'string' && tag.trim() !== '');
    return readable && tags.includes(STATIC_ASSETS_TAG) ? 'upwind' : 'other';
  } catch (error) {
    if (
      error instanceof CloudflareApiError &&
      error.notFound &&
      error.codes.length === 1 &&
      error.codes[0] === WORKER_NOT_FOUND
    ) {
      return 'none';
    }
    throw error;
  }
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

interface UploadInput {
  readonly scope: AccountScope;
  readonly name: string;
  readonly files: readonly CloudflareAsset[];
  readonly worker: Uint8Array;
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

export async function uploadStaticAssets(input: UploadInput): Promise<void> {
  const { scope, name, files, worker, uploadClient } = input;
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
    });
    completion = result.jwt ?? completion;
  }
  if (completion === undefined || completion === '') {
    throw new Error('Cloudflare did not complete the Static Assets upload');
  }

  const metadata: WorkerMetadata & { readonly assets: unknown } = {
    main_module: 'worker.mjs',
    compatibility_date: '2026-12-20',
    tags: [STATIC_ASSETS_TAG],
    bindings: [{ name: 'ASSETS', type: 'assets' }],
    assets: {
      jwt: completion,
      config: {
        html_handling: 'none',
        not_found_handling: '404-page',
        run_worker_first: ['/*', '!/_next/static/*'],
      },
    },
  };
  await putScript(
    scope,
    name,
    workerForm(metadata, [{ name: 'worker.mjs', type: 'esm', bytes: worker }]),
  );
}
