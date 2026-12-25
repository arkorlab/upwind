import { buildProjectManifest, type ProjectManifest } from '@stayingupwind/core/manifest';
import { classifyRequest, NAVIGATION_REQUEST_HEADERS } from '@stayingupwind/core/request';
import { describe, expect, it } from 'vitest';

import { manifestForClassification } from '../src/classification.ts';

const PATHNAME = '/something';
const ENTRY_ID = 'entry_validation';
const DATE = '2026-10-20T00:00:00.000Z';

function manifestFor(version: 1 | 2) {
  return buildProjectManifest({
    projectId: 'site',
    runId: 'run_validation',
    generatedAt: DATE,
    originHost: 'site.example',
    deployment: { assetSetHash: 'a'.repeat(64), observedAt: DATE },
    app: { deploymentId: 'dpl_validation', scriptName: 'validation-app' },
    cache: { keySchemaVersion: 1, scopeId: 'dpl_validation' },
    routes: [
      {
        pathname: PATHNAME,
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        shell: {
          sha256: 'b'.repeat(64),
          byteLength: 45,
          contentType: 'text/html; charset=utf-8',
          encoding: 'identity',
        },
        cache: { entryId: ENTRY_ID, kind: 'pages', delivery: 'complete', route: PATHNAME },
      },
    ],
    staticPages: [
      {
        pathname: PATHNAME,
        route: PATHNAME,
        entryId: ENTRY_ID,
        ...(version === 2 && { staticPagePrivacy: 2 as const }),
      },
    ],
  });
}

/** What a request is classed by, as the pointer and the probe say it. */
const LIVE = { validated: false, cspNonce: false };
const CANDIDATE = { validated: true, cspNonce: false };
const NONCED = { validated: false, cspNonce: true };

function classification(
  manifest: ReturnType<typeof manifestFor>,
  project: Parameters<typeof manifestForClassification>[1],
) {
  return classifyRequest({
    method: 'GET',
    url: new URL(`https://site.example${PATHNAME}`),
    headers: new Headers({ accept: 'text/html', ...NAVIGATION_REQUEST_HEADERS }),
    manifest: manifestForClassification(manifest, project),
    deployment: manifest.deployment,
  });
}

describe('candidate build-shell classification', () => {
  it.each([1, 2] as const)(
    'keeps live version %i generation authority and manifest identity',
    (version) => {
      const manifest = manifestFor(version);

      expect(manifestForClassification(manifest, LIVE)).toBe(manifest);
      expect(classification(manifest, LIVE)).toStrictEqual({
        kind: 'static-page',
        entry: manifest.staticPages?.[PATHNAME],
      });
    },
  );

  it.each([1, 2] as const)(
    'proves the existing build shell for a signed version %i candidate',
    (version) => {
      const manifest = manifestFor(version);
      const original = structuredClone(manifest);
      const candidate = manifestForClassification(manifest, CANDIDATE);

      expect(classification(manifest, CANDIDATE)).toStrictEqual({
        kind: 'document',
        entry: manifest.routes[PATHNAME],
      });
      expect(candidate.routes).toBe(manifest.routes);
      expect(candidate.cache).toBe(manifest.cache);
      expect(candidate.staticPages).toBeUndefined();
      expect(manifest).toStrictEqual(original);
      expect(classification(manifest, LIVE).kind).toBe('static-page');
    },
  );

  it('retains the original manifest for candidates without static Pages mappings', () => {
    const manifest = { ...manifestFor(1), staticPages: undefined };

    expect(manifestForClassification(manifest, CANDIDATE)).toBe(manifest);
    expect(classification(manifest, CANDIDATE).kind).toBe('document');
  });

  /** No page is the same to every visitor there, which is what the table of static pages is of. */
  it.each([1, 2] as const)(
    'classes the page of a version %i manifest as a document where nonces were handed over',
    (version) => {
      const manifest = manifestFor(version);
      const nonced = manifestForClassification(manifest, NONCED);

      expect(classification(manifest, NONCED)).toStrictEqual({
        kind: 'document',
        entry: manifest.routes[PATHNAME],
      });
      // What is derived of a manifest is kept by it, so each request has to be given the same one.
      expect(manifestForClassification(manifest, NONCED)).toBe(nonced);
      expect(classification(manifest, LIVE).kind).toBe('static-page');
    },
  );

  it('keeps the table of loading pages for them, and none for a candidate', () => {
    const manifest: ProjectManifest = { ...manifestFor(1), pagesFallbacks: {} };
    const loadingOnly: ProjectManifest = { ...manifest, staticPages: undefined };
    const both = { validated: true, cspNonce: true };

    expect(manifestForClassification(manifest, NONCED).pagesFallbacks).toBe(
      manifest.pagesFallbacks,
    );
    expect(manifestForClassification(loadingOnly, NONCED)).toBe(loadingOnly);
    expect(manifestForClassification(manifest, both).pagesFallbacks).toBeUndefined();
    expect(manifestForClassification(manifest, both).staticPages).toBeUndefined();
  });

  it('never invents a proved build route from a generation mapping alone', () => {
    const manifest = { ...manifestFor(2), routes: {} };

    expect(classification(manifest, CANDIDATE)).toStrictEqual({
      kind: 'passthrough',
      reason: 'route-not-proved',
    });
  });
});
