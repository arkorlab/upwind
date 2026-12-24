import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { createAdapter } from '../src/index.ts';
import { reportWhatTravels } from '../src/what-travels.ts';

/** What a build says of what it carries, once it is written, on either target. */

type Build = Parameters<NonNullable<NextAdapter['onBuildComplete']>>[0];

const NEW = '16.5.3';
const nothing = { exported: false, prerenders: [], edgeEntries: [] };

/** A project directory of a test's own, with the build output `next build` leaves in it. */
function builtProject(): string {
  const temporary = realpathSync(tmpdir());
  const projectDir = mkdtempSync(path.join(temporary, 'upwind-native-said-'));
  onTestFinished(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });
  mkdirSync(path.join(projectDir, '.next'));
  writeFileSync(path.join(projectDir, 'package.json'), '{}');
  return projectDir;
}

/** As much of what `next build` hands over for an application without a route as an adapter reads. */
function handedOver(projectDir: string, nextVersion: string, output?: 'export'): Build {
  return {
    projectDir,
    distDir: path.join(projectDir, '.next'),
    repoRoot: projectDir,
    buildId: 'build',
    nextVersion,
    config: { output, basePath: '', cacheLife: {}, experimental: {} },
    routing: {
      beforeMiddleware: [],
      beforeFiles: [],
      afterFiles: [],
      dynamicRoutes: [],
      onMatch: [],
      fallback: [],
      rsc: {},
      shouldNormalizeNextData: false,
    },
    outputs: {
      appPages: [],
      appRoutes: [],
      pages: [],
      pagesApi: [],
      prerenders: [],
      staticFiles: [],
    },
  } as unknown as Build;
}

/** What the build warned of, in order. */
function said(): unknown[] {
  return vi.mocked(console.warn).mock.calls.map(([message]: unknown[]) => message);
}

describe('what a build says it carries', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    ['cloudflare', "travels in the Function's own edge bundle"],
    ['node', "runs from the server's own edge bundle"],
  ] as const)('names the routes on the edge runtime for %s', (target, where) => {
    const edgeEntries = [{ id: '/api/og' }, { id: '/legacy' }];

    reportWhatTravels({ ...nothing, target, nextVersion: NEW, edgeEntries });

    expect(said()).toStrictEqual([expect.stringContaining('edge runtime: /api/og, /legacy. ')]);
    expect(said()).toStrictEqual([expect.stringContaining(where)]);
  });

  it.each(['cloudflare', 'node'] as const)(
    'says for %s that Next.js 16.2 classified no prerender',
    (target) => {
      const prerenders = [{ routeType: undefined }, { routeType: undefined }];

      reportWhatTravels({ ...nothing, target, nextVersion: '16.2.9', prerenders });

      expect(said()[0]).toContain('Next.js 16.2.9 does not classify its prerenders');
      expect(said()[0]).toContain('2 prerenders');
    },
  );

  it('says nothing of a build with none of it', () => {
    const prerenders = [{ routeType: 'page' as const }, { routeType: undefined }];

    reportWhatTravels({ ...nothing, target: 'cloudflare', nextVersion: NEW, prerenders });
    reportWhatTravels({ ...nothing, target: 'node', nextVersion: NEW, prerenders });

    expect(said()).toStrictEqual([]);
  });

  /** The Node build writes an artifact of its own, and ends by saying the same of it. */
  describe('at the end of a Node build', () => {
    beforeEach(() => {
      vi.stubEnv('UPWIND_BUILD_TARGET', '');
      vi.stubEnv('NEXT_DEPLOYMENT_ID', 'dpl_4Fixture2Minima1AppXy');
      vi.spyOn(console, 'log').mockImplementation(vi.fn());
    });

    it.each(['export', undefined] as const)('warns of an outdated Next.js (%s)', async (output) => {
      const build = handedOver(builtProject(), '16.5.1', output);

      await createAdapter({ target: 'node' }).onBuildComplete?.(build);

      expect(said()).toStrictEqual([
        expect.stringContaining('Next.js 16.5.1 is older than 16.5.2, the first release'),
      ]);
    });

    it("says what the project's own cache handler is not handed", async () => {
      const projectDir = builtProject();
      const recorded = { config: { cacheHandler: '../handler.cjs', cacheHandlers: {} } };
      writeFileSync(path.join(projectDir, 'handler.cjs'), 'module.exports = class {};');
      writeFileSync(
        path.join(projectDir, '.next/required-server-files.json'),
        JSON.stringify(recorded),
      );

      await createAdapter({ target: 'node' }).onBuildComplete?.(handedOver(projectDir, NEW));

      expect(said()).toStrictEqual([
        expect.stringMatching(
          /own cache handler: cacheHandler \(\.\.\/handler\.cjs\)\..*pages stay/u,
        ),
      ]);
    });
  });
});
