import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  CLOUDFLARE_WORKFLOW_BUNDLE_VERSION,
  type DeploymentBundle,
} from '@stayingupwind/core/bundle';
import type { CheckResult, LocalStack, OnDemandResult, StackOptions } from '@stayingupwind/local';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FAILED_SINCE, noteFailedBuild } from '../../src/build/failed.ts';
import type { CheckResult as PathResult, DeployCheck } from '../../src/deploy/path-checks.ts';
import { BUNDLE_PATH } from '../../src/deploy/preflight.ts';
import { ownVersion } from '../../src/manifest.ts';
import { finishJson, resetJsonOutput, startJsonOutput } from '../../src/output.ts';
import type { PreviewOptions } from '../../src/preview/args.ts';
import type { CheckOptions } from '../../src/preview/checks.ts';
import { runPreview } from '../../src/preview/command.ts';
import type { CronJobsInput } from '../../src/preview/crons.ts';
import {
  bundleOf,
  deployableFunction,
  functionOf,
  moduleOf,
  projectDir,
  writeBundle,
} from '../deploy/bundle.ts';
import { projectWith } from '../deploy/project.ts';

/**
 * What `upwind preview` makes of a project around the stack, with the stack itself stood in for:
 * what it is started with, what it warns of, and what a check exits with.
 */

const local = vi.hoisted(() => {
  return {
    started: [] as StackOptions[],
    check: (): Promise<CheckResult> => Promise.resolve({ checked: 3, failures: [], skipped: [] }),
    onDemand: (): Promise<OnDemandResult> =>
      Promise.resolve({ checked: 0, failures: [], notAsked: [] }),
    disposed: 0,
  };
});

/**
 * The paths of `deploy.checks`, as asked: failing as the test says, or — `held` — answered only once
 * the asking is stopped, which is then noted.
 */
const paths = vi.hoisted(() => ({ failures: [] as string[], held: false, stopped: false }));

vi.mock(import('@stayingupwind/local'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    startStack: (options: StackOptions) => {
      local.started.push(options);
      return Promise.resolve({
        url: new URL('http://localhost:3000/'),
        deploymentId: 'dpl_previewed',
        dispose: () => {
          local.disposed += 1;
          return Promise.resolve();
        },
      } as unknown as LocalStack);
    },
    checkStack: () => local.check(),
    checkOnDemand: () => local.onDemand(),
  };
});

/** The cron jobs a serving preview was asked to fire, and how often they were stopped. */
const crons = vi.hoisted(() => ({ started: [] as CronJobsInput[], stopped: 0 }));

vi.mock(import('../../src/preview/crons.ts'), () => {
  return {
    startCronJobs: (input: CronJobsInput) => {
      crons.started.push(input);
      return {
        next: input.jobs.map(({ schedule }) => ({ schedule, at: Date.UTC(2026, 9, 26, 12, 5) })),
        stop: () => {
          crons.stopped += 1;
          return Promise.resolve();
        },
      };
    },
  };
});

vi.mock(import('../../src/preview/checks.ts'), () => {
  return {
    checkedPaths: (_site: URL, asked: readonly DeployCheck[]) => {
      const results = asked.map((check): PathResult => {
        const at = typeof check === 'string' ? check : check.path;
        const reason = paths.failures.find((failure) => failure.startsWith(`${at} `));
        return { path: at, expect: undefined, status: 200, ok: reason === undefined, reason };
      });
      return Promise.resolve(results);
    },
    failedChecks: (_site: URL, _asked: readonly DeployCheck[], options?: CheckOptions) => {
      if (!paths.held) {
        return Promise.resolve(paths.failures);
      }
      return new Promise<string[]>((resolve) => {
        options?.signal?.addEventListener('abort', () => {
          paths.stopped = true;
          resolve([]);
        });
      });
    },
  };
});

/** A project configured as the test says, with a build of one Function; or of what the test changes. */
async function project(
  config: unknown,
  build: { readonly cacheHost?: boolean; readonly bundle?: Partial<DeploymentBundle> } = {},
): Promise<string> {
  const dir = projectDir();
  projectWith({ dir, adapterVersion: await ownVersion(), config });
  const app =
    build.cacheHost === false
      ? functionOf([moduleOf(dir, 'index.mjs', 'esm', 'export default {};')])
      : deployableFunction(dir);
  writeBundle(dir, bundleOf(app, build.bundle));
  return dir;
}

function checking(dir: string, envFiles: readonly string[] = []): PreviewOptions {
  return { projectDir: dir, port: 0, envFiles, check: true, crons: false };
}

