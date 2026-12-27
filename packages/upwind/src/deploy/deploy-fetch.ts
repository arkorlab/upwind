import { once } from 'node:events';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { buffer } from 'node:stream/consumers';

/**
 * `fetch`, for what a deploy sends with a credential of its own, to Cloudflare's API and to the
 * deploy agent: over HTTP/1.1, by `node:https`, each request on a connection it shares with no other
 * meanwhile. What carries none is `fetch`'s own: the site being asked whether it answers, where a
 * redirect may have to be followed, and an answer may never end.
 *
 * A deploy sends megabytes, over whatever its machine is connected by: a line that may be slow, or be
 * gone for a moment as a laptop changes networks. `fetch` does not get a deploy past that:
 *
 * - Since Node.js 26 it speaks HTTP/2 where the server does, as Cloudflare does, and all that is asked
 *   of a host goes over one connection. One that goes dead without a word fails what is asked after it
 *   as well, each attempt to make a request again among them, for as long as nothing notices. Over
 *   HTTP/1.1, the next attempt has a connection of its own.
 * - It gives a request up once its answer has taken five minutes, whether what it sends is slow or has
 *   stopped.
 * - It says that a request failed, and not whether the server can have had all of it. A write that may
 *   have been made is not made again, and keeps the project locked until someone unlocks it by hand
 *   (`project-lock.ts`).
 *
 * Here a connection is given up once none of a request has moved over it for a while, however long the
 * whole takes. Where that, or any other failure, comes before the connection has taken all of the
 * request, its server cannot act on it: it is short of the end of the headers, or of what
 * `content-length` says there is. That is an `UndeliveredError`: the request was not made, and is
 * made again whatever it does (`delivered`). A failure after that is thrown as it is, and says nothing
 * of what the server did.
 */

/** How long a connection may take none of a request, being opened included. */
const SENDING_MS = 60_000;
/**
 * How long the answer to all of a request may take: longer than the 125 s after which Cloudflare's
 * own proxy answers for a server that has not
 * (https://developers.cloudflare.com/fundamentals/reference/connection-limits/).
 */
const ANSWERING_MS = 150_000;
/** How much of a request a connection is given at a time, and so how closely it is known what it took. */
const PART_BYTES = 65_536;
/** How long a request that is not delivered is made again, and how often: a network can be gone so long. */
export const GONE_MS = 120_000;
export const AGAIN_MS = 2000;
/** How many attempts it has at least: a large one can be under way for minutes before it breaks off. */
const LEAST_ATTEMPTS = 5;

const MS_PER_SECOND = 1000;
const BYTES_PER_MB = 1_000_000;

export interface DeployFetchOptions {
  readonly sendingMs?: number | undefined;
  readonly answeringMs?: number | undefined;
}

/** A request its server cannot have had all of, so nothing of it was done, or will be. */
export class UndeliveredError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'UndeliveredError';
  }
}

/** How far a request got, in words: `the connection to example.com broke off after 1.2 of 3.4 MB`. */
function stoppedAt(host: string, sent: number, whole: number): string {
  const [some = '', all = ''] = [sent, whole].map((bytes) => (bytes / BYTES_PER_MB).toFixed(1));
  return sent === 0
    ? `${host} could not be reached`
    : `the connection to ${host} broke off after ${some} of ${all} MB`;
}

/** Why a connection failed; one tried at several addresses says it of each, and nothing itself. */
function reasonOf(error: unknown): string {
  if (error instanceof AggregateError) {
    return error.errors.map((each) => reasonOf(each)).join('; ');
  }
  return error instanceof Error ? error.message : String(error);
}

/** What a server answered, all of it read. */
async function answerOf(message: IncomingMessage): Promise<Response> {
  const bytes = await buffer(message);
  const { statusCode: status = 0, statusMessage: statusText = '' } = message;
  const headers = new Headers();
  for (const [name, values = []] of Object.entries(message.headersDistinct)) {
    for (const value of values) headers.append(name, value);
  }
  // An answer that may not have a body, a 204 say, is refused an empty one.
  const body = bytes.length === 0 ? null : new Uint8Array(bytes);
  return new Response(body, { status, statusText, headers });
}

