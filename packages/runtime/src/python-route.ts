import { bindingFetch } from '@stayingupwind/core/paas';
import {
  PYTHON_BINDING,
  PYTHON_ENTRY_HEADER,
  pythonEntryHeaderValue,
} from '@stayingupwind/core/paas/python';

import { stripPlatformHeaders } from './incoming.ts';
import type { Resolved } from './outputs.ts';
import type { RoutedInput } from './serve.ts';
import { hasPythonRuntime, type Store } from './store.ts';

const HTTP_INTERNAL_ERROR = 500;

// The runtime also runs under Node, where the Workers stream is absent.
declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/** Only the headers from before middleware ran describe the bytes on the handler branch. */
function uploadLength(headers: Headers | undefined): number | undefined {
  if (headers === undefined || headers.has('transfer-encoding')) return;
  const value = headers.get('content-length');
  if (value === null || !/^\d+$/u.test(value)) return;
  const length = Number(value);
  return Number.isSafeInteger(length) ? length : undefined;
}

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
 * the Python server can start a handler before the upload finishes.
 */
function fixedUpload(input: RoutedInput, body: ReadableStream<Uint8Array> | null) {
  if (body === null || typeof FixedLengthStream === 'undefined') return;
  const length =
    input.handedOffBodyLength ??
    (input.bodySplit === true ? uploadLength(input.askedHeaders) : undefined);
  if (length === undefined) return;
  const fixed = new FixedLengthStream(length);
  void body.pipeTo(fixed.writable).catch(() => {
    // A failed upload errors the readable side. A cancelled fetch has stopped reading it.
  });
  return fixed.readable;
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
  const request = new Request(input.initURL, input.request);
  const body = fixedUpload(input, request.body);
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