describe('a preview around its stack', () => {
  let out: string[];
  /** What a console method prints, kept with the method's name. */
  const kept = (method: string) => {
    return (text: string): void => {
      out.push(`${method}: ${text}`);
    };
  };

  beforeEach(() => {
    local.started = [];
    local.disposed = 0;
    local.check = () => Promise.resolve({ checked: 3, failures: [], skipped: [] });
    local.onDemand = () => Promise.resolve({ checked: 0, failures: [], notAsked: [] });
    paths.failures = [];
    paths.held = false;
    paths.stopped = false;
    crons.started = [];
    crons.stopped = 0;
    out = [];
    vi.spyOn(console, 'log').mockImplementation(kept('log'));
    vi.spyOn(console, 'warn').mockImplementation(kept('warn'));
    vi.spyOn(console, 'error').mockImplementation(kept('error'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts the stack as the project's deploy section has it deployed", async () => {
    const dir = await project({
      file: undefined,
      deploy: {
        secrets: ['FROM_ENV'],
        hostnames: ['shop.example.com'],
        cspNonce: { mode: 'report-only' },
        storage: { UPWIND_D1: 'd1', CACHE: 'kv', UPLOADS: 'r2', ORDERS: 'd1' },
        images: true,
      },
    });
    const envFile = path.join(dir, 'preview.env');
    writeFileSync(envFile, 'FROM_FILE=file\n');
    vi.stubEnv('FROM_ENV', 'environment');

    await expect(runPreview(checking(dir, [envFile]))).resolves.toBe(0);

    expect(local.started).toHaveLength(1);
    expect(local.started[0]).toMatchObject({
      bundleDir: path.dirname(path.join(dir, BUNDLE_PATH)),
      port: 0,
      env: { FROM_FILE: 'file', FROM_ENV: 'environment' },
      hostnames: ['shop.example.com'],
      cspNonce: { mode: 'report-only', strictDynamic: false },
      storage: { kv: ['CACHE'], r2: ['UPLOADS'], d1: ['UPWIND_D1', 'ORDERS'] },
      images: true,
      // From this repository's sources: the stack bundles its own.
      scripts: undefined,
    });
    // A check leaves the signals to Miniflare: one stopped part way ends as a failure.
    expect(local.started[0]?.signals).toBeUndefined();
    expect(local.disposed).toBe(1);

    vi.unstubAllEnvs();
  });

  it('warns of what it serves otherwise than a deployment would', async () => {
    const dir = await project(
      { file: undefined, deploy: { storage: { UPWIND_D1: 'd1' }, images: true } },
      { cacheHost: false, bundle: { crons: [{ path: '/tick', schedule: '* * * * *' }] } },
    );
    const envFile = path.join(dir, 'preview.env');
    writeFileSync(envFile, 'PORT=1234\n');

    await expect(runPreview(checking(dir, [envFile]))).resolves.toBe(0);

    const warned = out.filter((line) => line.startsWith('warn: ')).join('\n');

    expect(warned).toMatch(/the app Function was built without the runtime cache's host/u);
    expect(warned).toMatch(
      /the storage deploy\.storage names — UPWIND_D1 \(d1\) — is bound to stores of the preview's own, empty as it starts/u,
    );
    expect(warned).toMatch(
      /the build declares 1 cron job, which a preview fires only with --crons/u,
    );
    expect(warned).toMatch(/PORT is among the secrets/u);
    // Transformed as deployed: nothing to say.
    expect(warned).not.toMatch(/images/u);
  });

  it('says what of the project is newer than its build', async () => {
    const dir = await project({ file: undefined });
    const builtAt = statSync(path.join(dir, BUNDLE_PATH)).mtime;
    const later = new Date(builtAt.getTime() + 60_000);
    const earlier = new Date(builtAt.getTime() - 60_000);
    mkdirSync(path.join(dir, 'app'), { recursive: true });
    for (const [file, at] of [
      ['app/page.tsx', later],
      ['next.config.ts', later],
      ['app/layout.tsx', earlier],
      ['next-env.d.ts', later],
    ] as const) {
      writeFileSync(path.join(dir, file), '');
      utimesSync(path.join(dir, file), at, at);
    }
    // What an install rewrote is no source of the project's.
    utimesSync(path.join(dir, 'node_modules/@stayingupwind/adapter/index.js'), later, later);
    utimesSync(path.join(dir, 'package.json'), earlier, earlier);

    await expect(runPreview(checking(dir))).resolves.toBe(0);

    expect(out).toContain(
      'warn: upwind: the build is older than 2 files of the project (next.config.ts, app/page.tsx), and serves them as they were before; build it again with `upwind build`',
    );
  });

  it('checks no build a later one failed over, and serves it with a warning', async () => {
    const dir = await project({ file: undefined });
    await noteFailedBuild(dir);

    await expect(runPreview(checking(dir))).resolves.toBe(1);
    expect(out).toContain(`error: upwind: ${FAILED_SINCE}`);
    expect(local.started).toStrictEqual([]);

    await expect(
      runPreview({ ...checking(dir), check: false }, { stopped: Promise.resolve() }),
    ).resolves.toBe(0);
    expect(out).toContain(`warn: upwind: ${FAILED_SINCE}`);
  });

  it('says a check that judged nothing says nothing', async () => {
    local.check = () => Promise.resolve({ checked: 0, failures: [], skipped: [] });

    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(0);
    expect(out.join('\n')).toContain('nothing of the build could be judged');
  });

  it('shares explicit local store kinds with a built native Workflow preview', async () => {
    const dir = await project({
      file: undefined,
      deploy: { storage: { DATA: 'kv', DB: 'd1', FILES: 'r2' } },
    });
    const app = deployableFunction(dir);
    writeBundle(
      dir,
      bundleOf(app, {
        v: CLOUDFLARE_WORKFLOW_BUNDLE_VERSION,
        routerReferences: 'one-pass',
        // eslint-disable-next-line unicorn/no-keyword-prefix -- Native registration metadata uses className.
        cloudflareWorkflows: [{ name: 'JOBS', module: 'jobs.ts', className: 'Jobs' }],
        functions: { app, cloudflareWorkflows: { JOBS: app } },
      }),
    );

    await expect(runPreview(checking(dir))).resolves.toBe(0);

    expect(local.started[0]?.storage).toStrictEqual({ kv: ['DATA'], d1: ['DB'], r2: ['FILES'] });
    expect(out.join('\n')).not.toMatch(/preview binds no storage/u);
  });

  it('refuses a secret a deploy would refuse, before any stack starts', async () => {
    const dir = await project({ file: undefined, deploy: { secrets: ['MISSING'] } });

    await expect(runPreview(checking(dir))).rejects.toThrow(/MISSING/u);
    expect(local.started).toHaveLength(0);
  });

  it('ends a passing check with 0, and says how much it asked', async () => {
    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(0);

    const summary = out.findIndex((line) => line.startsWith('log: upwind: dpl_previewed: '));

    // What it judged, and what it did not, apart; and never that it followed a link.
    expect(out.slice(summary, summary + 4)).toStrictEqual([
      'log: upwind: dpl_previewed: 3 of 3 answered as deployed; 1 of 1 deploy.checks answered',
      "log:   the build's routes, files and Functions: 3 requests judged — 3 passed, 0 failed; 0 not judged",
      'log:   deploy.checks: / 200, expected below 500 — passed',
      expect.stringMatching(
        /^log: {3}what the build lists was asked, in \d+ s; no link was followed$/u,
      ),
    ]);
  });

  it('says what a check did not judge, and why, without failing it', async () => {
    local.check = () => {
      return Promise.resolve({
        checked: 3,
        failures: [],
        skipped: [{ path: '/blog', reason: 'its 5 cookies: no request proves them' }],
      });
    };
    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(0);
    expect(out).toContain('log: upwind: /blog: not judged, its 5 cookies: no request proves them');
    expect(out).toContain(
      "log:   the build's routes, files and Functions: 3 requests judged — 3 passed, 0 failed; 1 not judged, for the reasons above",
    );
  });

  it('ends with 1 where a route answers otherwise than deployed', async () => {
    local.check = () => {
      return Promise.resolve({
        checked: 3,
        failures: [{ path: '/blog', reason: 'answered 500' }],
        skipped: [],
      });
    };
    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(1);
    expect(out).toContain('error: upwind: /blog: answered 500');
  });

  it('ends with 1 where the code of a Route Handler does not load, which no other check asks', async () => {
    const reason = 'answered 500 to OPTIONS: Error: it needs an addon';
    const failures = [{ path: '/api/thumbnail', reason }];
    local.onDemand = () => Promise.resolve({ checked: 2, failures, notAsked: [] });
    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(1);
    expect(out).toContain(`error: upwind: /api/thumbnail: ${reason}`);
    expect(out.join('\n')).toContain('5 requests judged — 4 passed, 1 failed');
  });

  it('does not judge a Route Handler that may read what only a deployment binds', async () => {
    const failures = [
      { path: '/api/jobs', reason: 'answered 500 to OPTIONS: TypeError: of undefined' },
    ];
    local.onDemand = () => Promise.resolve({ checked: 2, failures, notAsked: [] });
    const bindings = { HYPERDRIVE: { type: 'hyperdrive', id: '0'.repeat(32) } };
    const dir = await project({ file: undefined, deploy: { bindings } });

    await expect(runPreview(checking(dir))).resolves.toBe(0);
    expect(out.join('\n')).toContain('/api/jobs: not judged, answered 500 to OPTIONS');
    expect(out.join('\n')).toContain('4 requests judged — 4 passed, 0 failed; 1 not judged');
  });

  it('binds a store of its own in place of each the account holds, and judges what reads one', async () => {
    const bindings = {
      SESSIONS: { type: 'kv', id: '0'.repeat(32) },
      MEDIA: { type: 'r2', bucket: 'media-eu', jurisdiction: 'eu' },
      ORDERS: { type: 'd1', id: '00000000-0000-4000-8000-000000000000' },
    };
    const failures = [{ path: '/api/orders', reason: 'answered 500 to OPTIONS: TypeError' }];
    local.onDemand = () => Promise.resolve({ checked: 2, failures, notAsked: [] });
    const dir = await project({ file: undefined, deploy: { storage: { HITS: 'kv' }, bindings } });

    await expect(runPreview(checking(dir))).resolves.toBe(1);
    expect(local.started[0]?.storage).toStrictEqual({
      kv: ['HITS', 'SESSIONS'],
      r2: ['MEDIA'],
      d1: ['ORDERS'],
    });
    expect(out.join('\n')).toContain(
      "the stores deploy.bindings names — SESSIONS (kv), MEDIA (r2), ORDERS (d1) — are not the account's here",
    );
    // Nothing is missing here that a deployment has, so what fails is the build's own.
    expect(out).toContain('error: upwind: /api/orders: answered 500 to OPTIONS: TypeError');
    expect(out.join('\n')).not.toContain('are bound only once deployed');
  });

  it('refuses a secret under the name of a store the account holds', async () => {
    const bindings = { SESSIONS: { type: 'kv', id: '0'.repeat(32) } };
    const dir = await project({ file: undefined, deploy: { bindings } });
    const envFile = path.join(dir, 'preview.env');
    writeFileSync(envFile, 'SESSIONS=from-file\n');

    await expect(runPreview({ ...checking(dir), envFiles: [envFile] })).rejects.toThrow(
      /SESSIONS/u,
    );
    expect(local.started).toHaveLength(0);
  });

  it('names the routes whose answers it did not ask for, and passes for all that', async () => {
    const routes = ['/cart', '/api/a', '/api/b', '/api/c', '/api/d', '/api/e', '/blog/[slug]'];
    const notAsked = routes.map((route) => ({ path: route, reason: 'runs for each request' }));
    local.onDemand = () => Promise.resolve({ checked: 5, failures: [], notAsked });
    const dir = await project({ file: undefined });
    let printed = '';
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((text, ...rest) => {
      printed += String(text);
      const done = rest.at(-1);
      if (typeof done === 'function') {
        done();
      }
      return true;
    });
    startJsonOutput('preview');
    const exit = await runPreview(checking(dir));
    await finishJson(exit);
    resetJsonOutput();
    stdout.mockRestore();

    expect(exit).toBe(0);
    expect(out.join('\n')).toContain(
      'what these routes answer was not seen, as each runs for every request: /cart, /api/a, /api/b, /api/c, /api/d and 2 more — `upwind inspect <path>` asks for one',
    );
    expect(JSON.parse(printed)).toMatchObject({
      ok: true,
      build: { judged: 8, passed: 8, failed: 0, notJudged: 0 },
      notAsked,
    });
  });

  it('ends with 1 where a path of deploy.checks fails, as a deploy would not switch to it', async () => {
    paths.failures = ['/ was answered with 502'];
    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(1);
    expect(out).toContain('error: upwind: / was answered with 502');
  });

  it('opens the backstage of its stack for a check, and none while it serves', async () => {
    const dir = await project({ file: undefined });
    const { promise: served, resolve } = Promise.withResolvers<undefined>();

    await runPreview(checking(dir));
    await runPreview(
      { projectDir: dir, port: 0, envFiles: [], check: false, crons: false },
      {
        stopped: served,
        serving: () => {
          resolve(undefined);
        },
      },
    );

    expect(local.started.map((options) => options.backstage)).toStrictEqual([true, undefined]);
  });

  it("fires the build's cron jobs while it serves with --crons, with the project's secret", async () => {
    const jobs = [{ path: '/api/tick', schedule: '*/5 * * * *' }];
    const dir = await project({ file: undefined }, { bundle: { crons: jobs } });
    const envFile = path.join(dir, 'preview.env');
    writeFileSync(envFile, 'CRON_SECRET=from-file\n');
    const { promise: served, resolve } = Promise.withResolvers<undefined>();

    await expect(
      runPreview(
        { projectDir: dir, port: 0, envFiles: [envFile], check: false, crons: true },
        {
          stopped: served,
          serving: () => {
            resolve(undefined);
          },
        },
      ),
    ).resolves.toBe(0);

    expect(crons.started).toStrictEqual([
      { jobs, site: new URL('http://localhost:3000/'), secret: 'from-file' },
    ]);
    expect(out).toContain(
      'log: upwind: firing 1 cron job on its schedule, in UTC — the first on "*/5 * * * *", at 2026-10-26T12:05:00.000Z',
    );
    // Stopped as the preview stops, the stack let go after.
    expect([crons.stopped, local.disposed]).toStrictEqual([1, 1]);
  });

  it('serves nothing with --crons where no job can be sent the secret, and does not say it', async () => {
    const jobs = [{ path: '/api/tick', schedule: '*/5 * * * *' }];
    const dir = await project({ file: undefined }, { bundle: { crons: jobs } });
    const envFile = path.join(dir, 'preview.env');
    writeFileSync(envFile, 'CRON_SECRET="first-line\\nsecond-line"\n');
    const options = { projectDir: dir, port: 0, envFiles: [envFile], check: false };
    const io = { stopped: Promise.resolve() };

    await expect(runPreview({ ...options, crons: true }, io)).resolves.toBe(1);
    expect(out).toStrictEqual([
      expect.stringMatching(/^error: upwind: CRON_SECRET holds what a header does not carry/u),
    ]);
    expect(out.join('\n')).not.toMatch(/first-line|second-line/u);
    expect([local.started, crons.started]).toStrictEqual([[], []]);

    // Without --crons it is a secret like any other, which the application may read as it likes.
    await expect(runPreview({ ...options, crons: false }, io)).resolves.toBe(0);
  });

  it('fires nothing, and says so, where --crons finds no job in the build', async () => {
    const dir = await project({ file: undefined });
    const { promise: served, resolve } = Promise.withResolvers<undefined>();

    await expect(
      runPreview(
        { projectDir: dir, port: 0, envFiles: [], check: false, crons: true },
        {
          stopped: served,
          serving: () => {
            resolve(undefined);
          },
        },
      ),
    ).resolves.toBe(0);

    expect(crons.started).toStrictEqual([]);
    expect(out).toContain(
      'warn: upwind: --crons is given, and the build declares no cron job to fire',
    );
  });

  it('stops serving without waiting on a path of deploy.checks still asked', async () => {
    paths.held = true;
    const dir = await project({ file: undefined });
    const { promise: served, resolve } = Promise.withResolvers<undefined>();

    await expect(
      runPreview(
        { projectDir: dir, port: 0, envFiles: [], check: false, crons: false },
        {
          stopped: served,
          serving: () => {
            resolve(undefined);
          },
        },
      ),
    ).resolves.toBe(0);
    expect(paths.stopped).toBe(true);
    expect(local.disposed).toBe(1);
  });

  it('ends with 1, and lets the stack go, where the check cannot finish', async () => {
    local.check = () => Promise.reject(new Error('the backstage went away'));
    const dir = await project({ file: undefined });

    await expect(runPreview(checking(dir))).resolves.toBe(1);
    expect(out.join('\n')).toMatch(/the check could not finish: the backstage went away/u);
    expect(local.disposed).toBe(1);
  });

  /** One Ctrl+C reaches the preview from the terminal, and again from the package manager running it. */
  it.each([
    ['takes a Ctrl+C that arrives twice as one, and lets its stack go', 0, []],
    ['ends at once for a Ctrl+C that comes again later', 1500, [130]],
  ])('%s', async (_what, later, codes) => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const ended: unknown[] = [];
    vi.spyOn(process, 'exit').mockImplementation((given) => {
      ended.push(given);
      return undefined as never;
    });
    const dir = await project({ file: undefined });

    const served = runPreview(
      { ...checking(dir), check: false },
      {
        serving: () => {
          process.emit('SIGINT', 'SIGINT');
          vi.advanceTimersByTime(later);
          process.emit('SIGINT', 'SIGINT');
        },
      },
    );

    await expect(served).resolves.toBe(0);
    expect(ended).toStrictEqual(codes);
    expect(local.disposed).toBe(1);

    vi.useRealTimers();
  });
});
