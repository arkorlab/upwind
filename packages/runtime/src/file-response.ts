import type { StaticFile } from '@stayingupwind/core/bundle';
import { HEADER_RULES_AFTER_HEADER } from '@stayingupwind/core/paas';
import {
  type ByteRange,
  clientHolds,
  IMMUTABLE_CACHE_CONTROL,
  keptByNobody,
  NULL_BODY_STATUSES,
  preconditionFails,
  removeSharedCacheOverrides,
  requestedRange,
  REVALIDATE_CACHE_CONTROL,
  RSC_HEADER,
  RSC_VARY,
  varyOn,
} from '@stayingupwind/core/request';

import { keepsItsLength } from './kept-length.ts';
import type { RoutedInput } from './serve.ts';

/**
 * Files reached through a rewrite use the same HTTP rules whether the host carries their bytes
 * in a Function or streams them from disk. Decide on headers and the requested range before any
 * I/O, as the edge does for direct file requests (edge/src/handlers/static-file.ts).
 */

const HTTP_OK = 200;
const HTTP_PARTIAL_CONTENT = 206;
const HTTP_NOT_MODIFIED = 304;
const HTTP_PRECONDITION_FAILED = 412;
const HTTP_RANGE_NOT_SATISFIABLE = 416;
const CONTENT_LENGTH = 'content-length';
const CONTENT_RANGE = 'content-range';
const CONTENT_TYPE = 'content-type';
const CONTENT_ENCODING = 'content-encoding';
const CACHE_CONTROL = 'cache-control';
/** What describes the bytes on the wire, which no rule may say otherwise about (the edge's own). */
const ENTITY_HEADERS: readonly string[] = ['accept-ranges', CONTENT_LENGTH, CONTENT_RANGE, 'etag'];

/** The native host also has to do the edge's work over middleware and configured headers. */
export interface FileOverrides {
  readonly type: string | undefined;
  readonly coding: string | null | undefined;
  readonly cacheControl: { readonly value: string; readonly unshared: boolean } | undefined;
}

/** Decide against the manifest first. A HEAD, a validator hit or a refusal needs no body. */
interface FilePlan {
  readonly input: RoutedInput;
  readonly headers: Headers;
  readonly status: number;
  readonly overrides: FileOverrides | undefined;
  readonly range?: ByteRange;
  readonly needsBody: boolean;
  readonly refusal?: true;
}

/** Key by the routed input, since routing can replace the Response before afterRouting runs. */
const fileAnswers = new WeakMap<RoutedInput, FilePlan>();

/** A refusal must not inherit the file's lifetime, even after routing sets its headers. */
function refused(plan: FilePlan, status: number): FilePlan {
  plan.headers.delete(CONTENT_LENGTH);
  keptByNobody(plan.headers);
  return { ...plan, status, needsBody: false, refusal: true };
}

/**
 * A range or validator applies only to the requested file, never an error document. Judge it
 * against the status, entity tag and Last-Modified the response will carry after routing.
 */
export function planFile(
  input: RoutedInput,
  file: StaticFile,
  fileStatus: number,
  overrides?: FileOverrides,
): FilePlan {
  const { request } = input;
  const status = fileStatus === HTTP_OK ? (input.rewriteStatus ?? fileStatus) : fileStatus;
  const tag = input.middlewareHeaders?.get('etag') ?? `"${file.blob.sha256}"`;
  const holding = file.immutable ? IMMUTABLE_CACHE_CONTROL : REVALIDATE_CACHE_CONTROL;
  const headers = new Headers({
    [CONTENT_TYPE]: file.blob.contentType,
    [CONTENT_LENGTH]: String(file.blob.byteLength),
    'accept-ranges': status === HTTP_OK ? 'bytes' : 'none',
    etag: tag,
    [CACHE_CONTROL]: overrides?.cacheControl?.value ?? holding,
  });
  if (request.headers.get(RSC_HEADER) === '1') headers.append('vary', RSC_VARY);
  const plan = { input, headers, status, overrides, needsBody: request.method !== 'HEAD' };
  if (NULL_BODY_STATUSES.has(status)) {
    headers.delete(CONTENT_LENGTH);
    return { ...plan, needsBody: false };
  }
  if (status !== HTTP_OK) return plan;
  const date = (): string | null => input.routingHeaders?.get('last-modified') ?? null;
  if (preconditionFails(request, tag, date)) return refused(plan, HTTP_PRECONDITION_FAILED);
  if (clientHolds(request, tag, date)) {
    headers.delete(CONTENT_LENGTH);
    return { ...plan, status: HTTP_NOT_MODIFIED, needsBody: false };
  }
  const range = requestedRange(request, tag, file.blob.byteLength);
  if (range === undefined) return plan;
  if (range === null) {
    headers.set(CONTENT_RANGE, `bytes */${String(file.blob.byteLength)}`);
    return refused(plan, HTTP_RANGE_NOT_SATISFIABLE);
  }
  headers.set(
    CONTENT_RANGE,
    `bytes ${String(range.start)}-${String(range.end)}/${String(file.blob.byteLength)}`,
  );
  headers.set(CONTENT_LENGTH, String(range.end - range.start + 1));
  return { ...plan, status: HTTP_PARTIAL_CONTENT, range };
}

