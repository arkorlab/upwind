import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { WEBSOCKET_RESPONSE_SYMBOL } from '@stayingupwind/core/next';
import { isWebSocketUpgrade } from '@stayingupwind/core/request';
import { handleAsNodeRequest } from 'cloudflare:node';

import { changesSomething, type InvokeInput, type Run } from './invocation.ts';
import { dispositionAsGiven } from './loopback-framing.ts';
import { PacedResponse } from './paced-response.ts';
import { sentAsEncoded, withHeadersChanged } from './reframe.ts';
import { runWithTaskScheduler } from './tasks.ts';

/**
 * Invoke a Next.js Node.js entrypoint with a Web `Request` and get a Web `Response` back.
 *
 * The entrypoints take Node's `IncomingMessage` and `ServerResponse`, the pair every official
 * adapter hands them from a real `node:http` server. workerd provides that server:
 * `cloudflare:node`'s `handleAsNodeRequest` turns a `Request` into a request on a `node:http`
 * server the Function listens on, and its response back into a `Response` whose body streams as
 * the handler writes — the first bytes leave as soon as headers commit, and nothing waits for
 * the handler to finish. One server per isolate, started on the first request.
 *
 * What the handler needs — the entrypoint, the URL after rewrites, the request metadata — rides
 * on the execution context workerd attaches to the request (`req.cloudflare.ctx`), which is
 * whatever object is handed to `handleAsNodeRequest`.
 */

export type { FailureAnswer, InvokeInput, Run } from './invocation.ts';
export { changesSomething } from './invocation.ts';

/** A port on the Function's own loopback: nothing listens there but this server. */
const BRIDGE_PORT = 18_080;

/**
 * How long a render may take before the request is let go of.
 *
 * A workaround, and the reasoning behind it is inferred rather than proven. On Cloudflare, one to
 * eight percent of requests to one deployed application were ended by workerd itself — "your
 * Function's code had hung and would never generate a response" — after 40 to 395 ms, which the
 * edge turned into a 502. They were renders of pages that fetch nothing: `/`, `/blog`, `/docs`,
 * `/pricing`. A probe deployed to find out reported an empty task queue, and while it was
 * deployed the failures stopped altogether: a timer left pending on the request was enough.
 *
 * So these renders are not deadlocked, they are let go of: this bridge runs the handler on a
 * `node:http` server over the Function's own loopback, and workerd appears not to count what is in
 * flight there as work the outer request waits on. Appears — neither Miniflare nor the bundle
 * served locally reproduces any of it, at any concurrency, so nothing here fails without this
 * line, and the mechanism above is what the evidence suggests rather than what it shows.
 *
 * The timer is never meant to fire. It is armed when the handler is handed the request and
 * cleared when the handler answers: what it costs a request that answers is a timer set and
 * cleared. What it costs one that is genuinely stuck is this long before it fails rather than at
 * once, which is the price of not failing the ones that were never stuck at all.
 */
const RENDER_KEEPALIVE_MS = 10_000;
const HTTP_NO_CONTENT = 204;
const HTTP_RESET_CONTENT = 205;
/** What a client that left before its answer is answered with, which nobody reads. */
const HTTP_CLIENT_CLOSED_REQUEST = 499;
const HTTP_INTERNAL_ERROR = 500;

/**
 * The headers workerd hands the handler cut at their first comma: those Node.js keeps one of, whose
 * repeats a `Request` joins with a comma (`multipleForbiddenHeaders` and `splitHeaderValue`, in its
 * `internal_http_server`).
 */
const CUT_AT_A_COMMA: ReadonlySet<string> = new Set([
  'authorization',
  'content-type',
  'from',
  'host',
  'if-modified-since',
  'if-unmodified-since',
  'location',
  'max-forwards',
  'proxy-authorization',
  'referer',
  'user-agent',
]);

/** What rides on the request from `invokeNodeHandler` to the server's handler. */
interface Dispatch {
  readonly input: InvokeInput;
  readonly url: string;
  /** Present only for an upgrade: its native transport never enters Node's HTTP serializer. */
  readonly upgrade?: { response?: Response };
  /** The handler's own end, once it was handed the request; never a rejection (`handle`). */
  handled?: Promise<void>;
  /** The response the handler writes to, from when the server has made it. */
  written?: ServerResponse;
}

interface BridgedRequest extends IncomingMessage {
  readonly cloudflare?: { readonly ctx?: unknown };
}

