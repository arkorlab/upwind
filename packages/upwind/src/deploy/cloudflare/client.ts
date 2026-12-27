import { carriedByHeader } from '../credentials.ts';
import { announcer, delivered, deployFetch, UndeliveredError } from '../deploy-fetch.ts';

/**
 * Cloudflare's API, as a deploy calls it: requests to `api.cloudflare.com/client/v4`, a token in a
 * header, and the envelope every answer comes in.
 *
 * Called directly rather than through a CLI of Cloudflare's: neither wrangler, which is to be
 * replaced, nor `cf`, which is in beta and changing, is something a deploy should be pinned to. What
 * a deploy does is a dozen of the API's operations, and those are the API's to keep stable.
 *
 * Every answer but an object's bytes is the envelope: `success`, `errors` (each with a `code` and a
 * `message`), and the `result`. A failure keeps all of it, so a message can say what Cloudflare
 * said rather than what status it chose. A request Cloudflare asks to be made again — 429, or a 5xx
 * — is made again, after the `Retry-After` it gave or a growing wait, when making it twice cannot do
 * twice what once would: every read, and a write that names what it writes. A `POST` that creates
 * is made once unless the caller says it may be repeated. Whatever a request does, it is made again
 * where Cloudflare cannot have had all of it (`delivered`).
 */

/** Where the API is; a test points a client somewhere else. */
export const API_BASE_URL = 'https://api.cloudflare.com/client/v4';

/** How long a read may take, answer included. */
export const READ_TIMEOUT_MS = 10_000;
/** How long a write may: one given up on too soon may have been made, and nothing says so. */
export const WRITE_TIMEOUT_MS = 60_000;
/**
 * How long an upload may — an hour: a Function can be tens of megabytes, and a connection slow. One
 * that has stopped is given up long before (`deploy-fetch.ts`).
 */
export const UPLOAD_TIMEOUT_MS = 3_600_000;

const MAX_ATTEMPTS = 5;
const FIRST_WAIT_MS = 1000;
const MAX_WAIT_MS = 30_000;
/** How far a wait is moved either way, so that runs started together do not retry together. */
const JITTER = 0.2;

const SECOND_MS = 1000;

const TOO_MANY_REQUESTS = 429;
const SERVER_ERROR = 500;
const NOT_FOUND = 404;

/** One of the reasons Cloudflare gives for refusing a request. */
export interface ApiMessage {
  readonly code: number;
  readonly message: string;
}

/** A request Cloudflare refused, or answered with something other than what it says it answers. */
export class CloudflareApiError extends Error {
  readonly status: number;
  readonly codes: readonly number[];
  /** Whether an attempt before the last may have been made, for all that the last was refused. */
  readonly unsettled: boolean;

  constructor(
    message: string,
    options: ErrorOptions & {
      readonly status: number;
      readonly codes: readonly number[];
      readonly unsettled?: boolean | undefined;
    },
  ) {
    super(message, options);
    this.name = 'CloudflareApiError';
    this.status = options.status;
    this.codes = options.codes;
    this.unsettled = options.unsettled ?? false;
  }

  /** Whether Cloudflare said the thing asked about is not there. */
  get notFound(): boolean {
    return this.status === NOT_FOUND;
  }
}

/** The page a listed answer was, as Cloudflare numbers it. */
export interface ResultInfo {
  readonly page?: number | undefined;
  readonly per_page?: number | undefined;
  readonly total_pages?: number | undefined;
  readonly count?: number | undefined;
  readonly total_count?: number | undefined;
  readonly cursor?: string | undefined;
}

export interface Answer<T> {
  readonly result: T;
  readonly resultInfo: ResultInfo | undefined;
}

export interface RequestOptions {
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>> | undefined;
  /** JSON, a form, or bytes. */
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly timeoutMs?: number | undefined;
  /** Whether making the request twice does no more than making it once; only reads are, unless said. */
  readonly repeatable?: boolean | undefined;
  /**
   * Whether what it writes is one deployment's alone, as a Function is. Then it is as repeatable under
   * the project's lock (`project-lock.ts`), where no other write is.
   */
  readonly staged?: boolean | undefined;
  /**
   * Whether it takes a key away: made even after a write whose outcome is unknown, where a project's
   * lock lets no other write be (`project-lock.ts`).
   */
  readonly revokes?: boolean | undefined;
}

export interface CloudflareClientOptions {
  /** The token, or what gives one before each attempt: a login's is renewed as it expires. */
  readonly apiToken: string | (() => Promise<string>);
  readonly fetch?: typeof fetch | undefined;
  readonly baseUrl?: string | undefined;
  /** What a retry waits with; a test makes it instant. */
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
  readonly random?: (() => number) | undefined;
}

