import type { Budget } from './budget.ts';

/**
 * Cloudflare's API, asked with the token: by the relay on behalf of the CLIs, and by the jobs that
 * look at the account before a run and clean it up after one.
 *
 * Nothing here is imported from a package, this repository's own included. What holds the token is
 * this directory and Node.js, so an install that went wrong has nothing to do with it.
 */

export const API_BASE_URL = 'https://api.cloudflare.com/client/v4';

/** How long one request may take, answer included: an upload can be tens of megabytes. */
const REQUEST_MS = 600_000;
const MAX_ATTEMPTS = 4;
const SECOND_MS = 1000;
/** What a refusal without a `retry-after` waits: as long as Cloudflare says one lasts. */
const REFUSED_MS = 300_000;
const TOO_MANY_REQUESTS = 429;
const NOT_FOUND = 404;
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
/** What a token without a permission is answered with. */
const REFUSALS: ReadonlySet<number> = new Set([FORBIDDEN, UNAUTHORIZED]);

export interface Asking {
  readonly query?: URLSearchParams | undefined;
  readonly body?: BodyInit | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** What is sent for authorization in place of the token: an upload session's own. */
  readonly authorization?: string | undefined;
  /** The application the request is made for, whose share of the budget it comes out of. */
  readonly app?: string | undefined;
}

export type Ask = (method: string, path: string, asking?: Asking) => Promise<Response>;

/** What a job asked of the API, counted for its report. */
export interface Tally {
  requests: number;
  /** Requests Cloudflare put off (429). */
  throttled: number;
  /** Requests the token was refused (401, 403): a permission it lacks. */
  forbidden: string[];
}

export function emptyTally(): Tally {
  return { requests: 0, throttled: 0, forbidden: [] };
}

export interface AskOptions {
  readonly token: string;
  readonly budget: Budget;
  readonly tally: Tally;
  readonly base?: string | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly log?: ((line: string) => void) | undefined;
}

/** A path as a log may show it: no account, no zone, no id, and none of what a query held. */
export function shown(path: string): string {
  return path
    .replace(/^\/accounts\/[^/]+/u, '')
    .replace(/^\/zones\/[^/]+/u, '/zone')
    .replaceAll(/\/[\da-f]{32}(?=\/|$)/gu, '/:id')
    .replace(/\/objects\/.+/u, '/objects/:key');
}

function retryAfter(response: Response): number {
  const seconds = Number(response.headers.get('retry-after') ?? '');
  return Number.isFinite(seconds) && seconds > 0 ? seconds * SECOND_MS : REFUSED_MS;
}

/**
 * What asks the API, holding the token to itself: every attempt waits for its place in the budget,
 * and one Cloudflare put off is made again after as long as it said. That is always safe — a refused
 * request did nothing — and nothing else is made again here: whoever asked knows whether it may be.
 */
export function asker(options: AskOptions): Ask {
  const base = options.base ?? API_BASE_URL;
  const send = options.fetch ?? fetch;
  const { budget, tally, token } = options;
  return async (method, path, asking = {}) => {
    const query = asking.query?.toString() ?? '';
    const url = `${base}${path}${query === '' ? '' : '?'}${query}`;
    for (let attempt = 1; ; attempt += 1) {
      await budget.take(asking.app);
      tally.requests += 1;
      const response = await send(url, {
        method,
        headers: {
          ...asking.headers,
          authorization: asking.authorization ?? `Bearer ${token}`,
        },
        body: asking.body ?? null,
        // A redirect is not the API's to give, and following one could take the token elsewhere.
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_MS),
      });
      options.log?.(`${method} ${shown(path)} ${String(response.status)}`);
      if (response.status === TOO_MANY_REQUESTS) {
        tally.throttled += 1;
        budget.pause(retryAfter(response));
        if (attempt < MAX_ATTEMPTS) {
          await response.body?.cancel();
          continue;
        }
      }
      if (REFUSALS.has(response.status) && asking.authorization === undefined) {
        tally.forbidden.push(`${method} ${shown(path)}`);
      }
      return response;
    }
  };
}