async function invoke(
  dispatch: Dispatch,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const { input } = dispatch;
  const run: Run = input.run ?? ((work) => work());
  // See RENDER_KEEPALIVE_MS: pending work on the request for as long as the render is in flight.
  const keepalive = setTimeout(() => {
    // Nothing. Its being pending is the whole of it.
  }, RENDER_KEEPALIVE_MS);
  if (input.status !== undefined) {
    res.statusCode = input.status;
  }
  try {
    await runWithTaskScheduler(() => {
      return run(() =>
        input.handler(req, res, { waitUntil: input.waitUntil, requestMeta: input.requestMeta }),
      );
    }, input.request.signal);
    if (input.expectNoResponse === true && !res.headersSent && !res.writableEnded) {
      res.statusCode = HTTP_NO_CONTENT;
      res.end();
    }
  } catch (error) {
    await answerFailure(input, req, res, error);
    // The Function's own log: the client sees a 500 and nothing else records why.
    // eslint-disable-next-line no-console
    console.error('next-runtime: handler failed', error);
  } finally {
    clearTimeout(keepalive);
  }
}

/**
 * Answer a handler that threw. Before anything was sent, with the route's own answer to a failure
 * when it has one, run as the handler was run, and with plain text when it has none or that fails
 * too. Past the headers the client has part of a body, and what it can still be told is that the
 * rest is not coming.
 */
async function answerFailure(
  input: InvokeInput,
  req: IncomingMessage,
  res: ServerResponse,
  error: unknown,
): Promise<void> {
  const { onFailure } = input;
  if (onFailure !== undefined && !res.headersSent) {
    const run: Run = input.run ?? ((work) => work());
    try {
      await runWithTaskScheduler(() => run(() => onFailure(req, res)));
    } catch (error_) {
      // eslint-disable-next-line no-console
      console.error('next-runtime: error page failed', error_);
    }
    if (res.writableEnded) {
      return;
    }
  }
  if (res.headersSent) {
    res.destroy(error instanceof Error ? error : new Error(String(error)));
    return;
  }
  res.statusCode = HTTP_INTERNAL_ERROR;
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.end('Internal Server Error');
}

/**
 * The request's headers as the request carried them.
 *
 * workerd takes a comma in a header Node.js keeps one of for the join of a repeated one, and hands
 * the handler what comes before it. A value with a comma of its own is cut short: a browser's
 * `User-Agent` has one — `(KHTML, like Gecko)` — and so does every HTTP date. Next.js was told a
 * crawler's agent up to its first comma, told the HTML-limited ones apart from a browser by what
 * was left, and streamed them the metadata it has to block for them (`app-dir/metadata-streaming`,
 * "Google speed insights bot"). The handler reads the headers once asked (`headers` is built from
 * `rawHeaders` then), so the lines are put back before it runs.
 */
function restoreHeaders(req: IncomingMessage, headers: Headers): void {
  const lines = req.rawHeaders;
  for (let index = 0; index + 1 < lines.length; index += 2) {
    const name = lines[index]?.toLowerCase() ?? '';
    const whole = CUT_AT_A_COMMA.has(name) ? headers.get(name) : null;
    if (whole !== null && whole !== lines[index + 1]) {
      lines[index + 1] = whole;
      req.headers[name] = whole;
    }
  }
}

/**
 * The request's `Host`, where it came without one: the host of the URL the Function was asked under.
 *
 * A request that arrives from the network carries the header, and Next.js's own server always has
 * it. One a host builds and hands the Function over a binding carries a URL and no `Host` — workerd
 * derives neither from the other — and Next.js reads the header, not the URL: an application that
 * builds an address from `req.headers.host` reached `http://undefined/…`, which Cloudflare answers
 * with an error page of its own (`proxy-request-with-middleware`,
 * `relay-graphql-swc-single-project`).
 */
function restoreHost(req: IncomingMessage, url: string): void {
  if (req.headers.host !== undefined) {
    return;
  }
  const { host } = new URL(url);
  req.rawHeaders.push('Host', host);
  req.headers.host = host;
}

/**
 * A `socket` the request can be given, as Node.js's can: a property of the request itself.
 *
 * Destroying a server's request takes the socket off it (`stream.socket = null`, in workerd's own
 * `streams_destroy` as in Node.js's), and `pipeline` destroys every stream in it when one of them
 * fails. workerd's `IncomingMessage` has a getter for `socket` and no setter, so the assignment
 * threw inside `pipeline`'s own handling of the failure, and the pipeline never settled. Next.js
 * reads a server action's body through one, with a transform that fails a body past
 * `serverActions.bodySizeLimit`: an action sent too large a body was never answered, and the
 * request was let go of when the render's keepalive ran out (`app-action-size-limit-invalid`).
 */
