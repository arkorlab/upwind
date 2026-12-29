/**
 * A stand-in for a built fixture, with faults that can be switched on.
 *
 * The probes decide whether a build counts. So they are tested the way a build would test them: a
 * server that behaves exactly as the fixtures should passes every probe, and the same server with
 * one thing wrong — a body cut short, a response kept from one visitor and shown to the next, a
 * document held back until all of it is ready, a tag that revalidates nothing — fails the probe
 * for that thing. Nothing here is a framework; it is `node:http` writing the markup the fixtures
 * write.
 */
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';

export type Fault =
  | 'http-500'
  | 'truncated-document'
  | 'document-as-text'
  | 'later-documents-cut'
  | 'static-rendered-on-demand'
  | 'cookie-response-shared'
  | 'cookie-publicly-cacheable'
  | 'og-truncated'
  | 'og-blank'
  | 'og-ignores-title'
  | 'stale-edit-token'
  | 'stale-prerendered-shell'
  | 'missing-asset'
  | 'asset-answered-with-a-page'
  | 'buffered-document'
  | 'shell-rendered-on-demand'
  | 'dynamic-parts-prerendered'
  | 'entries-not-cached'
  | 'revalidation-ignored'
  | 'revalidation-clears-everything'
  | 'expiry-serves-stale-once'
  | 'shell-tag-ignored'
  | 'page-breaks-when-shell-expires';

export interface FakeApp {
  readonly baseUrl: string;
  readonly startedAtMs: number;
  close: () => Promise<void>;
}

interface Entry {
  id: string;
  createdAt: string;
}

