import type { IncomingMessage, OutgoingMessage } from 'node:http';
import { constants, createDeflate, createGzip, type Deflate, type Gzip } from 'node:zlib';

/**
 * The native server compresses what it sends as `next start` does, which runs every answer through
 * the `compression` middleware with its defaults (`server/lib/router-server.js`, Next.js's compiled
 * `compression`), unless `next.config` sets `compress: false`. Its rules, in its order:
 *
 * 1. only a type `compressible` names: `text/*`, `*+json`, `*+xml`, `*+text`, and the other types
 *    `mime-db` marks compressible;
 * 2. never an answer whose `Cache-Control` says `no-transform`;
 * 3. `Vary: Accept-Encoding` on every answer left (whether or not it is then compressed);
 * 4. never one whose `Content-Length` is under 1 KiB — an answer without one, a stream, is
 *    compressed whatever its size;
 * 5. never one already under a `Content-Encoding`;
 * 6. never a `HEAD` answer;
 * 7. under the coding the client's `Accept-Encoding` prefers of `gzip` and `deflate` (`gzip` where
 *    it takes both), with `Content-Length` removed.
 *
 * Where it parts from the middleware, it parts so as not to send what the headers do not say: an
 * answer with no body (`204`, `205`, `304`, or none at all) is sent with none and no coding, and a
 * `206` keeps the bytes its `Content-Range` counts (the middleware compresses the slice).
 */

export type ResponseCoding = 'gzip' | 'deflate';

/** The middleware's `threshold` default (1 KiB). */
const THRESHOLD_BYTES = 1024;
const HTTP_PARTIAL_CONTENT = 206;
/**
 * `compression`'s expression `no-transform` is read by (its lazy `\s*?` matches as `\s*` here),
 * matched in any case: a cache directive's name is case-insensitive (RFC 9111 §5.2), so an answer
 * that says `No-Transform` to keep a secret out of a compressor is never compressed.
 */
const NO_TRANSFORM = /(?:^|,)\s*no-transform\s*(?:,|$)/iu;
/** `compressible`'s: the media type of a `Content-Type`, without parameters. */
const MEDIA_TYPE = /^\s*([^;\s]*)(?:;|\s|$)/u;
/** `compressible`'s fallback for a type `mime-db` says nothing of. */
const COMPRESSIBLE_FALLBACK = /^text\/|\+(?:json|text|xml)$/iu;
/**
 * The types `mime-db` (as Next.js's compiled `compression` carries it) marks compressible that the
 * fallback does not name. It marks none of the types the fallback names incompressible.
 */
const COMPRESSIBLE_TYPES: ReadonlySet<string> = new Set([
  'application/dart',
  'application/ecmascript',
  'application/javascript',
  'application/json',
  'application/postscript',
  'application/raml+yaml',
  'application/rtf',
  'application/tar',
  'application/toml',
  'application/vnd.dart',
  'application/vnd.ms-fontobject',
  'application/vnd.ms-opentype',
  'application/wasm',
  'application/x-httpd-php',
  'application/x-javascript',
  'application/x-ns-proxy-autoconfig',
  'application/x-sh',
  'application/x-tar',
  'application/x-virtualbox-hdd',
  'application/x-virtualbox-ova',
  'application/x-virtualbox-ovf',
  'application/x-virtualbox-vbox',
  'application/x-virtualbox-vdi',
  'application/x-virtualbox-vhd',
  'application/x-virtualbox-vmdk',
  'application/x-www-form-urlencoded',
  'application/xml',
  'application/xml-dtd',
  'font/otf',
  'font/ttf',
  'image/bmp',
  'image/vnd.adobe.photoshop',
  'image/x-icon',
  'image/x-ms-bmp',
  'message/rfc822',
  'model/gltf-binary',
  'x-shader/x-fragment',
  'x-shader/x-vertex',
]);
/** `negotiator`'s reading of one `Accept-Encoding` item. */
const ACCEPTED_CODING = /^\s*([^\s;]+)\s*(?:;(.*))?$/u;

export function compressible(type: string): boolean {
  const media = MEDIA_TYPE.exec(type)?.[1]?.toLowerCase() ?? '';
  return COMPRESSIBLE_TYPES.has(media) || COMPRESSIBLE_FALLBACK.test(media);
}

interface Accepted {
  readonly coding: string;
  readonly q: number;
  /** Its place in the header. */
  readonly order: number;
}

interface Priority {
  readonly q: number;
  /** 1 where the coding is named, 0 where `*` stands for it. */
  readonly specificity: number;
  readonly order: number;
  /** Its place among the codings offered. */
  readonly index: number;
}

/** The first `q` of an item's parameters, as `negotiator` reads it: `parseFloat`, so `NaN` takes none. */
function qualityOf(parameters: string): number {
  for (const parameter of parameters.split(';')) {
    const [name, value = ''] = parameter.trim().split('=', 2);
    if (name === 'q') return Number.parseFloat(value);
  }
  return 1;
}