function settableSocket(req: IncomingMessage): void {
  if (Object.getOwnPropertyDescriptor(req, 'socket')?.writable === true) {
    return;
  }
  Object.defineProperty(req, 'socket', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: req.socket,
  });
}

/**
 * A redirect has one destination. The exported App Router handler appends the headers captured
 * during prerendering after the render has already set them on this response. Appending its
 * `Location` again joins the two destinations with a comma, producing a different, invalid URL.
 * Replace this singleton header while leaving ordinary appended headers, including cookies, alone.
 */
function singleRedirectLocation(res: ServerResponse): void {
  const appendHeader = res.appendHeader.bind(res);
  res.appendHeader = (name, value) => {
    if (name.toLowerCase() !== 'location') {
      return appendHeader(name, value);
    }
    const destination = typeof value === 'string' ? value : value.at(-1);
    if (destination !== undefined) {
      res.setHeader(name, destination);
    }
    return res;
  };
}

/**
 * A 205 goes out without a body, whatever the handler wrote: the status allows none. workerd's
 * `node:http` server knows that of a 204 and a 304 alone, and gives a 205 a stream, which its own
 * `Response` refuses, so that a route answering one was answered with a 500.
 */
function resetWithoutBody(res: ServerResponse): void {
  const writeHead = res.writeHead.bind(res) as (status: number, ...rest: unknown[]) => unknown;
  res.writeHead = ((status: number, ...rest: unknown[]) => {
    if (status === HTTP_RESET_CONTENT) {
      Reflect.set(res, '_hasBody', false);
    }
    return writeHead(status, ...rest);
  }) as typeof res.writeHead;
}

/**
 * Close the response of a client that leaves before it is answered, as its socket does on Node.js:
 * Next.js aborts a route's `request.signal` and runs what the request left to `after()` as the
 * response closes. Once the headers are out, the body's reader closes it (`cancel`, in workerd's
 * `ServerResponse`).
 */
function closeWithClient(client: AbortSignal, res: ServerResponse): void {
  if (client.aborted) {
    res.destroy();
    return;
  }
  client.addEventListener('abort', () => res.destroy(), { once: true });
}

/** Restore a loopback request's inputs and dispatch it to the application's Node handler. */
function onRequest(req: IncomingMessage, res: ServerResponse): void {
  const dispatch = (req as BridgedRequest).cloudflare?.ctx as Dispatch | undefined;
  if (dispatch === undefined) {
    // Nothing reaches this server but `invokeNodeHandler`; a request without its dispatch is
    // not one of ours.
    res.statusCode = HTTP_INTERNAL_ERROR;
    res.end('no dispatch');
    return;
  }
  req.url = dispatch.url;
  restoreHeaders(req, dispatch.input.request.headers);
  restoreHost(req, dispatch.input.request.url);
  settableSocket(req);
  resetWithoutBody(res);
  closeWithClient(dispatch.input.request.signal, res);
  singleRedirectLocation(res);
  dispositionAsGiven(res);
  dispatch.written = res;
  if (dispatch.upgrade !== undefined) {
    const upgrade = dispatch.upgrade;
    Reflect.set(res, Symbol.for(WEBSOCKET_RESPONSE_SYMBOL), (response: Response): void => {
      upgrade.response = withHeadersChanged(response, (headers) => {
        for (const [name, value] of Object.entries(res.getHeaders())) {
          if (value === undefined) continue;
          headers.delete(name);
          const fields = Array.isArray(value) ? value : [value];
          for (const field of fields) {
            headers.append(name, String(field));
          }
        }
      });
      // Finish only the internal HTTP invocation. Its response is replaced with the captured
      // native handshake below; a WebSocket cannot pass through workerd's node:http serializer.
      res.statusCode = HTTP_NO_CONTENT;
      res.statusMessage = 'No Content';
      res.end();
    });
  }
  dispatch.handled = handle(dispatch, req, res);
  retainHandler(dispatch.input, res, dispatch.handled);
}

