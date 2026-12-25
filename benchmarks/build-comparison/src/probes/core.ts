/** Probes for the `core` fixture: a static page, a cookie-dependent page, a dynamic OG image. */
import { randomBytes } from 'node:crypto';

import { findFirst, isHtml, isWholeDocument } from '../lib/html.ts';
import { IMAGE, NAVIGATION, request, transportFailure } from '../lib/http.ts';
import { inspectPng } from '../lib/png.ts';
import { type FeatureResult, guarded, type ProbeContext } from './feature.ts';

const STATIC_REQUESTS = 3;
const OG_WIDTH = 1200;
const OG_HEIGHT = 630;

/**
 * `/` is prerendered: every request gets the same document, and the time written into it is the
 * build's, not the request's.
 */
export function probeStaticPage(context: ProbeContext): Promise<FeatureResult> {
  return guarded('static-page', 'Static page', async (record) => {
    const renderedAt: (string | undefined)[] = [];
    for (let index = 0; index < STATIC_REQUESTS; index += 1) {
      const page = await request(`${context.baseUrl}/`, { headers: NAVIGATION });
      const failure = transportFailure(page);
      record.check(
        `request ${index + 1} succeeded`,
        failure === undefined && isHtml(page.headers['content-type']),
        failure ?? `HTTP 200, ${page.headers['content-type'] ?? 'no content-type'}`,
      );
      if (index === 0) {
        record.check(
          'the page has its heading',
          findFirst(page.text, 'static-title')?.text === 'Static page',
          `heading: ${JSON.stringify(findFirst(page.text, 'static-title')?.text)}`,
        );
        record.note('cacheControl', page.headers['cache-control']);
      }
      record.check(
        `the document of request ${index + 1} is whole`,
        isWholeDocument(page.text),
        `${page.body.length} bytes`,
      );
      renderedAt.push(findFirst(page.text, 'static-rendered-at')?.text);
    }
    record.note('renderedAt', renderedAt);
    const [first] = renderedAt;
    record.check(
      'every request got the same render',
      first !== undefined && renderedAt.every((value) => value === first),
      `rendered-at values: ${JSON.stringify(renderedAt)}`,
    );
    const builtAtMs = first === undefined ? Number.NaN : Date.parse(first);
    record.check(
      'the render predates the server (it was made by the build)',
      Number.isFinite(builtAtMs) && builtAtMs < context.serverStartedAtMs,
      `rendered at ${first ?? 'nothing'}, server started at ${new Date(context.serverStartedAtMs).toISOString()}`,
    );
  });
}

function cacheableBySharedCache(cacheControl: string | undefined): boolean {
  if (cacheControl === undefined) {
    return false;
  }
  const value = cacheControl.toLowerCase();
  if (/\b(?:private|no-store|no-cache)\b/u.test(value)) {
    return false;
  }
  return /\bpublic\b/u.test(value) || /\bs-maxage=[1-9]/u.test(value);
}

/**
 * `/cookie` says who asked: nobody, then two different visitors, then nobody again. A response
 * kept from one visitor and served to the next shows up as the wrong name.
 */
export function probeCookiePage(context: ProbeContext): Promise<FeatureResult> {
  return guarded('cookie-page', 'Cookie-dependent page', async (record) => {
    const visitors = [
      undefined,
      `visitor-${randomBytes(4).toString('hex')}`,
      `visitor-${randomBytes(4).toString('hex')}`,
      undefined,
    ];
    const renderedAt: number[] = [];
    for (const [index, visitor] of visitors.entries()) {
      const page = await request(`${context.baseUrl}/cookie`, {
        headers:
          visitor === undefined ? NAVIGATION : { ...NAVIGATION, cookie: `bench_user=${visitor}` },
      });
      const failure = transportFailure(page);
      const label = visitor === undefined ? 'no cookie' : `cookie ${visitor}`;
      if (
        !record.check(
          `request ${index + 1} (${label}) succeeded`,
          failure === undefined && isHtml(page.headers['content-type']),
          failure ?? `HTTP 200, ${page.headers['content-type'] ?? 'no content-type'}`,
        )
      ) {
        continue;
      }
      const expected = `Hello, ${visitor ?? 'guest'}`;
      const greeting = findFirst(page.text, 'cookie-greeting')?.text;
      record.check(
        `request ${index + 1} (${label}) greets the right visitor`,
        greeting === expected,
        `expected ${JSON.stringify(expected)}, got ${JSON.stringify(greeting)}`,
      );
      record.check(
        `request ${index + 1} (${label}) may not be stored by a shared cache`,
        !cacheableBySharedCache(page.headers['cache-control']),
        `cache-control: ${page.headers['cache-control'] ?? '(none)'}`,
      );
      record.check(
        `the document of request ${index + 1} (${label}) is whole`,
        isWholeDocument(page.text),
        `${page.body.length} bytes`,
      );
      renderedAt.push(Date.parse(findFirst(page.text, 'cookie-rendered-at')?.text ?? ''));
    }
    record.note('renderedAt', renderedAt);
    record.check(
      'every response was rendered after the server started',
      renderedAt.length === visitors.length &&
        renderedAt.every((value) => Number.isFinite(value) && value >= context.serverStartedAtMs),
      `rendered-at values: ${JSON.stringify(renderedAt.map((value) => (Number.isFinite(value) ? new Date(value).toISOString() : null)))}`,
    );
  });
}

/**
 * `/og?title=…` answers a whole 1200×630 PNG with something drawn in it, and a different picture
 * for a different title.
 */
export function probeOgImage(context: ProbeContext): Promise<FeatureResult> {
  return guarded('og-image', 'Dynamic OG image', async (record) => {
    const titles = [
      `Alpha ${randomBytes(3).toString('hex')}`,
      `A much longer second title ${randomBytes(6).toString('hex')}`,
    ];
    const digests: (string | undefined)[] = [];
    for (const title of titles) {
      const image = await request(`${context.baseUrl}/og?title=${encodeURIComponent(title)}`, {
        headers: IMAGE,
      });
      const failure = transportFailure(image);
      const type = image.headers['content-type'];
      if (
        !record.check(
          `GET /og?title=${title} succeeded`,
          failure === undefined && type?.toLowerCase().startsWith('image/png') === true,
          failure ?? `HTTP 200, ${type ?? 'no content-type'}, ${image.body.length} bytes`,
        )
      ) {
        digests.push(undefined);
        continue;
      }
      const png = inspectPng(image.body);
      record.check(
        `the image for "${title}" is a whole PNG`,
        png.valid,
        png.error ?? `${png.width}×${png.height}, ${image.body.length} bytes`,
      );
      record.check(
        `the image for "${title}" is ${OG_WIDTH}×${OG_HEIGHT}`,
        png.width === OG_WIDTH && png.height === OG_HEIGHT,
        `${png.width}×${png.height}`,
      );
      record.check(
        `the image for "${title}" has something drawn in it`,
        png.distinctColours === undefined || png.distinctColours > 1,
        `${png.distinctColours ?? 'undecoded'} distinct colours (counted up to 64)`,
      );
      digests.push(png.pixelDigest);
    }
    record.note('pixelDigests', digests);
    record.check(
      'different titles draw different images',
      digests.every((digest) => digest !== undefined) && new Set(digests).size === digests.length,
      `pixel digests: ${JSON.stringify(digests.map((digest) => digest?.slice(0, 12)))}`,
    );
  });
}
