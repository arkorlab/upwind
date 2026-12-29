import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { HTML_LIMITED_BOT_UA_RE_STRING } from 'next/dist/shared/lib/router/utils/is-bot.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import adapter, { createAdapter } from '../src/index.ts';
import { projectDirOf } from '../src/project-dir.ts';

/**
 * What the adapter says about the config before anything is compiled. This is where a setting the
 * host cannot honour has to be refused: `onBuildComplete` runs after the build, too late to
 * save the time, and a config that skips this hook is caught there instead.
 */

type ModifyConfig = NonNullable<NextAdapter['modifyConfig']>;
type Config = Parameters<ModifyConfig>[0];
type Context = Parameters<ModifyConfig>[1];

const BUILD = { phase: 'phase-production-build', projectDir: '/project' } as Context;

/**
 * Next.js hands the hook a config with its defaults already in, `experimental` among them — the
 * adapter reads `experimental.cpus` off it — so what a test leaves out is what Next.js would fill.
 *
 * Awaited: the hook may write a module of the host's into the build before it names it
 * (`clientInstrumentationSource`), so it is async whether or not a host asked for one.
 */
async function modify(config: Partial<Config>): Promise<Config> {
  return (await adapter.modifyConfig?.({ experimental: {}, ...config } as Config, BUILD))!;
}

/** What 16.2 hands the hook: its phase and its version, and no project directory. */
const RELEASE_16_2 = { phase: 'phase-production-build', nextVersion: '16.2.0' } as Context;

const nodeRequire = createRequire(import.meta.url);

/**
 * What 16.2's `next build` records before it loads the config: the directory it was given, in the
 * build context module of the Next.js that is running (`NextBuildContext`). A module by that name,
 * loaded for the length of `run` and taken out of the registry after.
 */
async function withRecordedBuildDir<T>(dir: string, run: () => T): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), 'adapter-build-context-'));
  const file = path.join(root, 'node_modules', 'next', 'dist', 'build', 'build-context.js');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `exports.NextBuildContext = { dir: ${JSON.stringify(dir)} };\n`);
  const loaded = nodeRequire.resolve(file);
  nodeRequire(loaded);
  try {
    return run();
  } finally {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- a module's registry entry is keyed by its path
    delete nodeRequire.cache[loaded];
    await rm(root, { recursive: true, force: true });
  }
}

