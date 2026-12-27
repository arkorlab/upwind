import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { aliasBuiltinWorlds, refuseOtherWorld } from '../src/workflow.ts';

type Config = Parameters<typeof aliasBuiltinWorlds>[0];
interface WebpackConfig {
  readonly resolve: { readonly alias: Record<string, string>; readonly extensions: string[] };
  readonly cache?: { readonly type: 'filesystem'; readonly version: string };
}

const [LOCAL, VERCEL] = ['@workflow/world-local', '@workflow/world-vercel'];

/** A hook that changes nothing, as `withWorkflow` leaves one on every config. */
const hook = (given: WebpackConfig): WebpackConfig => given;

/** What Next.js hands to Webpack once the config's hook is done with it. */
function hooked(config: Config, given: WebpackConfig): WebpackConfig {
  return (config.webpack as unknown as typeof hook)(given);
}

/** What Webpack is told to resolve. */
function resolved(config: Config, alias: Record<string, string> = {}): WebpackConfig['resolve'] {
  return hooked(config, { resolve: { alias, extensions: ['.js'] } }).resolve;
}

describe('the Worlds the Workflow SDK brings, which a Function cannot run', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'upwind-workflow-worlds-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function install(version: string): Promise<void> {
    const sdk = path.join(directory, 'node_modules/workflow');
    await mkdir(sdk, { recursive: true });
    await writeFile(path.join(sdk, 'package.json'), JSON.stringify({ name: 'workflow', version }));
  }

  const file = (name: string): string => path.join(directory, '.arkor', name);

  it('are replaced under Turbopack by modules that say so', async () => {
    await install('5.13.2');
    const config: Config = {};
    await aliasBuiltinWorlds(config, directory, '.arkor');

    expect(config.turbopack?.resolveAlias).toStrictEqual({
      [LOCAL]: './.arkor/workflow-world-local.mjs',
      [VERCEL]: './.arkor/workflow-world-vercel.mjs',
    });
    await expect(readFile(file('workflow-world-local.mjs'), 'utf8')).resolves.toContain(
      `${LOCAL} cannot run in a Function`,
    );
  });

  it('are replaced under Webpack too, whole names alone', async () => {
    await install('5.13.2');
    const config: Config = { webpack: hook };
    await aliasBuiltinWorlds(config, directory, '.arkor');

    // `$` ends the name: the SDK reads `@workflow/world-vercel/run-id`, which is no World.
    expect(resolved(config, { react: 'vendored' })).toStrictEqual({
      alias: {
        react: 'vendored',
        [`${LOCAL}$`]: file('workflow-world-local.mjs'),
        [`${VERCEL}$`]: file('workflow-world-vercel.mjs'),
      },
      extensions: ['.js'],
    });
  });

  // Webpack asks its cache where a request leads before any alias: that of a plain `next build` has
  // the Worlds themselves.
  it('are not taken from what Webpack kept of a build without the replacements', async () => {
    await install('5.13.2');
    const config: Config = { webpack: hook };
    await aliasBuiltinWorlds(config, directory, '.arkor');
    const { cache } = hooked(config, {
      resolve: { alias: {}, extensions: [] },
      cache: { type: 'filesystem', version: 'next|16.5.3' },
    });

    expect(cache).toStrictEqual({
      type: 'filesystem',
      version: `next|16.5.3|${LOCAL}|${VERCEL}`,
    });
  });

  it('are the project’s where it aliased either name itself', async () => {
    await install('5.13.2');
    const config: Config = {
      turbopack: { resolveAlias: { [LOCAL]: './mine.js' } },
      webpack: hook,
    };
    await aliasBuiltinWorlds(config, directory, '.arkor');

    expect(config.turbopack?.resolveAlias).toStrictEqual({
      [LOCAL]: './mine.js',
      [VERCEL]: './.arkor/workflow-world-vercel.mjs',
    });
    expect(resolved(config, { [LOCAL]: '/mine.js' }).alias).toStrictEqual({
      [LOCAL]: '/mine.js',
      [`${VERCEL}$`]: file('workflow-world-vercel.mjs'),
    });
  });

  it('give a config without a Webpack hook none, which would take its build workers away', async () => {
    await install('5.13.2');
    const config: Config = {};
    await aliasBuiltinWorlds(config, directory, '.arkor');

    expect(config.webpack).toBeUndefined();
  });

  it('are left to a project without the SDK', async () => {
    const config: Config = {};
    await aliasBuiltinWorlds(config, directory, '.arkor');

    expect(config).toStrictEqual({});
  });

  // It asks its Worlds for more than the replacement has: the build would stop at an import rather
  // than at the message that names the release to install.
  it('are left to a release before 5', async () => {
    await install('4.8.19');
    const config: Config = {};
    await aliasBuiltinWorlds(config, directory, '.arkor');

    expect(config).toStrictEqual({});
  });
});

describe('the World a project names in `WORKFLOW_TARGET_WORLD`', () => {
  const WORLD = '/upwind/dist/shipped/workflow-world.mjs';

  beforeEach(() => {
    vi.stubEnv('UPWIND_WORKFLOW_WORLD_MODULE', WORLD);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is not passed over for upwind’s without a word', () => {
    vi.stubEnv('WORKFLOW_TARGET_WORLD', '@workflow/world-postgres');

    expect(() => {
      refuseOtherWorld(WORLD);
    }).toThrow(/names @workflow\/world-postgres.+not carried over.+WORKFLOW_TARGET_WORLD=local/u);
  });

  // `withWorkflow` writes `local` there itself, where the project names none.
  it.each(['', 'local', 'vercel', LOCAL, VERCEL])('is no choice of one where it is %j', (named) => {
    vi.stubEnv('WORKFLOW_TARGET_WORLD', named);

    expect(() => {
      refuseOtherWorld(WORLD);
    }).not.toThrow();
  });

  it.each([undefined, '/another-host/world.mjs'])(
    'is the business of a host that names %s, which upwind’s command did not',
    (worldModule) => {
      vi.stubEnv('WORKFLOW_TARGET_WORLD', '@workflow/world-postgres');

      expect(() => {
        refuseOtherWorld(worldModule);
      }).not.toThrow();
    },
  );
});
