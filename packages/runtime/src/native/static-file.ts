import type { Stats } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

import { judgedHeaderRulesOf, type StaticFile } from '@stayingupwind/core/bundle';
import { type ConfiguredHeaders, headerRulesFor } from '@stayingupwind/core/manifest';
import { GATED_CACHE_CONTROL } from '@stayingupwind/core/request';

import { type FileOverrides, fileResponse, planFile } from '../file-response.ts';
import type { RoutedInput } from '../serve.ts';
import type { Store } from '../store.ts';

export { afterRouting } from '../file-response.ts';

const DIGEST = /^[a-f\d]{64}$/u;
const STREAM_BUFFER_KIB = 64;
const KIB = 1024;
const STREAM_BUFFER_BYTES = STREAM_BUFFER_KIB * KIB;

const CONTENT_TYPE = 'content-type';
const CONTENT_ENCODING = 'content-encoding';
const CACHE_CONTROL = 'cache-control';

/**
 * What the edge sets `cache-control` to over the file's own and a rule's (`cacheControlFor`):
 * `unshared` where that is its word that no shared cache is to keep the answer, rather than the
 * middleware's own.
 */
interface CacheControlOverride {
  readonly value: string;
  readonly unshared: boolean;
}

const UNSHARED_GATED: CacheControlOverride = { value: GATED_CACHE_CONTROL, unshared: true };

/** The build's header rules, gathered once for the build (`judgedHeaderRulesOf`). */
const ruleSets = new WeakMap<Store['manifest'], Parameters<typeof headerRulesFor>[0]>();

function requireMatchingFile(info: Stats, file: StaticFile): void {
  if (!info.isFile() || info.size !== file.blob.byteLength) {
    throw new Error('upwind: native static blob differs from its manifest');
  }
}

/** The build's header rules as the edge judges them (`judgedHeaderRulesOf`), once for the build. */
function rulesOf(store: Store): Parameters<typeof headerRulesFor>[0] {
  const bundle = store.manifest;
  const held = ruleSets.get(bundle);
  if (held !== undefined) return held;
  const rules = judgedHeaderRulesOf(bundle);
  ruleSets.set(bundle, rules);
  return rules;
}

/**
 * What `next.config`'s header rules set on the request, as the edge judges them for a file
 * (`configured`): against the request as routing judged it, before a middleware changed it. Read for
 * what the edge reads them for and routing's merge does not tell: whether a rule the request selected
 * applied (`conditioned`), and a rule's type or coding where the middleware set one too. What routing
 * laid is read off what it collected (`routingHeaders`), which holds every rule it applied.
 */
function configuredFor(input: RoutedInput, store: Store): ConfiguredHeaders {
  const { request } = input;
  return headerRulesFor(
    rulesOf(store),
    new URL(request.url),
    input.askedHeaders ?? request.headers,
  );
}

/** What the rules set `name` to, whatever case a rule spelled it in. */
function configuredValue(configured: ConfiguredHeaders, name: string): string | undefined {
  for (const [field, value] of Object.entries(configured.headers)) {
    if (field.toLowerCase() === name) return value;
  }
  return undefined;
}

/**
 * What the edge sets `cache-control` to over the file's own and a rule's (`cacheControlFor`): where a
 * middleware had a say on the request, what it wrote itself, unless a rule the request selected or a
 * cookie on the answer makes the answer one visitor's — then held by the visitor alone, revalidated;
 * where a rule the request selected (`has`, `missing`) applied, the same; and otherwise nothing, the
 * file's own lifetime or a rule's standing.
 */
function cacheControlFor(
  input: RoutedInput,
  configured: ConfiguredHeaders,
): CacheControlOverride | undefined {
  if (input.middlewareRan === true) {
    // A cookie the answer goes out with, whoever set it: read off what routing lays on it.
    const cookie = input.routingHeaders?.has('set-cookie') === true;
    const own =
      cookie || configured.conditioned
        ? undefined
        : (input.middlewareHeaders?.get(CACHE_CONTROL) ?? undefined);
    return own === undefined ? UNSHARED_GATED : { value: own, unshared: false };
  }
  return configured.conditioned ? UNSHARED_GATED : undefined;
}

/**
 * The type and coding the answer is given over the middleware's, where it set them: the edge does not
 * merge either into a file's answer (`UNMERGEABLE_RESPONSE_HEADERS`), so a rule's stands, or the
 * file's type and no coding. Where the middleware set neither, what routing laid — a rule's — stands.
 */
function overridesFor(input: RoutedInput, store: Store, file: StaticFile): FileOverrides {
  const configured = configuredFor(input, store);
  const set = input.middlewareHeaders;
  return {
    cacheControl: cacheControlFor(input, configured),
    type:
      set?.has(CONTENT_TYPE) === true
        ? (configuredValue(configured, CONTENT_TYPE) ?? file.blob.contentType)
        : undefined,
    coding:
      set?.has(CONTENT_ENCODING) === true
        ? (configuredValue(configured, CONTENT_ENCODING) ?? null)
        : undefined,
  };
}

/**
 * Whether the build's blob is on disk as the manifest describes it: an answer made from the manifest
 * alone — a `HEAD`, a 304, a 412, a 416 — still names a file the server could send.
 */
async function present(location: string, file: StaticFile): Promise<boolean> {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Only a selected build-owned digest names this file.
    requireMatchingFile(await stat(location), file);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Called only after the shared router and middleware selected this build-owned StaticFile.
 * A request pathname never becomes a filesystem path. The body stays on disk until consumed,
 * and cancelling its Web stream destroys the Node stream and closes the file descriptor; a range
 * reads the bytes it names and no others.
 */
export async function staticFileResponse(
  input: RoutedInput,
  store: Store,
  file: StaticFile,
  fileStatus: number,
): Promise<Response | undefined> {
  if (!DIGEST.test(file.blob.sha256)) throw new Error('upwind: invalid native bundle blob digest');
  input.request.signal.throwIfAborted();
  const plan = planFile(input, file, fileStatus, overridesFor(input, store, file));
  const root =
    typeof __ARKOR_BUNDLE_ROOT__ === 'undefined' ? import.meta.dirname : __ARKOR_BUNDLE_ROOT__;
  const location = path.join(root, 'blobs', file.blob.sha256);
  if (!plan.needsBody) {
    return (await present(location, file)) ? fileResponse(plan, null) : undefined;
  }
  const { range } = plan;
  let handle;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Only a selected build-owned digest names this file.
    handle = await open(location, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const info = await handle.stat();
    requireMatchingFile(info, file);
    input.request.signal.throwIfAborted();
    const stream = handle.createReadStream({
      autoClose: true,
      signal: input.request.signal,
      ...(range !== undefined && { start: range.start, end: range.end }),
    });
    try {
      const body = Readable.toWeb(stream, {
        strategy: {
          highWaterMark: STREAM_BUFFER_BYTES,
          size: (chunk: Uint8Array) => chunk.byteLength,
        },
      }) as ReadableStream<Uint8Array>;
      return fileResponse(plan, body);
    } catch (error) {
      stream.destroy();
      throw error;
    }
  } catch (error) {
    await handle.close();
    throw error;
  }
}