/** A request as it is sent: whole, in memory, so that it is known how much of it has gone. */
interface Outgoing {
  readonly url: URL;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  readonly signal: AbortSignal;
}

async function outgoingOf(request: Request): Promise<Outgoing> {
  const body = new Uint8Array(await request.arrayBuffer());
  return {
    url: new URL(request.url),
    method: request.method,
    headers: {
      accept: '*/*',
      'user-agent': 'node',
      ...Object.fromEntries(request.headers),
      ...(request.body !== null && { 'content-length': String(body.length) }),
    },
    body,
    signal: request.signal,
  };
}

async function exchange(
  { url, method, headers, body, signal }: Outgoing,
  { sendingMs, answeringMs }: { readonly sendingMs: number; readonly answeringMs: number },
): Promise<Response> {
  const { request: open } = url.protocol === 'https:' ? https : http;
  const request = open(url, { method, headers, signal, timeout: sendingMs });
  /** How much of the body the connection has taken, and whether it has taken all there is to send. */
  const taken = { bytes: 0, all: false };
  const giveNext = (): void => {
    const part = body.subarray(taken.bytes, taken.bytes + PART_BYTES);
    if (taken.bytes + part.length < body.length) {
      request.write(part, (error) => {
        if (error) return;
        taken.bytes += part.length;
        giveNext();
      });
      return;
    }
    request.end(part, () => {
      taken.all = true;
      request.setTimeout(answeringMs);
    });
  };
  request.on('timeout', () => {
    const [what, ms] = taken.all
      ? ['there was no answer', answeringMs]
      : ['nothing could be sent', sendingMs];
    request.destroy(new Error(`${what} for ${String(ms / MS_PER_SECOND)} s`));
  });
  request.on('error', () => {
    // Told by what is awaited below; after that, by nobody.
  });
  giveNext();
  try {
    const [message] = (await once(request, 'response')) as [IncomingMessage];
    return await answerOf(message);
  } catch (error) {
    const cause: unknown = signal.aborted ? signal.reason : error;
    if (taken.all) throw cause;
    const where = stoppedAt(url.host, taken.bytes, body.length);
    throw new UndeliveredError(`${where}: ${reasonOf(cause)}`, { cause });
  } finally {
    // Answered before it was all there, as one that is refused can be: the rest is not sent.
    if (!taken.all) request.destroy();
  }
}

/** A `fetch` that sends as this module says. */
export function createDeployFetch(options: DeployFetchOptions = {}): typeof fetch {
  const { sendingMs = SENDING_MS, answeringMs = ANSWERING_MS } = options;
  return async (input, init) => {
    const request = new Request(input, init);
    return request.headers.has('authorization')
      ? exchange(await outgoingOf(request), { sendingMs, answeringMs })
      : fetch(request);
  };
}

export const deployFetch = createDeployFetch();

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** What the wait for a network goes by; the process's own clock where not given. */
export interface Patience {
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * What a request came to once it was delivered: `attempt`, made again while it is not, for as long as
 * a network may be gone and a few times at least. Said on the way, as whoever waits is waiting for that.
 */
export async function delivered(
  attempt: () => Promise<Response>,
  { sleep = waitFor, now = Date.now }: Patience = {},
): Promise<Response> {
  let since: number | undefined;
  let said: string | undefined;
  for (let made = 1; ; made += 1) {
    try {
      return await attempt();
    } catch (error) {
      since ??= now();
      const enough = made >= LEAST_ATTEMPTS && now() - since >= GONE_MS;
      if (enough || !(error instanceof UndeliveredError)) throw error;
      if (error.message !== said) console.warn(`upwind: ${error.message}; trying again`);
      said = error.message;
      await sleep(AGAIN_MS);
    }
  }
}