/**
 * Keep mutations from the start, and a safe request's work once its response ends normally.
 * An open body already owns the request's lifetime. Retaining its handler then would keep an
 * upstream event stream subscribed after its reader disconnects. A normal finish can still leave
 * work behind it — a GET's error hook, for example — and retains that work before the response's
 * reader can finish. A premature close earns no such lifetime.
 */
function retainHandler(input: InvokeInput, res: ServerResponse, handled: Promise<void>): void {
  if (changesSomething(input.request.method) || res.writableFinished) {
    input.waitUntil(handled);
    return;
  }
  if (res.destroyed) return;
  if (res.writableEnded) {
    input.waitUntil(handled);
    return;
  }
  function forget(): void {
    res.off('finish', finished);
    res.off('close', forget);
  }
  function finished(): void {
    forget();
    input.waitUntil(handled);
  }
  res.once('finish', finished);
  res.once('close', forget);
  // eslint-disable-next-line unicorn/prefer-await -- Remove listeners without awaiting the handler before returning the response.
  handled.then(forget).catch(forget);
}

/**
 * `invoke`, never rejecting: every failure is caught in it, and one that got past it would leave
 * the response hanging, so it ends the response instead.
 */
async function handle(
  dispatch: Dispatch,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    await invoke(dispatch, req, res);
  } catch (error) {
    res.destroy(error instanceof Error ? error : new Error(String(error)));
  }
}

/** The server, started by the first request that needs it. */
class Bridge {
  #listening = false;

  port(): number {
    if (!this.#listening) {
      createServer({ ServerResponse: PacedResponse }, onRequest).listen(BRIDGE_PORT);
      this.#listening = true;
    }
    return BRIDGE_PORT;
  }
}

const bridge = new Bridge();

/**
 * The reason workerd's `node:http` server gives a status nobody named: its `ServerResponse` starts
 * with it, and a handler that never calls `writeHead` answers under it. Node.js's names the status's
 * own reason (`STATUS_CODES`).
 */
const UNNAMED_REASON = 'unknown';

/**
 * The handler's answer as Node.js's server would send it. workerd's `node:http` server makes the
 * `Response` with the default `encodeBody: 'automatic'`, under which workerd encodes a body to the
 * `content-encoding` it goes out with; so a handler that compresses its own body and says so — a
 * route that gzips its answer — went out compressed twice, and a client that decoded it once read
 * gzip. Node.js's server writes the bytes as they are, and so does this: `'manual'` wherever the
 * handler named a coding, the body untouched. And a reason nobody named is left unnamed, for the
 * status's own to be sent in its place, as the answers made from this one keep its reason
 * (`withHeadersChanged`). One still being written goes out with the body `res` keeps for it, which
 * is written no faster than it is read (`PacedResponse`). Any other answer is the one it was.
 */
function asWritten(response: Response, res: ServerResponse | undefined): Response {
  const own = res instanceof PacedResponse ? res.handOver(response) : undefined;
  const coding = response.headers.get('content-encoding');
  const coded = coding !== null && coding.trim().toLowerCase() !== 'identity';
  const unnamed = response.statusText === UNNAMED_REASON;
  if (own === undefined && !coded && !unnamed) {
    return response;
  }
  // workerd's own member of `ResponseInit`, which the DOM's type does not know.
  const init: ResponseInit & { readonly encodeBody?: 'manual' } = {
    status: response.status,
    ...(!unnamed && { statusText: response.statusText }),
    headers: response.headers,
    ...(coded && { encodeBody: 'manual' }),
  };
  const written = new Response(own ?? response.body, init);
  return coded ? sentAsEncoded(written) : written;
}

export async function invokeNodeHandler(input: InvokeInput): Promise<Response> {
  const target = new URL(input.request.url);
  const upgrade = isWebSocketUpgrade(input.request) ? {} : undefined;
  const dispatch: Dispatch = {
    input,
    url: input.url ?? `${target.pathname}${target.search}`,
    ...(upgrade !== undefined && { upgrade }),
  };
  let response: Response;
  try {
    response = await handleAsNodeRequest(bridge.port(), input.request, undefined, dispatch);
  } catch (error) {
    if (!input.request.signal.aborted) {
      throw error;
    }
    // Its client left (`closeWithClient`), which is no failure to log. A request that may change
    // something counts as answered once its handler is through, as one whose client stayed.
    await dispatch.handled;
    return new Response(null, { status: HTTP_CLIENT_CLOSED_REQUEST });
  }
  return dispatch.upgrade?.response ?? asWritten(response, dispatch.written);
}
