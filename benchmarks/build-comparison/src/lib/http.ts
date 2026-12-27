/**
 * One HTTP request, read as it arrives.
 *
 * A probe has to tell a response that ended from one that was cut off, and a document whose shell
 * came first from one that was held back until everything was ready. `fetch` hides both: it does
 * not say when a chunk arrived, and a truncated body is an exception with no body. So this reads
 * the socket through `node:http`, timestamps every chunk, and reports how the message ended rather
 * than throwing.
 */
import http from 'node:http';
import { performance } from 'node:perf_hooks';

export interface RequestOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** The whole exchange, from connect to the last byte. */
  readonly timeoutMs?: number;
  /** Strings to look for in the body; the time each first appeared is reported. */
  readonly markers?: readonly string[];
  /** Stop reading as soon as the text received so far satisfies this, rather than at the end. */
  readonly stopWhen?: (text: string) => boolean;
}

export interface HttpResult {
  readonly url: string;
  readonly method: string;
  readonly status: number | undefined;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
  readonly text: string;
  /** Milliseconds from the start of the request. */
  readonly headersAtMs: number | undefined;
  readonly firstByteAtMs: number | undefined;
  readonly endAtMs: number;
  /** The message was framed to its end: the last chunk, or every byte `content-length` promised. */
  readonly complete: boolean;
  /** This side stopped reading on purpose, having seen what it was waiting for. */
  readonly stoppedEarly: boolean;
  readonly timedOut: boolean;
  readonly error: string | undefined;
  readonly chunkCount: number;
  readonly markerAtMs: Readonly<Record<string, number>>;
}

const DEFAULT_TIMEOUT_MS = 30_000;

const USER_AGENT = 'Mozilla/5.0 (compatible; build-comparison-probe)';

/**
 * What a browser sends when somebody opens a page. A host may answer a navigation differently
 * from a bare request — serve a stored shell to the one and run the application for the other —
 * and it is the navigation a visitor makes, so every page a probe asks for is asked for like this.
 */
export const NAVIGATION: Readonly<Record<string, string>> = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
  'upgrade-insecure-requests': '1',
  'user-agent': USER_AGENT,
};

/** What a browser sends for a script or a stylesheet a page names. */
export const SUBRESOURCE: Readonly<Record<string, string>> = {
  accept: '*/*',
  'sec-fetch-dest': 'script',
  'sec-fetch-mode': 'no-cors',
  'sec-fetch-site': 'same-origin',
  'user-agent': USER_AGENT,
};

/** What a browser sends for an image a page embeds. */
export const IMAGE: Readonly<Record<string, string>> = {
  accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
  'sec-fetch-dest': 'image',
  'sec-fetch-mode': 'no-cors',
  'sec-fetch-site': 'same-origin',
  'user-agent': USER_AGENT,
};

/** What a browser sends for a `fetch()` a page's own script makes. */
export const SAME_ORIGIN_FETCH: Readonly<Record<string, string>> = {
  accept: '*/*',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-origin',
  'user-agent': USER_AGENT,
};

export function request(url: string, options: RequestOptions = {}): Promise<HttpResult> {
  const method = options.method ?? 'GET';
  const markers = options.markers ?? [];
  return new Promise((resolve) => {
    const started = performance.now();
    const since = (): number => performance.now() - started;
    const chunks: Buffer[] = [];
    const decoder = new TextDecoder('utf-8', { fatal: false });
    const markerAtMs: Record<string, number> = {};
    let text = '';
    let status: number | undefined;
    let headers: http.IncomingHttpHeaders = {};
    let headersAtMs: number | undefined;
    let firstByteAtMs: number | undefined;
    let stoppedEarly = false;
    let timedOut = false;
    let settled = false;

    const settle = (complete: boolean, error: string | undefined): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      const body = Buffer.concat(chunks);
      const declared = headers['content-length'];
      const short =
        complete && declared !== undefined && method !== 'HEAD' && Number(declared) !== body.length;
      resolve({
        url,
        method,
        status,
        headers,
        body,
        text: text + decoder.decode(),
        headersAtMs,
        firstByteAtMs,
        endAtMs: since(),
        complete: complete && !short,
        stoppedEarly,
        timedOut,
        error: short
          ? `content-length promised ${declared} bytes and ${body.length} arrived`
          : error,
        chunkCount: chunks.length,
        markerAtMs,
      });
    };

    const outgoing = http.request(
      url,
      {
        method,
        agent: false,
        headers: { 'accept-encoding': 'identity', connection: 'close', ...options.headers },
      },
      (response) => {
        status = response.statusCode;
        headers = response.headers;
        headersAtMs = since();
        response.on('data', (chunk: Buffer) => {
          firstByteAtMs ??= since();
          chunks.push(chunk);
          text += decoder.decode(chunk, { stream: true });
          for (const marker of markers) {
            if (markerAtMs[marker] === undefined && text.includes(marker)) {
              markerAtMs[marker] = since();
            }
          }
          if (options.stopWhen?.(text) === true) {
            stoppedEarly = true;
            settle(false, undefined);
            outgoing.destroy();
          }
        });
        response.on('end', () => {
          settle(response.complete, response.complete ? undefined : 'the response ended early');
        });
        response.on('error', (error) => {
          settle(false, `response error: ${error.message}`);
        });
        response.on('close', () => {
          settle(
            response.complete,
            response.complete ? undefined : 'the connection closed before the response ended',
          );
        });
      },
    );
    const timer = setTimeout(() => {
      timedOut = true;
      settle(false, `no complete response within ${options.timeoutMs ?? DEFAULT_TIMEOUT_MS} ms`);
      outgoing.destroy();
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    outgoing.on('error', (error) => {
      settle(false, `request error: ${error.message}`);
    });
    outgoing.end();
  });
}

/** Why a response is not a usable success, or nothing when it is one. */
export function transportFailure(result: HttpResult, expectedStatus = 200): string | undefined {
  if (result.error !== undefined) {
    return result.error;
  }
  if (result.status !== expectedStatus) {
    return `HTTP ${result.status ?? 'no status'}, expected ${expectedStatus}`;
  }
  if (!result.complete && !result.stoppedEarly) {
    return 'the response did not complete';
  }
  return undefined;
}