export interface CloudflareClient {
  /** A request whose answer is the envelope, and its `result`. */
  request<T>(method: string, path: string, options?: RequestOptions): Promise<Answer<T>>;
  /** A request whose answer is not the envelope — an object's bytes — or nothing where it is absent. */
  raw(method: string, path: string, options?: RequestOptions): Promise<Response | undefined>;
}

interface Envelope {
  readonly success?: boolean;
  readonly errors?: readonly ApiMessage[];
  readonly result?: unknown;
  readonly result_info?: ResultInfo;
}

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The URL of a path, with its query, each value given only where it is set. */
function urlOf(base: string, path: string, query: RequestOptions['query']): string {
  const url = new URL(`${base}${path}`);
  if (query !== undefined) {
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(name, String(value));
      }
    }
  }
  return url.href;
}

/** A body as `fetch` takes it, and the content type it is: JSON for anything that is not already a body. */
function bodyOf(body: unknown): {
  readonly body: BodyInit | undefined;
  readonly type: string | undefined;
} {
  if (body === undefined) {
    return { body: undefined, type: undefined };
  }
  if (
    typeof body === 'string' ||
    body instanceof FormData ||
    body instanceof Uint8Array ||
    body instanceof ArrayBuffer ||
    body instanceof Blob
  ) {
    // A form says its own boundary; bytes and text say nothing and are sent as they are.
    return { body: body as BodyInit, type: undefined };
  }
  return { body: JSON.stringify(body), type: 'application/json' };
}

