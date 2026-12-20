import { sha256HexOfText } from '@stayingupwind/core/artifact';
import { type ImagesConfig, imageResponseHeaders } from '@stayingupwind/core/images';
import {
  buildProjectManifest,
  type ProjectManifest,
  serializeManifest,
} from '@stayingupwind/core/manifest';
import { DEFAULT_DELIVERY_POLICY } from '@stayingupwind/host/delivery';
import { kvManifestKey } from '@stayingupwind/host/storage';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { assert, describe, expect, it, vi } from 'vitest';

import { replayedDocumentHeaders } from '../src/handlers/document-headers.ts';
import { createEdgeMemory } from '../src/memory/caches.ts';
import { checkManifestContentTypes } from '../src/preview/manifest-content-types.ts';
import { getManifest } from '../src/preview/manifest.ts';
import { serveFromPointer } from '../src/route.ts';
import { standaloneHost, standaloneRuntime } from '../src/standalone/index.ts';
import { navigation, pprDocument, seedSite } from './helpers/site.ts';

const DATE = '2026-10-20T00:00:00.000Z';
const CSP = 'content-security-policy';
const FILE_PATH = '/artifact-type.txt';
const FILE_BODY = 'the shipped Unicode-typed artifact';
const CONFIG: ImagesConfig = {
  path: '/_next/image',
  basePath: '',
  sizes: [64],
  formats: ['image/webp'],
  minimumCacheTTL: 60,
  maximumRedirects: 2,
  maximumResponseBody: 1_000_000,
  remotePatterns: [],
  domains: [],
  localPatterns: [{ pathname: '^.*$' }],
  dangerouslyAllowLocalIP: false,
  dangerouslyAllowSVG: false,
  contentSecurityPolicy: "script-src 'none'",
  contentDispositionType: 'attachment',
};

function manifestWith(
  headers: Record<string, string>,
  imagePolicy: string | undefined,
): ProjectManifest {
  const route = {
    pathname: '/',
    status: 200 as const,
    shell: {
      sha256: 'a'.repeat(64),
      byteLength: 1,
      contentType: 'text/html; charset=utf-8',
      encoding: 'identity' as const,
    },
    headers,
    prerenderId: '/',
  };
  return buildProjectManifest({
    projectId: 'manifest-headers',
    runId: 'run',
    generatedAt: DATE,
    originHost: 'manifest.example',
    deployment: { assetSetHash: 'b'.repeat(64), observedAt: DATE },
    // The stored header table is shared, as it is for routes with identical policies.
    routes: [route, { ...route, pathname: '/other', prerenderId: '/other' }],
    app: { deploymentId: 'dpl_manifestHeaders', scriptName: 'manifest-app' },
    ...(imagePolicy !== undefined && {
      images: { ...CONFIG, contentSecurityPolicy: imagePolicy },
    }),
  });
}

async function coldRead(manifest: ProjectManifest, mode: 'schema' | 'digest') {
  const serialized = serializeManifest(manifest);
  const digest = await sha256HexOfText(serialized);
  const manifestId = mode === 'digest' ? digest : `headers-${digest}`;
  await env.EDGE_STATE.put(kvManifestKey(manifestId), serialized);
  const memory = createEdgeMemory(() => Date.now());
  const runtime = standaloneRuntime(env, { memory });
  const result = await getManifest(env, runtime, manifestId, { live: false });
  return { result, memory, runtime, manifestId };
}

async function fileWithType(contentType: string) {
  const site = await seedSite({ document: pprDocument(), files: { [FILE_PATH]: FILE_BODY } });
  const file = site.manifest.staticFiles?.[FILE_PATH];
  if (file === undefined) throw new Error('the fixture must ship its artifact');
  const manifest: ProjectManifest = {
    ...site.manifest,
    staticFiles: { [FILE_PATH]: { ...file, contentType } },
  };
  return { site, manifest };
}

describe('the mark of a prelude without its metadata', () => {
  /**
   * Next.js 16.5 marks a document whose prelude went out without its metadata
   * (`x-next-prelude-metadata: 0`), and a shell is replayed with it as Next.js answers with it.
   */
  it('is replayed with the document it was recorded on', () => {
    const headers = replayedDocumentHeaders(
      { 'content-type': 'text/html; charset=utf-8', 'x-next-prelude-metadata': '0' },
      { headers: {}, conditioned: false },
    );

    expect(headers.get('x-next-prelude-metadata')).toBe('0');
  });
});

