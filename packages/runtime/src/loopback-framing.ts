import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';

const CONTENT_LENGTH = 'content-length';
const CONTENT_DISPOSITION = 'content-disposition';

/** What a header's value can hold beside ASCII: Node.js takes no character past a byte's. */
export const OUTSIDE_ASCII = /[\u{80}-\u{FF}]/u;

/**
 * How much of a message's headers a loopback connection takes: all of them. Node's client fails a
 * call whose answer has more than 16 KiB, five cookies of the longest a browser keeps, though its
 * server sends any amount. Both ends are this process's, which holds the headers in memory already.
 */
export const LOOPBACK_HEADER_BYTES = Number.MAX_SAFE_INTEGER;

function isLength(name: unknown): boolean {
  return typeof name === 'string' && name.toLowerCase() === CONTENT_LENGTH;
}

/**
 * Headers as an array, without a length: `[[name, value], …]` or flat `[name, value, …]`, the two
 * forms `writeHead` takes (Sentry, upwind#450).
 */
function lengthlessPairs(headers: readonly unknown[]): unknown[] {
  if (Array.isArray(headers[0])) {
    return headers.filter((pair) => !(Array.isArray(pair) && isLength(pair[0])));
  }
  const kept: unknown[] = [];
  for (let index = 0; index + 1 < headers.length; index += 2) {
    if (isLength(headers[index])) continue;
    kept.push(headers[index], headers[index + 1]);
  }
  return kept;
}

/** Headers by name, as `writeHead` takes them, without a length. */
function lengthlessFields(headers: OutgoingHttpHeaders): OutgoingHttpHeaders {
  const kept: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() !== CONTENT_LENGTH) kept[name] = value;
  }
  return kept;
}

/**
 * Node frames a loopback answer's body itself, by what the handler writes, never by the length the
 * handler names. A `Content-Length` it names that is not the body's — a fetched answer Next.js
 * before 16.4.5 forwards decoded under the encoded length (GHSA-pc58-hwjq-p385) — would end the
 * answer early on a connection kept for the next request, which would then read the rest as its own.
 * An answer whose handler named no length keeps the one Node counts for a body `end` is given
 * whole; one that named a length is chunked. An answer to `HEAD` keeps its length, which is the
 * `GET` body's and frames nothing.
 */
export function ownFraming(method: string | undefined, res: ServerResponse): void {
  if (method === 'HEAD') return;
  const writeHead = res.writeHead.bind(res) as (status: number, ...rest: unknown[]) => unknown;
  const framed = ((status: number, ...rest: unknown[]) => {
    // Only where it is there: a removed length is one Node does not count again either.
    if (res.hasHeader(CONTENT_LENGTH)) res.removeHeader(CONTENT_LENGTH);
    const last = rest.at(-1);
    if (Array.isArray(last)) rest[rest.length - 1] = lengthlessPairs(last);
    else if (typeof last === 'object' && last !== null)
      rest[rest.length - 1] = lengthlessFields(last as OutgoingHttpHeaders);
    return writeHead(status, ...rest);
  }) as typeof res.writeHead;
  res.writeHead = framed;
  // Node's `writeHeader` is the same method under its old name, and goes past an own `writeHead`
  // (CodeRabbit, upwind#450). Node's types no longer name it.
  Reflect.set(res, 'writeHeader', framed);
}

/**
 * A `Content-Disposition` outside ASCII goes out as the handler gave it. Node's server, and workerd's
 * after it, makes `caf\uFFFD.txt` of `café.txt` where the body's length is known as the headers are
 * written (nodejs/node#46528), as an `end` given the whole body makes it. Under `next start` its
 * compression writes the headers ahead of any body, and so does this, for such a value alone, whose
 * answer then goes out without a length.
 */
export function dispositionAsGiven(res: ServerResponse): void {
  const end = res.end.bind(res) as (...given: unknown[]) => ServerResponse;
  res.end = ((...given: unknown[]) => {
    const disposition = String(res.getHeader(CONTENT_DISPOSITION) ?? '');
    if (!res.headersSent && OUTSIDE_ASCII.test(disposition)) res.writeHead(res.statusCode);
    return end(...given);
  }) as typeof res.end;
}