describe('modifyConfig', () => {
  /** Before the build empties the directory, and whichever Next.js runs it. */
  it.each(['./public', 'public/../public', 'public/build'])(
    'refuses to build into the served public/: %s',
    async (distDir) => {
      await expect(modify({ distDir })).rejects.toThrow('distDir must not be public/ or inside it');
      // An export's is where the finished site goes; its build is written to `.next`.
      await expect(modify({ distDir, output: 'export' })).resolves.toMatchObject({ distDir });
    },
  );

  it('asks for content-addressed immutable assets, unless the project turned them off', async () => {
    expect((await modify({})).supportsImmutableAssets).toBe(true);
    expect((await modify({ supportsImmutableAssets: false })).supportsImmutableAssets).toBe(false);
  });

  /**
   * 16.2 hands a profile's `Infinity` over as it is, and the deployment reads its profiles from
   * JSON, which has no number for it. A later release has written it as `INFINITE_CACHE` already.
   */
  it("writes the `Infinity` of a cacheLife profile as Next.js's own number for it", async () => {
    const { INFINITE_CACHE } = await import('next/dist/lib/constants.js');
    const forever = { stale: 300, revalidate: Infinity, expire: Infinity };
    const rest = {
      default: { stale: 300, revalidate: 900, expire: INFINITE_CACHE },
      blog: { stale: 60, revalidate: 900 },
    };
    const cacheLife = { ...rest, forever };
    const config = await modify({ cacheLife });

    expect(config.cacheLife).toStrictEqual({
      ...rest,
      forever: { stale: 300, revalidate: INFINITE_CACHE, expire: INFINITE_CACHE },
    });
    // The project's own object is not written to.
    expect(cacheLife.forever).toStrictEqual({ stale: 300, revalidate: Infinity, expire: Infinity });
  });

  /**
   * 16.4 collapses the route table it hands an adapter by default: a dynamic page and its `.rsc` and
   * segment forms in one entry, a run of fallback shells in another. The bundle carries the table as
   * the build wrote it and reads it back where it needs a page's name (`pageRoutes`), so the option
   * is the application's: its default, and whatever the application set.
   */
  it("leaves the route table as Next.js's default collapses it", async () => {
    const { defaultConfig } = await import('next/dist/server/config-shared.js');
    // Next.js's own defaults, which its type for them declares apart from the complete config's.
    const defaults: unknown = { ...defaultConfig.experimental };
    const config = await modify({ experimental: defaults as Config['experimental'] });

    expect(defaultConfig.experimental.collapseAdapterRoutes).toBe(true);
    expect(config.experimental.collapseAdapterRoutes).toBe(true);
  });

  it('leaves the option off where the application turned it off', async () => {
    const config = await modify({
      experimental: { collapseAdapterRoutes: false } as Config['experimental'],
    });

    expect(config.experimental.collapseAdapterRoutes).toBe(false);
  });

  /** A release before 16.4 has no such option, and is handed none that its config would not know. */
  it('adds nothing to a release that has no such option', async () => {
    const config = await modify({});

    expect(Object.hasOwn(config.experimental, 'collapseAdapterRoutes')).toBe(false);
  });

  /**
   * 16.2 hands the hook its phase and its version and no project directory (16.3 added one), and
   * the hook needs one for the Workflow SDK's Worlds; `projectDirOf`, below, is where it comes from.
   */
  it('runs where a release names no project directory', async () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue('/nowhere');
    try {
      const hook = vi.fn();
      const withPlugin = createAdapter({ plugins: [{ name: 'observe', modifyConfig: hook }] });

      await expect(
        withPlugin.modifyConfig?.({ experimental: {} } as Config, RELEASE_16_2),
      ).resolves.toBeDefined();

      expect(hook).toHaveBeenCalledWith(expect.anything(), {
        ...RELEASE_16_2,
        projectDir: '/nowhere',
        target: 'cloudflare',
      });
    } finally {
      cwd.mockRestore();
    }
  });

  /**
   * A custom cache handler was refused here once, when the Function could not load a module by path.
   * It is bundled into the Function now (`cache-handlers.ts`), so the config is taken as it is, the
   * handler's path left where Next.js resolves and records it.
   */
  it('takes a custom cache handler, leaving its path to Next.js', async () => {
    const config = await modify({
      cacheHandler: '/app/cache-handler.js',
      cacheHandlers: { default: '/app/handler.js' },
    });

    expect(config.cacheHandler).toBe('/app/cache-handler.js');
    expect(config.cacheHandlers).toStrictEqual({ default: '/app/handler.js' });
  });

  it('takes one in a static export too, which loads no handler at all', async () => {
    await expect(
      modify({ output: 'export', cacheHandler: '/app/cache-handler.js' }),
    ).resolves.toBeDefined();
  });
});

/**
 * What Next.js 16.5 asks of the adapter it loads — the module's default export — once, before it
 * writes the outputs, and reads only as it returns: an answer that is a promise says nothing. A
 * release before it never asks.
 */
