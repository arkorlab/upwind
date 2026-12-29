import { isPageFile } from '@stayingupwind/core/manifest';

import { decidedApart } from './delivery.ts';
import { markStored } from './document-mark.ts';
import { staticFileResponse } from './documents.ts';
import { isRead, methodNotAllowed } from './methods.ts';
import type { RoutedInput } from './serve.ts';
import { fileStatusOf } from './status-pages.ts';
import type { Store } from './store.ts';

/**
 * The answer for a route the build shipped a file for: one of `public/`, or a page it wrote out whole.
 * `undefined` for any other route, and where the file is not here to be read (`staticFileResponse`).
 */
export async function serveShippedFile(
  input: RoutedInput,
  store: Store,
  route: string,
): Promise<Response | undefined> {
  const file = store.staticFiles.get(route);
  if (file === undefined) {
    return undefined;
  }
  // A file answers a read and nothing else; the edge sends every other method here. Refused before
  // anything is read.
  if (!isRead(input.request.method)) {
    return methodNotAllowed();
  }
  const answer = await staticFileResponse(input, store, file, fileStatusOf(store, route));
  if (answer === undefined) {
    return undefined;
  }
  if (isPageFile(file.pathname, file.blob.contentType)) {
    markStored(answer.headers);
  }
  return decidedApart(answer);
}