const FAST_DELAY_MS = 400;
const SLOW_DELAY_MS = 1600;
const BUILD_AGE_MS = 10_000;
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** A PNG of these chunks between its header and its end, whether or not they make an image. */
export function pngOf(
  { width, height, format }: { width: number; height: number; format: readonly number[] },
  raw: Buffer,
  chunks: readonly (readonly [string, Buffer])[] = [],
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set(format, 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...chunks.map(([type, data]) => chunk(type, data)),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A 1200×630 RGB PNG: black, with one white bar per character of the title, unless `blank`. */
export function drawPng(title: string, blank: boolean): Buffer {
  const rowBytes = OG_WIDTH * 3;
  const raw = Buffer.alloc(OG_HEIGHT * (rowBytes + 1));
  if (!blank) {
    for (const [index, character] of [...title].entries()) {
      const x = (index * 13 + (character.codePointAt(0) ?? 0)) % OG_WIDTH;
      for (let y = 100; y < 500; y += 1) {
        raw.fill(0xff, y * (rowBytes + 1) + 1 + x * 3, y * (rowBytes + 1) + 1 + x * 3 + 3);
      }
    }
  }
  return pngOf({ width: OG_WIDTH, height: OG_HEIGHT, format: [8, 2, 0, 0, 0] }, raw);
}

function entry(createdAtMs: number): Entry {
  return { id: randomUUID(), createdAt: new Date(createdAtMs).toISOString() };
}

function code(name: string, value: Entry): string {
  return `<p><code data-bench="${name}" data-id="${value.id}">${value.createdAt}</code></p>`;
}

const DOCUMENT_END = '<script src="/assets/app.js" async=""></script></body></html>';

export function startFakeApp(
  fixture: 'core' | 'cache-components',
  options: { faults?: readonly Fault[]; editToken?: string } = {},
): Promise<FakeApp> {
  const faults = new Set(options.faults ?? []);
  const token = faults.has('stale-edit-token')
    ? 'bench-edit-from-an-older-build'
    : (options.editToken ?? 'bench-edit-initial');
  const documentType = faults.has('document-as-text') ? 'text/plain' : 'text/html; charset=utf-8';
  const startedAtMs = Date.now();
  const builtAt = new Date(startedAtMs - BUILD_AGE_MS).toISOString();
  let firstCookieResponse: string | undefined;
  let shell = entry(
    faults.has('shell-rendered-on-demand') ? startedAtMs + 1 : startedAtMs - BUILD_AGE_MS,
  );
  let runtime: Entry | undefined;
  /** What a revalidation left for after the next document, and whether the page still renders. */
  let afterNextDocument: (() => void) | undefined;
  let broken = false;
  const prerenderedParts = {
    fast: entry(startedAtMs - BUILD_AGE_MS),
    slow: entry(startedAtMs - BUILD_AGE_MS),
  };

  const head = (title: string): string =>
    `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body>`;
  const editTokenOf = (value: string): string =>
    `<p><code data-bench="edit-token">${value}</code></p>`;
  const editToken = editTokenOf(token);
  let shellToken = faults.has('stale-prerendered-shell')
    ? editTokenOf('bench-edit-from-an-older-build')
    : editToken;
  const counter =
    '<button data-bench="counter" type="button">Clicked <!-- -->0<!-- --> times</button>';

  let documentsSent = 0;
  const sendHtml = (response: http.ServerResponse, html: string, cacheControl?: string): void => {
    documentsSent += 1;
    response.writeHead(200, {
      'content-type': documentType,
      ...(cacheControl === undefined ? {} : { 'cache-control': cacheControl }),
    });
    if (faults.has('truncated-document')) {
      // The headers promise a body; half of it arrives and the connection is dropped.
      response.write(html.slice(0, Math.floor(html.length / 2)), () => {
        response.destroy();
      });
      return;
    }
    if (faults.has('later-documents-cut') && documentsSent > 1) {
      // Everything a probe looks for is there, and the response ends as a whole one does.
      response.end(html.slice(0, html.lastIndexOf('</body>') + 2));
      return;
    }
    response.end(html);
  };

  const corePage = (): string =>
    `${head('core')}<main><h1 data-bench="static-title">Static page</h1><p><time data-bench="static-rendered-at">${
      faults.has('static-rendered-on-demand') ? new Date().toISOString() : builtAt
    }</time></p>${editToken}${counter}</main>${DOCUMENT_END}`;

  const cookiePage = (request: http.IncomingMessage): string => {
    const user = /(?:^|;\s*)bench_user=([^;]*)/u.exec(request.headers.cookie ?? '')?.[1];
    const html = `${head('cookie')}<main><h1 data-bench="cookie-title">Cookie page</h1><p data-bench="cookie-greeting">Hello, ${
      user ?? 'guest'
    }</p><p><time data-bench="cookie-rendered-at">${new Date().toISOString()}</time></p></main>${DOCUMENT_END}`;
    if (faults.has('cookie-response-shared')) {
      firstCookieResponse ??= html;
      return firstCookieResponse;
    }
    return html;
  };

  const streamDocument = (response: http.ServerResponse): void => {
    if (faults.has('entries-not-cached')) {
      shell = entry(startedAtMs - BUILD_AGE_MS);
      runtime = undefined;
    }
    runtime ??= entry(Date.now());
    const parts = faults.has('dynamic-parts-prerendered')
      ? prerenderedParts
      : { fast: entry(Date.now() + FAST_DELAY_MS), slow: entry(Date.now() + SLOW_DELAY_MS) };
    const shellHtml = `${head('cache-components')}<main><h1 data-bench="shell-title">Cache Components</h1>${shellToken}${code(
      'cached-shell',
      shell,
    )}${counter}<p data-bench="fallback-runtime">Loading the runtime entry…</p><p data-bench="fallback-fast">Loading the fast part…</p><p data-bench="fallback-slow">Loading the slow part…</p><p data-bench="shell-end">End of the static shell.</p></main>`;
    const runtimeHtml = `<div hidden="">${code('cached-runtime', runtime)}</div>`;
    const fastHtml = `<div hidden="">${code('dynamic-fast', parts.fast)}</div>`;
    const slowHtml = `<div hidden="">${code('dynamic-slow', parts.slow)}</div>${DOCUMENT_END}`;
    response.writeHead(200, { 'content-type': documentType });
    const replace = afterNextDocument;
    afterNextDocument = undefined;
    replace?.();
    if (faults.has('buffered-document')) {
      setTimeout(() => {
        response.end(shellHtml + runtimeHtml + fastHtml + slowHtml);
      }, SLOW_DELAY_MS);
      return;
    }
    response.write(shellHtml + runtimeHtml);
    if (faults.has('truncated-document')) {
      setTimeout(() => {
        response.destroy();
      }, FAST_DELAY_MS / 2);
      return;
    }
    setTimeout(() => {
      response.write(fastHtml);
    }, FAST_DELAY_MS);
    setTimeout(() => {
      response.end(slowHtml);
    }, SLOW_DELAY_MS);
  };

  const revalidate = (url: URL, response: http.ServerResponse): void => {
    const tag = url.searchParams.get('tag');
    if (tag === null || !['bench-shell', 'bench-runtime', 'bench-unrelated'].includes(tag)) {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'unknown tag', revalidated: false }));
      return;
    }
    const everything = faults.has('revalidation-clears-everything');
    const expires = url.searchParams.get('expire') === 'now';
    const replace = (): void => {
      if ((tag === 'bench-shell' && !faults.has('shell-tag-ignored')) || everything) {
        shell = entry(Date.now());
        shellToken = editToken;
      }
      if (tag === 'bench-runtime' || everything) {
        runtime = entry(Date.now());
      }
    };
    if (faults.has('page-breaks-when-shell-expires') && expires && tag === 'bench-shell') {
      broken = true;
    }
    if (!faults.has('revalidation-ignored')) {
      // An entry that is only stale is served once more, as Next.js serves it.
      if (expires && !faults.has('expiry-serves-stale-once')) {
        replace();
      } else {
        afterNextDocument = replace;
      }
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ revalidated: true, tag }));
  };

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fake');
    if ((faults.has('http-500') || broken) && url.pathname !== '/assets/app.js') {
      response.writeHead(500, { 'content-type': 'text/plain' });
      response.end('Internal Server Error');
      return;
    }
    if (url.pathname === '/assets/app.js') {
      if (faults.has('missing-asset')) {
        response.writeHead(404, { 'content-type': 'text/plain' });
        response.end('not found');
        return;
      }
      if (faults.has('asset-answered-with-a-page')) {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><title>Not found</title>');
        return;
      }
      response.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
      response.end('/* the client bundle */');
      return;
    }
    if (fixture === 'cache-components') {
      if (url.pathname === '/' && request.method === 'GET') {
        streamDocument(response);
      } else if (url.pathname === '/api/revalidate' && request.method === 'POST') {
        revalidate(url, response);
      } else {
        response.writeHead(404).end();
      }
      return;
    }
    if (url.pathname === '/') {
      sendHtml(response, corePage());
    } else if (url.pathname === '/cookie') {
      sendHtml(
        response,
        cookiePage(request),
        faults.has('cookie-publicly-cacheable')
          ? 'public, s-maxage=60'
          : 'private, no-cache, no-store, max-age=0, must-revalidate',
      );
    } else if (url.pathname === '/og') {
      const title = faults.has('og-ignores-title')
        ? 'fixed'
        : (url.searchParams.get('title') ?? '');
      const png = drawPng(title, faults.has('og-blank'));
      response.writeHead(200, { 'content-type': 'image/png' });
      // Chunked, so a cut-off body is a well-framed HTTP message holding half a picture.
      response.end(faults.has('og-truncated') ? png.subarray(0, Math.floor(png.length / 2)) : png);
    } else {
      response.writeHead(404).end();
    }
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        startedAtMs,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => {
              done();
            });
          }),
      });
    });
  });
}