describe('manifest response header validation', () => {
  it('enumerates each distinct route header map once per validation', () => {
    const manifest = manifestWith({}, undefined);
    const route = manifest.routes['/'];
    assert(route !== undefined);
    const sharedKeys = vi.fn(Reflect.ownKeys);
    const separateKeys = vi.fn(Reflect.ownKeys);
    const headers = { [CSP]: "default-src 'self'" };
    const shared = new Proxy<typeof headers>(headers, { ownKeys: sharedKeys });
    const separate = new Proxy<typeof headers>({ ...headers }, { ownKeys: separateKeys });
    const subject = {
      ...manifest,
      routes: {
        '/': { ...route, headers: shared },
        '/other': { ...route, pathname: '/other', headers: separate },
        '/again': { ...route, pathname: '/again', headers: shared },
      },
    };

    checkManifestContentTypes(subject);

    expect(sharedKeys).toHaveBeenCalledTimes(1);
    expect(separateKeys).toHaveBeenCalledTimes(1);

    checkManifestContentTypes(subject);

    expect(sharedKeys).toHaveBeenCalledTimes(2);
    expect(separateKeys).toHaveBeenCalledTimes(2);
  });
});

describe.each(['schema', 'digest'] as const)(
  'stored response headers through %s decode',
  (mode) => {
    it.each(['headers', 'shell'] as const)('rejects invalid %s on a later route', async (field) => {
      const manifest = manifestWith({ [CSP]: "default-src 'self'" }, undefined);
      const other = manifest.routes['/other'];
      assert(other !== undefined);
      const changed =
        field === 'headers'
          ? { ...other, headers: { [CSP]: 'default-src self;\nbroken' } }
          : { ...other, shell: { ...other.shell, contentType: 'text/html;\nbroken' } };
      const subject = await coldRead(
        { ...manifest, routes: { ...manifest.routes, '/other': changed } },
        mode,
      );

      expect(subject.result.kind).toBe('missing');
      expect(subject.memory.manifests.get(subject.manifestId)).toBeUndefined();
      expect(subject.memory.absentManifests.get(subject.manifestId)).toBe(true);
    });

    it.each([
      { field: 'image', label: 'image CR', value: 'default-src self;\rbroken' },
      { field: 'image', label: 'image LF', value: 'default-src self;\nbroken' },
      { field: 'image', label: 'image NUL', value: 'default-src self;\0broken' },
      { field: 'route', label: 'route CR', value: 'default-src self;\rbroken' },
      { field: 'route', label: 'route LF', value: 'default-src self;\nbroken' },
      { field: 'route', label: 'route NUL', value: 'default-src self;\0broken' },
    ])('refuses $label before retaining the manifest', async ({ field, value }) => {
      const manifest = manifestWith(
        field === 'route' ? { 'Content-Security-Policy': value } : {},
        field === 'image' ? value : undefined,
      );
      const subject = await coldRead(manifest, mode);

      expect(subject.result.kind).toBe('missing');
      expect(subject.memory.manifests.get(subject.manifestId)).toBeUndefined();
      expect(subject.memory.absentManifests.get(subject.manifestId)).toBe(true);

      const repeated = await getManifest(env, subject.runtime, subject.manifestId);

      expect(repeated.kind).toBe('missing');
    });

    it.each([
      { label: 'ordinary policy', value: "default-src 'self'", sent: "default-src 'self'" },
      {
        label: 'HTTP edge whitespace',
        value: "\r\n \tdefault-src 'self'\t \r\n",
        sent: "default-src 'self'",
      },
      {
        label: 'Workers Unicode value',
        value: 'default-src https://日本.example',
        sent: 'default-src https://日本.example',
      },
    ])('retains and sends $label for both consumers', async ({ value, sent }) => {
      const manifest = manifestWith({ 'Content-Security-Policy': value }, value);
      const subject = await coldRead(manifest, mode);

      assert(subject.result.kind === 'found');
      const loaded = subject.result.value;
      const route = loaded.routes['/'];
      const other = loaded.routes['/other'];
      const images = loaded.images;
      assert(route !== undefined && other !== undefined && images !== undefined);
      const documentHeaders = replayedDocumentHeaders(route.headers, {
        headers: {},
        conditioned: false,
      });
      const imageHeaders = imageResponseHeaders({
        href: '/photo.png',
        contentType: 'image/webp',
        isStatic: false,
        maxAge: 60,
        etag: undefined,
        config: images,
        cache: 'MISS',
      });

      expect(route.headers).toStrictEqual({ 'Content-Security-Policy': value });
      expect(other.headers).toStrictEqual(route.headers);
      expect(images.contentSecurityPolicy).toBe(value);
      expect(documentHeaders.get(CSP)).toBe(sent);
      expect(imageHeaders.get(CSP)).toBe(sent);

      const repeated = await getManifest(env, subject.runtime, subject.manifestId);

      expect(repeated.kind === 'found' && repeated.value).toBe(loaded);
    });

    it('keeps an ignored malformed header and absent image config without rejecting the route', async () => {
      const ignored = 'ignored\0\r\nvalue';
      const subject = await coldRead(manifestWith({ 'x-not-replayed': ignored }, undefined), mode);

      assert(subject.result.kind === 'found');
      const route = subject.result.value.routes['/'];
      assert(route !== undefined);
      const headers = replayedDocumentHeaders(route.headers, { headers: {}, conditioned: false });

      expect(route.headers).toStrictEqual({ 'x-not-replayed': ignored });
      expect(headers.has('x-not-replayed')).toBe(false);
      expect(subject.result.value.images).toBeUndefined();
    });

    it.each(['\0', '\r', '\n'])(
      'still refuses an artifact type with embedded %j before retaining the manifest',
      async (control) => {
        const { manifest } = await fileWithType(`text/plain; name=a${control}b`);
        const subject = await coldRead(manifest, mode);

        expect(subject.result.kind).toBe('missing');
        expect(subject.memory.manifests.get(subject.manifestId)).toBeUndefined();
        expect(subject.memory.absentManifests.get(subject.manifestId)).toBe(true);
      },
    );

    it('accepts a Pages fallback with compressed variants, HTTP edge whitespace, and Unicode headers', async () => {
      const manifest = manifestWith({}, undefined);
      const entry = {
        staticPagePrivacy: 3,
        route: '/p/[id]',
        dataPathname: '/_next/data/b/p/[id].json',
        shell: {
          artifact: {
            sha256: 'c'.repeat(64),
            byteLength: 1,
            contentType: '\r\n \ttext/html\t \r\n',
            encoding: 'identity',
          },
          encodings: {
            br: {
              sha256: 'd'.repeat(64),
              byteLength: 1,
              contentType: 'text/html',
              encoding: 'br',
            },
            gzip: {
              sha256: 'e'.repeat(64),
              byteLength: 1,
              contentType: 'text/html',
              encoding: 'gzip',
              crc32: 0,
            },
          },
        },
        headers: { 'x-unicode': '値', 'content-type': '\r\n \ttext/html\t \r\n' },
      };
      const subject = await coldRead(
        { ...manifest, schemaVersion: 8 as const, pagesFallbacks: { '/p/[id]': entry as never } },
        mode,
      );

      assert(subject.result.kind === 'found');
      const fallback = subject.result.value.pagesFallbacks?.['/p/[id]'];

      expect(fallback?.headers['x-unicode']).toBe('値');
      expect(fallback?.shell.encodings?.br?.contentType).toBe('text/html');
      expect(fallback?.shell.encodings?.gzip?.contentType).toBe('text/html');
    });

    it.each([
      {
        label: 'br',
        encodings: {
          br: {
            sha256: 'd'.repeat(64),
            byteLength: 1,
            contentType: 'text/html;\nbroken',
            encoding: 'br',
          },
          gzip: {
            sha256: 'e'.repeat(64),
            byteLength: 1,
            contentType: 'text/html',
            encoding: 'gzip',
            crc32: 0,
          },
        },
      },
      {
        label: 'gzip',
        encodings: {
          br: {
            sha256: 'd'.repeat(64),
            byteLength: 1,
            contentType: 'text/html',
            encoding: 'br',
          },
          gzip: {
            sha256: 'e'.repeat(64),
            byteLength: 1,
            contentType: 'text/html;\nbroken',
            encoding: 'gzip',
            crc32: 0,
          },
        },
      },
    ])(
      'refuses a Pages fallback when only the $label content type is invalid',
      async ({ encodings }) => {
        const manifest = manifestWith({}, undefined);
        const entry = {
          staticPagePrivacy: 3,
          route: '/p/[id]',
          dataPathname: '/_next/data/b/p/[id].json',
          shell: {
            artifact: {
              sha256: 'c'.repeat(64),
              byteLength: 1,
              contentType: 'text/html',
              encoding: 'identity',
            },
            encodings,
          },
          headers: {},
        };
        const subject = await coldRead(
          { ...manifest, schemaVersion: 8 as const, pagesFallbacks: { '/p/[id]': entry as never } },
          mode,
        );

        expect(subject.result.kind).toBe('missing');
        expect(subject.memory.manifests.get(subject.manifestId)).toBeUndefined();
        expect(subject.memory.absentManifests.get(subject.manifestId)).toBe(true);
      },
    );

    it.each([
      {
        label: 'shell content type',
        change: (entry: Record<string, unknown>) => {
          entry['shell'] = {
            artifact: {
              sha256: 'c'.repeat(64),
              byteLength: 1,
              contentType: 'text/html;\nbroken',
              encoding: 'identity',
            },
          };
        },
      },
      {
        label: 'header value',
        change: (entry: Record<string, unknown>) => {
          entry['headers'] = { 'x-test': 'bad\nvalue' };
        },
      },
      {
        label: 'header name',
        change: (entry: Record<string, unknown>) => {
          entry['headers'] = { 'bad name': 'ok' };
        },
      },
    ])(
      'refuses an invalid pages fallback $label before retaining the manifest',
      async ({ change }) => {
        const manifest = manifestWith({}, undefined);
        const entry: Record<string, unknown> = {
          staticPagePrivacy: 3,
          route: '/p/[id]',
          dataPathname: '/_next/data/b/p/[id].json',
          shell: {
            artifact: {
              sha256: 'c'.repeat(64),
              byteLength: 1,
              contentType: 'text/html',
              encoding: 'identity',
            },
          },
          headers: {},
        };
        change(entry);
        const subject = await coldRead(
          {
            ...manifest,
            schemaVersion: 8 as const,
            pagesFallbacks: { '/p/[id]': entry as never },
          },
          mode,
        );

        expect(subject.result.kind).toBe('missing');
        expect(subject.memory.manifests.get(subject.manifestId)).toBeUndefined();
        expect(subject.memory.absentManifests.get(subject.manifestId)).toBe(true);
      },
    );

    it.each([
      { contentType: 'text/plain; name="日本語"', sent: 'text/plain; name="日本語"' },
      {
        contentType: '\r\n \ttext/plain; name="日本語"\t \r\n',
        sent: 'text/plain; name="日本語"',
      },
    ])(
      'decodes and serves a Workers-native artifact type $contentType',
      async ({ contentType, sent }) => {
        const { site, manifest } = await fileWithType(contentType);
        const subject = await coldRead(manifest, mode);
        assert(subject.result.kind === 'found');
        const dispatchApp = vi.fn(() => Promise.resolve(new Response('unexpected Function')));
        const runtime = { ...subject.runtime, dispatchApp };
        const ctx = createExecutionContext();
        const request = navigation(FILE_PATH);

        const response = await serveFromPointer(
          {
            request,
            url: new URL(request.url),
            env,
            ctx,
            runtime,
            host: standaloneHost(env),
            pointer: { ...site.pointer, manifestId: subject.manifestId },
            pointerMs: 0,
            privateDelivery: false,
            cspReportingPath: undefined,
          },
          {
            manifestLookup: Promise.resolve(subject.result),
            policyLookup: Promise.resolve({
              kind: 'found',
              source: 'exact',
              policy: DEFAULT_DELIVERY_POLICY,
            }),
          },
        );

        expect(response.status).toBe(200);
        await expect(response.text()).resolves.toBe(FILE_BODY);
        expect(response.headers.get('content-type')).toBe(sent);
        expect(subject.result.value.staticFiles?.[FILE_PATH]?.contentType).toBe(contentType);
        expect(dispatchApp).not.toHaveBeenCalled();

        const repeated = await getManifest(env, runtime, subject.manifestId);

        expect(repeated.kind === 'found' && repeated.value).toBe(subject.result.value);

        await waitOnExecutionContext(ctx);
      },
    );
  },
);
