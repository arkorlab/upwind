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
import { MODULE_CONTENT_TYPES, type WorkerBinding } from './form.ts';
import type { AccountScope } from './workers.ts';

/**
 * How a static site is put on an account, and taken off it. Cloudflare is told every file by its
 * path and hash, asks for the ones it has not, and gives a token for the set, which the version that
 * publishes them names: until that is uploaded, nothing a visitor reaches has changed.
 *
 * The site's Worker is read by its name, once, and written to by its ID alone. The name may be
 * somebody else's by the time of a write, where the Worker was deleted meanwhile; the ID is never
 * another's, so a write to one that is gone is refused, and changes nothing.
 */

/** What the Worker of a static site is tagged with, and nothing else on an account is. */
export const STATIC_ASSETS_TAG = 'upwind-static-assets';
const WORKER_NOT_FOUND = 10_007;

/** A Worker's own path, by its name or by its ID: Cloudflare takes either. */
function workerPath(scope: AccountScope, nameOrId: string): string {
  return `/accounts/${encodeURIComponent(scope.accountId)}/workers/workers/${encodeURIComponent(nameOrId)}`;
}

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
  let worker: { readonly id?: unknown; readonly tags?: unknown } | null;
  try {
    ({ result: worker } = await scope.client.request<typeof worker>(
      'GET',
      workerPath(scope, name),
    ));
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
    {
      body: { manifest },
      // It names every file, which is megabytes of a large site.
      timeoutMs: UPLOAD_TIMEOUT_MS,
      // And it changes nothing of the Worker: one that goes unanswered is only not used.
      repeatable: true,
    },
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

/** What a version of a site is said to be from, where Cloudflare lists it. */
const MESSAGE = 'upwind deploy --static-assets';

/** One module of a version, as an upload in JSON gives it. */
interface VersionModule {
  readonly name: string;
  readonly content_type: string;
  readonly content_base64: string;
}

/** A version of a site, as an upload to a Worker's ID takes one: all of it JSON, where a script's is a form. */
export interface StaticSiteVersion {
  readonly annotations: Readonly<Record<string, string>>;
  readonly main_module: string;
  readonly compatibility_date: string;
  readonly bindings: readonly WorkerBinding[];
  readonly assets: {
    readonly jwt: string;
    readonly config: {
      readonly html_handling: 'none';
      readonly not_found_handling: 'none';
      readonly run_worker_first: readonly string[];
    };
  };
  readonly modules: readonly VersionModule[];
}

function versionModule(
  name: string,
  type: keyof typeof MODULE_CONTENT_TYPES,
  text: string,
): VersionModule {
  return {
    name,
    content_type: MODULE_CONTENT_TYPES[type],
    content_base64: Buffer.from(text).toString('base64'),
  };
}

/** A version of a site: its Worker, the Worker's table, and the token of its files. */
export function staticSiteVersion(input: {
  readonly script: string;
  readonly table: StaticTable;
  readonly headers: string;
  readonly completion: string;
}): StaticSiteVersion {
  return {
    annotations: { 'workers/message': MESSAGE },
    main_module: MAIN_MODULE,
    compatibility_date: COMPATIBILITY_DATE,
    bindings: [{ name: 'ASSETS', type: 'assets' }],
    assets: {
      jwt: input.completion,
      config: {
        // Both are the Worker's to answer: Next.js's redirects and `not-found` are not Cloudflare's.
        html_handling: 'none',
        not_found_handling: 'none',
        // A file is Cloudflare's to answer, without the Worker; a hidden one is no visitor's to ask for.
        run_worker_first: [`${HIDDEN_FILES}*`],
      },
    },
    modules: [
      versionModule(MAIN_MODULE, 'esm', input.script),
      versionModule(TABLE_MODULE, 'esm', tableModule(input.table)),
      // The rules for the files, which Cloudflare takes as a module of this name.
      versionModule('_headers', 'text', input.headers),
    ],
  };
}

/**
 * Upload a version to the Worker of this ID and give it all the traffic, in the one request. Asked
 * once: asked again after a wait, it would take the traffic back from whatever was deployed
 * meanwhile.
 */
export async function publishStaticSite(
  scope: AccountScope,
  id: string,
  version: StaticSiteVersion,
): Promise<void> {
  await scope.client.request('POST', `${workerPath(scope, id)}/versions`, {
    query: { deploy: true },
    body: version,
    timeoutMs: UPLOAD_TIMEOUT_MS,
  });
}

/** Have the Worker of this ID answer on `workers.dev`, and none of its versions at a URL of its own. */
export async function serveStaticSite(scope: AccountScope, id: string): Promise<void> {
  await scope.client.request('PATCH', workerPath(scope, id), {
    body: { subdomain: { enabled: true, previews_enabled: false } },
    repeatable: true,
  });
}

/** Delete the Worker of this ID, whether or not another binds it. Nothing to do for one that is gone. */
export async function deleteStaticSite(scope: AccountScope, id: string): Promise<void> {
  try {
    await scope.client.request('DELETE', workerPath(scope, id), {
      query: { force: true },
      repeatable: true,
    });
  } catch (error) {
    if (!noSuchWorker(error)) {
      throw error;
    }
  }
}
