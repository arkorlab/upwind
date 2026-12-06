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
  return dispatch(new Request(request, { headers, redirect: 'manual' }));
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
