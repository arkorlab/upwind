import { isId } from '@stayingupwind/core/util';
import type { NextAdapter } from 'next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deploymentId, nativeDeploymentIds } from '../src/deployment-id.ts';
import { createAdapter } from '../src/index.ts';

const VARIABLE = 'NEXT_DEPLOYMENT_ID';
const HOST = 'dpl_4Fixture2Minima1AppXy';
const NAMED = 'my-v1';

/** What the hook makes of the id Next.js read out of `next.config`, or took from the variable. */
async function read(
  named: unknown,
  target: 'cloudflare' | 'node' = 'cloudflare',
): Promise<unknown> {
  type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
  const config = await createAdapter({ target }).modifyConfig?.(
    { experimental: {}, deploymentId: named } as Parameters<ModifyConfig>[0],
    { phase: 'phase-production-build', projectDir: '/project' } as Parameters<ModifyConfig>[1],
  );
  return config?.deploymentId;
}

/**
 * The id a build carries, which Next.js takes from the project's `deploymentId` or from the
 * variable over it. The hook is handed the one it took, and `onBuildComplete` finds that one in the
 * variable: `next build` sets it from the config once it has read it.
 */
describe('the id a build carries', () => {
  beforeEach(() => {
    vi.stubEnv(VARIABLE, '');
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe('for Cloudflare', () => {
    it("is the build's own where the project names another, and the build says so", async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      const id = await read(NAMED);

      expect(isId('dpl', String(id))).toBe(true);
      expect(warn.mock.calls).toStrictEqual([
        [
          `@stayingupwind/adapter: \`deploymentId\` in next.config is my-v1, but each deployment on Cloudflare has an id of its own; using ${String(id)}.`,
        ],
      ]);
      // The bundle is written under the id that the pages and the code of the build carry.
      expect(deploymentId()).toBe(id);
    });

    it('is another in the next build', async () => {
      vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      const first = await read(NAMED);
      vi.stubEnv(VARIABLE, '');

      await expect(read(NAMED)).resolves.not.toBe(first);
    });

    /** The build and its workers read the config again, with the variable put over it. */
    it('is the same in every later read of the config, and said once', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      const id = await read(NAMED);

      await expect(read(process.env[VARIABLE])).resolves.toBe(id);

      expect(warn).toHaveBeenCalledTimes(1);
    });

    it("is the host's, and the project's where that is a deployment id", async () => {
      await expect(read(HOST)).resolves.toBe(HOST);

      expect(process.env[VARIABLE]).toBe('');

      vi.stubEnv(VARIABLE, HOST);

      await expect(read(HOST)).resolves.toBe(HOST);

      expect(deploymentId()).toBe(HOST);
    });

    it.each([undefined, '', 'my.v1', 1])(
      'is not made up in place of what Next.js refuses, or reads as none: %s',
      async (named) => {
        await expect(read(named)).resolves.toBe(named);

        expect(process.env[VARIABLE]).toBe('');
      },
    );

    it('is no other name in the variable, which is refused by its own', async () => {
      vi.stubEnv(VARIABLE, NAMED);

      await expect(read(NAMED)).resolves.toBe(NAMED);

      expect(() => deploymentId()).toThrow(
        'NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got my-v1',
      );
    });
  });

  describe('for Node.js', () => {
    /** The server keeps its cache under the second: the next build must not find it there. */
    it.each([NAMED, HOST])(
      "is the project's as it is named, beside one of the build's own: %s",
      async (named) => {
        await expect(read(named, 'node')).resolves.toBe(named);

        vi.stubEnv(VARIABLE, named);
        const first = nativeDeploymentIds();
        const second = nativeDeploymentIds();

        expect([first.application, second.application]).toStrictEqual([named, named]);
        expect(isId('dpl', first.build)).toBe(true);
        expect(new Set([first.build, named, second.build]).size).toBe(3);
      },
    );

    it("is the build's own where nobody names one, and the build says so", () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
      const { application, build } = nativeDeploymentIds();

      expect(isId('dpl', application)).toBe(true);
      expect(build).toBe(application);
      expect(warn.mock.calls).toStrictEqual([
        [
          `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using ${build}. Assets will not carry a deployment id.`,
        ],
      ]);
    });
  });
});