/** A request the API refused, with the codes it gave. */
export class RefusedError extends Error {
  readonly status: number;
  readonly codes: readonly number[];

  constructor(
    message: string,
    options: ErrorOptions & { readonly status: number; readonly codes: readonly number[] },
  ) {
    super(message, options);
    this.name = 'RefusedError';
    this.status = options.status;
    this.codes = options.codes;
  }
}

interface Envelope {
  readonly success?: unknown;
  readonly result?: unknown;
  readonly errors?: unknown;
  readonly result_info?: { readonly cursor?: unknown; readonly total_pages?: unknown };
}

function codesOf(errors: unknown): number[] {
  return Array.isArray(errors)
    ? errors.flatMap((error: unknown) => {
        const code =
          typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
        return typeof code === 'number' ? [code] : [];
      })
    : [];
}

async function envelopeOf(ask: Ask, method: string, path: string, asking?: Asking) {
  const response = await ask(method, path, asking);
  let envelope: Envelope = {};
  try {
    envelope = (await response.json()) as Envelope;
  } catch {
    // Judged by its status below: an answer that is not JSON is not a success of the API's.
  }
  if (!response.ok || envelope.success !== true) {
    const codes = codesOf(envelope.errors);
    // The codes and not the messages: a message can quote what was asked, and a log may be public.
    const said = codes.length === 0 ? '' : ` (${codes.join(', ')})`;
    throw new RefusedError(
      `Cloudflare answered ${method} ${shown(path)} with ${String(response.status)}${said}`,
      { status: response.status, codes },
    );
  }
  return envelope;
}

/** A request, and the `result` of the envelope it is answered in. */
export async function resultOf<T>(
  ask: Ask,
  method: string,
  path: string,
  asking?: Asking,
): Promise<T> {
  return (await envelopeOf(ask, method, path, asking)).result as T;
}

/** A JSON body, as a request carries one. */
export function json(value: unknown): Pick<Asking, 'body' | 'headers'> {
  return { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } };
}

/** A deletion that is as done where there is nothing to delete. */
export async function gone(ask: Ask, path: string, asking?: Asking): Promise<void> {
  try {
    await envelopeOf(ask, 'DELETE', path, asking);
  } catch (error) {
    if (!(error instanceof RefusedError && error.status === NOT_FOUND)) {
      throw error;
    }
  }
}

const PER_PAGE = 100;
/** More pages than any list here has: a list that never ends is an API that ignores the page. */
const MAX_PAGES = 200;

/** Every item of a list the API pages by number. */
export async function everyPage<T>(ask: Ask, path: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE) });
    const envelope = await envelopeOf(ask, 'GET', path, { query });
    const found = envelope.result as T[];
    items.push(...found);
    const pages = envelope.result_info?.total_pages;
    if (typeof pages === 'number' ? page >= pages : found.length < PER_PAGE) {
      return items;
    }
  }
  throw new Error(`${shown(path)} did not end within ${String(MAX_PAGES)} pages`);
}

/** Every bucket of an account, which are listed by cursor. */
export async function everyBucket(ask: Ask, account: string): Promise<{ readonly name: string }[]> {
  const buckets: { readonly name: string }[] = [];
  let cursor: string | undefined;
  do {
    const query = new URLSearchParams({
      per_page: String(PER_PAGE),
      ...(cursor !== undefined && { cursor }),
    });
    const envelope = await envelopeOf(ask, 'GET', `${account}/r2/buckets`, { query });
    const { buckets: found = [] } = envelope.result as {
      readonly buckets?: { readonly name: string }[];
    };
    buckets.push(...found);
    const next = envelope.result_info?.cursor;
    cursor = typeof next === 'string' && next !== '' ? next : undefined;
  } while (cursor !== undefined);
  return buckets;
}