describe('getCapabilities', () => {
  type GetCapabilities = NonNullable<NextAdapter['getCapabilities']>;
  const ctx = { config: {} } as Parameters<GetCapabilities>[0];
  /** About 4.2 KB of names, as Next.js's own test of a list too long to declare under writes it. */
  const CUSTOM_BOTS_LIST = Array.from({ length: 400 }, (_, index) => `CustomBot${String(index)}`)
    .join('|')
    .slice(0, 4200);

  function capabilitiesFor(config: Record<string, unknown>): Parameters<GetCapabilities>[0] {
    return { config } as unknown as Parameters<GetCapabilities>[0];
  }

  afterEach(() => vi.unstubAllEnvs());

  it('declares a bypass on the method, on either target, as it returns', () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    const adapters = [
      adapter,
      createAdapter({ target: 'cloudflare' }),
      createAdapter({ target: 'node' }),
    ];

    for (const each of adapters) {
      const capabilities = each.getCapabilities?.(ctx);

      expect(capabilities).not.toBeInstanceOf(Promise);
      expect(capabilities).toStrictEqual({
        supportsPrerenderMethodBypass: true,
        supportsHtmlLimitedBotPrerenders: false,
      });
    }
  });

  /**
   * `supportsHtmlLimitedBotPrerenders` is declared under Cache Components alone, and only under a
   * list the edge judges itself of at most 4096 UTF-8 bytes — the bound Next.js holds a deployment
   * to (`test/e2e/app-dir/metadata-streaming-cache-components/custom-bots`, a list of about 4.2 KB).
   */
  it.each([
    ['Next.js’s own list, which loading the config fills in', HTML_LIMITED_BOT_UA_RE_STRING, true],
    ['no list at all', undefined, true],
    ['an application’s own list', 'MyBot|OtherBot', true],
    ['an application’s own list, as the RegExp it wrote', /MyBot|OtherBot/iu, true],
    ['a list of 4.2 KB', CUSTOM_BOTS_LIST, false],
    ['a list of 4096 characters past 4096 bytes', `MyBot|${'é'.repeat(4090)}`, false],
    ['a list the edge will not run', '(a+)+', false],
    ['a list that does not compile', '(', false],
  ])('declares a bot prerender, or not, under %s', (_name, htmlLimitedBots, declared) => {
    const capabilities = createAdapter({ target: 'cloudflare' }).getCapabilities?.(
      capabilitiesFor({ cacheComponents: true, htmlLimitedBots }),
    );

    expect(capabilities?.supportsHtmlLimitedBotPrerenders).toBe(declared);
  });

  it('measures the list too long to declare under at 4.2 KB', () => {
    expect(new TextEncoder().encode(CUSTOM_BOTS_LIST).byteLength).toBe(4200);
  });

  /**
   * What the hook answered is held to the outputs once, by the build it was asked for: one that
   * still bypasses a prerender for the list says so, and the answer is not kept for a build after
   * it that was never asked (a release before 16.5).
   */
  it('holds its answer to the build it was asked for, and to that build alone', async () => {
    vi.stubEnv('UPWIND_BUILD_TARGET', '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    const each = createAdapter({ target: 'node' });
    const config = { cacheComponents: true, htmlLimitedBots: 'MyBot' };
    const kept = {
      id: '/ppr',
      pathname: '/ppr',
      config: { bypassFor: [{ type: 'header', key: 'user-agent', value: '.*(?:MyBot).*' }] },
    };
    // Stopped before anything is written: a Go Proxy is refused on this target.
    const build = {
      config,
      nextVersion: '16.5.0',
      outputs: { middleware: { runtime: 'go' }, appRoutes: [], prerenders: [kept] },
    } as unknown as Parameters<NonNullable<NextAdapter['onBuildComplete']>>[0];

    const declared = each.getCapabilities?.(capabilitiesFor(config));

    expect(declared?.supportsHtmlLimitedBotPrerenders).toBe(true);
    await expect(each.onBuildComplete?.(build)).rejects.toThrow('Go Proxy');
    await expect(each.onBuildComplete?.(build)).rejects.toThrow('Go Proxy');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('supportsHtmlLimitedBotPrerenders');

    warn.mockRestore();
  });

  it('declares no bot prerender without Cache Components', () => {
    const each = createAdapter({ target: 'cloudflare' });

    for (const cacheComponents of [false, undefined]) {
      const config = { cacheComponents, htmlLimitedBots: HTML_LIMITED_BOT_UA_RE_STRING };

      expect(each.getCapabilities?.(capabilitiesFor(config))).toStrictEqual({
        supportsPrerenderMethodBypass: true,
        supportsHtmlLimitedBotPrerenders: false,
      });
    }
  });
});

/**
 * 16.2 hands `modifyConfig` no project directory, but its `next build` has recorded the one it was
 * given by the time the hook runs: `next build apps/site` from the root of a repository is a build
 * of `apps/site`, whether the project has a config of its own or takes the root's.
 */
describe('projectDirOf', () => {
  it('uses the app named by upwind dev on 16.2 and the directory Next.js supplies since 16.3', () => {
    const dev = { ...RELEASE_16_2, phase: 'phase-development-server' } as const;
    const dir = path.resolve('apps/site');
    vi.stubEnv('UPWIND_PROJECT_DIR', dir);
    try {
      expect(projectDirOf(dev)).toBe(dir);
      expect(projectDirOf({ ...dev, nextVersion: '16.3.0', projectDir: '/other' })).toBe('/other');

      vi.stubEnv('UPWIND_PROJECT_DIR', undefined);

      expect(projectDirOf(dev)).toBe(process.cwd());
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('takes the directory a 16.2 build recorded, wherever the build runs from', async () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue('/repo');
    try {
      await expect(
        withRecordedBuildDir('/repo/apps/site', () => projectDirOf(RELEASE_16_2)),
      ).resolves.toBe('/repo/apps/site');
    } finally {
      cwd.mockRestore();
    }
  });

  it('takes the working directory where no build has recorded one', () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue('/repo/apps/site');
    try {
      expect(projectDirOf(RELEASE_16_2)).toBe('/repo/apps/site');
    } finally {
      cwd.mockRestore();
    }
  });

  it('takes the directory a release names over anything recorded', async () => {
    await expect(withRecordedBuildDir('/elsewhere', () => projectDirOf(BUILD))).resolves.toBe(
      '/project',
    );
  });
});
