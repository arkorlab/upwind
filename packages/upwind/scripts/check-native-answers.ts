import assert from 'node:assert/strict';
import {
  type IncomingMessage,
  request as httpRequest,
  type Server,
  type ServerResponse,
} from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const REQUEST_MS = 20_000;
/** How often the route is asked what became of the body, until it was cancelled. */
const POLL_MS = 100;
const HTTP_OK = 200;

/** What the fixture's route says of each body it made (`app/api/stream/route.js`). */
interface MadeBody {
  readonly method: string;
  readonly cancelled: boolean;
}

async function ask(site: URL, pathname: string, method: string): Promise<Response> {
  const response = await fetch(new URL(pathname, site), {
    method,
    signal: AbortSignal.timeout(REQUEST_MS),
  });
  assert.equal(response.status, HTTP_OK, `${method} ${pathname} was not answered`);
  return response;
}

/**
 * A `HEAD` of a route handler that streams and exports only `GET`: answered with its headers, and the
 * body made for it cancelled, which the Next.js of the fixture leaves running (GHSA-88fg-wmqf-r2vf).
 */
export async function headOfStream(site: URL): Promise<void> {
  const { headers } = await ask(site, '/api/stream', 'HEAD');
  assert.equal(headers.get('content-type'), 'text/event-stream');
  const end = Date.now() + REQUEST_MS;
  for (;;) {
    const answer = await ask(site, '/api/stream?made', 'GET');
    const made = (await answer.json()) as readonly MadeBody[];
    const [body] = made;
    assert.equal(made.length, 1, 'one body must have been made');
    assert.equal(body?.method, 'HEAD');
    if (body.cancelled) return;
    assert.ok(Date.now() < end, 'the body made for a HEAD was never cancelled');
    await sleep(POLL_MS);
  }
}

/** The port the application reads as its own: the one the server bound, though it was asked for 0. */
export async function ownPort(site: URL): Promise<void> {
  const response = await ask(site, '/api/port', 'GET');
  const data = (await response.json()) as { readonly port: string | null };
  assert.equal(data.port, site.port, 'PORT must name the port the server bound');
}

/** What the check's control server leaves unanswered, for the client to leave before its answer. */
export const HELD_REWRITE = '/rewrite/held';

/**
 * A client that leaves while the origin a rewrite leads to is asked for its answer: the request made
 * of the origin ends with it, and the server goes on. Asked before any route, whose module brings
 * Next.js's own listeners for what nothing catches.
 */
export async function clientThatLeaves(site: URL, control: Server): Promise<void> {
  const ended = Promise.withResolvers<undefined>();
  const client = httpRequest(new URL(HELD_REWRITE, site));
  client.once('error', () => {
    // The connection the check closes itself.
  });
  const held = ({ url }: IncomingMessage, response: ServerResponse): void => {
    if (url !== HELD_REWRITE) return;
    response.once('close', () => {
      ended.resolve(undefined);
    });
    client.destroy();
  };
  control.on('request', held);
  const late = sleep(REQUEST_MS, 'late', { ref: false });
  try {
    client.end();
    const how = await Promise.race([ended.promise, late]);
    assert.equal(how, undefined, 'the origin must not be left working for a client that has gone');
  } finally {
    control.off('request', held);
  }
  await (await ask(site, '/native.txt', 'GET')).body?.cancel();
}