/** How long Cloudflare asked to be left alone, in milliseconds, if it said. */
function retryAfter(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  if (header === null) {
    return undefined;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * SECOND_MS;
  }
  const at = Date.parse(header);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describe(
  method: string,
  path: string,
  status: number,
  errors: readonly ApiMessage[],
): string {
  const said = errors.map((error) => `${error.message} (${error.code})`).join('; ');
  const answered = `Cloudflare answered ${method} ${path} with ${status}`;
  return said === '' ? answered : `${answered}: ${said}`;
}

/**
 * What a request came to that ended with no answer: not made where Cloudflare never had all of it
 * (`UndeliveredError`), unless an attempt before that one may have been (`unsettled`).
 */
function unanswered(what: string, error: unknown, unsettled: boolean): Error {
  const why = `${what} failed: ${messageOf(error)}`;
  return !unsettled && error instanceof UndeliveredError
    ? new UndeliveredError(why, { cause: error })
    : new CloudflareApiError(why, { cause: error, status: 0, codes: [] });
}

async function envelopeOf(response: Response): Promise<Envelope | undefined> {
  try {
    const parsed: unknown = await response.json();
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The token, refused where no header can carry it: by a message without it, which `fetch`'s is not. */
function sendable(token: string): string {
  if (!carriedByHeader(token)) {
    throw new Error('the token holds a character no header can carry');
  }
  return token;
}

export function createCloudflareClient(options: CloudflareClientOptions): CloudflareClient {
  const base = options.baseUrl ?? API_BASE_URL;
  const send = options.fetch ?? deployFetch;
  const sleep = options.sleep ?? waitFor;
  const random = options.random ?? Math.random;
  const { apiToken, now } = options;
  const patience = { sleep, now, again: announcer(now) };

  /**
   * The token for an attempt about to be made. One that cannot be had leaves that attempt undelivered,
   * to be made again like any other: a login is renewed over the network that may be gone, and read
   * anew each time, as another run of its CLI or a new login leaves it (`login.ts`).
   */
  async function tokenNow(): Promise<string> {
    try {
      return sendable(typeof apiToken === 'string' ? apiToken : await apiToken());
    } catch (error) {
      throw new UndeliveredError(messageOf(error), { cause: error });
    }
  }

  /**
   * How long to wait before the next attempt: as long as Cloudflare asked, and a little longer, or a
   * wait of its own that grows, a little either way. Never less than it asked: an attempt made
   * sooner is refused for the same reason, and spends one of the few there are.
   */
  function waitBefore(attempt: number, response: Response | undefined): number {
    const asked = response === undefined ? undefined : retryAfter(response);
    if (asked !== undefined) {
      return Math.round(asked * (1 + random() * JITTER));
    }
    const grown = Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (attempt - 1));
    return Math.round(grown * (1 + (random() * 2 - 1) * JITTER));
  }

  /**
   * The request, made again as long as Cloudflare asks and it may be: its last answer, and whether an
   * attempt before that one may have been made.
   */
  async function exchange(
    method: string,
    path: string,
    request: RequestOptions,
  ): Promise<{ readonly response: Response; readonly unsettled: boolean }> {
    const url = urlOf(base, path, request.query);
    const { body, type } = bodyOf(request.body);
    const reads = method === 'GET' || method === 'HEAD';
    const repeatable = request.repeatable ?? reads;
    const timeoutMs = request.timeoutMs ?? (reads ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
    const sendOnce = async (): Promise<Response> => {
      const headers = new Headers(request.headers);
      headers.set('authorization', `Bearer ${await tokenNow()}`);
      if (type !== undefined) {
        headers.set('content-type', type);
      }
      const signal = AbortSignal.timeout(timeoutMs);
      return send(url, { method, headers, body: body ?? null, signal });
    };
    // Whether an attempt may have been made for all that is known: it got no answer, or a 5xx.
    let unsettled = false;
    for (let attempt = 1; ; attempt += 1) {
      let response: Response;
      try {
        response = await delivered(sendOnce, patience);
      } catch (error) {
        const failure = unanswered(`${method} ${path}`, error, unsettled);
        // One that failed on the way, or passed its deadline, is made again where it may be; one that
        // was not delivered has been already, for as long as it is worth.
        if (!repeatable || attempt >= MAX_ATTEMPTS || error instanceof UndeliveredError) {
          throw failure;
        }
        unsettled = true;
        patience.again(failure.message);
        await sleep(waitBefore(attempt, undefined));
        continue;
      }
      const failed = response.status >= SERVER_ERROR;
      const again = failed || response.status === TOO_MANY_REQUESTS;
      if (repeatable && again && attempt < MAX_ATTEMPTS) {
        // Read and dropped: an answer left unread holds its connection.
        await response.body?.cancel();
        unsettled ||= failed;
        await sleep(waitBefore(attempt, response));
        continue;
      }
      return { response, unsettled };
    }
  }

  return {
    async request<T>(
      method: string,
      path: string,
      request: RequestOptions = {},
    ): Promise<Answer<T>> {
      const { response, unsettled } = await exchange(method, path, request);
      const envelope = await envelopeOf(response);
      const errors = envelope?.errors ?? [];
      if (!response.ok || envelope?.success !== true) {
        throw new CloudflareApiError(describe(method, path, response.status, errors), {
          status: response.status,
          codes: errors.map((error) => error.code),
          unsettled,
        });
      }
      return { result: envelope.result as T, resultInfo: envelope.result_info };
    },
    async raw(
      method: string,
      path: string,
      request: RequestOptions = {},
    ): Promise<Response | undefined> {
      const { response, unsettled } = await exchange(method, path, request);
      // Nothing to read is an answer; nothing to write to is not, and is thrown like any refusal.
      if (response.status === NOT_FOUND && (method === 'GET' || method === 'HEAD')) {
        await response.body?.cancel();
        return undefined;
      }
      if (!response.ok) {
        const envelope = await envelopeOf(response);
        const errors = envelope?.errors ?? [];
        throw new CloudflareApiError(describe(method, path, response.status, errors), {
          status: response.status,
          codes: errors.map((error) => error.code),
          unsettled,
        });
      }
      return response;
    },
  };
}

/**
 * More pages than any list here has: a list that never ends is an API that ignores the page it is
 * asked for.
 */
const MAX_PAGES = 200;

/**
 * Whether a page of a list is its last: by how many pages there are, where the answer says, and
 * otherwise by its not being full. How many fill one is the answer's to say too: where Cloudflare
 * gives fewer to a page than it was asked for, one of those has more after it.
 */
export function isLastPage(
  { page, given, asked }: { readonly page: number; readonly given: number; readonly asked: number },
  info: ResultInfo | undefined,
): boolean {
  if (given === 0) {
    return true;
  }
  const pages = info?.total_pages ?? 0;
  return pages > 0 ? page >= pages : given < (info?.per_page ?? asked);
}

/** Every item of a listed answer, page by page, as Cloudflare numbers pages. */
export async function listPages<T>(
  client: CloudflareClient,
  path: string,
  options: { readonly perPage: number; readonly query?: RequestOptions['query'] },
): Promise<T[]> {
  const items: T[] = [];
  const asked = options.perPage;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const answer = await client.request<T[]>('GET', path, {
      query: { ...options.query, page, per_page: asked },
    });
    items.push(...answer.result);
    if (isLastPage({ page, given: answer.result.length, asked }, answer.resultInfo)) {
      return items;
    }
  }
  throw new Error(`Cloudflare's list of ${path} did not end within ${String(MAX_PAGES)} pages`);
}

/** `undefined` where Cloudflare says what was asked about is not there, and the answer otherwise. */
export async function unlessMissing<T>(asking: Promise<T>): Promise<T | undefined> {
  try {
    return await asking;
  } catch (error) {
    if (error instanceof CloudflareApiError && error.notFound) {
      return undefined;
    }
    throw error;
  }
}
