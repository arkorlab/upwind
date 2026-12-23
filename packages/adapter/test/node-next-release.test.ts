import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isReviewedFrameworkSource } from '../src/node-manifest-framework.ts';
import {
  isForeignReleaseSource,
  isReleasePath,
  isReleaseSource,
  NATIVE_NEXT_RELEASES,
  nativeNextReleaseAt,
  nativeNextReleaseOf,
  type NativeNextRelease,
} from '../src/node-next-release.ts';

const require = createRequire(import.meta.url);
/** Each supported release, installed under its alias. */
const INSTALLED = [
  { version: '16.4.3', root: path.dirname(require.resolve('next-16-4-3/package.json')) },
  { version: '16.4.4', root: path.dirname(require.resolve('next-16-4-4/package.json')) },
  { version: '16.4.5', root: path.dirname(require.resolve('next-16-4-5/package.json')) },
  { version: '16.4.6', root: path.dirname(require.resolve('next-16-4-6/package.json')) },
  { version: '16.5.0', root: path.dirname(require.resolve('next-16-5-0/package.json')) },
  { version: '16.5.1', root: path.dirname(require.resolve('next-16-5-1/package.json')) },
  { version: '16.5.2', root: path.dirname(require.resolve('next-16-5-2/package.json')) },
  { version: '16.5.3', root: path.dirname(require.resolve('next-16-5-3/package.json')) },
] as const;
/** Reviewed sources every release publishes with the same bytes. */
const SHARED = [
  'dist/server/route-modules/app-page/module.compiled.js',
  'dist/server/route-modules/app-route/module.compiled.js',
  'dist/server/load-components.js',
  'dist/server/route-modules/pages-api/module.compiled.js',
  'dist/server/route-modules/pages-api/module.js',
  'dist/server/route-modules/pages/module.compiled.js',
  'dist/server/route-modules/pages/module.js',
];
/**
 * Sources 16.4.3 to 16.4.6 publish alike and 16.5.0 anew, which each release now pins; 16.5.1 to
 * 16.5.3 publish them as 16.5.0 does.
 */
const LATER = [
  'dist/build/templates/app-route.js',
  'dist/build/templates/pages-api.js',
  'dist/server/load-manifest.external.js',
  'dist/server/route-kind.js',
  'dist/server/route-modules/app-page/module.js',
  'dist/server/route-modules/app-route/module.js',
  'dist/server/route-modules/route-module.js',
  'dist/server/route-modules/pages/pages-handler.js',
] as const;
/**
 * The fixed dependencies each guard qualifies by their bytes alone, which every release from 16.4.4
 * publishes alike (`node-jwt-compiler-profiles.ts`, `node-ws-loader-proof.ts`,
 * `node-next-require-hook-proof.ts`).
 */
const GUARDED = {
  'dist/compiled/fast-jwt/index.js':
    '8cc4cea3ed6b85a6771a2546bbb88dcd1ca21e6061d89057728d3da4ecccfabf',
  'dist/compiled/ws/index.js': 'af354cb13a11abe910cdbcb70943cb450b01b24f322026ae3f88d428d148395d',
  'dist/server/require-hook.js': 'e82f0ceba88d025c725ea3062974ad9d7a54a892df8c34a525cb129202387db8',
} as const;

const RUNTIME = 'dist/compiled/next-server/';
/** The App Router page runtimes, which embed the release's version string. */
const PAGE_RUNTIMES = [
  'app-page-experimental',
  'app-page-turbo-experimental',
  'app-page-turbo',
  'app-page',
] as const;

function releaseOf(version: string) {
  const found = NATIVE_NEXT_RELEASES.find((candidate) => candidate.version === version);
  if (found === undefined) throw new Error(`Expected Next.js ${version} among the releases`);
  return found;
}

/** Whether `release` takes `other`'s bytes of `relative` as its own. */
function ownSource(release: NativeNextRelease, relative: string, other: NativeNextRelease) {
  return !isForeignReleaseSource(release, relative, other.source(relative) ?? '');
}

/** The installed package of a release. */
function installed(version: string): string {
  const found = INSTALLED.find((candidate) => candidate.version === version);
  if (found === undefined) throw new Error(`Expected Next.js ${version} installed`);
  return found.root;
}

