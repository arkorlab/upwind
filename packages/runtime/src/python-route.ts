import { bindingFetch } from '@stayingupwind/core/paas';
import {
  PYTHON_BINDING,
  PYTHON_BODY_CHUNKED,
  PYTHON_BODY_HEADER,
  PYTHON_ENTRY_HEADER,
  pythonEntryHeaderValue,
} from '@stayingupwind/core/paas/python';

import { stripPlatformHeaders } from './incoming.ts';
import type { Resolved } from './outputs.ts';
import type { RoutedInput } from './serve.ts';
import { hasPythonRuntime, type Store } from './store.ts';
import { inChunks } from './upload-chunks.ts';
import { uploadLength, withLength } from './upload-length.ts';

const HTTP_INTERNAL_ERROR = 500;

/**
 * The 421 carries the upload as a response stream. Even an unsplit body can lose its native
 * length on the way back to the edge (for example, through withWritesLanded).
 */
export function pythonUploadLength(
  input: RoutedInput,
  store: Store,
  resolved: Resolved,
): number | undefined {
  return hasPythonRuntime &&
    input.request.body !== null &&
    store.pythonRoutes?.has(resolved.route) === true
    ? uploadLength(input.askedHeaders)
    : undefined;
}

/**
 * A middleware split or a hand-off can leave workerd with a stream of unknown length.
 * It ignores a Content-Length set by hand. Restore the framing as the upload streams so
 * the Python server can start a handler before the upload finishes. An upload that has no
 * length goes on in chunks, which `headers` says, so that the server knows a whole one from one
 * the client broke off: a host may reach the container over a Durable Object, which goes on when
 * this Function's request is cancelled with the client's, and ends the upload it sends on.
 */
function framedUpload(
  input: RoutedInput,
  body: ReadableStream<Uint8Array> | null,
  headers: Headers,
): ReadableStream<Uint8Array> | undefined {
  if (body === null) return;
  const length = input.handedOffBodyLength ?? uploadLength(input.askedHeaders);
  // The client's own stream goes on with the length it came with.
  if (length !== undefined && input.bodyReplaced !== true) return;
  const fixed = withLength(body, length);
  if (fixed !== undefined) return fixed;
  headers.set(PYTHON_BODY_HEADER, PYTHON_BODY_CHUNKED);
  return inChunks(body);
}

/**
 * A request for one of the deployment's Python Functions, forwarded through the private binding a
 * host gives the first app Function (`PYTHON_BINDING`): at the URL the client asked for — on
 * Vercel a rewrite chooses the function and leaves it the original URL — with the request's
 * headers as its middleware left them, its body as it streams, and the function named by its
 * route over whatever the client sent under that header. A redirect is the function's own answer,
 * so none is followed.
 */
async function servePythonRoute(input: RoutedInput, resolved: Resolved): Promise<Response> {
  const dispatch = bindingFetch(PYTHON_BINDING);
  if (dispatch === undefined) {
    // eslint-disable-next-line no-console -- the Function's own log: a host that left the binding out
    console.error(
      `@stayingupwind/runtime: ${resolved.route} is a Python Function's, and this Function has no ${PYTHON_BINDING} binding to reach it`,
    );
    return new Response('Internal Server Error', { status: HTTP_INTERNAL_ERROR });
  }
  const headers = stripPlatformHeaders(input.request.headers);
  headers.set(PYTHON_ENTRY_HEADER, pythonEntryHeaderValue(resolved.route));
  headers.delete(PYTHON_BODY_HEADER);
  const request = new Request(input.initURL, input.request);
  const body = framedUpload(input, request.body, headers);
  return dispatch(
    new Request(request, {
      headers,
      redirect: 'manual',
      ...(body && { body, duplex: 'half' }),
    }),
  );
}

/**
 * The answer for a route one of the deployment's Python Functions answers, or nothing for any
 * other route — and for every route of a deployment without them, whose Functions are built
 * without this (`__UPWIND_PYTHON_ROUTES__`).
 */
export function pythonAnswer(
  input: RoutedInput,
  store: Store,
  resolved: Resolved,
): Promise<Response> | undefined {
  return hasPythonRuntime && store.pythonRoutes?.has(resolved.route) === true
    ? servePythonRoute(input, resolved)
    : undefined;
}