/** `negotiator`'s `parseAcceptEncoding`: identity, unnamed, is taken at the lowest quality named. */
function acceptedCodings(header: string): Accepted[] {
  const items = header.split(',');
  const accepted: Accepted[] = [];
  let identity = false;
  let lowest = 1;
  for (const [order, item] of items.entries()) {
    const match = ACCEPTED_CODING.exec(item.trim());
    if (match === null) continue;
    const [, coding = '', parameters] = match;
    const q = parameters === undefined ? 1 : qualityOf(parameters);
    accepted.push({ coding, q, order });
    identity ||= coding.toLowerCase() === 'identity' || coding === '*';
    lowest = Math.min(lowest, q || 1);
  }
  if (!identity) accepted.push({ coding: 'identity', q: lowest, order: items.length });
  return accepted;
}

function priorityOf(coding: string, accepted: readonly Accepted[], index: number): Priority {
  let priority: Priority = { q: 0, specificity: 0, order: -1, index };
  for (const item of accepted) {
    let specificity: number;
    if (item.coding.toLowerCase() === coding) specificity = 1;
    else if (item.coding === '*') specificity = 0;
    else continue;
    const candidate = { q: item.q, specificity, order: item.order, index };
    if (
      (priority.specificity - candidate.specificity ||
        priority.q - candidate.q ||
        priority.order - candidate.order) < 0
    )
      priority = candidate;
  }
  return priority;
}

/** `negotiator`'s `encoding(offered)`: the offered coding the header prefers, if it takes any. */
function preferred(accepted: readonly Accepted[], offered: readonly string[]): string | undefined {
  const priorities = offered
    .map((coding, index) => priorityOf(coding, accepted, index))
    .filter((priority) => priority.q > 0)
    .toSorted(
      (a, b) =>
        b.q - a.q || b.specificity - a.specificity || a.order - b.order || a.index - b.index,
    );
  const first = priorities[0];
  return first === undefined ? undefined : offered[first.index];
}

/**
 * The coding `compression` picks for an `Accept-Encoding`: the one of `gzip`, `deflate` and
 * `identity` the client prefers, except that `gzip` wins over a preferred `deflate` wherever the
 * client takes it at all. No header at all takes `identity` alone.
 */
export function negotiatedCoding(header = ''): ResponseCoding | undefined {
  const accepted = acceptedCodings(header);
  let coding = preferred(accepted, ['gzip', 'deflate', 'identity']);
  if (coding === 'deflate' && preferred(accepted, ['gzip']) !== undefined)
    coding = preferred(accepted, ['gzip', 'identity']);
  return coding === 'gzip' || coding === 'deflate' ? coding : undefined;
}

/** The `vary` package's `append`, as `compression` calls it: `*` stays `*`, a name is not repeated. */
function withAcceptEncoding(value: ReturnType<OutgoingMessage['getHeader']>): string {
  const header = Array.isArray(value) ? value.join(', ') : String(value ?? '');
  if (header === '*') return header;
  const names = new Set(
    header
      .toLowerCase()
      .split(',')
      .map((name) => name.trim()),
  );
  if (names.has('*')) return '*';
  if (names.has('accept-encoding')) return header;
  return header === '' ? 'Accept-Encoding' : `${header}, Accept-Encoding`;
}

/**
 * Judges an answer whose headers are set on `res` and not yet sent, as `compression` judges it when
 * they are written, and says so on `res`: `Vary`, and for one it compresses, `Content-Encoding` with
 * no `Content-Length`. `sendsBody` is whether the answer is sent with a body. Returns the coding its
 * body is to be sent under, or `undefined` for one sent as it is.
 */
export function compressAnswer(
  req: Pick<IncomingMessage, 'headers' | 'method'>,
  res: Pick<OutgoingMessage, 'getHeader' | 'removeHeader' | 'setHeader'> & {
    readonly statusCode: number;
  },
  sendsBody: boolean,
): ResponseCoding | undefined {
  const type = res.getHeader('content-type');
  if (type === undefined || !compressible(String(type))) return undefined;
  const cacheControl = res.getHeader('cache-control');
  if (cacheControl !== undefined && NO_TRANSFORM.test(String(cacheControl))) return undefined;
  res.setHeader('vary', withAcceptEncoding(res.getHeader('vary')));
  if (Number(res.getHeader('content-length')) < THRESHOLD_BYTES) return undefined;
  const encoding = res.getHeader('content-encoding');
  if (encoding !== undefined && encoding !== '' && encoding !== 'identity') return undefined;
  if (!sendsBody || req.method === 'HEAD' || res.statusCode === HTTP_PARTIAL_CONTENT)
    return undefined;
  const coding = negotiatedCoding(req.headers['accept-encoding']);
  if (coding === undefined) return undefined;
  res.setHeader('content-encoding', coding);
  res.removeHeader('content-length');
  return coding;
}

/**
 * The stream a body is compressed through. Every chunk is flushed as it is written
 * (`Z_SYNC_FLUSH`): `next start` flushes the middleware's stream after each chunk it writes
 * (`server/pipe-readable.js`), so a streamed shell, an RSC row or an event reaches the client when
 * it is made rather than when the compressor's window fills. Otherwise zlib's defaults, as the
 * middleware's.
 */
export function compressor(coding: ResponseCoding): Gzip | Deflate {
  const options = { flush: constants.Z_SYNC_FLUSH };
  return coding === 'gzip' ? createGzip(options) : createDeflate(options);
}
