import { describe, expect, it } from 'vitest';

import { sha256HexOfText } from '../src/artifact/hash.ts';
import { functionFor } from '../src/manifest/functions.ts';
import {
  buildProjectManifest,
  computeManifestId,
  parseProjectManifest,
  serializeManifest,
} from '../src/manifest/manifest.ts';
import type { ProjectManifest } from '../src/manifest/schema.ts';
import { compactManifestForStorage, fromStoredManifest } from '../src/manifest/stored.ts';

const shared = [
  '/reports/quarterly/東京',
  '/reports/quarterly/a%2Fb',
  '/reports/quarterly/Case/',
  '/__proto__',
];
const special = '/owner-only';
const unplaced = '/exact-only';
function site(reverse = false) {
  const paths = [...shared, unplaced];
  const functions = [...shared, special].map(
    (path, i) => [path, i % 2 === 0 ? 'app-2' : 'app-3'] as const,
  );
  return buildProjectManifest({
    runId: 'run',
    projectId: 'project',
    generatedAt: '2026-11-28T00:00:00Z',
    originHost: 'example.test',
    deployment: { assetSetHash: 'assets', observedAt: '2026-11-28T00:00:00Z' },
    app: {
      deploymentId: 'deployment',
      scriptName: 'primary',
      functions: { 'app-2': 'two', 'app-3': 'three' },
    },
    routes: [],
    exactPathnames: reverse ? paths.toReversed() : paths,
    exactFunctions: Object.fromEntries(reverse ? functions.toReversed() : functions),
  });
}

function compact() {
  const candidate = compactManifestForStorage(site(), true);
  if (candidate === undefined) throw new Error('expected compact split paths');
  return candidate;
}

/** The Function the manifest names for a request of this path. */
function named(manifest: ProjectManifest, path: string): string | undefined {
  return functionFor(manifest, new URL(path, 'https://example.test'), new Headers());
}

describe('split exact path storage', () => {
  it('restores independent membership and ownership with canonical bytes across insertion orders', async () => {
    const candidate = compact();
    const wire = JSON.parse(candidate.serialized) as Record<string, unknown>;

    expect(wire).toHaveProperty('exactRouting');
    expect(wire).not.toHaveProperty('exactPathnames');
    expect(wire).not.toHaveProperty('exactFunctions');
    expect(compactManifestForStorage(site(true), true)?.serialized).toBe(candidate.serialized);

    const read = parseProjectManifest(candidate.serialized);

    expect(read).toStrictEqual({ ...site(), schemaVersion: 10 });
    expect(fromStoredManifest(wire)).toStrictEqual(read);
    expect(serializeManifest(read)).toBe(candidate.serialized);
    await expect(computeManifestId(read)).resolves.toBe(
      await sha256HexOfText(candidate.serialized),
    );
  });

  it('dispatches exact membership and Function ownership independently after both reads', () => {
    const candidate = compact();
    const read = parseProjectManifest(candidate.serialized);
    for (const manifest of [read, candidate.manifest]) {
      expect(functionFor(manifest, new URL('https://example.test/exact-only'), new Headers())).toBe(
        'app',
      );
      expect(functionFor(manifest, new URL('https://example.test/owner-only'), new Headers())).toBe(
        'app-2',
      );
    }
  });

  /**
   * A Function whose router decodes a path answers the page by any path that decodes to its name; one
   * whose router reads it as it is written answers none of them but that name, and is not named for
   * another: whichever Function is asked says there is no such page.
   */
  it('names the Function of a page by every path its router finds the page by', () => {
    const asWritten = { ...site(), routesAsWritten: true as const };

    for (const path of ['/%6Fwner-only', '/%6fwner%2Donly']) {
      expect(named(site(), path)).toBe('app-2');
      expect(named(asWritten, path)).toBeUndefined();
    }

    expect([named(site(), '/owner-only'), named(asWritten, '/owner-only')]).toStrictEqual([
      'app-2',
      'app-2',
    ]);
  });

  it('leaves disabled, disjoint and non-winning maps in their own format', () => {
    expect(compactManifestForStorage(site())).toBeUndefined();
    expect(
      compactManifestForStorage({ ...site(), exactPathnames: { '/no-overlap': true } }, true),
    ).toBeUndefined();
    expect(
      compactManifestForStorage(
        { ...site(), exactPathnames: { '/a': true }, exactFunctions: { '/a': 'app-2' } },
        true,
      ),
    ).toBeUndefined();
  });

  it.each([
    [6, 'bdf929a7532e2ce64d57e93a772daa15a6bdf52356255ea4daf6162b55a99f4d'],
    [7, 'ded675276667c571a54bc9b558d93329a38b3c3951f2b4da3105e5569dcbc104'],
    [8, 'b7011b175b6049fd0eec6bffa178da24e3d266f8d91f82f1d3b9e1d753aa4b33'],
    [9, '01867ec1aafaffc7f7046e3a8dec95cccc9be7d6572a14c60005c6e6443bb3a2'],
  ] as const)(
    'keeps the content address previously published by schema %i',
    async (schemaVersion, id) => {
      const original = parseProjectManifest(JSON.stringify({ ...site(), schemaVersion }));
      const bytes = serializeManifest(original);
      const restored = parseProjectManifest(bytes);

      expect(serializeManifest(restored)).toBe(bytes);
      await expect(computeManifestId(restored)).resolves.toBe(id);
    },
  );

  const validGroups = { paths: [], pathsWithFunction: { 'app-2': ['/x'] }, functionsOnly: {} };

  it.each([
    { exactRouting: { ...validGroups, paths: ['/x'] } },
    { exactRouting: { ...validGroups, functionsOnly: { 'app-3': ['/x'] } } },
    { exactRouting: { ...validGroups, functionsOnly: { 'app-5': ['/y'] } } },
    { exactRouting: { ...validGroups, functionsOnly: { constructor: ['/y'] } } },
    { exactRouting: { ...validGroups, paths: ['__proto__'] } },
    { exactRouting: { ...validGroups, paths: [true] } },
    { exactRouting: { ...validGroups, paths: {} } },
    { exactRouting: { ...validGroups, functionsOnly: [] } },
    { tables: null },
    { exactPathnames: {} },
    { exactFunctions: {} },
  ])('rejects malformed packed routes in both readers', (fields) => {
    const wire = { ...(JSON.parse(compact().serialized) as Record<string, unknown>), ...fields };

    expect(() => fromStoredManifest(wire)).toThrow('exactRouting');
    expect(() => parseProjectManifest(JSON.stringify(wire))).toThrow('exactRouting');
  });
});
