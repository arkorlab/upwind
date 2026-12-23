import { sha256HexOfText } from '@stayingupwind/core/artifact';
import {
  computeManifestId,
  parseProjectManifest,
  serializeManifest,
} from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import {
  fixtureBundle,
  ROOT_SHELL,
  ROOT_TREE_SEGMENT,
  rootPrerender,
} from '../../core/test/fixtures/bundle.ts';
import {
  assembleManifest,
  type AssembleManifestInput,
  encodePublishedDocumentView,
  preferNonceDocument,
  type PublishedManifestViews,
} from '../src/manifest.ts';

function inputFor(count: number): AssembleManifestInput {
  const built = fixtureBundle();
  const root = rootPrerender();
  const prerenders = Array.from({ length: count }, (_, i) => {
    const pathname = `/docs/page-${String(i)}`;
    return {
      ...root,
      id: pathname,
      pathname,
      route: pathname,
      parentOutputId: pathname,
      initialHeaders: { ...root.initialHeaders, 'x-next-cache-tags': 'documentation' },
    };
  });
  const kind = 'app-page' as const;
  const bundle = {
    ...built,
    prerenders,
    entrypoints: prerenders.map(({ id, pathname }) => ({ id, pathname, kind })),
  };
  return {
    bundle,
    previous: undefined,
    projectId: 'compact',
    runId: 'run',
    originHost: 'site.example',
    deploymentId: bundle.deploymentId,
    fingerprint: {
      dplId: bundle.deploymentId,
      assetSetHash: 'assets',
      observedAt: bundle.generatedAt,
    },
    app: { deploymentId: bundle.deploymentId, scriptName: 'app' },
    generatedAt: bundle.generatedAt,
    encodings: new Map(),
    preloads: {},
    recoverySource: "'sha256-recovery'",
  };
}

async function assembled(input: AssembleManifestInput) {
  const result = await assembleManifest(input);
  if (result.kind !== 'assembled') throw new Error(result.reason);
  return result;
}

describe('opt-in compact manifest publication', () => {
  it('publishes a smaller manifest at the digest of the bytes a reader can reproduce', async () => {
    const input = inputFor(12);
    const original = await assembled(input);
    const compact = await assembled({ ...input, compactManifestTables: true });
    const read = parseProjectManifest(compact.serialized);

    expect(original.manifest.schemaVersion).toBe(6);
    expect(read).toStrictEqual({ ...original.manifest, schemaVersion: 9 });
    expect(compact.manifest).toStrictEqual(read);
    expect(compact.serialized.length).toBeLessThan(original.serialized.length);
    expect(compact.serialized).toBe(serializeManifest(read));
    expect(compact.manifestId).toBe(await sha256HexOfText(compact.serialized));
    expect(compact.manifestId).toBe(await computeManifestId(read));
  });

  it('keeps the original version, bytes and digest when there is nothing to share', async () => {
    const input = inputFor(0);
    const original = await assembled(input);
    const optedIn = await assembled({ ...input, compactManifestTables: true });

    expect(optedIn.manifest.schemaVersion).toBe(original.manifest.schemaVersion);
    expect(optedIn.serialized).toBe(original.serialized);
    expect(optedIn.manifestId).toBe(original.manifestId);
  });
});

function splitInput(): AssembleManifestInput {
  const input = inputFor(12);
  const paths = Array.from({ length: 18 }, (_, i) => `/reports/quarterly/summary-${i}`);
  const placed = paths.map((path) => {
    return {
      id: path,
      pathname: path,
      kind: 'app-page' as const,
      function: 'app-2',
    };
  });
  return {
    ...input,
    app: { ...input.app, functions: { 'app-2': 'two' } },
    bundle: {
      ...input.bundle,
      functions: { ...input.bundle.functions, split: { 'app-2': input.bundle.functions.app } },
      entrypoints: [...input.bundle.entrypoints, ...placed],
    },
  };
}

describe('opt-in split exact path publication', () => {
  it('publishes split exact paths only when the schema-10 writer is enabled', async () => {
    const split = splitInput();
    const base = await assembled(split);
    const v9 = await assembled({ ...split, compactManifestTables: true });
    const v10 = await assembled({ ...split, compactExactPaths: true });
    const combined = await assembled({
      ...split,
      compactManifestTables: true,
      compactExactPaths: true,
    });

    expect(base.manifest.schemaVersion).toBe(6);
    expect(v9.manifest.schemaVersion).toBe(9);
    expect(v10.manifest.schemaVersion).toBe(10);
    expect(combined.serialized).toBe(v10.serialized);
    expect(v10.serialized.length).toBeLessThan(v9.serialized.length);
    expect(parseProjectManifest(v10.serialized)).toStrictEqual({
      ...v9.manifest,
      schemaVersion: 10,
    });
    expect(v10.manifestId).toBe(await computeManifestId(v10.manifest));
  });

  it('keeps the enabled base or v9 bytes and digest for an unsplit build', async () => {
    const input = inputFor(12);
    for (const compactManifestTables of [false, true]) {
      const current = await assembled({ ...input, compactManifestTables });
      const withPaths = await assembled({
        ...input,
        compactManifestTables,
        compactExactPaths: true,
      });

      expect(withPaths.serialized).toBe(current.serialized);
      expect(withPaths.manifestId).toBe(current.manifestId);
    }
  });
});

