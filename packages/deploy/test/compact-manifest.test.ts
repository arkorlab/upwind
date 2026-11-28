import { sha256HexOfText } from '@stayingupwind/core/artifact';
import {
  computeManifestId,
  parseProjectManifest,
  serializeManifest,
} from '@stayingupwind/core/manifest';
import { describe, expect, it } from 'vitest';

import { fixtureBundle, rootPrerender } from '../../core/test/fixtures/bundle.ts';
import { assembleManifest, type AssembleManifestInput } from '../src/manifest.ts';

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

describe('opt-in split exact path publication', () => {
  it('publishes split exact paths only when the schema-10 writer is enabled', async () => {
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
    const split = {
      ...input,
      app: { ...input.app, functions: { 'app-2': 'two' } },
      bundle: {
        ...input.bundle,
        functions: { ...input.bundle.functions, split: { 'app-2': input.bundle.functions.app } },
        entrypoints: [...input.bundle.entrypoints, ...placed],
      },
    };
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