/** Keep the original headers only when routing can lay something over the file's own. */
export function fileResponse(
  plan: FilePlan,
  body: ReadableStream<Uint8Array> | Uint8Array<ArrayBuffer> | null,
): Response {
  const response = new Response(body, { status: plan.status, headers: plan.headers });
  if (plan.overrides === undefined && plan.input.routingHeaders === undefined) {
    return body === null ? response : keepsItsLength(response);
  }
  fileAnswers.set(plan.input, plan);
  return response;
}

/** Restore the native host's decisions on fields the middleware and rules can both set. */
function applyOverrides(headers: Headers, { type, coding, cacheControl }: FileOverrides): void {
  if (type !== undefined) {
    headers.set(CONTENT_TYPE, type);
  }
  if (coding === null) {
    headers.delete(CONTENT_ENCODING);
  } else if (coding !== undefined) {
    headers.set(CONTENT_ENCODING, coding);
  }
  if (cacheControl !== undefined) {
    headers.set(CACHE_CONTROL, cacheControl.value);
    if (cacheControl.unshared) {
      removeSharedCacheOverrides(headers);
    }
  }
}

/**
 * The edge may still lay the successful file's lifetime. Keep this refusal over its deferred
 * rules, alongside any fields that later routing phases already own.
 */
function keepRefusal(headers: Headers, routed: Headers | undefined): void {
  keptByNobody(headers);
  const later = headers.get(HEADER_RULES_AFTER_HEADER);
  if (later === null || routed?.has(CACHE_CONTROL) === true) return;
  headers.set(
    HEADER_RULES_AFTER_HEADER,
    later === '' ? CACHE_CONTROL : `${later},${CACHE_CONTROL}`,
  );
}

/**
 * The routed answer once routing's headers and a rewrite's status are on it: where it is a file
 * answer of this module's, what the edge says of a file over what the application set, said again —
 * routing laid the rules' and the middleware's headers on it after it was made, which the edge lays
 * first (`applicationHeaders`):
 *
 * - the bytes on the wire are described by the answer, whatever a rule set (`ENTITY_HEADERS`): its
 *   entity tag the middleware's or the file's, its length, its range, whether it takes one;
 * - its type and coding are a rule's, as routing laid them, but where the middleware set them: the
 *   edge merges neither of the middleware's into a file's answer (`UNMERGEABLE_RESPONSE_HEADERS`);
 * - a router that asked for React Server Components is told the answer varies on what it sent;
 * - how it is held is the edge's last word where it has one (`cacheControlFor`), and the lifetimes a
 *   rule or the middleware gave shared caches go with it where it keeps the answer from them;
 * - a refusal is kept by nobody, a cache keyed on the URL alone otherwise handing it on.
 *
 * Such an answer with a body goes out with its length, as the edge sends a file (`keepsItsLength`).
 */
export function afterRouting(input: RoutedInput, response: Response): Response {
  const answer = fileAnswers.get(input);
  if (answer === undefined) {
    return response;
  }
  fileAnswers.delete(input);
  const { headers } = response;
  for (const name of ENTITY_HEADERS) {
    const value = answer.headers.get(name);
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }
  if (answer.overrides !== undefined) applyOverrides(headers, answer.overrides);
  if (input.request.headers.get(RSC_HEADER) === '1') {
    for (const name of RSC_VARY.split(',')) {
      varyOn(headers, name.trim());
    }
  }
  if (answer.refusal) keepRefusal(headers, input.routingHeaders);
  return response.body !== null && headers.has(CONTENT_LENGTH)
    ? keepsItsLength(response)
    : response;
}
