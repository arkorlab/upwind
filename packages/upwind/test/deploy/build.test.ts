import {
  UPWIND_CACHE_HOST_MODULE_ENV,
  UPWIND_UNSHIPPED_OUTPUTS_ENV,
  UPWIND_WORKFLOW_WORLD_MODULE_ENV,
} from '@stayingupwind/core/paas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuildOptions } from '../../src/build/args.ts';
import type { BuildRun } from '../../src/build/run.ts';
import { buildForDeploy, readBuildNote } from '../../src/deploy/build.ts';
import { runDeploy } from '../../src/deploy/command.ts';
import { cacheHostEntry, workflowWorldEntry } from '../../src/deploy/shipped.ts';
import { ownVersion } from '../../src/manifest.ts';
import { bundleOf, deployableFunction, projectDir, writeBundle } from './bundle.ts';
import { projectWith } from './project.ts';

/**
 * A deploy's build, with `next build` replaced by what it leaves behind: the bundle of the
 * deployment it was told to build, or — for an adapter that writes none — nothing at all.
 */
const builds = vi.hoisted(() => ({ runs: [] as BuildRun[], writes: true }));
/** What each build was asked for: the project, and the bundler where one was named. */
const asked = vi.hoisted(() => [] as BuildOptions[]);

vi.mock(import('../../src/build/run.ts'), async () => {
  const helpers = await import('./bundle.ts');
  return {
    spawnBuild: (options: BuildOptions, run?: BuildRun): Promise<number> => {
      builds.runs.push(run ?? {});
      asked.push(options);
      const deploymentId = run?.extraEnv?.['NEXT_DEPLOYMENT_ID'];
      if (deploymentId !== undefined && builds.writes) {
        const app = helpers.deployableFunction(options.projectDir);
        helpers.writeBundle(options.projectDir, helpers.bundleOf(app, { deploymentId }));
      }
      return Promise.resolve(0);
    },
  };
});

async function project(): Promise<string> {
  const dir = projectDir();
  projectWith({ dir, adapterVersion: await ownVersion(), packageName: 'shop' });
  return dir;
}

describe("a deploy's build", () => {
  let errors: string[];

  beforeEach(() => {
    builds.runs = [];
    asked.length = 0;
    builds.writes = true;
    errors = [];
    vi.spyOn(console, 'error').mockImplementation((text: string) => {
      errors.push(text);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds the deployment it chose, with the runtime cache's host and the workflow World's client in every Function", async () => {
    const dir = await project();
    const built = await buildForDeploy(dir);
    const deploymentId = 'deploymentId' in built ? built.deploymentId : undefined;

    expect(deploymentId).toMatch(/^dpl_/u);

    expect(builds.runs).toStrictEqual([
      {
        forDeploy: true,
        extraEnv: {
          NEXT_DEPLOYMENT_ID: deploymentId,
          [UPWIND_CACHE_HOST_MODULE_ENV]: cacheHostEntry(),
          [UPWIND_WORKFLOW_WORLD_MODULE_ENV]: workflowWorldEntry(),
          [UPWIND_UNSHIPPED_OUTPUTS_ENV]: 'prefetch-segments',
        },
      },
    ]);
    await expect(readBuildNote(dir)).resolves.toMatchObject({ deploymentId });
  });

  it('vouches for no bundle the build did not write', async () => {
    const dir = await project();
    writeBundle(dir, bundleOf(deployableFunction(dir)));
    builds.writes = false;

    await expect(buildForDeploy(dir)).resolves.toStrictEqual({ exitCode: 1 });
    await expect(readBuildNote(dir)).resolves.toBeUndefined();
    expect(errors).toStrictEqual([
      expect.stringMatching(/the project's next\.config has to name/u),
    ]);
  });

  it('plans the deployment it built', async () => {
    const dir = await project();
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    const options = {
      projectDir: dir,
      prebuilt: false,
      buildOnly: false,
      envFiles: [],
      keep: undefined,
      message: undefined,
      dryRun: true,
      resetCacheKey: false,
    };

    await expect(runDeploy(options, undefined)).resolves.toBe(0);

    const deploymentId = builds.runs[0]?.extraEnv?.['NEXT_DEPLOYMENT_ID'];

    expect(printed[0]).toBe(`upwind: shop, deployment ${String(deploymentId)}`);
    expect(errors).toStrictEqual([]);
  });

  it('builds with webpack where --webpack asked for it, and as Next.js chooses where not', async () => {
    const dir = await project();
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text: string) => {
      printed.push(text);
    });
    const options = {
      projectDir: dir,
      prebuilt: false,
      buildOnly: false,
      envFiles: [],
      keep: undefined,
      message: undefined,
      dryRun: true,
      resetCacheKey: false,
    };

    await expect(runDeploy({ ...options, webpack: true }, undefined)).resolves.toBe(0);
    await expect(runDeploy(options, undefined)).resolves.toBe(0);

    expect(asked).toStrictEqual([{ projectDir: dir, webpack: true }, { projectDir: dir }]);
    // The same build for a deploy either way: its id, the cache host, the prefetch segments left out.
    expect(Object.keys(builds.runs[0]?.extraEnv ?? {})).toStrictEqual(
      Object.keys(builds.runs[1]?.extraEnv ?? {}),
    );
    // What builds it again is named with the bundler it was built with: without the flag the next
    // run would build with Turbopack.
    expect(printed.filter((line) => line.includes('builds it again'))).toStrictEqual([
      '  next: `upwind deploy --prebuilt` deploys this same build; `upwind deploy --webpack` builds it again',
      '  next: `upwind deploy --prebuilt` deploys this same build; `upwind deploy` builds it again',
    ]);
    expect(errors).toStrictEqual([]);
  });
});
