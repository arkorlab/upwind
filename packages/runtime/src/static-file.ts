import type { BlobRef, StaticFile } from '@stayingupwind/core/bundle';
import type { ByteRange } from '@stayingupwind/core/request';

import { afterRouting as restoreFileHeaders, fileResponse, planFile } from './file-response.ts';
import type { RoutedInput } from './serve.ts';
import type { Store } from './store.ts';

/** No file bookkeeping on the ordinary path without any routing headers. */
export function afterRouting(input: RoutedInput, response: Response): Response {
  return input.routingHeaders === undefined ? response : restoreFileHeaders(input, response);
}

/**
 * A file the manifest names, under `status`: with the bytes the Function carries, or — for one it
 * does not carry, a file under `_next/static` or a large one of `public/` that a rewrite of the
 * build's may land on, which the adapter lists for such a build only — with the host's, which keeps
 * every file of the build.
 * `undefined` where neither has it. The host need not be called for a metadata-only answer.
 */
export async function staticFileResponse(
  input: RoutedInput,
  store: Store,
  file: StaticFile,
  status: number,
): Promise<Response | undefined> {
  const plan = planFile(input, file, status);
  const { sha256 } = file.blob;
  if (!plan.needsBody) {
    const answerable = input.blobs !== undefined || store.tryReadBlob(sha256) !== undefined;
    return answerable ? fileResponse(plan, null) : undefined;
  }
  const { range } = plan;
  const local = store.tryReadBlob(sha256);
  if (local !== undefined) {
    return fileResponse(
      plan,
      range === undefined ? local : local.subarray(range.start, range.end + 1),
    );
  }
  const bytes = await fromHost(input, file.blob, range);
  return bytes === undefined ? undefined : fileResponse(plan, bytes);
}

/** A host from before range reads returns the whole file. Pass a view to Response for its copy. */
async function fromHost(
  input: RoutedInput,
  ref: BlobRef,
  range: ByteRange | undefined,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const bytes =
    range === undefined
      ? await input.blobs?.(ref.sha256, ref.byteLength)
      : await input.blobs?.(ref.sha256, ref.byteLength, range);
  if (bytes === undefined) return undefined;
  const view =
    range !== undefined && bytes.byteLength === ref.byteLength
      ? bytes.subarray(range.start, range.end + 1)
      : bytes;
  const expected = range === undefined ? ref.byteLength : range.end - range.start + 1;
  if (view.byteLength !== expected) return undefined;
  return view.buffer instanceof ArrayBuffer
    ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
    : new Uint8Array(view);
}