/** How often a file names each of two versions. */
function versionCounts(file: string, versions: readonly [string, string]): readonly number[] {
  const text = readFileSync(file, 'utf8');
  return versions.map((version) => text.split(version).length - 1);
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

describe('the Next.js releases the native Node path qualifies', () => {
  it.each(INSTALLED)(
    'pins $version to its installed package, byte for byte',
    ({ version, root }) => {
      const release = NATIVE_NEXT_RELEASES.find((candidate) => candidate.version === version);
      const sources = [...(release?.sources ?? [])].map(([relative, expected]) => {
        return {
          relative,
          expected,
          actual: sha256(path.join(root, relative)),
        };
      });
      const shared = SHARED.filter((relative) => {
        const actual = sha256(path.join(root, relative));
        return !isReviewedFrameworkSource(relative, actual);
      });

      expect(release?.packageJsonSha256).toBe(sha256(path.join(root, 'package.json')));
      expect(nativeNextReleaseAt(root)).toBe(release);
      expect(sources).toHaveLength(21);
      expect(sources.filter(({ expected, actual }) => expected !== actual)).toStrictEqual([]);
      expect(shared).toStrictEqual([]);
    },
  );

  it('holds a release to its own bytes and refuses another release’s', () => {
    const [older, newer] = NATIVE_NEXT_RELEASES;
    const runtime = 'dist/compiled/next-server/pages-turbo.runtime.prod.js';
    const olderRuntime = older?.source(runtime) ?? '';

    expect(newer?.source(runtime)).not.toBe(olderRuntime);
    expect(isReleaseSource(runtime, olderRuntime)).toBe(true);
    expect(isForeignReleaseSource(older!, runtime, olderRuntime)).toBe(false);
    expect(isForeignReleaseSource(newer!, runtime, olderRuntime)).toBe(true);
    expect(isForeignReleaseSource(newer!, runtime, 'f'.repeat(64))).toBe(false);
  });

  it('takes a source two releases publish alike as either one’s own', () => {
    const [, previous, latest] = NATIVE_NEXT_RELEASES;
    const pages = 'dist/compiled/next-server/pages-turbo.runtime.prod.js';
    const appPage = 'dist/compiled/next-server/app-page-turbo.runtime.prod.js';

    // 16.4.5 publishes the Pages runtimes as 16.4.4 does, and the App Router ones anew.
    expect(latest?.source(pages)).toBe(previous?.source(pages));
    expect(isForeignReleaseSource(latest!, pages, previous?.source(pages) ?? '')).toBe(false);
    expect(latest?.source(appPage)).not.toBe(previous?.source(appPage));
    expect(isForeignReleaseSource(latest!, appPage, previous?.source(appPage) ?? '')).toBe(true);
    expect(nativeNextReleaseOf(latest!.packageJsonSha256, '16.4.5')).toBe(latest);
    expect(nativeNextReleaseOf(previous!.packageJsonSha256, '16.4.5')).toBeUndefined();
  });

  it('takes the sources 16.4.6 publishes as 16.4.5 does as either one’s own', () => {
    const previous = NATIVE_NEXT_RELEASES.find(({ version }) => version === '16.4.5');
    const latest = NATIVE_NEXT_RELEASES.find(({ version }) => version === '16.4.6');
    const template = 'dist/build/templates/app-page-runtime.js';
    const pages = 'dist/compiled/next-server/pages.runtime.prod.js';
    const appRoute = 'dist/compiled/next-server/app-route.runtime.prod.js';

    // 16.4.6 publishes the page template and the Pages runtimes as 16.4.5 does, and the App
    // Router ones anew: its header change reaches only those.
    expect([previous?.version, latest?.version]).toStrictEqual(['16.4.5', '16.4.6']);

    for (const shared of [template, pages]) {
      expect(latest?.source(shared)).toBe(previous?.source(shared));
      expect(isForeignReleaseSource(latest!, shared, previous?.source(shared) ?? '')).toBe(false);
    }

    expect(latest?.source(appRoute)).not.toBe(previous?.source(appRoute));
    expect(isForeignReleaseSource(latest!, appRoute, previous?.source(appRoute) ?? '')).toBe(true);
    expect(nativeNextReleaseOf(latest!.packageJsonSha256, '16.4.6')).toBe(latest);
    expect(nativeNextReleaseOf(previous!.packageJsonSha256, '16.4.6')).toBeUndefined();
  });

  it('keeps every release pin immutable to the code that imports it', () => {
    const [older] = NATIVE_NEXT_RELEASES;
    const runtime = 'dist/compiled/next-server/pages-turbo.runtime.prod.js';
    const pinned = older?.source(runtime);
    const pairs = older?.sources ?? [];

    expect(Object.isFrozen(NATIVE_NEXT_RELEASES)).toBe(true);
    expect(NATIVE_NEXT_RELEASES.every((release) => Object.isFrozen(release))).toBe(true);
    expect(Object.isFrozen(pairs)).toBe(true);
    expect(pairs.every((pair) => Object.isFrozen(pair))).toBe(true);
    expect(() => {
      (pairs.find(([relative]) => relative === runtime) as [string, string])[1] = 'f'.repeat(64);
    }).toThrow(TypeError);
    expect(older?.source(runtime)).toBe(pinned);
  });

  it('pins the sources 16.5.0 changed for each release, and 16.4.3 to 16.4.6 alike', () => {
    const latest = releaseOf('16.5.0');
    const earlier = NATIVE_NEXT_RELEASES.filter(({ version }) => version.startsWith('16.4.'));

    expect(earlier.map(({ version }) => version)).toStrictEqual([
      '16.4.3',
      '16.4.4',
      '16.4.5',
      '16.4.6',
    ]);

    for (const relative of LATER) {
      const shared = earlier[0]?.source(relative);

      expect(isReleasePath(relative)).toBe(true);
      expect(earlier.map((candidate) => candidate.source(relative))).toStrictEqual(
        earlier.map(() => shared),
      );
      expect(latest.source(relative)).not.toBe(shared);
      expect(isForeignReleaseSource(latest, relative, shared ?? '')).toBe(true);
      expect(isForeignReleaseSource(earlier[0]!, relative, latest.source(relative) ?? '')).toBe(
        true,
      );
    }

    expect(nativeNextReleaseOf(latest.packageJsonSha256, '16.5.0')).toBe(latest);
    expect(nativeNextReleaseOf(latest.packageJsonSha256, '16.4.6')).toBeUndefined();
  });

  it('takes the sources 16.5.1 publishes as 16.5.0 does as either one’s own', () => {
    const previous = releaseOf('16.5.0');
    const latest = releaseOf('16.5.1');
    const appPage: readonly string[] = PAGE_RUNTIMES.map(
      (name) => `${RUNTIME}${name}.runtime.prod.js`,
    );
    const alike = latest.sources
      .map(([relative]) => relative)
      .filter((relative) => !appPage.includes(relative));

    // 16.5.1 changes no reviewed source but the four App Router page runtimes, each of which
    // embeds the release's version string; every other one, `LATER` among them, is 16.5.0's bytes.
    expect([alike.length, LATER.filter((relative) => !alike.includes(relative))]).toStrictEqual([
      17,
      [],
    ]);
    expect(
      alike.filter((relative) => {
        return (
          latest.source(relative) !== previous.source(relative) ||
          !ownSource(latest, relative, previous)
        );
      }),
    ).toStrictEqual([]);
    expect(
      appPage.map((relative) => {
        return [
          latest.source(relative) === previous.source(relative),
          ownSource(latest, relative, previous),
          ownSource(previous, relative, latest),
        ];
      }),
    ).toStrictEqual(appPage.map(() => [false, false, false]));
    expect([
      nativeNextReleaseOf(latest.packageJsonSha256, '16.5.1'),
      nativeNextReleaseOf(previous.packageJsonSha256, '16.5.1'),
      nativeNextReleaseOf(latest.packageJsonSha256, '16.5.0'),
    ]).toStrictEqual([latest, undefined, undefined]);
  });

  it.each([
    ['16.5.1', '16.5.0'],
    ['16.5.3', '16.5.2'],
  ] as const)(
    'finds the published %s App Router page runtimes to be those of %s but for the version',
    (latest, previous) => {
      for (const name of PAGE_RUNTIMES) {
        const relative = `${RUNTIME}${name}.runtime.prod.js`;
        const before = path.join(installed(previous), relative);
        const after = path.join(installed(latest), relative);

        expect(
          [before, after].map((file) => versionCounts(file, [previous, latest])),
        ).toStrictEqual([
          [2, 0],
          [0, 2],
        ]);
        expect(readFileSync(after, 'utf8').replaceAll(latest, () => previous)).toBe(
          readFileSync(before, 'utf8'),
        );
      }
    },
  );

  it('pins 16.5.2’s own twelve server runtimes, and every other source as 16.5.1 does', () => {
    const previous = releaseOf('16.5.1');
    const latest = releaseOf('16.5.2');
    const relatives = latest.sources.map(([relative]) => relative);
    const runtimes = relatives.filter((relative) => relative.startsWith(RUNTIME));
    const alike = relatives.filter((relative) => !relative.startsWith(RUNTIME));

    expect(runtimes).toHaveLength(12);
    expect(new Set(alike)).toStrictEqual(
      new Set(['dist/build/templates/app-page-runtime.js', ...LATER]),
    );
    expect(
      alike.filter((relative) => latest.source(relative) !== previous.source(relative)),
    ).toStrictEqual([]);
    expect(
      runtimes.filter(
        (relative) =>
          ownSource(latest, relative, previous) || ownSource(previous, relative, latest),
      ),
    ).toStrictEqual([]);
    expect([
      nativeNextReleaseOf(latest.packageJsonSha256, '16.5.2'),
      nativeNextReleaseOf(previous.packageJsonSha256, '16.5.2'),
      nativeNextReleaseOf(latest.packageJsonSha256, '16.5.1'),
    ]).toStrictEqual([latest, undefined, undefined]);
  });

  it('pins 16.5.3’s own App Router page runtimes, and every other source as 16.5.2 does', () => {
    const previous = releaseOf('16.5.2');
    const latest = releaseOf('16.5.3');
    const own = latest.sources
      .map(([relative]) => relative)
      .filter((relative) => latest.source(relative) !== previous.source(relative));

    expect(NATIVE_NEXT_RELEASES.at(-1)).toBe(latest);
    expect(new Set(own)).toStrictEqual(
      new Set(PAGE_RUNTIMES.map((name) => `${RUNTIME}${name}.runtime.prod.js`)),
    );
    expect(
      own.filter(
        (relative) =>
          ownSource(latest, relative, previous) || ownSource(previous, relative, latest),
      ),
    ).toStrictEqual([]);
    expect([
      nativeNextReleaseOf(latest.packageJsonSha256, '16.5.3'),
      nativeNextReleaseOf(previous.packageJsonSha256, '16.5.3'),
      nativeNextReleaseOf(latest.packageJsonSha256, '16.5.2'),
    ]).toStrictEqual([latest, undefined, undefined]);
  });

  it.each(['16.5.2', '16.5.3'])(
    'finds no %s runtime to ask its rewrite matcher for every value of a repeated key',
    (version) => {
      const root = installed(version);
      const runtimes = releaseOf(version)
        .sources.map(([relative]) => relative)
        .filter((relative) => relative.startsWith(RUNTIME));
      const texts = runtimes.map((relative) => readFileSync(path.join(root, relative), 'utf8'));

      // The mode's name stands once in each, in the matcher's own comparison: no call passes it.
      expect(texts.map((text) => text.split('"every-value"').length - 1)).toStrictEqual(
        texts.map(() => 1),
      );
      expect(texts.every((text) => /"every-value"===\w+&&Array\.isArray\(/u.test(text))).toBe(true);
    },
  );

  it.each(INSTALLED.filter(({ version }) => version !== '16.4.3'))(
    'publishes in $version the fast-jwt, ws and require hook bytes the guards qualify',
    ({ root }) => {
      const actual = Object.fromEntries(
        Object.keys(GUARDED).map((relative) => [relative, sha256(path.join(root, relative))]),
      );

      expect(actual).toStrictEqual(GUARDED);
    },
  );

  it('names a release by its exact package bytes and version together', () => {
    const [older, newer] = NATIVE_NEXT_RELEASES;

    expect(nativeNextReleaseOf(older!.packageJsonSha256, '16.4.3')).toBe(older);
    expect(nativeNextReleaseOf(newer!.packageJsonSha256, '16.4.4')).toBe(newer);
    expect(nativeNextReleaseOf(older!.packageJsonSha256, '16.4.4')).toBeUndefined();
    expect(nativeNextReleaseOf('f'.repeat(64), '16.4.3')).toBeUndefined();
    expect(nativeNextReleaseAt('/no/such/next')).toBeUndefined();
  });
});