function viewOf(views: PublishedManifestViews | undefined, kind: keyof PublishedManifestViews) {
  const view = views?.[kind];
  if (view === undefined) throw new Error(`missing ${kind} view`);
  return view;
}

describe('request-specific manifest publication', () => {
  it('omits only fields outside each request path and keeps the canonical digest unchanged', async () => {
    const input = {
      ...inputFor(1),
      bundle: fixtureBundle(),
      encodings: new Map(
        [ROOT_SHELL, ROOT_TREE_SEGMENT].map((ref) => {
          return [
            ref.sha256,
            [
              { ...ref, sha256: '9'.repeat(64), encoding: 'br' as const },
              { ...ref, sha256: '8'.repeat(64), encoding: 'gzip' as const, crc32: 0 },
            ],
          ];
        }),
      ),
      preloads: { [ROOT_SHELL.sha256]: ['</style.css>; rel=preload; as=style'] },
    };
    const original = await assembled(input);
    const published = await assembled({ ...input, requestManifestViews: true });

    expect(original.manifestViews).toBeUndefined();
    expect(published.serialized).toBe(original.serialized);
    expect(published.manifestId).toBe(original.manifestId);

    const root = original.manifest.routes['/'];

    expect(root).toMatchObject({
      shellEncodings: { br: { encoding: 'br' } },
      segments: { '/_tree': { encodings: { br: { encoding: 'br' } } } },
      preloads: ['</style.css>; rel=preload; as=style'],
    });

    for (const kind of ['document', 'nonceDocument', 'segment', 'flight'] as const) {
      const view = viewOf(published.manifestViews, kind);
      const expected = structuredClone(original.manifest);
      for (const route of Object.values(expected.routes)) {
        if (kind !== 'segment') delete route.segments;
        if (kind === 'segment' || kind === 'flight') delete route.preloads;
        if (kind !== 'document') delete route.shellEncodings;
      }
      const decoded = parseProjectManifest(view.serialized);

      expect(decoded).toStrictEqual(expected);
      expect(view.serialized).toBe(serializeManifest(decoded));
      expect(view.id).toBe(await sha256HexOfText(view.serialized));
    }
  });

  it.each([
    { compactManifestTables: true, compactExactPaths: false, version: 9 },
    { compactManifestTables: true, compactExactPaths: true, version: 10 },
  ])('preserves schema $version and its routing in RSC views', async (options) => {
    const input = splitInput();
    const hint = { fromPrefix: '/guides', toPrefix: '/docs' };
    const hints = options.compactExactPaths
      ? { documentRewriteHints: [hint] }
      : { documentRewriteHint: hint };
    const published = await assembled({
      ...input,
      bundle: {
        ...input.bundle,
        ...hints,
        entrypoints: [...input.bundle.entrypoints, ...fixtureBundle().entrypoints],
        prerenders: [...input.bundle.prerenders, ...fixtureBundle().prerenders],
      },
      ...options,
      requestManifestViews: true,
      encodings: new Map(
        [ROOT_SHELL, ROOT_TREE_SEGMENT].map((ref) => {
          return [
            ref.sha256,
            [
              { ...ref, sha256: '8'.repeat(64), encoding: 'br' as const },
              { ...ref, sha256: '9'.repeat(64), encoding: 'gzip' as const, crc32: 0 },
            ],
          ];
        }),
      ),
    });
    const document = viewOf(published.manifestViews, 'document');
    const nonceDocument = viewOf(published.manifestViews, 'nonceDocument');
    const segment = viewOf(published.manifestViews, 'segment');
    const flight = viewOf(published.manifestViews, 'flight');

    expect(parseProjectManifest(document.serialized)).toMatchObject(hints);
    expect(parseProjectManifest(nonceDocument.serialized)).toMatchObject(hints);
    expect(flight.serialized).not.toContain('documentRewriteHint');

    const decoded = parseProjectManifest(segment.serialized);
    const expected = structuredClone(published.manifest);
    delete expected.documentRewriteHint;
    delete expected.documentRewriteHints;
    for (const route of Object.values(expected.routes)) delete route.shellEncodings;

    expect(decoded.schemaVersion).toBe(options.version);
    expect(decoded).toStrictEqual(expected);
    expect(segment.serialized).toBe(serializeManifest(decoded));
  });

  it('admits a nonce document when ordinary documents still need the canonical bytes', async () => {
    const input = inputFor(12);
    const published = await assembled({
      ...input,
      requestManifestViews: true,
      encodings: new Map([[ROOT_SHELL.sha256, [{ ...ROOT_SHELL, encoding: 'br' }]]]),
    });

    expect(published.manifest.routes['/docs/page-0']?.shellEncodings?.br).toBeDefined();
    expect(Object.keys(published.manifestViews ?? {})).toStrictEqual(['nonceDocument']);

    const nonce = viewOf(published.manifestViews, 'nonceDocument');

    expect(
      parseProjectManifest(nonce.serialized).routes['/docs/page-0']?.shellEncodings,
    ).toBeUndefined();
  });

  it('compares the verified representations including pointer overhead', () => {
    const document = { id: 'a'.repeat(64), serialized: 'd'.repeat(1000) };
    const nonceDocument = { id: 'b'.repeat(64), serialized: 'n'.repeat(500) };
    const views = { document, nonceDocument };

    expect(preferNonceDocument(document.serialized, views, 100)).toBe(false);
    expect(preferNonceDocument(document.serialized, views, 100, 100)).toBe(false);
    expect(preferNonceDocument(document.serialized, views, 100, 99)).toBe(true);
    expect(preferNonceDocument('c'.repeat(501), { nonceDocument })).toBe(false);
  });

  it('requires every view to cover the combined pointer overhead', async () => {
    const input = { ...inputFor(1), bundle: fixtureBundle(), requestManifestViews: true };
    const published = await assembled({
      ...input,
      encodings: new Map([
        [ROOT_SHELL.sha256, [{ ...ROOT_SHELL, sha256: '9'.repeat(64), encoding: 'br' }]],
      ]),
      preloads: { [ROOT_SHELL.sha256]: ['</style.css>; rel=preload; as=style'] },
    });
    const document = viewOf(published.manifestViews, 'document');
    const segment = viewOf(published.manifestViews, 'segment');
    const encoder = new TextEncoder();
    const pointerBytes =
      JSON.stringify({ manifestViews: { document: document.id, segment: segment.id } }).length - 1;

    expect(published.manifestViews?.flight).toBeUndefined();
    expect(encoder.encode(document.serialized).byteLength + pointerBytes).toBeLessThan(
      encoder.encode(published.serialized).byteLength,
    );
  });

  it('keeps the raw views when the extra Brotli field exceeds the pointer budget', () => {
    const document = { id: 'a'.repeat(64), serialized: 'x'.repeat(256) };
    const segment = { id: 'b'.repeat(64), serialized: 'y'.repeat(512) };
    const views = { document, segment };
    const ids = { document: document.id, segment: segment.id };
    const rawOverhead = JSON.stringify({ manifestViews: ids }).length - 1;
    const brOverhead =
      JSON.stringify({ manifestViews: { ...ids, documentEncoding: 'br' } }).length - 1;
    const canonical = (extra: number): string => segment.serialized + 'x'.repeat(extra);

    expect(encodePublishedDocumentView(canonical(rawOverhead + 1), views)).toBeUndefined();
    expect(encodePublishedDocumentView(canonical(brOverhead), views)).toBeUndefined();
    expect(encodePublishedDocumentView(canonical(brOverhead + 1), views)).toBeDefined();
  });

  it('charges the raw document only when Flight also fetches that representation', () => {
    const document = { id: 'a'.repeat(64), serialized: 'x'.repeat(1024) };
    const flight = { id: 'b'.repeat(64), serialized: 'y'.repeat(256) };
    const canonical = document.serialized + 'x'.repeat(100);

    expect(encodePublishedDocumentView(canonical, { document })).toBeUndefined();
    expect(encodePublishedDocumentView(canonical, { document, flight: document })).toBeUndefined();
    expect(encodePublishedDocumentView(canonical, { document, flight })).toBeDefined();
  });

  it('omits unchanged views and ones whose savings do not cover the pointer reference', async () => {
    const input = { ...inputFor(1), requestManifestViews: true };
    const tiny = await assembled({
      ...input,
      preloads: { [ROOT_SHELL.sha256]: ['</a>; rel=preload; as=style'] },
    });

    expect(tiny.manifestViews).toBeUndefined();

    const segments = await assembled({ ...input, bundle: fixtureBundle() });

    expect(segments.manifestViews?.segment).toBeUndefined();
    expect(segments.manifestViews?.document).toBeDefined();
    expect(segments.manifestViews?.document).toBe(segments.manifestViews?.flight);
  });
});
